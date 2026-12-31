import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { ROOT_DIR, createRng, randInt, pick, withMockStSandbox, withTempDir } from './helpers/mock-st-sandbox.mjs';

// ---------------------------------------------------------------------------
// Property 50 (v9.0.3 Hotfix Regression): v7->v8->v9 Chain & ParallelBoot Fallback
// ---------------------------------------------------------------------------
test('P50 [v9.0.3 Fresh v7->v8->v9 Chain & ParallelBoot Fallback]: waves 8.2..9.3 hook v7 saveSettings, preSetupTasks fallback rewrites & incompatible reports fail', async () => {
    const { execFileSync } = await import('node:child_process');
    const { applyOptimizations } = await import('../modules/patcher.mjs');
    await withMockStSandbox({ prefix: 'st-p50-v903-' }, async (sb) => {
        const tmpRoot = sb.root;
        const w = sb.write;

        w('data/default-user/settings.json', JSON.stringify({ extension_settings: { disabledExtensions: [] } }));
        w('package.json', JSON.stringify({ version: '1.19.1' }));
        w('server.js', [
            "import { CommandLineParser } from './src/command-line.js';",
            "import { serverDirectory } from './src/server-directory.js';",
            "try {",
            "    await import('./src/server-main.js');",
            "} catch (e) {}",
        ].join('\n'));

        // Non-exact preSetupTasks() (extra custom line inside body) with stock compression() + raw settings markers
        w('src/server-main.js', [
            "import fs from 'node:fs';",
            "import { serverDirectory } from './server-directory.js';",
            "const app = {};",
            "app.use(compression());",
            "app.use(bodyParser.json({ limit: '500mb' }));",
            "app.use(express.static(path.join(serverDirectory, 'public'), {",
            "    maxAge: 0,",
            "}));",
            "setupPrivateEndpoints(app);",
            "async function preSetupTasks() {",
            "    const version = await getVersion();",
            "    console.log();",
            "    console.log(`SillyTavern ${version.pkgVersion}`);",
            "    console.log();",
            "",
            "    const directories = await getUserDirectoriesList();",
            "    await migrateGroupChatsMetadataFormat(directories);",
            "    await checkForNewContent(directories);",
            "    await diskCache.verify(directories);",
            "    await migrateCustomExtensionThing(directories);",
            "    migrateFlatSecrets(directories);",
            "    cleanUploads();",
            "    migrateAccessLog();",
            "    await settingsInit();",
            "    await statsInit();",
            "}",
        ].join('\n'));

        w('src/endpoints/settings.js', [
            "import fs from 'node:fs';",
            "export const router = express.Router();",
            "function areFilesEqual(file1, file2) {",
            "    const content1 = fs.readFileSync(file1);",
            "    const content2 = fs.readFileSync(file2);",
            "    return content1.toString() === content2.toString();",
            "}",
        ].join('\n'));

        w('src/endpoints/chats.js', [
            "import fs from 'node:fs';",
            "export const router = express.Router();",
            "function _stSendChatJsonBufFast(req, res, buf) {",
            "    res.setHeader('Content-Type', 'application/json; charset=utf-8');",
            "    const ip = req.socket?.remoteAddress || '';",
            "    const isLoopback = !req.headers['x-forwarded-for'] && (ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1');",
            "    if (isLoopback) {",
            "        res.statusCode = 200;",
            "        res.setHeader('Content-Length', buf.length);",
            "        return res.end(buf);",
            "    }",
            "    return res.send(buf);",
            "}",
            "function _stSaveHeaderVars(chatData) {",
            "    _stCompactChatArrayInPlace(chatData, 30);",
            "    const jsonlData = chatData?.map(m => JSON.stringify(m)).join('\\n');",
            "    if (!jsonlData) return;",
            "}",
            "async function readRoute(request, response) {",
            "    chatInfoRamCache.delete(chatFilePath + '|1');",
            "    return _stSendChatJsonBufFast(request, response, _cachedChatBuf);",
            "}",
            "function streamRoute(request, response) {",
            "    if (integrity) {",
            "        if (true) {",
            "            if (false) {",
            "                    return response.status(400).json({ error: 'integrity' });",
            "                }",
            "            } else {",
            "            }",
            "        }",
            "    }",
        ].join('\n'));

        w('src/endpoints/extensions.js', [
            "import express from 'express';",
            "export const router = express.Router();",
            "router.use(extensionsEnabledFeatureGuard);",
        ].join('\n'));

        w('src/endpoints/worldinfo.js', [
            "import { stSqliteStore } from '../st-sqlite-store.js';",
            "function _stWiGetParsedBook() {}",
            "router.post('/save', (req, response) => {",
            "    if (_stWiParsedCache.size >= 2) {}",
            "    return response.send({ ok: true });",
            "});",
        ].join('\n'));

        w('src/endpoints/presets.js', [
            "export const router = express.Router();",
            "function getPreset(request, response) {",
            "        const st = fs.statSync(fullpath);",
            "        return _stSendPresetBufFast(request, response, rawBuf);",
            "}",
            "router.post('/read', (req, response) => {",
            "    try {",
            "        return response.send({});",
            "    } catch (err) {",
            "        console.error('Failed to read OpenAI preset:', name, err);",
            "        return response.sendStatus(500);",
            "    }",
            "});",
        ].join('\n'));

        w('public/scripts/extensions.js', [
            "import { Popper } from '../lib.js';",
            "async function discover() {",
            "    const extensions = await discoverExtensions();",
            "    extensionNames = extensions.map(x => x.name);",
            "    extensionTypes = Object.fromEntries(extensions.map(x => [x.name, x.type]));",
            "    manifests = await getManifests(extensionNames);",
            "}",
            "async function activateAll(extensions) {",
            "    const extensionNames = extensions.map(x => x[0]);",
            "    const promises = [];",
            "    for (const [name, manifest] of extensions) {",
            "        if (meetsModuleRequirements && meetsExtensionDeps && meetsClientMinimumVersion && !isDisabled) {",
            "            try {",
            "                console.debug('Activating extension', name);",
            "                const promise = addExtensionLocale(name, manifest).finally(() =>",
            "                    Promise.all([addExtensionScript(name, manifest), addExtensionStyle(name, manifest)]),",
            "                );",
            "                await promise",
            "                    .then(() => {",
            "                        activeExtensions.add(name);",
            "                        return callExtensionHook(name, 'activate');",
            "                    })",
            "                    .catch(err => {",
            "                        console.log('Could not activate extension', name, err);",
            "                        extensionLoadErrors.add(t`Extension \"${displayName}\" failed to load: ${err}`);",
            "                    });",
            "                promises.push(promise);",
            "            } catch (error) {",
            "                console.error('Could not activate extension', name, error);",
            "            }",
            "        }",
            "    }",
            "    await Promise.allSettled(promises);",
            "    $('#extensions_details').toggleClass('warning', extensionLoadErrors.size > 0);",
            "}",
        ].join('\n'));

        w('public/scripts/filters.js', [
            "import { includesIgnoreCaseAndAccents } from './utils.js';",
            "class FilterHelper {",
            "    filter(data, term) {",
            "        const fuzzySearchResults = fuzzySearchWorldInfo(data, term, this.fuzzySearchCaches);",
            "        this.cacheScores(FILTER_TYPES.WORLD_INFO_SEARCH, new Map(fuzzySearchResults.map(i => [i.item?.uid, i.score])));",
            "",
            "        const filteredData = data.filter(entity => fuzzySearchResults.find(x => x.item === entity));",
            "        return filteredData;",
            "    }",
            "}",
        ].join('\n'));

        w('public/scripts/events.js', [
            "import { EventEmitter } from '../lib/eventemitter.js';",
            "export const eventSource = new EventEmitter([event_types.APP_READY, event_types.APP_INITIALIZED]);",
        ].join('\n'));

        w('public/scripts/world-info.js', [
            "import { getOrBuildWiIndex, computeEntryScoreFast } from './st-v8-wi-engine.js';",
            "function refreshList() {",
            "        $('#world_info').find('option[value!=\"\"]').remove();",
            "        $('#world_editor_select').find('option[value!=\"\"]').remove();",
            "",
            "        world_names.forEach((item, i) => {",
            "            const globalListOption = new Option(item, i.toString());",
            "            globalListOption.selected = selected_world_info.includes(item);",
            "            const editorListOption = new Option(item, i.toString());",
            "            editorListOption.selected = editorSelected === item;",
            "            $('#world_info').append(globalListOption);",
            "            $('#world_editor_select').append(editorListOption);",
            "        });",
            "}",
            "function addMissingWorldInfoFields(data) {",
            "    data.forEach((entry) => {",
            "        // Add missing fields from the template",
            "        Object.entries(newWorldInfoEntryTemplate).forEach(([key, value]) => {",
            "            if (!Object.hasOwn(entry, key)) {",
            "                entry[key] = structuredClone(value);",
            "            }",
            "        });",
            "",
            "        // Ensure that the key is always an array",
            "        if (!Array.isArray(entry.key)) {",
            "            console.debug('[WI] Fixing invalid \"key\" field for entry', entry);",
            "            entry.key = [];",
            "        }",
            "",
            "        // Ensure that the keysecondary is always an array",
            "        if (!Array.isArray(entry.keysecondary)) {",
            "            console.debug('[WI] Fixing invalid \"keysecondary\" field for entry', entry);",
            "            entry.keysecondary = [];",
            "        }",
            "",
            "        // Ensure that the characterFilter is a valid array (migrate old format if needed)",
            "        migrateCharacterFilter(entry);",
            "    });",
            "",
            "    return data;",
            "}",
            "export async function showWorldEditor(name) {",
            "    if (!name) {",
            "        await hideWorldEditor();",
            "        return;",
            "    }",
            "",
            "    const wiData = await loadWorldInfo(name);",
            "    await displayWorldEntries(name, wiData);",
            "}",
            "function updateWorldEntryKeyOptionsCache(keyOptions, { remove = false, reset = false } = {}) {",
            "    if (!keyOptions.length) return;",
            "}",
            "function populateAllKeys() {",
            "        // Cache keys",
            "        const keys = entriesArray.flatMap(entry => [...entry.key, ...entry.keysecondary]);",
            "        updateWorldEntryKeyOptionsCache(keys, { reset: true });",
            "}",
            "function makeSel() { return { ajax: dynamicSelect2DataViaAjax(() => worldEntryKeyOptionsCache), }; }",
            "async function saveWorld(name, data) {",
            "    if (",
            "        entryKeys.length >= 80 &&",
            "        dirty &&",
            "        !dirty.fullRequired &&",
            "        dirty.uids.size > 0 &&",
            "        dirty.uids.size <= 25 &&",
            "        entryKeys.length === dirty.entryCount",
            "    ) {",
            "        if (true) {",
            "            if (true) {",
            "                if (page.length <= 35) {}",
            "            }",
            "        }",
            "    }",
            "    if (!savedDelta) {",
            "        await fetch('/api/worldinfo/edit', {",
            "        });",
            "    }",
            "    // Update cache immediately, so any future call can pull from this",
            "    worldInfoCache.set(name, data);",
            "}",
        ].join('\n'));

        w('public/scripts/openai.js', [
            "import { Fuse, DOMPurify } from '../lib.js';",
            "function hydratePreset(presetName) {",
            "            if (!presetName) return {};",
            "            try {",
            "                    _lazyBacking[idx] = parsed;",
            "                    return parsed;",
            "            } catch {}",
            "}",
            "function onLoadPresets() {",
            "    $('#chat_completion_source').trigger('change');",
            "}",
            "async function savePreset(data, nameToDelete, response) {",
            "        if (Object.keys(openai_setting_names).includes(data.name)) {}",
            "    if (!response.ok) {",
            "        toastr.warning(t`Preset was not deleted from server`);",
            "    }",
            "}",
        ].join('\n'));

        // v7.0.0-patched public/script.js + v8.1 stream import + v6.0 char fragment + select_rm_info
        const scriptPath = w('public/script.js', [
            "import { renderStreamIncremental } from './scripts/st-v8-stream-renderer.js';",
            "import { getRegexedString, regex_placement } from './scripts/extensions/regex/engine.js';",
            "let _stIsChatLoading = false;",
            "export async function getChat() {",
            "    _stIsChatLoading = true;",
            "    try {",
            "        const response = await fetch('/api/chats/get', {",
            "            method: 'POST',",
            "            headers: { ...getRequestHeaders(), 'X-ST-NDJSON': '1' },",
            "            cache: 'no-cache',",
            "        });",
            "        const data = [];",
            "        if (Array.isArray(data) && data.length > 0) {",
            "            const chatHeader = data.shift();",
            "            chat_metadata = chatHeader?.chat_metadata ?? {};",
            "            chat.splice(0, chat.length, ...data);",
            "        }",
            "    } catch (error) {",
            "        // [ST-LagFix v5.1.0] _stSafeGetChatGuard:",
            "    } finally {",
            "        _stIsChatLoading = false;",
            "    }",
            "}",
            "function clearChat() {",
            "    cancelDebouncedChatSave();",
            "    cancelDebouncedMetadataSave();",
            "}",
            "async function loadChatHelper() {",
            "        await getChatResult();",
            "        eventSource.emit(event_types.CHAT_LOADED, { detail: { id: this_chid, character: characters[this_chid] } });",
            "}",
            "async function saveChatHelper(trimmedChat, force, chatData, mesId, fileName, metadata) {",
            "        let _stEstHeavy = trimmedChat.length >= 120;",
            "        const result = { ok: true };",
            "        if (result.ok) {",
            "            if (typeof _stSnapChatSynced === 'function') setTimeout(_stSnapChatSynced, 0);",
            "            return;",
            "        }",
            "}",
            "let _stLastSavedSettingsBody = null;",
            "let _stSettingsSaveInFlight = false;",
            "let _stSettingsSaveQueued = false;",
            "export async function saveSettings(loopCounter = 0) {",
            "    const payload = {};",
            "    if (_stSettingsSaveInFlight) {",
            "        _stSettingsSaveQueued = true;",
            "        return;",
            "    }",
            "    _stSettingsSaveInFlight = true;",
            "    try {",
            "        // [ST-LagFix v7.0.0] _stSettingsNoopGuardV53 + scroll-aware time-sliced serialization",
            "        const _stSettingsBody = await _stStringifyObjSliced(payload, 'extension_settings', 6);",
            "        if (_stLastSavedSettingsBody !== null && _stSettingsBody === _stLastSavedSettingsBody) {",
            "            settings = payload;",
            "            await eventSource.emit(event_types.SETTINGS_UPDATED);",
            "            return;",
            "        }",
            "        const saveSettingsRequest = await compressRequest({",
            "            method: 'POST',",
            "            headers: getRequestHeaders(),",
            "            body: _stSettingsBody,",
            "            cache: 'no-cache',",
            "        });",
            "        const result = await fetch('/api/settings/save', saveSettingsRequest);",
            "",
            "        if (!result.ok) {",
            "            throw new Error(`Failed to save settings: ${result.statusText}`);",
            "        }",
            "",
            "        _stLastSavedSettingsBody = _stSettingsBody;",
            "        settings = payload;",
            "        await eventSource.emit(event_types.SETTINGS_UPDATED);",
            "    } catch (error) {",
            "        console.error('Error saving settings:', error);",
            "    } finally {",
            "        _stSettingsSaveInFlight = false;",
            "    }",
            "}",
            "async function boot() {",
            "    await getClientVersion();",
            "    await initSecrets();",
            "    await readSecretState();",
            "    await initLocales();",
            "    await getUserAvatars(true, user_avatar);",
            "    await getCharacters();",
            "    await getBackgrounds();",
            "    await initTokenizers();",
            "            characters[i].name = DOMPurify.sanitize(characters[i].name);",
            "    await eventSource.emit(event_types.APP_READY);",
            "}",
            "async function printChars(data, listId) {",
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
            "",
            "            const hidden = (characters.length + groups.length) - displayCount;",
            "            if (hidden > 0 && entitiesFilter.hasAnyFilter()) {",
            "                const hiddenBlock = await getHiddenBlock(hidden);",
            "                $(listId).append(hiddenBlock);",
            "            }",
            "}",
            "async function gen(message, regexType, options) {",
            "        let regexedMessage = getRegexedString(message, regexType, options);",
            "        await eventSource.emit(event_types.CHAT_CHANGED, getCurrentChatId());",
            "}",
            "function select_rm_info(type, charId) {",
            "    if (type === 'char_import') {",
            "                const selector = `#rm_print_characters_block [title*=\"${avatarFileName}\"]`;",
            "                $('#rm_print_characters_pagination').pagination('go', page);",
            "",
            "                waitUntilCondition(() => document.querySelector(selector) !== null).then(() => {",
            "                    const element = $(selector).parent();",
            "",
            "                    if (element.length === 0) {",
            "                        console.log(`Could not find element for character ${charId}`);",
            "                        return;",
            "                    }",
            "",
            "                    const scrollOffset = element.offset().top - element.parent().offset().top;",
            "                    element.parent().scrollTop(scrollOffset);",
            "                    flashHighlight(element, 5000);",
            "                });",
            "    }",
            "    if (type === 'group_create') {",
            "            $('#rm_print_characters_pagination').pagination('go', page);",
            "            const selector = `#rm_print_characters_block [grid=\"${charId}\"]`;",
            "            try {",
            "                waitUntilCondition(() => document.querySelector(selector) !== null).then(() => {",
            "                    const element = $(selector);",
            "                    const scrollOffset = element.offset().top - element.parent().offset().top;",
            "                    element.parent().scrollTop(scrollOffset);",
            "                    flashHighlight(element, 5000);",
            "                });",
            "            } catch (e) {}",
            "    }",
            "}",
        ].join('\n'));

        const res = await applyOptimizations(tmpRoot, 'default-user', [
            'patch_server_misc',
            'patch_v8_wave2_storage',
            'patch_v8_wave3_boot_ui',
            'patch_v8_wave4_final',
            'patch_v9_wave1_foundation',
            'patch_v9_wave2_boot_dom',
            'patch_v9_wave3_final',
        ], { isAndroid: false, platform: 'win32' });

        assert.deepEqual(
            (res.postConditionFailures || []).map((f) => f.id).sort(),
            ['patch_server_misc', 'patch_v8_wave2_storage'],
            JSON.stringify(res.results),
        );
        assert.equal(res.summary.failed, 2, JSON.stringify(res.results));
        assert.equal(res.incompatibleFiles.filter((f) => f.needle !== 'post_condition_check').length, 0);
        assert.deepEqual(
            res.incompatibleFiles.map((f) => `${f.checkId}::${f.rel}`).sort(),
            [
                'patch_server_misc::src/endpoints/extensions.js',
                'patch_server_misc::src/server-main.js',
                'patch_v8_wave2_storage::public/script.js',
            ],
        );

        const srvOut = fs.readFileSync(path.join(tmpRoot, 'src/server-main.js'), 'utf8');
        assert.equal(srvOut.includes('_stParallelBootV6'), true);
        assert.equal(srvOut.includes('migrateCustomExtensionThing(directories);'), true);
        execFileSync(process.execPath, ['--check', path.join(tmpRoot, 'src/server-main.js')]);

        const scriptOut = fs.readFileSync(scriptPath, 'utf8');
        for (const hook of [
            'saveSettingsWithDelta',
            'installChatMediaBlobLru',
            'installDomQuarantine',
            'installV9FetchShield',
            'installV9LazyDom',
            'createCharListVirtualController',
            '_v9CharVirt.scrollToAvatar',
        ]) {
            assert.equal(scriptOut.includes(hook), true, `Missing hook ${hook}`);
        }
        execFileSync(process.execPath, ['--check', scriptPath]);

        // Incompatible anchor check: must fail cleanly & populate incompatibleFiles instead of reporting skipped
        fs.writeFileSync(scriptPath, 'export const broken = true;\n', 'utf8');
        const badRes = await applyOptimizations(tmpRoot, 'default-user', ['patch_v8_wave2_storage'], { isAndroid: false, platform: 'win32' });
        const wave2Res = badRes.results.find((r) => r.id === 'patch_v8_wave2_storage');
        assert.equal(wave2Res?.status, 'failed');
        assert.ok(badRes.incompatibleFiles.some((f) => f.checkId === 'patch_v8_wave2_storage' && f.rel === 'public/script.js'));
    });
});

// ---------------------------------------------------------------------------
// Property 51 (v9.0.4 Staging Compatibility): custom_provider_state, customProviders & unshallowCharacter
// ---------------------------------------------------------------------------
test('P51 [v9.0.4 Staging Compatibility]: preserves custom_provider_state, customProviders & upgrades v5.3.1/staging getChat cleanly', async () => {
    const { execFileSync } = await import('node:child_process');
    const { applyOptimizations } = await import('../modules/patcher.mjs');
    const { scanSillyTavern } = await import('../modules/scanner.mjs');
    const { getSystemInfo } = await import('../modules/system-info.mjs');
    await withMockStSandbox({ prefix: 'st-p51-v904-' }, async (sb) => {
        const tmpRoot = sb.root;
        const w = sb.write;

        w('package.json', JSON.stringify({ version: '1.19.1' }));
        w('server.js', '// st\n');
        w('data/default-user/settings.json', JSON.stringify({ extension_settings: { disabledExtensions: [] } }));
        w('src/endpoints/presets.js', [
            "import fs from 'node:fs';",
            "export const router = express.Router();",
            "router.post('/load', (request, response) => {",
            "    const fullpath = '';",
            "    return response.send({});",
            "});",
            "router.post('/read', (req, response) => {",
            "    try { return response.send({}); } catch (err) {",
            "        console.error('Failed to read OpenAI preset:', name, err);",
            "        return response.sendStatus(500);",
            "    }",
            "});",
        ].join('\n'));
        w('src/endpoints/settings.js', [
            "import fs from 'node:fs';",
            "export const router = express.Router();",
            "router.post('/get', (request, response) => {",
            "    // OpenAI Settings",
            "    const { fileContents: openai_settings, fileNames: openai_setting_names }",
            "        = readPresetsFromDirectory(request.user.directories.openAI_Settings, {",
            "            sortFunction: sortByName(request.user.directories.openAI_Settings), removeFileExtension: true,",
            "        });",
            "    response.send({",
            "        openai_settings,",
            "        openai_setting_names,",
            "    });",
            "});",
        ].join('\n'));

        const oaiPath = w('public/scripts/openai.js', [
            "import { Fuse, DOMPurify } from '../lib.js';",
            "function loadOpenAISettings(data, settings) {",
            "    // Private metadata is deliberately absent from settingsToUpdate/preset serialization.",
            "    if (settings.custom_provider_state !== undefined) oai_settings.custom_provider_state = structuredClone(settings.custom_provider_state);",
            "    else delete oai_settings.custom_provider_state;",
            "    openai_setting_names = data.openai_setting_names;",
            "    openai_settings = data.openai_settings;",
            "    openai_settings.forEach(function (item, i) {",
            "        openai_settings[i] = JSON.parse(item);",
            "    });",
            "    $('#chat_completion_source').trigger('change');",
            "}",
            "async function savePreset(data, nameToDelete, response) {",
            "        if (Object.keys(openai_setting_names).includes(data.name)) {}",
            "    if (!response.ok) {",
            "        toastr.warning(t`Preset was not deleted from server`);",
            "    }",
            "}",
        ].join('\n'));

        const ctxPath = w('public/scripts/st-context.js', [
            "export function getContext() {",
            "    return {",
            "        /**",
            "         * Custom providers API",
            "         */",
            "        customProviders: {",
            "            apiVersion: CUSTOM_PROVIDER_API_VERSION,",
            "            register: registerCustomProviderFromContext,",
            "        },",
            "        accountStorage,",
            "        chat,",
            "        characters,",
            "        groups,",
            "        name1,",
            "        name2,",
            "        characterId: this_chid,",
            "        groupId: selected_group,",
            "        chatId: selected_group",
            "            ? groups.find(x => x.id == selected_group)?.chat_id",
            "            : (characters[this_chid]?.chat),",
            "        getCurrentChatId,",
            "        onlineStatus: online_status,",
            "        maxContext: Number(max_context),",
            "        chatMetadata: chat_metadata,",
            "        streamingProcessor,",
            "        eventSource,",
            "        eventTypes: event_types,",
            "        tokenizers,",
            "        extensionPrompts: extension_prompts,",
            "        mainApi: main_api,",
            "        extensionSettings: extension_settings,",
            "        tags,",
            "        tagMap,",
            "        menuType: menu_type,",
            "        chatCompletionSettings: oai_settings,",
            "        textCompletionSettings: textgenerationwebui_settings,",
            "        powerUserSettings: power_user,",
            "        constants: {",
            "            unset: UNSET_VALUE,",
            "        },",
            "    };",
            "}",
            "",
            "export default getContext;",
        ].join('\n'));

        // v5.3.1-style stream loop (> 14, (idx & 63) === 63) + staging unshallowCharacter(this_chid) in getChat()
        const scriptPath = w('public/script.js', [
            "export async function getSettings(initLoaderHandle = null) {",
            "    const response = await fetch('/api/settings/get', {",
            "        method: 'POST',",
            "        headers: getRequestHeaders(),",
            "        body: JSON.stringify({}),",
            "        cache: 'no-cache',",
            "    });",
            "}",
            "export async function getChat() {",
            "    try {",
            "        await unshallowCharacter(this_chid);",
            "        const response = await fetch('/api/chats/get', {",
            "            method: 'POST',",
            "            headers: getRequestHeaders(),",
            "            cache: 'no-cache',",
            "            body: JSON.stringify({",
            "                ch_name: characters[this_chid].name,",
            "                file_name: characters[this_chid].chat,",
            "                avatar_url: characters[this_chid].avatar,",
            "            }),",
            "        });",
            "",
            "        if (!response.ok) {",
            "            throw new Error('Chat could not be loaded');",
            "        }",
            "",
            "        const data = await response.json();",
            "        if (Array.isArray(data) && data.length > 0) {",
            "            /** @type {ChatHeader} */",
            "            const chatHeader = data.shift();",
            "            chat_metadata = chatHeader?.chat_metadata ?? {};",
            "            chat.splice(0, chat.length, ...data);",
            "            chat.forEach(ensureMessageMediaIsArray);",
            "        } else {",
            "            // An empty/corrupted chat file",
            "            chat.splice(0, chat.length);",
            "            chat_metadata = {};",
            "        }",
            "        if (!chat_metadata.integrity) {",
            "            chat_metadata.integrity = uuidv4();",
            "        }",
            "        await getChatResult();",
            "        eventSource.emit(event_types.CHAT_LOADED, { detail: { id: this_chid, character: characters[this_chid] } });",
            "",
            "        // Focus on the textarea if not already focused on a visible text input",
            "        delay(debounce_timeout.short).then(() => {",
            "            if ($(document.activeElement).is('input:visible, textarea:visible')) {",
            "                return;",
            "            }",
            "            $('#send_textarea').trigger('click').trigger('focus');",
            "        });",
            "    } catch (error) {",
            "        await getChatResult();",
            "        console.log(error);",
            "    }",
            "}",
            "export async function clearChat({ clearData = false } = {}) {",
            "    cancelDebouncedChatSave();",
            "    cancelDebouncedMetadataSave();",
            "}",
            "async function getChatResult() {",
            "    await printMessages();",
            "    select_selected_character(this_chid);",
            "",
            "    await eventSource.emit(event_types.CHAT_CHANGED, getCurrentChatId());",
            "    if (freshChat) await eventSource.emit(event_types.CHAT_CREATED);",
            "}",
            "export async function saveMetadata() {",
            "    return await saveChatConditional();",
            "}",
            "",
            "export async function saveChatConditional() {",
            "    try {",
            "        await waitUntilCondition(() => !isChatSaving, DEFAULT_SAVE_EDIT_TIMEOUT, 100);",
            "    } catch {",
            "        console.warn('Timeout waiting for chat to save');",
            "        return;",
            "    }",
            "",
            "    try {",
            "        cancelDebouncedChatSave();",
            "",
            "        isChatSaving = true;",
            "",
            "        if (selected_group) {",
            "            await saveGroupChat(selected_group, true);",
            "        } else {",
            "            await saveChat();",
            "        }",
            "",
            "        // Save token and prompts cache to IndexedDB storage",
            "        saveTokenCache();",
            "        saveItemizedPrompts(getCurrentChatId());",
            "    } catch (error) {",
            "        console.error('Error saving chat', error);",
            "    } finally {",
            "        isChatSaving = false;",
            "    }",
            "}",
            "export async function saveChat(chatData, mesId, force = false) {",
            "    const trimmedChat = Array.isArray(chatData)",
            "        ? chatData",
            "        : (mesId !== undefined && mesId >= 0 && mesId < chat.length)",
            "            ? chat.slice(0, Number(mesId) + 1)",
            "            : chat.slice();",
            "",
            "    /** @type {ChatHeader} */",
            "    const chatHeader = {};",
            "    try {",
            "        const saveChatRequest = await compressRequest({",
            "            method: 'POST',",
            "            cache: 'no-cache',",
            "            headers: getRequestHeaders(),",
            "            body: JSON.stringify({",
            "                ch_name: characters[this_chid].name,",
            "                file_name: fileName,",
            "                chat: [chatHeader, ...trimmedChat],",
            "                avatar_url: characters[this_chid].avatar,",
            "                force: force,",
            "            }),",
            "        });",
            "        const result = await fetch('/api/chats/save', saveChatRequest);",
            "",
            "        if (result.ok) {",
            "            return;",
            "        }",
            "    } catch (e) {}",
            "}",
        ].join('\n'));

        const r1 = await applyOptimizations(tmpRoot, 'default-user', [
            'patch_chats_buffer',
            'patch_openai_presets_lazy',
            'patch_frontend_render_perf',
        ], { isAndroid: false, platform: 'win32' });
        assert.deepEqual(
            (r1.postConditionFailures || []).map((f) => f.id).sort(),
            ['patch_frontend_render_perf', 'patch_openai_presets_lazy'],
            JSON.stringify(r1.results),
        );
        assert.equal(r1.summary.failed, 2, JSON.stringify(r1.results));

        const oaiOut = fs.readFileSync(oaiPath, 'utf8');
        assert.equal(oaiOut.includes('settings.custom_provider_state'), true);
        assert.equal(oaiOut.includes('data.openai_settings_lazy === true'), true);
        assert.equal(oaiOut.includes('_lazyBacking[idx] = parsed;'), true);
        execFileSync(process.execPath, ['--check', oaiPath]);

        const ctxOut = fs.readFileSync(ctxPath, 'utf8');
        assert.equal(ctxOut.includes('_stFastContextV62'), true);
        assert.equal(ctxOut.includes('customProviders:'), true);
        execFileSync(process.execPath, ['--check', ctxPath]);

        // Evaluate transformed getContext() dynamically to confirm live getters & preserved customProviders
        const evalBody = ctxOut
            .replace(/export function getContext\(/g, 'function getContext(')
            .replace(/export default getContext;/g, 'return getContext;');
        const getContextFactory = new Function(
            'CUSTOM_PROVIDER_API_VERSION', 'registerCustomProviderFromContext', 'accountStorage',
            'getCurrentChatId', 'event_types', 'UNSET_VALUE', 'getStateRef',
            `let { chat, characters, groups, name1, name2, this_chid, selected_group, online_status, max_context, chat_metadata, streamingProcessor, eventSource, tokenizers, extension_prompts, main_api, extension_settings, tags, tag_map, menu_type, oai_settings, textgenerationwebui_settings, power_user } = getStateRef();\n` +
            evalBody + '\n',
        );
        const state = {
            chat: ['m1'], characters: [{ chat: 'c0' }], groups: [], name1: 'User', name2: 'Char',
            this_chid: 0, selected_group: null, online_status: 'connected', max_context: 8192,
            chat_metadata: {}, streamingProcessor: null, eventSource: {}, tokenizers: {},
            extension_prompts: {}, main_api: 'openai', extension_settings: {}, tags: [], tag_map: {},
            menu_type: 'chat', oai_settings: {}, textgenerationwebui_settings: {}, power_user: {},
        };
        const getCtx = getContextFactory(1, () => {}, {}, () => 'c0', {}, 'UNSET', () => state);
        const c1 = getCtx();
        const c2 = getCtx();
        assert.equal(c1, c2);
        assert.equal(c1.customProviders.apiVersion, 1);
        assert.deepEqual(c1.chat, ['m1']);

        const scrOut = fs.readFileSync(scriptPath, 'utf8');
        for (const mk of [
            '_stO1NdjsonRead',
            '_stSafeGetChatGuard',
            '/api/chats/st-save-stream',
            '_stSaveChatCoalesceV61',
            'setTimeout(_stSnapChatSynced, 0)',
            '_stStreamSaveScrollAwareV7',
            '_stChatLoadSaveGuardV7',
        ]) {
            assert.equal(scrOut.includes(mk), true, `Missing chat marker: ${mk}`);
        }
        execFileSync(process.execPath, ['--check', scriptPath]);

        w('src/endpoints/chats.js', [
            '// buf.indexOf(0x0A, pos)',
            'const chatInfoRamCache = new Map(); const hotChatJsonCache = new Map();',
            '// caches.chats Math.round(budgetMB * 0.12) _stHasChatZstd _stJsonlFileToJsonArray _stStripMsgMqznClones',
            '// router.post(\'/st-import-large\' router.post(\'/st-save-stream\' await _stScanLargeChatFile(pathToFile',
            '// _stStreamChatGetResponse _stCompactChatArrayInPlace _stNdjsonStripStream _stWriteChatAtomic',
            '// _stFastSearchV52 _stRecentParallelV52 _stFastRenameV52 _stChatBufSendV6 getChatJsonBufCached _stSaveSafetyShieldV908 _stSaveSafetyShieldV909 _stReadIoStrictV909',
            '    _stGuardDestructiveChatSave({',
        ].join('\n'));

        const sys = await getSystemInfo();
        const sc = await scanSillyTavern(tmpRoot, sys, 'default-user');
        const cBufCheck = sc.checks.find((x) => x.id === 'patch_chats_buffer');
        assert.equal(cBufCheck?.status, 'already_applied');
    });
});

// ---------------------------------------------------------------------------
// Property 52 (v9.0.5): Chatu8 Bubble Quarantine, 3P Git Clean Revert, Stream Stability & SmoothGPU Contrast/ClearType
// ---------------------------------------------------------------------------
test('P52 [v9.0.5 Hotfix Regressions]: chatu8 modal quarantine, clean 3P git revert, zero-shake stream & SmoothGPU sharpness', async () => {
    const os = await import('node:os');
    const { applyOptimizations } = await import('../modules/patcher.mjs');
    const { scanSillyTavern } = await import('../modules/scanner.mjs');
    const { getSystemInfo } = await import('../modules/system-info.mjs');
    const { classifyQuarantineState } = await import('../templates/st-v9-closed-dom.js');
    const { renderStreamIncremental } = await import('../templates/st-v8-stream-renderer.js');

    // 1. #st-chatu8-settings wrapper never quarantined when #ch-settings-modal exists; Closed DOM lifecycle matches fab bubble selectors
    const qSrc = fs.readFileSync(path.join(ROOT_DIR, 'templates/st-v9-closed-dom.js'), 'utf8');
    assert.equal(qSrc.includes('#ch-settings-modal.${QUARANTINE_CLASS}'), true);
    assert.equal(qSrc.includes('subtree: true, attributeFilter: [\'class\', \'style\', \'hidden\']'), false);
    assert.equal(qSrc.includes('classList.contains(QUARANTINE_CLASS)'), true);
    assert.equal(qSrc.includes('.st-chatu8-fab'), true);
    assert.equal(qSrc.includes('#st-chatu8-fab'), true);
    assert.equal(
        classifyQuarantineState({ id: 'st-chatu8-settings', classList: { contains: () => false }, style: {}, querySelector: () => ({ id: 'ch-settings-modal' }) }),
        false,
    );
    assert.equal(
        classifyQuarantineState({ id: 'ch-settings-modal', classList: { contains: () => false }, style: { display: 'flex' } }),
        false,
    );

    // 2. patch_ext_fetch_hooks cleanly reverts dirty third-party extension edits on disk back to upstream
    await withMockStSandbox({ prefix: 'st-p52-3prevert-' }, async (sb) => {
        const tmpRoot = sb.root;
        const w = sb.write;
        w('package.json', JSON.stringify({ name: 'sillytavern', version: '1.19.1' }));
        w('server.js', '// stub\n');
        w('config.yaml', 'dataRoot: ./data\n');
        const prefillP = w('public/scripts/extensions/third-party/PrefillCompatFix/index.js', [
            'function createFetchHook(realmWindow, getOriginalFetch) {',
            '        if (invokingOriginal) {',
            '            return originalFetch.apply(realmWindow, [input, init]);',
            '        }',
            '        const _fastUrl = getFetchRequestUrl(input);',
            '        if (/^\\/api\\/(settings|worldinfo|chats)\\//i.test(_fastUrl)) {',
            '            return originalFetch.apply(realmWindow, [input, init]);',
            '        }',
            '        let plan;',
            '}',
        ].join('\n'));
        const rrlP = w('public/scripts/extensions/third-party/RecentRequestLog/index.js', [
            'function createFetchHook(realmWindow, getOriginalFetch) {',
            '        const requestUrl = getFetchRequestUrl(input);',
            '        if (!simulateCapture && /^\\/api\\/(settings|worldinfo|chats)\\//i.test(requestUrl)) {',
            '            return originalFetch.apply(realmWindow, [input, init]);',
            '        }',
            '        let bodyDescriptor;',
            '}',
        ].join('\n'));
        const chatu8P = w('public/scripts/extensions/third-party/st-chatu8/index.js',
            'console.debug("[WorldBook] Processed globalLore and charLore entries"); // _stChatu8LogFixV62\n');
        const dnaP = w('public/scripts/extensions/third-party/st-chatu8-dna/dna.js', [
            '        // [ST-LagFix v7.0.0] _stDnaObsFixV7',
            '        let _stDnaObsTimer = 0;',
            '        const obs = new MutationObserver((mutations) => {',
            '            if (_stDnaObsTimer) return;',
            '        });',
        ].join('\n'));

        const sys = await getSystemInfo();
        const preScan = await scanSillyTavern(tmpRoot, sys, 'default-user');
        assert.equal(preScan.checks.find(c => c.id === 'patch_ext_fetch_hooks')?.status, 'needs_patch');

        const res = await applyOptimizations(tmpRoot, 'default-user', ['opt_mobile_boost_ext', 'patch_ext_fetch_hooks'], { isAndroid: false, platform: 'win32' });
        assert.equal(res.summary.failed, 0);

        assert.equal(fs.readFileSync(prefillP, 'utf8').includes('_fastUrl'), false);
        assert.equal(fs.readFileSync(rrlP, 'utf8').includes('simulateCapture &&'), false);
        assert.equal(fs.readFileSync(chatu8P, 'utf8'), 'console.log("[WorldBook] Processed globalLore and charLore entries", JSON.stringify(data));\n');
        assert.equal(fs.readFileSync(dnaP, 'utf8').includes("/* 没气泡时几乎零开销 */"), true);
        assert.equal(fs.readFileSync(dnaP, 'utf8').includes('_stDnaObsFixV7'), false);

        const postScan = await scanSillyTavern(tmpRoot, sys, 'default-user');
        assert.equal(postScan.checks.find(c => c.id === 'patch_ext_fetch_hooks')?.status, 'already_applied');
    });

    // 3. Stream renderer: zero display:contents, atomic replaceChildren, prefix-reset stabilization
    const streamSrc = fs.readFileSync(path.join(ROOT_DIR, 'templates/st-v8-stream-renderer.js'), 'utf8');
    assert.equal(streamSrc.includes("display = 'contents'"), false);
    assert.equal(streamSrc.includes('replaceChildren('), true);

    let replaceCalls = 0;
    let emptyClears = 0;
    class StreamMockEl {
        constructor(tag) {
            this.tagName = tag;
            this.children = [];
            this.parentNode = null;
            this.dataset = {};
            this.style = {};
            this.className = '';
            this._html = '';
            this.ownerDocument = { createElement: (t) => new StreamMockEl(t) };
        }
        set innerHTML(v) {
            this._html = String(v);
            if (v === '' && this === dom) emptyClears++;
            this.children = [];
        }
        get innerHTML() {
            return this.children.length ? this.children.map(c => c.innerHTML).join('') : this._html;
        }
        appendChild(ch) { ch.parentNode = this; this.children.push(ch); return ch; }
        insertBefore(ch, ref) {
            ch.parentNode = this;
            const i = this.children.indexOf(ref);
            if (i >= 0) this.children.splice(i, 0, ch); else this.children.push(ch);
            return ch;
        }
        replaceChildren(...nodes) {
            replaceCalls++;
            this.children = [];
            for (const n of nodes) this.appendChild(n);
        }
    }
    const dom = new StreamMockEl('div');
    const fmt = (s) => `<p>${s}</p>`;
    renderStreamIncremental({ dom, messageId: 905, processedText: 'A'.repeat(650) + '\n\nTail', formatFn: fmt, syncFlush: true });
    assert.equal(dom.dataset.stStreamActive, '1');
    assert.equal(replaceCalls, 1);
    assert.equal(emptyClears, 0);
    // Six prefix rewrites should trigger stabilized full mode instead of thrashing block rebuilds
    for (let r = 1; r <= 5; r++) {
        renderStreamIncremental({ dom, messageId: 905, processedText: String.fromCharCode(65 + r).repeat(650) + `\n\nTail${r}`, formatFn: fmt, syncFlush: true });
    }
    const sixth = renderStreamIncremental({ dom, messageId: 905, processedText: 'G'.repeat(650) + '\n\nTail6', formatFn: fmt, syncFlush: true });
    assert.equal(sixth.mode, 'full_stabilized');
    renderStreamIncremental({ dom, messageId: 905, processedText: 'Final', isFinal: true, formatFn: fmt, syncFlush: true });
    assert.equal(dom.dataset.stStreamActive, undefined);

    // 4. SmoothGPU CSS keeps Windows ClearType crisp (no will-change: scroll-position) & keeps #chat .mes colors/shadows intact
    const css = fs.readFileSync(path.join(ROOT_DIR, 'extensions/ST-SpeedBoost/style.css'), 'utf8');
    assert.equal(/will-change\s*:\s*scroll-position/i.test(css), false, 'will-change: scroll-position disables LCD ClearType');
    assert.equal(/html\.st-smooth-gpu\s*,\s*html\.st-smooth-gpu\s+\*/i.test(css), false, 'Must scope backdrop-filter:none off #chat .mes');
    assert.equal(/html\.st-smooth-gpu\s+#chat\s+\.mes\s+\*/i.test(css), false, 'Must not wipe box-shadow/text-shadow inside #chat .mes *');
    assert.equal(css.includes('.st-v8-stream-block'), true);
});

// ---------------------------------------------------------------------------
// Property 53 (v9.0.6): ST 1.16-1.18 chats.js full compatibility & auto-heal for bare invalidateChatRamCaches
// ---------------------------------------------------------------------------
test('P53 [v9.0.6 / C2e Regression]: ST 1.20.1+ chats.js patches cleanly, Wave2 upgrades missing enqueueFileOp, incompatible fails loudly', async () => {
    const { execFileSync } = await import('node:child_process');
    const { applyOptimizations } = await import('../modules/patcher.mjs');
    const { scanSillyTavern } = await import('../modules/scanner.mjs');
    const { getSystemInfo } = await import('../modules/system-info.mjs');

    await withMockStSandbox({ prefix: 'st-p53-chats-v120-' }, async (sb) => {
        const tmpRoot = sb.root;
        const w = sb.write;

        const chatsV120 = [
            "import fs from 'node:fs';",
            "import path from 'node:path';",
            "import readline from 'node:readline';",
            "import express from 'express';",
            "import sanitize from 'sanitize-filename';",
            "import _ from 'lodash';",
            "export async function getChatInfo(pathToFile, additionalData = {}, withMetadata = false, matcher = null) {",
            "    const parsedPath = path.parse(pathToFile);",
            "    const stats = await fs.promises.stat(pathToFile);",
            "    const hasMatcher = (typeof matcher === 'function');",
            "    const chatData = { match: false, file_id: parsedPath.name, file_name: parsedPath.base, file_size: formatBytes(stats.size), chat_items: 0, is_empty: true, mes: '[The chat is empty]', last_mes: stats.mtimeMs, ...additionalData };",
            "    if (stats.size === 0) {",
            "        return chatData;",
            "    }",
            "",
            "    return new Promise((res, rej) => {",
            "        const fileStream = fs.createReadStream(pathToFile);",
            "        const rl = readline.createInterface({ input: fileStream, crlfDelay: Infinity });",
            "        let lastLine; let itemCounter = 0; let hasAnyMatch = false; let matchBuffer = [];",
            "        rl.on('line', (line) => {",
            "            if (hasMatcher && !hasAnyMatch && itemCounter > 0) { const jsonData = tryParse(line); if (jsonData) { matchBuffer.push(jsonData.mes || ''); if (matcher(matchBuffer)) { hasAnyMatch = true; matchBuffer = []; } } }",
            "            itemCounter++; lastLine = line;",
            "        });",
            "        rl.on('close', () => { res(chatData); });",
            "    });",
            "}",
            "export const router = express.Router();",
            "export async function trySaveChat(chatData, filePath, skipIntegrityCheck = false, handle, cardName, backupDirectory, isNewChat = false) {",
            "    const jsonlData = chatData?.map(m => JSON.stringify(m)).join('\\n');",
            "    const doIntegrityCheck = (checkIntegrity && !skipIntegrityCheck);",
            "    const chatIntegritySlug = doIntegrityCheck ? chatData?.[0]?.chat_metadata?.integrity : undefined;",
            "    if (doIntegrityCheck) {",
            "        const before = fs.statSync(filePath, { bigint: true, throwIfNoEntry: false });",
            "        const valid = await checkChatIntegrity(filePath, chatIntegritySlug, before);",
            "        const after = fs.statSync(filePath, { bigint: true, throwIfNoEntry: false });",
            "        if (!valid || before?.ino !== after?.ino || before?.ctimeNs !== after?.ctimeNs || before?.size !== after?.size) {",
            "            throw new IntegrityMismatchError('bad');",
            "        }",
            "    }",
            "    tryWriteFileSync(filePath, jsonlData);",
            "    getBackupFunction(handle, cardName)(backupDirectory, cardName, jsonlData);",
            "}",
            "router.post('/get', validateAvatarUrlMiddleware, function (request, response) {",
            "        return response.send(getChatData(chatFilePath));",
            "});",
            "router.post('/import', validateAvatarUrlMiddleware, function (request, response) {",
            "        return response.sendStatus(200);",
            "});",
            "router.post('/save', validateAvatarUrlMiddleware, async function (request, response) {",
            "        await trySaveChat(chatData, chatFilePath, request.body.force, handle, cardName, request.user.directories.backups);",
            "        return response.send({ ok: true });",
            "});",
            "router.post('/rename', validateAvatarUrlMiddleware, async function (request, response) {",
            "        fs.copyFileSync(pathToOriginalFile, pathToRenamedFile);",
            "        fs.unlinkSync(pathToOriginalFile);",
            "        return response.send({ ok: true });",
            "});",
            "router.post('/delete', validateAvatarUrlMiddleware, function (request, response) {",
            "        if (tryDeleteFile(chatFilePath)) {",
            "            return response.send({ ok: true });",
            "        }",
            "});",
            "router.post('/search', validateAvatarUrlMiddleware, async function (request, response) {",
            "        /** @type {ChatMatchFunction} */",
            "        const hasTextMatch = (textArray) => {",
            "            if (fragments.length === 0) {",
            "                return true;",
            "            }",
            "            return fragments.every(fragment => textArray.some(text => String(text ?? '').toLowerCase().includes(fragment)));",
            "        };",
            "        for (const chatFile of chatFiles) {",
            "            const matcher = query ? hasTextMatch : null;",
            "            const chatInfo = await getChatInfo(chatFile, {}, false, matcher);",
            "            const hasMatch = chatInfo.match || hasTextMatch([chatInfo.file_id ?? '']);",
            "            if (!chatInfo.file_name) {",
            "                continue;",
            "            }",
            "            if (query && chatInfo.chat_items === 0 && !hasMatch) {",
            "                continue;",
            "            }",
            "            if (!query || hasMatch) {",
            "                results.push({ file_name: chatInfo.file_id, file_size: chatInfo.file_size, message_count: chatInfo.chat_items, last_mes: chatInfo.last_mes, preview_message: getPreviewMessage(chatInfo.mes) });",
            "            }",
            "        }",
            "});",
            "router.post('/recent', async function (request, response) {",
            "            for (const pngFile of pngFiles) {",
            "                const chatsDirectory = pngFile.replace('.png', '');",
            "                const pathToChats = path.join(request.user.directories.chats, chatsDirectory);",
            "                if (!fs.existsSync(pathToChats)) {",
            "                    continue;",
            "                }",
            "                const pathStats = await fs.promises.stat(pathToChats);",
            "                if (pathStats.isDirectory()) {",
            "                    const chatFiles = await fs.promises.readdir(pathToChats);",
            "                    const jsonlFiles = chatFiles.filter(file => path.extname(file) === '.jsonl');",
            "                    for (const file of jsonlFiles) {",
            "                        const filePath = path.join(pathToChats, file);",
            "                        const stats = await fs.promises.stat(filePath);",
            "                        allChatFiles.push({ pngFile, filePath, mtime: stats.mtimeMs });",
            "                    }",
            "                }",
            "            }",
            "        const isPinned = (/** @type {ChatFile} */ chatFile) => pinnedChats.some(p => p.file_name === path.basename(chatFile.filePath) && (p.avatar === chatFile.pngFile || p.group === chatFile.groupId));",
            "});",
            "process.on('exit', () => {",
            "    for (const func of backupFunctions.values()) {",
            "        func.flush();",
            "    }",
            "});",
        ].join('\n');

        const scriptMinimal = [
            "import { renderStreamIncremental } from './scripts/st-v8-stream-renderer.js';",
            "import { installV9LazyDom } from './scripts/st-v9-lazy-dom.js';",
            "import { getRegexedString, regex_placement } from './scripts/extensions/regex/engine.js';",
            "if (!dryRun) {",
            "    deactivateSendButtons();",
            "}",
            "function unblockGeneration(type) {",
            "    // Don't unblock if a parallel stream is still running",
            "    if (type === 'quiet' && streamingProcessor && !streamingProcessor.isFinished) {",
            "        return;",
            "    }",
            "",
            "    is_send_press = false;",
            "    activateSendButtons();",
            "    setGenerationProgress(0);",
            "    flushEphemeralStoppingStrings();",
            "    flushWIInjections();",
            "}",
            "export async function saveMetadata() {",
            "    return await saveChatConditional();",
            "}",
            "export async function saveChatConditional() {",
            "    isChatSaving = true;",
            "    try { await saveChat(); } finally { isChatSaving = false; }",
            "}",
            "export async function getChat() {",
            "    try {",
            "        const chat_file = getChatFileName();",
            "        if (true) {",
            "            /** @type {ChatHeader} */",
            "            const chatHeader = data.shift();",
            "            chat_metadata = chatHeader?.chat_metadata ?? {};",
            "            await getChatResult();",
            "        }",
            "        await eventSource.emit(event_types.CHAT_CHANGED, getCurrentChatId());",
            "    } catch (error) {",
            "        console.error(error);",
            "        await getChatResult();",
            "    }",
            "}",
            "export async function saveChat({ chatName, withMetadata = false, force = false, mesId = undefined, chatData = undefined } = {}) {",
            "    const trimmedChat = Array.isArray(chatData) ? chatData : chat.slice();",
            "    /** @type {ChatHeader} */",
            "    const chatHeader = { user_name: name1 };",
            "    const saveChatResponse = await fetch('/api/chats/save', { method: 'POST', headers: getRequestHeaders(), body: JSON.stringify({ chat: [chatHeader, ...trimmedChat] }) });",
            "}",
            "async function printCharacters() {",
            "    let displayCount = 0;",
            "    for (const i of data) { displayCount++; }",
            "}",
            "        let regexedMessage = getRegexedString(message, regexType, options);",
            "                $('#rm_print_characters_pagination').pagination('go', page);",
            "",
            "                waitUntilCondition(() => document.querySelector(selector) !== null).then(() => {",
            "                    const element = $(selector).parent();",
            "",
            "                    if (element.length === 0) {",
            "                        console.log(`Could not find element for character ${charId}`);",
            "                        return;",
            "                    }",
            "",
            "                    const scrollOffset = element.offset().top - element.parent().offset().top;",
            "                    element.parent().scrollTop(scrollOffset);",
            "                    flashHighlight(element, 5000);",
            "                });",
            "            $('#rm_print_characters_pagination').pagination('go', page);",
            "            const selector = `#rm_print_characters_block [grid=\"${charId}\"]`;",
            "            try {",
            "                waitUntilCondition(() => document.querySelector(selector) !== null).then(() => {",
            "                    const element = $(selector);",
            "                    const scrollOffset = element.offset().top - element.parent().offset().top;",
            "                    element.parent().scrollTop(scrollOffset);",
            "                    flashHighlight(element, 5000);",
            "                });",
        ].join('\n');

        const chatsPath = w('src/endpoints/chats.js', chatsV120);
        w('src/endpoints/worldinfo.js', "import fs from 'node:fs';\nexport const router = {};\n");
        w('src/endpoints/tokenizers.js', "import fs from 'node:fs';\nexport const router = {};\n");
        w('src/endpoints/characters.js', "import fs from 'node:fs';\nexport const router = {};\n");
        w('src/endpoints/settings.js', "import fs from 'node:fs';\nexport const router = express.Router();\n");
        w('src/endpoints/presets.js', "import fs from 'node:fs';\nexport const router = {};\n");
        w('server.js', "import fs from 'node:fs';\n");
        w('package.json', JSON.stringify({ name: 'sillytavern', version: '1.20.1' }));
        w('public/scripts/openai.js', "export function init() {}\n");

        const res1 = await applyOptimizations(tmpRoot, 'default-user', ['patch_chats_buffer', 'patch_v8_wave2_storage'], { isAndroid: true, platform: 'android' });
        assert.equal(res1.results.find(r => r.id === 'patch_chats_buffer')?.status, 'failed', JSON.stringify(res1.results));
        assert.deepEqual(
            (res1.postConditionFailures || []).map((f) => ({ id: f.id, missingHooks: f.missingHooks })),
            [{ id: 'patch_chats_buffer', missingHooks: ['src/endpoints/chats.js'] }],
        );
        const v8w2ChatsResult = res1.results.find(r => r.id === 'patch_v8_wave2_storage');
        assert.equal(v8w2ChatsResult?.message.includes('hook src/endpoints/chats.js (S3)'), true, JSON.stringify(v8w2ChatsResult));
        execFileSync(process.execPath, ['--check', chatsPath]);

        const outV120 = fs.readFileSync(chatsPath, 'utf8');
        for (const mk of [
            'function invalidateChatRamCaches(',
            'await _stScanLargeChatFile(pathToFile',
            'getBackupFunction(handle, cardName)(backupDirectory, cardName, _stFinalJsonl);',
            'registerV8ChatDeltaRoute(router, {',
            'typeof invalidateChatRamCaches === \'function\' ? invalidateChatRamCaches : null',
        ]) {
            assert.equal(outV120.includes(mk) || (mk.includes('_stFinalJsonl') && outV120.includes('getBackupFunction(handle, cardName)(backupDirectory, cardName, jsonlData);')), true, `Missing ST 1.20.1 marker: ${mk}`);
        }

        const resSql = await applyOptimizations(tmpRoot, 'default-user', ['patch_sqlite_index', 'patch_v8_wave4_final', 'patch_v9_wave1_foundation', 'patch_v9_wave3_final'], { isAndroid: true, platform: 'android' });
        const outV120Full = fs.readFileSync(chatsPath, 'utf8');
        for (const mk of [
            'stSqliteStore.getChatMeta(',
            'getChatJsonBufCached:',
            'sanitizeChatHeaderVariables(',
            'createAsyncChatPrewarmerAndLanZstd(',
        ]) {
            assert.equal(outV120Full.includes(mk), true, `Missing ST 1.20.1 chained marker (${mk}): ${JSON.stringify(resSql.results)}`);
        }
        execFileSync(process.execPath, ['--check', chatsPath]);

        const missingEnqueueChats = [
            "import fs from 'node:fs';",
            "import { registerV8ChatDeltaRoute } from '../st-v8-storage-engine.js';",
            "export const router = { post() {} };",
            "const sanitize = (x) => x;",
            "const isPathUnderParent = () => true;",
            "registerV8ChatDeltaRoute(router, {",
            "    sanitize,",
            "    isPathUnderParent,",
            "    checkChatIntegrity: null,",
            "    invalidateChatRamCaches: null,",
            "    backupLargeChatAsync: null,",
            "    guardChatSizeDrop: () => {},",
            "    getBackupKey: (x) => x,",
            "    generateTimestamp: () => '0',",
            "    throttleInterval: 60000,",
            "});",
        ].join('\n');
        w('src/endpoints/chats.js', missingEnqueueChats);
        w('public/script.js', 'tryDeltaSaveChat();\nsaveSettingsWithDelta();\n');
        const sys = await getSystemInfo();
        const preBrokenScan = await scanSillyTavern(tmpRoot, sys, 'default-user');
        assert.equal(preBrokenScan.checks.find(c => c.id === 'patch_v8_wave2_storage')?.status, 'needs_patch');

        const healRes = await applyOptimizations(tmpRoot, 'default-user', ['patch_v8_wave2_storage'], { isAndroid: true, platform: 'android' });
        assert.deepEqual(
            (healRes.postConditionFailures || []).map((f) => ({ id: f.id, missingHooks: f.missingHooks })),
            [{ id: 'patch_v8_wave2_storage', missingHooks: ['public/script.js'] }],
        );
        assert.equal(healRes.summary.failed, 1, JSON.stringify(healRes.results));
        const healedCode = fs.readFileSync(chatsPath, 'utf8');
        assert.equal(healedCode.includes('enqueueFileOp:'), true);

        const strippedForVm = healedCode
            .replace(/import[^\n]+\n/g, '')
            .replace(/export const router/g, 'const router');
        let registeredOpts = null;
        vm.runInNewContext(strippedForVm, {
            registerV8ChatDeltaRoute: (_r, opts) => { registeredOpts = opts; },
        });
        assert.equal(registeredOpts.enqueueFileOp, null);
        assert.equal(typeof registeredOpts.throttleInterval, 'number');

        w('src/endpoints/chats.js', 'export async function getChatInfo() { return {}; }\n');
        const incompatRes = await applyOptimizations(tmpRoot, 'default-user', ['patch_chats_buffer'], { isAndroid: false, platform: 'win32' });
        const bufRes = incompatRes.results.find(r => r.id === 'patch_chats_buffer');
        assert.equal(bufRes?.status, 'failed');
    });
});

// ---------------------------------------------------------------------------
// Property 55 (v9.0.7): Un-quarantinable #st-chatu8-settings & byte-exact sidecar upgrade drift
// ---------------------------------------------------------------------------
test('P55 [v9.0.7 Regression]: #st-chatu8-settings cannot be quarantined & outdated sidecars trigger clean upgrade', async () => {
    const domQuarSrc = fs.readFileSync(path.join(ROOT_DIR, 'templates/st-v9-closed-dom.js'), 'utf8');
    assert.equal(domQuarSrc.includes('#st-chatu8-settings.st-v8-quarantined'), false);
    assert.equal(domQuarSrc.includes('#st-chatu8-settings.${QUARANTINE_CLASS}'), false);

    const { classifyQuarantineState, installDomQuarantine } = await import('../templates/st-v9-closed-dom.js');
    const mkCl = (initial = []) => {
        const set = new Set(initial);
        return {
            contains: (c) => set.has(c),
            add: (c) => set.add(c),
            remove: (c) => set.delete(c),
            toggle: (c, force) => {
                if (force === undefined) {
                    if (set.has(c)) { set.delete(c); return false; }
                    set.add(c); return true;
                }
                if (force) set.add(c); else set.delete(c);
                return Boolean(force);
            },
            toArray: () => [...set],
        };
    };

    // #st-chatu8-settings must ALWAYS evaluate to false regardless of styles/classes/hidden
    for (const variant of [
        { id: 'st-chatu8-settings', classList: mkCl([]), style: {} },
        { id: 'st-chatu8-settings', hidden: true, classList: mkCl(['hidden', 'closed']), style: { display: 'none', opacity: '0' } },
        { id: 'st-chatu8-settings', classList: mkCl(['st-v8-quarantined']), style: { visibility: 'hidden', pointerEvents: 'none' } },
    ]) {
        assert.equal(classifyQuarantineState(variant), false);
    }
    assert.equal(classifyQuarantineState({ id: 'ch-settings-modal', classList: mkCl([]), style: { display: 'none' } }), true);
    assert.equal(classifyQuarantineState({ id: 'ch-settings-modal', classList: mkCl([]), style: { display: 'flex' } }), false);

    // Runtime installDomQuarantine strips st-v8-quarantined from #st-chatu8-settings even without #ch-settings-modal
    const chatu8El = { id: 'st-chatu8-settings', classList: mkCl(['st-v8-quarantined']), style: {} };
    const modalEl = { id: 'ch-settings-modal', classList: mkCl([]), style: { display: 'none' } };
    let byId = new Map([['st-chatu8-settings', chatu8El]]);
    let obsDisconnects = 0;
    const observers = [];
    const savedGlobals = {
        document: globalThis.document,
        window: globalThis.window,
        MutationObserver: globalThis.MutationObserver,
        requestAnimationFrame: globalThis.requestAnimationFrame,
    };
    try {
        globalThis.requestAnimationFrame = (fn) => { fn(); return 1; };
        globalThis.MutationObserver = class {
            constructor(cb) {
                this._cb = cb;
                this._active = false;
                observers.push(this);
            }
            observe(target) {
                this._target = target;
                this._active = true;
            }
            disconnect() {
                if (this._active) obsDisconnects++;
                this._active = false;
            }
        };
        globalThis.document = {
            head: { appendChild() {} },
            body: {},
            documentElement: {},
            getElementById: (id) => byId.get(id) || null,
            querySelectorAll: () => [],
            createElement: () => ({ id: '', textContent: '' }),
        };
        globalThis.window = globalThis;
        assert.equal(installDomQuarantine(), true);
        assert.equal(chatu8El.classList.contains('st-v8-quarantined'), false);

        // Once #ch-settings-modal mounts, chatu8Obs attaches modalObs, disconnects chatu8Obs, quarantines modal, and strips wrapper
        chatu8El.classList.add('st-v8-quarantined');
        byId.set('ch-settings-modal', modalEl);
        const chatu8Observer = observers.find(o => o._target === chatu8El && o._active);
        assert.ok(chatu8Observer, 'chatu8Obs must observe #st-chatu8-settings until #ch-settings-modal mounts');
        chatu8Observer._cb();
        assert.equal(chatu8El.classList.contains('st-v8-quarantined'), false);
        assert.equal(modalEl.classList.contains('st-v8-quarantined'), true);
        assert.equal(obsDisconnects >= 1, true);
    } finally {
        globalThis.document = savedGlobals.document;
        globalThis.window = savedGlobals.window;
        globalThis.MutationObserver = savedGlobals.MutationObserver;
        globalThis.requestAnimationFrame = savedGlobals.requestAnimationFrame;
    }

    // Upgrade drift test: outdated v9.0.3-v9.0.5 sidecars must be detected as needs_patch and synced cleanly
    const { scanSillyTavern, sidecarUpToDate } = await import('../modules/scanner.mjs');
    const { applyOptimizations } = await import('../modules/patcher.mjs');
    await withMockStSandbox({ prefix: 'st-p55-upgrade-' }, async (sb) => {
        const tmpRoot = sb.root;
        const w = sb.write;
        const cp = (srcRel, dstRel) => {
            w(dstRel, fs.readFileSync(path.join(ROOT_DIR, srcRel), 'utf8'));
        };

        w('server.js', "import { enableV9CompileCache } from './src/st-v9-compile-cache.js';\nconsole.log('boot');\n");
        w('package.json', JSON.stringify({ name: 'sillytavern', version: '1.19.1' }));
        w('public/script.js', [
            "import { renderStreamIncremental } from './scripts/st-v8-stream-renderer.js';",
            "import { installDomQuarantine } from './scripts/st-v9-closed-dom.js';",
            "import { internChatVariables } from './scripts/st-v8-vars-intern.js';",
            "import { installHoverPrewarmer } from './scripts/st-v8-hover-prewarm.js';",
            "import { installV9FetchShield } from './scripts/st-v9-fetch-shield.js';",
            "import { createChatSwitchGuard } from './scripts/st-v9-switch-guard.js';",
            "import { installV9IframeAndVibrantScheduler } from './scripts/st-v9-iframe-scheduler.js';",
            "import { installV9SelectionGuard } from './scripts/st-v9-selection-guard.js';",
            "import { installV9LazyDom } from './scripts/st-v9-closed-dom.js';",
            "tryDeltaSaveChat(); saveSettingsWithDelta(); installChatMediaBlobLru();",
            "installDomQuarantine(); internChatVariables(data); installHoverPrewarmer();",
            "installV9FetchShield(); createChatSwitchGuard();",
            "installV9IframeAndVibrantScheduler(); installV9SelectionGuard(); installV9LazyDom();",
            "renderStreamIncremental({ syncFlush: false });",
            "navigator.serviceWorker.register('/st-v8-sw.js');",
            "createCharListVirtualController(); memoizePromptRegexTurn(); _v9CharVirt.scrollToAvatar();",
            "function unblockGeneration(type) { if (typeof window !== 'undefined' && window.__ST_HAS_ACTIVE_TH_GEN__?.()) {} if (type === 'quiet' && streamingProcessor && !streamingProcessor.isFinished) {} }",
            "_stKeepStopBtnForActiveExtGen;",
        ].join('\n'));
        w('public/scripts/world-info.js', 'st-v8-wi-engine.js computeEntryScoreFast() batchPopulateWorldInfoSelects() fastBackfillWorldInfoFields() if (page.length <= 8) {} fetchWorldInfoPage() markWorldEntryKeyOptionsPending() guardPartialWorldSave()');
        w('src/endpoints/tokenizers.js', 'registerV8TokenBatchRoute()');
        w('public/scripts/tokenizers.js', 'batchCountOpenAIMessages() installTokenPrewarmer()');
        w('src/endpoints/chats.js', 'registerV8ChatDeltaRoute() getChatJsonBufCached: sanitizeChatHeaderVariables() createAsyncChatPrewarmerAndLanZstd()');
        w('src/endpoints/settings.js', 'registerV8SettingsPatchRoute()');
        w('src/endpoints/extensions.js', 'registerV8BootRoutes()');
        w('src/server-main.js', 'registerV8HttpOptimizer() registerV9CdnCacheRoutes()');
        w('public/scripts/extensions.js', '/api/extensions/st-v8-manifests activateExtensionsParallel()');
        w('public/scripts/filters.js', 'fastSearchWorldInfoUI()');
        w('public/scripts/events.js', 'installEventLaneScheduler()');
        w('src/endpoints/worldinfo.js', 'registerV9WorldInfoPagerRoutes()');
        w('src/endpoints/presets.js', '/st-v9-etags');
        w('public/scripts/openai.js', 'installV9PresetMirror()');

        const templateMappings = [
            ['templates/st-v8-wi-engine.js', 'public/scripts/st-v8-wi-engine.js'],
            ['templates/st-v8-token-engine.js', 'src/st-v8-token-engine.js'],
            ['templates/st-v8-token-client.js', 'public/scripts/st-v8-token-client.js'],
            ['templates/st-v8-stream-renderer.js', 'public/scripts/st-v8-stream-renderer.js'],
            ['templates/st-v8-storage-engine.js', 'src/st-v8-storage-engine.js'],
            ['templates/st-v8-chat-io.js', 'public/scripts/st-v8-chat-io.js'],
            ['templates/st-v8-settings-engine.js', 'src/st-v8-settings-engine.js'],
            ['templates/st-v8-settings-client.js', 'public/scripts/st-v8-settings-client.js'],
            ['templates/st-v8-boot-engine.js', 'src/st-v8-boot-engine.js'],
            ['templates/st-v8-http-engine.js', 'src/st-v8-http-engine.js'],
            ['templates/st-v9-wi-shared.js', 'public/scripts/st-v9-wi-shared.js'],
            ['templates/st-v8-media-lru.js', 'public/scripts/st-v8-media-lru.js'],
            ['templates/st-v8-ext-loader.js', 'public/scripts/st-v8-ext-loader.js'],
            ['templates/st-v9-closed-dom.js', 'public/scripts/st-v9-closed-dom.js'],
            ['templates/st-v8-event-lanes.js', 'public/scripts/st-v8-event-lanes.js'],
            ['templates/st-v8-vars-intern.js', 'public/scripts/st-v8-vars-intern.js'],
            ['templates/st-v8-sw.js', 'public/st-v8-sw.js'],
            ['templates/st-v8-hover-prewarm.js', 'public/scripts/st-v8-hover-prewarm.js'],
            ['templates/st-v9-var-firewall.js', 'src/st-v9-var-firewall.js'],
            ['templates/st-v9-cdn-cache.js', 'src/st-v9-cdn-cache.js'],
            ['templates/st-v9-fetch-shield.js', 'public/scripts/st-v9-fetch-shield.js'],
            ['templates/st-v9-switch-guard.js', 'public/scripts/st-v9-switch-guard.js'],
            ['templates/st-v9-iframe-scheduler.js', 'public/scripts/st-v9-iframe-scheduler.js'],
            ['templates/st-v9-wi-pager.js', 'src/st-v9-wi-pager.js'],
            ['templates/st-v9-wi-client.js', 'public/scripts/st-v9-wi-client.js'],
            ['templates/st-v9-selection-guard.js', 'public/scripts/st-v9-selection-guard.js'],
            ['templates/st-v9-charlist-virtual.js', 'public/scripts/st-v9-charlist-virtual.js'],
            ['templates/st-v9-chat-async-prewarm.js', 'src/st-v9-chat-async-prewarm.js'],
            ['templates/st-v9-prompt-memo.js', 'public/scripts/st-v9-prompt-memo.js'],
            ['templates/st-v9-compile-cache.js', 'src/st-v9-compile-cache.js'],
            ['templates/st-v9-preset-mirror.js', 'public/scripts/st-v9-preset-mirror.js'],
            ['extensions/ST-SpeedBoost/index.js', 'public/scripts/extensions/third-party/ST-SpeedBoost/index.js'],
            ['extensions/ST-SpeedBoost/style.css', 'public/scripts/extensions/third-party/ST-SpeedBoost/style.css'],
            ['extensions/ST-SpeedBoost/profiler.js', 'public/scripts/extensions/third-party/ST-SpeedBoost/profiler.js'],
            ['extensions/ST-SpeedBoost/diagnostics-telemetry.js', 'public/scripts/extensions/third-party/ST-SpeedBoost/diagnostics-telemetry.js'],
            ['extensions/ST-SpeedBoost/runtime-guards.js', 'public/scripts/extensions/third-party/ST-SpeedBoost/runtime-guards.js'],
            ['extensions/ST-SpeedBoost/chat-viewport.js', 'public/scripts/extensions/third-party/ST-SpeedBoost/chat-viewport.js'],
            ['extensions/ST-SpeedBoost/editor-booster.js', 'public/scripts/extensions/third-party/ST-SpeedBoost/editor-booster.js'],
            ['extensions/ST-SpeedBoost/large-import.js', 'public/scripts/extensions/third-party/ST-SpeedBoost/large-import.js'],
            ['extensions/ST-SpeedBoost/drawer-ui.js', 'public/scripts/extensions/third-party/ST-SpeedBoost/drawer-ui.js'],
            ['extensions/ST-SpeedBoost/server-ram-panel.js', 'public/scripts/extensions/third-party/ST-SpeedBoost/server-ram-panel.js'],
            ['extensions/ST-SpeedBoost/manifest.json', 'public/scripts/extensions/third-party/ST-SpeedBoost/manifest.json'],
        ];
        for (const [s, d] of templateMappings) cp(s, d);

        // Simulate stale sidecars from an older v9.0.3-v9.0.5 installation
        w('public/scripts/st-v9-closed-dom.js', "export function classifyQuarantineState(el) { return el?.id === 'st-chatu8-settings'; }\nexport function installDomQuarantine() { return true; }\nexport function installV9LazyDom() { return true; }\n");
        w('public/scripts/st-v9-fetch-shield.js', "export function installV9FetchShield() { return true; }\n");
        w('public/scripts/st-v9-wi-client.js', "export function fetchWorldInfoPage() { return null; }\n");
        w('src/st-v9-wi-pager.js', "export function registerV9WorldInfoPagerRoutes() { return null; }\n");
        w('public/scripts/st-v8-stream-renderer.js', "export function renderStreamIncremental() { return true; }\n");
        w('public/scripts/extensions/third-party/ST-SpeedBoost/style.css', '/* old v9.0.3 style */\n');

        const sys = { os: 'win32', cpu: 'Test CPU', gpus: [] };
        const preScan = await scanSillyTavern(tmpRoot, sys, 'default-user');
        const statusById = (scan, id) => scan.checks.find(p => p.id === id)?.status;
        for (const id of ['patch_v8_wave1_pipeline', 'patch_v8_wave3_boot_ui', 'patch_v8_wave4_final', 'patch_v9_wave1_foundation', 'patch_v9_wave2_boot_dom', 'opt_mobile_boost_ext']) {
            assert.equal(statusById(preScan, id), 'needs_patch', `Expected ${id} to detect stale sidecar drift`);
        }

        const applyRes = await applyOptimizations(
            tmpRoot,
            'default-user',
            ['patch_v8_wave1_pipeline', 'patch_v8_wave3_boot_ui', 'patch_v8_wave4_final', 'patch_v9_wave1_foundation', 'patch_v9_wave2_boot_dom', 'opt_mobile_boost_ext'],
            { isAndroid: false, platform: 'win32' },
        );
        for (const r of applyRes.results) {
            assert.equal(r.status, 'applied', `Expected ${r.id} to upgrade cleanly, got ${r.status}: ${r.message}`);
        }

        assert.equal(sidecarUpToDate(fs.readFileSync(path.join(tmpRoot, 'public/scripts/st-v9-closed-dom.js'), 'utf8'), 'templates/st-v9-closed-dom.js'), true);
        assert.equal(sidecarUpToDate(fs.readFileSync(path.join(tmpRoot, 'public/scripts/st-v8-stream-renderer.js'), 'utf8'), 'templates/st-v8-stream-renderer.js'), true);
        assert.equal(sidecarUpToDate(fs.readFileSync(path.join(tmpRoot, 'public/scripts/extensions/third-party/ST-SpeedBoost/style.css'), 'utf8'), 'extensions/ST-SpeedBoost/style.css'), true);

        const postScan = await scanSillyTavern(tmpRoot, sys, 'default-user');
        for (const id of ['patch_v8_wave1_pipeline', 'patch_v8_wave3_boot_ui', 'patch_v8_wave4_final', 'patch_v9_wave1_foundation', 'patch_v9_wave2_boot_dom', 'opt_mobile_boost_ext']) {
            assert.equal(statusById(postScan, id), 'already_applied', `Expected ${id} to be already_applied after upgrade`);
        }
    });
});

// ---------------------------------------------------------------------------
test('P57 [v9.0.9 Full-Audit + clearChat Crash Regression]: 7 audit fixes, clearChat ReferenceError cleanup & fresh Wave2 hook', async () => {
    const vm = await import('node:vm');
    const zlib = await import('node:zlib');
    const { execFileSync } = await import('node:child_process');
    const { applyOptimizations } = await import('../modules/patcher.mjs');
    const { scanSillyTavern } = await import('../modules/scanner.mjs');
    const { getSystemInfo } = await import('../modules/system-info.mjs');
    const { recordFullChatSynced } = await import('../templates/st-v8-chat-io.js');

    const origFetch = globalThis.fetch;
    const prevOptIn = globalThis.__ST_V8_ENABLE_DELTA_SAVE__;
    try {
        // 1. Upgrade from v9.0.8 with broken clearChat (_stDeferredMetaOnly) + missing trySaveChat guard + missing locked integrity
        await withMockStSandbox({ prefix: 'st-p57-upg-' }, async (sbUpg) => {
        const upgRoot = sbUpg.root;
        const wu = sbUpg.write;

        const chatsV908 = [
            "import fs from 'node:fs';",
            "import os from 'node:os';",
            "import path from 'node:path';",
            "import zlib from 'node:zlib';",
            "import readline from 'node:readline';",
            "export const router = express.Router();",
            "const chatInfoRamCache = new Map();",
            "const CHAT_INFO_CACHE_MAX = 4000;",
            "const hotChatJsonCache = new Map();",
            "const _stHasChatZstd = true;",
            "let hotChatJsonBytes = 0;",
            "let hotChatZstdEntries = 0;",
            "let hotChatZstdSavedBytes = 0;",
            "let hotChatHits = 0;",
            "let hotChatMisses = 0;",
            "function _calcHotChatMaxBytes(budgetMB) { return Math.round(budgetMB * 0.12) * 1048576; }",
            "let hotChatRamMaxBytes = 64 * 1048576;",
            "(globalThis.__ST_SERVER_RAM_BUS__ ||= { caches: {} }).caches.chats = { getStats: () => ({}), setBudgetMB: () => {}, setDirectCap: () => {}, clear: () => {} };",
            "const _stSaveSafetyShieldV908 = true;",
            "const _stChatWriteQueues = new Map();",
            "function _stEnqueueChatFileOp(fp, fn) { return fn(); }",
            "function _stWriteChatAtomic() {}",
            "function _stSendChatJsonBufFast(req, res, buf) { return buf; }",
            "const _ST_B_OPEN = Buffer.from('[', 'utf8');",
            "const _ST_B_COMMA = Buffer.from(',', 'utf8');",
            "const _ST_B_CLOSE = Buffer.from(']', 'utf8');",
            "const _ST_B_EMPTY = Buffer.from('[]', 'utf8');",
            "function _stJsonlBufToJsonArrayBuf(rawBuf) { return _ST_B_EMPTY; }",
            "function _stJsonlTextToJsonArray() { return '[]'; }",
            "function _stJsonlFileToJsonArrayBuf() { return _ST_B_EMPTY; }",
            "function _stJsonlFileToJsonArray(p) { return _stJsonlFileToJsonArrayBuf(p).toString('utf8'); }",
            "// [ST-LagFix v6.0.0] _stChatBufSendV6",
            "function getChatJsonBufCached(p) { try { return _stJsonlFileToJsonArrayBuf(p); } catch { return _ST_B_EMPTY; } }",
            "function getChatJsonArrayCached(p) { return getChatJsonBufCached(p).toString('utf8'); }",
            "async function _stScanLargeChatFile() { return { itemCounter: 1, firstLine: '', lastLine: '' }; }",
            "function _stStripMqznOnMsg() {}",
            "function _stCompactOldMsgFields() {}",
            "function _stCompactChatArrayInPlace() {}",
            "function _stGuardDestructiveChatSave({ filePath }) {}",
            "function _stBackupLargeChatAsync() {}",
            "function _stNdjsonStripStream() {}",
            "function _stFastSearchV52() {}",
            "function _stRecentParallelV52() {}",
            "function _stFastRenameV52() {}",
            "async function _stStreamChatGetResponse(request, response, chatFilePath) {",
            "    const st = fs.statSync(chatFilePath);",
            "    if (st.size > 450 * 1024 * 1024) { return; }",
            "    const _cachedChatBuf = getChatJsonBufCached(chatFilePath);",
            "    return await _stSendChatJsonBufFast(request, response, _cachedChatBuf, chatFilePath);",
            "}",
            "export async function getChatInfo(pathToFile) {",
            "    const hasMatcher = (typeof matcher === 'function');",
            "    const buf = []; buf.indexOf(0x0A, pos);",
            "    const _big = await _stScanLargeChatFile(pathToFile, 100, false);",
            "}",
            "export async function trySaveChat(chatData, filePath, skipIntegrityCheck = false, handle, cardName, backupDirectory) {",
            "    const doIntegrityCheck = (checkIntegrity && !skipIntegrityCheck);",
            "    const chatIntegritySlug = doIntegrityCheck ? chatData?.[0]?.chat_metadata?.integrity : undefined;",
            "    if (doIntegrityCheck && !await checkChatIntegrity(filePath, chatIntegritySlug)) { throw new IntegrityMismatchError('bad'); }",
            "    stSqliteStore.guardChatSizeDrop(filePath, '', chatData, backupDirectory, cardName, '0');",
            "    await _stWriteChatAtomic(filePath, 'x');",
            "}",
            "// [ST-LagFix v9.0.8] Lossless streaming NDJSON save route (_stSaveSafetyShieldV908)",
            "router.post('/st-save-stream', async function (request, response) {",
            "    await _stEnqueueChatFileOp('f', async () => {",
            "        _stGuardDestructiveChatSave({ filePath: 'f' });",
            "    });",
            "});",
            "router.post('/st-import-large', async function () {});",
        ].join('\n');

        const scriptV908Broken = [
            "// [ST-LagFix v9.0.8] _stSaveSafetyShieldV908 _stChatLoadSaveGuardV7 _stStreamSaveScrollAwareV7",
            "let _stIsChatLoading = false;",
            "export async function clearChat({ clearData = false } = {}) {",
            "    if (clearData && typeof _stFlushDeferredChatSave === 'function' && (_stDeferredMetaOnly || _stDeferredFullSave || _stDeferredSaveTimer)) {",
            "        await _stFlushDeferredChatSave(true);",
            "    }",
            "    cancelDebouncedChatSave();",
            "}",
            "export async function getChat() { /* application/x-ndjson /api/chats/st-save-stream _stSafeGetChatGuard _stO1NdjsonRead */ }",
            "export async function getChatResult() {",
            "    _stSnapChatSynced();",
            "    _stInChatChanged = true;",
            "    try {",
            "        await eventSource.emit(event_types.CHAT_CHANGED, (getCurrentChatId()));",
            "    } finally {",
            "        _stInChatChanged = false;",
            "        _stFlushDeferredChatSave(false);",
            "    }",
            "}",
            "export async function saveChat() { setTimeout(_stSnapChatSynced, 0); }",
            "// [ST-LagFix v9.0.8] _stSaveChatCoalesceV61 (pass-through lossless — zero deferred/skipped saves)",
            "function _stSnapChatSynced() {}",
            "async function _stFlushDeferredChatSave() {}",
        ].join('\n');

        const cPath = wu('src/endpoints/chats.js', chatsV908);
        const sPath = wu('public/script.js', scriptV908Broken);
        const sys = await getSystemInfo();

        const preScan = await scanSillyTavern(upgRoot, sys, 'default-user');
        assert.equal(preScan.checks.find(c => c.id === 'patch_chats_buffer')?.status, 'needs_patch');

        const upgRes = await applyOptimizations(upgRoot, 'default-user', ['patch_chats_buffer'], { isAndroid: false, platform: 'win32' });
        assert.equal(upgRes.results.find(r => r.id === 'patch_chats_buffer')?.status, 'applied', JSON.stringify(upgRes.results));
        execFileSync(process.execPath, ['--check', cPath]);
        execFileSync(process.execPath, ['--check', sPath]);

        const postChats = fs.readFileSync(cPath, 'utf8');
        const postScript = fs.readFileSync(sPath, 'utf8');

        // Verify Bugs #1, #2, #6 in chats.js
        assert.equal(/^    _stGuardDestructiveChatSave\(\{/m.test(postChats), true, 'trySaveChat must call _stGuardDestructiveChatSave');
        assert.equal(postChats.includes('_stReadIoStrictV909'), true);
        assert.equal(postChats.includes('_stSaveSafetyShieldV909'), true);
        assert.equal(postChats.includes('Non-empty chat produced empty buffer'), true);
        assert.ok(
            /await _stEnqueueChatFileOp\(chatFilePath, async \(\) => \{\s*(?:if \(hasMobileRefs\) \{[\s\S]{0,1600}?\}\s*)?if \(checkIntegrity && !force && !\(await _stCheckChatIntegritySafe\(chatFilePath, savedHeaderSlug\)\)\)/.test(postChats),
            'st-save-stream must re-check _stCheckChatIntegritySafe inside file op queue',
        );
        assert.equal(postChats.includes('return await _stSendChatJsonBufFast(request, response, _cachedChatBuf, chatFilePath);'), true, 'Wave 9.3 call preserved');

        const { jsonlBufToJsonArrayBuf, jsonlFileToJsonArrayBuf } = await import('../templates/st-v8-storage-engine.js');
        assert.equal(postChats.includes('jsonlFileToJsonArrayBuf as _stJsonlFileToJsonArrayBuf'), true, 'chats.js must import jsonlFileToJsonArrayBuf from st-v8-storage-engine.js');
        const bomInput = Buffer.concat([Buffer.from([0xEF, 0xBB, 0xBF]), Buffer.from('{"a":1}\n{"b":2}\n', 'utf8')]);
        assert.equal(jsonlBufToJsonArrayBuf(bomInput).toString('utf8'), '[{"a":1},{"b":2}]', 'UTF-8 BOM must be stripped cleanly');
        assert.throws(() => jsonlFileToJsonArrayBuf(upgRoot), /EISDIR|illegal operation/, 'Non-ENOENT read failure must throw instead of returning []');

        // Verify clearChat cleanup and zero ReferenceError execution
        assert.equal(postScript.includes('_stSaveSafetyShieldV909'), true);
        assert.equal(postScript.includes('_stDeferredMetaOnly || _stDeferredFullSave'), false, 'Broken clearChat guard must be removed');
        assert.equal(postScript.includes('_stInChatChanged = true'), false, 'Undeclared _stInChatChanged assign must be removed');
        const clearStart = postScript.indexOf('export async function clearChat');
        const clearEnd = postScript.indexOf('export async function getChat(');
        const clearExecCode = postScript.slice(clearStart, clearEnd).replace(/^export /gm, '')
            + '\nconst cancelDebouncedChatSave = () => {};';
        const clearSb = { ok: false };
        await vm.runInNewContext(`${clearExecCode}\n(async () => { await clearChat({ clearData: true }); ok = true; })()`, clearSb);
        assert.equal(clearSb.ok, true, 'clearChat({ clearData: true }) must run without ReferenceError');

        const postScan = await scanSillyTavern(upgRoot, sys, 'default-user');
        assert.equal(postScan.checks.find(c => c.id === 'patch_chats_buffer')?.status, 'already_applied');
        });

        // 2. Fresh patch_chats_buffer -> patch_v8_wave2_storage chain (checks saveChatPreAnchor fix + zero undeclared vars)
        await withMockStSandbox({ prefix: 'st-p57-fresh-' }, async (sbFresh) => {
        const freshRoot = sbFresh.root;
        const wf = sbFresh.write;
        wf('src/endpoints/chats.js', [
            "import fs from 'node:fs';",
            "export const router = express.Router();",
            "export async function getChatInfo(pathToFile, additionalData = {}, withMetadata = false, matcher = null) {",
            "    const hasMatcher = (typeof matcher === 'function');",
            "    const stats = await fs.promises.stat(pathToFile);",
            "    if (stats.size === 0) {",
            "        return chatData;",
            "    }",
            "",
            "    return new Promise((res, rej) => {",
            "        return chatData;",
            "    });",
            "}",
            "export async function trySaveChat(chatData, filePath, skipIntegrityCheck = false, handle, cardName, backupDirectory, isNewChat = false) {",
            "    const jsonlData = chatData?.map(m => JSON.stringify(m)).join('\\n');",
            "    const doIntegrityCheck = (checkIntegrity && !skipIntegrityCheck);",
            "    const chatIntegritySlug = doIntegrityCheck ? chatData?.[0]?.chat_metadata?.integrity : undefined;",
            "    if (doIntegrityCheck) {",
            "        const before = fs.statSync(filePath, { bigint: true, throwIfNoEntry: false });",
            "        const valid = await checkChatIntegrity(filePath, chatIntegritySlug, before);",
            "        const after = fs.statSync(filePath, { bigint: true, throwIfNoEntry: false });",
            "        if (!valid || before?.ino !== after?.ino || before?.ctimeNs !== after?.ctimeNs || before?.size !== after?.size) {",
            "            throw new IntegrityMismatchError('bad');",
            "        }",
            "    }",
            "    tryWriteFileSync(filePath, jsonlData);",
            "    getBackupFunction(handle, cardName)(backupDirectory, cardName, jsonlData);",
            "}",
            "router.post('/get', validateAvatarUrlMiddleware, function (request, response) {",
            "    try {",
            "        return response.send(getChatData(chatFilePath));",
            "    } catch (error) {",
            "        console.error(error);",
            "        return response.send({});",
            "    }",
            "});",
            "router.post('/save', validateAvatarUrlMiddleware, async function (request, response) {",
            "    try {",
            "        if (Array.isArray(chatData)) {",
            "            await trySaveChat(chatData, chatFilePath, request.body.force, handle, cardName, request.user.directories.backups);",
            "            return response.send({ ok: true });",
            "        }",
            "    } catch (e) {}",
            "});",
            "router.post('/rename', async function () {",
            "        fs.copyFileSync(pathToOriginalFile, pathToRenamedFile);",
            "        fs.unlinkSync(pathToOriginalFile);",
            "});",
            "router.post('/delete', async function () {",
            "        if (tryDeleteFile(chatFilePath)) {",
            "            return response.send({ ok: true });",
            "        }",
            "});",
            "process.on('exit', () => {",
            "    for (const func of backupFunctions.values()) {",
            "        func.flush();",
            "    }",
            "});",
        ].join('\n'));
        wf('src/endpoints/settings.js', [
            "import fs from 'node:fs';",
            "export const router = express.Router();",
            "const SETTINGS_FILE = 'settings.json';",
            "function _stReadSettingsCached() { return {}; }",
            "function _stWriteSettingsCoalesced() {}",
        ].join('\n'));
        wf('public/script.js', [
            "import { renderStreamIncremental } from './scripts/st-v8-stream-renderer.js';",
            "export async function clearChat({ clearData = false } = {}) {",
            "    cancelDebouncedChatSave();",
            "    cancelDebouncedMetadataSave();",
            "    if (clearData) chat.length = 0;",
            "}",
            "export async function getChat() {",
            "    try {",
            "        const response = await fetch('/api/chats/get', {",
            "            method: 'POST',",
            "            headers: getRequestHeaders(),",
            "            cache: 'no-cache',",
            "            body: JSON.stringify({",
            "                ch_name: characters[this_chid].name,",
            "                file_name: characters[this_chid].chat,",
            "                avatar_url: characters[this_chid].avatar,",
            "            }),",
            "        });",
            "",
            "        if (!response.ok) {",
            "            throw new Error('Chat could not be loaded');",
            "        }",
            "",
            "        const data = await response.json();",
            "        if (Array.isArray(data) && data.length > 0) {",
            "            /** @type {ChatHeader} */",
            "            const chatHeader = data.shift();",
            "            chat_metadata = chatHeader?.chat_metadata ?? {};",
            "            chat.splice(0, chat.length, ...data);",
            "            chat.forEach(ensureMessageMediaIsArray);",
            "        } else {",
            "            // An empty/corrupted chat file",
            "            chat.splice(0, chat.length);",
            "            chat_metadata = {};",
            "        }",
            "        if (!chat_metadata.integrity) {",
            "            chat_metadata.integrity = uuidv4();",
            "        }",
            "        await getChatResult();",
            "        eventSource.emit(event_types.CHAT_LOADED, { detail: { id: this_chid, character: characters[this_chid] } });",
            "",
            "        // Focus on the textarea if not already focused on a visible text input",
            "        delay(debounce_timeout.short).then(() => {",
            "            if ($(document.activeElement).is('input:visible, textarea:visible')) {",
            "                return;",
            "            }",
            "            $('#send_textarea').trigger('click').trigger('focus');",
            "        });",
            "    } catch (error) {",
            "        await getChatResult();",
            "        console.log(error);",
            "    }",
            "}",
            "async function getChatResult() {",
            "    await printMessages();",
            "    select_selected_character(this_chid);",
            "",
            "    await eventSource.emit(event_types.CHAT_CHANGED, (getCurrentChatId()));",
            "    if (freshChat) await eventSource.emit(event_types.CHAT_CREATED);",
            "}",
            "export async function saveChat({ chatName, withMetadata, mesId, force = false, chatData = undefined } = {}) {",
            "    const trimmedChat = Array.isArray(chatData)",
            "        ? chatData",
            "        : (mesId !== undefined && mesId >= 0 && mesId < chat.length)",
            "            ? chat.slice(0, Number(mesId) + 1)",
            "            : chat.slice();",
            "",
            "    /** @type {ChatHeader} */",
            "    const chatHeader = {",
            "        chat_metadata: metadata,",
            "        user_name: 'unused',",
            "        character_name: 'unused',",
            "    };",
            "    try {",
            "        const saveChatRequest = await compressRequest({",
            "            method: 'POST',",
            "            cache: 'no-cache',",
            "            headers: getRequestHeaders(),",
            "            body: JSON.stringify({",
            "                ch_name: characters[this_chid].name,",
            "                file_name: fileName,",
            "                chat: [chatHeader, ...trimmedChat],",
            "                avatar_url: characters[this_chid].avatar,",
            "                force: force,",
            "            }),",
            "        });",
            "        const result = await fetch('/api/chats/save', saveChatRequest);",
            "",
            "        if (result.ok) {",
            "            return;",
            "        }",
            "        const errorData = await result.json();",
            "    } catch (e) {}",
            "}",
            "export async function saveMetadata() { return await saveChatConditional(); }",
            "export async function saveChatConditional() {",
            "    try { await waitUntilCondition(() => !isChatSaving, DEFAULT_SAVE_EDIT_TIMEOUT, 100); } catch { return; }",
            "    try {",
            "        cancelDebouncedChatSave();",
            "        isChatSaving = true;",
            "        if (selected_group) { await saveGroupChat(selected_group, true); } else { await saveChat(); }",
            "        saveTokenCache();",
            "        saveItemizedPrompts(getCurrentChatId());",
            "    } catch (error) { console.error('Error saving chat', error); } finally { isChatSaving = false; }",
            "}",
            "async function saveSettings(type = 'normal') {",
            "    try {",
            "        const saveSettingsRequest = await compressRequest({",
            "            method: 'POST',",
            "            headers: getRequestHeaders(),",
            "            body: JSON.stringify(payload),",
            "            cache: 'no-cache',",
            "        });",
            "        const result = await fetch('/api/settings/save', saveSettingsRequest);",
            "",
            "        if (!result.ok) {",
            "            throw new Error(`Failed to save settings: ${result.statusText}`);",
            "        }",
            "",
            "        settings = payload;",
            "        await eventSource.emit(event_types.SETTINGS_UPDATED);",
            "    } catch (e) {}",
            "}",
        ].join('\n'));

        const freshRes = await applyOptimizations(freshRoot, 'default-user', ['patch_chats_buffer', 'patch_v8_wave2_storage'], { isAndroid: false, platform: 'win32' });
        assert.deepEqual(
            (freshRes.postConditionFailures || []).map((f) => f.id).sort(),
            ['patch_chats_buffer', 'patch_v8_wave2_storage'],
            JSON.stringify(freshRes.results),
        );
        assert.equal(freshRes.summary.failed, 2, JSON.stringify(freshRes.results));
        assert.equal(freshRes.results.find(r => r.id === 'patch_chats_buffer')?.status, 'failed');
        assert.equal(freshRes.results.find(r => r.id === 'patch_v8_wave2_storage')?.status, 'failed', JSON.stringify(freshRes.results));
        const freshScriptOut = fs.readFileSync(path.join(freshRoot, 'public/script.js'), 'utf8');
        execFileSync(process.execPath, ['--check', path.join(freshRoot, 'public/script.js')]);
        execFileSync(process.execPath, ['--check', path.join(freshRoot, 'src/endpoints/chats.js')]);
        assert.equal(freshScriptOut.includes('tryDeltaSaveChat('), true);
        assert.equal(freshScriptOut.includes('saveSettingsWithDelta('), true);
        assert.equal(freshScriptOut.includes('_stDeferredMetaOnly || _stDeferredFullSave'), false);
        });

        // 3. Sidecars & ST-SpeedBoost checks (Bugs #3, #4, #5, #7)
        const swSrc = fs.readFileSync(path.join(ROOT_DIR, 'templates/st-v8-sw.js'), 'utf8');
        assert.equal(swSrc.includes("CACHE_PREFIX = 'st-v9-assets-'"), true);
        assert.equal(swSrc.includes("p === '/script.js'"), true);
        assert.equal(swSrc.includes('st-v[89]-'), true);
        assert.equal(swSrc.includes("p.startsWith('/scripts/extensions/')"), true);
        assert.equal(swSrc.includes("'st-v8-assets-'"), true);

        delete globalThis.__ST_V8_ENABLE_DELTA_SAVE__;
        let statFetchCount = 0;
        globalThis.fetch = async () => { statFetchCount++; return { ok: true, json: async () => ({}) }; };
        await recordFullChatSynced({ avatarUrl: 'Card.png', fileName: 'c.jsonl', metadata: {}, trimmedChat: [{ mes: 'hi' }] });
        assert.equal(statFetchCount, 0, 'recordFullChatSynced must send 0 fetch requests when delta-save is off');

        const seSrc = fs.readFileSync(path.join(ROOT_DIR, 'templates/st-v8-storage-engine.js'), 'utf8');
        assert.equal(seSrc.includes('renameWithRetry') && seSrc.includes("'EPERM'") && seSrc.includes("'EBUSY'"), true);
        assert.equal(seSrc.includes('48 * 1024 * 1024 ? 30000'), true);

        const sbSrc = fs.readFileSync(path.join(ROOT_DIR, 'extensions/ST-SpeedBoost/runtime-guards.js'), 'utf8');
        assert.ok(/api\\\/settings\\\/st-v8-patch[\s\S]{0,180}lastSavedSettingsBody = null/.test(sbSrc), 'ST-SpeedBoost must clear settings guard cache on /api/settings/st-v8-patch');
    } finally {
        globalThis.fetch = origFetch;
        if (prevOptIn === undefined) delete globalThis.__ST_V8_ENABLE_DELTA_SAVE__;
        else globalThis.__ST_V8_ENABLE_DELTA_SAVE__ = prevOptIn;
    }
});

// ---------------------------------------------------------------------------
// Property 58 (v9.0.10): Scroll-Jump Fix & MVU / TavernHelper Hardening
// ---------------------------------------------------------------------------
test('P58 [v9.0.10 Scroll-Jump Fix & MVU Hardening]: recent 4 turns unvirtualized, no overflow-anchor none, MVU bypass & serial extension isolation', async () => {
    const css = fs.readFileSync(path.join(ROOT_DIR, 'extensions/ST-SpeedBoost/style.css'), 'utf8');
    const sbIdx = fs.readFileSync(path.join(ROOT_DIR, 'extensions/ST-SpeedBoost/chat-viewport.js'), 'utf8');

    // 1. CSS invariants against scroll jumping
    const cvMesRule = css.match(/html\.st-cv-auto\s+#chat\s*>\s*\.mes\s*\{[^}]*\}/);
    const ultraMesRule = css.match(/html\.st-ultra-lite\s+#chat\s*>\s*\.mes\s*\{[^}]*\}/);
    assert.ok(cvMesRule && ultraMesRule, 'Missing #chat > .mes base rules');
    assert.equal(/overflow-anchor\s*:\s*none/i.test(cvMesRule[0]), false, 'st-cv-auto #chat > .mes must not disable overflow-anchor');
    assert.equal(/overflow-anchor\s*:\s*none/i.test(ultraMesRule[0]), false, 'st-ultra-lite #chat > .mes must not disable overflow-anchor');

    assert.equal(/\.last_mes\s+\.mes_text\s*>\s*p\b/i.test(css), false, '.last_mes sub-blocks must never be content-visibility: auto virtualized');
    assert.equal(/\.mes_text\s*>\s*p\b[\s\S]{0,400}content-visibility\s*:\s*auto/i.test(css), false, 'v11.3.2 must never apply sub-block content-visibility: auto to .mes_text > p');
    assert.ok(css.includes('html.st-cv-auto #chat > .mes:not(.last_mes):not(.st-mes-recent).st-mes-cv-virt'), 'Message-level .st-mes-cv-virt CV-auto rule must be present');
    assert.ok(/html\.st-smooth-gpu\s+#bg1[\s\S]{0,180}html\.st-smooth-gpu\s+#chat/i.test(css), 'Smooth GPU mode must disable backdrop-filter on #chat');
    const hibRule = css.match(/\.st-iframe-hibernated-wrap\s*\{[^}]*\}/);
    assert.ok(hibRule, 'Missing .st-iframe-hibernated-wrap rule');
    assert.equal(/contain\s*:\s*strict/i.test(hibRule[0]), false, '.st-iframe-hibernated-wrap must not use contain: strict');
    assert.ok(/contain\s*:\s*layout\s+style\s+paint/i.test(hibRule[0]), '.st-iframe-hibernated-wrap must use contain: layout style paint');

    // 2. JS scroll-jump & blob/TH-script iframe guards (zero sync getBoundingClientRect reflow during scroll)
    assert.ok(sbIdx.includes('RECENT_UNVIRTUALIZED_MES_COUNT = 2'));
    assert.ok(sbIdx.includes('CV_VIRT_MIN_MES_COUNT'));
    assert.ok(sbIdx.includes('syncMessageLevelVirtualization'));
    assert.ok(sbIdx.includes('syncRecentChatMessages'));
    assert.ok(sbIdx.includes("mesEl.classList?.contains('st-mes-recent') || isInNewestMessages(mesEl, keepCount)"));
    assert.ok(sbIdx.includes('keepCount = RECENT_UNVIRTUALIZED_MES_COUNT'));
    assert.equal(sbIdx.includes('w.getBoundingClientRect()'), false, 'toggleInChatIframeHibernation must not force synchronous layout reflow');
    assert.ok(sbIdx.includes('!/^(?:javascript|vbscript|data|blob):/i.test(src.trim())'));
    assert.ok(sbIdx.includes("startsWith('TH-script--')"));

    // 3. st-v9-iframe-scheduler.js MVU/ZOD/global provider bypass (consumers stagger after providers)
    const { shouldBypassThIframeStagger, createThIframeScheduler } = await import('../templates/st-v9-iframe-scheduler.js');
    assert.equal(shouldBypassThIframeStagger({ id: 'TH-script--MVU--1' }, ''), true);
    assert.equal(shouldBypassThIframeStagger({ id: 'TH-script--ZOD--2' }, ''), true);
    assert.equal(shouldBypassThIframeStagger({ id: 'TH-script--MagVarUpdate--3' }, ''), true);
    assert.equal(shouldBypassThIframeStagger({ id: 'TH-script--other--4' }, 'await initializeGlobal("Mvu", obj)'), true);
    assert.equal(shouldBypassThIframeStagger({ id: 'TH-script--other--6' }, 'registerMvuSchema(s)'), true);
    assert.equal(shouldBypassThIframeStagger({ id: 'TH-script--other--7' }, 'window.Mvu = api;'), true);
    assert.equal(shouldBypassThIframeStagger({ id: 'TH-script--helper-ui--8' }, 'await waitGlobalInitialized("Mvu"); if (window.Mvu) {}'), false);
    assert.equal(shouldBypassThIframeStagger({ id: 'TH-script--bg-deco--9' }, 'console.log("hi")'), false);

    const applied = [];
    const ticks = [];
    const sched = createThIframeScheduler({
        heavyBytes: 120000,
        perTick: 1,
        applySrcdoc: (el, val) => applied.push({ id: el.id, len: val.length }),
        scheduleTick: (fn) => ticks.push(fn),
    });
    const heavyMvuBody = `${'/* pad */'.repeat(16000)}\ninitializeGlobal('Mvu', {});`;
    const heavyDecoBody = 'a'.repeat(130000);
    assert.equal(sched.setSrcdoc({ id: 'TH-script--custom-core--9', isConnected: true }, heavyMvuBody), 'immediate');
    assert.equal(sched.setSrcdoc({ id: 'TH-script--MVU-bundle--10', isConnected: true }, heavyDecoBody), 'immediate');
    assert.equal(sched.setSrcdoc({ id: 'TH-script--decor-ui--11', isConnected: true }, heavyDecoBody), 'staggered');
    assert.equal(applied.length, 2, 'MVU/core heavy scripts must execute immediately while non-MVU heavy scripts stagger');
    while (ticks.length) ticks.shift()();
    assert.equal(applied.length, 3);

    // 4. st-v8-ext-loader.js serial sensitive isolation
    const { isSerialSensitiveExtension, planExtensionActivationTiers } = await import('../templates/st-v8-ext-loader.js');
    assert.equal(isSerialSensitiveExtension({ name: 'third-party/JS-Slash-Runner' }), true);
    assert.equal(isSerialSensitiveExtension({ name: 'third-party/LittleWhiteBox' }), true);
    assert.equal(isSerialSensitiveExtension({ name: 'third-party/ST-Prompt-template' }), true);
    assert.equal(isSerialSensitiveExtension({ name: 'third-party/st-memory-enhancement' }), true);
    assert.equal(isSerialSensitiveExtension({ name: 'third-party/ST-SpeedBoost' }), false);

    const tiers = planExtensionActivationTiers([
        { name: 'third-party/ExtA', manifest: { loading_order: 10, display_name: 'ExtA' } },
        { name: 'third-party/JS-Slash-Runner', manifest: { loading_order: 10, display_name: 'JS-Slash-Runner' } },
        { name: 'third-party/LittleWhiteBox', manifest: { loading_order: 10, display_name: 'LittleWhiteBox' } },
        { name: 'third-party/ExtZ', manifest: { loading_order: 10, display_name: 'ExtZ' } },
    ]);
    assert.equal(tiers.some(t => t.length === 1 && t[0].name === 'third-party/JS-Slash-Runner'), true, 'JS-Slash-Runner must run in its own solo tier');
    assert.equal(tiers.some(t => t.length === 1 && t[0].name === 'third-party/LittleWhiteBox'), true, 'LittleWhiteBox must run in its own solo tier');
    assert.equal(tiers.flat().length, 4);

    // 5. Version bump & v9.0.9 -> v9.0.10+ upgrade detection
    const { TOOL_VERSION } = await import('../modules/logger.mjs');
    const { getSystemInfo } = await import('../modules/system-info.mjs');
    const { scanSillyTavern } = await import('../modules/scanner.mjs');
    assert.match(TOOL_VERSION, /^(?:9|10|11|12|13|14|15)\.\d+\.\d+$/);

    await withMockStSandbox({ prefix: 'st-p58-upgrade-' }, async (sb) => {
        const tmpDir = sb.root;
        const w = sb.write;
        w('server.js', '// st\n');
        w('package.json', JSON.stringify({ version: '1.19.1' }));
        w('data/default-user/settings.json', '{}');
        w('public/index.html', '<script type="module" src="./script.js"></script>');
        w('public/script.js', '// dummy\n');
        w('public/scripts/events.js', '// dummy events\n');
        w('public/scripts/world-info.js', '// dummy wi\n');
        w('src/endpoints/chats.js', '// dummy chats\n');
        w('src/endpoints/worldinfo.js', '// dummy wi ep\n');
        w('public/scripts/extensions.js', "import { Popper } from '../lib.js';\nimport { activateExtensionsParallel } from './st-v8-ext-loader.js';\n");
        w('public/scripts/extensions/third-party/ST-SpeedBoost/index.js', '// stale v9.0.9');
        w('public/scripts/extensions/third-party/ST-SpeedBoost/style.css', '/* stale v9.0.9 */');
        w('public/scripts/extensions/third-party/ST-SpeedBoost/profiler.js', fs.readFileSync(path.join(ROOT_DIR, 'extensions/ST-SpeedBoost/profiler.js'), 'utf8'));
        w('public/scripts/extensions/third-party/ST-SpeedBoost/runtime-guards.js', fs.readFileSync(path.join(ROOT_DIR, 'extensions/ST-SpeedBoost/runtime-guards.js'), 'utf8'));
        w('public/scripts/extensions/third-party/ST-SpeedBoost/chat-viewport.js', fs.readFileSync(path.join(ROOT_DIR, 'extensions/ST-SpeedBoost/chat-viewport.js'), 'utf8'));
        w('public/scripts/extensions/third-party/ST-SpeedBoost/editor-booster.js', fs.readFileSync(path.join(ROOT_DIR, 'extensions/ST-SpeedBoost/editor-booster.js'), 'utf8'));
        w('public/scripts/extensions/third-party/ST-SpeedBoost/large-import.js', fs.readFileSync(path.join(ROOT_DIR, 'extensions/ST-SpeedBoost/large-import.js'), 'utf8'));
        w('public/scripts/extensions/third-party/ST-SpeedBoost/drawer-ui.js', fs.readFileSync(path.join(ROOT_DIR, 'extensions/ST-SpeedBoost/drawer-ui.js'), 'utf8'));
        w('public/scripts/extensions/third-party/ST-SpeedBoost/server-ram-panel.js', fs.readFileSync(path.join(ROOT_DIR, 'extensions/ST-SpeedBoost/server-ram-panel.js'), 'utf8'));
        w('public/scripts/extensions/third-party/ST-SpeedBoost/manifest.json', fs.readFileSync(path.join(ROOT_DIR, 'extensions/ST-SpeedBoost/manifest.json'), 'utf8'));
        w('public/scripts/st-v8-ext-loader.js', '// stale v9.0.9');
        w('public/scripts/st-v9-closed-dom.js', fs.readFileSync(path.join(ROOT_DIR, 'templates/st-v9-closed-dom.js'), 'utf8'));
        w('public/scripts/st-v8-event-lanes.js', fs.readFileSync(path.join(ROOT_DIR, 'templates/st-v8-event-lanes.js'), 'utf8'));
        w('public/scripts/st-v8-vars-intern.js', fs.readFileSync(path.join(ROOT_DIR, 'templates/st-v8-vars-intern.js'), 'utf8'));
        w('public/scripts/st-v8-sw.js', fs.readFileSync(path.join(ROOT_DIR, 'templates/st-v8-sw.js'), 'utf8'));
        w('public/scripts/st-v8-hover-prewarm.js', fs.readFileSync(path.join(ROOT_DIR, 'templates/st-v8-hover-prewarm.js'), 'utf8'));
        w('public/scripts/st-v9-iframe-scheduler.js', '// stale v9.0.9');
        w('public/scripts/st-v9-wi-shared.js', fs.readFileSync(path.join(ROOT_DIR, 'templates/st-v9-wi-shared.js'), 'utf8'));
        w('public/scripts/st-v9-wi-pager.js', fs.readFileSync(path.join(ROOT_DIR, 'templates/st-v9-wi-pager.js'), 'utf8'));
        w('public/scripts/st-v9-wi-client.js', fs.readFileSync(path.join(ROOT_DIR, 'templates/st-v9-wi-client.js'), 'utf8'));
        w('public/scripts/st-v9-selection-guard.js', fs.readFileSync(path.join(ROOT_DIR, 'templates/st-v9-selection-guard.js'), 'utf8'));

        const sys = await getSystemInfo();
        const sc = await scanSillyTavern(tmpDir, sys, 'default-user');
        assert.equal(sc.checks.find(c => c.id === 'opt_mobile_boost_ext')?.status, 'needs_patch');
        assert.equal(sc.checks.find(c => c.id === 'patch_v8_wave4_final')?.status, 'needs_patch');
        assert.equal(sc.checks.find(c => c.id === 'patch_v9_wave2_boot_dom')?.status, 'needs_patch');
    });
});

// ---------------------------------------------------------------------------
// Property 73 (v9.1.1): Fresh 6e/6f/6g + Inspector, Pipeline Profiler Settings, BackupSession & Rollback
// ---------------------------------------------------------------------------
test('P73 [v9.1.1 Patcher & Primitives]: BackupSession ms uniqueness, SpeedBoost atomic rollback, installLagProfiler safety, pipelineProfilerDisabled & 6e/6f/6g', async () => {
    const {
        BackupSession,
        deploySpeedBoostFiles,
        makeTimestampId,
    } = await import('../modules/patch-primitives.mjs');
    const { inspectCorePatches } = await import('../modules/core-patch-inspector.mjs');
    const { scanSillyTavern } = await import('../modules/scanner.mjs');
    const { applyOptimizations, installLagProfiler } = await import('../modules/patcher.mjs');
    const { getSystemInfo } = await import('../modules/system-info.mjs');

    // 1. Same-millisecond BackupSession directory uniqueness
    await withMockStSandbox({ prefix: 'st-p73-bk-' }, async (sb) => {
        const s1 = new BackupSession(sb.root, 'default-user', ['a']);
        s1.ensureInit();
        const s2 = new BackupSession(sb.root, 'default-user', ['b']);
        assert.notEqual(s1.dir, s2.dir);
        assert.match(makeTimestampId(), /^\d{8}-\d{6}-\d{3}$/);

        // 2. deploySpeedBoostFiles rolls back all files on JS syntax failure
        const targetExt = path.join(sb.root, 'public/scripts/extensions/third-party/ST-SpeedBoost');
        fs.mkdirSync(targetExt, { recursive: true });
        fs.writeFileSync(path.join(targetExt, 'index.js'), '// orig index\n');
        fs.writeFileSync(path.join(targetExt, 'style.css'), '/* orig css */\n');
        const badSrcDir = path.join(sb.root, '_bad_sb');
        fs.mkdirSync(badSrcDir, { recursive: true });
        fs.writeFileSync(path.join(badSrcDir, 'style.css'), '/* new css */\n');
        fs.writeFileSync(path.join(badSrcDir, 'index.js'), 'function bad(( {}\n');

        const sess = new BackupSession(sb.root, 'default-user', ['sb_test']);
        const depRes = await deploySpeedBoostFiles(badSrcDir, targetExt, { backup: sess });
        assert.equal(depRes.ok, false);
        assert.equal(fs.readFileSync(path.join(targetExt, 'index.js'), 'utf8'), '// orig index\n');
        assert.equal(fs.readFileSync(path.join(targetExt, 'style.css'), 'utf8'), '/* orig css */\n');

        // 3. installLagProfiler creates backup via BackupSession and returns backupId
        sb.write('public/scripts/extensions/third-party/ST-LagProfiler/index.js', '// old profiler');
        const profRes = await installLagProfiler(sb.root, 'default-user');
        assert.equal(profRes.ok, true);
        assert.ok(profRes.backupId);
        assert.equal(fs.existsSync(path.join(sb.root, 'public/scripts/extensions/third-party/ST-SpeedBoost/index.js')), true);
        assert.equal(fs.existsSync(path.join(sb.root, 'public/scripts/extensions/third-party/ST-LagProfiler/index.js')), false);
    });

    // 4. opt_disable_pipeline_profiler persists disabledExtensions before flush & scanner reads it accurately
    await withMockStSandbox({ prefix: 'st-p73-prof-' }, async (sb) => {
        sb.write('server.js', '// st\n');
        sb.write('package.json', JSON.stringify({ version: '1.19.1' }));
        sb.write('public/index.html', '<script type="module" src="./script.js"></script>');
        sb.write('public/script.js', '// st');
        sb.write('data/default-user/settings.json', JSON.stringify({ power_user: {} }));
        sb.write('public/scripts/extensions/third-party/ST-Pipeline-Profiler/index.js', '// profiler');
        sb.write('public/scripts/extensions/third-party/ST-Pipeline-Profiler/manifest.json', JSON.stringify({ display_name: 'ST-Pipeline-Profiler' }));

        const sys = await getSystemInfo();
        const pre = await scanSillyTavern(sb.root, sys, 'default-user');
        assert.equal(pre.stats.settings.pipelineProfilerDisabled, false);
        assert.equal(pre.checks.find(c => c.id === 'opt_disable_pipeline_profiler')?.status, 'needs_patch');

        const app = await applyOptimizations(sb.root, 'default-user', ['opt_disable_pipeline_profiler'], { isAndroid: false, platform: 'win32' });
        assert.equal(app.results.find(r => r.id === 'opt_disable_pipeline_profiler')?.status, 'applied');
        const savedSettings = JSON.parse(fs.readFileSync(path.join(sb.root, 'data/default-user/settings.json'), 'utf8'));
        assert.equal(savedSettings.extension_settings.disabledExtensions.includes('third-party/ST-Pipeline-Profiler'), true);

        const post = await scanSillyTavern(sb.root, sys, 'default-user');
        assert.equal(post.stats.settings.pipelineProfilerDisabled, true);
        assert.equal(post.checks.find(c => c.id === 'opt_disable_pipeline_profiler')?.status, 'already_applied');
    });

    // 5. inspectCorePatches catches partial CLI patches missing any 6e/6f/6g upgrade
    await withMockStSandbox({ prefix: 'st-p73-insp-' }, async (sb) => {
        const chatsFullPatched = [
            'export async function getChatInfo() {',
            '    // buf.indexOf(0x0A, pos)',
            '    const chatData = {}; const isGroup = false; const itemCounter = 1;',
            '    chatData.chat_items = isGroup ? itemCounter : (itemCounter - 1);',
            '}',
            'const chatInfoRamCache = new Map(); const hotChatJsonCache = new Map();',
            '// caches.chats Math.round(budgetMB * 0.12) _stHasChatZstd _stJsonlFileToJsonArray _stStripMqznOnMsg',
            "// router.post('/st-import-large' router.post('/st-save-stream' await _stScanLargeChatFile(pathToFile",
            '// _stStreamChatGetResponse _stCompactChatArrayInPlace _stNdjsonStripStream _stWriteChatAtomic',
            '// _stFastSearchV52 _stRecentParallelV52 _stFastRenameV52 _stChatBufSendV6 getChatJsonBufCached',
            '// _stSaveSafetyShieldV908 _stSaveSafetyShieldV909 _stReadIoStrictV909',
            'function saveChatFile() {',
            '    _stGuardDestructiveChatSave({',
            '    });',
            '}',
        ].join('\n');

        const baseCliPatched = [
            '// application/x-ndjson /api/chats/st-save-stream _stSafeGetChatGuard _stO1NdjsonRead',
            '// _stSaveChatCoalesceV61 setTimeout(_stSnapChatSynced, 0) _stStreamSaveScrollAwareV7',
            '// _stChatLoadSaveGuardV7 _stSaveSafetyShieldV908 _stSaveSafetyShieldV909',
        ].join('\n');

        sb.write('src/endpoints/chats.js', chatsFullPatched);

        // Case A: still has old selectCharacterById clearChat order -> needs_patch
        sb.write('public/script.js', `${baseCliPatched}\n        if (!is_send_press) {\n            setCharacterId(undefined);\n            setCharacterName('');\n            resetSelectedGroup();\n            await clearChat({ clearData: true });\n`);
        assert.equal(inspectCorePatches(sb.root).chatsStatus, 'needs_patch');

        // Case B: still has old (trimmedChat.length === 0 && !metadata?.integrity) guard -> needs_patch
        sb.write('public/script.js', `${baseCliPatched}\n// (trimmedChat.length === 0 && !metadata?.integrity)\n`);
        assert.equal(inspectCorePatches(sb.root).chatsStatus, 'needs_patch');

        // Case C: all old CLI blocks cleanly upgraded -> already_applied
        const { getRuntimeSidecarSpecs } = await import('../modules/core-patch-specs.mjs');
        for (const [tplRel, targetRel] of getRuntimeSidecarSpecs('patch_chats_buffer')) {
            const absTarget = path.join(sb.root, targetRel);
            fs.mkdirSync(path.dirname(absTarget), { recursive: true });
            fs.copyFileSync(path.join(ROOT_DIR, tplRel), absTarget);
        }
        sb.write('public/script.js', baseCliPatched);
        assert.equal(inspectCorePatches(sb.root).chatsStatus, 'already_applied');
    });
});

// ---------------------------------------------------------------------------
// Property 74 (v14.0.5): Force-Overwrite, Sidecar-Changed Propagation & UI Contract
// ---------------------------------------------------------------------------
test('P74a [v14.0.5 Sidecar Propagation]: patch_worldinfo_perf preserves idempotent skipped on identical files, but returns applied when st-lagfix-core.wasm is outdated', async () => {
    const { applyOptimizations } = await import('../modules/patcher.mjs');

    await withMockStSandbox({ prefix: 'st-p74a-wasm-' }, async (sb) => {
        sb.write('server.js', '// st\n');
        sb.write('package.json', JSON.stringify({ version: '1.20.0' }));
        sb.write('data/default-user/settings.json', '{}');
        sb.write('src/endpoints/worldinfo.js', [
            "import fs from 'node:fs';",
            "import { buildServerRamPayload } from '../st-server-ram-core.js';",
            'export const router = { post() {} };',
            "router.post('/names', () => {});",
            "router.post('/server-ram', () => {});",
            "router.post('/edit-entry', () => {}); // characterFilter_schema_migration",
            'const _stWiParsedCache = new Map();',
            'void globalThis.__ST_INVALIDATE_SETTINGS_RESP_CACHE__;',
            'void buildServerRamPayload;',
        ].join('\n'));
        sb.write('public/scripts/world-info.js', [
            'const worldEntryKeyOptionsMap = new Map();',
            'const worldEntryKeyCollator = new Intl.Collator();',
            "const wiNamesEp = '/api/worldinfo/names';",
            'window.__ST_WI_REGEX_CACHE__ = { async scanActiveKeywords() {} };',
            'const _stCreateWiVirtualCtrlV12 = () => ({});',
            'function _stMarkWiDirty() {}',
            'const data = {}; _stMarkWiDirty(data, 0, true);',
            'window.__ST_WI_LRU_STATS__ = () => ({});',
            'function checkTtl(cached, now, ts) { return Boolean(cached && (now - ts) < 300000); }',
            'function _stParseDecoratorsRaw() {}',
            'const _stWiHyperEngineV6 = true;',
            'const _stWiInFlightV61 = new Map();',
            'const _stWiFastSortedV62 = true;',
            'const _stWiQuietLogV63 = true;',
            'void [worldEntryKeyOptionsMap, worldEntryKeyCollator, wiNamesEp, _stCreateWiVirtualCtrlV12, checkTtl, _stParseDecoratorsRaw, _stWiHyperEngineV6, _stWiInFlightV61, _stWiFastSortedV62, _stWiQuietLogV63];',
        ].join('\n'));

        const r1 = await applyOptimizations(sb.root, 'default-user', ['patch_worldinfo_perf'], {
            isAndroid: false,
            platform: 'win32',
            skipPermanentBackup: true,
        });
        assert.equal(r1.ok, true);
        assert.equal(r1.summary?.failed, 0, JSON.stringify(r1.results));
        assert.equal(r1.results?.find((r) => r.id === 'patch_worldinfo_perf')?.status, 'applied');

        const r2 = await applyOptimizations(sb.root, 'default-user', ['patch_worldinfo_perf'], {
            isAndroid: false,
            platform: 'win32',
            skipPermanentBackup: true,
        });
        assert.equal(r2.ok, true);
        assert.equal(r2.results?.find((r) => r.id === 'patch_worldinfo_perf')?.status, 'skipped');

        const wasmDst = path.join(sb.root, 'public/scripts/st-lagfix-core.wasm');
        const outdatedWasm = Buffer.from([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00, 0xde, 0xad]);
        fs.writeFileSync(wasmDst, outdatedWasm);

        const r3 = await applyOptimizations(sb.root, 'default-user', ['patch_worldinfo_perf'], {
            isAndroid: false,
            platform: 'win32',
            skipPermanentBackup: true,
        });
        assert.equal(r3.ok, true);
        assert.equal(r3.summary?.failed, 0, JSON.stringify(r3.results));
        assert.equal(r3.results?.find((r) => r.id === 'patch_worldinfo_perf')?.status, 'applied');
        const expectedWasm = fs.readFileSync(path.join(ROOT_DIR, 'templates/st-lagfix-core.wasm'));
        assert.equal(fs.readFileSync(wasmDst).equals(expectedWasm), true);
    });
});

test('P74b [v14.0.5 Force-Overwrite 6-Patch Suite]: forceOverwrite overwrites SpeedBoost/sidecars/plugin as applied (skipped: 0) and preserves restoreBackup', async () => {
    const { applyOptimizations, restoreBackup } = await import('../modules/patcher.mjs');

    await withMockStSandbox({ prefix: 'st-p74b-force-' }, async (sb) => {
        sb.write('server.js', '// st\n');
        sb.write('package.json', JSON.stringify({ version: '1.20.0' }));
        sb.write('config.yaml', 'enableServerPlugins: true\n');
        sb.write('data/default-user/settings.json', '{}');
        sb.write('public/index.html', '<html><head><!-- [ST-LagFix v13] modulepreload --><!-- [ST-LagFix v14] font-preload --></head><body></body></html>');
        sb.write('src/endpoints/worldinfo.js', [
            "import fs from 'node:fs';",
            "import { buildServerRamPayload } from '../st-server-ram-core.js';",
            'export const router = { post() {} };',
            "router.post('/names', () => {});",
            "router.post('/server-ram', () => {});",
            "router.post('/edit-entry', () => {}); // characterFilter_schema_migration",
            'const _stWiParsedCache = new Map();',
            'void globalThis.__ST_INVALIDATE_SETTINGS_RESP_CACHE__;',
            'void buildServerRamPayload;',
        ].join('\n'));
        sb.write('public/scripts/world-info.js', [
            "import { getOrBuildWiIndex, computeEntryScoreFast } from './st-v8-wi-engine.js';",
            "import { batchPopulateWorldInfoSelects, fastBackfillWorldInfoFields } from './st-v9-wi-client.js';",
            'const worldEntryKeyOptionsMap = new Map();',
            'const worldEntryKeyCollator = new Intl.Collator();',
            "const wiNamesEp = '/api/worldinfo/names';",
            'window.__ST_WI_REGEX_CACHE__ = { async scanActiveKeywords() {} };',
            'const _stCreateWiVirtualCtrlV12 = () => ({});',
            'function _stMarkWiDirty() {}',
            'const data = {}; _stMarkWiDirty(data, 0, true);',
            'window.__ST_WI_LRU_STATS__ = () => ({});',
            'function checkTtl(cached, now, ts) { return Boolean(cached && (now - ts) < 300000); }',
            'function _stParseDecoratorsRaw() {}',
            'const _stWiHyperEngineV6 = true;',
            'const _stWiInFlightV61 = new Map();',
            'const _stWiFastSortedV62 = true;',
            'const _stWiQuietLogV63 = true;',
            'void [getOrBuildWiIndex, computeEntryScoreFast(), batchPopulateWorldInfoSelects(), fastBackfillWorldInfoFields(), worldEntryKeyOptionsMap, worldEntryKeyCollator, wiNamesEp, _stCreateWiVirtualCtrlV12, checkTtl, _stParseDecoratorsRaw, _stWiHyperEngineV6, _stWiInFlightV61, _stWiFastSortedV62, _stWiQuietLogV63];',
        ].join('\n'));
        sb.write('src/endpoints/tokenizers.js', 'function registerV8TokenBatchRoute() {}\nregisterV8TokenBatchRoute();\n');
        sb.write('public/scripts/tokenizers.js', 'function batchCountOpenAIMessages() {} function installTokenPrewarmer() {}\nbatchCountOpenAIMessages(); installTokenPrewarmer(); // _stShardedTokCacheV14\n');
        sb.write('src/endpoints/chats.js', 'function registerV8ChatDeltaRoute() {}\nregisterV8ChatDeltaRoute({ enqueueFileOp: null });\n');
        sb.write('src/endpoints/settings.js', 'function registerV8SettingsPatchRoute() {}\nregisterV8SettingsPatchRoute();\n');
        sb.write('src/endpoints/extensions.js', 'function registerV8BootRoutes() {}\nregisterV8BootRoutes();\n');
        sb.write('src/server-main.js', 'function registerV8HttpOptimizer() {}\nregisterV8HttpOptimizer();\n');
        sb.write('public/scripts/extensions.js', "const ep = '/api/extensions/st-v8-manifests'; void ep;\n");
        sb.write('public/scripts/filters.js', 'function fastSearchWorldInfoUI() {}\nfastSearchWorldInfoUI();\n');
        sb.write('public/script.js', [
            'function renderStreamIncremental() {}',
            'function tryDeltaSaveChat() {}',
            'function saveSettingsWithDelta() {}',
            'function primeSettingsBaseline() {}',
            'function installChatMediaBlobLru() {}',
            'renderStreamIncremental({ syncFlush: false });',
            'tryDeltaSaveChat(); saveSettingsWithDelta(); primeSettingsBaseline(); installChatMediaBlobLru();',
        ].join('\n'));
        sb.write('public/scripts/util/stream-fadein.js', '// _stFadeInSafeHtmlV121\n');

        const sixIds = [
            'opt_mobile_boost_ext',
            'patch_worldinfo_perf',
            'patch_v8_wave1_pipeline',
            'patch_v8_wave2_storage',
            'patch_v8_wave3_boot_ui',
            'patch_v10_server_plugin',
        ];

        const initRun = await applyOptimizations(sb.root, 'default-user', sixIds, {
            isAndroid: false,
            platform: 'win32',
            skipPermanentBackup: true,
        });
        assert.equal(initRun.ok, true);
        assert.equal(initRun.summary?.applied, 6, JSON.stringify(initRun.results));

        const idempotentRun = await applyOptimizations(sb.root, 'default-user', sixIds, {
            isAndroid: false,
            platform: 'win32',
            skipPermanentBackup: true,
        });
        assert.equal(idempotentRun.ok, true);
        assert.equal(idempotentRun.summary?.applied, 0, JSON.stringify(idempotentRun.results));
        assert.equal(idempotentRun.summary?.skipped, 6, JSON.stringify(idempotentRun.results));

        // Force-overwrite on already-identical files must overwrite cleanly & back up pre-run state
        const forceIdenticalRun = await applyOptimizations(sb.root, 'default-user', sixIds, {
            isAndroid: false,
            platform: 'win32',
            forceOverwrite: true,
            skipPermanentBackup: true,
        });
        assert.equal(forceIdenticalRun.ok, true);
        assert.equal(forceIdenticalRun.summary?.applied, 6, JSON.stringify(forceIdenticalRun.results));
        assert.equal(forceIdenticalRun.summary?.skipped, 0, JSON.stringify(forceIdenticalRun.results));
        assert.equal(forceIdenticalRun.summary?.failed, 0, JSON.stringify(forceIdenticalRun.results));
        assert.ok(forceIdenticalRun.backupId);

        // Mutate files to sentinel contents, run forceOverwrite: true, then verify restoreBackup restores originals
        const cssPath = path.join(sb.root, 'public/scripts/extensions/third-party/ST-SpeedBoost/style.css');
        const pluginPath = path.join(sb.root, 'plugins/st-lagfix-server/index.mjs');
        const wasmPath = path.join(sb.root, 'public/scripts/st-lagfix-core.wasm');
        const sentinelCss = '/* pre-run-sentinel-css */\n';
        const sentinelPlugin = '// pre-run-sentinel-plugin\nexport const sentinel = 1;\n';
        const sentinelWasm = Buffer.from([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00, 0xca, 0xfe]);
        fs.writeFileSync(cssPath, sentinelCss, 'utf8');
        fs.writeFileSync(pluginPath, sentinelPlugin, 'utf8');
        fs.writeFileSync(wasmPath, sentinelWasm);

        const forceSentinelRun = await applyOptimizations(sb.root, 'default-user', sixIds, {
            isAndroid: false,
            platform: 'win32',
            forceOverwrite: true,
            skipPermanentBackup: true,
        });
        assert.equal(forceSentinelRun.ok, true);
        assert.equal(forceSentinelRun.summary?.applied, 6, JSON.stringify(forceSentinelRun.results));
        assert.equal(forceSentinelRun.summary?.skipped, 0, JSON.stringify(forceSentinelRun.results));
        assert.notEqual(fs.readFileSync(cssPath, 'utf8'), sentinelCss);
        assert.notEqual(fs.readFileSync(pluginPath, 'utf8'), sentinelPlugin);
        assert.equal(fs.readFileSync(wasmPath).equals(sentinelWasm), false);
        assert.ok(forceSentinelRun.backupId);

        const restored = restoreBackup(sb.root, forceSentinelRun.backupId);
        assert.equal(restored.ok, true, JSON.stringify(restored));
        assert.equal(fs.readFileSync(cssPath, 'utf8'), sentinelCss);
        assert.equal(fs.readFileSync(pluginPath, 'utf8'), sentinelPlugin);
        assert.equal(fs.readFileSync(wasmPath).equals(sentinelWasm), true);
    });
});

test('P74c [v14.0.5 Primitives]: deploySpeedBoostFiles & deployTemplateSidecars respect forceOverwrite and run syntax checks', async () => {
    const {
        BackupSession,
        deploySpeedBoostFiles,
        deployTemplateSidecars,
    } = await import('../modules/patch-primitives.mjs');

    await withMockStSandbox({ prefix: 'st-p74c-prim-' }, async (sb) => {
        const srcSb = path.join(ROOT_DIR, 'extensions/ST-SpeedBoost');
        const dstSb = path.join(sb.root, 'public/scripts/extensions/third-party/ST-SpeedBoost');

        const bk1 = new BackupSession(sb.root, 'default-user', ['sb']);
        const firstSb = await deploySpeedBoostFiles(srcSb, dstSb, { backup: bk1 });
        assert.equal(firstSb.ok, true);
        assert.ok(firstSb.copied > 0);

        const bk2 = new BackupSession(sb.root, 'default-user', ['sb']);
        const secondSb = await deploySpeedBoostFiles(srcSb, dstSb, { backup: bk2, forceOverwrite: false });
        assert.equal(secondSb.ok, true);
        assert.equal(secondSb.copied, 0);

        const bk3 = new BackupSession(sb.root, 'default-user', ['sb']);
        const forcedSb = await deploySpeedBoostFiles(srcSb, dstSb, { backup: bk3, forceOverwrite: true });
        assert.equal(forcedSb.ok, true);
        assert.equal(forcedSb.copied, firstSb.copied);
        assert.equal(bk3.entries.some((e) => e.action === 'modified' && e.relPath.endsWith('index.js')), true);

        const sidecarSpecs = [
            ['templates/st-v12-wasm-bridge.js', 'public/scripts/st-v12-wasm-bridge.js', 'WASM Bridge'],
            ['templates/st-lagfix-core.wasm', 'public/scripts/st-lagfix-core.wasm', 'WASM Core'],
        ];

        const sbk1 = new BackupSession(sb.root, 'default-user', ['sc']);
        const firstSc = await deployTemplateSidecars(sb.root, sbk1, sidecarSpecs);
        assert.equal(firstSc.ok, true);
        assert.equal(firstSc.changedCount, 2);

        const sbk2 = new BackupSession(sb.root, 'default-user', ['sc']);
        const secondSc = await deployTemplateSidecars(sb.root, sbk2, sidecarSpecs, { forceOverwrite: false });
        assert.equal(secondSc.ok, true);
        assert.equal(secondSc.changedCount, 0);

        const sbk3 = new BackupSession(sb.root, 'default-user', ['sc']);
        const forcedSc = await deployTemplateSidecars(sb.root, sbk3, sidecarSpecs, { forceOverwrite: true });
        assert.equal(forcedSc.ok, true);
        assert.equal(forcedSc.changedCount, 2);
        assert.deepEqual(forcedSc.appliedLabels, ['WASM Bridge', 'WASM Core']);
        assert.equal(sbk3.entries.filter((e) => e.action === 'modified').length, 2);
    });
});

test('P74d [v14.0.5 Web UI Contract]: public/js/main.mjs sends forceOverwrite: true for both /api/apply and /api/clean-reinstall', () => {
    const mainSrc = fs.readFileSync(path.join(ROOT_DIR, 'public/js/main.mjs'), 'utf8');
    const applyMatch = mainSrc.match(/postMutation\('\/api\/apply',\s*\{[\s\S]*?options:\s*\{([\s\S]*?)\},/);
    const cleanMatch = mainSrc.match(/postMutation\('\/api\/clean-reinstall',\s*\{[\s\S]*?options:\s*\{([\s\S]*?)\},/);
    assert.ok(applyMatch, 'Expected /api/apply postMutation options block in public/js/main.mjs');
    assert.ok(cleanMatch, 'Expected /api/clean-reinstall postMutation options block in public/js/main.mjs');
    assert.match(applyMatch[1], /\bforceOverwrite:\s*true\b/);
    assert.match(cleanMatch[1], /\bforceOverwrite:\s*true\b/);
});

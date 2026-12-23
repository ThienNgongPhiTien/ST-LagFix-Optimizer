import { ST_SPEEDBOOST_FILES } from './st-workspace.mjs';

/**
 * Single Source of Truth for sidecar deployments and core-hook predicates shared
 * between patch modules (`modules/patches/*.mjs`) and `modules/core-patch-inspector.mjs`.
 */
export const WASM_CORE_SIDECARS = [
    ['templates/st-v12-wasm-bridge.js', 'public/scripts/st-v12-wasm-bridge.js', 'V12.2 Rust-WASM Math Bridge (Safe JS Fallback)'],
    ['templates/st-lagfix-core.wasm', 'public/scripts/st-lagfix-core.wasm', 'V12.2 Rust-WASM Pure Math Kernel (0 WASI)'],
];

const CHAT_IO_SIDECAR = [
    ['templates/st-v8-chat-io.js', 'public/scripts/st-v8-chat-io.js', 'S3 Frontend Chat IO & Delta Tracker'],
];

const STORAGE_ENGINE_SIDECAR = [
    ['templates/st-v8-storage-engine.js', 'src/st-v8-storage-engine.js', 'S3 Backend Chat Storage & Stream Engine'],
];

const SETTINGS_ENGINE_SIDECAR = [
    ['templates/st-v8-settings-engine.js', 'src/st-v8-settings-engine.js', 'S4 Backend Settings & Buffer Helper Engine'],
];

const WI_ENGINE_SIDECAR = [
    ['templates/st-v8-wi-engine.js', 'public/scripts/st-v8-wi-engine.js', 'S1 World Info LRU + Scan Memo'],
];

export const SHARED_SIDECAR_DEPS = Object.freeze({
    patch_chats_buffer: [...CHAT_IO_SIDECAR, ...STORAGE_ENGINE_SIDECAR, ...WASM_CORE_SIDECARS],
    patch_tokenizer_cache: SETTINGS_ENGINE_SIDECAR,
    patch_ram_caches: SETTINGS_ENGINE_SIDECAR,
    patch_openai_presets_lazy: SETTINGS_ENGINE_SIDECAR,
    patch_worldinfo_perf: [...WI_ENGINE_SIDECAR, ...WASM_CORE_SIDECARS],
    patch_frontend_render_perf: WASM_CORE_SIDECARS,
    patch_v8_wave2_storage: WASM_CORE_SIDECARS,
    patch_v8_wave3_boot_ui: WASM_CORE_SIDECARS,
});

export const CORE_PATCH_SIDECARS = {
    patch_png_simd: [
        ['templates/st-png-encode.js', 'src/png/encode.js', 'src/png/encode.js (SIMD CRC32)'],
        ['templates/st-character-card-parser.js', 'src/character-card-parser.js', 'src/character-card-parser.js (Zero-Copy PNG)'],
    ],
    patch_png_workers: [
        ['templates/st-card-worker.js', 'src/png/card-worker.js', 'src/png/card-worker.js (Multi-core PNG Worker)'],
    ],
    patch_sqlite_index: [
        ['templates/st-sqlite-store.js', 'src/st-sqlite-store.js', 'src/st-sqlite-store.js (WAL + Contentless FTS5 + tự phục hồi)'],
    ],
    patch_v8_wave1_pipeline: [
        ['templates/st-v8-wi-engine.js', 'public/scripts/st-v8-wi-engine.js', 'S1 World Info LRU + Scan Memo'],
        ['templates/st-v8-token-engine.js', 'src/st-v8-token-engine.js', 'S2 Backend Token Batch Route'],
        ['templates/st-v8-token-client.js', 'public/scripts/st-v8-token-client.js', 'S2 Frontend Token Batch + Prewarm'],
        ['templates/st-v8-stream-renderer.js', 'public/scripts/st-v8-stream-renderer.js', 'A2 Incremental AI Streaming O(T)'],
        ['templates/st-v12-token-worker.js', 'public/scripts/st-v12-token-worker.js', 'V12 Browser Worker Tokenizer'],
        ...WASM_CORE_SIDECARS,
    ],
    patch_v8_wave2_storage: [
        ['templates/st-v8-storage-engine.js', 'src/st-v8-storage-engine.js', 'S3 Backend Chat Delta-Save Engine'],
        ['templates/st-v8-chat-io.js', 'public/scripts/st-v8-chat-io.js', 'S3 Frontend Chat Delta Tracker'],
        ['templates/st-v8-settings-engine.js', 'src/st-v8-settings-engine.js', 'S4 Backend Settings Delta-Patch Engine'],
        ['templates/st-v8-settings-client.js', 'public/scripts/st-v8-settings-client.js', 'S4 Frontend Sliced Settings Delta Client'],
    ],
    patch_v8_wave3_boot_ui: [
        ['templates/st-v8-boot-engine.js', 'src/st-v8-boot-engine.js', 'S5 Backend Extension Manifest Indexer'],
        ['templates/st-v8-http-engine.js', 'src/st-v8-http-engine.js', 'B6 HTTP Static RAM/ETag + Early Hints'],
        ['templates/st-v10-plugin-client.js', 'public/scripts/st-v10-plugin-client.js', 'V10 Plugin-First Transport Adapter'],
        ['templates/st-v9-wi-shared.js', 'public/scripts/st-v9-wi-shared.js', 'A4+S4 World Info Shared Engine'],
        ['templates/st-v9-wi-client.js', 'public/scripts/st-v9-wi-client.js', 'A4+S4 World Info Client Engine'],
        ['templates/st-v8-media-lru.js', 'public/scripts/st-v8-media-lru.js', 'A6 Chat Media Blob LRU'],
        ['templates/st-v12-compute-worker.js', 'public/scripts/st-v12-compute-worker.js', 'V12 Lightweight Compute Worker'],
        ['templates/st-v12-worker-client.js', 'public/scripts/st-v12-worker-client.js', 'V12 Compute Worker Client'],
    ],
    patch_v8_wave4_final: [
        ['templates/st-v8-ext-loader.js', 'public/scripts/st-v8-ext-loader.js', 'A1 DAG Parallel Extension Loader'],
        ['templates/st-v9-closed-dom.js', 'public/scripts/st-v9-closed-dom.js', 'A4+A3-v9 Closed DOM Lifecycle'],
        ['templates/st-v8-event-lanes.js', 'public/scripts/st-v8-event-lanes.js', 'A5 Event Lane Scheduler'],
        ['templates/st-v8-vars-intern.js', 'public/scripts/st-v8-vars-intern.js', 'A6 Structural Sharing Variables Intern'],
        ['templates/st-v8-sw.js', 'public/st-v8-sw.js', 'A3 Asset Service Worker'],
        ['templates/st-v8-hover-prewarm.js', 'public/scripts/st-v8-hover-prewarm.js', 'B3 Hover Prewarm'],
    ],
    patch_v9_wave1_foundation: [
        ['templates/st-v9-var-firewall.js', 'src/st-v9-var-firewall.js', 'S1-v9 Cross-Chat Variables Firewall'],
        ['templates/st-v9-cdn-cache.js', 'src/st-v9-cdn-cache.js', 'S2-v9 Local CDN Cache & Comfy Breaker'],
        ['templates/st-v9-fetch-shield.js', 'public/scripts/st-v9-fetch-shield.js', 'S2-v9 Frontend Fetch Shield'],
        ['templates/st-v9-switch-guard.js', 'public/scripts/st-v9-switch-guard.js', 'A2-v9 Abortable Card Switch Guard'],
    ],
    patch_v9_wave2_boot_dom: [
        ['templates/st-v9-iframe-scheduler.js', 'public/scripts/st-v9-iframe-scheduler.js', 'S3-v9 Iframe Scheduler & Vibrant Cache'],
        ['templates/st-v9-wi-pager.js', 'src/st-v9-wi-pager.js', 'S4-v9 World Info Server Pager'],
        ['templates/st-v9-selection-guard.js', 'public/scripts/st-v9-selection-guard.js', 'B2-v9 SelectionChange Throttle Guard'],
    ],
    patch_v9_wave3_final: [
        ['templates/st-v9-charlist-virtual.js', 'public/scripts/st-v9-charlist-virtual.js', 'A4-v9 Virtual Character List'],
        ['templates/st-v9-chat-async-prewarm.js', 'src/st-v9-chat-async-prewarm.js', 'A5-v9 Async Prewarm & LAN Zstd'],
        ['templates/st-v9-prompt-memo.js', 'public/scripts/st-v9-prompt-memo.js', 'A6-v9 Prompt Static-Turn Memo'],
        ['templates/st-v9-compile-cache.js', 'src/st-v9-compile-cache.js', 'B3-v9 Node Compile Cache'],
        ['templates/st-v9-preset-mirror.js', 'public/scripts/st-v9-preset-mirror.js', 'B4-v9 IndexedDB Preset Mirror'],
    ],
    patch_worldinfo_perf: [
        ['templates/st-server-ram-core.js', 'src/st-server-ram-core.js', 'Server RAM Core Policy Engine'],
        ['templates/st-v12-wi-virtualizer.js', 'public/scripts/st-v12-wi-virtualizer.js', 'V12 World Info Virtualizer Sidecar'],
    ],
    patch_frontend_render_perf: [
        ['templates/st-v12-regex-virtualizer.js', 'public/scripts/st-v12-regex-virtualizer.js', 'V12 Regex Virtualizer & Plan Sidecar'],
        ['templates/st-v12-heavy-code-shield.js', 'public/scripts/st-v12-heavy-code-shield.js', 'V12.3 Heavy Code Shield & SVG Icon Cache Sidecar'],
    ],
    patch_v10_server_plugin: [
        ['templates/st-v10-server-plugin.mjs', 'plugins/st-lagfix-server/index.mjs', 'plugins/st-lagfix-server/index.mjs'],
    ],
};

/**
 * Checks whether `src/endpoints/extensions.js` still has the unguarded recursive delete
 * that fails on Windows `.git` read-only pack files / transient locks (`HTTP 500`).
 */
export function needsSafeExtDeletePatch(src) {
    if (!src) return false;
    return src.includes('await fs.promises.rm(extensionPath, { recursive: true });') && !src.includes('_stSafeExtDeleteV111');
}

/**
 * Returns the sidecar deployment tuples `[templateRel, targetRel, label]` for `patchId`.
 */
export function getPatchSidecarSpecs(patchId) {
    return CORE_PATCH_SIDECARS[patchId] || [];
}

/**
 * Returns owned sidecars plus shared runtime sidecar dependencies deployed with `patchId`.
 */
export function getRuntimeSidecarSpecs(patchId) {
    return [
        ...(CORE_PATCH_SIDECARS[patchId] || []),
        ...(SHARED_SIDECAR_DEPS[patchId] || []),
    ];
}

/**
 * Returns all unique shipped sidecar target paths across CORE_PATCH_SIDECARS and ST-SpeedBoost.
 */
export function collectAllShippedSidecarTargets() {
    const targets = new Set();
    for (const specs of Object.values(CORE_PATCH_SIDECARS)) {
        for (const [, targetRel] of specs) {
            if (targetRel) targets.add(targetRel);
        }
    }
    for (const file of ST_SPEEDBOOST_FILES) {
        targets.add(`public/scripts/extensions/third-party/ST-SpeedBoost/${file}`);
    }
    return [...targets];
}

/**
 * Checks whether all shipped sidecar files for `patchId` are installed and byte-equal.
 */
export function arePatchSidecarsUpToDate(patchId, readFn, sidecarUpToDateFn) {
    const specs = [...getPatchSidecarSpecs(patchId), ...(SHARED_SIDECAR_DEPS[patchId] || [])];
    if (specs.length === 0) return true;
    const seen = new Set();
    for (const [templateRel, targetRel] of specs) {
        if (seen.has(targetRel)) continue;
        seen.add(targetRel);
        if (!sidecarUpToDateFn(readFn(targetRel), templateRel)) return false;
    }
    return true;
}

const OLD_SELECT_CHAR_ORDER_CLI = "        if (!is_send_press) {\n            setCharacterId(undefined);\n            setCharacterName('');\n            resetSelectedGroup();\n            await clearChat({ clearData: true });";
const PRE_RESULT_ANCHOR_CLI = "        if (!chat_metadata.integrity) {\n            chat_metadata.integrity = uuidv4();\n        }\n        await getChatResult();";

/**
 * Shared per-file hook predicates used identically by patchers and `inspectCorePatches`.
 */
export const CORE_HOOK_PREDICATES = {
    // PNG + Characters
    'patch_png_simd::src/png/encode.js': (src) =>
        src.includes('zlib.crc32') && src.includes('hasNativeCrc32'),
    'patch_png_simd::src/character-card-parser.js': (src) =>
        src.includes('extractChunksFast') && src.includes('zlib.crc32'),
    'patch_quickreply_list::src/endpoints/quick-replies.js': (src) =>
        src.includes("router.post('/st-list'"),
    'patch_quickreply_list::public/scripts/extensions/quick-reply/index.js': (src) =>
        src.includes('/api/quick-replies/st-list'),
    'patch_characters_cache::src/endpoints/characters.js': (src) =>
        src.includes('const shallowCache = new Map()')
        && src.includes('if (shallow && shallowCache.has(cacheKey))')
        && src.includes('_stCharChatCacheV52')
        && src.includes('_stCharAllBufCacheV6')
        && src.includes('_stWriteCharAllInvV1122')
        && src.includes('_stWriteCharAllInvV113')
        && src.includes('_stInvalidateCharCachesV114')
        && /if \(cachedData\)\s*\{\s*(?:!isAndroid && )?memoryCache\.set\(cacheKey, cachedData\)/.test(src),
    'patch_png_workers::src/endpoints/characters.js': (src) =>
        src.includes('prewarmCharactersMultiCore'),

    'patch_server_misc::src/endpoints/extensions.js': (src) =>
        src.includes('_stSafeExtDeleteV111') && !needsSafeExtDeletePatch(src),

    // SQLite L2 hooks
    'patch_sqlite_index::src/endpoints/chats.js': (src) =>
        src.includes('stSqliteStore.getChatMeta(')
        && src.includes('stSqliteStore.guardChatSizeDrop(')
        && src.includes('stSqliteStore.saveVaultSnapshotAsync(')
        && src.includes('const _rawFtsMatches =')
        && /tryDeleteFile\(chatFilePath\)\)\s*\{\s*invalidateChatRamCaches\(chatFilePath\)/.test(src),
    'patch_sqlite_index::src/endpoints/worldinfo.js': (src) =>
        src.includes('stSqliteStore.getWorldInfoMeta(')
        && src.includes("router.post('/sqlite-clear'")
        && src.includes("router.post('/sqlite-fts'")
        && src.includes("router.post('/st-search'")
        && src.includes("router.post('/sqlite-vault-list'")
        && src.includes("router.post('/sqlite-vault-restore'")
        && !src.includes("router.post('/sqlite-clear', (_request, response)")
        && !src.includes("router.post('/sqlite-vault-list', (request, response) => {\n    try {"),
    'patch_sqlite_index::src/endpoints/tokenizers.js': (src) =>
        src.includes('stSqliteStore.getTokenCount(')
        && src.includes('stSqliteStore.putTokenCount(')
        && src.includes('this._stTokModel')
        && src.includes("!String(key).startsWith('mem:')"),
    'patch_sqlite_index::src/endpoints/characters.js': (src) =>
        src.includes('stSqliteStore.getCharShallow(')
        && src.includes('stSqliteStore.putCharShallow('),
    'patch_sqlite_index::src/endpoints/settings.js': (src) =>
        !src.includes('setCappedMap(presetFileCache') || src.includes('stSqliteStore.putPresetMeta('),

    // Wave 1
    'patch_v8_wave1_pipeline::public/scripts/world-info.js': (src) =>
        src.includes('st-v8-wi-engine.js') && src.includes('computeEntryScoreFast('),
    'patch_v8_wave1_pipeline::src/endpoints/tokenizers.js': (src) =>
        src.includes('registerV8TokenBatchRoute('),
    'patch_v8_wave1_pipeline::public/scripts/tokenizers.js': (src) =>
        src.includes('batchCountOpenAIMessages(') && src.includes('installTokenPrewarmer(')
        && (!src.includes("await objectStore.setItem('tokenCache', tokenCache);") || src.includes('_stDebounceTokCacheV119')),
    'patch_v8_wave1_pipeline::public/script.js': (src) =>
        src.includes('renderStreamIncremental(') && src.includes('syncFlush: false'),
    'patch_v8_wave1_pipeline::public/scripts/util/stream-fadein.js': (src) =>
        src.includes('_stFadeInSafeHtmlV121'),

    // Wave 2
    'patch_v8_wave2_storage::src/endpoints/chats.js': (src) =>
        src.includes('registerV8ChatDeltaRoute(')
        && src.includes('enqueueFileOp:'),
    'patch_v8_wave2_storage::src/endpoints/settings.js': (src) =>
        src.includes('registerV8SettingsPatchRoute('),
    'patch_v8_wave2_storage::public/script.js': (src) =>
        src.includes('tryDeltaSaveChat(') && src.includes('saveSettingsWithDelta(') && src.includes('primeSettingsBaseline('),

    // World Info / Tokenizer / Chats / RAM Caches / Lazy OpenAI / Macros 2.0 / Frontend Render / Server Misc
    'patch_worldinfo_perf::src/endpoints/worldinfo.js': (src) =>
        src.includes("router.post('/names'")
        && src.includes("router.post('/server-ram'")
        && src.includes('../st-server-ram-core.js')
        && src.includes("router.post('/edit-entry'")
        && src.includes('characterFilter_schema_migration')
        && src.includes('_stWiParsedCache')
        && !src.includes('raw: jsonText, buf: null')
        && src.includes('__ST_INVALIDATE_SETTINGS_RESP_CACHE__')
        && (!src.includes('applyServerRamUpdate(') || src.includes('_stRequireMultiUserAdmin'))
        && (!src.includes('function _stWriteWorldInfoAtomic(') || src.includes('_stEnqueueWiOp')),
    'patch_worldinfo_perf::public/scripts/world-info.js': (src) =>
        src.includes('worldEntryKeyOptionsMap')
        && src.includes('worldEntryKeyCollator')
        && src.includes('/api/worldinfo/names')
        && src.includes('window.__ST_WI_REGEX_CACHE__')
        && src.includes('async scanActiveKeywords()')
        && (src.includes('_stCreateWiVirtualCtrlV12')
            || (src.includes('_stWiPosIdxMap')
                && src.includes('__stWiVirtV47')
                && src.includes('h <= 360')
                && src.includes('fillDormantRow(el, entry, isExpanded)')
                && src.includes("r.prob.style.width = 'calc(3em + 15px)';")))
        && src.includes('_stMarkWiDirty(data, 0, true);')
        && src.includes('window.__ST_WI_LRU_STATS__')
        && src.includes('(now - ts) < 300000)')
        && src.includes('_stParseDecoratorsRaw')
        && src.includes('_stWiHyperEngineV6')
        && src.includes('_stWiInFlightV61')
        && src.includes('_stWiFastSortedV62')
        && src.includes('_stWiQuietLogV63')
        && !src.includes('const originalAN = context.extensionPrompts[NOTE_MODULE_NAME].value;')
        && (!src.includes('detectScroller()') || src.includes('_stWiScrollerCacheV114'))
        && (!src.includes('let ignoresBudget = newEntries.filter(e => e.ignoreBudget).length;') || src.includes('_stWiBatchTokV1191'))
        && (!src.includes("import { Fuse } from '../lib.js';") || src.includes('./st-v12-wi-virtualizer.js')),
    'patch_chats_buffer::src/endpoints/chats.js': (src) => {
        const hasStreamCompleteFixV112 = (!src.includes("router.post('/st-save-stream',") || src.includes('_stStreamCompleteFixV112'))
            && !src.includes('clientAborted || request.aborted || request.destroyed || !request.complete')
            && !src.includes('clientAborted || request.aborted || request.destroyed)');
        const hasWinSafeRenameV112 = (!src.includes('function _stWriteChatAtomic(filePath, jsonlData) {') || (src.includes('_stWinSafeRenameV112') && src.includes('async function _stRenameFileWindowsSafe(')))
            && !src.includes('await fs.promises.rename(pathToOriginalFile, pathToRenamedFile);');
        const hasIntegrityRaceFixV1131 = (
            (!src.includes('function _stWriteChatAtomic(filePath, jsonlData) {') || src.includes('async function _stWriteChatAtomicDirect('))
            && (!src.includes('function _stInspectDiskChatHead(') || src.includes('function _stTryHealMissingIntegritySlug('))
            && (!src.includes('async function _stStreamChatGetResponse(') || src.includes('_stIntegrityRaceFixV1131'))
            && (!src.includes("router.post('/st-save-stream',") || (!src.includes('let abortedIntegrity = false;') && src.includes('_stIntegrityRaceFixV1131')))
            && (!src.includes('const chatIntegritySlug = doIntegrityCheck') || !src.includes('await _stWriteChatAtomic(filePath, jsonlData);') || src.includes('await _stWriteChatAtomicDirect(filePath, _stFinalJsonl);'))
            && (!src.includes('await _stWriteChatAtomicDirect(filePath, _stFinalJsonl);') || src.includes('_stPrewarmHotChatFromJsonl(filePath, _stFinalJsonl);') || !src.includes('_stPrewarmHotChatFromJsonl(filePath, jsonlData);'))
            && !src.includes('        await _stRenameFileWindowsSafe(pathToOriginalFile, pathToRenamedFile);')
        );
        const hasSafeIntegrityWrapperV1151 = !src.includes('function _stTryHealMissingIntegritySlug(')
            || (
                src.includes('_stCheckChatIntegritySafeV1151')
                && !src.includes('if (doIntegrityCheck && !await checkChatIntegrity(filePath, chatIntegritySlug)) {')
                && !src.includes('if (checkIntegrity && !force && !(await checkChatIntegrity(chatFilePath, savedHeaderSlug))) {')
            );
        const hasFastSearch = src.includes('_stFastSearchV52') || src.includes('const createTextMatcher =');
        const hasRecentParallel = src.includes('_stRecentParallelV52') || src.includes('const allChatFiles = await listAllChatFiles(');
        return src.includes('buf.indexOf(0x0A, pos)')
            && src.includes('const chatInfoRamCache = new Map()')
            && src.includes('const hotChatJsonCache = new Map()')
            && src.includes('caches.chats')
            && src.includes('Math.round(budgetMB * 0.12)')
            && src.includes('_stHasChatZstd')
            && src.includes('_stJsonlFileToJsonArray')
            && (src.includes('_stStripMsgMqznClones') || src.includes('_stStripMqznOnMsg'))
            && src.includes("router.post('/st-import-large'")
            && src.includes("router.post('/st-save-stream'")
            && src.includes('await _stScanLargeChatFile(pathToFile')
            && src.includes('_stStreamChatGetResponse')
            && src.includes('_stCompactChatArrayInPlace')
            && src.includes('_stNdjsonStripStream')
            && src.includes('_stWriteChatAtomic')
            && hasFastSearch
            && hasRecentParallel
            && src.includes('_stFastRenameV52')
            && src.includes('_stChatBufSendV6')
            && src.includes('getChatJsonBufCached')
            && src.includes('_stSaveSafetyShieldV908')
            && src.includes('_stSaveSafetyShieldV909')
            && src.includes('_stReadIoStrictV909')
            && /^\s{4,8}_stGuardDestructiveChatSave\(\{/m.test(src)
            && !src.includes('const outLine = line;')
            && !src.includes("fs.promises.writeFile(backupFile, data, 'utf8')")
            && !src.includes('await fs.promises.copyFile(sourceFilePath, backupFile);')
            && (!src.includes('let _stProcessExiting = false;') || src.includes("process.prependListener('SIGINT', _stFlushAllChatBackupsSync)"))
            && hasStreamCompleteFixV112
            && hasWinSafeRenameV112
            && hasIntegrityRaceFixV1131
            && hasSafeIntegrityWrapperV1151
            && (!/^router\.post\(['"]\/st-import-large['"],\s*async function \(request, response\) \{/m.test(src) || src.includes('_stImportLargeHardenedV123'))
            && (!src.includes("await _stStreamWriteChunk(response, '[');") || src.includes('_stOnResClose'));
    },
    'patch_chats_buffer::public/script.js': (src) => {
        const hasLegacySaveDispatchCli = src.includes('result = await _stSendStreamSave();')
            && (!src.includes('result.status === 499') || !src.includes('result.status === 413 || result.status >= 500') || src.includes('_stApproxBytes > 64 * 1024 * 1024'));
        const normCli = src.includes('\r') ? src.replace(/\r\n/g, '\n') : src;
        return src.includes('application/x-ndjson')
            && src.includes('/api/chats/st-save-stream')
            && src.includes('_stSafeGetChatGuard')
            && src.includes('_stO1NdjsonRead')
            && src.includes('_stSaveChatCoalesceV61')
            && src.includes('setTimeout(_stSnapChatSynced, 0)')
            && src.includes('_stStreamSaveScrollAwareV7')
            && src.includes('_stChatLoadSaveGuardV7')
            && src.includes('_stSaveSafetyShieldV908')
            && src.includes('_stSaveSafetyShieldV909')
            && (!src.includes('let _stApproxBytes =') || src.includes('_stMvuSaveEstV1132'))
            && (!src.includes("const blob = new Blob(") || src.includes('_stChunkedBlobSaveV1132'))
            && (!src.includes('const _stSendStreamSave = async () => {') || (src.includes('_stSaveIntegrityGuardV1131') && src.includes('_stSaveIntegrityGuardV1132')))
            && (!src.includes("decoder.decode(value, { stream: true })") || src.includes('let _stReadBytes = 0;'))
            && !src.includes('avatar_url: String(characters[this_chid].avatar')
            && !src.includes('                    ch_name: characters[this_chid].name,')
            && !normCli.includes('await clearChat({ clearData: true });\n\n    chat_file_for_del = getCurrentChatDetails()?.sessionName;')
            && !normCli.includes('await waitUntilCondition(() => !isChatSaving, 1800, 15).catch(() => {});')
            && !src.includes('_stDeferredMetaOnly || _stDeferredFullSave')
            && !src.includes('_stInChatChanged = true')
            && !normCli.includes(OLD_SELECT_CHAR_ORDER_CLI)
            && !normCli.includes(PRE_RESULT_ANCHOR_CLI)
            && !src.includes('const _stKeepRecent = 30;')
            && !src.includes('let _stEstHeavy =')
            && !src.includes('(trimmedChat.length === 0 && !metadata?.integrity)')
            && !hasLegacySaveDispatchCli
            && (!src.includes('async function _stSaveChatConditionalCore({ newChat = false } = {}) {') || src.includes('_stPreSendSaveOptV119'));
    },
    'patch_tokenizer_cache::src/endpoints/tokenizers.js': (src) =>
        src.includes('const tokenCountInFlight = new Map()')
        && src.includes('async function countSpTextChunked(')
        && src.includes('caches.tokenizers')
        && src.includes('Math.round(mb * 4)')
        && src.includes('_stHasFastHash')
        && src.includes('_stWebTokChunkV52')
        && src.includes('_stTikFieldCacheV52')
        && src.includes('_stTokLoadDedupV52'),
    'patch_ram_caches::src/endpoints/worldinfo.js': (src) => {
        const hasWiListRoute = src.includes("router.post('/list', async (request, response) => {");
        const hasRawCache = src.includes('const worldInfoRawCache = new Map()');
        const hasMetaCache = !hasWiListRoute || (src.includes('const worldInfoMetaCache = new Map()') && src.includes('_stWiListPoolV52'));
        const hasAutoScale = src.includes('caches.worldinfo') && src.includes('Math.round(mb * 0.06)') && src.includes('_stHasWiZstd') && src.includes('_stWiBufSendV6') && src.includes('getWorldInfoBufCached');
        return hasRawCache && hasMetaCache && hasAutoScale;
    },
    'patch_ram_caches::src/endpoints/settings.js': (src) =>
        src.includes('const presetFileCache = new Map()')
        && src.includes('_stSettingsRamCache')
        && src.includes('_stWriteSettingsCoalesced')
        && src.includes('parsedDirFileCache.get(')
        && src.includes('_stSettingsHyperV6')
        && src.includes('_stSettingsRespBufCache.get(')
        && !src.includes('sanitize(activeOpenAIName)')
        && !src.includes('buf.indexOf(\'"preset_settings_openai"\')')
        && src.includes('let _stSettingsEntry = null;'),
    'patch_ram_caches::public/script.js': (src) =>
        src.includes('_stSettingsNoopGuardV53')
        && src.includes('_stSlicedSettingsSaveV7')
        && src.includes('_stSlicedSettingsSaveV113')
        && src.includes('export async function saveSettings(loopCounter = 0) {')
        && !src.includes('export let _stLastSavedSettingsBody'),
    'patch_ram_caches::src/endpoints/thumbnails.js': (src) =>
        src.includes('const thumbRamCache = new Map()')
        && src.includes('caches.thumbnails')
        && src.includes('Math.round(mb * 0.03)')
        && src.includes('_stThumbEtagV52')
        && src.includes('_stThumbMissingCacheV114'),
    'patch_openai_presets_lazy::src/endpoints/presets.js': (src) =>
        src.includes("router.post('/st-get-openai'")
        && src.includes('caches.presets')
        && src.includes('Math.round(mb * 0.04)')
        && src.includes('_stAsyncPresetSaveV52')
        && src.includes('_stPresetBufSendV6'),
    'patch_openai_presets_lazy::src/endpoints/settings.js': (src) =>
        src.includes('const wantsLazyOpenAI = request.body?.st_lazy_openai === true;'),
    'patch_openai_presets_lazy::public/script.js': (src) =>
        src.includes('st_lazy_openai: true'),
    'patch_openai_presets_lazy::public/scripts/openai.js': (src) =>
        src.includes('data.openai_settings_lazy === true')
        && (!src.includes('async squashSystemMessages() {') || src.includes('_stFastSquashV119'))
        && (!src.includes("await addToChatCompletion('worldInfoBefore');") || src.includes('_stPreWarmAllPromptsV121'))
        && (!src.includes('for (let index = 0; index < chatPool.length; index++) {') || src.includes('_stPreBatchTokV121')),
    'patch_macros2_perf::public/scripts/macros/engine/MacroEngine.js': (src) =>
        src.includes("if (!preProcessed.includes('{{'))")
        && (src.includes('_stTrimFastRe') || !src.includes("source: 'core:legacy-trim'")),
    'patch_macros2_perf::public/scripts/macros/engine/MacroLexer.js': (src) =>
        src.includes('_stMatchPlaintext'),
    'patch_macros2_perf::public/scripts/macros/engine/MacroParser.js': (src) =>
        src.includes('const _macroCstCache = new Map()'),
    'patch_frontend_render_perf::public/script.js': (src) =>
        src.includes('const _stMid = Number(messageId);')
        && !src.includes('&& !chat[_stMid].is_system)')
        && !src.includes('prefetchTemplates([')
        && src.includes('_stChatScrollRafHandler')
        && src.includes('_stBaseStreamInterval')
        && src.includes('_stSvgTextCache')
        && !src.includes('Math.min(250, Math.round(_stRenderDt * 1.8))')
        && src.includes('_stInstantDrawerSwitch')
        && src.includes('_stInstantExtraBtns')
        && src.includes('_stChatFrag')
        && src.includes('_stPopperNoScroll')
        && src.includes('_stRawSettingsObjV6')
        && src.includes('_stFastMsgFmtV6')
        && src.includes('_stCharFragV6')
        && src.includes('_stProgressivePrintV7')
        && src.includes('_stHyperV7')
        && src.includes('_stSlicedShowMoreV114')
        && (!src.includes('export function addCopyToCodeBlocks(messageElement) {') || src.includes('_stHeavyCodeShieldV123')),
    'patch_frontend_render_perf::public/scripts/PromptManager.js': (src) =>
        src.includes('_stFastPromptToggleV51')
        && src.includes('_stLazyDragV7')
        && src.includes('_stLazyDragV114'),
    'patch_frontend_render_perf::public/scripts/a11y.js': (src) =>
        src.includes('_stA11yFastV113'),
    'patch_frontend_render_perf::public/scripts/extensions/stable-diffusion/index.js': (src) =>
        src.includes('_stPopperNoScrollV7'),
    'patch_frontend_render_perf::public/scripts/chats.js': (src) =>
        src.includes('_stPopperNoScrollV7'),
    'patch_frontend_render_perf::public/scripts/extensions/regex/index.js': (src) => {
        const hasRenderFn = src.includes('function _stRenderRegexWindows');
        return src.includes('_stRegexVirtV7')
            && src.includes('_stRegexShadowFixV107')
            && (src.includes('_stRegexSectionVisFixV1121') || !hasRenderFn)
            && (src.includes('_stRegexDrawerVisFixV113') || !hasRenderFn)
            && (src.includes('_stRegexSmoothVirtV1146') || !hasRenderFn)
            && (src.includes('_stRegexLayoutLockV1148') || !hasRenderFn);
    },
    'patch_frontend_render_perf::public/scripts/extensions.js': (src) =>
        src.includes('_stExtPopperNoScroll')
        && (!src.includes('export function saveMetadataDebounced()') || src.includes('_stMetaDebCoalesceV121')),
    'patch_frontend_render_perf::public/scripts/keyboard.js': (src) =>
        src.includes('_stFastKeyboardObserverV113'),
    'patch_frontend_render_perf::public/scripts/extensions/regex/engine.js': (src) =>
        src.includes('_stFastRegexV6')
        && src.includes('_stFastRegexV114')
        && (!src.includes('function _stExtractRequiredLiteral(') || src.includes('_stRegexEscFixV1221'))
        && (!src.includes('because depth ${depth} is less than minDepth') || src.includes('_stRegexQuietSkipV119'))
        && (!src.includes("import { lodash } from '../../../lib.js';") || (src.includes('../../st-v12-regex-virtualizer.js') && src.includes('_stRegexBatchPrefilterV122'))),
    'patch_frontend_render_perf::public/scripts/extensions/expressions/index.js': (src) =>
        src.includes('_stExprNoThrashV114'),
    'patch_frontend_render_perf::public/scripts/util/showdown-patch.js': (src) =>
        src.includes('const _stSpanBatch = new Map()'),
    'patch_frontend_render_perf::public/scripts/backgrounds.js': (src) =>
        src.includes('function _stFlushBgGallery()'),
    'patch_frontend_render_perf::public/scripts/templates.js': (src) =>
        src.includes('const TEMPLATE_INFLIGHT = new Map()'),
    'patch_frontend_render_perf::public/scripts/request-compression.js': (src) =>
        src.includes('_stSkipLocalhostGzip'),
    'patch_frontend_render_perf::public/scripts/util/StructuredCloneMap.js': (src) =>
        src.includes('_stFastCloneV62'),
    'patch_frontend_render_perf::public/scripts/st-context.js': (src) =>
        src.includes('_stFastContextV62'),
    'patch_frontend_render_perf::public/scripts/dom-handlers.js': (src) =>
        src.includes('_stLazyInputWheelV1172'),
    'patch_frontend_render_perf::public/scripts/utils.js': (src) =>
        src.includes('_stPassiveLongPressV1172'),
    'patch_server_misc::src/server-main.js': (src) =>
        src.includes('isLoopback')
        && src.includes('compression({')
        && src.includes('_stZstdRemoteMiddleware')
        && src.includes('_stRawSettingsSaveV53')
        && src.includes('_stStaticCacheV53')
        && src.includes('_stParallelBootV6')
        && (!src.includes('req._stRawSettingsJson = rawStr;') || src.includes('const parsedCheck = JSON.parse(rawStr);')),
    'patch_server_misc::src/middleware/webpack-serve.js': (src) =>
        src.includes('using cached bundle')
        && (!src.includes('pruneCache = false') || src.includes('if (!forceDist && !pruneCache && outputPath && outputFile)'))
        && src.includes('_stCachedWpConfigV52'),
    'patch_server_misc::src/users.js': (src) =>
        src.includes("maxAge: '7d'") && src.includes('_stFastStaticSendV52'),
    'patch_server_misc::src/util.js': (src) => {
        const hasFastBackupPrune = src.includes('_stFastBackupPruneV52')
            || (src.includes('function getBackupTimestamp(') && src.includes('backupPattern'));
        const hasUpstreamReadFirstLine = src.includes('export async function readFirstLine(filePath)')
            && src.includes('stream.destroy();')
            && src.includes('await closed;');
        const hasSyncFirstLineV112 = (!src.includes('export function readFirstLine(filePath)') && !src.includes('export async function readFirstLine(filePath)'))
            || hasUpstreamReadFirstLine
            || (src.includes('_stSyncFirstLineV112') && src.includes('_stSyncFirstLineV1131'));
        return src.includes('_stO1LruMapV52')
            && hasFastBackupPrune
            && src.includes('_stFastGitVersionV7')
            && hasSyncFirstLineV112;
    },
    'patch_server_misc::src/endpoints/stats.js': (src) =>
        src.includes('_stStreamStatsV52'),
    'patch_server_misc::src/endpoints/assets.js': (src) =>
        src.includes('_stFastAssetsV53'),
    'patch_server_misc::src/endpoints/sprites.js': (src) =>
        src.includes('_stFastSpritesV53'),

    // Wave 3
    'patch_v8_wave3_boot_ui::src/endpoints/extensions.js': (src) =>
        src.includes('registerV8BootRoutes('),
    'patch_v8_wave3_boot_ui::src/server-main.js': (src) =>
        src.includes('registerV8HttpOptimizer('),
    'patch_v8_wave3_boot_ui::public/scripts/extensions.js': (src) =>
        src.includes('/api/extensions/st-v8-manifests'),
    'patch_v8_wave3_boot_ui::public/scripts/filters.js': (src) =>
        src.includes('fastSearchWorldInfoUI(')
        && !src.includes('./st-v8-wi-ui-engine.js')
        && (!src.includes('searchFilter(data)') || src.includes('fastSearchEntitiesUI(')),
    'patch_v8_wave3_boot_ui::public/scripts/world-info.js': (src) =>
        src.includes('batchPopulateWorldInfoSelects(') && src.includes('fastBackfillWorldInfoFields(') && !src.includes('./st-v8-wi-ui-engine.js'),
    'patch_v8_wave3_boot_ui::public/script.js': (src) =>
        src.includes('installChatMediaBlobLru('),

    // Wave 4
    'patch_v8_wave4_final::src/endpoints/chats.js': (src) =>
        src.includes('getChatJsonBufCached:'),
    'patch_v8_wave4_final::public/scripts/extensions.js': (src) =>
        src.includes('activateExtensionsParallel('),
    'patch_v8_wave4_final::public/scripts/events.js': (src) =>
        src.includes('installEventLaneScheduler('),
    'patch_v8_wave4_final::public/scripts/world-info.js': (src) =>
        src.includes('if (page.length <= 8) {'),
    'patch_v8_wave4_final::public/script.js': (src) =>
        src.includes('installDomQuarantine(') && src.includes('internChatVariables(') && src.includes('/st-v8-sw.js') && !src.includes('./scripts/st-v8-dom-quarantine.js'),

    // Wave 9.1
    'patch_v9_wave1_foundation::src/endpoints/chats.js': (src) => {
        const hasBrokenConstOutLine = /const outLine = line;[\s\S]{0,1200}outLine = JSON\.stringify\(headerObj\)/.test(src);
        const oldUnconditionalAssign = "sanitizeChatHeaderVariables(headerObj, path.basename(chatFilePath, '.jsonl'), { quarantineDir: path.join(request.user.directories.backups || dirPath, '_v9_tmn_quarantine') });\n                outLine = JSON.stringify(headerObj);";
        return src.includes('sanitizeChatHeaderVariables(') && !hasBrokenConstOutLine && !src.includes(oldUnconditionalAssign);
    },
    'patch_v9_wave1_foundation::src/server-main.js': (src) =>
        src.includes('registerV9CdnCacheRoutes('),
    'patch_v9_wave1_foundation::public/script.js': (src) =>
        src.includes('installV9FetchShield(') && src.includes('createChatSwitchGuard('),

    // Wave 9.2
    'patch_v9_wave2_boot_dom::src/endpoints/worldinfo.js': (src) =>
        src.includes('registerV9WorldInfoPagerRoutes('),
    'patch_v9_wave2_boot_dom::public/scripts/world-info.js': (src) =>
        src.includes('fetchWorldInfoPage(') && src.includes('markWorldEntryKeyOptionsPending(') && src.includes('guardPartialWorldSave('),
    'patch_v9_wave2_boot_dom::public/script.js': (src) =>
        src.includes('installV9IframeAndVibrantScheduler(') && src.includes('installV9SelectionGuard(') && src.includes('installV9LazyDom(') && !src.includes('./scripts/st-v9-lazy-dom.js'),

    // Wave 9.3
    'patch_v9_wave3_final::server.js': (src) =>
        src.includes('enableV9CompileCache('),
    'patch_v9_wave3_final::src/endpoints/chats.js': (src) =>
        src.includes('createAsyncChatPrewarmerAndLanZstd('),
    'patch_v9_wave3_final::src/endpoints/presets.js': (src) =>
        src.includes('/st-v9-etags'),
    'patch_v9_wave3_final::public/scripts/openai.js': (src) =>
        src.includes('installV9PresetMirror('),
    'patch_v9_wave3_final::public/script.js': (src) => {
        const scriptNeedsMvuStop = src.includes('function unblockGeneration(type)')
            && (
                src.includes("if (type === 'quiet' && streamingProcessor && !streamingProcessor.isFinished)")
                || src.includes("if (type === 'quiet' && (isRunningTools || (streamingProcessor && !streamingProcessor.isFinished)))")
            );
        const scriptNeedsStopSync = src.includes('function showStopButton()');
        const scriptNeedsFastSearch = src.includes('function initCharacterSearch()');
        return src.includes('createCharListVirtualController(')
            && src.includes('memoizePromptRegexTurn(')
            && src.includes('_v9CharVirt.scrollToAvatar(')
            && src.includes('_v9CharVirt.scrollToGroupId(')
            && (!scriptNeedsMvuStop || src.includes('_stKeepStopBtnForActiveExtGen'))
            && (!scriptNeedsStopSync || src.includes('_stStopBtnSyncV1201'))
            && (!scriptNeedsFastSearch || src.includes('_stFastCharSearchV1149'));
    },
};

/**
 * Checks whether `CORE_HOOK_PREDICATES` has a registered hook predicate for `patchId` on `relPath`.
 */
export function hasCoreHookPredicate(patchId, relPath) {
    return typeof CORE_HOOK_PREDICATES[`${patchId}::${relPath}`] === 'function';
}

/**
 * Evaluates whether a core file hook for `patchId` on `relPath` is fully applied.
 */
export function isCoreHookApplied(patchId, relPath, src) {
    if (!src) return false;
    const fn = CORE_HOOK_PREDICATES[`${patchId}::${relPath}`];
    return typeof fn === 'function' ? Boolean(fn(src)) : false;
}

/**
 * Evaluates whether every path in `targetPaths` satisfies `isCoreHookApplied(patchId, relPath, readFn(relPath))`.
 */
export function areCoreHooksApplied(patchId, targetPaths, readFn) {
    if (!Array.isArray(targetPaths) || targetPaths.length === 0) return true;
    return targetPaths.every((relPath) => isCoreHookApplied(patchId, relPath, readFn(relPath)));
}

export { CORE_PATCH_UNITS } from './patch-units.mjs';

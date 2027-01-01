// @ts-check
import { PATCH_ANCHOR_MARKERS, ST_GLOBAL_KEYS } from './shared-constants.mjs';
import { ST_SPEEDBOOST_FILES } from './st-workspace.mjs';

/**
 * @typedef {readonly [string, string, string?]} SidecarSpec
 */

/** @type {SidecarSpec[]} */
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

const MOBILE_HYDRATE_SIDECAR = [
    ['templates/st-v15-mobile-hydrate.js', 'src/st-v15-mobile-hydrate.js', 'V15.2 Lossless Mobile Wire-Dehydration & SHA-256 Rehydration'],
];

const WI_ENGINE_SIDECAR = [
    ['templates/st-v8-wi-engine.js', 'public/scripts/st-v8-wi-engine.js', 'S1 World Info LRU + Scan Memo'],
];

export const SHARED_SIDECAR_DEPS = Object.freeze({
    patch_chats_buffer: [...CHAT_IO_SIDECAR, ...STORAGE_ENGINE_SIDECAR, ...MOBILE_HYDRATE_SIDECAR, ...WASM_CORE_SIDECARS],
    patch_tokenizer_cache: [...SETTINGS_ENGINE_SIDECAR, ...MOBILE_HYDRATE_SIDECAR],
    patch_ram_caches: [...SETTINGS_ENGINE_SIDECAR, ...MOBILE_HYDRATE_SIDECAR],
    patch_openai_presets_lazy: [...SETTINGS_ENGINE_SIDECAR, ...MOBILE_HYDRATE_SIDECAR],
    patch_worldinfo_perf: [...WI_ENGINE_SIDECAR, ...WASM_CORE_SIDECARS],
    patch_frontend_render_perf: WASM_CORE_SIDECARS,
    patch_v8_wave2_storage: WASM_CORE_SIDECARS,
    patch_v8_wave3_boot_ui: WASM_CORE_SIDECARS,
});

/** @type {Record<string, SidecarSpec[]>} */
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
        ['templates/st-v15-mobile-hydrate.js', 'src/st-v15-mobile-hydrate.js', 'V15.2 Lossless Mobile Wire-Dehydration & SHA-256 Rehydration'],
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
 * @param {string | null | undefined} src
 * @returns {boolean}
 */
export function needsSafeExtDeletePatch(src) {
    if (!src) return false;
    return src.includes('await fs.promises.rm(extensionPath, { recursive: true });') && !src.includes(PATCH_ANCHOR_MARKERS.SAFE_EXT_DELETE_V111);
}

/**
 * @param {string} patchId
 * @returns {SidecarSpec[]}
 */
export function getPatchSidecarSpecs(patchId) {
    return CORE_PATCH_SIDECARS[patchId] || [];
}

/**
 * @param {string} patchId
 * @returns {SidecarSpec[]}
 */
export function getRuntimeSidecarSpecs(patchId) {
    return [
        ...(CORE_PATCH_SIDECARS[patchId] || []),
        ...(SHARED_SIDECAR_DEPS[patchId] || []),
    ];
}

/** @returns {string[]} */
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
 * @param {string} patchId
 * @param {(rel: string) => any} readFn
 * @param {(installed: any, templateRel: string) => boolean} sidecarUpToDateFn
 * @returns {boolean}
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

const GUARD_DESTRUCTIVE_CHAT_SAVE_RE = new RegExp(`^\\s{4,8}${PATCH_ANCHOR_MARKERS.GUARD_DESTRUCTIVE_CHAT_SAVE}\\(\\{`, 'm');

/** @type {Record<string, (src: string) => boolean>} */
export const CORE_HOOK_PREDICATES = {
    // PNG + Characters
    'patch_png_simd::src/png/encode.js': (src) =>
        src.includes('zlib.crc32') && src.includes('hasNativeCrc32'),
    'patch_png_simd::src/character-card-parser.js': (src) =>
        src.includes('extractChunksFast') && src.includes('zlib.crc32'),
    'patch_quickreply_list::public/scripts/extensions/quick-reply/index.js': (src) =>
        src.includes('/api/plugins/st-lagfix-server/quick-replies-list')
        && src.includes('/api/settings/get')
        && !src.includes('/api/quick-replies/st-list'),
    'patch_characters_cache::src/endpoints/characters.js': (src) =>
        src.includes('const shallowCache = new Map()')
        && src.includes('if (shallow && shallowCache.has(cacheKey))')
        && src.includes(PATCH_ANCHOR_MARKERS.CHAR_CHAT_CACHE_V52)
        && src.includes(PATCH_ANCHOR_MARKERS.CHAR_ALL_BUF_CACHE_V6)
        && (!src.includes('const _stChatDirStatsCache = new Map();') || src.includes(PATCH_ANCHOR_MARKERS.CHAR_DIR_STATS_V13))
        && (!src.includes('const files = fs.readdirSync(_stCharDir);') || src.includes(PATCH_ANCHOR_MARKERS.CHAR_ALL_BULK_V13))
        && (!src.includes('const _stAllCacheKey =') || src.includes(PATCH_ANCHOR_MARKERS.CHAR_ALL_THIN_V141))
        && src.includes(PATCH_ANCHOR_MARKERS.WRITE_CHAR_ALL_INV_V1122)
        && src.includes(PATCH_ANCHOR_MARKERS.WRITE_CHAR_ALL_INV_V113)
        && src.includes(PATCH_ANCHOR_MARKERS.INVALIDATE_CHAR_CACHES_V114)
        && /if \(cachedData\)\s*\{\s*(?:!isAndroid && )?memoryCache\.set\(cacheKey, cachedData\)/.test(src),
    'patch_png_workers::src/endpoints/characters.js': (src) =>
        src.includes('prewarmCharactersMultiCore'),

    'patch_server_misc::src/endpoints/extensions.js': (src) =>
        src.includes(PATCH_ANCHOR_MARKERS.SAFE_EXT_DELETE_V111) && !needsSafeExtDeletePatch(src),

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
        && src.includes('stSqliteStore.putCharShallow(')
        && (!src.includes('const cache = useDiskCache ? await diskCache.instance() : null;') || src.includes('const _stSqlCharReady ='))
        && (!src.includes("async function readCharacterData(inputFile, inputFormat = 'png') {") || src.includes(PATCH_ANCHOR_MARKERS.SKIP_DISK_CACHE_SQL_V13)),
    'patch_sqlite_index::src/endpoints/settings.js': (src) =>
        !src.includes('setCappedMap(presetFileCache') || src.includes('stSqliteStore.putPresetMeta('),

    // Wave 1
    'patch_v8_wave1_pipeline::public/scripts/world-info.js': (src) =>
        src.includes('st-v8-wi-engine.js') && src.includes('computeEntryScoreFast('),
    'patch_v8_wave1_pipeline::src/endpoints/tokenizers.js': (src) =>
        src.includes('registerV8TokenBatchRoute('),
    'patch_v8_wave1_pipeline::public/scripts/tokenizers.js': (src) =>
        src.includes('batchCountOpenAIMessages(') && src.includes('installTokenPrewarmer(')
        && (!src.includes("await objectStore.setItem('tokenCache', tokenCache);") || src.includes(PATCH_ANCHOR_MARKERS.DEBOUNCE_TOK_CACHE_V119))
        && (!src.includes('async function loadTokenCache()') || src.includes('_stShardedTokCacheV14')),
    'patch_v8_wave1_pipeline::public/script.js': (src) =>
        src.includes('renderStreamIncremental(')
        && src.includes('syncFlush: false')
        && (!src.includes('applyFadeInFn: applyStreamFadeIn,') || (src.includes('formatFragmentFn:') && src.includes('domPurify:'))),
    'patch_v8_wave1_pipeline::public/scripts/util/stream-fadein.js': (src) =>
        src.includes(PATCH_ANCHOR_MARKERS.FADE_IN_SAFE_HTML_V121),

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
        && src.includes(PATCH_ANCHOR_MARKERS.WI_PARSED_CACHE)
        && !src.includes('raw: jsonText, buf: null')
        && src.includes(ST_GLOBAL_KEYS.INVALIDATE_SETTINGS_RESP_CACHE)
        && (!src.includes('applyServerRamUpdate(') || src.includes(PATCH_ANCHOR_MARKERS.REQUIRE_MULTI_USER_ADMIN))
        && (!src.includes('function _stWriteWorldInfoAtomic(') || src.includes(PATCH_ANCHOR_MARKERS.ENQUEUE_WI_OP))
        && (!src.includes("router.post('/delete',") || src.includes(PATCH_ANCHOR_MARKERS.WI_IO_QUEUE_V1401))
        && (!src.includes('__ST_INVALIDATE_WI_PLUGIN_CACHE__?.(pathToWorldInfo)') || /__ST_INVALIDATE_SETTINGS_RESP_CACHE__[^\n]*\r?\n[^\n]*__ST_INVALIDATE_WI_PLUGIN_CACHE__\?\.\(pathToWorldInfo\)/.test(src))
        && (!src.includes('__ST_INVALIDATE_WI_PLUGIN_CACHE__?.(pathToNewFile)') || /__ST_INVALIDATE_SETTINGS_RESP_CACHE__[^\n]*\r?\n[^\n]*__ST_INVALIDATE_WI_PLUGIN_CACHE__\?\.\(pathToNewFile\)/.test(src)),
    'patch_worldinfo_perf::public/scripts/world-info.js': (src) =>
        src.includes('worldEntryKeyOptionsMap')
        && src.includes('worldEntryKeyCollator')
        && src.includes('/api/worldinfo/names')
        && src.includes('window.__ST_WI_REGEX_CACHE__')
        && src.includes('async scanActiveKeywords()')
        && (src.includes(PATCH_ANCHOR_MARKERS.CREATE_WI_VIRTUAL_CTRL_V12)
            || (src.includes('_stWiPosIdxMap')
                && src.includes('__stWiVirtV47')
                && src.includes('h <= 360')
                && src.includes('fillDormantRow(el, entry, isExpanded)')
                && src.includes("r.prob.style.width = 'calc(3em + 15px)';")))
        && src.includes('_stMarkWiDirty(data, 0, true);')
        && src.includes('window.__ST_WI_LRU_STATS__')
        && src.includes('(now - ts) < 300000)')
        && src.includes('_stParseDecoratorsRaw')
        && src.includes(PATCH_ANCHOR_MARKERS.WI_HYPER_ENGINE_V6)
        && src.includes(PATCH_ANCHOR_MARKERS.WI_IN_FLIGHT_V61)
        && src.includes(PATCH_ANCHOR_MARKERS.WI_FAST_SORTED_V62)
        && src.includes(PATCH_ANCHOR_MARKERS.WI_QUIET_LOG_V63)
        && !src.includes('const originalAN = context.extensionPrompts[NOTE_MODULE_NAME].value;')
        && (!src.includes('detectScroller()') || src.includes(PATCH_ANCHOR_MARKERS.WI_SCROLLER_CACHE_V114))
        && (!src.includes('let ignoresBudget = newEntries.filter(e => e.ignoreBudget).length;') || src.includes(PATCH_ANCHOR_MARKERS.WI_BATCH_TOK_V1191))
        && (!src.includes("import { Fuse } from '../lib.js';") || src.includes('./st-v12-wi-virtualizer.js'))
        && (!src.includes('export async function loadWorldInfo(name)') || src.includes(PATCH_ANCHOR_MARKERS.WI_SAFE_CACHE_V1401))
        && (!src.includes('export async function importWorldInfo(file)') || src.includes(PATCH_ANCHOR_MARKERS.WI_IMPORT_RACE_FIX_V1401))
        && (!src.includes('worldEntriesList.sortable(') || src.includes(PATCH_ANCHOR_MARKERS.WI_SORTABLE_FIX_V1557))
        && (!src.includes("$('#character_world').val(_resolvedBookName).trigger('change');") || src.includes(PATCH_ANCHOR_MARKERS.WI_EMBED_SYNC_V1553))
        && (!src.includes("$('#character_world').val(bookName).trigger('change');") || src.includes(PATCH_ANCHOR_MARKERS.WI_EMBED_SYNC_V1553)),
    'patch_chats_buffer::src/endpoints/chats.js': (src) => {
        const hasStreamCompleteFixV112 = (!src.includes("router.post('/st-save-stream',") || src.includes(PATCH_ANCHOR_MARKERS.STREAM_COMPLETE_FIX_V112))
            && !src.includes('clientAborted || request.aborted || request.destroyed || !request.complete')
            && !src.includes('clientAborted || request.aborted || request.destroyed)');
        const hasWinSafeRenameV112 = (!src.includes('function _stWriteChatAtomic(filePath, jsonlData) {') || (src.includes(PATCH_ANCHOR_MARKERS.WIN_SAFE_RENAME_V112) && src.includes('async function _stRenameFileWindowsSafe(')))
            && !src.includes('await fs.promises.rename(pathToOriginalFile, pathToRenamedFile);');
        const hasIntegrityRaceFixV1131 = (
            (!src.includes('function _stWriteChatAtomic(filePath, jsonlData) {') || src.includes('async function _stWriteChatAtomicDirect('))
            && (!src.includes('function _stInspectDiskChatHead(') || src.includes('function _stTryHealMissingIntegritySlug('))
            && (!src.includes('async function _stStreamChatGetResponse(') || src.includes(PATCH_ANCHOR_MARKERS.INTEGRITY_RACE_FIX_V1131))
            && (!src.includes("router.post('/st-save-stream',") || (!src.includes('let abortedIntegrity = false;') && src.includes(PATCH_ANCHOR_MARKERS.INTEGRITY_RACE_FIX_V1131)))
            && (!src.includes('const chatIntegritySlug = doIntegrityCheck') || !src.includes('await _stWriteChatAtomic(filePath, jsonlData);') || src.includes('await _stWriteChatAtomicDirect(filePath, _stFinalJsonl);'))
            && (!src.includes('await _stWriteChatAtomicDirect(filePath, _stFinalJsonl);') || src.includes('_stPrewarmHotChatFromJsonl(filePath, _stFinalJsonl);') || !src.includes('_stPrewarmHotChatFromJsonl(filePath, jsonlData);'))
            && !src.includes('        await _stRenameFileWindowsSafe(pathToOriginalFile, pathToRenamedFile);')
        );
        const hasSafeIntegrityWrapperV1151 = !src.includes('before?.ctimeNs === after?.ctimeNs')
            && (
                !src.includes('function _stTryHealMissingIntegritySlug(')
                || (
                    src.includes(PATCH_ANCHOR_MARKERS.CHECK_CHAT_INTEGRITY_SAFE_V1151)
                    && !src.includes('if (doIntegrityCheck && !await checkChatIntegrity(filePath, chatIntegritySlug)) {')
                    && !src.includes('if (checkIntegrity && !force && !(await checkChatIntegrity(chatFilePath, savedHeaderSlug))) {')
                )
            );
        const hasFastSearch = src.includes(PATCH_ANCHOR_MARKERS.FAST_SEARCH_V52) || src.includes('const createTextMatcher =');
        const hasRecentParallel = src.includes(PATCH_ANCHOR_MARKERS.RECENT_PARALLEL_V52) || src.includes('const allChatFiles = await listAllChatFiles(');
        const hasPrewarmInsideLockV1556 = !/await _stWriteChatAtomicDirect\(filePath, _stFinalJsonl\);[\s\S]{0,120}?\r?\n[ \t]*\}\);[\s\S]{0,1200}?_stPrewarmHotChatFromJsonl\(filePath, _stFinalJsonl\);/.test(src)
            && !/(?:stSqliteStore\.saveVaultSnapshotAsync[^\n]*\r?\n[ \t]*)_stPrewarmHotChatFromJsonl\(filePath, _stFinalJsonl\);/.test(src);
        const hasStreamInvInsideLockV1556 = !/if \(rnRes\?\.srcRemoved\) tmpSave = '';\r?\n[ \t]*\}\);\r?\n[ \t]*invalidateChatRamCaches\(chatFilePath\);/.test(src);
        const recentIdxV1556 = src.indexOf("router.post('/recent',");
        const hasRecentDrainV1556 = recentIdxV1556 < 0 || (() => {
            const recentEnd = src.indexOf('\n});', recentIdxV1556);
            return src.slice(recentIdxV1556, recentEnd >= 0 ? recentEnd + 4 : src.length).includes(PATCH_ANCHOR_MARKERS.SAVE_RELIABILITY_V1556);
        })();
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
            && src.includes(PATCH_ANCHOR_MARKERS.FAST_RENAME_V52)
            && src.includes(PATCH_ANCHOR_MARKERS.CHAT_BUF_SEND_V6)
            && src.includes('getChatJsonBufCached')
            && src.includes(PATCH_ANCHOR_MARKERS.SAVE_SAFETY_SHIELD_V908)
            && src.includes(PATCH_ANCHOR_MARKERS.SAVE_SAFETY_SHIELD_V909)
            && src.includes(PATCH_ANCHOR_MARKERS.READ_IO_STRICT_V909)
            && GUARD_DESTRUCTIVE_CHAT_SAVE_RE.test(src)
            && !src.includes('const outLine = line;')
            && !src.includes("fs.promises.writeFile(backupFile, data, 'utf8')")
            && !src.includes('await fs.promises.copyFile(sourceFilePath, backupFile);')
            && (!src.includes('let _stProcessExiting = false;') || src.includes("process.prependListener('SIGINT', _stFlushAllChatBackupsSync)"))
            && hasStreamCompleteFixV112
            && hasWinSafeRenameV112
            && hasIntegrityRaceFixV1131
            && hasSafeIntegrityWrapperV1151
            && hasPrewarmInsideLockV1556
            && hasStreamInvInsideLockV1556
            && hasRecentDrainV1556
            && (!/^router\.post\(['"]\/st-import-large['"],\s*async function \(request, response\) \{/m.test(src) || src.includes(PATCH_ANCHOR_MARKERS.IMPORT_LARGE_HARDENED_V123))
            && (!src.includes("await _stStreamWriteChunk(response, '[');") || src.includes('_stOnResClose'))
            && !src.includes('st.size > 128 * 1024 * 1024 && ndjsonHdr')
            && (!src.includes('_stNdjsonThresholdBytes') || src.includes(PATCH_ANCHOR_MARKERS.IOS_THIN_NDJSON_V141))
            && (!src.includes("router.post('/st-save-stream', async") || src.includes('_stRehydrateJsonlFileFromDisk('))
            && (!src.includes('const _cachedChatBuf = getChatJsonBufCached(chatFilePath);') || src.includes('_stDehydrateChatJsonBufferForMobile('))
            && (!src.includes('await _stWriteChatAtomicDirect(filePath, _stFinalJsonl);') || src.includes('_stRehydrateChatArrayFromDisk('))
            && (!src.includes('        if (error instanceof IntegrityMismatchError) {') || src.includes('if (error instanceof _stMobileRehydrateError || error?.statusCode === 409) {'));
    },
    'patch_chats_buffer::public/script.js': (src) => {
        const hasLegacySaveDispatchCli = src.includes('result = await _stSendStreamSave();')
            && (!src.includes('result.status === 499') || !src.includes('result.status === 413 || result.status >= 500') || src.includes('_stApproxBytes > 64 * 1024 * 1024'));
        const normCli = src.includes('\r') ? src.replace(/\r\n/g, '\n') : src;
        const hasNativeChatLoadState = /\b(?:let|var|const)\s+isChatLoading\b/.test(src)
            && /\b(?:let|var|const)\s+chatLoadFailed\b/.test(src);
        const hasBrokenSaveCondV1310 = (
            /export async function saveChatConditional\(\)\s*\{\s*return await _stSaveChatConditionalCore\(\{\s*newChat\s*\}\);/.test(normCli)
            || (!hasNativeChatLoadState && /export async function saveChatConditional\([\s\S]{0,600}\bisChatLoading\s*,/.test(normCli))
            || (!hasNativeChatLoadState && /export async function saveChatConditional\([\s\S]{0,600}getChatLoadFailed:\s*\(\)\s*=>\s*chatLoadFailed\b/.test(normCli))
            || (!hasNativeChatLoadState && /const _stFp = !isChatLoading &&/.test(normCli))
            || (!hasNativeChatLoadState && /if \(_stFp && !chatLoadFailed\) \{/.test(normCli))
        );
        return src.includes('application/x-ndjson')
            && src.includes('/api/chats/st-save-stream')
            && src.includes(PATCH_ANCHOR_MARKERS.SAFE_GET_CHAT_GUARD)
            && src.includes('_stO1NdjsonRead')
            && src.includes(PATCH_ANCHOR_MARKERS.SAVE_CHAT_COALESCE_V61)
            && src.includes('setTimeout(_stSnapChatSynced, 0)')
            && src.includes(PATCH_ANCHOR_MARKERS.STREAM_SAVE_SCROLL_AWARE_V7)
            && src.includes(PATCH_ANCHOR_MARKERS.CHAT_LOAD_SAVE_GUARD_V7)
            && src.includes(PATCH_ANCHOR_MARKERS.SAVE_SAFETY_SHIELD_V908)
            && src.includes(PATCH_ANCHOR_MARKERS.SAVE_SAFETY_SHIELD_V909)
            && (!src.includes('let _stApproxBytes =') || src.includes(PATCH_ANCHOR_MARKERS.MVU_SAVE_EST_V1132))
            && (!src.includes("const blob = new Blob(") || src.includes(PATCH_ANCHOR_MARKERS.CHUNKED_BLOB_SAVE_V1132))
            && (!src.includes('const _stSendStreamSave = async () => {') || (src.includes(PATCH_ANCHOR_MARKERS.SAVE_INTEGRITY_GUARD_V1131) && src.includes(PATCH_ANCHOR_MARKERS.SAVE_INTEGRITY_GUARD_V1132)))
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
            && !hasBrokenSaveCondV1310
            && (!src.includes('async function _stSaveChatConditionalCore({ newChat = false } = {}) {') || src.includes(PATCH_ANCHOR_MARKERS.PRE_SEND_SAVE_OPT_V119))
            && (!src.includes('async function _stSaveChatConditionalCore(') || src.includes(PATCH_ANCHOR_MARKERS.SAVE_RELIABILITY_V1556))
            && (!src.includes('export async function saveChat(') || !src.includes("const fileName = chatName ?? characters[this_chid]?.chat;") || src.includes('const _stSnapAvatar ='))
            && !src.includes("headers: { ...getRequestHeaders(), 'X-ST-NDJSON': '1' },")
            && (!src.includes("headers: { ...getRequestHeaders(), 'X-ST-NDJSON': '1'") || /\/api\/chats\/get[\s\S]{0,500}X-ST-Mobile-Hydrate/.test(src))
            && (!src.includes('export async function getCharacters()') || src.includes(PATCH_ANCHOR_MARKERS.THIN_CHARS_FETCH_V141))
            && (!src.includes('export async function printMessages()') || src.includes(PATCH_ANCHOR_MARKERS.LOCAL_PRINT_CAP_V141));
    },
    'patch_tokenizer_cache::src/endpoints/tokenizers.js': (src) =>
        src.includes('const tokenCountInFlight = new Map()')
        && src.includes('async function countSpTextChunked(')
        && src.includes('caches.tokenizers')
        && src.includes('Math.round(mb * 4)')
        && src.includes('_stHasFastHash')
        && src.includes(PATCH_ANCHOR_MARKERS.WEB_TOK_CHUNK_V52)
        && src.includes(PATCH_ANCHOR_MARKERS.TIK_FIELD_CACHE_V52)
        && src.includes(PATCH_ANCHOR_MARKERS.TOK_LOAD_DEDUP_V52),
    'patch_ram_caches::src/endpoints/worldinfo.js': (src) => {
        const hasWiListRoute = src.includes("router.post('/list', async (request, response) => {");
        const hasRawCache = src.includes('const worldInfoRawCache = new Map()');
        const hasMetaCache = !hasWiListRoute || (src.includes('const worldInfoMetaCache = new Map()') && src.includes(PATCH_ANCHOR_MARKERS.WI_LIST_POOL_V52));
        const hasAutoScale = src.includes('caches.worldinfo') && src.includes('Math.round(mb * 0.06)') && src.includes('_stHasWiZstd') && src.includes(PATCH_ANCHOR_MARKERS.WI_BUF_SEND_V6) && src.includes('getWorldInfoBufCached');
        const hasMissingHdr = !src.includes("World info file ${filename} doesn't exist.") || src.includes('X-ST-WI-Missing');
        const hasPluginInv = !src.includes('function _deleteWorldInfoRaw(p)') || src.includes(ST_GLOBAL_KEYS.INVALIDATE_WI_PLUGIN_CACHE);
        return hasRawCache && hasMetaCache && hasAutoScale && hasMissingHdr && hasPluginInv;
    },
    'patch_ram_caches::src/endpoints/settings.js': (src) =>
        src.includes('const presetFileCache = new Map()')
        && src.includes('_stSettingsRamCache')
        && src.includes('_stWriteSettingsCoalesced')
        && src.includes('parsedDirFileCache.get(')
        && src.includes(PATCH_ANCHOR_MARKERS.SETTINGS_HYPER_V6)
        && src.includes('_stSettingsRespBufCache.get(')
        && !src.includes('sanitize(activeOpenAIName)')
        && !src.includes('buf.indexOf(\'"preset_settings_openai"\')')
        && src.includes('let _stSettingsEntry = null;')
        && src.includes('_stDehydrateSettingsForMobile(')
        && src.includes('_stRehydrateSettingsObjectFromDisk('),
    'patch_ram_caches::public/script.js': (src) =>
        src.includes(PATCH_ANCHOR_MARKERS.SETTINGS_NOOP_GUARD_V53)
        && src.includes(PATCH_ANCHOR_MARKERS.SLICED_SETTINGS_SAVE_V7)
        && src.includes(PATCH_ANCHOR_MARKERS.SLICED_SETTINGS_SAVE_V113)
        && src.includes('export async function saveSettings(loopCounter = 0) {')
        && !src.includes('export let _stLastSavedSettingsBody'),
    'patch_ram_caches::src/endpoints/thumbnails.js': (src) =>
        src.includes('const thumbRamCache = new Map()')
        && src.includes('caches.thumbnails')
        && src.includes('Math.round(mb * 0.03)')
        && src.includes(PATCH_ANCHOR_MARKERS.THUMB_ETAG_V52)
        && src.includes(PATCH_ANCHOR_MARKERS.THUMB_MISSING_CACHE_V114)
        && src.includes(PATCH_ANCHOR_MARKERS.THUMB_WEBP_LAN_V153),
    'patch_openai_presets_lazy::src/endpoints/presets.js': (src) =>
        src.includes("router.post('/st-get-openai'")
        && src.includes('caches.presets')
        && src.includes('Math.round(mb * 0.04)')
        && src.includes(PATCH_ANCHOR_MARKERS.ASYNC_PRESET_SAVE_V52)
        && src.includes(PATCH_ANCHOR_MARKERS.PRESET_BUF_SEND_V6),
    'patch_openai_presets_lazy::src/endpoints/settings.js': (src) =>
        src.includes('const wantsLazyOpenAI = request.body?.st_lazy_openai === true;'),
    'patch_openai_presets_lazy::public/script.js': (src) =>
        src.includes('st_lazy_openai: true'),
    'patch_openai_presets_lazy::public/scripts/openai.js': (src) =>
        src.includes('data.openai_settings_lazy === true')
        && (!src.includes('async squashSystemMessages() {') || src.includes(PATCH_ANCHOR_MARKERS.FAST_SQUASH_V119))
        && (!src.includes("await addToChatCompletion('worldInfoBefore');") || src.includes(PATCH_ANCHOR_MARKERS.PRE_WARM_ALL_PROMPTS_V121))
        && (!src.includes('for (let index = 0; index < chatPool.length; index++) {') || src.includes(PATCH_ANCHOR_MARKERS.PRE_BATCH_TOK_V121)),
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
        && src.includes(PATCH_ANCHOR_MARKERS.RAW_SETTINGS_OBJ_V6)
        && src.includes(PATCH_ANCHOR_MARKERS.FAST_MSG_FMT_V6)
        && src.includes(PATCH_ANCHOR_MARKERS.CHAR_FRAG_V6)
        && src.includes(PATCH_ANCHOR_MARKERS.PROGRESSIVE_PRINT_V7)
        && src.includes(PATCH_ANCHOR_MARKERS.HYPER_V7)
        && src.includes(PATCH_ANCHOR_MARKERS.SLICED_SHOW_MORE_V114)
        && (!src.includes('export function messageFormatting(') || src.includes('_stFormatFragmentV13'))
        && !src.includes("const _stYield = typeof scheduler !== 'undefined' && typeof scheduler.yield === 'function' ? () => scheduler.yield() : () => new Promise((r) => setTimeout(r, 0));")
        && (!src.includes('for (let offset = 0; offset < messages.length; offset++) {') || src.includes(PATCH_ANCHOR_MARKERS.RENDER_GEN_GUARD_V131))
        && (!src.includes('if (_stChatRef !== chat) return;') || src.includes(PATCH_ANCHOR_MARKERS.SHOW_MORE_GEN_GUARD_V131))
        && (!src.includes('export function addCopyToCodeBlocks(messageElement) {') || src.includes(PATCH_ANCHOR_MARKERS.HEAVY_CODE_SHIELD_V123))
        && (!src.includes("document.documentElement.style.setProperty('--slide-mes-x-start'") || src.includes('_stSwipeLocalVarsV14'))
        && (!src.includes('function getMessageTextHTML(') || src.includes('_stSwipeHtmlLruV14'))
        && (!src.includes('async function messageEditCancel(') || src.includes('_stEditCancelSnapshotsV14'))
        && (!src.includes('export async function getSettings(') || /export async function getSettings\([\s\S]{0,800}st_speedboost_prefs_v2[\s\S]{0,300}iosThinClient === 'off'[\s\S]{0,600}X-ST-Mobile-Hydrate/.test(src)),
    'patch_frontend_render_perf::public/scripts/PromptManager.js': (src) =>
        src.includes(PATCH_ANCHOR_MARKERS.FAST_PROMPT_TOGGLE_V51)
        && src.includes(PATCH_ANCHOR_MARKERS.LAZY_DRAG_V7)
        && src.includes(PATCH_ANCHOR_MARKERS.LAZY_DRAG_V114)
        && (!src.includes('render(afterTryGenerate = true)') || src.includes('_stPmVisibilityGateV14')),
    'patch_frontend_render_perf::public/scripts/a11y.js': (src) =>
        src.includes(PATCH_ANCHOR_MARKERS.A11Y_FAST_V113),
    'patch_frontend_render_perf::public/scripts/extensions/stable-diffusion/index.js': (src) =>
        src.includes(PATCH_ANCHOR_MARKERS.POPPER_NO_SCROLL_V7),
    'patch_frontend_render_perf::public/scripts/chats.js': (src) =>
        src.includes(PATCH_ANCHOR_MARKERS.POPPER_NO_SCROLL_V7),
    'patch_frontend_render_perf::public/scripts/extensions/regex/index.js': (src) => {
        const hasRenderFn = src.includes('function _stRenderRegexWindows');
        return src.includes(PATCH_ANCHOR_MARKERS.REGEX_VIRT_V7)
            && src.includes(PATCH_ANCHOR_MARKERS.REGEX_SHADOW_FIX_V107)
            && (src.includes(PATCH_ANCHOR_MARKERS.REGEX_SECTION_VIS_FIX_V1121) || !hasRenderFn)
            && (src.includes(PATCH_ANCHOR_MARKERS.REGEX_DRAWER_VIS_FIX_V113) || !hasRenderFn)
            && (src.includes(PATCH_ANCHOR_MARKERS.REGEX_SMOOTH_VIRT_V1146) || !hasRenderFn)
            && (src.includes(PATCH_ANCHOR_MARKERS.REGEX_LAYOUT_LOCK_V1148) || !hasRenderFn);
    },
    'patch_frontend_render_perf::public/scripts/extensions.js': (src) =>
        src.includes('_stExtPopperNoScroll')
        && (!src.includes('export function saveMetadataDebounced()') || src.includes(PATCH_ANCHOR_MARKERS.META_DEB_COALESCE_V121)),
    'patch_frontend_render_perf::public/scripts/keyboard.js': (src) =>
        src.includes(PATCH_ANCHOR_MARKERS.FAST_KEYBOARD_OBSERVER_V113),
    'patch_frontend_render_perf::public/scripts/extensions/regex/engine.js': (src) =>
        src.includes(PATCH_ANCHOR_MARKERS.FAST_REGEX_V6)
        && src.includes(PATCH_ANCHOR_MARKERS.FAST_REGEX_V114)
        && (!src.includes('function _stExtractRequiredLiteral(') || src.includes(PATCH_ANCHOR_MARKERS.REGEX_ESC_FIX_V1221))
        && (!src.includes('because depth ${depth} is less than minDepth') || src.includes(PATCH_ANCHOR_MARKERS.REGEX_QUIET_SKIP_V119))
        && (!src.includes("import { lodash } from '../../../lib.js';") || (src.includes('../../st-v12-regex-virtualizer.js') && src.includes(PATCH_ANCHOR_MARKERS.REGEX_BATCH_PREFILTER_V122))),
    'patch_frontend_render_perf::public/scripts/extensions/expressions/index.js': (src) =>
        src.includes(PATCH_ANCHOR_MARKERS.EXPR_NO_THRASH_V114),
    'patch_frontend_render_perf::public/scripts/util/showdown-patch.js': (src) =>
        src.includes('const _stSpanBatch = new Map()'),
    'patch_frontend_render_perf::public/scripts/backgrounds.js': (src) =>
        src.includes('function _stFlushBgGallery()'),
    'patch_frontend_render_perf::public/scripts/templates.js': (src) =>
        src.includes('const TEMPLATE_INFLIGHT = new Map()'),
    'patch_frontend_render_perf::public/scripts/request-compression.js': (src) =>
        src.includes('_stSkipLocalhostGzip') && src.includes('_stNativeGzipStreamV14'),
    'patch_frontend_render_perf::public/scripts/RossAscends-mods.js': (src) =>
        src.includes('_stRossObserverV14')
        && (!src.includes('const chatBlockResizeObserver = new ResizeObserver') || src.includes('_stRossResizeV14'))
        && (!src.includes("sendTextArea.style.height = 'auto';") || src.includes('_stSendTextareaGuardV14')),
    'patch_frontend_render_perf::public/scripts/util/StructuredCloneMap.js': (src) =>
        src.includes(PATCH_ANCHOR_MARKERS.FAST_CLONE_V62),
    'patch_frontend_render_perf::public/scripts/st-context.js': (src) =>
        src.includes(PATCH_ANCHOR_MARKERS.FAST_CONTEXT_V62),
    'patch_frontend_render_perf::public/scripts/dom-handlers.js': (src) =>
        src.includes(PATCH_ANCHOR_MARKERS.LAZY_INPUT_WHEEL_V1172),
    'patch_frontend_render_perf::public/scripts/utils.js': (src) =>
        src.includes(PATCH_ANCHOR_MARKERS.PASSIVE_LONG_PRESS_V1172),
    'patch_server_misc::src/server-main.js': (src) =>
        src.includes('isLoopback')
        && src.includes('compression({')
        && src.includes('_stZstdRemoteMiddleware')
        && src.includes(PATCH_ANCHOR_MARKERS.RAW_SETTINGS_SAVE_V53)
        && src.includes(PATCH_ANCHOR_MARKERS.STATIC_CACHE_V53)
        && src.includes(PATCH_ANCHOR_MARKERS.PARALLEL_BOOT_V6)
        && (!src.includes('req._stRawSettingsJson = rawStr;') || src.includes('const parsedCheck = JSON.parse(rawStr);')),
    'patch_server_misc::src/middleware/webpack-serve.js': (src) =>
        src.includes('using cached bundle')
        && (!src.includes('pruneCache = false') || src.includes('if (!forceDist && !pruneCache && outputPath && outputFile)'))
        && src.includes(PATCH_ANCHOR_MARKERS.CACHED_WP_CONFIG_V52),
    'patch_server_misc::src/users.js': (src) =>
        src.includes("maxAge: '7d'") && src.includes(PATCH_ANCHOR_MARKERS.FAST_STATIC_SEND_V52),
    'patch_server_misc::src/util.js': (src) => {
        const hasFastBackupPrune = src.includes(PATCH_ANCHOR_MARKERS.FAST_BACKUP_PRUNE_V52)
            || (src.includes('function getBackupTimestamp(') && src.includes('backupPattern'));
        const hasUpstreamReadFirstLine = src.includes('export async function readFirstLine(filePath)')
            && src.includes('stream.destroy();')
            && src.includes('await closed;');
        const hasSyncFirstLineV112 = (!src.includes('export function readFirstLine(filePath)') && !src.includes('export async function readFirstLine(filePath)'))
            || hasUpstreamReadFirstLine
            || (src.includes(PATCH_ANCHOR_MARKERS.SYNC_FIRST_LINE_V112) && src.includes(PATCH_ANCHOR_MARKERS.SYNC_FIRST_LINE_V1131));
        return src.includes(PATCH_ANCHOR_MARKERS.O1_LRU_MAP_V52)
            && hasFastBackupPrune
            && src.includes(PATCH_ANCHOR_MARKERS.FAST_GIT_VERSION_V7)
            && hasSyncFirstLineV112;
    },
    'patch_server_misc::src/endpoints/stats.js': (src) =>
        src.includes(PATCH_ANCHOR_MARKERS.STREAM_STATS_V52),
    'patch_server_misc::src/endpoints/assets.js': (src) =>
        src.includes(PATCH_ANCHOR_MARKERS.FAST_ASSETS_V53),
    'patch_server_misc::src/endpoints/sprites.js': (src) =>
        src.includes(PATCH_ANCHOR_MARKERS.FAST_SPRITES_V53),

    // Wave 3
    'patch_v8_wave3_boot_ui::src/endpoints/extensions.js': (src) =>
        src.includes('registerV8BootRoutes('),
    'patch_v8_wave3_boot_ui::src/server-main.js': (src) =>
        src.includes('registerV8HttpOptimizer(')
        && (!/http\.globalAgent\s*=\s*new\s+http\.Agent\(\{\s*keepAlive:\s*cliArgs\.enableKeepAlive\s*\}\);/.test(src)
            || src.includes('_stKeepAliveAgentV13')),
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
    'patch_v8_wave3_boot_ui::public/index.html': (src) =>
        src.includes(PATCH_ANCHOR_MARKERS.MODULEPRELOAD_V13)
        && src.includes(PATCH_ANCHOR_MARKERS.FONT_PRELOAD_V14),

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
        const scriptNeedsSmartPing = src.includes('export async function pingServer()');
        const scriptNeedsHoistRegex = src.includes('coreChat.map(');
        const scriptNeedsTypingPrewarm = src.includes('await eventSource.emit(event_types.APP_READY);');
        return src.includes('createCharListVirtualController(')
            && src.includes('memoizePromptRegexTurn(')
            && src.includes('_v9CharVirt.scrollToAvatar(')
            && src.includes('_v9CharVirt.scrollToGroupId(')
            && (!scriptNeedsMvuStop || src.includes(PATCH_ANCHOR_MARKERS.KEEP_STOP_BTN_FOR_ACTIVE_EXT_GEN))
            && (!scriptNeedsStopSync || src.includes(PATCH_ANCHOR_MARKERS.STOP_BTN_SYNC_V1201))
            && (!scriptNeedsFastSearch || src.includes(PATCH_ANCHOR_MARKERS.FAST_CHAR_SEARCH_V1149))
            && (!scriptNeedsSmartPing || src.includes(PATCH_ANCHOR_MARKERS.SMART_PING_V13))
            && (!scriptNeedsHoistRegex || src.includes(PATCH_ANCHOR_MARKERS.HOIST_REGEX_SCRIPTS_V13))
            && (!scriptNeedsTypingPrewarm || src.includes(PATCH_ANCHOR_MARKERS.TYPING_PREWARM_V13));
    },
    'patch_v14_lazy_routers::src/server-startup.js': (src) =>
        src.includes('function _stLazyRouterV14(') && /app\.use\([^,\n]+,\s*_stLazyRouterV14\(/.test(src),
};

/**
 * @param {string} patchId
 * @param {string} relPath
 * @returns {boolean}
 */
export function hasCoreHookPredicate(patchId, relPath) {
    return typeof CORE_HOOK_PREDICATES[`${patchId}::${relPath}`] === 'function';
}

/**
 * @param {string} patchId
 * @param {string} relPath
 * @param {string | null | undefined} src
 * @returns {boolean}
 */
export function isCoreHookApplied(patchId, relPath, src) {
    if (!src) return false;
    const fn = CORE_HOOK_PREDICATES[`${patchId}::${relPath}`];
    return typeof fn === 'function' ? Boolean(fn(src)) : false;
}

/**
 * @param {string} patchId
 * @param {string[]} targetPaths
 * @param {(rel: string) => string | null | undefined} readFn
 * @returns {boolean}
 */
export function areCoreHooksApplied(patchId, targetPaths, readFn) {
    if (!Array.isArray(targetPaths) || targetPaths.length === 0) return true;
    return targetPaths.every((relPath) => isCoreHookApplied(patchId, relPath, readFn(relPath)));
}

export { CORE_PATCH_UNITS } from './patch-units.mjs';

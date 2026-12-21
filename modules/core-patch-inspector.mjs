import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ST_SPEEDBOOST_FILES } from './st-workspace.mjs';
import { arePatchSidecarsUpToDate, isCoreHookApplied, needsSafeExtDeletePatch } from './core-patch-specs.mjs';

const MB = 1024 * 1024;
const KB = 1024;

const OPT_ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const _shippedTemplateCache = new Map();

function readShippedTemplate(relPath) {
    if (_shippedTemplateCache.has(relPath)) return _shippedTemplateCache.get(relPath);
    try {
        const text = fs.readFileSync(path.join(OPT_ROOT_DIR, relPath), 'utf8').replace(/\r\n/g, '\n');
        _shippedTemplateCache.set(relPath, text);
        return text;
    } catch {
        return null;
    }
}

export function sidecarUpToDate(installedText, templateRel) {
    if (!installedText) return false;
    const expected = readShippedTemplate(templateRel);
    if (!expected) return true;
    return installedText.replace(/\r\n/g, '\n') === expected;
}

export function readTextSafe(filePath) {
    try {
        if (!fs.existsSync(filePath)) return null;
        return fs.readFileSync(filePath, 'utf8');
    } catch {
        return null;
    }
}

/**
 * Detects the status of each core SillyTavern code patch.
 */
export function inspectCorePatches(stPath, isAndroid = false, platform = process.platform, { fileCache = null } = {}) {
    const _fileCache = fileCache instanceof Map ? fileCache : new Map();
    const read = (rel) => {
        const key = String(rel).replace(/\\/g, '/');
        if (_fileCache.has(key)) return _fileCache.get(key);
        const content = readTextSafe(path.join(stPath, rel));
        _fileCache.set(key, content);
        return content;
    };

    // 1. PNG SIMD patch (src/png/encode.js + src/character-card-parser.js)
    const encodeSrc = read('src/png/encode.js');
    const parserSrc = read('src/character-card-parser.js');
    let pngStatus = 'incompatible';
    if (encodeSrc && parserSrc) {
        const encodePatched = isCoreHookApplied('patch_png_simd', 'src/png/encode.js', encodeSrc);
        const parserPatched = isCoreHookApplied('patch_png_simd', 'src/character-card-parser.js', parserSrc);
        if (encodePatched && parserPatched && arePatchSidecarsUpToDate('patch_png_simd', read, sidecarUpToDate)) {
            pngStatus = 'already_applied';
        } else if (encodeSrc.includes('export default function encode') && parserSrc.includes('export const read') && parserSrc.includes('export const write')) {
            pngStatus = 'needs_patch';
        }
    }

    // 2. World Info performance patch (public/scripts/world-info.js + src/endpoints/worldinfo.js)
    const wiClient = read('public/scripts/world-info.js');
    const wiServer = read('src/endpoints/worldinfo.js');
    let wiStatus = 'incompatible';
    let wiNeedsCollisionFix = false;
    if (wiClient && wiServer) {
        const hasMap = wiClient.includes('worldEntryKeyOptionsMap') && wiClient.includes('worldEntryKeyCollator');
        const hasOldClientList = wiClient.includes('/api/worldinfo/list');
        const hasServerEndpoint = isCoreHookApplied('patch_worldinfo_perf', 'src/endpoints/worldinfo.js', wiServer);
        const wiSidecarsReady = arePatchSidecarsUpToDate('patch_worldinfo_perf', read, sidecarUpToDate);
        if (isCoreHookApplied('patch_worldinfo_perf', 'public/scripts/world-info.js', wiClient) && hasServerEndpoint && wiSidecarsReady) {
            wiStatus = 'already_applied';
        } else if (
            (wiClient.includes('const worldEntryKeyOptionsCache = []') || hasMap) &&
            wiClient.includes('export async function updateWorldInfoList()') &&
            wiServer.includes('export const router = express.Router()')
        ) {
            wiStatus = 'needs_patch';
            if (hasOldClientList) wiNeedsCollisionFix = true;
        }
    }

    // 3. Quick Replies list endpoint (src/endpoints/quick-replies.js + public/scripts/extensions/quick-reply/index.js)
    const qrServer = read('src/endpoints/quick-replies.js');
    const qrClient = read('public/scripts/extensions/quick-reply/index.js');
    let qrStatus = 'incompatible';
    if (qrServer && qrClient) {
        const srvPatched = isCoreHookApplied('patch_quickreply_list', 'src/endpoints/quick-replies.js', qrServer);
        const cliPatched = isCoreHookApplied('patch_quickreply_list', 'public/scripts/extensions/quick-reply/index.js', qrClient);
        if (srvPatched && cliPatched) {
            qrStatus = 'already_applied';
        } else if (
            qrServer.includes('export const router = express.Router()') &&
            qrClient.includes('const loadSets = async () =>') &&
            (qrClient.includes('/api/settings/get') || qrClient.includes('/api/quick-replies/list'))
        ) {
            qrStatus = 'needs_patch';
        }
    }

    // 4. Characters cache & DiskCache.verify leak fix (src/endpoints/characters.js)
    const charsSrc = read('src/endpoints/characters.js');
    let charsStatus = 'incompatible';
    if (charsSrc) {
        if (isCoreHookApplied('patch_characters_cache', 'src/endpoints/characters.js', charsSrc)) {
            charsStatus = 'already_applied';
        } else if (
            charsSrc.includes('const memoryCache = new MemoryLimitedMap(memoryCacheCapacity)') &&
            charsSrc.includes('async function readCharacterData') &&
            charsSrc.includes('const processCharacter = async')
        ) {
            charsStatus = 'needs_patch';
        }
    }

    // 4b. Multi-core node:worker_threads PNG cold-read pool (src/png/card-worker.js + src/endpoints/characters.js)
    let pngWorkersStatus = 'incompatible';
    if (charsSrc) {
        const hasWorkerFile = arePatchSidecarsUpToDate('patch_png_workers', read, sidecarUpToDate);
        const hasHook = isCoreHookApplied('patch_png_workers', 'src/endpoints/characters.js', charsSrc);
        if (hasWorkerFile && hasHook) {
            pngWorkersStatus = 'already_applied';
        } else if (
            charsSrc.includes("router.post('/all'") &&
            charsSrc.includes('const pngFiles = files.filter(file => file.endsWith(\'.png\'));')
        ) {
            pngWorkersStatus = 'needs_patch';
        }
    }

    // 5. Chats Buffer getChatInfo + Metadata & Hot Chat RAM Cache + Tiered zstd + v4.7 Zero-Parse + v4.7.1 Streaming Import + v4.8.0 Unlimited >500MB + v5.1.0 Streaming Clone-Strip & Anti-Overwrite Guard
    const chatsSrc = read('src/endpoints/chats.js');
    const chatsClientSrc = read('public/script.js');
    let chatsStatus = 'incompatible';
    if (chatsSrc) {
        const patchedSrv = isCoreHookApplied('patch_chats_buffer', 'src/endpoints/chats.js', chatsSrc);
        const patchedCli = !chatsClientSrc || isCoreHookApplied('patch_chats_buffer', 'public/script.js', chatsClientSrc);
        if (patchedSrv && patchedCli) {
            chatsStatus = 'already_applied';
        } else if (
            chatsSrc.includes('export async function getChatInfo') &&
            (chatsSrc.includes('buf.indexOf(0x0A, pos)') || chatsSrc.includes('readline.createInterface')) &&
            (chatsSrc.includes('chatData.chat_items = isGroup ? itemCounter : (itemCounter - 1);') ||
             chatsSrc.includes('const hasMatcher = (typeof matcher === \'function\');'))
        ) {
            chatsStatus = 'needs_patch';
        }
    }

    // 5b. Tokenizer SHA-256 LRU (auto-scaled by host RAM + one-shot crypto.hash) + In-Flight Dedup + Paragraph Chunk Cache
    const tokSrc = read('src/endpoints/tokenizers.js');
    let tokStatus = 'incompatible';
    if (tokSrc) {
        if (isCoreHookApplied('patch_tokenizer_cache', 'src/endpoints/tokenizers.js', tokSrc)) {
            tokStatus = 'already_applied';
        } else if (
            tokSrc.includes("router.post('/openai/count'") &&
            tokSrc.includes('const model = getTokenizerModel(queryModel);')
        ) {
            tokStatus = 'needs_patch';
        }
    }

    // 5c. World Info (auto-scaled + tiered zstd), Preset Directory & Thumbnail Buffer Node.js RAM Caches (mtimeMs-validated)
    const settingsEp = read('src/endpoints/settings.js');
    const thumbEp = read('src/endpoints/thumbnails.js');
    let ramCacheNeed = 0;
    let ramCacheApplied = 0;
    const ramCacheDetails = [];
    if (wiServer) {
        const hasWiListRoute = wiServer.includes("router.post('/list', async (request, response) => {");
        if (isCoreHookApplied('patch_ram_caches', 'src/endpoints/worldinfo.js', wiServer)) {
            ramCacheApplied++;
            ramCacheDetails.push(hasWiListRoute
                ? 'worldinfo.js: Đã bật RAM cache /get tỷ lệ theo Trần RAM Server (tới 1.500 cuốn + nén tầng zstd) + /list metadata theo mtimeMs'
                : 'worldinfo.js: Đã bật RAM cache Lorebook tự tỷ lệ theo Trần RAM Server + nén tầng zstd');
        } else if (wiServer.includes('export function readWorldInfoFile') && wiServer.includes("router.post('/get'")) {
            ramCacheNeed++;
            const hasRawCache = wiServer.includes('const worldInfoRawCache = new Map()');
            const hasAutoScale = wiServer.includes('caches.worldinfo') && wiServer.includes('Math.round(mb * 0.06)') && wiServer.includes('_stHasWiZstd') && wiServer.includes('_stWiBufSendV6') && wiServer.includes('getWorldInfoBufCached');
            ramCacheDetails.push(!hasAutoScale && hasRawCache
                ? 'worldinfo.js: RAM cache Worldbook bản cũ → sẽ nâng cấp tự co giãn + nén tầng zstd gốc (Node 22.15+/24/26)'
                : 'worldinfo.js: Chưa có RAM cache cho /api/worldinfo/get & /list');
        }
    }
    if (settingsEp) {
        if (isCoreHookApplied('patch_ram_caches', 'src/endpoints/settings.js', settingsEp)) {
            ramCacheApplied++;
            ramCacheDetails.push('endpoints/settings.js: Đã bật Hyper RAM Buffer cache /get (<1ms) + raw pass-through /save + init() bất đồng bộ (v6.0.0)');
        } else if (settingsEp.includes('function readPresetsFromDirectory') && (settingsEp.includes('JSON.parse(file);') || settingsEp.includes('const presetFileCache = new Map()'))) {
            ramCacheNeed++;
            ramCacheDetails.push('endpoints/settings.js: Nâng cấp v6.0.0 (Hyper Buffer Response Cache + zero-parse st_raw_settings_obj + non-blocking init)');
        }
    }
    const _cliScriptForRam = read('public/script.js');
    if (_cliScriptForRam) {
        if (isCoreHookApplied('patch_ram_caches', 'public/script.js', _cliScriptForRam)) {
            ramCacheApplied++;
            ramCacheDetails.push('public/script.js: Đã bật chia lát sâu 4 tầng saveSettings() nhường cuộn/stream + No-Op Diff Guard (v11.3.0)');
        } else if (_cliScriptForRam.includes('export let _stLastSavedSettingsBody') || _cliScriptForRam.includes('async function saveSettings(loopCounter = 0)')) {
            ramCacheNeed++;
            ramCacheDetails.push(_cliScriptForRam.includes('export let _stLastSavedSettingsBody')
                ? 'public/script.js: Phát hiện lỗi mất export saveSettings từ v5.3.0 → tự động sửa ngay'
                : 'public/script.js: Nâng cấp saveSettings() chia lát sâu 4 tầng chống khựng 18 MB extension_settings (v11.3.0)');
        }
    }
    if (thumbEp) {
        if (isCoreHookApplied('patch_ram_caches', 'src/endpoints/thumbnails.js', thumbEp)) {
            ramCacheApplied++;
            ramCacheDetails.push('endpoints/thumbnails.js: Đã bật RAM cache Thumbnail + ETag/304 + Negative Cache file thiếu 30s (v11.4.0)');
        } else if (thumbEp.includes('export const publicRouter = express.Router()') && (thumbEp.includes("return response.sendFile(file, { root: thumbnailFolder, dotfiles: 'allow' });") || thumbEp.includes('const thumbRamCache = new Map()'))) {
            ramCacheNeed++;
            ramCacheDetails.push(thumbEp.includes('const thumbRamCache = new Map()')
                ? 'endpoints/thumbnails.js: Nâng cấp thêm ETag/304 & cache âm 30s chống spam log file thumbnail bị thiếu (v11.4.0)'
                : 'endpoints/thumbnails.js: Đang đọc file ảnh thumbnail từ đĩa mỗi lần cuộn danh sách thẻ');
        }
    }
    const ramCacheStatus = ramCacheNeed > 0 ? 'needs_patch' : (ramCacheApplied > 0 ? 'already_applied' : 'incompatible');

    // 5c2. Lazy-Load OpenAI Presets (only transfer & parse active preset on /api/settings/get + Node.js RAM cache!)
    const presetsEp = read('src/endpoints/presets.js');
    const scriptClient = read('public/script.js');
    const oaiClient = read('public/scripts/openai.js');
    let lazyOaiNeed = 0;
    let lazyOaiApplied = 0;
    const lazyOaiDetails = [];
    if (presetsEp && settingsEp && scriptClient && oaiClient) {
        const hasRoute = isCoreHookApplied('patch_openai_presets_lazy', 'src/endpoints/presets.js', presetsEp);
        const hasSrv = isCoreHookApplied('patch_openai_presets_lazy', 'src/endpoints/settings.js', settingsEp);
        const hasReq = isCoreHookApplied('patch_openai_presets_lazy', 'public/script.js', scriptClient);
        const hasProxy = isCoreHookApplied('patch_openai_presets_lazy', 'public/scripts/openai.js', oaiClient);
        if (hasRoute && hasSrv && hasReq && hasProxy) {
            lazyOaiApplied = 4;
            lazyOaiDetails.push('Đã bật Lazy-Load OpenAI Presets + RAM Cache Node.js (chỉ tải 1 preset đang dùng khi mở ST, đổi preset <1ms từ RAM)');
        } else if (
            presetsEp.includes('export const router = express.Router()') &&
            settingsEp.includes('request.user.directories.openAI_Settings') &&
            scriptClient.includes('export async function getSettings(') &&
            oaiClient.includes('function loadOpenAISettings(data, settings)')
        ) {
            lazyOaiNeed = 1;
            lazyOaiDetails.push('Cần bật/nâng cấp Lazy-Load OpenAI Presets + RAM Cache Node.js trên /api/presets/st-get-openai');
        }
    }
    const lazyOaiStatus = lazyOaiNeed > 0 ? 'needs_patch' : (lazyOaiApplied > 0 ? 'already_applied' : 'incompatible');

    // 5d. Macros 2.0 Fast-Skip '{{' + Big-Text Anti-StackOverflow (MacroLexer/Engine) + LRU CST Parse Cache (ST v1.15–v1.19+)
    const macroEngineSrc = read('public/scripts/macros/engine/MacroEngine.js');
    const macroLexerSrc = read('public/scripts/macros/engine/MacroLexer.js');
    const macroParserSrc = read('public/scripts/macros/engine/MacroParser.js');
    let macros2Need = 0;
    let macros2Applied = 0;
    const macros2Details = [];
    if (macroEngineSrc) {
        if (isCoreHookApplied('patch_macros2_perf', 'public/scripts/macros/engine/MacroEngine.js', macroEngineSrc)) {
            macros2Applied++;
            macros2Details.push('MacroEngine.js: Đã bật fast-skip O(1) + {{trim}} lai siêu tốc (<64KB C++ regex, >=64KB quét tuyến tính O(N))');
        } else if (macroEngineSrc.includes('MacroParser.parseDocument(preProcessed)')) {
            macros2Need++;
            macros2Details.push(macroEngineSrc.includes("if (!preProcessed.includes('{{'))")
                ? 'MacroEngine.js: Nâng cấp {{trim}} sang chế độ lai v4.4.1 (nhanh 2.5× trên chuỗi thường + chống tràn stack 8 MB)'
                : 'MacroEngine.js: Đang chạy Chevrotain Lexer/Parser kể cả trên văn bản không có macro {{');
        }
    }
    if (macroLexerSrc) {
        if (isCoreHookApplied('patch_macros2_perf', 'public/scripts/macros/engine/MacroLexer.js', macroLexerSrc)) {
            macros2Applied++;
            macros2Details.push('MacroLexer.js: Đã đổi Plaintext sang indexOf("{{") O(N) chống tràn stack RangeError văn bản 2–8 MB');
        } else if (macroLexerSrc.includes("Plaintext: createToken({ name: 'Plaintext'")) {
            macros2Need++;
            macros2Details.push('MacroLexer.js: Regex Plaintext dễ chậm / tràn stack RangeError trên thẻ/chat 2–8 MB → sẽ đổi sang indexOf O(N)');
        }
    }
    if (macroParserSrc) {
        if (isCoreHookApplied('patch_macros2_perf', 'public/scripts/macros/engine/MacroParser.js', macroParserSrc)) {
            macros2Applied++;
            macros2Details.push('MacroParser.js: Đã bật LRU Cache cây CST (1.500 mục)');
        } else if (macroParserSrc.includes('parseDocument(input)')) {
            macros2Need++;
            macros2Details.push('MacroParser.js: Chưa cache cây CST — parse lặp lại cùng prompt/Lorebook mỗi lượt');
        }
    }
    const macros2Status = (!macroEngineSrc && !macroParserSrc && !macroLexerSrc)
        ? 'not_applicable'
        : (macros2Need > 0 ? 'needs_patch' : (macros2Applied > 0 ? 'already_applied' : 'incompatible'));

    // 5e. Frontend Render & Startup Speedups (v5.1.0): Full-UI 60/120Hz (Popper No-Scroll, Keyboard Observer Cache, Coalesced Prompt Toggle, Instant Drawers/ExtraBtns + ChatHistory Batch + Depth O(N) + rAF Scroll + Adaptive Stream + SVG Cache + Showdown O(N) + Lazy BG + Localhost Gzip Skip + Regex Fast-Path)
    const showdownPatchSrc = read('public/scripts/util/showdown-patch.js');
    const backgroundsSrc = read('public/scripts/backgrounds.js');
    const templatesSrc = read('public/scripts/templates.js');
    const reqCompSrc = read('public/scripts/request-compression.js');
    const regexEngineSrc = read('public/scripts/extensions/regex/engine.js');
    const exprUiSrc = read('public/scripts/extensions/expressions/index.js');
    const promptMgrSrc = read('public/scripts/PromptManager.js');
    const extJsSrc = read('public/scripts/extensions.js');
    const kbJsSrc = read('public/scripts/keyboard.js');
    const scmSrc = read('public/scripts/util/StructuredCloneMap.js');
    const stCtxSrc = read('public/scripts/st-context.js');
    const a11ySrc = read('public/scripts/a11y.js');
    const sdPopSrc = read('public/scripts/extensions/stable-diffusion/index.js');
    const chatsPopSrc = read('public/scripts/chats.js');
    const regexUiSrc = read('public/scripts/extensions/regex/index.js');
    const domHandlersSrc = read('public/scripts/dom-handlers.js');
    const utilsSrc = read('public/scripts/utils.js');
    let feRenderNeed = 0;
    let feRenderApplied = 0;
    const feRenderDetails = [];
    if (scriptClient) {
        const hasDepth = scriptClient.includes('const _stMid = Number(messageId);');
        const hasOldPrefetch = scriptClient.includes('prefetchTemplates([');
        const hasV490Fps = scriptClient.includes('_stChatScrollRafHandler') && scriptClient.includes('_stBaseStreamInterval') && scriptClient.includes('_stSvgTextCache') && !scriptClient.includes('Math.min(250, Math.round(_stRenderDt * 1.8))');
        const hasV500Ui = scriptClient.includes('_stInstantDrawerSwitch') && scriptClient.includes('_stInstantExtraBtns') && scriptClient.includes('_stChatFrag');
        const hasV510Popper = scriptClient.includes('_stPopperNoScroll') && scriptClient.includes('_stRawSettingsObjV6') && scriptClient.includes('_stFastMsgFmtV6') && scriptClient.includes('_stCharFragV6') && scriptClient.includes('_stProgressivePrintV7') && scriptClient.includes('_stHyperV7');
        if (isCoreHookApplied('patch_frontend_render_perf', 'public/script.js', scriptClient)) {
            feRenderApplied++;
            feRenderDetails.push('public/script.js: Đã bật lát render showMoreMessages 4ms, chống kẹt đổi thẻ & Fragment (v11.4.0)');
        } else if (scriptClient.includes('const usableMessages = chat.map(') || hasOldPrefetch || !hasV490Fps || !hasV500Ui || !hasV510Popper || !scriptClient.includes('_stSlicedShowMoreV114')) {
            feRenderNeed++;
            feRenderDetails.push(hasOldPrefetch
                ? 'public/script.js: Gỡ prefetchTemplates lúc khởi động để tránh tranh chấp 6 socket HTTP/1.1'
                : (!hasV510Popper
                    ? 'public/script.js: Nâng cấp v7.0.0 (lát 6ms + zero-reflow bảng nhân vật + chống kẹt đổi thẻ khi lưu nền)'
                    : (!hasV500Ui
                        ? 'public/script.js: Nâng cấp Full-UI v5.0.0 (mở Drawer & nút ... tức thì 0ms, gom batch Chat History)'
                        : (!hasV490Fps
                            ? 'public/script.js: Nâng cấp Ultra-FPS v4.9.0 (cuộn rAF, điều tốc stream thích ứng, cache SVG icon)'
                            : (!scriptClient.includes('_stSlicedShowMoreV114')
                                ? 'public/script.js: Nâng cấp showMoreMessages chia lát 4ms tránh đơ UI khi bấm Xem thêm tin nhắn (v11.4.0)'
                                : 'public/script.js: Tính depth khi format tin nhắn đang O(N²)')))));
        }
    }
    if (promptMgrSrc) {
        if (isCoreHookApplied('patch_frontend_render_perf', 'public/scripts/PromptManager.js', promptMgrSrc)) {
            feRenderApplied++;
            feRenderDetails.push('PromptManager.js: Đã bật công tắc Prompt tức thì + trì hoãn sortable tới khi chạm danh sách (v11.4.0)');
        } else if (promptMgrSrc.includes('this.handleToggle = (event) =>') || promptMgrSrc.includes('makeDraggable() {')) {
            feRenderNeed++;
            feRenderDetails.push('PromptManager.js: Trì hoãn khởi tạo sortable cho tới khi chạm/rê chuột vào danh sách (~100ms lúc mở drawer, v11.4.0)');
        }
    }
    if (a11ySrc) {
        if (isCoreHookApplied('patch_frontend_render_perf', 'public/scripts/a11y.js', a11ySrc)) {
            feRenderApplied++;
            feRenderDetails.push('a11y.js: Đã bật bỏ qua node lá + batch rAF <=5ms + tạm nghỉ khi streaming (v11.3.0)');
        } else if (a11ySrc.includes('function applyA11yRules(element)')) {
            feRenderNeed++;
            feRenderDetails.push('a11y.js: Cần nâng cấp v11.3.0 tạm nghỉ quét .mes_text lúc AI đang streaming');
        }
    }
    if (sdPopSrc) {
        if (isCoreHookApplied('patch_frontend_render_perf', 'public/scripts/extensions/stable-diffusion/index.js', sdPopSrc)) {
            feRenderApplied++;
            feRenderDetails.push('stable-diffusion/index.js: Đã tắt Popper scroll listener khi dropdown ẩn (v7.0.0)');
        } else if (sdPopSrc.includes("let popper = Popper.createPopper(button.get(0), dropdown.get(0)")) {
            feRenderNeed++;
            feRenderDetails.push('stable-diffusion/index.js: Popper #sd_dropdown ẩn đang gây 1.4s Layout Thrashing khi cuộn Tab Regex/Drawer');
        }
    }
    if (chatsPopSrc) {
        if (isCoreHookApplied('patch_frontend_render_perf', 'public/scripts/chats.js', chatsPopSrc)) {
            feRenderApplied++;
            feRenderDetails.push('chats.js: Đã tắt Popper scroll listener trên menu đính kèm ẩn (v7.0.0)');
        } else if (chatsPopSrc.includes('const popper = Popper.createPopper(button, modal.get(0)')) {
            feRenderNeed++;
            feRenderDetails.push('chats.js: Popper menu đính kèm ẩn đang nghe scroll/resize thừa');
        }
    }
    if (regexUiSrc) {
        if (isCoreHookApplied('patch_frontend_render_perf', 'public/scripts/extensions/regex/index.js', regexUiSrc)) {
            feRenderApplied++;
            feRenderDetails.push('regex/index.js: Đã bật Cửa sổ ảo <=28 dòng đo cao chính xác + khóa cột chống nhảy & mất danh sách Global Scripts (v11.4.8)');
        } else if (regexUiSrc.includes('_stRegexVirtV7') || regexUiSrc.includes('async function loadRegexScripts()')) {
            feRenderNeed++;
            let reason = 'regex/index.js: Đang dựng toàn bộ hàng trăm dòng Regex DOM cùng lúc → nâng cấp Windowing O(1) v7.0.0';
            if (regexUiSrc.includes('_stRegexVirtV7')) {
                reason = !regexUiSrc.includes('_stRegexShadowFixV107')
                    ? 'regex/index.js: Bản cũ bị đè biến i18n t khi bấm Xóa/Di chuyển Regex → nâng cấp _stRegexShadowFixV107'
                    : (!regexUiSrc.includes('_stRegexSectionVisFixV1121')
                        ? 'regex/index.js: Bản cũ bị cạn ngân sách 28 dòng khi mở Card làm ẩn Preset Scripts → nâng cấp _stRegexSectionVisFixV1121'
                        : (!regexUiSrc.includes('_stRegexDrawerVisFixV113')
                            ? 'regex/index.js: Nâng cấp _stRegexDrawerVisFixV113 kiểm tra cross-realm & chỉ dựng dòng khi mục Regex đang mở'
                            : (!regexUiSrc.includes('_stRegexSmoothVirtV1146')
                                ? 'regex/index.js: Nâng cấp _stRegexSmoothVirtV1146 đo chiều cao thật từng dòng Regex + chống giật thu gọn/mở ra khi cuộn'
                                : 'regex/index.js: Nâng cấp _stRegexLayoutLockV1148 khóa cột chống nhảy & mất danh sách Global Scripts trong Extensions')));
            }
            feRenderDetails.push(reason);
        }
    }
    if (extJsSrc) {
        if (isCoreHookApplied('patch_frontend_render_perf', 'public/scripts/extensions.js', extJsSrc)) {
            feRenderApplied++;
            feRenderDetails.push('extensions.js: Đã ngắt Popper scroll reflow cho #extensionsMenu');
        } else if (extJsSrc.includes("Popper.createPopper(button.get(0), dropdown.get(0)")) {
            feRenderNeed++;
            feRenderDetails.push('extensions.js: Đang chạy Popper scroll reflow ẩn trên mỗi nhịp cuộn → ngắt v5.1.0');
        }
    }
    if (kbJsSrc) {
        if (isCoreHookApplied('patch_frontend_render_perf', 'public/scripts/keyboard.js', kbJsSrc)) {
            feRenderApplied++;
            feRenderDetails.push('keyboard.js: Đã tối ưu MutationObserver 1-pass selector cache + tạm nghỉ .mes_text khi streaming (v11.3.0)');
        } else if (kbJsSrc.includes('function getAllInteractables(element)')) {
            feRenderNeed++;
            feRenderDetails.push('keyboard.js: Cần nâng cấp v11.3.0 tạm nghỉ quét .mes_text khi AI đang streaming');
        }
    }
    if (regexEngineSrc) {
        if (isCoreHookApplied('patch_frontend_render_perf', 'public/scripts/extensions/regex/engine.js', regexEngineSrc)) {
            feRenderApplied++;
            feRenderDetails.push('regex/engine.js: Đã bật Compiled Replace Plan + Static Prefilter & cắt đuôi O(N²) khi streaming (v11.4.0)');
        } else if (regexEngineSrc.includes('rawString.replace(findRegex, function (match)') || regexEngineSrc.includes('_stFastRegexReplace')) {
            feRenderNeed++;
            feRenderDetails.push('regex/engine.js: Nâng cấp bộ lọc ký tự tĩnh & cắt đuôi chống ReDoS O(N²) khi AI streaming (v11.4.0)');
        }
    }
    if (exprUiSrc) {
        if (isCoreHookApplied('patch_frontend_render_perf', 'public/scripts/extensions/expressions/index.js', exprUiSrc)) {
            feRenderApplied++;
            feRenderDetails.push('expressions/index.js: Đã bỏ polling .is(":visible") mỗi 1s & tạm nghỉ khi cuộn/stream (v11.4.0)');
        } else if (exprUiSrc.includes('function updateVisualNovelMode(')) {
            feRenderNeed++;
            feRenderDetails.push('expressions/index.js: Đang ép layout .is(":visible") mỗi 1 giây kể cả lúc cuộn/streaming → vá v11.4.0');
        }
    }
    if (showdownPatchSrc) {
        if (isCoreHookApplied('patch_frontend_render_perf', 'public/scripts/util/showdown-patch.js', showdownPatchSrc)) {
            feRenderApplied++;
            feRenderDetails.push('showdown-patch.js: Đã gộp phục hồi HTML span Markdown 1 lượt O(N)');
        } else if (showdownPatchSrc.includes('globals.gHtmlSpans.length')) {
            feRenderNeed++;
            feRenderDetails.push('showdown-patch.js: Đang lặp text.replace từng thẻ HTML O(N×M) khi render Markdown');
        }
    }
    if (backgroundsSrc) {
        if (isCoreHookApplied('patch_frontend_render_perf', 'public/scripts/backgrounds.js', backgroundsSrc)) {
            feRenderApplied++;
            feRenderDetails.push('backgrounds.js: Đã bật dựng lười DOM thư viện hình nền + tải song song metadata');
        } else if (backgroundsSrc.includes('function renderSystemBackgrounds(backgrounds)') && backgroundsSrc.includes('function renderFolderGrid()')) {
            feRenderNeed++;
            feRenderDetails.push('backgrounds.js: Đang dựng sẵn hàng trăm DOM ảnh nền ẩn ngay lúc khởi động ST');
        }
    }
    if (templatesSrc) {
        if (isCoreHookApplied('patch_frontend_render_perf', 'public/scripts/templates.js', templatesSrc)) {
            feRenderApplied++;
            feRenderDetails.push('templates.js: Đã bật khử trùng lặp request Template đang tải');
        } else if (templatesSrc.includes('const TEMPLATE_CACHE = new Map();') && templatesSrc.includes('async function fetchTemplateAsync(')) {
            feRenderNeed++;
            feRenderDetails.push('templates.js: Bổ sung khử trùng lặp request khi nhiều phần tử tải cùng Template');
        }
    }
    if (reqCompSrc) {
        if (isCoreHookApplied('patch_frontend_render_perf', 'public/scripts/request-compression.js', reqCompSrc)) {
            feRenderApplied++;
            feRenderDetails.push('request-compression.js: Đã bỏ nén gzip JS trên localhost (lưu chat 40–300 MB không khựng)');
        } else if (reqCompSrc.includes('export async function compressRequest(request)')) {
            feRenderNeed++;
            feRenderDetails.push('request-compression.js: Đang nén gzip pure-JS ngay trên 127.0.0.1 khi lưu chat nặng');
        }
    }
    if (scmSrc) {
        if (isCoreHookApplied('patch_frontend_render_perf', 'public/scripts/util/StructuredCloneMap.js', scmSrc)) {
            feRenderApplied++;
            feRenderDetails.push('StructuredCloneMap.js: Đã bật Fast Plain-JSON Clone (6.5× nhanh hơn structuredClone trên Worldbook lớn)');
        } else if (scmSrc.includes('export class StructuredCloneMap extends Map {')) {
            feRenderNeed++;
            feRenderDetails.push('StructuredCloneMap.js: Đang dùng structuredClone() lặp 1.900+ lần khi mở thẻ/quét Worldbook');
        }
    }
    if (stCtxSrc) {
        if (isCoreHookApplied('patch_frontend_render_perf', 'public/scripts/st-context.js', stCtxSrc)) {
            feRenderApplied++;
            feRenderDetails.push('st-context.js: Đã bật Zero-Alloc getContext() Singleton');
        } else if (stCtxSrc.includes('export function getContext()')) {
            feRenderNeed++;
            feRenderDetails.push('st-context.js: Đang cấp phát lại toàn bộ 150+ thuộc tính object & .bind() mỗi lần gọi getContext()');
        }
    }
    if (domHandlersSrc) {
        if (isCoreHookApplied('patch_frontend_render_perf', 'public/scripts/dom-handlers.js', domHandlersSrc)) {
            feRenderApplied++;
            feRenderDetails.push('dom-handlers.js: Đã chuyển wheel listener sang gắn lười theo focus ô số (v11.7.2)');
        } else if (domHandlersSrc.includes("document.addEventListener('wheel'") && domHandlersSrc.includes('{ passive: false }')) {
            feRenderNeed++;
            feRenderDetails.push('dom-handlers.js: Listener wheel { passive: false } toàn cục đang chặn GPU compositor scroll');
        }
    }
    if (utilsSrc) {
        if (isCoreHookApplied('patch_frontend_render_perf', 'public/scripts/utils.js', utilsSrc)) {
            feRenderApplied++;
            feRenderDetails.push('utils.js: Đã chuyển addLongPressEvent sang passive touch listener (v11.7.2)');
        } else {
            const lpIdx = utilsSrc.indexOf('export function addLongPressEvent');
            if (lpIdx !== -1) {
                const lpEnd = utilsSrc.indexOf('\n}', lpIdx);
                const lpBlock = utilsSrc.slice(lpIdx, lpEnd === -1 ? utilsSrc.length : lpEnd + 2);
                if (lpBlock.includes('{ passive: false }') || lpBlock.includes("addEventListener('touchmove', cancelTimer);")) {
                    feRenderNeed++;
                    feRenderDetails.push('utils.js: addLongPressEvent đang gắn touchstart { passive: false } toàn cục chặn cuộn mượt');
                }
            }
        }
    }
    const frontendRenderStatus = feRenderNeed > 0 ? 'needs_patch' : (feRenderApplied > 0 ? 'already_applied' : 'incompatible');

    // 6. Server misc: loopback gzip skip + fast areFilesEqual + webpack bundle cache
    const serverMain = read('src/server-main.js');
    const webpackSrv = read('src/middleware/webpack-serve.js');
    let miscNeedCount = 0;
    let miscAppliedCount = 0;
    const miscDetails = [];
    if (serverMain) {
        if (isCoreHookApplied('patch_server_misc', 'src/server-main.js', serverMain)) {
            miscAppliedCount++;
            miscDetails.push('server-main.js: Đã tắt gzip localhost + zstd LAN + raw pass-through /save + static cache + khởi động song song (v6.0.0)');
        } else if (serverMain.includes('app.use(compression());') || (serverMain.includes('isLoopback') && serverMain.includes('compression({'))) {
            miscNeedCount++;
            miscDetails.push(serverMain.includes('_stZstdRemoteMiddleware')
                ? 'server-main.js: Nâng cấp v6.0.0 (khởi động song song getVersion + checkForNewContent + diskCache + settings/stats)'
                : 'server-main.js: Đang nén gzip mặc định cả localhost → cần tắt gzip loopback, bật zstd LAN & static cache');
        }
    }
    if (settingsEp) {
        if (isCoreHookApplied('patch_server_misc', 'src/endpoints/settings.js', settingsEp)) {
            miscAppliedCount++;
            miscDetails.push('endpoints/settings.js: Đã dùng Buffer.equals so sánh nhanh');
        } else if (settingsEp.includes('content1.toString() === content2.toString()')) {
            miscNeedCount++;
            miscDetails.push('endpoints/settings.js: Đang ép Buffer → UTF-8 String khi backup settings');
        }
    }
    if (webpackSrv) {
        if (isCoreHookApplied('patch_server_misc', 'src/middleware/webpack-serve.js', webpackSrv)) {
            miscAppliedCount++;
            miscDetails.push('middleware/webpack-serve.js: Đã bật cache lib.js lúc khởi động + cache cấu hình route (v5.2.0)');
        } else if (webpackSrv.includes('if (!forceDist && !pruneCache && outputPath && outputFile)') || (webpackSrv.includes('devMiddleware.runWebpackCompiler') && webpackSrv.includes('const compiler = webpack(publicLibConfig);')) || webpackSrv.includes('using cached bundle')) {
            miscNeedCount++;
            miscDetails.push('middleware/webpack-serve.js: Nâng cấp cache bundle Webpack & loại gọi lại getPublicLibConfig() mỗi HTTP request');
        }
    }
    const usersSrv = read('src/users.js');
    if (usersSrv) {
        if (isCoreHookApplied('patch_server_misc', 'src/users.js', usersSrv)) {
            miscAppliedCount++;
            miscDetails.push('src/users.js: Đã bật HTTP cache 7 ngày /user/images/* + bỏ stat đồng bộ thừa khi phục vụ file tĩnh');
        } else if (usersSrv.includes("router.use('/user/images/*', createRouteHandler(req => req.user.directories.userImages")) {
            miscNeedCount++;
            miscDetails.push('src/users.js: Nâng cấp HTTP cache 7 ngày + bỏ fs.existsSync đồng bộ dư thừa trên mỗi request ảnh');
        }
    }
    const utilSrv = read('src/util.js');
    if (utilSrv) {
        if (isCoreHookApplied('patch_server_misc', 'src/util.js', utilSrv)) {
            miscAppliedCount++;
            miscDetails.push('src/util.js: Đã bật MemoryLimitedMap O(1) + dọn backup nhanh (ST 1.20 / Schwartzian) + đọc .git trực tiếp 0-spawn + readFirstLine đóng handle an toàn');
        } else if (utilSrv.includes('export class MemoryLimitedMap') && utilSrv.includes('export function removeOldBackups')) {
            miscNeedCount++;
            miscDetails.push('src/util.js: Cần nâng cấp đọc .git thuần FS (/version), dọn backup nhanh & readFirstLine đóng handle an toàn');
        }
    }
    const statsSrv = read('src/endpoints/stats.js');
    if (statsSrv) {
        if (isCoreHookApplied('patch_server_misc', 'src/endpoints/stats.js', statsSrv)) {
            miscAppliedCount++;
            miscDetails.push('src/endpoints/stats.js: Đã bật streaming JSONL & worker pool thống kê (không đọc cả file 522 MB)');
        } else if (statsSrv.includes('async function collectAndCreateStats(')) {
            miscNeedCount++;
            miscDetails.push('src/endpoints/stats.js: Cần nâng cấp streaming JSONL cho stats.js (tránh sập/đơ trên file save >500 MB)');
        }
    }
    const extSrv = read('src/endpoints/extensions.js');
    if (extSrv) {
        if (isCoreHookApplied('patch_server_misc', 'src/endpoints/extensions.js', extSrv)) {
            miscAppliedCount++;
            miscDetails.push('src/endpoints/extensions.js: Đã bật quét /discover 1-pass withFileTypes + xóa an toàn khóa Windows (.git)');
        } else if (extSrv.includes("router.get('/discover'") || needsSafeExtDeletePatch(extSrv)) {
            miscNeedCount++;
            miscDetails.push(needsSafeExtDeletePatch(extSrv)
                ? 'src/endpoints/extensions.js: Cần vá lỗi xóa Extension (.git read-only / HTTP 500 trên Windows)'
                : 'src/endpoints/extensions.js: Cần nâng cấp quét /discover 1-pass withFileTypes');
        }
    }
    const assetsSrv = read('src/endpoints/assets.js');
    if (assetsSrv) {
        if (isCoreHookApplied('patch_server_misc', 'src/endpoints/assets.js', assetsSrv)) {
            miscAppliedCount++;
            miscDetails.push('src/endpoints/assets.js: Đã bật cache mtimeMs & async readdir cho danh sách assets nhân vật');
        } else if (assetsSrv.includes("router.post('/character'")) {
            miscNeedCount++;
            miscDetails.push('src/endpoints/assets.js: Cần nâng cấp cache mtimeMs & async readdir cho /character');
        }
    }
    const spritesSrv = read('src/endpoints/sprites.js');
    if (spritesSrv) {
        if (isCoreHookApplied('patch_server_misc', 'src/endpoints/sprites.js', spritesSrv)) {
            miscAppliedCount++;
            miscDetails.push('src/endpoints/sprites.js: Đã bật cache mtimeMs & async stat cho sprites');
        } else if (spritesSrv.includes("router.get('/get'")) {
            miscNeedCount++;
            miscDetails.push('src/endpoints/sprites.js: Cần nâng cấp cache mtimeMs & async stat cho /sprites/get');
        }
    }
    const miscStatus = miscNeedCount > 0 ? 'needs_patch' : (miscAppliedCount > 0 ? 'already_applied' : 'incompatible');

    // 7. Third-party extension hygiene (revert legacy on-disk edits; runtime guards live in ST-SpeedBoost)
    const prefillPath = 'public/scripts/extensions/third-party/PrefillCompatFix/index.js';
    const rrlPath = 'public/scripts/extensions/third-party/RecentRequestLog/index.js';
    const chatu8Path = 'public/scripts/extensions/third-party/st-chatu8/index.js';
    const dnaPath = 'public/scripts/extensions/third-party/st-chatu8-dna/dna.js';
    const prefillSrc = read(prefillPath);
    const rrlSrc = read(rrlPath);
    const chatu8Src = read(chatu8Path);
    const dnaSrc = read(dnaPath);
    const sbIdxSrc = read('public/scripts/extensions/third-party/ST-SpeedBoost/index.js');
    const sbGuardsSrc = read('public/scripts/extensions/third-party/ST-SpeedBoost/runtime-guards.js');
    const sbDiagSrc = read('public/scripts/extensions/third-party/ST-SpeedBoost/diagnostics-telemetry.js');
    const sbGuardsCombined = `${sbGuardsSrc || ''}\n${sbDiagSrc || ''}\n${sbIdxSrc || ''}`;
    let extHookNeed = 0;
    let extHookApplied = 0;
    const extHookDetails = [];
    if (prefillSrc && prefillSrc.includes('const _fastUrl = getFetchRequestUrl(input)')) {
        extHookNeed++;
        extHookDetails.push('PrefillCompatFix: Còn bản vá ghi thẳng trên repo Git cũ — sẽ hoàn nguyên sạch');
    }
    if (rrlSrc && rrlSrc.includes('!simulateCapture && /^\\/api\\/(settings|worldinfo')) {
        extHookNeed++;
        extHookDetails.push('RecentRequestLog: Còn bản vá ghi thẳng trên repo Git cũ — sẽ hoàn nguyên sạch');
    }
    if (chatu8Src && chatu8Src.includes('_stChatu8LogFixV62')) {
        extHookNeed++;
        extHookDetails.push('st-chatu8: Còn bản vá ghi thẳng vào index.js gây chặn Git Update — sẽ hoàn nguyên sạch sang runtime guard');
    }
    if (dnaSrc && dnaSrc.includes('_stDnaObsFixV7')) {
        extHookNeed++;
        extHookDetails.push('st-chatu8-dna: Còn bản vá ghi thẳng vào dna.js gây chặn Git Update — sẽ hoàn nguyên sạch sang runtime guard');
    }
    const hasChatu8LogShield = sbGuardsCombined.includes('installConsoleLogShield') || sbGuardsCombined.includes('_stChatu8LogFixV905');
    if (hasChatu8LogShield && sbGuardsCombined.includes('_stDnaObsFixV905')) {
        if (sbGuardsCombined.includes('_stMvuStopGuardV906')) {
            extHookApplied++;
            extHookDetails.push('ST-SpeedBoost: Đang bật runtime guard cho st-chatu8, st-chatu8-dna & MVU Stop Guard (0 sửa file Git thứ 3)');
        } else {
            extHookNeed++;
            extHookDetails.push('ST-SpeedBoost: Sẽ nâng cấp thêm _stMvuStopGuardV906 giữ nút Dừng khi MVU chạy nền');
        }
    }
    const hasPipelineProfiler = fs.existsSync(path.join(stPath, 'public/scripts/extensions/third-party/ST-Pipeline-Profiler/index.js'));
    const extHookStatus = extHookNeed > 0
        ? 'needs_patch'
        : (extHookApplied > 0 ? 'already_applied' : 'not_applicable');

    // 8. Start-Fast launcher (Start-Fast-Node.bat on Windows, Start-Fast-Node.command + start-fast.sh on macOS, start-fast.sh on Android/Linux) & Bun launcher
    const isMac = !isAndroid && platform === 'darwin';
    const useUnixLauncher = isAndroid || platform !== 'win32';
    const startFastFile = isMac ? 'Start-Fast-Node.command / start-fast.sh' : (useUnixLauncher ? 'start-fast.sh' : 'Start-Fast-Node.bat');
    const startFastPrimary = useUnixLauncher ? 'start-fast.sh' : 'Start-Fast-Node.bat';
    const startFastFull = path.join(stPath, startFastPrimary);
    const startFastCmdFull = path.join(stPath, 'Start-Fast-Node.command');
    let startFastStatus = 'needs_patch';
    let currentServerRamMB = null;
    if (fs.existsSync(startFastFull)) {
        const fastSrc = readTextSafe(startFastFull) || '';
        const ramMatch = fastSrc.match(/ST_SERVER_RAM_BUDGET_MB=(\d+)/) || fastSrc.match(/--max-old-space-size=(\d+)/);
        if (ramMatch) currentServerRamMB = Number(ramMatch[1]) || null;
        const primaryOk = fastSrc.includes('ST_SERVER_RAM_BUDGET_MB') && fastSrc.includes('NODE_COMPILE_CACHE=') &&
            (useUnixLauncher ? (fastSrc.includes('/opt/homebrew/bin') && fastSrc.includes('BASH_SOURCE[0]')) : (fastSrc.includes('UV_THREADPOOL_SIZE') && fastSrc.includes('--max-old-space-size=')));
        let cmdOk = true;
        if (isMac) {
            const cmdSrc = readTextSafe(startFastCmdFull) || '';
            cmdOk = Boolean(cmdSrc && cmdSrc.includes('ST_SERVER_RAM_BUDGET_MB') && cmdSrc.includes('NODE_COMPILE_CACHE=') && cmdSrc.includes('/opt/homebrew/bin') && cmdSrc.includes('BASH_SOURCE[0]'));
        }
        startFastStatus = (primaryOk && cmdOk) ? 'already_applied' : 'needs_patch';
    }
    const startBunFile = isMac ? 'Start-Bun.command / start-bun.sh' : (useUnixLauncher ? 'start-bun.sh' : 'Start-Bun.bat');
    const startBunPrimary = useUnixLauncher ? 'start-bun.sh' : 'Start-Bun.bat';
    const startBunPath = path.join(stPath, startBunPrimary);
    const startBunCmdPath = path.join(stPath, 'Start-Bun.command');
    let startBunStatus = isAndroid ? 'not_applicable' : 'needs_patch';
    if (!isAndroid && fs.existsSync(startBunPath)) {
        const bunSrc = readTextSafe(startBunPath) || '';
        if (!currentServerRamMB) {
            const bunRamMatch = bunSrc.match(/ST_SERVER_RAM_BUDGET_MB=(\d+)/);
            if (bunRamMatch) currentServerRamMB = Number(bunRamMatch[1]) || null;
        }
        const bunPrimaryOk = bunSrc.includes('UV_THREADPOOL_SIZE') && bunSrc.includes('ST_SERVER_RAM_BUDGET_MB') && bunSrc.includes('BUN_JSC_gcMaxHeapSize=') &&
            (!useUnixLauncher || bunSrc.includes('BASH_SOURCE[0]'));
        let bunCmdOk = true;
        if (isMac) {
            const bunCmdSrc = readTextSafe(startBunCmdPath) || '';
            bunCmdOk = Boolean(bunCmdSrc && bunCmdSrc.includes('UV_THREADPOOL_SIZE') && bunCmdSrc.includes('ST_SERVER_RAM_BUDGET_MB') && bunCmdSrc.includes('BUN_JSC_gcMaxHeapSize=') && bunCmdSrc.includes('BASH_SOURCE[0]'));
        }
        startBunStatus = (bunPrimaryOk && bunCmdOk) ? 'already_applied' : 'needs_patch';
    }

    // 9. Unified ST-SpeedBoost & LagLog v3.0.0 extension status (single folder + legacy cleanup detection)
    const extBase = path.join(stPath, 'public', 'scripts', 'extensions', 'third-party');
    const unifiedDir = path.join(extBase, 'ST-SpeedBoost');
    const legacyBoostDir = path.join(extBase, 'ST-MobileBoost');
    const legacyProfDir = path.join(extBase, 'ST-LagProfiler');
    const legacyFoldersPresent = [];
    if (fs.existsSync(legacyBoostDir)) legacyFoldersPresent.push('ST-MobileBoost');
    if (fs.existsSync(legacyProfDir)) legacyFoldersPresent.push('ST-LagProfiler');

    let mobileBoostVersion = null;
    let unifiedInstalled = false;
    if (ST_SPEEDBOOST_FILES.every(f => fs.existsSync(path.join(unifiedDir, f)))) {
        unifiedInstalled = true;
        try {
            mobileBoostVersion = JSON.parse(fs.readFileSync(path.join(unifiedDir, 'manifest.json'), 'utf8')).version || '3.0.0';
        } catch {
            mobileBoostVersion = '3.0.0';
        }
    } else if (fs.existsSync(path.join(legacyBoostDir, 'index.js'))) {
        try {
            mobileBoostVersion = JSON.parse(fs.readFileSync(path.join(legacyBoostDir, 'manifest.json'), 'utf8')).version || '2.0.0';
        } catch {
            mobileBoostVersion = '2.0.0';
        }
    }

    const mobileBoostUpToDate = ST_SPEEDBOOST_FILES.every((f) =>
        sidecarUpToDate(
            read(`public/scripts/extensions/third-party/ST-SpeedBoost/${f}`),
            `extensions/ST-SpeedBoost/${f}`,
        ),
    );

    const expectedMobileBoostVer = (() => {
        try {
            return JSON.parse(readShippedTemplate('extensions/ST-SpeedBoost/manifest.json') || '{}').version || '10.0.0';
        } catch {
            return '10.0.0';
        }
    })();

    const mobileBoostStatus = (unifiedInstalled && mobileBoostVersion === expectedMobileBoostVer && legacyFoldersPresent.length === 0 && mobileBoostUpToDate)
        ? 'already_applied'
        : 'needs_patch';

    let profilerInstalled = unifiedInstalled;
    let profilerVersion = unifiedInstalled ? mobileBoostVersion : null;
    if (!profilerInstalled && fs.existsSync(path.join(legacyProfDir, 'index.js'))) {
        profilerInstalled = true;
        try {
            profilerVersion = JSON.parse(fs.readFileSync(path.join(legacyProfDir, 'manifest.json'), 'utf8')).version || '1.2.0';
        } catch {
            profilerVersion = '1.2.0';
        }
    }

    // 10. Persistent L2 SQLite Index (Phase 1, 2 & 3 Contentless FTS5: chat_meta, worldinfo_meta, token_cache, char_shallow + Safety Guard + FTS5)
    let sqliteStatus = 'incompatible';
    const sqliteDetails = [];
    const hasStoreFile = arePatchSidecarsUpToDate('patch_sqlite_index', read, sidecarUpToDate);
    const chatsHasSql = isCoreHookApplied('patch_sqlite_index', 'src/endpoints/chats.js', chatsSrc);
    const wiHasSql = isCoreHookApplied('patch_sqlite_index', 'src/endpoints/worldinfo.js', wiServer);
    const tokHasSql = isCoreHookApplied('patch_sqlite_index', 'src/endpoints/tokenizers.js', tokSrc);
    const charHasSql = isCoreHookApplied('patch_sqlite_index', 'src/endpoints/characters.js', charsSrc);
    const setHasSql = !settingsEp || isCoreHookApplied('patch_sqlite_index', 'src/endpoints/settings.js', settingsEp);
    if (hasStoreFile && chatsHasSql && wiHasSql && tokHasSql && charHasSql && setHasSql) {
        sqliteStatus = 'already_applied';
        sqliteDetails.push('src/st-sqlite-store.js v4.3.0 (Schema v5: Node ≥ 22.13 / Bun, WAL→DELETE & tránh /sdcard FUSE)');
        sqliteDetails.push('Đủ 4 giai đoạn: chat_meta, worldinfo_meta, token_cache chuẩn theo model, char_shallow, preset_meta + Kho Backup nén zstd + Lá chắn Save độc lập + FTS5 có fallback chuỗi con');
    } else if (chatsSrc && wiServer && tokSrc && charsSrc) {
        sqliteStatus = 'needs_patch';
        sqliteDetails.push('Tạo/nâng cấp src/st-sqlite-store.js v4.3.0 (Schema v5: thêm Kho Backup nén zstd + preset_meta + vá kín cache Group Chat)');
        sqliteDetails.push('Bền vững Chat / Worldbook / Thẻ / Preset / Token chuẩn theo model + Vault Backup nén zstd + Lá chắn Save độc lập + Contentless FTS5');
    }

    // 11. v8.0.0 Wave 1 Sidecars (S1 WI LRU+Score, S2 Batch+Prewarm Tokenizers, A2 Incremental Streaming)
    const tokCliSrc = read('public/scripts/tokenizers.js');
    const wiV8Hooked = isCoreHookApplied('patch_v8_wave1_pipeline', 'public/scripts/world-info.js', wiClient);
    const tokEpV8Hooked = isCoreHookApplied('patch_v8_wave1_pipeline', 'src/endpoints/tokenizers.js', tokSrc);
    const tokCliV8Hooked = isCoreHookApplied('patch_v8_wave1_pipeline', 'public/scripts/tokenizers.js', tokCliSrc);
    const scriptV8Hooked = isCoreHookApplied('patch_v8_wave1_pipeline', 'public/script.js', scriptClient);
    const wave1SidecarsUpToDate = arePatchSidecarsUpToDate('patch_v8_wave1_pipeline', read, sidecarUpToDate);
    let wave1Status = 'incompatible';
    const wave1Details = [];
    if (wave1SidecarsUpToDate && wiV8Hooked && tokEpV8Hooked && tokCliV8Hooked && scriptV8Hooked) {
        wave1Status = 'already_applied';
        wave1Details.push('S1: st-v8-wi-engine.js (Multi-world LRU Aho-Corasick + Scan Memo + O(1) Score)');
        wave1Details.push('S2: st-v8-token-engine.js + st-v8-token-client.js (Batch /st-v8-batch-count + Cross-Chat LRU + Pre-Warm)');
        wave1Details.push('A2: st-v8-stream-renderer.js (O(T) Incremental Block + rAF Coalesced AI Streaming)');
    } else if (wiClient && tokSrc && tokCliSrc && scriptClient) {
        wave1Status = 'needs_patch';
        wave1Details.push('Cài/cập nhật 4 module Sidecar Đợt 1 (S1 World Info + S2 Token Batch/Prewarm + A2 Streaming O(T))');
    }

    // 12. v8.0.0 Wave 2 Sidecars (S3 Chat Delta-Save + S4 Settings Delta-Patch)
    const chatsV8Hooked = isCoreHookApplied('patch_v8_wave2_storage', 'src/endpoints/chats.js', chatsSrc);
    const settingsV8Hooked = isCoreHookApplied('patch_v8_wave2_storage', 'src/endpoints/settings.js', settingsEp);
    const scriptV8Wave2Hooked = isCoreHookApplied('patch_v8_wave2_storage', 'public/script.js', scriptClient);
    const wave2SidecarsUpToDate = arePatchSidecarsUpToDate('patch_v8_wave2_storage', read, sidecarUpToDate);
    let wave2Status = 'incompatible';
    const wave2Details = [];
    if (wave2SidecarsUpToDate && chatsV8Hooked && settingsV8Hooked && scriptV8Wave2Hooked) {
        wave2Status = 'already_applied';
        wave2Details.push('S3: st-v8-storage-engine.js + st-v8-chat-io.js (Delta Append / Replace-Tail / Noop + Verified Atomic Write)');
        wave2Details.push('S4: st-v8-settings-engine.js + st-v8-settings-client.js (Sliced <=4ms Settings Delta-Patch /st-v8-patch)');
    } else if (chatsSrc && settingsEp && scriptClient) {
        wave2Status = 'needs_patch';
        wave2Details.push('Cài/cập nhật 4 module Sidecar Đợt 2 (S3 Chat Delta-Save + S4 Settings Delta-Patch <=4ms)');
    }

    // 13. v8.0.0 Wave 3 Sidecars (S5 Boot Manifest Indexer + A4 WI UI Fast Search + A6 Media Blob LRU + B6 HTTP Cache/EarlyHints)
    const extEpSrc = read('src/endpoints/extensions.js');
    const srvMainSrc = read('src/server-main.js');
    const extCliSrc = read('public/scripts/extensions.js');
    const filtersCliSrc = read('public/scripts/filters.js');
    const extEpV8Hooked = isCoreHookApplied('patch_v8_wave3_boot_ui', 'src/endpoints/extensions.js', extEpSrc);
    const srvV8Hooked = isCoreHookApplied('patch_v8_wave3_boot_ui', 'src/server-main.js', srvMainSrc);
    const extCliV8Hooked = isCoreHookApplied('patch_v8_wave3_boot_ui', 'public/scripts/extensions.js', extCliSrc);
    const filtersV8Hooked = isCoreHookApplied('patch_v8_wave3_boot_ui', 'public/scripts/filters.js', filtersCliSrc);
    const wiUiV8Hooked = isCoreHookApplied('patch_v8_wave3_boot_ui', 'public/scripts/world-info.js', wiClient);
    const scriptV8Wave3Hooked = isCoreHookApplied('patch_v8_wave3_boot_ui', 'public/script.js', scriptClient);
    const wave3SidecarsUpToDate = arePatchSidecarsUpToDate('patch_v8_wave3_boot_ui', read, sidecarUpToDate);
    let wave3Status = 'incompatible';
    const wave3Details = [];
    if (wave3SidecarsUpToDate && extEpV8Hooked && srvV8Hooked && extCliV8Hooked && filtersV8Hooked && wiUiV8Hooked && scriptV8Wave3Hooked) {
        wave3Status = 'already_applied';
        wave3Details.push('S5: st-v8-boot-engine.js + boot song song & gom manifest (/api/extensions/st-v8-manifests)');
        wave3Details.push('A4: st-v9-wi-client.js (Tìm kiếm WI & Kho Thẻ O(N) bỏ dấu tiếng Việt, gom Fragment 228+ sách, cache backfill)');
        wave3Details.push('A6: st-v8-media-lru.js (Ảnh Base64 chat → Blob URL LRU + async decode + dọn khi chuyển chat)');
        wave3Details.push('B6: st-v8-http-engine.js (RAM ETag/304 + 0-gzip loopback + Pre-compress LAN + HTTP 103 Early Hints)');
    } else if (extEpSrc && srvMainSrc && extCliSrc && filtersCliSrc && wiClient && scriptClient) {
        wave3Status = 'needs_patch';
        wave3Details.push('Cài/cập nhật 4 module Sidecar Đợt 3 (S5 Boot + A4 World Info UI + A6 Media Blob LRU + B6 HTTP Cache)');
    }

    // 14. v8.0.0 Wave 4 Final Sidecars (A1 Parallel Ext Loader + A3 SW/Manifest + A4 DOM Quarantine + A5 Event Lanes + A6 Variables Intern + B3 Hover Prewarm + S5 25/page Virtualization)
    const eventsCliSrc = read('public/scripts/events.js');
    const extCliWave4 = isCoreHookApplied('patch_v8_wave4_final', 'public/scripts/extensions.js', extCliSrc);
    const eventsWave4 = isCoreHookApplied('patch_v8_wave4_final', 'public/scripts/events.js', eventsCliSrc);
    const wiWave4 = isCoreHookApplied('patch_v8_wave4_final', 'public/scripts/world-info.js', wiClient);
    const chatsWave4 = isCoreHookApplied('patch_v8_wave4_final', 'src/endpoints/chats.js', chatsSrc);
    const scriptWave4 = isCoreHookApplied('patch_v8_wave4_final', 'public/script.js', scriptClient);
    const wave4SidecarsUpToDate = arePatchSidecarsUpToDate('patch_v8_wave4_final', read, sidecarUpToDate);
    let wave4Status = 'incompatible';
    const wave4Details = [];
    if (wave4SidecarsUpToDate && extCliWave4 && eventsWave4 && wiWave4 && chatsWave4 && scriptWave4) {
        wave4Status = 'already_applied';
        wave4Details.push('A1: st-v8-ext-loader.js (Nạp song song extension theo DAG tầng loading_order)');
        wave4Details.push('A3: st-v8-sw.js + /api/st-v8/asset-manifest (Cache Service Worker đổi theo mtimeHash)');
        wave4Details.push('A4+A5+A6+B3+S5: Cách ly 11k DOM ẩn + Event Lanes + Intern 78% variables + Hover Prewarm + WI Virtual 25/trang');
    } else if (extCliSrc && eventsCliSrc && wiClient && chatsSrc && scriptClient) {
        wave4Status = 'needs_patch';
        wave4Details.push('Cài/cập nhật 6 module Sidecar Đợt 4 cuối (A1 + A3 SW + A4 DOM Quarantine + A5 Event Lanes + A6 Vars Intern + B3 Prewarm + S5 25/trang)');
    }

    // 15. v9.0.0 Wave 9.1 (P0.1 Zero-Layout Quarantine + S1-v9 TMN Firewall + S2-v9 CDN Proxy & Comfy Breaker + A2-v9 Abortable Switch + B1-v9 Perf HUD)
    const closedDomSidecar = read('public/scripts/st-v9-closed-dom.js');
    const domQuarZeroLayout = Boolean(closedDomSidecar && !closedDomSidecar.includes('getClientRects') && !closedDomSidecar.includes('getBoundingClientRect') && !closedDomSidecar.includes('getComputedStyle'));
    const chatsV9Fw = isCoreHookApplied('patch_v9_wave1_foundation', 'src/endpoints/chats.js', chatsSrc);
    const srvV9Cdn = isCoreHookApplied('patch_v9_wave1_foundation', 'src/server-main.js', srvMainSrc);
    const scriptV9 = isCoreHookApplied('patch_v9_wave1_foundation', 'public/script.js', scriptClient);
    const sbHasHud = Boolean(sbGuardsCombined.includes('st-v9-perf-hud'));
    const wave91SidecarsUpToDate = arePatchSidecarsUpToDate('patch_v9_wave1_foundation', read, sidecarUpToDate);
    let wave91Status = 'incompatible';
    const wave91Details = [];
    if (wave91SidecarsUpToDate && domQuarZeroLayout && chatsV9Fw && srvV9Cdn && scriptV9 && sbHasHud) {
        wave91Status = 'already_applied';
        wave91Details.push('P0.1: st-v9-closed-dom.js O(1) 0-layout (triệt tiêu 680 ms getClientRects)');
        wave91Details.push('S1-v9: st-v9-var-firewall.js (Chặn TMN ghi chéo biến ngoại lai + cách ly _v9_tmn_quarantine)');
        wave91Details.push('S2-v9: st-v9-cdn-cache.js + st-v9-fetch-shield.js + ComfyUI Circuit Breaker');
        wave91Details.push('A2-v9 + B1-v9: st-v9-switch-guard.js (AbortController) + ST-SpeedBoost Native Perf HUD');
    } else if (chatsSrc && srvMainSrc && scriptClient) {
        wave91Status = 'needs_patch';
        wave91Details.push('Cài/cập nhật Đợt 9.1 (P0.1 Zero-Layout Quarantine + S1-v9 Tường lửa TMN + S2-v9 Cache CDN/HF + A2-v9 Switch Guard + B1-v9 Perf HUD)');
    }

    // 16. v9.0.0 Wave 9.2 (S3-v9 Staggered TH Iframes + Vibrant Cache + S4-v9 WI Server Pager + Lazy Key Cache + A3-v9 Lazy DOM + B2-v9 Selection Guard)
    const wiSrvV9 = isCoreHookApplied('patch_v9_wave2_boot_dom', 'src/endpoints/worldinfo.js', wiServer);
    const wiCliV9 = isCoreHookApplied('patch_v9_wave2_boot_dom', 'public/scripts/world-info.js', wiClient);
    const scriptV9W2 = isCoreHookApplied('patch_v9_wave2_boot_dom', 'public/script.js', scriptClient);
    const wave92SidecarsUpToDate = arePatchSidecarsUpToDate('patch_v9_wave2_boot_dom', read, sidecarUpToDate);
    let wave92Status = 'incompatible';
    const wave92Details = [];
    if (wave92SidecarsUpToDate && wiSrvV9 && wiCliV9 && scriptV9W2) {
        wave92Status = 'already_applied';
        wave92Details.push('S3-v9: st-v9-iframe-scheduler.js (Dàn đều TH-script--* hậu paint + Cache Vibrant avatar)');
        wave92Details.push('S4-v9: st-v9-wi-pager.js + st-v9-wi-client.js (Phân trang Worldbook từ Server + Lazy 13k keys)');
        wave92Details.push('A3-v9 + B2-v9: st-v9-closed-dom.js (Ngủ đông #ch-settings-modal + <select> >100 opt) + selectionchange guard');
    } else if (wiServer && wiClient && scriptClient) {
        wave92Status = 'needs_patch';
        wave92Details.push('Cài/cập nhật Đợt 9.2 (S3-v9 Iframe & Vibrant + S4-v9 Worldbook Pager & Lazy Keys + A3-v9 Lazy DOM + B2-v9 Selection Guard)');
    }

    // 17. v9.0.0 Wave 9.3 (A1-v9 Incremental Settings + A4-v9 Virtual CharList + A5-v9 Async Prewarm/LAN Zstd + A6-v9 Prompt Memo + B3-v9 Compile Cache + B4-v9 Preset Mirror)
    const serverRootJs = read('server.js');
    const srvRootV9 = isCoreHookApplied('patch_v9_wave3_final', 'server.js', serverRootJs);
    const chatsV9A5 = isCoreHookApplied('patch_v9_wave3_final', 'src/endpoints/chats.js', chatsSrc);
    const presetsV9B4 = isCoreHookApplied('patch_v9_wave3_final', 'src/endpoints/presets.js', presetsEp);
    const scriptV9W3 = isCoreHookApplied('patch_v9_wave3_final', 'public/script.js', scriptClient);
    const oaiV9B4 = isCoreHookApplied('patch_v9_wave3_final', 'public/scripts/openai.js', oaiClient);
    const wave93SidecarsUpToDate = arePatchSidecarsUpToDate('patch_v9_wave3_final', read, sidecarUpToDate);
    let wave93Status = 'incompatible';
    const wave93Details = [];
    if (wave93SidecarsUpToDate && srvRootV9 && chatsV9A5 && presetsV9B4 && scriptV9W3 && oaiV9B4) {
        wave93Status = 'already_applied';
        wave93Details.push('A1-v9: st-v8-settings-client/engine.js (So sánh chuỗi === gốc C++ & ghép mảnh JSON <2ms + shadow blobs)');
        wave93Details.push('A4-v9 + A6-v9: st-v9-charlist-virtual.js (Ảo hóa danh sách thẻ >24 + tìm kiếm nhanh 1-debounce _stFastCharSearchV1149) + st-v9-prompt-memo.js');
        wave93Details.push('A5-v9 + B3-v9 + B4-v9: Async Prewarm + LAN Zstd + V8 Compile Cache + IndexedDB Preset Mirror');
    } else if (serverRootJs && chatsSrc && presetsEp && scriptClient && oaiClient) {
        wave93Status = 'needs_patch';
        wave93Details.push('Cài Đợt 9.3 Final (A1-v9 Settings Incremental + A4-v9 Ảo hóa Thẻ + A5-v9 Async Prewarm/LAN Zstd + A6-v9 Prompt Memo + B3-v9 Compile Cache + B4-v9 Preset Mirror)');
    }

    // 18. v10.0.0 Zero-Core-Edit Server Plugin + Node Preload + Telemetry Bridge
    const cfgYamlSrc = read('config.yaml') || '';
    const v10PluginFlagOn = /^\s*enableServerPlugins:\s*true\b/m.test(cfgYamlSrc);
    let v10PluginStatus = 'incompatible';
    const v10PluginDetails = [];
    if (arePatchSidecarsUpToDate('patch_v10_server_plugin', read, sidecarUpToDate) && v10PluginFlagOn) {
        v10PluginStatus = 'already_applied';
        v10PluginDetails.push('Plugin ST-LagFix v10 (/api/plugins/st-lagfix-server) + Cầu nối đo FPS/Boot Thực Tế');
    } else if (serverRootJs && srvMainSrc) {
        v10PluginStatus = 'needs_patch';
        v10PluginDetails.push('Cài Plugin Server v10.0.0 (0 sửa file lõi ST cho route mở rộng, bật enableServerPlugins & cầu nối đo Trước/Sau)');
    }

    return {
        pngStatus,
        wiStatus,
        wiNeedsCollisionFix,
        qrStatus,
        charsStatus,
        pngWorkersStatus,
        chatsStatus,
        tokStatus,
        ramCacheStatus,
        ramCacheDetails,
        lazyOaiStatus,
        lazyOaiDetails,
        macros2Status,
        macros2Details,
        frontendRenderStatus,
        frontendRenderDetails: feRenderDetails,
        miscStatus,
        miscDetails,
        extHookStatus,
        hasPipelineProfiler,
        extHookDetails,
        sqliteStatus,
        sqliteDetails,
        wave1Status,
        wave1Details,
        wave2Status,
        wave2Details,
        wave3Status,
        wave3Details,
        wave4Status,
        wave4Details,
        wave91Status,
        wave91Details,
        wave92Status,
        wave92Details,
        wave93Status,
        wave93Details,
        v10PluginStatus,
        v10PluginDetails,
        startFastFile,
        startFastStatus,
        startBunFile,
        startBunPrimary,
        startBunStatus,
        currentServerRamMB,
        mobileBoostStatus,
        mobileBoostVersion,
        legacyFoldersPresent,
        lagProfiler: { installed: profilerInstalled, version: profilerVersion, unified: unifiedInstalled, legacyFolders: legacyFoldersPresent },
    };
}

// @ts-check
import { arePatchSidecarsUpToDate, isCoreHookApplied, needsSafeExtDeletePatch } from './core-patch-specs.mjs';

function evalMultiFileUnit(specs, ctx) {
    let applied = 0;
    let need = 0;
    const details = [];
    for (const spec of specs) {
        const src = ctx.read(spec.file);
        if (!src) continue;
        if (spec.isApplied(src, ctx)) {
            applied++;
            details.push(typeof spec.appliedDetail === 'function' ? spec.appliedDetail(src, ctx) : spec.appliedDetail);
        } else if (spec.canApply(src, ctx)) {
            need++;
            details.push(typeof spec.needDetail === 'function' ? spec.needDetail(src, ctx) : spec.needDetail);
        }
    }
    return { applied, need, details };
}

function makeWaveUnit({ id, statusKey, detailsKey, checks, appliedDetails, needDetail }) {
    return {
        id,
        statusKey,
        detailsKey,
        evaluate(ctx) {
            const sidecarsOk = arePatchSidecarsUpToDate(id, ctx.read, ctx.sidecarUpToDate);
            const allApplied = sidecarsOk && checks.every(([rel, fn]) => {
                const src = ctx.read(rel);
                return fn ? fn(src, ctx) : isCoreHookApplied(id, rel, src);
            });
            const canApply = checks.every(([rel, , canFn]) => {
                if (canFn) return canFn(ctx.read(rel), ctx);
                return Boolean(ctx.read(rel));
            });
            if (allApplied) return { status: 'already_applied', details: [...appliedDetails] };
            if (canApply) return { status: 'needs_patch', details: [needDetail] };
            return { status: 'incompatible', details: [] };
        },
    };
}

const RAM_CACHE_SPECS = [
    {
        file: 'src/endpoints/worldinfo.js',
        isApplied: (s) => isCoreHookApplied('patch_ram_caches', 'src/endpoints/worldinfo.js', s),
        canApply: (s) => s.includes('export function readWorldInfoFile') && s.includes("router.post('/get'"),
        appliedDetail: (s) => s.includes("router.post('/list', async (request, response) => {")
            ? 'worldinfo.js: Đã bật RAM cache /get tỷ lệ theo Trần RAM Server (tới 1.500 cuốn + nén tầng zstd) + /list metadata theo mtimeMs'
            : 'worldinfo.js: Đã bật RAM cache Lorebook tự tỷ lệ theo Trần RAM Server + nén tầng zstd',
        needDetail: (s) => {
            const hasRawCache = s.includes('const worldInfoRawCache = new Map()');
            const hasAutoScale = s.includes('caches.worldinfo') && s.includes('Math.round(mb * 0.06)') && s.includes('_stHasWiZstd') && s.includes('_stWiBufSendV6') && s.includes('getWorldInfoBufCached');
            return !hasAutoScale && hasRawCache
                ? 'worldinfo.js: RAM cache Worldbook bản cũ → sẽ nâng cấp tự co giãn + nén tầng zstd gốc (Node 22.15+/24/26)'
                : 'worldinfo.js: Chưa có RAM cache cho /api/worldinfo/get & /list';
        },
    },
    {
        file: 'src/endpoints/settings.js',
        isApplied: (s) => isCoreHookApplied('patch_ram_caches', 'src/endpoints/settings.js', s),
        canApply: (s) => s.includes('function readPresetsFromDirectory') && (s.includes('JSON.parse(file);') || s.includes('const presetFileCache = new Map()')),
        appliedDetail: 'endpoints/settings.js: Đã bật Hyper RAM Buffer cache /get (<1ms) + raw pass-through /save + init() bất đồng bộ (v6.0.0)',
        needDetail: 'endpoints/settings.js: Nâng cấp v6.0.0 (Hyper Buffer Response Cache + zero-parse st_raw_settings_obj + non-blocking init)',
    },
    {
        file: 'public/script.js',
        isApplied: (s) => isCoreHookApplied('patch_ram_caches', 'public/script.js', s),
        canApply: (s) => s.includes('export let _stLastSavedSettingsBody') || s.includes('async function saveSettings(loopCounter = 0)'),
        appliedDetail: 'public/script.js: Đã bật chia lát sâu 4 tầng saveSettings() nhường cuộn/stream + No-Op Diff Guard (v11.3.0)',
        needDetail: (s) => s.includes('export let _stLastSavedSettingsBody')
            ? 'public/script.js: Phát hiện lỗi mất export saveSettings từ v5.3.0 → tự động sửa ngay'
            : 'public/script.js: Nâng cấp saveSettings() chia lát sâu 4 tầng chống khựng 18 MB extension_settings (v11.3.0)',
    },
    {
        file: 'src/endpoints/thumbnails.js',
        isApplied: (s) => isCoreHookApplied('patch_ram_caches', 'src/endpoints/thumbnails.js', s),
        canApply: (s) => s.includes('export const publicRouter = express.Router()') && (s.includes("return response.sendFile(file, { root: thumbnailFolder, dotfiles: 'allow' });") || s.includes('const thumbRamCache = new Map()')),
        appliedDetail: 'endpoints/thumbnails.js: Đã bật RAM cache Thumbnail + ETag/304 + WebP Mobile LAN + Negative Cache file thiếu 30s (v15.3.0)',
        needDetail: (s) => s.includes('const thumbRamCache = new Map()')
            ? 'endpoints/thumbnails.js: Nâng cấp thêm nén WebP trên RAM cho Mobile LAN, ETag/304 & cache âm 30s (v15.3.0)'
            : 'endpoints/thumbnails.js: Đang đọc file ảnh thumbnail từ đĩa mỗi lần cuộn danh sách thẻ',
    },
];

const MACROS2_SPECS = [
    {
        file: 'public/scripts/macros/engine/MacroEngine.js',
        isApplied: (s) => isCoreHookApplied('patch_macros2_perf', 'public/scripts/macros/engine/MacroEngine.js', s),
        canApply: (s) => s.includes('MacroParser.parseDocument(preProcessed)'),
        appliedDetail: 'MacroEngine.js: Đã bật fast-skip O(1) + {{trim}} lai siêu tốc (<64KB C++ regex, >=64KB quét tuyến tính O(N))',
        needDetail: (s) => s.includes("if (!preProcessed.includes('{{'))")
            ? 'MacroEngine.js: Nâng cấp {{trim}} sang chế độ lai v4.4.1 (nhanh 2.5× trên chuỗi thường + chống tràn stack 8 MB)'
            : 'MacroEngine.js: Đang chạy Chevrotain Lexer/Parser kể cả trên văn bản không có macro {{',
    },
    {
        file: 'public/scripts/macros/engine/MacroLexer.js',
        isApplied: (s) => isCoreHookApplied('patch_macros2_perf', 'public/scripts/macros/engine/MacroLexer.js', s),
        canApply: (s) => s.includes("Plaintext: createToken({ name: 'Plaintext'"),
        appliedDetail: 'MacroLexer.js: Đã đổi Plaintext sang indexOf("{{") O(N) chống tràn stack RangeError văn bản 2–8 MB',
        needDetail: 'MacroLexer.js: Regex Plaintext dễ chậm / tràn stack RangeError trên thẻ/chat 2–8 MB → sẽ đổi sang indexOf O(N)',
    },
    {
        file: 'public/scripts/macros/engine/MacroParser.js',
        isApplied: (s) => isCoreHookApplied('patch_macros2_perf', 'public/scripts/macros/engine/MacroParser.js', s),
        canApply: (s) => s.includes('parseDocument(input)'),
        appliedDetail: 'MacroParser.js: Đã bật LRU Cache cây CST (1.500 mục)',
        needDetail: 'MacroParser.js: Chưa cache cây CST — parse lặp lại cùng prompt/Lorebook mỗi lượt',
    },
];

const HAS_MOBILE_HYDRATE_GET_SETTINGS_RE = /export async function getSettings\([\s\S]{0,800}st_speedboost_prefs_v2[\s\S]{0,300}iosThinClient === 'off'[\s\S]{0,600}X-ST-Mobile-Hydrate/;

const FE_RENDER_SPECS = [
    {
        file: 'public/script.js',
        isApplied: (s) => isCoreHookApplied('patch_frontend_render_perf', 'public/script.js', s),
        canApply: (s) => s.includes('usableMessages = chat.map(') || s.includes('prefetchTemplates([')
            || !(s.includes('_stChatScrollRafHandler') && s.includes('_stBaseStreamInterval') && s.includes('_stSvgTextCache') && !s.includes('Math.min(250, Math.round(_stRenderDt * 1.8))'))
            || !(s.includes('_stInstantDrawerSwitch') && s.includes('_stInstantExtraBtns') && s.includes('_stChatFrag'))
            || !(s.includes('_stPopperNoScroll') && s.includes('_stRawSettingsObjV6') && s.includes('_stFastMsgFmtV6') && s.includes('_stCharFragV6') && s.includes('_stProgressivePrintV7') && s.includes('_stHyperV7'))
            || !s.includes('_stSlicedShowMoreV114')
            || (s.includes('export function messageFormatting(') && !s.includes('_stFormatFragmentV13'))
            || s.includes("const _stYield = typeof scheduler !== 'undefined' && typeof scheduler.yield === 'function' ? () => scheduler.yield() : () => new Promise((r) => setTimeout(r, 0));")
            || (s.includes('for (let offset = 0; offset < messages.length; offset++) {') && !s.includes('_stRenderGenGuardV131'))
            || (s.includes('if (_stChatRef !== chat) return;') && !s.includes('_stShowMoreGenGuardV131'))
            || (s.includes('export function addCopyToCodeBlocks(messageElement) {') && !s.includes('_stHeavyCodeShieldV123'))
            || (s.includes("document.documentElement.style.setProperty('--slide-mes-x-start'") && !s.includes('_stSwipeLocalVarsV14'))
            || (s.includes('function getMessageTextHTML(') && !s.includes('_stSwipeHtmlLruV14'))
            || (s.includes('async function messageEditCancel(') && !s.includes('_stEditCancelSnapshotsV14'))
            || (s.includes('export async function getSettings(') && !HAS_MOBILE_HYDRATE_GET_SETTINGS_RE.test(s)),
        appliedDetail: 'public/script.js: Đã bật chốt hủy thế hệ chống lẫn tin nhắn khi đổi thẻ, xuất DocumentFragment cho stream HTML, lá chắn <pre><code> nặng, swipe local CSS/LRU & khôi phục DOM hủy sửa tức thì (v14.0.0)',
        needDetail: (s) => s.includes('prefetchTemplates([')
            ? 'public/script.js: Gỡ prefetchTemplates lúc khởi động để tránh tranh chấp 6 socket HTTP/1.1'
            : (!(s.includes('_stPopperNoScroll') && s.includes('_stRawSettingsObjV6') && s.includes('_stFastMsgFmtV6') && s.includes('_stCharFragV6') && s.includes('_stProgressivePrintV7') && s.includes('_stHyperV7'))
                ? 'public/script.js: Nâng cấp v7.0.0 (lát 6ms + zero-reflow bảng nhân vật + chống kẹt đổi thẻ khi lưu nền)'
                : (!(s.includes('_stInstantDrawerSwitch') && s.includes('_stInstantExtraBtns') && s.includes('_stChatFrag'))
                    ? 'public/script.js: Nâng cấp Full-UI v5.0.0 (mở Drawer & nút ... tức thì 0ms, gom batch Chat History)'
                    : (!(s.includes('_stChatScrollRafHandler') && s.includes('_stBaseStreamInterval') && s.includes('_stSvgTextCache') && !s.includes('Math.min(250, Math.round(_stRenderDt * 1.8))'))
                        ? 'public/script.js: Nâng cấp Ultra-FPS v4.9.0 (cuộn rAF, điều tốc stream thích ứng, cache SVG icon)'
                        : (!s.includes('_stSlicedShowMoreV114')
                            ? 'public/script.js: Nâng cấp showMoreMessages chia lát 4ms tránh đơ UI khi bấm Xem thêm tin nhắn (v11.4.0)'
                            : (!s.includes('_stHeavyCodeShieldV123')
                                ? 'public/script.js: Bổ sung lá chắn pre-layout & hljs cho khối <pre><code> siêu nặng chống nổ RAM (v12.3.0)'
                                : ((s.includes('export function messageFormatting(') && !s.includes('_stFormatFragmentV13'))
                                    || s.includes("const _stYield = typeof scheduler !== 'undefined' && typeof scheduler.yield === 'function' ? () => scheduler.yield() : () => new Promise((r) => setTimeout(r, 0));")
                                    ? 'public/script.js: Nâng cấp v13.0.0 (xuất DocumentFragment cho stream HTML + nhường khung hình scheduler.yield/MessageChannel)'
                                    : (((s.includes('for (let offset = 0; offset < messages.length; offset++) {') && !s.includes('_stRenderGenGuardV131'))
                                        || (s.includes('if (_stChatRef !== chat) return;') && !s.includes('_stShowMoreGenGuardV131')))
                                        ? 'public/script.js: Nâng cấp v13.1.0 (chốt hủy thế hệ sau await _stYield(), chống lẫn tin nhắn khi đổi thẻ nhanh)'
                                        : (((s.includes("document.documentElement.style.setProperty('--slide-mes-x-start'") && !s.includes('_stSwipeLocalVarsV14'))
                                            || (s.includes('function getMessageTextHTML(') && !s.includes('_stSwipeHtmlLruV14'))
                                            || (s.includes('async function messageEditCancel(') && !s.includes('_stEditCancelSnapshotsV14')))
                                            ? 'public/script.js: Nâng cấp v14.0.0 (biến CSS cục bộ khi swipe, LRU HTML swipe & khôi phục tức thì DOM khi hủy sửa tin nhắn)'
                                            : ((s.includes('export async function getSettings(') && !HAS_MOBILE_HYDRATE_GET_SETTINGS_RE.test(s))
                                                ? 'public/script.js: Nâng cấp v15.2.0 (gắn header X-ST-Mobile-Hydrate cho getSettings() trên Mobile LAN)'
                                                : 'public/script.js: Tính depth khi format tin nhắn đang O(N²)'))))))))),
    },
    {
        file: 'public/scripts/PromptManager.js',
        isApplied: (s) => isCoreHookApplied('patch_frontend_render_perf', 'public/scripts/PromptManager.js', s),
        canApply: (s) => s.includes('this.handleToggle = (event) =>') || s.includes('makeDraggable() {'),
        appliedDetail: 'PromptManager.js: Đã bật công tắc Prompt tức thì + trì hoãn sortable tới khi chạm danh sách (v11.4.0)',
        needDetail: 'PromptManager.js: Trì hoãn khởi tạo sortable cho tới khi chạm/rê chuột vào danh sách (~100ms lúc mở drawer, v11.4.0)',
    },
    {
        file: 'public/scripts/a11y.js',
        isApplied: (s) => isCoreHookApplied('patch_frontend_render_perf', 'public/scripts/a11y.js', s),
        canApply: (s) => s.includes('function applyA11yRules(element)'),
        appliedDetail: 'a11y.js: Đã bật bỏ qua node lá + batch rAF <=5ms + tạm nghỉ khi streaming (v11.3.0)',
        needDetail: 'a11y.js: Cần nâng cấp v11.3.0 tạm nghỉ quét .mes_text lúc AI đang streaming',
    },
    {
        file: 'public/scripts/extensions/stable-diffusion/index.js',
        isApplied: (s) => isCoreHookApplied('patch_frontend_render_perf', 'public/scripts/extensions/stable-diffusion/index.js', s),
        canApply: (s) => s.includes('let popper = Popper.createPopper(button.get(0), dropdown.get(0)'),
        appliedDetail: 'stable-diffusion/index.js: Đã tắt Popper scroll listener khi dropdown ẩn (v7.0.0)',
        needDetail: 'stable-diffusion/index.js: Popper #sd_dropdown ẩn đang gây 1.4s Layout Thrashing khi cuộn Tab Regex/Drawer',
    },
    {
        file: 'public/scripts/chats.js',
        isApplied: (s) => isCoreHookApplied('patch_frontend_render_perf', 'public/scripts/chats.js', s),
        canApply: (s) => s.includes('const popper = Popper.createPopper(button, modal.get(0)'),
        appliedDetail: 'chats.js: Đã tắt Popper scroll listener trên menu đính kèm ẩn (v7.0.0)',
        needDetail: 'chats.js: Popper menu đính kèm ẩn đang nghe scroll/resize thừa',
    },
    {
        file: 'public/scripts/extensions/regex/index.js',
        isApplied: (s) => isCoreHookApplied('patch_frontend_render_perf', 'public/scripts/extensions/regex/index.js', s),
        canApply: (s) => s.includes('_stRegexVirtV7') || s.includes('async function loadRegexScripts()'),
        appliedDetail: 'regex/index.js: Đã bật Cửa sổ ảo <=28 dòng đo cao chính xác + khóa cột chống nhảy & mất danh sách Global Scripts (v11.4.8)',
        needDetail: (s) => {
            if (!s.includes('_stRegexVirtV7')) return 'regex/index.js: Đang dựng toàn bộ hàng trăm dòng Regex DOM cùng lúc → nâng cấp Windowing O(1) v7.0.0';
            if (!s.includes('_stRegexShadowFixV107')) return 'regex/index.js: Bản cũ bị đè biến i18n t khi bấm Xóa/Di chuyển Regex → nâng cấp _stRegexShadowFixV107';
            if (!s.includes('_stRegexSectionVisFixV1121')) return 'regex/index.js: Bản cũ bị cạn ngân sách 28 dòng khi mở Card làm ẩn Preset Scripts → nâng cấp _stRegexSectionVisFixV1121';
            if (!s.includes('_stRegexDrawerVisFixV113')) return 'regex/index.js: Nâng cấp _stRegexDrawerVisFixV113 kiểm tra cross-realm & chỉ dựng dòng khi mục Regex đang mở';
            if (!s.includes('_stRegexSmoothVirtV1146')) return 'regex/index.js: Nâng cấp _stRegexSmoothVirtV1146 đo chiều cao thật từng dòng Regex + chống giật thu gọn/mở ra khi cuộn';
            return 'regex/index.js: Nâng cấp _stRegexLayoutLockV1148 khóa cột chống nhảy & mất danh sách Global Scripts trong Extensions';
        },
    },
    {
        file: 'public/scripts/extensions.js',
        isApplied: (s) => isCoreHookApplied('patch_frontend_render_perf', 'public/scripts/extensions.js', s),
        canApply: (s) => s.includes('Popper.createPopper(button.get(0), dropdown.get(0)'),
        appliedDetail: 'extensions.js: Đã ngắt Popper scroll reflow cho #extensionsMenu',
        needDetail: 'extensions.js: Đang chạy Popper scroll reflow ẩn trên mỗi nhịp cuộn → ngắt v5.1.0',
    },
    {
        file: 'public/scripts/keyboard.js',
        isApplied: (s) => isCoreHookApplied('patch_frontend_render_perf', 'public/scripts/keyboard.js', s),
        canApply: (s) => s.includes('function getAllInteractables(element)'),
        appliedDetail: 'keyboard.js: Đã tối ưu MutationObserver 1-pass selector cache + tạm nghỉ .mes_text khi streaming (v11.3.0)',
        needDetail: 'keyboard.js: Cần nâng cấp v11.3.0 tạm nghỉ quét .mes_text khi AI đang streaming',
    },
    {
        file: 'public/scripts/extensions/regex/engine.js',
        isApplied: (s) => isCoreHookApplied('patch_frontend_render_perf', 'public/scripts/extensions/regex/engine.js', s),
        canApply: (s) => s.includes('rawString.replace(findRegex, function (match)') || s.includes('_stFastRegexReplace'),
        appliedDetail: 'regex/engine.js: Đã bật Compiled Replace Plan + Static Prefilter & cắt đuôi O(N²) khi streaming (v11.4.0)',
        needDetail: 'regex/engine.js: Nâng cấp bộ lọc ký tự tĩnh & cắt đuôi chống ReDoS O(N²) khi AI streaming (v11.4.0)',
    },
    {
        file: 'public/scripts/extensions/expressions/index.js',
        isApplied: (s) => isCoreHookApplied('patch_frontend_render_perf', 'public/scripts/extensions/expressions/index.js', s),
        canApply: (s) => s.includes('function updateVisualNovelMode('),
        appliedDetail: 'expressions/index.js: Đã bỏ polling .is(":visible") mỗi 1s & tạm nghỉ khi cuộn/stream (v11.4.0)',
        needDetail: 'expressions/index.js: Đang ép layout .is(":visible") mỗi 1 giây kể cả lúc cuộn/streaming → vá v11.4.0',
    },
    {
        file: 'public/scripts/util/showdown-patch.js',
        isApplied: (s) => isCoreHookApplied('patch_frontend_render_perf', 'public/scripts/util/showdown-patch.js', s),
        canApply: (s) => s.includes('globals.gHtmlSpans.length'),
        appliedDetail: 'showdown-patch.js: Đã gộp phục hồi HTML span Markdown 1 lượt O(N)',
        needDetail: 'showdown-patch.js: Đang lặp text.replace từng thẻ HTML O(N×M) khi render Markdown',
    },
    {
        file: 'public/scripts/backgrounds.js',
        isApplied: (s) => isCoreHookApplied('patch_frontend_render_perf', 'public/scripts/backgrounds.js', s),
        canApply: (s) => s.includes('function renderSystemBackgrounds(backgrounds)') && s.includes('function renderFolderGrid()'),
        appliedDetail: 'backgrounds.js: Đã bật dựng lười DOM thư viện hình nền + tải song song metadata',
        needDetail: 'backgrounds.js: Đang dựng sẵn hàng trăm DOM ảnh nền ẩn ngay lúc khởi động ST',
    },
    {
        file: 'public/scripts/templates.js',
        isApplied: (s) => isCoreHookApplied('patch_frontend_render_perf', 'public/scripts/templates.js', s),
        canApply: (s) => s.includes('const TEMPLATE_CACHE = new Map();') && s.includes('async function fetchTemplateAsync('),
        appliedDetail: 'templates.js: Đã bật khử trùng lặp request Template đang tải',
        needDetail: 'templates.js: Bổ sung khử trùng lặp request khi nhiều phần tử tải cùng Template',
    },
    {
        file: 'public/scripts/request-compression.js',
        isApplied: (s) => isCoreHookApplied('patch_frontend_render_perf', 'public/scripts/request-compression.js', s),
        canApply: (s) => s.includes('export async function compressRequest(request)'),
        appliedDetail: 'request-compression.js: Đã bỏ nén gzip JS trên localhost (lưu chat 40–300 MB không khựng)',
        needDetail: 'request-compression.js: Đang nén gzip pure-JS ngay trên 127.0.0.1 khi lưu chat nặng',
    },
    {
        file: 'public/scripts/util/StructuredCloneMap.js',
        isApplied: (s) => isCoreHookApplied('patch_frontend_render_perf', 'public/scripts/util/StructuredCloneMap.js', s),
        canApply: (s) => s.includes('export class StructuredCloneMap extends Map {'),
        appliedDetail: 'StructuredCloneMap.js: Đã bật Fast Plain-JSON Clone (6.5× nhanh hơn structuredClone trên Worldbook lớn)',
        needDetail: 'StructuredCloneMap.js: Đang dùng structuredClone() lặp 1.900+ lần khi mở thẻ/quét Worldbook',
    },
    {
        file: 'public/scripts/st-context.js',
        isApplied: (s) => isCoreHookApplied('patch_frontend_render_perf', 'public/scripts/st-context.js', s),
        canApply: (s) => s.includes('export function getContext()'),
        appliedDetail: 'st-context.js: Đã bật Zero-Alloc getContext() Singleton',
        needDetail: 'st-context.js: Đang cấp phát lại toàn bộ 150+ thuộc tính object & .bind() mỗi lần gọi getContext()',
    },
    {
        file: 'public/scripts/dom-handlers.js',
        isApplied: (s) => isCoreHookApplied('patch_frontend_render_perf', 'public/scripts/dom-handlers.js', s),
        canApply: (s) => s.includes("document.addEventListener('wheel'") && s.includes('{ passive: false }'),
        appliedDetail: 'dom-handlers.js: Đã chuyển wheel listener sang gắn lười theo focus ô số (v11.7.2)',
        needDetail: 'dom-handlers.js: Listener wheel { passive: false } toàn cục đang chặn GPU compositor scroll',
    },
    {
        file: 'public/scripts/utils.js',
        isApplied: (s) => isCoreHookApplied('patch_frontend_render_perf', 'public/scripts/utils.js', s),
        canApply: (s) => {
            const lpIdx = s.indexOf('export function addLongPressEvent');
            if (lpIdx === -1) return false;
            const lpEnd = s.indexOf('\n}', lpIdx);
            const lpBlock = s.slice(lpIdx, lpEnd === -1 ? s.length : lpEnd + 2);
            return lpBlock.includes('{ passive: false }') || lpBlock.includes("addEventListener('touchmove', cancelTimer);");
        },
        appliedDetail: 'utils.js: Đã chuyển addLongPressEvent sang passive touch listener (v11.7.2)',
        needDetail: 'utils.js: addLongPressEvent đang gắn touchstart { passive: false } toàn cục chặn cuộn mượt',
    },
    {
        file: 'public/scripts/extensions/regex/engine.js',
        isApplied: (s) => isCoreHookApplied('patch_frontend_render_perf', 'public/scripts/extensions/regex/engine.js', s),
        canApply: (s) => s.includes('export function getRegexedString('),
        appliedDetail: 'regex/engine.js: Đã bật fast-path C++, literal prefilter & tắt spam console.debug (v11.9.0)',
        needDetail: 'regex/engine.js: Cần nâng cấp fast-path / tắt log console.debug dày đặc khi bỏ qua regex theo depth',
    },
    {
        file: 'public/scripts/RossAscends-mods.js',
        isApplied: (s) => isCoreHookApplied('patch_frontend_render_perf', 'public/scripts/RossAscends-mods.js', s),
        canApply: (s) => s.includes("getElementsByTagName('math')")
            || s.includes('const chatBlockResizeObserver = new ResizeObserver')
            || s.includes("sendTextArea.style.height = 'auto';"),
        appliedDetail: 'RossAscends-mods.js: Đã hoãn quét <math> khi streaming, đọc borderBoxSize & chặn lặp height=auto trên #send_textarea (v14.0.0)',
        needDetail: 'RossAscends-mods.js: Cần nâng cấp v14.0.0 (hoãn quét <math> khi streaming, ResizeObserver borderBoxSize & chặn lặp #send_textarea height=auto)',
    },
];

const SERVER_MISC_SPECS = [
    {
        file: 'src/server-main.js',
        isApplied: (s) => isCoreHookApplied('patch_server_misc', 'src/server-main.js', s),
        canApply: (s) => s.includes('app.use(compression());') || (s.includes('isLoopback') && s.includes('compression({')),
        appliedDetail: 'server-main.js: Đã tắt gzip localhost + zstd LAN + raw pass-through /save + static cache + khởi động song song (v6.0.0)',
        needDetail: (s) => s.includes('_stZstdRemoteMiddleware')
            ? 'server-main.js: Nâng cấp v6.0.0 (khởi động song song getVersion + checkForNewContent + diskCache + settings/stats)'
            : 'server-main.js: Đang nén gzip mặc định cả localhost → cần tắt gzip loopback, bật zstd LAN & static cache',
    },
    {
        file: 'src/middleware/webpack-serve.js',
        isApplied: (s) => isCoreHookApplied('patch_server_misc', 'src/middleware/webpack-serve.js', s),
        canApply: (s) => (s.includes('pruneCache = false') && s.includes('if (!forceDist && outputPath && outputFile)')) || (s.includes('devMiddleware.runWebpackCompiler') && s.includes('const compiler = webpack(publicLibConfig);')) || s.includes('using cached bundle'),
        appliedDetail: 'middleware/webpack-serve.js: Đã bật cache lib.js lúc khởi động + cache cấu hình route (v5.2.0)',
        needDetail: 'middleware/webpack-serve.js: Nâng cấp cache bundle Webpack & loại gọi lại getPublicLibConfig() mỗi HTTP request',
    },
    {
        file: 'src/users.js',
        isApplied: (s) => isCoreHookApplied('patch_server_misc', 'src/users.js', s),
        canApply: (s) => s.includes("router.use('/user/images/*', createRouteHandler(req => req.user.directories.userImages"),
        appliedDetail: 'src/users.js: Đã bật HTTP cache 7 ngày /user/images/* + bỏ stat đồng bộ thừa khi phục vụ file tĩnh',
        needDetail: 'src/users.js: Nâng cấp HTTP cache 7 ngày + bỏ fs.existsSync đồng bộ dư thừa trên mỗi request ảnh',
    },
    {
        file: 'src/util.js',
        isApplied: (s) => isCoreHookApplied('patch_server_misc', 'src/util.js', s),
        canApply: (s) => s.includes('export class MemoryLimitedMap') && s.includes('export function removeOldBackups'),
        appliedDetail: 'src/util.js: Đã bật MemoryLimitedMap O(1) + dọn backup nhanh (ST 1.20 / Schwartzian) + đọc .git trực tiếp 0-spawn + readFirstLine đóng handle an toàn',
        needDetail: 'src/util.js: Cần nâng cấp đọc .git thuần FS (/version), dọn backup nhanh & readFirstLine đóng handle an toàn',
    },
    {
        file: 'src/endpoints/stats.js',
        isApplied: (s) => isCoreHookApplied('patch_server_misc', 'src/endpoints/stats.js', s),
        canApply: (s) => s.includes('async function collectAndCreateStats('),
        appliedDetail: 'src/endpoints/stats.js: Đã bật streaming JSONL & worker pool thống kê (không đọc cả file 522 MB)',
        needDetail: 'src/endpoints/stats.js: Cần nâng cấp streaming JSONL cho stats.js (tránh sập/đơ trên file save >500 MB)',
    },
    {
        file: 'src/endpoints/extensions.js',
        isApplied: (s) => isCoreHookApplied('patch_server_misc', 'src/endpoints/extensions.js', s),
        canApply: (s) => needsSafeExtDeletePatch(s),
        appliedDetail: 'src/endpoints/extensions.js: Đã vá xóa an toàn khóa Windows (.git)',
        needDetail: 'src/endpoints/extensions.js: Cần vá lỗi xóa Extension (.git read-only / HTTP 500 trên Windows)',
    },
    {
        file: 'src/endpoints/assets.js',
        isApplied: (s) => isCoreHookApplied('patch_server_misc', 'src/endpoints/assets.js', s),
        canApply: (s) => s.includes("router.post('/character'"),
        appliedDetail: 'src/endpoints/assets.js: Đã bật cache mtimeMs & async readdir cho danh sách assets nhân vật',
        needDetail: 'src/endpoints/assets.js: Cần nâng cấp cache mtimeMs & async readdir cho /character',
    },
    {
        file: 'src/endpoints/sprites.js',
        isApplied: (s) => isCoreHookApplied('patch_server_misc', 'src/endpoints/sprites.js', s),
        canApply: (s) => s.includes("router.get('/get'"),
        appliedDetail: 'src/endpoints/sprites.js: Đã bật cache mtimeMs & async stat cho sprites',
        needDetail: 'src/endpoints/sprites.js: Cần nâng cấp cache mtimeMs & async stat cho /sprites/get',
    },
];

export const CORE_PATCH_UNITS = [
    {
        id: 'patch_png_simd',
        statusKey: 'pngStatus',
        evaluate(ctx) {
            const encodeSrc = ctx.read('src/png/encode.js');
            const parserSrc = ctx.read('src/character-card-parser.js');
            if (!encodeSrc || !parserSrc) return { status: 'incompatible' };
            if (
                isCoreHookApplied('patch_png_simd', 'src/png/encode.js', encodeSrc)
                && isCoreHookApplied('patch_png_simd', 'src/character-card-parser.js', parserSrc)
                && arePatchSidecarsUpToDate('patch_png_simd', ctx.read, ctx.sidecarUpToDate)
            ) {
                return { status: 'already_applied' };
            }
            if (encodeSrc.includes('export default function encode') && parserSrc.includes('export const read') && parserSrc.includes('export const write')) {
                return { status: 'needs_patch' };
            }
            return { status: 'incompatible' };
        },
    },
    {
        id: 'patch_worldinfo_perf',
        statusKey: 'wiStatus',
        evaluate(ctx) {
            const wiClient = ctx.read('public/scripts/world-info.js');
            const wiServer = ctx.read('src/endpoints/worldinfo.js');
            if (!wiClient || !wiServer) return { status: 'incompatible', extra: { wiNeedsCollisionFix: false } };
            const hasMap = wiClient.includes('worldEntryKeyOptionsMap') && wiClient.includes('worldEntryKeyCollator');
            const hasOldClientList = wiClient.includes('/api/worldinfo/list');
            if (
                isCoreHookApplied('patch_worldinfo_perf', 'public/scripts/world-info.js', wiClient)
                && isCoreHookApplied('patch_worldinfo_perf', 'src/endpoints/worldinfo.js', wiServer)
                && arePatchSidecarsUpToDate('patch_worldinfo_perf', ctx.read, ctx.sidecarUpToDate)
            ) {
                return { status: 'already_applied', extra: { wiNeedsCollisionFix: false } };
            }
            if (
                (wiClient.includes('const worldEntryKeyOptionsCache = []') || hasMap)
                && wiClient.includes('export async function updateWorldInfoList()')
                && wiServer.includes('export const router = express.Router()')
            ) {
                return { status: 'needs_patch', extra: { wiNeedsCollisionFix: hasOldClientList } };
            }
            return { status: 'incompatible', extra: { wiNeedsCollisionFix: false } };
        },
    },
    {
        id: 'patch_quickreply_list',
        statusKey: 'qrStatus',
        evaluate(ctx) {
            const qrClient = ctx.read('public/scripts/extensions/quick-reply/index.js');
            if (!qrClient) return { status: 'incompatible' };
            if (isCoreHookApplied('patch_quickreply_list', 'public/scripts/extensions/quick-reply/index.js', qrClient)) {
                return { status: 'already_applied' };
            }
            if (
                qrClient.includes('const loadSets = async () =>')
                && (qrClient.includes('/api/settings/get') || qrClient.includes('/api/quick-replies/list') || qrClient.includes('/api/quick-replies/st-list'))
            ) {
                return { status: 'needs_patch' };
            }
            return { status: 'incompatible' };
        },
    },
    {
        id: 'patch_characters_cache',
        statusKey: 'charsStatus',
        evaluate(ctx) {
            const charsSrc = ctx.read('src/endpoints/characters.js');
            if (!charsSrc) return { status: 'incompatible' };
            if (isCoreHookApplied('patch_characters_cache', 'src/endpoints/characters.js', charsSrc)) return { status: 'already_applied' };
            if (
                charsSrc.includes('const memoryCache = new MemoryLimitedMap(memoryCacheCapacity)')
                && charsSrc.includes('async function readCharacterData')
                && charsSrc.includes('const processCharacter = async')
            ) {
                return { status: 'needs_patch' };
            }
            return { status: 'incompatible' };
        },
    },
    {
        id: 'patch_png_workers',
        statusKey: 'pngWorkersStatus',
        evaluate(ctx) {
            const charsSrc = ctx.read('src/endpoints/characters.js');
            if (!charsSrc) return { status: 'incompatible' };
            if (
                arePatchSidecarsUpToDate('patch_png_workers', ctx.read, ctx.sidecarUpToDate)
                && isCoreHookApplied('patch_png_workers', 'src/endpoints/characters.js', charsSrc)
            ) {
                return { status: 'already_applied' };
            }
            if (charsSrc.includes("router.post('/all'") && charsSrc.includes("const pngFiles = files.filter(file => file.endsWith('.png'));")) {
                return { status: 'needs_patch' };
            }
            return { status: 'incompatible' };
        },
    },
    {
        id: 'patch_chats_buffer',
        statusKey: 'chatsStatus',
        evaluate(ctx) {
            const chatsSrc = ctx.read('src/endpoints/chats.js');
            const chatsClientSrc = ctx.read('public/script.js');
            if (!chatsSrc) return { status: 'incompatible' };
            const patchedSrv = isCoreHookApplied('patch_chats_buffer', 'src/endpoints/chats.js', chatsSrc);
            const patchedCli = !chatsClientSrc || isCoreHookApplied('patch_chats_buffer', 'public/script.js', chatsClientSrc);
            const sidecarsOk = arePatchSidecarsUpToDate('patch_chats_buffer', ctx.read, ctx.sidecarUpToDate);
            if (patchedSrv && patchedCli && sidecarsOk) return { status: 'already_applied' };
            if (patchedSrv && patchedCli) return { status: 'needs_patch' };
            if (
                chatsSrc.includes('export async function getChatInfo')
                && (chatsSrc.includes('buf.indexOf(0x0A, pos)') || chatsSrc.includes('readline.createInterface'))
                && (chatsSrc.includes('chatData.chat_items = isGroup ? itemCounter : (itemCounter - 1);')
                    || chatsSrc.includes("const hasMatcher = (typeof matcher === 'function');"))
            ) {
                return { status: 'needs_patch' };
            }
            return { status: 'incompatible' };
        },
    },
    {
        id: 'patch_tokenizer_cache',
        statusKey: 'tokStatus',
        evaluate(ctx) {
            const tokSrc = ctx.read('src/endpoints/tokenizers.js');
            if (!tokSrc) return { status: 'incompatible' };
            if (isCoreHookApplied('patch_tokenizer_cache', 'src/endpoints/tokenizers.js', tokSrc)) return { status: 'already_applied' };
            if (tokSrc.includes("router.post('/openai/count'") && tokSrc.includes('const model = getTokenizerModel(queryModel);')) {
                return { status: 'needs_patch' };
            }
            return { status: 'incompatible' };
        },
    },
    {
        id: 'patch_ram_caches',
        statusKey: 'ramCacheStatus',
        detailsKey: 'ramCacheDetails',
        evaluate(ctx) {
            const r = evalMultiFileUnit(RAM_CACHE_SPECS, ctx);
            return { status: r.need > 0 ? 'needs_patch' : (r.applied > 0 ? 'already_applied' : 'incompatible'), details: r.details };
        },
    },
    {
        id: 'patch_openai_presets_lazy',
        statusKey: 'lazyOaiStatus',
        detailsKey: 'lazyOaiDetails',
        evaluate(ctx) {
            const presetsEp = ctx.read('src/endpoints/presets.js');
            const settingsEp = ctx.read('src/endpoints/settings.js');
            const scriptClient = ctx.read('public/script.js');
            const oaiClient = ctx.read('public/scripts/openai.js');
            if (!presetsEp || !settingsEp || !scriptClient || !oaiClient) return { status: 'incompatible', details: [] };
            if (
                isCoreHookApplied('patch_openai_presets_lazy', 'src/endpoints/presets.js', presetsEp)
                && isCoreHookApplied('patch_openai_presets_lazy', 'src/endpoints/settings.js', settingsEp)
                && isCoreHookApplied('patch_openai_presets_lazy', 'public/script.js', scriptClient)
                && isCoreHookApplied('patch_openai_presets_lazy', 'public/scripts/openai.js', oaiClient)
            ) {
                return { status: 'already_applied', details: ['Đã bật Lazy-Load OpenAI Presets + RAM Cache Node.js (chỉ tải 1 preset đang dùng khi mở ST, đổi preset <1ms từ RAM)'] };
            }
            if (
                presetsEp.includes('export const router = express.Router()')
                && settingsEp.includes('request.user.directories.openAI_Settings')
                && scriptClient.includes('export async function getSettings(')
                && oaiClient.includes('function loadOpenAISettings(data, settings)')
            ) {
                return { status: 'needs_patch', details: ['Cần bật/nâng cấp Lazy-Load OpenAI Presets + RAM Cache Node.js trên /api/presets/st-get-openai'] };
            }
            return { status: 'incompatible', details: [] };
        },
    },
    {
        id: 'patch_macros2_perf',
        statusKey: 'macros2Status',
        detailsKey: 'macros2Details',
        evaluate(ctx) {
            if (!ctx.read('public/scripts/macros/engine/MacroEngine.js') && !ctx.read('public/scripts/macros/engine/MacroParser.js') && !ctx.read('public/scripts/macros/engine/MacroLexer.js')) {
                return { status: 'not_applicable', details: [] };
            }
            const r = evalMultiFileUnit(MACROS2_SPECS, ctx);
            return { status: r.need > 0 ? 'needs_patch' : (r.applied > 0 ? 'already_applied' : 'incompatible'), details: r.details };
        },
    },
    {
        id: 'patch_frontend_render_perf',
        statusKey: 'frontendRenderStatus',
        detailsKey: 'frontendRenderDetails',
        evaluate(ctx) {
            const r = evalMultiFileUnit(FE_RENDER_SPECS, ctx);
            const sidecarsReady = arePatchSidecarsUpToDate('patch_frontend_render_perf', ctx.read, ctx.sidecarUpToDate);
            if (r.need === 0 && r.applied > 0 && !sidecarsReady) {
                return {
                    status: 'needs_patch',
                    details: [...r.details, 'Cần đồng bộ phiên bản sidecar Full-UI Render mới (st-v12-regex-virtualizer / heavy-code-shield)'],
                };
            }
            return { status: r.need > 0 ? 'needs_patch' : (r.applied > 0 ? 'already_applied' : 'incompatible'), details: r.details };
        },
    },
    {
        id: 'patch_server_misc',
        statusKey: 'miscStatus',
        detailsKey: 'miscDetails',
        evaluate(ctx) {
            const r = evalMultiFileUnit(SERVER_MISC_SPECS, ctx);
            return { status: r.need > 0 ? 'needs_patch' : (r.applied > 0 ? 'already_applied' : 'incompatible'), details: r.details };
        },
    },
    {
        id: 'patch_ext_fetch_hooks',
        statusKey: 'extHookStatus',
        detailsKey: 'extHookDetails',
        evaluate(ctx) {
            const prefillSrc = ctx.read('public/scripts/extensions/third-party/PrefillCompatFix/index.js');
            const rrlSrc = ctx.read('public/scripts/extensions/third-party/RecentRequestLog/index.js');
            const chatu8Src = ctx.read('public/scripts/extensions/third-party/st-chatu8/index.js');
            const dnaSrc = ctx.read('public/scripts/extensions/third-party/st-chatu8-dna/dna.js');
            const sbCombined = `${ctx.read('public/scripts/extensions/third-party/ST-SpeedBoost/runtime-guards.js') || ''}\n${ctx.read('public/scripts/extensions/third-party/ST-SpeedBoost/diagnostics-telemetry.js') || ''}\n${ctx.read('public/scripts/extensions/third-party/ST-SpeedBoost/index.js') || ''}`;
            let need = 0;
            let applied = 0;
            const details = [];
            if (prefillSrc && prefillSrc.includes('const _fastUrl = getFetchRequestUrl(input)')) {
                need++;
                details.push('PrefillCompatFix: Còn bản vá ghi thẳng trên repo Git cũ — sẽ hoàn nguyên sạch');
            }
            if (rrlSrc && rrlSrc.includes('!simulateCapture && /^\\/api\\/(settings|worldinfo')) {
                need++;
                details.push('RecentRequestLog: Còn bản vá ghi thẳng trên repo Git cũ — sẽ hoàn nguyên sạch');
            }
            if (chatu8Src && chatu8Src.includes('_stChatu8LogFixV62')) {
                need++;
                details.push('st-chatu8: Còn bản vá ghi thẳng vào index.js gây chặn Git Update — sẽ hoàn nguyên sạch sang runtime guard');
            }
            if (dnaSrc && dnaSrc.includes('_stDnaObsFixV7')) {
                need++;
                details.push('st-chatu8-dna: Còn bản vá ghi thẳng vào dna.js gây chặn Git Update — sẽ hoàn nguyên sạch sang runtime guard');
            }
            const hasChatu8LogShield = sbCombined.includes('installConsoleLogShield') || sbCombined.includes('_stChatu8LogFixV905');
            if (hasChatu8LogShield && sbCombined.includes('_stDnaObsFixV905')) {
                if (sbCombined.includes('_stMvuStopGuardV906')) {
                    applied++;
                    details.push('ST-SpeedBoost: Đang bật runtime guard cho st-chatu8, st-chatu8-dna & MVU Stop Guard (0 sửa file Git thứ 3)');
                } else {
                    need++;
                    details.push('ST-SpeedBoost: Sẽ nâng cấp thêm _stMvuStopGuardV906 giữ nút Dừng khi MVU chạy nền');
                }
            }
            return { status: need > 0 ? 'needs_patch' : (applied > 0 ? 'already_applied' : 'not_applicable'), details };
        },
    },
    {
        id: 'patch_sqlite_index',
        statusKey: 'sqliteStatus',
        detailsKey: 'sqliteDetails',
        evaluate(ctx) {
            const chatsSrc = ctx.read('src/endpoints/chats.js');
            const wiServer = ctx.read('src/endpoints/worldinfo.js');
            const tokSrc = ctx.read('src/endpoints/tokenizers.js');
            const charsSrc = ctx.read('src/endpoints/characters.js');
            const settingsEp = ctx.read('src/endpoints/settings.js');
            if (
                arePatchSidecarsUpToDate('patch_sqlite_index', ctx.read, ctx.sidecarUpToDate)
                && isCoreHookApplied('patch_sqlite_index', 'src/endpoints/chats.js', chatsSrc)
                && isCoreHookApplied('patch_sqlite_index', 'src/endpoints/worldinfo.js', wiServer)
                && isCoreHookApplied('patch_sqlite_index', 'src/endpoints/tokenizers.js', tokSrc)
                && isCoreHookApplied('patch_sqlite_index', 'src/endpoints/characters.js', charsSrc)
                && (!settingsEp || isCoreHookApplied('patch_sqlite_index', 'src/endpoints/settings.js', settingsEp))
            ) {
                return {
                    status: 'already_applied',
                    details: [
                        'src/st-sqlite-store.js v4.3.0 (Schema v5: Node ≥ 22.13 / Bun, WAL→DELETE & tránh /sdcard FUSE)',
                        'Đủ 4 giai đoạn: chat_meta, worldinfo_meta, token_cache chuẩn theo model, char_shallow, preset_meta + Kho Backup nén zstd + Lá chắn Save độc lập + FTS5 có fallback chuỗi con',
                    ],
                };
            }
            if (chatsSrc && wiServer && tokSrc && charsSrc) {
                return {
                    status: 'needs_patch',
                    details: [
                        'Tạo/nâng cấp src/st-sqlite-store.js v4.3.0 (Schema v5: thêm Kho Backup nén zstd + preset_meta + vá kín cache Group Chat)',
                        'Bền vững Chat / Worldbook / Thẻ / Preset / Token chuẩn theo model + Vault Backup nén zstd + Lá chắn Save độc lập + Contentless FTS5',
                    ],
                };
            }
            return { status: 'incompatible', details: [] };
        },
    },
    makeWaveUnit({
        id: 'patch_v8_wave1_pipeline',
        statusKey: 'wave1Status',
        detailsKey: 'wave1Details',
        checks: [
            ['public/scripts/world-info.js'],
            ['src/endpoints/tokenizers.js'],
            ['public/scripts/tokenizers.js'],
            ['public/script.js'],
            ['public/scripts/util/stream-fadein.js', (s) => !s || !s.includes("closest('pre, code')") || isCoreHookApplied('patch_v8_wave1_pipeline', 'public/scripts/util/stream-fadein.js', s), () => true],
        ],
        appliedDetails: [
            'S1: st-v8-wi-engine.js (Multi-world LRU Aho-Corasick + Scan Memo + O(1) Score)',
            'S2: st-v8-token-engine.js + st-v8-token-client.js (Batch /st-v8-batch-count + Cross-Chat LRU + Pre-Warm)',
            'A2: st-v8-stream-renderer.js (O(T) Incremental Block + rAF Coalesced AI Streaming)',
        ],
        needDetail: 'Cài/cập nhật 4 module Sidecar Đợt 1 (S1 World Info + S2 Token Batch/Prewarm + A2 Streaming O(T))',
    }),
    makeWaveUnit({
        id: 'patch_v8_wave2_storage',
        statusKey: 'wave2Status',
        detailsKey: 'wave2Details',
        checks: [
            ['src/endpoints/chats.js'],
            ['src/endpoints/settings.js'],
            ['public/script.js'],
        ],
        appliedDetails: [
            'S3: st-v8-storage-engine.js + st-v8-chat-io.js (Delta Append / Replace-Tail / Noop + Verified Atomic Write)',
            'S4: st-v8-settings-engine.js + st-v8-settings-client.js (Sliced <=4ms Settings Delta-Patch /st-v8-patch)',
        ],
        needDetail: 'Cài/cập nhật 4 module Sidecar Đợt 2 (S3 Chat Delta-Save + S4 Settings Delta-Patch <=4ms)',
    }),
    makeWaveUnit({
        id: 'patch_v8_wave3_boot_ui',
        statusKey: 'wave3Status',
        detailsKey: 'wave3Details',
        checks: [
            ['src/endpoints/extensions.js'],
            ['src/server-main.js'],
            ['public/scripts/extensions.js'],
            ['public/scripts/filters.js'],
            ['public/scripts/world-info.js'],
            ['public/script.js'],
            ['public/index.html', (s) => !s || !s.includes('</head>') || isCoreHookApplied('patch_v8_wave3_boot_ui', 'public/index.html', s), () => true],
        ],
        appliedDetails: [
            'S5: st-v8-boot-engine.js + boot song song & gom manifest (/api/extensions/st-v8-manifests)',
            'A4: st-v9-wi-client.js (Tìm kiếm WI & Kho Thẻ O(N) bỏ dấu tiếng Việt, gom Fragment 228+ sách, cache backfill)',
            'A6: st-v8-media-lru.js (Ảnh Base64 chat → Blob URL LRU + async decode + dọn khi chuyển chat)',
            'B6: st-v8-http-engine.js (RAM ETag/304 + 0-gzip loopback + Pre-compress LAN + HTTP 103 Early Hints)',
        ],
        needDetail: 'Cài/cập nhật module Sidecar Đợt 3 (S5 Boot + A4 World Info UI + A6 Media Blob LRU + B6 HTTP Cache + V10 Plugin Client)',
    }),
    makeWaveUnit({
        id: 'patch_v8_wave4_final',
        statusKey: 'wave4Status',
        detailsKey: 'wave4Details',
        checks: [
            ['public/scripts/extensions.js'],
            ['public/scripts/events.js'],
            ['public/scripts/world-info.js'],
            ['src/endpoints/chats.js'],
            ['public/script.js'],
        ],
        appliedDetails: [
            'A1: st-v8-ext-loader.js (Nạp song song extension theo DAG tầng loading_order)',
            'A3: st-v8-sw.js + /api/st-v8/asset-manifest (Cache Service Worker đổi theo mtimeHash)',
            'A4+A5+A6+B3+S5: Cách ly 11k DOM ẩn + Event Lanes + Intern 78% variables + Hover Prewarm + WI Virtual 25/trang',
        ],
        needDetail: 'Cài/cập nhật 6 module Sidecar Đợt 4 cuối (A1 + A3 SW + A4 DOM Quarantine + A5 Event Lanes + A6 Vars Intern + B3 Prewarm + S5 25/trang)',
    }),
    makeWaveUnit({
        id: 'patch_v9_wave1_foundation',
        statusKey: 'wave91Status',
        detailsKey: 'wave91Details',
        checks: [
            ['public/scripts/st-v9-closed-dom.js', (s) => Boolean(s && !s.includes('getClientRects') && !s.includes('getBoundingClientRect') && !s.includes('getComputedStyle')), () => true],
            ['src/endpoints/chats.js'],
            ['src/server-main.js'],
            ['public/script.js'],
            ['public/scripts/extensions/third-party/ST-SpeedBoost/diagnostics-telemetry.js', (_s, ctx) => {
                const sb = `${ctx.read('public/scripts/extensions/third-party/ST-SpeedBoost/runtime-guards.js') || ''}\n${ctx.read('public/scripts/extensions/third-party/ST-SpeedBoost/diagnostics-telemetry.js') || ''}\n${ctx.read('public/scripts/extensions/third-party/ST-SpeedBoost/index.js') || ''}`;
                return sb.includes('st-v9-perf-hud');
            }, () => true],
        ],
        appliedDetails: [
            'P0.1: st-v9-closed-dom.js O(1) 0-layout (triệt tiêu 680 ms getClientRects)',
            'S1-v9: st-v9-var-firewall.js (Chặn TMN ghi chéo biến ngoại lai + cách ly _v9_tmn_quarantine)',
            'S2-v9: st-v9-cdn-cache.js + st-v9-fetch-shield.js + ComfyUI Circuit Breaker',
            'A2-v9 + B1-v9: st-v9-switch-guard.js (AbortController) + ST-SpeedBoost Native Perf HUD',
        ],
        needDetail: 'Cài/cập nhật Đợt 9.1 (P0.1 Zero-Layout Quarantine + S1-v9 Tường lửa TMN + S2-v9 Cache CDN/HF + A2-v9 Switch Guard + B1-v9 Perf HUD)',
    }),
    makeWaveUnit({
        id: 'patch_v9_wave2_boot_dom',
        statusKey: 'wave92Status',
        detailsKey: 'wave92Details',
        checks: [
            ['src/endpoints/worldinfo.js'],
            ['public/scripts/world-info.js'],
            ['public/script.js'],
        ],
        appliedDetails: [
            'S3-v9: st-v9-iframe-scheduler.js (Dàn đều TH-script--* hậu paint + Cache Vibrant avatar)',
            'S4-v9: st-v9-wi-pager.js + st-v9-wi-client.js (Phân trang Worldbook từ Server + Lazy 13k keys)',
            'A3-v9 + B2-v9: st-v9-closed-dom.js (Ngủ đông #ch-settings-modal + <select> >100 opt) + selectionchange guard',
        ],
        needDetail: 'Cài/cập nhật Đợt 9.2 (S3-v9 Iframe & Vibrant + S4-v9 Worldbook Pager & Lazy Keys + A3-v9 Lazy DOM + B2-v9 Selection Guard)',
    }),
    makeWaveUnit({
        id: 'patch_v9_wave3_final',
        statusKey: 'wave93Status',
        detailsKey: 'wave93Details',
        checks: [
            ['server.js'],
            ['src/endpoints/chats.js'],
            ['src/endpoints/presets.js'],
            ['public/script.js'],
            ['public/scripts/openai.js'],
        ],
        appliedDetails: [
            'A1-v9: st-v8-settings-client/engine.js (So sánh chuỗi === gốc C++ & ghép mảnh JSON <2ms + shadow blobs)',
            'A4-v9 + A6-v9: st-v9-charlist-virtual.js (Ảo hóa danh sách thẻ >24 + tìm kiếm nhanh 1-debounce _stFastCharSearchV1149) + st-v9-prompt-memo.js',
            'A5-v9 + B3-v9 + B4-v9: Async Prewarm + LAN Zstd + V8 Compile Cache + IndexedDB Preset Mirror',
        ],
        needDetail: 'Cài Đợt 9.3 Final (A1-v9 Settings Incremental + A4-v9 Ảo hóa Thẻ + A5-v9 Async Prewarm/LAN Zstd + A6-v9 Prompt Memo + B3-v9 Compile Cache + B4-v9 Preset Mirror)',
    }),
    {
        id: 'patch_v10_server_plugin',
        statusKey: 'v10PluginStatus',
        detailsKey: 'v10PluginDetails',
        evaluate(ctx) {
            const cfgYamlSrc = ctx.read('config.yaml') || '';
            const flagOn = /^\s*enableServerPlugins:\s*true\b/m.test(cfgYamlSrc);
            if (arePatchSidecarsUpToDate('patch_v10_server_plugin', ctx.read, ctx.sidecarUpToDate) && flagOn) {
                return { status: 'already_applied', details: ['Plugin ST-LagFix v10 (/api/plugins/st-lagfix-server) + Cầu nối đo FPS/Boot Thực Tế'] };
            }
            if (ctx.read('server.js') && ctx.read('src/server-main.js')) {
                return { status: 'needs_patch', details: ['Cài Plugin Server v10.0.0 (0 sửa file lõi ST cho route mở rộng, bật enableServerPlugins & cầu nối đo Trước/Sau)'] };
            }
            return { status: 'incompatible', details: [] };
        },
    },
    {
        id: 'patch_v14_lazy_routers',
        statusKey: 'v14LazyRoutersStatus',
        detailsKey: 'v14LazyRoutersDetails',
        evaluate(ctx) {
            const startupSrc = ctx.read('src/server-startup.js');
            if (!startupSrc) return { status: 'incompatible', details: [] };
            if (isCoreHookApplied('patch_v14_lazy_routers', 'src/server-startup.js', startupSrc)) {
                return {
                    status: 'already_applied',
                    details: ['src/server-startup.js: Đã bật nạp lười (lazy mount) các router lạnh giảm RAM nền & tăng tốc khởi động (v14.0.0)'],
                };
            }
            if (startupSrc.includes('export function setupPrivateEndpoints(')) {
                return {
                    status: 'needs_patch',
                    details: ['src/server-startup.js: Chưa bọc lazy mount cho các router lạnh (vectors, tokenizers, translate, TTS, ...)'],
                };
            }
            return { status: 'incompatible', details: [] };
        },
    },
];

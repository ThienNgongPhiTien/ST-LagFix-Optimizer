// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
import { createServerRamPanelController } from './server-ram-panel.js';
import { analyzeLagDiagnosis, renderLagDoctorHtml } from './lag-doctor.js';
import { runFullBrowserDiagnosis, renderBrowserDoctorHtml } from './browser-doctor.js';
import {
    applyLazyChatMedia,
    isIosThinActive,
    rewriteBackgroundElementProxy,
    shouldEnableDisplayImageProxy,
} from './chat-viewport.js';
import { mountInStLanQrWidget } from './qr-lan-widget.js';
import { isLoopbackHostname, normalizeIosThinClientMode } from './ios-thin-client.js';
import { mountLocalExtFilterPanel } from './local-ext-filter.js';

/**
 * Copies diagnostic text to clipboard with an iOS HTTP-LAN compatible fallback when Clipboard API is unavailable.
 * @param {string} text
 * @param {{ nav?: any, doc?: Document | null }} [env]
 * @returns {Promise<boolean>}
 */
export async function copyDiagText(text, env = {}) {
    const nav = env.nav !== undefined ? env.nav : (typeof navigator !== 'undefined' ? navigator : null);
    const doc = env.doc !== undefined ? env.doc : (typeof document !== 'undefined' ? document : null);
    try {
        if (nav?.clipboard?.writeText) {
            await nav.clipboard.writeText(text);
            return true;
        }
    } catch {}
    if (!doc || typeof doc.createElement !== 'function' || !doc.body) return false;
    const ta = /** @type {HTMLTextAreaElement} */ (doc.createElement('textarea'));
    ta.value = text;
    ta.contentEditable = 'true';
    ta.readOnly = false;
    ta.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;opacity:0.01;font-size:16px;';
    doc.body.appendChild(ta);
    try {
        if (typeof ta.focus === 'function') ta.focus();
        if (typeof ta.select === 'function') ta.select();
        if (typeof ta.setSelectionRange === 'function') ta.setSelectionRange(0, text.length);
        return typeof doc.execCommand === 'function' ? Boolean(doc.execCommand('copy')) : false;
    } catch {
        return false;
    } finally {
        try { ta.remove(); } catch {}
    }
}

/** @param {string} text */
function downloadDiagLog(text) {
    const now = new Date();
    const pad = (/** @type {number} */ n) => String(n).padStart(2, '0');
    const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ST-FullDiagnosis-${stamp}.log`;
    document.body.appendChild(a);
    try {
        a.click();
    } finally {
        a.remove();
        setTimeout(() => { try { URL.revokeObjectURL(url); } catch {} }, 1000);
    }
}

export const HIDE_FLOATING_WIDGETS_STORAGE_KEY = 'st_sb_hide_floating_widgets_v1';

/**
 * @returns {Storage | null}
 */
function getSafeLocalStorage() {
    try {
        return typeof globalThis.localStorage !== 'undefined' ? globalThis.localStorage : null;
    } catch {
        return null;
    }
}

/**
 * @param {Record<string, any> | null | undefined} prefs
 * @param {Pick<Storage, 'getItem'> | null | undefined} [storage]
 * @returns {boolean}
 */
export function readHideFloatingWidgetsPref(prefs, storage = getSafeLocalStorage()) {
    try {
        const raw = storage?.getItem?.(HIDE_FLOATING_WIDGETS_STORAGE_KEY);
        if (raw === '1' || raw === 'true') return true;
        if (raw === '0' || raw === 'false') return false;
    } catch {}
    return Boolean(prefs?.hideFloatingWidgets === true);
}

/**
 * @param {boolean} enabled
 * @param {Record<string, any> | null | undefined} [prefs]
 * @param {Document | null | undefined} [doc]
 * @param {Pick<Storage, 'setItem'> | null | undefined} [storage]
 * @returns {boolean}
 */
export function applyHideFloatingWidgetsPref(
    enabled,
    prefs = null,
    doc = (typeof document !== 'undefined' ? document : null),
    storage = getSafeLocalStorage(),
) {
    const next = Boolean(enabled);
    if (prefs && typeof prefs === 'object') {
        prefs.hideFloatingWidgets = next;
    }
    try {
        storage?.setItem?.(HIDE_FLOATING_WIDGETS_STORAGE_KEY, next ? '1' : '0');
    } catch {}
    try {
        doc?.documentElement?.classList?.toggle?.('st-hide-floating-widgets', next);
    } catch {}
    return next;
}

/**
 * @returns {'off' | 'standard' | 'ultra'}
 */
function getActiveThinTier() {
    if (globalThis.__ST_IOS_THIN_TIER__ === 'ultra') return 'ultra';
    if (globalThis.__ST_IOS_THIN_TIER__ === 'standard') return 'standard';
    return isIosThinActive() ? 'standard' : 'off';
}

/**
 * @returns {number | null}
 */
function getActiveThinWiCap() {
    const tier = getActiveThinTier();
    if (tier === 'ultra') return 800;
    if (tier === 'standard') return 1500;
    return null;
}

/**
 * Creates the native SillyTavern settings drawer UI controller for ST-SpeedBoost.
 * @param {Record<string, any>} [handle]
 * @returns {{ mountNativeDrawer: () => boolean, refreshDrawerAllUi: (msgText?: string) => void }}
 */
export function createDrawerUi(handle = {}) {
    const { prefs, stats: _stats, env, hostRam, forensics, actions } = handle;
    const { isMobileUa, hostRamCacheKey } = env;
    const { detectWiCacheHardware, getHostRamGB, setHostRamGB, getServerRam, setServerRam } = hostRam;
    const { getReport: getTabForensicsReport, clearReport: clearTabForensicsReport, formatLine: formatTabForensicsLine } = forensics;
    const {
        savePrefs,
        applyCssModes,
        syncPerfHud,
        syncV9CompatMode,
        syncRegexEditorObserver,
        syncLazyIframeObservers,
        syncOffscreenDehydration,
        syncStreamSteadyRead,
        installFreeCropHook,
        syncMobileWorldSelect2,
        setUltraLiteMode,
        updateStatsUi,
    } = actions;
    /** @type {((msgText?: string) => void) | null} */
    let refreshFn = null;

    const syncHideFloatingWidgetsFromStorage = () => {
        const enabled = readHideFloatingWidgetsPref(prefs);
        if (prefs && typeof prefs === 'object') prefs.hideFloatingWidgets = enabled;
        try {
            document?.documentElement?.classList?.toggle?.('st-hide-floating-widgets', enabled);
        } catch {}
        return enabled;
    };
    syncHideFloatingWidgetsFromStorage();

    const getEffectiveWiHw = () => {
        const baseHw = detectWiCacheHardware();
        const thinCap = getActiveThinWiCap();
        if (thinCap === null) return baseHw;
        return {
            ...baseHw,
            recommended: Math.min(baseHw.recommended, thinCap),
            maxSafe: Math.min(baseHw.maxSafe, thinCap),
        };
    };

    function mountNativeDrawer() {
        if (document.getElementById('st_speedboost_drawer')) return true;
        const container = document.getElementById('extensions_settings2') || document.getElementById('extensions_settings');
        if (!container) return false;

        const initThinMode = normalizeIosThinClientMode(prefs.iosThinClient);
        const initHideFloatingWidgets = syncHideFloatingWidgetsFromStorage();
        const wiCacheHw = getEffectiveWiHw();
        const wrap = document.createElement('div');
        wrap.id = 'st_speedboost_drawer';
        wrap.className = 'extension_container';
        wrap.innerHTML = `
          <div class="inline-drawer">
            <div class="inline-drawer-toggle inline-drawer-header">
              <b>⚡ ST-SpeedBoost (Tối Ưu Mượt &amp; LagLog)</b>
              <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
            </div>
            <div class="inline-drawer-content">
              <div class="st-speedboost-box">
                <div class="st-sb-ultralite ${prefs.ultraLiteMode ? 'is-active' : ''}" id="st_sb_ultralite_box">
                  <div class="st-sb-ultralite-head">
                    <b>🥔 Chế Độ Siêu Đơn Giản (Máy Cực Yếu: 4–8 GB RAM)</b>
                    <span class="st-sb-ul-pill ${prefs.ultraLiteMode ? 'is-on' : ''}" id="st_sb_ul_pill">${prefs.ultraLiteMode ? '🟢 ĐANG BẬT' : '⚪ ĐANG TẮT'}</span>
                  </div>
                  <span class="st-speedboost-hint" style="margin-top:0;">
                    Bỏ ảnh nền nặng (vẫn giữ màu rìa 2 bên chính văn), giới hạn <b>12 tin/chat</b> + <b>Render Depth = 1</b> + chỉ giữ <b>1 iframe mới nhất</b>, và tắt <code>EjsTemplate.compile_workers</code> chống treo 0% CPU (giữ nguyên 100% chat &amp; MVU; tắt đi sẽ khôi phục lại nguyên cài đặt cũ).
                  </span>
                  <div class="st-sb-ultralite-actions">
                    <button type="button" class="menu_button st-sb-ul-toggle" id="st_sb_ul_toggle">${prefs.ultraLiteMode ? '🔌 Tắt Chế Độ Siêu Đơn Giản' : '🥔 Bật Chế Độ Siêu Đơn Giản'}</button>
                  </div>
                  <div class="st-sb-ul-msg" id="st_sb_ul_msg" style="display:none;"></div>
                </div>

                <div class="st-sb-fulldiag" id="st_sb_full_diag_wrap" style="margin:6px 0; padding:8px 10px; border-radius:8px; border:1px solid rgba(56,189,248,0.42); background:rgba(14,116,144,0.14); display:flex; flex-direction:column; gap:6px;">
                  <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap;">
                    <b>🩺 Chẩn Đoán Tổng Thể Trình Duyệt</b>
                    <button type="button" class="menu_button" id="st_sb_full_diag_btn" style="width:auto; margin:0; padding:5px 12px; font-size:0.86em; font-weight:600; border:1px solid rgba(56,189,248,0.65); background:rgba(56,189,248,0.2); color:#e0f2fe;">🩺 Chẩn Đoán Tổng Thể Trình Duyệt (1-Click)</button>
                  </div>
                  <span class="st-speedboost-hint" style="margin-top:0;">
                    Đo nhanh ~2.5 giây: GPU, hiệu ứng CSS mờ/mask, FPS đứng yên &amp; cuộn thực tế, script LoAF gây khựng, DOM/iframe, RAM &amp; kiểm tra tab cũ. 100% không đọc hay lưu nội dung chat, prompt hoặc API key.
                  </span>
                  <div id="st_sb_full_diag_status" style="display:none; font-size:12px; color:#bae6fd;"></div>
                  <div id="st_sb_full_diag_box" style="display:none; padding:8px 9px; border-radius:6px; background:rgba(15,23,42,0.58); border:1px solid rgba(148,163,184,0.3); font-size:11.5px; line-height:1.45;"></div>
                </div>

                <div id="st_sb_lan_qr_mount" style="display:none;"></div>

                <div class="st-sb-scroll-warn" id="st_sb_scroll_warn_box" style="display:none;">
                  <div class="st-sb-scroll-warn-text" id="st_sb_scroll_warn_text"></div>
                  <button type="button" class="menu_button st-sb-scroll-restore-btn" id="st_sb_restore_scroll_btn">⚡ Bật lại cấu hình mượt mặc định</button>
                </div>

                <label class="st-speedboost-row">
                  <input type="checkbox" id="st_sb_save_guard" ${prefs.saveSettingsGuard ? 'checked' : ''} />
                  <span>
                    <b>Chống spam lưu settings trùng (An toàn 100%)</b>
                    <span class="st-speedboost-hint">Bỏ qua các lệnh POST /api/settings/save gửi trùng trong 15 giây (không bao giờ chặn đổi API/Preset), cắt khựng ~165ms lúc mở thẻ.</span>
                  </span>
                </label>

                <label class="st-speedboost-row">
                  <input type="checkbox" id="st_sb_cv_auto" ${prefs.contentVisibility ? 'checked' : ''} />
                  <span>
                    <b>Cuộn mượt <code>content-visibility: auto</code> (Đo cao chuẩn 0 nhảy)</b>
                    <span class="st-speedboost-hint">Tự động đo chiều cao thực tế từng tin nhắn cũ và chỉ kích hoạt khi khung chat dài (&gt; 12 tin), giúp cuộn mượt mà không nhảy vị trí hay giật khung hình trên chat ngắn/vừa.</span>
                  </span>
                </label>

                <label class="st-speedboost-row">
                  <input type="checkbox" id="st_sb_smooth_gpu" ${prefs.smoothGpuBoost !== false ? 'checked' : ''} />
                  <span>
                    <b>🚀 Mượt GPU chuẩn Siêu Đơn Giản (Giữ 100% giao diện &amp; vòng xoay Card)</b>
                    <span class="st-speedboost-hint">Tắt <code>backdrop-filter</code>, bóng đổ và transition thừa trên khung UI SillyTavern (giữ nguyên hiệu ứng GPU xoay vòng của card/extension, hình nền &amp; màu rìa 2 bên — chỉ tắt toàn bộ animation khi bật Siêu Đơn Giản).</span>
                  </span>
                </label>

                <label class="st-speedboost-row">
                  <input type="checkbox" id="st_sb_charlist_boost" ${prefs.charListBoost ? 'checked' : ''} />
                  <span>
                    <b>Tăng tốc danh sách thẻ nhân vật (Cuộn mượt &amp; tải lười ảnh bìa)</b>
                    <span class="st-speedboost-hint">Dùng <code>contain: layout style</code> + <code>loading="lazy"</code> cho danh sách 100–500 thẻ, mở bảng chọn thẻ tức thì &amp; nhẹ RAM/GPU (0 ảnh hưởng chat hay API).</span>
                  </span>
                </label>

                <label class="st-speedboost-row">
                  <input type="checkbox" id="st_sb_regex_boost" ${prefs.regexEditorBoost ? 'checked' : ''} />
                  <span>
                    <b>Mở rộng &amp; chống đơ khung sửa Regex / Script (Dịch giả &amp; Base64)</b>
                    <span class="st-speedboost-hint">Mở rộng khung Replace With &amp; Script, tự thu gọn Base64, chế độ Siêu Nhẹ + Tìm/Thay &amp; Xuất/Nạp .txt cho file nặng 1–4MB (tự khôi phục 100% nguyên bản khi Lưu).</span>
                  </span>
                </label>

                <label class="st-speedboost-row">
                  <input type="checkbox" id="st_sb_wb_ui" ${prefs.worldbookUiBoost ? 'checked' : ''} />
                  <span>
                    <b>Worldbook Turbo: Mở Entry tức thì (500–1000/page) &amp; Hiện FULL tên Entry</b>
                    <span class="st-speedboost-hint">Cô lập layout từng Entry (chống đứng hình 5s khi mở Entry trong trang 500–1000 mục), tắt lớp GPU grayscale đè 500 mục tắt, đọc trọn tên Entry dài &amp; giới hạn khung Active World(s) 160px.</span>
                  </span>
                </label>

                <label class="st-speedboost-row">
                  <input type="checkbox" id="st_sb_free_crop" ${prefs.freeCropAvatar ? 'checked' : ''} />
                  <span>
                    <b>Cắt ảnh thẻ tự do — Free Crop (Không khóa 2:3 &amp; giữ nét gốc)</b>
                    <span class="st-speedboost-hint">Cho phép kéo khung cắt ảnh đại diện mọi tỷ lệ tự do và không tự ép resize nhỏ ảnh (rất ngon cho người làm card &amp; dịch card).</span>
                  </span>
                </label>

                <label class="st-speedboost-row">
                  <input type="checkbox" id="st_sb_mobile_wb_s2" ${prefs.mobileWorldSelect2 ? 'checked' : ''} />
                  <span>
                    <b>Ép khung Active World(s) kiểu PC (<code>select2</code>) trên Mobile</b>
                    <span class="st-speedboost-hint">Bật hộp chọn thẻ tag có tìm kiếm + bấm nhảy nhanh sang Lorebook trên điện thoại (trên PC mặc định ST đã có sẵn nên không ảnh hưởng).</span>
                  </span>
                </label>

                <label class="st-speedboost-row">
                  <input type="checkbox" id="st_sb_lazy_iframe" ${prefs.lazyIframes ? 'checked' : ''} />
                  <span>
                    <b>Dựng lười <code>&lt;iframe&gt;</code> ngoài màn hình (Bật khi gặp thẻ nặng)</b>
                    <span class="st-speedboost-hint">Luôn giữ 2 tin nhắn mới nhất chạy bình thường; chỉ dựng iframe tin cũ khi bạn cuộn tới. Bỏ tick sẽ khôi phục ngay toàn bộ iframe.</span>
                  </span>
                </label>

                <label class="st-speedboost-row">
                  <input type="checkbox" id="st_sb_offscreen_dehyd" ${prefs.offscreenDehydration !== false ? 'checked' : ''} />
                  <span>
                    <b>Rút ruột DOM/ảnh tin cũ ngoài màn hình (Giảm RAM, 0 nhảy cuộn)</b>
                    <span class="st-speedboost-hint">Chỉ chạy khi chat &gt; 12.000 nút DOM (hoặc Heap cao); giữ nguyên 25 tin mới nhất, khung đang sửa và vùng ±2.500 px quanh màn hình. Không đụng <code>chat[]</code>, tự khôi phục khi cuộn lại / sửa / tìm kiếm.</span>
                  </span>
                </label>

                <label class="st-speedboost-row">
                  <input type="checkbox" id="st_sb_gpu_lite" ${prefs.gpuLiteMode ? 'checked' : ''} />
                  <span>
                    <b>Chế độ Lite giảm tải GPU (Laptop yếu / Điện thoại / Edge khựng bóng đổ)</b>
                    <span class="st-speedboost-hint">Mặc định TẮT trên PC. Khi bật sẽ tắt hiệu ứng mờ <code>backdrop-filter</code>, bóng đổ (<code>box-shadow</code>, <code>text-shadow</code>, <code>filter: drop-shadow</code>) bên trong <code>#chat</code> và bộ lọc SVG <code>feTurbulence</code> nặng GPU.</span>
                  </span>
                </label>

                <div class="st-speedboost-row" style="flex-direction:column; align-items:stretch; gap:4px;">
                  <label for="st_sb_ios_thin_mode" style="display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap; margin:0;">
                    <b>📱 Chế độ siêu nhẹ Di động / LAN (iOS &amp; Android)</b>
                    <select id="st_sb_ios_thin_mode" title="Chế độ siêu nhẹ iOS / LAN (Thin Client)" class="text_pole" style="width:auto; min-width:210px; margin:0; padding:3px 8px; font-size:12px;">
                      <option value="auto" ${initThinMode === 'auto' ? 'selected' : ''}>Tự động (Khuyên dùng)</option>
                      <option value="standard" ${initThinMode === 'standard' ? 'selected' : ''}>Di động Tiêu chuẩn (Standard)</option>
                      <option value="ultra" ${initThinMode === 'ultra' ? 'selected' : ''}>Di động Siêu nhẹ 2–3 GB RAM (Ultra)</option>
                      <option value="off" ${initThinMode === 'off' ? 'selected' : ''}>Tắt (Mặc định PC)</option>
                    </select>
                  </label>
                  <span class="st-speedboost-hint" id="st_sb_ios_thin_hint" style="margin-top:0;">
                    Tối ưu cho cả iOS &amp; Android qua LAN (tự tắt trên PC &amp; Termux RAM cao). Chỉ lưu riêng trên trình duyệt máy này (<code>localStorage</code>), không ảnh hưởng máy chủ.
                  </span>
                </div>

                <label class="st-speedboost-row">
                  <input type="checkbox" id="st_sb_hide_floating_widgets" ${initHideFloatingWidgets ? 'checked' : ''} />
                  <span>
                    <b>Thu gọn nút nổi ngoài khi đọc</b>
                    <span class="st-speedboost-hint">Ẩn các nút/linh vật nổi trang trí bên ngoài khung chat trên thiết bị này để giảm vẽ lại &amp; tránh che chữ (chỉ lưu <code>localStorage</code>, không sửa <code>settings.json</code>).</span>
                  </span>
                </label>

                <div id="st_sb_local_ext_filter_root"></div>

                <div class="st-speedboost-row" style="flex-direction:column; align-items:stretch; gap:4px;">
                  <label for="st_sb_display_img_proxy" style="display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap; margin:0;">
                    <b>🖼️ Proxy thu nhỏ ảnh WebP khi hiển thị (Giảm băng thông Wi-Fi &amp; VRAM)</b>
                    <select id="st_sb_display_img_proxy" class="text_pole" style="width:auto; min-width:210px; margin:0; padding:3px 8px; font-size:12px;">
                      <option value="auto" ${(prefs.displayImageProxy ?? 'auto') === 'auto' ? 'selected' : ''}>Tự động (Chỉ Android / LAN — PC tắt)</option>
                      <option value="off" ${prefs.displayImageProxy === 'off' ? 'selected' : ''}>Tắt (100% ảnh gốc)</option>
                      <option value="on" ${prefs.displayImageProxy === 'on' ? 'selected' : ''}>Bật thủ công (Mọi thiết bị)</option>
                    </select>
                  </label>
                  <span class="st-speedboost-hint" id="st_sb_img_proxy_hint" style="margin-top:0;">
                    Mặc định TẮT trên PC (<code>127.0.0.1</code> / <code>localhost</code>), chỉ tự bật trên Android hoặc truy cập qua LAN. Không bao giờ sửa file ảnh gốc, bỏ qua ảnh động GIF/APNG/WebP, bấm ảnh vẫn mở bản gốc full-res.
                  </span>
                </div>

                <label class="st-speedboost-row">
                  <input type="checkbox" id="st_sb_pause_anim_scroll" ${prefs.pauseAnimOnScroll ? 'checked' : ''} />
                  <span>
                    <b>⏸️ Tạm dừng animation lặp khi đang cuộn (Bật để nhẹ máy / giảm tải vẽ)</b>
                    <span class="st-speedboost-hint">Mặc định TẮT (animation vẫn chạy bình thường khi cuộn). Khi bật sẽ tạm dừng các hiệu ứng xoay/nhấp nháy lặp vô hạn (kể cả trong Shadow DOM &amp; iframe) lúc bạn đang cuộn và tự chạy lại khi dừng tay — giúp giảm tải GPU/Paint trên thẻ nặng.</span>
                  </span>
                </label>

                <label class="st-speedboost-row">
                  <input type="checkbox" id="st_sb_stream_steady_read" ${prefs.streamSteadyRead ? 'checked' : ''} />
                  <span>
                    <b>📌 Đứng chữ khi đang streaming (Đọc mượt không bị nhảy dòng)</b>
                    <span class="st-speedboost-hint">Mặc định TẮT (0 tốn CPU khi tắt). Khi bật sẽ giữ nguyên vị trí đoạn chữ bạn đang đọc lúc AI đang viết và hiện nút nhỏ <code>📌 Đứng chữ</code> + <code>↓ Xuống cuối</code>; tự nhường nếu bạn đang cài script rời <code>ST-Stream-Steady-Read</code>.</span>
                  </span>
                </label>

                <label class="st-speedboost-row">
                  <input type="checkbox" id="st_sb_compute_worker" ${prefs.computeWorker !== false ? 'checked' : ''} />
                  <span>
                    <b>🧵 Worker nền tính toán (World Info, chỉ mục kho Card &amp; băm Save)</b>
                    <span class="st-speedboost-hint">Đẩy việc nặng sang Web Worker (&lt;3 MB RAM, chạy cả PC &amp; Android) để gõ tìm thẻ và cuộn luôn mượt.</span>
                  </span>
                </label>

                <label class="st-speedboost-row">
                  <input type="checkbox" id="st_sb_worker_tokenizer" ${(prefs.workerTokenizer !== false && !prefs.ultraLiteMode) ? 'checked' : ''} />
                  <span>
                    <b>⚡ Đếm Token mọi model tại chỗ bằng WASM sẵn của ST (Web Worker, 0 vòng mạng)</b>
                    <span class="st-speedboost-hint">Hỗ trợ GPT/o1/o3, Gemini/Gemma, Claude, DeepSeek, Llama3, Qwen2, Mistral (tải lười LRU tối đa 1 model đang dùng, tự giải phóng khi đổi model). Tự bật trên PC ≥8 GB RAM (tắt trên điện thoại / Ultra-Lite).</span>
                  </span>
                </label>

                <label class="st-speedboost-row">
                  <input type="checkbox" id="st_sb_wasm_core" ${prefs.wasmCore !== false ? 'checked' : ''} />
                  <span>
                    <b>🦀 Nhân Toán Học Rust WASM (xxHash3, Aho-Corasick, HTML &amp; Tiếng Việt — 0 quyền hệ thống)</b>
                    <span class="st-speedboost-hint">Tăng tốc băm Save/Settings (RAM cố định &lt;2 MB), quét World Info &amp; tiền lọc Regex, tách khung streaming HTML và tìm thẻ tiếng Việt không dấu. Tự lùi về JS thuần nếu tắt hoặc không nạp được.</span>
                  </span>
                </label>

                <label class="st-speedboost-row">
                  <input type="checkbox" id="st_sb_console_guard" ${prefs.consoleLogGuard !== false ? 'checked' : ''} />
                  <span>
                    <b>🛡️ Chặn <code>console.log</code> khổng lồ (Chống tràn RAM 4 GB tab)</b>
                    <span class="st-speedboost-hint">Giữ lớp chặn ngoài cùng kể cả khi script khác (như <code>App Terminal Debug</code>, <code>kaiz-collection</code>) nạp sau và bọc đè <code>console.log</code>. Cắt gọn chuỗi &gt; 256 KB (và log WorldBook <code>st-chatu8-BREAK</code> &gt; 50 KB) trước khi bị nhân bản vào RAM.</span>
                  </span>
                </label>

                <label class="st-speedboost-row">
                  <input type="checkbox" id="st_sb_tab_ram_warn" ${prefs.tabRamWarn !== false ? 'checked' : ''} />
                  <span>
                    <b>⚠️ Cảnh báo sớm khi RAM tab sắp chạm trần (~2.6 GB / 65%)</b>
                    <span class="st-speedboost-hint">Nhắc nhẹ để bạn lưu chat và F5 trước khi trình duyệt Edge/Chrome tự đóng tab với lỗi <code>Out of Memory</code> (không tự reload).</span>
                  </span>
                </label>

                <label class="st-speedboost-row">
                  <input type="checkbox" id="st_sb_perf_hud" ${prefs.perfHud ? 'checked' : ''} />
                  <span>
                    <b>⚡ Hiện HUD Đo Độ Mượt Native (&lt;0.3ms, thay ST-Pipeline-Profiler)</b>
                    <span class="st-speedboost-hint">Hiện bảng nhỏ góc màn hình theo dõi FPS thực tế, LongTask, DOM, Heap MB &amp; bộ đếm CDN Shield mà không monkey-patch lõi JS.</span>
                  </span>
                </label>

                <label class="st-speedboost-row">
                  <input type="checkbox" id="st_sb_v9_compat" ${prefs.v9CompatMode ? 'checked' : ''} />
                  <span>
                    <b>🧪 Chế độ Tương thích v9 (Chống Reset Tab Chrome)</b>
                    <span class="st-speedboost-hint">Mặc định TẮT. Bật để tắt Telemetry nền, WebLock giữ tab &amp; quy tắc CSS <code>:has</code> của v10+ — giúp test trực tiếp xem Chrome còn tự reset tab khi Alt-Tab không (tải lại ST sau khi đổi để áp dụng toàn phần).</span>
                  </span>
                </label>
                <div id="st_sb_v9_compat_hint" style="display:none; margin:2px 0 8px; padding:6px 9px; border-radius:6px; background:rgba(56,189,248,0.12); border:1px solid rgba(56,189,248,0.35); font-size:12px; color:#bae6fd;"></div>

                <div id="st_sb_tab_forensics_box" style="margin:6px 0 10px; padding:8px 10px; border-radius:8px; background:rgba(15,23,42,0.45); border:1px solid rgba(148,163,184,0.28); font-size:12px;">
                  <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap; margin-bottom:4px;">
                    <b>📦 Hộp đen chẩn đoán Reset Tab</b>
                    <div style="display:flex; gap:6px;">
                      <button type="button" class="menu_button" id="st_sb_tf_copy" style="padding:2px 8px; font-size:11.5px;">📋 Chép mã chẩn đoán</button>
                      <button type="button" class="menu_button" id="st_sb_tf_clear" style="padding:2px 8px; font-size:11.5px;">🧹 Xóa cảnh báo</button>
                    </div>
                  </div>
                  <div id="st_sb_tf_body" style="line-height:1.45;"></div>
                </div>
                <div id="st_sb_profiler_warn" style="display:none; margin:4px 0 8px; padding:7px 9px; border-radius:6px; background:rgba(245,158,11,0.14); border:1px solid rgba(245,158,11,0.4); font-size:12px; color:#fde68a;"></div>

                <div class="st-speedboost-stats" id="st-speedboost-stats"></div>

                <div class="st-sb-wicache" id="st_sb_wicache_box">
                  <div class="st-sb-wicache-head">
                    <div class="st-sb-wicache-title-row">
                      <b>🧠 Cache Từ Khóa World Info (RegExp LRU)</b>
                      <button type="button" class="st-sb-wi-help-btn" id="st_sb_wi_help_btn" aria-expanded="false" title="Xem giải thích tác dụng & cách dùng">❓ Giải thích</button>
                    </div>
                    <span class="st-sb-wicache-tier" id="st_sb_wi_tier"></span>
                  </div>
                  <div class="st-sb-wi-help-box" id="st_sb_wi_help_box">
                    <b>Hướng dẫn nhanh — Cache Từ Khóa World Info là gì?</b>
                    <ul>
                      <li><b>🎯 Tác dụng (Áp dụng cho CẢ Worldbook toàn cục lẫn Lorebook thẻ nhân vật):</b> Mỗi lượt gửi tin, SillyTavern phải quét hàng trăm/hàng nghìn từ khóa từ <b>Worldbook toàn cục, Lorebook của thẻ nhân vật hiện tại, Lorebook gắn thêm &amp; Chat Lorebook</b> qua bộ lọc <code>RegExp</code>. Bật cache giúp nhớ sẵn bộ lọc đã biên dịch để lượt sau dùng ngay (<b>nhanh hơn ~4×</b>), giảm khựng rõ rệt khi dùng nhiều Lorebook nặng.</li>
                      <li><b>🛡️ Có tốn VRAM hay làm AI bỏ sót từ khóa không?</b> <b>Không!</b> Chỉ dùng <b>RAM thường</b> (<code>0 MB VRAM</code>), không đụng API/Proxy và luôn reset <code>lastIndex = 0</code> nên giữ chuẩn <b>100% độ chính xác</b> (kể cả regex cờ <code>/g</code>, <code>/y</code>).</li>
                      <li><b>🎚️ Nên kéo mức bao nhiêu?</b> Bấm nút <b>📊 Quét từ khóa</b> bên dưới để xem đúng tổng số từ khóa của <b>Worldbook + Lorebook thẻ đang mở</b> rồi đặt lớn hơn con số đó là đạt 100% tốc độ! Bình thường bấm <b>Đề xuất</b> (<code>5.000–10.000</code>) là dư dùng; bật siêu nhiều Lorebook khổng lồ thì kéo lên tới <code>80.000</code>; đặt về <b><code>0</code></b> để tắt hoàn toàn.<br><i>Mẹo:</i> Số bạn chọn chỉ là <b>giới hạn tối đa</b> — thực tế chỉ ăn RAM đúng bằng số từ khóa đã quét qua (lúc chưa mở chat tốn <code>0 KB</code>).</li>
                      <li><b>🖥️ Vì sao máy 32 GB / 64 GB RAM vẫn có trần tối đa?</b> Trình duyệt Chrome/Edge giới hạn <b>mỗi tab tối đa ~4 GB JS Heap</b> (bất kể máy bạn gắn bao nhiêu RAM vật lý). Khóa trần an toàn giúp tránh phình Heap / giật bộ dọn rác (GC) làm đơ tab SillyTavern.</li>
                    </ul>
                  </div>
                  <div class="st-sb-wicache-ctrl">
                    <input type="range" id="st_sb_wi_range" min="0" max="${wiCacheHw.maxSafe}" step="500" value="${Math.max(0, Math.min(wiCacheHw.maxSafe, Number(prefs.wiRegexCacheMax ?? wiCacheHw.recommended)))}" />
                    <input type="number" id="st_sb_wi_num" class="text_pole" min="0" max="${wiCacheHw.maxSafe}" step="100" value="${Math.max(0, Math.min(wiCacheHw.maxSafe, Number(prefs.wiRegexCacheMax ?? wiCacheHw.recommended)))}" />
                    <button type="button" class="menu_button" id="st_sb_wi_rec" title="Đặt về mức đề xuất tối ưu theo cấu hình máy">Đề xuất</button>
                    <button type="button" class="menu_button" id="st_sb_wi_scan_btn" title="Đếm tổng số từ khóa trong Worldbook toàn cục + Lorebook thẻ hiện tại">📊 Quét</button>
                    <button type="button" class="menu_button" id="st_sb_wi_clear" title="Xóa bộ nhớ cache RegExp hiện tại">Xóa</button>
                  </div>
                  <div class="st-sb-wicache-warn" id="st_sb_wi_warn"></div>
                  <div class="st-sb-wicache-ram" id="st_sb_wi_ram"></div>
                  <div class="st-sb-wi-scan" id="st_sb_wi_scan_box"></div>
                </div>

                <div class="st-sb-wicache st-sb-srvram" id="st_sb_srvram_box">
                  <div class="st-sb-wicache-head">
                    <div class="st-sb-wicache-title-row">
                      <b>🖥️ Trần RAM &amp; 5 Kho Cache Server ST</b>
                      <button type="button" class="st-sb-wi-help-btn" id="st_sb_srv_help_btn" aria-expanded="false" title="Xem giải thích RAM Server & 5 kho cache">❓ Giải thích</button>
                    </div>
                    <span class="st-sb-wicache-tier" id="st_sb_srv_tier">Đang đọc cấu hình Server ST...</span>
                  </div>
                  <div class="st-sb-wi-help-box" id="st_sb_srv_help_box">
                    <b>Hướng dẫn nhanh — Trần RAM &amp; 5 Kho Cache Server ST là gì?</b>
                    <ul>
                      <li><b>🖥️ Khác gì với Cache Từ Khóa ở trên?</b> Cache Từ Khóa nằm trong <b>tab trình duyệt</b> (bị Chrome/Edge khóa trần ~4 GB), còn <b>5 kho Cache Server</b> (Hot Chat, Worldbook, Thumbnail, OpenAI Presets, Tokenizer) nằm <b>100% trên tiến trình Node.js / Bun</b> (RAM thường của máy, <b>0 MB trình duyệt, 0 MB VRAM</b>) nên máy 16–32 GB kéo thoải mái lên 8–16 GB!</li>
                      <li><b>⚡ Bấm "💾 Áp dụng" có cần tắt mở lại ST không?</b> <b>Cả 5 kho RAM Cache (kéo tổng hoặc kéo riêng từng kho) đổi hạn mức NGAY LẬP TỨC</b> không cần khởi động lại, và tự lưu bền vững (<code>st-server-ram.json</code> + đồng bộ file khởi động <code>.bat</code> / <code>.command</code> / <code>.sh</code>) dùng chung cho cả Node lẫn Bun! Kéo một kho bất kỳ về <b><code>0</code></b> để tắt riêng kho đó.</li>
                      <li><b>📊 Nên đặt mức bao nhiêu?</b> Bấm <b>📊 Quét kho</b> để đo đúng dung lượng thật kho Chat, Worldbook, Thumbnail &amp; Preset trên đĩa, rồi bấm <b>⚡ Chia vừa khít 100% từng kho</b> — bạn có thể dồn RAM cho kho Chat lớn mà giữ Thumbnail/Preset gọn nhẹ, không cần kéo trần tổng quá cao!</li>
                    </ul>
                  </div>
                  <div class="st-sb-wicache-ctrl">
                    <input type="range" id="st_sb_srv_range" min="1024" max="16384" step="512" value="6144" />
                    <input type="number" id="st_sb_srv_num" class="text_pole" min="512" max="24576" step="512" value="6144" />
                    <button type="button" class="menu_button st-sb-srv-apply-btn" id="st_sb_srv_apply" title="Áp dụng ngay cho 5 kho RAM Cache & đồng bộ file khởi động (.bat / .command / .sh)">💾 Áp dụng</button>
                    <button type="button" class="menu_button" id="st_sb_srv_rec" title="Đặt về mức đề xuất & tự chia đều theo RAM máy">Đề xuất</button>
                    <button type="button" class="menu_button" id="st_sb_srv_scan_btn" title="Quét dung lượng thực tế kho Chat, Worldbook, Thumbnail & Preset trên đĩa">📊 Quét kho</button>
                    <button type="button" class="menu_button" id="st_sb_srv_clear" title="Giải phóng ngay toàn bộ 5 kho RAM Cache trên Server ST">🧹 Xóa</button>
                  </div>
                  <div class="st-sb-wicache-warn" id="st_sb_srv_warn"></div>
                  <div class="st-sb-wicache-ram" id="st_sb_srv_info"></div>
                  <div class="st-sb-srv-mode-bar" id="st_sb_srv_mode_bar" style="display:none;">
                    <span id="st_sb_srv_mode_label">🔄 Tự chia 5 kho theo Trần RAM</span>
                    <button type="button" class="st-sb-srv-auto-btn" id="st_sb_srv_auto_btn" style="display:none;" title="Đưa cả 5 kho về tự chia tỷ lệ theo Trần RAM tổng">🔄 Tự chia đều</button>
                  </div>
                  <div class="st-sb-srv-cache-list" id="st_sb_srv_caches_box" style="display:none;">
                    <div class="st-sb-srv-cache-row">
                      <div id="st_sb_c_chats_s"></div>
                      <div class="st-sb-srv-cache-ctrl">
                        <input type="range" id="st_sb_c_chats_r" min="0" max="4096" step="64" value="1536" />
                        <input type="number" id="st_sb_c_chats_n" class="text_pole" min="0" max="4096" step="64" value="1536" />
                        <span class="st-sb-srv-unit">MB</span>
                      </div>
                    </div>
                    <div class="st-sb-srv-cache-row">
                      <div id="st_sb_c_wi_s"></div>
                      <div class="st-sb-srv-cache-ctrl">
                        <input type="range" id="st_sb_c_wi_r" min="0" max="1500" step="10" value="492" />
                        <input type="number" id="st_sb_c_wi_n" class="text_pole" min="0" max="1500" step="10" value="492" />
                        <span class="st-sb-srv-unit">cuốn</span>
                      </div>
                    </div>
                    <div class="st-sb-srv-cache-row">
                      <div id="st_sb_c_thumb_s"></div>
                      <div class="st-sb-srv-cache-ctrl">
                        <input type="range" id="st_sb_c_thumb_r" min="0" max="512" step="8" value="246" />
                        <input type="number" id="st_sb_c_thumb_n" class="text_pole" min="0" max="512" step="8" value="246" />
                        <span class="st-sb-srv-unit">MB</span>
                      </div>
                    </div>
                    <div class="st-sb-srv-cache-row">
                      <div id="st_sb_c_preset_s"></div>
                      <div class="st-sb-srv-cache-ctrl">
                        <input type="range" id="st_sb_c_preset_r" min="0" max="1024" step="16" value="369" />
                        <input type="number" id="st_sb_c_preset_n" class="text_pole" min="0" max="1024" step="16" value="369" />
                        <span class="st-sb-srv-unit">MB</span>
                      </div>
                    </div>
                    <div class="st-sb-srv-cache-row">
                      <div id="st_sb_c_tok_s"></div>
                      <div class="st-sb-srv-cache-ctrl">
                        <input type="range" id="st_sb_c_tok_r" min="0" max="100000" step="2000" value="36864" />
                        <input type="number" id="st_sb_c_tok_n" class="text_pole" min="0" max="100000" step="2000" value="36864" />
                        <span class="st-sb-srv-unit">mục</span>
                      </div>
                    </div>
                  </div>
                  <div class="st-sb-wicache-ram" id="st_sb_srv_summary"></div>
                  <div class="st-sb-wicache-ram" id="st_sb_sqlite_summary" style="display:none;margin-top:6px;"></div>
                  <div class="st-sb-wi-scan" id="st_sb_wi_fts_box" style="display:none;margin-top:6px;">
                    <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
                      <input type="text" id="st_sb_wi_fts_q" class="text_pole" placeholder="🔍 Tìm xuyên toàn bộ Worldbook (FTS5 + chuỗi con)..." style="flex:1;min-width:160px;margin:0;padding:4px 8px;font-size:12px;" />
                      <button type="button" class="menu_button" id="st_sb_wi_fts_btn" style="margin:0;padding:4px 10px;font-size:12px;">🔍 Tìm WB</button>
                    </div>
                    <div id="st_sb_wi_fts_res" style="margin-top:6px;max-height:220px;overflow-y:auto;font-size:12px;"></div>
                  </div>
                  <div class="st-sb-wi-scan" id="st_sb_vault_box" style="display:none;margin-top:6px;"></div>
                  <div class="st-sb-wi-scan" id="st_sb_srv_scan_box"></div>
                </div>

                <div class="st-sb-laglog" id="st_sb_laglog_box">
                  <label class="st-speedboost-row">
                    <input type="checkbox" id="st_sb_lag_enabled" ${prefs.lagProfilerEnabled === true ? 'checked' : ''} />
                    <span>
                      <b>Bật bộ ghi chẩn đoán LagLog (Tắt sẵn để 0 tốn CPU nền)</b>
                      <span class="st-speedboost-hint">Mặc định TẮT để không chạy observer nền. Bật tick khi bạn cần đo &amp; tải file <code>.log</code> chẩn đoán đơ ≥500ms.</span>
                    </span>
                  </label>
                  <div class="st-sb-laglog-status" id="st_sb_laglog_status"></div>
                  <div class="st-sb-laglog-btns" id="st_sb_laglog_btns">
                    <button type="button" class="menu_button" id="st_sb_ll_open">📊 Xem chi tiết LagLog</button>
                    <button type="button" class="menu_button" id="st_sb_ll_download">⬇️ Tải Log (.log)</button>
                    <button type="button" class="menu_button" id="st_sb_ll_reset">🔄 Ghi lại</button>
                  </div>
                  <span class="st-speedboost-hint" id="st_sb_laglog_hint">Thông báo LagLog ngoài màn hình tự ẩn khi mượt; chỉ hiện ngắn khi có đơ ≥500ms rồi tự tắt sau 90 giây.</span>
                  <label class="st-speedboost-row" style="margin-top:8px;">
                    <input type="checkbox" id="st_sb_presend_tracer" ${prefs.preSendTracer === true ? 'checked' : ''} />
                    <span>
                      <b>⏱️ Soi độ trễ trước khi gửi (PreSendTracer)</b>
                      <span class="st-speedboost-hint">Mặc định TẮT (0 listener nền, 0 lưu nội dung chat/prompt). Khi bật sẽ đo chi tiết 10 lượt gửi gần nhất (Lưu chat / World Info / Token / Regex / Prompt / Listeners / Chờ backend).</span>
                    </span>
                  </label>
                  <div id="st_sb_presend_box" style="display:none; margin-top:4px; padding:7px 9px; border-radius:6px; background:rgba(15,23,42,0.45); border:1px solid rgba(148,163,184,0.28); font-size:11.5px; line-height:1.45;"></div>
                  <div style="display:flex;align-items:center;gap:6px;margin-top:8px;flex-wrap:wrap;">
                    <button type="button" class="menu_button" id="st_sb_lag_doctor_btn" style="padding:3px 9px;font-size:12px;">🩺 Khám Nhanh Thủ Phạm Lag</button>
                  </div>
                  <div id="st_sb_lag_doctor_box" style="display:none; margin-top:4px; padding:7px 9px; border-radius:6px; background:rgba(15,23,42,0.45); border:1px solid rgba(148,163,184,0.28); font-size:11.5px; line-height:1.45;"></div>
                </div>
              </div>
            </div>
          </div>
        `;
        container.appendChild(wrap);

        const lanQrMount = document.getElementById('st_sb_lan_qr_mount');
        if (lanQrMount) {
            mountInStLanQrWidget(lanQrMount);
        }

        /** @type {ReturnType<typeof mountLocalExtFilterPanel> | null} */
        let localExtFilterHandle = null;
        const localExtFilterRoot = document.getElementById('st_sb_local_ext_filter_root');
        if (localExtFilterRoot) {
            try {
                localExtFilterHandle = mountLocalExtFilterPanel(localExtFilterRoot);
            } catch {}
        }

        const hdrTitle = wrap.querySelector('.inline-drawer-header b');
        let hdrBadge = null;
        if (hdrTitle) {
            hdrBadge = document.createElement('span');
            hdrBadge.id = 'st_sb_hdr_badge';
            hdrBadge.className = 'st-sb-hdr-badge';
            hdrBadge.style.display = 'none';
            hdrTitle.appendChild(hdrBadge);
        }

        const refreshScrollWarnUi = () => {
            const box = document.getElementById('st_sb_scroll_warn_box');
            const textEl = document.getElementById('st_sb_scroll_warn_text');
            if (!box || !textEl) return;
            const disabled = [];
            if (!prefs.contentVisibility) disabled.push('content-visibility: auto');
            if (!prefs.lazyIframes) disabled.push('Dựng lười <iframe>');
            if (prefs.smoothGpuBoost === false) disabled.push('Smooth GPU');
            if (disabled.length === 0) {
                box.style.display = 'none';
                textEl.textContent = '';
                return;
            }
            box.style.display = 'flex';
            textEl.textContent = `⚠️ Hồ sơ trình duyệt này đang TẮT: ${disabled.join(', ')} — dễ giật hơn hồ sơ mặc định khi cuộn thẻ nặng hoặc chat dài.`;
        };

        /**
         * @param {string} id
         * @param {string} key
         * @param {(() => void)} [onChange]
         */
        const bind = (id, key, onChange) => {
            const cb = /** @type {HTMLInputElement | null} */ (document.getElementById(id));
            if (!cb) return;
            cb.addEventListener('change', () => {
                prefs[key] = cb.checked;
                savePrefs();
                onChange?.();
                refreshScrollWarnUi();
            });
        };
        bind('st_sb_save_guard', 'saveSettingsGuard');
        bind('st_sb_cv_auto', 'contentVisibility', applyCssModes);
        bind('st_sb_smooth_gpu', 'smoothGpuBoost', applyCssModes);
        bind('st_sb_charlist_boost', 'charListBoost', applyCssModes);
        bind('st_sb_regex_boost', 'regexEditorBoost', () => {
            applyCssModes();
            syncRegexEditorObserver();
        });
        bind('st_sb_wb_ui', 'worldbookUiBoost', applyCssModes);
        bind('st_sb_free_crop', 'freeCropAvatar', installFreeCropHook);
        bind('st_sb_mobile_wb_s2', 'mobileWorldSelect2', syncMobileWorldSelect2);
        bind('st_sb_lazy_iframe', 'lazyIframes', syncLazyIframeObservers);
        bind('st_sb_offscreen_dehyd', 'offscreenDehydration', () => syncOffscreenDehydration?.());
        document.getElementById('st_sb_restore_scroll_btn')?.addEventListener('click', () => {
            prefs.contentVisibility = true;
            prefs.lazyIframes = true;
            prefs.smoothGpuBoost = true;
            savePrefs();
            applyCssModes();
            syncLazyIframeObservers();
            refreshFn?.();
        });
        bind('st_sb_gpu_lite', 'gpuLiteMode', applyCssModes);
        const syncThinWiCacheCap = () => {
            const rawLim = Number(prefs.wiRegexCacheMax ?? detectWiCacheHardware().recommended);
            const thinCap = getActiveThinWiCap();
            const effLim = thinCap !== null ? Math.min(rawLim, thinCap) : rawLim;
            window.__ST_WI_REGEX_CACHE__?.setLimit?.(effLim);
        };
        const syncBgProxyFromDrawer = () => {
            const bgEl = document.getElementById('bg1');
            if (!bgEl) return;
            const pluginAvail = globalThis.__ST_V10_PLUGIN_AVAIL__ !== false;
            const imgMode = prefs.displayImageProxy ?? 'auto';
            const bgActive = pluginAvail
                && String(imgMode).trim().toLowerCase() !== 'off'
                && (isIosThinActive() || shouldEnableDisplayImageProxy(imgMode));
            const maxWidth = getActiveThinTier() === 'ultra' ? 640 : 960;
            rewriteBackgroundElementProxy(bgEl, { active: bgActive, maxWidth });
        };
        const refreshIosThinUi = () => {
            const sel = /** @type {HTMLSelectElement | null} */ (document.getElementById('st_sb_ios_thin_mode'));
            const hint = document.getElementById('st_sb_ios_thin_hint');
            const mode = normalizeIosThinClientMode(prefs.iosThinClient);
            if (sel && sel.value !== mode) sel.value = mode;
            if (hint) {
                const tier = getActiveThinTier();
                const stateLabel = tier === 'ultra'
                    ? 'Đang BẬT mức Siêu nhẹ (Ultra — 2–3 GB RAM) trên máy này'
                    : (tier === 'standard'
                        ? 'Đang BẬT mức Tiêu chuẩn (Standard) trên máy này'
                        : 'Đang TẮT trên máy này');
                hint.textContent = `${stateLabel}. Áp dụng cho iOS & Android qua LAN; chỉ lưu riêng trên trình duyệt máy này (localStorage), không ảnh hưởng máy chủ.`;
            }
        };
        document.getElementById('st_sb_ios_thin_mode')?.addEventListener('change', (ev) => {
            const rawVal = String(/** @type {HTMLSelectElement | null} */ (ev.currentTarget)?.value || 'auto').trim().toLowerCase();
            const mode = ['auto', 'standard', 'ultra', 'off', 'on'].includes(rawVal) ? rawVal : 'auto';
            prefs.iosThinClient = mode;
            const thinCtrl = handle.iosThinController || globalThis.__ST_IOS_THIN_CONTROLLER__;
            if (typeof thinCtrl?.setMode === 'function') {
                thinCtrl.setMode(mode);
            }
            savePrefs();
            refreshIosThinUi();
            refreshImgProxyUi();
            syncBgProxyFromDrawer();
            syncThinWiCacheCap();
            const chatEl = document.getElementById('chat');
            applyLazyChatMedia(chatEl, { prefs });
            syncLazyIframeObservers?.();
            syncOffscreenDehydration?.();
            refreshWiCacheUi();
        });
        const hideFloatingCb = /** @type {HTMLInputElement | null} */ (document.getElementById('st_sb_hide_floating_widgets'));
        if (hideFloatingCb) {
            hideFloatingCb.checked = initHideFloatingWidgets;
            hideFloatingCb.addEventListener('change', () => {
                applyHideFloatingWidgetsPref(hideFloatingCb.checked, prefs, document);
                savePrefs?.();
            });
        }
        const refreshImgProxyUi = () => {
            const sel = /** @type {HTMLSelectElement | null} */ (document.getElementById('st_sb_display_img_proxy'));
            const hint = document.getElementById('st_sb_img_proxy_hint');
            const mode = ['auto', 'off', 'on'].includes(String(prefs.displayImageProxy || ''))
                ? String(prefs.displayImageProxy)
                : 'auto';
            if (sel && sel.value !== mode) sel.value = mode;
            if (hint) {
                const pluginAvail = globalThis.__ST_V10_PLUGIN_AVAIL__ !== false;
                const activeNow = pluginAvail && shouldEnableDisplayImageProxy(mode);
                const stateLabel = !pluginAvail
                    ? 'Đang TẮT (Server Plugin chưa bật — ảnh gốc 100%)'
                    : (activeNow ? 'Đang BẬT trên phiên này' : 'Đang TẮT trên phiên này (ảnh gốc 100%)');
                hint.textContent = `${stateLabel}. Mặc định tự bật trên Android / LAN, tắt trên PC (127.0.0.1 / localhost). File gốc trên ổ cứng không đổi; ảnh động giữ nguyên; bấm ảnh vẫn mở full-res.`;
            }
        };
        document.getElementById('st_sb_display_img_proxy')?.addEventListener('change', (ev) => {
            const val = /** @type {HTMLSelectElement | null} */ (ev.currentTarget)?.value || 'auto';
            prefs.displayImageProxy = ['auto', 'off', 'on'].includes(val) ? val : 'auto';
            savePrefs();
            refreshImgProxyUi();
            syncBgProxyFromDrawer();
            applyLazyChatMedia(document.getElementById('chat'), { prefs });
        });
        bind('st_sb_pause_anim_scroll', 'pauseAnimOnScroll', applyCssModes);
        bind('st_sb_stream_steady_read', 'streamSteadyRead', () => syncStreamSteadyRead?.());
        bind('st_sb_compute_worker', 'computeWorker', () => {
            globalThis.__ST_V12_DISABLE_COMPUTE_WORKER__ = prefs.computeWorker === false;
        });
        bind('st_sb_worker_tokenizer', 'workerTokenizer', () => {
            globalThis.__ST_V12_DISABLE_TOKEN_WORKER__ = prefs.workerTokenizer === false || Boolean(prefs.ultraLiteMode);
        });
        bind('st_sb_wasm_core', 'wasmCore', () => {
            const on = prefs.wasmCore !== false;
            globalThis.__ST_V12_DISABLE_WASM_CORE__ = !on;
            window.__ST_V12_WASM_BRIDGE__?.setEnabled?.(on);
            window.__ST_V12_COMPUTE_WORKER__?.setWasmEnabled?.(on);
            if (on) void window.__ST_V12_WASM_BRIDGE__?.init?.();
        });
        bind('st_sb_console_guard', 'consoleLogGuard');
        bind('st_sb_tab_ram_warn', 'tabRamWarn', () => {
            if (prefs.tabRamWarn !== false) window.__ST_TAB_RAM_GUARD__?.checkNow?.();
        });
        bind('st_sb_perf_hud', 'perfHud', syncPerfHud);
        bind('st_sb_v9_compat', 'v9CompatMode', () => {
            syncV9CompatMode?.();
            if (prefs.v9CompatMode && document.documentElement) {
                document.documentElement.classList.remove('st-th-render-active');
            }
            refreshTabForensicsUi();
            const hint = document.getElementById('st_sb_v9_compat_hint');
            if (hint) {
                hint.style.display = 'block';
                hint.textContent = prefs.v9CompatMode
                    ? '✅ Đã BẬT Chế độ Tương thích v9 — đã tắt ngay CSS :has, Telemetry & WebLock (bấm F5 nếu muốn khởi động lại sạch toàn phiên).'
                    : 'ℹ️ Đã TẮT Chế độ Tương thích v9 — đã bật lại CSS :has & WebLock (bấm F5 nếu muốn bật lại Telemetry nền).';
            }
        });
        bind('st_sb_lag_enabled', 'lagProfilerEnabled', () => {
            window.__ST_LAG_PROFILER__?.setEnabled?.(!!prefs.lagProfilerEnabled);
            refreshLagLogUi();
        });
        bind('st_sb_presend_tracer', 'preSendTracer', () => {
            window.__ST_LAG_PROFILER__?.setPreSendTracerEnabled?.(!!prefs.preSendTracer);
            refreshPreSendUi();
        });

        function refreshTabForensicsUi() {
            const box = document.getElementById('st_sb_tab_forensics_box');
            const body = document.getElementById('st_sb_tf_body');
            if (!box || !body) return;
            const rep = typeof getTabForensicsReport === 'function' ? getTabForensicsReport() : null;
            if (!rep) {
                body.textContent = 'Chưa có dữ liệu theo dõi.';
                return;
            }
            const pillColor = rep.wasReset ? '#fca5a5' : '#6ee7b7';
            const borderCol = rep.wasReset ? 'rgba(248,113,113,0.45)' : 'rgba(148,163,184,0.28)';
            box.style.borderColor = borderCol;
            const heapPart = rep.prevHeapMB || rep.currentHeapMB
                ? `Heap: trước ${rep.prevHeapMB ?? '?'} MB • nay ${rep.currentHeapMB ?? '?'} MB`
                : 'Heap: n/a';
            const escFn = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
            body.innerHTML = `<div style="color:${pillColor}; font-weight:600;">${rep.wasReset ? '⚠️ ' : '🟢 '}${escFn(rep.titleVi)}</div>`
                + `<div style="opacity:0.9; margin-top:2px;">${escFn(rep.detailVi)}</div>`
                + `<div style="opacity:0.75; margin-top:3px;">wasDiscarded: <code>${rep.wasDiscarded ? 'true' : 'false'}</code> • nav: <code>${escFn(rep.navType)}</code> • ${escFn(heapPart)} • v9Compat: <code>${rep.v9CompatMode ? 'ON' : 'OFF'}</code></div>`;
        }

        document.getElementById('st_sb_tf_copy')?.addEventListener('click', async () => {
            const line = typeof formatTabForensicsLine === 'function' ? formatTabForensicsLine() : '';
            if (!line) return;
            const btn = document.getElementById('st_sb_tf_copy');
            const ok = await copyDiagText(line);
            if (btn) {
                btn.textContent = ok ? '✅ Đã chép!' : '⚠️ Không thể chép';
                setTimeout(() => { btn.textContent = '📋 Chép mã chẩn đoán'; }, 1800);
            }
        });
        document.getElementById('st_sb_tf_clear')?.addEventListener('click', () => {
            clearTabForensicsReport?.();
            refreshTabForensicsUi();
        });
        refreshTabForensicsUi();

        const profWarnEl = document.getElementById('st_sb_profiler_warn');
        if (profWarnEl) {
            try {
                const disabledList = window.SillyTavern?.getContext?.()?.extensionSettings?.disabledExtensions;
                const activeExt = Boolean(document.querySelector('script[src*="ST-Pipeline-Profiler"]')) || (Array.isArray(disabledList) && !disabledList.includes('third-party/ST-Pipeline-Profiler') && Boolean(/** @type {any} */ (window).__ST_PIPELINE_PROFILER__ || document.getElementById('st_profiler_drawer')));
                if (activeExt) {
                    profWarnEl.style.display = 'block';
                    profWarnEl.innerHTML = '⚠️ <b>Phát hiện <code>ST-Pipeline-Profiler</code> đang bật:</b> Tốn ~133ms+ CPU mỗi lượt chuyển thẻ. Nên tắt tạm trong Extensions khi chơi bình thường (hoặc tắt qua ST-LagFix Optimizer).';
                }
            } catch {}
        }

        let lagLogSubscribed = false;
        function refreshLagLogUi() {
            const p = window.__ST_LAG_PROFILER__;
            const statusEl = document.getElementById('st_sb_laglog_status');
            const btnsEl = document.getElementById('st_sb_laglog_btns');
            const hintEl = document.getElementById('st_sb_laglog_hint');
            if (!statusEl || !btnsEl) return;

            if (!p || typeof p.getSummary !== 'function') {
                if (hdrBadge) hdrBadge.style.display = 'none';
                btnsEl.style.display = 'none';
                if (hintEl) hintEl.style.display = 'none';
                statusEl.innerHTML = '<span style="opacity:0.75;">📡 <b>LagLog:</b> Chưa cài bộ ghi ST-LagProfiler (cài từ tool ST-LagFix Optimizer nếu cần đo nguyên nhân lag).</span>';
                return;
            }

            if (!lagLogSubscribed && typeof p.subscribe === 'function') {
                lagLogSubscribed = true;
                p.subscribe(() => refreshLagLogUi());
            }

            const enabled = p.isEnabled ? p.isEnabled() : true;
            const s = p.getSummary();
            btnsEl.style.display = 'flex';
            if (hintEl) hintEl.style.display = 'block';

            if (hdrBadge) {
                if (prefs.ultraLiteMode && !enabled) {
                    hdrBadge.style.display = 'inline-block';
                    hdrBadge.classList.remove('is-hot');
                    hdrBadge.textContent = '🥔 Siêu Đơn Giản';
                } else if (!enabled) {
                    hdrBadge.style.display = 'none';
                } else {
                    hdrBadge.style.display = 'inline-block';
                    const hot = s.realFreezeCount > 0;
                    hdrBadge.classList.toggle('is-hot', hot);
                    hdrBadge.textContent = hot
                        ? `${s.realFreezeCount} đơ (${(s.maxFreezeMs / 1000).toFixed(1)}s)`
                        : (prefs.ultraLiteMode ? '🥔 Siêu Đơn Giản • Mượt' : 'Mượt');
                }
            }

            const stateStr = !enabled
                ? '<span style="color:#94a3b8;"><b>⏸️ Đang tạm tắt ghi</b></span>'
                : (s.realFreezeCount > 0
                    ? `<span style="color:#fca5a5;"><b>🔴 ${s.realFreezeCount} đợt đơ</b> (nặng nhất ${(s.maxFreezeMs / 1000).toFixed(1)}s)</span>`
                    : `<span style="color:#6ee7b7;"><b>🟢 Mượt</b> (0 đợt đơ ≥500ms)</span>`);
            const heapStr = s.heapMB ? ` • Heap ${s.heapMB} MB` : '';
            statusEl.innerHTML = `📡 <b>LagLog v${s.version || '1.2'}:</b> ${stateStr} • ${s.slowApiCount} API chậm${heapStr}`;
            refreshPreSendUi();
        }

        function refreshPreSendUi() {
            const box = document.getElementById('st_sb_presend_box');
            if (!box) return;
            const on = prefs.preSendTracer === true;
            const traces = window.__ST_LAG_PROFILER__?.getPreSendTraces?.() || [];
            if (!on && !traces.length) {
                box.style.display = 'none';
                box.innerHTML = '';
                return;
            }
            box.style.display = 'block';
            if (!traces.length) {
                box.innerHTML = '⏱️ <b>PreSendTracer đang BẬT:</b> Hãy gửi 1 tin nhắn để xem chi tiết thời gian từng bước (không ghi nội dung chat).';
                return;
            }
            const last = traces[traces.length - 1];
            const st = last.stages || {};
            const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
            const topSc = (last.slowScripts || []).slice(0, 3).map((x) => `${x.durMs}ms ${esc(x.fn)} @ ${esc(x.url)}`).join('<br>');
            const feSec = ((Number(st.frontendMs) || Math.max(0, (Number(st.totalMs) || 0) - (Number(st.backendWait) || 0))) / 1000).toFixed(2);
            const beSec = ((Number(st.backendWait) || 0) / 1000).toFixed(2);
            const totSec = ((Number(st.totalMs) || 0) / 1000).toFixed(2);
            const tokCallersHtml = (last.tokenCallers || []).slice(0, 4).map((c) => `${esc(c.caller)} (${c.count} req / ${c.ms} ms)`).join(' • ');
            const postTok = last.postSendApis?.tokenizers;
            const postTokHtml = postTok?.count > 0
                ? `<div style="margin-top:2px;opacity:0.85;">Token chạy nền sau khi gửi (không chặn gửi): <b>${postTok.ms} ms</b> (${postTok.count} req)</div>`
                : '';
            box.innerHTML = `<div style="display:flex;justify-content:space-between;align-items:center;gap:6px;margin-bottom:3px;"><b>⏱️ Trước khi gửi (Frontend): ${feSec}s • Chờ AI (Backend): ${beSec}s</b><button type="button" class="menu_button" id="st_sb_presend_clear" style="padding:1px 7px;font-size:11px;">🧹 Xóa</button></div>`
                + `<div style="opacity:0.85;margin-bottom:2px;">Tổng lượt (${traces.length}/10): <b>${totSec}s</b></div>`
                + `<div>Lưu chat: <b>${st.saveChat} ms</b> (${last.apis?.saveChat?.count ?? 0}) • WI: <b>${st.worldinfo} ms</b> (${last.apis?.worldinfo?.count ?? 0}) • Token: <b>${st.tokenizers} ms</b> (${last.apis?.tokenizers?.count ?? 0})</div>`
                + `<div>Regex: <b>${st.regex} ms</b> • Prompt: <b>${st.promptAssembly} ms</b> • Listeners: <b>${st.listeners} ms</b></div>`
                + postTokHtml
                + (tokCallersHtml ? `<div style="margin-top:3px;opacity:0.85;">Nguồn gọi Token: ${tokCallersHtml}</div>` : '')
                + (topSc ? `<div style="margin-top:3px;opacity:0.85;">Script chậm:<br>${topSc}</div>` : '');
            document.getElementById('st_sb_presend_clear')?.addEventListener('click', () => {
                window.__ST_LAG_PROFILER__?.clearPreSendTraces?.();
                refreshPreSendUi();
            });
        }

        document.getElementById('st_sb_ll_open')?.addEventListener('click', () => {
            window.__ST_LAG_PROFILER__?.openPanel?.();
        });
        document.getElementById('st_sb_ll_download')?.addEventListener('click', () => {
            window.__ST_LAG_PROFILER__?.downloadReport?.();
        });
        document.getElementById('st_sb_ll_reset')?.addEventListener('click', () => {
            window.__ST_LAG_PROFILER__?.reset?.();
            refreshLagLogUi();
        });
        const runLagDoctorUi = () => {
            const box = document.getElementById('st_sb_lag_doctor_box');
            if (!box) return;
            const snap = window.__ST_LAG_PROFILER__?.getDiagnosisSnapshot?.() || {
                preSendTraces: window.__ST_LAG_PROFILER__?.getPreSendTraces?.() || [],
                tokenWorkerStats: typeof globalThis.__ST_V12_TOKEN_WORKER_STATS__ === 'function' ? globalThis.__ST_V12_TOKEN_WORKER_STATS__() : null,
                iframeStats: globalThis.__ST_V9_IFRAME_SCHED_STATS__ || null,
                domStats: {
                    heapMB: performance?.memory?.usedJSHeapSize ? +(performance.memory.usedJSHeapSize / 1048576).toFixed(1) : 0,
                    domCount: document.getElementsByTagName('*').length,
                    iframeCount: document.getElementsByTagName('iframe').length,
                },
            };
            const diag = analyzeLagDiagnosis({
                ...snap,
                sqliteStats: window.__ST_SQLITE_STATS__ || snap.sqliteStats || null,
                wasmStats: window.__ST_V12_WASM_BRIDGE__?.getStats?.() || snap.wasmStats || null,
            });
            box.style.display = 'block';
            box.innerHTML = renderLagDoctorHtml(diag);
        };
        document.getElementById('st_sb_lag_doctor_btn')?.addEventListener('click', runLagDoctorUi);

        /** @type {Record<string, any> | null} */
        let lastFullDiagReport = null;
        let fullDiagRunning = false;

        const fullDiagBtn = /** @type {HTMLButtonElement | null} */ (document.getElementById('st_sb_full_diag_btn'));
        fullDiagBtn?.addEventListener('click', async () => {
            if (fullDiagRunning) return;
            const statusEl = document.getElementById('st_sb_full_diag_status');
            const boxEl = document.getElementById('st_sb_full_diag_box');
            fullDiagRunning = true;
            fullDiagBtn.disabled = true;
            if (statusEl) {
                statusEl.style.display = 'block';
                statusEl.textContent = '⏳ 1/4 Đang bắt đầu chẩn đoán trình duyệt...';
            }
            try {
                const report = await runFullBrowserDiagnosis({
                    win: window,
                    doc: document,
                    prefs,
                    onProgress: (step) => {
                        if (statusEl) statusEl.textContent = `⏳ ${step}`;
                    },
                });
                lastFullDiagReport = report;
                if (statusEl) {
                    statusEl.textContent = `✅ Hoàn tất chẩn đoán — Điểm sức khỏe: ${report.score}/100`;
                }
                if (boxEl) {
                    boxEl.style.display = 'block';
                    boxEl.innerHTML = renderBrowserDoctorHtml(report);
                    const copyBtn = document.getElementById('st_sb_full_diag_copy');
                    copyBtn?.addEventListener('click', async () => {
                        if (!lastFullDiagReport?.plainText) return;
                        const ok = await copyDiagText(lastFullDiagReport.plainText);
                        if (copyBtn) {
                            copyBtn.textContent = ok ? '✅ Đã sao chép!' : '⚠️ Không thể sao chép';
                            setTimeout(() => { copyBtn.textContent = '📋 Sao chép báo cáo'; }, 1800);
                        }
                    });
                    document.getElementById('st_sb_full_diag_dl')?.addEventListener('click', () => {
                        if (!lastFullDiagReport?.plainText) return;
                        downloadDiagLog(lastFullDiagReport.plainText);
                    });
                }
            } catch (err) {
                if (statusEl) {
                    statusEl.textContent = `❌ Chẩn đoán thất bại: ${String(err?.message || err || 'Lỗi không rõ')}`;
                }
            } finally {
                fullDiagRunning = false;
                fullDiagBtn.disabled = false;
            }
        });

        let activeWiWarnMsg = '';
        let lastWiClampAt = 0;
        const escHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

        function refreshWiCacheUi(warnMsg) {
            if (typeof warnMsg === 'string') activeWiWarnMsg = warnMsg;
            const hw = getEffectiveWiHw();
            const bridge = window.__ST_WI_REGEX_CACHE__;
            const tierEl = document.getElementById('st_sb_wi_tier');
            const rangeEl = /** @type {HTMLInputElement | null} */ (document.getElementById('st_sb_wi_range'));
            const numEl = /** @type {HTMLInputElement | null} */ (document.getElementById('st_sb_wi_num'));
            const warnEl = document.getElementById('st_sb_wi_warn');
            const ramEl = document.getElementById('st_sb_wi_ram');
            if (!ramEl) return;

            if (tierEl) tierEl.textContent = `${hw.tier} • Trần an toàn: ${hw.maxSafe.toLocaleString('vi-VN')}`;
            if (rangeEl) rangeEl.max = String(hw.maxSafe);
            if (numEl) numEl.max = String(hw.maxSafe);

            const curLimit = Math.max(0, Math.min(hw.maxSafe, Number(prefs.wiRegexCacheMax ?? hw.recommended)));
            if (rangeEl && Number(rangeEl.value) !== curLimit) rangeEl.value = String(curLimit);
            if (numEl && document.activeElement !== numEl && Number(numEl.value) !== curLimit) numEl.value = String(curLimit);

            if (warnEl) {
                if (activeWiWarnMsg) {
                    warnEl.textContent = activeWiWarnMsg;
                    warnEl.classList.add('is-show');
                } else {
                    warnEl.textContent = '';
                    warnEl.classList.remove('is-show');
                }
            }

            const estMaxMB = (curLimit * 0.9) / 1024;
            const estMaxLabel = estMaxMB >= 1 ? `${estMaxMB.toFixed(2)} MB` : `${Math.round(curLimit * 0.9)} KB`;
            const heapUsedMB = performance?.memory?.usedJSHeapSize ? +(performance.memory.usedJSHeapSize / 1048576).toFixed(1) : null;
            const heapLimitMB = performance?.memory?.jsHeapSizeLimit ? Math.round(performance.memory.jsHeapSizeLimit / 1048576) : hw.heapLimitMB;

            let html = '';
            if (curLimit === 0) {
                html += `<div>• <b>Trạng thái:</b> Đang TẮT cache từ khóa (0 MB RAM thường, 0 MB VRAM — biên dịch lại mỗi lượt).</div>`;
            } else {
                let cmpPart = '';
                if (heapUsedMB && estMaxMB > 0) {
                    const pctOfTab = ((estMaxMB / Math.max(1, heapUsedMB)) * 100).toFixed(2);
                    const ratio = heapUsedMB / estMaxMB;
                    const ratioTxt = ratio >= 2 ? ` (nhẹ hơn ~${Math.round(ratio)} lần)` : '';
                    cmpPart = ` ≈ <b>${pctOfTab}%</b> RAM tab ST${ratioTxt}`;
                }
                html += `<div>• <b>Mức đặt (${curLimit.toLocaleString('vi-VN')} từ khóa):</b> tối đa ~<b>${estMaxLabel} RAM thường</b> <span style="color:#6ee7b7;">(0 MB VRAM)</span>${cmpPart}.</div>`;
            }

            if (heapUsedMB !== null) {
                const heapPct = ((heapUsedMB / Math.max(1, heapLimitMB)) * 100).toFixed(1);
                html += `<div>• <b>Tab SillyTavern hiện dùng:</b> <b>${heapUsedMB} MB</b> / trần Heap ${heapLimitMB.toLocaleString('vi-VN')} MB RAM (${heapPct}%).</div>`;
            } else {
                html += `<div>• <b>So với tab ST thông thường (~150–400 MB RAM):</b> giới hạn tối đa máy này ${hw.maxSafe.toLocaleString('vi-VN')} từ khóa (~${((hw.maxSafe * 0.9) / 1024).toFixed(1)} MB) • Đề xuất: <b>${hw.recommended.toLocaleString('vi-VN')}</b>.</div>`;
            }

            const srvRam = getServerRam();
            if (srvRam && srvRam.rssMB > 0) {
                const srvPct = ((srvRam.rssMB / Math.max(1, srvRam.budgetMB)) * 100).toFixed(1);
                const rtLabel = escHtml(srvRam.runtime || 'Node.js');
                html += `<div>• <b>Server ST (${rtLabel} / RAM thường):</b> <b>${srvRam.rssMB.toLocaleString('vi-VN')} MB</b> / trần <b>${srvRam.budgetMB.toLocaleString('vi-VN')} MB</b> (${srvPct}%) <span style="color:#6ee7b7;">— 0 MB ăn vào trình duyệt</span>.</div>`;
            }

            if (bridge && typeof bridge.getStats === 'function') {
                const st = bridge.getStats();
                const totalCalls = st.hits + st.misses;
                const hitRate = totalCalls > 0 ? Math.round((st.hits / totalCalls) * 100) : 0;
                const curLabel = st.estCurrentMB >= 1 ? `${st.estCurrentMB.toFixed(2)} MB` : `${Math.round(st.size * 0.9)} KB`;
                html += `<div>• <b>Đang lưu thực tế:</b> <b>${st.size.toLocaleString('vi-VN')} / ${st.limit.toLocaleString('vi-VN')}</b> từ khóa (~${curLabel}) • Trúng cache: <b>${st.hits.toLocaleString('vi-VN')}</b> lần${totalCalls > 0 ? ` (${hitRate}%)` : ''}.</div>`;
            } else {
                html += `<div style="color:#fcd34d;">• <b>Lưu ý:</b> Chạy lại ST-LagFix Optimizer (v1.3.1+) để bật bộ cache RegExp trong <code>world-info.js</code>.</div>`;
            }
            ramEl.innerHTML = html;
        }

        function applyWiCacheLimit(rawInput, fromTyping = false) {
            const hw = getEffectiveWiHw();
            if (fromTyping && String(rawInput ?? '').trim() === '') return;
            const parsed = Math.round(Number(rawInput));
            if (!Number.isFinite(parsed) || parsed < 0) {
                if (!fromTyping) refreshWiCacheUi();
                return;
            }
            let warn = '';
            let clampedVal = parsed;
            let wasClamped = false;
            if (parsed > hw.maxSafe) {
                clampedVal = hw.maxSafe;
                wasClamped = true;
                lastWiClampAt = Date.now();
                const safeMB = ((hw.maxSafe * 0.9) / 1024).toFixed(1);
                warn = `⚠️ Giới hạn an toàn cho tab trình duyệt trên ${hw.tier} (trần JS Heap mỗi tab ${hw.heapLimitMB.toLocaleString('vi-VN')} MB) là tối đa ${hw.maxSafe.toLocaleString('vi-VN')} từ khóa (~${safeMB} MB RAM) để tránh giật GC / nặng tab — đã tự khóa về ${hw.maxSafe.toLocaleString('vi-VN')}!`;
            } else if (!fromTyping && parsed === hw.maxSafe && activeWiWarnMsg && (Date.now() - lastWiClampAt < 5000)) {
                warn = activeWiWarnMsg;
            }
            prefs.wiRegexCacheMax = clampedVal;
            savePrefs();
            window.__ST_WI_REGEX_CACHE__?.setLimit?.(clampedVal);
            const rEl = /** @type {HTMLInputElement | null} */ (document.getElementById('st_sb_wi_range'));
            const nEl = /** @type {HTMLInputElement | null} */ (document.getElementById('st_sb_wi_num'));
            if (rEl) rEl.value = String(clampedVal);
            if (nEl && (!fromTyping || wasClamped)) nEl.value = String(clampedVal);
            refreshWiCacheUi(warn);
        }

        let lastWiScanData = null;
        let wiScanInFlight = false;

        function renderWiScanBox(res) {
            const box = document.getElementById('st_sb_wi_scan_box');
            if (!box) return;
            if (!res) {
                box.innerHTML = `<span style="opacity:0.78;">📊 Bấm <b>📊 Quét</b> để đếm tổng từ khóa của <b>Worldbook toàn cục</b> + <b>Lorebook thẻ nhân vật hiện tại</b>.</span>`;
                return;
            }
            const curLimit = Math.max(0, Number(prefs.wiRegexCacheMax ?? detectWiCacheHardware().recommended));
            const fmtBooks = (books) => {
                if (!books || !books.length) return '';
                const names = books.slice(0, 3).map((b) => escHtml(b.name)).join(', ');
                return books.length > 3 ? ` <span class="st-sb-wi-scan-books">(${names} +${books.length - 3} cuốn)</span>` : ` <span class="st-sb-wi-scan-books">(${names})</span>`;
            };
            const g = res.global;
            const c = res.card;
            const e = res.extra;
            const tot = res.total;
            const lines = [];
            lines.push(`<div>📖 <b>Worldbook toàn cục (${g.books.length} cuốn):</b> <b>${g.keys.toLocaleString('vi-VN')}</b> từ khóa (${g.enabledEntries.toLocaleString('vi-VN')} mục bật)${fmtBooks(g.books)}</div>`);
            if (res.cardName) {
                const cardLabel = c.embeddedOnly ? 'Lorebook nhúng trong thẻ' : `${c.books.length} cuốn gắn thẻ`;
                lines.push(`<div>🃏 <b>Thẻ hiện tại (${escHtml(res.cardName)} — ${cardLabel}):</b> <b>${c.keys.toLocaleString('vi-VN')}</b> từ khóa (${c.enabledEntries.toLocaleString('vi-VN')} mục bật)${fmtBooks(c.books)}</div>`);
            } else {
                lines.push(`<div>🃏 <b>Thẻ hiện tại:</b> <span style="opacity:0.75;">Chưa mở thẻ nhân vật nào (mở 1 chat rồi bấm 📊 Quét lại).</span></div>`);
            }
            if (e && e.books.length > 0) {
                lines.push(`<div>💬 <b>Chat / Persona Lorebook (${e.books.length} cuốn):</b> <b>${e.keys.toLocaleString('vi-VN')}</b> từ khóa (${e.enabledEntries.toLocaleString('vi-VN')} mục bật)${fmtBooks(e.books)}</div>`);
            }
            const estLabel = tot.estMB >= 1 ? `${tot.estMB.toFixed(2)} MB` : `${Math.round(tot.uniqueKeys * 0.9)} KB`;
            let fitHtml = '';
            if (tot.uniqueKeys === 0) {
                fitHtml = `<span style="color:#94a3b8;">(chưa bật Lorebook nào)</span>`;
            } else if (curLimit === 0) {
                fitHtml = `<span style="color:#fcd34d;">⚠️ Cache đang TẮT</span> <button type="button" class="st-sb-wi-fit-btn" data-fit="${tot.suggestedLimit}">⚡ Bật vừa đủ (${tot.suggestedLimit.toLocaleString('vi-VN')})</button>`;
            } else if (curLimit >= tot.uniqueKeys) {
                fitHtml = `<span style="color:#6ee7b7;">✅ Mức đặt ${curLimit.toLocaleString('vi-VN')} đã đủ chứa 100%!</span>`;
            } else {
                fitHtml = `<span style="color:#fcd34d;">⚠️ Thiếu (đang đặt ${curLimit.toLocaleString('vi-VN')})</span> <button type="button" class="st-sb-wi-fit-btn" data-fit="${tot.suggestedLimit}">⚡ Đặt vừa đủ (${tot.suggestedLimit.toLocaleString('vi-VN')})</button>`;
            }
            lines.push(`<div>📌 <b>Tổng cần quét mỗi lượt:</b> <b>${tot.keys.toLocaleString('vi-VN')}</b> từ khóa (<b>${tot.uniqueKeys.toLocaleString('vi-VN')}</b> duy nhất${tot.regexKeys > 0 ? `, ${tot.regexKeys.toLocaleString('vi-VN')} /regex/` : ''} • ~<b>${estLabel} RAM</b>) — ${fitHtml}</div>`);
            box.innerHTML = lines.join('');
            box.querySelector('.st-sb-wi-fit-btn')?.addEventListener('click', (ev) => {
                const targetVal = Number(/** @type {Element | null} */ (ev.currentTarget)?.getAttribute('data-fit'));
                if (Number.isFinite(targetVal) && targetVal > 0) {
                    applyWiCacheLimit(targetVal, false);
                    renderWiScanBox(lastWiScanData);
                }
            });
        }

        async function runWiKeywordScan() {
            const box = document.getElementById('st_sb_wi_scan_box');
            const bridge = window.__ST_WI_REGEX_CACHE__;
            if (!bridge || typeof bridge.scanActiveKeywords !== 'function') {
                if (box) box.innerHTML = `<span style="color:#fcd34d;">⚠️ Hãy chạy ST-LagFix Optimizer v1.4.0+ &amp; tải lại ST để bật bộ đếm từ khóa Worldbook + Lorebook thẻ.</span>`;
                return;
            }
            if (wiScanInFlight) return;
            wiScanInFlight = true;
            if (box) box.innerHTML = `<span style="opacity:0.8;">⏳ Đang đếm từ khóa Worldbook toàn cục &amp; Lorebook thẻ hiện tại...</span>`;
            try {
                lastWiScanData = await bridge.scanActiveKeywords();
                renderWiScanBox(lastWiScanData);
            } catch (err) {
                if (box) box.innerHTML = `<span style="color:#fca5a5;">❌ Không quét được từ khóa: ${escHtml(err?.message || err)}</span>`;
            } finally {
                wiScanInFlight = false;
            }
        }

        document.getElementById('st_sb_wi_help_btn')?.addEventListener('click', () => {
            const btn = document.getElementById('st_sb_wi_help_btn');
            const box = document.getElementById('st_sb_wi_help_box');
            if (!btn || !box) return;
            const open = box.classList.toggle('is-open');
            btn.classList.toggle('is-open', open);
            btn.setAttribute('aria-expanded', open ? 'true' : 'false');
            btn.textContent = open ? '✖ Đóng giải thích' : '❓ Giải thích';
        });
        document.getElementById('st_sb_wi_scan_btn')?.addEventListener('click', () => runWiKeywordScan());
        document.getElementById('st_sb_wi_range')?.addEventListener('input', (e) => { applyWiCacheLimit(/** @type {HTMLInputElement | null} */ (e.target)?.value, false); if (lastWiScanData) renderWiScanBox(lastWiScanData); });
        document.getElementById('st_sb_wi_num')?.addEventListener('change', (e) => { applyWiCacheLimit(/** @type {HTMLInputElement | null} */ (e.target)?.value, false); if (lastWiScanData) renderWiScanBox(lastWiScanData); });
        document.getElementById('st_sb_wi_num')?.addEventListener('input', (e) => { applyWiCacheLimit(/** @type {HTMLInputElement | null} */ (e.target)?.value, true); if (lastWiScanData) renderWiScanBox(lastWiScanData); });
        document.getElementById('st_sb_wi_rec')?.addEventListener('click', () => {
            const hw = getEffectiveWiHw();
            applyWiCacheLimit(hw.recommended, false);
            if (lastWiScanData) renderWiScanBox(lastWiScanData);
        });
        document.getElementById('st_sb_wi_clear')?.addEventListener('click', () => {
            window.__ST_WI_REGEX_CACHE__?.clear?.();
            refreshWiCacheUi();
        });

        const serverRamPanel = createServerRamPanelController({
            isMobileUa,
            hostRamCacheKey,
            getDetectedHostRamGB: getHostRamGB,
            setDetectedHostRamGB: setHostRamGB,
            getDetectedServerRam: getServerRam,
            setDetectedServerRam: setServerRam,
            onServerRamSynced: () => refreshWiCacheUi(),
        });
        serverRamPanel.bind();
        serverRamPanel.syncHostRam();

        wrap.querySelector('.inline-drawer-toggle')?.addEventListener('click', () => {
            queueMicrotask(() => {
                const icon = wrap.querySelector('.inline-drawer-header .inline-drawer-icon');
                const content = /** @type {HTMLElement | null} */ (wrap.querySelector('.inline-drawer-content'));
                const isOpen = icon
                    ? (icon.classList.contains('up') || icon.classList.contains('fa-circle-chevron-up'))
                    : Boolean(content && content.style.display !== 'none' && getComputedStyle(content).display !== 'none');
                if (!isOpen) return;
                refreshLagLogUi();
                refreshWiCacheUi();
                serverRamPanel.refreshServerRamUi();
                refreshTabForensicsUi();
                localExtFilterHandle?.refresh?.().catch(() => {});
                serverRamPanel.syncHostRam();
                runWiKeywordScan();
                if (!serverRamPanel.hasScanData()) serverRamPanel.runServerRamScan();
            });
        });
        renderWiScanBox(null);
        window.addEventListener('st-lag-profiler-ready', refreshLagLogUi);
        window.addEventListener('st-wi-cache-ready', () => {
            const gb = getHostRamGB();
            if (gb && isLoopbackHostname(typeof location !== 'undefined' ? location.hostname : '')) {
                window.__ST_WI_REGEX_CACHE__?.setHostRamGB?.(gb);
            }
            syncThinWiCacheCap();
            refreshWiCacheUi();
        });

        document.getElementById('st_sb_ul_toggle')?.addEventListener('click', () => {
            setUltraLiteMode(!prefs.ultraLiteMode, { syncStSettings: true });
        });

        refreshFn = (msgText = '') => {
            const box = document.getElementById('st_sb_ultralite_box');
            const pill = document.getElementById('st_sb_ul_pill');
            const btn = document.getElementById('st_sb_ul_toggle');
            const msgEl = document.getElementById('st_sb_ul_msg');
            if (box) box.classList.toggle('is-active', !!prefs.ultraLiteMode);
            if (pill) {
                pill.classList.toggle('is-on', !!prefs.ultraLiteMode);
                pill.textContent = prefs.ultraLiteMode ? '🟢 ĐANG BẬT' : '⚪ ĐANG TẮT';
            }
            if (btn) btn.textContent = prefs.ultraLiteMode ? '🔌 Tắt Chế Độ Siêu Đơn Giản' : '🥔 Bật Chế Độ Siêu Đơn Giản';
            if (msgEl && msgText) {
                msgEl.textContent = msgText;
                msgEl.style.display = 'block';
            }
            const syncCb = (id, val) => { const el = /** @type {HTMLInputElement | null} */ (document.getElementById(id)); if (el) el.checked = !!val; };
            syncCb('st_sb_cv_auto', prefs.contentVisibility);
            syncCb('st_sb_smooth_gpu', prefs.smoothGpuBoost !== false);
            syncCb('st_sb_charlist_boost', prefs.charListBoost);
            syncCb('st_sb_regex_boost', prefs.regexEditorBoost);
            syncCb('st_sb_wb_ui', prefs.worldbookUiBoost);
            syncCb('st_sb_lazy_iframe', prefs.lazyIframes);
            syncCb('st_sb_offscreen_dehyd', prefs.offscreenDehydration !== false);
            syncCb('st_sb_gpu_lite', prefs.gpuLiteMode);
            syncCb('st_sb_compute_worker', prefs.computeWorker !== false);
            syncCb('st_sb_worker_tokenizer', prefs.workerTokenizer !== false && !prefs.ultraLiteMode);
            syncCb('st_sb_console_guard', prefs.consoleLogGuard !== false);
            syncCb('st_sb_tab_ram_warn', prefs.tabRamWarn !== false);
            syncCb('st_sb_v9_compat', prefs.v9CompatMode);
            syncCb('st_sb_lag_enabled', prefs.lagProfilerEnabled === true);
            syncCb('st_sb_presend_tracer', prefs.preSendTracer === true);
            syncCb('st_sb_hide_floating_widgets', syncHideFloatingWidgetsFromStorage());
            refreshIosThinUi();
            refreshImgProxyUi();
            refreshScrollWarnUi();
            refreshLagLogUi();
            refreshPreSendUi();
            refreshWiCacheUi();
            refreshTabForensicsUi();
        };

        const gb = getHostRamGB();
        if (gb && isLoopbackHostname(typeof location !== 'undefined' ? location.hostname : '')) {
            window.__ST_WI_REGEX_CACHE__?.setHostRamGB?.(gb);
        }
        syncThinWiCacheCap();
        updateStatsUi();
        refreshFn();
        return true;
    }

    return {
        mountNativeDrawer,
        refreshDrawerAllUi: (msgText = '') => refreshFn?.(msgText),
    };
}

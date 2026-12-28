// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
import { createServerRamPanelController } from './server-ram-panel.js';
import { analyzeLagDiagnosis, renderLagDoctorHtml } from './lag-doctor.js';
import {
    runFullBrowserDiagnosis,
    renderBrowserDoctorHtml,
    readCachedDiagScore,
    writeCachedDiagScore,
} from './browser-doctor.js';
import {
    applyLazyChatMedia,
    isIosThinActive,
    rewriteBackgroundElementProxy,
    shouldEnableDisplayImageProxy,
} from './chat-viewport.js';
import { createLanQrModal, mountInStLanQrWidget } from './qr-lan-widget.js';
import { isLoopbackHostname, normalizeIosThinClientMode } from './ios-thin-client.js';
import { mountLocalExtFilterPanel, mountMobileSuperOptControls } from './local-ext-filter.js';
import { createFloatingDockController, readFloatingDockConfig } from './floating-dock.js';
import { buildWidgetPreviewEl } from './widget-icon-preview.js';
import { mountBrowserCacheManager } from './browser-cache-manager.js';
import { createDockElementPicker } from './dock-picker.js';
import { createControlCenterShell, CONTROL_CENTER_TAB_IDS } from './control-center.js';
import { applyThemeToElement, createUiThemeStudio } from './theme-studio.js';

const SVG_LIGHTNING = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>';
const SVG_CROSSHAIR = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="7"/><line x1="12" y1="2" x2="12" y2="5"/><line x1="12" y1="19" x2="12" y2="22"/><line x1="2" y1="12" x2="5" y2="12"/><line x1="19" y1="12" x2="22" y2="12"/></svg>';
const SVG_SHIELD_LITE = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="M9.5 12l1.8 1.8L15 10"/></svg>';
const SVG_QR = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3z"/><path d="M20 14v.01"/><path d="M14 20h.01"/><path d="M18 18h3v3h-3z"/></svg>';
const SVG_TAB_OVERVIEW = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/></svg>';
const SVG_TAB_DOCK = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>';
const SVG_TAB_MOBILE = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="2" width="14" height="20" rx="2"/><line x1="12" y1="18" x2="12.01" y2="18"/></svg>';
const SVG_TAB_RENDER = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/></svg>';
const SVG_TAB_RAM = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M21 12c0 1.66-4 3-9 3s-9-1.34-9-3"/><path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5"/></svg>';
const SVG_TAB_ADVANCED = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/></svg>';

const HEALTH_TONE_CLASSES = ['is-ok', 'is-warn', 'is-danger', 'is-idle'];
const RING_CIRCUMFERENCE = 213.63;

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

/** @param {number} n */
function pad2(n) {
    return String(n).padStart(2, '0');
}

/** @param {string} text */
function downloadDiagLog(text) {
    const now = new Date();
    const stamp = `${now.getFullYear()}${pad2(now.getMonth() + 1)}${pad2(now.getDate())}-${pad2(now.getHours())}${pad2(now.getMinutes())}${pad2(now.getSeconds())}`;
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
 * @returns {Storage | null}
 */
function getSafeSessionStorage() {
    try {
        if (typeof globalThis.sessionStorage !== 'undefined') return globalThis.sessionStorage;
        if (typeof window !== 'undefined' && typeof window.sessionStorage !== 'undefined') return window.sessionStorage;
        return null;
    } catch {
        return null;
    }
}

/**
 * @returns {string}
 */
function getActiveHostname() {
    try {
        if (typeof window !== 'undefined' && typeof window?.location?.hostname === 'string') {
            return window.location.hostname;
        }
        if (typeof location !== 'undefined' && typeof location.hostname === 'string') {
            return location.hostname;
        }
    } catch {}
    return '';
}

/**
 * Resolves the target mode for the compact drawer's quick Thin-Client toggle.
 * @param {boolean} checked
 * @param {{ isMobileUa?: boolean, hostname?: string }} [opts]
 * @returns {'auto' | 'standard' | 'off'}
 */
export function resolveQuickThinToggleTarget(checked, opts = {}) {
    if (!checked) return 'off';
    const isMob = Boolean(opts?.isMobileUa);
    const host = opts?.hostname !== undefined ? String(opts.hostname || '') : getActiveHostname();
    if (isMob || !isLoopbackHostname(host)) return 'auto';
    return 'standard';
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
 * @param {any} val
 * @returns {string}
 */
function escHtml(val) {
    return String(val ?? '').replace(/[&<>"']/g, (c) => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
    }[c] || c));
}

/**
 * @param {any} el
 * @param {string} name
 * @param {string} value
 */
function safeSetAttr(el, name, value) {
    try {
        if (typeof el?.setAttribute === 'function') el.setAttribute(name, value);
    } catch {}
}

/** @param {string} msg */
function showCustomExcludeMsg(msg) {
    const el = document.getElementById('st_sb_dock_custom_exclude_msg');
    if (!el) return;
    if (!msg) {
        el.style.display = 'none';
        el.textContent = '';
        return;
    }
    el.style.display = 'block';
    el.textContent = msg;
}

/** @param {string} msg */
function showDockPickerMsg(msg) {
    const el = document.getElementById('st_sb_dock_picker_msg');
    if (!el) return;
    if (!msg) {
        el.style.display = 'none';
        el.textContent = '';
        return;
    }
    el.style.display = 'block';
    el.textContent = String(msg);
}

/** @param {boolean} active */
function setQuickPickerActiveUi(active) {
    const btn = document.getElementById('st_sb_quick_picker_btn');
    const dot = document.getElementById('st_sb_quick_picker_dot');
    if (btn) btn.classList?.toggle?.('is-active', Boolean(active));
    if (dot) dot.classList?.toggle?.('is-on', Boolean(active));
}

/** @param {any} node */
function clearHealthToneClasses(node) {
    if (!node) return;
    for (const cls of HEALTH_TONE_CLASSES) node.classList?.remove?.(cls);
}

/**
 * @param {string} id
 * @param {boolean} active
 */
function setSegButtonActive(id, active) {
    const btn = document.getElementById(id);
    if (!btn) return;
    btn.classList?.toggle?.('is-active', active);
    safeSetAttr(btn, 'aria-pressed', active ? 'true' : 'false');
}

/** @param {boolean} checked */
function syncHideCbUi(checked) {
    const hideEl = /** @type {HTMLInputElement | null} */ (document.getElementById('st_sb_hide_floating_widgets'));
    if (hideEl) hideEl.checked = Boolean(checked);
}

/**
 * @param {string} id
 * @param {unknown} val
 */
function syncCheckboxChecked(id, val) {
    const el = /** @type {HTMLInputElement | null} */ (document.getElementById(id));
    if (el) el.checked = Boolean(val);
}

function runLagDoctorUi() {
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
}

/** @param {Array<{ name: string }> | null | undefined} books */
function fmtWiScanBooks(books) {
    if (!books || !books.length) return '';
    const names = books.slice(0, 3).map((b) => escHtml(b.name)).join(', ');
    return books.length > 3 ? ` <span class="st-sb-wi-scan-books">(${names} +${books.length - 3} cuốn)</span>` : ` <span class="st-sb-wi-scan-books">(${names})</span>`;
}

/**
 * Creates the native SillyTavern settings drawer & Control Center UI controller for ST-SpeedBoost.
 * @param {Record<string, any>} [handle]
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
    /** @type {ReturnType<typeof createControlCenterShell> | null} */
    let controlCenter = null;
    /** @type {ReturnType<typeof createFloatingDockController> | null} */
    let floatingDock = null;
    /** @type {ReturnType<typeof createDockElementPicker> | null} */
    let dockPicker = null;
    /** @type {ReturnType<typeof createUiThemeStudio> | null} */
    let themeStudio = null;
    /** @type {ReturnType<typeof mountLocalExtFilterPanel> | null} */
    let localExtFilterHandle = null;
    /** @type {ReturnType<typeof mountMobileSuperOptControls> | null} */
    let mobileSuperOptHandle = null;
    /** @type {ReturnType<typeof mountBrowserCacheManager> | null} */
    let browserCacheManagerHandle = null;
    /** @type {ReturnType<typeof mountInStLanQrWidget> | null} */
    let lanQrHandle = null;
    /** @type {ReturnType<typeof createLanQrModal> | null} */
    let lanQrModal = null;
    /** @type {(() => void) | null} */
    let cleanupFn = null;
    let pickerReopenDockTab = false;
    /** @type {any} */
    let pickerOpenerEl = null;

    const syncLanQrModalTheme = () => {
        if (!themeStudio) return;
        const qrBackdrop = document.getElementById('st_sb_lan_qr_modal_backdrop');
        if (qrBackdrop) {
            applyThemeToElement(qrBackdrop, themeStudio.getConfig(), { isDock: false });
        }
    };

    const syncDockPickerTheme = () => {
        if (!themeStudio) return;
        const pickerRoot = document.getElementById('st_sb_dock_picker_root');
        if (pickerRoot) {
            applyThemeToElement(pickerRoot, themeStudio.getConfig(), { isDock: true });
        }
    };

    const openLanQrModal = async () => {
        if (!lanQrModal) {
            lanQrModal = createLanQrModal({
                doc: document,
                win: window,
                nav: typeof navigator !== 'undefined' ? navigator : window?.navigator,
                fetchFn: (input, init) => fetch(input, init),
                onStateChange: () => syncLanQrModalTheme(),
            });
        }
        await lanQrModal.open();
        syncLanQrModalTheme();
    };

    /** @param {boolean} shouldRefreshExisting */
    const ensureLocalExtFilterMounted = (shouldRefreshExisting) => {
        if (!localExtFilterHandle) {
            const root = document.getElementById('st_sb_local_ext_filter_root');
            if (root) {
                try {
                    localExtFilterHandle = mountLocalExtFilterPanel(root);
                } catch {}
            }
        } else if (shouldRefreshExisting) {
            localExtFilterHandle.refresh?.().catch(() => {});
        }
        if (!mobileSuperOptHandle) {
            const superOptRoot = document.getElementById('st_sb_mobile_super_opt_root');
            if (superOptRoot) {
                try {
                    mobileSuperOptHandle = mountMobileSuperOptControls(superOptRoot, {
                        storage: getSafeLocalStorage(),
                        globalScope: globalThis,
                    });
                } catch {}
            }
        } else if (shouldRefreshExisting) {
            mobileSuperOptHandle.refresh?.();
        }
    };

    const detectMobileDockEnv = () => {
        if (isMobileUa) return true;
        try {
            if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
                return Boolean(window.matchMedia('(pointer: coarse)')?.matches);
            }
        } catch {}
        return false;
    };

    const syncHideFloatingWidgetsFromStorage = () => {
        const storage = getSafeLocalStorage();
        const host = getActiveHostname();
        const dockCfg = readFloatingDockConfig(storage, {
            isMobile: detectMobileDockEnv(),
            isLan: Boolean(host) && !isLoopbackHostname(host),
        });
        let enabled = readHideFloatingWidgetsPref(prefs, storage);
        if (dockCfg.enabled && enabled) {
            applyHideFloatingWidgetsPref(false, prefs, document, storage);
            enabled = false;
        } else {
            if (prefs && typeof prefs === 'object') prefs.hideFloatingWidgets = enabled;
            try {
                document?.documentElement?.classList?.toggle?.('st-hide-floating-widgets', enabled);
            } catch {}
        }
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
        const isLoopbackHost = isLoopbackHostname(getActiveHostname());
        const wiCacheHw = getEffectiveWiHw();
        const resolvedVersion = String(
            env?.toolVersion
            || (typeof globalThis !== 'undefined' ? globalThis.__ST_SB_LOADED_VERSION__ : '')
            || '',
        ).trim();
        const versionLabel = resolvedVersion
            ? (resolvedVersion.startsWith('v') ? resolvedVersion : `v${resolvedVersion}`)
            : '';

        const wrap = document.createElement('div');
        wrap.id = 'st_speedboost_drawer';
        wrap.className = 'extension_container';
        wrap.innerHTML = `
          <div class="inline-drawer">
            <div class="inline-drawer-toggle inline-drawer-header">
              <b>⚡ ST-SpeedBoost</b>
              <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
            </div>
            <div class="inline-drawer-content">
              <div class="st-speedboost-box st-cc-summary">
                <div class="st-cc-summary-head">
                  <div class="st-cc-summary-left">
                    <span class="st-cc-summary-meta" id="st_sb_summary_mode">Chế độ: PC Tiêu chuẩn</span>
                    <span class="st-cc-health-meter" aria-hidden="true"><span class="st-cc-health-meter-fill is-idle" id="st_sb_summary_bar_fill" style="width:0%;"></span></span>
                    <span class="st-cc-summary-ver" id="st_sb_summary_ver"${versionLabel ? '' : ' style="display:none;"'}>${escHtml(versionLabel)}</span>
                  </div>
                  <button type="button" class="st-cc-health-badge is-idle st-sb-tip st-sb-tip--right st-sb-tip--bottom" id="st_sb_summary_health" data-tip="Chạm để mở Trung Tâm và chạy Chẩn Đoán Tổng Thể 1 chạm (~2.5 giây)." title="Chạm để mở Trung Tâm và chạy Chẩn Đoán Tổng Thể 1 chạm (~2.5 giây).">Chưa đo</button>
                </div>

                <div class="st-cc-mobile-banner" id="st_sb_mobile_dock_banner" style="display:none;">
                  <span class="st-cc-mobile-banner-text" id="st_sb_mobile_dock_banner_text">Phát hiện nhiều nút nổi đang che khung đọc.</span>
                  <div class="st-cc-mobile-banner-actions">
                    <button type="button" class="st-cc-btn-primary" id="st_sb_mobile_dock_enable_btn">Bật Gom Ngay</button>
                    <button type="button" class="st-cc-btn-ghost" id="st_sb_mobile_dock_dismiss_btn">Ẩn</button>
                  </div>
                </div>

                <div class="st-cc-quick-list st-cc-bento-grid">
                  <label class="st-cc-quick-row st-cc-bento-tile st-cc-bento-tile--main st-sb-tip st-sb-tip--left" for="st_sb_quick_dock" id="st_sb_quick_dock_tile" data-tip="Gom gọn các nút nổi extension bên thứ 3 vào 1 khay kéo gọn mà giữ 100% chức năng gốc (chỉ lưu localStorage)." title="Gom gọn các nút nổi extension bên thứ 3 vào 1 khay kéo gọn mà giữ 100% chức năng gốc (chỉ lưu localStorage).">
                    <input type="checkbox" id="st_sb_quick_dock" class="st-cc-sr-check" />
                    <span class="st-cc-bento-top">
                      <span class="st-cc-bento-icon" aria-hidden="true">${SVG_TAB_DOCK}</span>
                      <span class="st-cc-bento-pill" id="st_sb_quick_dock_badge">Tắt</span>
                    </span>
                    <span class="st-cc-bento-body">
                      <span class="st-cc-quick-title">Bộ Gom Nút Nổi</span>
                      <span class="st-cc-quick-sub" id="st_sb_quick_dock_sub">Đang tắt • Giữ nút nổi gốc</span>
                    </span>
                  </label>

                  <div class="st-cc-bento-stack">
                    <button type="button" id="st_sb_quick_picker_btn" class="st-cc-bento-tile st-cc-bento-tile--sub st-sb-tip st-sb-tip--right" data-tip="Chạm trực tiếp vào nút nổi bất kỳ trên màn hình để giữ nổi (loại trừ) hoặc gom vào khay ngay lập tức." title="Chạm trực tiếp vào nút nổi bất kỳ trên màn hình để giữ nổi (loại trừ) hoặc gom vào khay ngay lập tức.">
                      <span class="st-cc-bento-sub-head">
                        <span class="st-cc-bento-icon" aria-hidden="true">${SVG_CROSSHAIR}</span>
                        <span class="st-cc-bento-dot" id="st_sb_quick_picker_dot" aria-hidden="true"></span>
                      </span>
                      <span class="st-cc-bento-body">
                        <span class="st-cc-quick-title">Chọn Nút Nổi</span>
                        <span class="st-cc-quick-sub">Chạm để loại trừ / gom</span>
                      </span>
                    </button>

                    <label class="st-cc-quick-row st-cc-bento-tile st-cc-bento-tile--sub st-sb-tip st-sb-tip--right ${prefs.ultraLiteMode ? 'is-active' : ''}" for="st_sb_quick_ultralite" id="st_sb_quick_ultralite_tile" data-tip="Cứu lag 1 chạm cho máy yếu (4–8 GB RAM): giới hạn 12 tin/chat, Render Depth = 1, tắt hiệu ứng nặng. Tắt đi sẽ khôi phục 100% cài đặt cũ." title="Cứu lag 1 chạm cho máy yếu (4–8 GB RAM): giới hạn 12 tin/chat, Render Depth = 1, tắt hiệu ứng nặng. Tắt đi sẽ khôi phục 100% cài đặt cũ.">
                      <input type="checkbox" id="st_sb_quick_ultralite" class="st-cc-sr-check" ${prefs.ultraLiteMode ? 'checked' : ''} />
                      <span class="st-cc-bento-sub-head">
                        <span class="st-cc-bento-icon" aria-hidden="true">${SVG_SHIELD_LITE}</span>
                        <span class="st-cc-bento-dot ${prefs.ultraLiteMode ? 'is-on' : ''}" id="st_sb_quick_ultralite_dot" aria-hidden="true"></span>
                      </span>
                      <span class="st-cc-bento-body">
                        <span class="st-cc-quick-title">Siêu Đơn Giản</span>
                        <span class="st-cc-quick-sub" id="st_sb_quick_ultralite_sub">${prefs.ultraLiteMode ? 'Đang bật • 12 tin' : 'Cứu lag 1 chạm'}</span>
                      </span>
                    </label>
                  </div>
                </div>

                <div class="st-cc-cta-row">
                  <button type="button" class="st-cc-open-cta st-sb-tip st-sb-tip--left" id="st_sb_open_center_btn" data-tip="Mở bảng đầy đủ 6 nhóm tùy chọn ST-LagFix: Chẩn đoán, Nút nổi, Di động LAN, Hiển thị, RAM/Cache và Log." title="Mở bảng đầy đủ 6 nhóm tùy chọn ST-LagFix: Chẩn đoán, Nút nổi, Di động LAN, Hiển thị, RAM/Cache và Log.">
                    ${SVG_LIGHTNING}
                    <span>Trung Tâm Điều Khiển</span>
                  </button>
                  ${isLoopbackHost ? `<button type="button" class="st-cc-qr-btn st-sb-tip" id="st_sb_open_qr_modal_btn" data-tip="Hiện mã QR mở trực tiếp SillyTavern qua Wi-Fi LAN trên iPhone &amp; Android." title="Hiện mã QR mở trực tiếp SillyTavern qua Wi-Fi LAN trên iPhone &amp; Android.">
                    ${SVG_QR}
                    <span>QR LAN</span>
                  </button>` : ''}
                </div>
              </div>
            </div>
          </div>
        `;
        container.appendChild(wrap);

        const overviewTabHtml = `
          <div class="st-cc-bento-hero">
            <div class="st-cc-card st-cc-bento-card st-cc-bento-diag st-sb-fulldiag" id="st_sb_full_diag_wrap">
              <div class="st-cc-bento-diag-head">
                <div class="st-cc-ring-wrap" aria-hidden="true">
                  <svg class="st-cc-ring-svg" viewBox="0 0 80 80" width="76" height="76">
                    <circle class="st-cc-ring-track" cx="40" cy="40" r="34" fill="none" stroke-width="6"></circle>
                    <circle class="st-cc-ring-prog is-idle" id="st_sb_cc_ring_prog" cx="40" cy="40" r="34" fill="none" stroke-width="6" stroke-linecap="round" stroke-dasharray="${RING_CIRCUMFERENCE}" stroke-dashoffset="${RING_CIRCUMFERENCE}"></circle>
                  </svg>
                  <span class="st-cc-ring-val" id="st_sb_cc_ring_val">--</span>
                </div>
                <div class="st-cc-bento-diag-head-text">
                  <h3 class="st-cc-card-title">Chẩn Đoán Tổng Thể Trình Duyệt</h3>
                  <div class="st-cc-card-desc">Đo nhanh ~2.5 giây: GPU, FPS thực tế, script LoAF gây khựng, DOM/&lt;iframe&gt; &amp; RAM (100% cục bộ).</div>
                </div>
              </div>
              <div class="st-cc-bento-actions">
                <button type="button" class="st-cc-btn-primary st-cc-btn-full" id="st_sb_full_diag_btn">Chẩn Đoán Tổng Thể Trình Duyệt (1-Click)</button>
              </div>
              <div class="st-cc-kpi-row" aria-label="Thông số trực tiếp">
                <div class="st-cc-kpi">
                  <span class="st-cc-kpi-label">FPS</span>
                  <strong class="st-cc-kpi-val" id="st_sb_cc_kpi_fps">--</strong>
                </div>
                <div class="st-cc-kpi">
                  <span class="st-cc-kpi-label">DOM</span>
                  <strong class="st-cc-kpi-val" id="st_sb_cc_kpi_dom">--</strong>
                </div>
                <div class="st-cc-kpi">
                  <span class="st-cc-kpi-label">Heap</span>
                  <strong class="st-cc-kpi-val" id="st_sb_cc_kpi_heap">--</strong>
                </div>
              </div>
              <div id="st_sb_full_diag_status" style="display:none; font-size:12px; color:#bae6fd;"></div>
              <div id="st_sb_full_diag_box" style="display:none; padding:8px 9px; border-radius:6px; background:rgba(15,23,42,0.58); border:1px solid rgba(148,163,184,0.3); font-size:11.5px; line-height:1.45;"></div>
              <div class="st-cc-help-grid">
                <div class="st-cc-help-row"><strong>Tác dụng:</strong><span>Đo nhanh ~2.5 giây: GPU, hiệu ứng CSS mờ/mask, FPS đứng yên &amp; cuộn thực tế, script LoAF gây khựng, DOM/&lt;iframe&gt;, RAM &amp; kiểm tra tab cũ.</span></div>
                <div class="st-cc-help-row"><strong>Khi nào nên dùng:</strong><span>Khi thấy SillyTavern giật, lag hoặc muốn gửi báo cáo kỹ thuật gọn sạch (100% không đọc nội dung chat, prompt hay API key).</span></div>
                <div class="st-cc-help-row"><strong>Ảnh hưởng giao diện:</strong><span>Không thay đổi giao diện hay cài đặt chat của bạn.</span></div>
              </div>
            </div>

            <div class="st-cc-card st-cc-bento-card st-cc-bento-ultralite st-sb-ultralite ${prefs.ultraLiteMode ? 'is-active' : ''}" id="st_sb_ultralite_box">
              <div class="st-sb-ultralite-head">
                <h3 class="st-cc-card-title">Chế Độ Siêu Đơn Giản (Máy Cực Yếu: 4–8 GB RAM)</h3>
                <span class="st-sb-ul-pill ${prefs.ultraLiteMode ? 'is-on' : ''}" id="st_sb_ul_pill">${prefs.ultraLiteMode ? 'ĐANG BẬT' : 'ĐANG TẮT'}</span>
              </div>
              <div class="st-cc-help-grid">
                <div class="st-cc-help-row"><strong>Tác dụng:</strong><span>Giới hạn <b>12 tin/chat</b>, <b>Render Depth = 1</b>, giữ <b>1 &lt;iframe&gt; mới nhất</b> và tắt <code>EjsTemplate.compile_workers</code> chống treo 0% CPU.</span></div>
                <div class="st-cc-help-row"><strong>Khi nào nên bật:</strong><span>Máy RAM 4–8 GB hoặc thẻ nhân vật có quá nhiều &lt;iframe&gt;/animation gây đứng tab.</span></div>
                <div class="st-cc-help-row"><strong>Ảnh hưởng giao diện:</strong><span>Bỏ ảnh nền nặng (giữ màu rìa 2 bên chính văn) và tắt animation; tắt đi sẽ khôi phục 100% cài đặt cũ.</span></div>
              </div>
              <div class="st-sb-ultralite-actions">
                <button type="button" class="st-cc-btn-primary st-cc-btn-full st-sb-ul-toggle" id="st_sb_ul_toggle">${prefs.ultraLiteMode ? 'Tắt Chế Độ Siêu Đơn Giản' : 'Bật Chế Độ Siêu Đơn Giản'}</button>
              </div>
              <div class="st-sb-ul-msg" id="st_sb_ul_msg" style="display:none;"></div>
            </div>
          </div>

          <div class="st-sb-scroll-warn" id="st_sb_scroll_warn_box" style="display:none;">
            <div class="st-sb-scroll-warn-text" id="st_sb_scroll_warn_text"></div>
            <button type="button" class="st-cc-btn-primary st-sb-scroll-restore-btn" id="st_sb_restore_scroll_btn">Bật lại cấu hình mượt mặc định</button>
          </div>
          <div id="st_sb_profiler_warn" style="display:none; margin:4px 0; padding:8px 10px; border-radius:8px; background:rgba(245,158,11,0.14); border:1px solid rgba(245,158,11,0.4); font-size:12px; color:#fde68a;"></div>

          <div class="st-cc-card">
            <div class="st-cc-card-head">
              <h3 class="st-cc-card-title">Thống Kê Trực Tiếp &amp; Khám Nhanh</h3>
              <button type="button" class="st-cc-btn-ghost" id="st_sb_lag_doctor_btn">Khám Nhanh Thủ Phạm Lag</button>
            </div>
            <div class="st-speedboost-stats" id="st-speedboost-stats"></div>
            <div id="st_sb_lag_doctor_box" style="display:none; margin-top:4px; padding:8px 10px; border-radius:8px; background:rgba(15,23,42,0.55); border:1px solid rgba(148,163,184,0.28); font-size:11.5px; line-height:1.45;"></div>
          </div>
        `;

        const dockTabHtml = `
          <div class="st-cc-card">
            <div class="st-cc-card-head">
              <h3 class="st-cc-card-title">Bộ Gom Nút Nổi Tiện Ích</h3>
              <label class="st-cc-switch" aria-label="Bật hoặc tắt Bộ Gom Nút Nổi">
                <input type="checkbox" id="st_sb_dock_enabled" />
                <span class="st-cc-switch-slider"></span>
              </label>
            </div>
            <div class="st-cc-help-grid">
              <div class="st-cc-help-row"><strong>Tác dụng:</strong><span>Gom gọn các nút nổi bên thứ 3 vào một khay mở ra khi cần mà giữ nguyên 100% node DOM và sự kiện gốc.</span></div>
              <div class="st-cc-help-row"><strong>Khi nào nên bật:</strong><span>Khi dùng nhiều extension trên điện thoại hoặc PC có 3+ nút nổi che chữ khung chat.</span></div>
              <div class="st-cc-help-row"><strong>Ảnh hưởng giao diện:</strong><span>Ẩn tạm các nút nổi rải rác vào 1 nút FAB / tay cầm mép màn hình (chỉ lưu cục bộ trong <code>localStorage</code>).</span></div>
            </div>

            <div class="st-cc-row">
              <span class="st-cc-row-label">Kiểu hiển thị</span>
              <div class="st-cc-seg-group" role="group" aria-label="Kiểu hiển thị Bộ Gom Nút Nổi">
                <button type="button" class="st-cc-seg-btn" id="st_sb_dock_style_fab" aria-pressed="false">Nút Tròn FAB</button>
                <button type="button" class="st-cc-seg-btn" id="st_sb_dock_style_handle" aria-pressed="false">Tay Cầm Mép</button>
              </div>
            </div>

            <div class="st-cc-row">
              <span class="st-cc-row-label">Vị trí mép màn hình (Khuyên dùng Mép Phải trên iOS để tránh đụng vuốt quay lại)</span>
              <div class="st-cc-seg-group" role="group" aria-label="Chọn mép màn hình">
                <button type="button" class="st-cc-seg-btn" id="st_sb_dock_edge_left" aria-pressed="false">Mép Trái</button>
                <button type="button" class="st-cc-seg-btn" id="st_sb_dock_edge_right" aria-pressed="false">Mép Phải</button>
              </div>
            </div>

            <div class="st-cc-row">
              <span class="st-cc-row-label">Độ cao theo mép dọc: <strong id="st_sb_dock_y_val">56%</strong></span>
              <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap; flex:1; justify-content:flex-end;">
                <button type="button" class="st-cc-btn-ghost" id="st_sb_dock_y_up">Lên (-5%)</button>
                <input type="range" id="st_sb_dock_y_range" min="12" max="82" step="1" value="56" style="flex:1; min-width:110px; max-width:220px;" />
                <button type="button" class="st-cc-btn-ghost" id="st_sb_dock_y_down">Xuống (+5%)</button>
              </div>
            </div>

            <label class="st-cc-row" for="st_sb_dock_keep_open" style="cursor:pointer;">
              <span class="st-cc-row-label">Giữ ngăn mở sau khi bấm icon (mặc định tự thu gọn sau khi chạm)</span>
              <span class="st-cc-switch">
                <input type="checkbox" id="st_sb_dock_keep_open" />
                <span class="st-cc-switch-slider"></span>
              </span>
            </label>

            <div class="st-cc-row">
              <span class="st-cc-card-desc">Bấm quét lại nếu có extension bên thứ 3 tải trễ sau khi đổi thẻ nhân vật.</span>
              <button type="button" class="st-cc-btn-ghost" id="st_sb_dock_rescan">Quét lại nút nổi</button>
            </div>
          </div>

          <div class="st-cc-card" id="st_sb_theme_studio_mount"></div>

          <div class="st-cc-card">
            <div class="st-cc-card-head">
              <h3 class="st-cc-card-title">Danh sách loại trừ (Không gom)</h3>
              <div class="st-cc-card-head-actions">
                <button type="button" class="st-cc-btn-primary" id="st_sb_dock_picker_btn">${SVG_CROSSHAIR}<span>Chọn nút trên màn hình</span></button>
                <button type="button" class="st-cc-btn-danger" id="st_sb_dock_reset_excluded">Đặt lại loại trừ</button>
              </div>
            </div>
            <div class="st-cc-card-desc">Bấm <b>Chọn nút trên màn hình</b> để chạm trực tiếp nút nổi cần giữ riêng/gom vào khay, bấm 1 chạm ở danh sách bên dưới, hoặc nhập thủ công <code>#id</code>, <code>.class</code> hay tên nút để tự loại trừ cả các nút tải trễ.</div>
            <div class="st-cc-card-desc st-cc-picker-msg" id="st_sb_dock_picker_msg" style="display:none;"></div>

            <div class="st-cc-exclude-list" id="st_sb_dock_widget_list"></div>

            <div class="st-cc-input-row">
              <input type="text" class="st-cc-input" id="st_sb_dock_custom_exclude_input" placeholder="Nhập #id, .class hoặc tên nút (vd: #pg-quota, .my-fab, Quota)..." />
              <button type="button" class="st-cc-btn-primary" id="st_sb_dock_custom_exclude_add">Thêm vào loại trừ</button>
            </div>
            <div class="st-cc-card-desc" id="st_sb_dock_custom_exclude_msg" style="display:none;"></div>
            <div class="st-cc-exclude-tags" id="st_sb_dock_excluded_tags"></div>
          </div>

          <div class="st-cc-card">
            <div class="st-cc-card-head">
              <h3 class="st-cc-card-title">Chế độ ẩn toàn bộ (Tùy chọn cũ)</h3>
            </div>
            <label class="st-speedboost-row">
              <input type="checkbox" id="st_sb_hide_floating_widgets" ${initHideFloatingWidgets ? 'checked' : ''} />
              <span>
                <b>Thu gọn nút nổi ngoài khi đọc</b>
                <span class="st-speedboost-hint">Ẩn hoàn toàn các nút/linh vật nổi trang trí bên ngoài khung chat trên thiết bị này (loại trừ lẫn nhau với Bộ Gom Nút Nổi: bật mục này sẽ tự tắt Bộ Gom và ngược lại; chỉ lưu <code>localStorage</code>, không sửa <code>settings.json</code>).</span>
              </span>
            </label>
          </div>
        `;

        const mobileTabHtml = `
          <div class="st-cc-card">
            <h3 class="st-cc-card-title">Kết Nối Điện Thoại (Android &amp; iPhone qua Wi-Fi LAN)</h3>
            ${isLoopbackHost ? `<div style="margin:4px 0 8px;"><button type="button" class="st-cc-qr-btn st-cc-qr-btn--tab3" id="st_sb_tab3_open_qr_modal_btn">${SVG_QR}<span>Mở Popup Mã QR Điện Thoại (Android &amp; iPhone • SillyTavern LAN)</span></button></div>` : ''}
            <div id="st_sb_lan_qr_mount" style="display:none;"></div>
            <div class="st-cc-card-desc">Mã QR LAN chỉ hiển thị khi bạn mở SillyTavern trực tiếp trên máy tính chủ (<code>127.0.0.1</code> / <code>localhost</code>). Chế độ mặc định cân bằng cho <b>Điện thoại (Android &amp; iPhone qua Wi-Fi LAN)</b>: <b>Đủ 100% extension &amp; script thứ 3, tự dàn tải mượt</b>; các bộ chặn nặng bên dưới đều là tùy chọn bật thêm cho máy RAM yếu.</div>
          </div>

          <div class="st-cc-card">
            <div class="st-speedboost-row" style="flex-direction:column; align-items:stretch; gap:6px;">
              <label for="st_sb_ios_thin_mode" style="display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap; margin:0;">
                <b>Chế độ siêu nhẹ Di động / LAN (iOS &amp; Android)</b>
                <select id="st_sb_ios_thin_mode" title="Chế độ siêu nhẹ iOS / LAN (Thin Client)" class="text_pole" style="width:auto; min-width:210px; margin:0; padding:4px 8px; font-size:12px;">
                  <option value="auto" ${initThinMode === 'auto' ? 'selected' : ''}>Tự động (Khuyên dùng)</option>
                  <option value="standard" ${initThinMode === 'standard' ? 'selected' : ''}>Di động Tiêu chuẩn (Standard)</option>
                  <option value="ultra" ${initThinMode === 'ultra' ? 'selected' : ''}>Di động Siêu nhẹ 2–3 GB RAM (Ultra)</option>
                  <option value="off" ${initThinMode === 'off' ? 'selected' : ''}>Tắt (Mặc định PC)</option>
                </select>
              </label>
              <span class="st-speedboost-hint" id="st_sb_ios_thin_hint" style="margin-top:0;">
                Áp dụng đồng nhất cho Điện thoại (Android &amp; iPhone qua Wi-Fi LAN) ở chế độ cân bằng mặc định: Đủ 100% extension &amp; script thứ 3, tự dàn tải mượt (giảm blur GPU, tạm dừng animation khi ẩn tab, ảo hóa chat &amp; ảnh WebP; tự tắt trên PC &amp; Termux RAM cao). Chỉ lưu riêng trên trình duyệt máy này (<code>localStorage</code>), không ảnh hưởng máy chủ.
              </span>
              <div class="st-cc-help-grid" id="st_sb_ios_thin_help">
                <div class="st-cc-help-row"><strong>Tác dụng:</strong><span>Giảm tải GPU/VRAM, tạm dừng animation khi ẩn tab, ảo hóa khung chat &amp; nén ảnh hiển thị WebP — giữ đủ 100% extension và script thứ 3 (chỉ lưu riêng trong <code>localStorage</code> trên trình duyệt máy này).</span></div>
                <div class="st-cc-help-row"><strong>Khi nào nên bật:</strong><span>Chọn <b>Tự động</b> (khuyên dùng) để tự tắt trên PC / Termux RAM cao và tự bật khi mở qua Wi-Fi LAN; chọn <b>Standard</b> cho điện thoại 4–8 GB RAM hoặc iPad; chọn <b>Ultra</b> cho máy 2–3 GB RAM hay bị văng tab; chọn <b>Tắt</b> trên PC hoặc khi cần giữ 100% hiệu ứng gốc.</span></div>
                <div class="st-cc-help-row"><strong>Ảnh hưởng giao diện:</strong><span>Mức <b>Standard</b> chỉ bỏ hiệu ứng mờ và bóng nặng GPU; mức <b>Ultra</b> thu gọn số tin hiển thị và tắt toàn bộ animation/ảnh nền nặng để ưu tiên chống sập trình duyệt.</span></div>
              </div>
            </div>

            <div class="st-speedboost-row" style="flex-direction:column; align-items:stretch; gap:6px;">
              <label for="st_sb_display_img_proxy" style="display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap; margin:0;">
                <b>Proxy thu nhỏ ảnh WebP khi hiển thị (Giảm băng thông Wi-Fi &amp; VRAM)</b>
                <select id="st_sb_display_img_proxy" class="text_pole" style="width:auto; min-width:210px; margin:0; padding:4px 8px; font-size:12px;">
                  <option value="auto" ${(prefs.displayImageProxy ?? 'auto') === 'auto' ? 'selected' : ''}>Tự động (Android &amp; iPhone LAN — PC tắt)</option>
                  <option value="off" ${prefs.displayImageProxy === 'off' ? 'selected' : ''}>Tắt (100% ảnh gốc)</option>
                  <option value="on" ${prefs.displayImageProxy === 'on' ? 'selected' : ''}>Bật thủ công (Mọi thiết bị)</option>
                </select>
              </label>
              <span class="st-speedboost-hint" id="st_sb_img_proxy_hint" style="margin-top:0;">
                Mặc định TẮT trên PC (<code>127.0.0.1</code> / <code>localhost</code>), tự bật đồng nhất cho Điện thoại (Android &amp; iPhone qua Wi-Fi LAN). Không bao giờ sửa file ảnh gốc, bỏ qua ảnh động GIF/APNG/WebP, bấm ảnh vẫn mở bản gốc full-res.
              </span>
            </div>

            <label class="st-speedboost-row">
              <input type="checkbox" id="st_sb_mobile_wb_s2" ${prefs.mobileWorldSelect2 ? 'checked' : ''} />
              <span>
                <b>Ép khung Active World(s) kiểu PC (<code>select2</code>) trên Mobile</b>
                <span class="st-speedboost-hint">Bật hộp chọn thẻ tag có tìm kiếm + bấm nhảy nhanh sang Lorebook trên điện thoại (trên PC mặc định ST đã có sẵn nên không ảnh hưởng).</span>
              </span>
            </label>
          </div>

          <div class="st-cc-card">
            <h3 class="st-cc-card-title">Bộ Lọc Extension Cục Bộ (Tùy Chọn Máy RAM Yếu — Android &amp; iPhone)</h3>
            <div id="st_sb_local_ext_filter_root"></div>
          </div>
          <div id="st_sb_mobile_super_opt_root"></div>
        `;

        const renderTabHtml = `
          <div class="st-cc-card">
            <h3 class="st-cc-card-title">Đọc Chat &amp; Giảm Tải GPU / Cuộn</h3>

            <label class="st-speedboost-row">
              <input type="checkbox" id="st_sb_stream_steady_read" ${prefs.streamSteadyRead ? 'checked' : ''} />
              <span>
                <b>Đứng chữ khi đang streaming (Đọc mượt không bị nhảy dòng)</b>
                <span class="st-speedboost-hint">Mặc định TẮT (0 tốn CPU khi tắt). Khi bật sẽ giữ nguyên vị trí đoạn chữ bạn đang đọc lúc AI đang viết và hiện nút nhỏ <code>Đứng chữ</code> + <code>Xuống cuối</code>; tự nhường nếu bạn đang cài script rời <code>ST-Stream-Steady-Read</code>.</span>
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
                <b>Mượt GPU chuẩn Siêu Đơn Giản (Giữ 100% giao diện &amp; vòng xoay Card)</b>
                <span class="st-speedboost-hint">Tắt <code>backdrop-filter</code>, bóng đổ và transition thừa trên khung UI SillyTavern (giữ nguyên hiệu ứng GPU xoay vòng của card/extension, hình nền &amp; màu rìa 2 bên — chỉ tắt toàn bộ animation khi bật Siêu Đơn Giản).</span>
              </span>
            </label>

            <label class="st-speedboost-row">
              <input type="checkbox" id="st_sb_gpu_lite" ${prefs.gpuLiteMode ? 'checked' : ''} />
              <span>
                <b>Chế độ Lite giảm tải GPU (Laptop yếu / Điện thoại / Edge khựng bóng đổ)</b>
                <span class="st-speedboost-hint">Mặc định TẮT trên PC. Khi bật sẽ tắt hiệu ứng mờ <code>backdrop-filter</code>, bóng đổ (<code>box-shadow</code>, <code>text-shadow</code>, <code>filter: drop-shadow</code>) bên trong <code>#chat</code> và bộ lọc SVG <code>feTurbulence</code> nặng GPU.</span>
              </span>
            </label>

            <label class="st-speedboost-row">
              <input type="checkbox" id="st_sb_pause_anim_scroll" ${prefs.pauseAnimOnScroll ? 'checked' : ''} />
              <span>
                <b>Tạm dừng animation lặp khi đang cuộn (Bật để nhẹ máy / giảm tải vẽ)</b>
                <span class="st-speedboost-hint">Mặc định TẮT (animation vẫn chạy bình thường khi cuộn). Khi bật sẽ tạm dừng các hiệu ứng xoay/nhấp nháy lặp vô hạn (kể cả trong Shadow DOM &amp; iframe) lúc bạn đang cuộn và tự chạy lại khi dừng tay — giúp giảm tải GPU/Paint trên thẻ nặng.</span>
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
          </div>

          <div class="st-cc-card">
            <h3 class="st-cc-card-title">Danh Sách Thẻ, Worldbook &amp; Trình Soạn Thảo</h3>

            <label class="st-speedboost-row">
              <input type="checkbox" id="st_sb_charlist_boost" ${prefs.charListBoost ? 'checked' : ''} />
              <span>
                <b>Tăng tốc danh sách thẻ nhân vật (Cuộn mượt &amp; tải lười ảnh bìa)</b>
                <span class="st-speedboost-hint">Dùng <code>contain: layout style</code> + <code>loading="lazy"</code> cho danh sách 100–500 thẻ, mở bảng chọn thẻ tức thì &amp; nhẹ RAM/GPU (0 ảnh hưởng chat hay API).</span>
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
              <input type="checkbox" id="st_sb_regex_boost" ${prefs.regexEditorBoost ? 'checked' : ''} />
              <span>
                <b>Mở rộng &amp; chống đơ khung sửa Regex / Script (Dịch giả &amp; Base64)</b>
                <span class="st-speedboost-hint">Mở rộng khung Replace With &amp; Script, tự thu gọn Base64, chế độ Siêu Nhẹ + Tìm/Thay &amp; Xuất/Nạp .txt cho file nặng 1–4MB (tự khôi phục 100% nguyên bản khi Lưu).</span>
              </span>
            </label>

            <label class="st-speedboost-row">
              <input type="checkbox" id="st_sb_free_crop" ${prefs.freeCropAvatar ? 'checked' : ''} />
              <span>
                <b>Cắt ảnh thẻ tự do — Free Crop (Không khóa 2:3 &amp; giữ nét gốc)</b>
                <span class="st-speedboost-hint">Cho phép kéo khung cắt ảnh đại diện mọi tỷ lệ tự do và không tự ép resize nhỏ ảnh (rất ngon cho người làm card &amp; dịch card).</span>
              </span>
            </label>
          </div>
        `;

        const ramTabHtml = `
          <div class="st-sb-wicache st-sb-srvram" id="st_sb_srvram_box">
            <div class="st-sb-wicache-head">
              <div class="st-sb-wicache-title-row">
                <b>Trần RAM &amp; 5 Kho Cache Server ST</b>
                <button type="button" class="st-sb-wi-help-btn" id="st_sb_srv_help_btn" aria-expanded="false" title="Xem giải thích RAM Server & 5 kho cache">Giải thích</button>
              </div>
              <span class="st-sb-wicache-tier" id="st_sb_srv_tier">Đang đọc cấu hình Server ST...</span>
            </div>
            <div class="st-sb-wi-help-box" id="st_sb_srv_help_box">
              <b>Hướng dẫn nhanh — Trần RAM &amp; 5 Kho Cache Server ST là gì?</b>
              <ul>
                <li><b>Khác gì với Cache Từ Khóa ở dưới?</b> Cache Từ Khóa nằm trong <b>tab trình duyệt</b> (bị Chrome/Edge khóa trần ~4 GB), còn <b>5 kho Cache Server</b> (Hot Chat, Worldbook, Thumbnail, OpenAI Presets, Tokenizer) nằm <b>100% trên tiến trình Node.js / Bun</b> (RAM thường của máy, <b>0 MB trình duyệt, 0 MB VRAM</b>) nên máy 16–32 GB kéo thoải mái lên 8–16 GB!</li>
                <li><b>Bấm "Áp dụng" có cần tắt mở lại ST không?</b> <b>Cả 5 kho RAM Cache đổi hạn mức NGAY LẬP TỨC</b> không cần khởi động lại, và tự lưu bền vững (<code>st-server-ram.json</code> + đồng bộ file khởi động <code>.bat</code> / <code>.command</code> / <code>.sh</code>) dùng chung cho cả Node lẫn Bun! Kéo một kho bất kỳ về <b><code>0</code></b> để tắt riêng kho đó.</li>
                <li><b>Nên đặt mức bao nhiêu?</b> Bấm <b>Quét kho</b> để đo đúng dung lượng thật kho Chat, Worldbook, Thumbnail &amp; Preset trên đĩa, rồi bấm <b>Chia vừa khít 100% từng kho</b>.</li>
              </ul>
            </div>
            <div class="st-sb-wicache-ctrl">
              <input type="range" id="st_sb_srv_range" min="1024" max="16384" step="512" value="6144" />
              <input type="number" id="st_sb_srv_num" class="text_pole" min="512" max="24576" step="512" value="6144" />
              <button type="button" class="st-cc-btn-primary st-sb-srv-apply-btn" id="st_sb_srv_apply" title="Áp dụng ngay cho 5 kho RAM Cache & đồng bộ file khởi động (.bat / .command / .sh)">Áp dụng</button>
              <button type="button" class="st-cc-btn-ghost" id="st_sb_srv_rec" title="Đặt về mức đề xuất & tự chia đều theo RAM máy">Đề xuất</button>
              <button type="button" class="st-cc-btn-ghost" id="st_sb_srv_scan_btn" title="Quét dung lượng thực tế kho Chat, Worldbook, Thumbnail & Preset trên đĩa">Quét kho</button>
              <button type="button" class="st-cc-btn-ghost" id="st_sb_srv_clear" title="Giải phóng ngay toàn bộ 5 kho RAM Cache trên Server ST">Xóa</button>
            </div>
            <div class="st-sb-wicache-warn" id="st_sb_srv_warn"></div>
            <div class="st-sb-wicache-ram" id="st_sb_srv_info"></div>
            <div class="st-sb-srv-mode-bar" id="st_sb_srv_mode_bar" style="display:none;">
              <span id="st_sb_srv_mode_label">Tự chia 5 kho theo Trần RAM</span>
              <button type="button" class="st-sb-srv-auto-btn" id="st_sb_srv_auto_btn" style="display:none;" title="Đưa cả 5 kho về tự chia tỷ lệ theo Trần RAM tổng">Tự chia đều</button>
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
                <input type="text" id="st_sb_wi_fts_q" class="st-cc-input text_pole" placeholder="Tìm xuyên toàn bộ Worldbook (FTS5 + chuỗi con)..." style="flex:1;min-width:160px;margin:0;padding:4px 8px;font-size:12px;" />
                <button type="button" class="st-cc-btn-primary" id="st_sb_wi_fts_btn" style="margin:0;padding:4px 10px;font-size:12px;">Tìm WB</button>
              </div>
              <div id="st_sb_wi_fts_res" style="margin-top:6px;max-height:220px;overflow-y:auto;font-size:12px;"></div>
            </div>
            <div class="st-sb-wi-scan" id="st_sb_vault_box" style="display:none;margin-top:6px;"></div>
            <div class="st-sb-wi-scan" id="st_sb_srv_scan_box"></div>
          </div>

          <div class="st-sb-wicache" id="st_sb_wicache_box">
            <div class="st-sb-wicache-head">
              <div class="st-sb-wicache-title-row">
                <b>Cache Từ Khóa World Info (RegExp LRU)</b>
                <button type="button" class="st-sb-wi-help-btn" id="st_sb_wi_help_btn" aria-expanded="false" title="Xem giải thích tác dụng & cách dùng">Giải thích</button>
              </div>
              <span class="st-sb-wicache-tier" id="st_sb_wi_tier"></span>
            </div>
            <div class="st-sb-wi-help-box" id="st_sb_wi_help_box">
              <b>Hướng dẫn nhanh — Cache Từ Khóa World Info là gì?</b>
              <ul>
                <li><b>Tác dụng:</b> Nhớ sẵn bộ lọc <code>RegExp</code> đã biên dịch cho Worldbook toàn cục, Lorebook thẻ nhân vật &amp; Chat Lorebook giúp quét nhanh hơn ~4×.</li>
                <li><b>An toàn:</b> Chỉ dùng RAM thường (<code>0 MB VRAM</code>), luôn reset <code>lastIndex = 0</code> giữ chuẩn 100% độ chính xác.</li>
                <li><b>Trần an toàn:</b> Khóa trần theo trần ~4 GB JS Heap mỗi tab Chrome/Edge để tránh giật GC.</li>
              </ul>
            </div>
            <div class="st-sb-wicache-ctrl">
              <input type="range" id="st_sb_wi_range" min="0" max="${wiCacheHw.maxSafe}" step="500" value="${Math.max(0, Math.min(wiCacheHw.maxSafe, Number(prefs.wiRegexCacheMax ?? wiCacheHw.recommended)))}" />
              <input type="number" id="st_sb_wi_num" class="text_pole" min="0" max="${wiCacheHw.maxSafe}" step="100" value="${Math.max(0, Math.min(wiCacheHw.maxSafe, Number(prefs.wiRegexCacheMax ?? wiCacheHw.recommended)))}" />
              <button type="button" class="st-cc-btn-ghost" id="st_sb_wi_rec" title="Đặt về mức đề xuất tối ưu theo cấu hình máy">Đề xuất</button>
              <button type="button" class="st-cc-btn-ghost" id="st_sb_wi_scan_btn" title="Đếm tổng số từ khóa trong Worldbook toàn cục + Lorebook thẻ hiện tại">Quét</button>
              <button type="button" class="st-cc-btn-ghost" id="st_sb_wi_clear" title="Xóa bộ nhớ cache RegExp hiện tại">Xóa</button>
            </div>
            <div class="st-sb-wicache-warn" id="st_sb_wi_warn"></div>
            <div class="st-sb-wicache-ram" id="st_sb_wi_ram"></div>
            <div class="st-sb-wi-scan" id="st_sb_wi_scan_box"></div>
          </div>

          <div class="st-cc-card">
            <h3 class="st-cc-card-title">Bảo Vệ RAM Tab Trình Duyệt</h3>
            <label class="st-speedboost-row">
              <input type="checkbox" id="st_sb_tab_ram_warn" ${prefs.tabRamWarn !== false ? 'checked' : ''} />
              <span>
                <b>Cảnh báo sớm khi RAM tab sắp chạm trần (~2.6 GB / 65%)</b>
                <span class="st-speedboost-hint">Nhắc nhẹ để bạn lưu chat và F5 trước khi trình duyệt Edge/Chrome tự đóng tab với lỗi <code>Out of Memory</code> (không tự reload).</span>
              </span>
            </label>

            <label class="st-speedboost-row">
              <input type="checkbox" id="st_sb_console_guard" ${prefs.consoleLogGuard !== false ? 'checked' : ''} />
              <span>
                <b>Chặn <code>console.log</code> khổng lồ (Chống tràn RAM 4 GB tab)</b>
                <span class="st-speedboost-hint">Giữ lớp chặn ngoài cùng kể cả khi script khác nạp sau và bọc đè <code>console.log</code>. Cắt gọn chuỗi &gt; 256 KB trước khi bị nhân bản vào RAM.</span>
              </span>
            </label>
          </div>

          <div class="st-cc-card" id="st_sb_browser_cache_mount"></div>
        `;

        const advancedTabHtml = `
          <div class="st-cc-card">
            <h3 class="st-cc-card-title">Lõi Tính Toán, Bảo Vệ Save &amp; Tương Thích</h3>

            <label class="st-speedboost-row">
              <input type="checkbox" id="st_sb_save_guard" ${prefs.saveSettingsGuard ? 'checked' : ''} />
              <span>
                <b>Chống spam lưu settings trùng (An toàn 100%)</b>
                <span class="st-speedboost-hint">Bỏ qua các lệnh POST /api/settings/save gửi trùng trong 15 giây (không bao giờ chặn đổi API/Preset), cắt khựng ~165ms lúc mở thẻ.</span>
              </span>
            </label>

            <label class="st-speedboost-row">
              <input type="checkbox" id="st_sb_compute_worker" ${prefs.computeWorker !== false ? 'checked' : ''} />
              <span>
                <b>Worker nền tính toán (World Info, chỉ mục kho Card &amp; băm Save)</b>
                <span class="st-speedboost-hint">Đẩy việc nặng sang Web Worker (&lt;3 MB RAM, chạy cả PC &amp; Android) để gõ tìm thẻ và cuộn luôn mượt.</span>
              </span>
            </label>

            <label class="st-speedboost-row">
              <input type="checkbox" id="st_sb_worker_tokenizer" ${(prefs.workerTokenizer !== false && !prefs.ultraLiteMode) ? 'checked' : ''} />
              <span>
                <b>Đếm Token mọi model tại chỗ bằng WASM sẵn của ST (Web Worker, 0 vòng mạng)</b>
                <span class="st-speedboost-hint">Hỗ trợ GPT/o1/o3, Gemini/Gemma, Claude, DeepSeek, Llama3, Qwen2, Mistral (tải lười LRU tối đa 1 model đang dùng, tự giải phóng khi đổi model). Tự bật trên PC ≥8 GB RAM (tắt trên điện thoại / Ultra-Lite).</span>
              </span>
            </label>

            <label class="st-speedboost-row">
              <input type="checkbox" id="st_sb_wasm_core" ${prefs.wasmCore !== false ? 'checked' : ''} />
              <span>
                <b>Nhân Toán Học Rust WASM (xxHash3, Aho-Corasick, HTML &amp; Tiếng Việt — 0 quyền hệ thống)</b>
                <span class="st-speedboost-hint">Tăng tốc băm Save/Settings (RAM cố định &lt;2 MB), quét World Info &amp; tiền lọc Regex, tách khung streaming HTML và tìm thẻ tiếng Việt không dấu. Tự lùi về JS thuần nếu tắt hoặc không nạp được.</span>
              </span>
            </label>

            <label class="st-speedboost-row">
              <input type="checkbox" id="st_sb_perf_hud" ${prefs.perfHud ? 'checked' : ''} />
              <span>
                <b>Hiện HUD Đo Độ Mượt Native (&lt;0.3ms, thay ST-Pipeline-Profiler)</b>
                <span class="st-speedboost-hint">Hiện bảng nhỏ góc màn hình theo dõi FPS thực tế, LongTask, DOM, Heap MB &amp; bộ đếm CDN Shield mà không monkey-patch lõi JS.</span>
              </span>
            </label>

            <label class="st-speedboost-row">
              <input type="checkbox" id="st_sb_v9_compat" ${prefs.v9CompatMode ? 'checked' : ''} />
              <span>
                <b>Chế độ Tương thích v9 (Chống Reset Tab Chrome)</b>
                <span class="st-speedboost-hint">Mặc định TẮT. Bật để tắt Telemetry nền, WebLock giữ tab &amp; quy tắc CSS <code>:has</code> của v10+ — giúp test trực tiếp xem Chrome còn tự reset tab khi Alt-Tab không (tải lại ST sau khi đổi để áp dụng toàn phần).</span>
              </span>
            </label>
            <div id="st_sb_v9_compat_hint" style="display:none; margin:2px 0 4px; padding:6px 9px; border-radius:6px; background:rgba(56,189,248,0.12); border:1px solid rgba(56,189,248,0.35); font-size:12px; color:#bae6fd;"></div>
          </div>

          <div class="st-cc-card">
            <div id="st_sb_tab_forensics_box" style="padding:8px 10px; border-radius:8px; background:rgba(15,23,42,0.45); border:1px solid rgba(148,163,184,0.28); font-size:12px;">
              <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap; margin-bottom:4px;">
                <b>Hộp đen chẩn đoán Reset Tab</b>
                <div style="display:flex; gap:6px;">
                  <button type="button" class="st-cc-btn-ghost" id="st_sb_tf_copy" style="min-height:30px; padding:3px 9px; font-size:11.5px;">Chép mã chẩn đoán</button>
                  <button type="button" class="st-cc-btn-ghost" id="st_sb_tf_clear" style="min-height:30px; padding:3px 9px; font-size:11.5px;">Xóa cảnh báo</button>
                </div>
              </div>
              <div id="st_sb_tf_body" style="line-height:1.45;"></div>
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
                <button type="button" class="st-cc-btn-ghost" id="st_sb_ll_open">Xem chi tiết LagLog</button>
                <button type="button" class="st-cc-btn-ghost" id="st_sb_ll_download">Tải Log (.log)</button>
                <button type="button" class="st-cc-btn-ghost" id="st_sb_ll_reset">Ghi lại</button>
              </div>
              <span class="st-speedboost-hint" id="st_sb_laglog_hint">Tự động lưu nguyên log qua F5 (giữ tối đa 24 giờ trong <code>localStorage</code>, bấm <b>Ghi lại</b> để xóa bắt đầu mới). Thông báo ngoài màn hình tự ẩn khi mượt; chỉ hiện ngắn khi có đơ ≥500ms rồi tự tắt sau 90 giây.</span>
              <label class="st-speedboost-row" style="margin-top:8px;">
                <input type="checkbox" id="st_sb_presend_tracer" ${prefs.preSendTracer === true ? 'checked' : ''} />
                <span>
                  <b>Soi độ trễ trước khi gửi (PreSendTracer)</b>
                  <span class="st-speedboost-hint">Mặc định TẮT (0 listener nền, 0 lưu nội dung chat/prompt). Khi bật sẽ đo chi tiết 10 lượt gửi gần nhất (Lưu chat / World Info / Token / Regex / Prompt / Listeners / Chờ backend).</span>
                </span>
              </label>
              <div id="st_sb_presend_box" style="display:none; margin-top:4px; padding:7px 9px; border-radius:6px; background:rgba(15,23,42,0.45); border:1px solid rgba(148,163,184,0.28); font-size:11.5px; line-height:1.45;"></div>
            </div>
          </div>
        `;

        /** @type {Record<string, { id: string, label: string, shortLabel: string, iconSvg: string, html: string }>} */
        const tabSpecMap = {
            overview: { id: 'overview', label: 'Tổng Quan', shortLabel: 'Tổng Quan', iconSvg: SVG_TAB_OVERVIEW, html: overviewTabHtml },
            dock: { id: 'dock', label: 'Nút Nổi', shortLabel: 'Nút Nổi', iconSvg: SVG_TAB_DOCK, html: dockTabHtml },
            mobile: { id: 'mobile', label: 'Di Động & LAN', shortLabel: 'Di Động', iconSvg: SVG_TAB_MOBILE, html: mobileTabHtml },
            render: { id: 'render', label: 'Mượt & Hiển Thị', shortLabel: 'Hiển Thị', iconSvg: SVG_TAB_RENDER, html: renderTabHtml },
            ram: { id: 'ram', label: 'RAM & Cache', shortLabel: 'RAM', iconSvg: SVG_TAB_RAM, html: ramTabHtml },
            advanced: { id: 'advanced', label: 'Nâng Cao & Log', shortLabel: 'Nâng Cao', iconSvg: SVG_TAB_ADVANCED, html: advancedTabHtml },
        };
        const tabs = CONTROL_CENTER_TAB_IDS.map((id) => tabSpecMap[id]);

        /** @param {{ score: number | null, stale?: boolean } | null} info */
        const syncHealthBadges = (info) => {
            controlCenter?.updateHealthBadge(info);
            const sumEl = document.getElementById('st_sb_summary_health');
            const barEl = document.getElementById('st_sb_summary_bar_fill');
            const ringProg = document.getElementById('st_sb_cc_ring_prog');
            const ringVal = document.getElementById('st_sb_cc_ring_val');

            clearHealthToneClasses(sumEl);
            clearHealthToneClasses(barEl);
            clearHealthToneClasses(ringProg);

            if (!info || info.score == null || !Number.isFinite(Number(info.score))) {
                if (sumEl) {
                    sumEl.textContent = 'Chưa đo';
                    sumEl.classList?.add?.('is-idle');
                }
                if (barEl) {
                    if (barEl.style) barEl.style.width = '0%';
                    barEl.classList?.add?.('is-idle');
                }
                if (ringProg) {
                    safeSetAttr(ringProg, 'stroke-dashoffset', String(RING_CIRCUMFERENCE));
                    ringProg.classList?.add?.('is-idle');
                }
                if (ringVal) ringVal.textContent = '--';
                controlCenter?.updateTabBadge('overview', '');
                return;
            }

            const score = Math.max(0, Math.min(100, Math.round(Number(info.score))));
            const toneCls = score >= 80 ? 'is-ok' : (score >= 55 ? 'is-warn' : 'is-danger');
            if (sumEl) {
                sumEl.textContent = info.stale ? `${score}/100 (cũ)` : `${score}/100`;
                sumEl.classList?.add?.(toneCls);
            }
            if (barEl) {
                if (barEl.style) barEl.style.width = `${score}%`;
                barEl.classList?.add?.(toneCls);
            }
            if (ringProg) {
                const offset = +(RING_CIRCUMFERENCE * (1 - score / 100)).toFixed(2);
                safeSetAttr(ringProg, 'stroke-dashoffset', String(offset));
                ringProg.classList?.add?.(toneCls);
            }
            if (ringVal) ringVal.textContent = String(score);
            controlCenter?.updateTabBadge('overview', `${score}/100`);
        };

        const refreshOverviewKpis = () => {
            const fpsEl = document.getElementById('st_sb_cc_kpi_fps');
            const domEl = document.getElementById('st_sb_cc_kpi_dom');
            const heapEl = document.getElementById('st_sb_cc_kpi_heap');
            if (!fpsEl && !domEl && !heapEl) return;

            if (fpsEl) {
                const perf = lastFullDiagReport?.metrics?.perf;
                const scrollFps = Number(perf?.scroll?.fps);
                const idleFps = Number(perf?.idle?.fps);
                if (Number.isFinite(scrollFps) && scrollFps > 0) {
                    fpsEl.textContent = `${Math.round(scrollFps)}`;
                } else if (Number.isFinite(idleFps) && idleFps > 0) {
                    fpsEl.textContent = `${Math.round(idleFps)}`;
                } else {
                    fpsEl.textContent = '--';
                }
            }
            if (domEl) {
                let domCount = null;
                try {
                    if (typeof document.getElementsByTagName === 'function') {
                        const all = document.getElementsByTagName('*');
                        if (all && Number.isFinite(Number(all.length))) domCount = Number(all.length);
                    }
                } catch {}
                const diagDom = Number(lastFullDiagReport?.metrics?.dom?.domCount);
                if (domCount === null && Number.isFinite(diagDom)) {
                    domCount = diagDom;
                }
                domEl.textContent = domCount !== null ? domCount.toLocaleString('vi-VN') : '--';
            }
            if (heapEl) {
                let heapMB = null;
                try {
                    const used = Number(performance?.memory?.usedJSHeapSize);
                    if (Number.isFinite(used) && used > 0) heapMB = Math.round(used / 1048576);
                } catch {}
                const diagHeap = Number(lastFullDiagReport?.metrics?.runtime?.heapUsedMB);
                if (heapMB === null && Number.isFinite(diagHeap)) {
                    heapMB = Math.round(diagHeap);
                }
                heapEl.textContent = heapMB !== null ? `${heapMB} MB` : 'n/a';
            }
        };

        const syncUltraLiteQuickUi = () => {
            const on = Boolean(prefs.ultraLiteMode);
            syncCheckboxChecked('st_sb_quick_ultralite', on);
            const tile = document.getElementById('st_sb_quick_ultralite_tile');
            const dot = document.getElementById('st_sb_quick_ultralite_dot');
            const sub = document.getElementById('st_sb_quick_ultralite_sub');
            if (tile) tile.classList?.toggle?.('is-active', on);
            if (dot) dot.classList?.toggle?.('is-on', on);
            if (sub) sub.textContent = on ? 'Đang bật • 12 tin' : 'Cứu lag 1 chạm';

            const box = document.getElementById('st_sb_ultralite_box');
            const pill = document.getElementById('st_sb_ul_pill');
            const btn = document.getElementById('st_sb_ul_toggle');
            if (box) box.classList?.toggle?.('is-active', on);
            if (pill) {
                pill.classList?.toggle?.('is-on', on);
                pill.textContent = on ? 'ĐANG BẬT' : 'ĐANG TẮT';
            }
            if (btn) btn.textContent = on ? 'Tắt Chế Độ Siêu Đơn Giản' : 'Bật Chế Độ Siêu Đơn Giản';
        };

        const refreshCachedHealthUi = () => {
            if (lastFullDiagReport && Number.isFinite(Number(lastFullDiagReport.score))) {
                syncHealthBadges({ score: lastFullDiagReport.score, stale: false });
                return;
            }
            const cached = readCachedDiagScore(getSafeLocalStorage());
            syncHealthBadges(cached ? { score: cached.score, stale: cached.stale } : null);
        };

        const refreshSummaryUi = () => {
            const modeEl = document.getElementById('st_sb_summary_mode');
            if (!modeEl) return;
            const tier = getActiveThinTier();
            if (prefs.ultraLiteMode) {
                modeEl.textContent = 'Chế độ: Siêu Đơn Giản (Máy yếu)';
            } else if (tier === 'ultra') {
                modeEl.textContent = 'Chế độ: Di động Ultra';
            } else if (tier === 'standard') {
                modeEl.textContent = 'Chế độ: Di động Standard';
            } else {
                modeEl.textContent = 'Chế độ: PC Tiêu chuẩn';
            }
        };

        /** @type {Record<string, any> | null} */
        let lastFullDiagReport = null;
        let fullDiagRunning = false;
        let drawerDestroyed = false;

        /** @param {boolean} shouldRefreshExisting */
        const ensureBrowserCacheManagerMounted = (shouldRefreshExisting) => {
            if (drawerDestroyed) return;
            if (!browserCacheManagerHandle) {
                const root = document.getElementById('st_sb_browser_cache_mount');
                if (root) {
                    try {
                        browserCacheManagerHandle = mountBrowserCacheManager(root, {
                            win: window,
                            doc: document,
                            localStorage: getSafeLocalStorage(),
                            sessionStorage: getSafeSessionStorage(),
                            onMutate: () => {
                                refreshCachedHealthUi();
                            },
                        });
                        browserCacheManagerHandle.refresh?.().catch(() => {});
                    } catch {}
                }
            } else if (shouldRefreshExisting) {
                browserCacheManagerHandle.refresh?.().catch(() => {});
            }
        };

        controlCenter = createControlCenterShell({
            doc: document,
            win: window,
            version: resolvedVersion,
            tabs,
            onQuickDiagClick: () => {
                document.getElementById('st_sb_full_diag_btn')?.click();
            },
            onThemeClick: () => {
                if (controlCenter?.isOpen()) controlCenter.setActiveTab('dock');
                else controlCenter?.open('dock');
                try {
                    document.getElementById('st_sb_theme_studio_mount')?.scrollIntoView?.({ behavior: 'auto', block: 'start' });
                } catch {}
            },
            onOpenChange: (isOpen) => {
                if (isOpen) {
                    syncCheckboxChecked('st_sb_stream_steady_read', prefs.streamSteadyRead);
                    syncUltraLiteQuickUi();
                }
            },
            onTabActivate: (tabId) => {
                if (tabId === 'overview') {
                    updateStatsUi?.();
                    refreshOverviewKpis();
                    syncUltraLiteQuickUi();
                    refreshScrollWarnUi();
                    refreshCachedHealthUi();
                } else if (tabId === 'dock') {
                    floatingDock?.rescan();
                } else if (tabId === 'mobile') {
                    ensureLocalExtFilterMounted(true);
                    refreshIosThinUi();
                    refreshImgProxyUi();
                } else if (tabId === 'render') {
                    syncCheckboxChecked('st_sb_stream_steady_read', prefs.streamSteadyRead);
                } else if (tabId === 'ram') {
                    serverRamPanel.refreshServerRamUi();
                    refreshWiCacheUi();
                    serverRamPanel.syncHostRam();
                    runWiKeywordScan();
                    if (!serverRamPanel.hasScanData()) serverRamPanel.runServerRamScan();
                    ensureBrowserCacheManagerMounted(true);
                } else if (tabId === 'advanced') {
                    refreshLagLogUi();
                    refreshPreSendUi();
                    refreshTabForensicsUi();
                }
            },
        });

        const lanQrMount = document.getElementById('st_sb_lan_qr_mount');
        if (lanQrMount) {
            lanQrHandle = mountInStLanQrWidget(lanQrMount);
        }

        themeStudio = createUiThemeStudio({
            doc: document,
            win: window,
            storage: getSafeLocalStorage(),
            onChange: () => {
                syncLanQrModalTheme();
                syncDockPickerTheme();
            },
        });
        const themeStudioMount = document.getElementById('st_sb_theme_studio_mount');
        if (themeStudioMount) {
            themeStudio.mountStudio(themeStudioMount);
        } else {
            themeStudio.applyToDocument(document);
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
         * @param {ReturnType<NonNullable<typeof floatingDock>['getState']>} state
         */
        const renderDockUi = (state) => {
            if (!state) return;
            themeStudio?.applyToDockRoot();
            const cfg = state.config;
            const quickDock = /** @type {HTMLInputElement | null} */ (document.getElementById('st_sb_quick_dock'));
            const quickDockTile = document.getElementById('st_sb_quick_dock_tile');
            const quickDockBadge = document.getElementById('st_sb_quick_dock_badge');
            const tabDock = /** @type {HTMLInputElement | null} */ (document.getElementById('st_sb_dock_enabled'));
            const quickDockSub = document.getElementById('st_sb_quick_dock_sub');
            if (quickDock) quickDock.checked = cfg.enabled;
            if (quickDockTile) quickDockTile.classList?.toggle?.('is-active', Boolean(cfg.enabled));
            if (quickDockBadge) {
                quickDockBadge.classList?.toggle?.('is-on', Boolean(cfg.enabled));
                quickDockBadge.textContent = cfg.enabled ? `${state.dockedCount} nút` : 'Tắt';
            }
            if (tabDock) tabDock.checked = cfg.enabled;
            if (quickDockSub) {
                const styleLabel = cfg.style === 'handle' ? 'Tay cầm mép' : 'Nút tròn FAB';
                if (cfg.enabled) {
                    quickDockSub.textContent = `Đang bật • ${styleLabel}`;
                } else if (state.totalDetected > 0) {
                    quickDockSub.textContent = `Đang tắt • Phát hiện ${state.totalDetected} nút nổi`;
                } else {
                    quickDockSub.textContent = 'Đang tắt • Giữ nút nổi gốc';
                }
            }

            controlCenter?.updateTabBadge('dock', cfg.enabled ? String(state.dockedCount) : 'Tắt');

            const bannerEl = document.getElementById('st_sb_mobile_dock_banner');
            const bannerTextEl = document.getElementById('st_sb_mobile_dock_banner_text');
            if (bannerEl) {
                if (state.shouldShowMobileBanner) {
                    bannerEl.style.display = 'flex';
                    if (bannerTextEl) {
                        bannerTextEl.textContent = `Phát hiện ${state.totalDetected} nút nổi đang che màn hình — gom gọn vào tay cầm mép phải?`;
                    }
                } else {
                    bannerEl.style.display = 'none';
                }
            }

            setSegButtonActive('st_sb_dock_style_fab', cfg.style === 'fab');
            setSegButtonActive('st_sb_dock_style_handle', cfg.style === 'handle');
            setSegButtonActive('st_sb_dock_edge_left', cfg.edge === 'left');
            setSegButtonActive('st_sb_dock_edge_right', cfg.edge === 'right');

            const yRange = /** @type {HTMLInputElement | null} */ (document.getElementById('st_sb_dock_y_range'));
            const yVal = document.getElementById('st_sb_dock_y_val');
            if (yRange && Number(yRange.value) !== cfg.edgeYPercent) yRange.value = String(cfg.edgeYPercent);
            if (yVal) yVal.textContent = `${cfg.edgeYPercent}%`;

            const keepOpenCb = /** @type {HTMLInputElement | null} */ (document.getElementById('st_sb_dock_keep_open'));
            if (keepOpenCb) keepOpenCb.checked = cfg.autoCollapseAfterTap === false;

            const widgetListEl = document.getElementById('st_sb_dock_widget_list');
            if (widgetListEl && typeof document.createElement === 'function') {
                widgetListEl.textContent = '';
                if (!state.widgets.length) {
                    const emptyEl = document.createElement('div');
                    emptyEl.className = 'st-cc-card-desc';
                    emptyEl.textContent = 'Chưa phát hiện nút nổi nào trên màn hình hiện tại.';
                    widgetListEl.appendChild(emptyEl);
                } else {
                    for (const w of state.widgets) {
                        const row = document.createElement('div');
                        row.className = 'st-cc-exclude-item';

                        const thumbEl = buildWidgetPreviewEl(document, w.preview ?? null, w.label);
                        if (thumbEl) row.appendChild(thumbEl);

                        const infoWrap = document.createElement('div');
                        infoWrap.style.minWidth = '0';
                        infoWrap.style.flex = '1';

                        const titleEl = document.createElement('div');
                        titleEl.style.fontWeight = '600';
                        titleEl.textContent = w.label;

                        const metaParts = [];
                        if (w.id) metaParts.push(`#${w.id}`);
                        const firstClass = String(w.className || '').trim().split(/\s+/).find(Boolean);
                        if (firstClass) metaParts.push(`.${firstClass}`);
                        metaParts.push(`${w.width}×${w.height}px`);
                        if (w.excludedBy === 'rule' && w.matchedRule) {
                            metaParts.push(`Khớp luật: ${w.matchedRule}`);
                        } else if (w.excludedBy === 'default') {
                            metaParts.push('Mặc định giữ nổi');
                        }
                        const metaEl = document.createElement('div');
                        metaEl.className = 'st-cc-card-desc';
                        metaEl.textContent = metaParts.join(' • ');

                        infoWrap.appendChild(titleEl);
                        infoWrap.appendChild(metaEl);

                        const actBtn = document.createElement('button');
                        safeSetAttr(actBtn, 'type', 'button');
                        if (w.excludedBy === 'rule' && w.matchedRule) {
                            actBtn.className = 'st-cc-btn-ghost';
                            safeSetAttr(actBtn, 'data-unlink-rule', w.matchedRule);
                            actBtn.textContent = 'Bỏ luật loại trừ';
                            actBtn.addEventListener?.('click', () => {
                                floatingDock?.removeCustomExclusion(w.matchedRule || '');
                            });
                        } else if (w.excludedBy === 'default') {
                            actBtn.className = 'st-cc-btn-primary';
                            safeSetAttr(actBtn, 'data-toggle-fp', w.fingerprint);
                            safeSetAttr(actBtn, 'data-default-excluded', '1');
                            safeSetAttr(actBtn, 'data-excluded', '1');
                            actBtn.textContent = 'Gom vào khay';
                            actBtn.addEventListener?.('click', () => {
                                floatingDock?.setWidgetExcluded(w.fingerprint, false);
                            });
                        } else {
                            actBtn.className = w.excluded ? 'st-cc-btn-primary' : 'st-cc-btn-ghost';
                            safeSetAttr(actBtn, 'data-toggle-fp', w.fingerprint);
                            safeSetAttr(actBtn, 'data-excluded', w.excluded ? '1' : '0');
                            actBtn.textContent = w.excluded ? 'Đang giữ nổi' : 'Loại trừ';
                            actBtn.addEventListener?.('click', () => {
                                floatingDock?.setWidgetExcluded(w.fingerprint, !w.excluded);
                            });
                        }

                        row.appendChild(infoWrap);
                        row.appendChild(actBtn);
                        widgetListEl.appendChild(row);
                    }
                }
            }

            const tagsEl = document.getElementById('st_sb_dock_excluded_tags');
            if (tagsEl && typeof document.createElement === 'function') {
                tagsEl.textContent = '';
                const widgetByFp = new Map(state.widgets.map((w) => [w.fingerprint, w]));
                const hasAny = cfg.customExcluded.length > 0 || cfg.excluded.length > 0;
                if (!hasAny) {
                    const emptyTag = document.createElement('span');
                    emptyTag.className = 'st-cc-card-desc';
                    emptyTag.textContent = 'Chưa có mục loại trừ nào.';
                    tagsEl.appendChild(emptyTag);
                } else {
                    for (const rule of cfg.customExcluded) {
                        const tag = document.createElement('span');
                        tag.className = 'st-cc-exclude-tag';
                        const txt = document.createElement('span');
                        txt.textContent = rule;
                        const rmBtn = document.createElement('button');
                        rmBtn.className = 'st-cc-btn-ghost';
                        rmBtn.style.minHeight = '22px';
                        rmBtn.style.padding = '0 6px';
                        safeSetAttr(rmBtn, 'type', 'button');
                        safeSetAttr(rmBtn, 'data-remove-rule', rule);
                        safeSetAttr(rmBtn, 'aria-label', `Xóa loại trừ ${rule}`);
                        rmBtn.textContent = '×';
                        rmBtn.addEventListener?.('click', () => {
                            floatingDock?.removeCustomExclusion(rule);
                        });
                        tag.appendChild(txt);
                        tag.appendChild(rmBtn);
                        tagsEl.appendChild(tag);
                    }
                    for (const fp of cfg.excluded) {
                        const matched = widgetByFp.get(fp);
                        const labelText = matched ? `${matched.label} (${fp})` : fp;
                        const tag = document.createElement('span');
                        tag.className = 'st-cc-exclude-tag';
                        const txt = document.createElement('span');
                        txt.textContent = labelText;
                        const rmBtn = document.createElement('button');
                        rmBtn.className = 'st-cc-btn-ghost';
                        rmBtn.style.minHeight = '22px';
                        rmBtn.style.padding = '0 6px';
                        safeSetAttr(rmBtn, 'type', 'button');
                        safeSetAttr(rmBtn, 'data-remove-fp', fp);
                        safeSetAttr(rmBtn, 'aria-label', `Bỏ loại trừ ${labelText}`);
                        rmBtn.textContent = '×';
                        rmBtn.addEventListener?.('click', () => {
                            floatingDock?.setWidgetExcluded(fp, false);
                        });
                        tag.appendChild(txt);
                        tag.appendChild(rmBtn);
                        tagsEl.appendChild(tag);
                    }
                }
            }
        };

        const isMobileDock = detectMobileDockEnv();
        floatingDock = createFloatingDockController({
            win: window,
            doc: document,
            storage: getSafeLocalStorage(),
            isMobile: isMobileDock,
            isLan: !isLoopbackHost && Boolean(getActiveHostname()),
            deferInitialRescan: isMobileDock,
            bootSettleMs: isMobileDock ? 2200 : 800,
            onBeforeEnable: () => {
                applyHideFloatingWidgetsPref(false, prefs, document);
                syncHideCbUi(false);
            },
            onStateChange: (snap) => {
                renderDockUi(snap);
            },
        });

        dockPicker = createDockElementPicker({
            win: window,
            doc: document,
            floatingDock,
            onBeforeStart: () => {
                if (controlCenter?.isOpen()) {
                    controlCenter.close();
                }
                setQuickPickerActiveUi(true);
                queueMicrotask(() => syncDockPickerTheme());
            },
            onComplete: (payload) => {
                setQuickPickerActiveUi(false);
                if (floatingDock) renderDockUi(floatingDock.getState());
                showDockPickerMsg(payload?.message || '');
                const shouldReopen = pickerReopenDockTab;
                const opener = pickerOpenerEl;
                pickerReopenDockTab = false;
                pickerOpenerEl = null;
                if (shouldReopen) {
                    controlCenter?.open('dock', opener || document.getElementById('st_sb_open_center_btn'));
                } else if (opener && opener.isConnected !== false) {
                    try { opener.focus?.(); } catch {}
                }
            },
            onCancel: () => {
                setQuickPickerActiveUi(false);
                const shouldReopen = pickerReopenDockTab;
                const opener = pickerOpenerEl;
                pickerReopenDockTab = false;
                pickerOpenerEl = null;
                if (shouldReopen) {
                    controlCenter?.open('dock', opener || document.getElementById('st_sb_open_center_btn'));
                } else if (opener && opener.isConnected !== false) {
                    try { opener.focus?.(); } catch {}
                }
            },
        });

        const startDockPicker = (/** @type {boolean} */ reopenDockTab, /** @type {any} */ openerEl) => {
            if (!dockPicker) return;
            pickerReopenDockTab = Boolean(reopenDockTab);
            pickerOpenerEl = openerEl || null;
            dockPicker.start();
            syncDockPickerTheme();
        };

        const submitCustomExclusion = () => {
            const input = /** @type {HTMLInputElement | null} */ (document.getElementById('st_sb_dock_custom_exclude_input'));
            if (!input || !floatingDock) return;
            const res = floatingDock.addCustomExclusion(input.value);
            if (res.added) {
                input.value = '';
                showCustomExcludeMsg(`Đã thêm "${res.normalized}" vào danh sách không gom.`);
            } else if (!res.normalized) {
                showCustomExcludeMsg('Vui lòng nhập #id, .class hoặc từ khóa tên nút.');
            } else {
                const currentRules = floatingDock.getConfig().customExcluded;
                const isDup = currentRules.some((r) => r.toLowerCase() === res.normalized.toLowerCase());
                if (isDup) {
                    showCustomExcludeMsg(`Mục "${res.normalized}" đã có trong danh sách loại trừ.`);
                } else {
                    showCustomExcludeMsg(`Đã đạt giới hạn tối đa ${currentRules.length} mục loại trừ thủ công.`);
                }
            }
        };

        document.getElementById('st_sb_summary_health')?.addEventListener('click', (ev) => {
            controlCenter?.open('overview', ev?.currentTarget || document.getElementById('st_sb_summary_health'));
            document.getElementById('st_sb_full_diag_btn')?.click();
        });
        document.getElementById('st_sb_open_center_btn')?.addEventListener('click', (ev) => {
            controlCenter?.open('overview', ev?.currentTarget || document.getElementById('st_sb_open_center_btn'));
        });
        document.getElementById('st_sb_open_qr_modal_btn')?.addEventListener('click', () => {
            openLanQrModal().catch(() => {});
        });
        document.getElementById('st_sb_tab3_open_qr_modal_btn')?.addEventListener('click', () => {
            openLanQrModal().catch(() => {});
        });
        document.getElementById('st_sb_quick_dock')?.addEventListener('change', (ev) => {
            const cb = /** @type {HTMLInputElement | null} */ (ev.currentTarget || document.getElementById('st_sb_quick_dock'));
            if (cb) floatingDock?.setEnabled(cb.checked);
        });
        document.getElementById('st_sb_quick_picker_btn')?.addEventListener('click', (ev) => {
            startDockPicker(false, ev?.currentTarget || document.getElementById('st_sb_quick_picker_btn'));
        });
        document.getElementById('st_sb_dock_picker_btn')?.addEventListener('click', () => {
            startDockPicker(Boolean(controlCenter?.isOpen()), document.getElementById('st_sb_open_center_btn'));
        });
        document.getElementById('st_sb_quick_ultralite')?.addEventListener('change', (ev) => {
            const cb = /** @type {HTMLInputElement | null} */ (ev.currentTarget || document.getElementById('st_sb_quick_ultralite'));
            if (!cb) return;
            const next = Boolean(cb.checked);
            if (typeof setUltraLiteMode === 'function') {
                setUltraLiteMode(next, { syncStSettings: true });
            } else {
                prefs.ultraLiteMode = next;
                savePrefs?.();
            }
            syncUltraLiteQuickUi();
            refreshSummaryUi();
        });
        document.getElementById('st_sb_dock_enabled')?.addEventListener('change', (ev) => {
            const cb = /** @type {HTMLInputElement | null} */ (ev.currentTarget || document.getElementById('st_sb_dock_enabled'));
            if (cb) floatingDock?.setEnabled(cb.checked);
        });
        document.getElementById('st_sb_mobile_dock_enable_btn')?.addEventListener('click', () => {
            floatingDock?.setEnabled(true);
        });
        document.getElementById('st_sb_mobile_dock_dismiss_btn')?.addEventListener('click', () => {
            floatingDock?.dismissMobileBanner();
        });
        document.getElementById('st_sb_dock_style_fab')?.addEventListener('click', () => {
            floatingDock?.setStyle('fab');
        });
        document.getElementById('st_sb_dock_style_handle')?.addEventListener('click', () => {
            floatingDock?.setStyle('handle');
        });
        document.getElementById('st_sb_dock_edge_left')?.addEventListener('click', () => {
            floatingDock?.setEdge('left');
        });
        document.getElementById('st_sb_dock_edge_right')?.addEventListener('click', () => {
            floatingDock?.setEdge('right');
        });
        document.getElementById('st_sb_dock_y_range')?.addEventListener('input', (ev) => {
            const v = Number(/** @type {HTMLInputElement | null} */ (ev.currentTarget || ev.target)?.value);
            if (Number.isFinite(v)) floatingDock?.setEdgeYPercent(v);
        });
        document.getElementById('st_sb_dock_y_range')?.addEventListener('change', (ev) => {
            const v = Number(/** @type {HTMLInputElement | null} */ (ev.currentTarget || ev.target)?.value);
            if (Number.isFinite(v)) floatingDock?.setEdgeYPercent(v);
        });
        document.getElementById('st_sb_dock_y_up')?.addEventListener('click', () => {
            if (!floatingDock) return;
            floatingDock.setEdgeYPercent(floatingDock.getConfig().edgeYPercent - 5);
        });
        document.getElementById('st_sb_dock_y_down')?.addEventListener('click', () => {
            if (!floatingDock) return;
            floatingDock.setEdgeYPercent(floatingDock.getConfig().edgeYPercent + 5);
        });
        document.getElementById('st_sb_dock_keep_open')?.addEventListener('change', (ev) => {
            const cb = /** @type {HTMLInputElement | null} */ (ev.currentTarget || document.getElementById('st_sb_dock_keep_open'));
            if (cb) floatingDock?.setAutoCollapseAfterTap(!cb.checked);
        });
        document.getElementById('st_sb_dock_rescan')?.addEventListener('click', () => {
            floatingDock?.rescan();
        });
        document.getElementById('st_sb_dock_custom_exclude_add')?.addEventListener('click', submitCustomExclusion);
        document.getElementById('st_sb_dock_custom_exclude_input')?.addEventListener('keydown', (ev) => {
            if (ev?.key === 'Enter') {
                ev.preventDefault?.();
                submitCustomExclusion();
            }
        });
        document.getElementById('st_sb_dock_reset_excluded')?.addEventListener('click', () => {
            if (!floatingDock) return;
            floatingDock.resetExcluded();
            showCustomExcludeMsg('Đã xóa toàn bộ danh sách loại trừ.');
        });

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
            const tier = getActiveThinTier();
            if (sel && sel.value !== mode) sel.value = mode;
            if (hint) {
                const stateLabel = tier === 'ultra'
                    ? 'Đang BẬT mức Siêu nhẹ (Ultra — 2–3 GB RAM) trên máy này'
                    : (tier === 'standard'
                        ? 'Đang BẬT mức Tiêu chuẩn (Standard) trên máy này'
                        : 'Đang TẮT trên máy này');
                hint.textContent = `${stateLabel}. Áp dụng đồng nhất cho Điện thoại (Android & iPhone qua Wi-Fi LAN) ở chế độ cân bằng mặc định: Đủ 100% extension & script thứ 3, tự dàn tải mượt; chỉ lưu riêng trên trình duyệt máy này (localStorage), không ảnh hưởng máy chủ.`;
            }
        };

        /** @param {string} rawVal */
        const applyIosThinMode = (rawVal) => {
            const cleaned = String(rawVal || 'auto').trim().toLowerCase();
            const mode = ['auto', 'standard', 'ultra', 'off', 'on'].includes(cleaned) ? cleaned : 'auto';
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
            refreshSummaryUi();
        };

        document.getElementById('st_sb_ios_thin_mode')?.addEventListener('change', (ev) => {
            const val = /** @type {HTMLSelectElement | null} */ (ev.currentTarget)?.value || 'auto';
            applyIosThinMode(val);
        });

        const hideFloatingCb = /** @type {HTMLInputElement | null} */ (document.getElementById('st_sb_hide_floating_widgets'));
        if (hideFloatingCb) {
            hideFloatingCb.checked = initHideFloatingWidgets;
            hideFloatingCb.addEventListener('change', () => {
                if (hideFloatingCb.checked) {
                    floatingDock?.setEnabled(false);
                }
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
                hint.textContent = `${stateLabel}. Mặc định tự bật đồng nhất cho Điện thoại (Android & iPhone qua Wi-Fi LAN), tắt trên PC (127.0.0.1 / localhost). File gốc trên ổ cứng không đổi; ảnh động giữ nguyên; bấm ảnh vẫn mở full-res.`;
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
        /** @param {boolean} nextChecked */
        const syncSteadyReadFromUi = (nextChecked) => {
            prefs.streamSteadyRead = Boolean(nextChecked);
            const tabCb = /** @type {HTMLInputElement | null} */ (document.getElementById('st_sb_stream_steady_read'));
            if (tabCb && tabCb.checked !== prefs.streamSteadyRead) tabCb.checked = prefs.streamSteadyRead;
            savePrefs();
            syncStreamSteadyRead?.();
        };
        document.getElementById('st_sb_stream_steady_read')?.addEventListener('change', (ev) => {
            const cb = /** @type {HTMLInputElement | null} */ (ev.currentTarget || document.getElementById('st_sb_stream_steady_read'));
            if (cb) syncSteadyReadFromUi(cb.checked);
        });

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
            body.innerHTML = `<div style="color:${pillColor}; font-weight:600;">${rep.wasReset ? '⚠️ ' : '🟢 '}${escHtml(rep.titleVi)}</div>`
                + `<div style="opacity:0.9; margin-top:2px;">${escHtml(rep.detailVi)}</div>`
                + `<div style="opacity:0.75; margin-top:3px;">wasDiscarded: <code>${rep.wasDiscarded ? 'true' : 'false'}</code> • nav: <code>${escHtml(rep.navType)}</code> • ${escHtml(heapPart)} • v9Compat: <code>${rep.v9CompatMode ? 'ON' : 'OFF'}</code></div>`;
        }

        document.getElementById('st_sb_tf_copy')?.addEventListener('click', async () => {
            const line = typeof formatTabForensicsLine === 'function' ? formatTabForensicsLine() : '';
            if (!line) return;
            const btn = document.getElementById('st_sb_tf_copy');
            const ok = await copyDiagText(line);
            if (btn) {
                btn.textContent = ok ? 'Đã chép!' : 'Không thể chép';
                setTimeout(() => { btn.textContent = 'Chép mã chẩn đoán'; }, 1800);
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
                controlCenter?.updateTabBadge('advanced', '');
                btnsEl.style.display = 'none';
                if (hintEl) hintEl.style.display = 'none';
                statusEl.innerHTML = '<span style="opacity:0.75;"><b>LagLog:</b> Chưa cài bộ ghi ST-LagProfiler (cài từ tool ST-LagFix Optimizer nếu cần đo nguyên nhân lag).</span>';
                return;
            }

            if (!lagLogSubscribed && typeof p.subscribe === 'function') {
                lagLogSubscribed = true;
                p.subscribe(() => refreshLagLogUi());
            }

            const enabled = p.isEnabled ? p.isEnabled() : true;
            controlCenter?.updateTabBadge('advanced', enabled ? 'REC' : '');
            const s = p.getSummary();
            btnsEl.style.display = 'flex';
            if (hintEl) hintEl.style.display = 'block';

            if (hdrBadge) {
                if (prefs.ultraLiteMode && !enabled) {
                    hdrBadge.style.display = 'inline-block';
                    hdrBadge.classList.remove('is-hot');
                    hdrBadge.textContent = 'Siêu Đơn Giản';
                } else if (!enabled) {
                    hdrBadge.style.display = 'none';
                } else {
                    hdrBadge.style.display = 'inline-block';
                    const hot = s.realFreezeCount > 0;
                    hdrBadge.classList.toggle('is-hot', hot);
                    hdrBadge.textContent = hot
                        ? `${s.realFreezeCount} đơ (${(s.maxFreezeMs / 1000).toFixed(1)}s)`
                        : (prefs.ultraLiteMode ? 'Siêu Đơn Giản • Mượt' : 'Mượt');
                }
            }

            const stateStr = !enabled
                ? '<span style="color:#94a3b8;"><b>Đang tạm tắt ghi</b></span>'
                : (s.realFreezeCount > 0
                    ? `<span style="color:#fca5a5;"><b>${s.realFreezeCount} đợt đơ</b> (nặng nhất ${(s.maxFreezeMs / 1000).toFixed(1)}s)</span>`
                    : '<span style="color:#6ee7b7;"><b>Mượt</b> (0 đợt đơ ≥500ms)</span>');
            const heapStr = s.heapMB ? ` • Heap ${s.heapMB} MB` : '';
            const reloadStr = s.reloadCount > 0 ? ` • Giữ qua F5 (×${s.reloadCount})` : '';
            statusEl.innerHTML = `<b>LagLog v${s.version || '1.2'}:</b> ${stateStr} • ${s.slowApiCount} API chậm${heapStr}${reloadStr}`;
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
                box.innerHTML = '<b>PreSendTracer đang BẬT:</b> Hãy gửi 1 tin nhắn để xem chi tiết thời gian từng bước (không ghi nội dung chat).';
                return;
            }
            const last = traces[traces.length - 1];
            const st = last.stages || {};
            const topSc = (last.slowScripts || []).slice(0, 3).map((x) => `${x.durMs}ms ${escHtml(x.fn)} @ ${escHtml(x.url)}`).join('<br>');
            const feSec = ((Number(st.frontendMs) || Math.max(0, (Number(st.totalMs) || 0) - (Number(st.backendWait) || 0))) / 1000).toFixed(2);
            const beSec = ((Number(st.backendWait) || 0) / 1000).toFixed(2);
            const totSec = ((Number(st.totalMs) || 0) / 1000).toFixed(2);
            const tokCallersHtml = (last.tokenCallers || []).slice(0, 4).map((c) => `${escHtml(c.caller)} (${c.count} req / ${c.ms} ms)`).join(' • ');
            const postTok = last.postSendApis?.tokenizers;
            const postTokHtml = postTok?.count > 0
                ? `<div style="margin-top:2px;opacity:0.85;">Token chạy nền sau khi gửi (không chặn gửi): <b>${postTok.ms} ms</b> (${postTok.count} req)</div>`
                : '';
            box.innerHTML = `<div style="display:flex;justify-content:space-between;align-items:center;gap:6px;margin-bottom:3px;"><b>Trước khi gửi (Frontend): ${feSec}s • Chờ AI (Backend): ${beSec}s</b><button type="button" class="st-cc-btn-ghost" id="st_sb_presend_clear" style="min-height:24px;padding:1px 7px;font-size:11px;">Xóa</button></div>`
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
        document.getElementById('st_sb_lag_doctor_btn')?.addEventListener('click', () => {
            runLagDoctorUi();
            refreshOverviewKpis();
        });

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
                        if (!drawerDestroyed && statusEl) statusEl.textContent = `⏳ ${step}`;
                    },
                });
                if (drawerDestroyed) return;
                lastFullDiagReport = report;
                writeCachedDiagScore(report, getSafeLocalStorage());
                syncHealthBadges({ score: report.score, stale: false });
                refreshOverviewKpis();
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
                if (!drawerDestroyed && statusEl) {
                    statusEl.textContent = `❌ Chẩn đoán thất bại: ${String(err?.message || err || 'Lỗi không rõ')}`;
                }
            } finally {
                fullDiagRunning = false;
                if (!drawerDestroyed) fullDiagBtn.disabled = false;
            }
        });

        let activeWiWarnMsg = '';
        let lastWiClampAt = 0;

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
                html += '<div>• <b>Trạng thái:</b> Đang TẮT cache từ khóa (0 MB RAM thường, 0 MB VRAM — biên dịch lại mỗi lượt).</div>';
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
                html += '<div style="color:#fcd34d;">• <b>Lưu ý:</b> Chạy lại ST-LagFix Optimizer (v1.3.1+) để bật bộ cache RegExp trong <code>world-info.js</code>.</div>';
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
                box.innerHTML = '<span style="opacity:0.78;">Bấm <b>Quét</b> để đếm tổng từ khóa của <b>Worldbook toàn cục</b> + <b>Lorebook thẻ nhân vật hiện tại</b>.</span>';
                return;
            }
            const curLimit = Math.max(0, Number(prefs.wiRegexCacheMax ?? detectWiCacheHardware().recommended));
            const g = res.global;
            const c = res.card;
            const e = res.extra;
            const tot = res.total;
            const lines = [];
            lines.push(`<div><b>Worldbook toàn cục (${g.books.length} cuốn):</b> <b>${g.keys.toLocaleString('vi-VN')}</b> từ khóa (${g.enabledEntries.toLocaleString('vi-VN')} mục bật)${fmtWiScanBooks(g.books)}</div>`);
            if (res.cardName) {
                const cardLabel = c.embeddedOnly ? 'Lorebook nhúng trong thẻ' : `${c.books.length} cuốn gắn thẻ`;
                lines.push(`<div><b>Thẻ hiện tại (${escHtml(res.cardName)} — ${cardLabel}):</b> <b>${c.keys.toLocaleString('vi-VN')}</b> từ khóa (${c.enabledEntries.toLocaleString('vi-VN')} mục bật)${fmtWiScanBooks(c.books)}</div>`);
            } else {
                lines.push('<div><b>Thẻ hiện tại:</b> <span style="opacity:0.75;">Chưa mở thẻ nhân vật nào (mở 1 chat rồi bấm Quét lại).</span></div>');
            }
            if (e && e.books.length > 0) {
                lines.push(`<div><b>Chat / Persona Lorebook (${e.books.length} cuốn):</b> <b>${e.keys.toLocaleString('vi-VN')}</b> từ khóa (${e.enabledEntries.toLocaleString('vi-VN')} mục bật)${fmtWiScanBooks(e.books)}</div>`);
            }
            const estLabel = tot.estMB >= 1 ? `${tot.estMB.toFixed(2)} MB` : `${Math.round(tot.uniqueKeys * 0.9)} KB`;
            let fitHtml = '';
            if (tot.uniqueKeys === 0) {
                fitHtml = '<span style="color:#94a3b8;">(chưa bật Lorebook nào)</span>';
            } else if (curLimit === 0) {
                fitHtml = `<span style="color:#fcd34d;">Cache đang TẮT</span> <button type="button" class="st-sb-wi-fit-btn" data-fit="${tot.suggestedLimit}">Bật vừa đủ (${tot.suggestedLimit.toLocaleString('vi-VN')})</button>`;
            } else if (curLimit >= tot.uniqueKeys) {
                fitHtml = `<span style="color:#6ee7b7;">Mức đặt ${curLimit.toLocaleString('vi-VN')} đã đủ chứa 100%!</span>`;
            } else {
                fitHtml = `<span style="color:#fcd34d;">Thiếu (đang đặt ${curLimit.toLocaleString('vi-VN')})</span> <button type="button" class="st-sb-wi-fit-btn" data-fit="${tot.suggestedLimit}">Đặt vừa đủ (${tot.suggestedLimit.toLocaleString('vi-VN')})</button>`;
            }
            lines.push(`<div><b>Tổng cần quét mỗi lượt:</b> <b>${tot.keys.toLocaleString('vi-VN')}</b> từ khóa (<b>${tot.uniqueKeys.toLocaleString('vi-VN')}</b> duy nhất${tot.regexKeys > 0 ? `, ${tot.regexKeys.toLocaleString('vi-VN')} /regex/` : ''} • ~<b>${estLabel} RAM</b>) — ${fitHtml}</div>`);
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
                if (box) box.innerHTML = '<span style="color:#fcd34d;">Hãy chạy ST-LagFix Optimizer v1.4.0+ &amp; tải lại ST để bật bộ đếm từ khóa Worldbook + Lorebook thẻ.</span>';
                return;
            }
            if (wiScanInFlight) return;
            wiScanInFlight = true;
            if (box) box.innerHTML = '<span style="opacity:0.8;">Đang đếm từ khóa Worldbook toàn cục &amp; Lorebook thẻ hiện tại...</span>';
            try {
                lastWiScanData = await bridge.scanActiveKeywords();
                renderWiScanBox(lastWiScanData);
            } catch (err) {
                if (box) box.innerHTML = `<span style="color:#fca5a5;">Không quét được từ khóa: ${escHtml(err?.message || err)}</span>`;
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
            btn.textContent = open ? 'Đóng giải thích' : 'Giải thích';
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

        const wiFtsResEl = document.getElementById('st_sb_wi_fts_res');
        wiFtsResEl?.addEventListener('click', (ev) => {
            let cur = /** @type {any} */ (ev?.target);
            let steps = 0;
            while (cur && cur !== wiFtsResEl && steps < 16) {
                steps++;
                const tag = String(cur.tagName || '').toUpperCase();
                const isJump = tag === 'BUTTON'
                    || cur.classList?.contains?.('st-sb-wi-fts-item')
                    || cur.classList?.contains?.('st-sb-wi-jump')
                    || (typeof cur.hasAttribute === 'function' && (cur.hasAttribute('data-book') || cur.hasAttribute('data-wi-jump')))
                    || (typeof cur.getAttribute === 'function' && (cur.getAttribute('data-book') != null || cur.getAttribute('data-wi-jump') != null));
                if (isJump) {
                    controlCenter?.close();
                    break;
                }
                cur = cur.parentElement ?? cur.parentNode ?? null;
            }
        });

        // Native drawer toggle only refreshes lightweight summary/toggles; heavy scans stay lazy inside Tab 3/5.
        wrap.querySelector('.inline-drawer-toggle')?.addEventListener('click', () => {
            queueMicrotask(() => {
                const icon = wrap.querySelector('.inline-drawer-header .inline-drawer-icon');
                const content = /** @type {HTMLElement | null} */ (wrap.querySelector('.inline-drawer-content'));
                const isOpen = icon
                    ? (icon.classList.contains('up') || icon.classList.contains('fa-circle-chevron-up'))
                    : Boolean(content && content.style.display !== 'none' && getComputedStyle(content).display !== 'none');
                if (!isOpen) return;
                refreshSummaryUi();
                refreshIosThinUi();
                syncUltraLiteQuickUi();
                syncCheckboxChecked('st_sb_stream_steady_read', prefs.streamSteadyRead);
                refreshCachedHealthUi();
                if (floatingDock) {
                    const dockCfg = floatingDock.getConfig();
                    if (detectMobileDockEnv() && !dockCfg.enabled && !dockCfg.bannerDismissed && document?.body) {
                        floatingDock.rescan();
                    } else {
                        renderDockUi(floatingDock.getState());
                    }
                }
            });
        });

        renderWiScanBox(null);

        const onLagProfilerReady = () => refreshLagLogUi();
        const onWiCacheReady = () => {
            const gb = getHostRamGB();
            if (gb && isLoopbackHostname(getActiveHostname())) {
                window.__ST_WI_REGEX_CACHE__?.setHostRamGB?.(gb);
            }
            syncThinWiCacheCap();
            refreshWiCacheUi();
        };
        window.addEventListener('st-lag-profiler-ready', onLagProfilerReady);
        window.addEventListener('st-wi-cache-ready', onWiCacheReady);

        /** @type {any} */
        let mobileBannerTimer = null;
        if (detectMobileDockEnv() && floatingDock && !floatingDock.getConfig().enabled && !floatingDock.getConfig().bannerDismissed && document?.body) {
            floatingDock.rescan();
            mobileBannerTimer = setTimeout(() => {
                mobileBannerTimer = null;
                if (!floatingDock) return;
                const cfg = floatingDock.getConfig();
                if (!cfg.enabled && !cfg.bannerDismissed) {
                    floatingDock.rescan();
                }
            }, 1200);
            mobileBannerTimer?.unref?.();
        } else if (floatingDock) {
            renderDockUi(floatingDock.getState());
        }

        document.getElementById('st_sb_ul_toggle')?.addEventListener('click', () => {
            setUltraLiteMode(!prefs.ultraLiteMode, { syncStSettings: true });
            syncUltraLiteQuickUi();
            refreshSummaryUi();
        });

        refreshFn = (msgText = '') => {
            syncUltraLiteQuickUi();
            const msgEl = document.getElementById('st_sb_ul_msg');
            if (msgEl && msgText) {
                msgEl.textContent = msgText;
                msgEl.style.display = 'block';
            }
            syncCheckboxChecked('st_sb_cv_auto', prefs.contentVisibility);
            syncCheckboxChecked('st_sb_smooth_gpu', prefs.smoothGpuBoost !== false);
            syncCheckboxChecked('st_sb_charlist_boost', prefs.charListBoost);
            syncCheckboxChecked('st_sb_regex_boost', prefs.regexEditorBoost);
            syncCheckboxChecked('st_sb_wb_ui', prefs.worldbookUiBoost);
            syncCheckboxChecked('st_sb_lazy_iframe', prefs.lazyIframes);
            syncCheckboxChecked('st_sb_offscreen_dehyd', prefs.offscreenDehydration !== false);
            syncCheckboxChecked('st_sb_gpu_lite', prefs.gpuLiteMode);
            syncCheckboxChecked('st_sb_stream_steady_read', prefs.streamSteadyRead);
            syncCheckboxChecked('st_sb_compute_worker', prefs.computeWorker !== false);
            syncCheckboxChecked('st_sb_worker_tokenizer', prefs.workerTokenizer !== false && !prefs.ultraLiteMode);
            syncCheckboxChecked('st_sb_console_guard', prefs.consoleLogGuard !== false);
            syncCheckboxChecked('st_sb_tab_ram_warn', prefs.tabRamWarn !== false);
            syncCheckboxChecked('st_sb_v9_compat', prefs.v9CompatMode);
            syncCheckboxChecked('st_sb_lag_enabled', prefs.lagProfilerEnabled === true);
            syncCheckboxChecked('st_sb_presend_tracer', prefs.preSendTracer === true);
            syncCheckboxChecked('st_sb_hide_floating_widgets', syncHideFloatingWidgetsFromStorage());
            refreshSummaryUi();
            refreshOverviewKpis();
            refreshIosThinUi();
            refreshImgProxyUi();
            refreshScrollWarnUi();
            refreshLagLogUi();
            refreshPreSendUi();
            refreshWiCacheUi();
            refreshTabForensicsUi();
            refreshCachedHealthUi();
            if (floatingDock) renderDockUi(floatingDock.getState());
        };

        cleanupFn = () => {
            drawerDestroyed = true;
            if (mobileBannerTimer !== null) {
                clearTimeout(mobileBannerTimer);
                mobileBannerTimer = null;
            }
            window.removeEventListener?.('st-lag-profiler-ready', onLagProfilerReady);
            window.removeEventListener?.('st-wi-cache-ready', onWiCacheReady);
            dockPicker?.destroy?.();
            dockPicker = null;
            localExtFilterHandle?.destroy?.();
            localExtFilterHandle = null;
            mobileSuperOptHandle?.destroy?.();
            mobileSuperOptHandle = null;
            browserCacheManagerHandle?.destroy?.();
            browserCacheManagerHandle = null;
            lanQrModal?.destroy?.();
            lanQrModal = null;
            lanQrHandle?.destroy?.();
            lanQrHandle = null;
            floatingDock?.destroy?.();
            floatingDock = null;
            themeStudio?.destroy?.();
            themeStudio = null;
            controlCenter?.destroy?.();
            controlCenter = null;
        };

        const gb = getHostRamGB();
        if (gb && isLoopbackHostname(getActiveHostname())) {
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
        getControlCenter: () => controlCenter,
        getFloatingDock: () => floatingDock,
        getDockPicker: () => dockPicker,
        getThemeStudio: () => themeStudio,
        getBrowserCacheManager: () => browserCacheManagerHandle,
        destroy: () => {
            cleanupFn?.();
            cleanupFn = null;
        },
    };
}

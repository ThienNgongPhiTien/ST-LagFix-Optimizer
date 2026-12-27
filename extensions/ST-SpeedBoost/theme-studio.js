// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */

export const UI_THEME_STORAGE_KEY = 'st_sb_ui_theme_v1';

/**
 * @typedef {{
 *   id: string,
 *   name: string,
 *   tagline: string,
 *   scheme: 'dark' | 'light',
 *   bg: string,
 *   surface: string,
 *   surfaceElev: string,
 *   border: string,
 *   text: string,
 *   muted: string,
 *   accent: string,
 * }} UiThemePreset
 *
 * @typedef {{
 *   version: 1,
 *   themePreset: string,
 *   uiStyle: 'cockpit' | 'sharp' | 'soft' | 'minimal',
 *   customAccent: string,
 *   dockColorMode: 'sync' | 'custom',
 *   dockBorderColor: string,
 *   dockBorderStyle: 'solid' | 'glow' | 'filled' | 'stealth',
 *   dockBorderWidth: 1 | 1.5 | 2 | 2.5,
 * }} UiThemeConfig
 *
 * @typedef {{
 *   getConfig: () => UiThemeConfig,
 *   setConfig: (patch: Partial<UiThemeConfig>) => UiThemeConfig,
 *   reset: () => UiThemeConfig,
 *   applyToDocument: (doc?: any) => void,
 *   applyToDockRoot: (dockRoot?: any) => void,
 *   mountStudio: (mountEl: any) => void,
 *   destroy: () => void,
 * }} UiThemeStudioController
 */

/** @type {readonly UiThemePreset[]} */
export const UI_THEME_PRESETS = Object.freeze([
    Object.freeze({
        id: 'electric-volt',
        name: 'Xanh Điện Quang',
        tagline: 'Buồng lái kỹ thuật mặc định',
        scheme: 'dark',
        bg: '#0b111c',
        surface: '#121a29',
        surfaceElev: '#182336',
        border: '#24344d',
        text: '#edf2f9',
        muted: '#94a6bf',
        accent: '#38bdf8',
    }),
    Object.freeze({
        id: 'emerald-matrix',
        name: 'Ngọc Lục Bảo',
        tagline: 'Tông xanh ngọc dịu mắt',
        scheme: 'dark',
        bg: '#071412',
        surface: '#0e221e',
        surfaceElev: '#142f29',
        border: '#21473f',
        text: '#ecfdf5',
        muted: '#8bb8ad',
        accent: '#10b981',
    }),
    Object.freeze({
        id: 'amber-forge',
        name: 'Hổ Phách Rèn',
        tagline: 'Nền tối ấm áp, ánh vàng rèn',
        scheme: 'dark',
        bg: '#14100b',
        surface: '#1f1810',
        surfaceElev: '#2a2117',
        border: '#473624',
        text: '#fef3e2',
        muted: '#c2a88a',
        accent: '#f59e0b',
    }),
    Object.freeze({
        id: 'violet-nebula',
        name: 'Tím Tinh Vân',
        tagline: 'Chàm sâu kết hợp tím sáng',
        scheme: 'dark',
        bg: '#110c1d',
        surface: '#1b142d',
        surfaceElev: '#251c3d',
        border: '#3b2d5e',
        text: '#f3effe',
        muted: '#a99bc9',
        accent: '#a78bfa',
    }),
    Object.freeze({
        id: 'rose-sakura',
        name: 'Hồng Anh Đào',
        tagline: 'Nền mận trầm & điểm nhấn hồng',
        scheme: 'dark',
        bg: '#180d14',
        surface: '#251520',
        surfaceElev: '#331d2c',
        border: '#522f46',
        text: '#fdf2f8',
        muted: '#c79ab5',
        accent: '#f472b6',
    }),
    Object.freeze({
        id: 'crimson-pulse',
        name: 'Đỏ Hỏa Diệm',
        tagline: 'Carbon đậm tương phản san hô',
        scheme: 'dark',
        bg: '#160c0e',
        surface: '#231317',
        surfaceElev: '#301a20',
        border: '#4f2a33',
        text: '#fff1f2',
        muted: '#c997a0',
        accent: '#fb7185',
    }),
    Object.freeze({
        id: 'mono-stealth',
        name: 'Tối Giản Graphite',
        tagline: 'Đơn sắc không chói mắt',
        scheme: 'dark',
        bg: '#0c0d10',
        surface: '#16181d',
        surfaceElev: '#20232b',
        border: '#343946',
        text: '#f1f5f9',
        muted: '#9ca3af',
        accent: '#e2e8f0',
    }),
    Object.freeze({
        id: 'frost-daylight',
        name: 'Sáng Thanh Lịch',
        tagline: 'Nền sáng rõ nét cho theme sáng',
        scheme: 'light',
        bg: '#f1f5f9',
        surface: '#ffffff',
        surfaceElev: '#e8eef6',
        border: '#cbd5e1',
        text: '#0f172a',
        muted: '#475569',
        accent: '#0284c7',
    }),
]);

export const UI_STYLE_MODES = Object.freeze([
    Object.freeze({ id: 'cockpit', label: 'Buồng Lái', desc: 'Cân bằng, sắc nét mặc định' }),
    Object.freeze({ id: 'sharp', label: 'Góc Cạnh Pro', desc: 'Bo góc gọn, cảm giác kỹ thuật' }),
    Object.freeze({ id: 'soft', label: 'Bo Tròn Mềm', desc: 'Bo tròn lớn, mềm mại dễ nhìn' }),
    Object.freeze({ id: 'minimal', label: 'Phẳng Tối Giản', desc: 'Không bóng đổ, nhẹ tối đa' }),
]);

export const DOCK_BORDER_SWATCHES = Object.freeze([
    Object.freeze({ hex: '#38bdf8', label: 'Xanh Điện' }),
    Object.freeze({ hex: '#10b981', label: 'Ngọc Lục' }),
    Object.freeze({ hex: '#a78bfa', label: 'Tím Neon' }),
    Object.freeze({ hex: '#f472b6', label: 'Hồng Phấn' }),
    Object.freeze({ hex: '#f59e0b', label: 'Hổ Phách' }),
    Object.freeze({ hex: '#fb7185', label: 'San Hô' }),
    Object.freeze({ hex: '#2dd4bf', label: 'Bạc Hà' }),
    Object.freeze({ hex: '#818cf8', label: 'Chàm Sáng' }),
    Object.freeze({ hex: '#facc15', label: 'Vàng Nắng' }),
    Object.freeze({ hex: '#e2e8f0', label: 'Trắng Bạc' }),
]);

export const DOCK_BORDER_STYLES = Object.freeze([
    Object.freeze({ id: 'solid', label: 'Viền Sắc Nét' }),
    Object.freeze({ id: 'glow', label: 'Phát Sáng Neon' }),
    Object.freeze({ id: 'filled', label: 'Phủ Màu Nổi' }),
    Object.freeze({ id: 'stealth', label: 'Tàng Hình Nhẹ' }),
]);

export const DOCK_BORDER_WIDTHS = Object.freeze([1, 1.5, 2, 2.5]);

const PRESET_MAP = new Map(UI_THEME_PRESETS.map((p) => [p.id, p]));
const STYLE_ID_SET = new Set(UI_STYLE_MODES.map((s) => s.id));
const DOCK_BORDER_STYLE_SET = new Set(DOCK_BORDER_STYLES.map((s) => s.id));
const DOCK_BORDER_WIDTH_SET = new Set(DOCK_BORDER_WIDTHS);

const SVG_PREVIEW_BOLT = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>';
const SVG_PREVIEW_GRID = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>';
const SVG_PREVIEW_CHEVRON = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 18 9 12 15 6"/></svg>';

/**
 * @param {unknown} raw
 * @returns {string}
 */
export function normalizeHexColor(raw) {
    if (typeof raw !== 'string') return '';
    const s = raw.trim();
    const m6 = s.match(/^#([0-9a-f]{6})$/i);
    if (m6) return `#${m6[1].toLowerCase()}`;
    const m3 = s.match(/^#([0-9a-f]{3})$/i);
    if (m3) {
        const [a, b, c] = m3[1].toLowerCase().split('');
        return `#${a}${a}${b}${b}${c}${c}`;
    }
    return '';
}

/**
 * @param {string} hex
 * @returns {{ r: number, g: number, b: number }}
 */
function hexToRgb(hex) {
    const clean = normalizeHexColor(hex) || '#38bdf8';
    return {
        r: Number.parseInt(clean.slice(1, 3), 16),
        g: Number.parseInt(clean.slice(3, 5), 16),
        b: Number.parseInt(clean.slice(5, 7), 16),
    };
}

/**
 * @param {string} hex
 * @param {number} alpha
 * @returns {string}
 */
export function hexToRgba(hex, alpha) {
    const { r, g, b } = hexToRgb(hex);
    const a = Math.max(0, Math.min(1, Number(alpha) || 0));
    return `rgba(${r}, ${g}, ${b}, ${a})`;
}

/**
 * @param {number} c
 * @returns {number}
 */
function srgbToLinear(c) {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}

/**
 * Computes WCAG-safe foreground text color for solid accent badges.
 * @param {string} hex
 * @returns {'#06101d' | '#f8fafc'}
 */
export function computeContrastBadgeText(hex) {
    const { r, g, b } = hexToRgb(hex);
    const lum = 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
    return lum >= 0.36 ? '#06101d' : '#f8fafc';
}

/**
 * @returns {UiThemeConfig}
 */
export function createDefaultUiThemeConfig() {
    return {
        version: 1,
        themePreset: 'electric-volt',
        uiStyle: 'cockpit',
        customAccent: '',
        dockColorMode: 'sync',
        dockBorderColor: '#38bdf8',
        dockBorderStyle: 'solid',
        dockBorderWidth: 1.5,
    };
}

/**
 * @param {any} raw
 * @returns {UiThemeConfig}
 */
export function normalizeUiThemeConfig(raw) {
    const def = createDefaultUiThemeConfig();
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return def;
    if (raw.version !== undefined && raw.version !== 1) return def;

    const themePreset = typeof raw.themePreset === 'string' && PRESET_MAP.has(raw.themePreset)
        ? raw.themePreset
        : def.themePreset;
    const uiStyle = typeof raw.uiStyle === 'string' && STYLE_ID_SET.has(raw.uiStyle)
        ? /** @type {UiThemeConfig['uiStyle']} */ (raw.uiStyle)
        : def.uiStyle;
    const customAccent = normalizeHexColor(raw.customAccent);
    const dockColorMode = raw.dockColorMode === 'custom' ? 'custom' : 'sync';
    const dockBorderColor = normalizeHexColor(raw.dockBorderColor) || def.dockBorderColor;
    const dockBorderStyle = typeof raw.dockBorderStyle === 'string' && DOCK_BORDER_STYLE_SET.has(raw.dockBorderStyle)
        ? /** @type {UiThemeConfig['dockBorderStyle']} */ (raw.dockBorderStyle)
        : def.dockBorderStyle;
    const numW = Number(raw.dockBorderWidth);
    const dockBorderWidth = DOCK_BORDER_WIDTH_SET.has(/** @type {any} */ (numW))
        ? /** @type {UiThemeConfig['dockBorderWidth']} */ (numW)
        : def.dockBorderWidth;

    return {
        version: 1,
        themePreset,
        uiStyle,
        customAccent,
        dockColorMode,
        dockBorderColor,
        dockBorderStyle,
        dockBorderWidth,
    };
}

/**
 * @param {any} [win]
 * @returns {any}
 */
function resolveDefaultStorage(win) {
    try {
        if (win && win.localStorage) return win.localStorage;
        if (typeof globalThis !== 'undefined' && globalThis.localStorage) return globalThis.localStorage;
    } catch {}
    return null;
}

/**
 * @param {Pick<Storage, 'getItem'> | null | undefined} [storage]
 * @returns {UiThemeConfig}
 */
export function readUiThemeConfig(storage = undefined) {
    const store = storage === undefined ? resolveDefaultStorage() : storage;
    try {
        if (!store || typeof store.getItem !== 'function') return createDefaultUiThemeConfig();
        const raw = store.getItem(UI_THEME_STORAGE_KEY);
        if (!raw || typeof raw !== 'string') return createDefaultUiThemeConfig();
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || parsed.version !== 1) {
            return createDefaultUiThemeConfig();
        }
        return normalizeUiThemeConfig(parsed);
    } catch {
        return createDefaultUiThemeConfig();
    }
}

/**
 * @param {Partial<UiThemeConfig> | null | undefined} cfg
 * @param {Pick<Storage, 'setItem'> | null | undefined} [storage]
 * @returns {UiThemeConfig}
 */
export function writeUiThemeConfig(cfg, storage = undefined) {
    const normalized = normalizeUiThemeConfig(cfg);
    const store = storage === undefined ? resolveDefaultStorage() : storage;
    try {
        if (store && typeof store.setItem === 'function') {
            store.setItem(UI_THEME_STORAGE_KEY, JSON.stringify(normalized));
        }
    } catch {}
    return normalized;
}

/**
 * @param {UiThemeConfig} cfg
 * @returns {{
 *   preset: UiThemePreset,
 *   centerAccent: string,
 *   dockAccent: string,
 *   centerVars: Record<string, string>,
 *   dockVars: Record<string, string>,
 * }}
 */
export function resolveThemeVariables(cfg) {
    const normalized = normalizeUiThemeConfig(cfg);
    const preset = PRESET_MAP.get(normalized.themePreset) || UI_THEME_PRESETS[0];
    const centerAccent = normalized.customAccent || preset.accent;
    const dockAccent = normalized.dockColorMode === 'custom'
        ? normalized.dockBorderColor
        : centerAccent;
    const isLight = preset.scheme === 'light';

    /** @type {Record<string, string>} */
    const centerVars = {
        '--st-cc-bg': preset.bg,
        '--st-cc-surface': preset.surface,
        '--st-cc-surface-elev': preset.surfaceElev,
        '--st-cc-border': preset.border,
        '--st-cc-text': preset.text,
        '--st-cc-muted': preset.muted,
        '--st-cc-accent': centerAccent,
        '--st-cc-accent-soft': hexToRgba(centerAccent, isLight ? 0.12 : 0.15),
        '--st-cc-accent-hover': hexToRgba(centerAccent, isLight ? 0.2 : 0.26),
        '--st-cc-accent-border': hexToRgba(centerAccent, isLight ? 0.55 : 0.5),
        '--st-cc-badge-text': computeContrastBadgeText(centerAccent),
    };

    /** @type {Record<string, string>} */
    const dockVars = {
        ...centerVars,
        '--st-dock-accent': dockAccent,
        '--st-dock-accent-soft': hexToRgba(dockAccent, isLight ? 0.14 : 0.18),
        '--st-dock-accent-border': hexToRgba(dockAccent, isLight ? 0.65 : 0.55),
        '--st-dock-glow': hexToRgba(dockAccent, isLight ? 0.35 : 0.45),
        '--st-dock-fill': hexToRgba(dockAccent, isLight ? 0.2 : 0.26),
        '--st-dock-badge-text': computeContrastBadgeText(dockAccent),
        '--st-dock-border-w': `${normalized.dockBorderWidth}px`,
    };

    return { preset, centerAccent, dockAccent, centerVars, dockVars };
}

/**
 * @param {any} el
 * @param {Record<string, string>} vars
 */
function applyCssVars(el, vars) {
    const style = el?.style;
    if (!style) return;
    for (const [prop, val] of Object.entries(vars)) {
        if (typeof style.setProperty === 'function') {
            style.setProperty(prop, val);
        } else {
            style[prop] = val;
        }
    }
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

/**
 * @param {any} el
 * @param {UiThemeConfig} cfg
 * @param {{ isDock?: boolean }} [opts]
 */
export function applyThemeToElement(el, cfg, opts = undefined) {
    if (!el || typeof el !== 'object') return;
    const normalized = normalizeUiThemeConfig(cfg);
    const { preset, centerVars, dockVars } = resolveThemeVariables(normalized);
    applyCssVars(el, opts?.isDock ? dockVars : centerVars);
    safeSetAttr(el, 'data-st-theme', preset.id);
    safeSetAttr(el, 'data-st-scheme', preset.scheme);
    safeSetAttr(el, 'data-st-ui-style', normalized.uiStyle);
    if (opts?.isDock) {
        safeSetAttr(el, 'data-st-dock-style', normalized.dockBorderStyle);
    }
}

/**
 * @param {string} text
 * @returns {string}
 */
function escAttr(text) {
    return String(text || '')
        .replace(/&/g, '&amp;')
        .replace(/"/g, '&quot;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

/**
 * @param {{
 *   doc?: any,
 *   win?: any,
 *   storage?: any,
 *   onChange?: ((cfg: UiThemeConfig) => void) | null,
 * }} [opts]
 * @returns {UiThemeStudioController}
 */
export function createUiThemeStudio(opts = {}) {
    const win = opts.win ?? (typeof window !== 'undefined' ? window : globalThis);
    const doc = opts.doc ?? (typeof document !== 'undefined' ? document : win?.document ?? null);
    const storage = opts.storage === undefined ? resolveDefaultStorage(win) : opts.storage;
    const onChange = typeof opts.onChange === 'function' ? opts.onChange : null;

    let config = readUiThemeConfig(storage);
    /** @type {any} */
    let mountedRoot = null;
    let destroyed = false;

    /**
     * @param {any} [targetDoc]
     */
    function applyToDocument(targetDoc = doc) {
        if (!targetDoc || typeof targetDoc.getElementById !== 'function') return;
        const centerEl = targetDoc.getElementById('st_sb_center_backdrop');
        const drawerEl = targetDoc.getElementById('st_speedboost_drawer');
        const dockEl = targetDoc.getElementById('st_sb_floating_dock');
        const previewEl = targetDoc.getElementById('st_sb_theme_preview');
        const previewDockEl = targetDoc.getElementById('st_sb_theme_preview_dock');

        if (centerEl) applyThemeToElement(centerEl, config, { isDock: false });
        if (drawerEl) applyThemeToElement(drawerEl, config, { isDock: false });
        if (dockEl) applyThemeToElement(dockEl, config, { isDock: true });
        if (previewEl) applyThemeToElement(previewEl, config, { isDock: false });
        if (previewDockEl) applyThemeToElement(previewDockEl, config, { isDock: true });
    }

    /**
     * @param {any} [dockRoot]
     */
    function applyToDockRoot(dockRoot = null) {
        const el = dockRoot || doc?.getElementById?.('st_sb_floating_dock') || null;
        if (el) applyThemeToElement(el, config, { isDock: true });
    }

    function syncStudioUi() {
        applyToDocument(doc);
        if (!mountedRoot || typeof mountedRoot.querySelectorAll !== 'function') return;

        const { preset, centerAccent, dockAccent } = resolveThemeVariables(config);

        const presetBtns = mountedRoot.querySelectorAll('[data-st-preset-id]');
        for (let i = 0; i < presetBtns.length; i++) {
            const btn = presetBtns[i];
            const active = btn.getAttribute('data-st-preset-id') === config.themePreset;
            btn.classList?.toggle?.('is-active', active);
            safeSetAttr(btn, 'aria-pressed', active ? 'true' : 'false');
        }

        const styleBtns = mountedRoot.querySelectorAll('[data-st-ui-style-opt]');
        for (let i = 0; i < styleBtns.length; i++) {
            const btn = styleBtns[i];
            const active = btn.getAttribute('data-st-ui-style-opt') === config.uiStyle;
            btn.classList?.toggle?.('is-active', active);
            safeSetAttr(btn, 'aria-pressed', active ? 'true' : 'false');
        }

        const centerSwatches = mountedRoot.querySelectorAll('[data-st-center-swatch]');
        for (let i = 0; i < centerSwatches.length; i++) {
            const btn = centerSwatches[i];
            const hex = btn.getAttribute('data-st-center-swatch') || '';
            const active = config.customAccent !== '' && config.customAccent === hex.toLowerCase();
            btn.classList?.toggle?.('is-active', active);
            safeSetAttr(btn, 'aria-pressed', active ? 'true' : 'false');
        }

        const centerResetAccent = mountedRoot.querySelector('#st_sb_theme_center_accent_auto');
        if (centerResetAccent) {
            const isAuto = config.customAccent === '';
            centerResetAccent.classList?.toggle?.('is-active', isAuto);
            safeSetAttr(centerResetAccent, 'aria-pressed', isAuto ? 'true' : 'false');
        }

        const centerPicker = mountedRoot.querySelector('#st_sb_theme_center_color_picker');
        if (centerPicker && centerPicker.value !== centerAccent) centerPicker.value = centerAccent;
        const centerHexLabel = mountedRoot.querySelector('#st_sb_theme_center_hex');
        if (centerHexLabel) centerHexLabel.textContent = centerAccent.toUpperCase();

        const modeSyncBtn = mountedRoot.querySelector('#st_sb_dock_color_mode_sync');
        const modeCustomBtn = mountedRoot.querySelector('#st_sb_dock_color_mode_custom');
        if (modeSyncBtn) {
            const active = config.dockColorMode === 'sync';
            modeSyncBtn.classList?.toggle?.('is-active', active);
            safeSetAttr(modeSyncBtn, 'aria-pressed', active ? 'true' : 'false');
        }
        if (modeCustomBtn) {
            const active = config.dockColorMode === 'custom';
            modeCustomBtn.classList?.toggle?.('is-active', active);
            safeSetAttr(modeCustomBtn, 'aria-pressed', active ? 'true' : 'false');
        }

        const dockSwatches = mountedRoot.querySelectorAll('[data-st-dock-swatch]');
        for (let i = 0; i < dockSwatches.length; i++) {
            const btn = dockSwatches[i];
            const hex = btn.getAttribute('data-st-dock-swatch') || '';
            const active = config.dockColorMode === 'custom' && config.dockBorderColor === hex.toLowerCase();
            btn.classList?.toggle?.('is-active', active);
            safeSetAttr(btn, 'aria-pressed', active ? 'true' : 'false');
        }

        const dockPicker = mountedRoot.querySelector('#st_sb_dock_color_picker');
        if (dockPicker && dockPicker.value !== dockAccent) dockPicker.value = dockAccent;
        const dockHexLabel = mountedRoot.querySelector('#st_sb_dock_color_hex');
        if (dockHexLabel) {
            dockHexLabel.textContent = config.dockColorMode === 'sync'
                ? `${dockAccent.toUpperCase()} (Đồng bộ)`
                : dockAccent.toUpperCase();
        }

        const borderStyleBtns = mountedRoot.querySelectorAll('[data-st-dock-border-style]');
        for (let i = 0; i < borderStyleBtns.length; i++) {
            const btn = borderStyleBtns[i];
            const active = btn.getAttribute('data-st-dock-border-style') === config.dockBorderStyle;
            btn.classList?.toggle?.('is-active', active);
            safeSetAttr(btn, 'aria-pressed', active ? 'true' : 'false');
        }

        const borderWidthBtns = mountedRoot.querySelectorAll('[data-st-dock-border-width]');
        for (let i = 0; i < borderWidthBtns.length; i++) {
            const btn = borderWidthBtns[i];
            const w = Number(btn.getAttribute('data-st-dock-border-width'));
            const active = w === config.dockBorderWidth;
            btn.classList?.toggle?.('is-active', active);
            safeSetAttr(btn, 'aria-pressed', active ? 'true' : 'false');
        }

        const previewMeta = mountedRoot.querySelector('#st_sb_theme_preview_meta');
        if (previewMeta) {
            const styleLabel = UI_STYLE_MODES.find((s) => s.id === config.uiStyle)?.label || config.uiStyle;
            const dockStyleLabel = DOCK_BORDER_STYLES.find((s) => s.id === config.dockBorderStyle)?.label || config.dockBorderStyle;
            previewMeta.textContent = `${preset.name} • ${styleLabel} • Viền ${dockStyleLabel} (${config.dockBorderWidth}px)`;
        }
    }

    /**
     * @param {Partial<UiThemeConfig>} patch
     * @returns {UiThemeConfig}
     */
    function setConfig(patch) {
        if (destroyed) return { ...config };
        config = writeUiThemeConfig({ ...config, ...patch }, storage);
        syncStudioUi();
        try {
            onChange?.({ ...config });
        } catch {}
        return { ...config };
    }

    /**
     * @returns {UiThemeConfig}
     */
    function reset() {
        return setConfig(createDefaultUiThemeConfig());
    }

    /**
     * @param {any} mountEl
     */
    function mountStudio(mountEl) {
        if (!mountEl || destroyed) return;
        mountedRoot = mountEl;

        const presetCardsHtml = UI_THEME_PRESETS.map((p) => `
          <button type="button" class="st-theme-preset-card" data-st-preset-id="${escAttr(p.id)}" aria-pressed="false" title="${escAttr(p.tagline)}">
            <span class="st-theme-preset-dots" aria-hidden="true">
              <span class="st-theme-dot" style="background:${p.bg};border-color:${p.border};"></span>
              <span class="st-theme-dot" style="background:${p.surface};border-color:${p.border};"></span>
              <span class="st-theme-dot" style="background:${p.accent};border-color:${p.accent};"></span>
            </span>
            <span class="st-theme-preset-info">
              <span class="st-theme-preset-name">${escAttr(p.name)}</span>
              <span class="st-theme-preset-sub">${escAttr(p.scheme === 'light' ? 'Nền sáng' : 'Nền tối')}</span>
            </span>
          </button>
        `).join('');

        const uiStyleBtnsHtml = UI_STYLE_MODES.map((s) => `
          <button type="button" class="st-cc-seg-btn" data-st-ui-style-opt="${escAttr(s.id)}" aria-pressed="false" title="${escAttr(s.desc)}">${escAttr(s.label)}</button>
        `).join('');

        const centerSwatchBtnsHtml = DOCK_BORDER_SWATCHES.map((sw) => `
          <button type="button" class="st-theme-swatch" data-st-center-swatch="${escAttr(sw.hex)}" aria-label="Màu nhấn Trung Tâm ${escAttr(sw.label)}" aria-pressed="false" title="${escAttr(sw.label)} (${escAttr(sw.hex)})" style="--st-swatch:${sw.hex};"></button>
        `).join('');

        const dockSwatchBtnsHtml = DOCK_BORDER_SWATCHES.map((sw) => `
          <button type="button" class="st-theme-swatch" data-st-dock-swatch="${escAttr(sw.hex)}" aria-label="Màu viền nút thu gọn ${escAttr(sw.label)}" aria-pressed="false" title="${escAttr(sw.label)} (${escAttr(sw.hex)})" style="--st-swatch:${sw.hex};"></button>
        `).join('');

        const dockStyleBtnsHtml = DOCK_BORDER_STYLES.map((st) => `
          <button type="button" class="st-cc-seg-btn" data-st-dock-border-style="${escAttr(st.id)}" aria-pressed="false">${escAttr(st.label)}</button>
        `).join('');

        const dockWidthBtnsHtml = DOCK_BORDER_WIDTHS.map((w) => `
          <button type="button" class="st-cc-seg-btn" data-st-dock-border-width="${w}" aria-pressed="false">${w}px</button>
        `).join('');

        mountEl.innerHTML = `
          <div class="st-cc-card-head">
            <div>
              <h3 class="st-cc-card-title">Giao Diện Trung Tâm &amp; Màu Viền Nút Thu Gọn</h3>
              <div class="st-cc-card-desc">Đổi bảng màu, phong cách giao diện Trung Tâm và màu/kiểu viền của nút thu gọn trực tiếp kèm xem trước tức thì (chỉ lưu <code>localStorage</code> trên thiết bị này).</div>
            </div>
            <button type="button" class="st-cc-btn-ghost" id="st_sb_theme_reset_btn">Đặt lại mặc định</button>
          </div>

          <div class="st-theme-preview-stage" id="st_sb_theme_preview" aria-label="Khung xem trước giao diện trực tiếp">
            <div class="st-theme-preview-top">
              <span class="st-theme-preview-label">Xem trước trực tiếp</span>
              <span class="st-theme-preview-meta" id="st_sb_theme_preview_meta"></span>
            </div>
            <div class="st-theme-preview-grid">
              <div class="st-theme-mini-cc">
                <div class="st-theme-mini-cc-head">
                  <span class="st-theme-mini-brand">${SVG_PREVIEW_BOLT}<span>Trung Tâm ST-LagFix</span></span>
                  <span class="st-theme-mini-badge">96/100</span>
                </div>
                <div class="st-theme-mini-cc-body">
                  <div class="st-theme-mini-tabs">
                    <span class="st-theme-mini-tab is-active">Tổng Quan</span>
                    <span class="st-theme-mini-tab">Nút Nổi</span>
                    <span class="st-theme-mini-tab">RAM</span>
                  </div>
                  <div class="st-theme-mini-card">
                    <div class="st-theme-mini-row">
                      <span>Chế độ mượt</span>
                      <span class="st-theme-mini-switch"></span>
                    </div>
                    <span class="st-theme-mini-cta">Chẩn Đoán 1-Click</span>
                  </div>
                </div>
              </div>

              <div class="st-theme-mini-dock-stage" id="st_sb_theme_preview_dock">
                <div class="st-theme-mini-screen-label">Mẫu nút thu gọn</div>
                <div class="st-theme-mini-dock-samples">
                  <div class="st-theme-mini-fab" aria-hidden="true">
                    <span class="st-dock-trigger-icon">${SVG_PREVIEW_GRID}</span>
                    <span class="st-dock-badge">5</span>
                  </div>
                  <div class="st-theme-mini-handle" aria-hidden="true">
                    <span class="st-dock-trigger-icon">${SVG_PREVIEW_CHEVRON}</span>
                    <span class="st-dock-badge">5</span>
                  </div>
                </div>
                <div class="st-theme-mini-dock-caption">Nút tròn FAB &amp; Tay cầm mép</div>
              </div>
            </div>
          </div>

          <div class="st-theme-section">
            <div class="st-cc-row-label" style="font-weight:600;">1. Bảng màu Trung Tâm &amp; Khay nút nổi</div>
            <div class="st-theme-preset-grid" role="group" aria-label="Chọn bảng màu giao diện">
              ${presetCardsHtml}
            </div>
          </div>

          <div class="st-theme-section">
            <div class="st-cc-row">
              <span class="st-cc-row-label" style="font-weight:600;">2. Phong cách giao diện</span>
              <div class="st-cc-seg-group" role="group" aria-label="Chọn phong cách giao diện">
                ${uiStyleBtnsHtml}
              </div>
            </div>
          </div>

          <div class="st-theme-section">
            <div class="st-cc-row">
              <span class="st-cc-row-label" style="font-weight:600;">3. Màu nhấn Trung Tâm (tuỳ chỉnh riêng)</span>
              <div class="st-theme-picker-inline">
                <button type="button" class="st-cc-seg-btn" id="st_sb_theme_center_accent_auto" aria-pressed="true">Theo bảng màu</button>
                <label class="st-theme-color-chip" for="st_sb_theme_center_color_picker" title="Chọn mã màu tự do cho Trung Tâm">
                  <input type="color" id="st_sb_theme_center_color_picker" value="#38bdf8" aria-label="Chọn mã màu tự do cho Trung Tâm" />
                  <span id="st_sb_theme_center_hex">#38BDF8</span>
                </label>
              </div>
            </div>
            <div class="st-theme-swatch-row" role="group" aria-label="Chọn nhanh màu nhấn Trung Tâm">
              ${centerSwatchBtnsHtml}
            </div>
          </div>

          <div class="st-theme-section st-theme-section-dock">
            <div class="st-cc-row">
              <span class="st-cc-row-label" style="font-weight:600;">4. Màu viền &amp; điểm nhấn của Nút Thu Gọn</span>
              <div class="st-cc-seg-group" role="group" aria-label="Chế độ màu nút thu gọn">
                <button type="button" class="st-cc-seg-btn" id="st_sb_dock_color_mode_sync" aria-pressed="true">Đồng bộ Trung Tâm</button>
                <button type="button" class="st-cc-seg-btn" id="st_sb_dock_color_mode_custom" aria-pressed="false">Tự chọn màu riêng</button>
              </div>
            </div>

            <div class="st-theme-swatch-bar">
              <div class="st-theme-swatch-row" role="group" aria-label="Chọn nhanh màu viền nút thu gọn">
                ${dockSwatchBtnsHtml}
              </div>
              <label class="st-theme-color-chip" for="st_sb_dock_color_picker" title="Chọn mã màu viền tự do cho nút thu gọn">
                <input type="color" id="st_sb_dock_color_picker" value="#38bdf8" aria-label="Chọn mã màu viền tự do cho nút thu gọn" />
                <span id="st_sb_dock_color_hex">#38BDF8</span>
              </label>
            </div>

            <div class="st-cc-row">
              <span class="st-cc-row-label">Phong cách viền nút thu gọn</span>
              <div class="st-cc-seg-group" role="group" aria-label="Chọn phong cách viền nút thu gọn">
                ${dockStyleBtnsHtml}
              </div>
            </div>

            <div class="st-cc-row">
              <span class="st-cc-row-label">Độ dày viền nút thu gọn</span>
              <div class="st-cc-seg-group" role="group" aria-label="Chọn độ dày viền nút thu gọn">
                ${dockWidthBtnsHtml}
              </div>
            </div>
          </div>
        `;

        const bindClick = (sel, handler) => {
            const list = mountEl.querySelectorAll?.(sel) || [];
            for (let i = 0; i < list.length; i++) {
                const node = list[i];
                node.addEventListener?.('click', () => handler(node));
            }
        };

        bindClick('[data-st-preset-id]', (btn) => {
            const id = btn.getAttribute('data-st-preset-id');
            if (id) setConfig({ themePreset: id, customAccent: '' });
        });
        bindClick('[data-st-ui-style-opt]', (btn) => {
            const st = btn.getAttribute('data-st-ui-style-opt');
            if (st) setConfig({ uiStyle: /** @type {UiThemeConfig['uiStyle']} */ (st) });
        });
        bindClick('[data-st-center-swatch]', (btn) => {
            const hex = btn.getAttribute('data-st-center-swatch');
            if (hex) setConfig({ customAccent: hex });
        });
        mountEl.querySelector?.('#st_sb_theme_center_accent_auto')?.addEventListener?.('click', () => {
            setConfig({ customAccent: '' });
        });
        const centerPicker = mountEl.querySelector?.('#st_sb_theme_center_color_picker');
        const onCenterColor = (ev) => {
            const val = normalizeHexColor(ev?.target?.value ?? centerPicker?.value);
            if (val) setConfig({ customAccent: val });
        };
        centerPicker?.addEventListener?.('input', onCenterColor);
        centerPicker?.addEventListener?.('change', onCenterColor);

        mountEl.querySelector?.('#st_sb_dock_color_mode_sync')?.addEventListener?.('click', () => {
            setConfig({ dockColorMode: 'sync' });
        });
        mountEl.querySelector?.('#st_sb_dock_color_mode_custom')?.addEventListener?.('click', () => {
            setConfig({ dockColorMode: 'custom' });
        });
        bindClick('[data-st-dock-swatch]', (btn) => {
            const hex = btn.getAttribute('data-st-dock-swatch');
            if (hex) setConfig({ dockColorMode: 'custom', dockBorderColor: hex });
        });
        const dockPicker = mountEl.querySelector?.('#st_sb_dock_color_picker');
        const onDockColor = (ev) => {
            const val = normalizeHexColor(ev?.target?.value ?? dockPicker?.value);
            if (val) setConfig({ dockColorMode: 'custom', dockBorderColor: val });
        };
        dockPicker?.addEventListener?.('input', onDockColor);
        dockPicker?.addEventListener?.('change', onDockColor);

        bindClick('[data-st-dock-border-style]', (btn) => {
            const st = btn.getAttribute('data-st-dock-border-style');
            if (st) setConfig({ dockBorderStyle: /** @type {UiThemeConfig['dockBorderStyle']} */ (st) });
        });
        bindClick('[data-st-dock-border-width]', (btn) => {
            const w = Number(btn.getAttribute('data-st-dock-border-width'));
            if (DOCK_BORDER_WIDTH_SET.has(/** @type {any} */ (w))) {
                setConfig({ dockBorderWidth: /** @type {UiThemeConfig['dockBorderWidth']} */ (w) });
            }
        });
        mountEl.querySelector?.('#st_sb_theme_reset_btn')?.addEventListener?.('click', () => {
            reset();
        });

        syncStudioUi();
    }

    function destroy() {
        destroyed = true;
        mountedRoot = null;
    }

    return {
        getConfig: () => ({ ...config }),
        setConfig,
        reset,
        applyToDocument,
        applyToDockRoot,
        mountStudio,
        destroy,
    };
}

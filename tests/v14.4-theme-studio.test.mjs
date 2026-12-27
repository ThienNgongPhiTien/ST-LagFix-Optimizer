// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { ST_SPEEDBOOST_FILES } from '../modules/st-workspace.mjs';

const REPO_ROOT = path.resolve(new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:\/)/, '$1'));
const THEME_MODULE_PATH = path.join(REPO_ROOT, 'extensions/ST-SpeedBoost/theme-studio.js');

function createMockStyle() {
    /** @type {Map<string, string>} */
    const map = new Map();
    return {
        setProperty(prop, val) {
            map.set(String(prop), String(val));
        },
        getPropertyValue(prop) {
            return map.get(String(prop)) || '';
        },
        _map: map,
    };
}

function createMockNode(id = '') {
    /** @type {Map<string, string>} */
    const attrs = new Map();
    if (id) attrs.set('id', id);
    const classes = new Set();
    /** @type {Map<string, Set<Function>>} */
    const listeners = new Map();
    return {
        id,
        style: createMockStyle(),
        value: '',
        textContent: '',
        innerHTML: '',
        classList: {
            add(c) { classes.add(c); },
            remove(c) { classes.delete(c); },
            toggle(c, force) {
                if (force === undefined) {
                    if (classes.has(c)) { classes.delete(c); return false; }
                    classes.add(c); return true;
                }
                if (force) classes.add(c);
                else classes.delete(c);
                return Boolean(force);
            },
            contains(c) { return classes.has(c); },
        },
        setAttribute(k, v) { attrs.set(String(k), String(v)); },
        getAttribute(k) { return attrs.has(String(k)) ? attrs.get(String(k)) : null; },
        addEventListener(t, fn) {
            if (!listeners.has(t)) listeners.set(t, new Set());
            listeners.get(t).add(fn);
        },
        dispatchEvent(ev) {
            for (const fn of listeners.get(ev.type) || []) fn(ev);
        },
    };
}

test('V14.4.2-Theme-1: ST_SPEEDBOOST_FILES registers theme-studio.js and static hygiene holds', async () => {
    assert.equal(ST_SPEEDBOOST_FILES.includes('theme-studio.js'), true);
    const src = fs.readFileSync(THEME_MODULE_PATH, 'utf8');
    assert.match(src, /^\/\/ @ts-check/m);
    assert.match(src, /PolyForm Strict License 1\.0\.0/);
    assert.equal(/from\s+['"][^'"]*modules\//.test(src), false, 'Standalone module must not import from modules/');
    assert.equal(/\beval\s*\(|new\s+Function\s*\(/.test(src), false);
    assert.equal(/__ST_[A-Z0-9_]+__/.test(src), false, 'Must not introduce new __ST_*__ globals');
    assert.equal(/documentElement\.style/.test(src), false, 'Must never write inline styles to <html>');
    assert.equal(/\/api\/settings\/save/.test(src), false, 'Must never call /api/settings/save');

    const indexLines = fs.readFileSync(path.join(REPO_ROOT, 'extensions/ST-SpeedBoost/index.js'), 'utf8').split(/\r?\n/).length;
    const patcherLines = fs.readFileSync(path.join(REPO_ROOT, 'modules/patcher.mjs'), 'utf8').split(/\r?\n/).length;
    assert.ok(indexLines < 650, `index.js must stay < 650 lines (got ${indexLines})`);
    assert.ok(patcherLines < 600, `patcher.mjs must stay < 600 lines (got ${patcherLines})`);
});

test('V14.4.2-Theme-2: color utilities, config sanitization, persistence & contrast badge text', async () => {
    const mod = await import('../extensions/ST-SpeedBoost/theme-studio.js');
    assert.equal(mod.UI_THEME_PRESETS.length, 8);
    assert.equal(mod.UI_STYLE_MODES.length, 4);
    assert.equal(mod.DOCK_BORDER_SWATCHES.length, 10);
    assert.equal(mod.DOCK_BORDER_STYLES.length, 4);
    assert.deepEqual([...mod.DOCK_BORDER_WIDTHS], [1, 1.5, 2, 2.5]);

    assert.equal(mod.normalizeHexColor('#ABC'), '#aabbcc');
    assert.equal(mod.normalizeHexColor(' #38BDF8 '), '#38bdf8');
    assert.equal(mod.normalizeHexColor('red; background:url(x)'), '');
    assert.equal(mod.hexToRgba('#38bdf8', 0.5), 'rgba(56, 189, 248, 0.5)');
    assert.equal(mod.computeContrastBadgeText('#facc15'), '#06101d');
    assert.equal(mod.computeContrastBadgeText('#1e3a8a'), '#f8fafc');

    const map = new Map();
    const storage = {
        getItem(k) { return map.has(k) ? map.get(k) : null; },
        setItem(k, v) { map.set(k, String(v)); },
    };

    // Corrupt / malicious config safely falls back to defaults
    storage.setItem(mod.UI_THEME_STORAGE_KEY, JSON.stringify({
        version: 1,
        themePreset: 'unknown-theme',
        uiStyle: 'broken',
        customAccent: 'javascript:alert(1)',
        dockColorMode: 'custom',
        dockBorderColor: 'not-a-color',
        dockBorderStyle: 'invalid',
        dockBorderWidth: 99,
    }));
    const cleaned = mod.readUiThemeConfig(storage);
    assert.equal(cleaned.themePreset, 'electric-volt');
    assert.equal(cleaned.uiStyle, 'cockpit');
    assert.equal(cleaned.customAccent, '');
    assert.equal(cleaned.dockColorMode, 'custom');
    assert.equal(cleaned.dockBorderColor, '#38bdf8');
    assert.equal(cleaned.dockBorderStyle, 'solid');
    assert.equal(cleaned.dockBorderWidth, 1.5);
});

test('V14.4.2-Theme-3: createUiThemeStudio applies presets, light scheme, UI style, custom dock border & resets without touching <html>', async () => {
    const { createUiThemeStudio, UI_THEME_STORAGE_KEY } = await import('../extensions/ST-SpeedBoost/theme-studio.js');

    const centerEl = createMockNode('st_sb_center_backdrop');
    const drawerEl = createMockNode('st_speedboost_drawer');
    const dockEl = createMockNode('st_sb_floating_dock');
    const previewEl = createMockNode('st_sb_theme_preview');
    const previewDockEl = createMockNode('st_sb_theme_preview_dock');
    const htmlEl = createMockNode('html');

    /** @type {Record<string, any>} */
    const byId = {
        st_sb_center_backdrop: centerEl,
        st_speedboost_drawer: drawerEl,
        st_sb_floating_dock: dockEl,
        st_sb_theme_preview: previewEl,
        st_sb_theme_preview_dock: previewDockEl,
    };
    const doc = {
        documentElement: htmlEl,
        getElementById(id) { return byId[id] || null; },
    };

    const store = new Map();
    const storage = {
        getItem(k) { return store.has(k) ? store.get(k) : null; },
        setItem(k, v) { store.set(k, String(v)); },
    };

    const studio = createUiThemeStudio({ doc, storage });
    studio.applyToDocument();
    assert.equal(centerEl.getAttribute('data-st-theme'), 'electric-volt');
    assert.equal(centerEl.getAttribute('data-st-scheme'), 'dark');
    assert.equal(dockEl.style.getPropertyValue('--st-dock-accent'), '#38bdf8');

    // Switch to light preset + soft style + custom pink dock border + neon glow + 2.5px width
    studio.setConfig({
        themePreset: 'frost-daylight',
        uiStyle: 'soft',
        dockColorMode: 'custom',
        dockBorderColor: '#f472b6',
        dockBorderStyle: 'glow',
        dockBorderWidth: 2.5,
    });

    assert.equal(centerEl.getAttribute('data-st-theme'), 'frost-daylight');
    assert.equal(centerEl.getAttribute('data-st-scheme'), 'light');
    assert.equal(centerEl.getAttribute('data-st-ui-style'), 'soft');
    assert.equal(centerEl.style.getPropertyValue('--st-cc-bg'), '#f1f5f9');
    assert.equal(centerEl.style.getPropertyValue('--st-cc-accent'), '#0284c7');

    assert.equal(dockEl.getAttribute('data-st-dock-style'), 'glow');
    assert.equal(dockEl.getAttribute('data-st-ui-style'), 'soft');
    assert.equal(dockEl.style.getPropertyValue('--st-dock-accent'), '#f472b6');
    assert.equal(dockEl.style.getPropertyValue('--st-dock-border-w'), '2.5px');
    assert.equal(previewDockEl.style.getPropertyValue('--st-dock-accent'), '#f472b6');
    assert.equal(htmlEl.style._map.size, 0, '<html> style must never be touched');

    // Reload from localStorage restores exact theme
    const studio2 = createUiThemeStudio({ doc, storage });
    const cfg2 = studio2.getConfig();
    assert.equal(cfg2.themePreset, 'frost-daylight');
    assert.equal(cfg2.dockBorderColor, '#f472b6');
    assert.equal(cfg2.dockBorderStyle, 'glow');
    assert.equal(cfg2.dockBorderWidth, 2.5);
    assert.ok(store.has(UI_THEME_STORAGE_KEY));

    // Reset restores defaults
    studio2.reset();
    assert.equal(centerEl.getAttribute('data-st-theme'), 'electric-volt');
    assert.equal(centerEl.getAttribute('data-st-ui-style'), 'cockpit');
    assert.equal(dockEl.getAttribute('data-st-dock-style'), 'solid');
    assert.equal(dockEl.style.getPropertyValue('--st-dock-border-w'), '1.5px');
    assert.equal(dockEl.style.getPropertyValue('--st-dock-accent'), '#38bdf8');
    studio.destroy();
    studio2.destroy();
});

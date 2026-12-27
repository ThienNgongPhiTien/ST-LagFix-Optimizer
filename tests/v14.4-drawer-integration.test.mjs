// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const REPO_ROOT = path.resolve(new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:\/)/, '$1'));
const V14_4_MARKER = '/* === ST-LagFix v14.4 Control Center & Floating Dock === */';

/**
 * @param {string} css
 * @returns {string}
 */
function extractV144Section(css) {
    const idx = css.indexOf(V14_4_MARKER);
    assert.ok(idx >= 0, `style.css must contain delimiter ${V14_4_MARKER}`);
    return css.slice(idx);
}

test('V14.4-4: style.css defines Dark Telemetry Cockpit tokens, Control Center, Floating Dock & mobile full-sheet rules', () => {
    const css = fs.readFileSync(path.join(REPO_ROOT, 'extensions/ST-SpeedBoost/style.css'), 'utf8');
    const section = extractV144Section(css);

    for (const tokenValue of [
        '#0b111c',
        '#121a29',
        '#182336',
        '#24344d',
        '#edf2f9',
        '#94a6bf',
        '#38bdf8',
        '#10b981',
        '#f59e0b',
        '#ef4444',
    ]) {
        assert.ok(section.includes(tokenValue), `v14.4 CSS section must define palette token ${tokenValue}`);
    }

    for (const selector of [
        '.st-cc-summary',
        '.st-cc-mobile-banner',
        '.st-cc-quick-list',
        '.st-cc-quick-row',
        '.st-cc-switch',
        '.st-cc-open-cta',
        '.st-cc-backdrop',
        '.st-cc-modal',
        '.st-cc-header',
        '.st-cc-body',
        '.st-cc-rail',
        '.st-cc-tablist',
        '.st-cc-tab',
        '.st-cc-panels',
        '.st-cc-panel',
        '.st-cc-card',
        '.st-cc-help-grid',
        '.st-cc-seg-group',
        '.st-cc-exclude-list',
        '.st-dock-trigger',
        '.st-dock-scrim',
        '.st-dock-panel',
        '.st-dock-pagination',
        '.st-dock-badge',
    ]) {
        assert.ok(section.includes(selector), `v14.4 CSS section must style ${selector}`);
    }

    assert.match(section, /body\.st-cc-open\s*\{[^}]*overflow:\s*hidden/);
    assert.match(section, /\.st-cc-modal\s+select[\s\S]*color-scheme:\s*dark/);
    assert.match(section, /@media\s*\(\s*max-width:\s*768px\s*\)/);
    assert.ok(section.includes('var(--st-vv-height, 100dvh)'), 'Mobile full-sheet must use var(--st-vv-height, 100dvh)');
    assert.ok(section.includes('env(safe-area-inset-bottom'), 'Mobile full-sheet must honor env(safe-area-inset-bottom)');
    assert.match(section, /min-height:\s*44px/);
    assert.match(section, /@media\s*\(\s*prefers-reduced-motion:\s*reduce\s*\)/);
    assert.ok(section.includes('html.st-ultra-lite'), 'v14.4 CSS must disable transitions under html.st-ultra-lite');
    assert.ok(section.includes('html.st-ios-ultra-lite'), 'v14.4 CSS must disable transitions under html.st-ios-ultra-lite');

    const mobileBlockMatch = section.match(/@media\s*\(\s*max-width:\s*768px\s*\)\s*\{([\s\S]*?)\n\}/);
    assert.ok(mobileBlockMatch, 'v14.4 CSS must define @media (max-width: 768px) block');
    const mobileBlock = mobileBlockMatch[1];
    assert.match(mobileBlock, /\.st-dock-panel-header\s*\{[^}]*height:\s*45px[^}]*padding:\s*0\s+4px\s+0\s+12px/s);
    assert.match(mobileBlock, /\.st-dock-pagination[\s\S]*?\.st-dock-pager\s*\{[^}]*height:\s*48px[^}]*padding:\s*0\s+10px/s);
    assert.ok(
        section.includes('.st-cc-backdrop *::after'),
        'reduced-motion / ultra-lite rules must also cover *::before and *::after pseudo-elements',
    );
});

test('V14.4-4: FM5 & D3e strict CSS prohibitions hold across v14.4 section and entire style.css', () => {
    const fullCss = fs.readFileSync(path.join(REPO_ROOT, 'extensions/ST-SpeedBoost/style.css'), 'utf8');
    const section = extractV144Section(fullCss);

    assert.equal(/backdrop-filter/i.test(section), false, 'v14.4 CSS section must have ZERO backdrop-filter');
    assert.equal(/transition\s*:\s*all\b/i.test(section), false, 'v14.4 CSS section must have ZERO transition: all');
    assert.equal(/html\s*\[style/i.test(section), false, 'v14.4 CSS section must have ZERO html[style*=...]');
    assert.equal(/:has\(/i.test(section), false, 'v14.4 CSS section must have ZERO :has(');
    assert.equal(/\.menu_button\b/.test(section), false, 'v14.4 CSS section must not use .menu_button chrome rules');

    assert.equal(/html[^\s,{]*\[style[*$^]?=/.test(fullCss), false, 'entire style.css must have ZERO html[style*=...]');
    for (const line of fullCss.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (trimmed.startsWith('/*') || trimmed.startsWith('*')) continue;
        if (trimmed.includes(':has(')) {
            assert.ok(
                trimmed.includes(':not(.st-v9-compat)'),
                `D3e invariant violated: :has( line missing :not(.st-v9-compat): ${trimmed}`,
            );
        }
    }
});

test('V14.4-4: exact z-index ladder and line-cap invariants hold', () => {
    const fullCss = fs.readFileSync(path.join(REPO_ROOT, 'extensions/ST-SpeedBoost/style.css'), 'utf8');
    const section = extractV144Section(fullCss);

    assert.match(section, /\.st-dock-trigger[^{]*\{[^}]*position:\s*fixed[^}]*z-index:\s*9990\b/s);
    assert.match(section, /\.st-dock-scrim[^{]*\{[^}]*position:\s*fixed[^}]*z-index:\s*9995\b/s);
    assert.match(section, /\.st-dock-panel[^{]*\{[^}]*position:\s*fixed[^}]*z-index:\s*9996\b/s);
    assert.match(section, /\.st-cc-backdrop[^{]*\{[^}]*position:\s*fixed[^}]*z-index:\s*10050\b/s);

    const indexLines = fs.readFileSync(path.join(REPO_ROOT, 'extensions/ST-SpeedBoost/index.js'), 'utf8').split(/\r?\n/).length;
    const patcherLines = fs.readFileSync(path.join(REPO_ROOT, 'modules/patcher.mjs'), 'utf8').split(/\r?\n/).length;
    assert.ok(indexLines < 650, `index.js must stay < 650 lines (got ${indexLines})`);
    assert.ok(patcherLines < 600, `patcher.mjs must stay < 600 lines (got ${patcherLines})`);
});

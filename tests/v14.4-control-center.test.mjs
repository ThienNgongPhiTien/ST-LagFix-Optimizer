// @ts-check
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { ST_SPEEDBOOST_FILES } from '../modules/st-workspace.mjs';

const REPO_ROOT = path.resolve(new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:\/)/, '$1'));
const CONTROL_CENTER_PATH = path.join(REPO_ROOT, 'extensions/ST-SpeedBoost/control-center.js');

const LICENSE_HEADER = '/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */';

function createMockElement(tagName, doc, opts = {}) {
    const tag = String(tagName || 'div').toUpperCase();
    /** @type {Map<string, string>} */
    const attrs = new Map();
    /** @type {Set<string>} */
    const classes = new Set(String(opts.className || '').split(/\s+/).filter(Boolean));
    /** @type {Map<string, Set<Function>>} */
    const listeners = new Map();
    /** @type {any[]} */
    const children = [];
    let idVal = opts.id ? String(opts.id) : '';
    if (idVal) attrs.set('id', idVal);
    let hiddenVal = Boolean(opts.hidden);
    if (hiddenVal) attrs.set('hidden', '');
    let textContentVal = '';
    let innerHtmlVal = '';

    const el = {
        nodeType: 1,
        tagName: tag,
        style: {},
        children,
        parentNode: null,
        parentElement: null,
        isConnected: true,
        disabled: false,
        get id() {
            return idVal;
        },
        set id(val) {
            idVal = String(val ?? '');
            if (idVal) attrs.set('id', idVal);
            else attrs.delete('id');
        },
        get hidden() {
            return hiddenVal;
        },
        set hidden(val) {
            hiddenVal = Boolean(val);
            if (hiddenVal) attrs.set('hidden', '');
            else attrs.delete('hidden');
        },
        get className() {
            return [...classes].join(' ');
        },
        set className(val) {
            classes.clear();
            for (const c of String(val ?? '').split(/\s+/).filter(Boolean)) classes.add(c);
        },
        classList: {
            add(...names) {
                for (const n of names) if (n) classes.add(n);
            },
            remove(...names) {
                for (const n of names) classes.delete(n);
            },
            contains(name) {
                return classes.has(name);
            },
            toggle(name, force) {
                if (force === true) {
                    classes.add(name);
                    return true;
                }
                if (force === false) {
                    classes.delete(name);
                    return false;
                }
                if (classes.has(name)) {
                    classes.delete(name);
                    return false;
                }
                classes.add(name);
                return true;
            },
        },
        get textContent() {
            if (children.length === 0) return textContentVal;
            return textContentVal + children.map((c) => c.textContent || '').join('');
        },
        set textContent(val) {
            children.length = 0;
            textContentVal = String(val ?? '');
        },
        get innerHTML() {
            return innerHtmlVal;
        },
        set innerHTML(val) {
            innerHtmlVal = String(val ?? '');
        },
        setAttribute(name, val) {
            const key = String(name);
            const s = String(val);
            attrs.set(key, s);
            if (key === 'id') idVal = s;
            if (key === 'hidden') hiddenVal = true;
            if (key === 'class') el.className = s;
        },
        getAttribute(name) {
            const key = String(name);
            if (key === 'class') return el.className || null;
            return attrs.has(key) ? attrs.get(key) : null;
        },
        hasAttribute(name) {
            return attrs.has(String(name));
        },
        removeAttribute(name) {
            const key = String(name);
            attrs.delete(key);
            if (key === 'hidden') hiddenVal = false;
            if (key === 'id') idVal = '';
        },
        appendChild(child) {
            if (!child) return child;
            if (child.parentNode && typeof child.parentNode.removeChild === 'function') {
                child.parentNode.removeChild(child);
            }
            child.parentNode = el;
            child.parentElement = el;
            children.push(child);
            return child;
        },
        removeChild(child) {
            const idx = children.indexOf(child);
            if (idx >= 0) {
                children.splice(idx, 1);
                child.parentNode = null;
                child.parentElement = null;
            }
            return child;
        },
        remove() {
            if (el.parentNode && typeof el.parentNode.removeChild === 'function') {
                el.parentNode.removeChild(el);
            }
        },
        addEventListener(type, fn) {
            if (!listeners.has(type)) listeners.set(type, new Set());
            listeners.get(type).add(fn);
        },
        removeEventListener(type, fn) {
            listeners.get(type)?.delete(fn);
        },
        dispatchEvent(ev) {
            const eventObj = ev && typeof ev === 'object' ? ev : { type: String(ev) };
            if (!eventObj.target) eventObj.target = el;
            eventObj.currentTarget = el;
            if (typeof eventObj.preventDefault !== 'function') {
                eventObj.defaultPrevented = false;
                eventObj.preventDefault = () => { eventObj.defaultPrevented = true; };
            }
            if (typeof eventObj.stopPropagation !== 'function') {
                eventObj.propagationStopped = false;
                eventObj.stopPropagation = () => { eventObj.propagationStopped = true; };
            }
            let cur = el;
            while (cur) {
                eventObj.currentTarget = cur;
                const set = cur._getListeners?.(eventObj.type);
                if (set) {
                    for (const fn of Array.from(set)) {
                        fn.call(cur, eventObj);
                    }
                }
                if (eventObj.propagationStopped) break;
                cur = cur.parentNode || null;
            }
            return !eventObj.defaultPrevented;
        },
        focus() {
            doc.activeElement = el;
            el.focusCalls++;
        },
        focusCalls: 0,
        _getListeners(type) {
            return listeners.get(type);
        },
        querySelector(sel) {
            return el.querySelectorAll(sel)[0] || null;
        },
        querySelectorAll(sel) {
            const out = [];
            const walk = (node) => {
                for (const c of node.children || []) {
                    if (matchesSimpleSelector(c, sel)) out.push(c);
                    walk(c);
                }
            };
            walk(el);
            return out;
        },
    };
    return el;
}

function matchesSimpleSelector(el, sel) {
    const parts = String(sel || '').trim().split(/\s*,\s*/);
    for (const part of parts) {
        if (part.startsWith('#') && el.id === part.slice(1)) return true;
        if (part.startsWith('.') && el.classList?.contains(part.slice(1))) return true;
        const attrMatch = part.match(/^\[([a-zA-Z0-9_-]+)="([^"]*)"\]$/);
        if (attrMatch && el.getAttribute?.(attrMatch[1]) === attrMatch[2]) return true;
        if (part.toUpperCase() === el.tagName) return true;
    }
    return false;
}

function createMockDocument() {
    /** @type {Map<string, Set<Function>>} */
    const docListeners = new Map();
    const doc = {
        activeElement: null,
        body: null,
        createElement(tag) {
            return createMockElement(tag, doc);
        },
        getElementById(id) {
            if (!doc.body) return null;
            if (doc.body.id === id) return doc.body;
            return doc.body.querySelector(`#${id}`);
        },
        querySelector(sel) {
            return doc.body?.querySelector(sel) || null;
        },
        querySelectorAll(sel) {
            return doc.body?.querySelectorAll(sel) || [];
        },
        addEventListener(type, fn) {
            if (!docListeners.has(type)) docListeners.set(type, new Set());
            docListeners.get(type).add(fn);
        },
        removeEventListener(type, fn) {
            docListeners.get(type)?.delete(fn);
        },
        dispatchEvent(ev) {
            const eventObj = ev && typeof ev === 'object' ? ev : { type: String(ev) };
            if (typeof eventObj.preventDefault !== 'function') {
                eventObj.defaultPrevented = false;
                eventObj.preventDefault = () => { eventObj.defaultPrevented = true; };
            }
            if (typeof eventObj.stopPropagation !== 'function') {
                eventObj.propagationStopped = false;
                eventObj.stopPropagation = () => { eventObj.propagationStopped = true; };
            }
            const docSet = docListeners.get(eventObj.type);
            if (docSet) {
                for (const fn of Array.from(docSet)) {
                    fn.call(doc, eventObj);
                }
            }
            return !eventObj.defaultPrevented;
        },
        _getListeners(type) {
            return docListeners.get(type);
        },
    };
    doc.body = createMockElement('body', doc);
    return doc;
}

function makeSampleTabs() {
    const ids = ['overview', 'dock', 'mobile', 'render', 'ram', 'advanced'];
    const labels = ['Tổng Quan', 'Bộ Gom Nút Nổi', 'Di Động & LAN', 'Mượt & Hiển Thị', 'RAM & Cache', 'Nâng Cao & Log'];
    return ids.map((id, i) => ({
        id,
        label: labels[i],
        shortLabel: labels[i],
        iconSvg: `<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8"/></svg>`,
        html: `<div id="st_sb_sample_${id}"><button type="button" id="st_sb_inner_${id}">Action ${id}</button></div>`,
    }));
}

test('T1: ST_SPEEDBOOST_FILES includes control-center.js and static invariants pass', () => {
    assert.equal(ST_SPEEDBOOST_FILES.includes('control-center.js'), true);
    assert.equal(fs.existsSync(CONTROL_CENTER_PATH), true, 'control-center.js must exist');

    const src = fs.readFileSync(CONTROL_CENTER_PATH, 'utf8');
    assert.ok(src.includes('// @ts-check'), 'Must enable // @ts-check');
    assert.ok(src.includes(LICENSE_HEADER), 'Must include PolyForm Strict License 1.0.0 header');
    assert.equal(/from\s+['"][^'"]*modules\//.test(src), false, 'Must NEVER import modules/*');
    assert.equal(/\beval\s*\(|new\s+Function\b/.test(src), false, 'Must NOT use eval/new Function');
    assert.equal(/__ST_[A-Z0-9_]+__/.test(src), false, 'Must NOT introduce __ST_*__ globals');
    assert.equal(/backdrop-filter/i.test(src), false, 'Must NOT use backdrop-filter');
    assert.equal(/documentElement\.style|html\[style/i.test(src), false, 'Must NOT write documentElement.style');
    assert.equal(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(src), false, 'Must have ZERO emoji in chrome');
});

test('T2: createControlCenterShell mounts modal, 6 tabs, 6 pre-mounted panels & avoids duplicates', async () => {
    const mod = await import('../extensions/ST-SpeedBoost/control-center.js');
    assert.deepEqual(mod.CONTROL_CENTER_TAB_IDS, ['overview', 'dock', 'mobile', 'render', 'ram', 'advanced']);

    const doc = createMockDocument();
    const tabs = makeSampleTabs();
    const cc = mod.createControlCenterShell({ doc, version: '14.4.0', tabs });

    const backdrop = doc.getElementById('st_sb_center_backdrop');
    assert.ok(backdrop, '#st_sb_center_backdrop must be mounted on doc.body');
    assert.equal(backdrop.parentNode, doc.body);
    assert.equal(backdrop.classList.contains('st-cc-backdrop'), true);
    assert.equal(backdrop.getAttribute('role'), 'presentation');
    assert.equal(backdrop.hidden, true);
    assert.equal(backdrop.getAttribute('data-open'), '0');

    const modal = backdrop.querySelector('.st-cc-modal');
    assert.ok(modal, '.st-cc-modal must exist');
    assert.equal(modal.getAttribute('role'), 'dialog');
    assert.equal(modal.getAttribute('aria-modal'), 'true');
    assert.equal(modal.getAttribute('aria-labelledby'), 'st_sb_cc_title');

    assert.equal(doc.getElementById('st_sb_cc_title')?.textContent, 'Trung Tâm ST-LagFix');
    assert.equal(doc.getElementById('st_sb_cc_version')?.textContent, 'v14.4.0');
    assert.equal(doc.getElementById('st_sb_cc_health_badge')?.textContent, 'Chưa đo');
    assert.ok(doc.getElementById('st_sb_cc_quick_diag'), 'Quick diag button must exist');
    const closeBtn = doc.getElementById('st_sb_cc_close');
    assert.ok(closeBtn, 'Close button must exist');
    assert.ok(closeBtn.innerHTML.includes('<svg'), 'Close button must use inline SVG icon');

    const tablist = backdrop.querySelector('[role="tablist"]');
    assert.ok(tablist, 'role="tablist" must exist');
    assert.ok(backdrop.querySelector('.st-cc-rail-footer')?.textContent.includes('100% cục bộ • Không sửa prompt'));

    const tabBtns = backdrop.querySelectorAll('[role="tab"]');
    const panels = backdrop.querySelectorAll('[role="tabpanel"]');
    assert.equal(tabBtns.length, 6);
    assert.equal(panels.length, 6);

    for (let i = 0; i < tabs.length; i++) {
        const id = tabs[i].id;
        const tabBtn = doc.getElementById(`st_sb_cc_tab_${id}`);
        const panel = doc.getElementById(`st_sb_cc_panel_${id}`);
        assert.ok(tabBtn, `Missing tab #st_sb_cc_tab_${id}`);
        assert.ok(panel, `Missing panel #st_sb_cc_panel_${id}`);
        assert.equal(tabBtn.getAttribute('data-tab-id'), id);
        assert.equal(tabBtn.getAttribute('aria-controls'), `st_sb_cc_panel_${id}`);
        assert.equal(panel.getAttribute('aria-labelledby'), `st_sb_cc_tab_${id}`);
        assert.ok(panel.innerHTML.includes(`st_sb_inner_${id}`), 'Panel HTML must be pre-mounted immediately');
    }

    // Re-mounting onto same doc must replace cleanly without duplicating backdrop
    const cc2 = mod.createControlCenterShell({ doc, version: 'v14.4.0', tabs });
    assert.equal(doc.querySelectorAll('#st_sb_center_backdrop').length, 1);
    assert.equal(doc.getElementById('st_sb_cc_version')?.textContent, 'v14.4.0');
    cc.destroy();
    cc2.destroy();
});

test('T3: open(), setActiveTab(), onTabActivate firstActivation tracking, onOpenChange & close() focus restore', async () => {
    const mod = await import('../extensions/ST-SpeedBoost/control-center.js');
    const doc = createMockDocument();
    const triggerBtn = doc.createElement('button');
    triggerBtn.id = 'st_sb_open_center_btn';
    doc.body.appendChild(triggerBtn);

    /** @type {Array<{ tabId: string, firstActivation: boolean }>} */
    const activations = [];
    /** @type {boolean[]} */
    const openStates = [];

    const cc = mod.createControlCenterShell({
        doc,
        version: '14.4.0',
        tabs: makeSampleTabs(),
        onTabActivate(tabId, meta) {
            activations.push({ tabId, firstActivation: meta.firstActivation });
        },
        onOpenChange(isOpen) {
            openStates.push(isOpen);
        },
    });

    assert.equal(cc.isOpen(), false);
    assert.equal(cc.getActiveTab(), 'overview');

    cc.open('ram', triggerBtn);
    assert.equal(cc.isOpen(), true);
    assert.equal(cc.getActiveTab(), 'ram');
    assert.deepEqual(openStates, [true]);
    assert.deepEqual(activations, [{ tabId: 'ram', firstActivation: true }]);

    const backdrop = cc.getRoot();
    assert.equal(backdrop.hidden, false);
    assert.equal(backdrop.getAttribute('data-open'), '1');
    assert.equal(doc.body.classList.contains('st-cc-open'), true);
    assert.equal(doc.getElementById('st_sb_cc_tab_ram')?.getAttribute('aria-selected'), 'true');
    assert.equal(doc.getElementById('st_sb_cc_tab_ram')?.getAttribute('tabindex'), '0');
    assert.equal(doc.getElementById('st_sb_cc_panel_ram')?.hidden, false);
    assert.equal(doc.getElementById('st_sb_cc_tab_overview')?.getAttribute('aria-selected'), 'false');
    assert.equal(doc.getElementById('st_sb_cc_tab_overview')?.getAttribute('tabindex'), '-1');
    assert.equal(doc.getElementById('st_sb_cc_panel_overview')?.hidden, true);
    assert.equal(doc.activeElement, doc.getElementById('st_sb_cc_tab_ram'));

    cc.setActiveTab('mobile');
    assert.deepEqual(activations, [
        { tabId: 'ram', firstActivation: true },
        { tabId: 'mobile', firstActivation: true },
    ]);

    cc.setActiveTab('ram');
    assert.deepEqual(activations, [
        { tabId: 'ram', firstActivation: true },
        { tabId: 'mobile', firstActivation: true },
        { tabId: 'ram', firstActivation: false },
    ]);

    cc.close();
    assert.equal(cc.isOpen(), false);
    assert.equal(backdrop.hidden, true);
    assert.equal(backdrop.getAttribute('data-open'), '0');
    assert.equal(doc.body.classList.contains('st-cc-open'), false);
    assert.deepEqual(openStates, [true, false]);
    assert.equal(triggerBtn.focusCalls, 1);
    assert.equal(doc.activeElement, triggerBtn);

    cc.open('ram', triggerBtn);
    assert.equal(activations.at(-1)?.firstActivation, false, 'Re-opening visited tab must report firstActivation: false');

    // Invalid tab id returns false without disturbing current tab
    assert.equal(cc.setActiveTab('nonexistent'), false);
    assert.equal(cc.getActiveTab(), 'ram');

    cc.destroy();
    assert.equal(cc.getRoot(), null);
    assert.equal(doc.getElementById('st_sb_center_backdrop'), null);
});

test('T4: keyboard navigation (arrows, Home/End, Escape, Tab focus trap), backdrop click & quick diag', async () => {
    const mod = await import('../extensions/ST-SpeedBoost/control-center.js');
    const doc = createMockDocument();
    const triggerBtn = doc.createElement('button');
    doc.body.appendChild(triggerBtn);

    let quickDiagClicks = 0;
    const cc = mod.createControlCenterShell({
        doc,
        version: '14.4.0',
        tabs: makeSampleTabs(),
        onQuickDiagClick() {
            quickDiagClicks++;
        },
    });

    cc.open('overview', triggerBtn);
    const tablist = doc.querySelector('[role="tablist"]');

    // ArrowLeft wraps overview -> advanced
    doc.getElementById('st_sb_cc_tab_overview').focus();
    tablist.dispatchEvent({ type: 'keydown', key: 'ArrowLeft', target: doc.getElementById('st_sb_cc_tab_overview') });
    assert.equal(cc.getActiveTab(), 'advanced');
    assert.equal(doc.activeElement, doc.getElementById('st_sb_cc_tab_advanced'));

    // ArrowRight wraps advanced -> overview
    tablist.dispatchEvent({ type: 'keydown', key: 'ArrowRight', target: doc.getElementById('st_sb_cc_tab_advanced') });
    assert.equal(cc.getActiveTab(), 'overview');
    assert.equal(doc.activeElement, doc.getElementById('st_sb_cc_tab_overview'));

    // End -> advanced, Home -> overview
    tablist.dispatchEvent({ type: 'keydown', key: 'End', target: doc.getElementById('st_sb_cc_tab_overview') });
    assert.equal(cc.getActiveTab(), 'advanced');
    assert.equal(doc.activeElement, doc.getElementById('st_sb_cc_tab_advanced'));

    tablist.dispatchEvent({ type: 'keydown', key: 'Home', target: doc.getElementById('st_sb_cc_tab_advanced') });
    assert.equal(cc.getActiveTab(), 'overview');
    assert.equal(doc.activeElement, doc.getElementById('st_sb_cc_tab_overview'));

    // Tab / Shift+Tab focus trap inside .st-cc-modal
    // First visible focusable is #st_sb_cc_quick_diag, last is active tab #st_sb_cc_tab_overview
    const quickDiagBtn = doc.getElementById('st_sb_cc_quick_diag');
    const activeTabBtn = doc.getElementById('st_sb_cc_tab_overview');

    activeTabBtn.focus();
    doc.dispatchEvent({ type: 'keydown', key: 'Tab', shiftKey: false });
    assert.equal(doc.activeElement, quickDiagBtn, 'Tab on last focusable wraps to first');

    quickDiagBtn.focus();
    doc.dispatchEvent({ type: 'keydown', key: 'Tab', shiftKey: true });
    assert.equal(doc.activeElement, activeTabBtn, 'Shift+Tab on first focusable wraps to last');

    // Quick diag button switches to overview and fires onQuickDiagClick
    cc.setActiveTab('ram');
    quickDiagBtn.dispatchEvent({ type: 'click', target: quickDiagBtn });
    assert.equal(cc.getActiveTab(), 'overview');
    assert.equal(quickDiagClicks, 1);

    // Escape closes modal & restores trigger focus
    let stopped = false;
    doc.dispatchEvent({
        type: 'keydown',
        key: 'Escape',
        stopPropagation() { stopped = true; },
    });
    assert.equal(cc.isOpen(), false);
    assert.equal(stopped, true);
    assert.equal(doc.activeElement, triggerBtn);

    // Clicking inside modal does NOT close; clicking backdrop directly DOES close
    cc.open('dock', triggerBtn);
    const modal = doc.querySelector('.st-cc-modal');
    modal.dispatchEvent({ type: 'click', target: modal });
    assert.equal(cc.isOpen(), true);

    const backdrop = cc.getRoot();
    backdrop.dispatchEvent({ type: 'click', target: backdrop });
    assert.equal(cc.isOpen(), false);

    cc.destroy();
});

test('T5: updateHealthBadge and updateTabBadge state & formatting', async () => {
    const mod = await import('../extensions/ST-SpeedBoost/control-center.js');
    const doc = createMockDocument();
    const cc = mod.createControlCenterShell({ doc, tabs: makeSampleTabs() });

    const badge = doc.getElementById('st_sb_cc_health_badge');
    cc.updateHealthBadge({ score: 92, stale: false });
    assert.equal(badge.textContent, '92/100');
    assert.equal(badge.classList.contains('is-ok'), true);

    cc.updateHealthBadge({ score: 68, stale: false });
    assert.equal(badge.textContent, '68/100');
    assert.equal(badge.classList.contains('is-warn'), true);
    assert.equal(badge.classList.contains('is-ok'), false);

    cc.updateHealthBadge({ score: 40, stale: false });
    assert.equal(badge.textContent, '40/100');
    assert.equal(badge.classList.contains('is-danger'), true);

    cc.updateHealthBadge({ score: 85, stale: true });
    assert.equal(badge.textContent, '85/100 (cũ)');
    assert.equal(badge.classList.contains('is-ok'), true);

    cc.updateHealthBadge(null);
    assert.equal(badge.textContent, 'Chưa đo');
    assert.equal(badge.classList.contains('is-idle'), true);

    const dockTabBtn = doc.getElementById('st_sb_cc_tab_dock');
    const tabBadge = dockTabBtn.querySelector('.st-cc-tab-badge');
    assert.equal(tabBadge.hidden, true);

    cc.updateTabBadge('dock', '5');
    assert.equal(tabBadge.textContent, '5');
    assert.equal(tabBadge.hidden, false);

    cc.updateTabBadge('dock', '');
    assert.equal(tabBadge.textContent, '');
    assert.equal(tabBadge.hidden, true);

    cc.destroy();
});

test('T6 (FM3): minimal mock DOM without body/setAttribute/classList/addEventListener never throws', async () => {
    const mod = await import('../extensions/ST-SpeedBoost/control-center.js');
    const fakeDrawerDoc = {
        body: undefined,
        createElement() {
            return {
                id: '',
                className: '',
                innerHTML: '',
                style: {},
                appendChild() {},
                querySelector() { return null; },
            };
        },
        getElementById() { return null; },
    };

    const cc = mod.createControlCenterShell({
        doc: fakeDrawerDoc,
        win: {},
        version: '14.4.0',
        tabs: makeSampleTabs(),
    });
    assert.equal(cc.getRoot(), null);
    assert.equal(cc.isOpen(), false);
    cc.open('dock');
    assert.equal(cc.isOpen(), true);
    assert.equal(cc.getActiveTab(), 'dock');
    assert.equal(cc.setActiveTab('ram'), true);
    cc.updateHealthBadge({ score: 90, stale: false });
    cc.updateTabBadge('dock', '3');
    cc.close();
    assert.equal(cc.isOpen(), false);
    cc.destroy();
});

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

test('T7 (FM4): measureLivePerformance yields 1 rAF/macrotask tick before calling PerformanceObserver.observe', async () => {
    const { measureLivePerformance } = await import('../extensions/ST-SpeedBoost/browser-doctor.js');

    /** @type {string[]} */
    const callOrder = [];
    let fakeNow = 1000;
    let nextRafId = 1;

    class OrderCheckingPO {
        static supportedEntryTypes = ['long-animation-frame', 'longtask'];
        /** @param {(list: any) => void} cb */
        constructor(cb) {
            this._cb = cb;
        }
        observe() {
            callOrder.push('observeCalled');
        }
        disconnect() {}
    }

    const win = {
        PerformanceObserver: OrderCheckingPO,
        performance: { now: () => fakeNow },
        requestAnimationFrame(cb) {
            const id = nextRafId++;
            if (callOrder.length === 0) callOrder.push('rafScheduled');
            setTimeout(() => {
                if (callOrder.length === 1 && callOrder[0] === 'rafScheduled') {
                    callOrder.push('rafFired');
                }
                fakeNow += 16.6;
                cb(fakeNow);
            }, 1);
            return id;
        },
        cancelAnimationFrame() {},
        setTimeout,
        clearTimeout,
    };

    const doc = {
        getElementById: () => null,
        querySelector: () => null,
    };

    await measureLivePerformance({
        win,
        doc,
        idleDurationMs: 25,
        scrollDurationMs: 25,
    });

    assert.deepEqual(callOrder, ['rafScheduled', 'rafFired', 'observeCalled']);

    // Macrotask fallback when rAF is absent
    /** @type {string[]} */
    const macroOrder = [];
    class MacroCheckingPO {
        static supportedEntryTypes = ['long-animation-frame'];
        observe() {
            macroOrder.push('observeCalled');
        }
        disconnect() {}
    }
    const macroWin = {
        PerformanceObserver: MacroCheckingPO,
        performance: { now: () => fakeNow },
        setTimeout(fn, ms) {
            macroOrder.push('timeoutScheduled');
            return setTimeout(() => {
                macroOrder.push('timeoutFired');
                fn();
            }, ms);
        },
        clearTimeout,
    };
    await measureLivePerformance({
        win: macroWin,
        doc,
        idleDurationMs: 25,
        scrollDurationMs: 25,
    });
    assert.deepEqual(macroOrder.slice(0, 3), ['timeoutScheduled', 'timeoutFired', 'observeCalled']);
});

test('T8 (FM4): filters self-trigger LoAF scripts (#st_sb_full_diag_btn / #st_sb_cc_quick_diag) while preserving real third-party culprits', async () => {
    const {
        measureLivePerformance,
        evaluateBrowserDoctorReport,
    } = await import('../extensions/ST-SpeedBoost/browser-doctor.js');

    const runWithLoafEntries = async (entries) => {
        let fakeNow = 2000;
        let nextRafId = 1;
        class FakeLoafPO {
            static supportedEntryTypes = ['long-animation-frame', 'longtask'];
            /** @param {(list: any) => void} cb */
            constructor(cb) {
                this._cb = cb;
                this._disconnected = false;
            }
            observe() {
                queueMicrotask(() => {
                    if (!this._disconnected) {
                        this._cb({ getEntries: () => entries });
                    }
                });
            }
            disconnect() {
                this._disconnected = true;
            }
        }
        const win = {
            PerformanceObserver: FakeLoafPO,
            performance: { now: () => fakeNow },
            requestAnimationFrame(cb) {
                const id = nextRafId++;
                setTimeout(() => {
                    fakeNow += 16.6;
                    cb(fakeNow);
                }, 1);
                return id;
            },
            cancelAnimationFrame() {},
            setTimeout,
            clearTimeout,
        };
        const doc = {
            getElementById: () => null,
            querySelector: () => null,
        };
        return measureLivePerformance({
            win,
            doc,
            idleDurationMs: 35,
            scrollDurationMs: 35,
        });
    };

    // 1. Self-trigger from #st_sb_full_diag_btn and #st_sb_cc_quick_diag must be filtered out
    const selfPerf = await runWithLoafEntries([
        {
            startTime: 2010,
            duration: 145,
            blockingDuration: 95,
            renderStart: 2140,
            scripts: [
                {
                    duration: 110,
                    invoker: 'BUTTON#st_sb_full_diag_btn.onclick',
                    sourceURL: 'http://127.0.0.1:8000/scripts/extensions/third-party/ST-SpeedBoost/drawer-ui.js',
                },
            ],
        },
        {
            startTime: 2200,
            duration: 92,
            blockingDuration: 42,
            renderStart: 2280,
            scripts: [
                {
                    duration: 70,
                    invoker: 'BUTTON#st_sb_cc_quick_diag.onclick',
                    sourceURL: 'http://127.0.0.1:8000/scripts/extensions/third-party/ST-SpeedBoost/control-center.js',
                },
                {
                    duration: 12,
                    invoker: 'FrameRequestCallback',
                    sourceURL: 'http://127.0.0.1:8000/scripts/extensions/third-party/ST-SpeedBoost/browser-doctor.js',
                },
            ],
        },
    ]);
    assert.equal(selfPerf.loafEntries.length, 0);
    const selfReport = evaluateBrowserDoctorReport({ perf: selfPerf });
    assert.equal(selfReport.findings.some((f) => f.code === 'LOAF_SCRIPT_CULPRIT'), false);

    // 2. Real third-party script must still be captured & attributed
    const thirdPartyPerf = await runWithLoafEntries([
        {
            startTime: 2300,
            duration: 118,
            blockingDuration: 68,
            renderStart: 2400,
            scripts: [
                {
                    duration: 96,
                    invoker: 'FrameRequestCallback',
                    sourceURL: 'http://127.0.0.1:8000/scripts/extensions/third-party/HeavyExt/index.js',
                },
            ],
        },
    ]);
    assert.equal(thirdPartyPerf.loafEntries.length, 1);
    assert.equal(thirdPartyPerf.loafEntries[0].source, '/scripts/extensions/third-party/HeavyExt/index.js');
    assert.equal(thirdPartyPerf.loafEntries[0].invoker, 'FrameRequestCallback');
    const tpReport = evaluateBrowserDoctorReport({ perf: thirdPartyPerf });
    const culprit = tpReport.findings.find((f) => f.code === 'LOAF_SCRIPT_CULPRIT');
    assert.ok(culprit, 'Real third-party LoAF must produce LOAF_SCRIPT_CULPRIT finding');
    assert.ok(culprit.title.includes('HeavyExt'));

    // 3. Mixed entry: self-trigger top script + non-self script >= 50ms attributes to the real third-party script
    const mixedPerf = await runWithLoafEntries([
        {
            startTime: 2500,
            duration: 150,
            blockingDuration: 100,
            renderStart: 2630,
            scripts: [
                {
                    duration: 80,
                    invoker: 'BUTTON#st_sb_full_diag_btn.onclick',
                    sourceURL: 'http://127.0.0.1:8000/scripts/extensions/third-party/ST-SpeedBoost/drawer-ui.js',
                },
                {
                    duration: 58,
                    invoker: 'FrameRequestCallback',
                    sourceURL: 'http://127.0.0.1:8000/scripts/extensions/third-party/HeavyExt/index.js',
                },
            ],
        },
    ]);
    assert.equal(mixedPerf.loafEntries.length, 1);
    assert.equal(mixedPerf.loafEntries[0].source, '/scripts/extensions/third-party/HeavyExt/index.js');
});

test('T9: 24h health score cache (writeCachedDiagScore, readCachedDiagScore, and runFullBrowserDiagnosis persistence)', async () => {
    const {
        LAST_DIAG_SCORE_STORAGE_KEY,
        LAST_DIAG_SCORE_TTL_MS,
        readCachedDiagScore,
        writeCachedDiagScore,
        runFullBrowserDiagnosis,
    } = await import('../extensions/ST-SpeedBoost/browser-doctor.js');

    assert.equal(LAST_DIAG_SCORE_STORAGE_KEY, 'st_sb_last_diag_score_v1');
    assert.equal(LAST_DIAG_SCORE_TTL_MS, 24 * 60 * 60 * 1000);

    const store = new Map();
    const mockStorage = {
        getItem: (k) => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => { store.set(k, String(v)); },
    };

    assert.equal(readCachedDiagScore(mockStorage, 1_700_000_000_000), null);

    const t0 = 1_700_000_000_000;
    const written = writeCachedDiagScore({ score: 87.6 }, mockStorage, t0);
    assert.deepEqual(written, { score: 88, grade: 'ok', ts: t0 });

    // Fresh (< 24h)
    const fresh = readCachedDiagScore(mockStorage, t0 + (23 * 60 * 60 * 1000));
    assert.deepEqual(fresh, { score: 88, grade: 'ok', ts: t0, stale: false });

    // Aged (>= 24h)
    const agedExact = readCachedDiagScore(mockStorage, t0 + LAST_DIAG_SCORE_TTL_MS);
    assert.deepEqual(agedExact, { score: 88, grade: 'ok', ts: t0, stale: true });

    // Clock skew (ts > now + 60s)
    const skewed = readCachedDiagScore(mockStorage, t0 - 120_000);
    assert.deepEqual(skewed, { score: 88, grade: 'ok', ts: t0, stale: true });

    // Corrupted / invalid payloads return null
    for (const bad of ['{not json', JSON.stringify({ score: Number.NaN, ts: t0 }), JSON.stringify({ score: -5, ts: t0 }), JSON.stringify({ score: 150, ts: t0 }), JSON.stringify({ score: 80, ts: 0 }), JSON.stringify({ score: '80', ts: t0 })]) {
        store.set(LAST_DIAG_SCORE_STORAGE_KEY, bad);
        assert.equal(readCachedDiagScore(mockStorage, t0 + 1000), null);
    }

    assert.equal(writeCachedDiagScore({ score: Number.NaN }, mockStorage, t0), null);
    assert.equal(writeCachedDiagScore({ score: -1 }, mockStorage, t0), null);
    assert.equal(writeCachedDiagScore({ score: 101 }, mockStorage, t0), null);
    assert.equal(writeCachedDiagScore(null, mockStorage, t0), null);

    // Throwing storage never throws
    const throwingStorage = {
        getItem() { throw new Error('blocked'); },
        setItem() { throw new Error('quota'); },
    };
    assert.equal(readCachedDiagScore(throwingStorage, t0), null);
    assert.equal(writeCachedDiagScore({ score: 75 }, throwingStorage, t0), null);

    // runFullBrowserDiagnosis automatically persists cache into win.localStorage
    const diagStore = new Map();
    let diagNow = 3000;
    const diagWin = {
        localStorage: {
            getItem: (k) => (diagStore.has(k) ? diagStore.get(k) : null),
            setItem: (k, v) => { diagStore.set(k, String(v)); },
        },
        performance: { now: () => diagNow },
        navigator: { userAgent: 'Chrome/135.0.0.0' },
        requestAnimationFrame(cb) {
            return setTimeout(() => {
                diagNow += 16.6;
                cb(diagNow);
            }, 1);
        },
        cancelAnimationFrame(id) { clearTimeout(id); },
        setTimeout,
        clearTimeout,
    };
    const diagDoc = {
        hidden: false,
        createElement: () => ({ getContext: () => null }),
        getElementById: () => null,
        querySelector: () => null,
        querySelectorAll: () => [],
        getElementsByTagName: () => [],
    };
    const diagReport = await runFullBrowserDiagnosis({
        win: diagWin,
        doc: diagDoc,
        idleDurationMs: 25,
        scrollDurationMs: 25,
        fetchFn: async () => ({ ok: false, status: 404 }),
    });
    const persisted = readCachedDiagScore(diagWin.localStorage);
    assert.ok(persisted, 'runFullBrowserDiagnosis must write cached diag score to win.localStorage');
    assert.equal(persisted.score, diagReport.score);
    assert.equal(persisted.grade, diagReport.grade);
    assert.equal(persisted.stale, false);
});

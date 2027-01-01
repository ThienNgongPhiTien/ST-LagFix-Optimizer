// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createWiVirtualController, mountWiVirtualWindow } from '../templates/st-v12-wi-virtualizer.js';
import { patchWorldInfoClient } from '../modules/patches/worldinfo-client-patch.mjs';
import { isCoreHookApplied } from '../modules/core-patch-specs.mjs';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function makeMiniDom() {
    /** @type {any[]} */
    const listeners = [];

    class MiniClassList {
        /** @param {MiniElement} el */
        constructor(el) {
            this._el = el;
            /** @type {Set<string>} */
            this._set = new Set();
        }
        /** @param {...string} names */
        add(...names) { for (const n of names) if (n) this._set.add(n); }
        /** @param {...string} names */
        remove(...names) { for (const n of names) this._set.delete(n); }
        /** @param {string} name @param {boolean} [force] */
        toggle(name, force) {
            const on = force === undefined ? !this._set.has(name) : Boolean(force);
            if (on) this._set.add(name);
            else this._set.delete(name);
            return on;
        }
        /** @param {string} name */
        contains(name) { return this._set.has(name); }
        toString() { return [...this._set].join(' '); }
    }

    class MiniElement {
        /** @param {string} tag */
        constructor(tag = 'div') {
            this.tagName = tag.toUpperCase();
            this.nodeType = 1;
            this.id = '';
            /** @type {MiniElement | null} */
            this.parentNode = null;
            /** @type {MiniElement[]} */
            this.children = [];
            /** @type {Map<string, string>} */
            this.attrs = new Map();
            /** @type {Record<string, string>} */
            this.dataset = {};
            /** @type {Record<string, any>} */
            this.style = {
                height: '',
                minHeight: '',
                contain: '',
                overflowAnchor: '',
                display: '',
                visibility: '',
                width: '',
                setProperty(k, v) { this[k] = v; },
            };
            this.classList = new MiniClassList(this);
            this.textContent = '';
            this.value = '';
            this.placeholder = '';
            this.readOnly = false;
            this.disabled = false;
            this.selectedIndex = 0;
            this.options = [];
            this.scrollTop = 0;
            this.clientHeight = 600;
            this.scrollHeight = 2000;
            /** @type {Map<string, Array<{ fn: Function, capture: boolean }>>} */
            this._events = new Map();
        }
        get className() { return this.classList.toString(); }
        set className(v) {
            this.classList._set.clear();
            for (const part of String(v || '').split(/\s+/)) {
                if (part) this.classList._set.add(part);
            }
        }
        get isConnected() {
            let cur = /** @type {MiniElement | null} */ (this);
            while (cur) {
                if (cur === root) return true;
                cur = cur.parentNode;
            }
            return false;
        }
        get childNodes() { return this.children; }
        get firstElementChild() { return this.children[0] || null; }
        get lastElementChild() { return this.children[this.children.length - 1] || null; }
        get previousElementSibling() {
            if (!this.parentNode) return null;
            const idx = this.parentNode.children.indexOf(this);
            return idx > 0 ? this.parentNode.children[idx - 1] : null;
        }
        /** @param {string} k @param {string} v */
        setAttribute(k, v) {
            this.attrs.set(k, String(v));
            if (k === 'id') this.id = String(v);
            if (k === 'class') this.className = String(v);
        }
        /** @param {string} k */
        getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
        /** @param {string} k */
        removeAttribute(k) { this.attrs.delete(k); }
        /** @param {MiniElement} child */
        appendChild(child) {
            if (child.tagName === '#FRAGMENT') {
                const items = child.children.slice();
                child.children.length = 0;
                for (const item of items) this.appendChild(item);
                return child;
            }
            if (child.parentNode) child.remove();
            child.parentNode = this;
            this.children.push(child);
            return child;
        }
        /** @param {MiniElement} node @param {MiniElement | null} ref */
        insertBefore(node, ref) {
            if (node.tagName === '#FRAGMENT') {
                const items = node.children.slice();
                node.children.length = 0;
                for (const item of items) this.insertBefore(item, ref);
                return node;
            }
            if (node.parentNode) node.remove();
            const idx = ref ? this.children.indexOf(ref) : -1;
            node.parentNode = this;
            if (idx === -1) this.children.push(node);
            else this.children.splice(idx, 0, node);
            return node;
        }
        remove() {
            if (!this.parentNode) return;
            const idx = this.parentNode.children.indexOf(this);
            if (idx !== -1) this.parentNode.children.splice(idx, 1);
            this.parentNode = null;
        }
        /** @param {MiniElement} next */
        replaceWith(next) {
            if (!this.parentNode) return;
            this.parentNode.insertBefore(next, this);
            this.remove();
        }
        getBoundingClientRect() {
            return { top: 0, bottom: 600, left: 0, right: 800, width: 800, height: 48 };
        }
        /** @param {boolean} [deep] */
        cloneNode(deep = false) {
            const c = new MiniElement(this.tagName);
            c.className = this.className;
            c.attrs = new Map(this.attrs);
            c.dataset = { ...this.dataset };
            c.textContent = this.textContent;
            c.placeholder = this.placeholder;
            c.value = this.value;
            c.readOnly = this.readOnly;
            c.disabled = this.disabled;
            c.options = this.options.slice();
            if (deep) {
                for (const ch of this.children) c.appendChild(ch.cloneNode(true));
            }
            return c;
        }
        /** @param {string} sel */
        matches(sel) {
            return sel.split(',').map((s) => s.trim()).some((part) => {
                if (part.startsWith('.')) return this.classList.contains(part.slice(1));
                const m = part.match(/^([a-z]+)\[name="([^"]+)"\]$/i);
                if (m) return this.tagName === m[1].toUpperCase() && this.getAttribute('name') === m[2];
                return this.tagName === part.toUpperCase();
            });
        }
        /** @param {string} sel */
        closest(sel) {
            let cur = /** @type {MiniElement | null} */ (this);
            while (cur) {
                if (cur.matches(sel)) return cur;
                cur = cur.parentNode;
            }
            return null;
        }
        /** @param {string} sel */
        querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
        /** @param {string} sel */
        querySelectorAll(sel) {
            /** @type {MiniElement[]} */
            const out = [];
            const visit = (node) => {
                for (const ch of node.children) {
                    if (ch.matches(sel)) out.push(ch);
                    visit(ch);
                }
            };
            visit(this);
            return out;
        }
        getElementsByTagName() { return this.querySelectorAll('*'); }
        /** @param {string} type @param {Function} fn @param {any} [opts] */
        addEventListener(type, fn, opts) {
            const capture = typeof opts === 'boolean' ? opts : Boolean(opts?.capture);
            const arr = this._events.get(type) || [];
            arr.push({ fn, capture });
            this._events.set(type, arr);
            listeners.push({ el: this, type, fn, capture });
        }
        /** @param {string} type @param {Function} fn @param {any} [opts] */
        removeEventListener(type, fn, opts) {
            const capture = typeof opts === 'boolean' ? opts : Boolean(opts?.capture);
            const arr = this._events.get(type) || [];
            this._events.set(type, arr.filter((x) => !(x.fn === fn && x.capture === capture)));
        }
    }

    const root = new MiniElement('body');
    const wiEl = new MiniElement('div');
    wiEl.id = 'WorldInfo';
    const popupEl = new MiniElement('div');
    popupEl.id = 'world_popup';
    const listEl = new MiniElement('div');
    listEl.id = 'world_popup_entries_list';
    popupEl.appendChild(listEl);
    wiEl.appendChild(popupEl);
    root.appendChild(wiEl);

    const headerTpl = new MiniElement('div');
    headerTpl.classList.add('world_entry');
    const drag = new MiniElement('div');
    drag.classList.add('drag-handle');
    const toggle = new MiniElement('div');
    toggle.classList.add('inline-drawer-toggle');
    const icon = new MiniElement('div');
    icon.classList.add('inline-drawer-icon');
    toggle.appendChild(icon);
    const kill = new MiniElement('div');
    kill.classList.add('killSwitch');
    const comment = new MiniElement('textarea');
    comment.setAttribute('name', 'comment');
    const stateSel = new MiniElement('select');
    stateSel.setAttribute('name', 'entryStateSelector');
    const posSel = new MiniElement('select');
    posSel.setAttribute('name', 'position');
    const depth = new MiniElement('input');
    depth.setAttribute('name', 'depth');
    const order = new MiniElement('input');
    order.setAttribute('name', 'order');
    const prob = new MiniElement('input');
    prob.setAttribute('name', 'probability');
    const content = new MiniElement('div');
    content.classList.add('inline-drawer-content');
    headerTpl.appendChild(drag);
    headerTpl.appendChild(toggle);
    headerTpl.appendChild(kill);
    headerTpl.appendChild(comment);
    headerTpl.appendChild(stateSel);
    headerTpl.appendChild(posSel);
    headerTpl.appendChild(depth);
    headerTpl.appendChild(order);
    headerTpl.appendChild(prob);
    headerTpl.appendChild(content);

    /** @type {WeakMap<object, Map<string, any>>} */
    const jqData = new WeakMap();
    const $ = (target) => {
        const els = Array.isArray(target) ? target : (target ? [target] : []);
        const api = {
            0: els[0],
            length: els.length,
            data(k, v) {
                const el = els[0];
                if (!el) return undefined;
                let map = jqData.get(el);
                if (!map) {
                    map = new Map();
                    jqData.set(el, map);
                }
                if (arguments.length === 1) return map.get(k);
                map.set(k, v);
                return api;
            },
            attr(k, v) {
                const el = els[0];
                if (!el) return undefined;
                if (arguments.length === 1) return el.getAttribute(k);
                el.setAttribute(k, v);
                return api;
            },
            append(item) {
                if (els[0] && item && typeof item === 'object') els[0].appendChild(item);
                return api;
            },
            find(sel) { return $(els[0] ? els[0].querySelectorAll(sel) : []); },
            off() { return api; },
            on() { return api; },
        };
        return api;
    };
    $.cleanData = () => {};

    const doc = {
        documentElement: root,
        getElementById(id) {
            if (id === 'WorldInfo') return wiEl;
            if (id === 'world_popup') return popupEl;
            if (id === 'world_popup_entries_list') return listEl;
            return null;
        },
        createElement(tag) { return new MiniElement(tag); },
        createDocumentFragment() { return new MiniElement('#FRAGMENT'); },
    };

    return { MiniElement, root, wiEl, popupEl, listEl, headerTpl, jqData, $, doc, listeners };
}

test('WB-DRAG-1: style.css removes layout containment from static World Info containers and guards .ui-sortable-helper', () => {
    const css = fs.readFileSync(path.join(ROOT_DIR, 'extensions/ST-SpeedBoost/style.css'), 'utf8');

    assert.equal(/html\[style\*=/.test(css), false, 'style.css must not use html[style*=...]');
    assert.equal(/html:has\(/.test(css), false, 'style.css must not use html:has(...)');

    const rules = [...css.matchAll(/([^{}]+)\{([^{}]+)\}/g)].map((m) => ({
        sel: m[1].trim(),
        body: m[2].trim(),
    }));

    for (const r of rules) {
        if (/(^|[\s,])#world_popup($|[\s,:.[])/.test(r.sel) || /#world_popup_entries_list\b/.test(r.sel)) {
            if (!/\.world_entry/.test(r.sel)) {
                assert.equal(
                    /\bcontain\s*:\s*[^;]*\blayout\b/.test(r.body),
                    false,
                    `Static container rule must not set contain: layout -> ${r.sel} { ${r.body} }`,
                );
            }
        }
    }

    assert.match(css, /html\.st-wb-ui-boost #world_popup,\s*\r?\nhtml\.st-wb-ui-boost #world_popup_entries_list\[data-st-virtual="1"\]\s*\{\s*contain:\s*style;\s*\}/);
    assert.match(css, /html\.st-wb-ui-boost #world_popup_entries_list \.world_entry:not\(\.ui-sortable-helper\)/);
    assert.match(css, /html\.st-wb-ui-boost #world_popup_entries_list \.world_entry\.st-wi-dormant:not\(\.st-wi-dormant-open\):not\(\.ui-sortable-helper\)/);
    assert.match(css, /html\.st-wb-ui-boost #world_popup_entries_list:not\(\[data-st-virtual="1"\]\) \.world_entry:not\(\.st-wi-open\):not\(:last-child\):not\(\.ui-sortable-helper\)/);
    assert.match(css, /html\.st-wb-ui-boost #world_popup_entries_list \.world_entry\.ui-sortable-helper\s*\{[\s\S]*?contain:\s*none\s*!important;[\s\S]*?content-visibility:\s*visible\s*!important;/);
});

test('WB-DRAG-2: fillDormantRow syncs attr/dataset/jQuery data uid, syncContainerSize avoids layout contain, and interactHandler ignores .drag-handle & drag state', async () => {
    const dom = makeMiniDom();
    const prevDoc = globalThis.document;
    const prevWin = globalThis.window;
    const prevRaf = globalThis.requestAnimationFrame;
    const prevCaf = globalThis.cancelAnimationFrame;
    const prevElem = globalThis.Element;
    globalThis.document = /** @type {any} */ (dom.doc);
    globalThis.window = /** @type {any} */ ({
        innerHeight: 900,
        innerWidth: 1280,
        addEventListener() {},
        removeEventListener() {},
    });
    globalThis.requestAnimationFrame = () => 1;
    globalThis.cancelAnimationFrame = () => {};
    globalThis.Element = /** @type {any} */ (dom.MiniElement);

    try {
        let hydrateCalls = 0;
        const ctrl = createWiVirtualController({
            getHeaderTemplate: () => dom.headerTpl,
            getWorldEntry: async (_name, _data, entry) => {
                hydrateCalls++;
                const el = dom.headerTpl.cloneNode(true);
                el.setAttribute('uid', String(entry.uid));
                el.dataset.uid = String(entry.uid);
                dom.$(el).data('uid', entry.uid);
                return dom.$(el);
            },
            getJQuery: () => dom.$,
        });

        const page = Array.from({ length: 40 }, (_, i) => ({
            uid: i + 100,
            comment: `Entry ${i}`,
            key: [`k${i}`],
            position: 0,
            order: 100,
            probability: 100,
            displayIndex: i,
        }));
        const data = { entries: Object.fromEntries(page.map((e) => [e.uid, e])) };

        await mountWiVirtualWindow(ctrl, {
            page,
            name: 'test-book',
            data,
            isCustomOrder: true,
            storageKey: 'WI_PerPage',
            accountStorage: /** @type {any} */ ({ getItem: () => '50' }),
            worldEntriesList: dom.$(dom.listEl),
            listEl: /** @type {any} */ (dom.listEl),
            keywordHeaders: null,
            getJQuery: () => dom.$,
        });

        assert.equal(dom.listEl.style.contain, 'style');

        const dormant = dom.listEl.querySelectorAll('.st-wi-dormant')[0];
        assert.ok(dormant, 'expected dormant row to be mounted');
        const expectedUid = Number(dormant.getAttribute('uid'));
        assert.equal(dormant.dataset.uid, String(expectedUid));
        assert.equal(dom.$(dormant).data('uid'), expectedUid);

        const beforeHydrate = hydrateCalls;
        const dragHandle = dormant.querySelector('.drag-handle');
        let prevented = false;
        await ctrl.interactHandler?.({
            type: 'click',
            target: dragHandle,
            preventDefault() { prevented = true; },
            stopPropagation() {},
        });
        assert.equal(prevented, false);
        assert.equal(hydrateCalls, beforeHydrate, 'drag-handle click must not hydrate dormant row');

        const toggle = dormant.querySelector('.inline-drawer-toggle');
        ctrl.beginDrag();
        await ctrl.interactHandler?.({
            type: 'click',
            target: toggle,
            preventDefault() { prevented = true; },
            stopPropagation() {},
        });
        assert.equal(hydrateCalls, beforeHydrate, 'clicks during drag must be ignored');

        ctrl.commitDragOrder({ listEl: dom.listEl, data });
        await ctrl.interactHandler?.({
            type: 'click',
            target: toggle,
            preventDefault() { prevented = true; },
            stopPropagation() {},
        });
        assert.equal(hydrateCalls, beforeHydrate, 'clicks during suppressClickUntil window must be ignored');

        ctrl.teardown();
    } finally {
        globalThis.document = prevDoc;
        globalThis.window = prevWin;
        globalThis.requestAnimationFrame = prevRaf;
        globalThis.cancelAnimationFrame = prevCaf;
        globalThis.Element = prevElem;
    }
});

test('WB-DRAG-3: beginDrag guards mutations and commitDragOrder preserves monotonic displayIndex and persists across renderWindow', () => {
    const dom = makeMiniDom();
    const prevDoc = globalThis.document;
    const prevWin = globalThis.window;
    const prevRaf = globalThis.requestAnimationFrame;
    const prevCaf = globalThis.cancelAnimationFrame;
    globalThis.document = /** @type {any} */ (dom.doc);
    globalThis.window = /** @type {any} */ ({ innerHeight: 900, innerWidth: 1280 });
    globalThis.requestAnimationFrame = () => 1;
    globalThis.cancelAnimationFrame = () => {};

    try {
        const ctrl = createWiVirtualController({
            getHeaderTemplate: () => dom.headerTpl,
            getJQuery: () => dom.$,
        });

        const page = Array.from({ length: 50 }, (_, i) => ({
            uid: i,
            comment: `E${i}`,
            key: [`k${i}`],
            position: 0,
            order: 100,
            probability: 100,
            displayIndex: 25 + i,
        }));
        const data = { entries: Object.fromEntries(page.map((e) => [e.uid, e])) };

        const topSpacer = new dom.MiniElement('div');
        topSpacer.classList.add('st-wi-spacer-top');
        const bottomSpacer = new dom.MiniElement('div');
        bottomSpacer.classList.add('st-wi-spacer-bottom');
        dom.listEl.appendChild(topSpacer);

        const winStart = 10;
        const winEnd = 30;
        for (let i = winStart; i <= winEnd; i++) {
            const el = ctrl.acquireDormant(page[i], false);
            ctrl.mountedMap.set(i, el);
            dom.listEl.appendChild(el);
        }
        dom.listEl.appendChild(bottomSpacer);

        ctrl.active = true;
        ctrl.sessionId = 1;
        ctrl.page = page;
        ctrl.data = data;
        ctrl.listEl = dom.listEl;
        ctrl.scrollerEl = dom.wiEl;
        ctrl.topSpacer = topSpacer;
        ctrl.bottomSpacer = bottomSpacer;
        ctrl.winStart = winStart;
        ctrl.winEnd = winEnd;

        ctrl.beginDrag();
        assert.equal(ctrl.isDragging, true);
        dom.wiEl.scrollTop = 900;
        ctrl.onScroll(1);
        assert.equal(ctrl.isScrolling, false, 'onScroll must be ignored while dragging');
        ctrl.renderWindow(1, true);
        ctrl.fillViewportBottomGap(page.length);
        assert.equal(ctrl.winStart, winStart);
        assert.equal(ctrl.winEnd, winEnd);

        const rowsBefore = dom.listEl.querySelectorAll('.world_entry');
        const movedUp = rowsBefore[5]; // uid 15
        dom.listEl.insertBefore(movedUp, rowsBefore[0]);

        /** @type {Array<[any, number]>} */
        const origUpdates = [];
        const resUp = ctrl.commitDragOrder({
            listEl: dom.listEl,
            data,
            setOriginalDisplayIndex: (uid, val) => origUpdates.push([uid, val]),
        });
        assert.equal(ctrl.isDragging, false);
        assert.equal(resUp.reordered, true);
        assert.equal(resUp.baseDisplayIndex, 25);
        assert.ok(resUp.changedCount > 0);
        assert.ok(origUpdates.length > 0);
        assert.equal(ctrl.page[10].uid, 15);
        assert.equal(ctrl.page[11].uid, 10);
        assert.deepEqual(
            ctrl.page.map((e) => e.displayIndex),
            Array.from({ length: 50 }, (_, i) => 25 + i),
        );
        assert.equal(dom.listEl.lastElementChild, bottomSpacer);
        assert.equal(dom.listEl.firstElementChild, topSpacer);

        // Move index 0 (uid 15) down to index 5
        const rowsMid = dom.listEl.querySelectorAll('.world_entry');
        const movedDown = rowsMid[0];
        dom.listEl.insertBefore(movedDown, rowsMid[6]);
        const resDown = ctrl.commitDragOrder({ listEl: dom.listEl, data });
        assert.equal(resDown.reordered, true);
        assert.equal(resDown.baseDisplayIndex, 25);
        assert.equal(ctrl.page[10].uid, 10);
        assert.equal(ctrl.page[15].uid, 15);
        assert.deepEqual(
            ctrl.page.map((e) => e.displayIndex),
            Array.from({ length: 50 }, (_, i) => 25 + i),
        );

        // Move uid 15 up to slot 10 again and verify renderWindow keeps the new order
        const rowsAgain = dom.listEl.querySelectorAll('.world_entry');
        dom.listEl.insertBefore(rowsAgain[5], rowsAgain[0]);
        ctrl.commitDragOrder({ listEl: dom.listEl, data });
        ctrl.isScrolling = false;
        ctrl.topSpacer.getBoundingClientRect = () => ({ top: -Math.round(winStart * 45), bottom: 0, left: 0, right: 800, width: 800, height: winStart * 45 });
        ctrl.renderWindow(1, true);
        const rowsAfterRender = dom.listEl.querySelectorAll('.world_entry');
        const renderedIdx10 = ctrl.winStart === 0 ? 10 : 0;
        assert.equal(ctrl.winStart, 0);
        assert.equal(Number(rowsAfterRender[renderedIdx10].getAttribute('uid')), 15);
        assert.equal(Number(rowsAfterRender[renderedIdx10 + 1].getAttribute('uid')), 10);
    } finally {
        globalThis.document = prevDoc;
        globalThis.window = prevWin;
        globalThis.requestAnimationFrame = prevRaf;
        globalThis.cancelAnimationFrame = prevCaf;
    }
});

test('WB-DRAG-4: patchWorldInfoClient applies sortable fix cleanly on vanilla and pre-v15.5.7 world-info.js and keeps non-virtual minDisplayIndex', async () => {
    const vanillaWi = fs.readFileSync(
        path.join(ROOT_DIR, 'tests/fixtures/st-vanilla/public/scripts/world-info.js'),
        'utf8',
    );
    const makeSandbox = (content) => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'st-wb-drag-'));
        const wiPath = path.join(dir, 'public/scripts/world-info.js');
        fs.mkdirSync(path.dirname(wiPath), { recursive: true });
        fs.writeFileSync(wiPath, content, 'utf8');
        return { dir, wiPath };
    };

    const mockBackup = /** @type {any} */ ({
        backupFile() {},
        recordCreated() {},
        restoreSingleFile() {},
    });
    const s1 = makeSandbox(vanillaWi);
    try {
        const res1 = await patchWorldInfoClient({ stPath: s1.dir, backup: mockBackup }, true);
        assert.equal(res1.status, 'applied');
        const patched1 = fs.readFileSync(s1.wiPath, 'utf8');
        assert.ok(patched1.includes('_stWiSortableFixV1557'));
        assert.ok(patched1.includes('beginDrag()'));
        assert.ok(patched1.includes('commitDragOrder({'));
        assert.equal(isCoreHookApplied('patch_worldinfo_perf', 'public/scripts/world-info.js', patched1), true);
        execFileSync(process.execPath, ['--check', s1.wiPath], { stdio: 'inherit' });

        // Idempotency
        const res1b = await patchWorldInfoClient({ stPath: s1.dir, backup: mockBackup }, true);
        assert.equal(res1b.status, 'already_applied');

        // Pre-v15.5.7 upgrade simulation (strip marker and old start/stop back to v15.5.6 style)
        const preV1557 = patched1.replace(
            /^[ \t]*\/\* _stWiSortableFixV1557 \*\/\r?\n[ \t]*if \(\$\('#world_info_sort_order'\)\.find\(':selected'\)\.data\('rule'\) === 'custom'\) worldEntriesList\.sortable\(\{[\s\S]*?await saveWorldInfo\(name, activeData\);\r?\n        \},\r?\n    \}\);/m,
            [
                "    if ($('#world_info_sort_order').find(':selected').data('rule') === 'custom') worldEntriesList.sortable({",
                "        items: '.world_entry',",
                '        delay: getSortableDelay(),',
                "        handle: '.drag-handle',",
                '        stop: async function (_event, _ui) {',
                "            const firstEntryUid = $('#world_popup_entries_list .world_entry').first().data('uid');",
                '            const minDisplayIndex = data?.entries[firstEntryUid]?.displayIndex ?? 0;',
                "            $('#world_popup_entries_list .world_entry').each(function (index) {",
                "                const uid = $(this).data('uid');",
                '                const item = data.entries[uid];',
                '                if (!item) return;',
                '                item.displayIndex = minDisplayIndex + index;',
                "                setWIOriginalDataValue(data, uid, 'extensions.display_index', item.displayIndex);",
                '            });',
                '            await saveWorldInfo(name, data);',
                '        },',
                '    });',
            ].join('\n'),
        );
        assert.equal(preV1557.includes('_stWiSortableFixV1557'), false);
        assert.equal(isCoreHookApplied('patch_worldinfo_perf', 'public/scripts/world-info.js', preV1557), false);

        const s2 = makeSandbox(preV1557);
        try {
            const res2 = await patchWorldInfoClient({ stPath: s2.dir, backup: mockBackup }, true);
            assert.equal(res2.status, 'applied');
            const upgraded = fs.readFileSync(s2.wiPath, 'utf8');
            assert.ok(upgraded.includes('_stWiSortableFixV1557'));
            assert.equal(isCoreHookApplied('patch_worldinfo_perf', 'public/scripts/world-info.js', upgraded), true);
            execFileSync(process.execPath, ['--check', s2.wiPath], { stdio: 'inherit' });
        } finally {
            fs.rmSync(s2.dir, { recursive: true, force: true });
        }

        // Verify non-virtualized stop handler keeps minDisplayIndex when moving last row to index 0
        const stopMatch = patched1.match(/stop: async function \(_event, _ui\) \{([\s\S]*?)\n        \},\n    \}\);/);
        assert.ok(stopMatch, 'expected sortable stop handler');
        const rows = [
            { uid: 3 },
            { uid: 0 },
            { uid: 1 },
            { uid: 2 },
        ];
        const entries = {
            0: { uid: 0, displayIndex: 10 },
            1: { uid: 1, displayIndex: 11 },
            2: { uid: 2, displayIndex: 12 },
            3: { uid: 3, displayIndex: 13 },
        };
        const mockData = { entries };
        let saved = false;
        /** @type {Array<[any, number]>} */
        const origCalls = [];
        const mock$ = (sel) => {
            if (typeof sel === 'string') {
                return { not: () => ({ get: () => rows }) };
            }
            return {
                data: (k) => (k === 'uid' ? sel.uid : undefined),
                attr: (k) => (k === 'uid' ? String(sel.uid) : undefined),
            };
        };
        const stopFn = new Function(
            '$',
            'data',
            'name',
            'worldEntriesList',
            'setWIOriginalDataValue',
            'saveWorldInfo',
            '_stWiVirtualCtrl',
            `return async function (_event, _ui) {${stopMatch[1]}\n};`,
        )(
            mock$,
            mockData,
            'book',
            [{}],
            (_d, uid, _k, val) => origCalls.push([uid, val]),
            async () => { saved = true; },
            { active: false },
        );
        await stopFn({}, {});
        assert.equal(saved, true);
        assert.equal(entries[3].displayIndex, 10);
        assert.equal(entries[0].displayIndex, 11);
        assert.equal(entries[1].displayIndex, 12);
        assert.equal(entries[2].displayIndex, 13);
        assert.equal(origCalls.length, 4);

        // Verify virtualized stop prefers _stWiVirtualCtrl.data (fullData) over stale paged closure
        const fullEntries = {
            0: { uid: 0, displayIndex: 10 },
            1: { uid: 1, displayIndex: 11 },
        };
        const fullData = { entries: fullEntries };
        const sharedListEl = { id: 'list' };
        let savedArg = null;
        let commitArg = null;
        const stopVirtFn = new Function(
            '$',
            'data',
            'name',
            'worldEntriesList',
            'setWIOriginalDataValue',
            'saveWorldInfo',
            '_stWiVirtualCtrl',
            `return async function (_event, _ui) {${stopMatch[1]}\n};`,
        )(
            mock$,
            { entries: {}, __stV9PagedPartial: true },
            'book',
            [sharedListEl],
            () => {},
            async (_n, d) => { savedArg = d; },
            {
                active: true,
                name: 'book',
                data: fullData,
                listEl: sharedListEl,
                sessionId: 1,
                isDragging: false,
                page: [],
                commitDragOrder(opts) { commitArg = opts; },
                renderWindow() {},
                fillViewportBottomGap() {},
            },
        );
        await stopVirtFn({}, {});
        assert.ok(commitArg && commitArg.data === fullData);
        assert.equal(savedArg, fullData);
        assert.equal(patched1.includes('        /* _stWiSortableFixV1557 */'), false);
    } finally {
        fs.rmSync(s1.dir, { recursive: true, force: true });
    }
});

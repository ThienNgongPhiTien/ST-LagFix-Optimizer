// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
const QUARANTINE_CLASS = 'st-v8-quarantined';
const STYLE_ID = 'st-v8-dom-quarantine-css';
const CHATU8_TRIGGER_SEL = '#option_toggle_AN88, #chatu8-fab, .chatu8-fab, .st-chatu8-fab, #st-chatu8-fab, [id*="chatu8"][id*="fab"], [class*="chatu8"][class*="fab"], [id*="chatu8"][class*="ball"]';

export { QUARANTINE_CLASS, STYLE_ID };

const TOP_DRAWER_BODY_HAS_RE = /\bbody:has\([^)]*(?:\.drawer-content\.(?:maximized|open)|#character_popup\.open)[^)]*\)\s*#top-settings-holder:has\(/i;
const TH_POPUP_BODY_HAS_RE = /^\s*body:has\(\s*\.TH-popup\s*\)::?before\s*$/i;

/**
 * @param {unknown} selectorText
 * @returns {'top-drawer-z' | 'th-popup' | null}
 */
export function isHotBodyHasSelector(selectorText) {
    if (typeof selectorText !== 'string' || !selectorText.includes(':has(')) return null;
    if (TOP_DRAWER_BODY_HAS_RE.test(selectorText)) return 'top-drawer-z';
    if (TH_POPUP_BODY_HAS_RE.test(selectorText)) return 'th-popup';
    return null;
}

export const PROTECTED_SELECT_IDS = new Set([
    'world_info',
    'world_editor_select',
    'settings_preset_openai',
    'settings_perset',
    'model_openai_select',
    'main_api',
    'themes',
    'chat_completion_source',
    'custom_chat_completion_source',
]);

/**
 * @param {any} el
 * @returns {boolean}
 */
export function classifyQuarantineState(el) {
    if (!el || typeof el !== 'object') return false;
    if (el.id === 'st-chatu8-settings') return false;
    const cl = el.classList;
    if (cl?.contains?.('closedDrawer') || el.hidden === true) return true;
    const style = el.style || {};
    if (el.id === 'ch-settings-modal') {
        if (cl?.contains?.('open') || cl?.contains?.('visible') || cl?.contains?.('active') || cl?.contains?.('show')) {
            return false;
        }
        if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0' || style.pointerEvents === 'none') {
            return true;
        }
        return false;
    }
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0' || style.pointerEvents === 'none') {
        return true;
    }
    return false;
}

/**
 * @param {any} el
 * @param {DocumentFragment | null | undefined} frag
 * @returns {number}
 */
export function stashElementChildren(el, frag) {
    if (!el || !frag) return 0;
    const nodeCount = typeof el.querySelectorAll === 'function' ? el.querySelectorAll('*').length : 0;
    while (el.firstChild) {
        frag.appendChild(el.firstChild);
    }
    if (el.dataset) el.dataset.stV9Stashed = '1';
    return nodeCount;
}

/**
 * @param {any} el
 * @param {DocumentFragment | null | undefined} frag
 * @returns {boolean}
 */
export function restoreElementChildren(el, frag) {
    if (!el || !frag) return false;
    if (frag.childNodes && frag.childNodes.length > 0) {
        el.appendChild(frag);
    }
    if (el.dataset) delete el.dataset.stV9Stashed;
    return true;
}

function hasFrameworkMarker(el) {
    if (!el || typeof el !== 'object') return false;
    if ('__vueParentComponent' in el || '__vnode' in el || '_vnode' in el || '__reactFiber$' in el) return true;
    const attrs = el.attributes;
    if (attrs && typeof attrs.length === 'number') {
        for (let i = 0; i < attrs.length; i++) {
            const name = attrs[i]?.name || '';
            if (name.startsWith('data-v-') || name === 'script_id') return true;
        }
    }
    return false;
}

/**
 * @param {any} selectEl
 * @returns {boolean}
 */
export function shouldDehydrateSelect(selectEl) {
    if (!selectEl || selectEl.tagName !== 'SELECT') return false;
    if (selectEl.multiple) return false;
    if (selectEl.id && PROTECTED_SELECT_IDS.has(selectEl.id)) return false;
    if (selectEl.classList?.contains('select2-hidden-accessible')) return false;
    if (hasFrameworkMarker(selectEl) || hasFrameworkMarker(selectEl.parentElement)) return false;
    const optLen = selectEl.options ? selectEl.options.length : 0;
    if (optLen <= 100) return false;
    if (typeof selectEl.closest === 'function') {
        if (selectEl.closest('[script_id], [data-v-app], .TH-script-panel')) return false;
        const closedDrawer = selectEl.closest('.drawer-content.closedDrawer');
        if (!closedDrawer) return false;
    }
    return true;
}

/**
 * @typedef {{
 *   frag: DocumentFragment,
 *   keptOption: HTMLOptionElement | null,
 *   keptIdx: number,
 *   removedCount: number,
 *   totalCount: number,
 * }} SelectOptionsStash
 */

/**
 * @param {HTMLSelectElement | null | undefined} selectEl
 * @returns {SelectOptionsStash | null}
 */
export function dehydrateSelectOptions(selectEl) {
    if (!selectEl || !selectEl.options) return null;
    const opts = selectEl.options;
    if (opts.length <= 100) return null;
    const selIdx = selectEl.selectedIndex >= 0 ? selectEl.selectedIndex : 0;
    const keptOption = opts[selIdx] || opts[0] || null;
    const frag = selectEl.ownerDocument ? selectEl.ownerDocument.createDocumentFragment() : document.createDocumentFragment();
    const snapshot = Array.from(selectEl.childNodes || []);
    let keptIdx = -1;
    for (let i = 0; i < snapshot.length; i++) {
        const node = snapshot[i];
        if (node === keptOption) {
            keptIdx = i;
            continue;
        }
        frag.appendChild(node);
    }
    const removedCount = snapshot.length - (keptIdx >= 0 ? 1 : 0);
    if (selectEl.dataset) selectEl.dataset.stV9SelectDehydrated = String(removedCount);
    return {
        frag,
        keptOption,
        keptIdx,
        removedCount,
        totalCount: snapshot.length,
    };
}

/**
 * @param {any} selectEl
 * @param {SelectOptionsStash | null | undefined} stash
 * @returns {boolean}
 */
export function rehydrateSelectOptions(selectEl, stash) {
    if (!selectEl || !stash || !stash.frag) return false;
    try {
        if (Object.prototype.hasOwnProperty.call(selectEl, 'value')) {
            delete selectEl.value;
        }
    } catch {}
    const opts = selectEl.options || selectEl.children || [];
    const wasRepopulated = opts.length > 1 || (Boolean(stash.keptOption) && (opts.length === 0 || (opts.length === 1 && opts[0] !== stash.keptOption)));
    if (wasRepopulated) {
        if (selectEl.dataset) delete selectEl.dataset.stV9SelectDehydrated;
        return false;
    }
    const { frag, keptOption, keptIdx } = stash;
    if (!keptOption || keptIdx <= 0 || !keptOption.parentNode) {
        selectEl.appendChild(frag);
    } else {
        const beforeFrag = selectEl.ownerDocument ? selectEl.ownerDocument.createDocumentFragment() : document.createDocumentFragment();
        let moved = 0;
        while (frag.firstChild && moved < keptIdx) {
            beforeFrag.appendChild(frag.firstChild);
            moved++;
        }
        selectEl.insertBefore(beforeFrag, keptOption);
        if (frag.firstChild) selectEl.appendChild(frag);
    }
    if (selectEl.dataset) delete selectEl.dataset.stV9SelectDehydrated;
    return true;
}

export class ClosedDomLifecycle {
    /**
     * @param {{ exposeGlobals?: boolean }} [options]
     */
    constructor({ exposeGlobals = true } = {}) {
        this._exposeGlobals = exposeGlobals;
        this._quarantineInstalled = false;
        this._lazyInstalled = false;
        /** @type {MutationObserver | null} */
        this._holderObserver = null;
        /** @type {MutationObserver | null} */
        this._bodyObserver = null;
        /** @type {MutationObserver | null} */
        this._headSheetObserver = null;
        /** @type {MutationObserver | null} */
        this._thBodyObserver = null;
        /** @type {MutationObserver | null} */
        this._movingDivsObserver = null;
        /** @type {MutationObserver | null} */
        this._chatu8Obs = null;
        /** @type {MutationObserver | null} */
        this._modalObs = null;
        /** @type {MutationObserver | null} */
        this._customStyleObserver = null;
        /** @type {Element | null} */
        this._customStyleEl = null;
        this._themeEventsAttached = false;
        this._drawerRaf = false;
        this._chatu8Raf = false;
        /** @type {HTMLElement | null} */
        this._modalRef = null;
        /** @type {DocumentFragment | null} */
        this._modalFrag = null;
        this._isChatu8Stashed = false;
        /** @type {ReturnType<typeof setTimeout> | null} */
        this._restashTimer = null;
        this._openingGraceUntil = 0;
        /** @type {ReturnType<typeof setTimeout> | null} */
        this._bootPollTimer = null;
        /** @type {ReturnType<typeof setTimeout> | null} */
        this._bootDeferTimer = null;
        this._worldListDirty = false;
        this._chatChangeDirtyWhileStashed = false;
        this._lastWorldListSig = '';
        this._worldListSigKnown = false;
        /** @type {ReturnType<typeof setTimeout> | null} */
        this._worldSyncTimer = null;
        this._worldSyncEventsAttached = false;
        this._neutralizedBodyHasTopDrawer = false;
        this._neutralizedBodyHasThPopup = false;
        this._thPopupBackdropCss = '';
        this._topDrawerZCss = '';
        /** @type {Map<HTMLSelectElement, SelectOptionsStash>} */
        this._selectStashes = new Map();
        /** @type {Array<() => void>} */
        this._cleanups = [];
        this.stats = exposeGlobals && typeof globalThis !== 'undefined'
            ? (globalThis.__ST_V9_LAZY_DOM_STATS__ ||= {
                chatu8StashedNodes: 0,
                chatu8HydrateCount: 0,
                chatu8RestashCount: 0,
                dehydratedSelects: 0,
                dehydratedOptions: 0,
                rehydratedSelects: 0,
                neutralizedBodyHasRules: 0,
            })
            : {
                chatu8StashedNodes: 0,
                chatu8HydrateCount: 0,
                chatu8RestashCount: 0,
                dehydratedSelects: 0,
                dehydratedOptions: 0,
                rehydratedSelects: 0,
                neutralizedBodyHasRules: 0,
            };
    }

    _syncDrawersNow() {
        this._drawerRaf = false;
        if (globalThis.__ST_V8_DISABLE_DOM_QUARANTINE__ === true) return;
        const drawers = document.querySelectorAll('#top-settings-holder .drawer-content');
        for (let i = 0; i < drawers.length; i++) {
            const d = drawers[i];
            const closed = d.classList.contains('closedDrawer');
            if (d.classList.contains(QUARANTINE_CLASS) !== closed) {
                d.classList.toggle(QUARANTINE_CLASS, closed);
            }
        }
    }

    _scheduleDrawers() {
        if (this._drawerRaf) return;
        this._drawerRaf = true;
        const run = () => this._syncDrawersNow();
        if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run);
        else setTimeout(run, 16);
    }

    _syncChatu8Now() {
        this._chatu8Raf = false;
        if (globalThis.__ST_V8_DISABLE_DOM_QUARANTINE__ === true) return;
        const chatu8 = document.getElementById('st-chatu8-settings');
        if (chatu8 && chatu8.classList.contains(QUARANTINE_CLASS)) {
            chatu8.classList.remove(QUARANTINE_CLASS);
        }
        const modal = document.getElementById('ch-settings-modal');
        if (!modal) return;
        const shouldQ = Date.now() >= this._openingGraceUntil && classifyQuarantineState(modal);
        if (modal.classList.contains(QUARANTINE_CLASS) !== shouldQ) {
            modal.classList.toggle(QUARANTINE_CLASS, shouldQ);
        }
    }

    _scheduleChatu8() {
        if (this._chatu8Raf) return;
        this._chatu8Raf = true;
        const run = () => this._syncChatu8Now();
        if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run);
        else setTimeout(run, 16);
    }

    _rehydrateOpenedDrawerSelects() {
        if (!this._lazyInstalled) return;
        const holder = document.getElementById('top-settings-holder');
        if (!holder || typeof holder.querySelectorAll !== 'function') return;
        const openSelects = /** @type {NodeListOf<HTMLSelectElement>} */ (holder.querySelectorAll('.drawer-content:not(.closedDrawer) select[data-st-v9-select-dehydrated]'));
        for (let i = 0; i < openSelects.length; i++) {
            const sel = openSelects[i];
            const st = this._selectStashes.get(sel);
            if (st) {
                this._selectStashes.delete(sel);
                rehydrateSelectOptions(sel, st);
                this.stats.rehydratedSelects++;
            }
        }
    }

    _unquarantineOpenedDrawersSync() {
        if (globalThis.__ST_V8_DISABLE_DOM_QUARANTINE__ === true) return;
        const holder = document.getElementById('top-settings-holder');
        if (!holder || typeof holder.querySelectorAll !== 'function') return;
        const opened = holder.querySelectorAll(`.drawer-content.${QUARANTINE_CLASS}:not(.closedDrawer)`);
        for (let i = 0; i < opened.length; i++) {
            opened[i].classList.remove(QUARANTINE_CLASS);
        }
    }

    _ensureQuarantineStyle() {
        if (typeof document === 'undefined') return;
        let styleEl = document.getElementById(STYLE_ID);
        if (!styleEl) {
            styleEl = document.createElement('style');
            styleEl.id = STYLE_ID;
            (document.head || document.documentElement).appendChild(styleEl);
        }
        const blocks = [
            [
                '#top-settings-holder .drawer-content.closedDrawer,',
                `#ch-settings-modal.${QUARANTINE_CLASS} {`,
                '  content-visibility: hidden !important;',
                '  contain: layout style paint !important;',
                '}',
            ].join('\n'),
        ];
        if (this._neutralizedBodyHasTopDrawer) {
            const decl = this._topDrawerZCss || 'z-index: 4005;';
            blocks.push(`body.st-has-floating-popup #top-settings-holder.st-has-open-center-drawer { ${decl} }`);
        }
        if (this._neutralizedBodyHasThPopup) {
            const decl = this._thPopupBackdropCss || 'content:"";z-index:9999;pointer-events:auto;background-color:#00000080;width:100dvw;height:100dvh;position:fixed;top:0;left:0;';
            blocks.push(`body.st-has-th-popup::before { ${decl} }`);
        }
        const nextText = blocks.join('\n');
        if (styleEl.textContent !== nextText) styleEl.textContent = nextText;
    }

    _syncBodyHasClasses() {
        if (typeof document === 'undefined') return;
        if (this._neutralizedBodyHasTopDrawer) {
            const holder = document.getElementById('top-settings-holder');
            if (holder && typeof holder.querySelector === 'function') {
                const hasCenterOpen = Boolean(holder.querySelector('.drawer-content.openDrawer:not(.fillLeft):not(.fillRight)'));
                holder.classList.toggle('st-has-open-center-drawer', hasCenterOpen);
            }
            if (document.body && typeof document.querySelector === 'function') {
                const hasFloat = Boolean(document.querySelector('.drawer-content.maximized, .drawer-content.open, #character_popup.open'));
                document.body.classList.toggle('st-has-floating-popup', hasFloat);
            }
        }
        if (this._neutralizedBodyHasThPopup && document.body) {
            let hasThPopup = false;
            for (let c = document.body.firstElementChild; c; c = c.nextElementSibling) {
                if (c.classList?.contains('TH-popup')) {
                    hasThPopup = true;
                    break;
                }
            }
            document.body.classList.toggle('st-has-th-popup', hasThPopup);
        }
    }

    _ensureBodyHasObservers() {
        if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') return;
        if (this._neutralizedBodyHasThPopup && !this._thBodyObserver && document.body) {
            this._thBodyObserver = new MutationObserver(() => this._syncBodyHasClasses());
            this._thBodyObserver.observe(document.body, { childList: true, subtree: false });
        }
        if (this._neutralizedBodyHasTopDrawer && !this._movingDivsObserver) {
            const mv = document.getElementById('movingDivs');
            if (mv) {
                this._movingDivsObserver = new MutationObserver(() => this._syncBodyHasClasses());
                this._movingDivsObserver.observe(mv, { attributes: true, subtree: true, attributeFilter: ['class'] });
            }
        }
    }

    // Replaces global body:has(...) selectors from core/TH CSS with class-driven equivalents
    // to prevent Chromium Blink from permanently stamping AncestorsOrSiblingsAffectedByHas on <body>.
    neutralizeBodyHasRules() {
        if (typeof document === 'undefined' || !document.styleSheets || globalThis.__ST_V8_DISABLE_DOM_QUARANTINE__ === true || globalThis.__ST_V9_COMPAT_MODE__ === true) {
            return 0;
        }
        let neutralized = 0;
        const sheets = document.styleSheets;
        for (let sIdx = 0; sIdx < sheets.length; sIdx++) {
            const sheet = sheets[sIdx];
            if (!sheet || /** @type {any} */ (sheet.ownerNode)?.id === STYLE_ID) continue;
            let rules;
            try { rules = sheet.cssRules; } catch { continue; }
            if (!rules) continue;
            for (let i = rules.length - 1; i >= 0; i--) {
                const rule = /** @type {any} */ (rules[i]);
                const kind = isHotBodyHasSelector(rule?.selectorText);
                if (!kind) continue;
                try {
                    const decl = rule.style?.cssText || '';
                    sheet.deleteRule(i);
                    neutralized++;
                    if (kind === 'top-drawer-z') {
                        this._neutralizedBodyHasTopDrawer = true;
                        if (decl) this._topDrawerZCss = decl;
                    } else if (kind === 'th-popup') {
                        this._neutralizedBodyHasThPopup = true;
                        if (decl) this._thPopupBackdropCss = decl;
                    }
                } catch {}
            }
        }
        if (neutralized > 0) {
            this.stats.neutralizedBodyHasRules = (this.stats.neutralizedBodyHasRules || 0) + neutralized;
            this._ensureQuarantineStyle();
            this._syncBodyHasClasses();
            this._ensureBodyHasObservers();
        }
        return neutralized;
    }

    _ensureHeadSheetObserver() {
        if (this._headSheetObserver || typeof document === 'undefined' || typeof MutationObserver === 'undefined' || !document.head) return;
        this._headSheetObserver = new MutationObserver((records) => {
            let needCheck = false;
            for (let i = 0; i < records.length; i++) {
                const rec = records[i];
                if (rec.type === 'attributes' || rec.type === 'characterData') {
                    const tgt = /** @type {any} */ (rec.target);
                    const t = tgt?.nodeType === 1 ? tgt : tgt?.parentElement;
                    if (t && t.id === 'custom-style') needCheck = true;
                    continue;
                }
                if (/** @type {any} */ (rec.target)?.id === 'custom-style') {
                    needCheck = true;
                    continue;
                }
                const added = rec.addedNodes;
                for (let j = 0; j < added.length; j++) {
                    const n = /** @type {any} */ (added[j]);
                    if (!n || n.nodeType !== 1 || n.id === STYLE_ID) continue;
                    if (n.tagName === 'STYLE') {
                        needCheck = true;
                        if (n.id === 'custom-style') this._observeCustomStyle(n);
                    } else if (n.tagName === 'LINK' && String(n.rel || '').toLowerCase().includes('stylesheet')) {
                        needCheck = true;
                        n.addEventListener?.('load', () => this.neutralizeBodyHasRules(), { once: true });
                    }
                }
            }
            if (needCheck) this.neutralizeBodyHasRules();
        });
        this._headSheetObserver.observe(document.head, { childList: true, subtree: false });
        const customStyleEl = document.getElementById('custom-style');
        if (customStyleEl) this._observeCustomStyle(customStyleEl);
        this._attachThemeEvents();
    }

    _observeCustomStyle(el) {
        if (!el || this._customStyleEl === el || typeof MutationObserver === 'undefined') return;
        if (this._customStyleObserver) {
            try { this._customStyleObserver.disconnect(); } catch {}
        }
        this._customStyleEl = el;
        this._customStyleObserver = new MutationObserver(() => this.neutralizeBodyHasRules());
        this._customStyleObserver.observe(el, { attributes: true, attributeFilter: ['disabled'], childList: true, characterData: true, subtree: true });
    }

    _attachThemeEvents() {
        if (this._themeEventsAttached) return;
        try {
            const ctx = globalThis.SillyTavern?.getContext?.();
            if (!ctx?.eventSource || !ctx?.eventTypes || typeof ctx.eventSource.on !== 'function') return;
            const evs = [ctx.eventTypes.THEME_UPDATED, ctx.eventTypes.BACKGROUND_CHANGED].filter(Boolean);
            if (!evs.length) return;
            this._themeEventsAttached = true;
            const handler = () => this.neutralizeBodyHasRules();
            for (const ev of evs) ctx.eventSource.on(ev, handler);
            this._cleanups.push(() => {
                for (const ev of evs) {
                    try {
                        if (typeof ctx.eventSource.removeListener === 'function') {
                            ctx.eventSource.removeListener(ev, handler);
                        } else if (typeof ctx.eventSource.off === 'function') {
                            ctx.eventSource.off(ev, handler);
                        }
                    } catch {}
                }
                this._themeEventsAttached = false;
            });
        } catch {}
    }

    _ensureHolderObserver() {
        if (this._holderObserver || typeof MutationObserver === 'undefined') return;
        const holder = document.getElementById('top-settings-holder');
        if (!holder) return;
        this._holderObserver = new MutationObserver(() => {
            if (this._quarantineInstalled) {
                this._unquarantineOpenedDrawersSync();
                this._scheduleDrawers();
                if (this._neutralizedBodyHasTopDrawer) this._syncBodyHasClasses();
            }
            if (this._lazyInstalled) this._rehydrateOpenedDrawerSelects();
        });
        this._holderObserver.observe(holder, { attributes: true, subtree: true, attributeFilter: ['class', 'style'] });
    }

    _seedWorldListSig() {
        if (this._worldListSigKnown) return;
        /** @type {string[]} */
        let names = [];
        try {
            const wiSel = typeof document !== 'undefined' ? /** @type {any} */ (document.getElementById('world_info')) : null;
            const opts = wiSel?.options || wiSel?.children || null;
            if (opts && typeof opts.length === 'number') {
                for (let i = 0; i < opts.length; i++) {
                    const opt = opts[i];
                    if (!opt || opt.value === '') continue;
                    const text = String(opt.text || opt.textContent || '');
                    if (text) names.push(text);
                }
            }
        } catch {}
        if (names.length === 0) {
            const gNames = (/** @type {any} */ (globalThis)).world_names;
            if (Array.isArray(gNames) && gNames.length > 0) {
                names = gNames.map((n) => String(n || '')).filter(Boolean);
            }
        }
        if (names.length > 0) {
            this._lastWorldListSig = names.join('\x00');
            this._worldListSigKnown = true;
        }
    }

    _isChatu8ModalOpen() {
        if (this._isChatu8Stashed) return false;
        const modal = this._modalRef || (typeof document !== 'undefined' ? document.getElementById('ch-settings-modal') : null);
        return Boolean(modal && modal.style?.display !== 'none' && modal.hidden !== true);
    }

    /**
     * @param {unknown} names
     */
    _markWorldListUpdated(names) {
        if (Array.isArray(names)) {
            const sig = names.join('\x00');
            if (this._worldListSigKnown && sig === this._lastWorldListSig) return;
            this._lastWorldListSig = sig;
            this._worldListSigKnown = true;
        }
        this._worldListDirty = true;
        if (this._isChatu8ModalOpen()) {
            this._scheduleChatu8WorldSync();
        }
    }

    _attachWorldSyncEvents() {
        if (this._worldSyncEventsAttached) return;
        try {
            const ctx = globalThis.SillyTavern?.getContext?.();
            if (!ctx?.eventSource || !ctx?.eventTypes || typeof ctx.eventSource.on !== 'function') return;
            const { eventSource, eventTypes } = ctx;
            /** @type {Array<[string, (...args: any[]) => void]>} */
            const bindings = [];
            const onChatOrCharChanged = () => {
                if (this._isChatu8Stashed) {
                    this._chatChangeDirtyWhileStashed = true;
                }
            };
            const onWorldInfoUpdated = (bookName) => {
                this._seedWorldListSig();
                if (
                    typeof bookName === 'string' &&
                    bookName &&
                    (!this._lastWorldListSig || !this._lastWorldListSig.split('\x00').includes(bookName))
                ) {
                    this._lastWorldListSig = this._lastWorldListSig
                        ? `${this._lastWorldListSig}\x00${bookName}`
                        : bookName;
                    this._worldListSigKnown = true;
                    this._worldListDirty = true;
                    if (this._isChatu8ModalOpen()) {
                        this._scheduleChatu8WorldSync();
                    }
                }
            };
            if (eventTypes.CHAT_CHANGED) bindings.push([eventTypes.CHAT_CHANGED, onChatOrCharChanged]);
            if (eventTypes.CHARACTER_CHANGED) bindings.push([eventTypes.CHARACTER_CHANGED, onChatOrCharChanged]);
            if (eventTypes.WORLDINFO_UPDATED) bindings.push([eventTypes.WORLDINFO_UPDATED, onWorldInfoUpdated]);
            if (bindings.length === 0) return;
            this._worldSyncEventsAttached = true;
            for (const [ev, handler] of bindings) eventSource.on(ev, handler);
            this._cleanups.push(() => {
                for (const [ev, handler] of bindings) {
                    try {
                        if (typeof eventSource.removeListener === 'function') {
                            eventSource.removeListener(ev, handler);
                        } else if (typeof eventSource.off === 'function') {
                            eventSource.off(ev, handler);
                        }
                    } catch {}
                }
                this._worldSyncEventsAttached = false;
            });
        } catch {}
    }

    _flushChatu8WorldSyncNow() {
        const modal = this._modalRef || (typeof document !== 'undefined' ? document.getElementById('ch-settings-modal') : null);
        if (!modal || this._isChatu8Stashed) return false;
        const needWorldList = this._worldListDirty;
        const needDnaChatSync = this._chatChangeDirtyWhileStashed;
        if (!needWorldList && !needDnaChatSync) return false;
        this._worldListDirty = false;
        this._chatChangeDirtyWhileStashed = false;
        /** @param {string} sel */
        const safeClick = (sel) => {
            try {
                const el = /** @type {any} */ (modal.querySelector?.(sel));
                if (!el || el.disabled === true || typeof el.click !== 'function') return;
                el.click();
            } catch {}
        };
        if (needWorldList) {
            safeClick('#ch-send-data-refresh-worlds');
            safeClick('#ch-kb2-refresh-worlds');
        }
        if (needWorldList || needDnaChatSync) {
            safeClick('#dna-tab [data-dna="genReload"]');
            safeClick('#dna-tab [data-dna="sendReload"]');
        }
        return true;
    }

    _scheduleChatu8WorldSync(delayMs = 60) {
        if (this._worldSyncTimer) clearTimeout(this._worldSyncTimer);
        this._worldSyncTimer = setTimeout(() => {
            this._worldSyncTimer = null;
            this._flushChatu8WorldSyncNow();
        }, delayMs);
    }

    _hydrateChatu8Sync() {
        this._openingGraceUntil = Date.now() + 600;
        if (this._restashTimer) {
            clearTimeout(this._restashTimer);
            this._restashTimer = null;
        }
        const root = document.getElementById('st-chatu8-settings');
        const modal = this._modalRef || document.getElementById('ch-settings-modal');
        if (root && root.classList.contains(QUARANTINE_CLASS)) root.classList.remove(QUARANTINE_CLASS);
        if (modal && modal.classList.contains(QUARANTINE_CLASS)) modal.classList.remove(QUARANTINE_CLASS);
        if (!this._isChatu8Stashed || !this._modalRef || !this._modalFrag) {
            if (!this._isChatu8Stashed && modal && (this._worldListDirty || this._chatChangeDirtyWhileStashed)) {
                this._scheduleChatu8WorldSync(60);
            }
            return false;
        }
        restoreElementChildren(this._modalRef, this._modalFrag);
        this._isChatu8Stashed = false;
        this.stats.chatu8HydrateCount++;
        if (this._worldListDirty || this._chatChangeDirtyWhileStashed) {
            this._scheduleChatu8WorldSync(60);
        }
        return true;
    }

    _stashChatu8IfClosed() {
        if (!this._lazyInstalled || globalThis.__ST_V9_DISABLE_LAZY_DOM__ === true) return false;
        if (Date.now() < this._openingGraceUntil) return false;
        const modal = this._modalRef || document.getElementById('ch-settings-modal');
        if (!modal || this._isChatu8Stashed) return false;
        const hidden = modal.style.display === 'none' || modal.hidden === true;
        if (!hidden || modal.childNodes.length === 0) return false;
        const root = document.getElementById('st-chatu8-settings');
        if (root && root.querySelector('.st-chatu8-confirm-backdrop')) return false;
        this._modalRef = modal;
        this._modalFrag ||= document.createDocumentFragment();
        this._seedWorldListSig();
        this.stats.chatu8StashedNodes = stashElementChildren(modal, this._modalFrag);
        this._isChatu8Stashed = true;
        this.stats.chatu8RestashCount++;
        return true;
    }

    _scheduleChatu8Restash(delayMs = 600) {
        if (this._restashTimer) clearTimeout(this._restashTimer);
        this._restashTimer = setTimeout(() => {
            this._restashTimer = null;
            this._stashChatu8IfClosed();
        }, delayMs);
    }

    _attachModal(modalEl, wrapEl) {
        if (wrapEl && wrapEl.classList.contains(QUARANTINE_CLASS)) {
            wrapEl.classList.remove(QUARANTINE_CLASS);
        }
        if (this._chatu8Obs) {
            this._chatu8Obs.disconnect();
            this._chatu8Obs = null;
        }
        if (this._bodyObserver) {
            this._bodyObserver.disconnect();
            this._bodyObserver = null;
        }
        this._seedWorldListSig();
        this._attachWorldSyncEvents();
        if (!modalEl || this._modalObs || typeof MutationObserver === 'undefined') return;
        this._modalRef = modalEl;
        this._modalObs = new MutationObserver(() => {
            if (this._quarantineInstalled) {
                const chatu8 = document.getElementById('st-chatu8-settings');
                if (chatu8 && chatu8.classList.contains(QUARANTINE_CLASS)) {
                    chatu8.classList.remove(QUARANTINE_CLASS);
                }
                const shouldQ = Date.now() >= this._openingGraceUntil && classifyQuarantineState(modalEl);
                if (!shouldQ) {
                    if (modalEl.classList.contains(QUARANTINE_CLASS)) modalEl.classList.remove(QUARANTINE_CLASS);
                } else {
                    this._scheduleChatu8();
                }
            }
            if (this._lazyInstalled) {
                const hidden = modalEl.style.display === 'none' || modalEl.hidden === true;
                if (!hidden) {
                    if (this._isChatu8Stashed) {
                        this._hydrateChatu8Sync();
                    } else if (this._worldListDirty || this._chatChangeDirtyWhileStashed) {
                        this._scheduleChatu8WorldSync(60);
                    }
                } else if (!this._isChatu8Stashed && modalEl.childNodes.length > 0 && Date.now() >= this._openingGraceUntil) {
                    this._scheduleChatu8Restash(600);
                }
            }
        });
        this._modalObs.observe(modalEl, { attributes: true, subtree: false, attributeFilter: ['class', 'style', 'hidden'] });
        if (this._quarantineInstalled) this._scheduleChatu8();
    }

    _attachChatu8(el) {
        if (!el) return;
        if (el.classList.contains(QUARANTINE_CLASS)) {
            el.classList.remove(QUARANTINE_CLASS);
        }
        const existingModal = document.getElementById('ch-settings-modal');
        if (existingModal) {
            this._attachModal(existingModal, el);
            return;
        }
        if (this._chatu8Obs || typeof MutationObserver === 'undefined') return;
        this._chatu8Obs = new MutationObserver(() => {
            const modalEl = document.getElementById('ch-settings-modal');
            if (modalEl) this._attachModal(modalEl, el);
            if (this._quarantineInstalled) this._scheduleChatu8();
        });
        this._chatu8Obs.observe(el, { childList: true, subtree: true });
        if (this._quarantineInstalled) this._scheduleChatu8();
    }

    _ensureChatu8Observers() {
        const bodyObsTarget = document.body || document.documentElement;
        if (!bodyObsTarget || typeof MutationObserver === 'undefined') return;
        const existingChatu8 = document.getElementById('st-chatu8-settings');
        if (existingChatu8) {
            this._attachChatu8(existingChatu8);
        } else {
            const existingModal = document.getElementById('ch-settings-modal');
            if (existingModal) this._attachModal(existingModal, null);
        }
        if (!this._bodyObserver) {
            this._bodyObserver = new MutationObserver(() => {
                const found = document.getElementById('st-chatu8-settings');
                if (found) this._attachChatu8(found);
            });
            this._bodyObserver.observe(bodyObsTarget, { childList: true, subtree: false });
        }
    }

    _dehydrateClosedDrawerSelects() {
        if (!this._lazyInstalled || globalThis.__ST_V9_DISABLE_LAZY_DOM__ === true) return;
            const selects = /** @type {NodeListOf<HTMLSelectElement>} */ (document.querySelectorAll('#top-settings-holder .drawer-content.closedDrawer select'));
            for (let i = 0; i < selects.length; i++) {
                const sel = selects[i];
                if (this._selectStashes.has(sel) || !shouldDehydrateSelect(sel)) continue;
                const stash = dehydrateSelectOptions(sel);
                if (!stash) continue;
                this._selectStashes.set(sel, stash);
                this.stats.dehydratedSelects++;
                this.stats.dehydratedOptions += stash.removedCount;
                const rehydrateThis = () => {
                    const st = this._selectStashes.get(sel);
                    if (!st) return;
                    this._selectStashes.delete(sel);
                    rehydrateSelectOptions(sel, st);
                    this.stats.rehydratedSelects++;
                };
                const valueDesc = typeof HTMLSelectElement !== 'undefined'
                    ? Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')
                    : null;
                if (valueDesc && valueDesc.get && valueDesc.set) {
                    const origGet = valueDesc.get;
                    const origSet = valueDesc.set;
                    try {
                        Object.defineProperty(sel, 'value', {
                            configurable: true,
                            enumerable: true,
                            get() {
                                return origGet.call(this);
                            },
                            set(nextVal) {
                                rehydrateThis();
                                origSet.call(this, nextVal);
                            },
                        });
                    } catch {}
                }
            sel.addEventListener('pointerdown', rehydrateThis, { once: true, capture: true });
            sel.addEventListener('focus', rehydrateThis, { once: true, capture: true });
            sel.addEventListener('keydown', rehydrateThis, { once: true, capture: true });
        }
    }

    /**
     * @param {string} fnName
     */
    _wrapGlobalFn(fnName) {
        try {
            let currentFn = typeof (/** @type {any} */ (window))[fnName] === 'function' ? (/** @type {any} */ (window))[fnName] : undefined;
            /**
             * @param {any} fn
             * @returns {any}
             */
            const wrap = (fn) => {
                if (typeof fn !== 'function' || fn.__stV9HydrateWrapped) return fn;
                const self = this;
                /**
                 * @this {any}
                 * @param {...any} args
                 */
                const wrapped = function (...args) {
                    self._hydrateChatu8Sync();
                    return fn.apply(this, args);
                };
                wrapped.__stV9HydrateWrapped = true;
                return wrapped;
            };
            if (currentFn) currentFn = wrap(currentFn);
            const desc = Object.getOwnPropertyDescriptor(window, fnName);
            if (!desc || desc.configurable !== false) {
                Object.defineProperty(window, fnName, {
                    configurable: true,
                    enumerable: true,
                    get: () => currentFn,
                    set: (fn) => {
                        currentFn = wrap(fn);
                    },
                });
            }
        } catch {}
    }

    installQuarantine() {
        if (typeof document === 'undefined' || this._quarantineInstalled) return false;
        this._quarantineInstalled = true;
        if (globalThis.__ST_V8_DISABLE_DOM_QUARANTINE__ === true) return false;

        this._ensureQuarantineStyle();
        if (globalThis.__ST_V9_COMPAT_MODE__ !== true) {
            this.neutralizeBodyHasRules();
            this._ensureHeadSheetObserver();
            this._ensureBodyHasObservers();
        }
        if (typeof window !== 'undefined' && typeof window.addEventListener === 'function' && document.readyState !== 'complete') {
            const onWinLoad = () => {
                if (globalThis.__ST_V9_COMPAT_MODE__ === true) return;
                this.neutralizeBodyHasRules();
                this._ensureBodyHasObservers();
                this._syncBodyHasClasses();
            };
            window.addEventListener('load', onWinLoad, { once: true });
            this._cleanups.push(() => { try { window.removeEventListener?.('load', onWinLoad); } catch {} });
        }

        this._ensureHolderObserver();
        this._ensureChatu8Observers();
        this._scheduleDrawers();
        this._scheduleChatu8();
        return true;
    }

    installLazyDom() {
        if (typeof window === 'undefined' || typeof document === 'undefined' || this._lazyInstalled) return false;
        this._lazyInstalled = true;
        if (globalThis.__ST_V9_DISABLE_LAZY_DOM__ === true) return false;

        this._wrapGlobalFn('showChatuSettingsPanel');
        this._wrapGlobalFn('loadSilterTavernChatu8Settings');
        this._wrapGlobalFn('refreshNovelaiProfileSelect');
        this._wrapGlobalFn('refreshComfyuiProfileSelect');
        this._wrapGlobalFn('refreshRunninghubProfileSelect');

        if (typeof document.addEventListener === 'function') {
            const onPreOpenTrigger = (ev) => {
                const target = ev.target;
                if (target && typeof target.closest === 'function' && target.closest(CHATU8_TRIGGER_SEL)) {
                    this._hydrateChatu8Sync();
                }
            };
            document.addEventListener('pointerdown', onPreOpenTrigger, true);
            document.addEventListener('click', onPreOpenTrigger, true);
            this._cleanups.push(() => {
                document.removeEventListener('pointerdown', onPreOpenTrigger, true);
                document.removeEventListener('click', onPreOpenTrigger, true);
            });
        }

        this._ensureHolderObserver();
        this._ensureChatu8Observers();
        this._seedWorldListSig();
        this._attachWorldSyncEvents();
        if (typeof window.addEventListener === 'function') {
            const onWorldListUpdated = (ev) => {
                this._markWorldListUpdated(ev?.detail?.worldNames);
            };
            window.addEventListener('st-worldinfo-list-updated', onWorldListUpdated);
            this._cleanups.push(() => {
                try { window.removeEventListener?.('st-worldinfo-list-updated', onWorldListUpdated); } catch {}
            });
        }

        let attempts = 0;
        const pollBootReady = () => {
            attempts++;
            const modal = document.getElementById('ch-settings-modal');
            if (modal) {
                const wrap = document.getElementById('st-chatu8-settings');
                this._attachModal(modal, wrap);
            }
            if (modal && typeof window.showChatuSettingsPanel === 'function' && modal.style.display === 'none' && modal.childNodes.length > 0) {
                this._bootDeferTimer = setTimeout(() => {
                    this._bootDeferTimer = null;
                    this._stashChatu8IfClosed();
                    this._dehydrateClosedDrawerSelects();
                }, 600);
                this._bootPollTimer = null;
                return;
            }
            if (attempts < 40) {
                this._bootPollTimer = setTimeout(pollBootReady, 250);
            } else {
                this._bootPollTimer = null;
                this._bootDeferTimer = setTimeout(() => {
                    this._bootDeferTimer = null;
                    this._dehydrateClosedDrawerSelects();
                }, 500);
            }
        };
        this._bootPollTimer = setTimeout(pollBootReady, 250);

        if (this._exposeGlobals) {
            globalThis.__ST_V9_RESTORE_ALL_LAZY_DOM__ = () => this.restoreAll();
        }
        return true;
    }

    restoreAll() {
        if (this._bootPollTimer) {
            clearTimeout(this._bootPollTimer);
            this._bootPollTimer = null;
        }
        if (this._bootDeferTimer) {
            clearTimeout(this._bootDeferTimer);
            this._bootDeferTimer = null;
        }
        this._hydrateChatu8Sync();
        for (const [sel, st] of Array.from(this._selectStashes.entries())) {
            this._selectStashes.delete(sel);
            rehydrateSelectOptions(sel, st);
            this.stats.rehydratedSelects++;
        }
    }

    destroy() {
        this.restoreAll();
        if (this._restashTimer) {
            clearTimeout(this._restashTimer);
            this._restashTimer = null;
        }
        if (this._worldSyncTimer) {
            clearTimeout(this._worldSyncTimer);
            this._worldSyncTimer = null;
        }
        this._worldListDirty = false;
        this._chatChangeDirtyWhileStashed = false;
        this._lastWorldListSig = '';
        this._worldListSigKnown = false;
        for (const obsName of ['_holderObserver', '_bodyObserver', '_headSheetObserver', '_customStyleObserver', '_thBodyObserver', '_movingDivsObserver', '_chatu8Obs', '_modalObs']) {
            if (this[obsName]) {
                try { this[obsName].disconnect(); } catch {}
                this[obsName] = null;
            }
        }
        this._customStyleEl = null;
        this._themeEventsAttached = false;
        this._worldSyncEventsAttached = false;
        for (const fn of this._cleanups.splice(0)) {
            try { fn(); } catch {}
        }
        this._quarantineInstalled = false;
        this._lazyInstalled = false;
    }
}

/**
 * @param {{ exposeGlobals?: boolean }} [options]
 * @returns {ClosedDomLifecycle}
 */
export function createClosedDomLifecycle(options = {}) {
    return new ClosedDomLifecycle(options);
}

const defaultLifecycle = new ClosedDomLifecycle({ exposeGlobals: true });

/**
 * @returns {boolean}
 */
export function installDomQuarantine() {
    return defaultLifecycle.installQuarantine();
}

/**
 * @returns {boolean}
 */
export function installV9LazyDom() {
    return defaultLifecycle.installLazyDom();
}

/**
 * @returns {boolean}
 */
export function installClosedDomLifecycle() {
    const q = defaultLifecycle.installQuarantine();
    const l = defaultLifecycle.installLazyDom();
    return q || l;
}

// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */

export const CONTROL_CENTER_TAB_IDS = Object.freeze([
    'overview',
    'dock',
    'mobile',
    'render',
    'ram',
    'advanced',
]);

const SVG_LIGHTNING = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>';
const SVG_CLOSE = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>';
const SVG_ACTIVITY = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/></svg>';
const SVG_PALETTE = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="13.5" cy="6.5" r=".8"/><circle cx="17.5" cy="10.5" r=".8"/><circle cx="8.5" cy="7.5" r=".8"/><circle cx="6.5" cy="12.5" r=".8"/><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.9 0 1.6-.7 1.6-1.6 0-.4-.2-.8-.4-1.1-.3-.3-.4-.7-.4-1.1 0-.9.7-1.6 1.6-1.6H16c3.3 0 6-2.7 6-6 0-4.9-4.5-8.6-10-8.6z"/></svg>';

const HEALTH_TONE_CLASSES = ['is-ok', 'is-warn', 'is-danger', 'is-idle'];

/**
 * @typedef {{
 *   id: string,
 *   label: string,
 *   shortLabel?: string,
 *   iconSvg: string,
 *   html: string,
 * }} ControlCenterTabSpec
 *
 * @typedef {{
 *   doc?: any,
 *   win?: any,
 *   version?: string,
 *   tabs: ControlCenterTabSpec[],
 *   onTabActivate?: ((tabId: string, meta: { firstActivation: boolean }) => void) | null,
 *   onQuickDiagClick?: (() => void) | null,
 *   onThemeClick?: (() => void) | null,
 *   onOpenChange?: ((isOpen: boolean) => void) | null,
 * }} ControlCenterOptions
 *
 * @typedef {{
 *   open: (tabId?: string, openerEl?: any) => void,
 *   close: () => void,
 *   setActiveTab: (tabId: string, opts?: { focusTab?: boolean }) => boolean,
 *   getActiveTab: () => string,
 *   isOpen: () => boolean,
 *   updateHealthBadge: (info: { score: number | null, stale?: boolean } | null) => void,
 *   updateTabBadge: (tabId: string, text: string) => void,
 *   getRoot: () => any,
 *   destroy: () => void,
 * }} ControlCenterController
 */

/**
 * @param {any} el
 * @param {string} name
 * @param {string} value
 */
function safeSetAttr(el, name, value) {
    try {
        if (typeof el?.setAttribute === 'function') {
            el.setAttribute(name, String(value));
        }
    } catch {}
}

/**
 * @param {any} el
 * @param {string} name
 * @returns {string | null}
 */
function safeGetAttr(el, name) {
    try {
        if (typeof el?.getAttribute === 'function') {
            return el.getAttribute(name);
        }
    } catch {}
    return null;
}

/**
 * @param {any} el
 * @param {string} name
 * @returns {boolean}
 */
function safeHasAttr(el, name) {
    try {
        if (typeof el?.hasAttribute === 'function') {
            return Boolean(el.hasAttribute(name));
        }
    } catch {}
    return safeGetAttr(el, name) !== null;
}

/**
 * @param {any} el
 * @param {string} name
 */
function safeRemoveAttr(el, name) {
    try {
        if (typeof el?.removeAttribute === 'function') {
            el.removeAttribute(name);
        }
    } catch {}
}

/**
 * @param {any} el
 * @param {boolean} hidden
 */
function safeSetHidden(el, hidden) {
    if (!el) return;
    const flag = Boolean(hidden);
    try {
        el.hidden = flag;
    } catch {}
    if (flag) safeSetAttr(el, 'hidden', '');
    else safeRemoveAttr(el, 'hidden');
}

/**
 * @param {any} el
 * @param {string} cls
 */
function safeClassAdd(el, cls) {
    try {
        if (typeof el?.classList?.add === 'function') {
            el.classList.add(cls);
        }
    } catch {}
}

/**
 * @param {any} el
 * @param {string} cls
 */
function safeClassRemove(el, cls) {
    try {
        if (typeof el?.classList?.remove === 'function') {
            el.classList.remove(cls);
        }
    } catch {}
}

/**
 * @param {any} parent
 * @param {any} child
 */
function safeAppend(parent, child) {
    try {
        if (parent && child && typeof parent.appendChild === 'function') {
            parent.appendChild(child);
        }
    } catch {}
}

/**
 * @param {any} el
 */
function safeRemoveElement(el) {
    if (!el) return;
    try {
        if (typeof el.remove === 'function') {
            el.remove();
            return;
        }
        if (el.parentNode && typeof el.parentNode.removeChild === 'function') {
            el.parentNode.removeChild(el);
        }
    } catch {}
}

/**
 * @param {any} el
 */
function safeFocus(el) {
    try {
        if (el && typeof el.focus === 'function') {
            el.focus();
        }
    } catch {}
}

/**
 * @param {any} el
 * @returns {boolean}
 */
function isNodeHiddenOrDisabled(el) {
    if (!el) return true;
    if (el.hidden === true || safeHasAttr(el, 'hidden')) return true;
    if (safeGetAttr(el, 'aria-hidden') === 'true') return true;
    const display = el.style?.getPropertyValue?.('display') || el.style?.display || '';
    const visibility = el.style?.getPropertyValue?.('visibility') || el.style?.visibility || '';
    if (display === 'none' || visibility === 'hidden') return true;
    return false;
}

/**
 * @param {any} el
 * @returns {boolean}
 */
function isFocusableElement(el) {
    if (!el || el.disabled === true || safeHasAttr(el, 'disabled')) return false;
    const rawTabIdx = safeGetAttr(el, 'tabindex');
    if (rawTabIdx === '-1' || el.tabIndex === -1) return false;
    const tag = String(el.tagName || '').toUpperCase();
    if (tag === 'BUTTON' || tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return true;
    if (tag === 'A' && (safeHasAttr(el, 'href') || typeof el.href === 'string')) return true;
    if (rawTabIdx !== null && rawTabIdx !== '' && Number.isFinite(Number(rawTabIdx))) return true;
    return false;
}

/**
 * @param {any} root
 * @returns {any[]}
 */
function collectVisibleFocusables(root) {
    /** @type {any[]} */
    const result = [];
    if (!root) return result;
    /** @param {any} node */
    const walk = (node) => {
        const children = node?.children;
        if (!children || typeof children.length !== 'number') return;
        for (let i = 0; i < children.length; i++) {
            const child = children[i];
            if (!child || isNodeHiddenOrDisabled(child)) continue;
            if (isFocusableElement(child)) result.push(child);
            walk(child);
        }
    };
    walk(root);
    return result;
}

/**
 * @param {string | undefined} raw
 * @returns {string}
 */
function formatVersionLabel(raw) {
    const trimmed = String(raw || '').trim();
    if (!trimmed) return '';
    return trimmed.startsWith('v') ? trimmed : `v${trimmed}`;
}

/**
 * @param {ControlCenterOptions} [opts]
 * @returns {ControlCenterController}
 */
export function createControlCenterShell(opts) {
    const options = opts || { tabs: [] };
    const doc = options.doc !== undefined
        ? options.doc
        : (typeof document !== 'undefined' ? document : null);
    const tabs = Array.isArray(options.tabs) ? options.tabs.filter((t) => t && typeof t.id === 'string' && t.id) : [];
    const onTabActivate = typeof options.onTabActivate === 'function' ? options.onTabActivate : null;
    const onQuickDiagClick = typeof options.onQuickDiagClick === 'function' ? options.onQuickDiagClick : null;
    const onThemeClick = typeof options.onThemeClick === 'function' ? options.onThemeClick : null;
    const onOpenChange = typeof options.onOpenChange === 'function' ? options.onOpenChange : null;

    let activeTabId = tabs[0]?.id || '';
    let isOpenState = false;
    let destroyed = false;
    /** @type {any} */
    let lastOpenerEl = null;
    /** @type {Set<string>} */
    const activatedTabIds = new Set();

    /** @type {any} */
    let backdropEl = null;
    /** @type {any} */
    let modalEl = null;
    /** @type {any} */
    let healthBadgeEl = null;
    /** @type {any} */
    let quickDiagBtn = null;
    /** @type {any} */
    let closeBtn = null;
    /** @type {any} */
    let tablistEl = null;

    /** @type {Map<string, { tabBtn: any, badgeEl: any, panelEl: any }>} */
    const tabDomMap = new Map();
    /** @type {Array<{ target: any, type: string, fn: Function }>} */
    const persistentListeners = [];
    let docKeydownAttached = false;

    /**
     * @param {any} target
     * @param {string} type
     * @param {Function} fn
     */
    function bindPersistentListener(target, type, fn) {
        if (!target || typeof target.addEventListener !== 'function') return;
        target.addEventListener(type, fn);
        persistentListeners.push({ target, type, fn });
    }

    /**
     * @param {any} node
     * @returns {boolean}
     */
    function isInsideBackdrop(node) {
        let cur = node;
        let depth = 0;
        while (cur && depth < 64) {
            if (cur === backdropEl) return true;
            cur = cur.parentNode || cur.parentElement || null;
            depth++;
        }
        return false;
    }

    /**
     * @param {any} ev
     */
    function handleDocKeydown(ev) {
        if (!isOpenState || destroyed) return;
        const key = ev?.key;
        if (key === 'Escape') {
            ev?.preventDefault?.();
            ev?.stopPropagation?.();
            close();
            return;
        }
        if (key === 'Tab' && modalEl) {
            const focusables = collectVisibleFocusables(modalEl);
            if (focusables.length === 0) {
                ev?.preventDefault?.();
                return;
            }
            const curEl = doc?.activeElement || null;
            const idx = focusables.indexOf(curEl);
            if (ev?.shiftKey) {
                if (idx <= 0) {
                    ev?.preventDefault?.();
                    safeFocus(focusables[focusables.length - 1]);
                }
            } else if (idx === -1 || idx === focusables.length - 1) {
                ev?.preventDefault?.();
                safeFocus(focusables[0]);
            }
        }
    }

    function attachDocKeydown() {
        if (docKeydownAttached || !doc || typeof doc.addEventListener !== 'function') return;
        doc.addEventListener('keydown', handleDocKeydown);
        docKeydownAttached = true;
    }

    function detachDocKeydown() {
        if (!docKeydownAttached || !doc || typeof doc.removeEventListener !== 'function') return;
        doc.removeEventListener('keydown', handleDocKeydown);
        docKeydownAttached = false;
    }

    /**
     * @param {any} ev
     */
    function handleTablistKeydown(ev) {
        if (tabs.length === 0) return;
        const key = ev?.key;
        let delta = 0;
        let targetIdx = -1;
        if (key === 'ArrowRight' || key === 'ArrowDown') delta = 1;
        else if (key === 'ArrowLeft' || key === 'ArrowUp') delta = -1;
        else if (key === 'Home') targetIdx = 0;
        else if (key === 'End') targetIdx = tabs.length - 1;
        else return;

        ev?.preventDefault?.();
        if (targetIdx < 0) {
            const targetTabId = safeGetAttr(ev?.target, 'data-tab-id') || activeTabId;
            const curIdx = tabs.findIndex((t) => t.id === targetTabId);
            const baseIdx = curIdx >= 0 ? curIdx : 0;
            targetIdx = (baseIdx + delta + tabs.length) % tabs.length;
        }
        const nextTab = tabs[targetIdx];
        if (nextTab) {
            setActiveTab(nextTab.id, { focusTab: true });
        }
    }

    function mountDom() {
        if (!doc?.body || typeof doc.body.appendChild !== 'function' || typeof doc.createElement !== 'function') {
            return;
        }

        const existing = doc.getElementById?.('st_sb_center_backdrop')
            || doc.body.querySelector?.('#st_sb_center_backdrop')
            || null;
        if (existing) {
            safeRemoveElement(existing);
        }

        backdropEl = doc.createElement('div');
        backdropEl.id = 'st_sb_center_backdrop';
        backdropEl.className = 'st-cc-backdrop';
        safeSetAttr(backdropEl, 'role', 'presentation');
        safeSetAttr(backdropEl, 'data-open', '0');
        safeSetHidden(backdropEl, true);

        modalEl = doc.createElement('div');
        modalEl.className = 'st-cc-modal';
        safeSetAttr(modalEl, 'role', 'dialog');
        safeSetAttr(modalEl, 'aria-modal', 'true');
        safeSetAttr(modalEl, 'aria-labelledby', 'st_sb_cc_title');
        safeSetAttr(modalEl, 'data-st-layout', 'bento');

        const headerEl = doc.createElement('header');
        headerEl.className = 'st-cc-header';

        const brandEl = doc.createElement('div');
        brandEl.className = 'st-cc-brand';

        const brandIconEl = doc.createElement('span');
        brandIconEl.className = 'st-cc-brand-icon';
        safeSetAttr(brandIconEl, 'aria-hidden', 'true');
        brandIconEl.innerHTML = SVG_LIGHTNING;
        safeAppend(brandEl, brandIconEl);

        const titleEl = doc.createElement('h2');
        titleEl.id = 'st_sb_cc_title';
        titleEl.className = 'st-cc-title';
        titleEl.textContent = 'Trung Tâm ST-LagFix';
        safeAppend(brandEl, titleEl);

        const versionEl = doc.createElement('span');
        versionEl.id = 'st_sb_cc_version';
        versionEl.className = 'st-cc-version';
        versionEl.textContent = formatVersionLabel(options.version);
        safeAppend(brandEl, versionEl);

        safeAppend(headerEl, brandEl);

        const actionsEl = doc.createElement('div');
        actionsEl.className = 'st-cc-header-actions';

        healthBadgeEl = doc.createElement('span');
        healthBadgeEl.id = 'st_sb_cc_health_badge';
        healthBadgeEl.className = 'st-cc-health-badge is-idle';
        healthBadgeEl.textContent = 'Chưa đo';
        safeAppend(actionsEl, healthBadgeEl);

        quickDiagBtn = doc.createElement('button');
        quickDiagBtn.id = 'st_sb_cc_quick_diag';
        quickDiagBtn.className = 'st-cc-btn-ghost';
        safeSetAttr(quickDiagBtn, 'type', 'button');
        safeSetAttr(quickDiagBtn, 'title', 'Chạy Chẩn Đoán Tổng Thể Trình Duyệt (1-Click)');
        const quickDiagIconEl = doc.createElement('span');
        quickDiagIconEl.className = 'st-cc-btn-icon';
        safeSetAttr(quickDiagIconEl, 'aria-hidden', 'true');
        quickDiagIconEl.innerHTML = SVG_ACTIVITY;
        const quickDiagLabelEl = doc.createElement('span');
        quickDiagLabelEl.textContent = 'Chẩn đoán';
        safeAppend(quickDiagBtn, quickDiagIconEl);
        safeAppend(quickDiagBtn, quickDiagLabelEl);
        safeAppend(actionsEl, quickDiagBtn);

        /** @type {any} */
        let themeBtn = null;
        if (onThemeClick) {
            themeBtn = doc.createElement('button');
            themeBtn.id = 'st_sb_cc_theme_btn';
            themeBtn.className = 'st-cc-btn-ghost st-cc-theme-shortcut';
            safeSetAttr(themeBtn, 'type', 'button');
            safeSetAttr(themeBtn, 'title', 'Tùy chỉnh bảng màu Trung Tâm & viền nút thu gọn');
            const themeIconEl = doc.createElement('span');
            themeIconEl.className = 'st-cc-btn-icon';
            safeSetAttr(themeIconEl, 'aria-hidden', 'true');
            themeIconEl.innerHTML = SVG_PALETTE;
            const themeLabelEl = doc.createElement('span');
            themeLabelEl.textContent = 'Giao diện';
            safeAppend(themeBtn, themeIconEl);
            safeAppend(themeBtn, themeLabelEl);
            safeAppend(actionsEl, themeBtn);
        }

        closeBtn = doc.createElement('button');
        closeBtn.id = 'st_sb_cc_close';
        closeBtn.className = 'st-cc-close-btn';
        safeSetAttr(closeBtn, 'type', 'button');
        safeSetAttr(closeBtn, 'aria-label', 'Đóng Trung Tâm ST-LagFix');
        closeBtn.innerHTML = SVG_CLOSE;
        safeAppend(actionsEl, closeBtn);

        safeAppend(headerEl, actionsEl);
        safeAppend(modalEl, headerEl);

        const bodyEl = doc.createElement('div');
        bodyEl.className = 'st-cc-body';

        const railEl = doc.createElement('nav');
        railEl.className = 'st-cc-rail';

        tablistEl = doc.createElement('div');
        tablistEl.className = 'st-cc-tablist';
        safeSetAttr(tablistEl, 'role', 'tablist');
        safeSetAttr(tablistEl, 'aria-label', 'Nhóm tùy chọn ST-LagFix');
        safeAppend(railEl, tablistEl);

        const railFooterEl = doc.createElement('div');
        railFooterEl.className = 'st-cc-rail-footer';
        railFooterEl.textContent = '100% cục bộ • Không sửa prompt';
        safeAppend(railEl, railFooterEl);

        const panelsEl = doc.createElement('div');
        panelsEl.className = 'st-cc-panels';

        for (const tab of tabs) {
            const isActive = tab.id === activeTabId;

            const tabBtn = doc.createElement('button');
            tabBtn.id = `st_sb_cc_tab_${tab.id}`;
            tabBtn.className = isActive ? 'st-cc-tab is-active' : 'st-cc-tab';
            safeSetAttr(tabBtn, 'type', 'button');
            safeSetAttr(tabBtn, 'role', 'tab');
            safeSetAttr(tabBtn, 'data-tab-id', tab.id);
            safeSetAttr(tabBtn, 'aria-controls', `st_sb_cc_panel_${tab.id}`);
            safeSetAttr(tabBtn, 'aria-selected', isActive ? 'true' : 'false');
            safeSetAttr(tabBtn, 'tabindex', isActive ? '0' : '-1');
            if (tab.shortLabel) {
                safeSetAttr(tabBtn, 'data-short-label', tab.shortLabel);
            }

            const iconEl = doc.createElement('span');
            iconEl.className = 'st-cc-tab-icon';
            safeSetAttr(iconEl, 'aria-hidden', 'true');
            iconEl.innerHTML = String(tab.iconSvg || '');
            safeAppend(tabBtn, iconEl);

            const labelEl = doc.createElement('span');
            labelEl.className = 'st-cc-tab-label';
            labelEl.textContent = String(tab.label || tab.id);
            safeAppend(tabBtn, labelEl);

            const badgeEl = doc.createElement('span');
            badgeEl.className = 'st-cc-tab-badge';
            safeSetHidden(badgeEl, true);
            safeAppend(tabBtn, badgeEl);

            safeAppend(tablistEl, tabBtn);

            const panelEl = doc.createElement('section');
            panelEl.id = `st_sb_cc_panel_${tab.id}`;
            panelEl.className = isActive ? 'st-cc-panel is-active' : 'st-cc-panel';
            safeSetAttr(panelEl, 'role', 'tabpanel');
            safeSetAttr(panelEl, 'aria-labelledby', `st_sb_cc_tab_${tab.id}`);
            safeSetHidden(panelEl, !isActive);
            panelEl.innerHTML = String(tab.html || '');
            safeAppend(panelsEl, panelEl);

            tabDomMap.set(tab.id, { tabBtn, badgeEl, panelEl });

            bindPersistentListener(tabBtn, 'click', () => {
                setActiveTab(tab.id, { focusTab: false });
            });
        }

        safeAppend(bodyEl, railEl);
        safeAppend(bodyEl, panelsEl);
        safeAppend(modalEl, bodyEl);
        safeAppend(backdropEl, modalEl);
        safeAppend(doc.body, backdropEl);

        bindPersistentListener(tablistEl, 'keydown', handleTablistKeydown);
        bindPersistentListener(closeBtn, 'click', () => {
            close();
        });
        bindPersistentListener(quickDiagBtn, 'click', () => {
            if (isOpenState) setActiveTab('overview');
            else open('overview');
            onQuickDiagClick?.();
        });
        if (themeBtn && onThemeClick) {
            bindPersistentListener(themeBtn, 'click', () => {
                onThemeClick();
            });
        }
        bindPersistentListener(backdropEl, 'click', (/** @type {any} */ ev) => {
            if (ev?.target === backdropEl) {
                close();
            }
        });
    }

    /**
     * @param {string} tabId
     * @param {{ focusTab?: boolean }} [tabOpts]
     * @returns {boolean}
     */
    function setActiveTab(tabId, tabOpts) {
        if (destroyed) return false;
        const target = tabs.find((t) => t.id === tabId);
        if (!target) return false;
        activeTabId = tabId;

        for (const t of tabs) {
            const entry = tabDomMap.get(t.id);
            if (!entry) continue;
            const isActive = t.id === tabId;
            safeSetAttr(entry.tabBtn, 'aria-selected', isActive ? 'true' : 'false');
            safeSetAttr(entry.tabBtn, 'tabindex', isActive ? '0' : '-1');
            if (isActive) {
                safeClassAdd(entry.tabBtn, 'is-active');
                safeClassAdd(entry.panelEl, 'is-active');
                safeSetHidden(entry.panelEl, false);
            } else {
                safeClassRemove(entry.tabBtn, 'is-active');
                safeClassRemove(entry.panelEl, 'is-active');
                safeSetHidden(entry.panelEl, true);
            }
        }

        if (tabOpts?.focusTab) {
            const activeEntry = tabDomMap.get(tabId);
            safeFocus(activeEntry?.tabBtn);
        }

        if (isOpenState) {
            const firstActivation = !activatedTabIds.has(tabId);
            activatedTabIds.add(tabId);
            onTabActivate?.(tabId, { firstActivation });
        }

        return true;
    }

    /**
     * @param {string} [tabId]
     * @param {any} [openerEl]
     */
    function open(tabId, openerEl) {
        if (destroyed) return;
        const targetId = tabId && tabs.some((t) => t.id === tabId)
            ? tabId
            : (activeTabId || tabs[0]?.id || '');

        if (openerEl !== undefined) {
            lastOpenerEl = openerEl || null;
        } else if (!isOpenState) {
            const currentFocus = doc?.activeElement || null;
            lastOpenerEl = currentFocus && !isInsideBackdrop(currentFocus) ? currentFocus : null;
        }

        const wasOpen = isOpenState;
        isOpenState = true;

        if (backdropEl) {
            safeSetHidden(backdropEl, false);
            safeSetAttr(backdropEl, 'data-open', '1');
        }
        safeClassAdd(doc?.body, 'st-cc-open');
        attachDocKeydown();

        if (targetId) {
            setActiveTab(targetId, { focusTab: false });
        }

        if (!wasOpen) {
            onOpenChange?.(true);
        }

        const activeBtn = tabDomMap.get(activeTabId)?.tabBtn;
        if (activeBtn && typeof activeBtn.focus === 'function') {
            safeFocus(activeBtn);
        } else {
            safeFocus(closeBtn);
        }
    }

    function close() {
        if (!isOpenState) return;
        isOpenState = false;

        if (backdropEl) {
            safeSetHidden(backdropEl, true);
            safeSetAttr(backdropEl, 'data-open', '0');
        }
        safeClassRemove(doc?.body, 'st-cc-open');
        detachDocKeydown();
        onOpenChange?.(false);

        const targetFocus = lastOpenerEl;
        lastOpenerEl = null;
        if (targetFocus && targetFocus.isConnected !== false) {
            safeFocus(targetFocus);
        }
    }

    /**
     * @returns {string}
     */
    function getActiveTab() {
        return activeTabId;
    }

    /**
     * @returns {boolean}
     */
    function isOpen() {
        return isOpenState;
    }

    /**
     * @param {{ score: number | null, stale?: boolean } | null} info
     */
    function updateHealthBadge(info) {
        if (!healthBadgeEl) return;
        for (const cls of HEALTH_TONE_CLASSES) {
            safeClassRemove(healthBadgeEl, cls);
        }
        if (!info || info.score == null || !Number.isFinite(Number(info.score))) {
            healthBadgeEl.textContent = 'Chưa đo';
            safeClassAdd(healthBadgeEl, 'is-idle');
            return;
        }
        const score = Math.max(0, Math.min(100, Math.round(Number(info.score))));
        healthBadgeEl.textContent = info.stale ? `${score}/100 (cũ)` : `${score}/100`;
        if (score >= 80) safeClassAdd(healthBadgeEl, 'is-ok');
        else if (score >= 55) safeClassAdd(healthBadgeEl, 'is-warn');
        else safeClassAdd(healthBadgeEl, 'is-danger');
    }

    /**
     * @param {string} tabId
     * @param {string} text
     */
    function updateTabBadge(tabId, text) {
        const entry = tabDomMap.get(tabId);
        if (!entry?.badgeEl) return;
        const trimmed = String(text ?? '').trim();
        entry.badgeEl.textContent = trimmed;
        safeSetHidden(entry.badgeEl, !trimmed);
        if (trimmed === 'REC') safeClassAdd(entry.badgeEl, 'is-rec');
        else safeClassRemove(entry.badgeEl, 'is-rec');
        if (trimmed === 'Tắt') safeClassAdd(entry.badgeEl, 'is-muted');
        else safeClassRemove(entry.badgeEl, 'is-muted');
    }

    /**
     * @returns {any}
     */
    function getRoot() {
        return backdropEl;
    }

    function destroy() {
        if (destroyed) return;
        if (isOpenState) {
            close();
        }
        destroyed = true;
        detachDocKeydown();
        for (const item of persistentListeners) {
            try {
                if (item.target && typeof item.target.removeEventListener === 'function') {
                    item.target.removeEventListener(item.type, item.fn);
                }
            } catch {}
        }
        persistentListeners.length = 0;
        safeRemoveElement(backdropEl);
        backdropEl = null;
        modalEl = null;
        healthBadgeEl = null;
        quickDiagBtn = null;
        closeBtn = null;
        tablistEl = null;
        tabDomMap.clear();
        activatedTabIds.clear();
        lastOpenerEl = null;
    }

    mountDom();

    return {
        open,
        close,
        setActiveTab,
        getActiveTab,
        isOpen,
        updateHealthBadge,
        updateTabBadge,
        getRoot,
        destroy,
    };
}

// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */

import {
    classifyFloatingWidget,
    computeWidgetFingerprint,
    isDenyListedElement,
    matchesCustomExclusionRule,
} from './floating-dock.js';

const MAX_PICKER_HOPS = 12;
const MAX_BLOCKED_ROOT_HOPS = 64;

const BLOCKED_PICKER_ROOT_IDS = new Set([
    'st_sb_dock_picker_root',
    'st_sb_floating_dock',
    'st_sb_center_backdrop',
    'st_sb_lan_qr_modal_backdrop',
]);

const DYNAMIC_PICKER_CLASSES = new Set([
    'active',
    'open',
    'opened',
    'show',
    'shown',
    'visible',
    'hidden',
    'hover',
    'hovered',
    'focus',
    'focused',
    'dragging',
    'dragged',
    'selected',
    'disabled',
    'expanded',
    'collapsed',
    'animating',
    'animated',
    'tucked',
    'untucked',
]);

const PURE_NUMERIC_RE = /^\d+$/;
const HASH_SUFFIX_RE = /[_-][a-f0-9]{6,}$/i;
const NUMERIC_SUFFIX_RE = /[0-9]{6,}$/;
const CSS_ID_UNSAFE_RE = /[:./[\]!()~>+,\s]/;
const CSS_CLASS_UNSAFE_RE = /[:./[\]!()~>+,]/;

const SVG_CROSSHAIR = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="7"/><line x1="12" y1="2" x2="12" y2="5"/><line x1="12" y1="19" x2="12" y2="22"/><line x1="2" y1="12" x2="5" y2="12"/><line x1="19" y1="12" x2="22" y2="12"/></svg>';
const SVG_EYE = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6Z"/><circle cx="12" cy="12" r="2.5"/></svg>';
const SVG_DOCK_TRAY = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>';
const SVG_CANCEL = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>';

const HINT_DEFAULT = 'Chạm vào nút nổi trên màn hình để chọn.';
const HINT_INVALID_TARGET = 'Không phải nút nổi hợp lệ — hãy chạm trực tiếp vào nút nổi.';

/**
 * @typedef {{
 *   left: number,
 *   top: number,
 *   width: number,
 *   height: number,
 * }} PickerRect
 *
 * @typedef {{
 *   el: any,
 *   rect: PickerRect,
 *   label: string,
 *   rule: string,
 *   fingerprint: string,
 * }} PickableFloatingTarget
 *
 * @typedef {{
 *   action: 'exclude' | 'dock',
 *   docked?: boolean,
 *   target: PickableFloatingTarget,
 *   rule: string,
 *   message: string,
 * }} PickerCompletePayload
 *
 * @typedef {{
 *   start: () => void,
 *   stop: (opts?: { cancelled?: boolean }) => void,
 *   isActive: () => boolean,
 *   getLockedTarget: () => PickableFloatingTarget | null,
 *   destroy: () => void,
 * }} DockElementPicker
 */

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
 * @param {string} value
 */
function safeSetAttr(el, name, value) {
    try {
        if (typeof el?.setAttribute === 'function') el.setAttribute(name, value);
    } catch {}
}

/**
 * @param {any} el
 * @returns {string[]}
 */
function getElementClasses(el) {
    const raw = typeof el?.className === 'string'
        ? el.className
        : (typeof el?.className?.baseVal === 'string' ? el.className.baseVal : '');
    if (raw) return raw.trim().split(/\s+/).filter(Boolean);
    const attrCls = safeGetAttr(el, 'class');
    return attrCls ? attrCls.trim().split(/\s+/).filter(Boolean) : [];
}

/**
 * @param {any} el
 * @returns {any}
 */
function getShadowHost(el) {
    if (!el || typeof el !== 'object') return null;
    try {
        if (typeof el.getRootNode === 'function') {
            const root = el.getRootNode();
            if (root && root.nodeType === 11 && root.host) return root.host;
        }
    } catch {}
    let cur = el.parentNode ?? null;
    let steps = 0;
    while (cur && steps < 32) {
        steps++;
        if (cur.nodeType === 11 && cur.host) return cur.host;
        cur = cur.parentNode ?? null;
    }
    return null;
}

/**
 * @param {any} node
 * @returns {any}
 */
function getParentAcrossShadow(node) {
    if (!node || typeof node !== 'object') return null;
    if (node.nodeType === 11 && node.host) return node.host;
    if (node.parentElement) return node.parentElement;
    const pn = node.parentNode ?? null;
    if (pn && pn.nodeType === 11 && pn.host) return pn.host;
    return pn;
}

/**
 * @param {unknown} rawId
 * @returns {boolean}
 */
function isStablePickerId(rawId) {
    const id = String(rawId || '').trim();
    if (!id || CSS_ID_UNSAFE_RE.test(id)) return false;
    if (id.startsWith('st_sb_')) return false;
    if (PURE_NUMERIC_RE.test(id)) return false;
    if (HASH_SUFFIX_RE.test(id) || NUMERIC_SUFFIX_RE.test(id)) return false;
    return true;
}

/**
 * @param {unknown} raw
 * @returns {string}
 */
function normalizeFallbackKeyword(raw) {
    const normalized = String(raw || '').trim().replace(/\s+/g, ' ');
    if (!normalized) return '';
    const clipped = normalized.slice(0, 48).trim();
    return clipped.length >= 2 ? clipped : '';
}

/**
 * @param {any} el
 * @returns {string}
 */
export function deriveSafePickerRule(el) {
    if (!el || typeof el !== 'object') return '';

    const rawId = String(el.id || safeGetAttr(el, 'id') || '').trim();
    if (isStablePickerId(rawId)) {
        return `#${rawId}`;
    }

    const classes = getElementClasses(el);
    for (const cls of classes) {
        const lower = cls.toLowerCase();
        if (
            !lower
            || CSS_CLASS_UNSAFE_RE.test(cls)
            || lower.startsWith('st-')
            || lower.startsWith('is-')
            || DYNAMIC_PICKER_CLASSES.has(lower)
        ) {
            continue;
        }
        return `.${cls}`;
    }

    const shadowHost = getShadowHost(el);
    const hostId = String(shadowHost?.id || safeGetAttr(shadowHost, 'id') || '').trim();
    if (isStablePickerId(hostId)) {
        return `#${hostId}`;
    }

    const fallbackCandidates = [
        safeGetAttr(el, 'title') ?? (typeof el.title === 'string' ? el.title : ''),
        safeGetAttr(el, 'aria-label'),
        el.textContent,
    ];
    for (const candidate of fallbackCandidates) {
        const kw = normalizeFallbackKeyword(candidate);
        if (kw) return kw;
    }

    return '';
}

/**
 * @param {any} cs
 * @param {string} camel
 * @param {string} kebab
 * @returns {string}
 */
function readCssProp(cs, camel, kebab) {
    if (!cs) return '';
    const direct = cs[camel];
    if (typeof direct === 'string' && direct.length > 0) return direct;
    if (typeof cs.getPropertyValue === 'function') {
        const fromFn = cs.getPropertyValue(kebab);
        if (typeof fromFn === 'string' && fromFn.length > 0) return fromFn;
    }
    return '';
}

/**
 * @param {any} el
 * @param {Function | null | undefined} getComputedStyleFn
 * @returns {any}
 */
function safeGetComputedStyle(el, getComputedStyleFn) {
    try {
        if (typeof getComputedStyleFn === 'function') {
            return getComputedStyleFn(el) || {};
        }
    } catch {}
    return {};
}

/**
 * @param {any} el
 * @param {any} body
 * @param {Function | null | undefined} getComputedStyleFn
 * @returns {boolean}
 */
function hasFixedAncestor(el, body, getComputedStyleFn) {
    let cur = getParentAcrossShadow(el);
    let steps = 0;
    while (cur && cur !== body && steps < 16) {
        steps++;
        const tag = String(cur.tagName || '').toUpperCase();
        if (cur.nodeType === 9 || tag === 'BODY' || tag === 'HTML') return false;
        const cs = safeGetComputedStyle(cur, getComputedStyleFn);
        const pos = readCssProp(cs, 'position', 'position');
        if (pos && pos !== 'static') {
            return pos === 'fixed';
        }
        cur = getParentAcrossShadow(cur);
    }
    return false;
}

/**
 * @param {any} el
 * @returns {string}
 */
function resolvePickerLabel(el) {
    const title = String(safeGetAttr(el, 'title') ?? (typeof el?.title === 'string' ? el.title : '')).trim();
    if (title) return title.slice(0, 48);

    const ariaLabel = String(safeGetAttr(el, 'aria-label') || '').trim();
    if (ariaLabel) return ariaLabel.slice(0, 48);

    const text = String(el?.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 28);
    if (text) return text;

    const id = String(el?.id || safeGetAttr(el, 'id') || '').trim();
    if (id) return `#${id}`;

    const shadowHost = getShadowHost(el);
    const hostId = String(shadowHost?.id || safeGetAttr(shadowHost, 'id') || '').trim();
    if (hostId) return `#${hostId}`;

    const firstCls = getElementClasses(el).find((cls) => {
        const lower = cls.toLowerCase();
        return lower && !lower.startsWith('st-') && !lower.startsWith('is-') && !DYNAMIC_PICKER_CLASSES.has(lower);
    });
    if (firstCls) return `.${firstCls}`;

    return 'Nút nổi';
}

/**
 * @param {any} node
 * @param {any} rootEl
 * @returns {boolean}
 */
function isBlockedRootNode(node, rootEl) {
    if (!node || typeof node !== 'object') return false;
    if (rootEl && node === rootEl) return true;
    const id = String(node.id || safeGetAttr(node, 'id') || '').trim();
    return Boolean(id && BLOCKED_PICKER_ROOT_IDS.has(id));
}

/**
 * @param {any} rawTarget
 * @param {any} body
 * @param {any} rootEl
 * @returns {boolean}
 */
function isInsideBlockedRoot(rawTarget, body, rootEl) {
    if (rootEl && (rawTarget === rootEl || rootEl.contains?.(rawTarget))) return true;
    let cur = rawTarget;
    let steps = 0;
    while (cur && steps < MAX_BLOCKED_ROOT_HOPS) {
        steps++;
        if (isBlockedRootNode(cur, rootEl)) return true;
        if (cur === body || cur.nodeType === 9) break;
        const tag = String(cur.tagName || '').toUpperCase();
        if (tag === 'BODY' || tag === 'HTML') break;
        cur = getParentAcrossShadow(cur);
    }
    return false;
}

/**
 * @param {any} rawTarget
 * @param {{
 *   body?: any,
 *   rootEl?: any,
 *   viewportW?: number,
 *   viewportH?: number,
 *   getComputedStyleFn?: Function,
 * }} [opts]
 * @returns {PickableFloatingTarget | null}
 */
export function findPickableFloatingTarget(rawTarget, opts = {}) {
    if (!rawTarget || typeof rawTarget !== 'object') return null;

    const body = opts?.body ?? rawTarget?.ownerDocument?.body ?? null;
    const rootEl = opts?.rootEl ?? null;
    const viewportW = Number(opts?.viewportW) || 1280;
    const viewportH = Number(opts?.viewportH) || 800;
    if (viewportW <= 0 || viewportH <= 0) return null;

    const getComputedStyleFn = typeof opts?.getComputedStyleFn === 'function'
        ? opts.getComputedStyleFn
        : (typeof globalThis.getComputedStyle === 'function' ? globalThis.getComputedStyle : null);
    if (!getComputedStyleFn) return null;

    if (isInsideBlockedRoot(rawTarget, body, rootEl)) return null;

    let cur = rawTarget;
    let hops = 0;
    while (cur && hops <= MAX_PICKER_HOPS) {
        if (cur === body || cur.nodeType === 9) break;
        const tag = String(cur.tagName || '').toUpperCase();
        if (tag === 'BODY' || tag === 'HTML') break;
        if (isBlockedRootNode(cur, rootEl)) return null;

        if (cur.nodeType === 1 && !isDenyListedElement(cur)) {
            const classified = classifyFloatingWidget(cur, {
                body,
                viewportW,
                viewportH,
                getComputedStyleFn,
            });
            if (classified) {
                return {
                    el: cur,
                    rect: classified.rect,
                    label: classified.label,
                    rule: deriveSafePickerRule(cur),
                    fingerprint: classified.fingerprint,
                };
            }

            if (cur.hidden !== true) {
                const cs = safeGetComputedStyle(cur, getComputedStyleFn);
                const pos = readCssProp(cs, 'position', 'position');
                const isFloatingPos = pos === 'fixed'
                    || (pos === 'absolute' && hasFixedAncestor(cur, body, getComputedStyleFn));
                if (isFloatingPos) {
                    const display = readCssProp(cs, 'display', 'display');
                    const visibility = readCssProp(cs, 'visibility', 'visibility');
                    const rawOpacity = readCssProp(cs, 'opacity', 'opacity');
                    const opacity = rawOpacity === '' ? 1 : Number.parseFloat(rawOpacity);
                    const pointerEvents = readCssProp(cs, 'pointerEvents', 'pointer-events');

                    if (
                        display !== 'none'
                        && visibility !== 'hidden'
                        && visibility !== 'collapse'
                        && Number.isFinite(opacity) && opacity > 0.1
                        && pointerEvents !== 'none'
                        && typeof cur.getBoundingClientRect === 'function'
                    ) {
                        const rawRect = cur.getBoundingClientRect();
                        if (rawRect) {
                            const left = Number(rawRect.left);
                            const top = Number(rawRect.top);
                            const width = Number(rawRect.width);
                            const height = Number(rawRect.height);
                            if (
                                Number.isFinite(left)
                                && Number.isFinite(top)
                                && Number.isFinite(width)
                                && Number.isFinite(height)
                            ) {
                                const right = Number.isFinite(rawRect.right) ? Number(rawRect.right) : left + width;
                                const bottom = Number.isFinite(rawRect.bottom) ? Number(rawRect.bottom) : top + height;
                                const visW = Math.min(right, viewportW) - Math.max(left, 0);
                                const visH = Math.min(bottom, viewportH) - Math.max(top, 0);
                                if (
                                    visW >= 12 && visH >= 12
                                    && width >= 14 && width <= 240
                                    && height >= 14 && height <= 240
                                    && width < viewportW * 0.45
                                    && height < viewportH * 0.35
                                ) {
                                    return {
                                        el: cur,
                                        rect: { left, top, width, height },
                                        label: resolvePickerLabel(cur),
                                        rule: deriveSafePickerRule(cur),
                                        fingerprint: computeWidgetFingerprint(cur),
                                    };
                                }
                            }
                        }
                    }
                }
            }
        }

        cur = getParentAcrossShadow(cur);
        hops++;
    }

    return null;
}

/**
 * @param {any} style
 * @param {string} prop
 * @param {string} value
 */
function setStyleProp(style, prop, value) {
    if (!style) return;
    if (typeof style.setProperty === 'function') {
        style.setProperty(prop, value);
    } else {
        const camel = prop.replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
        style[camel] = value;
    }
}

/**
 * @param {any} ev
 * @returns {any}
 */
function resolveEventTarget(ev) {
    const path = typeof ev?.composedPath === 'function' ? ev.composedPath() : null;
    if (Array.isArray(path) && path.length > 0 && path[0]) {
        return path[0];
    }
    return ev?.target ?? null;
}

/**
 * @param {any} ev
 * @param {any} barEl
 * @returns {boolean}
 */
function isEventInsideBar(ev, barEl) {
    if (!barEl) return false;
    const rawTarget = resolveEventTarget(ev);
    if (rawTarget === barEl || barEl.contains?.(rawTarget)) return true;
    const path = typeof ev?.composedPath === 'function' ? ev.composedPath() : null;
    return Array.isArray(path) && path.includes(barEl);
}

/**
 * @param {any[] | undefined | null} widgets
 * @param {PickableFloatingTarget} target
 * @returns {any | null}
 */
function findMatchingTrackedWidget(widgets, target) {
    if (!Array.isArray(widgets) || widgets.length === 0) return null;
    const exactFp = widgets.find((w) => w.fingerprint === target.fingerprint);
    if (exactFp) return exactFp;

    const prefixFp = widgets.find((w) => String(w.fingerprint || '').startsWith(`${target.fingerprint}#`));
    if (prefixFp) return prefixFp;

    const targetId = String(target.el?.id || safeGetAttr(target.el, 'id') || '').trim();
    if (targetId) {
        const byId = widgets.find((w) => w.id && w.id === targetId);
        if (byId) return byId;
    }

    return null;
}

/**
 * @param {{
 *   win?: any,
 *   doc?: any,
 *   floatingDock?: any,
 *   onBeforeStart?: (() => void) | null,
 *   onComplete?: ((payload: PickerCompletePayload) => void) | null,
 *   onCancel?: (() => void) | null,
 * }} [opts]
 * @returns {DockElementPicker}
 */
export function createDockElementPicker(opts = {}) {
    const win = opts.win ?? (typeof window !== 'undefined' ? window : globalThis);
    const doc = opts.doc ?? (typeof document !== 'undefined' ? document : win?.document ?? null);
    const floatingDock = opts.floatingDock ?? null;
    const onBeforeStart = typeof opts.onBeforeStart === 'function' ? opts.onBeforeStart : null;
    const onComplete = typeof opts.onComplete === 'function' ? opts.onComplete : null;
    const onCancel = typeof opts.onCancel === 'function' ? opts.onCancel : null;

    let active = false;
    let destroyed = false;
    let listenersAttached = false;
    let sawPointerDown = false;
    let lockedFromDown = false;
    /** @type {PickableFloatingTarget | null} */
    let lockedTarget = null;

    /** @type {any} */
    let rootEl = null;
    /** @type {any} */
    let barEl = null;
    /** @type {any} */
    let statusEl = null;
    /** @type {any} */
    let targetPillEl = null;
    /** @type {any} */
    let excludeBtnEl = null;
    /** @type {any} */
    let dockBtnEl = null;
    /** @type {any} */
    let cancelBtnEl = null;
    /** @type {any} */
    let highlightEl = null;

    /** @type {any} */
    let hoverRafId = null;
    /** @type {any} */
    let pendingHoverTarget = null;

    const getViewportW = () => Number(win?.innerWidth) || Number(doc?.documentElement?.clientWidth) || 1280;
    const getViewportH = () => Number(win?.innerHeight) || Number(doc?.documentElement?.clientHeight) || 800;
    const getCS = (el) => {
        if (typeof win?.getComputedStyle === 'function') return win.getComputedStyle(el);
        if (typeof globalThis.getComputedStyle === 'function') return globalThis.getComputedStyle(el);
        return {};
    };

    const scheduleRaf = (fn) => {
        if (typeof win?.requestAnimationFrame === 'function') return win.requestAnimationFrame(fn);
        const st = typeof win?.setTimeout === 'function' ? win.setTimeout.bind(win) : setTimeout;
        return st(() => fn(Date.now()), 16);
    };

    const cancelRaf = () => {
        if (hoverRafId == null) return;
        const id = hoverRafId;
        hoverRafId = null;
        pendingHoverTarget = null;
        if (typeof win?.cancelAnimationFrame === 'function') {
            win.cancelAnimationFrame(id);
        } else {
            const ct = typeof win?.clearTimeout === 'function' ? win.clearTimeout.bind(win) : clearTimeout;
            ct(id);
        }
    };

    /**
     * @param {PickerRect | null} rect
     */
    function showHighlight(rect) {
        if (!highlightEl || !rect) return;
        const left = Math.round(Number(rect.left) || 0);
        const top = Math.round(Number(rect.top) || 0);
        const width = Math.max(0, Math.round(Number(rect.width) || 0));
        const height = Math.max(0, Math.round(Number(rect.height) || 0));
        setStyleProp(highlightEl.style, 'position', 'fixed');
        setStyleProp(highlightEl.style, 'left', '0px');
        setStyleProp(highlightEl.style, 'top', '0px');
        setStyleProp(highlightEl.style, 'pointer-events', 'none');
        setStyleProp(highlightEl.style, 'transform', `translate3d(${left}px, ${top}px, 0)`);
        setStyleProp(highlightEl.style, 'width', `${width}px`);
        setStyleProp(highlightEl.style, 'height', `${height}px`);
        highlightEl.hidden = false;
    }

    function hideHighlight() {
        if (!highlightEl) return;
        highlightEl.hidden = true;
    }

    /**
     * @param {PickableFloatingTarget} target
     */
    function lockTarget(target) {
        lockedTarget = target;
        showHighlight(target.rect);
        if (statusEl) statusEl.textContent = 'Đã chọn nút nổi — chọn thao tác bên dưới.';
        if (targetPillEl) {
            targetPillEl.hidden = false;
            targetPillEl.textContent = target.rule ? `${target.label} (${target.rule})` : target.label;
        }
        if (excludeBtnEl) excludeBtnEl.disabled = false;
        if (dockBtnEl) dockBtnEl.disabled = false;
    }

    /**
     * @param {string} [statusHint]
     */
    function clearLockedTarget(statusHint = HINT_DEFAULT) {
        lockedTarget = null;
        hideHighlight();
        if (statusEl) statusEl.textContent = statusHint;
        if (targetPillEl) {
            targetPillEl.hidden = true;
            targetPillEl.textContent = '';
        }
        if (excludeBtnEl) excludeBtnEl.disabled = true;
        if (dockBtnEl) dockBtnEl.disabled = true;
    }

    /**
     * @param {any} rawTarget
     * @returns {PickableFloatingTarget | null}
     */
    function resolvePickableFromRaw(rawTarget) {
        if (!doc?.body) return null;
        return findPickableFloatingTarget(rawTarget, {
            body: doc.body,
            rootEl,
            viewportW: getViewportW(),
            viewportH: getViewportH(),
            getComputedStyleFn: getCS,
        });
    }

    /** @param {any} ev */
    const onDocPointerMove = (ev) => {
        if (!active || destroyed || lockedTarget) return;
        if (isEventInsideBar(ev, barEl)) {
            cancelRaf();
            hideHighlight();
            return;
        }
        pendingHoverTarget = resolveEventTarget(ev);
        if (hoverRafId != null) return;
        hoverRafId = scheduleRaf(() => {
            hoverRafId = null;
            const hoverNode = pendingHoverTarget;
            pendingHoverTarget = null;
            if (!active || destroyed || lockedTarget || !hoverNode) return;
            const hovered = resolvePickableFromRaw(hoverNode);
            if (hovered) {
                showHighlight(hovered.rect);
            } else {
                hideHighlight();
            }
        });
    };

    /** @param {any} ev */
    const onDocPickDown = (ev) => {
        if (!active || destroyed) return;
        if (isEventInsideBar(ev, barEl)) return;

        ev.preventDefault?.();
        ev.stopPropagation?.();
        ev.stopImmediatePropagation?.();
        cancelRaf();

        const isPointerDown = ev?.type === 'pointerdown';
        if (isPointerDown) {
            sawPointerDown = true;
        } else if (sawPointerDown) {
            return;
        }

        const picked = resolvePickableFromRaw(resolveEventTarget(ev));
        if (picked) {
            lockTarget(picked);
            lockedFromDown = true;
        } else {
            clearLockedTarget(HINT_INVALID_TARGET);
            lockedFromDown = false;
        }
    };

    /** @param {any} ev */
    const onDocSuppressOnly = (ev) => {
        if (!active || destroyed) return;
        if (isEventInsideBar(ev, barEl)) return;

        ev.preventDefault?.();
        ev.stopPropagation?.();
        ev.stopImmediatePropagation?.();
        sawPointerDown = false;
    };

    /** @param {any} ev */
    const onDocClick = (ev) => {
        if (!active || destroyed) return;
        if (isEventInsideBar(ev, barEl)) return;

        ev.preventDefault?.();
        ev.stopPropagation?.();
        ev.stopImmediatePropagation?.();
        cancelRaf();
        sawPointerDown = false;

        if (lockedFromDown && lockedTarget) {
            lockedFromDown = false;
            return;
        }
        lockedFromDown = false;

        const picked = resolvePickableFromRaw(resolveEventTarget(ev));
        if (picked) {
            lockTarget(picked);
        } else {
            clearLockedTarget(HINT_INVALID_TARGET);
        }
    };

    /** @param {any} ev */
    const onDocKeyDown = (ev) => {
        if (!active || destroyed) return;
        if (ev?.key === 'Escape') {
            ev.preventDefault?.();
            ev.stopPropagation?.();
            stop({ cancelled: true });
        }
    };

    function attachListeners() {
        if (listenersAttached || typeof doc?.addEventListener !== 'function') return;
        doc.addEventListener('pointermove', onDocPointerMove, true);
        doc.addEventListener('pointerdown', onDocPickDown, true);
        doc.addEventListener('mousedown', onDocPickDown, true);
        doc.addEventListener('touchstart', onDocPickDown, true);
        doc.addEventListener('pointerup', onDocSuppressOnly, true);
        doc.addEventListener('mouseup', onDocSuppressOnly, true);
        doc.addEventListener('touchend', onDocSuppressOnly, true);
        doc.addEventListener('click', onDocClick, true);
        doc.addEventListener('keydown', onDocKeyDown, true);
        listenersAttached = true;
    }

    function detachListeners() {
        if (!listenersAttached || typeof doc?.removeEventListener !== 'function') return;
        doc.removeEventListener('pointermove', onDocPointerMove, true);
        doc.removeEventListener('pointerdown', onDocPickDown, true);
        doc.removeEventListener('mousedown', onDocPickDown, true);
        doc.removeEventListener('touchstart', onDocPickDown, true);
        doc.removeEventListener('pointerup', onDocSuppressOnly, true);
        doc.removeEventListener('mouseup', onDocSuppressOnly, true);
        doc.removeEventListener('touchend', onDocSuppressOnly, true);
        doc.removeEventListener('click', onDocClick, true);
        doc.removeEventListener('keydown', onDocKeyDown, true);
        listenersAttached = false;
    }

    function handleExcludeAction() {
        if (!active || destroyed || !lockedTarget) return;
        const target = lockedTarget;
        let normalizedRule = target.rule;
        if (target.rule) {
            const addRes = floatingDock?.addCustomExclusion?.(target.rule);
            if (addRes?.normalized) normalizedRule = addRes.normalized;
        }
        const state = floatingDock?.getState?.();
        const matched = findMatchingTrackedWidget(state?.widgets, target);
        if (matched && !matched.excluded) {
            floatingDock?.setWidgetExcluded?.(matched.fingerprint, true);
        } else if (!matched && !target.rule && target.fingerprint) {
            floatingDock?.setWidgetExcluded?.(target.fingerprint, true);
        }

        const rule = normalizedRule || target.fingerprint;
        const message = `Đã giữ nổi "${target.label}" (${rule}).`;
        stop({ cancelled: false });
        try {
            onComplete?.({ action: 'exclude', target, rule, message });
        } catch {}
    }

    function handleDockAction() {
        if (!active || destroyed || !lockedTarget) return;
        const target = lockedTarget;
        let state = floatingDock?.getState?.();
        if (!state?.config?.enabled) {
            state = floatingDock?.setEnabled?.(true);
        }

        const customRules = Array.isArray(state?.config?.customExcluded)
            ? [...state.config.customExcluded]
            : [];
        const meta = { label: target.label, fingerprint: target.fingerprint };
        for (const customRule of customRules) {
            if (matchesCustomExclusionRule(target.el, customRule, meta)) {
                floatingDock?.removeCustomExclusion?.(customRule);
            }
        }

        state = floatingDock?.rescan?.() ?? floatingDock?.getState?.();
        const matched = findMatchingTrackedWidget(state?.widgets, target);
        let docked = false;
        if (matched) {
            floatingDock?.setWidgetExcluded?.(matched.fingerprint, false);
            docked = true;
        }

        const message = docked
            ? `Đã gom "${target.label}" vào khay nút nổi.`
            : `Đã gỡ luật loại trừ cho "${target.label}", nhưng nút này lớn hơn chuẩn khay nên vẫn giữ nổi bên ngoài.`;
        stop({ cancelled: false });
        try {
            onComplete?.({ action: 'dock', docked, target, rule: target.rule, message });
        } catch {}
    }

    function mountUi() {
        if (rootEl || !doc?.body || typeof doc.createElement !== 'function') return;
        if (typeof doc.body.appendChild !== 'function') return;

        rootEl = doc.createElement('div');
        rootEl.id = 'st_sb_dock_picker_root';
        rootEl.className = 'st-picker-root';

        barEl = doc.createElement('div');
        barEl.id = 'st_sb_picker_bar';
        barEl.className = 'st-picker-bar';
        safeSetAttr(barEl, 'role', 'dialog');
        safeSetAttr(barEl, 'aria-label', 'Chọn nút nổi trên màn hình');

        const infoRow = doc.createElement('div');
        infoRow.className = 'st-picker-info';

        const iconBadge = doc.createElement('span');
        iconBadge.className = 'st-picker-icon';
        iconBadge.innerHTML = SVG_CROSSHAIR;

        statusEl = doc.createElement('span');
        statusEl.id = 'st_sb_picker_status';
        statusEl.className = 'st-picker-status';
        safeSetAttr(statusEl, 'aria-live', 'polite');
        statusEl.textContent = HINT_DEFAULT;

        targetPillEl = doc.createElement('span');
        targetPillEl.id = 'st_sb_picker_target';
        targetPillEl.className = 'st-picker-target';
        targetPillEl.hidden = true;

        infoRow.appendChild?.(iconBadge);
        infoRow.appendChild?.(statusEl);
        infoRow.appendChild?.(targetPillEl);

        const actionsRow = doc.createElement('div');
        actionsRow.className = 'st-picker-actions';

        excludeBtnEl = doc.createElement('button');
        excludeBtnEl.id = 'st_sb_picker_exclude_btn';
        excludeBtnEl.className = 'st-picker-btn st-picker-btn--exclude';
        safeSetAttr(excludeBtnEl, 'type', 'button');
        excludeBtnEl.disabled = true;
        excludeBtnEl.innerHTML = `${SVG_EYE}<span>Giữ nổi (Loại trừ)</span>`;

        dockBtnEl = doc.createElement('button');
        dockBtnEl.id = 'st_sb_picker_dock_btn';
        dockBtnEl.className = 'st-picker-btn st-picker-btn--dock';
        safeSetAttr(dockBtnEl, 'type', 'button');
        dockBtnEl.disabled = true;
        dockBtnEl.innerHTML = `${SVG_DOCK_TRAY}<span>Gom vào khay</span>`;

        cancelBtnEl = doc.createElement('button');
        cancelBtnEl.id = 'st_sb_picker_cancel_btn';
        cancelBtnEl.className = 'st-picker-btn st-picker-btn--cancel';
        safeSetAttr(cancelBtnEl, 'type', 'button');
        cancelBtnEl.innerHTML = `${SVG_CANCEL}<span>Hủy</span>`;

        actionsRow.appendChild?.(excludeBtnEl);
        actionsRow.appendChild?.(dockBtnEl);
        actionsRow.appendChild?.(cancelBtnEl);

        barEl.appendChild?.(infoRow);
        barEl.appendChild?.(actionsRow);

        highlightEl = doc.createElement('div');
        highlightEl.id = 'st_sb_picker_highlight';
        highlightEl.className = 'st-picker-highlight';
        highlightEl.hidden = true;
        setStyleProp(highlightEl.style, 'pointer-events', 'none');

        rootEl.appendChild?.(highlightEl);
        rootEl.appendChild?.(barEl);
        doc.body.appendChild(rootEl);

        excludeBtnEl.addEventListener?.('click', handleExcludeAction);
        dockBtnEl.addEventListener?.('click', handleDockAction);
        cancelBtnEl.addEventListener?.('click', () => stop({ cancelled: true }));
    }

    function unmountUi() {
        if (rootEl) {
            try {
                if (typeof rootEl.remove === 'function') rootEl.remove();
                else rootEl.parentElement?.removeChild?.(rootEl);
            } catch {}
        }
        rootEl = null;
        barEl = null;
        statusEl = null;
        targetPillEl = null;
        excludeBtnEl = null;
        dockBtnEl = null;
        cancelBtnEl = null;
        highlightEl = null;
    }

    function start() {
        if (destroyed || active) return;
        try {
            onBeforeStart?.();
        } catch {}
        active = true;
        sawPointerDown = false;
        lockedFromDown = false;
        lockedTarget = null;
        mountUi();
        attachListeners();
    }

    /**
     * @param {{ cancelled?: boolean }} [stopOpts]
     */
    function stop(stopOpts = {}) {
        const wasActive = active;
        active = false;
        sawPointerDown = false;
        lockedFromDown = false;
        lockedTarget = null;
        cancelRaf();
        detachListeners();
        unmountUi();
        if (wasActive && stopOpts?.cancelled === true) {
            try {
                onCancel?.();
            } catch {}
        }
    }

    function destroy() {
        if (destroyed) return;
        stop({ cancelled: false });
        destroyed = true;
    }

    return {
        start,
        stop,
        isActive: () => active,
        getLockedTarget: () => lockedTarget,
        destroy,
    };
}

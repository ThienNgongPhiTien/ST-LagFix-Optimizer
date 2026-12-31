// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
import { extractWidgetIconPreview } from './widget-icon-preview.js';

/** @typedef {import('./widget-icon-preview.js').WidgetIconPreview} WidgetIconPreview */

export const FLOATING_DOCK_STORAGE_KEY = 'st_sb_floating_dock_v1';

export const DEFAULT_EXCLUDED_RULES = Object.freeze([
    '.acu-desk-pet',
    '#lhlv-fab',
    '#gcba-fab',
]);

export const DOCK_STYLE_PROPS = Object.freeze([
    'top',
    'right',
    'bottom',
    'left',
    'transform',
    'transform-origin',
    'visibility',
    'pointer-events',
    'z-index',
    'margin',
    'transition',
]);

const EDGE_Y_MIN = 12;
const EDGE_Y_MAX = 82;
const EDGE_Y_DEFAULT = 56;
const DEFAULT_PAGE_SIZE = 12;
const MAX_OBSERVED_WRAPPERS = 24;
const MAX_STYLE_OBSERVED = 32;
const MAX_DORMANT_PARKED = 32;
const MAX_WRAPPER_DEPTH = 3;
const MAX_VISITED_WRAPPERS = 40;
const DOCK_PROJECTED_Z = 9997;
const DRAG_THRESHOLD_PX = 8;
const AUTO_COLLAPSE_DELAY_MS = 80;
const POST_TAP_PROBE_DELAY_MS = 140;
const DEFERRED_RESCAN_MS = 250;
const BOOT_SETTLE_DEBOUNCE_MS = 650;
const EXPAND_RELEASE_THRESHOLD_PX = 120;
const MAX_CUSTOM_EXCLUDED_RULES = 100;
const MAX_CUSTOM_RULE_LENGTH = 120;

const DENY_TAGS = new Set([
    'SCRIPT',
    'STYLE',
    'LINK',
    'META',
    'TEMPLATE',
    'DIALOG',
    'IFRAME',
    'NOSCRIPT',
]);

const DENY_IDS = new Set([
    'top-bar',
    'top-settings-holder',
    'sheld',
    'chat',
    'send_form',
    'form_sheld',
    'qr--bar',
    'qr--popoutTrigger',
    'left-nav-panel',
    'right-nav-panel',
    'movingDivs',
    'bg1',
    'bg_custom',
    'dialogue_popup',
    'shadow_popup',
    'toast-container',
    'st-steady-read-pill',
    'st-v9-perf-hud',
    'st-lag-profiler-host',
]);

const DENY_CLASSES = new Set([
    'drawer',
    'drawer-content',
    'popup',
    'TH-popup',
    'vfm',
    'select2-container',
    'tippy-box',
    'st-speedboost-box',
]);

const DYNAMIC_STATE_CLASSES = new Set([
    'active',
    'open',
    'show',
    'hover',
    'focus',
    'focused',
    'opened',
    'shown',
    'visible',
    'hidden',
    'dragging',
    'is-active',
    'is-open',
    'is-visible',
    'is-dragging',
]);

const HASHED_ID_SUFFIX_RE = /[0-9a-f]{8,}$/i;
const CONTAIN_CB_RE = /\b(?:paint|layout|strict|content)\b/i;
const WILL_CHANGE_CB_RE = /\b(?:transform|filter|perspective)\b/i;
const MOBILE_UA_RE = /Android|iPhone|iPad|iPod|Mobile/i;

const SVG_GRID = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>';
const SVG_CHEVRON_LEFT = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 18 9 12 15 6"/></svg>';
const SVG_CHEVRON_RIGHT = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6"/></svg>';
const SVG_CLOSE = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>';

/**
 * @typedef {{
 *   version: 1,
 *   enabled: boolean,
 *   style: 'fab' | 'handle',
 *   edge: 'left' | 'right',
 *   edgeYPercent: number,
 *   autoCollapseAfterTap: boolean,
 *   excluded: string[],
 *   customExcluded: string[],
 *   includedDefaults: string[],
 *   bannerDismissed: boolean,
 *   hasConfiguredOnce: boolean,
 * }} FloatingDockConfig
 *
 * @typedef {{
 *   left: number,
 *   top: number,
 *   width: number,
 *   height: number,
 * }} SimpleRect
 *
 * @typedef {Record<string, { value: string, priority: string }>} StyleSnapshot
 *
 * @typedef {{
 *   kind: 'icon' | 'pill',
 *   rect: SimpleRect,
 *   fingerprint: string,
 *   label: string,
 * }} ClassifiedWidget
 *
 * @typedef {{
 *   fingerprint: string,
 *   label: string,
 *   id: string,
 *   className: string,
 *   kind: 'icon' | 'pill',
 *   width: number,
 *   height: number,
 *   excluded: boolean,
 *   excludedBy: 'manual' | 'rule' | 'default' | null,
 *   matchedRule: string | null,
 *   released: boolean,
 *   status: 'parked' | 'projected' | 'excluded' | 'released' | 'detected',
 *   preview: WidgetIconPreview | null,
 * }} FloatingDockWidgetState
 *
 * @typedef {{
 *   config: FloatingDockConfig,
 *   widgets: FloatingDockWidgetState[],
 *   dockedCount: number,
 *   totalDetected: number,
 *   isOpen: boolean,
 *   page: number,
 *   totalPages: number,
 *   shouldShowMobileBanner: boolean,
 * }} FloatingDockState
 *
 * @typedef {{
 *   getConfig: () => FloatingDockConfig,
 *   getState: () => FloatingDockState,
 *   setEnabled: (next: boolean) => FloatingDockState,
 *   setStyle: (style: 'fab' | 'handle') => FloatingDockState,
 *   setEdge: (edge: 'left' | 'right') => FloatingDockState,
 *   setEdgeYPercent: (pct: number) => FloatingDockState,
 *   setAutoCollapseAfterTap: (next: boolean) => FloatingDockState,
 *   setWidgetExcluded: (fingerprint: string, excluded: boolean) => FloatingDockState,
 *   addCustomExclusion: (pattern: string) => { added: boolean, normalized: string },
 *   removeCustomExclusion: (pattern: string) => boolean,
 *   resetExcluded: () => FloatingDockState,
 *   dismissMobileBanner: () => FloatingDockState,
 *   open: () => FloatingDockState,
 *   close: () => FloatingDockState,
 *   toggle: () => FloatingDockState,
 *   setPage: (page: number) => FloatingDockState,
 *   rescan: () => FloatingDockState,
 *   probeAfterTap: (el: any) => boolean,
 *   destroy: () => void,
 * }} FloatingDockController
 */

/**
 * @param {string} prop
 * @returns {string}
 */
function kebabToCamel(prop) {
    return prop.replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
}

/**
 * @param {unknown} raw
 * @returns {number}
 */
function clampEdgeYPercent(raw) {
    if (raw == null || raw === '' || typeof raw === 'boolean') return EDGE_Y_DEFAULT;
    const num = Number(raw);
    if (!Number.isFinite(num)) return EDGE_Y_DEFAULT;
    if (num < EDGE_Y_MIN) return EDGE_Y_MIN;
    if (num > EDGE_Y_MAX) return EDGE_Y_MAX;
    return num;
}

/**
 * @param {unknown} hostname
 * @returns {boolean}
 */
function isLoopbackDockHost(hostname) {
    const clean = String(hostname ?? '').trim().toLowerCase().replace(/^\[(.*)\]$/, '$1').replace(/\.+$/, '');
    if (!clean) return true;
    return clean === '127.0.0.1' || clean === 'localhost' || clean === '::1' || clean.endsWith('.localhost');
}

/**
 * @param {boolean} isMobile
 * @param {boolean} [isLan]
 * @returns {FloatingDockConfig}
 */
function createDefaultConfig(isMobile, isLan = false) {
    return {
        version: 1,
        enabled: Boolean(isMobile && isLan),
        style: isMobile ? 'handle' : 'fab',
        edge: 'right',
        edgeYPercent: EDGE_Y_DEFAULT,
        autoCollapseAfterTap: true,
        excluded: [],
        customExcluded: [],
        includedDefaults: [],
        bannerDismissed: false,
        hasConfiguredOnce: false,
    };
}

/**
 * @param {unknown} rawRule
 * @returns {string}
 */
function normalizeCustomRule(rawRule) {
    if (typeof rawRule !== 'string') return '';
    return rawRule.trim().slice(0, MAX_CUSTOM_RULE_LENGTH).trim();
}

/**
 * @param {unknown} rawList
 * @returns {string[]}
 */
function sanitizeCustomExcludedList(rawList) {
    if (!Array.isArray(rawList)) return [];
    /** @type {string[]} */
    const out = [];
    /** @type {Set<string>} */
    const seenLower = new Set();
    for (const item of rawList) {
        const normalized = normalizeCustomRule(item);
        if (!normalized) continue;
        const lower = normalized.toLowerCase();
        if (seenLower.has(lower)) continue;
        seenLower.add(lower);
        out.push(normalized);
        if (out.length >= MAX_CUSTOM_EXCLUDED_RULES) break;
    }
    return out;
}

/**
 * @param {unknown} rawList
 * @returns {string[]}
 */
function sanitizeExcludedList(rawList) {
    if (!Array.isArray(rawList)) return [];
    /** @type {string[]} */
    const out = [];
    /** @type {Set<string>} */
    const seen = new Set();
    for (const item of rawList) {
        if (typeof item !== 'string') continue;
        const trimmed = item.trim();
        if (!trimmed || seen.has(trimmed)) continue;
        seen.add(trimmed);
        out.push(trimmed);
        if (out.length >= 200) break;
    }
    return out;
}

/**
 * @param {any} raw
 * @param {boolean} isMobile
 * @param {boolean} [isLan]
 * @returns {FloatingDockConfig}
 */
function normalizeConfig(raw, isMobile, isLan = false) {
    const def = createDefaultConfig(isMobile, isLan);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return def;
    if (raw.version !== undefined && raw.version !== 1) return def;
    return {
        version: 1,
        enabled: raw.enabled === true,
        style: raw.style === 'fab' || raw.style === 'handle' ? raw.style : def.style,
        edge: raw.edge === 'left' || raw.edge === 'right' ? raw.edge : def.edge,
        edgeYPercent: clampEdgeYPercent(raw.edgeYPercent),
        autoCollapseAfterTap: raw.autoCollapseAfterTap !== false,
        excluded: sanitizeExcludedList(raw.excluded),
        customExcluded: sanitizeCustomExcludedList(raw.customExcluded),
        includedDefaults: sanitizeCustomExcludedList(raw.includedDefaults),
        bannerDismissed: raw.bannerDismissed === true,
        hasConfiguredOnce: raw.hasConfiguredOnce === true,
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
 * @param {{ isMobile?: boolean, isLan?: boolean }} [opts]
 * @returns {FloatingDockConfig}
 */
export function readFloatingDockConfig(storage = undefined, opts = undefined) {
    const isMobile = Boolean(opts?.isMobile);
    const isLan = Boolean(opts?.isLan);
    const store = storage === undefined ? resolveDefaultStorage() : storage;
    try {
        if (!store || typeof store.getItem !== 'function') return createDefaultConfig(isMobile, isLan);
        const raw = store.getItem(FLOATING_DOCK_STORAGE_KEY);
        if (!raw || typeof raw !== 'string') return createDefaultConfig(isMobile, isLan);
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || parsed.version !== 1) {
            return createDefaultConfig(isMobile, isLan);
        }
        return normalizeConfig(parsed, isMobile, isLan);
    } catch {
        return createDefaultConfig(isMobile, isLan);
    }
}

/**
 * @param {Partial<FloatingDockConfig> | null | undefined} cfg
 * @param {Pick<Storage, 'setItem'> | null | undefined} [storage]
 * @returns {FloatingDockConfig}
 */
export function writeFloatingDockConfig(cfg, storage = undefined) {
    const isMobileFallback = cfg?.style === 'handle';
    const normalized = normalizeConfig(cfg, isMobileFallback);
    const store = storage === undefined ? resolveDefaultStorage() : storage;
    try {
        if (store && typeof store.setItem === 'function') {
            store.setItem(FLOATING_DOCK_STORAGE_KEY, JSON.stringify(normalized));
        }
    } catch {}
    return normalized;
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
 * @param {any} node
 * @returns {any[]}
 */
function getElementChildren(node) {
    const c = node?.children;
    return (c && typeof c.length === 'number' && c.length > 0) ? Array.from(c) : [];
}

/**
 * @param {any} el
 * @returns {string}
 */
function findImgAlt(el) {
    const tag = String(el?.tagName || '').toUpperCase();
    if (tag === 'IMG') {
        const direct = (safeGetAttr(el, 'alt') ?? el?.alt ?? '').trim();
        if (direct) return direct;
    }
    try {
        if (typeof el?.querySelector === 'function') {
            const img = el.querySelector('img[alt]');
            if (img) {
                const alt = String(safeGetAttr(img, 'alt') ?? img.alt ?? '').trim();
                if (alt) return alt;
            }
        }
    } catch {}
    const stack = getElementChildren(el);
    let visited = 0;
    while (stack.length > 0 && visited < 40) {
        const node = stack.shift();
        visited++;
        if (!node) continue;
        if (String(node.tagName || '').toUpperCase() === 'IMG') {
            const alt = String(safeGetAttr(node, 'alt') ?? node.alt ?? '').trim();
            if (alt) return alt;
        }
        const kids = getElementChildren(node);
        for (let i = 0; i < kids.length; i++) stack.push(kids[i]);
    }
    return '';
}

/**
 * @param {string[]} list
 * @returns {string[]}
 */
function sortStringsCopy(list) {
    if (typeof list.toSorted === 'function') return list.toSorted();
    const out = [...list];
    for (let i = 1; i < out.length; i++) {
        const cur = out[i];
        let j = i - 1;
        while (j >= 0 && out[j] > cur) {
            out[j + 1] = out[j];
            j--;
        }
        out[j + 1] = cur;
    }
    return out;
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
    if (node.parentElement) return node.parentElement;
    const pn = node.parentNode ?? null;
    if (pn && pn.nodeType === 11 && pn.host) return pn.host;
    return pn;
}

/**
 * @param {any} el
 * @returns {string}
 */
export function computeWidgetFingerprint(el) {
    const rawId = String(el?.id || safeGetAttr(el, 'id') || '').trim();
    if (rawId && !HASHED_ID_SUFFIX_RE.test(rawId)) {
        return `id:${rawId}`;
    }

    const shadowHost = getShadowHost(el);
    const hostId = String(shadowHost?.id || safeGetAttr(shadowHost, 'id') || '').trim();
    const tag = String(el?.tagName || 'div').toLowerCase();
    const filteredClasses = getElementClasses(el).filter((cls) => {
        const lower = cls.toLowerCase();
        if (!lower || lower.startsWith('st-') || DYNAMIC_STATE_CLASSES.has(lower)) return false;
        return true;
    });
    const stableClasses = sortStringsCopy(filteredClasses).slice(0, 3);
    if (hostId && !HASHED_ID_SUFFIX_RE.test(hostId)) {
        return `shadow:${hostId}:${tag}:${stableClasses[0] || ''}`;
    }

    const attrCandidates = [
        safeGetAttr(el, 'data-extension'),
        safeGetAttr(el, 'data-ext'),
        safeGetAttr(el, 'aria-label'),
        safeGetAttr(el, 'title') ?? (typeof el?.title === 'string' ? el.title : ''),
        findImgAlt(el),
    ];
    for (const candidate of attrCandidates) {
        const normalized = String(candidate || '').trim().toLowerCase().replace(/\s+/g, ' ').slice(0, 64);
        if (normalized) {
            return `attr:${tag}:${normalized}`;
        }
    }

    const shortText = String(el?.textContent || '')
        .trim()
        .replace(/\s+/g, ' ')
        .toLowerCase()
        .slice(0, 24);
    return `cls:${tag}:${stableClasses.join('.')}:${shortText}`;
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
 * @param {any} node
 * @returns {boolean}
 */
function isEditableNodeVisible(node) {
    if (!node || typeof node !== 'object') return false;
    const tag = String(node.tagName || '').toUpperCase();
    if (tag === 'INPUT') {
        const type = String(safeGetAttr(node, 'type') ?? node.type ?? 'text').toLowerCase();
        if (type === 'hidden') return false;
    }
    if (node.hidden === true) return false;
    const inlineDisplay = node.style?.getPropertyValue?.('display') || node.style?.display || '';
    const inlineVis = node.style?.getPropertyValue?.('visibility') || node.style?.visibility || '';
    if (inlineDisplay === 'none' || inlineVis === 'hidden') return false;

    if (typeof globalThis.getComputedStyle === 'function') {
        const cs = safeGetComputedStyle(node, globalThis.getComputedStyle);
        const csDisplay = readCssProp(cs, 'display', 'display');
        const csVis = readCssProp(cs, 'visibility', 'visibility');
        if (csDisplay === 'none' || csVis === 'hidden') return false;
    }

    if (typeof node.getBoundingClientRect === 'function') {
        try {
            const r = node.getBoundingClientRect();
            if (r && r.width === 0 && r.height === 0) return false;
        } catch {}
    }
    return true;
}

/**
 * @param {any} node
 * @returns {boolean}
 */
function isEditableElement(node) {
    const tag = String(node?.tagName || '').toUpperCase();
    if (tag === 'INPUT' || tag === 'TEXTAREA') return true;
    const ce = safeGetAttr(node, 'contenteditable');
    if (ce === 'true' || ce === '') return true;
    return false;
}

/**
 * @param {any} el
 * @returns {boolean}
 */
function containsVisibleEditable(el) {
    if (isEditableElement(el) && isEditableNodeVisible(el)) return true;

    try {
        if (typeof el?.querySelectorAll === 'function') {
            const list = el.querySelectorAll('input, textarea, [contenteditable="true"], [contenteditable=""]');
            for (let i = 0; i < list.length; i++) {
                if (isEditableNodeVisible(list[i])) return true;
            }
            return false;
        }
    } catch {}

    const stack = getElementChildren(el);
    let visited = 0;
    while (stack.length > 0 && visited < 200) {
        const cur = stack.shift();
        visited++;
        if (!cur) continue;
        if (isEditableElement(cur) && isEditableNodeVisible(cur)) return true;
        const kids = getElementChildren(cur);
        for (let i = 0; i < kids.length; i++) stack.push(kids[i]);
    }
    return false;
}

/**
 * @param {any} el
 * @param {string} rule
 * @param {{ label?: string, fingerprint?: string } | null} [meta]
 * @returns {boolean}
 */
export function matchesCustomExclusionRule(el, rule, meta = null) {
    if (!el || typeof el !== 'object') return false;
    const trimmed = normalizeCustomRule(rule);
    if (!trimmed) return false;
    const lower = trimmed.toLowerCase();

    /**
     * @param {string} selector
     * @returns {'matched' | 'unmatched' | 'invalid'}
     */
    const trySelectorMatch = (selector) => {
        const checkNode = (node) => {
            if (!node || typeof node.matches !== 'function') return 'unmatched';
            try {
                return node.matches(selector) ? 'matched' : 'unmatched';
            } catch {
                return 'invalid';
            }
        };
        const direct = checkNode(el);
        if (direct === 'matched') return 'matched';
        const host = getShadowHost(el);
        if (host) {
            const hostRes = checkNode(host);
            if (hostRes === 'matched') return 'matched';
        }
        return direct;
    };

    const shadowHost = getShadowHost(el);
    const hostIdStr = String(shadowHost?.id || safeGetAttr(shadowHost, 'id') || '').trim();

    if (trimmed.startsWith('#')) {
        const res = trySelectorMatch(trimmed);
        if (res === 'matched') return true;
        if (/^#[^\s.#[\]:>+~]+$/.test(trimmed)) {
            const targetId = lower.slice(1);
            const elId = String(el.id || safeGetAttr(el, 'id') || '').trim().toLowerCase();
            if ((elId.length > 0 && elId === targetId) || (hostIdStr.length > 0 && hostIdStr.toLowerCase() === targetId)) {
                return true;
            }
            if (res !== 'invalid') return false;
        } else if (res === 'unmatched') {
            return false;
        }
    } else if (trimmed.startsWith('.')) {
        const res = trySelectorMatch(trimmed);
        if (res === 'matched') return true;
        if (/^\.[^\s.#[\]:>+~]+$/.test(trimmed)) {
            const targetClass = lower.slice(1);
            if (getElementClasses(el).some((cls) => cls.toLowerCase() === targetClass)) return true;
            if (shadowHost && getElementClasses(shadowHost).some((cls) => cls.toLowerCase() === targetClass)) return true;
            if (res !== 'invalid') return false;
        } else if (res === 'unmatched') {
            return false;
        }
    } else if (trimmed.startsWith('[')) {
        const res = trySelectorMatch(trimmed);
        if (res === 'matched') return true;
        if (res === 'unmatched') return false;
    } else if (/[#.[:>~+]/.test(trimmed)) {
        if (trySelectorMatch(trimmed) === 'matched') return true;
    }

    const haystack = [
        el.id || safeGetAttr(el, 'id') || '',
        hostIdStr,
        getElementClasses(el).join(' '),
        safeGetAttr(el, 'title') ?? (typeof el.title === 'string' ? el.title : ''),
        safeGetAttr(el, 'aria-label') || '',
        el.textContent || '',
        meta?.label || '',
        meta?.fingerprint || '',
    ];
    for (const part of haystack) {
        if (String(part).toLowerCase().includes(lower)) return true;
    }
    return false;
}

/**
 * @param {{ el: any, label: string, fingerprint: string }} entry
 * @returns {string | null}
 */
function findMatchingDefaultRule(entry) {
    const meta = { label: entry.label, fingerprint: entry.fingerprint };
    for (const rule of DEFAULT_EXCLUDED_RULES) {
        if (matchesCustomExclusionRule(entry.el, rule, meta)) return rule;
    }
    return null;
}

/**
 * @param {any} el
 * @returns {boolean}
 */
function isStructurallyDenyListed(el) {
    if (!el || typeof el !== 'object') return true;
    const tag = String(el.tagName || '').toUpperCase();
    if (!tag || DENY_TAGS.has(tag)) return true;

    const id = String(el.id || safeGetAttr(el, 'id') || '');
    if (id) {
        if (DENY_IDS.has(id)) return true;
        if (id.startsWith('st_sb_')) return true;
        if (id.toLowerCase().includes('qr-')) return true;
    }

    const classes = getElementClasses(el);
    for (const cls of classes) {
        if (DENY_CLASSES.has(cls)) return true;
        if (cls.includes('qr--')) return true;
    }

    if (safeHasAttr(el, 'data-tippy-root')) return true;
    const role = String(safeGetAttr(el, 'role') || '').toLowerCase();
    if (role === 'dialog' || role === 'status' || role === 'alert') return true;
    if (String(safeGetAttr(el, 'aria-modal') || '').toLowerCase() === 'true') return true;

    return false;
}

/**
 * @param {any} el
 * @returns {boolean}
 */
export function isDenyListedElement(el) {
    if (isStructurallyDenyListed(el)) return true;
    if (containsVisibleEditable(el)) return true;
    return false;
}

/**
 * @param {string} val
 * @returns {boolean}
 */
function isActiveCssFuncValue(val) {
    const trimmed = String(val || '').trim().toLowerCase();
    return trimmed.length > 0 && trimmed !== 'none';
}

/**
 * @param {any} el
 * @param {any} body
 * @param {Function} getComputedStyleFn
 * @returns {boolean}
 */
export function hasFixedContainingBlockAncestor(el, body, getComputedStyleFn) {
    let cur = getParentAcrossShadow(el);
    let steps = 0;
    while (cur && cur !== body && steps < 32) {
        steps++;
        const tag = String(cur.tagName || '').toUpperCase();
        if (cur.nodeType === 9 || tag === 'BODY' || tag === 'HTML') break;
        const cs = safeGetComputedStyle(cur, getComputedStyleFn);
        if (isActiveCssFuncValue(readCssProp(cs, 'transform', 'transform'))) return true;
        if (isActiveCssFuncValue(readCssProp(cs, 'filter', 'filter'))) return true;
        if (isActiveCssFuncValue(readCssProp(cs, 'perspective', 'perspective'))) return true;
        if (
            isActiveCssFuncValue(readCssProp(cs, 'backdropFilter', 'backdrop-filter'))
            || isActiveCssFuncValue(readCssProp(cs, 'webkitBackdropFilter', '-webkit-backdrop-filter'))
        ) {
            return true;
        }
        if (CONTAIN_CB_RE.test(readCssProp(cs, 'contain', 'contain'))) return true;
        if (WILL_CHANGE_CB_RE.test(readCssProp(cs, 'willChange', 'will-change'))) return true;
        cur = getParentAcrossShadow(cur);
    }
    return false;
}

/**
 * @param {any} el
 * @param {any} body
 * @param {Function} getComputedStyleFn
 * @returns {any}
 */
function getNearestFixedWrapperAncestor(el, body, getComputedStyleFn) {
    let cur = getParentAcrossShadow(el);
    let steps = 0;
    while (cur && cur !== body && steps < 16) {
        steps++;
        const tag = String(cur.tagName || '').toUpperCase();
        if (cur.nodeType === 9 || tag === 'BODY' || tag === 'HTML') return null;
        const cs = safeGetComputedStyle(cur, getComputedStyleFn);
        const pos = readCssProp(cs, 'position', 'position');
        if (pos && pos !== 'static') {
            return pos === 'fixed' ? cur : null;
        }
        cur = getParentAcrossShadow(cur);
    }
    return null;
}

/**
 * @param {any} el
 * @returns {string}
 */
function resolveFriendlyLabel(el) {
    const title = String(safeGetAttr(el, 'title') ?? (typeof el?.title === 'string' ? el.title : '')).trim();
    if (title) return title.slice(0, 48);

    const ariaLabel = String(safeGetAttr(el, 'aria-label') || '').trim();
    if (ariaLabel) return ariaLabel.slice(0, 48);

    const imgAlt = findImgAlt(el);
    if (imgAlt) return imgAlt.slice(0, 48);

    const text = String(el?.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 28);
    if (text) return text;

    const id = String(el?.id || safeGetAttr(el, 'id') || '').trim();
    if (id) return `#${id}`;

    const shadowHost = getShadowHost(el);
    const hostId = String(shadowHost?.id || safeGetAttr(shadowHost, 'id') || '').trim();
    if (hostId) return `#${hostId}`;

    const firstCls = getElementClasses(el).find((cls) => {
        const lower = cls.toLowerCase();
        return lower && !lower.startsWith('st-') && !DYNAMIC_STATE_CLASSES.has(lower);
    });
    if (firstCls) return `.${firstCls}`;

    return 'Nút nổi';
}

/**
 * @param {any} el
 * @param {string} camel
 * @param {string} kebab
 * @returns {string}
 */
function readInlineCssProp(el, camel, kebab) {
    const st = el?.style;
    if (!st) return '';
    if (typeof st.getPropertyValue === 'function') {
        const v = st.getPropertyValue(kebab);
        if (v != null && v !== '') return String(v).trim().toLowerCase();
    }
    return String(st[camel] ?? '').trim().toLowerCase();
}

/**
 * Fast inline-style rejection before invoking getComputedStyle/getBoundingClientRect.
 * Pass checkVisibility=false for wrapper/container scans because CSS visibility:visible on a child
 * overrides an ancestor's visibility:hidden.
 * @param {any} el
 * @param {boolean} checkVisibility
 * @returns {boolean}
 */
function isInlineHiddenFast(el, checkVisibility) {
    if (!el) return true;
    if (el.hidden === true) return true;
    if (readInlineCssProp(el, 'display', 'display') === 'none') return true;
    const rawOp = readInlineCssProp(el, 'opacity', 'opacity');
    if (rawOp !== '') {
        const op = Number.parseFloat(rawOp);
        if (Number.isFinite(op) && op <= 0.1) return true;
    }
    if (checkVisibility && safeGetAttr(el, 'data-st-dock') !== 'parked') {
        const vis = readInlineCssProp(el, 'visibility', 'visibility');
        if (vis === 'hidden' || vis === 'collapse') return true;
    }
    return false;
}

/**
 * @param {any} el
 * @param {{ body: any, viewportW: number, viewportH: number, getComputedStyleFn: Function }} opts
 * @returns {ClassifiedWidget | null}
 */
export function classifyFloatingWidget(el, opts) {
    if (!el || !opts) return null;
    if (isDenyListedElement(el)) return null;
    if (isInlineHiddenFast(el, true)) return null;

    const cs = safeGetComputedStyle(el, opts.getComputedStyleFn);
    const pos = readCssProp(cs, 'position', 'position');
    if (pos !== 'fixed' && pos !== 'absolute') return null;

    const display = readCssProp(cs, 'display', 'display');
    if (display === 'none') return null;

    const visibility = readCssProp(cs, 'visibility', 'visibility');
    if (visibility === 'hidden' || visibility === 'collapse') return null;

    const rawOpacity = readCssProp(cs, 'opacity', 'opacity');
    const opacity = rawOpacity === '' ? 1 : Number.parseFloat(rawOpacity);
    if (!Number.isFinite(opacity) || opacity <= 0.1) return null;

    const pointerEvents = readCssProp(cs, 'pointerEvents', 'pointer-events');
    if (pointerEvents === 'none') return null;

    if (typeof el.getBoundingClientRect !== 'function') return null;
    const rawRect = el.getBoundingClientRect();
    if (!rawRect) return null;

    const left = Number(rawRect.left);
    const top = Number(rawRect.top);
    const width = Number(rawRect.width);
    const height = Number(rawRect.height);
    if (!Number.isFinite(left) || !Number.isFinite(top) || !Number.isFinite(width) || !Number.isFinite(height)) {
        return null;
    }

    const viewportW = Number(opts.viewportW) || 0;
    const viewportH = Number(opts.viewportH) || 0;
    if (viewportW <= 0 || viewportH <= 0) return null;

    const right = Number.isFinite(rawRect.right) ? Number(rawRect.right) : left + width;
    const bottom = Number.isFinite(rawRect.bottom) ? Number(rawRect.bottom) : top + height;
    const visW = Math.min(right, viewportW) - Math.max(left, 0);
    const visH = Math.min(bottom, viewportH) - Math.max(top, 0);
    if (visW < 12 || visH < 12) return null;

    /** @type {'icon' | 'pill' | null} */
    let kind = null;
    const isStandardIcon = (
        width >= 20 && width <= 96
        && height >= 20 && height <= 96
        && width < viewportW * 0.35
        && height < viewportH * 0.20
    );
    const isSlimVerticalTab = (
        width >= 14 && width <= 44
        && height >= 36 && height <= 140
        && height >= width * 1.8
        && height < viewportH * 0.25
    );
    if (isStandardIcon || isSlimVerticalTab) {
        kind = 'icon';
    } else if (
        width >= 97 && width <= 190
        && height >= 20 && height <= 56
        && (viewportW > 540 || width < viewportW * 0.50)
    ) {
        kind = 'pill';
    }

    if (!kind) return null;
    if (pos === 'absolute' && !getNearestFixedWrapperAncestor(el, opts.body, opts.getComputedStyleFn)) {
        return null;
    }
    if (hasFixedContainingBlockAncestor(el, opts.body, opts.getComputedStyleFn)) return null;

    return {
        kind,
        rect: { left, top, width, height },
        fingerprint: computeWidgetFingerprint(el),
        label: resolveFriendlyLabel(el),
    };
}

/**
 * @param {Array<{ id: string, kind: 'icon' | 'pill', width: number, height: number }>} widgets
 * @param {{ viewportW: number, viewportH: number, edge: 'left' | 'right', page: number, pageSize?: number }} opts
 * @returns {{
 *   panelRect: SimpleRect,
 *   slots: Array<{ id: string, left: number, top: number, scale: number, kind: 'icon' | 'pill' }>,
 *   page: number,
 *   totalPages: number,
 * }}
 */
export function computeDockProjectionLayout(widgets, opts) {
    const list = Array.isArray(widgets) ? widgets : [];
    const viewportW = Math.max(160, Number(opts?.viewportW) || 390);
    const viewportH = Math.max(160, Number(opts?.viewportH) || 844);
    const edge = opts?.edge === 'left' ? 'left' : 'right';
    const pageSize = Math.max(1, Math.floor(Number(opts?.pageSize) || DEFAULT_PAGE_SIZE));
    const totalPages = Math.max(1, Math.ceil(list.length / pageSize));
    const page = Math.min(totalPages - 1, Math.max(0, Math.floor(Number(opts?.page) || 0)));

    const pageItems = list.slice(page * pageSize, (page + 1) * pageSize);
    const icons = pageItems.filter((w) => w.kind === 'icon');
    const pills = pageItems.filter((w) => w.kind === 'pill');

    const cols = viewportW <= 540 ? 3 : 4;
    const cellSize = 52;
    const gap = 8;
    const padX = 12;
    const padTop = 44;
    const padBottom = 12;
    const footerH = totalPages > 1 ? 48 : 0;

    const gridW = cols * cellSize + (cols - 1) * gap;
    const iconRows = icons.length > 0 ? Math.ceil(icons.length / cols) : 0;
    const iconZoneH = iconRows > 0 ? iconRows * cellSize + (iconRows - 1) * gap : 0;

    const pillGap = 8;
    const zoneGap = icons.length > 0 && pills.length > 0 ? 10 : 0;
    let maxPillW = 0;
    let pillZoneH = 0;
    for (let i = 0; i < pills.length; i++) {
        const pw = Math.max(1, Math.ceil(pills[i].width));
        const ph = Math.max(36, Math.ceil(pills[i].height));
        if (pw > maxPillW) maxPillW = pw;
        pillZoneH += ph + (i > 0 ? pillGap : 0);
    }

    const innerContentW = Math.max(gridW, maxPillW);
    const maxPanelW = Math.max(120, viewportW - 16);
    const width = Math.min(innerContentW + padX * 2, maxPanelW);

    const contentH = pageItems.length === 0 ? 48 : iconZoneH + zoneGap + pillZoneH;
    const maxPanelH = Math.max(120, viewportH - 16);
    const height = Math.min(padTop + contentH + footerH + padBottom, maxPanelH);

    const preferredLeft = edge === 'left' ? 12 : viewportW - width - 12;
    const left = Math.round(Math.max(8, Math.min(preferredLeft, viewportW - width - 8)));
    const preferredTop = Math.round((viewportH - height) / 2);
    const top = Math.round(Math.max(8, Math.min(preferredTop, viewportH - height - 8)));

    /** @type {Array<{ id: string, left: number, top: number, scale: number, kind: 'icon' | 'pill' }>} */
    const slots = [];

    const availW = Math.max(0, width - padX * 2);
    const gridLeft = left + padX + Math.max(0, Math.floor((availW - gridW) / 2));
    for (let i = 0; i < icons.length; i++) {
        const w = Math.max(1, Number(icons[i].width) || 48);
        const h = Math.max(1, Number(icons[i].height) || 48);
        const scale = Math.min(1, 46 / Math.max(w, h));
        const scaledW = w * scale;
        const scaledH = h * scale;
        const col = i % cols;
        const row = Math.floor(i / cols);
        const cellLeft = gridLeft + col * (cellSize + gap);
        const cellTop = top + padTop + row * (cellSize + gap);
        slots.push({
            id: icons[i].id,
            left: Math.round(cellLeft + (cellSize - scaledW) / 2),
            top: Math.round(cellTop + (cellSize - scaledH) / 2),
            scale,
            kind: 'icon',
        });
    }

    let curPillTop = top + padTop + iconZoneH + zoneGap;
    for (let i = 0; i < pills.length; i++) {
        const pw = Math.max(1, Number(pills[i].width) || 120);
        const ph = Math.max(1, Number(pills[i].height) || 34);
        const rowH = Math.max(36, Math.ceil(ph));
        const slotLeft = Math.round(left + padX + Math.max(0, (availW - pw) / 2));
        const slotTop = Math.round(curPillTop + (rowH - ph) / 2);
        slots.push({
            id: pills[i].id,
            left: slotLeft,
            top: slotTop,
            scale: 1,
            kind: 'pill',
        });
        curPillTop += rowH + pillGap;
    }

    return {
        panelRect: { left, top, width, height },
        slots,
        page,
        totalPages,
    };
}

/**
 * @param {any} el
 * @returns {StyleSnapshot}
 */
export function captureStyleSnapshot(el) {
    /** @type {StyleSnapshot} */
    const snapshot = {};
    const style = el?.style;
    for (const prop of DOCK_STYLE_PROPS) {
        let value = '';
        let priority = '';
        if (style) {
            if (typeof style.getPropertyValue === 'function') {
                value = String(style.getPropertyValue(prop) || '');
                priority = typeof style.getPropertyPriority === 'function'
                    ? String(style.getPropertyPriority(prop) || '')
                    : '';
            } else {
                value = String(style[kebabToCamel(prop)] ?? '');
            }
        }
        snapshot[prop] = { value, priority };
    }
    return snapshot;
}

/**
 * @param {any} el
 * @param {StyleSnapshot | null | undefined} snapshot
 */
export function restoreStyleSnapshot(el, snapshot) {
    const style = el?.style;
    if (!style || !snapshot) return;
    for (const prop of DOCK_STYLE_PROPS) {
        const entry = snapshot[prop];
        if (!entry) continue;
        if (entry.value === '') {
            if (typeof style.removeProperty === 'function') {
                style.removeProperty(prop);
            } else {
                style[kebabToCamel(prop)] = '';
            }
        } else if (typeof style.setProperty === 'function') {
            style.setProperty(prop, entry.value, entry.priority || '');
        } else {
            style[kebabToCamel(prop)] = entry.value;
        }
    }
}

/**
 * @param {any} style
 * @param {string} prop
 * @param {string} value
 * @param {string} [priority]
 */
function setStyleProp(style, prop, value, priority = '') {
    if (!style) return;
    if (typeof style.setProperty === 'function') {
        style.setProperty(prop, value, priority);
    } else {
        style[kebabToCamel(prop)] = value;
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
 * @param {string} name
 */
function safeRemoveAttr(el, name) {
    try {
        if (typeof el?.removeAttribute === 'function') el.removeAttribute(name);
    } catch {}
}

/**
 * @param {any} el
 * @param {StyleSnapshot} snapshot
 */
function applyParkStyle(el, snapshot) {
    restoreStyleSnapshot(el, snapshot);
    setStyleProp(el?.style, 'visibility', 'hidden', 'important');
    setStyleProp(el?.style, 'pointer-events', 'none', 'important');
    safeSetAttr(el, 'data-st-dock', 'parked');
}

/**
 * @param {any} el
 * @param {StyleSnapshot} snap
 * @returns {boolean}
 */
function syncParkedInlineGuard(el, snap) {
    const style = el?.style;
    if (!style) return false;
    const hasPriorityApi = typeof style.getPropertyPriority === 'function';
    let needsReassert = false;

    for (const prop of DOCK_STYLE_PROPS) {
        const curVal = typeof style.getPropertyValue === 'function'
            ? String(style.getPropertyValue(prop) || '')
            : String(style[kebabToCamel(prop)] ?? '');
        const curPrio = hasPriorityApi
            ? String(style.getPropertyPriority(prop) || '')
            : '';

        if (prop === 'visibility') {
            if (curVal !== 'hidden' || (hasPriorityApi && curPrio !== 'important')) {
                snap[prop] = { value: curVal, priority: curPrio };
                needsReassert = true;
            }
        } else if (prop === 'pointer-events') {
            if (curVal !== 'none' || (hasPriorityApi && curPrio !== 'important')) {
                snap[prop] = { value: curVal, priority: curPrio };
                needsReassert = true;
            }
        } else {
            snap[prop] = { value: curVal, priority: curPrio };
        }
    }

    if (needsReassert) {
        setStyleProp(style, 'visibility', 'hidden', 'important');
        setStyleProp(style, 'pointer-events', 'none', 'important');
        safeSetAttr(el, 'data-st-dock', 'parked');
    }
    return needsReassert;
}

/**
 * @param {any} el
 * @param {{ left: number, top: number, scale: number, anchorLeft?: number, anchorTop?: number }} slot
 */
function applyProjectionStyle(el, slot) {
    const style = el?.style;
    const anchorLeft = Number(slot.anchorLeft) || 0;
    const anchorTop = Number(slot.anchorTop) || 0;
    const relLeft = Math.round(slot.left - anchorLeft);
    const relTop = Math.round(slot.top - anchorTop);
    setStyleProp(style, 'left', `${relLeft}px`, 'important');
    setStyleProp(style, 'top', `${relTop}px`, 'important');
    setStyleProp(style, 'right', 'auto', 'important');
    setStyleProp(style, 'bottom', 'auto', 'important');
    setStyleProp(style, 'margin', '0', 'important');
    setStyleProp(style, 'z-index', String(DOCK_PROJECTED_Z), 'important');
    setStyleProp(style, 'transform-origin', 'top left', 'important');
    setStyleProp(style, 'transform', slot.scale < 1 ? `scale(${slot.scale})` : 'none', 'important');
    setStyleProp(style, 'visibility', 'visible', 'important');
    setStyleProp(style, 'pointer-events', 'auto', 'important');
    setStyleProp(style, 'transition', 'none', 'important');
    safeSetAttr(el, 'data-st-dock', 'projected');
}

/**
 * @param {any} el
 * @returns {Record<string, string>}
 */
function readCurrentDockInlineValues(el) {
    /** @type {Record<string, string>} */
    const out = {};
    const style = el?.style;
    for (const prop of DOCK_STYLE_PROPS) {
        out[prop] = typeof style?.getPropertyValue === 'function'
            ? String(style.getPropertyValue(prop) || '')
            : String(style?.[kebabToCamel(prop)] ?? '');
    }
    return out;
}

/**
 * @param {any} win
 * @returns {boolean}
 */
function detectMobileEnv(win) {
    try {
        const ua = String(win?.navigator?.userAgent || '');
        if (MOBILE_UA_RE.test(ua)) return true;
        if (typeof win?.matchMedia === 'function' && win.matchMedia('(pointer: coarse)')?.matches) {
            return true;
        }
    } catch {}
    return false;
}

function nowMs() {
    return typeof performance !== 'undefined' && typeof performance.now === 'function'
        ? performance.now()
        : Date.now();
}

/**
 * @param {{
 *   win?: any,
 *   doc?: any,
 *   storage?: any,
 *   isMobile?: boolean,
 *   isLan?: boolean,
 *   deferInitialRescan?: boolean,
 *   bootSettleMs?: number,
 *   onStateChange?: ((snap: FloatingDockState) => void) | null,
 *   onBeforeEnable?: (() => void) | null,
 * }} [opts]
 * @returns {FloatingDockController}
 */
export function createFloatingDockController(opts = {}) {
    const win = opts.win ?? (typeof window !== 'undefined' ? window : globalThis);
    const doc = opts.doc ?? (typeof document !== 'undefined' ? document : win?.document ?? null);
    const storage = opts.storage === undefined ? resolveDefaultStorage(win) : opts.storage;
    const isMobile = typeof opts.isMobile === 'boolean' ? opts.isMobile : detectMobileEnv(win);
    const isLan = typeof opts.isLan === 'boolean' ? opts.isLan : !isLoopbackDockHost(win?.location?.hostname);
    const deferInitialRescan = opts.deferInitialRescan === true;
    const bootSettleMs = Number.isFinite(Number(opts.bootSettleMs)) && Number(opts.bootSettleMs) > 0
        ? Number(opts.bootSettleMs)
        : 0;
    const createdAt = nowMs();
    const onStateChange = typeof opts.onStateChange === 'function' ? opts.onStateChange : null;
    const onBeforeEnable = typeof opts.onBeforeEnable === 'function' ? opts.onBeforeEnable : null;

    let config = readFloatingDockConfig(storage, { isMobile, isLan });
    let isOpen = false;
    let page = 0;
    let totalPages = 1;
    let destroyed = false;

    /**
     * @typedef {{
     *   el: any,
     *   fingerprint: string,
     *   label: string,
     *   id: string,
     *   className: string,
     *   kind: 'icon' | 'pill',
     *   origRect: SimpleRect,
     *   scale: number,
     *   status: 'parked' | 'projected' | 'excluded' | 'released' | 'detected',
     *   preview: WidgetIconPreview | null,
     * }} TrackedWidget
     */

    /** @type {WeakMap<object, WidgetIconPreview>} */
    const previewCache = new WeakMap();
    /** @type {WeakMap<object, StyleSnapshot>} */
    const snapshotMap = new WeakMap();
    /** @type {WeakMap<object, { value: string, priority: string }>} */
    const hostZSnapshotMap = new WeakMap();
    /** @type {Set<any>} */
    const boostedHosts = new Set();
    /** @type {Map<any, { left: number, top: number, scale: number, centerX: number, centerY: number, kind: 'icon' | 'pill', anchorLeft: number, anchorTop: number, appliedValues: Record<string, string> }>} */
    const projectedSlotByEl = new Map();
    /** @type {Map<any, TrackedWidget>} */
    const trackedByEl = new Map();
    /** @type {TrackedWidget[]} */
    let trackedList = [];
    /** @type {Set<any>} */
    const releasedEls = new Set();
    /** @type {Set<any>} */
    const dormantParkedEls = new Set();
    /** @type {Set<any>} */
    const knownWidgetWrappers = new Set();
    /** @type {any[]} */
    let observedWrappers = [];
    /** @type {any[]} */
    let observedStyleTargets = [];
    let applyingOwnStyle = false;

    /** @type {any} */
    let rootEl = null;
    /** @type {any} */
    let triggerEl = null;
    /** @type {any} */
    let scrimEl = null;
    /** @type {any} */
    let panelEl = null;
    /** @type {any} */
    let panelCountEl = null;
    /** @type {any} */
    let panelBodyEl = null;
    /** @type {any} */
    let paginationEl = null;
    /** @type {any} */
    let pageInfoEl = null;
    /** @type {any} */
    let prevBtnEl = null;
    /** @type {any} */
    let nextBtnEl = null;

    /** @type {any} */
    let mutationObserver = null;
    /** @type {any} */
    let deferredTimer = null;
    /** @type {any} */
    let deferredIdleId = null;
    /** @type {any} */
    let collapseTimer = null;
    /** @type {Set<any>} */
    const activeProbeTimers = new Set();
    /** @type {Set<any>} */
    const activeProbeRafs = new Set();
    /** @type {any} */
    let dragRafId = null;
    /** @type {{ startX: number, startY: number, startPct: number, pendingPct: number, moved: boolean, pointerId: any } | null} */
    let dragState = null;
    let suppressClickUntil = 0;
    let openListenersAttached = false;
    let resizeAttached = false;

    const getViewportW = () => Number(win?.innerWidth) || Number(doc?.documentElement?.clientWidth) || 1280;
    const getViewportH = () => Number(win?.innerHeight) || Number(doc?.documentElement?.clientHeight) || 800;
    const getCS = (el) => {
        if (typeof win?.getComputedStyle === 'function') return win.getComputedStyle(el);
        if (typeof globalThis.getComputedStyle === 'function') return globalThis.getComputedStyle(el);
        return {};
    };

    const isBusy = () => Boolean(
        globalThis.__ST_IS_SCROLLING__ === true
        || win?.__ST_IS_SCROLLING__ === true
        || globalThis.__ST_STREAM_ACTIVE__ === true
        || win?.__ST_STREAM_ACTIVE__ === true,
    );
    const isChatSwitching = () => Boolean(
        globalThis.__ST_V9_CHAT_SWITCHING__ === true
        || win?.__ST_V9_CHAT_SWITCHING__ === true,
    );

    const scheduleTimeout = (fn, ms) => {
        const st = typeof win?.setTimeout === 'function' ? win.setTimeout.bind(win) : setTimeout;
        return st(fn, ms);
    };
    const clearScheduledTimeout = (id) => {
        if (id == null) return;
        const ct = typeof win?.clearTimeout === 'function' ? win.clearTimeout.bind(win) : clearTimeout;
        ct(id);
    };
    const scheduleRaf = (fn) => {
        if (typeof win?.requestAnimationFrame === 'function') return win.requestAnimationFrame(fn);
        return scheduleTimeout(() => fn(nowMs()), 16);
    };
    const cancelScheduledRaf = (id) => {
        if (id == null) return;
        if (typeof win?.cancelAnimationFrame === 'function') win.cancelAnimationFrame(id);
        else clearScheduledTimeout(id);
    };

    /**
     * @param {any} el
     * @returns {StyleSnapshot}
     */
    function ensureSnapshot(el) {
        let snap = snapshotMap.get(el);
        if (!snap) {
            snap = captureStyleSnapshot(el);
            snapshotMap.set(el, snap);
        }
        return snap;
    }

    /**
     * @param {any} el
     */
    function restoreElement(el) {
        projectedSlotByEl.delete(el);
        dormantParkedEls.delete(el);
        const snap = snapshotMap.get(el);
        if (snap) {
            restoreStyleSnapshot(el, snap);
            snapshotMap.delete(el);
        }
        if (safeGetAttr(el, 'data-st-dock') != null) safeRemoveAttr(el, 'data-st-dock');
    }

    /**
     * @param {any} el
     */
    function recordWidgetWrappers(el) {
        if (!el || !doc?.body) return;
        let cur = el.parentNode ?? el.parentElement ?? null;
        let steps = 0;
        while (cur && cur !== doc.body && cur !== doc.documentElement && steps < 16) {
            steps++;
            if (cur.nodeType === 11) {
                if (knownWidgetWrappers.size < MAX_OBSERVED_WRAPPERS) knownWidgetWrappers.add(cur);
                cur = cur.host ?? null;
                continue;
            }
            if (cur.nodeType === 1) {
                if (knownWidgetWrappers.size < MAX_OBSERVED_WRAPPERS) knownWidgetWrappers.add(cur);
            }
            cur = cur.parentElement ?? cur.parentNode ?? null;
        }
    }

    /**
     * @returns {any[]}
     */
    function collectGuardedStyleTargets() {
        /** @type {any[]} */
        const out = [];
        /** @type {Set<any>} */
        const seen = new Set();
        for (const entry of trackedList) {
            if (entry.status !== 'projected' && entry.status !== 'parked') continue;
            if (!seen.has(entry.el)) {
                seen.add(entry.el);
                out.push(entry.el);
            }
        }
        for (const el of dormantParkedEls) {
            if (el && el.isConnected !== false && !seen.has(el)) {
                seen.add(el);
                out.push(el);
            }
        }
        return out.slice(0, MAX_STYLE_OBSERVED);
    }

    /**
     * @param {Set<any>} activeHosts
     */
    function restoreUnusedBoostedHosts(activeHosts) {
        for (const host of Array.from(boostedHosts)) {
            if (activeHosts.has(host)) continue;
            const prev = hostZSnapshotMap.get(host);
            const style = host?.style;
            if (style && prev) {
                if (prev.value === '') {
                    if (typeof style.removeProperty === 'function') style.removeProperty('z-index');
                    else style.zIndex = '';
                } else if (typeof style.setProperty === 'function') {
                    style.setProperty('z-index', prev.value, prev.priority || '');
                } else {
                    style.zIndex = prev.value;
                }
            }
            hostZSnapshotMap.delete(host);
            boostedHosts.delete(host);
        }
    }

    /**
     * @param {any} host
     */
    function ensureShadowHostBoosted(host) {
        if (!host || !host.style) return;
        const cs = safeGetComputedStyle(host, getCS);
        const rawZ = readCssProp(cs, 'zIndex', 'z-index');
        let effectiveZ = Number.parseInt(rawZ, 10);
        if (!Number.isFinite(effectiveZ)) {
            if (rawZ === 'auto' && readCssProp(cs, 'position', 'position') !== 'static') {
                effectiveZ = 0;
            } else {
                return;
            }
        }
        if (effectiveZ >= DOCK_PROJECTED_Z) return;
        if (!hostZSnapshotMap.has(host)) {
            const value = typeof host.style.getPropertyValue === 'function'
                ? String(host.style.getPropertyValue('z-index') || '')
                : String(host.style.zIndex ?? '');
            const priority = typeof host.style.getPropertyPriority === 'function'
                ? String(host.style.getPropertyPriority('z-index') || '')
                : '';
            hostZSnapshotMap.set(host, { value, priority });
        }
        setStyleProp(host.style, 'z-index', String(DOCK_PROJECTED_Z), 'important');
        boostedHosts.add(host);
    }

    function clearProjectedStyleGuard() {
        projectedSlotByEl.clear();
    }

    /**
     * @param {any[]} records
     */
    function processChildListRecords(records) {
        if (destroyed || !config.enabled) return;
        let relevant = false;
        for (const rec of records) {
            const nodes = [...(rec?.addedNodes || []), ...(rec?.removedNodes || [])];
            if (nodes.length === 0) {
                relevant = true;
                break;
            }
            for (const node of nodes) {
                if (node && node !== rootEl && (!rootEl || !rootEl.contains?.(node))) {
                    relevant = true;
                    break;
                }
            }
            if (relevant) break;
        }
        if (relevant) scheduleDeferredRescan();
    }

    function drainSelfStyleRecords() {
        try {
            const drained = mutationObserver?.takeRecords?.();
            if (Array.isArray(drained) && drained.length > 0) {
                const childRecs = drained.filter((r) => r?.type !== 'attributes');
                if (childRecs.length > 0) processChildListRecords(childRecs);
            }
        } catch {}
    }

    /** @param {any[]} records */
    function handleTrackedStyleMutations(records) {
        if (applyingOwnStyle || destroyed || !config.enabled) return;
        /** @type {Set<any>} */
        const touched = new Set();
        for (const rec of records || []) {
            if (rec?.target) touched.add(rec.target);
        }
        if (touched.size === 0) return;

        let needDormantRescan = false;
        applyingOwnStyle = true;
        try {
            for (const el of touched) {
                const entry = trackedByEl.get(el);
                if (isOpen && entry && entry.status === 'projected') {
                    const slot = projectedSlotByEl.get(el);
                    if (!slot) continue;
                    const snap = ensureSnapshot(el);
                    const expected = slot.appliedValues;
                    const style = el.style;
                    const hasPriorityApi = typeof style?.getPropertyPriority === 'function';
                    let needsReassert = false;

                    for (const prop of DOCK_STYLE_PROPS) {
                        const curVal = typeof style?.getPropertyValue === 'function'
                            ? String(style.getPropertyValue(prop) || '')
                            : String(style?.[kebabToCamel(prop)] ?? '');
                        const curPrio = hasPriorityApi
                            ? String(style.getPropertyPriority(prop) || '')
                            : '';
                        if (curVal !== expected[prop] || (hasPriorityApi && curPrio !== 'important')) {
                            snap[prop] = { value: curVal, priority: curPrio };
                            needsReassert = true;
                        }
                    }

                    if (slot.kind === 'icon') {
                        const inlineW = Number.parseFloat(
                            typeof style?.getPropertyValue === 'function' ? style.getPropertyValue('width') : (style?.width || ''),
                        );
                        const inlineH = Number.parseFloat(
                            typeof style?.getPropertyValue === 'function' ? style.getPropertyValue('height') : (style?.height || ''),
                        );
                        if (Number.isFinite(inlineW) && inlineW >= 14 && Number.isFinite(inlineH) && inlineH >= 20) {
                            const nextScale = Math.min(1, 46 / Math.max(inlineW, inlineH));
                            const nextLeft = Math.round(slot.centerX - (inlineW * nextScale) / 2);
                            const nextTop = Math.round(slot.centerY - (inlineH * nextScale) / 2);
                            if (nextScale !== slot.scale || nextLeft !== slot.left || nextTop !== slot.top) {
                                slot.scale = nextScale;
                                slot.left = nextLeft;
                                slot.top = nextTop;
                                entry.scale = nextScale;
                                needsReassert = true;
                            }
                        }
                    }

                    if (needsReassert) {
                        applyProjectionStyle(el, slot);
                        slot.appliedValues = readCurrentDockInlineValues(el);
                    }
                    continue;
                }

                if (entry && entry.status === 'parked') {
                    const snap = ensureSnapshot(el);
                    syncParkedInlineGuard(el, snap);
                    continue;
                }

                if (dormantParkedEls.has(el) && el.isConnected !== false) {
                    const cs = safeGetComputedStyle(el, getCS);
                    const disp = readCssProp(cs, 'display', 'display');
                    const rawOp = readCssProp(cs, 'opacity', 'opacity');
                    const op = rawOp === '' ? 1 : Number.parseFloat(rawOp);
                    if (disp !== 'none' && el.hidden !== true && (!Number.isFinite(op) || op > 0.1)) {
                        const snap = ensureSnapshot(el);
                        syncParkedInlineGuard(el, snap);
                        needDormantRescan = true;
                    }
                }
            }
            drainSelfStyleRecords();
        } finally {
            applyingOwnStyle = false;
        }

        if (needDormantRescan) {
            scheduleDeferredRescan();
        }
    }

    /**
     * @param {TrackedWidget} entry
     * @param {Set<string>} excludedSet
     * @returns {{ excluded: boolean, excludedBy: 'manual' | 'rule' | 'default' | null, matchedRule: string | null }}
     */
    function resolveEntryExclusion(entry, excludedSet) {
        if (excludedSet.has(entry.fingerprint)) {
            return { excluded: true, excludedBy: 'manual', matchedRule: null };
        }
        const meta = { label: entry.label, fingerprint: entry.fingerprint };
        for (const rule of config.customExcluded) {
            if (matchesCustomExclusionRule(entry.el, rule, meta)) {
                return { excluded: true, excludedBy: 'rule', matchedRule: rule };
            }
        }
        const matchedDefault = findMatchingDefaultRule(entry);
        if (matchedDefault) {
            const lower = matchedDefault.toLowerCase();
            const optedIn = config.includedDefaults.some((r) => r.toLowerCase() === lower);
            if (!optedIn) {
                return { excluded: true, excludedBy: 'default', matchedRule: matchedDefault };
            }
        }
        return { excluded: false, excludedBy: null, matchedRule: null };
    }

    /**
     * @returns {FloatingDockConfig}
     */
    function cloneConfig() {
        return {
            ...config,
            excluded: [...config.excluded],
            customExcluded: [...config.customExcluded],
            includedDefaults: [...config.includedDefaults],
        };
    }

    /**
     * @returns {FloatingDockState}
     */
    function buildState() {
        const excludedSet = new Set(config.excluded);
        /** @type {FloatingDockWidgetState[]} */
        const widgets = trackedList.map((entry) => {
            const excl = resolveEntryExclusion(entry, excludedSet);
            return {
                fingerprint: entry.fingerprint,
                label: entry.label,
                id: entry.id,
                className: entry.className,
                kind: entry.kind,
                width: Math.round(entry.origRect.width),
                height: Math.round(entry.origRect.height),
                excluded: excl.excluded,
                excludedBy: excl.excludedBy,
                matchedRule: excl.matchedRule,
                released: releasedEls.has(entry.el),
                status: entry.status,
                preview: entry.preview ?? null,
            };
        });
        const dockedCount = config.enabled
            ? widgets.filter((w) => w.status === 'parked' || w.status === 'projected').length
            : 0;
        const totalDetected = widgets.length;
        const shouldShowMobileBanner = Boolean(
            isMobile && !config.enabled && !config.bannerDismissed && totalDetected >= 3,
        );
        return {
            config: cloneConfig(),
            widgets,
            dockedCount,
            totalDetected,
            isOpen,
            page,
            totalPages,
            shouldShowMobileBanner,
        };
    }

    function emitStateChange() {
        if (!onStateChange || destroyed) return;
        try {
            onStateChange(buildState());
        } catch {}
    }

    function updateTriggerTransform(pct = config.edgeYPercent) {
        if (!triggerEl) return;
        const yPx = Math.round((clampEdgeYPercent(pct) / 100) * getViewportH());
        setStyleProp(triggerEl.style, 'transform', `translate3d(0, ${yPx}px, 0)`);
    }

    function updateChromeUi() {
        if (!rootEl || !triggerEl) return;
        safeSetAttr(rootEl, 'data-edge', config.edge);
        safeSetAttr(rootEl, 'data-style', config.style);
        safeSetAttr(rootEl, 'data-open', isOpen ? '1' : '0');

        const activeCount = trackedList.filter((e) => e.status === 'parked' || e.status === 'projected').length;
        triggerEl.className = `st-dock-trigger st-dock-trigger--${config.style} st-dock-trigger--${config.edge}`;
        safeSetAttr(triggerEl, 'aria-expanded', isOpen ? 'true' : 'false');
        const iconHtml = config.style === 'fab'
            ? SVG_GRID
            : (config.edge === 'left' ? SVG_CHEVRON_RIGHT : SVG_CHEVRON_LEFT);
        triggerEl.innerHTML = `<span class="st-dock-trigger-icon">${iconHtml}</span><span class="st-dock-badge">${activeCount}</span>`;
        updateTriggerTransform(config.edgeYPercent);

        if (panelCountEl) panelCountEl.textContent = String(activeCount);
        if (scrimEl) scrimEl.hidden = !isOpen;
        if (panelEl) panelEl.hidden = !isOpen;
        if (paginationEl) {
            paginationEl.hidden = totalPages <= 1;
        }
        if (pageInfoEl) {
            pageInfoEl.textContent = `${page + 1} / ${totalPages}`;
        }
        if (prevBtnEl) prevBtnEl.disabled = page <= 0;
        if (nextBtnEl) nextBtnEl.disabled = page >= totalPages - 1;
        if (panelBodyEl) {
            panelBodyEl.textContent = activeCount === 0 ? 'Chưa phát hiện nút nổi nào.' : '';
        }
    }

    function clearDeferredRescan() {
        if (deferredTimer != null) {
            clearScheduledTimeout(deferredTimer);
            deferredTimer = null;
        }
        if (deferredIdleId != null) {
            if (typeof win?.cancelIdleCallback === 'function') {
                win.cancelIdleCallback(deferredIdleId);
            } else {
                clearScheduledTimeout(deferredIdleId);
            }
            deferredIdleId = null;
        }
    }

    function clearProbeTimers() {
        if (collapseTimer != null) {
            clearScheduledTimeout(collapseTimer);
            collapseTimer = null;
        }
        for (const t of activeProbeTimers) clearScheduledTimeout(t);
        activeProbeTimers.clear();
        for (const r of activeProbeRafs) cancelScheduledRaf(r);
        activeProbeRafs.clear();
    }

    function scheduleDeferredRescan() {
        if (destroyed || !config.enabled) return;
        const inBootSettle = bootSettleMs > 0 && (nowMs() - createdAt) < bootSettleMs;
        if (inBootSettle || isChatSwitching()) {
            clearDeferredRescan();
            deferredTimer = scheduleTimeout(() => {
                deferredTimer = null;
                if (destroyed || !config.enabled) return;
                if (isBusy() || isChatSwitching()) {
                    scheduleDeferredRescan();
                    return;
                }
                rescan();
            }, BOOT_SETTLE_DEBOUNCE_MS);
            if (deferredTimer && typeof deferredTimer === 'object' && typeof deferredTimer.unref === 'function') {
                deferredTimer.unref();
            }
            return;
        }
        if (isBusy()) {
            if (deferredTimer != null) return;
            deferredTimer = scheduleTimeout(() => {
                deferredTimer = null;
                if (!destroyed && config.enabled) scheduleDeferredRescan();
            }, DEFERRED_RESCAN_MS);
            return;
        }
        if (deferredIdleId != null) return;
        const runScan = () => {
            deferredIdleId = null;
            if (destroyed || !config.enabled) return;
            if (isBusy() || isChatSwitching()) {
                scheduleDeferredRescan();
                return;
            }
            rescan();
        };
        if (typeof win?.requestIdleCallback === 'function') {
            deferredIdleId = win.requestIdleCallback(runScan, { timeout: 400 });
        } else {
            deferredIdleId = scheduleTimeout(runScan, DEFERRED_RESCAN_MS);
        }
    }

    /** @param {any[]} records */
    const onMutationRecords = (records) => {
        if (destroyed || !config.enabled) return;
        if (!Array.isArray(records) || records.length === 0) {
            scheduleDeferredRescan();
            return;
        }
        /** @type {any[]} */
        const attrRecs = [];
        /** @type {any[]} */
        const childRecs = [];
        for (const rec of records) {
            if (rec?.type === 'attributes') {
                attrRecs.push(rec);
            } else {
                childRecs.push(rec);
            }
        }
        if (attrRecs.length > 0) handleTrackedStyleMutations(attrRecs);
        if (childRecs.length > 0) processChildListRecords(childRecs);
    };
    /** @type {any} */ (onMutationRecords).__stBypassCoalescer = true;

    /**
     * @param {any[]} nextWrappers
     * @param {any[]} [nextStyleTargets]
     */
    function syncObserverTargets(nextWrappers, nextStyleTargets = observedStyleTargets) {
        if (destroyed || !config.enabled || !doc?.body || typeof win?.MutationObserver !== 'function') {
            return;
        }
        /** @type {any[]} */
        const mergedWrappers = [];
        /** @type {Set<any>} */
        const seenW = new Set();
        for (const w of [...knownWidgetWrappers, ...nextWrappers]) {
            if (!w || w === doc.body || seenW.has(w)) continue;
            if (w.isConnected === false) {
                knownWidgetWrappers.delete(w);
                continue;
            }
            seenW.add(w);
            mergedWrappers.push(w);
            if (mergedWrappers.length >= MAX_OBSERVED_WRAPPERS) break;
        }

        const styleList = nextStyleTargets.slice(0, MAX_STYLE_OBSERVED);
        const same = mutationObserver
            && mergedWrappers.length === observedWrappers.length
            && mergedWrappers.every((w, idx) => w === observedWrappers[idx])
            && styleList.length === observedStyleTargets.length
            && styleList.every((el, idx) => el === observedStyleTargets[idx]);
        if (same) return;

        if (!mutationObserver) {
            mutationObserver = new win.MutationObserver(onMutationRecords);
        } else {
            mutationObserver.disconnect();
        }
        mutationObserver.observe(doc.body, { childList: true, subtree: false });
        for (const wrapper of mergedWrappers) {
            try {
                mutationObserver.observe(wrapper, { childList: true, subtree: false });
            } catch {}
        }
        for (const el of styleList) {
            try {
                mutationObserver.observe(el, { attributes: true, attributeFilter: ['style', 'hidden', 'class'] });
            } catch {}
        }
        observedWrappers = mergedWrappers;
        observedStyleTargets = styleList;
    }

    function stopObserver() {
        clearDeferredRescan();
        if (mutationObserver) {
            try { mutationObserver.disconnect(); } catch {}
            mutationObserver = null;
        }
        observedWrappers = [];
        observedStyleTargets = [];
    }

    /**
     * @param {any} ev
     * @returns {TrackedWidget | null}
     */
    function findProjectedWidgetHit(ev) {
        const rawPath = typeof ev?.composedPath === 'function' ? ev.composedPath() : null;
        const path = Array.isArray(rawPath) && rawPath.length > 0 ? rawPath : [ev?.target ?? ev];
        for (const node of path) {
            if (!node) continue;
            if (rootEl && (node === rootEl || rootEl.contains?.(node))) return null;
            for (const entry of trackedList) {
                if (entry.status !== 'projected') continue;
                if (entry.el === node || entry.el.contains?.(node)) return entry;
            }
        }
        return null;
    }

    /** @type {WeakMap<object, number>} */
    const lastTapScheduleAt = new WeakMap();

    /** @param {any} ev */
    const onOpenDocTap = (ev) => {
        if (!isOpen || destroyed) return;
        const hit = findProjectedWidgetHit(ev);
        if (!hit) return;

        const now = nowMs();
        const prevAt = lastTapScheduleAt.get(hit.el) || 0;
        if (now - prevAt < 60) return;
        lastTapScheduleAt.set(hit.el, now);

        const rafId = scheduleRaf(() => {
            activeProbeRafs.delete(rafId);
            if (!destroyed && config.enabled) probeAfterTap(hit.el);
        });
        activeProbeRafs.add(rafId);

        const probeTid = scheduleTimeout(() => {
            activeProbeTimers.delete(probeTid);
            if (!destroyed && config.enabled) probeAfterTap(hit.el);
        }, POST_TAP_PROBE_DELAY_MS);
        activeProbeTimers.add(probeTid);

        if (config.autoCollapseAfterTap !== false) {
            if (collapseTimer != null) clearScheduledTimeout(collapseTimer);
            collapseTimer = scheduleTimeout(() => {
                collapseTimer = null;
                if (!destroyed && isOpen) close();
            }, AUTO_COLLAPSE_DELAY_MS);
        }
    };

    /** @param {any} ev */
    const onOpenKeyDown = (ev) => {
        if (isOpen && ev?.key === 'Escape') {
            ev.preventDefault?.();
            close();
        }
    };

    function attachOpenListeners() {
        if (openListenersAttached || typeof doc?.addEventListener !== 'function') return;
        doc.addEventListener('pointerup', onOpenDocTap, true);
        doc.addEventListener('click', onOpenDocTap, true);
        doc.addEventListener('keydown', onOpenKeyDown, true);
        openListenersAttached = true;
    }

    function detachOpenListeners() {
        if (!openListenersAttached || typeof doc?.removeEventListener !== 'function') return;
        doc.removeEventListener('pointerup', onOpenDocTap, true);
        doc.removeEventListener('click', onOpenDocTap, true);
        doc.removeEventListener('keydown', onOpenKeyDown, true);
        openListenersAttached = false;
    }

    const onWindowResize = () => {
        if (destroyed || !config.enabled) return;
        updateTriggerTransform(config.edgeYPercent);
        if (isOpen) applyOpenProjection();
    };

    function attachResizeListener() {
        if (resizeAttached || typeof win?.addEventListener !== 'function') return;
        win.addEventListener('resize', onWindowResize, { passive: true });
        resizeAttached = true;
    }

    function detachResizeListener() {
        if (!resizeAttached || typeof win?.removeEventListener !== 'function') return;
        win.removeEventListener('resize', onWindowResize);
        resizeAttached = false;
    }

    /** @param {any} ev */
    const onDragMove = (ev) => {
        if (!dragState) return;
        if (dragState.pointerId != null && ev?.pointerId != null && ev.pointerId !== dragState.pointerId) return;
        const clientY = Number(ev?.clientY ?? dragState.startY);
        const clientX = Number(ev?.clientX ?? dragState.startX);
        const dy = clientY - dragState.startY;
        const dx = clientX - dragState.startX;
        if (!dragState.moved && Math.hypot(dx, dy) >= DRAG_THRESHOLD_PX) {
            dragState.moved = true;
        }
        if (!dragState.moved) return;

        const vh = Math.max(1, getViewportH());
        const nextY = (dragState.startPct / 100) * vh + dy;
        dragState.pendingPct = clampEdgeYPercent((nextY / vh) * 100);
        if (dragRafId == null) {
            dragRafId = scheduleRaf(() => {
                dragRafId = null;
                if (dragState) updateTriggerTransform(dragState.pendingPct);
            });
        }
    };

    /** @param {any} ev */
    const onDragEnd = (ev) => {
        if (!dragState) return;
        if (dragState.pointerId != null && ev?.pointerId != null && ev.pointerId !== dragState.pointerId) return;
        const state = dragState;
        dragState = null;

        detachDragListeners();
        if (dragRafId != null) {
            cancelScheduledRaf(dragRafId);
            dragRafId = null;
        }
        try {
            if (state.pointerId != null) triggerEl?.releasePointerCapture?.(state.pointerId);
        } catch {}

        suppressClickUntil = nowMs() + (state.moved || ev?.type === 'pointercancel' ? 250 : 350);
        if (state.moved) {
            setEdgeYPercent(Math.round(state.pendingPct));
        } else if (ev?.type !== 'pointercancel') {
            toggle();
        }
    };

    function attachDragListeners() {
        if (typeof triggerEl?.addEventListener === 'function') {
            triggerEl.addEventListener('pointermove', onDragMove);
            triggerEl.addEventListener('pointerup', onDragEnd);
            triggerEl.addEventListener('pointercancel', onDragEnd);
        }
        if (typeof win?.addEventListener === 'function') {
            win.addEventListener('pointermove', onDragMove);
            win.addEventListener('pointerup', onDragEnd);
            win.addEventListener('pointercancel', onDragEnd);
        }
    }

    function detachDragListeners() {
        if (typeof triggerEl?.removeEventListener === 'function') {
            triggerEl.removeEventListener('pointermove', onDragMove);
            triggerEl.removeEventListener('pointerup', onDragEnd);
            triggerEl.removeEventListener('pointercancel', onDragEnd);
        }
        if (typeof win?.removeEventListener === 'function') {
            win.removeEventListener('pointermove', onDragMove);
            win.removeEventListener('pointerup', onDragEnd);
            win.removeEventListener('pointercancel', onDragEnd);
        }
    }

    function mountChrome() {
        if (rootEl || !doc?.body || typeof doc.createElement !== 'function') return;
        if (typeof doc.body.appendChild !== 'function') return;

        rootEl = doc.createElement('div');
        rootEl.id = 'st_sb_floating_dock';
        rootEl.className = 'st-dock-root';

        triggerEl = doc.createElement('button');
        triggerEl.id = 'st_sb_dock_trigger';
        safeSetAttr(triggerEl, 'type', 'button');
        safeSetAttr(triggerEl, 'aria-label', 'Bộ gom nút nổi ST-LagFix');
        safeSetAttr(triggerEl, 'aria-controls', 'st_sb_dock_panel');

        scrimEl = doc.createElement('div');
        scrimEl.id = 'st_sb_dock_scrim';
        scrimEl.className = 'st-dock-scrim';
        scrimEl.hidden = true;

        panelEl = doc.createElement('div');
        panelEl.id = 'st_sb_dock_panel';
        panelEl.className = 'st-dock-panel';
        safeSetAttr(panelEl, 'role', 'dialog');
        safeSetAttr(panelEl, 'aria-label', 'Khay nút nổi ST-LagFix');
        panelEl.hidden = true;

        const headerEl = doc.createElement('div');
        headerEl.className = 'st-dock-panel-header';

        const titleEl = doc.createElement('span');
        titleEl.className = 'st-dock-panel-title';
        titleEl.textContent = 'Nút nổi ';

        panelCountEl = doc.createElement('span');
        panelCountEl.className = 'st-dock-panel-count';
        panelCountEl.textContent = '0';
        titleEl.appendChild?.(panelCountEl);

        const closeBtn = doc.createElement('button');
        closeBtn.id = 'st_sb_dock_close';
        closeBtn.className = 'st-dock-close-btn';
        safeSetAttr(closeBtn, 'type', 'button');
        safeSetAttr(closeBtn, 'aria-label', 'Đóng khay nút nổi');
        closeBtn.innerHTML = SVG_CLOSE;

        headerEl.appendChild?.(titleEl);
        headerEl.appendChild?.(closeBtn);

        panelBodyEl = doc.createElement('div');
        panelBodyEl.className = 'st-dock-panel-body';

        paginationEl = doc.createElement('div');
        paginationEl.className = 'st-dock-pagination';
        paginationEl.hidden = true;

        prevBtnEl = doc.createElement('button');
        prevBtnEl.id = 'st_sb_dock_prev';
        prevBtnEl.className = 'st-dock-page-btn';
        safeSetAttr(prevBtnEl, 'type', 'button');
        safeSetAttr(prevBtnEl, 'aria-label', 'Trang trước');
        prevBtnEl.innerHTML = SVG_CHEVRON_LEFT;

        pageInfoEl = doc.createElement('span');
        pageInfoEl.className = 'st-dock-page-info';
        pageInfoEl.textContent = '1 / 1';

        nextBtnEl = doc.createElement('button');
        nextBtnEl.id = 'st_sb_dock_next';
        nextBtnEl.className = 'st-dock-page-btn';
        safeSetAttr(nextBtnEl, 'type', 'button');
        safeSetAttr(nextBtnEl, 'aria-label', 'Trang sau');
        nextBtnEl.innerHTML = SVG_CHEVRON_RIGHT;

        paginationEl.appendChild?.(prevBtnEl);
        paginationEl.appendChild?.(pageInfoEl);
        paginationEl.appendChild?.(nextBtnEl);

        panelEl.appendChild?.(headerEl);
        panelEl.appendChild?.(panelBodyEl);
        panelEl.appendChild?.(paginationEl);

        rootEl.appendChild?.(triggerEl);
        rootEl.appendChild?.(scrimEl);
        rootEl.appendChild?.(panelEl);
        doc.body.appendChild(rootEl);

        triggerEl.addEventListener?.('pointerdown', (ev) => {
            if (ev?.button != null && ev.button !== 0) return;
            dragState = {
                startX: Number(ev?.clientX ?? 0),
                startY: Number(ev?.clientY ?? 0),
                startPct: config.edgeYPercent,
                pendingPct: config.edgeYPercent,
                moved: false,
                pointerId: ev?.pointerId ?? null,
            };
            try {
                if (dragState.pointerId != null) triggerEl.setPointerCapture?.(dragState.pointerId);
            } catch {}
            attachDragListeners();
        });
        triggerEl.addEventListener?.('click', () => {
            if (nowMs() < suppressClickUntil) return;
            toggle();
        });
        scrimEl.addEventListener?.('click', () => {
            if (nowMs() < suppressClickUntil) return;
            close();
        });
        closeBtn.addEventListener?.('click', () => close());
        prevBtnEl.addEventListener?.('click', () => setPage(page - 1));
        nextBtnEl.addEventListener?.('click', () => setPage(page + 1));

        updateChromeUi();
    }

    function unmountChrome() {
        detachDragListeners();
        dragState = null;
        if (dragRafId != null) {
            cancelScheduledRaf(dragRafId);
            dragRafId = null;
        }
        if (rootEl) {
            try {
                if (typeof rootEl.remove === 'function') rootEl.remove();
                else rootEl.parentElement?.removeChild?.(rootEl);
            } catch {}
        }
        rootEl = null;
        triggerEl = null;
        scrimEl = null;
        panelEl = null;
        panelCountEl = null;
        panelBodyEl = null;
        paginationEl = null;
        pageInfoEl = null;
        prevBtnEl = null;
        nextBtnEl = null;
    }

    function applyOpenProjection() {
        const excludedSet = new Set(config.excluded);
        /** @type {TrackedWidget[]} */
        const dockable = [];
        for (const entry of trackedList) {
            const excl = resolveEntryExclusion(entry, excludedSet);
            if (excl.excluded) {
                releasedEls.delete(entry.el);
                if (snapshotMap.has(entry.el) || safeGetAttr(entry.el, 'data-st-dock') != null) {
                    restoreElement(entry.el);
                }
                entry.scale = 1;
                entry.status = 'excluded';
            } else if (releasedEls.has(entry.el)) {
                entry.scale = 1;
                entry.status = 'released';
            } else {
                dockable.push(entry);
            }
        }
        const layout = computeDockProjectionLayout(
            dockable.map((e) => ({
                id: e.fingerprint,
                kind: e.kind,
                width: e.origRect.width,
                height: e.origRect.height,
            })),
            {
                viewportW: getViewportW(),
                viewportH: getViewportH(),
                edge: config.edge,
                page,
                pageSize: DEFAULT_PAGE_SIZE,
            },
        );
        page = layout.page;
        totalPages = layout.totalPages;

        /** @type {Map<string, { left: number, top: number, scale: number }>} */
        const slotById = new Map();
        for (const s of layout.slots) slotById.set(s.id, s);

        if (panelEl) {
            setStyleProp(panelEl.style, 'left', `${layout.panelRect.left}px`);
            setStyleProp(panelEl.style, 'top', `${layout.panelRect.top}px`);
            setStyleProp(panelEl.style, 'width', `${layout.panelRect.width}px`);
            setStyleProp(panelEl.style, 'height', `${layout.panelRect.height}px`);
        }

        /** @type {Set<any>} */
        const activeHosts = new Set();
        /** @type {TrackedWidget[]} */
        const projectedEntries = [];
        projectedSlotByEl.clear();

        applyingOwnStyle = true;
        try {
            for (const entry of dockable) {
                const snap = ensureSnapshot(entry.el);
                const slot = slotById.get(entry.fingerprint);
                if (slot) {
                    const cs = safeGetComputedStyle(entry.el, getCS);
                    let anchorLeft = 0;
                    let anchorTop = 0;
                    if (readCssProp(cs, 'position', 'position') === 'absolute') {
                        const fixedAnc = getNearestFixedWrapperAncestor(entry.el, doc?.body, getCS);
                        const ar = fixedAnc && typeof fixedAnc.getBoundingClientRect === 'function'
                            ? fixedAnc.getBoundingClientRect()
                            : null;
                        if (ar && Number.isFinite(ar.left) && Number.isFinite(ar.top)) {
                            anchorLeft = Number(ar.left);
                            anchorTop = Number(ar.top);
                        }
                    }
                    const slotInfo = {
                        left: slot.left,
                        top: slot.top,
                        scale: slot.scale,
                        centerX: slot.left + (entry.origRect.width * slot.scale) / 2,
                        centerY: slot.top + (entry.origRect.height * slot.scale) / 2,
                        kind: entry.kind,
                        anchorLeft,
                        anchorTop,
                        appliedValues: {},
                    };
                    entry.scale = slot.scale;
                    applyProjectionStyle(entry.el, slotInfo);
                    slotInfo.appliedValues = readCurrentDockInlineValues(entry.el);
                    entry.status = 'projected';
                    projectedSlotByEl.set(entry.el, slotInfo);
                    projectedEntries.push(entry);

                    const host = getShadowHost(entry.el);
                    if (host) {
                        ensureShadowHostBoosted(host);
                        if (boostedHosts.has(host)) activeHosts.add(host);
                    }
                } else {
                    entry.scale = 1;
                    applyParkStyle(entry.el, snap);
                    entry.status = 'parked';
                }
            }
            drainSelfStyleRecords();
        } finally {
            applyingOwnStyle = false;
        }
        restoreUnusedBoostedHosts(activeHosts);
        syncObserverTargets(observedWrappers, collectGuardedStyleTargets());
        updateChromeUi();
    }

    function applyParkedState() {
        clearProjectedStyleGuard();
        restoreUnusedBoostedHosts(new Set());
        const excludedSet = new Set(config.excluded);
        let dockableCount = 0;

        applyingOwnStyle = true;
        try {
            for (const entry of trackedList) {
                const excl = resolveEntryExclusion(entry, excludedSet);
                if (excl.excluded) {
                    releasedEls.delete(entry.el);
                    if (snapshotMap.has(entry.el) || safeGetAttr(entry.el, 'data-st-dock') != null) {
                        restoreElement(entry.el);
                    }
                    entry.scale = 1;
                    entry.status = 'excluded';
                } else if (releasedEls.has(entry.el)) {
                    entry.scale = 1;
                    entry.status = 'released';
                } else {
                    dockableCount++;
                    const snap = ensureSnapshot(entry.el);
                    entry.scale = 1;
                    applyParkStyle(entry.el, snap);
                    entry.status = 'parked';
                }
            }
            drainSelfStyleRecords();
        } finally {
            applyingOwnStyle = false;
        }
        totalPages = Math.max(1, Math.ceil(dockableCount / DEFAULT_PAGE_SIZE));
        if (page >= totalPages) page = totalPages - 1;
        syncObserverTargets(observedWrappers, collectGuardedStyleTargets());
        updateChromeUi();
    }

    /**
     * @param {any} el
     * @param {'icon' | 'pill'} kind
     * @param {SimpleRect} origRect
     * @param {number} scale
     * @param {boolean} isParkedByUs
     * @returns {boolean}
     */
    function hasExpandedContent(el, kind, origRect, scale, isParkedByUs) {
        const effScale = scale > 0 && scale < 1 ? scale : 1;

        /**
         * @param {any} node
         * @param {boolean} isRoot
         * @returns {boolean}
         */
        const exceedsLimit = (node, isRoot) => {
            if (!node || typeof node.getBoundingClientRect !== 'function') return false;
            if (!isRoot) {
                const cs = safeGetComputedStyle(node, getCS);
                if (readCssProp(cs, 'display', 'display') === 'none') return false;
                if (!isParkedByUs && readCssProp(cs, 'visibility', 'visibility') === 'hidden') return false;
                const inlineVis = node.style?.getPropertyValue?.('visibility') || node.style?.visibility || '';
                if (inlineVis === 'hidden') return false;
            }
            const r = node.getBoundingClientRect();
            if (!r) return false;
            const rawW = Number(r.width) || 0;
            const rawH = Number(r.height) || 0;
            const effW = Math.max(rawW, rawW / effScale);
            const effH = Math.max(rawH, rawH / effScale);
            if (kind === 'pill') {
                const widthLimit = Math.max(EXPAND_RELEASE_THRESHOLD_PX, origRect.width + (isRoot ? 20 : 12));
                return effH > EXPAND_RELEASE_THRESHOLD_PX || effW > widthLimit;
            }
            return effW > EXPAND_RELEASE_THRESHOLD_PX || effH > EXPAND_RELEASE_THRESHOLD_PX;
        };

        if (exceedsLimit(el, true)) return true;

        const stack = getElementChildren(el);
        let visited = 0;
        while (stack.length > 0 && visited < 200) {
            const child = stack.shift();
            visited++;
            if (!child) continue;
            if (exceedsLimit(child, false)) return true;
            const kids = getElementChildren(child);
            for (let i = 0; i < kids.length; i++) stack.push(kids[i]);
        }
        return false;
    }

    /**
     * Phase-separated scan: Phase 1 reads computed styles and rects only;
     * Phase 2 mutates DOM styles and attributes in a single batched pass.
     * @returns {FloatingDockState}
     */
    function rescan() {
        if (destroyed || !doc?.body) {
            trackedList = [];
            trackedByEl.clear();
            return buildState();
        }

        const body = doc.body;
        const viewportW = getViewportW();
        const viewportH = getViewportH();
        const bodyChildren = getElementChildren(body);

        /** @type {any[]} */
        const candidates = [];
        /** @type {any[]} */
        const nextWrappers = [];

        // Phase 1: read-only discovery & classification (supports multi-level zero-area wrappers & open Shadow DOM)
        /** @type {Array<{ node: any, depth: number }>} */
        const scanQueue = bodyChildren.map((node) => ({ node, depth: 0 }));
        /** @type {Set<any>} */
        const expandedWrappers = new Set();
        let visitedWrappers = 0;

        while (scanQueue.length > 0) {
            const curItem = scanQueue.shift();
            if (!curItem) break;
            const { node, depth } = curItem;
            if (!node || node === rootEl || isStructurallyDenyListed(node)) continue;

            const existing = trackedByEl.get(node);
            if ((existing && (existing.status === 'parked' || existing.status === 'projected')) || dormantParkedEls.has(node)) {
                candidates.push(node);
                continue;
            }

            if (isInlineHiddenFast(node, false)) continue;

            const cs = safeGetComputedStyle(node, getCS);
            if (readCssProp(cs, 'display', 'display') === 'none') continue;
            const pe = readCssProp(cs, 'pointerEvents', 'pointer-events');
            const rect = typeof node.getBoundingClientRect === 'function' ? node.getBoundingClientRect() : null;
            const isZeroArea = rect != null && (rect.width <= 1 || rect.height <= 1);
            const isWrapper = isZeroArea || pe === 'none';

            if (isWrapper && depth < MAX_WRAPPER_DEPTH && visitedWrappers < MAX_VISITED_WRAPPERS) {
                visitedWrappers++;
                expandedWrappers.add(node);
                nextWrappers.push(node);
                const nested = getElementChildren(node);
                for (const grand of nested) {
                    if (grand && grand !== rootEl) scanQueue.push({ node: grand, depth: depth + 1 });
                }
                if (node.shadowRoot) {
                    expandedWrappers.add(node.shadowRoot);
                    nextWrappers.push(node.shadowRoot);
                    const shadowKids = getElementChildren(node.shadowRoot);
                    for (const sChild of shadowKids) {
                        if (sChild && sChild !== rootEl) scanQueue.push({ node: sChild, depth: depth + 1 });
                    }
                }
            } else {
                candidates.push(node);
            }
        }

        // Also inspect direct children of known widget wrappers even if their modal temporarily expanded their height
        for (const knownWrap of Array.from(knownWidgetWrappers)) {
            if (!knownWrap || knownWrap.isConnected === false) {
                knownWidgetWrappers.delete(knownWrap);
                continue;
            }
            if (expandedWrappers.has(knownWrap)) continue;
            const kids = getElementChildren(knownWrap);
            for (const kid of kids) {
                if (kid && kid !== rootEl && !isDenyListedElement(kid)) {
                    candidates.push(kid);
                }
            }
        }

        // Also re-check dormant parked widgets in case their extension restored display/hidden
        for (const dormantEl of Array.from(dormantParkedEls)) {
            if (!dormantEl || dormantEl.isConnected === false) {
                dormantParkedEls.delete(dormantEl);
                continue;
            }
            candidates.push(dormantEl);
        }

        /**
         * Reads or reuses cached visual preview strictly inside Phase 1 (read-only).
         * @param {any} el
         * @param {string} label
         * @returns {WidgetIconPreview | null}
         */
        function resolvePhase1Preview(el, label) {
            if (!el || typeof el !== 'object') return null;
            const cached = previewCache.get(el);
            if (cached && !cached.imgPending) return cached;
            try {
                const next = extractWidgetIconPreview(el, {
                    doc,
                    getComputedStyleFn: getCS,
                    label,
                });
                previewCache.set(el, next);
                return next;
            } catch {
                return cached ?? null;
            }
        }

        /** @type {Array<{ el: any, classified: ClassifiedWidget, stillExpanded: boolean, preview: WidgetIconPreview | null }>} */
        const discovered = [];
        /** @type {Set<any>} */
        const seenEls = new Set();

        for (const el of candidates) {
            if (!el || seenEls.has(el)) continue;
            seenEls.add(el);

            const existing = trackedByEl.get(el);
            if (existing && existing.status === 'projected') {
                if (el.isConnected === false || isDenyListedElement(el) || hasFixedContainingBlockAncestor(el, body, getCS)) {
                    continue;
                }
                const cs = safeGetComputedStyle(el, getCS);
                const rawOpacity = readCssProp(cs, 'opacity', 'opacity');
                const opacity = rawOpacity === '' ? 1 : Number.parseFloat(rawOpacity);
                const pos = readCssProp(cs, 'position', 'position');
                const validPos = pos === 'fixed'
                    || (pos === 'absolute' && getNearestFixedWrapperAncestor(el, body, getCS) !== null);
                if (!validPos || readCssProp(cs, 'display', 'display') === 'none' || opacity <= 0.1) {
                    continue;
                }
                const label = resolveFriendlyLabel(el);
                discovered.push({
                    el,
                    classified: {
                        kind: existing.kind,
                        rect: existing.origRect,
                        fingerprint: computeWidgetFingerprint(el),
                        label,
                    },
                    stillExpanded: false,
                    preview: resolvePhase1Preview(el, label),
                });
                continue;
            }

            if ((existing && existing.status === 'parked') || dormantParkedEls.has(el)) {
                const snap = snapshotMap.get(el);
                const adjustedGetCS = (node) => {
                    const cs = safeGetComputedStyle(node, getCS);
                    if (node !== el) return cs;
                    const origVis = snap?.visibility?.value || 'visible';
                    const origPe = snap?.['pointer-events']?.value || 'auto';
                    return {
                        position: readCssProp(cs, 'position', 'position'),
                        display: readCssProp(cs, 'display', 'display'),
                        visibility: origVis,
                        opacity: readCssProp(cs, 'opacity', 'opacity'),
                        pointerEvents: origPe,
                        transform: readCssProp(cs, 'transform', 'transform'),
                        filter: readCssProp(cs, 'filter', 'filter'),
                        perspective: readCssProp(cs, 'perspective', 'perspective'),
                        backdropFilter: readCssProp(cs, 'backdropFilter', 'backdrop-filter'),
                        contain: readCssProp(cs, 'contain', 'contain'),
                        willChange: readCssProp(cs, 'willChange', 'will-change'),
                    };
                };
                const cls = classifyFloatingWidget(el, { body, viewportW, viewportH, getComputedStyleFn: adjustedGetCS });
                if (cls) {
                    dormantParkedEls.delete(el);
                    discovered.push({
                        el,
                        classified: cls,
                        stillExpanded: false,
                        preview: resolvePhase1Preview(el, cls.label),
                    });
                }
                continue;
            }

            const cls = classifyFloatingWidget(el, { body, viewportW, viewportH, getComputedStyleFn: getCS });
            if (cls) {
                const stillExpanded = releasedEls.has(el)
                    ? hasExpandedContent(el, cls.kind, cls.rect, 1, false)
                    : false;
                discovered.push({
                    el,
                    classified: cls,
                    stillExpanded,
                    preview: resolvePhase1Preview(el, cls.label),
                });
            }
        }

        // Phase 2: batched writes & state reconciliation
        /** @type {Set<any>} */
        const nextElSet = new Set(discovered.map((d) => d.el));
        for (const prev of trackedList) {
            if (!nextElSet.has(prev.el)) {
                if (releasedEls.has(prev.el) && prev.el.isConnected !== false && config.enabled) {
                    continue;
                }
                if (
                    prev.status === 'parked'
                    && config.enabled
                    && prev.el.isConnected !== false
                    && !isDenyListedElement(prev.el)
                    && dormantParkedEls.size < MAX_DORMANT_PARKED
                ) {
                    const cs = safeGetComputedStyle(prev.el, getCS);
                    const disp = readCssProp(cs, 'display', 'display');
                    const rawOp = readCssProp(cs, 'opacity', 'opacity');
                    const op = rawOp === '' ? 1 : Number.parseFloat(rawOp);
                    if (disp === 'none' || prev.el.hidden === true || (Number.isFinite(op) && op <= 0.1)) {
                        dormantParkedEls.add(prev.el);
                        continue;
                    }
                }
                if (prev.status === 'parked' || prev.status === 'projected') {
                    restoreElement(prev.el);
                }
                releasedEls.delete(prev.el);
            }
        }

        // Release any dormant element that now matches an exclusion rule
        const dormantExcludedSet = new Set(config.excluded);
        for (const dormantEl of Array.from(dormantParkedEls)) {
            if (dormantEl.isConnected === false || !config.enabled) {
                restoreElement(dormantEl);
                continue;
            }
            const fp = computeWidgetFingerprint(dormantEl);
            const meta = { label: resolveFriendlyLabel(dormantEl), fingerprint: fp };
            const isManualExcl = dormantExcludedSet.has(fp);
            const isRuleExcl = config.customExcluded.some((r) => matchesCustomExclusionRule(dormantEl, r, meta));
            if (isManualExcl || isRuleExcl) {
                restoreElement(dormantEl);
            }
        }

        /** @type {Map<string, number>} */
        const fpCounts = new Map();
        /** @type {TrackedWidget[]} */
        const nextList = [];
        trackedByEl.clear();
        const excludedSet = new Set(config.excluded);

        for (const item of discovered) {
            const baseFp = item.classified.fingerprint;
            const count = (fpCounts.get(baseFp) || 0) + 1;
            fpCounts.set(baseFp, count);
            const fingerprint = count === 1 ? baseFp : `${baseFp}#${count}`;

            /** @type {TrackedWidget} */
            const entry = {
                el: item.el,
                fingerprint,
                label: item.classified.label,
                id: String(item.el.id || safeGetAttr(item.el, 'id') || '').trim(),
                className: getElementClasses(item.el).join(' '),
                kind: item.classified.kind,
                origRect: item.classified.rect,
                scale: 1,
                status: 'detected',
                preview: item.preview ?? null,
            };
            const isExcluded = resolveEntryExclusion(entry, excludedSet).excluded;

            if (releasedEls.has(item.el)) {
                if (item.stillExpanded && !isExcluded && config.enabled) {
                    entry.status = 'released';
                    safeSetAttr(item.el, 'data-st-dock', 'released');
                } else {
                    // Popup closed (or widget excluded/disabled): clear release marker so it re-docks or restores cleanly.
                    releasedEls.delete(item.el);
                    safeRemoveAttr(item.el, 'data-st-dock');
                    entry.status = isExcluded ? 'excluded' : 'detected';
                }
            } else {
                entry.status = isExcluded ? 'excluded' : 'detected';
            }

            nextList.push(entry);
            trackedByEl.set(item.el, entry);
            recordWidgetWrappers(item.el);
        }

        trackedList = nextList;

        if (config.enabled) {
            for (const entry of trackedList) {
                if (entry.status !== 'excluded' && !releasedEls.has(entry.el)) {
                    ensureSnapshot(entry.el);
                }
            }
            if (isOpen) {
                applyOpenProjection();
            } else {
                applyParkedState();
            }
            syncObserverTargets(nextWrappers, collectGuardedStyleTargets());
        } else {
            totalPages = Math.max(1, Math.ceil(trackedList.length / DEFAULT_PAGE_SIZE));
            updateChromeUi();
        }

        const snap = buildState();
        emitStateChange();
        return snap;
    }

    /**
     * @param {any} el
     * @returns {boolean}
     */
    function probeAfterTap(el) {
        if (destroyed || !el) return false;
        let entry = trackedByEl.get(el) || null;
        if (!entry) {
            for (const item of trackedList) {
                if (item.el === el || item.el.contains?.(el)) {
                    entry = item;
                    break;
                }
            }
        }
        if (!entry || releasedEls.has(entry.el)) return false;

        const isParkedByUs = safeGetAttr(entry.el, 'data-st-dock') === 'parked';
        const scale = entry.status === 'projected' && entry.scale > 0 && entry.scale < 1 ? entry.scale : 1;
        if (!hasExpandedContent(entry.el, entry.kind, entry.origRect, scale, isParkedByUs)) {
            return false;
        }

        restoreElement(entry.el);
        releasedEls.add(entry.el);
        entry.scale = 1;
        entry.status = 'released';
        safeSetAttr(entry.el, 'data-st-dock', 'released');
        updateChromeUi();
        emitStateChange();
        return true;
    }

    /**
     * @param {boolean} next
     * @returns {FloatingDockState}
     */
    function setEnabled(next) {
        if (destroyed) return buildState();
        const enabled = Boolean(next);

        if (enabled) {
            if (!config.hasConfiguredOnce) {
                config.style = isMobile ? 'handle' : 'fab';
                config.edge = 'right';
                config.hasConfiguredOnce = true;
            }
            try {
                onBeforeEnable?.();
            } catch {}
            config.enabled = true;
            config = writeFloatingDockConfig(config, storage);
            mountChrome();
            attachResizeListener();
            return rescan();
        }

        isOpen = false;
        projectedSlotByEl.clear();
        restoreUnusedBoostedHosts(new Set());
        detachOpenListeners();
        detachResizeListener();
        clearProbeTimers();
        stopObserver();

        const excludedSet = new Set(config.excluded);
        for (const entry of trackedList) {
            restoreElement(entry.el);
            entry.scale = 1;
            entry.status = resolveEntryExclusion(entry, excludedSet).excluded ? 'excluded' : 'detected';
        }
        for (const relEl of releasedEls) {
            restoreElement(relEl);
        }
        releasedEls.clear();
        for (const dormantEl of Array.from(dormantParkedEls)) {
            restoreElement(dormantEl);
        }
        dormantParkedEls.clear();
        knownWidgetWrappers.clear();

        config.enabled = false;
        config = writeFloatingDockConfig(config, storage);
        unmountChrome();

        const snap = buildState();
        emitStateChange();
        return snap;
    }

    /**
     * @param {'fab' | 'handle'} style
     * @returns {FloatingDockState}
     */
    function setStyle(style) {
        if (style !== 'fab' && style !== 'handle') return buildState();
        config.style = style;
        config.hasConfiguredOnce = true;
        config = writeFloatingDockConfig(config, storage);
        updateChromeUi();
        const snap = buildState();
        emitStateChange();
        return snap;
    }

    /**
     * @param {'left' | 'right'} edge
     * @returns {FloatingDockState}
     */
    function setEdge(edge) {
        if (edge !== 'left' && edge !== 'right') return buildState();
        config.edge = edge;
        config.hasConfiguredOnce = true;
        config = writeFloatingDockConfig(config, storage);
        if (isOpen) applyOpenProjection();
        else updateChromeUi();
        const snap = buildState();
        emitStateChange();
        return snap;
    }

    /**
     * @param {number} pct
     * @returns {FloatingDockState}
     */
    function setEdgeYPercent(pct) {
        config.edgeYPercent = clampEdgeYPercent(pct);
        config = writeFloatingDockConfig(config, storage);
        updateTriggerTransform(config.edgeYPercent);
        const snap = buildState();
        emitStateChange();
        return snap;
    }

    /**
     * @param {boolean} next
     * @returns {FloatingDockState}
     */
    function setAutoCollapseAfterTap(next) {
        config.autoCollapseAfterTap = Boolean(next);
        config = writeFloatingDockConfig(config, storage);
        const snap = buildState();
        emitStateChange();
        return snap;
    }

    /**
     * @param {string} fingerprint
     * @param {boolean} excluded
     * @returns {FloatingDockState}
     */
    function setWidgetExcluded(fingerprint, excluded) {
        const fp = String(fingerprint || '').trim();
        if (!fp) return buildState();
        const set = new Set(config.excluded);
        const matchedEntries = trackedList.filter((e) => e.fingerprint === fp);
        let nextIncludedDefaults = [...config.includedDefaults];

        if (excluded) {
            let handledByDefault = false;
            for (const entry of matchedEntries) {
                const defRule = findMatchingDefaultRule(entry);
                if (defRule) {
                    const lower = defRule.toLowerCase();
                    if (nextIncludedDefaults.some((r) => r.toLowerCase() === lower)) {
                        nextIncludedDefaults = nextIncludedDefaults.filter((r) => r.toLowerCase() !== lower);
                        handledByDefault = true;
                    }
                }
            }
            if (!handledByDefault) set.add(fp);
            else set.delete(fp);
        } else {
            set.delete(fp);
            for (const entry of matchedEntries) {
                const defRule = findMatchingDefaultRule(entry);
                if (defRule) {
                    const lower = defRule.toLowerCase();
                    if (!nextIncludedDefaults.some((r) => r.toLowerCase() === lower)) {
                        nextIncludedDefaults.push(defRule);
                    }
                }
            }
        }
        config.excluded = [...set];
        config.includedDefaults = nextIncludedDefaults;
        config = writeFloatingDockConfig(config, storage);

        const excludedSet = new Set(config.excluded);
        for (const entry of trackedList) {
            if (entry.fingerprint !== fp) continue;
            const excl = resolveEntryExclusion(entry, excludedSet);
            if (excl.excluded) {
                releasedEls.delete(entry.el);
                if (snapshotMap.has(entry.el) || safeGetAttr(entry.el, 'data-st-dock') != null) {
                    restoreElement(entry.el);
                }
                entry.scale = 1;
                entry.status = 'excluded';
            } else if (config.enabled) {
                ensureSnapshot(entry.el);
                entry.status = 'detected';
            } else {
                entry.status = 'detected';
            }
        }

        if (config.enabled) {
            if (isOpen) applyOpenProjection();
            else applyParkedState();
        }
        const snap = buildState();
        emitStateChange();
        return snap;
    }

    /**
     * @param {string} pattern
     * @returns {{ added: boolean, normalized: string }}
     */
    function addCustomExclusion(pattern) {
        const normalized = normalizeCustomRule(pattern);
        if (!normalized) return { added: false, normalized: '' };
        const lower = normalized.toLowerCase();
        if (config.customExcluded.some((r) => r.toLowerCase() === lower)) {
            return { added: false, normalized };
        }
        if (config.customExcluded.length >= MAX_CUSTOM_EXCLUDED_RULES) {
            return { added: false, normalized };
        }
        config.customExcluded = [...config.customExcluded, normalized];
        config = writeFloatingDockConfig(config, storage);

        if (doc?.body) {
            rescan();
        } else {
            emitStateChange();
        }
        return { added: true, normalized };
    }

    /**
     * @param {string} pattern
     * @returns {boolean}
     */
    function removeCustomExclusion(pattern) {
        const normalized = normalizeCustomRule(pattern);
        if (!normalized) return false;
        const lower = normalized.toLowerCase();
        const idx = config.customExcluded.findIndex((r) => r.toLowerCase() === lower);
        if (idx < 0) return false;
        config.customExcluded = config.customExcluded.filter((_, i) => i !== idx);
        config = writeFloatingDockConfig(config, storage);

        if (doc?.body) {
            rescan();
        } else {
            emitStateChange();
        }
        return true;
    }

    /**
     * @returns {FloatingDockState}
     */
    function resetExcluded() {
        config.excluded = [];
        config.customExcluded = [];
        config.includedDefaults = [];
        config = writeFloatingDockConfig(config, storage);
        if (config.enabled && doc?.body) {
            return rescan();
        }
        const excludedSet = new Set(config.excluded);
        for (const entry of trackedList) {
            entry.status = resolveEntryExclusion(entry, excludedSet).excluded ? 'excluded' : 'detected';
        }
        const snap = buildState();
        emitStateChange();
        return snap;
    }

    /**
     * @returns {FloatingDockState}
     */
    function dismissMobileBanner() {
        config.bannerDismissed = true;
        config = writeFloatingDockConfig(config, storage);
        const snap = buildState();
        emitStateChange();
        return snap;
    }

    /**
     * @returns {FloatingDockState}
     */
    function open() {
        if (destroyed || !config.enabled) return buildState();
        mountChrome();
        isOpen = true;
        attachOpenListeners();
        return rescan();
    }

    /**
     * @returns {FloatingDockState}
     */
    function close() {
        if (!isOpen) return buildState();
        isOpen = false;
        detachOpenListeners();
        if (collapseTimer != null) {
            clearScheduledTimeout(collapseTimer);
            collapseTimer = null;
        }
        if (config.enabled) {
            applyParkedState();
        } else {
            updateChromeUi();
        }
        const snap = buildState();
        emitStateChange();
        return snap;
    }

    /**
     * @returns {FloatingDockState}
     */
    function toggle() {
        return isOpen ? close() : open();
    }

    /**
     * @param {number} nextPage
     * @returns {FloatingDockState}
     */
    function setPage(nextPage) {
        const clamped = Math.min(Math.max(0, totalPages - 1), Math.max(0, Math.floor(Number(nextPage) || 0)));
        page = clamped;
        if (config.enabled && isOpen) {
            applyOpenProjection();
        } else {
            updateChromeUi();
        }
        const snap = buildState();
        emitStateChange();
        return snap;
    }

    function destroy() {
        if (destroyed) return;
        destroyed = true;
        isOpen = false;
        projectedSlotByEl.clear();
        restoreUnusedBoostedHosts(new Set());
        detachOpenListeners();
        detachResizeListener();
        clearProbeTimers();
        stopObserver();
        for (const entry of trackedList) {
            restoreElement(entry.el);
        }
        for (const relEl of releasedEls) {
            restoreElement(relEl);
        }
        releasedEls.clear();
        for (const dormantEl of Array.from(dormantParkedEls)) {
            restoreElement(dormantEl);
        }
        dormantParkedEls.clear();
        knownWidgetWrappers.clear();
        trackedList = [];
        trackedByEl.clear();
        unmountChrome();
    }

    if (config.enabled) {
        try {
            onBeforeEnable?.();
        } catch {}
        mountChrome();
        attachResizeListener();
        if (deferInitialRescan) {
            syncObserverTargets([], []);
            scheduleDeferredRescan();
        } else {
            rescan();
        }
    }

    return {
        getConfig: cloneConfig,
        getState: buildState,
        setEnabled,
        setStyle,
        setEdge,
        setEdgeYPercent,
        setAutoCollapseAfterTap,
        setWidgetExcluded,
        addCustomExclusion,
        removeCustomExclusion,
        resetExcluded,
        dismissMobileBanner,
        open,
        close,
        toggle,
        setPage,
        rescan,
        probeAfterTap,
        destroy,
    };
}

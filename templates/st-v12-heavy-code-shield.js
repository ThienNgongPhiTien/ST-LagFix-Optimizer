// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
const HEAVY_PRE_CSS_ID = 'st-v123-pre-shield-css';
const HEAVY_PRE_CSS_TEXT = 'html.st-th-render-active #chat pre:not(.st-th-pre-revealed):has(> code.language-html),html.st-th-render-active #chat pre:not(.st-th-pre-revealed):has(> code.custom-html),html.st-th-render-active #chat pre:not(.st-th-pre-revealed):has(> code.custom-language-html){display:none!important;}#chat pre.st-heavy-code-pre{max-height:420px;overflow:auto;contain:layout style paint;}#chat pre.st-heavy-code-pre>code{white-space:pre!important;word-wrap:normal!important;overflow-wrap:normal!important;word-break:normal!important;}#chat pre.st-pre-th-pending:not(.st-th-pre-revealed){display:none!important;}';
const NON_HTML_LANG_RE = /\b(?:language|lang)-(?!html\b|xml\b|markup\b)[a-z0-9_+-]+/i;
const DOC_HTML_HEAD_RE = /^(?:<!doctype\s+html\b|<html[\s>]|<head[\s>]|<body[\s>])/i;
const STYLE_HEAD_RE = /^<style[\s>]/i;
const STYLE_BODY_MARKER_RE = /<(?:body|div|script)[\s>]/i;

/**
 * @param {string} input
 * @returns {string}
 */
function stripLeadingHtmlComments(input) {
    let s = input.trimStart();
    while (s.startsWith('<!--')) {
        const end = s.indexOf('-->', 4);
        if (end === -1 || end - 4 > 512) break;
        s = s.slice(end + 3).trimStart();
    }
    return s;
}

/**
 * @param {string} headSlice
 * @returns {boolean}
 */
function isDocHtmlHead(headSlice) {
    const s = stripLeadingHtmlComments(headSlice);
    if (DOC_HTML_HEAD_RE.test(s)) return true;
    return STYLE_HEAD_RE.test(s) && STYLE_BODY_MARKER_RE.test(s.slice(0, 2056));
}
const EXPLICIT_HTML_CLASS_RE = /\b(?:language-html|custom-html|custom-language-html)\b/i;
const HTML_MARKER_RE = /(?:<!doctype\s+html\b|<html[\s>]|<head[\s>]|<body[\s>])/i;

/**
 * @param {string} txt
 * @param {number} [limit]
 * @returns {boolean}
 */
function hasUltraLongLine(txt, limit = 8192) {
    let pos = 0;
    const len = txt.length;
    while (pos < len) {
        const nl = txt.indexOf('\n', pos);
        if (nl === -1) return (len - pos) >= limit;
        if ((nl - pos) >= limit) return true;
        pos = nl + 1;
    }
    return false;
}

/**
 * @param {{
 *   getExtensionSettings?: (() => any) | null,
 *   doc?: Document | null,
 *   win?: any,
 *   setTimeoutFn?: typeof setTimeout | null,
 * }} [options]
 */
export function createHeavyCodeShield({
    getExtensionSettings = null,
    doc = typeof document !== 'undefined' ? document : null,
    win = typeof globalThis !== 'undefined' ? globalThis : null,
    setTimeoutFn = typeof setTimeout === 'function' ? setTimeout : null,
} = {}) {
    let isRevealWired = false;

    /**
     * @returns {boolean}
     */
    const isThRenderActive = () => {
        try {
            const es = typeof getExtensionSettings === 'function' ? getExtensionSettings() : null;
            if (es?.tavern_helper?.render?.enabled !== true) return false;
            if (Array.isArray(es?.disabledExtensions) && es.disabledExtensions.includes('third-party/JS-Slash-Runner')) return false;
            return true;
        } catch {
            return false;
        }
    };

    /**
     * @returns {boolean}
     */
    const syncThRenderClass = () => {
        if (!doc || !doc.documentElement) return false;
        const active = isThRenderActive();
        const isCompatOff = Boolean(win && win.__ST_V9_COMPAT_MODE__ === true);
        doc.documentElement.classList.toggle('st-th-render-active', active && !isCompatOff);
        return active;
    };

    /**
     * @returns {void}
     */
    const ensureHeavyPreShieldCss = () => {
        if (!doc || !doc.head || doc.getElementById(HEAVY_PRE_CSS_ID)) {
            syncThRenderClass();
            return;
        }
        const styleEl = doc.createElement('style');
        styleEl.id = HEAVY_PRE_CSS_ID;
        styleEl.textContent = HEAVY_PRE_CSS_TEXT;
        doc.head.appendChild(styleEl);
        syncThRenderClass();
    };

    /**
     * @returns {void}
     */
    const wirePendingPreReveal = () => {
        if (isRevealWired || !doc || typeof doc.addEventListener !== 'function') return;
        isRevealWired = true;
        doc.addEventListener('click', (e) => {
            const btn = /** @type {any} */ (e.target)?.closest?.('.TH-collapse-code-block-button');
            if (!btn) return;
            const parent = btn.parentElement;
            if (!parent || !parent.querySelectorAll) return;
            parent.querySelectorAll('pre').forEach((pre) => {
                pre.classList.add('st-th-pre-revealed');
                pre.classList.remove('st-pre-th-pending');
                if ((pre.textContent || '').length >= 8192) pre.classList.add('st-heavy-code-pre');
            });
        }, { capture: true, passive: true });
    };

    /**
     * @param {any} codeEl
     * @returns {{ skipHljs: boolean }}
     */
    const shieldCodeElement = (codeEl) => {
        if (!codeEl || codeEl.nodeType !== 1) return { skipHljs: false };
        const isThActive = syncThRenderClass();
        const txt = codeEl.textContent || '';
        const len = txt.length;
        const preEl = codeEl.parentElement;
        const headSlice = len > 4096 ? txt.slice(0, 4096) : txt;
        const cls = String(codeEl.className || '');
        const isNonHtmlLang = NON_HTML_LANG_RE.test(cls);
        const startsWithDocHtml = isDocHtmlHead(headSlice);
        const hasExplicitHtmlClass = EXPLICIT_HTML_CLASS_RE.test(cls);
        const isFrontendHtml = !isNonHtmlLang && (startsWithDocHtml || (hasExplicitHtmlClass && HTML_MARKER_RE.test(headSlice)));
        if (!isFrontendHtml) {
            if (preEl && preEl.tagName === 'PRE') preEl.classList.add('st-th-pre-revealed');
            if (len < 8192) return { skipHljs: false };
        }
        const isHuge = len >= 65536;
        const hasLongLine = len >= 8192 && hasUltraLongLine(txt, 8192);
        if (!isFrontendHtml && !isHuge && !hasLongLine) return { skipHljs: false };
        ensureHeavyPreShieldCss();
        if (preEl && preEl.tagName === 'PRE') {
            if (isHuge || hasLongLine || (isFrontendHtml && len >= 4096)) {
                preEl.classList.add('st-heavy-code-pre');
            }
            if (isFrontendHtml && isThActive) {
                const isAlreadyMountedTh = Boolean(preEl.parentElement?.querySelector?.('iframe, .TH-collapse-code-block-button') || preEl.classList.contains('hidden!') || preEl.classList.contains('hidden'));
                wirePendingPreReveal();
                if (!isAlreadyMountedTh) {
                    preEl.classList.add('st-pre-th-pending');
                    if (!preEl._stPendingRevealScheduled && typeof setTimeoutFn === 'function') {
                        preEl._stPendingRevealScheduled = true;
                        setTimeoutFn(() => {
                            preEl._stPendingRevealScheduled = false;
                            if (!preEl.isConnected) return;
                            const isThHandled = Boolean(preEl.parentElement?.querySelector?.('iframe, .TH-collapse-code-block-button') || preEl.classList.contains('hidden!') || preEl.classList.contains('hidden'));
                            if (!isThHandled) {
                                preEl.classList.remove('st-pre-th-pending');
                                preEl.classList.add('st-th-pre-revealed');
                            }
                        }, 6000);
                    }
                }
            }
        }
        return { skipHljs: isHuge || (isFrontendHtml && len >= 4096) };
    };

    /**
     * @param {Element | Document | null | undefined} rootEl
     * @returns {number}
     */
    const shieldRoot = (rootEl) => {
        if (!rootEl || typeof rootEl.querySelectorAll !== 'function') return 0;
        const nodes = rootEl.querySelectorAll('pre > code');
        let count = 0;
        for (let i = 0; i < nodes.length; i++) {
            const res = shieldCodeElement(nodes[i]);
            if (res.skipHljs || nodes[i].parentElement?.classList?.contains('st-heavy-code-pre')) count++;
        }
        return count;
    };

    return {
        isThRenderActive,
        syncThRenderClass,
        ensureHeavyPreShieldCss,
        shieldCodeElement,
        shieldRoot,
    };
}

/**
 * @param {{
 *   getExtensionSettings?: (() => any) | null,
 *   doc?: Document | null,
 *   win?: any,
 *   setTimeoutFn?: typeof setTimeout | null,
 * }} [opts]
 * @returns {ReturnType<typeof createHeavyCodeShield>}
 */
export function installHeavyCodeShield(opts = {}) {
    const shield = createHeavyCodeShield(opts);
    const targetWin = opts.win ?? (typeof globalThis !== 'undefined' ? globalThis : null);
    if (targetWin) {
        targetWin.__ST_SHIELD_HEAVY_PRE__ = shield.shieldRoot;
    }
    return shield;
}

/**
 * @param {{
 *   fetchFn?: typeof fetch | null,
 *   doc?: Document | null,
 *   DOMParserCtor?: typeof DOMParser | null,
 * }} [options]
 */
export function createSvgIconInjector({
    fetchFn = typeof fetch === 'function' ? fetch : null,
    doc = typeof document !== 'undefined' ? document : null,
    DOMParserCtor = typeof DOMParser === 'function' ? DOMParser : null,
} = {}) {
    /** @type {Map<string, string>} */
    const cache = new Map();
    /** @type {Map<string, Promise<string>>} */
    const inflight = new Map();

    /**
     * @param {string} apiName
     * @returns {Promise<string>}
     */
    const fetchSvgText = (apiName) => {
        if (cache.has(apiName)) return Promise.resolve(cache.get(apiName) || '');
        if (inflight.has(apiName)) return /** @type {Promise<string>} */ (inflight.get(apiName));
        if (!fetchFn) return Promise.resolve('');
        const pending = fetchFn(`/img/${apiName}.svg`, { cache: 'force-cache' })
            .then((res) => (res.ok ? res.text() : ''))
            .then((txt) => {
                const svgStart = txt.indexOf('<svg');
                const clean = svgStart >= 0 ? txt.slice(svgStart) : '';
                if (clean) cache.set(apiName, clean);
                return clean;
            })
            .catch(() => '')
            .finally(() => { inflight.delete(apiName); });
        inflight.set(apiName, pending);
        return pending;
    };

    /**
     * @param {string} svgText
     * @param {string} className
     * @param {string} [title]
     * @returns {Element | null}
     */
    const buildCachedSvgNode = (svgText, className, title) => {
        if (!DOMParserCtor || !doc) return null;
        const parsed = new DOMParserCtor().parseFromString(svgText, 'image/svg+xml');
        const svgEl = parsed?.documentElement;
        if (!svgEl || svgEl.nodeName.toLowerCase() !== 'svg') return null;
        const node = doc.importNode(svgEl, true);
        node.classList.add('icon-svg', className);
        if (title) {
            node.setAttribute('title', title);
            /** @type {Element | null} */
            let titleEl = node.querySelector('title');
            if (!titleEl) {
                titleEl = doc.createElementNS('http://www.w3.org/2000/svg', 'title');
                node.prepend(titleEl);
            }
            titleEl.textContent = title;
        }
        return node;
    };

    /**
     * @param {any} mes
     * @param {Record<string, any> | null | undefined} extra
     * @param {{ createModelIcon?: ((api: string, model?: string) => any), svgInject?: ((img: any) => Promise<any> | any) }} [helpers]
     * @returns {void}
     */
    const insertSvgIcon = (mes, extra, { createModelIcon, svgInject } = {}) => {
        const apiName = extra?.api || '';
        if (!apiName) return;
        const iconTitle = extra?.model ? `${apiName} - ${extra.model}` : apiName;
        /**
         * @param {any} el
         * @param {string} className
         * @param {string} targetSelector
         * @param {boolean} [isBefore]
         */
        const mountNode = (el, className, targetSelector, isBefore = false) => {
            const existing = isBefore ? mes.find(targetSelector).prev(`.${className}`) : mes.find(targetSelector).next(`.${className}`);
            if (existing.length) {
                existing.replaceWith(el);
            } else if (isBefore) {
                mes.find(targetSelector).before(el);
            } else {
                mes.find(targetSelector).after(el);
            }
        };
        /**
         * @param {string} className
         * @param {string} targetSelector
         * @param {boolean} [isBefore]
         */
        const insertIcon = (className, targetSelector, isBefore = false) => {
            const cached = cache.get(apiName);
            if (cached) {
                const node = buildCachedSvgNode(cached, className, iconTitle);
                if (node) {
                    mountNode(node, className, targetSelector, isBefore);
                    return;
                }
            }
            fetchSvgText(apiName).then((svgText) => {
                if (svgText) {
                    const node = buildCachedSvgNode(svgText, className, iconTitle);
                    if (node) {
                        mountNode(node, className, targetSelector, isBefore);
                        return;
                    }
                }
                if (typeof createModelIcon !== 'function') return;
                const img = createModelIcon(apiName, extra?.model);
                img.classList.add(className);
                img.onload = async function () {
                    mountNode(img, className, targetSelector, isBefore);
                    if (typeof svgInject === 'function') await svgInject(img);
                };
            });
        };
        insertIcon('timestamp-icon', '.timestamp');
        insertIcon('thinking-icon', '.mes_reasoning_header_title', true);
    };

    return {
        cache,
        fetchSvgText,
        buildCachedSvgNode,
        insertSvgIcon,
    };
}

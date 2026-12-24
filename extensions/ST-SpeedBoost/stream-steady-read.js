// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
// Integrated Steady-Read Mode for ST-SpeedBoost (adapted from ST-Stream-Steady-Read v1.0.1)
// Zero-cost when OFF (no DOM prototype hooks, no listeners, no pill).
// Automatically yields if the standalone TavernHelper script ST-Stream-Steady-Read is already active.

const STYLE_ID = 'st-stream-steady-read-css';
const PILL_ID = 'st-steady-read-pill';
const ROOT_CLASS = 'st-steady-read-on';
const STREAMING_CLASS = 'st-steady-read-streaming';
const LEAF_TAGS = new Set([
    'P', 'PRE', 'CODE', 'DETAILS', 'BLOCKQUOTE', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6',
    'LI', 'TR', 'TD', 'TH', 'TABLE', 'STYLE', 'SCRIPT', 'TEXTAREA', 'HR', 'BR',
]);

/**
 * @typedef {{
 *   prefs?: Record<string, any> | null,
 *   savePrefs?: (() => void) | null,
 *   onToggleSync?: ((next: boolean) => void) | null,
 *   subscribeChatMutations?: ((cb: (records: MutationRecord[]) => void) => (() => void)) | null,
 *   targetWindow?: (Window & typeof globalThis) | null,
 *   targetDocument?: Document | null,
 * }} StreamSteadyReadOptions
 */

/**
 * Creates the Stream Steady-Read controller for keeping reading position stable during streaming.
 * @param {StreamSteadyReadOptions} [options]
 */
export function createStreamSteadyReadController({
    prefs,
    savePrefs,
    onToggleSync = null,
    subscribeChatMutations = null,
    targetWindow = typeof window !== 'undefined' ? window : null,
    targetDocument = typeof document !== 'undefined' ? document : null,
} = {}) {
    /** @type {(Window & typeof globalThis & Record<string, any>) | null} */
    const W = targetWindow;
    /** @type {Document | null} */
    const D = targetDocument || W?.document || null;

    let installed = false;
    let isGenerating = false;
    let genStartedAt = 0;
    let lastStreamActivityAt = 0;
    let settleUntil = 0;
    let userScrollGraceUntil = 0;
    let internalScrollAdjust = false;
    let inDiffPatch = false;

    /** @type {WeakMap<Node, { keys: string[], nodes: Node[] }>} */
    const slotMap = new WeakMap();
    /** @type {HTMLElement | null} */
    let hookedChatEl = null;
    /** @type {HTMLElement | null} */
    let pillEl = null;
    /** @type {HTMLButtonElement | null} */
    let toggleBtnEl = null;
    /** @type {any} */
    let pillTimer = null;
    /** @type {any} */
    let pillWatchTimer = null;
    /** @type {MutationObserver | null} */
    let mo = null;
    /** @type {(() => void) | null} */
    let unsubChatMutations = null;
    /** @type {HTMLElement | null} */
    let observedChatEl = null;
    /** @type {{ proto: any, desc: PropertyDescriptor } | null} */
    let origInnerHTMLDesc = null;
    /** @type {PropertyDescriptor | null} */
    let nativeScrollTopDesc = null;
    /** @type {Array<() => void>} */
    const stops = [];

    function hasStandaloneScriptActive() {
        return Boolean(W?.__stSteadyReadStop && !W.__stSteadyReadStop.__fromSpeedBoost);
    }

    function isEnabled() {
        return Boolean(prefs?.streamSteadyRead);
    }

    /**
     * @param {Element} el
     * @param {string} val
     */
    function setNativeInnerHtml(el, val) {
        if (origInnerHTMLDesc?.desc?.set) return origInnerHTMLDesc.desc.set.call(el, val);
        el.innerHTML = val;
    }

    /**
     * @param {Element | null} el
     * @returns {number}
     */
    function getNativeScrollTop(el) {
        if (!el) return 0;
        return nativeScrollTopDesc?.get ? nativeScrollTopDesc.get.call(el) : el.scrollTop;
    }

    /**
     * @param {Element | null} chatEl
     * @param {number} val
     */
    function setChatScrollTopInternal(chatEl, val) {
        if (!chatEl) return;
        internalScrollAdjust = true;
        try {
            if (nativeScrollTopDesc?.set) nativeScrollTopDesc.set.call(chatEl, val);
            else chatEl.scrollTop = val;
        } finally {
            internalScrollAdjust = false;
        }
    }

    function isActivelyStreaming() {
        if (!W || !D) return false;
        if (globalThis.__ST_STREAM_ACTIVE__ === true) return true;
        try {
            const ctx = W.SillyTavern?.getContext?.();
            if (typeof ctx?.isGenerating === 'function' && ctx.isGenerating()) return true;
            const sp = ctx?.streamingProcessor;
            if (sp && !sp.isFinished && !sp.isStopped) return true;
        } catch {}
        try {
            if (W.is_send_press === true) return true;
        } catch {}
        if (!isGenerating) return false;
        try {
            const ctx = W.SillyTavern?.getContext?.();
            if (typeof ctx?.isGenerating === 'function') {
                if (Date.now() - Math.max(genStartedAt, lastStreamActivityAt) > 15000) {
                    isGenerating = false;
                    genStartedAt = 0;
                    return false;
                }
                return true;
            }
            const stopBtn = D.getElementById('mes_stop');
            if (stopBtn) {
                const cs = W.getComputedStyle ? W.getComputedStyle(stopBtn) : null;
                const vis = (!cs || (cs.display !== 'none' && cs.visibility !== 'hidden'))
                    && (stopBtn.offsetParent !== null || (typeof stopBtn.getClientRects === 'function' && stopBtn.getClientRects().length > 0));
                if (vis) return true;
            }
        } catch {}
        if (Date.now() - Math.max(genStartedAt, lastStreamActivityAt) > 15000) {
            isGenerating = false;
            genStartedAt = 0;
            return false;
        }
        return true;
    }

    function isStreamingOrSettling() {
        return isActivelyStreaming() || Date.now() < settleUntil;
    }

    function isUserScrollingNow() {
        return Date.now() < userScrollGraceUntil;
    }

    function syncStreamingClass() {
        if (!D?.documentElement) return;
        try {
            const on = installed && isEnabled() && isStreamingOrSettling();
            D.documentElement.classList.toggle(STREAMING_CLASS, on);
        } catch {}
    }

    function ensureStyle() {
        if (!D || D.getElementById(STYLE_ID)) return;
        const st = D.createElement('style');
        st.id = STYLE_ID;
        st.textContent = `
html.${ROOT_CLASS}.${STREAMING_CLASS} #chat,
html.${ROOT_CLASS}.${STREAMING_CLASS} #chat * {
  overflow-anchor: none !important;
}
#${PILL_ID} {
  position: fixed;
  right: 16px;
  bottom: 74px;
  z-index: 9998;
  display: none;
  align-items: center;
  gap: 6px;
  padding: 5px 9px;
  border-radius: 999px;
  background: rgba(15, 20, 32, 0.88);
  border: 1px solid rgba(148, 163, 184, 0.32);
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.42);
  font-family: inherit;
  font-size: 12px;
  line-height: 1.2;
  color: #e2e8f0;
  user-select: none;
}
#${PILL_ID}.is-visible { display: inline-flex; }
#${PILL_ID} button {
  appearance: none;
  border: 1px solid rgba(255, 255, 255, 0.16);
  background: rgba(255, 255, 255, 0.08);
  color: #e2e8f0;
  border-radius: 999px;
  padding: 4px 10px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
}
#${PILL_ID} button:hover { background: rgba(255, 255, 255, 0.16); }
#${PILL_ID} button[data-on="1"] {
  background: rgba(16, 185, 129, 0.22);
  border-color: rgba(52, 211, 153, 0.55);
  color: #a7f3d0;
}
#${PILL_ID} button[data-on="0"] {
  background: rgba(100, 116, 139, 0.22);
  border-color: rgba(148, 163, 184, 0.35);
  color: #cbd5e1;
}
@media (max-width: 640px) {
  #${PILL_ID} { right: 10px; bottom: 66px; padding: 4px 7px; gap: 5px; }
  #${PILL_ID} button { padding: 4px 8px; font-size: 11px; }
}`;
        (D.head || D.documentElement).appendChild(st);
    }

    function ensurePill() {
        if (!D?.body) return null;
        if (pillEl && pillEl.isConnected) return pillEl;
        const existing = D.getElementById(PILL_ID);
        if (existing) existing.remove();

        const wrap = D.createElement('div');
        wrap.id = PILL_ID;

        const btnToggle = D.createElement('button');
        btnToggle.type = 'button';
        btnToggle.setAttribute('data-role', 'toggle');

        const btnBottom = D.createElement('button');
        btnBottom.type = 'button';
        btnBottom.setAttribute('data-role', 'bottom');
        btnBottom.textContent = '↓ Xuống cuối';
        btnBottom.title = 'Cuộn xuống cuối đoạn đang viết mà vẫn giữ chế độ đứng chữ';

        btnToggle.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            const next = !isEnabled();
            if (prefs) prefs.streamSteadyRead = next;
            savePrefs?.();
            onToggleSync?.(next);
            sync();
        });

        btnBottom.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            const chatEl = D.getElementById('chat');
            if (chatEl) {
                const target = Math.max(0, chatEl.scrollHeight - chatEl.clientHeight);
                setChatScrollTopInternal(chatEl, target);
            }
        });

        wrap.appendChild(btnToggle);
        wrap.appendChild(btnBottom);
        D.body.appendChild(wrap);
        pillEl = wrap;
        toggleBtnEl = btnToggle;
        return wrap;
    }

    function updatePillUi() {
        syncStreamingClass();
        if (!installed) return;
        const streamingNow = isActivelyStreaming();
        if (!pillEl || !pillEl.isConnected) {
            if (!streamingNow) return;
            ensurePill();
        }
        if (!pillEl) return;
        const on = isEnabled();
        if (toggleBtnEl) {
            toggleBtnEl.setAttribute('data-on', on ? '1' : '0');
            toggleBtnEl.textContent = on ? '📌 Đứng chữ: BẬT' : '📌 Đứng chữ: TẮT';
            toggleBtnEl.title = on
                ? 'Đang giữ chữ đứng yên khi stream (bấm để tắt)'
                : 'Đang tắt giữ chữ (bấm để bật)';
        }
        if (streamingNow) {
            pillEl.classList.add('is-visible');
            if (!pillWatchTimer) {
                pillWatchTimer = setInterval(() => {
                    syncStreamingClass();
                    if (!isActivelyStreaming()) {
                        if (pillEl) pillEl.classList.remove('is-visible');
                        if (!isStreamingOrSettling()) {
                            clearInterval(pillWatchTimer);
                            pillWatchTimer = null;
                        }
                    }
                }, 250);
            }
        } else {
            pillEl.classList.remove('is-visible');
            if (!isStreamingOrSettling() && pillWatchTimer) {
                clearInterval(pillWatchTimer);
                pillWatchTimer = null;
            }
        }
    }

    function ensureChatScrollHook() {
        if (!D || !nativeScrollTopDesc) return;
        const chatEl = D.getElementById('chat');
        if (!chatEl || hookedChatEl === chatEl) return;
        if (hookedChatEl) {
            try { Reflect.deleteProperty(hookedChatEl, 'scrollTop'); } catch {}
            hookedChatEl = null;
        }
        try {
            Object.defineProperty(chatEl, 'scrollTop', {
                configurable: true,
                /** @this {Element} */
                get() {
                    return nativeScrollTopDesc?.get ? nativeScrollTopDesc.get.call(this) : 0;
                },
                /**
                 * @this {Element}
                 * @param {number} v
                 */
                set(v) {
                    if (installed && isEnabled() && !internalScrollAdjust && isStreamingOrSettling()) {
                        return;
                    }
                    return nativeScrollTopDesc?.set ? nativeScrollTopDesc.set.call(this, v) : undefined;
                },
            });
            hookedChatEl = chatEl;
        } catch {}
    }

    function captureVisibleAnchor(chatEl) {
        if (!chatEl || typeof D?.elementFromPoint !== 'function') return null;
        const chatRect = chatEl.getBoundingClientRect();
        if (!chatRect || chatRect.height < 60 || chatRect.width < 60) return null;
        const probeX = chatRect.left + Math.min(140, chatRect.width * 0.32);
        const baseOffset = Math.min(110, Math.max(40, chatRect.height * 0.22));
        for (const dy of [0, 44, 92]) {
            const probeY = chatRect.top + baseOffset + dy;
            if (probeY >= chatRect.bottom - 24) continue;
            let hit = null;
            try { hit = D.elementFromPoint(probeX, probeY); } catch {}
            if (!hit || !chatEl.contains(hit)) continue;
            const mesText = hit.closest?.('.mes_text');
            if (!mesText) continue;
            const block = hit.closest?.('p, li, blockquote, pre, .lhnv-card, .lhnv-time-bar, h1, h2, h3, h4, .st-v8-stream-block');
            const anchorEl = (block && mesText.contains(block)) ? block : hit;
            const top = anchorEl.getBoundingClientRect().top;
            if (top < chatRect.top - 400 || top > chatRect.bottom) continue;
            const sig = String(anchorEl.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 64);
            if (sig.length < 6 && !anchorEl.classList?.contains('lhnv-time-bar')) continue;
            return { el: anchorEl, mesEl: mesText.closest?.('.mes') || null, top, sig };
        }
        return null;
    }

    function restoreVisibleAnchor(chatEl, anchor) {
        if (!chatEl || !anchor || isUserScrollingNow()) return false;
        let targetEl = (anchor.el && anchor.el.isConnected && chatEl.contains(anchor.el)) ? anchor.el : null;
        if (!targetEl && anchor.mesEl && anchor.mesEl.isConnected && anchor.sig) {
            const prefix = anchor.sig.slice(0, 32);
            const mesText = anchor.mesEl.querySelector?.('.mes_text');
            if (mesText) {
                const candidates = mesText.querySelectorAll('p, li, blockquote, pre, .lhnv-card, .lhnv-time-bar, h1, h2, h3, h4');
                for (const c of candidates) {
                    const txt = String(c.textContent || '').trim().replace(/\s+/g, ' ');
                    if (txt.startsWith(prefix)) {
                        targetEl = c;
                        break;
                    }
                }
            }
        }
        if (!targetEl) return false;
        const newTop = targetEl.getBoundingClientRect().top;
        const delta = newTop - anchor.top;
        if (Math.abs(delta) >= 2 && Math.abs(delta) <= 1200) {
            setChatScrollTopInternal(chatEl, Math.max(0, getNativeScrollTop(chatEl) + delta));
            return true;
        }
        return false;
    }

    function hashTextFnv1a(s) {
        let h = 2166136261 | 0;
        const len = s.length;
        for (let i = 0; i < len; i++) {
            h ^= s.charCodeAt(i);
            h = Math.imul(h, 16777619);
        }
        return (h >>> 0).toString(36);
    }

    /**
     * @param {any} n
     * @returns {string}
     */
    function fastNodeKey(n) {
        if (!n) return '';
        if (n.nodeType === 1) {
            const cls = typeof n.className === 'string' ? n.className : '';
            const txt = n.textContent || '';
            const childCount = n.childElementCount || 0;
            const attrLen = n.attributes?.length || 0;
            const src = n.getAttribute?.('src') || '';
            const href = n.getAttribute?.('href') || '';
            const name = n.getAttribute?.('name') || '';
            const type = n.getAttribute?.('type') || '';
            const hold = n.getAttribute?.('data-st-hold-tag') || '';
            const styleAttr = n.getAttribute?.('style') || '';
            const edgeTags = childCount > 0
                ? `${n.firstElementChild?.tagName || ''}:${n.lastElementChild?.tagName || ''}`
                : '';
            let imgSig = '';
            if (childCount > 0 && typeof n.getElementsByTagName === 'function') {
                const imgs = n.getElementsByTagName('img');
                if (imgs && imgs.length > 0) {
                    const max = Math.min(imgs.length, 8);
                    const parts = [String(imgs.length)];
                    for (let i = 0; i < max; i++) {
                        const s = imgs[i].getAttribute?.('src') || imgs[i].src || '';
                        parts.push(`${s.length}:${hashTextFnv1a(s)}`);
                    }
                    imgSig = parts.join(',');
                }
            }
            return `#e:${n.tagName || ''}|${n.id || ''}|${cls}|${childCount}|${attrLen}|${src}|${href}|${name}|${type}|${hold}|${styleAttr}|${edgeTags}|${imgSig}|${txt.length}:${hashTextFnv1a(txt)}`;
        }
        if (n.nodeType === 3) return '#t:' + (n.textContent || '');
        if (n.nodeType === 8) return '#c:' + (n.textContent || '');
        return '';
    }

    function nodeKey(n) {
        return fastNodeKey(n);
    }

    function resolveAttachedAnchor(parentEl, prevNodes, k) {
        if (k <= 0) return null;
        const direct = prevNodes[k - 1];
        if (direct && direct.parentNode === parentEl) return direct;
        let a = k - 2;
        while (a >= 0 && (!prevNodes[a] || prevNodes[a].parentNode !== parentEl)) a--;
        const cand = a >= 0 ? prevNodes[a].nextSibling : parentEl.firstChild;
        const nextSurvived = (k < prevNodes.length && prevNodes[k] && prevNodes[k].parentNode === parentEl) ? prevNodes[k] : null;
        if (cand && nextSurvived && cand !== nextSurvived && cand.nodeType === 1
            && (cand.classList?.contains('lhnv-card') || cand.classList?.contains('lhnv-time-bar'))
            && cand.nextSibling === nextSurvived) {
            return cand;
        }
        return a >= 0 ? prevNodes[a] : null;
    }

    /**
     * @param {Node} parentEl
     * @param {NodeListOf<ChildNode> | Node[]} newNodesRaw
     * @returns {boolean}
     */
    function diffChildList(parentEl, newNodesRaw) {
        const doc = D;
        if (!doc) return false;
        const newNodes = [...newNodesRaw];
        const newKeys = newNodes.map(nodeKey);
        let prev = slotMap.get(parentEl);
        if (!prev && parentEl.childNodes.length > 0) {
            const existingNodes = [...parentEl.childNodes];
            prev = { keys: existingNodes.map(nodeKey), nodes: existingNodes };
        }
        if (prev && prev.keys.length > 0 && newKeys.length > 0) {
            let commonPrefix = 0;
            const maxMatch = Math.min(prev.keys.length, newKeys.length) - 1;
            while (commonPrefix < maxMatch && prev.keys[commonPrefix] === newKeys[commonPrefix]) {
                commonPrefix++;
            }
            if (commonPrefix === 0
                && newNodes.length === 1 && newNodes[0].nodeType === 1
                && parentEl.childNodes.length === 1 && parentEl.firstChild?.nodeType === 1
                && /** @type {Element} */ (parentEl.firstChild).tagName === /** @type {Element} */ (newNodes[0]).tagName
                && !LEAF_TAGS.has(/** @type {Element} */ (newNodes[0]).tagName)) {
                if (diffChildList(parentEl.firstChild, newNodes[0].childNodes)) {
                    slotMap.set(parentEl, { keys: newKeys, nodes: [parentEl.firstChild] });
                    return true;
                }
            }
            if (commonPrefix > 0) {
                const anchorNode = resolveAttachedAnchor(parentEl, prev.nodes, commonPrefix);
                if (anchorNode && anchorNode.parentNode === parentEl) {
                    let rm = anchorNode.nextSibling;
                    while (rm) {
                        const nxt = rm.nextSibling;
                        /** @type {ChildNode} */ (rm).remove();
                        rm = nxt;
                    }
                    const frag = doc.createDocumentFragment();
                    const appendedNodes = [];
                    for (let i = commonPrefix; i < newNodes.length; i++) {
                        const imported = doc.importNode ? doc.importNode(newNodes[i], true) : newNodes[i].cloneNode(true);
                        appendedNodes.push(imported);
                        frag.appendChild(imported);
                    }
                    parentEl.appendChild(frag);
                    const nextStoredNodes = prev.nodes.slice(0, commonPrefix);
                    for (let i = 0; i < appendedNodes.length; i++) nextStoredNodes.push(appendedNodes[i]);
                    slotMap.set(parentEl, { keys: newKeys, nodes: nextStoredNodes });
                    return true;
                }
            }
        }
        const frag = doc.createDocumentFragment();
        const freshNodes = [];
        for (const n of newNodes) {
            const imported = doc.importNode ? doc.importNode(n, true) : n.cloneNode(true);
            freshNodes.push(imported);
            frag.appendChild(imported);
        }
        parentEl.textContent = '';
        parentEl.appendChild(frag);
        if (newNodes.length === 1 && newNodes[0].nodeType === 1 && !LEAF_TAGS.has(/** @type {Element} */ (newNodes[0]).tagName) && freshNodes[0]) {
            const innerKids = [...freshNodes[0].childNodes];
            slotMap.set(freshNodes[0], { keys: innerKids.map(nodeKey), nodes: innerKids });
        }
        slotMap.set(parentEl, { keys: newKeys, nodes: freshNodes });
        return true;
    }

    /**
     * @param {Element} targetEl
     * @param {string} htmlStr
     * @returns {boolean}
     */
    function applyPrefixDiff(targetEl, htmlStr) {
        const doc = D;
        if (!doc) return false;
        const isTail = Boolean(targetEl?.classList?.contains('st-v8-stream-tail'));
        const chatEl = isTail ? null : doc.getElementById('chat');
        const anchor = (!isTail && !isUserScrollingNow() && chatEl) ? captureVisibleAnchor(chatEl) : null;
        inDiffPatch = true;
        try {
            const tpl = doc.createElement('template');
            setNativeInnerHtml(tpl, htmlStr);
            const ok = diffChildList(targetEl, tpl.content.childNodes);
            if (ok && anchor) restoreVisibleAnchor(chatEl, anchor);
            return ok;
        } catch {
            return false;
        } finally {
            inDiffPatch = false;
        }
    }

    function shouldApplySteadyDiff(el, rawVal) {
        if (!el || !el.isConnected) return false;
        const cls = el.classList;
        if (!cls) return false;
        const htmlStr = String(rawVal ?? '');
        if (!htmlStr) return false;
        if (htmlStr.length > 65536 || htmlStr.includes('<iframe') || htmlStr.includes('<!DOCTYPE') || htmlStr.includes('<!doctype')) {
            return false;
        }
        if (cls.contains('st-v8-stream-tail')) return true;
        if (cls.contains('mes_text')) {
            const mes = el.closest?.('.mes');
            if (!mes || mes.getAttribute('is_user') === 'true') return false;
            if (htmlStr.includes('st-v8-stream-block') || htmlStr.includes('st-v8-stream-tail')) return false;
            if (el.querySelector?.(':scope > .st-v8-stream-block, :scope > .st-v8-stream-tail')) return false;
            return true;
        }
        return false;
    }

    function installInnerHtmlHook() {
        if (!origInnerHTMLDesc?.desc?.get || !origInnerHTMLDesc?.desc?.set) return;
        const origDesc = origInnerHTMLDesc;
        const origGet = /** @type {() => string} */ (origDesc.desc.get);
        const origSet = /** @type {(v: any) => void} */ (origDesc.desc.set);
        try {
            Object.defineProperty(origDesc.proto, 'innerHTML', {
                configurable: true,
                enumerable: origDesc.desc.enumerable,
                /** @this {Element} */
                get() {
                    return origGet.call(this);
                },
                /**
                 * @this {Element}
                 * @param {any} val
                 */
                set(val) {
                    if (inDiffPatch || !installed || !isEnabled() || !this || this.nodeType !== 1) {
                        return origSet.call(this, val);
                    }
                    const cls = this.classList;
                    if (!cls || (!cls.contains('st-v8-stream-tail') && !cls.contains('mes_text'))) {
                        return origSet.call(this, val);
                    }
                    if (!this.isConnected) {
                        const ret = origSet.call(this, val);
                        if (cls.contains('st-v8-stream-tail')) {
                            const kids = [...this.childNodes];
                            slotMap.set(this, { keys: kids.map(nodeKey), nodes: kids });
                        }
                        return ret;
                    }
                    if (!isActivelyStreaming()) {
                        return origSet.call(this, val);
                    }
                    lastStreamActivityAt = Date.now();
                    syncStreamingClass();
                    if (shouldApplySteadyDiff(this, val)) {
                        if (applyPrefixDiff(this, String(val ?? ''))) return;
                    }
                    const isFinalUnwrap = cls.contains('mes_text') && this.closest?.('.mes')?.getAttribute('is_user') !== 'true';
                    const chatEl = (isFinalUnwrap && D) ? D.getElementById('chat') : null;
                    const anchor = (chatEl && !isUserScrollingNow()) ? captureVisibleAnchor(chatEl) : null;
                    const ret = origSet.call(this, val);
                    if (anchor && chatEl) {
                        restoreVisibleAnchor(chatEl, anchor);
                        if (typeof W?.queueMicrotask === 'function') {
                            W.queueMicrotask(() => {
                                if (installed && isEnabled()) restoreVisibleAnchor(chatEl, anchor);
                            });
                        }
                    }
                    return ret;
                },
            });
        } catch {}
    }

    function ensureObserver() {
        const chatEl = D?.getElementById?.('chat');
        if (!chatEl) return;
        const onChatMut = () => {
            if (installed && isActivelyStreaming()) {
                lastStreamActivityAt = Date.now();
                ensureChatScrollHook();
                updatePillUi();
            }
        };
        if (typeof subscribeChatMutations === 'function') {
            if (!unsubChatMutations) {
                unsubChatMutations = subscribeChatMutations((records) => {
                    if (!records || records.length === 0) return onChatMut();
                    for (let i = 0; i < records.length; i++) {
                        if (records[i]?.target === chatEl) return onChatMut();
                    }
                });
            }
            observedChatEl = chatEl;
            return;
        }
        if (mo && observedChatEl === chatEl) return;
        if (mo) { try { mo.disconnect(); } catch {} mo = null; }
        const MO = W?.MutationObserver || (typeof MutationObserver !== 'undefined' ? MutationObserver : null);
        if (MO) {
            mo = new MO(onChatMut);
            mo.observe(chatEl, { childList: true });
            observedChatEl = chatEl;
        }
    }

    function bindEvents() {
        const chatEl = D?.getElementById?.('chat');
        const markUserScroll = () => { userScrollGraceUntil = Date.now() + 280; };
        const onKeyDown = (e) => {
            if (e && /^(?:ArrowUp|ArrowDown|PageUp|PageDown|Home|End|Space)$/.test(e.key || e.code || '')) {
                markUserScroll();
            }
        };
        const addListener = (target, ev, fn, opts) => {
            if (!target || typeof target.addEventListener !== 'function') return;
            target.addEventListener(ev, fn, opts);
            stops.push(() => { try { target.removeEventListener(ev, fn, opts); } catch {} });
        };

        if (chatEl) {
            addListener(chatEl, 'wheel', markUserScroll, { passive: true, capture: true });
            addListener(chatEl, 'touchstart', markUserScroll, { passive: true, capture: true });
            addListener(chatEl, 'touchmove', markUserScroll, { passive: true, capture: true });
            addListener(chatEl, 'pointerdown', markUserScroll, { passive: true, capture: true });
        }
        addListener(D, 'keydown', onKeyDown, true);

        const stCtx = (() => {
            try { return W?.SillyTavern?.getContext?.() || null; } catch { return null; }
        })();
        const es = stCtx?.eventSource;
        const types = stCtx?.eventTypes || {};
        const onEv = (evKey, fallbackName, fn) => {
            const evName = types[evKey] || fallbackName;
            if (!es || typeof es.on !== 'function' || !evName) return;
            try {
                es.on(evName, fn);
                stops.push(() => { try { es.removeListener?.(evName, fn); } catch {} });
            } catch {}
        };

        const endStream = () => {
            isGenerating = false;
            genStartedAt = 0;
            settleUntil = Date.now() + 350;
            updatePillUi();
            if (pillTimer) clearTimeout(pillTimer);
            pillTimer = setTimeout(() => {
                pillTimer = null;
                updatePillUi();
            }, 360);
        };

        onEv('GENERATION_STARTED', 'generation_started', (type, _opts, dryRun) => {
            if (dryRun || type === 'quiet') return;
            isGenerating = true;
            genStartedAt = Date.now();
            lastStreamActivityAt = genStartedAt;
            settleUntil = 0;
            ensureChatScrollHook();
            ensureObserver();
            updatePillUi();
        });
        onEv('GENERATION_ENDED', 'generation_ended', endStream);
        onEv('GENERATION_STOPPED', 'generation_stopped', endStream);
        onEv('MESSAGE_RECEIVED', 'message_received', endStream);
        onEv('CHARACTER_MESSAGE_RENDERED', 'character_message_rendered', () => {
            if (!isActivelyStreaming()) updatePillUi();
        });
        onEv('CHAT_CHANGED', 'chat_changed', () => {
            isGenerating = false;
            genStartedAt = 0;
            settleUntil = 0;
            ensureChatScrollHook();
            ensureObserver();
            updatePillUi();
        });
    }

    function uninstall() {
        if (!installed) return false;
        installed = false;
        if (pillTimer) { clearTimeout(pillTimer); pillTimer = null; }
        if (pillWatchTimer) { clearInterval(pillWatchTimer); pillWatchTimer = null; }
        if (unsubChatMutations) { try { unsubChatMutations(); } catch {} unsubChatMutations = null; }
        if (mo) { try { mo.disconnect(); } catch {} mo = null; }
        observedChatEl = null;
        if (hookedChatEl) {
            try { Reflect.deleteProperty(hookedChatEl, 'scrollTop'); } catch {}
            hookedChatEl = null;
        }
        if (origInnerHTMLDesc) {
            try { Object.defineProperty(origInnerHTMLDesc.proto, 'innerHTML', origInnerHTMLDesc.desc); } catch {}
            origInnerHTMLDesc = null;
        }
        nativeScrollTopDesc = null;
        try { D?.documentElement?.classList?.remove(ROOT_CLASS); } catch {}
        try { D?.documentElement?.classList?.remove(STREAMING_CLASS); } catch {}
        try { D?.getElementById?.(STYLE_ID)?.remove(); } catch {}
        try { if (pillEl) pillEl.remove(); D?.getElementById?.(PILL_ID)?.remove(); } catch {}
        pillEl = null;
        toggleBtnEl = null;
        while (stops.length) {
            try {
                const stopFn = stops.pop();
                if (stopFn) stopFn();
            } catch {}
        }
        if (W?.__stSteadyReadStop?.__fromSpeedBoost) {
            try { delete W.__stSteadyReadStop; } catch {}
        }
        return true;
    }

    function install() {
        if (!W || !D || installed) return installed;
        if (hasStandaloneScriptActive()) return false;

        try {
            const proto = W.Element?.prototype || (typeof Element !== 'undefined' ? Element.prototype : null);
            const ihDesc = proto ? Object.getOwnPropertyDescriptor(proto, 'innerHTML') : null;
            origInnerHTMLDesc = (ihDesc && typeof ihDesc.get === 'function' && typeof ihDesc.set === 'function') ? { proto, desc: ihDesc } : null;
            const stDesc = proto ? Object.getOwnPropertyDescriptor(proto, 'scrollTop') : null;
            nativeScrollTopDesc = (stDesc && typeof stDesc.get === 'function' && typeof stDesc.set === 'function') ? stDesc : null;
        } catch {}

        installed = true;
        const stopProxy = () => uninstall();
        stopProxy.__fromSpeedBoost = true;
        try { W.__stSteadyReadStop = stopProxy; } catch {}

        ensureStyle();
        try { D.documentElement?.classList?.add(ROOT_CLASS); } catch {}
        installInnerHtmlHook();
        ensureChatScrollHook();
        ensureObserver();
        bindEvents();
        updatePillUi();
        return true;
    }

    function sync() {
        if (hasStandaloneScriptActive()) {
            if (installed) uninstall();
            return { active: false, yieldedToStandalone: true };
        }
        if (isEnabled()) {
            if (!installed) install();
            else {
                ensureChatScrollHook();
                ensureObserver();
                updatePillUi();
            }
            return { active: installed, yieldedToStandalone: false };
        }
        if (installed) uninstall();
        return { active: false, yieldedToStandalone: false };
    }

    const api = {
        sync,
        isEnabled,
        isActive: () => installed,
        hasStandaloneScriptActive,
        isActivelyStreaming,
        destroy: uninstall,
    };

    if (W) {
        try { W.__ST_SPEEDBOOST_STEADY_READ__ = api; } catch {}
    }

    return api;
}

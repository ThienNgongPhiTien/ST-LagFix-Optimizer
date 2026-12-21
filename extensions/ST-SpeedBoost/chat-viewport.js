export const RECENT_UNVIRTUALIZED_MES_COUNT = 2;
export const CV_VIRT_MIN_MES_COUNT = 12;
export const CV_VIRT_KEEP_RECENT = 6;

const PANEL_SCROLL_LOCK_IDS = new Set([
    'select_chat_div',
    'rm_print_characters_block',
    'completion_prompt_manager_list',
    'left-nav-panel',
    'right-nav-panel',
]);

export function isInNewestMessages(el, keepCount = RECENT_UNVIRTUALIZED_MES_COUNT) {
    const mes = el?.classList?.contains('mes') ? el : el?.closest?.('#chat .mes');
    if (!mes) return true;
    let newerMes = 0;
    let cur = mes.nextElementSibling;
    while (cur) {
        if (cur.classList?.contains('mes')) {
            newerMes++;
            if (newerMes >= keepCount) return false;
        }
        cur = cur.nextElementSibling;
    }
    return true;
}

export function toggleInChatIframeHibernation(mesEl, hibernate, knownWrapHeights = null) {
    if (!mesEl || !mesEl.closest('#chat') || mesEl.classList?.contains('last_mes')) return;
    if (hibernate && (mesEl.classList?.contains('st-mes-recent') || isInNewestMessages(mesEl, RECENT_UNVIRTUALIZED_MES_COUNT))) {
        return;
    }
    if (mesEl._stHasIframeWrap === false) return;
    const wraps = mesEl.querySelectorAll('.TH-render, .st-has-iframe');
    let sawIframeWrap = false;
    for (let i = 0; i < wraps.length; i++) {
        const w = wraps[i];
        if (!w.querySelector('iframe')) continue;
        sawIframeWrap = true;
        if (hibernate) {
            if (w.classList.contains('st-iframe-hibernated-wrap')) continue;
            const cachedH = Number(w.dataset.stHibH) || (knownWrapHeights?.get?.(w) ?? 0);
            if (cachedH > 32) {
                w.dataset.stHibH = String(Math.round(cachedH));
                w.style.containIntrinsicBlockSize = `auto ${Math.round(cachedH)}px`;
            }
            w.classList.add('st-iframe-hibernated-wrap');
        } else {
            if (w.classList.contains('st-iframe-hibernated-wrap')) {
                w.classList.remove('st-iframe-hibernated-wrap');
                if (w.style.height) w.style.height = '';
                if (w.style.minHeight) w.style.minHeight = '';
            }
        }
    }
    mesEl._stHasIframeWrap = sawIframeWrap;
}

export function applyLazyChatMedia(rootEl) {
    const chatEl = document.getElementById('chat');
    const scope = rootEl || chatEl || document;
    if (!scope || !scope.querySelectorAll) return;
    const imgs = scope.querySelectorAll('img.mes_img:not([data-st-lazy-media]), img.swipe_img:not([data-st-lazy-media]), img[src*="/user/images/"]:not([data-st-lazy-media])');
    if (imgs && imgs.length > 0) {
        let eager1 = null;
        let eager2 = null;
        if (chatEl) {
            let cur = chatEl.lastElementChild;
            while (cur) {
                if (cur.classList?.contains('mes')) {
                    if (!eager1) eager1 = cur;
                    else { eager2 = cur; break; }
                }
                cur = cur.previousElementSibling;
            }
        }
        for (let i = 0; i < imgs.length; i++) {
            const img = imgs[i];
            img.setAttribute('data-st-lazy-media', '1');
            img.decoding = 'async';
            const parentMes = img.closest?.('.mes');
            if (parentMes && (parentMes === eager1 || parentMes === eager2)) continue;
            if (!img.getAttribute('loading')) img.setAttribute('loading', 'lazy');
        }
    }
    if (typeof globalThis !== 'undefined' && globalThis.__ST_STREAM_ACTIVE__ !== true && globalThis.__ST_V8_DISABLE_MEDIA_LRU__ !== true) {
        try { globalThis.__ST_V8_SWEEP_MEDIA_BLOBS__?.(chatEl || scope, { applyLazyAttrs: false }); } catch {}
    }
}

export function createChatViewportController({ prefs, stats, updateStatsUi }) {
    let _chatMediaObs = null;
    let _chatMediaTimer = null;
    let io = null;
    let ioMarginMode = null;
    let mo = null;
    let rescanTimer = null;
    let chatMesVpObs = null;
    const iframeRestoreTimers = new WeakMap();
    const pendingRestoreSet = new Set();
    let restoreDrainTimer = null;
    let restoreDrainIsRaf = false;
    const pendingHibernationMap = new Map();
    let hibDrainTimer = null;
    let hibDrainIsRaf = false;
    let isChatActivelyScrolling = false;
    let isPanelActivelyScrolling = false;
    let chatScrollLockTimer = null;
    let chatHoverLockInstalled = false;
    let panelHoverLockInstalled = false;
    let panelScrollLockTimer = null;
    let textareaSpellcheckInstalled = false;
    let pendingStreamRescan = false;
    let mesVirtTimer = null;
    let mesVirtIdleUsingRic = false;
    let mesVirtDeferRetries = 0;
    let resizeVirtTimer = null;
    let resizeVirtInstalled = false;
    let chatResizeObs = null;
    let observedChatResizeEl = null;
    let lastChatWidth = 0;
    let lastWindowWidth = typeof window !== 'undefined' ? (window.innerWidth || 0) : 0;
    const _stScrollIdleWaiters = [];

    function scheduleVirtRefreshDebounced() {
        if (resizeVirtTimer) clearTimeout(resizeVirtTimer);
        resizeVirtTimer = setTimeout(() => {
            resizeVirtTimer = null;
            clearMessageVirtualization();
            scheduleMessageVirtualization();
        }, 200);
    }

    function cancelRestoreDrain() {
        if (!restoreDrainTimer) return;
        if (restoreDrainIsRaf && typeof cancelAnimationFrame === 'function') {
            try { cancelAnimationFrame(restoreDrainTimer); } catch {}
        } else {
            clearTimeout(restoreDrainTimer);
        }
        restoreDrainTimer = null;
        restoreDrainIsRaf = false;
    }

    function scheduleRestoreDrain(delayMs = 40) {
        if (restoreDrainTimer || pendingRestoreSet.size === 0) return;
        const run = () => {
            restoreDrainTimer = null;
            restoreDrainIsRaf = false;
            if (!prefs.lazyIframes || isChatActivelyScrolling) return;
            while (pendingRestoreSet.size > 0) {
                const target = pendingRestoreSet.values().next().value;
                pendingRestoreSet.delete(target);
                if (!target || !target.isConnected || target.dataset.stLazyDeferred !== '1') {
                    io?.unobserve(target);
                    continue;
                }
                clearIframeRestoreTimer(target);
                io?.unobserve(target);
                restoreIframe(target);
                break;
            }
            if (pendingRestoreSet.size > 0 && !isChatActivelyScrolling) {
                if (typeof requestAnimationFrame === 'function') {
                    restoreDrainIsRaf = true;
                    restoreDrainTimer = requestAnimationFrame(run);
                } else {
                    restoreDrainIsRaf = false;
                    restoreDrainTimer = setTimeout(run, 32);
                }
            }
        };
        if (delayMs <= 0 && typeof requestAnimationFrame === 'function') {
            restoreDrainIsRaf = true;
            restoreDrainTimer = requestAnimationFrame(run);
        } else {
            restoreDrainIsRaf = false;
            restoreDrainTimer = setTimeout(run, Math.max(16, delayMs));
        }
    }

    function cancelHibernationDrain() {
        if (!hibDrainTimer) return;
        if (hibDrainIsRaf && typeof cancelAnimationFrame === 'function') {
            try { cancelAnimationFrame(hibDrainTimer); } catch {}
        } else {
            clearTimeout(hibDrainTimer);
        }
        hibDrainTimer = null;
        hibDrainIsRaf = false;
    }

    function scheduleHibernationDrain(delayMs = 0) {
        if (hibDrainTimer || pendingHibernationMap.size === 0) return;
        const run = () => {
            hibDrainTimer = null;
            hibDrainIsRaf = false;
            if (isChatActivelyScrolling || window.__ST_STREAM_ACTIVE__ === true) return;
            let wakes = 0;
            for (const [mes, shouldHib] of pendingHibernationMap) {
                if (shouldHib) continue;
                pendingHibernationMap.delete(mes);
                if (!mes || !mes.isConnected) continue;
                toggleInChatIframeHibernation(mes, false);
                wakes++;
                if (wakes >= 2) break;
            }
            if (pendingHibernationMap.size > 0) {
                let hasPendingWake = false;
                for (const shouldHib of pendingHibernationMap.values()) {
                    if (!shouldHib) { hasPendingWake = true; break; }
                }
                if (hasPendingWake) {
                    if (typeof requestAnimationFrame === 'function') {
                        hibDrainIsRaf = true;
                        hibDrainTimer = requestAnimationFrame(run);
                    } else {
                        hibDrainIsRaf = false;
                        hibDrainTimer = setTimeout(run, 32);
                    }
                    return;
                }
                for (const [mes, shouldHib] of pendingHibernationMap) {
                    pendingHibernationMap.delete(mes);
                    if (!mes || !mes.isConnected) continue;
                    if (shouldHib && !mes.classList.contains('last_mes') && !mes.classList.contains('st-mes-recent')) {
                        toggleInChatIframeHibernation(mes, true);
                    }
                }
            }
        };
        if (delayMs <= 0 && typeof requestAnimationFrame === 'function') {
            hibDrainIsRaf = true;
            hibDrainTimer = requestAnimationFrame(run);
        } else {
            hibDrainIsRaf = false;
            hibDrainTimer = setTimeout(run, Math.max(16, delayMs));
        }
    }

    function updateGlobalScrollingFlag() {
        const active = Boolean(isChatActivelyScrolling || isPanelActivelyScrolling);
        window.__ST_IS_SCROLLING__ = active;
        if (!active && _stScrollIdleWaiters.length > 0) {
            const list = _stScrollIdleWaiters.splice(0, _stScrollIdleWaiters.length);
            for (let i = 0; i < list.length; i++) {
                const fn = list[i];
                setTimeout(() => { try { fn(); } catch {} }, i * 16);
            }
        }
    }

    if (typeof window !== 'undefined') {
        window.__ST_IS_SCROLLING__ = false;
        window.__ST_WAIT_SCROLL_IDLE__ = function waitScrollIdle(maxWaitMs = 900) {
            if (!window.__ST_IS_SCROLLING__) return Promise.resolve();
            return new Promise((resolve) => {
                let done = false;
                const finish = () => {
                    if (done) return;
                    done = true;
                    resolve();
                };
                _stScrollIdleWaiters.push(finish);
                setTimeout(finish, Math.max(50, Math.min(2000, Number(maxWaitMs) || 900)));
            });
        };
    }

    function applySmoothTextareaSpellcheck() {
        const sendTa = document.getElementById('send_textarea');
        if (sendTa) sendTa.setAttribute('spellcheck', 'false');
        if (textareaSpellcheckInstalled) return;
        textareaSpellcheckInstalled = true;
        document.addEventListener('focusin', (e) => {
            const t = e.target;
            if (t instanceof HTMLTextAreaElement && (t.id === 'curEditTextarea' || t.id === 'send_textarea')) {
                t.setAttribute('spellcheck', 'false');
            }
        }, true);
    }

    function isScrollablePanelTarget(el) {
        if (!(el instanceof HTMLElement)) return false;
        if (PANEL_SCROLL_LOCK_IDS.has(el.id)) return true;
        return el.classList.contains('scrollableInner') &&
            (el.parentElement?.id === 'left-nav-panel' || el.parentElement?.id === 'right-nav-panel');
    }

    function installPanelScrollHoverLocks() {
        if (panelHoverLockInstalled) return true;
        panelHoverLockInstalled = true;
        const activeScrollingPanels = new Set();
        const unlockPanels = () => {
            if (panelScrollLockTimer) {
                clearTimeout(panelScrollLockTimer);
                panelScrollLockTimer = null;
            }
            for (const el of activeScrollingPanels) {
                el.classList.remove('st-is-scrolling');
            }
            activeScrollingPanels.clear();
            isPanelActivelyScrolling = false;
            updateGlobalScrollingFlag();
        };
        document.addEventListener('scroll', (e) => {
            const target = e.target;
            if (!isScrollablePanelTarget(target)) return;
            if (!activeScrollingPanels.has(target)) {
                target.classList.add('st-is-scrolling');
                activeScrollingPanels.add(target);
            }
            isPanelActivelyScrolling = true;
            updateGlobalScrollingFlag();
            if (panelScrollLockTimer) clearTimeout(panelScrollLockTimer);
            panelScrollLockTimer = setTimeout(unlockPanels, 140);
        }, { capture: true, passive: true });
        document.addEventListener('pointerdown', unlockPanels, { capture: true, passive: true });
        document.addEventListener('mousedown', unlockPanels, { capture: true, passive: true });
        return true;
    }

    function installChatScrollHoverLock() {
        if (chatHoverLockInstalled) return true;
        const chatEl = document.getElementById('chat');
        if (!chatEl) return false;
        chatHoverLockInstalled = true;

        const hasPendingWake = () => {
            for (const shouldHib of pendingHibernationMap.values()) {
                if (!shouldHib) return true;
            }
            return false;
        };

        const unlock = () => {
            if (chatScrollLockTimer) {
                clearTimeout(chatScrollLockTimer);
                chatScrollLockTimer = null;
            }
            if (isChatActivelyScrolling) {
                isChatActivelyScrolling = false;
            }
            updateGlobalScrollingFlag();
            if (pendingHibernationMap.size > 0) scheduleHibernationDrain(hasPendingWake() ? 0 : 380);
            if (pendingRestoreSet.size > 0) scheduleRestoreDrain(380);
        };

        chatEl.addEventListener('scroll', () => {
            cancelRestoreDrain();
            cancelHibernationDrain();
            if (!isChatActivelyScrolling) {
                isChatActivelyScrolling = true;
                updateGlobalScrollingFlag();
            }
            if (chatScrollLockTimer) clearTimeout(chatScrollLockTimer);
            chatScrollLockTimer = setTimeout(unlock, 140);
        }, { passive: true });

        chatEl.addEventListener('pointerdown', unlock, { capture: true, passive: true });
        chatEl.addEventListener('mousedown', unlock, { capture: true, passive: true });
        return true;
    }

    function clearIframeRestoreTimer(iframe) {
        const tid = iframeRestoreTimers.get(iframe);
        if (tid) {
            clearTimeout(tid);
            iframeRestoreTimers.delete(iframe);
        }
    }

    function tagIframeBlockAncestor(iframe) {
        try {
            let cur = iframe?.parentElement;
            while (cur && cur.parentElement) {
                if (cur.parentElement.classList?.contains('mes_text')) {
                    cur.classList.add('st-has-iframe');
                    break;
                }
                if (cur.classList?.contains('mes_text') || cur.classList?.contains('mes')) break;
                cur = cur.parentElement;
            }
        } catch {}
    }

    function restoreIframe(iframe) {
        if (!iframe || iframe.dataset.stLazyDeferred !== '1') return;
        const srcdoc = iframe.dataset.stLazySrcdoc;
        const src = iframe.dataset.stLazySrc;
        delete iframe.dataset.stLazyDeferred;
        delete iframe.dataset.stLazySrcdoc;
        delete iframe.dataset.stLazySrc;
        if (srcdoc !== undefined) iframe.setAttribute('srcdoc', srcdoc);
        else if (src !== undefined) iframe.setAttribute('src', src);
        stats.restoredIframes++;
        updateStatsUi?.();
    }

    function restoreAllDeferredIframes() {
        cancelRestoreDrain();
        pendingRestoreSet.clear();
        document.querySelectorAll('iframe[data-st-lazy-deferred="1"]').forEach((f) => {
            clearIframeRestoreTimer(f);
            restoreIframe(f);
        });
    }

    function maybeDeferIframe(iframe) {
        if (!iframe) return;
        if (String(iframe.id || iframe.name || '').startsWith('TH-script--')) return;
        tagIframeBlockAncestor(iframe);
        if (!prefs.lazyIframes) return;
        const keepCount = prefs.ultraLiteMode ? 2 : RECENT_UNVIRTUALIZED_MES_COUNT;
        if (isInNewestMessages(iframe, keepCount)) {
            if (iframe.dataset.stLazyDeferred === '1') {
                clearIframeRestoreTimer(iframe);
                io?.unobserve(iframe);
                restoreIframe(iframe);
            }
            return;
        }
        const rect = iframe.getBoundingClientRect();
        const vh = window.innerHeight || 900;
        const nearMargin = prefs.ultraLiteMode ? 120 : 300;
        const nearViewport = rect.width > 0 && rect.height > 0 && rect.bottom >= -nearMargin && rect.top <= vh + nearMargin;
        if (iframe.dataset.stLazyDeferred === '1') {
            if (nearViewport) {
                clearIframeRestoreTimer(iframe);
                io?.unobserve(iframe);
                restoreIframe(iframe);
            } else {
                io?.observe(iframe);
            }
            return;
        }
        if (nearViewport) return;

        const srcdoc = iframe.getAttribute('srcdoc');
        const src = iframe.getAttribute('src');
        if (srcdoc && srcdoc.length > 200) {
            iframe.dataset.stLazySrcdoc = srcdoc;
            iframe.dataset.stLazyDeferred = '1';
            iframe.removeAttribute('srcdoc');
            io?.observe(iframe);
            stats.deferredIframes++;
            updateStatsUi?.();
        } else if (src && src !== 'about:blank' && !/^(?:javascript|vbscript|data|blob):/i.test(src.trim())) {
            iframe.dataset.stLazySrc = src;
            iframe.dataset.stLazyDeferred = '1';
            iframe.setAttribute('src', 'about:blank');
            io?.observe(iframe);
            stats.deferredIframes++;
            updateStatsUi?.();
        }
    }

    function scheduleChatRescan() {
        if (!prefs.lazyIframes) return;
        if (rescanTimer) clearTimeout(rescanTimer);
        rescanTimer = setTimeout(() => {
            rescanTimer = null;
            if (!prefs.lazyIframes) return;
            const chatEl = document.getElementById('chat');
            if (chatEl) chatEl.querySelectorAll('iframe').forEach(maybeDeferIframe);
        }, 120);
    }

    function scheduleLazyChatMedia() {
        if (_chatMediaTimer) return;
        const run = () => {
            _chatMediaTimer = null;
            applyLazyChatMedia(document.getElementById('chat'));
        };
        if (typeof window.requestIdleCallback === 'function') {
            _chatMediaTimer = window.requestIdleCallback(run, { timeout: 600 });
        } else {
            _chatMediaTimer = setTimeout(run, 400);
        }
    }

    function syncRecentChatMessages() {
        const chatEl = document.getElementById('chat');
        if (!chatEl) return;
        const keepCount = prefs.ultraLiteMode ? 2 : RECENT_UNVIRTUALIZED_MES_COUNT;
        const mesList = [];
        const rows = chatEl.children;
        for (let i = 0; i < rows.length; i++) {
            if (rows[i].classList?.contains('mes')) mesList.push(rows[i]);
        }
        const recentStart = Math.max(0, mesList.length - keepCount);
        for (let i = 0; i < mesList.length; i++) {
            const m = mesList[i];
            if (i >= recentStart) {
                m.classList.add('st-mes-recent');
                m.classList.remove('st-mes-cv-virt');
                if (m.dataset.stMeasH) {
                    delete m.dataset.stMeasH;
                    m.style.removeProperty('contain-intrinsic-block-size');
                }
                toggleInChatIframeHibernation(m, false);
            } else {
                m.classList.remove('st-mes-recent');
            }
        }
        scheduleMessageVirtualization();
    }

    function cancelScheduledMessageVirtualization() {
        if (!mesVirtTimer) return;
        if (mesVirtIdleUsingRic && typeof window.cancelIdleCallback === 'function') {
            try { window.cancelIdleCallback(mesVirtTimer); } catch {}
        } else {
            clearTimeout(mesVirtTimer);
        }
        mesVirtTimer = null;
        mesVirtIdleUsingRic = false;
    }

    function clearMessageVirtualization() {
        cancelScheduledMessageVirtualization();
        const chatEl = document.getElementById('chat');
        if (!chatEl) return;
        const rows = chatEl.children;
        for (let i = 0; i < rows.length; i++) {
            const m = rows[i];
            if (!m.classList?.contains('mes')) continue;
            m.classList.remove('st-mes-cv-virt');
            if (m.dataset.stMeasH) {
                delete m.dataset.stMeasH;
                m.style.removeProperty('contain-intrinsic-block-size');
            }
        }
    }

    function hasIncompleteImage(mesEl) {
        if (!mesEl || typeof mesEl.querySelectorAll !== 'function') return false;
        const imgs = mesEl.querySelectorAll('img');
        for (let i = 0; i < imgs.length; i++) {
            const im = imgs[i];
            if (!im.complete && (im.getAttribute('src') || im.currentSrc)) return true;
        }
        return false;
    }

    function hasUnhiddenRawFrontendPre(mesEl) {
        if (!mesEl || typeof mesEl.querySelectorAll !== 'function') return false;
        const pres = mesEl.querySelectorAll('pre');
        for (let i = 0; i < pres.length; i++) {
            const pre = pres[i];
            if (pre.classList?.contains('hidden!') || pre.classList?.contains('hidden')) continue;
            const inThWrap = Boolean(pre.parentElement?.classList?.contains('TH-render'));
            const code = pre.querySelector?.('code.custom-html, code.custom-language-html, code.language-html');
            if (inThWrap || code) {
                const len = (code?.textContent?.length ?? pre.textContent?.length ?? 0);
                if (len > 1500) return true;
            }
        }
        return false;
    }

    function syncMessageLevelVirtualization() {
        if (typeof document === 'undefined' || !document) return;
        const chatEl = document.getElementById('chat');
        if (!chatEl) return;
        if (!prefs.contentVisibility && !prefs.ultraLiteMode) {
            clearMessageVirtualization();
            return;
        }
        const rows = chatEl.children;
        const mesList = [];
        for (let i = 0; i < rows.length; i++) {
            if (rows[i].classList?.contains('mes')) mesList.push(rows[i]);
        }
        const minMes = prefs.ultraLiteMode ? 6 : CV_VIRT_MIN_MES_COUNT;
        if (mesList.length <= minMes) {
            clearMessageVirtualization();
            return;
        }
        const keepRecent = prefs.ultraLiteMode ? 2 : CV_VIRT_KEEP_RECENT;
        const olderEnd = Math.max(0, mesList.length - keepRecent);
        for (let i = olderEnd; i < mesList.length; i++) {
            const m = mesList[i];
            m.classList.remove('st-mes-cv-virt');
            if (m.dataset.stMeasH) {
                delete m.dataset.stMeasH;
                m.style.removeProperty('contain-intrinsic-block-size');
            }
        }

        const candidates = [];
        let deferredRawPre = false;
        for (let i = 0; i < olderEnd; i++) {
            const m = mesList[i];
            if (m.classList.contains('last_mes') || m.classList.contains('st-mes-recent') || m.querySelector?.('.edit_textarea')) {
                m.classList.remove('st-mes-cv-virt');
                if (m.dataset.stMeasH) {
                    delete m.dataset.stMeasH;
                    m.style.removeProperty('contain-intrinsic-block-size');
                }
                continue;
            }
            if (m.classList.contains('st-mes-cv-virt') || hasIncompleteImage(m)) continue;
            if (hasUnhiddenRawFrontendPre(m)) {
                deferredRawPre = true;
                continue;
            }
            candidates.push(m);
        }
        if (deferredRawPre && mesVirtDeferRetries < 8) {
            mesVirtDeferRetries++;
            setTimeout(() => {
                if (typeof document !== 'undefined' && document) scheduleMessageVirtualization();
            }, 450);
        } else if (!deferredRawPre) {
            mesVirtDeferRetries = 0;
        }
        if (candidates.length === 0) return;

        // Batch read heights before writing styles/classes so Chromium never thrashes layout
        const heights = new Array(candidates.length);
        for (let i = 0; i < candidates.length; i++) {
            heights[i] = candidates[i].offsetHeight || 0;
        }
        for (let i = 0; i < candidates.length; i++) {
            const h = Math.round(heights[i]);
            if (h < 24) continue;
            const m = candidates[i];
            m.dataset.stMeasH = String(h);
            m.style.containIntrinsicBlockSize = `auto ${h}px`;
            m.classList.add('st-mes-cv-virt');
        }
    }

    function scheduleMessageVirtualization() {
        if (!prefs.contentVisibility && !prefs.ultraLiteMode) {
            clearMessageVirtualization();
            return;
        }
        installResizeVirtualizationWatcher();
        if (mesVirtTimer) return;
        const run = () => {
            mesVirtTimer = null;
            mesVirtIdleUsingRic = false;
            if (typeof document === 'undefined' || !document) return;
            if (isChatActivelyScrolling || (typeof window !== 'undefined' && window.__ST_STREAM_ACTIVE__ === true)) {
                setTimeout(scheduleMessageVirtualization, 180);
                return;
            }
            syncMessageLevelVirtualization();
        };
        if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
            mesVirtIdleUsingRic = true;
            mesVirtTimer = window.requestIdleCallback(run, { timeout: 350 });
        } else {
            mesVirtIdleUsingRic = false;
            mesVirtTimer = setTimeout(run, 120);
        }
    }

    function bindChatResizeObserver() {
        if (typeof ResizeObserver === 'undefined') return;
        const chatEl = document.getElementById('chat');
        if (!chatEl || observedChatResizeEl === chatEl) return;
        if (chatResizeObs) {
            try { chatResizeObs.disconnect(); } catch {}
        }
        observedChatResizeEl = chatEl;
        lastChatWidth = chatEl.clientWidth || 0;
        chatResizeObs = new ResizeObserver(() => {
            const w = chatEl.clientWidth || 0;
            if (!w || w === lastChatWidth) return;
            lastChatWidth = w;
            scheduleVirtRefreshDebounced();
        });
        chatResizeObs.observe(chatEl);
    }

    function installResizeVirtualizationWatcher() {
        bindChatResizeObserver();
        if (resizeVirtInstalled || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
        resizeVirtInstalled = true;
        lastWindowWidth = window.innerWidth || 0;
        window.addEventListener('resize', () => {
            const w = window.innerWidth || 0;
            if (w === lastWindowWidth) return;
            lastWindowWidth = w;
            scheduleVirtRefreshDebounced();
        }, { passive: true });
    }

    function syncChatMesViewportObserver() {
        const chatEl = document.getElementById('chat');
        if (!chatEl) return;
        syncRecentChatMessages();
        if (typeof IntersectionObserver === 'undefined') return;
        if (!chatMesVpObs) {
            chatMesVpObs = new IntersectionObserver((entries) => {
                if (window.__ST_STREAM_ACTIVE__ === true) return;
                for (let i = 0; i < entries.length; i++) {
                    const e = entries[i];
                    const mes = e.target;
                    if (!mes || !mes.isConnected) {
                        chatMesVpObs?.unobserve(mes);
                        continue;
                    }
                    if (mes._stHasIframeWrap === false) continue;
                    const isRecent = mes.classList.contains('last_mes') || mes.classList.contains('st-mes-recent');
                    const shouldHibernate = !e.isIntersecting && !isRecent;
                    if (isChatActivelyScrolling) {
                        pendingHibernationMap.set(mes, shouldHibernate);
                        continue;
                    }
                    if (e.isIntersecting) {
                        pendingHibernationMap.delete(mes);
                        toggleInChatIframeHibernation(mes, false);
                    } else if (!isRecent) {
                        pendingHibernationMap.delete(mes);
                        toggleInChatIframeHibernation(mes, true);
                    }
                }
            }, { root: chatEl, rootMargin: '450px 0px' });
        }
        const rows = chatEl.children;
        for (let i = 0; i < rows.length; i++) {
            const r = rows[i];
            if (r.classList?.contains('mes') && !r.dataset.stVpObserved) {
                r.dataset.stVpObserved = '1';
                chatMesVpObs.observe(r);
            }
        }
    }

    function claimChatDomOwnership() {
        if (typeof globalThis !== 'undefined') {
            globalThis.__ST_CHAT_DOM_OWNER__ = 'ST-SpeedBoost';
            try { globalThis.__ST_V8_DETACH_MEDIA_OBSERVER__?.(); } catch {}
        }
    }

    function installChatMediaLazyObserver() {
        claimChatDomOwnership();
        if (mo) {
            scheduleLazyChatMedia();
            return;
        }
        if (_chatMediaObs) return;
        const chatEl = document.getElementById('chat');
        if (!chatEl) return;
        scheduleLazyChatMedia();
        _chatMediaObs = new MutationObserver(() => {
            syncRecentChatMessages();
            syncChatMesViewportObserver();
            scheduleLazyChatMedia();
        });
        _chatMediaObs.observe(chatEl, { childList: true, subtree: false });
    }

    function syncLazyIframeObservers() {
        claimChatDomOwnership();
        const desiredMargin = prefs.ultraLiteMode ? 120 : 300;
        if (!prefs.lazyIframes) {
            if (rescanTimer) { clearTimeout(rescanTimer); rescanTimer = null; }
            if (io) { io.disconnect(); io = null; ioMarginMode = null; }
            if (mo) { mo.disconnect(); mo = null; }
            restoreAllDeferredIframes();
            installChatMediaLazyObserver();
            return;
        }

        if (io && ioMarginMode !== desiredMargin) {
            io.disconnect();
            io = null;
            ioMarginMode = null;
        }
        if (!io && typeof IntersectionObserver !== 'undefined') {
            ioMarginMode = desiredMargin;
            io = new IntersectionObserver((entries) => {
                for (const entry of entries) {
                    const target = entry.target;
                    if (entry.isIntersecting) {
                        if (!target.isConnected || target.dataset.stLazyDeferred !== '1') {
                            pendingRestoreSet.delete(target);
                            io?.unobserve(target);
                            continue;
                        }
                        const keepCount = prefs.ultraLiteMode ? 2 : RECENT_UNVIRTUALIZED_MES_COUNT;
                        if (isInNewestMessages(target, keepCount)) {
                            pendingRestoreSet.delete(target);
                            clearIframeRestoreTimer(target);
                            io?.unobserve(target);
                            restoreIframe(target);
                            continue;
                        }
                        clearIframeRestoreTimer(target);
                        pendingRestoreSet.add(target);
                        if (!isChatActivelyScrolling) {
                            scheduleRestoreDrain(220);
                        }
                    } else {
                        pendingRestoreSet.delete(target);
                        clearIframeRestoreTimer(target);
                    }
                }
            }, { rootMargin: `${desiredMargin}px 0px` });
        }

        const chatEl = document.getElementById('chat');
        if (chatEl) {
            chatEl.querySelectorAll('iframe').forEach(maybeDeferIframe);
            if (!mo && typeof MutationObserver !== 'undefined') {
                if (_chatMediaObs) {
                    try { _chatMediaObs.disconnect(); } catch {}
                    _chatMediaObs = null;
                }
                mo = new MutationObserver((records) => {
                    if (window.__ST_STREAM_ACTIVE__ === true) {
                        pendingStreamRescan = true;
                        for (let i = 0; i < records.length; i++) {
                            if (records[i].target === chatEl) {
                                syncRecentChatMessages();
                                break;
                            }
                        }
                        return;
                    }
                    let needRescan = false;
                    let sawTopLevelChatMsg = false;
                    let sawMediaNode = false;
                    for (const rec of records) {
                        if (rec.target === chatEl) sawTopLevelChatMsg = true;
                        for (const node of rec.addedNodes) {
                            if (node.nodeType !== 1) continue;
                            if (node.tagName === 'IMG') {
                                sawMediaNode = true;
                            } else if (node.tagName === 'IFRAME') {
                                const hostMes = node.closest?.('.mes');
                                if (hostMes) hostMes._stHasIframeWrap = true;
                                maybeDeferIframe(node);
                                needRescan = true;
                            } else {
                                if (node.classList?.contains('mes')) {
                                    node._stHasIframeWrap = undefined;
                                    needRescan = true;
                                }
                                if (node.childElementCount > 0 && node.querySelectorAll) {
                                    const frames = node.querySelectorAll('iframe');
                                    if (frames.length > 0) {
                                        const hostMes = node.closest?.('.mes');
                                        if (hostMes) hostMes._stHasIframeWrap = true;
                                        needRescan = true;
                                        frames.forEach(maybeDeferIframe);
                                    }
                                    if (!sawMediaNode && node.querySelector('img')) {
                                        sawMediaNode = true;
                                    }
                                }
                            }
                        }
                        if (rec.removedNodes && rec.removedNodes.length > 0) {
                            for (const node of rec.removedNodes) {
                                if (node.nodeType !== 1) continue;
                                if (node.tagName === 'IFRAME') {
                                    clearIframeRestoreTimer(node);
                                    io?.unobserve(node);
                                    needRescan = true;
                                } else if (node.classList?.contains('mes')) {
                                    if (node.childElementCount > 0 && node.querySelectorAll) {
                                        node.querySelectorAll('iframe').forEach((f) => {
                                            clearIframeRestoreTimer(f);
                                            io?.unobserve(f);
                                        });
                                    }
                                    needRescan = true;
                                }
                            }
                        }
                    }
                    if (sawTopLevelChatMsg) {
                        syncRecentChatMessages();
                        syncChatMesViewportObserver();
                    }
                    if (sawTopLevelChatMsg || sawMediaNode) {
                        scheduleLazyChatMedia();
                    }
                    if (needRescan) scheduleChatRescan();
                });
                mo.observe(chatEl, { childList: true, subtree: true });
            }
        }
    }

    function handleChatChanged() {
        if (rescanTimer) { clearTimeout(rescanTimer); rescanTimer = null; }
        cancelRestoreDrain();
        pendingRestoreSet.clear();
        cancelHibernationDrain();
        pendingHibernationMap.clear();
        cancelScheduledMessageVirtualization();
        if (_chatMediaTimer) {
            if (typeof window.cancelIdleCallback === 'function') { try { window.cancelIdleCallback(_chatMediaTimer); } catch {} }
            clearTimeout(_chatMediaTimer);
            _chatMediaTimer = null;
        }
        bindChatResizeObserver();
        syncRecentChatMessages();
        scheduleMessageVirtualization();
        scheduleLazyChatMedia();
        if (chatMesVpObs) {
            chatMesVpObs.disconnect();
            const chatEl = document.getElementById('chat');
            if (chatEl) {
                const rows = chatEl.children;
                for (let i = 0; i < rows.length; i++) {
                    if (rows[i]?.dataset?.stVpObserved) delete rows[i].dataset.stVpObserved;
                }
            }
            setTimeout(syncChatMesViewportObserver, 60);
            setTimeout(syncChatMesViewportObserver, 450);
        }
        if (io) {
            io.disconnect();
            io = null;
            ioMarginMode = null;
            syncLazyIframeObservers();
        }
    }

    function onStreamSettled() {
        if (!pendingStreamRescan) return;
        pendingStreamRescan = false;
        syncRecentChatMessages();
        syncChatMesViewportObserver();
        scheduleMessageVirtualization();
        scheduleLazyChatMedia();
        scheduleChatRescan();
    }

    if (typeof globalThis !== 'undefined') {
        const hooks = (globalThis.__ST_STREAM_SETTLED_HOOKS__ ||= new Set());
        hooks.add(onStreamSettled);
    }

    return {
        applySmoothTextareaSpellcheck,
        installPanelScrollHoverLocks,
        installChatScrollHoverLock,
        syncLazyIframeObservers,
        restoreAllDeferredIframes,
        installChatMediaLazyObserver,
        applyLazyChatMedia,
        syncRecentChatMessages,
        syncChatMesViewportObserver,
        syncMessageLevelVirtualization,
        clearMessageVirtualization,
        onStreamSettled,
        handleChatChanged,
        handleLayoutThemeChanged: scheduleVirtRefreshDebounced,
    };
}

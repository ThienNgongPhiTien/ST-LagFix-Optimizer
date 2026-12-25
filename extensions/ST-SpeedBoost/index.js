// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
import { initLagProfiler } from './profiler.js';
import {
    createPerfHudController, createTelemetryReporter, createToastrPerfSync,
    installFreeCropHook, installHiddenPopperGuard, installSaveSettingsGuard,
    installStyleNoopGuard, installTabAntiResetGuard, installTabRamWarning,
    installTabResetForensics, installThirdPartyRuntimeGuards,
} from './runtime-guards.js';
import { createChatViewportController } from './chat-viewport.js';
import { createStreamSteadyReadController } from './stream-steady-read.js';
import { createEditorBooster } from './editor-booster.js';
import { installLargeChatImportButton } from './large-import.js';
import { createDrawerUi } from './drawer-ui.js';

(() => {
    /** @type {Window & typeof globalThis & Record<string, any>} */ const win = window;
    if (win.__ST_SPEEDBOOST_LOADED__) return;
    win.__ST_SPEEDBOOST_LOADED__ = true;
    installStyleNoopGuard();

    const STORAGE_KEY = 'st_speedboost_prefs_v2';
    const HOST_RAM_CACHE_KEY = 'st_speedboost_host_ram_gb';
    const isMobileUa = /Android|webOS|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '');
    let detectedHostRamGB = (() => {
        try {
            const v = Number(sessionStorage.getItem(HOST_RAM_CACHE_KEY));
            return Number.isFinite(v) && v > 0 ? v : null;
        } catch { return null; }
    })();
    /** @type {Record<string, any> | null} */ let detectedServerRam = null;

    function detectWiCacheHardware() {
        const bridgeHw = window.__ST_WI_REGEX_CACHE__?.getHardwareProfile?.();
        if (bridgeHw && (bridgeHw.hostRamGB || !detectedHostRamGB)) return bridgeHw;
        const devMemGB = Number(navigator.deviceMemory) || (isMobileUa ? 4 : 8);
        const cpuCores = Number(navigator.hardwareConcurrency) || 4;
        const heapLimitMB = performance?.memory?.jsHeapSizeLimit
            ? Math.round(performance.memory.jsHeapSizeLimit / 1048576)
            : (isMobileUa ? 1024 : 4096);
        const effRamGB = detectedHostRamGB;
        if (isMobileUa && ((effRamGB ? effRamGB <= 4 : devMemGB <= 4) || heapLimitMB <= 1200)) {
            return { tier: effRamGB ? `Điện thoại ${effRamGB} GB RAM` : 'Điện thoại / RAM thấp (≤4 GB)', recommended: 2500, maxSafe: 6000, hostRamGB: effRamGB, devMemGB, heapLimitMB, isMob: true };
        }
        if (isMobileUa || (effRamGB ? effRamGB <= 6 : devMemGB <= 6) || heapLimitMB <= 2200) {
            return { tier: isMobileUa ? (effRamGB ? `Điện thoại ${effRamGB} GB RAM` : 'Điện thoại tầm trung (6–8 GB)') : (effRamGB ? `Laptop / PC ${effRamGB} GB RAM` : 'Laptop / PC RAM vừa (≤6 GB)'), recommended: 4000, maxSafe: 12000, hostRamGB: effRamGB, devMemGB, heapLimitMB, isMob: isMobileUa };
        }
        if (effRamGB && effRamGB >= 24) {
            return { tier: `PC ${effRamGB} GB RAM (64-bit)`, recommended: 10000, maxSafe: 80000, hostRamGB: effRamGB, devMemGB, heapLimitMB, isMob: false };
        }
        if ((effRamGB && effRamGB >= 12) || (!effRamGB && cpuCores >= 12 && heapLimitMB >= 3500)) {
            return { tier: effRamGB ? `PC ${effRamGB} GB RAM (64-bit)` : 'PC 64-bit (Đa nhân • trình duyệt ẩn RAM >8 GB)', recommended: 5000, maxSafe: 50000, hostRamGB: effRamGB, devMemGB, heapLimitMB, isMob: false };
        }
        return { tier: effRamGB ? `PC / Laptop ${effRamGB} GB RAM (64-bit)` : 'PC / Laptop (≥8 GB RAM, 64-bit)', recommended: 5000, maxSafe: 25000, hostRamGB: effRamGB, devMemGB, heapLimitMB, isMob: false };
    }

    const wiCacheHw = detectWiCacheHardware();

    const defaults = {
        prefsVersion: 460,
        saveSettingsGuard: true,
        contentVisibility: true,
        smoothGpuBoost: true,
        charListBoost: true,
        regexEditorBoost: true,
        worldbookUiBoost: true,
        freeCropAvatar: true,
        mobileWorldSelect2: true,
        lazyIframes: true, offscreenDehydration: true,
        gpuLiteMode: isMobileUa, pauseAnimOnScroll: false,
        streamSteadyRead: false,
        lagProfilerEnabled: false, preSendTracer: false,
        perfHud: false,
        v9CompatMode: false,
        consoleLogGuard: true, computeWorker: true, workerTokenizer: !isMobileUa, wasmCore: true,
        tabRamWarn: true,
        wiRegexCacheMax: wiCacheHw.recommended,
        ultraLiteMode: false,
        preUltraLiteSnapshot: null,
        ultraLiteSyncedState: null,
    };

    function loadPrefs() {
        try {
            const raw = localStorage.getItem(STORAGE_KEY);
            if (!raw) return { ...defaults };
            const parsed = JSON.parse(raw);
            const merged = { ...defaults, ...parsed };
            if (!parsed.prefsVersion || Number(parsed.prefsVersion) < 460) {
                merged.smoothGpuBoost = true;
                merged.lazyIframes = true;
                merged.lagProfilerEnabled = false;
                merged.prefsVersion = 460;
                try { localStorage.setItem(STORAGE_KEY, JSON.stringify(merged)); } catch {}
            }
            return merged;
        } catch {
            return { ...defaults };
        }
    }

    const prefs = loadPrefs();
    globalThis.__ST_V9_COMPAT_MODE__ = Boolean(prefs.v9CompatMode); globalThis.__ST_V12_DISABLE_COMPUTE_WORKER__ = prefs.computeWorker === false; globalThis.__ST_V12_DISABLE_TOKEN_WORKER__ = prefs.workerTokenizer === false || Boolean(prefs.ultraLiteMode); globalThis.__ST_V12_DISABLE_WASM_CORE__ = prefs.wasmCore === false;
    try { initLagProfiler({ enabled: prefs.lagProfilerEnabled !== false, preSendTracer: prefs.preSendTracer === true }); } catch {}
    installThirdPartyRuntimeGuards(prefs);
    installTabRamWarning({ targetWindow: window, targetDocument: document, prefs });

    function savePrefs() {
        try { localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs)); } catch {}
    }

    const stats = {
        blockedDuplicateSaves: 0,
        deferredIframes: 0,
        restoredIframes: 0,
        foldedBase64Count: 0,
    };

    function updateStatsUi() {
        const el = document.getElementById('st-speedboost-stats');
        if (!el) return;
        const b64Part = stats.foldedBase64Count > 0 ? ` • thu gọn ${stats.foldedBase64Count} Base64` : '';
        el.textContent = `Phiên này: chặn ${stats.blockedDuplicateSaves} lưu trùng • trì hoãn ${stats.deferredIframes} iframe (nạp lại ${stats.restoredIframes})${b64Part}.`;
    }

    const syncToastrPerfMode = createToastrPerfSync(prefs);
    const { syncPerfHud } = createPerfHudController(prefs);
    const telemetryReporter = createTelemetryReporter({ stats, toolVersion: '14.0.4', v9CompatMode: Boolean(prefs.v9CompatMode) });
    installSaveSettingsGuard({ prefs, stats, updateStatsUi, targetWindow: window });
    const tabForensics = installTabResetForensics({
        targetWindow: window,
        targetDocument: document,
        v9CompatMode: Boolean(prefs.v9CompatMode),
    });
    let tabAntiResetHandle = prefs.v9CompatMode
        ? null
        : installTabAntiResetGuard({ targetWindow: window, targetDocument: document });
    const syncV9CompatMode = () => {
        const compat = Boolean(prefs.v9CompatMode);
        globalThis.__ST_V9_COMPAT_MODE__ = compat;
        document.documentElement?.classList?.toggle('st-v9-compat', compat);
        tabForensics?.setV9CompatMode?.(compat);
        if (compat) {
            telemetryReporter.destroy();
            try { tabAntiResetHandle?.destroy?.(); } catch {}
            tabAntiResetHandle = null;
        } else if (!tabAntiResetHandle) {
            tabAntiResetHandle = installTabAntiResetGuard({ targetWindow: window, targetDocument: document });
        }
    };

    const viewport = createChatViewportController({ prefs, stats, updateStatsUi });
    const streamSteadyRead = createStreamSteadyReadController({
        prefs, savePrefs, subscribeChatMutations: viewport.onChatMutations,
        onToggleSync: (next) => {
            const cb = /** @type {HTMLInputElement | null} */ (document.getElementById('st_sb_stream_steady_read'));
            if (cb) cb.checked = Boolean(next);
        },
    });
    const editorBooster = createEditorBooster({ prefs, stats, updateStatsUi });

    /** @type {MutationObserver | null} */ let charImportFlashObserver = null;
    /** @param {Element | null} listEl */ function installCharImportScrollHelper(listEl) {
        if (!listEl || charImportFlashObserver) return;
        const lastHandled = new WeakMap();
        charImportFlashObserver = new MutationObserver((mutations) => {
            const now = Date.now();
            for (const m of mutations) {
                const target = m.target;
                if (!(target instanceof HTMLElement)) continue;
                if (
                    (target.classList.contains('character_select') || target.classList.contains('group_select')) &&
                    target.classList.contains('flash') &&
                    target.classList.contains('animated')
                ) {
                    const prev = lastHandled.get(target) || 0;
                    if (now - prev < 6000) continue;
                    lastHandled.set(target, now);
                    requestAnimationFrame(() => {
                        try {
                            target.scrollIntoView({ behavior: 'auto', block: 'center', inline: 'nearest' });
                        } catch {}
                    });
                }
            }
        });
        charImportFlashObserver.observe(listEl, { subtree: true, attributes: true, attributeFilter: ['class'] });
    }

    function applyCharListLazyImages() {
        const enabled = !!prefs.charListBoost;
        /** @param {Element | DocumentFragment | null} root */ const setImgAttrs = (root) => {
            root?.querySelectorAll?.('img').forEach((img) => {
                if (enabled) {
                    img.setAttribute('loading', 'lazy');
                    img.setAttribute('decoding', 'async');
                } else {
                    img.removeAttribute('loading');
                    img.removeAttribute('decoding');
                }
            });
        };
        for (const id of ['character_template', 'group_select_template', 'group_member_template']) {
            const tpl = /** @type {HTMLTemplateElement | null} */ (document.getElementById(id));
            if (tpl) setImgAttrs(tpl.content || tpl);
        }
        const listEl = document.getElementById('rm_print_characters_block');
        if (listEl) {
            setImgAttrs(listEl);
            installCharImportScrollHelper(listEl);
        }
    }

    function applyCssModes() {
        const rootCls = document.documentElement.classList;
        rootCls.toggle('st-ultra-lite', !!prefs.ultraLiteMode); rootCls.toggle('st-smooth-gpu', !!(prefs.smoothGpuBoost || prefs.ultraLiteMode));
        rootCls.toggle('st-cv-auto', !!prefs.contentVisibility); rootCls.toggle('st-charlist-boost', !!prefs.charListBoost);
        rootCls.toggle('st-mobile-lite', !!(prefs.gpuLiteMode || prefs.ultraLiteMode)); rootCls.toggle('st-pause-anim-scroll', !!prefs.pauseAnimOnScroll);
        rootCls.toggle('st-regex-boost', !!prefs.regexEditorBoost); rootCls.toggle('st-wb-ui-boost', !!prefs.worldbookUiBoost); rootCls.toggle('st-v9-compat', !!prefs.v9CompatMode);
        viewport?.syncScrollAnimPause?.();
        applyCharListLazyImages();
        syncToastrPerfMode();
        viewport?.syncMessageLevelVirtualization?.();
        if ((prefs.gpuLiteMode || prefs.ultraLiteMode || prefs.smoothGpuBoost) && isMobileUa) {
            try { if (!localStorage.getItem('km-statusbar:v1')) localStorage.setItem('km-statusbar:v1', JSON.stringify({ motion: 'low' })); } catch {}
        }
    }

    let wiMassOpenGuardInstalled = false;
    let wiSmallOpenRaf = 0;
    function installInstantWorldEntryToggleHook() {
        const jq = window.jQuery || window.$;
        if (jq && jq.fn && typeof jq.fn.slideToggle === 'function' && !jq.fn.slideToggle.__stWiInstantWrapped) {
            const origSlideToggle = jq.fn.slideToggle;
            /** @this {any} @param {any} [options] @param {...any} rest */ const wrappedSlideToggle = function stInstantWiSlideToggle(options, ...rest) {
                if ((prefs.worldbookUiBoost || prefs.smoothGpuBoost) && this.length === 1) {
                    const el = this[0];
                    if (
                        el &&
                        el.nodeType === 1 &&
                        el.classList?.contains('inline-drawer-content') &&
                        (
                            el.closest('#world_popup_entries_list .world_entry') ||
                            el.closest('#regex_container') ||
                            el.closest('#rm_extensions_block') ||
                            el.closest('#top-settings-holder') ||
                            el.closest('#left-nav-panel') ||
                            el.closest('#right-nav-panel')
                        )
                    ) {
                        const entryEl = el.closest('.world_entry');
                        const cs = window.getComputedStyle(el);
                        const isCurrentlyHidden = el.style.display === 'none' || cs.display === 'none';
                        if (isCurrentlyHidden) {
                            el.style.display = '';
                            const afterClearCs = window.getComputedStyle(el);
                            if (afterClearCs.display === 'none') {
                                const wantsFlex =
                                    el.classList.contains('flex-container') ||
                                    el.classList.contains('flexFlowColumn') ||
                                    el.classList.contains('flex') ||
                                    afterClearCs.flexDirection === 'column' ||
                                    afterClearCs.flexDirection === 'column-reverse' ||
                                    afterClearCs.flexDirection === 'row-reverse' ||
                                    (afterClearCs.gap && afterClearCs.gap !== 'normal' && afterClearCs.gap !== '0px');
                                el.style.display = wantsFlex ? 'flex' : 'block';
                            }
                        } else {
                            el.style.display = 'none';
                        }
                        el.style.height = '';
                        el.style.overflow = '';
                        if (entryEl) entryEl.classList.toggle('st-wi-open', isCurrentlyHidden);
                        const completeCb = (options && typeof options === 'object' && typeof options.complete === 'function')
                            ? options.complete
                            : (typeof options === 'function' ? options : (typeof rest[0] === 'function' ? rest[0] : null));
                        if (completeCb) {
                            try { completeCb.call(el); } catch {}
                        }
                        return this;
                    }
                }
                return origSlideToggle.apply(this, arguments);
            };
            wrappedSlideToggle.__stWiInstantWrapped = true;
            jq.fn.slideToggle = wrappedSlideToggle;
        }
        if (!wiMassOpenGuardInstalled) {
            wiMassOpenGuardInstalled = true;
            document.addEventListener('click', (e) => {
                if (!prefs.worldbookUiBoost) return;
                const clickTarget = e.target && /** @type {Node} */ (e.target).nodeType === 1 ? /** @type {Element} */ (e.target) : null;
                const openBtn = clickTarget ? clickTarget.closest('#OpenAllWIEntries') : null;
                const closeBtn = !openBtn && clickTarget ? clickTarget.closest('#CloseAllWIEntries') : null;
                if (!openBtn && !closeBtn) return;

                const virt = window.__ST_WI_VIRTUAL__;
                if (virt && virt.active && typeof virt.setAllExpanded === 'function') {
                    e.preventDefault();
                    e.stopImmediatePropagation();
                    virt.setAllExpanded(!!openBtn);
                    return;
                }

                const list = document.getElementById('world_popup_entries_list');
                if (!list) return;
                const drawers = Array.from(list.querySelectorAll('.world_entry .inline-drawer'));
                if (drawers.length <= 4) return;
                e.preventDefault();
                e.stopImmediatePropagation();
                if (wiSmallOpenRaf) { cancelAnimationFrame(wiSmallOpenRaf); wiSmallOpenRaf = 0; }
                const expand = !!openBtn;
                let idx = 0;
                const step = () => {
                    wiSmallOpenRaf = 0;
                    const t0 = performance.now();
                    let count = 0;
                    while (idx < drawers.length && count < (expand ? 3 : 20)) {
                        const drawer = drawers[idx++];
                        if (!drawer.isConnected) continue;
                        const content = /** @type {HTMLElement | null} */ (drawer.querySelector(':scope > .inline-drawer-content'));
                        const icon = drawer.querySelector(':scope > .inline-drawer-header .inline-drawer-icon');
                        const entryEl = drawer.closest('.world_entry');
                        if (!content) continue;
                        const isOpen = content.style.display && content.style.display !== 'none';
                        if (expand && !isOpen) {
                            if (icon) { icon.classList.remove('down', 'fa-circle-chevron-down'); icon.classList.add('up', 'fa-circle-chevron-up'); }
                            content.style.display = 'block';
                            content.style.height = '';
                            if (entryEl) entryEl.classList.add('st-wi-open');
                            try { (window.jQuery || window.$)?.(drawer).trigger('inline-drawer-toggle'); } catch {}
                            count++;
                        } else if (!expand && isOpen) {
                            if (icon) { icon.classList.remove('up', 'fa-circle-chevron-up'); icon.classList.add('down', 'fa-circle-chevron-down'); }
                            content.style.display = 'none';
                            content.style.height = '';
                            if (entryEl) entryEl.classList.remove('st-wi-open');
                            try { (window.jQuery || window.$)?.(drawer).trigger('inline-drawer-toggle'); } catch {}
                            count++;
                        }
                        if (expand && performance.now() - t0 >= 8) break;
                    }
                    if (idx < drawers.length) wiSmallOpenRaf = requestAnimationFrame(step);
                };
                wiSmallOpenRaf = requestAnimationFrame(step);
            }, true);
        }
    }

    let managedMobileWorldSelect2 = false;
    function syncMobileWorldSelect2() {
        const jq = window.jQuery || window.$;
        if (!jq || !jq.fn || typeof jq.fn.select2 !== 'function') return;
        const $wi = jq('#world_info');
        if (!$wi.length) return;

        const hasSelect2 = $wi.hasClass('select2-hidden-accessible');
        if (prefs.mobileWorldSelect2) {
            if (hasSelect2) return;
            try {
                $wi.select2({
                    width: '100%',
                    placeholder: 'No Worlds active. Click here to select.',
                    allowClear: true,
                    closeOnSelect: false,
                });
                $wi.addClass('select2_choice_clickable select2_choice_clickable_buttonstyle');
                const $container = $wi.next('span.select2-container');
                $container.off('click.stSbWorldJump').on('click.stSbWorldJump', (event) => {
                    const target = event.target;
                    if (!target || target.closest?.('.select2-selection__choice__remove')) return;
                    const choiceEl = target.closest?.('.select2-selection__choice__display') || target.closest?.('.select2-selection__choice');
                    if (!choiceEl) return;

                    event.preventDefault();
                    try { $wi.select2('close'); } catch {}
                    setTimeout(() => $container.find('textarea').trigger('blur'), 120);

                    const name = (choiceEl.querySelector?.('.select2-selection__choice__display')?.textContent ?? choiceEl.textContent ?? '').replace(/^×\s*/, '').trim();
                    if (!name) return;
                    const $editorSel = jq('#world_editor_select');
                    if (!$editorSel.length) return;
                    const curText = String($editorSel.find('option:selected').text() || '');
                    if (curText === name) return;
                    let matchVal = null;
                    $editorSel.find('option').each(/** @this {HTMLOptionElement} */ function () {
                        if (String(this.textContent || '') === name) {
                            matchVal = this.value;
                            return false;
                        }
                    });
                    if (matchVal !== null) {
                        $editorSel.val(matchVal).trigger('change');
                    }
                });
                managedMobileWorldSelect2 = true;
            } catch {}
        } else if (managedMobileWorldSelect2 && hasSelect2) {
            try {
                $wi.next('span.select2-container').off('click.stSbWorldJump');
                $wi.removeClass('select2_choice_clickable select2_choice_clickable_buttonstyle');
                $wi.select2('destroy');
            } catch {}
            managedMobileWorldSelect2 = false;
        }
    }

    /** @type {{ mountNativeDrawer: () => boolean, refreshDrawerAllUi: (msgText?: string) => void } | null} */ let drawerUi = null;

    function setUltraLiteMode(enable, { syncStSettings = true } = {}) {
        const next = Boolean(enable);
        if (next) {
            if (!prefs.preUltraLiteSnapshot) {
                prefs.preUltraLiteSnapshot = {
                    contentVisibility: prefs.contentVisibility,
                    smoothGpuBoost: prefs.smoothGpuBoost,
                    charListBoost: prefs.charListBoost,
                    worldbookUiBoost: prefs.worldbookUiBoost,
                    regexEditorBoost: prefs.regexEditorBoost,
                    lazyIframes: prefs.lazyIframes,
                    gpuLiteMode: prefs.gpuLiteMode,
                    lagProfilerEnabled: prefs.lagProfilerEnabled,
                    wiRegexCacheMax: prefs.wiRegexCacheMax,
                };
            }
            prefs.ultraLiteMode = true;
            prefs.contentVisibility = true;
            prefs.smoothGpuBoost = true;
            prefs.charListBoost = true;
            prefs.worldbookUiBoost = true;
            prefs.regexEditorBoost = true;
            prefs.lazyIframes = true;
            prefs.gpuLiteMode = true;
            prefs.lagProfilerEnabled = false;
            prefs.wiRegexCacheMax = Math.min(Number(prefs.wiRegexCacheMax || 2500), 2500);
        } else {
            const snap = prefs.preUltraLiteSnapshot;
            if (snap && typeof snap === 'object') {
                if (typeof snap.contentVisibility === 'boolean') prefs.contentVisibility = snap.contentVisibility;
                if (typeof snap.smoothGpuBoost === 'boolean') prefs.smoothGpuBoost = snap.smoothGpuBoost;
                if (typeof snap.charListBoost === 'boolean') prefs.charListBoost = snap.charListBoost;
                if (typeof snap.worldbookUiBoost === 'boolean') prefs.worldbookUiBoost = snap.worldbookUiBoost;
                if (typeof snap.regexEditorBoost === 'boolean') prefs.regexEditorBoost = snap.regexEditorBoost;
                if (typeof snap.lazyIframes === 'boolean') prefs.lazyIframes = snap.lazyIframes;
                if (typeof snap.gpuLiteMode === 'boolean') prefs.gpuLiteMode = snap.gpuLiteMode;
                if (typeof snap.lagProfilerEnabled === 'boolean') prefs.lagProfilerEnabled = snap.lagProfilerEnabled;
                if (typeof snap.wiRegexCacheMax === 'number') prefs.wiRegexCacheMax = snap.wiRegexCacheMax;
            } else {
                prefs.smoothGpuBoost = true;
                prefs.lazyIframes = true;
                prefs.gpuLiteMode = isMobileUa;
                prefs.lagProfilerEnabled = false;
                prefs.wiRegexCacheMax = detectWiCacheHardware().recommended;
            }
            prefs.preUltraLiteSnapshot = null;
            prefs.ultraLiteMode = false;
        }
        prefs.ultraLiteSyncedState = next; globalThis.__ST_V12_DISABLE_TOKEN_WORKER__ = prefs.workerTokenizer === false || next;
        savePrefs();

        if (syncStSettings) {
            try {
                const ctx = window.SillyTavern?.getContext?.();
                const pu = ctx?.powerUserSettings;
                const es = ctx?.extensionSettings;
                if (pu && es) {
                    if (next) {
                        if (!es.st_speedboost_ultra_lite_prev) {
                            es.st_speedboost_ultra_lite_prev = {
                                fast_ui_mode: pu.fast_ui_mode ?? false,
                                blur_strength: pu.blur_strength ?? 10,
                                reduced_motion: pu.reduced_motion ?? false,
                                noShadows: pu.noShadows ?? false,
                                chat_truncation: typeof pu.chat_truncation === 'number' ? pu.chat_truncation : 50,
                                renderDepth: es?.tavern_helper?.render?.depth ?? null,
                                ejsCompileWorkers: typeof es?.EjsTemplate?.compile_workers === 'boolean' ? es.EjsTemplate.compile_workers : null, ejsCacheEnabled: es?.EjsTemplate?.cache_enabled !== undefined ? es.EjsTemplate.cache_enabled : null,
                            };
                        }
                        pu.fast_ui_mode = true; pu.blur_strength = 0; pu.reduced_motion = true; pu.noShadows = true; pu.chat_truncation = 12;
                        if (es?.tavern_helper?.render && typeof es.tavern_helper.render === 'object') {
                            es.tavern_helper.render.depth = 1;
                        }
                        if (es?.EjsTemplate && typeof es.EjsTemplate === 'object') {
                            es.EjsTemplate.compile_workers = false;
                            es.EjsTemplate.cache_enabled = 2;
                        }
                        es.st_speedboost_ultra_lite = true;
                    } else {
                        /** @type {Record<string, any>} */ const prev = (es.st_speedboost_ultra_lite_prev && typeof es.st_speedboost_ultra_lite_prev === 'object')
                            ? es.st_speedboost_ultra_lite_prev
                            : {};
                        pu.fast_ui_mode = prev.fast_ui_mode !== undefined ? Boolean(prev.fast_ui_mode) : false;
                        pu.blur_strength = prev.blur_strength !== undefined ? prev.blur_strength : 10;
                        pu.reduced_motion = prev.reduced_motion !== undefined ? Boolean(prev.reduced_motion) : false;
                        pu.noShadows = prev.noShadows !== undefined ? Boolean(prev.noShadows) : false;
                        if (typeof prev.chat_truncation === 'number') pu.chat_truncation = prev.chat_truncation;
                        else if (pu.chat_truncation === 12) pu.chat_truncation = 50;
                        if (es?.tavern_helper?.render && typeof es.tavern_helper.render === 'object') {
                            if (typeof prev.renderDepth === 'number') es.tavern_helper.render.depth = prev.renderDepth;
                            else if (es.tavern_helper.render.depth === 1) es.tavern_helper.render.depth = isMobileUa ? 2 : 0;
                        }
                        if (es?.EjsTemplate && typeof es.EjsTemplate === 'object') {
                            if (typeof prev.ejsCompileWorkers === 'boolean') es.EjsTemplate.compile_workers = prev.ejsCompileWorkers;
                            if (prev.ejsCacheEnabled !== undefined && prev.ejsCacheEnabled !== null) es.EjsTemplate.cache_enabled = prev.ejsCacheEnabled;
                        }
                        delete es.st_speedboost_ultra_lite_prev;
                        es.st_speedboost_ultra_lite = false;
                    }
                    ctx?.saveSettingsDebounced?.();
                }
            } catch {}
        }

        applyCssModes();
        editorBooster.syncRegexEditorObserver();
        viewport.syncLazyIframeObservers(); viewport.syncOffscreenDehydration?.();
        try { window.__ST_LAG_PROFILER__?.setEnabled?.(!!prefs.lagProfilerEnabled); } catch {}
        try { window.__ST_WI_REGEX_CACHE__?.setLimit?.(Number(prefs.wiRegexCacheMax ?? detectWiCacheHardware().recommended)); } catch {}
        drawerUi?.refreshDrawerAllUi(
            next
                ? '✅ Đã BẬT Chế Độ Siêu Đơn Giản: tắt hiệu ứng GPU/hình nền nặng, 12 tin/chat, Render Depth = 1, giữ 1 iframe mới nhất, tạm tắt LagLog & khóa EJS compile_workers = false!'
                : '✅ Đã TẮT Chế Độ Siêu Đơn Giản và khôi phục lại thiết lập trước đó.',
        );
    }

    function syncUltraLiteFromStSettings() {
        try {
            const flag = window.SillyTavern?.getContext?.()?.extensionSettings?.st_speedboost_ultra_lite;
            if (typeof flag === 'boolean' && flag !== prefs.ultraLiteSyncedState) {
                setUltraLiteMode(flag, { syncStSettings: false });
            }
        } catch {}
    }

    drawerUi = createDrawerUi({
        prefs, stats,
        env: { isMobileUa, hostRamCacheKey: HOST_RAM_CACHE_KEY },
        hostRam: {
            detectWiCacheHardware,
            getHostRamGB: () => detectedHostRamGB, setHostRamGB: (v) => { detectedHostRamGB = v; },
            getServerRam: () => detectedServerRam, setServerRam: (v) => { detectedServerRam = v; },
        },
        forensics: {
            getReport: () => tabForensics?.getReport?.() || null,
            clearReport: () => tabForensics?.clearReport?.(),
            formatLine: () => tabForensics?.formatDiagnosticLine?.() || '',
        },
        actions: {
            savePrefs, applyCssModes, syncPerfHud, syncV9CompatMode,
            syncRegexEditorObserver: editorBooster.syncRegexEditorObserver,
            syncLazyIframeObservers: viewport.syncLazyIframeObservers, syncOffscreenDehydration: viewport.syncOffscreenDehydration,
            syncStreamSteadyRead: streamSteadyRead.sync,
            installFreeCropHook: () => installFreeCropHook(prefs),
            syncMobileWorldSelect2, setUltraLiteMode, updateStatsUi,
        },
    });

    let bootDone = false, bootAppEventBound = false, bootAttempt = 0, /** @type {any} */ bootFallbackTimer = null, /** @type {any} */ bootLateTimer = null;
    const bootBackoffDelays = [300, 600, 1200, 2000, 3000, 4000, 4000];
    const getCtx = () => { try { return window.SillyTavern?.getContext?.() || null; } catch { return null; } };
    const attachBootEvents = () => {
        if (bootAppEventBound) return;
        const ctx = getCtx();
        if (!ctx?.eventSource?.on || !ctx?.eventTypes) return;
        const evs = [ctx.eventTypes.APP_READY, ctx.eventTypes.APP_INITIALIZED].filter(Boolean);
        if (!evs.length) return;
        bootAppEventBound = true;
        evs.forEach((ev) => ctx.eventSource.on(ev, () => runBootMount('event')));
    };
    const attachLayoutEvents = () => {
        const ctx = getCtx();
        if (!ctx?.eventSource?.on || !ctx?.eventTypes) return;
        if (!win.__ST_SB_CHAT_CLEANUP_HOOK__ && ctx.eventTypes.CHAT_CHANGED) {
            win.__ST_SB_CHAT_CLEANUP_HOOK__ = true;
            ctx.eventSource.on(ctx.eventTypes.CHAT_CHANGED, () => viewport.handleChatChanged());
        }
        if (!win.__ST_SB_THEME_HOOK__) {
            const evs = [ctx.eventTypes.THEME_UPDATED, ctx.eventTypes.BACKGROUND_CHANGED].filter(Boolean);
            if (evs.length) {
                win.__ST_SB_THEME_HOOK__ = true;
                evs.forEach((ev) => ctx.eventSource.on(ev, () => viewport.handleLayoutThemeChanged?.()));
            }
        }
    };
    const runPostBootPass = (late) => {
        if (!late) { installHiddenPopperGuard(); syncToastrPerfMode(); }
        applyCharListLazyImages();
        viewport.applyLazyChatMedia(document.getElementById('chat'));
        syncUltraLiteFromStSettings();
        if (!late) window.__ST_WI_REGEX_CACHE__?.setLimit?.(Number(prefs.wiRegexCacheMax ?? wiCacheHw.recommended));
        syncMobileWorldSelect2();
        viewport.syncChatMesViewportObserver();
        attachLayoutEvents();
        if (late) {
            try { window.__ST_MVU_STOP_GUARD_V906__?.tryAttach?.(); } catch {}
            if (!prefs.v9CompatMode) telemetryReporter.schedule();
        }
    };
    function finishBootReady() {
        if (bootDone) return;
        bootDone = true;
        if (bootFallbackTimer) { clearTimeout(bootFallbackTimer); bootFallbackTimer = null; }
        if (bootLateTimer) { clearInterval(bootLateTimer); bootLateTimer = null; }
        applyCharListLazyImages();
        viewport.installChatMediaLazyObserver();
        viewport.installChatScrollHoverLock();
        viewport.installPanelScrollHoverLocks();
        viewport.applySmoothTextareaSpellcheck();
        viewport.syncLazyIframeObservers(); viewport.syncOffscreenDehydration?.();
        viewport.syncChatMesViewportObserver();
        viewport.syncMessageLevelVirtualization();
        streamSteadyRead.sync();
        attachLayoutEvents();
        setTimeout(() => runPostBootPass(false), 900);
        setTimeout(() => runPostBootPass(true), 2500);
    }
    function runBootMount(source = 'fallback') {
        if (bootDone) return;
        installHiddenPopperGuard();
        syncToastrPerfMode();
        installFreeCropHook(prefs);
        installInstantWorldEntryToggleHook();
        installLargeChatImportButton();
        viewport.installChatScrollHoverLock();
        viewport.installPanelScrollHoverLocks();
        viewport.applySmoothTextareaSpellcheck();
        editorBooster.syncRegexEditorObserver();
        attachBootEvents();
        syncPerfHud();
        if (drawerUi?.mountNativeDrawer() && document.getElementById('chat')) { finishBootReady(); return; }
        if (source === 'event') {
            setTimeout(() => { if (!bootDone && drawerUi?.mountNativeDrawer() && document.getElementById('chat')) finishBootReady(); }, 150);
            return;
        }
        if (bootAttempt < bootBackoffDelays.length) {
            bootFallbackTimer = setTimeout(() => { bootFallbackTimer = null; runBootMount('fallback'); }, bootBackoffDelays[bootAttempt++]);
        } else {
            applyCharListLazyImages();
            viewport.installChatMediaLazyObserver();
            viewport.syncLazyIframeObservers(); viewport.syncOffscreenDehydration?.();
            setTimeout(syncMobileWorldSelect2, 500);
            if (!bootLateTimer) { let tries = 0; bootLateTimer = setInterval(() => { if (bootDone || ++tries > 40) { clearInterval(bootLateTimer); bootLateTimer = null; return; } if (drawerUi?.mountNativeDrawer() && document.getElementById('chat')) finishBootReady(); }, 3000); }
        }
    }
    applyCssModes();
    attachBootEvents();
    runBootMount('fallback');
})();

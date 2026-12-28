// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { CORE_PATCH_UNITS } from '../modules/patch-units.mjs';
import { isCoreHookApplied } from '../modules/core-patch-specs.mjs';
import { BackupSession } from '../modules/patch-primitives.mjs';
import { applyFrontendRenderPatch } from '../modules/patches/frontend-render-patch.mjs';
import { inspectCorePatches } from '../modules/core-patch-inspector.mjs';
import {
    DEFAULT_MOBILE_TH_GATE_BYTES,
    computeVibrantSampleParams,
    createThIframeScheduler,
    readMobileThGateConfig,
    shouldGateMobileThScript,
    writeMobileThGateConfig,
} from '../templates/st-v9-iframe-scheduler.js';
import {
    LOCAL_EXT_FILTER_STORAGE_KEY,
    activateExtensionsParallel,
    partitionMobileStaggerPhases,
    resolveAutoLocalExtFilterConfig,
} from '../templates/st-v8-ext-loader.js';
import {
    primeSettingsBaseline,
    resetSettingsDeltaState,
    saveSettingsWithDelta,
} from '../templates/st-v8-settings-client.js';
import {
    classifyFloatingWidget,
    createFloatingDockController,
} from '../extensions/ST-SpeedBoost/floating-dock.js';
import {
    mountLocalExtFilterPanel,
    mountMobileSuperOptControls,
} from '../extensions/ST-SpeedBoost/local-ext-filter.js';

function createMemoryStorage(initial = {}) {
    const map = new Map(Object.entries(initial));
    return {
        getItem(k) { return map.has(k) ? map.get(k) : null; },
        setItem(k, v) { map.set(String(k), String(v)); },
        removeItem(k) { map.delete(k); },
    };
}

function makeTempDir(prefix) {
    return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function createMockStyle(initial = {}) {
    const map = new Map();
    for (const [k, v] of Object.entries(initial)) {
        map.set(k.toLowerCase(), { value: String(v), priority: '' });
    }
    const base = {
        getPropertyValue(k) { return map.get(String(k).toLowerCase())?.value || ''; },
        getPropertyPriority(k) { return map.get(String(k).toLowerCase())?.priority || ''; },
        setProperty(k, v, p = '') { map.set(String(k).toLowerCase(), { value: String(v), priority: String(p) }); },
        removeProperty(k) { map.delete(String(k).toLowerCase()); },
        get cssText() {
            return [...map.entries()].map(([k, v]) => `${k}:${v.value}`).join(';');
        },
        set cssText(val) {
            map.clear();
            for (const part of String(val || '').split(';')) {
                const idx = part.indexOf(':');
                if (idx <= 0) continue;
                map.set(part.slice(0, idx).trim().toLowerCase(), { value: part.slice(idx + 1).trim(), priority: '' });
            }
        },
    };
    return new Proxy(base, {
        get(target, prop) {
            if (typeof prop === 'string' && !(prop in target)) {
                const kebab = prop.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);
                return map.get(kebab)?.value || '';
            }
            return target[prop];
        },
        set(target, prop, value) {
            if (typeof prop === 'string' && !(prop in target)) {
                const kebab = prop.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);
                if (value == null || value === '') map.delete(kebab);
                else map.set(kebab, { value: String(value), priority: '' });
                return true;
            }
            target[prop] = value;
            return true;
        },
    });
}

function createMockEl(tag, opts = {}) {
    const attrs = new Map(Object.entries(opts.attrs || {}));
    const el = {
        nodeType: 1,
        tagName: String(tag || 'DIV').toUpperCase(),
        id: opts.id || '',
        className: opts.className || '',
        hidden: Boolean(opts.hidden),
        isConnected: opts.isConnected !== false,
        parentElement: null,
        parentNode: null,
        children: [],
        style: createMockStyle(opts.inline || {}),
        dataset: {},
        _computed: opts.computed || { position: 'static', display: 'block', visibility: 'visible', opacity: '1', pointerEvents: 'auto' },
        _rect: opts.rect || { left: 10, top: 10, width: 44, height: 44 },
        _rectCalls: 0,
        textContent: opts.textContent || '',
        listeners: new Map(),
        classList: {
            _set: new Set(String(opts.className || '').split(/\s+/).filter(Boolean)),
            add(...c) { for (const x of c) this._set.add(x); },
            remove(...c) { for (const x of c) this._set.delete(x); },
            toggle(c, f) {
                const want = f === undefined ? !this._set.has(c) : Boolean(f);
                if (want) this._set.add(c);
                else this._set.delete(c);
                return want;
            },
            contains(c) { return this._set.has(c); },
        },
        getAttribute(k) {
            if (k === 'id') return el.id || null;
            if (k === 'class') return el.className || null;
            return attrs.has(k) ? attrs.get(k) : null;
        },
        setAttribute(k, v) {
            const s = String(v);
            attrs.set(k, s);
            if (k === 'id') el.id = s;
            if (k === 'class') el.className = s;
        },
        removeAttribute(k) { attrs.delete(k); },
        appendChild(ch) {
            ch.parentElement = el;
            ch.parentNode = el;
            el.children.push(ch);
            return ch;
        },
        remove() {
            if (el.parentElement) {
                const idx = el.parentElement.children.indexOf(el);
                if (idx >= 0) el.parentElement.children.splice(idx, 1);
                el.parentElement = null;
                el.parentNode = null;
            }
        },
        contains(other) {
            let cur = other;
            while (cur) {
                if (cur === el) return true;
                cur = cur.parentElement || cur.parentNode;
            }
            return false;
        },
        getBoundingClientRect() {
            el._rectCalls++;
            const r = el._rect;
            return { ...r, right: r.left + r.width, bottom: r.top + r.height };
        },
        addEventListener(type, fn) {
            if (!el.listeners.has(type)) el.listeners.set(type, []);
            el.listeners.get(type).push(fn);
        },
        removeEventListener(type, fn) {
            const arr = el.listeners.get(type);
            if (!arr) return;
            const i = arr.indexOf(fn);
            if (i >= 0) arr.splice(i, 1);
        },
        findById(id) {
            if (el.id === id) return el;
            for (const c of el.children) {
                const hit = c.findById?.(id);
                if (hit) return hit;
            }
            return null;
        },
    };
    return el;
}

// ---------------------------------------------------------------------------
// 1. Deliverable 1: X-ST-Mobile-Hydrate upgrade detection & CRLF/indent patching
// ---------------------------------------------------------------------------
test('V15.3-W2-1: CRLF v14 script.js missing getSettings X-ST-Mobile-Hydrate is detected as needs_patch and patched cleanly', async () => {
    const tmpDir = makeTempDir('st-v153-hydrate-upgrade-');
    try {
        const pubDir = path.join(tmpDir, 'public');
        const scriptsDir = path.join(pubDir, 'scripts');
        fs.mkdirSync(scriptsDir, { recursive: true });

        // Realistic v14.0.0 CRLF script.js that already has X-ST-Mobile-Hydrate in getChat()
        // (from patch_chats_buffer) but is missing X-ST-Mobile-Hydrate in getSettings()
        const v14CrlfScript = [
            '// [ST-LagFix v14.0.0] markers:',
            '// const _stMid = Number(messageId);',
            '// _stChatScrollRafHandler _stBaseStreamInterval _stSvgTextCache',
            '// _stInstantDrawerSwitch _stInstantExtraBtns _stChatFrag',
            '// _stPopperNoScroll _stRawSettingsObjV6 _stFastMsgFmtV6 _stCharFragV6 _stProgressivePrintV7 _stHyperV7',
            '// _stSlicedShowMoreV114 _stFormatFragmentV13 _stRenderGenGuardV131 _stShowMoreGenGuardV131 _stHeavyCodeShieldV123',
            '// _stSwipeLocalVarsV14 _stSwipeHtmlLruV14 _stEditCancelSnapshotsV14',
            'async function getChat() {',
            "    return fetch('/api/chats/get', { headers: { ...getRequestHeaders(), 'X-ST-Mobile-Hydrate': '1' } });",
            '}',
            'export async function getSettings(initLoaderHandle = null) {',
            "    const response = await fetch('/api/settings/get', {",
            "        method: 'POST',",
            '    headers: getRequestHeaders(),',
            '        body: JSON.stringify({ st_lazy_openai: true, st_raw_settings_obj: true }),',
            '    });',
            '    return response.json();',
            '}',
            '',
        ].join('\r\n');

        const scriptAbs = path.join(pubDir, 'script.js');
        fs.writeFileSync(scriptAbs, v14CrlfScript, 'utf8');
        // Include another already-applied FE_RENDER_SPECS target so r.applied > 0 reproduces the old silent-skip bug
        fs.writeFileSync(path.join(scriptsDir, 'a11y.js'), '// _stA11yFastV113\n', 'utf8');

        const feUnit = CORE_PATCH_UNITS.find((u) => u.id === 'patch_frontend_render_perf');
        assert.ok(feUnit);
        const evalBefore = feUnit.evaluate({
            read: (rel) => {
                const abs = path.join(tmpDir, rel);
                return fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : null;
            },
            sidecarUpToDate: () => true,
        });
        assert.equal(evalBefore.status, 'needs_patch', 'v14 CRLF script.js missing getSettings hydrate header must be needs_patch');
        assert.ok(evalBefore.details.some((d) => d.includes('X-ST-Mobile-Hydrate')));

        const inspBefore = inspectCorePatches(tmpDir, false, 'win32');
        assert.equal(inspBefore.frontendRenderStatus, 'needs_patch');

        const backup = new BackupSession(tmpDir, 'default-user', ['patch_frontend_render_perf']);
        const results = [];
        const incompatibleFiles = [];
        await applyFrontendRenderPatch({
            stPath: tmpDir,
            selected: new Set(['patch_frontend_render_perf']),
            backup,
            results,
            incompatibleFiles,
        });

        assert.equal(incompatibleFiles.length, 0);
        assert.equal(results[0]?.status, 'applied');

        const patched = fs.readFileSync(scriptAbs, 'utf8');
        assert.ok(patched.includes('\r\n'), 'Patched CRLF file must preserve CRLF line endings');
        assert.ok(patched.includes("    headers: ((() =>"), 'Patched getSettings must preserve 4-space indentation');
        assert.equal(isCoreHookApplied('patch_frontend_render_perf', 'public/script.js', patched), true);
        execFileSync(process.execPath, ['--check', scriptAbs]);

        const evalAfter = feUnit.evaluate({
            read: (rel) => {
                const abs = path.join(tmpDir, rel);
                return fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : null;
            },
            sidecarUpToDate: () => true,
        });
        assert.equal(evalAfter.status, 'already_applied');

        // Also verify LF script with tab indentation
        const lfScript = v14CrlfScript
            .replace(/\r\n/g, '\n')
            .replace('    headers: getRequestHeaders(),', '\t\theaders: getRequestHeaders(),');
        fs.writeFileSync(scriptAbs, lfScript, 'utf8');
        const resultsLf = [];
        await applyFrontendRenderPatch({
            stPath: tmpDir,
            selected: new Set(['patch_frontend_render_perf']),
            backup: new BackupSession(tmpDir, 'default-user', ['patch_frontend_render_perf']),
            results: resultsLf,
            incompatibleFiles: [],
        });
        const patchedLf = fs.readFileSync(scriptAbs, 'utf8');
        assert.equal(patchedLf.includes('\r\n'), false);
        assert.ok(patchedLf.includes('\t\theaders: ((() =>'), 'Patched getSettings must preserve tab indentation');
        assert.equal(isCoreHookApplied('patch_frontend_render_perf', 'public/script.js', patchedLf), true);
        execFileSync(process.execPath, ['--check', scriptAbs]);
    } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
});

// ---------------------------------------------------------------------------
// 2. Deliverable 2: Vibrant downscale <= 32x32, qArg >= 2, single shared canvas reuse
// ---------------------------------------------------------------------------
test('V15.3-W2-2: Vibrant helper caps <= 32x32 with qArg >= 2 and wrapper reuses 1 shared canvas across calls', async () => {
    const portrait = computeVibrantSampleParams(400, 600, 5);
    assert.equal(portrait.shouldDownscale, true);
    assert.ok(portrait.width <= 32 && portrait.height === 32);
    assert.equal(portrait.quality, 4);

    const lowQ = computeVibrantSampleParams(512, 512, 1);
    assert.equal(lowQ.shouldDownscale, true);
    assert.equal(lowQ.width, 32);
    assert.equal(lowQ.height, 32);
    assert.equal(lowQ.quality, 2);

    const smallImg = computeVibrantSampleParams(24, 24, 5);
    assert.equal(smallImg.shouldDownscale, false);
    assert.ok(smallImg.quality >= 2 && smallImg.quality <= 4);

    // End-to-end test on fresh module instance with mocked browser window/document
    const prevWin = globalThis.window;
    const prevDoc = globalThis.document;
    const prevStats = globalThis.__ST_V9_IFRAME_SCHED_STATS__;
    const prevDisable = globalThis.__ST_V9_DISABLE_VIBRANT_CACHE__;
    try {
        let canvasesCreated = 0;
        let getContextOpts = null;
        let clearRectCalls = 0;
        let drawImageCalls = 0;
        const vibrantCalls = [];
        let taintedCanvasRef = null;

        function MockVibrant(srcArg, colorCount, quality) {
            if (srcArg && srcArg === taintedCanvasRef) {
                const err = new Error('The canvas has been tainted by cross-origin data.');
                err.name = 'SecurityError';
                throw err;
            }
            vibrantCalls.push({
                isCanvas: srcArg?.tagName === 'CANVAS',
                w: srcArg?.width ?? srcArg?.naturalWidth,
                h: srcArg?.height ?? srcArg?.naturalHeight,
                colorCount,
                quality,
            });
            this.swatches = () => ({
                Vibrant: { getRgb: () => [120, 80, 200], getPopulation: () => 42 },
            });
        }

        const storage = createMemoryStorage();
        const mockWin = {
            localStorage: storage,
            Vibrant: MockVibrant,
            navigator: { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
            location: { hostname: '127.0.0.1', origin: 'http://127.0.0.1:8000' },
        };
        const mockDoc = {
            createElement(tag) {
                if (String(tag).toLowerCase() === 'canvas') {
                    canvasesCreated++;
                    const canvasObj = {
                        tagName: 'CANVAS',
                        width: 0,
                        height: 0,
                        getContext(_type, opts) {
                            getContextOpts = opts;
                            return {
                                clearRect() { clearRectCalls++; },
                                drawImage(imgArg) {
                                    drawImageCalls++;
                                    if (imgArg?.__simulateTaint) {
                                        taintedCanvasRef = canvasObj;
                                    }
                                },
                            };
                        },
                    };
                    return canvasObj;
                }
                return { tagName: String(tag).toUpperCase() };
            },
        };

        globalThis.window = /** @type {any} */ (mockWin);
        globalThis.document = /** @type {any} */ (mockDoc);
        delete globalThis.__ST_V9_IFRAME_SCHED_STATS__;
        delete globalThis.__ST_V9_DISABLE_VIBRANT_CACHE__;

        const freshMod = await import(`../templates/st-v9-iframe-scheduler.js?vibrant_test=${Date.now()}`);
        assert.equal(freshMod.installV9IframeAndVibrantScheduler(), true);

        for (let i = 0; i < 5; i++) {
            const img = { currentSrc: `/thumbnail?type=avatar&file=card_${i}.png`, naturalWidth: 512, naturalHeight: 512 };
            const inst = new mockWin.Vibrant(img, 64, 5);
            assert.deepEqual(inst.swatches().Vibrant.getRgb(), [120, 80, 200]);
        }

        assert.equal(canvasesCreated, 1, 'Wrapper must reuse a single shared canvas across all avatars');
        assert.deepEqual(getContextOpts, { willReadFrequently: true });
        assert.equal(clearRectCalls, 4, 'Same-dimension subsequent draws must clearRect before reuse');
        assert.equal(vibrantCalls.length, 5);
        for (const call of vibrantCalls) {
            assert.equal(call.isCanvas, true);
            assert.ok(call.w <= 32 && call.h <= 32);
            assert.ok(call.quality >= 2 && call.quality <= 4);
        }

        // Cross-origin image without crossOrigin skips sharedCanvas so it cannot taint it
        const drawsBeforeCors = drawImageCalls;
        const xOriginInst = new mockWin.Vibrant({ currentSrc: 'https://cdn.example.test/remote.png', naturalWidth: 512, naturalHeight: 512 }, 64, 5);
        assert.ok(xOriginInst);
        assert.equal(drawImageCalls, drawsBeforeCors, 'Cross-origin image without CORS must not draw onto sharedCanvas');
        assert.equal(vibrantCalls[5].isCanvas, false);

        // Tainted canvas SecurityError resets sharedCanvas and falls back cleanly; next avatar recovers on a fresh canvas
        const taintedInst = new mockWin.Vibrant({
            currentSrc: '/thumbnail?type=avatar&file=redirect_taint.png',
            naturalWidth: 512,
            naturalHeight: 512,
            __simulateTaint: true,
        }, 64, 5);
        assert.deepEqual(taintedInst.swatches().Vibrant.getRgb(), [120, 80, 200]);
        assert.equal(vibrantCalls[6].isCanvas, false, 'SecurityError fallback must invoke RealVibrant with raw img');

        const recoveredInst = new mockWin.Vibrant({
            currentSrc: '/thumbnail?type=avatar&file=after_taint.png',
            naturalWidth: 512,
            naturalHeight: 512,
        }, 64, 5);
        assert.deepEqual(recoveredInst.swatches().Vibrant.getRgb(), [120, 80, 200]);
        assert.equal(canvasesCreated, 2, 'Shared canvas must be recreated after taint reset');
        assert.equal(vibrantCalls[7].isCanvas, true, 'Subsequent same-origin avatar must resume downscaled sampling');
        assert.ok(vibrantCalls[7].w <= 32 && vibrantCalls[7].h <= 32);

        // Cache hit skips RealVibrant completely
        const cachedInst = new mockWin.Vibrant({ currentSrc: '/thumbnail?type=avatar&file=card_0.png', naturalWidth: 512, naturalHeight: 512 }, 64, 5);
        assert.deepEqual(cachedInst.swatches().Vibrant.getRgb(), [120, 80, 200]);
        assert.equal(vibrantCalls.length, 8);
        assert.equal(globalThis.__ST_V9_IFRAME_SCHED_STATS__.vibrantHits, 1);

        // Kill-switch bypasses cache & downscaling
        globalThis.__ST_V9_DISABLE_VIBRANT_CACHE__ = true;
        const rawInst = new mockWin.Vibrant({ currentSrc: '/thumbnail?type=avatar&file=card_0.png', naturalWidth: 512, naturalHeight: 512 }, 64, 5);
        assert.ok(rawInst);
        assert.equal(vibrantCalls.length, 9);
        assert.equal(vibrantCalls[8].isCanvas, false);
        assert.equal(vibrantCalls[8].quality, 5);
    } finally {
        if (prevWin === undefined) delete globalThis.window;
        else globalThis.window = prevWin;
        if (prevDoc === undefined) delete globalThis.document;
        else globalThis.document = prevDoc;
        if (prevStats === undefined) delete globalThis.__ST_V9_IFRAME_SCHED_STATS__;
        else globalThis.__ST_V9_IFRAME_SCHED_STATS__ = prevStats;
        if (prevDisable === undefined) delete globalThis.__ST_V9_DISABLE_VIBRANT_CACHE__;
        else globalThis.__ST_V9_DISABLE_VIBRANT_CACHE__ = prevDisable;
    }
});

// ---------------------------------------------------------------------------
// 3. Deliverable 3: Deferred mobile primeSettingsBaseline & early save cancellation
// ---------------------------------------------------------------------------
test('V15.3-W2-3: primeSettingsBaseline defers on mobile browsers, cancels cleanly on early save, and respects immediate/no-op guards', async () => {
    const prevWin = globalThis.window;
    const prevDoc = globalThis.document;
    const prevNavDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    try {
        resetSettingsDeltaState();
        let idleCallbacksQueued = 0;
        const mockWin = {
            requestIdleCallback(fn) {
                idleCallbacksQueued++;
                const id = setTimeout(() => fn({ didTimeout: false, timeRemaining: () => 12 }), 5);
                id.unref?.();
                return id;
            },
            cancelIdleCallback(id) {
                clearTimeout(id);
            },
        };
        globalThis.window = /** @type {any} */ (mockWin);
        globalThis.document = /** @type {any} */ ({});
        Object.defineProperty(globalThis, 'navigator', {
            configurable: true,
            value: { userAgent: 'Mozilla/5.0 (Linux; Android 14; Mobile) Chrome/124.0.0.0', deviceMemory: 4 },
        });

        const payload = { theme: 'Dark', extension_settings: { demo: { text: 'a'.repeat(2048) } } };

        // 3a. Early save before deferred timer fires cancels pending prime with 0 ms wait & 100% lossless full save
        const primeSlowPromise = primeSettingsBaseline(payload, { deferMs: 5000 });
        let fullSaveCalls = 0;
        const t0 = Date.now();
        const earlySave = await saveSettingsWithDelta({
            payload,
            fallbackFullSaveFn: async () => {
                fullSaveCalls++;
                return { ok: true };
            },
        });
        const elapsed = Date.now() - t0;
        assert.equal(earlySave.ok, true);
        assert.equal(earlySave.op, 'full_baseline');
        assert.equal(fullSaveCalls, 1);
        assert.ok(elapsed < 500, `Early save must not wait for 5000ms deferred prime (took ${elapsed}ms)`);
        assert.equal(await primeSlowPromise, false, 'Cancelled deferred prime promise must resolve to false');

        // 3b. baselineSynced no-op guard returns false immediately after full save synced baseline
        assert.equal(await primeSettingsBaseline(payload, { deferMs: 10 }), false);

        // 3c. Deferred boot prime completes after deferMs + requestIdleCallback -> subsequent unchanged save is noop
        resetSettingsDeltaState();
        const deferredPromise = primeSettingsBaseline(payload, { deferMs: 25 });
        const didPrime = await deferredPromise;
        assert.equal(didPrime, true);
        assert.ok(idleCallbacksQueued >= 1);

        const noopRes = await saveSettingsWithDelta({
            payload,
            fallbackFullSaveFn: async () => { throw new Error('must not full-save after deferred baseline'); },
        });
        assert.equal(noopRes.ok, true);
        assert.equal(noopRes.op, 'noop');

        // 3d. resetSettingsDeltaState cancels pending deferred prime cleanly
        resetSettingsDeltaState();
        const resetPromise = primeSettingsBaseline(payload, { deferMs: 5000 });
        resetSettingsDeltaState();
        assert.equal(await resetPromise, false);

        // 3e. options.immediate === true cancels a pending deferred timer and runs immediately
        const pendingBeforeImmediate = primeSettingsBaseline(payload, { deferMs: 5000 });
        const tImm = Date.now();
        const immediateRes = await primeSettingsBaseline(payload, { immediate: true, deferMs: 5000 });
        assert.equal(immediateRes, true);
        assert.ok((Date.now() - tImm) < 500, 'immediate: true must cancel pending deferred timer without waiting');
        assert.equal(await pendingBeforeImmediate, false);
    } finally {
        resetSettingsDeltaState();
        if (prevWin === undefined) delete globalThis.window;
        else globalThis.window = prevWin;
        if (prevDoc === undefined) delete globalThis.document;
        else globalThis.document = prevDoc;
        if (prevNavDesc) Object.defineProperty(globalThis, 'navigator', prevNavDesc);
        else delete globalThis.navigator;
    }
});

// ---------------------------------------------------------------------------
// 4. Deliverable 4: Floating Dock fast-reject & boot-settle debounce
// ---------------------------------------------------------------------------
test('V15.3-W2-4: Floating Dock skips getComputedStyle on hidden inline nodes, avoids ancestor walks on non-widgets, and coalesces boot rescans', () => {
    const body = createMockEl('body');
    const parentWrap = createMockEl('div', {
        computed: { position: 'static', display: 'block', transform: 'none' },
    });
    body.appendChild(parentWrap);

    const csCounts = new Map();
    const countingGetCS = (node) => {
        csCounts.set(node, (csCounts.get(node) || 0) + 1);
        return node._computed || {};
    };

    // 4a. classifyFloatingWidget pre-getComputedStyle fast-reject
    const hiddenCases = [
        createMockEl('div', { hidden: true }),
        createMockEl('div', { inline: { display: 'none' } }),
        createMockEl('div', { inline: { visibility: 'hidden' } }),
        createMockEl('div', { inline: { opacity: '0' } }),
    ];
    for (const el of hiddenCases) {
        parentWrap.appendChild(el);
        assert.equal(
            classifyFloatingWidget(el, { body, viewportW: 390, viewportH: 844, getComputedStyleFn: countingGetCS }),
            null,
        );
        assert.equal(csCounts.get(el) || 0, 0, 'Inline-hidden / hidden element must incur 0 getComputedStyle calls');
        assert.equal(csCounts.get(parentWrap) || 0, 0, 'Inline-hidden element must incur 0 ancestor getComputedStyle calls');
    }

    // Non-fixed / oversized elements call getComputedStyle ONCE on self, 0 on ancestors
    const staticEl = createMockEl('div', { computed: { position: 'static', display: 'block', visibility: 'visible', opacity: '1', pointerEvents: 'auto' } });
    const bigFixedEl = createMockEl('div', {
        computed: { position: 'fixed', display: 'block', visibility: 'visible', opacity: '1', pointerEvents: 'auto' },
        rect: { left: 0, top: 0, width: 320, height: 320 },
    });
    parentWrap.appendChild(staticEl);
    parentWrap.appendChild(bigFixedEl);

    assert.equal(classifyFloatingWidget(staticEl, { body, viewportW: 390, viewportH: 844, getComputedStyleFn: countingGetCS }), null);
    assert.equal(csCounts.get(staticEl), 1);
    assert.equal(csCounts.get(parentWrap) || 0, 0);

    assert.equal(classifyFloatingWidget(bigFixedEl, { body, viewportW: 390, viewportH: 844, getComputedStyleFn: countingGetCS }), null);
    assert.equal(csCounts.get(bigFixedEl), 1);
    assert.equal(csCounts.get(parentWrap) || 0, 0);

    // Valid fixed widget inside a transform ancestor IS rejected by hasFixedContainingBlockAncestor after size check
    const transformedAnc = createMockEl('div', { computed: { position: 'static', display: 'block', transform: 'translateZ(0)' } });
    const trappedIcon = createMockEl('div', {
        computed: { position: 'fixed', display: 'block', visibility: 'visible', opacity: '1', pointerEvents: 'auto' },
        rect: { left: 10, top: 20, width: 44, height: 44 },
    });
    body.appendChild(transformedAnc);
    transformedAnc.appendChild(trappedIcon);
    assert.equal(classifyFloatingWidget(trappedIcon, { body, viewportW: 390, viewportH: 844, getComputedStyleFn: countingGetCS }), null);
    assert.ok((csCounts.get(transformedAnc) || 0) >= 1);

    // Parked widget with inline visibility:hidden still classifies when adjustedGetCS provides visibility:'visible'
    const parkedIcon = createMockEl('div', {
        id: 'parked-ok',
        inline: { visibility: 'hidden' },
        attrs: { 'data-st-dock': 'parked' },
        computed: { position: 'fixed', display: 'block', visibility: 'visible', opacity: '1', pointerEvents: 'auto' },
        rect: { left: 10, top: 20, width: 44, height: 44 },
    });
    body.appendChild(parkedIcon);
    const parkedCls = classifyFloatingWidget(parkedIcon, { body, viewportW: 390, viewportH: 844, getComputedStyleFn: countingGetCS });
    assert.equal(parkedCls?.kind, 'icon');

    // 4b. rescan Phase 1 fast-reject (display:none/opacity:0/hidden) while preserving visibility:hidden wrapper walk + deferInitialRescan coalescing
    const dockBody = createMockEl('body');
    const hiddenBodyChild = createMockEl('div', { id: 'hidden-node', inline: { display: 'none' } });
    const hiddenAttrChild = createMockEl('div', { id: 'hidden-attr', hidden: true });
    const hiddenOpChild = createMockEl('div', { id: 'hidden-op', inline: { opacity: '0' } });
    const visHiddenWrapper = createMockEl('div', {
        id: 'vis-hidden-wrapper',
        inline: { visibility: 'hidden' },
        computed: { position: 'static', display: 'block', visibility: 'hidden', opacity: '1', pointerEvents: 'none' },
        rect: { left: 0, top: 0, width: 0, height: 0 },
    });
    const visibleChildFab = createMockEl('div', {
        id: 'ext-fab-vis-child',
        inline: { visibility: 'visible' },
        computed: { position: 'fixed', display: 'flex', visibility: 'visible', opacity: '1', pointerEvents: 'auto' },
        rect: { left: 12, top: 180, width: 44, height: 44 },
    });
    visHiddenWrapper.appendChild(visibleChildFab);
    const validFab = createMockEl('div', {
        id: 'ext-fab-1',
        computed: { position: 'fixed', display: 'flex', visibility: 'visible', opacity: '1', pointerEvents: 'auto' },
        rect: { left: 12, top: 100, width: 44, height: 44 },
    });
    dockBody.appendChild(hiddenBodyChild);
    dockBody.appendChild(hiddenAttrChild);
    dockBody.appendChild(hiddenOpChild);
    dockBody.appendChild(visHiddenWrapper);
    dockBody.appendChild(validFab);

    const dockCsCounts = new Map();
    const timers = [];
    let nextTimerId = 1;
    let observerCb = null;

    class MockMutationObserver {
        constructor(cb) { observerCb = cb; }
        observe() {}
        disconnect() {}
        takeRecords() { return []; }
    }

    const mockDoc = {
        body: dockBody,
        documentElement: { clientWidth: 390, clientHeight: 844 },
        createElement: (t) => createMockEl(t),
        getElementById: (id) => dockBody.findById(id),
        addEventListener() {},
        removeEventListener() {},
    };
    const mockWin = {
        innerWidth: 390,
        innerHeight: 844,
        location: { hostname: '192.0.2.20' },
        navigator: { userAgent: 'Mozilla/5.0 (Linux; Android 14; Mobile) Chrome/124.0.0.0' },
        MutationObserver: MockMutationObserver,
        __ST_V9_CHAT_SWITCHING__: false,
        getComputedStyle(el) {
            dockCsCounts.set(el, (dockCsCounts.get(el) || 0) + 1);
            return el._computed || {};
        },
        setTimeout(fn, ms) {
            const rec = { id: nextTimerId++, fn, ms, cleared: false };
            timers.push(rec);
            return rec.id;
        },
        clearTimeout(id) {
            const hit = timers.find((t) => t.id === id);
            if (hit) hit.cleared = true;
        },
        addEventListener() {},
        removeEventListener() {},
    };

    const ctrl = createFloatingDockController({
        win: mockWin,
        doc: mockDoc,
        storage: createMemoryStorage(),
        isMobile: true,
        isLan: true,
        deferInitialRescan: true,
        bootSettleMs: 2200,
    });

    // Initial boot deferred rescan -> 0 getComputedStyle calls on widgets synchronously!
    assert.equal(ctrl.getConfig().enabled, true);
    assert.equal(dockCsCounts.get(validFab) || 0, 0, 'deferInitialRescan must avoid synchronous boot rescan');
    assert.equal(timers.filter((t) => !t.cleared).length, 1);
    assert.equal(timers[0].ms, 650);

    // Burst of 5 DOM mutations during boot coalesces into a single trailing 650ms timer
    assert.ok(typeof observerCb === 'function');
    for (let i = 0; i < 5; i++) {
        observerCb([{ type: 'childList', addedNodes: [createMockEl('div')], removedNodes: [] }]);
    }
    const activeTimers = timers.filter((t) => !t.cleared);
    assert.equal(activeTimers.length, 1, 'Boot DOM bursts must coalesce into 1 trailing timer');
    assert.equal(activeTimers[0].ms, 650);

    // While chat switching is active, timer firing reschedules instead of scanning
    mockWin.__ST_V9_CHAT_SWITCHING__ = true;
    activeTimers[0].fn();
    assert.equal(dockCsCounts.get(validFab) || 0, 0, 'Must not rescan while __ST_V9_CHAT_SWITCHING__ is true');

    // Once chat switching finishes and trailing timer fires, rescan runs once and skips hidden nodes
    mockWin.__ST_V9_CHAT_SWITCHING__ = false;
    const latestTimer = timers.findLast((t) => !t.cleared);
    assert.ok(latestTimer);
    latestTimer.fn();

    assert.equal(ctrl.getState().dockedCount, 2);
    assert.equal(validFab.getAttribute('data-st-dock'), 'parked');
    assert.equal(visibleChildFab.getAttribute('data-st-dock'), 'parked', 'visibility:visible fixed child inside visibility:hidden wrapper must be discovered');
    assert.equal(dockCsCounts.get(hiddenBodyChild) || 0, 0);
    assert.equal(dockCsCounts.get(hiddenAttrChild) || 0, 0);
    assert.equal(dockCsCounts.get(hiddenOpChild) || 0, 0);
    assert.equal(hiddenBodyChild._rectCalls, 0);
    assert.equal(hiddenAttrChild._rectCalls, 0);
    assert.equal(hiddenOpChild._rectCalls, 0);
    ctrl.destroy();
});

// ---------------------------------------------------------------------------
// 5. Deliverable 5: 100% Interactive 3P Extensions & Scripts via Non-Destructive Staggered Boot
// ---------------------------------------------------------------------------
test('V15.3-W2-5a: ext-loader keeps 100% extensions on mobile via Phase 1/Phase 2 staggered batches and respects kill-switch/opt-in', async () => {
    const prevNavDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    const prevLocDesc = Object.getOwnPropertyDescriptor(globalThis, 'location');
    const prevStorageDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    const prevStag = globalThis.__ST_LOCAL_EXT_STAGGERED__;
    const prevAutoSlim = globalThis.__ST_LOCAL_EXT_AUTO_SLIM__;
    const prevSkipped = globalThis.__ST_LOCAL_EXT_SKIPPED__;
    const prevFilterActive = globalThis.__ST_V8_EXT_LOADER_FILTER_ACTIVE__;
    const prevDisableStagger = globalThis.__ST_V8_DISABLE_MOBILE_EXT_STAGGER__;
    try {
        const mobileEnv = {
            navigator: { userAgent: 'Mozilla/5.0 (Linux; Android 14; Mobile) Chrome/124.0.0.0' },
            location: { hostname: '192.0.2.30' },
        };
        assert.deepEqual(resolveAutoLocalExtFilterConfig(createMemoryStorage(), mobileEnv), {
            config: null,
            autoActivated: false,
        });

        const candidates = [
            { name: 'regex', manifest: { display_name: 'Regex', loading_order: 1 } },
            { name: 'third-party/ST-SpeedBoost', manifest: { display_name: 'ST-SpeedBoost', loading_order: 2 } },
            { name: 'third-party/JS-Slash-Runner', manifest: { display_name: 'JS-Slash-Runner', loading_order: 3, dependencies: ['third-party/core-dep'] } },
            { name: 'third-party/core-dep', manifest: { display_name: 'Core Dep', loading_order: 4 } },
            { name: 'third-party/ui-ext-1', manifest: { display_name: 'UI 1' } },
            { name: 'third-party/ui-ext-2', manifest: { display_name: 'UI 2' } },
            { name: 'third-party/ui-ext-3', manifest: { display_name: 'UI 3' } },
            { name: 'third-party/ui-ext-4', manifest: { display_name: 'UI 4' } },
            { name: 'third-party/ui-ext-5', manifest: { display_name: 'UI 5' } },
        ];

        const { phase1, phase2 } = partitionMobileStaggerPhases(candidates);
        assert.deepEqual(phase1.map((x) => x.name), [
            'regex',
            'third-party/ST-SpeedBoost',
            'third-party/JS-Slash-Runner',
            'third-party/core-dep',
        ]);
        assert.equal(phase2.length, 5);

        Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: createMemoryStorage() });
        Object.defineProperty(globalThis, 'navigator', { configurable: true, value: mobileEnv.navigator });
        Object.defineProperty(globalThis, 'location', { configurable: true, value: mobileEnv.location });

        const trace = [];
        let phase2Active = 0;
        let maxPhase2Concurrency = 0;
        let frameYields = 0;
        let tierYields = 0;

        await activateExtensionsParallel(
            candidates,
            async (item) => {
                const isP2 = item.name.startsWith('third-party/ui-ext-');
                if (isP2) {
                    phase2Active++;
                    if (phase2Active > maxPhase2Concurrency) maxPhase2Concurrency = phase2Active;
                }
                trace.push(item.name);
                await Promise.resolve();
                if (isP2) phase2Active--;
                return item.name;
            },
            {
                concurrency: 6,
                yieldFrameFn: async () => {
                    frameYields++;
                    trace.push('__FRAME_YIELD__');
                },
                yieldTierFn: async () => {
                    tierYields++;
                    trace.push('__TIER_YIELD__');
                },
            },
        );

        assert.equal(globalThis.__ST_LOCAL_EXT_AUTO_SLIM__, false);
        assert.equal(globalThis.__ST_LOCAL_EXT_STAGGERED__, 5);
        assert.equal(frameYields, 1);
        assert.equal(tierYields, 2, '5 Phase-2 extensions in batches of 2 => 3 batches => 2 inter-batch yields');
        assert.ok(maxPhase2Concurrency <= 2, `Phase 2 concurrency must be capped <= 2 (got ${maxPhase2Concurrency})`);

        const frameIdx = trace.indexOf('__FRAME_YIELD__');
        assert.ok(frameIdx >= 4);
        for (const coreName of ['regex', 'third-party/ST-SpeedBoost', 'third-party/JS-Slash-Runner', 'third-party/core-dep']) {
            assert.ok(trace.indexOf(coreName) < frameIdx, `${coreName} must finish before Phase 2 frame yield`);
        }
        for (let i = 1; i <= 5; i++) {
            assert.ok(trace.indexOf(`third-party/ui-ext-${i}`) > frameIdx, `ui-ext-${i} must load in Phase 2`);
        }

        // Kill-switch disables stagger while still loading 100%
        globalThis.__ST_V8_DISABLE_MOBILE_EXT_STAGGER__ = true;
        let ksYields = 0;
        const ksRes = await activateExtensionsParallel(candidates, async (item) => item.name, {
            yieldFrameFn: async () => { ksYields++; },
            yieldTierFn: async () => { ksYields++; },
        });
        assert.equal(ksYields, 0);
        assert.equal(globalThis.__ST_LOCAL_EXT_STAGGERED__, 0);
        assert.equal(ksRes.length, candidates.length);
        delete globalThis.__ST_V8_DISABLE_MOBILE_EXT_STAGGER__;

        // Explicit opt-in custom preset still works
        const customStore = createMemoryStorage({
            [LOCAL_EXT_FILTER_STORAGE_KEY]: JSON.stringify({ version: 1, preset: 'custom', disabled: ['third-party/ui-ext-5'] }),
        });
        Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: customStore });
        const customRes = await activateExtensionsParallel(candidates, async (item) => item.name, {
            yieldFrameFn: async () => {},
            yieldTierFn: async () => {},
        });
        assert.equal(customRes.includes('third-party/ui-ext-5'), false);
        assert.equal(customRes.length, candidates.length - 1);
    } finally {
        if (prevNavDesc) Object.defineProperty(globalThis, 'navigator', prevNavDesc);
        else delete globalThis.navigator;
        if (prevLocDesc) Object.defineProperty(globalThis, 'location', prevLocDesc);
        else delete globalThis.location;
        if (prevStorageDesc) Object.defineProperty(globalThis, 'localStorage', prevStorageDesc);
        else delete globalThis.localStorage;
        if (prevStag === undefined) delete globalThis.__ST_LOCAL_EXT_STAGGERED__;
        else globalThis.__ST_LOCAL_EXT_STAGGERED__ = prevStag;
        if (prevAutoSlim === undefined) delete globalThis.__ST_LOCAL_EXT_AUTO_SLIM__;
        else globalThis.__ST_LOCAL_EXT_AUTO_SLIM__ = prevAutoSlim;
        if (prevSkipped === undefined) delete globalThis.__ST_LOCAL_EXT_SKIPPED__;
        else globalThis.__ST_LOCAL_EXT_SKIPPED__ = prevSkipped;
        if (prevFilterActive === undefined) delete globalThis.__ST_V8_EXT_LOADER_FILTER_ACTIVE__;
        else globalThis.__ST_V8_EXT_LOADER_FILTER_ACTIVE__ = prevFilterActive;
        if (prevDisableStagger === undefined) delete globalThis.__ST_V8_DISABLE_MOBILE_EXT_STAGGER__;
        else globalThis.__ST_V8_DISABLE_MOBILE_EXT_STAGGER__ = prevDisableStagger;
    }
});

test('V15.3-W2-5b: Mobile TH iframe scheduler staggers >=1KB scripts, prioritizes card-local then lighter global, yields 48ms after heavy, and releases memory', () => {
    // Default Mobile TH Gate is 'off'
    assert.equal(readMobileThGateConfig(createMemoryStorage()).mode, 'off');

    const globalCatalog = [
        { id: 'glob-heavy', name: 'Global Heavy Panel' },
        { id: 'glob-light', name: 'Global Light Widget' },
        { id: 'glob-predefine', name: 'Predefine Helper' },
    ];
    const ctxProvider = () => ({
        extensionSettings: { tavern_helper: { script: { scripts: globalCatalog } } },
    });

    const applied = [];
    const tickQueue = [];
    const delayQueue = [];

    const sched = createThIframeScheduler({
        heavyBytes: 120000,
        messageHeavyBytes: 100000,
        mobileStagger: true,
        mobileScriptHeavyBytes: 1024,
        mobileHeavyYieldMs: 48,
        mobileHeavyYieldThreshold: 153600,
        contextProvider: ctxProvider,
        applySrcdoc: (el, val) => applied.push({ id: el.id, bytes: val.length }),
        scheduleTick: (fn) => tickQueue.push(fn),
        scheduleDelay: (fn, ms) => {
            const rec = { fn, ms };
            delayQueue.push(rec);
            return rec;
        },
        shouldGateMobileScript: (el, text) => shouldGateMobileThScript(el, text, {
            storage: createMemoryStorage(),
            isMobileLan: true,
            contextProvider: ctxProvider,
        }),
    });

    const elGlobalHeavy = { id: 'TH-script--Global Heavy Panel--glob-heavy', dataset: {} };
    const elGlobalLight = { id: 'TH-script--Global Light Widget--glob-light', dataset: {} };
    const elGlobalPredef = { id: 'TH-script--Predefine Helper--glob-predefine', dataset: {} };
    const elCardLocal = { id: 'TH-script--Card HUD--card-hud-1', dataset: {} };
    const elMvuCore = { id: 'TH-script--MVU Core--mvu-core-1', dataset: {} };

    // 1. Critical MVU core bypasses stagger and mounts immediately
    assert.equal(sched.setSrcdoc(elMvuCore, 'x'.repeat(200000)), 'immediate');
    assert.equal(applied.length, 1);
    assert.equal(applied[0].id, elMvuCore.id);

    // 2. Small >= 1KB scripts (even with "Global" / "Predefine" in title!) are staggered, NEVER silently gated
    assert.equal(sched.setSrcdoc(elGlobalHeavy, 'H'.repeat(200000)), 'staggered');
    assert.equal(sched.setSrcdoc(elGlobalLight, 'L'.repeat(4096)), 'staggered');
    assert.equal(sched.setSrcdoc(elGlobalPredef, 'P'.repeat(2048)), 'staggered');
    assert.equal(sched.setSrcdoc(elCardLocal, 'C'.repeat(200000)), 'staggered');
    assert.equal(sched.getStats().mobileScriptGated, 0);

    // 3. Drain order: Card-local FIRST (even though 200KB!), then Global Predefine (2KB), then Global Light (4KB), then Global Heavy (200KB)
    assert.equal(tickQueue.length, 1);
    tickQueue.shift()();
    assert.equal(applied[1].id, elCardLocal.id, 'Card-local script must mount before global UI scripts');
    assert.equal(sched.getPendingSrcdoc(elCardLocal), null, 'Applied entry must release pending srcdoc');

    // Because Card-local was 200KB (>= 153600), next drain MUST hold by 48ms via scheduleDelay!
    assert.equal(tickQueue.length, 0);
    assert.equal(delayQueue.length, 1);
    assert.equal(delayQueue[0].ms, 48);

    // Fire 48ms delayed drain -> mounts Global Predefine (2KB, lightest global)
    delayQueue.shift().fn();
    assert.equal(applied[2].id, elGlobalPredef.id);
    // 2KB < 153600 -> schedules normal tick, not 48ms delay
    assert.equal(delayQueue.length, 0);
    assert.equal(tickQueue.length, 1);

    // Drain -> mounts Global Light (4KB)
    tickQueue.shift()();
    assert.equal(applied[3].id, elGlobalLight.id);
    assert.equal(tickQueue.length, 1);

    // Drain -> mounts Global Heavy (200KB)
    tickQueue.shift()();
    assert.equal(applied[4].id, elGlobalHeavy.id);
    assert.equal(sched.getStats().queued, 0);

    // 4. Global MVU core script keeps critical_mvu_core protection reason even under default mode: 'off'
    const elGlobalMvu = { id: 'TH-script--Global MVU--glob-mvu', dataset: {} };
    globalCatalog.push({ id: 'glob-mvu', name: 'Global MVU' });
    assert.equal(sched.setSrcdoc(elGlobalMvu, 'x'.repeat(120000)), 'immediate');
    const loggedGlobalMvu = sched.getEntries().find((e) => e.scriptId === 'glob-mvu');
    assert.equal(loggedGlobalMvu?.reason, 'critical_mvu_core');

    // 5. Opt-in Mobile TH Gate ('auto') still gates heavy global scripts when explicitly enabled by user
    const optInStore = createMemoryStorage();
    writeMobileThGateConfig({ mode: 'auto', thresholdBytes: DEFAULT_MOBILE_TH_GATE_BYTES, allowedIds: [], blockedIds: [] }, optInStore);
    const decision = shouldGateMobileThScript(elGlobalHeavy, 'H'.repeat(200000), {
        storage: optInStore,
        isMobileLan: true,
        contextProvider: ctxProvider,
    });
    assert.equal(decision.gate, true);
    assert.equal(decision.reason, 'heavy_global_mobile');
});

test('V15.3-W2-5c: Tab 3 UI displays non-destructive default wording for Local Ext Filter & Mobile TH Gate', () => {
    const body = createMockEl('body');
    const doc = {
        body,
        createElement(tag) {
            const el = createMockEl(tag);
            if (String(tag).toLowerCase() === 'select') {
                el._val = '';
                Object.defineProperty(el, 'value', {
                    get() { return el._val || el.children[0]?.value || ''; },
                    set(v) { el._val = String(v ?? ''); },
                });
            }
            return el;
        },
        getElementById(id) { return body.findById(id); },
    };

    const extRoot = createMockEl('div', { id: 'ext_root' });
    const superRoot = createMockEl('div', { id: 'super_root' });
    body.appendChild(extRoot);
    body.appendChild(superRoot);
    const storage = createMemoryStorage();

    const extPanel = mountLocalExtFilterPanel(extRoot, {
        doc: /** @type {any} */ (doc),
        storage: /** @type {any} */ (storage),
        manifests: { 'third-party/demo': { display_name: 'Demo' } },
        loaderActive: true,
    });
    const pill = doc.getElementById('st_sb_local_ext_status_pill');
    assert.ok(pill);
    assert.equal(pill.textContent, 'Tắt mặc định (Giữ đủ 100% ext & script — dàn tải mượt)');

    const superPanel = mountMobileSuperOptControls(superRoot, {
        doc: /** @type {any} */ (doc),
        storage: /** @type {any} */ (storage),
        globalScope: {},
    });
    const sel = doc.getElementById('st_sb_mobile_th_gate_mode');
    assert.ok(sel);
    assert.equal(sel.value, 'off');
    assert.equal(sel.children[0]?.textContent, 'Tắt mặc định (Giữ đủ 100% ext & script — dàn tải mượt)');

    extPanel.destroy();
    superPanel.destroy();
});

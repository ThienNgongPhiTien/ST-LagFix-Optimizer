#!/usr/bin/env node
// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
/*
 * Automated Chromium CDP & Playwright WebKit Live Verification Harness for ST-LagFix Optimizer v14.4.0.
 *
 * Verifies the Floating Widget Dock (Hardened Zero-Reparenting v2) and Dark Telemetry Cockpit
 * Control Center across three live browser passes:
 *   - Pass A: Chromium CDP Desktop (1366x900 @1x, hasTouch: false)
 *   - Pass B: Chromium CDP Mobile (390x844 @3x, hasTouch: true, isMobile: true)
 *   - Pass C: Playwright WebKit Mobile (428x926 @3x, hasTouch: true, isMobile: true)
 *
 * Zero external dependencies in package.json (0 npm install), hermetic 127.0.0.1:0 HTTP fixture,
 * zero writes to user data. Pass C auto-discovers a locally cached Playwright + WebKit runtime
 * and skips gracefully only when Playwright/WebKit is absent in a clean CI container.
 *
 * Usage:
 *   node scripts/bench-v14.4-control-center-dock.mjs
 *   node scripts/bench-v14.4-control-center-dock.mjs --json=bench-v14.4.json
 *   node scripts/bench-v14.4-control-center-dock.mjs --require-webkit
 *   node scripts/bench-v14.4-control-center-dock.mjs --no-webkit
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EXT_DIR = path.join(ROOT_DIR, 'extensions', 'ST-SpeedBoost');
const EXT_URL_PREFIX = '/scripts/extensions/third-party/ST-SpeedBoost/';
const NOOP = () => {};

const UA_DESKTOP_CHROMIUM = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';
const UA_MOBILE_CHROMIUM = 'Mozilla/5.0 (Linux; Android 15; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Mobile Safari/537.36';
const UA_MOBILE_WEBKIT = 'Mozilla/5.0 (Mobile; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';

const CONTROL_CENTER_TABS = Object.freeze(['overview', 'dock', 'mobile', 'render', 'ram', 'advanced']);

/**
 * @typedef {{
 *   id: string,
 *   label: string,
 *   engine: 'chromium-cdp' | 'playwright-webkit',
 *   width: number,
 *   height: number,
 *   deviceScaleFactor: number,
 *   isMobile: boolean,
 *   hasTouch: boolean,
 *   userAgent: string,
 *   platform: string,
 *   maxOpenMs: number,
 *   expectLoafApi: boolean,
 * }} BrowserProfile
 *
 * @typedef {{
 *   navigate: (url: string) => Promise<void>,
 *   evaluate: (expr: string, timeoutMs?: number) => Promise<any>,
 *   clickAt: (x: number, y: number) => Promise<void>,
 *   dragVertical: (x: number, startY: number, endY: number, steps?: number) => Promise<void>,
 *   pressEscape: () => Promise<void>,
 *   clearEvents: () => void,
 *   getEvents: () => { jsExceptions: string[], httpErrors: string[], loadFailures: string[] },
 *   close: () => Promise<void>,
 * }} LiveDriver
 *
 * @typedef {{
 *   name: string,
 *   passed: boolean,
 *   detail: string,
 * }} GateResult
 */

/** @type {readonly BrowserProfile[]} */
const CHROMIUM_PROFILES = Object.freeze([
    Object.freeze({
        id: 'desktop-1366x900',
        label: 'Pass A — Chromium CDP Desktop (1366x900)',
        engine: 'chromium-cdp',
        width: 1366,
        height: 900,
        deviceScaleFactor: 1,
        isMobile: false,
        hasTouch: false,
        userAgent: UA_DESKTOP_CHROMIUM,
        platform: 'Win32',
        maxOpenMs: 30,
        expectLoafApi: true,
    }),
    Object.freeze({
        id: 'mobile-390x844',
        label: 'Pass B — Chromium CDP Mobile (390x844 @3x)',
        engine: 'chromium-cdp',
        width: 390,
        height: 844,
        deviceScaleFactor: 3,
        isMobile: true,
        hasTouch: true,
        userAgent: UA_MOBILE_CHROMIUM,
        platform: 'Linux armv8l',
        maxOpenMs: 30,
        expectLoafApi: true,
    }),
]);

/** @type {BrowserProfile} */
const WEBKIT_MOBILE_PROFILE = Object.freeze({
    id: 'webkit-mobile-428x926-3x',
    label: 'Pass C — Playwright WebKit Mobile (428x926 @3x)',
    engine: 'playwright-webkit',
    width: 428,
    height: 926,
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
    userAgent: UA_MOBILE_WEBKIT,
    platform: 'Mobile',
    maxOpenMs: 80,
    expectLoafApi: false,
});

/**
 * @param {string[]} argv
 * @returns {{ jsonPath: string, requireWebKit: boolean, skipWebKit: boolean }}
 */
function parseArgs(argv) {
    let jsonPath = '';
    let requireWebKit = false;
    let skipWebKit = false;
    for (const arg of argv.slice(2)) {
        if (arg.startsWith('--json=')) {
            jsonPath = path.resolve(arg.slice('--json='.length));
        } else if (arg === '--require-webkit') {
            requireWebKit = true;
        } else if (arg === '--no-webkit') {
            skipWebKit = true;
        }
    }
    return { jsonPath, requireWebKit, skipWebKit };
}

/**
 * @param {number} ms
 * @returns {Promise<void>}
 */
function delay(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * @param {number} n
 * @param {number} [digits]
 * @returns {number}
 */
function round(n, digits = 2) {
    const f = 10 ** digits;
    return Math.round(n * f) / f;
}

/**
 * Reads extension manifest version so the hermetic fixture avoids false version-stale alerts.
 * @returns {string}
 */
function readExtensionVersion() {
    try {
        const raw = fs.readFileSync(path.join(EXT_DIR, 'manifest.json'), 'utf8');
        const parsed = JSON.parse(raw);
        const ver = String(parsed?.version || '').trim();
        return ver || '14.4.0';
    } catch {
        return '14.4.0';
    }
}

/**
 * Dynamically imports findBrowserExecutable from bug-hunter/cdp-driver.mjs
 * without pulling excluded bug-hunter files into jsconfig typecheck scope.
 * @returns {Promise<() => string | null>}
 */
async function loadBrowserFinder() {
    const cdpDriverUrl = pathToFileURL(path.join(ROOT_DIR, 'bug-hunter', 'cdp-driver.mjs')).href;
    const mod = await import(cdpDriverUrl);
    if (typeof mod?.findBrowserExecutable !== 'function') {
        throw new Error('bug-hunter/cdp-driver.mjs does not export findBrowserExecutable');
    }
    return mod.findBrowserExecutable;
}

/**
 * Builds the hermetic SillyTavern-like HTML fixture mounting real ST-SpeedBoost modules
 * and all 6 floating widget archetypes.
 * @param {string} extVersion
 * @returns {string}
 */
function buildFixtureHtml(extVersion) {
    const safeVersion = extVersion.replace(/[^0-9A-Za-z._-]/g, '');
    return `<!doctype html>
<html lang="vi">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
  <title>ST-LagFix v14.4 Live Verification Fixture</title>
  <link rel="stylesheet" href="${EXT_URL_PREFIX}style.css" />
  <style>
    html, body {
      margin: 0;
      padding: 0;
      width: 100%;
      min-height: 100%;
      background: #0b101a;
      color: #e2e8f0;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      font-size: 14px;
    }
    #bg1 {
      position: fixed;
      inset: 0;
      z-index: 0;
      pointer-events: none;
      background: radial-gradient(circle at 20% 10%, rgba(56, 189, 248, 0.08), transparent 45%);
    }
    #top-bar {
      position: fixed;
      top: 0;
      left: 0;
      right: 0;
      height: 44px;
      z-index: 100;
      background: #111827;
      border-bottom: 1px solid #1f2937;
      display: flex;
      align-items: center;
      padding: 0 12px;
      box-sizing: border-box;
      font-weight: 600;
    }
    #sheld {
      position: relative;
      z-index: 10;
      max-width: 980px;
      margin: 52px auto 0;
      padding: 8px 12px 110px;
      box-sizing: border-box;
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    #chat {
      height: 360px;
      overflow-y: auto;
      background: #0f172a;
      border: 1px solid #1e293b;
      border-radius: 10px;
      padding: 10px;
      box-sizing: border-box;
    }
    #chat .mes {
      padding: 10px 12px;
      margin-bottom: 8px;
      border-radius: 8px;
      background: #162033;
      border: 1px solid #24344d;
      line-height: 1.5;
    }
    #form_sheld {
      position: fixed;
      left: 0;
      right: 0;
      bottom: 0;
      z-index: 90;
      background: #111827;
      border-top: 1px solid #1f2937;
      padding: 8px 12px;
      box-sizing: border-box;
    }
    #send_form {
      max-width: 960px;
      margin: 0 auto;
      display: flex;
      gap: 8px;
      align-items: center;
    }
    #send_textarea {
      flex: 1;
      height: 36px;
      border-radius: 8px;
      border: 1px solid #334155;
      background: #0b111c;
      color: #edf2f9;
      padding: 6px 10px;
      box-sizing: border-box;
      resize: none;
    }
    #qr--bar {
      position: fixed;
      left: 12px;
      bottom: 60px;
      width: 112px;
      height: 30px;
      z-index: 95;
      border-radius: 8px;
      background: #1e293b;
      border: 1px solid #334155;
      color: #cbd5e1;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 12px;
    }
    #extensions_settings2 {
      width: 100%;
      max-width: 100%;
      box-sizing: border-box;
    }
    .inline-drawer {
      border: 1px solid #24344d;
      border-radius: 10px;
      background: #101827;
      overflow: hidden;
    }
    .inline-drawer-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 10px 12px;
      cursor: pointer;
      user-select: none;
      background: #152033;
      border-bottom: 1px solid #24344d;
    }
    .inline-drawer-content {
      display: block;
      padding: 8px;
    }

    /* 6 real floating widget archetypes */
    .ext-widget-base {
      position: fixed;
      z-index: 400;
      box-sizing: border-box;
      cursor: pointer;
      user-select: none;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      font-size: 12px;
      font-weight: 600;
      color: #f8fafc;
      border: 1px solid rgba(148, 163, 184, 0.55);
      background: #1e293b;
      padding: 0;
    }
    #ext-round-fab {
      width: 48px;
      height: 48px;
      border-radius: 999px;
      background: #0284c7;
    }
    #ext-quota-pill {
      width: 136px;
      height: 34px;
      border-radius: 999px;
      background: #0f766e;
    }
    #ext-edge-mascot {
      width: 64px;
      height: 80px;
      border-radius: 12px;
      background: #7c3aed;
    }
    #ext-inline-menu {
      width: 48px;
      height: 48px;
      border-radius: 10px;
      background: #b45309;
    }
    #ext-inline-menu-popup {
      position: absolute;
      left: 52px;
      top: -10px;
      width: 180px;
      height: 200px;
      border-radius: 10px;
      background: #1e293b;
      border: 1px solid #38bdf8;
      color: #f8fafc;
      padding: 10px;
      box-sizing: border-box;
      display: none;
      z-index: 500;
    }
    #ext-transformed-parent {
      position: fixed;
      left: 0;
      top: 0;
      width: 0;
      height: 0;
      pointer-events: none;
      transform: translateZ(0);
      z-index: 410;
    }
    #ext-transformed-child {
      position: fixed;
      width: 44px;
      height: 44px;
      border-radius: 10px;
      pointer-events: auto;
      background: #be123c;
    }
    #ext-late-fab {
      width: 44px;
      height: 44px;
      border-radius: 999px;
      background: #047857;
    }
  </style>
</head>
<body>
  <div id="bg1"></div>
  <header id="top-bar">SillyTavern Hermetic Fixture</header>
  <main id="sheld">
    <section id="chat" aria-label="Chat messages"></section>
    <section id="extensions_settings2" aria-label="Extensions Settings"></section>
  </main>
  <div id="qr--bar">Quick Replies</div>
  <div id="form_sheld">
    <form id="send_form" onsubmit="return false;">
      <textarea id="send_textarea" placeholder="Type message..."></textarea>
    </form>
  </div>

  <!-- Archetype 1: Round icon (48x48) -->
  <button type="button" id="ext-round-fab" class="ext-widget-base" title="Round Action" style="right: 20px; bottom: 180px;">FAB</button>

  <!-- Archetype 2: Wide pill (136x34) -->
  <button type="button" id="ext-quota-pill" class="ext-widget-base" title="Quota Meter" style="right: 20px; bottom: 240px;">Quota Meter</button>

  <!-- Archetype 3: Edge-peeking tall mascot (64x80, left: -14px, with !important z-index) -->
  <button type="button" id="ext-edge-mascot" class="ext-widget-base" title="Edge Mascot" style="top: 260px; left: -14px; z-index: 420 !important;">Mascot</button>

  <!-- Archetype 4: Click-to-expand in-place popup widget (48x48 -> 180x200 absolute child) -->
  <div id="ext-inline-menu" class="ext-widget-base" role="button" tabindex="0" title="Inline Menu" style="bottom: 180px; left: 20px;">
    <span>Menu</span>
    <div id="ext-inline-menu-popup">Expanded Inline Menu (180x200)</div>
  </div>

  <!-- Archetype 5: Widget inside transform: translateZ(0) wrapper (MUST be skipped untouched) -->
  <div id="ext-transformed-parent">
    <button type="button" id="ext-transformed-child" class="ext-widget-base" title="Transformed Child" style="top: 120px; left: 20px;">TX</button>
  </div>

  <script type="module">
    import { createDrawerUi } from '${EXT_URL_PREFIX}drawer-ui.js';
    import { createControlCenterShell } from '${EXT_URL_PREFIX}control-center.js';
    import { createFloatingDockController } from '${EXT_URL_PREFIX}floating-dock.js';
    import { readCachedDiagScore } from '${EXT_URL_PREFIX}browser-doctor.js';

    window.__TEST_MODULES_LOADED__ = {
      createDrawerUi: typeof createDrawerUi === 'function',
      createControlCenterShell: typeof createControlCenterShell === 'function',
      createFloatingDockController: typeof createFloatingDockController === 'function',
      readCachedDiagScore: typeof readCachedDiagScore === 'function',
    };
    window.__TEST_SETTINGS_SAVES__ = 0;
    window.__LAST_DIAG_COPIED_TEXT__ = '';
    window.__ST_SB_LOADED_VERSION__ = '${safeVersion}';
    window.__ST_V10_PLUGIN_AVAIL__ = true;

    const origFetch = window.fetch.bind(window);
    window.fetch = (input, init) => {
      const url = typeof input === 'string' ? input : String(input?.url || '');
      const method = String(init?.method || (typeof input === 'object' && input?.method) || 'GET').toUpperCase();
      if (url.includes('/api/settings/save') && method === 'POST') {
        window.__TEST_SETTINGS_SAVES__++;
      }
      return origFetch(input, init);
    };
    const origXhrOpen = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function patchedOpen(method, url, ...rest) {
      if (String(url || '').includes('/api/settings/save') && String(method || '').toUpperCase() === 'POST') {
        window.__TEST_SETTINGS_SAVES__++;
      }
      return origXhrOpen.call(this, method, url, ...rest);
    };

    try {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          async writeText(text) {
            window.__LAST_DIAG_COPIED_TEXT__ = String(text || '');
          },
        },
      });
    } catch {}

    const chatEl = document.getElementById('chat');
    const mockChat = [];
    for (let i = 0; i < 18; i++) {
      mockChat.push({ mes: 'Message #' + (i + 1) });
      const mes = document.createElement('div');
      mes.className = 'mes';
      mes.textContent = 'Sample dialogue floor #' + (i + 1) + ' — verifying smooth scrolling, viewport layout, and live browser telemetry without layout regressions.';
      chatEl.appendChild(mes);
    }

    window.SillyTavern = {
      getContext() {
        return {
          chat: mockChat,
          name2: 'FixtureCharacter',
          extensionSettings: { disabledExtensions: [] },
          saveSettingsDebounced() {
            void fetch('/api/settings/save', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
          },
        };
      },
    };

    window.__WIDGET_CLICKS__ = {
      'ext-round-fab': 0,
      'ext-quota-pill': 0,
      'ext-edge-mascot': 0,
      'ext-inline-menu': 0,
      'ext-transformed-child': 0,
      'ext-late-fab': 0,
    };

    const captureWidgetBaseline = (el) => {
      const r = el.getBoundingClientRect();
      const props = {};
      for (let i = 0; i < el.style.length; i++) {
        const name = el.style[i];
        props[name] = {
          value: el.style.getPropertyValue(name),
          priority: el.style.getPropertyPriority(name),
        };
      }
      return {
        rect: {
          left: Math.round(r.left * 100) / 100,
          top: Math.round(r.top * 100) / 100,
          width: Math.round(r.width * 100) / 100,
          height: Math.round(r.height * 100) / 100,
        },
        cssText: el.style.cssText,
        props,
      };
    };

    window.__CAPTURE_WIDGET_BASELINE__ = captureWidgetBaseline;
    window.__WIDGET_BASELINES__ = {};

    for (const id of ['ext-round-fab', 'ext-quota-pill', 'ext-edge-mascot', 'ext-inline-menu', 'ext-transformed-child']) {
      const el = document.getElementById(id);
      if (!el) continue;
      window.__WIDGET_BASELINES__[id] = captureWidgetBaseline(el);
      el.addEventListener('click', () => {
        window.__WIDGET_CLICKS__[id]++;
        if (id === 'ext-inline-menu') {
          const popup = document.getElementById('ext-inline-menu-popup');
          if (popup) popup.style.display = 'block';
        }
      });
    }

    // Archetype 6: Late-injected widget appended 250ms after scheduling
    window.__SCHEDULE_LATE_WIDGET__ = (delayMs = 250) => new Promise((resolve) => {
      if (document.getElementById('ext-late-fab')) {
        resolve(true);
        return;
      }
      setTimeout(() => {
        const late = document.createElement('button');
        late.type = 'button';
        late.id = 'ext-late-fab';
        late.className = 'ext-widget-base';
        late.title = 'Late Widget';
        late.textContent = 'Late';
        late.setAttribute('style', 'bottom: 250px; left: 20px;');
        late.addEventListener('click', () => {
          window.__WIDGET_CLICKS__['ext-late-fab']++;
        });
        document.body.appendChild(late);
        window.__WIDGET_BASELINES__['ext-late-fab'] = captureWidgetBaseline(late);
        resolve(true);
      }, delayMs);
    });

    const isMobileUa = /Android|Mobile/i.test(navigator.userAgent || '')
      || Boolean(window.matchMedia?.('(pointer: coarse)')?.matches);

    const prefs = {
      saveSettingsGuard: true,
      contentVisibility: true,
      smoothGpuBoost: true,
      charListBoost: true,
      regexEditorBoost: true,
      worldbookUiBoost: true,
      freeCropAvatar: true,
      mobileWorldSelect2: true,
      lazyIframes: true,
      offscreenDehydration: true,
      gpuLiteMode: isMobileUa,
      pauseAnimOnScroll: false,
      streamSteadyRead: false,
      lagProfilerEnabled: false,
      preSendTracer: false,
      perfHud: false,
      v9CompatMode: false,
      consoleLogGuard: true,
      computeWorker: true,
      workerTokenizer: !isMobileUa,
      wasmCore: true,
      tabRamWarn: true,
      wiRegexCacheMax: 5000,
      ultraLiteMode: false,
      iosThinClient: 'auto',
      displayImageProxy: 'auto',
      hideFloatingWidgets: false,
    };

    const stats = {
      blockedDuplicateSaves: 0,
      deferredIframes: 0,
      restoredIframes: 0,
      foldedBase64Count: 0,
    };

    let hostRamGB = 16;
    let serverRam = { rssMB: 180, budgetMB: 6144, runtime: 'Node.js', isAndroid: false };

    const drawerUi = createDrawerUi({
      prefs,
      stats,
      env: {
        isMobileUa,
        hostRamCacheKey: 'st_speedboost_host_ram_gb',
        toolVersion: '${safeVersion}',
      },
      hostRam: {
        detectWiCacheHardware: () => ({
          tier: isMobileUa ? 'Mobile (4 GB)' : 'Desktop (16 GB)',
          recommended: isMobileUa ? 2500 : 5000,
          maxSafe: isMobileUa ? 6000 : 25000,
          hostRamGB,
          devMemGB: isMobileUa ? 4 : 8,
          heapLimitMB: isMobileUa ? 1024 : 4096,
          isMob: isMobileUa,
        }),
        getHostRamGB: () => hostRamGB,
        setHostRamGB: (v) => { hostRamGB = v; },
        getServerRam: () => serverRam,
        setServerRam: (v) => { serverRam = v; },
      },
      forensics: {
        getReport: () => null,
        clearReport: () => {},
        formatLine: () => '',
      },
      actions: {
        savePrefs: () => {
          try { localStorage.setItem('st_speedboost_prefs_v2', JSON.stringify(prefs)); } catch {}
        },
        applyCssModes: () => {},
        syncPerfHud: () => {},
        syncV9CompatMode: () => {},
        syncRegexEditorObserver: () => {},
        syncLazyIframeObservers: () => {},
        syncOffscreenDehydration: () => {},
        syncStreamSteadyRead: () => {},
        installFreeCropHook: () => {},
        syncMobileWorldSelect2: () => {},
        setUltraLiteMode: (next) => { prefs.ultraLiteMode = Boolean(next); },
        updateStatsUi: () => {
          const el = document.getElementById('st-speedboost-stats');
          if (el) el.textContent = 'Hermetic fixture telemetry active';
        },
      },
    });

    drawerUi.mountNativeDrawer();
    const toggleBtn = document.querySelector('#st_speedboost_drawer .inline-drawer-toggle');
    const drawerIcon = document.querySelector('#st_speedboost_drawer .inline-drawer-icon');
    const drawerContent = document.querySelector('#st_speedboost_drawer .inline-drawer-content');
    if (drawerIcon) {
      drawerIcon.classList.remove('down');
      drawerIcon.classList.add('up');
    }
    toggleBtn?.addEventListener('click', () => {
      if (!drawerContent) return;
      const opening = drawerContent.style.display === 'none';
      drawerContent.style.display = opening ? 'block' : 'none';
      if (drawerIcon) {
        drawerIcon.classList.toggle('up', opening);
        drawerIcon.classList.toggle('down', !opening);
      }
    });

    window.__TEST_DRAWER_UI__ = drawerUi;
    window.__TEST_FIXTURE_READY__ = true;
  </script>
</body>
</html>`;
}

/**
 * Starts the hermetic 127.0.0.1:0 HTTP server serving real extensions/ST-SpeedBoost/* files
 * and tracking any accidental POST /api/settings/save requests.
 * @param {string} extVersion
 */
async function startFixtureServer(extVersion) {
    const html = buildFixtureHtml(extVersion);
    let serverSettingsSaves = 0;

    /** @type {Record<string, string>} */
    const mimeByExt = {
        '.js': 'application/javascript; charset=utf-8',
        '.mjs': 'application/javascript; charset=utf-8',
        '.css': 'text/css; charset=utf-8',
        '.json': 'application/json; charset=utf-8',
        '.svg': 'image/svg+xml',
        '.html': 'text/html; charset=utf-8',
    };

    const server = http.createServer((req, res) => {
        const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
        const pathname = reqUrl.pathname;
        const method = String(req.method || 'GET').toUpperCase();

        if (pathname === '/' || pathname === '/index.html') {
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
            res.end(html);
            return;
        }

        if (pathname === '/favicon.ico') {
            res.writeHead(204);
            res.end();
            return;
        }

        if (pathname.startsWith(EXT_URL_PREFIX)) {
            const rel = pathname.slice(EXT_URL_PREFIX.length);
            const resolved = path.resolve(EXT_DIR, rel);
            if (!resolved.startsWith(EXT_DIR + path.sep) && resolved !== EXT_DIR) {
                res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
                res.end('Forbidden');
                return;
            }
            if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
                res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
                res.end('Not Found');
                return;
            }
            const ext = path.extname(resolved).toLowerCase();
            res.writeHead(200, {
                'Content-Type': mimeByExt[ext] || 'application/octet-stream',
                'Cache-Control': 'no-store',
            });
            res.end(fs.readFileSync(resolved));
            return;
        }

        if (pathname === '/api/settings/save' && method === 'POST') {
            serverSettingsSaves++;
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ ok: true }));
            return;
        }

        if (pathname === '/api/plugins/st-lagfix-server/health') {
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ ok: true, version: extVersion }));
            return;
        }

        if (pathname === '/api/plugins/st-lagfix-server/lan-info') {
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ ok: true, available: false, reason: 'hermetic_fixture', urls: [] }));
            return;
        }

        if (pathname === '/api/plugins/st-lagfix-server/extensions-bundle' || pathname === '/api/extensions/st-v8-manifests') {
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({
                ok: true,
                manifests: {
                    'third-party/ST-SpeedBoost': { display_name: 'ST-SpeedBoost' },
                    'third-party/SampleFloatingExt': { display_name: 'Sample Floating Extension' },
                },
            }));
            return;
        }

        if (pathname === '/api/plugins/st-lagfix-server/host-ram' || pathname === '/api/worldinfo/host-ram') {
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({
                ok: true,
                hostRamGB: 16,
                serverRam: { rssMB: 180, budgetMB: 6144, runtime: 'Node.js', isAndroid: false },
            }));
            return;
        }

        if (pathname === '/api/plugins/st-lagfix-server/server-ram-scan' || pathname === '/api/worldinfo/server-ram-scan') {
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({
                ok: true,
                chats: { count: 2, totalMB: 1.2 },
                worldinfo: { count: 1, totalMB: 0.3 },
                thumbnails: { count: 4, totalMB: 0.5 },
                presets: { count: 2, totalMB: 0.2 },
            }));
            return;
        }

        if (pathname === '/version') {
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ pkgVersion: '1.20.0' }));
            return;
        }

        if (pathname === '/csrf-token') {
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ token: 'hermetic-fixture-csrf' }));
            return;
        }

        res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'not_found', pathname }));
    });

    await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', () => resolve(undefined));
    });

    const addr = server.address();
    if (!addr || typeof addr === 'string') {
        server.close();
        throw new Error('Failed to bind ephemeral fixture server');
    }

    return {
        url: `http://127.0.0.1:${addr.port}/`,
        getSettingsSaves: () => serverSettingsSaves,
        resetSettingsSaves: () => { serverSettingsSaves = 0; },
        close: () => new Promise((resolve) => server.close(() => resolve(undefined))),
    };
}

/**
 * Launches a clean zero-dependency Chromium CDP session via Node 26 native WebSocket.
 * @param {{ findBrowserExecutable: () => string | null, profile: BrowserProfile, timeoutMs?: number }} opts
 * @returns {Promise<LiveDriver>}
 */
async function launchChromiumCdpDriver({ findBrowserExecutable, profile, timeoutMs = 25000 }) {
    if (typeof globalThis.WebSocket !== 'function') {
        throw new Error('globalThis.WebSocket is unavailable');
    }
    const exe = findBrowserExecutable();
    if (!exe) {
        throw new Error('No headless Chromium/Edge executable found');
    }

    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'st-v144-cdp-'));
    const args = [
        '--headless=new',
        '--disable-gpu',
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-background-networking',
        '--disable-backgrounding-occluded-windows',
        '--disable-renderer-backgrounding',
        '--disable-background-timer-throttling',
        '--disable-extensions',
        '--mute-audio',
        `--window-size=${profile.width},${profile.height}`,
        '--remote-debugging-port=0',
        `--user-data-dir=${userDataDir}`,
        'about:blank',
    ];

    const proc = spawn(exe, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });

    const killProc = async () => {
        try { proc.kill('SIGKILL'); } catch {}
        if (process.platform === 'win32' && proc.pid) {
            await new Promise((resolve) => {
                const k = spawn('taskkill', ['/F', '/T', '/PID', String(proc.pid)], { stdio: 'ignore', windowsHide: true });
                k.on('exit', resolve);
                k.on('error', resolve);
            });
        }
        try {
            fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 150 });
        } catch {}
    };

    try {
        const activePortFile = path.join(userDataDir, 'DevToolsActivePort');
        const wsUrl = await new Promise((resolve, reject) => {
            let buf = '';
            let settled = false;
            const cleanup = () => {
                proc.stderr.off('data', onChunk);
                proc.stdout.off('data', onChunk);
                proc.off('exit', onExit);
                clearInterval(poll);
                clearTimeout(timer);
            };
            const finish = (/** @type {string} */ url) => {
                if (settled) return;
                settled = true;
                cleanup();
                resolve(url);
            };
            const timer = setTimeout(() => {
                if (!settled) {
                    settled = true;
                    cleanup();
                    reject(new Error('Timed out waiting for DevTools listening port'));
                }
            }, timeoutMs);
            const poll = setInterval(() => {
                if (settled) return;
                try {
                    if (fs.existsSync(activePortFile)) {
                        const parts = fs.readFileSync(activePortFile, 'utf8').trim().split(/\r?\n/);
                        const dbgPort = Number.parseInt(parts[0], 10);
                        const dbgPath = (parts[1] || '').trim();
                        if (Number.isFinite(dbgPort) && dbgPort > 0 && dbgPath.startsWith('/')) {
                            finish(`ws://127.0.0.1:${dbgPort}${dbgPath}`);
                        }
                    }
                } catch {}
            }, 80);
            const onChunk = (/** @type {Buffer} */ chunk) => {
                if (settled) return;
                buf += chunk.toString('utf8');
                const m = buf.match(/DevTools listening on (ws:\/\/[^\s\r\n]+)/);
                if (m) finish(m[1]);
                else if (buf.length > 16384) buf = buf.slice(-4096);
            };
            const onExit = (/** @type {number | null} */ code) => {
                if (!settled) {
                    settled = true;
                    cleanup();
                    reject(new Error(`Browser exited early (code=${code}): ${buf.slice(0, 300)}`));
                }
            };
            proc.stderr.on('data', onChunk);
            proc.stdout.on('data', onChunk);
            proc.once('exit', onExit);
        });

        const debugOrigin = wsUrl.replace(/^ws:/, 'http:').replace(/\/devtools\/.*$/, '');
        const listRes = await fetch(`${debugOrigin}/json/list`);
        const targets = await listRes.json();
        const pageTarget = (Array.isArray(targets) ? targets : []).find((t) => t.type === 'page' && t.webSocketDebuggerUrl)
            || targets?.[0];
        if (!pageTarget?.webSocketDebuggerUrl) {
            throw new Error('No inspectable CDP page target found');
        }

        const ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
        await new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error('CDP WebSocket connect timeout')), 8000);
            ws.addEventListener('open', () => { clearTimeout(timer); resolve(undefined); }, { once: true });
            ws.addEventListener('error', () => { clearTimeout(timer); reject(new Error('CDP WebSocket error')); }, { once: true });
        });

        let msgId = 0;
        /** @type {Map<number, { resolve: (v: any) => void, reject: (e: Error) => void, timer: ReturnType<typeof setTimeout> }>} */
        const pending = new Map();
        /** @type {string[]} */
        const jsExceptions = [];
        /** @type {string[]} */
        const httpErrors = [];
        /** @type {string[]} */
        const loadFailures = [];
        /** @type {Map<string, string>} */
        const reqUrls = new Map();
        /** @type {Array<() => void>} */
        let loadWaiters = [];

        const rejectAllPending = (/** @type {string} */ reason) => {
            for (const [id, entry] of pending.entries()) {
                pending.delete(id);
                clearTimeout(entry.timer);
                entry.reject(new Error(reason));
            }
            for (const w of loadWaiters.splice(0)) w();
        };

        ws.addEventListener('close', () => rejectAllPending('CDP WebSocket closed unexpectedly'));
        ws.addEventListener('error', () => rejectAllPending('CDP WebSocket transport error'));

        /**
         * @param {string} cdpMethod
         * @param {Record<string, any>} [params]
         * @param {number} [cmdTimeout]
         * @returns {Promise<any>}
         */
        const send = (cdpMethod, params = {}, cmdTimeout = 20000) => new Promise((resolve, reject) => {
            if (ws.readyState !== WebSocket.OPEN) {
                reject(new Error(`CDP WebSocket not open (state=${ws.readyState})`));
                return;
            }
            const id = ++msgId;
            const timer = setTimeout(() => {
                pending.delete(id);
                reject(new Error(`CDP timeout on ${cdpMethod}`));
            }, cmdTimeout);
            pending.set(id, { resolve, reject, timer });
            ws.send(JSON.stringify({ id, method: cdpMethod, params }));
        });

        ws.addEventListener('message', (ev) => {
            let msg;
            try { msg = JSON.parse(String(ev.data)); } catch { return; }
            if (msg.id && pending.has(msg.id)) {
                const entry = pending.get(msg.id);
                pending.delete(msg.id);
                if (entry) {
                    clearTimeout(entry.timer);
                    if (msg.error) entry.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
                    else entry.resolve(msg.result || {});
                }
                return;
            }
            if (msg.method === 'Page.loadEventFired') {
                for (const w of loadWaiters.splice(0)) w();
            } else if (msg.method === 'Page.javascriptDialogOpening') {
                void send('Page.handleJavaScriptDialog', { accept: true }).catch(() => {});
            } else if (msg.method === 'Runtime.exceptionThrown') {
                const d = msg.params?.exceptionDetails;
                const base = d?.exception?.description || d?.exception?.value || d?.text || 'Uncaught JS Exception';
                const loc = d?.url ? ` @ ${d.url}:${(d.lineNumber ?? 0) + 1}` : '';
                jsExceptions.push(`${String(base).split('\n').slice(0, 3).join(' | ')}${loc}`);
            } else if (msg.method === 'Network.requestWillBeSent') {
                const reqId = msg.params?.requestId;
                const url = msg.params?.request?.url;
                if (reqId && url) {
                    if (reqUrls.size > 800) reqUrls.clear();
                    reqUrls.set(reqId, url);
                }
            } else if (msg.method === 'Network.responseReceived') {
                const resp = msg.params?.response;
                if (resp && resp.status >= 400 && /^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?\//i.test(resp.url || '')) {
                    httpErrors.push(`${resp.status} ${resp.url}`);
                }
            } else if (msg.method === 'Network.loadingFailed') {
                const reqId = msg.params?.requestId;
                const url = reqUrls.get(reqId) || '';
                const errText = String(msg.params?.errorText || 'LOAD_FAILED');
                if (/^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?\//i.test(url) && !/net::ERR_ABORTED/i.test(errText)) {
                    loadFailures.push(`${errText} ${url}`);
                }
            }
        });

        await send('Page.enable');
        await send('Runtime.enable');
        await send('Network.enable');

        await send('Emulation.setDeviceMetricsOverride', {
            width: profile.width,
            height: profile.height,
            deviceScaleFactor: profile.deviceScaleFactor,
            mobile: profile.isMobile,
            screenWidth: profile.width,
            screenHeight: profile.height,
        });
        await send('Emulation.setTouchEmulationEnabled', {
            enabled: profile.hasTouch,
            maxTouchPoints: profile.hasTouch ? 5 : 1,
        });
        await send('Emulation.setUserAgentOverride', {
            userAgent: profile.userAgent,
            platform: profile.platform,
        });

        /**
         * @param {string} expr
         * @param {number} [evalTimeout]
         * @returns {Promise<any>}
         */
        const evaluate = async (expr, evalTimeout = 25000) => {
            const wrapped = `(async () => { return (${expr}); })()`;
            const res = await send('Runtime.evaluate', {
                expression: wrapped,
                awaitPromise: true,
                returnByValue: true,
            }, evalTimeout);
            if (res?.exceptionDetails) {
                throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text || 'Eval exception');
            }
            return res?.result?.value;
        };

        /**
         * @param {string} url
         */
        const navigate = async (url) => {
            /** @type {() => void} */
            let loadResolve = NOOP;
            const loadDone = new Promise((r) => { loadResolve = () => r(undefined); });
            loadWaiters.push(loadResolve);
            try {
                const navRes = await send('Page.navigate', { url }, 25000);
                if (navRes?.errorText) {
                    throw new Error(`Navigation failed: ${navRes.errorText}`);
                }
                await Promise.race([loadDone, delay(10000)]);
            } finally {
                loadWaiters = loadWaiters.filter((w) => w !== loadResolve);
            }
        };

        /**
         * @param {number} x
         * @param {number} y
         */
        const clickAt = async (x, y) => {
            const rx = Math.round(x);
            const ry = Math.round(y);
            if (profile.hasTouch) {
                await send('Input.dispatchTouchEvent', {
                    type: 'touchStart',
                    touchPoints: [{ x: rx, y: ry, radiusX: 4, radiusY: 4, force: 1, id: 1 }],
                });
                await delay(20);
                await send('Input.dispatchTouchEvent', {
                    type: 'touchEnd',
                    touchPoints: [],
                });
            } else {
                await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: rx, y: ry, button: 'none', buttons: 0 });
                await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: rx, y: ry, button: 'left', buttons: 1, clickCount: 1 });
                await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: rx, y: ry, button: 'left', buttons: 0, clickCount: 1 });
            }
        };

        /**
         * @param {number} x
         * @param {number} startY
         * @param {number} endY
         * @param {number} [steps]
         */
        const dragVertical = async (x, startY, endY, steps = 8) => {
            const rx = Math.round(x);
            const sy = Math.round(startY);
            const ey = Math.round(endY);
            if (profile.hasTouch) {
                await send('Input.dispatchTouchEvent', {
                    type: 'touchStart',
                    touchPoints: [{ x: rx, y: sy, radiusX: 4, radiusY: 4, force: 1, id: 1 }],
                });
                for (let i = 1; i <= steps; i++) {
                    const cy = Math.round(sy + ((ey - sy) * i) / steps);
                    await delay(18);
                    await send('Input.dispatchTouchEvent', {
                        type: 'touchMove',
                        touchPoints: [{ x: rx, y: cy, radiusX: 4, radiusY: 4, force: 1, id: 1 }],
                    });
                }
                await delay(18);
                await send('Input.dispatchTouchEvent', {
                    type: 'touchEnd',
                    touchPoints: [],
                });
            } else {
                await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: rx, y: sy, button: 'none', buttons: 0 });
                await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: rx, y: sy, button: 'left', buttons: 1, clickCount: 1 });
                for (let i = 1; i <= steps; i++) {
                    const cy = Math.round(sy + ((ey - sy) * i) / steps);
                    await delay(18);
                    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: rx, y: cy, button: 'left', buttons: 1 });
                }
                await delay(18);
                await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: rx, y: ey, button: 'left', buttons: 0, clickCount: 1 });
            }
        };

        const pressEscape = async () => {
            await send('Input.dispatchKeyEvent', {
                type: 'rawKeyDown',
                key: 'Escape',
                code: 'Escape',
                windowsVirtualKeyCode: 27,
                nativeVirtualKeyCode: 27,
            });
            await send('Input.dispatchKeyEvent', {
                type: 'keyUp',
                key: 'Escape',
                code: 'Escape',
                windowsVirtualKeyCode: 27,
                nativeVirtualKeyCode: 27,
            });
        };

        return {
            navigate,
            evaluate,
            clickAt,
            dragVertical,
            pressEscape,
            clearEvents() {
                jsExceptions.length = 0;
                httpErrors.length = 0;
                loadFailures.length = 0;
            },
            getEvents() {
                return {
                    jsExceptions: [...jsExceptions],
                    httpErrors: [...httpErrors],
                    loadFailures: [...loadFailures],
                };
            },
            async close() {
                try { ws.close(); } catch {}
                await killProc();
            },
        };
    } catch (err) {
        await killProc();
        throw err;
    }
}

/**
 * Resolves the module entry file for a candidate playwright / playwright-core package directory.
 * @param {string} pkgDir
 * @returns {string | null}
 */
function resolvePackageEntry(pkgDir) {
    try {
        if (!fs.existsSync(pkgDir)) return null;
        const stat = fs.statSync(pkgDir);
        if (stat.isFile()) return pkgDir;
        const pkgJsonPath = path.join(pkgDir, 'package.json');
        if (fs.existsSync(pkgJsonPath)) {
            const pkg = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8'));
            const mainField = typeof pkg?.main === 'string' ? pkg.main : 'index.js';
            const entry = path.resolve(pkgDir, mainField);
            if (fs.existsSync(entry)) return entry;
        }
        for (const fallback of ['index.mjs', 'index.js']) {
            const entry = path.join(pkgDir, fallback);
            if (fs.existsSync(entry)) return entry;
        }
    } catch {}
    return null;
}

/**
 * Searches standard Playwright browser cache roots for an installed WebKit executable.
 * @returns {{ executablePath: string, browserTag: string } | null}
 */
function findInstalledWebKitBinary() {
    /** @type {string[]} */
    const browserRoots = [];
    if (process.env.PLAYWRIGHT_BROWSERS_PATH) {
        browserRoots.push(path.resolve(process.env.PLAYWRIGHT_BROWSERS_PATH));
    }
    if (process.env.LOCALAPPDATA) {
        browserRoots.push(path.join(process.env.LOCALAPPDATA, 'ms-playwright'));
    }
    const home = os.homedir();
    if (home) {
        browserRoots.push(path.join(home, 'AppData', 'Local', 'ms-playwright'));
        browserRoots.push(path.join(home, '.cache', 'ms-playwright'));
        browserRoots.push(path.join(home, 'Library', 'Caches', 'ms-playwright'));
    }

    /** @type {Array<{ dirName: string, exePath: string, rev: number }>} */
    const found = [];
    const seen = new Set();
    for (const root of browserRoots) {
        const norm = path.resolve(root);
        if (seen.has(norm) || !fs.existsSync(norm)) continue;
        seen.add(norm);
        /** @type {string[]} */
        let entries = [];
        try { entries = fs.readdirSync(norm); } catch { continue; }
        for (const name of entries) {
            const m = name.match(/^webkit-(\d+)$/);
            if (!m) continue;
            const rev = Number.parseInt(m[1], 10);
            const candidates = process.platform === 'win32'
                ? [path.join(norm, name, 'Playwright.exe')]
                : [
                    path.join(norm, name, 'pw_run.sh'),
                    path.join(norm, name, 'minibrowser-gtk', 'MiniBrowser'),
                    path.join(norm, name, 'Playwright.app', 'Contents', 'MacOS', 'Playwright'),
                ];
            for (const c of candidates) {
                if (fs.existsSync(c)) {
                    found.push({ dirName: name, exePath: c, rev });
                    break;
                }
            }
        }
    }
    if (found.length === 0) return null;
    const sorted = found.toSorted((a, b) => b.rev - a.rev);
    return { executablePath: sorted[0].exePath, browserTag: sorted[0].dirName };
}

/**
 * Extracts a privacy-safe WebKit revision tag (e.g. "webkit-2413") from an executable path.
 * @param {string} exePath
 * @returns {string}
 */
function extractWebKitTag(exePath) {
    const m = String(exePath || '').match(/webkit-\d+/i);
    return m ? m[0].toLowerCase() : 'webkit';
}

/**
 * Auto-discovers a local Playwright / playwright-core module with an installed WebKit binary
 * without requiring package.json dependencies or hardcoding personal paths.
 * @returns {Promise<{
 *   webkit: any,
 *   executablePath: string | null,
 *   sourceLabel: string,
 *   browserTag: string,
 *   skipReason: string | null,
 * }>}
 */
async function discoverPlaywrightWebKit() {
    /** @type {Array<{ dir: string, sourceLabel: string }>} */
    const candidates = [];
    const seenDirs = new Set();
    const pushCandidate = (/** @type {string} */ rawDir, /** @type {string} */ sourceLabel) => {
        if (!rawDir) return;
        const resolved = path.resolve(rawDir);
        if (seenDirs.has(resolved)) return;
        seenDirs.add(resolved);
        candidates.push({ dir: resolved, sourceLabel });
    };

    if (process.env.PLAYWRIGHT_MODULE_PATH) {
        pushCandidate(process.env.PLAYWRIGHT_MODULE_PATH, 'env:PLAYWRIGHT_MODULE_PATH');
    }

    for (const pkgName of ['playwright-core', 'playwright']) {
        pushCandidate(path.join(ROOT_DIR, 'node_modules', pkgName), `local:${pkgName}`);
    }

    const nodePathEnv = process.env.NODE_PATH || '';
    for (const dir of nodePathEnv.split(path.delimiter)) {
        if (!dir) continue;
        for (const pkgName of ['playwright-core', 'playwright']) {
            pushCandidate(path.join(dir, pkgName), `node-path:${pkgName}`);
        }
    }

    /** @type {string[]} */
    const globalRoots = [];
    try {
        const npmBin = process.platform === 'win32' ? 'npm.cmd' : 'npm';
        const res = process.platform === 'win32'
            ? spawnSync(process.env.ComSpec || 'cmd.exe', ['/d', '/c', npmBin, 'root', '-g'], { encoding: 'utf8', timeout: 5000, windowsHide: true })
            : spawnSync(npmBin, ['root', '-g'], { encoding: 'utf8', timeout: 5000 });
        const out = String(res.stdout || '').trim();
        if (res.status === 0 && out) globalRoots.push(out);
    } catch {}
    if (process.env.APPDATA) {
        globalRoots.push(path.join(process.env.APPDATA, 'npm', 'node_modules'));
    }
    const home = os.homedir();
    if (home) {
        globalRoots.push(path.join(home, '.npm-global', 'lib', 'node_modules'));
    }
    for (const gRoot of globalRoots) {
        for (const pkgName of ['playwright-core', 'playwright']) {
            pushCandidate(path.join(gRoot, pkgName), `global:${pkgName}`);
        }
    }

    /** @type {string[]} */
    const npxRoots = [];
    if (process.env.LOCALAPPDATA) {
        npxRoots.push(path.join(process.env.LOCALAPPDATA, 'npm-cache', '_npx'));
    }
    if (home) {
        npxRoots.push(path.join(home, 'AppData', 'Local', 'npm-cache', '_npx'));
        npxRoots.push(path.join(home, '.npm', '_npx'));
    }
    const seenNpx = new Set();
    for (const npxRoot of npxRoots) {
        const norm = path.resolve(npxRoot);
        if (seenNpx.has(norm) || !fs.existsSync(norm)) continue;
        seenNpx.add(norm);
        /** @type {string[]} */
        let subdirs = [];
        try { subdirs = fs.readdirSync(norm); } catch { continue; }
        for (const sub of subdirs) {
            const nm = path.join(norm, sub, 'node_modules');
            for (const pkgName of ['playwright-core', 'playwright']) {
                pushCandidate(path.join(nm, pkgName), `npx-cache:${pkgName}`);
            }
        }
    }

    /** @type {{ webkit: any, sourceLabel: string } | null} */
    let fallbackRuntime = null;

    for (const cand of candidates) {
        const entry = resolvePackageEntry(cand.dir);
        if (!entry) continue;
        try {
            const mod = await import(pathToFileURL(entry).href);
            const webkit = mod?.webkit || mod?.default?.webkit;
            if (typeof webkit?.launch !== 'function') continue;
            if (!fallbackRuntime) {
                fallbackRuntime = { webkit, sourceLabel: cand.sourceLabel };
            }
            const exePath = typeof webkit.executablePath === 'function' ? webkit.executablePath() : '';
            if (exePath && fs.existsSync(exePath)) {
                return {
                    webkit,
                    executablePath: null,
                    sourceLabel: cand.sourceLabel,
                    browserTag: extractWebKitTag(exePath),
                    skipReason: null,
                };
            }
        } catch {}
    }

    if (fallbackRuntime) {
        const binary = findInstalledWebKitBinary();
        if (binary) {
            return {
                webkit: fallbackRuntime.webkit,
                executablePath: binary.executablePath,
                sourceLabel: `${fallbackRuntime.sourceLabel}+cache-bin`,
                browserTag: binary.browserTag,
                skipReason: null,
            };
        }
        return {
            webkit: null,
            executablePath: null,
            sourceLabel: fallbackRuntime.sourceLabel,
            browserTag: 'none',
            skipReason: 'Playwright module found, but no installed WebKit browser binary exists in local cache',
        };
    }

    return {
        webkit: null,
        executablePath: null,
        sourceLabel: 'none',
        browserTag: 'none',
        skipReason: 'No local playwright/playwright-core runtime found (0 npm install environment)',
    };
}

/**
 * Launches a Playwright WebKit Mobile driver implementing the unified LiveDriver interface.
 * @param {{ webkit: any, executablePath: string | null, profile: BrowserProfile }} opts
 * @returns {Promise<LiveDriver>}
 */
async function launchPlaywrightWebKitDriver({ webkit, executablePath, profile }) {
    /** @type {Record<string, any>} */
    const launchOpts = { headless: true };
    if (executablePath) launchOpts.executablePath = executablePath;

    const browser = await webkit.launch(launchOpts);
    const context = await browser.newContext({
        viewport: { width: profile.width, height: profile.height },
        deviceScaleFactor: profile.deviceScaleFactor,
        isMobile: profile.isMobile,
        hasTouch: profile.hasTouch,
        userAgent: profile.userAgent,
    });
    const page = await context.newPage();

    /** @type {string[]} */
    const jsExceptions = [];
    /** @type {string[]} */
    const httpErrors = [];
    /** @type {string[]} */
    const loadFailures = [];

    page.on('pageerror', (/** @type {Error} */ err) => {
        jsExceptions.push(String(err?.message || err));
    });
    page.on('response', (/** @type {any} */ resp) => {
        try {
            const url = String(resp.url?.() || '');
            const status = Number(resp.status?.() || 0);
            if (status >= 400 && /^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?\//i.test(url)) {
                httpErrors.push(`${status} ${url}`);
            }
        } catch {}
    });
    page.on('requestfailed', (/** @type {any} */ req) => {
        try {
            const url = String(req.url?.() || '');
            const failure = String(req.failure?.()?.errorText || 'LOAD_FAILED');
            if (/^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?\//i.test(url) && !/abort|cancel/i.test(failure)) {
                loadFailures.push(`${failure} ${url}`);
            }
        } catch {}
    });

    /**
     * @param {string} expr
     * @returns {Promise<any>}
     */
    const evaluate = async (expr) => page.evaluate(`(async () => { return (${expr}); })()`);

    /**
     * @param {string} url
     */
    const navigate = async (url) => {
        await page.goto(url, { waitUntil: 'load', timeout: 25000 });
    };

    /**
     * @param {number} x
     * @param {number} y
     */
    const clickAt = async (x, y) => {
        const rx = Math.round(x);
        const ry = Math.round(y);
        if (profile.hasTouch) {
            await page.touchscreen.tap(rx, ry);
        } else {
            await page.mouse.click(rx, ry);
        }
    };

    /**
     * @param {number} x
     * @param {number} startY
     * @param {number} endY
     * @param {number} [steps]
     */
    const dragVertical = async (x, startY, endY, steps = 8) => {
        const rx = Math.round(x);
        const sy = Math.round(startY);
        const ey = Math.round(endY);
        await page.mouse.move(rx, sy);
        await page.mouse.down();
        for (let i = 1; i <= steps; i++) {
            const cy = Math.round(sy + ((ey - sy) * i) / steps);
            await delay(18);
            await page.mouse.move(rx, cy);
        }
        await delay(18);
        await page.mouse.up();
    };

    const pressEscape = async () => {
        await page.keyboard.press('Escape');
    };

    return {
        navigate,
        evaluate,
        clickAt,
        dragVertical,
        pressEscape,
        clearEvents() {
            jsExceptions.length = 0;
            httpErrors.length = 0;
            loadFailures.length = 0;
        },
        getEvents() {
            return {
                jsExceptions: [...jsExceptions],
                httpErrors: [...httpErrors],
                loadFailures: [...loadFailures],
            };
        },
        async close() {
            try { await context.close(); } catch {}
            try { await browser.close(); } catch {}
        },
    };
}

/**
 * Waits for a page expression to become truthy within timeoutMs.
 * @param {LiveDriver} driver
 * @param {string} predicateExpr
 * @param {number} [timeoutMs]
 */
async function waitForExpr(driver, predicateExpr, timeoutMs = 15000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        try {
            const val = await driver.evaluate(predicateExpr);
            if (val) return val;
        } catch {}
        await delay(80);
    }
    throw new Error(`Timed out waiting for: ${predicateExpr}`);
}

/**
 * Runs the complete 5-gate verification suite on a single browser profile.
 * @param {{
 *   driver: LiveDriver,
 *   profile: BrowserProfile,
 *   fixtureUrl: string,
 *   getServerSettingsSaves: () => number,
 *   resetServerSettingsSaves: () => void,
 * }} opts
 */
async function runPassSuite({ driver, profile, fixtureUrl, getServerSettingsSaves, resetServerSettingsSaves }) {
    /** @type {GateResult[]} */
    const gates = [];
    /** @type {Record<string, any>} */
    const metrics = {};

    const record = (/** @type {string} */ name, /** @type {boolean} */ passed, /** @type {string} */ detail) => {
        gates.push({ name, passed: Boolean(passed), detail });
    };

    resetServerSettingsSaves();
    driver.clearEvents();
    await driver.navigate(fixtureUrl);
    await waitForExpr(driver, 'window.__TEST_FIXTURE_READY__ === true', 15000);
    await delay(120);

    const modulesLoaded = await driver.evaluate('window.__TEST_MODULES_LOADED__');
    record(
        '0.fixture-modules-loaded',
        Boolean(
            modulesLoaded?.createDrawerUi
            && modulesLoaded?.createControlCenterShell
            && modulesLoaded?.createFloatingDockController
            && modulesLoaded?.readCachedDiagScore,
        ),
        JSON.stringify(modulesLoaded),
    );

    // -------------------------------------------------------------------------
    // Gate 1: A1 Mobile Banner & First-Enable Style
    // -------------------------------------------------------------------------
    if (profile.isMobile) {
        const bannerBefore = await driver.evaluate(`(() => {
            const b = document.getElementById('st_sb_mobile_dock_banner');
            if (!b) return null;
            const cs = getComputedStyle(b);
            const r = b.getBoundingClientRect();
            return {
                display: cs.display,
                height: Math.round(r.height * 10) / 10,
                text: (document.getElementById('st_sb_mobile_dock_banner_text')?.textContent || '').trim(),
            };
        })()`);

        const bannerVisible = Boolean(bannerBefore && bannerBefore.display !== 'none' && bannerBefore.height > 0);

        await driver.evaluate(`(() => {
            document.getElementById('st_sb_mobile_dock_enable_btn')?.click();
            return true;
        })()`);
        await delay(80);

        const afterEnable = await driver.evaluate(`(() => {
            const dock = document.getElementById('st_sb_floating_dock');
            const banner = document.getElementById('st_sb_mobile_dock_banner');
            const quickCb = document.getElementById('st_sb_quick_dock');
            return {
                style: dock?.getAttribute('data-style') || null,
                edge: dock?.getAttribute('data-edge') || null,
                bannerDisplay: banner ? getComputedStyle(banner).display : null,
                quickChecked: Boolean(quickCb?.checked),
            };
        })()`);

        const g1Ok = bannerVisible
            && afterEnable?.style === 'handle'
            && afterEnable?.edge === 'right'
            && afterEnable?.bannerDisplay === 'none'
            && afterEnable?.quickChecked === true;
        metrics.gate1 = { bannerBefore, afterEnable };
        record(
            '1.mobile-banner-and-first-enable-handle',
            g1Ok,
            `banner=${bannerBefore?.display}/${bannerBefore?.height}px -> style=${afterEnable?.style}, edge=${afterEnable?.edge}, bannerAfter=${afterEnable?.bannerDisplay}`,
        );
    } else {
        const bannerHidden = await driver.evaluate(`(() => {
            const b = document.getElementById('st_sb_mobile_dock_banner');
            return !b || getComputedStyle(b).display === 'none';
        })()`);

        await driver.evaluate(`(() => {
            const cb = document.getElementById('st_sb_quick_dock');
            if (cb) cb.click();
            return true;
        })()`);
        await delay(80);

        const afterEnable = await driver.evaluate(`(() => {
            const dock = document.getElementById('st_sb_floating_dock');
            const quickCb = document.getElementById('st_sb_quick_dock');
            const tabCb = document.getElementById('st_sb_dock_enabled');
            return {
                style: dock?.getAttribute('data-style') || null,
                edge: dock?.getAttribute('data-edge') || null,
                quickChecked: Boolean(quickCb?.checked),
                tabChecked: Boolean(tabCb?.checked),
            };
        })()`);

        const g1Ok = Boolean(bannerHidden)
            && afterEnable?.style === 'fab'
            && afterEnable?.quickChecked === true
            && afterEnable?.tabChecked === true;
        metrics.gate1 = { bannerHidden, afterEnable };
        record(
            '1.desktop-first-enable-fab',
            g1Ok,
            `bannerHidden=${bannerHidden}, style=${afterEnable?.style}, synced=${afterEnable?.quickChecked}/${afterEnable?.tabChecked}`,
        );
    }

    // -------------------------------------------------------------------------
    // Gate 2: 6 Archetypes, Late MutationObserver, Projected Clicks, Auto-Release, Custom Exclusion
    // -------------------------------------------------------------------------
    await driver.evaluate('window.__SCHEDULE_LATE_WIDGET__(250)');
    await waitForExpr(
        driver,
        `document.getElementById('ext-late-fab')?.getAttribute('data-st-dock') === 'parked'`,
        4000,
    );

    const archetypeCheck = await driver.evaluate(`(() => {
        const tx = document.getElementById('ext-transformed-child');
        const qr = document.getElementById('qr--bar');
        const late = document.getElementById('ext-late-fab');
        const txBase = window.__WIDGET_BASELINES__['ext-transformed-child'];
        const txNow = tx ? window.__CAPTURE_WIDGET_BASELINE__(tx) : null;
        const rectDelta = (txBase && txNow)
            ? Math.max(
                Math.abs(txNow.rect.left - txBase.rect.left),
                Math.abs(txNow.rect.top - txBase.rect.top),
                Math.abs(txNow.rect.width - txBase.rect.width),
                Math.abs(txNow.rect.height - txBase.rect.height),
            )
            : 999;
        return {
            transformedDockAttr: tx?.getAttribute('data-st-dock') ?? null,
            transformedRectDelta: rectDelta,
            transformedCssUnchanged: Boolean(txBase && txNow && txNow.cssText === txBase.cssText),
            qrDockAttr: qr?.getAttribute('data-st-dock') ?? null,
            lateDockAttr: late?.getAttribute('data-st-dock') ?? null,
        };
    })()`);

    const g2DiscoveryOk = archetypeCheck?.transformedDockAttr === null
        && archetypeCheck?.transformedRectDelta <= 0.5
        && archetypeCheck?.transformedCssUnchanged === true
        && archetypeCheck?.qrDockAttr === null
        && archetypeCheck?.lateDockAttr === 'parked';
    record(
        '2a.transformed-skip-and-late-mutation-observer',
        g2DiscoveryOk,
        `txAttr=${archetypeCheck?.transformedDockAttr}, txDelta=${archetypeCheck?.transformedRectDelta}px, qrAttr=${archetypeCheck?.qrDockAttr}, lateAttr=${archetypeCheck?.lateDockAttr}`,
    );

    /**
     * Opens the dock via real trigger click and returns the rendered center of the requested widget.
     * Returns `{ ok: false, error, trace }` if the trigger tap fails to keep the dock open.
     * @param {string} widgetId
     */
    const openDockAndGetCenter = async (widgetId) => {
        const isOpenNow = await driver.evaluate(`document.getElementById('st_sb_floating_dock')?.getAttribute('data-open') === '1'`);
        if (!isOpenNow) {
            const trigInfo = await driver.evaluate(`(() => {
                const t = document.getElementById('st_sb_dock_trigger');
                if (!t) return null;
                const r = t.getBoundingClientRect();
                const cx = r.left + r.width / 2;
                const cy = r.top + r.height / 2;
                const hit = document.elementFromPoint(cx, cy);
                window.__DOCK_TAP_TRACE__ = [];
                if (!window.__DOCK_TAP_TRACE_BOUND__) {
                    window.__DOCK_TAP_TRACE_BOUND__ = true;
                    for (const evName of ['pointerdown', 'pointerup', 'click']) {
                        document.addEventListener(evName, (ev) => {
                            if (window.__DOCK_TAP_TRACE__.length < 16) {
                                const dockEl = document.getElementById('st_sb_floating_dock');
                                window.__DOCK_TAP_TRACE__.push({
                                    ev: evName,
                                    targetId: ev.target?.id || ev.target?.closest?.('[id]')?.id || null,
                                    pointerType: ev.pointerType || null,
                                    dataOpen: dockEl?.getAttribute('data-open') ?? null,
                                });
                            }
                        }, false);
                    }
                }
                return {
                    x: cx,
                    y: cy,
                    insideTrigger: Boolean(hit && (hit === t || t.contains(hit))),
                };
            })()`);
            if (!trigInfo) return { ok: false, error: 'Missing #st_sb_dock_trigger', trace: [] };
            await driver.clickAt(trigInfo.x, trigInfo.y);
            await delay(140);
            const openNow = await driver.evaluate(`document.getElementById('st_sb_floating_dock')?.getAttribute('data-open') === '1'`);
            if (!openNow) {
                const trace = await driver.evaluate('window.__DOCK_TAP_TRACE__ || []');
                return {
                    ok: false,
                    error: `Dock did not stay open on tap (${widgetId}); insideTrigger=${trigInfo.insideTrigger}`,
                    trace,
                };
            }
        }
        const pos = await driver.evaluate(`(() => {
            const el = document.getElementById(${JSON.stringify(widgetId)});
            if (!el) return null;
            const r = el.getBoundingClientRect();
            const cx = r.left + r.width / 2;
            const cy = r.top + r.height / 2;
            const hit = document.elementFromPoint(cx, cy);
            return {
                x: cx,
                y: cy,
                dockAttr: el.getAttribute('data-st-dock'),
                hitMatches: Boolean(hit && (hit === el || el.contains(hit))),
            };
        })()`);
        if (!pos) return { ok: false, error: `Projected widget not found: ${widgetId}`, trace: [] };
        return { ok: true, pos };
    };

    /** @type {Record<string, any>} */
    const projectedClicks = {};
    /** @type {any} */
    let mobileDockCloseGeom = null;

    for (const widgetId of ['ext-round-fab', 'ext-quota-pill', 'ext-edge-mascot']) {
        const res = await openDockAndGetCenter(widgetId);
        if (!res.ok) {
            projectedClicks[widgetId] = { openError: res.error, tapTrace: res.trace };
            continue;
        }
        const pos = res.pos;
        if (profile.isMobile && !mobileDockCloseGeom) {
            mobileDockCloseGeom = await driver.evaluate(`(() => {
                const panel = document.getElementById('st_sb_dock_panel');
                const header = panel?.querySelector('.st-dock-panel-header');
                const btn = panel?.querySelector('.st-dock-close-btn');
                if (!panel || !header || !btn) return null;
                const pr = panel.getBoundingClientRect();
                const hr = header.getBoundingClientRect();
                const br = btn.getBoundingClientRect();
                return {
                    btnHeight: Math.round(br.height * 100) / 100,
                    btnWidth: Math.round(br.width * 100) / 100,
                    btnTop: Math.round(br.top * 100) / 100,
                    btnBottom: Math.round(br.bottom * 100) / 100,
                    panelTop: Math.round(pr.top * 100) / 100,
                    headerBottom: Math.round(hr.bottom * 100) / 100,
                    notClipped: br.top >= pr.top && br.bottom <= hr.bottom + 1,
                };
            })()`);
        }
        await driver.clickAt(pos.x, pos.y);
        await delay(180);
        const count = await driver.evaluate(`window.__WIDGET_CLICKS__[${JSON.stringify(widgetId)}]`);
        const collapsed = await driver.evaluate(`document.getElementById('st_sb_floating_dock')?.getAttribute('data-open') === '0'`);
        projectedClicks[widgetId] = {
            dockAttr: pos.dockAttr,
            hitMatches: pos.hitMatches,
            clicks: count,
            autoCollapsed: collapsed,
        };
    }

    const g2ClicksOk = ['ext-round-fab', 'ext-quota-pill', 'ext-edge-mascot'].every(
        (id) => projectedClicks[id]?.dockAttr === 'projected'
            && projectedClicks[id]?.hitMatches === true
            && projectedClicks[id]?.clicks === 1
            && projectedClicks[id]?.autoCollapsed === true,
    );
    metrics.projectedClicks = projectedClicks;
    record(
        '2b.projected-widget-real-clicks',
        g2ClicksOk,
        JSON.stringify(projectedClicks),
    );

    // Click #ext-inline-menu -> Auto-Release (> 120px popup survives rescan)
    const inlineOpen = await openDockAndGetCenter('ext-inline-menu');
    if (inlineOpen.ok) {
        await driver.clickAt(inlineOpen.pos.x, inlineOpen.pos.y);
        await delay(280);

        const autoReleaseAfterClick = await driver.evaluate(`(() => {
            const el = document.getElementById('ext-inline-menu');
            const popup = document.getElementById('ext-inline-menu-popup');
            const pr = popup?.getBoundingClientRect();
            return {
                clicks: window.__WIDGET_CLICKS__['ext-inline-menu'],
                dockAttr: el?.getAttribute('data-st-dock') ?? null,
                popupWidth: pr ? Math.round(pr.width) : 0,
                popupHeight: pr ? Math.round(pr.height) : 0,
                popupVis: popup ? getComputedStyle(popup).visibility : null,
            };
        })()`);

        const autoReleaseAfterRescan = await driver.evaluate(`(() => {
            window.__TEST_DRAWER_UI__?.getFloatingDock?.()?.rescan?.();
            const el = document.getElementById('ext-inline-menu');
            const popup = document.getElementById('ext-inline-menu-popup');
            const pr = popup?.getBoundingClientRect();
            return {
                dockAttr: el?.getAttribute('data-st-dock') ?? null,
                popupWidth: pr ? Math.round(pr.width) : 0,
                popupHeight: pr ? Math.round(pr.height) : 0,
                popupVis: popup ? getComputedStyle(popup).visibility : null,
            };
        })()`);

        const g2AutoReleaseOk = autoReleaseAfterClick?.clicks === 1
            && autoReleaseAfterClick?.dockAttr === 'released'
            && autoReleaseAfterClick?.popupWidth > 120
            && autoReleaseAfterClick?.popupHeight > 120
            && autoReleaseAfterClick?.popupVis !== 'hidden'
            && autoReleaseAfterRescan?.dockAttr === 'released'
            && autoReleaseAfterRescan?.popupWidth > 120
            && autoReleaseAfterRescan?.popupHeight > 120
            && autoReleaseAfterRescan?.popupVis !== 'hidden';
        metrics.autoRelease = { afterClick: autoReleaseAfterClick, afterRescan: autoReleaseAfterRescan };
        record(
            '2c.inline-menu-auto-release-survives-rescan',
            g2AutoReleaseOk,
            `clicks=${autoReleaseAfterClick?.clicks}, attr=${autoReleaseAfterClick?.dockAttr}->${autoReleaseAfterRescan?.dockAttr}, popup=${autoReleaseAfterRescan?.popupWidth}x${autoReleaseAfterRescan?.popupHeight} (${autoReleaseAfterRescan?.popupVis})`,
        );
    } else {
        metrics.autoRelease = { openError: inlineOpen.error, tapTrace: inlineOpen.trace };
        record(
            '2c.inline-menu-auto-release-survives-rescan',
            false,
            `${inlineOpen.error}; trace=${JSON.stringify(inlineOpen.trace)}`,
        );
    }

    // Collapse inline popup now that auto-release survival across rescan has been proven
    await driver.evaluate(`(() => {
        const popup = document.getElementById('ext-inline-menu-popup');
        if (popup) popup.style.display = 'none';
        window.__TEST_DRAWER_UI__?.getFloatingDock?.()?.rescan?.();
        return true;
    })()`);
    await delay(60);

    // Tab 2 Custom Exclusion (#ext-quota-pill add + remove)
    await driver.evaluate(`(() => {
        document.getElementById('st_sb_open_center_btn')?.click();
        document.getElementById('st_sb_cc_tab_dock')?.click();
        const inp = document.getElementById('st_sb_dock_custom_exclude_input');
        if (inp) {
            inp.value = '#ext-quota-pill';
            inp.dispatchEvent(new Event('input', { bubbles: true }));
        }
        document.getElementById('st_sb_dock_custom_exclude_add')?.click();
        return true;
    })()`);
    await delay(80);

    const afterExcludeAdd = await driver.evaluate(`(() => {
        const pill = document.getElementById('ext-quota-pill');
        const fab = document.getElementById('ext-round-fab');
        const mascot = document.getElementById('ext-edge-mascot');
        const late = document.getElementById('ext-late-fab');
        const rmBtn = document.querySelector('#st_sb_dock_excluded_tags button[data-remove-rule="#ext-quota-pill"]');
        const base = window.__WIDGET_BASELINES__['ext-quota-pill'];
        const cur = pill ? window.__CAPTURE_WIDGET_BASELINE__(pill) : null;
        const delta = (base && cur)
            ? Math.max(
                Math.abs(cur.rect.left - base.rect.left),
                Math.abs(cur.rect.top - base.rect.top),
                Math.abs(cur.rect.width - base.rect.width),
                Math.abs(cur.rect.height - base.rect.height),
            )
            : 999;
        return {
            pillDockAttr: pill?.getAttribute('data-st-dock') ?? null,
            pillVis: pill ? getComputedStyle(pill).visibility : null,
            pillRectDelta: delta,
            otherStillDocked: fab?.getAttribute('data-st-dock') === 'parked'
                && mascot?.getAttribute('data-st-dock') === 'parked'
                && late?.getAttribute('data-st-dock') === 'parked',
            hasRemoveBtn: Boolean(rmBtn),
        };
    })()`);

    await driver.evaluate(`(() => {
        document.querySelector('#st_sb_dock_excluded_tags button[data-remove-rule="#ext-quota-pill"]')?.click();
        document.getElementById('st_sb_cc_close')?.click();
        return true;
    })()`);
    await delay(80);

    const afterExcludeRemove = await driver.evaluate(`(() => {
        const pill = document.getElementById('ext-quota-pill');
        const rmBtn = document.querySelector('#st_sb_dock_excluded_tags button[data-remove-rule="#ext-quota-pill"]');
        return {
            pillDockAttr: pill?.getAttribute('data-st-dock') ?? null,
            removeBtnGone: !rmBtn,
        };
    })()`);

    const g2ExcludeOk = afterExcludeAdd?.pillDockAttr === null
        && afterExcludeAdd?.pillVis !== 'hidden'
        && afterExcludeAdd?.pillRectDelta <= 0.5
        && afterExcludeAdd?.otherStillDocked === true
        && afterExcludeAdd?.hasRemoveBtn === true
        && afterExcludeRemove?.pillDockAttr === 'parked'
        && afterExcludeRemove?.removeBtnGone === true;
    metrics.customExclude = { afterExcludeAdd, afterExcludeRemove };
    record(
        '2d.tab2-custom-exclusion-add-and-remove',
        g2ExcludeOk,
        `addAttr=${afterExcludeAdd?.pillDockAttr}, othersDocked=${afterExcludeAdd?.otherStillDocked}, removeAttr=${afterExcludeRemove?.pillDockAttr}`,
    );

    // -------------------------------------------------------------------------
    // Gate 3: Zero LoAF & Zero <html> Style Writes on Vertical Handle Drag + Open/Close
    // -------------------------------------------------------------------------
    const htmlStyleBeforeDrag = await driver.evaluate(`document.documentElement.getAttribute('style')`);
    await driver.evaluate(`(() => {
        window.__DRAG_LOAF_ENTRIES__ = [];
        window.__DRAG_LOAF_SUPPORTED__ = false;
        if (typeof PerformanceObserver === 'function'
            && Array.isArray(PerformanceObserver.supportedEntryTypes)
            && PerformanceObserver.supportedEntryTypes.includes('long-animation-frame')) {
            window.__DRAG_LOAF_SUPPORTED__ = true;
            const obs = new PerformanceObserver((list) => {
                for (const e of list.getEntries()) {
                    if ((Number(e.duration) || 0) >= 50) {
                        window.__DRAG_LOAF_ENTRIES__.push({
                            duration: Math.round(Number(e.duration) * 10) / 10,
                            blocking: Math.round((Number(e.blockingDuration) || 0) * 10) / 10,
                        });
                    }
                }
            });
            obs.observe({ type: 'long-animation-frame', buffered: false });
            window.__DRAG_LOAF_OBS__ = obs;
        }
        return new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))));
    })()`);

    const triggerBeforeDrag = await driver.evaluate(`(() => {
        const t = document.getElementById('st_sb_dock_trigger');
        if (!t) return null;
        const r = t.getBoundingClientRect();
        return {
            x: r.left + r.width / 2,
            y: r.top + r.height / 2,
            top: Math.round(r.top * 10) / 10,
            pct: window.__TEST_DRAWER_UI__?.getFloatingDock?.()?.getConfig?.()?.edgeYPercent ?? null,
        };
    })()`);

    if (!triggerBeforeDrag) throw new Error('Missing #st_sb_dock_trigger for drag test');

    const targetEndY = Math.max(120, Math.round(triggerBeforeDrag.y - 170));
    await driver.dragVertical(triggerBeforeDrag.x, triggerBeforeDrag.y, targetEndY, 8);
    await delay(100);

    const triggerAfterDragUp = await driver.evaluate(`(() => {
        const t = document.getElementById('st_sb_dock_trigger');
        if (!t) return null;
        const r = t.getBoundingClientRect();
        return {
            x: r.left + r.width / 2,
            y: r.top + r.height / 2,
            top: Math.round(r.top * 10) / 10,
            pct: window.__TEST_DRAWER_UI__?.getFloatingDock?.()?.getConfig?.()?.edgeYPercent ?? null,
        };
    })()`);

    // Drag past bottom boundary to verify [12%, 82%] clamp
    await driver.dragVertical(triggerAfterDragUp.x, triggerAfterDragUp.y, profile.height + 120, 8);
    await delay(100);

    const triggerAfterClamp = await driver.evaluate(`(() => {
        const t = document.getElementById('st_sb_dock_trigger');
        if (!t) return null;
        const r = t.getBoundingClientRect();
        return {
            x: r.left + r.width / 2,
            y: r.top + r.height / 2,
            top: Math.round(r.top * 10) / 10,
            pct: window.__TEST_DRAWER_UI__?.getFloatingDock?.()?.getConfig?.()?.edgeYPercent ?? null,
        };
    })()`);

    // Open and close dock during the same LoAF measurement window
    await delay(260); // clear suppressClickUntil (250ms) after pointer drag
    await driver.clickAt(triggerAfterClamp.x, triggerAfterClamp.y);
    await delay(140);
    const dragOpenOk = await driver.evaluate(`document.getElementById('st_sb_floating_dock')?.getAttribute('data-open') === '1'`);
    if (dragOpenOk) {
        if (profile.isMobile && !mobileDockCloseGeom) {
            mobileDockCloseGeom = await driver.evaluate(`(() => {
                const panel = document.getElementById('st_sb_dock_panel');
                const header = panel?.querySelector('.st-dock-panel-header');
                const btn = panel?.querySelector('.st-dock-close-btn');
                if (!panel || !header || !btn) return null;
                const pr = panel.getBoundingClientRect();
                const hr = header.getBoundingClientRect();
                const br = btn.getBoundingClientRect();
                return {
                    btnHeight: Math.round(br.height * 100) / 100,
                    btnWidth: Math.round(br.width * 100) / 100,
                    btnTop: Math.round(br.top * 100) / 100,
                    btnBottom: Math.round(br.bottom * 100) / 100,
                    panelTop: Math.round(pr.top * 100) / 100,
                    headerBottom: Math.round(hr.bottom * 100) / 100,
                    notClipped: br.top >= pr.top && br.bottom <= hr.bottom + 1,
                };
            })()`);
        }
        await driver.evaluate(`document.getElementById('st_sb_dock_close')?.click()`);
        await delay(80);
    }
    const dragCloseOk = await driver.evaluate(`document.getElementById('st_sb_floating_dock')?.getAttribute('data-open') === '0'`);

    const dragSummary = await driver.evaluate(`(() => {
        return new Promise((resolve) => {
            requestAnimationFrame(() => requestAnimationFrame(() => {
                try {
                    const recs = window.__DRAG_LOAF_OBS__?.takeRecords?.() || [];
                    for (const e of recs) {
                        if ((Number(e.duration) || 0) >= 50) {
                            window.__DRAG_LOAF_ENTRIES__.push({
                                duration: Math.round(Number(e.duration) * 10) / 10,
                                blocking: Math.round((Number(e.blockingDuration) || 0) * 10) / 10,
                            });
                        }
                    }
                    window.__DRAG_LOAF_OBS__?.disconnect?.();
                } catch {}
                resolve({
                    htmlStyleAfter: document.documentElement.getAttribute('style'),
                    loafSupported: Boolean(window.__DRAG_LOAF_SUPPORTED__),
                    loafEntries: window.__DRAG_LOAF_ENTRIES__ || [],
                });
            }));
        });
    })()`);

    const handleMoved = triggerAfterDragUp
        && triggerAfterDragUp.pct !== triggerBeforeDrag.pct
        && triggerAfterDragUp.pct >= 12
        && triggerAfterDragUp.pct <= 82
        && triggerAfterDragUp.top < triggerBeforeDrag.top - 20;
    const handleClamped = triggerAfterClamp
        && triggerAfterClamp.pct >= 12
        && triggerAfterClamp.pct <= 82;
    const htmlStyleClean = (htmlStyleBeforeDrag || '') === (dragSummary?.htmlStyleAfter || '')
        && !(dragSummary?.htmlStyleAfter || '').trim();
    const loafCount = Array.isArray(dragSummary?.loafEntries) ? dragSummary.loafEntries.length : 0;
    const loafOk = profile.expectLoafApi
        ? (dragSummary?.loafSupported === true && loafCount === 0)
        : (loafCount === 0);

    metrics.gate3 = {
        triggerBeforeDrag,
        triggerAfterDragUp,
        triggerAfterClamp,
        dragOpenOk,
        dragCloseOk,
        htmlStyleBefore: htmlStyleBeforeDrag,
        htmlStyleAfter: dragSummary?.htmlStyleAfter,
        loafSupported: dragSummary?.loafSupported,
        loafCount,
        loafEntries: dragSummary?.loafEntries,
    };
    record(
        '3.vertical-drag-clamp-zero-loaf-zero-html-style',
        Boolean(handleMoved && handleClamped && dragOpenOk && dragCloseOk && htmlStyleClean && loafOk),
        `pct=${triggerBeforeDrag.pct}%->${triggerAfterDragUp?.pct}%->${triggerAfterClamp?.pct}%, openClose=${dragOpenOk}/${dragCloseOk}, htmlStyle=${JSON.stringify(dragSummary?.htmlStyleAfter)}, loafSupported=${dragSummary?.loafSupported}, loaf>=50ms=${loafCount}`,
    );

    // -------------------------------------------------------------------------
    // Gate 2e: Disable Dock -> 100% Lossless Restore across all widgets
    // -------------------------------------------------------------------------
    await driver.evaluate(`(() => {
        const cb = document.getElementById('st_sb_quick_dock');
        if (cb && cb.checked) cb.click();
        return true;
    })()`);
    await delay(100);

    const restoreCheck = await driver.evaluate(`(() => {
        const ids = ['ext-round-fab', 'ext-quota-pill', 'ext-edge-mascot', 'ext-inline-menu', 'ext-transformed-child', 'ext-late-fab'];
        const perWidget = {};
        let allClean = true;
        for (const id of ids) {
            const el = document.getElementById(id);
            const base = window.__WIDGET_BASELINES__[id];
            if (!el || !base) {
                perWidget[id] = { ok: false, reason: 'missing' };
                allClean = false;
                continue;
            }
            const cur = window.__CAPTURE_WIDGET_BASELINE__(el);
            const rectDelta = Math.max(
                Math.abs(cur.rect.left - base.rect.left),
                Math.abs(cur.rect.top - base.rect.top),
                Math.abs(cur.rect.width - base.rect.width),
                Math.abs(cur.rect.height - base.rect.height),
            );
            const baseKeys = Object.keys(base.props).sort();
            const curKeys = Object.keys(cur.props).sort();
            const propsMatch = baseKeys.length === curKeys.length
                && baseKeys.every((k, i) => k === curKeys[i]
                    && base.props[k].value === cur.props[k].value
                    && base.props[k].priority === cur.props[k].priority);
            const cssTextExact = cur.cssText === base.cssText;
            const dockAttrNull = el.getAttribute('data-st-dock') === null;
            const ok = rectDelta <= 0.5 && propsMatch && cssTextExact && dockAttrNull;
            if (!ok) allClean = false;
            perWidget[id] = { ok, rectDelta, propsMatch, cssTextExact, dockAttrNull, baseCss: base.cssText, curCss: cur.cssText };
        }
        return {
            allClean,
            dockUnmounted: document.getElementById('st_sb_floating_dock') === null,
            perWidget,
        };
    })()`);

    metrics.losslessRestore = restoreCheck;
    record(
        '2e.disable-dock-lossless-restore',
        Boolean(restoreCheck?.allClean && restoreCheck?.dockUnmounted),
        `allClean=${restoreCheck?.allClean}, dockUnmounted=${restoreCheck?.dockUnmounted}`,
    );

    // -------------------------------------------------------------------------
    // Gate 4: Control Center Geometry, Open Latency, 6-Tab Zero Overflow, Touch Targets, Escape Focus & Browser Doctor
    // -------------------------------------------------------------------------
    const ctaRectBeforeOpen = await driver.evaluate(`(() => {
        const cta = document.getElementById('st_sb_open_center_btn');
        if (!cta) return null;
        const r = cta.getBoundingClientRect();
        return { width: Math.round(r.width * 100) / 100, height: Math.round(r.height * 100) / 100 };
    })()`);

    const openResult = await driver.evaluate(`(() => {
        const btn = document.getElementById('st_sb_open_center_btn');
        if (!btn) return null;
        btn.focus();
        const t0 = performance.now();
        btn.click();
        const modal = document.querySelector('#st_sb_center_backdrop .st-cc-modal');
        const mr = modal ? modal.getBoundingClientRect() : null;
        const elapsed = Math.round((performance.now() - t0) * 100) / 100;
        const backdrop = document.getElementById('st_sb_center_backdrop');
        return {
            openMs: elapsed,
            isOpen: Boolean(backdrop && !backdrop.hidden && backdrop.getAttribute('data-open') === '1'),
            modalWidth: mr ? Math.round(mr.width * 100) / 100 : 0,
            modalHeight: mr ? Math.round(mr.height * 100) / 100 : 0,
        };
    })()`);

    const openOk = Boolean(openResult?.isOpen && typeof openResult.openMs === 'number' && openResult.openMs < profile.maxOpenMs);
    record(
        '4a.control-center-open-latency',
        openOk,
        `openMs=${openResult?.openMs}ms (limit < ${profile.maxOpenMs}ms), modal=${openResult?.modalWidth}x${openResult?.modalHeight}`,
    );

    /** @type {Record<string, any>} */
    const tabOverflows = {};
    for (const tabId of CONTROL_CENTER_TABS) {
        await driver.evaluate(`(() => {
            document.getElementById('st_sb_cc_tab_' + ${JSON.stringify(tabId)})?.click();
            return new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))));
        })()`);
        const ov = await driver.evaluate(`(() => {
            const docEl = document.documentElement;
            const modal = document.querySelector('#st_sb_center_backdrop .st-cc-modal');
            const panels = document.querySelector('#st_sb_center_backdrop .st-cc-panels');
            const panel = document.getElementById('st_sb_cc_panel_' + ${JSON.stringify(tabId)});
            const m = (el) => el ? { sw: el.scrollWidth, cw: el.clientWidth, overflow: el.scrollWidth > el.clientWidth + 1 } : null;
            return {
                doc: m(docEl),
                modal: m(modal),
                panels: m(panels),
                panel: m(panel),
            };
        })()`);
        tabOverflows[tabId] = ov;
    }

    const overflowFailures = CONTROL_CENTER_TABS.filter((id) => {
        const o = tabOverflows[id];
        return !o || o.doc?.overflow || o.modal?.overflow || o.panels?.overflow || o.panel?.overflow;
    });
    metrics.tabOverflows = tabOverflows;
    record(
        '4b.six-tabs-zero-horizontal-overflow',
        overflowFailures.length === 0,
        overflowFailures.length === 0
            ? `0/${CONTROL_CENTER_TABS.length} tabs overflow`
            : `overflow tabs: ${overflowFailures.map((id) => `${id}=${JSON.stringify(tabOverflows[id])}`).join('; ')}`,
    );

    if (profile.isMobile) {
        const touchMetrics = await driver.evaluate(`(() => {
            const tabs = Array.from(document.querySelectorAll('#st_sb_center_backdrop .st-cc-tab')).map((el) => ({
                id: el.id,
                h: Math.round(el.getBoundingClientRect().height * 100) / 100,
            }));
            const closeBtn = document.querySelector('#st_sb_center_backdrop .st-cc-close-btn');
            const cr = closeBtn ? closeBtn.getBoundingClientRect() : null;
            return {
                tabs,
                minTabHeight: tabs.length ? Math.min(...tabs.map((t) => t.h)) : 0,
                closeHeight: cr ? Math.round(cr.height * 100) / 100 : 0,
                closeWidth: cr ? Math.round(cr.width * 100) / 100 : 0,
            };
        })()`);

        const touchOk = Boolean(
            touchMetrics
            && touchMetrics.minTabHeight >= 43.5
            && touchMetrics.closeHeight >= 43.5
            && (ctaRectBeforeOpen?.height ?? 0) >= 43.5
            && mobileDockCloseGeom
            && mobileDockCloseGeom.btnHeight >= 43.5
            && mobileDockCloseGeom.notClipped === true,
        );
        metrics.mobileTouchTargets = {
            ctaHeight: ctaRectBeforeOpen?.height ?? 0,
            minTabHeight: touchMetrics?.minTabHeight ?? 0,
            ccCloseHeight: touchMetrics?.closeHeight ?? 0,
            dockClose: mobileDockCloseGeom,
        };
        record(
            '4c.mobile-touch-targets-44px-and-no-clip',
            touchOk,
            `cta=${ctaRectBeforeOpen?.height}px, minTab=${touchMetrics?.minTabHeight}px, ccClose=${touchMetrics?.closeHeight}px, dockClose=${mobileDockCloseGeom?.btnHeight}px (notClipped=${mobileDockCloseGeom?.notClipped})`,
        );
    }

    // Escape closes Control Center and restores focus to #st_sb_open_center_btn
    await driver.pressEscape();
    await delay(80);
    const escState = await driver.evaluate(`(() => {
        const backdrop = document.getElementById('st_sb_center_backdrop');
        return {
            closed: Boolean(backdrop && backdrop.hidden && backdrop.getAttribute('data-open') === '0'),
            activeId: document.activeElement?.id || null,
        };
    })()`);
    metrics.escapeClose = escState;
    record(
        '4d.escape-closes-and-restores-focus',
        Boolean(escState?.closed && escState?.activeId === 'st_sb_open_center_btn'),
        `closed=${escState?.closed}, activeElement=#${escState?.activeId}`,
    );

    // 1-Click Full Browser Diagnosis: 0 LOAF_SCRIPT_CULPRIT blaming ST-SpeedBoost/drawer-ui.js + valid cached score
    await driver.evaluate(`(() => {
        try { localStorage.removeItem('st_sb_last_diag_score_v1'); } catch {}
        window.__LAST_DIAG_COPIED_TEXT__ = '';
        document.getElementById('st_sb_open_center_btn')?.click();
        document.getElementById('st_sb_cc_tab_overview')?.click();
        document.getElementById('st_sb_full_diag_btn')?.click();
        return true;
    })()`);

    await waitForExpr(
        driver,
        `(() => {
            const btn = document.getElementById('st_sb_full_diag_btn');
            const box = document.getElementById('st_sb_full_diag_box');
            const st = document.getElementById('st_sb_full_diag_status');
            return Boolean(btn && !btn.disabled && box && box.style.display === 'block' && /Hoàn tất/i.test(st?.textContent || ''));
        })()`,
        20000,
    );

    await driver.evaluate(`(() => {
        document.getElementById('st_sb_full_diag_copy')?.click();
        return true;
    })()`);
    await delay(80);

    const diagRaw = await driver.evaluate(`(() => {
        const rawCache = localStorage.getItem('st_sb_last_diag_score_v1');
        let cached = null;
        try { cached = rawCache ? JSON.parse(rawCache) : null; } catch {}
        return {
            cached,
            statusText: (document.getElementById('st_sb_full_diag_status')?.textContent || '').trim(),
            boxText: document.getElementById('st_sb_full_diag_box')?.textContent || '',
            plainText: String(window.__LAST_DIAG_COPIED_TEXT__ || ''),
        };
    })()`);

    const plainText = String(diagRaw?.plainText || '');
    const boxText = String(diagRaw?.boxText || '');
    const loafCulpritLines = plainText
        .split(/\r?\n/)
        .filter((line) => line.includes('[LOAF_SCRIPT_CULPRIT]'));
    const blamesDrawerUi = loafCulpritLines.some((line) => /ST-SpeedBoost\/drawer-ui\.js|drawer-ui\.js/i.test(line))
        || /Script gây đứng khung hình[^\n]*(?:ST-SpeedBoost|drawer-ui\.js)/i.test(boxText);
    const diagResult = {
        cached: diagRaw?.cached || null,
        statusText: diagRaw?.statusText || '',
        loafCulpritLines,
        blamesDrawerUi,
        plainTextLen: plainText.length,
    };

    const cachedValid = Boolean(
        diagResult?.cached
        && typeof diagResult.cached.score === 'number'
        && Number.isFinite(diagResult.cached.score)
        && diagResult.cached.score >= 0
        && diagResult.cached.score <= 100
        && ['ok', 'warn', 'crit'].includes(String(diagResult.cached.grade))
        && typeof diagResult.cached.ts === 'number'
        && diagResult.cached.ts > 0,
    );
    const diagOk = cachedValid && diagResult?.blamesDrawerUi === false;
    metrics.browserDoctor = diagResult;
    record(
        '4e.browser-doctor-zero-self-loaf-and-cache',
        diagOk,
        `score=${diagResult?.cached?.score}/100 (${diagResult?.cached?.grade}), blamesDrawerUi=${diagResult?.blamesDrawerUi}, loafCulprits=${diagResult?.loafCulpritLines?.length ?? 0}`,
    );

    // -------------------------------------------------------------------------
    // Gate 5: Save Safety & Zero Runtime Errors
    // -------------------------------------------------------------------------
    const clientSettingsSaves = await driver.evaluate('Number(window.__TEST_SETTINGS_SAVES__) || 0');
    const serverSettingsSaves = getServerSettingsSaves();
    const events = driver.getEvents();

    metrics.saveSafety = {
        clientSettingsSaves,
        serverSettingsSaves,
        jsExceptions: events.jsExceptions,
        httpErrors: events.httpErrors,
        loadFailures: events.loadFailures,
    };

    record(
        '5.save-safety-zero-settings-saves-and-errors',
        clientSettingsSaves === 0
            && serverSettingsSaves === 0
            && events.jsExceptions.length === 0
            && events.httpErrors.length === 0
            && events.loadFailures.length === 0,
        `clientSaves=${clientSettingsSaves}, serverSaves=${serverSettingsSaves}, jsErr=${events.jsExceptions.length}, httpErr=${events.httpErrors.length}, loadFail=${events.loadFailures.length}`,
    );

    const passedCount = gates.filter((g) => g.passed).length;
    return {
        profileId: profile.id,
        label: profile.label,
        engine: profile.engine,
        viewport: `${profile.width}x${profile.height}@${profile.deviceScaleFactor}x`,
        status: passedCount === gates.length ? 'PASS' : 'FAIL',
        passedCount,
        totalCount: gates.length,
        gates,
        metrics,
    };
}

async function main() {
    const args = parseArgs(process.argv);
    const extVersion = readExtensionVersion();
    const findBrowserExecutable = await loadBrowserFinder();
    const server = await startFixtureServer(extVersion);

    /** @type {any[]} */
    const passReports = [];
    const startedAt = Date.now();

    try {
        // Pass A & Pass B — Chromium CDP
        for (const profile of CHROMIUM_PROFILES) {
            const driver = await launchChromiumCdpDriver({ findBrowserExecutable, profile });
            try {
                const res = await runPassSuite({
                    driver,
                    profile,
                    fixtureUrl: server.url,
                    getServerSettingsSaves: server.getSettingsSaves,
                    resetServerSettingsSaves: server.resetSettingsSaves,
                });
                passReports.push(res);
            } catch (err) {
                passReports.push({
                    profileId: profile.id,
                    label: profile.label,
                    engine: profile.engine,
                    viewport: `${profile.width}x${profile.height}@${profile.deviceScaleFactor}x`,
                    status: 'FAIL',
                    passedCount: 0,
                    totalCount: 1,
                    gates: [{ name: 'pass-runtime-error', passed: false, detail: String(err?.message || err) }],
                    metrics: { events: driver.getEvents() },
                });
            } finally {
                await driver.close();
            }
        }

        // Pass C — Playwright WebKit Mobile (428x926 @3x)
        if (args.skipWebKit) {
            passReports.push({
                profileId: WEBKIT_MOBILE_PROFILE.id,
                label: WEBKIT_MOBILE_PROFILE.label,
                engine: WEBKIT_MOBILE_PROFILE.engine,
                viewport: `${WEBKIT_MOBILE_PROFILE.width}x${WEBKIT_MOBILE_PROFILE.height}@${WEBKIT_MOBILE_PROFILE.deviceScaleFactor}x`,
                status: 'SKIPPED',
                skipReason: 'Disabled via --no-webkit flag',
                passedCount: 0,
                totalCount: 0,
                gates: [],
                metrics: {},
            });
        } else {
            const wk = await discoverPlaywrightWebKit();
            if (!wk.webkit) {
                const skipped = {
                    profileId: WEBKIT_MOBILE_PROFILE.id,
                    label: WEBKIT_MOBILE_PROFILE.label,
                    engine: WEBKIT_MOBILE_PROFILE.engine,
                    viewport: `${WEBKIT_MOBILE_PROFILE.width}x${WEBKIT_MOBILE_PROFILE.height}@${WEBKIT_MOBILE_PROFILE.deviceScaleFactor}x`,
                    status: args.requireWebKit ? 'FAIL' : 'SKIPPED',
                    skipReason: wk.skipReason || 'Playwright WebKit unavailable',
                    passedCount: 0,
                    totalCount: 0,
                    gates: [],
                    metrics: {},
                };
                passReports.push(skipped);
            } else {
                const driver = await launchPlaywrightWebKitDriver({
                    webkit: wk.webkit,
                    executablePath: wk.executablePath,
                    profile: WEBKIT_MOBILE_PROFILE,
                });
                try {
                    const res = await runPassSuite({
                        driver,
                        profile: WEBKIT_MOBILE_PROFILE,
                        fixtureUrl: server.url,
                        getServerSettingsSaves: server.getSettingsSaves,
                        resetServerSettingsSaves: server.resetSettingsSaves,
                    });
                    passReports.push({
                        ...res,
                        webkitRuntime: `${wk.sourceLabel}/${wk.browserTag}`,
                    });
                } catch (err) {
                    passReports.push({
                        profileId: WEBKIT_MOBILE_PROFILE.id,
                        label: WEBKIT_MOBILE_PROFILE.label,
                        engine: WEBKIT_MOBILE_PROFILE.engine,
                        viewport: `${WEBKIT_MOBILE_PROFILE.width}x${WEBKIT_MOBILE_PROFILE.height}@${WEBKIT_MOBILE_PROFILE.deviceScaleFactor}x`,
                        webkitRuntime: `${wk.sourceLabel}/${wk.browserTag}`,
                        status: 'FAIL',
                        passedCount: 0,
                        totalCount: 1,
                        gates: [{ name: 'pass-runtime-error', passed: false, detail: String(err?.message || err) }],
                        metrics: { events: driver.getEvents() },
                    });
                } finally {
                    await driver.close();
                }
            }
        }
    } finally {
        await server.close();
    }

    const totalMs = round(Date.now() - startedAt, 0);
    const anyFailed = passReports.some((p) => p.status === 'FAIL');

    console.log(`\n=== ST-LagFix v14.4 Control Center & Floating Dock Live Verification (${totalMs}ms) ===`);
    for (const p of passReports) {
        const extra = p.webkitRuntime ? ` [${p.webkitRuntime}]` : '';
        if (p.status === 'SKIPPED') {
            console.log(`\n[${p.status}] ${p.label} — ${p.skipReason}`);
            continue;
        }
        console.log(`\n[${p.status}] ${p.label}${extra} (${p.passedCount}/${p.totalCount} gates)`);
        for (const g of p.gates) {
            console.log(`  ${g.passed ? 'PASS' : 'FAIL'} ${g.name}: ${g.detail}`);
        }
    }

    const report = {
        suite: 'v14.4-control-center-dock',
        version: extVersion,
        durationMs: totalMs,
        passed: !anyFailed,
        passes: passReports,
    };

    if (args.jsonPath) {
        fs.writeFileSync(args.jsonPath, JSON.stringify(report, null, 2), 'utf8');
        console.log(`\nReport written to ${path.basename(args.jsonPath)}`);
    }

    if (anyFailed) {
        process.exit(1);
    }
}

await main();

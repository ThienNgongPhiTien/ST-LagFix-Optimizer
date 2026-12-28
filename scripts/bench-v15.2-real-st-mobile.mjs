#!/usr/bin/env node
// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
/*
 * Hermetic Playwright WebKit Mobile (428x926 @3x) A/B Benchmark for v15.2.0
 * ("ST Gốc 100% Giao Diện • Siêu Tối Ưu Mobile"):
 *   Arm A: Unoptimized Real ST Mobile
 *   Arm B: Method 3 Super-Optimized Real ST Mobile
 *
 * Mounts real shipped modules over an ephemeral 127.0.0.1:0 server:
 *   - templates/st-v15-mobile-hydrate.js
 *   - templates/st-v9-iframe-scheduler.js
 *   - templates/st-v8-ext-loader.js
 *   - extensions/ST-SpeedBoost/floating-dock.js
 *   - extensions/ST-SpeedBoost/ios-thin-client.js
 *   - extensions/ST-SpeedBoost/local-ext-filter.js
 *
 * Usage:
 *   node scripts/bench-v15.2-real-st-mobile.mjs --require-webkit
 *   node scripts/bench-v15.2-real-st-mobile.mjs --no-webkit
 */
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
    dehydrateChatJsonBufferForMobile,
    dehydrateSettingsForMobile,
    isMobileHydrateRequest,
    MobileRehydrateError,
    rehydrateChatArrayFromDisk,
    rehydrateJsonlFileFromDisk,
    rehydrateSettingsDeltaPatch,
    rehydrateSettingsObjectFromDisk,
} from '../templates/st-v15-mobile-hydrate.js';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EXT_DIR = path.join(ROOT_DIR, 'extensions', 'ST-SpeedBoost');
const TEMPLATES_DIR = path.join(ROOT_DIR, 'templates');
const MOBILE_LAN_HOST = 'st-lan.home.arpa';

const UA_MOBILE_WEBKIT = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const UA_PC_DESKTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36';

const WEBKIT_MOBILE_PROFILE = Object.freeze({
    id: 'webkit-mobile-428x926-3x',
    label: 'Playwright WebKit Mobile (428x926 @3x)',
    width: 428,
    height: 926,
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
    userAgent: UA_MOBILE_WEBKIT,
});

/**
 * @param {string[]} argv
 * @returns {{ requireWebKit: boolean, skipWebKit: boolean, jsonPath: string }}
 */
function parseArgs(argv) {
    let requireWebKit = false;
    let skipWebKit = false;
    let jsonPath = '';
    for (const arg of argv.slice(2)) {
        if (arg === '--require-webkit') requireWebKit = true;
        else if (arg === '--no-webkit') skipWebKit = true;
        else if (arg.startsWith('--json=')) jsonPath = path.resolve(arg.slice('--json='.length));
    }
    return { requireWebKit, skipWebKit, jsonPath };
}

/**
 * @param {string} raw
 * @returns {string}
 */
function sha256Text(raw) {
    return crypto.createHash('sha256').update(raw, 'utf8').digest('hex');
}

/**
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
        for (const fb of ['index.mjs', 'index.js']) {
            const entry = path.join(pkgDir, fb);
            if (fs.existsSync(entry)) return entry;
        }
    } catch {}
    return null;
}

/**
 * @returns {{ executablePath: string, browserTag: string } | null}
 */
function findInstalledWebKitBinary() {
    /** @type {string[]} */
    const roots = [];
    if (process.env.PLAYWRIGHT_BROWSERS_PATH) roots.push(path.resolve(process.env.PLAYWRIGHT_BROWSERS_PATH));
    if (process.env.LOCALAPPDATA) roots.push(path.join(process.env.LOCALAPPDATA, 'ms-playwright'));
    const home = os.homedir();
    if (home) {
        roots.push(path.join(home, 'AppData', 'Local', 'ms-playwright'));
        roots.push(path.join(home, '.cache', 'ms-playwright'));
        roots.push(path.join(home, 'Library', 'Caches', 'ms-playwright'));
    }
    /** @type {Array<{ dirName: string, exePath: string, rev: number }>} */
    const found = [];
    const seen = new Set();
    for (const root of roots) {
        const norm = path.resolve(root);
        if (seen.has(norm) || !fs.existsSync(norm)) continue;
        seen.add(norm);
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
    found.sort((a, b) => b.rev - a.rev);
    return { executablePath: found[0].exePath, browserTag: found[0].dirName };
}

/**
 * @returns {Promise<{ webkit: any, executablePath: string | null, sourceLabel: string, browserTag: string, skipReason: string | null }>}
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

    if (process.env.PLAYWRIGHT_MODULE_PATH) pushCandidate(process.env.PLAYWRIGHT_MODULE_PATH, 'env:PLAYWRIGHT_MODULE_PATH');
    for (const pkgName of ['playwright-core', 'playwright']) {
        pushCandidate(path.join(ROOT_DIR, 'node_modules', pkgName), `local:${pkgName}`);
    }
    for (const dir of (process.env.NODE_PATH || '').split(path.delimiter)) {
        if (!dir) continue;
        for (const pkgName of ['playwright-core', 'playwright']) pushCandidate(path.join(dir, pkgName), `node-path:${pkgName}`);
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
    if (process.env.APPDATA) globalRoots.push(path.join(process.env.APPDATA, 'npm', 'node_modules'));
    const home = os.homedir();
    if (home) globalRoots.push(path.join(home, '.npm-global', 'lib', 'node_modules'));
    for (const gRoot of globalRoots) {
        for (const pkgName of ['playwright-core', 'playwright']) pushCandidate(path.join(gRoot, pkgName), `global:${pkgName}`);
    }

    /** @type {string[]} */
    const npxRoots = [];
    if (process.env.LOCALAPPDATA) npxRoots.push(path.join(process.env.LOCALAPPDATA, 'npm-cache', '_npx'));
    if (home) {
        npxRoots.push(path.join(home, 'AppData', 'Local', 'npm-cache', '_npx'));
        npxRoots.push(path.join(home, '.npm', '_npx'));
    }
    for (const npxRoot of npxRoots) {
        const norm = path.resolve(npxRoot);
        if (!fs.existsSync(norm)) continue;
        let subdirs = [];
        try { subdirs = fs.readdirSync(norm); } catch { continue; }
        for (const sub of subdirs) {
            for (const pkgName of ['playwright-core', 'playwright']) {
                pushCandidate(path.join(norm, sub, 'node_modules', pkgName), `npx:${pkgName}`);
            }
        }
    }

    const installed = findInstalledWebKitBinary();
    for (const c of candidates) {
        const entry = resolvePackageEntry(c.dir);
        if (!entry) continue;
        try {
            const mod = await import(pathToFileURL(entry).href);
            const webkit = mod?.webkit || mod?.default?.webkit;
            if (webkit && typeof webkit.launch === 'function') {
                const execPath = installed?.executablePath || (typeof webkit.executablePath === 'function' ? webkit.executablePath() : '');
                if (execPath && fs.existsSync(execPath)) {
                    const tag = (execPath.match(/webkit-\d+/i)?.[0] || installed?.browserTag || 'webkit').toLowerCase();
                    return {
                        webkit,
                        executablePath: installed?.executablePath || null,
                        sourceLabel: c.sourceLabel,
                        browserTag: tag,
                        skipReason: null,
                    };
                }
            }
        } catch {}
    }
    return {
        webkit: null,
        executablePath: null,
        sourceLabel: 'none',
        browserTag: 'none',
        skipReason: 'Playwright WebKit runtime not found in local/global/npx caches',
    };
}

/**
 * Builds the heavy synthetic fixture (25-message chat with ~6 MB bloat + settings + 12 global TH scripts + 2 card scripts + 18 exts + 11 floating buttons + 9 top drawers).
 * @param {string} tmpDir
 */
function buildSyntheticFixture(tmpDir) {
    const headerObj = {
        user_name: 'Traveler',
        character_name: 'Seraphina',
        create_date: '2026-01-01@00h00m00s',
        chat_metadata: {
            integrity: 'fixture-integrity-v152',
            tainted: false,
            note_prompt: 'Keep narrative tone grounded.',
            timedWorldInfo: { sticky: {}, cooldown: {} },
            chat_id_hash: 994411,
            extensions: { disabled_ext_snapshot: { marker: true } },
            variables: { turn: 25, hp: 100 },
            // Heavy disabled extension metadata bloat (~6 MB)
            disabled_ext_blob: {
                version: 1,
                payload: 'BLOAT_META_'.repeat(560 * 1024 / 11).repeat(11).slice(0, 6 * 1024 * 1024),
            },
        },
    };

    /** @type {any[]} */
    const chatArray = [headerObj];
    for (let i = 0; i < 25; i++) {
        const isOld = i < 10;
        const msg = {
            name: i % 2 === 0 ? 'Seraphina' : 'Traveler',
            is_user: i % 2 === 1,
            is_system: false,
            send_date: `2026-01-01 12:${String(i).padStart(2, '0')}`,
            mes: `Turn ${i}: The lantern flickers across the courtyard stones while rain taps against the shutters.`.repeat(isOld ? 4 : 6),
            swipe_id: 0,
            extra: {
                token_count: 180 + i,
                ...(isOld ? { heavy_render_cache: 'OLD_FLOOR_CACHE_'.repeat(5000) } : {}),
            },
            ...(isOld ? { swipes: ['ALT_SWIPE_'.repeat(7000)] } : {}),
        };
        chatArray.push(msg);
    }

    const chatJsonlText = chatArray.map((line) => JSON.stringify(line)).join('\n') + '\n';
    const chatDiskPath = path.join(tmpDir, 'chat-fixture.jsonl');
    fs.writeFileSync(chatDiskPath, chatJsonlText, 'utf8');

    const heavyOverlayCode = `/* decorative overlay */\nconst pad = "${'X'.repeat(210 * 1024)}";\nwindow.__OVERLAY_LOADED__ = (window.__OVERLAY_LOADED__ || 0) + 1;`;
    const mvuCoreCode = `/* mvu core */\nwindow.Mvu = window.Mvu || { version: 2 };\nconst registerMvuSchema = () => true;\n${'/* core */\n'.repeat(18000)}`;
    const lightGlobalCode = `window.__LIGHT_HELPER__ = (window.__LIGHT_HELPER__ || 0) + 1;`;
    const cardScriptCode = `/* card hud */\nconst cardPad = "${'C'.repeat(185 * 1024)}";\nwindow.__CARD_SCRIPT_LOADED__ = (window.__CARD_SCRIPT_LOADED__ || 0) + 1;`;

    /** @type {Array<{ id: string, name: string, enabled: boolean, content: string }>} */
    const globalScripts = [
        { id: 'global-overlay-1', name: 'Global Overlay Alpha', enabled: true, content: heavyOverlayCode },
        { id: 'global-overlay-2', name: 'Global Overlay Beta', enabled: true, content: heavyOverlayCode },
        { id: 'mvu-core-engine', name: 'MVU State Core', enabled: true, content: mvuCoreCode },
        { id: 'disabled-heavy-script', name: 'Disabled Heavy Script', enabled: false, content: '/* disabled */' + 'D'.repeat(32 * 1024) },
    ];
    for (let k = 1; k <= 8; k++) {
        globalScripts.push({
            id: `light-global-${k}`,
            name: `Light Helper ${k}`,
            enabled: true,
            content: lightGlobalCode,
        });
    }

    const cardScripts = [
        { id: 'card-hud-1', name: 'Card Status HUD', content: cardScriptCode },
        { id: 'card-sheet-2', name: 'Card Lore Sheet', content: lightGlobalCode },
    ];

    const settingsObj = {
        power_user: { chat_truncation: 0, fast_ui_mode: false },
        extension_settings: {
            disabledExtensions: ['third-party/heavy-theme', 'third-party/fancy-bg'],
            'heavy-theme': { enabled: false, cachedCss: 'T'.repeat(520 * 1024) },
            'fancy-bg': { enabled: false, manifestBlob: 'B'.repeat(420 * 1024) },
            'st-speedboost': { note: 'read-only-pc' },
            tavern_helper: {
                script: {
                    scripts: globalScripts,
                },
            },
        },
    };
    const settingsDiskPath = path.join(tmpDir, 'settings-fixture.json');
    fs.writeFileSync(settingsDiskPath, JSON.stringify(settingsObj), 'utf8');

    const extensionCandidates = [
        { name: 'regex', manifest: { display_name: 'Regex', loading_order: 1 } },
        { name: 'quick-reply', manifest: { display_name: 'Quick Reply', loading_order: 2 } },
        { name: 'memory', manifest: { display_name: 'Memory', loading_order: 3 } },
        { name: 'third-party/ST-SpeedBoost', manifest: { display_name: 'ST-SpeedBoost', loading_order: 4 } },
        { name: 'third-party/JS-Slash-Runner', manifest: { display_name: 'JS-Slash-Runner', loading_order: 5, dependencies: ['third-party/shared-helper'] } },
        { name: 'third-party/shared-helper', manifest: { display_name: 'Shared Helper', loading_order: 6 } },
        { name: 'third-party/ST-Prompt-template', manifest: { display_name: 'Prompt Template', loading_order: 7 } },
        { name: 'third-party/LittleWhiteBox', manifest: { display_name: 'LittleWhiteBox', loading_order: 8 } },
        { name: 'third-party/card-hook', manifest: { display_name: 'Card Hook', loading_order: 9, generate_interceptor: 'cardHookIntercept' } },
    ];
    for (let e = 1; e <= 9; e++) {
        extensionCandidates.push({
            name: `third-party/decorative-addon-${e}`,
            manifest: { display_name: `Decorative Addon ${e}`, loading_order: 20 + e },
        });
    }

    return {
        chatArray,
        chatJsonArrayBuf: Buffer.from(JSON.stringify(chatArray), 'utf8'),
        chatJsonlBuf: Buffer.from(chatJsonlText, 'utf8'),
        chatDiskPath,
        settingsObj,
        settingsDiskPath,
        globalScripts,
        cardScripts,
        extensionCandidates,
    };
}

/**
 * Renders the hermetic Real ST Mobile HTML harness that loads real shipped modules.
 * @param {'A' | 'B'} arm
 */
function renderHarnessHtml(arm) {
    return `<!doctype html>
<html lang="vi">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover" />
<title>ST Real Mobile Benchmark Arm ${arm}</title>
<link rel="stylesheet" href="/ext/style.css" />
<style>
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; width: 100%; height: 100%; background: #0f172a; color: #e2e8f0; font-family: system-ui, -apple-system, sans-serif; overflow: hidden; }
  #top-settings-holder { display: flex; flex-wrap: nowrap; overflow-x: auto; gap: 4px; padding: 6px 8px; background: #111827; border-bottom: 1px solid #334155; }
  #top-settings-holder .drawer { flex: 0 0 auto; }
  #top-settings-holder .drawer-toggle { min-width: 36px; min-height: 36px; padding: 4px 8px; border-radius: 6px; border: 1px solid #475569; background: #1e293b; color: #e2e8f0; font-size: 12px; }
  #sheld { display: flex; flex-direction: column; height: calc(100vh - 50px); max-width: 428px; margin: 0 auto; }
  #chat { flex: 1 1 auto; overflow-y: auto; -webkit-overflow-scrolling: touch; padding: 8px; display: flex; flex-direction: column; gap: 8px; }
  .mes { padding: 10px; border-radius: 10px; border: 1px solid #334155; background: #1e293b; }
  .mes_text { font-size: 14px; line-height: 1.5; }
  .ext-floating-btn { position: fixed; width: 44px; height: 44px; border-radius: 999px; border: 1px solid #38bdf8; background: #0f172a; color: #e2e8f0; font-size: 12px; z-index: 9000; }
  #character_popup { padding: 8px; border-top: 1px solid #334155; background: #111827; font-size: 12px; }
  #form_sheld { padding: 8px; background: #111827; border-top: 1px solid #334155; }
  #send_textarea { width: 100%; min-height: 40px; background: #0f172a; color: #e2e8f0; border: 1px solid #334155; border-radius: 8px; padding: 6px; }
</style>
</head>
<body>
  <div id="top-settings-holder">
    ${Array.from({ length: 9 }, (_, i) => `<div class="drawer" data-drawer-idx="${i + 1}"><button type="button" class="drawer-toggle">T${i + 1}</button><div class="drawer-content" style="display:none">Drawer ${i + 1}</div></div>`).join('')}
  </div>
  <div id="sheld">
    <div id="chat"></div>
    <div id="character_popup">Card Panel Active</div>
    <div id="form_sheld"><textarea id="send_textarea" placeholder="Message..."></textarea></div>
  </div>
  <div id="th_scripts_host"></div>
  ${Array.from({ length: 11 }, (_, i) => `<button type="button" class="ext-floating-btn" id="ext_float_${i + 1}" style="left:${8 + (i % 3) * 52}px; top:${90 + Math.floor(i / 3) * 54}px;">F${i + 1}</button>`).join('')}
  <script type="module" src="/bench-boot.js?arm=${arm}"></script>
</body>
</html>`;
}

/**
 * Generates `/bench-boot.js` script that imports real shipped modules and exposes `window.__BENCH_READY__`.
 */
function renderBenchBootModule() {
    return `
import { initIosThinClient } from '/ext/ios-thin-client.js';
import { createFloatingDockController } from '/ext/floating-dock.js';
import {
  createThIframeScheduler,
  installV9IframeAndVibrantScheduler,
  shouldGateMobileThScript,
} from '/tpl/st-v9-iframe-scheduler.js';
import { activateExtensionsParallel } from '/tpl/st-v8-ext-loader.js';

const params = new URLSearchParams(location.search);
const arm = params.get('arm') === 'B' ? 'B' : 'A';
const pageErrors = [];
window.addEventListener('error', (e) => pageErrors.push(String(e?.message || e)));
window.addEventListener('unhandledrejection', (e) => pageErrors.push(String(e?.reason || e)));

// Track any POST /api/settings/save triggered by ST-SpeedBoost
let speedBoostSaveCalls = 0;
const origFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = typeof input === 'string' ? input : String(input?.url || '');
  if (url.includes('/api/settings/save')) {
    const stack = String(new Error().stack || '');
    if (stack.includes('ST-SpeedBoost') || stack.includes('/ext/')) {
      speedBoostSaveCalls++;
    }
  }
  return origFetch(input, init);
};

async function run() {
  const fixtureMeta = await (await origFetch('/api/fixture-meta')).json();
  const useHydrate = arm === 'B' && localStorage.getItem('st_sb_mobile_hydrate_v1') !== 'off';
  const reqHeaders = useHydrate
    ? { 'Content-Type': 'application/json', 'X-ST-Mobile-Hydrate': '1' }
    : { 'Content-Type': 'application/json' };

  const settingsRes = await origFetch('/api/settings/get', {
    method: 'POST',
    headers: reqHeaders,
    body: JSON.stringify({}),
  });
  const settingsWireBytes = Number(settingsRes.headers.get('x-wire-bytes') || 0);
  const settingsJson = await settingsRes.json();

  const chatRes = await origFetch('/api/chats/get', {
    method: 'POST',
    headers: reqHeaders,
    body: JSON.stringify({ file_name: 'chat-fixture.jsonl' }),
  });
  const chatWireBytes = Number(chatRes.headers.get('x-wire-bytes') || 0);
  const chatArray = await chatRes.json();

  const powerUserSettings = { ...(settingsJson.power_user || {}), chat_truncation: 0 };
  const extensionSettings = settingsJson.extension_settings || {};
  window.SillyTavern = {
    getContext: () => ({
      chatId: 'chat-fixture',
      characterId: 0,
      characters: [{ avatar: 'seraphina.png' }],
      powerUserSettings,
      extensionSettings,
      saveSettingsDebounced: () => { speedBoostSaveCalls++; },
    }),
  };

  let thinCtrl = null;
  let dockCtrl = null;
  let schedInstalled = false;

  if (arm === 'B') {
    thinCtrl = initIosThinClient({ getPrefs: () => ({ iosThinClient: 'auto' }) });
    schedInstalled = installV9IframeAndVibrantScheduler();
    dockCtrl = createFloatingDockController({ win: window, doc: document });
  }

  // Activate extensions using real v8 ext-loader
  const activatedExtensions = [];
  if (arm === 'B') {
    await activateExtensionsParallel(fixtureMeta.extensionCandidates, async (item) => {
      activatedExtensions.push(item.name);
      return item.name;
    });
  } else {
    for (const item of fixtureMeta.extensionCandidates) {
      activatedExtensions.push(item.name);
    }
  }

  // Mount global TH-script--* and card TH-script--* iframes
  const thHost = document.getElementById('th_scripts_host');
  const scriptSrcdocApplied = {};
  for (const gs of fixtureMeta.globalScripts) {
    if (!gs.enabled) continue;
    const ifr = document.createElement('iframe');
    ifr.id = 'TH-script--' + gs.name + '--' + gs.id;
    thHost.appendChild(ifr);
    ifr.srcdoc = '<!doctype html><html><body><script>' + gs.content + '</' + 'script></body></html>';
    scriptSrcdocApplied[gs.id] = ifr.getAttribute('srcdoc') || '';
  }
  for (const cs of fixtureMeta.cardScripts) {
    const ifr = document.createElement('iframe');
    ifr.id = 'TH-script--' + cs.name + '--' + cs.id;
    thHost.appendChild(ifr);
    ifr.srcdoc = '<!doctype html><html><body><script>' + cs.content + '</' + 'script></body></html>';
    scriptSrcdocApplied[cs.id] = ifr.getAttribute('srcdoc') || '';
  }

  if (window.__ST_V9_FLUSH_TH_IFRAMES__) {
    window.__ST_V9_FLUSH_TH_IFRAMES__();
  }

  // Render chat messages (respecting __ST_LOCAL_CHAT_TRUNCATION__ in Arm B)
  const chatEl = document.getElementById('chat');
  const totalMsgs = Math.max(0, chatArray.length - 1);
  const localCap = Number(window.__ST_LOCAL_CHAT_TRUNCATION__) || 0;
  const startIdx = (arm === 'B' && localCap > 0) ? Math.max(1, chatArray.length - localCap) : 1;

  for (let i = startIdx; i < chatArray.length; i++) {
    const m = chatArray[i];
    const mesDiv = document.createElement('div');
    mesDiv.className = 'mes';
    mesDiv.setAttribute('mesid', String(i - 1));
    const textDiv = document.createElement('div');
    textDiv.className = 'mes_text';
    textDiv.textContent = m.mes || '';
    mesDiv.appendChild(textDiv);
    if (i >= chatArray.length - 2) {
      const msgIfr = document.createElement('iframe');
      msgIfr.id = 'TH-message--' + (i - 1) + '--0';
      msgIfr.style.cssText = 'width:100%;height:34px;border:1px solid #334155;';
      mesDiv.appendChild(msgIfr);
      msgIfr.srcdoc = '<!doctype html><html><body style="margin:0;color:#93c5fd;font:12px sans-serif">Status Widget #' + (i - 1) + '</body></html>';
    }
    chatEl.appendChild(mesDiv);
  }
  if (window.__ST_V9_FLUSH_TH_IFRAMES__) {
    window.__ST_V9_FLUSH_TH_IFRAMES__();
  }

  // Re-scan dock after all elements exist
  dockCtrl?.rescan();

  window.__BENCH_STATE__ = {
    arm,
    schedInstalled,
    settingsWireBytes,
    chatWireBytes,
    totalWireBytes: settingsWireBytes + chatWireBytes,
    totalMsgs,
    renderedMsgs: chatEl.querySelectorAll('.mes').length,
    localChatTruncation: window.__ST_LOCAL_CHAT_TRUNCATION__ || 0,
    activatedExtensions,
    autoSlimActive: Boolean(window.__ST_LOCAL_EXT_AUTO_SLIM__),
    drawerCount: document.querySelectorAll('#top-settings-holder .drawer').length,
    cardPopupPresent: Boolean(document.getElementById('character_popup')),
    messageWidgetCount: chatEl.querySelectorAll('iframe[id^="TH-message--"]').length,
    dockConfig: dockCtrl ? dockCtrl.getConfig() : null,
    dockState: dockCtrl ? dockCtrl.getState() : null,
    thGateEntries: window.__ST_V9_MOBILE_TH_GATE__?.getEntries?.() || [],
    thGateStats: window.__ST_V9_MOBILE_TH_GATE__?.getStats?.() || null,
    loadScriptNow: (id) => window.__ST_V9_MOBILE_TH_GATE__?.loadScriptNow?.(id) ?? false,
    toggleDockOffAndCheck: () => {
      if (!dockCtrl) return null;
      dockCtrl.setEnabled(false);
      const parkedAfterOff = document.querySelectorAll('[data-st-dock="parked"]').length;
      return { enabled: dockCtrl.getConfig().enabled, parkedAfterOff };
    },
    testChatsSaveRoundTrip: async (tamper) => {
      const payload = structuredClone(chatArray);
      if (tamper && payload[0]?.chat_metadata?.disabled_ext_blob?.sha256) {
        payload[0].chat_metadata.disabled_ext_blob.sha256 = '0'.repeat(64);
      }
      const res = await origFetch('/api/chats/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat: payload }),
      });
      return { status: res.status, body: await res.json() };
    },
    testStreamSaveRoundTrip: async (tamper) => {
      const lines = chatArray.map((item, idx) => {
        if (tamper && idx === 0 && item?.chat_metadata?.disabled_ext_blob?.sha256) {
          const clone = structuredClone(item);
          clone.chat_metadata.disabled_ext_blob.sha256 = 'f'.repeat(64);
          return JSON.stringify(clone);
        }
        return JSON.stringify(item);
      }).join('\\n') + '\\n';
      const res = await origFetch('/st-save-stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-ndjson' },
        body: lines,
      });
      return { status: res.status, body: await res.json() };
    },
    testSettingsSaveRoundTrip: async (tamper) => {
      const payload = structuredClone(settingsJson);
      if (tamper && payload?.extension_settings?.['heavy-theme']?.sha256) {
        payload.extension_settings['heavy-theme'].sha256 = 'a'.repeat(64);
      }
      const res = await origFetch('/api/settings/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      return { status: res.status, body: await res.json() };
    },
    testSettingsPatchRoundTrip: async (tamper) => {
      const refVal = settingsJson?.extension_settings?.['fancy-bg'];
      const patch = {
        extSet: {
          'fancy-bg': tamper && refVal ? { ...refVal, sha256: 'b'.repeat(64) } : refVal,
        },
      };
      const res = await origFetch('/st-v8-patch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      return { status: res.status, body: await res.json() };
    },
    measureTouchScroll: async () => {
      const chat = document.getElementById('chat');
      const frameDeltas = [];
      let prevTs = performance.now();
      let done = false;
      const startTs = prevTs;
      return await new Promise((resolve) => {
        function step(now) {
          frameDeltas.push(now - prevTs);
          prevTs = now;
          chat.scrollTop = Math.min(chat.scrollHeight, chat.scrollTop + 42);
          if (now - startTs >= 450 || done) {
            const valid = frameDeltas.slice(1);
            const totalMs = valid.reduce((a, b) => a + b, 0) || 1;
            const fps = (valid.length / totalMs) * 1000;
            const jankFrames = valid.filter((d) => d > 50).length;
            resolve({ fps: Math.round(fps * 10) / 10, jankFrames, frames: valid.length });
            return;
          }
          requestAnimationFrame(step);
        }
        chat.scrollTop = 0;
        requestAnimationFrame(step);
      });
    },
    getPageErrors: () => [...pageErrors],
    getSpeedBoostSaveCalls: () => speedBoostSaveCalls,
  };
  window.__BENCH_READY__ = true;
}

run().catch((err) => {
  pageErrors.push(String(err?.stack || err));
  window.__BENCH_READY__ = false;
});
`;
}

/**
 * Starts the hermetic 127.0.0.1:0 HTTP server.
 * @param {ReturnType<typeof buildSyntheticFixture>} fixture
 * @param {string} tmpDir
 */
async function startHermeticServer(fixture, tmpDir) {
    const expectedChatSha = sha256Text(fixture.chatJsonlBuf.toString('utf8'));
    const expectedSettingsSha = sha256Text(JSON.stringify(fixture.settingsObj));

    const server = http.createServer(async (req, res) => {
        const urlObj = new URL(req.url || '/', 'http://127.0.0.1');
        const pathname = urlObj.pathname;

        const readBody = () => new Promise((resolve, reject) => {
            /** @type {Buffer[]} */
            const chunks = [];
            req.on('data', (c) => chunks.push(c));
            req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
            req.on('error', reject);
        });

        try {
            if (pathname === '/' || pathname === '/index.html') {
                const arm = urlObj.searchParams.get('arm') === 'B' ? 'B' : 'A';
                res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
                res.end(renderHarnessHtml(arm));
                return;
            }
            if (pathname === '/bench-boot.js') {
                res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
                res.end(renderBenchBootModule());
                return;
            }
            if (pathname.startsWith('/ext/')) {
                const rel = pathname.slice('/ext/'.length);
                const target = path.resolve(EXT_DIR, rel);
                if (!target.startsWith(EXT_DIR + path.sep) || !fs.existsSync(target)) {
                    res.writeHead(404); res.end('Not found'); return;
                }
                const ct = target.endsWith('.css') ? 'text/css; charset=utf-8' : 'application/javascript; charset=utf-8';
                res.writeHead(200, { 'Content-Type': ct });
                res.end(fs.readFileSync(target));
                return;
            }
            if (pathname.startsWith('/tpl/')) {
                const rel = pathname.slice('/tpl/'.length);
                const target = path.resolve(TEMPLATES_DIR, rel);
                if (!target.startsWith(TEMPLATES_DIR + path.sep) || !fs.existsSync(target)) {
                    res.writeHead(404); res.end('Not found'); return;
                }
                res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
                res.end(fs.readFileSync(target));
                return;
            }
            if (pathname === '/api/fixture-meta') {
                res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
                res.end(JSON.stringify({
                    globalScripts: fixture.globalScripts,
                    cardScripts: fixture.cardScripts,
                    extensionCandidates: fixture.extensionCandidates,
                }));
                return;
            }
            if (pathname === '/api/settings/get') {
                let outObj = fixture.settingsObj;
                if (isMobileHydrateRequest(req)) {
                    outObj = dehydrateSettingsForMobile(fixture.settingsObj).obj;
                }
                const body = Buffer.from(JSON.stringify(outObj), 'utf8');
                res.writeHead(200, {
                    'Content-Type': 'application/json; charset=utf-8',
                    'x-wire-bytes': String(body.byteLength),
                });
                res.end(body);
                return;
            }
            if (pathname === '/api/chats/get') {
                let body = fixture.chatJsonArrayBuf;
                if (isMobileHydrateRequest(req)) {
                    body = dehydrateChatJsonBufferForMobile(fixture.chatJsonArrayBuf).buf;
                }
                res.writeHead(200, {
                    'Content-Type': 'application/json; charset=utf-8',
                    'x-wire-bytes': String(body.byteLength),
                });
                res.end(body);
                return;
            }
            if (pathname === '/api/chats/save') {
                const raw = await readBody();
                const parsed = JSON.parse(raw);
                const result = rehydrateChatArrayFromDisk(parsed.chat, fixture.chatDiskPath);
                const rehydratedJsonl = result.chatData.map((line) => JSON.stringify(line)).join('\n') + '\n';
                const shaOk = sha256Text(rehydratedJsonl) === expectedChatSha;
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ ok: true, shaOk, rehydratedCount: result.rehydratedCount }));
                return;
            }
            if (pathname === '/st-save-stream') {
                const raw = await readBody();
                const tmpIn = path.join(tmpDir, `stream-in-${Date.now()}.jsonl`);
                const tmpOut = path.join(tmpDir, `stream-out-${Date.now()}.jsonl`);
                fs.writeFileSync(tmpIn, raw, 'utf8');
                const result = await rehydrateJsonlFileFromDisk(tmpIn, fixture.chatDiskPath, tmpOut);
                const outText = fs.readFileSync(tmpOut, 'utf8');
                const shaOk = sha256Text(outText.trimEnd()) === sha256Text(fixture.chatJsonlBuf.toString('utf8').trimEnd());
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ ok: true, shaOk, rehydratedCount: result.rehydratedCount }));
                return;
            }
            if (pathname === '/api/settings/save') {
                const raw = await readBody();
                const parsed = JSON.parse(raw);
                const result = rehydrateSettingsObjectFromDisk(parsed, fixture.settingsObj);
                const shaOk = sha256Text(JSON.stringify(result.obj)) === expectedSettingsSha;
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ ok: true, shaOk, rehydratedCount: result.rehydratedCount }));
                return;
            }
            if (pathname === '/st-v8-patch') {
                const raw = await readBody();
                const patch = JSON.parse(raw);
                const result = rehydrateSettingsDeltaPatch(patch, fixture.settingsObj);
                const merged = {
                    ...fixture.settingsObj,
                    extension_settings: {
                        ...fixture.settingsObj.extension_settings,
                        ...result.patch?.extSet,
                    },
                };
                const shaOk = sha256Text(JSON.stringify(merged)) === expectedSettingsSha;
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ ok: true, shaOk, rehydratedCount: result.rehydratedCount }));
                return;
            }
            res.writeHead(404);
            res.end('Not found');
        } catch (err) {
            if (err instanceof MobileRehydrateError || err?.statusCode === 409) {
                res.writeHead(409, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ ok: false, error: err.message, code: 'MOBILE_REHYDRATE_CONFLICT' }));
                return;
            }
            res.writeHead(500, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: false, error: String(err?.message || err) }));
        }
    });

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = /** @type {{ port: number }} */ (server.address());
    return {
        server,
        port: addr.port,
        baseUrl: `http://127.0.0.1:${addr.port}`,
    };
}

/**
 * Installs a Playwright route forwarding MOBILE_LAN_HOST -> 127.0.0.1:port so browser location.hostname is a real LAN hostname.
 * @param {any} context
 * @param {number} port
 */
async function attachLanOriginRoute(context, port) {
    await context.route(`http://${MOBILE_LAN_HOST}:${port}/**`, async (route) => {
        const req = route.request();
        const url = req.url().replace(`http://${MOBILE_LAN_HOST}:${port}`, `http://127.0.0.1:${port}`);
        const headers = req.headers();
        const upstreamRes = await fetch(url, {
            method: req.method(),
            headers,
            body: req.method() === 'GET' || req.method() === 'HEAD' ? undefined : req.postDataBuffer() || undefined,
        });
        const buf = Buffer.from(await upstreamRes.arrayBuffer());
        /** @type {Record<string, string>} */
        const outHeaders = {};
        upstreamRes.headers.forEach((v, k) => {
            outHeaders[k] = v;
        });
        await route.fulfill({
            status: upstreamRes.status,
            headers: outHeaders,
            body: buf,
        });
    });
}

async function main() {
    const args = parseArgs(process.argv);
    if (args.skipWebKit) {
        console.log('SKIPPED: --no-webkit passed');
        return;
    }

    const wk = await discoverPlaywrightWebKit();
    if (!wk.webkit) {
        const msg = wk.skipReason || 'Playwright WebKit unavailable';
        console.log(`[${args.requireWebKit ? 'FAIL' : 'SKIPPED'}] ${WEBKIT_MOBILE_PROFILE.label} — ${msg}`);
        if (args.requireWebKit) process.exit(1);
        return;
    }

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'st-v152-bench-'));
    const fixture = buildSyntheticFixture(tmpDir);
    const srv = await startHermeticServer(fixture, tmpDir);

    /** @type {any} */
    let browser = null;
    try {
        /** @type {Record<string, any>} */
        const launchOpts = { headless: true };
        if (wk.executablePath) launchOpts.executablePath = wk.executablePath;
        browser = await wk.webkit.launch(launchOpts);

        // --- Arm A: Unoptimized Real ST Mobile ---
        const ctxA = await browser.newContext({
            viewport: { width: WEBKIT_MOBILE_PROFILE.width, height: WEBKIT_MOBILE_PROFILE.height },
            deviceScaleFactor: WEBKIT_MOBILE_PROFILE.deviceScaleFactor,
            isMobile: WEBKIT_MOBILE_PROFILE.isMobile,
            hasTouch: WEBKIT_MOBILE_PROFILE.hasTouch,
            userAgent: WEBKIT_MOBILE_PROFILE.userAgent,
        });
        await attachLanOriginRoute(ctxA, srv.port);
        const pageA = await ctxA.newPage();
        await pageA.goto(`http://${MOBILE_LAN_HOST}:${srv.port}/?arm=A`, { waitUntil: 'load' });
        await pageA.waitForFunction(() => Boolean(globalThis.__BENCH_READY__), null, { timeout: 15000 });
        const stateA = await pageA.evaluate(async () => {
            const st = /** @type {any} */ (globalThis).__BENCH_STATE__;
            const scroll = await st.measureTouchScroll();
            return {
                settingsWireBytes: st.settingsWireBytes,
                chatWireBytes: st.chatWireBytes,
                totalWireBytes: st.totalWireBytes,
                renderedMsgs: st.renderedMsgs,
                activatedExtensions: st.activatedExtensions,
                scroll,
                pageErrors: st.getPageErrors(),
            };
        });
        await ctxA.close();

        // --- Arm B: Method 3 Super-Optimized Real ST Mobile ---
        const ctxB = await browser.newContext({
            viewport: { width: WEBKIT_MOBILE_PROFILE.width, height: WEBKIT_MOBILE_PROFILE.height },
            deviceScaleFactor: WEBKIT_MOBILE_PROFILE.deviceScaleFactor,
            isMobile: WEBKIT_MOBILE_PROFILE.isMobile,
            hasTouch: WEBKIT_MOBILE_PROFILE.hasTouch,
            userAgent: WEBKIT_MOBILE_PROFILE.userAgent,
        });
        await attachLanOriginRoute(ctxB, srv.port);
        const pageB = await ctxB.newPage();
        await pageB.goto(`http://${MOBILE_LAN_HOST}:${srv.port}/?arm=B`, { waitUntil: 'load' });
        await pageB.waitForFunction(() => Boolean(globalThis.__BENCH_READY__), null, { timeout: 15000 });

        const stateB = await pageB.evaluate(async () => {
            const g = /** @type {any} */ (globalThis);
            const st = g.__BENCH_STATE__;
            const scroll = await st.measureTouchScroll();
            const entriesBefore = st.thGateEntries;
            const loadRes = st.loadScriptNow('global-overlay-1');
            const entriesAfter = g.__ST_V9_MOBILE_TH_GATE__?.getEntries?.() || [];

            const chatOk = await st.testChatsSaveRoundTrip(false);
            const streamOk = await st.testStreamSaveRoundTrip(false);
            const setOk = await st.testSettingsSaveRoundTrip(false);
            const patchOk = await st.testSettingsPatchRoundTrip(false);

            const chat409 = await st.testChatsSaveRoundTrip(true);
            const stream409 = await st.testStreamSaveRoundTrip(true);
            const set409 = await st.testSettingsSaveRoundTrip(true);
            const patch409 = await st.testSettingsPatchRoundTrip(true);

            const dockOffCheck = st.toggleDockOffAndCheck();
            return {
                schedInstalled: st.schedInstalled,
                settingsWireBytes: st.settingsWireBytes,
                chatWireBytes: st.chatWireBytes,
                totalWireBytes: st.totalWireBytes,
                totalMsgs: st.totalMsgs,
                renderedMsgs: st.renderedMsgs,
                localChatTruncation: st.localChatTruncation,
                activatedExtensions: st.activatedExtensions,
                autoSlimActive: st.autoSlimActive,
                drawerCount: st.drawerCount,
                cardPopupPresent: st.cardPopupPresent,
                messageWidgetCount: st.messageWidgetCount,
                dockConfig: st.dockConfig,
                dockState: st.dockState,
                dockOffCheck,
                entriesBefore,
                loadRes,
                entriesAfter,
                scroll,
                chatOk,
                streamOk,
                setOk,
                patchOk,
                chat409,
                stream409,
                set409,
                patch409,
                pageErrors: st.getPageErrors(),
                speedBoostSaveCalls: st.getSpeedBoostSaveCalls(),
            };
        });
        await ctxB.close();

        // --- PC Loopback Check (127.0.0.1 desktop UA) ---
        const ctxPc = await browser.newContext({
            viewport: { width: 1280, height: 800 },
            deviceScaleFactor: 1,
            isMobile: false,
            hasTouch: false,
            userAgent: UA_PC_DESKTOP,
        });
        const pagePc = await ctxPc.newPage();
        await pagePc.goto(`${srv.baseUrl}/?arm=B`, { waitUntil: 'load' });
        await pagePc.waitForFunction(() => Boolean(globalThis.__BENCH_READY__), null, { timeout: 15000 });
        const statePc = await pagePc.evaluate(() => {
            const st = /** @type {any} */ (globalThis).__BENCH_STATE__;
            return {
                totalWireBytes: st.totalWireBytes,
                renderedMsgs: st.renderedMsgs,
                localChatTruncation: st.localChatTruncation,
                activatedExtensions: st.activatedExtensions,
                autoSlimActive: st.autoSlimActive,
                dockConfig: st.dockConfig,
                thGateStats: st.thGateStats,
                pageErrors: st.getPageErrors(),
            };
        });
        await ctxPc.close();

        // --- Evaluate Gates M1–M8 ---
        const wireReductionPct = stateA.totalWireBytes > 0
            ? ((stateA.totalWireBytes - stateB.totalWireBytes) / stateA.totalWireBytes) * 100
            : 0;
        const m1 = {
            id: 'M1',
            name: 'Wire Bytes Reduction (>= 80%)',
            passed: wireReductionPct >= 80,
            detail: `A=${(stateA.totalWireBytes / 1024).toFixed(1)} KB -> B=${(stateB.totalWireBytes / 1024).toFixed(1)} KB (-${wireReductionPct.toFixed(1)}%)`,
        };

        const gatedBefore = stateB.entriesBefore.filter((e) => e.gated);
        const mvuEntry = stateB.entriesBefore.find((e) => e.scriptId === 'mvu-core-engine');
        const cardInGlobalList = stateB.entriesBefore.some((e) => e.scriptId === 'card-hud-1' || e.scriptId === 'card-sheet-2');
        const reloadedEntry = stateB.entriesAfter.find((e) => e.scriptId === 'global-overlay-1');
        const m2 = {
            id: 'M2',
            name: 'Global TH Gate + Card/MVU Safety',
            passed: stateB.schedInstalled
                && gatedBefore.length === 2
                && Boolean(mvuEntry && !mvuEntry.gated && mvuEntry.loaded)
                && !cardInGlobalList
                && stateB.messageWidgetCount === 2
                && stateB.loadRes === true
                && Boolean(reloadedEntry && !reloadedEntry.gated && reloadedEntry.loaded),
            detail: `gated=${gatedBefore.length}/2 heavy overlays, mvuLoaded=${Boolean(mvuEntry?.loaded)}, cardUntouched=${!cardInGlobalList}, msgWidgets=${stateB.messageWidgetCount}, onDemandLoad=${stateB.loadRes}`,
        };

        const m3 = {
            id: 'M3',
            name: 'Auto mobile_slim Ext Reduction',
            passed: stateB.autoSlimActive === true
                && stateA.activatedExtensions.length === 18
                && stateB.activatedExtensions.length < stateA.activatedExtensions.length
                && stateB.activatedExtensions.includes('regex')
                && stateB.activatedExtensions.includes('third-party/card-hook')
                && stateB.activatedExtensions.includes('third-party/shared-helper'),
            detail: `exts ${stateA.activatedExtensions.length} -> ${stateB.activatedExtensions.length} (built-ins + interceptors + deps intact)`,
        };

        const m4 = {
            id: 'M4',
            name: 'Floating Dock Auto-Park & Restore',
            passed: stateB.dockConfig?.enabled === true
                && stateB.dockConfig?.style === 'handle'
                && stateB.dockState?.dockedCount === 11
                && stateB.dockOffCheck?.enabled === false
                && stateB.dockOffCheck?.parkedAfterOff === 0,
            detail: `docked=${stateB.dockState?.dockedCount}/11 (${stateB.dockConfig?.style}), restoredOnOff=${stateB.dockOffCheck?.parkedAfterOff === 0}`,
        };

        const m5 = {
            id: 'M5',
            name: 'Render Clamp (6/4) & 60 FPS Touch Scroll',
            passed: stateB.localChatTruncation === 6
                && stateB.renderedMsgs === 6
                && stateB.drawerCount === 9
                && stateB.cardPopupPresent === true
                && stateB.scroll.fps >= 55
                && stateB.scroll.jankFrames === 0,
            detail: `msgs=${stateA.renderedMsgs}->${stateB.renderedMsgs}, drawers=${stateB.drawerCount}/9, fps=${stateB.scroll.fps}, jank>50ms=${stateB.scroll.jankFrames}`,
        };

        const m6 = {
            id: 'M6',
            name: '100% SHA-256 Lossless Save Round-Trip',
            passed: stateB.chatOk?.status === 200 && stateB.chatOk?.body?.shaOk === true
                && stateB.streamOk?.status === 200 && stateB.streamOk?.body?.shaOk === true
                && stateB.setOk?.status === 200 && stateB.setOk?.body?.shaOk === true
                && stateB.patchOk?.status === 200 && stateB.patchOk?.body?.shaOk === true,
            detail: `chats/save=${stateB.chatOk?.body?.shaOk}, stream=${stateB.streamOk?.body?.shaOk}, settings/save=${stateB.setOk?.body?.shaOk}, v8-patch=${stateB.patchOk?.body?.shaOk}`,
        };

        const m7 = {
            id: 'M7',
            name: 'Fail-Closed HTTP 409 on Tampered SHA-256',
            passed: stateB.chat409?.status === 409
                && stateB.stream409?.status === 409
                && stateB.set409?.status === 409
                && stateB.patch409?.status === 409,
            detail: `409 statuses: chat=${stateB.chat409?.status}, stream=${stateB.stream409?.status}, settings=${stateB.set409?.status}, patch=${stateB.patch409?.status}`,
        };

        const m8 = {
            id: 'M8',
            name: 'Zero Settings Mutate, Zero Errors, PC Intact',
            passed: stateB.speedBoostSaveCalls === 0
                && stateA.pageErrors.length === 0
                && stateB.pageErrors.length === 0
                && statePc.pageErrors.length === 0
                && statePc.localChatTruncation === 0
                && statePc.renderedMsgs === 25
                && statePc.autoSlimActive === false
                && statePc.activatedExtensions.length === 18
                && statePc.dockConfig?.enabled === false
                && (statePc.thGateStats?.mobileScriptGated || 0) === 0,
            detail: `sbSaveCalls=${stateB.speedBoostSaveCalls}, errors=${stateB.pageErrors.length}, pcExts=${statePc.activatedExtensions.length}/18, pcDock=${statePc.dockConfig?.enabled}`,
        };

        const gates = [m1, m2, m3, m4, m5, m6, m7, m8];
        const allPassed = gates.every((g) => g.passed);

        console.log(`\n=== ST-LagFix v15.2 Real WebKit Mobile A/B Benchmark ===`);
        console.log(`Runtime: ${WEBKIT_MOBILE_PROFILE.label} [${wk.sourceLabel}/${wk.browserTag}]`);
        for (const g of gates) {
            console.log(`[${g.passed ? 'PASS' : 'FAIL'}] ${g.id} ${g.name}: ${g.detail}`);
        }
        console.log(`Summary: ${gates.filter((g) => g.passed).length}/${gates.length} gates passed`);

        if (args.jsonPath) {
            fs.writeFileSync(args.jsonPath, JSON.stringify({ runtime: wk.browserTag, gates, stateA, stateB, statePc }, null, 2));
        }
        if (!allPassed) process.exit(1);
    } finally {
        if (browser) {
            try { await browser.close(); } catch {}
        }
        await new Promise((resolve) => srv.server.close(resolve));
        try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
    }
}

main().catch((err) => {
    console.error(err);
    process.exit(1);
});

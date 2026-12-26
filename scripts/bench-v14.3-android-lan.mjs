#!/usr/bin/env node
// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
/*
 * Automated CDP Android LAN A/B Benchmark Harness for ST-LagFix Optimizer v14.3.0.
 *
 * Compares 5 alternating A/B trials across two Android LAN client profiles:
 *   1. Android 4 GB Chrome LAN (412x915 @2.625x, deviceMemory=4, 4x CPU throttle):
 *      - Variant A (v14.2.0): tier='off', full /api/characters/all, no local truncation,
 *        no iframe cap / mobile dehydration, legacy root scroll-lock clamping on Android keyboard,
 *        no pagehide draft recovery.
 *      - Variant B (v14.3.0): auto Standard tier, X-ST-Thin-Chars slim /api/characters/all,
 *        <= 2 active iframes, w<=960 /img-proxy & MediaBlobLru downscale, DOM <= 2500,
 *        0 Android keyboard scrollTop clamps, 100% pagehide #send_textarea draft recovery.
 *   2. Firefox Android Low-RAM LAN (360x740 @2x, deviceMemory=undefined, performance.memory=undefined,
 *      Accept-Encoding: gzip, deflate, 6x CPU throttle):
 *      - Variant A (v14.2.0): tier='off', full /api/characters/all, raw uncompressed NDJSON,
 *        uncached/uncompressed .wasm.
 *      - Variant B (v14.3.0): auto Ultra tier (<= 1 active iframe, w<=640, DOM <= 1800),
 *        gzip NDJSON stream (SHA-256 100%), cached/compressed .wasm (application/wasm, max-age=86400).
 *
 * Also verifies zero regressions on PC Desktop (1366x900 @1x, 127.0.0.1), iPad (820x1180 @2x,
 * MacIntel, maxTouchPoints=5), and local 8 GB Android Termux (127.0.0.1), plus 100% SHA-256
 * prompt/.jsonl parity and 8/8 runSaveSafetyAudit().
 *
 * Zero external dependencies (0 npm install), ephemeral 127.0.0.1:0 HTTP server, zero writes to user data.
 *
 * Usage:
 *   node scripts/bench-v14.3-android-lan.mjs
 *   node scripts/bench-v14.3-android-lan.mjs --trials=5 --json=bench-v14.3.json
 */
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import zlib from 'node:zlib';

import { BackupSession } from '../modules/patch-primitives.mjs';
import { patchChatsBufferClient } from '../modules/patches/chats-buffer-client-patch.mjs';
import { patchChatsBufferServer } from '../modules/patches/chats-buffer-server-patch.mjs';
import { applyPngAndCharsPatches } from '../modules/patches/png-and-chars.mjs';
import { runSaveSafetyAudit } from '../modules/save-safety-auditor.mjs';
import { registerV8HttpOptimizer } from '../templates/st-v8-http-engine.js';
import { streamNdjsonChatResponse } from '../templates/st-v8-storage-engine.js';
import { createLazyJimpLoader, init as initServerPlugin } from '../templates/st-v10-server-plugin.mjs';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const UA_ANDROID_CHROME = 'Mozilla/5.0 (Linux; Android 15; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Mobile Safari/537.36';
const UA_ANDROID_FIREFOX = 'Mozilla/5.0 (Android 15; Mobile; rv:136.0) Gecko/136.0 Firefox/136.0';
const UA_DESKTOP_PC = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';
const UA_IPAD_DESKTOP = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';

const LAN_EMULATED_HOST = '192.168.1.42';
const LAN_CLIENT_IP = '192.168.1.55';

const PROFILE_ANDROID_4GB_CHROME = Object.freeze({
    id: 'android_4gb_chrome',
    label: 'Android 4 GB Chrome LAN',
    width: 412,
    height: 915,
    deviceScaleFactor: 2.625,
    mobile: true,
    hasTouch: true,
    maxTouchPoints: 5,
    cpuThrottleRate: 4,
    userAgent: UA_ANDROID_CHROME,
    platform: 'Linux armv8l',
    deviceMemory: 4,
    hidePerfMemory: false,
    lanHostname: LAN_EMULATED_HOST,
    expectedTierB: 'standard',
    expectedTruncB: 16,
    maxActiveIframesB: 2,
    maxChatDomB: 2500,
    maxProxyWidthB: 960,
    maxBase64DimB: 1024,
});

const PROFILE_FIREFOX_ANDROID_LOWRAM = Object.freeze({
    id: 'firefox_android_lowram',
    label: 'Firefox Android Low-RAM LAN',
    width: 360,
    height: 740,
    deviceScaleFactor: 2,
    mobile: true,
    hasTouch: true,
    maxTouchPoints: 5,
    cpuThrottleRate: 6,
    userAgent: UA_ANDROID_FIREFOX,
    platform: 'Linux armv8l',
    deviceMemory: /** @type {number | undefined} */ (undefined),
    hidePerfMemory: true,
    lanHostname: LAN_EMULATED_HOST,
    expectedTierB: 'ultra',
    expectedTruncB: 10,
    maxActiveIframesB: 1,
    maxChatDomB: 1800,
    maxProxyWidthB: 640,
    maxBase64DimB: 768,
});

const PROFILE_DESKTOP_PC = Object.freeze({
    width: 1366,
    height: 900,
    deviceScaleFactor: 1,
    mobile: false,
    hasTouch: false,
    maxTouchPoints: 1,
    cpuThrottleRate: 1,
    userAgent: UA_DESKTOP_PC,
    platform: 'Win32',
});

const PROFILE_IPAD = Object.freeze({
    width: 820,
    height: 1180,
    deviceScaleFactor: 2,
    mobile: false,
    hasTouch: true,
    maxTouchPoints: 5,
    cpuThrottleRate: 1,
    userAgent: UA_IPAD_DESKTOP,
    platform: 'MacIntel',
});

const PROFILE_ANDROID_LOCAL_TERMUX = Object.freeze({
    width: 412,
    height: 915,
    deviceScaleFactor: 2.625,
    mobile: true,
    hasTouch: true,
    maxTouchPoints: 5,
    cpuThrottleRate: 2,
    userAgent: UA_ANDROID_CHROME,
    platform: 'Linux armv8l',
});

const CARD_COUNT = 120;
const CHAT_TURN_COUNT = 30;
const CHAT_IMAGE_TURNS = Object.freeze([4, 10, 16, 24, 26, 27]);
const BASE64_IMAGE_TURNS = Object.freeze([6, 18, 25, 28]);
const IFRAME_WIDGET_TURNS = Object.freeze([3, 7, 11, 15, 19, 23, 27, 28, 29]);
const SCROLL_BACK_IFRAME_TURN = 11;
const OUTSIDE_TH_IFRAME_IDS = Object.freeze(['TH-script--mvu-runtime', 'TH-script--helper-core']);
const NOOP = () => {};

const GATES = Object.freeze({
    minDecodedImgReductionPctAndroid4Gb: 50,
    minThinCharsReductionPct: 60,
    maxActiveIframesAndroid4Gb: 2,
    maxChatDomAndroid4Gb: 2500,
    maxActiveIframesFirefoxLowRam: 1,
    maxChatDomFirefoxLowRam: 1800,
    minNdjsonGzipReductionPct: 60,
    expectedSaveSafetyPassed: 8,
    expectedSaveSafetyTotal: 8,
});

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/**
 * @param {string[]} argv
 * @returns {{ trials: number, json: string, stDir: string }}
 */
function parseArgs(argv) {
    let trials = 5;
    let json = '';
    let stDir = String(process.env.ST_DIR || '').trim();
    for (const arg of argv.slice(2)) {
        if (arg.startsWith('--trials=')) {
            const parsed = Number.parseInt(arg.slice('--trials='.length), 10);
            if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 15) trials = parsed;
        } else if (arg.startsWith('--json=')) {
            json = path.resolve(arg.slice('--json='.length));
        } else if (arg.startsWith('--st-dir=')) {
            stDir = path.resolve(arg.slice('--st-dir='.length));
        }
    }
    return { trials, json, stDir };
}

/**
 * @param {Buffer | string} data
 * @returns {string}
 */
function sha256Hex(data) {
    return crypto.createHash('sha256').update(data).digest('hex');
}

/**
 * @param {number[]} values
 * @returns {number}
 */
function computeMedian(values) {
    if (!values.length) return 0;
    const sorted = values.toSorted((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    if (sorted.length % 2 === 1) return sorted[mid];
    return (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * @param {number[]} values
 * @returns {number}
 */
function computeP95(values) {
    if (!values.length) return 0;
    const sorted = values.toSorted((a, b) => a - b);
    const idx = Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1);
    return sorted[Math.max(0, idx)];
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
 * @param {number} a
 * @param {number} b
 * @returns {number}
 */
function pctReduction(a, b) {
    if (a <= 0) return 0;
    return round(((a - b) / a) * 100, 2);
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
 * Launches a clean zero-dependency CDP session supporting mobile emulation and CPU throttling.
 * @param {{ findBrowserExecutable: () => string | null, timeoutMs?: number }} opts
 */
async function launchCdpSession({ findBrowserExecutable, timeoutMs = 25000 }) {
    if (typeof globalThis.WebSocket !== 'function') {
        throw new Error('globalThis.WebSocket is unavailable');
    }
    const exe = findBrowserExecutable();
    if (!exe) {
        throw new Error('No headless Chromium/Edge executable found');
    }

    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'st-v143-cdp-'));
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
        '--window-size=1366,900',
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
        const send = (cdpMethod, params = {}, cmdTimeout = 15000) => new Promise((resolve, reject) => {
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

        /**
         * @param {string} expr
         * @param {number} [evalTimeout]
         * @returns {Promise<any>}
         */
        const evaluate = async (expr, evalTimeout = 20000) => {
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
         * @param {number} [waitMs]
         */
        const navigate = async (url, waitMs = 30000) => {
            /** @type {() => void} */
            let loadResolve = NOOP;
            const loadDone = new Promise((r) => { loadResolve = () => r(undefined); });
            loadWaiters.push(loadResolve);
            try {
                const navRes = await send('Page.navigate', { url }, waitMs);
                if (navRes?.errorText) {
                    throw new Error(`Navigation failed: ${navRes.errorText}`);
                }
                const deadline = Date.now() + waitMs;
                await Promise.race([
                    loadDone,
                    new Promise((r) => setTimeout(r, Math.max(2000, waitMs - 500))),
                ]);
                while (Date.now() < deadline) {
                    const st = await evaluate('document.readyState', 4000).catch(() => '');
                    if (st === 'complete' || st === 'interactive') break;
                    await new Promise((r) => setTimeout(r, 80));
                }
            } finally {
                loadWaiters = loadWaiters.filter((w) => w !== loadResolve);
            }
        };

        /**
         * @param {string} predicateExpr
         * @param {number} [waitTimeout]
         */
        const waitFor = async (predicateExpr, waitTimeout = 45000) => {
            const deadline = Date.now() + waitTimeout;
            const perPoll = Math.min(8000, Math.max(3000, Math.floor(waitTimeout / 3)));
            while (Date.now() < deadline) {
                try {
                    const ok = await evaluate(predicateExpr, perPoll);
                    if (ok) return true;
                } catch {}
                await new Promise((r) => setTimeout(r, 120));
            }
            throw new Error(`Timed out waiting for: ${predicateExpr}`);
        };

        return {
            send,
            evaluate,
            navigate,
            waitFor,
            /**
             * @param {{
             *   width: number,
             *   height: number,
             *   deviceScaleFactor: number,
             *   mobile: boolean,
             *   hasTouch: boolean,
             *   maxTouchPoints?: number,
             *   cpuThrottleRate: number,
             *   userAgent: string,
             *   platform?: string,
             * }} profile
             */
            async applyEmulationProfile(profile) {
                await send('Emulation.setDeviceMetricsOverride', {
                    width: profile.width,
                    height: profile.height,
                    deviceScaleFactor: profile.deviceScaleFactor,
                    mobile: profile.mobile,
                    screenWidth: profile.width,
                    screenHeight: profile.height,
                });
                await send('Emulation.setTouchEmulationEnabled', {
                    enabled: profile.hasTouch,
                    maxTouchPoints: Math.max(1, profile.maxTouchPoints ?? (profile.hasTouch ? 5 : 1)),
                });
                await send('Emulation.setCPUThrottlingRate', {
                    rate: profile.cpuThrottleRate,
                });
                /** @type {Record<string, any>} */
                const uaParams = { userAgent: profile.userAgent };
                if (profile.platform) uaParams.platform = profile.platform;
                await send('Emulation.setUserAgentOverride', uaParams);
            },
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
 * Raw HTTP client preserving compressed wire bytes and exact headers without auto-decompression.
 * @param {{ port: number, reqPath: string, method?: string, headers?: Record<string, string>, body?: string }} opts
 * @returns {Promise<{ statusCode: number, headers: import('node:http').IncomingHttpHeaders, body: Buffer }>}
 */
function rawHttpRequest({ port, reqPath, method = 'GET', headers = {}, body = '' }) {
    return new Promise((resolve, reject) => {
        const req = http.request({
            host: '127.0.0.1',
            port,
            path: reqPath,
            method,
            headers,
        }, (res) => {
            /** @type {Buffer[]} */
            const chunks = [];
            res.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
            res.on('end', () => resolve({
                statusCode: res.statusCode || 0,
                headers: res.headers,
                body: Buffer.concat(chunks),
            }));
            res.on('error', reject);
        });
        req.on('error', reject);
        if (body) req.write(body);
        req.end();
    });
}

/**
 * @param {string} type
 * @param {Buffer} payload
 * @returns {Buffer}
 */
function makePngChunk(type, payload) {
    const typeBuf = Buffer.from(type, 'ascii');
    const lenBuf = Buffer.alloc(4);
    lenBuf.writeUInt32BE(payload.length, 0);
    const crcInput = Buffer.concat([typeBuf, payload]);
    const crcVal = zlib.crc32(crcInput) >>> 0;
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crcVal, 0);
    return Buffer.concat([lenBuf, typeBuf, payload, crcBuf]);
}

/**
 * Deterministic 8-bit indexed PNG generator for /img-proxy and inline Base64 fixtures.
 * @param {number} width
 * @param {number} height
 * @param {number} seed
 * @param {number} noisyRows
 * @returns {Buffer}
 */
function encodeIndexedPng(width, height, seed, noisyRows) {
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(width, 0);
    ihdr.writeUInt32BE(height, 4);
    ihdr[8] = 8;
    ihdr[9] = 3;
    ihdr[10] = 0;
    ihdr[11] = 0;
    ihdr[12] = 0;

    const plte = Buffer.alloc(256 * 3);
    for (let i = 0; i < 256; i++) {
        plte[i * 3] = (i * 7 + seed * 19) & 0xff;
        plte[i * 3 + 1] = (i * 13 + seed * 37) & 0xff;
        plte[i * 3 + 2] = (i * 23 + seed * 53) & 0xff;
    }

    const rowStride = width + 1;
    const raw = Buffer.alloc(rowStride * height);
    let state = ((seed * 2654435761) ^ 0x9e3779b9) >>> 0;
    const cappedNoisy = Math.min(height, Math.max(1, noisyRows));
    for (let y = 0; y < cappedNoisy; y++) {
        const base = y * rowStride;
        raw[base] = 0;
        for (let x = 0; x < width; x++) {
            state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
            raw[base + 1 + x] = (state >>> 24) & 0xff;
        }
    }
    const smoothRow = Buffer.alloc(rowStride);
    smoothRow[0] = 0;
    for (let x = 0; x < width; x++) {
        smoothRow[1 + x] = (x + seed * 17) & 0xff;
    }
    for (let y = cappedNoisy; y < height; y++) {
        smoothRow.copy(raw, y * rowStride);
    }

    const idatData = zlib.deflateSync(raw, { level: 1 });
    return Buffer.concat([
        PNG_SIG,
        makePngChunk('IHDR', ihdr),
        makePngChunk('PLTE', plte),
        makePngChunk('IDAT', idatData),
        makePngChunk('IEND', Buffer.alloc(0)),
    ]);
}

/**
 * RFC-9649 compliant lossless VP8L WebP encoder for zero-npm-install image proxy execution.
 * @param {number} width
 * @param {number} height
 * @param {number} [seed]
 * @returns {Buffer}
 */
function encodeVp8lWebp(width, height, seed = 1) {
    const w = Math.max(1, Math.min(16384, Math.round(width)));
    const h = Math.max(1, Math.min(16384, Math.round(height)));
    const pixelCount = w * h;
    const out = Buffer.alloc(32 + Math.ceil(pixelCount / 8));
    out[0] = 0x2f;

    let bitPos = 8;
    const writeBits = (/** @type {number} */ value, /** @type {number} */ count) => {
        let v = value >>> 0;
        for (let i = 0; i < count; i++) {
            if ((v & 1) !== 0) out[bitPos >>> 3] |= 1 << (bitPos & 7);
            v >>>= 1;
            bitPos++;
        }
    };

    writeBits(w - 1, 14);
    writeBits(h - 1, 14);
    writeBits(0, 1);
    writeBits(0, 3);
    writeBits(0, 1);
    writeBits(0, 1);
    writeBits(0, 1);

    const g0 = (0x34 + seed * 11) & 0xff;
    const g1 = (0x8c + seed * 17) & 0xff;
    writeBits(1, 1);
    writeBits(1, 1);
    writeBits(1, 1);
    writeBits(g0, 8);
    writeBits(g1, 8);

    const rSym = (0x2a + seed * 23) & 0xff;
    const bSym = (0x5e + seed * 29) & 0xff;
    for (const sym of [rSym, bSym, 0xff]) {
        writeBits(1, 1);
        writeBits(0, 1);
        writeBits(1, 1);
        writeBits(sym, 8);
    }

    writeBits(1, 1);
    writeBits(0, 1);
    writeBits(0, 1);
    writeBits(0, 1);

    for (let i = 0; i < pixelCount; i++) {
        const bit = ((i + (i >>> 6) + seed) & 1) === 1 ? 1 : 0;
        if (bit) out[bitPos >>> 3] |= 1 << (bitPos & 7);
        bitPos++;
    }

    const payloadLen = Math.ceil(bitPos / 8);
    const vp8lPayload = out.subarray(0, payloadLen);
    const padLen = payloadLen & 1;
    const riffSize = 4 + 8 + payloadLen + padLen;
    const header = Buffer.alloc(20);
    header.write('RIFF', 0, 'ascii');
    header.writeUInt32LE(riffSize, 4);
    header.write('WEBP', 8, 'ascii');
    header.write('VP8L', 12, 'ascii');
    header.writeUInt32LE(payloadLen, 16);
    return padLen ? Buffer.concat([header, vp8lPayload, Buffer.from([0])]) : Buffer.concat([header, vp8lPayload]);
}

function createPureNodeJimpAdapter() {
    return {
        /** @param {Buffer} buf */
        async read(buf) {
            if (!Buffer.isBuffer(buf) || buf.length < 24 || buf.subarray(0, 8).compare(PNG_SIG) !== 0) {
                throw new Error('Pure-Node adapter expects a valid PNG buffer');
            }
            const origWidth = buf.readUInt32BE(16);
            const origHeight = buf.readUInt32BE(20);
            const seed = (buf[24] ^ buf[buf.length - 13] ^ origWidth) & 0xff;
            return {
                bitmap: { width: origWidth, height: origHeight, data: Buffer.alloc(4) },
                /** @param {{ w: number }} opts */
                resize({ w }) {
                    const targetW = Math.max(1, Math.round(Number(w) || origWidth));
                    const targetH = Math.max(1, Math.round(origHeight * (targetW / origWidth)));
                    this.bitmap.width = targetW;
                    this.bitmap.height = targetH;
                    return this;
                },
                /** @param {string} mime */
                async getBuffer(mime) {
                    if (mime !== 'image/webp') {
                        throw new Error(`Unsupported output mime: ${mime}`);
                    }
                    return encodeVp8lWebp(this.bitmap.width, this.bitmap.height, seed);
                },
            };
        },
    };
}

/**
 * Extracts a brace-balanced block from patched JS source without using eval/Function.
 * @param {string} src
 * @param {string} startNeedle
 * @returns {string}
 */
function extractBalancedBlock(src, startNeedle) {
    const start = src.indexOf(startNeedle);
    if (start < 0) throw new Error(`Unable to find "${startNeedle}" in patched source`);
    const braceStart = src.indexOf('{', start);
    if (braceStart < 0) throw new Error(`Unable to find opening brace for "${startNeedle}"`);
    let depth = 0;
    let quote = '';
    for (let i = braceStart; i < src.length; i++) {
        const ch = src[i];
        if (quote) {
            if (ch === '\\') { i++; continue; }
            if (ch === quote) quote = '';
            continue;
        }
        if (ch === "'" || ch === '"' || ch === '`') {
            quote = ch;
            continue;
        }
        if (ch === '/' && src[i + 1] === '/') {
            const nl = src.indexOf('\n', i);
            i = nl === -1 ? src.length : nl;
            continue;
        }
        if (ch === '/' && src[i + 1] === '*') {
            const end = src.indexOf('*/', i + 2);
            i = end === -1 ? src.length : end + 1;
            continue;
        }
        if (ch === '{') depth++;
        else if (ch === '}') {
            depth--;
            if (depth === 0) return src.slice(start, i + 1);
        }
    }
    throw new Error(`Unbalanced braces for "${startNeedle}"`);
}

/**
 * Builds 120 realistic V2 character cards with heavy description, first_mes,
 * character_book, and creator_notes containing <style> + data:image payloads.
 */
function buildSyntheticCharacterCards() {
    const styleBanner = `<style type="text/css">.card-banner{background:url(data:image/png;base64,${'A'.repeat(1600)});backdrop-filter:blur(12px);}</style>`;
    const loreBody = 'Ancient archive chronicle detailing guilds, trade routes, and faction diplomacy. '.repeat(12);
    const descBody = 'Detailed character dossier with personality traits, speech register, and backstory arcs. '.repeat(64);
    const firstMesBody = 'Opening roleplay scene setting lighting, weather, and interactive dialogue cues. '.repeat(32);
    const cards = [];
    for (let i = 0; i < CARD_COUNT; i++) {
        const id = String(i + 1).padStart(3, '0');
        const notes = `${styleBanner}<div class="note"><b>Card ${id}</b></div> data:image/webp;base64,${'B'.repeat(768)} Creator guidance note for scenario pacing and lorebook links. `.repeat(2);
        const bookEntries = [];
        for (let e = 0; e < 8; e++) {
            bookEntries.push({
                id: e,
                keys: [`lore_${id}_${e}`, `faction_${e}`],
                content: `${loreBody} [card=${id}, entry=${e}]`,
            });
        }
        cards.push({
            name: `Character_${id}`,
            avatar: `Character_${id}.png`,
            chat: `Character_${id} - 2026-01-01`,
            fav: i % 5 === 0,
            tags: ['fantasy', i % 2 === 0 ? 'rpg' : 'sci-fi'],
            date_added: 1700000000000 + i * 1000,
            create_date: '2026-01-01T00:00:00.000Z',
            date_last_chat: 1700050000000 + i * 1000,
            chat_size: 4096 + i * 64,
            data_size: 24000,
            creator_notes: notes,
            description: `${descBody} [id=${id}]`,
            first_mes: `${firstMesBody} [id=${id}]`,
            json_data: `{"card":"${id}"}`,
            data: {
                name: `Character_${id}`,
                character_version: '2.0',
                creator: 'BenchSuite',
                creator_notes: notes,
                tags: ['fantasy', i % 2 === 0 ? 'rpg' : 'sci-fi'],
                character_book: { entries: bookEntries },
                extensions: {
                    fav: i % 5 === 0,
                    world: `World_${id}`,
                },
            },
        });
    }
    return cards;
}

/**
 * Shallow-character projection matching SillyTavern's toShallow() contract.
 * @param {any} character
 */
function toShallowCharacter(character) {
    return {
        shallow: true,
        name: character.name,
        avatar: character.avatar,
        chat: character.chat,
        fav: character.fav,
        date_added: character.date_added,
        create_date: character.create_date,
        date_last_chat: character.date_last_chat,
        chat_size: character.chat_size,
        data_size: character.data_size,
        tags: character.tags,
        data: {
            name: character.data?.name ?? '',
            character_version: character.data?.character_version ?? '',
            creator: character.data?.creator ?? '',
            creator_notes: character.data?.creator_notes ?? '',
            tags: character.data?.tags ?? [],
            extensions: {
                fav: character.data?.extensions?.fav ?? false,
                world: character.data?.extensions?.world ?? '',
            },
        },
    };
}

/**
 * Reads a JSON request body safely.
 * @param {import('node:http').IncomingMessage} req
 * @returns {Promise<Record<string, any>>}
 */
function readJsonBody(req) {
    return new Promise((resolve) => {
        /** @type {Buffer[]} */
        const chunks = [];
        let settled = false;
        const finish = (/** @type {Record<string, any>} */ val) => {
            if (!settled) {
                settled = true;
                resolve(val);
            }
        };
        req.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
        req.on('end', () => {
            try {
                const text = Buffer.concat(chunks).toString('utf8').trim();
                finish(text ? JSON.parse(text) : {});
            } catch {
                finish({});
            }
        });
        req.on('error', () => finish({}));
    });
}

/**
 * Builds canonical 30-turn heavy chat fixture (URL images + inline Base64 DOM images +
 * 9 in-chat iframes + realistic RP swipes/MVU state) and canonical trailing-newline JSONL.
 */
function buildCanonicalChatFixture() {
    const base64DataUris = BASE64_IMAGE_TURNS.map((turnIdx, idx) => {
        const png = encodeIndexedPng(1600, 1200, 40 + idx, 18);
        return {
            turnIdx,
            dataUri: `data:image/png;base64,${png.toString('base64')}`,
            bytes: png.length,
        };
    });
    const base64ByTurn = new Map(base64DataUris.map((item) => [item.turnIdx, item.dataUri]));
    const chatImgByTurn = new Map(CHAT_IMAGE_TURNS.map((turnIdx, idx) => [turnIdx, `/user/images/scene-${idx}.png`]));
    const iframeSet = new Set(IFRAME_WIDGET_TURNS);

    const header = {
        user_name: 'BenchUser',
        character_name: 'Character_001',
        create_date: '2026-01-01@00h00m00s',
        chat_metadata: {
            integrity: 'bench-v14.3-integrity-001',
            custom_background: '/backgrounds/wallpaper-4k.png',
            mvu_schema_version: 2,
        },
    };

    const chat = [];
    for (let i = 0; i < CHAT_TURN_COUNT; i++) {
        const isUser = i % 2 === 0;
        const imgUrl = chatImgByTurn.get(i) || null;
        const b64Uri = base64ByTurn.get(i) || null;
        const hasIframe = iframeSet.has(i);
        const narrative = [
            `Turn ${i + 1}: The lantern flickers across the stone archway while rain taps steadily along the copper eaves.`,
            `Scene marker T${String(i + 1).padStart(2, '0')} tracks continuity across dialogue beats, faction standing, inventory deltas, and world state.`,
            'The guild courier checks the wax seal, updates the travel ledger, and compares notes with the harbour watch before stepping back into the courtyard.',
            'Every detail of the exchange remains anchored to prior chapters so prompt assembly stays deterministic across both desktop and LAN clients.',
        ].join(' ');
        const mesParts = [narrative];
        if (imgUrl) mesParts.push(`![scene-${i}](${imgUrl})`);
        if (hasIframe) mesParts.push(`[mvu-widget:turn=${i}]`);

        chat.push({
            name: isUser ? 'BenchUser' : 'Character_001',
            is_user: isUser,
            is_system: false,
            send_date: `2026-01-01 12:${String(Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}`,
            mes: mesParts.join('\n'),
            swipes: [
                mesParts.join('\n'),
                `${narrative} [alternate-draft-${i + 1}]`,
            ],
            swipe_id: 0,
            extra: {
                bench_turn: i,
                mvu_state: {
                    hp: Math.max(10, 100 - i),
                    stamina: Math.max(5, 80 - (i % 15)),
                    location: `Sector-${(i % 5) + 1}`,
                    turn_flag: `turn_${i}`,
                    active_quests: ['harbour_ledger', 'watchtower_relay', 'archive_seal'],
                },
            },
            variables: [
                {
                    stat_data: {
                        affinity: 50 + i,
                        gold: 100 + i * 5,
                        chapter: Math.floor(i / 10) + 1,
                        reputation: { guild: 12 + i, harbour: 8 + (i % 7) },
                    },
                },
            ],
            _benchRender: {
                imgUrl,
                b64Uri,
                hasIframe,
            },
        });
    }

    const pcSettings = {
        settingsJson: {
            power_user: {
                chat_truncation: 100,
                theme: 'DefaultTheme',
                blur_strength: 16,
            },
            disabledExtensions: ['third-party/pc-disabled-by-user'],
            extension_settings: {
                st_speedboost_pc_sentinel: 'intact-pc-profile',
                memory: { enabled: true },
                disabledExtensions: ['third-party/pc-disabled-by-user'],
            },
        },
        backgroundSettings: {
            url: '/backgrounds/wallpaper-4k.png',
        },
    };

    const canonicalJsonl = `${[
        JSON.stringify(header),
        ...chat.map((m) => {
            const { _benchRender: _ignored, ...copy } = m;
            return JSON.stringify(copy);
        }),
    ].join('\n')}\n`;

    return {
        header,
        chat,
        pcSettings,
        canonicalJsonl,
        canonicalJsonlBuf: Buffer.from(canonicalJsonl, 'utf8'),
        canonicalJsonlSha256: sha256Hex(canonicalJsonl),
    };
}

/**
 * Creates a patched temp ST sandbox inside os.tmpdir(), runs 8-point runSaveSafetyAudit(),
 * mounts real patched /api/characters/all, real /img-proxy, real registerV8HttpOptimizer (.wasm + static),
 * and writes canonical chat .jsonl for real streamNdjsonChatResponse.
 * @param {string} stDirOpt
 * @param {ReturnType<typeof buildCanonicalChatFixture>} chatFixture
 */
async function buildBenchSandbox(stDirOpt, chatFixture) {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'st-v143-ab-bench-'));
    try {
        const stRoot = path.join(tmpRoot, 'st');
        const userRoot = path.join(stRoot, 'data', 'default-user');
        const dirs = {
            root: userRoot,
            backgrounds: path.join(userRoot, 'backgrounds'),
            userImages: path.join(userRoot, 'user', 'images'),
            characters: path.join(userRoot, 'characters'),
            chats: path.join(userRoot, 'chats', 'Character_001'),
            avatars: path.join(userRoot, 'User Avatars'),
            backups: path.join(userRoot, 'backups'),
            protectedBackups: path.join(userRoot, 'backups', '_safety_protected'),
        };
        for (const d of [
            dirs.backgrounds,
            dirs.userImages,
            dirs.characters,
            dirs.chats,
            dirs.avatars,
            dirs.backups,
            dirs.protectedBackups,
            path.join(stRoot, 'src', 'endpoints'),
            path.join(stRoot, 'public', 'scripts', 'extensions', 'third-party', 'ST-SpeedBoost'),
            path.join(stRoot, 'data', '_cache'),
        ]) {
            fs.mkdirSync(d, { recursive: true });
        }

        const copyRepo = (/** @type {string} */ srcRel, /** @type {string} */ dstRel) => {
            fs.copyFileSync(path.join(ROOT_DIR, srcRel), path.join(stRoot, dstRel));
        };
        copyRepo('tests/fixtures/st-vanilla/src/endpoints/chats.js', 'src/endpoints/chats.js');
        copyRepo('tests/fixtures/st-vanilla/public/script.js', 'public/script.js');
        copyRepo('tests/fixtures/st-vanilla/src/endpoints/characters.js', 'src/endpoints/characters.js');
        copyRepo('templates/st-v8-chat-io.js', 'public/scripts/st-v8-chat-io.js');
        copyRepo('templates/st-lagfix-core.wasm', 'public/scripts/st-lagfix-core.wasm');
        copyRepo('extensions/ST-SpeedBoost/runtime-guards.js', 'public/scripts/extensions/third-party/ST-SpeedBoost/runtime-guards.js');

        fs.writeFileSync(
            path.join(stRoot, 'public', 'scripts', 'lan-mod-01.js'),
            `window.__BENCH_STATIC_JS__ = true;/* ${'x'.repeat(2048)} */\n`,
            'utf8',
        );
        fs.writeFileSync(path.join(stRoot, 'server.js'), '// sandbox ST server\n', 'utf8');
        fs.writeFileSync(
            path.join(stRoot, 'config.yaml'),
            'listen: false\nbackups:\n  common:\n    numberOfBackups: 50\n  chat:\n    maxTotalBackups: -1\n',
            'utf8',
        );
        fs.writeFileSync(path.join(dirs.backups, 'chat_bench.jsonl'), '{"mes":"ok"}\n', 'utf8');
        fs.writeFileSync(path.join(dirs.protectedBackups, 'safety_chat_bench.jsonl'), '{"mes":"safe"}\n', 'utf8');

        const chatJsonlPath = path.join(dirs.chats, 'bench.jsonl');
        fs.writeFileSync(chatJsonlPath, chatFixture.canonicalJsonlBuf);

        const chatBackup = new BackupSession(stRoot, 'default-user', ['patch_chats_buffer', 'patch_characters_cache']);
        const srvPatchRes = await patchChatsBufferServer({ stPath: stRoot, backup: chatBackup });
        const cliPatchRes = await patchChatsBufferClient({ stPath: stRoot, backup: chatBackup, incompatibleFiles: [] });
        /** @type {any[]} */
        const charsPatchResults = [];
        /** @type {any[]} */
        const charsPatchIncomp = [];
        await applyPngAndCharsPatches({
            stPath: stRoot,
            selected: new Set(['patch_characters_cache']),
            backup: chatBackup,
            results: charsPatchResults,
            incompatibleFiles: charsPatchIncomp,
        });
        if (srvPatchRes.status === 'failed' || cliPatchRes.status === 'failed' || charsPatchIncomp.length > 0) {
            throw new Error(`Sandbox patch failure: srv=${srvPatchRes.status} cli=${cliPatchRes.status} charsIncomp=${JSON.stringify(charsPatchIncomp)}`);
        }

        const saveSafetyAudit = await runSaveSafetyAudit(stRoot, 'default-user');

        const patchedCharsSrc = fs.readFileSync(path.join(stRoot, 'src', 'endpoints', 'characters.js'), 'utf8');
        const helpersStart = patchedCharsSrc.indexOf('// [ST-LagFix v6.0.0] _stCharAllBufCacheV6');
        const slimBlock = extractBalancedBlock(patchedCharsSrc, 'function _stSlimThinCharacter(');
        const slimEnd = patchedCharsSrc.indexOf(slimBlock) + slimBlock.length;
        if (helpersStart < 0 || slimEnd <= helpersStart) {
            throw new Error('Failed to locate patched _stSlimThinCharacter helpers in characters.js');
        }
        const helpersCode = patchedCharsSrc.slice(helpersStart, slimEnd);
        const bulkCode = extractBalancedBlock(patchedCharsSrc, 'async function _stLoadCharsAllBulkV13(');
        const routeBlock = extractBalancedBlock(patchedCharsSrc, "router.post('/all',");

        const charsRunnerPath = path.join(tmpRoot, 'bench-chars-all-runner.mjs');
        fs.writeFileSync(
            charsRunnerPath,
            [
                'export function createPatchedCharsAllRoute({ fs, router, useShallowCharacters, toShallow, processCharacter, stSqliteStore }) {',
                helpersCode,
                bulkCode,
                `${routeBlock});`,
                '    return { cache: _stCharAllRespCache, invalidate: _stInvalidateCharAllCache };',
                '}',
                '',
            ].join('\n'),
            'utf8',
        );
        const charsRunnerMod = await import(pathToFileURL(charsRunnerPath).href);

        const cards = buildSyntheticCharacterCards();
        const cardsByFile = new Map(cards.map((c) => [c.avatar, c]));
        const cardFiles = cards.map((c) => c.avatar);
        const primaryCardSha256 = sha256Hex(JSON.stringify(cards[0]));

        /** @type {((req: any, res: any) => Promise<any>) | null} */
        let charsAllHandler = null;
        const charsRouter = {
            post(/** @type {string} */ routePath, /** @type {any} */ fn) {
                if (routePath === '/all') charsAllHandler = fn;
            },
        };
        const charsRouteState = charsRunnerMod.createPatchedCharsAllRoute({
            fs: {
                statSync: () => ({ mtimeMs: 1700000000000 }),
                readdirSync: () => cardFiles,
            },
            router: charsRouter,
            useShallowCharacters: false,
            toShallow: toShallowCharacter,
            processCharacter: async (/** @type {string} */ file, /** @type {any} */ _dirs, /** @type {{ shallow: boolean }} */ { shallow }) => {
                const full = cardsByFile.get(file);
                if (!full) return {};
                return shallow ? toShallowCharacter(full) : full;
            },
            stSqliteStore: { available: false },
        });
        if (typeof charsAllHandler !== 'function') {
            throw new Error('Patched /api/characters/all route failed to register');
        }
        const boundCharsAllHandler = /** @type {(req: any, res: any) => Promise<any>} */ (charsAllHandler);

        /** @type {Array<(req: any, res: any, next: () => void) => any>} */
        const httpEngineMiddlewares = [];
        registerV8HttpOptimizer(
            {
                get() {},
                use(/** @type {(req: any, res: any, next: () => void) => any} */ fn) {
                    httpEngineMiddlewares.push(fn);
                },
            },
            { serverDirectory: stRoot },
        );
        const httpEngineStaticMiddleware = httpEngineMiddlewares[httpEngineMiddlewares.length - 1];
        if (typeof httpEngineStaticMiddleware !== 'function') {
            throw new Error('registerV8HttpOptimizer did not register static middleware');
        }

        const sourceWasmBuf = fs.readFileSync(path.join(stRoot, 'public', 'scripts', 'st-lagfix-core.wasm'));
        const sourceWasmSha256 = sha256Hex(sourceWasmBuf);

        /** @type {Array<{ rel: string, abs: string, sha256: string }>} */
        const origDiskImages = [];
        const bg4kBuf = encodeIndexedPng(2160, 2880, 7, 144);
        const bg4kPath = path.join(dirs.backgrounds, 'wallpaper-4k.png');
        fs.writeFileSync(bg4kPath, bg4kBuf);
        origDiskImages.push({ rel: 'backgrounds/wallpaper-4k.png', abs: bg4kPath, sha256: sha256Hex(bg4kBuf) });

        /** @type {Map<string, Buffer>} */
        const chatImageBufs = new Map();
        for (let i = 0; i < CHAT_IMAGE_TURNS.length; i++) {
            const fname = `scene-${i}.png`;
            const buf = encodeIndexedPng(2048, 1536, 17 + i * 3, 132);
            const abs = path.join(dirs.userImages, fname);
            fs.writeFileSync(abs, buf);
            chatImageBufs.set(fname, buf);
            origDiskImages.push({ rel: `user/images/${fname}`, abs, sha256: sha256Hex(buf) });
        }

        let jimpSource = 'pure-node-vp8l';
        const fallbackJimp = createPureNodeJimpAdapter();
        const stJimpLoader = stDirOpt ? createLazyJimpLoader(stDirOpt) : null;
        const jimpLoader = async () => {
            if (stJimpLoader) {
                try {
                    const realJimp = await stJimpLoader();
                    if (realJimp && typeof realJimp.read === 'function') {
                        jimpSource = 'st-bundled-jimp';
                        return realJimp;
                    }
                } catch {}
            }
            return fallbackJimp;
        };

        /** @type {{ get: Map<string, any>, post: Map<string, any> }} */
        const pluginRoutes = { get: new Map(), post: new Map() };
        await initServerPlugin(
            {
                get: (/** @type {string} */ p, /** @type {any} */ fn) => pluginRoutes.get.set(p, fn),
                post: (/** @type {string} */ p, /** @type {any} */ fn) => pluginRoutes.post.set(p, fn),
            },
            {
                serverDirectory: stRoot,
                publicRoot: path.join(stRoot, 'public'),
                telemetryPath: path.join(stRoot, 'data', '_cache', 'telemetry.json'),
                dataRoot: path.join(stRoot, 'data'),
                userDirs: dirs,
                enableUserAccounts: false,
                jimpLoader,
            },
        );

        const verifyOriginalImagesIntact = () => origDiskImages.every((item) => {
            try {
                return sha256Hex(fs.readFileSync(item.abs)) === item.sha256;
            } catch {
                return false;
            }
        });

        return {
            tmpRoot,
            stRoot,
            dirs,
            cards,
            cardsByFile,
            primaryCardSha256,
            charsAllHandler: boundCharsAllHandler,
            charsRouteState,
            httpEngineStaticMiddleware,
            sourceWasmBuf,
            sourceWasmSha256,
            chatJsonlPath,
            chatJsonlBytes: chatFixture.canonicalJsonlBuf.length,
            chatJsonlSha256: chatFixture.canonicalJsonlSha256,
            bg4kBuf,
            chatImageBufs,
            pluginRoutes,
            saveSafetyAudit,
            origDiskImagesCount: origDiskImages.length,
            verifyOriginalImagesIntact,
            getJimpSource: () => jimpSource,
        };
    } catch (err) {
        try {
            fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 3, retryDelay: 150 });
        } catch {}
        throw err;
    }
}

/**
 * @returns {string}
 */
function buildBenchHtml() {
    return [
        '<!DOCTYPE html>',
        '<html lang="en">',
        '<head>',
        '  <meta charset="utf-8">',
        '  <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1">',
        '  <title>ST-LagFix v14.3 Android LAN A/B Harness</title>',
        '  <style>',
        '    * { box-sizing: border-box; }',
        '    html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; background: #0b1020; color: #e2e8f0; font: 13px/1.45 system-ui, sans-serif; }',
        '    #bg1 { position: fixed; inset: 0; z-index: 0; background-size: cover; background-position: center; backdrop-filter: blur(18px); -webkit-backdrop-filter: blur(18px); }',
        '    #sheld { position: relative; z-index: 1; display: flex; flex-direction: column; width: 100%; height: 100vh; margin: 0 auto; background: rgba(15, 23, 42, 0.72); backdrop-filter: blur(16px); -webkit-backdrop-filter: blur(16px); box-shadow: 0 12px 32px rgba(0,0,0,0.65); }',
        '    #top-bar { height: 42px; flex: 0 0 42px; display: flex; align-items: center; justify-content: space-between; padding: 0 10px; background: rgba(15, 23, 42, 0.86); }',
        '    #chat { flex: 1 1 auto; overflow-y: auto; padding: 8px; display: flex; flex-direction: column; gap: 10px; -webkit-overflow-scrolling: touch; }',
        '    #form_sheld { flex: 0 0 68px; padding: 6px 8px; background: rgba(15, 23, 42, 0.9); }',
        '    #send_textarea { width: 100%; height: 52px; resize: none; }',
        '    .mes { padding: 8px; border-radius: 8px; background: rgba(30, 41, 59, 0.82); border: 1px solid rgba(148, 163, 184, 0.22); }',
        '    .mes_block { display: flex; flex-direction: column; gap: 6px; }',
        '    .mes_text p { margin: 0 0 6px 0; }',
        '    .mes_text img { display: block; max-width: 100%; height: auto; border-radius: 6px; }',
        '    .mes-meta-grid { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 4px; }',
        '    .mes-chip { display: inline-flex; align-items: center; gap: 3px; padding: 2px 5px; border-radius: 4px; background: rgba(51, 65, 85, 0.75); font-size: 11px; }',
        '    .TH-render { width: 100%; min-height: 150px; margin-top: 6px; }',
        '    .TH-render iframe { width: 100%; height: 150px; border: 1px solid rgba(148, 163, 184, 0.3); border-radius: 6px; background: #111827; }',
        '    #th-scripts-host { position: fixed; width: 0; height: 0; overflow: hidden; opacity: 0; pointer-events: none; }',
        '  </style>',
        '  <link rel="stylesheet" href="/ext/style.css">',
        '</head>',
        '<body>',
        '  <div id="bg1"></div>',
        '  <div id="th-scripts-host">',
        '    <iframe id="TH-script--mvu-runtime" name="TH-script--mvu-runtime" srcdoc="<!doctype html><html><body><script>window.__thMvuAlive=true;</script></body></html>"></iframe>',
        '    <iframe id="TH-script--helper-core" name="TH-script--helper-core" srcdoc="<!doctype html><html><body><script>window.__thHelperAlive=true;</script></body></html>"></iframe>',
        '  </div>',
        '  <div id="sheld">',
        '    <div id="top-bar"><span id="bench_status">booting</span></div>',
        '    <div id="chat"></div>',
        '    <div id="form_sheld"><form id="send_form"><textarea id="send_textarea"></textarea></form></div>',
        '  </div>',
        '  <script type="module" src="/bench-client.js"></script>',
        '</body>',
        '</html>',
        '',
    ].join('\n');
}

/**
 * Browser-side ESM harness served at /bench-client.js for Profile 1 & Profile 2 A/B trials.
 * @returns {string}
 */
function buildBenchClientJs() {
    return `
import {
    applyIosThinClientGlobals,
    detectClientProfile,
    initIosThinClient,
    IOS_RECOVERY_STORAGE_KEY,
} from '/ext/ios-thin-client.js';
import { createChatViewportController } from '/ext/chat-viewport.js';
import { installRootScrollLockGuard } from '/ext/runtime-guards.js';
import { computeDecodedImgMB, probeDomAndCardStats } from '/ext/browser-doctor.js';
import { installChatMediaBlobLru, resolveMediaLruLimits } from '/tpl/st-v8-media-lru.js';
import { createWiRegexCacheController } from '/tpl/st-v8-wi-engine.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const nextRaf = () => new Promise((r) => requestAnimationFrame(r));

const params = new URLSearchParams(location.search);
const profileId = params.get('profile') || 'android_4gb_chrome';
const variant = params.get('variant') === 'B' ? 'B' : 'A';
const trialIdx = Number.parseInt(params.get('trial') || '0', 10) || 0;
const isFirefoxLowRam = profileId === 'firefox_android_lowram';
const lanLoc = { hostname: '${LAN_EMULATED_HOST}' };

try {
    Object.defineProperty(navigator, 'deviceMemory', {
        configurable: true,
        get: () => (isFirefoxLowRam ? undefined : 4),
    });
} catch {}

if (isFirefoxLowRam) {
    try {
        Object.defineProperty(performance, 'memory', {
            configurable: true,
            get: () => undefined,
        });
    } catch {}
}

class BenchVisualViewport extends EventTarget {
    constructor(initialHeight) {
        super();
        this.height = initialHeight;
        this.width = window.innerWidth;
        this.scale = 1;
        this.offsetTop = 0;
        this.offsetLeft = 0;
    }
}

const fakeVv = new BenchVisualViewport(window.innerHeight);
try {
    Object.defineProperty(window, 'visualViewport', {
        configurable: true,
        get: () => fakeVv,
    });
} catch {}

function extractBgUrl(rawBg) {
    const m = String(rawBg || '').match(/^url\\(\\s*(?:"([^"]*)"|'([^']*)'|([^)]+))\\s*\\)$/i);
    return m ? String(m[1] ?? m[2] ?? m[3] ?? '').trim() : '';
}

function makeIframeSrcdoc(turnIdx) {
    const rows = Array.from({ length: 6 }, (_, r) => '<li><span>Stat_' + turnIdx + '_' + r + '</span><b>' + (50 + turnIdx + r) + '</b></li>').join('');
    return '<!doctype html><html><body style="margin:0;padding:8px;background:#0f172a;color:#e2e8f0;font:12px system-ui">'
        + '<section data-turn="' + turnIdx + '"><h4>MVU Status Turn #' + (turnIdx + 1) + '</h4><ul>' + rows + '</ul></section>'
        + '</body></html>';
}

function buildMessageEl(turn, idx, isLast) {
    const mes = document.createElement('div');
    mes.className = isLast ? 'mes last_mes' : 'mes';
    mes.setAttribute('mesid', String(idx));

    const block = document.createElement('div');
    block.className = 'mes_block';

    const header = document.createElement('div');
    header.className = 'mes_name';
    header.textContent = turn.name + ' #' + (idx + 1);
    block.appendChild(header);

    const text = document.createElement('div');
    text.className = 'mes_text';

    for (let p = 0; p < 4; p++) {
        const para = document.createElement('p');
        const lead = document.createElement('span');
        lead.className = 'mes-lead';
        lead.textContent = '[' + (idx + 1) + '.' + (p + 1) + '] ';
        const body = document.createElement('span');
        body.textContent = turn.mes.slice(0, 140);
        para.appendChild(lead);
        para.appendChild(body);
        text.appendChild(para);
    }

    const grid = document.createElement('div');
    grid.className = 'mes-meta-grid';
    for (let c = 0; c < 42; c++) {
        const chip = document.createElement('span');
        chip.className = 'mes-chip';
        const k = document.createElement('em');
        k.textContent = 'k' + c;
        const v = document.createElement('b');
        v.textContent = String((idx + 1) * (c + 1));
        chip.appendChild(k);
        chip.appendChild(v);
        grid.appendChild(chip);
    }
    text.appendChild(grid);

    const renderMeta = turn._benchRender || {};
    if (renderMeta.imgUrl) {
        const img = document.createElement('img');
        img.className = 'mes_img';
        img.src = renderMeta.imgUrl;
        img.alt = 'scene-' + idx;
        text.appendChild(img);
    }
    if (renderMeta.b64Uri) {
        const img = document.createElement('img');
        img.className = 'inline_b64';
        img.src = renderMeta.b64Uri;
        img.alt = 'inline-' + idx;
        text.appendChild(img);
    }
    if (renderMeta.hasIframe) {
        const wrap = document.createElement('div');
        wrap.className = 'TH-render';
        const iframe = document.createElement('iframe');
        iframe.id = 'chat-widget-' + idx;
        iframe.setAttribute('srcdoc', makeIframeSrcdoc(idx));
        wrap.appendChild(iframe);
        text.appendChild(wrap);
    }

    block.appendChild(text);
    mes.appendChild(block);
    return mes;
}

/**
 * Reproduces exact pre-v14.3 (v14.2.0) root scroll lock guard that only exempted iOS.
 */
function installLegacyV142RootScrollLockGuard(prefs, targetWindow, targetDocument) {
    const clientProfile = detectClientProfile(targetWindow, targetWindow?.navigator, targetWindow?.location);
    const isIosKeyboardOpen = () => {
        const vv = targetWindow?.visualViewport;
        const ih = Number(targetWindow?.innerHeight) || 0;
        return Boolean(vv && Number.isFinite(vv.height) && ih > 0 && vv.height < (ih - 100));
    };
    const syncRootClasses = () => {
        const docEl = targetDocument.documentElement;
        const body = targetDocument.body;
        if (docEl?.classList) {
            const disabled = prefs?.v9CompatMode === true
                || Boolean(docEl.classList.contains?.('st-v9-compat'))
                || clientProfile.isIOS;
            const allowClip = !disabled && !Boolean(body?.classList?.contains?.('scrollY'));
            if (Boolean(docEl.classList.contains?.('st-root-scroll-clip')) !== allowClip) {
                docEl.classList.toggle('st-root-scroll-clip', allowClip);
            }
        }
    };
    syncRootClasses();
    const onScroll = () => {
        syncRootClasses();
        if (prefs?.v9CompatMode === true) return;
        if (clientProfile.isIOS && isIosKeyboardOpen()) return;
        const docEl = targetDocument.documentElement;
        const body = targetDocument.body;
        if (docEl?.classList?.contains?.('st-v9-compat')) return;
        if (body?.classList?.contains?.('scrollY')) return;
        if (docEl && docEl.scrollTop !== 0) docEl.scrollTop = 0;
        if (body && body.scrollTop !== 0) body.scrollTop = 0;
    };
    targetWindow.addEventListener('scroll', onScroll, { passive: true });
    return {
        installed: true,
        destroy() { targetWindow.removeEventListener('scroll', onScroll); },
    };
}

/**
 * Reproduces exact v14.2.0 tier resolution (no Android LAN Standard, no undefined-deviceMemory Ultra).
 */
function resolveLegacyV142Tier(profile) {
    const legacyLowRam = (profile.isPhoneIOS && ((profile.minScreenDim > 0 && profile.minScreenDim <= 375) || profile.dpr <= 2))
        || (profile.isAndroid && profile.deviceMemory > 0 && profile.deviceMemory <= 3);
    if (legacyLowRam) return 'ultra';
    if (profile.isIOS) return 'standard';
    return 'off';
}

async function waitForConnectedImages(timeoutMs = 5000) {
    const enforceDownscale = variant === 'B';
    const maxDim = isFirefoxLowRam ? 768 : 1024;
    const deadline = performance.now() + timeoutMs;
    while (performance.now() < deadline) {
        const imgs = Array.from(document.querySelectorAll('#chat img'));
        let pending = false;
        for (const img of imgs) {
            if (!img.isConnected) continue;
            const src = img.getAttribute('src') || '';
            if (!src) continue;
            if (!img.complete || img.naturalWidth === 0) {
                pending = true;
                break;
            }
            if (enforceDownscale && img.dataset?.stV8BlobKey && (img.naturalWidth > maxDim || img.naturalHeight > maxDim)) {
                pending = true;
                break;
            }
        }
        if (!pending) return;
        await sleep(50);
    }
}

async function waitForScrollIdle(timeoutMs = 3500) {
    const deadline = performance.now() + timeoutMs;
    while (performance.now() < deadline) {
        if (!window.__ST_IS_SCROLLING__ && !window.__ST_HEAVY_SCROLL_BUSY__) {
            return;
        }
        await sleep(40);
    }
}

async function smoothScrollTo(chatEl, targetTop, frames) {
    const startTop = chatEl.scrollTop;
    for (let i = 1; i <= frames; i++) {
        const frac = i / frames;
        await new Promise((resolve) => requestAnimationFrame(() => {
            chatEl.scrollTop = Math.round(startTop + (targetTop - startTop) * frac);
            resolve();
        }));
    }
}

async function runTrial() {
    localStorage.clear();
    const fixtureRes = await fetch('/api/bench-fixture', { cache: 'no-store' });
    const fixture = await fixtureRes.json();

    let saveSettingsCalls = 0;
    const settingsJson = structuredClone(fixture.pcSettings.settingsJson);
    const powerUserSettings = settingsJson.power_user;
    const extensionSettings = settingsJson.extension_settings;
    const backgroundSettings = structuredClone(fixture.pcSettings.backgroundSettings);
    const chatData = fixture.chat.map((m) => structuredClone(m));

    const stListeners = new Map();
    const eventSource = {
        on(ev, fn) {
            if (!stListeners.has(ev)) stListeners.set(ev, new Set());
            stListeners.get(ev).add(fn);
        },
        off(ev, fn) { stListeners.get(ev)?.delete(fn); },
        emit(ev, ...args) {
            for (const fn of Array.from(stListeners.get(ev) || [])) fn(...args);
        },
    };
    const eventTypes = { CHAT_LOADED: 'chat_loaded', CHAT_CHANGED: 'chat_changed', MESSAGE_SENT: 'message_sent' };

    const ctx = {
        chatId: 'bench-chat-v143-' + profileId,
        characterId: 0,
        characters: [{ avatar: 'Character_001.png' }],
        chat: chatData,
        powerUserSettings,
        extensionSettings,
        saveSettingsDebounced() { saveSettingsCalls++; },
        eventSource,
        eventTypes,
    };
    window.SillyTavern = { getContext: () => ctx };

    const prefs = {
        iosThinClient: 'auto',
        displayImageProxy: 'auto',
        contentVisibility: true,
        lazyIframes: true,
        offscreenDehydration: true,
        ultraLiteMode: false,
        v9CompatMode: false,
        pauseAnimOnScroll: false,
    };
    const stats = { deferredIframes: 0, restoredIframes: 0 };

    // 1. Thin-client tier resolution (A = v14.2.0 rule -> 'off'; B = real v14.3.0 initIosThinClient)
    const detectedProfile = detectClientProfile(window, navigator, lanLoc);
    let activeTier = 'off';
    let thinActive = false;
    let thinCtrl = null;
    if (variant === 'B') {
        thinCtrl = initIosThinClient({
            getPrefs: () => prefs,
            setPrefs: (next) => { Object.assign(prefs, next); },
            loc: lanLoc,
        });
        activeTier = thinCtrl.tier;
        thinActive = thinCtrl.active === true;
    } else {
        activeTier = resolveLegacyV142Tier(detectedProfile);
        thinActive = activeTier !== 'off';
        applyIosThinClientGlobals(activeTier, document);
    }

    // 2. Real WI regex cache cap verification
    const wiCtrl = createWiRegexCacheController({
        parseRegexFromString: (raw) => {
            const m = String(raw).match(/^\\/(.+)\\/([a-z]*)$/i);
            return m ? new RegExp(m[1], m[2]) : null;
        },
        escapeRegex: (s) => String(s).replace(/[.*+?^\\$\\{\\}()|[\\]\\\\]/g, '\\\\$&'),
        loadWorldInfo: async () => null,
    });
    globalThis.__ST_WI_REGEX_CACHE__ = wiCtrl.api;
    window.dispatchEvent(new Event('st-wi-cache-ready'));
    for (let k = 0; k < 1600; k++) {
        wiCtrl.getCachedWholeWordRegex('bench_lore_key_' + k);
    }
    const wiCacheStats = wiCtrl.api.getStats();

    // 3. Real patched /api/characters/all + /api/characters/get full-card click verification
    const wantThinHeader = globalThis.__ST_IOS_THIN_CLIENT__ === true;
    const charsAllResp = await fetch('/api/characters/all', {
        method: 'POST',
        headers: wantThinHeader
            ? { 'Content-Type': 'application/json', 'X-ST-Thin-Chars': '1' }
            : { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
        cache: 'no-store',
    });
    const charsAllText = await charsAllResp.text();
    const charsAllBytes = new TextEncoder().encode(charsAllText).byteLength;
    const charsList = JSON.parse(charsAllText);
    const firstCardPreview = charsList[0] || null;
    const thinNotesStripped = Boolean(
        firstCardPreview
        && !/<style/i.test(String(firstCardPreview.data?.creator_notes || ''))
        && !/data:image\\//i.test(String(firstCardPreview.data?.creator_notes || '')),
    );

    let activeCard = firstCardPreview;
    if (wantThinHeader || firstCardPreview?.shallow) {
        const fullCardResp = await fetch('/api/characters/get', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ avatar_url: 'Character_001.png' }),
            cache: 'no-store',
        });
        activeCard = await fullCardResp.json();
    }
    ctx.characters = [activeCard];

    // 4. Root scroll lock guard (A = legacy v14.2.0 iOS-only exemption; B = real v14.3.0 runtime-guards.js)
    const scrollLockGuard = variant === 'B'
        ? installRootScrollLockGuard(prefs)
        : installLegacyV142RootScrollLockGuard(prefs, window, document);
    const hasRootScrollClip = document.documentElement.classList.contains('st-root-scroll-clip');

    // 5. Chat viewport + MediaBlobLru + #bg1 + 30 heavy turns
    const viewport = createChatViewportController({ prefs, stats });
    viewport.installChatScrollHoverLock();
    viewport.installChatMediaLazyObserver();
    viewport.syncLazyIframeObservers();
    installChatMediaBlobLru({ eventSource: ctx.eventSource, event_types: ctx.eventTypes });
    const mediaLruLimits = resolveMediaLruLimits();

    const bg1 = document.getElementById('bg1');
    bg1.style.backgroundImage = 'url("/backgrounds/wallpaper-4k.png")';
    await nextRaf();
    await nextRaf();

    const chatEl = document.getElementById('chat');
    const frag = document.createDocumentFragment();
    for (let i = 0; i < chatData.length; i++) {
        frag.appendChild(buildMessageEl(chatData[i], i, i === chatData.length - 1));
    }
    viewport.applyLazyChatMedia(frag, { prefs });
    chatEl.appendChild(frag);
    viewport.syncRecentChatMessages();
    viewport.syncChatMesViewportObserver();
    viewport.syncLazyIframeObservers();

    await nextRaf();
    chatEl.scrollTop = Math.max(0, chatEl.scrollHeight - chatEl.clientHeight);
    await sleep(250);

    // 6. Scroll sweep across all 30 turns (bottom -> top -> middle -> bottom)
    const maxScroll = Math.max(0, chatEl.scrollHeight - chatEl.clientHeight);
    await smoothScrollTo(chatEl, 0, 14);
    await waitForScrollIdle(3500);
    await sleep(280);

    await smoothScrollTo(chatEl, Math.round(maxScroll * 0.5), 12);
    await waitForScrollIdle(3500);
    await sleep(280);

    await smoothScrollTo(chatEl, maxScroll, 14);
    await waitForScrollIdle(4000);
    await sleep(950);
    await waitForConnectedImages(5000);

    const thrashBefore = stats.deferredIframes + stats.restoredIframes;
    await sleep(450);
    const thrashAfter = stats.deferredIframes + stats.restoredIframes;
    const iframeThrashDelta = thrashAfter - thrashBefore;

    // Scroll-back rehydration verification on dehydrated earlier turn
    const targetMes = chatEl.querySelector('.mes[mesid="${SCROLL_BACK_IFRAME_TURN}"]');
    const wasDehydratedBeforeScrollBack = Boolean(targetMes && targetMes.dataset?.stDehydrated === '1');
    let scrollBackRestored = false;
    let scrollBackActiveIframes = -1;
    if (targetMes) {
        targetMes.scrollIntoView({ block: 'center', behavior: 'instant' });
        chatEl.dispatchEvent(new Event('scroll'));
        await waitForScrollIdle(4000);
        await sleep(750);
        const restoredText = targetMes.querySelector('.mes_text')?.textContent || '';
        const restoredFrame = document.getElementById('chat-widget-${SCROLL_BACK_IFRAME_TURN}');
        const framesDuringScrollBack = Array.from(document.querySelectorAll('#chat .mes iframe'));
        scrollBackActiveIframes = framesDuringScrollBack.filter((f) => f.dataset?.stLazyDeferred !== '1').length;
        scrollBackRestored = Boolean(
            targetMes.dataset?.stDehydrated !== '1'
            && restoredText.includes('Turn ${SCROLL_BACK_IFRAME_TURN + 1}:')
            && restoredFrame,
        );
    }

    // Return to bottom for final steady-state VRAM / DOM / iframe measurements
    const finalMaxScroll = Math.max(0, chatEl.scrollHeight - chatEl.clientHeight);
    await smoothScrollTo(chatEl, finalMaxScroll, 12);
    await waitForScrollIdle(4000);
    await sleep(950);
    await waitForConnectedImages(5000);
    await nextRaf();

    const activeBgUrl = extractBgUrl(bg1.style.backgroundImage);
    const bgMeasure = await new Promise((resolve) => {
        if (!activeBgUrl) return resolve({ width: 0, height: 0, decodedMB: 0, url: '' });
        const probe = new Image();
        const done = () => {
            const w = Number(probe.naturalWidth) || 0;
            const h = Number(probe.naturalHeight) || 0;
            const mb = w > 0 && h > 0 ? Math.round(((w * h * 4) / (1024 * 1024)) * 100) / 100 : 0;
            resolve({ width: w, height: h, decodedMB: mb, url: activeBgUrl });
        };
        probe.addEventListener('load', done, { once: true });
        probe.addEventListener('error', done, { once: true });
        probe.src = activeBgUrl;
    });

    const connectedChatImgs = Array.from(document.querySelectorAll('#chat img'));
    const maxProxiedChatImgWidth = connectedChatImgs
        .filter((im) => String(im.getAttribute('src') || '').includes('/img-proxy'))
        .reduce((mx, im) => Math.max(mx, Number(im.naturalWidth) || 0), 0);
    const maxInlineBase64ImgWidth = connectedChatImgs
        .filter((im) => Boolean(im.dataset?.stV8BlobKey))
        .reduce((mx, im) => Math.max(mx, Number(im.naturalWidth) || 0), 0);

    const domStats = probeDomAndCardStats(document, window);
    const chatDomNodes = chatEl.getElementsByTagName('*').length;
    const decodedDomImgMB = computeDecodedImgMB(document);
    const inChatFrames = Array.from(document.querySelectorAll('#chat .mes iframe'));
    const inChatIframeDeferred = inChatFrames.filter((f) => f.dataset?.stLazyDeferred === '1').length;
    const inChatIframeActive = inChatFrames.length - inChatIframeDeferred;

    const outsideThIds = ${JSON.stringify(OUTSIDE_TH_IFRAME_IDS)};
    let outsideThIframesLive = 0;
    for (const id of outsideThIds) {
        const el = document.getElementById(id);
        const ok = Boolean(
            el
            && el.dataset?.stLazyDeferred !== '1'
            && el.getAttribute('src') !== 'about:blank'
            && typeof el.getAttribute('srcdoc') === 'string'
            && el.getAttribute('srcdoc').length > 20,
        );
        if (ok) outsideThIframesLive++;
    }

    // 7. Android virtual keyboard scrollTop=0 clamp check & --st-vv-height check
    const sendTa = document.getElementById('send_textarea');
    const prevHtmlOverflow = document.documentElement.style.overflowY;
    const prevBodyOverflow = document.body.style.overflowY;
    const prevBodyMinHeight = document.body.style.minHeight;
    document.documentElement.style.overflowY = 'auto';
    document.body.style.overflowY = 'auto';
    document.body.style.minHeight = '1800px';

    sendTa.focus();
    const kbHeight = Math.max(240, window.innerHeight - 320);
    fakeVv.height = kbHeight;
    fakeVv.dispatchEvent(new Event('resize'));
    await nextRaf();
    await nextRaf();
    const vvHeightVar = document.documentElement.style.getPropertyValue('--st-vv-height').trim();

    let keyboardScrollClamps = 0;
    let keyboardScrollAttempts = 0;
    for (let k = 0; k < 3; k++) {
        document.documentElement.scrollTop = 180;
        const beforeTop = document.documentElement.scrollTop;
        if (beforeTop > 0) {
            keyboardScrollAttempts++;
            window.dispatchEvent(new Event('scroll'));
            if (document.documentElement.scrollTop === 0) {
                keyboardScrollClamps++;
            }
        }
    }

    document.documentElement.scrollTop = 0;
    fakeVv.height = window.innerHeight;
    fakeVv.dispatchEvent(new Event('resize'));
    sendTa.blur();
    document.documentElement.style.overflowY = prevHtmlOverflow;
    document.body.style.overflowY = prevBodyOverflow;
    document.body.style.minHeight = prevBodyMinHeight;
    scrollLockGuard?.destroy?.();

    // 8. pagehide #send_textarea draft recovery test
    const expectedDraft = 'Android LAN draft recovery check — turn 30 (' + profileId + ':' + variant + ':' + trialIdx + ')';
    localStorage.removeItem(IOS_RECOVERY_STORAGE_KEY);
    sendTa.value = expectedDraft;
    sendTa.dispatchEvent(new Event('input', { bubbles: true }));
    window.dispatchEvent(new Event('pagehide'));
    const savedRecoveryRaw = localStorage.getItem(IOS_RECOVERY_STORAGE_KEY);
    const draftSavedOnPagehide = Boolean(savedRecoveryRaw && savedRecoveryRaw.includes(expectedDraft));

    sendTa.value = '';
    eventSource.emit(eventTypes.CHAT_LOADED);
    const draftRecovered = sendTa.value === expectedDraft;

    let draftClearedOnSend = false;
    if (draftRecovered) {
        eventSource.emit(eventTypes.MESSAGE_SENT);
        draftClearedOnSend = localStorage.getItem(IOS_RECOVERY_STORAGE_KEY) === null;
    }

    // 9. Prompt parity assembly & .jsonl serialization
    const promptPayload = JSON.stringify({
        model: 'bench-parity-v143',
        character: {
            name: activeCard.name,
            description: activeCard.description,
            first_mes: activeCard.first_mes,
            character_book: activeCard.data?.character_book || null,
        },
        messages: ctx.chat.map((m) => ({
            role: m.is_user ? 'user' : 'assistant',
            name: m.name,
            content: m.mes,
            mvu: m.extra?.mvu_state || null,
        })),
    });
    const serializedJsonl = [
        JSON.stringify(fixture.header),
        ...ctx.chat.map((m) => {
            const copy = { ...m };
            delete copy._benchRender;
            return JSON.stringify(copy);
        }),
    ].join('\\n') + '\\n';

    document.getElementById('bench_status').textContent = 'ready:' + profileId + ':' + variant + ':' + trialIdx;
    window.__BENCH_V143_RESULT__ = {
        profileId,
        variant,
        trialIdx,
        detectedProfile,
        tier: activeTier,
        thinActive,
        localChatTruncation: Number(globalThis.__ST_LOCAL_CHAT_TRUNCATION__) || 0,
        effectiveInitialTurns: Number(globalThis.__ST_LOCAL_CHAT_TRUNCATION__) || chatData.length,
        perfMemoryHidden: performance.memory === undefined,
        deviceMemoryRaw: navigator.deviceMemory ?? null,
        charsAllBytes,
        charsAllCount: Array.isArray(charsList) ? charsList.length : 0,
        thinHeaderSent: wantThinHeader,
        thinNotesStripped,
        activeCardJson: JSON.stringify(activeCard),
        wiCacheStats,
        mediaLruLimits,
        bgMeasure,
        maxProxiedChatImgWidth,
        maxInlineBase64ImgWidth,
        decodedDomImgMB,
        totalDecodedImgMB: Math.round((decodedDomImgMB + (Number(bgMeasure.decodedMB) || 0)) * 100) / 100,
        chatDomNodes,
        totalDomNodes: domStats.domCount,
        dehydratedMesCount: domStats.dehydratedMesCount,
        wasDehydratedBeforeScrollBack,
        scrollBackRestored,
        scrollBackActiveIframes,
        inChatIframeTotal: inChatFrames.length,
        inChatIframeActive,
        inChatIframeDeferred,
        outsideThIframesTotal: outsideThIds.length,
        outsideThIframesLive,
        iframeThrashDelta,
        hasRootScrollClip,
        vvHeightVar,
        expectedKbHeightPx: Math.round(kbHeight) + 'px',
        keyboardScrollAttempts,
        keyboardScrollClamps,
        draftSavedOnPagehide,
        draftRecovered,
        draftClearedOnSend,
        promptPayload,
        serializedJsonl,
        settingsAfter: settingsJson,
        backgroundSettingsAfter: backgroundSettings,
        saveSettingsCalls,
    };
}

runTrial().catch((err) => {
    window.__BENCH_V143_ERROR__ = String(err?.stack || err?.message || err);
});
`;
}

/**
 * Browser HTML page for zero-regression matrix checks (PC Desktop, iPad, Local 8 GB Android Termux).
 * @returns {string}
 */
function buildRegressionCheckHtml() {
    return [
        '<!DOCTYPE html>',
        '<html lang="en">',
        '<head>',
        '  <meta charset="utf-8">',
        '  <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1">',
        '  <title>ST-LagFix v14.3 Zero-Regression Matrix Check</title>',
        '  <style>',
        '    html, body { margin: 0; padding: 0; width: 100%; height: 100%; }',
        '  </style>',
        '  <link rel="stylesheet" href="/ext/style.css">',
        '</head>',
        '<body>',
        '  <div id="chat"><div class="mes" mesid="0"><div class="mes_text">hello</div></div></div>',
        '  <textarea id="send_textarea"></textarea>',
        '  <script type="module">',
        '    import { detectClientProfile, initIosThinClient, IOS_RECOVERY_STORAGE_KEY } from "/ext/ios-thin-client.js";',
        '    import { shouldEnableDisplayImageProxy } from "/ext/chat-viewport.js";',
        '    import { installRootScrollLockGuard } from "/ext/runtime-guards.js";',
        '    const nextRaf = () => new Promise((r) => requestAnimationFrame(r));',
        '    (async () => {',
        '      try {',
        '        localStorage.clear();',
        '        const q = new URLSearchParams(location.search);',
        '        const mode = q.get("mode") || "desktop";',
        '        if (mode === "desktop") {',
        '          try { Object.defineProperty(navigator, "deviceMemory", { configurable: true, get: () => 8 }); } catch {}',
        '        } else if (mode === "ipad") {',
        '          try { Object.defineProperty(navigator, "platform", { configurable: true, get: () => "MacIntel" }); } catch {}',
        '          try { Object.defineProperty(navigator, "maxTouchPoints", { configurable: true, get: () => 5 }); } catch {}',
        '          try { Object.defineProperty(navigator, "deviceMemory", { configurable: true, get: () => undefined }); } catch {}',
        '          try { Object.defineProperty(performance, "memory", { configurable: true, get: () => undefined }); } catch {}',
        '        } else if (mode === "termux") {',
        '          try { Object.defineProperty(navigator, "deviceMemory", { configurable: true, get: () => 8 }); } catch {}',
        '        }',
        '        const stListeners = new Map();',
        '        const eventSource = {',
        '          on(ev, fn) { if (!stListeners.has(ev)) stListeners.set(ev, new Set()); stListeners.get(ev).add(fn); },',
        '          off(ev, fn) { stListeners.get(ev)?.delete(fn); },',
        '          emit(ev, ...args) { for (const fn of Array.from(stListeners.get(ev) || [])) fn(...args); },',
        '        };',
        '        const eventTypes = { CHAT_LOADED: "chat_loaded", MESSAGE_SENT: "message_sent" };',
        '        window.SillyTavern = {',
        '          getContext: () => ({',
        '            chatId: "reg-chat-" + mode,',
        '            characterId: 0,',
        '            characters: [{ avatar: "Character_001.png" }],',
        '            powerUserSettings: { chat_truncation: 100 },',
        '            extensionSettings: {},',
        '            eventSource,',
        '            eventTypes,',
        '          }),',
        '        };',
        '        const locOverride = mode === "ipad" ? { hostname: "' + LAN_EMULATED_HOST + '" } : undefined;',
        '        const profile = detectClientProfile(window, navigator, locOverride);',
        '        const thinCtrl = initIosThinClient({ getPrefs: () => ({ iosThinClient: "auto" }), loc: locOverride });',
        '        const guard = installRootScrollLockGuard({});',
        '        const hasRootScrollClip = document.documentElement.classList.contains("st-root-scroll-clip");',
        '        document.documentElement.style.overflowY = "auto";',
        '        document.body.style.overflowY = "auto";',
        '        document.body.style.minHeight = "3200px";',
        '        const ta = document.getElementById("send_textarea");',
        '        ta.focus();',
        '        let clamps = 0;',
        '        let attempts = 0;',
        '        for (let i = 0; i < 3; i++) {',
        '          document.documentElement.scrollTop = 180;',
        '          if (document.documentElement.scrollTop > 0) {',
        '            attempts++;',
        '            window.dispatchEvent(new Event("scroll"));',
        '            if (document.documentElement.scrollTop === 0) clamps++;',
        '          }',
        '        }',
        '        await nextRaf();',
        '        const draftText = "Termux local draft " + mode;',
        '        localStorage.removeItem(IOS_RECOVERY_STORAGE_KEY);',
        '        ta.value = draftText;',
        '        ta.dispatchEvent(new Event("input", { bubbles: true }));',
        '        window.dispatchEvent(new Event("pagehide"));',
        '        ta.value = "";',
        '        eventSource.emit(eventTypes.CHAT_LOADED);',
        '        const draftRecovered = ta.value === draftText;',
        '        guard.destroy();',
        '        let staticJsCc = "";',
        '        let staticWasmCc = "";',
        '        if (mode === "desktop") {',
        '          const rJs = await fetch("/scripts/lan-mod-01.js", { cache: "no-store" });',
        '          const rWasm = await fetch("/scripts/st-lagfix-core.wasm", { cache: "no-store" });',
        '          staticJsCc = rJs.headers.get("cache-control") || "";',
        '          staticWasmCc = rWasm.headers.get("cache-control") || "";',
        '        }',
        '        window.__BENCH_V143_REG_RESULT__ = {',
        '          mode,',
        '          profile,',
        '          tier: thinCtrl.tier,',
        '          active: thinCtrl.active,',
        '          hasJetsamClass: document.documentElement.classList.contains("st-ios-jetsam-guard"),',
        '          hasUltraClass: document.documentElement.classList.contains("st-ios-ultra-lite"),',
        '          hasRootScrollClip,',
        '          scrollAttempts: attempts,',
        '          scrollClamps: clamps,',
        '          draftRecovered,',
        '          displayProxyAuto: shouldEnableDisplayImageProxy("auto"),',
        '          staticJsCc,',
        '          staticWasmCc,',
        '        };',
        '      } catch (err) {',
        '        window.__BENCH_V143_REG_ERROR__ = String(err && err.stack || err);',
        '      }',
        '    })();',
        '  </script>',
        '</body>',
        '</html>',
        '',
    ].join('\n');
}

/**
 * Starts ephemeral 127.0.0.1:0 HTTP server wiring real browser modules, real patched
 * /api/characters/all, real /img-proxy, real registerV8HttpOptimizer, and real streamNdjsonChatResponse.
 * @param {Awaited<ReturnType<typeof buildBenchSandbox>>} sandbox
 * @param {ReturnType<typeof buildCanonicalChatFixture>} chatFixture
 */
async function startBenchHttpServer(sandbox, chatFixture) {
    const benchHtml = buildBenchHtml();
    const benchClientJs = buildBenchClientJs();
    const regHtml = buildRegressionCheckHtml();

    const fixtureJsonBuf = Buffer.from(JSON.stringify({
        header: chatFixture.header,
        chat: chatFixture.chat,
        pcSettings: chatFixture.pcSettings,
    }), 'utf8');

    const staticFiles = new Map([
        ['/ext/ios-thin-client.js', { abs: path.join(ROOT_DIR, 'extensions', 'ST-SpeedBoost', 'ios-thin-client.js'), ct: 'application/javascript; charset=utf-8' }],
        ['/ext/chat-viewport.js', { abs: path.join(ROOT_DIR, 'extensions', 'ST-SpeedBoost', 'chat-viewport.js'), ct: 'application/javascript; charset=utf-8' }],
        ['/ext/runtime-guards.js', { abs: path.join(ROOT_DIR, 'extensions', 'ST-SpeedBoost', 'runtime-guards.js'), ct: 'application/javascript; charset=utf-8' }],
        ['/ext/diagnostics-telemetry.js', { abs: path.join(ROOT_DIR, 'extensions', 'ST-SpeedBoost', 'diagnostics-telemetry.js'), ct: 'application/javascript; charset=utf-8' }],
        ['/ext/observer-coalescer.js', { abs: path.join(ROOT_DIR, 'extensions', 'ST-SpeedBoost', 'observer-coalescer.js'), ct: 'application/javascript; charset=utf-8' }],
        ['/ext/multitab-sync.js', { abs: path.join(ROOT_DIR, 'extensions', 'ST-SpeedBoost', 'multitab-sync.js'), ct: 'application/javascript; charset=utf-8' }],
        ['/ext/browser-doctor.js', { abs: path.join(ROOT_DIR, 'extensions', 'ST-SpeedBoost', 'browser-doctor.js'), ct: 'application/javascript; charset=utf-8' }],
        ['/ext/lag-doctor.js', { abs: path.join(ROOT_DIR, 'extensions', 'ST-SpeedBoost', 'lag-doctor.js'), ct: 'application/javascript; charset=utf-8' }],
        ['/ext/style.css', { abs: path.join(ROOT_DIR, 'extensions', 'ST-SpeedBoost', 'style.css'), ct: 'text/css; charset=utf-8' }],
        ['/tpl/st-v8-media-lru.js', { abs: path.join(ROOT_DIR, 'templates', 'st-v8-media-lru.js'), ct: 'application/javascript; charset=utf-8' }],
        ['/tpl/st-v8-wi-engine.js', { abs: path.join(ROOT_DIR, 'templates', 'st-v8-wi-engine.js'), ct: 'application/javascript; charset=utf-8' }],
        ['/tpl/st-v12-wasm-bridge.js', { abs: path.join(ROOT_DIR, 'templates', 'st-v12-wasm-bridge.js'), ct: 'application/javascript; charset=utf-8' }],
        ['/tpl/st-v10-plugin-client.js', { abs: path.join(ROOT_DIR, 'templates', 'st-v10-plugin-client.js'), ct: 'application/javascript; charset=utf-8' }],
    ]);

    /**
     * @param {any} handler
     * @param {import('node:http').IncomingMessage} req
     * @param {import('node:http').ServerResponse} res
     * @param {URL} parsedUrl
     * @param {Record<string, any>} [bodyObj]
     */
    const runExpressLikeRoute = async (handler, req, res, parsedUrl, bodyObj = {}) => {
        /** @type {Record<string, string>} */
        const query = {};
        for (const [k, v] of parsedUrl.searchParams.entries()) query[k] = v;
        const fakeReq = {
            method: req.method || 'GET',
            query,
            body: bodyObj,
            headers: req.headers,
            socket: req.socket,
            user: {
                profile: { handle: 'default-user', admin: true },
                directories: sandbox.dirs,
            },
        };
        let statusCode = 200;
        const fakeRes = {
            get statusCode() { return statusCode; },
            set statusCode(code) { statusCode = code; },
            setHeader(/** @type {string} */ k, /** @type {string | number} */ v) { res.setHeader(k, v); },
            getHeader(/** @type {string} */ k) { return res.getHeader(k); },
            status(/** @type {number} */ code) { statusCode = code; return this; },
            sendStatus(/** @type {number} */ code) { res.statusCode = code; res.end(); return this; },
            json(/** @type {any} */ obj) {
                const buf = Buffer.from(JSON.stringify(obj), 'utf8');
                res.statusCode = statusCode;
                res.setHeader('Content-Type', 'application/json; charset=utf-8');
                res.setHeader('Content-Length', buf.length);
                res.end(buf);
                return this;
            },
            send(/** @type {any} */ payload) {
                const buf = Buffer.isBuffer(payload)
                    ? payload
                    : (typeof payload === 'string' ? Buffer.from(payload, 'utf8') : Buffer.from(JSON.stringify(payload), 'utf8'));
                res.statusCode = statusCode;
                if (!res.getHeader('Content-Type')) {
                    res.setHeader('Content-Type', 'application/json; charset=utf-8');
                }
                res.setHeader('Content-Length', buf.length);
                res.end(buf);
                return this;
            },
            end(/** @type {Buffer | string | undefined} */ body) {
                const buf = body === undefined || body === null
                    ? Buffer.alloc(0)
                    : (Buffer.isBuffer(body) ? body : Buffer.from(String(body), 'utf8'));
                res.statusCode = statusCode;
                res.setHeader('Content-Length', buf.length);
                res.end(buf);
                return this;
            },
        };
        await handler(fakeReq, fakeRes);
    };

    const server = http.createServer(async (req, res) => {
        try {
            const parsedUrl = new URL(req.url || '/', 'http://127.0.0.1');
            const pathname = parsedUrl.pathname;

            if (pathname === '/bench') {
                res.statusCode = 200;
                res.setHeader('Content-Type', 'text/html; charset=utf-8');
                res.setHeader('Cache-Control', 'no-store');
                res.end(benchHtml);
                return;
            }
            if (pathname === '/bench-client.js') {
                res.statusCode = 200;
                res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
                res.setHeader('Cache-Control', 'no-store');
                res.end(benchClientJs);
                return;
            }
            if (pathname === '/bench-regression') {
                res.statusCode = 200;
                res.setHeader('Content-Type', 'text/html; charset=utf-8');
                res.setHeader('Cache-Control', 'no-store');
                res.end(regHtml);
                return;
            }
            if (pathname === '/api/bench-fixture') {
                res.statusCode = 200;
                res.setHeader('Content-Type', 'application/json; charset=utf-8');
                res.setHeader('Cache-Control', 'no-store');
                res.end(fixtureJsonBuf);
                return;
            }

            if (pathname === '/api/characters/all' && req.method === 'POST') {
                const bodyObj = await readJsonBody(req);
                await runExpressLikeRoute(sandbox.charsAllHandler, req, res, parsedUrl, bodyObj);
                return;
            }

            if (pathname === '/api/characters/get' && req.method === 'POST') {
                const bodyObj = await readJsonBody(req);
                const card = sandbox.cardsByFile.get(String(bodyObj.avatar_url || 'Character_001.png'));
                if (!card) {
                    res.statusCode = 404;
                    res.end('Not found');
                    return;
                }
                const buf = Buffer.from(JSON.stringify(card), 'utf8');
                res.statusCode = 200;
                res.setHeader('Content-Type', 'application/json; charset=utf-8');
                res.setHeader('Cache-Control', 'no-store');
                res.setHeader('Content-Length', buf.length);
                res.end(buf);
                return;
            }

            if (pathname === '/api/chats/bench-ndjson') {
                const disableZstd = parsedUrl.searchParams.get('variant') === 'A';
                await streamNdjsonChatResponse(res, sandbox.chatJsonlPath, sandbox.chatJsonlBytes, {
                    request: req,
                    disableZstd,
                });
                return;
            }

            // Reproduces pre-v14.3 express.static fallback for .wasm (uncached, uncompressed)
            if (pathname === '/bench-v142-wasm/st-lagfix-core.wasm') {
                res.statusCode = 200;
                res.setHeader('Content-Type', 'application/wasm');
                res.setHeader('Cache-Control', 'public, max-age=0');
                res.setHeader('Content-Length', sandbox.sourceWasmBuf.length);
                res.end(sandbox.sourceWasmBuf);
                return;
            }

            // Real v14.3 registerV8HttpOptimizer static middleware (/scripts/st-lagfix-core.wasm, /scripts/lan-mod-01.js)
            if (pathname === '/scripts/st-lagfix-core.wasm' || pathname === '/scripts/lan-mod-01.js') {
                const adapterReq = {
                    method: req.method || 'GET',
                    originalUrl: req.url || '/',
                    url: req.url || '/',
                    path: pathname,
                    headers: req.headers,
                    socket: req.socket,
                };
                const adapterRes = {
                    get statusCode() { return res.statusCode; },
                    set statusCode(code) { res.statusCode = code; },
                    setHeader(/** @type {string} */ k, /** @type {string | number} */ v) { res.setHeader(k, v); },
                    getHeader(/** @type {string} */ k) { return res.getHeader(k); },
                    vary(/** @type {string} */ field) {
                        const prev = String(res.getHeader('Vary') || '');
                        if (!prev) res.setHeader('Vary', String(field));
                        else if (!prev.toLowerCase().split(',').map((s) => s.trim()).includes(String(field).toLowerCase())) {
                            res.setHeader('Vary', `${prev}, ${field}`);
                        }
                    },
                    status(/** @type {number} */ code) { res.statusCode = code; return this; },
                    end(/** @type {Buffer | string | undefined} */ body) { res.end(body); return this; },
                };
                let passedNext = false;
                await sandbox.httpEngineStaticMiddleware(adapterReq, adapterRes, () => { passedNext = true; });
                if (!passedNext) return;
            }

            const staticEntry = staticFiles.get(pathname);
            if (staticEntry) {
                const body = fs.readFileSync(staticEntry.abs);
                res.statusCode = 200;
                res.setHeader('Content-Type', staticEntry.ct);
                res.setHeader('Cache-Control', 'no-store');
                res.end(body);
                return;
            }

            if (pathname === '/backgrounds/wallpaper-4k.png') {
                res.statusCode = 200;
                res.setHeader('Content-Type', 'image/png');
                res.setHeader('Cache-Control', 'private, max-age=3600');
                res.setHeader('Content-Length', sandbox.bg4kBuf.length);
                res.end(sandbox.bg4kBuf);
                return;
            }

            if (pathname.startsWith('/user/images/')) {
                const fname = pathname.slice('/user/images/'.length);
                const imgBuf = sandbox.chatImageBufs.get(fname);
                if (!imgBuf) {
                    res.statusCode = 404;
                    res.end('Not found');
                    return;
                }
                res.statusCode = 200;
                res.setHeader('Content-Type', 'image/png');
                res.setHeader('Cache-Control', 'private, max-age=3600');
                res.setHeader('Content-Length', imgBuf.length);
                res.end(imgBuf);
                return;
            }

            if (pathname === '/api/plugins/st-lagfix-server/img-proxy') {
                const handler = sandbox.pluginRoutes.get.get('/img-proxy');
                await runExpressLikeRoute(handler, req, res, parsedUrl);
                return;
            }

            if (pathname === '/api/plugins/st-lagfix-server/health') {
                const handler = sandbox.pluginRoutes.get.get('/health');
                await runExpressLikeRoute(handler, req, res, parsedUrl);
                return;
            }

            if (pathname === '/favicon.ico') {
                res.statusCode = 204;
                res.end();
                return;
            }

            res.statusCode = 404;
            res.end('Not found');
        } catch (err) {
            res.statusCode = 500;
            res.end(String(err?.message || err));
        }
    });

    await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', () => resolve(undefined));
    });
    const addr = server.address();
    const port = (addr && typeof addr === 'object') ? addr.port : 0;
    if (!port) throw new Error('Failed to bind ephemeral benchmark HTTP server');

    return {
        port,
        close: () => new Promise((resolve) => server.close(() => resolve(undefined))),
    };
}

/**
 * Measures raw HTTP wire transfer & byte-exact SHA-256 parity for Firefox Android gzip-only LAN client.
 * @param {{
 *   port: number,
 *   variant: 'A' | 'B',
 *   expectedChatSha256: string,
 *   expectedWasmSha256: string,
 * }} opts
 */
async function measureFirefoxLanTransport({ port, variant, expectedChatSha256, expectedWasmSha256 }) {
    const ndjsonRes = await rawHttpRequest({
        port,
        reqPath: `/api/chats/bench-ndjson?variant=${variant}`,
        headers: {
            Host: `${LAN_EMULATED_HOST}:8000`,
            'Accept-Encoding': 'gzip, deflate',
        },
    });
    const ndjsonEncoding = String(ndjsonRes.headers['content-encoding'] || '').toLowerCase();
    const ndjsonVary = String(ndjsonRes.headers.vary || '');
    const ndjsonDecoded = ndjsonEncoding === 'gzip' ? zlib.gunzipSync(ndjsonRes.body) : ndjsonRes.body;
    const ndjsonShaMatch = sha256Hex(ndjsonDecoded) === expectedChatSha256;

    const wasmPath = variant === 'B'
        ? '/scripts/st-lagfix-core.wasm?v=14.3.0'
        : '/bench-v142-wasm/st-lagfix-core.wasm?v=14.3.0';
    const wasmRes = await rawHttpRequest({
        port,
        reqPath: wasmPath,
        headers: {
            Host: `${LAN_EMULATED_HOST}:8000`,
            'X-Forwarded-For': LAN_CLIENT_IP,
            'Accept-Encoding': 'gzip, deflate',
        },
    });
    const wasmEncoding = String(wasmRes.headers['content-encoding'] || '').toLowerCase();
    const wasmContentType = String(wasmRes.headers['content-type'] || '').toLowerCase();
    const wasmCacheControl = String(wasmRes.headers['cache-control'] || '').toLowerCase();
    const wasmEtag = String(wasmRes.headers.etag || '');
    const wasmVary = String(wasmRes.headers.vary || '');
    const wasmDecoded = wasmEncoding === 'gzip' ? zlib.gunzipSync(wasmRes.body) : wasmRes.body;
    const wasmShaMatch = sha256Hex(wasmDecoded) === expectedWasmSha256;

    return {
        ndjsonStatus: ndjsonRes.statusCode,
        ndjsonWireBytes: ndjsonRes.body.length,
        ndjsonDecodedBytes: ndjsonDecoded.length,
        ndjsonEncoding,
        ndjsonVary,
        ndjsonShaMatch,
        wasmStatus: wasmRes.statusCode,
        wasmWireBytes: wasmRes.body.length,
        wasmDecodedBytes: wasmDecoded.length,
        wasmEncoding,
        wasmContentType,
        wasmCacheControl,
        wasmEtag,
        wasmVary,
        wasmShaMatch,
    };
}

/**
 * Executes a single isolated headless Chromium trial for Profile 1 or Profile 2.
 * @param {{
 *   findBrowserExecutable: () => string | null,
 *   server: Awaited<ReturnType<typeof startBenchHttpServer>>,
 *   sandbox: Awaited<ReturnType<typeof buildBenchSandbox>>,
 *   profile: typeof PROFILE_ANDROID_4GB_CHROME | typeof PROFILE_FIREFOX_ANDROID_LOWRAM,
 *   variant: 'A' | 'B',
 *   trialIdx: number,
 *   expectedSettingsSha: string,
 *   expectedBgSettingsSha: string,
 *   canonicalJsonlSha256: string,
 * }} opts
 */
async function runSingleAndroidTrial(opts) {
    const browser = await launchCdpSession({
        findBrowserExecutable: opts.findBrowserExecutable,
        timeoutMs: 25000,
    });
    try {
        await browser.applyEmulationProfile(opts.profile);
        browser.clearEvents();

        const benchUrl = `http://127.0.0.1:${opts.server.port}/bench?profile=${opts.profile.id}&variant=${opts.variant}&trial=${opts.trialIdx}`;
        await browser.navigate(benchUrl, 30000);
        await browser.waitFor('Boolean(window.__BENCH_V143_RESULT__ || window.__BENCH_V143_ERROR__)', 60000);

        const benchErr = await browser.evaluate('window.__BENCH_V143_ERROR__ || null', 5000);
        if (benchErr) {
            throw new Error(`Browser trial ${opts.profile.id}:${opts.variant}#${opts.trialIdx} error: ${benchErr}`);
        }
        const res = await browser.evaluate('window.__BENCH_V143_RESULT__', 15000);

        const transport = opts.profile.id === PROFILE_FIREFOX_ANDROID_LOWRAM.id
            ? await measureFirefoxLanTransport({
                port: opts.server.port,
                variant: opts.variant,
                expectedChatSha256: opts.sandbox.chatJsonlSha256,
                expectedWasmSha256: opts.sandbox.sourceWasmSha256,
            })
            : null;

        const events = browser.getEvents();
        const promptSha256 = sha256Hex(String(res.promptPayload || ''));
        const jsonlSha256 = sha256Hex(String(res.serializedJsonl || ''));
        const activeCardShaMatch = sha256Hex(String(res.activeCardJson || '')) === opts.sandbox.primaryCardSha256;
        const settingsAfterSha = sha256Hex(JSON.stringify(res.settingsAfter));
        const bgSettingsAfterSha = sha256Hex(JSON.stringify(res.backgroundSettingsAfter));

        return {
            profileId: opts.profile.id,
            variant: opts.variant,
            trialIdx: opts.trialIdx,
            detectedProfile: res.detectedProfile,
            tier: String(res.tier || ''),
            thinActive: Boolean(res.thinActive),
            localChatTruncation: Number(res.localChatTruncation) || 0,
            effectiveInitialTurns: Number(res.effectiveInitialTurns) || 0,
            perfMemoryHidden: Boolean(res.perfMemoryHidden),
            deviceMemoryRaw: res.deviceMemoryRaw,
            charsAllBytes: Number(res.charsAllBytes) || 0,
            charsAllCount: Number(res.charsAllCount) || 0,
            thinHeaderSent: Boolean(res.thinHeaderSent),
            thinNotesStripped: Boolean(res.thinNotesStripped),
            activeCardShaMatch,
            wiCacheStats: res.wiCacheStats,
            mediaLruLimits: res.mediaLruLimits,
            bgMeasure: res.bgMeasure,
            maxProxiedChatImgWidth: Number(res.maxProxiedChatImgWidth) || 0,
            maxInlineBase64ImgWidth: Number(res.maxInlineBase64ImgWidth) || 0,
            decodedDomImgMB: Number(res.decodedDomImgMB) || 0,
            totalDecodedImgMB: Number(res.totalDecodedImgMB) || 0,
            chatDomNodes: Number(res.chatDomNodes) || 0,
            totalDomNodes: Number(res.totalDomNodes) || 0,
            dehydratedMesCount: Number(res.dehydratedMesCount) || 0,
            wasDehydratedBeforeScrollBack: Boolean(res.wasDehydratedBeforeScrollBack),
            scrollBackRestored: Boolean(res.scrollBackRestored),
            scrollBackActiveIframes: Number(res.scrollBackActiveIframes),
            inChatIframeTotal: Number(res.inChatIframeTotal) || 0,
            inChatIframeActive: Number(res.inChatIframeActive) || 0,
            inChatIframeDeferred: Number(res.inChatIframeDeferred) || 0,
            outsideThIframesTotal: Number(res.outsideThIframesTotal) || 0,
            outsideThIframesLive: Number(res.outsideThIframesLive) || 0,
            iframeThrashDelta: Number(res.iframeThrashDelta) || 0,
            hasRootScrollClip: Boolean(res.hasRootScrollClip),
            vvHeightVar: String(res.vvHeightVar || ''),
            expectedKbHeightPx: String(res.expectedKbHeightPx || ''),
            keyboardScrollAttempts: Number(res.keyboardScrollAttempts) || 0,
            keyboardScrollClamps: Number(res.keyboardScrollClamps) || 0,
            draftSavedOnPagehide: Boolean(res.draftSavedOnPagehide),
            draftRecovered: Boolean(res.draftRecovered),
            draftClearedOnSend: Boolean(res.draftClearedOnSend),
            transport,
            promptSha256,
            jsonlSha256,
            chatSaveLossless: jsonlSha256 === opts.canonicalJsonlSha256,
            pcSettingsUntouched: settingsAfterSha === opts.expectedSettingsSha
                && bgSettingsAfterSha === opts.expectedBgSettingsSha
                && Number(res.saveSettingsCalls) === 0,
            fatalEvents: {
                jsExceptions: events.jsExceptions.length,
                httpErrors: events.httpErrors.length,
                loadFailures: events.loadFailures.length,
                details: {
                    jsExceptions: events.jsExceptions.slice(0, 5),
                    httpErrors: events.httpErrors.slice(0, 5),
                    loadFailures: events.loadFailures.slice(0, 5),
                },
            },
        };
    } finally {
        await browser.close();
    }
}

/**
 * Runs the 3 mandatory zero-regression profiles: PC Desktop, iPad, and Local 8 GB Android Termux.
 * @param {{ findBrowserExecutable: () => string | null, server: Awaited<ReturnType<typeof startBenchHttpServer>> }} opts
 */
async function runZeroRegressionMatrix({ findBrowserExecutable, server }) {
    /**
     * @param {'desktop' | 'ipad' | 'termux'} mode
     * @param {typeof PROFILE_DESKTOP_PC | typeof PROFILE_IPAD | typeof PROFILE_ANDROID_LOCAL_TERMUX} emu
     */
    const runOne = async (mode, emu) => {
        const browser = await launchCdpSession({ findBrowserExecutable, timeoutMs: 25000 });
        try {
            await browser.applyEmulationProfile(emu);
            browser.clearEvents();
            await browser.navigate(`http://127.0.0.1:${server.port}/bench-regression?mode=${mode}`, 20000);
            await browser.waitFor('Boolean(window.__BENCH_V143_REG_RESULT__ || window.__BENCH_V143_REG_ERROR__)', 20000);
            const err = await browser.evaluate('window.__BENCH_V143_REG_ERROR__ || null', 5000);
            if (err) throw new Error(`Regression check ${mode} error: ${err}`);
            const data = await browser.evaluate('window.__BENCH_V143_REG_RESULT__', 5000);
            const events = browser.getEvents();
            const zeroErrors = events.jsExceptions.length === 0
                && events.httpErrors.length === 0
                && events.loadFailures.length === 0;
            return { ...data, zeroErrors, events };
        } finally {
            await browser.close();
        }
    };

    const desktop = await runOne('desktop', PROFILE_DESKTOP_PC);
    const desktopPass = Boolean(
        desktop.tier === 'off'
        && desktop.active === false
        && desktop.hasJetsamClass === false
        && desktop.hasUltraClass === false
        && desktop.hasRootScrollClip === true
        && desktop.scrollAttempts === 3
        && desktop.scrollClamps === 3
        && desktop.displayProxyAuto === false
        && desktop.staticJsCc === 'no-cache'
        && desktop.staticWasmCc === 'no-cache'
        && desktop.zeroErrors,
    );

    const ipad = await runOne('ipad', PROFILE_IPAD);
    const ipadPass = Boolean(
        ipad.profile?.isIPad === true
        && ipad.profile?.isLowRamMobile === false
        && ipad.tier === 'standard'
        && ipad.active === true
        && ipad.hasJetsamClass === true
        && ipad.hasUltraClass === false
        && ipad.zeroErrors,
    );

    const termux = await runOne('termux', PROFILE_ANDROID_LOCAL_TERMUX);
    const termuxPass = Boolean(
        termux.profile?.isAndroid === true
        && termux.profile?.isLan === false
        && termux.profile?.deviceMemory === 8
        && termux.tier === 'off'
        && termux.active === false
        && termux.hasJetsamClass === false
        && termux.hasUltraClass === false
        && termux.hasRootScrollClip === false
        && termux.scrollAttempts === 3
        && termux.scrollClamps === 0
        && termux.draftRecovered === true
        && termux.zeroErrors,
    );

    return {
        desktop: { ...desktop, pass: desktopPass },
        ipad: { ...ipad, pass: ipadPass },
        termux: { ...termux, pass: termuxPass },
        allPass: desktopPass && ipadPass && termuxPass,
    };
}

/**
 * @param {Array<Awaited<ReturnType<typeof runSingleAndroidTrial>>>} runs
 */
function summarizeVariant(runs) {
    const pick = (/** @type {(r: any) => number} */ fn) => runs.map(fn);
    const hasTransport = Boolean(runs[0]?.transport);
    return {
        trials: runs.length,
        tier: runs[0]?.tier || '',
        localChatTruncation: runs[0]?.localChatTruncation || 0,
        effectiveInitialTurns: runs[0]?.effectiveInitialTurns || 0,
        charsAllBytesMedian: Math.round(computeMedian(pick((r) => r.charsAllBytes))),
        decodedImgMBMedian: round(computeMedian(pick((r) => r.totalDecodedImgMB)), 2),
        decodedImgMBP95: round(computeP95(pick((r) => r.totalDecodedImgMB)), 2),
        decodedDomImgMBMedian: round(computeMedian(pick((r) => r.decodedDomImgMB)), 2),
        bg1DecodedMBMedian: round(computeMedian(pick((r) => r.bgMeasure?.decodedMB || 0)), 2),
        bg1NaturalWidth: runs[0]?.bgMeasure?.width || 0,
        bg1NaturalHeight: runs[0]?.bgMeasure?.height || 0,
        maxProxiedChatImgWidth: Math.max(...pick((r) => r.maxProxiedChatImgWidth)),
        maxInlineBase64ImgWidth: Math.max(...pick((r) => r.maxInlineBase64ImgWidth)),
        inChatIframeActiveMedian: round(computeMedian(pick((r) => r.inChatIframeActive)), 2),
        inChatIframeActiveMax: Math.max(...pick((r) => r.inChatIframeActive)),
        outsideThIframesLiveMin: Math.min(...pick((r) => r.outsideThIframesLive)),
        chatDomNodesMedian: Math.round(computeMedian(pick((r) => r.chatDomNodes))),
        chatDomNodesP95: Math.round(computeP95(pick((r) => r.chatDomNodes))),
        chatDomNodesMax: Math.max(...pick((r) => r.chatDomNodes)),
        dehydratedMesMedian: Math.round(computeMedian(pick((r) => r.dehydratedMesCount))),
        keyboardScrollClampsMedian: Math.round(computeMedian(pick((r) => r.keyboardScrollClamps))),
        keyboardScrollClampsMax: Math.max(...pick((r) => r.keyboardScrollClamps)),
        keyboardScrollClampsMin: Math.min(...pick((r) => r.keyboardScrollClamps)),
        draftRecoveryRatePct: round((runs.filter((r) => r.draftRecovered).length / Math.max(1, runs.length)) * 100, 1),
        wiCacheLimit: runs[0]?.wiCacheStats?.limit ?? -1,
        wiCacheSizeMax: Math.max(...pick((r) => r.wiCacheStats?.size ?? 0)),
        mediaLruMaxEntries: runs[0]?.mediaLruLimits?.maxEntries ?? -1,
        mediaLruMaxDim: runs[0]?.mediaLruLimits?.maxDim ?? -1,
        ndjsonWireBytesMedian: hasTransport ? Math.round(computeMedian(pick((r) => r.transport.ndjsonWireBytes))) : 0,
        ndjsonEncoding: hasTransport ? (runs[0]?.transport?.ndjsonEncoding || 'identity') : '',
        wasmWireBytesMedian: hasTransport ? Math.round(computeMedian(pick((r) => r.transport.wasmWireBytes))) : 0,
        wasmEncoding: hasTransport ? (runs[0]?.transport?.wasmEncoding || 'identity') : '',
        wasmCacheControl: hasTransport ? (runs[0]?.transport?.wasmCacheControl || '') : '',
    };
}

/**
 * Runs 5 alternating A/B trials for a single Android LAN profile.
 * @param {{
 *   findBrowserExecutable: () => string | null,
 *   server: Awaited<ReturnType<typeof startBenchHttpServer>>,
 *   sandbox: Awaited<ReturnType<typeof buildBenchSandbox>>,
 *   profile: typeof PROFILE_ANDROID_4GB_CHROME | typeof PROFILE_FIREFOX_ANDROID_LOWRAM,
 *   trials: number,
 *   expectedSettingsSha: string,
 *   expectedBgSettingsSha: string,
 *   canonicalJsonlSha256: string,
 * }} opts
 */
async function runAlternatingProfileSuite(opts) {
    /** @type {Array<Awaited<ReturnType<typeof runSingleAndroidTrial>>>} */
    const runsA = [];
    /** @type {Array<Awaited<ReturnType<typeof runSingleAndroidTrial>>>} */
    const runsB = [];
    /** @type {Array<Record<string, any>>} */
    const trialPairs = [];

    console.log(
        `\nRunning ${opts.trials} alternating CDP trials — ${opts.profile.label} `
        + `(${opts.profile.width}x${opts.profile.height} @${opts.profile.deviceScaleFactor}x, `
        + `deviceMemory=${opts.profile.deviceMemory ?? 'undefined'}, ${opts.profile.cpuThrottleRate}x CPU)...`,
    );

    for (let t = 0; t < opts.trials; t++) {
        const order = /** @type {Array<'A' | 'B'>} */ (t % 2 === 0 ? ['A', 'B'] : ['B', 'A']);
        /** @type {Record<'A' | 'B', Awaited<ReturnType<typeof runSingleAndroidTrial>> | null>} */
        const pair = { A: null, B: null };

        for (const variant of order) {
            const run = await runSingleAndroidTrial({
                findBrowserExecutable: opts.findBrowserExecutable,
                server: opts.server,
                sandbox: opts.sandbox,
                profile: opts.profile,
                variant,
                trialIdx: t,
                expectedSettingsSha: opts.expectedSettingsSha,
                expectedBgSettingsSha: opts.expectedBgSettingsSha,
                canonicalJsonlSha256: opts.canonicalJsonlSha256,
            });
            pair[variant] = run;
            if (variant === 'A') runsA.push(run);
            else runsB.push(run);
        }

        const a = /** @type {Awaited<ReturnType<typeof runSingleAndroidTrial>>} */ (pair.A);
        const b = /** @type {Awaited<ReturnType<typeof runSingleAndroidTrial>>} */ (pair.B);
        const charsRed = pctReduction(a.charsAllBytes, b.charsAllBytes);
        const imgRed = pctReduction(a.totalDecodedImgMB, b.totalDecodedImgMB);
        const ndjsonRed = a.transport && b.transport
            ? pctReduction(a.transport.ndjsonWireBytes, b.transport.ndjsonWireBytes)
            : null;
        const wasmRed = a.transport && b.transport
            ? pctReduction(a.transport.wasmWireBytes, b.transport.wasmWireBytes)
            : null;
        const promptMatch = a.promptSha256 === b.promptSha256;

        trialPairs.push({
            trial: t + 1,
            order: order.join('->'),
            promptParitySha256Match: promptMatch,
            charsAllReductionPct: charsRed,
            decodedImgReductionPct: imgRed,
            ndjsonGzipReductionPct: ndjsonRed,
            wasmGzipReductionPct: wasmRed,
            kbClampsA: a.keyboardScrollClamps,
            kbClampsB: b.keyboardScrollClamps,
            draftRecoveredA: a.draftRecovered,
            draftRecoveredB: b.draftRecovered,
        });

        const transportSummary = ndjsonRed !== null && wasmRed !== null
            ? ` | NDJSON -${ndjsonRed}% (${b.transport?.ndjsonEncoding}) | wasm -${wasmRed}% (${b.transport?.wasmCacheControl})`
            : '';
        console.log(
            `  Trial ${t + 1}/${opts.trials} (${order.join('->')}): `
            + `tier ${a.tier}->${b.tier} | `
            + `chars ${(a.charsAllBytes / 1024).toFixed(0)}->${(b.charsAllBytes / 1024).toFixed(1)}KB (-${charsRed}%) | `
            + `VRAM ${a.totalDecodedImgMB}->${b.totalDecodedImgMB}MB (-${imgRed}%) | `
            + `iframe ${a.inChatIframeActive}->${b.inChatIframeActive} | `
            + `DOM ${a.chatDomNodes}->${b.chatDomNodes} | `
            + `kbClamp ${a.keyboardScrollClamps}->${b.keyboardScrollClamps} | `
            + `draft ${a.draftRecovered ? '1' : '0'}->${b.draftRecovered ? '1' : '0'}`
            + transportSummary,
        );
    }

    return {
        runsA,
        runsB,
        trialPairs,
        summaryA: summarizeVariant(runsA),
        summaryB: summarizeVariant(runsB),
    };
}

async function main() {
    const opts = parseArgs(process.argv);
    const findBrowserExecutable = await loadBrowserFinder();
    const chatFixture = buildCanonicalChatFixture();

    const expectedSettingsSha = sha256Hex(JSON.stringify(chatFixture.pcSettings.settingsJson));
    const expectedBgSettingsSha = sha256Hex(JSON.stringify(chatFixture.pcSettings.backgroundSettings));

    /** @type {Awaited<ReturnType<typeof buildBenchSandbox>> | null} */
    let sandbox = null;
    /** @type {Awaited<ReturnType<typeof startBenchHttpServer>> | null} */
    let server = null;

    try {
        sandbox = await buildBenchSandbox(opts.stDir, chatFixture);
        server = await startBenchHttpServer(sandbox, chatFixture);

        const p1 = await runAlternatingProfileSuite({
            findBrowserExecutable,
            server,
            sandbox,
            profile: PROFILE_ANDROID_4GB_CHROME,
            trials: opts.trials,
            expectedSettingsSha,
            expectedBgSettingsSha,
            canonicalJsonlSha256: chatFixture.canonicalJsonlSha256,
        });

        const p2 = await runAlternatingProfileSuite({
            findBrowserExecutable,
            server,
            sandbox,
            profile: PROFILE_FIREFOX_ANDROID_LOWRAM,
            trials: opts.trials,
            expectedSettingsSha,
            expectedBgSettingsSha,
            canonicalJsonlSha256: chatFixture.canonicalJsonlSha256,
        });

        const regressionMatrix = await runZeroRegressionMatrix({ findBrowserExecutable, server });
        const origDiskImagesIntact = sandbox.verifyOriginalImagesIntact();

        const p1CharsRed = pctReduction(p1.summaryA.charsAllBytesMedian, p1.summaryB.charsAllBytesMedian);
        const p1ImgRed = pctReduction(p1.summaryA.decodedImgMBMedian, p1.summaryB.decodedImgMBMedian);
        const p2CharsRed = pctReduction(p2.summaryA.charsAllBytesMedian, p2.summaryB.charsAllBytesMedian);
        const p2ImgRed = pctReduction(p2.summaryA.decodedImgMBMedian, p2.summaryB.decodedImgMBMedian);
        const p2NdjsonRed = pctReduction(p2.summaryA.ndjsonWireBytesMedian, p2.summaryB.ndjsonWireBytesMedian);
        const p2WasmRed = pctReduction(p2.summaryA.wasmWireBytesMedian, p2.summaryB.wasmWireBytesMedian);

        const allRuns = [...p1.runsA, ...p1.runsB, ...p2.runsA, ...p2.runsB];

        const p1TierAndBudgetPass = p1.runsA.every((r) => r.tier === 'off' && r.localChatTruncation === 0)
            && p1.runsB.every((r) => (
                r.tier === 'standard'
                && r.localChatTruncation === 16
                && r.inChatIframeActive <= GATES.maxActiveIframesAndroid4Gb
                && r.scrollBackActiveIframes <= GATES.maxActiveIframesAndroid4Gb
                && r.scrollBackRestored === true
                && r.outsideThIframesLive === OUTSIDE_TH_IFRAME_IDS.length
                && r.iframeThrashDelta === 0
                && r.chatDomNodes <= GATES.maxChatDomAndroid4Gb
                && r.bgMeasure.width <= PROFILE_ANDROID_4GB_CHROME.maxProxyWidthB
                && r.maxProxiedChatImgWidth <= PROFILE_ANDROID_4GB_CHROME.maxProxyWidthB
                && r.maxInlineBase64ImgWidth <= PROFILE_ANDROID_4GB_CHROME.maxBase64DimB
            ));

        const p2TierAndBudgetPass = p2.runsA.every((r) => r.tier === 'off' && r.deviceMemoryRaw === null && r.perfMemoryHidden)
            && p2.runsB.every((r) => (
                r.tier === 'ultra'
                && r.localChatTruncation === 10
                && r.deviceMemoryRaw === null
                && r.perfMemoryHidden === true
                && r.inChatIframeActive <= GATES.maxActiveIframesFirefoxLowRam
                && r.scrollBackActiveIframes <= GATES.maxActiveIframesFirefoxLowRam
                && r.scrollBackRestored === true
                && r.outsideThIframesLive === OUTSIDE_TH_IFRAME_IDS.length
                && r.iframeThrashDelta === 0
                && r.chatDomNodes <= GATES.maxChatDomFirefoxLowRam
                && r.bgMeasure.width <= PROFILE_FIREFOX_ANDROID_LOWRAM.maxProxyWidthB
                && r.maxProxiedChatImgWidth <= PROFILE_FIREFOX_ANDROID_LOWRAM.maxProxyWidthB
                && r.maxInlineBase64ImgWidth <= PROFILE_FIREFOX_ANDROID_LOWRAM.maxBase64DimB
            ));

        const thinCharsPayloadPass = p1CharsRed >= GATES.minThinCharsReductionPct
            && p2CharsRed >= GATES.minThinCharsReductionPct
            && [...p1.runsB, ...p2.runsB].every((r) => (
                r.thinHeaderSent === true
                && r.charsAllCount === CARD_COUNT
                && r.thinNotesStripped === true
                && r.activeCardShaMatch === true
            ));

        const android4GbDecodedImgPass = p1ImgRed >= GATES.minDecodedImgReductionPctAndroid4Gb
            && origDiskImagesIntact;

        const firefoxLanTransportPass = p2NdjsonRed >= GATES.minNdjsonGzipReductionPct
            && p2.runsA.every((r) => (
                r.transport !== null
                && r.transport.ndjsonStatus === 200
                && r.transport.ndjsonEncoding === ''
                && r.transport.ndjsonShaMatch === true
                && r.transport.wasmStatus === 200
                && r.transport.wasmEncoding === ''
                && r.transport.wasmShaMatch === true
            ))
            && p2.runsB.every((r) => (
                r.transport !== null
                && r.transport.ndjsonStatus === 200
                && r.transport.ndjsonEncoding === 'gzip'
                && /accept-encoding/i.test(r.transport.ndjsonVary)
                && r.transport.ndjsonShaMatch === true
                && r.transport.wasmStatus === 200
                && r.transport.wasmContentType === 'application/wasm'
                && r.transport.wasmCacheControl === 'public, max-age=86400'
                && r.transport.wasmEtag.startsWith('W/"')
                && r.transport.wasmEncoding === 'gzip'
                && /accept-encoding/i.test(r.transport.wasmVary)
                && r.transport.wasmWireBytes < r.transport.wasmDecodedBytes
                && r.transport.wasmShaMatch === true
            ));

        const keyboardAndDraftPass = p1.runsA.every((r) => (
            r.hasRootScrollClip === true
            && r.keyboardScrollAttempts === 3
            && r.keyboardScrollClamps > 0
            && r.draftRecovered === false
        )) && p1.runsB.every((r) => (
            r.hasRootScrollClip === false
            && r.keyboardScrollAttempts === 3
            && r.keyboardScrollClamps === 0
            && r.vvHeightVar === r.expectedKbHeightPx
            && r.draftSavedOnPagehide === true
            && r.draftRecovered === true
            && r.draftClearedOnSend === true
        )) && p2.runsA.every((r) => (
            r.keyboardScrollClamps > 0 && r.draftRecovered === false
        )) && p2.runsB.every((r) => (
            r.hasRootScrollClip === false
            && r.keyboardScrollClamps === 0
            && r.draftRecovered === true
            && r.draftClearedOnSend === true
        ));

        const promptParitySha256Match = [...p1.trialPairs, ...p2.trialPairs].every((p) => p.promptParitySha256Match);
        const chatSaveLossless = allRuns.every((r) => r.chatSaveLossless);
        const pcSettingsUntouched = allRuns.every((r) => r.pcSettingsUntouched);
        const saveSafetyAuditPass = Boolean(
            sandbox.saveSafetyAudit.ok
            && sandbox.saveSafetyAudit.status === 'pass'
            && sandbox.saveSafetyAudit.passedCount === GATES.expectedSaveSafetyPassed
            && sandbox.saveSafetyAudit.totalCount === GATES.expectedSaveSafetyTotal,
        );
        const zeroFatalBrowserErrors = allRuns.every(
            (r) => r.fatalEvents.jsExceptions === 0 && r.fatalEvents.httpErrors === 0 && r.fatalEvents.loadFailures === 0,
        );

        const gateChecks = {
            android4GbDecodedImgPass,
            thinCharsPayloadPass,
            android4GbIframeAndDomPass: p1TierAndBudgetPass,
            firefoxAndroidUltraIframeAndDomPass: p2TierAndBudgetPass,
            firefoxLanNdjsonAndWasmPass: firefoxLanTransportPass,
            androidKeyboardAndDraftRecoveryPass: keyboardAndDraftPass,
            promptAndJsonlParityPass: promptParitySha256Match && chatSaveLossless && pcSettingsUntouched,
            saveSafetyAuditPass,
            zeroRegressionMatrixPass: regressionMatrix.allPass,
            zeroFatalBrowserErrors,
        };

        const abGatePass = Object.values(gateChecks).every(Boolean);

        const report = {
            benchmark: 'ST-LagFix v14.3.0 Android LAN CDP A/B',
            nodeVersion: process.version,
            trialsPerProfile: opts.trials,
            jimpEncoder: sandbox.getJimpSource(),
            fixture: {
                characterCards: CARD_COUNT,
                chatTurns: CHAT_TURN_COUNT,
                chatImages: CHAT_IMAGE_TURNS.length,
                inlineBase64Images: BASE64_IMAGE_TURNS.length,
                inChatIframes: IFRAME_WIDGET_TURNS.length,
                outsideThIframes: OUTSIDE_TH_IFRAME_IDS.length,
                chatJsonlBytes: sandbox.chatJsonlBytes,
                wasmBytes: sandbox.sourceWasmBuf.length,
            },
            profile1_android4GbChromeLan: {
                profile: PROFILE_ANDROID_4GB_CHROME,
                A_v14_2_0: p1.summaryA,
                B_v14_3_0_standard: p1.summaryB,
                deltas: {
                    charsAllReductionPct: p1CharsRed,
                    decodedImgReductionPct: p1ImgRed,
                    chatDomReductionPct: pctReduction(p1.summaryA.chatDomNodesMedian, p1.summaryB.chatDomNodesMedian),
                },
                trialPairs: p1.trialPairs,
            },
            profile2_firefoxAndroidLowRamLan: {
                profile: PROFILE_FIREFOX_ANDROID_LOWRAM,
                A_v14_2_0: p2.summaryA,
                B_v14_3_0_ultra: p2.summaryB,
                deltas: {
                    charsAllReductionPct: p2CharsRed,
                    decodedImgReductionPct: p2ImgRed,
                    chatDomReductionPct: pctReduction(p2.summaryA.chatDomNodesMedian, p2.summaryB.chatDomNodesMedian),
                    ndjsonGzipReductionPct: p2NdjsonRed,
                    wasmGzipReductionPct: p2WasmRed,
                },
                trialPairs: p2.trialPairs,
            },
            zeroRegressionMatrix: regressionMatrix,
            originalImagesSha256Intact: origDiskImagesIntact,
            saveSafetyAudit: {
                ok: sandbox.saveSafetyAudit.ok,
                status: sandbox.saveSafetyAudit.status,
                passedCount: sandbox.saveSafetyAudit.passedCount,
                totalCount: sandbox.saveSafetyAudit.totalCount,
            },
            gates: gateChecks,
            browserErrorSamples: allRuns
                .filter((r) => r.fatalEvents.jsExceptions > 0 || r.fatalEvents.httpErrors > 0 || r.fatalEvents.loadFailures > 0)
                .map((r) => ({
                    profileId: r.profileId,
                    variant: r.variant,
                    trialIdx: r.trialIdx,
                    details: r.fatalEvents.details,
                })),
            AB_GATE_PASS: abGatePass,
        };

        console.log('\n=== ST-LagFix v14.3.0 Android LAN CDP A/B Summary ===');
        console.log(`Node: ${process.version} | Trials: ${opts.trials} alternating per profile | Encoder: ${report.jimpEncoder}`);
        console.log(`[Profile 1 — Android 4 GB Chrome LAN (412x915 @2.625x, deviceMemory=4, 4x CPU)]`);
        console.log(`  - Tier & Truncation: A=${p1.summaryA.tier} (trunc=${p1.summaryA.effectiveInitialTurns}) -> B=${p1.summaryB.tier} (trunc=${p1.summaryB.localChatTruncation})`);
        console.log(`  - /api/characters/all (120 cards): A=${(p1.summaryA.charsAllBytesMedian / 1024).toFixed(1)} KB -> B=${(p1.summaryB.charsAllBytesMedian / 1024).toFixed(1)} KB | -${p1CharsRed}% (gate >= ${GATES.minThinCharsReductionPct}%)`);
        console.log(`  - Decoded Image VRAM (DOM + #bg1): A=${p1.summaryA.decodedImgMBMedian} MB (P95 ${p1.summaryA.decodedImgMBP95} MB) -> B=${p1.summaryB.decodedImgMBMedian} MB (P95 ${p1.summaryB.decodedImgMBP95} MB, #bg1 ${p1.summaryB.bg1NaturalWidth}x${p1.summaryB.bg1NaturalHeight}) | -${p1ImgRed}% (gate >= ${GATES.minDecodedImgReductionPctAndroid4Gb}%)`);
        console.log(`  - Active iframes & #chat DOM: A=${p1.summaryA.inChatIframeActiveMedian} / ${p1.summaryA.chatDomNodesMedian} -> B=${p1.summaryB.inChatIframeActiveMedian} (max ${p1.summaryB.inChatIframeActiveMax}, gate <= ${GATES.maxActiveIframesAndroid4Gb}) / ${p1.summaryB.chatDomNodesMedian} (max ${p1.summaryB.chatDomNodesMax}, gate <= ${GATES.maxChatDomAndroid4Gb}) | outside TH=${p1.summaryB.outsideThIframesLiveMin}/${OUTSIDE_TH_IFRAME_IDS.length}`);
        console.log(`  - Keyboard scrollTop clamps & pagehide draft: A=${p1.summaryA.keyboardScrollClampsMedian} clamps / ${p1.summaryA.draftRecoveryRatePct}% draft -> B=${p1.summaryB.keyboardScrollClampsMax} clamps / ${p1.summaryB.draftRecoveryRatePct}% draft`);
        console.log(`[Profile 2 — Firefox Android Low-RAM LAN (360x740 @2x, deviceMemory=undefined, 6x CPU)]`);
        console.log(`  - Tier & Truncation: A=${p2.summaryA.tier} (trunc=${p2.summaryA.effectiveInitialTurns}) -> B=${p2.summaryB.tier} (trunc=${p2.summaryB.localChatTruncation})`);
        console.log(`  - /api/characters/all (120 cards): A=${(p2.summaryA.charsAllBytesMedian / 1024).toFixed(1)} KB -> B=${(p2.summaryB.charsAllBytesMedian / 1024).toFixed(1)} KB | -${p2CharsRed}% (gate >= ${GATES.minThinCharsReductionPct}%)`);
        console.log(`  - Decoded Image VRAM (DOM + #bg1): A=${p2.summaryA.decodedImgMBMedian} MB -> B=${p2.summaryB.decodedImgMBMedian} MB (#bg1 ${p2.summaryB.bg1NaturalWidth}x${p2.summaryB.bg1NaturalHeight}) | -${p2ImgRed}%`);
        console.log(`  - Active iframes & #chat DOM: A=${p2.summaryA.inChatIframeActiveMedian} / ${p2.summaryA.chatDomNodesMedian} -> B=${p2.summaryB.inChatIframeActiveMedian} (max ${p2.summaryB.inChatIframeActiveMax}, gate <= ${GATES.maxActiveIframesFirefoxLowRam}) / ${p2.summaryB.chatDomNodesMedian} (max ${p2.summaryB.chatDomNodesMax}, gate <= ${GATES.maxChatDomFirefoxLowRam}) | outside TH=${p2.summaryB.outsideThIframesLiveMin}/${OUTSIDE_TH_IFRAME_IDS.length}`);
        console.log(`  - NDJSON gzip LAN transfer: A=${(p2.summaryA.ndjsonWireBytesMedian / 1024).toFixed(1)} KB (${p2.summaryA.ndjsonEncoding}) -> B=${(p2.summaryB.ndjsonWireBytesMedian / 1024).toFixed(1)} KB (${p2.summaryB.ndjsonEncoding}) | -${p2NdjsonRed}% (gate >= ${GATES.minNdjsonGzipReductionPct}%)`);
        console.log(`  - .wasm LAN transfer & cache: A=${(p2.summaryA.wasmWireBytesMedian / 1024).toFixed(1)} KB (${p2.summaryA.wasmCacheControl}) -> B=${(p2.summaryB.wasmWireBytesMedian / 1024).toFixed(1)} KB (${p2.summaryB.wasmEncoding}, ${p2.summaryB.wasmCacheControl}) | -${p2WasmRed}%`);
        console.log(`[Zero-Regression & Integrity]`);
        console.log(`  - PC Desktop (127.0.0.1): pass=${regressionMatrix.desktop.pass} (tier=${regressionMatrix.desktop.tier}, scrollLock=${regressionMatrix.desktop.hasRootScrollClip}, clamps=${regressionMatrix.desktop.scrollClamps}/${regressionMatrix.desktop.scrollAttempts}, jsCC=${regressionMatrix.desktop.staticJsCc}, wasmCC=${regressionMatrix.desktop.staticWasmCc})`);
        console.log(`  - iPad (820x1180 @2x MacIntel): pass=${regressionMatrix.ipad.pass} (tier=${regressionMatrix.ipad.tier})`);
        console.log(`  - Local 8 GB Android Termux (127.0.0.1): pass=${regressionMatrix.termux.pass} (tier=${regressionMatrix.termux.tier}, clamps=${regressionMatrix.termux.scrollClamps}, draft=${regressionMatrix.termux.draftRecovered})`);
        console.log(`  - Parity & Safety: promptSha256=${promptParitySha256Match} | jsonlLossless=${chatSaveLossless} | pcSettingsUntouched=${pcSettingsUntouched} | origImagesSha256=${origDiskImagesIntact} | saveSafety=${sandbox.saveSafetyAudit.passedCount}/${sandbox.saveSafetyAudit.totalCount} | zeroFatalBrowserErrors=${zeroFatalBrowserErrors}`);
        console.log(`AB_GATE_PASS=${abGatePass}`);

        if (opts.json) {
            fs.writeFileSync(opts.json, JSON.stringify(report, null, 2), 'utf8');
            console.log(`Saved JSON report to: ${opts.json}`);
        }

        if (!abGatePass) {
            console.error('A/B gate failure details:', JSON.stringify({ gateChecks, regressionMatrix, browserErrorSamples: report.browserErrorSamples }, null, 2));
            process.exitCode = 1;
        }
    } finally {
        if (server) await server.close();
        if (sandbox?.tmpRoot) {
            try {
                fs.rmSync(sandbox.tmpRoot, { recursive: true, force: true, maxRetries: 3, retryDelay: 150 });
            } catch {}
        }
    }
}

main().catch((err) => {
    console.error(err);
    process.exit(1);
});

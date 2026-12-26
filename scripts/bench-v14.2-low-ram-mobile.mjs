#!/usr/bin/env node
// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
/*
 * Automated CDP Low-RAM Mobile (375x667 @2x, 6x CPU) A/B Benchmark Harness for ST-LagFix Optimizer v14.2.0.
 *
 * Compares 5 alternating trials of:
 *   - Variant A: v14.1.0 Standard baseline + 20 simulated third-party extensions, pre-fix pointerdown
 *                observer bypass (300 ms / 100 ms coalesce), pre-v14.2 HTTP LAN Cache-Control: no-cache.
 *   - Variant B: v14.2.0 Ultra tier (auto-detected on 375x667 @2x mobile profile) + Mobile Slim local
 *                extension filter + fixed interactive-only touch observer coalescer (180 ms) +
 *                html.st-ios-ultra-lite CSS + HTTP LAN max-age=30 / max-age=86400 cache.
 *
 * Zero external dependencies (0 npm install), ephemeral 127.0.0.1:0 HTTP server, zero writes to user data.
 *
 * Usage:
 *   node scripts/bench-v14.2-low-ram-mobile.mjs
 *   node scripts/bench-v14.2-low-ram-mobile.mjs --trials=5 --json=bench-v14.2.json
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
import { buildWeakEtag, computeStaticCacheControl } from '../templates/st-v8-http-engine.js';
import { createLazyJimpLoader, init as initServerPlugin } from '../templates/st-v10-server-plugin.mjs';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const VIEWPORT_LOW_RAM_MOBILE = Object.freeze({
    width: 375,
    height: 667,
    deviceScaleFactor: 2,
    mobile: true,
    hasTouch: true,
    cpuThrottleRate: 6,
});

const VIEWPORT_DESKTOP_PC = Object.freeze({
    width: 1366,
    height: 900,
    deviceScaleFactor: 1,
    mobile: false,
    hasTouch: false,
    cpuThrottleRate: 1,
});

const UA_MOBILE_LOW_RAM = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const UA_DESKTOP_PC = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';

const CHAT_TURN_COUNT = 30;
const CHAT_IMAGE_TURNS = Object.freeze([4, 10, 16, 24, 26, 27]);
const BASE64_IMAGE_TURNS = Object.freeze([6, 18, 25, 28]);
const IFRAME_WIDGET_TURNS = Object.freeze([3, 7, 11, 15, 19, 23, 28, 29]);
const SCROLL_BACK_IFRAME_TURN = 11;
const OUTSIDE_TH_IFRAME_IDS = Object.freeze(['TH-script--mvu-runtime', 'TH-script--helper-core']);
const NOOP = () => {};

const GATES = Object.freeze({
    minExtFilesReductionPct: 50,
    minExtBytesReductionPct: 50,
    minDecodedImgReductionPct: 45,
    maxActiveInChatIframes: 1,
    maxChatDomNodes: 1800,
    minTouchObserverReductionPct: 40,
    minWarm304ReductionPct: 70,
    maxWiRegexCacheUltra: 800,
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
 * Lightweight zero-dependency CDP session supporting mobile emulation, touch dispatch,
 * 6x CPU throttling, warm navigation, and hard reload.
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

    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'st-v142-cdp-'));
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
         * @param {{ ignoreCache?: boolean, waitMs?: number }} [opts]
         */
        const reload = async ({ ignoreCache = false, waitMs = 30000 } = {}) => {
            /** @type {() => void} */
            let loadResolve = NOOP;
            const loadDone = new Promise((r) => { loadResolve = () => r(undefined); });
            loadWaiters.push(loadResolve);
            try {
                await send('Page.reload', { ignoreCache }, waitMs);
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
            reload,
            waitFor,
            /**
             * @param {{ width: number, height: number, deviceScaleFactor: number, mobile: boolean, hasTouch: boolean, cpuThrottleRate: number, userAgent: string }} profile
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
                    maxTouchPoints: profile.hasTouch ? 5 : 1,
                });
                await send('Emulation.setCPUThrottlingRate', {
                    rate: profile.cpuThrottleRate,
                });
                await send('Emulation.setUserAgentOverride', {
                    userAgent: profile.userAgent,
                });
            },
            /**
             * Dispatches a realistic multi-step touch swipe over `#chat` via CDP Input.dispatchTouchEvent.
             * @param {{ x: number, startY: number, endY: number, steps: number, stepDelayMs: number }} gesture
             */
            async dispatchTouchSwipe({ x, startY, endY, steps, stepDelayMs }) {
                await send('Input.dispatchTouchEvent', {
                    type: 'touchStart',
                    touchPoints: [{ x, y: startY, radiusX: 12, radiusY: 12, force: 1, id: 1 }],
                });
                for (let s = 1; s <= steps; s++) {
                    const y = Math.round(startY + ((endY - startY) * s) / steps);
                    await new Promise((r) => setTimeout(r, stepDelayMs));
                    await send('Input.dispatchTouchEvent', {
                        type: 'touchMove',
                        touchPoints: [{ x, y, radiusX: 12, radiusY: 12, force: 1, id: 1 }],
                    });
                }
                await new Promise((r) => setTimeout(r, Math.max(15, Math.floor(stepDelayMs / 2))));
                await send('Input.dispatchTouchEvent', {
                    type: 'touchEnd',
                    touchPoints: [],
                });
            },
            /**
             * Dispatches a real pointer/mouse tap at coordinates (x, y).
             * @param {number} x
             * @param {number} y
             */
            async tapPoint(x, y) {
                await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none' });
                await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
                await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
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
 * Deterministic 8-bit indexed PNG exceeding IMG_PROXY_MIN_BYTES (100 KB).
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
 * Builds the simulated extension manifest roster:
 * 3 built-ins + 20 third-party extensions (3 core protected + 1 generate_interceptor + 1 dependency + 15 decorative).
 */
function buildExtensionFixture() {
    /** @type {Array<{ name: string, category: 'builtin' | 'core' | 'interceptor' | 'dependency' | 'decorative', manifest: Record<string, any>, files: Array<{ url: string, contentType: string, body: Buffer }> }>} */
    const roster = [];

    /**
     * @param {string} name
     * @param {'builtin' | 'core' | 'interceptor' | 'dependency' | 'decorative'} category
     * @param {Record<string, any>} manifest
     * @param {number} jsBytes
     * @param {number} cssBytes
     */
    const addExt = (name, category, manifest, jsBytes, cssBytes) => {
        const slug = name.replace(/^third-party\//, '');
        const jsPad = `/* ${slug} */ `.repeat(Math.max(1, Math.ceil(jsBytes / (slug.length + 8))));
        const jsBody = Buffer.from(`export const extName = ${JSON.stringify(name)};\nexport const pad = ${JSON.stringify(jsPad.slice(0, jsBytes))};\n`, 'utf8');
        const files = [
            { url: `/sim-ext/${encodeURIComponent(slug)}/index.js`, contentType: 'application/javascript; charset=utf-8', body: jsBody },
        ];
        if (cssBytes > 0) {
            const cssPad = `.sim-${slug.replace(/[^a-z0-9_-]/gi, '')}{content:"${'x'.repeat(Math.max(16, cssBytes))}";}\n`;
            files.push({ url: `/sim-ext/${encodeURIComponent(slug)}/style.css`, contentType: 'text/css; charset=utf-8', body: Buffer.from(cssPad, 'utf8') });
        }
        roster.push({ name, category, manifest, files });
    };

    // 3 built-in extensions
    addExt('memory', 'builtin', { display_name: 'Summary Memory', loading_order: 10 }, 6144, 2048);
    addExt('translate', 'builtin', { display_name: 'Translate', loading_order: 15 }, 4096, 0);
    addExt('expressions', 'builtin', { display_name: 'Expressions', loading_order: 20 }, 5120, 2048);

    // 5 protected / interceptor / dependency third-party extensions
    addExt('third-party/ST-SpeedBoost', 'core', { display_name: 'ST-SpeedBoost', loading_order: 1 }, 12288, 6144);
    addExt('third-party/JS-Slash-Runner', 'core', {
        display_name: 'JS-Slash-Runner',
        loading_order: 5,
        dependencies: ['third-party/bench-dep-helper'],
    }, 18432, 4096);
    addExt('third-party/ST-Prompt-template', 'core', { display_name: 'ST-Prompt-template', loading_order: 6 }, 14336, 3072);
    addExt('third-party/custom-prompt-guard', 'interceptor', {
        display_name: 'Custom Prompt Guard',
        loading_order: 12,
        generate_interceptor: 'benchCustomPromptInterceptor',
    }, 10240, 2048);
    addExt('third-party/bench-dep-helper', 'dependency', {
        display_name: 'Bench Dependency Helper',
        loading_order: 4,
    }, 8192, 2048);

    // 15 decorative / widget / theme third-party extensions
    for (let i = 1; i <= 15; i++) {
        const idx = String(i).padStart(2, '0');
        addExt(`third-party/decor-widget-${idx}`, 'decorative', {
            display_name: `Decor Widget ${idx}`,
            loading_order: 30 + i,
        }, 16384 + (i * 1024), 6144 + (i * 512));
    }

    /** @type {Map<string, { contentType: string, body: Buffer }>} */
    const assetMap = new Map();
    for (const item of roster) {
        for (const f of item.files) {
            assetMap.set(f.url, { contentType: f.contentType, body: f.body });
        }
    }

    const clientCandidates = roster.map((item) => ({
        name: item.name,
        category: item.category,
        manifest: item.manifest,
        assetUrls: item.files.map((f) => f.url),
    }));

    return { roster, assetMap, clientCandidates };
}

/**
 * Builds the 26 static LAN cache assets + 2 manifest endpoints for warm-reload 304 testing.
 */
function buildLanCacheFixture() {
    /** @type {Map<string, { pathname: string, query: string, kind: 'static' | 'manifest', contentType: string, body: Buffer, etag: string }>} */
    const entries = new Map();
    const fixedMtime = 1766700000000;

    /**
     * @param {string} pathname
     * @param {string} query
     * @param {'static' | 'manifest'} kind
     * @param {string} contentType
     * @param {Buffer} body
     */
    const addAsset = (pathname, query, kind, contentType, body) => {
        const key = query ? `${pathname}?${query}` : pathname;
        entries.set(key, {
            pathname,
            query,
            kind,
            contentType,
            body,
            etag: buildWeakEtag(body.length, fixedMtime),
        });
    };

    for (let i = 1; i <= 12; i++) {
        const id = String(i).padStart(2, '0');
        const body = Buffer.from(`window.__BENCH_LAN_MODS__=(window.__BENCH_LAN_MODS__||0)+1;/* mod-${id} ${'a'.repeat(4096)} */\n`, 'utf8');
        addAsset(`/scripts/lan-mod-${id}.js`, '', 'static', 'application/javascript; charset=utf-8', body);
    }
    for (let i = 1; i <= 6; i++) {
        const id = String(i).padStart(2, '0');
        const body = Buffer.from(`.lan-style-${id}{opacity:1;}/* ${'b'.repeat(2048)} */\n`, 'utf8');
        addAsset(`/css/lan-style-${id}.css`, '', 'static', 'text/css; charset=utf-8', body);
    }
    for (let i = 1; i <= 6; i++) {
        const id = String(i).padStart(2, '0');
        const png = encodeIndexedPng(64, 64, 90 + i, 16);
        addAsset(`/img/lan-icon-${id}.png`, '', 'static', 'image/png', png);
    }
    for (let i = 1; i <= 2; i++) {
        const id = String(i).padStart(2, '0');
        const body = Buffer.from(`window.__BENCH_LAN_VER__=(window.__BENCH_LAN_VER__||0)+1;/* ver-${id} ${'c'.repeat(2048)} */\n`, 'utf8');
        addAsset(`/scripts/lan-ver-${id}.js`, 'v=142', 'static', 'application/javascript; charset=utf-8', body);
    }

    addAsset(
        '/api/st-v8/asset-manifest',
        '',
        'manifest',
        'application/json; charset=utf-8',
        Buffer.from(JSON.stringify({ ok: true, versionHash: 'bench14200000001', count: 26 }), 'utf8'),
    );
    addAsset(
        '/scripts/extensions/third-party/ST-SpeedBoost/manifest.json',
        '',
        'manifest',
        'application/json; charset=utf-8',
        Buffer.from(JSON.stringify({ display_name: 'ST-SpeedBoost', version: '14.2.0' }), 'utf8'),
    );

    return entries;
}

/**
 * Builds canonical 30-turn heavy chat fixture with images, inline Base64 PNGs, iframes, and PC settings.
 */
function buildCanonicalChatFixture() {
    const base64DataUris = BASE64_IMAGE_TURNS.map((turnIdx, idx) => {
        const png = encodeIndexedPng(1600, 1200, 40 + idx, 96);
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
            integrity: 'bench-v14.2-integrity-001',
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
            `Turn ${i + 1}: The lantern flickers across the stone archway while rain taps along the eaves.`,
            `Scene marker T${String(i + 1).padStart(2, '0')} tracks continuity across dialogue beats, inventory deltas, and world state.`,
        ].join(' ');
        const mesParts = [narrative];
        if (imgUrl) mesParts.push(`![scene-${i}](${imgUrl})`);
        if (b64Uri) mesParts.push(`<img class="inline_b64" src="${b64Uri}" alt="inline-${i}">`);
        if (hasIframe) mesParts.push(`[mvu-widget:turn=${i}]`);

        chat.push({
            name: isUser ? 'BenchUser' : 'Character_001',
            is_user: isUser,
            is_system: false,
            send_date: `2026-01-01 12:${String(Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}`,
            mes: mesParts.join('\n'),
            extra: {
                bench_turn: i,
                mvu_state: {
                    hp: Math.max(10, 100 - i),
                    stamina: Math.max(5, 80 - (i % 15)),
                    location: `Sector-${(i % 5) + 1}`,
                    turn_flag: `turn_${i}`,
                },
            },
            variables: [
                {
                    stat_data: {
                        affinity: 50 + i,
                        gold: 100 + i * 5,
                        chapter: Math.floor(i / 10) + 1,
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

    /** @type {Record<string, any>} */
    const extSettings = {
        st_speedboost_pc_sentinel: 'intact-pc-profile',
        memory: { enabled: true },
        disabledExtensions: ['third-party/pc-disabled-by-user'],
    };
    for (let i = 1; i <= 15; i++) {
        const idx = String(i).padStart(2, '0');
        extSettings[`decor-widget-${idx}`] = { enabled: true, preset: `pc-theme-${idx}` };
    }

    const pcSettings = {
        settingsJson: {
            power_user: {
                chat_truncation: 100,
                theme: 'DefaultTheme',
                blur_strength: 16,
            },
            disabledExtensions: ['third-party/pc-disabled-by-user'],
            extension_settings: extSettings,
        },
        backgroundSettings: {
            url: '/backgrounds/wallpaper-4k.png',
        },
    };

    const character = {
        name: 'Character_001',
        avatar: 'Character_001.png',
        description: 'Detailed character dossier with personality traits, speech register, and backstory arcs. '.repeat(24),
        first_mes: 'Opening roleplay scene setting lighting, weather, and interactive dialogue cues. '.repeat(12),
        data: {
            character_book: {
                entries: Array.from({ length: 6 }, (_, e) => ({
                    id: e,
                    keys: [`lore_001_${e}`, `faction_${e}`],
                    content: `Archive chronicle entry ${e} detailing guild diplomacy and trade routes.`,
                })),
            },
        },
    };

    const canonicalJsonl = [
        JSON.stringify(header),
        ...chat.map((m) => {
            const { _benchRender: _ignored, ...copy } = m;
            return JSON.stringify(copy);
        }),
    ].join('\n');

    return {
        header,
        chat,
        character,
        pcSettings,
        canonicalJsonlSha256: sha256Hex(canonicalJsonl),
    };
}

/**
 * Creates a patched temp ST sandbox, runs 8-point runSaveSafetyAudit(), generates image fixtures,
 * records original disk PNG SHA-256 hashes, and initializes the real server plugin (/img-proxy).
 * @param {string} stDirOpt
 */
async function buildBenchSandbox(stDirOpt) {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'st-v142-ab-bench-'));
    const stRoot = path.join(tmpRoot, 'st');
    const userRoot = path.join(stRoot, 'data', 'default-user');
    const dirs = {
        root: userRoot,
        backgrounds: path.join(userRoot, 'backgrounds'),
        userImages: path.join(userRoot, 'user', 'images'),
        characters: path.join(userRoot, 'characters'),
        avatars: path.join(userRoot, 'User Avatars'),
        backups: path.join(userRoot, 'backups'),
        protectedBackups: path.join(userRoot, 'backups', '_safety_protected'),
    };
    for (const d of [
        dirs.backgrounds,
        dirs.userImages,
        dirs.characters,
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
    copyRepo('extensions/ST-SpeedBoost/runtime-guards.js', 'public/scripts/extensions/third-party/ST-SpeedBoost/runtime-guards.js');

    fs.writeFileSync(path.join(stRoot, 'server.js'), '// sandbox ST server\n', 'utf8');
    fs.writeFileSync(
        path.join(stRoot, 'config.yaml'),
        'listen: false\nbackups:\n  common:\n    numberOfBackups: 50\n  chat:\n    maxTotalBackups: -1\n',
        'utf8',
    );
    fs.writeFileSync(path.join(dirs.backups, 'chat_bench.jsonl'), '{"mes":"ok"}\n', 'utf8');
    fs.writeFileSync(path.join(dirs.protectedBackups, 'safety_chat_bench.jsonl'), '{"mes":"safe"}\n', 'utf8');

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
        bg4kBuf,
        chatImageBufs,
        pluginRoutes,
        saveSafetyAudit,
        origDiskImagesCount: origDiskImages.length,
        verifyOriginalImagesIntact,
        getJimpSource: () => jimpSource,
    };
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
        '  <title>ST-LagFix v14.2 Low-RAM Mobile A/B Harness</title>',
        '  <style>',
        '    * { box-sizing: border-box; }',
        '    html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; background: #0b1020; color: #e2e8f0; font: 13px/1.45 system-ui, sans-serif; }',
        '    #bg1 { position: fixed; inset: 0; z-index: 0; background-size: cover; background-position: center; backdrop-filter: blur(18px); -webkit-backdrop-filter: blur(18px); }',
        '    #sheld { position: relative; z-index: 1; display: flex; flex-direction: column; width: 100%; height: 100vh; max-width: 375px; margin: 0 auto; background: rgba(15, 23, 42, 0.72); backdrop-filter: blur(16px); -webkit-backdrop-filter: blur(16px); box-shadow: 0 12px 32px rgba(0,0,0,0.65); }',
        '    #top-bar { height: 42px; flex: 0 0 42px; display: flex; align-items: center; justify-content: space-between; padding: 0 10px; background: rgba(15, 23, 42, 0.86); }',
        '    #bench_interactive_btn { padding: 4px 10px; border-radius: 6px; border: 1px solid #38bdf8; background: #0369a1; color: #fff; font: 600 12px system-ui; }',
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
        '    @keyframes benchPulse { 0% { transform: scale(1); } 50% { transform: scale(1.06); } 100% { transform: scale(1); } }',
        '    .bench-decor-floating { position: fixed; right: 10px; bottom: 80px; width: 32px; height: 32px; border-radius: 50%; background: #6366f1; box-shadow: 0 6px 18px rgba(99,102,241,0.75); will-change: transform; animation: benchPulse 2s infinite; z-index: 3; pointer-events: none; }',
        '  </style>',
        '  <link rel="stylesheet" href="/ext/style.css">',
        '</head>',
        '<body>',
        '  <div id="bg1"></div>',
        '  <div id="bench_decor_float" class="bench-decor-floating"></div>',
        '  <div id="th-scripts-host">',
        '    <iframe id="TH-script--mvu-runtime" name="TH-script--mvu-runtime" srcdoc="<!doctype html><html><body><script>window.__thMvuAlive=true;</script></body></html>"></iframe>',
        '    <iframe id="TH-script--helper-core" name="TH-script--helper-core" srcdoc="<!doctype html><html><body><script>window.__thHelperAlive=true;</script></body></html>"></iframe>',
        '  </div>',
        '  <div id="sheld">',
        '    <div id="top-bar"><span id="bench_status">booting</span><button id="bench_interactive_btn" type="button">Action</button></div>',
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
 * @returns {string}
 */
function buildLanCacheHtml() {
    const scripts = Array.from({ length: 12 }, (_, i) => {
        const id = String(i + 1).padStart(2, '0');
        return `  <script src="/scripts/lan-mod-${id}.js"></script>`;
    });
    const styles = Array.from({ length: 6 }, (_, i) => {
        const id = String(i + 1).padStart(2, '0');
        return `  <link rel="stylesheet" href="/css/lan-style-${id}.css">`;
    });
    const versioned = Array.from({ length: 2 }, (_, i) => {
        const id = String(i + 1).padStart(2, '0');
        return `  <script src="/scripts/lan-ver-${id}.js?v=142"></script>`;
    });
    const imgs = Array.from({ length: 6 }, (_, i) => {
        const id = String(i + 1).padStart(2, '0');
        return `  <img src="/img/lan-icon-${id}.png" width="32" height="32" alt="icon-${id}">`;
    });
    return [
        '<!DOCTYPE html>',
        '<html lang="en">',
        '<head>',
        '  <meta charset="utf-8">',
        '  <title>ST-LagFix v14.2 HTTP LAN Warm Reload Bench</title>',
        ...styles,
        ...scripts,
        ...versioned,
        '</head>',
        '<body>',
        ...imgs,
        '  <script>',
        '    (async () => {',
        '      try {',
        '        const r1 = await fetch("/api/st-v8/asset-manifest");',
        '        const r2 = await fetch("/scripts/extensions/third-party/ST-SpeedBoost/manifest.json");',
        '        await Promise.all([r1.text(), r2.text()]);',
        '        window.__BENCH_LAN_RESULT__ = {',
        '          mods: window.__BENCH_LAN_MODS__ || 0,',
        '          ver: window.__BENCH_LAN_VER__ || 0,',
        '          assetManifestCc: r1.headers.get("cache-control") || "",',
        '          extManifestCc: r2.headers.get("cache-control") || "",',
        '        };',
        '      } catch (err) {',
        '        window.__BENCH_LAN_ERROR__ = String(err && err.message || err);',
        '      }',
        '    })();',
        '  </script>',
        '</body>',
        '</html>',
        '',
    ].join('\n');
}

/**
 * @returns {string}
 */
function buildDesktopCheckHtml() {
    return [
        '<!DOCTYPE html>',
        '<html lang="en">',
        '<head><meta charset="utf-8"><title>Desktop Regression Check</title></head>',
        '<body>',
        '  <div id="chat"></div>',
        '  <script type="module">',
        '    import { initIosThinClient } from "/ext/ios-thin-client.js";',
        '    import { shouldEnableDisplayImageProxy } from "/ext/chat-viewport.js";',
        '    import { activateExtensionsParallel, LOCAL_EXT_FILTER_STORAGE_KEY } from "/tpl/st-v8-ext-loader.js";',
        '    (async () => {',
        '      try {',
        '        localStorage.removeItem(LOCAL_EXT_FILTER_STORAGE_KEY);',
        '        const fixtureRes = await fetch("/api/bench-fixture", { cache: "no-store" });',
        '        const fixture = await fixtureRes.json();',
        '        const thinCtrl = initIosThinClient({ getPrefs: () => ({ iosThinClient: "auto" }) });',
        '        let loadedCount = 0;',
        '        await activateExtensionsParallel(fixture.extensions, async () => { loadedCount++; return true; });',
        '        const staticJsRes = await fetch("/scripts/lan-mod-01.js", { cache: "no-store" });',
        '        const staticCssRes = await fetch("/css/lan-style-01.css", { cache: "no-store" });',
        '        window.__BENCH_DESKTOP_RESULT__ = {',
        '          tier: thinCtrl.tier,',
        '          active: thinCtrl.active,',
        '          hasJetsamClass: document.documentElement.classList.contains("st-ios-jetsam-guard"),',
        '          hasUltraClass: document.documentElement.classList.contains("st-ios-ultra-lite"),',
        '          displayProxyAuto: shouldEnableDisplayImageProxy("auto"),',
        '          extTotal: fixture.extensions.length,',
        '          extLoaded: loadedCount,',
        '          extSkippedCount: Array.isArray(globalThis.__ST_LOCAL_EXT_SKIPPED__) ? globalThis.__ST_LOCAL_EXT_SKIPPED__.length : -1,',
        '          jsCacheControl: staticJsRes.headers.get("cache-control") || "",',
        '          cssCacheControl: staticCssRes.headers.get("cache-control") || "",',
        '        };',
        '      } catch (err) {',
        '        window.__BENCH_DESKTOP_ERROR__ = String(err && err.stack || err);',
        '      }',
        '    })();',
        '  </script>',
        '</body>',
        '</html>',
        '',
    ].join('\n');
}

/**
 * Browser-side ESM harness served at /bench-client.js.
 * @returns {string}
 */
function buildBenchClientJs() {
    return `
import { initIosThinClient } from '/ext/ios-thin-client.js';
import { createChatViewportController } from '/ext/chat-viewport.js';
import { installObserverCoalescer } from '/ext/observer-coalescer.js';
import { computeDecodedImgMB, probeDomAndCardStats } from '/ext/browser-doctor.js';
import { activateExtensionsParallel, LOCAL_EXT_FILTER_STORAGE_KEY } from '/tpl/st-v8-ext-loader.js';
import { installChatMediaBlobLru, resolveMediaLruLimits } from '/tpl/st-v8-media-lru.js';
import { createWiRegexCacheController } from '/tpl/st-v8-wi-engine.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const nextRaf = () => new Promise((r) => requestAnimationFrame(r));

try {
    Object.defineProperty(performance, 'memory', {
        configurable: true,
        get: () => undefined,
    });
} catch {}

const params = new URLSearchParams(location.search);
const variant = params.get('variant') === 'B' ? 'B' : 'A';
const trialIdx = Number.parseInt(params.get('trial') || '0', 10) || 0;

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
 * Reproduces pre-v14.2 (v14.1.0) observer-coalescer behavior for Variant A baseline:
 * unconditional 300ms pointerdown bypass on any target (including #chat touch scroll) + 100ms window.
 */
function installLegacyV141Coalescer(win) {
    const OrigMO = win.MutationObserver;
    const doc = win.document;
    let inputBypassUntil = 0;
    const activeObservers = new Set();

    const flushAll = () => {
        for (const entry of activeObservers) {
            try { entry.flush(); } catch {}
        }
    };
    const onPointerDown = () => {
        inputBypassUntil = performance.now() + 300;
        flushAll();
    };
    const onKeyDown = () => {
        inputBypassUntil = performance.now() + 300;
        flushAll();
    };
    doc.addEventListener('pointerdown', onPointerDown, { capture: true, passive: true });
    doc.addEventListener('keydown', onKeyDown, { capture: true, passive: true });

    const LegacyMO = function MutationObserver(cb) {
        let src = '';
        try { src = Function.prototype.toString.call(cb); } catch {}
        if (src.includes('__ST_STREAM_ACTIVE__') || src.includes('st-speedboost')) {
            return new OrigMO(cb);
        }
        let pending = [];
        let timer = null;
        let targetQualifies = false;
        let instRef = null;
        const flush = () => {
            if (timer !== null) { clearTimeout(timer); timer = null; }
            if (!pending.length) return;
            const batch = pending;
            pending = [];
            cb.call(instRef, batch, instRef);
        };
        const entry = { flush };
        const wrapped = function (mutations, observer) {
            instRef = observer;
            const busy = Boolean(win.__ST_STREAM_ACTIVE__ || win.__ST_IS_SCROLLING__);
            const bypass = performance.now() < inputBypassUntil;
            if (!targetQualifies || !busy || bypass) {
                if (pending.length) {
                    pending.push(...mutations);
                    flush();
                    return;
                }
                cb.call(this, mutations, observer);
                return;
            }
            pending.push(...mutations);
            if (timer === null) {
                timer = setTimeout(flush, 100);
            }
        };
        const inst = new OrigMO(wrapped);
        instRef = inst;
        const origObserve = inst.observe.bind(inst);
        const origDisconnect = inst.disconnect.bind(inst);
        inst.observe = function (target, options) {
            targetQualifies = Boolean(options && options.subtree === true && options.childList === true && target && target.id === 'chat');
            if (targetQualifies) activeObservers.add(entry);
            return origObserve(target, options);
        };
        inst.disconnect = function () {
            if (timer !== null) { clearTimeout(timer); timer = null; }
            pending = [];
            activeObservers.delete(entry);
            return origDisconnect();
        };
        return inst;
    };
    LegacyMO.prototype = OrigMO.prototype;
    win.MutationObserver = LegacyMO;
    return { flushNow: flushAll };
}

async function waitForConnectedImages(timeoutMs = 5000) {
    const maxDim = variant === 'B' ? 768 : 1024;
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
            if (img.dataset?.stV8BlobKey && (img.naturalWidth > maxDim || img.naturalHeight > maxDim)) {
                pending = true;
                break;
            }
        }
        if (!pending) return;
        await sleep(60);
    }
}

async function waitForScrollIdle(timeoutMs = 3500) {
    const deadline = performance.now() + timeoutMs;
    while (performance.now() < deadline) {
        if (!window.__ST_IS_SCROLLING__ && !window.__ST_HEAVY_SCROLL_BUSY__) {
            return;
        }
        await sleep(50);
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

async function runPhase1() {
    const fixtureRes = await fetch('/api/bench-fixture', { cache: 'no-store' });
    const fixture = await fixtureRes.json();

    let saveSettingsCalls = 0;
    const settingsJson = structuredClone(fixture.pcSettings.settingsJson);
    const powerUserSettings = settingsJson.power_user;
    const extensionSettings = settingsJson.extension_settings;
    const backgroundSettings = structuredClone(fixture.pcSettings.backgroundSettings);
    const chatData = fixture.chat.map((m) => structuredClone(m));

    const ctx = {
        chatId: 'bench-chat-v142',
        characterId: 0,
        characters: [fixture.character],
        chat: chatData,
        powerUserSettings,
        extensionSettings,
        saveSettingsDebounced() { saveSettingsCalls++; },
        eventSource: { on() {}, off() {} },
        eventTypes: { CHAT_LOADED: 'chat_loaded', CHAT_CHANGED: 'chat_changed', MESSAGE_SENT: 'message_sent' },
    };
    window.SillyTavern = { getContext: () => ctx };

    const prefs = {
        iosThinClient: variant === 'B' ? 'auto' : 'standard',
        displayImageProxy: 'auto',
        contentVisibility: true,
        lazyIframes: true,
        offscreenDehydration: true,
        ultraLiteMode: false,
        v9CompatMode: false,
        pauseAnimOnScroll: false,
    };
    const stats = { deferredIframes: 0, restoredIframes: 0 };

    // 1. Initialize thin-client tier (Variant A = standard; Variant B = auto -> ultra on 375x667 @2x)
    const thinCtrl = initIosThinClient({
        getPrefs: () => prefs,
        setPrefs: (next) => { Object.assign(prefs, next); },
    });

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
    for (let k = 0; k < 1200; k++) {
        wiCtrl.getCachedWholeWordRegex('bench_lore_key_' + k);
    }
    const wiCacheStats = wiCtrl.api.getStats();

    // 3. Install observer coalescer (A = pre-fix v14.1; B = real v14.2 observer-coalescer.js)
    const coalescerHandle = variant === 'B'
        ? installObserverCoalescer(window, prefs)
        : installLegacyV141Coalescer(window);

    // 4. Local extension filter boot test via real activateExtensionsParallel()
    if (variant === 'B') {
        localStorage.setItem(LOCAL_EXT_FILTER_STORAGE_KEY, JSON.stringify({
            version: 1,
            preset: 'mobile_slim',
            disabled: [],
            updatedAt: Date.now(),
        }));
    } else {
        localStorage.removeItem(LOCAL_EXT_FILTER_STORAGE_KEY);
    }

    const extMetrics = {
        builtInLoaded: 0,
        builtInTotal: 0,
        coreLoaded: 0,
        coreTotal: 0,
        interceptorLoaded: 0,
        interceptorTotal: 0,
        dependencyLoaded: 0,
        dependencyTotal: 0,
        thirdPartyLoaded: 0,
        thirdPartyTotal: 0,
        thirdPartyFilesLoaded: 0,
        thirdPartyBytesLoaded: 0,
    };
    for (const c of fixture.extensions) {
        if (c.category === 'builtin') extMetrics.builtInTotal++;
        else {
            extMetrics.thirdPartyTotal++;
            if (c.category === 'core') extMetrics.coreTotal++;
            else if (c.category === 'interceptor') extMetrics.interceptorTotal++;
            else if (c.category === 'dependency') extMetrics.dependencyTotal++;
        }
    }

    let interceptorHookFn = null;
    await activateExtensionsParallel(fixture.extensions, async (item) => {
        const isThirdParty = String(item.name || '').startsWith('third-party/');
        for (const url of item.assetUrls || []) {
            const resp = await fetch(url, { cache: 'no-store' });
            const txt = await resp.text();
            if (isThirdParty) {
                extMetrics.thirdPartyFilesLoaded++;
                extMetrics.thirdPartyBytesLoaded += txt.length;
            }
        }
        if (item.category === 'builtin') extMetrics.builtInLoaded++;
        else {
            extMetrics.thirdPartyLoaded++;
            if (item.category === 'core') extMetrics.coreLoaded++;
            else if (item.category === 'interceptor') {
                extMetrics.interceptorLoaded++;
                interceptorHookFn = (payload) => ({ ...payload, interceptorTag: 'custom-prompt-guard:v1' });
            } else if (item.category === 'dependency') extMetrics.dependencyLoaded++;
        }
        return item.name;
    });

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
    await sleep(300);

    // 6. Scroll 30 heavy turns sweep (bottom -> top -> middle -> bottom)
    const maxScroll = Math.max(0, chatEl.scrollHeight - chatEl.clientHeight);
    await smoothScrollTo(chatEl, 0, 20);
    await waitForScrollIdle(3500);
    await sleep(350);

    await smoothScrollTo(chatEl, Math.round(maxScroll * 0.5), 16);
    await waitForScrollIdle(3500);
    await sleep(350);

    await smoothScrollTo(chatEl, maxScroll, 20);
    await waitForScrollIdle(4000);
    await sleep(1100);
    await waitForConnectedImages(5000);

    // Check zero restore/teardown thrash during idle settle
    const thrashBefore = stats.deferredIframes + stats.restoredIframes;
    await sleep(500);
    const thrashAfter = stats.deferredIframes + stats.restoredIframes;
    const iframeThrashDelta = thrashAfter - thrashBefore;

    // Clean scroll-back restoration test on dehydrated earlier turn
    const targetMes = chatEl.querySelector('.mes[mesid="${SCROLL_BACK_IFRAME_TURN}"]');
    const wasDehydratedBeforeScrollBack = Boolean(targetMes && targetMes.dataset?.stDehydrated === '1');
    let scrollBackRestored = false;
    let scrollBackActiveIframes = -1;
    if (targetMes) {
        targetMes.scrollIntoView({ block: 'center', behavior: 'instant' });
        chatEl.dispatchEvent(new Event('scroll'));
        await waitForScrollIdle(4000);
        await sleep(900);
        const restoredText = targetMes.querySelector('.mes_text')?.textContent || '';
        const restoredFrame = document.getElementById('chat-widget-${SCROLL_BACK_IFRAME_TURN}');
        const framesDuringScrollBack = Array.from(document.querySelectorAll('#chat .mes iframe'));
        scrollBackActiveIframes = framesDuringScrollBack.filter((f) => f.dataset?.stLazyDeferred !== '1').length;
        scrollBackRestored = Boolean(
            wasDehydratedBeforeScrollBack
            && targetMes.dataset?.stDehydrated !== '1'
            && restoredText.includes('Turn ${SCROLL_BACK_IFRAME_TURN + 1}:')
            && restoredFrame,
        );
    }

    // Return to bottom for final steady-state VRAM / DOM / iframe metrics
    const finalMaxScroll = Math.max(0, chatEl.scrollHeight - chatEl.clientHeight);
    await smoothScrollTo(chatEl, finalMaxScroll, 14);
    await waitForScrollIdle(4000);
    await sleep(1100);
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

    // Ultra CSS overdraw check on decorative floating widget
    const decorEl = document.getElementById('bench_decor_float');
    const decorStyle = decorEl ? getComputedStyle(decorEl) : null;
    const ultraCssCheck = {
        hasUltraClass: document.documentElement.classList.contains('st-ios-ultra-lite'),
        hasJetsamClass: document.documentElement.classList.contains('st-ios-jetsam-guard'),
        decorAnimDuration: decorStyle ? decorStyle.animationDuration : '',
        decorWillChange: decorStyle ? decorStyle.willChange : '',
        decorBoxShadow: decorStyle ? decorStyle.boxShadow : '',
    };

    // 7. Prepare third-party broad subtree observer on #chat for Phase 2 (1.8s CDP touch swipe)
    let touchObserverCallbacks = 0;
    const removedIdsObserved = new Set();
    let lastMutationObservedAt = 0;
    const thirdPartyObs = new MutationObserver((records) => {
        touchObserverCallbacks++;
        lastMutationObservedAt = performance.now();
        for (let i = 0; i < records.length; i++) {
            const rem = records[i]?.removedNodes;
            if (!rem) continue;
            for (let j = 0; j < rem.length; j++) {
                const tagId = rem[j]?.dataset?.benchRemovedId;
                if (tagId) removedIdsObserved.add(tagId);
            }
        }
    });
    thirdPartyObs.observe(chatEl, { childList: true, subtree: true });

    let removedTotalInjected = 0;
    window.__BENCH_V142_RUN_TOUCH_MUTATIONS__ = async (durationMs = 1800) => {
        touchObserverCallbacks = 0;
        removedIdsObserved.clear();
        removedTotalInjected = 0;
        const lastMesText = chatEl.querySelector('.mes:last-of-type .mes_text') || chatEl;
        const host = document.createElement('div');
        host.className = 'bench-mut-host';
        lastMesText.appendChild(host);
        await sleep(30);
        touchObserverCallbacks = 0;
        removedIdsObserved.clear();

        const startAt = performance.now();
        let tick = 0;
        const removableNodes = [];
        while (performance.now() - startAt < durationMs) {
            tick++;
            const badge = document.createElement('span');
            badge.className = 'bench-mut-badge';
            badge.textContent = 'm' + tick;
            if (tick % 4 === 1 && removedTotalInjected < 12) {
                removedTotalInjected++;
                badge.dataset.benchRemovedId = 'rem-' + removedTotalInjected;
                removableNodes.push(badge);
            }
            host.appendChild(badge);
            if (tick % 4 === 3 && removableNodes.length > 0) {
                const toRemove = removableNodes.shift();
                if (toRemove && toRemove.parentNode) toRemove.remove();
            }
            await sleep(32);
        }
        while (removableNodes.length > 0) {
            const toRemove = removableNodes.shift();
            if (toRemove && toRemove.parentNode) toRemove.remove();
        }
        await sleep(360);
        coalescerHandle?.flushNow?.();
        await sleep(60);
        return {
            touchObserverCallbacks,
            removedTotalInjected,
            removedPreservedCount: removedIdsObserved.size,
        };
    };

    // Interactive button click bypass check (runs after CDP taps #bench_interactive_btn)
    const btn = document.getElementById('bench_interactive_btn');
    const btnRect = btn.getBoundingClientRect();
    const chatRect = chatEl.getBoundingClientRect();

    let interactiveBypassFired = false;
    let interactiveBypassLatencyMs = -1;
    window.__BENCH_V142_ARM_INTERACTIVE_BYPASS__ = async () => {
        await waitForScrollIdle(3500);
        await sleep(120);
        window.__ST_STREAM_ACTIVE__ = true;
        interactiveBypassFired = false;
        interactiveBypassLatencyMs = -1;
        return {
            btnX: Math.round(btnRect.left + btnRect.width / 2),
            btnY: Math.round(btnRect.top + btnRect.height / 2),
        };
    };

    window.__BENCH_V142_TRIGGER_INTERACTIVE_MUTATION__ = async () => {
        const lastMesText = chatEl.querySelector('.mes:last-of-type .mes_text') || chatEl;
        const t0 = performance.now();
        const prevCount = touchObserverCallbacks;
        const probe = document.createElement('span');
        probe.textContent = 'click-response';
        lastMesText.appendChild(probe);
        const deadline = performance.now() + 260;
        while (performance.now() < deadline) {
            if (touchObserverCallbacks > prevCount) {
                interactiveBypassFired = true;
                interactiveBypassLatencyMs = Math.round((lastMutationObservedAt - t0) * 100) / 100;
                break;
            }
            await sleep(5);
        }
        window.__ST_STREAM_ACTIVE__ = false;
        probe.remove();
        return {
            interactiveBypassFired,
            interactiveBypassLatencyMs,
        };
    };

    // 8. Prompt parity assembly & .jsonl serialization
    const basePrompt = {
        model: 'bench-parity-v142',
        character: {
            name: fixture.character.name,
            description: fixture.character.description,
            first_mes: fixture.character.first_mes,
            character_book: fixture.character.data?.character_book || null,
        },
        messages: ctx.chat.map((m) => ({
            role: m.is_user ? 'user' : 'assistant',
            name: m.name,
            content: m.mes,
            mvu: m.extra?.mvu_state || null,
        })),
    };
    const finalPrompt = typeof interceptorHookFn === 'function' ? interceptorHookFn(basePrompt) : basePrompt;
    const promptPayload = JSON.stringify(finalPrompt);
    const serializedJsonl = [
        JSON.stringify(fixture.header),
        ...ctx.chat.map((m) => {
            const copy = { ...m };
            delete copy._benchRender;
            return JSON.stringify(copy);
        }),
    ].join('\\n');

    document.getElementById('bench_status').textContent = 'ready:' + variant + ':' + trialIdx;
    window.__BENCH_V142_PHASE1__ = {
        variant,
        trialIdx,
        tier: thinCtrl.tier,
        iosThinActive: thinCtrl.active === true,
        localChatTruncation: Number(globalThis.__ST_LOCAL_CHAT_TRUNCATION__) || 0,
        perfMemoryHidden: performance.memory === undefined,
        extFilterActiveGlobal: globalThis.__ST_V8_EXT_LOADER_FILTER_ACTIVE__ === true,
        extSkippedCount: Array.isArray(globalThis.__ST_LOCAL_EXT_SKIPPED__) ? globalThis.__ST_LOCAL_EXT_SKIPPED__.length : 0,
        extMetrics,
        mediaLruLimits,
        wiCacheStats,
        bgMeasure,
        decodedDomImgMB,
        totalDecodedImgMB: Math.round((decodedDomImgMB + (Number(bgMeasure.decodedMB) || 0)) * 100) / 100,
        chatDomNodes,
        totalDomNodes: domStats.domCount,
        dehydratedMesCount: domStats.dehydratedMesCount,
        inChatIframeTotal: inChatFrames.length,
        inChatIframeActive,
        inChatIframeDeferred,
        outsideThIframesTotal: outsideThIds.length,
        outsideThIframesLive,
        iframeThrashDelta,
        scrollBackRestored,
        scrollBackActiveIframes,
        ultraCssCheck,
        chatTouchBox: {
            x: Math.round(chatRect.left + chatRect.width / 2),
            topY: Math.round(chatRect.top + 80),
            bottomY: Math.round(chatRect.bottom - 80),
        },
        promptPayload,
        serializedJsonl,
        settingsAfter: settingsJson,
        backgroundSettingsAfter: backgroundSettings,
        saveSettingsCalls,
    };
}

runPhase1().catch((err) => {
    window.__BENCH_V142_ERROR__ = String(err?.stack || err?.message || err);
});
`;
}

/**
 * Starts ephemeral 127.0.0.1:0 HTTP server for browser modules, /img-proxy, simulated extensions,
 * and HTTP LAN cache warm-reload / hard-reload testing.
 * @param {Awaited<ReturnType<typeof buildBenchSandbox>>} sandbox
 * @param {ReturnType<typeof buildCanonicalChatFixture>} chatFixture
 * @param {ReturnType<typeof buildExtensionFixture>} extFixture
 * @param {ReturnType<typeof buildLanCacheFixture>} lanFixture
 */
async function startBenchHttpServer(sandbox, chatFixture, extFixture, lanFixture) {
    const benchHtml = buildBenchHtml();
    const benchClientJs = buildBenchClientJs();
    const lanCacheHtml = buildLanCacheHtml();
    const desktopHtml = buildDesktopCheckHtml();

    const fixtureJsonBuf = Buffer.from(JSON.stringify({
        header: chatFixture.header,
        chat: chatFixture.chat,
        character: chatFixture.character,
        pcSettings: chatFixture.pcSettings,
        extensions: extFixture.clientCandidates,
    }), 'utf8');

    const staticFiles = new Map([
        ['/ext/ios-thin-client.js', { abs: path.join(ROOT_DIR, 'extensions', 'ST-SpeedBoost', 'ios-thin-client.js'), ct: 'application/javascript; charset=utf-8' }],
        ['/ext/chat-viewport.js', { abs: path.join(ROOT_DIR, 'extensions', 'ST-SpeedBoost', 'chat-viewport.js'), ct: 'application/javascript; charset=utf-8' }],
        ['/ext/observer-coalescer.js', { abs: path.join(ROOT_DIR, 'extensions', 'ST-SpeedBoost', 'observer-coalescer.js'), ct: 'application/javascript; charset=utf-8' }],
        ['/ext/browser-doctor.js', { abs: path.join(ROOT_DIR, 'extensions', 'ST-SpeedBoost', 'browser-doctor.js'), ct: 'application/javascript; charset=utf-8' }],
        ['/ext/lag-doctor.js', { abs: path.join(ROOT_DIR, 'extensions', 'ST-SpeedBoost', 'lag-doctor.js'), ct: 'application/javascript; charset=utf-8' }],
        ['/ext/style.css', { abs: path.join(ROOT_DIR, 'extensions', 'ST-SpeedBoost', 'style.css'), ct: 'text/css; charset=utf-8' }],
        ['/tpl/st-v8-ext-loader.js', { abs: path.join(ROOT_DIR, 'templates', 'st-v8-ext-loader.js'), ct: 'application/javascript; charset=utf-8' }],
        ['/tpl/st-v10-plugin-client.js', { abs: path.join(ROOT_DIR, 'templates', 'st-v10-plugin-client.js'), ct: 'application/javascript; charset=utf-8' }],
        ['/tpl/st-v8-media-lru.js', { abs: path.join(ROOT_DIR, 'templates', 'st-v8-media-lru.js'), ct: 'application/javascript; charset=utf-8' }],
        ['/tpl/st-v8-wi-engine.js', { abs: path.join(ROOT_DIR, 'templates', 'st-v8-wi-engine.js'), ct: 'application/javascript; charset=utf-8' }],
        ['/tpl/st-v12-wasm-bridge.js', { abs: path.join(ROOT_DIR, 'templates', 'st-v12-wasm-bridge.js'), ct: 'application/javascript; charset=utf-8' }],
        ['/scripts/st-lagfix-core.wasm', { abs: path.join(ROOT_DIR, 'templates', 'st-lagfix-core.wasm'), ct: 'application/wasm' }],
    ]);

    /** @type {'A' | 'B' | 'DESKTOP'} */
    let activeCacheMode = 'B';
    const lanStats = {
        static200: 0,
        static304: 0,
        manifest200: 0,
        manifest304: 0,
        manifestNoCacheHeadersOk: true,
    };

    const resetLanStats = () => {
        lanStats.static200 = 0;
        lanStats.static304 = 0;
        lanStats.manifest200 = 0;
        lanStats.manifest304 = 0;
        lanStats.manifestNoCacheHeadersOk = true;
    };

    /**
     * @param {any} handler
     * @param {import('node:http').IncomingMessage} req
     * @param {import('node:http').ServerResponse} res
     * @param {URL} parsedUrl
     */
    const runPluginRoute = async (handler, req, res, parsedUrl) => {
        /** @type {Record<string, string>} */
        const query = {};
        for (const [k, v] of parsedUrl.searchParams.entries()) query[k] = v;
        const fakeReq = {
            method: req.method || 'GET',
            query,
            headers: req.headers,
            socket: req.socket,
            user: {
                profile: { handle: 'default-user', admin: true },
                directories: sandbox.dirs,
            },
        };
        let statusCode = 200;
        const fakeRes = {
            setHeader(/** @type {string} */ k, /** @type {string | number} */ v) { res.setHeader(k, v); },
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
            const queryStr = parsedUrl.search.replace(/^\?/, '');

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
            if (pathname === '/bench-lan-cache') {
                res.statusCode = 200;
                res.setHeader('Content-Type', 'text/html; charset=utf-8');
                res.setHeader('Cache-Control', 'no-store');
                res.end(lanCacheHtml);
                return;
            }
            if (pathname === '/bench-desktop') {
                res.statusCode = 200;
                res.setHeader('Content-Type', 'text/html; charset=utf-8');
                res.setHeader('Cache-Control', 'no-store');
                res.end(desktopHtml);
                return;
            }
            if (pathname === '/api/bench-fixture') {
                res.statusCode = 200;
                res.setHeader('Content-Type', 'application/json; charset=utf-8');
                res.setHeader('Cache-Control', 'no-store');
                res.end(fixtureJsonBuf);
                return;
            }

            const simExtAsset = extFixture.assetMap.get(pathname);
            if (simExtAsset) {
                res.statusCode = 200;
                res.setHeader('Content-Type', simExtAsset.contentType);
                res.setHeader('Cache-Control', 'no-store');
                res.setHeader('Content-Length', simExtAsset.body.length);
                res.end(simExtAsset.body);
                return;
            }

            const lanKey = queryStr ? `${pathname}?${queryStr}` : pathname;
            const lanEntry = lanFixture.get(lanKey);
            if (lanEntry) {
                const cc = activeCacheMode === 'A'
                    ? 'no-cache'
                    : computeStaticCacheControl(pathname, queryStr, activeCacheMode === 'DESKTOP');
                res.setHeader('Cache-Control', cc);
                res.setHeader('ETag', lanEntry.etag);
                if (lanEntry.kind === 'manifest' && cc !== 'no-cache') {
                    lanStats.manifestNoCacheHeadersOk = false;
                }
                const inm = String(req.headers['if-none-match'] || '').trim();
                if (inm && (inm === lanEntry.etag || inm === '*')) {
                    if (lanEntry.kind === 'manifest') lanStats.manifest304++;
                    else lanStats.static304++;
                    res.statusCode = 304;
                    res.end();
                    return;
                }
                if (lanEntry.kind === 'manifest') lanStats.manifest200++;
                else lanStats.static200++;
                res.statusCode = 200;
                res.setHeader('Content-Type', lanEntry.contentType);
                res.setHeader('Content-Length', lanEntry.body.length);
                res.end(lanEntry.body);
                return;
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
                await runPluginRoute(handler, req, res, parsedUrl);
                return;
            }

            if (pathname === '/api/plugins/st-lagfix-server/health') {
                const handler = sandbox.pluginRoutes.get.get('/health');
                await runPluginRoute(handler, req, res, parsedUrl);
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
        setCacheMode: (/** @type {'A' | 'B' | 'DESKTOP'} */ m) => { activeCacheMode = m; },
        resetLanStats,
        getLanStats: () => ({ ...lanStats }),
        close: () => new Promise((resolve) => server.close(() => resolve(undefined))),
    };
}

/**
 * Executes a single isolated headless Chromium mobile trial (375x667 2x DPR, 6x CPU throttle).
 * @param {{
 *   findBrowserExecutable: () => string | null,
 *   server: Awaited<ReturnType<typeof startBenchHttpServer>>,
 *   variant: 'A' | 'B',
 *   trialIdx: number,
 *   expectedSettingsSha: string,
 *   expectedBgSettingsSha: string,
 *   canonicalJsonlSha256: string,
 * }} opts
 */
async function runSingleMobileTrial(opts) {
    const browser = await launchCdpSession({
        findBrowserExecutable: opts.findBrowserExecutable,
        timeoutMs: 25000,
    });
    try {
        await browser.applyEmulationProfile({
            ...VIEWPORT_LOW_RAM_MOBILE,
            userAgent: UA_MOBILE_LOW_RAM,
        });
        browser.clearEvents();
        opts.server.setCacheMode(opts.variant);

        const benchUrl = `http://127.0.0.1:${opts.server.port}/bench?variant=${opts.variant}&trial=${opts.trialIdx}`;
        await browser.navigate(benchUrl, 30000);
        await browser.waitFor('Boolean(window.__BENCH_V142_PHASE1__ || window.__BENCH_V142_ERROR__)', 60000);

        const benchErr = await browser.evaluate('window.__BENCH_V142_ERROR__ || null', 5000);
        if (benchErr) {
            throw new Error(`Browser trial ${opts.variant}#${opts.trialIdx} error: ${benchErr}`);
        }

        const p1 = await browser.evaluate('window.__BENCH_V142_PHASE1__', 15000);

        // Phase 2: 1.8 s simulated touch swipe with real CDP touchStart/touchMove/touchEnd on #chat
        const box = p1.chatTouchBox;
        const mutPromise = browser.evaluate('window.__BENCH_V142_RUN_TOUCH_MUTATIONS__(1800)', 25000);
        const swipeStart = Date.now();
        for (let s = 0; s < 8 && (Date.now() - swipeStart) < 1750; s++) {
            const goingUp = s % 2 === 0;
            await browser.dispatchTouchSwipe({
                x: box.x,
                startY: goingUp ? box.bottomY : box.topY,
                endY: goingUp ? box.topY : box.bottomY,
                steps: 6,
                stepDelayMs: 40,
            });
            if ((Date.now() - swipeStart) < 1720) {
                await new Promise((r) => setTimeout(r, 15));
            }
        }
        const touchMetrics = await mutPromise;

        // Interactive <button> click bypass verification
        const btnPt = await browser.evaluate('window.__BENCH_V142_ARM_INTERACTIVE_BYPASS__()', 12000);
        await browser.tapPoint(btnPt.btnX, btnPt.btnY);
        const bypassMetrics = await browser.evaluate('window.__BENCH_V142_TRIGGER_INTERACTIVE_MUTATION__()', 10000);

        // Phase 3: Warm reload HTTP LAN 304 measurement within 30s window + hard reload cache bypass
        const lanUrl = `http://127.0.0.1:${opts.server.port}/bench-lan-cache`;
        opts.server.resetLanStats();
        await browser.navigate(lanUrl, 25000);
        await browser.waitFor('Boolean(window.__BENCH_LAN_RESULT__ || window.__BENCH_LAN_ERROR__)', 25000);
        const lanColdErr = await browser.evaluate('window.__BENCH_LAN_ERROR__ || null', 5000);
        if (lanColdErr) throw new Error(`LAN cold load error: ${lanColdErr}`);
        const lanColdRes = await browser.evaluate('window.__BENCH_LAN_RESULT__', 5000);
        const lanColdStats = opts.server.getLanStats();

        opts.server.resetLanStats();
        await browser.navigate('about:blank', 10000);
        await browser.navigate(lanUrl, 25000);
        await browser.waitFor('Boolean(window.__BENCH_LAN_RESULT__ || window.__BENCH_LAN_ERROR__)', 25000);
        const lanWarmRes = await browser.evaluate('window.__BENCH_LAN_RESULT__', 5000);
        const lanWarmStats = opts.server.getLanStats();

        opts.server.resetLanStats();
        await browser.reload({ ignoreCache: true, waitMs: 25000 });
        await browser.waitFor('Boolean(window.__BENCH_LAN_RESULT__ || window.__BENCH_LAN_ERROR__)', 25000);
        const lanHardStats = opts.server.getLanStats();

        const events = browser.getEvents();
        const promptSha256 = sha256Hex(String(p1.promptPayload || ''));
        const jsonlSha256 = sha256Hex(String(p1.serializedJsonl || ''));
        const settingsAfterSha = sha256Hex(JSON.stringify(p1.settingsAfter));
        const bgSettingsAfterSha = sha256Hex(JSON.stringify(p1.backgroundSettingsAfter));

        return {
            variant: opts.variant,
            trialIdx: opts.trialIdx,
            tier: String(p1.tier || ''),
            iosThinActive: Boolean(p1.iosThinActive),
            localChatTruncation: Number(p1.localChatTruncation) || 0,
            perfMemoryHidden: Boolean(p1.perfMemoryHidden),
            extFilterActiveGlobal: Boolean(p1.extFilterActiveGlobal),
            extSkippedCount: Number(p1.extSkippedCount) || 0,
            extMetrics: p1.extMetrics,
            mediaLruLimits: p1.mediaLruLimits,
            wiCacheStats: p1.wiCacheStats,
            bgMeasure: p1.bgMeasure,
            decodedDomImgMB: Number(p1.decodedDomImgMB) || 0,
            totalDecodedImgMB: Number(p1.totalDecodedImgMB) || 0,
            chatDomNodes: Number(p1.chatDomNodes) || 0,
            totalDomNodes: Number(p1.totalDomNodes) || 0,
            dehydratedMesCount: Number(p1.dehydratedMesCount) || 0,
            inChatIframeTotal: Number(p1.inChatIframeTotal) || 0,
            inChatIframeActive: Number(p1.inChatIframeActive) || 0,
            inChatIframeDeferred: Number(p1.inChatIframeDeferred) || 0,
            outsideThIframesTotal: Number(p1.outsideThIframesTotal) || 0,
            outsideThIframesLive: Number(p1.outsideThIframesLive) || 0,
            iframeThrashDelta: Number(p1.iframeThrashDelta) || 0,
            scrollBackRestored: Boolean(p1.scrollBackRestored),
            scrollBackActiveIframes: Number(p1.scrollBackActiveIframes),
            ultraCssCheck: p1.ultraCssCheck,
            touchObserverCallbacks: Number(touchMetrics?.touchObserverCallbacks) || 0,
            removedTotalInjected: Number(touchMetrics?.removedTotalInjected) || 0,
            removedPreservedCount: Number(touchMetrics?.removedPreservedCount) || 0,
            interactiveBypassFired: Boolean(bypassMetrics?.interactiveBypassFired),
            interactiveBypassLatencyMs: Number(bypassMetrics?.interactiveBypassLatencyMs),
            lanCache: {
                coldStatic200: lanColdStats.static200,
                warmStatic304: lanWarmStats.static304,
                warmStatic200: lanWarmStats.static200,
                warmManifestRevalidated: lanWarmStats.manifest200 + lanWarmStats.manifest304,
                warmManifestNoCacheOk: lanWarmStats.manifestNoCacheHeadersOk
                    && lanWarmRes?.assetManifestCc === 'no-cache'
                    && lanWarmRes?.extManifestCc === 'no-cache'
                    && lanColdRes?.assetManifestCc === 'no-cache'
                    && lanColdRes?.extManifestCc === 'no-cache',
                hardReloadStatic200: lanHardStats.static200,
                hardReloadStatic304: lanHardStats.static304,
            },
            promptSha256,
            jsonlSha256,
            chatSaveLossless: jsonlSha256 === opts.canonicalJsonlSha256,
            pcSettingsUntouched: settingsAfterSha === opts.expectedSettingsSha
                && bgSettingsAfterSha === opts.expectedBgSettingsSha
                && Number(p1.saveSettingsCalls) === 0,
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
 * Verifies zero behavior change on PC desktop (127.0.0.1 loopback + desktop UA).
 * @param {{ findBrowserExecutable: () => string | null, server: Awaited<ReturnType<typeof startBenchHttpServer>> }} opts
 */
async function runDesktopZeroRegressionCheck({ findBrowserExecutable, server }) {
    const browser = await launchCdpSession({ findBrowserExecutable, timeoutMs: 25000 });
    try {
        await browser.applyEmulationProfile({
            ...VIEWPORT_DESKTOP_PC,
            userAgent: UA_DESKTOP_PC,
        });
        browser.clearEvents();
        server.setCacheMode('DESKTOP');
        await browser.navigate(`http://127.0.0.1:${server.port}/bench-desktop`, 20000);
        await browser.waitFor('Boolean(window.__BENCH_DESKTOP_RESULT__ || window.__BENCH_DESKTOP_ERROR__)', 20000);
        const deskErr = await browser.evaluate('window.__BENCH_DESKTOP_ERROR__ || null', 5000);
        if (deskErr) throw new Error(`Desktop check error: ${deskErr}`);
        const res = await browser.evaluate('window.__BENCH_DESKTOP_RESULT__', 5000);
        const events = browser.getEvents();
        const pass = Boolean(
            res.tier === 'off'
            && res.active === false
            && res.hasJetsamClass === false
            && res.hasUltraClass === false
            && res.displayProxyAuto === false
            && res.extLoaded === res.extTotal
            && res.extSkippedCount === 0
            && res.jsCacheControl === 'no-cache'
            && res.cssCacheControl === 'no-cache'
            && events.jsExceptions.length === 0
            && events.httpErrors.length === 0
            && events.loadFailures.length === 0,
        );
        return { ...res, pass };
    } finally {
        await browser.close();
    }
}

/**
 * @param {Array<Awaited<ReturnType<typeof runSingleMobileTrial>>>} runs
 */
function summarizeVariant(runs) {
    const pick = (/** @type {(r: any) => number} */ fn) => runs.map(fn);
    return {
        trials: runs.length,
        tier: runs[0]?.tier || '',
        localChatTruncation: runs[0]?.localChatTruncation || 0,
        thirdPartyFilesMedian: Math.round(computeMedian(pick((r) => r.extMetrics.thirdPartyFilesLoaded))),
        thirdPartyBytesMedian: Math.round(computeMedian(pick((r) => r.extMetrics.thirdPartyBytesLoaded))),
        thirdPartyExtLoadedMedian: Math.round(computeMedian(pick((r) => r.extMetrics.thirdPartyLoaded))),
        extSkippedMedian: Math.round(computeMedian(pick((r) => r.extSkippedCount))),
        decodedImgMBMedian: round(computeMedian(pick((r) => r.totalDecodedImgMB)), 2),
        decodedImgMBP95: round(computeP95(pick((r) => r.totalDecodedImgMB)), 2),
        decodedDomImgMBMedian: round(computeMedian(pick((r) => r.decodedDomImgMB)), 2),
        bg1DecodedMBMedian: round(computeMedian(pick((r) => r.bgMeasure?.decodedMB || 0)), 2),
        bg1NaturalWidth: runs[0]?.bgMeasure?.width || 0,
        bg1NaturalHeight: runs[0]?.bgMeasure?.height || 0,
        inChatIframeActiveMedian: round(computeMedian(pick((r) => r.inChatIframeActive)), 2),
        inChatIframeActiveMax: Math.max(...pick((r) => r.inChatIframeActive)),
        scrollBackActiveIframesMax: Math.max(...pick((r) => r.scrollBackActiveIframes)),
        outsideThIframesLiveMin: Math.min(...pick((r) => r.outsideThIframesLive)),
        chatDomNodesMedian: Math.round(computeMedian(pick((r) => r.chatDomNodes))),
        chatDomNodesP95: Math.round(computeP95(pick((r) => r.chatDomNodes))),
        chatDomNodesMax: Math.max(...pick((r) => r.chatDomNodes)),
        totalDomNodesMedian: Math.round(computeMedian(pick((r) => r.totalDomNodes))),
        dehydratedMesMedian: Math.round(computeMedian(pick((r) => r.dehydratedMesCount))),
        touchObserverCallbacksMedian: round(computeMedian(pick((r) => r.touchObserverCallbacks)), 2),
        touchObserverCallbacksP95: round(computeP95(pick((r) => r.touchObserverCallbacks)), 2),
        interactiveBypassLatencyMsMedian: round(computeMedian(pick((r) => r.interactiveBypassLatencyMs)), 2),
        warmStatic304Median: Math.round(computeMedian(pick((r) => r.lanCache.warmStatic304))),
        warmStatic304P95: Math.round(computeP95(pick((r) => r.lanCache.warmStatic304))),
        warmManifestRevalidatedMin: Math.min(...pick((r) => r.lanCache.warmManifestRevalidated)),
        hardReloadStatic200Min: Math.min(...pick((r) => r.lanCache.hardReloadStatic200)),
        wiCacheLimit: runs[0]?.wiCacheStats?.limit ?? -1,
        wiCacheSizeMax: Math.max(...pick((r) => r.wiCacheStats?.size ?? 0)),
        mediaLruMaxEntries: runs[0]?.mediaLruLimits?.maxEntries ?? -1,
        mediaLruMaxDim: runs[0]?.mediaLruLimits?.maxDim ?? -1,
    };
}

async function main() {
    const opts = parseArgs(process.argv);
    const findBrowserExecutable = await loadBrowserFinder();
    const chatFixture = buildCanonicalChatFixture();
    const extFixture = buildExtensionFixture();
    const lanFixture = buildLanCacheFixture();

    const expectedSettingsSha = sha256Hex(JSON.stringify(chatFixture.pcSettings.settingsJson));
    const expectedBgSettingsSha = sha256Hex(JSON.stringify(chatFixture.pcSettings.backgroundSettings));
    const sandbox = await buildBenchSandbox(opts.stDir);
    /** @type {Awaited<ReturnType<typeof startBenchHttpServer>> | null} */
    let server = null;

    try {
        server = await startBenchHttpServer(sandbox, chatFixture, extFixture, lanFixture);

        /** @type {Array<Awaited<ReturnType<typeof runSingleMobileTrial>>>} */
        const runsA = [];
        /** @type {Array<Awaited<ReturnType<typeof runSingleMobileTrial>>>} */
        const runsB = [];
        /** @type {Array<Record<string, any>>} */
        const trialPairs = [];

        console.log(
            `Running ${opts.trials} alternating CDP low-RAM mobile (`
            + `${VIEWPORT_LOW_RAM_MOBILE.width}x${VIEWPORT_LOW_RAM_MOBILE.height} @${VIEWPORT_LOW_RAM_MOBILE.deviceScaleFactor}x, `
            + `${VIEWPORT_LOW_RAM_MOBILE.cpuThrottleRate}x CPU throttle) A/B trials...`,
        );

        for (let t = 0; t < opts.trials; t++) {
            const order = /** @type {Array<'A' | 'B'>} */ (t % 2 === 0 ? ['A', 'B'] : ['B', 'A']);
            /** @type {Record<'A' | 'B', Awaited<ReturnType<typeof runSingleMobileTrial>> | null>} */
            const pair = { A: null, B: null };

            for (const variant of order) {
                const run = await runSingleMobileTrial({
                    findBrowserExecutable,
                    server,
                    variant,
                    trialIdx: t,
                    expectedSettingsSha,
                    expectedBgSettingsSha,
                    canonicalJsonlSha256: chatFixture.canonicalJsonlSha256,
                });
                pair[variant] = run;
                if (variant === 'A') runsA.push(run);
                else runsB.push(run);
            }

            const a = /** @type {Awaited<ReturnType<typeof runSingleMobileTrial>>} */ (pair.A);
            const b = /** @type {Awaited<ReturnType<typeof runSingleMobileTrial>>} */ (pair.B);
            const extFilesRed = pctReduction(a.extMetrics.thirdPartyFilesLoaded, b.extMetrics.thirdPartyFilesLoaded);
            const extBytesRed = pctReduction(a.extMetrics.thirdPartyBytesLoaded, b.extMetrics.thirdPartyBytesLoaded);
            const imgRed = pctReduction(a.totalDecodedImgMB, b.totalDecodedImgMB);
            const touchRed = pctReduction(a.touchObserverCallbacks, b.touchObserverCallbacks);
            const warm304Red = pctReduction(a.lanCache.warmStatic304, b.lanCache.warmStatic304);
            const promptMatch = a.promptSha256 === b.promptSha256;

            trialPairs.push({
                trial: t + 1,
                order: order.join('->'),
                promptParitySha256Match: promptMatch,
                extFilesReductionPct: extFilesRed,
                extBytesReductionPct: extBytesRed,
                decodedImgReductionPct: imgRed,
                touchObserverReductionPct: touchRed,
                warm304ReductionPct: warm304Red,
            });

            console.log(
                `  Trial ${t + 1}/${opts.trials} (${order.join('->')}): `
                + `ext ${a.extMetrics.thirdPartyFilesLoaded}->${b.extMetrics.thirdPartyFilesLoaded} files (-${extFilesRed}%, bytes -${extBytesRed}%) | `
                + `VRAM ${a.totalDecodedImgMB}->${b.totalDecodedImgMB}MB (-${imgRed}%) | `
                + `iframe ${a.inChatIframeActive}->${b.inChatIframeActive} | `
                + `chatDOM ${a.chatDomNodes}->${b.chatDomNodes} | `
                + `touchMO ${a.touchObserverCallbacks}->${b.touchObserverCallbacks} (-${touchRed}%) | `
                + `warm304 ${a.lanCache.warmStatic304}->${b.lanCache.warmStatic304} (-${warm304Red}%)`,
            );
        }

        const desktopCheck = await runDesktopZeroRegressionCheck({ findBrowserExecutable, server });
        const origDiskImagesIntact = sandbox.verifyOriginalImagesIntact();

        const summaryA = summarizeVariant(runsA);
        const summaryB = summarizeVariant(runsB);

        const extFilesReductionPct = pctReduction(summaryA.thirdPartyFilesMedian, summaryB.thirdPartyFilesMedian);
        const extBytesReductionPct = pctReduction(summaryA.thirdPartyBytesMedian, summaryB.thirdPartyBytesMedian);
        const decodedImgReductionPct = pctReduction(summaryA.decodedImgMBMedian, summaryB.decodedImgMBMedian);
        const touchObserverReductionPct = pctReduction(summaryA.touchObserverCallbacksMedian, summaryB.touchObserverCallbacksMedian);
        const warm304ReductionPct = pctReduction(summaryA.warmStatic304Median, summaryB.warmStatic304Median);

        const allRuns = [...runsA, ...runsB];

        const extProtectionIntact = runsB.every((r) => (
            r.extFilterActiveGlobal
            && r.extMetrics.builtInLoaded === r.extMetrics.builtInTotal
            && r.extMetrics.coreLoaded === r.extMetrics.coreTotal
            && r.extMetrics.interceptorLoaded === r.extMetrics.interceptorTotal
            && r.extMetrics.dependencyLoaded === r.extMetrics.dependencyTotal
            && r.pcSettingsUntouched
        ));

        const ultraTierControlsIntact = runsB.every((r) => (
            r.tier === 'ultra'
            && r.localChatTruncation === 10
            && r.mediaLruLimits?.maxEntries === 4
            && r.mediaLruLimits?.maxDim === 768
            && r.wiCacheStats?.limit <= GATES.maxWiRegexCacheUltra
            && r.wiCacheStats?.size <= GATES.maxWiRegexCacheUltra
            && r.ultraCssCheck?.hasUltraClass === true
            && r.ultraCssCheck?.decorWillChange === 'auto'
            && r.ultraCssCheck?.decorBoxShadow === 'none'
        ));

        const iframeAndDomIntact = runsB.every((r) => (
            r.inChatIframeActive <= GATES.maxActiveInChatIframes
            && r.outsideThIframesLive === OUTSIDE_TH_IFRAME_IDS.length
            && r.iframeThrashDelta === 0
            && r.scrollBackRestored === true
            && r.scrollBackActiveIframes <= GATES.maxActiveInChatIframes
            && r.chatDomNodes <= GATES.maxChatDomNodes
        ));

        const touchIntegrityIntact = runsB.every((r) => (
            r.removedTotalInjected > 0
            && r.removedPreservedCount === r.removedTotalInjected
            && r.interactiveBypassFired === true
            && r.interactiveBypassLatencyMs >= 0
            && r.interactiveBypassLatencyMs < 120
        ));

        const lanCacheIntegrityIntact = runsB.every((r) => (
            r.lanCache.warmManifestRevalidated === 2
            && r.lanCache.warmManifestNoCacheOk === true
            && r.lanCache.hardReloadStatic200 === 26
            && r.lanCache.hardReloadStatic304 === 0
        ));

        const promptParitySha256Match = trialPairs.every((p) => p.promptParitySha256Match);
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
            extBootPayloadPass: extFilesReductionPct >= GATES.minExtFilesReductionPct
                && extBytesReductionPct >= GATES.minExtBytesReductionPct
                && extProtectionIntact,
            decodedImgVramPass: decodedImgReductionPct >= GATES.minDecodedImgReductionPct
                && origDiskImagesIntact,
            iframeAndDomBudgetPass: iframeAndDomIntact && ultraTierControlsIntact,
            touchObserverCoalescingPass: touchObserverReductionPct >= GATES.minTouchObserverReductionPct
                && touchIntegrityIntact,
            warmReloadLan304Pass: warm304ReductionPct >= GATES.minWarm304ReductionPct
                && lanCacheIntegrityIntact,
            promptAndJsonlParityPass: promptParitySha256Match && chatSaveLossless && pcSettingsUntouched,
            saveSafetyAuditPass,
            pcDesktopZeroRegressionPass: desktopCheck.pass,
            zeroFatalBrowserErrors,
        };

        const abGatePass = Object.values(gateChecks).every(Boolean);

        const report = {
            benchmark: 'ST-LagFix v14.2.0 Low-RAM Mobile CDP A/B',
            nodeVersion: process.version,
            viewport: VIEWPORT_LOW_RAM_MOBILE,
            trials: opts.trials,
            jimpEncoder: sandbox.getJimpSource(),
            fixture: {
                builtInExtensions: 3,
                thirdPartyExtensions: 20,
                chatTurns: CHAT_TURN_COUNT,
                chatImages: CHAT_IMAGE_TURNS.length,
                inlineBase64Images: BASE64_IMAGE_TURNS.length,
                inChatIframes: IFRAME_WIDGET_TURNS.length,
                outsideThIframes: OUTSIDE_TH_IFRAME_IDS.length,
                lanStaticAssets: 26,
                lanManifestEndpoints: 2,
            },
            summary: {
                A_v14_1_0_standard: summaryA,
                B_v14_2_0_ultra_slim: summaryB,
                deltas: {
                    extFilesReductionPct,
                    extBytesReductionPct,
                    decodedImgReductionPct,
                    chatDomReductionPct: pctReduction(summaryA.chatDomNodesMedian, summaryB.chatDomNodesMedian),
                    touchObserverReductionPct,
                    warm304ReductionPct,
                },
            },
            desktopZeroRegression: desktopCheck,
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
                    variant: r.variant,
                    trialIdx: r.trialIdx,
                    jsExceptions: r.fatalEvents.jsExceptions,
                    httpErrors: r.fatalEvents.httpErrors,
                    loadFailures: r.fatalEvents.loadFailures,
                    details: r.fatalEvents.details,
                })),
            AB_GATE_PASS: abGatePass,
            trialPairs,
        };

        console.log('\n=== ST-LagFix v14.2.0 Low-RAM Mobile (375x667 @2x, 6x CPU) A/B Summary ===');
        console.log(`Profile: ${VIEWPORT_LOW_RAM_MOBILE.width}x${VIEWPORT_LOW_RAM_MOBILE.height} @${VIEWPORT_LOW_RAM_MOBILE.deviceScaleFactor}x mobile, ${VIEWPORT_LOW_RAM_MOBILE.cpuThrottleRate}x CPU throttle | Trials: ${opts.trials} alternating | Encoder: ${report.jimpEncoder}`);
        console.log(`1. Extension Boot (3rd-party): A=${summaryA.thirdPartyFilesMedian} files (${(summaryA.thirdPartyBytesMedian / 1024).toFixed(1)} KB) -> B=${summaryB.thirdPartyFilesMedian} files (${(summaryB.thirdPartyBytesMedian / 1024).toFixed(1)} KB) | files -${extFilesReductionPct}%, bytes -${extBytesReductionPct}% (gate >= ${GATES.minExtFilesReductionPct}%) | protected/interceptor/deps intact=${extProtectionIntact}`);
        console.log(`2. Decoded Image VRAM (DOM + #bg1): A=${summaryA.decodedImgMBMedian} MB (P95 ${summaryA.decodedImgMBP95} MB, #bg1 ${summaryA.bg1NaturalWidth}x${summaryA.bg1NaturalHeight}) -> B=${summaryB.decodedImgMBMedian} MB (P95 ${summaryB.decodedImgMBP95} MB, #bg1 ${summaryB.bg1NaturalWidth}x${summaryB.bg1NaturalHeight}) | -${decodedImgReductionPct}% (gate >= ${GATES.minDecodedImgReductionPct}%) | origImagesSha256=${origDiskImagesIntact}`);
        console.log(`3. Active iframes & #chat DOM (30 turns): A=${summaryA.inChatIframeActiveMedian} iframes / ${summaryA.chatDomNodesMedian} DOM -> B=${summaryB.inChatIframeActiveMedian} (max ${summaryB.inChatIframeActiveMax}, gate <= ${GATES.maxActiveInChatIframes}) / ${summaryB.chatDomNodesMedian} (max ${summaryB.chatDomNodesMax}, gate <= ${GATES.maxChatDomNodes}) | outside TH=${summaryB.outsideThIframesLiveMin}/${OUTSIDE_TH_IFRAME_IDS.length} | scrollBackOk=${iframeAndDomIntact} | wiCache=${summaryB.wiCacheSizeMax}/${summaryB.wiCacheLimit}`);
        console.log(`4. Touch-Scroll Observer Coalescing (1.8s swipe): A=${summaryA.touchObserverCallbacksMedian} callbacks (P95 ${summaryA.touchObserverCallbacksP95}) -> B=${summaryB.touchObserverCallbacksMedian} callbacks (P95 ${summaryB.touchObserverCallbacksP95}) | -${touchObserverReductionPct}% (gate >= ${GATES.minTouchObserverReductionPct}%) | removedNodes=100%, interactiveBypass=${summaryB.interactiveBypassLatencyMsMedian}ms`);
        console.log(`5. Warm Reload HTTP LAN 304 (<30s): A=${summaryA.warmStatic304Median} 304s -> B=${summaryB.warmStatic304Median} 304s | -${warm304ReductionPct}% (gate >= ${GATES.minWarm304ReductionPct}%) | manifestsNoCache=${lanCacheIntegrityIntact} | hardReload200=${summaryB.hardReloadStatic200Min}/26`);
        console.log(`6. Integrity & Desktop Guard: promptSha256=${promptParitySha256Match} | jsonlLossless=${chatSaveLossless} | pcSettingsUntouched=${pcSettingsUntouched} | saveSafety=${sandbox.saveSafetyAudit.passedCount}/${sandbox.saveSafetyAudit.totalCount} | desktopZeroRegression=${desktopCheck.pass} | zeroFatalBrowserErrors=${zeroFatalBrowserErrors}`);
        console.log(`AB_GATE_PASS=${abGatePass}`);

        if (opts.json) {
            fs.writeFileSync(opts.json, JSON.stringify(report, null, 2), 'utf8');
            console.log(`Saved JSON report to: ${opts.json}`);
        }

        if (!abGatePass) {
            console.error('A/B gate failure details:', JSON.stringify({ gateChecks, desktopCheck, browserErrorSamples: report.browserErrorSamples }, null, 2));
            process.exitCode = 1;
        }
    } finally {
        if (server) await server.close();
        try {
            fs.rmSync(sandbox.tmpRoot, { recursive: true, force: true, maxRetries: 3, retryDelay: 150 });
        } catch {}
    }
}

main().catch((err) => {
    console.error(err);
    process.exit(1);
});

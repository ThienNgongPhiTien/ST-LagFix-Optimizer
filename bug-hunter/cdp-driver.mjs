import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SCROLL_SPEED_PROFILES, runScrollSpeedProfile } from './scroll-benchmark.mjs';

export const BENIGN_HTTP_RE = /(?:favicon\.ico|\/api\/sd\/comfy\/|\/chatu8_config\/|\/user\/images\/chatu8|\/user\/files\/|\/User%20Avatars\/|\/thumbnail\?type=persona|\/characters\/.*\.(?:png|webp|jpg)$|\/backgrounds\/|\/scripts\/extensions\/third-party\/[^/]+\/(?:assets\/)?locales\/[^/]+\.json|\/scripts\/world-info\/character-filters\.js)/i;

const THIRD_PARTY_SRCDOC_RE = /(?:@ about:srcdoc|\(about:srcdoc:\d+:\d+\))/i;
const THIRD_PARTY_EXT_RE = /\/scripts\/extensions\/third-party\/(?!ST-SpeedBoost\/)([^/:\s?#]+)/i;
const THIRD_PARTY_QR_CALLER_RE = /QuickReply(?:Api|Set)|component-generator/i;
const OWN_CODE_RE = /st-v(?:[89]|1\d)|st-speedboost|st-lagfix|st_lagfix/i;

export function filterFatalBrowserEvents(events = {}) {
    const rawJs = Array.isArray(events.jsExceptions) ? events.jsExceptions : [];
    const js = [];
    const thirdPartyIframeJs = [];
    const thirdPartyExtJs = [];
    for (const e of rawJs) {
        if (/^Event @ .*SillyTavern-Dialogue-Colorizer-Plus/i.test(e)) continue;
        if (!OWN_CODE_RE.test(e)) {
            if (THIRD_PARTY_SRCDOC_RE.test(e)) {
                thirdPartyIframeJs.push(e);
                continue;
            }
            const extMatch = THIRD_PARTY_EXT_RE.exec(e);
            if (extMatch || THIRD_PARTY_QR_CALLER_RE.test(e)) {
                thirdPartyExtJs.push(extMatch ? `[${extMatch[1]}] ${e}` : e);
                continue;
            }
        }
        js.push(e);
    }
    const http = (events.httpErrors || []).filter((u) => !BENIGN_HTTP_RE.test(u));
    const loadFails = (events.loadFailures || []).filter((u) => !BENIGN_HTTP_RE.test(u) && !/net::ERR_ABORTED/i.test(u));
    return {
        js,
        thirdPartyIframeJs,
        thirdPartyExtJs,
        http,
        loadFails,
        dialogs: [...(events.dialogs || [])],
    };
}

export function findBrowserExecutable() {
    const candidates = process.platform === 'win32'
        ? [
            'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
            'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
            'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
            'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
            process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Google', 'Chrome', 'Application', 'chrome.exe') : '',
        ]
        : process.platform === 'darwin'
            ? [
                '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
                '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
            ]
            : [
                '/usr/bin/google-chrome',
                '/usr/bin/chromium',
                '/usr/bin/chromium-browser',
                '/usr/bin/microsoft-edge',
            ];

    for (const c of candidates) {
        if (c && fs.existsSync(c)) return c;
    }
    return null;
}

/**
 * Hardened zero-dependency Chrome DevTools Protocol driver using Node's built-in globalThis.WebSocket.
 * Defaults to a real visible GPU window (`headless = false`) with real CDP mouse/wheel input helpers.
 */
export async function launchHeadlessBrowser({ timeoutMs = 20000, headless = false, tempBaseDir = '', keepTemp = false } = {}) {
    if (typeof globalThis.WebSocket !== 'function') return null;
    const exe = findBrowserExecutable();
    if (!exe) return null;

    const isHeadless = headless === true;
    const resolvedTempBase = tempBaseDir ? path.resolve(String(tempBaseDir)) : os.tmpdir();
    fs.mkdirSync(resolvedTempBase, { recursive: true });
    const userDataDir = fs.mkdtempSync(path.join(resolvedTempBase, 'st-bughunter-cdp-'));
    const args = [
        ...(isHeadless ? ['--headless=new', '--disable-gpu'] : []),
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-background-networking',
        '--disable-backgrounding-occluded-windows',
        '--disable-renderer-backgrounding',
        '--disable-background-timer-throttling',
        '--disable-extensions',
        '--mute-audio',
        '--window-size=1366,900',
        ...(isHeadless ? [] : ['--window-position=50,35']),
        '--remote-debugging-port=0',
        `--user-data-dir=${userDataDir}`,
        'about:blank',
    ];

    const proc = spawn(exe, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: isHeadless });

    const killProc = async () => {
        try { proc.kill('SIGKILL'); } catch {}
        if (process.platform === 'win32' && proc.pid) {
            await new Promise((resolve) => {
                const k = spawn('taskkill', ['/F', '/T', '/PID', String(proc.pid)], { stdio: 'ignore', windowsHide: true });
                k.on('exit', resolve);
                k.on('error', resolve);
            });
        }
        if (!keepTemp) {
            try { fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 150 }); } catch {}
        }
    };

    let wsUrl = '';
    try {
        const activePortFile = path.join(userDataDir, 'DevToolsActivePort');
        wsUrl = await new Promise((resolve, reject) => {
            let buf = '';
            let settled = false;
            const cleanup = () => {
                proc.stderr.off('data', onChunk);
                proc.stdout.off('data', onChunk);
                proc.off('exit', onExit);
                clearInterval(activePortPoll);
                clearTimeout(timer);
            };
            const finish = (url) => {
                if (settled) return;
                settled = true;
                cleanup();
                buf = '';
                resolve(url);
            };
            const timer = setTimeout(() => {
                if (!settled) {
                    settled = true;
                    cleanup();
                    reject(new Error('Timed out waiting for DevTools listening port'));
                }
            }, timeoutMs);
            const activePortPoll = setInterval(() => {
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
            const onChunk = (chunk) => {
                if (settled) return;
                buf += chunk.toString('utf8');
                const m = buf.match(/DevTools listening on (ws:\/\/[^\s\r\n]+)/);
                if (m) {
                    finish(m[1]);
                } else if (buf.length > 16384) {
                    buf = buf.slice(-4096);
                }
            };
            const onExit = (code) => {
                if (!settled) {
                    settled = true;
                    cleanup();
                    reject(new Error(`Browser exited early with code ${code}: ${buf.slice(0, 300)}`));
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
            || targets[0];
        if (!pageTarget?.webSocketDebuggerUrl) {
            throw new Error('No inspectable CDP page target found');
        }

        const ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
        await new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error('CDP WebSocket connect timeout')), 8000);
            ws.addEventListener('open', () => { clearTimeout(timer); resolve(); }, { once: true });
            ws.addEventListener('error', () => { clearTimeout(timer); reject(new Error('CDP WebSocket error')); }, { once: true });
        });

        let msgId = 0;
        const pending = new Map();
        const jsExceptions = [];
        const consoleErrors = [];
        const httpErrors = [];
        const loadFailures = [];
        const dialogs = [];
        const reqUrls = new Map();
        let loadWaiters = [];

        const rejectAllPending = (reason) => {
            for (const [id, entry] of pending.entries()) {
                pending.delete(id);
                clearTimeout(entry.timer);
                entry.reject(new Error(reason));
            }
            for (const w of loadWaiters.splice(0)) w();
        };

        ws.addEventListener('close', () => rejectAllPending('CDP WebSocket closed unexpectedly'));
        ws.addEventListener('error', () => rejectAllPending('CDP WebSocket transport error'));

        const send = (method, params = {}, cmdTimeout = 10000) => new Promise((resolve, reject) => {
            if (ws.readyState !== WebSocket.OPEN) {
                reject(new Error(`CDP WebSocket is not open (state=${ws.readyState})`));
                return;
            }
            const id = ++msgId;
            const timer = setTimeout(() => {
                pending.delete(id);
                reject(new Error(`CDP timeout on ${method}`));
            }, cmdTimeout);
            pending.set(id, { resolve, reject, timer });
            ws.send(JSON.stringify({ id, method, params }));
        });

        ws.addEventListener('message', (ev) => {
            let msg;
            try { msg = JSON.parse(String(ev.data)); } catch { return; }
            if (msg.id && pending.has(msg.id)) {
                const { resolve, reject, timer } = pending.get(msg.id);
                pending.delete(msg.id);
                clearTimeout(timer);
                if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
                else resolve(msg.result || {});
                return;
            }
            if (msg.method === 'Page.loadEventFired') {
                for (const w of loadWaiters.splice(0)) w();
            } else if (msg.method === 'Page.javascriptDialogOpening') {
                dialogs.push(`${msg.params?.type || 'dialog'}: ${msg.params?.message || ''}`);
                void send('Page.handleJavaScriptDialog', { accept: true }).catch(() => {});
            } else if (msg.method === 'Runtime.exceptionThrown') {
                const d = msg.params?.exceptionDetails;
                const base = d?.exception?.description || d?.exception?.value || d?.text || 'Uncaught JS Exception';
                const loc = d?.url ? ` @ ${d.url}:${(d.lineNumber ?? 0) + 1}` : '';
                const stackTop = d?.stackTrace?.callFrames?.[0];
                const frameLoc = !d?.url && stackTop?.url ? ` @ ${stackTop.url}:${(stackTop.lineNumber ?? 0) + 1}` : '';
                jsExceptions.push(`${String(base).split('\n').slice(0, 3).join(' | ')}${loc || frameLoc}`);
            } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') {
                const txt = (msg.params.args || []).map((a) => a.value ?? a.description ?? '').join(' ').trim();
                if (txt) consoleErrors.push(txt.slice(0, 260));
            } else if (msg.method === 'Network.requestWillBeSent') {
                const reqId = msg.params?.requestId;
                const url = msg.params?.request?.url;
                if (reqId && url) {
                    if (reqUrls.size > 500) reqUrls.clear();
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
                if (/^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?\//i.test(url)) {
                    loadFailures.push(`${msg.params?.errorText || 'LOAD_FAILED'} ${url}`);
                }
            }
        });

        await send('Page.enable');
        await send('Runtime.enable');
        await send('Network.enable');

        return {
            exe,
            headless: isHeadless,
            pid: proc.pid || null,
            async navigate(url, waitMs = 20000) {
                await this.evaluate(`(() => {
                    try { window.onbeforeunload = null; } catch {}
                    try { document.querySelectorAll('dialog[open]').forEach((d) => d.close?.()); } catch {}
                })()`, 2000).catch(() => {});
                let loadResolve;
                const loadDone = new Promise((r) => { loadResolve = r; });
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
                        const st = await this.evaluate('document.readyState', 3000).catch(() => '');
                        if (st === 'complete' || st === 'interactive') break;
                        await new Promise((r) => setTimeout(r, 100));
                    }
                    if (!isHeadless) {
                        await send('Page.bringToFront').catch(() => {});
                    }
                } finally {
                    loadWaiters = loadWaiters.filter((w) => w !== loadResolve);
                }
            },
            async reload(waitMs = 20000) {
                await this.evaluate(`(() => {
                    try { window.onbeforeunload = null; } catch {}
                    try { document.querySelectorAll('dialog[open]').forEach((d) => d.close?.()); } catch {}
                })()`, 2000).catch(() => {});
                let loadResolve;
                const loadDone = new Promise((r) => { loadResolve = r; });
                loadWaiters.push(loadResolve);
                try {
                    await send('Page.reload', { ignoreCache: false }, waitMs);
                    const deadline = Date.now() + waitMs;
                    await Promise.race([
                        loadDone,
                        new Promise((r) => setTimeout(r, Math.max(2000, waitMs - 500))),
                    ]);
                    while (Date.now() < deadline) {
                        const st = await this.evaluate('document.readyState', 3000).catch(() => '');
                        if (st === 'complete' || st === 'interactive') break;
                        await new Promise((r) => setTimeout(r, 100));
                    }
                    if (!isHeadless) {
                        await send('Page.bringToFront').catch(() => {});
                    }
                } finally {
                    loadWaiters = loadWaiters.filter((w) => w !== loadResolve);
                }
            },
            async evaluate(expr, evalTimeout = 18000) {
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
            },
            async waitFor(predicateExpr, waitTimeout = 12000) {
                const deadline = Date.now() + waitTimeout;
                const perPollTimeout = Math.min(6000, Math.max(3000, Math.floor(waitTimeout / 3)));
                while (Date.now() < deadline) {
                    try {
                        const ok = await this.evaluate(predicateExpr, perPollTimeout);
                        if (ok) return true;
                    } catch {}
                    await new Promise((r) => setTimeout(r, 150));
                }
                throw new Error(`Timed out waiting for: ${predicateExpr}`);
            },
            async setViewport({ width = 1366, height = 900, mobile = false, deviceScaleFactor = 1 } = {}) {
                if (!isHeadless && !mobile) {
                    await send('Emulation.clearDeviceMetricsOverride').catch(() => {});
                    return;
                }
                await send('Emulation.setDeviceMetricsOverride', {
                    width,
                    height,
                    deviceScaleFactor,
                    mobile,
                });
            },
            async showClickPulse(x, y, label = '') {
                if (!Number.isFinite(x) || !Number.isFinite(y)) return;
                await this.evaluate(`(() => {
                    try {
                        let host = document.getElementById('bh-click-pulse-layer');
                        if (!host) {
                            host = document.createElement('div');
                            host.id = 'bh-click-pulse-layer';
                            host.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647;overflow:hidden;';
                            document.documentElement.appendChild(host);
                        }
                        const dot = document.createElement('div');
                        dot.style.cssText = 'position:fixed;left:' + (${Math.round(x)} - 14) + 'px;top:' + (${Math.round(y)} - 14) + 'px;width:28px;height:28px;border-radius:50%;border:3px solid #38bdf8;background:rgba(56,189,248,0.28);box-shadow:0 0 14px rgba(56,189,248,0.85);transition:transform 0.32s ease,opacity 0.32s ease;pointer-events:none;';
                        host.appendChild(dot);
                        const lbl = ${JSON.stringify(String(label || '').slice(0, 48))};
                        let tag = null;
                        if (lbl) {
                            tag = document.createElement('div');
                            tag.textContent = lbl;
                            tag.style.cssText = 'position:fixed;left:' + Math.min(window.innerWidth - 180, Math.max(8, ${Math.round(x)} + 16)) + 'px;top:' + Math.max(8, ${Math.round(y)} - 24) + 'px;padding:3px 8px;border-radius:6px;background:rgba(15,23,42,0.92);color:#e0f2fe;border:1px solid rgba(56,189,248,0.55);font:600 11.5px/1.3 system-ui,sans-serif;pointer-events:none;';
                            host.appendChild(tag);
                        }
                        requestAnimationFrame(() => {
                            dot.style.transform = 'scale(1.45)';
                            dot.style.opacity = '0';
                            if (tag) tag.style.opacity = '0.85';
                        });
                        setTimeout(() => {
                            try { dot.remove(); } catch {}
                            try { if (tag) tag.remove(); } catch {}
                        }, 420);
                    } catch {}
                })()`, 2000).catch(() => {});
            },
            async realClick(selectorOrPoint, { pauseMs = 280, label = '' } = {}) {
                let pt = null;
                let selStr = '';
                if (selectorOrPoint && typeof selectorOrPoint === 'object' && Number.isFinite(selectorOrPoint.x) && Number.isFinite(selectorOrPoint.y)) {
                    pt = { ok: true, x: selectorOrPoint.x, y: selectorOrPoint.y };
                } else {
                    selStr = String(selectorOrPoint || '');
                    pt = await this.evaluate(`(() => {
                        try {
                            document.querySelectorAll('#toast-container .toast').forEach((t) => { t.style.pointerEvents = 'none'; });
                        } catch {}
                        const el = document.querySelector(${JSON.stringify(selStr)});
                        if (!el) return { ok: false, reason: 'missing' };
                        const r0 = el.getBoundingClientRect();
                        const inView = r0 && r0.width > 0 && r0.height > 0 && r0.top >= 56 && r0.bottom <= window.innerHeight - 12 && r0.left >= 0 && r0.right <= window.innerWidth;
                        if (!inView) {
                            try { el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' }); } catch {}
                        }
                        const r = el.getBoundingClientRect();
                        if (!r || r.width <= 0 || r.height <= 0) return { ok: false, reason: 'zero-rect' };
                        const x = Math.round(r.left + r.width / 2);
                        const y = Math.round(r.top + r.height / 2);
                        const topEl = document.elementFromPoint(x, y);
                        const covered = Boolean(topEl && !el.contains(topEl) && !topEl.contains(el));
                        window.__bhClickHit = false;
                        el.addEventListener('click', () => { window.__bhClickHit = true; }, { capture: true, once: true });
                        return { ok: true, x, y, covered };
                    })()`, 5000).catch(() => ({ ok: false, reason: 'eval-err' }));
                }
                if (!pt || !pt.ok) return pt || { ok: false };
                if (pauseMs > 0) {
                    await this.showClickPulse(pt.x, pt.y, label);
                }
                if (pt.covered && selStr) {
                    await this.evaluate(`document.querySelector(${JSON.stringify(selStr)})?.click?.()`, 3000).catch(() => {});
                    if (pauseMs > 0) await new Promise((r) => setTimeout(r, pauseMs));
                    return { ...pt, fallbackDomClick: true };
                }
                await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pt.x, y: pt.y, button: 'none' }, 10000);
                await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: pt.x, y: pt.y, button: 'left', clickCount: 1 }, 10000);
                await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pt.x, y: pt.y, button: 'left', clickCount: 1 }, 10000);
                if (selStr) {
                    const hit = await this.evaluate(`Boolean(window.__bhClickHit)`, 2000).catch(() => true);
                    if (!hit) {
                        await this.evaluate(`document.querySelector(${JSON.stringify(selStr)})?.click?.()`, 3000).catch(() => {});
                        pt = { ...pt, fallbackDomClick: true };
                    }
                }
                if (pauseMs > 0) {
                    await new Promise((r) => setTimeout(r, pauseMs));
                }
                return pt;
            },
            async realWheelScroll(selector, { steps = 6, deltaY = 360, pauseMs = 35 } = {}) {
                const pt = await this.evaluate(`(() => {
                    const el = document.querySelector(${JSON.stringify(String(selector || ''))});
                    if (!el) return { ok: false };
                    const r = el.getBoundingClientRect();
                    if (!r || r.width <= 0 || r.height <= 0) return { ok: false };
                    return { ok: true, x: Math.round(r.left + Math.min(r.width / 2, r.width - 20)), y: Math.round(r.top + Math.min(r.height / 2, r.height - 20)) };
                })()`, 5000).catch(() => ({ ok: false }));
                if (!pt || !pt.ok) return false;
                await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pt.x, y: pt.y, button: 'none' }, 10000);
                for (let i = 0; i < steps; i++) {
                    await send('Input.dispatchMouseEvent', {
                        type: 'mouseWheel',
                        x: pt.x,
                        y: pt.y,
                        deltaX: 0,
                        deltaY,
                    }, 10000);
                    if (pauseMs > 0) await new Promise((r) => setTimeout(r, pauseMs));
                }
                return true;
            },
            async realVariedScroll(selector, { cycles = 6, fastOnly = false } = {}) {
                const pt = await this.evaluate(`(() => {
                    const el = document.querySelector(${JSON.stringify(String(selector || ''))});
                    if (!el) return { ok: false };
                    const r = el.getBoundingClientRect();
                    if (!r || r.width <= 0 || r.height <= 0) return { ok: false };
                    return { ok: true, x: Math.round(r.left + Math.min(r.width / 2, r.width - 20)), y: Math.round(r.top + Math.min(r.height / 2, r.height - 20)) };
                })()`, 5000).catch(() => ({ ok: false }));
                if (!pt || !pt.ok) return false;
                await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pt.x, y: pt.y, button: 'none' }, 4000);
                const pattern = fastOnly
                    ? [
                        { dir: -1, steps: 4, delta: 520, pauseMs: 0 },
                        { dir: 1, steps: 4, delta: 520, pauseMs: 0 },
                        { dir: -1, steps: 5, delta: 480, pauseMs: 0 },
                        { dir: 1, steps: 5, delta: 480, pauseMs: 0 },
                        { dir: -1, steps: 4, delta: 520, pauseMs: 0 },
                        { dir: 1, steps: 4, delta: 520, pauseMs: 0 },
                    ]
                    : [
                        { dir: -1, steps: 4, delta: 150, pauseMs: 48 }, // Up slow gentle
                        { dir: 1, steps: 4, delta: 480, pauseMs: 10 },  // Down fast
                        { dir: -1, steps: 4, delta: 500, pauseMs: 10 }, // Up fast
                        { dir: 1, steps: 4, delta: 150, pauseMs: 48 },  // Down slow gentle
                        { dir: -1, steps: 4, delta: 360, pauseMs: 22 }, // Up medium
                        { dir: 1, steps: 5, delta: 480, pauseMs: 10 },  // Down fast to bottom
                    ];
                const total = Math.max(1, Math.min(pattern.length, Number(cycles) || 6));
                for (let c = 0; c < total; c++) {
                    const p = pattern[c % pattern.length];
                    for (let i = 0; i < p.steps; i++) {
                        await send('Input.dispatchMouseEvent', {
                            type: 'mouseWheel',
                            x: pt.x,
                            y: pt.y,
                            deltaX: 0,
                            deltaY: p.dir * p.delta,
                        }, 4000);
                        if (p.pauseMs > 0) await new Promise((r) => setTimeout(r, p.pauseMs));
                    }
                }
                return true;
            },
            async uploadFile(selector, filePaths = []) {
                const files = (Array.isArray(filePaths) ? filePaths : [filePaths])
                    .map((p) => path.resolve(String(p)));
                await send('DOM.enable', {}, 5000).catch(() => {});
                const docRes = await send('DOM.getDocument', { depth: -1, pierce: true }, 8000);
                const rootNodeId = docRes?.root?.nodeId;
                if (!rootNodeId) throw new Error('DOM.getDocument failed');
                const qRes = await send('DOM.querySelector', {
                    nodeId: rootNodeId,
                    selector: String(selector),
                }, 5000);
                const nodeId = qRes?.nodeId;
                if (!nodeId) throw new Error(`uploadFile selector not found: ${selector}`);
                await send('DOM.setFileInputFiles', { nodeId, files }, 8000);
                return files.length;
            },
            async measureScrollMultiSpeed(selector = '#chat', { profiles = SCROLL_SPEED_PROFILES, withTrace = false } = {}) {
                const results = [];
                for (const profile of profiles) {
                    const traceCollector = withTrace ? {
                        _events: [],
                        async start() {
                            this._events = [];
                            await send('Tracing.start', {
                                categories: 'devtools.timeline,blink.user_timing',
                                transferMode: 'ReportEvents',
                            }, 8000);
                        },
                        async end() {
                            return await new Promise((resolve) => {
                                const origHandler = ws.onmessage;
                                const timer = setTimeout(() => { ws.onmessage = origHandler; resolve(this._events); }, 10000);
                                ws.onmessage = (e) => {
                                    try {
                                        const m = JSON.parse(e.data);
                                        if (m.method === 'Tracing.dataCollected' && m.params?.value) {
                                            this._events.push(...m.params.value);
                                            return;
                                        }
                                        if (m.method === 'Tracing.tracingComplete') {
                                            clearTimeout(timer);
                                            ws.onmessage = origHandler;
                                            resolve(this._events);
                                            return;
                                        }
                                    } catch {}
                                    origHandler?.(e);
                                };
                                send('Tracing.end', {}, 8000).catch(() => {
                                    clearTimeout(timer);
                                    ws.onmessage = origHandler;
                                    resolve(this._events);
                                });
                            });
                        },
                    } : null;
                    const r = await runScrollSpeedProfile({
                        send: (m, p) => send(m, p, 8000),
                        evaluate: (expr, t) => this.evaluate(expr, t || 30000),
                        selector,
                        profile,
                        traceCollector,
                    });
                    if (r) results.push(r);
                }
                return results;
            },
            async measureScrollAndLongTasks(selector, { cycles = 6 } = {}) {
                return await this.evaluate(`(async () => {
                    const el = document.querySelector(${JSON.stringify(String(selector || ''))});
                    const ltList = [];
                    let ltObs = null;
                    if (typeof PerformanceObserver !== 'undefined') {
                        try {
                            ltObs = new PerformanceObserver((list) => {
                                for (const entry of list.getEntries()) {
                                    ltList.push(entry.duration || 0);
                                }
                            });
                            ltObs.observe({ entryTypes: ['longtask'] });
                        } catch {}
                    }
                    const deltas = [];
                    let scrollHeightJumps = 0;
                    let scrollHeightShiftPx = 0;
                    let lastSH = el ? el.scrollHeight : 0;
                    let ro = null;
                    if (typeof ResizeObserver !== 'undefined' && el) {
                        ro = new ResizeObserver(() => {
                            const curSH = el.scrollHeight;
                            const dsh = Math.abs(curSH - lastSH);
                            if (dsh >= 2) {
                                scrollHeightJumps++;
                                scrollHeightShiftPx += dsh;
                                lastSH = curSH;
                            }
                        });
                        try { ro.observe(el); } catch {}
                    }
                    try {
                        await new Promise((resolve) => requestAnimationFrame(resolve));
                        let lastTs = performance.now();
                        const maxScroll = el ? Math.max(0, el.scrollHeight - el.clientHeight) : 0;
                        const initTop = el ? el.scrollTop : 0;
                        const phases = Math.max(1, Math.min(8, Number(${Number(cycles) || 6})));
                        const baseTargets = [0.75, 0.2, 0.85, 0.45, 0.05, 1.0, 0.35, 0.9];
                        const subSteps = [4, 2, 2, 4, 2, 2, 3, 2];
                        let prevFrac = maxScroll > 0 ? Math.max(0, Math.min(1, initTop / maxScroll)) : 1;
                        for (let p = 0; p < phases; p++) {
                            const tf = baseTargets[p % baseTargets.length];
                            const nf = subSteps[p % subSteps.length];
                            for (let f = 1; f <= nf; f++) {
                                const frac = prevFrac + ((tf - prevFrac) * f) / nf;
                                await new Promise((resolve) => requestAnimationFrame((now) => {
                                    deltas.push(now - lastTs);
                                    lastTs = now;
                                    if (el && maxScroll > 10) {
                                        el.scrollTop = Math.round(maxScroll * frac);
                                    }
                                    resolve();
                                }));
                            }
                            prevFrac = tf;
                        }
                        if (el) {
                            const endSH = el.scrollHeight;
                            const dsh = Math.abs(endSH - lastSH);
                            if (dsh >= 2) {
                                scrollHeightJumps++;
                                scrollHeightShiftPx += dsh;
                            }
                        }
                    } finally {
                        if (ro) { try { ro.disconnect(); } catch {} }
                        if (ltObs) { try { ltObs.disconnect(); } catch {} }
                    }
                    deltas.sort((a, b) => a - b);
                    const medFrameMs = deltas.length ? +deltas[Math.floor(deltas.length / 2)].toFixed(1) : 0;
                    const p95FrameMs = deltas.length ? +deltas[Math.min(deltas.length - 1, Math.floor(deltas.length * 0.95))].toFixed(1) : 0;
                    const maxFrameMs = deltas.length ? +deltas[deltas.length - 1].toFixed(1) : 0;
                    const scrollFpsMed = medFrameMs > 0 ? Math.min(240, Math.round(1000 / medFrameMs)) : 0;
                    const scrollFpsMin = maxFrameMs > 0 ? Math.min(240, Math.round(1000 / maxFrameMs)) : 0;
                    const tbtMs = Math.round(ltList.reduce((acc, d) => acc + Math.max(0, d - 50), 0));
                    const heapMB = performance.memory ? +(performance.memory.usedJSHeapSize / 1048576).toFixed(1) : null;
                    return {
                        scrollFpsMed,
                        scrollFpsMin,
                        medFrameMs,
                        p95FrameMs,
                        maxFrameMs,
                        scrollHeightJumps,
                        scrollHeightShiftPx,
                        longTaskCount: ltList.length,
                        tbtMs,
                        heapMB,
                        domNodes: document.getElementsByTagName('*').length,
                        iframes: document.querySelectorAll('iframe').length,
                    };
                })()`, 24000);
            },
            async collectGarbage() {
                if (ws.readyState !== WebSocket.OPEN) return false;
                try {
                    await send('HeapProfiler.enable', {}, 5000).catch(() => {});
                    await send('HeapProfiler.collectGarbage', {}, 8000).catch(() => {});
                    await new Promise((r) => setTimeout(r, 120));
                    await send('HeapProfiler.collectGarbage', {}, 8000).catch(() => {});
                    return true;
                } catch {
                    return false;
                }
            },
            async switchTabAndReturn({
                rounds = 3,
                awayMs = 1400,
                awayUrl = 'data:text/html,<title>Other%20Tab</title><h1>Tab%20Khac%20-%20ST%20Bug%20Hunter</h1>',
            } = {}) {
                if (ws.readyState !== WebSocket.OPEN) {
                    throw new Error('CDP WebSocket is not open for switchTabAndReturn');
                }
                const targetRounds = Math.max(1, Math.min(10, Math.round(Number(rounds) || 3)));
                const targetAwayMs = Math.max(200, Math.round(Number(awayMs) || 1400));
                const openUrl = `${debugOrigin}/json/new?${encodeURIComponent(awayUrl)}`;
                let res = await fetch(openUrl, { method: 'PUT' });
                if (!res.ok) {
                    res = await fetch(openUrl);
                }
                if (!res.ok) {
                    throw new Error(`Failed to open second browser tab (HTTP ${res.status})`);
                }
                const otherTab = await res.json();
                const otherTabId = otherTab?.id;
                if (!otherTabId) {
                    throw new Error('Second browser tab did not return a target id');
                }

                let hiddenObservedCount = 0;
                let visibleReturnedCount = 0;
                const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
                try {
                    for (let i = 0; i < targetRounds; i++) {
                        await fetch(`${debugOrigin}/json/activate/${otherTabId}`);
                        const tStart = Date.now();
                        const hideDeadline = tStart + Math.max(1500, targetAwayMs);
                        let sawHidden = false;
                        while (Date.now() < hideDeadline) {
                            const vis = await this.evaluate('document.visibilityState', 3000).catch(() => '');
                            if (vis === 'hidden') {
                                sawHidden = true;
                                break;
                            }
                            await sleep(60);
                        }
                        if (sawHidden) hiddenObservedCount++;
                        const remaining = targetAwayMs - (Date.now() - tStart);
                        if (remaining > 0) await sleep(remaining);

                        await fetch(`${debugOrigin}/json/activate/${pageTarget.id}`);
                        await send('Page.bringToFront').catch(() => {});
                        const visDeadline = Date.now() + 2000;
                        let sawVisible = false;
                        while (Date.now() < visDeadline) {
                            const vis = await this.evaluate('document.visibilityState', 3000).catch(() => '');
                            if (vis === 'visible') {
                                sawVisible = true;
                                break;
                            }
                            await sleep(60);
                        }
                        if (sawVisible) visibleReturnedCount++;
                    }
                    return {
                        roundsRequested: targetRounds,
                        hiddenObservedCount,
                        visibleReturnedCount,
                        closedOtherTab: true,
                    };
                } finally {
                    await fetch(`${debugOrigin}/json/close/${otherTabId}`).catch(() => {});
                    await fetch(`${debugOrigin}/json/activate/${pageTarget.id}`).catch(() => {});
                    await send('Page.bringToFront').catch(() => {});
                }
            },
            isAlive() {
                return ws.readyState === WebSocket.OPEN;
            },
            async captureScreenshot({ format = 'jpeg', quality = 65 } = {}) {
                if (ws.readyState !== WebSocket.OPEN) return null;
                try {
                    const res = await send('Page.captureScreenshot', { format, quality }, 8000);
                    if (res && typeof res.data === 'string' && res.data.length > 0) {
                        return `data:image/${format};base64,${res.data}`;
                    }
                } catch {}
                return null;
            },
            clearEvents() {
                jsExceptions.length = 0;
                consoleErrors.length = 0;
                httpErrors.length = 0;
                loadFailures.length = 0;
                dialogs.length = 0;
            },
            getEvents() {
                return {
                    jsExceptions: [...jsExceptions],
                    consoleErrors: [...consoleErrors],
                    httpErrors: [...httpErrors],
                    loadFailures: [...loadFailures],
                    dialogs: [...dialogs],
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

export const launchRealBrowser = launchHeadlessBrowser;

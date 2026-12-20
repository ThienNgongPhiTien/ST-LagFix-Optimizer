import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { detectRealStPath, listBugHuntScenarios, runBugHunt } from './run.mjs';
import { findBrowserExecutable } from './cdp-driver.mjs';
import { buildBugHuntHtmlReport } from './report-html.mjs';
import { buildBugHuntLogText } from './report-log.mjs';
import { scanCharacterCatalog } from './card-catalog.mjs';
import {
    validateTempBaseDir,
    assessDiskHealth,
    scanBugHunterTempEntries,
    trashBugHunterTempEntries,
    restoreTrashedTempEntries,
    purgeBugHunterTempEntries,
} from './temp-storage.mjs';
import { TOOL_VERSION } from '../modules/logger.mjs';
import { GLOSSARY_TERMS } from '../modules/plain-glossary.mjs';
import {
    DEFAULT_HISTORY_PATH,
    loadBugHuntHistory,
    summarizeReportForHistory,
    computeHistoryDiff,
} from './history-store.mjs';
import {
    createPermanentBackup,
    listPermanentBackups,
    restorePermanentBackup,
    deletePermanentBackup,
} from '../modules/permanent-backup.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_HTML_PATH = path.join(HERE, 'public', 'index.html');
const DEFAULT_PORT = 47892;
const BUG_HUNTER_VERSION = TOOL_VERSION;

function sendJson(res, status, data) {
    const body = JSON.stringify(data);
    res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
    });
    res.end(body);
}

async function readJsonBody(req) {
    const chunks = [];
    let total = 0;
    for await (const chunk of req) {
        total += chunk.length;
        if (total > 1024 * 1024) throw new Error('Body quá lớn');
        chunks.push(chunk);
    }
    const raw = Buffer.concat(chunks).toString('utf8').trim();
    return raw ? JSON.parse(raw) : {};
}

function openUrlInBrowser(url) {
    try {
        if (process.platform === 'win32') {
            spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
        } else if (process.platform === 'darwin') {
            spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
        } else {
            spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
        }
    } catch {}
}

export function createBugHunterWebServer(deps = {}) {
    const runFn = deps.runBugHunt || runBugHunt;
    const listFn = deps.listBugHuntScenarios || listBugHuntScenarios;
    const detectFn = deps.detectRealStPath || detectRealStPath;
    const scanCardsFn = deps.scanCharacterCatalog || scanCharacterCatalog;
    const browserCheckFn = deps.findBrowserExecutable || findBrowserExecutable;
    const createPermFn = deps.createPermanentBackup || createPermanentBackup;
    const listPermFn = deps.listPermanentBackups || listPermanentBackups;
    const restorePermFn = deps.restorePermanentBackup || restorePermanentBackup;
    const deletePermFn = deps.deletePermanentBackup || deletePermanentBackup;
    const validateTempDirFn = deps.validateTempBaseDir || validateTempBaseDir;
    const assessDiskFn = deps.assessDiskHealth || assessDiskHealth;
    const scanTempFn = deps.scanBugHunterTempEntries || scanBugHunterTempEntries;
    const trashTempFn = deps.trashBugHunterTempEntries || trashBugHunterTempEntries;
    const restoreTempFn = deps.restoreTrashedTempEntries || restoreTrashedTempEntries;
    const purgeTempFn = deps.purgeBugHunterTempEntries || purgeBugHunterTempEntries;
    const historyPath = deps.historyPath || DEFAULT_HISTORY_PATH;
    const htmlPath = deps.htmlPath || PUBLIC_HTML_PATH;
    const logsDir = deps.logsDir || path.resolve(HERE, '..', 'logs');

    const saveAutoBugHunterLog = (report) => {
        if (!report || !Array.isArray(report.results) || report.results.length === 0) return null;
        try {
            fs.mkdirSync(logsDir, { recursive: true });
            const d = new Date(report.timestamp || Date.now());
            const pad = (n) => String(n).padStart(2, '0');
            const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
            const fileName = `ST-LagFix-BugHunter-${stamp}.log`;
            fs.writeFileSync(path.join(logsDir, fileName), buildBugHuntLogText(report), 'utf8');
            return fileName;
        } catch {
            return null;
        }
    };

    const readLatestSavedBugHunterLog = () => {
        try {
            if (!fs.existsSync(logsDir)) return null;
            const files = fs.readdirSync(logsDir)
                .filter((f) => /^ST-LagFix-BugHunter-.*\.log$/i.test(f))
                .map((f) => ({ name: f, mtime: fs.statSync(path.join(logsDir, f)).mtimeMs }))
                .sort((a, b) => b.mtime - a.mtime);
            if (!files.length) return null;
            return {
                name: files[0].name,
                text: fs.readFileSync(path.join(logsDir, files[0].name), 'utf8'),
            };
        } catch {
            return null;
        }
    };

    const buildStorageSnapshot = (requestedSt = '', requestedTemp = '', selectedCard = 'auto6') => {
        const resolvedSt = detectFn(requestedSt) || '';
        const val = validateTempDirFn(requestedTemp, resolvedSt, { ensureExists: false });
        if (!val.ok) {
            return { ok: false, error: val.error || 'Đường dẫn thư mục tạm không hợp lệ' };
        }
        const tempBaseDir = val.dir;
        const scanDirs = [os.tmpdir(), tempBaseDir];
        const diskHealth = assessDiskFn(tempBaseDir, { stPath: resolvedSt, selectedCard: selectedCard || 'auto6' });
        const tempScan = scanTempFn(scanDirs);
        return {
            ok: true,
            stPath: resolvedSt,
            defaultTempDir: os.tmpdir(),
            tempBaseDir,
            scanDirs,
            diskHealth,
            tempScan,
        };
    };

    let runSeq = 0;
    let activeController = null;
    let activeDebugCleanup = null;
    const closeExistingDebugSession = async () => {
        const fn = activeDebugCleanup;
        activeDebugCleanup = null;
        state.hasOpenDebugSession = false;
        if (typeof fn === 'function') {
            try { await fn(); } catch {}
        }
    };
    const state = {
        running: false,
        stopping: false,
        hasOpenDebugSession: false,
        runId: 0,
        total: 0,
        completed: 0,
        currentScenario: null,
        progressMessage: '',
        results: [],
        lastReport: null,
        lastLogFile: null,
        latestDiff: null,
        lastError: null,
    };

    const server = http.createServer(async (req, res) => {
        try {
            const urlObj = new URL(req.url || '/', 'http://127.0.0.1');
            const pathname = urlObj.pathname;

            if (req.method === 'GET' && pathname === '/') {
                const html = fs.readFileSync(htmlPath, 'utf8');
                res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
                res.end(html);
                return;
            }

            if (req.method === 'GET' && pathname === '/api/info') {
                const stPath = detectFn('');
                const scenarios = await listFn({});
                const browserExe = browserCheckFn();
                return sendJson(res, 200, {
                    ok: true,
                    version: BUG_HUNTER_VERSION,
                    stPath,
                    browserFound: Boolean(browserExe),
                    browserName: browserExe ? path.basename(browserExe) : null,
                    scenarios: scenarios.map((s) => ({
                        id: s.id,
                        num: s.num ?? null,
                        file: s.file,
                        group: s.group || 'general',
                        title: s.title,
                        requiresRealSt: Boolean(s.requiresRealSt),
                        requiresLiveServer: Boolean(s.requiresLiveServer),
                        requiresBrowser: Boolean(s.requiresBrowser),
                    })),
                });
            }

            if (req.method === 'GET' && pathname === '/api/cards') {
                const requestedSt = urlObj.searchParams.get('stPath') || '';
                const resolvedSt = detectFn(requestedSt);
                if (!resolvedSt) {
                    return sendJson(res, 200, { ok: false, error: 'Chưa tìm thấy thư mục SillyTavern', totalCards: 0, cards: [], autoSix: [] });
                }
                const catalog = scanCardsFn(resolvedSt);
                return sendJson(res, 200, { ...catalog, stPath: resolvedSt });
            }

            if (req.method === 'POST' && pathname === '/api/detect-st') {
                const body = await readJsonBody(req).catch(() => ({}));
                const stPath = detectFn(body.stPath || '');
                return sendJson(res, 200, { ok: Boolean(stPath), stPath });
            }

            if (req.method === 'GET' && pathname === '/api/status') {
                return sendJson(res, 200, { ok: true, ...state });
            }

            if (req.method === 'GET' && pathname === '/api/glossary') {
                return sendJson(res, 200, { ok: true, terms: GLOSSARY_TERMS });
            }

            if (req.method === 'GET' && pathname === '/api/history') {
                const entries = loadBugHuntHistory(historyPath);
                const baselineId = urlObj.searchParams.get('baselineId') || '';
                const current = state.lastReport
                    ? summarizeReportForHistory(state.lastReport)
                    : (entries[0] || null);
                const baseline = baselineId
                    ? (entries.find((e) => e.id === baselineId) || null)
                    : (entries.find((e) => (current ? e.id !== current.id : true)) || null);
                const diff = (current && baseline) ? computeHistoryDiff(current, baseline) : null;
                return sendJson(res, 200, { ok: true, entries, current, baseline, diff });
            }

            if (req.method === 'POST' && pathname === '/api/run') {
                if (state.running) {
                    return sendJson(res, 409, { ok: false, error: 'Đang có phiên săn bug chạy dở — hãy đợi hoàn tất.' });
                }
                await closeExistingDebugSession();
                const body = await readJsonBody(req).catch(() => ({}));
                const hasSubset = Boolean(
                    body.filter
                    || body.group
                    || (body.from !== undefined && body.from !== null && String(body.from).trim() !== '')
                    || (body.to !== undefined && body.to !== null && String(body.to).trim() !== '')
                    || (body.cases && String(body.cases).trim() !== '')
                    || body.failedOnly,
                );
                const runId = ++runSeq;
                activeController = new AbortController();
                state.running = true;
                state.stopping = false;
                state.runId = runId;
                state.total = 0;
                state.completed = 0;
                state.currentScenario = null;
                state.progressMessage = 'Đang chuẩn bị...';
                state.results = [];
                state.lastLogFile = null;
                state.lastError = null;

                void Promise.resolve(runFn({
                    stPath: body.stPath || '',
                    offline: Boolean(body.offline),
                    group: body.group || '',
                    filter: body.filter || '',
                    from: body.from ?? null,
                    to: body.to ?? null,
                    cases: body.cases ?? '',
                    failedOnly: Boolean(body.failedOnly),
                    tempBaseDir: body.tempBaseDir ? String(body.tempBaseDir) : '',
                    keepTemp: body.keepTemp !== undefined ? Boolean(body.keepTemp) : true,
                    selectedCard: body.selectedCard || 'auto6',
                    timeoutScale: body.timeoutScale ?? 1.5,
                    skipPermanentBackup: Boolean(body.skipPermanentBackup),
                    backupCapMB: body.backupCapMB !== undefined ? body.backupCapMB : 500,
                    backupMaxCount: body.backupMaxCount !== undefined ? body.backupMaxCount : 0,
                    testAllExtensions: Boolean(body.testAllExtensions),
                    allExtSource: body.allExtSource === 'github' ? 'github' : 'local-mirror',
                    saveHistory: body.saveHistory !== undefined ? Boolean(body.saveHistory) : !hasSubset,
                    historyPath,
                    keepOpenOnFailure: true,
                    signal: activeController.signal,
                    onEvent(ev) {
                        if (ev.type === 'start') {
                            state.total = ev.total;
                            state.currentScenario = ev.scenario;
                            state.progressMessage = `Đang chạy: ${ev.scenario?.title || ev.scenario?.id || ''}`;
                        } else if (ev.type === 'progress') {
                            state.progressMessage = ev.message || '';
                        } else if (ev.type === 'result') {
                            state.results.push(ev.result);
                            state.completed = state.results.length;
                            state.currentScenario = null;
                        } else if (ev.type === 'done') {
                            state.lastReport = ev.report;
                            state.latestDiff = ev.report?.historyDiff || null;
                        }
                    },
                })).then((report) => {
                    state.lastReport = report;
                    state.latestDiff = report?.historyDiff || null;
                    const savedLogName = saveAutoBugHunterLog(report);
                    if (savedLogName) state.lastLogFile = savedLogName;
                    if (report?.keptOpenForDebug && typeof report.closeLiveSession === 'function') {
                        activeDebugCleanup = report.closeLiveSession;
                        state.hasOpenDebugSession = true;
                    }
                }).catch((err) => {
                    state.lastError = err?.message || String(err);
                }).finally(() => {
                    state.running = false;
                    state.stopping = false;
                    state.currentScenario = null;
                    state.progressMessage = '';
                    activeController = null;
                });

                return sendJson(res, 200, { ok: true, runId });
            }

            if (req.method === 'POST' && pathname === '/api/close-session') {
                await closeExistingDebugSession();
                return sendJson(res, 200, { ok: true, hasOpenDebugSession: false });
            }

            if (req.method === 'POST' && pathname === '/api/stop') {
                if (state.running && activeController) {
                    state.stopping = true;
                    state.progressMessage = 'Đang dừng an toàn và dọn sandbox...';
                    try { activeController.abort(); } catch {}
                }
                return sendJson(res, 200, { ok: true, stopping: state.stopping });
            }

            if (req.method === 'GET' && pathname === '/api/permanent-backups') {
                const requestedSt = urlObj.searchParams.get('stPath') || '';
                const resolvedSt = detectFn(requestedSt);
                if (!resolvedSt) return sendJson(res, 200, { ok: false, permanentBackups: [] });
                return sendJson(res, 200, { ok: true, stPath: resolvedSt, permanentBackups: listPermFn(resolvedSt) });
            }

            if (req.method === 'POST' && pathname === '/api/permanent-backups/create') {
                const body = await readJsonBody(req).catch(() => ({}));
                const resolvedSt = detectFn(body.stPath || '');
                if (!resolvedSt) return sendJson(res, 400, { ok: false, error: 'Chưa chọn thư mục SillyTavern' });
                const created = createPermFn(resolvedSt, {
                    source: 'bug-hunter-manual',
                    force: Boolean(body.force),
                    ...(body.maxMB !== undefined ? { maxMB: body.maxMB } : {}),
                    ...(body.maxCount !== undefined ? { maxCount: body.maxCount } : {}),
                });
                return sendJson(res, created.ok ? 200 : 400, { ...created, permanentBackups: listPermFn(resolvedSt) });
            }

            if (req.method === 'POST' && pathname === '/api/permanent-backups/restore') {
                const body = await readJsonBody(req).catch(() => ({}));
                const resolvedSt = detectFn(body.stPath || '');
                if (!resolvedSt || !body.backupId) return sendJson(res, 400, { ok: false, error: 'Thiếu stPath hoặc backupId' });
                const rr = restorePermFn(resolvedSt, body.backupId);
                return sendJson(res, rr.ok ? 200 : 400, { ...rr, permanentBackups: listPermFn(resolvedSt) });
            }

            if (req.method === 'POST' && pathname === '/api/permanent-backups/delete') {
                const body = await readJsonBody(req).catch(() => ({}));
                const resolvedSt = detectFn(body.stPath || '');
                if (!resolvedSt || !body.backupId) return sendJson(res, 400, { ok: false, error: 'Thiếu stPath hoặc backupId' });
                const dr = deletePermFn(resolvedSt, body.backupId, { userConfirmed: body.confirm === true });
                return sendJson(res, dr.ok ? 200 : 400, { ...dr, permanentBackups: listPermFn(resolvedSt) });
            }

            if (req.method === 'GET' && pathname === '/api/storage-status') {
                const snap = buildStorageSnapshot(
                    urlObj.searchParams.get('stPath') || '',
                    urlObj.searchParams.get('tempDir') || '',
                    urlObj.searchParams.get('selectedCard') || 'auto6',
                );
                return sendJson(res, snap.ok ? 200 : 400, snap);
            }

            if (req.method === 'POST' && pathname === '/api/temp/trash') {
                const body = await readJsonBody(req).catch(() => ({}));
                const snap = buildStorageSnapshot(body.stPath || '', body.tempDir || '', body.selectedCard || 'auto6');
                if (!snap.ok) return sendJson(res, 400, snap);
                const tr = trashTempFn(snap.scanDirs);
                const after = buildStorageSnapshot(body.stPath || '', body.tempDir || '', body.selectedCard || 'auto6');
                return sendJson(res, tr.ok ? 200 : 400, { ...tr, diskHealth: after.diskHealth, tempScan: after.tempScan });
            }

            if (req.method === 'POST' && pathname === '/api/temp/restore') {
                const body = await readJsonBody(req).catch(() => ({}));
                const snap = buildStorageSnapshot(body.stPath || '', body.tempDir || '', body.selectedCard || 'auto6');
                if (!snap.ok) return sendJson(res, 400, snap);
                const rr = restoreTempFn(snap.scanDirs, { trashId: body.trashId || null });
                const after = buildStorageSnapshot(body.stPath || '', body.tempDir || '', body.selectedCard || 'auto6');
                return sendJson(res, rr.ok ? 200 : 400, { ...rr, diskHealth: after.diskHealth, tempScan: after.tempScan });
            }

            if (req.method === 'POST' && pathname === '/api/temp/purge') {
                const body = await readJsonBody(req).catch(() => ({}));
                const snap = buildStorageSnapshot(body.stPath || '', body.tempDir || '', body.selectedCard || 'auto6');
                if (!snap.ok) return sendJson(res, 400, snap);
                const pr = purgeTempFn(snap.scanDirs, {
                    scope: body.scope || 'active',
                    trashId: body.trashId || null,
                    confirm: body.confirm === true,
                });
                const after = buildStorageSnapshot(body.stPath || '', body.tempDir || '', body.selectedCard || 'auto6');
                return sendJson(res, pr.ok ? 200 : 400, { ...pr, diskHealth: after.diskHealth, tempScan: after.tempScan });
            }

            if (req.method === 'GET' && pathname === '/api/report.html') {
                const reportObj = state.lastReport || {
                    version: BUG_HUNTER_VERSION,
                    stPath: detectFn(''),
                    total: state.results.length,
                    passed: state.results.filter((r) => r.status === 'pass').length,
                    failed: state.results.filter((r) => r.status === 'fail').length,
                    skipped: state.results.filter((r) => r.status === 'skip').length,
                    durationMs: 0,
                    results: state.results,
                };
                const reportHtml = buildBugHuntHtmlReport(reportObj);
                const headers = {
                    'Content-Type': 'text/html; charset=utf-8',
                    'Cache-Control': 'no-store',
                };
                if (urlObj.searchParams.get('download') === '1') {
                    headers['Content-Disposition'] = 'attachment; filename="ST-LagFix-BugHunter-Report.html"';
                }
                res.writeHead(200, headers);
                res.end(reportHtml);
                return;
            }

            if (req.method === 'GET' && pathname === '/api/report.log') {
                const savedFallback = (!state.lastReport && state.results.length === 0)
                    ? readLatestSavedBugHunterLog()
                    : null;
                const reportObj = state.lastReport || {
                    version: BUG_HUNTER_VERSION,
                    stPath: detectFn(''),
                    total: state.results.length,
                    passed: state.results.filter((r) => r.status === 'pass').length,
                    failed: state.results.filter((r) => r.status === 'fail').length,
                    skipped: state.results.filter((r) => r.status === 'skip').length,
                    durationMs: 0,
                    results: state.results,
                };
                const logText = savedFallback ? savedFallback.text : buildBugHuntLogText(reportObj);
                const headers = {
                    'Content-Type': 'text/plain; charset=utf-8',
                    'Cache-Control': 'no-store',
                };
                if (urlObj.searchParams.get('download') === '1') {
                    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
                    const dlName = savedFallback?.name || state.lastLogFile || `ST-LagFix-BugHunter-${stamp}.log`;
                    headers['Content-Disposition'] = `attachment; filename="${dlName}"`;
                }
                res.writeHead(200, headers);
                res.end(logText);
                return;
            }

            if (req.method === 'POST' && pathname === '/api/shutdown') {
                await closeExistingDebugSession();
                sendJson(res, 200, { ok: true });
                if (typeof deps.onShutdown === 'function') {
                    deps.onShutdown();
                } else {
                    setTimeout(() => {
                        server.close(() => process.exit(0));
                        setTimeout(() => process.exit(0), 500).unref();
                    }, 120);
                }
                return;
            }

            sendJson(res, 404, { ok: false, error: 'Route không tồn tại' });
        } catch (err) {
            console.error('[BugHunter]', err);
            sendJson(res, 500, { ok: false, error: 'Lỗi máy chủ nội bộ (xem cửa sổ CMD)' });
        }
    });

    return server;
}

export async function startBugHunterWeb({ port = DEFAULT_PORT, openBrowser = true } = {}) {
    const server = createBugHunterWebServer();
    await new Promise((resolve, reject) => {
        server.once('error', (err) => {
            if (err && err.code === 'EADDRINUSE' && port !== 0) {
                server.listen(0, '127.0.0.1', resolve);
            } else {
                reject(err);
            }
        });
        server.listen(port, '127.0.0.1', resolve);
    });
    const addr = server.address();
    const url = `http://127.0.0.1:${addr.port}/`;
    console.log(`========================================================================`);
    console.log(`  ST-LagFix Bug Hunter Web UI v${BUG_HUNTER_VERSION}`);
    console.log(`  Đang mở giao diện tại: ${url}`);
    console.log(`  (An toàn 100%: chạy trên thư mục --dataRoot tạm, không đụng Save thật)`);
    console.log(`========================================================================`);
    if (openBrowser) openUrlInBrowser(url);
    return { server, port: addr.port, url };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
    const noOpen = process.argv.includes('--no-open');
    await startBugHunterWeb({ openBrowser: !noOpen });
}

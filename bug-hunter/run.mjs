import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { cloneRealStCode } from './real-st-clone.mjs';
import { filterFatalBrowserEvents, launchHeadlessBrowser } from './cdp-driver.mjs';
import { startLiveStServer } from './st-live-runner.mjs';
import { createPermanentBackup } from '../modules/permanent-backup.mjs';
import { TOOL_VERSION } from '../modules/logger.mjs';
import { gradePerformanceMetrics, buildAutoFixSuggestions } from '../modules/plain-glossary.mjs';
import { DEFAULT_HISTORY_PATH, appendBugHuntHistory, computeHistoryDiff, loadBugHuntHistory } from './history-store.mjs';
import { validateTempBaseDir, assessDiskHealth } from './temp-storage.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '..');
const SCENARIOS_DIR = path.join(HERE, 'scenarios');

class SkipScenarioError extends Error {
    constructor(reason) {
        super(reason);
        this.name = 'SkipScenarioError';
    }
}

function clampTimeoutScale(v, fallback = 1.5) {
    const n = Number(v);
    if (!Number.isFinite(n) || n <= 0) return fallback;
    return Math.max(0.5, Math.min(5.0, +n.toFixed(2)));
}

function parsePositiveIntOrNull(val) {
    if (val === null || val === undefined || val === '' || val === false) return null;
    const s = String(val).trim();
    if (!/^\d+$/.test(s)) return null;
    const n = Number.parseInt(s, 10);
    return Number.isFinite(n) && n > 0 ? n : null;
}

export function extractScenarioNumber(scenarioOrId) {
    const raw = typeof scenarioOrId === 'string'
        ? scenarioOrId
        : (scenarioOrId?.id || scenarioOrId?.file || '');
    const m = /^\s*0*(\d+)/.exec(String(raw || ''));
    if (!m) return null;
    const n = Number.parseInt(m[1], 10);
    return Number.isFinite(n) && n > 0 ? n : null;
}

export function parseScenarioSelection({ from = null, to = null, cases = '' } = {}) {
    let fromNum = parsePositiveIntOrNull(from);
    let toNum = parsePositiveIntOrNull(to);
    if (fromNum !== null && toNum !== null && fromNum > toNum) {
        [fromNum, toNum] = [toNum, fromNum];
    }

    const rawCasesList = Array.isArray(cases)
        ? cases.map((v) => String(v || '').trim()).filter(Boolean)
        : String(cases || '').split(/[,;\s]+/).map((s) => s.trim()).filter(Boolean);
    const hasRawCases = rawCasesList.length > 0;
    const caseSet = new Set();

    for (const token of rawCasesList) {
        const rangeMatch = /^0*(\d+)\s*(?:-|\.\.|–|→)\s*0*(\d+)$/.exec(token);
        if (rangeMatch) {
            let a = Number.parseInt(rangeMatch[1], 10);
            let b = Number.parseInt(rangeMatch[2], 10);
            if (a > b) [a, b] = [b, a];
            if (a > 0 && b - a <= 500) {
                for (let n = a; n <= b; n++) caseSet.add(n);
            }
            continue;
        }
        const single = parsePositiveIntOrNull(token);
        if (single !== null) caseSet.add(single);
    }

    if (hasRawCases && caseSet.size === 0 && fromNum === null && toNum === null) {
        return {
            active: true,
            invalid: true,
            from: null,
            to: null,
            caseSet,
            summary: 'invalid',
        };
    }

    const active = Boolean(fromNum !== null || toNum !== null || caseSet.size > 0);
    const parts = [];
    if (fromNum !== null || toNum !== null) {
        parts.push(`#${fromNum ?? 1} → #${toNum ?? 'cuối'}`);
    }
    if (caseSet.size > 0) {
        parts.push(Array.from(caseSet).sort((a, b) => a - b).map((n) => `#${n}`).join(', '));
    }

    return {
        active,
        invalid: false,
        from: fromNum,
        to: toNum,
        caseSet,
        summary: parts.join(' + ') || 'all',
    };
}

export function matchesScenarioSelection(scenario, selection) {
    if (!selection?.active) return true;
    if (selection.invalid) return false;
    const num = extractScenarioNumber(scenario);
    if (num === null) return false;
    const hasRange = selection.from !== null || selection.to !== null;
    const inRange = hasRange
        && (selection.from === null || num >= selection.from)
        && (selection.to === null || num <= selection.to);
    const inSet = selection.caseSet && selection.caseSet.has(num);
    return Boolean(inRange || inSet);
}

function parseCliArgs(argv) {
    const opts = {
        stPath: process.env.ST_REAL_PATH || '',
        filter: '',
        group: '',
        from: null,
        to: null,
        cases: '',
        failedOnly: false,
        selectedCard: 'auto6',
        timeoutScale: 1.5,
        backupCapMB: 500,
        backupMaxCount: 0,
        offline: false,
        list: false,
        json: false,
        saveHistory: undefined,
        tempBaseDir: '',
        keepTemp: true,
        testAllExtensions: false,
        allExtSource: 'local-mirror',
    };
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (a === '--offline') opts.offline = true;
        else if (a === '--list') opts.list = true;
        else if (a === '--json') opts.json = true;
        else if (a === '--no-history') opts.saveHistory = false;
        else if (a === '--save-history') opts.saveHistory = true;
        else if (a === '--auto-cleanup-temp') opts.keepTemp = false;
        else if (a === '--keep-temp') opts.keepTemp = true;
        else if (a === '--temp-dir' && argv[i + 1] !== undefined) opts.tempBaseDir = argv[++i];
        else if (a.startsWith('--temp-dir=')) opts.tempBaseDir = a.slice(11);
        else if (a === '--failed-only' || a === '--rerun-failed') opts.failedOnly = true;
        else if (a === '--test-all-extensions') opts.testAllExtensions = true;
        else if (a === '--ext-source' && argv[i + 1]) opts.allExtSource = argv[++i];
        else if (a.startsWith('--ext-source=')) opts.allExtSource = a.slice(13);
        else if (a === '--st' && argv[i + 1]) opts.stPath = argv[++i];
        else if (a.startsWith('--st=')) opts.stPath = a.slice(5);
        else if (a === '--filter' && argv[i + 1]) opts.filter = argv[++i];
        else if (a.startsWith('--filter=')) opts.filter = a.slice(9);
        else if (a === '--group' && argv[i + 1]) opts.group = argv[++i];
        else if (a.startsWith('--group=')) opts.group = a.slice(8);
        else if (a === '--from' && argv[i + 1] !== undefined) opts.from = argv[++i];
        else if (a.startsWith('--from=')) opts.from = a.slice(7);
        else if (a === '--to' && argv[i + 1] !== undefined) opts.to = argv[++i];
        else if (a.startsWith('--to=')) opts.to = a.slice(7);
        else if ((a === '--cases' || a === '--only' || a === '--range') && argv[i + 1] !== undefined) opts.cases = argv[++i];
        else if (a.startsWith('--cases=')) opts.cases = a.slice(8);
        else if (a.startsWith('--only=')) opts.cases = a.slice(7);
        else if (a.startsWith('--range=')) opts.cases = a.slice(8);
        else if (a === '--card' && argv[i + 1]) opts.selectedCard = argv[++i];
        else if (a.startsWith('--card=')) opts.selectedCard = a.slice(7);
        else if (a === '--timeout-scale' && argv[i + 1]) opts.timeoutScale = clampTimeoutScale(argv[++i], 1.5);
        else if (a.startsWith('--timeout-scale=')) opts.timeoutScale = clampTimeoutScale(a.slice(16), 1.5);
        else if (a === '--backup-cap-mb' && argv[i + 1] !== undefined) opts.backupCapMB = argv[++i];
        else if (a.startsWith('--backup-cap-mb=')) opts.backupCapMB = a.slice(16);
        else if (a === '--backup-max-count' && argv[i + 1] !== undefined) opts.backupMaxCount = argv[++i];
        else if (a.startsWith('--backup-max-count=')) opts.backupMaxCount = a.slice(19);
        else if (a === '--skip-permanent-backup' || a === '--no-permanent-backup') opts.skipPermanentBackup = true;
    }
    return opts;
}

export function detectRealStPath(preferred = '') {
    const candidates = [
        preferred,
        process.env.ST_REAL_PATH,
        'D:\\ST\\SillyTavern',
        'E:\\ST\\SillyTavern',
        'C:\\ST\\SillyTavern',
        'C:\\SillyTavern',
        path.resolve(REPO_ROOT, '..', 'SillyTavern'),
    ].filter(Boolean);

    for (const c of candidates) {
        const resolved = path.resolve(String(c));
        if (fs.existsSync(path.join(resolved, 'server.js')) && fs.existsSync(path.join(resolved, 'src', 'server-main.js'))) {
            return resolved;
        }
    }
    return null;
}

export async function listBugHuntScenarios({ filter = '', group = '', from = null, to = null, cases = '' } = {}) {
    const files = fs.existsSync(SCENARIOS_DIR)
        ? fs.readdirSync(SCENARIOS_DIR)
            .filter((f) => f.endsWith('.scenario.mjs'))
            .sort((a, b) => a.localeCompare(b))
        : [];

    const selection = parseScenarioSelection({ from, to, cases });
    const scenarios = [];
    for (const f of files) {
        const mod = await import(pathToFileURL(path.join(SCENARIOS_DIR, f)).href);
        const def = mod.default || mod;
        const num = extractScenarioNumber(def.id || f);
        if (group && String(def.group || '').toLowerCase() !== group.toLowerCase()) continue;
        if (!matchesScenarioSelection({ id: def.id, file: f }, selection)) continue;
        if (filter) {
            const hay = `${f} ${def.id || ''} ${def.title || ''} ${def.group || ''}`.toLowerCase();
            if (!hay.includes(filter.toLowerCase())) continue;
        }
        scenarios.push({ file: f, num, ...def });
    }
    return scenarios;
}

export async function runBugHunt(rawOpts = {}) {
    let resolvedCases = rawOpts.cases ?? '';
    const failedOnly = Boolean(rawOpts.failedOnly);
    const historyPath = rawOpts.historyPath || DEFAULT_HISTORY_PATH;
    if (failedOnly && !String(resolvedCases).trim() && rawOpts.from == null && rawOpts.to == null) {
        const entries = loadBugHuntHistory(historyPath);
        const failedNums = Array.isArray(entries[0]?.failedIds)
            ? [...new Set(entries[0].failedIds.map((id) => extractScenarioNumber(id)).filter((n) => n !== null))]
            : [];
        resolvedCases = failedNums.length > 0 ? failedNums.join(',') : '__none__';
    }

    const selection = parseScenarioSelection({
        from: rawOpts.from ?? null,
        to: rawOpts.to ?? null,
        cases: resolvedCases,
    });
    const hasFilter = Boolean(rawOpts.filter);
    const hasGroup = Boolean(rawOpts.group);
    const isPartialRun = Boolean(hasFilter || hasGroup || selection.active || failedOnly);

    const opts = {
        stPath: rawOpts.stPath || '',
        filter: rawOpts.filter || '',
        group: rawOpts.group || '',
        from: rawOpts.from ?? null,
        to: rawOpts.to ?? null,
        cases: resolvedCases,
        failedOnly,
        selection,
        isPartialRun,
        selectedCard: rawOpts.selectedCard || 'auto6',
        timeoutScale: clampTimeoutScale(rawOpts.timeoutScale, 1.5),
        backupCapMB: rawOpts.backupCapMB !== undefined ? rawOpts.backupCapMB : 500,
        backupMaxCount: rawOpts.backupMaxCount !== undefined ? rawOpts.backupMaxCount : 0,
        offline: Boolean(rawOpts.offline),
        list: Boolean(rawOpts.list),
        skipPermanentBackup: Boolean(rawOpts.skipPermanentBackup),
        keepOpenOnFailure: Boolean(rawOpts.keepOpenOnFailure),
        visibleCmd: rawOpts.visibleCmd !== false,
        headless: Boolean(rawOpts.headless),
        tempBaseDir: rawOpts.tempBaseDir ? String(rawOpts.tempBaseDir) : '',
        keepTemp: rawOpts.keepTemp !== undefined ? Boolean(rawOpts.keepTemp) : true,
        testAllExtensions: Boolean(rawOpts.testAllExtensions),
        allExtSource: rawOpts.allExtSource === 'github' ? 'github' : 'local-mirror',
        saveHistory: rawOpts.saveHistory !== undefined ? Boolean(rawOpts.saveHistory) : (!Boolean(rawOpts.list) && !isPartialRun),
        historyPath,
        signal: rawOpts.signal || null,
        onEvent: typeof rawOpts.onEvent === 'function' ? rawOpts.onEvent : null,
    };
    const scaleTimeout = (ms) => Math.max(1000, Math.round((Number(ms) || 10000) * opts.timeoutScale));

    const stPath = detectRealStPath(opts.stPath);
    const validatedTemp = validateTempBaseDir(opts.tempBaseDir, stPath || '', { ensureExists: !opts.list });
    if (!validatedTemp.ok) {
        throw new Error(validatedTemp.error || 'Thư mục chứa file tạm không hợp lệ');
    }
    const resolvedTempDir = validatedTemp.dir;
    const diskHealth = !opts.list ? assessDiskHealth(resolvedTempDir, { stPath: stPath || '', selectedCard: opts.selectedCard }) : null;
    if (!opts.offline && diskHealth && (diskHealth.status === 'warn' || diskHealth.status === 'critical')) {
        opts.onEvent?.({ type: 'progress', message: `⚠️ ${diskHealth.message}` });
    }
    const scenarios = await listBugHuntScenarios({
        filter: opts.filter,
        group: opts.group,
        from: opts.from,
        to: opts.to,
        cases: opts.cases,
    });

    if (opts.list) {
        return {
            ok: true,
            stPath,
            offline: opts.offline,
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
        };
    }

    let liveServerPromise = null;
    let browserPromise = null;
    let permanentBackup = null;

    const needsLiveServer = scenarios.some((s) => s.requiresLiveServer || s.requiresBrowser);
    if (!opts.offline && stPath && needsLiveServer && !opts.skipPermanentBackup && !opts.signal?.aborted) {
        const isCapUnlimited = opts.backupCapMB === 0 || String(opts.backupCapMB).trim().toLowerCase() === '0' || String(opts.backupCapMB).trim().toLowerCase() === 'unlimited';
        const capLabel = isCapUnlimited ? 'Không giới hạn' : `<= ${opts.backupCapMB} MB`;
        opts.onEvent?.({ type: 'progress', message: `🛡️ Đang tạo / kiểm tra Backup Vĩnh Viễn (${capLabel}) trước khi săn bug...` });
        permanentBackup = createPermanentBackup(stPath, {
            source: 'bug-hunter',
            maxMB: opts.backupCapMB,
            maxCount: opts.backupMaxCount,
        });
    }

    const getLiveServer = async () => {
        if (opts.offline || !stPath) return null;
        if (!liveServerPromise) {
            liveServerPromise = startLiveStServer(stPath, {
                timeoutMs: scaleTimeout(45000),
                isolateData: true,
                selectedCard: opts.selectedCard,
                visibleCmd: opts.visibleCmd,
                tempBaseDir: resolvedTempDir,
                keepTemp: opts.keepTemp,
            }).catch((err) => {
                liveServerPromise = null;
                throw err;
            });
        }
        return await liveServerPromise;
    };

    const getBrowser = async () => {
        if (opts.offline || !stPath) return null;
        if (browserPromise) {
            const existing = await browserPromise.catch(() => null);
            if (existing && typeof existing.isAlive === 'function' && !existing.isAlive()) {
                try { await existing.close(); } catch {}
                browserPromise = null;
            }
        }
        if (!browserPromise) {
            browserPromise = launchHeadlessBrowser({
                timeoutMs: scaleTimeout(20000),
                headless: opts.headless,
                tempBaseDir: resolvedTempDir,
                keepTemp: opts.keepTemp,
            }).catch((err) => {
                browserPromise = null;
                throw err;
            });
        }
        return await browserPromise;
    };

    const perfMetrics = {};
    let measuredBootDone = false;

    const ensurePageReady = async (br, srv, { forceReload = false } = {}) => {
        const curUrl = await br.evaluate('location.href').catch(() => '');
        const onSameOrigin = String(curUrl).startsWith(srv.baseUrl);
        const needNav = forceReload || !onSameOrigin;
        let tBoot0 = Date.now();
        const readyExpr = `(() => {
            const ta = document.getElementById('send_textarea');
            const navIcon = document.getElementById('rightNavDrawerIcon');
            const pre = document.getElementById('preloader');
            const preHidden = !pre || getComputedStyle(pre).display === 'none' || getComputedStyle(pre).opacity === '0' || pre.classList.contains('hidden');
            const chars = window.SillyTavern?.getContext?.()?.characters;
            return Boolean(ta && navIcon && typeof window.jQuery === 'function' && preHidden && Array.isArray(chars) && chars.length > 0);
        })()`;
        if (needNav) {
            await br.evaluate(`(() => { try { window.onbeforeunload = null; } catch {} })()`, 2000).catch(() => {});
            tBoot0 = Date.now();
            if (forceReload && onSameOrigin && typeof br.reload === 'function') {
                await br.reload(scaleTimeout(20000));
            } else {
                await br.navigate(`${srv.baseUrl}/`, scaleTimeout(20000));
            }
        }
        try {
            await br.waitFor(readyExpr, scaleTimeout(25000));
        } catch (firstErr) {
            tBoot0 = Date.now();
            if (typeof br.reload === 'function' && onSameOrigin) {
                await br.reload(scaleTimeout(20000)).catch(() => {});
            } else {
                await br.navigate(`${srv.baseUrl}/`, scaleTimeout(20000)).catch(() => {});
            }
            try {
                await br.waitFor(readyExpr, scaleTimeout(20000));
            } catch {
                const diag = await br.evaluate(`(() => {
                    const pre = document.getElementById('preloader');
                    const preStyle = pre ? getComputedStyle(pre) : null;
                    const chars = window.SillyTavern?.getContext?.()?.characters;
                    return {
                        readyState: document.readyState,
                        hasTa: Boolean(document.getElementById('send_textarea')),
                        hasNavIcon: Boolean(document.getElementById('rightNavDrawerIcon')),
                        hasJq: typeof window.jQuery === 'function',
                        preHidden: !pre || preStyle.display === 'none' || preStyle.opacity === '0' || pre.classList.contains('hidden'),
                        charsLen: Array.isArray(chars) ? chars.length : -1,
                    };
                })()`, 4000).catch(() => null);
                throw new Error(`Page readiness timed out (${diag ? JSON.stringify(diag) : firstErr.message})`);
            }
        }
        if (needNav && !measuredBootDone) {
            measuredBootDone = true;
            perfMetrics.bootMs = Date.now() - tBoot0;
        }
        if (needNav) {
            await new Promise((r) => setTimeout(r, 700));
        }
        await br.setViewport({ width: 1366, height: 900, mobile: false });
    };

    const results = [];
    const tAll = Date.now();

    let keptOpenForDebug = false;
    let sessionClosed = false;
    const closeLiveSession = async () => {
        if (sessionClosed) return;
        sessionClosed = true;
        if (browserPromise) {
            try {
                const br = await browserPromise.catch(() => null);
                if (br) await br.close();
            } catch {}
        }
        if (liveServerPromise) {
            try {
                const srv = await liveServerPromise.catch(() => null);
                if (srv) await srv.stop();
            } catch {}
        }
    };

    try {
        for (let idx = 0; idx < scenarios.length; idx++) {
            const sc = scenarios[idx];
            if (opts.signal?.aborted) {
                results.push({
                    id: sc.id,
                    file: sc.file,
                    group: sc.group || 'general',
                    title: sc.title,
                    status: 'skip',
                    durationMs: 0,
                    message: 'Đã dừng an toàn theo yêu cầu người dùng',
                });
                opts.onEvent?.({ type: 'result', index: idx, total: scenarios.length, result: results[results.length - 1] });
                continue;
            }
            const t0 = Date.now();
            opts.onEvent?.({ type: 'start', index: idx, total: scenarios.length, scenario: { id: sc.id, title: sc.title, group: sc.group || 'general' } });

            const emitResult = (entry) => {
                results.push(entry);
                opts.onEvent?.({ type: 'result', index: idx, total: scenarios.length, result: entry });
            };

            if (sc.requiresRealSt && !stPath) {
                emitResult({ id: sc.id, file: sc.file, group: sc.group || 'general', title: sc.title, status: 'skip', durationMs: 0, message: 'Không tìm thấy thư mục SillyTavern thật' });
                continue;
            }
            if ((sc.requiresLiveServer || sc.requiresBrowser) && opts.offline) {
                emitResult({ id: sc.id, file: sc.file, group: sc.group || 'general', title: sc.title, status: 'skip', durationMs: 0, message: 'Chế độ --offline (bỏ qua server/trình duyệt sống)' });
                continue;
            }

            let activeDetailsTable = null;
            const ctx = {
                repoRoot: REPO_ROOT,
                stPath,
                offline: opts.offline,
                selectedCard: opts.selectedCard,
                timeoutScale: opts.timeoutScale,
                testAllExtensions: opts.testAllExtensions,
                allExtSource: opts.allExtSource,
                recordPerfMetrics(partial) {
                    if (partial && typeof partial === 'object') {
                        Object.assign(perfMetrics, partial);
                    }
                },
                scaleTimeout,
                isAborted: () => Boolean(opts.signal?.aborted),
                reportProgress: (message, current = null, total = null) => {
                    opts.onEvent?.({ type: 'progress', scenarioId: sc.id, message: String(message || ''), current, total });
                },
                setDetailsTable(rows) {
                    activeDetailsTable = Array.isArray(rows) ? rows : null;
                },
                assert,
                tempBaseDir: resolvedTempDir,
                keepTemp: opts.keepTemp,
                cloneRealStCode: () => {
                    if (!stPath) throw new SkipScenarioError('Không tìm thấy SillyTavern thật');
                    return cloneRealStCode(stPath, { tempBaseDir: resolvedTempDir });
                },
                getLiveServer,
                getBrowser,
                ensurePageReady,
                filterFatalEvents: filterFatalBrowserEvents,
                skip(reason) {
                    throw new SkipScenarioError(reason || 'Skipped');
                },
            };

            const baseTimeoutMs = sc.id.startsWith('12-') && opts.selectedCard === 'all'
                ? Math.max(Number(sc.timeoutMs) || 180000, 1200000)
                : (Number(sc.timeoutMs) || 35000);
            const timeoutMs = scaleTimeout(baseTimeoutMs);
            const isTransientCdpError = (e) => /CDP WebSocket|Target closed|Session closed/i.test(e?.message || String(e || ''));
            const recycleDeadBrowser = async () => {
                if (!browserPromise) return;
                try {
                    const deadBr = await browserPromise.catch(() => null);
                    if (deadBr) await deadBr.close();
                } catch {}
                browserPromise = null;
            };
            const runWithTimeout = async () => {
                let timer;
                return await Promise.race([
                    Promise.resolve(sc.run(ctx)),
                    new Promise((_, reject) => {
                        timer = setTimeout(() => reject(new Error(`Quá thời gian ${timeoutMs}ms`)), timeoutMs);
                    }),
                ]).finally(() => {
                    if (timer) clearTimeout(timer);
                });
            };
            try {
                let detail;
                try {
                    detail = await runWithTimeout();
                } catch (firstErr) {
                    if (sc.requiresBrowser && !(firstErr instanceof SkipScenarioError) && isTransientCdpError(firstErr) && !opts.signal?.aborted) {
                        ctx.reportProgress('Kết nối Chrome bị ngắt giữa chừng — đang mở lại trình duyệt & thử lại 1 lần...');
                        await recycleDeadBrowser();
                        await new Promise((r) => setTimeout(r, 500));
                        detail = await runWithTimeout();
                    } else {
                        throw firstErr;
                    }
                }

                const detailObj = detail && typeof detail === 'object' && !Array.isArray(detail) ? detail : null;
                const finalTable = detailObj?.detailsTable || activeDetailsTable || undefined;
                emitResult({
                    id: sc.id,
                    file: sc.file,
                    group: sc.group || 'general',
                    title: sc.title,
                    status: 'pass',
                    durationMs: Date.now() - t0,
                    message: detailObj ? String(detailObj.message || 'Đạt') : (typeof detail === 'string' ? detail : 'Đạt'),
                    ...(finalTable ? { detailsTable: finalTable } : {}),
                });
            } catch (err) {
                if (err instanceof SkipScenarioError) {
                    emitResult({
                        id: sc.id,
                        file: sc.file,
                        group: sc.group || 'general',
                        title: sc.title,
                        status: 'skip',
                        durationMs: Date.now() - t0,
                        message: err.message,
                    });
                } else {
                    if (sc.requiresBrowser && isTransientCdpError(err)) {
                        await recycleDeadBrowser();
                    }
                    let screenshot = null;
                    let diagnostics = null;
                    if (sc.requiresBrowser && browserPromise) {
                        const br = await browserPromise.catch(() => null);
                        if (br) {
                            screenshot = await br.captureScreenshot({ format: 'jpeg', quality: 65 }).catch(() => null);
                            const domSnap = await br.evaluate(`(() => {
                                const panel = document.getElementById('right-nav-panel');
                                const pre = document.getElementById('preloader');
                                return {
                                    url: location.pathname,
                                    activeAvatar: window.characters?.[window.this_chid]?.avatar || null,
                                    rightPanelCls: panel ? panel.className : null,
                                    rightPanelDisplay: panel ? getComputedStyle(panel).display : null,
                                    cardDomCount: document.querySelectorAll('#rm_print_characters_block .character_select').length,
                                    mesDomCount: document.querySelectorAll('#chat .mes').length,
                                    preloaderDisplay: pre ? getComputedStyle(pre).display : null,
                                    toasts: Array.from(document.querySelectorAll('.toast-error .toast-message')).slice(0, 5).map(e => e.textContent.trim()),
                                };
                            })()`, 3000).catch(() => null);
                            const evSnap = filterFatalBrowserEvents(br.getEvents());
                            diagnostics = {
                                ...(domSnap || {}),
                                jsErrors: evSnap.js.slice(0, 5),
                                httpErrors: evSnap.http.slice(0, 5),
                            };
                        }
                    }
                    emitResult({
                        id: sc.id,
                        file: sc.file,
                        group: sc.group || 'general',
                        title: sc.title,
                        status: 'fail',
                        durationMs: Date.now() - t0,
                        message: err?.message || String(err),
                        ...(activeDetailsTable ? { detailsTable: activeDetailsTable } : {}),
                        ...(screenshot ? { screenshot } : {}),
                        ...(diagnostics ? { diagnostics } : {}),
                    });
                }
            }
        }
    } finally {
        const failedSoFar = results.filter((r) => r.status === 'fail').length;
        const shouldKeepOpen = failedSoFar > 0 && opts.keepOpenOnFailure && !opts.signal?.aborted && Boolean(browserPromise || liveServerPromise);
        if (shouldKeepOpen) {
            keptOpenForDebug = true;
        } else {
            await closeLiveSession();
        }
    }

    const passed = results.filter((r) => r.status === 'pass').length;
    const failed = results.filter((r) => r.status === 'fail').length;
    const skipped = results.filter((r) => r.status === 'skip').length;

    const srvResolved = liveServerPromise ? await liveServerPromise.catch(() => null) : null;
    const finalReport = {
        ok: failed === 0 && !opts.signal?.aborted,
        aborted: Boolean(opts.signal?.aborted),
        version: TOOL_VERSION,
        stPath,
        offline: opts.offline,
        group: opts.group || 'all',
        isPartialRun: opts.isPartialRun,
        selection: opts.selection?.active ? opts.selection.summary : (opts.filter ? `filter:${opts.filter}` : (opts.group || 'all')),
        selectedCard: opts.selectedCard,
        timeoutScale: opts.timeoutScale,
        tempBaseDir: resolvedTempDir,
        keepTemp: opts.keepTemp,
        diskHealth,
        sandboxMeta: srvResolved?.sandboxMeta || null,
        launcherMode: srvResolved?.launcherMode || null,
        keptOpenForDebug,
        permanentBackup,
        timestamp: Date.now(),
        durationMs: Date.now() - tAll,
        total: results.length,
        passed,
        failed,
        skipped,
        perfMetrics: Object.keys(perfMetrics).length ? perfMetrics : null,
        results,
    };
    finalReport.perfGrade = gradePerformanceMetrics(finalReport.perfMetrics);
    finalReport.suggestions = buildAutoFixSuggestions(finalReport);
    if (keptOpenForDebug) {
        Object.defineProperty(finalReport, 'closeLiveSession', {
            value: closeLiveSession,
            enumerable: false,
            configurable: true,
        });
    }
    if (opts.saveHistory && !finalReport.aborted) {
        try {
            const { entry, previousBaseline } = appendBugHuntHistory(finalReport, opts.historyPath);
            finalReport.historyEntry = entry;
            finalReport.historyDiff = previousBaseline ? computeHistoryDiff(entry, previousBaseline) : null;
        } catch {}
    }
    opts.onEvent?.({ type: 'done', report: finalReport });
    return finalReport;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
    const opts = parseCliArgs(process.argv.slice(2));
    if (!opts.json && !opts.list) {
        opts.onEvent = (ev) => {
            if (ev.type === 'start') {
                console.log(`[START ${ev.index + 1}/${ev.total}] ${ev.scenario?.id} — ${ev.scenario?.title}`);
            } else if (ev.type === 'progress' && ev.message) {
                console.log(`  ... ${ev.message}`);
            } else if (ev.type === 'result' && ev.result) {
                const tag = ev.result.status === 'pass' ? 'PASS' : (ev.result.status === 'skip' ? 'SKIP' : 'FAIL');
                console.log(`  [${tag}] ${ev.result.id} (${ev.result.durationMs}ms) -> ${ev.result.message}`);
            }
        };
    }
    const report = await runBugHunt(opts);
    if (opts.json) {
        console.log(JSON.stringify(report, null, 2));
        process.exit(report.ok ? 0 : 1);
    }

    if (opts.list) {
        console.log(`Danh sách ${report.scenarios.length} kịch bản săn bug (ST=${report.stPath || 'không có'}):`);
        for (const s of report.scenarios) {
            console.log(`- [${s.id}] (${s.group}) ${s.title} (${s.file})`);
        }
        process.exit(0);
    }

    console.log('========================================================================');
    console.log('  ST-LagFix Bug Hunter — Bộ Săn Bug Thực Tế Trên SillyTavern & Optimizer');
    console.log(`  Thư mục ST: ${report.stPath || 'Không tìm thấy (chỉ chạy nội bộ)'} | Chế độ: ${report.offline ? 'Offline' : 'Full + Live ST (Cách ly --dataRoot)'}`);
    console.log('========================================================================');
    for (const r of report.results) {
        const tag = r.status === 'pass' ? 'PASS' : (r.status === 'skip' ? 'SKIP' : 'FAIL');
        console.log(`[${tag}] ${r.id} (${r.durationMs}ms) — ${r.title}`);
        console.log(`       -> ${r.message}`);
    }
    console.log('------------------------------------------------------------------------');
    console.log(`Tổng kết: ${report.passed} PASS | ${report.failed} FAIL | ${report.skipped} SKIP (${report.durationMs} ms)`);
    if (report.isPartialRun) {
        console.log(`Chế độ chạy nhanh chọn lọc (${report.selection}) — không ghi đè mốc lịch sử Full; khi cập nhật chính thức hãy chạy lại Full 42 kịch bản.`);
    }
    console.log('Mẹo thêm lỗi mới: Tạo 1 file .scenario.mjs trong bug-hunter/scenarios/ rồi chạy lại lệnh này.');
    console.log('========================================================================');
    process.exit(report.ok ? 0 : 1);
}

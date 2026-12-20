import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(HERE, '..');
export const DEFAULT_HISTORY_PATH = path.join(REPO_ROOT, 'logs', 'bughunter-history.json');
export const MAX_HISTORY_ENTRIES = 20;

function normalizeResultsMap(results = []) {
    const scenarios = {};
    const failedIds = [];
    const skippedIds = [];
    for (const r of Array.isArray(results) ? results : []) {
        if (!r || !r.id) continue;
        const status = String(r.status || 'unknown');
        scenarios[r.id] = {
            status,
            durationMs: Math.max(0, Math.round(Number(r.durationMs) || 0)),
            title: String(r.title || r.id).slice(0, 140),
        };
        if (status === 'fail') failedIds.push(r.id);
        else if (status === 'skip') skippedIds.push(r.id);
    }
    return { scenarios, failedIds, skippedIds };
}

function sanitizePerfForHistory(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const numOrNull = (v) => (typeof v === 'number' && Number.isFinite(v) ? +v.toFixed(1) : null);
    const gpuType = raw.gpuType === 'hardware' || raw.gpuType === 'software'
        ? raw.gpuType
        : (/SwiftShader|Software|llvmpipe|Microsoft Basic Render/i.test(String(raw.gpuRenderer || ''))
            ? 'software'
            : (raw.gpuRenderer ? 'hardware' : 'unknown'));
    return {
        bootMs: numOrNull(raw.bootMs),
        scrollFpsMed: numOrNull(raw.scrollFpsMed),
        scrollFpsMin: numOrNull(raw.scrollFpsMin),
        medFrameMs: numOrNull(raw.medFrameMs),
        p95FrameMs: numOrNull(raw.p95FrameMs),
        maxFrameMs: numOrNull(raw.maxFrameMs),
        longTaskCount: numOrNull(raw.longTaskCount),
        tbtMs: numOrNull(raw.tbtMs),
        heapMB: numOrNull(raw.heapMB),
        domNodes: numOrNull(raw.domNodes),
        iframes: numOrNull(raw.iframes),
        gpuType,
    };
}

export function summarizeReportForHistory(report = {}) {
    const ts = Number(report.timestamp) || Date.now();
    const { scenarios, failedIds, skippedIds } = Array.isArray(report.results)
        ? normalizeResultsMap(report.results)
        : {
            scenarios: report.scenarios && typeof report.scenarios === 'object' ? report.scenarios : {},
            failedIds: Array.isArray(report.failedIds) ? report.failedIds : [],
            skippedIds: Array.isArray(report.skippedIds) ? report.skippedIds : [],
        };

    const mode = report.mode
        ? String(report.mode)
        : (report.offline ? 'offline' : (report.group && report.group !== 'all' ? String(report.group) : 'full'));

    const cardRaw = String(report.selectedCard || 'auto6');
    const selectedCard = (cardRaw === 'auto6' || cardRaw === 'all')
        ? cardRaw
        : path.basename(cardRaw).slice(0, 64);

    const summaryObj = report.summary || {
        ok: Boolean(report.ok),
        aborted: Boolean(report.aborted),
        total: Number(report.total) || Object.keys(scenarios).length,
        passed: Number(report.passed) || 0,
        failed: Number(report.failed) || failedIds.length,
        skipped: Number(report.skipped) || skippedIds.length,
    };

    return {
        id: report.id || `run-${ts}`,
        timestamp: ts,
        version: String(report.version || '0.0.0'),
        mode,
        selectedCard,
        totalMs: Math.max(0, Math.round(Number(report.totalMs ?? report.durationMs) || 0)),
        summary: summaryObj,
        perfMetrics: sanitizePerfForHistory(report.perfMetrics),
        failedIds,
        skippedIds,
        scenarios,
    };
}

export function loadBugHuntHistory(historyPath = DEFAULT_HISTORY_PATH) {
    try {
        if (!fs.existsSync(historyPath)) return [];
        const raw = fs.readFileSync(historyPath, 'utf8');
        if (!raw.trim()) return [];
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed.filter((x) => x && typeof x === 'object' && x.id);
        if (parsed && Array.isArray(parsed.entries)) return parsed.entries.filter((x) => x && typeof x === 'object' && x.id);
        return [];
    } catch {
        return [];
    }
}

export function saveBugHuntHistory(entries, historyPath = DEFAULT_HISTORY_PATH) {
    const dir = path.dirname(historyPath);
    fs.mkdirSync(dir, { recursive: true });
    const tmpPath = `${historyPath}.${process.pid}.${Date.now()}.tmp`;
    const payload = JSON.stringify({
        schemaVersion: 1,
        maxEntries: MAX_HISTORY_ENTRIES,
        updatedAt: Date.now(),
        entries,
    }, null, 2);
    fs.writeFileSync(tmpPath, payload, 'utf8');
    fs.renameSync(tmpPath, historyPath);
}

export function appendBugHuntHistory(report, historyPath = DEFAULT_HISTORY_PATH, maxEntries = MAX_HISTORY_ENTRIES) {
    const existing = loadBugHuntHistory(historyPath);
    const entry = summarizeReportForHistory(report);
    const previousBaseline = existing[0] || null;
    const updated = [entry, ...existing.filter((e) => e.id !== entry.id)].slice(0, Math.max(1, maxEntries));
    saveBugHuntHistory(updated, historyPath);
    return { entry, entries: updated, previousBaseline };
}

export function computeHistoryDiff(currentReportOrEntry, baselineEntry) {
    if (!currentReportOrEntry || !baselineEntry) return null;
    const curr = Array.isArray(currentReportOrEntry.results)
        ? summarizeReportForHistory(currentReportOrEntry)
        : summarizeReportForHistory(currentReportOrEntry);
    const base = Array.isArray(baselineEntry.results)
        ? summarizeReportForHistory(baselineEntry)
        : summarizeReportForHistory(baselineEntry);

    const currSc = curr.scenarios || {};
    const baseSc = base.scenarios || {};
    const allIds = Array.from(new Set([...Object.keys(baseSc), ...Object.keys(currSc)])).sort();

    const regressions = [];
    const fixed = [];
    const newlyFailed = [];
    const persistentlyFailing = [];
    const newlyAdded = [];
    const deltas = [];

    for (const id of allIds) {
        const prev = baseSc[id] || null;
        const now = currSc[id] || null;
        const prevStatus = prev ? prev.status : 'missing';
        const currStatus = now ? now.status : 'missing';
        const prevMs = prev ? (Number(prev.durationMs) || 0) : 0;
        const currMs = now ? (Number(now.durationMs) || 0) : 0;
        const deltaMs = currMs - prevMs;
        const title = (now && now.title) || (prev && prev.title) || id;

        if (!prev && now) newlyAdded.push(id);
        if (prevStatus === 'pass' && currStatus === 'fail') {
            regressions.push(id);
        } else if (prevStatus === 'fail' && currStatus === 'pass') {
            fixed.push(id);
        } else if (prevStatus === 'fail' && currStatus === 'fail') {
            persistentlyFailing.push(id);
        }
        if (prevStatus !== 'fail' && currStatus === 'fail') {
            newlyFailed.push(id);
        }

        const kind = (prevStatus === 'pass' && currStatus === 'fail')
            ? 'regression'
            : (prevStatus === 'fail' && currStatus === 'pass')
                ? 'fixed'
                : (currStatus !== prevStatus ? 'status-changed' : 'same');

        deltas.push({
            id,
            title,
            prevStatus,
            currStatus,
            prevMs,
            currMs,
            deltaMs,
            kind,
        });
    }

    const deltaTotalMs = curr.totalMs - base.totalMs;
    const slowestDeltas = deltas
        .filter((d) => d.prevStatus !== 'missing' && d.currStatus !== 'missing' && d.deltaMs > 150)
        .sort((a, b) => b.deltaMs - a.deltaMs)
        .slice(0, 5);

    const fastestDeltas = deltas
        .filter((d) => d.prevStatus !== 'missing' && d.currStatus !== 'missing' && d.deltaMs < -150)
        .sort((a, b) => a.deltaMs - b.deltaMs)
        .slice(0, 5);

    const priority = { regression: 0, fixed: 1, 'status-changed': 2, same: 3 };
    const sortedDeltas = [...deltas].sort((a, b) => {
        const pa = priority[a.kind] ?? 3;
        const pb = priority[b.kind] ?? 3;
        if (pa !== pb) return pa - pb;
        return Math.abs(b.deltaMs) - Math.abs(a.deltaMs);
    });

    const cp = curr.perfMetrics || null;
    const bp = base.perfMetrics || null;
    const diffNum = (a, b) => (typeof a === 'number' && typeof b === 'number' ? +(a - b).toFixed(1) : null);
    const perfDelta = (cp && bp)
        ? {
            deltaBootMs: diffNum(cp.bootMs, bp.bootMs),
            deltaScrollFpsMed: diffNum(cp.scrollFpsMed, bp.scrollFpsMed),
            deltaMedFrameMs: diffNum(cp.medFrameMs, bp.medFrameMs),
            deltaTbtMs: diffNum(cp.tbtMs, bp.tbtMs),
            deltaHeapMB: diffNum(cp.heapMB, bp.heapMB),
            fpsRegressed: typeof cp.scrollFpsMed === 'number' && typeof bp.scrollFpsMed === 'number' && bp.scrollFpsMed >= 20 && (cp.scrollFpsMed - bp.scrollFpsMed) <= -15,
            ramRegressed: typeof cp.heapMB === 'number' && typeof bp.heapMB === 'number' && (cp.heapMB - bp.heapMB) >= 180,
        }
        : null;

    const verdict = regressions.length > 0 || perfDelta?.fpsRegressed
        ? 'regression'
        : (fixed.length > 0 || deltaTotalMs < -500 ? 'improved' : 'stable');

    return {
        baselineId: base.id,
        baselineTimestamp: base.timestamp,
        baselineVersion: base.version,
        baselineTotalMs: base.totalMs,
        currentId: curr.id,
        currentTimestamp: curr.timestamp,
        currentVersion: curr.version,
        currentTotalMs: curr.totalMs,
        deltaTotalMs,
        perfDelta,
        regressions,
        fixed,
        newlyFailed,
        persistentlyFailing,
        newlyAdded,
        slowestDeltas,
        fastestDeltas,
        deltas: sortedDeltas,
        verdict,
    };
}

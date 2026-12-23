// @ts-check
import fs from 'node:fs';
import path from 'node:path';
import { resolveStWorkspace } from './st-workspace.mjs';
import { sanitizeTelemetrySnapshot } from '../templates/st-v10-server-plugin.mjs';

export { sanitizeTelemetrySnapshot };

const MAX_HISTORY = 60;
const AUTO_BASELINE_MAX_BOOT_MS = 30000;

export function getTelemetryFilePath(rawStPath) {
    try {
        const ws = resolveStWorkspace(rawStPath, 'default-user', { requireServerJs: false });
        return path.join(ws.cacheDir, 'st-v10-telemetry.json');
    } catch {
        const root = path.resolve(String(rawStPath || ''));
        return path.join(root, 'data', '_cache', 'st-v10-telemetry.json');
    }
}

function readRawTelemetryDoc(filePath) {
    const empty = { version: 1, baseline: null, history: [] };
    if (!filePath || !fs.existsSync(filePath)) return empty;
    try {
        const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        const history = Array.isArray(parsed?.history)
            ? parsed.history.map(sanitizeTelemetrySnapshot).slice(-MAX_HISTORY)
            : [];
        const hasBaselineField = parsed && Object.prototype.hasOwnProperty.call(parsed, 'baseline');
        const baseline = parsed?.baseline && typeof parsed.baseline === 'object'
            ? sanitizeTelemetrySnapshot(parsed.baseline)
            : (hasBaselineField ? null : (history.find(isEligibleAutoBaseline) || null));
        return { version: 1, baseline, history };
    } catch {
        return empty;
    }
}

function writeTelemetryDocAtomic(filePath, doc) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(doc, null, 2), 'utf8');
    fs.renameSync(tmp, filePath);
}

export function isEligibleAutoBaseline(snap) {
    if (!snap || typeof snap !== 'object') return false;
    if (snap.bootMs !== null && snap.bootMs > AUTO_BASELINE_MAX_BOOT_MS) return false;
    return true;
}

/**
 * Appends a sanitized numeric snapshot to `<cacheDir>/st-v10-telemetry.json`.
 */
export function appendTelemetrySnapshot(rawStPath, rawSnapshot) {
    const filePath = getTelemetryFilePath(rawStPath);
    const snap = sanitizeTelemetrySnapshot(rawSnapshot);
    const doc = readRawTelemetryDoc(filePath);
    if (!doc.baseline && isEligibleAutoBaseline(snap)) {
        doc.baseline = snap;
    }
    doc.history.push(snap);
    if (doc.history.length > MAX_HISTORY) {
        doc.history = doc.history.slice(-MAX_HISTORY);
    }
    writeTelemetryDocAtomic(filePath, doc);
    return {
        ok: true,
        count: doc.history.length,
        baseline: doc.baseline,
        latest: snap,
    };
}

function pctDelta(before, after) {
    if (before === null || after === null || typeof before !== 'number' || typeof after !== 'number' || before <= 0) {
        return null;
    }
    return +(((after - before) / before) * 100).toFixed(1);
}

/**
 * Computes Before/After telemetry deltas for dashboard display.
 */
export function readTelemetrySummary(rawStPath) {
    const filePath = getTelemetryFilePath(rawStPath);
    const doc = readRawTelemetryDoc(filePath);
    const baseline = doc.baseline || null;
    const latest = doc.history.length > 0 ? doc.history[doc.history.length - 1] : null;
    const surfaceMismatch = Boolean(baseline?.surface && latest?.surface && baseline.surface !== latest.surface);
    const deltas = (baseline && latest && !surfaceMismatch)
        ? {
            bootMsPct: pctDelta(baseline.bootMs, latest.bootMs),
            avgFpsPct: pctDelta(baseline.avgFps, latest.avgFps),
            maxLongTaskPct: pctDelta(baseline.maxLongTaskMs, latest.maxLongTaskMs),
            domNodesPct: pctDelta(baseline.domNodes, latest.domNodes),
            jsHeapPct: pctDelta(baseline.jsHeapMB, latest.jsHeapMB),
        }
        : {
            bootMsPct: null,
            avgFpsPct: null,
            maxLongTaskPct: null,
            domNodesPct: null,
            jsHeapPct: null,
        };

    return {
        ok: true,
        filePath,
        count: doc.history.length,
        surfaceMismatch,
        baseline,
        latest,
        history: doc.history.slice(-15),
        deltas,
    };
}

/**
 * Pins the latest snapshot as Before baseline or clears recorded telemetry history.
 */
export function markTelemetryBaseline(rawStPath, mode = 'latest') {
    const filePath = getTelemetryFilePath(rawStPath);
    const doc = readRawTelemetryDoc(filePath);
    if (mode === 'clear') {
        const cleared = { version: 1, baseline: null, history: [] };
        writeTelemetryDocAtomic(filePath, cleared);
        return { ok: true, mode: 'clear', count: 0, baseline: null };
    }
    const latest = doc.history.length > 0 ? doc.history[doc.history.length - 1] : null;
    doc.baseline = latest;
    writeTelemetryDocAtomic(filePath, doc);
    return { ok: true, mode: 'latest', count: doc.history.length, baseline: doc.baseline };
}

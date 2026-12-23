#!/usr/bin/env node
// @ts-check
/**
 * Baseline benchmark for ST-LagFix Optimizer (Task 1.1).
 *
 * Strictly zero-write to the source fixture: copies the SillyTavern source
 * fixture into an ephemeral os.tmpdir() directory before running scan,
 * preflight, first apply, and idempotent re-apply.
 *
 * Usage:
 *   node scripts/bench-optimizer.mjs
 *   node scripts/bench-optimizer.mjs --fixture=C:\path\to\_st-source-fixture
 *   node scripts/bench-optimizer.mjs --json=bench-baseline.json
 */
import childProcess from 'node:child_process';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_FIXTURE = path.resolve(ROOT_DIR, '..', '_st-source-fixture');

/**
 * Parses CLI flags for fixture and JSON output paths.
 * @param {string[]} argv
 * @returns {{ fixture: string, json: string }}
 */
function parseArgs(argv) {
    const opts = { fixture: DEFAULT_FIXTURE, json: '' };
    for (const arg of argv.slice(2)) {
        if (arg.startsWith('--fixture=')) opts.fixture = path.resolve(arg.slice('--fixture='.length));
        else if (arg.startsWith('--json=')) opts.json = path.resolve(arg.slice('--json='.length));
    }
    return opts;
}

// ---------------------------------------------------------------------------
// Instrumentation (registered BEFORE dynamically importing optimizer modules)
// ---------------------------------------------------------------------------
/**
 * @typedef {object} SyntaxCheckMetric
 * @property {string} phase
 * @property {string} target
 * @property {number} ms
 * @property {boolean} ok
 */

/**
 * @type {{
 *   phase: string,
 *   syntaxChecks: SyntaxCheckMetric[],
 *   readFileSyncByPhase: Record<string, number>,
 *   readFileSyncTargets: Record<string, number>,
 *   openSyncByPhase: Record<string, number>,
 *   copyFileByPhase: Record<string, number>,
 *   copyBytesByPhase: Record<string, number>,
 * }}
 */
const metrics = {
    phase: 'init',
    syntaxChecks: [],
    readFileSyncByPhase: {},
    readFileSyncTargets: {},
    openSyncByPhase: {},
    copyFileByPhase: {},
    copyBytesByPhase: {},
};

let activeSandboxRoot = '';

/**
 * Normalizes a file path relative to the active benchmark sandbox when applicable.
 * @param {unknown} filePath
 * @returns {string}
 */
function normalizeTarget(filePath) {
    const abs = path.resolve(String(filePath || ''));
    if (activeSandboxRoot) {
        const rel = path.relative(activeSandboxRoot, abs).replace(/\\/g, '/');
        if (!rel.startsWith('..') && !path.isAbsolute(rel)) return rel;
    }
    return abs.replace(/\\/g, '/');
}

/**
 * Increments a numeric counter in a phase metrics map.
 * @param {Record<string, number>} map
 * @param {string} key
 * @param {number} [delta]
 * @returns {void}
 */
function bump(map, key, delta = 1) {
    map[key] = (map[key] || 0) + delta;
}

// Instrument child_process.execFile to measure `node --check` spawns
const origExecFile = childProcess.execFile;
childProcess.execFile = function instrumentedExecFile(file, args, options, callback) {
    const isNodeCheck = Array.isArray(args) && args[0] === '--check' && typeof args[1] === 'string';
    if (!isNodeCheck) {
        return origExecFile.call(this, file, args, options, callback);
    }
    const target = normalizeTarget(args[1]);
    const phase = metrics.phase;
    const t0 = performance.now();
    const cb = typeof options === 'function' ? options : callback;
    const opts = typeof options === 'function' ? undefined : options;
    const wrappedCb = (err, stdout, stderr) => {
        metrics.syntaxChecks.push({
            phase,
            target,
            ms: performance.now() - t0,
            ok: !err,
        });
        if (cb) cb(err, stdout, stderr);
    };
    return opts !== undefined
        ? origExecFile.call(this, file, args, opts, wrappedCb)
        : origExecFile.call(this, file, args, wrappedCb);
};

// Instrument fs.readFileSync & fs.openSync (only counting reads inside active sandbox)
const origReadFileSync = fs.readFileSync;
fs.readFileSync = function instrumentedReadFileSync(filePath, ...rest) {
    if (activeSandboxRoot && (typeof filePath === 'string' || filePath instanceof URL)) {
        const p = String(filePath);
        if (p.includes('st-bench-') || p.includes('st-v10-preflight-')) {
            bump(metrics.readFileSyncByPhase, metrics.phase);
            const rel = normalizeTarget(p);
            const key = `${metrics.phase}:${rel}`;
            bump(metrics.readFileSyncTargets, key);
        }
    }
    return origReadFileSync.call(this, filePath, ...rest);
};

const origOpenSync = fs.openSync;
fs.openSync = function instrumentedOpenSync(filePath, ...rest) {
    if (activeSandboxRoot && (typeof filePath === 'string' || filePath instanceof URL)) {
        const p = String(filePath);
        if (p.includes('st-bench-') || p.includes('st-v10-preflight-')) {
            bump(metrics.openSyncByPhase, metrics.phase);
        }
    }
    return origOpenSync.call(this, filePath, ...rest);
};

// Instrument fs.promises.copyFile to measure preflight sandbox copy count & bytes
const origCopyFileAsync = fs.promises.copyFile;
fs.promises.copyFile = async function instrumentedCopyFile(src, dst, ...rest) {
    const res = await origCopyFileAsync.call(this, src, dst, ...rest);
    if (String(dst).includes('st-v10-preflight-')) {
        bump(metrics.copyFileByPhase, metrics.phase);
        try {
            const st = await fs.promises.stat(dst);
            bump(metrics.copyBytesByPhase, metrics.phase, st.size);
        } catch {}
    }
    return res;
};

syncBuiltinESMExports();

// Dynamically import optimizer modules AFTER instrumentation
const { scanSillyTavern } = await import('../modules/scanner.mjs');
const { runDryRunPreflight } = await import('../modules/preflight-engine.mjs');
const { applyOptimizations } = await import('../modules/patcher.mjs');
const { PATCH_REGISTRY } = await import('../modules/patch-registry.mjs');

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
/**
 * Recursively copies a fixture directory while skipping excluded subdirectories.
 * @param {string} srcDir
 * @param {string} dstDir
 * @param {Set<string>} [skipDirs]
 * @returns {void}
 */
function copyDirFiltered(srcDir, dstDir, skipDirs = new Set(['.git', 'node_modules', '_st_optimizer_backups'])) {
    fs.mkdirSync(dstDir, { recursive: true });
    for (const ent of fs.readdirSync(srcDir, { withFileTypes: true })) {
        if (skipDirs.has(ent.name)) continue;
        const srcAbs = path.join(srcDir, ent.name);
        const dstAbs = path.join(dstDir, ent.name);
        if (ent.isDirectory()) copyDirFiltered(srcAbs, dstAbs, skipDirs);
        else if (ent.isFile()) fs.copyFileSync(srcAbs, dstAbs);
    }
}

/**
 * Aggregates syntax-check call counts and durations for a benchmark phase.
 * @param {string} phase
 * @returns {{ count: number, totalMs: number, topTargets: Array<{ target: string, count: number, ms: number }> }}
 */
function summarizeSyntaxChecks(phase) {
    const rows = metrics.syntaxChecks.filter((r) => r.phase === phase);
    const totalMs = rows.reduce((acc, r) => acc + r.ms, 0);
    /** @type {Map<string, { count: number, ms: number }>} */
    const byTarget = new Map();
    for (const r of rows) {
        // Strip random temp preflight sandbox prefix so targets group cleanly
        const cleaned = r.target.replace(/^.*st-v10-preflight-[^/]+\//, '');
        const entry = byTarget.get(cleaned) || { count: 0, ms: 0 };
        entry.count++;
        entry.ms += r.ms;
        byTarget.set(cleaned, entry);
    }
    const topTargets = [...byTarget.entries()]
        .sort((a, b) => b[1].count - a[1].count || b[1].ms - a[1].ms)
        .slice(0, 10)
        .map(([target, info]) => ({ target, count: info.count, ms: +info.ms.toFixed(1) }));
    return { count: rows.length, totalMs: +totalMs.toFixed(1), topTargets };
}

/**
 * Builds a deterministic synthetic system info snapshot for benchmark runs.
 * @returns {{ platform: string, arch: string, isAndroid: boolean, totalRamMB: number, freeRamMB: number, cpuCores: number, nodeVersion: string }}
 */
function makeFakeSysInfo() {
    return {
        platform: process.platform,
        arch: process.arch,
        isAndroid: false,
        totalRamMB: 16384,
        freeRamMB: 8192,
        cpuCores: Math.max(2, os.cpus().length),
        nodeVersion: process.version,
    };
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
/**
 * Executes the scan, preflight, first-apply, and idempotent re-apply benchmark phases.
 * @returns {Promise<void>}
 */
async function main() {
    const opts = parseArgs(process.argv);
    if (!fs.existsSync(path.join(opts.fixture, 'server.js'))) {
        console.error(`ERROR: SillyTavern fixture not found at: ${opts.fixture}`);
        process.exit(1);
    }

    const corePatchIds = PATCH_REGISTRY
        .filter((p) => p.category === 'core')
        .map((p) => p.id);

    const tmpSandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'st-bench-'));
    activeSandboxRoot = tmpSandbox;

    /** @type {{ fixture: string, nodeVersion: string, platform: string, stVersion: string, corePatchCount: number, phases: Record<string, any> }} */
    const results = {
        fixture: opts.fixture,
        nodeVersion: process.version,
        platform: process.platform,
        stVersion: JSON.parse(fs.readFileSync(path.join(opts.fixture, 'package.json'), 'utf8')).version,
        corePatchCount: corePatchIds.length,
        phases: {},
    };

    try {
        console.log(`Cloning fixture into temp sandbox: ${tmpSandbox}`);
        const tCopy0 = performance.now();
        copyDirFiltered(opts.fixture, tmpSandbox);
        const cloneMs = +(performance.now() - tCopy0).toFixed(1);
        console.log(`Fixture copied in ${cloneMs} ms | ST v${results.stVersion} | ${corePatchIds.length} core patches\n`);

        const sysInfo = makeFakeSysInfo();

        // Phase 1: scanSillyTavern
        metrics.phase = 'scan';
        let t0 = performance.now();
        const scanRes = await scanSillyTavern(tmpSandbox, sysInfo, 'default-user');
        const scanMs = +(performance.now() - t0).toFixed(1);
        results.phases.scan = {
            ok: scanRes.ok,
            ms: scanMs,
            reportedScanMs: scanRes.scanMs,
            readFileSync: metrics.readFileSyncByPhase.scan || 0,
            openSync: metrics.openSyncByPhase.scan || 0,
            xrayBigChats: (scanRes.xray?.bloatedChats || []).length,
            userImagesCount: scanRes.xray?.userImages?.count || 0,
            backupsCount: scanRes.stats?.backups?.count || 0,
            syntaxChecks: summarizeSyntaxChecks('scan'),
        };

        // Phase 2: runDryRunPreflight
        metrics.phase = 'preflight';
        t0 = performance.now();
        const preflightRes = await runDryRunPreflight(tmpSandbox, 'default-user', corePatchIds, {
            isAndroid: false,
            platform: process.platform,
            ramMB: 4096,
        });
        const preflightMs = +(performance.now() - t0).toFixed(1);
        results.phases.preflight = {
            ok: preflightRes.ok,
            status: preflightRes.status,
            ms: preflightMs,
            summary: preflightRes.summary,
            copyFiles: metrics.copyFileByPhase.preflight || 0,
            copyMB: +((metrics.copyBytesByPhase.preflight || 0) / 1048576).toFixed(2),
            readFileSync: metrics.readFileSyncByPhase.preflight || 0,
            syntaxChecks: summarizeSyntaxChecks('preflight'),
        };

        // Phase 3: applyOptimizations (1st run)
        metrics.phase = 'apply_first';
        t0 = performance.now();
        const apply1Res = await applyOptimizations(tmpSandbox, 'default-user', corePatchIds, {
            isAndroid: false,
            platform: process.platform,
            ramMB: 4096,
        });
        const apply1Ms = +(performance.now() - t0).toFixed(1);
        results.phases.apply_first = {
            ok: apply1Res.ok,
            ms: apply1Ms,
            appliedCount: (apply1Res.results || []).filter((r) => r.status === 'applied').length,
            alreadyAppliedCount: (apply1Res.results || []).filter((r) => r.status === 'already_applied').length,
            incompatibleCount: (apply1Res.results || []).filter((r) => r.status === 'incompatible').length,
            failedCount: (apply1Res.results || []).filter((r) => r.status === 'failed').length,
            skippedCount: (apply1Res.results || []).filter((r) => r.status === 'skipped').length,
            readFileSync: metrics.readFileSyncByPhase.apply_first || 0,
            syntaxChecks: summarizeSyntaxChecks('apply_first'),
        };

        // Phase 4: applyOptimizations (2nd run - idempotent)
        metrics.phase = 'apply_repeat';
        t0 = performance.now();
        const apply2Res = await applyOptimizations(tmpSandbox, 'default-user', corePatchIds, {
            isAndroid: false,
            platform: process.platform,
            ramMB: 4096,
        });
        const apply2Ms = +(performance.now() - t0).toFixed(1);
        results.phases.apply_repeat = {
            ok: apply2Res.ok,
            ms: apply2Ms,
            appliedCount: (apply2Res.results || []).filter((r) => r.status === 'applied').length,
            alreadyAppliedCount: (apply2Res.results || []).filter((r) => r.status === 'already_applied').length,
            incompatibleCount: (apply2Res.results || []).filter((r) => r.status === 'incompatible').length,
            failedCount: (apply2Res.results || []).filter((r) => r.status === 'failed').length,
            readFileSync: metrics.readFileSyncByPhase.apply_repeat || 0,
            syntaxChecks: summarizeSyntaxChecks('apply_repeat'),
        };

        // Print summary table
        console.log('=== ST-LagFix Optimizer Baseline Benchmark ===');
        console.log(`Node ${results.nodeVersion} | ${results.platform} | ST v${results.stVersion} | ${corePatchIds.length} core patches\n`);
        for (const [name, p] of Object.entries(results.phases)) {
            const sc = p.syntaxChecks;
            console.log(`[${name}] ${p.ms} ms | readFileSync=${p.readFileSync} | openSync=${p.openSync ?? 0} | node --check: ${sc.count} calls (${sc.totalMs} ms)`);
            if (p.copyFiles !== undefined) {
                console.log(`   preflight copies: ${p.copyFiles} files (${p.copyMB} MB) | status=${p.status} | summary=${JSON.stringify(p.summary)}`);
            }
            if (p.xrayBigChats !== undefined) {
                console.log(`   scan stats: bigChats=${p.xrayBigChats}, userImages=${p.userImagesCount}, backups=${p.backupsCount}`);
            }
            if (p.appliedCount !== undefined) {
                console.log(`   apply: applied=${p.appliedCount}, already=${p.alreadyAppliedCount}, incompat=${p.incompatibleCount}, failed=${p.failedCount}`);
            }
            if (sc.topTargets.length > 0) {
                console.log('   top node --check targets:');
                for (const t of sc.topTargets) {
                    console.log(`     - ${t.target}: ${t.count}x (${t.ms} ms)`);
                }
            }
        }

        if (opts.json) {
            fs.writeFileSync(opts.json, JSON.stringify(results, null, 2), 'utf8');
            console.log(`\nSaved JSON report to: ${opts.json}`);
        }
    } finally {
        activeSandboxRoot = '';
        fs.rmSync(tmpSandbox, { recursive: true, force: true, maxRetries: 3, retryDelay: 150 });
    }
}

main().catch((err) => {
    console.error(err);
    process.exit(1);
});

// @ts-check
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '..');
const TESTS_DIR = path.join(REPO_ROOT, 'tests');
const CHECKABLE_EXTS = new Set(['.js', '.mjs', '.cjs']);
const MAX_FAIL_LINES = 80;

const DOMAIN_FALLBACK_TESTS = [
    { match: /^modules\/patches\/chats-buffer-/, tests: ['chat-and-save-safety.test.mjs', 'batch2-a7-a8-safety.test.mjs', 'st-120-compat.test.mjs'] },
    { match: /^modules\/patches\/worldinfo-/, tests: ['worldinfo-and-tokens.test.mjs', 'st-120-compat.test.mjs', 'patcher-upgrades.test.mjs'] },
    { match: /^modules\/patches\/frontend-regex-/, tests: ['frontend-sidecars.test.mjs', 'v10-architecture.test.mjs'] },
    { match: /^modules\/patches\/frontend-render-/, tests: ['frontend-sidecars.test.mjs', 'st-120-compat.test.mjs', 'batch2-v12-fixes.test.mjs'] },
    { match: /^modules\/patches\/sqlite-index-/, tests: ['ram-policy-and-sqlite.test.mjs', 'batch2-a7-a8-safety.test.mjs'] },
    { match: /^modules\/patches\/ram-caches-and-tokens-/, tests: ['ram-policy-and-sqlite.test.mjs', 'worldinfo-and-tokens.test.mjs'] },
    { match: /^modules\/patches\/server-misc-/, tests: ['st-120-compat.test.mjs', 'patcher-upgrades.test.mjs'] },
    { match: /^modules\/patches\/wave-/, tests: ['patcher-upgrades.test.mjs', 'v10-architecture.test.mjs'] },
    { match: /^modules\/patches\//, tests: ['patcher-upgrades.test.mjs', 'core-invariants.test.mjs'] },
    { match: /^public\//, tests: ['optimizer-ui-and-controller.test.mjs'] },
    { match: /^extensions\/ST-SpeedBoost\/style\.css$/, tests: ['frontend-sidecars.test.mjs'] },
    { match: /^extensions\/ST-SpeedBoost\//, tests: ['frontend-sidecars.test.mjs', 'batch2-b2-b5-perf.test.mjs'] },
    { match: /^templates\/st-v8-wi-|^templates\/st-v9-wi-|^templates\/st-v12-wi-/, tests: ['worldinfo-and-tokens.test.mjs', 'st-120-compat.test.mjs'] },
    { match: /^templates\/st-v8-token-|^templates\/st-v12-token-/, tests: ['worldinfo-and-tokens.test.mjs'] },
    { match: /^templates\/st-v8-sw\.js$/, tests: ['frontend-sidecars.test.mjs', 'core-invariants.test.mjs'] },
    { match: /^templates\/st-v10-server-plugin\.mjs$|^templates\/st-v10-plugin-client\.js$/, tests: ['v10-architecture.test.mjs'] },
    { match: /^templates\/st-sqlite-store\.js$/, tests: ['ram-policy-and-sqlite.test.mjs', 'batch2-a7-a8-safety.test.mjs'] },
    { match: /^templates\/st-v12-wasm-bridge\.js$|^rust\//, tests: ['batch2-v12-fixes.test.mjs', 'v10-architecture.test.mjs'] },
    { match: /^templates\//, tests: ['frontend-sidecars.test.mjs', 'v10-architecture.test.mjs'] },
    { match: /^modules\/(core-patch-specs|patch-registry|core-patch-inspector|structural-patcher|patch-primitives|patcher|preflight-engine)\.mjs$/, tests: ['core-invariants.test.mjs', 'patcher-upgrades.test.mjs'] },
    { match: /^modules\/(scanner|scan-checklist|optimizer-controller|http-route-registrar|browser-audit)\.mjs$/, tests: ['optimizer-ui-and-controller.test.mjs', 'browser-audit.test.mjs'] },
    { match: /^modules\/(chat-cleaner|save-safety-auditor|permanent-backup|safe-st-updater)\.mjs$/, tests: ['chat-and-save-safety.test.mjs', 'batch2-a7-a8-safety.test.mjs'] },
    { match: /^modules\/server-ram-policy\.mjs$/, tests: ['ram-policy-and-sqlite.test.mjs'] },
];

const BUG_HUNTER_HINTS = [
    { match: /^modules\/patches\/chats-buffer-|^templates\/st-v8-(chat-io|storage-engine)|^modules\/(chat-cleaner|save-safety-auditor)/, cases: '07,08,16,20,21,22,27' },
    { match: /^modules\/patches\/worldinfo-|^templates\/st-v(8|9|12)-wi-/, cases: '07,11,14,34' },
    { match: /^modules\/patches\/frontend-regex-|^templates\/st-v12-regex-/, cases: '07,11,36' },
    { match: /^modules\/patches\/frontend-render-|^templates\/st-v8-stream-|^templates\/st-v9-iframe-/, cases: '07,10,11,12,17,31,42' },
    { match: /^modules\/patches\/sqlite-index-|^templates\/st-sqlite-store/, cases: '07,08,09,16,22' },
    { match: /^modules\/patches\/config-and-settings|^templates\/st-v8-settings-/, cases: '07,23,29' },
    { match: /^templates\/st-v8-sw\.js$/, cases: '07,10,29' },
    { match: /^templates\/st-v10-/, cases: '06,09,10' },
    { match: /^modules\/(core-patch-specs|patch-registry|core-patch-inspector|structural-patcher|patch-primitives|patcher|preflight-engine)\.mjs$/, cases: '01,05,06,07,08,18' },
    { match: /^modules\/permanent-backup\.mjs$/, cases: '08,24' },
    { match: /^modules\/safe-st-updater\.mjs$/, cases: '18' },
    { match: /^extensions\/ST-SpeedBoost\//, cases: '10,11,12,17,25,29,30,41,42' },
    { match: /^public\//, cases: '04' },
];

/**
 * Converts an input path to a repository-relative POSIX path, or null if outside the repo.
 * @param {string} input
 * @returns {string | null}
 */
function toPosixRel(input) {
    const abs = path.isAbsolute(input) ? path.resolve(input) : path.resolve(REPO_ROOT, input);
    const rel = path.relative(REPO_ROOT, abs);
    if (rel.startsWith('..') || path.isAbsolute(rel)) return null;
    return rel.split(path.sep).join('/');
}

/**
 * Locates a usable Git CLI executable.
 * @returns {string | null}
 */
function findGitExecutable() {
    const candidates = [
        'git',
        'C:\\Program Files\\Git\\cmd\\git.exe',
        'C:\\Program Files (x86)\\Git\\cmd\\git.exe',
        path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Git', 'cmd', 'git.exe'),
    ];
    for (const cmd of candidates) {
        if (cmd === 'git') {
            const probe = spawnSync(cmd, ['--version'], { encoding: 'utf8', stdio: 'ignore' });
            if (probe.status === 0) return cmd;
            continue;
        }
        if (cmd && fs.existsSync(cmd)) return cmd;
    }
    return null;
}

/**
 * Collects modified and untracked repository-relative file paths from git status.
 * @returns {{ ok: true, files: string[] } | { ok: false, error: string }}
 */
function detectChangedFiles() {
    const git = findGitExecutable();
    if (!git) {
        return { ok: false, error: 'git not found on PATH; pass file paths explicitly (e.g. node scripts/test-fast.mjs modules/foo.mjs)' };
    }
    const res = spawnSync(git, ['status', '--porcelain', '-uall'], {
        cwd: REPO_ROOT,
        encoding: 'utf8',
    });
    if (res.status !== 0) {
        return { ok: false, error: String(res.stderr || 'git status failed').trim() };
    }
    /** @type {string[]} */
    const files = [];
    for (const line of String(res.stdout || '').split(/\r?\n/)) {
        if (!line || line.length < 4) continue;
        let p = line.slice(3).trim();
        const arrow = p.indexOf(' -> ');
        if (arrow !== -1) p = p.slice(arrow + 4).trim();
        p = p.replace(/^"(.*)"$/, '$1');
        const rel = toPosixRel(p);
        if (rel) files.push(rel);
    }
    return { ok: true, files: [...new Set(files)] };
}

/**
 * Loads all test suite files and their contents for target-to-test matching.
 * @returns {Array<{ name: string, rel: string, content: string }>}
 */
function loadTestIndex() {
    const names = fs.readdirSync(TESTS_DIR)
        .filter((f) => f.endsWith('.test.mjs'))
        .sort((a, b) => a.localeCompare(b));
    return names.map((name) => ({
        name,
        rel: `tests/${name}`,
        content: fs.readFileSync(path.join(TESTS_DIR, name), 'utf8'),
    }));
}

/**
 * Maps changed source files to matching test files.
 * @param {string[]} targetRels
 * @param {Array<{ name: string, rel: string, content: string }>} testIndex
 * @returns {{ testFiles: string[], reasons: Map<string, string>, unmapped: string[] }}
 */
function mapTargetsToTests(targetRels, testIndex) {
    /** @type {Set<string>} */
    const selected = new Set();
    /** @type {Map<string, string>} */
    const reasons = new Map();
    /** @type {string[]} */
    const unmapped = [];

    /**
     * @param {string} testRel
     * @param {string} reason
     * @returns {void}
     */
    const add = (testRel, reason) => {
        selected.add(testRel);
        if (!reasons.has(testRel)) reasons.set(testRel, reason);
    };

    for (const rel of targetRels) {
        if (/^tests\/[^/]+\.test\.mjs$/.test(rel) && fs.existsSync(path.join(REPO_ROOT, rel))) {
            add(rel, `direct:${rel}`);
            continue;
        }
        if (rel.startsWith('tests/helpers/') || rel.startsWith('tests/fixtures/')) {
            for (const t of testIndex) add(t.rel, `shared-fixture:${rel}`);
            continue;
        }

        const exactMatches = testIndex.filter((t) => t.content.includes(rel));
        if (exactMatches.length > 0) {
            for (const t of exactMatches) add(t.rel, `import:${rel}`);
            continue;
        }

        const base = path.posix.basename(rel);
        const isSpecificCode = /\.(js|mjs|css)$/.test(base) && !['index.js', 'main.mjs', 'index.html', 'style.css'].includes(base);
        if (isSpecificCode) {
            const baseMatches = testIndex.filter((t) => t.content.includes(base));
            if (baseMatches.length > 0) {
                for (const t of baseMatches) add(t.rel, `ref:${base}`);
                continue;
            }
        }

        let matchedFallback = false;
        for (const rule of DOMAIN_FALLBACK_TESTS) {
            if (rule.match.test(rel)) {
                for (const name of rule.tests) {
                    const entry = testIndex.find((t) => t.name === name);
                    if (entry) add(entry.rel, `domain:${rel}`);
                }
                matchedFallback = true;
                break;
            }
        }
        if (!matchedFallback) unmapped.push(rel);
    }

    return {
        testFiles: [...selected].sort((a, b) => a.localeCompare(b)),
        reasons,
        unmapped,
    };
}

/**
 * Suggests relevant Bug Hunter case numbers for the given target files.
 * @param {string[]} targetRels
 * @returns {string[]}
 */
function suggestBugHunterCases(targetRels) {
    /** @type {Set<string>} */
    const nums = new Set();
    for (const rel of targetRels) {
        for (const rule of BUG_HUNTER_HINTS) {
            if (rule.match.test(rel)) {
                for (const n of rule.cases.split(',')) nums.add(n.trim());
            }
        }
    }
    return [...nums].sort((a, b) => Number(a) - Number(b));
}

/**
 * Parses CLI options and positional file arguments.
 * @param {string[]} argv
 * @returns {{ files: string[], changed: boolean, all: boolean, dryRun: boolean, checkOnly: boolean, verbose: boolean, ciEnv: boolean, pattern: string, help: boolean }}
 */
function parseArgs(argv) {
    const opts = {
        /** @type {string[]} */
        files: [],
        changed: false,
        all: false,
        dryRun: false,
        checkOnly: false,
        verbose: false,
        ciEnv: false,
        pattern: '',
        help: false,
    };
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (a === '--changed' || a === '-c') opts.changed = true;
        else if (a === '--all' || a === '--full') opts.all = true;
        else if (a === '--dry-run' || a === '--list') opts.dryRun = true;
        else if (a === '--check-only') opts.checkOnly = true;
        else if (a === '--verbose' || a === '-v') opts.verbose = true;
        else if (a === '--ci-env') opts.ciEnv = true;
        else if (a === '--help' || a === '-h') opts.help = true;
        else if ((a === '--pattern' || a === '-t') && argv[i + 1] !== undefined) opts.pattern = argv[++i];
        else if (a.startsWith('--pattern=')) opts.pattern = a.slice(10);
        else if (a === '--') {
            opts.files.push(...argv.slice(i + 1));
            break;
        } else if (a.startsWith('-')) {
            throw new Error(`Unknown option: ${a}`);
        } else {
            opts.files.push(a);
        }
    }
    return opts;
}

/**
 * Runs `node --check` on checkable target files and collects syntax failures.
 * @param {string[]} targetRels
 * @returns {{ checked: number, failures: Array<{ rel: string, output: string }> }}
 */
function runSyntaxChecks(targetRels) {
    const checkable = targetRels.filter((rel) => {
        if (!CHECKABLE_EXTS.has(path.posix.extname(rel))) return false;
        return fs.existsSync(path.join(REPO_ROOT, rel));
    });
    /** @type {Array<{ rel: string, output: string }>} */
    const failures = [];
    for (const rel of checkable) {
        const res = spawnSync(process.execPath, ['--check', path.join(REPO_ROOT, rel)], {
            cwd: REPO_ROOT,
            encoding: 'utf8',
        });
        if (res.status !== 0) {
            failures.push({ rel, output: String(res.stderr || res.stdout || 'Syntax check failed').trim() });
        }
    }
    return { checked: checkable.length, failures };
}

/**
 * Extracts TAP test counts and failure blocks from test runner output.
 * @param {string | Buffer | null | undefined} stdout
 * @param {string | Buffer | null | undefined} stderr
 * @returns {{ stats: { tests: number, pass: number, fail: number, skipped: number, durationMs: number | null }, failureLines: string[], errText: string }}
 */
function summarizeTapOutput(stdout, stderr) {
    const lines = String(stdout || '').split(/\r?\n/);
    /** @type {{ tests: number, pass: number, fail: number, skipped: number, durationMs: number | null }} */
    const stats = { tests: 0, pass: 0, fail: 0, skipped: 0, durationMs: null };
    /** @type {string[]} */
    const failureLines = [];
    let inFailureBlock = false;
    let failBlockDepth = 0;

    for (const line of lines) {
        let m;
        if ((m = /^# tests (\d+)$/.exec(line))) stats.tests = Number(m[1]);
        else if ((m = /^# pass (\d+)$/.exec(line))) stats.pass = Number(m[1]);
        else if ((m = /^# fail (\d+)$/.exec(line))) stats.fail = Number(m[1]);
        else if ((m = /^# skipped (\d+)$/.exec(line))) stats.skipped = Number(m[1]);
        else if ((m = /^# duration_ms ([\d.]+)$/.exec(line))) stats.durationMs = Number(m[1]);

        const trimmed = line.trimStart();
        if (/^not ok\b/.test(trimmed)) {
            inFailureBlock = true;
            failBlockDepth = line.length - trimmed.length;
            failureLines.push(line);
            continue;
        }
        if (inFailureBlock) {
            const indent = line.length - trimmed.length;
            if (trimmed === '...') {
                failureLines.push(line);
                inFailureBlock = false;
            } else if (/^(ok|not ok|#\s)/.test(trimmed) && indent <= failBlockDepth) {
                inFailureBlock = false;
            } else {
                failureLines.push(line);
            }
        }
    }

    const errText = String(stderr || '').trim();
    return { stats, failureLines, errText };
}

function printHelp() {
    console.log([
        'Usage: node scripts/test-fast.mjs [options] [files...]',
        'Options:',
        '  --changed, -c         Map modified files via git status (falls back if git unavailable)',
        '  --all, --full         Run all tests/*.test.mjs with compact pass/fail summary',
        '  --pattern, -t <re>    Pass --test-name-pattern=<re> to node --test',
        '  --check-only          Run node --check and print mapped tests/bug-hunter cases only',
        '  --dry-run, --list     Print mapped tests and bug-hunter cases without executing',
        '  --ci-env              Set ST_TEST_DIR=C:\\nonexistent-st during test run',
        '  --verbose, -v         Stream raw spec output instead of compact summary',
    ].join('\n'));
}

function main() {
    let opts;
    try {
        opts = parseArgs(process.argv.slice(2));
    } catch (err) {
        console.error(err.message);
        printHelp();
        process.exit(2);
    }
    if (opts.help) {
        printHelp();
        process.exit(0);
    }

    /** @type {string[]} */
    const targetRels = [];
    for (const f of opts.files) {
        const rel = toPosixRel(f);
        if (!rel) {
            console.error(`Path outside repository ignored: ${f}`);
            process.exit(2);
        }
        targetRels.push(rel);
    }

    if (opts.changed || (!opts.all && targetRels.length === 0)) {
        const changed = detectChangedFiles();
        if (!changed.ok) {
            if (!opts.all && targetRels.length === 0) {
                console.error(changed.error);
                printHelp();
                process.exit(2);
            }
            console.warn(`WARN: ${changed.error}`);
        } else {
            targetRels.push(...changed.files);
        }
    }

    const uniqueTargets = [...new Set(targetRels)];
    const testIndex = loadTestIndex();
    const mapped = opts.all
        ? { testFiles: testIndex.map((t) => t.rel), reasons: new Map(), unmapped: [] }
        : mapTargetsToTests(uniqueTargets, testIndex);
    const bhCases = suggestBugHunterCases(uniqueTargets);

    if (opts.dryRun) {
        console.log(`TARGETS (${uniqueTargets.length}): ${uniqueTargets.join(', ') || '(none)'}`);
        console.log(`TESTS (${mapped.testFiles.length}): ${mapped.testFiles.join(', ') || '(none)'}`);
        if (opts.pattern) console.log(`PATTERN: ${opts.pattern}`);
        if (mapped.unmapped.length) console.log(`UNMAPPED: ${mapped.unmapped.join(', ')}`);
        if (bhCases.length) console.log(`BUG-HUNTER HINT: node bug-hunter/run.mjs --cases ${bhCases.join(',')}`);
        process.exit(0);
    }

    if (uniqueTargets.length > 0 && !opts.all) {
        const syntax = runSyntaxChecks(uniqueTargets);
        if (syntax.failures.length > 0) {
            console.error(`CHECK FAIL (${syntax.failures.length}/${syntax.checked})`);
            for (const f of syntax.failures) {
                console.error(`--- ${f.rel} ---\n${f.output}`);
            }
            process.exit(1);
        }
        console.log(`CHECK OK (${syntax.checked} file)`);
    }

    if (opts.checkOnly) {
        console.log(`TESTS (${mapped.testFiles.length}): ${mapped.testFiles.join(', ') || '(none)'}`);
        if (bhCases.length) console.log(`BUG-HUNTER HINT: node bug-hunter/run.mjs --cases ${bhCases.join(',')}`);
        process.exit(0);
    }

    if (mapped.testFiles.length === 0) {
        console.log(`NO MATCHED TESTS for: ${uniqueTargets.join(', ') || '(none)'}`);
        if (bhCases.length) console.log(`BUG-HUNTER HINT: node bug-hunter/run.mjs --cases ${bhCases.join(',')}`);
        process.exit(0);
    }

    const env = { ...process.env };
    if (opts.ciEnv) env.ST_TEST_DIR = 'C:\\nonexistent-st';

    const reporter = opts.verbose ? 'spec' : 'tap';
    const nodeArgs = ['--test', `--test-reporter=${reporter}`];
    if (opts.pattern) nodeArgs.push(`--test-name-pattern=${opts.pattern}`);
    nodeArgs.push(...mapped.testFiles);

    const t0 = Date.now();
    if (opts.verbose) {
        const res = spawnSync(process.execPath, nodeArgs, { cwd: REPO_ROOT, env, stdio: 'inherit' });
        if (bhCases.length) console.log(`BUG-HUNTER HINT: node bug-hunter/run.mjs --cases ${bhCases.join(',')}`);
        process.exit(res.status ?? 1);
    }

    const res = spawnSync(process.execPath, nodeArgs, {
        cwd: REPO_ROOT,
        env,
        encoding: 'utf8',
        maxBuffer: 16 * 1024 * 1024,
    });
    const elapsedSec = ((Date.now() - t0) / 1000).toFixed(2);
    const { stats, failureLines, errText } = summarizeTapOutput(res.stdout, res.stderr);
    const statusTag = res.status === 0 ? 'PASS' : 'FAIL';
    const scopeLabel = opts.all ? 'all' : mapped.testFiles.join(', ');
    const patternSuffix = opts.pattern ? ` [pattern: ${opts.pattern}]` : '';
    console.log(`${statusTag} ${stats.pass}/${stats.tests} (${stats.fail} fail, ${stats.skipped} skip) in ${elapsedSec}s — ${scopeLabel}${patternSuffix}`);

    if (res.status !== 0) {
        if (failureLines.length > 0) {
            const shown = failureLines.slice(0, MAX_FAIL_LINES);
            console.error(shown.join('\n'));
            if (failureLines.length > MAX_FAIL_LINES) {
                console.error(`... (${failureLines.length - MAX_FAIL_LINES} more lines truncated; re-run with --verbose)`);
            }
        } else if (errText) {
            console.error(errText.split(/\r?\n/).slice(0, MAX_FAIL_LINES).join('\n'));
        }
        process.exit(res.status ?? 1);
    }

    if (bhCases.length) {
        console.log(`BUG-HUNTER HINT (run once at batch end): node bug-hunter/run.mjs --cases ${bhCases.join(',')}`);
    }
    if (mapped.unmapped.length) {
        console.log(`UNMAPPED (verify manually if needed): ${mapped.unmapped.join(', ')}`);
    }
}

main();

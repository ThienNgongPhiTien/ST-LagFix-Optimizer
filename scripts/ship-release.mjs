// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { getSystemInfo } from '../modules/system-info.mjs';
import { scanSillyTavern } from '../modules/scanner.mjs';
import { applyOptimizations } from '../modules/patcher.mjs';
import { resolveStWorkspace } from '../modules/st-workspace.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const REPO_ROOT = path.resolve(__dirname, '..');

const RELEASE_WORKFLOW_FILE = 'release.yml';
const PROTECTED_BRANCHES = new Set(['main', 'master']);
const EXCLUDED_AUTO_APPLY_IDS = new Set(['opt_render_depth']);
const ZIP_EOCD_SIG = 0x06054b50;
const ZIP_CD_SIG = 0x02014b50;

/**
 * @typedef {object} ShipOptions
 * @property {boolean} dryRun
 * @property {boolean} merge
 * @property {boolean} admin
 * @property {boolean} release
 * @property {boolean} apply
 * @property {string} zipDir
 * @property {string} stDir
 * @property {string} userHandle
 * @property {string} prTitle
 * @property {boolean} help
 */

/**
 * @typedef {object} ChangelogSection
 * @property {string} version
 * @property {string} heading
 * @property {string} summary
 * @property {string} body
 */

/**
 * @typedef {object} ZipAuditResult
 * @property {number} fileCount
 * @property {number} sizeBytes
 * @property {string} sha256
 * @property {boolean} hasTypes
 * @property {boolean} hasJsconfig
 * @property {boolean} hasShipRelease
 * @property {boolean} hasSharedConstants
 * @property {string[]} entries
 */

/**
 * Parses CLI flags and environment fallbacks without hardcoding personal paths.
 * @param {string[]} [argv]
 * @param {Record<string, string | undefined>} [env]
 * @returns {ShipOptions}
 */
export function parseCliArgs(argv = [], env = process.env) {
    /** @type {ShipOptions} */
    const opts = {
        dryRun: false,
        merge: true,
        admin: true,
        release: true,
        apply: true,
        zipDir: String(env?.ST_RELEASE_ZIP_DIR || '').trim(),
        stDir: String(env?.ST_LIVE_DIR || '').trim(),
        userHandle: 'default-user',
        prTitle: '',
        help: false,
    };

    /**
     * @param {string} flag
     * @param {number} idx
     * @returns {{ value: string, nextIdx: number }}
     */
    const consumeValue = (flag, idx) => {
        const arg = argv[idx];
        const eqIdx = arg.indexOf('=');
        if (eqIdx !== -1) {
            return { value: arg.slice(eqIdx + 1).trim(), nextIdx: idx };
        }
        const next = argv[idx + 1];
        if (next === undefined || next.startsWith('--')) {
            throw new Error(`Missing value for ${flag}`);
        }
        return { value: String(next).trim(), nextIdx: idx + 1 };
    };

    for (let i = 0; i < argv.length; i += 1) {
        const arg = String(argv[i] || '');
        if (arg === '--help' || arg === '-h') {
            opts.help = true;
        } else if (arg === '--dry-run') {
            opts.dryRun = true;
        } else if (arg === '--merge') {
            opts.merge = true;
        } else if (arg === '--no-merge') {
            opts.merge = false;
        } else if (arg === '--admin') {
            opts.admin = true;
        } else if (arg === '--no-admin') {
            opts.admin = false;
        } else if (arg === '--release') {
            opts.release = true;
        } else if (arg === '--no-release') {
            opts.release = false;
        } else if (arg === '--apply') {
            opts.apply = true;
        } else if (arg === '--no-apply') {
            opts.apply = false;
        } else if (arg === '--zip-dir' || arg.startsWith('--zip-dir=')) {
            const parsed = consumeValue('--zip-dir', i);
            opts.zipDir = parsed.value;
            i = parsed.nextIdx;
        } else if (arg === '--st-dir' || arg.startsWith('--st-dir=')) {
            const parsed = consumeValue('--st-dir', i);
            opts.stDir = parsed.value;
            i = parsed.nextIdx;
        } else if (arg === '--user' || arg.startsWith('--user=')) {
            const parsed = consumeValue('--user', i);
            opts.userHandle = parsed.value || 'default-user';
            i = parsed.nextIdx;
        } else if (arg === '--pr-title' || arg.startsWith('--pr-title=')) {
            const parsed = consumeValue('--pr-title', i);
            opts.prTitle = parsed.value;
            i = parsed.nextIdx;
        } else {
            throw new Error(`Unknown CLI argument: ${arg}`);
        }
    }

    if (!opts.merge) {
        opts.release = false;
    }

    return opts;
}

/**
 * Formats CLI help output.
 * @returns {string}
 */
export function formatHelpText() {
    return [
        'ST-LagFix Optimizer — One-Command Release Shipper (scripts/ship-release.mjs)',
        '',
        'Usage:',
        '  node scripts/ship-release.mjs [options]',
        '',
        'Options:',
        '  --dry-run             Run pre-checks and print planned steps without mutating git/GitHub/ST',
        '  --merge / --no-merge  Merge PR into main after 100% green CI (default: --merge)',
        '  --admin / --no-admin  Pass --admin to gh pr merge (default: --admin)',
        '  --release / --no-release  Create/push signed tag v<ver> and watch release.yml (default: --release)',
        '  --apply / --no-apply  Apply optimizations to --st-dir / ST_LIVE_DIR (default: --apply)',
        '  --zip-dir <dir>       Download & verify official release zip + sha256 (env: ST_RELEASE_ZIP_DIR)',
        '  --st-dir <path>       Apply & verify on local SillyTavern folder (env: ST_LIVE_DIR)',
        '  --user <handle>       SillyTavern user handle (default: default-user)',
        '  --pr-title <title>    Override auto-generated PR title from CHANGELOG.md',
        '  -h, --help            Show this help text',
    ].join('\n');
}

/**
 * Escapes special regex metacharacters.
 * @param {string} str
 * @returns {string}
 */
function escapeRegExp(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Extracts the changelog section for a specific semver version from CHANGELOG.md.
 * @param {string} changelogText
 * @param {string} version
 * @returns {ChangelogSection | null}
 */
export function extractChangelogSection(changelogText, version) {
    const ver = String(version || '').trim();
    if (!ver) return null;
    const normalized = String(changelogText || '').replace(/\r\n/g, '\n');
    const headingRe = new RegExp(`^## \\[${escapeRegExp(ver)}\\][^\\n]*$`, 'm');
    const startMatch = headingRe.exec(normalized);
    if (!startMatch) return null;

    const heading = startMatch[0].trim();
    const afterHeadingIdx = startMatch.index + startMatch[0].length;
    const rest = normalized.slice(afterHeadingIdx);
    const nextHeadingMatch = /\n## \[[^\]]+\]/.exec(rest);
    const rawBody = (nextHeadingMatch ? rest.slice(0, nextHeadingMatch.index) : rest).trim();

    const emDashIdx = heading.indexOf('—');
    let summary = '';
    if (emDashIdx !== -1) {
        summary = heading.slice(emDashIdx + 1).trim();
    } else {
        const afterBracket = heading.replace(new RegExp(`^## \\[${escapeRegExp(ver)}\\]\\s*(?:-\\s*\\d{4}-\\d{2}-\\d{2})?\\s*[-–:]?\\s*`), '').trim();
        summary = afterBracket;
    }

    return {
        version: ver,
        heading,
        summary,
        body: rawBody,
    };
}

/**
 * Builds PR title and markdown body from package version and CHANGELOG section.
 * @param {string} version
 * @param {ChangelogSection | null} section
 * @param {string} [titleOverride]
 * @returns {{ title: string, body: string }}
 */
export function buildPrMetadata(version, section, titleOverride = '') {
    const cleanOverride = String(titleOverride || '').trim();
    const summaryPart = section?.summary ? `: ${section.summary}` : '';
    const rawTitle = cleanOverride || `release(v${version})${summaryPart}`;
    const title = rawTitle.length > 120 ? `${rawTitle.slice(0, 117)}...` : rawTitle;
    const body = section?.body
        ? `## Release v${version}\n\n${section.body}\n`
        : `## Release v${version}\n\nAutomated release PR for \`v${version}\`.\n`;
    return { title, body };
}

/**
 * Computes lowercase hex SHA-256 of a file on disk.
 * @param {string} filePath
 * @returns {string}
 */
export function sha256File(filePath) {
    const hash = crypto.createHash('sha256');
    hash.update(fs.readFileSync(filePath));
    return hash.digest('hex').toLowerCase();
}

/**
 * Parses expected SHA-256 digest from a `.sha256` sidecar file (`<hex>  <filename>`).
 * @param {string} shaFileText
 * @returns {string}
 */
export function parseSha256Text(shaFileText) {
    const match = /\b([a-f0-9]{64})\b/i.exec(String(shaFileText || ''));
    return match ? match[1].toLowerCase() : '';
}

/**
 * Lists all archive entry paths from a ZIP file's Central Directory using pure Node.js.
 * @param {string} zipPath
 * @returns {string[]}
 */
export function listZipEntries(zipPath) {
    const buf = fs.readFileSync(zipPath);
    if (buf.length < 22) {
        throw new Error(`Invalid zip file (too small): ${zipPath}`);
    }
    const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);

    const minOffset = Math.max(0, buf.length - 65557);
    let eocdOffset = -1;
    for (let pos = buf.length - 22; pos >= minOffset; pos -= 1) {
        if (view.getUint32(pos, true) === ZIP_EOCD_SIG) {
            const commentLen = view.getUint16(pos + 20, true);
            if (pos + 22 + commentLen === buf.length) {
                eocdOffset = pos;
                break;
            }
        }
    }
    if (eocdOffset === -1) {
        throw new Error(`ZIP End-of-Central-Directory record not found: ${zipPath}`);
    }

    const totalEntries = view.getUint16(eocdOffset + 10, true);
    const cdSize = view.getUint32(eocdOffset + 12, true);
    const cdOffset = view.getUint32(eocdOffset + 16, true);
    if (cdOffset + cdSize > buf.length) {
        throw new Error(`Corrupt ZIP Central Directory bounds: ${zipPath}`);
    }

    /** @type {string[]} */
    const entries = [];
    let cursor = cdOffset;
    for (let i = 0; i < totalEntries; i += 1) {
        if (cursor + 46 > buf.length || view.getUint32(cursor, true) !== ZIP_CD_SIG) {
            throw new Error(`Corrupt ZIP Central Directory entry at index ${i}`);
        }
        const nameLen = view.getUint16(cursor + 28, true);
        const extraLen = view.getUint16(cursor + 30, true);
        const commentLen = view.getUint16(cursor + 32, true);
        const nameStart = cursor + 46;
        const nameEnd = nameStart + nameLen;
        if (nameEnd > buf.length) {
            throw new Error(`Truncated ZIP entry filename at index ${i}`);
        }
        entries.push(buf.toString('utf8', nameStart, nameEnd).replace(/\\/g, '/'));
        cursor = nameEnd + extraLen + commentLen;
    }
    return entries;
}

/**
 * Inspects a downloaded release `.zip` for SHA-256 and required inclusion/exclusion invariants.
 * @param {string} zipPath
 * @returns {ZipAuditResult}
 */
export function inspectReleaseZip(zipPath) {
    const stat = fs.statSync(zipPath);
    const sha256 = sha256File(zipPath);
    const entries = listZipEntries(zipPath);
    const hasTypes = entries.some((e) => e === 'types' || e.startsWith('types/'));
    const hasJsconfig = entries.includes('jsconfig.json');
    const hasShipRelease = entries.includes('scripts/ship-release.mjs');
    const hasSharedConstants = entries.includes('modules/shared-constants.mjs');
    return {
        fileCount: entries.length,
        sizeBytes: stat.size,
        sha256,
        hasTypes,
        hasJsconfig,
        hasShipRelease,
        hasSharedConstants,
        entries,
    };
}

/**
 * Selects actionable optimization IDs from a SillyTavern scan while strictly excluding `opt_render_depth`.
 * @param {Array<{ id?: string, status?: string, defaultSelected?: boolean, category?: string }>} checks
 * @returns {string[]}
 */
export function selectSafeAutoApplyIds(checks) {
    const list = Array.isArray(checks) ? checks : [];
    /** @type {string[]} */
    const ids = [];
    for (const check of list) {
        const id = String(check?.id || '');
        if (!id || EXCLUDED_AUTO_APPLY_IDS.has(id)) continue;
        if (check?.status !== 'needs_patch') continue;
        if (check?.defaultSelected === true) {
            ids.push(id);
        }
    }
    return ids;
}

/**
 * Executes a subprocess strictly via argument arrays without invoking a shell.
 * @param {string} cmd
 * @param {string[]} args
 * @param {{ cwd?: string, inheritStdio?: boolean, allowFailure?: boolean, env?: NodeJS.ProcessEnv }} [options]
 * @returns {{ status: number, stdout: string, stderr: string }}
 */
function runCmd(cmd, args, options = {}) {
    const res = spawnSync(cmd, args, {
        cwd: options.cwd || REPO_ROOT,
        encoding: 'utf8',
        stdio: options.inheritStdio ? 'inherit' : 'pipe',
        windowsHide: true,
        maxBuffer: 16 * 1024 * 1024,
        env: options.env || process.env,
    });
    if (res.error) {
        if (options.allowFailure) {
            return { status: 1, stdout: '', stderr: String(res.error.message || res.error) };
        }
        throw new Error(`Command failed to start (${cmd}): ${res.error.message || res.error}`);
    }
    const status = typeof res.status === 'number' ? res.status : 1;
    const stdout = typeof res.stdout === 'string' ? res.stdout : '';
    const stderr = typeof res.stderr === 'string' ? res.stderr : '';
    if (status !== 0 && !options.allowFailure) {
        const detail = (stderr || stdout).trim();
        throw new Error(`Command exited ${status}: ${cmd} ${args.join(' ')}${detail ? `\n${detail}` : ''}`);
    }
    return { status, stdout, stderr };
}

/**
 * Sleeps synchronously via Atomics.wait without shell calls.
 * @param {number} ms
 */
function sleepSync(ms) {
    const arr = new Int32Array(new SharedArrayBuffer(4));
    Atomics.wait(arr, 0, 0, Math.max(0, ms));
}

/**
 * Reads `package.json` and validates semver + zero runtime/dev dependencies.
 * @param {string} repoRoot
 * @returns {{ version: string, name: string }}
 */
export function validatePackageManifest(repoRoot) {
    const pkgPath = path.join(repoRoot, 'package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    const version = String(pkg?.version || '').trim();
    if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) {
        throw new Error(`Invalid package.json version: "${version}"`);
    }
    const deps = Object.keys(pkg?.dependencies || {});
    const devDeps = Object.keys(pkg?.devDependencies || {});
    if (deps.length > 0 || devDeps.length > 0) {
        throw new Error(
            `0-npm-install invariant violated: dependencies=[${deps.join(', ')}], devDependencies=[${devDeps.join(', ')}]`,
        );
    }
    return { version, name: String(pkg?.name || 'st-lagfix-optimizer') };
}

/**
 * Determines whether local git config enables commit/tag cryptographic signing.
 * @param {string} repoRoot
 * @returns {boolean}
 */
function shouldSignTag(repoRoot) {
    const tagSign = runCmd('git', ['config', '--get', 'tag.gpgsign'], { cwd: repoRoot, allowFailure: true }).stdout.trim();
    const commitSign = runCmd('git', ['config', '--get', 'commit.gpgsign'], { cwd: repoRoot, allowFailure: true }).stdout.trim();
    const signingKey = runCmd('git', ['config', '--get', 'user.signingkey'], { cwd: repoRoot, allowFailure: true }).stdout.trim();
    return tagSign === 'true' || commitSign === 'true' || signingKey.length > 0;
}

/**
 * Extracts GitHub Actions workflow run IDs from PR check links.
 * @param {Array<{ link?: string, bucket?: string, name?: string }>} checks
 * @returns {{ actionRunIds: string[], checkRunIds: string[] }}
 */
export function extractFailedCheckIds(checks) {
    const actionRunIds = new Set();
    const checkRunIds = new Set();
    for (const item of Array.isArray(checks) ? checks : []) {
        if (item?.bucket !== 'fail' && item?.bucket !== 'cancel') continue;
        const link = String(item?.link || '');
        const runMatch = /\/actions\/runs\/(\d+)/.exec(link);
        if (runMatch) {
            actionRunIds.add(runMatch[1]);
            continue;
        }
        const checkMatch = /\/runs\/(\d+)/.exec(link);
        if (checkMatch) {
            checkRunIds.add(checkMatch[1]);
        }
    }
    return { actionRunIds: [...actionRunIds], checkRunIds: [...checkRunIds] };
}

/**
 * Prints failed workflow logs or CodeQL check-run annotations before aborting.
 * @param {string} repoRoot
 * @param {Array<{ link?: string, bucket?: string, name?: string }>} checks
 */
function printFailedCiDiagnostics(repoRoot, checks) {
    const { actionRunIds, checkRunIds } = extractFailedCheckIds(checks);
    for (const runId of actionRunIds) {
        console.error(`\n--- Failed Actions Run Log (${runId}) ---`);
        const logRes = runCmd('gh', ['run', 'view', runId, '--log-failed'], { cwd: repoRoot, allowFailure: true });
        if (logRes.stdout.trim()) console.error(logRes.stdout.trim());
        else if (logRes.stderr.trim()) console.error(logRes.stderr.trim());
    }
    if (checkRunIds.length > 0) {
        const repoRes = runCmd('gh', ['repo', 'view', '--json', 'nameWithOwner', '--jq', '.nameWithOwner'], {
            cwd: repoRoot,
            allowFailure: true,
        });
        const slug = repoRes.stdout.trim();
        if (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(slug)) {
            for (const checkId of checkRunIds) {
                if (!/^\d+$/.test(checkId)) continue;
                console.error(`\n--- Failed Check Run Annotations (${checkId}) ---`);
                const annRes = runCmd('gh', ['api', `repos/${slug}/check-runs/${checkId}/annotations`], {
                    cwd: repoRoot,
                    allowFailure: true,
                });
                if (annRes.stdout.trim()) console.error(annRes.stdout.trim());
            }
        }
    }
}

/**
 * Formats boolean flag for summary output (`True` / `False`).
 * @param {boolean} val
 * @returns {string}
 */
function pyBool(val) {
    return val ? 'True' : 'False';
}

/**
 * Executes local SillyTavern apply + post-verification without stopping port 8000.
 * @param {string} stDir
 * @param {string} userHandle
 * @param {string} expectedVersion
 * @param {boolean} dryRun
 * @returns {Promise<{ applied: number, postScore: number, settingsShaUnchanged: boolean, manifestVersion: string, stRunning: boolean }>}
 */
async function runLocalStApply(stDir, userHandle, expectedVersion, dryRun) {
    const ws = resolveStWorkspace(stDir, userHandle, { requireServerJs: true });
    const targetUser = ws.userHandle || userHandle || 'default-user';
    const settingsPath = ws.settingsPath;
    const hasSettings = Boolean(settingsPath && fs.existsSync(settingsPath));
    const preSettingsSha = hasSettings ? sha256File(settingsPath) : '';

    const sysInfo = await getSystemInfo();
    const preScan = await scanSillyTavern(stDir, sysInfo, targetUser);
    if (!preScan.ok) {
        throw new Error(`scanSillyTavern failed: ${preScan.error || 'unknown error'}`);
    }

    const selectedIds = selectSafeAutoApplyIds(preScan.checks || []);
    if (dryRun) {
        console.log(`  [DRY-RUN] ST Dir resolved (user=${targetUser}, stRunning=${Boolean(preScan.stRunning)}, preScore=${preScan.healthScore})`);
        console.log(`  [DRY-RUN] Would apply ${selectedIds.length} safe patch(es) (opt_render_depth excluded): ${selectedIds.join(', ') || '(none needed)'}`);
        return {
            applied: 0,
            postScore: Number(preScan.healthScore || 0),
            settingsShaUnchanged: true,
            manifestVersion: expectedVersion,
            stRunning: Boolean(preScan.stRunning),
        };
    }

    let appliedCount = 0;
    if (selectedIds.length > 0) {
        const applyRes = await applyOptimizations(stDir, targetUser, selectedIds, {
            isAndroid: Boolean(sysInfo.isAndroid),
            platform: sysInfo.platform,
            totalRamGB: sysInfo.ram?.totalGB,
            includeDependencies: true,
        });
        if (!applyRes.ok) {
            throw new Error(`applyOptimizations failed: ${applyRes.error || 'unknown error'}`);
        }
        const failed = Number(applyRes.summary?.failed || 0);
        const incompatible = Number(applyRes.summary?.incompatible || 0);
        appliedCount = Number(applyRes.summary?.applied || 0);
        if (failed !== 0 || incompatible !== 0) {
            throw new Error(`applyOptimizations reported failed=${failed}, incompatible=${incompatible}`);
        }
    }

    const postScan = await scanSillyTavern(stDir, sysInfo, targetUser);
    if (!postScan.ok) {
        throw new Error(`Post-apply scanSillyTavern failed: ${postScan.error || 'unknown error'}`);
    }
    const postScore = Number(postScan.healthScore || 0);
    if (postScore !== 100) {
        throw new Error(`Post-apply health score mismatch: expected POST_SCORE=100, got ${postScore}`);
    }

    if (hasSettings) {
        const postSettingsSha = sha256File(settingsPath);
        if (postSettingsSha !== preSettingsSha) {
            throw new Error(`settings.json SHA-256 changed unexpectedly (${preSettingsSha} -> ${postSettingsSha})`);
        }
    }

    const manifestPath = path.join(ws.stPath, 'public', 'scripts', 'extensions', 'third-party', 'ST-SpeedBoost', 'manifest.json');
    if (!fs.existsSync(manifestPath)) {
        throw new Error(`ST-SpeedBoost manifest.json not found after apply: ${manifestPath}`);
    }
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    const manifestVersion = String(manifest?.version || '').trim();
    if (manifestVersion !== expectedVersion) {
        throw new Error(`ST-SpeedBoost manifest version mismatch: expected ${expectedVersion}, got ${manifestVersion}`);
    }

    return {
        applied: appliedCount,
        postScore,
        settingsShaUnchanged: true,
        manifestVersion,
        stRunning: Boolean(postScan.stRunning),
    };
}

/**
 * Executes the complete fail-fast ship-release pipeline.
 * @param {ShipOptions} opts
 * @param {{ repoRoot?: string }} [ctx]
 * @returns {Promise<{ ok: boolean, dryRun: boolean, version: string, branch: string, prUrl: string, releaseUrl: string }>}
 */
export async function shipRelease(opts, ctx = {}) {
    const repoRoot = ctx.repoRoot || REPO_ROOT;
    const modeLabel = opts.dryRun ? '[DRY-RUN]' : '[LIVE]';

    console.log(`\n=== ST-LagFix Ship Release ${modeLabel} ===`);

    // Step 1: Pre-checks
    console.log('[1/7] Pre-check: git status, branch, version & 0-npm-install...');
    const dirtyOut = runCmd('git', ['status', '--porcelain'], { cwd: repoRoot }).stdout.trim();
    if (dirtyOut) {
        if (opts.dryRun) {
            console.log(`  [DRY-RUN WARN] Working tree has uncommitted changes (live run will fail-fast):\n${dirtyOut.split('\n').slice(0, 8).map((l) => `    ${l}`).join('\n')}`);
        } else {
            throw new Error(`Pre-check failed: working tree is not clean:\n${dirtyOut}`);
        }
    }

    const branch = runCmd('git', ['branch', '--show-current'], { cwd: repoRoot }).stdout.trim();
    if (!branch || PROTECTED_BRANCHES.has(branch)) {
        throw new Error(`Pre-check failed: must run from a feature branch (current: "${branch || '(detached)'}")`);
    }

    const { version } = validatePackageManifest(repoRoot);
    const bumpRes = runCmd(process.execPath, [path.join(repoRoot, 'scripts', 'bump-version.mjs'), '--check'], {
        cwd: repoRoot,
    });
    const bumpLine = bumpRes.stdout.trim().split('\n').pop() || 'VERSION_OK';

    const changelogText = fs.readFileSync(path.join(repoRoot, 'CHANGELOG.md'), 'utf8');
    const section = extractChangelogSection(changelogText, version);
    if (!section && !opts.dryRun) {
        throw new Error(`Pre-check failed: CHANGELOG.md has no section for version [${version}]`);
    }
    const prMeta = buildPrMetadata(version, section, opts.prTitle);
    const signTag = shouldSignTag(repoRoot);
    const tagName = `v${version}`;

    console.log(`  OK: branch=${branch} | version=${version} | ${bumpLine} | 0-deps=True | tagSign=${pyBool(signTag)}`);
    if (!section) {
        console.log(`  [DRY-RUN WARN] No CHANGELOG.md heading found for [${version}]`);
    }

    if (opts.dryRun) {
        console.log(`\n[2/7] Push & PR:`);
        console.log(`  - git push -u origin ${branch}`);
        console.log(`  - Reuse open PR for "${branch}" or gh pr create --base main --head ${branch}`);
        console.log(`  - PR Title: ${prMeta.title}`);
        console.log(`[3/7] CI Gate:`);
        console.log(`  - gh pr checks <pr> --watch --interval 15 (abort + dump --log-failed on any red check)`);
        console.log(`[4/7] Merge & Sync main:`);
        if (opts.merge) {
            console.log(`  - gh pr merge <pr> --merge ${opts.admin ? '--admin ' : ''}--delete-branch`);
            console.log(`  - git checkout main && git pull --ff-only origin main`);
        } else {
            console.log(`  - Skipped (--no-merge)`);
        }
        console.log(`[5/7] Tag & Release (${RELEASE_WORKFLOW_FILE}):`);
        if (opts.release) {
            console.log(`  - git tag ${signTag ? '-s' : '-a'} ${tagName} -m "Release ${tagName}" (idempotent)`);
            console.log(`  - git push origin ${tagName}`);
            console.log(`  - gh run watch <release.yml runId> --exit-status`);
        } else {
            console.log(`  - Skipped (${opts.merge ? '--no-release' : '--no-merge'})`);
        }
        console.log(`[6/7] Download & Verify Release ZIP:`);
        if (opts.release && opts.zipDir) {
            console.log(`  - Download ST-LagFix-Optimizer-${tagName}.zip + .sha256 -> ${opts.zipDir}`);
            console.log(`  - Verify SHA-256 + HAS_TYPES=False, HAS_JSCONFIG=False, HAS_SHIP_RELEASE=False, HAS_SHARED_CONSTANTS=True`);
        } else {
            console.log(`  - Skipped (${!opts.release ? 'release disabled' : 'no --zip-dir / ST_RELEASE_ZIP_DIR'})`);
        }
        console.log(`[7/7] Local SillyTavern Apply:`);
        if (opts.apply && opts.stDir) {
            await runLocalStApply(opts.stDir, opts.userHandle, version, true);
        } else {
            console.log(`  - Skipped (${!opts.apply ? '--no-apply' : 'no --st-dir / ST_LIVE_DIR'})`);
        }
        console.log('\nDRY_RUN_OK');
        return { ok: true, dryRun: true, version, branch, prUrl: '', releaseUrl: '' };
    }

    // Step 2: Push & Create or Reuse PR
    console.log(`\n[2/7] Pushing branch "${branch}" and resolving PR...`);
    runCmd('git', ['push', '-u', 'origin', branch], { cwd: repoRoot, inheritStdio: true });

    const existingPrRaw = runCmd(
        'gh',
        ['pr', 'list', '--head', branch, '--state', 'open', '--json', 'number,url,title'],
        { cwd: repoRoot },
    ).stdout.trim();
    const existingPrs = existingPrRaw ? JSON.parse(existingPrRaw) : [];

    let prNumber = 0;
    let prUrl = '';
    if (Array.isArray(existingPrs) && existingPrs.length > 0) {
        prNumber = Number(existingPrs[0].number);
        prUrl = String(existingPrs[0].url || '');
        console.log(`  Reusing open PR #${prNumber}: ${prUrl}`);
    } else {
        const tmpBodyPath = path.join(os.tmpdir(), `st-lagfix-pr-${version}-${Date.now()}.md`);
        fs.writeFileSync(tmpBodyPath, prMeta.body, 'utf8');
        try {
            const createOut = runCmd(
                'gh',
                ['pr', 'create', '--base', 'main', '--head', branch, '--title', prMeta.title, '--body-file', tmpBodyPath],
                { cwd: repoRoot },
            ).stdout.trim();
            prUrl = createOut.split('\n').pop()?.trim() || '';
        } finally {
            try { fs.unlinkSync(tmpBodyPath); } catch {}
        }
        const viewPr = JSON.parse(runCmd('gh', ['pr', 'view', branch, '--json', 'number,url'], { cwd: repoRoot }).stdout);
        prNumber = Number(viewPr.number);
        prUrl = String(viewPr.url || prUrl);
        console.log(`  Created PR #${prNumber}: ${prUrl}`);
    }

    // Step 3: Wait for CI 100% Green
    console.log(`\n[3/7] Waiting for CI checks on PR #${prNumber}...`);
    let checksReady = false;
    for (let attempt = 0; attempt < 6; attempt += 1) {
        const probe = runCmd('gh', ['pr', 'checks', String(prNumber), '--json', 'name,state,bucket,link'], {
            cwd: repoRoot,
            allowFailure: true,
        });
        if (probe.status === 0 && probe.stdout.trim().startsWith('[') && JSON.parse(probe.stdout).length > 0) {
            checksReady = true;
            break;
        }
        sleepSync(5000);
    }
    if (!checksReady) {
        throw new Error(`CI checks did not appear on PR #${prNumber} within 30s`);
    }

    const watchRes = runCmd('gh', ['pr', 'checks', String(prNumber), '--watch', '--interval', '15'], {
        cwd: repoRoot,
        inheritStdio: true,
        allowFailure: true,
    });
    const finalChecksRaw = runCmd('gh', ['pr', 'checks', String(prNumber), '--json', 'name,state,bucket,link'], {
        cwd: repoRoot,
        allowFailure: true,
    }).stdout.trim();
    const finalChecks = finalChecksRaw.startsWith('[') ? JSON.parse(finalChecksRaw) : [];
    const failedChecks = finalChecks.filter((c) => c.bucket === 'fail' || c.bucket === 'cancel');

    if (watchRes.status !== 0 || failedChecks.length > 0) {
        printFailedCiDiagnostics(repoRoot, finalChecks);
        const failedNames = failedChecks.map((c) => c.name).join(', ') || 'unknown';
        throw new Error(`CI failed on PR #${prNumber} (${failedNames}). Aborting before merge.`);
    }
    console.log(`  CI 100% GREEN (${finalChecks.length} checks passed).`);

    // Step 4: Merge & Sync main
    if (!opts.merge) {
        console.log('\n[4/7] Merge skipped (--no-merge). Done.');
        return { ok: true, dryRun: false, version, branch, prUrl, releaseUrl: '' };
    }

    console.log(`\n[4/7] Merging PR #${prNumber} and syncing main...`);
    const mergeArgs = ['pr', 'merge', String(prNumber), '--merge'];
    if (opts.admin) mergeArgs.push('--admin');
    mergeArgs.push('--delete-branch');
    runCmd('gh', mergeArgs, { cwd: repoRoot, inheritStdio: true });
    runCmd('git', ['checkout', 'main'], { cwd: repoRoot, inheritStdio: true });
    runCmd('git', ['pull', '--ff-only', 'origin', 'main'], { cwd: repoRoot, inheritStdio: true });
    const branchStillExists = runCmd('git', ['show-ref', '--verify', '--quiet', `refs/heads/${branch}`], {
        cwd: repoRoot,
        allowFailure: true,
    }).status === 0;
    if (branchStillExists) {
        runCmd('git', ['branch', '-d', branch], { cwd: repoRoot, allowFailure: true });
    }

    // Step 5: Tag & Watch release.yml
    let releaseUrl = '';
    if (opts.release) {
        console.log(`\n[5/7] Creating/pushing tag ${tagName} and watching ${RELEASE_WORKFLOW_FILE}...`);
        const headSha = runCmd('git', ['rev-parse', 'HEAD'], { cwd: repoRoot }).stdout.trim();
        const localTagProbe = runCmd('git', ['rev-list', '-n', '1', `refs/tags/${tagName}`], {
            cwd: repoRoot,
            allowFailure: true,
        });
        if (localTagProbe.status === 0) {
            const tagCommit = localTagProbe.stdout.trim();
            if (tagCommit !== headSha) {
                throw new Error(`Tag ${tagName} already exists at ${tagCommit}, expected HEAD ${headSha}`);
            }
            console.log(`  Local tag ${tagName} already points to HEAD (${headSha.slice(0, 7)}).`);
        } else {
            const tagArgs = ['tag', signTag ? '-s' : '-a', tagName, '-m', `Release ${tagName}`];
            runCmd('git', tagArgs, { cwd: repoRoot, inheritStdio: true });
        }

        const remoteTagOut = runCmd('git', ['ls-remote', '--tags', 'origin', `refs/tags/${tagName}`], {
            cwd: repoRoot,
        }).stdout.trim();
        if (!remoteTagOut) {
            runCmd('git', ['push', 'origin', tagName], { cwd: repoRoot, inheritStdio: true });
        } else {
            console.log(`  Remote tag ${tagName} already exists on origin.`);
        }

        let releaseRunId = '';
        for (let attempt = 0; attempt < 12; attempt += 1) {
            const runsRaw = runCmd(
                'gh',
                ['run', 'list', '--workflow', RELEASE_WORKFLOW_FILE, '--limit', '10', '--json', 'databaseId,headBranch,headSha,displayTitle,status,conclusion'],
                { cwd: repoRoot },
            ).stdout.trim();
            const runs = runsRaw ? JSON.parse(runsRaw) : [];
            const match = runs.find(
                (r) => (r.headSha === headSha && (r.headBranch === tagName || String(r.displayTitle || '').includes(tagName)))
                    || r.headBranch === tagName,
            );
            if (match?.databaseId) {
                releaseRunId = String(match.databaseId);
                break;
            }
            sleepSync(5000);
        }
        if (!releaseRunId) {
            throw new Error(`Could not find ${RELEASE_WORKFLOW_FILE} workflow run for tag ${tagName}`);
        }

        const relWatch = runCmd('gh', ['run', 'watch', releaseRunId, '--exit-status'], {
            cwd: repoRoot,
            inheritStdio: true,
            allowFailure: true,
        });
        if (relWatch.status !== 0) {
            console.error(`\n--- Failed Release Workflow Log (${releaseRunId}) ---`);
            const failLog = runCmd('gh', ['run', 'view', releaseRunId, '--log-failed'], { cwd: repoRoot, allowFailure: true });
            if (failLog.stdout.trim()) console.error(failLog.stdout.trim());
            throw new Error(`Release workflow ${RELEASE_WORKFLOW_FILE} failed (run ${releaseRunId})`);
        }

        const relMeta = JSON.parse(runCmd('gh', ['release', 'view', tagName, '--json', 'url,tagName'], { cwd: repoRoot }).stdout);
        releaseUrl = String(relMeta?.url || '');
        console.log(`  Release published: ${releaseUrl}`);
    } else {
        console.log('\n[5/7] Release tag skipped (--no-release).');
    }

    // Step 6: Download official zip & verify SHA-256 + contents
    /** @type {{ zipPath: string, audit: ZipAuditResult } | null} */
    let zipSummary = null;
    if (opts.release && opts.zipDir) {
        console.log(`\n[6/7] Downloading & verifying official release zip in ${opts.zipDir}...`);
        const zipDirAbs = path.resolve(opts.zipDir);
        fs.mkdirSync(zipDirAbs, { recursive: true });
        const zipName = `ST-LagFix-Optimizer-${tagName}.zip`;
        const shaName = `${zipName}.sha256`;
        runCmd(
            'gh',
            ['release', 'download', tagName, '--pattern', zipName, '--pattern', shaName, '--dir', zipDirAbs, '--clobber'],
            { cwd: repoRoot, inheritStdio: true },
        );
        const zipPath = path.join(zipDirAbs, zipName);
        const shaPath = path.join(zipDirAbs, shaName);
        const expectedSha = parseSha256Text(fs.readFileSync(shaPath, 'utf8'));
        const audit = inspectReleaseZip(zipPath);
        if (!expectedSha || audit.sha256 !== expectedSha) {
            throw new Error(`Release zip SHA-256 mismatch: expected ${expectedSha}, got ${audit.sha256}`);
        }
        if (audit.hasTypes || audit.hasJsconfig || audit.hasShipRelease || !audit.hasSharedConstants) {
            throw new Error(
                `Release zip integrity check failed: HAS_TYPES=${pyBool(audit.hasTypes)}, HAS_JSCONFIG=${pyBool(audit.hasJsconfig)}, HAS_SHIP_RELEASE=${pyBool(audit.hasShipRelease)}, HAS_SHARED_CONSTANTS=${pyBool(audit.hasSharedConstants)}`,
            );
        }
        zipSummary = { zipPath, audit };
    } else {
        console.log('\n[6/7] Official zip download skipped.');
    }

    // Step 7: Apply to local SillyTavern
    /** @type {{ applied: number, postScore: number, settingsShaUnchanged: boolean, manifestVersion: string, stRunning: boolean } | null} */
    let stSummary = null;
    if (opts.apply && opts.stDir) {
        console.log('\n[7/7] Applying optimizations to local SillyTavern...');
        stSummary = await runLocalStApply(opts.stDir, opts.userHandle, version, false);
    } else {
        console.log('\n[7/7] Local SillyTavern apply skipped.');
    }

    // Final compact summary table
    console.log('\n================ SHIP RELEASE SUMMARY ================');
    console.log(`Version             : v${version}`);
    console.log(`Pull Request        : ${prUrl}`);
    if (releaseUrl) console.log(`GitHub Release      : ${releaseUrl}`);
    if (zipSummary) {
        const sizeMB = (zipSummary.audit.sizeBytes / (1024 * 1024)).toFixed(2);
        console.log(`Release ZIP         : ${zipSummary.zipPath}`);
        console.log(`ZIP Size / Files    : ${zipSummary.audit.sizeBytes} bytes (${sizeMB} MB) | ${zipSummary.audit.fileCount} files`);
        console.log(`ZIP SHA-256         : ${zipSummary.audit.sha256}`);
        console.log(
            `ZIP Invariants      : HAS_TYPES=${pyBool(zipSummary.audit.hasTypes)} HAS_JSCONFIG=${pyBool(zipSummary.audit.hasJsconfig)} HAS_SHIP_RELEASE=${pyBool(zipSummary.audit.hasShipRelease)} HAS_SHARED_CONSTANTS=${pyBool(zipSummary.audit.hasSharedConstants)}`,
        );
    }
    if (stSummary) {
        console.log(
            `Local ST Verify     : POST_SCORE=${stSummary.postScore} | applied=${stSummary.applied} | settings.json intact=${pyBool(stSummary.settingsShaUnchanged)} | ST-SpeedBoost=${stSummary.manifestVersion}`,
        );
        if (stSummary.stRunning) {
            console.log('Notice              : SillyTavern is currently running — restart it once to reload updated server plugins.');
        }
    }
    console.log('======================================================');

    return { ok: true, dryRun: false, version, branch, prUrl, releaseUrl };
}

/**
 * CLI entrypoint.
 * @param {string[]} [argv]
 */
async function main(argv = process.argv.slice(2)) {
    const opts = parseCliArgs(argv, process.env);
    if (opts.help) {
        console.log(formatHelpText());
        return;
    }
    await shipRelease(opts);
}

const isDirectRun = Boolean(process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url);
if (isDirectRun) {
    main().catch((err) => {
        console.error(`\n[SHIP-RELEASE FAILED] ${err?.message || err}`);
        process.exitCode = 1;
    });
}

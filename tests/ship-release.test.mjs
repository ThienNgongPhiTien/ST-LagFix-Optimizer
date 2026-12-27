// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
    parseCliArgs,
    formatHelpText,
    extractChangelogSection,
    buildPrMetadata,
    parseSha256Text,
    inspectReleaseZip,
    selectSafeAutoApplyIds,
    validatePackageManifest,
    extractFailedCheckIds,
    shipRelease,
} from '../scripts/ship-release.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

function resolvePythonBin() {
    for (const bin of ['python', 'python3', 'py']) {
        const probe = spawnSync(bin, ['--version'], { encoding: 'utf8', windowsHide: true });
        if (!probe.error && probe.status === 0) return bin;
    }
    return '';
}

test('SHIP-1: parseCliArgs parses all flags, env fallbacks, --no-merge cascade, and rejects bad args', () => {
    const defaults = parseCliArgs([], {});
    assert.deepEqual(defaults, {
        dryRun: false,
        merge: true,
        admin: true,
        release: true,
        apply: true,
        zipDir: '',
        stDir: '',
        userHandle: 'default-user',
        prTitle: '',
        help: false,
    });

    const fromEnv = parseCliArgs([], {
        ST_RELEASE_ZIP_DIR: '/tmp/releases',
        ST_LIVE_DIR: '/tmp/st',
    });
    assert.equal(fromEnv.zipDir, '/tmp/releases');
    assert.equal(fromEnv.stDir, '/tmp/st');

    const overridden = parseCliArgs(
        [
            '--dry-run',
            '--no-merge',
            '--no-admin',
            '--no-apply',
            '--zip-dir',
            '/var/zips',
            '--st-dir=/var/st',
            '--user',
            'alice',
            '--pr-title=custom title',
        ],
        { ST_RELEASE_ZIP_DIR: '/ignored', ST_LIVE_DIR: '/ignored' },
    );
    assert.equal(overridden.dryRun, true);
    assert.equal(overridden.merge, false);
    assert.equal(overridden.release, false, '--no-merge must also disable release tagging');
    assert.equal(overridden.admin, false);
    assert.equal(overridden.apply, false);
    assert.equal(overridden.zipDir, '/var/zips');
    assert.equal(overridden.stDir, '/var/st');
    assert.equal(overridden.userHandle, 'alice');
    assert.equal(overridden.prTitle, 'custom title');

    const noRelease = parseCliArgs(['--merge', '--no-release'], {});
    assert.equal(noRelease.merge, true);
    assert.equal(noRelease.release, false);

    assert.throws(() => parseCliArgs(['--unknown-flag'], {}), /Unknown CLI argument/);
    assert.throws(() => parseCliArgs(['--zip-dir'], {}), /Missing value for --zip-dir/);
    assert.match(formatHelpText(), /--dry-run/);
    assert.match(formatHelpText(), /ST_RELEASE_ZIP_DIR/);
    assert.match(formatHelpText(), /ST_LIVE_DIR/);
});

test('SHIP-2: extractChangelogSection & buildPrMetadata parse real CHANGELOG.md and custom headings cleanly', () => {
    const sample = [
        '# Changelog',
        '',
        '## [16.1.0] - 2027-01-10 — Fast Shipper & Zero Overhead',
        '',
        '- Added one-command release shipper.',
        '- Verified SHA-256 and zip invariants.',
        '',
        '## [16.0.0] - 2027-01-01 — Previous Release',
        '- Older note.',
    ].join('\r\n');

    const sec = extractChangelogSection(sample, '16.1.0');
    assert.ok(sec, 'Must find 16.1.0 section');
    assert.equal(sec.version, '16.1.0');
    assert.equal(sec.summary, 'Fast Shipper & Zero Overhead');
    assert.match(sec.body, /Added one-command release shipper/);
    assert.doesNotMatch(sec.body, /Older note/);

    const meta = buildPrMetadata('16.1.0', sec);
    assert.equal(meta.title, 'release(v16.1.0): Fast Shipper & Zero Overhead');
    assert.match(meta.body, /## Release v16\.1\.0/);
    assert.match(meta.body, /Verified SHA-256/);

    const overridden = buildPrMetadata('16.1.0', sec, 'chore: custom override');
    assert.equal(overridden.title, 'chore: custom override');
    assert.equal(extractChangelogSection(sample, '99.9.9'), null);

    const pkg = validatePackageManifest(REPO_ROOT);
    const realChangelog = fs.readFileSync(path.join(REPO_ROOT, 'CHANGELOG.md'), 'utf8');
    const realSection = extractChangelogSection(realChangelog, pkg.version);
    assert.ok(realSection, `Real CHANGELOG.md must contain section for current package.json version ${pkg.version}`);
    assert.ok(realSection.body.length > 20, 'Extracted real changelog body must be non-empty');
});

test('SHIP-3: pack-release-zip.py excludes scripts/ship-release.mjs and inspectReleaseZip verifies all 4 invariants', () => {
    const packPy = fs.readFileSync(path.join(REPO_ROOT, 'scripts', 'pack-release-zip.py'), 'utf8');
    assert.match(packPy, /SKIP_REL_PATHS\s*=\s*\{[\s\S]*?'scripts\/ship-release\.mjs'/);

    const pythonBin = resolvePythonBin();
    assert.ok(pythonBin, 'Python runtime is required to verify pack-release-zip.py');

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'st-ship-zip-test-'));
    try {
        const outZip = path.join(tmpDir, 'test-release.zip');
        const packRes = spawnSync(
            pythonBin,
            ['-X', 'utf8', path.join(REPO_ROOT, 'scripts', 'pack-release-zip.py'), '--src', REPO_ROOT, '--out', outZip],
            { cwd: REPO_ROOT, encoding: 'utf8', windowsHide: true },
        );
        assert.equal(packRes.status, 0, `pack-release-zip.py failed: ${packRes.stderr || packRes.stdout}`);

        const shaText = fs.readFileSync(`${outZip}.sha256`, 'utf8');
        const expectedSha = parseSha256Text(shaText);
        assert.equal(expectedSha.length, 64);

        const audit = inspectReleaseZip(outZip);
        assert.equal(audit.sha256, expectedSha, 'Computed SHA-256 must match .sha256 file 100%');
        assert.ok(audit.fileCount > 50, `Expected >50 packaged files, got ${audit.fileCount}`);
        assert.equal(audit.hasTypes, false, 'HAS_TYPES must be False');
        assert.equal(audit.hasJsconfig, false, 'HAS_JSCONFIG must be False');
        assert.equal(audit.hasShipRelease, false, 'HAS_SHIP_RELEASE must be False');
        assert.equal(audit.hasSharedConstants, true, 'HAS_SHARED_CONSTANTS must be True');
    } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
});

test('SHIP-4: selectSafeAutoApplyIds excludes opt_render_depth, extractFailedCheckIds parses runs, and source has zero personal paths or shell:true', () => {
    const picked = selectSafeAutoApplyIds([
        { id: 'patch_v10_server_plugin', status: 'needs_patch', defaultSelected: true },
        { id: 'opt_render_depth', status: 'needs_patch', defaultSelected: true },
        { id: 'patch_chats_buffer', status: 'already_applied', defaultSelected: true },
        { id: 'opt_clear_char_cache', status: 'needs_patch', defaultSelected: false },
    ]);
    assert.deepEqual(picked, ['patch_v10_server_plugin']);

    const failed = extractFailedCheckIds([
        { name: 'unit-tests', bucket: 'pass', link: 'https://github.com/o/r/actions/runs/111/job/1' },
        { name: 'Analyze', bucket: 'fail', link: 'https://github.com/o/r/actions/runs/222/job/2' },
        { name: 'CodeQL', bucket: 'fail', link: 'https://github.com/o/r/runs/333' },
    ]);
    assert.deepEqual(failed.actionRunIds, ['222']);
    assert.deepEqual(failed.checkRunIds, ['333']);

    const scriptSrc = fs.readFileSync(path.join(REPO_ROOT, 'scripts', 'ship-release.mjs'), 'utf8');
    assert.match(scriptSrc, /^\/\/ @ts-check/m);
    assert.match(scriptSrc, /PolyForm Strict License 1\.0\.0/);
    assert.equal(/shell\s*:\s*true/.test(scriptSrc), false, 'Must NEVER pass shell: true to spawnSync');
    assert.equal(
        /[A-Za-z]:\\(?:Users|ST)\\|\b192\.168\.\d+\.\d+\b/i.test(scriptSrc),
        false,
        'Must NEVER hardcode personal local paths or LAN IPs in ship-release.mjs',
    );
});

test('SHIP-5: --dry-run runs cleanly on a feature branch with zero mutations', async () => {
    const branchRes = spawnSync('git', ['branch', '--show-current'], {
        cwd: REPO_ROOT,
        encoding: 'utf8',
        windowsHide: true,
    });
    const currentBranch = (branchRes.stdout || '').trim();
    if (!currentBranch || currentBranch === 'main' || currentBranch === 'master') {
        // On main/detached HEAD (e.g., CI checkout), dry-run must fail-fast on protected branch check.
        await assert.rejects(
            () => shipRelease(parseCliArgs(['--dry-run'], {}), { repoRoot: REPO_ROOT }),
            /must run from a feature branch/,
        );
        return;
    }

    const res = await shipRelease(parseCliArgs(['--dry-run'], {}), { repoRoot: REPO_ROOT });
    assert.equal(res.ok, true);
    assert.equal(res.dryRun, true);
    assert.equal(res.branch, currentBranch);
    assert.ok(res.version.length > 0);
});

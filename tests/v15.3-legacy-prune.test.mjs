// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
    BackupSession,
    LEGACY_SPEEDBOOST_FILES,
    deploySpeedBoostFiles,
    restoreBackup,
} from '../modules/patch-primitives.mjs';
import { LEGACY_SERVER_PLUGIN_FILES } from '../modules/patches/wave-network-plugin-patch.mjs';
import { applyOptimizations } from '../modules/patcher.mjs';

const REPO_ROOT = path.resolve(new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:\/)/, '$1'));

function createTempDir(prefix) {
    return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function listJsFilesRecursive(absTarget, out = []) {
    if (!fs.existsSync(absTarget)) return out;
    const st = fs.statSync(absTarget);
    if (st.isFile()) {
        if (/\.(?:m?js)$/.test(absTarget)) out.push(absTarget);
        return out;
    }
    for (const ent of fs.readdirSync(absTarget, { withFileTypes: true })) {
        listJsFilesRecursive(path.join(absTarget, ent.name), out);
    }
    return out;
}

test('V15.3-W1-1: deploySpeedBoostFiles backs up, removes, and cleanly restores legacy companion-host.js', async () => {
    assert.ok(Array.isArray(LEGACY_SPEEDBOOST_FILES));
    assert.ok(LEGACY_SPEEDBOOST_FILES.includes('companion-host.js'));

    const stRoot = createTempDir('st-v153-prune-sb-');
    try {
        const srcDir = path.join(REPO_ROOT, 'extensions', 'ST-SpeedBoost');
        const dstDir = path.join(stRoot, 'public', 'scripts', 'extensions', 'third-party', 'ST-SpeedBoost');
        fs.mkdirSync(dstDir, { recursive: true });

        const legacyPath = path.join(dstDir, 'companion-host.js');
        const legacyContent = '// legacy v15.2 companion host sidecar\nexport const legacy = true;\n';
        fs.writeFileSync(legacyPath, legacyContent, 'utf8');

        const backup = new BackupSession(stRoot, 'default-user', ['opt_mobile_boost_ext']);
        const res = await deploySpeedBoostFiles(srcDir, dstDir, { backup, requireAll: true });
        assert.equal(res.ok, true);
        assert.equal(fs.existsSync(legacyPath), false, 'Legacy companion-host.js must be removed after deploy');
        assert.deepEqual(res.pruned, ['companion-host.js']);

        const backupId = backup.saveManifest();
        assert.ok(backupId, 'BackupSession must record pruned legacy file in manifest');

        // Re-running when legacy file is already absent must succeed with 0 pruned and never throw
        const backup2 = new BackupSession(stRoot, 'default-user', ['opt_mobile_boost_ext']);
        const res2 = await deploySpeedBoostFiles(srcDir, dstDir, { backup: backup2, requireAll: true });
        assert.equal(res2.ok, true);
        assert.equal(res2.copied, 0);
        assert.deepEqual(res2.pruned, []);
        assert.equal(backup2.saveManifest(), null);

        // Rollback via restoreBackup restores pruned companion-host.js with exact original bytes
        const restored = restoreBackup(stRoot, backupId);
        assert.equal(restored.ok, true, `restoreBackup failed: ${(restored.errors || []).join('; ')}`);
        assert.equal(fs.existsSync(legacyPath), true, 'restoreBackup must restore pruned companion-host.js');
        assert.equal(fs.readFileSync(legacyPath, 'utf8'), legacyContent);

        // Fallback path when backup is null still prunes safely without throwing
        const resNoBackup = await deploySpeedBoostFiles(srcDir, dstDir, { backup: null });
        assert.equal(resNoBackup.ok, true);
        assert.equal(fs.existsSync(legacyPath), false);
    } finally {
        fs.rmSync(stRoot, { recursive: true, force: true });
    }
});

test('V15.3-W1-2: deploySpeedBoostFiles does NOT prune legacy files if JS syntax check fails', async () => {
    const stRoot = createTempDir('st-v153-prune-sb-fail-');
    const badSrcDir = createTempDir('st-v153-bad-src-');
    try {
        const dstDir = path.join(stRoot, 'public', 'scripts', 'extensions', 'third-party', 'ST-SpeedBoost');
        fs.mkdirSync(dstDir, { recursive: true });
        fs.writeFileSync(path.join(badSrcDir, 'index.js'), 'export const broken = (((;\n', 'utf8');

        const legacyPath = path.join(dstDir, 'companion-host.js');
        const legacyContent = '// keep on rollback\n';
        fs.writeFileSync(legacyPath, legacyContent, 'utf8');

        const backup = new BackupSession(stRoot, 'default-user', ['opt_mobile_boost_ext']);
        const res = await deploySpeedBoostFiles(badSrcDir, dstDir, { backup });
        assert.equal(res.ok, false);
        assert.equal(fs.existsSync(legacyPath), true, 'Failed deploy must leave legacy companion-host.js untouched');
        assert.equal(fs.readFileSync(legacyPath, 'utf8'), legacyContent);
    } finally {
        fs.rmSync(stRoot, { recursive: true, force: true });
        fs.rmSync(badSrcDir, { recursive: true, force: true });
    }
});

test('V15.3-W1-3: patch_v10_server_plugin backs up, removes, and cleanly restores legacy companion plugin sidecars', async () => {
    assert.ok(Array.isArray(LEGACY_SERVER_PLUGIN_FILES));
    assert.deepEqual([...LEGACY_SERVER_PLUGIN_FILES].toSorted(), ['st-companion-relay.mjs', 'st-lite-companion-ui.mjs']);

    const stRoot = createTempDir('st-v153-prune-plugin-');
    try {
        fs.mkdirSync(path.join(stRoot, 'src'), { recursive: true });
        fs.mkdirSync(path.join(stRoot, 'data', 'default-user'), { recursive: true });
        fs.mkdirSync(path.join(stRoot, 'plugins', 'st-lagfix-server'), { recursive: true });

        fs.writeFileSync(path.join(stRoot, 'server.js'), "import './src/server-main.js';\n", 'utf8');
        fs.writeFileSync(path.join(stRoot, 'src', 'server-main.js'), 'const app = {};\n', 'utf8');
        fs.writeFileSync(path.join(stRoot, 'config.yaml'), 'port: 8000\nenableServerPlugins: true\n', 'utf8');
        fs.writeFileSync(path.join(stRoot, 'data', 'default-user', 'settings.json'), '{}', 'utf8');

        const pluginDir = path.join(stRoot, 'plugins', 'st-lagfix-server');
        const relayPath = path.join(pluginDir, 'st-companion-relay.mjs');
        const uiPath = path.join(pluginDir, 'st-lite-companion-ui.mjs');
        const relayContent = '// legacy v15.2 relay\nexport function createCompanionRelay() {}\n';
        const uiContent = '// legacy v15.2 lite ui\nexport function renderLiteCompanionPage() {}\n';
        fs.writeFileSync(relayPath, relayContent, 'utf8');
        fs.writeFileSync(uiPath, uiContent, 'utf8');

        const appRes = await applyOptimizations(stRoot, 'default-user', ['patch_v10_server_plugin'], {
            isAndroid: false,
            platform: 'win32',
        });
        assert.equal(appRes.ok, true);
        const patchEntry = appRes.results.find((r) => r.id === 'patch_v10_server_plugin');
        assert.equal(patchEntry?.status, 'applied');
        assert.equal(fs.existsSync(path.join(pluginDir, 'index.mjs')), true);
        assert.equal(fs.existsSync(relayPath), false, 'Legacy st-companion-relay.mjs must be pruned');
        assert.equal(fs.existsSync(uiPath), false, 'Legacy st-lite-companion-ui.mjs must be pruned');
        assert.ok(appRes.backupId, 'applyOptimizations must save backup manifest for pruned sidecars');

        // Re-running when legacy files are already removed skips cleanly without throwing
        const appRes2 = await applyOptimizations(stRoot, 'default-user', ['patch_v10_server_plugin'], {
            isAndroid: false,
            platform: 'win32',
        });
        assert.equal(appRes2.ok, true);
        assert.equal(appRes2.results.find((r) => r.id === 'patch_v10_server_plugin')?.status, 'skipped');

        // Rollback via restoreBackup restores both legacy sidecar files with exact bytes
        const restored = restoreBackup(stRoot, appRes.backupId);
        assert.equal(restored.ok, true, `restoreBackup failed: ${(restored.errors || []).join('; ')}`);
        assert.equal(fs.existsSync(relayPath), true, 'restoreBackup must restore st-companion-relay.mjs');
        assert.equal(fs.existsSync(uiPath), true, 'restoreBackup must restore st-lite-companion-ui.mjs');
        assert.equal(fs.readFileSync(relayPath, 'utf8'), relayContent);
        assert.equal(fs.readFileSync(uiPath, 'utf8'), uiContent);
    } finally {
        fs.rmSync(stRoot, { recursive: true, force: true });
    }
});

test('V15.3-W1-4: Zero dangling references to deleted Lite Companion files or routes across modules/, templates/, extensions/ST-SpeedBoost/', () => {
    const roots = [
        path.join(REPO_ROOT, 'modules'),
        path.join(REPO_ROOT, 'templates'),
        path.join(REPO_ROOT, 'extensions', 'ST-SpeedBoost'),
    ];
    const files = roots.flatMap((dir) => listJsFilesRecursive(dir));
    assert.ok(files.length > 0);

    const allowedLegacyFilenameOwners = new Set([
        'modules/patch-primitives.mjs',
        'modules/patches/wave-network-plugin-patch.mjs',
    ]);

    const forbiddenGlobalPatterns = [
        /\/api\/plugins\/st-lagfix-server\/lite(?:-|[/'"`]|$)/,
        /\bLITE_COMPANION_ENDPOINT\b/,
        /\bbuildLiteCompanionQrUrl\b/,
        /\bcompanionLiteSupported\b/,
        /\bensureCompanionHost\b/,
        /\bcreateCompanionHost\b/,
        /\bcreateCompanionRelay\b/,
        /\brenderLiteCompanionPage\b/,
        /\bLITE_HOST_REGISTER\b/,
        /\bLITE_PAIR\b/,
    ];
    const legacyFilenamePatterns = [
        /companion-host\.js/,
        /st-companion-relay\.mjs/,
        /st-lite-companion-ui\.mjs/,
    ];

    /** @type {string[]} */
    const violations = [];
    for (const abs of files) {
        const rel = path.relative(REPO_ROOT, abs).replace(/\\/g, '/');
        const src = fs.readFileSync(abs, 'utf8');
        for (const re of forbiddenGlobalPatterns) {
            if (re.test(src)) violations.push(`${rel} matches ${re}`);
        }
        if (!allowedLegacyFilenameOwners.has(rel)) {
            for (const re of legacyFilenamePatterns) {
                if (re.test(src)) violations.push(`${rel} has dangling filename ref ${re}`);
            }
        }
    }

    assert.deepEqual(violations, [], `Dangling Lite Companion references found:\n${violations.join('\n')}`);
});

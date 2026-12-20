import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export default {
    id: '18-st-upgrade-and-rollback-roundtrip',
    title: 'Nâng cấp trên bản sao ST thật rồi Hoàn tác (restoreBackup) trả về y nguyên từng byte',
    group: 'optimizer',
    requiresRealSt: true,
    timeoutMs: 35000,
    async run(ctx) {
        const { assert, repoRoot, cloneRealStCode } = ctx;
        const { applyOptimizations, restoreBackup } = await import(
            pathToFileURL(path.join(repoRoot, 'modules/patcher.mjs')).href
        );

        const clone = cloneRealStCode();
        try {
            const cfgPath = path.join(clone.root, 'config.yaml');
            const pluginPath = path.join(clone.root, 'plugins/st-lagfix-server/index.mjs');
            const sbCssPath = path.join(clone.root, 'public/scripts/extensions/third-party/ST-SpeedBoost/style.css');

            // Simulate older / unpatched config + outdated ST-SpeedBoost CSS before applying & rolling back
            const origCfg = fs.readFileSync(cfgPath, 'utf8').replace(/^enableServerPlugins:\s*true/m, 'enableServerPlugins: false');
            fs.writeFileSync(cfgPath, origCfg, 'utf8');
            if (fs.existsSync(pluginPath)) fs.unlinkSync(pluginPath);
            if (fs.existsSync(sbCssPath)) fs.writeFileSync(sbCssPath, '/* simulated legacy v9 CSS */\n', 'utf8');
            const expectedCssBefore = fs.existsSync(sbCssPath) ? fs.readFileSync(sbCssPath, 'utf8') : null;

            const appRes = await applyOptimizations(clone.root, 'default-user', ['patch_v10_server_plugin', 'opt_mobile_boost_ext'], {
                isAndroid: false,
                platform: process.platform,
            });
            assert.equal(appRes.ok, true, 'Apply in rollback test failed');
            assert.ok(appRes.backupId, 'Missing backupId from applyOptimizations');
            assert.equal(fs.existsSync(pluginPath), true, 'Plugin should exist after apply');

            const rbRes = restoreBackup(clone.root, appRes.backupId);
            assert.equal(rbRes.ok, true, `restoreBackup failed: ${rbRes.error || ''}`);

            assert.equal(fs.readFileSync(cfgPath, 'utf8'), origCfg, 'config.yaml did not restore identically after rollback');
            assert.equal(fs.existsSync(pluginPath), false, 'Newly created plugin file was not removed on rollback');
            if (expectedCssBefore !== null) {
                assert.equal(fs.readFileSync(sbCssPath, 'utf8'), expectedCssBefore, 'ST-SpeedBoost/style.css did not restore identically');
            }
        } finally {
            clone.cleanup();
        }
        return 'Cài v11.4.7 trên bản sao → Hoàn tác (restoreBackup) trả lại chính xác 100% file cũ';
    },
};

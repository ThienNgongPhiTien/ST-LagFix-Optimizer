import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export default {
    id: '08-st-save-safety-live-audit',
    title: 'Kiểm định an toàn Save/Backup 8/8 & sạch dữ liệu Telemetry trên SillyTavern thật',
    group: 'live-st',
    requiresRealSt: true,
    async run(ctx) {
        const { assert, repoRoot, stPath } = ctx;
        const { runSaveSafetyAudit } = await import(
            pathToFileURL(path.join(repoRoot, 'modules/save-safety-auditor.mjs')).href
        );
        const { resolveStWorkspace } = await import(
            pathToFileURL(path.join(repoRoot, 'modules/st-workspace.mjs')).href
        );

        const audit = await runSaveSafetyAudit(stPath, 'default-user');
        const failed = (audit.checks || []).filter((c) => c.status !== 'pass').map((c) => `${c.id}:${c.status}`);
        assert.equal(audit.status, 'pass', `Save-safety audit not pass (${audit.status}): ${failed.join(', ')}`);
        assert.equal(audit.passedCount, 8, `Expected 8/8 checks pass, got ${audit.passedCount}/${audit.totalCount}`);

        const ws = resolveStWorkspace(stPath, 'default-user', { requireServerJs: true, autoPickUser: true });
        const telFile = path.join(ws.cacheDir, 'st-v10-telemetry.json');
        if (fs.existsSync(telFile)) {
            const raw = JSON.parse(fs.readFileSync(telFile, 'utf8'));
            for (const row of raw.history || []) {
                assert.notEqual(row.avgFps, 0, `Found bogus avgFps=0 in ${telFile} (BUG-1 leftover)`);
            }
        }
        return `8/8 chốt chặn Save/Backup đạt chuẩn trên ${stPath}`;
    },
};

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export default {
    id: '24-permanent-backup-vault-and-no-auto-delete',
    title: 'Kho Backup Vĩnh Viễn (<= 500 MB): không bao giờ tự xóa & khôi phục chuẩn 100%',
    group: 'optimizer',
    requiresRealSt: false,
    async run(ctx) {
        const { assert, repoRoot } = ctx;
        const {
            PERMANENT_BACKUP_DIR_NAME,
            createPermanentBackup,
            listPermanentBackups,
            restorePermanentBackup,
            deletePermanentBackup,
        } = await import(pathToFileURL(path.join(repoRoot, 'modules/permanent-backup.mjs')).href);
        const { applyOptimizations } = await import(pathToFileURL(path.join(repoRoot, 'modules/patcher.mjs')).href);

        const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'st-bh-perm-'));
        try {
            fs.writeFileSync(path.join(tmp, 'server.js'), '// st\n');
            fs.writeFileSync(path.join(tmp, 'config.yaml'), 'port: 8000\ndataRoot: ./data\nbackups:\n  common:\n    numberOfBackups: 1\n  chat:\n    maxTotalBackups: 1\n');
            const userDir = path.join(tmp, 'data', 'default-user');
            fs.mkdirSync(path.join(userDir, 'chats', 'Hero'), { recursive: true });
            fs.mkdirSync(path.join(userDir, 'worlds'), { recursive: true });
            fs.mkdirSync(path.join(userDir, 'OpenAI Settings'), { recursive: true });
            fs.writeFileSync(path.join(userDir, 'settings.json'), JSON.stringify({ power_user: { theme: 'dark' } }));
            fs.writeFileSync(path.join(userDir, 'secrets.json'), '{}');
            fs.writeFileSync(path.join(userDir, 'chats', 'Hero', 'save1.jsonl'), '{"chat_metadata":{}}\n{"name":"Hero","mes":"Save quý giá"}\n');

            // Create first permanent backup (< 500 MB cap)
            const b1 = createPermanentBackup(tmp, { source: 'bug-hunter' });
            assert.equal(b1.ok, true, b1.error || 'Failed to create permanent backup');
            assert.ok(b1.totalBytes <= 500 * 1024 * 1024);

            // Second identical call reuses cleanly without wasting disk
            const bDup = createPermanentBackup(tmp, { source: 'bug-hunter' });
            assert.equal(bDup.reused, true);

            // Modify settings -> force/new backup created -> old snapshot b1 MUST still exist (never pruned)
            fs.writeFileSync(path.join(userDir, 'settings.json'), JSON.stringify({ power_user: { theme: 'broken' } }));
            const b2 = createPermanentBackup(tmp, { source: 'optimizer' });
            assert.equal(b2.ok, true);
            assert.equal(b2.reused, false);
            assert.equal(listPermanentBackups(tmp).length, 2, 'Permanent backups must NEVER auto-delete older snapshots');

            // Even after running backup-capping / prune checks in Optimizer, _st_permanent_backups stays 100% untouched
            await applyOptimizations(tmp, 'default-user', ['config_cache_backups', 'opt_prune_backups'], {
                isAndroid: false,
                platform: process.platform,
                skipPermanentBackup: true,
            });
            assert.equal(fs.existsSync(path.join(tmp, PERMANENT_BACKUP_DIR_NAME, b1.id, 'manifest.json')), true);

            // Automatic / unconfirmed delete MUST fail
            const denied = deletePermanentBackup(tmp, b1.id, { userConfirmed: false });
            assert.equal(denied.ok, false, 'Unconfirmed delete of permanent backup MUST be rejected');

            // Restore from b1 restores original settings byte-for-byte
            const rest = restorePermanentBackup(tmp, b1.id);
            assert.equal(rest.ok, true, (rest.errors || []).join(' | '));
            assert.equal(JSON.parse(fs.readFileSync(path.join(userDir, 'settings.json'), 'utf8')).power_user.theme, 'dark');

            // Explicit userConfirmed=true deletes cleanly
            const del = deletePermanentBackup(tmp, b2.id, { userConfirmed: true });
            assert.equal(del.ok, true);
            assert.equal(listPermanentBackups(tmp).length, 1);
        } finally {
            try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
        }

        return 'Kho Backup Vĩnh Viễn giữ đủ mốc cũ không tự xóa, chặn xóa không xác nhận & khôi phục chuẩn 100%';
    },
};

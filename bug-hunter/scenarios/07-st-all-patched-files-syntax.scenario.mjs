import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export default {
    id: '07-st-all-patched-files-syntax',
    title: 'Kiểm tra cú pháp (node --check) toàn bộ file lõi & sidecar trong SillyTavern thật',
    group: 'live-st',
    requiresRealSt: true,
    async run(ctx) {
        const { assert, repoRoot, stPath } = ctx;
        const { collectTargetFiles } = await import(
            pathToFileURL(path.join(repoRoot, 'modules/patch-registry.mjs')).href
        );

        const toCheck = new Set();
        for (const rel of collectTargetFiles([], 'default-user')) {
            if (/\.(?:js|mjs)$/i.test(rel)) toCheck.add(rel);
        }

        const extraDirs = [
            ['src', /^st-(?:sqlite-store|v8-|v9-|v10-).*\.(?:js|mjs)$/i],
            ['public/scripts', /^st-(?:v8|v9|v10)-.*\.(?:js|mjs)$/i],
            ['plugins/st-lagfix-server', /\.(?:js|mjs)$/i],
            ['public/scripts/extensions/third-party/ST-SpeedBoost', /\.(?:js|mjs)$/i],
        ];
        for (const [dirRel, pat] of extraDirs) {
            const absDir = path.join(stPath, dirRel);
            if (!fs.existsSync(absDir)) continue;
            for (const ent of fs.readdirSync(absDir, { withFileTypes: true })) {
                if (ent.isFile() && pat.test(ent.name)) {
                    toCheck.add(`${dirRel}/${ent.name}`);
                }
            }
        }

        let checked = 0;
        const errors = [];
        for (const rel of toCheck) {
            const abs = path.join(stPath, rel);
            if (!fs.existsSync(abs)) continue;
            checked++;
            try {
                execFileSync(process.execPath, ['--check', abs], { stdio: 'pipe', timeout: 8000 });
            } catch (err) {
                errors.push(`${rel}: ${(err.stderr || err.message || '').toString().trim().slice(0, 140)}`);
            }
        }
        assert.equal(errors.length, 0, `Lỗi cú pháp JS trên SillyTavern:\n${errors.join('\n')}`);
        assert.ok(checked >= 20, `Too few ST JS files checked (${checked})`);
        return `${checked} file JS/MJS trong SillyTavern hợp lệ 100% qua node --check`;
    },
};

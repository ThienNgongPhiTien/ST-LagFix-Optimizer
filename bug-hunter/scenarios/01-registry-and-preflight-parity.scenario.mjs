import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export default {
    id: '01-registry-preflight-parity',
    title: 'Registry khớp 100% file vá & sidecar; Preflight không báo Xanh giả',
    group: 'optimizer',
    requiresRealSt: false,
    async run(ctx) {
        const { assert, repoRoot, cloneRealStCode, stPath } = ctx;
        const { PATCH_REGISTRY, collectTargetFiles } = await import(
            pathToFileURL(path.join(repoRoot, 'modules/patch-registry.mjs')).href
        );
        const { runDryRunPreflight } = await import(
            pathToFileURL(path.join(repoRoot, 'modules/preflight-engine.mjs')).href
        );

        const allIds = PATCH_REGISTRY.map((p) => p.id);
        const collected = new Set(collectTargetFiles(allIds, 'default-user'));

        for (const desc of PATCH_REGISTRY) {
            for (const sRel of desc.sidecars || []) {
                const abs = path.join(repoRoot, sRel);
                assert.equal(fs.existsSync(abs), true, `Missing registered sidecar: ${sRel} (in ${desc.id})`);
            }
            for (const tRel of desc.targets || []) {
                if (!tRel || tRel.includes('*')) continue;
                const concrete = tRel.replace('<user>', 'default-user');
                assert.equal(collected.has(concrete), true, `collectTargetFiles missed ${concrete}`);
            }
        }

        const patchesDir = path.join(repoRoot, 'modules/patches');
        const patchSrc = fs.readdirSync(patchesDir)
            .filter((f) => f.endsWith('.mjs'))
            .map((f) => fs.readFileSync(path.join(patchesDir, f), 'utf8'))
            .join('\n');

        const mustBeTracked = [
            'public/scripts/a11y.js',
            'public/scripts/chats.js',
            'public/scripts/filters.js',
            'src/users.js',
            'public/st-v8-sw.js',
        ];
        for (const p of mustBeTracked) {
            assert.equal(collected.has(p), true, `Target ${p} missing from collectTargetFiles()`);
        }
        assert.ok(patchSrc.includes('public/scripts/chats.js') && patchSrc.includes('public/scripts/filters.js'));

        if (!stPath) {
            return `Khớp ${PATCH_REGISTRY.length} mục registry & sidecars (không có ST thật để test hỏng anchor)`;
        }

        const clone = cloneRealStCode();
        try {
            fs.writeFileSync(path.join(clone.root, 'public/scripts/filters.js'), '// broken filters stub\n', 'utf8');
            const res = await runDryRunPreflight(clone.root, 'default-user', ['patch_v8_wave3_boot_ui'], {
                isAndroid: false,
                platform: process.platform,
            });
            assert.notEqual(res.status, 'green', 'Preflight must NOT return green when filters.js is incompatible');
            assert.ok((res.incompatibleFiles || []).length >= 1, 'Expected incompatibleFiles entry for broken filters.js');
        } finally {
            clone.cleanup();
        }
        return `Khớp ${PATCH_REGISTRY.length} mục registry + bắt chính xác file lệch trên bản sao ST thật`;
    },
};

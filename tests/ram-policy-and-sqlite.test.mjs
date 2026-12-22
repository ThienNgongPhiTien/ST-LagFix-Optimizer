import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
    ROOT_DIR,
    createRng,
    randInt,
    pick,
    withTempDir,
    withMockStSandbox,
} from './helpers/mock-st-sandbox.mjs';
import {
    COMPILE_CACHE_DIR_NAME,
    computeServerRamBounds,
    clampCustomSubCacheCaps,
    readServerRamConfig,
    writeServerRamConfig,
    buildStartFastNodeBat,
    buildStartFastSh,
} from '../modules/server-ram-policy.mjs';
import { computeRecommendations } from '../modules/system-info.mjs';
import { applyOptimizations, toggleUltraLiteMode } from '../modules/patcher.mjs';
import { scanSillyTavern } from '../modules/scanner.mjs';
import { createSqliteStore, guardChatSizeDropFile } from '../templates/st-sqlite-store.js';

// ---------------------------------------------------------------------------
// Property 63 (Wave 3 #7): Unified ServerRamBudgetPolicy, Android cap clamp, 7.8 GB tier parity & v8_compile_cache
// ---------------------------------------------------------------------------
test('P63 [Wave 3 #7]: ServerRamBudgetPolicy eliminates 7.8 GB drift, enforces Android caps & shares v8_compile_cache path', async () => {
    // 1. 7.8 GB laptop classifies identically to 8 GB across computeServerRamBounds & computeRecommendations
    const b78 = computeServerRamBounds({ totalRamGB: 7.8, isAndroid: false });
    const b80 = computeServerRamBounds({ totalRamGB: 8.0, isAndroid: false });
    assert.equal(b78.tierRamGB, 8);
    assert.deepEqual({ recMB: b78.recMB, maxSafeMB: b78.maxSafeMB, minMB: b78.minMB }, { recMB: b80.recMB, maxSafeMB: b80.maxSafeMB, minMB: b80.minMB });

    const rec78 = computeRecommendations({ platform: 'win32', ram: { totalGB: 7.8, freeGB: 4 }, cpu: { threads: 8 }, gpus: [], node: { hasNativeCrc32: true }, disks: [] });
    const rec80 = computeRecommendations({ platform: 'win32', ram: { totalGB: 8.0, freeGB: 4 }, cpu: { threads: 8 }, gpus: [], node: { hasNativeCrc32: true }, disks: [] });
    assert.equal(rec78.v8MaxOldSpaceMB, b78.recMB);
    assert.equal(rec78.serverMaxRamSafeMB, b78.maxSafeMB);
    assert.equal(rec78.v8MaxOldSpaceMB, rec80.v8MaxOldSpaceMB);
    assert.equal(rec78.serverMaxRamSafeMB, rec80.serverMaxRamSafeMB);

    // 2. Android custom sub-cache caps clamp strictly to Android maximums across 100 random oversized payloads
    const rng = createRng(0xA4D201D);
    for (let i = 0; i < 100; i++) {
        const budgetMB = pick(rng, [512, 768, 1024, 1536, 2048]);
        const clamped = clampCustomSubCacheCaps({
            chatsMB: randInt(rng, 257, 8192),
            worldinfoBooks: randInt(rng, 301, 5000),
            thumbnailsMB: randInt(rng, 97, 1024),
            presetsMB: randInt(rng, 129, 2048),
            tokenizersMax: randInt(rng, 20001, 200000),
        }, budgetMB, true);
        assert.ok(clamped.chatsMB <= 256, `Android chatsMB overflow: ${clamped.chatsMB}`);
        assert.ok(clamped.worldinfoBooks <= 300, `Android worldinfoBooks overflow: ${clamped.worldinfoBooks}`);
        assert.ok(clamped.thumbnailsMB <= 96, `Android thumbnailsMB overflow: ${clamped.thumbnailsMB}`);
        assert.ok(clamped.presetsMB <= 128, `Android presetsMB overflow: ${clamped.presetsMB}`);
        assert.ok(clamped.tokenizersMax <= 20000, `Android tokenizersMax overflow: ${clamped.tokenizersMax}`);
    }

    const patchesDir = path.join(ROOT_DIR, 'modules/patches');
    const patcherSrc = fs.readdirSync(patchesDir)
        .filter(f => f.endsWith('.mjs'))
        .map(f => fs.readFileSync(path.join(patchesDir, f), 'utf8'))
        .join('\n');
    const settingsEngineSrc = fs.readFileSync(path.join(ROOT_DIR, 'templates/st-v8-settings-engine.js'), 'utf8');
    assert.ok(patcherSrc.includes("const _chatMax = process.platform === 'android' ? 256 : 4096;"));
    assert.ok(patcherSrc.includes("const _tokMax = process.platform === 'android' ? 20000 : 100000;"));
    assert.ok(patcherSrc.includes("const _wiMax = process.platform === 'android' ? 300 : 1500;"));
    assert.ok(settingsEngineSrc.includes("const capMbLimit = process.platform === 'android' ? 96 : 512;"));
    assert.ok(settingsEngineSrc.includes("const capMbLimit = process.platform === 'android' ? 128 : 1024;"));

    // 3. CLI launchers and runtime enableV9CompileCache share exact v8_compile_cache directory name
    const bat = buildStartFastNodeBat(8, 4096);
    const sh = buildStartFastSh(4096, 8, { isMac: false, isAndroid: false });
    const ccTemplate = fs.readFileSync(path.join(ROOT_DIR, 'templates/st-v9-compile-cache.js'), 'utf8');
    assert.ok(bat.includes(`%~dp0data\\_cache\\${COMPILE_CACHE_DIR_NAME}"`));
    assert.ok(sh.includes(`/data/_cache/${COMPILE_CACHE_DIR_NAME}"`));
    assert.ok(ccTemplate.includes(`'data', '_cache', '${COMPILE_CACHE_DIR_NAME}'`));

    // 4. st-server-ram.json round-trip + auto-cleanup
    await withMockStSandbox(async ({ root: stPath }) => {
        assert.equal(readServerRamConfig(stPath), null);
        const cfg = { mode: 'custom', budgetMB: 2048, caches: { chatsMB: 128 } };
        assert.equal(writeServerRamConfig(stPath, cfg), true);
        assert.deepEqual(readServerRamConfig(stPath), cfg);
        assert.equal(writeServerRamConfig(stPath, null), true);
        assert.equal(readServerRamConfig(stPath), null);
    });
});

// ---------------------------------------------------------------------------
// Property 64 (Wave 3 #8): Factory-injectable createSqliteStore, unified async/sync Vault prune & standalone Guard
// ---------------------------------------------------------------------------
test('P64 [Wave 3 #8]: createSqliteStore drops ST_TEST_ env hacks, isolates instances, reclaims freelist on async Vault prune & runs Guard standalone', async () => {
    const sqliteSrc = fs.readFileSync(path.join(ROOT_DIR, 'templates/st-sqlite-store.js'), 'utf8');
    assert.equal(/\bST_TEST_[A-Z0-9_]+\b/.test(sqliteSrc), false, 'templates/st-sqlite-store.js must not contain ST_TEST_* env hacks');

    await withTempDir('st-p64-', async (tmpDir) => {
        const dbPath = path.join(tmpDir, 'isolated.sqlite');
        const store = createSqliteStore({
            dbPath,
            isAndroid: true,
            totalRamGB: 8,
            freeDiskGB: 20,
            forceWalFail: true,
            registerBus: false,
            registerExitHooks: false,
            vaultMaxItems: 3,
            vaultMaxBytes: 10 * 1024 * 1024,
        });

        try {
            assert.equal(store.available, true);
            assert.equal(store.journalMode, 'delete', 'Simulated WAL failure must fall back cleanly to DELETE journal mode');
            assert.equal(store.fts5HwInfo.isAndroid, true);
            assert.equal(store.fts5HwInfo.strongAndroid, true);
            assert.equal(store.fts5HwInfo.autoEnabled, false);
            assert.equal(store.fts5Enabled, false);

            store.putChatMeta(path.join(tmpDir, 'c.jsonl'), 1000, 5000, { chat_items: 4, last_mes: 'ok', mes: 'hello' });
            const hit = store.getChatMeta(path.join(tmpDir, 'c.jsonl'), 1000, 5000);
            assert.equal(hit?.chat_items, 4);

            store.putTokenCount('k1', 42);
            assert.equal(store.getTokenCount('k1'), 42);

            // Track _reclaimFreePages across async Vault save + prune
            let reclaimCalls = [];
            const origReclaim = store._reclaimFreePages.bind(store);
            store._reclaimFreePages = (maxPages) => {
                reclaimCalls.push(maxPages);
                return origReclaim(maxPages);
            };

            const bigBody = 'Line payload for Vault compression and pruning test. '.repeat(120);
            const chatFile = path.join(tmpDir, 'vault_chat.jsonl');
            fs.writeFileSync(chatFile, bigBody, 'utf8');

            // Save 1 safety_guard snapshot + 4 distinct auto snapshots (cap = 3)
            const s0 = store.saveVaultSnapshot(chatFile, 'card0', `guard:${bigBody}`, 5, 'safety_guard');
            assert.equal(s0.ok, true);
            store.saveVaultSnapshot(chatFile, 'card1', `a1:${bigBody}`, 5, 'auto');
            store.saveVaultSnapshot(chatFile, 'card2', `a2:${bigBody}`, 5, 'auto');
            assert.equal(reclaimCalls.length, 0);

            // Trigger async vault snapshot exceeding vaultMaxItems=3
            store.saveVaultSnapshotAsync(chatFile, 'card3', `a3:${bigBody}`, 5, 'manual');
            await new Promise((resolve) => {
                const start = Date.now();
                const poll = () => {
                    const snaps = store.listVaultSnapshots(20);
                    if (snaps.some(s => s.chat_key === 'card3') || Date.now() - start > 5000) resolve();
                    else setTimeout(poll, 20);
                };
                setTimeout(poll, 25);
            });

            const snaps = store.listVaultSnapshots(20);
            assert.ok(snaps.some(s => s.reason === 'safety_guard'), 'safety_guard snapshot must never be evicted before auto snapshots');
            assert.ok(reclaimCalls.includes(512), 'async Vault prune must invoke _reclaimFreePages(512)');
        } finally {
            store.close();
        }

        // Standalone guardChatSizeDropFile works with zero SQLite store
        const standChat = path.join(tmpDir, 'standalone_chat.jsonl');
        const standBkDir = path.join(tmpDir, 'standalone_backups');
        const longLine = JSON.stringify({ mes: 'Real roleplay message. '.repeat(60) });
        fs.writeFileSync(standChat, [
            JSON.stringify({ chat_metadata: {} }),
            longLine,
            longLine,
            longLine,
            longLine,
        ].join('\n'));
        const outProtected = guardChatSizeDropFile(
            standChat,
            JSON.stringify({ chat_metadata: {} }),
            [{}],
            standBkDir,
            'hero',
            '20261214-123456',
        );
        assert.ok(outProtected && fs.existsSync(outProtected));
        assert.ok(outProtected.includes(`${path.sep}_safety_protected${path.sep}safety_chat_hero_20261214-123456.jsonl`));
        assert.equal(fs.existsSync(path.join(standBkDir, 'chat_safety_hero_20261214-123456.jsonl')), true);
    });
});

// ---------------------------------------------------------------------------
// Property 65 (Wave 3 Safety): Zero-Backup-Deletion across 20 random config.yaml & Ultra-Lite runs
// ---------------------------------------------------------------------------
test('P65 [Wave 3 Zero-Backup-Deletion]: 20 random config_cache_backups, opt_prune_backups & toggleUltraLite runs never lower backup caps or delete backup files', async () => {
    const rng = createRng(0x5AFEBAC1);
    const sysInfo = {
        platform: 'win32',
        isAndroid: false,
        ram: { totalGB: 16, freeGB: 8 },
        cpu: { model: 'Test', threads: 8 },
        gpus: [{ name: 'RTX', isDiscrete: true }],
        node: { version: process.version, hasNativeCrc32: true, hasNativeZstd: true },
        bun: { installed: false },
        disks: [],
    };

    for (let i = 0; i < 20; i++) {
        const numBk = randInt(rng, 10, 200);
        const maxChatBk = pick(rng, [-1, 50, 200, 500, 1000]);
        await withMockStSandbox(async ({ root: stPath, userDir }) => {
            const cfgYaml = [
                'performance:',
                '  memoryCacheCapacity: 512mb',
                '  lazyLoadCharacters: false',
                '  useDiskCache: false',
                'backups:',
                '  common:',
                `    numberOfBackups: ${numBk}`,
                '  chat:',
                `    maxTotalBackups: ${maxChatBk}`,
                'thumbnails:',
                '  quality: 95',
                '',
            ].join('\n');
            fs.writeFileSync(path.join(stPath, 'config.yaml'), cfgYaml);
            fs.writeFileSync(path.join(userDir, 'settings.json'), JSON.stringify({ power_user: {}, extension_settings: { regex: [] } }));

            const bkDir = path.join(userDir, 'backups');
            fs.mkdirSync(bkDir, { recursive: true });
            const expectedFiles = [];
            for (let k = 0; k < 45; k++) {
                const name = k % 2 === 0 ? `chat_card_${k}.jsonl` : `settings_default-user_${k}.json`;
                fs.writeFileSync(path.join(bkDir, name), '{"mes":"keep"}');
                expectedFiles.push(name);
            }

            // Scanner never penalizes unlimited or high backup retention & locks opt_prune_backups as info
            const scanRes = await scanSillyTavern(stPath, sysInfo, 'default-user');
            assert.equal(scanRes.ok, true);
            const pruneCheck = scanRes.checks.find(c => c.id === 'opt_prune_backups');
            assert.equal(pruneCheck?.status, 'info');

            await applyOptimizations(stPath, 'default-user', ['config_cache_backups', 'opt_prune_backups'], {
                isAndroid: false,
                platform: 'win32',
                memoryCacheCapacity: '1gb',
                numberOfBackups: 5,
                maxTotalBackups: 10,
            });
            await toggleUltraLiteMode(stPath, 'default-user', true, { isAndroid: false, platform: 'win32', ultraLiteRamMB: 1536, ultraLiteCache: '128mb' });
            await toggleUltraLiteMode(stPath, 'default-user', false, { isAndroid: false, platform: 'win32', normalServerRamMB: 4096, normalMemoryCache: '1gb' });

            const finalCfg = fs.readFileSync(path.join(stPath, 'config.yaml'), 'utf8');
            assert.ok(finalCfg.includes(`numberOfBackups: ${numBk}`), `Iteration ${i}: numberOfBackups changed!`);
            assert.ok(finalCfg.includes(`maxTotalBackups: ${maxChatBk}`), `Iteration ${i}: maxTotalBackups changed!`);
            const actualFiles = fs.readdirSync(bkDir).sort();
            assert.deepEqual(actualFiles, expectedFiles.sort(), `Iteration ${i}: backup files were deleted!`);
        });
    }
});

// ---------------------------------------------------------------------------
// Property 140 (v11.4.4): Single 5-Cache Server RAM Policy & Safe v11.4.3->v11.4.4 SQLite-Preserving Upgrade
// ---------------------------------------------------------------------------
test('P140 [v11.4.4 Unified Server RAM Policy & Safe In-Place Upgrade]: server/client cache formulas match & upgrading worldinfo.js keeps all SQLite routes', async () => {
    const {
        getServerCachePolicy,
        computeSubCacheCaps,
        getSubCacheMaxLimits,
    } = await import('../modules/server-ram-policy.mjs');
    const {
        resolveServerCachePolicy,
        computeServerCacheCapsFromPolicy,
        getServerCacheBoundsFromPolicy,
        clampChatCapForBudget,
    } = await import('../extensions/ST-SpeedBoost/server-ram-panel.js');
    const { patchWorldInfoServer } = await import('../modules/patches/worldinfo-server-patch.mjs');
    const { applySqliteIndexPatch } = await import('../modules/patches/sqlite-index-patch.mjs');
    const { isCoreHookApplied } = await import('../modules/core-patch-specs.mjs');

    for (const isAndroid of [false, true]) {
        const srvPol = getServerCachePolicy(isAndroid);
        const budgets = isAndroid ? [512, 1024, 1536, 2048] : [1024, 2048, 4096, 6144, 8192];
        for (const b of budgets) {
            const expectedCaps = computeSubCacheCaps(b, isAndroid);
            const uiCapsFallback = computeServerCacheCapsFromPolicy(b, { isAndroid });
            const uiCapsFromServer = computeServerCacheCapsFromPolicy(b, { isAndroid, cachePolicy: srvPol });
            assert.deepEqual(uiCapsFallback, expectedCaps);
            assert.deepEqual(uiCapsFromServer, expectedCaps);

            const expectedLimits = getSubCacheMaxLimits(b, isAndroid);
            const uiBoundsFallback = getServerCacheBoundsFromPolicy(b, { isAndroid });
            const uiBoundsFromServer = getServerCacheBoundsFromPolicy(b, { isAndroid, cachePolicy: srvPol });
            assert.equal(uiBoundsFallback.chatsMax, expectedLimits.chatsMB);
            assert.equal(uiBoundsFromServer.chatsMax, expectedLimits.chatsMB);
            assert.equal(uiBoundsFromServer.wiMax, expectedLimits.worldinfoBooks);
            assert.equal(uiBoundsFromServer.thumbMax, expectedLimits.thumbnailsMB);
            assert.equal(uiBoundsFromServer.presetMax, expectedLimits.presetsMB);
            assert.equal(uiBoundsFromServer.tokMax, expectedLimits.tokenizersMax);
        }
        assert.deepEqual(resolveServerCachePolicy({ isAndroid }), srvPol);
    }

    assert.equal(clampChatCapForBudget(512, 192), 192);
    assert.equal(clampChatCapForBudget(512, 150), 128);
    assert.equal(clampChatCapForBudget(128, 48), 48);

    // Simulate an existing v11.4.3 worldinfo.js that has BOTH v11.4.3 host-ram/server-ram-clear AND SQLite L2 routes + payload field
    await withMockStSandbox(async ({ root: stPath, write, read }) => {
        const legacyHostRamSlice = [
            "import fs from 'node:fs';",
            "import os from 'node:os';",
            "import v8 from 'node:v8';",
            "import { stSqliteStore } from '../st-sqlite-store.js';",
            'export const router = express.Router();',
            'function _stGetServerRamBounds() { return { isAndroid: false, totalRamGB: 16, freeRamGB: 8, minMB: 1024, recMB: 4096, maxSafeMB: 8192 }; }',
            'function _stSnapshotServerCaches() { return {}; }',
            'function _stBuildServerRamPayload() {',
            '    const bus = (globalThis.__ST_SERVER_RAM_BUS__ ||= { caches: {} });',
            '    return { server_is_android: false, caches: _stSnapshotServerCaches(), sqlite: bus.sqlite?.getStats?.() || null };',
            '}',
            "router.post('/server-ram', (_req, res) => res.send(_stBuildServerRamPayload()));",
            "router.post('/server-ram-clear', (_request, response) => {",
            '    return response.send({ ok: true, ..._stBuildServerRamPayload() });',
            '});',
            "router.post('/sqlite-clear', () => {});",
            "router.post('/sqlite-fts', () => {});",
            "router.post('/st-search', () => {});",
            "router.post('/sqlite-vault-list', () => {});",
            "router.post('/sqlite-vault-restore', () => {});",
            "router.post('/names', () => {});",
            "router.post('/edit-entry', () => {}); // characterFilter_schema_migration",
            'const _stWiParsedCache = new Map();',
            'function __ST_INVALIDATE_SETTINGS_RESP_CACHE__() {}',
            'const worldInfoMetaCache = new Map();',
            'async function getWorldInfo(req, res) {',
            '    const cached = worldInfoMetaCache.get(filePath);',
            '    if (cached && cached.mtimeMs === st.mtimeMs && cached.size === st.size) {',
            '        return cached.meta;',
            '    }',
            '    const _sqlWiHit = stSqliteStore.getWorldInfoMeta(filePath, st.mtimeMs, st.size);',
            '    const fileContents = await fs.promises.readFile(filePath, \'utf8\');',
            '    worldInfoMetaCache.set(filePath, { mtimeMs: st.mtimeMs, size: st.size, meta: fileData });',
            '    stSqliteStore.putWorldInfoMeta(filePath, st.mtimeMs, st.size, fileData, false);',
            '    return fileData;',
            '}',
            '',
        ].join('\n');
        write('src/endpoints/worldinfo.js', legacyHostRamSlice);

        const backup = { backupFile() {}, recordCreated() {}, restoreSingleFile() {} };
        const res = await patchWorldInfoServer({ stPath, backup });
        assert.equal(res.status, 'applied', `Expected in-place worldinfo server upgrade to apply cleanly, got ${res.status}`);

        const after = read('src/endpoints/worldinfo.js');
        assert.equal(isCoreHookApplied('patch_worldinfo_perf', 'src/endpoints/worldinfo.js', after), true);
        assert.equal(isCoreHookApplied('patch_sqlite_index', 'src/endpoints/worldinfo.js', after), true);
        assert.equal(after.includes('../st-server-ram-core.js'), true);
        assert.equal(after.includes('applyServerRamUpdate('), true);
        assert.equal(after.includes('clearServerRamCaches('), true);
        assert.equal(read('src/st-server-ram-core.js').includes('SERVER_CACHE_POLICY_TABLE'), true);
        for (const ep of ["'/sqlite-clear'", "'/sqlite-fts'", "'/st-search'", "'/sqlite-vault-list'", "'/sqlite-vault-restore'"]) {
            assert.equal(after.includes(ep), true, `In-place upgrade must preserve SQLite route ${ep}`);
        }
        assert.equal(typeof applySqliteIndexPatch, 'function');
    });
});

test('P162 [v11.8.0 A2 Single-Source Server RAM Core]: policy math parity, update/clamp/scan/clear, legacy worldinfo.js upgrade (LF & CRLF), and plugin v10 delegation', async () => {
    const core = await import('../templates/st-server-ram-core.js');
    const policy = await import('../modules/server-ram-policy.mjs');
    const { patchWorldInfoServer } = await import('../modules/patches/worldinfo-server-patch.mjs');
    const { isCoreHookApplied } = await import('../modules/core-patch-specs.mjs');

    assert.equal(policy.SERVER_CACHE_POLICY_TABLE, core.SERVER_CACHE_POLICY_TABLE);
    for (const isAndroid of [false, true]) {
        assert.deepEqual(policy.getServerCachePolicy(isAndroid), core.getServerCachePolicy(isAndroid));
        for (const totalRamGB of [4, 8, 16, 32, 64]) {
            assert.deepEqual(policy.computeServerRamBounds({ totalRamGB, isAndroid }), core.computeServerRamBounds({ totalRamGB, isAndroid }));
        }
        for (const budgetMB of [512, 1024, 4096, 8192]) {
            assert.deepEqual(policy.computeSubCacheCaps(budgetMB, isAndroid), core.computeSubCacheCaps(budgetMB, isAndroid));
            assert.deepEqual(policy.getSubCacheMaxLimits(budgetMB, isAndroid), core.getSubCacheMaxLimits(budgetMB, isAndroid));
        }
    }

    const prevBus = globalThis.__ST_SERVER_RAM_BUS__;
    const prevCfg = globalThis.__ST_SERVER_RAM_CFG__;
    try {
        await withMockStSandbox(async ({ root: stPath, write }) => {
            write('server.js', '// mock');
            globalThis.__ST_SERVER_RAM_CFG__ = undefined;
            const calls = { chats: [], cleared: 0 };
            globalThis.__ST_SERVER_RAM_BUS__ = {
                caches: {
                    chats: {
                        getStats: () => ({ entries: 1 }),
                        setBudgetMB: (mb) => calls.chats.push(['auto', mb]),
                        setDirectCap: (mb) => calls.chats.push(['custom', mb]),
                        clear: () => { calls.cleared++; },
                    },
                },
            };
            const bad = core.applyServerRamUpdate({ budget_mb: -5 }, { stRoot: stPath });
            assert.equal(bad.status, 400);
            assert.equal(bad.body.ok, false);

            const customRes = core.applyServerRamUpdate(
                { budget_mb: 999999, mode: 'custom', caches: { chatsMB: 99999, worldinfoBooks: 50, thumbnailsMB: 20, presetsMB: 30, tokenizersMax: 8000 } },
                { stRoot: stPath },
            );
            assert.equal(customRes.status, 200);
            assert.equal(customRes.body.was_clamped, true);
            assert.equal(customRes.body.cache_mode, 'custom');
            assert.equal(customRes.body.saved_custom_file, true);
            assert.equal(fs.existsSync(path.join(stPath, 'st-server-ram.json')), true);
            assert.equal(calls.chats[0][0], 'custom');

            const autoRes = core.applyServerRamUpdate({ budget_mb: 2048, mode: 'auto' }, { stRoot: stPath });
            assert.equal(autoRes.status, 200);
            assert.equal(autoRes.body.cache_mode, 'auto');
            assert.equal(fs.existsSync(path.join(stPath, 'st-server-ram.json')), false);

            const clr = core.clearServerRamCaches({ stRoot: stPath });
            assert.equal(clr.ok, true);
            assert.equal(calls.cleared, 1);

            write('data/default-user/worlds/sample.json', '{"entries":{}}');
            const scan = await core.scanServerRamDirs({ worlds: path.join(stPath, 'data/default-user/worlds') });
            assert.equal(scan.ok, true);
            assert.equal(scan.worlds.count, 1);
        });
    } finally {
        globalThis.__ST_SERVER_RAM_BUS__ = prevBus;
        globalThis.__ST_SERVER_RAM_CFG__ = prevCfg;
    }

    for (const crlf of [false, true]) {
        await withMockStSandbox(async ({ root: stPath, write, read }) => {
            const legacy = [
                "import fs from 'node:fs';",
                'export const router = express.Router();',
                'function _stGetServerRamBounds() { return { isAndroid: false }; }',
                "router.post('/server-ram-clear', (_request, response) => {",
                '    return response.send({ ok: true, ..._stBuildServerRamPayload() });',
                '});',
                "router.post('/names', () => {});",
                "router.post('/edit-entry', () => {}); // characterFilter_schema_migration",
                'const _stWiParsedCache = new Map();',
                'function __ST_INVALIDATE_SETTINGS_RESP_CACHE__() {}',
            ].join(crlf ? '\r\n' : '\n');
            write('src/endpoints/worldinfo.js', legacy);
            const backup = { backupFile() {}, recordCreated() {}, restoreSingleFile() {} };
            const res = await patchWorldInfoServer({ stPath, backup });
            assert.equal(res.status, 'applied');
            const after = read('src/endpoints/worldinfo.js');
            assert.equal(after.includes('../st-server-ram-core.js'), true);
            assert.equal(after.includes('function _stGetServerRamBounds()'), false);
            assert.equal(isCoreHookApplied('patch_worldinfo_perf', 'src/endpoints/worldinfo.js', after), true);
        });
    }

    const pluginSrc = fs.readFileSync(path.join(path.resolve('.'), 'templates/st-v10-server-plugin.mjs'), 'utf8');
    assert.equal(pluginSrc.includes('chatsBudgetRatio'), false, 'plugin v10 must not duplicate RAM policy constants');
    assert.equal(pluginSrc.includes('st-server-ram-core.js'), true, 'plugin v10 must delegate to st-server-ram-core.js');
});

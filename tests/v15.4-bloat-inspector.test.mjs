// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { ROOT_DIR, withTempDir } from './helpers/mock-st-sandbox.mjs';
import { buildBloatReport, SAFE_CLEANUP_CHECK_IDS, formatBloatSize as backendFormatBloatSize } from '../modules/bloat-inspector.mjs';
import { scanSillyTavern } from '../modules/scanner.mjs';
import { createOptimizerServer, createNoopLogger } from '../modules/optimizer-controller.mjs';
import { formatBloatSize as frontendFormatBloatSize, createBloatInspectorPanel } from '../public/js/bloat-inspector-panel.mjs';

const KB = 1024;
const MB = 1024 * 1024;
const GB = 1024 * 1024 * 1024;
const ABS_PATH_LEAK_RE = /(?:[A-Za-z]:\\|[A-Za-z]:\/|\/Users\/|\/home\/|\\\\)/;

function createMockEl() {
    const classes = new Set(['hidden']);
    const listeners = new Map();
    return {
        className: '',
        textContent: '',
        innerHTML: '',
        classList: {
            add: (c) => classes.add(c),
            remove: (c) => classes.delete(c),
            toggle: (c, force) => (force ? classes.add(c) : classes.delete(c)),
            contains: (c) => classes.has(c),
        },
        addEventListener: (type, fn) => listeners.set(type, fn),
        querySelectorAll: () => [],
        _listeners: listeners,
    };
}

function makePngChunk(type, data) {
    const typeBuf = Buffer.from(type, 'ascii');
    const lenBuf = Buffer.alloc(4);
    lenBuf.writeUInt32BE(data.length, 0);
    const crc = zlib.crc32(Buffer.concat([typeBuf, data])) >>> 0;
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc, 0);
    return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function buildMockCardPng(cardObj) {
    const sig = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(1, 0);
    ihdr.writeUInt32BE(1, 4);
    ihdr[8] = 8;
    ihdr[9] = 2;
    const b64 = Buffer.from(JSON.stringify(cardObj), 'utf8').toString('base64');
    const textData = Buffer.concat([Buffer.from('chara\0', 'latin1'), Buffer.from(b64, 'ascii')]);
    return Buffer.concat([sig, makePngChunk('IHDR', ihdr), makePngChunk('tEXt', textData), makePngChunk('IEND', Buffer.alloc(0))]);
}

test('v15.4 Bloat Inspector: buildBloatReport handles undefined/null/partial facts safely without throwing', () => {
    assert.equal(Object.isFrozen(SAFE_CLEANUP_CHECK_IDS), true);
    assert.deepEqual([...SAFE_CLEANUP_CHECK_IDS], [
        'opt_clear_char_cache',
        'settings_dead_cache',
        'preset_mqzn_cleanup',
        'duplicate_card_scripts',
        'duplicate_extensions',
    ]);

    for (const input of [undefined, null, {}, { settingsStats: null, xray: undefined, sysInfo: undefined }]) {
        const rep = buildBloatReport(input);
        assert.equal(rep.summary.cleanableMB, 0);
        assert.equal(rep.summary.browserRamHeavyMB, 0);
        assert.equal(rep.summary.storageWatchMB, 0);
        assert.equal(rep.summary.cleanableActionCount, 0);
        assert.equal(rep.summary.totalFindings, 0);
        assert.deepEqual(rep.categories.cleanable, []);
        assert.deepEqual(rep.categories.browserRam, []);
        assert.deepEqual(rep.categories.storageWatch, []);
        assert.deepEqual(rep.topOffenders, []);
    }
});

test('v15.4 Bloat Inspector: categorizes cleanable, browserRam, storageWatch accurately, caps topOffenders at 8, and strips all absolute paths', () => {
    const mockWinPath = ['Z:', 'MockDrive', 'DemoUser', 'SillyTavern', 'data', 'default-user'].join('\\');
    const mockUnixPath = '/home/sampleuser/SillyTavern/data/default-user';

    const rep = buildBloatReport({
        charCacheStats: { count: 42, totalBytes: 18 * MB, totalMB: 18 },
        backupsStats: { count: 25, totalBytes: 120 * MB, totalMB: 120 },
        settingsStats: {
            sizeMB: 24,
            bloatedDisabledScripts: [
                { location: 'global', name: `${mockWinPath}\\DeadScriptA.js`, sizeMB: 4.5, hasMqzn: true },
            ],
            bloatedDisabledMB: 4.5,
            orphanTempFiles: [
                { name: `${mockUnixPath}/settings.json.170001`, sizeBytes: 3 * MB, sizeMB: 3 },
            ],
            disabledExtDupCount: 2,
            disabledExtGhostCount: 1,
            heavyEnabledThScripts: { count: 2, totalMB: 6.2, topNames: [{ name: 'HeavyHUD', mb: 4.1 }] },
            heavyEnabledThList: [
                { name: `${mockUnixPath}/HeavyHUD.js`, bytes: Math.round(4.1 * MB), mb: 4.1 },
                { name: 'HeavyMusicEngine', bytes: Math.round(2.1 * MB), mb: 2.1 },
            ],
            heavyGlobalRegexes: { count: 1, totalKB: 256, topNames: [{ name: 'BigHtmlCard', kb: 256, userInput: true }] },
            heavyGlobalRegexList: [
                { name: 'BigHtmlCard', bytes: 256 * KB, kb: 256, userInput: true },
            ],
            disabledThScriptsBloat: { count: 1, totalMB: 7.5, topNames: [{ name: 'LegacyOffScript', mb: 7.5 }] },
            disabledThBloatList: [
                { name: 'LegacyOffScript', bytes: Math.round(7.5 * MB), mb: 7.5 },
            ],
            heavyKeys: [
                { key: 'extension_settings.tavern_helper', shortKey: 'tavern_helper', mb: 14.0, isDisabled: false },
                { key: 'extension_settings.old_ext_cache', shortKey: 'old_ext_cache', mb: 2.2, isDisabled: true },
            ],
        },
        presetsStats: {
            bloatedPresets: [
                { file: `${mockWinPath}\\OpenAI Settings\\HeavyPreset.json`, fileMB: 10.5, mqznMB: 8.5 },
            ],
            bloatedTotalMB: 8.5,
            topPresets: [
                { file: 'HeavyPreset.json', fileMB: 10.5, mqznMB: 8.5 },
                { file: 'PureBigPrompt.json', fileMB: 6.0, mqznMB: 0 },
            ],
        },
        worldsStats: {
            totalFiles: 2,
            totalMB: 9.0,
            bloatedWorlds: [
                { file: '/Users/demo/worlds/OldWorld.json', fileMB: 4.0, mqznMB: 2.0 },
            ],
            bloatedTotalMB: 2.0,
            topWorlds: [
                { file: 'GiantLore.json', fileMB: 7.0, mqznMB: 0 },
            ],
        },
        cardStats: {
            duplicateCardScripts: [
                { file: `${mockWinPath}\\characters\\HeroCard.png`, duplicates: [{ name: 'SharedHUD', id: 's1', reason: 'dup' }] },
            ],
            disabledRegexBloatCards: [
                { file: `${mockUnixPath}/characters/RegexHeavyCard.png`, count: 2, totalMB: 1.5 },
            ],
            topCards: [
                { file: `${mockWinPath}\\characters\\HugeArtwork.png`, pngBytes: 14 * MB, pngMB: 14, jsonMB: 2.5 },
            ],
        },
        duplicateExtensions: [
            { userFolder: 'SampleExt', globalFolder: 'sampleext', userVersion: '1.0', globalVersion: '1.2' },
        ],
        xray: {
            topBigChats: [
                { char: `${mockWinPath}\\chats\\DemoChar`, file: 'chat_big_01.jsonl', fileMB: 35.0, sizeBytes: 35 * MB },
            ],
            userImages: { count: 140, totalMB: 48.0 },
        },
    });

    // Cleanable category verification
    const cleanIds = rep.categories.cleanable.map((c) => c.checkId);
    assert.deepEqual(cleanIds, [
        'opt_clear_char_cache',
        'settings_dead_cache',
        'preset_mqzn_cleanup',
        'duplicate_card_scripts',
        'duplicate_extensions',
    ]);
    for (const item of rep.categories.cleanable) {
        assert.equal(item.safeToClean, true);
        assert.ok(SAFE_CLEANUP_CHECK_IDS.includes(item.checkId));
    }
    assert.equal(rep.summary.cleanableActionCount, 5);
    assert.equal(rep.summary.cleanableMB, 36); // 18 + 4.5 + 3 + 8.5 + 2 = 36 MB

    // Browser RAM category verification (strictly read-only)
    const ramIds = new Set(rep.categories.browserRam.map((c) => c.id));
    assert.ok(ramIds.has('heavy_enabled_th_scripts'));
    assert.ok(ramIds.has('heavy_global_regexes'));
    assert.ok(ramIds.has('disabled_th_scripts_bloat'));
    assert.ok(ramIds.has('heavy_settings_keys'));
    for (const item of rep.categories.browserRam) {
        assert.equal(item.safeToClean, false);
        assert.equal(item.checkId, null);
        assert.ok(item.advice && item.advice.length > 10);
    }
    assert.equal(rep.summary.browserRamHeavyMB, 6.45); // 6.2 MB + 256 KB (0.25 MB)

    // Storage Watch category verification (backups/ and chats ALWAYS read-only)
    const storageIds = new Set(rep.categories.storageWatch.map((c) => c.id));
    assert.ok(storageIds.has('card_disabled_regex_bloat'));
    assert.ok(storageIds.has('largest_png_cards'));
    assert.ok(storageIds.has('largest_chats_readonly'));
    assert.ok(storageIds.has('backups_readonly'));
    assert.ok(storageIds.has('user_images_readonly'));
    for (const item of rep.categories.storageWatch) {
        assert.equal(item.safeToClean, false);
        assert.equal(item.checkId, null);
        assert.ok(item.advice && item.advice.length > 10);
    }
    assert.equal(rep.summary.storageWatchMB, 204.5); // 1.5 + 120 + 35 + 48 = 204.5 MB

    // topOffenders invariants: sorted desc, capped at 8, pctOfMax in 1..100
    assert.equal(rep.topOffenders.length, 8);
    assert.equal(rep.topOffenders[0].pctOfMax, 100);
    assert.equal(rep.topOffenders[0].name, 'backups/');
    assert.equal(rep.topOffenders[0].checkId, null);
    for (let i = 0; i < rep.topOffenders.length; i++) {
        const cur = rep.topOffenders[i];
        assert.ok(cur.pctOfMax >= 1 && cur.pctOfMax <= 100, `pctOfMax out of bounds: ${cur.pctOfMax}`);
        if (i > 0) {
            assert.ok(rep.topOffenders[i - 1].sizeBytes >= cur.sizeBytes, 'topOffenders must be sorted descending');
        }
        if (cur.category !== 'cleanable') {
            assert.equal(cur.checkId, null, 'Non-cleanable offenders must never carry a checkId');
        }
    }

    // Privacy check: ZERO absolute paths anywhere in serialized bloatReport
    const serialized = JSON.stringify(rep);
    assert.equal(ABS_PATH_LEAK_RE.test(serialized), false, `Absolute path leaked into bloatReport: ${serialized}`);
    assert.ok(serialized.includes('DeadScriptA.js'));
    assert.ok(serialized.includes('HeavyPreset.json'));
    assert.ok(serialized.includes('RegexHeavyCard.png'));
    assert.ok(serialized.includes('DemoChar • chat_big_01.jsonl'));
});

test('v15.4 Bloat Inspector E2E: scanSillyTavern populates bloatReport with warm-cache parity & 0 file mutations', async () => {
    await withTempDir('st-v154-bloat-e2e-', async (tmpStDir) => {
        fs.writeFileSync(path.join(tmpStDir, 'server.js'), '// mock server\n', 'utf8');
        fs.writeFileSync(path.join(tmpStDir, 'package.json'), JSON.stringify({ name: 'SillyTavern', version: '1.20.1' }), 'utf8');
        fs.writeFileSync(path.join(tmpStDir, 'config.yaml'), 'port: 8000\nlisten: false\n', 'utf8');

        const userDir = path.join(tmpStDir, 'data', 'default-user');
        const cacheDir = path.join(tmpStDir, 'data', '_cache', 'characters');
        const backupsDir = path.join(userDir, 'backups');
        const presetsDir = path.join(userDir, 'OpenAI Settings');
        const charsDir = path.join(userDir, 'characters');
        const worldsDir = path.join(userDir, 'worlds');
        for (const d of [cacheDir, backupsDir, presetsDir, charsDir, worldsDir]) {
            fs.mkdirSync(d, { recursive: true });
        }

        // 1. Cleanable _cache/characters (~2 MB)
        fs.writeFileSync(path.join(cacheDir, 'card_cache_01.json'), 'c'.repeat(2 * MB), 'utf8');

        // 2. Read-only backups/ (~1.5 MB)
        const backupFile = path.join(backupsDir, 'chat_backup_01.jsonl');
        const backupBufBefore = Buffer.alloc(Math.round(1.5 * MB), 0x62);
        fs.writeFileSync(backupFile, backupBufBefore);

        // 3. Heavy enabled TH script + heavy global regex in settings.json
        const settingsPath = path.join(userDir, 'settings.json');
        const settingsObj = {
            power_user: {},
            extension_settings: {
                tavern_helper: {
                    render: { enabled: true, depth: 2 },
                    script: {
                        scripts: [
                            { id: 'th-1', name: 'DemoHeavyRuntime', enabled: true, type: 'script', content: 'x'.repeat(Math.round(3.3 * MB)) },
                        ],
                    },
                },
                regex: [
                    { scriptName: 'DemoHeavyHtmlRx', disabled: false, markdownOnly: true, placement: [2], replaceString: '<div>' + 'r'.repeat(150 * KB) + '</div>' },
                ],
            },
        };
        const settingsRawBefore = JSON.stringify(settingsObj);
        fs.writeFileSync(settingsPath, settingsRawBefore, 'utf8');

        // 4. Bloated mqzn_chat_data preset (~1.2 MB)
        const presetPath = path.join(presetsDir, 'SampleBloatedPreset.json');
        const presetRawBefore = JSON.stringify({
            name: 'SampleBloatedPreset',
            extensions: {
                tavern_helper: {
                    scripts: [
                        { id: 'p-1', name: 'PresetScript', enabled: false, data: { mqzn_chat_data: 'm'.repeat(Math.round(1.2 * MB)) } },
                    ],
                },
            },
        });
        fs.writeFileSync(presetPath, presetRawBefore, 'utf8');

        // 5. PNG card with disabled regex bloat (~700 KB)
        const cardPath = path.join(charsDir, 'SampleDisabledRxCard.png');
        const cardBufBefore = buildMockCardPng({
            spec: 'chara_card_v2',
            data: {
                name: 'SampleDisabledRxCard',
                extensions: {
                    regex_scripts: [
                        { scriptName: 'DisabledCopy', disabled: true, replaceString: 'z'.repeat(700 * KB) },
                    ],
                },
            },
        });
        fs.writeFileSync(cardPath, cardBufBefore);

        const sysInfo = { platform: 'win32', isAndroid: false, node: { hasNativeCrc32: true }, ram: { totalGB: 16, freeGB: 8 } };
        const scan1 = await scanSillyTavern(tmpStDir, sysInfo, 'default-user');
        assert.equal(scan1.ok, true);
        assert.ok(scan1.bloatReport, 'scan1 must include bloatReport');

        const rep1 = scan1.bloatReport;
        const cleanIds = new Set(rep1.categories.cleanable.map((x) => x.checkId));
        assert.ok(cleanIds.has('opt_clear_char_cache'), 'Must include _cache/characters');
        assert.ok(cleanIds.has('preset_mqzn_cleanup'), 'Must include bloated mqzn preset');
        assert.ok(rep1.summary.cleanableMB >= 3.1);

        const ramIds = new Set(rep1.categories.browserRam.map((x) => x.id));
        assert.ok(ramIds.has('heavy_enabled_th_scripts'), 'Must include heavy enabled TH script');
        assert.ok(ramIds.has('heavy_global_regexes'), 'Must include heavy global HTML regex');
        assert.ok(rep1.summary.browserRamHeavyMB >= 3.3);

        const storageIds = new Set(rep1.categories.storageWatch.map((x) => x.id));
        assert.ok(storageIds.has('card_disabled_regex_bloat'), 'Must include PNG disabled regex bloat');
        assert.ok(storageIds.has('backups_readonly'), 'Must include read-only backups/');
        const backupItem = rep1.categories.storageWatch.find((x) => x.id === 'backups_readonly');
        assert.equal(backupItem?.safeToClean, false);
        assert.equal(backupItem?.checkId, null);

        // Zero absolute path leakage
        const serialized = JSON.stringify(rep1);
        assert.equal(serialized.includes(tmpStDir), false, 'tmpStDir must never appear in bloatReport');
        assert.equal(ABS_PATH_LEAK_RE.test(serialized), false, `Absolute path leaked: ${serialized}`);

        // Warm scan parity: scan2 hits persistent scanCache and matches scan1.bloatReport exactly
        const scan2 = await scanSillyTavern(tmpStDir, sysInfo, 'default-user');
        assert.equal(scan2.ok, true);
        assert.deepEqual(scan2.bloatReport, scan1.bloatReport, 'Warm scan bloatReport must match cold scan exactly');

        // 100% read-only verification
        assert.equal(fs.readFileSync(settingsPath, 'utf8'), settingsRawBefore);
        assert.equal(fs.readFileSync(presetPath, 'utf8'), presetRawBefore);
        assert.equal(fs.readFileSync(backupFile).equals(backupBufBefore), true);
        assert.equal(fs.readFileSync(cardPath).equals(cardBufBefore), true);
    });

    // Also confirm scanSillyTavern(tmpDir) with sysInfo === undefined (P193 parity) produces valid bloatReport
    const tmpMin = fs.mkdtempSync(path.join(os.tmpdir(), 'st-v154-min-'));
    try {
        fs.writeFileSync(path.join(tmpMin, 'server.js'), '// stub\n');
        fs.writeFileSync(path.join(tmpMin, 'package.json'), JSON.stringify({ name: 'SillyTavern', version: '1.20.1' }));
        fs.writeFileSync(path.join(tmpMin, 'config.yaml'), 'port: 8000\nlisten: false\n');
        fs.mkdirSync(path.join(tmpMin, 'data', 'default-user'), { recursive: true });
        fs.writeFileSync(path.join(tmpMin, 'data', 'default-user', 'settings.json'), JSON.stringify({ power_user: {} }));
        const minScan = await scanSillyTavern(tmpMin);
        assert.equal(minScan.ok, true);
        assert.equal(minScan.bloatReport?.summary?.totalFindings, 0);
        assert.equal(minScan.bloatReport?.summary?.cleanableMB, 0);
    } finally {
        fs.rmSync(tmpMin, { recursive: true, force: true });
    }
});

test('v15.4 Bloat Inspector UI & Static Safety: panel module, HTML/CSS invariants, formatter parity, and HTTP 200 serving', async () => {
    // 1. Formatter parity between backend and frontend
    for (const sample of [0, -5, NaN, 512, 2048, Math.round(1.5 * MB), Math.round(150 * MB), Math.round(2.5 * GB)]) {
        assert.equal(frontendFormatBloatSize(sample), backendFormatBloatSize(sample));
    }
    assert.equal(frontendFormatBloatSize(0), '0 B');
    assert.equal(frontendFormatBloatSize(2048), '2 KB');
    assert.equal(frontendFormatBloatSize(2 * MB), '2.00 MB');

    // 2. Static source safety checks on public/js/bloat-inspector-panel.mjs
    const panelPath = path.join(ROOT_DIR, 'public/js/bloat-inspector-panel.mjs');
    const backendPath = path.join(ROOT_DIR, 'modules/bloat-inspector.mjs');
    const htmlPath = path.join(ROOT_DIR, 'public/index.html');
    const cssPath = path.join(ROOT_DIR, 'public/css/optimizer.css');
    const mainPath = path.join(ROOT_DIR, 'public/js/main.mjs');

    const panelSrc = fs.readFileSync(panelPath, 'utf8');
    const backendSrc = fs.readFileSync(backendPath, 'utf8');
    const htmlSrc = fs.readFileSync(htmlPath, 'utf8');
    const cssSrc = fs.readFileSync(cssPath, 'utf8');
    const mainSrc = fs.readFileSync(mainPath, 'utf8');

    for (const [label, src] of [['bloat-inspector.mjs', backendSrc], ['bloat-inspector-panel.mjs', panelSrc]]) {
        assert.ok(src.startsWith('// @ts-check'), `${label} must start with // @ts-check`);
        assert.ok(src.includes('PolyForm Strict License 1.0.0'), `${label} must include PolyForm Strict License 1.0.0 header`);
        assert.equal(/\beval\s*\(|new\s+Function\s*\(/.test(src), false, `${label} must not use eval or new Function`);
        assert.equal(src.includes('document.documentElement.style'), false, `${label} must not mutate document.documentElement.style`);
    }
    assert.equal(panelSrc.includes('classifyBrowserLocalClient'), false, 'P60: bloat-inspector-panel.mjs must not reference classifyBrowserLocalClient');
    assert.equal(/from\s+['"][^'"]*modules\//.test(panelSrc), false, 'Frontend panel must never import from modules/*');

    assert.ok(htmlSrc.includes('id="bloatInspectorCard"'), 'public/index.html must include #bloatInspectorCard');
    assert.ok(htmlSrc.includes('id="bloatInspectorBody"'), 'public/index.html must include #bloatInspectorBody');
    assert.ok(mainSrc.includes('.bloat-clean-btn'), 'public/js/main.mjs must include .bloat-clean-btn in BUSY_BUTTON_SELECTOR');
    assert.ok(mainSrc.includes("$('serverRamWarn').className = 'alert alert-amber hidden ui-s81';"), 'P193 literal line must remain intact');

    const bloatCssIdx = cssSrc.indexOf('/* Visual Bloat & Heavy Culprit Inspector */');
    assert.ok(bloatCssIdx > 0, 'optimizer.css must include Bloat Inspector rules');
    const bloatCss = cssSrc.slice(bloatCssIdx);
    assert.equal(/backdrop-filter/i.test(bloatCss), false, 'Bloat Inspector CSS must not use backdrop-filter');
    assert.equal(/transition\s*:\s*all\b/i.test(bloatCss), false, 'Bloat Inspector CSS must not use transition: all');

    // 3. Panel render & 1-click safe cleanup flow with lightweight DOM mock
    const cardEl = createMockEl();
    const bodyEl = createMockEl();
    const badgeEl = createMockEl();
    const posted = [];
    const toasts = [];
    let reRenderedScan = null;

    const panel = createBloatInspectorPanel({
        $: (id) => ({ bloatInspectorCard: cardEl, bloatInspectorBody: bodyEl, bloatSummaryBadge: badgeEl }[id] || null),
        state: { system: { isAndroid: false }, scan: null, backups: [], permanentBackups: [], browserAudit: null, browserProbe: null, toolVersion: '15.4.0', isBusy: false },
        browseState: { currentDir: '', parentDir: null },
        renderScanReport: (s) => { reRenderedScan = s; },
        runScan: async () => {},
        setBusyLock: () => {},
        runWithBusy: async (fn) => fn(),
        postMutation: async (url, payload) => {
            posted.push({ url, payload });
            return { ok: true, results: [{ id: 'opt_clear_char_cache', message: 'Đã dọn cache thành công' }], updatedScan: { ok: true, bloatReport: buildBloatReport({}) } };
        },
        showConfirm: async () => true,
        showToast: (msg, variant) => toasts.push({ msg, variant }),
        getApplyOptions: () => ({ forceOverwrite: true }),
    });

    const sampleReport = buildBloatReport({
        charCacheStats: { count: 5, totalBytes: 12 * MB, totalMB: 12 },
        backupsStats: { count: 4, totalBytes: 30 * MB, totalMB: 30 },
    });
    panel.render({
        ok: true,
        stPath: 'X:\\MockST',
        userHandle: 'default-user',
        stRunning: false,
        config: { port: 8000 },
        bloatReport: sampleReport,
    });
    assert.equal(cardEl.classList.contains('hidden'), false);
    assert.ok(bodyEl.innerHTML.includes('data-check-id="opt_clear_char_cache"'));
    assert.ok(bodyEl.innerHTML.includes('Khóa bảo vệ 100% backup &amp; chat'));
    assert.equal(bodyEl.innerHTML.includes('data-check-id="opt_prune_backups"'), false, 'Backups must NEVER have a cleanup button');

    // Simulate 1-click cleanup dispatch
    const clickHandler = bodyEl._listeners.get('click');
    assert.equal(typeof clickHandler, 'function');
    const fakeBtn = {
        dataset: { checkId: 'opt_clear_char_cache', bloatId: 'char_disk_cache' },
        innerHTML: 'Dọn cache ngay',
        isConnected: false,
        closest: (sel) => (sel.includes('.bloat-clean-btn') ? fakeBtn : null),
    };
    clickHandler({ target: fakeBtn });
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(posted.length, 1);
    assert.equal(posted[0].url, '/api/apply');
    assert.deepEqual(posted[0].payload.selectedIds, ['opt_clear_char_cache']);
    assert.ok(reRenderedScan, 'Updated scan must be re-rendered after 1-click cleanup');
    assert.equal(toasts[0]?.variant, 'success');

    // 4. HTTP server serves /js/bloat-inspector-panel.mjs with 200
    const server = createOptimizerServer({
        appRootDir: ROOT_DIR,
        publicDir: path.join(ROOT_DIR, 'public'),
        logger: createNoopLogger(),
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    try {
        const res = await fetch(`http://127.0.0.1:${addr.port}/js/bloat-inspector-panel.mjs`);
        assert.equal(res.status, 200);
        assert.ok((res.headers.get('content-type') || '').includes('application/javascript'));
        const body = await res.text();
        assert.ok(body.includes('createBloatInspectorPanel'));
    } finally {
        await new Promise((resolve) => server.close(resolve));
    }
});

test('v15.4 Bloat Inspector regressions: runWithBusy render leaves .bloat-clean-btn enabled after unlock & bare root paths are stripped', () => {
    // 1. Simulate main.mjs runScan() -> runWithBusy(): state.isBusy = true -> panel.render(scan) -> setBusyLock(true) -> setBusyLock(false)
    const cardEl = createMockEl();
    const bodyEl = createMockEl();
    const badgeEl = createMockEl();
    const state = {
        system: { isAndroid: false },
        scan: null,
        backups: [],
        permanentBackups: [],
        browserAudit: null,
        browserProbe: null,
        toolVersion: '15.4.0',
        isBusy: true,
    };

    const panel = createBloatInspectorPanel({
        $: (id) => ({ bloatInspectorCard: cardEl, bloatInspectorBody: bodyEl, bloatSummaryBadge: badgeEl }[id] || null),
        state,
        browseState: { currentDir: '', parentDir: null },
        renderScanReport: () => {},
        runScan: async () => {},
        setBusyLock: () => {},
        runWithBusy: async (fn) => fn(),
        postMutation: async () => ({ ok: true, status: 200 }),
    });

    const report = buildBloatReport({
        charCacheStats: { count: 3, totalBytes: 8 * MB, totalMB: 8 },
    });
    panel.render({
        ok: true,
        stPath: 'X:\\MockST',
        userHandle: 'default-user',
        stRunning: false,
        config: { port: 8000 },
        bloatReport: report,
    });

    const btnTagMatch = bodyEl.innerHTML.match(/<button\b[^>]*class="[^"]*bloat-clean-btn[^"]*"[^>]*>/);
    assert.ok(btnTagMatch, 'Must render a .bloat-clean-btn button');
    const renderedDisabled = /\bdisabled\b/.test(btnTagMatch[0]);
    assert.equal(renderedDisabled, false, 'renderCleanableList must NOT bake disabled attribute while state.isBusy === true');

    // Replay exact main.mjs setBusyLock(true) -> setBusyLock(false) prevDisabled lifecycle
    const cleanBtn = { disabled: renderedDisabled, dataset: {} };
    const setBusyLockSim = (busy) => {
        if (busy) {
            if (cleanBtn.dataset.prevDisabled === undefined) {
                cleanBtn.dataset.prevDisabled = cleanBtn.disabled ? '1' : '0';
            }
            cleanBtn.disabled = true;
            return;
        }
        if (cleanBtn.dataset.prevDisabled !== undefined) {
            cleanBtn.disabled = cleanBtn.dataset.prevDisabled === '1';
            delete cleanBtn.dataset.prevDisabled;
        }
    };

    setBusyLockSim(true);
    assert.equal(cleanBtn.disabled, true, 'Must be locked while busy');
    assert.equal(cleanBtn.dataset.prevDisabled, '0', 'prevDisabled must capture unlocked baseline');
    state.isBusy = false;
    setBusyLockSim(false);
    assert.equal(cleanBtn.disabled, false, '.bloat-clean-btn must return to disabled === false after runWithBusy finishes');

    // 2. Bare trailing-slash root prefixes in sanitizeLabel / sanitizeBasename
    const bareRootReport = buildBloatReport({
        settingsStats: {
            bloatedDisabledScripts: [
                { location: 'global', name: 'X:/', sizeMB: 1.5, hasMqzn: true },
                { location: 'global', name: 'Z:\\', sizeMB: 1.2, hasMqzn: true },
                { location: 'global', name: '/Users/', sizeMB: 1.1, hasMqzn: true },
                { location: 'global', name: '/home/', sizeMB: 1.0, hasMqzn: true },
                { location: 'global', name: 'Script (/Users/) and (Y:/)', sizeMB: 0.9, hasMqzn: true },
            ],
        },
        presetsStats: {
            bloatedPresets: [
                { file: 'X:/', fileMB: 3, mqznMB: 2 },
                { file: '/home/', fileMB: 2.5, mqznMB: 1.5 },
            ],
        },
    });
    const serializedBare = JSON.stringify(bareRootReport);
    assert.equal(ABS_PATH_LEAK_RE.test(serializedBare), false, `Bare root prefix leaked: ${serializedBare}`);
    assert.equal(/\b[XYZ]:/.test(serializedBare), false, `Bare drive prefix leaked: ${serializedBare}`);
});

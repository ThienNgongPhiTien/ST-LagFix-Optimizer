import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {
    mergeGpuPreferenceValue,
    parseRegistryGpuPreferencesOutput,
    classifyBrowserCompatibility,
    analyzeGpuLog,
    applyBrowserGpuPreference,
    rollbackBrowserGpuPreference,
    buildSmoothLauncherContent,
    auditBrowserEnvironment,
} from '../modules/browser-audit.mjs';
import { ROOT_DIR, createRng, randInt, pick, withMockStSandbox, withTempDir } from './helpers/mock-st-sandbox.mjs';

// ---------------------------------------------------------------------------
// Property 9 (v6.3.0): Browser/GPU compatibility classifier properties
// ---------------------------------------------------------------------------
test('P9 [v6.3.0 Browser/GPU classifier]: 150 random configs satisfy Critical/Warning/iGPU-only invariants', () => {
    const rng = createRng(0x12345678);
    const discretePool = [{ name: 'NVIDIA GeForce RTX 4060', isDiscrete: true }, { name: 'NVIDIA GeForce GTX 1060 6GB', isDiscrete: true }, { name: 'AMD Radeon RX 6700 XT', isDiscrete: true }];
    const igpuPool = [{ name: 'Intel(R) UHD Graphics 770', isDiscrete: false }, { name: 'Intel(R) HD Graphics 4600', isDiscrete: false }];
    const renderers = [
        'ANGLE (NVIDIA, NVIDIA GeForce RTX 4060 Direct3D11, D3D11)',
        'ANGLE (NVIDIA, NVIDIA GeForce GTX 1060 6GB Direct3D11, D3D11)',
        'ANGLE (Intel, Intel(R) HD Graphics 4600 Direct3D11, D3D11)',
        'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)',
        'Google SwiftShader',
        'Microsoft Basic Render Driver',
        '',
    ];

    for (let i = 0; i < 150; i++) {
        const hasDgpu = rng() > 0.4;
        const physicalGpus = hasDgpu ? [pick(rng, discretePool), pick(rng, igpuPool)] : [pick(rng, igpuPool)];
        const webglRenderer = pick(rng, renderers);
        const webglAvailable = rng() > 0.12;
        const auditData = {
            hardwareAccelerationEnabled: rng() > 0.2,
            sleepingTabsEnabled: rng() > 0.7,
            efficiencyMode: rng() > 0.75,
        };

        const out = classifyBrowserCompatibility({
            browserName: pick(rng, ['Microsoft Edge', 'Google Chrome', 'Brave', 'Mozilla Firefox', 'Safari']),
            osPlatform: pick(rng, ['win32', 'darwin', 'android']),
            physicalGpus,
            webglRenderer,
            webglAvailable,
            heapLimitMB: pick(rng, [512, 1024, 2048, 4096]),
            bitness: pick(rng, ['64', '32', null]),
            userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
            auditData,
        });

        assert.ok(['ok', 'warning', 'critical'].includes(out.status));
        assert.ok(out.findings.length >= 1);

        // Invariant: SwiftShader / Basic Render / disabled WebGL MUST always produce critical
        const isSoftware = !webglAvailable || /SwiftShader|Microsoft Basic Render/i.test(webglRenderer);
        if (isSoftware) {
            assert.equal(out.status, 'critical', `Expected critical for software/no-webgl: ${webglRenderer}`);
            assert.ok(out.findings.some(f => f.code === 'SOFTWARE_RENDERING'));
        }

        // Invariant: iGPU-only machine running Intel HD must NOT trigger DISCRETE_GPU_UNUSED
        if (!hasDgpu) {
            assert.equal(out.findings.some(f => f.code === 'DISCRETE_GPU_UNUSED'), false);
        }

        // Invariant: discrete GPU + Intel HD renderer (when WebGL works) MUST warn DISCRETE_GPU_UNUSED
        if (hasDgpu && webglAvailable && /Intel\(R\)\s*HD/i.test(webglRenderer)) {
            assert.ok(out.findings.some(f => f.code === 'DISCRETE_GPU_UNUSED'));
        }
    }

    // Single heap metric alone must not declare 32-bit definitively
    const singleSignal = classifyBrowserCompatibility({
        browserName: 'Google Chrome',
        physicalGpus: [{ name: 'Intel(R) UHD Graphics', isDiscrete: false }],
        webglRenderer: 'ANGLE (Intel, Intel(R) UHD Graphics Direct3D11, D3D11)',
        webglAvailable: true,
        heapLimitMB: 1024,
        bitness: null,
        userAgent: '',
    });
    assert.equal(/\b32-bit\b/i.test(singleSignal.bitnessEstimate), false);
});

// ---------------------------------------------------------------------------
// Property 10 (v6.3.0): chrome://gpu / edge://gpu Analyzer on GPU report fixture + mutations
// ---------------------------------------------------------------------------
test('P10 [v6.3.0 GPU Log Analyzer]: Parses Edge 159 GTX 1060 log fixture accurately & handles edge cases', () => {
    const sampleGpuReport = `Graphics Feature Status
===========================
*   Canvas: Hardware accelerated
*   Direct Rendering Display Compositor: disabled
*   Compositing: Hardware accelerated
*   Multiple Raster Threads: Enabled
*   OpenGL: Enabled
*   Rasterization: Hardware accelerated
*   Raw Draw: Disabled
*   Skia Graphite: Enabled
*   TreesInViz: Disabled
*   Video Decode: Hardware accelerated
*   Video Encode: Hardware accelerated
*   Vulkan: Disabled
*   WebGL: Hardware accelerated
*   WebGL2: Hardware accelerated
*   WebGPU: Hardware accelerated
*   WebNN: Disabled

Driver Bug Workarounds
======================
*   clear_uniforms_before_first_use
*   disable_graphite_d3d11_delay_flush
*   exit_on_context_lost

Version Information
===================
Data exported   : 2026-12-12T16:56:01.559Z
Chrome version  : Chrome/145.0.0.0 Edg/159.0.4402.55
Operating system: Windows NT 10.0.19045
Driver Information
==================
Initialization time   : 94
In-process GPU        : false
Gpu0                  : VENDOR= 0x10de, DEVICE=0x1c03, SUBSYS=0x85ae1043, REV=161, LUID={0,76268}, DRIVER_VENDOR=NVIDIA, DRIVER_VERSION=32.0.15.6094, NVIDIA GeForce GTX 1060 6GB *ACTIVE*
Gpu1                  : VENDOR= 0x8086, DEVICE=0x0412, ACTIVE=false
GL_RENDERER           : ANGLE (NVIDIA, NVIDIA GeForce GTX 1060 6GB (0x00001C03) Direct3D11 vs_5_0 ps_5_0, D3D11-32.0.15.6094)
Skia Backend          : GraphiteDawnD3D11
GPU process crash count : 0
Log Messages`;
    const rep = analyzeGpuLog(sampleGpuReport);
    assert.equal(rep.ok, true);
    assert.equal(rep.looksLikeGpuReport, true);
    assert.equal(rep.summary.chromeVersion, 'Chrome/145.0.0.0 Edg/159.0.4402.55');
    assert.equal(rep.summary.skiaBackend, 'GraphiteDawnD3D11');
    assert.equal(rep.summary.crashCount, 0);
    assert.ok(rep.summary.activeGpu?.raw.includes('GTX 1060 6GB'));

    // Critical invariant from Section VI: disable_graphite_d3d11_delay_flush is a workaround advisory, NEVER critical error
    const graphiteFinding = rep.findings.find(f => f.what.includes('disable_graphite_d3d11_delay_flush'));
    assert.ok(graphiteFinding, 'Expected finding for disable_graphite_d3d11_delay_flush');
    assert.equal(graphiteFinding.severity, 'warning');
    for (const f of rep.findings) {
        assert.ok(f.what && f.cause && f.severity && f.affectsSillyTavern && f.howToFix && f.howToVerify);
    }

    // Edge cases: empty, garbage, software-only, crash count = 4
    assert.equal(analyzeGpuLog('').ok, false);
    assert.equal(analyzeGpuLog('random garbage text without sections').looksLikeGpuReport, false);

    const swRep = analyzeGpuLog(`Graphics Feature Status
* Canvas: Software only, hardware acceleration unavailable
* WebGL: Disabled
Driver Information
GL_RENDERER: Google SwiftShader
GPU process crash count: 4
`);
    assert.ok(swRep.findings.some(f => f.severity === 'critical' && /Software Rendering/i.test(f.what)));
    assert.ok(swRep.findings.some(f => f.severity === 'critical' && /crash 4/i.test(f.what)));
});

// ---------------------------------------------------------------------------
// Property 11 (v6.3.0): Registry UserGpuPreferences merge & round-trip rollback (in-memory mock!)
// ---------------------------------------------------------------------------
test('P11 [v6.3.0 Registry Backup/Rollback Invariant]: 200 random REG_SZ round-trips satisfy rollback(apply(S)) === S', async () => {
    const rng = createRng(0xDEAD2026);
    const tokensPool = ['AppStatus=4096', 'AppStatus=0', 'AutoSelect=1', 'FooBar=xyz'];
    const tmpBackupRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'st-pbt-reg-'));
    const exePath = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

    try {
        for (let i = 0; i < 200; i++) {
            const existedBefore = rng() > 0.35;
            let initialVal = null;
            if (existedBefore) {
                const toks = [];
                if (rng() > 0.5) toks.push(`GpuPreference=${randInt(rng, 0, 2)}`);
                const extraCount = randInt(rng, 0, 3);
                for (let k = 0; k < extraCount; k++) toks.push(pick(rng, tokensPool));
                initialVal = toks.length ? `${toks.join(';')};` : 'AppStatus=4096;';
            }

            // Pure merge invariant: preserves all non-GpuPreference tokens & sets GpuPreference=2
            const merged = mergeGpuPreferenceValue(initialVal, 2);
            assert.ok(merged.includes('GpuPreference=2;'), `Merged missing GpuPreference=2;: ${merged}`);
            if (initialVal) {
                for (const t of initialVal.split(';').map(s => s.trim()).filter(Boolean)) {
                    if (!/^GpuPreference=/i.test(t)) {
                        assert.ok(merged.includes(`${t};`), `Lost token "${t}" in "${merged}"`);
                    }
                }
            }

            // In-memory Registry mock so we NEVER write to real HKCU during tests
            const mockReg = { [exePath]: existedBefore ? initialVal : undefined };
            const mockRunner = async (args) => {
                const sub = args[0];
                if (sub === 'query') {
                    const cur = mockReg[args[3]];
                    if (cur === undefined) throw new Error('unable to find');
                    return { stdout: `\r\nHKEY_CURRENT_USER\\Software\\Microsoft\\DirectX\\UserGpuPreferences\r\n    ${args[3]}    REG_SZ    ${cur}\r\n`, stderr: '' };
                }
                if (sub === 'add') {
                    mockReg[args[3]] = args[7];
                    return { stdout: 'The operation completed successfully.', stderr: '' };
                }
                if (sub === 'delete') {
                    delete mockReg[args[3]];
                    return { stdout: 'The operation completed successfully.', stderr: '' };
                }
                throw new Error('unexpected reg arg: ' + sub);
            };

            const appRes = await applyBrowserGpuPreference(
                { exePath, browserName: 'Google Chrome', preference: 2, appRootDir: tmpBackupRoot },
                { platform: 'win32', skipExeExistsCheck: true, regRunner: mockRunner },
            );
            assert.equal(appRes.ok, true);
            assert.ok(mockReg[exePath].includes('GpuPreference=2;'));

            const rbRes = await rollbackBrowserGpuPreference(
                { backupId: appRes.backupId, appRootDir: tmpBackupRoot },
                { platform: 'win32', regRunner: mockRunner },
            );
            assert.equal(rbRes.ok, true);
            if (existedBefore) {
                assert.equal(mockReg[exePath], initialVal, 'Rollback must restore exact previous REG_SZ');
            } else {
                assert.equal(mockReg[exePath], undefined, 'Rollback must delete key if it did not exist before');
            }
        }
    } finally {
        fs.rmSync(tmpBackupRoot, { recursive: true, force: true });
    }
});

// ---------------------------------------------------------------------------
// Property 12 (Privacy & Cross-Platform Invariants)
// ---------------------------------------------------------------------------
test('P12 [Privacy & Cross-Platform]: browser-audit never accesses private browser DBs & works on macOS/Android', async () => {
    const src = fs.readFileSync(path.join(ROOT_DIR, 'modules/browser-audit.mjs'), 'utf8');
    const forbidden = ['Login Data', 'Web Data', 'Local Extension Settings', 'AccountTracker', 'BrowsingHistory', 'Cookies'];
    for (const term of forbidden) {
        assert.equal(src.includes(term), false, `Forbidden private term "${term}" found in browser-audit.mjs`);
    }

    let regCalled = false;
    const guardRunner = async () => { regCalled = true; throw new Error('Should not run reg on Android/macOS'); };

    const androidAudit = await auditBrowserEnvironment({ isAndroid: true, platform: 'linux' }, '', { regRunner: guardRunner });
    assert.equal(androidAudit.ok, true);
    assert.equal(androidAudit.platform, 'android');
    assert.equal(androidAudit.registrySupported, false);
    assert.equal(regCalled, false);

    const macAudit = await auditBrowserEnvironment({ isAndroid: false, platform: 'darwin' }, '', { regRunner: guardRunner, existsSync: () => false });
    assert.equal(macAudit.ok, true);
    assert.equal(macAudit.platform, 'darwin');
    assert.equal(macAudit.registrySupported, false);
    assert.equal(regCalled, false);

    // Launcher allowlist invariant: arbitrary unknown flags are stripped
    const winBat = buildSmoothLauncherContent({
        platform: 'win32',
        browserExe: 'C:\\Edge\\msedge.exe',
        port: 8000,
        flags: ['--disable-features=SkiaGraphite', '--evil-unverified-flag', '--disable-gpu'],
    });
    assert.deepEqual(winBat.appliedFlags, ['--disable-features=SkiaGraphite']);
    assert.equal(winBat.fileName, 'Mo-ST-Web-Muot.bat');

    const macCmd = buildSmoothLauncherContent({ platform: 'darwin', browserExe: '', port: 8000, flags: ['--disable-smooth-scrolling'] });
    assert.equal(macCmd.fileName, 'Mo-ST-Web-Muot.command');
    assert.deepEqual(macCmd.appliedFlags, ['--disable-smooth-scrolling']);

    // Registry parser handles sample strings safely
    const parsed = parseRegistryGpuPreferencesOutput('    C:\\App\\app.exe    REG_SZ    AppStatus=4096;GpuPreference=2;\n');
    assert.equal(parsed['c:\\app\\app.exe'].gpuPreference, 2);
});

// ---------------------------------------------------------------------------
// Property 76 (v9.1.1): Linux Launcher, BrowserExe Sanitization & Failed Reg Backup Safety
// ---------------------------------------------------------------------------
test('P76 [v9.1.1 BrowserAudit Linux & Reg Failure Safety]: generates .sh on Linux, strips shell metacharacters, and skips backup if reg add fails', async () => {
    const linuxSh = buildSmoothLauncherContent({
        platform: 'linux',
        browserExe: 'google-chrome"; rm -rf / #',
        port: 8005,
        flags: ['--disable-smooth-scrolling'],
    });
    assert.equal(linuxSh.fileName, 'Mo-ST-Web-Muot.sh');
    assert.equal(linuxSh.eol, '\n');
    assert.equal(linuxSh.content.includes(';'), false);
    assert.ok(linuxSh.content.includes('http://127.0.0.1:8005'));

    const tmpAppDir = fs.mkdtempSync(path.join(os.tmpdir(), 'st-p76-reg-fail-'));
    try {
        await assert.rejects(
            () => applyBrowserGpuPreference(
                { exePath: 'C:\\Edge\\msedge.exe', browserName: 'Edge', preference: 2, appRootDir: tmpAppDir },
                {
                    platform: 'win32',
                    skipExeExistsCheck: true,
                    regRunner: async (args) => {
                        if (args[0] === 'query') throw new Error('not found');
                        throw new Error('Access is denied.');
                    },
                },
            ),
            /Access is denied/,
        );
        const histPath = path.join(tmpAppDir, '_st_optimizer_backups', 'gpu-preference-backups.json');
        assert.equal(fs.existsSync(histPath), false, 'Failed registry update must never leave a phantom backup record');
    } finally {
        fs.rmSync(tmpAppDir, { recursive: true, force: true });
    }
});

test('D3b: Linux browser audit uses Linux definitions, nodeAdvice respects hasNativeZstd, df uses -Pk, scan cache cleans tmp', async () => {
    const { computeRecommendations } = await import('../modules/system-info.mjs');
    const linuxAudit = await auditBrowserEnvironment(
        { platform: 'linux', isAndroid: false },
        '',
        { existsSync: (p) => p === '/usr/bin/google-chrome' },
    );
    assert.equal(linuxAudit.platform, 'linux');
    assert.equal(linuxAudit.registrySupported, false);
    assert.equal(linuxAudit.browsers.length, 1);
    assert.equal(linuxAudit.browsers[0].name, 'Google Chrome');
    assert.equal(linuxAudit.browsers[0].exePath, '/usr/bin/google-chrome');

    const recNoZstd = computeRecommendations({
        platform: 'linux',
        isAndroid: false,
        ram: { totalGB: 16 },
        cpu: { threads: 8 },
        disks: [],
        gpus: [],
        node: { version: 'v22.14.0', hasNativeCrc32: true, hasNativeZstd: false },
    });
    assert.equal(recNoZstd.nodeAdvice.includes('Zstandard (zstd)'), false);

    const sysInfoSrc = fs.readFileSync(path.join(ROOT_DIR, 'modules/system-info.mjs'), 'utf8');
    assert.ok(sysInfoSrc.includes("runCmdText('df', ['-Pk', p.target])"));
    const scannerSrc = fs.readFileSync(path.join(ROOT_DIR, 'modules/scanner.mjs'), 'utf8');
    assert.ok(scannerSrc.includes('if (tmp) await fs.promises.unlink(tmp).catch(() => {});'));
});

// @ts-check
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { PATCH_ANCHOR_MARKERS } from '../modules/shared-constants.mjs';
import * as serverRamPolicy from '../modules/server-ram-policy.mjs';
import { inspectCorePatches } from '../modules/core-patch-inspector.mjs';
import { applyConfigAndSettingsPatches } from '../modules/patches/config-and-settings.mjs';
import * as serverPlugin from '../templates/st-v10-server-plugin.mjs';
import { ROOT_DIR, withMockStSandbox, withTempDir } from './helpers/mock-st-sandbox.mjs';

function assertValidQuickEditBatScript(label, content, expectedLines) {
    assert.equal(expectedLines.length, 1, `${label} expects a single QuickEdit guard line`);
    const lines = content.split(/\r?\n/);
    const pushdIdx = lines.findIndex((line) => line.trim().toLowerCase() === 'pushd "%~dp0"');
    assert.ok(pushdIdx >= 0, `${label} must contain pushd "%~dp0"`);
    assert.equal(lines[pushdIdx + 1], expectedLines[0], `${label} must place exact QuickEdit PowerShell guard right after pushd`);
    assert.equal(content.includes('ST_LAGFIX_QUICKEDIT_DISABLED'), false, `${label} must not emit obsolete ST_LAGFIX_QUICKEDIT_DISABLED line`);

    const psLine = lines[pushdIdx + 1];
    assert.ok(psLine.includes('ST_LAGFIX_KEEP_QUICKEDIT'), `${label} must honor ST_LAGFIX_KEEP_QUICKEDIT opt-out`);
    assert.equal(/^\s*if\b[^"]*?\(/i.test(psLine), false, `${label} must not wrap QuickEdit PowerShell line in outer if (...) parens`);

    const cmdMatch = psLine.match(/-Command\s+"([^"]*)"\s*>nul\s*2>&1$/);
    assert.ok(cmdMatch, `${label} must pass QuickEdit one-liner inside -Command "..." with >nul 2>&1`);
    const inner = cmdMatch[1];
    assert.equal(inner.includes('"'), false, `${label} must have zero inner double quotes inside -Command "..."`);
    assert.equal(inner.includes('%'), false, `${label} must have zero % inside -Command "..."`);
    assert.equal(inner.includes('!'), false, `${label} must have zero ! inside -Command "..."`);
    assert.equal(/Add-Type|csc\.exe/i.test(inner), false, `${label} must not invoke Add-Type or csc.exe`);
}

test('V14.3.1-QE1: WIN32_DISABLE_QUICKEDIT_PS sets PreserveSig on all 3 P/Invoke methods & all Windows .bat launchers embed exact guard line', () => {
    assert.equal(PATCH_ANCHOR_MARKERS.LAUNCHER_QUICKEDIT_GUARD, 'ST_LAGFIX_KEEP_QUICKEDIT');

    const ps = /** @type {any} */ (serverRamPolicy).WIN32_DISABLE_QUICKEDIT_PS;
    const batLines = /** @type {any} */ (serverRamPolicy).WIN32_DISABLE_QUICKEDIT_BAT_LINES;

    assert.equal(typeof ps, 'string');
    assert.ok(ps.length > 0);
    assert.equal(ps.includes('\n') || ps.includes('\r'), false, 'WIN32_DISABLE_QUICKEDIT_PS must be a single line');
    assert.equal(ps.includes('"'), false, 'WIN32_DISABLE_QUICKEDIT_PS must contain zero double quotes');
    assert.equal(ps.includes('%'), false, 'WIN32_DISABLE_QUICKEDIT_PS must contain zero %');
    assert.equal(ps.includes('!'), false, 'WIN32_DISABLE_QUICKEDIT_PS must contain zero !');
    assert.equal(/Add-Type|csc\.exe/i.test(ps), false, 'WIN32_DISABLE_QUICKEDIT_PS must never use Add-Type or csc.exe');
    assert.ok(ps.includes('[AppDomain]::CurrentDomain.DefineDynamicAssembly('), 'must use DefineDynamicAssembly');
    assert.ok(ps.includes('DefinePInvokeMethod'), 'must use DefinePInvokeMethod');
    assert.ok(ps.includes('kernel32.dll'), 'must target kernel32.dll');
    assert.ok(ps.includes('-10'), 'must use STD_INPUT_HANDLE (-10)');
    assert.ok(ps.includes('(($m -band -bnot 64) -bor 128)'), 'must clear ENABLE_QUICK_EDIT_MODE (64) and set ENABLE_EXTENDED_FLAGS (128)');
    assert.ok(ps.includes('[Reflection.MethodImplAttributes]::PreserveSig'), 'must reference MethodImplAttributes.PreserveSig');

    const psFlagVarMatch = ps.match(/(\$\w+)=\[Reflection\.MethodImplAttributes\]::PreserveSig;/);
    const preserveSigToken = psFlagVarMatch
        ? psFlagVarMatch[1].replace('$', '\\$')
        : '\\[Reflection\\.MethodImplAttributes\\]::PreserveSig';
    for (const apiName of ['GetStdHandle', 'GetConsoleMode', 'SetConsoleMode']) {
        const defMatch = ps.match(new RegExp(`(\\$\\w+)=\\$a\\.DefinePInvokeMethod\\('${apiName}','kernel32\\.dll',[^;]+\\);`));
        assert.ok(defMatch, `must capture MethodBuilder for ${apiName}`);
        const varName = defMatch[1].replace('$', '\\$');
        assert.match(
            ps,
            new RegExp(`${varName}\\.SetImplementationFlags\\(${varName}\\.GetMethodImplementationFlags\\(\\)\\s*-bor\\s*${preserveSigToken}\\)`),
            `must call SetImplementationFlags with PreserveSig for ${apiName}`,
        );
    }

    assert.equal(Array.isArray(batLines), true);
    assert.equal(batLines.length, 1);
    assert.equal(
        batLines[0],
        `if /i not "%ST_LAGFIX_KEEP_QUICKEDIT%"=="1" powershell -NoProfile -NonInteractive -Command "${ps}" >nul 2>&1`,
    );

    const startFastBat = serverRamPolicy.buildStartFastNodeBat(8, 4096, { totalRamGB: 16 });
    const startBunBat = serverRamPolicy.buildStartBunBat(8, 4096);
    const updateSafeBat = serverRamPolicy.buildUpdateStSafeBat();
    const optimizerBat = fs.readFileSync(path.join(ROOT_DIR, 'Chay-ST-Optimizer.bat'), 'utf8');
    const bugHunterBat = fs.readFileSync(path.join(ROOT_DIR, 'Chay-San-Bug.bat'), 'utf8');

    assertValidQuickEditBatScript('Start-Fast-Node.bat', startFastBat, batLines);
    assertValidQuickEditBatScript('Start-Bun.bat', startBunBat, batLines);
    assertValidQuickEditBatScript('Update-ST-Safe.bat', updateSafeBat, batLines);
    assertValidQuickEditBatScript('Chay-ST-Optimizer.bat', optimizerBat, batLines);
    assertValidQuickEditBatScript('Chay-San-Bug.bat', bugHunterBat, batLines);

    assert.equal(/(?<!\r)\n/.test(optimizerBat), false, 'Chay-ST-Optimizer.bat must preserve CRLF line endings');
    assert.equal(/(?<!\r)\n/.test(bugHunterBat), false, 'Chay-San-Bug.bat must preserve CRLF line endings');

    assert.match(startFastBat, /QuickEdit/i, 'Start-Fast-Node.bat echo should mention QuickEdit auto-protection');
    assert.match(startBunBat, /QuickEdit/i, 'Start-Bun.bat echo should mention QuickEdit auto-protection');

    const startFastSh = serverRamPolicy.buildStartFastSh(4096, 8, { isMac: false, isAndroid: false });
    const startBunSh = serverRamPolicy.buildStartBunSh(8, 4096, { isMac: false });
    assert.equal(startFastSh.includes('ST_LAGFIX_KEEP_QUICKEDIT'), false, 'Unix start-fast.sh must not emit Windows QuickEdit guard');
    assert.equal(startBunSh.includes('ST_LAGFIX_KEEP_QUICKEDIT'), false, 'Unix start-bun.sh must not emit Windows QuickEdit guard');
});

test('V14.3.1-QE2: Real Windows cmd.exe & unguarded PowerShell probe verify exit 0, PreserveSig flags, and non-zero GetStdHandle(-10)', {
    skip: process.platform !== 'win32',
}, async () => {
    const ps = /** @type {any} */ (serverRamPolicy).WIN32_DISABLE_QUICKEDIT_PS;
    const batLines = /** @type {any} */ (serverRamPolicy).WIN32_DISABLE_QUICKEDIT_BAT_LINES;
    assert.equal(Array.isArray(batLines), true);

    await withTempDir('st-qe-cmd-', async (dir) => {
        const batPath = path.join(dir, 'smoke-quickedit.bat');
        const script = [
            '@echo off',
            ...batLines,
            'echo OK_BATCH',
        ].join('\r\n') + '\r\n';
        fs.writeFileSync(batPath, script, 'utf8');

        const baseEnv = { ...process.env };
        delete baseEnv.ST_LAGFIX_KEEP_QUICKEDIT;

        const runDefault = spawnSync('cmd.exe', ['/d', '/c', batPath], {
            encoding: 'utf8',
            env: baseEnv,
            windowsHide: true,
        });
        assert.equal(runDefault.status, 0, `cmd.exe failed: stderr=${runDefault.stderr}`);
        assert.equal(runDefault.stderr, '');
        assert.ok(runDefault.stdout.includes('OK_BATCH'), `expected OK_BATCH in stdout, got: ${runDefault.stdout}`);

        const runOptOut = spawnSync('cmd.exe', ['/d', '/c', batPath], {
            encoding: 'utf8',
            env: { ...baseEnv, ST_LAGFIX_KEEP_QUICKEDIT: '1' },
            windowsHide: true,
        });
        assert.equal(runOptOut.status, 0, `cmd.exe opt-out failed: stderr=${runOptOut.stderr}`);
        assert.equal(runOptOut.stderr, '');
        assert.ok(runOptOut.stdout.includes('OK_BATCH'), `expected OK_BATCH in opt-out stdout, got: ${runOptOut.stdout}`);
    });

    const createTypeToken = '$t=$a.CreateType();';
    const createTypeIdx = ps.indexOf(createTypeToken);
    assert.ok(ps.startsWith('try{') && createTypeIdx > 4, 'WIN32_DISABLE_QUICKEDIT_PS must start with try{ and include $t=$a.CreateType();');
    const typeDefPrefix = ps.slice('try{'.length, createTypeIdx + createTypeToken.length);

    const probeScript = [
        "$ErrorActionPreference='Stop'",
        typeDefPrefix,
        "foreach($name in @('GetStdHandle','GetConsoleMode','SetConsoleMode')){",
        '  $flags = $t.GetMethod($name).GetMethodImplementationFlags()',
        '  Write-Output ("METHOD:" + $name + "=" + $flags)',
        '}',
        '$h = $t::GetStdHandle(-10)',
        'if ($h -eq [IntPtr]::Zero) { throw "GetStdHandle(-10) returned Zero" }',
        'Write-Output ("HANDLE:" + $h.ToInt64())',
    ].join('\n');

    const probe = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', probeScript], {
        encoding: 'utf8',
        windowsHide: true,
    });
    assert.equal(probe.status, 0, `PowerShell P/Invoke probe failed (exit ${probe.status}): stdout=${probe.stdout} stderr=${probe.stderr}`);
    assert.equal(probe.stderr, '', `PowerShell P/Invoke probe wrote to stderr: ${probe.stderr}`);

    for (const name of ['GetStdHandle', 'GetConsoleMode', 'SetConsoleMode']) {
        assert.match(
            probe.stdout,
            new RegExp(`^METHOD:${name}=.*PreserveSig`, 'm'),
            `${name} must report PreserveSig in GetMethodImplementationFlags(); stdout:\n${probe.stdout}`,
        );
    }
    const handleMatch = probe.stdout.match(/^HANDLE:(-?\d+)$/m);
    assert.ok(handleMatch, `expected HANDLE:<int64> in probe stdout:\n${probe.stdout}`);
    assert.notEqual(BigInt(handleMatch[1]), 0n, 'GetStdHandle(-10) must return a non-zero handle');
});

test('V14.3.1-QE3: inspectCorePatches & config-and-settings flag legacy Windows .bat launchers and upgrade cleanly without affecting Unix/macOS/Android', async () => {
    await withMockStSandbox({ prefix: 'st-qe-upgrade-' }, async (sb) => {
        const legacyFastBat = [
            '@echo off',
            'pushd "%~dp0"',
            'set NODE_ENV=production',
            'set UV_THREADPOOL_SIZE=8',
            'set NODE_OPTIONS=--max-old-space-size=4096 --max-semi-space-size=64',
            'set ST_SERVER_RAM_BUDGET_MB=4096',
            'set "NODE_COMPILE_CACHE=%~dp0data\\_cache\\v8_compile_cache"',
            'node server.js %*',
        ].join('\r\n') + '\r\n';
        const legacyBunBat = [
            '@echo off',
            'pushd "%~dp0"',
            'set NODE_ENV=production',
            'set UV_THREADPOOL_SIZE=8',
            'set ST_SERVER_RAM_BUDGET_MB=4096',
            'set BUN_JSC_gcMaxHeapSize=4294967296',
            'bun server.js %*',
        ].join('\r\n') + '\r\n';
        const legacyUpdateBat = '@echo off\r\npushd "%~dp0"\r\ngit pull --ff-only\r\n';

        sb.write('Start-Fast-Node.bat', legacyFastBat);
        sb.write('Start-Bun.bat', legacyBunBat);
        sb.write('Update-ST-Safe.bat', legacyUpdateBat);

        const beforeInsp = inspectCorePatches(sb.root, false, 'win32');
        assert.equal(beforeInsp.startFastStatus, 'needs_patch', 'legacy Windows Start-Fast-Node.bat without QuickEdit guard must be needs_patch');
        assert.equal(beforeInsp.startBunStatus, 'needs_patch', 'legacy Windows Start-Bun.bat without QuickEdit guard must be needs_patch');

        const backupCalls = { backedUp: /** @type {string[]} */ ([]), created: /** @type {string[]} */ ([]) };
        const fakeBackup = /** @type {any} */ ({
            backupFile(p) { backupCalls.backedUp.push(path.basename(p)); },
            recordCreated(p) { backupCalls.created.push(path.basename(p)); },
            moveToBackup() {},
        });
        /** @type {any[]} */
        const results = [];
        await applyConfigAndSettingsPatches({
            stPath: sb.root,
            configPath: path.join(sb.root, 'config.yaml'),
            userDir: sb.userDir,
            settingsPath: path.join(sb.userDir, 'settings.json'),
            presetsDir: path.join(sb.userDir, 'OpenAI Settings'),
            charsDir: path.join(sb.userDir, 'characters'),
            worldsDir: path.join(sb.userDir, 'worlds'),
            selected: new Set(['create_start_fast', 'opt_create_start_bun']),
            backup: fakeBackup,
            results,
            options: { platform: 'win32', isAndroid: false, uvThreadpoolSize: 8, v8MaxOldSpaceMB: 4096, totalRamGB: 16 },
        });

        assert.equal(results.find((r) => r.id === 'create_start_fast')?.status, 'applied');
        assert.equal(results.find((r) => r.id === 'opt_create_start_bun')?.status, 'applied');
        assert.ok(sb.read('Start-Fast-Node.bat').includes('ST_LAGFIX_KEEP_QUICKEDIT'));
        assert.ok(sb.read('Update-ST-Safe.bat').includes('ST_LAGFIX_KEEP_QUICKEDIT'));
        assert.ok(sb.read('Start-Bun.bat').includes('ST_LAGFIX_KEEP_QUICKEDIT'));

        const afterInsp = inspectCorePatches(sb.root, false, 'win32');
        assert.equal(afterInsp.startFastStatus, 'already_applied');
        assert.equal(afterInsp.startBunStatus, 'already_applied');

        /** @type {any[]} */
        const rerunResults = [];
        await applyConfigAndSettingsPatches({
            stPath: sb.root,
            configPath: path.join(sb.root, 'config.yaml'),
            userDir: sb.userDir,
            settingsPath: path.join(sb.userDir, 'settings.json'),
            presetsDir: path.join(sb.userDir, 'OpenAI Settings'),
            charsDir: path.join(sb.userDir, 'characters'),
            worldsDir: path.join(sb.userDir, 'worlds'),
            selected: new Set(['create_start_fast', 'opt_create_start_bun']),
            backup: fakeBackup,
            results: rerunResults,
            options: { platform: 'win32', isAndroid: false, uvThreadpoolSize: 8, v8MaxOldSpaceMB: 4096, totalRamGB: 16 },
        });
        assert.equal(rerunResults.find((r) => r.id === 'create_start_fast')?.status, 'skipped');
        assert.equal(rerunResults.find((r) => r.id === 'opt_create_start_bun')?.status, 'skipped');

        // Fresh Start-Fast-Node.bat + stale Update-ST-Safe.bat must still refresh Update-ST-Safe.bat
        sb.write('Update-ST-Safe.bat', legacyUpdateBat);
        /** @type {any[]} */
        const safeOnlyResults = [];
        await applyConfigAndSettingsPatches({
            stPath: sb.root,
            configPath: path.join(sb.root, 'config.yaml'),
            userDir: sb.userDir,
            settingsPath: path.join(sb.userDir, 'settings.json'),
            presetsDir: path.join(sb.userDir, 'OpenAI Settings'),
            charsDir: path.join(sb.userDir, 'characters'),
            worldsDir: path.join(sb.userDir, 'worlds'),
            selected: new Set(['create_start_fast']),
            backup: fakeBackup,
            results: safeOnlyResults,
            options: { platform: 'win32', isAndroid: false, uvThreadpoolSize: 8, v8MaxOldSpaceMB: 4096, totalRamGB: 16 },
        });
        assert.equal(safeOnlyResults.find((r) => r.id === 'create_start_fast')?.status, 'applied');
        assert.ok(sb.read('Update-ST-Safe.bat').includes('ST_LAGFIX_KEEP_QUICKEDIT'));

        // Unix / macOS / Android launchers remain already_applied without Windows QuickEdit markers
        sb.write('start-fast.sh', serverRamPolicy.buildStartFastSh(4096, 8, { isMac: false, isAndroid: false, totalRamGB: 16 }));
        sb.write('start-bun.sh', serverRamPolicy.buildStartBunSh(8, 4096, { isMac: false }));
        const linuxInsp = inspectCorePatches(sb.root, false, 'linux');
        assert.equal(linuxInsp.startFastStatus, 'already_applied');
        assert.equal(linuxInsp.startBunStatus, 'already_applied');

        sb.write('start-fast.sh', serverRamPolicy.buildStartFastSh(4096, 8, { isMac: true, isAndroid: false, isCommand: false, totalRamGB: 16 }));
        sb.write('Start-Fast-Node.command', serverRamPolicy.buildStartFastSh(4096, 8, { isMac: true, isAndroid: false, isCommand: true, totalRamGB: 16 }));
        sb.write('start-bun.sh', serverRamPolicy.buildStartBunSh(8, 4096, { isMac: true, isCommand: false }));
        sb.write('Start-Bun.command', serverRamPolicy.buildStartBunSh(8, 4096, { isMac: true, isCommand: true }));
        const macInsp = inspectCorePatches(sb.root, false, 'darwin');
        assert.equal(macInsp.startFastStatus, 'already_applied');
        assert.equal(macInsp.startBunStatus, 'already_applied');

        sb.write('start-fast.sh', serverRamPolicy.buildStartFastSh(1024, 4, { isMac: false, isAndroid: true }));
        const androidInsp = inspectCorePatches(sb.root, true, 'android');
        assert.equal(androidInsp.startFastStatus, 'already_applied');
        assert.equal(androidInsp.startBunStatus, 'not_applicable');
    });
});

test('V14.3.1-QE4: server plugin preserves V14.1-5 security invariant (zero powershell references) and remains standalone', () => {
    const pluginSrc = fs.readFileSync(path.join(ROOT_DIR, 'templates/st-v10-server-plugin.mjs'), 'utf8');
    assert.equal(/from\s+['"][^'"]*modules\//.test(pluginSrc), false, 'st-v10-server-plugin.mjs must remain 100% standalone');
    assert.equal(
        /powershell|New-NetFirewallRule|writeFileSync\([^)]*config\.yaml/i.test(pluginSrc),
        false,
        'st-v10-server-plugin.mjs must preserve V14.1-5 security invariant with zero powershell references',
    );
    assert.equal(Object.hasOwn(serverPlugin, 'disableWindowsQuickEdit'), false);
    assert.equal(Object.hasOwn(serverPlugin, 'WIN32_DISABLE_QUICKEDIT_PS'), false);
});

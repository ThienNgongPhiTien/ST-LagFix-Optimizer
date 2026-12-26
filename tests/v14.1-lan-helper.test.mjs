/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
// @ts-check
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { withMockStSandbox } from './helpers/mock-st-sandbox.mjs';
import { parseConfigYaml } from '../modules/st-workspace.mjs';
import { listBackups, restoreBackup } from '../modules/patch-primitives.mjs';
import {
    MANAGED_FW_RULE_NAME,
    getLanInterfaces,
    inspectWindowsFirewall,
    buildWindowsFirewallCommand,
    applyWindowsFirewallRule,
    updateLanConfigYaml,
    inspectLanSetup,
    applyLanSetup,
} from '../modules/lan-helper.mjs';

test('getLanInterfaces filters loopback/APIPA/IPv6, demotes virtual/VPN NICs, clamps /16 to /24, and survives EACCES', () => {
    const rawIfaces = {
        'Loopback Pseudo-Interface 1': [
            { address: '127.0.0.1', netmask: '255.0.0.0', family: 'IPv4', internal: true, cidr: '127.0.0.1/8' },
            { address: '::1', netmask: 'ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff', family: 'IPv6', internal: true, cidr: '::1/128' },
        ],
        'vEthernet (WSL)': [
            { address: '172.24.16.1', netmask: '255.255.240.0', family: 'IPv4', internal: false, cidr: '172.24.16.1/20' },
        ],
        'vEthernet (Default Switch)': [
            { address: '172.29.80.1', netmask: '255.255.240.0', family: 'IPv4', internal: false, cidr: '172.29.80.1/20' },
        ],
        'VMware Network Adapter VMnet8': [
            { address: '192.168.152.1', netmask: '255.255.255.0', family: 'IPv4', internal: false, cidr: '192.168.152.1/24' },
        ],
        docker0: [
            { address: '172.17.0.1', netmask: '255.255.0.0', family: 'IPv4', internal: false, cidr: '172.17.0.1/16' },
        ],
        'Radmin VPN': [
            { address: '26.55.12.3', netmask: '255.0.0.0', family: 'IPv4', internal: false, cidr: '26.55.12.3/8' },
        ],
        Tailscale: [
            { address: '100.88.12.5', netmask: '255.192.0.0', family: 'IPv4', internal: false, cidr: '100.88.12.5/10' },
        ],
        'Ethernet Unplugged': [
            { address: '169.254.12.34', netmask: '255.255.0.0', family: 'IPv4', internal: false, cidr: '169.254.12.34/16' },
        ],
        'Wi-Fi': [
            { address: 'fe80::1', netmask: 'ffff:ffff:ffff:ffff::', family: 'IPv6', internal: false, cidr: 'fe80::1/64' },
            { address: '192.168.1.42', netmask: '255.255.255.0', family: 'IPv4', internal: false, cidr: '192.168.1.42/24' },
        ],
    };

    const res = getLanInterfaces(rawIfaces);
    assert.equal(res.error, undefined);
    assert.ok(res.primary);
    assert.equal(res.primary.name, 'Wi-Fi');
    assert.equal(res.primary.address, '192.168.1.42');
    assert.equal(res.primary.subnetCidr, '192.168.1.0/24');
    assert.equal(res.primary.isVirtual, false);

    assert.equal(res.interfaces.some((i) => i.address === '127.0.0.1'), false);
    assert.equal(res.interfaces.some((i) => i.address.startsWith('169.254.')), false);
    assert.equal(res.interfaces.some((i) => i.address.includes(':')), false);

    assert.equal(res.interfaces[0].address, '192.168.1.42');
    const virtualNames = new Set(res.interfaces.filter((i) => i.isVirtual).map((i) => i.name));
    assert.equal(virtualNames.has('vEthernet (WSL)'), true);
    assert.equal(virtualNames.has('vEthernet (Default Switch)'), true);
    assert.equal(virtualNames.has('VMware Network Adapter VMnet8'), true);
    assert.equal(virtualNames.has('docker0'), true);
    assert.equal(virtualNames.has('Radmin VPN'), true);
    assert.equal(virtualNames.has('Tailscale'), true);

    // /16 and /8 must clamp to /24; /25 must keep exact /25 mask
    const wideNet = getLanInterfaces({
        'LAN-16': [{ address: '10.20.30.40', netmask: '255.255.0.0', family: 4, internal: false, cidr: '10.20.30.40/16' }],
        'LAN-25': [{ address: '192.168.5.135', netmask: '255.255.255.128', family: 'IPv4', internal: false, cidr: '192.168.5.135/25' }],
    });
    const lan16 = wideNet.interfaces.find((i) => i.name === 'LAN-16');
    const lan25 = wideNet.interfaces.find((i) => i.name === 'LAN-25');
    assert.equal(lan16?.subnetCidr, '10.20.30.0/24');
    assert.equal(lan25?.subnetCidr, '192.168.5.128/25');

    // Fallback to virtual adapter only when zero non-virtual exist
    const onlyVirtual = getLanInterfaces({
        Tailscale: [{ address: '100.77.1.2', netmask: '255.192.0.0', family: 'IPv4', internal: false, cidr: '100.77.1.2/10' }],
    });
    assert.equal(onlyVirtual.primary?.name, 'Tailscale');
    assert.equal(onlyVirtual.primary?.isVirtual, true);

    // EACCES survival
    const eaccesRes = getLanInterfaces(() => {
        const err = Object.assign(new Error('uv_interface_addresses returned EACCES'), { code: 'EACCES' });
        throw err;
    });
    assert.equal(eaccesRes.primary, null);
    assert.deepEqual(eaccesRes.interfaces, []);
    assert.match(eaccesRes.error || '', /EACCES/);
});

test('parseConfigYaml parses LAN/auth/SSL/whitelist fields and never leaks plaintext password', async () => {
    await withMockStSandbox({ prefix: 'st-v141-parse-' }, async (sb) => {
        const cfgFlow = sb.write('config-flow.yaml', [
            'port: 8123',
            'listen: true',
            'whitelistMode: true',
            'enableForwardedWhitelist: false',
            'whitelist: []',
            'whitelistDockerHosts: true',
            'basicAuthMode: true',
            'basicAuthUser:',
            '  username: user',
            '  password: password',
            'protocol:',
            '  ipv4: true',
            '  ipv6: true',
            'hostWhitelist:',
            '  enabled: true',
            'ssl:',
            '  enabled: true',
        ].join('\n'));

        const p1 = parseConfigYaml(cfgFlow);
        assert.equal(p1.exists, true);
        assert.equal(p1.port, 8123);
        assert.equal(p1.listen, true);
        assert.equal(p1.whitelistMode, true);
        assert.deepEqual(p1.whitelist, []);
        assert.equal(p1.enableForwardedWhitelist, false);
        assert.equal(p1.basicAuthMode, true);
        assert.equal(p1.basicAuthUsername, 'user');
        assert.equal(p1.basicAuthIsDefault, true);
        assert.equal(p1.sslEnabled, true);
        assert.equal(p1.protocolIpv4, true);
        assert.equal(p1.protocolIpv6, true);
        assert.equal(p1.hostWhitelistEnabled, true);
        assert.equal('basicAuthPassword' in p1, false);
        assert.equal(JSON.stringify(p1).includes('password'), false);

        const cfgMulti = sb.write('config-multi.yaml', [
            'port: 8000',
            'whitelistMode: true',
            'whitelist:',
            '  - ::1',
            '  - 127.0.0.1',
            '  - 192.168.1.0/24',
            'whitelistDockerHosts: true',
            'basicAuthMode: true',
            'basicAuthUser:',
            '  username: lan-owner',
            '  password: "s3cr3t#value"',
            'ssl:',
            '  enabled: false',
        ].join('\n'));

        const p2 = parseConfigYaml(cfgMulti);
        assert.deepEqual(p2.whitelist, ['::1', '127.0.0.1', '192.168.1.0/24']);
        assert.equal(p2.basicAuthUsername, 'lan-owner');
        assert.equal(p2.basicAuthIsDefault, false);
        assert.equal(p2.sslEnabled, false);
        assert.equal('basicAuthPassword' in p2, false);
        assert.equal(JSON.stringify(p2).includes('s3cr3t'), false);

        // Empty password must still mark basicAuthIsDefault: true
        const cfgEmptyPass = sb.write('config-empty-pass.yaml', [
            'basicAuthMode: true',
            'basicAuthUser:',
            '  username: customuser',
            "  password: ''",
        ].join('\n'));
        assert.equal(parseConfigYaml(cfgEmptyPass).basicAuthIsDefault, true);
    });
});

test('updateLanConfigYaml preserves CRLF/LF, comments, whitelistDockerHosts, backups limits and enforces security rejections', () => {
    const crlfYaml = [
        '# SillyTavern config',
        'port: 8000',
        'listen: false # local only',
        'whitelistMode: true',
        'whitelist: [] # empty flow array',
        'whitelistDockerHosts: true',
        'basicAuthMode: false',
        'basicAuthUser:',
        '  username: user',
        '  password: password',
        'backups:',
        '  common:',
        '    numberOfBackups: 50',
        '  chat:',
        '    maxTotalBackups: -1',
        '',
    ].join('\r\n');

    const res1 = updateLanConfigYaml(crlfYaml, {
        listen: true,
        whitelistMode: true,
        addWhitelistEntries: ['192.168.1.0/24'],
    });
    assert.equal(res1.ok, true);
    assert.equal(res1.changed, true);
    assert.equal(res1.content.includes('\r\n'), true);
    assert.equal(res1.content.replace(/\r\n/g, '').includes('\n'), false, 'Must preserve CRLF consistently');
    assert.match(res1.content, /listen: true # local only/);
    assert.match(res1.content, /whitelist: # empty flow array\r\n  - ::1\r\n  - 127\.0\.0\.1\r\n  - 192\.168\.1\.0\/24\r\nwhitelistDockerHosts: true/);
    assert.match(res1.content, /numberOfBackups: 50/);
    assert.match(res1.content, /maxTotalBackups: -1/);

    // Idempotent second call
    const res1Again = updateLanConfigYaml(res1.content, {
        listen: true,
        whitelistMode: true,
        addWhitelistEntries: ['192.168.1.0/24'],
    });
    assert.equal(res1Again.ok, true);
    assert.equal(res1Again.changed, false);
    assert.equal(res1Again.content, res1.content);

    // LF multi-line list merge preserving comments & whitelistDockerHosts
    const lfYaml = [
        'listen: true',
        'whitelistMode: true',
        'whitelist:',
        '  - ::1',
        '  - 127.0.0.1',
        '# keep this comment',
        'whitelistDockerHosts: true',
        '',
    ].join('\n');
    const res2 = updateLanConfigYaml(lfYaml, { addWhitelistEntries: ['192.168.1.0/24', '127.0.0.1'] });
    assert.equal(res2.ok, true);
    assert.equal(res2.changed, true);
    assert.equal(res2.content.includes('\r\n'), false);
    assert.match(res2.content, /  - 127\.0\.0\.1\n  - 192\.168\.1\.0\/24\n# keep this comment\nwhitelistDockerHosts: true/);

    // Hard security rejections
    for (const badEntry of ['0.0.0.0/0', '::/0', '*', '192.168.1.0/24\nlisten: true', '192.168.1.0/24 # bad']) {
        const rej = updateLanConfigYaml(lfYaml, { addWhitelistEntries: [badEntry] });
        assert.equal(rej.ok, false, `Expected rejection for ${JSON.stringify(badEntry)}`);
        assert.equal(rej.changed, false);
        assert.equal(rej.content, lfYaml);
    }

    // Reject listen: true + whitelistMode: false without auth
    const openNoAuth = updateLanConfigYaml(crlfYaml, { listen: true, whitelistMode: false });
    assert.equal(openNoAuth.ok, false);
    assert.equal(openNoAuth.changed, false);

    // Reject basicAuthMode: true with default user/password
    const defaultAuth = updateLanConfigYaml(crlfYaml, {
        listen: true,
        whitelistMode: false,
        basicAuthMode: true,
        basicAuthUsername: 'user',
        basicAuthPassword: 'password',
    });
    assert.equal(defaultAuth.ok, false);

    // Reject basicAuthMode: true with empty password
    const emptyAuth = updateLanConfigYaml(crlfYaml, {
        basicAuthMode: true,
        basicAuthUsername: 'owner',
        basicAuthPassword: '',
    });
    assert.equal(emptyAuth.ok, false);

    // Allow listen: true + whitelistMode: false WITH non-default basicAuthMode
    const validAuth = updateLanConfigYaml(crlfYaml, {
        listen: true,
        whitelistMode: false,
        basicAuthMode: true,
        basicAuthUsername: 'owner',
        basicAuthPassword: 'strong#pass:99',
    });
    assert.equal(validAuth.ok, true);
    assert.equal(validAuth.changed, true);
    assert.match(validAuth.content, /basicAuthMode: true/);
    assert.match(validAuth.content, /username: owner/);

    // Allow listen: true + whitelistMode: false WITH enableUserAccounts: true
    const withAccounts = updateLanConfigYaml(crlfYaml, {
        listen: true,
        whitelistMode: false,
        enableUserAccounts: true,
    });
    assert.equal(withAccounts.ok, true);
    assert.equal(withAccounts.changed, true);

    // Turning OFF listen must remain allowed even if pre-existing basicAuthMode had default creds
    const misconfiguredLan = [
        'listen: true',
        'basicAuthMode: true',
        'basicAuthUser:',
        '  username: user',
        '  password: password',
        '',
    ].join('\n');
    const disableLan = updateLanConfigYaml(misconfiguredLan, { listen: false });
    assert.equal(disableLan.ok, true);
    assert.equal(disableLan.changed, true);
    assert.match(disableLan.content, /^listen: false$/m);
});

test('Windows Firewall helpers validate ports strictly, scope to Private+LocalSubnet, handle non-win32 and UAC cancel', async () => {
    for (const badPort of [80, 0, -1, 70000, 8000.5, '8000; calc', '8000', NaN]) {
        const res = buildWindowsFirewallCommand(/** @type {any} */ (badPort), 'add');
        assert.equal(res.ok, false, `Port ${String(badPort)} must be rejected`);
        assert.equal(res.psCommand, '');
    }
    assert.equal(buildWindowsFirewallCommand(8000, /** @type {any} */ ('open')).ok, false);

    const addCmd = buildWindowsFirewallCommand(8123, 'add');
    assert.equal(addCmd.ok, true);
    assert.equal(addCmd.ruleName, MANAGED_FW_RULE_NAME);
    assert.match(addCmd.psCommand, /-Profile Private\b/);
    assert.match(addCmd.psCommand, /-RemoteAddress LocalSubnet\b/);
    assert.match(addCmd.psCommand, /-LocalPort 8123\b/);
    assert.equal(/Profile\s+(?:Public|Any)|RemoteAddress\s+Any/i.test(addCmd.psCommand), false);

    const remCmd = buildWindowsFirewallCommand(8123, 'remove');
    assert.equal(remCmd.ok, true);
    assert.match(remCmd.psCommand, /Remove-NetFirewallRule/);
    assert.ok(remCmd.psCommand.includes(MANAGED_FW_RULE_NAME));

    // Non-win32 graceful skip without spawning PowerShell
    let spawnedOnLinux = false;
    const linuxFw = await inspectWindowsFirewall(8000, {
        platform: 'linux',
        execFileFn: async () => {
            spawnedOnLinux = true;
            return { stdout: '{}', stderr: '' };
        },
    });
    assert.equal(spawnedOnLinux, false);
    assert.equal(linuxFw.supported, false);
    assert.ok(linuxFw.platformHint && linuxFw.platformHint.length > 0);

    // Mocked win32 read-only parsing: Public vs Private
    const winPub = await inspectWindowsFirewall(8000, {
        platform: 'win32',
        execFileFn: async () => ({
            stdout: JSON.stringify({
                networkCategory: 0,
                networkName: 'CafeWiFi',
                hasManagedRule: false,
                hasPortRule: false,
            }),
            stderr: '',
        }),
    });
    assert.equal(winPub.supported, true);
    assert.equal(winPub.networkCategory, 'public');
    assert.equal(winPub.networkName, 'CafeWiFi');
    assert.equal(winPub.hasManagedRule, false);
    assert.equal(winPub.hasPortRule, false);

    const winPriv = await inspectWindowsFirewall(8443, {
        platform: 'win32',
        execFileFn: async () => ({
            stdout: JSON.stringify({
                networkCategory: 'Private',
                networkName: 'HomeLAN',
                hasManagedRule: true,
                hasPortRule: true,
            }),
            stderr: '',
        }),
    });
    assert.equal(winPriv.supported, true);
    assert.equal(winPriv.networkCategory, 'private');
    assert.equal(winPriv.hasManagedRule, true);
    assert.equal(winPriv.hasPortRule, true);

    // applyWindowsFirewallRule UAC cancel detection (message & exit code 1223)
    const uacCancel = await applyWindowsFirewallRule(8000, 'add', {
        platform: 'win32',
        execFileFn: async () => {
            const err = Object.assign(new Error('Start-Process : The operation was canceled by the user.'), {
                stderr: 'The operation was canceled by the user.',
            });
            throw err;
        },
    });
    assert.equal(uacCancel.ok, false);
    assert.equal(uacCancel.cancelled, true);
    assert.ok(uacCancel.manualCommand.includes('-Profile Private'));

    const uacCancel1223 = await applyWindowsFirewallRule(8000, 'add', {
        platform: 'win32',
        execFileFn: async () => {
            const err = Object.assign(new Error('Command failed with exit code 1223'), {
                code: 1223,
                stderr: '',
            });
            throw err;
        },
    });
    assert.equal(uacCancel1223.ok, false);
    assert.equal(uacCancel1223.cancelled, true);

    // applyWindowsFirewallRule success passes Start-Process -Verb RunAs with PS 5.1 terminating error & null guard
    let capturedArgs = [];
    const uacOk = await applyWindowsFirewallRule(8000, 'add', {
        platform: 'win32',
        execFileFn: async (bin, args) => {
            capturedArgs = [bin, ...args];
            return { stdout: '', stderr: '' };
        },
    });
    assert.equal(uacOk.ok, true);
    assert.equal(capturedArgs[0], 'powershell.exe');
    const launcherCmd = String(capturedArgs.at(-1));
    assert.match(launcherCmd, /^\$ErrorActionPreference = 'Stop';/);
    assert.match(launcherCmd, /Start-Process powershell\.exe -Verb RunAs -Wait -PassThru -WindowStyle Hidden -ErrorAction Stop/);
    assert.match(launcherCmd, /if \(\$null -eq \$p\) \{ exit 1223 \}; exit \$p\.ExitCode$/);
});

test('inspectLanSetup & applyLanSetup report warnings/HTTPS URLs and perform atomic backup-protected writes', async () => {
    const fakeIfaces = {
        'Wi-Fi': [
            { address: '192.168.1.42', netmask: '255.255.255.0', family: 'IPv4', internal: false, cidr: '192.168.1.42/24' },
        ],
    };

    await withMockStSandbox({ prefix: 'st-v141-setup-', version: '1.20.1' }, async (sb) => {
        const origConfig = [
            'port: 8443',
            'dataRoot: ./data',
            'listen: false',
            'whitelistMode: true',
            'whitelist: []',
            'whitelistDockerHosts: true',
            'basicAuthMode: true',
            'basicAuthUser:',
            '  username: user',
            '  password: password',
            'hostWhitelist:',
            '  enabled: true',
            'ssl:',
            '  enabled: true',
            'privateAddressWhitelist:',
            '  mode: auto',
            'backups:',
            '  common:',
            '    numberOfBackups: 50',
            '  chat:',
            '    maxTotalBackups: -1',
            '',
        ].join('\n');
        sb.write('config.yaml', origConfig);
        sb.write('whitelist.txt', '127.0.0.1\n');

        const status = await inspectLanSetup(sb.root, {
            rawIfaces: fakeIfaces,
            isPortBusy: async (p) => p === 8443,
            platform: 'win32',
            execFileFn: async () => ({
                stdout: JSON.stringify({
                    networkCategory: 0,
                    networkName: 'GuestWiFi',
                    hasManagedRule: false,
                    hasPortRule: false,
                }),
                stderr: '',
            }),
        });

        assert.equal(status.ok, true);
        assert.equal(status.port, 8443);
        assert.equal(status.scheme, 'https');
        assert.equal(status.stRunning, true);
        assert.equal(status.hasLegacyWhitelistTxt, true);
        assert.equal(status.privateAddressWarning, true);
        assert.equal(status.primaryUrl, 'https://192.168.1.42:8443');
        assert.equal(status.urls.length, 1);
        assert.equal(status.urls[0].url, 'https://192.168.1.42:8443');

        const warnCodes = new Set(status.warnings.map((w) => w.code));
        assert.equal(warnCodes.has('public_wifi'), true);
        assert.equal(warnCodes.has('legacy_whitelist_txt'), true);
        assert.equal(warnCodes.has('default_basic_auth'), true);
        assert.equal(warnCodes.has('host_whitelist_enabled'), true);
        assert.equal(warnCodes.has('private_address_whitelist_llm'), true);

        // Apply valid LAN config (turn off broken default basicAuthMode while enabling LAN + CIDR whitelist)
        const applied = await applyLanSetup(sb.root, 'default-user', {
            listen: true,
            whitelistMode: true,
            basicAuthMode: false,
            addWhitelistEntries: ['192.168.1.0/24'],
            rawIfaces: fakeIfaces,
            isPortBusy: async () => true,
            platform: 'linux',
        });
        assert.equal(applied.ok, true);
        assert.equal(applied.changed, true);
        assert.ok(applied.backupId);
        assert.equal(applied.needsStRestart, true);
        assert.equal(applied.status?.config.listen, true);
        assert.deepEqual(applied.status?.config.whitelist, ['::1', '127.0.0.1', '192.168.1.0/24']);

        const backups = listBackups(sb.root);
        assert.equal(backups.length, 1);
        assert.equal(backups[0].id, applied.backupId);

        // Idempotent second apply creates zero extra backups and needsStRestart === false
        const second = await applyLanSetup(sb.root, 'default-user', {
            listen: true,
            whitelistMode: true,
            basicAuthMode: false,
            addWhitelistEntries: ['192.168.1.0/24'],
            rawIfaces: fakeIfaces,
            isPortBusy: async () => true,
            platform: 'linux',
        });
        assert.equal(second.ok, true);
        assert.equal(second.changed, false);
        assert.equal(second.backupId, null);
        assert.equal(second.needsStRestart, false);
        assert.equal(listBackups(sb.root).length, 1);

        // Verify backup restores exact original config.yaml
        const restored = restoreBackup(sb.root, /** @type {string} */ (applied.backupId));
        assert.equal(restored.ok, true);
        assert.equal(fs.readFileSync(path.join(sb.root, 'config.yaml'), 'utf8'), origConfig);
    });
});

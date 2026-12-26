/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
// @ts-check
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { resolveStWorkspace } from './st-workspace.mjs';
import { BackupSession, writeFileAtomic } from './patch-primitives.mjs';
import { isTcpPortBusy } from './safe-st-updater.mjs';

const execFileAsync = promisify(execFile);

export const MANAGED_FW_RULE_NAME = 'ST-LagFix-SillyTavern-LAN-Private';

const VIRTUAL_ADAPTER_RE = /vEthernet|WSL|Hyper-V|VMware|VirtualBox|Docker|Loopback|Npcap|Tailscale|WireGuard|\bwg\d+\b|ZeroTier|Radmin|Hamachi|TAP|TUN/i;

/**
 * @param {unknown} port
 * @returns {port is number}
 */
function isValidLanPort(port) {
    return typeof port === 'number' && Number.isInteger(port) && port >= 1024 && port <= 65535;
}

/**
 * @param {string} ip
 * @returns {number[] | null}
 */
function parseIpv4Octets(ip) {
    const parts = ip.split('.');
    if (parts.length !== 4) return null;
    /** @type {number[]} */
    const octets = [];
    for (const part of parts) {
        if (!/^\d{1,3}$/.test(part)) return null;
        const n = Number(part);
        if (!Number.isInteger(n) || n < 0 || n > 255) return null;
        octets.push(n);
    }
    return octets;
}

/**
 * @param {number[]} octets
 * @returns {number}
 */
function ipv4OctetsToUint32(octets) {
    return (((octets[0] << 24) | (octets[1] << 16) | (octets[2] << 8) | octets[3]) >>> 0);
}

/**
 * @param {number} num
 * @returns {string}
 */
function uint32ToIpv4(num) {
    const u = num >>> 0;
    return `${(u >>> 24) & 255}.${(u >>> 16) & 255}.${(u >>> 8) & 255}.${u & 255}`;
}

/**
 * @param {string} netmask
 * @param {string} [cidr]
 * @returns {number}
 */
function computePrefixLength(netmask, cidr) {
    const maskOctets = netmask ? parseIpv4Octets(netmask) : null;
    if (maskOctets) {
        let maskInt = ipv4OctetsToUint32(maskOctets);
        let bits = 0;
        let sawZero = false;
        for (let i = 0; i < 32; i++) {
            const highBit = (maskInt & 0x80000000) !== 0;
            maskInt = (maskInt << 1) >>> 0;
            if (highBit) {
                if (sawZero) return 24;
                bits++;
            } else {
                sawZero = true;
            }
        }
        return bits;
    }
    if (typeof cidr === 'string') {
        const m = cidr.match(/\/(\d{1,2})$/);
        if (m) {
            const p = Number(m[1]);
            if (Number.isInteger(p) && p >= 0 && p <= 32) return p;
        }
    }
    return 24;
}

/**
 * Computes a safe subnet CIDR clamped to at least /24 so /8 or /16 netmasks never over-expose.
 * @param {number[]} octets
 * @param {number} prefixLen
 * @returns {string}
 */
function computeSafeSubnetCidr(octets, prefixLen) {
    const safePrefix = Math.max(24, Math.min(32, prefixLen));
    const safeMask = (0xffffffff << (32 - safePrefix)) >>> 0;
    const netInt = (ipv4OctetsToUint32(octets) & safeMask) >>> 0;
    return `${uint32ToIpv4(netInt)}/${safePrefix}`;
}

/**
 * @param {string} name
 * @param {number[]} octets
 * @returns {{ isVirtual: boolean, tag: string, score: number }}
 */
function classifyLanAdapter(name, octets) {
    const [a, b, c, d] = octets;
    const isCgnat = a === 100 && b >= 64 && b <= 127;
    const isRadminIp = a === 26;
    const isDockerBridge = a === 172 && b === 17;
    const isVirtual = VIRTUAL_ADAPTER_RE.test(name) || isCgnat || isRadminIp || isDockerBridge;

    if (isVirtual) {
        let tag = 'VPN / Ảo';
        let score = 15;
        if (/Tailscale/i.test(name) || isCgnat) {
            tag = 'Tailscale / CGNAT';
            score = 25;
        } else if (/Radmin/i.test(name) || isRadminIp) {
            tag = 'Radmin VPN';
            score = 24;
        } else if (/ZeroTier/i.test(name)) {
            tag = 'ZeroTier VPN';
            score = 23;
        } else if (/WireGuard|\bwg\d+\b/i.test(name)) {
            tag = 'WireGuard VPN';
            score = 22;
        } else if (/Hamachi/i.test(name)) {
            tag = 'Hamachi VPN';
            score = 21;
        } else if (/WSL/i.test(name)) {
            tag = 'WSL (Ảo)';
            score = 10;
        } else if (/Hyper-V|vEthernet/i.test(name)) {
            tag = 'Hyper-V (Ảo)';
            score = 10;
        } else if (/VMware/i.test(name)) {
            tag = 'VMware (Ảo)';
            score = 10;
        } else if (/VirtualBox/i.test(name)) {
            tag = 'VirtualBox (Ảo)';
            score = 10;
        } else if (/Docker/i.test(name) || isDockerBridge) {
            tag = 'Docker (Ảo)';
            score = 10;
        }
        return { isVirtual: true, tag, score };
    }

    if (/local area connection\*\s*\d+/i.test(name) || (a === 192 && b === 168 && c === 137 && d === 1)) {
        return { isVirtual: false, tag: 'Điểm phát Wi-Fi', score: 92 };
    }
    if (/remote\s*ndis|rndis|usb\s*ethernet|\busb\d+\b|\brndis\d+\b/i.test(name) || (a === 192 && b === 168 && c === 42)) {
        return { isVirtual: false, tag: 'USB Tethering', score: 102 };
    }
    const is192 = a === 192 && b === 168;
    if ((is192 && c === 43) || (a === 172 && b === 20 && c === 10)) {
        return { isVirtual: false, tag: 'Điểm phát di động', score: is192 ? 98 : 94 };
    }

    const is10 = a === 10;
    const is172Priv = a === 172 && b >= 16 && b <= 31;

    let score = 50;
    if (is192) score = 100;
    else if (is10) score = 90;
    else if (is172Priv) score = 85;

    let tag = (is192 || is10 || is172Priv) ? 'LAN' : 'Mạng khác';
    if (/wi-?fi|wlan|wireless|airport/i.test(name)) {
        tag = 'Wi-Fi';
        score += 8;
    } else if (/ethernet|eth\d|lan|en\d|local area/i.test(name)) {
        tag = 'Ethernet';
        score += 10;
    }

    return { isVirtual: false, tag, score };
}

/**
 * @param {string} str
 * @returns {boolean}
 */
function hasControlOrWhitespace(str) {
    for (let i = 0; i < str.length; i++) {
        const code = str.charCodeAt(i);
        if (code <= 0x20 || code === 0x7f) return true;
    }
    return /\s/.test(str);
}

/**
 * Strictly validates a manual LAN IPv4 address and clamps its whitelist subnet to /24.
 * @param {unknown} rawIp
 * @returns {ManualLanIpv4Result}
 */
export function validateManualLanIpv4(rawIp) {
    if (typeof rawIp !== 'string') {
        return { ok: false, error: 'Địa chỉ IPv4 phải là chuỗi hợp lệ (ví dụ: 192.168.1.44).' };
    }
    if (hasControlOrWhitespace(rawIp)) {
        return { ok: false, error: 'Địa chỉ IPv4 không được chứa khoảng trắng, xuống dòng hoặc ký tự điều khiển.' };
    }
    if (!rawIp || rawIp.includes('*') || rawIp.includes('/')) {
        return { ok: false, error: 'Chỉ nhập 1 địa chỉ IPv4 cụ thể (ví dụ: 192.168.1.44), không nhập * hay CIDR.' };
    }
    const parts = rawIp.split('.');
    if (parts.length !== 4 || parts.some((p) => !/^(?:0|[1-9]\d{0,2})$/.test(p))) {
        return { ok: false, error: 'Địa chỉ IPv4 không đúng định dạng a.b.c.d (ví dụ: 192.168.1.44).' };
    }
    const octets = parts.map(Number);
    if (octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
        return { ok: false, error: 'Mỗi phần của địa chỉ IPv4 phải nằm trong khoảng 0–255.' };
    }
    const [a, b, c, d] = octets;
    if (a === 0 || a === 127 || (a === 169 && b === 254) || a >= 224) {
        return { ok: false, error: 'Địa chỉ IPv4 thuộc dải hệ thống, loopback hoặc link-local nên không dùng được cho LAN.' };
    }
    return {
        ok: true,
        address: `${a}.${b}.${c}.${d}`,
        subnetCidr: `${a}.${b}.${c}.0/24`,
    };
}

/**
 * @param {number} prefixLen
 * @returns {string}
 */
function prefixLenToNetmask(prefixLen) {
    const clamped = Number.isInteger(prefixLen) ? Math.max(0, Math.min(32, prefixLen)) : 24;
    const maskInt = clamped === 0 ? 0 : ((0xffffffff << (32 - clamped)) >>> 0);
    return uint32ToIpv4(maskInt);
}

/**
 * @param {Record<string, any>} [opts]
 * @returns {boolean}
 */
function resolveIsAndroidHost(opts = {}) {
    if (opts.isAndroid === true) return true;
    if (opts.isAndroid === false) return false;
    if (opts.platform === 'android') return true;
    if (opts.platform && opts.platform !== 'linux') return false;
    const envObj = opts.env || process.env;
    if (process.platform === 'android' || Boolean(envObj?.TERMUX_VERSION || envObj?.ANDROID_ROOT)) return true;
    try {
        const effPlat = opts.platform || process.platform;
        if (effPlat === 'linux' && !opts.env && fs.existsSync('/data/data/com.termux/files/home')) return true;
    } catch {}
    return false;
}

/**
 * @param {Record<string, any>} [opts]
 * @returns {boolean}
 */
function shouldRunAndroidFallback(opts = {}) {
    if (opts.force === true || opts.androidFallback === true) return true;
    return resolveIsAndroidHost(opts);
}

/**
 * @param {LanInterfaceInfo[]} list
 */
function sortLanInterfaces(list) {
    list.sort((a, b) => {
        if (a.isVirtual !== b.isVirtual) return a.isVirtual ? 1 : -1;
        if (b.score !== a.score) return b.score - a.score;
        return a.name.localeCompare(b.name) || a.address.localeCompare(b.address);
    });
}

/**
 * @param {string} name
 * @param {string} rawAddress
 * @param {number} prefixLen
 * @param {Set<string>} seen
 * @param {LanInterfaceInfo[]} out
 */
function pushValidatedFallbackInterface(name, rawAddress, prefixLen, seen, out) {
    const cleanName = String(name || '').trim() || 'wlan0';
    if (cleanName === 'lo') return;
    const checked = validateManualLanIpv4(String(rawAddress || '').trim());
    if (!checked.ok) return;
    const octets = parseIpv4Octets(checked.address);
    if (!octets) return;
    const dedupKey = `${cleanName}::${checked.address}`;
    if (seen.has(dedupKey)) return;
    seen.add(dedupKey);
    const safePrefix = Number.isInteger(prefixLen) && prefixLen >= 1 && prefixLen <= 32 ? prefixLen : 24;
    const netmask = prefixLenToNetmask(safePrefix);
    const cidr = `${checked.address}/${safePrefix}`;
    const subnetCidr = computeSafeSubnetCidr(octets, safePrefix);
    const cls = classifyLanAdapter(cleanName, octets);
    out.push({
        name: cleanName,
        address: checked.address,
        netmask,
        cidr,
        subnetCidr,
        isVirtual: cls.isVirtual,
        tag: cls.tag,
        score: cls.score,
    });
}

/**
 * @param {string | Buffer | null | undefined} raw
 * @returns {string}
 */
function toUtf8Text(raw) {
    return Buffer.isBuffer(raw) ? raw.toString('utf8') : String(raw || '');
}

/**
 * Zero-shell IPv4 LAN discovery fallback for Android 11+ / Termux when os.networkInterfaces() is restricted.
 * @param {{
 *   force?: boolean,
 *   androidFallback?: boolean,
 *   platform?: string,
 *   isAndroid?: boolean,
 *   env?: Record<string, string | undefined>,
 *   execFileSyncFn?: (file: string, args: string[], options?: Record<string, any>) => string | Buffer,
 * }} [opts]
 * @returns {LanInterfacesResult}
 */
export function detectAndroidLanFallbackInterfaces(opts = {}) {
    if (!shouldRunAndroidFallback(opts)) {
        return { primary: null, interfaces: [], detectionSource: 'none' };
    }
    const runSync = opts.execFileSyncFn || execFileSync;
    /** @type {LanInterfaceInfo[]} */
    const found = [];
    /** @type {Set<string>} */
    const seen = new Set();

    try {
        const routeOut = toUtf8Text(runSync('ip', ['route', 'get', '1.1.1.1'], {
            encoding: 'utf8',
            timeout: 800,
            windowsHide: true,
        }));
        const devMatch = routeOut.match(/\bdev\s+(\S+)/);
        const srcMatch = routeOut.match(/\bsrc\s+(\d+\.\d+\.\d+\.\d+)/);
        if (srcMatch) {
            pushValidatedFallbackInterface(devMatch ? devMatch[1] : 'wlan0', srcMatch[1], 24, seen, found);
        }
    } catch {}

    if (!found.some((item) => !item.isVirtual)) {
        try {
            const addrOut = toUtf8Text(runSync('ip', ['-4', '-o', 'addr', 'show'], {
                encoding: 'utf8',
                timeout: 800,
                windowsHide: true,
            }));
            for (const line of addrOut.split(/\r?\n/)) {
                const m = line.trim().match(/^\d+:\s+(\S+)\s+inet\s+(\d+\.\d+\.\d+\.\d+)\/(\d+)/);
                if (!m) continue;
                pushValidatedFallbackInterface(m[1], m[2], Number(m[3]), seen, found);
            }
        } catch {}
    }

    if (!found.some((item) => !item.isVirtual)) {
        try {
            const wifiOut = toUtf8Text(runSync('termux-wifi-connectioninfo', [], {
                encoding: 'utf8',
                timeout: 1000,
                windowsHide: true,
            })).trim();
            if (wifiOut) {
                const parsed = JSON.parse(wifiOut);
                if (parsed && typeof parsed.ip === 'string') {
                    pushValidatedFallbackInterface('wlan0', parsed.ip, 24, seen, found);
                }
            }
        } catch {}
    }

    sortLanInterfaces(found);
    const primary = found.find((item) => !item.isVirtual) || found[0] || null;
    return {
        primary,
        interfaces: found,
        detectionSource: found.length > 0 ? 'termux-fallback' : 'none',
    };
}

/**
 * Enumerates candidate IPv4 LAN adapters while demoting virtual/VPN interfaces.
 * @param {RawNetworkInterfaceMap | (() => RawNetworkInterfaceMap)} [rawIfaces]
 * @param {{
 *   force?: boolean,
 *   androidFallback?: boolean,
 *   platform?: string,
 *   isAndroid?: boolean,
 *   env?: Record<string, string | undefined>,
 *   execFileSyncFn?: (file: string, args: string[], options?: Record<string, any>) => string | Buffer,
 * }} [opts]
 * @returns {LanInterfacesResult}
 */
export function getLanInterfaces(rawIfaces, opts = {}) {
    /** @type {RawNetworkInterfaceMap} */
    let ifaceMap;
    try {
        if (typeof rawIfaces === 'function') {
            ifaceMap = rawIfaces();
        } else if (rawIfaces !== undefined) {
            ifaceMap = rawIfaces;
        } else {
            ifaceMap = /** @type {any} */ (os).networkInterfaces();
        }
        /** @type {LanInterfaceInfo[]} */
        const found = [];
        /** @type {Set<string>} */
        const seen = new Set();

        for (const [name, entries] of Object.entries(ifaceMap || {})) {
            if (!Array.isArray(entries)) continue;
            for (const entry of entries) {
                if (!entry || entry.internal === true) continue;
                /** @type {unknown} */
                const family = entry.family;
                if (family !== 'IPv4' && family !== 4) continue;
                const address = String(entry.address || '').trim();
                const octets = parseIpv4Octets(address);
                if (!octets) continue;
                if (octets[0] === 0 || octets[0] === 127) continue;
                if (octets[0] === 169 && octets[1] === 254) continue;

                const dedupKey = `${name}::${address}`;
                if (seen.has(dedupKey)) continue;
                seen.add(dedupKey);

                const netmask = String(entry.netmask || '255.255.255.0').trim() || '255.255.255.0';
                const prefixLen = computePrefixLength(netmask, entry.cidr || undefined);
                const cidr = (typeof entry.cidr === 'string' && entry.cidr.trim())
                    ? entry.cidr.trim()
                    : `${address}/${prefixLen}`;
                const subnetCidr = computeSafeSubnetCidr(octets, prefixLen);
                const cls = classifyLanAdapter(name, octets);

                found.push({
                    name,
                    address,
                    netmask,
                    cidr,
                    subnetCidr,
                    isVirtual: cls.isVirtual,
                    tag: cls.tag,
                    score: cls.score,
                });
            }
        }

        if (found.length === 0 && shouldRunAndroidFallback(opts)) {
            return detectAndroidLanFallbackInterfaces({ ...opts, force: true });
        }

        sortLanInterfaces(found);
        const primary = found.find((item) => !item.isVirtual) || found[0] || null;
        return {
            primary,
            interfaces: found,
            detectionSource: found.length > 0 ? 'os' : 'none',
        };
    } catch (err) {
        if (shouldRunAndroidFallback(opts)) {
            const fallback = detectAndroidLanFallbackInterfaces({ ...opts, force: true });
            if (fallback.interfaces.length > 0) return fallback;
        }
        return {
            primary: null,
            interfaces: [],
            detectionSource: 'none',
            error: err?.message || String(err),
        };
    }
}

/**
 * Builds a validated Windows PowerShell firewall command scoped strictly to Private + LocalSubnet.
 * @param {number} port
 * @param {'add' | 'remove'} action
 * @returns {WindowsFirewallCommandResult}
 */
export function buildWindowsFirewallCommand(port, action) {
    if (!isValidLanPort(port)) {
        return {
            ok: false,
            ruleName: MANAGED_FW_RULE_NAME,
            psCommand: '',
            error: 'Cổng TCP không hợp lệ (chỉ chấp nhận số nguyên từ 1024 đến 65535).',
        };
    }
    if (action !== 'add' && action !== 'remove') {
        return {
            ok: false,
            ruleName: MANAGED_FW_RULE_NAME,
            psCommand: '',
            error: 'Hành động Firewall không hợp lệ (chỉ chấp nhận add hoặc remove).',
        };
    }

    if (action === 'remove') {
        return {
            ok: true,
            ruleName: MANAGED_FW_RULE_NAME,
            psCommand: `Remove-NetFirewallRule -DisplayName '${MANAGED_FW_RULE_NAME}' -ErrorAction SilentlyContinue`,
        };
    }

    const psCommand = [
        `Remove-NetFirewallRule -DisplayName '${MANAGED_FW_RULE_NAME}' -ErrorAction SilentlyContinue`,
        `New-NetFirewallRule -DisplayName '${MANAGED_FW_RULE_NAME}' -Direction Inbound -Action Allow -Protocol TCP -LocalPort ${port} -Profile Private -RemoteAddress LocalSubnet`,
    ].join('; ');

    return {
        ok: true,
        ruleName: MANAGED_FW_RULE_NAME,
        psCommand,
    };
}

/**
 * @param {unknown} rawCat
 * @returns {'private' | 'public' | 'domain' | 'unknown'}
 */
function normalizeNetworkCategory(rawCat) {
    if (rawCat === 0 || rawCat === '0') return 'public';
    if (rawCat === 1 || rawCat === '1') return 'private';
    if (rawCat === 2 || rawCat === '2') return 'domain';
    const text = String(rawCat ?? '').trim().toLowerCase();
    if (text === 'public') return 'public';
    if (text === 'private') return 'private';
    if (text === 'domain' || text === 'domainauthenticated') return 'domain';
    return 'unknown';
}

/**
 * @param {number} safePort
 * @returns {string}
 */
function buildReadOnlyFirewallInspectPs(safePort) {
    return [
        '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
        `$portNum = ${safePort}`,
        `$portStr = '${safePort}'`,
        `$ruleName = '${MANAGED_FW_RULE_NAME}'`,
        '$profiles = @(Get-NetConnectionProfile -ErrorAction SilentlyContinue)',
        "$prof = $profiles | Where-Object { $_.IPv4Connectivity -eq 'Internet' } | Select-Object -First 1",
        "if (-not $prof) { $prof = $profiles | Where-Object { $_.IPv4Connectivity -eq 'LocalNetwork' } | Select-Object -First 1 }",
        'if (-not $prof) { $prof = $profiles | Select-Object -First 1 }',
        "$activeProfiles = @($profiles | Where-Object { $_.IPv4Connectivity -eq 'Internet' -or $_.IPv4Connectivity -eq 'LocalNetwork' } | ForEach-Object { [PSCustomObject]@{ name = [string]$_.Name; interfaceAlias = [string]$_.InterfaceAlias; category = [int]$_.NetworkCategory; connectivity = [string]$_.IPv4Connectivity } })",
        "$managed = @(Get-NetFirewallRule -DisplayName $ruleName -ErrorAction SilentlyContinue | Where-Object { $_.Direction -eq 'Inbound' -and $_.Enabled -eq 'True' -and $_.Action -eq 'Allow' })",
        '$hasManaged = $managed.Count -gt 0',
        '$matchingPfs = @(Get-NetFirewallPortFilter -Protocol TCP -ErrorAction SilentlyContinue | Where-Object {',
        '    $hit = $false',
        '    foreach ($lp in @($_.LocalPort)) {',
        '        $s = [string]$lp',
        '        if ($s -eq $portStr) { $hit = $true; break }',
        "        if ($s -match '^(\\d+)-(\\d+)$' -and $portNum -ge [int]$Matches[1] -and $portNum -le [int]$Matches[2]) { $hit = $true; break }",
        '    }',
        '    $hit',
        '})',
        '$hasPort = $false',
        'if ($matchingPfs.Count -gt 0) {',
        "    $matchedRules = @($matchingPfs | Get-NetFirewallRule -ErrorAction SilentlyContinue | Where-Object { $_.Direction -eq 'Inbound' -and $_.Enabled -eq 'True' -and $_.Action -eq 'Allow' })",
        '    $hasPort = $matchedRules.Count -gt 0',
        '}',
        '[PSCustomObject]@{',
        '    networkCategory = if ($prof) { [int]$prof.NetworkCategory } else { -1 }',
        "    networkName = if ($prof) { [string]$prof.Name } else { '' }",
        '    hasManagedRule = $hasManaged',
        '    hasPortRule = $hasPort',
        '    profiles = $activeProfiles',
        '} | ConvertTo-Json -Compress -Depth 3',
    ].join('\n');
}

/**
 * Inspects Windows Firewall status and network profile (read-only, zero UAC).
 * @param {number} port
 * @param {{
 *   platform?: string,
 *   isAndroid?: boolean,
 *   env?: Record<string, string | undefined>,
 *   execFileFn?: (file: string, args: string[], options?: Record<string, any>) => Promise<{ stdout?: string, stderr?: string }>,
 * }} [opts]
 * @returns {Promise<WindowsFirewallStatus>}
 */
export async function inspectWindowsFirewall(port, opts = {}) {
    const safePort = isValidLanPort(port) ? port : 8000;
    const manualAddCmd = buildWindowsFirewallCommand(safePort, 'add').psCommand;
    const manualRemoveCmd = buildWindowsFirewallCommand(safePort, 'remove').psCommand;
    const isAndroidHost = resolveIsAndroidHost(opts);
    const platform = isAndroidHost ? 'android' : (opts.platform ?? process.platform);

    if (platform !== 'win32') {
        let platformHint = `Trên Linux: mở cổng trong mạng LAN bằng ufw (ví dụ: sudo ufw allow from 192.168.1.0/24 to any port ${safePort} proto tcp) hoặc firewalld.`;
        if (isAndroidHost || platform === 'android') {
            platformHint = 'Trên Android / Termux: không cần mở Windows Firewall, chỉ cần cùng mạng Wi-Fi. Hãy chạy SillyTavern bằng bash start-fast.sh để giữ termux-wake-lock (tránh Android tự ngủ server khi tắt màn hình).';
        } else if (platform === 'darwin') {
            platformHint = 'Trên macOS: vào System Settings → Network → Firewall và cho phép Node.js nhận kết nối trong mạng cục bộ (LAN).';
        }
        return {
            supported: false,
            networkCategory: 'unknown',
            networkName: '',
            hasPortRule: false,
            hasManagedRule: false,
            ruleName: MANAGED_FW_RULE_NAME,
            manualAddCmd,
            manualRemoveCmd,
            platformHint,
            publicInterfaces: [],
        };
    }

    const runExecFile = opts.execFileFn || execFileAsync;
    const script = buildReadOnlyFirewallInspectPs(safePort);
    try {
        const res = await runExecFile(
            'powershell.exe',
            ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', script],
            { timeout: 10000, maxBuffer: 2 * 1024 * 1024, windowsHide: true },
        );
        const trimmed = String(res?.stdout || '').trim();
        if (!trimmed) {
            return {
                supported: true,
                networkCategory: 'unknown',
                networkName: '',
                hasPortRule: false,
                hasManagedRule: false,
                ruleName: MANAGED_FW_RULE_NAME,
                manualAddCmd,
                manualRemoveCmd,
                publicInterfaces: [],
            };
        }
        const parsed = JSON.parse(trimmed);
        const rawProfiles = Array.isArray(parsed?.profiles) ? parsed.profiles : [];
        const publicInterfaces = rawProfiles
            .filter((/** @type {any} */ p) => p && normalizeNetworkCategory(p.category) === 'public')
            .map((/** @type {any} */ p) => ({
                name: String(p.name || ''),
                interfaceAlias: String(p.interfaceAlias || ''),
            }));
        return {
            supported: true,
            networkCategory: normalizeNetworkCategory(parsed?.networkCategory),
            networkName: String(parsed?.networkName || '').trim(),
            hasPortRule: Boolean(parsed?.hasPortRule),
            hasManagedRule: Boolean(parsed?.hasManagedRule),
            ruleName: MANAGED_FW_RULE_NAME,
            manualAddCmd,
            manualRemoveCmd,
            publicInterfaces,
        };
    } catch {
        return {
            supported: true,
            networkCategory: 'unknown',
            networkName: '',
            hasPortRule: false,
            hasManagedRule: false,
            ruleName: MANAGED_FW_RULE_NAME,
            manualAddCmd,
            manualRemoveCmd,
            publicInterfaces: [],
        };
    }
}

/**
 * Adds or removes the managed Windows Firewall rule via a single elevated PowerShell prompt.
 * @param {number} port
 * @param {'add' | 'remove'} action
 * @param {{
 *   platform?: string,
 *   execFileFn?: (file: string, args: string[], options?: Record<string, any>) => Promise<{ stdout?: string, stderr?: string }>,
 * }} [opts]
 * @returns {Promise<WindowsFirewallApplyResult>}
 */
export async function applyWindowsFirewallRule(port, action, opts = {}) {
    const built = buildWindowsFirewallCommand(port, action);
    if (!built.ok) {
        return {
            ok: false,
            action: String(action || ''),
            ruleName: MANAGED_FW_RULE_NAME,
            error: built.error,
            manualCommand: '',
        };
    }

    const platform = opts.platform ?? process.platform;
    if (platform !== 'win32') {
        return {
            ok: false,
            action,
            ruleName: MANAGED_FW_RULE_NAME,
            error: 'Tự động cấu hình Windows Firewall chỉ hỗ trợ trên Windows.',
            manualCommand: built.psCommand,
        };
    }

    const runExecFile = opts.execFileFn || execFileAsync;
    // UTF-16LE Base64 avoids nested quoting issues when passing commands through Start-Process -Verb RunAs.
    const encoded = Buffer.from(built.psCommand, 'utf16le').toString('base64');
    const elevatedLauncher = [
        "$ErrorActionPreference = 'Stop';",
        `try { $p = Start-Process powershell.exe -Verb RunAs -Wait -PassThru -WindowStyle Hidden -ErrorAction Stop -ArgumentList @('-NoProfile','-ExecutionPolicy','Bypass','-EncodedCommand','${encoded}') }`,
        'catch { $ex = $_.Exception; while ($null -ne $ex) { if ($ex -is [System.ComponentModel.Win32Exception] -and $ex.NativeErrorCode -eq 1223) { exit 1223 }; $ex = $ex.InnerException }; throw };',
        'if ($null -eq $p) { exit 1223 }; exit $p.ExitCode',
    ].join(' ');

    try {
        await runExecFile(
            'powershell.exe',
            ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', elevatedLauncher],
            { timeout: 60000, maxBuffer: 2 * 1024 * 1024, windowsHide: true },
        );
        return {
            ok: true,
            action,
            ruleName: MANAGED_FW_RULE_NAME,
            manualCommand: built.psCommand,
        };
    } catch (err) {
        const combined = [err?.stderr, err?.stdout, err?.message].filter(Boolean).join('\n').trim();
        const isCancelled = err?.code === 1223
            || err?.code === '1223'
            || err?.status === 1223
            || /cancel(?:l)?ed by the user|operation was cancel|ERROR_CANCELLED|\b1223\b|hủy bỏ bởi người dùng/i.test(combined);
        if (isCancelled) {
            return {
                ok: false,
                action,
                ruleName: MANAGED_FW_RULE_NAME,
                cancelled: true,
                error: 'Người dùng đã hủy hộp thoại xác nhận quyền Admin (UAC).',
                manualCommand: built.psCommand,
            };
        }
        return {
            ok: false,
            action,
            ruleName: MANAGED_FW_RULE_NAME,
            cancelled: false,
            error: combined || 'Không thể áp dụng quy tắc Windows Firewall.',
            manualCommand: built.psCommand,
        };
    }
}

/**
 * Splits a YAML line into its uncommented code portion and any trailing `# comment`.
 * @param {string} line
 * @returns {{ code: string, comment: string }}
 */
function splitYamlComment(line) {
    let inSingle = false;
    let inDouble = false;
    for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === "'" && !inDouble) {
            inSingle = !inSingle;
        } else if (ch === '"' && !inSingle && line[i - 1] !== '\\') {
            inDouble = !inDouble;
        } else if (ch === '#' && !inSingle && !inDouble && (i === 0 || /\s/.test(line[i - 1]))) {
            let cut = i;
            while (cut > 0 && (line[cut - 1] === ' ' || line[cut - 1] === '\t')) cut--;
            return { code: line.slice(0, cut), comment: line.slice(cut) };
        }
    }
    return { code: line, comment: '' };
}

/**
 * @param {string} raw
 * @returns {string}
 */
function unquoteYaml(raw) {
    const trimmed = raw.trim();
    if (trimmed.length >= 2) {
        if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
            return trimmed.slice(1, -1).replace(/\\(["\\])/g, '$1');
        }
        if (trimmed.startsWith("'") && trimmed.endsWith("'")) {
            return trimmed.slice(1, -1).replace(/''/g, "'");
        }
    }
    return trimmed;
}

/**
 * @param {string} value
 * @returns {string}
 */
function formatYamlScalar(value) {
    if (
        value === ''
        || /^\s|\s$/.test(value)
        || /[:#[\]{}&*!|>'"%@,\n\r]/.test(value)
        || /^(?:true|false|null|~|yes|no|on|off|[-+]?\d+(?:\.\d+)?)$/i.test(value)
    ) {
        return `'${value.replace(/'/g, "''")}'`;
    }
    return value;
}

/**
 * @param {string} raw
 * @returns {string[] | null}
 */
function parseFlowArray(raw) {
    const trimmed = raw.trim();
    if (!trimmed.startsWith('[') || !trimmed.endsWith(']')) return null;
    const inner = trimmed.slice(1, -1).trim();
    if (!inner) return [];
    /** @type {string[]} */
    const items = [];
    let buf = '';
    let inSingle = false;
    let inDouble = false;
    for (let i = 0; i < inner.length; i++) {
        const ch = inner[i];
        if (ch === "'" && !inDouble) {
            inSingle = !inSingle;
            buf += ch;
        } else if (ch === '"' && !inSingle && inner[i - 1] !== '\\') {
            inDouble = !inDouble;
            buf += ch;
        } else if (ch === ',' && !inSingle && !inDouble) {
            const item = unquoteYaml(buf);
            if (item) items.push(item);
            buf = '';
        } else {
            buf += ch;
        }
    }
    const last = unquoteYaml(buf);
    if (last) items.push(last);
    return items;
}

/**
 * Validates a single whitelist IP / CIDR / range entry against wildcard and injection patterns.
 * @param {unknown} raw
 * @returns {{ ok: true, value: string } | { ok: false, error: string }}
 */
function validateWhitelistEntry(raw) {
    if (typeof raw !== 'string') {
        return { ok: false, error: 'Mục whitelist phải là chuỗi IP/CIDR hợp lệ.' };
    }
    if (/[\r\n\0]/.test(raw)) {
        return { ok: false, error: 'Mục whitelist không được chứa ký tự xuống dòng hoặc ký tự điều khiển.' };
    }
    const value = raw.trim();
    if (!value) {
        return { ok: false, error: 'Mục whitelist không được để trống.' };
    }
    if (value === '*' || value.includes('*')) {
        return { ok: false, error: 'Không cho phép dùng ký tự đại diện "*" trong whitelist.' };
    }
    if (!/^[0-9a-fA-F.:/-]+$/.test(value)) {
        return { ok: false, error: `Mục whitelist chứa ký tự không hợp lệ: ${value}` };
    }
    if (/\/0+$/.test(value) || value === '0.0.0.0' || value === '::') {
        return { ok: false, error: `Không cho phép dải mở toàn bộ mạng (${value}) trong whitelist.` };
    }

    if (value.includes('/')) {
        const parts = value.split('/');
        if (parts.length !== 2 || !/^\d{1,3}$/.test(parts[1])) {
            return { ok: false, error: `CIDR không hợp lệ: ${value}` };
        }
        const prefix = Number(parts[1]);
        if (parts[0].includes('.')) {
            const octs = parseIpv4Octets(parts[0]);
            if (!octs || (octs[0] === 0 && octs[1] === 0 && octs[2] === 0 && octs[3] === 0)) {
                return { ok: false, error: `Địa chỉ IPv4 CIDR không hợp lệ: ${value}` };
            }
            if (!Number.isInteger(prefix) || prefix < 1 || prefix > 32) {
                return { ok: false, error: `Prefix IPv4 CIDR không hợp lệ: ${value}` };
            }
        } else if (parts[0].includes(':')) {
            if (!Number.isInteger(prefix) || prefix < 1 || prefix > 128) {
                return { ok: false, error: `Prefix IPv6 CIDR không hợp lệ: ${value}` };
            }
        } else {
            return { ok: false, error: `CIDR không hợp lệ: ${value}` };
        }
        return { ok: true, value };
    }

    if (value.includes('-')) {
        const parts = value.split('-');
        if (parts.length !== 2) {
            return { ok: false, error: `Dải IP không hợp lệ: ${value}` };
        }
        const a = parseIpv4Octets(parts[0]);
        const b = parseIpv4Octets(parts[1]);
        if (!a || !b) {
            return { ok: false, error: `Dải IPv4 không hợp lệ: ${value}` };
        }
        return { ok: true, value };
    }

    if (value.includes('.')) {
        const octs = parseIpv4Octets(value);
        if (!octs) {
            return { ok: false, error: `Địa chỉ IPv4 không hợp lệ: ${value}` };
        }
        return { ok: true, value };
    }

    if (value.includes(':')) {
        return { ok: true, value };
    }

    return { ok: false, error: `Mục whitelist không hợp lệ: ${value}` };
}

/**
 * Extracts security-relevant existing values from config.yaml lines without exposing secrets externally.
 * @param {string[]} lines
 */
function readExistingLanFlags(lines) {
    let listen = false;
    let whitelistMode = true;
    let basicAuthMode = false;
    let enableUserAccounts = false;
    let basicAuthUsername = '';
    let basicAuthPassword = '';
    let topSection = '';
    let subSection = '';

    for (const rawLine of lines) {
        const { code } = splitYamlComment(rawLine);
        if (!code.trim()) continue;
        const indentMatch = rawLine.match(/^(\s*)/);
        const indent = indentMatch ? indentMatch[1].length : 0;
        if (/^\s*-\s+/.test(code)) continue;
        const m = code.trim().match(/^([a-zA-Z0-9_-]+):\s*(.*)$/);
        if (!m) continue;
        const key = m[1];
        const rawVal = m[2].trim();
        const val = unquoteYaml(rawVal);
        const valLower = val.toLowerCase();

        if (indent === 0) {
            topSection = key;
            subSection = '';
            if (key === 'listen' && rawVal) listen = valLower === 'true';
            if (key === 'whitelistMode' && rawVal) whitelistMode = valLower === 'true';
            if (key === 'basicAuthMode' && rawVal) basicAuthMode = valLower === 'true';
            if (key === 'enableUserAccounts' && rawVal) enableUserAccounts = valLower === 'true';
        } else if (indent <= 2) {
            if (!rawVal) {
                if (topSection === 'basicAuthUser' && key === 'username') basicAuthUsername = '';
                else if (topSection === 'basicAuthUser' && key === 'password') basicAuthPassword = '';
                else subSection = key;
            } else if (topSection === 'basicAuthUser') {
                if (key === 'username') basicAuthUsername = val;
                if (key === 'password') basicAuthPassword = val;
            }
        } else if (!subSection && topSection === 'basicAuthUser') {
            if (key === 'username') basicAuthUsername = val;
            if (key === 'password') basicAuthPassword = val;
        }
    }

    return {
        listen,
        whitelistMode,
        basicAuthMode,
        enableUserAccounts,
        basicAuthUsername,
        basicAuthPassword,
    };
}

/**
 * Inserts lines before a trailing empty line (EOF newline) when present.
 * @param {string[]} lines
 * @param {string[]} toInsert
 */
function appendBeforeTrailingNewline(lines, toInsert) {
    if (lines.length > 0 && lines[lines.length - 1] === '') {
        lines.splice(lines.length - 1, 0, ...toInsert);
    } else {
        lines.push(...toInsert);
    }
}

/**
 * Updates or appends a top-level boolean scalar key while preserving trailing comments.
 * @param {string[]} lines
 * @param {string} key
 * @param {boolean} boolVal
 */
function upsertTopLevelBool(lines, key, boolVal) {
    const desired = boolVal ? 'true' : 'false';
    const keyRe = new RegExp(`^${key}:\\s*(.*)$`);
    for (let i = 0; i < lines.length; i++) {
        const raw = lines[i];
        if (/^\s/.test(raw)) continue;
        const { code, comment } = splitYamlComment(raw);
        const m = code.match(keyRe);
        if (!m) continue;
        const current = unquoteYaml(m[1]).toLowerCase();
        if (current !== desired) {
            lines[i] = `${key}: ${desired}${comment}`;
        }
        return;
    }
    appendBeforeTrailingNewline(lines, [`${key}: ${desired}`]);
}

/**
 * Updates or inserts basicAuthUser.username / basicAuthUser.password surgically.
 * @param {string[]} lines
 * @param {{ username?: string, password?: string }} creds
 */
function upsertBasicAuthUser(lines, creds) {
    if (creds.username === undefined && creds.password === undefined) return;

    let sectionStart = -1;
    let sectionEnd = lines.length;
    for (let i = 0; i < lines.length; i++) {
        const raw = lines[i];
        const { code } = splitYamlComment(raw);
        if (!code.trim()) continue;
        const indentMatch = raw.match(/^(\s*)/);
        const indent = indentMatch ? indentMatch[1].length : 0;
        if (indent === 0) {
            if (sectionStart !== -1) {
                sectionEnd = i;
                break;
            }
            if (/^basicAuthUser:\s*$/.test(code.trim())) {
                sectionStart = i;
            }
        }
    }

    if (sectionStart === -1) {
        /** @type {string[]} */
        const block = ['basicAuthUser:'];
        if (creds.username !== undefined) block.push(`  username: ${formatYamlScalar(creds.username)}`);
        if (creds.password !== undefined) block.push(`  password: ${formatYamlScalar(creds.password)}`);
        appendBeforeTrailingNewline(lines, block);
        return;
    }

    let childIndent = '  ';
    let lastChildLine = sectionStart;
    let userIdx = -1;
    let passIdx = -1;

    for (let i = sectionStart + 1; i < sectionEnd; i++) {
        const raw = lines[i];
        const { code } = splitYamlComment(raw);
        if (!code.trim()) continue;
        const indentMatch = raw.match(/^(\s+)/);
        if (!indentMatch) break;
        childIndent = indentMatch[1];
        const m = code.trim().match(/^(username|password):\s*(.*)$/);
        if (m) {
            lastChildLine = i;
            if (m[1] === 'username') userIdx = i;
            if (m[1] === 'password') passIdx = i;
        }
    }

    /** @type {string[]} */
    const missing = [];
    if (creds.username !== undefined) {
        if (userIdx !== -1) {
            const { code, comment } = splitYamlComment(lines[userIdx]);
            const m = code.trim().match(/^username:\s*(.*)$/);
            const currentVal = m ? unquoteYaml(m[1]) : '';
            if (currentVal !== creds.username) {
                lines[userIdx] = `${childIndent}username: ${formatYamlScalar(creds.username)}${comment}`;
            }
        } else {
            missing.push(`${childIndent}username: ${formatYamlScalar(creds.username)}`);
        }
    }
    if (creds.password !== undefined) {
        if (passIdx !== -1) {
            const { code, comment } = splitYamlComment(lines[passIdx]);
            const m = code.trim().match(/^password:\s*(.*)$/);
            const currentVal = m ? unquoteYaml(m[1]) : '';
            if (currentVal !== creds.password) {
                lines[passIdx] = `${childIndent}password: ${formatYamlScalar(creds.password)}${comment}`;
            }
        } else {
            missing.push(`${childIndent}password: ${formatYamlScalar(creds.password)}`);
        }
    }
    if (missing.length > 0) {
        lines.splice(lastChildLine + 1, 0, ...missing);
    }
}

/**
 * Updates `whitelist:` block or flow array cleanly without touching `whitelistDockerHosts`.
 * @param {string[]} lines
 * @param {string[]} toAdd
 * @param {string[]} toRemove
 */
function upsertWhitelist(lines, toAdd, toRemove) {
    if (toAdd.length === 0 && toRemove.length === 0) return;
    const removeSet = new Set(toRemove);

    let headerIdx = -1;
    let headerRawVal = '';
    let headerComment = '';

    for (let i = 0; i < lines.length; i++) {
        const raw = lines[i];
        if (/^\s/.test(raw)) continue;
        const { code, comment } = splitYamlComment(raw);
        const m = code.match(/^whitelist:\s*(.*)$/);
        if (m) {
            headerIdx = i;
            headerRawVal = m[1].trim();
            headerComment = comment;
            break;
        }
    }

    if (headerIdx === -1) {
        if (toAdd.length === 0) return;
        const merged = ['::1', '127.0.0.1'];
        for (const item of toAdd) {
            if (!merged.includes(item)) merged.push(item);
        }
        appendBeforeTrailingNewline(lines, ['whitelist:', ...merged.map((item) => `  - ${item}`)]);
        return;
    }

    // Flow array form: `whitelist: []` or `whitelist: ['::1', '127.0.0.1']`
    if (headerRawVal.startsWith('[') && headerRawVal.endsWith(']')) {
        const flowItems = parseFlowArray(headerRawVal) || [];
        const base = flowItems.filter((item) => !removeSet.has(item));
        if (toAdd.length > 0) {
            /** @type {string[]} */
            const merged = [];
            const seed = base.length === 0 ? ['::1', '127.0.0.1'] : base;
            for (const item of [...seed, ...toAdd]) {
                if (!merged.includes(item)) merged.push(item);
            }
            lines[headerIdx] = `whitelist:${headerComment}`;
            lines.splice(headerIdx + 1, 0, ...merged.map((item) => `  - ${item}`));
        } else if (base.length !== flowItems.length) {
            lines[headerIdx] = base.length === 0
                ? `whitelist: []${headerComment}`
                : `whitelist:${headerComment}`;
            if (base.length > 0) {
                lines.splice(headerIdx + 1, 0, ...base.map((item) => `  - ${item}`));
            }
        }
        return;
    }

    // Multi-line block list form
    /** @type {Array<{ idx: number, value: string }>} */
    const itemLines = [];
    let itemIndent = '  ';
    let lastItemIdx = headerIdx;

    for (let i = headerIdx + 1; i < lines.length; i++) {
        const raw = lines[i];
        const { code } = splitYamlComment(raw);
        const trimmed = code.trim();
        if (!trimmed) continue;
        const listMatch = trimmed.match(/^-\s+(.+)$/);
        if (!listMatch) break;
        const indentMatch = raw.match(/^(\s*)/);
        if (indentMatch && indentMatch[1].length > 0) itemIndent = indentMatch[1];
        itemLines.push({ idx: i, value: unquoteYaml(listMatch[1]) });
        lastItemIdx = i;
    }

    if (removeSet.size > 0 && itemLines.length > 0) {
        const toDelete = itemLines.filter((entry) => removeSet.has(entry.value)).map((entry) => entry.idx);
        for (let k = toDelete.length - 1; k >= 0; k--) {
            lines.splice(toDelete[k], 1);
            if (toDelete[k] <= lastItemIdx) lastItemIdx--;
        }
    }

    if (toAdd.length > 0) {
        const existingSet = new Set(
            itemLines.filter((entry) => !removeSet.has(entry.value)).map((entry) => entry.value),
        );
        /** @type {string[]} */
        const inserts = [];
        if (existingSet.size === 0) {
            for (const loopback of ['::1', '127.0.0.1']) {
                if (!existingSet.has(loopback)) {
                    existingSet.add(loopback);
                    inserts.push(`${itemIndent}- ${loopback}`);
                }
            }
        }
        for (const item of toAdd) {
            if (!existingSet.has(item)) {
                existingSet.add(item);
                inserts.push(`${itemIndent}- ${item}`);
            }
        }
        if (inserts.length > 0) {
            lines.splice(lastItemIdx + 1, 0, ...inserts);
        }
    }
}

/**
 * Surgically updates LAN/auth settings in SillyTavern `config.yaml` with hard security rejections.
 * Preserves CRLF/LF, comments, indentation, `whitelistDockerHosts`, and backup retention settings.
 * @param {string} text
 * @param {LanConfigUpdateOptions} [opts]
 * @returns {LanConfigUpdateResult}
 */
export function updateLanConfigYaml(text, opts = {}) {
    const usesCrlf = text.includes('\r\n');
    const lines = text.replace(/\r\n/g, '\n').split('\n');

    /** @type {string[]} */
    const validatedAdd = [];
    if (Array.isArray(opts.addWhitelistEntries)) {
        for (const rawEntry of opts.addWhitelistEntries) {
            const chk = validateWhitelistEntry(rawEntry);
            if (!chk.ok) {
                return { ok: false, content: text, changed: false, error: chk.error };
            }
            if (!validatedAdd.includes(chk.value)) validatedAdd.push(chk.value);
        }
    }

    /** @type {string[]} */
    const validatedRemove = [];
    if (Array.isArray(opts.removeWhitelistEntries)) {
        for (const rawEntry of opts.removeWhitelistEntries) {
            if (typeof rawEntry === 'string' && rawEntry.trim() && !/[\r\n\0]/.test(rawEntry)) {
                validatedRemove.push(rawEntry.trim());
            }
        }
    }

    if (opts.basicAuthUsername !== undefined && /[\r\n\0]/.test(String(opts.basicAuthUsername))) {
        return { ok: false, content: text, changed: false, error: 'Tên đăng nhập Basic Auth không hợp lệ.' };
    }
    if (opts.basicAuthPassword !== undefined && /[\r\n\0]/.test(String(opts.basicAuthPassword))) {
        return { ok: false, content: text, changed: false, error: 'Mật khẩu Basic Auth không hợp lệ.' };
    }

    const existing = readExistingLanFlags(lines);
    const effectiveListen = typeof opts.listen === 'boolean' ? opts.listen : existing.listen;
    const effectiveWhitelistMode = typeof opts.whitelistMode === 'boolean' ? opts.whitelistMode : existing.whitelistMode;
    const effectiveBasicAuthMode = typeof opts.basicAuthMode === 'boolean' ? opts.basicAuthMode : existing.basicAuthMode;
    const effectiveEnableUserAccounts = typeof opts.enableUserAccounts === 'boolean'
        ? opts.enableUserAccounts
        : existing.enableUserAccounts;
    const effectiveUsername = opts.basicAuthUsername !== undefined
        ? String(opts.basicAuthUsername)
        : existing.basicAuthUsername;
    const effectivePassword = opts.basicAuthPassword !== undefined
        ? String(opts.basicAuthPassword)
        : existing.basicAuthPassword;

    const userNorm = effectiveUsername.trim();
    const passNorm = effectivePassword.trim();
    const basicAuthIsDefaultOrEmpty = !userNorm || !passNorm || (userNorm === 'user' && passNorm === 'password');

    const turningOffLanOnly = opts.listen === false
        && opts.basicAuthMode !== true
        && opts.basicAuthUsername === undefined
        && opts.basicAuthPassword === undefined;

    if (effectiveBasicAuthMode && basicAuthIsDefaultOrEmpty && !turningOffLanOnly) {
        return {
            ok: false,
            content: text,
            changed: false,
            error: 'Không cho phép bật basicAuthMode khi username/password đang trống hoặc vẫn là mặc định user/password.',
        };
    }

    if (effectiveListen && !effectiveWhitelistMode) {
        const hasSafeBasicAuth = effectiveBasicAuthMode && !basicAuthIsDefaultOrEmpty;
        if (!hasSafeBasicAuth && !effectiveEnableUserAccounts) {
            return {
                ok: false,
                content: text,
                changed: false,
                error: 'Không cho phép mở listen: true kèm whitelistMode: false mà chưa bật basicAuthMode (đã đổi mật khẩu) hoặc enableUserAccounts.',
            };
        }
    }

    if (typeof opts.listen === 'boolean') {
        upsertTopLevelBool(lines, 'listen', opts.listen);
    }
    if (typeof opts.whitelistMode === 'boolean') {
        upsertTopLevelBool(lines, 'whitelistMode', opts.whitelistMode);
    }
    if (typeof opts.basicAuthMode === 'boolean') {
        upsertTopLevelBool(lines, 'basicAuthMode', opts.basicAuthMode);
    }
    if (opts.basicAuthUsername !== undefined || opts.basicAuthPassword !== undefined) {
        upsertBasicAuthUser(lines, {
            username: opts.basicAuthUsername !== undefined ? String(opts.basicAuthUsername) : undefined,
            password: opts.basicAuthPassword !== undefined ? String(opts.basicAuthPassword) : undefined,
        });
    }
    if (validatedAdd.length > 0 || validatedRemove.length > 0) {
        upsertWhitelist(lines, validatedAdd, validatedRemove);
    }

    const nextContent = lines.join(usesCrlf ? '\r\n' : '\n');
    return {
        ok: true,
        content: nextContent,
        changed: nextContent !== text,
    };
}

/**
 * @param {string} raw
 * @returns {boolean}
 */
function isLoopbackWhitelistEntry(raw) {
    const s = String(raw || '').trim().toLowerCase();
    if (!s) return true;
    if (
        s === '::1'
        || s === '127.0.0.1'
        || s === '::ffff:127.0.0.1'
        || s === 'localhost'
        || s === '127.0.0.0/8'
        || s === '127.0.0.1/32'
        || s === '::1/128'
    ) {
        return true;
    }
    const base = s.split('/')[0];
    const octs = parseIpv4Octets(base);
    if (octs && octs[0] === 127) return true;
    if (s.includes('-')) {
        const parts = s.split('-');
        if (parts.length === 2) {
            const a = parseIpv4Octets(parts[0].trim());
            const b = parseIpv4Octets(parts[1].trim());
            if (a && b && a[0] === 127 && b[0] === 127) return true;
        }
    }
    return false;
}

/**
 * Extracts top-level `whitelist` entries from a SillyTavern config.yaml string.
 * @param {string} text
 * @returns {string[]}
 */
function extractWhitelistFromYamlText(text) {
    const lines = text.replace(/\r\n/g, '\n').split('\n');
    let headerIdx = -1;
    let headerRawVal = '';
    for (let i = 0; i < lines.length; i++) {
        const raw = lines[i];
        if (/^\s/.test(raw)) continue;
        const { code } = splitYamlComment(raw);
        const m = code.match(/^whitelist:\s*(.*)$/);
        if (m) {
            headerIdx = i;
            headerRawVal = m[1].trim();
            break;
        }
    }
    if (headerIdx === -1) return [];
    if (headerRawVal.startsWith('[') && headerRawVal.endsWith(']')) {
        return parseFlowArray(headerRawVal) || [];
    }
    /** @type {string[]} */
    const items = [];
    for (let i = headerIdx + 1; i < lines.length; i++) {
        const { code } = splitYamlComment(lines[i]);
        const trimmed = code.trim();
        if (!trimmed) continue;
        const listMatch = trimmed.match(/^-\s+(.+)$/);
        if (!listMatch) break;
        const val = unquoteYaml(listMatch[1]);
        if (val) items.push(val);
    }
    return items;
}

/**
 * @param {string} stPath
 * @returns {boolean}
 */
function isStVersion120Plus(stPath) {
    try {
        const pkgPath = path.join(stPath, 'package.json');
        if (!fs.existsSync(pkgPath)) return false;
        const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
        const m = /^(\d+)\.(\d+)/.exec(String(pkg?.version || '').trim());
        if (!m) return false;
        const major = Number(m[1]);
        const minor = Number(m[2]);
        return major > 1 || (major === 1 && minor >= 20);
    } catch {
        return false;
    }
}

/**
 * Inspects SillyTavern LAN readiness, config.yaml state, NICs, Windows Firewall, and safety warnings.
 * @param {string} rawStPath
 * @param {{
 *   rawIfaces?: RawNetworkInterfaceMap | (() => RawNetworkInterfaceMap),
 *   isPortBusy?: (port: number) => Promise<boolean>,
 *   platform?: string,
 *   isAndroid?: boolean,
 *   androidFallback?: boolean,
 *   env?: Record<string, string | undefined>,
 *   execFileFn?: (file: string, args: string[], options?: Record<string, any>) => Promise<{ stdout?: string, stderr?: string }>,
 *   execFileSyncFn?: (file: string, args: string[], options?: Record<string, any>) => string | Buffer,
 * }} [opts]
 * @returns {Promise<LanSetupStatus>}
 */
export async function inspectLanSetup(rawStPath, opts = {}) {
    let ws;
    try {
        ws = resolveStWorkspace(rawStPath, 'default-user', { requireServerJs: false });
    } catch (err) {
        return {
            ok: false,
            error: err?.message || 'Không tìm thấy thư mục SillyTavern.',
        };
    }

    const isAndroidHost = resolveIsAndroidHost(opts);
    const hasLanWhitelist = ws.config.whitelist.some((entry) => !isLoopbackWhitelistEntry(entry));
    const config = { ...ws.config, hasLanWhitelist };
    const port = isValidLanPort(config.port) ? config.port : 8000;
    const scheme = config.sslEnabled ? 'https' : 'http';
    const ifaceRes = getLanInterfaces(opts.rawIfaces, {
        platform: opts.platform,
        isAndroid: opts.isAndroid,
        androidFallback: opts.androidFallback,
        env: opts.env,
        execFileSyncFn: opts.execFileSyncFn,
    });
    const portProbeFn = opts.isPortBusy || ((/** @type {number} */ p) => isTcpPortBusy(p));

    const [firewall, stRunning] = await Promise.all([
        inspectWindowsFirewall(port, {
            platform: opts.platform,
            isAndroid: isAndroidHost,
            env: opts.env,
            execFileFn: opts.execFileFn,
        }),
        portProbeFn(port).catch(() => false),
    ]);

    const hasLegacyWhitelistTxt = fs.existsSync(path.join(ws.stPath, 'whitelist.txt'));
    const wlMode = String(config.privateAddressWhitelistMode || '').trim().toLowerCase();
    const privateAddressWarning = (wlMode === 'auto' || wlMode === 'strict')
        || (!wlMode && isStVersion120Plus(ws.stPath) && (config.listen || config.enableUserAccounts));

    /** @type {LanUrlEntry[]} */
    const urls = ifaceRes.interfaces.map((iface) => ({
        name: iface.name,
        address: iface.address,
        url: `${scheme}://${iface.address}:${port}`,
        subnetCidr: iface.subnetCidr,
        isVirtual: iface.isVirtual,
        isPrimary: Boolean(
            ifaceRes.primary
            && iface.address === ifaceRes.primary.address
            && iface.name === ifaceRes.primary.name,
        ),
        tag: iface.tag,
    }));

    const primaryUrl = ifaceRes.primary ? `${scheme}://${ifaceRes.primary.address}:${port}` : null;

    /** @type {LanWarningItem[]} */
    const warnings = [];

    if (firewall.supported && firewall.networkCategory === 'public') {
        warnings.push({
            code: 'public_wifi',
            severity: 'high',
            title: 'Mạng Windows đang ở chế độ Public',
            message: 'Windows Firewall chỉ mở cổng cho mạng Private (LocalSubnet). Nếu đây là Wi-Fi ở nhà, hãy chuyển Network Profile sang Private trong Windows Settings; không mở LAN ở Wi-Fi công cộng.',
        });
    } else if (
        firewall.supported
        && firewall.networkCategory !== 'public'
        && Array.isArray(firewall.publicInterfaces)
        && firewall.publicInterfaces.length > 0
    ) {
        const ifaceLabels = firewall.publicInterfaces
            .map((p) => String(p?.interfaceAlias || p?.name || '').trim())
            .filter(Boolean);
        const ifaceListText = ifaceLabels.length > 0 ? ifaceLabels.join(', ') : 'LAN / USB Tethering';
        warnings.push({
            code: 'public_secondary_nic',
            severity: 'medium',
            title: `Card mạng ${ifaceListText} đang ở chế độ Public`,
            message: `Card mạng ${ifaceListText} đang đặt là Public nên quy tắc Windows Firewall chỉ mở cho Private (LocalSubnet) có thể chặn kết nối LAN hoặc USB Tethering qua card này. Nếu muốn dùng card mạng đó, hãy chuyển sang Private trong Windows Settings.`,
        });
    }

    if (hasLegacyWhitelistTxt) {
        warnings.push({
            code: 'legacy_whitelist_txt',
            severity: 'high',
            title: 'Phát hiện file whitelist.txt cũ trong thư mục SillyTavern',
            message: 'SillyTavern ưu tiên file whitelist.txt cũ thay cho mục whitelist trong config.yaml. Hãy đổi tên/xóa whitelist.txt hoặc thêm dải IP LAN trực tiếp vào đó để tránh bị chặn 403.',
        });
    }

    if (config.basicAuthMode && config.basicAuthIsDefault) {
        warnings.push({
            code: 'default_basic_auth',
            severity: 'high',
            title: 'Basic Auth đang dùng tài khoản mặc định hoặc trống',
            message: 'basicAuthMode đang bật nhưng username/password vẫn là user/password hoặc bị bỏ trống. Hãy đặt tài khoản & mật khẩu riêng mạnh trước khi mở LAN.',
        });
    }

    if (config.hostWhitelistEnabled) {
        warnings.push({
            code: 'host_whitelist_enabled',
            severity: 'medium',
            title: 'hostWhitelist.enabled đang bật',
            message: 'SillyTavern có thể từ chối truy cập qua địa chỉ IP LAN nếu IP đó chưa nằm trong hostWhitelist.hosts của config.yaml.',
        });
    }

    if (privateAddressWarning) {
        warnings.push({
            code: 'private_address_whitelist_llm',
            severity: 'info',
            title: 'Lưu ý ST 1.20+: privateAddressWhitelist cho Ollama / LMStudio / ComfyUI qua LAN',
            message: 'Chế độ privateAddressWhitelist trên ST 1.20+ có thể chặn kết nối từ SillyTavern tới backend AI/ComfyUI chạy trên máy khác trong LAN. Nếu dùng backend LAN, hãy thêm dải IP vào privateAddressWhitelist.allowedRanges.',
        });
    }

    if (config.listen && !config.whitelistMode && !config.basicAuthMode && !config.enableUserAccounts) {
        warnings.push({
            code: 'open_lan_no_auth',
            severity: 'high',
            title: 'LAN đang mở không có Whitelist lẫn mật khẩu',
            message: 'Bất kỳ thiết bị nào trong mạng đều có thể truy cập SillyTavern. Hãy bật whitelistMode theo dải LAN hoặc bật basicAuthMode với mật khẩu mạnh.',
        });
    }

    if (firewall.supported && config.listen && !firewall.hasPortRule && !firewall.hasManagedRule) {
        warnings.push({
            code: 'firewall_port_blocked',
            severity: 'medium',
            title: `Windows Firewall chưa có quy tắc mở cổng ${port}`,
            message: `Điện thoại trong cùng Wi-Fi có thể không truy cập được cổng ${port} cho đến khi thêm quy tắc Inbound Private (LocalSubnet) trên Windows Firewall.`,
        });
    }

    if (ifaceRes.interfaces.length === 0) {
        warnings.push({
            code: 'no_lan_interface',
            severity: 'medium',
            title: 'Không phát hiện địa chỉ IPv4 LAN',
            message: ifaceRes.error
                ? `Không đọc được danh sách card mạng (${ifaceRes.error}). Hãy nhập địa chỉ IPv4 LAN thủ công ở ô bên trên.`
                : (isAndroidHost
                    ? 'Android 11+ / Termux có thể ẩn danh sách card mạng. Hãy xem địa chỉ IP Wi-Fi trong Cài đặt Android rồi nhập thủ công ở ô bên trên để tạo mã QR và mở dải /24.'
                    : 'Hãy kiểm tra máy tính đã kết nối Wi-Fi hoặc dây mạng LAN chưa.'),
        });
    }

    const primaryCovered = Boolean(
        ifaceRes.primary
        && (config.whitelist.includes(ifaceRes.primary.subnetCidr)
            || config.whitelist.includes(ifaceRes.primary.address)),
    );
    const hasSafeAuth = Boolean(
        (config.basicAuthMode && !config.basicAuthIsDefault) || config.enableUserAccounts,
    );
    const ready = Boolean(
        config.exists
        && config.listen
        && ifaceRes.primary
        && (config.whitelistMode ? primaryCovered : hasSafeAuth),
    );

    return {
        ok: true,
        isAndroid: isAndroidHost,
        stPath: ws.stPath,
        configPath: ws.configPath,
        configExists: config.exists,
        config,
        port,
        scheme,
        stRunning: Boolean(stRunning),
        interfaces: ifaceRes.interfaces,
        primaryInterface: ifaceRes.primary,
        detectionSource: ifaceRes.detectionSource || 'none',
        ...(ifaceRes.error ? { interfacesError: ifaceRes.error } : {}),
        firewall,
        hasLegacyWhitelistTxt,
        privateAddressWarning,
        primaryUrl,
        urls,
        warnings,
        ready,
    };
}

/**
 * Applies validated LAN configuration changes to `config.yaml` with atomic write & BackupSession rollback.
 * @param {string} rawStPath
 * @param {string} [userHandle]
 * @param {LanConfigUpdateOptions & {
 *   rawIfaces?: RawNetworkInterfaceMap | (() => RawNetworkInterfaceMap),
 *   isPortBusy?: (port: number) => Promise<boolean>,
 *   platform?: string,
 *   isAndroid?: boolean,
 *   androidFallback?: boolean,
 *   env?: Record<string, string | undefined>,
 *   execFileFn?: (file: string, args: string[], options?: Record<string, any>) => Promise<{ stdout?: string, stderr?: string }>,
 *   execFileSyncFn?: (file: string, args: string[], options?: Record<string, any>) => string | Buffer,
 * }} [opts]
 * @returns {Promise<LanApplyResult>}
 */
export async function applyLanSetup(rawStPath, userHandle = 'default-user', opts = {}) {
    let ws;
    try {
        ws = resolveStWorkspace(rawStPath, userHandle || 'default-user', { requireServerJs: false });
    } catch (err) {
        return {
            ok: false,
            changed: false,
            backupId: null,
            needsStRestart: false,
            error: err?.message || 'Không tìm thấy thư mục SillyTavern.',
        };
    }

    if (!fs.existsSync(ws.configPath)) {
        return {
            ok: false,
            changed: false,
            backupId: null,
            needsStRestart: false,
            error: 'Không tìm thấy file config.yaml trong thư mục SillyTavern.',
        };
    }

    const rawText = fs.readFileSync(ws.configPath, 'utf8');
    const updated = updateLanConfigYaml(rawText, {
        listen: opts.listen,
        whitelistMode: opts.whitelistMode,
        addWhitelistEntries: opts.addWhitelistEntries,
        removeWhitelistEntries: opts.removeWhitelistEntries,
        basicAuthMode: opts.basicAuthMode,
        basicAuthUsername: opts.basicAuthUsername,
        basicAuthPassword: opts.basicAuthPassword,
        enableUserAccounts: opts.enableUserAccounts,
    });

    if (!updated.ok) {
        return {
            ok: false,
            changed: false,
            backupId: null,
            needsStRestart: false,
            error: updated.error,
        };
    }

    const effectiveListen = typeof opts.listen === 'boolean' ? opts.listen : ws.config.listen;
    const effectiveWhitelistMode = typeof opts.whitelistMode === 'boolean' ? opts.whitelistMode : ws.config.whitelistMode;
    if (effectiveListen === true && effectiveWhitelistMode === true) {
        const finalWhitelist = extractWhitelistFromYamlText(updated.content);
        const hasNonLoopback = finalWhitelist.some((entry) => !isLoopbackWhitelistEntry(entry));
        if (!hasNonLoopback) {
            return {
                ok: false,
                code: 'NO_LAN_WHITELIST',
                changed: false,
                backupId: null,
                needsStRestart: false,
                error: 'Không thể bật LAN khi whitelist chỉ có địa chỉ nội bộ (127.0.0.1 / ::1). Hãy chọn card mạng hoặc nhập thủ công IPv4 LAN (ví dụ: 192.168.1.44) để thêm dải /24 vào whitelist.',
            };
        }
    }

    /** @type {string | null} */
    let backupId = null;
    if (updated.changed) {
        const backup = new BackupSession(ws.stPath, ws.userHandle, ['lan_config_setup']);
        backup.backupFile(ws.configPath);
        writeFileAtomic(ws.configPath, updated.content);
        backupId = backup.saveManifest();
    }

    const status = await inspectLanSetup(ws.stPath, {
        rawIfaces: opts.rawIfaces,
        isPortBusy: opts.isPortBusy,
        platform: opts.platform,
        isAndroid: opts.isAndroid,
        androidFallback: opts.androidFallback,
        env: opts.env,
        execFileFn: opts.execFileFn,
        execFileSyncFn: opts.execFileSyncFn,
    });

    return {
        ok: true,
        changed: updated.changed,
        backupId,
        needsStRestart: updated.changed,
        status,
    };
}

// @ts-check
import fs from 'node:fs';
import path from 'node:path';

/**
 * Strips unquoted YAML inline comments (`#...` at start of line or after whitespace).
 * @param {string} line
 * @returns {string}
 */
function stripYamlComment(line) {
    let inSingle = false;
    let inDouble = false;
    for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === "'" && !inDouble) {
            inSingle = !inSingle;
        } else if (ch === '"' && !inSingle && line[i - 1] !== '\\') {
            inDouble = !inDouble;
        } else if (ch === '#' && !inSingle && !inDouble && (i === 0 || /\s/.test(line[i - 1]))) {
            return line.slice(0, i);
        }
    }
    return line;
}

/**
 * @param {string} raw
 * @returns {string}
 */
function unquoteYamlScalar(raw) {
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
 * Parses a single-line YAML flow array such as `[]` or `['::1', '127.0.0.1']`.
 * @param {string} raw
 * @returns {string[] | null}
 */
function parseYamlFlowArray(raw) {
    const trimmed = raw.trim();
    if (!trimmed.startsWith('[') || !trimmed.endsWith(']')) return null;
    const inner = trimmed.slice(1, -1).trim();
    if (!inner) return [];
    /** @type {string[]} */
    const out = [];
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
            const item = unquoteYamlScalar(buf);
            if (item) out.push(item);
            buf = '';
        } else {
            buf += ch;
        }
    }
    const last = unquoteYamlScalar(buf);
    if (last) out.push(last);
    return out;
}

/**
 * @param {string} configPath
 * @returns {ParsedStConfig}
 */
export function parseConfigYaml(configPath) {
    /** @type {ParsedStConfig} */
    const result = {
        exists: false,
        port: 8000,
        dataRoot: './data',
        memoryCacheCapacity: '100mb',
        lazyLoadCharacters: false,
        useDiskCache: true,
        numberOfBackups: 50,
        maxTotalBackups: -1,
        thumbnailQuality: 95,
        listen: false,
        enableUserAccounts: false,
        enableKeepAlive: null,
        privateAddressWhitelistMode: null,
        trustedProxies: [],
        maxUploadFileSizeMb: null,
        whitelistMode: true,
        whitelist: [],
        basicAuthMode: false,
        basicAuthUsername: '',
        basicAuthIsDefault: true,
        sslEnabled: false,
        protocolIpv4: true,
        protocolIpv6: false,
        hostWhitelistEnabled: false,
        enableForwardedWhitelist: true,
    };
    if (!fs.existsSync(configPath)) return result;
    result.exists = true;

    const lines = fs.readFileSync(configPath, 'utf8').split(/\r?\n/);
    let topSection = '';
    let subSection = '';
    let basicAuthPassword = '';

    for (const rawLine of lines) {
        const stripped = stripYamlComment(rawLine);
        if (!stripped.trim()) continue;
        const indentMatch = rawLine.match(/^(\s*)/);
        const indent = indentMatch ? indentMatch[1].length : 0;
        const listMatch = stripped.trim().match(/^-\s+(.+)$/);
        if (listMatch) {
            const item = unquoteYamlScalar(listMatch[1]);
            if (topSection === 'forwardedHeaders' && subSection === 'trustedProxies' && item) {
                result.trustedProxies.push(item);
            } else if (topSection === 'whitelist' && !subSection && item) {
                result.whitelist.push(item);
            }
            continue;
        }
        const m = stripped.trim().match(/^([a-zA-Z0-9_-]+):\s*(.*)$/);
        if (!m) continue;
        const key = m[1];
        const rawVal = m[2].trim();
        const val = unquoteYamlScalar(rawVal);
        const valLower = val.toLowerCase();

        if (indent === 0) {
            topSection = key;
            subSection = '';
            if (key === 'port' && val) result.port = Number(val) || 8000;
            if (key === 'dataRoot' && val) result.dataRoot = val;
            if (key === 'listen' && val) result.listen = valLower === 'true';
            if (key === 'enableUserAccounts' && val) result.enableUserAccounts = valLower === 'true';
            if (key === 'enableKeepAlive' && val) result.enableKeepAlive = valLower === 'true';
            if (key === 'whitelistMode' && val) result.whitelistMode = valLower === 'true';
            if (key === 'enableForwardedWhitelist' && val) result.enableForwardedWhitelist = valLower === 'true';
            if (key === 'basicAuthMode' && val) result.basicAuthMode = valLower === 'true';
            if (key === 'whitelist' && rawVal) {
                const flowItems = parseYamlFlowArray(rawVal);
                if (flowItems) result.whitelist = flowItems;
            }
        } else if (indent <= 2) {
            if (!rawVal) {
                if (topSection === 'basicAuthUser' && key === 'username') {
                    result.basicAuthUsername = '';
                } else if (topSection === 'basicAuthUser' && key === 'password') {
                    basicAuthPassword = '';
                } else {
                    subSection = key;
                }
            } else {
                if (topSection === 'performance') {
                    if (key === 'memoryCacheCapacity') result.memoryCacheCapacity = val;
                    if (key === 'lazyLoadCharacters') result.lazyLoadCharacters = valLower === 'true';
                    if (key === 'useDiskCache') result.useDiskCache = valLower !== 'false';
                }
                if (topSection === 'thumbnails' && key === 'quality') {
                    result.thumbnailQuality = Number(val) || 95;
                }
                if (topSection === 'privateAddressWhitelist' && key === 'mode') {
                    result.privateAddressWhitelistMode = val;
                }
                if (topSection === 'uploads' && key === 'maxFileSizeMb') {
                    const n = Number(val);
                    if (Number.isFinite(n)) result.maxUploadFileSizeMb = n;
                }
                if (topSection === 'basicAuthUser') {
                    if (key === 'username') result.basicAuthUsername = val;
                    if (key === 'password') basicAuthPassword = val;
                }
                if (topSection === 'ssl' && key === 'enabled') {
                    result.sslEnabled = valLower === 'true';
                }
                if (topSection === 'protocol') {
                    if (key === 'ipv4') result.protocolIpv4 = valLower === 'true';
                    if (key === 'ipv6') result.protocolIpv6 = valLower === 'true';
                }
                if (topSection === 'hostWhitelist' && key === 'enabled') {
                    result.hostWhitelistEnabled = valLower === 'true';
                }
            }
        } else {
            if (topSection === 'backups' && subSection === 'common' && key === 'numberOfBackups') {
                result.numberOfBackups = Number(val);
            }
            if (topSection === 'backups' && subSection === 'chat' && key === 'maxTotalBackups') {
                result.maxTotalBackups = Number(val);
            }
            if (!subSection && topSection === 'basicAuthUser') {
                if (key === 'username') result.basicAuthUsername = val;
                if (key === 'password') basicAuthPassword = val;
            }
            if (!subSection && topSection === 'ssl' && key === 'enabled' && rawVal) {
                result.sslEnabled = valLower === 'true';
            }
            if (!subSection && topSection === 'protocol' && rawVal) {
                if (key === 'ipv4') result.protocolIpv4 = valLower === 'true';
                if (key === 'ipv6') result.protocolIpv6 = valLower === 'true';
            }
            if (!subSection && topSection === 'hostWhitelist' && key === 'enabled' && rawVal) {
                result.hostWhitelistEnabled = valLower === 'true';
            }
        }
    }

    const userNorm = result.basicAuthUsername.trim();
    const passNorm = basicAuthPassword.trim();
    result.basicAuthIsDefault = !userNorm || !passNorm || (userNorm === 'user' && passNorm === 'password');

    return result;
}

/**
 * Lists valid user profile folders inside SillyTavern's data directory.
 */
export function listUserHandles(dataRootAbs) {
    const handles = [];
    if (!fs.existsSync(dataRootAbs)) return handles;
    const skip = new Set(['_cache', '_webpack', '_storage', '_uploads', 'backups']);
    try {
        const entries = fs.readdirSync(dataRootAbs, { withFileTypes: true });
        for (const e of entries) {
            if (!e.isDirectory() || skip.has(e.name) || e.name.startsWith('.')) continue;
            const candidate = path.join(dataRootAbs, e.name);
            if (fs.existsSync(path.join(candidate, 'settings.json')) || fs.existsSync(path.join(candidate, 'characters'))) {
                handles.push(e.name);
            }
        }
    } catch {}
    handles.sort((a, b) => (a === 'default-user' ? -1 : b === 'default-user' ? 1 : a.localeCompare(b)));
    return handles;
}

/**
 * Normalizes a SillyTavern user profile handle and blocks path traversal.
 */
export function sanitizeUserHandle(rawHandle, fallback = 'default-user') {
    const cleaned = String(rawHandle ?? '').replace(/\0/g, '').trim();
    if (!cleaned || cleaned === '.' || cleaned === '..') return fallback;
    if (cleaned.includes('/') || cleaned.includes('\\') || cleaned.includes('..')) {
        const base = path.basename(cleaned);
        if (!base || base === '.' || base === '..') return fallback;
        return base;
    }
    return cleaned;
}

export const ST_SPEEDBOOST_FILES = [
    'manifest.json',
    'style.css',
    'index.js',
    'profiler.js',
    'diagnostics-telemetry.js',
    'observer-coalescer.js',
    'multitab-sync.js',
    'runtime-guards.js',
    'chat-viewport.js',
    'stream-steady-read.js',
    'editor-booster.js',
    'large-import.js',
    'drawer-ui.js',
    'lag-doctor.js',
    'browser-doctor.js',
    'qr-lan-widget.js',
    'ios-thin-client.js',
    'local-ext-filter.js',
    'server-ram-panel.js',
    'browser-cache-manager.js',
    'widget-icon-preview.js',
    'floating-dock.js',
    'dock-picker.js',
    'control-center.js',
    'theme-studio.js',
];

/**
 * Resolves SillyTavern workspace paths from config.yaml and requested user handle.
 */
export function resolveStWorkspace(rawStPath, requestedUser = 'default-user', { requireServerJs = false, autoPickUser = false } = {}) {
    const trimmed = String(rawStPath || '').trim();
    if (!trimmed) {
        throw new Error('Không tìm thấy thư mục: (trống)');
    }
    const stPath = path.resolve(trimmed);
    if (!fs.existsSync(stPath)) {
        throw new Error(`Không tìm thấy thư mục: ${stPath}`);
    }
    if (requireServerJs && !fs.existsSync(path.join(stPath, 'server.js'))) {
        throw new Error('Đường dẫn thư mục SillyTavern không hợp lệ.');
    }

    const configPath = path.join(stPath, 'config.yaml');
    const config = parseConfigYaml(configPath);
    const dataRootAbs = path.resolve(stPath, config.dataRoot || './data');
    const userHandles = listUserHandles(dataRootAbs);

    const safeRequested = sanitizeUserHandle(requestedUser, 'default-user');
    const userHandle = autoPickUser
        ? (userHandles.includes(safeRequested) ? safeRequested : (userHandles[0] || 'default-user'))
        : safeRequested;

    const userDir = path.join(dataRootAbs, userHandle);
    return {
        stPath,
        configPath,
        config,
        dataRootAbs,
        userHandles,
        userHandle,
        userDir,
        settingsPath: path.join(userDir, 'settings.json'),
        chatsDir: path.join(userDir, 'chats'),
        charsDir: path.join(userDir, 'characters'),
        worldsDir: path.join(userDir, 'worlds'),
        presetsDir: path.join(userDir, 'OpenAI Settings'),
        backupsDir: path.join(userDir, 'backups'),
        cacheDir: path.join(dataRootAbs, '_cache'),
    };
}

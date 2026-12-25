// @ts-check
import fs from 'node:fs';
import path from 'node:path';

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
    };
    if (!fs.existsSync(configPath)) return result;
    result.exists = true;

    const lines = fs.readFileSync(configPath, 'utf8').split(/\r?\n/);
    let topSection = '';
    let subSection = '';

    for (const rawLine of lines) {
        const stripped = rawLine.replace(/#.*$/, '');
        if (!stripped.trim()) continue;
        const indentMatch = rawLine.match(/^(\s*)/);
        const indent = indentMatch ? indentMatch[1].length : 0;
        const listMatch = stripped.trim().match(/^-\s+(.+)$/);
        if (listMatch) {
            const item = listMatch[1].trim().replace(/^['"]|['"]$/g, '');
            if (topSection === 'forwardedHeaders' && subSection === 'trustedProxies' && item) {
                result.trustedProxies.push(item);
            }
            continue;
        }
        const m = stripped.trim().match(/^([a-zA-Z0-9_-]+):\s*(.*)$/);
        if (!m) continue;
        const key = m[1];
        const val = m[2].trim().replace(/^['"]|['"]$/g, '');

        if (indent === 0) {
            topSection = key;
            subSection = '';
            if (key === 'port' && val) result.port = Number(val) || 8000;
            if (key === 'dataRoot' && val) result.dataRoot = val;
            if (key === 'listen' && val) result.listen = val === 'true';
            if (key === 'enableUserAccounts' && val) result.enableUserAccounts = val === 'true';
            if (key === 'enableKeepAlive' && val) result.enableKeepAlive = val === 'true';
        } else if (indent <= 2) {
            if (!val) {
                subSection = key;
            } else {
                if (topSection === 'performance') {
                    if (key === 'memoryCacheCapacity') result.memoryCacheCapacity = val;
                    if (key === 'lazyLoadCharacters') result.lazyLoadCharacters = val === 'true';
                    if (key === 'useDiskCache') result.useDiskCache = val !== 'false';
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
            }
        } else {
            if (topSection === 'backups' && subSection === 'common' && key === 'numberOfBackups') {
                result.numberOfBackups = Number(val);
            }
            if (topSection === 'backups' && subSection === 'chat' && key === 'maxTotalBackups') {
                result.maxTotalBackups = Number(val);
            }
        }
    }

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
    'server-ram-panel.js',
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

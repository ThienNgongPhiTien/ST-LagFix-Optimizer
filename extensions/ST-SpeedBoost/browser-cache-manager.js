// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */

export const PROTECTED_LOCAL_KEYS = Object.freeze(new Set([
    'st_speedboost_prefs_v2',
    'st_sb_floating_dock_v1',
    'st_sb_ui_theme_v1',
    'st_sb_hide_floating_widgets_v1',
    'st_sb_local_ext_filter_v1',
    'st_sb_mobile_th_gate_v1',
    'st_sb_mobile_hydrate_v1',
    'st_sb_ios_recovery_v1',
]));

export const SAFE_ST_LAGFIX_CACHE_KEYS = Object.freeze(new Set([
    'st_sb_laglog_session_v1',
    'st_sb_last_diag_score_v1',
    'st_v9_vibrant_cache_v1',
    'st_sb_tab_forensics_v1',
]));

export const LOCAL_STORAGE_QUOTA_BYTES = 5 * 1024 * 1024;

const HEAVY_KEY_THRESHOLD_BYTES = 10 * 1024;
const SVG_NS = 'http://www.w3.org/2000/svg';

const ST_CORE_EXACT_KEYS = new Set([
    'NavLockOn',
    'language',
    'theme',
    'BigAvatars',
    'MovingUI',
    'NoBlur',
    'AutoScroll',
    'selected_group',
    'selected_character',
    'active_character',
]);

const ST_CORE_PREFIXES = [
    'SillyTavern_',
    'ST_',
    'st_core_',
    'power_user',
    'chat_display',
];

const SAFE_SESSION_CACHE_KEYS = new Set([
    'st_speedboost_host_ram_gb',
    'st_sb_tab_forensics_v1',
]);

const FORBIDDEN_BACKUP_KEYS = new Set([
    '__proto__',
    'constructor',
    'prototype',
]);

const LAGFIX_CACHE_PREFIXES = [
    'st-v9-assets-',
    'st-v8-assets-',
    'st-lagfix-tok-',
];

const IDB_DELETE_TIMEOUT_MS = 12000;

/** @type {WeakMap<object, () => void>} */
const mountedCleanupMap = new WeakMap();

/**
 * @typedef {'protected' | 'safe-cache' | 'card-ext'} StorageKeyCategory
 *
 * @typedef {{
 *   groupId: string,
 *   groupLabel: string,
 *   category: StorageKeyCategory,
 *   locked: boolean,
 *   reason: string,
 * }} StorageKeyClassification
 *
 * @typedef {{
 *   key: string,
 *   bytes: number,
 *   valueLength: number,
 *   category: StorageKeyCategory,
 *   locked: boolean,
 *   groupId: string,
 *   groupLabel: string,
 *   reason: string,
 *   area: 'local' | 'session',
 * }} StorageKeyItem
 *
 * @typedef {{
 *   groupId: string,
 *   groupLabel: string,
 *   category: StorageKeyCategory,
 *   locked: boolean,
 *   reason: string,
 *   keyCount: number,
 *   totalBytes: number,
 *   items: StorageKeyItem[],
 * }} StorageGroupSummary
 *
 * @typedef {{
 *   totalKeys: number,
 *   totalBytes: number,
 *   quotaBytes: number,
 *   usagePct: number,
 *   items: StorageKeyItem[],
 *   groups: StorageGroupSummary[],
 * }} WebStorageScanReport
 *
 * @typedef {{
 *   name: string,
 *   isLagFix: boolean,
 *   safeToClear: boolean,
 * }} CacheBucketSummary
 *
 * @typedef {{
 *   name: string,
 *   version: number | null,
 *   category: 'safe-cache' | 'protected',
 *   locked: boolean,
 *   note: string,
 * }} IndexedDbSummary
 *
 * @typedef {{
 *   storageEstimate: { usageBytes: number, quotaBytes: number } | null,
 *   cacheStorage: { supported: boolean, reason?: string, buckets: CacheBucketSummary[] },
 *   indexedDb: { supported: boolean, enumerated: boolean, note?: string, databases: IndexedDbSummary[] },
 * }} BrowserAdvancedCachesReport
 */

/**
 * @param {number} bytes
 * @returns {string}
 */
function formatBytes(bytes) {
    const n = Number.isFinite(bytes) && bytes > 0 ? bytes : 0;
    if (n < 1024) return `${Math.round(n)} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * @param {string} key
 * @returns {{ groupId: string, groupLabel: string }}
 */
function derivePrefixGroup(key) {
    const match = key.match(/^([^_.:/-]+)[_.:/-]/);
    if (match && match[1].trim().length >= 2) {
        const token = match[1].trim();
        return {
            groupId: `prefix:${token.toLowerCase()}`,
            groupLabel: `Nhóm: ${token}`,
        };
    }
    return {
        groupId: 'prefix:other',
        groupLabel: 'Khóa rời (Card / Extension)',
    };
}

/**
 * Classifies a Web Storage key into protected core, safe ST-LagFix cache, or card/extension group.
 * @param {string} key
 * @param {'local' | 'session'} [area]
 * @returns {StorageKeyClassification}
 */
export function classifyStorageKey(key, area = 'local') {
    const k = String(key ?? '');
    if (area === 'session') {
        if (SAFE_SESSION_CACHE_KEYS.has(k)) {
            return {
                groupId: 'safe:st-lagfix-cache',
                groupLabel: 'Cache tạm ST-LagFix',
                category: 'safe-cache',
                locked: false,
                reason: 'Cache tạm phiên ST-LagFix tự tạo lại được',
            };
        }
        const prefix = derivePrefixGroup(k);
        return {
            groupId: prefix.groupId,
            groupLabel: prefix.groupLabel,
            category: 'card-ext',
            locked: false,
            reason: 'Dữ liệu phiên của Card hoặc Extension',
        };
    }

    if (PROTECTED_LOCAL_KEYS.has(k)) {
        return {
            groupId: 'protected:st-lagfix',
            groupLabel: 'Cài đặt lõi ST-LagFix',
            category: 'protected',
            locked: true,
            reason: 'Cấu hình thiết bị của ST-LagFix (khóa mặc định)',
        };
    }
    if (SAFE_ST_LAGFIX_CACHE_KEYS.has(k)) {
        return {
            groupId: 'safe:st-lagfix-cache',
            groupLabel: 'Cache tạm ST-LagFix',
            category: 'safe-cache',
            locked: false,
            reason: 'Cache tạm tự tạo lại được',
        };
    }
    if (ST_CORE_EXACT_KEYS.has(k) || ST_CORE_PREFIXES.some((p) => k.startsWith(p))) {
        return {
            groupId: 'protected:sillytavern',
            groupLabel: 'Cài đặt lõi SillyTavern',
            category: 'protected',
            locked: true,
            reason: 'Cài đặt giao diện gốc SillyTavern (khóa mặc định)',
        };
    }
    const prefix = derivePrefixGroup(k);
    return {
        groupId: prefix.groupId,
        groupLabel: prefix.groupLabel,
        category: 'card-ext',
        locked: false,
        reason: 'Cache / giao diện của Card hoặc Extension',
    };
}

/**
 * Masks API keys, Bearer tokens, and secret key-value fields before preview rendering.
 * @param {unknown} rawValue
 * @param {number} [maxLen]
 * @returns {string}
 */
export function redactSensitivePreview(rawValue, maxLen = 400) {
    if (rawValue === null || rawValue === undefined) return '';
    const limit = Number.isFinite(Number(maxLen)) && Number(maxLen) > 0 ? Math.floor(Number(maxLen)) : 400;
    const rawStr = String(rawValue);

    const scanCap = Math.max(limit * 4, 4096);
    const overScanCap = rawStr.length > scanCap;
    let text = overScanCap ? rawStr.slice(0, scanCap) : rawStr;

    text = text
        .replace(/\bsk-[A-Za-z0-9_-]{12,}/g, '[REDACTED]')
        .replace(/\bAIza[A-Za-z0-9_-]{20,}/g, '[REDACTED]')
        .replace(/\bhf_[A-Za-z0-9]{12,}/g, '[REDACTED]')
        .replace(/\bghp_[A-Za-z0-9]{12,}/g, '[REDACTED]')
        .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{6,}/gi, 'Bearer [REDACTED]')
        .replace(
            /(api[_-]?key|secret|token|password|authorization|cookie)(\s*["']?\s*[:=]\s*["']?)([^"',}\s&]{6,})/gi,
            (fullMatch, field, sep, val) => {
                if (/^\[REDACTED\]/i.test(val) || /^bearer$/i.test(val)) return fullMatch;
                return `${field}${sep}[REDACTED]`;
            },
        );

    const chars = [...text];
    if (chars.length > limit || overScanCap) {
        return `${chars.slice(0, limit).join('')}…`;
    }
    return text;
}

/**
 * Safely reads a single key from Web Storage without throwing.
 * @param {Storage | null | undefined} storage
 * @param {string} key
 * @returns {string | null}
 */
function safeGetItem(storage, key) {
    try {
        if (!storage || typeof storage.getItem !== 'function') return null;
        return storage.getItem(key);
    } catch {
        return null;
    }
}

/**
 * Scans Web Storage, computes exact UTF-16 byte sizes, and builds smart prefix groups.
 * @param {Storage | null | undefined} storage
 * @param {'local' | 'session'} [area]
 * @returns {WebStorageScanReport}
 */
export function scanWebStorage(storage, area = 'local') {
    const targetArea = area === 'session' ? 'session' : 'local';
    const quotaBytes = LOCAL_STORAGE_QUOTA_BYTES;
    /** @type {WebStorageScanReport} */
    const empty = {
        totalKeys: 0,
        totalBytes: 0,
        quotaBytes,
        usagePct: 0,
        items: [],
        groups: [],
    };
    if (!storage || typeof storage.key !== 'function' || typeof storage.getItem !== 'function') {
        return empty;
    }

    let len = 0;
    try {
        len = Number(storage.length) || 0;
    } catch {
        return empty;
    }

    /** @type {StorageKeyItem[]} */
    const items = [];
    let totalBytes = 0;

    for (let i = 0; i < len; i++) {
        let key;
        try {
            key = storage.key(i);
        } catch {
            continue;
        }
        if (key === null || key === undefined) continue;
        const keyStr = String(key);
        let valStr = '';
        try {
            const raw = storage.getItem(keyStr);
            valStr = raw === null || raw === undefined ? '' : String(raw);
        } catch {
            valStr = '';
        }
        const bytes = (keyStr.length + valStr.length) * 2;
        totalBytes += bytes;
        const cls = classifyStorageKey(keyStr, targetArea);
        items.push({
            key: keyStr,
            bytes,
            valueLength: valStr.length,
            category: cls.category,
            locked: cls.locked,
            groupId: cls.groupId,
            groupLabel: cls.groupLabel,
            reason: cls.reason,
            area: targetArea,
        });
    }

    /** @type {Map<string, StorageGroupSummary>} */
    const initialGroups = new Map();
    for (const item of items) {
        let grp = initialGroups.get(item.groupId);
        if (!grp) {
            grp = {
                groupId: item.groupId,
                groupLabel: item.groupLabel,
                category: item.category,
                locked: item.locked,
                reason: item.reason,
                keyCount: 0,
                totalBytes: 0,
                items: [],
            };
            initialGroups.set(item.groupId, grp);
        }
        grp.items.push(item);
        grp.keyCount++;
        grp.totalBytes += item.bytes;
    }

    /** @type {Map<string, StorageGroupSummary>} */
    const finalGroups = new Map();
    for (const grp of initialGroups.values()) {
        const isTinySingleton = grp.category === 'card-ext'
            && grp.groupId.startsWith('prefix:')
            && grp.groupId !== 'prefix:other'
            && grp.keyCount === 1
            && grp.totalBytes < HEAVY_KEY_THRESHOLD_BYTES;

        if (isTinySingleton) {
            let other = finalGroups.get('prefix:other');
            if (!other) {
                other = {
                    groupId: 'prefix:other',
                    groupLabel: 'Khóa lẻ khác (< 10 KB)',
                    category: 'card-ext',
                    locked: false,
                    reason: grp.reason,
                    keyCount: 0,
                    totalBytes: 0,
                    items: [],
                };
                finalGroups.set('prefix:other', other);
            }
            const solo = grp.items[0];
            solo.groupId = 'prefix:other';
            solo.groupLabel = other.groupLabel;
            other.items.push(solo);
            other.keyCount++;
            other.totalBytes += solo.bytes;
            continue;
        }

        const existing = finalGroups.get(grp.groupId);
        if (existing) {
            for (const it of grp.items) {
                existing.items.push(it);
                existing.keyCount++;
                existing.totalBytes += it.bytes;
            }
        } else {
            finalGroups.set(grp.groupId, grp);
        }
    }

    const otherGroup = finalGroups.get('prefix:other');
    if (otherGroup) {
        otherGroup.groupLabel = otherGroup.items.every((it) => it.bytes < HEAVY_KEY_THRESHOLD_BYTES)
            ? 'Khóa lẻ khác (< 10 KB)'
            : 'Khóa rời (Card / Extension)';
        for (const it of otherGroup.items) it.groupLabel = otherGroup.groupLabel;
    }

    items.sort((a, b) => (b.bytes - a.bytes) || a.key.localeCompare(b.key));
    const groups = [...finalGroups.values()];
    for (const grp of groups) {
        grp.items.sort((a, b) => (b.bytes - a.bytes) || a.key.localeCompare(b.key));
    }
    groups.sort((a, b) => (b.totalBytes - a.totalBytes) || (b.keyCount - a.keyCount) || a.groupId.localeCompare(b.groupId));

    const usagePct = quotaBytes > 0 ? Math.round((totalBytes / quotaBytes) * 1000) / 10 : 0;

    return {
        totalKeys: items.length,
        totalBytes,
        quotaBytes,
        usagePct,
        items,
        groups,
    };
}

/**
 * Serializes Web Storage entries into a versioned backup JSON document.
 * @param {Storage | null | undefined} storage
 * @param {string[] | null} [keys]
 * @returns {string}
 */
export function exportStorageBackupJson(storage, keys = null) {
    /** @type {Record<string, string>} */
    const entries = Object.create(null);
    /** @type {string[]} */
    const keyList = [];

    if (storage && typeof storage.getItem === 'function') {
        if (Array.isArray(keys)) {
            const seen = new Set();
            for (const rawKey of keys) {
                const k = String(rawKey ?? '');
                if (!k || seen.has(k) || FORBIDDEN_BACKUP_KEYS.has(k)) continue;
                seen.add(k);
                const val = safeGetItem(storage, k);
                if (val !== null) keyList.push(k);
            }
        } else if (typeof storage.key === 'function') {
            try {
                const len = Number(storage.length) || 0;
                for (let i = 0; i < len; i++) {
                    const k = storage.key(i);
                    if (k === null || k === undefined) continue;
                    const keyStr = String(k);
                    if (FORBIDDEN_BACKUP_KEYS.has(keyStr)) continue;
                    keyList.push(keyStr);
                }
            } catch {}
        }
    }

    keyList.sort((a, b) => a.localeCompare(b));
    let count = 0;
    for (const k of keyList) {
        const val = safeGetItem(storage, k);
        if (val === null) continue;
        entries[k] = String(val);
        count++;
    }

    return JSON.stringify({
        format: 'st-lagfix-storage-backup',
        version: 1,
        exportedAt: new Date().toISOString(),
        count,
        entries,
    }, null, 2);
}

/**
 * Strictly validates a backup JSON string and rejects prototype-pollution or oversized payloads.
 * @param {string} jsonText
 * @param {{ maxKeys?: number, maxTotalBytes?: number }} [opts]
 * @returns {{ ok: boolean, entries: Array<[string, string]>, skippedCount: number, error?: string }}
 */
export function parseAndValidateBackupJson(jsonText, opts = { maxKeys: 500, maxTotalBytes: 6 * 1024 * 1024 }) {
    const maxKeys = Number.isFinite(Number(opts?.maxKeys)) && Number(opts?.maxKeys) > 0
        ? Math.floor(Number(opts?.maxKeys))
        : 500;
    const maxTotalBytes = Number.isFinite(Number(opts?.maxTotalBytes)) && Number(opts?.maxTotalBytes) > 0
        ? Math.floor(Number(opts?.maxTotalBytes))
        : (6 * 1024 * 1024);

    if (typeof jsonText !== 'string' || !jsonText.trim()) {
        return { ok: false, entries: [], skippedCount: 0, error: 'Nội dung tệp sao lưu JSON trống hoặc không hợp lệ.' };
    }
    if (jsonText.length > maxTotalBytes * 4) {
        return {
            ok: false,
            entries: [],
            skippedCount: 0,
            error: `Tệp sao lưu vượt quá giới hạn dung lượng (${formatBytes(maxTotalBytes)}).`,
        };
    }

    let parsed;
    try {
        parsed = JSON.parse(jsonText);
    } catch {
        return { ok: false, entries: [], skippedCount: 0, error: 'Cú pháp JSON không hợp lệ.' };
    }

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return { ok: false, entries: [], skippedCount: 0, error: 'Bản sao lưu phải là đối tượng JSON hợp lệ.' };
    }

    for (const topKey of Object.keys(parsed)) {
        if (FORBIDDEN_BACKUP_KEYS.has(topKey)) {
            return {
                ok: false,
                entries: [],
                skippedCount: 0,
                error: `Từ chối bản sao lưu chứa khóa không an toàn: ${topKey}`,
            };
        }
    }

    /** @type {Record<string, unknown>} */
    let sourceObj;
    const hasEntriesProp = Object.prototype.hasOwnProperty.call(parsed, 'entries');
    if (hasEntriesProp || parsed.format === 'st-lagfix-storage-backup') {
        if (parsed.version !== undefined && parsed.version !== 1) {
            return { ok: false, entries: [], skippedCount: 0, error: 'Phiên bản bản sao lưu không được hỗ trợ.' };
        }
        if (!parsed.entries || typeof parsed.entries !== 'object' || Array.isArray(parsed.entries)) {
            return { ok: false, entries: [], skippedCount: 0, error: 'Trường entries trong bản sao lưu phải là đối tượng JSON.' };
        }
        sourceObj = parsed.entries;
    } else {
        sourceObj = parsed;
    }

    /** @type {Array<[string, string]>} */
    const entries = [];
    let skippedCount = 0;
    let totalBytes = 0;

    for (const key of Object.keys(sourceObj)) {
        if (FORBIDDEN_BACKUP_KEYS.has(key)) {
            return {
                ok: false,
                entries: [],
                skippedCount: 0,
                error: `Từ chối bản sao lưu chứa khóa không an toàn: ${key}`,
            };
        }
        if (key.length === 0) {
            skippedCount++;
            continue;
        }
        const rawVal = sourceObj[key];
        if (typeof rawVal !== 'string') {
            skippedCount++;
            continue;
        }
        if (entries.length + 1 > maxKeys) {
            return {
                ok: false,
                entries: [],
                skippedCount,
                error: `Bản sao lưu vượt quá giới hạn tối đa ${maxKeys} khóa.`,
            };
        }
        totalBytes += (key.length + rawVal.length) * 2;
        if (totalBytes > maxTotalBytes) {
            return {
                ok: false,
                entries: [],
                skippedCount,
                error: `Bản sao lưu vượt quá giới hạn dung lượng (${formatBytes(maxTotalBytes)}).`,
            };
        }
        entries.push([key, rawVal]);
    }

    return { ok: true, entries, skippedCount };
}

/**
 * @param {string} name
 * @param {number | null} version
 * @returns {IndexedDbSummary}
 */
function classifyIndexedDb(name, version = null) {
    if (name === 'st_v9_preset_mirror_v1') {
        return {
            name,
            version,
            category: 'safe-cache',
            locked: false,
            note: 'Bản sao đệm Preset của ST-LagFix (tự tạo lại được khi tải lại).',
        };
    }
    if (name === 'SillyTavern_ChatCompletions') {
        return {
            name,
            version,
            category: 'protected',
            locked: true,
            note: 'Dữ liệu lõi SillyTavern (khóa mặc định).',
        };
    }
    if (name === 'itemizedPrompts') {
        return {
            name,
            version,
            category: 'protected',
            locked: true,
            note: 'Lịch sử Prompt chi tiết của SillyTavern (khóa mặc định).',
        };
    }
    if (name === 'localforage' || name === 'keyval-store') {
        return {
            name,
            version,
            category: 'protected',
            locked: true,
            note: 'Kho dữ liệu mở rộng / Extension (khóa mặc định).',
        };
    }
    return {
        name,
        version,
        category: 'protected',
        locked: true,
        note: 'Cơ sở dữ liệu bên thứ 3 / trình duyệt (khóa mặc định để an toàn).',
    };
}

/**
 * Probes navigator.storage.estimate, window.caches, and indexedDB with full HTTP-LAN and WebKit fallbacks.
 * @param {any} [win]
 * @returns {Promise<BrowserAdvancedCachesReport>}
 */
export async function scanBrowserAdvancedCaches(win) {
    const scope = win !== undefined ? win : (typeof globalThis !== 'undefined' ? globalThis : null);

    /** @type {{ usageBytes: number, quotaBytes: number } | null} */
    let storageEstimate = null;
    try {
        if (scope?.navigator?.storage && typeof scope.navigator.storage.estimate === 'function') {
            const est = await scope.navigator.storage.estimate();
            const usageBytes = Number(est?.usage);
            const quotaBytes = Number(est?.quota);
            if (Number.isFinite(usageBytes) && usageBytes >= 0 && Number.isFinite(quotaBytes) && quotaBytes >= 0) {
                storageEstimate = { usageBytes, quotaBytes };
            }
        }
    } catch {
        storageEstimate = null;
    }

    /** @type {{ supported: boolean, reason?: string, buckets: CacheBucketSummary[] }} */
    let cacheStorage;
    if (!scope?.caches || typeof scope.caches.keys !== 'function') {
        cacheStorage = {
            supported: false,
            reason: 'Trình duyệt tắt Cache Storage trên HTTP LAN (chỉ hoạt động trên localhost hoặc HTTPS).',
            buckets: [],
        };
    } else {
        try {
            const names = await scope.caches.keys();
            /** @type {CacheBucketSummary[]} */
            const buckets = (Array.isArray(names) ? names : [])
                .map((raw) => String(raw ?? '').trim())
                .filter(Boolean)
                .map((name) => {
                    const isLagFix = LAGFIX_CACHE_PREFIXES.some((p) => name.startsWith(p));
                    return { name, isLagFix, safeToClear: isLagFix };
                });
            buckets.sort((a, b) => (Number(b.isLagFix) - Number(a.isLagFix)) || a.name.localeCompare(b.name));
            cacheStorage = { supported: true, buckets };
        } catch {
            cacheStorage = {
                supported: false,
                reason: 'Không thể truy cập Cache Storage trong bối cảnh trình duyệt hiện tại.',
                buckets: [],
            };
        }
    }

    /** @type {{ supported: boolean, enumerated: boolean, note?: string, databases: IndexedDbSummary[] }} */
    let indexedDb;
    const idb = scope?.indexedDB;
    if (!idb) {
        indexedDb = {
            supported: false,
            enumerated: false,
            note: 'Trình duyệt không hỗ trợ IndexedDB hoặc đang tắt trong chế độ ẩn danh.',
            databases: [],
        };
    } else if (typeof idb.databases === 'function') {
        try {
            const rawDbs = await idb.databases();
            /** @type {IndexedDbSummary[]} */
            const databases = (Array.isArray(rawDbs) ? rawDbs : [])
                .filter((d) => d && typeof d.name === 'string' && d.name.trim().length > 0)
                .map((d) => {
                    const ver = Number(d.version);
                    return classifyIndexedDb(d.name.trim(), Number.isFinite(ver) && ver >= 0 ? ver : null);
                });
            databases.sort((a, b) => (Number(a.locked) - Number(b.locked)) || a.name.localeCompare(b.name));
            indexedDb = { supported: true, enumerated: true, databases };
        } catch {
            /** @type {IndexedDbSummary[]} */
            const fallbackDbs = scope?.__ST_V9_PRESET_MIRROR__
                ? [classifyIndexedDb('st_v9_preset_mirror_v1', null)]
                : [];
            indexedDb = {
                supported: true,
                enumerated: false,
                note: 'Trình duyệt này không hỗ trợ liệt kê tự động IndexedDB.',
                databases: fallbackDbs,
            };
        }
    } else {
        /** @type {IndexedDbSummary[]} */
        const fallbackDbs = scope?.__ST_V9_PRESET_MIRROR__
            ? [classifyIndexedDb('st_v9_preset_mirror_v1', null)]
            : [];
        indexedDb = {
            supported: true,
            enumerated: false,
            note: 'Trình duyệt này không hỗ trợ liệt kê tự động IndexedDB.',
            databases: fallbackDbs,
        };
    }

    return { storageEstimate, cacheStorage, indexedDb };
}

/**
 * Deletes an IndexedDB database and resolves cleanly on success, error, or blocked connection.
 * @param {any} idb
 * @param {string} name
 * @returns {Promise<{ ok: boolean, blocked?: boolean, error?: string }>}
 */
export function deleteIndexedDbSafe(idb, name) {
    const dbName = String(name ?? '').trim();
    if (!idb || typeof idb.deleteDatabase !== 'function') {
        return Promise.resolve({ ok: false, error: 'Trình duyệt không hỗ trợ xóa IndexedDB.' });
    }
    if (!dbName) {
        return Promise.resolve({ ok: false, error: 'Tên cơ sở dữ liệu IndexedDB không hợp lệ.' });
    }

    return new Promise((resolve) => {
        let settled = false;
        /** @type {ReturnType<typeof setTimeout> | null} */
        let timer = null;

        /** @param {{ ok: boolean, blocked?: boolean, error?: string }} result */
        const finish = (result) => {
            if (settled) return;
            settled = true;
            if (timer !== null) {
                clearTimeout(timer);
                timer = null;
            }
            resolve(result);
        };

        /** @type {any} */
        let req;
        try {
            req = idb.deleteDatabase(dbName);
        } catch (err) {
            finish({ ok: false, error: String(err?.message || 'Không thể yêu cầu xóa IndexedDB.') });
            return;
        }

        if (!req || typeof req !== 'object') {
            finish({ ok: false, error: 'Yêu cầu xóa IndexedDB không trả về đối tượng hợp lệ.' });
            return;
        }

        timer = setTimeout(() => {
            finish({
                ok: false,
                blocked: true,
                error: 'Hết thời gian chờ xóa IndexedDB — hãy đóng các tab SillyTavern khác hoặc bấm F5 rồi thử lại.',
            });
        }, IDB_DELETE_TIMEOUT_MS);
        if (timer && typeof /** @type {any} */ (timer).unref === 'function') {
            /** @type {any} */ (timer).unref();
        }

        const onSuccess = () => {
            finish({ ok: true });
        };
        const onError = () => {
            finish({ ok: false, error: String(req.error?.message || 'Lỗi khi xóa IndexedDB.') });
        };
        const onBlocked = () => {
            finish({
                ok: false,
                blocked: true,
                error: 'Cơ sở dữ liệu đang bị khóa bởi tab SillyTavern khác hoặc phiên hiện tại — hãy đóng tab khác hoặc bấm F5 rồi thử lại.',
            });
        };

        if (typeof req.addEventListener === 'function') {
            req.addEventListener('success', onSuccess, { once: true });
            req.addEventListener('error', onError, { once: true });
            req.addEventListener('blocked', onBlocked, { once: true });
        } else {
            Object.assign(req, {
                onsuccess: onSuccess,
                onerror: onError,
                onblocked: onBlocked,
            });
        }
    });
}

/**
 * @param {any} err
 * @returns {boolean}
 */
function isQuotaError(err) {
    if (!err) return false;
    const name = String(err.name || '');
    const msg = String(err.message || '');
    return name === 'QuotaExceededError'
        || name === 'NS_ERROR_DOM_QUOTA_REACHED'
        || err.code === 22
        || err.code === 1014
        || /quota/i.test(msg);
}

/** @type {Record<string, string[]>} */
const SVG_ICON_PATHS = {
    database: [
        'M12 3c-4.97 0-9 1.34-9 3v12c0 1.66 4.03 3 9 3s9-1.34 9-3V6c0-1.66-4.03-3-9-3Z',
        'M3 12c0 1.66 4.03 3 9 3s9-1.34 9-3',
        'M3 6c0 1.66 4.03 3 9 3s9-1.34 9-3',
    ],
    refresh: [
        'M21 12a9 9 0 1 1-2.64-6.36',
        'M21 3v6h-6',
    ],
    help: [
        'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Z',
        'M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3',
        'M12 17h.01',
    ],
    lock: [
        'M5 11h14v10H5z',
        'M7 11V7a5 5 0 0 1 10 0v4',
    ],
    trash: [
        'M3 6h18',
        'M8 6V4h8v2',
        'M6 6l1 14h10l1-14',
    ],
    undo: [
        'M9 14L4 9l5-5',
        'M20 20v-7a4 4 0 0 0-4-4H4',
    ],
    download: [
        'M12 3v12',
        'M7 10l5 5 5-5',
        'M5 20h14',
    ],
    upload: [
        'M12 15V3',
        'M7 8l5-5 5 5',
        'M5 20h14',
    ],
    eye: [
        'M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6Z',
        'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z',
    ],
    broom: [
        'M5 19l4-4',
        'M14.5 4.5l5 5-9.5 9.5H5v-5l9.5-9.5Z',
    ],
};

/**
 * Builds a crisp inline SVG icon via createElementNS (returns null on minimal mock DOMs without createElementNS).
 * @param {any} doc
 * @param {keyof typeof SVG_ICON_PATHS} name
 * @returns {Element | null}
 */
function createSvgIcon(doc, name) {
    if (!doc || typeof doc.createElementNS !== 'function') return null;
    const paths = SVG_ICON_PATHS[name];
    if (!paths) return null;
    const svg = doc.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', 'st-bc-ico');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', '15');
    svg.setAttribute('height', '15');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    for (const d of paths) {
        const p = doc.createElementNS(SVG_NS, 'path');
        p.setAttribute('d', d);
        svg.appendChild(p);
    }
    return svg;
}

/**
 * @param {any} file
 * @returns {Promise<string>}
 */
function readFileAsText(file) {
    if (!file) return Promise.reject(new Error('Chưa chọn tệp JSON.'));
    if (typeof file.text === 'function') {
        return Promise.resolve(file.text());
    }
    if (typeof FileReader === 'function') {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.addEventListener('load', () => resolve(String(reader.result || '')), { once: true });
            reader.addEventListener('error', () => reject(new Error('Không thể đọc tệp sao lưu.')), { once: true });
            reader.readAsText(file);
        });
    }
    return Promise.reject(new Error('Trình duyệt không hỗ trợ đọc tệp sao lưu.'));
}

/**
 * Mounts the interactive Browser Local Cache & Storage Manager UI inside mountEl.
 * @param {HTMLElement | null | undefined} mountEl
 * @param {{
 *   win?: any,
 *   doc?: any,
 *   localStorage?: Storage | null,
 *   sessionStorage?: Storage | null,
 *   onMutate?: () => void,
 * }} [opts]
 * @returns {{ refresh: () => Promise<void>, destroy: () => void }}
 */
export function mountBrowserCacheManager(mountEl, opts = {}) {
    if (!mountEl) {
        return {
            refresh: async () => {},
            destroy: () => {},
        };
    }

    const prevDestroy = mountedCleanupMap.get(mountEl);
    if (prevDestroy) prevDestroy();

    const win = opts.win !== undefined ? opts.win : (typeof window !== 'undefined' ? window : globalThis);
    const doc = opts.doc || mountEl.ownerDocument || win?.document || (typeof document !== 'undefined' ? document : null);
    if (!doc || typeof doc.createElement !== 'function') {
        return {
            refresh: async () => {},
            destroy: () => {},
        };
    }

    /** @returns {Storage | null} */
    const resolveStorage = (propName, explicit) => {
        if (explicit !== undefined) return explicit;
        try {
            return win?.[propName] ?? null;
        } catch {
            return null;
        }
    };

    const localStore = resolveStorage('localStorage', opts.localStorage);
    const sessionStore = resolveStorage('sessionStorage', opts.sessionStorage);
    const onMutate = typeof opts.onMutate === 'function' ? opts.onMutate : null;

    /** @type {Array<{ el: any, type: string, fn: any }>} */
    const staticListeners = [];
    /** @type {Array<{ el: any, type: string, fn: any }>} */
    const dynamicListeners = [];

    /**
     * @param {any} el
     * @param {string} type
     * @param {any} fn
     * @param {boolean} [isDynamic]
     */
    const on = (el, type, fn, isDynamic = false) => {
        if (!el || typeof el.addEventListener !== 'function') return;
        el.addEventListener(type, fn);
        (isDynamic ? dynamicListeners : staticListeners).push({ el, type, fn });
    };

    const clearDynamicListeners = () => {
        for (const item of dynamicListeners) {
            try { item.el.removeEventListener?.(item.type, item.fn); } catch {}
        }
        dynamicListeners.length = 0;
    };

    /**
     * @param {string} tag
     * @param {string} [className]
     * @param {string} [text]
     */
    const el = (tag, className = '', text = '') => {
        const node = doc.createElement(tag);
        if (className) node.className = className;
        if (text) node.textContent = text;
        return node;
    };

    /**
     * @param {string} label
     * @param {keyof typeof SVG_ICON_PATHS | null} iconName
     * @param {string} className
     */
    const makeBtn = (label, iconName, className) => {
        const btn = el('button', className);
        btn.type = 'button';
        if (iconName) {
            const ico = createSvgIcon(doc, iconName);
            if (ico) btn.appendChild(ico);
        }
        const span = el('span', '', label);
        btn.appendChild(span);
        return btn;
    };

    // State
    let destroyed = false;
    /** @type {'local' | 'session' | 'caches' | 'idb'} */
    let activeTab = 'local';
    /** @type {'all' | 'card-ext' | 'heavy' | 'safe-cache' | 'protected'} */
    let activeFilter = 'all';
    let searchQuery = '';
    let unlockProtected = false;
    let helpOpen = false;
    /** @type {string | null} */
    let armedConfirmKey = null;
    /** @type {{ area: 'local' | 'session', entries: Array<[string, string]>, totalBytes: number } | null} */
    let undoState = null;
    /** @type {Set<string>} */
    const expandedGroups = new Set();
    /** @type {Set<string>} */
    const openPreviews = new Set();
    let refreshSeq = 0;

    /** @type {WebStorageScanReport} */
    let localReport = scanWebStorage(localStore, 'local');
    /** @type {WebStorageScanReport} */
    let sessionReport = scanWebStorage(sessionStore, 'session');
    /** @type {BrowserAdvancedCachesReport} */
    let advancedReport = {
        storageEstimate: null,
        cacheStorage: { supported: false, reason: 'Đang kiểm tra bộ nhớ đệm trình duyệt...', buckets: [] },
        indexedDb: { supported: false, enumerated: false, databases: [] },
    };

    // Build static shell
    mountEl.textContent = '';
    const root = el('div', 'st-bc-root');

    // Header
    const header = el('div', 'st-bc-header');
    const titleWrap = el('div', 'st-bc-title-wrap');
    const titleRow = el('div', 'st-bc-title-row');
    const headerIco = createSvgIcon(doc, 'database');
    if (headerIco) titleRow.appendChild(headerIco);
    const titleEl = el('h3', 'st-cc-card-title st-bc-title', 'Quản Lý Cache Trình Duyệt (Local)');
    titleRow.appendChild(titleEl);
    const subtitleEl = el(
        'p',
        'st-cc-card-desc st-bc-subtitle',
        'Kiểm tra và dọn dữ liệu lưu trên trình duyệt của riêng thiết bị này — không ảnh hưởng file server, chat hay nhân vật.',
    );
    titleWrap.appendChild(titleRow);
    titleWrap.appendChild(subtitleEl);

    const headerActions = el('div', 'st-bc-header-actions');
    const refreshBtn = makeBtn('Làm mới', 'refresh', 'st-bc-btn st-bc-btn-ghost');
    refreshBtn.id = 'st_bc_refresh_btn';
    const helpBtn = makeBtn('Hướng dẫn', 'help', 'st-bc-btn st-bc-btn-ghost');
    helpBtn.id = 'st_bc_help_btn';
    helpBtn.setAttribute('aria-expanded', 'false');
    headerActions.appendChild(refreshBtn);
    headerActions.appendChild(helpBtn);

    header.appendChild(titleWrap);
    header.appendChild(headerActions);
    root.appendChild(header);

    // Collapsible help box
    const helpBox = el('div', 'st-bc-help-box');
    helpBox.id = 'st_bc_help_box';
    helpBox.hidden = true;
    const helpItems = [
        'localStorage (~5 MB): lưu cài đặt giao diện, trạng thái nút nổi và cache của từng Card / Extension trên trình duyệt này.',
        'Các khóa lõi của ST-LagFix và SillyTavern được khóa mặc định. Chỉ bật "Mở khóa mục bảo vệ" khi bạn thật sự muốn đặt lại.',
        'Mọi thao tác xóa trong localStorage / sessionStorage đều có thanh Hoàn tác 1 chạm ngay trong phiên và hỗ trợ Sao lưu / Khôi phục JSON.',
    ];
    for (const line of helpItems) {
        helpBox.appendChild(el('div', 'st-bc-help-line', `• ${line}`));
    }
    root.appendChild(helpBox);

    // Quota meter
    const quotaCard = el('div', 'st-bc-quota-card');
    const quotaHead = el('div', 'st-bc-quota-head');
    const quotaTextEl = el('span', 'st-bc-quota-text');
    quotaTextEl.id = 'st_bc_quota_text';
    const estimateBadge = el('span', 'st-bc-estimate-badge');
    estimateBadge.id = 'st_bc_estimate_badge';
    estimateBadge.hidden = true;
    quotaHead.appendChild(quotaTextEl);
    quotaHead.appendChild(estimateBadge);

    const quotaTrack = el('div', 'st-bc-quota-track');
    const quotaFillEl = el('div', 'st-bc-quota-fill');
    quotaFillEl.id = 'st_bc_quota_fill';
    quotaTrack.appendChild(quotaFillEl);
    quotaCard.appendChild(quotaHead);
    quotaCard.appendChild(quotaTrack);
    root.appendChild(quotaCard);

    // 4 Sub-tabs
    const subtabsBar = el('div', 'st-bc-subtabs');
    subtabsBar.setAttribute('role', 'tablist');
    /** @type {Array<{ id: 'local' | 'session' | 'caches' | 'idb', label: string, btn: HTMLButtonElement, countEl: HTMLElement }>} */
    const tabDefs = [
        { id: 'local', label: 'localStorage', btn: /** @type {any} */ (null), countEl: /** @type {any} */ (null) },
        { id: 'session', label: 'sessionStorage', btn: /** @type {any} */ (null), countEl: /** @type {any} */ (null) },
        { id: 'caches', label: 'Cache SW/WASM', btn: /** @type {any} */ (null), countEl: /** @type {any} */ (null) },
        { id: 'idb', label: 'IndexedDB', btn: /** @type {any} */ (null), countEl: /** @type {any} */ (null) },
    ];
    for (const td of tabDefs) {
        const btn = el('button', 'st-bc-subtab');
        btn.type = 'button';
        btn.setAttribute('role', 'tab');
        btn.setAttribute('data-bc-tab', td.id);
        btn.setAttribute('aria-selected', td.id === activeTab ? 'true' : 'false');
        const labelSpan = el('span', '', td.label);
        const countSpan = el('span', 'st-bc-tab-count', '0');
        btn.appendChild(labelSpan);
        btn.appendChild(countSpan);
        td.btn = btn;
        td.countEl = countSpan;
        subtabsBar.appendChild(btn);
        on(btn, 'click', () => {
            if (activeTab === td.id) return;
            activeTab = td.id;
            armedConfirmKey = null;
            renderAll();
        });
    }
    root.appendChild(subtabsBar);

    // Inline Undo banner
    const undoBar = el('div', 'st-bc-undo-bar');
    undoBar.id = 'st_bc_undo_bar';
    undoBar.hidden = true;
    const undoTextEl = el('span', 'st-bc-undo-text');
    undoTextEl.id = 'st_bc_undo_text';
    const undoBtn = makeBtn('Hoàn tác', 'undo', 'st-bc-btn st-bc-btn-undo');
    undoBtn.id = 'st_bc_undo_btn';
    undoBar.appendChild(undoTextEl);
    undoBar.appendChild(undoBtn);
    root.appendChild(undoBar);

    // Inline status message
    const statusEl = el('div', 'st-bc-status');
    statusEl.id = 'st_bc_status_msg';
    statusEl.setAttribute('aria-live', 'polite');
    statusEl.hidden = true;
    root.appendChild(statusEl);

    // Toolbar (Search + Filter chips + Unlock toggle)
    const toolbar = el('div', 'st-bc-toolbar');

    const searchRow = el('div', 'st-bc-search-row');
    const searchInput = el('input', 'st-bc-search');
    searchInput.id = 'st_bc_search';
    searchInput.type = 'search';
    searchInput.setAttribute('placeholder', 'Tìm theo tên khóa hoặc nhóm...');
    searchInput.setAttribute('aria-label', 'Tìm kiếm khóa lưu trữ');
    searchRow.appendChild(searchInput);

    const unlockLabel = el('label', 'st-bc-unlock-label');
    unlockLabel.setAttribute('for', 'st_bc_unlock_protected');
    const unlockCb = el('input', 'st-bc-unlock-cb');
    unlockCb.type = 'checkbox';
    unlockCb.id = 'st_bc_unlock_protected';
    const unlockSpan = el('span', '', 'Mở khóa mục bảo vệ');
    unlockLabel.appendChild(unlockCb);
    unlockLabel.appendChild(unlockSpan);
    searchRow.appendChild(unlockLabel);
    toolbar.appendChild(searchRow);

    const chipsRow = el('div', 'st-bc-chips');
    /** @type {Array<{ id: 'all' | 'card-ext' | 'heavy' | 'safe-cache' | 'protected', label: string, btn: HTMLButtonElement }>} */
    const filterChips = [
        { id: 'all', label: 'Tất cả', btn: /** @type {any} */ (null) },
        { id: 'card-ext', label: 'Cache Card & Ext', btn: /** @type {any} */ (null) },
        { id: 'heavy', label: 'Nặng >= 10 KB', btn: /** @type {any} */ (null) },
        { id: 'safe-cache', label: 'Cache ST-LagFix', btn: /** @type {any} */ (null) },
        { id: 'protected', label: 'Đã khóa lõi', btn: /** @type {any} */ (null) },
    ];
    for (const chip of filterChips) {
        const btn = el('button', 'st-bc-chip', chip.label);
        btn.type = 'button';
        btn.setAttribute('data-bc-filter', chip.id);
        btn.setAttribute('aria-pressed', chip.id === activeFilter ? 'true' : 'false');
        chip.btn = btn;
        chipsRow.appendChild(btn);
        on(btn, 'click', () => {
            activeFilter = chip.id;
            armedConfirmKey = null;
            renderAll();
        });
    }
    toolbar.appendChild(chipsRow);
    root.appendChild(toolbar);

    // Quick Action Bar (localStorage only)
    const actionsBar = el('div', 'st-bc-actions');
    const cleanSafeBtn = makeBtn('Dọn Cache Tạm ST-LagFix', 'broom', 'st-bc-btn st-bc-btn-safe');
    cleanSafeBtn.id = 'st_bc_clean_safe_btn';
    const exportBtn = makeBtn('Sao lưu JSON', 'download', 'st-bc-btn st-bc-btn-ghost');
    exportBtn.id = 'st_bc_export_btn';
    const importBtn = makeBtn('Khôi phục JSON', 'upload', 'st-bc-btn st-bc-btn-ghost');
    importBtn.id = 'st_bc_import_btn';
    const importFileInput = el('input', 'st-bc-hidden-file');
    importFileInput.id = 'st_bc_import_file';
    importFileInput.type = 'file';
    importFileInput.setAttribute('accept', '.json,application/json');
    importFileInput.style.display = 'none';

    actionsBar.appendChild(cleanSafeBtn);
    actionsBar.appendChild(exportBtn);
    actionsBar.appendChild(importBtn);
    actionsBar.appendChild(importFileInput);
    root.appendChild(actionsBar);

    // List container
    const listEl = el('div', 'st-bc-list');
    listEl.id = 'st_bc_list';
    root.appendChild(listEl);

    mountEl.appendChild(root);

    /**
     * @param {string} msg
     * @param {'ok' | 'warn' | 'err'} [tone]
     */
    const setStatus = (msg, tone = 'ok') => {
        if (!msg) {
            statusEl.hidden = true;
            statusEl.textContent = '';
            return;
        }
        statusEl.hidden = false;
        statusEl.className = `st-bc-status is-${tone}`;
        statusEl.textContent = msg;
    };

    const rescanWebStorages = () => {
        localReport = scanWebStorage(localStore, 'local');
        sessionReport = scanWebStorage(sessionStore, 'session');
    };

    const notifyMutated = () => {
        try {
            onMutate?.();
        } catch {}
    };

    /**
     * @param {'local' | 'session'} area
     * @param {Array<[string, string]>} entries
     */
    const recordUndo = (area, entries) => {
        if (entries.length === 0) return;
        let totalBytes = 0;
        for (const [k, v] of entries) totalBytes += (k.length + v.length) * 2;
        undoState = { area, entries, totalBytes };
    };

    /**
     * @param {'local' | 'session'} area
     * @param {string[]} keys
     */
    const deleteStorageKeys = (area, keys) => {
        const target = area === 'session' ? sessionStore : localStore;
        if (!target || typeof target.removeItem !== 'function') {
            setStatus('Không thể truy cập bộ nhớ trình duyệt để xóa.', 'err');
            return;
        }
        /** @type {Array<[string, string]>} */
        const removed = [];
        for (const k of keys) {
            const prev = safeGetItem(target, k);
            if (prev === null) continue;
            try {
                target.removeItem(k);
                removed.push([k, prev]);
                openPreviews.delete(`${area}:${k}`);
            } catch {}
        }
        if (removed.length === 0) {
            setStatus('Không có mục nào được xóa.', 'warn');
            return;
        }
        recordUndo(area, removed);
        armedConfirmKey = null;
        rescanWebStorages();
        setStatus(`Đã xóa ${removed.length} mục (${formatBytes(undoState?.totalBytes || 0)}). Có thể bấm "Hoàn tác" để khôi phục.`, 'ok');
        notifyMutated();
        renderAll();
    };

    const renderQuotaAndChrome = () => {
        const activeReport = activeTab === 'session' ? sessionReport : localReport;
        const areaLabel = activeTab === 'session' ? 'sessionStorage' : 'localStorage';
        quotaTextEl.textContent = `${areaLabel}: ${formatBytes(activeReport.totalBytes)} / ${formatBytes(activeReport.quotaBytes)} (${activeReport.usagePct}%) • ${activeReport.totalKeys} khóa`;

        const pctClamped = Math.max(0, Math.min(100, activeReport.usagePct));
        quotaFillEl.style.width = `${pctClamped}%`;
        quotaFillEl.className = pctClamped >= 85
            ? 'st-bc-quota-fill is-danger'
            : (pctClamped >= 65 ? 'st-bc-quota-fill is-warn' : 'st-bc-quota-fill is-ok');

        if (advancedReport.storageEstimate) {
            estimateBadge.hidden = false;
            estimateBadge.textContent = `Tổng trình duyệt: ${formatBytes(advancedReport.storageEstimate.usageBytes)} / ${formatBytes(advancedReport.storageEstimate.quotaBytes)}`;
        } else {
            estimateBadge.hidden = true;
            estimateBadge.textContent = '';
        }

        for (const td of tabDefs) {
            const isSelected = td.id === activeTab;
            td.btn.setAttribute('aria-selected', isSelected ? 'true' : 'false');
            td.btn.classList.toggle('is-active', isSelected);
            if (td.id === 'local') td.countEl.textContent = String(localReport.totalKeys);
            else if (td.id === 'session') td.countEl.textContent = String(sessionReport.totalKeys);
            else if (td.id === 'caches') td.countEl.textContent = advancedReport.cacheStorage.supported ? String(advancedReport.cacheStorage.buckets.length) : '—';
            else td.countEl.textContent = advancedReport.indexedDb.supported ? String(advancedReport.indexedDb.databases.length) : '—';
        }

        if (undoState && undoState.entries.length > 0) {
            undoBar.hidden = false;
            undoTextEl.textContent = `Đã xóa ${undoState.entries.length} mục (${formatBytes(undoState.totalBytes)})`;
        } else {
            undoBar.hidden = true;
            undoTextEl.textContent = '';
        }

        const isWebStorageTab = activeTab === 'local' || activeTab === 'session';
        toolbar.hidden = !(isWebStorageTab || activeTab === 'idb');
        searchInput.hidden = !isWebStorageTab;
        chipsRow.hidden = !isWebStorageTab;
        unlockLabel.hidden = !(activeTab === 'local' || activeTab === 'idb');
        actionsBar.hidden = activeTab !== 'local';

        for (const chip of filterChips) {
            const active = chip.id === activeFilter;
            chip.btn.setAttribute('aria-pressed', active ? 'true' : 'false');
            chip.btn.classList.toggle('is-active', active);
        }
    };

    /**
     * @param {StorageKeyItem} item
     * @returns {boolean}
     */
    const matchesFilter = (item) => {
        if (activeFilter === 'card-ext' && item.category !== 'card-ext') return false;
        if (activeFilter === 'heavy' && item.bytes < HEAVY_KEY_THRESHOLD_BYTES) return false;
        if (activeFilter === 'safe-cache' && item.category !== 'safe-cache') return false;
        if (activeFilter === 'protected' && item.category !== 'protected') return false;
        const q = searchQuery.trim().toLowerCase();
        if (!q) return true;
        return item.key.toLowerCase().includes(q)
            || item.groupLabel.toLowerCase().includes(q)
            || item.groupId.toLowerCase().includes(q);
    };

    /**
     * @param {'local' | 'session'} area
     */
    const renderWebStorageList = (area) => {
        const report = area === 'session' ? sessionReport : localReport;
        const targetStore = area === 'session' ? sessionStore : localStore;
        const hasQuery = searchQuery.trim().length > 0;

        /** @type {StorageGroupSummary[]} */
        const visibleGroups = [];
        for (const grp of report.groups) {
            const filteredItems = grp.items.filter(matchesFilter);
            if (filteredItems.length === 0) continue;
            let bytes = 0;
            for (const it of filteredItems) bytes += it.bytes;
            visibleGroups.push({
                ...grp,
                keyCount: filteredItems.length,
                totalBytes: bytes,
                items: filteredItems,
            });
        }

        if (visibleGroups.length === 0) {
            const msg = report.totalKeys === 0
                ? 'Bộ nhớ này hiện đang trống.'
                : 'Không có khóa nào khớp bộ lọc hoặc từ khóa tìm kiếm.';
            listEl.appendChild(el('div', 'st-bc-empty', msg));
            return;
        }

        for (const grp of visibleGroups) {
            const groupCard = el('div', `st-bc-group is-${grp.category}`);
            groupCard.setAttribute('data-group-id', grp.groupId);
            groupCard.setAttribute('data-category', grp.category);

            const isExpanded = hasQuery || expandedGroups.has(grp.groupId);
            const groupHead = el('div', 'st-bc-group-head');

            const toggleBtn = el('button', 'st-bc-group-toggle');
            toggleBtn.type = 'button';
            toggleBtn.setAttribute('data-toggle-group', grp.groupId);
            toggleBtn.setAttribute('aria-expanded', isExpanded ? 'true' : 'false');

            const chevron = el('span', 'st-bc-chevron', isExpanded ? '▾' : '▸');
            const nameSpan = el('span', 'st-bc-group-name', grp.groupLabel);
            const metaSpan = el('span', 'st-bc-group-meta', `${grp.keyCount} khóa • ${formatBytes(grp.totalBytes)}`);
            const badgeText = grp.locked
                ? 'Đã khóa lõi'
                : (grp.category === 'safe-cache' ? 'Cache tạm an toàn' : 'Card / Extension');
            const badge = el('span', `st-bc-badge is-${grp.category}`, badgeText);

            toggleBtn.appendChild(chevron);
            toggleBtn.appendChild(nameSpan);
            toggleBtn.appendChild(metaSpan);
            toggleBtn.appendChild(badge);
            on(toggleBtn, 'click', () => {
                if (expandedGroups.has(grp.groupId)) expandedGroups.delete(grp.groupId);
                else expandedGroups.add(grp.groupId);
                renderAll();
            }, true);

            const groupConfirmId = `group:${area}:${grp.groupId}`;
            const isGroupArmed = armedConfirmKey === groupConfirmId;
            const groupLockedNow = grp.locked && !unlockProtected;
            const delGroupLabel = groupLockedNow
                ? 'Đã khóa'
                : (isGroupArmed ? 'Bấm lần nữa để xác nhận xóa' : 'Xóa nhóm');
            const delGroupBtn = makeBtn(
                delGroupLabel,
                groupLockedNow ? 'lock' : 'trash',
                `st-bc-btn st-bc-btn-del-group${isGroupArmed ? ' is-armed' : ''}`,
            );
            delGroupBtn.setAttribute('data-delete-group', grp.groupId);
            delGroupBtn.disabled = groupLockedNow;
            if (groupLockedNow) {
                delGroupBtn.setAttribute('title', 'Đang khóa bảo vệ — bật "Mở khóa mục bảo vệ" để cho phép xóa');
            }
            on(delGroupBtn, 'click', () => {
                if (grp.locked && !unlockProtected) return;
                if (grp.locked && !isGroupArmed) {
                    armedConfirmKey = groupConfirmId;
                    setStatus(`Nhóm "${grp.groupLabel}" là mục bảo vệ. Bấm lần nữa để xác nhận xóa.`, 'warn');
                    renderAll();
                    return;
                }
                const targetKeys = grp.items
                    .filter((it) => !it.locked || unlockProtected)
                    .map((it) => it.key);
                deleteStorageKeys(area, targetKeys);
            }, true);

            groupHead.appendChild(toggleBtn);
            groupHead.appendChild(delGroupBtn);
            groupCard.appendChild(groupHead);

            if (isExpanded) {
                const groupBody = el('div', 'st-bc-group-body');
                for (const item of grp.items) {
                    const rowWrap = el('div', 'st-bc-item-wrap');
                    const row = el('div', `st-bc-item is-${item.category}`);
                    row.setAttribute('data-key', item.key);
                    row.setAttribute('data-category', item.category);

                    const info = el('div', 'st-bc-item-info');
                    const keyCode = el('code', 'st-bc-key-name', item.key);
                    const sizePill = el('span', 'st-bc-size', formatBytes(item.bytes));
                    info.appendChild(keyCode);
                    info.appendChild(sizePill);

                    const rowActions = el('div', 'st-bc-item-actions');
                    const previewToken = `${area}:${item.key}`;
                    const previewOpen = openPreviews.has(previewToken);
                    const previewBtn = makeBtn(
                        previewOpen ? 'Ẩn' : 'Xem',
                        'eye',
                        'st-bc-btn st-bc-btn-preview',
                    );
                    previewBtn.setAttribute('data-preview-key', item.key);
                    on(previewBtn, 'click', () => {
                        if (openPreviews.has(previewToken)) openPreviews.delete(previewToken);
                        else openPreviews.add(previewToken);
                        renderAll();
                    }, true);

                    const keyConfirmId = `key:${area}:${item.key}`;
                    const isKeyArmed = armedConfirmKey === keyConfirmId;
                    const keyLockedNow = item.locked && !unlockProtected;
                    const delKeyLabel = keyLockedNow
                        ? 'Đã khóa'
                        : (isKeyArmed ? 'Bấm lần nữa để xác nhận xóa' : 'Xóa');
                    const delKeyBtn = makeBtn(
                        delKeyLabel,
                        keyLockedNow ? 'lock' : 'trash',
                        `st-bc-btn st-bc-btn-del-key${isKeyArmed ? ' is-armed' : ''}`,
                    );
                    delKeyBtn.setAttribute('data-delete-key', item.key);
                    delKeyBtn.disabled = keyLockedNow;
                    if (keyLockedNow) {
                        delKeyBtn.setAttribute('title', 'Khóa bảo vệ đang bật — mở khóa phía trên nếu thực sự cần xóa');
                    }
                    on(delKeyBtn, 'click', () => {
                        if (item.locked && !unlockProtected) return;
                        if (item.locked && !isKeyArmed) {
                            armedConfirmKey = keyConfirmId;
                            setStatus(`Khóa "${item.key}" là mục bảo vệ. Bấm lần nữa để xác nhận xóa.`, 'warn');
                            renderAll();
                            return;
                        }
                        deleteStorageKeys(area, [item.key]);
                    }, true);

                    rowActions.appendChild(previewBtn);
                    rowActions.appendChild(delKeyBtn);
                    row.appendChild(info);
                    row.appendChild(rowActions);
                    rowWrap.appendChild(row);

                    if (previewOpen) {
                        const rawVal = safeGetItem(targetStore, item.key);
                        const previewBox = el('div', 'st-bc-preview');
                        const previewNote = el(
                            'div',
                            'st-bc-preview-note',
                            'Bản xem trước đã tự động che API key / token nhạy cảm nếu có:',
                        );
                        const pre = el('pre', 'st-bc-preview-pre', redactSensitivePreview(rawVal ?? '', 400));
                        previewBox.appendChild(previewNote);
                        previewBox.appendChild(pre);
                        rowWrap.appendChild(previewBox);
                    }

                    groupBody.appendChild(rowWrap);
                }
                groupCard.appendChild(groupBody);
            }

            listEl.appendChild(groupCard);
        }
    };

    const renderCacheStorageList = () => {
        if (!advancedReport.cacheStorage.supported) {
            listEl.appendChild(el(
                'div',
                'st-bc-notice',
                advancedReport.cacheStorage.reason || 'Trình duyệt tắt Cache Storage trên HTTP LAN (chỉ hoạt động trên localhost hoặc HTTPS).',
            ));
            return;
        }
        const buckets = advancedReport.cacheStorage.buckets;
        if (buckets.length === 0) {
            listEl.appendChild(el('div', 'st-bc-empty', 'Chưa có bộ nhớ đệm Cache Storage nào trên trình duyệt này.'));
            return;
        }

        for (const bucket of buckets) {
            const row = el('div', `st-bc-item ${bucket.isLagFix ? 'is-safe-cache' : 'is-card-ext'}`);
            row.setAttribute('data-cache-bucket', bucket.name);

            const info = el('div', 'st-bc-item-info');
            info.appendChild(el('code', 'st-bc-key-name', bucket.name));
            info.appendChild(el(
                'span',
                `st-bc-badge ${bucket.isLagFix ? 'is-safe-cache' : 'is-card-ext'}`,
                bucket.isLagFix ? 'Cache ST-LagFix (an toàn)' : 'Cache bên thứ 3',
            ));

            const confirmId = `cache:${bucket.name}`;
            const isArmed = !bucket.isLagFix && armedConfirmKey === confirmId;
            const delLabel = isArmed ? 'Bấm lần nữa để xác nhận xóa' : 'Xóa cache';
            const delBtn = makeBtn(
                delLabel,
                'trash',
                `st-bc-btn st-bc-btn-del-cache${isArmed ? ' is-armed' : ''}`,
            );
            delBtn.setAttribute('data-delete-cache', bucket.name);
            on(delBtn, 'click', async () => {
                if (!bucket.isLagFix && !isArmed) {
                    armedConfirmKey = confirmId;
                    setStatus(`Cache bên thứ 3 "${bucket.name}" không thuộc ST-LagFix. Bấm lần nữa để xác nhận xóa.`, 'warn');
                    renderAll();
                    return;
                }
                armedConfirmKey = null;
                try {
                    if (bucket.name.startsWith('st-v9-assets-') && typeof win?.__stV8ClearSwCache === 'function') {
                        await win.__stV8ClearSwCache();
                    }
                    if (win?.caches && typeof win.caches.delete === 'function') {
                        await win.caches.delete(bucket.name);
                    }
                    if (destroyed) return;
                    setStatus(`Đã xóa Cache Storage "${bucket.name}".`, 'ok');
                    notifyMutated();
                    await refresh();
                } catch (err) {
                    if (destroyed) return;
                    setStatus(`Không thể xóa Cache Storage "${bucket.name}": ${err?.message || 'Lỗi không xác định.'}`, 'err');
                }
            }, true);

            row.appendChild(info);
            row.appendChild(delBtn);
            listEl.appendChild(row);
        }
    };

    const renderIndexedDbList = () => {
        if (!advancedReport.indexedDb.supported) {
            listEl.appendChild(el(
                'div',
                'st-bc-notice',
                advancedReport.indexedDb.note || 'Trình duyệt không hỗ trợ IndexedDB hoặc đang tắt.',
            ));
            return;
        }
        if (!advancedReport.indexedDb.enumerated) {
            listEl.appendChild(el(
                'div',
                'st-bc-notice',
                advancedReport.indexedDb.note || 'Trình duyệt này không hỗ trợ liệt kê tự động IndexedDB.',
            ));
        }

        const dbs = advancedReport.indexedDb.databases;
        if (dbs.length === 0) {
            listEl.appendChild(el(
                'div',
                'st-bc-empty',
                advancedReport.indexedDb.enumerated
                    ? 'Không phát hiện cơ sở dữ liệu IndexedDB nào.'
                    : 'Không phát hiện kho đệm ST-LagFix đang hoạt động.',
            ));
            return;
        }

        for (const db of dbs) {
            const row = el('div', `st-bc-item is-${db.category}`);
            row.setAttribute('data-idb-name', db.name);
            row.setAttribute('data-category', db.category);

            const info = el('div', 'st-bc-item-info st-bc-idb-info');
            const headLine = el('div', 'st-bc-idb-head');
            headLine.appendChild(el('code', 'st-bc-key-name', db.name));
            if (db.version !== null) {
                headLine.appendChild(el('span', 'st-bc-size', `v${db.version}`));
            }
            headLine.appendChild(el(
                'span',
                `st-bc-badge is-${db.category}`,
                db.locked ? 'Đã khóa lõi' : 'Cache tạm an toàn',
            ));
            info.appendChild(headLine);
            info.appendChild(el('div', 'st-bc-idb-note', db.note));

            const confirmId = `idb:${db.name}`;
            const isArmed = armedConfirmKey === confirmId;
            const lockedNow = db.locked && !unlockProtected;
            const label = lockedNow
                ? 'Đã khóa'
                : (isArmed ? 'Bấm lần nữa để xác nhận xóa' : 'Xóa DB');
            const delBtn = makeBtn(
                label,
                lockedNow ? 'lock' : 'trash',
                `st-bc-btn st-bc-btn-del-idb${isArmed ? ' is-armed' : ''}`,
            );
            delBtn.setAttribute('data-delete-idb', db.name);
            delBtn.disabled = lockedNow;
            on(delBtn, 'click', async () => {
                if (db.locked && !unlockProtected) return;
                if (db.locked && !isArmed) {
                    armedConfirmKey = confirmId;
                    setStatus(`Cơ sở dữ liệu "${db.name}" là mục bảo vệ. Bấm lần nữa để xác nhận xóa.`, 'warn');
                    renderAll();
                    return;
                }
                armedConfirmKey = null;
                const res = await deleteIndexedDbSafe(win?.indexedDB, db.name);
                if (destroyed) return;
                if (res.ok) {
                    setStatus(`Đã xóa IndexedDB "${db.name}".`, 'ok');
                    notifyMutated();
                    await refresh();
                } else if (res.blocked) {
                    setStatus(res.error || 'IndexedDB đang bị khóa bởi tab khác — hãy đóng tab ST khác hoặc bấm F5.', 'warn');
                } else {
                    setStatus(res.error || `Không thể xóa IndexedDB "${db.name}".`, 'err');
                }
            }, true);

            row.appendChild(info);
            row.appendChild(delBtn);
            listEl.appendChild(row);
        }
    };

    const renderAll = () => {
        if (destroyed) return;
        clearDynamicListeners();
        renderQuotaAndChrome();
        listEl.textContent = '';

        if (activeTab === 'local') renderWebStorageList('local');
        else if (activeTab === 'session') renderWebStorageList('session');
        else if (activeTab === 'caches') renderCacheStorageList();
        else renderIndexedDbList();
    };

    // Static event wiring
    on(refreshBtn, 'click', () => {
        armedConfirmKey = null;
        void refresh();
    });

    on(helpBtn, 'click', () => {
        helpOpen = !helpOpen;
        helpBox.hidden = !helpOpen;
        helpBtn.setAttribute('aria-expanded', helpOpen ? 'true' : 'false');
    });

    on(searchInput, 'input', () => {
        searchQuery = String(searchInput.value || '');
        armedConfirmKey = null;
        renderAll();
    });

    on(unlockCb, 'change', () => {
        unlockProtected = Boolean(unlockCb.checked);
        armedConfirmKey = null;
        renderAll();
    });

    on(cleanSafeBtn, 'click', () => {
        const existingSafeKeys = [...SAFE_ST_LAGFIX_CACHE_KEYS].filter((k) => safeGetItem(localStore, k) !== null);
        if (existingSafeKeys.length === 0) {
            setStatus('Không có cache tạm ST-LagFix nào cần dọn.', 'ok');
            return;
        }
        deleteStorageKeys('local', existingSafeKeys);
    });

    on(undoBtn, 'click', () => {
        if (!undoState || undoState.entries.length === 0) return;
        const { area, entries } = undoState;
        const target = area === 'session' ? sessionStore : localStore;
        if (!target || typeof target.setItem !== 'function') {
            setStatus('Không thể truy cập bộ nhớ trình duyệt để hoàn tác.', 'err');
            return;
        }
        let restored = 0;
        /** @type {Array<[string, string]>} */
        const failed = [];
        let quotaHit = false;
        for (const [k, v] of entries) {
            try {
                target.setItem(k, v);
                restored++;
            } catch (err) {
                failed.push([k, v]);
                if (isQuotaError(err)) quotaHit = true;
            }
        }
        rescanWebStorages();
        if (failed.length === 0) {
            undoState = null;
            setStatus(`Đã hoàn tác ${restored} mục về ${area === 'session' ? 'sessionStorage' : 'localStorage'}.`, 'ok');
        } else {
            let remBytes = 0;
            for (const [k, v] of failed) remBytes += (k.length + v.length) * 2;
            undoState = { area, entries: failed, totalBytes: remBytes };
            setStatus(
                quotaHit
                    ? `Bộ nhớ trình duyệt đã đầy (QuotaExceededError): đã hoàn tác ${restored} mục, còn ${failed.length} mục chưa thể ghi lại.`
                    : `Đã hoàn tác ${restored} mục, nhưng ${failed.length} mục gặp lỗi khi ghi lại.`,
                'err',
            );
        }
        if (restored > 0) notifyMutated();
        renderAll();
    });

    on(exportBtn, 'click', () => {
        rescanWebStorages();
        const json = exportStorageBackupJson(localStore);
        const count = localReport.totalKeys;
        try {
            const BlobCtor = win?.Blob || (typeof Blob === 'function' ? Blob : null);
            const UrlApi = win?.URL || (typeof URL !== 'undefined' ? URL : null);
            if (BlobCtor && UrlApi && typeof UrlApi.createObjectURL === 'function') {
                const blob = new BlobCtor([json], { type: 'application/json' });
                const url = UrlApi.createObjectURL(blob);
                const link = doc.createElement('a');
                const dateStamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
                link.setAttribute('href', url);
                link.setAttribute('download', `st-lagfix-localstorage-backup-${dateStamp}.json`);
                link.style.display = 'none';
                doc.body?.appendChild?.(link);
                link.click?.();
                link.remove?.();
                if (typeof UrlApi.revokeObjectURL === 'function') {
                    const st = typeof win?.setTimeout === 'function' ? win.setTimeout.bind(win) : setTimeout;
                    const tid = st(() => {
                        try { UrlApi.revokeObjectURL(url); } catch {}
                    }, 1000);
                    if (tid && typeof tid === 'object' && typeof tid.unref === 'function') tid.unref();
                }
            }
            setStatus(`Đã xuất bản sao lưu JSON (${count} khóa).`, 'ok');
        } catch (err) {
            setStatus(`Không thể tải xuống bản sao lưu: ${err?.message || 'Lỗi trình duyệt.'}`, 'err');
        }
    });

    on(importBtn, 'click', () => {
        importFileInput.click?.();
    });

    on(importFileInput, 'change', async () => {
        const file = importFileInput.files?.[0];
        if (!file) return;
        try {
            const text = await readFileAsText(file);
            if (destroyed) return;
            const parsed = parseAndValidateBackupJson(text);
            if (!parsed.ok) {
                setStatus(parsed.error || 'Tệp sao lưu JSON không hợp lệ.', 'err');
                return;
            }
            if (!localStore || typeof localStore.setItem !== 'function') {
                setStatus('Không thể truy cập localStorage để khôi phục.', 'err');
                return;
            }

            let written = 0;
            let skippedProtected = 0;
            let failedCount = 0;
            let quotaHit = false;

            for (const [k, v] of parsed.entries) {
                const cls = classifyStorageKey(k, 'local');
                if (cls.locked && !unlockProtected) {
                    const existing = safeGetItem(localStore, k);
                    if (existing !== null) {
                        if (existing !== v) skippedProtected++;
                        continue;
                    }
                }
                try {
                    localStore.setItem(k, v);
                    written++;
                } catch (err) {
                    failedCount++;
                    if (isQuotaError(err)) quotaHit = true;
                }
            }

            rescanWebStorages();
            if (written > 0) notifyMutated();

            /** @type {string[]} */
            const parts = [`Đã khôi phục ${written} khóa`];
            if (skippedProtected > 0) {
                parts.push(`bỏ qua ${skippedProtected} khóa bảo vệ đang tồn tại (bật "Mở khóa mục bảo vệ" để ghi đè)`);
            }
            if (parsed.skippedCount > 0) {
                parts.push(`bỏ qua ${parsed.skippedCount} giá trị không phải chuỗi`);
            }
            if (failedCount > 0) {
                parts.push(
                    quotaHit
                        ? `lỗi QuotaExceededError (${failedCount} khóa không đủ dung lượng)`
                        : `${failedCount} khóa ghi thất bại`,
                );
            }
            setStatus(`${parts.join(' • ')}.`, failedCount > 0 ? 'err' : (skippedProtected > 0 ? 'warn' : 'ok'));
            renderAll();
        } catch (err) {
            if (!destroyed) {
                setStatus(`Không thể khôi phục bản sao lưu: ${err?.message || 'Lỗi đọc tệp.'}`, 'err');
            }
        } finally {
            try { importFileInput.value = ''; } catch {}
        }
    });

    /** @returns {Promise<void>} */
    const refresh = async () => {
        if (destroyed) return;
        const seq = ++refreshSeq;
        rescanWebStorages();
        renderAll();
        const adv = await scanBrowserAdvancedCaches(win);
        if (destroyed || seq !== refreshSeq) return;
        advancedReport = adv;
        renderAll();
    };

    renderAll();

    const destroy = () => {
        destroyed = true;
        clearDynamicListeners();
        for (const item of staticListeners) {
            try { item.el.removeEventListener?.(item.type, item.fn); } catch {}
        }
        staticListeners.length = 0;
        undoState = null;
        armedConfirmKey = null;
        expandedGroups.clear();
        openPreviews.clear();
        mountedCleanupMap.delete(mountEl);
    };

    mountedCleanupMap.set(mountEl, destroy);

    return { refresh, destroy };
}

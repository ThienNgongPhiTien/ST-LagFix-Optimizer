// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
/**
 * ST-LagFix Optimizer — Unified Persistent L2 SQLite Index Store (v4.2.0 — Phase 1, 2 & 3 Hardened)
 * Author: Thiên Ngỗng Phi Tiên
 *
 * - Zero npm dependencies, zero C++ compilation: dynamically detects built-in `node:sqlite`
 *   (unflagged Node >= 22.13 / 24 / 26) or `bun:sqlite` (Bun) via try/import, with graceful
 *   no-op RAM fallback on older Node (< 22.13).
 * - STRICTLY a disposable L2 cache/index (Source of Truth is ALWAYS SillyTavern's original files).
 * - WAL mode with automatic DELETE fallback (plus Android /sdcard FUSE redirect to Termux internal
 *   $HOME/.cache/st-lagfix/), debounced batch transactions, mtimeMs+size coherence, self-healing,
 *   independent Chat Size-Drop Safety Backup Guard (works even without SQLite), and Contentless
 *   FTS5 (content='', contentless_delete=1, detail=none/column) with 0-hit substring fallback.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import zlib from 'node:zlib';

const SCHEMA_VERSION = 5;
const DEFAULT_IS_ANDROID = process.platform === 'android';
const DEFAULT_IS_BUN = typeof process.versions?.bun === 'string';
const HAS_ZSTD_SYNC = typeof zlib.zstdCompressSync === 'function' && typeof zlib.zstdDecompressSync === 'function';
const HAS_ZSTD_ASYNC = typeof zlib.zstdCompress === 'function' && typeof zlib.zstdDecompressSync === 'function';
const FLUSH_DEBOUNCE_MS = 600;
const MAX_CHAT_FTS_CHARS = 524288;
const MAX_WI_ENTRY_BODY_CHARS = 8192;
const VAULT_MIN_INTERVAL_MS = 300000;
const VAULT_AUTO_MAX_RAW_FACTOR = 1048576;

/**
 * @param {string} p
 * @returns {boolean}
 */
function isAndroidFusePath(p) {
    const norm = String(p || '').replace(/\\/g, '/').toLowerCase();
    return /^(\/sdcard\b|\/storage\/emulated\b|\/storage\/self\b|\/mnt\/runtime\b|.*\/storage\/shared\b)/.test(norm);
}

/**
 * @param {{ dbPath?: string, dataDir?: string, homeDir?: string, cwd?: string, isAndroid?: boolean }} [opts]
 * @returns {string}
 */
function resolveDbPath(opts = {}) {
    if (opts.dbPath) {
        return path.resolve(String(opts.dbPath));
    }
    if (process.env.ST_SQLITE_INDEX_PATH) {
        return path.resolve(process.env.ST_SQLITE_INDEX_PATH);
    }
    const cwd = opts.cwd ? path.resolve(String(opts.cwd)) : process.cwd();
    const isAndroid = Boolean(opts.isAndroid);
    let defaultPath;
    if (opts.dataDir) {
        defaultPath = path.join(path.resolve(String(opts.dataDir)), '_cache', 'st-lagfix-index.sqlite');
    } else {
        let dataRoot = './data';
        try {
            const cfgPath = path.join(cwd, 'config.yaml');
            if (fs.existsSync(cfgPath)) {
                const raw = fs.readFileSync(cfgPath, 'utf8');
                const m = raw.match(/^dataRoot:\s*['"]?([^'"#\r\n]+)['"]?/m);
                if (m && m[1]?.trim()) dataRoot = m[1].trim();
            }
        } catch {}
        defaultPath = path.resolve(cwd, dataRoot, '_cache', 'st-lagfix-index.sqlite');
    }

    if (isAndroid && isAndroidFusePath(defaultPath)) {
        const homeDir = opts.homeDir || process.env.HOME || os.homedir();
        const hash = crypto.createHash('sha256').update(defaultPath).digest('hex').slice(0, 10);
        return path.join(homeDir, '.cache', 'st-lagfix', `st-index-${hash}.sqlite`);
    }
    return defaultPath;
}

/**
 * @param {string} dbDir
 * @param {{ isAndroid?: boolean, cwd?: string, totalRamGB?: number, freeDiskGB?: number | null }} [opts]
 * @returns {{ autoEnabled: boolean, isAndroid: boolean, strongAndroid: boolean, totalRamGB: number, freeDiskGB: number | null, reason: string }}
 */
function detectFts5HardwareDefault(dbDir, opts = {}) {
    const isAndroid = Boolean(opts.isAndroid);
    const cwd = opts.cwd ? path.resolve(String(opts.cwd)) : process.cwd();
    const optRam = Number(opts.totalRamGB);
    const totalRamGB = Number.isFinite(optRam) && optRam > 0
        ? optRam
        : +(os.totalmem() / 1073741824).toFixed(1);

    let freeDiskGB = null;
    const optFree = opts.freeDiskGB !== undefined && opts.freeDiskGB !== null ? Number(opts.freeDiskGB) : NaN;
    if (Number.isFinite(optFree) && optFree >= 0) {
        freeDiskGB = optFree;
    } else if (typeof fs.statfsSync === 'function') {
        try {
            const target = fs.existsSync(dbDir) ? dbDir : cwd;
            const s = fs.statfsSync(target);
            if (s && s.bsize > 0) {
                freeDiskGB = +((Number(s.bavail) * Number(s.bsize)) / 1073741824).toFixed(1);
            }
        } catch {}
    }

    if (!isAndroid) {
        return {
            autoEnabled: true,
            isAndroid: false,
            strongAndroid: false,
            totalRamGB,
            freeDiskGB,
            reason: `PC (${totalRamGB} GB RAM${freeDiskGB !== null ? `, trống ${freeDiskGB} GB` : ''})`,
        };
    }

    const strongAndroid = totalRamGB >= 8 && (freeDiskGB === null ? totalRamGB >= 10 : freeDiskGB >= 12);
    return {
        autoEnabled: false,
        isAndroid: true,
        strongAndroid,
        totalRamGB,
        freeDiskGB,
        reason: strongAndroid
            ? `Android mạnh (${totalRamGB} GB RAM${freeDiskGB !== null ? `, trống ${freeDiskGB} GB` : ''}) — tắt mặc định, có thể bật tay`
            : `Android tiết kiệm (${totalRamGB} GB RAM${freeDiskGB !== null ? `, trống ${freeDiskGB} GB` : ''}) — nên giữ tắt`,
    };
}

/**
 * Independent chat size-drop safety backup guard (works with or without SQLite).
 * Protects against catastrophic wipe/shrink by writing copies to both _safety_protected/ and backupDir.
 * @param {string} filePath
 * @param {string | null | undefined} newJsonlData
 * @param {any[]} newChatArray
 * @param {string} backupDir
 * @param {string} backupKey
 * @param {string | number} [timestampStr]
 * @param {{
 *   newBytes?: number,
 *   getLastKnownChatMeta?: (fp: string) => { size?: number, chat_items?: number } | null,
 *   onBackupCreated?: (info: { protectedPath: string, uiPath: string, filePath: string, safeKey: string, prevItems: number }) => void,
 * }} [hooks]
 * @returns {string | null}
 */
export function guardChatSizeDropFile(filePath, newJsonlData, newChatArray, backupDir, backupKey, timestampStr, hooks = {}) {
    try {
        if (!filePath || !backupDir || !Array.isArray(newChatArray)) return null;
        if (!fs.existsSync(filePath)) return null;
        const prevStat = fs.statSync(filePath);
        if (prevStat.size < 4096) return null;
        const hasByteHint = typeof hooks.newBytes === 'number' && Number.isFinite(hooks.newBytes);
        const hasJsonl = typeof newJsonlData === 'string' && newJsonlData.length > 0;
        if (newChatArray.length > 2 && !hasByteHint && !hasJsonl) return null;
        const newBytes = hasByteHint ? /** @type {number} */ (hooks.newBytes) : Buffer.byteLength(String(newJsonlData || ''), 'utf8');

        let prevItems = typeof hooks.getLastKnownChatMeta === 'function'
            ? (hooks.getLastKnownChatMeta(filePath)?.chat_items ?? -1)
            : -1;
        if (prevItems < 0) {
            const fd = fs.openSync(filePath, 'r');
            try {
                const headBuf = Buffer.allocUnsafe(Math.min(prevStat.size, 256 * 1024));
                const nRead = fs.readSync(fd, headBuf, 0, headBuf.length, 0);
                const slice = headBuf.subarray(0, nRead);
                let lines = 1;
                let pos = 0;
                while ((pos = slice.indexOf(0x0A, pos)) !== -1 && lines < 5) {
                    lines++;
                    pos++;
                }
                prevItems = Math.max(0, lines - 1);
            } finally {
                try { fs.closeSync(fd); } catch {}
            }
        }
        const newItems = Math.max(0, newChatArray.length - 1);
        const catastrophicCountDrop = newChatArray.length <= 2 && prevItems >= 3 && newItems <= 1;
        const severeSizeDrop = newBytes < prevStat.size * 0.4;
        if (!catastrophicCountDrop && !severeSizeDrop) return null;
        if (prevItems < 2) return null;

        fs.mkdirSync(backupDir, { recursive: true });
        const safeKey = String(backupKey || 'chat').replace(/[^a-z0-9_-]/gi, '_').slice(0, 64);
        const ts = String(timestampStr || Date.now());
        const protectedDir = path.join(backupDir, '_safety_protected');
        fs.mkdirSync(protectedDir, { recursive: true });
        const protectedPath = path.join(protectedDir, `safety_chat_${safeKey}_${ts}.jsonl`);
        fs.copyFileSync(filePath, protectedPath);
        const uiPath = path.join(backupDir, `chat_safety_${safeKey}_${ts}.jsonl`);
        try { fs.copyFileSync(filePath, uiPath); } catch {}
        if (typeof hooks.onBackupCreated === 'function') {
            try {
                hooks.onBackupCreated({ protectedPath, uiPath, filePath, safeKey, prevItems });
            } catch {}
        }
        console.warn(`[ST-LagFix SafetyGuard] Phát hiện chat tụt đột ngột (${(prevStat.size / 1024).toFixed(1)}KB / ${prevItems} tin -> ${(newBytes / 1024).toFixed(1)}KB / ${newItems} tin). Đã tự tạo backup bảo vệ tại: _safety_protected/${path.basename(protectedPath)}`);
        return protectedPath;
    } catch {
        return null;
    }
}

/**
 * @param {string} str
 * @param {string} openTag
 * @param {string} closeTag
 * @returns {string}
 */
function stripTagBlock(str, openTag, closeTag) {
    let out = '';
    let pos = 0;
    const lower = str.toLowerCase();
    while (pos < str.length) {
        const start = lower.indexOf(openTag, pos);
        if (start === -1) {
            out += str.slice(pos);
            break;
        }
        const afterName = start + openTag.length;
        const nextChar = lower[afterName];
        if (nextChar && /[a-z0-9_-]/.test(nextChar)) {
            out += str.slice(pos, afterName);
            pos = afterName;
            continue;
        }
        out += str.slice(pos, start) + ' ';
        const end = lower.indexOf(closeTag, afterName);
        if (end === -1) break;
        const closeGt = lower.indexOf('>', end + closeTag.length);
        pos = closeGt === -1 ? str.length : closeGt + 1;
    }
    return out;
}

/**
 * @param {string} str
 * @returns {string}
 */
function stripNoisyMarkup(str) {
    if (!str || typeof str !== 'string') return '';
    let out = str.replace(/data:[a-z0-9+/.-]+;base64,[a-z0-9+/=\s]+/gi, ' ');
    out = stripTagBlock(out, '<style', '</style');
    out = stripTagBlock(out, '<script', '</script');
    return out
        .replace(/<[^>]{1,240}>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

/**
 * @param {string[]} fragments
 * @returns {string | null}
 */
function buildFts5MatchExpr(fragments) {
    if (!Array.isArray(fragments) || fragments.length === 0) return null;
    const parts = [];
    for (const raw of fragments) {
        const frag = String(raw || '').trim();
        if (frag.length < 2) return null;
        // CJK/Hangul, underscores or punctuation fall back cleanly (FTS5 unicode61 splits '_' -> phrase error on detail=none)
        if (/[\u3040-\u30FF\u4E00-\u9FFF\uAC00-\uD7AF]/.test(frag)) return null;
        if (!/^[\p{L}\p{N}]+$/u.test(frag)) return null;
        parts.push(`"${frag.replace(/"/g, '')}"*`);
    }
    return parts.length > 0 ? parts.join(' ') : null;
}

/**
 * @param {string[]} fragments
 * @returns {string | null}
 */
function buildTrigramMatchExpr(fragments) {
    if (!Array.isArray(fragments) || fragments.length === 0) return null;
    const parts = [];
    for (const raw of fragments) {
        const frag = String(raw || '').trim();
        if (frag.length < 3) return null;
        parts.push(`"${frag.replace(/"/g, '""')}"`);
    }
    return parts.length > 0 ? parts.join(' ') : null;
}

// [ST-LagFix v5.2.0] _stChunkedFtsExtractV52
/**
 * @param {string} filePath
 * @returns {string}
 */
function extractChatTextForFts(filePath) {
    const CHUNK_SIZE = 262144;
    const MAX_LINE_BYTES = 8 * 1024 * 1024;
    const fd = fs.openSync(filePath, 'r');
    const chunks = [];
    let totalLen = 0;
    try {
        const readBuf = Buffer.allocUnsafe(CHUNK_SIZE);
        let carry = Buffer.alloc(0);
        let skipLine = false;
        let lineIdx = 0;

        const processLine = (bufSlice) => {
            const idx = lineIdx++;
            if (idx === 0 || !bufSlice || bufSlice.length < 2) return false;
            try {
                let len = bufSlice.length;
                if (bufSlice[len - 1] === 0x0D) len--;
                if (len < 2) return false;
                const lineStr = bufSlice.toString('utf8', 0, len);
                const obj = JSON.parse(lineStr);
                if (!obj || typeof obj.mes !== 'string' || !obj.mes.length) return false;
                const cleaned = stripNoisyMarkup(obj.mes);
                if (!cleaned) return false;
                const remain = MAX_CHAT_FTS_CHARS - totalLen;
                if (remain <= 0) return true;
                if (cleaned.length > remain) {
                    chunks.push(cleaned.slice(0, remain));
                    totalLen += remain;
                    return true;
                }
                chunks.push(cleaned);
                totalLen += cleaned.length + 1;
                return totalLen >= MAX_CHAT_FTS_CHARS;
            } catch {
                return false;
            }
        };

        let done = false;
        while (!done) {
            const rd = fs.readSync(fd, readBuf, 0, CHUNK_SIZE, null);
            if (rd <= 0) break;
            let start = 0;
            let nl = -1;
            while ((nl = readBuf.indexOf(0x0A, start)) !== -1 && nl < rd) {
                const segLen = nl - start;
                if (!skipLine) {
                    if (carry.length + segLen <= MAX_LINE_BYTES) {
                        const lineBuf = carry.length > 0 ? Buffer.concat([carry, readBuf.subarray(start, nl)]) : readBuf.subarray(start, nl);
                        if (processLine(lineBuf)) {
                            done = true;
                            break;
                        }
                    }
                }
                carry = Buffer.alloc(0);
                skipLine = false;
                start = nl + 1;
            }
            if (done) break;
            if (start < rd && !skipLine) {
                const remLen = rd - start;
                if (carry.length + remLen > MAX_LINE_BYTES) {
                    carry = Buffer.alloc(0);
                    skipLine = true;
                } else {
                    const tail = readBuf.subarray(start, rd);
                    carry = carry.length > 0 ? Buffer.concat([carry, tail]) : Buffer.from(tail);
                }
            }
        }
        if (!done && !skipLine && carry.length > 0 && totalLen < MAX_CHAT_FTS_CHARS) {
            processLine(carry);
        }
        return chunks.join('\n');
    } finally {
        try { fs.closeSync(fd); } catch {}
    }
}

let DefaultDriverClass = null;
let defaultEngineName = 'none';

if (process.env.ST_SQLITE_DISABLE !== '1') {
    if (DEFAULT_IS_BUN) {
        try {
            const mod = await import('bun:sqlite');
            if (typeof mod.Database === 'function') {
                DefaultDriverClass = mod.Database;
                defaultEngineName = 'bun:sqlite';
            }
        } catch {}
    } else {
        try {
            const mod = /** @type {any} */ (await import('node:sqlite'));
            const Ctor = mod.Database || mod.DatabaseSync;
            if (typeof Ctor === 'function') {
                DefaultDriverClass = Ctor;
                defaultEngineName = 'node:sqlite';
            }
        } catch {}
    }
}

class StSqliteStore {
    /**
     * @param {Record<string, any>} [deps]
     */
    constructor(deps = {}) {
        this.deps = deps;
        this.isAndroid = deps.isAndroid !== undefined ? Boolean(deps.isAndroid) : DEFAULT_IS_ANDROID;
        this.isBun = deps.isBun !== undefined ? Boolean(deps.isBun) : DEFAULT_IS_BUN;
        this.tokenCacheCap = Number(deps.tokenCacheCap) || (this.isAndroid ? 20000 : 80000);
        this.vaultMaxItems = Number(deps.vaultMaxItems) || (this.isAndroid ? 24 : 80);
        this.vaultMaxBytes = Number(deps.vaultMaxBytes) || ((this.isAndroid ? 24 : 80) * VAULT_AUTO_MAX_RAW_FACTOR);
        this.vaultAutoMaxRawBytes = Number(deps.vaultAutoMaxRawBytes) || ((this.isAndroid ? 8 : 24) * VAULT_AUTO_MAX_RAW_FACTOR);
        this.vaultMaxRawBytes = Number(deps.vaultMaxRawBytes) || ((this.isAndroid ? 48 : 200) * VAULT_AUTO_MAX_RAW_FACTOR);
        this.forceWalFail = Boolean(deps.forceWalFail);
        this.driverClass = deps.disable ? null : (deps.DriverClass || DefaultDriverClass);
        this.engine = deps.disable ? 'none' : (deps.engineName || defaultEngineName);

        this.dbPath = resolveDbPath({
            dbPath: deps.dbPath,
            dataDir: deps.dataDir,
            homeDir: deps.homeDir,
            cwd: deps.cwd,
            isAndroid: this.isAndroid,
        });
        this.db = null;
        this.available = false;
        this.sqliteVersion = null;
        this.journalMode = 'none';
        this.fts5Available = false;
        this.fts5HwInfo = detectFts5HardwareDefault(path.dirname(this.dbPath), {
            isAndroid: this.isAndroid,
            cwd: deps.cwd,
            totalRamGB: deps.totalRamGB,
            freeDiskGB: deps.freeDiskGB,
        });
        this.fts5Mode = 'auto';
        this.fts5Enabled = false;
        this.enableFtsTrigramOpt = deps.enableFtsTrigram === true;
        this.ftsTrigramAvailable = false;
        this.ftsTrigramEnabled = false;
        this.healedCount = 0;
        this.writesSincePrune = 0;
        this.writesSinceCheckpoint = 0;
        this.writesSinceOptimize = 0;
        this.walCheckpointTimer = null;
        this.flushTimer = null;
        this.stmts = {};

        this.hits = { chat: 0, worldinfo: 0, token: 0, char: 0, preset: 0, chatFts: 0, wiFts: 0 };
        this.misses = { chat: 0, worldinfo: 0, token: 0, char: 0, preset: 0 };
        this.safetyBackups = 0;
        this.vaultLastAutoAt = new Map();

        this.pending = {
            chatUpserts: new Map(),
            chatDeletes: new Set(),
            wiUpserts: new Map(),
            wiDeletes: new Set(),
            tokUpserts: new Map(),
            charUpserts: new Map(),
            charDeletes: new Set(),
        };

        if (this.driverClass) {
            this._init(false);
        }

        if (this.available && deps.registerExitHooks === true) {
            process.once('beforeExit', () => this.flush());
            process.once('exit', () => {
                this.flush();
                try { this.checkpointWal('TRUNCATE'); } catch {}
                try { this.db?.exec('PRAGMA optimize;'); } catch {}
            });
        }

        if (deps.registerBus === true) {
            const bus = (globalThis.__ST_SERVER_RAM_BUS__ ||= { caches: {} });
            bus.sqlite = {
                getStats: () => this.getStats(),
                flush: () => this.flush(),
                clear: () => this.clear(),
                shrinkMemory: () => this.shrinkMemory(),
                setFts5Mode: (mode) => this.setFts5Mode(mode),
                listVault: (limit) => this.listVaultSnapshots(limit),
                restoreVault: (id, backupDir) => this.restoreVaultSnapshotToBackupDir(id, backupDir),
            };
        }
    }

    close() {
        this.flush();
        if (this.walCheckpointTimer) {
            clearTimeout(this.walCheckpointTimer);
            this.walCheckpointTimer = null;
        }
        if (this._bgChatFtsTimer) {
            clearTimeout(this._bgChatFtsTimer);
            this._bgChatFtsTimer = null;
        }
        this._bgChatFtsQueue = [];
        try { this.checkpointWal('TRUNCATE'); } catch {}
        try { this.db?.close(); } catch {}
        this.db = null;
        this.available = false;
        this.fts5Enabled = false;
        this.ftsTrigramEnabled = false;
    }

    getWalBytes() {
        if (this.journalMode !== 'wal' || !this.dbPath) return 0;
        try {
            const walPath = `${this.dbPath}-wal`;
            if (!fs.existsSync(walPath)) return 0;
            return Math.max(0, Number(fs.statSync(walPath).size) || 0);
        } catch {
            return 0;
        }
    }

    /**
     * Releases non-essential SQLite memory (page cache, lookaside, temp allocations).
     * @returns {boolean}
     */
    shrinkMemory() {
        if (!this.available || !this.db) return false;
        try {
            this.db.exec('PRAGMA shrink_memory;');
            return true;
        } catch {
            return false;
        }
    }

    /**
     * @param {string} [mode]
     * @returns {boolean}
     */
    checkpointWal(mode = 'PASSIVE') {
        if (!this.available || !this.db || this.journalMode !== 'wal') return false;
        const safeMode = mode === 'TRUNCATE' || mode === 'RESTART' ? mode : 'PASSIVE';
        try {
            this.db.exec(`PRAGMA wal_checkpoint(${safeMode});`);
            this.writesSinceCheckpoint = 0;
            return true;
        } catch {
            return false;
        }
    }

    _scheduleWalCheckpoint() {
        if (!this.available || this.journalMode !== 'wal' || this.walCheckpointTimer) return;
        this.walCheckpointTimer = setTimeout(() => {
            this.walCheckpointTimer = null;
            this.checkpointWal('PASSIVE');
        }, 1500);
        if (typeof this.walCheckpointTimer.unref === 'function') this.walCheckpointTimer.unref();
    }

    _removeDbFiles() {
        for (const suffix of ['', '-wal', '-shm']) {
            try {
                const fp = this.dbPath + suffix;
                if (fs.existsSync(fp)) fs.unlinkSync(fp);
            } catch {}
        }
    }

    _canEnableFtsTrigram() {
        if (!this.available || !this.fts5Available || !this.ftsTrigramAvailable) return false;
        if (this.isAndroid || !this.enableFtsTrigramOpt) return false;
        const free = this.fts5HwInfo?.freeDiskGB;
        return free === null || free === undefined || free >= 1;
    }

    _recomputeFts5Enabled() {
        if (!this.available || !this.fts5Available) {
            this.fts5Enabled = false;
            this.ftsTrigramEnabled = false;
            return;
        }
        if (this.fts5Mode === 'on') this.fts5Enabled = true;
        else if (this.fts5Mode === 'off') this.fts5Enabled = false;
        else this.fts5Enabled = Boolean(this.fts5HwInfo.autoEnabled);
        this.ftsTrigramEnabled = this.fts5Enabled && this._canEnableFtsTrigram();
    }

    _init(isRetry) {
        let db = null;
        try {
            fs.mkdirSync(path.dirname(this.dbPath), { recursive: true });
            if (this.engine === 'node:sqlite') {
                try {
                    db = new this.driverClass(this.dbPath, { defensive: true });
                } catch {
                    db = new this.driverClass(this.dbPath);
                }
            } else {
                db = new this.driverClass(this.dbPath);
            }
            db.exec('PRAGMA busy_timeout = 3000;');
            let activeJournal = 'delete';
            try {
                if (this.forceWalFail) {
                    throw new Error('SQLITE_IOERR_SHMOPEN (simulated FUSE WAL failure)');
                }
                const jmRow = db.prepare('PRAGMA journal_mode = WAL;').get();
                if (String(jmRow?.journal_mode || '').toLowerCase() === 'wal') {
                    activeJournal = 'wal';
                } else {
                    db.exec('PRAGMA journal_mode = DELETE;');
                }
            } catch {
                try { db.exec('PRAGMA journal_mode = DELETE;'); } catch {}
                activeJournal = 'delete';
            }
            this.journalMode = activeJournal;
            if (activeJournal === 'wal') {
                try { db.exec('PRAGMA wal_autocheckpoint = 1000;'); } catch {}
                try { db.exec('PRAGMA journal_size_limit = 16777216;'); } catch {}
            }
            db.exec('PRAGMA synchronous = NORMAL;');
            db.exec('PRAGMA temp_store = MEMORY;');
            db.exec(`PRAGMA cache_size = ${this.isAndroid ? -4000 : -16000};`);
            if (!this.isAndroid) {
                try { db.exec('PRAGMA mmap_size = 67108864;'); } catch {}
            }
            // [ST-LagFix v5.3.0] _stSqliteV53 — Enable INCREMENTAL auto_vacuum & reclaim dead freelist pages on existing DBs
            try {
                const avMode = Number(db.prepare('PRAGMA auto_vacuum').get()?.auto_vacuum ?? 0);
                const pageCount = Number(db.prepare('PRAGMA page_count').get()?.page_count ?? 0);
                const freelistCount = Number(db.prepare('PRAGMA freelist_count').get()?.freelist_count ?? 0);
                if (avMode !== 2) {
                    db.exec('PRAGMA auto_vacuum = INCREMENTAL;');
                    if (pageCount > 0 && freelistCount >= 512) {
                        db.exec('VACUUM;');
                    }
                }
            } catch {}

            const verRow = db.prepare('SELECT sqlite_version() AS v').get();
            this.sqliteVersion = verRow?.v || null;

            const uvRow = db.prepare('PRAGMA user_version').get();
            const curUv = Number(uvRow?.user_version ?? 0);
            if (curUv !== 0 && curUv !== 1 && curUv !== 2 && curUv !== 3 && curUv !== 4 && curUv !== SCHEMA_VERSION) {
                db.close();
                db = null;
                this._removeDbFiles();
                if (!isRetry) return this._init(true);
                return;
            }
            if (curUv === 2) {
                try {
                    db.exec(`
                        DROP TABLE IF EXISTS chat_fts;
                        DROP TABLE IF EXISTS chat_fts_state;
                        DROP TABLE IF EXISTS worldinfo_fts;
                        DROP TABLE IF EXISTS worldinfo_fts_entries;
                        DROP TABLE IF EXISTS worldinfo_fts_books;
                    `);
                } catch {}
            }
            if (curUv >= 1 && curUv < 4) {
                // Purge legacy ephemeral sp1/sp2/... token_cache keys that lacked stable model names across reboots
                try { db.exec("DELETE FROM token_cache WHERE cache_key GLOB 'sp[0-9]*:*';"); } catch {}
            }

            db.exec(`
                CREATE TABLE IF NOT EXISTS meta_kv (
                    k TEXT PRIMARY KEY,
                    v TEXT
                );
                CREATE TABLE IF NOT EXISTS chat_meta (
                    file_path TEXT PRIMARY KEY,
                    mtime_ms REAL NOT NULL,
                    size INTEGER NOT NULL,
                    chat_items INTEGER NOT NULL,
                    last_mes TEXT,
                    mes TEXT,
                    metadata_json TEXT,
                    updated_at INTEGER NOT NULL
                );
                CREATE TABLE IF NOT EXISTS worldinfo_meta (
                    file_path TEXT PRIMARY KEY,
                    mtime_ms REAL NOT NULL,
                    size INTEGER NOT NULL,
                    file_id TEXT NOT NULL,
                    name TEXT NOT NULL,
                    extensions_json TEXT NOT NULL,
                    has_th_script INTEGER NOT NULL DEFAULT 0,
                    updated_at INTEGER NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_wi_meta_th ON worldinfo_meta(file_path) WHERE has_th_script = 1;
                CREATE TABLE IF NOT EXISTS token_cache (
                    cache_key TEXT PRIMARY KEY,
                    token_count INTEGER NOT NULL,
                    last_used_at INTEGER NOT NULL
                );
                DROP INDEX IF EXISTS idx_token_cache_lru;
                CREATE INDEX IF NOT EXISTS idx_token_cache_lru_cov ON token_cache(last_used_at, cache_key);
                CREATE TABLE IF NOT EXISTS char_shallow (
                    file_path TEXT PRIMARY KEY,
                    mtime_ms REAL NOT NULL,
                    size INTEGER NOT NULL,
                    shallow_json TEXT NOT NULL,
                    updated_at INTEGER NOT NULL
                );
                CREATE TABLE IF NOT EXISTS chat_dir_stats (
                    char_name TEXT PRIMARY KEY,
                    dir_mtime_ms REAL NOT NULL,
                    total_bytes INTEGER NOT NULL,
                    file_count INTEGER NOT NULL,
                    date_last_chat REAL NOT NULL DEFAULT 0
                );
                CREATE TABLE IF NOT EXISTS preset_meta (
                    file_path TEXT PRIMARY KEY,
                    mtime_ms REAL NOT NULL,
                    size INTEGER NOT NULL,
                    name TEXT NOT NULL,
                    valid_json INTEGER NOT NULL DEFAULT 1,
                    updated_at INTEGER NOT NULL
                );
                CREATE TABLE IF NOT EXISTS backup_vault (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    chat_key TEXT NOT NULL,
                    file_path TEXT NOT NULL,
                    user_handle TEXT NOT NULL DEFAULT '',
                    content_hash TEXT NOT NULL,
                    codec TEXT NOT NULL,
                    raw_bytes INTEGER NOT NULL,
                    comp_bytes INTEGER NOT NULL,
                    msg_count INTEGER NOT NULL,
                    reason TEXT NOT NULL,
                    created_at INTEGER NOT NULL,
                    blob BLOB NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_backup_vault_chat ON backup_vault(chat_key, created_at DESC);
                CREATE INDEX IF NOT EXISTS idx_backup_vault_created ON backup_vault(created_at DESC);
                CREATE UNIQUE INDEX IF NOT EXISTS idx_backup_vault_dedupe ON backup_vault(chat_key, content_hash);
            `);
            const vaultCols = db.prepare('PRAGMA table_info(backup_vault)').all();
            if (!vaultCols.some((c) => c.name === 'user_handle')) {
                db.exec("ALTER TABLE backup_vault ADD COLUMN user_handle TEXT NOT NULL DEFAULT '';");
            }
            db.exec('CREATE INDEX IF NOT EXISTS idx_backup_vault_user ON backup_vault(user_handle, created_at DESC);');

            // Phase 3: Detect & initialize Contentless FTS5 tables (zero raw-text duplication!)
            this.fts5Available = false;
            try {
                db.exec(`
                    CREATE TABLE IF NOT EXISTS chat_fts_state (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        file_path TEXT UNIQUE NOT NULL,
                        mtime_ms REAL NOT NULL,
                        size INTEGER NOT NULL,
                        updated_at INTEGER NOT NULL
                    );
                    CREATE VIRTUAL TABLE IF NOT EXISTS chat_fts USING fts5(
                        content,
                        tokenize='unicode61 remove_diacritics 0',
                        content='',
                        contentless_delete=1,
                        detail=none
                    );
                    CREATE TABLE IF NOT EXISTS worldinfo_fts_books (
                        file_path TEXT PRIMARY KEY,
                        book_name TEXT NOT NULL,
                        mtime_ms REAL NOT NULL,
                        size INTEGER NOT NULL,
                        entry_count INTEGER NOT NULL DEFAULT 0,
                        updated_at INTEGER NOT NULL
                    );
                    CREATE TABLE IF NOT EXISTS worldinfo_fts_entries (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        file_path TEXT NOT NULL,
                        book_name TEXT NOT NULL,
                        uid TEXT NOT NULL,
                        comment TEXT,
                        keys TEXT,
                        preview TEXT
                    );
                    CREATE INDEX IF NOT EXISTS idx_wi_fts_entries_fp ON worldinfo_fts_entries(file_path);
                    CREATE VIRTUAL TABLE IF NOT EXISTS worldinfo_fts USING fts5(
                        comment,
                        keys,
                        body,
                        tokenize='unicode61 remove_diacritics 0',
                        content='',
                        contentless_delete=1,
                        detail=column
                    );
                `);
                this.fts5Available = true;
            } catch (ftsErr) {
                console.warn('[ST-LagFix SQLite] FTS5 không khả dụng trên bản SQLite này (vẫn giữ L2 Index bình thường):', ftsErr?.message || ftsErr);
                this.fts5Available = false;
            }

            this.ftsTrigramAvailable = false;
            const allowTrigramInit = this.fts5Available
                && !this.isAndroid
                && this.enableFtsTrigramOpt
                && (this.fts5HwInfo.freeDiskGB === null || this.fts5HwInfo.freeDiskGB >= 1);
            if (allowTrigramInit) {
                try {
                    const hadChatTri = Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='chat_fts_trigram'").get());
                    const hadWiTri = Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='worldinfo_fts_trigram'").get());
                    db.exec(`
                        CREATE VIRTUAL TABLE IF NOT EXISTS chat_fts_trigram USING fts5(
                            content,
                            tokenize='trigram',
                            content='',
                            contentless_delete=1
                        );
                        CREATE VIRTUAL TABLE IF NOT EXISTS worldinfo_fts_trigram USING fts5(
                            comment,
                            keys,
                            body,
                            tokenize='trigram',
                            content='',
                            contentless_delete=1
                        );
                    `);
                    // Force lazy re-sync if trigram tables were just created on an already-populated DB
                    if (!hadChatTri) {
                        try { db.exec('UPDATE chat_fts_state SET mtime_ms = 0;'); } catch {}
                    }
                    if (!hadWiTri) {
                        try { db.exec('UPDATE worldinfo_fts_books SET mtime_ms = 0;'); } catch {}
                    }
                    this.ftsTrigramAvailable = true;
                } catch {
                    this.ftsTrigramAvailable = false;
                }
            }

            db.exec(`PRAGMA user_version = ${SCHEMA_VERSION};`);
            this.db = db;
            this._prepareStatements();

            try {
                const sbRow = this.stmts.getKv.get('safety_backups');
                this.safetyBackups = Number(sbRow?.v) || 0;
                const modeRow = this.stmts.getKv.get('fts5_mode');
                const savedMode = String(modeRow?.v || 'auto');
                this.fts5Mode = (savedMode === 'on' || savedMode === 'off') ? savedMode : 'auto';
            } catch {}

            this.available = true;
            this._recomputeFts5Enabled();
            try { db.exec('PRAGMA analysis_limit = 400;'); } catch {}
            try { db.exec('PRAGMA optimize(0x10002);'); } catch {}
        } catch (err) {
            try { db?.close(); } catch {}
            try { this.db?.close(); } catch {}
            this.db = null;
            this.available = false;
            this.fts5Enabled = false;
            this.ftsTrigramEnabled = false;
            if (!isRetry) {
                console.warn('[ST-LagFix SQLite] Lỗi mở DB index, đang tự phục hồi tạo mới sạch:', err?.message || err);
                this.healedCount++;
                this._removeDbFiles();
                this._init(true);
            } else {
                console.warn('[ST-LagFix SQLite] Không thể bật SQLite index — tự động lùi về RAM Cache chuẩn:', err?.message || err);
            }
        }
    }

    _prepareStatements() {
        const d = this.db;
        this.stmts = {
            getKv: d.prepare('SELECT v FROM meta_kv WHERE k = ?'),
            setKv: d.prepare('INSERT OR REPLACE INTO meta_kv (k, v) VALUES (?, ?)'),

            getChat: d.prepare('SELECT mtime_ms, size, chat_items, last_mes, mes, metadata_json FROM chat_meta WHERE file_path = ?'),
            putChat: d.prepare('INSERT OR REPLACE INTO chat_meta (file_path, mtime_ms, size, chat_items, last_mes, mes, metadata_json, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'),
            delChat: d.prepare('DELETE FROM chat_meta WHERE file_path = ?'),

            getWi: d.prepare('SELECT mtime_ms, size, file_id, name, extensions_json, has_th_script FROM worldinfo_meta WHERE file_path = ?'),
            putWi: d.prepare('INSERT OR REPLACE INTO worldinfo_meta (file_path, mtime_ms, size, file_id, name, extensions_json, has_th_script, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'),
            delWi: d.prepare('DELETE FROM worldinfo_meta WHERE file_path = ?'),

            getTok: d.prepare('SELECT token_count FROM token_cache WHERE cache_key = ?'),
            putTok: d.prepare('INSERT OR REPLACE INTO token_cache (cache_key, token_count, last_used_at) VALUES (?, ?, ?)'),
            countTok: d.prepare('SELECT COUNT(*) AS c FROM token_cache'),
            pruneTok: d.prepare('DELETE FROM token_cache WHERE cache_key IN (SELECT cache_key FROM token_cache ORDER BY last_used_at ASC LIMIT ?)'),

            getChar: d.prepare('SELECT mtime_ms, size, shallow_json FROM char_shallow WHERE file_path = ?'),
            getAllCharShallow: d.prepare('SELECT file_path, mtime_ms, size, shallow_json FROM char_shallow'),
            putChar: d.prepare('INSERT OR REPLACE INTO char_shallow (file_path, mtime_ms, size, shallow_json, updated_at) VALUES (?, ?, ?, ?, ?)'),
            delChar: d.prepare('DELETE FROM char_shallow WHERE file_path = ?'),

            getChatDirStats: d.prepare('SELECT dir_mtime_ms, total_bytes, file_count, date_last_chat FROM chat_dir_stats WHERE char_name = ?'),
            getAllChatDirStats: d.prepare('SELECT char_name, dir_mtime_ms, total_bytes, file_count, date_last_chat FROM chat_dir_stats'),
            putChatDirStats: d.prepare('INSERT OR REPLACE INTO chat_dir_stats (char_name, dir_mtime_ms, total_bytes, file_count, date_last_chat) VALUES (?, ?, ?, ?, ?)'),
            delChatDirStats: d.prepare('DELETE FROM chat_dir_stats WHERE char_name = ?'),

            getPreset: d.prepare('SELECT mtime_ms, size, name, valid_json FROM preset_meta WHERE file_path = ?'),
            putPreset: d.prepare('INSERT OR REPLACE INTO preset_meta (file_path, mtime_ms, size, name, valid_json, updated_at) VALUES (?, ?, ?, ?, ?, ?)'),
            delPreset: d.prepare('DELETE FROM preset_meta WHERE file_path = ?'),

            insVault: d.prepare('INSERT OR IGNORE INTO backup_vault (chat_key, file_path, user_handle, content_hash, codec, raw_bytes, comp_bytes, msg_count, reason, created_at, blob) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'),
            listVault: d.prepare('SELECT id, chat_key, file_path, user_handle, codec, raw_bytes, comp_bytes, msg_count, reason, created_at FROM backup_vault ORDER BY created_at DESC LIMIT ?'),
            listVaultByUser: d.prepare('SELECT id, chat_key, file_path, user_handle, codec, raw_bytes, comp_bytes, msg_count, reason, created_at FROM backup_vault WHERE user_handle = ? ORDER BY created_at DESC LIMIT ?'),
            getVaultBlob: d.prepare('SELECT id, chat_key, user_handle, codec, raw_bytes, comp_bytes, msg_count, created_at, blob FROM backup_vault WHERE id = ?'),
            vaultSummary: d.prepare('SELECT COUNT(*) AS c, COALESCE(SUM(raw_bytes), 0) AS raw_b, COALESCE(SUM(comp_bytes), 0) AS comp_b FROM backup_vault'),
            oldestAutoVault: d.prepare("SELECT id FROM backup_vault ORDER BY CASE WHEN reason = 'safety_guard' THEN 1 ELSE 0 END ASC, created_at ASC LIMIT ?"),
            delVaultById: d.prepare('DELETE FROM backup_vault WHERE id = ?'),

            countChat: d.prepare('SELECT COUNT(*) AS c FROM chat_meta'),
            countWi: d.prepare('SELECT COUNT(*) AS c FROM worldinfo_meta'),
            countWiScripts: d.prepare('SELECT COUNT(*) AS c FROM worldinfo_meta WHERE has_th_script = 1'),
            countChar: d.prepare('SELECT COUNT(*) AS c FROM char_shallow'),
            countChatDirStats: d.prepare('SELECT COUNT(*) AS c FROM chat_dir_stats'),
            countPreset: d.prepare('SELECT COUNT(*) AS c FROM preset_meta'),
        };

        if (this.fts5Available) {
            Object.assign(this.stmts, {
                getChatFtsState: d.prepare('SELECT id, mtime_ms, size FROM chat_fts_state WHERE file_path = ?'),
                insChatFtsState: d.prepare('INSERT INTO chat_fts_state (file_path, mtime_ms, size, updated_at) VALUES (?, ?, ?, ?)'),
                updChatFtsState: d.prepare('UPDATE chat_fts_state SET mtime_ms = ?, size = ?, updated_at = ? WHERE id = ?'),
                staleChatFts: d.prepare('UPDATE chat_fts_state SET mtime_ms = 0 WHERE file_path = ?'),
                delChatFtsState: d.prepare('DELETE FROM chat_fts_state WHERE id = ?'),
                insChatFts: d.prepare('INSERT INTO chat_fts (rowid, content) VALUES (?, ?)'),
                delChatFts: d.prepare('DELETE FROM chat_fts WHERE rowid = ?'),
                searchChatFts: d.prepare('SELECT s.file_path FROM chat_fts f JOIN chat_fts_state s ON s.id = f.rowid WHERE chat_fts MATCH ?'),
                countChatFts: d.prepare('SELECT COUNT(*) AS c FROM chat_fts_state'),

                getWiFtsBook: d.prepare('SELECT mtime_ms, size, entry_count FROM worldinfo_fts_books WHERE file_path = ?'),
                listWiFtsBooks: d.prepare('SELECT file_path FROM worldinfo_fts_books'),
                putWiFtsBook: d.prepare('INSERT OR REPLACE INTO worldinfo_fts_books (file_path, book_name, mtime_ms, size, entry_count, updated_at) VALUES (?, ?, ?, ?, ?, ?)'),
                staleWiFtsBook: d.prepare('UPDATE worldinfo_fts_books SET mtime_ms = 0 WHERE file_path = ?'),
                delWiFtsBook: d.prepare('DELETE FROM worldinfo_fts_books WHERE file_path = ?'),
                getWiFtsEntryIds: d.prepare('SELECT id FROM worldinfo_fts_entries WHERE file_path = ?'),
                insWiFtsEntry: d.prepare('INSERT INTO worldinfo_fts_entries (file_path, book_name, uid, comment, keys, preview) VALUES (?, ?, ?, ?, ?, ?)'),
                delWiFtsEntriesByFp: d.prepare('DELETE FROM worldinfo_fts_entries WHERE file_path = ?'),
                insWiFts: d.prepare('INSERT INTO worldinfo_fts (rowid, comment, keys, body) VALUES (?, ?, ?, ?)'),
                delWiFts: d.prepare('DELETE FROM worldinfo_fts WHERE rowid = ?'),
                searchWiFts: d.prepare(`
                    SELECT e.book_name, e.uid, e.comment, e.keys, e.preview,
                        (CASE WHEN lower(coalesce(e.keys, '')) LIKE ? ESCAPE '\\' THEN 100 ELSE 0 END
                         + CASE WHEN lower(coalesce(e.comment, '')) LIKE ? ESCAPE '\\' THEN 60 ELSE 0 END
                         + CASE WHEN lower(coalesce(e.preview, '')) LIKE ? ESCAPE '\\' THEN 25 ELSE 0 END
                         + CASE WHEN lower(coalesce(e.book_name, '')) LIKE ? ESCAPE '\\' THEN 20 ELSE 0 END) AS rel
                    FROM worldinfo_fts f
                    JOIN worldinfo_fts_entries e ON e.id = f.rowid
                    WHERE worldinfo_fts MATCH ?
                    ORDER BY rel DESC, length(coalesce(e.keys, '')) ASC, e.id ASC
                    LIMIT ?
                `),
                searchWiLike: d.prepare(`
                    SELECT book_name, uid, comment, keys, preview,
                        (CASE WHEN lower(coalesce(keys, '')) LIKE ? ESCAPE '\\' THEN 100 ELSE 0 END
                         + CASE WHEN lower(coalesce(comment, '')) LIKE ? ESCAPE '\\' THEN 60 ELSE 0 END
                         + CASE WHEN lower(coalesce(preview, '')) LIKE ? ESCAPE '\\' THEN 25 ELSE 0 END) AS rel
                    FROM worldinfo_fts_entries
                    WHERE lower(coalesce(comment, '')) LIKE ? ESCAPE '\\' OR lower(coalesce(keys, '')) LIKE ? ESCAPE '\\' OR lower(coalesce(preview, '')) LIKE ? ESCAPE '\\'
                    ORDER BY rel DESC, id ASC
                    LIMIT ?
                `),
                countWiFtsBooks: d.prepare('SELECT COUNT(*) AS c FROM worldinfo_fts_books'),
                countWiFtsEntries: d.prepare('SELECT COUNT(*) AS c FROM worldinfo_fts_entries'),
            });
            if (this.ftsTrigramAvailable) {
                Object.assign(this.stmts, {
                    insChatFtsTrigram: d.prepare('INSERT INTO chat_fts_trigram (rowid, content) VALUES (?, ?)'),
                    delChatFtsTrigram: d.prepare('DELETE FROM chat_fts_trigram WHERE rowid = ?'),
                    searchChatFtsTrigram: d.prepare('SELECT s.file_path FROM chat_fts_trigram f JOIN chat_fts_state s ON s.id = f.rowid WHERE chat_fts_trigram MATCH ?'),
                    insWiFtsTrigram: d.prepare('INSERT INTO worldinfo_fts_trigram (rowid, comment, keys, body) VALUES (?, ?, ?, ?)'),
                    delWiFtsTrigram: d.prepare('DELETE FROM worldinfo_fts_trigram WHERE rowid = ?'),
                    searchWiFtsTrigram: d.prepare(`
                        SELECT e.book_name, e.uid, e.comment, e.keys, e.preview,
                            (CASE WHEN lower(coalesce(e.keys, '')) LIKE ? ESCAPE '\\' THEN 100 ELSE 0 END
                             + CASE WHEN lower(coalesce(e.comment, '')) LIKE ? ESCAPE '\\' THEN 60 ELSE 0 END
                             + CASE WHEN lower(coalesce(e.preview, '')) LIKE ? ESCAPE '\\' THEN 25 ELSE 0 END
                             + CASE WHEN lower(coalesce(e.book_name, '')) LIKE ? ESCAPE '\\' THEN 20 ELSE 0 END) AS rel
                        FROM worldinfo_fts_trigram f
                        JOIN worldinfo_fts_entries e ON e.id = f.rowid
                        WHERE worldinfo_fts_trigram MATCH ?
                        ORDER BY rel DESC, length(coalesce(e.keys, '')) ASC, e.id ASC
                        LIMIT ?
                    `),
                });
            }
            // SQLite FTS5 contentless_delete=1 sets connection-wide sqlite3_last_insert_rowid() to a 64-bit internal value
            // (> Number.MAX_SAFE_INTEGER) on DELETE; enable readBigInts on all FTS5 mutation statements for node:sqlite
            // so neither the FTS5 DELETE nor any subsequent stmt.run() before the next INSERT ever throws ERR_OUT_OF_RANGE!
            for (const stmt of [
                this.stmts.delChatFts, this.stmts.delChatFtsState, this.stmts.updChatFtsState,
                this.stmts.insChatFtsState, this.stmts.insChatFts, this.stmts.staleChatFts,
                this.stmts.delWiFts, this.stmts.delWiFtsEntriesByFp, this.stmts.delWiFtsBook,
                this.stmts.putWiFtsBook, this.stmts.insWiFtsEntry, this.stmts.insWiFts, this.stmts.staleWiFtsBook,
                this.stmts.insChatFtsTrigram, this.stmts.delChatFtsTrigram,
                this.stmts.insWiFtsTrigram, this.stmts.delWiFtsTrigram,
            ]) {
                try { if (typeof stmt?.setReadBigInts === 'function') stmt.setReadBigInts(true); } catch {}
            }
        }
    }

    _handleRuntimeError(err) {
        const msg = String(err?.message || '');
        if (/corrupt|malformed|not a database|disk i\/o/i.test(msg)) {
            if (this.healedCount < 2) {
                console.warn('[ST-LagFix SQLite] Phát hiện DB lỗi, đang tự phục hồi sạch:', msg);
                this.healedCount++;
                try { this.db?.close(); } catch {}
                this.db = null;
                this.available = false;
                this.fts5Enabled = false;
                this.ftsTrigramEnabled = false;
                this._clearPending();
                this._removeDbFiles();
                this._init(true);
            } else {
                this.available = false;
                this.fts5Enabled = false;
                this.ftsTrigramEnabled = false;
            }
        }
    }

    _clearPending() {
        this.pending.chatUpserts.clear();
        this.pending.chatDeletes.clear();
        this.pending.wiUpserts.clear();
        this.pending.wiDeletes.clear();
        this.pending.tokUpserts.clear();
        this.pending.charUpserts.clear();
        this.pending.charDeletes.clear();
    }

    _reclaimFreePages(maxPages = 256) {
        if (!this.available || !this.db) return;
        try {
            const fl = Number(this.db.prepare('PRAGMA freelist_count').get()?.freelist_count ?? 0);
            if (fl > 64) {
                const n = Math.max(64, Math.min(2048, Number(maxPages) || 256));
                this.db.exec(`PRAGMA incremental_vacuum(${n});`);
            }
        } catch {}
    }

    _scheduleFlush() {
        if (!this.available || this.flushTimer) return;
        this.flushTimer = setTimeout(() => {
            this.flushTimer = null;
            this.flush();
        }, FLUSH_DEBOUNCE_MS);
        if (typeof this.flushTimer.unref === 'function') this.flushTimer.unref();
    }

    flush() {
        if (this.flushTimer) {
            clearTimeout(this.flushTimer);
            this.flushTimer = null;
        }
        if (!this.available || !this.db) return;
        const p = this.pending;
        const total = p.chatUpserts.size + p.chatDeletes.size + p.wiUpserts.size + p.wiDeletes.size + p.tokUpserts.size + p.charUpserts.size + p.charDeletes.size;
        if (total === 0) return;

        const now = Date.now();
        try {
            this.db.exec('BEGIN IMMEDIATE');
            try {
                for (const fp of p.chatDeletes) this.stmts.delChat.run(fp);
                for (const [fp, row] of p.chatUpserts) {
                    this.stmts.putChat.run(fp, row.mtimeMs, row.size, row.chat_items, row.last_mes ?? null, row.mes ?? null, row.metadata_json ?? null, now);
                }
                for (const fp of p.wiDeletes) this.stmts.delWi.run(fp);
                for (const [fp, row] of p.wiUpserts) {
                    this.stmts.putWi.run(fp, row.mtimeMs, row.size, row.file_id, row.name, row.extensions_json, row.has_th_script ? 1 : 0, now);
                }
                for (const [k, count] of p.tokUpserts) {
                    this.stmts.putTok.run(k, count, now);
                }
                for (const fp of p.charDeletes) this.stmts.delChar.run(fp);
                for (const [fp, row] of p.charUpserts) {
                    this.stmts.putChar.run(fp, row.mtimeMs, row.size, row.shallow_json, now);
                }
                this.db.exec('COMMIT');
            } catch (innerErr) {
                try { this.db.exec('ROLLBACK'); } catch {}
                throw innerErr;
            }

            this.writesSincePrune += p.tokUpserts.size;
            this.writesSinceCheckpoint += total;
            this.writesSinceOptimize += total;
            this._clearPending();

            if (this.writesSinceOptimize >= 1000) {
                this.writesSinceOptimize = 0;
                try { this.db.exec('PRAGMA optimize;'); } catch {}
            }

            if (this.journalMode === 'wal' && (this.writesSinceCheckpoint >= 250 || this.getWalBytes() > 16777216)) {
                this._scheduleWalCheckpoint();
            }

            if (this.writesSincePrune >= 500) {
                this.writesSincePrune = 0;
                const cnt = Number(this.stmts.countTok.get()?.c ?? 0);
                if (cnt > this.tokenCacheCap) {
                    const excess = cnt - Math.floor(this.tokenCacheCap * 0.85);
                    if (excess > 0) {
                        this.stmts.pruneTok.run(excess);
                        this._reclaimFreePages(512);
                    }
                }
            }
        } catch (err) {
            this._clearPending();
            this._handleRuntimeError(err);
        }
    }

    // --- 1. chat_meta ---
    /**
     * @param {string} filePath
     * @param {number} mtimeMs
     * @param {number} size
     * @param {boolean} [needMetadata]
     * @returns {Record<string, any> | null}
     */
    getChatMeta(filePath, mtimeMs, size, needMetadata = false) {
        if (!this.available || !filePath) return null;
        if (this.pending.chatDeletes.has(filePath)) return null;
        const pend = this.pending.chatUpserts.get(filePath);
        if (pend && pend.mtimeMs === mtimeMs && pend.size === size) {
            if (needMetadata && pend.metadata_json === null) return null;
            this.hits.chat++;
            return {
                chat_items: pend.chat_items,
                last_mes: pend.last_mes,
                mes: pend.mes,
                chat_metadata: needMetadata && pend.metadata_json ? JSON.parse(pend.metadata_json) : undefined,
            };
        }
        try {
            const row = this.stmts.getChat.get(filePath);
            if (row && row.mtime_ms === mtimeMs && row.size === size) {
                if (needMetadata && row.metadata_json === null) {
                    this.misses.chat++;
                    return null;
                }
                this.hits.chat++;
                return {
                    chat_items: row.chat_items,
                    last_mes: row.last_mes,
                    mes: row.mes,
                    chat_metadata: needMetadata && row.metadata_json ? JSON.parse(row.metadata_json) : undefined,
                };
            }
            this.misses.chat++;
            return null;
        } catch (err) {
            this._handleRuntimeError(err);
            return null;
        }
    }

    /**
     * @param {string} filePath
     * @returns {{ size: number, chat_items: number } | null}
     */
    getLastKnownChatMeta(filePath) {
        if (!this.available || !filePath) return null;
        const pend = this.pending.chatUpserts.get(filePath);
        if (pend) return { size: pend.size, chat_items: pend.chat_items };
        try {
            const row = this.stmts.getChat.get(filePath);
            return row ? { size: row.size, chat_items: row.chat_items } : null;
        } catch {
            return null;
        }
    }

    /**
     * @param {string} filePath
     * @param {number} mtimeMs
     * @param {number} size
     * @param {Record<string, any>} info
     * @param {boolean} [hasMetadata]
     */
    putChatMeta(filePath, mtimeMs, size, info, hasMetadata = false) {
        if (!this.available || !filePath || !info) return;
        this.pending.chatDeletes.delete(filePath);
        let metadataJson = null;
        if (hasMetadata) {
            try { metadataJson = JSON.stringify(info.chat_metadata || {}); } catch { metadataJson = '{}'; }
        }
        this.pending.chatUpserts.set(filePath, {
            mtimeMs,
            size,
            chat_items: Number(info.chat_items) || 0,
            last_mes: info.last_mes != null ? String(info.last_mes) : null,
            mes: typeof info.mes === 'string' ? info.mes.slice(0, 1200) : null,
            metadata_json: metadataJson,
        });
        this._scheduleFlush();
    }

    deleteChatMeta(filePath) {
        if (!this.available || !filePath) return;
        this.pending.chatUpserts.delete(filePath);
        this.pending.chatDeletes.add(filePath);
        this.invalidateChatFts(filePath);
        this._scheduleFlush();
    }

    // --- 2. worldinfo_meta ---
    /**
     * @param {string} filePath
     * @param {number} mtimeMs
     * @param {number} size
     * @returns {{ file_id: string, name: string, extensions: Record<string, any> } | null}
     */
    getWorldInfoMeta(filePath, mtimeMs, size) {
        if (!this.available || !filePath) return null;
        if (this.pending.wiDeletes.has(filePath)) return null;
        const pend = this.pending.wiUpserts.get(filePath);
        if (pend && pend.mtimeMs === mtimeMs && pend.size === size) {
            this.hits.worldinfo++;
            return { file_id: pend.file_id, name: pend.name, extensions: JSON.parse(pend.extensions_json) };
        }
        try {
            const row = this.stmts.getWi.get(filePath);
            if (row && row.mtime_ms === mtimeMs && row.size === size) {
                this.hits.worldinfo++;
                return { file_id: row.file_id, name: row.name, extensions: JSON.parse(row.extensions_json) };
            }
            this.misses.worldinfo++;
            return null;
        } catch (err) {
            this._handleRuntimeError(err);
            return null;
        }
    }

    /**
     * @param {string} filePath
     * @param {number} mtimeMs
     * @param {number} size
     * @param {Record<string, any>} meta
     * @param {boolean} [hasThScript]
     */
    putWorldInfoMeta(filePath, mtimeMs, size, meta, hasThScript = false) {
        if (!this.available || !filePath || !meta) return;
        this.pending.wiDeletes.delete(filePath);
        let extJson = '{}';
        try { extJson = JSON.stringify(meta.extensions || {}); } catch {}
        this.pending.wiUpserts.set(filePath, {
            mtimeMs,
            size,
            file_id: String(meta.file_id || ''),
            name: String(meta.name || ''),
            extensions_json: extJson,
            has_th_script: hasThScript ? 1 : 0,
        });
        this._scheduleFlush();
    }

    deleteWorldInfoMeta(filePath) {
        if (!this.available || !filePath) return;
        this.pending.wiUpserts.delete(filePath);
        this.pending.wiDeletes.add(filePath);
        this.invalidateWorldbookFts(filePath);
        this._scheduleFlush();
    }

    // --- 3. token_cache ---
    /**
     * @param {string} cacheKey
     * @returns {number | undefined}
     */
    getTokenCount(cacheKey) {
        if (!this.available || !cacheKey) return undefined;
        if (this.pending.tokUpserts.has(cacheKey)) {
            this.hits.token++;
            return this.pending.tokUpserts.get(cacheKey);
        }
        try {
            const row = this.stmts.getTok.get(cacheKey);
            if (row && typeof row.token_count === 'number') {
                this.hits.token++;
                return row.token_count;
            }
            this.misses.token++;
            return undefined;
        } catch (err) {
            this._handleRuntimeError(err);
            return undefined;
        }
    }

    /**
     * @param {string} cacheKey
     * @param {number} count
     */
    putTokenCount(cacheKey, count) {
        if (!this.available || !cacheKey || typeof count !== 'number' || !Number.isFinite(count)) return;
        this.pending.tokUpserts.set(cacheKey, Math.round(count));
        if (this.pending.tokUpserts.size >= 200) {
            this.flush();
        } else {
            this._scheduleFlush();
        }
    }

    // --- 4. char_shallow (Phase 2) ---
    /**
     * @param {string} filePath
     * @param {number} mtimeMs
     * @param {number} size
     * @returns {any}
     */
    getCharShallow(filePath, mtimeMs, size) {
        if (!this.available || !filePath) return null;
        if (this.pending.charDeletes.has(filePath)) return null;
        const pend = this.pending.charUpserts.get(filePath);
        if (pend && pend.mtimeMs === mtimeMs && pend.size === size) {
            this.hits.char++;
            return JSON.parse(pend.shallow_json);
        }
        try {
            const row = this.stmts.getChar.get(filePath);
            if (row && row.mtime_ms === mtimeMs && row.size === size) {
                this.hits.char++;
                return JSON.parse(row.shallow_json);
            }
            this.misses.char++;
            return null;
        } catch (err) {
            this._handleRuntimeError(err);
            return null;
        }
    }

    putCharShallow(filePath, mtimeMs, size, shallowObj) {
        if (!this.available || !filePath || !shallowObj) return;
        this.pending.charDeletes.delete(filePath);
        try {
            this.pending.charUpserts.set(filePath, {
                mtimeMs,
                size,
                shallow_json: JSON.stringify(shallowObj),
            });
            this._scheduleFlush();
        } catch {}
    }

    deleteCharShallow(filePath) {
        if (!this.available || !filePath) return;
        this.pending.charUpserts.delete(filePath);
        this.pending.charDeletes.add(filePath);
        this._scheduleFlush();
    }

    /**
     * Loads all cached char_shallow rows in a single bulk query (uses setReturnArrays when supported).
     * @returns {Map<string, { mtime_ms: number, size: number, shallow_json: string }>}
     */
    getAllCharShallowBulk() {
        /** @type {Map<string, { mtime_ms: number, size: number, shallow_json: string }>} */
        const out = new Map();
        if (!this.available || !this.db || !this.stmts.getAllCharShallow) return out;
        try {
            const stmt = this.stmts.getAllCharShallow;
            if (typeof stmt.setReturnArrays === 'function') {
                try { stmt.setReturnArrays(true); } catch {}
            }
            const rows = stmt.all();
            for (let i = 0; i < rows.length; i++) {
                const r = rows[i];
                if (Array.isArray(r)) {
                    if (r[0]) out.set(String(r[0]), { mtime_ms: Number(r[1]), size: Number(r[2]), shallow_json: String(r[3]) });
                } else if (r && r.file_path) {
                    out.set(String(r.file_path), { mtime_ms: Number(r.mtime_ms), size: Number(r.size), shallow_json: String(r.shallow_json) });
                }
            }
            for (const fp of this.pending.charDeletes) out.delete(fp);
            for (const [fp, row] of this.pending.charUpserts) {
                out.set(fp, { mtime_ms: row.mtimeMs, size: row.size, shallow_json: row.shallow_json });
            }
        } catch (err) {
            this._handleRuntimeError(err);
        }
        return out;
    }

    /**
     * @param {string} charName
     * @returns {{ dir_mtime_ms: number, total_bytes: number, file_count: number, date_last_chat: number } | null}
     */
    getChatDirStats(charName) {
        if (!this.available || !this.db || !charName || !this.stmts.getChatDirStats) return null;
        try {
            const row = this.stmts.getChatDirStats.get(charName);
            if (!row) return null;
            return {
                dir_mtime_ms: Number(row.dir_mtime_ms),
                total_bytes: Number(row.total_bytes),
                file_count: Number(row.file_count),
                date_last_chat: Number(row.date_last_chat) || 0,
            };
        } catch (err) {
            this._handleRuntimeError(err);
            return null;
        }
    }

    /**
     * Loads all cached chat_dir_stats rows in a single bulk query (uses setReturnArrays when supported).
     * @returns {Map<string, { dir_mtime_ms: number, total_bytes: number, file_count: number, date_last_chat: number }>}
     */
    getAllChatDirStatsBulk() {
        /** @type {Map<string, { dir_mtime_ms: number, total_bytes: number, file_count: number, date_last_chat: number }>} */
        const out = new Map();
        if (!this.available || !this.db || !this.stmts.getAllChatDirStats) return out;
        try {
            const stmt = this.stmts.getAllChatDirStats;
            if (typeof stmt.setReturnArrays === 'function') {
                try { stmt.setReturnArrays(true); } catch {}
            }
            const rows = stmt.all();
            for (let i = 0; i < rows.length; i++) {
                const r = rows[i];
                if (Array.isArray(r)) {
                    if (r[0]) {
                        out.set(String(r[0]), {
                            dir_mtime_ms: Number(r[1]),
                            total_bytes: Number(r[2]),
                            file_count: Number(r[3]),
                            date_last_chat: Number(r[4]) || 0,
                        });
                    }
                } else if (r && r.char_name) {
                    out.set(String(r.char_name), {
                        dir_mtime_ms: Number(r.dir_mtime_ms),
                        total_bytes: Number(r.total_bytes),
                        file_count: Number(r.file_count),
                        date_last_chat: Number(r.date_last_chat) || 0,
                    });
                }
            }
        } catch (err) {
            this._handleRuntimeError(err);
        }
        return out;
    }

    /**
     * @param {string} charName
     * @param {number} dirMtimeMs
     * @param {number} totalBytes
     * @param {number} fileCount
     * @param {number} [dateLastChat]
     */
    setChatDirStats(charName, dirMtimeMs, totalBytes, fileCount, dateLastChat = 0) {
        if (!this.available || !this.db || !charName || !this.stmts.putChatDirStats) return;
        try {
            this.stmts.putChatDirStats.run(
                String(charName),
                Number(dirMtimeMs) || 0,
                Math.max(0, Math.round(Number(totalBytes) || 0)),
                Math.max(0, Math.round(Number(fileCount) || 0)),
                Number(dateLastChat) || 0,
            );
        } catch (err) {
            this._handleRuntimeError(err);
        }
    }

    /**
     * @param {string} charName
     */
    invalidateChatDirStats(charName) {
        if (!this.available || !this.db || !charName || !this.stmts.delChatDirStats) return;
        try {
            this.stmts.delChatDirStats.run(String(charName));
        } catch (err) {
            this._handleRuntimeError(err);
        }
    }

    // --- 5. Chat Size-Drop Safety Backup Guard (Phase 2, hardened v9.0.8) ---
    /**
     * @param {string} filePath
     * @param {string | null | undefined} newJsonlData
     * @param {any[]} newChatArray
     * @param {string} backupDir
     * @param {string} backupKey
     * @param {string | number} [timestampStr]
     * @param {Record<string, any>} [opts]
     * @returns {string | null}
     */
    guardChatSizeDrop(filePath, newJsonlData, newChatArray, backupDir, backupKey, timestampStr, opts = {}) {
        const extraOpts = (opts && typeof opts === 'object') ? opts : {};
        return guardChatSizeDropFile(filePath, newJsonlData, newChatArray, backupDir, backupKey, timestampStr, {
            ...extraOpts,
            getLastKnownChatMeta: (fp) => this.getLastKnownChatMeta(fp),
            onBackupCreated: ({ safeKey, prevItems }) => {
                this.safetyBackups++;
                if (this.available && this.stmts.setKv) {
                    try { this.stmts.setKv.run('safety_backups', String(this.safetyBackups)); } catch {}
                }
                try {
                    const stCheck = fs.statSync(filePath);
                    if (stCheck.size <= 256 * 1024 * 1024) {
                        const prevRaw = fs.readFileSync(filePath, 'utf8');
                        this.saveVaultSnapshotAsync(filePath, safeKey, prevRaw, prevItems, 'safety_guard');
                    }
                } catch {}
            },
        });
    }

    // --- 5b. Phase 4B: preset_meta + zstd Compressed Backup Vault ---
    getPresetMeta(filePath, mtimeMs, size) {
        if (!this.available || !filePath) return null;
        try {
            const row = this.stmts.getPreset.get(filePath);
            if (row && row.mtime_ms === mtimeMs && row.size === size) {
                this.hits.preset++;
                return { name: row.name, valid_json: Boolean(row.valid_json) };
            }
            this.misses.preset++;
            return null;
        } catch (err) {
            this._handleRuntimeError(err);
            return null;
        }
    }

    putPresetMeta(filePath, mtimeMs, size, name, validJson = true) {
        if (!this.available || !filePath) return;
        try {
            this.stmts.putPreset.run(filePath, mtimeMs, size, String(name || ''), validJson ? 1 : 0, Date.now());
        } catch (err) {
            this._handleRuntimeError(err);
        }
    }

    deletePresetMeta(filePath) {
        if (!this.available || !filePath) return;
        try {
            this.stmts.delPreset.run(filePath);
        } catch (err) {
            this._handleRuntimeError(err);
        }
    }

    _inferVaultUserHandle(filePath, explicitHandle = '') {
        const direct = typeof explicitHandle === 'string' ? explicitHandle.trim() : '';
        if (direct) return direct;
        const m = String(filePath || '').replace(/\\/g, '/').match(/\/([^/]+)\/chats\//i);
        return m ? m[1] : '';
    }

    _commitVaultRecordAndPrune({ safeKey, filePath, userHandle = '', hash, codec, rawBytes, compBuf, msgCount, reason, now }) {
        const resolvedHandle = this._inferVaultUserHandle(filePath, userHandle);
        const info = this.stmts.insVault.run(
            safeKey,
            filePath,
            resolvedHandle,
            hash,
            codec,
            rawBytes,
            compBuf.length,
            Math.max(0, Number(msgCount) || 0),
            String(reason || 'auto'),
            now,
            compBuf,
        );
        const sum = this.stmts.vaultSummary.get();
        if (sum && (Number(sum.c) > this.vaultMaxItems || Number(sum.comp_b) > this.vaultMaxBytes)) {
            const countOver = Number(sum.c) > this.vaultMaxItems ? (Number(sum.c) - this.vaultMaxItems) : 0;
            const over = countOver > 0
                ? countOver
                : Math.min(5, Math.max(1, Math.floor(Number(sum.c) / 2)));
            const victims = this.stmts.oldestAutoVault.all(over);
            if (victims.length) {
                this.db.exec('BEGIN IMMEDIATE');
                try {
                    for (const v of victims) this.stmts.delVaultById.run(v.id);
                    this.db.exec('COMMIT');
                    this._reclaimFreePages(512);
                } catch (e) {
                    try { this.db.exec('ROLLBACK'); } catch {}
                    throw e;
                }
            }
        }
        return info;
    }

    /**
     * @param {string} filePath
     * @param {string} chatKey
     * @param {string | Buffer} jsonlData
     * @param {number} msgCount
     * @param {string} [reason]
     * @param {string} [userHandle]
     * @returns {Record<string, any>}
     */
    saveVaultSnapshot(filePath, chatKey, jsonlData, msgCount, reason = 'auto', userHandle = '') {
        if (!this.available || !this.db || !filePath || !jsonlData) return { ok: false, skipped: 'unavailable' };
        try {
            const safeKey = String(chatKey || path.parse(filePath).name || 'chat').replace(/[^a-z0-9_\-\u00C0-\u024F\u1E00-\u1EFF]/gi, '_').slice(0, 80);
            const rawBuf = Buffer.isBuffer(jsonlData) ? jsonlData : Buffer.from(String(jsonlData), 'utf8');
            const maxRaw = reason === 'auto' ? this.vaultAutoMaxRawBytes : this.vaultMaxRawBytes;
            if (rawBuf.length < 4096 || rawBuf.length > maxRaw) {
                return { ok: false, skipped: 'size_out_of_range' };
            }
            const now = Date.now();
            if (reason === 'auto') {
                const lastAt = this.vaultLastAutoAt.get(safeKey) || 0;
                if (now - lastAt < VAULT_MIN_INTERVAL_MS) {
                    return { ok: false, skipped: 'rate_limited' };
                }
            }

            const hash = typeof crypto.hash === 'function'
                ? crypto.hash('sha256', rawBuf, 'base64url')
                : crypto.createHash('sha256').update(rawBuf).digest('base64url');
            const codec = HAS_ZSTD_SYNC ? 'zstd' : 'gzip';
            const compBuf = HAS_ZSTD_SYNC
                ? zlib.zstdCompressSync(rawBuf, { params: { [zlib.constants.ZSTD_c_compressionLevel]: 1 } })
                : zlib.gzipSync(rawBuf, { level: 4 });

            const info = this._commitVaultRecordAndPrune({
                safeKey,
                filePath,
                userHandle,
                hash,
                codec,
                rawBytes: rawBuf.length,
                compBuf,
                msgCount,
                reason,
                now,
            });
            if (reason === 'auto') this.vaultLastAutoAt.set(safeKey, now);
            return {
                ok: true,
                inserted: Number(info?.changes ?? 0) > 0,
                codec,
                rawBytes: rawBuf.length,
                compBytes: compBuf.length,
                savedPct: rawBuf.length > 0 ? +((1 - compBuf.length / rawBuf.length) * 100).toFixed(1) : 0,
            };
        } catch (err) {
            this._handleRuntimeError(err);
            return { ok: false, error: err?.message || 'Vault save failed' };
        }
    }

    /**
     * @param {string} filePath
     * @param {string} chatKey
     * @param {string | Buffer} jsonlData
     * @param {number} msgCount
     * @param {string} [reason]
     * @param {string} [userHandle]
     */
    saveVaultSnapshotAsync(filePath, chatKey, jsonlData, msgCount, reason = 'auto', userHandle = '') {
        if (!this.available || !this.db || !filePath || !jsonlData) return;
        try {
            const safeKey = String(chatKey || path.parse(filePath).name || 'chat').replace(/[^a-z0-9_\-\u00C0-\u024F\u1E00-\u1EFF]/gi, '_').slice(0, 80);
            const now = Date.now();
            if (reason === 'auto') {
                const approxLen = Buffer.isBuffer(jsonlData) ? jsonlData.length : String(jsonlData).length;
                if (approxLen < 4096 || approxLen > this.vaultAutoMaxRawBytes) return;
                const lastAt = this.vaultLastAutoAt.get(safeKey) || 0;
                if (now - lastAt < VAULT_MIN_INTERVAL_MS) return;
                this.vaultLastAutoAt.set(safeKey, now);
            }
            setImmediate(() => {
                try {
                    if (!this.available || !this.db) return;
                    const rawBuf = Buffer.isBuffer(jsonlData) ? jsonlData : Buffer.from(String(jsonlData), 'utf8');
                    const maxRaw = reason === 'auto' ? this.vaultAutoMaxRawBytes : this.vaultMaxRawBytes;
                    if (rawBuf.length < 4096 || rawBuf.length > maxRaw) return;
                    const hash = typeof crypto.hash === 'function'
                        ? crypto.hash('sha256', rawBuf, 'base64url')
                        : crypto.createHash('sha256').update(rawBuf).digest('base64url');
                    const codec = HAS_ZSTD_ASYNC ? 'zstd' : 'gzip';
                    const onCompressed = (err, compBuf) => {
                        if (err || !compBuf || !this.available || !this.db) return;
                        try {
                            this._commitVaultRecordAndPrune({
                                safeKey,
                                filePath,
                                userHandle,
                                hash,
                                codec,
                                rawBytes: rawBuf.length,
                                compBuf,
                                msgCount,
                                reason,
                                now,
                            });
                        } catch (writeErr) {
                            this._handleRuntimeError(writeErr);
                        }
                    };
                    if (HAS_ZSTD_ASYNC) {
                        zlib.zstdCompress(rawBuf, { params: { [zlib.constants.ZSTD_c_compressionLevel]: 1 } }, onCompressed);
                    } else {
                        zlib.gzip(rawBuf, { level: 4 }, onCompressed);
                    }
                } catch {}
            });
        } catch {}
    }

    /**
     * @param {number} [limit]
     * @param {string | null} [userHandle]
     * @returns {Array<Record<string, any>>}
     */
    listVaultSnapshots(limit = 30, userHandle = null) {
        if (!this.available || !this.db) return [];
        try {
            const cap = Math.max(1, Math.min(100, Number(limit) || 30));
            const rows = (typeof userHandle === 'string' && userHandle.length > 0)
                ? this.stmts.listVaultByUser.all(userHandle, cap)
                : this.stmts.listVault.all(cap);
            return rows.map(r => ({
                id: Number(r.id),
                chat_key: r.chat_key,
                user_handle: r.user_handle || '',
                codec: r.codec,
                raw_bytes: Number(r.raw_bytes),
                comp_bytes: Number(r.comp_bytes),
                msg_count: Number(r.msg_count),
                reason: r.reason,
                created_at: Number(r.created_at),
            }));
        } catch (err) {
            this._handleRuntimeError(err);
            return [];
        }
    }

    /**
     * @param {number | string} id
     * @param {string} backupDir
     * @param {string | null} [userHandle]
     * @returns {Record<string, any>}
     */
    restoreVaultSnapshotToBackupDir(id, backupDir, userHandle = null) {
        if (!this.available || !this.db || !backupDir) return { ok: false, error: 'SQLite Vault không khả dụng.' };
        try {
            const row = this.stmts.getVaultBlob.get(Number(id));
            if (!row || !row.blob) return { ok: false, error: 'Không tìm thấy mốc backup này trong Vault.' };
            if (typeof userHandle === 'string' && userHandle.length > 0 && String(row.user_handle || '') !== userHandle) {
                return { ok: false, status: 403, error: 'Không có quyền khôi phục mốc backup của tài khoản khác.' };
            }
            const compBuf = Buffer.isBuffer(row.blob) ? row.blob : Buffer.from(row.blob);
            const rawBuf = row.codec === 'zstd'
                ? (HAS_ZSTD_SYNC ? zlib.zstdDecompressSync(compBuf) : null)
                : zlib.gunzipSync(compBuf);
            if (!rawBuf) return { ok: false, error: 'Runtime hiện tại chưa hỗ trợ giải nén zstd.' };
            if (row.raw_bytes > 0 && rawBuf.length !== Number(row.raw_bytes)) {
                return { ok: false, error: 'Dữ liệu giải nén không khớp kích thước gốc.' };
            }
            fs.mkdirSync(backupDir, { recursive: true });
            const safeKey = String(row.chat_key || 'chat').replace(/[^a-z0-9_-]/gi, '_').slice(0, 64);
            const ts = new Date(Number(row.created_at) || Date.now()).toISOString().replace(/[:.]/g, '-').slice(0, 19);
            const fileName = `chat_vault_${safeKey}_${ts}.jsonl`;
            const outPath = path.join(backupDir, fileName);
            fs.writeFileSync(outPath, rawBuf);
            return { ok: true, fileName, outPath, rawBytes: rawBuf.length, msgCount: Number(row.msg_count) };
        } catch (err) {
            this._handleRuntimeError(err);
            return { ok: false, error: err?.message || 'Khôi phục thất bại.' };
        }
    }

    // --- 6. Phase 3: Contentless FTS5 (Chat Search + Cross-Worldbook Search) ---
    setFts5Mode(mode) {
        const norm = (mode === 'on' || mode === 'off') ? mode : 'auto';
        this.fts5Mode = norm;
        if (this.available && this.stmts.setKv) {
            try { this.stmts.setKv.run('fts5_mode', norm); } catch {}
        }
        const wasEnabled = this.fts5Enabled;
        this._recomputeFts5Enabled();
        if (wasEnabled && !this.fts5Enabled) {
            this.clearFts5Only();
        }
        return this.getStats();
    }

    clearFts5Only() {
        if (!this.available || !this.db || !this.fts5Available) return false;
        try {
            this.db.exec(`
                INSERT INTO chat_fts(chat_fts) VALUES('delete-all');
                DELETE FROM chat_fts_state;
                INSERT INTO worldinfo_fts(worldinfo_fts) VALUES('delete-all');
                DELETE FROM worldinfo_fts_entries;
                DELETE FROM worldinfo_fts_books;
            `);
            if (this.ftsTrigramAvailable) {
                try {
                    this.db.exec(`
                        INSERT INTO chat_fts_trigram(chat_fts_trigram) VALUES('delete-all');
                        INSERT INTO worldinfo_fts_trigram(worldinfo_fts_trigram) VALUES('delete-all');
                    `);
                } catch {}
            }
            try { this.db.exec('VACUUM;'); } catch {}
            if (this.journalMode === 'wal') {
                try { this.db.exec('PRAGMA wal_checkpoint(TRUNCATE);'); } catch {}
            }
            return true;
        } catch (err) {
            this._handleRuntimeError(err);
            return false;
        }
    }

    invalidateChatFts(filePath) {
        // O(1) stale-mark (<0.05ms): never block /api/chats/save with synchronous FTS5 deletion
        if (!this.available || !this.fts5Available || !filePath || !this.stmts.staleChatFts) return;
        try {
            this.stmts.staleChatFts.run(filePath);
        } catch (err) {
            this._handleRuntimeError(err);
        }
    }

    _scheduleBgChatFtsIndex(items) {
        if (!Array.isArray(items) || items.length === 0 || !this.available || !this.fts5Enabled) return;
        if (!Array.isArray(this._bgChatFtsQueue)) this._bgChatFtsQueue = [];
        const queuedPaths = new Set(this._bgChatFtsQueue.map((x) => x.fp));
        for (const it of items) {
            if (it?.fp && !queuedPaths.has(it.fp)) {
                this._bgChatFtsQueue.push(it);
                queuedPaths.add(it.fp);
            }
        }
        if (this._bgChatFtsTimer) return;
        const tick = () => {
            this._bgChatFtsTimer = null;
            if (!this.available || !this.fts5Enabled || !this.db || !this._bgChatFtsQueue?.length) return;
            const batch = this._bgChatFtsQueue.splice(0, 15);
            const prepared = [];
            for (const item of batch) {
                try {
                    const text = extractChatTextForFts(item.fp);
                    prepared.push({ item, text, missing: false });
                } catch (readErr) {
                    if (readErr?.code === 'ENOENT') {
                        if (item.oldId !== null) {
                            prepared.push({ item, text: '', missing: true });
                        }
                    }
                }
            }
            const now = Date.now();
            try {
                if (prepared.length > 0) {
                    this.db.exec('BEGIN IMMEDIATE');
                    try {
                        for (const entry of prepared) {
                            const { item, text, missing } = entry;
                            if (missing) {
                                this.stmts.delChatFts.run(item.oldId);
                                if (this.ftsTrigramEnabled) this.stmts.delChatFtsTrigram?.run(item.oldId);
                                this.stmts.delChatFtsState?.run?.(item.oldId);
                                continue;
                            }
                            if (item.oldId !== null) {
                                this.stmts.delChatFts.run(item.oldId);
                                if (this.ftsTrigramEnabled) this.stmts.delChatFtsTrigram?.run(item.oldId);
                                this.stmts.updChatFtsState.run(item.mtimeMs, item.size, now, item.oldId);
                                if (text) {
                                    this.stmts.insChatFts.run(item.oldId, text);
                                    if (this.ftsTrigramEnabled) this.stmts.insChatFtsTrigram?.run(item.oldId, text);
                                }
                            } else {
                                const res = this.stmts.insChatFtsState.run(item.fp, item.mtimeMs, item.size, now);
                                const newId = Number(res.lastInsertRowid);
                                if (text && newId > 0) {
                                    this.stmts.insChatFts.run(newId, text);
                                    if (this.ftsTrigramEnabled) this.stmts.insChatFtsTrigram?.run(newId, text);
                                }
                            }
                        }
                        this.db.exec('COMMIT');
                    } catch (e) {
                        try { this.db.exec('ROLLBACK'); } catch {}
                        throw e;
                    }
                }
                if (this._bgChatFtsQueue.length === 0) {
                    try { this.db.exec("INSERT INTO chat_fts(chat_fts) VALUES('optimize');"); } catch {}
                    if (this.journalMode === 'wal') {
                        try { this.db.exec('PRAGMA wal_checkpoint(TRUNCATE);'); } catch {}
                    }
                }
            } catch (err) {
                this._handleRuntimeError(err);
                return;
            }
            if (this._bgChatFtsQueue.length > 0 && this.available && this.fts5Enabled) {
                this._bgChatFtsTimer = setTimeout(tick, 25);
                /** @type {any} */ (this._bgChatFtsTimer).unref?.();
            }
        };
        this._bgChatFtsTimer = setTimeout(tick, 25);
        /** @type {any} */ (this._bgChatFtsTimer).unref?.();
    }

    /**
     * Lazily indexes any unindexed/modified chat files in `chatFiles` (bounded per call) and executes an FTS5 MATCH query.
     * Returns a Set<string> of matching filePaths, or `null` if FTS5 is off, cold budget was exceeded, or query requires fallback.
     * @param {string[]} chatFiles
     * @param {string[]} fragments
     * @param {{ maxIndexFiles?: number, maxIndexMs?: number }} [options]
     * @returns {Set<string> | null}
     */
    syncAndSearchChats(chatFiles, fragments, { maxIndexFiles = 40, maxIndexMs = 250 } = {}) {
        if (!this.available || !this.fts5Enabled || !Array.isArray(chatFiles) || chatFiles.length === 0) {
            return null;
        }
        const matchExpr = buildFts5MatchExpr(fragments);
        const trigramExpr = this.ftsTrigramEnabled ? buildTrigramMatchExpr(fragments) : null;
        if (!matchExpr && !trigramExpr) return null;

        try {
            const toIndex = [];
            for (const fp of chatFiles) {
                let st;
                try { st = fs.statSync(fp); } catch { continue; }
                if (st.size === 0) continue;
                const row = this.stmts.getChatFtsState.get(fp);
                if (!row || row.mtime_ms !== st.mtimeMs || row.size !== st.size) {
                    toIndex.push({ fp, mtimeMs: st.mtimeMs, size: st.size, oldId: row ? row.id : null });
                }
            }

            if (toIndex.length > 0) {
                const fileCap = Math.max(1, Number(maxIndexFiles) || 40);
                const msCap = Math.max(10, Number(maxIndexMs) || 250);
                const tStart = performance.now();
                const now = Date.now();
                let processedCount = 0;
                const prepared = [];
                for (const item of toIndex) {
                    if (processedCount >= fileCap || (processedCount > 0 && (performance.now() - tStart) >= msCap)) {
                        break;
                    }
                    processedCount++;
                    try {
                        const text = extractChatTextForFts(item.fp);
                        prepared.push({ item, text, missing: false });
                    } catch (readErr) {
                        if (readErr?.code === 'ENOENT' && item.oldId !== null) {
                            prepared.push({ item, text: '', missing: true });
                        }
                    }
                }
                if (prepared.length > 0) {
                    this.db.exec('BEGIN IMMEDIATE');
                    try {
                        for (const entry of prepared) {
                            const { item, text, missing } = entry;
                            if (missing) {
                                this.stmts.delChatFts.run(item.oldId);
                                if (this.ftsTrigramEnabled) this.stmts.delChatFtsTrigram?.run(item.oldId);
                                this.stmts.delChatFtsState?.run?.(item.oldId);
                                continue;
                            }
                            if (item.oldId !== null) {
                                this.stmts.delChatFts.run(item.oldId);
                                if (this.ftsTrigramEnabled) this.stmts.delChatFtsTrigram?.run(item.oldId);
                                this.stmts.updChatFtsState.run(item.mtimeMs, item.size, now, item.oldId);
                                if (text) {
                                    this.stmts.insChatFts.run(item.oldId, text);
                                    if (this.ftsTrigramEnabled) this.stmts.insChatFtsTrigram?.run(item.oldId, text);
                                }
                            } else {
                                const res = this.stmts.insChatFtsState.run(item.fp, item.mtimeMs, item.size, now);
                                const newId = Number(res.lastInsertRowid);
                                if (text && newId > 0) {
                                    this.stmts.insChatFts.run(newId, text);
                                    if (this.ftsTrigramEnabled) this.stmts.insChatFtsTrigram?.run(newId, text);
                                }
                            }
                        }
                        this.db.exec('COMMIT');
                    } catch (e) {
                        try { this.db.exec('ROLLBACK'); } catch {}
                        throw e;
                    }
                }
                if (processedCount >= 10 && processedCount === toIndex.length) {
                    try { this.db.exec("INSERT INTO chat_fts(chat_fts) VALUES('optimize');"); } catch {}
                    if (this.journalMode === 'wal') {
                        try { this.db.exec('PRAGMA wal_checkpoint(TRUNCATE);'); } catch {}
                    }
                }
                if (processedCount < toIndex.length) {
                    this._scheduleBgChatFtsIndex(toIndex.slice(processedCount));
                    return null;
                }
            }

            const allowed = new Set(chatFiles);
            const matched = new Set();
            let rows = [];
            if (matchExpr) {
                rows = this.stmts.searchChatFts.all(matchExpr);
            }
            if ((!rows || rows.length === 0) && trigramExpr && this.stmts.searchChatFtsTrigram) {
                rows = this.stmts.searchChatFtsTrigram.all(trigramExpr);
            }
            for (const r of rows) {
                if (r?.file_path && allowed.has(r.file_path)) {
                    matched.add(r.file_path);
                }
            }
            this.hits.chatFts++;
            return matched;
        } catch (err) {
            this._handleRuntimeError(err);
            return null;
        }
    }

    invalidateWorldbookFts(filePath) {
        // O(1) stale-mark (<0.05ms): never block /api/worldinfo/edit on 16MB+ Worldbooks with synchronous multi-thousand-row FTS5 deletion!
        if (!this.available || !this.fts5Available || !filePath || !this.stmts.staleWiFtsBook) return;
        try {
            this.stmts.staleWiFtsBook.run(filePath);
        } catch (err) {
            this._handleRuntimeError(err);
        }
    }

    /**
     * Lazily indexes all Worldbook JSON files in `worldsDir` into Contentless FTS5
     * and searches across ALL books in < 5ms.
     * @param {string} worldsDir
     * @param {string} rawQuery
     * @param {number} [limit]
     * @returns {Record<string, any>}
     */
    syncAndSearchWorldbooks(worldsDir, rawQuery, limit = 50) {
        if (!this.available || !this.fts5Enabled || !worldsDir || !fs.existsSync(worldsDir)) {
            return { ok: false, fts5Enabled: this.fts5Enabled, results: [] };
        }
        const q = String(rawQuery || '').trim();
        if (!q) return { ok: true, fts5Enabled: true, indexedNow: 0, totalBooks: 0, results: [] };

        const cap = Math.max(1, Math.min(200, Number(limit) || 50));
        try {
            const files = fs.readdirSync(worldsDir, { withFileTypes: true })
                .filter(e => e.isFile() && path.extname(e.name).toLowerCase() === '.json')
                .map(e => ({ name: e.name, bookName: path.parse(e.name).name, fp: path.join(worldsDir, e.name) }));

            const existingSet = new Set(files.map(f => f.fp));
            const staleDeleted = [];
            try {
                const resolvedWorlds = path.resolve(worldsDir);
                const prefixSep = resolvedWorlds.endsWith(path.sep) ? resolvedWorlds : resolvedWorlds + path.sep;
                for (const row of this.stmts.listWiFtsBooks.all()) {
                    const fp = String(row?.file_path || '');
                    if (fp && fp.startsWith(prefixSep) && !existingSet.has(fp)) {
                        staleDeleted.push(fp);
                    }
                }
            } catch {}

            if (staleDeleted.length > 0) {
                this.db.exec('BEGIN IMMEDIATE');
                try {
                    for (const fp of staleDeleted) {
                        const oldIds = this.stmts.getWiFtsEntryIds.all(fp);
                        for (const r of oldIds) {
                            this.stmts.delWiFts.run(r.id);
                            if (this.ftsTrigramEnabled) this.stmts.delWiFtsTrigram?.run(r.id);
                        }
                        this.stmts.delWiFtsEntriesByFp.run(fp);
                        this.stmts.delWiFtsBook.run(fp);
                    }
                    this.db.exec('COMMIT');
                } catch (e) {
                    try { this.db.exec('ROLLBACK'); } catch {}
                    throw e;
                }
            }

            const toIndex = [];
            for (const f of files) {
                let st;
                try { st = fs.statSync(f.fp); } catch { continue; }
                const row = this.stmts.getWiFtsBook.get(f.fp);
                if (!row || row.mtime_ms !== st.mtimeMs || row.size !== st.size) {
                    toIndex.push({ ...f, mtimeMs: st.mtimeMs, size: st.size, hadOld: Boolean(row) });
                }
            }

            if (toIndex.length > 0) {
                const now = Date.now();
                this.db.exec('BEGIN IMMEDIATE');
                try {
                    for (const item of toIndex) {
                        if (item.hadOld) {
                            const oldIds = this.stmts.getWiFtsEntryIds.all(item.fp);
                            for (const r of oldIds) {
                                this.stmts.delWiFts.run(r.id);
                                if (this.ftsTrigramEnabled) this.stmts.delWiFtsTrigram?.run(r.id);
                            }
                            this.stmts.delWiFtsEntriesByFp.run(item.fp);
                        }
                        let parsed = null;
                        try { parsed = JSON.parse(fs.readFileSync(item.fp, 'utf8')); } catch {}
                        const entriesObj = parsed?.entries;
                        const entryList = entriesObj && typeof entriesObj === 'object'
                            ? (Array.isArray(entriesObj) ? entriesObj : Object.values(entriesObj))
                            : [];
                        let count = 0;
                        for (const entry of entryList) {
                            if (!entry || typeof entry !== 'object') continue;
                            // Skip purely internal hidden script storage entries with no keys & no real lore
                            if (entry.extra?.tavern_helper && (!Array.isArray(entry.key) || entry.key.length === 0) && entry.disable) continue;
                            const uid = String(entry.uid ?? count);
                            const comment = String(entry.comment || '').slice(0, 240);
                            const keysArr = [
                                ...(Array.isArray(entry.key) ? entry.key : []),
                                ...(Array.isArray(entry.keysecondary) ? entry.keysecondary : []),
                            ].map(k => String(k || '').trim()).filter(Boolean);
                            const keys = keysArr.join(', ').slice(0, 500);
                            const body = stripNoisyMarkup(String(entry.content || '')).slice(0, MAX_WI_ENTRY_BODY_CHARS);
                            const preview = body.slice(0, 160);
                            const res = this.stmts.insWiFtsEntry.run(item.fp, item.bookName, uid, comment, keys, preview);
                            const rowId = Number(res.lastInsertRowid);
                            if (rowId > 0) {
                                this.stmts.insWiFts.run(rowId, comment, keys, body);
                                if (this.ftsTrigramEnabled) this.stmts.insWiFtsTrigram?.run(rowId, comment, keys, body);
                            }
                            count++;
                        }
                        this.stmts.putWiFtsBook.run(item.fp, item.bookName, item.mtimeMs, item.size, count, now);
                    }
                    this.db.exec('COMMIT');
                    if (toIndex.length >= 10) {
                        try { this.db.exec("INSERT INTO worldinfo_fts(worldinfo_fts) VALUES('optimize');"); } catch {}
                        if (this.journalMode === 'wal') {
                            try { this.db.exec('PRAGMA wal_checkpoint(TRUNCATE);'); } catch {}
                        }
                    }
                } catch (e) {
                    try { this.db.exec('ROLLBACK'); } catch {}
                    throw e;
                }
            }

            const fragments = q.toLowerCase().split(/\s+/).filter(Boolean);
            const matchExpr = buildFts5MatchExpr(fragments);
            const trigramExpr = this.ftsTrigramEnabled ? buildTrigramMatchExpr(fragments) : null;
            const escLike = (s) => s.replace(/[\\%_]/g, '\\$&');
            const pat = `%${escLike(q.toLowerCase())}%`;
            let rows;
            let usedFts5 = false;
            let usedTrigram = false;
            let usedFallbackLike = false;
            if (matchExpr) {
                rows = this.stmts.searchWiFts.all(pat, pat, pat, pat, matchExpr, cap);
                usedFts5 = true;
                if ((!rows || rows.length === 0) && trigramExpr && this.stmts.searchWiFtsTrigram) {
                    rows = this.stmts.searchWiFtsTrigram.all(pat, pat, pat, pat, trigramExpr, cap);
                    if (rows && rows.length > 0) {
                        usedTrigram = true;
                    }
                }
                // If prefix FTS5 (and trigram if enabled) returned 0 hits, fall back to LIKE substring scan
                if (!rows || rows.length === 0) {
                    rows = this.stmts.searchWiLike.all(pat, pat, pat, pat, pat, pat, cap);
                    usedFts5 = false;
                    usedTrigram = false;
                    usedFallbackLike = true;
                }
            } else if (trigramExpr && this.stmts.searchWiFtsTrigram) {
                rows = this.stmts.searchWiFtsTrigram.all(pat, pat, pat, pat, trigramExpr, cap);
                if (rows && rows.length > 0) {
                    usedFts5 = true;
                    usedTrigram = true;
                } else {
                    rows = this.stmts.searchWiLike.all(pat, pat, pat, pat, pat, pat, cap);
                    usedFallbackLike = true;
                }
            } else {
                rows = this.stmts.searchWiLike.all(pat, pat, pat, pat, pat, pat, cap);
            }
            this.hits.wiFts++;
            return {
                ok: true,
                fts5Enabled: true,
                usedFts5,
                usedTrigram,
                usedFallbackLike,
                indexedNow: toIndex.length,
                totalBooks: files.length,
                results: rows.map(r => ({
                    book_name: r.book_name,
                    uid: r.uid,
                    comment: r.comment || '',
                    keys: r.keys || '',
                    preview: r.preview || '',
                })),
            };
        } catch (err) {
            this._handleRuntimeError(err);
            return { ok: false, fts5Enabled: this.fts5Enabled, error: err?.message || 'Search failed', results: [] };
        }
    }

    // --- 7. Stats & Clear ---
    /**
     * @returns {Record<string, any>}
     */
    getStats() {
        let dbSizeBytes = 0;
        let tables = {
            chat_meta: 0,
            worldinfo_meta: 0,
            worldinfo_th_scripts: 0,
            token_cache: 0,
            char_shallow: 0,
            chat_dir_stats: 0,
            preset_meta: 0,
            backup_vault: 0,
            chat_fts: 0,
            worldinfo_fts_books: 0,
            worldinfo_fts_entries: 0,
        };
        let vault = {
            count: 0,
            rawBytes: 0,
            compBytes: 0,
            savedPct: 0,
            codec: HAS_ZSTD_SYNC ? 'zstd' : 'gzip',
        };
        if (this.available && this.db) {
            try {
                this.flush();
                for (const s of ['', '-wal', '-shm']) {
                    const fp = this.dbPath + s;
                    if (fs.existsSync(fp)) dbSizeBytes += fs.statSync(fp).size;
                }
                const vs = this.stmts.vaultSummary.get();
                const vCount = Number(vs?.c ?? 0);
                const vRaw = Number(vs?.raw_b ?? 0);
                const vComp = Number(vs?.comp_b ?? 0);
                vault = {
                    count: vCount,
                    rawBytes: vRaw,
                    compBytes: vComp,
                    savedPct: vRaw > 0 ? +((1 - vComp / vRaw) * 100).toFixed(1) : 0,
                    codec: HAS_ZSTD_SYNC ? 'zstd' : 'gzip',
                };
                tables = {
                    chat_meta: Number(this.stmts.countChat.get()?.c ?? 0),
                    worldinfo_meta: Number(this.stmts.countWi.get()?.c ?? 0),
                    worldinfo_th_scripts: Number(this.stmts.countWiScripts.get()?.c ?? 0),
                    token_cache: Number(this.stmts.countTok.get()?.c ?? 0),
                    char_shallow: Number(this.stmts.countChar.get()?.c ?? 0),
                    chat_dir_stats: Number(this.stmts.countChatDirStats.get()?.c ?? 0),
                    preset_meta: Number(this.stmts.countPreset.get()?.c ?? 0),
                    backup_vault: vCount,
                    chat_fts: this.fts5Available ? Number(this.stmts.countChatFts.get()?.c ?? 0) : 0,
                    worldinfo_fts_books: this.fts5Available ? Number(this.stmts.countWiFtsBooks.get()?.c ?? 0) : 0,
                    worldinfo_fts_entries: this.fts5Available ? Number(this.stmts.countWiFtsEntries.get()?.c ?? 0) : 0,
                };
            } catch (err) {
                this._handleRuntimeError(err);
            }
        }
        return {
            available: this.available,
            engine: this.engine,
            sqliteVersion: this.sqliteVersion,
            schemaVersion: SCHEMA_VERSION,
            journalMode: this.journalMode,
            fts5Available: this.fts5Available,
            fts5Mode: this.fts5Mode,
            fts5Enabled: this.fts5Enabled,
            ftsTrigramAvailable: this.ftsTrigramAvailable,
            ftsTrigramEnabled: this.ftsTrigramEnabled,
            fts5HwInfo: this.fts5HwInfo,
            dbPath: this.dbPath,
            dbSizeBytes,
            walBytes: this.getWalBytes(),
            tables,
            vault,
            hits: { ...this.hits },
            misses: { ...this.misses },
            safetyGuardActive: true,
            safetyBackups: this.safetyBackups,
            healedCount: this.healedCount,
            tokenCap: this.tokenCacheCap,
        };
    }

    clear() {
        this._clearPending();
        if (!this.available || !this.db) return false;
        try {
            // Note: backup_vault is intentionally preserved across cache clears!
            this.db.exec(`
                DELETE FROM chat_meta;
                DELETE FROM worldinfo_meta;
                DELETE FROM token_cache;
                DELETE FROM char_shallow;
                DELETE FROM chat_dir_stats;
                DELETE FROM preset_meta;
            `);
            if (this.fts5Available) {
                this.db.exec(`
                    INSERT INTO chat_fts(chat_fts) VALUES('delete-all');
                    DELETE FROM chat_fts_state;
                    INSERT INTO worldinfo_fts(worldinfo_fts) VALUES('delete-all');
                    DELETE FROM worldinfo_fts_entries;
                    DELETE FROM worldinfo_fts_books;
                `);
                if (this.ftsTrigramAvailable) {
                    try {
                        this.db.exec(`
                            INSERT INTO chat_fts_trigram(chat_fts_trigram) VALUES('delete-all');
                            INSERT INTO worldinfo_fts_trigram(worldinfo_fts_trigram) VALUES('delete-all');
                        `);
                    } catch {}
                }
            }
            try { this.db.exec('VACUUM;'); } catch {}
            if (this.journalMode === 'wal') {
                try { this.db.exec('PRAGMA wal_checkpoint(TRUNCATE);'); } catch {}
            }
            this.hits = { chat: 0, worldinfo: 0, token: 0, char: 0, preset: 0, chatFts: 0, wiFts: 0 };
            this.misses = { chat: 0, worldinfo: 0, token: 0, char: 0, preset: 0 };
            return true;
        } catch (err) {
            this._handleRuntimeError(err);
            return false;
        }
    }
}

/**
 * Creates an isolated SQLite L2 cache/vault instance with injectable paths and runtime options.
 * @param {Record<string, any>} [deps]
 * @returns {StSqliteStore}
 */
export function createSqliteStore(deps = {}) {
    return new StSqliteStore(deps);
}

let _defaultSqliteStore = null;
function getDefaultSqliteStore() {
    if (!_defaultSqliteStore) {
        _defaultSqliteStore = createSqliteStore({ registerBus: true, registerExitHooks: true });
    }
    return _defaultSqliteStore;
}

export const stSqliteStore = new Proxy({}, {
    get(_target, prop) {
        const inst = getDefaultSqliteStore();
        const val = inst[prop];
        return typeof val === 'function' ? val.bind(inst) : val;
    },
    set(_target, prop, value) {
        getDefaultSqliteStore()[prop] = value;
        return true;
    },
    has(_target, prop) {
        return prop in getDefaultSqliteStore();
    },
    ownKeys() {
        return Reflect.ownKeys(getDefaultSqliteStore());
    },
    getOwnPropertyDescriptor(_target, prop) {
        return Object.getOwnPropertyDescriptor(getDefaultSqliteStore(), prop);
    },
});
export default stSqliteStore;

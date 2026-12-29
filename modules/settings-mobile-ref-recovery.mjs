// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
    MOBILE_REF_KEY,
    MOBILE_STR_REF_PREFIX,
    hasAnyMobileRefFast,
    isMobileRefObj,
    parseMobileStrRef,
    sha256JsonValue,
} from '../templates/st-v15-mobile-hydrate.js';
import { BACKUP_ROOT_NAME, assertInsideRoot } from './patch-primitives.mjs';
import { PERMANENT_BACKUP_DIR_NAME } from './permanent-backup.mjs';
import { resolveStWorkspace } from './st-workspace.mjs';

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const NATIVE_SETTINGS_BACKUP_RE = /^settings_.*\.json$/i;
const MAX_BACKUP_FILE_BYTES = 128 * 1024 * 1024;
const MAX_BACKUP_CANDIDATES = 200;

/**
 * @typedef {{
 *   kind: 'th_script',
 *   id: string,
 *   name: string,
 *   path: string,
 *   sha256: string,
 *   bytes: number,
 * } | {
 *   kind: 'set_ext',
 *   key: string,
 *   sha256: string,
 *   bytes: number,
 * }} LeakedSettingsMobileRef
 */

/**
 * @typedef {{
 *   totalFound: number,
 *   recovered: number,
 *   remaining: number,
 *   recoveredItems: Array<{ kind: 'th_script' | 'set_ext', key?: string, id?: string, name?: string, sha256: string, source: string }>,
 *   remainingItems: LeakedSettingsMobileRef[],
 *   scannedBackups: number,
 *   skippedDirtyBackups: number,
 * }} MobileRefRecoveryResult
 */

/**
 * @param {string} val
 * @returns {string}
 */
function sha256Utf8Strict(val) {
    return crypto.createHash('sha256').update(val, 'utf8').digest('hex');
}

/**
 * @param {string} raw
 * @returns {string}
 */
function stripBom(raw) {
    return raw.charCodeAt(0) === 0xFEFF ? raw.slice(1) : raw;
}

/**
 * @param {any} scripts
 * @param {(item: Record<string, any>, trail: string) => void} visitor
 * @param {string} [trail]
 */
function walkThScriptsRecursive(scripts, visitor, trail = 'scripts') {
    if (!Array.isArray(scripts)) return;
    for (let i = 0; i < scripts.length; i++) {
        const item = scripts[i];
        if (!item || typeof item !== 'object') continue;
        const curTrail = `${trail}[${i}]`;
        visitor(item, curTrail);
        if (Array.isArray(item.scripts)) {
            walkThScriptsRecursive(item.scripts, visitor, `${curTrail}.scripts`);
        }
    }
}

/**
 * @param {any} settingsObj
 * @returns {Array<{ ref: LeakedSettingsMobileRef, node?: Record<string, any>, resolved: boolean }>}
 */
function collectLeakedRefTargets(settingsObj) {
    /** @type {Array<{ ref: LeakedSettingsMobileRef, node?: Record<string, any>, resolved: boolean }>} */
    const out = [];
    const ext = settingsObj?.extension_settings;
    if (!ext || typeof ext !== 'object' || Array.isArray(ext)) return out;

    const scripts = ext.tavern_helper?.script?.scripts;
    walkThScriptsRecursive(scripts, (item, trail) => {
        if (typeof item.content !== 'string') return;
        const parsed = parseMobileStrRef(item.content);
        if (!parsed) return;
        out.push({
            ref: {
                kind: 'th_script',
                id: typeof item.id === 'string' ? item.id : '',
                name: typeof item.name === 'string' ? item.name : '',
                path: trail,
                sha256: parsed.sha256,
                bytes: parsed.bytes,
            },
            node: item,
            resolved: false,
        });
    });

    for (const [key, val] of Object.entries(ext)) {
        if (FORBIDDEN_KEYS.has(key)) continue;
        if (isMobileRefObj(val) && val.kind === 'set_ext') {
            out.push({
                ref: {
                    kind: 'set_ext',
                    key,
                    sha256: val.sha256,
                    bytes: Number(val.bytes) || 0,
                },
                resolved: false,
            });
        }
    }
    return out;
}

/**
 * @param {any} settingsObj
 * @returns {LeakedSettingsMobileRef[]}
 */
export function findLeakedSettingsMobileRefs(settingsObj) {
    return collectLeakedRefTargets(settingsObj).map((entry) => entry.ref);
}

/**
 * @param {string} raw
 * @returns {boolean}
 */
export function rawSettingsMayContainMobileRef(raw) {
    return typeof raw === 'string'
        && (raw.includes(MOBILE_STR_REF_PREFIX) || raw.includes(`"${MOBILE_REF_KEY}"`));
}

/**
 * @typedef {{ absPath: string, mtimeMs: number, priority: number, label: string }} BackupCandidate
 */

/**
 * @param {string} stPath
 * @param {string} safeUser
 * @param {string} userDir
 * @param {string} dataRootAbs
 * @param {{ maxBackupBytes?: number, maxBackupCandidates?: number }} [limits]
 * @returns {BackupCandidate[]}
 */
function collectSettingsBackupCandidates(stPath, safeUser, userDir, dataRootAbs, limits = {}) {
    const maxBackupBytes = Number.isFinite(Number(limits.maxBackupBytes)) && Number(limits.maxBackupBytes) > 0
        ? Math.min(MAX_BACKUP_FILE_BYTES, Math.floor(Number(limits.maxBackupBytes)))
        : MAX_BACKUP_FILE_BYTES;
    const maxBackupCandidates = Number.isFinite(Number(limits.maxBackupCandidates)) && Number(limits.maxBackupCandidates) > 0
        ? Math.min(MAX_BACKUP_CANDIDATES, Math.floor(Number(limits.maxBackupCandidates)))
        : MAX_BACKUP_CANDIDATES;

    /** @type {BackupCandidate[]} */
    const candidates = [];
    const seenAbs = new Set();
    /** @type {Map<string, string | null>} */
    const realRootCache = new Map();

    /**
     * @param {string} rootDir
     * @returns {string | null}
     */
    const getRealRoot = (rootDir) => {
        const key = path.resolve(rootDir);
        if (realRootCache.has(key)) return realRootCache.get(key) ?? null;
        try {
            const real = fs.realpathSync(key);
            realRootCache.set(key, real);
            return real;
        } catch {
            realRootCache.set(key, null);
            return null;
        }
    };

    /**
     * @param {string} absPath
     * @param {string} allowedRoot
     * @param {number} priority
     * @param {string} label
     */
    const addCandidate = (absPath, allowedRoot, priority, label) => {
        const resolved = path.resolve(absPath);
        if (seenAbs.has(resolved)) return;
        try {
            const st = fs.lstatSync(resolved);
            if (st.isSymbolicLink() || !st.isFile() || st.size < 2 || st.size > maxBackupBytes) return;
            const realRoot = getRealRoot(allowedRoot);
            if (!realRoot) return;
            const realTarget = fs.realpathSync(resolved);
            assertInsideRoot(realRoot, realTarget);
            if (seenAbs.has(realTarget)) return;
            seenAbs.add(resolved);
            seenAbs.add(realTarget);
            candidates.push({
                absPath: realTarget,
                mtimeMs: st.mtimeMs,
                priority,
                label,
            });
        } catch {}
    };

    const relSettingsPaths = new Set([`data/${safeUser}/settings.json`]);
    for (const candidateSettingsAbs of [
        dataRootAbs ? path.join(path.resolve(dataRootAbs), safeUser, 'settings.json') : '',
        userDir ? path.join(path.resolve(userDir), 'settings.json') : '',
    ]) {
        if (!candidateSettingsAbs) continue;
        const rel = path.relative(stPath, candidateSettingsAbs);
        if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
            relSettingsPaths.add(rel.replace(/\\/g, '/'));
        }
    }

    const scanSnapshotVault = (vaultName, priority) => {
        const vaultRoot = path.join(stPath, vaultName);
        if (!fs.existsSync(vaultRoot)) return;
        const realVaultRoot = getRealRoot(vaultRoot);
        if (!realVaultRoot) return;
        let entries = [];
        try {
            entries = fs.readdirSync(vaultRoot, { withFileTypes: true });
        } catch {
            return;
        }
        for (const ent of entries) {
            if (!ent.isDirectory() || ent.isSymbolicLink() || ent.name.startsWith('.')) continue;
            const snapDir = path.join(vaultRoot, ent.name);
            try {
                assertInsideRoot(realVaultRoot, fs.realpathSync(snapDir));
            } catch {
                continue;
            }
            const filesDir = path.join(snapDir, 'files');
            const label = `${vaultName}/${ent.name}`;
            if (fs.existsSync(filesDir)) {
                try {
                    const filesLst = fs.lstatSync(filesDir);
                    if (!filesLst.isSymbolicLink() && filesLst.isDirectory()) {
                        for (const rel of relSettingsPaths) {
                            const target = path.resolve(filesDir, rel);
                            try {
                                assertInsideRoot(filesDir, target);
                                addCandidate(target, filesDir, priority, label);
                            } catch {}
                        }
                    }
                } catch {}
            }
            const manifestPath = path.join(snapDir, 'manifest.json');
            if (!fs.existsSync(manifestPath)) continue;
            try {
                const mStat = fs.lstatSync(manifestPath);
                if (mStat.isSymbolicLink() || !mStat.isFile() || mStat.size > maxBackupBytes) continue;
                const realSnapDir = getRealRoot(snapDir);
                if (!realSnapDir) continue;
                const realManifest = fs.realpathSync(manifestPath);
                assertInsideRoot(realSnapDir, realManifest);
                const manifest = JSON.parse(stripBom(fs.readFileSync(realManifest, 'utf8')));
                const manifestUser = typeof manifest?.userHandle === 'string' ? manifest.userHandle : '';
                const manifestEntries = Array.isArray(manifest?.entries) ? manifest.entries : [];
                for (const mEnt of manifestEntries) {
                    const relNorm = String(mEnt?.relPath || '').replace(/\\/g, '/');
                    if (!relNorm.endsWith('/settings.json') && relNorm !== 'settings.json') continue;
                    const userMatches = relNorm === 'settings.json'
                        ? manifestUser === safeUser
                        : (relNorm === `${safeUser}/settings.json` || relNorm.endsWith(`/${safeUser}/settings.json`));
                    if (!userMatches) continue;
                    if (typeof mEnt?.backupRelPath === 'string' && mEnt.backupRelPath) {
                        const target = path.resolve(snapDir, mEnt.backupRelPath);
                        try {
                            assertInsideRoot(snapDir, target);
                            addCandidate(target, snapDir, priority, label);
                        } catch {}
                    } else if (fs.existsSync(filesDir)) {
                        const target = path.resolve(filesDir, relNorm);
                        try {
                            assertInsideRoot(filesDir, target);
                            addCandidate(target, filesDir, priority, label);
                        } catch {}
                    }
                }
            } catch {}
        }
    };

    scanSnapshotVault(PERMANENT_BACKUP_DIR_NAME, 0);

    const nativeBackupsDir = userDir ? path.join(path.resolve(userDir), 'backups') : '';
    if (nativeBackupsDir && fs.existsSync(nativeBackupsDir)) {
        try {
            const bStat = fs.lstatSync(nativeBackupsDir);
            if (!bStat.isSymbolicLink() && bStat.isDirectory()) {
                const entries = fs.readdirSync(nativeBackupsDir, { withFileTypes: true });
                for (const ent of entries) {
                    if (!ent.isFile() || ent.isSymbolicLink() || !NATIVE_SETTINGS_BACKUP_RE.test(ent.name)) continue;
                    addCandidate(path.join(nativeBackupsDir, ent.name), nativeBackupsDir, 1, `backups/${ent.name}`);
                }
            }
        } catch {}
    }

    scanSnapshotVault(BACKUP_ROOT_NAME, 2);

    candidates.sort((a, b) => (b.mtimeMs - a.mtimeMs) || (a.priority - b.priority) || a.label.localeCompare(b.label));
    return candidates.length > maxBackupCandidates ? candidates.slice(0, maxBackupCandidates) : candidates;
}

/**
 * @param {Record<string, any>} settingsObj
 * @param {Array<{ ref: LeakedSettingsMobileRef, node?: Record<string, any>, resolved: boolean }>} targets
 * @param {Record<string, any>} candObj
 * @param {string} sourceLabel
 * @param {MobileRefRecoveryResult['recoveredItems']} recoveredItems
 * @returns {number}
 */
function applyRecoveryFromCandidate(settingsObj, targets, candObj, sourceLabel, recoveredItems) {
    const candExt = candObj?.extension_settings;
    if (!candExt || typeof candExt !== 'object' || Array.isArray(candExt)) return 0;

    let restoredNow = 0;

    const neededScriptHashes = new Set();
    for (let i = 0; i < targets.length; i++) {
        const t = targets[i];
        if (!t.resolved && t.ref.kind === 'th_script') {
            neededScriptHashes.add(t.ref.sha256);
        }
    }

    if (neededScriptHashes.size > 0) {
        /** @type {Map<string, string>} */
        const matchedScripts = new Map();
        const candScripts = candExt.tavern_helper?.script?.scripts;
        walkThScriptsRecursive(candScripts, (item) => {
            if (neededScriptHashes.size === 0) return;
            if (typeof item.content !== 'string' || parseMobileStrRef(item.content)) return;
            const digest = sha256Utf8Strict(item.content);
            if (neededScriptHashes.has(digest)) {
                matchedScripts.set(digest, item.content);
                neededScriptHashes.delete(digest);
            }
        });
        if (matchedScripts.size > 0) {
            for (let i = 0; i < targets.length; i++) {
                const t = targets[i];
                if (t.resolved || t.ref.kind !== 'th_script' || !t.node) continue;
                const cleanContent = matchedScripts.get(t.ref.sha256);
                if (typeof cleanContent === 'string') {
                    t.node.content = cleanContent;
                    t.resolved = true;
                    restoredNow++;
                    recoveredItems.push({
                        kind: 'th_script',
                        id: t.ref.id,
                        name: t.ref.name,
                        sha256: t.ref.sha256,
                        source: sourceLabel,
                    });
                }
            }
        }
    }

    const ext = settingsObj.extension_settings;
    for (let i = 0; i < targets.length; i++) {
        const t = targets[i];
        if (t.resolved || t.ref.kind !== 'set_ext') continue;
        const key = t.ref.key;
        if (FORBIDDEN_KEYS.has(key) || !Object.prototype.hasOwnProperty.call(candExt, key)) continue;
        const candVal = candExt[key];
        if (candVal === undefined || hasAnyMobileRefFast(candVal)) continue;
        if (sha256JsonValue(candVal) !== t.ref.sha256) continue;
        ext[key] = structuredClone(candVal);
        t.resolved = true;
        restoredNow++;
        recoveredItems.push({
            kind: 'set_ext',
            key,
            sha256: t.ref.sha256,
            source: sourceLabel,
        });
    }

    return restoredNow;
}

/**
 * Losslessly recovers leaked mobile placeholders in `settingsObj` from clean local backups
 * strictly when the backup content matches the placeholder's exact SHA-256 digest.
 * @param {string} rawStPath
 * @param {string} userHandle
 * @param {Record<string, any> | null | undefined} settingsObj
 * @param {{ dataRootAbs?: string, userDir?: string, maxBackupBytes?: number, maxBackupCandidates?: number }} [opts]
 * @returns {MobileRefRecoveryResult}
 */
export function recoverSettingsMobileRefsFromBackups(rawStPath, userHandle, settingsObj, opts = {}) {
    const targets = collectLeakedRefTargets(settingsObj);
    if (targets.length === 0 || !settingsObj || typeof settingsObj !== 'object') {
        return {
            totalFound: 0,
            recovered: 0,
            remaining: 0,
            recoveredItems: [],
            remainingItems: [],
            scannedBackups: 0,
            skippedDirtyBackups: 0,
        };
    }

    const resolvedStPath = path.resolve(String(rawStPath || '').trim());
    let safeUser = String(userHandle || 'default-user').trim();
    let dataRootAbs = opts.dataRootAbs ? path.resolve(String(opts.dataRootAbs)) : '';
    let userDir = opts.userDir ? path.resolve(String(opts.userDir)) : '';

    if (!userDir || !dataRootAbs) {
        try {
            const ws = resolveStWorkspace(resolvedStPath, safeUser, { requireServerJs: false, autoPickUser: true });
            if (!dataRootAbs && ws.dataRootAbs) dataRootAbs = ws.dataRootAbs;
            if (!userDir && ws.userDir) userDir = ws.userDir;
            if (ws.userHandle) safeUser = ws.userHandle;
        } catch {
            if (!dataRootAbs) dataRootAbs = path.join(resolvedStPath, 'data');
            if (!userDir) userDir = path.join(dataRootAbs, safeUser);
        }
    }

    if (!safeUser || safeUser === '.' || /[\\/]/.test(safeUser) || safeUser.includes('..')) {
        return {
            totalFound: targets.length,
            recovered: 0,
            remaining: targets.length,
            recoveredItems: [],
            remainingItems: targets.map((t) => t.ref),
            scannedBackups: 0,
            skippedDirtyBackups: 0,
        };
    }

    const maxBackupBytes = Number.isFinite(Number(opts.maxBackupBytes)) && Number(opts.maxBackupBytes) > 0
        ? Math.min(MAX_BACKUP_FILE_BYTES, Math.floor(Number(opts.maxBackupBytes)))
        : MAX_BACKUP_FILE_BYTES;
    const candidates = collectSettingsBackupCandidates(resolvedStPath, safeUser, userDir, dataRootAbs, {
        maxBackupBytes,
        maxBackupCandidates: opts.maxBackupCandidates,
    });
    /** @type {MobileRefRecoveryResult['recoveredItems']} */
    const recoveredItems = [];
    /** @type {BackupCandidate[]} */
    const deferredDirty = [];
    let scannedBackups = 0;
    let skippedDirtyBackups = 0;
    let remainingCount = targets.length;

    for (let i = 0; i < candidates.length && remainingCount > 0; i++) {
        const cand = candidates[i];
        let raw;
        try {
            const st = fs.lstatSync(cand.absPath);
            if (st.isSymbolicLink() || !st.isFile() || st.size > maxBackupBytes) continue;
            raw = fs.readFileSync(cand.absPath, 'utf8');
        } catch {
            continue;
        }
        scannedBackups++;
        if (rawSettingsMayContainMobileRef(raw)) {
            deferredDirty.push(cand);
            skippedDirtyBackups++;
            continue;
        }
        let parsed;
        try {
            parsed = JSON.parse(stripBom(raw));
        } catch {
            continue;
        }
        const restoredNow = applyRecoveryFromCandidate(settingsObj, targets, parsed, cand.label, recoveredItems);
        remainingCount -= restoredNow;
    }

    for (let i = 0; i < deferredDirty.length && remainingCount > 0; i++) {
        const cand = deferredDirty[i];
        let parsed;
        try {
            const st = fs.lstatSync(cand.absPath);
            if (st.isSymbolicLink() || !st.isFile() || st.size > maxBackupBytes) continue;
            const raw = fs.readFileSync(cand.absPath, 'utf8');
            parsed = JSON.parse(stripBom(raw));
        } catch {
            continue;
        }
        const restoredNow = applyRecoveryFromCandidate(settingsObj, targets, parsed, cand.label, recoveredItems);
        remainingCount -= restoredNow;
    }

    const remainingItems = targets.filter((t) => !t.resolved).map((t) => t.ref);
    return {
        totalFound: targets.length,
        recovered: targets.length - remainingItems.length,
        remaining: remainingItems.length,
        recoveredItems,
        remainingItems,
        scannedBackups,
        skippedDirtyBackups,
    };
}

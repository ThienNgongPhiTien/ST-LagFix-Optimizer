import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { scanCharacterCatalog } from './card-catalog.mjs';

export const WARN_FREE_GB = 3.0;
export const CRITICAL_FREE_GB = 1.5;
export const TRASH_DIR_NAME = '_st_bughunter_temp_trash';
export const TEMP_ENTRY_RE = /^(st-bughunter-(?:data|cdp|clone)-|st-bh-|bh-launch-\d+\.cmd$|bh-git-ext-|bh-clean-zero-ext-|BH_UI(?:Card|Lore|Preset|Regex)_|bh_ui_)/i;

function computePathBytes(targetPath) {
    let total = 0;
    let stack = [targetPath];
    while (stack.length > 0) {
        const cur = stack.pop();
        let st;
        try {
            st = fs.lstatSync(cur);
        } catch {
            continue;
        }
        if (st.isSymbolicLink()) continue;
        if (st.isFile()) {
            total += st.size;
        } else if (st.isDirectory()) {
            let entries;
            try {
                entries = fs.readdirSync(cur, { withFileTypes: true });
            } catch {
                continue;
            }
            for (const e of entries) {
                stack.push(path.join(cur, e.name));
            }
        }
    }
    return total;
}

function classifyTempEntry(name) {
    const n = String(name || '');
    if (n.startsWith('st-bughunter-data-')) return 'Hộp cát SillyTavern (--dataRoot)';
    if (n.startsWith('st-bughunter-cdp-')) return 'Hồ sơ trình duyệt Chrome/Edge';
    if (n.startsWith('st-bughunter-clone-')) return 'Bản sao code nâng cấp/hoàn tác';
    if (/^bh-launch-\d+\.cmd$/i.test(n)) return 'Script mở cửa sổ CMD';
    if (n.startsWith('bh-git-ext-') || n.startsWith('bh-clean-zero-ext-')) return 'Kho sandbox Extension / Zero-Ext';
    if (/^(?:BH_UI|bh_ui_|st-bh-)/i.test(n)) return 'Tệp/thư mục thử nghiệm UI';
    return 'Dữ liệu tạm Bug Hunter';
}

function isSameOrInside(candidateAbs, blockedAbs) {
    if (!candidateAbs || !blockedAbs) return false;
    const normCand = path.resolve(candidateAbs).toLowerCase();
    const normBlock = path.resolve(blockedAbs).toLowerCase();
    return normCand === normBlock || normCand.startsWith(normBlock + path.sep);
}

export function validateTempBaseDir(rawDir, realStPath = '', { ensureExists = false } = {}) {
    const raw = String(rawDir || '').trim();
    const resolved = raw ? path.resolve(raw) : path.resolve(os.tmpdir());

    if (resolved === path.parse(resolved).root) {
        return { ok: false, error: `SECURITY_BLOCK: Không chọn trực tiếp thư mục gốc ổ đĩa (${resolved}) — hãy dùng thư mục con như ${path.join(resolved, 'ST-BugHunter-Temp')}.` };
    }

    if (process.platform === 'win32') {
        const sysDirs = [
            process.env.SystemRoot || 'C:\\Windows',
            process.env.ProgramFiles || 'C:\\Program Files',
            process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)',
        ];
        for (const sDir of sysDirs) {
            if (isSameOrInside(resolved, sDir)) {
                return { ok: false, error: `SECURITY_BLOCK: Không thể dùng thư mục hệ thống Windows (${resolved}).` };
            }
        }
    }

    if (realStPath) {
        const stAbs = path.resolve(String(realStPath));
        for (const sub of ['data', '_st_permanent_backups', '_st_optimizer_backups']) {
            if (isSameOrInside(resolved, path.join(stAbs, sub))) {
                return { ok: false, error: `SECURITY_BLOCK: Không thể đặt thư mục tạm bên trong dữ liệu/backup SillyTavern (${path.join(stAbs, sub)}).` };
            }
        }
    }

    if (ensureExists) {
        fs.mkdirSync(resolved, { recursive: true });
    }
    return { ok: true, dir: resolved };
}

function findExistingProbePath(targetPath) {
    let cur = path.resolve(String(targetPath || os.tmpdir()));
    while (cur && !fs.existsSync(cur)) {
        const parent = path.dirname(cur);
        if (parent === cur) break;
        cur = parent;
    }
    return cur;
}

export function getDiskSpaceInfo(targetPath = os.tmpdir()) {
    try {
        const probe = findExistingProbePath(targetPath);
        if (!probe || !fs.existsSync(probe)) {
            return { ok: false, path: String(targetPath || ''), drive: '', freeBytes: 0, totalBytes: 0, freeMB: 0, freeGB: 0, totalGB: 0, usedPct: 0 };
        }
        const st = fs.statfsSync(probe);
        const bsize = Number(st.bsize) || 4096;
        const blocks = Number(st.blocks) || 0;
        const bavail = Number(st.bavail ?? st.bfree) || 0;
        const totalBytes = blocks * bsize;
        const freeBytes = bavail * bsize;
        const freeMB = Math.round(freeBytes / 1048576);
        const freeGB = +(freeBytes / 1073741824).toFixed(2);
        const totalGB = +(totalBytes / 1073741824).toFixed(2);
        const usedPct = totalBytes > 0 ? +(((totalBytes - freeBytes) / totalBytes) * 100).toFixed(1) : 0;
        const parsedRoot = path.parse(probe).root || probe;
        const drive = process.platform === 'win32'
            ? parsedRoot.replace(/\\+$/, '')
            : parsedRoot;
        return {
            ok: true,
            path: probe,
            drive,
            freeBytes,
            totalBytes,
            freeMB,
            freeGB,
            totalGB,
            usedPct,
        };
    } catch (err) {
        return { ok: false, error: err?.message || String(err), path: String(targetPath || ''), drive: '', freeBytes: 0, totalBytes: 0, freeMB: 0, freeGB: 0, totalGB: 0, usedPct: 0 };
    }
}

export function listAvailableDrives(currentTempDir = os.tmpdir(), _realStPath = '') {
    const tmpAbs = path.resolve(String(os.tmpdir()));
    const tmpRoot = path.parse(tmpAbs).root.toLowerCase();
    const out = [];

    if (process.platform === 'win32') {
        for (let code = 67; code <= 90; code++) {
            const letter = String.fromCharCode(code);
            const root = `${letter}:\\`;
            if (!fs.existsSync(root)) continue;
            const info = getDiskSpaceInfo(root);
            if (!info.ok || info.totalBytes <= 0) continue;
            const isOsTempDrive = root.toLowerCase() === tmpRoot;
            out.push({
                drive: `${letter}:`,
                label: isOsTempDrive ? `Ổ ${letter}: (Mặc định %TEMP%)` : `Ổ ${letter}:`,
                freeBytes: info.freeBytes,
                freeMB: info.freeMB,
                freeGB: info.freeGB,
                totalGB: info.totalGB,
                isDefaultTempDrive: isOsTempDrive,
                suggestedTempDir: isOsTempDrive ? tmpAbs : `${letter}:\\ST-BugHunter-Temp`,
            });
        }
    } else {
        const candidates = [tmpAbs, os.homedir()];
        for (const base of ['/Volumes', '/mnt']) {
            if (fs.existsSync(base)) {
                try {
                    for (const e of fs.readdirSync(base, { withFileTypes: true })) {
                        if (e.isDirectory()) candidates.push(path.join(base, e.name));
                    }
                } catch {}
            }
        }
        if (fs.existsSync('/storage/emulated/0')) candidates.push('/storage/emulated/0');

        const seen = new Set();
        for (const cand of candidates) {
            if (!cand || !fs.existsSync(cand)) continue;
            const info = getDiskSpaceInfo(cand);
            if (!info.ok || info.totalBytes <= 0) continue;
            const sig = `${info.drive}|${info.totalBytes}`;
            if (seen.has(sig)) continue;
            seen.add(sig);
            const isDefault = path.resolve(cand) === tmpAbs;
            out.push({
                drive: info.drive || cand,
                label: isDefault ? 'Thư mục tạm mặc định' : cand,
                freeBytes: info.freeBytes,
                freeMB: info.freeMB,
                freeGB: info.freeGB,
                totalGB: info.totalGB,
                isDefaultTempDrive: isDefault,
                suggestedTempDir: isDefault ? tmpAbs : path.join(cand, 'st-bughunter-temp'),
            });
        }
    }

    out.sort((a, b) => b.freeBytes - a.freeBytes);
    const currentDriveRoot = path.parse(path.resolve(String(currentTempDir || tmpAbs))).root.toLowerCase();
    return out.map((d) => ({
        ...d,
        isCurrent: path.parse(d.suggestedTempDir).root.toLowerCase() === currentDriveRoot,
    }));
}

export function estimateBugHunterTempNeedMB(stPath = '', selectedCard = 'auto6') {
    const BASE_CHROME_AND_CLONE_MB = 350;
    let cardsCopyMB = 250;

    try {
        if (stPath && fs.existsSync(path.join(String(stPath), 'server.js'))) {
            const cat = scanCharacterCatalog(String(stPath));
            if (cat && cat.ok && Array.isArray(cat.cards) && cat.cards.length > 0) {
                if (selectedCard === 'all') {
                    cardsCopyMB = Math.round(cat.cards.reduce((acc, c) => acc + (Number(c.totalMB) || 0), 0));
                } else if (selectedCard && selectedCard !== 'auto6') {
                    const hit = cat.cards.find((c) => c.fileName === selectedCard || c.name === selectedCard);
                    if (hit) cardsCopyMB = Math.round(Number(hit.totalMB) || 0) + 50;
                } else {
                    const seen = new Set();
                    let sum = 0;
                    for (const slot of cat.autoSix || []) {
                        if (!slot?.card || seen.has(slot.card.fileName)) continue;
                        seen.add(slot.card.fileName);
                        sum += Number(slot.card.totalMB) || 0;
                    }
                    if (sum > 0) cardsCopyMB = Math.round(sum);
                }
            }
        }
    } catch {}

    const estimatedMB = Math.max(400, BASE_CHROME_AND_CLONE_MB + cardsCopyMB);
    const recommendedMinFreeMB = Math.max(Math.round(CRITICAL_FREE_GB * 1024), Math.round(estimatedMB * 2));
    return {
        estimatedMB,
        recommendedMinFreeMB,
        recommendedMinFreeGB: +(recommendedMinFreeMB / 1024).toFixed(2),
    };
}

export function assessDiskHealth(targetTempDir = os.tmpdir(), {
    stPath = '',
    selectedCard = 'auto6',
    diskInfoOverride = null,
    estimatedMBOverride = null,
} = {}) {
    const resolvedDir = path.resolve(String(targetTempDir || os.tmpdir()));
    const disk = diskInfoOverride || getDiskSpaceInfo(resolvedDir);
    const need = (typeof estimatedMBOverride === 'number' && Number.isFinite(estimatedMBOverride) && estimatedMBOverride > 0)
        ? {
            estimatedMB: Math.round(estimatedMBOverride),
            recommendedMinFreeMB: Math.max(Math.round(CRITICAL_FREE_GB * 1024), Math.round(estimatedMBOverride * 2)),
            recommendedMinFreeGB: +(Math.max(Math.round(CRITICAL_FREE_GB * 1024), Math.round(estimatedMBOverride * 2)) / 1024).toFixed(2),
        }
        : estimateBugHunterTempNeedMB(stPath, selectedCard);

    const drives = diskInfoOverride ? [] : listAvailableDrives(resolvedDir, stPath);
    const recommendedDrive = drives.find((d) => !d.isCurrent && d.freeMB >= need.recommendedMinFreeMB)
        || drives.find((d) => !d.isCurrent && d.freeGB > disk.freeGB)
        || null;

    let status = 'ok';
    let message = `Ổ ${disk.drive || resolvedDir} còn trống ${disk.freeGB} GB (${disk.freeMB} MB) — đủ rộng cho Bug Hunter (dự kiến cần ~${need.estimatedMB} MB).`;

    if (!disk.ok) {
        status = 'warn';
        message = `Không đọc được dung lượng trống tại "${resolvedDir}" — hãy kiểm tra lại đường dẫn.`;
    } else if (disk.freeGB < CRITICAL_FREE_GB || disk.freeMB < (need.estimatedMB * 2)) {
        status = 'critical';
        const altHint = recommendedDrive
            ? ` Khuyên chuyển sang ${recommendedDrive.drive} (còn trống ${recommendedDrive.freeGB} GB).`
            : ' Hãy dọn file tạm bên dưới hoặc giải phóng bớt ổ đĩa trước khi chạy.';
        message = `CẢNH BÁO ĐỎ: Ổ ${disk.drive || resolvedDir} chỉ còn ${disk.freeGB} GB (${disk.freeMB} MB), gần đầy so với mức an toàn (${need.recommendedMinFreeGB} GB cho lượt test này).${altHint}`;
    } else if (disk.freeGB < WARN_FREE_GB) {
        status = 'warn';
        const altHint = recommendedDrive
            ? ` Bạn có thể chuyển sang ${recommendedDrive.drive} (${recommendedDrive.freeGB} GB trống) hoặc dọn file tạm cũ.`
            : ' Nên dọn bớt file tạm cũ nếu chạy nhiều lượt liên tiếp.';
        message = `CẢNH BÁO VÀNG: Ổ ${disk.drive || resolvedDir} sắp chật (còn ${disk.freeGB} GB < ${WARN_FREE_GB} GB).${altHint}`;
    }

    return {
        status,
        canProceedWithConfirm: true,
        targetDir: resolvedDir,
        disk,
        estimatedMB: need.estimatedMB,
        recommendedMinFreeMB: need.recommendedMinFreeMB,
        recommendedMinFreeGB: need.recommendedMinFreeGB,
        message,
        drives,
        recommendedDrive,
    };
}

function normalizeTempDirs(tempDirs = [os.tmpdir()]) {
    const seen = new Set();
    const out = [];
    for (const raw of Array.isArray(tempDirs) ? tempDirs : [tempDirs]) {
        const s = String(raw || '').trim();
        if (!s) continue;
        const abs = path.resolve(s);
        const key = process.platform === 'win32' ? abs.toLowerCase() : abs;
        if (seen.has(key)) continue;
        seen.add(key);
        if (fs.existsSync(abs)) out.push(abs);
    }
    return out;
}

export function scanBugHunterTempEntries(tempDirs = [os.tmpdir()]) {
    const dirs = normalizeTempDirs(tempDirs);
    const activeItems = [];
    const trashItems = [];
    let activeBytes = 0;
    let trashBytes = 0;

    for (const baseDir of dirs) {
        let entries;
        try {
            entries = fs.readdirSync(baseDir, { withFileTypes: true });
        } catch {
            continue;
        }
        for (const ent of entries) {
            if (ent.name === TRASH_DIR_NAME && ent.isDirectory()) {
                const trashRoot = path.join(baseDir, TRASH_DIR_NAME);
                let batches;
                try {
                    batches = fs.readdirSync(trashRoot, { withFileTypes: true });
                } catch {
                    batches = [];
                }
                for (const b of batches) {
                    if (!b.isDirectory()) continue;
                    const batchDir = path.join(trashRoot, b.name);
                    const manifestPath = path.join(batchDir, 'manifest.json');
                    let manifest = null;
                    try {
                        if (fs.existsSync(manifestPath)) {
                            manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
                        }
                    } catch {}
                    const sizeBytes = computePathBytes(batchDir);
                    trashBytes += sizeBytes;
                    trashItems.push({
                        trashId: b.name,
                        trashedAt: Number(manifest?.trashedAt) || 0,
                        baseDir,
                        batchDir,
                        itemCount: Array.isArray(manifest?.items) ? manifest.items.length : 0,
                        sizeBytes,
                        sizeMB: +(sizeBytes / 1048576).toFixed(2),
                        names: Array.isArray(manifest?.items) ? manifest.items.map((x) => x.name) : [],
                    });
                }
                continue;
            }
            if (!TEMP_ENTRY_RE.test(ent.name)) continue;
            const fullPath = path.join(baseDir, ent.name);
            let st;
            try {
                st = fs.lstatSync(fullPath);
            } catch {
                continue;
            }
            const sizeBytes = computePathBytes(fullPath);
            activeBytes += sizeBytes;
            activeItems.push({
                name: ent.name,
                fullPath,
                baseDir,
                kind: classifyTempEntry(ent.name),
                isDir: st.isDirectory(),
                sizeBytes,
                sizeMB: +(sizeBytes / 1048576).toFixed(2),
                mtimeMs: Math.round(st.mtimeMs || 0),
            });
        }
    }

    activeItems.sort((a, b) => b.sizeBytes - a.sizeBytes || b.mtimeMs - a.mtimeMs);
    trashItems.sort((a, b) => b.trashedAt - a.trashedAt);

    return {
        ok: true,
        scannedDirs: dirs,
        activeItems,
        activeCount: activeItems.length,
        activeTotalMB: +(activeBytes / 1048576).toFixed(2),
        trashItems,
        trashCount: trashItems.length,
        trashTotalMB: +(trashBytes / 1048576).toFixed(2),
    };
}

function writeJsonAtomic(filePath, obj) {
    const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), 'utf8');
    fs.renameSync(tmp, filePath);
}

export function trashBugHunterTempEntries(tempDirs = [os.tmpdir()]) {
    const scan = scanBugHunterTempEntries(tempDirs);
    const byBase = new Map();
    for (const item of scan.activeItems) {
        if (!byBase.has(item.baseDir)) byBase.set(item.baseDir, []);
        byBase.get(item.baseDir).push(item);
    }

    let movedCount = 0;
    let movedBytes = 0;
    const lockedItems = [];
    const trashIds = [];

    for (const [baseDir, items] of byBase.entries()) {
        if (!items.length) continue;
        const trashRoot = path.join(baseDir, TRASH_DIR_NAME);
        fs.mkdirSync(trashRoot, { recursive: true });
        const trashId = `trash_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        const batchDir = path.join(trashRoot, trashId);
        fs.mkdirSync(batchDir, { recursive: true });

        const movedRecords = [];
        for (const item of items) {
            const dstPath = path.join(batchDir, item.name);
            try {
                fs.renameSync(item.fullPath, dstPath);
                movedCount++;
                movedBytes += item.sizeBytes;
                movedRecords.push({
                    name: item.name,
                    origPath: item.fullPath,
                    trashName: item.name,
                    sizeMB: item.sizeMB,
                    kind: item.kind,
                });
            } catch (err) {
                lockedItems.push({ name: item.name, fullPath: item.fullPath, reason: err?.code || err?.message || 'locked' });
            }
        }

        if (movedRecords.length > 0) {
            writeJsonAtomic(path.join(batchDir, 'manifest.json'), {
                trashId,
                trashedAt: Date.now(),
                baseDir,
                items: movedRecords,
            });
            trashIds.push(trashId);
        } else {
            try { fs.rmSync(batchDir, { recursive: true, force: true }); } catch {}
            try {
                if (fs.existsSync(trashRoot) && fs.readdirSync(trashRoot).length === 0) {
                    fs.rmdirSync(trashRoot);
                }
            } catch {}
        }
    }

    return {
        ok: true,
        movedCount,
        movedMB: +(movedBytes / 1048576).toFixed(2),
        lockedItems,
        trashIds,
    };
}

export function restoreTrashedTempEntries(tempDirs = [os.tmpdir()], { trashId = null } = {}) {
    const scan = scanBugHunterTempEntries(tempDirs);
    const targets = trashId
        ? scan.trashItems.filter((t) => t.trashId === String(trashId))
        : scan.trashItems;

    let restoredCount = 0;
    let restoredBytes = 0;
    let failedCount = 0;
    const restoredPaths = [];

    for (const batch of targets) {
        const manifestPath = path.join(batch.batchDir, 'manifest.json');
        let manifest = null;
        try {
            if (fs.existsSync(manifestPath)) {
                manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
            }
        } catch {}

        const entries = Array.isArray(manifest?.items)
            ? manifest.items
            : fs.readdirSync(batch.batchDir)
                .filter((n) => n !== 'manifest.json')
                .map((n) => ({ name: n, trashName: n, origPath: path.join(batch.baseDir, n) }));

        const remaining = [];
        for (const rec of entries) {
            const src = path.join(batch.batchDir, rec.trashName || rec.name);
            if (!fs.existsSync(src)) continue;
            let dst = path.resolve(rec.origPath || path.join(batch.baseDir, rec.name));
            if (fs.existsSync(dst)) {
                const parsed = path.parse(dst);
                dst = path.join(parsed.dir, `${parsed.name}-restored-${Date.now()}${parsed.ext}`);
            }
            try {
                fs.mkdirSync(path.dirname(dst), { recursive: true });
                const bytes = computePathBytes(src);
                fs.renameSync(src, dst);
                restoredCount++;
                restoredBytes += bytes;
                restoredPaths.push(dst);
            } catch {
                failedCount++;
                remaining.push(rec);
            }
        }

        if (remaining.length === 0) {
            try { fs.rmSync(batch.batchDir, { recursive: true, force: true }); } catch {}
        } else if (manifest) {
            try { writeJsonAtomic(manifestPath, { ...manifest, items: remaining }); } catch {}
        }

        const trashRoot = path.join(batch.baseDir, TRASH_DIR_NAME);
        try {
            if (fs.existsSync(trashRoot) && fs.readdirSync(trashRoot).length === 0) {
                fs.rmdirSync(trashRoot);
            }
        } catch {}
    }

    return {
        ok: failedCount === 0,
        restoredCount,
        restoredMB: +(restoredBytes / 1048576).toFixed(2),
        failedCount,
        restoredPaths,
    };
}

export function purgeBugHunterTempEntries(tempDirs = [os.tmpdir()], { scope = 'active', trashId = null, confirm = false } = {}) {
    if (confirm !== true) {
        return { ok: false, error: 'Cần xác nhận confirm=true trước khi xóa vĩnh viễn.', deletedCount: 0, freedMB: 0, lockedItems: [] };
    }

    const scan = scanBugHunterTempEntries(tempDirs);
    let deletedCount = 0;
    let freedBytes = 0;
    const lockedItems = [];

    if (scope === 'active' || scope === 'all') {
        for (const item of scan.activeItems) {
            try {
                fs.rmSync(item.fullPath, { recursive: true, force: true, maxRetries: 3, retryDelay: 150 });
                deletedCount++;
                freedBytes += item.sizeBytes;
            } catch (err) {
                lockedItems.push({ name: item.name, fullPath: item.fullPath, reason: err?.code || err?.message || 'locked' });
            }
        }
    }

    if (scope === 'trash' || scope === 'all') {
        const targets = trashId
            ? scan.trashItems.filter((t) => t.trashId === String(trashId))
            : scan.trashItems;
        for (const batch of targets) {
            try {
                fs.rmSync(batch.batchDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 150 });
                deletedCount += Math.max(1, batch.itemCount || 1);
                freedBytes += batch.sizeBytes;
                const trashRoot = path.join(batch.baseDir, TRASH_DIR_NAME);
                try {
                    if (fs.existsSync(trashRoot) && fs.readdirSync(trashRoot).length === 0) {
                        fs.rmdirSync(trashRoot);
                    }
                } catch {}
            } catch (err) {
                lockedItems.push({ name: batch.trashId, fullPath: batch.batchDir, reason: err?.code || err?.message || 'locked' });
            }
        }
    }

    return {
        ok: true,
        deletedCount,
        freedMB: +(freedBytes / 1048576).toFixed(2),
        lockedItems,
    };
}

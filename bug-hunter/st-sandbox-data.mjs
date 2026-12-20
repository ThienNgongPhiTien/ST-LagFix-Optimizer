import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { scanCharacterCatalog } from './card-catalog.mjs';
import { validateTempBaseDir } from './temp-storage.mjs';

function copyTreeLimited(srcDir, dstDir, maxFileBytes = 10 * 1024 * 1024, maxFiles = 200) {
    if (!fs.existsSync(srcDir)) return 0;
    fs.mkdirSync(dstDir, { recursive: true });
    let count = 0;
    for (const ent of fs.readdirSync(srcDir, { withFileTypes: true })) {
        if (count >= maxFiles) break;
        if (ent.name === 'node_modules' || ent.name === '.git' || ent.name.startsWith('.')) continue;
        const srcAbs = path.join(srcDir, ent.name);
        const dstAbs = path.join(dstDir, ent.name);
        if (ent.isDirectory()) {
            count += copyTreeLimited(srcAbs, dstAbs, maxFileBytes, maxFiles - count);
        } else if (ent.isFile()) {
            try {
                if (fs.statSync(srcAbs).size <= maxFileBytes) {
                    fs.copyFileSync(srcAbs, dstAbs);
                    count++;
                }
            } catch {}
        }
    }
    return count;
}

function listFilesBySize(dirAbs, extRe, maxBytes = 8 * 1024 * 1024) {
    if (!fs.existsSync(dirAbs)) return [];
    const list = [];
    for (const ent of fs.readdirSync(dirAbs, { withFileTypes: true })) {
        if (!ent.isFile() || !extRe.test(ent.name)) continue;
        const fp = path.join(dirAbs, ent.name);
        try {
            const st = fs.statSync(fp);
            if (st.size > 0 && st.size <= maxBytes) {
                list.push({ name: ent.name, path: fp, size: st.size });
            }
        } catch {}
    }
    list.sort((a, b) => a.size - b.size);
    return list;
}

function countWorldEntries(filePath) {
    try {
        const raw = fs.readFileSync(filePath, 'utf8');
        const parsed = JSON.parse(raw);
        if (parsed && parsed.entries && typeof parsed.entries === 'object') {
            return Array.isArray(parsed.entries)
                ? parsed.entries.filter(Boolean).length
                : Object.keys(parsed.entries).length;
        }
    } catch {}
    return 0;
}

function copyWorldIfPresent(realWorldsDir, sbWorldsDir, worldName, copiedWorldsSet, maxWorldBytes = 35 * 1024 * 1024) {
    if (!worldName) return false;
    const base = String(worldName).replace(/\.json$/i, '');
    if (!base || copiedWorldsSet.has(base)) return copiedWorldsSet.has(base);
    const srcWorld = path.join(realWorldsDir, `${base}.json`);
    if (!fs.existsSync(srcWorld)) return false;
    try {
        const st = fs.statSync(srcWorld);
        if (st.isFile() && st.size > 0 && st.size <= maxWorldBytes) {
            fs.copyFileSync(srcWorld, path.join(sbWorldsDir, `${base}.json`));
            copiedWorldsSet.add(base);
            return true;
        }
    } catch {}
    return false;
}

function copySingleCardAndAssets(cardInfo, realUserDir, sbUserDir, copiedCharsSet, copiedWorldsSet, { maxChatBytes = 600 * 1024 * 1024, skipHeavyChat = false } = {}) {
    if (!cardInfo || !cardInfo.fileName) return false;
    if (copiedCharsSet.has(cardInfo.fileName)) return true;
    const srcPng = path.join(realUserDir, 'characters', cardInfo.fileName);
    if (!fs.existsSync(srcPng)) return false;

    fs.copyFileSync(srcPng, path.join(sbUserDir, 'characters', cardInfo.fileName));
    copiedCharsSet.add(cardInfo.fileName);

    const charDirName = cardInfo.fileName.replace(/\.png$/i, '');
    if (!skipHeavyChat && cardInfo.latestChatFile) {
        const srcChat = path.join(realUserDir, 'chats', charDirName, cardInfo.latestChatFile);
        if (fs.existsSync(srcChat)) {
            try {
                const st = fs.statSync(srcChat);
                if (st.isFile() && st.size > 0 && st.size <= maxChatBytes) {
                    const sbChatsDir = path.join(sbUserDir, 'chats', charDirName);
                    fs.mkdirSync(sbChatsDir, { recursive: true });
                    fs.copyFileSync(srcChat, path.join(sbChatsDir, cardInfo.latestChatFile));
                }
            } catch {}
        }
    }

    if (cardInfo.linkedWorld) {
        copyWorldIfPresent(path.join(realUserDir, 'worlds'), path.join(sbUserDir, 'worlds'), cardInfo.linkedWorld, copiedWorldsSet);
    }
    return true;
}

/**
 * Creates a lightweight, completely isolated temporary --dataRoot sandbox for live SillyTavern testing
 * so CRUD / save-guard / browser clicks never modify the user's real data/ folder or race port :8000.
 */
export function createIsolatedStDataRoot(realStPath, { userHandle = 'default-user', selectedCard = 'auto6', tempBaseDir = '' } = {}) {
    const absRoot = path.resolve(String(realStPath || ''));
    const realDataRoot = path.join(absRoot, 'data');
    const realUserDir = path.join(realDataRoot, userHandle);

    const validatedTmp = validateTempBaseDir(tempBaseDir, absRoot, { ensureExists: true });
    if (!validatedTmp.ok) {
        throw new Error(validatedTmp.error || 'Invalid temporary directory');
    }
    const sandboxDataRoot = fs.mkdtempSync(path.join(validatedTmp.dir, 'st-bughunter-data-'));
    const sbUserDir = path.join(sandboxDataRoot, userHandle);

    try {
        const subdirs = [
            'characters',
            'chats',
            'worlds',
            'OpenAI Settings',
            'backups',
            'User Avatars',
            'backgrounds',
            'extensions',
            'groups',
            'group chats',
            'themes',
            'presets',
            'QuickReplies',
            'movingUI',
            'assets',
            'vectors',
        ];
        for (const sub of subdirs) {
            fs.mkdirSync(path.join(sbUserDir, sub), { recursive: true });
        }
        fs.mkdirSync(path.join(sandboxDataRoot, '_cache'), { recursive: true });
        fs.mkdirSync(path.join(sandboxDataRoot, '_uploads'), { recursive: true });

        // Copy lightweight settings.json (reset active_character so boot doesn't auto-open uncopied chats)
        const realSettingsPath = path.join(realUserDir, 'settings.json');
        let settingsWritten = false;
        if (fs.existsSync(realSettingsPath)) {
            try {
                const st = fs.statSync(realSettingsPath);
                if (st.size <= 128 * 1024 * 1024) {
                    const parsed = JSON.parse(fs.readFileSync(realSettingsPath, 'utf8'));
                    if (parsed && typeof parsed === 'object') {
                        delete parsed.active_character;
                        delete parsed.selected_group;
                    }
                    fs.writeFileSync(path.join(sbUserDir, 'settings.json'), JSON.stringify(parsed), 'utf8');
                    settingsWritten = true;
                }
            } catch {}
        }
        if (!settingsWritten) {
            fs.writeFileSync(
                path.join(sbUserDir, 'settings.json'),
                JSON.stringify({ power_user: {}, extension_settings: { disabledExtensions: [] } }),
                'utf8',
            );
        }
        fs.writeFileSync(path.join(sbUserDir, 'secrets.json'), '{}', 'utf8');

        const catalog = scanCharacterCatalog(absRoot, { userHandle });
        const byFileName = new Map((catalog.cards || []).map((c) => [c.fileName, c]));
        const copiedCharsSet = new Set();
        const copiedWorldsSet = new Set();

        const mode = selectedCard === 'all'
            ? 'all'
            : (selectedCard && selectedCard !== 'auto6' ? 'single' : 'auto6');
        let targetCards = [];

        if (mode === 'all') {
            let heavyChatQuota = 5;
            for (let i = 0; i < (catalog.cards || []).length; i++) {
                const c = catalog.cards[i];
                const isMegaChat = c.latestChatSize > 80 * 1024 * 1024;
                const skipChat = isMegaChat && heavyChatQuota <= 0;
                if (isMegaChat && heavyChatQuota > 0) heavyChatQuota--;
                if (copySingleCardAndAssets(c, realUserDir, sbUserDir, copiedCharsSet, copiedWorldsSet, {
                    maxChatBytes: 250 * 1024 * 1024,
                    skipHeavyChat: skipChat,
                })) {
                    targetCards.push({
                        key: `all-${i + 1}`,
                        label: `#${i + 1} ${(c.tags || ['Thẻ'])[0]}`,
                        card: c,
                        missing: false,
                    });
                }
            }
        } else if (mode === 'single') {
            const match = byFileName.get(selectedCard) || (catalog.cards || []).find((c) => c.name === selectedCard) || null;
            if (match && copySingleCardAndAssets(match, realUserDir, sbUserDir, copiedCharsSet, copiedWorldsSet)) {
                targetCards = [{ key: 'selected', label: 'Thẻ người dùng chọn', card: match }];
            }
        } else {
            targetCards = (catalog.autoSix || []).map((slot) => {
                if (!slot.card) return { key: slot.key, label: slot.label, card: null, missing: true };
                const full = byFileName.get(slot.card.fileName);
                if (full && copySingleCardAndAssets(full, realUserDir, sbUserDir, copiedCharsSet, copiedWorldsSet)) {
                    return { key: slot.key, label: slot.label, card: full, missing: false };
                }
                return { key: slot.key, label: slot.label, card: null, missing: true };
            });
        }

        // Ensure at least 2 lightweight fallback cards exist for baseline Scenario 10 even if single mode chose 1 card
        const lightCards = (catalog.cards || []).slice().sort((a, b) => a.totalSize - b.totalSize);
        for (const c of lightCards) {
            if (copiedCharsSet.size >= 3 && mode === 'auto6') break;
            if (copiedCharsSet.size >= 2 && mode === 'single') break;
            copySingleCardAndAssets(c, realUserDir, sbUserDir, copiedCharsSet, copiedWorldsSet);
        }

        // Copy up to 2 lightweight real Worldbooks (preferring non-empty books over empty Chat_Book_* skeletons) for Scenario 11/14
        const wbFiles = listFilesBySize(path.join(realUserDir, 'worlds'), /\.json$/i, 5 * 1024 * 1024)
            .map((w) => ({ ...w, entryCount: countWorldEntries(w.path) }))
            .sort((a, b) => ((b.entryCount > 0) - (a.entryCount > 0)) || (a.size - b.size));
        let fallbackWbAdded = 0;
        for (const w of wbFiles) {
            if (copiedWorldsSet.size >= 4 && fallbackWbAdded >= 2) break;
            if (fallbackWbAdded >= 2 && copiedWorldsSet.size >= 2) break;
            if (copyWorldIfPresent(path.join(realUserDir, 'worlds'), path.join(sbUserDir, 'worlds'), w.name, copiedWorldsSet)) {
                fallbackWbAdded++;
            }
        }

        // Copy up to 2 lightweight OpenAI presets
        const presetFiles = listFilesBySize(path.join(realUserDir, 'OpenAI Settings'), /\.json$/i, 4 * 1024 * 1024);
        const copiedPresets = [];
        for (const p of presetFiles.slice(0, 2)) {
            fs.copyFileSync(p.path, path.join(sbUserDir, 'OpenAI Settings', p.name));
            copiedPresets.push(p.name.replace(/\.json$/i, ''));
        }

        // Copy lightweight QuickReplies sets (<=1 MB, up to 40 files) so QR-dependent extensions behave accurately
        const qrSrcDir = path.join(realUserDir, 'QuickReplies');
        if (fs.existsSync(qrSrcDir)) {
            const sbQrDir = path.join(sbUserDir, 'QuickReplies');
            fs.mkdirSync(sbQrDir, { recursive: true });
            const qrFiles = listFilesBySize(qrSrcDir, /\.json$/i, 1 * 1024 * 1024);
            let qrBytes = 0;
            for (const qf of qrFiles.slice(0, 40)) {
                if (qrBytes + qf.size > 1 * 1024 * 1024 && qrBytes > 0) break;
                fs.copyFileSync(qf.path, path.join(sbQrDir, qf.name));
                qrBytes += qf.size;
            }
        }

        // Copy per-user extensions if any
        copyTreeLimited(path.join(realUserDir, 'extensions'), path.join(sbUserDir, 'extensions'), 4 * 1024 * 1024, 150);

        const sampleChars = Array.from(copiedCharsSet);
        const sampleWorlds = Array.from(copiedWorldsSet);
        const nonEmptyWorlds = sampleWorlds.filter((base) => countWorldEntries(path.join(sbUserDir, 'worlds', `${base}.json`)) > 0);
        const sandboxMeta = {
            mode,
            selectedCard,
            totalCatalogCards: catalog.totalCards || 0,
            targetCards: targetCards.map((t) => ({
                key: t.key,
                label: t.label,
                missing: Boolean(t.missing),
                card: t.card ? {
                    fileName: t.card.fileName,
                    name: t.card.name,
                    totalMB: t.card.totalMB,
                    latestChatMB: t.card.latestChatMB,
                    hasGreeting: t.card.hasGreeting !== false,
                    tags: t.card.tags,
                } : null,
            })),
            autoSix: catalog.autoSix,
            sampleChars,
            sampleWorlds,
            nonEmptyWorlds,
            samplePresets: copiedPresets,
        };

        return {
            dataRoot: sandboxDataRoot,
            userDir: sbUserDir,
            userHandle,
            sampleChars,
            sampleWorlds,
            samplePresets: copiedPresets,
            sandboxMeta,
            cleanup() {
                try { fs.rmSync(sandboxDataRoot, { recursive: true, force: true, maxRetries: 3, retryDelay: 150 }); } catch {}
            },
        };
    } catch (err) {
        try { fs.rmSync(sandboxDataRoot, { recursive: true, force: true, maxRetries: 3, retryDelay: 150 }); } catch {}
        throw err;
    }
}

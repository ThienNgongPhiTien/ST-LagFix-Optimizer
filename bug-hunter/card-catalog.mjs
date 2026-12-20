import fs from 'node:fs';
import path from 'node:path';

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
const MVU_RE = /\b(?:stat_data|mvu|zod|updatevariable|variable_update|setvar|getvar|eventemit)\b/i;
const EJS_RE = /<%[=\-_]?[\s\S]*?%>|\b(?:getvar|setvar|getwi)\s*\(/i;
const FRONTEND_RE = /<(?:iframe|style|script)\b|```html\b|<!doctype\s+html|<div\b[^>]*\bstyle\s*=/i;

/**
 * Reads Character Card V2/V3 JSON embedded in PNG `tEXt` (`ccv3` or `chara`) chunks.
 * Uses pure Node Buffer slicing (0 dependencies) and reads only up to `maxScanBytes`.
 */
export function readPngCharaJson(pngPath, { maxScanBytes = 16 * 1024 * 1024 } = {}) {
    let fd = null;
    try {
        const st = fs.statSync(pngPath);
        if (!st.isFile() || st.size < 24 || st.size > maxScanBytes) return null;
        const buf = Buffer.allocUnsafe(st.size);
        fd = fs.openSync(pngPath, 'r');
        const bytesRead = fs.readSync(fd, buf, 0, st.size, 0);
        if (bytesRead < 24 || !buf.subarray(0, 8).equals(PNG_SIG)) return null;

        let offset = 8;
        let charaB64 = null;
        let ccv3B64 = null;

        while (offset + 12 <= bytesRead) {
            const len = buf.readUInt32BE(offset);
            const type = buf.toString('latin1', offset + 4, offset + 8);
            const dataStart = offset + 8;
            const dataEnd = dataStart + len;
            if (dataEnd + 4 > bytesRead) break;

            if (type === 'tEXt') {
                const chunk = buf.subarray(dataStart, dataEnd);
                const nulIdx = chunk.indexOf(0);
                if (nulIdx > 0) {
                    const key = chunk.toString('latin1', 0, nulIdx).toLowerCase();
                    if (key === 'ccv3') ccv3B64 = chunk.toString('latin1', nulIdx + 1).trim();
                    else if (key === 'chara') charaB64 = chunk.toString('latin1', nulIdx + 1).trim();
                }
            } else if (type === 'IEND') {
                break;
            }
            offset = dataEnd + 4;
        }

        const rawB64 = ccv3B64 || charaB64;
        if (!rawB64) return null;
        const jsonStr = Buffer.from(rawB64, 'base64').toString('utf8');
        return JSON.parse(jsonStr);
    } catch {
        return null;
    } finally {
        if (fd !== null) {
            try { fs.closeSync(fd); } catch {}
        }
    }
}

function collectStrings(val, out = [], depth = 0) {
    if (val == null || depth > 5 || out.length > 2500) return out;
    if (typeof val === 'string') {
        if (val) out.push(val);
        return out;
    }
    if (Array.isArray(val)) {
        for (let i = 0; i < val.length; i++) collectStrings(val[i], out, depth + 1);
        return out;
    }
    if (typeof val === 'object') {
        for (const v of Object.values(val)) collectStrings(v, out, depth + 1);
    }
    return out;
}

/**
 * Classifies a Character Card V2/V3 payload into feature flags for the 6-category test matrix.
 */
export function classifyCardFeatures(cardJson) {
    if (!cardJson || typeof cardJson !== 'object') {
        return {
            hasMvuZod: false,
            hasEjs: false,
            hasFrontend: false,
            isPureText: true,
            tags: ['Thuần text'],
            linkedWorld: '',
        };
    }

    const data = cardJson.data && typeof cardJson.data === 'object' ? cardJson.data : cardJson;
    const ext = data.extensions && typeof data.extensions === 'object' ? data.extensions : {};
    const linkedWorld = typeof ext.world === 'string'
        ? ext.world.trim()
        : (typeof cardJson.extensions?.world === 'string' ? cardJson.extensions.world.trim() : '');

    const textSamples = collectStrings([
        data.description,
        data.personality,
        data.scenario,
        data.first_mes,
        data.mes_example,
        data.system_prompt,
        data.post_history_instructions,
        data.alternate_greetings,
        data.character_book,
        ext.tavern_helper,
        ext.regex_scripts,
    ]);

    let hasMvuZod = Boolean(ext.tavern_helper && Array.isArray(ext.tavern_helper?.scripts) && ext.tavern_helper.scripts.length > 0 && /mvu|zod|stat_data|updatevariable/i.test(JSON.stringify(ext.tavern_helper)));
    let hasEjs = false;
    let hasFrontend = false;

    for (let i = 0; i < textSamples.length; i++) {
        const s = textSamples[i];
        if (!hasMvuZod && MVU_RE.test(s)) hasMvuZod = true;
        if (!hasEjs && EJS_RE.test(s)) hasEjs = true;
        if (!hasFrontend && FRONTEND_RE.test(s)) hasFrontend = true;
        if (hasMvuZod && hasEjs && hasFrontend) break;
    }

    const isPureText = !hasMvuZod && !hasEjs && !hasFrontend;
    const hasGreeting = Boolean(String(data.first_mes ?? cardJson.first_mes ?? '').trim())
        || (Array.isArray(data.alternate_greetings) && data.alternate_greetings.some((g) => Boolean(String(g || '').trim())));
    const tags = [];
    if (isPureText) {
        tags.push('Thuần text');
    } else {
        if (hasMvuZod) tags.push('MVU/Zod');
        if (hasEjs) tags.push('EJS');
        if (hasFrontend) tags.push('Frontend');
    }

    return {
        hasMvuZod,
        hasEjs,
        hasFrontend,
        isPureText,
        hasGreeting,
        tags,
        linkedWorld,
    };
}

function jsonlHasMessageLine(filePath) {
    let fd = null;
    try {
        const st = fs.statSync(filePath);
        if (!st.isFile() || st.size <= 0) return false;
        const maxBytes = Math.min(st.size, 64 * 1024);
        const buf = Buffer.allocUnsafe(maxBytes);
        fd = fs.openSync(filePath, 'r');
        const rd = fs.readSync(fd, buf, 0, maxBytes, 0);
        if (rd <= 0) return false;
        const lines = buf.subarray(0, rd).toString('utf8').split(/\r?\n/).filter((l) => l.trim().length > 0);
        return lines.length >= 2;
    } catch {
        return false;
    } finally {
        if (fd !== null) {
            try { fs.closeSync(fd); } catch {}
        }
    }
}

function findLatestChatForCard(chatsDir, charDirName) {
    const dir = path.join(chatsDir, charDirName);
    if (!fs.existsSync(dir)) return { latestChatFile: null, latestChatSize: 0, latestChatHasMessages: false, totalChatCount: 0 };
    let best = null;
    let totalChatCount = 0;
    try {
        for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
            if (!ent.isFile() || !ent.name.toLowerCase().endsWith('.jsonl')) continue;
            const fp = path.join(dir, ent.name);
            try {
                const st = fs.statSync(fp);
                if (st.size <= 0) continue;
                totalChatCount++;
                if (!best || st.mtimeMs > best.mtimeMs || (st.mtimeMs === best.mtimeMs && st.size > best.size)) {
                    best = { fileName: ent.name, path: fp, size: st.size, mtimeMs: st.mtimeMs };
                }
            } catch {}
        }
    } catch {}
    return {
        latestChatFile: best ? best.fileName : null,
        latestChatPath: best ? best.path : null,
        latestChatSize: best ? best.size : 0,
        latestChatHasMessages: best ? jsonlHasMessageLine(best.path) : false,
        totalChatCount,
    };
}

/**
 * Picks up to 6 representative categories with preference for distinct cards.
 * Missing categories keep `card: null, missing: true` instead of faking a match.
 */
export function selectAutoSixCards(cards = []) {
    if (!Array.isArray(cards) || cards.length === 0) {
        return [
            { key: 'heaviest', label: '1. Thẻ nặng nhất', card: null, missing: true },
            { key: 'lightest', label: '2. Thẻ nhẹ nhất', card: null, missing: true },
            { key: 'pure_text', label: '3. Thẻ thuần text (không MVU)', card: null, missing: true },
            { key: 'mvu_zod', label: '4. Thẻ MVU/Zod', card: null, missing: true },
            { key: 'ejs_mvu_zod', label: '5. Thẻ có EJS + MVU/Zod', card: null, missing: true },
            { key: 'frontend', label: '6. Thẻ Frontend', card: null, missing: true },
        ];
    }

    const used = new Set();
    const pickFrom = (candidates, sortFn) => {
        if (!candidates.length) return null;
        const unused = candidates.filter((c) => !used.has(c.fileName));
        const pool = unused.length ? [...unused] : [...candidates];
        pool.sort(sortFn);
        const chosen = pool[0] || null;
        if (chosen) used.add(chosen.fileName);
        return chosen;
    };

    const byTotalDesc = (a, b) => (b.totalSize - a.totalSize) || (b.latestChatSize - a.latestChatSize) || a.name.localeCompare(b.name);
    const byTotalAsc = (a, b) => (a.totalSize - b.totalSize) || (a.latestChatSize - b.latestChatSize) || a.name.localeCompare(b.name);
    const preferLightChatFirst = (a, b) => {
        const aHasChat = a.latestChatSize > 0 ? 0 : 1;
        const bHasChat = b.latestChatSize > 0 ? 0 : 1;
        return (aHasChat - bHasChat) || (a.totalSize - b.totalSize);
    };

    const specs = [
        {
            key: 'heaviest',
            label: '1. Thẻ nặng nhất',
            pick: () => pickFrom(cards, byTotalDesc),
        },
        {
            key: 'lightest',
            label: '2. Thẻ nhẹ nhất',
            pick: () => {
                const named = cards.filter((c) => Boolean(String(c.name || '').trim()));
                const pool = named.length ? named : cards;
                const playable = pool.filter((c) => c.hasGreeting || c.latestChatHasMessages);
                return pickFrom(playable.length ? playable : pool, byTotalAsc);
            },
        },
        {
            key: 'pure_text',
            label: '3. Thẻ thuần text (không MVU)',
            pick: () => pickFrom(cards.filter((c) => c.isPureText), preferLightChatFirst),
        },
        {
            key: 'mvu_zod',
            label: '4. Thẻ MVU/Zod',
            pick: () => {
                const pureMvu = cards.filter((c) => c.hasMvuZod && !c.hasEjs);
                return pickFrom(pureMvu.length ? pureMvu : cards.filter((c) => c.hasMvuZod), preferLightChatFirst);
            },
        },
        {
            key: 'ejs_mvu_zod',
            label: '5. Thẻ có EJS + MVU/Zod',
            pick: () => pickFrom(cards.filter((c) => c.hasEjs && c.hasMvuZod), preferLightChatFirst),
        },
        {
            key: 'frontend',
            label: '6. Thẻ Frontend',
            pick: () => pickFrom(cards.filter((c) => c.hasFrontend), preferLightChatFirst),
        },
    ];

    return specs.map((s) => {
        const card = s.pick();
        return {
            key: s.key,
            label: s.label,
            card: card ? {
                fileName: card.fileName,
                name: card.name,
                totalMB: +(card.totalSize / 1048576).toFixed(2),
                latestChatMB: +(card.latestChatSize / 1048576).toFixed(2),
                hasGreeting: Boolean(card.hasGreeting),
                latestChatHasMessages: Boolean(card.latestChatHasMessages),
                tags: card.tags,
            } : null,
            missing: !card,
        };
    });
}

/**
 * Estimates wall-clock seconds needed to test every card in the library.
 */
export function estimateAllCardsDurationSec(cards = []) {
    if (!Array.isArray(cards) || cards.length === 0) return 15;
    let total = 15;
    for (let i = 0; i < cards.length; i++) {
        const chatMB = Number(cards[i]?.latestChatMB) || 0;
        if (chatMB >= 50) total += 16;
        else if (chatMB >= 10) total += 4;
        else total += 0.9;
    }
    return Math.max(20, Math.round(total));
}

/**
 * Scans all characters in `data/<userHandle>/characters` + latest chat sizes + 6-category representatives.
 */
export function scanCharacterCatalog(stPath, { userHandle = 'default-user' } = {}) {
    if (!stPath) return { ok: false, error: 'Chưa chọn thư mục SillyTavern', totalCards: 0, cards: [], autoSix: selectAutoSixCards([]), estimatedAllSec: 0, allCardsWarning: '' };
    const absRoot = path.resolve(String(stPath));
    const userDir = path.join(absRoot, 'data', userHandle);
    const charsDir = path.join(userDir, 'characters');
    const chatsDir = path.join(userDir, 'chats');

    if (!fs.existsSync(charsDir)) {
        return { ok: false, error: 'Không tìm thấy thư mục characters', totalCards: 0, cards: [], autoSix: selectAutoSixCards([]), estimatedAllSec: 0, allCardsWarning: '' };
    }

    const cards = [];
    for (const ent of fs.readdirSync(charsDir, { withFileTypes: true })) {
        if (!ent.isFile() || !/\.png$/i.test(ent.name)) continue;
        const fp = path.join(charsDir, ent.name);
        let st;
        try { st = fs.statSync(fp); } catch { continue; }
        const charDirName = ent.name.replace(/\.png$/i, '');
        const parsed = readPngCharaJson(fp);
        const features = classifyCardFeatures(parsed);
        const cardDisplayName = (parsed?.data?.name || parsed?.name || charDirName).toString().trim() || charDirName;
        const chatMeta = findLatestChatForCard(chatsDir, charDirName);
        const totalSize = st.size + chatMeta.latestChatSize;

        cards.push({
            fileName: ent.name,
            name: cardDisplayName,
            pngSize: st.size,
            latestChatFile: chatMeta.latestChatFile,
            latestChatSize: chatMeta.latestChatSize,
            totalChatCount: chatMeta.totalChatCount,
            totalSize,
            totalMB: +(totalSize / 1048576).toFixed(2),
            latestChatMB: +(chatMeta.latestChatSize / 1048576).toFixed(2),
            hasMvuZod: features.hasMvuZod,
            hasEjs: features.hasEjs,
            hasFrontend: features.hasFrontend,
            isPureText: features.isPureText,
            hasGreeting: features.hasGreeting,
            latestChatHasMessages: Boolean(chatMeta.latestChatHasMessages),
            tags: features.tags,
            linkedWorld: features.linkedWorld,
        });
    }

    cards.sort((a, b) => (b.totalSize - a.totalSize) || a.name.localeCompare(b.name));
    const autoSix = selectAutoSixCards(cards);
    const estimatedAllSec = estimateAllCardsDurationSec(cards);
    const estMin = +(estimatedAllSec / 60).toFixed(1);
    const allCardsWarning = `⚠️ Chế độ Test TẤT CẢ ${cards.length} thẻ chỉ dành cho máy mạnh! Dự tính mất khoảng ${estimatedAllSec >= 60 ? `${estMin} phút` : `${estimatedAllSec} giây`} và sẽ tốn RAM/ổ đĩa tạm để mở lần lượt toàn bộ kho thẻ.`;

    return {
        ok: true,
        totalCards: cards.length,
        cards,
        autoSix,
        estimatedAllSec,
        allCardsWarning,
    };
}

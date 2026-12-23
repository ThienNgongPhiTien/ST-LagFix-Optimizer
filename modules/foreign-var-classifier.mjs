// @ts-check
export const FOREIGN_CHAT_TS_BROAD_RE = /\d{4}-\d{1,2}-\d{1,2}\s*@\s*\d{1,2}h\s*\d{1,2}m\s*\d{1,2}s/i;

export function hasForeignTmnSchema(val) {
    return Boolean(
        val &&
        typeof val === 'object' &&
        !Array.isArray(val) &&
        ('dreamtalkHistory' in val || 'capturedContents' in val || 'dynamicProfiles' in val),
    );
}

export function classifyForeignChatVarKey(key, val, currentChatStem, { minTimestampBytes = 16384 } = {}) {
    const k = String(key ?? '');
    if (!k || k === currentChatStem) {
        return { isForeign: false, reason: null, bytes: 0 };
    }
    if (hasForeignTmnSchema(val)) {
        let bytes = 0;
        try {
            bytes = Buffer.byteLength(JSON.stringify(val), 'utf8');
        } catch {}
        return { isForeign: true, reason: 'tmn_foreign_chat_dump', bytes };
    }
    if (FOREIGN_CHAT_TS_BROAD_RE.test(k) && val && typeof val === 'object') {
        try {
            const bytes = Buffer.byteLength(JSON.stringify(val), 'utf8');
            if (bytes >= minTimestampBytes) {
                return { isForeign: true, reason: 'foreign_chat_timestamp', bytes };
            }
        } catch {}
    }
    return { isForeign: false, reason: null, bytes: 0 };
}

export function isForeignChatVarKey(key, val, currentChatStem, opts = {}) {
    return classifyForeignChatVarKey(key, val, currentChatStem, opts).isForeign;
}

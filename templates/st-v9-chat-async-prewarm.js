import fs from 'node:fs';
import zlib from 'node:zlib';

const _B_OPEN = Buffer.from('[', 'utf8');
const _B_COMMA = Buffer.from(',', 'utf8');
const _B_CLOSE = Buffer.from(']', 'utf8');
const _B_EMPTY = Buffer.from('[]', 'utf8');

const hasNativeZstd = typeof zlib.zstdCompress === 'function';
const zstdOpts = hasNativeZstd && zlib.constants?.ZSTD_c_compressionLevel !== undefined
    ? { params: { [zlib.constants.ZSTD_c_compressionLevel]: 1 } }
    : undefined;

export async function jsonlBufToJsonArrayBufAsync(rawBuf, sliceBytes = 4 * 1024 * 1024) {
    if (!Buffer.isBuffer(rawBuf) || rawBuf.length === 0) return _B_EMPTY;
    const parts = [_B_OPEN];
    let pos = 0;
    const len = rawBuf.length;
    let any = false;
    let sliceStart = pos;

    while (pos < len) {
        let nl = rawBuf.indexOf(0x0A, pos);
        if (nl === -1) nl = len;
        let s = pos;
        let e = nl;
        while (s < e && (rawBuf[s] === 0x20 || rawBuf[s] === 0x09 || rawBuf[s] === 0x0D)) s++;
        while (e > s && (rawBuf[e - 1] === 0x20 || rawBuf[e - 1] === 0x09 || rawBuf[e - 1] === 0x0D)) e--;
        if (e > s) {
            if (rawBuf[s] !== 0x7B || rawBuf[e - 1] !== 0x7D) return null;
            if (any) parts.push(_B_COMMA);
            parts.push(rawBuf.subarray(s, e));
            any = true;
        }
        pos = nl + 1;
        if (pos - sliceStart >= sliceBytes && pos < len) {
            sliceStart = pos;
            await new Promise((r) => setImmediate(r));
        }
    }

    if (!any) return _B_EMPTY;
    parts.push(_B_CLOSE);
    return Buffer.concat(parts);
}

export function createAsyncChatPrewarmerAndLanZstd({
    getCachedEntry,
    putCachedEntry,
    fallbackParseJsonl = null,
    maxZstdEntries = 2,
    maxZstdTotalBytes = 64 * 1024 * 1024,
} = {}) {
    const lanZstdCache = new Map();
    let lanZstdBytes = 0;

    const deleteLanZstd = (chatFilePath) => {
        const prev = lanZstdCache.get(chatFilePath);
        if (prev) {
            lanZstdBytes = Math.max(0, lanZstdBytes - prev.zBuf.length);
            lanZstdCache.delete(chatFilePath);
        }
    };

    const compressZstdAsync = (srcBuf) => new Promise((resolve, reject) => {
        if (!hasNativeZstd) return resolve(null);
        zlib.zstdCompress(srcBuf, zstdOpts || {}, (err, out) => {
            if (err) reject(err);
            else resolve(out);
        });
    });

    return {
        async prewarmChatAsync(chatFilePath) {
            const st = await fs.promises.stat(chatFilePath);
            if (st.size === 0) return { prewarmed: false, empty: true };
            const hit = typeof getCachedEntry === 'function' ? getCachedEntry(chatFilePath, st) : null;
            if (hit) return { prewarmed: true, cached: true, bytes: st.size };

            const rawBuf = await fs.promises.readFile(chatFilePath);
            let jsonBuf = await jsonlBufToJsonArrayBufAsync(rawBuf);
            if (jsonBuf === null && typeof fallbackParseJsonl === 'function') {
                jsonBuf = Buffer.from(JSON.stringify(fallbackParseJsonl(chatFilePath)), 'utf8');
            }
            if (!jsonBuf || jsonBuf.length <= 2) return { prewarmed: false, empty: true };
            if (typeof putCachedEntry === 'function') {
                putCachedEntry(chatFilePath, st, jsonBuf);
            }
            return { prewarmed: true, cached: false, bytes: st.size, jsonBytes: jsonBuf.length };
        },
        async getOrBuildLanZstdBufAsync(chatFilePath, mtimeMs, size, jsonBuf) {
            if (!hasNativeZstd || !Buffer.isBuffer(jsonBuf) || jsonBuf.length < 32 * 1024) return null;
            const hit = lanZstdCache.get(chatFilePath);
            if (hit && hit.mtimeMs === mtimeMs && hit.size === size) {
                lanZstdCache.delete(chatFilePath);
                lanZstdCache.set(chatFilePath, hit);
                return hit.zBuf;
            }
            const zBuf = await compressZstdAsync(jsonBuf);
            if (!zBuf || zBuf.length === 0 || zBuf.length >= jsonBuf.length * 0.9) return null;
            if (zBuf.length > maxZstdTotalBytes) return zBuf;

            deleteLanZstd(chatFilePath);
            while (
                (lanZstdCache.size >= maxZstdEntries || lanZstdBytes + zBuf.length > maxZstdTotalBytes) &&
                lanZstdCache.size > 0
            ) {
                deleteLanZstd(lanZstdCache.keys().next().value);
            }
            lanZstdCache.set(chatFilePath, { mtimeMs, size, zBuf });
            lanZstdBytes += zBuf.length;
            return zBuf;
        },
        invalidate(chatFilePath) {
            deleteLanZstd(chatFilePath);
        },
        getStats: () => ({
            hasNativeZstd,
            zstdEntries: lanZstdCache.size,
            zstdBytes: lanZstdBytes,
        }),
    };
}

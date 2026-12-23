// @ts-check
import fs from 'node:fs';
import zlib from 'node:zlib';
import { Buffer } from 'node:buffer';
import { parentPort, workerData } from 'node:worker_threads';

const hasNativeCrc32 = typeof zlib.crc32 === 'function';
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
/** @type {((buf: Uint8Array) => number) | null} */
let fallbackCrc32 = null;
if (!hasNativeCrc32) {
    try {
        // @ts-ignore Sibling encode module exists when deployed inside SillyTavern src/png/
        const encMod = await import('./encode.js');
        if (typeof encMod?.fallbackCrc32 === 'function') fallbackCrc32 = encMod.fallbackCrc32;
    } catch {}
}

/**
 * @param {string} filePath
 * @returns {string | null}
 */
function readPngCardJson(filePath) {
    const buf = fs.readFileSync(filePath);
    if (buf.length < 8 || !buf.subarray(0, 8).equals(PNG_SIGNATURE)) return null;

    let idx = 8;
    let ended = false;
    let firstChunk = true;
    let ccv3Data = null;
    let charaData = null;

    while (idx < buf.length) {
        if (idx + 8 > buf.length) return null;
        const length = buf.readUInt32BE(idx);
        const typeStart = idx + 4;
        const dataStart = idx + 8;
        const dataEnd = dataStart + length;
        const crcEnd = dataEnd + 4;
        if (crcEnd > buf.length) return null;

        const name = buf.toString('ascii', typeStart, dataStart);
        if (firstChunk) {
            if (name !== 'IHDR') return null;
            firstChunk = false;
        }

        const expectedCrc = buf.readUInt32BE(dataEnd);
        const crcSlice = buf.subarray(typeStart, dataEnd);
        const actualCrc = hasNativeCrc32
            ? (zlib.crc32(crcSlice) >>> 0)
            : (fallbackCrc32 ? fallbackCrc32(crcSlice) : -1);
        if (actualCrc < 0 || expectedCrc !== actualCrc) return null;

        if (name === 'tEXt' && !ccv3Data) {
            const chunkData = buf.subarray(dataStart, dataEnd);
            const nulIdx = chunkData.indexOf(0);
            if (nulIdx !== -1 && chunkData.indexOf(0, nulIdx + 1) === -1) {
                const kw = chunkData.toString('latin1', 0, nulIdx).toLowerCase();
                if (kw === 'ccv3') {
                    ccv3Data = chunkData.toString('latin1', nulIdx + 1);
                } else if (!charaData && kw === 'chara') {
                    charaData = chunkData.toString('latin1', nulIdx + 1);
                }
            }
        }

        idx = crcEnd;
        if (name === 'IEND') {
            ended = true;
            break;
        }
    }

    if (!ended) return null;
    const rawB64 = ccv3Data || charaData;
    if (!rawB64) return null;
    return Buffer.from(rawB64, 'base64').toString('utf8');
}

/** @type {Array<{ cacheKey: string, filePath: string }>} */
const items = Array.isArray(workerData?.items) ? workerData.items : [];
/** @type {Array<{ cacheKey: string, json: string }>} */
const out = [];
for (let i = 0; i < items.length; i++) {
    const item = items[i];
    try {
        const json = readPngCardJson(item.filePath);
        if (typeof json === 'string' && json.length > 0) {
            out.push({ cacheKey: item.cacheKey, json });
        }
    } catch {
        // Leave corrupted/special cards for main thread processCharacter fallback
    }
}

if (parentPort) {
    parentPort.postMessage(out);
}

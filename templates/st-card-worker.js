// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
import fs from 'node:fs';
import zlib from 'node:zlib';
import { Buffer } from 'node:buffer';
import { parentPort, workerData } from 'node:worker_threads';

const hasNativeCrc32 = typeof zlib.crc32 === 'function';
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
const STREAM_THRESHOLD_BYTES = 4 * 1024 * 1024;
const SCRATCH_SIZE = 256 * 1024;
/** @type {((buf: Uint8Array, prevCrc?: number) => number) | null} */
let fallbackCrc32 = null;
if (!hasNativeCrc32) {
    try {
        // @ts-ignore Sibling encode module exists when deployed inside SillyTavern src/png/
        const encMod = await import('./encode.js');
        if (typeof encMod?.fallbackCrc32 === 'function') fallbackCrc32 = encMod.fallbackCrc32;
    } catch {}
}

/**
 * @param {Uint8Array} slice
 * @param {number} prevCrc
 * @returns {number}
 */
function updateCrc32(slice, prevCrc) {
    if (hasNativeCrc32) return zlib.crc32(slice, prevCrc) >>> 0;
    if (fallbackCrc32) return fallbackCrc32(slice, prevCrc) >>> 0;
    return -1;
}

/**
 * @param {number} fd
 * @param {Buffer} target
 * @param {number} offset
 * @param {number} length
 * @param {number} position
 * @returns {number}
 */
function readExactSync(fd, target, offset, length, position) {
    let got = 0;
    while (got < length) {
        const n = fs.readSync(fd, target, offset + got, length - got, position + got);
        if (n <= 0) return got;
        got += n;
    }
    return got;
}

/**
 * @param {Buffer} buf
 * @returns {string | null}
 */
function readPngCardJsonFromBuffer(buf) {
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
        const actualCrc = updateCrc32(buf.subarray(typeStart, dataEnd), 0);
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

/**
 * @param {number} fd
 * @param {number} fileSize
 * @param {Buffer} work
 * @returns {string | null}
 */
function readPngCardJsonStreaming(fd, fileSize, work) {
    const hdr = work.subarray(0, 8);
    if (readExactSync(fd, hdr, 0, 8, 0) !== 8 || !hdr.equals(PNG_SIGNATURE)) return null;

    let pos = 8;
    let ended = false;
    let firstChunk = true;
    /** @type {{ dataStart: number, length: number, nulIdx: number } | null} */
    let ccv3Loc = null;
    /** @type {{ dataStart: number, length: number, nulIdx: number } | null} */
    let charaLoc = null;
    const tailBuf = Buffer.allocUnsafe(4);

    while (pos < fileSize) {
        if (pos + 8 > fileSize) return null;
        if (readExactSync(fd, hdr, 0, 8, pos) !== 8) return null;
        const length = hdr.readUInt32BE(0);
        const t0 = hdr[4];
        const t1 = hdr[5];
        const t2 = hdr[6];
        const t3 = hdr[7];
        const isIhdr = t0 === 0x49 && t1 === 0x48 && t2 === 0x44 && t3 === 0x52;
        const isText = t0 === 0x74 && t1 === 0x45 && t2 === 0x58 && t3 === 0x74;
        const isIend = t0 === 0x49 && t1 === 0x45 && t2 === 0x4E && t3 === 0x44;
        const dataStart = pos + 8;
        const dataEnd = dataStart + length;
        const crcEnd = dataEnd + 4;
        if (crcEnd > fileSize) return null;

        if (firstChunk) {
            if (!isIhdr) return null;
            firstChunk = false;
        }

        let crc = updateCrc32(hdr.subarray(4, 8), 0);
        if (crc < 0) return null;

        let remaining = length;
        let curPos = dataStart;
        while (remaining > 0) {
            const toRead = Math.min(work.length, remaining);
            const got = readExactSync(fd, work, 0, toRead, curPos);
            if (got !== toRead) return null;
            const slice = got === work.length ? work : work.subarray(0, got);
            if (isText && !ccv3Loc && curPos === dataStart) {
                const nulIdx = slice.indexOf(0);
                if (nulIdx > 0) {
                    const kw = slice.toString('latin1', 0, nulIdx).toLowerCase();
                    if (kw === 'ccv3') {
                        ccv3Loc = { dataStart, length, nulIdx };
                    } else if (!charaLoc && kw === 'chara') {
                        charaLoc = { dataStart, length, nulIdx };
                    }
                }
            }
            crc = updateCrc32(slice, crc);
            if (crc < 0) return null;
            curPos += got;
            remaining -= got;
        }
        if (readExactSync(fd, tailBuf, 0, 4, dataEnd) !== 4) return null;
        if (tailBuf.readUInt32BE(0) !== crc) return null;

        pos = crcEnd;
        if (isIend) {
            ended = true;
            break;
        }
    }

    if (!ended) return null;
    const targetLoc = ccv3Loc || charaLoc;
    if (!targetLoc) return null;
    const valStart = targetLoc.dataStart + targetLoc.nulIdx + 1;
    const valLen = targetLoc.length - (targetLoc.nulIdx + 1);
    if (valLen === 0) return null;
    const payloadBuf = Buffer.allocUnsafe(valLen);
    if (readExactSync(fd, payloadBuf, 0, valLen, valStart) !== valLen) return null;
    if (payloadBuf.indexOf(0) !== -1) return null;
    return Buffer.from(payloadBuf.toString('latin1'), 'base64').toString('utf8');
}

/**
 * Reads character JSON from a PNG file, streaming chunks >= 4 MB with a reusable 256 KB buffer.
 * @param {string} filePath
 * @param {Buffer | null} [scratch]
 * @returns {string | null}
 */
export function readPngCardJson(filePath, scratch = null) {
    let fd;
    try {
        fd = fs.openSync(filePath, 'r');
        const fileSize = fs.fstatSync(fd).size;
        if (fileSize < 8) return null;
        if (fileSize < STREAM_THRESHOLD_BYTES) {
            fs.closeSync(fd);
            fd = undefined;
            return readPngCardJsonFromBuffer(fs.readFileSync(filePath));
        }
        const work = scratch && scratch.length >= 12 ? scratch : Buffer.allocUnsafe(SCRATCH_SIZE);
        return readPngCardJsonStreaming(fd, fileSize, work);
    } finally {
        if (fd !== undefined) {
            try { fs.closeSync(fd); } catch {}
        }
    }
}

if (parentPort && Array.isArray(workerData?.items)) {
    /** @type {Array<{ cacheKey: string, filePath: string }>} */
    const items = workerData.items;
    /** @type {Array<{ cacheKey: string, json: string }>} */
    const out = [];
    const scratch = Buffer.allocUnsafe(SCRATCH_SIZE);
    for (let i = 0; i < items.length; i++) {
        const item = items[i];
        try {
            const json = readPngCardJson(item.filePath, scratch);
            if (typeof json === 'string' && json.length > 0) {
                out.push({ cacheKey: item.cacheKey, json });
            }
        } catch {
            // Leave corrupted/special cards for main thread processCharacter fallback
        }
    }
    parentPort.postMessage(out);
}

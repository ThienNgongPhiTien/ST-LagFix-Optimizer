// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
import zlib from 'node:zlib';
import { Buffer } from 'node:buffer';

const hasNativeCrc32 = typeof zlib.crc32 === 'function';
/** @type {Uint32Array | null} */
let _crcTable = null;
/**
 * @param {Uint8Array} buf
 * @param {number} [prevCrc]
 * @returns {number}
 */
export function fallbackCrc32(buf, prevCrc = 0) {
    if (!_crcTable) {
        _crcTable = new Uint32Array(256);
        for (let n = 0; n < 256; n++) {
            let c = n;
            for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
            _crcTable[n] = c >>> 0;
        }
    }
    let c = (prevCrc ^ 0xFFFFFFFF) >>> 0;
    for (let i = 0; i < buf.length; i++) c = _crcTable[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
}

/**
 * Encodes PNG chunks into a PNG file format buffer.
 * Uses native SIMD-accelerated zlib.crc32 (Node >= 22.2) and Buffer.set memcpy.
 * @param {Array<{ name: string; data: Uint8Array }>} chunks Array of PNG chunks
 * @returns {Buffer} Encoded PNG data
 * @copyright Based on https://github.com/hughsk/png-chunks-encode (MIT)
 */
export default function encode(chunks) {
    let totalSize = 8;

    for (let i = 0; i < chunks.length; i++) {
        totalSize += chunks[i].data.length + 12;
    }

    const output = Buffer.allocUnsafe(totalSize);

    output[0] = 0x89;
    output[1] = 0x50;
    output[2] = 0x4E;
    output[3] = 0x47;
    output[4] = 0x0D;
    output[5] = 0x0A;
    output[6] = 0x1A;
    output[7] = 0x0A;

    let idx = 8;

    for (let i = 0; i < chunks.length; i++) {
        const { name, data } = chunks[i];
        const size = data.length;

        output.writeUInt32BE(size, idx);
        idx += 4;

        const typeStart = idx;
        output[idx++] = name.charCodeAt(0);
        output[idx++] = name.charCodeAt(1);
        output[idx++] = name.charCodeAt(2);
        output[idx++] = name.charCodeAt(3);

        if (size > 0) {
            output.set(data, idx);
            idx += size;
        }

        const crcSlice = output.subarray(typeStart, idx);
        const crc = hasNativeCrc32 ? zlib.crc32(crcSlice) : fallbackCrc32(crcSlice);

        output.writeUInt32BE(crc >>> 0, idx);
        idx += 4;
    }

    return output;
}

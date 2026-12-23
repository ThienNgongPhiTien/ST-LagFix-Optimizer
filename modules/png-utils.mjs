// @ts-check
import fs from 'node:fs';
import zlib from 'node:zlib';
import { Buffer } from 'node:buffer';

const hasNativeCrc32 = typeof zlib.crc32 === 'function';
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);

// Pure-JS IEEE CRC32 fallback for Node < 22.2 (zero npm dependencies)
let crcTable = null;
function jsCrc32(buf) {
    if (!crcTable) {
        crcTable = new Uint32Array(256);
        for (let n = 0; n < 256; n++) {
            let c = n;
            for (let k = 0; k < 8; k++) {
                c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
            }
            crcTable[n] = c >>> 0;
        }
    }
    let c = 0xFFFFFFFF;
    for (let i = 0; i < buf.length; i++) {
        c = crcTable[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
    }
    return (c ^ 0xFFFFFFFF) >>> 0;
}

export function crc32Fast(buf) {
    return hasNativeCrc32 ? (zlib.crc32(buf) >>> 0) : jsCrc32(buf);
}

/**
 * Fast read-only PNG character card metadata extractor.
 * Skips CRC verification for maximum scanning speed across hundreds of large PNGs.
 * Supports V3 (ccv3) with V2 (chara) fallback.
 * @param {Buffer} buf Raw PNG bytes
 * @returns {{ jsonText: string, parsed: object } | null}
 */
export function readCardJsonFast(buf) {
    if (!Buffer.isBuffer(buf) || buf.length < 8 || !buf.subarray(0, 8).equals(PNG_SIGNATURE)) {
        return null;
    }

    let idx = 8;
    let ccv3Payload = null;
    let charaPayload = null;

    while (idx + 12 <= buf.length) {
        const length = buf.readUInt32BE(idx);
        const typeStart = idx + 4;
        const dataStart = idx + 8;
        const dataEnd = dataStart + length;
        const nextIdx = dataEnd + 4;
        if (nextIdx > buf.length) break;

        const name = buf.toString('ascii', typeStart, dataStart);
        if (name === 'tEXt' && length > 5) {
            const chunkData = buf.subarray(dataStart, dataEnd);
            const nulIdx = chunkData.indexOf(0);
            if (nulIdx > 0) {
                const kw = chunkData.toString('latin1', 0, nulIdx).toLowerCase();
                if (kw === 'ccv3') {
                    ccv3Payload = chunkData.toString('latin1', nulIdx + 1);
                    break;
                } else if (kw === 'chara' && !charaPayload) {
                    charaPayload = chunkData.toString('latin1', nulIdx + 1);
                }
            }
        } else if (name === 'IEND') {
            break;
        }
        idx = nextIdx;
    }

    const payload = ccv3Payload || charaPayload;
    if (!payload) return null;

    try {
        const jsonText = Buffer.from(payload, 'base64').toString('utf8');
        const parsed = JSON.parse(jsonText);
        return { jsonText, parsed };
    } catch {
        return null;
    }
}

/**
 * Chunk-seeking PNG card metadata reader that skips IDAT pixel bytes via pread offsets.
 * Reads only 8-byte chunk headers + chara/ccv3 tEXt chunks (halves disk I/O during large library scans).
 * @param {string} filePath Absolute path to PNG file
 * @returns {{ jsonText: string, parsed: object, fileSize: number } | null}
 */
export function readCardJsonFastFromFile(filePath) {
    let fd;
    try {
        fd = fs.openSync(filePath, 'r');
        const st = fs.fstatSync(fd);
        const fileSize = st.size;
        if (fileSize < 16) return null;

        const hdr = Buffer.allocUnsafe(8);
        if (fs.readSync(fd, hdr, 0, 8, 0) !== 8 || !hdr.equals(PNG_SIGNATURE)) {
            return null;
        }

        let pos = 8;
        let ccv3Payload = null;
        let charaPayload = null;
        const kwPeek = Buffer.allocUnsafe(16);

        while (pos + 12 <= fileSize) {
            if (fs.readSync(fd, hdr, 0, 8, pos) !== 8) break;
            const length = hdr.readUInt32BE(0);
            const dataStart = pos + 8;
            const nextPos = dataStart + length + 4;
            if (nextPos > fileSize) break;

            // 'tEXt' = 0x74 0x45 0x58 0x74
            if (hdr[4] === 0x74 && hdr[5] === 0x45 && hdr[6] === 0x58 && hdr[7] === 0x74 && length > 5) {
                const peekLen = Math.min(16, length);
                if (fs.readSync(fd, kwPeek, 0, peekLen, dataStart) === peekLen) {
                    const nulIdx = kwPeek.subarray(0, peekLen).indexOf(0);
                    if (nulIdx > 0) {
                        const kw = kwPeek.toString('latin1', 0, nulIdx).toLowerCase();
                        if (kw === 'ccv3' || (kw === 'chara' && !charaPayload)) {
                            const valStart = dataStart + nulIdx + 1;
                            const valLen = length - (nulIdx + 1);
                            const payloadBuf = Buffer.allocUnsafe(valLen);
                            let got = 0;
                            while (got < valLen) {
                                const n = fs.readSync(fd, payloadBuf, got, valLen - got, valStart + got);
                                if (n <= 0) break;
                                got += n;
                            }
                            if (got === valLen) {
                                const val = payloadBuf.toString('latin1');
                                if (kw === 'ccv3') {
                                    ccv3Payload = val;
                                    break;
                                }
                                charaPayload = val;
                            }
                        }
                    }
                }
            } else if (hdr[4] === 0x49 && hdr[5] === 0x45 && hdr[6] === 0x4E && hdr[7] === 0x44) {
                // 'IEND'
                break;
            }
            pos = nextPos;
        }

        const payload = ccv3Payload || charaPayload;
        if (!payload) return null;

        const jsonText = Buffer.from(payload, 'base64').toString('utf8');
        const parsed = JSON.parse(jsonText);
        return { jsonText, parsed, fileSize };
    } catch {
        return null;
    } finally {
        if (fd !== undefined) {
            try { fs.closeSync(fd); } catch {}
        }
    }
}

/**
 * Async chunk-seeking PNG card metadata reader using fs.promises file handle
 * so large library scans never block the Node.js event loop.
 * @param {string} filePath Absolute path to PNG file
 * @returns {Promise<{ jsonText: string, parsed: object, fileSize: number } | null>}
 */
export async function readCardJsonFastFromFileAsync(filePath) {
    let fh;
    try {
        fh = await fs.promises.open(filePath, 'r');
        const st = await fh.stat();
        const fileSize = st.size;
        if (fileSize < 16) return null;

        const hdr = Buffer.allocUnsafe(8);
        const sigRead = await fh.read(hdr, 0, 8, 0);
        if (sigRead.bytesRead !== 8 || !hdr.equals(PNG_SIGNATURE)) {
            return null;
        }

        let pos = 8;
        let ccv3Payload = null;
        let charaPayload = null;
        const kwPeek = Buffer.allocUnsafe(16);

        while (pos + 12 <= fileSize) {
            const hRead = await fh.read(hdr, 0, 8, pos);
            if (hRead.bytesRead !== 8) break;
            const length = hdr.readUInt32BE(0);
            const dataStart = pos + 8;
            const nextPos = dataStart + length + 4;
            if (nextPos > fileSize) break;

            if (hdr[4] === 0x74 && hdr[5] === 0x45 && hdr[6] === 0x58 && hdr[7] === 0x74 && length > 5) {
                const peekLen = Math.min(16, length);
                const kRead = await fh.read(kwPeek, 0, peekLen, dataStart);
                if (kRead.bytesRead === peekLen) {
                    const nulIdx = kwPeek.subarray(0, peekLen).indexOf(0);
                    if (nulIdx > 0) {
                        const kw = kwPeek.toString('latin1', 0, nulIdx).toLowerCase();
                        if (kw === 'ccv3' || (kw === 'chara' && !charaPayload)) {
                            const valStart = dataStart + nulIdx + 1;
                            const valLen = length - (nulIdx + 1);
                            const payloadBuf = Buffer.allocUnsafe(valLen);
                            let got = 0;
                            while (got < valLen) {
                                const nRead = await fh.read(payloadBuf, got, valLen - got, valStart + got);
                                if (nRead.bytesRead <= 0) break;
                                got += nRead.bytesRead;
                            }
                            if (got === valLen) {
                                const val = payloadBuf.toString('latin1');
                                if (kw === 'ccv3') {
                                    ccv3Payload = val;
                                    break;
                                }
                                charaPayload = val;
                            }
                        }
                    }
                }
            } else if (hdr[4] === 0x49 && hdr[5] === 0x45 && hdr[6] === 0x4E && hdr[7] === 0x44) {
                break;
            }
            pos = nextPos;
        }

        const payload = ccv3Payload || charaPayload;
        if (!payload) return null;

        const jsonText = Buffer.from(payload, 'base64').toString('utf8');
        const parsed = JSON.parse(jsonText);
        return { jsonText, parsed, fileSize };
    } catch {
        return null;
    } finally {
        if (fh !== undefined) {
            try { await fh.close(); } catch {}
        }
    }
}

/**
 * Rewrites chara (V2) and ccv3 (V3) tEXt chunks of a PNG buffer with full CRC32 integrity.
 * @param {Buffer} image Original PNG buffer
 * @param {string} jsonString Serialized character JSON string
 * @returns {Buffer} New PNG buffer
 */
export function writeCardJsonToPng(image, jsonString) {
    if (!Buffer.isBuffer(image) || image.length < 8 || !image.subarray(0, 8).equals(PNG_SIGNATURE)) {
        throw new Error('Invalid PNG header');
    }

    const chunks = [];
    let idx = 8;
    let ended = false;

    while (idx < image.length) {
        if (idx + 8 > image.length) throw new Error('PNG truncated');
        const length = image.readUInt32BE(idx);
        const typeStart = idx + 4;
        const dataStart = idx + 8;
        const dataEnd = dataStart + length;
        const crcEnd = dataEnd + 4;
        if (crcEnd > image.length) throw new Error('PNG chunk truncated');

        const name = image.toString('ascii', typeStart, dataStart);
        const expectedCrc = image.readUInt32BE(dataEnd);
        const actualCrc = crc32Fast(image.subarray(typeStart, dataEnd));
        if (expectedCrc !== actualCrc) {
            throw new Error(`Invalid CRC for chunk ${name}`);
        }

        chunks.push({ name, data: image.subarray(dataStart, dataEnd) });
        idx = crcEnd;
        if (name === 'IEND') {
            ended = true;
            break;
        }
    }

    if (!ended) throw new Error('PNG missing IEND');

    for (let i = chunks.length - 1; i >= 0; i--) {
        if (chunks[i].name === 'tEXt') {
            const nul = chunks[i].data.indexOf(0);
            const kw = nul > 0 ? chunks[i].data.toString('latin1', 0, nul).toLowerCase() : '';
            if (kw === 'chara' || kw === 'ccv3') {
                chunks.splice(i, 1);
            }
        }
    }

    const makeTextChunk = (keyword, content) => {
        const kwBuf = Buffer.from(keyword, 'latin1');
        const contentBuf = Buffer.from(content, 'latin1');
        const out = Buffer.allocUnsafe(kwBuf.length + 1 + contentBuf.length);
        kwBuf.copy(out, 0);
        out[kwBuf.length] = 0;
        contentBuf.copy(out, kwBuf.length + 1);
        return { name: 'tEXt', data: out };
    };

    const base64V2 = Buffer.from(jsonString, 'utf8').toString('base64');
    chunks.splice(-1, 0, makeTextChunk('chara', base64V2));

    try {
        const v3Obj = JSON.parse(jsonString);
        v3Obj.spec = 'chara_card_v3';
        v3Obj.spec_version = '3.0';
        const base64V3 = Buffer.from(JSON.stringify(v3Obj), 'utf8').toString('base64');
        chunks.splice(-1, 0, makeTextChunk('ccv3', base64V3));
    } catch {
        // Ignore if not valid JSON
    }

    let totalSize = 8;
    for (let i = 0; i < chunks.length; i++) {
        totalSize += chunks[i].data.length + 12;
    }

    const output = Buffer.allocUnsafe(totalSize);
    PNG_SIGNATURE.copy(output, 0);
    let outIdx = 8;

    for (let i = 0; i < chunks.length; i++) {
        const { name, data } = chunks[i];
        const size = data.length;
        output.writeUInt32BE(size, outIdx);
        outIdx += 4;
        const typeStart = outIdx;
        output[outIdx++] = name.charCodeAt(0);
        output[outIdx++] = name.charCodeAt(1);
        output[outIdx++] = name.charCodeAt(2);
        output[outIdx++] = name.charCodeAt(3);
        if (size > 0) {
            output.set(data, outIdx);
            outIdx += size;
        }
        const crc = crc32Fast(output.subarray(typeStart, outIdx));
        output.writeUInt32BE(crc >>> 0, outIdx);
        outIdx += 4;
    }

    return output;
}

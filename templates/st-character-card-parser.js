// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
import fs from 'node:fs';
import zlib from 'node:zlib';
import { Buffer } from 'node:buffer';

// @ts-ignore Deployed at src/character-card-parser.js alongside src/png/encode.js
import encode, { fallbackCrc32 } from './png/encode.js';

const hasNativeCrc32 = typeof zlib.crc32 === 'function';
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
const STREAM_THRESHOLD_BYTES = 4 * 1024 * 1024;
const SCRATCH_SIZE = 256 * 1024;

/**
 * @param {Uint8Array} slice
 * @param {number} prevCrc
 * @returns {number}
 */
function updateCrc32(slice, prevCrc) {
    return hasNativeCrc32 ? (zlib.crc32(slice, prevCrc) >>> 0) : (fallbackCrc32(slice, prevCrc) >>> 0);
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
 * @param {string | URL} cardUrl
 * @returns {string}
 */
function readPngFileStreaming(cardUrl) {
    let fd;
    try {
        fd = fs.openSync(cardUrl, 'r');
        const fileSize = fs.fstatSync(fd).size;
        if (fileSize < STREAM_THRESHOLD_BYTES) {
            fs.closeSync(fd);
            fd = undefined;
            return read(fs.readFileSync(cardUrl));
        }

        const work = Buffer.allocUnsafe(SCRATCH_SIZE);
        const hdr = work.subarray(0, 8);
        if (readExactSync(fd, hdr, 0, 8, 0) !== 8 || !hdr.equals(PNG_SIGNATURE)) {
            throw new Error('Invalid .png file header');
        }

        let pos = 8;
        let ended = false;
        let firstChunk = true;
        let hasAnyText = false;
        /** @type {{ dataStart: number, length: number, nulIdx: number } | null} */
        let ccv3Loc = null;
        /** @type {{ dataStart: number, length: number, nulIdx: number } | null} */
        let charaLoc = null;
        const tailBuf = Buffer.allocUnsafe(4);

        while (pos < fileSize) {
            if (pos + 8 > fileSize) {
                throw new Error('PNG ended prematurely, missing chunk header');
            }
            if (readExactSync(fd, hdr, 0, 8, pos) !== 8) {
                throw new Error('PNG ended prematurely, missing chunk header');
            }
            const length = hdr.readUInt32BE(0);
            const name = hdr.toString('ascii', 4, 8);
            const dataStart = pos + 8;
            const dataEnd = dataStart + length;
            const crcEnd = dataEnd + 4;
            if (crcEnd > fileSize) {
                throw new Error('PNG ended prematurely, missing chunk data');
            }

            if (firstChunk) {
                if (name !== 'IHDR') {
                    throw new Error('IHDR header missing');
                }
                firstChunk = false;
            }

            let crc = updateCrc32(hdr.subarray(4, 8), 0);
            const isText = name === 'tEXt';
            if (isText) hasAnyText = true;

            let remaining = length;
            let curPos = dataStart;
            while (remaining > 0) {
                const toRead = Math.min(work.length, remaining);
                const got = readExactSync(fd, work, 0, toRead, curPos);
                if (got !== toRead) {
                    throw new Error('PNG ended prematurely, missing chunk data');
                }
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
                curPos += got;
                remaining -= got;
            }
            if (readExactSync(fd, tailBuf, 0, 4, dataEnd) !== 4) {
                throw new Error('PNG ended prematurely, missing chunk data');
            }
            if (tailBuf.readUInt32BE(0) !== crc) {
                throw new Error(`CRC for "${name}" header is invalid, file is likely corrupted`);
            }

            pos = crcEnd;
            if (name === 'IEND') {
                ended = true;
                break;
            }
        }

        if (!ended) {
            throw new Error('.png file ended prematurely: no IEND header was found');
        }
        if (!hasAnyText) {
            console.error('PNG metadata does not contain any text chunks.');
            throw new Error('No PNG metadata.');
        }

        const targetLoc = ccv3Loc || charaLoc;
        if (targetLoc) {
            const valStart = targetLoc.dataStart + targetLoc.nulIdx + 1;
            const valLen = targetLoc.length - (targetLoc.nulIdx + 1);
            if (valLen === 0) return '';
            const payloadBuf = Buffer.allocUnsafe(valLen);
            if (readExactSync(fd, payloadBuf, 0, valLen, valStart) !== valLen) {
                throw new Error('PNG ended prematurely, missing chunk data');
            }
            if (payloadBuf.indexOf(0) !== -1) {
                throw new Error('Invalid NULL character found. 0x00 character is not permitted in tEXt content');
            }
            return Buffer.from(payloadBuf.toString('latin1'), 'base64').toString('utf8');
        }

        console.error('PNG metadata does not contain any character data.');
        throw new Error('No PNG metadata.');
    } finally {
        if (fd !== undefined) {
            try { fs.closeSync(fd); } catch {}
        }
    }
}

/**
 * Extracts PNG chunks with zero-copy Buffer slices and native SIMD CRC32 verification.
 * @param {Buffer|Uint8Array} image PNG image bytes
 * @returns {Array<{ name: string; data: Buffer }>} Extracted chunks
 */
function extractChunksFast(image) {
    const buf = Buffer.isBuffer(image)
        ? image
        : Buffer.from(image.buffer, image.byteOffset, image.byteLength);

    if (buf.length < 8 || !buf.subarray(0, 8).equals(PNG_SIGNATURE)) {
        throw new Error('Invalid .png file header');
    }

    /** @type {Array<{ name: string; data: Buffer }>} */
    const chunks = [];
    let idx = 8;
    let ended = false;

    while (idx < buf.length) {
        if (idx + 8 > buf.length) {
            throw new Error('PNG ended prematurely, missing chunk header');
        }
        const length = buf.readUInt32BE(idx);
        const typeStart = idx + 4;
        const dataStart = idx + 8;
        const dataEnd = dataStart + length;
        const crcEnd = dataEnd + 4;

        if (crcEnd > buf.length) {
            throw new Error('PNG ended prematurely, missing chunk data');
        }

        const name = buf.toString('ascii', typeStart, dataStart);
        if (chunks.length === 0 && name !== 'IHDR') {
            throw new Error('IHDR header missing');
        }

        const expectedCrc = buf.readUInt32BE(dataEnd);
        const crcSlice = buf.subarray(typeStart, dataEnd);
        const actualCrc = hasNativeCrc32 ? (zlib.crc32(crcSlice) >>> 0) : fallbackCrc32(crcSlice);

        if (expectedCrc !== actualCrc) {
            throw new Error(`CRC for "${name}" header is invalid, file is likely corrupted`);
        }

        chunks.push({ name, data: buf.subarray(dataStart, dataEnd) });
        idx = crcEnd;

        if (name === 'IEND') {
            ended = true;
            break;
        }
    }

    if (!ended) {
        throw new Error('.png file ended prematurely: no IEND header was found');
    }

    return chunks;
}

/**
 * @param {Buffer} chunkData
 * @returns {string}
 */
function getTextChunkKeyword(chunkData) {
    const nulIdx = chunkData.indexOf(0);
    if (nulIdx === -1) return '';
    return chunkData.toString('latin1', 0, nulIdx);
}

/**
 * @param {Buffer} chunkData
 * @returns {string}
 */
function decodeTextChunkValue(chunkData) {
    const nulIdx = chunkData.indexOf(0);
    if (nulIdx === -1) return '';
    if (chunkData.indexOf(0, nulIdx + 1) !== -1) {
        throw new Error('Invalid NULL character found. 0x00 character is not permitted in tEXt content');
    }
    return chunkData.toString('latin1', nulIdx + 1);
}

/**
 * @param {string} keyword
 * @param {string} content
 * @returns {{ name: string; data: Buffer }}
 */
function encodeTextChunkFast(keyword, content) {
    const kwBuf = Buffer.from(keyword, 'latin1');
    const contentBuf = Buffer.from(content, 'latin1');
    const out = Buffer.allocUnsafe(kwBuf.length + 1 + contentBuf.length);
    kwBuf.copy(out, 0);
    out[kwBuf.length] = 0;
    contentBuf.copy(out, kwBuf.length + 1);
    return { name: 'tEXt', data: out };
}

/**
 * @param {Buffer | Uint8Array} image
 * @param {string} data
 * @returns {Buffer}
 */
export const write = (image, data) => {
    const chunks = extractChunksFast(image);

    for (let i = chunks.length - 1; i >= 0; i--) {
        if (chunks[i].name === 'tEXt') {
            const kw = getTextChunkKeyword(chunks[i].data).toLowerCase();
            if (kw === 'chara' || kw === 'ccv3') {
                chunks.splice(i, 1);
            }
        }
    }

    const base64EncodedData = Buffer.from(data, 'utf8').toString('base64');
    chunks.splice(-1, 0, encodeTextChunkFast('chara', base64EncodedData));

    try {
        const v3Data = JSON.parse(data);
        v3Data.spec = 'chara_card_v3';
        v3Data.spec_version = '3.0';

        const base64EncodedV3Data = Buffer.from(JSON.stringify(v3Data), 'utf8').toString('base64');
        chunks.splice(-1, 0, encodeTextChunkFast('ccv3', base64EncodedV3Data));
    } catch (error) {
        // Ignore errors when adding v3 chunk
    }

    return encode(chunks);
};

/**
 * @param {Buffer | Uint8Array} image
 * @returns {string}
 */
export const read = (image) => {
    const chunks = extractChunksFast(image);
    const textChunks = chunks.filter((chunk) => chunk.name === 'tEXt');

    if (textChunks.length === 0) {
        console.error('PNG metadata does not contain any text chunks.');
        throw new Error('No PNG metadata.');
    }

    /** @type {{ name: string; data: Buffer } | null} */
    let ccv3Chunk = null;
    /** @type {{ name: string; data: Buffer } | null} */
    let charaChunk = null;

    for (const chunk of textChunks) {
        const kw = getTextChunkKeyword(chunk.data).toLowerCase();
        if (!ccv3Chunk && kw === 'ccv3') {
            ccv3Chunk = chunk;
            break;
        }
        if (!charaChunk && kw === 'chara') {
            charaChunk = chunk;
        }
    }

    const targetChunk = ccv3Chunk || charaChunk;
    if (targetChunk) {
        return Buffer.from(decodeTextChunkValue(targetChunk.data), 'base64').toString('utf8');
    }

    console.error('PNG metadata does not contain any character data.');
    throw new Error('No PNG metadata.');
};

/**
 * @param {string | URL} cardUrl
 * @param {string} [format]
 * @returns {Promise<string>}
 */
export const parse = async (cardUrl, format) => {
    let fileFormat = format === undefined ? 'png' : format;

    switch (fileFormat) {
        case 'png': {
            return readPngFileStreaming(cardUrl);
        }
    }

    throw new Error('Unsupported format');
};

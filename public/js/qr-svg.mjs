/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
// @ts-check

/**
 * @typedef {{
 *   version: number,
 *   size: number,
 *   maxBytes: number,
 *   dataCodewords: number,
 *   ecPerBlock: number,
 *   blocks: number,
 *   alignCenter: number | null,
 * }} QrVersionSpec
 */

/** @type {readonly QrVersionSpec[]} */
const VERSION_SPECS = Object.freeze([
    { version: 1, size: 21, maxBytes: 14, dataCodewords: 16, ecPerBlock: 10, blocks: 1, alignCenter: null },
    { version: 2, size: 25, maxBytes: 26, dataCodewords: 28, ecPerBlock: 16, blocks: 1, alignCenter: 18 },
    { version: 3, size: 29, maxBytes: 42, dataCodewords: 44, ecPerBlock: 26, blocks: 1, alignCenter: 22 },
    { version: 4, size: 33, maxBytes: 62, dataCodewords: 64, ecPerBlock: 18, blocks: 2, alignCenter: 26 },
]);

const MAX_BYTES = 62;

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
{
    let x = 1;
    for (let i = 0; i < 255; i++) {
        GF_EXP[i] = x;
        GF_LOG[x] = i;
        x <<= 1;
        if (x & 0x100) x ^= 0x11d;
    }
    for (let i = 255; i < 512; i++) {
        GF_EXP[i] = GF_EXP[i - 255];
    }
}

/** @type {Map<number, Uint8Array>} */
const rsGenCache = new Map();

/**
 * @param {number} a
 * @param {number} b
 * @returns {number}
 */
function gfMul(a, b) {
    if (a === 0 || b === 0) return 0;
    return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

/**
 * @param {number} degree
 * @returns {Uint8Array}
 */
function getRsGenerator(degree) {
    const cached = rsGenCache.get(degree);
    if (cached) return cached;
    let poly = new Uint8Array([1]);
    for (let i = 0; i < degree; i++) {
        const next = new Uint8Array(poly.length + 1);
        const root = GF_EXP[i];
        for (let j = 0; j < poly.length; j++) {
            next[j] ^= poly[j];
            next[j + 1] ^= gfMul(poly[j], root);
        }
        poly = next;
    }
    rsGenCache.set(degree, poly);
    return poly;
}

/**
 * @param {Uint8Array} data
 * @param {number} ecCount
 * @returns {Uint8Array}
 */
function computeRsRemainder(data, ecCount) {
    const gen = getRsGenerator(ecCount);
    const rem = new Uint8Array(ecCount);
    for (let i = 0; i < data.length; i++) {
        const factor = data[i] ^ rem[0];
        for (let j = 0; j < ecCount - 1; j++) {
            rem[j] = rem[j + 1];
        }
        rem[ecCount - 1] = 0;
        if (factor !== 0) {
            for (let j = 0; j < ecCount; j++) {
                rem[j] ^= gfMul(gen[j + 1], factor);
            }
        }
    }
    return rem;
}

/**
 * @param {Uint8Array} payload
 * @param {QrVersionSpec} spec
 * @returns {Uint8Array}
 */
function buildInterleavedCodewords(payload, spec) {
    const totalDataBits = spec.dataCodewords * 8;
    /** @type {number[]} */
    const bits = [];

    /**
     * @param {number} value
     * @param {number} count
     */
    const pushBits = (value, count) => {
        for (let i = count - 1; i >= 0; i--) {
            bits.push((value >>> i) & 1);
        }
    };

    // Byte mode indicator (0100) + 8-bit character count (Versions 1-9)
    pushBits(0b0100, 4);
    pushBits(payload.length, 8);
    for (let i = 0; i < payload.length; i++) {
        pushBits(payload[i], 8);
    }

    const terminatorLen = Math.min(4, totalDataBits - bits.length);
    for (let i = 0; i < terminatorLen; i++) bits.push(0);
    while (bits.length % 8 !== 0) bits.push(0);

    const dataCodewords = new Uint8Array(spec.dataCodewords);
    const byteCount = bits.length / 8;
    for (let i = 0; i < byteCount; i++) {
        let byte = 0;
        for (let b = 0; b < 8; b++) {
            byte = (byte << 1) | bits[i * 8 + b];
        }
        dataCodewords[i] = byte;
    }

    let padToggle = 0;
    for (let i = byteCount; i < spec.dataCodewords; i++) {
        dataCodewords[i] = padToggle === 0 ? 0xec : 0x11;
        padToggle ^= 1;
    }

    const dataPerBlock = spec.dataCodewords / spec.blocks;
    /** @type {Uint8Array[]} */
    const dataBlocks = [];
    /** @type {Uint8Array[]} */
    const ecBlocks = [];
    for (let b = 0; b < spec.blocks; b++) {
        const slice = dataCodewords.subarray(b * dataPerBlock, (b + 1) * dataPerBlock);
        dataBlocks.push(slice);
        ecBlocks.push(computeRsRemainder(slice, spec.ecPerBlock));
    }

    const out = new Uint8Array(spec.dataCodewords + spec.blocks * spec.ecPerBlock);
    let pos = 0;
    for (let i = 0; i < dataPerBlock; i++) {
        for (let b = 0; b < spec.blocks; b++) {
            out[pos++] = dataBlocks[b][i];
        }
    }
    for (let i = 0; i < spec.ecPerBlock; i++) {
        for (let b = 0; b < spec.blocks; b++) {
            out[pos++] = ecBlocks[b][i];
        }
    }
    return out;
}

/**
 * @param {number} mask
 * @returns {number}
 */
function encodeFormatBitsM(mask) {
    // Error Correction Level M indicator is 0b00, followed by 3-bit mask ID
    const data = mask & 7;
    let rem = data << 10;
    for (let bit = 14; bit >= 10; bit--) {
        if ((rem >>> bit) & 1) {
            rem ^= 0x537 << (bit - 10);
        }
    }
    return ((data << 10) | rem) ^ 0x5412;
}

/**
 * @param {number} size
 * @returns {{ strip1: Array<[number, number]>, strip2: Array<[number, number]> }}
 */
function getFormatStripCoords(size) {
    /** @type {Array<[number, number]>} */
    const strip1 = [
        [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
        [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8],
    ];
    /** @type {Array<[number, number]>} */
    const strip2 = [
        [size - 1, 8], [size - 2, 8], [size - 3, 8], [size - 4, 8], [size - 5, 8], [size - 6, 8], [size - 7, 8],
        [8, size - 8], [8, size - 7], [8, size - 6], [8, size - 5], [8, size - 4], [8, size - 3], [8, size - 2], [8, size - 1],
    ];
    return { strip1, strip2 };
}

/**
 * @param {Uint8Array} modules
 * @param {number} size
 * @param {number} mask
 * @param {{ strip1: Array<[number, number]>, strip2: Array<[number, number]> }} strips
 */
function writeFormatStrips(modules, size, mask, strips) {
    const fmt = encodeFormatBitsM(mask);
    for (let i = 0; i < 15; i++) {
        const bit = (fmt >>> (14 - i)) & 1;
        const [r1, c1] = strips.strip1[i];
        const [r2, c2] = strips.strip2[i];
        modules[r1 * size + c1] = bit;
        modules[r2 * size + c2] = bit;
    }
}

/**
 * @param {number} mask
 * @param {number} r
 * @param {number} c
 * @returns {boolean}
 */
function shouldMaskInvert(mask, r, c) {
    switch (mask) {
        case 0: return (r + c) % 2 === 0;
        case 1: return r % 2 === 0;
        case 2: return c % 3 === 0;
        case 3: return (r + c) % 3 === 0;
        case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
        case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
        case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
        case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
        default: return false;
    }
}

/**
 * @param {Uint8Array} modules
 * @param {number} size
 * @returns {number}
 */
function computePenaltyScore(modules, size) {
    let penalty = 0;

    // Rule 1: adjacent same-color runs of length >= 5 in rows and columns
    for (let r = 0; r < size; r++) {
        let runColor = modules[r * size];
        let runLen = 1;
        for (let c = 1; c < size; c++) {
            const color = modules[r * size + c];
            if (color === runColor) {
                runLen++;
            } else {
                if (runLen >= 5) penalty += runLen - 2;
                runColor = color;
                runLen = 1;
            }
        }
        if (runLen >= 5) penalty += runLen - 2;
    }

    for (let c = 0; c < size; c++) {
        let runColor = modules[c];
        let runLen = 1;
        for (let r = 1; r < size; r++) {
            const color = modules[r * size + c];
            if (color === runColor) {
                runLen++;
            } else {
                if (runLen >= 5) penalty += runLen - 2;
                runColor = color;
                runLen = 1;
            }
        }
        if (runLen >= 5) penalty += runLen - 2;
    }

    // Rule 2: 2x2 blocks of identical color
    for (let r = 0; r < size - 1; r++) {
        const rowOff = r * size;
        const nextOff = (r + 1) * size;
        for (let c = 0; c < size - 1; c++) {
            const color = modules[rowOff + c];
            if (
                color === modules[rowOff + c + 1]
                && color === modules[nextOff + c]
                && color === modules[nextOff + c + 1]
            ) {
                penalty += 3;
            }
        }
    }

    // Rule 3: finder-like 1:1:3:1:1 patterns flanked by 4 light modules
    for (let r = 0; r < size; r++) {
        const off = r * size;
        for (let c = 0; c <= size - 11; c++) {
            const pA = modules[off + c] === 1
                && modules[off + c + 1] === 0
                && modules[off + c + 2] === 1
                && modules[off + c + 3] === 1
                && modules[off + c + 4] === 1
                && modules[off + c + 5] === 0
                && modules[off + c + 6] === 1
                && modules[off + c + 7] === 0
                && modules[off + c + 8] === 0
                && modules[off + c + 9] === 0
                && modules[off + c + 10] === 0;
            const pB = modules[off + c] === 0
                && modules[off + c + 1] === 0
                && modules[off + c + 2] === 0
                && modules[off + c + 3] === 0
                && modules[off + c + 4] === 1
                && modules[off + c + 5] === 0
                && modules[off + c + 6] === 1
                && modules[off + c + 7] === 1
                && modules[off + c + 8] === 1
                && modules[off + c + 9] === 0
                && modules[off + c + 10] === 1;
            if (pA || pB) penalty += 40;
        }
    }

    for (let c = 0; c < size; c++) {
        for (let r = 0; r <= size - 11; r++) {
            const pA = modules[r * size + c] === 1
                && modules[(r + 1) * size + c] === 0
                && modules[(r + 2) * size + c] === 1
                && modules[(r + 3) * size + c] === 1
                && modules[(r + 4) * size + c] === 1
                && modules[(r + 5) * size + c] === 0
                && modules[(r + 6) * size + c] === 1
                && modules[(r + 7) * size + c] === 0
                && modules[(r + 8) * size + c] === 0
                && modules[(r + 9) * size + c] === 0
                && modules[(r + 10) * size + c] === 0;
            const pB = modules[r * size + c] === 0
                && modules[(r + 1) * size + c] === 0
                && modules[(r + 2) * size + c] === 0
                && modules[(r + 3) * size + c] === 0
                && modules[(r + 4) * size + c] === 1
                && modules[(r + 5) * size + c] === 0
                && modules[(r + 6) * size + c] === 1
                && modules[(r + 7) * size + c] === 1
                && modules[(r + 8) * size + c] === 1
                && modules[(r + 9) * size + c] === 0
                && modules[(r + 10) * size + c] === 1;
            if (pA || pB) penalty += 40;
        }
    }

    // Rule 4: dark/light ratio deviation from 50% in 5% increments
    let darkCount = 0;
    for (let i = 0; i < modules.length; i++) {
        darkCount += modules[i];
    }
    const total = modules.length;
    const diff = Math.abs(darkCount * 20 - total * 10);
    const k = diff === 0 ? 0 : Math.floor((diff - 1) / total);
    penalty += k * 10;

    return penalty;
}

/**
 * Encodes UTF-8 text into a standard ISO/IEC 18004 QR matrix (Byte mode, EC Level M, Versions 1-4).
 * @param {string} text
 * @returns {{ version: number, size: number, mask: number, modules: Uint8Array }}
 */
export function encodeQrMatrix(text) {
    const normalized = text == null ? '' : String(text);
    const payload = new TextEncoder().encode(normalized);
    if (payload.length === 0) {
        throw new RangeError('QR payload must not be empty.');
    }
    if (payload.length > MAX_BYTES) {
        throw new RangeError(`QR payload exceeds maximum length (${payload.length} bytes; max ${MAX_BYTES} bytes for Version 4-M).`);
    }

    const spec = VERSION_SPECS.find((entry) => payload.length <= entry.maxBytes);
    if (!spec) {
        throw new RangeError(`QR payload exceeds supported Version 1-4 capacity (${payload.length} bytes).`);
    }

    const { size, version, alignCenter } = spec;
    const codewords = buildInterleavedCodewords(payload, spec);
    const baseModules = new Uint8Array(size * size);
    const isFunction = new Uint8Array(size * size);

    /**
     * @param {number} r
     * @param {number} c
     * @param {number} dark
     */
    const setFn = (r, c, dark) => {
        const idx = r * size + c;
        baseModules[idx] = dark;
        isFunction[idx] = 1;
    };

    // Finder patterns (7x7) + 1-module white separators at TL, TR, BL
    const finderOrigins = [
        [0, 0],
        [0, size - 7],
        [size - 7, 0],
    ];
    for (const [tr, tc] of finderOrigins) {
        for (let dr = -1; dr <= 7; dr++) {
            for (let dc = -1; dc <= 7; dc++) {
                const r = tr + dr;
                const c = tc + dc;
                if (r < 0 || r >= size || c < 0 || c >= size) continue;
                let dark = 0;
                if (dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6) {
                    const border = dr === 0 || dr === 6 || dc === 0 || dc === 6;
                    const inner = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
                    dark = (border || inner) ? 1 : 0;
                }
                setFn(r, c, dark);
            }
        }
    }

    // Timing patterns on row 6 and column 6
    for (let i = 8; i <= size - 9; i++) {
        const dark = i % 2 === 0 ? 1 : 0;
        setFn(6, i, dark);
        setFn(i, 6, dark);
    }

    // Alignment pattern (5x5) for Versions 2-4
    if (alignCenter !== null) {
        for (let dr = -2; dr <= 2; dr++) {
            for (let dc = -2; dc <= 2; dc++) {
                const dist = Math.max(Math.abs(dr), Math.abs(dc));
                setFn(alignCenter + dr, alignCenter + dc, (dist === 2 || dist === 0) ? 1 : 0);
            }
        }
    }

    // Fixed dark module
    setFn(4 * version + 9, 8, 1);

    // Reserve both format strips before zigzag data placement
    const strips = getFormatStripCoords(size);
    for (let i = 0; i < 15; i++) {
        const [r1, c1] = strips.strip1[i];
        const [r2, c2] = strips.strip2[i];
        setFn(r1, c1, 0);
        setFn(r2, c2, 0);
    }

    // Zigzag placement of interleaved codewords + zero remainder bits
    const totalBits = codewords.length * 8;
    let bitIdx = 0;
    let upward = true;
    for (let rightCol = size - 1; rightCol >= 1; rightCol -= 2) {
        if (rightCol === 6) rightCol = 5;
        for (let step = 0; step < size; step++) {
            const r = upward ? (size - 1 - step) : step;
            for (let dx = 0; dx < 2; dx++) {
                const c = rightCol - dx;
                const idx = r * size + c;
                if (isFunction[idx]) continue;
                let bit = 0;
                if (bitIdx < totalBits) {
                    bit = (codewords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1;
                }
                baseModules[idx] = bit;
                bitIdx++;
            }
        }
        upward = !upward;
    }

    // Evaluate all 8 mask patterns and pick the lowest ISO penalty score
    let bestMask = 0;
    let bestPenalty = Infinity;
    /** @type {Uint8Array} */
    let bestModules = baseModules;

    for (let mask = 0; mask < 8; mask++) {
        const candidate = baseModules.slice();
        for (let r = 0; r < size; r++) {
            const rowOff = r * size;
            for (let c = 0; c < size; c++) {
                const idx = rowOff + c;
                if (!isFunction[idx] && shouldMaskInvert(mask, r, c)) {
                    candidate[idx] ^= 1;
                }
            }
        }
        writeFormatStrips(candidate, size, mask, strips);
        const penalty = computePenaltyScore(candidate, size);
        if (penalty < bestPenalty) {
            bestPenalty = penalty;
            bestMask = mask;
            bestModules = candidate;
        }
    }

    return {
        version,
        size,
        mask: bestMask,
        modules: bestModules,
    };
}

/**
 * @param {unknown} value
 * @returns {string}
 */
function escapeXmlAttr(value) {
    return String(value ?? '').replace(/[&<>"']/g, (ch) => {
        if (ch === '&') return '&amp;';
        if (ch === '<') return '&lt;';
        if (ch === '>') return '&gt;';
        if (ch === '"') return '&quot;';
        return '&#39;';
    });
}

/**
 * Renders a crisp, quiet-zone-padded SVG QR code with safe XML attribute escaping.
 * @param {string} text
 * @param {{ quietZone?: number, darkColor?: string, lightColor?: string, ariaLabel?: string }} [opts]
 * @returns {string}
 */
export function renderQrSvg(text, opts = {}) {
    const safeOpts = opts || {};
    const { size, modules } = encodeQrMatrix(text);
    const quietZone = (typeof safeOpts.quietZone === 'number' && Number.isInteger(safeOpts.quietZone) && safeOpts.quietZone >= 0)
        ? safeOpts.quietZone
        : 4;
    const darkColor = escapeXmlAttr(safeOpts.darkColor || '#0b1020');
    const lightColor = escapeXmlAttr(safeOpts.lightColor || '#ffffff');
    const ariaLabel = escapeXmlAttr(safeOpts.ariaLabel || 'QR code');
    const viewSize = size + quietZone * 2;

    /** @type {string[]} */
    const segments = [];
    for (let r = 0; r < size; r++) {
        const rowOff = r * size;
        let c = 0;
        while (c < size) {
            if (modules[rowOff + c] === 0) {
                c++;
                continue;
            }
            const start = c;
            while (c < size && modules[rowOff + c] === 1) c++;
            const runLen = c - start;
            segments.push(`M${start + quietZone} ${r + quietZone}h${runLen}v1h-${runLen}z`);
        }
    }

    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${viewSize} ${viewSize}" role="img" aria-label="${ariaLabel}" shape-rendering="crispEdges"><rect width="${viewSize}" height="${viewSize}" fill="${lightColor}"/><path fill="${darkColor}" d="${segments.join('')}"/></svg>`;
}

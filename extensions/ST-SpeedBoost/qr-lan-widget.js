/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
// @ts-check

export const LAN_INFO_ENDPOINT = '/api/plugins/st-lagfix-server/lan-info';
export const LITE_COMPANION_ENDPOINT = '/api/plugins/st-lagfix-server/lite';

/**
 * @typedef {{
 *   version: number,
 *   size: number,
 *   maxBytes: number,
 *   dataCodewords: number,
 *   ecPerBlock: number,
 *   blocks: number,
 *   alignCenter: number | null,
 * }} CompactQrVersionSpec
 */

/** @type {readonly CompactQrVersionSpec[]} */
const VERSION_SPECS = Object.freeze([
    { version: 1, size: 21, maxBytes: 14, dataCodewords: 16, ecPerBlock: 10, blocks: 1, alignCenter: null },
    { version: 2, size: 25, maxBytes: 26, dataCodewords: 28, ecPerBlock: 16, blocks: 1, alignCenter: 18 },
    { version: 3, size: 29, maxBytes: 42, dataCodewords: 44, ecPerBlock: 26, blocks: 1, alignCenter: 22 },
    { version: 4, size: 33, maxBytes: 62, dataCodewords: 64, ecPerBlock: 18, blocks: 2, alignCenter: 26 },
    { version: 5, size: 37, maxBytes: 84, dataCodewords: 86, ecPerBlock: 24, blocks: 2, alignCenter: 30 },
    { version: 6, size: 41, maxBytes: 106, dataCodewords: 108, ecPerBlock: 16, blocks: 4, alignCenter: 34 },
]);

export const MAX_QR_BYTES = 106;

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
 * Checks whether a browser hostname is strictly local PC loopback (`127.0.0.1`, `localhost`, `::1`, `[::1]`).
 * @param {string | null | undefined} hostname
 * @returns {boolean}
 */
export function isLoopbackHost(hostname) {
    const clean = String(hostname ?? '').trim().toLowerCase().replace(/^\[(.*)\]$/, '$1').replace(/\.+$/, '');
    if (!clean) return false;
    return clean === '127.0.0.1'
        || clean === 'localhost'
        || clean === '::1'
        || clean.endsWith('.localhost');
}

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
 * @param {CompactQrVersionSpec} spec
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
 * Encodes UTF-8 text into a standard ISO/IEC 18004 QR matrix (Byte mode, EC Level M, Versions 1-6).
 * @param {string} text
 * @returns {{ version: number, size: number, mask: number, modules: Uint8Array }}
 */
export function encodeCompactQrMatrix(text) {
    const normalized = text == null ? '' : String(text);
    const payload = new TextEncoder().encode(normalized);
    if (payload.length === 0) {
        throw new RangeError('QR payload must not be empty.');
    }
    if (payload.length > MAX_QR_BYTES) {
        throw new RangeError(`QR payload exceeds maximum length (${payload.length} bytes; max ${MAX_QR_BYTES} bytes for Version 6-M).`);
    }

    const spec = VERSION_SPECS.find((entry) => payload.length <= entry.maxBytes);
    if (!spec) {
        throw new RangeError(`QR payload exceeds supported Version 1-6 capacity (${payload.length} bytes).`);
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

    for (let i = 8; i <= size - 9; i++) {
        const dark = i % 2 === 0 ? 1 : 0;
        setFn(6, i, dark);
        setFn(i, 6, dark);
    }

    if (alignCenter !== null) {
        for (let dr = -2; dr <= 2; dr++) {
            for (let dc = -2; dc <= 2; dc++) {
                const dist = Math.max(Math.abs(dr), Math.abs(dc));
                setFn(alignCenter + dr, alignCenter + dc, (dist === 2 || dist === 0) ? 1 : 0);
            }
        }
    }

    setFn(4 * version + 9, 8, 1);

    const strips = getFormatStripCoords(size);
    for (let i = 0; i < 15; i++) {
        const [r1, c1] = strips.strip1[i];
        const [r2, c2] = strips.strip2[i];
        setFn(r1, c1, 0);
        setFn(r2, c2, 0);
    }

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
export function renderCompactQrSvg(text, opts = {}) {
    const safeOpts = opts || {};
    const { size, modules } = encodeCompactQrMatrix(text);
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

/**
 * @param {string} text
 * @param {any} doc
 * @param {any} nav
 * @returns {Promise<boolean>}
 */
async function copyUrlSafe(text, doc, nav) {
    try {
        if (nav?.clipboard?.writeText) {
            await nav.clipboard.writeText(text);
            return true;
        }
    } catch {}
    if (!doc || typeof doc.createElement !== 'function' || !doc.body) return false;
    const ta = doc.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', 'true');
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    ta.style.top = '0';
    ta.style.opacity = '0';
    doc.body.appendChild(ta);
    try {
        ta.select();
        return Boolean(doc.execCommand?.('copy'));
    } catch {
        return false;
    } finally {
        ta.remove();
    }
}

/**
 * @typedef {{
 *   name: string,
 *   address: string,
 *   subnetCidr: string,
 *   url: string,
 *   isVirtual: boolean,
 *   tag: string,
 * }} LanInfoUrlEntry
 */

/**
 * Builds the Lite Companion QR URL placing pairToken strictly in the URL fragment (`#t=`), never query string.
 * @param {string} baseUrl
 * @param {string} pairToken
 * @returns {string}
 */
export function buildLiteCompanionQrUrl(baseUrl, pairToken) {
    const cleanBase = String(baseUrl ?? '').trim().split(/[?#]/)[0].replace(/\/+$/, '');
    if (!cleanBase) return '';
    const cleanToken = String(pairToken ?? '').trim();
    if (!cleanToken) return `${cleanBase}${LITE_COMPANION_ENDPOINT}`;
    return `${cleanBase}${LITE_COMPANION_ENDPOINT}#t=${encodeURIComponent(cleanToken)}`;
}

/**
 * @param {LanInfoUrlEntry} entry
 * @returns {string}
 */
function formatNicOptionLabel(entry) {
    const name = String(entry.name || 'Adapter');
    const address = String(entry.address || '');
    const tag = String(entry.tag || '').trim();
    if (entry.isVirtual) {
        const extra = tag && !/^vpn\s*\/\s*ảo$/i.test(tag) ? ` • ${tag}` : '';
        return `${name} — ${address} [Ảo / VPN${extra}]`;
    }
    return tag ? `${name} — ${address} [${tag}]` : `${name} — ${address}`;
}

/**
 * Mounts a collapsible in-SillyTavern LAN QR widget ONLY when opened on local PC loopback.
 * @param {any} containerEl
 * @param {{
 *   hostname?: string,
 *   fetchFn?: typeof fetch,
 *   doc?: any,
 *   nav?: any,
 * }} [opts]
 * @returns {{
 *   mounted: boolean,
 *   reason?: string,
 *   refresh?: () => Promise<void>,
 *   toggle?: () => Promise<void>,
 *   isOpen?: () => boolean,
 *   destroy?: () => void,
 * }}
 */
export function mountInStLanQrWidget(containerEl, opts = {}) {
    if (!containerEl) {
        return { mounted: false, reason: 'no_container' };
    }
    const hostname = opts.hostname !== undefined
        ? opts.hostname
        : (typeof location !== 'undefined' ? location.hostname : '');
    if (!isLoopbackHost(hostname)) {
        if (containerEl.style) containerEl.style.display = 'none';
        return { mounted: false, reason: 'not_loopback' };
    }

    const doc = opts.doc || containerEl.ownerDocument || (typeof document !== 'undefined' ? document : null);
    if (!doc || typeof doc.createElement !== 'function') {
        return { mounted: false, reason: 'no_document' };
    }
    const nav = opts.nav !== undefined ? opts.nav : (typeof navigator !== 'undefined' ? navigator : null);
    const fetchFn = typeof opts.fetchFn === 'function'
        ? opts.fetchFn
        : (typeof fetch === 'function' ? fetch.bind(globalThis) : null);

    containerEl.textContent = '';
    if (containerEl.style) containerEl.style.display = '';

    const wrap = doc.createElement('div');
    wrap.id = 'st_sb_lan_qr_wrap';
    wrap.className = 'st-sb-lan-qr';
    wrap.style.margin = '6px 0';
    wrap.style.padding = '8px 10px';
    wrap.style.borderRadius = '8px';
    wrap.style.border = '1px solid rgba(52,211,153,0.4)';
    wrap.style.background = 'rgba(6,95,70,0.14)';
    wrap.style.display = 'flex';
    wrap.style.flexDirection = 'column';
    wrap.style.gap = '6px';

    const headRow = doc.createElement('div');
    headRow.style.display = 'flex';
    headRow.style.alignItems = 'center';
    headRow.style.justifyContent = 'space-between';
    headRow.style.gap = '8px';
    headRow.style.flexWrap = 'wrap';

    const titleEl = doc.createElement('b');
    titleEl.textContent = '📱 Mở trên Điện thoại (Wi-Fi LAN)';

    const toggleBtn = doc.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.id = 'st_sb_lan_qr_toggle';
    toggleBtn.className = 'menu_button';
    toggleBtn.setAttribute('aria-expanded', 'false');
    toggleBtn.style.width = 'auto';
    toggleBtn.style.margin = '0';
    toggleBtn.style.padding = '5px 12px';
    toggleBtn.style.fontSize = '0.86em';
    toggleBtn.style.fontWeight = '600';
    toggleBtn.style.border = '1px solid rgba(52,211,153,0.6)';
    toggleBtn.style.background = 'rgba(16,185,129,0.2)';
    toggleBtn.style.color = '#d1fae5';
    toggleBtn.textContent = '📱 Hiện mã QR cho Điện thoại (LAN)';

    headRow.appendChild(titleEl);
    headRow.appendChild(toggleBtn);
    wrap.appendChild(headRow);

    const panel = doc.createElement('div');
    panel.id = 'st_sb_lan_qr_panel';
    panel.style.display = 'none';
    panel.style.flexDirection = 'column';
    panel.style.gap = '6px';
    panel.style.padding = '8px 9px';
    panel.style.borderRadius = '6px';
    panel.style.background = 'rgba(15,23,42,0.58)';
    panel.style.border = '1px solid rgba(148,163,184,0.3)';
    panel.style.fontSize = '12px';

    const statusRow = doc.createElement('div');
    statusRow.style.display = 'flex';
    statusRow.style.alignItems = 'center';
    statusRow.style.justifyContent = 'space-between';
    statusRow.style.gap = '8px';
    statusRow.style.flexWrap = 'wrap';

    const badgeEl = doc.createElement('span');
    badgeEl.id = 'st_sb_lan_qr_badge';
    badgeEl.style.fontWeight = '600';
    badgeEl.textContent = '⏳ Đang kiểm tra mạng LAN...';

    const refreshBtn = doc.createElement('button');
    refreshBtn.type = 'button';
    refreshBtn.id = 'st_sb_lan_qr_refresh';
    refreshBtn.className = 'menu_button';
    refreshBtn.style.width = 'auto';
    refreshBtn.style.margin = '0';
    refreshBtn.style.padding = '2px 9px';
    refreshBtn.style.fontSize = '11.5px';
    refreshBtn.textContent = '🔄 Làm mới';

    statusRow.appendChild(badgeEl);
    statusRow.appendChild(refreshBtn);
    panel.appendChild(statusRow);

    const LISTEN_WARN_PC_TEXT = 'SillyTavern đang chỉ nghe trên PC (listen: false). Hãy mở ST-LagFix Optimizer bấm 1 nút Bật LAN + mở Windows Firewall và khởi động lại ST 1 lần; từ các lần sau bạn quét QR trực tiếp ngay tại đây.';
    const LISTEN_WARN_ANDROID_TEXT = 'SillyTavern trên máy chủ Android (Termux) đang chỉ nghe nội bộ (listen: false). Hãy mở ST-LagFix Optimizer bấm Bật LAN + bật giữ máy (termux-wake-lock) và khởi động lại ST 1 lần; từ các lần sau bạn quét QR trực tiếp ngay tại đây.';
    const LISTEN_WARN_POSIX_TEXT = 'SillyTavern đang chỉ nghe nội bộ (listen: false). Hãy mở ST-LagFix Optimizer bấm Bật LAN và khởi động lại ST 1 lần; từ các lần sau bạn quét QR trực tiếp ngay tại đây.';

    const listenWarn = doc.createElement('div');
    listenWarn.id = 'st_sb_lan_qr_listen_warn';
    listenWarn.style.display = 'none';
    listenWarn.style.padding = '6px 8px';
    listenWarn.style.borderRadius = '6px';
    listenWarn.style.background = 'rgba(245,158,11,0.16)';
    listenWarn.style.border = '1px solid rgba(245,158,11,0.45)';
    listenWarn.style.color = '#fde68a';
    listenWarn.style.lineHeight = '1.45';
    listenWarn.textContent = LISTEN_WARN_PC_TEXT;
    panel.appendChild(listenWarn);

    const legacyWarn = doc.createElement('div');
    legacyWarn.id = 'st_sb_lan_qr_legacy_warn';
    legacyWarn.style.display = 'none';
    legacyWarn.style.padding = '5px 8px';
    legacyWarn.style.borderRadius = '6px';
    legacyWarn.style.background = 'rgba(245,158,11,0.14)';
    legacyWarn.style.border = '1px solid rgba(245,158,11,0.38)';
    legacyWarn.style.color = '#fde68a';
    legacyWarn.style.lineHeight = '1.4';
    legacyWarn.textContent = '⚠️ Phát hiện file whitelist.txt cũ trong thư mục SillyTavern — file này ghi đè mục whitelist trong config.yaml (hãy kiểm tra hoặc đổi tên nếu điện thoại bị chặn 403).';
    panel.appendChild(legacyWarn);

    const wlWarn = doc.createElement('div');
    wlWarn.id = 'st_sb_lan_qr_wl_warn';
    wlWarn.style.display = 'none';
    wlWarn.style.padding = '5px 8px';
    wlWarn.style.borderRadius = '6px';
    wlWarn.style.background = 'rgba(56,189,248,0.14)';
    wlWarn.style.border = '1px solid rgba(56,189,248,0.38)';
    wlWarn.style.color = '#bae6fd';
    wlWarn.style.lineHeight = '1.4';
    wlWarn.textContent = 'ℹ️ whitelistMode đang bật nhưng chưa thấy dải IP LAN trong whitelist — nếu điện thoại báo 403, hãy bấm Bật LAN Gia Đình trong ST-LagFix Optimizer.';
    panel.appendChild(wlWarn);

    const subnetWarn = doc.createElement('div');
    subnetWarn.id = 'st_sb_lan_qr_subnet_warn';
    subnetWarn.style.display = 'none';
    subnetWarn.style.padding = '6px 8px';
    subnetWarn.style.borderRadius = '6px';
    subnetWarn.style.background = 'rgba(245,158,11,0.14)';
    subnetWarn.style.border = '1px solid rgba(245,158,11,0.38)';
    subnetWarn.style.color = '#fde68a';
    subnetWarn.style.lineHeight = '1.4';
    panel.appendChild(subnetWarn);

    const errorEl = doc.createElement('div');
    errorEl.id = 'st_sb_lan_qr_error';
    errorEl.style.display = 'none';
    errorEl.style.padding = '6px 8px';
    errorEl.style.borderRadius = '6px';
    errorEl.style.background = 'rgba(239,68,68,0.16)';
    errorEl.style.border = '1px solid rgba(248,113,113,0.45)';
    errorEl.style.color = '#fecaca';
    errorEl.style.lineHeight = '1.45';
    panel.appendChild(errorEl);

    const bodyEl = doc.createElement('div');
    bodyEl.id = 'st_sb_lan_qr_body';
    bodyEl.style.display = 'none';
    bodyEl.style.flexDirection = 'column';
    bodyEl.style.gap = '6px';

    const selectRow = doc.createElement('div');
    selectRow.style.display = 'flex';
    selectRow.style.alignItems = 'center';
    selectRow.style.gap = '6px';
    selectRow.style.flexWrap = 'wrap';

    const selectLabel = doc.createElement('label');
    selectLabel.setAttribute('for', 'st_sb_lan_qr_select');
    selectLabel.style.margin = '0';
    selectLabel.textContent = 'Card mạng:';

    const selectEl = doc.createElement('select');
    selectEl.id = 'st_sb_lan_qr_select';
    selectEl.className = 'text_pole';
    selectEl.style.flex = '1';
    selectEl.style.minWidth = '180px';
    selectEl.style.margin = '0';
    selectEl.style.padding = '3px 8px';
    selectEl.style.fontSize = '12px';

    selectRow.appendChild(selectLabel);
    selectRow.appendChild(selectEl);
    bodyEl.appendChild(selectRow);

    const qrBox = doc.createElement('div');
    qrBox.id = 'st_sb_lan_qr_box';
    qrBox.style.display = 'block';
    qrBox.style.width = '172px';
    qrBox.style.height = '172px';
    qrBox.style.padding = '8px';
    qrBox.style.borderRadius = '8px';
    qrBox.style.background = '#ffffff';
    qrBox.style.boxSizing = 'border-box';
    qrBox.style.margin = '2px auto';
    bodyEl.appendChild(qrBox);

    const urlRow = doc.createElement('div');
    urlRow.style.display = 'flex';
    urlRow.style.alignItems = 'center';
    urlRow.style.justifyContent = 'center';
    urlRow.style.gap = '8px';
    urlRow.style.flexWrap = 'wrap';

    const urlEl = doc.createElement('code');
    urlEl.id = 'st_sb_lan_qr_url';
    urlEl.style.fontSize = '12px';
    urlEl.style.wordBreak = 'break-all';

    const copyBtn = doc.createElement('button');
    copyBtn.type = 'button';
    copyBtn.id = 'st_sb_lan_qr_copy';
    copyBtn.className = 'menu_button';
    copyBtn.style.width = 'auto';
    copyBtn.style.margin = '0';
    copyBtn.style.padding = '3px 10px';
    copyBtn.style.fontSize = '11.5px';
    copyBtn.textContent = '📋 Sao chép link';

    urlRow.appendChild(urlEl);
    urlRow.appendChild(copyBtn);
    bodyEl.appendChild(urlRow);

    const httpTip = doc.createElement('div');
    httpTip.id = 'st_sb_lan_qr_http_tip';
    httpTip.style.display = 'none';
    httpTip.style.padding = '5px 8px';
    httpTip.style.borderRadius = '6px';
    httpTip.style.background = 'rgba(56,189,248,0.12)';
    httpTip.style.border = '1px solid rgba(56,189,248,0.35)';
    httpTip.style.color = '#bae6fd';
    httpTip.style.fontSize = '11.5px';
    httpTip.style.lineHeight = '1.4';
    httpTip.textContent = '💡 Mẹo Wi-Fi LAN (HTTP): Nếu Chrome hoặc trình duyệt di động hiện cảnh báo không bảo mật (HTTPS-First), hãy bấm "Tiếp tục tới trang web (HTTP)" và đảm bảo địa chỉ dùng http:// (không phải https://).';
    bodyEl.appendChild(httpTip);

    panel.appendChild(bodyEl);
    wrap.appendChild(panel);
    containerEl.appendChild(wrap);

    let open = false;
    let loadedOnce = false;
    let reqSeq = 0;
    /** @type {LanInfoUrlEntry[]} */
    let currentUrls = [];
    let activeUrl = '';
    /** @type {ReturnType<typeof setTimeout> | null} */
    let copyResetTimer = null;

    /**
     * @param {LanInfoUrlEntry | null} entry
     */
    const renderSelectedEntry = (entry) => {
        if (!entry || !entry.url) {
            activeUrl = '';
            urlEl.textContent = '';
            qrBox.textContent = '';
            httpTip.style.display = 'none';
            return;
        }
        activeUrl = String(entry.url);
        urlEl.textContent = activeUrl;
        httpTip.style.display = /^http:\/\//i.test(activeUrl.trim()) ? 'block' : 'none';
        try {
            const svg = renderCompactQrSvg(activeUrl, {
                quietZone: 4,
                ariaLabel: `Mã QR truy cập SillyTavern (${activeUrl})`,
            });
            qrBox.innerHTML = svg;
            const svgEl = qrBox.firstElementChild;
            if (svgEl?.style) {
                svgEl.style.width = '100%';
                svgEl.style.height = '100%';
                svgEl.style.display = 'block';
            }
        } catch {
            qrBox.textContent = `Đường dẫn dài hơn ${MAX_QR_BYTES} byte — hãy bấm Sao chép link bên dưới.`;
        }
    };

    /**
     * @param {string} msg
     */
    const showError = (msg) => {
        badgeEl.textContent = '⚠️ Chưa lấy được thông tin LAN';
        badgeEl.style.color = '#fca5a5';
        listenWarn.style.display = 'none';
        legacyWarn.style.display = 'none';
        wlWarn.style.display = 'none';
        subnetWarn.style.display = 'none';
        httpTip.style.display = 'none';
        bodyEl.style.display = 'none';
        errorEl.textContent = msg;
        errorEl.style.display = 'block';
    };

    const refresh = async () => {
        const mySeq = ++reqSeq;
        errorEl.style.display = 'none';
        badgeEl.textContent = '⏳ Đang kiểm tra mạng LAN...';
        badgeEl.style.color = '#bae6fd';
        refreshBtn.disabled = true;

        if (!fetchFn) {
            refreshBtn.disabled = false;
            showError('⚠️ Trình duyệt không hỗ trợ fetch() để đọc thông tin mạng LAN.');
            return;
        }

        try {
            const res = await fetchFn(LAN_INFO_ENDPOINT, { cache: 'no-store' });
            if (mySeq !== reqSeq) return;
            if (!res.ok) {
                if (res.status === 404) {
                    showError('⚠️ Server Plugin (st-lagfix-server) chưa bật hoặc chưa được cập nhật. Hãy mở ST-LagFix Optimizer để cài/cập nhật plugin và bật enableServerPlugins: true.');
                } else if (res.status === 403) {
                    showError('⚠️ Chỉ hiển thị mã QR khi mở SillyTavern trực tiếp trên máy tính (127.0.0.1 / localhost).');
                } else {
                    showError(`⚠️ Không thể tải thông tin LAN (HTTP ${res.status}).`);
                }
                return;
            }
            const data = await res.json();
            if (mySeq !== reqSeq) return;
            if (!data || data.ok !== true) {
                showError(`⚠️ Không thể tải thông tin LAN (${String(data?.error || 'dữ liệu không hợp lệ')}).`);
                return;
            }

            loadedOnce = true;
            const hostPlatform = typeof data.hostPlatform === 'string' ? data.hostPlatform.trim().toLowerCase() : '';
            const isAndroidHost = hostPlatform === 'android';
            const isListening = data.listen === true;
            if (isListening) {
                badgeEl.textContent = '🟢 LAN: ĐANG BẬT';
                badgeEl.style.color = '#6ee7b7';
                listenWarn.style.display = 'none';
            } else {
                badgeEl.textContent = '🟠 LAN: ĐANG TẮT — cần bật 1 lần trong ST-LagFix Optimizer';
                badgeEl.style.color = '#fcd34d';
                listenWarn.textContent = isAndroidHost
                    ? LISTEN_WARN_ANDROID_TEXT
                    : ((hostPlatform === 'darwin' || hostPlatform === 'linux') ? LISTEN_WARN_POSIX_TEXT : LISTEN_WARN_PC_TEXT);
                listenWarn.style.display = 'block';
            }

            legacyWarn.style.display = data.hasLegacyWhitelistTxt === true ? 'block' : 'none';
            wlWarn.style.display = (isListening && data.whitelistMode === true && data.hasLanWhitelist === false)
                ? 'block'
                : 'none';
            const showSubnetWarn = isListening
                && Boolean(data.whitelistMode)
                && Boolean(data.hasLanWhitelist)
                && (data.hasSubnetWhitelist === false || data.whitelistMatchesPrimarySubnet === false);
            if (showSubnetWarn) {
                const subnetCidr = typeof data.primary?.subnetCidr === 'string' && data.primary.subnetCidr.trim()
                    ? data.primary.subnetCidr.trim()
                    : '';
                const subnetHint = subnetCidr ? ` (${subnetCidr})` : '';
                subnetWarn.textContent = `⚠️ config.yaml hiện chưa có dải mạng LAN${subnetHint} (chỉ có IP lẻ hoặc dải khác). Nếu Wi-Fi cấp IP mới cho điện thoại có thể gặp lỗi 403 Forbidden — hãy mở ST-LagFix Optimizer và bấm "Bật LAN Gia Đình (/24)".`;
                subnetWarn.style.display = 'block';
            } else {
                subnetWarn.style.display = 'none';
            }

            /** @type {LanInfoUrlEntry[]} */
            const urls = Array.isArray(data.urls)
                ? data.urls.filter((/** @type {any} */ u) => u && typeof u.url === 'string' && u.url.trim())
                : [];
            currentUrls = urls;

            selectEl.textContent = '';
            if (urls.length === 0) {
                bodyEl.style.display = 'none';
                errorEl.textContent = isAndroidHost
                    ? 'Không phát hiện địa chỉ IPv4 LAN trên máy chủ Android (Termux) — hãy kiểm tra thiết bị đã kết nối Wi-Fi hoặc bật Điểm phát sóng chưa.'
                    : 'Không phát hiện địa chỉ IPv4 LAN — hãy kiểm tra máy tính đã kết nối Wi-Fi hoặc dây mạng LAN chưa.';
                errorEl.style.display = 'block';
                renderSelectedEntry(null);
                return;
            }

            const primaryAddr = typeof data.primary?.address === 'string' ? data.primary.address : '';
            const primaryName = typeof data.primary?.name === 'string' ? data.primary.name : '';
            let defaultEntry = urls.find((u) => u.address === primaryAddr && u.name === primaryName)
                || urls.find((u) => u.address === primaryAddr)
                || urls[0];

            for (const entry of urls) {
                const opt = doc.createElement('option');
                opt.value = entry.url;
                opt.textContent = formatNicOptionLabel(entry);
                if (entry === defaultEntry) {
                    opt.selected = true;
                }
                selectEl.appendChild(opt);
            }
            selectEl.value = defaultEntry.url;
            bodyEl.style.display = 'flex';
            renderSelectedEntry(defaultEntry);
        } catch (err) {
            if (mySeq !== reqSeq) return;
            showError(`⚠️ Không thể kết nối Server Plugin (${String(err?.message || 'lỗi mạng')}).`);
        } finally {
            if (mySeq === reqSeq) {
                refreshBtn.disabled = false;
            }
        }
    };

    const toggle = async () => {
        open = !open;
        panel.style.display = open ? 'flex' : 'none';
        toggleBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
        toggleBtn.textContent = open
            ? '📱 Ẩn mã QR cho Điện thoại (LAN)'
            : '📱 Hiện mã QR cho Điện thoại (LAN)';
        if (open && !loadedOnce) {
            await refresh();
        }
    };

    toggleBtn.addEventListener('click', () => toggle());
    refreshBtn.addEventListener('click', () => refresh());
    selectEl.addEventListener('change', () => {
        const val = String(selectEl.value || '');
        const matched = currentUrls.find((u) => u.url === val || u.address === val) || currentUrls[0] || null;
        renderSelectedEntry(matched);
    });
    copyBtn.addEventListener('click', async () => {
        if (!activeUrl) return;
        const ok = await copyUrlSafe(activeUrl, doc, nav);
        copyBtn.textContent = ok ? '✅ Đã sao chép!' : '⚠️ Không thể sao chép';
        if (copyResetTimer) clearTimeout(copyResetTimer);
        copyResetTimer = setTimeout(() => {
            copyResetTimer = null;
            copyBtn.textContent = '📋 Sao chép link';
        }, 1800);
    });

    const destroy = () => {
        if (copyResetTimer) {
            clearTimeout(copyResetTimer);
            copyResetTimer = null;
        }
    };

    return {
        mounted: true,
        refresh,
        toggle,
        isOpen: () => open,
        destroy,
    };
}

/**
 * @typedef {{
 *   state: 'idle' | 'starting' | 'standby' | 'active' | 'other_tab' | 'replaced' | 'error' | string,
 *   running: boolean,
 *   hostId?: string,
 *   pairToken?: string,
 *   pin?: string,
 *   pinRequired?: boolean,
 *   expiresAt?: number,
 *   epoch?: number,
 *   clientCount?: number,
 *   error?: string,
 *   lastError?: string | null,
 * }} CompanionHostStatusView
 */

/**
 * @typedef {{
 *   start: (opts?: { pinRequired?: boolean, force?: boolean }) => Promise<CompanionHostStatusView>,
 *   stop: () => void,
 *   isRunning: () => boolean,
 *   getStatus: () => CompanionHostStatusView,
 *   subscribeStatus: (cb: (status: CompanionHostStatusView) => void) => () => void,
 *   rotatePairing: (opts?: { pinRequired?: boolean }) => Promise<any>,
 *   revokeAll: () => Promise<any>,
 *   destroy?: () => void,
 * }} CompanionHostHandle
 */

const MODAL_LISTEN_WARN_PC = 'SillyTavern đang chỉ nghe trên PC (listen: false). Hãy mở ST-LagFix Optimizer bấm 1 nút Bật LAN + mở Windows Firewall và khởi động lại ST 1 lần; từ các lần sau bạn quét QR trực tiếp ngay tại đây.';
const MODAL_LISTEN_WARN_ANDROID = 'SillyTavern trên máy chủ Android (Termux) đang chỉ nghe nội bộ (listen: false). Hãy mở ST-LagFix Optimizer bấm Bật LAN + bật giữ máy (termux-wake-lock) và khởi động lại ST 1 lần; từ các lần sau bạn quét QR trực tiếp ngay tại đây.';
const MODAL_LISTEN_WARN_POSIX = 'SillyTavern đang chỉ nghe nội bộ (listen: false). Hãy mở ST-LagFix Optimizer bấm Bật LAN và khởi động lại ST 1 lần; từ các lần sau bạn quét QR trực tiếp ngay tại đây.';

/**
 * @param {any} data
 * @returns {LanInfoUrlEntry[]}
 */
function normalizeLanInfoEntries(data) {
    if (!data || typeof data !== 'object') return [];
    /** @type {LanInfoUrlEntry[]} */
    let entries = [];
    if (Array.isArray(data.urls) && data.urls.length > 0) {
        entries = data.urls
            .filter((/** @type {any} */ u) => u && typeof u.url === 'string' && u.url.trim())
            .map((/** @type {any} */ u) => ({
                name: String(u.name || 'Adapter'),
                address: String(u.address || u.ip || ''),
                subnetCidr: String(u.subnetCidr || ''),
                url: String(u.url).trim(),
                isVirtual: Boolean(u.isVirtual),
                tag: String(u.tag || ''),
            }));
    } else {
        const scheme = data.sslEnabled === true ? 'https' : 'http';
        const rawPort = Number(data.port);
        const port = Number.isInteger(rawPort) && rawPort >= 1 && rawPort <= 65535 ? rawPort : 8000;
        const rawList = Array.isArray(data.interfaces)
            ? data.interfaces
            : (Array.isArray(data.nics) ? data.nics : []);
        entries = rawList
            .filter((/** @type {any} */ item) => item && typeof (item.address || item.ip) === 'string' && String(item.address || item.ip).trim())
            .map((/** @type {any} */ item) => {
                const address = String(item.address || item.ip).trim();
                return {
                    name: String(item.name || 'Adapter'),
                    address,
                    subnetCidr: String(item.subnetCidr || ''),
                    url: `${scheme}://${address}:${port}`,
                    isVirtual: Boolean(item.isVirtual),
                    tag: String(item.tag || ''),
                };
            });
    }

    if (data.listen === false && entries.length === 0) {
        const scheme = data.sslEnabled === true ? 'https' : 'http';
        const rawPort = Number(data.port);
        const port = Number.isInteger(rawPort) && rawPort >= 1 && rawPort <= 65535 ? rawPort : 8000;
        entries.push({
            name: 'Loopback Preview',
            address: '127.0.0.1',
            subnetCidr: '',
            url: `${scheme}://127.0.0.1:${port}`,
            isVirtual: true,
            tag: 'Chỉ xem thử trên PC',
        });
    }

    return entries;
}

/**
 * @param {string | null | undefined} rawPin
 * @returns {string}
 */
function formatPin6(rawPin) {
    const clean = String(rawPin ?? '').trim();
    if (!clean) return '';
    const digits = clean.replace(/\D+/g, '');
    if (digits.length === 6) {
        return `${digits.slice(0, 3)} - ${digits.slice(3)}`;
    }
    return clean;
}

/**
 * @param {CompanionHostStatusView | null} status
 * @returns {{ text: string, color: string }}
 */
function describeHostStatus(status) {
    const state = String(status?.state || 'idle');
    if (state === 'active') {
        const count = Number.isFinite(Number(status?.clientCount)) && Number(status?.clientCount) > 0
            ? Math.trunc(Number(status?.clientCount))
            : 1;
        return { text: `● ${count} thiết bị đang kết nối`, color: '#34d399' };
    }
    if (state === 'standby') {
        return { text: '● Đang chờ điện thoại', color: '#38bdf8' };
    }
    if (state === 'starting') {
        return { text: '⏳ Đang khởi động PC Host...', color: '#bae6fd' };
    }
    if (state === 'other_tab') {
        return { text: '● Tab PC khác đang giữ Host', color: '#fbbf24' };
    }
    if (state === 'replaced') {
        return { text: '● Tab PC khác đã tiếp quản Host', color: '#fbbf24' };
    }
    if (state === 'error') {
        const detail = String(status?.error || status?.lastError || 'Không thể khởi động Host').trim();
        return { text: `⚠️ ${detail}`, color: '#f87171' };
    }
    return { text: '● Đã tắt', color: '#94a3b8' };
}

/**
 * Creates a reusable 2-mode LAN QR modal (Lite Companion + Full SillyTavern LAN).
 * @param {{
 *   doc?: any,
 *   win?: any,
 *   nav?: any,
 *   fetchFn?: typeof fetch,
 *   ensureCompanionHost?: () => Promise<CompanionHostHandle> | CompanionHostHandle,
 *   onStateChange?: (state: { open: boolean, mode: 'lite' | 'full', hostStatus: CompanionHostStatusView | null }) => void,
 * }} [opts]
 * @returns {{
 *   open: (initialMode?: 'lite' | 'full') => Promise<void>,
 *   close: () => void,
 *   isOpen: () => boolean,
 *   getMode: () => 'lite' | 'full',
 *   destroy: () => void,
 * }}
 */
export function createLanQrModal(opts = {}) {
    const safeOpts = opts || {};
    const doc = safeOpts.doc ?? (typeof document !== 'undefined' ? document : null);
    const win = safeOpts.win ?? (typeof window !== 'undefined' ? window : null);
    const nav = safeOpts.nav !== undefined ? safeOpts.nav : (typeof navigator !== 'undefined' ? navigator : null);
    const fetchFn = typeof safeOpts.fetchFn === 'function'
        ? safeOpts.fetchFn
        : (typeof fetch === 'function' ? fetch.bind(globalThis) : null);
    const ensureCompanionHost = typeof safeOpts.ensureCompanionHost === 'function'
        ? safeOpts.ensureCompanionHost
        : null;
    const onStateChange = typeof safeOpts.onStateChange === 'function'
        ? safeOpts.onStateChange
        : null;

    let destroyed = false;
    let modalOpen = false;
    /** @type {'lite' | 'full'} */
    let currentMode = 'lite';
    let lanInfoLoadedThisOpen = false;
    let reqSeq = 0;
    let userManuallyStopped = false;
    let hostBusy = false;
    let actionError = '';

    /** @type {any} */
    let lanInfo = null;
    /** @type {{ kind: 'http' | 'non_json' | 'network' | 'no_fetch' | 'invalid', status?: number, message: string } | null} */
    let lanInfoError = null;
    /** @type {LanInfoUrlEntry[]} */
    let currentEntries = [];
    let selectedUrl = '';
    let activeDisplayUrl = '';

    /** @type {CompanionHostHandle | null} */
    let hostHandle = null;
    /** @type {Promise<CompanionHostHandle | null> | null} */
    let hostAcquirePromise = null;
    /** @type {(() => void) | null} */
    let hostUnsub = null;
    /** @type {CompanionHostStatusView | null} */
    let hostStatus = null;

    /** @type {ReturnType<typeof setTimeout> | null} */
    let copyResetTimer = null;

    /** @type {any} */
    let backdropEl = null;
    /** @type {any} */
    let refreshBtn = null;
    /** @type {any} */
    let closeBtn = null;
    /** @type {any} */
    let tabLiteBtn = null;
    /** @type {any} */
    let tabFullBtn = null;
    /** @type {any} */
    let fullDescEl = null;
    /** @type {any} */
    let litePanelEl = null;
    /** @type {any} */
    let hostStatusEl = null;
    /** @type {any} */
    let hostToggleEl = null;
    /** @type {any} */
    let takeoverBtn = null;
    /** @type {any} */
    let pinToggleEl = null;
    /** @type {any} */
    let revokeBtn = null;
    /** @type {any} */
    let pinBoxEl = null;
    /** @type {any} */
    let pinCodeEl = null;
    /** @type {any} */
    let multiUserNoteEl = null;
    /** @type {any} */
    let liteFallbackEl = null;
    /** @type {any} */
    let liteFallbackMsgEl = null;
    /** @type {any} */
    let fallbackToFullBtn = null;
    /** @type {any} */
    let listenWarnEl = null;
    /** @type {any} */
    let legacyWarnEl = null;
    /** @type {any} */
    let wlWarnEl = null;
    /** @type {any} */
    let subnetWarnEl = null;
    /** @type {any} */
    let errorEl = null;
    /** @type {any} */
    let bodyEl = null;
    /** @type {any} */
    let nicSelectEl = null;
    /** @type {any} */
    let svgBoxEl = null;
    /** @type {any} */
    let urlCodeEl = null;
    /** @type {any} */
    let copyBtn = null;
    /** @type {any} */
    let httpTipEl = null;

    let keyListenerAttached = false;

    const emitState = () => {
        if (!onStateChange) return;
        try {
            onStateChange({
                open: modalOpen,
                mode: currentMode,
                hostStatus: hostStatus ? { ...hostStatus } : null,
            });
        } catch {}
    };

    /**
     * @param {any} evt
     */
    const onKeyDown = (evt) => {
        if (!modalOpen) return;
        if (evt?.key === 'Escape' || evt?.key === 'Esc') {
            evt.preventDefault?.();
            close();
        }
    };

    const attachKeyListener = () => {
        if (keyListenerAttached) return;
        keyListenerAttached = true;
        if (doc && typeof doc.addEventListener === 'function') {
            doc.addEventListener('keydown', onKeyDown);
        }
        if (win && win !== doc && typeof win.addEventListener === 'function') {
            win.addEventListener('keydown', onKeyDown);
        }
    };

    const detachKeyListener = () => {
        if (!keyListenerAttached) return;
        keyListenerAttached = false;
        if (doc && typeof doc.removeEventListener === 'function') {
            doc.removeEventListener('keydown', onKeyDown);
        }
        if (win && win !== doc && typeof win.removeEventListener === 'function') {
            win.removeEventListener('keydown', onKeyDown);
        }
    };

    /**
     * @returns {LanInfoUrlEntry | null}
     */
    const getSelectedEntry = () => {
        if (currentEntries.length === 0) return null;
        return currentEntries.find((e) => e.url === selectedUrl) || currentEntries[0];
    };

    /**
     * @returns {Promise<CompanionHostHandle | null>}
     */
    const acquireHost = async () => {
        if (hostHandle) return hostHandle;
        if (!ensureCompanionHost) return null;
        if (hostAcquirePromise) return hostAcquirePromise;
        const pending = Promise.resolve()
            .then(() => ensureCompanionHost())
            .then((resolved) => {
                if (destroyed) return null;
                if (!resolved || typeof resolved.getStatus !== 'function') return null;
                hostHandle = resolved;
                hostStatus = resolved.getStatus();
                if (typeof resolved.subscribeStatus === 'function') {
                    if (hostUnsub) {
                        try {
                            hostUnsub();
                        } catch {}
                        hostUnsub = null;
                    }
                    hostUnsub = resolved.subscribeStatus((nextStatus) => {
                        if (destroyed) return;
                        hostStatus = nextStatus ? { ...nextStatus } : resolved.getStatus();
                        render();
                        emitState();
                    });
                }
                return hostHandle;
            })
            .finally(() => {
                if (hostAcquirePromise === pending) hostAcquirePromise = null;
            });
        hostAcquirePromise = pending;
        return pending;
    };

    const ensureLiteHostReady = async () => {
        if (destroyed || !modalOpen || currentMode !== 'lite') return;
        if (lanInfoError || !lanInfo || lanInfo.companionLiteSupported !== true) return;
        if (hostBusy) return;
        hostBusy = true;
        try {
            const host = await acquireHost();
            if (!host || destroyed) return;
            const st = host.getStatus();
            hostStatus = st;
            if (!userManuallyStopped && st.state === 'idle' && !st.running) {
                hostStatus = { ...st, state: 'starting' };
                render();
                try {
                    const started = await host.start();
                    if (!destroyed) {
                        hostStatus = started || host.getStatus();
                    }
                } catch (err) {
                    if (!destroyed) {
                        hostStatus = {
                            ...(host.getStatus() || { running: false }),
                            state: 'error',
                            running: false,
                            error: String(err?.message || 'Không thể khởi động PC Host'),
                        };
                    }
                }
            }
        } catch (err) {
            if (!destroyed) {
                hostStatus = {
                    state: 'error',
                    running: false,
                    error: String(err?.message || 'Không thể tải module PC Host'),
                };
            }
        } finally {
            hostBusy = false;
        }
        if (!destroyed) {
            render();
            emitState();
        }
    };

    const populateNicSelect = () => {
        if (!nicSelectEl || !doc) return;
        nicSelectEl.textContent = '';
        if (currentEntries.length === 0) {
            selectedUrl = '';
            return;
        }
        const stillValid = selectedUrl && currentEntries.some((e) => e.url === selectedUrl);
        if (!stillValid) {
            const primaryAddr = typeof lanInfo?.primary?.address === 'string'
                ? lanInfo.primary.address
                : (typeof lanInfo?.recommendedIp === 'string' ? lanInfo.recommendedIp : '');
            const primaryName = typeof lanInfo?.primary?.name === 'string' ? lanInfo.primary.name : '';
            const def = currentEntries.find((u) => u.address === primaryAddr && u.name === primaryName)
                || currentEntries.find((u) => u.address === primaryAddr)
                || currentEntries[0];
            selectedUrl = def.url;
        }
        for (const entry of currentEntries) {
            const opt = doc.createElement('option');
            opt.value = entry.url;
            opt.textContent = formatNicOptionLabel(entry);
            if (entry.url === selectedUrl) {
                opt.selected = true;
            }
            nicSelectEl.appendChild(opt);
        }
        nicSelectEl.value = selectedUrl;
    };

    const renderWarnings = () => {
        if (!listenWarnEl || !legacyWarnEl || !wlWarnEl || !subnetWarnEl) return;
        if (!lanInfo || lanInfoError) {
            listenWarnEl.style.display = 'none';
            legacyWarnEl.style.display = 'none';
            wlWarnEl.style.display = 'none';
            subnetWarnEl.style.display = 'none';
            return;
        }
        const hostPlatform = typeof lanInfo.hostPlatform === 'string' ? lanInfo.hostPlatform.trim().toLowerCase() : '';
        const isListening = lanInfo.listen === true;
        if (isListening) {
            listenWarnEl.style.display = 'none';
        } else {
            listenWarnEl.textContent = hostPlatform === 'android'
                ? MODAL_LISTEN_WARN_ANDROID
                : ((hostPlatform === 'darwin' || hostPlatform === 'linux') ? MODAL_LISTEN_WARN_POSIX : MODAL_LISTEN_WARN_PC);
            listenWarnEl.style.display = 'block';
        }

        const hasLegacyTxt = lanInfo.hasLegacyWhitelistTxt === true || lanInfo.usesLegacyWhitelistTxt === true;
        legacyWarnEl.style.display = hasLegacyTxt ? 'block' : 'none';

        wlWarnEl.style.display = (isListening && lanInfo.whitelistMode === true && lanInfo.hasLanWhitelist === false)
            ? 'block'
            : 'none';

        const showSubnetWarn = isListening
            && Boolean(lanInfo.whitelistMode)
            && Boolean(lanInfo.hasLanWhitelist)
            && (lanInfo.hasSubnetWhitelist === false || lanInfo.whitelistMatchesPrimarySubnet === false);
        if (showSubnetWarn) {
            const subnetCidr = typeof lanInfo.primary?.subnetCidr === 'string' && lanInfo.primary.subnetCidr.trim()
                ? lanInfo.primary.subnetCidr.trim()
                : '';
            const subnetHint = subnetCidr ? ` (${subnetCidr})` : '';
            subnetWarnEl.textContent = `⚠️ config.yaml hiện chưa có dải mạng LAN${subnetHint} (chỉ có IP lẻ hoặc dải khác). Nếu Wi-Fi cấp IP mới cho điện thoại có thể gặp lỗi 403 Forbidden — hãy mở ST-LagFix Optimizer và bấm "Bật LAN Gia Đình (/24)".`;
            subnetWarnEl.style.display = 'block';
        } else {
            subnetWarnEl.style.display = 'none';
        }
    };

    /**
     * @param {string} url
     * @param {string} ariaPrefix
     */
    const renderQrIntoBox = (url, ariaPrefix) => {
        activeDisplayUrl = url;
        urlCodeEl.textContent = url;
        httpTipEl.style.display = /^http:\/\//i.test(url.trim()) ? 'block' : 'none';
        copyBtn.disabled = !url;
        if (!url) {
            svgBoxEl.textContent = '';
            return;
        }
        try {
            const svg = renderCompactQrSvg(url, {
                quietZone: 4,
                ariaLabel: `${ariaPrefix} (${url})`,
            });
            svgBoxEl.innerHTML = svg;
            const svgEl = svgBoxEl.firstElementChild;
            if (svgEl?.style) {
                svgEl.style.width = '100%';
                svgEl.style.height = '100%';
                svgEl.style.display = 'block';
            }
        } catch {
            svgBoxEl.textContent = `Đường dẫn dài hơn ${MAX_QR_BYTES} byte — hãy bấm Sao chép link bên dưới.`;
        }
    };

    const render = () => {
        if (!backdropEl || destroyed) return;

        const isLite = currentMode === 'lite';
        tabLiteBtn.setAttribute('aria-selected', isLite ? 'true' : 'false');
        tabFullBtn.setAttribute('aria-selected', isLite ? 'false' : 'true');
        tabLiteBtn.classList.toggle('is-active', isLite);
        tabFullBtn.classList.toggle('is-active', !isLite);
        tabLiteBtn.style.background = isLite ? 'rgba(56,189,248,0.22)' : 'rgba(15,23,42,0.5)';
        tabLiteBtn.style.borderColor = isLite ? 'rgba(56,189,248,0.65)' : 'rgba(148,163,184,0.28)';
        tabFullBtn.style.background = !isLite ? 'rgba(52,211,153,0.2)' : 'rgba(15,23,42,0.5)';
        tabFullBtn.style.borderColor = !isLite ? 'rgba(52,211,153,0.65)' : 'rgba(148,163,184,0.28)';

        renderWarnings();

        const selectedEntry = getSelectedEntry();
        const origin = selectedEntry ? selectedEntry.url : '';

        if (isLite) {
            if (fullDescEl) fullDescEl.style.display = 'none';
            errorEl.style.display = 'none';

            if (lanInfoError) {
                litePanelEl.style.display = 'none';
                bodyEl.style.display = 'none';
                liteFallbackEl.style.display = 'flex';
                if (lanInfoError.status === 403) {
                    liteFallbackMsgEl.textContent = '⚠️ Chỉ hiển thị mã QR khi mở SillyTavern trực tiếp trên máy tính (127.0.0.1 / localhost).';
                    fallbackToFullBtn.style.display = 'none';
                } else {
                    liteFallbackMsgEl.textContent = '⚠️ Chế độ Lite Companion cần Server Plugin st-lagfix-server và cấu hình enableServerPlugins: true trong config.yaml (sau đó khởi động lại SillyTavern). Bạn có thể cài/bật 1 chạm trong ST-LagFix Optimizer hoặc chuyển sang Giao Diện ST Đầy Đủ (LAN).';
                    fallbackToFullBtn.style.display = 'inline-flex';
                }
                return;
            }

            if (lanInfo && lanInfo.companionLiteSupported !== true) {
                litePanelEl.style.display = 'none';
                bodyEl.style.display = 'none';
                liteFallbackEl.style.display = 'flex';
                liteFallbackMsgEl.textContent = '⚠️ Server Plugin st-lagfix-server hiện tại là phiên bản cũ (chưa hỗ trợ Lite Companion). Hãy mở ST-LagFix Optimizer để cập nhật Server Plugin và khởi động lại SillyTavern 1 lần, hoặc dùng tạm Giao Diện ST Đầy Đủ (LAN).';
                fallbackToFullBtn.style.display = 'inline-flex';
                return;
            }

            liteFallbackEl.style.display = 'none';
            litePanelEl.style.display = 'flex';

            const st = hostStatus || { state: 'idle', running: false, pairToken: '', pin: '', pinRequired: false, clientCount: 0, error: '' };
            const badge = describeHostStatus(st);
            hostStatusEl.textContent = badge.text;
            hostStatusEl.style.color = badge.color;

            const isRunning = Boolean(st.running) || st.state === 'starting';
            hostToggleEl.checked = isRunning;
            hostToggleEl.disabled = hostBusy;
            hostToggleEl.setAttribute('aria-checked', isRunning ? 'true' : 'false');

            const needsTakeover = st.state === 'other_tab' || st.state === 'replaced';
            takeoverBtn.style.display = needsTakeover ? 'inline-flex' : 'none';
            takeoverBtn.disabled = hostBusy;

            const pinEnabled = Boolean(st.pinRequired);
            pinToggleEl.checked = pinEnabled;
            pinToggleEl.disabled = hostBusy || !st.running;
            pinToggleEl.setAttribute('aria-checked', pinEnabled ? 'true' : 'false');
            revokeBtn.disabled = hostBusy || !st.running;

            const formattedPin = pinEnabled ? formatPin6(st.pin) : '';
            if (formattedPin) {
                pinCodeEl.textContent = formattedPin;
                pinBoxEl.style.display = 'flex';
            } else {
                pinCodeEl.textContent = '';
                pinBoxEl.style.display = 'none';
            }

            if (lanInfo?.enableUserAccounts === true) {
                const loginTarget = origin ? `${origin.replace(/\/+$/, '')}/login` : 'http://<lan-ip>:<port>/login';
                multiUserNoteEl.textContent = `ℹ️ Tài khoản nhiều người dùng đang bật: nếu iPhone báo 403, hãy đăng nhập ST 1 lần tại ${loginTarget} rồi quét lại mã QR.`;
                multiUserNoteEl.style.display = 'block';
            } else {
                multiUserNoteEl.style.display = 'none';
            }

            if (!lanInfo) {
                bodyEl.style.display = 'none';
                return;
            }

            if (currentEntries.length === 0) {
                bodyEl.style.display = 'none';
                const isAndroid = String(lanInfo.hostPlatform || '').toLowerCase() === 'android';
                errorEl.textContent = isAndroid
                    ? 'Không phát hiện địa chỉ IPv4 LAN trên máy chủ Android (Termux) — hãy kiểm tra Wi-Fi hoặc Điểm phát sóng.'
                    : 'Không phát hiện địa chỉ IPv4 LAN — hãy kiểm tra máy tính đã kết nối Wi-Fi hoặc dây mạng LAN chưa.';
                errorEl.style.display = 'block';
                return;
            }

            if (actionError) {
                errorEl.textContent = actionError;
                errorEl.style.display = 'block';
            } else {
                errorEl.style.display = 'none';
            }

            bodyEl.style.display = 'flex';
            if (st.running && st.pairToken) {
                const liteUrl = buildLiteCompanionQrUrl(origin, st.pairToken);
                renderQrIntoBox(liteUrl, 'Mã QR Lite Companion');
            } else {
                activeDisplayUrl = '';
                urlCodeEl.textContent = '';
                copyBtn.disabled = true;
                httpTipEl.style.display = 'none';
                if (st.state === 'starting') {
                    svgBoxEl.textContent = '⏳ Đang khởi động PC Host...';
                } else if (needsTakeover) {
                    svgBoxEl.textContent = 'Tab PC khác đang giữ quyền Host — bấm "Chiếm quyền Host" để hiển thị mã QR tại tab này.';
                } else if (st.state === 'error') {
                    const errDetail = String(st.error || st.lastError || 'lỗi PC Host').trim();
                    svgBoxEl.textContent = `Không thể tạo mã QR Lite (${errDetail}).`;
                } else {
                    svgBoxEl.textContent = 'PC Host đang tắt — bật công tắc PC Host ở trên để tạo mã QR Lite.';
                }
            }
            return;
        }

        litePanelEl.style.display = 'none';
        liteFallbackEl.style.display = 'none';
        if (fullDescEl) fullDescEl.style.display = 'block';

        if (lanInfoError) {
            bodyEl.style.display = 'none';
            errorEl.textContent = lanInfoError.message;
            errorEl.style.display = 'block';
            return;
        }

        if (!lanInfo) {
            bodyEl.style.display = 'none';
            errorEl.style.display = 'none';
            return;
        }

        if (currentEntries.length === 0) {
            bodyEl.style.display = 'none';
            const isAndroid = String(lanInfo.hostPlatform || '').toLowerCase() === 'android';
            errorEl.textContent = isAndroid
                ? 'Không phát hiện địa chỉ IPv4 LAN trên máy chủ Android (Termux) — hãy kiểm tra Wi-Fi hoặc Điểm phát sóng.'
                : 'Không phát hiện địa chỉ IPv4 LAN — hãy kiểm tra máy tính đã kết nối Wi-Fi hoặc dây mạng LAN chưa.';
            errorEl.style.display = 'block';
            return;
        }

        errorEl.style.display = 'none';
        bodyEl.style.display = 'flex';
        renderQrIntoBox(origin, 'Mã QR truy cập SillyTavern');
    };

    const fetchLanInfo = async () => {
        const mySeq = ++reqSeq;
        lanInfoError = null;
        actionError = '';
        if (refreshBtn) refreshBtn.disabled = true;

        if (!fetchFn) {
            lanInfo = null;
            currentEntries = [];
            lanInfoError = {
                kind: 'no_fetch',
                message: '⚠️ Trình duyệt không hỗ trợ fetch() để đọc thông tin mạng LAN.',
            };
            if (refreshBtn) refreshBtn.disabled = false;
            render();
            return;
        }

        try {
            const res = await fetchFn(LAN_INFO_ENDPOINT, { cache: 'no-store' });
            if (destroyed || mySeq !== reqSeq) return;
            if (!res.ok) {
                lanInfo = null;
                currentEntries = [];
                const msg = res.status === 404
                    ? '⚠️ Server Plugin (st-lagfix-server) chưa bật hoặc chưa được cập nhật. Hãy mở ST-LagFix Optimizer để cài/cập nhật plugin và bật enableServerPlugins: true.'
                    : res.status === 403
                        ? '⚠️ Chỉ hiển thị mã QR khi mở SillyTavern trực tiếp trên máy tính (127.0.0.1 / localhost).'
                        : `⚠️ Không thể tải thông tin LAN (HTTP ${res.status}).`;
                lanInfoError = { kind: 'http', status: res.status, message: msg };
                lanInfoLoadedThisOpen = true;
                render();
                return;
            }
            let parsed;
            try {
                parsed = await res.json();
            } catch {
                if (destroyed || mySeq !== reqSeq) return;
                lanInfo = null;
                currentEntries = [];
                lanInfoError = {
                    kind: 'non_json',
                    status: res.status,
                    message: '⚠️ Phản hồi từ Server Plugin không hợp lệ (không phải JSON). Hãy kiểm tra enableServerPlugins: true và khởi động lại SillyTavern.',
                };
                lanInfoLoadedThisOpen = true;
                render();
                return;
            }
            if (destroyed || mySeq !== reqSeq) return;
            if (!parsed || parsed.ok !== true) {
                lanInfo = null;
                currentEntries = [];
                lanInfoError = {
                    kind: 'invalid',
                    message: `⚠️ Không thể tải thông tin LAN (${String(parsed?.error || 'dữ liệu không hợp lệ')}).`,
                };
                lanInfoLoadedThisOpen = true;
                render();
                return;
            }

            lanInfo = parsed;
            lanInfoError = null;
            lanInfoLoadedThisOpen = true;
            currentEntries = normalizeLanInfoEntries(parsed);
            populateNicSelect();
            render();
        } catch (err) {
            if (destroyed || mySeq !== reqSeq) return;
            lanInfo = null;
            currentEntries = [];
            lanInfoError = {
                kind: 'network',
                message: `⚠️ Không thể kết nối Server Plugin (${String(err?.message || 'lỗi mạng')}).`,
            };
            lanInfoLoadedThisOpen = true;
            render();
        } finally {
            if (!destroyed && mySeq === reqSeq && refreshBtn) {
                refreshBtn.disabled = false;
            }
        }
    };

    /**
     * @param {'lite' | 'full'} nextMode
     */
    const switchMode = async (nextMode) => {
        const normalized = nextMode === 'full' ? 'full' : 'lite';
        currentMode = normalized;
        actionError = '';
        render();
        emitState();
        if (normalized === 'lite') {
            await ensureLiteHostReady();
        }
    };

    const ensureDomMounted = () => {
        if (backdropEl || !doc || typeof doc.createElement !== 'function' || !doc.body) return;

        const existing = typeof doc.getElementById === 'function'
            ? doc.getElementById('st_sb_lan_qr_modal_backdrop')
            : null;
        if (existing && typeof existing.remove === 'function') {
            existing.remove();
        }

        backdropEl = doc.createElement('div');
        backdropEl.id = 'st_sb_lan_qr_modal_backdrop';
        backdropEl.className = 'st-qr-modal-backdrop';
        backdropEl.setAttribute('role', 'dialog');
        backdropEl.setAttribute('aria-modal', 'true');
        backdropEl.setAttribute('aria-labelledby', 'st_sb_qr_modal_title');
        backdropEl.style.position = 'fixed';
        backdropEl.style.inset = '0';
        backdropEl.style.zIndex = '10060';
        backdropEl.style.background = 'rgba(4, 8, 16, 0.76)';
        backdropEl.style.display = 'none';
        backdropEl.style.alignItems = 'center';
        backdropEl.style.justifyContent = 'center';
        backdropEl.style.padding = '16px';
        backdropEl.style.boxSizing = 'border-box';
        if (typeof backdropEl.style?.setProperty === 'function') {
            backdropEl.style.setProperty('--st-cc-bg', '#0b111c');
            backdropEl.style.setProperty('--st-cc-surface', '#121a29');
            backdropEl.style.setProperty('--st-cc-surface-elev', '#182336');
            backdropEl.style.setProperty('--st-cc-border', '#24344d');
            backdropEl.style.setProperty('--st-cc-text', '#edf2f9');
            backdropEl.style.setProperty('--st-cc-muted', '#94a6bf');
            backdropEl.style.setProperty('--st-cc-accent', '#38bdf8');
            backdropEl.style.setProperty('--st-cc-accent-hover', 'rgba(56, 189, 248, 0.25)');
        }

        const dialog = doc.createElement('div');
        dialog.id = 'st_sb_lan_qr_modal_dialog';
        dialog.className = 'st-qr-modal-dialog';
        dialog.style.width = '100%';
        dialog.style.maxWidth = '460px';
        dialog.style.maxHeight = '90vh';
        dialog.style.overflowY = 'auto';
        dialog.style.borderRadius = '12px';
        dialog.style.background = 'var(--st-cc-bg, #0f172a)';
        dialog.style.border = '1px solid var(--st-cc-border, rgba(148,163,184,0.32))';
        dialog.style.color = 'var(--st-cc-text, #e2e8f0)';
        dialog.style.padding = '14px 16px';
        dialog.style.display = 'flex';
        dialog.style.flexDirection = 'column';
        dialog.style.gap = '10px';
        dialog.style.boxSizing = 'border-box';

        const header = doc.createElement('div');
        header.className = 'st-qr-modal-header';
        header.style.display = 'flex';
        header.style.alignItems = 'center';
        header.style.justifyContent = 'space-between';
        header.style.gap = '8px';

        const title = doc.createElement('h3');
        title.id = 'st_sb_qr_modal_title';
        title.style.margin = '0';
        title.style.fontSize = '15px';
        title.style.fontWeight = '700';
        title.textContent = '📱 Kết nối Điện thoại (Wi-Fi LAN)';

        const headerActions = doc.createElement('div');
        headerActions.style.display = 'flex';
        headerActions.style.alignItems = 'center';
        headerActions.style.gap = '6px';

        refreshBtn = doc.createElement('button');
        refreshBtn.type = 'button';
        refreshBtn.id = 'st_sb_qr_modal_refresh';
        refreshBtn.className = 'menu_button';
        refreshBtn.style.width = 'auto';
        refreshBtn.style.margin = '0';
        refreshBtn.style.padding = '4px 9px';
        refreshBtn.style.fontSize = '12px';
        refreshBtn.textContent = '🔄 Làm mới';

        closeBtn = doc.createElement('button');
        closeBtn.type = 'button';
        closeBtn.id = 'st_sb_qr_modal_close';
        closeBtn.className = 'menu_button';
        closeBtn.setAttribute('aria-label', 'Đóng');
        closeBtn.style.width = 'auto';
        closeBtn.style.margin = '0';
        closeBtn.style.padding = '4px 10px';
        closeBtn.style.fontSize = '13px';
        closeBtn.textContent = '✕';

        headerActions.appendChild(refreshBtn);
        headerActions.appendChild(closeBtn);
        header.appendChild(title);
        header.appendChild(headerActions);
        dialog.appendChild(header);

        const tabBar = doc.createElement('div');
        tabBar.className = 'st-qr-modal-tabs';
        tabBar.setAttribute('role', 'tablist');
        tabBar.style.display = 'grid';
        tabBar.style.gridTemplateColumns = '1fr 1fr';
        tabBar.style.gap = '6px';

        tabLiteBtn = doc.createElement('button');
        tabLiteBtn.type = 'button';
        tabLiteBtn.id = 'st_sb_qr_tab_lite';
        tabLiteBtn.className = 'st-qr-modal-tab';
        tabLiteBtn.setAttribute('role', 'tab');
        tabLiteBtn.setAttribute('data-mode', 'lite');
        tabLiteBtn.setAttribute('aria-selected', 'true');
        tabLiteBtn.style.padding = '7px 8px';
        tabLiteBtn.style.borderRadius = '8px';
        tabLiteBtn.style.border = '1px solid rgba(56,189,248,0.65)';
        tabLiteBtn.style.color = '#e2e8f0';
        tabLiteBtn.style.fontSize = '12px';
        tabLiteBtn.style.fontWeight = '600';
        tabLiteBtn.style.cursor = 'pointer';
        tabLiteBtn.textContent = '⚡ Lite Companion (Khuyên dùng)';

        tabFullBtn = doc.createElement('button');
        tabFullBtn.type = 'button';
        tabFullBtn.id = 'st_sb_qr_tab_full';
        tabFullBtn.className = 'st-qr-modal-tab';
        tabFullBtn.setAttribute('role', 'tab');
        tabFullBtn.setAttribute('data-mode', 'full');
        tabFullBtn.setAttribute('aria-selected', 'false');
        tabFullBtn.style.padding = '7px 8px';
        tabFullBtn.style.borderRadius = '8px';
        tabFullBtn.style.border = '1px solid rgba(148,163,184,0.28)';
        tabFullBtn.style.color = '#e2e8f0';
        tabFullBtn.style.fontSize = '12px';
        tabFullBtn.style.fontWeight = '600';
        tabFullBtn.style.cursor = 'pointer';
        tabFullBtn.textContent = '🌐 ST Gốc (100% Giao Diện • Siêu Tối Ưu Mobile)';

        tabBar.appendChild(tabLiteBtn);
        tabBar.appendChild(tabFullBtn);
        dialog.appendChild(tabBar);

        fullDescEl = doc.createElement('div');
        fullDescEl.id = 'st_sb_qr_full_desc';
        fullDescEl.style.display = 'none';
        fullDescEl.style.padding = '8px 10px';
        fullDescEl.style.borderRadius = '8px';
        fullDescEl.style.background = 'rgba(16,185,129,0.12)';
        fullDescEl.style.border = '1px solid rgba(52,211,153,0.38)';
        fullDescEl.style.color = '#d1fae5';
        fullDescEl.style.fontSize = '12px';
        fullDescEl.style.lineHeight = '1.45';
        fullDescEl.textContent = 'Mở giao diện SillyTavern gốc giống hệt PC (đủ 9 tab & bảng thẻ) kèm tự động Siêu Tối Ưu iOS/Mobile LAN (chặn script toàn cục nặng, lọc extension PC ngoài lõi, rút gọn truyền tải LAN không mất save & gom nút nổi).';
        dialog.appendChild(fullDescEl);

        liteFallbackEl = doc.createElement('div');
        liteFallbackEl.id = 'st_sb_qr_lite_fallback';
        liteFallbackEl.className = 'st-qr-modal-fallback';
        liteFallbackEl.style.display = 'none';
        liteFallbackEl.style.flexDirection = 'column';
        liteFallbackEl.style.gap = '8px';
        liteFallbackEl.style.padding = '10px 12px';
        liteFallbackEl.style.borderRadius = '8px';
        liteFallbackEl.style.background = 'rgba(245,158,11,0.14)';
        liteFallbackEl.style.border = '1px solid rgba(245,158,11,0.45)';
        liteFallbackEl.style.color = '#fde68a';
        liteFallbackEl.style.fontSize = '12.5px';
        liteFallbackEl.style.lineHeight = '1.45';

        liteFallbackMsgEl = doc.createElement('div');
        liteFallbackMsgEl.id = 'st_sb_qr_lite_fallback_msg';

        fallbackToFullBtn = doc.createElement('button');
        fallbackToFullBtn.type = 'button';
        fallbackToFullBtn.id = 'st_sb_qr_fallback_to_full';
        fallbackToFullBtn.className = 'menu_button';
        fallbackToFullBtn.style.width = 'auto';
        fallbackToFullBtn.style.alignSelf = 'flex-start';
        fallbackToFullBtn.style.margin = '0';
        fallbackToFullBtn.style.padding = '5px 12px';
        fallbackToFullBtn.style.fontSize = '12px';
        fallbackToFullBtn.textContent = '🌐 Chuyển sang ST Đầy Đủ (LAN)';

        liteFallbackEl.appendChild(liteFallbackMsgEl);
        liteFallbackEl.appendChild(fallbackToFullBtn);
        dialog.appendChild(liteFallbackEl);

        litePanelEl = doc.createElement('div');
        litePanelEl.id = 'st_sb_qr_lite_panel';
        litePanelEl.className = 'st-qr-modal-lite-panel';
        litePanelEl.style.display = 'flex';
        litePanelEl.style.flexDirection = 'column';
        litePanelEl.style.gap = '8px';
        litePanelEl.style.padding = '9px 10px';
        litePanelEl.style.borderRadius = '8px';
        litePanelEl.style.background = 'rgba(30,41,59,0.65)';
        litePanelEl.style.border = '1px solid rgba(56,189,248,0.28)';
        litePanelEl.style.fontSize = '12px';

        const hostRow = doc.createElement('div');
        hostRow.style.display = 'flex';
        hostRow.style.alignItems = 'center';
        hostRow.style.justifyContent = 'space-between';
        hostRow.style.gap = '8px';
        hostRow.style.flexWrap = 'wrap';

        hostStatusEl = doc.createElement('span');
        hostStatusEl.id = 'st_sb_qr_host_status';
        hostStatusEl.style.fontWeight = '600';
        hostStatusEl.textContent = '● Đã tắt';

        const hostToggleLabel = doc.createElement('label');
        hostToggleLabel.style.display = 'inline-flex';
        hostToggleLabel.style.alignItems = 'center';
        hostToggleLabel.style.gap = '6px';
        hostToggleLabel.style.margin = '0';
        hostToggleLabel.style.cursor = 'pointer';

        const hostToggleText = doc.createElement('span');
        hostToggleText.textContent = 'PC Host';

        const hostSwitchSpan = doc.createElement('span');
        hostSwitchSpan.className = 'st-cc-switch';

        hostToggleEl = doc.createElement('input');
        hostToggleEl.type = 'checkbox';
        hostToggleEl.id = 'st_sb_qr_host_toggle';
        hostToggleEl.setAttribute('role', 'switch');
        hostToggleEl.setAttribute('aria-label', 'Bật hoặc tắt PC Host');

        const hostSlider = doc.createElement('span');
        hostSlider.className = 'st-cc-switch-slider';

        hostSwitchSpan.appendChild(hostToggleEl);
        hostSwitchSpan.appendChild(hostSlider);
        hostToggleLabel.appendChild(hostToggleText);
        hostToggleLabel.appendChild(hostSwitchSpan);

        hostRow.appendChild(hostStatusEl);
        hostRow.appendChild(hostToggleLabel);
        litePanelEl.appendChild(hostRow);

        takeoverBtn = doc.createElement('button');
        takeoverBtn.type = 'button';
        takeoverBtn.id = 'st_sb_qr_takeover_btn';
        takeoverBtn.className = 'menu_button';
        takeoverBtn.style.display = 'none';
        takeoverBtn.style.width = 'auto';
        takeoverBtn.style.alignSelf = 'flex-start';
        takeoverBtn.style.margin = '0';
        takeoverBtn.style.padding = '5px 12px';
        takeoverBtn.style.fontSize = '12px';
        takeoverBtn.textContent = '⚡ Chiếm quyền Host';
        litePanelEl.appendChild(takeoverBtn);

        const secRow = doc.createElement('div');
        secRow.style.display = 'flex';
        secRow.style.alignItems = 'center';
        secRow.style.justifyContent = 'space-between';
        secRow.style.gap = '8px';
        secRow.style.flexWrap = 'wrap';

        const pinLabel = doc.createElement('label');
        pinLabel.style.display = 'inline-flex';
        pinLabel.style.alignItems = 'center';
        pinLabel.style.gap = '6px';
        pinLabel.style.margin = '0';
        pinLabel.style.cursor = 'pointer';

        const pinSwitchSpan = doc.createElement('span');
        pinSwitchSpan.className = 'st-cc-switch';

        pinToggleEl = doc.createElement('input');
        pinToggleEl.type = 'checkbox';
        pinToggleEl.id = 'st_sb_qr_pin_toggle';
        pinToggleEl.setAttribute('role', 'switch');
        pinToggleEl.setAttribute('aria-label', 'Bật mã PIN 6 số');

        const pinSlider = doc.createElement('span');
        pinSlider.className = 'st-cc-switch-slider';

        const pinText = doc.createElement('span');
        pinText.textContent = 'Bật mã PIN 6 số';

        pinSwitchSpan.appendChild(pinToggleEl);
        pinSwitchSpan.appendChild(pinSlider);
        pinLabel.appendChild(pinSwitchSpan);
        pinLabel.appendChild(pinText);

        revokeBtn = doc.createElement('button');
        revokeBtn.type = 'button';
        revokeBtn.id = 'st_sb_qr_revoke_btn';
        revokeBtn.className = 'menu_button';
        revokeBtn.style.width = 'auto';
        revokeBtn.style.margin = '0';
        revokeBtn.style.padding = '4px 10px';
        revokeBtn.style.fontSize = '11.5px';
        revokeBtn.textContent = '↻ Đổi mã / Ngắt mọi thiết bị';

        secRow.appendChild(pinLabel);
        secRow.appendChild(revokeBtn);
        litePanelEl.appendChild(secRow);

        pinBoxEl = doc.createElement('div');
        pinBoxEl.id = 'st_sb_qr_pin_box';
        pinBoxEl.style.display = 'none';
        pinBoxEl.style.alignItems = 'center';
        pinBoxEl.style.justifyContent = 'center';
        pinBoxEl.style.gap = '8px';
        pinBoxEl.style.padding = '6px 10px';
        pinBoxEl.style.borderRadius = '6px';
        pinBoxEl.style.background = 'rgba(15,23,42,0.75)';
        pinBoxEl.style.border = '1px solid rgba(56,189,248,0.45)';

        const pinBoxLabel = doc.createElement('span');
        pinBoxLabel.textContent = 'Mã PIN 6 số:';

        pinCodeEl = doc.createElement('code');
        pinCodeEl.id = 'st_sb_qr_pin_code';
        pinCodeEl.style.fontSize = '16px';
        pinCodeEl.style.fontWeight = '700';
        pinCodeEl.style.letterSpacing = '1px';
        pinCodeEl.style.color = '#7dd3fc';

        pinBoxEl.appendChild(pinBoxLabel);
        pinBoxEl.appendChild(pinCodeEl);
        litePanelEl.appendChild(pinBoxEl);

        multiUserNoteEl = doc.createElement('div');
        multiUserNoteEl.id = 'st_sb_qr_multiuser_note';
        multiUserNoteEl.style.display = 'none';
        multiUserNoteEl.style.padding = '5px 8px';
        multiUserNoteEl.style.borderRadius = '6px';
        multiUserNoteEl.style.background = 'rgba(56,189,248,0.12)';
        multiUserNoteEl.style.border = '1px solid rgba(56,189,248,0.35)';
        multiUserNoteEl.style.color = '#bae6fd';
        multiUserNoteEl.style.lineHeight = '1.4';
        litePanelEl.appendChild(multiUserNoteEl);

        dialog.appendChild(litePanelEl);

        listenWarnEl = doc.createElement('div');
        listenWarnEl.id = 'st_sb_qr_listen_warn';
        listenWarnEl.style.display = 'none';
        listenWarnEl.style.padding = '6px 8px';
        listenWarnEl.style.borderRadius = '6px';
        listenWarnEl.style.background = 'rgba(245,158,11,0.16)';
        listenWarnEl.style.border = '1px solid rgba(245,158,11,0.45)';
        listenWarnEl.style.color = '#fde68a';
        listenWarnEl.style.fontSize = '12px';
        listenWarnEl.style.lineHeight = '1.45';
        dialog.appendChild(listenWarnEl);

        legacyWarnEl = doc.createElement('div');
        legacyWarnEl.id = 'st_sb_qr_legacy_warn';
        legacyWarnEl.style.display = 'none';
        legacyWarnEl.style.padding = '5px 8px';
        legacyWarnEl.style.borderRadius = '6px';
        legacyWarnEl.style.background = 'rgba(245,158,11,0.14)';
        legacyWarnEl.style.border = '1px solid rgba(245,158,11,0.38)';
        legacyWarnEl.style.color = '#fde68a';
        legacyWarnEl.style.fontSize = '12px';
        legacyWarnEl.style.lineHeight = '1.4';
        legacyWarnEl.textContent = '⚠️ Phát hiện file whitelist.txt cũ trong thư mục SillyTavern — file này ghi đè mục whitelist trong config.yaml (hãy kiểm tra hoặc đổi tên nếu điện thoại bị chặn 403).';
        dialog.appendChild(legacyWarnEl);

        wlWarnEl = doc.createElement('div');
        wlWarnEl.id = 'st_sb_qr_wl_warn';
        wlWarnEl.style.display = 'none';
        wlWarnEl.style.padding = '5px 8px';
        wlWarnEl.style.borderRadius = '6px';
        wlWarnEl.style.background = 'rgba(56,189,248,0.14)';
        wlWarnEl.style.border = '1px solid rgba(56,189,248,0.38)';
        wlWarnEl.style.color = '#bae6fd';
        wlWarnEl.style.fontSize = '12px';
        wlWarnEl.style.lineHeight = '1.4';
        wlWarnEl.textContent = 'ℹ️ whitelistMode đang bật nhưng chưa thấy dải IP LAN trong whitelist — nếu điện thoại báo 403, hãy bấm Bật LAN Gia Đình trong ST-LagFix Optimizer.';
        dialog.appendChild(wlWarnEl);

        subnetWarnEl = doc.createElement('div');
        subnetWarnEl.id = 'st_sb_qr_subnet_warn';
        subnetWarnEl.style.display = 'none';
        subnetWarnEl.style.padding = '6px 8px';
        subnetWarnEl.style.borderRadius = '6px';
        subnetWarnEl.style.background = 'rgba(245,158,11,0.14)';
        subnetWarnEl.style.border = '1px solid rgba(245,158,11,0.38)';
        subnetWarnEl.style.color = '#fde68a';
        subnetWarnEl.style.fontSize = '12px';
        subnetWarnEl.style.lineHeight = '1.4';
        dialog.appendChild(subnetWarnEl);

        errorEl = doc.createElement('div');
        errorEl.id = 'st_sb_qr_error';
        errorEl.style.display = 'none';
        errorEl.style.padding = '7px 9px';
        errorEl.style.borderRadius = '6px';
        errorEl.style.background = 'rgba(239,68,68,0.16)';
        errorEl.style.border = '1px solid rgba(248,113,113,0.45)';
        errorEl.style.color = '#fecaca';
        errorEl.style.fontSize = '12px';
        errorEl.style.lineHeight = '1.45';
        dialog.appendChild(errorEl);

        bodyEl = doc.createElement('div');
        bodyEl.id = 'st_sb_qr_body';
        bodyEl.style.display = 'none';
        bodyEl.style.flexDirection = 'column';
        bodyEl.style.gap = '8px';

        const nicRow = doc.createElement('div');
        nicRow.style.display = 'flex';
        nicRow.style.alignItems = 'center';
        nicRow.style.gap = '6px';
        nicRow.style.flexWrap = 'wrap';

        const nicLabel = doc.createElement('label');
        nicLabel.setAttribute('for', 'st_sb_qr_nic_select');
        nicLabel.style.margin = '0';
        nicLabel.style.fontSize = '12px';
        nicLabel.textContent = 'Card mạng:';

        nicSelectEl = doc.createElement('select');
        nicSelectEl.id = 'st_sb_qr_nic_select';
        nicSelectEl.className = 'text_pole';
        nicSelectEl.style.flex = '1';
        nicSelectEl.style.minWidth = '180px';
        nicSelectEl.style.margin = '0';
        nicSelectEl.style.padding = '4px 8px';
        nicSelectEl.style.fontSize = '12px';

        nicRow.appendChild(nicLabel);
        nicRow.appendChild(nicSelectEl);
        bodyEl.appendChild(nicRow);

        svgBoxEl = doc.createElement('div');
        svgBoxEl.id = 'st_sb_qr_svg_box';
        svgBoxEl.style.display = 'flex';
        svgBoxEl.style.alignItems = 'center';
        svgBoxEl.style.justifyContent = 'center';
        svgBoxEl.style.width = '204px';
        svgBoxEl.style.height = '204px';
        svgBoxEl.style.padding = '8px';
        svgBoxEl.style.borderRadius = '10px';
        svgBoxEl.style.background = '#ffffff';
        svgBoxEl.style.color = '#0f172a';
        svgBoxEl.style.fontSize = '12px';
        svgBoxEl.style.textAlign = 'center';
        svgBoxEl.style.boxSizing = 'border-box';
        svgBoxEl.style.margin = '2px auto';
        bodyEl.appendChild(svgBoxEl);

        const urlRow = doc.createElement('div');
        urlRow.style.display = 'flex';
        urlRow.style.alignItems = 'center';
        urlRow.style.justifyContent = 'center';
        urlRow.style.gap = '8px';
        urlRow.style.flexWrap = 'wrap';

        urlCodeEl = doc.createElement('code');
        urlCodeEl.id = 'st_sb_qr_url_code';
        urlCodeEl.style.fontSize = '11.5px';
        urlCodeEl.style.wordBreak = 'break-all';

        copyBtn = doc.createElement('button');
        copyBtn.type = 'button';
        copyBtn.id = 'st_sb_qr_copy_btn';
        copyBtn.className = 'menu_button';
        copyBtn.style.width = 'auto';
        copyBtn.style.margin = '0';
        copyBtn.style.padding = '4px 10px';
        copyBtn.style.fontSize = '11.5px';
        copyBtn.textContent = '📋 Sao chép link';

        urlRow.appendChild(urlCodeEl);
        urlRow.appendChild(copyBtn);
        bodyEl.appendChild(urlRow);

        httpTipEl = doc.createElement('div');
        httpTipEl.id = 'st_sb_qr_http_tip';
        httpTipEl.style.display = 'none';
        httpTipEl.style.padding = '5px 8px';
        httpTipEl.style.borderRadius = '6px';
        httpTipEl.style.background = 'rgba(56,189,248,0.12)';
        httpTipEl.style.border = '1px solid rgba(56,189,248,0.35)';
        httpTipEl.style.color = '#bae6fd';
        httpTipEl.style.fontSize = '11.5px';
        httpTipEl.style.lineHeight = '1.4';
        httpTipEl.textContent = '💡 Mẹo Wi-Fi LAN (HTTP): Nếu trình duyệt di động cảnh báo không bảo mật (HTTPS-First), hãy bấm "Tiếp tục tới trang web (HTTP)" và giữ nguyên http://.';
        bodyEl.appendChild(httpTipEl);

        dialog.appendChild(bodyEl);
        backdropEl.appendChild(dialog);
        doc.body.appendChild(backdropEl);

        backdropEl.addEventListener('click', (/** @type {any} */ evt) => {
            if (evt?.target === backdropEl) {
                close();
            }
        });
        closeBtn.addEventListener('click', () => close());
        refreshBtn.addEventListener('click', async () => {
            await fetchLanInfo();
            if (currentMode === 'lite') {
                await ensureLiteHostReady();
            }
        });
        tabLiteBtn.addEventListener('click', () => switchMode('lite'));
        tabFullBtn.addEventListener('click', () => switchMode('full'));
        fallbackToFullBtn.addEventListener('click', () => switchMode('full'));
        nicSelectEl.addEventListener('change', () => {
            selectedUrl = String(nicSelectEl.value || '');
            render();
        });
        hostToggleEl.addEventListener('change', async () => {
            actionError = '';
            const wantOn = Boolean(hostToggleEl.checked);
            if (!wantOn) {
                userManuallyStopped = true;
                if (hostHandle) {
                    hostHandle.stop();
                    hostStatus = hostHandle.getStatus();
                } else {
                    hostStatus = { state: 'idle', running: false, pairToken: '', pin: '', pinRequired: false, clientCount: 0, error: '' };
                }
                render();
                emitState();
                return;
            }
            userManuallyStopped = false;
            hostBusy = true;
            render();
            try {
                const host = await acquireHost();
                if (host && !destroyed) {
                    const started = await host.start();
                    if (!destroyed) hostStatus = started || host.getStatus();
                }
            } catch (err) {
                if (!destroyed) {
                    hostStatus = {
                        state: 'error',
                        running: false,
                        error: String(err?.message || 'Không thể bật PC Host'),
                    };
                }
            } finally {
                hostBusy = false;
                if (!destroyed) {
                    render();
                    emitState();
                }
            }
        });
        takeoverBtn.addEventListener('click', async () => {
            actionError = '';
            userManuallyStopped = false;
            hostBusy = true;
            render();
            try {
                const host = await acquireHost();
                if (host && !destroyed) {
                    const started = await host.start({ force: true });
                    if (!destroyed) hostStatus = started || host.getStatus();
                }
            } catch (err) {
                if (!destroyed) {
                    hostStatus = {
                        state: 'error',
                        running: false,
                        error: String(err?.message || 'Không thể chiếm quyền Host'),
                    };
                }
            } finally {
                hostBusy = false;
                if (!destroyed) {
                    render();
                    emitState();
                }
            }
        });
        pinToggleEl.addEventListener('change', async () => {
            if (!hostHandle) return;
            const pinRequired = Boolean(pinToggleEl.checked);
            actionError = '';
            hostBusy = true;
            render();
            try {
                const res = await hostHandle.rotatePairing({ pinRequired });
                if (!destroyed) {
                    hostStatus = hostHandle.getStatus();
                    if (res && res.ok === false) {
                        actionError = `⚠️ Không thể đổi cấu hình PIN (${String(res.error || 'yêu cầu thất bại')}).`;
                    }
                }
            } catch (err) {
                if (!destroyed) {
                    hostStatus = hostHandle.getStatus();
                    actionError = `⚠️ Không thể đổi cấu hình PIN (${String(err?.message || 'lỗi không xác định')}).`;
                }
            } finally {
                hostBusy = false;
                if (!destroyed) {
                    render();
                    emitState();
                }
            }
        });
        revokeBtn.addEventListener('click', async () => {
            if (!hostHandle) return;
            actionError = '';
            hostBusy = true;
            render();
            try {
                const res = await hostHandle.revokeAll();
                if (!destroyed) {
                    hostStatus = hostHandle.getStatus();
                    if (res && res.ok === false) {
                        actionError = `⚠️ Không thể thu hồi phiên (${String(res.error || 'yêu cầu thất bại')}).`;
                    }
                }
            } catch (err) {
                if (!destroyed) {
                    hostStatus = hostHandle.getStatus();
                    actionError = `⚠️ Không thể thu hồi phiên (${String(err?.message || 'lỗi không xác định')}).`;
                }
            } finally {
                hostBusy = false;
                if (!destroyed) {
                    render();
                    emitState();
                }
            }
        });
        copyBtn.addEventListener('click', async () => {
            if (!activeDisplayUrl) return;
            const ok = await copyUrlSafe(activeDisplayUrl, doc, nav);
            copyBtn.textContent = ok ? '✅ Đã sao chép!' : '⚠️ Không thể sao chép';
            if (copyResetTimer) clearTimeout(copyResetTimer);
            copyResetTimer = setTimeout(() => {
                copyResetTimer = null;
                if (!destroyed && copyBtn) copyBtn.textContent = '📋 Sao chép link';
            }, 1800);
        });
    };

    /**
     * @param {'lite' | 'full'} [initialMode]
     */
    const open = async (initialMode = 'lite') => {
        if (destroyed) return;
        ensureDomMounted();
        if (!backdropEl) return;

        const wasAlreadyOpen = modalOpen;
        currentMode = initialMode === 'full' ? 'full' : 'lite';
        actionError = '';
        if (!wasAlreadyOpen) {
            userManuallyStopped = false;
            lanInfoLoadedThisOpen = false;
        }
        modalOpen = true;
        backdropEl.removeAttribute('hidden');
        backdropEl.style.display = 'flex';
        attachKeyListener();
        if (hostHandle) {
            hostStatus = hostHandle.getStatus();
        }
        render();
        emitState();

        if (!lanInfoLoadedThisOpen) {
            await fetchLanInfo();
        }
        if (!destroyed && modalOpen && currentMode === 'lite') {
            await ensureLiteHostReady();
        }
    };

    const close = () => {
        if (!modalOpen) return;
        modalOpen = false;
        detachKeyListener();
        if (backdropEl) {
            backdropEl.setAttribute('hidden', '');
            backdropEl.style.display = 'none';
        }
        emitState();
    };

    const destroy = () => {
        if (destroyed) return;
        close();
        destroyed = true;
        reqSeq++;
        hostAcquirePromise = null;
        if (copyResetTimer) {
            clearTimeout(copyResetTimer);
            copyResetTimer = null;
        }
        if (hostUnsub) {
            try {
                hostUnsub();
            } catch {}
            hostUnsub = null;
        }
        if (backdropEl) {
            backdropEl.remove();
            backdropEl = null;
        }
    };

    return {
        open,
        close,
        isOpen: () => modalOpen,
        getMode: () => currentMode,
        destroy,
    };
}

/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
// @ts-check

export const LAN_INFO_ENDPOINT = '/api/plugins/st-lagfix-server/lan-info';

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
]);

const MAX_QR_BYTES = 62;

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
 * Encodes UTF-8 text into a standard ISO/IEC 18004 QR matrix (Byte mode, EC Level M, Versions 1-4).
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
        throw new RangeError(`QR payload exceeds maximum length (${payload.length} bytes; max ${MAX_QR_BYTES} bytes for Version 4-M).`);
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
            qrBox.textContent = 'Đường dẫn dài hơn 62 byte — hãy bấm Sao chép link bên dưới.';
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

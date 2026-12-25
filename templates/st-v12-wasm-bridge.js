// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
// ST-LagFix v12.2.0 Deep Module: Single Rust-WASM Math Bridge with Silent JS Fallback
// Exports streaming XXH3-128, shared UTF-16 Aho-Corasick (4 slots),
// and table-verified Vietnamese fold. Always fails open to pure JS when WASM is absent, corrupted,
// ABI-mismatched, or disabled.

export const EXPECTED_ABI_VERSION = 1;

/**
 * @returns {Promise<void>}
 */
function yieldFallback() {
    if (typeof MessageChannel === 'function') {
        try {
            const ch = new MessageChannel();
            return new Promise((resolve) => {
                ch.port1.onmessage = () => {
                    ch.port1.onmessage = null;
                    try { ch.port1.close(); } catch {}
                    try { ch.port2.close(); } catch {}
                    resolve(undefined);
                };
                try {
                    ch.port2.postMessage(null);
                } catch {
                    ch.port1.onmessage = null;
                    try { ch.port1.close(); } catch {}
                    try { ch.port2.close(); } catch {}
                    setTimeout(resolve, 0);
                }
            });
        } catch {}
    }
    return new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * @returns {Promise<void>}
 */
export function yieldToMain() {
    const sch = /** @type {any} */ (globalThis).scheduler;
    if (sch && typeof sch.yield === 'function') {
        try {
            return Promise.resolve(sch.yield()).catch(() => yieldFallback());
        } catch {}
    }
    return yieldFallback();
}
const WASM_ASSET_VERSION = '14.0.2';
const EXPECTED_IO_CAP = 262_144;
const EXPECTED_AUX_CAP = 65_536;
const MAX_U16_PER_IO = EXPECTED_IO_CAP >>> 1; // 131072
const MAX_FOLD_U16 = EXPECTED_AUX_CAP >>> 1; // 32768
const MAX_WASM_AC_PATTERNS = 32_768;
const MAX_WASM_AC_SLOT_CHARS = 262_144;

const HEX_LUT = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0'));

const PRIME32_1 = 0x9E3779B1n;
const PRIME32_2 = 0x85EBCA77n;
const PRIME32_3 = 0xC2B2AE3Dn;
const PRIME64_1 = 0x9E3779B185EBCA87n;
const PRIME64_2 = 0xC2B2AE3D27D4EB4Fn;
const PRIME64_3 = 0x165667B19E3779F9n;
const PRIME64_4 = 0x85EBCA77C2B2AE63n;
const PRIME64_5 = 0x27D4EB2F165667C5n;
const MASK64 = 0xFFFFFFFFFFFFFFFFn;
const MASK32 = 0xFFFFFFFFn;

const DEFAULT_SECRET = new Uint8Array([
    0xb8, 0xfe, 0x6c, 0x39, 0x23, 0xa4, 0x4b, 0xbe, 0x7c, 0x01, 0x81, 0x2c, 0xf7, 0x21, 0xad, 0x1c,
    0xde, 0xd4, 0x6d, 0xe9, 0x83, 0x90, 0x97, 0xdb, 0x72, 0x40, 0xa4, 0xa4, 0xb7, 0xb3, 0x67, 0x1f,
    0xcb, 0x79, 0xe6, 0x4e, 0xcc, 0xc0, 0xe5, 0x78, 0x82, 0x5a, 0xd0, 0x7d, 0xcc, 0xff, 0x72, 0x21,
    0xb8, 0x08, 0x46, 0x74, 0xf7, 0x43, 0x24, 0x8e, 0xe0, 0x35, 0x90, 0xe6, 0x81, 0x3a, 0x26, 0x4c,
    0x3c, 0x28, 0x52, 0xbb, 0x91, 0xc3, 0x00, 0xcb, 0x88, 0xd0, 0x65, 0x8b, 0x1b, 0x53, 0x2e, 0xa3,
    0x71, 0x64, 0x48, 0x97, 0xa2, 0x0d, 0xf9, 0x4e, 0x38, 0x19, 0xef, 0x46, 0xa9, 0xde, 0xac, 0xd8,
    0xa8, 0xfa, 0x76, 0x3f, 0xe3, 0x9c, 0x34, 0x3f, 0xf9, 0xdc, 0xbb, 0xc7, 0xc7, 0x0b, 0x4f, 0x1d,
    0x8a, 0x51, 0xe0, 0x4b, 0xcd, 0xb4, 0x59, 0x31, 0xc8, 0x9f, 0x7e, 0xc9, 0xd9, 0x78, 0x73, 0x64,
    0xea, 0xc5, 0xac, 0x83, 0x34, 0xd3, 0xeb, 0xc3, 0xc5, 0x81, 0xa0, 0xff, 0xfa, 0x13, 0x63, 0xeb,
    0x17, 0x0d, 0xdd, 0x51, 0xb7, 0xf0, 0xda, 0x49, 0xd3, 0x16, 0x55, 0x26, 0x29, 0xd4, 0x68, 0x9e,
    0x2b, 0x16, 0xbe, 0x58, 0x7d, 0x47, 0xa1, 0xfc, 0x8f, 0xf8, 0xb8, 0xd1, 0x7a, 0xd0, 0x31, 0xce,
    0x45, 0xcb, 0x3a, 0x8f, 0x95, 0x16, 0x04, 0x28, 0xaf, 0xd7, 0xfb, 0xca, 0xbb, 0x4b, 0x40, 0x7e,
]);

/**
 * @typedef {{
 *   instance: WebAssembly.Instance | null,
 *   exports: Record<string, any> | null,
 *   memory: WebAssembly.Memory | null,
 *   ioPtr: number,
 *   auxPtr: number,
 *   abiVersion: number,
 *   ready: boolean,
 *   initPromise: Promise<{ ready: boolean, backend: string, abiVersion?: number, reason?: string }> | null,
 *   failed: boolean,
 *   lastError: string,
 *   ops: number,
 *   fallbacks: number,
 *   overrideSource: (() => Promise<Uint8Array | ArrayBuffer> | Uint8Array | ArrayBuffer) | Uint8Array | ArrayBuffer | null,
 *   forceDisabled: boolean,
 *   slotOwners: string[],
 *   slotPatCounts: number[],
 *   slotPatChars: number[],
 * }} WasmState
 */

/** @type {WasmState} */
let wasmState = {
    instance: null,
    exports: null,
    memory: null,
    ioPtr: 0,
    auxPtr: 0,
    abiVersion: 0,
    ready: false,
    initPromise: null,
    failed: false,
    lastError: '',
    ops: 0,
    fallbacks: 0,
    overrideSource: null,
    forceDisabled: false,
    slotOwners: ['', '', '', ''],
    slotPatCounts: [0, 0, 0, 0],
    slotPatChars: [0, 0, 0, 0],
};

/** @type {Promise<any>} */
let asyncHashQueue = Promise.resolve();

function isWasmDisabled() {
    if (wasmState.forceDisabled) return true;
    if (globalThis.__ST_V12_DISABLE_WASM_CORE__ === true) return true;
    if (globalThis.__ST_V12_DISABLE_WASM_CORE__ === false) return false;
    if (typeof self !== 'undefined' && typeof self.location?.search === 'string' && /(?:^|[?&])wasm=0(?:&|$)/.test(self.location.search)) {
        return true;
    }
    if (typeof localStorage !== 'undefined') {
        try {
            const raw = localStorage.getItem('st_speedboost_prefs_v2');
            if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed && parsed.wasmCore === false) return true;
            }
        } catch {}
    }
    return false;
}

/** @type {{ buf: ArrayBuffer | null, u8: Uint8Array, u16: Uint16Array, u32: Uint32Array, dv: DataView }} */
let memViewCache = /** @type {any} */ ({ buf: null, u8: null, u16: null, u32: null, dv: null });

/**
 * @returns {{ buf: ArrayBuffer | null, u8: Uint8Array, u16: Uint16Array, u32: Uint32Array, dv: DataView }}
 */
function getMemViews() {
    const buf = /** @type {WebAssembly.Memory} */ (wasmState.memory).buffer;
    if (memViewCache.buf === buf) return memViewCache;
    memViewCache = {
        buf,
        u8: new Uint8Array(buf),
        u16: new Uint16Array(buf),
        u32: new Uint32Array(buf),
        dv: new DataView(buf),
    };
    return memViewCache;
}

/**
 * @param {Uint8Array} u8
 * @param {number} offset
 * @returns {string}
 */
function formatHex16(u8, offset) {
    let out = '';
    for (let i = 0; i < 16; i++) out += HEX_LUT[u8[offset + i]];
    return out;
}

// Minimal valid WASM module containing a single v128.const instruction.
const SIMD128_PROBE_BYTES = new Uint8Array([
    0x00, 0x61, 0x73, 0x6d,
    0x01, 0x00, 0x00, 0x00,
    0x01, 0x05, 0x01,
    0x60, 0x00, 0x01, 0x7b,
    0x03, 0x02, 0x01, 0x00,
    0x0a, 0x16, 0x01,
    0x14, 0x00,
    0xfd, 0x0c,
    0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    0x0b,
]);

/**
 * @returns {boolean}
 */
export function isWasmSimdSupported() {
    try {
        return typeof WebAssembly !== 'undefined'
            && typeof WebAssembly.validate === 'function'
            && WebAssembly.validate(SIMD128_PROBE_BYTES);
    } catch {
        return false;
    }
}

/**
 * @param {string} [wasmUrl]
 * @param {Uint8Array | ArrayBuffer} [wasmBytes]
 * @returns {Promise<WebAssembly.Module>}
 */
async function loadAndCompileWasmModule(wasmUrl, wasmBytes) {
    if (wasmBytes !== undefined) {
        if (!(wasmBytes instanceof Uint8Array || wasmBytes instanceof ArrayBuffer)) {
            throw new Error('Invalid WASM byte source');
        }
        return await WebAssembly.compile(wasmBytes);
    }
    if (wasmState.overrideSource) {
        const bytes = typeof wasmState.overrideSource === 'function'
            ? await wasmState.overrideSource()
            : wasmState.overrideSource;
        if (!(bytes instanceof Uint8Array || bytes instanceof ArrayBuffer)) {
            throw new Error('Invalid WASM byte source');
        }
        return await WebAssembly.compile(bytes);
    }
    const url = wasmUrl || `/scripts/st-lagfix-core.wasm?v=${WASM_ASSET_VERSION}`;
    if (typeof fetch === 'function' && (typeof window !== 'undefined' || typeof self !== 'undefined')) {
        const res = await fetch(url, { cache: 'default' });
        if (!res.ok) throw new Error(`HTTP ${res.status} loading ${url}`);
        const contentType = String(res.headers?.get?.('content-type') || '').toLowerCase();
        const mediaType = contentType.split(';')[0].trim();
        if (typeof WebAssembly.compileStreaming === 'function' && mediaType === 'application/wasm') {
            let fallbackRes = null;
            if (typeof res.clone === 'function') {
                try { fallbackRes = res.clone(); } catch {}
            }
            try {
                const mod = await WebAssembly.compileStreaming(res);
                fallbackRes?.body?.cancel?.().catch(() => {});
                return mod;
            } catch {
                if (fallbackRes) {
                    return await WebAssembly.compile(await fallbackRes.arrayBuffer());
                }
                const retryRes = await fetch(url, { cache: 'default' });
                if (!retryRes.ok) throw new Error(`HTTP ${retryRes.status} loading ${url}`);
                return await WebAssembly.compile(await retryRes.arrayBuffer());
            }
        }
        return await WebAssembly.compile(await res.arrayBuffer());
    }
    const fs = await import(/* @vite-ignore */ 'node:fs');
    const nodeUrl = await import(/* @vite-ignore */ 'node:url');
    const wasmPath = nodeUrl.fileURLToPath(new URL('./st-lagfix-core.wasm', import.meta.url));
    const buf = fs.readFileSync(wasmPath);
    return await WebAssembly.compile(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength));
}

/**
 * @param {{ wasmUrl?: string, wasmBytes?: Uint8Array | ArrayBuffer }} [options]
 * @returns {Promise<{ ready: boolean, backend: string, abiVersion?: number, reason?: string }>}
 */
export async function initWasmCore({ wasmUrl, wasmBytes } = {}) {
    if (isWasmDisabled()) {
        return { ready: false, backend: 'js-fallback', reason: 'disabled' };
    }
    if (!isWasmSimdSupported()) {
        return { ready: false, backend: 'js', reason: 'simd128_unsupported' };
    }
    if (wasmState.ready && wasmState.exports) {
        return { ready: true, backend: 'wasm', abiVersion: wasmState.abiVersion };
    }
    if (wasmState.failed) {
        return { ready: false, backend: 'js-fallback', reason: wasmState.lastError || 'previously-failed' };
    }
    if (wasmState.initPromise) {
        return await wasmState.initPromise;
    }

    wasmState.initPromise = (async () => {
        try {
            const mod = await loadAndCompileWasmModule(wasmUrl, wasmBytes);
            const imports = WebAssembly.Module.imports(mod);
            if (imports.length > 0) {
                throw new Error(`Rejected WASM with ${imports.length} unexpected import(s)`);
            }
            const instance = await WebAssembly.instantiate(mod, {});
            const exp = /** @type {Record<string, any>} */ (instance.exports);
            if (!exp || typeof exp.abi_version !== 'function') {
                throw new Error('Missing abi_version export');
            }
            const abi = exp.abi_version() >>> 0;
            if (abi !== EXPECTED_ABI_VERSION) {
                throw new Error(`ABI mismatch: expected ${EXPECTED_ABI_VERSION}, got ${abi}`);
            }
            if (exp.io_buf_cap() !== EXPECTED_IO_CAP || exp.aux_buf_cap() !== EXPECTED_AUX_CAP) {
                throw new Error('Unexpected WASM static buffer capacity');
            }
            if (!exp.memory) {
                throw new Error('Missing WASM linear memory export');
            }
            wasmState.instance = instance;
            wasmState.exports = exp;
            wasmState.memory = /** @type {WebAssembly.Memory} */ (exp.memory);
            wasmState.ioPtr = exp.io_buf_ptr() >>> 0;
            wasmState.auxPtr = exp.aux_buf_ptr() >>> 0;
            wasmState.abiVersion = abi;
            wasmState.ready = true;
            wasmState.failed = false;
            wasmState.lastError = '';
            return { ready: true, backend: 'wasm', abiVersion: abi };
        } catch (err) {
            wasmState.ready = false;
            wasmState.failed = true;
            wasmState.lastError = String(err?.message || err);
            wasmState.fallbacks++;
            return { ready: false, backend: 'js-fallback', reason: wasmState.lastError };
        } finally {
            wasmState.initPromise = null;
        }
    })();

    return await wasmState.initPromise;
}

/**
 * @param {boolean} enabled
 * @returns {void}
 */
export function setWasmCoreEnabled(enabled) {
    const on = Boolean(enabled);
    wasmState.forceDisabled = !on;
    globalThis.__ST_V12_DISABLE_WASM_CORE__ = !on;
}

/**
 * @returns {boolean}
 */
export function isWasmCoreReady() {
    return !isWasmDisabled() && wasmState.ready && Boolean(wasmState.exports);
}

/**
 * @returns {'wasm' | 'js'}
 */
export function getHashBackend() {
    return isWasmCoreReady() ? 'wasm' : 'js';
}

/**
 * @param {number} [timeoutMs]
 * @returns {Promise<boolean>}
 */
export async function awaitWasmReady(timeoutMs = 80) {
    if (isWasmCoreReady()) return true;
    if (isWasmDisabled() || wasmState.failed || !wasmState.initPromise) return false;
    const waitMs = Math.max(1, Number(timeoutMs) || 80);
    let tid = null;
    try {
        await Promise.race([
            wasmState.initPromise,
            new Promise((resolve) => {
                tid = setTimeout(resolve, waitMs);
            }),
        ]);
    } catch {} finally {
        if (tid !== null) clearTimeout(tid);
    }
    return isWasmCoreReady();
}

/**
 * @returns {{ ready: boolean, backend: string, disabled: boolean, abiVersion: number, memoryBytes: number, ops: number, fallbacks: number, lastError: string }}
 */
export function getWasmCoreStats() {
    const ready = isWasmCoreReady();
    return {
        ready,
        backend: ready ? 'wasm' : 'js-fallback',
        disabled: isWasmDisabled(),
        abiVersion: wasmState.abiVersion,
        memoryBytes: wasmState.memory ? wasmState.memory.buffer.byteLength : 0,
        ops: wasmState.ops,
        fallbacks: wasmState.fallbacks,
        lastError: wasmState.lastError,
    };
}

/**
 * @param {{ overrideSource?: WasmState['overrideSource'], forceDisabled?: boolean }} [options]
 * @returns {void}
 */
export function resetWasmCoreForTest({ overrideSource = null, forceDisabled = false } = {}) {
    memViewCache = /** @type {any} */ ({ buf: null, u8: null, u16: null, u32: null, dv: null });
    wasmState = {
        instance: null,
        exports: null,
        memory: null,
        ioPtr: 0,
        auxPtr: 0,
        abiVersion: 0,
        ready: false,
        initPromise: null,
        failed: false,
        lastError: '',
        ops: 0,
        fallbacks: 0,
        overrideSource,
        forceDisabled: Boolean(forceDisabled),
        slotOwners: ['', '', '', ''],
        slotPatCounts: [0, 0, 0, 0],
        slotPatChars: [0, 0, 0, 0],
    };
}

// ============================================================================
// Pure-JS Fallbacks & Bit-Exact Reference XXH3-128 (BigInt)
// ============================================================================

function jsHashStrPair(s) {
    const str = String(s ?? '');
    const len = str.length;
    let h1 = (2166136261 ^ len) | 0;
    let h2 = Math.imul(3735928559 ^ len, 2654435761) | 0;
    for (let i = 0; i < len; i++) {
        const c = str.charCodeAt(i);
        h1 = Math.imul(h1 ^ c, 16777619);
        h2 = Math.imul(h2 ^ ((c << 5) ^ i), 2246822519);
    }
    return `${len}:${h1 >>> 0}:${h2 >>> 0}`;
}

function jsHashStr128(s) {
    const str = String(s ?? '');
    const len = str.length;
    let h1 = (2166136261 ^ len) | 0;
    let h2 = Math.imul(3735928559 ^ len, 2654435761) | 0;
    let h3 = (0x9e3779b9 ^ len) | 0;
    let h4 = Math.imul(0x85ebca6b ^ len, 0xc2b2ae35) | 0;
    for (let i = 0; i < len; i++) {
        const c = str.charCodeAt(i);
        h1 = Math.imul(h1 ^ c, 16777619);
        h2 = Math.imul(h2 ^ ((c << 5) ^ i), 2246822519);
        h3 = Math.imul((h3 << 7) ^ (h3 >>> 25) ^ (c + i), 0x85ebca6b);
        h4 = Math.imul(h4 ^ ((c << 11) + (i * 2654435761)), 0x27d4eb2f);
    }
    return `h128:${len}:${h1 >>> 0}:${h2 >>> 0}:${h3 >>> 0}:${h4 >>> 0}`;
}

function readU32LE(b, off) {
    return (b[off] | (b[off + 1] << 8) | (b[off + 2] << 16) | (b[off + 3] << 24)) >>> 0;
}

function readU64LE(b, off) {
    return BigInt(readU32LE(b, off)) | (BigInt(readU32LE(b, off + 4)) << 32n);
}

function bswap32(v) {
    return (((v & 0xff) << 24) | ((v & 0xff00) << 8) | ((v >>> 8) & 0xff00) | (v >>> 24)) >>> 0;
}

function bswap64(x) {
    const lo = bswap32(Number(x & MASK32));
    const hi = bswap32(Number((x >> 32n) & MASK32));
    return (BigInt(lo) << 32n) | BigInt(hi);
}

function rotl32(v, r) {
    return ((v << r) | (v >>> (32 - r))) >>> 0;
}

function xorshift64(v, s) {
    return v ^ (v >> BigInt(s));
}

function mul128(a, b) {
    const p = (a & MASK64) * (b & MASK64);
    return [p & MASK64, (p >> 64n) & MASK64];
}

function mul128Fold64(a, b) {
    const [lo, hi] = mul128(a, b);
    return lo ^ hi;
}

function xxh64Avalanche(h) {
    h &= MASK64;
    h ^= h >> 33n;
    h = (h * PRIME64_2) & MASK64;
    h ^= h >> 29n;
    h = (h * PRIME64_3) & MASK64;
    h ^= h >> 32n;
    return h;
}

function xxh3Avalanche(h) {
    h = xorshift64(h & MASK64, 37);
    h = (h * 0x165667919E3779F9n) & MASK64;
    return xorshift64(h, 32);
}

function refMix16B(input, inOff, sec, secOff) {
    const i0 = readU64LE(input, inOff);
    const i1 = readU64LE(input, inOff + 8);
    return mul128Fold64(i0 ^ readU64LE(sec, secOff), i1 ^ readU64LE(sec, secOff + 8));
}

function refMix32B(acc, i1, off1, i2, off2, sec, secOff) {
    let lo = (acc[0] + refMix16B(i1, off1, sec, secOff)) & MASK64;
    lo ^= (readU64LE(i2, off2) + readU64LE(i2, off2 + 8)) & MASK64;
    let hi = (acc[1] + refMix16B(i2, off2, sec, secOff + 16)) & MASK64;
    hi ^= (readU64LE(i1, off1) + readU64LE(i1, off1 + 8)) & MASK64;
    return [lo, hi];
}

function refAccumulate512(acc, input, inOff, sec, secOff) {
    for (let i = 0; i < 8; i++) {
        const dv = readU64LE(input, inOff + i * 8);
        const dk = dv ^ readU64LE(sec, secOff + i * 8);
        acc[i ^ 1] = (acc[i ^ 1] + dv) & MASK64;
        acc[i] = (acc[i] + ((dk & MASK32) * (dk >> 32n))) & MASK64;
    }
}

function refScramble(acc, sec, secOff) {
    for (let i = 0; i < 8; i++) {
        let v = xorshift64(acc[i], 47);
        v ^= readU64LE(sec, secOff + i * 8);
        acc[i] = (v * PRIME32_1) & MASK64;
    }
}

function refMergeAccs(acc, sec, secOff, start) {
    let r = start & MASK64;
    for (let i = 0; i < 8; i += 2) {
        r = (r + mul128Fold64(acc[i] ^ readU64LE(sec, secOff + i * 8), acc[i + 1] ^ readU64LE(sec, secOff + i * 8 + 8))) & MASK64;
    }
    return xxh3Avalanche(r);
}

/**
 * Pure-JS BigInt reference XXH3-128 (seed = 0), returning 32-char lowercase hex (`hi64 || lo64`).
 * @param {Uint8Array | ArrayBuffer | ArrayLike<number>} inputBytes
 * @returns {string}
 */
export function jsRefXxh3_128(inputBytes) {
    const b = inputBytes instanceof Uint8Array ? inputBytes : new Uint8Array(inputBytes);
    const len = b.length;
    const sec = DEFAULT_SECRET;
    let lo = 0n;
    let hi = 0n;
    if (len === 0) {
        lo = xxh64Avalanche(readU64LE(sec, 64) ^ readU64LE(sec, 72));
        hi = xxh64Avalanche(readU64LE(sec, 80) ^ readU64LE(sec, 88));
    } else if (len <= 3) {
        const c1 = b[0];
        const c2 = b[len >> 1];
        const c3 = b[len - 1];
        const combinedl = ((c1 << 16) | (c2 << 24) | c3 | (len << 8)) >>> 0;
        const combinedh = rotl32(bswap32(combinedl), 13);
        const bitflipl = BigInt((readU32LE(sec, 0) ^ readU32LE(sec, 4)) >>> 0);
        const bitfliph = BigInt((readU32LE(sec, 8) ^ readU32LE(sec, 12)) >>> 0);
        lo = xxh64Avalanche(BigInt(combinedl) ^ bitflipl);
        hi = xxh64Avalanche(BigInt(combinedh) ^ bitfliph);
    } else if (len <= 8) {
        const i64 = BigInt(readU32LE(b, 0)) | (BigInt(readU32LE(b, len - 4)) << 32n);
        const bitflip = readU64LE(sec, 16) ^ readU64LE(sec, 24);
        const [ml, mh] = mul128(i64 ^ bitflip, (PRIME64_1 + BigInt(len << 2)) & MASK64);
        hi = (mh + ((ml << 1n) & MASK64)) & MASK64;
        lo = xorshift64(ml ^ (hi >> 3n), 35);
        lo = (lo * 0x9FB21C651E98DF25n) & MASK64;
        lo = xorshift64(lo, 28);
        hi = xxh3Avalanche(hi);
    } else if (len <= 16) {
        const bitflipl = readU64LE(sec, 32) ^ readU64LE(sec, 40);
        const bitfliph = readU64LE(sec, 48) ^ readU64LE(sec, 56);
        const ilo = readU64LE(b, 0);
        let ihi = readU64LE(b, len - 8);
        let [ml, mh] = mul128(ilo ^ ihi ^ bitflipl, PRIME64_1);
        ml = (ml + (BigInt(len - 1) << 54n)) & MASK64;
        ihi ^= bitfliph;
        mh = (mh + ihi + ((ihi & MASK32) * (PRIME32_2 - 1n))) & MASK64;
        ml ^= bswap64(mh);
        const [hl, hh] = mul128(ml, PRIME64_2);
        lo = xxh3Avalanche(hl);
        hi = xxh3Avalanche((hh + (mh * PRIME64_2)) & MASK64);
    } else if (len <= 128) {
        let acc = [(BigInt(len) * PRIME64_1) & MASK64, 0n];
        if (len > 32) {
            if (len > 64) {
                if (len > 96) acc = refMix32B(acc, b, 48, b, len - 64, sec, 96);
                acc = refMix32B(acc, b, 32, b, len - 48, sec, 64);
            }
            acc = refMix32B(acc, b, 16, b, len - 32, sec, 32);
        }
        acc = refMix32B(acc, b, 0, b, len - 16, sec, 0);
        lo = xxh3Avalanche((acc[0] + acc[1]) & MASK64);
        hi = (0n - xxh3Avalanche((acc[0] * PRIME64_1 + acc[1] * PRIME64_4 + BigInt(len) * PRIME64_2) & MASK64)) & MASK64;
    } else if (len <= 240) {
        const nbRounds = Math.floor(len / 32);
        let acc = [(BigInt(len) * PRIME64_1) & MASK64, 0n];
        for (let i = 0; i < 4; i++) acc = refMix32B(acc, b, 32 * i, b, 32 * i + 16, sec, 32 * i);
        acc = [xxh3Avalanche(acc[0]), xxh3Avalanche(acc[1])];
        for (let i = 4; i < nbRounds; i++) acc = refMix32B(acc, b, 32 * i, b, 32 * i + 16, sec, 3 + 32 * (i - 4));
        acc = refMix32B(acc, b, len - 16, b, len - 32, sec, 192 - 17 - 16);
        lo = xxh3Avalanche((acc[0] + acc[1]) & MASK64);
        hi = (0n - xxh3Avalanche((acc[0] * PRIME64_1 + acc[1] * PRIME64_4 + BigInt(len) * PRIME64_2) & MASK64)) & MASK64;
    } else {
        const acc = [PRIME32_3, PRIME64_1, PRIME64_2, PRIME64_3, PRIME64_4, PRIME32_2, PRIME64_5, PRIME32_1];
        const nbStripesPerBlock = 16;
        const nbStripes = Math.floor((len - 1) / 64);
        for (let s = 0; s < nbStripes; s++) {
            refAccumulate512(acc, b, s * 64, sec, (s % nbStripesPerBlock) * 8);
            if ((s + 1) % nbStripesPerBlock === 0) refScramble(acc, sec, 192 - 64);
        }
        refAccumulate512(acc, b, len - 64, sec, 192 - 64 - 7);
        lo = refMergeAccs(acc, sec, 11, (BigInt(len) * PRIME64_1) & MASK64);
        hi = refMergeAccs(acc, sec, 192 - 64 - 11, (~((BigInt(len) * PRIME64_2) & MASK64)) & MASK64);
    }
    return hi.toString(16).padStart(16, '0') + lo.toString(16).padStart(16, '0');
}

// ============================================================================
// WASM Kernel Wrappers (Streaming XXH3-128, AC, Vietnamese Fold)
// ============================================================================

/**
 * @param {Uint8Array | ArrayBuffer | ArrayLike<number>} bytes
 * @returns {string | null}
 */
export function wasmXxh3_128Bytes(bytes) {
    if (!isWasmCoreReady() || !wasmState.exports) return null;
    const exp = wasmState.exports;
    const src = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    wasmState.ops++;
    exp.xxh3_reset(0, 0);
    let pos = 0;
    while (pos < src.length) {
        const take = Math.min(EXPECTED_IO_CAP, src.length - pos);
        const { u8 } = getMemViews();
        u8.set(src.subarray(pos, pos + take), wasmState.ioPtr);
        exp.xxh3_update(take);
        pos += take;
    }
    exp.xxh3_digest_to_aux();
    const { u8 } = getMemViews();
    return formatHex16(u8, wasmState.auxPtr);
}

/**
 * @param {string} str
 * @param {number} start
 * @param {number} len
 * @returns {void}
 */
function writeStringU16Chunk(str, start, len) {
    const { u16 } = getMemViews();
    const base = wasmState.ioPtr >>> 1;
    for (let i = 0; i < len; i++) {
        u16[base + i] = str.charCodeAt(start + i);
    }
}

/**
 * @param {unknown} str
 * @returns {string | null}
 */
export function wasmHashStringXxh3(str) {
    if (!isWasmCoreReady() || !wasmState.exports) return null;
    const s = String(str ?? '');
    const exp = wasmState.exports;
    wasmState.ops++;
    exp.xxh3_reset(0, 0);
    let pos = 0;
    while (pos < s.length) {
        const take = Math.min(MAX_U16_PER_IO, s.length - pos);
        writeStringU16Chunk(s, pos, take);
        exp.xxh3_update(take * 2);
        pos += take;
    }
    exp.xxh3_digest_to_aux();
    const { u8 } = getMemViews();
    return `x3:${s.length}:${formatHex16(u8, wasmState.auxPtr)}`;
}

/**
 * @param {unknown} s
 * @param {{ forceJs?: boolean } | null} [opts]
 * @returns {string}
 */
export function hashStrPair(s, opts = null) {
    const str = String(s ?? '');
    if (opts?.forceJs === true) return jsHashStrPair(str);
    const wh = wasmHashStringXxh3(str);
    if (wh !== null) return wh;
    return jsHashStrPair(str);
}

/**
 * @param {unknown} s
 * @param {{ forceJs?: boolean } | null} [opts]
 * @returns {string}
 */
export function hashStr128(s, opts = null) {
    const str = String(s ?? '');
    if (opts?.forceJs === true) return jsHashStr128(str);
    const wh = wasmHashStringXxh3(str);
    if (wh !== null) return wh;
    return jsHashStr128(str);
}

/**
 * @param {string} str
 * @param {number} budgetMs
 * @param {(() => boolean) | null} isScrollingFn
 * @param {((ms?: number) => Promise<void>) | null} waitScrollIdleFn
 * @returns {Promise<string>}
 */
async function jsHashStr128Async(str, budgetMs, isScrollingFn, waitScrollIdleFn) {
    if (str.length <= 524288) return jsHashStr128(str);
    const len = str.length;
    let h1 = (2166136261 ^ len) | 0;
    let h2 = Math.imul(3735928559 ^ len, 2654435761) | 0;
    let h3 = (0x9e3779b9 ^ len) | 0;
    let h4 = Math.imul(0x85ebca6b ^ len, 0xc2b2ae35) | 0;
    const chunkLen = 262144;
    let t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    for (let start = 0; start < len; start += chunkLen) {
        const end = Math.min(len, start + chunkLen);
        for (let i = start; i < end; i++) {
            const c = str.charCodeAt(i);
            h1 = Math.imul(h1 ^ c, 16777619);
            h2 = Math.imul(h2 ^ ((c << 5) ^ i), 2246822519);
            h3 = Math.imul((h3 << 7) ^ (h3 >>> 25) ^ (c + i), 0x85ebca6b);
            h4 = Math.imul(h4 ^ ((c << 11) + (i * 2654435761)), 0x27d4eb2f);
        }
        const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
        if (end < len && (now - t0 > budgetMs || (typeof isScrollingFn === 'function' && isScrollingFn()))) {
            if (typeof isScrollingFn === 'function' && isScrollingFn() && typeof waitScrollIdleFn === 'function') {
                await waitScrollIdleFn(120);
            } else {
                await yieldToMain();
            }
            t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
        }
    }
    return `h128:${len}:${h1 >>> 0}:${h2 >>> 0}:${h3 >>> 0}:${h4 >>> 0}`;
}

/**
 * @param {unknown} s
 * @param {number} [budgetMs]
 * @param {(() => boolean) | null} [isScrollingFn]
 * @param {((ms?: number) => Promise<void>) | null} [waitScrollIdleFn]
 * @param {{ forceJs?: boolean } | null} [opts]
 * @returns {Promise<string>}
 */
export async function hashStr128Async(s, budgetMs = 6, isScrollingFn = null, waitScrollIdleFn = null, opts = null) {
    const str = String(s ?? '');
    if (opts?.forceJs === true || !isWasmCoreReady()) {
        return jsHashStr128Async(str, budgetMs, isScrollingFn, waitScrollIdleFn);
    }
    if (str.length <= MAX_U16_PER_IO) {
        return hashStr128(str);
    }
    const run = async () => {
        if (!isWasmCoreReady() || typeof wasmState.exports?.xxh3_async_reset !== 'function') {
            return jsHashStr128Async(str, budgetMs, isScrollingFn, waitScrollIdleFn);
        }
        wasmState.ops++;
        wasmState.exports.xxh3_async_reset(0, 0);
        let pos = 0;
        let t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
        while (pos < str.length) {
            if (!isWasmCoreReady() || !wasmState.exports || !wasmState.memory) {
                wasmState.fallbacks++;
                return jsHashStr128Async(str, budgetMs, isScrollingFn, waitScrollIdleFn);
            }
            const take = Math.min(MAX_U16_PER_IO, str.length - pos);
            writeStringU16Chunk(str, pos, take);
            wasmState.exports.xxh3_async_update(take * 2);
            pos += take;
            const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
            if (pos < str.length && (now - t0 > budgetMs || (typeof isScrollingFn === 'function' && isScrollingFn()))) {
                if (typeof isScrollingFn === 'function' && isScrollingFn() && typeof waitScrollIdleFn === 'function') {
                    await waitScrollIdleFn(120);
                } else {
                    await yieldToMain();
                }
                t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
            }
        }
        if (!isWasmCoreReady() || !wasmState.exports || !wasmState.memory) {
            wasmState.fallbacks++;
            return jsHashStr128Async(str, budgetMs, isScrollingFn, waitScrollIdleFn);
        }
        wasmState.exports.xxh3_async_digest_to_aux();
        const { u8 } = getMemViews();
        return `x3:${str.length}:${formatHex16(u8, wasmState.auxPtr)}`;
    };
    const resultPromise = asyncHashQueue.then(run, run);
    asyncHashQueue = resultPromise.catch(() => {});
    return resultPromise;
}

/**
 * @param {Array<string | Uint8Array>} chunks
 * @returns {string | null}
 */
export function hashStreamingChunks(chunks) {
    if (!isWasmCoreReady() || !wasmState.exports) return null;
    const exp = wasmState.exports;
    wasmState.ops++;
    exp.xxh3_reset(0, 0);
    let totalBytes = 0;
    for (let i = 0; i < chunks.length; i++) {
        const c = chunks[i];
        if (typeof c === 'string') {
            let pos = 0;
            while (pos < c.length) {
                const take = Math.min(MAX_U16_PER_IO, c.length - pos);
                writeStringU16Chunk(c, pos, take);
                exp.xxh3_update(take * 2);
                pos += take;
                totalBytes += take * 2;
            }
        } else if (c instanceof Uint8Array) {
            let pos = 0;
            while (pos < c.length) {
                const take = Math.min(EXPECTED_IO_CAP, c.length - pos);
                const { u8 } = getMemViews();
                u8.set(c.subarray(pos, pos + take), wasmState.ioPtr);
                exp.xxh3_update(take);
                pos += take;
                totalBytes += take;
            }
        }
    }
    exp.xxh3_digest_to_aux();
    const { u8 } = getMemViews();
    return `x3b:${totalBytes}:${formatHex16(u8, wasmState.auxPtr)}`;
}

/**
 * @param {number} slot
 * @param {number} entryCount
 * @param {string} [ownerTag]
 * @returns {boolean}
 */
export function wasmAcReset(slot, entryCount, ownerTag = '') {
    if (!isWasmCoreReady() || !wasmState.exports) return false;
    const s = slot | 0;
    if (s < 0 || s >= 4) return false;
    const ok = wasmState.exports.ac_reset(s, entryCount | 0) === 1;
    if (ok) {
        wasmState.slotOwners[s] = String(ownerTag || '');
        wasmState.slotPatCounts[s] = 0;
        wasmState.slotPatChars[s] = 0;
    }
    return ok;
}

/**
 * @param {number} slot
 * @param {string} ownerTag
 * @returns {boolean}
 */
export function wasmAcIsOwner(slot, ownerTag) {
    const s = slot | 0;
    return isWasmCoreReady() && s >= 0 && s < 4 && wasmState.slotOwners[s] === String(ownerTag || '');
}

/**
 * @param {number} slot
 * @param {string} pat
 * @param {number} slotCode
 * @param {boolean} isWholeWord
 * @returns {boolean}
 */
export function wasmAcAddPattern(slot, pat, slotCode, isWholeWord) {
    if (!isWasmCoreReady() || !wasmState.exports || typeof pat !== 'string' || pat.length === 0 || pat.length > MAX_U16_PER_IO) {
        return false;
    }
    const s = slot | 0;
    if (s < 0 || s >= 4) return false;
    if (
        wasmState.slotPatCounts[s] + 1 > MAX_WASM_AC_PATTERNS
        || wasmState.slotPatChars[s] + pat.length > MAX_WASM_AC_SLOT_CHARS
    ) {
        return false;
    }
    writeStringU16Chunk(pat, 0, pat.length);
    const ok = wasmState.exports.ac_add_pattern(s, pat.length, slotCode | 0, isWholeWord ? 1 : 0) === 1;
    if (ok) {
        wasmState.slotPatCounts[s]++;
        wasmState.slotPatChars[s] += pat.length;
    }
    return ok;
}

/**
 * @param {number} slot
 * @returns {boolean}
 */
export function wasmAcBuild(slot) {
    if (!isWasmCoreReady() || !wasmState.exports) return false;
    return wasmState.exports.ac_build(slot | 0) === 1;
}

/**
 * @param {number} slot
 * @param {unknown} text
 * @param {Uint32Array | Uint8Array | null} priHit
 * @param {Uint32Array | Int32Array | null} secCount
 * @param {Uint32Array | Int32Array | null} [priCount]
 * @returns {boolean}
 */
export function wasmAcScan(slot, text, priHit, secCount, priCount = null) {
    if (!isWasmCoreReady() || !wasmState.exports) return false;
    const s = String(text ?? '');
    const exp = wasmState.exports;
    wasmState.ops++;
    if (exp.ac_scan_begin(slot | 0) !== 1) return false;
    if (s.length === 0) return true;

    let pos = 0;
    while (pos < s.length) {
        const take = Math.min(MAX_U16_PER_IO, s.length - pos);
        const isFirst = pos === 0 ? 1 : 0;
        const isLast = pos + take >= s.length ? 1 : 0;
        writeStringU16Chunk(s, pos, take);
        exp.ac_scan_chunk(slot | 0, take, isFirst, isLast);
        pos += take;
    }

    let offset = 0;
    const auxU32Base = wasmState.auxPtr >>> 2;
    while (true) {
        const count = exp.ac_read_hits(slot | 0, offset);
        if (count === 0) break;
        const { u32 } = getMemViews();
        let lastIdx = offset;
        for (let i = 0; i < count; i++) {
            const base = auxU32Base + i * 4;
            const eIdx = u32[base];
            const pHit = u32[base + 1];
            const pCnt = u32[base + 2];
            const sCnt = u32[base + 3];
            if (pHit && priHit && eIdx < priHit.length) priHit[eIdx] = 1;
            if (pCnt && priCount && eIdx < priCount.length) priCount[eIdx] += pCnt;
            if (sCnt && secCount && eIdx < secCount.length) secCount[eIdx] += sCnt;
            lastIdx = eIdx;
        }
        offset = lastIdx + 1;
    }
    return true;
}

/**
 * @param {unknown} text
 * @returns {string | null}
 */
export function wasmFoldVietnamese(text) {
    if (!isWasmCoreReady() || !wasmState.exports || typeof text !== 'string') return null;
    if (text.length === 0) return '';
    if (text.length > MAX_FOLD_U16) return null;
    wasmState.ops++;
    writeStringU16Chunk(text, 0, text.length);
    const outLen = wasmState.exports.fold_vietnamese_u16(text.length);
    if (outLen < 0) return null;
    const { u16 } = getMemViews();
    const auxU16Base = wasmState.auxPtr >>> 1;
    const CHUNK = 4096;
    let out = '';
    for (let i = 0; i < outLen; i += CHUNK) {
        const end = Math.min(outLen, i + CHUNK);
        out += String.fromCharCode.apply(null, u16.subarray(auxU16Base + i, auxU16Base + end));
    }
    return out;
}

if (typeof globalThis !== 'undefined') {
    globalThis.__ST_V12_WASM_BRIDGE__ = {
        init: initWasmCore,
        setEnabled: setWasmCoreEnabled,
        isReady: isWasmCoreReady,
        isSimdSupported: isWasmSimdSupported,
        getBackend: getHashBackend,
        getStats: getWasmCoreStats,
    };
}

// Non-blocking background warm-up in browser & worker contexts
if (typeof self !== 'undefined' && typeof fetch === 'function' && !isWasmDisabled()) {
    void initWasmCore();
}

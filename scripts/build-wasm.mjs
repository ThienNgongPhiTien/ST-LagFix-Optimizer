// @ts-check
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MANIFEST_PATH = path.join(ROOT_DIR, 'rust', 'st-lagfix-core', 'Cargo.toml');
const BUILT_WASM_PATH = path.join(
    ROOT_DIR,
    'rust',
    'st-lagfix-core',
    'target',
    'wasm32-unknown-unknown',
    'release',
    'st_lagfix_core.wasm',
);
const OUT_WASM_PATH = path.join(ROOT_DIR, 'templates', 'st-lagfix-core.wasm');

const MAX_WASM_BYTES = 45 * 1024;
const EXPECTED_ABI_VERSION = 1;
const EXPECTED_IO_CAP = 262_144;
const EXPECTED_AUX_CAP = 65_536;
const LICENSE_SECTION_NAME = 'st-lagfix-license';
const EXPECTED_LICENSE_NAME = 'PolyForm Strict License 1.0.0';
const PKG_VERSION = String(JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8')).version || '').trim();

const verifyOnly = process.argv.includes('--verify-only');

/**
 * Encodes a non-negative integer as unsigned LEB128 bytes.
 * @param {number} value
 * @returns {Uint8Array}
 */
function encodeU32Leb128(value) {
    /** @type {number[]} */
    const out = [];
    let v = value >>> 0;
    do {
        let byte = v & 0x7f;
        v >>>= 7;
        if (v !== 0) byte |= 0x80;
        out.push(byte);
    } while (v !== 0);
    return Uint8Array.from(out);
}

/**
 * Appends a WebAssembly custom section (id = 0) with UTF-8 name and raw payload bytes.
 * @param {Uint8Array} wasmBytes
 * @param {string} sectionName
 * @param {Uint8Array} payloadBytes
 * @returns {Uint8Array}
 */
function appendWasmCustomSection(wasmBytes, sectionName, payloadBytes) {
    const nameBytes = new TextEncoder().encode(sectionName);
    const nameLenBytes = encodeU32Leb128(nameBytes.byteLength);
    const bodyLen = nameLenBytes.byteLength + nameBytes.byteLength + payloadBytes.byteLength;
    const bodyLenBytes = encodeU32Leb128(bodyLen);
    const out = new Uint8Array(wasmBytes.byteLength + 1 + bodyLenBytes.byteLength + bodyLen);
    let offset = 0;
    out.set(wasmBytes, offset);
    offset += wasmBytes.byteLength;
    out[offset++] = 0x00;
    out.set(bodyLenBytes, offset);
    offset += bodyLenBytes.byteLength;
    out.set(nameLenBytes, offset);
    offset += nameLenBytes.byteLength;
    out.set(nameBytes, offset);
    offset += nameBytes.byteLength;
    out.set(payloadBytes, offset);
    return out;
}

/**
 * Builds the public license/origin JSON payload embedded in the WASM custom section.
 * @returns {Uint8Array}
 */
function buildLicensePayload() {
    const meta = {
        project: 'ST-LagFix-Optimizer',
        author: 'Thiên Ngỗng Phi Tiên',
        license: EXPECTED_LICENSE_NAME,
        url: 'https://polyformproject.org/licenses/strict/1.0.0',
        repo: 'https://github.com/ThienNgongPhiTien/ST-LagFix-Optimizer',
        version: PKG_VERSION,
    };
    return new TextEncoder().encode(JSON.stringify(meta));
}

/**
 * Resolves the Cargo binary path and augmented PATH environment.
 * @returns {{ cargoCmd: string, env: NodeJS.ProcessEnv }}
 */
function resolveCargoBin() {
    const cargoBinDir = path.join(os.homedir(), '.cargo', 'bin');
    const pathSep = process.platform === 'win32' ? ';' : ':';
    const currentPath = process.env.PATH || '';
    const nextPath = fs.existsSync(cargoBinDir) && !currentPath.includes(cargoBinDir)
        ? `${cargoBinDir}${pathSep}${currentPath}`
        : currentPath;
    const exeName = process.platform === 'win32' ? 'cargo.exe' : 'cargo';
    const candidate = path.join(cargoBinDir, exeName);
    const cargoCmd = fs.existsSync(candidate) ? candidate : 'cargo';
    return { cargoCmd, env: { ...process.env, PATH: nextPath } };
}

/**
 * Compiles and validates ABI/import invariants of the built WASM binary, returning its SHA-256 hex digest.
 * @param {Uint8Array} bytes
 * @returns {Promise<string>}
 */
async function verifyWasmBinary(bytes) {
    if (bytes.byteLength === 0) {
        throw new Error('Compiled WASM binary is empty.');
    }
    if (bytes.byteLength > MAX_WASM_BYTES) {
        throw new Error(`WASM binary exceeds ${MAX_WASM_BYTES} byte budget: got ${bytes.byteLength} bytes.`);
    }
    const mod = await WebAssembly.compile(bytes);
    const imports = WebAssembly.Module.imports(mod);
    if (imports.length > 0) {
        const desc = imports.map((it) => `${it.module}.${it.name} (${it.kind})`).join(', ');
        throw new Error(`WASM binary must have 0 imports (0 WASI/env/net/fs). Found: ${desc}`);
    }
    const inst = await WebAssembly.instantiate(mod, {});
    const exp = inst.exports;
    if (typeof exp.abi_version !== 'function' || exp.abi_version() !== EXPECTED_ABI_VERSION) {
        throw new Error(`Unexpected ABI version: ${typeof exp.abi_version === 'function' ? exp.abi_version() : 'missing'}`);
    }
    if (typeof exp.io_buf_cap !== 'function' || exp.io_buf_cap() !== EXPECTED_IO_CAP) {
        throw new Error(`Unexpected io_buf_cap: ${typeof exp.io_buf_cap === 'function' ? exp.io_buf_cap() : 'missing'}`);
    }
    if (typeof exp.aux_buf_cap !== 'function' || exp.aux_buf_cap() !== EXPECTED_AUX_CAP) {
        throw new Error(`Unexpected aux_buf_cap: ${typeof exp.aux_buf_cap === 'function' ? exp.aux_buf_cap() : 'missing'}`);
    }
    const licenseSections = WebAssembly.Module.customSections(mod, LICENSE_SECTION_NAME);
    if (licenseSections.length !== 1) {
        throw new Error(`Expected exactly 1 '${LICENSE_SECTION_NAME}' custom section, found ${licenseSections.length}`);
    }
    const licMeta = JSON.parse(new TextDecoder().decode(licenseSections[0]));
    if (licMeta?.license !== EXPECTED_LICENSE_NAME) {
        throw new Error(`Unexpected WASM license metadata: ${licMeta?.license}`);
    }
    if (licMeta?.version !== PKG_VERSION) {
        throw new Error(`WASM license version mismatch: got ${licMeta?.version}, expected ${PKG_VERSION}`);
    }
    return crypto.createHash('sha256').update(bytes).digest('hex');
}

/**
 * Atomically writes binary data via a sibling temp file and rename.
 * @param {string} targetPath
 * @param {Uint8Array} data
 * @returns {void}
 */
function writeAtomic(targetPath, data) {
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpPath, data);
    fs.renameSync(tmpPath, targetPath);
}

/**
 * Resolves optional wasm-opt binary on PATH, returning null when unavailable.
 * @param {NodeJS.ProcessEnv} env
 * @returns {string | null}
 */
function findWasmOpt(env) {
    try {
        execFileSync('wasm-opt', ['--version'], { stdio: 'ignore', env });
        return 'wasm-opt';
    } catch {
        return null;
    }
}

/**
 * Optionally optimizes a compiled WASM binary with wasm-opt when available on PATH.
 * @param {string} inputPath
 * @param {NodeJS.ProcessEnv} env
 * @returns {{ bytes: Uint8Array, optimized: boolean }}
 */
function optimizeWasmIfAvailable(inputPath, env) {
    const wasmOpt = findWasmOpt(env);
    if (!wasmOpt) {
        console.log('NOTE: wasm-opt not found; using rustc release+lto+strip size.');
        return { bytes: fs.readFileSync(inputPath), optimized: false };
    }
    const tmpOptPath = `${inputPath}.opt.${process.pid}.${Date.now()}.tmp`;
    try {
        execFileSync(
            wasmOpt,
            ['-Oz', '--enable-simd', '-o', tmpOptPath, inputPath],
            { stdio: 'inherit', env },
        );
        return { bytes: fs.readFileSync(tmpOptPath), optimized: true };
    } finally {
        try {
            if (fs.existsSync(tmpOptPath)) fs.unlinkSync(tmpOptPath);
        } catch {}
    }
}

const { cargoCmd, env } = resolveCargoBin();
const prevEncodedFlags = env.CARGO_ENCODED_RUSTFLAGS
    ? env.CARGO_ENCODED_RUSTFLAGS.split('\x1f').filter(Boolean)
    : (env.RUSTFLAGS ? env.RUSTFLAGS.split(/\s+/).filter(Boolean) : []);
const encodedFlags = [...prevEncodedFlags];
if (!encodedFlags.some((f) => f.includes('target-feature=+simd128'))) {
    encodedFlags.push('-C', 'target-feature=+simd128');
}
encodedFlags.push(`--remap-path-prefix=${ROOT_DIR}=/src`);
encodedFlags.push(`--remap-path-prefix=${os.homedir()}=/home`);
if (env.CARGO_HOME) {
    encodedFlags.push(`--remap-path-prefix=${env.CARGO_HOME}=/cargo`);
}
/** @type {NodeJS.ProcessEnv} */
const buildEnv = { ...env, CARGO_ENCODED_RUSTFLAGS: encodedFlags.join('\x1f') };
delete /** @type {Record<string, string | undefined>} */ (buildEnv).RUSTFLAGS;
execFileSync(
    cargoCmd,
    ['build', '--manifest-path', MANIFEST_PATH, '--target', 'wasm32-unknown-unknown', '--release'],
    { stdio: 'inherit', env: buildEnv },
);

const { bytes: optimizedBytes, optimized } = optimizeWasmIfAvailable(BUILT_WASM_PATH, buildEnv);
const wasmBytes = appendWasmCustomSection(optimizedBytes, LICENSE_SECTION_NAME, buildLicensePayload());
const sha256 = await verifyWasmBinary(wasmBytes);
const optTag = optimized ? 'wasm-opt -Oz --enable-simd' : 'rustc release+lto+strip';

if (verifyOnly) {
    if (!fs.existsSync(OUT_WASM_PATH)) {
        throw new Error(`Expected committed WASM at ${OUT_WASM_PATH} when running --verify-only.`);
    }
    const committedSha = await verifyWasmBinary(fs.readFileSync(OUT_WASM_PATH));
    if (committedSha !== sha256) {
        console.warn(`NOTE: freshly built WASM sha256=${sha256} differs from committed templates/st-lagfix-core.wasm sha256=${committedSha} (toolchain/OS path variance allowed if both verify cleanly).`);
    }
    console.log(
        `WASM_VERIFY_OK: ${(wasmBytes.byteLength / 1024).toFixed(2)} KB (${wasmBytes.byteLength} B), 0 imports, ABI=${EXPECTED_ABI_VERSION}, simd128, ${optTag}, sha256=${sha256}`,
    );
} else {
    writeAtomic(OUT_WASM_PATH, wasmBytes);
    console.log(
        `WASM_BUILD_OK: ${path.relative(ROOT_DIR, OUT_WASM_PATH)} — ${(wasmBytes.byteLength / 1024).toFixed(2)} KB (${wasmBytes.byteLength} B), 0 imports, ABI=${EXPECTED_ABI_VERSION}, simd128, ${optTag}, sha256=${sha256}`,
    );
}

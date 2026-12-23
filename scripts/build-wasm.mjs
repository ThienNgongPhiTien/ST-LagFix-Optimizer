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

const MAX_WASM_BYTES = 160 * 1024;
const EXPECTED_ABI_VERSION = 1;
const EXPECTED_IO_CAP = 262_144;
const EXPECTED_AUX_CAP = 65_536;

const verifyOnly = process.argv.includes('--verify-only');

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

const { cargoCmd, env } = resolveCargoBin();
execFileSync(
    cargoCmd,
    ['build', '--manifest-path', MANIFEST_PATH, '--target', 'wasm32-unknown-unknown', '--release'],
    { stdio: 'inherit', env },
);

const wasmBytes = fs.readFileSync(BUILT_WASM_PATH);
const sha256 = await verifyWasmBinary(wasmBytes);

if (verifyOnly) {
    if (!fs.existsSync(OUT_WASM_PATH)) {
        throw new Error(`Expected committed WASM at ${OUT_WASM_PATH} when running --verify-only.`);
    }
    const committedSha = await verifyWasmBinary(fs.readFileSync(OUT_WASM_PATH));
    if (committedSha !== sha256) {
        console.warn(`NOTE: freshly built WASM sha256=${sha256} differs from committed templates/st-lagfix-core.wasm sha256=${committedSha} (toolchain/OS path variance allowed if both verify cleanly).`);
    }
    console.log(
        `WASM_VERIFY_OK: ${(wasmBytes.byteLength / 1024).toFixed(2)} KB (${wasmBytes.byteLength} B), 0 imports, ABI=${EXPECTED_ABI_VERSION}, sha256=${sha256}`,
    );
} else {
    writeAtomic(OUT_WASM_PATH, wasmBytes);
    console.log(
        `WASM_BUILD_OK: ${path.relative(ROOT_DIR, OUT_WASM_PATH)} — ${(wasmBytes.byteLength / 1024).toFixed(2)} KB (${wasmBytes.byteLength} B), 0 imports, ABI=${EXPECTED_ABI_VERSION}, sha256=${sha256}`,
    );
}

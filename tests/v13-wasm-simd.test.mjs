// @ts-check
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WASM_PATH = path.join(ROOT_DIR, 'templates', 'st-lagfix-core.wasm');
const MAX_WASM_BYTES = 45 * 1024;

function readAuxHex16(exports) {
    const u8 = new Uint8Array(exports.memory.buffer, exports.aux_buf_ptr() >>> 0, 16);
    let hex = '';
    for (let i = 0; i < 16; i++) hex += u8[i].toString(16).padStart(2, '0');
    return hex;
}

async function instantiateRawWasm() {
    const bytes = fs.readFileSync(WASM_PATH);
    const mod = await WebAssembly.compile(bytes);
    const inst = await WebAssembly.instantiate(mod, {});
    return { mod, inst, exp: /** @type {Record<string, any>} */ (inst.exports), bytes };
}

test('V13-WASM-1: binary size <= 45 KB, 0 imports, ABI=1, fixed buffer caps', async () => {
    assert.equal(fs.existsSync(WASM_PATH), true);
    const { mod, exp, bytes } = await instantiateRawWasm();
    assert.ok(bytes.byteLength > 0 && bytes.byteLength <= MAX_WASM_BYTES, `Expected <= ${MAX_WASM_BYTES} B, got ${bytes.byteLength} B`);
    assert.equal(WebAssembly.Module.imports(mod).length, 0);
    assert.equal(exp.abi_version(), 1);
    assert.equal(exp.io_buf_cap(), 262_144);
    assert.equal(exp.aux_buf_cap(), 65_536);
});

test('V13-WASM-2: isWasmSimdSupported() probes v128 and initWasmCore falls back to JS when unsupported', async () => {
    const bridge = await import('../templates/st-v12-wasm-bridge.js');
    assert.equal(bridge.isWasmSimdSupported(), true);

    const prevValidate = WebAssembly.validate;
    try {
        bridge.resetWasmCoreForTest();
        WebAssembly.validate = () => false;
        assert.equal(bridge.isWasmSimdSupported(), false);
        const res = await bridge.initWasmCore();
        assert.deepEqual(res, { ready: false, backend: 'js', reason: 'simd128_unsupported' });
        assert.equal(bridge.isWasmCoreReady(), false);
        assert.equal(bridge.getHashBackend(), 'js');
        assert.ok(bridge.hashStr128('hello world').startsWith('h128:'));
    } finally {
        WebAssembly.validate = prevValidate;
        bridge.resetWasmCoreForTest();
    }
});

test('V13-WASM-3: compileStreaming fast path and clean arrayBuffer+compile fallbacks', async () => {
    const bridge = await import('../templates/st-v12-wasm-bridge.js');
    const wasmBytes = fs.readFileSync(WASM_PATH);

    const prevWindow = globalThis.window;
    const prevFetch = globalThis.fetch;
    const prevCompileStreaming = WebAssembly.compileStreaming;
    const prevCompile = WebAssembly.compile;

    const makeResp = (contentType, withClone = true) => {
        const make = () => ({
            ok: true,
            status: 200,
            headers: { get: (k) => (k.toLowerCase() === 'content-type' ? contentType : null) },
            body: { cancel: async () => {} },
            arrayBuffer: async () => wasmBytes.buffer.slice(wasmBytes.byteOffset, wasmBytes.byteOffset + wasmBytes.byteLength),
            ...(withClone ? { clone: make } : {}),
        });
        return make();
    };

    try {
        /** @type {any} */ (globalThis).window = globalThis;

        // 1. application/wasm uses compileStreaming
        let streamingCalls = 0;
        let compileCalls = 0;
        globalThis.fetch = async () => /** @type {any} */ (makeResp('application/wasm; charset=utf-8'));
        WebAssembly.compileStreaming = async () => {
            streamingCalls++;
            return prevCompile(wasmBytes);
        };
        WebAssembly.compile = async (src) => {
            compileCalls++;
            return prevCompile(src);
        };
        bridge.resetWasmCoreForTest();
        let res = await bridge.initWasmCore({ wasmUrl: 'https://example.test/core.wasm' });
        assert.equal(res.ready, true);
        assert.equal(streamingCalls, 1);
        assert.equal(compileCalls, 0);

        // 2. application/octet-stream bypasses compileStreaming and compiles ArrayBuffer
        streamingCalls = 0;
        compileCalls = 0;
        globalThis.fetch = async () => /** @type {any} */ (makeResp('application/octet-stream'));
        bridge.resetWasmCoreForTest();
        res = await bridge.initWasmCore({ wasmUrl: 'https://example.test/core.wasm' });
        assert.equal(res.ready, true);
        assert.equal(streamingCalls, 0);
        assert.equal(compileCalls, 1);

        // 3. compileStreaming rejection falls back via cloned response without second fetch
        streamingCalls = 0;
        compileCalls = 0;
        let fetchCalls = 0;
        globalThis.fetch = async () => {
            fetchCalls++;
            return /** @type {any} */ (makeResp('application/wasm', true));
        };
        WebAssembly.compileStreaming = async () => {
            streamingCalls++;
            throw new Error('stream decode error');
        };
        bridge.resetWasmCoreForTest();
        res = await bridge.initWasmCore({ wasmUrl: 'https://example.test/core.wasm' });
        assert.equal(res.ready, true);
        assert.equal(streamingCalls, 1);
        assert.equal(compileCalls, 1);
        assert.equal(fetchCalls, 1);

        // 4. compileStreaming rejection without clone() retries fetch and compiles ArrayBuffer
        streamingCalls = 0;
        compileCalls = 0;
        fetchCalls = 0;
        globalThis.fetch = async () => {
            fetchCalls++;
            return /** @type {any} */ (makeResp('application/wasm', false));
        };
        bridge.resetWasmCoreForTest();
        res = await bridge.initWasmCore({ wasmUrl: 'https://example.test/core.wasm' });
        assert.equal(res.ready, true);
        assert.equal(streamingCalls, 1);
        assert.equal(compileCalls, 1);
        assert.equal(fetchCalls, 2);
    } finally {
        if (prevWindow === undefined) delete /** @type {any} */ (globalThis).window;
        else /** @type {any} */ (globalThis).window = prevWindow;
        globalThis.fetch = prevFetch;
        WebAssembly.compileStreaming = prevCompileStreaming;
        WebAssembly.compile = prevCompile;
        bridge.resetWasmCoreForTest();
    }
});

test('V13-WASM-4: SIMD128 XXH3-128 bit-exact parity across edge lengths, chunk splits, and non-zero seeds', async () => {
    const bridge = await import('../templates/st-v12-wasm-bridge.js');
    const { exp } = await instantiateRawWasm();
    bridge.resetWasmCoreForTest();
    assert.equal((await bridge.initWasmCore()).ready, true);

    const lengths = [
        0, 1, 2, 3, 4, 7, 8, 9, 15, 16, 17, 32, 33, 63, 64, 65,
        96, 128, 129, 200, 239, 240, 241, 255, 256, 257, 512, 1024, 1025, 2048, 4096,
    ];
    for (const len of lengths) {
        const data = new Uint8Array(len);
        for (let i = 0; i < len; i++) data[i] = (i * 73 + 19) & 0xff;
        assert.equal(bridge.wasmXxh3_128Bytes(data), bridge.jsRefXxh3_128(data), `len=${len}`);
    }

    // Multi-chunk streaming invariance across stripe and block boundaries
    const big = new Uint8Array(4096);
    for (let i = 0; i < big.length; i++) big[i] = (i * 37 + 11) & 0xff;
    const expected = bridge.jsRefXxh3_128(big);
    for (const chunkSz of [1, 7, 63, 64, 65, 255, 256, 257, 1024]) {
        exp.xxh3_reset(0, 0);
        for (let pos = 0; pos < big.length; pos += chunkSz) {
            const slice = big.subarray(pos, Math.min(big.length, pos + chunkSz));
            new Uint8Array(exp.memory.buffer, exp.io_buf_ptr() >>> 0, slice.length).set(slice);
            assert.equal(exp.xxh3_update(slice.length), 1);
        }
        exp.xxh3_digest_to_aux();
        assert.equal(readAuxHex16(exp), expected, `chunkSz=${chunkSz}`);
    }

    // Non-zero seed parity between one-shot and chunked streaming
    const seedLo = 0x9abc_def0;
    const seedHi = 0x1234_5678;
    exp.xxh3_reset(seedLo, seedHi);
    new Uint8Array(exp.memory.buffer, exp.io_buf_ptr() >>> 0, big.length).set(big);
    exp.xxh3_update(big.length);
    exp.xxh3_digest_to_aux();
    const seededOneShot = readAuxHex16(exp);
    assert.notEqual(seededOneShot, expected);

    exp.xxh3_reset(seedLo, seedHi);
    for (let pos = 0; pos < big.length; pos += 137) {
        const slice = big.subarray(pos, Math.min(big.length, pos + 137));
        new Uint8Array(exp.memory.buffer, exp.io_buf_ptr() >>> 0, slice.length).set(slice);
        exp.xxh3_update(slice.length);
    }
    exp.xxh3_digest_to_aux();
    assert.equal(readAuxHex16(exp), seededOneShot);

    bridge.resetWasmCoreForTest();
});

test('V13-WASM-5: Flat CSR AC parity (ASCII, Vietnamese đ/Đ, CJK, high fanout, chunk boundary, MAX_AC_NODES)', async () => {
    const bridge = await import('../templates/st-v12-wasm-bridge.js');
    const { exp } = await instantiateRawWasm();
    bridge.resetWasmCoreForTest();
    assert.equal((await bridge.initWasmCore()).ready, true);

    try {
        const pats = [
            { text: 'cat', whole: true },
            { text: 'đường', whole: false },
            { text: 'Đông', whole: false },
            { text: '日本語', whole: false },
            // High fanout (> 8) under prefix "node_" to exercise CSR binary search
            ...Array.from({ length: 14 }, (_, i) => ({ text: `node_${String.fromCharCode(97 + i)}`, whole: true })),
        ];
        assert.equal(bridge.wasmAcReset(0, pats.length, 'csr-test'), true);
        pats.forEach((p, idx) => {
            assert.equal(bridge.wasmAcAddPattern(0, p.text, idx << 2, p.whole), true);
        });
        assert.equal(bridge.wasmAcBuild(0), true);

        const priHit = new Uint8Array(pats.length);
        const priCount = new Uint32Array(pats.length);
        const secCount = new Uint32Array(pats.length);
        const sample = 'concat cat đường phố Đông Á 日本語 xnode_ax node_a node_h node_n';
        assert.equal(bridge.wasmAcScan(0, sample, priHit, secCount, priCount), true);

        assert.equal(priHit[0], 1); // whole word "cat"
        assert.equal(priHit[1], 1); // "đường"
        assert.equal(priHit[2], 1); // "Đông"
        assert.equal(priHit[3], 1); // "日本語"
        assert.equal(priHit[4], 1); // "node_a" (whole word, ignoring "xnode_ax")
        assert.equal(priHit[4 + 7], 1); // "node_h"
        assert.equal(priHit[4 + 13], 1); // "node_n"
        assert.equal(priHit[4 + 1], 0); // "node_b" absent

        // Direct chunk-boundary whole-word test on raw WASM CSR AC
        exp.ac_reset(1, 2);
        const writeU16 = (s) => {
            const u16 = new Uint16Array(exp.memory.buffer, exp.io_buf_ptr() >>> 0, s.length);
            for (let i = 0; i < s.length; i++) u16[i] = s.charCodeAt(i);
            return s.length;
        };
        exp.ac_add_pattern(1, writeU16('art'), 0 << 2, 1);
        exp.ac_add_pattern(1, writeU16('đẹp'), 1 << 2, 0);
        exp.ac_build(1);
        exp.ac_scan_begin(1);
        exp.ac_scan_chunk(1, writeU16('a'), 1, 0);
        exp.ac_scan_chunk(1, writeU16('rt đ'), 0, 0);
        exp.ac_scan_chunk(1, writeU16('ẹp'), 0, 1);
        const hits = exp.ac_read_hits(1, 0);
        const out = new Uint32Array(exp.memory.buffer, exp.aux_buf_ptr() >>> 0, hits * 4);
        assert.equal(hits, 2);
        assert.equal(out[0], 0);
        assert.equal(out[1], 1);
        assert.equal(out[4], 1);
        assert.equal(out[5], 1);

        // Verify MAX_AC_NODES rejection & add_pattern after build
        assert.equal(exp.ac_add_pattern(1, writeU16('k'.repeat(70_000)), 0, 0), 0);
        assert.equal(exp.ac_reset(2, 2), 1);
        assert.equal(exp.ac_add_pattern(2, writeU16('alpha'), 0 << 2, 0), 1);
        assert.equal(exp.ac_build(2), 1);
        assert.equal(exp.ac_add_pattern(2, writeU16('beta'), 1 << 2, 0), 1);
        assert.equal(exp.ac_build(2), 1);
        exp.ac_scan_begin(2);
        exp.ac_scan_chunk(2, writeU16('alpha beta'), 1, 1);
        assert.equal(exp.ac_read_hits(2, 0), 2);
    } finally {
        bridge.resetWasmCoreForTest();
    }
});

test('V14.0.1-WASM-LICENSE: embeds public st-lagfix-license custom section matching PolyForm Strict 1.0.0 and package.json version', async () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));
    const { mod } = await instantiateRawWasm();
    const sections = WebAssembly.Module.customSections(mod, 'st-lagfix-license');
    assert.equal(sections.length, 1);
    const meta = JSON.parse(new TextDecoder().decode(sections[0]));
    assert.equal(meta.project, 'ST-LagFix-Optimizer');
    assert.equal(meta.license, 'PolyForm Strict License 1.0.0');
    assert.equal(meta.url, 'https://polyformproject.org/licenses/strict/1.0.0');
    assert.equal(meta.version, pkg.version);
});

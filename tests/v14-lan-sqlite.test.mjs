// @ts-check
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { EventEmitter } from 'node:events';
import { pathToFileURL } from 'node:url';
import zlib from 'node:zlib';

import { BackupSession } from '../modules/patch-primitives.mjs';
import { isCoreHookApplied } from '../modules/core-patch-specs.mjs';
import { applyFrontendRenderPatch } from '../modules/patches/frontend-render-patch.mjs';
import { patchChatsBufferServer } from '../modules/patches/chats-buffer-server-patch.mjs';
import { streamNdjsonChatResponse } from '../templates/st-v8-storage-engine.js';
import { createSqliteStore } from '../templates/st-sqlite-store.js';

const STOCK_REQUEST_COMPRESSION_JS = [
    "import { gzip } from '/lib.js';",
    '',
    'const requestCompressionConfig = {',
    '    enabled: false,',
    '    minPayloadSize: 0,',
    '    maxPayloadSize: 0,',
    '    timeout: 0,',
    '};',
    '',
    'export function setRequestCompressionConfig(config) {',
    '    Object.assign(requestCompressionConfig, (config ?? {}));',
    '}',
    '',
    'function gzipBuffer(input) {',
    '    let terminate = () => {};',
    '    const promise = new Promise((resolve, reject) => {',
    '        try {',
    '            terminate = gzip(input, (error, compressed) => {',
    '                if (error) { reject(error); return; }',
    '                resolve(new Uint8Array(compressed));',
    '            });',
    '        } catch (error) {',
    '            reject(error);',
    '        }',
    '    });',
    '    return { promise, terminate };',
    '}',
    '',
    'async function withTimeout(promise, timeoutMs, label) {',
    '    let timeoutId = null;',
    '    const timeoutPromise = new Promise((_, reject) => {',
    '        timeoutId = setTimeout(() => reject(new Error(`${label}_timeout`)), timeoutMs);',
    '    });',
    '    try {',
    '        return await Promise.race([promise, timeoutPromise]);',
    '    } finally {',
    '        if (timeoutId !== null) clearTimeout(timeoutId);',
    '    }',
    '}',
    '',
    'export async function compressRequest(request) {',
    '    const plainRequest = { ...request };',
    '    const requestBody = plainRequest?.body;',
    '',
    '    if (!requestCompressionConfig.enabled) {',
    '        return plainRequest;',
    '    }',
    '',
    "    if (!requestBody || typeof requestBody !== 'string') {",
    '        return plainRequest;',
    '    }',
    '',
    '    const textEncoder = new TextEncoder();',
    '    const encodedBody = textEncoder.encode(requestBody);',
    '    const bodySize = encodedBody.byteLength;',
    '    const minBytes = Number(requestCompressionConfig.minPayloadSize) || 0;',
    '    const maxBytes = Number(requestCompressionConfig.maxPayloadSize) || 0;',
    '',
    '    if (bodySize < minBytes || (maxBytes > 0 && bodySize > maxBytes)) {',
    '        return plainRequest;',
    '    }',
    '',
    '    const { promise, terminate } = gzipBuffer(encodedBody);',
    '',
    '    try {',
    '        const compressedBody = await withTimeout(',
    '            promise,',
    '            requestCompressionConfig.timeout,',
    "            'compress_fflate_gzip',",
    '        );',
    '',
    '        if (!compressedBody || compressedBody.byteLength >= bodySize) {',
    '            return plainRequest;',
    '        }',
    '',
    '        const headers = new Headers(plainRequest.headers ?? {});',
    "        headers.set('Content-Encoding', 'gzip');",
    '',
    '        return {',
    '            ...plainRequest,',
    '            headers,',
    '            body: compressedBody,',
    '        };',
    '    } catch (error) {',
    '        terminate();',
    "        console.warn('Failed to compress request body, using plain request.', error);",
    '        return plainRequest;',
    '    }',
    '}',
    '',
].join('\n');

const V47_REQUEST_COMPRESSION_JS = STOCK_REQUEST_COMPRESSION_JS.replace(
    '    const plainRequest = { ...request };',
    [
        '    const plainRequest = { ...request };',
        '    // [ST-LagFix v4.7.0] _stSkipLocalhostGzip: skip slow pure-JS fflate gzip on localhost',
        "    const _stHost = typeof location !== 'undefined' ? location.hostname : '';",
        "    if (_stHost === '127.0.0.1' || _stHost === 'localhost' || _stHost === '[::1]') {",
        '        return plainRequest;',
        '    }',
    ].join('\n'),
);

/**
 * @param {string} src
 */
async function loadPatchedRequestCompressionModule(src) {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'st-v14-rc-'));
    const modPath = path.join(tmpDir, 'rc-under-test.mjs');
    const stubbed = src.replace(
        "import { gzip } from '/lib.js';",
        [
            'export const __fflateCalls = { count: 0 };',
            'function gzip(input, cb) {',
            '    __fflateCalls.count++;',
            '    try {',
            '        const out = globalThis.__ST_TEST_GZIP_SYNC__(input);',
            '        cb(null, out);',
            '    } catch (err) {',
            '        cb(err);',
            '    }',
            '    return () => {};',
            '}',
        ].join('\n'),
    );
    fs.writeFileSync(modPath, stubbed, 'utf8');
    const mod = await import(`${pathToFileURL(modPath).href}?t=${Date.now()}-${Math.random()}`);
    return { mod, cleanup: () => fs.rmSync(tmpDir, { recursive: true, force: true }) };
}

function sha256(buf) {
    return crypto.createHash('sha256').update(buf).digest('hex');
}

/**
 * @param {string} bodyText
 * @param {Record<string, any>} [opts]
 */
function createMockResponse(opts = {}) {
    const em = new EventEmitter();
    /** @type {Record<string, string>} */
    const headers = {};
    /** @type {Buffer[]} */
    const chunks = [];
    let ended = false;
    let destroyed = false;
    let writeCount = 0;
    const res = Object.assign(em, {
        statusCode: 200,
        setTimeout() {},
        getHeader(name) { return headers[String(name).toLowerCase()]; },
        setHeader(name, value) { headers[String(name).toLowerCase()] = String(value); },
        write(chunk) {
            writeCount++;
            if (typeof opts.onWrite === 'function') {
                const ret = opts.onWrite(chunk, writeCount, res);
                if (ret === false) return false;
            }
            if (destroyed || ended) return false;
            chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8'));
            return true;
        },
        end(chunk) {
            if (chunk !== undefined) res.write(chunk);
            ended = true;
            em.emit('finish');
        },
        destroy() {
            destroyed = true;
            em.emit('close');
        },
        abort() {
            destroyed = true;
            em.emit('close');
        },
        getHeaders() { return headers; },
        getBody() { return Buffer.concat(chunks); },
    });
    Object.defineProperties(res, {
        writableEnded: { get() { return ended; }, enumerable: true },
        destroyed: { get() { return destroyed; }, enumerable: true },
    });
    return res;
}

test('V14-4: request-compression.js patch upgrades stock & v4.7.0, preserves CRLF, and passes idempotency', async () => {
    for (const [label, seed] of /** @type {Array<[string, string]>} */ ([
        ['stock LF', STOCK_REQUEST_COMPRESSION_JS],
        ['stock CRLF', STOCK_REQUEST_COMPRESSION_JS.replace(/\n/g, '\r\n')],
        ['v4.7.0 CRLF', V47_REQUEST_COMPRESSION_JS.replace(/\n/g, '\r\n')],
    ])) {
        const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'st-v14-rc-patch-'));
        try {
            const rcPath = path.join(tmpDir, 'public/scripts/request-compression.js');
            fs.mkdirSync(path.dirname(rcPath), { recursive: true });
            fs.writeFileSync(rcPath, seed, 'utf8');
            const backup = new BackupSession(tmpDir, path.join(tmpDir, '.backups'));
            await applyFrontendRenderPatch({ stPath: tmpDir, selected: new Set(['patch_frontend_render_perf']), backup, results: [], incompatibleFiles: [] });
            const patched = fs.readFileSync(rcPath, 'utf8');
            assert.equal(isCoreHookApplied('patch_frontend_render_perf', 'public/scripts/request-compression.js', patched), true, `${label}: core hook predicate must be true`);
            assert.ok(patched.includes('_stSkipLocalhostGzip'), `${label}: must preserve loopback skip`);
            assert.ok(patched.includes('_stNativeGzipStreamV14'), `${label}: must inject CompressionStream path`);
            assert.ok(patched.includes("new CompressionStream('gzip')"), `${label}: must use native CompressionStream('gzip')`);
            if (seed.includes('\r\n')) {
                assert.ok(patched.includes('\r\n'), `${label}: must preserve CRLF`);
            }
            const backup2 = new BackupSession(tmpDir, path.join(tmpDir, '.backups2'));
            await applyFrontendRenderPatch({ stPath: tmpDir, selected: new Set(['patch_frontend_render_perf']), backup: backup2, results: [], incompatibleFiles: [] });
            assert.equal(fs.readFileSync(rcPath, 'utf8'), patched, `${label}: re-running patch must be idempotent`);
        } finally {
            fs.rmSync(tmpDir, { recursive: true, force: true });
        }
    }
});

test('V14-4: patched compressRequest skips loopback, uses CompressionStream on LAN, and falls back to fflate', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'st-v14-rc-run-'));
    const origLocation = globalThis.location;
    const origCompressionStream = globalThis.CompressionStream;
    const origGzipSync = globalThis.__ST_TEST_GZIP_SYNC__;
    globalThis.__ST_TEST_GZIP_SYNC__ = (input) => zlib.gzipSync(input);
    let loaded = null;
    try {
        const rcPath = path.join(tmpDir, 'public/scripts/request-compression.js');
        fs.mkdirSync(path.dirname(rcPath), { recursive: true });
        fs.writeFileSync(rcPath, STOCK_REQUEST_COMPRESSION_JS, 'utf8');
        const backup = new BackupSession(tmpDir, path.join(tmpDir, '.backups'));
        await applyFrontendRenderPatch({ stPath: tmpDir, selected: new Set(['patch_frontend_render_perf']), backup, results: [], incompatibleFiles: [] });
        const patched = fs.readFileSync(rcPath, 'utf8');
        loaded = await loadPatchedRequestCompressionModule(patched);
        const { compressRequest, setRequestCompressionConfig, __fflateCalls } = loaded.mod;
        setRequestCompressionConfig({ enabled: true, minPayloadSize: 64, maxPayloadSize: 10 * 1024 * 1024, timeout: 5000 });

        const payload = JSON.stringify({ chat: Array.from({ length: 40 }, (_, i) => ({ mes: `turn-${i}-${'hello world '.repeat(5)}` })) });

        for (const host of ['127.0.0.1', 'localhost', '[::1]']) {
            // @ts-ignore test global stub
            globalThis.location = { hostname: host };
            __fflateCalls.count = 0;
            const res = await compressRequest({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: payload });
            assert.equal(res.body, payload, `must skip gzip on ${host}`);
            assert.equal(__fflateCalls.count, 0, `must not call fflate on ${host}`);
        }

        // Non-loopback LAN with native CompressionStream
        // @ts-ignore test global stub
        globalThis.location = { hostname: '192.168.1.42' };
        let csCalls = 0;
        const RealCS = origCompressionStream;
        // @ts-ignore test global stub
        globalThis.CompressionStream = class SpyCS extends RealCS {
            constructor(format) {
                csCalls++;
                super(format);
            }
        };
        __fflateCalls.count = 0;
        const lanRes = await compressRequest({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: payload });
        assert.equal(csCalls, 1, 'LAN request must use native CompressionStream');
        assert.equal(__fflateCalls.count, 0, 'LAN request must not invoke fflate when CompressionStream succeeds');
        assert.equal(lanRes.headers.get('Content-Encoding'), 'gzip');
        assert.equal(sha256(zlib.gunzipSync(lanRes.body)), sha256(Buffer.from(payload, 'utf8')));

        // Small payload below minPayloadSize stays plain
        const small = JSON.stringify({ ok: true });
        const smallRes = await compressRequest({ method: 'POST', body: small });
        assert.equal(smallRes.body, small);

        // Fallback when CompressionStream is absent
        // @ts-ignore test global stub
        globalThis.CompressionStream = undefined;
        __fflateCalls.count = 0;
        const absentRes = await compressRequest({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: payload });
        assert.equal(__fflateCalls.count, 1, 'must fall back to fflate when CompressionStream is absent');
        assert.equal(absentRes.headers.get('Content-Encoding'), 'gzip');
        assert.equal(sha256(zlib.gunzipSync(absentRes.body)), sha256(Buffer.from(payload, 'utf8')));

        // Fallback when CompressionStream throws
        // @ts-ignore test global stub
        globalThis.CompressionStream = class ThrowingCS {
            constructor() {
                throw new Error('boom');
            }
        };
        __fflateCalls.count = 0;
        const origWarn = console.warn;
        console.warn = () => {};
        try {
            const throwRes = await compressRequest({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: payload });
            assert.equal(__fflateCalls.count, 1, 'must fall back to fflate when CompressionStream throws');
            assert.equal(throwRes.headers.get('Content-Encoding'), 'gzip');
            assert.equal(sha256(zlib.gunzipSync(throwRes.body)), sha256(Buffer.from(payload, 'utf8')));
        } finally {
            console.warn = origWarn;
        }
    } finally {
        loaded?.cleanup();
        globalThis.location = origLocation;
        globalThis.CompressionStream = origCompressionStream;
        globalThis.__ST_TEST_GZIP_SYNC__ = origGzipSync;
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
});

test('V14-4: streamNdjsonChatResponse negotiates zstd strictly on non-loopback with clean abort', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'st-v14-ndjson-'));
    const origDisable = process.env.ST_LAGFIX_DISABLE_LAN_ZSTD;
    try {
        delete process.env.ST_LAGFIX_DISABLE_LAN_ZSTD;
        const chatPath = path.join(tmpDir, 'chat.jsonl');
        const lines = Array.from({ length: 120 }, (_, i) => JSON.stringify({
            name: i % 2 === 0 ? 'User' : 'Bot',
            mes: `Message ${i} ${crypto.randomBytes(24).toString('hex')} `.repeat(4),
        }));
        const rawNdjson = lines.join('\n') + '\n';
        fs.writeFileSync(chatPath, rawNdjson, 'utf8');
        const fileSize = fs.statSync(chatPath).size;
        const expectedHash = sha256(Buffer.from(rawNdjson, 'utf8'));

        // 1. Non-loopback + Accept-Encoding: zstd -> zstd compressed with exact SHA-256 parity
        const resLanZstd = createMockResponse();
        await streamNdjsonChatResponse(resLanZstd, chatPath, fileSize, {
            request: {
                headers: { host: '192.168.1.10:8000', 'accept-encoding': 'gzip, deflate, br, zstd' },
                socket: { remoteAddress: '192.168.1.25' },
            },
        });
        assert.equal(resLanZstd.getHeader('content-encoding'), 'zstd');
        assert.match(String(resLanZstd.getHeader('vary') || ''), /accept-encoding/i);
        assert.equal(resLanZstd.getHeader('content-type'), 'application/x-ndjson; charset=utf-8');
        assert.equal(resLanZstd.writableEnded, true);
        const decoded = zlib.zstdDecompressSync(resLanZstd.getBody());
        assert.equal(sha256(decoded), expectedHash);

        // 2. Loopback 127.0.0.1 -> skips zstd even with Accept-Encoding: zstd
        const resLoop = createMockResponse();
        await streamNdjsonChatResponse(resLoop, chatPath, fileSize, {
            request: {
                headers: { host: '127.0.0.1:8000', 'accept-encoding': 'zstd' },
                socket: { remoteAddress: '127.0.0.1' },
            },
        });
        assert.equal(resLoop.getHeader('content-encoding'), undefined);
        assert.equal(sha256(resLoop.getBody()), expectedHash);

        // 3. No options (backwards compat) -> skips zstd
        const resLegacy = createMockResponse();
        await streamNdjsonChatResponse(resLegacy, chatPath, fileSize);
        assert.equal(resLegacy.getHeader('content-encoding'), undefined);
        assert.equal(sha256(resLegacy.getBody()), expectedHash);

        // 4. Non-loopback omitting zstd or setting q=0 -> skips zstd
        for (const ae of ['gzip, br', 'zstd;q=0, gzip']) {
            const resNoZ = createMockResponse();
            await streamNdjsonChatResponse(resNoZ, chatPath, fileSize, {
                request: {
                    headers: { host: '192.168.1.10:8000', 'accept-encoding': ae },
                    socket: { remoteAddress: '192.168.1.25' },
                },
            });
            assert.equal(resNoZ.getHeader('content-encoding'), undefined, `must skip zstd for Accept-Encoding: ${ae}`);
            assert.equal(sha256(resNoZ.getBody()), expectedHash);
        }

        // 5. Env kill-switch ST_LAGFIX_DISABLE_LAN_ZSTD=1 or options.disableZstd
        process.env.ST_LAGFIX_DISABLE_LAN_ZSTD = '1';
        const resEnvOff = createMockResponse();
        await streamNdjsonChatResponse(resEnvOff, chatPath, fileSize, {
            request: {
                headers: { host: '192.168.1.10:8000', 'accept-encoding': 'zstd' },
                socket: { remoteAddress: '192.168.1.25' },
            },
        });
        assert.equal(resEnvOff.getHeader('content-encoding'), undefined);
        delete process.env.ST_LAGFIX_DISABLE_LAN_ZSTD;

        const resOptOff = createMockResponse();
        await streamNdjsonChatResponse(resOptOff, chatPath, fileSize, {
            disableZstd: true,
            request: {
                headers: { host: '192.168.1.10:8000', 'accept-encoding': 'zstd' },
                socket: { remoteAddress: '192.168.1.25' },
            },
        });
        assert.equal(resOptOff.getHeader('content-encoding'), undefined);

        // 6. Premature abort during zstd stream terminates cleanly without hanging or throwing
        const resAbort = createMockResponse({
            onWrite: (_chunk, count, r) => {
                if (count === 1) {
                    r.abort();
                    return false;
                }
                return true;
            },
        });
        await streamNdjsonChatResponse(resAbort, chatPath, fileSize, {
            request: {
                headers: { host: '192.168.1.10:8000', 'accept-encoding': 'zstd' },
                socket: { remoteAddress: '192.168.1.25' },
            },
        });
        assert.equal(resAbort.destroyed, true);
    } finally {
        if (origDisable === undefined) delete process.env.ST_LAGFIX_DISABLE_LAN_ZSTD;
        else process.env.ST_LAGFIX_DISABLE_LAN_ZSTD = origDisable;
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
});

test('V14-4: chats-buffer-server-patch upgrades hardcoded 128 MB threshold to dynamic 8 MB / 24 MB', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'st-v14-chats-patch-'));
    try {
        const chatsPath = path.join(tmpDir, 'src/endpoints/chats.js');
        fs.mkdirSync(path.dirname(chatsPath), { recursive: true });
        const legacyChats = [
            "import fs from 'node:fs';",
            '// buf.indexOf(0x0A, pos) _stHasChatZstd _stJsonlFileToJsonArray _stStripMqznOnMsg await _stScanLargeChatFile(pathToFile _stCompactChatArrayInPlace _stWriteChatAtomic',
            '// _stFastSearchV52 _stRecentParallelV52 _stFastRenameV52 _stChatBufSendV6 getChatJsonBufCached',
            '// _stSaveSafetyShieldV908 _stSaveSafetyShieldV909 _stReadIoStrictV909',
            '    _stGuardDestructiveChatSave({});',
            '// _stStreamCompleteFixV112 _stWinSafeRenameV112 _stIntegrityRaceFixV1131 _stSafeIntegrityWrapperV1151 _stSafeCleanupTmpFileV1092',
            '// _stCheckChatIntegritySafe(filePath, chatIntegritySlug)',
            '// _stOnResClose',
            '// caches.chats Math.round(budgetMB * 0.12)',
            "router.post('/st-import-large', handler);",
            "router.post('/st-save-stream', handler);",
            'const chatInfoRamCache = new Map();',
            'const hotChatJsonCache = new Map();',
            'async function _stStreamChatGetResponse(request, response, chatFilePath) {',
            '    const st = fs.statSync(chatFilePath);',
            "    const ndjsonHdr = String(request.headers['x-st-ndjson'] || '');",
            "    if ((st.size > 128 * 1024 * 1024 && ndjsonHdr === '1') || ndjsonHdr === 'force') {",
            '        // [ST-LagFix v9.0.8] _stNdjsonStripStream',
            '        await _stStreamNdjsonChatResponse(response, chatFilePath, st.size);',
            '        return;',
            '    }',
            '    if (st.size > 450 * 1024 * 1024) {',
            '        return;',
            '    }',
            '}',
            '',
        ].join('\n');
        fs.writeFileSync(chatsPath, legacyChats, 'utf8');
        const backup = new BackupSession(tmpDir, path.join(tmpDir, '.backups'));
        const res = await patchChatsBufferServer({ stPath: tmpDir, backup });
        assert.equal(res.status, 'applied');
        const patched = fs.readFileSync(chatsPath, 'utf8');
        assert.equal(patched.includes('128 * 1024 * 1024'), false, 'must replace hardcoded 128 MB threshold');
        assert.ok(patched.includes('_stDynamicNdjsonV14'));
        assert.ok(patched.includes('8 * 1024 * 1024'));
        assert.ok(patched.includes('24 * 1024 * 1024'));
        assert.ok(patched.includes('await _stStreamNdjsonChatResponse(response, chatFilePath, st.size, { request });'));
        assert.ok(patched.includes('st.size > 450 * 1024 * 1024'), 'must preserve 450 MB fallback');
        assert.equal(isCoreHookApplied('patch_chats_buffer', 'src/endpoints/chats.js', patched), true);

        const match = patched.match(/async function _stStreamChatGetResponse\([\s\S]*?\n\}/);
        assert.ok(match, 'must extract _stStreamChatGetResponse');
        const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
        const decide = new AsyncFunction('request', 'st', 'process', '_stChatWriteQueues', 'chatFilePath', [
            match[0]
                .replace('async function _stStreamChatGetResponse(request, response, chatFilePath) {', '')
                .replace('const st = fs.statSync(chatFilePath);', '')
                .replace('await _stStreamNdjsonChatResponse(response, chatFilePath, st.size, { request });', 'return "ndjson";')
                .replace(/if \(st\.size > 450 \* 1024 \* 1024\) \{[\s\S]*$/, 'return "json";'),
            '',
        ].join('\n'));

        const MB = 1024 * 1024;
        const queues = new Map();
        assert.equal(await decide({ headers: { 'x-st-ndjson': '1', 'user-agent': 'Mozilla/5.0 Android 14' } }, { size: 8 * MB }, { platform: 'linux' }, queues, 'c'), 'ndjson');
        assert.equal(await decide({ headers: { 'x-st-ndjson': '1', 'user-agent': 'Mozilla/5.0 Android 14' } }, { size: 7 * MB }, { platform: 'linux' }, queues, 'c'), 'json');
        assert.equal(await decide({ headers: { 'x-st-ndjson': '1', 'sec-ch-device-memory': '4' } }, { size: 8 * MB }, { platform: 'win32' }, queues, 'c'), 'ndjson');
        assert.equal(await decide({ headers: { 'x-st-ndjson': '1', 'sec-ch-device-memory': '8' } }, { size: 20 * MB }, { platform: 'win32' }, queues, 'c'), 'json');
        assert.equal(await decide({ headers: { 'x-st-ndjson': '1', 'sec-ch-device-memory': '8' } }, { size: 24 * MB }, { platform: 'win32' }, queues, 'c'), 'ndjson');
        assert.equal(await decide({ headers: { 'x-st-ndjson': 'force' } }, { size: 1024 }, { platform: 'win32' }, queues, 'c'), 'ndjson');
        assert.equal(await decide({ headers: { 'x-st-ndjson': '1' } }, { size: 10 * MB }, { platform: 'android' }, queues, 'c'), 'ndjson');
    } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
});

test('V14-4: st-sqlite-store prefers mod.Database, runs SQLite 3.54 pragmas, periodic optimize, shrinkMemory, and omits redundant index', async () => {
    const src = fs.readFileSync(new URL('../templates/st-sqlite-store.js', import.meta.url), 'utf8');
    assert.ok(src.includes('mod.Database || mod.DatabaseSync'), 'must prefer mod.Database over mod.DatabaseSync');
    assert.equal(src.includes('mod.DatabaseSync || mod.Database'), false);
    assert.equal(src.includes('idx_wi_fts_entries_fp_id'), false, 'must not add redundant idx_wi_fts_entries_fp_id index');

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'st-v14-sqlite-'));
    try {
        const { DatabaseSync } = await import('node:sqlite');
        /** @type {string[]} */
        const executedSql = [];
        class SpyDb extends DatabaseSync {
            /**
             * @param {string} dbPath
             * @param {any} [opts]
             */
            constructor(dbPath, opts) {
                super(dbPath, opts);
            }
            /** @param {string} sql */
            exec(sql) {
                executedSql.push(sql);
                return super.exec(sql);
            }
        }
        const dbPath = path.join(tmpDir, 'cache.sqlite');
        const store = createSqliteStore({ dbPath, DriverClass: SpyDb, engineName: 'node:sqlite' });
        assert.equal(store.available, true);
        assert.ok(executedSql.some((s) => /PRAGMA\s+analysis_limit\s*=\s*400/i.test(s)), 'must set PRAGMA analysis_limit = 400');
        assert.ok(executedSql.some((s) => /PRAGMA\s+optimize\(0x10002\)/i.test(s)), 'must run PRAGMA optimize(0x10002) on open');

        const optimizeCallsBefore = executedSql.filter((s) => /^PRAGMA\s+optimize;$/i.test(s.trim())).length;
        for (let i = 0; i < 1005; i++) {
            store.putTokenCount(`tok:${i}`, i);
        }
        store.flush();
        const optimizeCallsAfter = executedSql.filter((s) => /^PRAGMA\s+optimize;$/i.test(s.trim())).length;
        assert.ok(optimizeCallsAfter > optimizeCallsBefore, 'must run periodic PRAGMA optimize every 1000 writes');

        assert.equal(typeof store.shrinkMemory, 'function', 'must expose shrinkMemory()');
        assert.equal(store.shrinkMemory(), true);
        assert.ok(executedSql.some((s) => /PRAGMA\s+shrink_memory/i.test(s)), 'shrinkMemory() must invoke PRAGMA shrink_memory');

        store.close();
    } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
});

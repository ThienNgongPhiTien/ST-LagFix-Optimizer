/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
// @ts-check
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** @param {Buffer} buf */
function sha256(buf) {
    return crypto.createHash('sha256').update(buf).digest('hex');
}

/**
 * @param {{ onWrite?: (chunk: any, count: number, res: any) => boolean | void }} [opts]
 */
function createMockStreamResponse(opts = {}) {
    const em = new EventEmitter();
    /** @type {Record<string, string>} */
    const headers = {};
    /** @type {Buffer[]} */
    const chunks = [];
    let ended = false;
    let destroyed = false;
    let headersSent = false;
    let writeCount = 0;
    /** @type {Error | null} */
    let destroyErr = null;
    const res = Object.assign(em, {
        statusCode: 200,
        setTimeout() {},
        getHeader(/** @type {string} */ name) {
            return headers[String(name).toLowerCase()];
        },
        setHeader(/** @type {string} */ name, /** @type {string} */ value) {
            headers[String(name).toLowerCase()] = String(value);
        },
        removeHeader(/** @type {string} */ name) {
            delete headers[String(name).toLowerCase()];
        },
        status(/** @type {number} */ code) {
            res.statusCode = code;
            return res;
        },
        json(/** @type {any} */ obj) {
            headersSent = true;
            headers['content-type'] = 'application/json; charset=utf-8';
            chunks.push(Buffer.from(JSON.stringify(obj), 'utf8'));
            ended = true;
            em.emit('finish');
            return res;
        },
        write(/** @type {any} */ chunk) {
            writeCount++;
            if (destroyed || ended) return false;
            headersSent = true;
            chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8'));
            if (typeof opts.onWrite === 'function') {
                const ret = opts.onWrite(chunk, writeCount, res);
                if (ret === false) return false;
            }
            return true;
        },
        end(/** @type {any} */ chunk) {
            if (chunk !== undefined) res.write(chunk);
            headersSent = true;
            ended = true;
            em.emit('finish');
        },
        destroy(/** @type {any} */ err) {
            if (err instanceof Error) destroyErr = err;
            destroyed = true;
            em.emit('close');
        },
        abort() {
            destroyed = true;
            em.emit('close');
        },
        getHeaders() {
            return headers;
        },
        getBody() {
            return Buffer.concat(chunks);
        },
        getDestroyError() {
            return destroyErr;
        },
    });
    Object.defineProperties(res, {
        writableEnded: { get() { return ended; }, enumerable: true },
        destroyed: { get() { return destroyed; }, enumerable: true },
        headersSent: { get() { return headersSent; }, enumerable: true },
    });
    return res;
}

test('V14.3-2 HTTP-LAN .wasm cache & compression: computeStaticCacheControl + live registerV8HttpOptimizer', async () => {
    const { computeStaticCacheControl, registerV8HttpOptimizer } = await import('../templates/st-v8-http-engine.js');

    assert.equal(computeStaticCacheControl('/scripts/st-lagfix-core.wasm', 'v=14.3.0', false), 'public, max-age=86400');
    assert.equal(computeStaticCacheControl('/scripts/st-lagfix-core.wasm', 'v=14.3.0', true), 'public, max-age=86400');
    assert.equal(computeStaticCacheControl('/scripts/st-lagfix-core.wasm', '', false), 'public, max-age=300');
    assert.equal(computeStaticCacheControl('/scripts/st-lagfix-core.wasm', '', true), 'no-cache');
    assert.equal(computeStaticCacheControl('/scripts/st-lagfix-core.wasm', '', false, '60'), 'public, max-age=60');
    assert.equal(computeStaticCacheControl('/scripts/st-lagfix-core.wasm', '', false, '0'), 'no-cache');

    for (const [p, q] of [
        ['/', ''],
        ['/index.html', ''],
        ['/asset-manifest', ''],
        ['/api/st-v8/asset-manifest', 'v=14.3.0'],
        ['/scripts/extensions/third-party/ST-SpeedBoost/manifest.json', ''],
    ]) {
        assert.equal(computeStaticCacheControl(p, q, false), 'no-cache', `LAN ${p}?${q} must stay no-cache`);
        assert.equal(computeStaticCacheControl(p, q, true), 'no-cache', `Loopback ${p}?${q} must stay no-cache`);
    }

    const sourceWasmPath = path.join(ROOT_DIR, 'templates', 'st-lagfix-core.wasm');
    const sourceWasm = fs.readFileSync(sourceWasmPath);
    const sourceHash = sha256(sourceWasm);

    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'st-v143-wasm-http-'));
    try {
        const pubDir = path.join(tmpRoot, 'public');
        fs.mkdirSync(path.join(pubDir, 'scripts'), { recursive: true });
        fs.writeFileSync(path.join(pubDir, 'scripts', 'st-lagfix-core.wasm'), sourceWasm);

        /** @type {Function[]} */
        const middlewares = [];
        /** @type {Map<string, Function>} */
        const getRoutes = new Map();
        const fakeApp = {
            get(/** @type {string} */ routePath, /** @type {Function} */ fn) {
                getRoutes.set(routePath, fn);
            },
            use(/** @type {Function} */ fn) {
                middlewares.push(fn);
            },
        };
        registerV8HttpOptimizer(fakeApp, { serverDirectory: tmpRoot });
        const staticMiddleware = middlewares[middlewares.length - 1];
        assert.equal(typeof staticMiddleware, 'function');

        const invokeStatic = async (
            /** @type {string} */ url,
            /** @type {string} */ remoteAddress,
            /** @type {string} */ acceptEncoding = '',
        ) => {
            /** @type {{ statusCode: number, headers: Record<string, string>, ended: boolean, body: Buffer | null, setHeader: Function, vary: Function, status: Function, end: Function }} */
            const res = {
                statusCode: 200,
                headers: {},
                ended: false,
                body: null,
                setHeader(/** @type {string} */ k, /** @type {string} */ v) {
                    this.headers[String(k).toLowerCase()] = String(v);
                },
                vary(/** @type {string} */ field) {
                    const prev = this.headers.vary || '';
                    if (!prev) {
                        this.headers.vary = String(field);
                    } else if (!prev.toLowerCase().split(',').map((s) => s.trim()).includes(String(field).toLowerCase())) {
                        this.headers.vary = `${prev}, ${field}`;
                    }
                },
                status(/** @type {number} */ c) {
                    this.statusCode = c;
                    return this;
                },
                end(/** @type {Buffer} */ b) {
                    this.ended = true;
                    this.body = b || null;
                    return this;
                },
            };
            let passedNext = false;
            await staticMiddleware(
                {
                    method: 'GET',
                    originalUrl: url,
                    url,
                    headers: acceptEncoding ? { 'accept-encoding': acceptEncoding } : {},
                    socket: { remoteAddress },
                },
                res,
                () => {
                    passedNext = true;
                },
            );
            return { res, passedNext };
        };

        const lanVersionedGzip = await invokeStatic('/scripts/st-lagfix-core.wasm?v=14.3.0', '192.168.1.25', 'gzip');
        assert.equal(lanVersionedGzip.passedNext, false);
        assert.equal(lanVersionedGzip.res.statusCode, 200);
        assert.equal(lanVersionedGzip.res.headers['content-type'], 'application/wasm');
        assert.equal(lanVersionedGzip.res.headers['cache-control'], 'public, max-age=86400');
        assert.ok(lanVersionedGzip.res.headers.etag?.startsWith('W/"'));
        assert.equal(lanVersionedGzip.res.headers['content-encoding'], 'gzip');
        assert.match(String(lanVersionedGzip.res.headers.vary || ''), /accept-encoding/i);
        assert.ok(lanVersionedGzip.res.body && lanVersionedGzip.res.body.length < sourceWasm.length);
        assert.equal(sha256(zlib.gunzipSync(lanVersionedGzip.res.body)), sourceHash);

        const lanUnversionedZstd = await invokeStatic('/scripts/st-lagfix-core.wasm', '192.168.1.25', 'zstd, gzip');
        assert.equal(lanUnversionedZstd.passedNext, false);
        assert.equal(lanUnversionedZstd.res.statusCode, 200);
        assert.equal(lanUnversionedZstd.res.headers['content-type'], 'application/wasm');
        assert.equal(lanUnversionedZstd.res.headers['cache-control'], 'public, max-age=300');
        assert.ok(lanUnversionedZstd.res.headers.etag?.startsWith('W/"'));
        assert.equal(lanUnversionedZstd.res.headers['content-encoding'], 'zstd');
        assert.ok(lanUnversionedZstd.res.body && lanUnversionedZstd.res.body.length < sourceWasm.length);
        assert.equal(sha256(zlib.zstdDecompressSync(lanUnversionedZstd.res.body)), sourceHash);

        const lanQZeroZstd = await invokeStatic('/scripts/st-lagfix-core.wasm', '192.168.1.25', 'zstd;q=0, gzip');
        assert.equal(lanQZeroZstd.passedNext, false);
        assert.equal(lanQZeroZstd.res.headers['content-encoding'], 'gzip');
        assert.ok(lanQZeroZstd.res.body);
        assert.equal(sha256(zlib.gunzipSync(lanQZeroZstd.res.body)), sourceHash);

        const loopUnversioned = await invokeStatic('/scripts/st-lagfix-core.wasm', '127.0.0.1', 'zstd, gzip');
        assert.equal(loopUnversioned.passedNext, false);
        assert.equal(loopUnversioned.res.statusCode, 200);
        assert.equal(loopUnversioned.res.headers['content-type'], 'application/wasm');
        assert.equal(loopUnversioned.res.headers['cache-control'], 'no-cache');
        assert.equal(loopUnversioned.res.headers['content-encoding'], undefined);
        assert.ok(loopUnversioned.res.body);
        assert.equal(sha256(loopUnversioned.res.body), sourceHash);

        const manifestRoute = getRoutes.get('/api/st-v8/asset-manifest');
        assert.equal(typeof manifestRoute, 'function');
        const manifestHeaders = /** @type {Record<string, string>} */ ({});
        let manifestBody = null;
        manifestRoute?.(
            { method: 'GET', headers: {} },
            {
                setHeader(/** @type {string} */ k, /** @type {string} */ v) {
                    manifestHeaders[String(k).toLowerCase()] = String(v);
                },
                status() {
                    return this;
                },
                json(/** @type {any} */ body) {
                    manifestBody = body;
                    return this;
                },
            },
        );
        assert.equal(manifestHeaders['cache-control'], 'no-cache');
        assert.equal(manifestBody?.ok, true);
    } finally {
        fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
});

test('V14.3-2 NDJSON gzip fallback: acceptsGzipEncoding & streamNdjsonChatResponse over LAN and loopback', async () => {
    const storageMod = await import('../templates/st-v8-storage-engine.js');
    const { streamNdjsonChatResponse, acceptsGzipEncoding } = storageMod;
    assert.equal(typeof acceptsGzipEncoding, 'function');

    assert.equal(acceptsGzipEncoding({ headers: { 'accept-encoding': 'gzip, deflate' } }), true);
    assert.equal(acceptsGzipEncoding({ headers: { 'accept-encoding': 'GZIP, DEFLATE, BR' } }), true);
    assert.equal(acceptsGzipEncoding({ headers: { 'accept-encoding': 'zstd, gzip;q=0.8' } }), true);
    assert.equal(acceptsGzipEncoding({ headers: { 'accept-encoding': 'gzip;q=0' } }), false);
    assert.equal(acceptsGzipEncoding({ headers: { 'accept-encoding': 'gzip; q = 0.0' } }), false);
    assert.equal(acceptsGzipEncoding({ headers: { 'accept-encoding': 'br, deflate' } }), false);
    assert.equal(acceptsGzipEncoding({ headers: {} }), false);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'st-v143-ndjson-gzip-'));
    const origDisable = process.env.ST_LAGFIX_DISABLE_LAN_ZSTD;
    try {
        delete process.env.ST_LAGFIX_DISABLE_LAN_ZSTD;
        const chatPath = path.join(tmpDir, 'chat.jsonl');
        const lines = Array.from({ length: 600 }, (_, i) => JSON.stringify({
            name: i % 2 === 0 ? 'User' : 'Character',
            mes: `Line ${i} ${crypto.randomBytes(24).toString('hex')} `.repeat(4),
        }));
        const rawNdjson = lines.join('\n') + '\n';
        fs.writeFileSync(chatPath, rawNdjson, 'utf8');
        const fileSize = fs.statSync(chatPath).size;
        assert.ok(fileSize >= 128 * 1024, `expected >= 128 KB fixture, got ${fileSize}`);
        const expectedHash = sha256(Buffer.from(rawNdjson, 'utf8'));

        const resLanZstd = createMockStreamResponse();
        await streamNdjsonChatResponse(resLanZstd, chatPath, fileSize, {
            request: {
                headers: { host: '192.168.1.10:8000', 'accept-encoding': 'zstd, gzip' },
                socket: { remoteAddress: '192.168.1.25' },
            },
        });
        assert.equal(resLanZstd.getHeader('content-encoding'), 'zstd');
        assert.match(String(resLanZstd.getHeader('vary') || ''), /accept-encoding/i);
        assert.equal(sha256(zlib.zstdDecompressSync(resLanZstd.getBody())), expectedHash);

        const resLanGzip = createMockStreamResponse();
        await streamNdjsonChatResponse(resLanGzip, chatPath, fileSize, {
            request: {
                headers: { host: '192.168.1.10:8000', 'accept-encoding': 'gzip, deflate' },
                socket: { remoteAddress: '192.168.1.25' },
            },
        });
        assert.equal(resLanGzip.getHeader('content-encoding'), 'gzip');
        assert.match(String(resLanGzip.getHeader('vary') || ''), /accept-encoding/i);
        assert.equal(resLanGzip.writableEnded, true);
        assert.ok(resLanGzip.getBody().length < fileSize);
        assert.equal(sha256(zlib.gunzipSync(resLanGzip.getBody())), expectedHash);

        const resLanZstdQ0Gzip = createMockStreamResponse();
        await streamNdjsonChatResponse(resLanZstdQ0Gzip, chatPath, fileSize, {
            request: {
                headers: { host: '192.168.1.10:8000', 'accept-encoding': 'zstd;q=0, gzip' },
                socket: { remoteAddress: '192.168.1.25' },
            },
        });
        assert.equal(resLanZstdQ0Gzip.getHeader('content-encoding'), 'gzip');
        assert.equal(sha256(zlib.gunzipSync(resLanZstdQ0Gzip.getBody())), expectedHash);

        const resLanGzipQ0 = createMockStreamResponse();
        await streamNdjsonChatResponse(resLanGzipQ0, chatPath, fileSize, {
            request: {
                headers: { host: '192.168.1.10:8000', 'accept-encoding': 'gzip;q=0' },
                socket: { remoteAddress: '192.168.1.25' },
            },
        });
        assert.equal(resLanGzipQ0.getHeader('content-encoding'), undefined);
        assert.equal(sha256(resLanGzipQ0.getBody()), expectedHash);

        const resLoopGzip = createMockStreamResponse();
        await streamNdjsonChatResponse(resLoopGzip, chatPath, fileSize, {
            request: {
                headers: { host: '127.0.0.1:8000', 'accept-encoding': 'gzip' },
                socket: { remoteAddress: '127.0.0.1' },
            },
        });
        assert.equal(resLoopGzip.getHeader('content-encoding'), undefined);
        assert.equal(sha256(resLoopGzip.getBody()), expectedHash);

        const resOptOff = createMockStreamResponse();
        await streamNdjsonChatResponse(resOptOff, chatPath, fileSize, {
            disableZstd: true,
            request: {
                headers: { host: '192.168.1.10:8000', 'accept-encoding': 'gzip' },
                socket: { remoteAddress: '192.168.1.25' },
            },
        });
        assert.equal(resOptOff.getHeader('content-encoding'), undefined);
        assert.equal(sha256(resOptOff.getBody()), expectedHash);

        process.env.ST_LAGFIX_DISABLE_LAN_ZSTD = '1';
        const resEnvOff = createMockStreamResponse();
        await streamNdjsonChatResponse(resEnvOff, chatPath, fileSize, {
            request: {
                headers: { host: '192.168.1.10:8000', 'accept-encoding': 'gzip' },
                socket: { remoteAddress: '192.168.1.25' },
            },
        });
        assert.equal(resEnvOff.getHeader('content-encoding'), undefined);
        assert.equal(sha256(resEnvOff.getBody()), expectedHash);
        delete process.env.ST_LAGFIX_DISABLE_LAN_ZSTD;

        const resBackpressure = createMockStreamResponse({
            onWrite: (_chunk, count, r) => {
                if (count % 2 === 1) {
                    setTimeout(() => r.emit('drain'), 5);
                    return false;
                }
                return true;
            },
        });
        await streamNdjsonChatResponse(resBackpressure, chatPath, fileSize, {
            request: {
                headers: { host: '192.168.1.10:8000', 'accept-encoding': 'gzip' },
                socket: { remoteAddress: '192.168.1.25' },
            },
        });
        assert.equal(resBackpressure.getHeader('content-encoding'), 'gzip');
        assert.equal(sha256(zlib.gunzipSync(resBackpressure.getBody())), expectedHash);

        const resAbort = createMockStreamResponse({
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
                headers: { host: '192.168.1.10:8000', 'accept-encoding': 'gzip' },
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

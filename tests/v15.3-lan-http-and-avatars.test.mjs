// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import zlib from 'node:zlib';
import {
    computeStaticCacheControl,
    createStaticRamCache,
    registerV8HttpOptimizer,
} from '../templates/st-v8-http-engine.js';
import {
    clearThumbWebpCache,
    createThumbRamCache,
    getThumbWebpCacheStats,
    maybeEncodeThumbWebp,
} from '../templates/st-v8-settings-engine.js';
import {
    LAZY_AVATAR_CONTAINER_IDS,
    LAZY_AVATAR_TEMPLATE_IDS,
    applyCharListLazyImages,
    shouldEnableDisplayImageProxy,
} from '../extensions/ST-SpeedBoost/chat-viewport.js';
import {
    detectClientProfile,
    initIosThinClient,
    resolveIosThinClientTier,
} from '../extensions/ST-SpeedBoost/ios-thin-client.js';
import { mountLocalExtFilterPanel, mountMobileSuperOptControls } from '../extensions/ST-SpeedBoost/local-ext-filter.js';
import { isCoreHookApplied } from '../modules/core-patch-specs.mjs';
import { CORE_PATCH_UNITS } from '../modules/patch-units.mjs';
import { applyRamCachesPatch } from '../modules/patches/ram-caches-and-tokens-patch.mjs';
import { BackupSession } from '../modules/patch-primitives.mjs';

const REPO_ROOT = path.resolve(new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:\/)/, '$1'));

function sha256(buf) {
    return crypto.createHash('sha256').update(buf).digest('hex');
}

function makeFakePng(totalBytes, animated = false) {
    const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const ihdr = Buffer.alloc(25);
    ihdr.writeUInt32BE(13, 0);
    ihdr.write('IHDR', 4, 'latin1');
    const extraChunk = animated
        ? (() => {
            const b = Buffer.alloc(20);
            b.writeUInt32BE(8, 0);
            b.write('acTL', 4, 'latin1');
            return b;
        })()
        : Buffer.alloc(0);
    const idatOverhead = 12;
    const payloadLen = Math.max(16, totalBytes - sig.length - ihdr.length - extraChunk.length - idatOverhead - 12);
    const idat = Buffer.alloc(idatOverhead + payloadLen, 0x33);
    idat.writeUInt32BE(payloadLen, 0);
    idat.write('IDAT', 4, 'latin1');
    const iend = Buffer.alloc(12);
    iend.writeUInt32BE(0, 0);
    iend.write('IEND', 4, 'latin1');
    return Buffer.concat([sig, ihdr, extraChunk, idat, iend]);
}

function makeMockRes() {
    /** @type {{ statusCode: number, headers: Record<string, string>, ended: boolean, body: Buffer | null, setHeader: Function, vary: Function, status: Function, end: Function }} */
    const res = {
        statusCode: 200,
        headers: {},
        ended: false,
        body: null,
        setHeader(k, v) {
            this.headers[String(k).toLowerCase()] = String(v);
        },
        vary(field) {
            const prev = this.headers.vary || '';
            if (!prev) {
                this.headers.vary = String(field);
            } else if (!prev.toLowerCase().split(',').map((s) => s.trim()).includes(String(field).toLowerCase())) {
                this.headers.vary = `${prev}, ${field}`;
            }
        },
        status(code) {
            this.statusCode = code;
            return this;
        },
        end(buf) {
            this.ended = true;
            this.body = buf || null;
            return this;
        },
    };
    return res;
}

function createMemoryStorage(initial = {}) {
    const map = new Map(Object.entries(initial));
    return {
        getItem(k) { return map.has(k) ? map.get(k) : null; },
        setItem(k, v) { map.set(String(k), String(v)); },
        removeItem(k) { map.delete(k); },
    };
}

function createMockElement(tagName, id = '') {
    const attrs = new Map();
    const classSet = new Set();
    const listeners = new Map();
    /** @type {any[]} */
    const children = [];
    const el = {
        tagName: String(tagName || 'div').toUpperCase(),
        id,
        children,
        className: '',
        type: '',
        value: '',
        checked: false,
        disabled: false,
        textContent: '',
        style: {
            cssText: '',
            _props: new Map(),
            setProperty(k, v) { this._props.set(String(k), String(v)); },
            getPropertyValue(k) { return this._props.get(String(k)) || ''; },
            removeProperty(k) { this._props.delete(String(k)); },
        },
        classList: {
            add: (...cls) => { for (const c of cls) classSet.add(c); },
            remove: (...cls) => { for (const c of cls) classSet.delete(c); },
            toggle: (c, f) => {
                const want = f === undefined ? !classSet.has(c) : Boolean(f);
                if (want) classSet.add(c);
                else classSet.delete(c);
                return want;
            },
            contains: (c) => classSet.has(c),
        },
        setAttribute(k, v) {
            attrs.set(String(k), String(v));
            if (k === 'id') this.id = String(v);
        },
        getAttribute(k) { return attrs.has(String(k)) ? attrs.get(String(k)) : null; },
        removeAttribute(k) { attrs.delete(String(k)); },
        appendChild(ch) {
            children.push(ch);
            return ch;
        },
        querySelectorAll(sel) {
            /** @type {any[]} */
            const out = [];
            const wantTag = String(sel || '').trim().toUpperCase();
            const walk = (node) => {
                for (const ch of node.children || []) {
                    if (!wantTag || ch.tagName === wantTag) out.push(ch);
                    walk(ch);
                }
            };
            walk(this);
            return out;
        },
        addEventListener(type, fn) {
            if (!listeners.has(type)) listeners.set(type, []);
            listeners.get(type).push(fn);
        },
        removeEventListener(type, fn) {
            const arr = listeners.get(type);
            if (!arr) return;
            const idx = arr.indexOf(fn);
            if (idx >= 0) arr.splice(idx, 1);
        },
        dispatchEvent(type, ev = {}) {
            for (const fn of (listeners.get(type) || []).slice()) fn({ type, target: this, ...ev });
        },
    };
    return el;
}

test('V15.3-W3-1: st-v8-http-engine 300s LAN TTL & 2-16 MB compressed-only LRU cache (zstd/gzip, raw discarded, 304, loopback bypass, >16MB skip, eviction, kill-switch)', async () => {
    // 1. Default LAN TTL is 300s; loopback stays no-cache; manifest/index stay no-cache; env override respected
    assert.equal(computeStaticCacheControl('/scripts/extensions/third-party/demo/bundle.js', '', false), 'public, max-age=300');
    assert.equal(computeStaticCacheControl('/css/theme.css', '', false), 'public, max-age=300');
    assert.equal(computeStaticCacheControl('/scripts/icon.svg', '', false), 'public, max-age=300');
    assert.equal(computeStaticCacheControl('/scripts/extensions/third-party/demo/bundle.js', '', true), 'no-cache');
    assert.equal(computeStaticCacheControl('/', '', false), 'no-cache');
    assert.equal(computeStaticCacheControl('/index.html', '', false), 'no-cache');
    assert.equal(computeStaticCacheControl('/scripts/extensions/third-party/demo/manifest.json', '', false), 'no-cache');
    assert.equal(computeStaticCacheControl('/scripts/app.js', '', false, '120'), 'public, max-age=120');
    assert.equal(computeStaticCacheControl('/scripts/app.js', '', false, '0'), 'no-cache');

    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'st-v153-large-http-'));
    try {
        const pubDir = path.join(tmpRoot, 'public');
        const extDir = path.join(pubDir, 'scripts', 'extensions', 'third-party', 'heavy-bundle');
        fs.mkdirSync(extDir, { recursive: true });

        // 2.5 MB compressible JS bundle (within default 2-16 MB window)
        const chunk = 'export function renderPanel(idx){ return "alpha-beta-gamma-delta-" + idx; }\n';
        const bundleA = Buffer.from(chunk.repeat(Math.ceil((2.5 * 1024 * 1024) / chunk.length)), 'utf8');
        const bundleAPath = path.join(extDir, 'bundle-a.js');
        fs.writeFileSync(bundleAPath, bundleA);

        // > 16 MB file (16.5 MB) must be skipped by large cache
        const oversizedPath = path.join(extDir, 'oversized.js');
        const oversizedBuf = Buffer.alloc(16 * 1024 * 1024 + 512 * 1024, 0x61);
        fs.writeFileSync(oversizedPath, oversizedBuf);

        // Direct createStaticRamCache unit checks (using real default 2 MB - 16 MB bounds)
        const ram = createStaticRamCache({ publicRoot: pubDir, statTtlMs: 1500 });
        assert.equal(ram.resolveAsset('/scripts/extensions/third-party/heavy-bundle/bundle-a.js'), null, '2.5 MB bundle must bypass 2 MB raw cache');
        assert.equal(ram.resolveLargeLanAsset('/scripts/extensions/third-party/heavy-bundle/bundle-a.js', { isLoopback: true }), null, 'Loopback must return null');
        assert.equal(ram.resolveLargeLanAsset('/scripts/extensions/third-party/heavy-bundle/oversized.js', { isLoopback: false }), null, '>16 MB file must be skipped');

        const largeEnt = ram.resolveLargeLanAsset('/scripts/extensions/third-party/heavy-bundle/bundle-a.js', { isLoopback: false });
        assert.ok(largeEnt);
        assert.equal(largeEnt.compressedOnly, true);
        assert.equal('rawBuf' in largeEnt, false, 'Large compressed-only entry must never pin rawBuf');
        assert.equal(ram.stats().totalBytes, 0);
        assert.equal(ram.stats().largeTotalBytes, 0, 'Before compression, 0 bytes pinned');

        // Concurrent zstd requests share 1 job & discard rawBuf
        const [z1, z2] = await Promise.all([
            ram.getLargeCompressedBufferAsync(largeEnt, 'zstd, gzip'),
            ram.getLargeCompressedBufferAsync(largeEnt, 'zstd, gzip'),
        ]);
        assert.ok(z1 && z2);
        assert.equal(z1.buf, z2.buf);
        assert.equal('rawBuf' in largeEnt, false);
        assert.ok(z1.buf.length < bundleA.length * 0.1, 'Compressed bundle must be dramatically smaller than raw');
        if (z1.encoding === 'zstd') {
            assert.equal(sha256(zlib.zstdDecompressSync(z1.buf)), sha256(bundleA));
        } else {
            assert.equal(sha256(zlib.gunzipSync(z1.buf)), sha256(bundleA));
        }
        assert.equal(ram.stats().largeEntries, 1);
        assert.equal(ram.stats().largeTotalBytes, z1.buf.length);

        // Gzip fallback works too
        const g1 = await ram.getLargeCompressedBufferAsync(largeEnt, 'gzip');
        assert.ok(g1 && g1.encoding === 'gzip');
        assert.equal(sha256(zlib.gunzipSync(g1.buf)), sha256(bundleA));
        assert.equal(ram.stats().largeTotalBytes, z1.buf.length + g1.buf.length);

        // LRU eviction with tight compressed budget
        const bundleBPath = path.join(extDir, 'bundle-b.js');
        const bundleCPath = path.join(extDir, 'bundle-c.js');
        const mediumRawA = crypto.randomBytes(60 * 1024).toString('base64');
        const mediumRawB = crypto.randomBytes(60 * 1024).toString('base64');
        fs.writeFileSync(bundleBPath, mediumRawA, 'utf8');
        fs.writeFileSync(bundleCPath, mediumRawB, 'utf8');
        const tightRam = createStaticRamCache({
            publicRoot: pubDir,
            maxFileBytes: 32 * 1024,
            maxLargeFileBytes: 256 * 1024,
            maxLargeCompressedBytes: 75 * 1024,
            statTtlMs: 0,
        });
        const entB = tightRam.resolveLargeLanAsset('/scripts/extensions/third-party/heavy-bundle/bundle-b.js', { isLoopback: false });
        const entC = tightRam.resolveLargeLanAsset('/scripts/extensions/third-party/heavy-bundle/bundle-c.js', { isLoopback: false });
        assert.ok(entB && entC);
        const compB = await tightRam.getLargeCompressedBufferAsync(entB, 'gzip');
        const compC = await tightRam.getLargeCompressedBufferAsync(entC, 'gzip');
        assert.ok(compB && compC);
        assert.ok(tightRam.stats().largeTotalBytes <= 75 * 1024, `Expected LRU eviction <= 75 KB, got ${tightRam.stats().largeTotalBytes}`);
        assert.equal(tightRam.stats().largeEntries, 1, 'Oldest large compressed entry must be evicted');

        // clear() during in-flight compression never leaks largeTotalBytes
        const entB2 = tightRam.resolveLargeLanAsset('/scripts/extensions/third-party/heavy-bundle/bundle-b.js', { isLoopback: false });
        const inflight = tightRam.getLargeCompressedBufferAsync(entB2, 'gzip');
        tightRam.clear();
        await inflight;
        assert.equal(tightRam.stats().largeTotalBytes, 0);
        assert.equal(tightRam.stats().largeEntries, 0);

        // Middleware integration: loopback fallthrough, LAN 200 compressed + 300s TTL, LAN 304 ETag, >16MB fallthrough, kill-switch
        /** @type {Function[]} */
        const middlewares = [];
        registerV8HttpOptimizer({ get() {}, use(fn) { middlewares.push(fn); } }, { serverDirectory: tmpRoot });
        const staticMw = middlewares[middlewares.length - 1];

        const invoke = async (url, remoteAddress, headers = {}, method = 'GET') => {
            const res = makeMockRes();
            let passedNext = false;
            await staticMw(
                { method, originalUrl: url, url, headers, socket: { remoteAddress } },
                res,
                () => { passedNext = true; },
            );
            return { res, passedNext };
        };

        // Loopback bypasses 2.5 MB bundle -> express.static
        const loopRes = await invoke('/scripts/extensions/third-party/heavy-bundle/bundle-a.js', '127.0.0.1', { 'accept-encoding': 'zstd, gzip' });
        assert.equal(loopRes.passedNext, true);

        // LAN serves compressed 2.5 MB bundle with max-age=300, ETag, Content-Encoding, Vary
        const lanRes = await invoke('/scripts/extensions/third-party/heavy-bundle/bundle-a.js', '192.0.2.42', { 'accept-encoding': 'zstd, gzip' });
        assert.equal(lanRes.passedNext, false);
        assert.equal(lanRes.res.statusCode, 200);
        assert.equal(lanRes.res.headers['cache-control'], 'public, max-age=300');
        assert.ok(lanRes.res.headers['content-encoding'] === 'zstd' || lanRes.res.headers['content-encoding'] === 'gzip');
        assert.match(String(lanRes.res.headers.vary || ''), /accept-encoding/i);
        assert.ok(lanRes.res.headers.etag?.startsWith('W/"'));
        assert.ok(lanRes.res.body && lanRes.res.body.length < bundleA.length * 0.1);

        // LAN 304 on matching If-None-Match
        const lan304 = await invoke('/scripts/extensions/third-party/heavy-bundle/bundle-a.js', '192.0.2.42', {
            'accept-encoding': 'zstd, gzip',
            'if-none-match': lanRes.res.headers.etag,
        });
        assert.equal(lan304.passedNext, false);
        assert.equal(lan304.res.statusCode, 304);
        assert.equal(lan304.res.headers['cache-control'], 'public, max-age=300');
        assert.equal(lan304.res.body, null);

        // LAN > 16 MB falls through to express.static
        const overRes = await invoke('/scripts/extensions/third-party/heavy-bundle/oversized.js', '192.0.2.42', { 'accept-encoding': 'zstd, gzip' });
        assert.equal(overRes.passedNext, true);

        // Kill-switch ST_V8_DISABLE_HTTP_OPT=1 bypasses middleware
        const prevDisable = process.env.ST_V8_DISABLE_HTTP_OPT;
        try {
            process.env.ST_V8_DISABLE_HTTP_OPT = '1';
            const disabledRes = await invoke('/scripts/extensions/third-party/heavy-bundle/bundle-a.js', '192.0.2.42', { 'accept-encoding': 'zstd, gzip' });
            assert.equal(disabledRes.passedNext, true);
        } finally {
            if (prevDisable === undefined) delete process.env.ST_V8_DISABLE_HTTP_OPT;
            else process.env.ST_V8_DISABLE_HTTP_OPT = prevDisable;
        }
    } finally {
        fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
});

test('V15.3-W3-2: applyCharListLazyImages covers persona & inline avatar templates/containers and is cleanly reversible', () => {
    assert.ok(LAZY_AVATAR_TEMPLATE_IDS.includes('user_avatar_template'));
    assert.ok(LAZY_AVATAR_TEMPLATE_IDS.includes('inline_avatar_template'));
    assert.ok(LAZY_AVATAR_CONTAINER_IDS.includes('user_avatar_block'));
    assert.ok(LAZY_AVATAR_CONTAINER_IDS.includes('persona_connections_list'));

    /** @type {Map<string, any>} */
    const byId = new Map();
    /** @type {Array<{ id: string, img: any }>} */
    const trackedImgs = [];

    for (const tplId of LAZY_AVATAR_TEMPLATE_IDS) {
        const frag = createMockElement('fragment');
        const img = createMockElement('img');
        frag.appendChild(img);
        byId.set(tplId, { id: tplId, content: frag });
        trackedImgs.push({ id: tplId, img });
    }
    for (const boxId of LAZY_AVATAR_CONTAINER_IDS) {
        const box = createMockElement('div', boxId);
        const img = createMockElement('img');
        box.appendChild(img);
        byId.set(boxId, box);
        trackedImgs.push({ id: boxId, img });
    }

    const mockDoc = /** @type {any} */ ({
        getElementById: (id) => byId.get(id) || null,
    });
    let charListCallbackEl = null;

    const touchedOn = applyCharListLazyImages({
        enabled: true,
        doc: mockDoc,
        onCharListEl: (el) => { charListCallbackEl = el; },
    });
    assert.equal(touchedOn, trackedImgs.length);
    assert.equal(charListCallbackEl, byId.get('rm_print_characters_block'));
    for (const { id, img } of trackedImgs) {
        assert.equal(img.getAttribute('loading'), 'lazy', `${id} img must get loading="lazy"`);
        assert.equal(img.getAttribute('decoding'), 'async', `${id} img must get decoding="async"`);
    }

    // Reversibility when prefs.charListBoost is disabled
    const touchedOff = applyCharListLazyImages({ enabled: false, doc: mockDoc });
    assert.equal(touchedOff, trackedImgs.length);
    for (const { id, img } of trackedImgs) {
        assert.equal(img.getAttribute('loading'), null, `${id} img loading attr must be removed on disable`);
        assert.equal(img.getAttribute('decoding'), null, `${id} img decoding attr must be removed on disable`);
    }

    // Verify index.js delegates cleanly and stays well under line cap
    const indexSrc = fs.readFileSync(path.join(REPO_ROOT, 'extensions/ST-SpeedBoost/index.js'), 'utf8');
    const indexLines = indexSrc.trimEnd().split(/\r?\n/).length;
    assert.match(indexSrc, /applyCharListLazyImages/);
    assert.ok(indexLines < 650, `index.js must stay < 650 lines (got ${indexLines})`);
});

test('V15.3-W3-3: maybeEncodeThumbWebp (loopback bypass, <6KB skip, WebP + Vary: Accept, APNG skip, disk untouched, kill-switch) & thumbnails.js upgrade patch', async () => {
    clearThumbWebpCache();
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'st-v153-thumb-webp-'));
    try {
        const pngPath = path.join(tmpDir, 'avatar-large.png');
        const tinyPath = path.join(tmpDir, 'avatar-tiny.png');
        const apngPath = path.join(tmpDir, 'avatar-anim.png');

        const largePng = makeFakePng(24 * 1024, false);
        const tinyPng = makeFakePng(3 * 1024, false);
        const animPng = makeFakePng(18 * 1024, true);

        fs.writeFileSync(pngPath, largePng);
        fs.writeFileSync(tinyPath, tinyPng);
        fs.writeFileSync(apngPath, animPng);
        const origPngHash = sha256(largePng);

        const store = createThumbRamCache();
        const largeEnt = store.readEntry(pngPath);
        const tinyEnt = store.readEntry(tinyPath);
        const animEnt = store.readEntry(apngPath);
        assert.equal(largeEnt.path, pngPath);

        let jimpCalls = 0;
        let fakeWebpOut = Buffer.alloc(8 * 1024, 0x57); // ~33% of 24 KB (< 88%)
        const mockJimpLoader = async () => ({
            async read(buf) {
                jimpCalls++;
                assert.ok(Buffer.isBuffer(buf));
                return {
                    async getBuffer(mime) {
                        assert.equal(mime, 'image/webp');
                        return fakeWebpOut;
                    },
                };
            },
        });

        // 1. Loopback bypasses with 0 Jimp calls
        const loopRes = await maybeEncodeThumbWebp(
            largeEnt,
            { socket: { remoteAddress: '127.0.0.1' }, headers: { accept: 'image/webp,image/*,*/*' } },
            mockJimpLoader,
        );
        assert.equal(loopRes.isWebp, false);
        assert.equal(loopRes.varyAccept, false);
        assert.equal(loopRes.buf, largeEnt.buf);
        assert.equal(loopRes.contentType, 'image/png');
        assert.equal(jimpCalls, 0);

        // 2. Tiny (< 6144 bytes) skips Jimp
        const tinyRes = await maybeEncodeThumbWebp(
            tinyEnt,
            { socket: { remoteAddress: '192.0.2.99' }, headers: { accept: 'image/webp,*/*' } },
            mockJimpLoader,
        );
        assert.equal(tinyRes.isWebp, false);
        assert.equal(tinyRes.buf, tinyEnt.buf);
        assert.equal(jimpCalls, 0);

        // 3. No Accept: image/webp skips Jimp but emits Vary: Accept for eligible static LAN PNG/JPEG
        const noWebpAccept = await maybeEncodeThumbWebp(
            largeEnt,
            { socket: { remoteAddress: '192.0.2.99' }, headers: { accept: 'image/png,image/jpeg' } },
            mockJimpLoader,
        );
        assert.equal(noWebpAccept.isWebp, false);
        assert.equal(noWebpAccept.varyAccept, true);
        assert.equal(jimpCalls, 0);

        // 4. Animated APNG skips Jimp
        const animRes = await maybeEncodeThumbWebp(
            animEnt,
            { socket: { remoteAddress: '192.0.2.99' }, headers: { accept: 'image/webp,*/*' } },
            mockJimpLoader,
        );
        assert.equal(animRes.isWebp, false);
        assert.equal(jimpCalls, 0);

        // 5. LAN + Accept: image/webp converts once, returns WebP + Vary: Accept, caches in LRU, disk untouched
        const lanRes1 = await maybeEncodeThumbWebp(
            largeEnt,
            { socket: { remoteAddress: '192.0.2.99' }, headers: { accept: 'image/avif,image/webp,*/*' } },
            mockJimpLoader,
        );
        assert.equal(lanRes1.isWebp, true);
        assert.equal(lanRes1.varyAccept, true);
        assert.equal(lanRes1.contentType, 'image/webp');
        assert.equal(lanRes1.buf, fakeWebpOut);
        assert.ok(lanRes1.etag.endsWith('-w"'));
        assert.equal(jimpCalls, 1);
        assert.equal(sha256(fs.readFileSync(pngPath)), origPngHash, 'Disk thumbnail must never be mutated');

        // Repeat LAN hit comes straight from LRU (0 extra Jimp calls)
        const lanRes2 = await maybeEncodeThumbWebp(
            largeEnt,
            { socket: { remoteAddress: '192.0.2.99' }, headers: { accept: 'image/webp' } },
            mockJimpLoader,
        );
        assert.equal(lanRes2.isWebp, true);
        assert.equal(lanRes2.buf, fakeWebpOut);
        assert.equal(jimpCalls, 1);
        assert.equal(getThumbWebpCacheStats().entries, 1);
        assert.equal(getThumbWebpCacheStats().hits, 1);

        // 6. Ratio gate (>= 88% of original returns original & caches negative result)
        store.invalidate(pngPath);
        assert.equal(getThumbWebpCacheStats().entries, 0);
        fakeWebpOut = Buffer.alloc(Math.ceil(largePng.length * 0.92), 0x57);
        const bigWebpRes = await maybeEncodeThumbWebp(
            largeEnt,
            { socket: { remoteAddress: '192.0.2.99' }, headers: { accept: 'image/webp' } },
            mockJimpLoader,
        );
        assert.equal(bigWebpRes.isWebp, false);
        assert.equal(bigWebpRes.buf, largeEnt.buf);
        assert.equal(jimpCalls, 2);

        // Negative result cached so second call doesn't re-invoke Jimp
        const bigWebpRes2 = await maybeEncodeThumbWebp(
            largeEnt,
            { socket: { remoteAddress: '192.0.2.99' }, headers: { accept: 'image/webp' } },
            mockJimpLoader,
        );
        assert.equal(bigWebpRes2.isWebp, false);
        assert.equal(jimpCalls, 2);

        // 6b. Jimp throw is negative-cached so repeated LAN requests don't re-decode and throw
        store.invalidate(pngPath);
        let throwingCalls = 0;
        const throwingJimpLoader = async () => ({
            async read() {
                throwingCalls++;
                throw new Error('corrupt thumb');
            },
        });
        const errRes1 = await maybeEncodeThumbWebp(
            largeEnt,
            { socket: { remoteAddress: '192.0.2.99' }, headers: { accept: 'image/webp' } },
            throwingJimpLoader,
        );
        const errRes2 = await maybeEncodeThumbWebp(
            largeEnt,
            { socket: { remoteAddress: '192.0.2.99' }, headers: { accept: 'image/webp' } },
            throwingJimpLoader,
        );
        assert.equal(errRes1.isWebp, false);
        assert.equal(errRes1.varyAccept, true);
        assert.equal(errRes2.isWebp, false);
        assert.equal(errRes2.varyAccept, true);
        assert.equal(throwingCalls, 1);

        // 7. Kill-switch ST_V8_DISABLE_THUMB_WEBP=1 bypasses completely
        store.invalidate(pngPath);
        fakeWebpOut = Buffer.alloc(4096, 0x57);
        const prevKill = process.env.ST_V8_DISABLE_THUMB_WEBP;
        try {
            process.env.ST_V8_DISABLE_THUMB_WEBP = '1';
            const killRes = await maybeEncodeThumbWebp(
                largeEnt,
                { socket: { remoteAddress: '192.0.2.99' }, headers: { accept: 'image/webp' } },
                mockJimpLoader,
            );
            assert.equal(killRes.isWebp, false);
            assert.equal(killRes.buf, largeEnt.buf);
            assert.equal(jimpCalls, 2);
        } finally {
            if (prevKill === undefined) delete process.env.ST_V8_DISABLE_THUMB_WEBP;
            else process.env.ST_V8_DISABLE_THUMB_WEBP = prevKill;
        }

        // 8. Patcher fresh-install AND v15.2 -> v15.3 upgrade on src/endpoints/thumbnails.js
        const stDir = path.join(tmpDir, 'st-fresh');
        fs.mkdirSync(path.join(stDir, 'src', 'endpoints'), { recursive: true });
        const vanillaThumb = fs.readFileSync(path.join(REPO_ROOT, 'tests/fixtures/st-vanilla/src/endpoints/thumbnails.js'), 'utf8');
        fs.writeFileSync(path.join(stDir, 'src', 'endpoints', 'thumbnails.js'), vanillaThumb, 'utf8');

        const backup = new BackupSession(stDir, ['patch_ram_caches']);
        const results = [];
        const incompatibleFiles = [];
        await applyRamCachesPatch({
            stPath: stDir,
            selected: new Set(['patch_ram_caches']),
            backup,
            results,
            incompatibleFiles,
        });
        const patchedFresh = fs.readFileSync(path.join(stDir, 'src', 'endpoints', 'thumbnails.js'), 'utf8');
        assert.equal(isCoreHookApplied('patch_ram_caches', 'src/endpoints/thumbnails.js', patchedFresh), true);
        assert.match(patchedFresh, /maybeEncodeThumbWebp/);
        assert.match(patchedFresh, /_stThumbWebpLanV153/);
        assert.match(patchedFresh, /response\.vary\('Accept'\)/);

        // Simulate v15.2 pre-upgrade thumbnails.js -> patch-units says needs_patch, applyRamCachesPatch upgrades cleanly
        const stUpgradeDir = path.join(tmpDir, 'st-upgrade');
        fs.mkdirSync(path.join(stUpgradeDir, 'src', 'endpoints'), { recursive: true });
        const v152Thumb = patchedFresh
            .replace("import { createThumbRamCache, maybeEncodeThumbWebp } from '../st-v8-settings-engine.js';", "import { createThumbRamCache } from '../st-v8-settings-engine.js';")
            .replace(
                /\/\/ \[ST-LagFix v15\.3\.0\] _stThumbWebpLanV153[\s\S]*?return response\.send\(_tOut\.buf\);/,
                [
                    'const _tEnt = readThumbEntryCached(pathToCachedFile);',
                    "                const _ifNoneMatch = request.headers['if-none-match'];",
                    "                if (_ifNoneMatch && _ifNoneMatch === _tEnt.etag && !response.getHeader('Cache-Control')) {",
                    "                    response.setHeader('ETag', _tEnt.etag);",
                    "                    response.setHeader('Cache-Control', 'private, max-age=3600, must-revalidate');",
                    '                    return response.sendStatus(304);',
                    '                }',
                    "                response.setHeader('ETag', _tEnt.etag);",
                    "                if (!response.getHeader('Cache-Control')) {",
                    "                    response.setHeader('Cache-Control', 'private, max-age=3600, must-revalidate');",
                    '                }',
                    "                response.setHeader('Content-Type', _tEnt.contentType);",
                    '                return response.send(_tEnt.buf);',
                ].join('\n'),
            );
        fs.writeFileSync(path.join(stUpgradeDir, 'src', 'endpoints', 'thumbnails.js'), v152Thumb, 'utf8');
        const ramUnit = CORE_PATCH_UNITS.find((u) => u.id === 'patch_ram_caches');
        assert.ok(ramUnit);
        const beforeEval = ramUnit.evaluate({
            read: (rel) => (rel === 'src/endpoints/thumbnails.js' ? v152Thumb : null),
            sidecarUpToDate: () => true,
        });
        assert.equal(beforeEval.status, 'needs_patch');

        const backupUp = new BackupSession(stUpgradeDir, ['patch_ram_caches']);
        await applyRamCachesPatch({
            stPath: stUpgradeDir,
            selected: new Set(['patch_ram_caches']),
            backup: backupUp,
            results: [],
            incompatibleFiles: [],
        });
        const upgradedThumb = fs.readFileSync(path.join(stUpgradeDir, 'src', 'endpoints', 'thumbnails.js'), 'utf8');
        assert.equal(isCoreHookApplied('patch_ram_caches', 'src/endpoints/thumbnails.js', upgradedThumb), true);
        const afterEval = ramUnit.evaluate({
            read: (rel) => (rel === 'src/endpoints/thumbnails.js' ? upgradedThumb : null),
            sidecarUpToDate: () => true,
        });
        assert.equal(afterEval.status, 'already_applied');
    } finally {
        clearThumbWebpCache();
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
});

test('V15.3-W3-4: Android LAN & iPhone LAN parity (thin-client, hidden anim pause, display-proxy) + Tab 3 UI copy', () => {
    const androidUa = 'Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36';
    const iphoneUa = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1';
    const pcUa = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36';

    const androidProfile = detectClientProfile(
        { screen: { width: 412, height: 915 }, devicePixelRatio: 2.625, isSecureContext: false },
        { userAgent: androidUa, platform: 'Linux armv8l', maxTouchPoints: 5, deviceMemory: 8 },
        { hostname: '192.0.2.55' },
    );
    const iphoneProfile = detectClientProfile(
        { screen: { width: 390, height: 844 }, devicePixelRatio: 3, isSecureContext: false },
        { userAgent: iphoneUa, platform: 'iPhone', maxTouchPoints: 5 },
        { hostname: '192.0.2.55' },
    );
    const pcProfile = detectClientProfile(
        { screen: { width: 1920, height: 1080 }, devicePixelRatio: 1, isSecureContext: true },
        { userAgent: pcUa, platform: 'Win32', maxTouchPoints: 0, deviceMemory: 16 },
        { hostname: '127.0.0.1' },
    );

    // Identical 'standard' tier on both Android LAN & iPhone LAN, 'off' on PC loopback
    assert.equal(resolveIosThinClientTier('auto', androidProfile), 'standard');
    assert.equal(resolveIosThinClientTier('auto', iphoneProfile), 'standard');
    assert.equal(resolveIosThinClientTier('auto', pcProfile), 'off');

    // Display-proxy WebP enabled on both Android LAN & iPhone LAN, OFF on PC loopback
    const prevIosFlag = globalThis.__ST_IOS_THIN_CLIENT__;
    const prevTierFlag = globalThis.__ST_IOS_THIN_TIER__;
    const prevTrunc = globalThis.__ST_LOCAL_CHAT_TRUNCATION__;
    const prevTok = globalThis.__ST_V12_DISABLE_TOKEN_WORKER__;
    const prevComp = globalThis.__ST_V12_DISABLE_COMPUTE_WORKER__;
    const prevCtrl = globalThis.__ST_IOS_THIN_CONTROLLER__;
    try {
        delete globalThis.__ST_IOS_THIN_CLIENT__;
        delete globalThis.__ST_IOS_THIN_TIER__;
        assert.equal(shouldEnableDisplayImageProxy('auto', { userAgent: androidUa, hostname: '192.0.2.55' }), true);
        assert.equal(shouldEnableDisplayImageProxy('auto', { userAgent: iphoneUa, hostname: '192.0.2.55' }), true);
        assert.equal(shouldEnableDisplayImageProxy('auto', { userAgent: pcUa, hostname: '127.0.0.1' }), false);

        // Visibility animation pause class toggled identically for both Android LAN & iPhone LAN
        for (const [label, nav, screen, dpr] of [
            ['Android LAN', { userAgent: androidUa, platform: 'Linux armv8l', maxTouchPoints: 5, deviceMemory: 8 }, { width: 412, height: 915 }, 2.625],
            ['iPhone LAN', { userAgent: iphoneUa, platform: 'iPhone', maxTouchPoints: 5 }, { width: 390, height: 844 }, 3],
        ]) {
            const docEl = createMockElement('html');
            const docListeners = new Map();
            const mockDoc = {
                documentElement: docEl,
                visibilityState: 'visible',
                getElementById: () => null,
                addEventListener(type, fn) {
                    if (!docListeners.has(type)) docListeners.set(type, []);
                    docListeners.get(type).push(fn);
                },
                removeEventListener(type, fn) {
                    const arr = docListeners.get(type);
                    if (!arr) return;
                    const idx = arr.indexOf(fn);
                    if (idx >= 0) arr.splice(idx, 1);
                },
            };
            const ctrl = initIosThinClient({
                getPrefs: () => ({ iosThinClient: 'auto' }),
                win: {
                    navigator: nav,
                    location: { hostname: '192.0.2.55' },
                    screen,
                    devicePixelRatio: dpr,
                    addEventListener() {},
                    removeEventListener() {},
                },
                doc: /** @type {any} */ (mockDoc),
                storage: createMemoryStorage(),
            });
            assert.equal(ctrl.tier, 'standard', `${label} must activate standard tier`);
            assert.equal(docEl.classList.contains('st-ios-jetsam-guard'), true, `${label} must enable st-ios-jetsam-guard`);
            assert.equal(globalThis.__ST_LOCAL_CHAT_TRUNCATION__, 6, `${label} must set truncation=6`);

            mockDoc.visibilityState = 'hidden';
            for (const fn of (docListeners.get('visibilitychange') || []).slice()) fn();
            assert.equal(docEl.classList.contains('st-page-hidden'), true, `${label} must pause animations via st-page-hidden when hidden`);

            mockDoc.visibilityState = 'visible';
            for (const fn of (docListeners.get('visibilitychange') || []).slice()) fn();
            assert.equal(docEl.classList.contains('st-page-hidden'), false, `${label} must resume animations when visible`);

            ctrl.destroy();
            assert.equal(docEl.classList.contains('st-ios-jetsam-guard'), false);
        }
    } finally {
        if (prevIosFlag === undefined) delete globalThis.__ST_IOS_THIN_CLIENT__;
        else globalThis.__ST_IOS_THIN_CLIENT__ = prevIosFlag;
        if (prevTierFlag === undefined) delete globalThis.__ST_IOS_THIN_TIER__;
        else globalThis.__ST_IOS_THIN_TIER__ = prevTierFlag;
        if (prevTrunc === undefined) delete globalThis.__ST_LOCAL_CHAT_TRUNCATION__;
        else globalThis.__ST_LOCAL_CHAT_TRUNCATION__ = prevTrunc;
        if (prevTok === undefined) delete globalThis.__ST_V12_DISABLE_TOKEN_WORKER__;
        else globalThis.__ST_V12_DISABLE_TOKEN_WORKER__ = prevTok;
        if (prevComp === undefined) delete globalThis.__ST_V12_DISABLE_COMPUTE_WORKER__;
        else globalThis.__ST_V12_DISABLE_COMPUTE_WORKER__ = prevComp;
        if (prevCtrl === undefined) delete globalThis.__ST_IOS_THIN_CONTROLLER__;
        else globalThis.__ST_IOS_THIN_CONTROLLER__ = prevCtrl;
    }

    // Tab 3 UI copy mentions Android & iPhone LAN and explains balanced default vs opt-in low-RAM blockers
    const drawerSrc = fs.readFileSync(path.join(REPO_ROOT, 'extensions/ST-SpeedBoost/drawer-ui.js'), 'utf8');
    const styleSrc = fs.readFileSync(path.join(REPO_ROOT, 'extensions/ST-SpeedBoost/style.css'), 'utf8');
    assert.match(drawerSrc, /Điện Thoại \(Android &amp; iPhone qua Wi-Fi LAN\)|Điện thoại \(Android &amp; iPhone qua Wi-Fi LAN\)/);
    assert.match(drawerSrc, /Đủ 100% extension &amp; script thứ 3, tự dàn tải mượt/);
    assert.match(drawerSrc, /máy RAM yếu/i);
    assert.match(styleSrc, /st-page-hidden/);

    const container = createMockElement('div', 'root');
    const mockUiDoc = /** @type {any} */ ({
        createElement: (tag) => createMockElement(tag),
    });
    const extPanel = mountLocalExtFilterPanel(/** @type {any} */ (container), {
        doc: mockUiDoc,
        storage: createMemoryStorage(),
        manifests: {},
        loaderActive: true,
    });
    const collectText = (el) => (el.textContent || '') + (el.children || []).map(collectText).join(' ');
    const extPanelText = collectText(container);
    assert.match(extPanelText, /Android & iPhone qua Wi-Fi LAN/);
    assert.match(extPanelText, /Đủ 100% extension & script thứ 3, tự dàn tải mượt/);
    assert.match(extPanelText, /RAM yếu/i);
    extPanel.destroy();

    const superRoot = createMockElement('div', 'super');
    const superPanel = mountMobileSuperOptControls(/** @type {any} */ (superRoot), {
        doc: mockUiDoc,
        storage: createMemoryStorage(),
        globalScope: {},
    });
    const superText = collectText(superRoot);
    assert.match(superText, /Android & iPhone qua Wi-Fi LAN/);
    assert.match(superText, /Đủ 100% extension & script thứ 3, tự dàn tải mượt/);
    assert.match(superText, /RAM yếu/i);
    superPanel.destroy();
});

// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function makeTmpDir(prefix = 'st-v141-imgproxy-') {
    return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makePngChunk(type, payload) {
    const lenBuf = Buffer.alloc(4);
    lenBuf.writeUInt32BE(payload.length, 0);
    return Buffer.concat([lenBuf, Buffer.from(type, 'latin1'), payload, Buffer.alloc(4, 0)]);
}

function makeStaticPng(sizeBytes, fillByte = 0x22) {
    const ihdr = makePngChunk('IHDR', Buffer.alloc(13, 0));
    const header = Buffer.concat([PNG_SIG, ihdr]);
    const padLen = Math.max(0, sizeBytes - header.length);
    return Buffer.concat([header, Buffer.alloc(padLen, fillByte)]);
}

function makeApng(sizeBytes) {
    const ihdr = makePngChunk('IHDR', Buffer.alloc(13, 0));
    const actl = makePngChunk('acTL', Buffer.from([0, 0, 0, 2, 0, 0, 0, 0]));
    const idat = makePngChunk('IDAT', Buffer.alloc(16, 0x01));
    const head = Buffer.concat([PNG_SIG, ihdr, actl, idat]);
    return Buffer.concat([head, Buffer.alloc(Math.max(0, sizeBytes - head.length), 0x00)]);
}

function makeAnimGif(sizeBytes) {
    const head = Buffer.from('GIF89a\x01\x00\x01\x00\x00\x00\x00NETSCAPE2.0', 'latin1');
    return Buffer.concat([head, Buffer.alloc(Math.max(0, sizeBytes - head.length), 0x00)]);
}

function makeAnimWebp(sizeBytes) {
    const head = Buffer.from('RIFF\x00\x00\x00\x00WEBPVP8X\x0a\x00\x00\x00\x02\x00\x00\x00\x00\x00\x00\x00\x00\x00ANIM', 'latin1');
    return Buffer.concat([head, Buffer.alloc(Math.max(0, sizeBytes - head.length), 0x00)]);
}

function sha256(buf) {
    return crypto.createHash('sha256').update(buf).digest('hex');
}

test('V14.1-4 resolveProxyImagePath: multi-root allowlist, backwards-compat string baseDir & hard security containment', async () => {
    const plugin = await import('../templates/st-v10-server-plugin.mjs');
    assert.equal(typeof plugin.resolveProxyImagePath, 'function', 'resolveProxyImagePath must be exported');

    const tmpRoot = makeTmpDir('st-v141-resolve-');
    try {
        const userRoot = path.join(tmpRoot, 'data', 'alice');
        const dirs = {
            userImages: path.join(userRoot, 'user', 'images'),
            backgrounds: path.join(userRoot, 'backgrounds'),
            characters: path.join(userRoot, 'characters'),
            avatars: path.join(userRoot, 'User Avatars'),
        };
        const outsideDir = path.join(tmpRoot, 'outside');
        for (const d of [...Object.values(dirs), path.join(dirs.userImages, 'a'), path.join(dirs.backgrounds, 'sub'), outsideDir]) {
            fs.mkdirSync(d, { recursive: true });
        }

        const pngBytes = makeStaticPng(2048, 0x33);
        const castlePath = path.join(dirs.backgrounds, 'castle.png');
        const heroPath = path.join(dirs.characters, 'hero.png');
        const avatarPath = path.join(dirs.avatars, 'me.png');
        const nestedImgPath = path.join(dirs.userImages, 'a', 'b.png');
        fs.writeFileSync(castlePath, pngBytes);
        fs.writeFileSync(heroPath, pngBytes);
        fs.writeFileSync(avatarPath, pngBytes);
        fs.writeFileSync(nestedImgPath, pngBytes);

        for (const ext of ['.jpg', '.jpeg', '.webp', '.bmp', '.gif']) {
            fs.writeFileSync(path.join(dirs.backgrounds, `sample${ext}`), pngBytes);
        }

        for (const badExt of ['.svg', '.svgz', '.html', '.htm', '.js', '.json', '.yaml']) {
            fs.writeFileSync(path.join(dirs.backgrounds, `blocked${badExt}`), 'blocked');
        }
        fs.writeFileSync(path.join(userRoot, 'secrets.json'), '{"apiKey":"redacted"}');
        fs.writeFileSync(path.join(tmpRoot, 'config.yaml'), 'listen: false\n');
        fs.writeFileSync(path.join(outsideDir, 'secret.png'), pngBytes);
        fs.writeFileSync(path.join(outsideDir, 'leak.json'), '{"secret":true}');
        fs.writeFileSync(path.join(outsideDir, 'xss.svg'), '<svg onload="alert(1)"/>');

        const rBg = plugin.resolveProxyImagePath('/backgrounds/castle.png', dirs);
        assert.equal(rBg.ok, true);
        if (rBg.ok) {
            assert.equal(rBg.rootKey, 'backgrounds');
            assert.equal(rBg.relPath, 'castle.png');
            assert.equal(rBg.filePath, fs.realpathSync(castlePath));
        }

        const rChar = plugin.resolveProxyImagePath('/characters/hero.png', dirs);
        assert.equal(rChar.ok, true);
        if (rChar.ok) {
            assert.equal(rChar.rootKey, 'characters');
            assert.equal(rChar.relPath, 'hero.png');
            assert.equal(rChar.filePath, fs.realpathSync(heroPath));
        }

        const rAvatarEnc = plugin.resolveProxyImagePath('/User%20Avatars/me.png', dirs);
        assert.equal(rAvatarEnc.ok, true);
        if (rAvatarEnc.ok) {
            assert.equal(rAvatarEnc.rootKey, 'avatars');
            assert.equal(rAvatarEnc.relPath, 'me.png');
            assert.equal(rAvatarEnc.filePath, fs.realpathSync(avatarPath));
        }

        const rAvatarRaw = plugin.resolveProxyImagePath('/User Avatars/me.png', dirs);
        assert.equal(rAvatarRaw.ok, true);
        if (rAvatarRaw.ok) {
            assert.equal(rAvatarRaw.rootKey, 'avatars');
            assert.equal(rAvatarRaw.relPath, 'me.png');
            assert.equal(rAvatarRaw.filePath, fs.realpathSync(avatarPath));
        }

        const rUserImg = plugin.resolveProxyImagePath('/user/images/a/b.png', dirs);
        assert.equal(rUserImg.ok, true);
        if (rUserImg.ok) {
            assert.equal(rUserImg.rootKey, 'userImages');
            assert.equal(rUserImg.relPath, 'a/b.png');
            assert.equal(rUserImg.filePath, fs.realpathSync(nestedImgPath));
        }

        const rLegacyStr = plugin.resolveProxyImagePath('/user/images/a/b.png', dirs.userImages);
        assert.equal(rLegacyStr.ok, true);
        if (rLegacyStr.ok) {
            assert.equal(rLegacyStr.rootKey, 'userImages');
            assert.equal(rLegacyStr.filePath, fs.realpathSync(nestedImgPath));
        }
        const rLegacyBgRejected = plugin.resolveProxyImagePath('/backgrounds/castle.png', dirs.userImages);
        assert.equal(rLegacyBgRejected.ok, false);

        const rRootFallback = plugin.resolveProxyImagePath('/backgrounds/castle.png', { root: userRoot });
        assert.equal(rRootFallback.ok, true);
        if (rRootFallback.ok) {
            assert.equal(rRootFallback.rootKey, 'backgrounds');
            assert.equal(rRootFallback.filePath, fs.realpathSync(castlePath));
        }

        for (const ext of ['.jpg', '.jpeg', '.webp', '.bmp', '.gif']) {
            const rExt = plugin.resolveProxyImagePath(`/backgrounds/sample${ext}`, dirs);
            assert.equal(rExt.ok, true, `Expected allowed raster extension ${ext} to succeed`);
        }

        const rejectedInputs = [
            '../secrets.json',
            '/backgrounds/../secrets.json',
            '/backgrounds/%2e%2e/secrets.json',
            '/backgrounds/sub/../../config.yaml',
            '/characters/%2e%2e/secrets.json',
            '/User%20Avatars/../secrets.json',
            '\\evil',
            '/backgrounds/castle\\..png',
            '/backgrounds/castle.png\0.jpg',
            '/backgrounds/castle.png%00.jpg',
            '/backgrounds/',
            'https://example.com/a.png',
            'http://127.0.0.1:8000/backgrounds/castle.png',
            '//example.com/backgrounds/castle.png',
            '/backgrounds/blocked.svg',
            '/backgrounds/blocked.svgz',
            '/backgrounds/blocked.html',
            '/backgrounds/blocked.htm',
            '/backgrounds/blocked.js',
            '/backgrounds/blocked.json',
            '/backgrounds/blocked.yaml',
        ];
        for (const bad of rejectedInputs) {
            const res = plugin.resolveProxyImagePath(bad, dirs);
            assert.equal(res.ok, false, `Expected "${bad}" to be rejected`);
            if (!res.ok) {
                assert.ok(res.status === 400 || res.status === 403, `Expected 400/403 for "${bad}", got ${res.status}`);
            }
        }

        const bgEscape = path.join(dirs.backgrounds, 'escape_dir');
        const charEscape = path.join(dirs.characters, 'escape_dir');
        fs.symlinkSync(outsideDir, bgEscape, process.platform === 'win32' ? 'junction' : 'dir');
        fs.symlinkSync(outsideDir, charEscape, process.platform === 'win32' ? 'junction' : 'dir');

        const rBgEsc = plugin.resolveProxyImagePath('/backgrounds/escape_dir/secret.png', dirs);
        assert.equal(rBgEsc.ok, false);
        if (!rBgEsc.ok) assert.equal(rBgEsc.status, 403);

        const rCharEsc = plugin.resolveProxyImagePath('/characters/escape_dir/secret.png', dirs);
        assert.equal(rCharEsc.ok, false);
        if (!rCharEsc.ok) assert.equal(rCharEsc.status, 403);

        let canCreateFileSymlink = false;
        try {
            fs.symlinkSync(path.join(outsideDir, 'leak.json'), path.join(dirs.backgrounds, 'ext_json.png'), 'file');
            fs.symlinkSync(path.join(outsideDir, 'xss.svg'), path.join(dirs.backgrounds, 'ext_svg.png'), 'file');
            fs.symlinkSync(path.join(dirs.backgrounds, 'blocked.svg'), path.join(dirs.backgrounds, 'intra_svg.png'), 'file');
            fs.symlinkSync(path.join(dirs.backgrounds, 'blocked.json'), path.join(dirs.backgrounds, 'intra_json.png'), 'file');
            canCreateFileSymlink = true;
        } catch {}

        if (canCreateFileSymlink) {
            for (const symSrc of [
                '/backgrounds/ext_json.png',
                '/backgrounds/ext_svg.png',
                '/backgrounds/intra_svg.png',
                '/backgrounds/intra_json.png',
            ]) {
                const rSym = plugin.resolveProxyImagePath(symSrc, dirs);
                assert.equal(rSym.ok, false, `Expected symlink ${symSrc} to be rejected`);
                if (!rSym.ok) assert.equal(rSym.status, 403);
            }
        }
    } finally {
        fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
});

test('V14.1-4 /img-proxy & /health: multi-user cache isolation, 4K bg resize, animated bypass, >32MB guard & anonymous imgProxyStats', async () => {
    const plugin = await import('../templates/st-v10-server-plugin.mjs');

    const tmpRoot = makeTmpDir('st-v141-e2e-');
    try {
        const makeUserDirs = (handle) => {
            const root = path.join(tmpRoot, 'data', handle);
            const dirs = {
                root,
                userImages: path.join(root, 'user', 'images'),
                backgrounds: path.join(root, 'backgrounds'),
                characters: path.join(root, 'characters'),
                avatars: path.join(root, 'User Avatars'),
            };
            for (const d of [dirs.userImages, dirs.backgrounds, dirs.characters, dirs.avatars]) {
                fs.mkdirSync(d, { recursive: true });
            }
            return dirs;
        };

        const aliceDirs = makeUserDirs('alice');
        const bobDirs = makeUserDirs('bob');

        // Identical filename, identical byte size, identical mtime, different payload bytes for Alice vs Bob
        const aliceBgBytes = makeStaticPng(160 * 1024, 0xaa);
        const bobBgBytes = makeStaticPng(160 * 1024, 0xbb);
        const aliceBgPath = path.join(aliceDirs.backgrounds, 'bg.png');
        const bobBgPath = path.join(bobDirs.backgrounds, 'bg.png');
        fs.writeFileSync(aliceBgPath, aliceBgBytes);
        fs.writeFileSync(bobBgPath, bobBgBytes);
        const sameTime = new Date(1_700_000_000_000);
        fs.utimesSync(aliceBgPath, sameTime, sameTime);
        fs.utimesSync(bobBgPath, sameTime, sameTime);

        const wall4kBytes = makeStaticPng(240 * 1024, 0x44);
        const wall4kPath = path.join(aliceDirs.backgrounds, 'wall.png');
        fs.writeFileSync(wall4kPath, wall4kBytes);
        const wallOrigSha = sha256(wall4kBytes);

        const heroCharBytes = makeStaticPng(150 * 1024, 0x55);
        fs.writeFileSync(path.join(aliceDirs.characters, 'hero.png'), heroCharBytes);

        const avatarBytes = makeStaticPng(145 * 1024, 0x66);
        fs.writeFileSync(path.join(aliceDirs.avatars, 'me.png'), avatarBytes);

        const gifBytes = makeAnimGif(130 * 1024);
        const apngBytes = makeApng(130 * 1024);
        const webpAnimBytes = makeAnimWebp(130 * 1024);
        fs.writeFileSync(path.join(aliceDirs.backgrounds, 'anim.gif'), gifBytes);
        fs.writeFileSync(path.join(aliceDirs.backgrounds, 'anim.png'), apngBytes);
        fs.writeFileSync(path.join(aliceDirs.backgrounds, 'anim.webp'), webpAnimBytes);

        const hugePath = path.join(aliceDirs.backgrounds, 'oversize.png');
        fs.writeFileSync(hugePath, PNG_SIG);
        fs.truncateSync(hugePath, 33 * 1024 * 1024);

        let jimpCalls = 0;
        const resizedWidths = [];
        const mockJimp = {
            async read(buf) {
                jimpCalls++;
                const tag = sha256(buf).slice(0, 12);
                return {
                    bitmap: { width: 3840, height: 2160, data: Buffer.alloc(16) },
                    resize({ w }) {
                        resizedWidths.push(w);
                        this.bitmap.width = w;
                        return this;
                    },
                    async getBuffer(mime) {
                        assert.equal(mime, 'image/webp');
                        return Buffer.from(`RIFF\x1c\x00\x00\x00WEBPVP8 ${tag}`, 'latin1');
                    },
                };
            },
        };

        const routes = { get: new Map(), post: new Map() };
        const fakeRouter = {
            get: (p, fn) => routes.get.set(p, fn),
            post: (p, fn) => routes.post.set(p, fn),
        };
        await plugin.init(fakeRouter, {
            serverDirectory: tmpRoot,
            publicRoot: path.join(tmpRoot, 'public'),
            telemetryPath: path.join(tmpRoot, 'data', '_cache', 'telemetry.json'),
            enableUserAccounts: true,
            jimpLoader: async () => mockJimp,
        });

        const invoke = async (routePath, { query = {}, headers = {}, user } = {}) => {
            const fn = routes.get.get(routePath);
            assert.ok(fn, `Missing GET route ${routePath}`);
            /** @type {{ code: number, jsonBody: any, rawBody: any, headers: Record<string, string> }} */
            const out = { code: 200, jsonBody: null, rawBody: null, headers: {} };
            const req = { method: 'GET', query, headers, user };
            const res = {
                setHeader(k, v) { out.headers[String(k).toLowerCase()] = String(v); },
                status(c) { out.code = c; return this; },
                sendStatus(c) { out.code = c; return this; },
                json(b) { out.jsonBody = b; return this; },
                end(b) { out.rawBody = b ?? null; return this; },
            };
            await fn(req, res);
            return out;
        };

        const aliceUser = { directories: aliceDirs, profile: { handle: 'alice', admin: false } };
        const bobUser = { directories: bobDirs, profile: { handle: 'bob', admin: false } };

        const unauthRes = await invoke('/img-proxy', {
            query: { src: '/backgrounds/bg.png', w: '960' },
            user: { directories: aliceDirs, profile: {} },
        });
        assert.equal(unauthRes.code, 403);
        assert.equal(unauthRes.headers['x-content-type-options'], 'nosniff');

        const rAlice1 = await invoke('/img-proxy', { query: { src: '/backgrounds/bg.png', w: '960' }, user: aliceUser });
        assert.equal(rAlice1.code, 200);
        assert.equal(rAlice1.headers['content-type'], 'image/webp');
        assert.equal(rAlice1.headers['x-content-type-options'], 'nosniff');
        assert.equal(rAlice1.headers['x-st-img-proxy'], 'miss');

        const rBob1 = await invoke('/img-proxy', { query: { src: '/backgrounds/bg.png', w: '960' }, user: bobUser });
        assert.equal(rBob1.code, 200);
        assert.equal(rBob1.headers['content-type'], 'image/webp');
        assert.equal(rBob1.headers['x-content-type-options'], 'nosniff');
        assert.equal(rBob1.headers['x-st-img-proxy'], 'miss', 'Bob must NOT hit Alice cache entry');
        assert.notEqual(
            Buffer.compare(rAlice1.rawBody, rBob1.rawBody),
            0,
            'Alice and Bob must receive distinct encoded bytes',
        );

        const rAlice2 = await invoke('/img-proxy', { query: { src: '/backgrounds/bg.png', w: '960' }, user: aliceUser });
        assert.equal(rAlice2.code, 200);
        assert.equal(rAlice2.headers['x-st-img-proxy'], 'hit');
        assert.equal(Buffer.compare(rAlice2.rawBody, rAlice1.rawBody), 0);

        const rBob2 = await invoke('/img-proxy', { query: { src: '/backgrounds/bg.png', w: '960' }, user: bobUser });
        assert.equal(rBob2.code, 200);
        assert.equal(rBob2.headers['x-st-img-proxy'], 'hit');
        assert.equal(Buffer.compare(rBob2.rawBody, rBob1.rawBody), 0);

        const rWall = await invoke('/img-proxy', { query: { src: '/backgrounds/wall.png', w: '960' }, user: aliceUser });
        assert.equal(rWall.code, 200);
        assert.equal(rWall.headers['content-type'], 'image/webp');
        assert.equal(rWall.headers['x-content-type-options'], 'nosniff');
        assert.equal(rWall.headers['x-st-img-proxy'], 'miss');
        assert.equal(resizedWidths[resizedWidths.length - 1], 960);
        assert.equal(sha256(fs.readFileSync(wall4kPath)), wallOrigSha, 'Original disk file must remain byte-identical');

        const rChar = await invoke('/img-proxy', { query: { src: '/characters/hero.png', w: '512' }, user: aliceUser });
        assert.equal(rChar.code, 200);
        assert.equal(rChar.headers['content-type'], 'image/webp');
        assert.equal(rChar.headers['x-content-type-options'], 'nosniff');

        const rAv = await invoke('/img-proxy', { query: { src: '/User%20Avatars/me.png', w: '256' }, user: aliceUser });
        assert.equal(rAv.code, 200);
        assert.equal(rAv.headers['content-type'], 'image/webp');
        assert.equal(rAv.headers['x-content-type-options'], 'nosniff');

        const jimpBeforeAnim = jimpCalls;
        for (const [src, expectedMime, expectedBuf] of /** @type {const} */ ([
            ['/backgrounds/anim.gif', 'image/gif', gifBytes],
            ['/backgrounds/anim.png', 'image/png', apngBytes],
            ['/backgrounds/anim.webp', 'image/webp', webpAnimBytes],
        ])) {
            const rAnim = await invoke('/img-proxy', { query: { src, w: '960' }, user: aliceUser });
            assert.equal(rAnim.code, 200);
            assert.equal(rAnim.headers['content-type'], expectedMime);
            assert.equal(rAnim.headers['x-content-type-options'], 'nosniff');
            assert.equal(rAnim.headers['x-st-img-proxy'], 'bypass-animated');
            assert.equal(Buffer.compare(rAnim.rawBody, expectedBuf), 0);
        }
        assert.equal(jimpCalls, jimpBeforeAnim, 'Animated backgrounds must not invoke Jimp');

        const rHuge = await invoke('/img-proxy', { query: { src: '/backgrounds/oversize.png', w: '960' }, user: aliceUser });
        assert.equal(rHuge.code, 413);
        assert.equal(rHuge.headers['x-content-type-options'], 'nosniff');

        const health = await invoke('/health', { user: aliceUser });
        assert.equal(health.code, 200);
        assert.ok(health.jsonBody && typeof health.jsonBody.imgProxyStats === 'object', '/health must include imgProxyStats');
        const stats = health.jsonBody.imgProxyStats;
        assert.deepEqual(
            Object.keys(stats).toSorted(),
            ['bypasses', 'bytesIn', 'bytesOut', 'errors', 'hits', 'misses'],
        );
        for (const [k, v] of Object.entries(stats)) {
            assert.equal(typeof v, 'number', `imgProxyStats.${k} must be a number`);
            assert.ok(Number.isFinite(v) && v >= 0, `imgProxyStats.${k} must be non-negative finite`);
        }
        assert.equal(stats.hits, 2);
        assert.equal(stats.misses, 5);
        assert.equal(stats.bypasses, 3);
        assert.equal(stats.errors, 2);
        assert.ok(stats.bytesIn > stats.bytesOut && stats.bytesOut > 0, `Expected bytesIn > bytesOut > 0, got in=${stats.bytesIn} out=${stats.bytesOut}`);

        const serializedHealth = JSON.stringify(health.jsonBody);
        for (const forbidden of ['alice', 'bob', 'wall.png', 'bg.png', 'hero.png', 'anim.gif', tmpRoot]) {
            assert.equal(serializedHealth.includes(forbidden), false, `/health must not leak "${forbidden}"`);
        }

        const defaultBgDir = path.join(tmpRoot, 'data', 'default-user', 'backgrounds');
        fs.mkdirSync(defaultBgDir, { recursive: true });
        fs.writeFileSync(path.join(defaultBgDir, 'fallback.png'), makeStaticPng(150 * 1024, 0x77));
        const suRoutes = { get: new Map(), post: new Map() };
        await plugin.init(
            { get: (p, fn) => suRoutes.get.set(p, fn), post: (p, fn) => suRoutes.post.set(p, fn) },
            {
                serverDirectory: tmpRoot,
                publicRoot: path.join(tmpRoot, 'public'),
                telemetryPath: path.join(tmpRoot, 'data', '_cache', 'telemetry-su.json'),
                enableUserAccounts: false,
                jimpLoader: async () => mockJimp,
            },
        );
        const suOut = { code: 200, rawBody: null, headers: {} };
        await suRoutes.get.get('/img-proxy')(
            { method: 'GET', query: { src: '/backgrounds/fallback.png', w: '960' }, headers: {}, user: undefined },
            {
                setHeader(k, v) { suOut.headers[String(k).toLowerCase()] = String(v); },
                status(c) { suOut.code = c; return this; },
                sendStatus(c) { suOut.code = c; return this; },
                json() { return this; },
                end(b) { suOut.rawBody = b ?? null; return this; },
            },
        );
        assert.equal(suOut.code, 200);
        assert.equal(suOut.headers['content-type'], 'image/webp');
        assert.equal(suOut.headers['x-content-type-options'], 'nosniff');
    } finally {
        fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
});

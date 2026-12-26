/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
// @ts-check
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { withMockStSandbox } from './helpers/mock-st-sandbox.mjs';
import { listBackups } from '../modules/patch-primitives.mjs';
import { inspectLanSetup, applyLanSetup, MANAGED_FW_RULE_NAME } from '../modules/lan-helper.mjs';
import { createOptimizerServer, createNoopLogger } from '../modules/optimizer-controller.mjs';
import { encodeQrMatrix, renderQrSvg } from '../public/js/qr-svg.mjs';

// ---------------------------------------------------------------------------
// Independent ISO/IEC 18004 QR Decoder & GF(256) RS Syndrome Verifier
// ---------------------------------------------------------------------------
const VERSION_SPECS = {
    1: { size: 21, totalCodewords: 26, dataCodewords: 16, ecPerBlock: 10, blocks: 1, alignCenter: null, remainderBits: 0 },
    2: { size: 25, totalCodewords: 44, dataCodewords: 28, ecPerBlock: 16, blocks: 1, alignCenter: 18, remainderBits: 7 },
    3: { size: 29, totalCodewords: 70, dataCodewords: 44, ecPerBlock: 26, blocks: 1, alignCenter: 22, remainderBits: 7 },
    4: { size: 33, totalCodewords: 100, dataCodewords: 64, ecPerBlock: 18, blocks: 2, alignCenter: 26, remainderBits: 7 },
};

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

function gfMul(a, b) {
    if (a === 0 || b === 0) return 0;
    return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function evalPolyAt(coeffs, x) {
    let acc = 0;
    for (let i = 0; i < coeffs.length; i++) {
        acc = gfMul(acc, x) ^ coeffs[i];
    }
    return acc;
}

function computeRsSyndromes(blockCodewords, ecCount) {
    const syndromes = [];
    for (let i = 0; i < ecCount; i++) {
        syndromes.push(evalPolyAt(blockCodewords, GF_EXP[i]));
    }
    return syndromes;
}

function expectedFormatBitsM(mask) {
    // EC level M = 0b00; 5-bit payload = (0b00 << 3) | mask
    const data = mask & 7;
    let rem = data << 10;
    for (let bit = 14; bit >= 10; bit--) {
        if ((rem >>> bit) & 1) {
            rem ^= 0x537 << (bit - 10);
        }
    }
    return ((data << 10) | rem) ^ 0x5412;
}

function maskCondition(mask, r, c) {
    switch (mask) {
        case 0: return (r + c) % 2 === 0;
        case 1: return r % 2 === 0;
        case 2: return c % 3 === 0;
        case 3: return (r + c) % 3 === 0;
        case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
        case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
        case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
        case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
        default: throw new Error(`Invalid mask ${mask}`);
    }
}

function verifyAndDecodeQr(inputText, expectedVersion) {
    const qr = encodeQrMatrix(inputText);
    const spec = VERSION_SPECS[expectedVersion];
    assert.ok(spec, `Unsupported expectedVersion ${expectedVersion}`);
    assert.equal(qr.version, expectedVersion, `Expected version ${expectedVersion} for "${inputText}"`);
    assert.equal(qr.size, spec.size);
    assert.ok(qr.mask >= 0 && qr.mask <= 7, `Mask out of range: ${qr.mask}`);
    assert.ok(qr.modules instanceof Uint8Array);
    assert.equal(qr.modules.length, spec.size * spec.size);

    const { size, modules } = qr;
    const at = (r, c) => modules[r * size + c];

    for (let i = 0; i < modules.length; i++) {
        assert.ok(modules[i] === 0 || modules[i] === 1, `Module at ${i} must be 0 or 1`);
    }

    const fnMask = new Uint8Array(size * size);
    const markFn = (r, c) => { fnMask[r * size + c] = 1; };

    // 1. Verify all three 7x7 finder patterns + 1-module white separators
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
                markFn(r, c);
                let expected = 0;
                if (dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6) {
                    const border = dr === 0 || dr === 6 || dc === 0 || dc === 6;
                    const center = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
                    expected = (border || center) ? 1 : 0;
                }
                assert.equal(at(r, c), expected, `Finder/separator mismatch at (${r},${c}) for v${expectedVersion}`);
            }
        }
    }

    // 2. Verify alternating timing patterns on row 6 and col 6
    for (let i = 8; i <= size - 9; i++) {
        markFn(6, i);
        markFn(i, 6);
        const expected = i % 2 === 0 ? 1 : 0;
        assert.equal(at(6, i), expected, `Horizontal timing mismatch at (6,${i})`);
        assert.equal(at(i, 6), expected, `Vertical timing mismatch at (${i},6)`);
    }

    // 3. Verify 5x5 alignment pattern for v2-v4
    if (spec.alignCenter !== null) {
        const ac = spec.alignCenter;
        for (let dr = -2; dr <= 2; dr++) {
            for (let dc = -2; dc <= 2; dc++) {
                const r = ac + dr;
                const c = ac + dc;
                markFn(r, c);
                const dist = Math.max(Math.abs(dr), Math.abs(dc));
                const expected = (dist === 2 || dist === 0) ? 1 : 0;
                assert.equal(at(r, c), expected, `Alignment mismatch at (${r},${c}) for v${expectedVersion}`);
            }
        }
    }

    // 4. Verify fixed dark module at (4*version + 9, 8)
    const darkRow = 4 * expectedVersion + 9;
    markFn(darkRow, 8);
    assert.equal(at(darkRow, 8), 1, `Fixed dark module must be 1 at (${darkRow},8)`);

    // 5. Verify BOTH 15-bit format strips match BCH(15,5) XOR 0x5412
    const strip1Coords = [
        [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
        [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8],
    ];
    const strip2Coords = [
        [size - 1, 8], [size - 2, 8], [size - 3, 8], [size - 4, 8], [size - 5, 8], [size - 6, 8], [size - 7, 8],
        [8, size - 8], [8, size - 7], [8, size - 6], [8, size - 5], [8, size - 4], [8, size - 3], [8, size - 2], [8, size - 1],
    ];
    let strip1Bits = 0;
    let strip2Bits = 0;
    for (let i = 0; i < 15; i++) {
        const [r1, c1] = strip1Coords[i];
        const [r2, c2] = strip2Coords[i];
        markFn(r1, c1);
        markFn(r2, c2);
        strip1Bits = (strip1Bits << 1) | at(r1, c1);
        strip2Bits = (strip2Bits << 1) | at(r2, c2);
    }
    const wantFmt = expectedFormatBitsM(qr.mask);
    assert.equal(strip1Bits, wantFmt, `Format strip 1 mismatch for v${expectedVersion} mask ${qr.mask}`);
    assert.equal(strip2Bits, wantFmt, `Format strip 2 mismatch for v${expectedVersion} mask ${qr.mask}`);

    // 6. Unmask and extract codewords along standard zigzag path
    const extractedBits = [];
    let upward = true;
    for (let rightCol = size - 1; rightCol >= 1; rightCol -= 2) {
        if (rightCol === 6) rightCol = 5;
        for (let step = 0; step < size; step++) {
            const r = upward ? (size - 1 - step) : step;
            for (const c of [rightCol, rightCol - 1]) {
                if (fnMask[r * size + c]) continue;
                const bit = at(r, c) ^ (maskCondition(qr.mask, r, c) ? 1 : 0);
                extractedBits.push(bit);
            }
        }
        upward = !upward;
    }

    assert.equal(
        extractedBits.length,
        spec.totalCodewords * 8 + spec.remainderBits,
        `Extracted module bit count mismatch for v${expectedVersion}`,
    );
    for (let rBit = spec.totalCodewords * 8; rBit < extractedBits.length; rBit++) {
        assert.equal(extractedBits[rBit], 0, `Remainder bit ${rBit} must unmask to 0 in v${expectedVersion}`);
    }
    const codewords = new Uint8Array(spec.totalCodewords);
    for (let i = 0; i < spec.totalCodewords; i++) {
        let byte = 0;
        for (let b = 0; b < 8; b++) {
            byte = (byte << 1) | extractedBits[i * 8 + b];
        }
        codewords[i] = byte;
    }

    // 7. De-interleave blocks & verify GF(256) RS syndrome === 0 for EVERY block
    const dataPerBlock = spec.dataCodewords / spec.blocks;
    const dataStream = [];
    for (let b = 0; b < spec.blocks; b++) {
        const block = new Uint8Array(dataPerBlock + spec.ecPerBlock);
        for (let i = 0; i < dataPerBlock; i++) {
            const cw = codewords[i * spec.blocks + b];
            block[i] = cw;
            dataStream.push(cw);
        }
        for (let i = 0; i < spec.ecPerBlock; i++) {
            block[dataPerBlock + i] = codewords[spec.dataCodewords + i * spec.blocks + b];
        }
        const syndromes = computeRsSyndromes(block, spec.ecPerBlock);
        assert.ok(
            syndromes.every((s) => s === 0),
            `Non-zero RS syndrome in v${expectedVersion} block ${b}: ${syndromes.join(',')}`,
        );
    }

    // 8. Decode Byte-mode bitstream and verify byte-exact UTF-8 payload
    const dataBits = [];
    for (const cw of dataStream) {
        for (let b = 7; b >= 0; b--) {
            dataBits.push((cw >>> b) & 1);
        }
    }
    let cursor = 0;
    const readBits = (n) => {
        let v = 0;
        for (let i = 0; i < n; i++) v = (v << 1) | dataBits[cursor++];
        return v;
    };

    const mode = readBits(4);
    assert.equal(mode, 0b0100, 'Mode indicator must be Byte mode (0100)');
    const byteLen = readBits(8);
    const expectedBytes = new TextEncoder().encode(inputText);
    assert.equal(byteLen, expectedBytes.length, 'Decoded byte count mismatch');

    const decodedBytes = new Uint8Array(byteLen);
    for (let i = 0; i < byteLen; i++) {
        decodedBytes[i] = readBits(8);
    }
    assert.deepEqual(decodedBytes, expectedBytes, `Decoded payload mismatch for "${inputText}"`);
    assert.equal(new TextDecoder().decode(decodedBytes), inputText);

    // Verify terminator zeros + alternating 0xEC / 0x11 pad codewords
    const remainingBits = dataBits.length - cursor;
    const termBits = Math.min(4, remainingBits);
    for (let i = 0; i < termBits; i++) {
        assert.equal(readBits(1), 0, 'Terminator bit must be 0');
    }
    const alignBits = (8 - (cursor % 8)) % 8;
    for (let i = 0; i < alignBits; i++) {
        assert.equal(readBits(1), 0, 'Byte-alignment pad bit must be 0');
    }
    const padCount = (dataBits.length - cursor) / 8;
    for (let padIdx = 0; padIdx < padCount; padIdx++) {
        const padByte = readBits(8);
        assert.equal(padByte, padIdx % 2 === 0 ? 0xec : 0x11, `Pad codeword ${padIdx} mismatch`);
    }

    return { qr, codewords };
}

function rawHttpRequest({ port, httpMethod = 'POST', urlPath, headers = {}, body = '' }) {
    return new Promise((resolve, reject) => {
        const payload = Buffer.from(body, 'utf8');
        const req = http.request(
            {
                host: '127.0.0.1',
                port,
                method: httpMethod,
                path: urlPath,
                headers: {
                    'Content-Length': payload.length,
                    ...headers,
                },
            },
            (res) => {
                const chunks = [];
                res.on('data', (chunk) => chunks.push(chunk));
                res.on('end', () => {
                    const text = Buffer.concat(chunks).toString('utf8');
                    let json = null;
                    try { json = JSON.parse(text); } catch {}
                    resolve({ status: res.statusCode, headers: res.headers, text, json });
                });
            },
        );
        req.on('error', reject);
        req.end(payload);
    });
}

// ---------------------------------------------------------------------------
// QR Matrix & SVG Tests
// ---------------------------------------------------------------------------
test('encodeQrMatrix passes full ISO/IEC 18004 verification (finders, timing, align, BCH format, RS syndrome === 0, byte-exact decode) for Versions 1-4', () => {
    const cases = [
        { text: 'a', version: 1 },
        { text: 'http://a.b:80', version: 1 },
        { text: 'http://10.0:80', version: 1 },
        { text: 'http://10.0:80/', version: 2 },
        { text: 'http://192.168.1.42:8000', version: 2 },
        { text: 'http://192.168.1.42:8000/a', version: 2 },
        { text: 'http://192.168.100.200:8000', version: 3 },
        { text: 'http://192.168.1.2:8000/?t=Việt', version: 3 },
        { text: 'https://192.168.100.200:18000/?lan=1&v=141', version: 3 },
        { text: 'https://192.168.100.200:18000/?lan=1&v=14.1', version: 4 },
        { text: 'https://192.168.100.200:18000/?lan=1&v=14.10', version: 4 },
        { text: 'https://192.168.100.200:18000/?lan=1&v=14.10&mode=thin-client1', version: 4 },
    ];

    for (const tc of cases) {
        const { codewords } = verifyAndDecodeQr(tc.text, tc.version);

        // Sanity-check that our independent RS syndrome detector catches a 1-bit error
        if (tc.version === 1) {
            const corrupted = codewords.slice();
            corrupted[0] ^= 0x01;
            const badSyndromes = computeRsSyndromes(corrupted, VERSION_SPECS[1].ecPerBlock);
            assert.equal(badSyndromes.every((s) => s === 0), false);
        }
    }
});

test('renderQrSvg outputs crisp SVG with quiet zone, escapes XSS in ariaLabel/colors, and rejects empty or > 62 byte input', () => {
    const svg = renderQrSvg('http://192.168.1.42:8000');
    assert.ok(svg.startsWith('<svg '));
    assert.ok(svg.includes('xmlns="http://www.w3.org/2000/svg"'));
    assert.ok(svg.includes('viewBox="0 0 33 33"'), 'v2 (25) + 2*4 quietZone must yield 33x33 viewBox');
    assert.ok(svg.includes('role="img"'));
    assert.ok(svg.includes('aria-label="QR code"'));
    assert.ok(svg.includes('shape-rendering="crispEdges"'));
    assert.ok(svg.includes('<rect width="33" height="33" fill="#ffffff"/>'));
    assert.ok(svg.includes('<path fill="#0b1020" d="'));

    // Rasterize SVG <path d="..."> back into matrix and assert 100% pixel parity with encodeQrMatrix
    const qr = encodeQrMatrix('http://192.168.1.42:8000');
    const pathMatch = svg.match(/<path fill="#0b1020" d="([^"]+)"\/>/);
    assert.ok(pathMatch, 'Expected merged SVG path');
    const raster = new Uint8Array(qr.size * qr.size);
    const cmdRe = /M(\d+) (\d+)h(\d+)v1h-(\d+)z/g;
    let m;
    while ((m = cmdRe.exec(pathMatch[1])) !== null) {
        const x = Number(m[1]) - 4;
        const y = Number(m[2]) - 4;
        const w = Number(m[3]);
        assert.equal(w, Number(m[4]));
        assert.ok(x >= 0 && y >= 0 && x + w <= qr.size && y < qr.size);
        for (let dx = 0; dx < w; dx++) {
            raster[y * qr.size + (x + dx)] = 1;
        }
    }
    assert.deepEqual(raster, qr.modules, 'Rasterized SVG path must match QR matrix bit-for-bit');

    const escaped = renderQrSvg('http://192.168.1.42:8000', {
        quietZone: 2,
        darkColor: '#000" onload="alert(1)',
        lightColor: '#fff" onclick="evil()',
        ariaLabel: 'LAN "QR" <script>alert(1)</script> & test',
    });
    assert.ok(escaped.includes('viewBox="0 0 29 29"'));
    assert.equal(escaped.includes('<script>'), false);
    assert.equal(escaped.includes(' onload="'), false);
    assert.equal(escaped.includes(' onclick="'), false);
    assert.ok(escaped.includes('aria-label="LAN &quot;QR&quot; &lt;script&gt;alert(1)&lt;/script&gt; &amp; test"'));

    assert.throws(() => encodeQrMatrix(''), RangeError);
    assert.throws(() => renderQrSvg(''), RangeError);
    assert.throws(() => encodeQrMatrix('x'.repeat(63)), RangeError);
    assert.throws(() => renderQrSvg('ệ'.repeat(21)), RangeError);
});

// ---------------------------------------------------------------------------
// Local-Only HTTP /api/lan/* Security & Contract Tests
// ---------------------------------------------------------------------------
test('/api/lan/* enforces loopback Host, Sec-Fetch-Site, Origin, and X-ST-Optimizer-Request guards', async () => {
    const server = createOptimizerServer({
        logger: createNoopLogger(),
        inspectLanSetup: async () => ({ ok: true, urls: [], interfaces: [], firewall: {}, config: {} }),
        applyLanSetup: async () => ({ ok: true, changed: false, backupId: null, needsStRestart: false }),
        applyWindowsFirewallRule: async () => ({ ok: true, action: 'add', ruleName: MANAGED_FW_RULE_NAME, manualCommand: '' }),
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = /** @type {import('node:net').AddressInfo} */ (server.address());

    try {
        // Non-loopback Host header -> 403
        const badHost = await rawHttpRequest({
            port,
            urlPath: '/api/lan/status',
            headers: {
                Host: `192.168.1.42:${port}`,
                'Content-Type': 'application/json',
                'X-ST-Optimizer-Request': '1',
            },
            body: JSON.stringify({ stPath: '/mock/st' }),
        });
        assert.equal(badHost.status, 403);

        // Cross-site Sec-Fetch-Site -> 403
        const crossSite = await rawHttpRequest({
            port,
            urlPath: '/api/lan/apply',
            headers: {
                Host: `127.0.0.1:${port}`,
                'Sec-Fetch-Site': 'cross-site',
                'X-ST-Optimizer-Request': '1',
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({ stPath: '/mock/st', listen: true }),
        });
        assert.equal(crossSite.status, 403);

        // Missing X-ST-Optimizer-Request when Origin is present -> 403
        const missingHdr = await rawHttpRequest({
            port,
            urlPath: '/api/lan/firewall',
            headers: {
                Host: `127.0.0.1:${port}`,
                Origin: `http://127.0.0.1:${port}`,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({ port: 8000, action: 'add' }),
        });
        assert.equal(missingHdr.status, 403);

        // Cross-origin Origin even with X-ST-Optimizer-Request -> 403
        const badOrigin = await rawHttpRequest({
            port,
            urlPath: '/api/lan/status',
            headers: {
                Host: `127.0.0.1:${port}`,
                Origin: 'http://evil.local',
                'X-ST-Optimizer-Request': '1',
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({ stPath: '/mock/st' }),
        });
        assert.equal(badOrigin.status, 403);
        // Valid loopback static serving of /js/qr-svg.mjs
        const qrAsset = await rawHttpRequest({
            port,
            httpMethod: 'GET',
            urlPath: '/js/qr-svg.mjs',
            headers: { Host: `127.0.0.1:${port}` },
        });
        assert.equal(qrAsset.status, 200);
        assert.ok(String(qrAsset.headers['content-type'] || '').includes('application/javascript'));
        assert.ok(qrAsset.text.includes('export function renderQrSvg'));
    } finally {
        await new Promise((resolve) => server.close(resolve));
    }
});

async function mockPrivateFirewallExec() {
    return {
        stdout: JSON.stringify({
            networkCategory: 1,
            networkName: 'HomeWiFi',
            hasManagedRule: false,
            hasPortRule: false,
        }),
        stderr: '',
    };
}

test('POST /api/lan/status and /api/lan/apply integrate cleanly with config.yaml backup, reject 0.0.0.0/0, and never log plaintext password', async () => {
    const fakeIfaces = {
        'Wi-Fi': [
            { address: '192.168.1.42', netmask: '255.255.255.0', family: 'IPv4', internal: false, cidr: '192.168.1.42/24' },
        ],
    };

    const logLines = [];
    const capturingLogger = {
        ...createNoopLogger(),
        info(tag, msg) { logLines.push(`${tag}: ${msg}`); },
        error(tag, msg) { logLines.push(`ERR:${tag}: ${msg}`); },
    };

    const server = createOptimizerServer({
        logger: capturingLogger,
        inspectLanSetup: (stPath) => inspectLanSetup(stPath, {
            rawIfaces: fakeIfaces,
            isPortBusy: async () => false,
            platform: 'win32',
            execFileFn: mockPrivateFirewallExec,
        }),
        applyLanSetup: (stPath, userHandle, opts) => applyLanSetup(stPath, userHandle, {
            ...opts,
            rawIfaces: fakeIfaces,
            isPortBusy: async () => false,
            platform: 'win32',
            execFileFn: mockPrivateFirewallExec,
        }),
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = /** @type {import('node:net').AddressInfo} */ (server.address());

    const postLocal = (urlPath, payload) => rawHttpRequest({
        port,
        urlPath,
        headers: {
            Host: `127.0.0.1:${port}`,
            Origin: `http://127.0.0.1:${port}`,
            'Sec-Fetch-Site': 'same-origin',
            'X-ST-Optimizer-Request': '1',
            'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
    });

    try {
        await withMockStSandbox({ prefix: 'st-v141-routes-' }, async (sb) => {
            sb.write('config.yaml', [
                'port: 8000',
                'listen: false',
                'whitelistMode: true',
                'whitelist:',
                '  - ::1',
                '  - 127.0.0.1',
                'basicAuthMode: false',
                'basicAuthUser:',
                '  username: user',
                '  password: password',
                '',
            ].join('\n'));

            // Missing stPath -> 400
            const rMissing = await postLocal('/api/lan/status', {});
            assert.equal(rMissing.status, 400);
            assert.equal(rMissing.json.ok, false);

            // Invalid stPath -> 400
            const rInvalid = await postLocal('/api/lan/status', { stPath: path.join(sb.root, 'no-such-dir') });
            assert.equal(rInvalid.status, 400);
            assert.equal(rInvalid.json.ok, false);

            // Valid status -> 200 with urls, interfaces, firewall, config
            const rStatus = await postLocal('/api/lan/status', { stPath: sb.root });
            assert.equal(rStatus.status, 200);
            assert.equal(rStatus.json.ok, true);
            assert.equal(rStatus.json.primaryUrl, 'http://192.168.1.42:8000');
            assert.ok(Array.isArray(rStatus.json.urls) && rStatus.json.urls.length === 1);
            assert.ok(Array.isArray(rStatus.json.interfaces) && rStatus.json.interfaces.length === 1);
            assert.equal(rStatus.json.firewall.supported, true);
            assert.equal(rStatus.json.firewall.networkCategory, 'private');
            assert.equal(rStatus.json.config.port, 8000);

            // Reject 0.0.0.0/0 wildcard CIDR -> 400
            const rBadCidr = await postLocal('/api/lan/apply', {
                stPath: sb.root,
                listen: true,
                addWhitelistEntries: ['0.0.0.0/0'],
            });
            assert.equal(rBadCidr.status, 400);
            assert.equal(rBadCidr.json.ok, false);
            assert.equal(listBackups(sb.root).length, 0);

            // Valid apply with BackupSession + strong Basic Auth password (must never appear in logs or response!)
            const secretPassword = 'UltraSecretLanPassword!2026';
            const rApply = await postLocal('/api/lan/apply', {
                stPath: sb.root,
                listen: true,
                whitelistMode: true,
                addWhitelistEntries: ['192.168.1.0/24'],
                basicAuthMode: true,
                basicAuthUsername: 'lanadmin',
                basicAuthPassword: secretPassword,
            });
            assert.equal(rApply.status, 200);
            assert.equal(rApply.json.ok, true);
            assert.equal(rApply.json.changed, true);
            assert.equal(rApply.json.needsStRestart, true);
            assert.ok(typeof rApply.json.backupId === 'string' && rApply.json.backupId.length > 0);
            assert.equal(listBackups(sb.root).length, 1);

            const updatedYaml = fs.readFileSync(path.join(sb.root, 'config.yaml'), 'utf8');
            assert.ok(updatedYaml.includes('listen: true'));
            assert.ok(updatedYaml.includes('192.168.1.0/24'));
            assert.ok(updatedYaml.includes('basicAuthMode: true'));

            assert.equal(rApply.text.includes(secretPassword), false, 'Response must never leak plaintext password');
            assert.equal(logLines.join('\n').includes(secretPassword), false, 'Logger must never record plaintext password');
        });
    } finally {
        await new Promise((resolve) => server.close(resolve));
    }
});

test('POST /api/lan/firewall validates port/action strictly, delegates cleanly, and respects mutation lock', async () => {
    const fwCalls = [];
    let releaseApply;
    const applyGate = new Promise((resolve) => { releaseApply = resolve; });

    const server = createOptimizerServer({
        logger: createNoopLogger(),
        applyLanSetup: async () => {
            await applyGate;
            return { ok: true, changed: false, backupId: null, needsStRestart: false };
        },
        applyWindowsFirewallRule: async (portArg, actionArg) => {
            fwCalls.push({ port: portArg, action: actionArg });
            if (portArg === 9999) {
                return {
                    ok: false,
                    action: actionArg,
                    ruleName: MANAGED_FW_RULE_NAME,
                    cancelled: true,
                    error: 'User cancelled UAC',
                    manualCommand: 'New-NetFirewallRule ...',
                };
            }
            return {
                ok: true,
                action: actionArg,
                ruleName: MANAGED_FW_RULE_NAME,
                manualCommand: `New-NetFirewallRule -LocalPort ${portArg}`,
            };
        },
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = /** @type {import('node:net').AddressInfo} */ (server.address());

    const postLocal = (urlPath, payload) => rawHttpRequest({
        port,
        urlPath,
        headers: {
            Host: `127.0.0.1:${port}`,
            Origin: `http://127.0.0.1:${port}`,
            'X-ST-Optimizer-Request': '1',
            'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
    });

    try {
        // Invalid ports & actions -> 400 and delegate never invoked
        for (const badBody of [
            {},
            { port: 8000 },
            { action: 'add' },
            { port: 80, action: 'add' },
            { port: 65536, action: 'add' },
            { port: 8000.5, action: 'add' },
            { port: '8000;calc', action: 'add' },
            { port: 8000, action: 'allow' },
            { port: 8000, action: 'add;calc' },
        ]) {
            const res = await postLocal('/api/lan/firewall', badBody);
            assert.equal(res.status, 400, `Expected 400 for ${JSON.stringify(badBody)}`);
            assert.equal(res.json.ok, false);
        }
        assert.equal(fwCalls.length, 0);

        // Valid add & remove
        const rAdd = await postLocal('/api/lan/firewall', { port: 8000, action: 'add' });
        assert.equal(rAdd.status, 200);
        assert.equal(rAdd.json.ok, true);
        assert.equal(rAdd.json.action, 'add');

        const rRem = await postLocal('/api/lan/firewall', { port: 8000, action: 'remove' });
        assert.equal(rRem.status, 200);
        assert.equal(rRem.json.ok, true);
        assert.equal(rRem.json.action, 'remove');

        // Cancelled UAC returns 400 with cancelled flag & manualCommand
        const rCancel = await postLocal('/api/lan/firewall', { port: 9999, action: 'add' });
        assert.equal(rCancel.status, 400);
        assert.equal(rCancel.json.ok, false);
        assert.equal(rCancel.json.cancelled, true);
        assert.ok(rCancel.json.manualCommand);

        assert.deepEqual(fwCalls, [
            { port: 8000, action: 'add' },
            { port: 8000, action: 'remove' },
            { port: 9999, action: 'add' },
        ]);

        // Mutation lock returns 409 OP_IN_PROGRESS when another LAN mutation is active
        const pBusy = postLocal('/api/lan/apply', { stPath: '/mock/st', listen: true });
        await new Promise((r) => setTimeout(r, 25));
        const rLocked = await postLocal('/api/lan/firewall', { port: 8000, action: 'add' });
        assert.equal(rLocked.status, 409);
        assert.equal(rLocked.json.code, 'OP_IN_PROGRESS');
        releaseApply();
        const rDone = await pBusy;
        assert.equal(rDone.status, 200);
    } finally {
        await new Promise((resolve) => server.close(resolve));
    }
});

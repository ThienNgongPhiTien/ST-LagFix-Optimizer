#!/usr/bin/env node
// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
/*
 * Automated CDP Mobile @3x A/B Benchmark Harness for ST-LagFix Optimizer v14.1.0.
 *
 * Compares 5 alternating trials of A (v14.0.6 baseline behavior, iosThinClient='off')
 * vs B (v14.1.0 Thin Client ON, iosThinClient='on') in real headless Chromium via CDP
 * at 428x926 @3x (mobile: true) with performance.memory hidden (iOS WebKit simulation).
 *
 * Self-contained with zero external dependencies (0 npm install) and zero writes to
 * any user data directory or port 8000.
 *
 * Usage:
 *   node scripts/bench-v14.1-lan-ios.mjs
 *   node scripts/bench-v14.1-lan-ios.mjs --trials=5 --json=bench-v14.1.json
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import zlib from 'node:zlib';

import { BackupSession } from '../modules/patch-primitives.mjs';
import { patchChatsBufferClient } from '../modules/patches/chats-buffer-client-patch.mjs';
import { patchChatsBufferServer } from '../modules/patches/chats-buffer-server-patch.mjs';
import { applyPngAndCharsPatches } from '../modules/patches/png-and-chars.mjs';
import { runSaveSafetyAudit } from '../modules/save-safety-auditor.mjs';
import { createLazyJimpLoader, init as initServerPlugin } from '../templates/st-v10-server-plugin.mjs';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Dynamically imports launchHeadlessBrowser from bug-hunter/cdp-driver.mjs
 * without pulling excluded bug-hunter files into jsconfig typecheck scope.
 * @returns {Promise<(opts?: Record<string, any>) => Promise<any>>}
 */
async function loadCdpLauncher() {
    const cdpDriverUrl = pathToFileURL(path.join(ROOT_DIR, 'bug-hunter', 'cdp-driver.mjs')).href;
    const mod = await import(cdpDriverUrl);
    if (typeof mod?.launchHeadlessBrowser !== 'function') {
        throw new Error('bug-hunter/cdp-driver.mjs does not export launchHeadlessBrowser');
    }
    return mod.launchHeadlessBrowser;
}

const VIEWPORT_MOBILE_3X = Object.freeze({
    width: 428,
    height: 926,
    deviceScaleFactor: 3,
    mobile: true,
});

const CARD_COUNT = 120;
const CHAT_TURN_COUNT = 50;
const CHAT_IMAGE_TURNS = Object.freeze([5, 15, 25, 35, 45, 48]);
const BASE64_IMAGE_TURNS = Object.freeze([2, 12, 22, 47]);
const IFRAME_WIDGET_TURNS = Object.freeze([4, 10, 16, 22, 28, 34, 44, 46, 48, 49]);
const OUTSIDE_TH_IFRAME_IDS = Object.freeze(['TH-script--mvu-runtime', 'TH-script--helper-core']);

const GATES = Object.freeze({
    minTransferReductionPct: 40,
    minDecodedImgReductionPct: 60,
    maxActiveInChatIframes: 2,
    maxDomNodes: 6000,
    expectedSaveSafetyPassed: 8,
    expectedSaveSafetyTotal: 8,
});

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/**
 * @param {string[]} argv
 * @returns {{ trials: number, json: string, stDir: string }}
 */
function parseArgs(argv) {
    let trials = 5;
    let json = '';
    let stDir = String(process.env.ST_DIR || '').trim();
    for (const arg of argv.slice(2)) {
        if (arg.startsWith('--trials=')) {
            const parsed = Number.parseInt(arg.slice('--trials='.length), 10);
            if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 15) trials = parsed;
        } else if (arg.startsWith('--json=')) {
            json = path.resolve(arg.slice('--json='.length));
        } else if (arg.startsWith('--st-dir=')) {
            stDir = path.resolve(arg.slice('--st-dir='.length));
        }
    }
    return { trials, json, stDir };
}

/**
 * @param {Buffer | string} data
 * @returns {string}
 */
function sha256Hex(data) {
    return crypto.createHash('sha256').update(data).digest('hex');
}

/**
 * @param {number[]} values
 * @returns {number}
 */
function computeMedian(values) {
    if (!values.length) return 0;
    const sorted = values.toSorted((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    if (sorted.length % 2 === 1) return sorted[mid];
    return (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * @param {number[]} values
 * @returns {number}
 */
function computeP95(values) {
    if (!values.length) return 0;
    const sorted = values.toSorted((a, b) => a - b);
    const idx = Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1);
    return sorted[Math.max(0, idx)];
}

/**
 * @param {number} n
 * @param {number} [digits]
 * @returns {number}
 */
function round(n, digits = 2) {
    const f = 10 ** digits;
    return Math.round(n * f) / f;
}

/**
 * @param {string} type
 * @param {Buffer} payload
 * @returns {Buffer}
 */
function makePngChunk(type, payload) {
    const typeBuf = Buffer.from(type, 'ascii');
    const lenBuf = Buffer.alloc(4);
    lenBuf.writeUInt32BE(payload.length, 0);
    const crcInput = Buffer.concat([typeBuf, payload]);
    const crcVal = zlib.crc32(crcInput) >>> 0;
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crcVal, 0);
    return Buffer.concat([lenBuf, typeBuf, payload, crcBuf]);
}

/**
 * Generates a valid 8-bit indexed PNG with deterministic texture rows so file size
 * realistically exceeds IMG_PROXY_MIN_BYTES (100 KB) while decoding cleanly in Chromium and Jimp.
 * @param {number} width
 * @param {number} height
 * @param {number} seed
 * @param {number} noisyRows
 * @returns {Buffer}
 */
function encodeIndexedPng(width, height, seed, noisyRows) {
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(width, 0);
    ihdr.writeUInt32BE(height, 4);
    ihdr[8] = 8; // bit depth
    ihdr[9] = 3; // indexed color
    ihdr[10] = 0;
    ihdr[11] = 0;
    ihdr[12] = 0;

    const plte = Buffer.alloc(256 * 3);
    for (let i = 0; i < 256; i++) {
        plte[i * 3] = (i * 7 + seed * 19) & 0xff;
        plte[i * 3 + 1] = (i * 13 + seed * 37) & 0xff;
        plte[i * 3 + 2] = (i * 23 + seed * 53) & 0xff;
    }

    const rowStride = width + 1;
    const raw = Buffer.alloc(rowStride * height);
    let state = ((seed * 2654435761) ^ 0x9e3779b9) >>> 0;
    const cappedNoisy = Math.min(height, Math.max(1, noisyRows));
    for (let y = 0; y < cappedNoisy; y++) {
        const base = y * rowStride;
        raw[base] = 0;
        for (let x = 0; x < width; x++) {
            state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
            raw[base + 1 + x] = (state >>> 24) & 0xff;
        }
    }
    const smoothRow = Buffer.alloc(rowStride);
    smoothRow[0] = 0;
    for (let x = 0; x < width; x++) {
        smoothRow[1 + x] = (x + seed * 17) & 0xff;
    }
    for (let y = cappedNoisy; y < height; y++) {
        smoothRow.copy(raw, y * rowStride);
    }

    const idatData = zlib.deflateSync(raw, { level: 1 });
    return Buffer.concat([
        PNG_SIG,
        makePngChunk('IHDR', ihdr),
        makePngChunk('PLTE', plte),
        makePngChunk('IDAT', idatData),
        makePngChunk('IEND', Buffer.alloc(0)),
    ]);
}

/**
 * Generates an RFC-9649 compliant lossless VP8L WebP buffer of exact dimensions width x height
 * using a 2-symbol Green prefix code (1 bit/pixel) and 1-symbol R/B/A/Distance codes.
 * @param {number} width
 * @param {number} height
 * @param {number} [seed]
 * @returns {Buffer}
 */
function encodeVp8lWebp(width, height, seed = 1) {
    const w = Math.max(1, Math.min(16384, Math.round(width)));
    const h = Math.max(1, Math.min(16384, Math.round(height)));
    const pixelCount = w * h;
    const out = Buffer.alloc(32 + Math.ceil(pixelCount / 8));
    out[0] = 0x2f;

    let bitPos = 8;
    const writeBits = (/** @type {number} */ value, /** @type {number} */ count) => {
        let v = value >>> 0;
        for (let i = 0; i < count; i++) {
            if ((v & 1) !== 0) {
                out[bitPos >>> 3] |= 1 << (bitPos & 7);
            }
            v >>>= 1;
            bitPos++;
        }
    };

    writeBits(w - 1, 14);
    writeBits(h - 1, 14);
    writeBits(0, 1); // alpha_is_used = 0
    writeBits(0, 3); // version = 0
    writeBits(0, 1); // no transforms
    writeBits(0, 1); // no color cache
    writeBits(0, 1); // single Huffman group (use_meta_huffman = 0)

    // 1. Green prefix code: simple 2-symbol (1 bit/pixel)
    const g0 = (0x34 + seed * 11) & 0xff;
    const g1 = (0x8c + seed * 17) & 0xff;
    writeBits(1, 1); // simple code
    writeBits(1, 1); // num_symbols - 1 = 1 -> 2 symbols
    writeBits(1, 1); // is_first_8bits = 1
    writeBits(g0, 8);
    writeBits(g1, 8);

    // 2-4. Red, Blue, Alpha prefix codes: simple 1-symbol (0 bits/pixel)
    const rSym = (0x2a + seed * 23) & 0xff;
    const bSym = (0x5e + seed * 29) & 0xff;
    for (const sym of [rSym, bSym, 0xff]) {
        writeBits(1, 1);
        writeBits(0, 1);
        writeBits(1, 1);
        writeBits(sym, 8);
    }

    // 5. Distance prefix code: simple 1-symbol = 0 (0 bits/pixel)
    writeBits(1, 1);
    writeBits(0, 1);
    writeBits(0, 1);
    writeBits(0, 1);

    // Pixel data: 1 bit per pixel for Green channel
    for (let i = 0; i < pixelCount; i++) {
        const bit = ((i + (i >>> 6) + seed) & 1) === 1 ? 1 : 0;
        if (bit) out[bitPos >>> 3] |= 1 << (bitPos & 7);
        bitPos++;
    }

    const payloadLen = Math.ceil(bitPos / 8);
    const vp8lPayload = out.subarray(0, payloadLen);
    const padLen = payloadLen & 1;
    const riffSize = 4 + 8 + payloadLen + padLen;
    const header = Buffer.alloc(20);
    header.write('RIFF', 0, 'ascii');
    header.writeUInt32LE(riffSize, 4);
    header.write('WEBP', 8, 'ascii');
    header.write('VP8L', 12, 'ascii');
    header.writeUInt32LE(payloadLen, 16);
    return padLen ? Buffer.concat([header, vp8lPayload, Buffer.from([0])]) : Buffer.concat([header, vp8lPayload]);
}

/**
 * Pure-Node Jimp-compatible fallback encoder for CI / zero-npm-install runs.
 * Reads real PNG IHDR dimensions and encodes a proportional RFC-9649 VP8L WebP image.
 */
function createPureNodeJimpAdapter() {
    return {
        /**
         * @param {Buffer} buf
         */
        async read(buf) {
            if (!Buffer.isBuffer(buf) || buf.length < 24 || buf.subarray(0, 8).compare(PNG_SIG) !== 0) {
                throw new Error('Pure-Node adapter expects a valid PNG buffer');
            }
            const origWidth = buf.readUInt32BE(16);
            const origHeight = buf.readUInt32BE(20);
            const seed = (buf[24] ^ buf[buf.length - 13] ^ origWidth) & 0xff;
            return {
                bitmap: { width: origWidth, height: origHeight, data: Buffer.alloc(4) },
                /**
                 * @param {{ w: number }} opts
                 */
                resize({ w }) {
                    const targetW = Math.max(1, Math.round(Number(w) || origWidth));
                    const targetH = Math.max(1, Math.round(origHeight * (targetW / origWidth)));
                    this.bitmap.width = targetW;
                    this.bitmap.height = targetH;
                    return this;
                },
                /**
                 * @param {string} mime
                 */
                async getBuffer(mime) {
                    if (mime !== 'image/webp') {
                        throw new Error(`Unsupported output mime: ${mime}`);
                    }
                    return encodeVp8lWebp(this.bitmap.width, this.bitmap.height, seed);
                },
            };
        },
    };
}

/**
 * Extracts a brace-balanced block from patched JS source without using eval/Function.
 * @param {string} src
 * @param {string} startNeedle
 * @returns {string}
 */
function extractBalancedBlock(src, startNeedle) {
    const start = src.indexOf(startNeedle);
    if (start < 0) throw new Error(`Unable to find "${startNeedle}" in patched source`);
    const braceStart = src.indexOf('{', start);
    if (braceStart < 0) throw new Error(`Unable to find opening brace for "${startNeedle}"`);
    let depth = 0;
    let quote = '';
    for (let i = braceStart; i < src.length; i++) {
        const ch = src[i];
        if (quote) {
            if (ch === '\\') { i++; continue; }
            if (ch === quote) quote = '';
            continue;
        }
        if (ch === "'" || ch === '"' || ch === '`') {
            quote = ch;
            continue;
        }
        if (ch === '/' && src[i + 1] === '/') {
            const nl = src.indexOf('\n', i);
            i = nl === -1 ? src.length : nl;
            continue;
        }
        if (ch === '/' && src[i + 1] === '*') {
            const end = src.indexOf('*/', i + 2);
            i = end === -1 ? src.length : end + 1;
            continue;
        }
        if (ch === '{') depth++;
        else if (ch === '}') {
            depth--;
            if (depth === 0) return src.slice(start, i + 1);
        }
    }
    throw new Error(`Unbalanced braces for "${startNeedle}"`);
}

/**
 * Builds 120 realistic V2 character cards with heavy description, first_mes,
 * character_book, and creator_notes containing <style> + data:image payloads.
 */
function buildSyntheticCharacterCards() {
    const styleBanner = `<style type="text/css">.card-banner{background:url(data:image/png;base64,${'A'.repeat(1600)});backdrop-filter:blur(12px);}</style>`;
    const loreBody = 'Ancient archive chronicle detailing guilds, trade routes, and faction diplomacy. '.repeat(14);
    const descBody = 'Detailed character dossier with personality traits, speech register, and backstory arcs. '.repeat(72);
    const firstMesBody = 'Opening roleplay scene setting lighting, weather, and interactive dialogue cues. '.repeat(36);
    const cards = [];
    for (let i = 0; i < CARD_COUNT; i++) {
        const id = String(i + 1).padStart(3, '0');
        const notes = `${styleBanner}<div class="note"><b>Card ${id}</b></div> data:image/webp;base64,${'B'.repeat(768)} Creator guidance note for scenario pacing and lorebook links. `.repeat(2);
        const bookEntries = [];
        for (let e = 0; e < 8; e++) {
            bookEntries.push({
                id: e,
                keys: [`lore_${id}_${e}`, `faction_${e}`],
                content: `${loreBody} [card=${id}, entry=${e}]`,
            });
        }
        cards.push({
            name: `Character_${id}`,
            avatar: `Character_${id}.png`,
            chat: `Character_${id} - 2026-01-01`,
            fav: i % 5 === 0,
            tags: ['fantasy', i % 2 === 0 ? 'rpg' : 'sci-fi'],
            date_added: 1700000000000 + i * 1000,
            create_date: '2026-01-01T00:00:00.000Z',
            date_last_chat: 1700050000000 + i * 1000,
            chat_size: 4096 + i * 64,
            data_size: 24000,
            creator_notes: notes,
            description: `${descBody} [id=${id}]`,
            first_mes: `${firstMesBody} [id=${id}]`,
            json_data: `{"card":"${id}"}`,
            data: {
                name: `Character_${id}`,
                character_version: '2.0',
                creator: 'BenchSuite',
                creator_notes: notes,
                tags: ['fantasy', i % 2 === 0 ? 'rpg' : 'sci-fi'],
                character_book: { entries: bookEntries },
                extensions: {
                    fav: i % 5 === 0,
                    world: `World_${id}`,
                },
            },
        });
    }
    return cards;
}

/**
 * Builds canonical 50-turn chat fixture containing 6 /user/images/* references,
 * 4 inline Base64 1600x1200 PNG images, 10 in-chat iframe widgets, and MVU metadata.
 */
function buildCanonicalChatFixture() {
    const base64DataUris = BASE64_IMAGE_TURNS.map((turnIdx, idx) => {
        const png = encodeIndexedPng(1600, 1200, 40 + idx, 96);
        return {
            turnIdx,
            dataUri: `data:image/png;base64,${png.toString('base64')}`,
            bytes: png.length,
        };
    });
    const base64ByTurn = new Map(base64DataUris.map((item) => [item.turnIdx, item.dataUri]));
    const chatImgByTurn = new Map(CHAT_IMAGE_TURNS.map((turnIdx, idx) => [turnIdx, `/user/images/scene-${idx}.png`]));
    const iframeSet = new Set(IFRAME_WIDGET_TURNS);

    const header = {
        user_name: 'BenchUser',
        character_name: 'Character_001',
        create_date: '2026-01-01@00h00m00s',
        chat_metadata: {
            integrity: 'bench-v14.1-integrity-001',
            custom_background: '/backgrounds/wallpaper-4k.png',
            mvu_schema_version: 2,
        },
    };

    const chat = [];
    for (let i = 0; i < CHAT_TURN_COUNT; i++) {
        const isUser = i % 2 === 0;
        const imgUrl = chatImgByTurn.get(i) || null;
        const b64Uri = base64ByTurn.get(i) || null;
        const hasIframe = iframeSet.has(i);
        const narrative = [
            `Turn ${i + 1}: The lantern flickers across the stone archway while rain taps along the eaves.`,
            `Scene marker T${String(i + 1).padStart(2, '0')} tracks continuity across dialogue beats, inventory deltas, and world state.`,
        ].join(' ');
        const mesParts = [narrative];
        if (imgUrl) mesParts.push(`![scene-${i}](${imgUrl})`);
        if (b64Uri) mesParts.push(`<img class="inline_b64" src="${b64Uri}" alt="inline-${i}">`);
        if (hasIframe) mesParts.push(`[mvu-widget:turn=${i}]`);

        chat.push({
            name: isUser ? 'BenchUser' : 'Character_001',
            is_user: isUser,
            is_system: false,
            send_date: `2026-01-01 12:${String(Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}`,
            mes: mesParts.join('\n'),
            extra: {
                bench_turn: i,
                mvu_state: {
                    hp: Math.max(10, 100 - i),
                    stamina: Math.max(5, 80 - (i % 15)),
                    location: `Sector-${(i % 5) + 1}`,
                    turn_flag: `turn_${i}`,
                },
            },
            variables: [
                {
                    stat_data: {
                        affinity: 50 + i,
                        gold: 100 + i * 5,
                        chapter: Math.floor(i / 10) + 1,
                    },
                },
            ],
            _benchRender: {
                imgUrl,
                b64Uri,
                hasIframe,
            },
        });
    }

    const pcSettings = {
        settingsJson: {
            power_user: {
                chat_truncation: 100,
                theme: 'MoonlitEchoesTheme',
                blur_strength: 16,
            },
            extension_settings: {
                st_speedboost_pc_sentinel: 'intact-pc-profile',
                memory: { enabled: true },
            },
        },
        backgroundSettings: {
            url: '/backgrounds/wallpaper-4k.png',
        },
    };

    const serializeJsonl = (/** @type {any[]} */ chatArr) => [
        JSON.stringify(header),
        ...chatArr.map((m) => {
            const copy = { ...m };
            delete copy._benchRender;
            return JSON.stringify(copy);
        }),
    ].join('\n');

    const canonicalJsonl = serializeJsonl(chat);

    return {
        header,
        chat,
        pcSettings,
        canonicalJsonlSha256: sha256Hex(canonicalJsonl),
        base64Count: base64DataUris.length,
        base64TotalBytes: base64DataUris.reduce((acc, item) => acc + item.bytes, 0),
    };
}

/**
 * Shallow-character projection matching SillyTavern's toShallow() contract.
 * @param {any} character
 */
function toShallowCharacter(character) {
    return {
        shallow: true,
        name: character.name,
        avatar: character.avatar,
        chat: character.chat,
        fav: character.fav,
        date_added: character.date_added,
        create_date: character.create_date,
        date_last_chat: character.date_last_chat,
        chat_size: character.chat_size,
        data_size: character.data_size,
        tags: character.tags,
        data: {
            name: character.data?.name ?? '',
            character_version: character.data?.character_version ?? '',
            creator: character.data?.creator ?? '',
            creator_notes: character.data?.creator_notes ?? '',
            tags: character.data?.tags ?? [],
            extensions: {
                fav: character.data?.extensions?.fav ?? false,
                world: character.data?.extensions?.world ?? '',
            },
        },
    };
}

/**
 * Reads a JSON request body from a Node HTTP IncomingMessage safely.
 * @param {import('node:http').IncomingMessage} req
 * @returns {Promise<Record<string, any>>}
 */
function readJsonBody(req) {
    return new Promise((resolve) => {
        /** @type {Buffer[]} */
        const chunks = [];
        let settled = false;
        const finish = (/** @type {Record<string, any>} */ val) => {
            if (!settled) {
                settled = true;
                resolve(val);
            }
        };
        req.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
        req.on('end', () => {
            try {
                const text = Buffer.concat(chunks).toString('utf8').trim();
                finish(text ? JSON.parse(text) : {});
            } catch {
                finish({});
            }
        });
        req.on('error', () => finish({}));
    });
}

/**
 * Sets up a temp ST sandbox patched with the real v14.1 optimizer patchers,
 * runs runSaveSafetyAudit(), generates image fixtures, mounts /img-proxy and
 * the real patched /api/characters/all route handler.
 * @param {string} stDirOpt
 */
async function buildBenchSandbox(stDirOpt) {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'st-v141-ab-bench-'));
    const stRoot = path.join(tmpRoot, 'st');
    const userRoot = path.join(stRoot, 'data', 'default-user');
    const dirs = {
        root: userRoot,
        backgrounds: path.join(userRoot, 'backgrounds'),
        userImages: path.join(userRoot, 'user', 'images'),
        characters: path.join(userRoot, 'characters'),
        avatars: path.join(userRoot, 'User Avatars'),
        backups: path.join(userRoot, 'backups'),
        protectedBackups: path.join(userRoot, 'backups', '_safety_protected'),
    };
    for (const d of [
        dirs.backgrounds,
        dirs.userImages,
        dirs.characters,
        dirs.avatars,
        dirs.backups,
        dirs.protectedBackups,
        path.join(stRoot, 'src', 'endpoints'),
        path.join(stRoot, 'public', 'scripts', 'extensions', 'third-party', 'ST-SpeedBoost'),
        path.join(stRoot, 'data', '_cache'),
    ]) {
        fs.mkdirSync(d, { recursive: true });
    }

    // 1. Seed real vanilla ST files and apply real v14.1 patchers
    const copyRepo = (/** @type {string} */ srcRel, /** @type {string} */ dstRel) => {
        fs.copyFileSync(path.join(ROOT_DIR, srcRel), path.join(stRoot, dstRel));
    };
    copyRepo('tests/fixtures/st-vanilla/src/endpoints/chats.js', 'src/endpoints/chats.js');
    copyRepo('tests/fixtures/st-vanilla/public/script.js', 'public/script.js');
    copyRepo('tests/fixtures/st-vanilla/src/endpoints/characters.js', 'src/endpoints/characters.js');
    copyRepo('templates/st-v8-chat-io.js', 'public/scripts/st-v8-chat-io.js');
    copyRepo('extensions/ST-SpeedBoost/runtime-guards.js', 'public/scripts/extensions/third-party/ST-SpeedBoost/runtime-guards.js');

    fs.writeFileSync(path.join(stRoot, 'server.js'), '// sandbox ST server\n', 'utf8');
    fs.writeFileSync(
        path.join(stRoot, 'config.yaml'),
        'listen: false\nbackups:\n  common:\n    numberOfBackups: 50\n  chat:\n    maxTotalBackups: -1\n',
        'utf8',
    );
    fs.writeFileSync(path.join(dirs.backups, 'chat_bench.jsonl'), '{"mes":"ok"}\n', 'utf8');
    fs.writeFileSync(path.join(dirs.protectedBackups, 'safety_chat_bench.jsonl'), '{"mes":"safe"}\n', 'utf8');

    const chatBackup = new BackupSession(stRoot, 'default-user', ['patch_chats_buffer', 'patch_characters_cache']);
    const srvPatchRes = await patchChatsBufferServer({ stPath: stRoot, backup: chatBackup });
    const cliPatchRes = await patchChatsBufferClient({ stPath: stRoot, backup: chatBackup, incompatibleFiles: [] });
    /** @type {any[]} */
    const charsPatchResults = [];
    /** @type {any[]} */
    const charsPatchIncomp = [];
    await applyPngAndCharsPatches({
        stPath: stRoot,
        selected: new Set(['patch_characters_cache']),
        backup: chatBackup,
        results: charsPatchResults,
        incompatibleFiles: charsPatchIncomp,
    });
    if (srvPatchRes.status === 'failed' || cliPatchRes.status === 'failed' || charsPatchIncomp.length > 0) {
        throw new Error(`Sandbox patch failure: srv=${srvPatchRes.status} cli=${cliPatchRes.status} charsIncomp=${JSON.stringify(charsPatchIncomp)}`);
    }

    // 2. Run real 8-point Save-Safety Audit against the patched sandbox
    const saveSafetyAudit = await runSaveSafetyAudit(stRoot, 'default-user');

    // 3. Build pure-ESM module wrapping the real patched /api/characters/all route from characters.js
    const patchedCharsSrc = fs.readFileSync(path.join(stRoot, 'src', 'endpoints', 'characters.js'), 'utf8');
    const helpersStart = patchedCharsSrc.indexOf('// [ST-LagFix v6.0.0] _stCharAllBufCacheV6');
    const slimBlock = extractBalancedBlock(patchedCharsSrc, 'function _stSlimThinCharacter(');
    const slimEnd = patchedCharsSrc.indexOf(slimBlock) + slimBlock.length;
    if (helpersStart < 0 || slimEnd <= helpersStart) {
        throw new Error('Failed to locate patched _stSlimThinCharacter helpers in characters.js');
    }
    const helpersCode = patchedCharsSrc.slice(helpersStart, slimEnd);
    const bulkCode = extractBalancedBlock(patchedCharsSrc, 'async function _stLoadCharsAllBulkV13(');
    const routeBlock = extractBalancedBlock(patchedCharsSrc, "router.post('/all',");

    const charsRunnerPath = path.join(tmpRoot, 'bench-chars-all-runner.mjs');
    fs.writeFileSync(
        charsRunnerPath,
        [
            'export function createPatchedCharsAllRoute({ fs, router, useShallowCharacters, toShallow, processCharacter, stSqliteStore }) {',
            helpersCode,
            bulkCode,
            `${routeBlock});`,
            '    return { cache: _stCharAllRespCache, invalidate: _stInvalidateCharAllCache };',
            '}',
            '',
        ].join('\n'),
        'utf8',
    );
    const charsRunnerMod = await import(pathToFileURL(charsRunnerPath).href);

    const cards = buildSyntheticCharacterCards();
    const cardsByFile = new Map(cards.map((c) => [c.avatar, c]));
    const cardFiles = cards.map((c) => c.avatar);

    /** @type {((req: any, res: any) => Promise<any>) | null} */
    let charsAllHandler = null;
    const charsRouter = {
        post(/** @type {string} */ routePath, /** @type {any} */ fn) {
            if (routePath === '/all') charsAllHandler = fn;
        },
    };
    const charsRouteState = charsRunnerMod.createPatchedCharsAllRoute({
        fs: {
            statSync: () => ({ mtimeMs: 1700000000000 }),
            readdirSync: () => cardFiles,
        },
        router: charsRouter,
        useShallowCharacters: false,
        toShallow: toShallowCharacter,
        processCharacter: async (/** @type {string} */ file, /** @type {any} */ _dirs, /** @type {{ shallow: boolean }} */ { shallow }) => {
            const full = cardsByFile.get(file);
            if (!full) return {};
            return shallow ? toShallowCharacter(full) : full;
        },
        stSqliteStore: { available: false },
    });
    if (typeof charsAllHandler !== 'function') {
        throw new Error('Patched /api/characters/all route failed to register');
    }
    const boundCharsAllHandler = /** @type {(req: any, res: any) => Promise<any>} */ (charsAllHandler);

    // 4. Generate heavy 4K #bg1 PNG & 6x 2K /user/images/* PNGs
    const bg4kBuf = encodeIndexedPng(3840, 2160, 7, 144);
    fs.writeFileSync(path.join(dirs.backgrounds, 'wallpaper-4k.png'), bg4kBuf);

    /** @type {Map<string, Buffer>} */
    const chatImageBufs = new Map();
    for (let i = 0; i < CHAT_IMAGE_TURNS.length; i++) {
        const fname = `scene-${i}.png`;
        const buf = encodeIndexedPng(2048, 1536, 17 + i * 3, 132);
        fs.writeFileSync(path.join(dirs.userImages, fname), buf);
        chatImageBufs.set(fname, buf);
    }

    // 5. Initialize real ST-LagFix server plugin (/img-proxy + /health)
    let jimpSource = 'pure-node-vp8l';
    const fallbackJimp = createPureNodeJimpAdapter();
    const stJimpLoader = stDirOpt ? createLazyJimpLoader(stDirOpt) : null;
    const jimpLoader = async () => {
        if (stJimpLoader) {
            try {
                const realJimp = await stJimpLoader();
                if (realJimp && typeof realJimp.read === 'function') {
                    jimpSource = 'st-bundled-jimp';
                    return realJimp;
                }
            } catch {}
        }
        return fallbackJimp;
    };

    /** @type {{ get: Map<string, any>, post: Map<string, any> }} */
    const pluginRoutes = { get: new Map(), post: new Map() };
    await initServerPlugin(
        {
            get: (/** @type {string} */ p, /** @type {any} */ fn) => pluginRoutes.get.set(p, fn),
            post: (/** @type {string} */ p, /** @type {any} */ fn) => pluginRoutes.post.set(p, fn),
        },
        {
            serverDirectory: stRoot,
            publicRoot: path.join(stRoot, 'public'),
            telemetryPath: path.join(stRoot, 'data', '_cache', 'telemetry.json'),
            dataRoot: path.join(stRoot, 'data'),
            userDirs: dirs,
            enableUserAccounts: false,
            jimpLoader,
        },
    );

    return {
        tmpRoot,
        stRoot,
        dirs,
        cards,
        cardsByFile,
        bg4kBuf,
        chatImageBufs,
        charsAllHandler: boundCharsAllHandler,
        charsRouteState,
        pluginRoutes,
        saveSafetyAudit,
        getJimpSource: () => jimpSource,
    };
}

/**
 * Generates the browser-side HTML shell for each A/B trial.
 * @returns {string}
 */
function buildBenchHtml() {
    return [
        '<!DOCTYPE html>',
        '<html lang="en">',
        '<head>',
        '  <meta charset="utf-8">',
        '  <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1">',
        '  <title>ST-LagFix v14.1 Mobile @3x A/B Harness</title>',
        '  <style>',
        '    * { box-sizing: border-box; }',
        '    html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; background: #0b1020; color: #e2e8f0; font: 14px/1.45 system-ui, sans-serif; }',
        '    #bg1 { position: fixed; inset: 0; z-index: 0; background-size: cover; background-position: center; backdrop-filter: blur(18px); -webkit-backdrop-filter: blur(18px); }',
        '    #sheld { position: relative; z-index: 1; display: flex; flex-direction: column; width: 100%; height: 100vh; max-width: 428px; margin: 0 auto; background: rgba(15, 23, 42, 0.72); backdrop-filter: blur(16px); -webkit-backdrop-filter: blur(16px); box-shadow: 0 12px 32px rgba(0,0,0,0.65); }',
        '    #top-bar { height: 42px; flex: 0 0 42px; display: flex; align-items: center; padding: 0 10px; background: rgba(15, 23, 42, 0.86); backdrop-filter: blur(14px); -webkit-backdrop-filter: blur(14px); }',
        '    #chat { flex: 1 1 auto; overflow-y: auto; padding: 8px; display: flex; flex-direction: column; gap: 10px; }',
        '    #form_sheld { flex: 0 0 72px; padding: 6px 8px; background: rgba(15, 23, 42, 0.9); backdrop-filter: blur(14px); -webkit-backdrop-filter: blur(14px); }',
        '    #send_textarea { width: 100%; height: 56px; resize: none; }',
        '    .mes { padding: 8px; border-radius: 8px; background: rgba(30, 41, 59, 0.82); border: 1px solid rgba(148, 163, 184, 0.22); }',
        '    .mes_block { display: flex; flex-direction: column; gap: 6px; }',
        '    .mes_text p { margin: 0 0 6px 0; }',
        '    .mes_text img { display: block; max-width: 100%; height: auto; border-radius: 6px; }',
        '    .mes-meta-grid { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 4px; }',
        '    .mes-chip { display: inline-flex; align-items: center; gap: 3px; padding: 2px 5px; border-radius: 4px; background: rgba(51, 65, 85, 0.75); font-size: 11px; }',
        '    .TH-render { width: 100%; min-height: 150px; margin-top: 6px; }',
        '    .TH-render iframe { width: 100%; height: 150px; border: 1px solid rgba(148, 163, 184, 0.3); border-radius: 6px; background: #111827; }',
        '    #th-scripts-host { position: fixed; width: 0; height: 0; overflow: hidden; opacity: 0; pointer-events: none; }',
        '  </style>',
        '  <link rel="stylesheet" href="/ext/style.css">',
        '</head>',
        '<body>',
        '  <div id="bg1"></div>',
        '  <div id="th-scripts-host">',
        '    <iframe id="TH-script--mvu-runtime" name="TH-script--mvu-runtime" srcdoc="<!doctype html><html><body><script>window.__thMvuAlive=true;</script></body></html>"></iframe>',
        '    <iframe id="TH-script--helper-core" name="TH-script--helper-core" srcdoc="<!doctype html><html><body><script>window.__thHelperAlive=true;</script></body></html>"></iframe>',
        '  </div>',
        '  <div id="sheld">',
        '    <div id="top-bar"><span id="bench_status">booting</span></div>',
        '    <div id="chat"></div>',
        '    <div id="form_sheld"><form id="send_form"><textarea id="send_textarea"></textarea></form></div>',
        '  </div>',
        '  <script type="module" src="/bench-client.js"></script>',
        '</body>',
        '</html>',
        '',
    ].join('\n');
}

/**
 * Generates the browser-side ESM test runner script served from /bench-client.js.
 * Consumes real ios-thin-client.js, chat-viewport.js, browser-doctor.js, and st-v8-media-lru.js.
 * @returns {string}
 */
function buildBenchClientJs() {
    return `
import { initIosThinClient } from '/ext/ios-thin-client.js';
import { createChatViewportController } from '/ext/chat-viewport.js';
import { computeDecodedImgMB, probeCssGpuEffects, probeDomAndCardStats } from '/ext/browser-doctor.js';
import { installChatMediaBlobLru } from '/tpl/st-v8-media-lru.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const nextRaf = () => new Promise((r) => requestAnimationFrame(r));

// Hide performance.memory to match strict iOS WebKit where Chromium memory API is absent.
try {
    Object.defineProperty(performance, 'memory', {
        configurable: true,
        get: () => undefined,
    });
} catch {}

const params = new URLSearchParams(location.search);
const variant = params.get('variant') === 'B' ? 'B' : 'A';
const trialIdx = Number.parseInt(params.get('trial') || '0', 10) || 0;

function extractBgUrl(rawBg) {
    const m = String(rawBg || '').match(/^url\\(\\s*(?:"([^"]*)"|'([^']*)'|([^)]+))\\s*\\)$/i);
    return m ? String(m[1] ?? m[2] ?? m[3] ?? '').trim() : '';
}

function makeIframeSrcdoc(turnIdx) {
    const rows = Array.from({ length: 6 }, (_, r) => '<li><span>Stat_' + turnIdx + '_' + r + '</span><b>' + (50 + turnIdx + r) + '</b></li>').join('');
    return '<!doctype html><html><body style="margin:0;padding:8px;background:#0f172a;color:#e2e8f0;font:12px system-ui">'
        + '<section data-turn="' + turnIdx + '"><h4>MVU Status Turn #' + (turnIdx + 1) + '</h4><ul>' + rows + '</ul></section>'
        + '</body></html>';
}

function buildMessageEl(turn, idx, isLast) {
    const mes = document.createElement('div');
    mes.className = isLast ? 'mes last_mes' : 'mes';
    mes.setAttribute('mesid', String(idx));

    const block = document.createElement('div');
    block.className = 'mes_block';

    const header = document.createElement('div');
    header.className = 'mes_name';
    header.textContent = turn.name + ' #' + (idx + 1);
    block.appendChild(header);

    const text = document.createElement('div');
    text.className = 'mes_text';

    for (let p = 0; p < 4; p++) {
        const para = document.createElement('p');
        const lead = document.createElement('span');
        lead.className = 'mes-lead';
        lead.textContent = '[' + (idx + 1) + '.' + (p + 1) + '] ';
        const body = document.createElement('span');
        body.textContent = turn.mes.slice(0, 140);
        para.appendChild(lead);
        para.appendChild(body);
        text.appendChild(para);
    }

    // Add realistic rich card DOM sub-elements (~155 total nodes per turn -> ~7,800 total across 50 turns)
    const grid = document.createElement('div');
    grid.className = 'mes-meta-grid';
    for (let c = 0; c < 42; c++) {
        const chip = document.createElement('span');
        chip.className = 'mes-chip';
        const k = document.createElement('em');
        k.textContent = 'k' + c;
        const v = document.createElement('b');
        v.textContent = String((idx + 1) * (c + 1));
        chip.appendChild(k);
        chip.appendChild(v);
        grid.appendChild(chip);
    }
    text.appendChild(grid);

    const renderMeta = turn._benchRender || {};
    if (renderMeta.imgUrl) {
        const img = document.createElement('img');
        img.className = 'mes_img';
        img.src = renderMeta.imgUrl;
        img.alt = 'scene-' + idx;
        text.appendChild(img);
    }
    if (renderMeta.b64Uri) {
        const img = document.createElement('img');
        img.className = 'inline_b64';
        img.src = renderMeta.b64Uri;
        img.alt = 'inline-' + idx;
        text.appendChild(img);
    }
    if (renderMeta.hasIframe) {
        const wrap = document.createElement('div');
        wrap.className = 'TH-render';
        const iframe = document.createElement('iframe');
        iframe.id = 'chat-widget-' + idx;
        iframe.setAttribute('srcdoc', makeIframeSrcdoc(idx));
        wrap.appendChild(iframe);
        text.appendChild(wrap);
    }

    block.appendChild(text);
    mes.appendChild(block);
    return mes;
}

async function waitForConnectedImages(timeoutMs = 3500) {
    const deadline = performance.now() + timeoutMs;
    while (performance.now() < deadline) {
        const imgs = Array.from(document.querySelectorAll('#chat img'));
        let pending = false;
        for (const img of imgs) {
            if (!img.isConnected) continue;
            const src = img.getAttribute('src') || '';
            if (!src) continue;
            if (!img.complete || img.naturalWidth === 0) {
                pending = true;
                break;
            }
            if (variant === 'B' && img.dataset?.stV8BlobKey && (img.naturalWidth > 1024 || img.naturalHeight > 1024)) {
                pending = true;
                break;
            }
        }
        if (!pending) return;
        await sleep(60);
    }
}

async function waitForScrollIdle(timeoutMs = 2400) {
    const deadline = performance.now() + timeoutMs;
    while (performance.now() < deadline) {
        if (!window.__ST_IS_SCROLLING__ && !window.__ST_HEAVY_SCROLL_BUSY__) {
            return;
        }
        await sleep(50);
    }
}

async function smoothScrollTo(chatEl, targetTop, frames, deltas) {
    const startTop = chatEl.scrollTop;
    let lastTs = performance.now();
    await nextRaf();
    lastTs = performance.now();
    for (let i = 1; i <= frames; i++) {
        const frac = i / frames;
        await new Promise((resolve) => requestAnimationFrame((now) => {
            const dt = now - lastTs;
            if (dt > 0 && dt < 1000) deltas.push(dt);
            lastTs = now;
            chatEl.scrollTop = Math.round(startTop + (targetTop - startTop) * frac);
            resolve();
        }));
    }
}

async function run() {
    const fixtureRes = await fetch('/api/bench-fixture', { cache: 'no-store' });
    const fixture = await fixtureRes.json();

    let saveSettingsCalls = 0;
    const settingsJson = structuredClone(fixture.pcSettings.settingsJson);
    const powerUserSettings = settingsJson.power_user;
    const extensionSettings = settingsJson.extension_settings;
    const backgroundSettings = structuredClone(fixture.pcSettings.backgroundSettings);

    const chatData = fixture.chat.map((m) => structuredClone(m));
    const ctx = {
        chatId: 'bench-chat-v141',
        characterId: 0,
        characters: [],
        chat: chatData,
        powerUserSettings,
        extensionSettings,
        saveSettingsDebounced() {
            saveSettingsCalls++;
        },
        eventSource: {
            on() {},
            off() {},
        },
        eventTypes: {
            CHAT_LOADED: 'chat_loaded',
            CHAT_CHANGED: 'chat_changed',
            MESSAGE_SENT: 'message_sent',
        },
    };
    window.SillyTavern = { getContext: () => ctx };

    const prefs = {
        iosThinClient: variant === 'B' ? 'on' : 'off',
        displayImageProxy: 'auto',
        contentVisibility: true,
        lazyIframes: true,
        offscreenDehydration: true,
        ultraLiteMode: false,
        v9CompatMode: false,
        pauseAnimOnScroll: false,
    };
    const stats = { deferredIframes: 0, restoredIframes: 0 };

    const thinCtrl = initIosThinClient({
        getPrefs: () => prefs,
        setPrefs: (next) => { Object.assign(prefs, next); },
    });

    const viewport = createChatViewportController({ prefs, stats });
    viewport.installChatScrollHoverLock();
    viewport.installChatMediaLazyObserver();
    viewport.syncLazyIframeObservers();
    installChatMediaBlobLru({ eventSource: ctx.eventSource, event_types: ctx.eventTypes });

    // 1. Fetch /api/characters/all matching patched public/script.js opt-in thin header
    const charsHeaders = { 'Content-Type': 'application/json' };
    if (globalThis.__ST_IOS_THIN_CLIENT__ === true) {
        charsHeaders['X-ST-Thin-Chars'] = '1';
    }
    const charsRes = await fetch('/api/characters/all', {
        method: 'POST',
        headers: charsHeaders,
        body: JSON.stringify({}),
    });
    ctx.characters = await charsRes.json();

    // 2. Apply heavy 4K #bg1 wallpaper (MutationObserver rewrites synchronously in Variant B before paint)
    const bg1 = document.getElementById('bg1');
    bg1.style.backgroundImage = 'url("/backgrounds/wallpaper-4k.png")';
    await nextRaf();
    await nextRaf();

    // 3. Render 50 chat turns with 6 chat images, 4 inline Base64 PNGs, and 10 in-chat iframe widgets
    const chatEl = document.getElementById('chat');
    const frag = document.createDocumentFragment();
    for (let i = 0; i < chatData.length; i++) {
        frag.appendChild(buildMessageEl(chatData[i], i, i === chatData.length - 1));
    }
    viewport.applyLazyChatMedia(frag, { prefs, columnWidthPx: 400 });
    chatEl.appendChild(frag);
    viewport.syncRecentChatMessages();
    viewport.syncChatMesViewportObserver();
    viewport.syncLazyIframeObservers();

    // Scroll to bottom initially (matching ST initial chat render)
    await nextRaf();
    chatEl.scrollTop = Math.max(0, chatEl.scrollHeight - chatEl.clientHeight);
    await sleep(300);

    // 4. 50-turn scroll sweep with realistic reading pauses so lazy images load & iframes trigger IO
    const frameDeltas = [];
    const maxScroll = Math.max(0, chatEl.scrollHeight - chatEl.clientHeight);
    await smoothScrollTo(chatEl, 0, 32, frameDeltas);
    await waitForScrollIdle(2000);
    await sleep(220);

    await smoothScrollTo(chatEl, Math.round(maxScroll * 0.33), 18, frameDeltas);
    await waitForScrollIdle(2000);
    await sleep(220);

    await smoothScrollTo(chatEl, Math.round(maxScroll * 0.66), 18, frameDeltas);
    await waitForScrollIdle(2000);
    await sleep(220);

    await smoothScrollTo(chatEl, maxScroll, 24, frameDeltas);
    await waitForScrollIdle(2200);
    await sleep(650);
    await waitForConnectedImages(3500);
    await nextRaf();

    // Wait briefly for active #bg1 background image decode
    const activeBgUrl = extractBgUrl(bg1.style.backgroundImage);

    // 5. Collect metrics from real browser-doctor.js
    const domStats = probeDomAndCardStats(document, window);
    const gpuEffects = probeCssGpuEffects(document, window);
    const decodedDomImgMB = computeDecodedImgMB(document);

    const inChatFrames = Array.from(document.querySelectorAll('#chat .mes iframe'));
    const inChatIframeDeferred = inChatFrames.filter((f) => f.dataset?.stLazyDeferred === '1').length;
    const inChatIframeActive = inChatFrames.length - inChatIframeDeferred;

    const outsideThIds = ${JSON.stringify(OUTSIDE_TH_IFRAME_IDS)};
    let outsideThIframesLive = 0;
    for (const id of outsideThIds) {
        const el = document.getElementById(id);
        const notDeferred = Boolean(el && el.dataset?.stLazyDeferred !== '1');
        const notBlank = Boolean(el && el.getAttribute('src') !== 'about:blank');
        const hasSrcdoc = Boolean(el && typeof el.getAttribute('srcdoc') === 'string' && el.getAttribute('srcdoc').length > 20);
        if (notDeferred && notBlank && hasSrcdoc) outsideThIframesLive++;
    }

    const sortedDeltas = frameDeltas.toSorted((a, b) => a - b);
    const medFrameMs = sortedDeltas.length ? sortedDeltas[Math.floor(sortedDeltas.length / 2)] : 0;
    const p95FrameMs = sortedDeltas.length
        ? sortedDeltas[Math.min(sortedDeltas.length - 1, Math.ceil(sortedDeltas.length * 0.95) - 1)]
        : 0;
    const scrollFpsMedian = medFrameMs > 0 ? Math.min(240, Math.round(1000 / medFrameMs)) : 0;

    // 6. Prompt parity assembly (hydrating shallow card via /api/characters/get just like ST unshallowCharacter)
    let activeCard = ctx.characters[0];
    if (activeCard && activeCard.shallow === true) {
        const fullRes = await fetch('/api/characters/get', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ avatar_url: activeCard.avatar }),
        });
        activeCard = await fullRes.json();
    }
    const promptPayload = JSON.stringify({
        model: 'bench-parity-v1',
        character: {
            name: activeCard.name,
            description: activeCard.description,
            first_mes: activeCard.first_mes,
            character_book: activeCard.data?.character_book || null,
        },
        messages: ctx.chat.map((m) => ({
            role: m.is_user ? 'user' : 'assistant',
            name: m.name,
            content: m.mes,
            mvu: m.extra?.mvu_state || null,
        })),
    });

    // 7. Chat .jsonl serialization after full dehydration/proxy/scroll
    const serializedJsonl = [
        JSON.stringify(fixture.header),
        ...ctx.chat.map((m) => {
            const copy = { ...m };
            delete copy._benchRender;
            return JSON.stringify(copy);
        }),
    ].join('\\n');

    window.__BENCH_MEASURE_BG__ = async () => {
        if (!activeBgUrl) return { width: 0, height: 0, decodedMB: 0, url: '' };
        return await new Promise((resolve) => {
            const probe = new Image();
            const done = () => {
                const w = Number(probe.naturalWidth) || 0;
                const h = Number(probe.naturalHeight) || 0;
                const mb = w > 0 && h > 0 ? Math.round(((w * h * 4) / (1024 * 1024)) * 100) / 100 : 0;
                resolve({ width: w, height: h, decodedMB: mb, url: activeBgUrl });
            };
            probe.addEventListener('load', done, { once: true });
            probe.addEventListener('error', done, { once: true });
            probe.src = activeBgUrl;
        });
    };

    document.getElementById('bench_status').textContent = 'done:' + variant + ':' + trialIdx;
    window.__BENCH_RESULT__ = {
        variant,
        trialIdx,
        iosThinActive: thinCtrl.active === true,
        perfMemoryHidden: performance.memory === undefined,
        activeBgUrl,
        charsCount: ctx.characters.length,
        charsThinShallow: Boolean(ctx.characters[0]?.shallow),
        domNodes: domStats.domCount,
        dehydratedMesCount: domStats.dehydratedMesCount,
        decodedDomImgMB,
        inChatIframeTotal: inChatFrames.length,
        inChatIframeActive,
        inChatIframeDeferred,
        outsideThIframesTotal: outsideThIds.length,
        outsideThIframesLive,
        activeBlurTargetsCount: gpuEffects.activeBlurTargets.length,
        scrollSamples: sortedDeltas.length,
        scrollFrameMsMedian: Math.round(medFrameMs * 100) / 100,
        scrollFrameMsP95: Math.round(p95FrameMs * 100) / 100,
        scrollFpsMedian,
        promptPayload,
        serializedJsonl,
        settingsAfter: settingsJson,
        backgroundSettingsAfter: backgroundSettings,
        saveSettingsCalls,
    };
}

run().catch((err) => {
    window.__BENCH_ERROR__ = String(err?.stack || err?.message || err);
});
`;
}

/**
 * Starts an ephemeral 127.0.0.1 HTTP server serving real browser modules,
 * patched /api/characters/all, real /img-proxy, and transfer-byte instrumentation.
 * @param {Awaited<ReturnType<typeof buildBenchSandbox>>} sandbox
 * @param {ReturnType<typeof buildCanonicalChatFixture>} chatFixture
 */
async function startBenchHttpServer(sandbox, chatFixture) {
    const benchHtml = buildBenchHtml();
    const benchClientJs = buildBenchClientJs();
    const fixtureJsonBuf = Buffer.from(JSON.stringify({
        header: chatFixture.header,
        chat: chatFixture.chat,
        pcSettings: chatFixture.pcSettings,
    }), 'utf8');

    const staticFiles = new Map([
        ['/ext/ios-thin-client.js', { abs: path.join(ROOT_DIR, 'extensions', 'ST-SpeedBoost', 'ios-thin-client.js'), ct: 'application/javascript; charset=utf-8' }],
        ['/ext/chat-viewport.js', { abs: path.join(ROOT_DIR, 'extensions', 'ST-SpeedBoost', 'chat-viewport.js'), ct: 'application/javascript; charset=utf-8' }],
        ['/ext/browser-doctor.js', { abs: path.join(ROOT_DIR, 'extensions', 'ST-SpeedBoost', 'browser-doctor.js'), ct: 'application/javascript; charset=utf-8' }],
        ['/ext/lag-doctor.js', { abs: path.join(ROOT_DIR, 'extensions', 'ST-SpeedBoost', 'lag-doctor.js'), ct: 'application/javascript; charset=utf-8' }],
        ['/ext/style.css', { abs: path.join(ROOT_DIR, 'extensions', 'ST-SpeedBoost', 'style.css'), ct: 'text/css; charset=utf-8' }],
        ['/tpl/st-v8-media-lru.js', { abs: path.join(ROOT_DIR, 'templates', 'st-v8-media-lru.js'), ct: 'application/javascript; charset=utf-8' }],
        ['/tpl/st-v12-wasm-bridge.js', { abs: path.join(ROOT_DIR, 'templates', 'st-v12-wasm-bridge.js'), ct: 'application/javascript; charset=utf-8' }],
        ['/scripts/st-lagfix-core.wasm', { abs: path.join(ROOT_DIR, 'templates', 'st-lagfix-core.wasm'), ct: 'application/wasm' }],
    ]);

    const transfer = {
        charsAllBytes: 0,
        bg1Bytes: 0,
        chatImgBytes: 0,
        bg1Requests: 0,
        chatImgRequests: 0,
        imgProxyRequests: 0,
    };

    const resetTransfer = () => {
        transfer.charsAllBytes = 0;
        transfer.bg1Bytes = 0;
        transfer.chatImgBytes = 0;
        transfer.bg1Requests = 0;
        transfer.chatImgRequests = 0;
        transfer.imgProxyRequests = 0;
    };

    /**
     * Bridges an Express-like plugin route handler onto Node's http.ServerResponse.
     * @param {any} handler
     * @param {import('node:http').IncomingMessage} req
     * @param {import('node:http').ServerResponse} res
     * @param {URL} parsedUrl
     * @param {(bytes: number) => void} [onSent]
     */
    const runPluginRoute = async (handler, req, res, parsedUrl, onSent) => {
        /** @type {Record<string, string>} */
        const query = {};
        for (const [k, v] of parsedUrl.searchParams.entries()) {
            query[k] = v;
        }
        const fakeReq = {
            method: req.method || 'GET',
            query,
            headers: req.headers,
            socket: req.socket,
            user: {
                profile: { handle: 'default-user', admin: true },
                directories: sandbox.dirs,
            },
        };
        let statusCode = 200;
        const fakeRes = {
            setHeader(/** @type {string} */ k, /** @type {string | number} */ v) {
                res.setHeader(k, v);
            },
            status(/** @type {number} */ code) {
                statusCode = code;
                return this;
            },
            sendStatus(/** @type {number} */ code) {
                res.statusCode = code;
                res.end();
                onSent?.(0);
                return this;
            },
            json(/** @type {any} */ obj) {
                const buf = Buffer.from(JSON.stringify(obj), 'utf8');
                res.statusCode = statusCode;
                res.setHeader('Content-Type', 'application/json; charset=utf-8');
                res.setHeader('Content-Length', buf.length);
                res.end(buf);
                onSent?.(buf.length);
                return this;
            },
            end(/** @type {Buffer | string | undefined} */ body) {
                const buf = body === undefined || body === null
                    ? Buffer.alloc(0)
                    : (Buffer.isBuffer(body) ? body : Buffer.from(String(body), 'utf8'));
                res.statusCode = statusCode;
                res.setHeader('Content-Length', buf.length);
                res.end(buf);
                onSent?.(buf.length);
                return this;
            },
        };
        await handler(fakeReq, fakeRes);
    };

    const server = http.createServer(async (req, res) => {
        try {
            const parsedUrl = new URL(req.url || '/', 'http://127.0.0.1');
            const pathname = parsedUrl.pathname;

            if (pathname === '/bench') {
                res.statusCode = 200;
                res.setHeader('Content-Type', 'text/html; charset=utf-8');
                res.setHeader('Cache-Control', 'no-store');
                res.end(benchHtml);
                return;
            }
            if (pathname === '/bench-client.js') {
                res.statusCode = 200;
                res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
                res.setHeader('Cache-Control', 'no-store');
                res.end(benchClientJs);
                return;
            }
            if (pathname === '/api/bench-fixture') {
                res.statusCode = 200;
                res.setHeader('Content-Type', 'application/json; charset=utf-8');
                res.setHeader('Cache-Control', 'no-store');
                res.end(fixtureJsonBuf);
                return;
            }

            const staticEntry = staticFiles.get(pathname);
            if (staticEntry) {
                const body = fs.readFileSync(staticEntry.abs);
                res.statusCode = 200;
                res.setHeader('Content-Type', staticEntry.ct);
                res.setHeader('Cache-Control', 'no-store');
                res.end(body);
                return;
            }

            if (pathname === '/api/characters/all' && req.method === 'POST') {
                const body = await readJsonBody(req);
                const fakeReq = {
                    headers: req.headers,
                    body,
                    socket: { remoteAddress: '192.168.1.42' },
                    user: {
                        profile: { handle: 'default-user' },
                        directories: sandbox.dirs,
                    },
                };
                /** @type {Buffer | null} */
                let payloadBuf = null;
                let code = 200;
                const fakeRes = {
                    statusCode: 200,
                    setHeader() {},
                    status(/** @type {number} */ c) { code = c; return this; },
                    send(/** @type {any} */ data) {
                        payloadBuf = Buffer.isBuffer(data) ? data : Buffer.from(JSON.stringify(data), 'utf8');
                        return this;
                    },
                    end(/** @type {any} */ data) {
                        payloadBuf = Buffer.isBuffer(data) ? data : Buffer.from(String(data || ''), 'utf8');
                        return this;
                    },
                };
                await sandbox.charsAllHandler(fakeReq, fakeRes);
                const outBuf = payloadBuf || Buffer.from('[]', 'utf8');
                transfer.charsAllBytes += outBuf.length;
                res.statusCode = code;
                res.setHeader('Content-Type', 'application/json; charset=utf-8');
                res.setHeader('Cache-Control', 'no-store');
                res.setHeader('Content-Length', outBuf.length);
                res.end(outBuf);
                return;
            }

            if (pathname === '/api/characters/get' && req.method === 'POST') {
                const body = await readJsonBody(req);
                const card = sandbox.cardsByFile.get(String(body?.avatar_url || ''));
                if (!card) {
                    res.statusCode = 404;
                    res.end(JSON.stringify({ error: 'not found' }));
                    return;
                }
                const outBuf = Buffer.from(JSON.stringify(card), 'utf8');
                res.statusCode = 200;
                res.setHeader('Content-Type', 'application/json; charset=utf-8');
                res.setHeader('Cache-Control', 'no-store');
                res.end(outBuf);
                return;
            }

            if (pathname === '/backgrounds/wallpaper-4k.png') {
                transfer.bg1Requests++;
                transfer.bg1Bytes += sandbox.bg4kBuf.length;
                res.statusCode = 200;
                res.setHeader('Content-Type', 'image/png');
                res.setHeader('Cache-Control', 'private, max-age=3600');
                res.setHeader('Content-Length', sandbox.bg4kBuf.length);
                res.end(sandbox.bg4kBuf);
                return;
            }

            if (pathname.startsWith('/user/images/')) {
                const fname = pathname.slice('/user/images/'.length);
                const imgBuf = sandbox.chatImageBufs.get(fname);
                if (!imgBuf) {
                    res.statusCode = 404;
                    res.end('Not found');
                    return;
                }
                transfer.chatImgRequests++;
                transfer.chatImgBytes += imgBuf.length;
                res.statusCode = 200;
                res.setHeader('Content-Type', 'image/png');
                res.setHeader('Cache-Control', 'private, max-age=3600');
                res.setHeader('Content-Length', imgBuf.length);
                res.end(imgBuf);
                return;
            }

            if (pathname === '/api/plugins/st-lagfix-server/img-proxy') {
                const handler = sandbox.pluginRoutes.get.get('/img-proxy');
                const srcParam = String(parsedUrl.searchParams.get('src') || '');
                transfer.imgProxyRequests++;
                await runPluginRoute(handler, req, res, parsedUrl, (bytes) => {
                    if (srcParam.startsWith('/backgrounds/')) {
                        transfer.bg1Requests++;
                        transfer.bg1Bytes += bytes;
                    } else if (srcParam.startsWith('/user/images/')) {
                        transfer.chatImgRequests++;
                        transfer.chatImgBytes += bytes;
                    }
                });
                return;
            }

            if (pathname === '/api/plugins/st-lagfix-server/health') {
                const handler = sandbox.pluginRoutes.get.get('/health');
                await runPluginRoute(handler, req, res, parsedUrl);
                return;
            }

            if (pathname === '/favicon.ico') {
                res.statusCode = 204;
                res.end();
                return;
            }

            res.statusCode = 404;
            res.end('Not found');
        } catch (err) {
            res.statusCode = 500;
            res.end(String(err?.message || err));
        }
    });

    await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', () => resolve(undefined));
    });
    const addr = server.address();
    const port = (addr && typeof addr === 'object') ? addr.port : 0;
    if (!port) throw new Error('Failed to bind ephemeral benchmark HTTP server');

    return {
        port,
        getTransferSnapshot: () => ({
            ...transfer,
            totalTransferBytes: transfer.charsAllBytes + transfer.bg1Bytes + transfer.chatImgBytes,
        }),
        resetTransfer,
        close: () => new Promise((resolve) => server.close(() => resolve(undefined))),
    };
}

/**
 * Executes a single isolated headless Chromium mobile 3x run for variant A or B.
 * @param {{
 *   launchHeadlessBrowser: (opts?: Record<string, any>) => Promise<any>,
 *   port: number,
 *   variant: 'A' | 'B',
 *   trialIdx: number,
 *   resetTransfer: () => void,
 *   getTransferSnapshot: () => {
 *     charsAllBytes: number,
 *     bg1Bytes: number,
 *     chatImgBytes: number,
 *     bg1Requests: number,
 *     chatImgRequests: number,
 *     imgProxyRequests: number,
 *     totalTransferBytes: number,
 *   },
 *   expectedSettingsSha: string,
 *   expectedBgSettingsSha: string,
 *   canonicalJsonlSha256: string,
 * }} opts
 */
async function runSingleBrowserTrial(opts) {
    opts.resetTransfer();
    /** @type {any} */
    const browser = await opts.launchHeadlessBrowser({ headless: true, timeoutMs: 25000 });
    if (!browser) {
        throw new Error('Headless Chromium/Edge executable or globalThis.WebSocket is unavailable');
    }
    try {
        await browser.setViewport(VIEWPORT_MOBILE_3X);
        browser.clearEvents();
        const url = `http://127.0.0.1:${opts.port}/bench?variant=${opts.variant}&trial=${opts.trialIdx}`;
        await browser.navigate(url, 25000);
        await browser.waitFor('Boolean(window.__BENCH_RESULT__ || window.__BENCH_ERROR__)', 35000);

        const benchErr = await browser.evaluate('window.__BENCH_ERROR__ || null', 5000);
        if (benchErr) {
            throw new Error(`Browser trial ${opts.variant}#${opts.trialIdx} error: ${benchErr}`);
        }

        const transfer = opts.getTransferSnapshot();
        const result = await browser.evaluate('window.__BENCH_RESULT__', 15000);
        const bgMeasure = await browser.evaluate('window.__BENCH_MEASURE_BG__()', 10000);
        const events = browser.getEvents();

        const bg1DecodedMB = Number(bgMeasure?.decodedMB) || 0;
        const totalDecodedImgMB = round((Number(result.decodedDomImgMB) || 0) + bg1DecodedMB, 2);
        const promptSha256 = sha256Hex(String(result.promptPayload || ''));
        const jsonlSha256 = sha256Hex(String(result.serializedJsonl || ''));
        const settingsAfterSha = sha256Hex(JSON.stringify(result.settingsAfter));
        const bgSettingsAfterSha = sha256Hex(JSON.stringify(result.backgroundSettingsAfter));

        return {
            variant: opts.variant,
            trialIdx: opts.trialIdx,
            iosThinActive: Boolean(result.iosThinActive),
            perfMemoryHidden: Boolean(result.perfMemoryHidden),
            charsCount: Number(result.charsCount) || 0,
            charsThinShallow: Boolean(result.charsThinShallow),
            transfer,
            decodedDomImgMB: Number(result.decodedDomImgMB) || 0,
            bg1DecodedMB,
            bg1NaturalWidth: Number(bgMeasure?.width) || 0,
            bg1NaturalHeight: Number(bgMeasure?.height) || 0,
            totalDecodedImgMB,
            inChatIframeTotal: Number(result.inChatIframeTotal) || 0,
            inChatIframeActive: Number(result.inChatIframeActive) || 0,
            inChatIframeDeferred: Number(result.inChatIframeDeferred) || 0,
            outsideThIframesTotal: Number(result.outsideThIframesTotal) || 0,
            outsideThIframesLive: Number(result.outsideThIframesLive) || 0,
            domNodes: Number(result.domNodes) || 0,
            dehydratedMesCount: Number(result.dehydratedMesCount) || 0,
            activeBlurTargetsCount: Number(result.activeBlurTargetsCount) || 0,
            scrollFpsMedian: Number(result.scrollFpsMedian) || 0,
            scrollFrameMsMedian: Number(result.scrollFrameMsMedian) || 0,
            scrollFrameMsP95: Number(result.scrollFrameMsP95) || 0,
            promptSha256,
            jsonlSha256,
            chatSaveLossless: jsonlSha256 === opts.canonicalJsonlSha256,
            pcSettingsUntouched: settingsAfterSha === opts.expectedSettingsSha
                && bgSettingsAfterSha === opts.expectedBgSettingsSha
                && Number(result.saveSettingsCalls) === 0,
            saveSettingsCalls: Number(result.saveSettingsCalls) || 0,
            fatalEvents: {
                jsExceptions: events.jsExceptions.length,
                httpErrors: events.httpErrors.length,
                loadFailures: events.loadFailures.length,
                details: {
                    jsExceptions: events.jsExceptions.slice(0, 5),
                    httpErrors: events.httpErrors.slice(0, 5),
                    loadFailures: events.loadFailures.slice(0, 5),
                },
            },
        };
    } finally {
        await browser.close();
    }
}

/**
 * Summarizes an array of per-trial run records into median & P95 aggregates.
 * @param {Array<Awaited<ReturnType<typeof runSingleBrowserTrial>>>} runs
 */
function summarizeVariant(runs) {
    const pick = (/** @type {(r: any) => number} */ fn) => runs.map(fn);
    return {
        trials: runs.length,
        transferBytesMedian: Math.round(computeMedian(pick((r) => r.transfer.totalTransferBytes))),
        transferBytesP95: Math.round(computeP95(pick((r) => r.transfer.totalTransferBytes))),
        charsAllBytesMedian: Math.round(computeMedian(pick((r) => r.transfer.charsAllBytes))),
        bg1BytesMedian: Math.round(computeMedian(pick((r) => r.transfer.bg1Bytes))),
        chatImgBytesMedian: Math.round(computeMedian(pick((r) => r.transfer.chatImgBytes))),
        decodedImgMBMedian: round(computeMedian(pick((r) => r.totalDecodedImgMB)), 2),
        decodedImgMBP95: round(computeP95(pick((r) => r.totalDecodedImgMB)), 2),
        decodedDomImgMBMedian: round(computeMedian(pick((r) => r.decodedDomImgMB)), 2),
        bg1DecodedMBMedian: round(computeMedian(pick((r) => r.bg1DecodedMB)), 2),
        inChatIframeActiveMedian: round(computeMedian(pick((r) => r.inChatIframeActive)), 2),
        inChatIframeActiveP95: round(computeP95(pick((r) => r.inChatIframeActive)), 2),
        inChatIframeActiveMax: Math.max(...pick((r) => r.inChatIframeActive)),
        outsideThIframesLiveMin: Math.min(...pick((r) => r.outsideThIframesLive)),
        domNodesMedian: Math.round(computeMedian(pick((r) => r.domNodes))),
        domNodesP95: Math.round(computeP95(pick((r) => r.domNodes))),
        domNodesMax: Math.max(...pick((r) => r.domNodes)),
        dehydratedMesMedian: Math.round(computeMedian(pick((r) => r.dehydratedMesCount))),
        dehydratedMesMin: Math.min(...pick((r) => r.dehydratedMesCount)),
        activeBlurTargetsMedian: Math.round(computeMedian(pick((r) => r.activeBlurTargetsCount))),
        scrollFpsMedian: Math.round(computeMedian(pick((r) => r.scrollFpsMedian))),
        scrollFpsMin: Math.min(...pick((r) => r.scrollFpsMedian)),
        scrollFrameMsMedian: round(computeMedian(pick((r) => r.scrollFrameMsMedian)), 2),
        scrollFrameMsP95: round(computeP95(pick((r) => r.scrollFrameMsP95)), 2),
    };
}

/**
 * Main entrypoint for the automated v14.1 CDP mobile 3x A/B benchmark.
 * @returns {Promise<void>}
 */
async function main() {
    const opts = parseArgs(process.argv);
    const launchHeadlessBrowser = await loadCdpLauncher();
    const chatFixture = buildCanonicalChatFixture();
    const expectedSettingsSha = sha256Hex(JSON.stringify(chatFixture.pcSettings.settingsJson));
    const expectedBgSettingsSha = sha256Hex(JSON.stringify(chatFixture.pcSettings.backgroundSettings));

    const sandbox = await buildBenchSandbox(opts.stDir);
    /** @type {Awaited<ReturnType<typeof startBenchHttpServer>> | null} */
    let server = null;

    try {
        server = await startBenchHttpServer(sandbox, chatFixture);

        /** @type {Array<Awaited<ReturnType<typeof runSingleBrowserTrial>>>} */
        const runsA = [];
        /** @type {Array<Awaited<ReturnType<typeof runSingleBrowserTrial>>>} */
        const runsB = [];
        /** @type {Array<{ trial: number, order: string, promptParitySha256Match: boolean, transferReductionPct: number, decodedImgReductionPct: number }>} */
        const trialPairs = [];

        console.log(`Running ${opts.trials} alternating CDP mobile @3x (${VIEWPORT_MOBILE_3X.width}x${VIEWPORT_MOBILE_3X.height} DPR=${VIEWPORT_MOBILE_3X.deviceScaleFactor}) A/B trials...`);

        for (let t = 0; t < opts.trials; t++) {
            const order = /** @type {Array<'A' | 'B'>} */ (t % 2 === 0 ? ['A', 'B'] : ['B', 'A']);
            /** @type {Record<'A' | 'B', Awaited<ReturnType<typeof runSingleBrowserTrial>> | null>} */
            const pair = { A: null, B: null };

            for (const variant of order) {
                const run = await runSingleBrowserTrial({
                    launchHeadlessBrowser,
                    port: server.port,
                    variant,
                    trialIdx: t,
                    resetTransfer: server.resetTransfer,
                    getTransferSnapshot: server.getTransferSnapshot,
                    expectedSettingsSha,
                    expectedBgSettingsSha,
                    canonicalJsonlSha256: chatFixture.canonicalJsonlSha256,
                });
                pair[variant] = run;
                if (variant === 'A') runsA.push(run);
                else runsB.push(run);
            }

            const a = /** @type {Awaited<ReturnType<typeof runSingleBrowserTrial>>} */ (pair.A);
            const b = /** @type {Awaited<ReturnType<typeof runSingleBrowserTrial>>} */ (pair.B);
            const transferReductionPct = a.transfer.totalTransferBytes > 0
                ? round(((a.transfer.totalTransferBytes - b.transfer.totalTransferBytes) / a.transfer.totalTransferBytes) * 100, 2)
                : 0;
            const decodedImgReductionPct = a.totalDecodedImgMB > 0
                ? round(((a.totalDecodedImgMB - b.totalDecodedImgMB) / a.totalDecodedImgMB) * 100, 2)
                : 0;
            const promptMatch = a.promptSha256 === b.promptSha256;
            trialPairs.push({
                trial: t + 1,
                order: order.join('->'),
                promptParitySha256Match: promptMatch,
                transferReductionPct,
                decodedImgReductionPct,
            });
            console.log(
                `  Trial ${t + 1}/${opts.trials} (${order.join('->')}): `
                + `transfer ${(a.transfer.totalTransferBytes / 1024).toFixed(0)}KB -> ${(b.transfer.totalTransferBytes / 1024).toFixed(0)}KB (-${transferReductionPct}%) | `
                + `decodedImg ${a.totalDecodedImgMB}MB -> ${b.totalDecodedImgMB}MB (-${decodedImgReductionPct}%) | `
                + `iframes ${a.inChatIframeActive} -> ${b.inChatIframeActive} | `
                + `DOM ${a.domNodes} -> ${b.domNodes} (dehyd=${b.dehydratedMesCount})`,
            );
        }

        const healthRes = await fetch(`http://127.0.0.1:${server.port}/api/plugins/st-lagfix-server/health`);
        const healthJson = await healthRes.json();

        const summaryA = summarizeVariant(runsA);
        const summaryB = summarizeVariant(runsB);
        const transferReductionPct = summaryA.transferBytesMedian > 0
            ? round(((summaryA.transferBytesMedian - summaryB.transferBytesMedian) / summaryA.transferBytesMedian) * 100, 2)
            : 0;
        const decodedImgReductionPct = summaryA.decodedImgMBMedian > 0
            ? round(((summaryA.decodedImgMBMedian - summaryB.decodedImgMBMedian) / summaryA.decodedImgMBMedian) * 100, 2)
            : 0;

        const allRuns = [...runsA, ...runsB];
        const promptParitySha256Match = trialPairs.every((p) => p.promptParitySha256Match);
        const chatSaveLossless = allRuns.every((r) => r.chatSaveLossless);
        const pcSettingsUntouched = allRuns.every((r) => r.pcSettingsUntouched);
        const saveSafetyAuditPass = Boolean(
            sandbox.saveSafetyAudit.ok
            && sandbox.saveSafetyAudit.status === 'pass'
            && sandbox.saveSafetyAudit.passedCount === GATES.expectedSaveSafetyPassed
            && sandbox.saveSafetyAudit.totalCount === GATES.expectedSaveSafetyTotal,
        );
        const zeroFatalBrowserErrors = allRuns.every(
            (r) => r.fatalEvents.jsExceptions === 0 && r.fatalEvents.httpErrors === 0 && r.fatalEvents.loadFailures === 0,
        );
        const perfMemoryHiddenAll = allRuns.every((r) => r.perfMemoryHidden);
        const outsideThIntact = runsB.every((r) => r.outsideThIframesLive === OUTSIDE_TH_IFRAME_IDS.length);

        const gateChecks = {
            transferReductionPass: transferReductionPct >= GATES.minTransferReductionPct,
            decodedImgReductionPass: decodedImgReductionPct >= GATES.minDecodedImgReductionPct,
            inChatIframeCapPass: summaryB.inChatIframeActiveMax <= GATES.maxActiveInChatIframes && outsideThIntact,
            domBudgetAndDehydrationPass: summaryB.domNodesMax <= GATES.maxDomNodes && summaryB.dehydratedMesMin > 0 && perfMemoryHiddenAll,
            promptParitySha256Match,
            chatSaveLossless,
            pcSettingsUntouched,
            saveSafetyAuditPass,
            zeroFatalBrowserErrors,
        };
        const abGatePass = Object.values(gateChecks).every(Boolean);

        const report = {
            benchmark: 'ST-LagFix v14.1.0 Mobile @3x CDP A/B',
            nodeVersion: process.version,
            viewport: VIEWPORT_MOBILE_3X,
            trials: opts.trials,
            jimpEncoder: sandbox.getJimpSource(),
            fixture: {
                cards: CARD_COUNT,
                chatTurns: CHAT_TURN_COUNT,
                chatImages: CHAT_IMAGE_TURNS.length,
                inlineBase64Images: chatFixture.base64Count,
                inChatIframes: IFRAME_WIDGET_TURNS.length,
                outsideThIframes: OUTSIDE_TH_IFRAME_IDS.length,
                bg4kBytes: sandbox.bg4kBuf.length,
            },
            summary: {
                A_v14_0_6_baseline: summaryA,
                B_v14_1_0_thin_client: summaryB,
                deltas: {
                    transferReductionPct,
                    decodedImgReductionPct,
                    domReductionPct: summaryA.domNodesMedian > 0
                        ? round(((summaryA.domNodesMedian - summaryB.domNodesMedian) / summaryA.domNodesMedian) * 100, 2)
                        : 0,
                },
            },
            imgProxyHealthStats: healthJson?.imgProxyStats || null,
            saveSafetyAudit: {
                ok: sandbox.saveSafetyAudit.ok,
                status: sandbox.saveSafetyAudit.status,
                passedCount: sandbox.saveSafetyAudit.passedCount,
                totalCount: sandbox.saveSafetyAudit.totalCount,
            },
            gates: gateChecks,
            browserErrorSamples: allRuns
                .filter((r) => r.fatalEvents.jsExceptions > 0 || r.fatalEvents.httpErrors > 0 || r.fatalEvents.loadFailures > 0)
                .map((r) => ({
                    variant: r.variant,
                    trialIdx: r.trialIdx,
                    jsExceptions: r.fatalEvents.jsExceptions,
                    httpErrors: r.fatalEvents.httpErrors,
                    loadFailures: r.fatalEvents.loadFailures,
                    details: r.fatalEvents.details,
                })),
            AB_GATE_PASS: abGatePass,
            trialPairs,
        };

        console.log('\n=== ST-LagFix v14.1.0 Mobile @3x A/B Summary ===');
        console.log(`Viewport: ${VIEWPORT_MOBILE_3X.width}x${VIEWPORT_MOBILE_3X.height} @${VIEWPORT_MOBILE_3X.deviceScaleFactor}x mobile | Trials: ${opts.trials} alternating | Encoder: ${report.jimpEncoder}`);
        console.log(`1. Boot + Media Transfer: A=${(summaryA.transferBytesMedian / 1024).toFixed(1)} KB (P95 ${(summaryA.transferBytesP95 / 1024).toFixed(1)} KB) -> B=${(summaryB.transferBytesMedian / 1024).toFixed(1)} KB (P95 ${(summaryB.transferBytesP95 / 1024).toFixed(1)} KB) | -${transferReductionPct}% (gate >= ${GATES.minTransferReductionPct}%)`);
        console.log(`   Breakdown median: chars/all ${(summaryA.charsAllBytesMedian / 1024).toFixed(1)}->${(summaryB.charsAllBytesMedian / 1024).toFixed(1)} KB | #bg1 ${(summaryA.bg1BytesMedian / 1024).toFixed(1)}->${(summaryB.bg1BytesMedian / 1024).toFixed(1)} KB | chatImgs ${(summaryA.chatImgBytesMedian / 1024).toFixed(1)}->${(summaryB.chatImgBytesMedian / 1024).toFixed(1)} KB`);
        console.log(`2. decodedImgMB (DOM + #bg1): A=${summaryA.decodedImgMBMedian} MB (P95 ${summaryA.decodedImgMBP95} MB) -> B=${summaryB.decodedImgMBMedian} MB (P95 ${summaryB.decodedImgMBP95} MB) | -${decodedImgReductionPct}% (gate >= ${GATES.minDecodedImgReductionPct}%)`);
        console.log(`3. Active in-chat iframes: A=${summaryA.inChatIframeActiveMedian} (P95 ${summaryA.inChatIframeActiveP95}) -> B=${summaryB.inChatIframeActiveMedian} (max ${summaryB.inChatIframeActiveMax}, gate <= ${GATES.maxActiveInChatIframes}) | outside TH-script--* live=${summaryB.outsideThIframesLiveMin}/${OUTSIDE_TH_IFRAME_IDS.length}`);
        console.log(`4. DOM nodes & dehydration: A=${summaryA.domNodesMedian} (dehyd=${summaryA.dehydratedMesMedian}) -> B=${summaryB.domNodesMedian} (P95 ${summaryB.domNodesP95}, gate <= ${GATES.maxDomNodes}; dehyd=${summaryB.dehydratedMesMedian})`);
        console.log(`5. 50-turn scroll FPS / P95 frame: A=${summaryA.scrollFpsMedian} FPS (P95 ${summaryA.scrollFrameMsP95} ms) -> B=${summaryB.scrollFpsMedian} FPS (P95 ${summaryB.scrollFrameMsP95} ms) | activeBlurTargets A=${summaryA.activeBlurTargetsMedian} -> B=${summaryB.activeBlurTargetsMedian}`);
        console.log(`6. Hard Safety & Parity Gates: promptParitySha256Match=${promptParitySha256Match} | chatSaveLossless=${chatSaveLossless} | pcSettingsUntouched=${pcSettingsUntouched} | saveSafetyAuditPass=${saveSafetyAuditPass} (${sandbox.saveSafetyAudit.passedCount}/${sandbox.saveSafetyAudit.totalCount}) | zeroFatalBrowserErrors=${zeroFatalBrowserErrors}`);
        console.log(`AB_GATE_PASS=${abGatePass}`);

        if (opts.json) {
            fs.writeFileSync(opts.json, JSON.stringify(report, null, 2), 'utf8');
            console.log(`Saved JSON report to: ${opts.json}`);
        }

        if (!abGatePass) {
            console.error('A/B gate failure details:', JSON.stringify({ gateChecks, browserErrorSamples: report.browserErrorSamples }, null, 2));
            process.exitCode = 1;
        }
    } finally {
        if (server) await server.close();
        try {
            fs.rmSync(sandbox.tmpRoot, { recursive: true, force: true, maxRetries: 3, retryDelay: 150 });
        } catch {}
    }
}

main().catch((err) => {
    console.error(err);
    process.exit(1);
});

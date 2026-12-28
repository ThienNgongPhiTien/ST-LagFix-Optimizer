#!/usr/bin/env node
// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
/*
 * Playwright WebKit 11-Gate A/B Benchmark & Dual-Context PC-Parity E2E Harness
 * for ST-LagFix Optimizer v15.0.0 Lite Companion.
 *
 * Mounts real shipped modules together over an ephemeral hermetic 127.0.0.1:0 server:
 *   - templates/st-companion-relay.mjs (createCompanionRelay)
 *   - templates/st-lite-companion-ui.mjs (renderLiteCompanionPage, getLiteCompanionAssetBytes)
 *   - extensions/ST-SpeedBoost/companion-host.js (createCompanionHost in a real PC browser context)
 *
 * Usage:
 *   node scripts/bench-v15.0-lite-companion.mjs --require-webkit --trials=3
 *   node scripts/bench-v15.0-lite-companion.mjs --json=bench-v15.0.json
 *   node scripts/bench-v15.0-lite-companion.mjs --no-webkit
 */
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath, pathToFileURL } from 'node:url';
import zlib from 'node:zlib';
import { createCompanionRelay } from '../templates/st-companion-relay.mjs';
import {
    getLiteCompanionAssetBytes,
    LITE_UI_MAX_BYTES,
    renderLiteCompanionPage,
} from '../templates/st-lite-companion-ui.mjs';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EXT_DIR = path.join(ROOT_DIR, 'extensions', 'ST-SpeedBoost');
const API_PREFIX = '/api/plugins/st-lagfix-server';
const EXT_URL_PREFIX = '/scripts/extensions/third-party/ST-SpeedBoost/';
const NOOP = () => {};

const UA_MOBILE_WEBKIT = 'Mozilla/5.0 (Mobile; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';

const WEBKIT_MOBILE_PROFILE = Object.freeze({
    id: 'webkit-mobile-428x926-3x',
    label: 'Playwright WebKit Mobile (428x926 @3x)',
    engine: 'playwright-webkit',
    width: 428,
    height: 926,
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
    userAgent: UA_MOBILE_WEBKIT,
});

const PC_HOST_PROFILE = Object.freeze({
    width: 1280,
    height: 800,
    deviceScaleFactor: 1,
    isMobile: false,
    hasTouch: false,
});

/**
 * @typedef {{
 *   id: string,
 *   name: string,
 *   passed: boolean,
 *   detail: string,
 *   armA?: Record<string, any>,
 *   armB?: Record<string, any>,
 * }} GateResult
 */

/**
 * @param {string[]} argv
 * @returns {{ trials: number, jsonPath: string, requireWebKit: boolean, skipWebKit: boolean }}
 */
function parseArgs(argv) {
    let trials = 3;
    let jsonPath = '';
    let requireWebKit = false;
    let skipWebKit = false;
    for (const arg of argv.slice(2)) {
        if (arg.startsWith('--trials=')) {
            const parsed = Number.parseInt(arg.slice('--trials='.length), 10);
            if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 20) {
                trials = parsed;
            }
        } else if (arg.startsWith('--json=')) {
            jsonPath = path.resolve(arg.slice('--json='.length));
        } else if (arg === '--require-webkit') {
            requireWebKit = true;
        } else if (arg === '--no-webkit') {
            skipWebKit = true;
        }
    }
    return { trials, jsonPath, requireWebKit, skipWebKit };
}

/**
 * @param {number} ms
 * @returns {Promise<void>}
 */
function delay(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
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
 * @param {number[]} values
 * @returns {number}
 */
function median(values) {
    if (!values.length) return 0;
    const sorted = values.toSorted((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * @param {number[]} values
 * @param {number} p
 * @returns {number}
 */
function percentile(values, p) {
    if (!values.length) return 0;
    const sorted = values.toSorted((a, b) => a - b);
    const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
    return sorted[idx];
}

/**
 * @param {string} raw
 * @returns {string}
 */
function escapeHtml(raw) {
    return String(raw)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

/**
 * @param {number} width
 * @param {number} height
 * @param {boolean} highEntropy
 * @param {number} seed
 * @returns {Buffer}
 */
function createSyntheticPng(width, height, highEntropy = false, seed = 1) {
    const crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) {
            c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
        }
        crcTable[n] = c >>> 0;
    }

    /**
     * @param {Buffer} buf
     * @returns {number}
     */
    const crc32 = (buf) => {
        let c = 0xffffffff;
        for (let i = 0; i < buf.length; i++) {
            c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
        }
        return (c ^ 0xffffffff) >>> 0;
    };

    /**
     * @param {string} type
     * @param {Buffer} data
     * @returns {Buffer}
     */
    const makeChunk = (type, data) => {
        const lenBuf = Buffer.alloc(4);
        lenBuf.writeUInt32BE(data.length, 0);
        const typeBuf = Buffer.from(type, 'ascii');
        const crcBuf = Buffer.alloc(4);
        crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
        return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
    };

    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(width, 0);
    ihdr.writeUInt32BE(height, 4);
    ihdr[8] = 8;
    ihdr[9] = 2;
    ihdr[10] = 0;
    ihdr[11] = 0;
    ihdr[12] = 0;

    const stride = width * 3 + 1;
    const raw = Buffer.alloc(stride * height);
    let prng = (seed * 2654435761) >>> 0;
    const baseR = (seed * 53) & 0xff;
    const baseG = (seed * 97 + 40) & 0xff;
    const baseB = (seed * 131 + 80) & 0xff;

    for (let y = 0; y < height; y++) {
        const rowOff = y * stride;
        raw[rowOff] = 0;
        if (!highEntropy) {
            for (let x = 0; x < width; x++) {
                const p = rowOff + 1 + x * 3;
                raw[p] = baseR;
                raw[p + 1] = baseG;
                raw[p + 2] = baseB;
            }
        } else {
            for (let x = 0; x < width; x++) {
                prng = (Math.imul(prng, 1664525) + 1013904223) >>> 0;
                const p = rowOff + 1 + x * 3;
                raw[p] = (prng >>> 16) & 0xff;
                raw[p + 1] = (prng >>> 8) & 0xff;
                raw[p + 2] = prng & 0xff;
            }
        }
    }

    const compressed = zlib.deflateSync(raw, { level: highEntropy ? 1 : 6 });
    const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    return Buffer.concat([
        sig,
        makeChunk('IHDR', ihdr),
        makeChunk('IDAT', compressed),
        makeChunk('IEND', Buffer.alloc(0)),
    ]);
}

/**
 * Resolves the module entry file for a candidate playwright / playwright-core package directory.
 * @param {string} pkgDir
 * @returns {string | null}
 */
function resolvePackageEntry(pkgDir) {
    try {
        if (!fs.existsSync(pkgDir)) return null;
        const stat = fs.statSync(pkgDir);
        if (stat.isFile()) return pkgDir;
        const pkgJsonPath = path.join(pkgDir, 'package.json');
        if (fs.existsSync(pkgJsonPath)) {
            const pkg = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8'));
            const mainField = typeof pkg?.main === 'string' ? pkg.main : 'index.js';
            const entry = path.resolve(pkgDir, mainField);
            if (fs.existsSync(entry)) return entry;
        }
        for (const fallback of ['index.mjs', 'index.js']) {
            const entry = path.join(pkgDir, fallback);
            if (fs.existsSync(entry)) return entry;
        }
    } catch {}
    return null;
}

/**
 * Searches standard Playwright browser cache roots for an installed WebKit executable.
 * @returns {{ executablePath: string, browserTag: string } | null}
 */
function findInstalledWebKitBinary() {
    /** @type {string[]} */
    const browserRoots = [];
    if (process.env.PLAYWRIGHT_BROWSERS_PATH) {
        browserRoots.push(path.resolve(process.env.PLAYWRIGHT_BROWSERS_PATH));
    }
    if (process.env.LOCALAPPDATA) {
        browserRoots.push(path.join(process.env.LOCALAPPDATA, 'ms-playwright'));
    }
    const home = os.homedir();
    if (home) {
        browserRoots.push(path.join(home, 'AppData', 'Local', 'ms-playwright'));
        browserRoots.push(path.join(home, '.cache', 'ms-playwright'));
        browserRoots.push(path.join(home, 'Library', 'Caches', 'ms-playwright'));
    }

    /** @type {Array<{ dirName: string, exePath: string, rev: number }>} */
    const found = [];
    const seen = new Set();
    for (const root of browserRoots) {
        const norm = path.resolve(root);
        if (seen.has(norm) || !fs.existsSync(norm)) continue;
        seen.add(norm);
        /** @type {string[]} */
        let entries = [];
        try { entries = fs.readdirSync(norm); } catch { continue; }
        for (const name of entries) {
            const m = name.match(/^webkit-(\d+)$/);
            if (!m) continue;
            const rev = Number.parseInt(m[1], 10);
            const candidates = process.platform === 'win32'
                ? [path.join(norm, name, 'Playwright.exe')]
                : [
                    path.join(norm, name, 'pw_run.sh'),
                    path.join(norm, name, 'minibrowser-gtk', 'MiniBrowser'),
                    path.join(norm, name, 'Playwright.app', 'Contents', 'MacOS', 'Playwright'),
                ];
            for (const c of candidates) {
                if (fs.existsSync(c)) {
                    found.push({ dirName: name, exePath: c, rev });
                    break;
                }
            }
        }
    }
    if (found.length === 0) return null;
    const sorted = found.toSorted((a, b) => b.rev - a.rev);
    return { executablePath: sorted[0].exePath, browserTag: sorted[0].dirName };
}

/**
 * Extracts a privacy-safe WebKit revision tag (e.g. "webkit-2413") from an executable path.
 * @param {string} exePath
 * @returns {string}
 */
function extractWebKitTag(exePath) {
    const m = String(exePath || '').match(/webkit-\d+/i);
    return m ? m[0].toLowerCase() : 'webkit';
}

/**
 * Auto-discovers a local Playwright / playwright-core module with an installed WebKit binary
 * without requiring package.json dependencies or hardcoding personal paths.
 * @returns {Promise<{
 *   webkit: any,
 *   executablePath: string | null,
 *   sourceLabel: string,
 *   browserTag: string,
 *   skipReason: string | null,
 * }>}
 */
async function discoverPlaywrightWebKit() {
    /** @type {Array<{ dir: string, sourceLabel: string }>} */
    const candidates = [];
    const seenDirs = new Set();
    const pushCandidate = (/** @type {string} */ rawDir, /** @type {string} */ sourceLabel) => {
        if (!rawDir) return;
        const resolved = path.resolve(rawDir);
        if (seenDirs.has(resolved)) return;
        seenDirs.add(resolved);
        candidates.push({ dir: resolved, sourceLabel });
    };

    if (process.env.PLAYWRIGHT_MODULE_PATH) {
        pushCandidate(process.env.PLAYWRIGHT_MODULE_PATH, 'env:PLAYWRIGHT_MODULE_PATH');
    }

    for (const pkgName of ['playwright-core', 'playwright']) {
        pushCandidate(path.join(ROOT_DIR, 'node_modules', pkgName), `local:${pkgName}`);
    }

    const nodePathEnv = process.env.NODE_PATH || '';
    for (const dir of nodePathEnv.split(path.delimiter)) {
        if (!dir) continue;
        for (const pkgName of ['playwright-core', 'playwright']) {
            pushCandidate(path.join(dir, pkgName), `node-path:${pkgName}`);
        }
    }

    /** @type {string[]} */
    const globalRoots = [];
    try {
        const npmBin = process.platform === 'win32' ? 'npm.cmd' : 'npm';
        const res = process.platform === 'win32'
            ? spawnSync(process.env.ComSpec || 'cmd.exe', ['/d', '/c', npmBin, 'root', '-g'], { encoding: 'utf8', timeout: 5000, windowsHide: true })
            : spawnSync(npmBin, ['root', '-g'], { encoding: 'utf8', timeout: 5000 });
        const out = String(res.stdout || '').trim();
        if (res.status === 0 && out) globalRoots.push(out);
    } catch {}
    if (process.env.APPDATA) {
        globalRoots.push(path.join(process.env.APPDATA, 'npm', 'node_modules'));
    }
    const home = os.homedir();
    if (home) {
        globalRoots.push(path.join(home, '.npm-global', 'lib', 'node_modules'));
    }
    for (const gRoot of globalRoots) {
        for (const pkgName of ['playwright-core', 'playwright']) {
            pushCandidate(path.join(gRoot, pkgName), `global:${pkgName}`);
        }
    }

    /** @type {string[]} */
    const npxRoots = [];
    if (process.env.LOCALAPPDATA) {
        npxRoots.push(path.join(process.env.LOCALAPPDATA, 'npm-cache', '_npx'));
    }
    if (home) {
        npxRoots.push(path.join(home, 'AppData', 'Local', 'npm-cache', '_npx'));
        npxRoots.push(path.join(home, '.npm', '_npx'));
    }
    const seenNpx = new Set();
    for (const npxRoot of npxRoots) {
        const norm = path.resolve(npxRoot);
        if (seenNpx.has(norm) || !fs.existsSync(norm)) continue;
        seenNpx.add(norm);
        /** @type {string[]} */
        let subdirs = [];
        try { subdirs = fs.readdirSync(norm); } catch { continue; }
        for (const sub of subdirs) {
            const nm = path.join(norm, sub, 'node_modules');
            for (const pkgName of ['playwright-core', 'playwright']) {
                pushCandidate(path.join(nm, pkgName), `npx-cache:${pkgName}`);
            }
        }
    }

    /** @type {{ webkit: any, sourceLabel: string } | null} */
    let fallbackRuntime = null;

    for (const cand of candidates) {
        const entry = resolvePackageEntry(cand.dir);
        if (!entry) continue;
        try {
            const mod = await import(pathToFileURL(entry).href);
            const webkit = mod?.webkit || mod?.default?.webkit;
            if (typeof webkit?.launch !== 'function') continue;
            if (!fallbackRuntime) {
                fallbackRuntime = { webkit, sourceLabel: cand.sourceLabel };
            }
            const exePath = typeof webkit.executablePath === 'function' ? webkit.executablePath() : '';
            if (exePath && fs.existsSync(exePath)) {
                return {
                    webkit,
                    executablePath: null,
                    sourceLabel: cand.sourceLabel,
                    browserTag: extractWebKitTag(exePath),
                    skipReason: null,
                };
            }
        } catch {}
    }

    if (fallbackRuntime) {
        const binary = findInstalledWebKitBinary();
        if (binary) {
            return {
                webkit: fallbackRuntime.webkit,
                executablePath: binary.executablePath,
                sourceLabel: `${fallbackRuntime.sourceLabel}+cache-bin`,
                browserTag: binary.browserTag,
                skipReason: null,
            };
        }
        return {
            webkit: null,
            executablePath: null,
            sourceLabel: fallbackRuntime.sourceLabel,
            browserTag: 'none',
            skipReason: 'Playwright module found, but no installed WebKit browser binary exists in local cache',
        };
    }

    return {
        webkit: null,
        executablePath: null,
        sourceLabel: 'none',
        browserTag: 'none',
        skipReason: 'No local playwright/playwright-core runtime found (0 npm install environment)',
    };
}

/**
 * Builds the frozen heavy scenario shared identically by Arm A baseline and Arm B PC Host.
 */
function buildHeavyScenarioFixture() {
    const characters = [];
    for (let i = 0; i < 120; i++) {
        const num = String(i + 1).padStart(3, '0');
        characters.push({
            id: i,
            name: `Character ${num}`,
            avatar: `char_${num}.png`,
            tags: [i % 2 === 0 ? 'fantasy' : 'sci-fi', `tier-${(i % 4) + 1}`],
        });
    }

    /** @type {string[]} */
    const largeBase64Uris = [];
    for (let i = 0; i < 4; i++) {
        const pngBuf = createSyntheticPng(112, 112, true, i + 11);
        largeBase64Uris.push(`data:image/png;base64,${pngBuf.toString('base64')}`);
    }

    const mvuStatData = {
        hero: {
            hp: '82/100',
            mp: '64/100',
            stamina: 76,
            affection: 88,
            gold: 1450,
            level: 14,
            location: 'Cảng Sương Mù',
            weather: 'Mưa phùn nhẹ',
            mood: 'Cảnh giác',
            quest: 'Khám phá Tháp Đồng Hồ',
        },
        party: {
            morale: 90,
            supply: '18/20',
            reputation: 'Tin cậy',
            trust: 74,
            fatigue: 22,
            rank: 'Hạng Bạc',
            guild: 'Đoàn Thám Hiểm',
            day: 12,
            time: '19:45',
            zone: 'Khu Phố Cổ',
        },
        world: {
            tension: 45,
            moonPhase: 'Trăng khuyết',
            chapter: 'Chương 4',
            turnCount: 50,
            marketTax: 8,
            dangerLevel: 'Trung bình',
            portalState: 'Ổn định',
            signal: 'Rõ nét',
            season: 'Thu muộn',
            temperature: '18°C',
        },
        inventory: [
            { item: 'Đèn Bão', qty: 1, grade: 'Hiếm' },
            { item: 'Bình Hồi Phục', qty: 4, grade: 'Thường' },
            { item: 'La Bàn Cổ', qty: 1, grade: 'Sử thi' },
        ],
        flags: {
            gateOpened: true,
            mapUnlocked: true,
            cipherSolved: false,
            secretFound: true,
            bridgeRepaired: true,
            beaconLit: false,
            mentorMet: true,
            allianceSigned: true,
            artifactCharged: false,
            checkpointSaved: true,
        },
    };

    const localImgSlots = new Map([
        [32, '/user/images/scene_01.png'],
        [35, '/user/images/scene_02.png'],
        [38, '/user/images/scene_03.png'],
        [41, '/user/images/scene_04.png'],
        [44, '/user/images/scene_05.png'],
        [47, '/user/images/scene_06.png'],
    ]);
    const base64Slots = new Map([
        [33, largeBase64Uris[0]],
        [37, largeBase64Uris[1]],
        [42, largeBase64Uris[2]],
        [46, largeBase64Uris[3]],
    ]);
    const iframeSlots = new Set([31, 33, 35, 37, 39, 41, 43, 45, 47, 48]);
    const tableSlots = new Set([36, 45]);
    const reasoningSlots = new Set([34, 43, 49]);

    const chat = [];
    for (let i = 0; i < 50; i++) {
        const isUser = i % 2 === 0;
        const turnNum = i + 1;
        let html = `<p>Lượt hội thoại <strong>#${turnNum}</strong>: Diễn biến câu chuyện tại Cảng Sương Mù với mô tả chi tiết cho kịch bản kiểm thử.</p>`;

        if (localImgSlots.has(i)) {
            html += `<p><img src="${localImgSlots.get(i)}" alt="Minh họa ${turnNum}" width="320" height="180"></p>`;
        }
        if (base64Slots.has(i)) {
            html += `<p><img src="${base64Slots.get(i)}" alt="Ảnh nhúng ${turnNum}" width="112" height="112"></p>`;
        }
        if (iframeSlots.has(i)) {
            if (i === 48) {
                const interactiveSrcdoc = [
                    '<!doctype html><html><head><style>.qbox{color:rgb(56,189,248);padding:6px}.qbtn{padding:6px 10px}</style></head><body>',
                    '<div class="qbox"><button id="inc" class="qbtn" type="button">Count: 0</button><canvas id="cv" width="40" height="24"></canvas></div>',
                    '<script>var n=0;var b=document.getElementById("inc");if(b){b.addEventListener("click",function(){n+=1;b.textContent="Count: "+n;});}var c=document.getElementById("cv");if(c&&c.getContext){var g=c.getContext("2d");if(g){g.fillStyle="#38bdf8";g.fillRect(0,0,40,24);}}</script>',
                    '</body></html>',
                ].join('');
                const escapedDoc = interactiveSrcdoc.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
                html += `<style>.v151-card-box{color:rgb(255,215,0);}</style><div class="v151-card-box">GoldBox</div><iframe title="Quest Mini Panel" srcdoc="${escapedDoc}" width="240" height="80"></iframe>`;
            } else {
                html += `<iframe srcdoc="<!doctype html><style>@keyframes spin{to{transform:rotate(360deg)}}.b{width:20px;height:20px;background:#38bdf8;animation:spin 1s linear infinite}</style><div class='b'></div>" width="240" height="48"></iframe>`;
            }
        }
        if (tableSlots.has(i)) {
            html += `<table><thead><tr><th>Chỉ số</th><th>Giá trị</th><th>Trạng thái</th></tr></thead><tbody><tr><td>HP</td><td>82/100</td><td>Tốt</td></tr><tr><td>MP</td><td>64/100</td><td>Ổn định</td></tr></tbody></table>`;
        }
        if (i === 49) {
            html += `<div class="story-choices"><button type="button" data-choice="1">Tiến vào tháp</button><button type="button" data-choice="2">Quan sát xung quanh</button></div>`;
        }

        const extra = {};
        if (reasoningSlots.has(i)) {
            extra.reasoning = `Phân tích nội tâm lượt #${turnNum}: cân nhắc hướng đi tiếp theo và cập nhật trạng thái nhân vật.`;
        }

        const swipes = isUser
            ? [html]
            : [
                html,
                `<p>Biến thể phản hồi #2 cho lượt ${turnNum}: nhân vật chọn lối đi bí mật ven cảng.</p>`,
                `<p>Biến thể phản hồi #3 cho lượt ${turnNum}: dừng chân hỏi thăm người gác đèn.</p>`,
            ];

        /** @type {Record<string, any>} */
        const msg = {
            name: isUser ? 'Người chơi' : 'Character 001',
            is_user: isUser,
            is_system: false,
            send_date: `2026-01-01 20:${String(i % 60).padStart(2, '0')}`,
            mes: html,
            swipes,
            swipe_id: 0,
            extra,
        };
        if (i === 49) {
            msg.variables = [{ stat_data: structuredClone(mvuStatData) }];
        }
        chat.push(msg);
    }

    const quickReplies = [
        { label: 'Tiếp tục', title: 'Tiếp tục diễn biến' },
        { label: 'Quan sát', title: 'Quan sát hiện trường' },
        { label: 'Kiểm tra túi', title: 'Xem vật phẩm' },
        { label: 'Hỏi thăm', title: 'Hỏi thăm NPC' },
        { label: 'Nghỉ ngơi', title: 'Hồi phục thể lực' },
        { label: 'Di chuyển', title: 'Rời khỏi khu vực' },
    ];

    return {
        characters,
        chat,
        quickReplies,
        mvuStatData,
    };
}

/**
 * Builds the Arm A heavy baseline HTML page simulating a full SillyTavern mobile session.
 * @param {ReturnType<typeof buildHeavyScenarioFixture>} scenario
 * @returns {string}
 */
function buildHeavyBaselineHtml(scenario) {
    const charCardsHtml = scenario.characters.map((ch) => (
        `<div class="char-card" data-cid="${ch.id}"><img src="/characters/${escapeHtml(ch.avatar)}" width="48" height="48" alt=""><div class="char-meta"><strong>${escapeHtml(ch.name)}</strong><span>${escapeHtml(ch.tags.join(', '))}</span></div></div>`
    )).join('');

    const messagesHtml = scenario.chat.map((msg, idx) => {
        const reasonBlock = msg.extra?.reasoning
            ? `<details class="mes-reasoning"><summary>Reasoning</summary><p>${escapeHtml(msg.extra.reasoning)}</p></details>`
            : '';
        return `<article class="mes" mesid="${idx}"><header><strong>${escapeHtml(msg.name)}</strong><span>${escapeHtml(msg.send_date)}</span></header>${reasonBlock}<div class="mes_text">${msg.mes}</div></article>`;
    }).join('');

    const qrHtml = scenario.quickReplies.map((qr) => (
        `<button type="button" class="qr--button">${escapeHtml(qr.label)}</button>`
    )).join('');

    const mvuRowsHtml = Object.entries(scenario.mvuStatData).map(([section, obj]) => {
        const body = typeof obj === 'object' && obj !== null
            ? Object.entries(obj).map(([k, v]) => `<div class="mvu-kv"><span>${escapeHtml(k)}</span><span>${escapeHtml(typeof v === 'object' ? JSON.stringify(v) : String(v))}</span></div>`).join('')
            : '';
        return `<section class="mvu-sec"><h4>${escapeHtml(section)}</h4>${body}</section>`;
    }).join('');

    return `<!doctype html>
<html lang="vi">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
  <title>Arm A — Full ST Heavy Mobile Baseline</title>
  <style>
    * { box-sizing: border-box; }
    html, body { margin: 0; padding: 0; height: 100%; background: #0d1320; color: #e2e8f0; font-family: system-ui, -apple-system, sans-serif; font-size: 14px; overflow: hidden; }
    .app { display: flex; flex-direction: column; height: 100dvh; }
    .topbar { height: 48px; padding: 0 12px; display: flex; align-items: center; justify-content: space-between; background: rgba(17, 24, 39, 0.78); backdrop-filter: blur(12px); -webkit-backdrop-filter: blur(12px); border-bottom: 1px solid #24344d; }
    .layout { flex: 1; min-height: 0; display: flex; overflow: hidden; }
    .sidebar { width: 110px; overflow-y: auto; border-right: 1px solid #24344d; padding: 6px; background: rgba(15, 23, 42, 0.72); backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px); }
    .char-card { display: flex; align-items: center; gap: 6px; padding: 4px; margin-bottom: 6px; border: 1px solid #1e293b; border-radius: 8px; }
    .char-meta { display: flex; flex-direction: column; font-size: 11px; overflow: hidden; }
    .main-col { flex: 1; min-width: 0; display: flex; flex-direction: column; }
    #chat { flex: 1; min-height: 0; overflow-y: auto; padding: 10px; }
    .mes { margin-bottom: 10px; padding: 10px; border: 1px solid #24344d; border-radius: 10px; background: rgba(20, 30, 48, 0.85); backdrop-filter: blur(6px); -webkit-backdrop-filter: blur(6px); }
    .mes img { max-width: 100%; height: auto; display: block; }
    .mvu-panel { max-height: 110px; overflow-y: auto; padding: 6px 10px; border-top: 1px solid #24344d; background: rgba(12, 18, 30, 0.85); backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px); font-size: 12px; }
    .mvu-kv { display: flex; justify-content: space-between; gap: 8px; }
    #qr--bar { display: flex; gap: 6px; overflow-x: auto; padding: 6px 10px; border-top: 1px solid #24344d; }
    .qr--button { padding: 4px 10px; font-size: 12px; border-radius: 8px; border: 1px solid #334155; background: #1e293b; color: #e2e8f0; }
    .composer { display: flex; gap: 8px; padding: 8px; border-top: 1px solid #24344d; background: #111827; }
    #send_textarea { flex: 1; height: 36px; font-size: 14px; background: #0b111c; color: #e2e8f0; border: 1px solid #334155; border-radius: 8px; padding: 6px; }
  </style>
</head>
<body>
  <div class="app">
    <header class="topbar"><strong>Full ST Heavy Baseline</strong><span id="bg_tick">0</span></header>
    <div class="layout">
      <aside class="sidebar">${charCardsHtml}</aside>
      <div class="main-col">
        <section id="chat">${messagesHtml}</section>
        <aside class="mvu-panel">${mvuRowsHtml}</aside>
      </div>
    </div>
    <div id="qr--bar">${qrHtml}</div>
    <footer class="composer"><textarea id="send_textarea" placeholder="Type..."></textarea><button type="button" id="send_but">Send</button></footer>
  </div>
  <script>
    (function() {
      var ticks = 0;
      var tickEl = document.getElementById('bg_tick');
      setInterval(function() {
        ticks += 1;
        if (tickEl) tickEl.textContent = String(ticks);
      }, 250);
      var chat = document.getElementById('chat');
      if (chat) chat.scrollTop = chat.scrollHeight;
      window.__ARM_A_READY__ = true;
    })();
  </script>
</body>
</html>`;
}

/**
 * Builds the real PC Host Page that loads extensions/ST-SpeedBoost/companion-host.js
 * and wires a live SillyTavern mock context with prompt hashing, hooks, and events.
 * @param {ReturnType<typeof buildHeavyScenarioFixture>} scenario
 * @param {string} csrfToken
 * @returns {string}
 */
function buildPcHostHtml(scenario, csrfToken) {
    const scenarioJson = JSON.stringify(scenario).replace(/</g, '\\u003c');
    const csrfJson = JSON.stringify(csrfToken);

    return `<!doctype html>
<html lang="vi">
<head>
  <meta charset="utf-8">
  <title>PC SillyTavern Host Fixture</title>
  <style>
    :root {
      --SmartThemeBodyColor: rgb(226, 232, 240);
      --SmartThemeEmColor: rgb(168, 183, 206);
      --SmartThemeUnderlineColor: rgb(188, 231, 207);
      --SmartThemeQuoteColor: rgb(225, 138, 36);
      --SmartThemeBlurTintColor: rgba(20, 24, 34, 0.92);
      --SmartThemeChatTintColor: rgba(16, 20, 30, 0.65);
      --SmartThemeBotMesBlurTintColor: rgba(30, 38, 54, 0.86);
      --SmartThemeUserMesBlurTintColor: rgba(22, 30, 44, 0.86);
      --SmartThemeBorderColor: rgba(148, 163, 184, 0.28);
      --mainFontFamily: "Segoe UI", system-ui, sans-serif;
    }
    #bg1 { background-image: url("/backgrounds/tavern_bg.png"); background-size: cover; }
  </style>
</head>
<body class="bubblechat">
  <div id="bg1"></div>
  <div id="chat"></div>
  <div id="qr--bar"></div>
  <button type="button" id="mes_stop" style="display:none;">Stop</button>
  <button type="button" id="option_regenerate">Regenerate</button>

  <script type="module">
    import { createCompanionHost } from '${EXT_URL_PREFIX}companion-host.js';

    const INITIAL_SCENARIO = ${scenarioJson};
    const CSRF_TOKEN = ${csrfJson};

    const listeners = new Map();
    const eventSource = {
      on(ev, fn) {
        if (!listeners.has(ev)) listeners.set(ev, new Set());
        listeners.get(ev).add(fn);
      },
      off(ev, fn) {
        listeners.get(ev)?.delete(fn);
      },
      removeListener(ev, fn) {
        listeners.get(ev)?.delete(fn);
      },
      emit(ev, ...args) {
        const set = listeners.get(ev);
        if (!set) return;
        for (const fn of [...set]) {
          try { fn(...args); } catch {}
        }
      },
    };

    const eventTypes = {
      STREAM_TOKEN_RECEIVED: 'STREAM_TOKEN_RECEIVED',
      MESSAGE_RECEIVED: 'MESSAGE_RECEIVED',
      MESSAGE_SENT: 'MESSAGE_SENT',
      CHARACTER_MESSAGE_RENDERED: 'CHARACTER_MESSAGE_RENDERED',
      USER_MESSAGE_RENDERED: 'USER_MESSAGE_RENDERED',
      MESSAGE_SWIPED: 'MESSAGE_SWIPED',
      MESSAGE_EDITED: 'MESSAGE_EDITED',
      MESSAGE_UPDATED: 'MESSAGE_UPDATED',
      MESSAGE_DELETED: 'MESSAGE_DELETED',
      CHAT_CHANGED: 'CHAT_CHANGED',
      GENERATION_STARTED: 'GENERATION_STARTED',
      GENERATION_STOPPED: 'GENERATION_STOPPED',
      GENERATION_ENDED: 'GENERATION_ENDED',
    };

    let activeCharId = 0;
    let activeChatId = 'chat_char_001_main';
    let generating = false;
    let chat = structuredClone(INITIAL_SCENARIO.chat);
    const characters = structuredClone(INITIAL_SCENARIO.characters);
    const chatMetadata = { variables: { stat_data: structuredClone(INITIAL_SCENARIO.mvuStatData) } };

    const telemetry = {
      sendPayloads: [],
      deleteMessageCalls: [],
      deleteLastMessageCalls: 0,
      saveChatCalls: 0,
      saveChatConditionalCalls: 0,
      swipeCalls: [],
      switchCharCalls: [],
      qrClicks: [],
      choiceClicks: [],
    };

    function renderPcDom() {
      const chatEl = document.getElementById('chat');
      chatEl.replaceChildren();
      const start = Math.max(0, chat.length - 25);
      for (let i = start; i < chat.length; i++) {
        const m = chat[i];
        const art = document.createElement('div');
        art.className = 'mes';
        art.setAttribute('mesid', String(i));
        const txt = document.createElement('div');
        txt.className = 'mes_text';
        txt.innerHTML = String(m.mes || '');
        art.appendChild(txt);
        chatEl.appendChild(art);
      }

      const qrBar = document.getElementById('qr--bar');
      qrBar.replaceChildren();
      for (const qr of INITIAL_SCENARIO.quickReplies) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'qr--button';
        btn.title = qr.title;
        btn.textContent = qr.label;
        btn.addEventListener('click', () => {
          telemetry.qrClicks.push(qr.label);
        });
        qrBar.appendChild(btn);
      }

      const lastChoices = chatEl.querySelectorAll('.mes:last-of-type .mes_text button');
      for (const cBtn of lastChoices) {
        cBtn.addEventListener('click', () => {
          telemetry.choiceClicks.push(cBtn.textContent || '');
        });
      }
    }

    async function sha256Hex(text) {
      const bytes = new TextEncoder().encode(text);
      const digest = await crypto.subtle.digest('SHA-256', bytes);
      return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
    }

    function assemblePromptPayload(inputText) {
      const ch = characters[activeCharId] || characters[0];
      return JSON.stringify({
        system: 'ST-Parity-Prompt-v15',
        character: { id: activeCharId, name: ch.name, tags: ch.tags },
        chatId: activeChatId,
        historyCount: chat.length,
        lastTail: chat.slice(-3).map((m) => ({ name: m.name, is_user: m.is_user, mes: m.mes })),
        mvu: chatMetadata.variables?.stat_data || null,
        userInput: String(inputText),
      });
    }

    const ctx = {
      get chat() { return chat; },
      get characters() { return characters; },
      get characterId() { return activeCharId; },
      get name2() { return characters[activeCharId]?.name || 'Character 001'; },
      get chatId() { return activeChatId; },
      getCurrentChatId() { return activeChatId; },
      chatMetadata,
      eventSource,
      eventTypes,
      isGenerating() { return generating; },
      getRequestHeaders() {
        return { 'X-CSRF-Token': CSRF_TOKEN };
      },
      messageFormatting(text) {
        const str = String(text ?? '');
        return str.startsWith('<') ? str : ('<p>' + str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') + '</p>');
      },
      async saveChat() {
        telemetry.saveChatCalls += 1;
      },
      async saveChatConditional() {
        telemetry.saveChatConditionalCalls += 1;
      },
      chatInput: {
        async send(text) {
          const payload = assemblePromptPayload(text);
          const hash = await sha256Hex(payload);
          telemetry.sendPayloads.push({ text: String(text), hash, len: payload.length });
          chat.push({
            name: 'Người chơi',
            is_user: true,
            is_system: false,
            send_date: '2026-01-01 21:00',
            mes: '<p>' + String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') + '</p>',
            swipes: [String(text)],
            swipe_id: 0,
            extra: {},
          });
          renderPcDom();
          await ctx.saveChatConditional();
          eventSource.emit(eventTypes.MESSAGE_SENT, chat.length - 1);
          eventSource.emit(eventTypes.USER_MESSAGE_RENDERED, chat.length - 1);
        },
      },
      swipe: {
        isAllowed() { return !generating && chat.length > 0 && !chat[chat.length - 1].is_user; },
        async left() {
          const last = chat[chat.length - 1];
          if (!last || !Array.isArray(last.swipes) || last.swipes.length === 0) return;
          last.swipe_id = (last.swipe_id - 1 + last.swipes.length) % last.swipes.length;
          last.mes = last.swipes[last.swipe_id];
          telemetry.swipeCalls.push({ dir: 'left', swipeId: last.swipe_id });
          renderPcDom();
          await ctx.saveChatConditional();
          eventSource.emit(eventTypes.MESSAGE_SWIPED, chat.length - 1);
        },
        async right() {
          const last = chat[chat.length - 1];
          if (!last || !Array.isArray(last.swipes) || last.swipes.length === 0) return;
          last.swipe_id = (last.swipe_id + 1) % last.swipes.length;
          last.mes = last.swipes[last.swipe_id];
          telemetry.swipeCalls.push({ dir: 'right', swipeId: last.swipe_id });
          renderPcDom();
          await ctx.saveChatConditional();
          eventSource.emit(eventTypes.MESSAGE_SWIPED, chat.length - 1);
        },
      },
      async deleteMessage(id, _unused, _force, _ask) {
        telemetry.deleteMessageCalls.push({ id });
        chat.splice(id, 1);
        renderPcDom();
        await ctx.saveChatConditional();
        eventSource.emit(eventTypes.MESSAGE_DELETED, id);
      },
      async deleteLastMessage() {
        telemetry.deleteLastMessageCalls += 1;
        throw new Error('deleteLastMessage must NEVER be called');
      },
      async selectCharacterById(charId) {
        activeCharId = Number(charId);
        activeChatId = 'chat_char_' + String(activeCharId + 1).padStart(3, '0') + '_main';
        telemetry.switchCharCalls.push(activeCharId);
        const targetChar = characters[activeCharId];
        chat = [{
          name: targetChar?.name || 'Character',
          is_user: false,
          is_system: false,
          send_date: '2026-01-01 21:10',
          mes: '<p>Chào mừng sang nhân vật ' + (targetChar?.name || '') + '.</p>',
          swipes: ['<p>Chào mừng sang nhân vật ' + (targetChar?.name || '') + '.</p>'],
          swipe_id: 0,
          extra: {},
          variables: [{ stat_data: structuredClone(INITIAL_SCENARIO.mvuStatData) }],
        }];
        renderPcDom();
        eventSource.emit(eventTypes.CHAT_CHANGED, activeChatId);
      },
      async openCharacterChat(fileName) {
        activeChatId = String(fileName);
        renderPcDom();
        eventSource.emit(eventTypes.CHAT_CHANGED, activeChatId);
      },
      async stopGeneration() {
        generating = false;
        eventSource.emit(eventTypes.GENERATION_STOPPED);
      },
    };

    window.SillyTavern = { getContext: () => ctx };
    renderPcDom();

    const host = createCompanionHost({ streamIntervalMs: 120, graceDisconnectMs: 1000 });
    window.__PC_HOST__ = host;
    window.__PC_CTX__ = ctx;
    window.__PC_TELEMETRY__ = telemetry;

    window.__PC_COMPUTE_DIRECT_SEND_HASH__ = async (text) => sha256Hex(assemblePromptPayload(text));

    window.__PC_START_STREAM__ = () => {
      generating = true;
      chat.push({
        name: characters[activeCharId]?.name || 'Character 001',
        is_user: false,
        is_system: false,
        send_date: '2026-01-01 21:01',
        mes: '<p>Đang khởi tạo...</p>',
        swipes: [
          '<p>Đang trả lời phần 1... phần 2 hoàn chỉnh!</p>',
          '<p>Biến thể swipe thứ hai đã sẵn sàng!</p>',
          '<p>Biến thể swipe thứ ba đã sẵn sàng!</p>',
        ],
        swipe_id: 0,
        extra: {},
        variables: [{ stat_data: structuredClone(chatMetadata.variables.stat_data) }],
      });
      renderPcDom();
      eventSource.emit(eventTypes.GENERATION_STARTED);
      return { mesId: chat.length - 1 };
    };

    window.__PC_EMIT_STREAM_DELTAS__ = async () => {
      chat[chat.length - 1].mes = '<p>Đang trả lời phần 1...</p>';
      renderPcDom();
      eventSource.emit(eventTypes.STREAM_TOKEN_RECEIVED, '<p>Đang trả lời phần 1...</p>');
      await new Promise((r) => setTimeout(r, 170));
      chat[chat.length - 1].mes = '<p>Đang trả lời phần 1... phần 2 hoàn chỉnh!</p>';
      renderPcDom();
      eventSource.emit(eventTypes.STREAM_TOKEN_RECEIVED, '<p>Đang trả lời phần 1... phần 2 hoàn chỉnh!</p>');
      return { mesId: chat.length - 1 };
    };

    window.__PC_FINISH_STREAM__ = () => {
      generating = false;
      eventSource.emit(eventTypes.GENERATION_ENDED);
      eventSource.emit(eventTypes.CHARACTER_MESSAGE_RENDERED, chat.length - 1);
    };

    window.__PC_UPDATE_MVU__ = () => {
      const last = chat[chat.length - 1];
      const nextStat = structuredClone(last?.variables?.[last.swipe_id || 0]?.stat_data || chatMetadata.variables.stat_data);
      nextStat.hero.hp = '95/100';
      nextStat.hero.quest = 'Hoàn thành kiểm thử v15';
      if (last) {
        if (!Array.isArray(last.variables)) last.variables = [{}];
        last.variables[last.swipe_id || 0] = { stat_data: nextStat };
      }
      chatMetadata.variables.stat_data = structuredClone(nextStat);
      eventSource.emit(eventTypes.MESSAGE_UPDATED, chat.length - 1);
    };

    window.__PC_PUSH_RAW_XSS_SNAPSHOT__ = async (xssPayload) => {
      const res = await fetch('${API_PREFIX}/lite-host-state', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': CSRF_TOKEN },
        body: JSON.stringify(xssPayload),
      });
      return { ok: res.ok, status: res.status };
    };

    window.__PC_RESTORE_SCENARIO__ = () => {
      activeCharId = 0;
      activeChatId = 'chat_char_001_main';
      generating = false;
      chat = structuredClone(INITIAL_SCENARIO.chat);
      chatMetadata.variables.stat_data = structuredClone(INITIAL_SCENARIO.mvuStatData);
      renderPcDom();
      eventSource.emit(eventTypes.CHAT_CHANGED, activeChatId);
    };

    window.__PC_HOST_READY__ = true;
  </script>
</body>
</html>`;
}

/**
 * Starts the hermetic 127.0.0.1:0 HTTP server mounting the real Companion Relay,
 * real Lite Companion UI, real PC Companion Host JS, img-proxy, and Arm A baseline.
 * @param {ReturnType<typeof buildHeavyScenarioFixture>} scenario
 */
async function startBenchServer(scenario) {
    const csrfToken = crypto.randomBytes(16).toString('hex');
    const relay = createCompanionRelay({
        isMultiUser: false,
        renderLitePage: renderLiteCompanionPage,
        version: '15.0.0',
    });

    /** @type {Map<string, Function>} */
    const getRoutes = new Map();
    /** @type {Map<string, Function>} */
    const postRoutes = new Map();

    relay.mount({
        get(/** @type {string} */ routePath, /** @type {Function} */ handler) {
            getRoutes.set(routePath, handler);
        },
        post(/** @type {string} */ routePath, /** @type {Function} */ handler) {
            postRoutes.set(routePath, handler);
        },
    });

    const heavyBaselineHtml = buildHeavyBaselineHtml(scenario);
    const pcHostHtml = buildPcHostHtml(scenario, csrfToken);
    const proxyPng = createSyntheticPng(128, 128, false, 7);
    const heavy2kPng = createSyntheticPng(2048, 1024, false, 3);
    const avatarPng = createSyntheticPng(48, 48, false, 5);
    const companionHostSource = fs.readFileSync(path.join(EXT_DIR, 'companion-host.js'), 'utf8');

    /** @type {string[]} */
    const http500Log = [];

    const server = http.createServer((req, res) => {
        const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
        const pathname = reqUrl.pathname;
        const method = String(req.method || 'GET').toUpperCase();

        /** @type {any} */
        const reqEx = req;
        reqEx.query = Object.fromEntries(reqUrl.searchParams.entries());
        reqEx.ip = req.socket?.remoteAddress || '127.0.0.1';
        reqEx.csrfToken = () => csrfToken;

        /** @type {any} */
        const resEx = res;
        resEx.status = (/** @type {number} */ code) => {
            res.statusCode = code;
            if (code >= 500 && code !== 503) {
                http500Log.push(`${code} ${method} ${pathname}`);
            }
            return resEx;
        };
        resEx.json = (/** @type {any} */ obj) => {
            if (!res.headersSent) {
                res.setHeader('Content-Type', 'application/json; charset=utf-8');
            }
            res.end(JSON.stringify(obj));
            return resEx;
        };

        if (pathname === '/csrf-token' && (method === 'GET' || method === 'POST')) {
            resEx.status(200).json({ token: csrfToken });
            return;
        }

        if (pathname === '/favicon.ico') {
            res.writeHead(204);
            res.end();
            return;
        }

        if (pathname === '/heavy-baseline' && method === 'GET') {
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
            res.end(heavyBaselineHtml);
            return;
        }

        if (pathname === '/pc-host' && method === 'GET') {
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
            res.end(pcHostHtml);
            return;
        }

        if (pathname === `${EXT_URL_PREFIX}companion-host.js` && method === 'GET') {
            res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
            res.end(companionHostSource);
            return;
        }

        if (pathname === `${API_PREFIX}/img-proxy` && method === 'GET') {
            res.writeHead(200, {
                'Content-Type': 'image/png',
                'Cache-Control': 'public, max-age=3600',
                'X-Content-Type-Options': 'nosniff',
            });
            res.end(proxyPng);
            return;
        }

        if (pathname.startsWith('/user/images/') && method === 'GET') {
            res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' });
            res.end(heavy2kPng);
            return;
        }

        if (pathname.startsWith('/characters/') && method === 'GET') {
            res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' });
            res.end(avatarPng);
            return;
        }

        if (pathname === '/api/characters/chats' && method === 'POST') {
            resEx.status(200).json([
                { file_name: 'chat_char_001_main.jsonl', chat_items: 50, mes: 'Lượt hội thoại #50' },
                { file_name: 'chat_char_001_alt.jsonl', chat_items: 12, mes: 'Nhánh phụ tại bến cảng' },
            ]);
            return;
        }

        if (pathname.startsWith(`${API_PREFIX}/`)) {
            const subPath = pathname.slice(API_PREFIX.length);
            if (method === 'POST') {
                const incomingCsrf = String(req.headers['x-csrf-token'] || '');
                if (incomingCsrf !== csrfToken) {
                    resEx.status(403).json({ ok: false, error: 'Invalid CSRF token' });
                    return;
                }
            }
            const handler = method === 'GET' ? getRoutes.get(subPath) : (method === 'POST' ? postRoutes.get(subPath) : null);
            if (handler) {
                Promise.resolve(handler(reqEx, resEx)).catch((err) => {
                    http500Log.push(`500 ${method} ${pathname}: ${err?.message || err}`);
                    if (!resEx.writableEnded && !resEx.destroyed) {
                        resEx.status(500).json({ ok: false, error: 'Internal server error' });
                    }
                });
                return;
            }
        }

        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not Found');
    });

    await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', () => resolve(undefined));
    });

    const addr = /** @type {{ port: number }} */ (server.address());
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    return {
        baseUrl,
        csrfToken,
        relay,
        getHttp500Log: () => [...http500Log],
        async close() {
            relay.dispose();
            await new Promise((resolve) => server.close(() => resolve(undefined)));
        },
    };
}

/**
 * Installs an init script that counts active setInterval callbacks and rAF ticks while measuring.
 * @param {any} context
 */
async function installIdleProbeInitScript(context) {
    await context.addInitScript(() => {
        const g = /** @type {any} */ (globalThis);
        const probe = {
            measuring: false,
            intervalTicks: 0,
            rafTicks: 0,
            activeIntervals: 0,
        };
        const ids = new Set();
        const origSetInterval = g.setInterval.bind(g);
        const origClearInterval = g.clearInterval.bind(g);
        const origRaf = g.requestAnimationFrame.bind(g);

        g.setInterval = function patchedSetInterval(fn, ms, ...args) {
            const wrapped = typeof fn === 'function'
                ? (...cbArgs) => {
                    if (probe.measuring) probe.intervalTicks += 1;
                    return fn(...cbArgs);
                }
                : fn;
            const id = origSetInterval(wrapped, ms, ...args);
            ids.add(id);
            probe.activeIntervals = ids.size;
            return id;
        };

        g.clearInterval = function patchedClearInterval(id) {
            ids.delete(id);
            probe.activeIntervals = ids.size;
            return origClearInterval(id);
        };

        g.requestAnimationFrame = function patchedRaf(cb) {
            return origRaf((ts) => {
                if (probe.measuring) probe.rafTicks += 1;
                return cb(ts);
            });
        };

        g.__IDLE_PROBE__ = probe;
    });
}

/**
 * Runs a 20-step rAF-driven smooth scroll sweep on a scrollable selector and measures FPS.
 * @param {any} page
 * @param {string} selector
 * @returns {Promise<{ medianFps: number, minFps: number, maxFrameMs: number, jankFramesOver50ms: number, scrollDeltaPx: number }>}
 */
async function measureScrollSweep(page, selector) {
    return await page.evaluate(async (sel) => {
        const g = /** @type {any} */ (globalThis);
        const container = g.document.querySelector(sel);
        if (!container) {
            return { medianFps: 0, minFps: 0, maxFrameMs: 999, jankFramesOver50ms: 99, scrollDeltaPx: 0 };
        }
        const maxScroll = Math.max(0, container.scrollHeight - container.clientHeight);
        container.scrollTop = 0;

        await new Promise((r) => g.requestAnimationFrame(() => g.requestAnimationFrame(r)));

        const steps = 20;
        const deltas = [];
        let prevTs = g.performance.now();

        for (let i = 1; i <= steps; i++) {
            const ratio = i <= 10 ? (i / 10) : ((20 - i) / 10);
            container.scrollTop = Math.round(maxScroll * ratio);
            const nowTs = await new Promise((resolve) => g.requestAnimationFrame((ts) => resolve(ts)));
            const dt = Math.max(1, nowTs - prevTs);
            deltas.push(dt);
            prevTs = nowTs;
        }

        const sorted = deltas.toSorted((a, b) => a - b);
        const mid = Math.floor(sorted.length / 2);
        const medMs = sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
        const maxFrameMs = sorted[sorted.length - 1] || 0;
        const jankFramesOver50ms = deltas.filter((d) => d > 50).length;
        return {
            medianFps: Math.round((1000 / Math.max(1, medMs)) * 10) / 10,
            minFps: Math.round((1000 / Math.max(1, maxFrameMs)) * 10) / 10,
            maxFrameMs: Math.round(maxFrameMs * 100) / 100,
            jankFramesOver50ms,
            scrollDeltaPx: maxScroll,
        };
    }, selector);
}

/**
 * Audits visual ergonomics on the active view (backdrop-filter, horizontal bleed, 44px touch targets).
 * @param {any} page
 * @param {string} phaseLabel
 */
async function auditVisualErgonomics(page, phaseLabel) {
    return await page.evaluate((phase) => {
        const g = /** @type {any} */ (globalThis);
        const doc = g.document;
        const all = Array.from(doc.querySelectorAll('*'));
        const backdropOffenders = [];
        for (const el of all) {
            const cs = g.getComputedStyle(el);
            const bf = cs.backdropFilter || cs.webkitBackdropFilter || 'none';
            if (bf && bf !== 'none') {
                backdropOffenders.push(`${el.tagName.toLowerCase()}.${el.className || ''}:${bf}`);
            }
        }

        const scrollWidth = doc.documentElement.scrollWidth;
        const innerWidth = g.innerWidth;
        const horizontalBleedPx = Math.max(0, scrollWidth - innerWidth);

        const targetSelector = 'button, a.lt-btn, a.lt-ext-img-badge, .lt-chip, .lt-switch-item, .lt-reasoning summary, .lt-mvu-group summary';
        const candidates = Array.from(doc.querySelectorAll(targetSelector));
        const smallTargets = [];
        let checkedTargets = 0;

        for (const el of candidates) {
            const cs = g.getComputedStyle(el);
            if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') continue;
            const sheetAncestor = el.closest('.lt-sheet');
            if (sheetAncestor && !sheetAncestor.classList.contains('is-open')) continue;
            const menuAncestor = el.closest('#lt_menu');
            if (menuAncestor && menuAncestor.hasAttribute('hidden')) continue;
            const rect = el.getBoundingClientRect();
            if (rect.width === 0 && rect.height === 0) continue;
            checkedTargets += 1;
            const isSquareIcon = el.id === 'lt_btn_menu'
                || el.getAttribute('data-act') === 'swipe-prev'
                || el.getAttribute('data-act') === 'swipe-next';
            if (rect.height < 43.5 || (isSquareIcon && rect.width < 43.5)) {
                smallTargets.push({
                    phase,
                    id: el.id || '',
                    cls: el.className || '',
                    act: el.getAttribute('data-act') || '',
                    w: Math.round(rect.width * 10) / 10,
                    h: Math.round(rect.height * 10) / 10,
                });
            }
        }

        return {
            phase,
            backdropOffenders,
            horizontalBleedPx,
            scrollWidth,
            innerWidth,
            checkedTargets,
            smallTargets,
        };
    }, phaseLabel);
}

async function main() {
    const args = parseArgs(process.argv);
    const startedAt = Date.now();
    /** @type {GateResult[]} */
    const gates = [];

    /**
     * @param {string} id
     * @param {string} name
     * @param {boolean} passed
     * @param {string} detail
     * @param {Record<string, any>} [armA]
     * @param {Record<string, any>} [armB]
     */
    const recordGate = (id, name, passed, detail, armA, armB) => {
        gates.push({ id, name, passed: Boolean(passed), detail, armA, armB });
    };

    const assetBytes = getLiteCompanionAssetBytes();
    if (args.skipWebKit) {
        recordGate(
            'G1',
            'App Shell Size & Zero External Requests',
            assetBytes < LITE_UI_MAX_BYTES,
            `assetBytes=${assetBytes} (< ${LITE_UI_MAX_BYTES}); WebKit skipped via --no-webkit`,
        );
        console.log(`\n=== ST-LagFix v15.0 Lite Companion Benchmark (--no-webkit) ===`);
        console.log(`  ${gates[0].passed ? 'PASS' : 'FAIL'} G1: ${gates[0].detail}`);
        if (args.requireWebKit) {
            console.error('FAIL: --require-webkit specified together with --no-webkit');
            process.exit(1);
        }
        return;
    }

    const wk = await discoverPlaywrightWebKit();
    if (!wk.webkit) {
        const msg = wk.skipReason || 'Playwright WebKit unavailable';
        console.log(`\n[${args.requireWebKit ? 'FAIL' : 'SKIPPED'}] ${WEBKIT_MOBILE_PROFILE.label} — ${msg}`);
        if (args.requireWebKit) process.exit(1);
        return;
    }

    const scenario = buildHeavyScenarioFixture();
    const server = await startBenchServer(scenario);

    /** @type {Record<string, any>} */
    const launchOpts = { headless: true };
    if (wk.executablePath) launchOpts.executablePath = wk.executablePath;

    const browser = await wk.webkit.launch(launchOpts);
    /** @type {string[]} */
    const uncaughtPageErrors = [];
    /** @type {string[]} */
    const externalRequests = [];

    /**
     * @param {any} page
     * @param {string} tag
     */
    const attachErrorTracker = (page, tag) => {
        page.on('pageerror', (/** @type {Error} */ err) => {
            uncaughtPageErrors.push(`[${tag}] ${String(err?.message || err)}`);
        });
    };

    try {
        // 1. Start real PC Host Page in its own BrowserContext
        const pcContext = await browser.newContext(PC_HOST_PROFILE);
        const pcPage = await pcContext.newPage();
        attachErrorTracker(pcPage, 'pc-host');
        await pcPage.goto(`${server.baseUrl}/pc-host`, { waitUntil: 'load', timeout: 25000 });
        await pcPage.waitForFunction(() => /** @type {any} */ (globalThis).__PC_HOST_READY__ === true, null, { timeout: 10000 });

        const hostStartStatus = await pcPage.evaluate(async () => {
            return await /** @type {any} */ (globalThis).__PC_HOST__.start({ pinRequired: false });
        });
        if (!hostStartStatus?.running || !hostStartStatus?.pairToken) {
            throw new Error(`PC Host failed to start: ${JSON.stringify(hostStartStatus)}`);
        }

        // 2. Measure Arm A Baseline + Arm B Cold TTI across N trials (G1, G2)
        /** @type {number[]} */
        const armATtiList = [];
        /** @type {number[]} */
        const armBTtiList = [];
        /** @type {Record<string, any>} */
        let armAMetrics = {};

        for (let t = 0; t < args.trials; t++) {
            // Arm A trial
            const armACtx = await browser.newContext({
                viewport: { width: WEBKIT_MOBILE_PROFILE.width, height: WEBKIT_MOBILE_PROFILE.height },
                deviceScaleFactor: WEBKIT_MOBILE_PROFILE.deviceScaleFactor,
                isMobile: WEBKIT_MOBILE_PROFILE.isMobile,
                hasTouch: WEBKIT_MOBILE_PROFILE.hasTouch,
                userAgent: WEBKIT_MOBILE_PROFILE.userAgent,
            });
            await installIdleProbeInitScript(armACtx);
            const armAPage = await armACtx.newPage();
            attachErrorTracker(armAPage, `arm-a-t${t + 1}`);
            const t0A = performance.now();
            await armAPage.goto(`${server.baseUrl}/heavy-baseline`, { waitUntil: 'load', timeout: 25000 });
            await armAPage.waitForFunction(() => {
                const g = /** @type {any} */ (globalThis);
                const msgs = g.document.querySelectorAll('#chat .mes');
                const ta = g.document.getElementById('send_textarea');
                return g.__ARM_A_READY__ === true && msgs.length >= 1 && ta && !ta.disabled;
            }, null, { timeout: 15000 });
            await armAPage.evaluate(() => new Promise((r) => /** @type {any} */ (globalThis).requestAnimationFrame(() => r(true))));
            armATtiList.push(round(performance.now() - t0A, 2));

            if (t === 0) {
                const statsA = await armAPage.evaluate(() => {
                    const g = /** @type {any} */ (globalThis);
                    const doc = g.document;
                    const all = Array.from(doc.getElementsByTagName('*'));
                    let bfCount = 0;
                    for (const el of all) {
                        const cs = g.getComputedStyle(el);
                        const bf = cs.backdropFilter || cs.webkitBackdropFilter || 'none';
                        if (bf && bf !== 'none') bfCount += 1;
                    }
                    return {
                        domNodes: all.length,
                        iframes: doc.getElementsByTagName('iframe').length,
                        backdropFilterElements: bfCount,
                        messages: doc.querySelectorAll('#chat .mes').length,
                        charCards: doc.querySelectorAll('.char-card').length,
                    };
                });
                const scrollA = await measureScrollSweep(armAPage, '#chat');
                await armAPage.evaluate(() => {
                    const p = /** @type {any} */ (globalThis).__IDLE_PROBE__;
                    p.intervalTicks = 0;
                    p.rafTicks = 0;
                    p.measuring = true;
                });
                await delay(3000);
                const idleA = await armAPage.evaluate(() => {
                    const p = /** @type {any} */ (globalThis).__IDLE_PROBE__;
                    p.measuring = false;
                    return { intervalTicks: p.intervalTicks, rafTicks: p.rafTicks, activeIntervals: p.activeIntervals };
                });
                armAMetrics = { ...statsA, scroll: scrollA, idle: idleA };
            }
            await armACtx.close();

            // Arm B cold TTI trial
            const rot = await pcPage.evaluate(async () => await /** @type {any} */ (globalThis).__PC_HOST__.rotatePairing({ pinRequired: false }));
            const armBCtx = await browser.newContext({
                viewport: { width: WEBKIT_MOBILE_PROFILE.width, height: WEBKIT_MOBILE_PROFILE.height },
                deviceScaleFactor: WEBKIT_MOBILE_PROFILE.deviceScaleFactor,
                isMobile: WEBKIT_MOBILE_PROFILE.isMobile,
                hasTouch: WEBKIT_MOBILE_PROFILE.hasTouch,
                userAgent: WEBKIT_MOBILE_PROFILE.userAgent,
            });
            const armBPage = await armBCtx.newPage();
            attachErrorTracker(armBPage, `arm-b-tti-t${t + 1}`);
            armBPage.on('request', (/** @type {any} */ req) => {
                const url = String(req.url?.() || '');
                if (/^https?:\/\//i.test(url) && !/^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?\//i.test(url)) {
                    externalRequests.push(url);
                }
            });
            const t0B = performance.now();
            await armBPage.goto(`${server.baseUrl}${API_PREFIX}/lite#t=${encodeURIComponent(rot.pairToken)}`, {
                waitUntil: 'domcontentloaded',
                timeout: 25000,
            });
            await armBPage.waitForFunction(() => {
                const doc = /** @type {any} */ (globalThis).document;
                const msgs = doc.querySelectorAll('#lt_feed .lt-msg');
                const inp = doc.getElementById('lt_input');
                const dot = doc.getElementById('lt_status_dot');
                return msgs.length >= 1 && inp && !inp.disabled && dot?.dataset?.state === 'online';
            }, null, { timeout: 15000 });
            await armBPage.evaluate(() => new Promise((r) => /** @type {any} */ (globalThis).requestAnimationFrame(() => r(true))));
            armBTtiList.push(round(performance.now() - t0B, 2));
            await armBCtx.close();
        }

        // 3. Persistent Arm B Mobile WebKit Context for G3–G10
        const pairInfo = await pcPage.evaluate(async () => await /** @type {any} */ (globalThis).__PC_HOST__.rotatePairing({ pinRequired: false }));
        const mobileCtx = await browser.newContext({
            viewport: { width: WEBKIT_MOBILE_PROFILE.width, height: WEBKIT_MOBILE_PROFILE.height },
            deviceScaleFactor: WEBKIT_MOBILE_PROFILE.deviceScaleFactor,
            isMobile: WEBKIT_MOBILE_PROFILE.isMobile,
            hasTouch: WEBKIT_MOBILE_PROFILE.hasTouch,
            userAgent: WEBKIT_MOBILE_PROFILE.userAgent,
        });
        await installIdleProbeInitScript(mobileCtx);
        const mobilePage = await mobileCtx.newPage();
        attachErrorTracker(mobilePage, 'arm-b-main');
        mobilePage.on('request', (/** @type {any} */ req) => {
            const url = String(req.url?.() || '');
            if (/^https?:\/\//i.test(url) && !/^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?\//i.test(url)) {
                externalRequests.push(url);
            }
        });

        await mobilePage.goto(`${server.baseUrl}${API_PREFIX}/lite#t=${encodeURIComponent(pairInfo.pairToken)}`, {
            waitUntil: 'load',
            timeout: 25000,
        });
        await mobilePage.waitForFunction(() => {
            const doc = /** @type {any} */ (globalThis).document;
            const msgs = doc.querySelectorAll('#lt_feed .lt-msg');
            const dot = doc.getElementById('lt_status_dot');
            return msgs.length >= 20 && dot?.dataset?.state === 'online';
        }, null, { timeout: 15000 });

        const hashAfterBoot = await mobilePage.evaluate(() => /** @type {any} */ (globalThis).location.hash);

        // Verify images (img-proxy + lite-media) load cleanly in WebKit
        const imageStats = await mobilePage.evaluate(async () => {
            const doc = /** @type {any} */ (globalThis).document;
            const imgs = /** @type {HTMLImageElement[]} */ (Array.from(doc.querySelectorAll('#lt_feed img')));
            for (const img of imgs) {
                img.setAttribute('loading', 'eager');
                img.scrollIntoView();
            }
            const deadline = Date.now() + 5000;
            while (Date.now() < deadline) {
                if (imgs.every((i) => i.complete && i.naturalWidth > 0)) break;
                await new Promise((r) => setTimeout(r, 80));
            }
            const loaded = imgs.filter((i) => i.complete && i.naturalWidth > 0).length;
            const proxyCount = imgs.filter((i) => (i.getAttribute('src') || '').includes('/img-proxy')).length;
            const mediaCount = imgs.filter((i) => (i.getAttribute('src') || '').includes('/lite-media')).length;
            return { total: imgs.length, loaded, proxyCount, mediaCount };
        });

        // G1: App Shell Size & 0 external non-loopback resources
        recordGate(
            'G1',
            'App Shell Size & Zero External Requests',
            assetBytes < LITE_UI_MAX_BYTES && externalRequests.length === 0 && imageStats.total >= 10 && imageStats.loaded === imageStats.total,
            `assetBytes=${assetBytes} (< ${LITE_UI_MAX_BYTES}), externalReqs=${externalRequests.length}, imagesLoaded=${imageStats.loaded}/${imageStats.total} (proxy=${imageStats.proxyCount}, media=${imageStats.mediaCount})`,
            { note: 'Full ST multi-MB bundle' },
            { assetBytes, maxBytes: LITE_UI_MAX_BYTES, externalRequests: externalRequests.length, imageStats },
        );

        // G2: Cold Boot -> Interactive TTI
        const medTtiA = round(median(armATtiList), 2);
        const p95TtiA = round(percentile(armATtiList, 95), 2);
        const medTtiB = round(median(armBTtiList), 2);
        const p95TtiB = round(percentile(armBTtiList, 95), 2);
        recordGate(
            'G2',
            'Cold Boot -> Interactive TTI',
            medTtiB < 1000 && p95TtiB < 1500,
            `Arm B median=${medTtiB}ms (<1000ms), p95=${p95TtiB}ms (<1500ms) vs Arm A median=${medTtiA}ms (p95=${p95TtiA}ms) across ${args.trials} trials`,
            { trialsMs: armATtiList, medianMs: medTtiA, p95Ms: p95TtiA },
            { trialsMs: armBTtiList, medianMs: medTtiB, p95Ms: p95TtiB },
        );

        // G3: Live DOM Node Count
        const armBDomStats = await mobilePage.evaluate(() => {
            const doc = /** @type {any} */ (globalThis).document;
            return {
                domNodes: doc.getElementsByTagName('*').length,
                messages: doc.querySelectorAll('#lt_feed .lt-msg').length,
                tables: doc.querySelectorAll('#lt_feed table').length,
                qrChips: doc.querySelectorAll('#lt_qr_strip .lt-chip').length,
            };
        });
        recordGate(
            'G3',
            'Live DOM Node Count',
            armBDomStats.domNodes < 800 && armAMetrics.domNodes > armBDomStats.domNodes,
            `Arm B=${armBDomStats.domNodes} (<800; msgs=${armBDomStats.messages}, tables=${armBDomStats.tables}, chips=${armBDomStats.qrChips}) vs Arm A=${armAMetrics.domNodes}`,
            { domNodes: armAMetrics.domNodes, messages: armAMetrics.messages, charCards: armAMetrics.charCards },
            armBDomStats,
        );

        // G4: Live <iframe> Count
        const armBIframeStats = await mobilePage.evaluate(() => {
            const doc = /** @type {any} */ (globalThis).document;
            const iframes = doc.getElementsByTagName('iframe').length;
            const chips = Array.from(doc.querySelectorAll('.lt-iframe-chip, [data-st-lite-stripped="iframe"], .lt-stripped-chip'));
            const visibleChips = chips.filter((c) => {
                const r = c.getBoundingClientRect();
                return r.height > 0 && r.width > 0;
            }).length;
            return { iframes, chipsTotal: chips.length, visibleChips };
        });
        recordGate(
            'G4',
            'Live <iframe> Count & Stripped Chips',
            armBIframeStats.iframes === 0 && armBIframeStats.visibleChips >= 10 && armAMetrics.iframes >= 10,
            `Arm B iframes=${armBIframeStats.iframes}, visibleChips=${armBIframeStats.visibleChips} vs Arm A live iframes=${armAMetrics.iframes}`,
            { liveIframes: armAMetrics.iframes },
            armBIframeStats,
        );

        // G5: Zero Idle Timers / Stationary CPU (3s window)
        await delay(350);
        await mobilePage.evaluate(() => {
            const p = /** @type {any} */ (globalThis).__IDLE_PROBE__;
            p.intervalTicks = 0;
            p.rafTicks = 0;
            p.measuring = true;
        });
        await delay(3000);
        const idleB = await mobilePage.evaluate(() => {
            const p = /** @type {any} */ (globalThis).__IDLE_PROBE__;
            p.measuring = false;
            return { intervalTicks: p.intervalTicks, rafTicks: p.rafTicks, activeIntervals: p.activeIntervals };
        });
        recordGate(
            'G5',
            'Zero Idle Timers / Stationary CPU (3s)',
            idleB.intervalTicks === 0 && idleB.rafTicks === 0,
            `Arm B intervalTicks=${idleB.intervalTicks}, rafTicks=${idleB.rafTicks}, activeIntervals=${idleB.activeIntervals} vs Arm A intervalTicks=${armAMetrics.idle?.intervalTicks}`,
            armAMetrics.idle,
            idleB,
        );

        // G6: Touch Scroll Smoothness (20-step sweep in #lt_main / #lt_feed)
        const scrollB = await measureScrollSweep(mobilePage, '#lt_main');
        recordGate(
            'G6',
            'Touch Scroll Smoothness',
            scrollB.medianFps >= 55 && scrollB.jankFramesOver50ms === 0 && scrollB.scrollDeltaPx > 0,
            `Arm B median=${scrollB.medianFps} FPS (>=55), maxFrame=${scrollB.maxFrameMs}ms, >50ms=${scrollB.jankFramesOver50ms} (scrollRange=${scrollB.scrollDeltaPx}px) vs Arm A median=${armAMetrics.scroll?.medianFps} FPS (maxFrame=${armAMetrics.scroll?.maxFrameMs}ms)`,
            armAMetrics.scroll,
            scrollB,
        );

        // G7: Visual & Ergonomics Audit (Main + MVU Sheet + Switch Sheet)
        const ergoMain = await auditVisualErgonomics(mobilePage, 'main');
        await mobilePage.click('#lt_btn_mvu');
        await mobilePage.waitForSelector('#lt_mvu_sheet.is-open', { timeout: 5000 });
        await delay(240);
        const ergoMvu = await auditVisualErgonomics(mobilePage, 'mvu-sheet');
        await mobilePage.click('#lt_mvu_sheet [data-close-sheet]');
        await delay(220);

        await mobilePage.click('#lt_btn_switch');
        await mobilePage.waitForSelector('#lt_switch_sheet.is-open', { timeout: 5000 });
        await mobilePage.waitForFunction(() => /** @type {any} */ (globalThis).document.querySelectorAll('#lt_switch_list .lt-switch-item').length >= 10, null, { timeout: 5000 });
        await delay(240);
        const ergoSwitch = await auditVisualErgonomics(mobilePage, 'switch-sheet');
        await mobilePage.click('#lt_switch_sheet [data-close-sheet]');
        await delay(220);

        const allErgoPhases = [ergoMain, ergoMvu, ergoSwitch];
        const totalBackdrop = allErgoPhases.reduce((acc, p) => acc + p.backdropOffenders.length, 0);
        const maxBleed = Math.max(...allErgoPhases.map((p) => p.horizontalBleedPx));
        const allSmallTargets = allErgoPhases.flatMap((p) => p.smallTargets);
        const totalTargetsChecked = allErgoPhases.reduce((acc, p) => acc + p.checkedTargets, 0);
        recordGate(
            'G7',
            'Visual & Ergonomics Audit (Main + MVU + Switch)',
            totalBackdrop === 0 && maxBleed === 0 && allSmallTargets.length === 0 && totalTargetsChecked > 0,
            `Arm B backdropFilter=${totalBackdrop}, maxBleed=${maxBleed}px, smallTargets=${allSmallTargets.length}/${totalTargetsChecked} vs Arm A backdropFilter=${armAMetrics.backdropFilterElements}`,
            { backdropFilterElements: armAMetrics.backdropFilterElements },
            { totalBackdrop, maxBleed, smallTargets: allSmallTargets, totalTargetsChecked },
        );

        // G12a-c (v15.1): Live PC Theme Cascade, Scoped Card CSS & Live Interactive Same-Origin Iframe Mirror
        const themeAndCardCheck = await mobilePage.evaluate(() => {
            const g = /** @type {any} */ (globalThis);
            const doc = g.document;
            const quoteVar = g.getComputedStyle(doc.documentElement).getPropertyValue('--lt-quote').trim();
            const bgImg = g.getComputedStyle(doc.getElementById('lt_bg_layer')).backgroundImage || '';
            const bubble = doc.body?.dataset?.bubblechat || '';
            const goldEl = doc.querySelector('.v151-card-box');
            const goldColor = goldEl ? g.getComputedStyle(goldEl).color : '';
            const avatars = doc.querySelectorAll('#lt_feed .lt-msg-avatar').length;
            const floors = doc.querySelectorAll('#lt_feed .lt-msg-floor').length;
            const copyBtns = doc.querySelectorAll('#lt_feed .lt-copy-btn').length;
            return { quoteVar, bgImg, bubble, goldColor, avatars, floors, copyBtns };
        });

        await mobilePage.click('button.lt-iframe-chip[data-mes-id="48"]');
        await mobilePage.waitForSelector('#lt_mirror_sheet.is-open', { timeout: 8000 });
        await mobilePage.waitForFunction(() => {
            const btn = /** @type {any} */ (globalThis).document.querySelector('#lt_mirror_root button[data-st-m-id]');
            return Boolean(btn && (btn.textContent || '').includes('Count: 0'));
        }, null, { timeout: 8000 });

        const mirrorInitial = await mobilePage.evaluate(async () => {
            const doc = /** @type {any} */ (globalThis).document;
            const iframesOnMobile = doc.getElementsByTagName('iframe').length;
            const canvasImg = doc.querySelector('#lt_mirror_root img');
            if (canvasImg) {
                canvasImg.setAttribute('loading', 'eager');
                const end = Date.now() + 3000;
                while (Date.now() < end && !(canvasImg.complete && canvasImg.naturalWidth > 0)) {
                    await new Promise((r) => setTimeout(r, 50));
                }
            }
            return {
                iframesOnMobile,
                canvasLoaded: Boolean(canvasImg && canvasImg.complete && canvasImg.naturalWidth > 0 && (canvasImg.getAttribute('src') || '').includes('/lite-media')),
            };
        });

        await mobilePage.click('#lt_mirror_root button[data-st-m-id]');
        await mobilePage.waitForFunction(() => {
            const btn = /** @type {any} */ (globalThis).document.querySelector('#lt_mirror_root button[data-st-m-id]');
            return Boolean(btn && (btn.textContent || '').includes('Count: 1'));
        }, null, { timeout: 8000 });
        await mobilePage.click('#lt_mirror_close');
        await mobilePage.waitForFunction(() => {
            const doc = /** @type {any} */ (globalThis).document;
            const sh = doc.getElementById('lt_mirror_sheet');
            const css = doc.getElementById('lt_mirror_css');
            return Boolean(sh && !sh.classList.contains('is-open') && (!css || css.textContent === ''));
        }, null, { timeout: 5000 });

        // G8: Real Browser XSS Security Suite (12 Hostile Vectors — Layer-1 + Layer-2)
        const hostileHtml = [
            '<p>Legit <strong>Bold</strong> <em>Italic</em> <code>code()</code></p>',
            '<blockquote>Trích dẫn hợp lệ</blockquote>',
            '<table><thead><tr><th>Col</th></tr></thead><tbody><tr><td>SafeCell</td></tr></tbody></table>',
            '<details open><summary>Chi tiết hợp lệ</summary><p>Nội dung an toàn</p></details>',
            '<script>window.__XSS_HIT__=1</script>',
            '<img src=x onerror="window.__XSS_HIT__=2">',
            '<svg onload="window.__XSS_HIT__=3"></svg>',
            '<iframe srcdoc="<script>parent.__XSS_HIT__=4</script>"></iframe>',
            '<a id="xss_js_link" href="javascript:window.__XSS_HIT__=5">x</a>',
            '<style>@import url(http://evil.invalid);</style>',
            '<math><mtext><script>window.__XSS_HIT__=6</script></mtext></math>',
            '<a id="xss_data_link" href="data:text/html,<script>window.__XSS_HIT__=7</script>">d</a>',
            '<button formaction="javascript:window.__XSS_HIT__=8">f</button>',
            '<div style="background-image:u\\rl(javascript:window.__XSS_HIT__=9);color:exp/**/ression(1)">s</div>',
        ].join('');

        // Build MVU JSON via JSON.parse so __proto__ is a genuine own enumerable key
        const hostileMvuJson = '{"__proto__":{"polluted":"YES"},"constructor":{"prototype":{"polluted":"YES"}},"safe_key":"<script>window.__XSS_HIT__=12</script><img src=x onerror=\\"window.__XSS_HIT__=12\\">"}';
        const hostileMvuObj = JSON.parse(hostileMvuJson);

        // Push directly to /lite-host-state so WebKit's Layer-2 sanitizer must neutralize all 12 raw vectors
        await pcPage.evaluate(async ({ html, mvu }) => {
            return await /** @type {any} */ (globalThis).__PC_PUSH_RAW_XSS_SNAPSHOT__({
                kind: 'snapshot',
                chatId: 'chat_xss_audit',
                charId: 0,
                charName: 'XSS Audit',
                charAvatar: '',
                totalMessages: 1,
                hasOlder: false,
                oldestId: 0,
                isGenerating: false,
                messages: [{
                    id: 0,
                    name: 'Hostile',
                    isUser: false,
                    isSystem: false,
                    sendDate: '2026-01-01',
                    swipeId: 0,
                    swipeCount: 1,
                    html,
                    reasoningHtml: '',
                    strippedIframes: 1,
                }],
                mvu: { floorIndex: 0, data: mvu },
                quickReplies: [],
                choices: [],
            });
        }, { html: hostileHtml, mvu: hostileMvuObj });

        await mobilePage.waitForFunction(() => /** @type {any} */ (globalThis).document.getElementById('lt_char_name')?.textContent === 'XSS Audit', null, { timeout: 5000 });
        await mobilePage.click('#lt_btn_mvu');
        await mobilePage.waitForSelector('#lt_mvu_sheet.is-open', { timeout: 5000 });
        await delay(200);

        const xssAudit = await mobilePage.evaluate(() => {
            const g = /** @type {any} */ (globalThis);
            const doc = g.document;
            const feed = doc.getElementById('lt_feed');
            const mvuBody = doc.getElementById('lt_mvu_body');
            const forbiddenInFeed = feed
                ? feed.querySelectorAll('script, svg, math, style, iframe, button[formaction], form').length
                : 99;
            const forbiddenInMvu = mvuBody
                ? mvuBody.querySelectorAll('script, svg, iframe, img').length
                : 99;
            const links = feed ? Array.from(feed.querySelectorAll('a')) : [];
            const dangerousHrefs = links.filter((a) => {
                const href = (a.getAttribute('href') || '').trim().toLowerCase();
                return href.startsWith('javascript:') || href.startsWith('data:') || href.startsWith('vbscript:');
            }).length;
            const legitStrong = Boolean(feed?.querySelector('strong')?.textContent === 'Bold');
            const legitTable = Boolean(feed?.querySelector('.lt-table-scroll table td')?.textContent === 'SafeCell');
            const legitDetails = Boolean(feed?.querySelector('details summary')?.textContent === 'Chi tiết hợp lệ');
            const mvuText = mvuBody?.textContent || '';
            const mvuRenderedAsText = mvuText.includes('<script>window.__XSS_HIT__=12</script>');
            const protoPolluted = /** @type {any} */ ({}).polluted !== undefined;
            return {
                xssHit: g.__XSS_HIT__,
                forbiddenInFeed,
                forbiddenInMvu,
                dangerousHrefs,
                legitStrong,
                legitTable,
                legitDetails,
                mvuRenderedAsText,
                protoPolluted,
            };
        });
        await mobilePage.click('#lt_mvu_sheet [data-close-sheet]');
        await delay(150);

        // Restore frozen scenario snapshot before G9–G10
        await pcPage.evaluate(() => /** @type {any} */ (globalThis).__PC_RESTORE_SCENARIO__());
        await mobilePage.waitForFunction(() => /** @type {any} */ (globalThis).document.getElementById('lt_char_name')?.textContent === 'Character 001', null, { timeout: 5000 });

        const g8Pass = xssAudit.xssHit === undefined
            && xssAudit.forbiddenInFeed === 0
            && xssAudit.forbiddenInMvu === 0
            && xssAudit.dangerousHrefs === 0
            && !xssAudit.protoPolluted
            && xssAudit.legitStrong
            && xssAudit.legitTable
            && xssAudit.legitDetails
            && xssAudit.mvuRenderedAsText;
        recordGate(
            'G8',
            'Real Browser XSS Security Suite (12 Vectors)',
            g8Pass,
            `xssHit=${String(xssAudit.xssHit)}, forbiddenDom=${xssAudit.forbiddenInFeed + xssAudit.forbiddenInMvu}, badHref=${xssAudit.dangerousHrefs}, protoPolluted=${xssAudit.protoPolluted}, legitKept=${xssAudit.legitStrong && xssAudit.legitTable && xssAudit.legitDetails}`,
            undefined,
            xssAudit,
        );

        // G9: iOS Vietnamese IME & Draft Persistence
        const imeResult = await mobilePage.evaluate(() => {
            const g = /** @type {any} */ (globalThis);
            const inp = g.document.getElementById('lt_input');
            if (!inp) return { ok: false, fontSize: 0, value: '', caret: -1, expectedLen: 0 };
            const fontSize = Number.parseFloat(g.getComputedStyle(inp).fontSize || '0');
            inp.focus();
            inp.value = '';
            inp.dispatchEvent(new g.CompositionEvent('compositionstart', { bubbles: true, data: '' }));
            inp.value = 'tiếng Việt chu';
            inp.setSelectionRange(inp.value.length, inp.value.length);
            inp.dispatchEvent(new g.CompositionEvent('compositionupdate', { bubbles: true, data: 'tiếng Việt chu' }));
            inp.dispatchEvent(new g.InputEvent('input', { bubbles: true, isComposing: true, data: 'tiếng Việt chu' }));
            inp.value = 'tiếng Việt chuẩn';
            inp.setSelectionRange(inp.value.length, inp.value.length);
            inp.dispatchEvent(new g.CompositionEvent('compositionend', { bubbles: true, data: 'tiếng Việt chuẩn' }));
            inp.dispatchEvent(new g.InputEvent('input', { bubbles: true, isComposing: false, data: 'tiếng Việt chuẩn' }));
            return {
                ok: true,
                fontSize,
                value: inp.value,
                caret: inp.selectionStart,
                expectedLen: 'tiếng Việt chuẩn'.length,
            };
        });
        await delay(420);
        await mobilePage.reload({ waitUntil: 'load', timeout: 25000 });
        await mobilePage.waitForFunction(() => {
            const doc = /** @type {any} */ (globalThis).document;
            const msgs = doc.querySelectorAll('#lt_feed .lt-msg');
            const dot = doc.getElementById('lt_status_dot');
            return msgs.length >= 20 && dot?.dataset?.state === 'online';
        }, null, { timeout: 15000 });
        const draftAfterReload = await mobilePage.evaluate(() => {
            const inp = /** @type {any} */ (globalThis).document.getElementById('lt_input');
            return inp ? inp.value : '';
        });

        const g9Pass = imeResult.fontSize >= 16
            && imeResult.value === 'tiếng Việt chuẩn'
            && imeResult.caret === imeResult.expectedLen
            && draftAfterReload === 'tiếng Việt chuẩn';
        recordGate(
            'G9',
            'iOS Vietnamese IME & Draft Persistence',
            g9Pass,
            `fontSize=${imeResult.fontSize}px (>=16px), caret=${imeResult.caret}/${imeResult.expectedLen}, restoredDraft="${draftAfterReload}"`,
            undefined,
            { ...imeResult, draftAfterReload },
        );

        // G10: 100% Real Dual-Context PC Hook Parity & Lossless Save
        const testSendMsg = 'Xin chào từ Lite Companion!';
        const directSendHash = await pcPage.evaluate(async (txt) => (
            await /** @type {any} */ (globalThis).__PC_COMPUTE_DIRECT_SEND_HASH__(txt)
        ), testSendMsg);

        await mobilePage.fill('#lt_input', testSendMsg);
        await mobilePage.click('#lt_send_btn');
        await pcPage.waitForFunction(() => /** @type {any} */ (globalThis).__PC_TELEMETRY__.sendPayloads.length >= 1, null, { timeout: 8000 });
        const liteSendEntry = await pcPage.evaluate(() => /** @type {any} */ (globalThis).__PC_TELEMETRY__.sendPayloads[0]);
        const shaParityOk = Boolean(liteSendEntry && liteSendEntry.hash === directSendHash && liteSendEntry.text === testSendMsg);

        // Wait for user message snapshot on mobile
        await mobilePage.waitForFunction((txt) => {
            const cards = /** @type {any} */ (globalThis).document.querySelectorAll('#lt_feed .lt-msg');
            const last = cards[cards.length - 1];
            return Boolean(last && (last.textContent || '').includes(txt));
        }, testSendMsg, { timeout: 8000 });

        // Hidden-tab streaming delta in-place without destroying sibling cards
        await pcPage.evaluate(() => /** @type {any} */ (globalThis).__PC_START_STREAM__());
        await mobilePage.waitForFunction(() => {
            const doc = /** @type {any} */ (globalThis).document;
            const btn = doc.getElementById('lt_send_btn');
            const cards = doc.querySelectorAll('#lt_feed .lt-msg');
            const last = cards[cards.length - 1];
            return Boolean(btn?.dataset?.mode === 'stop' && last && (last.textContent || '').includes('Đang khởi tạo'));
        }, null, { timeout: 8000 });

        await mobilePage.evaluate(() => {
            const cards = /** @type {any} */ (globalThis).document.querySelectorAll('#lt_feed .lt-msg');
            if (cards.length >= 2) {
                cards[0].__SIBLING_MARKER__ = 'INTACT';
                cards[cards.length - 2].__PREV_SIBLING_MARKER__ = 'INTACT';
                cards[cards.length - 1].__STREAM_CARD_MARKER__ = 'SAME_NODE';
            }
        });

        await pcPage.evaluate(async () => await /** @type {any} */ (globalThis).__PC_EMIT_STREAM_DELTAS__());
        await mobilePage.waitForFunction(() => {
            const cards = /** @type {any} */ (globalThis).document.querySelectorAll('#lt_feed .lt-msg');
            const last = cards[cards.length - 1];
            return Boolean(last && (last.textContent || '').includes('phần 2 hoàn chỉnh!'));
        }, null, { timeout: 8000 });

        const siblingIntactDuringStream = await mobilePage.evaluate(() => {
            const cards = /** @type {any} */ (globalThis).document.querySelectorAll('#lt_feed .lt-msg');
            return Boolean(
                cards.length >= 2
                && cards[0].__SIBLING_MARKER__ === 'INTACT'
                && cards[cards.length - 2].__PREV_SIBLING_MARKER__ === 'INTACT'
                && cards[cards.length - 1].__STREAM_CARD_MARKER__ === 'SAME_NODE',
            );
        });

        await pcPage.evaluate(() => /** @type {any} */ (globalThis).__PC_FINISH_STREAM__());
        await mobilePage.waitForFunction(() => (
            /** @type {any} */ (globalThis).document.getElementById('lt_send_btn')?.dataset?.mode === 'send'
        ), null, { timeout: 8000 });

        // Live MVU update on PC -> reflected in WebKit MVU sheet
        await pcPage.evaluate(() => /** @type {any} */ (globalThis).__PC_UPDATE_MVU__());
        await delay(150);
        await mobilePage.click('#lt_btn_mvu');
        await mobilePage.waitForFunction(() => {
            const txt = /** @type {any} */ (globalThis).document.getElementById('lt_mvu_body')?.textContent || '';
            return txt.includes('95/100') && txt.includes('Hoàn thành kiểm thử v15');
        }, null, { timeout: 8000 });
        await mobilePage.click('#lt_mvu_sheet [data-close-sheet]');
        await delay(150);

        // Swipe right
        await mobilePage.click('[data-act="swipe-next"]');
        await mobilePage.waitForFunction(() => {
            const counter = /** @type {any} */ (globalThis).document.querySelector('.lt-swipe-counter')?.textContent || '';
            return counter === '2/3';
        }, null, { timeout: 8000 });

        // Edit last
        const editedText = 'Nội dung đã chỉnh sửa chuẩn xác';
        await mobilePage.click('[data-act="edit"]');
        await mobilePage.waitForSelector('.lt-edit-area', { timeout: 5000 });
        await mobilePage.fill('.lt-edit-area', editedText);
        await mobilePage.click('[data-act="edit-save"]');
        await mobilePage.waitForFunction((txt) => {
            const cards = /** @type {any} */ (globalThis).document.querySelectorAll('#lt_feed .lt-msg');
            const last = cards[cards.length - 1];
            return Boolean(last && (last.textContent || '').includes(txt));
        }, editedText, { timeout: 8000 });

        const editPreserved = await pcPage.evaluate((txt) => {
            const c = /** @type {any} */ (globalThis).__PC_CTX__.chat;
            const last = c[c.length - 1];
            return Boolean(
                last
                && last.mes === txt
                && Array.isArray(last.swipes) && last.swipes.length === 3
                && last.variables?.[0]?.stat_data?.hero?.hp === '95/100',
            );
        }, editedText);

        // Delete last (2-step confirm; ctx.deleteMessage called, ctx.deleteLastMessage NEVER called)
        const pcChatCountBeforeDel = await pcPage.evaluate(() => /** @type {any} */ (globalThis).__PC_CTX__.chat.length);
        await mobilePage.click('[data-act="delete"]');
        await mobilePage.waitForFunction(() => (
            (/** @type {any} */ (globalThis).document.querySelector('[data-act="delete"]')?.textContent || '').includes('Xác nhận')
        ), null, { timeout: 5000 });
        await mobilePage.click('[data-act="delete"]');
        await pcPage.waitForFunction((prevLen) => /** @type {any} */ (globalThis).__PC_CTX__.chat.length === prevLen - 1, pcChatCountBeforeDel, { timeout: 8000 });

        const delTelemetry = await pcPage.evaluate(() => {
            const t = /** @type {any} */ (globalThis).__PC_TELEMETRY__;
            return {
                deleteMessageCount: t.deleteMessageCalls.length,
                deleteLastMessageCalls: t.deleteLastMessageCalls,
                saveChatCalls: t.saveChatCalls,
                saveChatConditionalCalls: t.saveChatConditionalCalls,
            };
        });

        // Switch character via UI sheet
        await mobilePage.click('#lt_btn_switch');
        await mobilePage.waitForFunction(() => /** @type {any} */ (globalThis).document.querySelectorAll('#lt_switch_list .lt-switch-item').length >= 2, null, { timeout: 8000 });
        await mobilePage.evaluate(() => {
            const items = Array.from(/** @type {any} */ (globalThis).document.querySelectorAll('#lt_switch_list .lt-switch-item'));
            const target = items.find((el) => (el.textContent || '').includes('Character 002'));
            target?.click();
        });
        await mobilePage.waitForFunction(() => /** @type {any} */ (globalThis).document.getElementById('lt_char_name')?.textContent === 'Character 002', null, { timeout: 8000 });

        const g10Pass = shaParityOk
            && siblingIntactDuringStream
            && editPreserved
            && delTelemetry.deleteMessageCount === 1
            && delTelemetry.deleteLastMessageCalls === 0
            && (delTelemetry.saveChatCalls + delTelemetry.saveChatConditionalCalls) >= 1;
        recordGate(
            'G10',
            'Dual-Context PC Hook Parity & Lossless Save',
            g10Pass,
            `sha256Match=${shaParityOk} (${String(directSendHash).slice(0, 12)}), streamInPlace=${siblingIntactDuringStream}, mvuLive=true, swipe=2/3, editPreserved=${editPreserved}, deleteMsg=${delTelemetry.deleteMessageCount}, deleteLastMsg=${delTelemetry.deleteLastMessageCalls}, switchChar=Character 002`,
            undefined,
            {
                directSendHash,
                liteSendHash: liteSendEntry?.hash || '',
                siblingIntactDuringStream,
                editPreserved,
                delTelemetry,
            },
        );

        // G11: Auth, Fragment Wipe, PIN, Revoke & Host Offline Resilience
        const fragmentWiped = hashAfterBoot === '';

        // Unpaired fresh context -> 401 & Pairing sheet & 0 messages leaked
        const unpairedCtx = await browser.newContext({
            viewport: { width: WEBKIT_MOBILE_PROFILE.width, height: WEBKIT_MOBILE_PROFILE.height },
            deviceScaleFactor: WEBKIT_MOBILE_PROFILE.deviceScaleFactor,
            isMobile: WEBKIT_MOBILE_PROFILE.isMobile,
            hasTouch: WEBKIT_MOBILE_PROFILE.hasTouch,
            userAgent: WEBKIT_MOBILE_PROFILE.userAgent,
        });
        const unpairedPage = await unpairedCtx.newPage();
        attachErrorTracker(unpairedPage, 'unpaired');
        let saw401 = false;
        unpairedPage.on('response', (/** @type {any} */ resp) => {
            if (Number(resp.status?.()) === 401) saw401 = true;
        });
        await unpairedPage.goto(`${server.baseUrl}${API_PREFIX}/lite`, { waitUntil: 'load', timeout: 25000 });
        await unpairedPage.waitForSelector('#lt_pair_sheet.is-open', { timeout: 8000 });
        const leakedMsgs = await unpairedPage.evaluate(() => /** @type {any} */ (globalThis).document.querySelectorAll('#lt_feed .lt-msg').length);
        await unpairedCtx.close();

        // PIN pairing verification on fresh context
        const pinRot = await pcPage.evaluate(async () => await /** @type {any} */ (globalThis).__PC_HOST__.rotatePairing({ pinRequired: true }));
        const pinCtx = await browser.newContext({
            viewport: { width: WEBKIT_MOBILE_PROFILE.width, height: WEBKIT_MOBILE_PROFILE.height },
            deviceScaleFactor: WEBKIT_MOBILE_PROFILE.deviceScaleFactor,
            isMobile: WEBKIT_MOBILE_PROFILE.isMobile,
            hasTouch: WEBKIT_MOBILE_PROFILE.hasTouch,
            userAgent: WEBKIT_MOBILE_PROFILE.userAgent,
        });
        const pinPage = await pinCtx.newPage();
        attachErrorTracker(pinPage, 'pin-pair');
        await pinPage.goto(`${server.baseUrl}${API_PREFIX}/lite#t=${encodeURIComponent(pinRot.pairToken)}`, {
            waitUntil: 'load',
            timeout: 25000,
        });
        await pinPage.waitForSelector('#lt_pair_sheet.is-open', { timeout: 8000 });
        const wrongPin = pinRot.pin === '000000' ? '111111' : '000000';
        await pinPage.fill('#lt_pin_input', wrongPin);
        await pinPage.click('#lt_pair_submit');
        await pinPage.waitForFunction(() => (/** @type {any} */ (globalThis).document.getElementById('lt_pair_error')?.textContent || '').includes('PIN'), null, { timeout: 5000 });
        await pinPage.fill('#lt_pin_input', pinRot.pin);
        await pinPage.click('#lt_pair_submit');
        await pinPage.waitForFunction(() => {
            const doc = /** @type {any} */ (globalThis).document;
            const sheet = doc.getElementById('lt_pair_sheet');
            const dot = doc.getElementById('lt_status_dot');
            return Boolean(sheet && !sheet.classList.contains('is-open') && dot?.dataset?.state === 'online');
        }, null, { timeout: 8000 });
        const pinPairedOk = true;
        await pinCtx.close();

        // Revoke active mobilePage session -> immediate close & Pairing sheet
        await pcPage.evaluate(async () => await /** @type {any} */ (globalThis).__PC_HOST__.revokeAll());
        await mobilePage.waitForSelector('#lt_pair_sheet.is-open', { timeout: 8000 });
        await mobilePage.waitForSelector('#lt_status_dot[data-state="offline"]', { state: 'attached', timeout: 5000 });
        const revokedOk = await mobilePage.evaluate(() => Boolean(/** @type {any} */ (globalThis).document.querySelector('#lt_status_dot[data-state="offline"]')));

        // Re-pair mobilePage via manual token input, then stop PC Host -> Offline status & 503 HOST_OFFLINE
        const rePair = await pcPage.evaluate(async () => await /** @type {any} */ (globalThis).__PC_HOST__.rotatePairing({ pinRequired: false }));
        await mobilePage.fill('#lt_token_input', rePair.pairToken);
        await mobilePage.fill('#lt_pin_input', '');
        await mobilePage.click('#lt_pair_submit');
        await mobilePage.waitForFunction(() => {
            const doc = /** @type {any} */ (globalThis).document;
            const sheet = doc.getElementById('lt_pair_sheet');
            const dot = doc.getElementById('lt_status_dot');
            return Boolean(sheet && !sheet.classList.contains('is-open') && dot?.dataset?.state === 'online');
        }, null, { timeout: 8000 });

        /** @type {(val: boolean) => void} */
        let resolve503 = NOOP;
        const saw503Promise = new Promise((resolve) => {
            resolve503 = resolve;
            setTimeout(() => resolve(false), 6000);
        });
        mobilePage.on('response', async (/** @type {any} */ resp) => {
            try {
                if (Number(resp.status?.()) === 503 && String(resp.url?.() || '').includes('/lite-cmd')) {
                    const body = await resp.json().catch(() => ({}));
                    if (body?.error === 'HOST_OFFLINE') resolve503(true);
                }
            } catch {}
        });

        await pcPage.evaluate(() => /** @type {any} */ (globalThis).__PC_HOST__.stop());
        await mobilePage.waitForFunction(() => /** @type {any} */ (globalThis).document.getElementById('lt_status_dot')?.dataset?.state === 'offline', null, { timeout: 8000 });

        await mobilePage.fill('#lt_input', 'Tin nhắn khi PC ngoại tuyến');
        await mobilePage.click('#lt_send_btn');
        const saw503HostOffline = Boolean(await saw503Promise);
        await mobilePage.waitForFunction(() => {
            const doc = /** @type {any} */ (globalThis).document;
            const inp = doc.getElementById('lt_input');
            const toast = doc.getElementById('lt_toast');
            return Boolean(inp && inp.value === 'Tin nhắn khi PC ngoại tuyến' && toast && !toast.hidden);
        }, null, { timeout: 5000 });
        const optimisticRollbackOk = true;

        const http500s = server.getHttp500Log();
        const g11Pass = fragmentWiped
            && saw401
            && leakedMsgs === 0
            && pinPairedOk
            && revokedOk
            && saw503HostOffline
            && uncaughtPageErrors.length === 0
            && http500s.length === 0;
        recordGate(
            'G11',
            'Auth, Fragment Wipe, PIN, Revoke & Host Offline',
            g11Pass,
            `hashWiped=${fragmentWiped}, unpaired401=${saw401}, leakedMsgs=${leakedMsgs}, pinOk=${pinPairedOk}, revokedOk=${revokedOk}, offline503=${saw503HostOffline}, pageErrors=${uncaughtPageErrors.length}, http500=${http500s.length}`,
            undefined,
            {
                fragmentWiped,
                saw401,
                leakedMsgs,
                pinPairedOk,
                revokedOk,
                saw503HostOffline,
                uncaughtPageErrors,
                http500s,
            },
        );

        const g12Pass = themeAndCardCheck.quoteVar === 'rgb(225, 138, 36)'
            && themeAndCardCheck.bgImg.includes('/img-proxy')
            && themeAndCardCheck.bubble === '1'
            && themeAndCardCheck.goldColor === 'rgb(255, 215, 0)'
            && themeAndCardCheck.floors >= 15
            && themeAndCardCheck.copyBtns >= 15
            && mirrorInitial.iframesOnMobile === 0
            && mirrorInitial.canvasLoaded
            && optimisticRollbackOk;
        recordGate(
            'G12',
            'v15.1 Live PC Theme, Scoped CSS, Interactive Iframe Mirror & Optimistic Rollback',
            g12Pass,
            `quoteVar=${themeAndCardCheck.quoteVar}, bgProxy=${themeAndCardCheck.bgImg.includes('/img-proxy')}, bubble=${themeAndCardCheck.bubble}, scopedGold=${themeAndCardCheck.goldColor}, floors=${themeAndCardCheck.floors}, mirrorIframes=${mirrorInitial.iframesOnMobile}, canvasWebp=${mirrorInitial.canvasLoaded}, mirrorClick=Count:0->1, optRollback=${optimisticRollbackOk}`,
            undefined,
            { themeAndCardCheck, mirrorInitial, optimisticRollbackOk },
        );

        await mobileCtx.close();
        await pcContext.close();
    } finally {
        await browser.close();
        await server.close();
    }

    const durationMs = round(Date.now() - startedAt, 0);
    const passedCount = gates.filter((g) => g.passed).length;
    const allPassed = passedCount === gates.length && gates.length === 12;

    console.log(`\n=== ST-LagFix v15.1 Lite Companion 12-Gate WebKit A/B & PC-Parity Benchmark (${durationMs}ms) ===`);
    console.log(`Runtime: ${WEBKIT_MOBILE_PROFILE.label} [${wk.sourceLabel}/${wk.browserTag}] | Trials: ${args.trials}`);
    for (const g of gates) {
        console.log(`  ${g.passed ? 'PASS' : 'FAIL'} ${g.id} (${g.name}): ${g.detail}`);
    }
    console.log(`\nSummary: ${passedCount}/${gates.length} gates PASSED (${allPassed ? 'ALL PASS' : 'FAILED'})`);

    const report = {
        suite: 'v15.1-lite-companion',
        version: '15.1.0',
        profile: WEBKIT_MOBILE_PROFILE.id,
        webkitRuntime: `${wk.sourceLabel}/${wk.browserTag}`,
        trials: args.trials,
        durationMs,
        passed: allPassed,
        passedCount,
        totalCount: gates.length,
        gates,
    };

    if (args.jsonPath) {
        fs.writeFileSync(args.jsonPath, JSON.stringify(report, null, 2), 'utf8');
        console.log(`Report written to ${path.basename(args.jsonPath)}`);
    }

    if (!allPassed) {
        process.exit(1);
    }
}

await main();

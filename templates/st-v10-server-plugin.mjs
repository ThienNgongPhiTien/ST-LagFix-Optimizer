// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import dns from 'node:dns';
import https from 'node:https';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const info = {
    id: 'st-lagfix-server',
    name: 'ST-LagFix v10 Server Engine',
    description: 'Zero-core-edit server sidecars, telemetry bridge & static/worldinfo/CDN acceleration',
    license: 'PolyForm Strict License 1.0.0',
    copyright: 'Copyright Thiên Ngỗng Phi Tiên',
};

const TELEMETRY_MAX = 60;

export const WIN32_DISABLE_QUICKEDIT_PS =
    "try{$a=[AppDomain]::CurrentDomain.DefineDynamicAssembly((New-Object Reflection.AssemblyName 'Q'),[Reflection.Emit.AssemblyBuilderAccess]::Run).DefineDynamicModule('M').DefineType('K',[Reflection.TypeAttributes]::Public);$f=[Reflection.MethodAttributes]'Public,Static,PinvokeImpl';$cc=[Reflection.CallingConventions]::Standard;$nc=[Runtime.InteropServices.CallingConvention]::Winapi;$cs=[Runtime.InteropServices.CharSet]::Auto;[void]$a.DefinePInvokeMethod('GetStdHandle','kernel32.dll',$f,$cc,[IntPtr],@([int]),$nc,$cs);[void]$a.DefinePInvokeMethod('GetConsoleMode','kernel32.dll',$f,$cc,[bool],@([IntPtr],[uint32].MakeByRefType()),$nc,$cs);[void]$a.DefinePInvokeMethod('SetConsoleMode','kernel32.dll',$f,$cc,[bool],@([IntPtr],[uint32]),$nc,$cs);$t=$a.CreateType();$h=$t::GetStdHandle(-10);[uint32]$m=0;if($t::GetConsoleMode($h,[ref]$m)){[void]$t::SetConsoleMode($h, (($m -band -bnot 64) -bor 128))}}catch{}";

/**
 * Disables Windows console QuickEdit mode on the inherited stdin handle to prevent accidental console clicks from freezing stdout/stderr.
 * @param {{
 *   platform?: string,
 *   stdinIsTTY?: boolean,
 *   env?: Record<string, string | undefined> | NodeJS.ProcessEnv,
 *   spawnFn?: typeof spawn,
 * }} [opts]
 * @returns {{ attempted: boolean, reason: string }}
 */
export function disableWindowsQuickEdit({
    platform = process.platform,
    stdinIsTTY = Boolean(process.stdin?.isTTY),
    env = process.env,
    spawnFn = spawn,
} = {}) {
    if (platform !== 'win32') return { attempted: false, reason: 'non_windows' };
    if (!stdinIsTTY) return { attempted: false, reason: 'non_tty' };
    if (env?.ST_LAGFIX_KEEP_QUICKEDIT === '1') return { attempted: false, reason: 'opt_out' };
    if (env?.ST_LAGFIX_QUICKEDIT_DISABLED === '1') return { attempted: false, reason: 'already_disabled' };
    try {
        const child = spawnFn(
            'powershell.exe',
            ['-NoProfile', '-NonInteractive', '-Command', WIN32_DISABLE_QUICKEDIT_PS],
            { stdio: ['inherit', 'ignore', 'ignore'], windowsHide: false },
        );
        const timer = setTimeout(() => {
            try { child?.kill?.(); } catch {}
        }, 5000);
        /** @type {any} */ (timer).unref?.();
        const clearTimer = () => {
            clearTimeout(timer);
        };
        if (typeof child?.once === 'function') {
            child.once('exit', clearTimer);
            child.once('error', clearTimer);
        } else if (typeof child?.on === 'function') {
            child.on('exit', clearTimer);
            child.on('error', clearTimer);
        }
        child?.unref?.();
        return { attempted: true, reason: 'spawned' };
    } catch {
        return { attempted: false, reason: 'spawn_error' };
    }
}
const AUTO_BASELINE_MAX_BOOT_MS = 30000;
const WI_INDEX_CACHE_MAX = 8;
const PRECONNECT_COOLDOWN_MS = 45000;
const PRECONNECT_CACHE_MAX = 64;
const PRECONNECT_TIMEOUT_MS = 3000;
const IMG_PROXY_MIN_WIDTH = 128;
const IMG_PROXY_MAX_WIDTH = 2048;
const IMG_PROXY_DEFAULT_WIDTH = 960;
const IMG_PROXY_MIN_BYTES = 100 * 1024;
const IMG_PROXY_MAX_INPUT_BYTES = 32 * 1024 * 1024;
const IMG_PROXY_MAX_PIXELS = 64_000_000;
const IMG_PROXY_CACHE_MAX_ENTRIES = 64;
const IMG_PROXY_CACHE_MAX_BYTES = 32 * 1024 * 1024;
const IMG_PROXY_WEBP_QUALITY = 86;
let _atomicSeq = 0;

const IMG_PROXY_ANIMATED_EXTS = new Set(['.gif', '.apng', '.mp4', '.webm']);
/** @type {Readonly<Record<string, string>>} */
const IMG_PROXY_MIME_MAP = Object.freeze({
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
    '.apng': 'image/apng',
    '.bmp': 'image/bmp',
    '.avif': 'image/avif',
    '.tif': 'image/tiff',
    '.tiff': 'image/tiff',
    '.mp4': 'video/mp4',
    '.webm': 'video/webm',
});

/**
 * Clamps the requested display-proxy image width to [128, 2048].
 * @param {unknown} rawW
 * @param {number} [fallback]
 * @returns {number}
 */
export function clampProxyWidth(rawW, fallback = IMG_PROXY_DEFAULT_WIDTH) {
    const parsed = Number.parseInt(String(rawW ?? ''), 10);
    if (!Number.isFinite(parsed) || Number.isNaN(parsed)) return fallback;
    return Math.max(IMG_PROXY_MIN_WIDTH, Math.min(IMG_PROXY_MAX_WIDTH, parsed));
}

/**
 * Detects animated GIF, animated WebP (VP8X animation bit / ANIM / ANMF RIFF chunks), APNG (acTL chunk before IDAT), or animated/video extensions.
 * @param {Buffer | Uint8Array | null | undefined} buf
 * @param {string} [ext]
 * @returns {boolean}
 */
export function isAnimatedImageBuffer(buf, ext = '') {
    const cleanExt = String(ext || '').toLowerCase();
    if (IMG_PROXY_ANIMATED_EXTS.has(cleanExt)) return true;
    if (!buf || buf.length < 8) return false;
    const nodeBuf = Buffer.isBuffer(buf) ? buf : Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength);

    if (nodeBuf.length >= 6) {
        const sig6 = nodeBuf.subarray(0, 6).toString('latin1');
        if (sig6 === 'GIF87a' || sig6 === 'GIF89a') {
            return true;
        }
    }

    if (
        nodeBuf.length >= 12
        && nodeBuf.subarray(0, 4).toString('latin1') === 'RIFF'
        && nodeBuf.subarray(8, 12).toString('latin1') === 'WEBP'
    ) {
        let offset = 12;
        while (offset + 8 <= nodeBuf.length) {
            const chunkType = nodeBuf.subarray(offset, offset + 4).toString('latin1');
            const chunkSize = nodeBuf.readUInt32LE(offset + 4);
            if (chunkType === 'ANIM' || chunkType === 'ANMF') return true;
            if (chunkType === 'VP8X' && chunkSize >= 1 && offset + 8 < nodeBuf.length) {
                if ((nodeBuf[offset + 8] & 0x02) !== 0) return true;
            }
            const nextOffset = offset + 8 + chunkSize + (chunkSize & 1);
            if (nextOffset <= offset || nextOffset > nodeBuf.length) break;
            offset = nextOffset;
        }
        return false;
    }

    if (
        nodeBuf.length >= 8
        && nodeBuf[0] === 0x89 && nodeBuf[1] === 0x50 && nodeBuf[2] === 0x4e && nodeBuf[3] === 0x47
        && nodeBuf[4] === 0x0d && nodeBuf[5] === 0x0a && nodeBuf[6] === 0x1a && nodeBuf[7] === 0x0a
    ) {
        let offset = 8;
        while (offset + 8 <= nodeBuf.length) {
            const chunkLen = nodeBuf.readUInt32BE(offset);
            const chunkType = nodeBuf.subarray(offset + 4, offset + 8).toString('latin1');
            if (chunkType === 'acTL') return true;
            if (chunkType === 'IDAT' || chunkType === 'IEND') break;
            const nextOffset = offset + 12 + chunkLen;
            if (chunkLen > nodeBuf.length || nextOffset <= offset) break;
            offset = nextOffset;
        }
        return false;
    }

    return false;
}

/**
 * Checks whether a path string contains ASCII control characters or backslashes.
 * @param {string} str
 * @returns {boolean}
 */
function hasUnsafeSrcChars(str) {
    for (let i = 0; i < str.length; i++) {
        const code = str.charCodeAt(i);
        if (code <= 0x1f || code === 0x7f || code === 0x5c) return true;
    }
    return false;
}

/** @typedef {'userImages' | 'backgrounds' | 'characters' | 'avatars'} ImgProxyRootKey */
/** @typedef {{ userImages?: string, backgrounds?: string, characters?: string, avatars?: string, root?: string }} ImgProxyDirs */

/** @type {ReadonlyArray<{ rawPrefix: string, rootKey: ImgProxyRootKey }>} */
const IMG_PROXY_ROOT_PREFIXES = Object.freeze([
    { rawPrefix: '/user/images/', rootKey: 'userImages' },
    { rawPrefix: '/backgrounds/', rootKey: 'backgrounds' },
    { rawPrefix: '/characters/', rootKey: 'characters' },
    { rawPrefix: '/User%20Avatars/', rootKey: 'avatars' },
    { rawPrefix: '/User Avatars/', rootKey: 'avatars' },
]);

/** @type {Readonly<Record<ImgProxyRootKey, readonly string[]>>} */
const IMG_PROXY_ROOT_SUBFOLDERS = Object.freeze({
    userImages: Object.freeze(['user', 'images']),
    backgrounds: Object.freeze(['backgrounds']),
    characters: Object.freeze(['characters']),
    avatars: Object.freeze(['User Avatars']),
});

/**
 * Resolves and validates a local SillyTavern image path across allowed roots against traversal, symlink escapes, and non-raster extensions.
 * @param {unknown} srcRaw
 * @param {string | ImgProxyDirs | null | undefined} dirsOrBaseDir
 * @returns {{ ok: true, filePath: string, realTarget: string, rootKey: ImgProxyRootKey, relPath: string, ext: string, mime: string, stat: import('node:fs').Stats } | { ok: false, status: number, error: string }}
 */
export function resolveProxyImagePath(srcRaw, dirsOrBaseDir) {
    if (typeof srcRaw !== 'string' || !srcRaw.trim()) {
        return { ok: false, status: 400, error: 'Missing src parameter' };
    }
    if (hasUnsafeSrcChars(srcRaw)) {
        return { ok: false, status: 400, error: 'Invalid characters in src' };
    }
    const trimmed = srcRaw.trim();
    const matched = IMG_PROXY_ROOT_PREFIXES.find((entry) => trimmed.startsWith(entry.rawPrefix));
    if (!matched) {
        return { ok: false, status: 400, error: 'src must be under an allowed local image root' };
    }
    const rawRel = trimmed.slice(matched.rawPrefix.length);
    if (!rawRel || rawRel.startsWith('/')) {
        return { ok: false, status: 400, error: 'Invalid relative image path' };
    }
    for (const rawSeg of rawRel.split('/')) {
        if (!rawSeg || rawSeg === '.' || rawSeg === '..' || rawSeg.includes(':')) {
            return { ok: false, status: 403, error: 'Path traversal is not allowed' };
        }
    }
    let decodedRel;
    try {
        decodedRel = decodeURIComponent(rawRel);
    } catch {
        return { ok: false, status: 400, error: 'Malformed src encoding' };
    }
    if (hasUnsafeSrcChars(decodedRel)) {
        return { ok: false, status: 400, error: 'Invalid characters in src' };
    }
    if (!decodedRel || decodedRel.startsWith('/')) {
        return { ok: false, status: 400, error: 'Invalid relative image path' };
    }
    const segments = decodedRel.split('/');
    for (const seg of segments) {
        if (!seg || seg === '.' || seg === '..' || seg.includes(':')) {
            return { ok: false, status: 403, error: 'Path traversal is not allowed' };
        }
    }
    const ext = path.extname(segments[segments.length - 1]).toLowerCase();
    const mime = Object.hasOwn(IMG_PROXY_MIME_MAP, ext) ? IMG_PROXY_MIME_MAP[ext] : '';
    if (!mime) {
        return { ok: false, status: 400, error: 'Unsupported image format' };
    }

    const { rootKey } = matched;
    /** @type {string | undefined} */
    let baseDir;
    if (typeof dirsOrBaseDir === 'string') {
        baseDir = rootKey === 'userImages' ? dirsOrBaseDir : undefined;
    } else if (dirsOrBaseDir && typeof dirsOrBaseDir === 'object') {
        const direct = dirsOrBaseDir[rootKey];
        if (typeof direct === 'string' && direct.trim()) {
            baseDir = direct;
        } else if (typeof dirsOrBaseDir.root === 'string' && dirsOrBaseDir.root.trim()) {
            baseDir = path.join(dirsOrBaseDir.root, ...IMG_PROXY_ROOT_SUBFOLDERS[rootKey]);
        }
    }

    if (!baseDir || typeof baseDir !== 'string') {
        return { ok: false, status: 404, error: `${rootKey} directory unavailable` };
    }
    let realBase;
    try {
        realBase = fs.realpathSync(baseDir);
    } catch {
        return { ok: false, status: 404, error: `${rootKey} directory not found` };
    }
    const basePrefix = realBase.endsWith(path.sep) ? realBase : `${realBase}${path.sep}`;
    const candidate = path.resolve(realBase, ...segments);
    const normBase = process.platform === 'win32' ? basePrefix.toLowerCase() : basePrefix;
    const normCandidate = process.platform === 'win32' ? candidate.toLowerCase() : candidate;
    if (!normCandidate.startsWith(normBase)) {
        return { ok: false, status: 403, error: `Path outside ${rootKey} is forbidden` };
    }
    let realTarget;
    try {
        realTarget = fs.realpathSync(candidate);
    } catch {
        return { ok: false, status: 404, error: 'Image not found' };
    }
    const normTarget = process.platform === 'win32' ? realTarget.toLowerCase() : realTarget;
    if (!normTarget.startsWith(normBase)) {
        return { ok: false, status: 403, error: `Symlink escape outside ${rootKey} is forbidden` };
    }
    const realExt = path.extname(realTarget).toLowerCase();
    const realMime = Object.hasOwn(IMG_PROXY_MIME_MAP, realExt) ? IMG_PROXY_MIME_MAP[realExt] : '';
    if (!realMime) {
        return { ok: false, status: 403, error: 'Resolved target has unsupported image format' };
    }
    let stat;
    try {
        stat = fs.statSync(realTarget);
    } catch {
        return { ok: false, status: 404, error: 'Image not found' };
    }
    if (!stat.isFile()) {
        return { ok: false, status: 404, error: 'Target is not a file' };
    }
    return {
        ok: true,
        filePath: realTarget,
        realTarget,
        rootKey,
        relPath: segments.join('/'),
        ext: realExt,
        mime: realMime,
        stat,
    };
}

/**
 * Sends an image-proxy response with nosniff, ETag 304 support, and proxy status header.
 * @param {any} req
 * @param {any} res
 * @param {Buffer} buf
 * @param {string} contentType
 * @param {string} etag
 * @param {string} proxyStatus
 * @returns {number}
 */
function sendImgProxyResponse(req, res, buf, contentType, etag, proxyStatus) {
    res.setHeader?.('X-Content-Type-Options', 'nosniff');
    res.setHeader?.('Cache-Control', 'private, max-age=3600');
    res.setHeader?.('ETag', etag);
    res.setHeader?.('X-ST-Img-Proxy', proxyStatus);
    const inm = req?.headers?.['if-none-match'];
    if (typeof inm === 'string' && inm === etag) {
        if (typeof res.sendStatus === 'function') res.sendStatus(304);
        else res.status(304).end();
        return 0;
    }
    res.setHeader?.('Content-Type', contentType);
    res.status(200).end(buf);
    return buf.length;
}

/**
 * Dynamically imports a package from Node resolution or `<serverDirectory>/node_modules`.
 * @param {string} pkgName
 * @param {string} serverDirectory
 * @returns {Promise<any>}
 */
async function importStPackage(pkgName, serverDirectory) {
    try {
        return await import(pkgName);
    } catch {
        const esmEntry = path.join(serverDirectory, 'node_modules', ...pkgName.split('/'), 'dist', 'esm', 'index.js');
        if (fs.existsSync(esmEntry)) {
            return await import(pathToFileURL(esmEntry).href);
        }
        return null;
    }
}

/**
 * Lazily loads SillyTavern's bundled Jimp (preferring `src/jimp.js`, falling back to `@jimp/*` only when WebP + PNG + JPEG all resolve).
 * @param {string} serverDirectory
 * @param {{ importPkg?: (pkgName: string, serverDirectory: string) => Promise<any> }} [opts]
 * @returns {() => Promise<any>}
 */
export function createLazyJimpLoader(serverDirectory, opts = {}) {
    const loadPkg = typeof opts.importPkg === 'function' ? opts.importPkg : importStPackage;
    /** @type {Promise<any> | null} */
    let loadPromise = null;
    return () => {
        if (loadPromise) return loadPromise;
        loadPromise = (async () => {
            try {
                const stJimpPath = path.join(serverDirectory, 'src', 'jimp.js');
                if (fs.existsSync(stJimpPath)) {
                    const stJimpMod = await import(pathToFileURL(stJimpPath).href);
                    const bundled = stJimpMod?.Jimp || stJimpMod?.default;
                    if (bundled && typeof bundled.read === 'function') return bundled;
                }
            } catch {}
            try {
                const [coreMod, resizeMod, webpMod, wasmPngMod, jsPngMod, wasmJpegMod, jsJpegMod] = await Promise.all([
                    loadPkg('@jimp/core', serverDirectory),
                    loadPkg('@jimp/plugin-resize', serverDirectory),
                    loadPkg('@jimp/wasm-webp', serverDirectory),
                    loadPkg('@jimp/wasm-png', serverDirectory),
                    loadPkg('@jimp/js-png', serverDirectory),
                    loadPkg('@jimp/wasm-jpeg', serverDirectory),
                    loadPkg('@jimp/js-jpeg', serverDirectory),
                ]);
                const createJimp = coreMod?.createJimp;
                const resizeMethods = resizeMod?.methods;
                const webpFmt = webpMod?.default;
                const pngFmt = wasmPngMod?.default || jsPngMod?.default;
                const jpegFmt = wasmJpegMod?.default || jsJpegMod?.default;
                if (
                    typeof createJimp === 'function'
                    && resizeMethods
                    && typeof webpFmt === 'function'
                    && typeof pngFmt === 'function'
                    && typeof jpegFmt === 'function'
                ) {
                    const formats = [webpFmt, pngFmt, jpegFmt];
                    const optionalPkgs = ['@jimp/wasm-avif', '@jimp/js-bmp', '@jimp/js-tiff'];
                    const optionalMods = await Promise.all(optionalPkgs.map((p) => loadPkg(p, serverDirectory)));
                    for (const mod of optionalMods) {
                        if (typeof mod?.default === 'function') formats.push(mod.default);
                    }
                    return createJimp({ formats, plugins: [resizeMethods] });
                }
            } catch {}
            return null;
        })();
        return loadPromise;
    };
}

/**
 * Checks whether an IPv4 octet tuple falls into private, loopback, link-local, carrier-grade NAT, or multicast ranges.
 * @param {number} a
 * @param {number} b
 * @returns {boolean}
 */
function isBlockedIpv4Octets(a, b) {
    return (
        a === 0
        || a === 10
        || a === 127
        || (a === 100 && b >= 64 && b <= 127)
        || (a === 169 && b === 254)
        || (a === 172 && b >= 16 && b <= 31)
        || (a === 192 && b === 168)
        || a >= 224
    );
}

/**
 * Parses an IPv6 literal (including dotted-quad tails) into eight 16-bit integer groups.
 * @param {string} raw
 * @returns {number[] | null}
 */
function parseIpv6Groups(raw) {
    const clean = raw.toLowerCase().split('%')[0];
    const [headRaw, tailRaw, extra] = clean.split('::');
    if (extra !== undefined) return null;
    const parsePart = (/** @type {string} */ part) => {
        if (!part) return /** @type {number[]} */ ([]);
        const tokens = part.split(':');
        /** @type {number[]} */
        const out = [];
        for (let i = 0; i < tokens.length; i++) {
            const tok = tokens[i];
            if (tok.includes('.')) {
                if (i !== tokens.length - 1) return null;
                const octs = tok.split('.').map(Number);
                if (octs.length !== 4 || octs.some((o) => !Number.isInteger(o) || o < 0 || o > 255)) return null;
                out.push((octs[0] << 8) | octs[1], (octs[2] << 8) | octs[3]);
            } else {
                const n = Number.parseInt(tok, 16);
                if (!Number.isInteger(n) || n < 0 || n > 0xffff) return null;
                out.push(n);
            }
        }
        return out;
    };
    const head = parsePart(headRaw || '');
    const tail = tailRaw !== undefined ? parsePart(tailRaw) : [];
    if (!head || !tail) return null;
    if (tailRaw === undefined) {
        return head.length === 8 ? head : null;
    }
    const missing = 8 - head.length - tail.length;
    if (missing < 0) return null;
    return [...head, ...new Array(missing).fill(0), ...tail];
}

/**
 * Rejects loopback, private, link-local, metadata, unspecified, ULA, multicast, and embedded IPv4-mapped private addresses.
 * @param {string} address
 * @returns {boolean}
 */
export function isPrivateOrBlockedIp(address) {
    const clean = String(address || '').trim().replace(/^\[(.*)\]$/, '$1');
    const family = net.isIP(clean);
    if (family === 4) {
        const octs = clean.split('.').map(Number);
        return isBlockedIpv4Octets(octs[0], octs[1]);
    }
    if (family === 6) {
        const g = parseIpv6Groups(clean);
        if (!g) return true;
        const isAllZero = g.every((v) => v === 0);
        if (isAllZero) return true;
        const isV4Compatible = g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0;
        if (isV4Compatible) return true;
        if (g[0] === 0x2002) return true;
        if ((g[0] & 0xfe00) === 0xfc00) return true;
        if ((g[0] & 0xffc0) === 0xfe80) return true;
        if ((g[0] & 0xffc0) === 0xfec0) return true;
        if ((g[0] & 0xff00) === 0xff00) return true;
        const isV4Mapped = g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0xffff;
        if (isV4Mapped) {
            return isBlockedIpv4Octets(g[6] >> 8, g[6] & 0xff);
        }
        const isNat64 = g[0] === 0x0064 && g[1] === 0xff9b && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0;
        if (isNat64) {
            return isBlockedIpv4Octets(g[6] >> 8, g[6] & 0xff);
        }
        return false;
    }
    return true;
}

/**
 * @param {string} hostname
 * @returns {Promise<Array<{ address: string, family: number }>>}
 */
async function defaultLookupAll(hostname) {
    return await dns.promises.lookup(hostname, { all: true, verbatim: true });
}

/**
 * Validates an HTTPS LLM origin/URL against private-network SSRF and DNS rebinding.
 * @param {string} rawTarget
 * @param {(hostname: string) => Promise<Array<{ address: string, family: number }>>} [lookupFn]
 * @returns {Promise<{ ok: true, origin: string, hostname: string, port: number, address: string, family: number } | { ok: false, status: number, error: string }>}
 */
export async function validatePreconnectTarget(rawTarget, lookupFn = defaultLookupAll) {
    if (typeof rawTarget !== 'string' || !rawTarget.trim()) {
        return { ok: false, status: 400, error: 'Missing HTTPS URL or origin' };
    }
    /** @type {URL} */
    let parsed;
    try {
        parsed = new URL(rawTarget.trim());
    } catch {
        return { ok: false, status: 400, error: 'Invalid URL' };
    }
    if (parsed.protocol !== 'https:') {
        return { ok: false, status: 400, error: 'Only HTTPS targets are allowed' };
    }
    if (parsed.username || parsed.password) {
        return { ok: false, status: 400, error: 'Credentials in URL are not allowed' };
    }
    const hostname = parsed.hostname.replace(/^\[(.*)\]$/, '$1').toLowerCase().replace(/\.+$/, '');
    if (!hostname) {
        return { ok: false, status: 400, error: 'Missing hostname' };
    }
    if (hostname === 'localhost' || hostname.endsWith('.localhost') || hostname.endsWith('.local') || hostname.endsWith('.internal')) {
        return { ok: false, status: 403, error: 'Blocked private host' };
    }
    const port = parsed.port ? Number(parsed.port) : 443;
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
        return { ok: false, status: 400, error: 'Invalid port' };
    }
    const literalFamily = net.isIP(hostname);
    if (literalFamily !== 0) {
        if (isPrivateOrBlockedIp(hostname)) {
            return { ok: false, status: 403, error: 'Blocked private IP address' };
        }
        return { ok: true, origin: parsed.origin, hostname, port, address: hostname, family: literalFamily };
    }
    /** @type {Array<{ address: string, family: number }>} */
    let records;
    try {
        records = await lookupFn(hostname);
    } catch {
        return { ok: false, status: 403, error: 'Unable to resolve host' };
    }
    if (!Array.isArray(records) || records.length === 0) {
        return { ok: false, status: 403, error: 'Unable to resolve host' };
    }
    for (const rec of records) {
        if (!rec?.address || isPrivateOrBlockedIp(rec.address)) {
            return { ok: false, status: 403, error: 'Blocked private IP address' };
        }
    }
    const first = records[0];
    return {
        ok: true,
        origin: parsed.origin,
        hostname,
        port,
        address: first.address,
        family: net.isIP(first.address) || first.family || 4,
    };
}

/**
 * Opens a credential-free TLS keep-alive socket pinned to the already-validated IP address.
 * @param {{ origin: string, hostname: string, port: number, address: string, family: number }} target
 * @param {typeof https.request} [httpsRequestFn]
 * @returns {Promise<boolean>}
 */
export function defaultTlsWarmup(target, httpsRequestFn = https.request) {
    return new Promise((resolve) => {
        let settled = false;
        const done = (/** @type {boolean} */ ok) => {
            if (!settled) {
                settled = true;
                resolve(ok);
            }
        };
        const req = httpsRequestFn({
            method: 'HEAD',
            hostname: target.hostname,
            servername: net.isIP(target.hostname) ? undefined : target.hostname,
            port: target.port,
            path: '/',
            agent: https.globalAgent,
            timeout: PRECONNECT_TIMEOUT_MS,
            headers: {},
            // Pin socket connect to the validated IP to prevent DNS rebinding TOCTOU.
            lookup: (_host, opts, cb) => {
                if (opts && typeof opts === 'object' && opts.all) {
                    cb(null, [{ address: target.address, family: target.family }]);
                } else {
                    cb(null, target.address, target.family);
                }
            },
        }, (res) => {
            res.resume();
            done(true);
        });
        req.on('timeout', () => {
            req.destroy();
            done(false);
        });
        req.on('error', () => done(false));
        req.end();
    });
}

const TOKENIZER_ASSET_MAP = new Map([
    ['tiktoken_bg.wasm', { rel: ['node_modules', 'tiktoken', 'lite', 'tiktoken_bg.wasm'], contentType: 'application/wasm' }],
    ['tiktoken_bg.js', { rel: ['node_modules', 'tiktoken', 'lite', 'tiktoken_bg.js'], contentType: 'application/javascript; charset=utf-8' }],
    ['cl100k_base.json', { rel: ['node_modules', 'tiktoken', 'encoders', 'cl100k_base.json'], contentType: 'application/json; charset=utf-8' }],
    ['o200k_base.json', { rel: ['node_modules', 'tiktoken', 'encoders', 'o200k_base.json'], contentType: 'application/json; charset=utf-8' }],
    ['p50k_base.json', { rel: ['node_modules', 'tiktoken', 'encoders', 'p50k_base.json'], contentType: 'application/json; charset=utf-8' }],
    ['p50k_edit.json', { rel: ['node_modules', 'tiktoken', 'encoders', 'p50k_edit.json'], contentType: 'application/json; charset=utf-8' }],
    ['r50k_base.json', { rel: ['node_modules', 'tiktoken', 'encoders', 'r50k_base.json'], contentType: 'application/json; charset=utf-8' }],
    ['gpt2.json', { rel: ['node_modules', 'tiktoken', 'encoders', 'gpt2.json'], contentType: 'application/json; charset=utf-8' }],
    ['model_to_encoding.json', { rel: ['node_modules', 'tiktoken', 'model_to_encoding.json'], contentType: 'application/json; charset=utf-8' }],
    ['web-tokenizers.js', { rel: ['node_modules', '@agnai', 'web-tokenizers', 'lib', 'index.js'], contentType: 'application/javascript; charset=utf-8' }],
    ['claude.json', { rel: ['src', 'tokenizers', 'claude.json'], contentType: 'application/json; charset=utf-8' }],
    ['llama3.json', { rel: ['src', 'tokenizers', 'llama3.json'], contentType: 'application/json; charset=utf-8' }],
    ['gemma.model', { rel: ['src', 'tokenizers', 'gemma.model'], contentType: 'application/octet-stream' }],
    ['llama.model', { rel: ['src', 'tokenizers', 'llama.model'], contentType: 'application/octet-stream' }],
    ['mistral.model', { rel: ['src', 'tokenizers', 'mistral.model'], contentType: 'application/octet-stream' }],
    ['yi.model', { rel: ['src', 'tokenizers', 'yi.model'], contentType: 'application/octet-stream' }],
    ['jamba.model', { rel: ['src', 'tokenizers', 'jamba.model'], contentType: 'application/octet-stream' }],
    ['nerdstash.model', { rel: ['src', 'tokenizers', 'nerdstash.model'], contentType: 'application/octet-stream' }],
    ['nerdstash_v2.model', { rel: ['src', 'tokenizers', 'nerdstash_v2.model'], contentType: 'application/octet-stream' }],
    ['deepseek.json', { cacheFile: 'deepseek.json', fromDataCache: true, contentType: 'application/json; charset=utf-8' }],
    ['qwen2.json', { cacheFile: 'qwen2.json', fromDataCache: true, contentType: 'application/json; charset=utf-8' }],
    ['command-r.json', { cacheFile: 'command-r.json', fromDataCache: true, contentType: 'application/json; charset=utf-8' }],
    ['command-a.json', { cacheFile: 'command-a.json', fromDataCache: true, contentType: 'application/json; charset=utf-8' }],
    ['nemo.json', { cacheFile: 'nemo.json', fromDataCache: true, contentType: 'application/json; charset=utf-8' }],
]);

/**
 * @param {string} serverDirectory
 * @param {string | null} [explicitDataRoot]
 * @returns {string}
 */
function resolveStDataCacheDir(serverDirectory, explicitDataRoot = null) {
    if (explicitDataRoot) {
        return path.resolve(explicitDataRoot, '_cache');
    }
    if (typeof globalThis.DATA_ROOT === 'string' && globalThis.DATA_ROOT.trim()) {
        return path.resolve(serverDirectory, globalThis.DATA_ROOT.trim(), '_cache');
    }
    let dataRoot = './data';
    try {
        const cfgPath = path.join(serverDirectory, 'config.yaml');
        if (fs.existsSync(cfgPath)) {
            const raw = fs.readFileSync(cfgPath, 'utf8');
            const m = raw.match(/^dataRoot:\s*['"]?([^'"#\r\n]+)['"]?/m);
            if (m && m[1]?.trim()) dataRoot = m[1].trim();
        }
    } catch {}
    return path.resolve(serverDirectory, dataRoot, '_cache');
}

const NUMERIC_FIELDS = [
    'bootMs',
    'appReadyMs',
    'avgFps',
    'p95FrameMs',
    'maxLongTaskMs',
    'domNodes',
    'jsHeapMB',
    'decodedImgMB',
    'dehydratedMesCount',
    'avgSaveMs',
    'cdnHits',
    'cdnDedups',
    'abortedSwitches',
    'blockedDupSaves',
];

/**
 * @param {any} rawVal
 * @returns {number | null}
 */
function toNonNegFinite(rawVal) {
    if (rawVal === null || rawVal === undefined || rawVal === '' || typeof rawVal === 'boolean') return null;
    const val = Number(rawVal);
    return Number.isFinite(val) && val >= 0 ? val : null;
}

/**
 * @param {Record<string, any>} [raw]
 * @returns {Record<string, any>}
 */
export function sanitizeTelemetrySnapshot(raw = {}) {
    /** @type {Record<string, any>} */
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const tsVal = toNonNegFinite(src.timestamp);
    const rawSurface = typeof src.surface === 'string' ? src.surface.trim().toLowerCase() : '';
    const out = {
        timestamp: tsVal !== null && tsVal > 0 ? Math.round(tsVal) : Date.now(),
        surface: rawSurface === 'chat' || rawSurface === 'home' ? rawSurface : '',
        toolVersion: typeof src.toolVersion === 'string'
            ? src.toolVersion.replace(/[^0-9a-zA-Z._-]/g, '').slice(0, 24)
            : '',
        stVersion: typeof src.stVersion === 'string'
            ? src.stVersion.replace(/[^0-9a-zA-Z._-]/g, '').slice(0, 24)
            : '',
        iosThinActive: Boolean(src.iosThinActive),
    };
    for (const key of NUMERIC_FIELDS) {
        const val = toNonNegFinite(src[key]);
        if (val !== null) {
            if (key === 'decodedImgMB') {
                out[key] = +val.toFixed(2);
            } else if (key === 'avgFps' || key === 'p95FrameMs' || key === 'jsHeapMB' || key === 'avgSaveMs') {
                out[key] = +val.toFixed(1);
            } else {
                out[key] = Math.round(val);
            }
        } else {
            out[key] = null;
        }
    }
    return out;
}

/**
 * @param {string} relFromPluginsDir
 * @returns {Promise<any>}
 */
async function importOptionalSidecar(relFromPluginsDir) {
    try {
        return await import(new URL(relFromPluginsDir, import.meta.url).href);
    } catch {
        return null;
    }
}

/**
 * @param {any} req
 * @returns {Promise<Record<string, any>>}
 */
async function ensureBodyParsed(req) {
    if (req.body && typeof req.body === 'object') return req.body;
    if (typeof req.on !== 'function') return {};
    return await new Promise((resolve) => {
        /** @type {Buffer[]} */
        const chunks = [];
        let size = 0;
        let settled = false;
        const done = (val) => {
            if (!settled) {
                settled = true;
                resolve(val);
            }
        };
        req.on('data', (c) => {
            size += c.length;
            if (size > 512 * 1024) {
                done({});
                return;
            }
            chunks.push(c);
        });
        req.on('end', () => {
            try {
                const raw = Buffer.concat(chunks).toString('utf8').trim();
                done(raw ? JSON.parse(raw) : {});
            } catch {
                done({});
            }
        });
        req.on('error', () => done({}));
    });
}

/**
 * @param {string} filePath
 * @param {any} fallback
 * @returns {any}
 */
function readJsonSafe(filePath, fallback) {
    try {
        if (!fs.existsSync(filePath)) return fallback;
        return JSON.parse(fs.readFileSync(filePath, 'utf8'));
    } catch {
        return fallback;
    }
}

/**
 * @param {string} filePath
 * @param {any} doc
 */
function writeJsonAtomic(filePath, doc) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmp = `${filePath}.${process.pid}.${Date.now()}.${++_atomicSeq}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(doc, null, 2), 'utf8');
    fs.renameSync(tmp, filePath);
}

/**
 * @param {string} publicRoot
 * @param {string | null} [userExtDir]
 * @returns {{ extensions: Array<{ type: string, name: string }>, manifests: Record<string, any> }}
 */
function collectFallbackManifests(publicRoot, userExtDir = null) {
    const extRoot = path.join(publicRoot, 'scripts', 'extensions');
    const globalExtDir = path.join(extRoot, 'third-party');
    const manifests = Object.create(null);
    const extensions = [];
    const seenThirdParty = new Set();

    if (fs.existsSync(extRoot)) {
        for (const e of fs.readdirSync(extRoot, { withFileTypes: true })) {
            if (!e.isDirectory() || e.name === 'third-party') continue;
            const parsed = readJsonSafe(path.join(extRoot, e.name, 'manifest.json'), null);
            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue;
            extensions.push({ type: 'system', name: e.name });
            manifests[e.name] = parsed;
        }
    }

    if (userExtDir && fs.existsSync(userExtDir)) {
        for (const e of fs.readdirSync(userExtDir, { withFileTypes: true })) {
            if (!e.isDirectory()) continue;
            const parsed = readJsonSafe(path.join(userExtDir, e.name, 'manifest.json'), null);
            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue;
            const key = `third-party/${e.name}`;
            seenThirdParty.add(key);
            extensions.push({ type: 'local', name: key });
            manifests[key] = parsed;
        }
    }

    if (fs.existsSync(globalExtDir)) {
        for (const e of fs.readdirSync(globalExtDir, { withFileTypes: true })) {
            if (!e.isDirectory()) continue;
            const key = `third-party/${e.name}`;
            if (seenThirdParty.has(key)) continue;
            const parsed = readJsonSafe(path.join(globalExtDir, e.name, 'manifest.json'), null);
            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue;
            extensions.push({ type: 'global', name: key });
            manifests[key] = parsed;
        }
    }

    return { extensions, manifests };
}

/**
 * @returns {string}
 */
function resolveDefaultServerDir() {
    try {
        return path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
    } catch {
        return process.cwd();
    }
}

/**
 * @param {string} serverDirectory
 * @param {Record<string, any>} [deps]
 * @returns {boolean}
 */
function resolveEnableUserAccounts(serverDirectory, deps = {}) {
    if (typeof deps.enableUserAccounts === 'boolean') return deps.enableUserAccounts;
    if (typeof globalThis.__ST_ENABLE_USER_ACCOUNTS__ === 'boolean') return globalThis.__ST_ENABLE_USER_ACCOUNTS__;
    try {
        const cfgPath = path.join(serverDirectory, 'config.yaml');
        if (fs.existsSync(cfgPath)) {
            const raw = fs.readFileSync(cfgPath, 'utf8');
            return /^enableUserAccounts:\s*true\b/m.test(raw);
        }
    } catch {}
    return false;
}

/**
 * @param {string} serverDirectory
 * @param {Record<string, any>} [deps]
 * @returns {string}
 */
function resolveTelemetryPath(serverDirectory, deps = {}) {
    if (deps.telemetryPath) return path.resolve(deps.telemetryPath);
    const baseData = deps.dataRoot || globalThis.DATA_ROOT || path.join(serverDirectory, 'data');
    return path.join(path.resolve(baseData), '_cache', 'st-v10-telemetry.json');
}

const LAN_VIRTUAL_ADAPTER_RE = /vEthernet|WSL|Hyper-V|VMware|VirtualBox|Docker|Loopback|Npcap|Tailscale|WireGuard|\bwg\d+\b|ZeroTier|Radmin|Hamachi|TAP|TUN/i;

/**
 * @param {unknown} rawAddr
 * @returns {boolean}
 */
function isLoopbackAddress(rawAddr) {
    const clean = String(rawAddr ?? '').trim().toLowerCase();
    return clean === '127.0.0.1' || clean === '::1' || clean === '::ffff:127.0.0.1';
}

/**
 * @param {Record<string, unknown> | null | undefined} headers
 * @returns {boolean}
 */
function hasProxyForwardHeaders(headers) {
    if (!headers || typeof headers !== 'object') return false;
    for (const [key, val] of Object.entries(headers)) {
        const lower = key.toLowerCase();
        if (lower !== 'x-forwarded-for' && lower !== 'x-real-ip' && lower !== 'forwarded') continue;
        if (Array.isArray(val)) {
            if (val.some((item) => String(item ?? '').trim().length > 0)) return true;
        } else if (String(val ?? '').trim().length > 0) {
            return true;
        }
    }
    return false;
}

/**
 * Verifies that an incoming HTTP request originated directly from loopback with no proxy forwarding headers.
 * @param {any} req
 * @returns {boolean}
 */
export function isLoopbackRequest(req) {
    if (!req || typeof req !== 'object') return false;
    if (hasProxyForwardHeaders(req.headers)) return false;
    const socketAddr = String(req.socket?.remoteAddress || req.connection?.remoteAddress || '').trim();
    const reqIp = String(req.ip || '').trim();
    if (!socketAddr && !reqIp) return false;
    if (socketAddr && !isLoopbackAddress(socketAddr)) return false;
    if (reqIp && !isLoopbackAddress(reqIp)) return false;
    return true;
}

/**
 * @param {string} ip
 * @returns {number[] | null}
 */
function parseLanIpv4Octets(ip) {
    const parts = ip.split('.');
    if (parts.length !== 4) return null;
    /** @type {number[]} */
    const octets = [];
    for (const part of parts) {
        if (!/^\d{1,3}$/.test(part)) return null;
        const n = Number(part);
        if (!Number.isInteger(n) || n < 0 || n > 255) return null;
        octets.push(n);
    }
    return octets;
}

/**
 * @param {number[]} octets
 * @returns {number}
 */
function lanIpv4OctetsToUint32(octets) {
    return (((octets[0] << 24) | (octets[1] << 16) | (octets[2] << 8) | octets[3]) >>> 0);
}

/**
 * @param {number} num
 * @returns {string}
 */
function lanUint32ToIpv4(num) {
    const u = num >>> 0;
    return `${(u >>> 24) & 255}.${(u >>> 16) & 255}.${(u >>> 8) & 255}.${u & 255}`;
}

/**
 * @param {string} netmask
 * @param {string} [cidr]
 * @returns {number}
 */
function computeLanPrefixLength(netmask, cidr) {
    const maskOctets = netmask ? parseLanIpv4Octets(netmask) : null;
    if (maskOctets) {
        let maskInt = lanIpv4OctetsToUint32(maskOctets);
        let bits = 0;
        let sawZero = false;
        for (let i = 0; i < 32; i++) {
            const highBit = (maskInt & 0x80000000) !== 0;
            maskInt = (maskInt << 1) >>> 0;
            if (highBit) {
                if (sawZero) return 24;
                bits++;
            } else {
                sawZero = true;
            }
        }
        return bits;
    }
    if (typeof cidr === 'string') {
        const m = cidr.match(/\/(\d{1,2})$/);
        if (m) {
            const p = Number(m[1]);
            if (Number.isInteger(p) && p >= 0 && p <= 32) return p;
        }
    }
    return 24;
}

/**
 * @param {number[]} octets
 * @param {number} prefixLen
 * @returns {string}
 */
function computeLanSafeSubnetCidr(octets, prefixLen) {
    const safePrefix = Math.max(24, Math.min(32, prefixLen));
    const safeMask = (0xffffffff << (32 - safePrefix)) >>> 0;
    const netInt = (lanIpv4OctetsToUint32(octets) & safeMask) >>> 0;
    return `${lanUint32ToIpv4(netInt)}/${safePrefix}`;
}

/**
 * @param {string} name
 * @param {number[]} octets
 * @returns {{ isVirtual: boolean, tag: string, score: number }}
 */
function classifyPluginLanAdapter(name, octets) {
    const [a, b, c, d] = octets;
    const isCgnat = a === 100 && b >= 64 && b <= 127;
    const isRadminIp = a === 26;
    const isDockerBridge = a === 172 && b === 17;
    const isVirtual = LAN_VIRTUAL_ADAPTER_RE.test(name) || isCgnat || isRadminIp || isDockerBridge;

    if (isVirtual) {
        let tag = 'VPN / Ảo';
        let score = 15;
        if (/Tailscale/i.test(name) || isCgnat) {
            tag = 'Tailscale / CGNAT';
            score = 25;
        } else if (/Radmin/i.test(name) || isRadminIp) {
            tag = 'Radmin VPN';
            score = 24;
        } else if (/ZeroTier/i.test(name)) {
            tag = 'ZeroTier VPN';
            score = 23;
        } else if (/WireGuard|\bwg\d+\b/i.test(name)) {
            tag = 'WireGuard VPN';
            score = 22;
        } else if (/Hamachi/i.test(name)) {
            tag = 'Hamachi VPN';
            score = 21;
        } else if (/WSL/i.test(name)) {
            tag = 'WSL (Ảo)';
            score = 10;
        } else if (/Hyper-V|vEthernet/i.test(name)) {
            tag = 'Hyper-V (Ảo)';
            score = 10;
        } else if (/VMware/i.test(name)) {
            tag = 'VMware (Ảo)';
            score = 10;
        } else if (/VirtualBox/i.test(name)) {
            tag = 'VirtualBox (Ảo)';
            score = 10;
        } else if (/Docker/i.test(name) || isDockerBridge) {
            tag = 'Docker (Ảo)';
            score = 10;
        }
        return { isVirtual: true, tag, score };
    }

    if (/local area connection\*\s*\d+/i.test(name) || (a === 192 && b === 168 && c === 137 && d === 1)) {
        return { isVirtual: false, tag: 'Điểm phát Wi-Fi', score: 92 };
    }
    if (/remote\s*ndis|rndis|usb\s*ethernet|\busb\d+\b|\brndis\d+\b/i.test(name) || (a === 192 && b === 168 && c === 42)) {
        return { isVirtual: false, tag: 'USB Tethering', score: 102 };
    }
    const is192 = a === 192 && b === 168;
    if ((is192 && c === 43) || (a === 172 && b === 20 && c === 10)) {
        return { isVirtual: false, tag: 'Điểm phát di động', score: is192 ? 98 : 94 };
    }

    const is10 = a === 10;
    const is172Priv = a === 172 && b >= 16 && b <= 31;

    let score = 50;
    if (is192) score = 100;
    else if (is10) score = 90;
    else if (is172Priv) score = 85;

    let tag = (is192 || is10 || is172Priv) ? 'LAN' : 'Mạng khác';
    if (/wi-?fi|wlan|wireless|airport/i.test(name)) {
        tag = 'Wi-Fi';
        score += 8;
    } else if (/ethernet|eth\d|lan|en\d|local area/i.test(name)) {
        tag = 'Ethernet';
        score += 10;
    }

    return { isVirtual: false, tag, score };
}

/**
 * @typedef {{
 *   name: string,
 *   address: string,
 *   netmask: string,
 *   cidr: string,
 *   subnetCidr: string,
 *   isVirtual: boolean,
 *   tag: string,
 *   score: number,
 * }} PluginLanInterface
 */

/**
 * @param {string} str
 * @returns {boolean}
 */
function hasPluginControlOrSpace(str) {
    for (let i = 0; i < str.length; i++) {
        const code = str.charCodeAt(i);
        if (code <= 0x20 || code === 0x7f) return true;
    }
    return /\s/.test(str);
}

/**
 * @param {unknown} rawIp
 * @returns {{ ok: true, address: string, octets: number[] } | { ok: false }}
 */
function validatePluginLanIpv4(rawIp) {
    if (typeof rawIp !== 'string' || !rawIp || hasPluginControlOrSpace(rawIp) || rawIp.includes('*') || rawIp.includes('/')) {
        return { ok: false };
    }
    const parts = rawIp.split('.');
    if (parts.length !== 4 || parts.some((p) => !/^(?:0|[1-9]\d{0,2})$/.test(p))) {
        return { ok: false };
    }
    const octets = parts.map(Number);
    if (octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
        return { ok: false };
    }
    const [a, b, c, d] = octets;
    if (a === 0 || a === 127 || (a === 169 && b === 254) || a >= 224) {
        return { ok: false };
    }
    return { ok: true, address: `${a}.${b}.${c}.${d}`, octets };
}

/**
 * @param {number} prefixLen
 * @returns {string}
 */
function lanPrefixLenToNetmask(prefixLen) {
    const clamped = Number.isInteger(prefixLen) ? Math.max(0, Math.min(32, prefixLen)) : 24;
    const maskInt = clamped === 0 ? 0 : ((0xffffffff << (32 - clamped)) >>> 0);
    return lanUint32ToIpv4(maskInt);
}

/**
 * @param {{ isAndroid?: boolean, platform?: string, env?: Record<string, string | undefined> }} [opts]
 * @returns {boolean}
 */
function resolvePluginIsAndroidHost(opts = {}) {
    if (typeof opts.isAndroid === 'boolean') return opts.isAndroid;
    const hostPlatRaw = typeof opts.platform === 'string' && opts.platform ? opts.platform : process.platform;
    if (hostPlatRaw === 'android') return true;
    if (hostPlatRaw !== 'linux') return false;
    const envObj = opts.env || process.env;
    if (envObj?.TERMUX_VERSION || envObj?.ANDROID_ROOT) return true;
    if (!opts.env) {
        try {
            if (fs.existsSync('/data/data/com.termux/files/home')) return true;
        } catch {}
    }
    return false;
}

/**
 * @param {Record<string, any>} [opts]
 * @returns {boolean}
 */
function shouldRunPluginAndroidFallback(opts = {}) {
    if (opts.force === true || opts.androidFallback === true) return true;
    return resolvePluginIsAndroidHost(opts);
}

/**
 * @param {PluginLanInterface[]} list
 */
function sortPluginLanInterfaces(list) {
    list.sort((a, b) => {
        if (a.isVirtual !== b.isVirtual) return a.isVirtual ? 1 : -1;
        if (b.score !== a.score) return b.score - a.score;
        return a.name.localeCompare(b.name) || a.address.localeCompare(b.address);
    });
}

/**
 * @param {string} name
 * @param {string} rawAddress
 * @param {number} prefixLen
 * @param {Set<string>} seen
 * @param {PluginLanInterface[]} out
 */
function pushPluginFallbackInterface(name, rawAddress, prefixLen, seen, out) {
    const cleanName = String(name || '').trim() || 'wlan0';
    if (cleanName === 'lo') return;
    const checked = validatePluginLanIpv4(String(rawAddress || '').trim());
    if (!checked.ok) return;
    const dedupKey = `${cleanName}::${checked.address}`;
    if (seen.has(dedupKey)) return;
    seen.add(dedupKey);
    const safePrefix = Number.isInteger(prefixLen) && prefixLen >= 1 && prefixLen <= 32 ? prefixLen : 24;
    const netmask = lanPrefixLenToNetmask(safePrefix);
    const cidr = `${checked.address}/${safePrefix}`;
    const subnetCidr = computeLanSafeSubnetCidr(checked.octets, safePrefix);
    const cls = classifyPluginLanAdapter(cleanName, checked.octets);
    out.push({
        name: cleanName,
        address: checked.address,
        netmask,
        cidr,
        subnetCidr,
        isVirtual: cls.isVirtual,
        tag: cls.tag,
        score: cls.score,
    });
}

/**
 * @param {string | Buffer | null | undefined} raw
 * @returns {string}
 */
function toPluginUtf8Text(raw) {
    return Buffer.isBuffer(raw) ? raw.toString('utf8') : String(raw || '');
}

/**
 * @param {{
 *   force?: boolean,
 *   androidFallback?: boolean,
 *   platform?: string,
 *   isAndroid?: boolean,
 *   env?: Record<string, string | undefined>,
 *   execFileSyncFn?: (file: string, args: string[], options?: Record<string, any>) => string | Buffer,
 * }} [opts]
 * @returns {{ primary: PluginLanInterface | null, interfaces: PluginLanInterface[], detectionSource: 'termux-fallback' | 'none' }}
 */
function detectPluginAndroidLanFallback(opts = {}) {
    if (!shouldRunPluginAndroidFallback(opts)) {
        return { primary: null, interfaces: [], detectionSource: 'none' };
    }
    const runSync = opts.execFileSyncFn || execFileSync;
    /** @type {PluginLanInterface[]} */
    const found = [];
    /** @type {Set<string>} */
    const seen = new Set();

    try {
        const routeOut = toPluginUtf8Text(runSync('ip', ['route', 'get', '1.1.1.1'], {
            encoding: 'utf8',
            timeout: 800,
            windowsHide: true,
        }));
        const devMatch = routeOut.match(/\bdev\s+(\S+)/);
        const srcMatch = routeOut.match(/\bsrc\s+(\d+\.\d+\.\d+\.\d+)/);
        if (srcMatch) {
            pushPluginFallbackInterface(devMatch ? devMatch[1] : 'wlan0', srcMatch[1], 24, seen, found);
        }
    } catch {}

    if (!found.some((item) => !item.isVirtual)) {
        try {
            const addrOut = toPluginUtf8Text(runSync('ip', ['-4', '-o', 'addr', 'show'], {
                encoding: 'utf8',
                timeout: 800,
                windowsHide: true,
            }));
            for (const line of addrOut.split(/\r?\n/)) {
                const m = line.trim().match(/^\d+:\s+(\S+)\s+inet\s+(\d+\.\d+\.\d+\.\d+)\/(\d+)/);
                if (!m) continue;
                pushPluginFallbackInterface(m[1], m[2], Number(m[3]), seen, found);
            }
        } catch {}
    }

    if (!found.some((item) => !item.isVirtual)) {
        try {
            const wifiOut = toPluginUtf8Text(runSync('termux-wifi-connectioninfo', [], {
                encoding: 'utf8',
                timeout: 1000,
                windowsHide: true,
            })).trim();
            if (wifiOut) {
                const parsed = JSON.parse(wifiOut);
                if (parsed && typeof parsed.ip === 'string') {
                    pushPluginFallbackInterface('wlan0', parsed.ip, 24, seen, found);
                }
            }
        } catch {}
    }

    sortPluginLanInterfaces(found);
    const primary = found.find((item) => !item.isVirtual) || found[0] || null;
    return {
        primary,
        interfaces: found,
        detectionSource: found.length > 0 ? 'termux-fallback' : 'none',
    };
}

/**
 * @param {Record<string, any> | (() => Record<string, any>)} [rawIfaces]
 * @param {{
 *   force?: boolean,
 *   androidFallback?: boolean,
 *   platform?: string,
 *   isAndroid?: boolean,
 *   env?: Record<string, string | undefined>,
 *   execFileSyncFn?: (file: string, args: string[], options?: Record<string, any>) => string | Buffer,
 * }} [opts]
 * @returns {{ primary: PluginLanInterface | null, interfaces: PluginLanInterface[], detectionSource: 'os' | 'termux-fallback' | 'none' }}
 */
export function collectLanInterfaces(rawIfaces, opts = {}) {
    try {
        /** @type {Record<string, any>} */
        const ifaceMap = typeof rawIfaces === 'function'
            ? rawIfaces()
            : (rawIfaces !== undefined ? rawIfaces : /** @type {any} */ (os).networkInterfaces());
        /** @type {PluginLanInterface[]} */
        const found = [];
        /** @type {Set<string>} */
        const seen = new Set();

        for (const [name, entries] of Object.entries(ifaceMap || {})) {
            if (!Array.isArray(entries)) continue;
            for (const entry of entries) {
                if (!entry || entry.internal === true) continue;
                const family = entry.family;
                if (family !== 'IPv4' && family !== 4) continue;
                const address = String(entry.address || '').trim();
                const octets = parseLanIpv4Octets(address);
                if (!octets) continue;
                if (octets[0] === 0 || octets[0] === 127) continue;
                if (octets[0] === 169 && octets[1] === 254) continue;

                const dedupKey = `${name}::${address}`;
                if (seen.has(dedupKey)) continue;
                seen.add(dedupKey);

                const netmask = String(entry.netmask || '255.255.255.0').trim() || '255.255.255.0';
                const prefixLen = computeLanPrefixLength(netmask, typeof entry.cidr === 'string' ? entry.cidr : undefined);
                const cidr = (typeof entry.cidr === 'string' && entry.cidr.trim())
                    ? entry.cidr.trim()
                    : `${address}/${prefixLen}`;
                const subnetCidr = computeLanSafeSubnetCidr(octets, prefixLen);
                const cls = classifyPluginLanAdapter(name, octets);

                found.push({
                    name,
                    address,
                    netmask,
                    cidr,
                    subnetCidr,
                    isVirtual: cls.isVirtual,
                    tag: cls.tag,
                    score: cls.score,
                });
            }
        }

        if (found.length === 0 && shouldRunPluginAndroidFallback(opts)) {
            return detectPluginAndroidLanFallback({ ...opts, force: true });
        }

        sortPluginLanInterfaces(found);
        const primary = found.find((item) => !item.isVirtual) || found[0] || null;
        return {
            primary,
            interfaces: found,
            detectionSource: found.length > 0 ? 'os' : 'none',
        };
    } catch {
        if (shouldRunPluginAndroidFallback(opts)) {
            return detectPluginAndroidLanFallback({ ...opts, force: true });
        }
        return { primary: null, interfaces: [], detectionSource: 'none' };
    }
}

/**
 * @param {string} line
 * @returns {string}
 */
function stripLanYamlComment(line) {
    let inSingle = false;
    let inDouble = false;
    for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === "'" && !inDouble) {
            inSingle = !inSingle;
        } else if (ch === '"' && !inSingle && line[i - 1] !== '\\') {
            inDouble = !inDouble;
        } else if (ch === '#' && !inSingle && !inDouble && (i === 0 || /\s/.test(line[i - 1]))) {
            return line.slice(0, i);
        }
    }
    return line;
}

/**
 * @param {string} raw
 * @returns {string}
 */
function unquoteLanYamlScalar(raw) {
    const trimmed = raw.trim();
    if (trimmed.length >= 2) {
        if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
            return trimmed.slice(1, -1).replace(/\\(["\\])/g, '$1');
        }
        if (trimmed.startsWith("'") && trimmed.endsWith("'")) {
            return trimmed.slice(1, -1).replace(/''/g, "'");
        }
    }
    return trimmed;
}

/**
 * @param {string} raw
 * @returns {string[] | null}
 */
function parseLanYamlFlowArray(raw) {
    const trimmed = raw.trim();
    if (!trimmed.startsWith('[') || !trimmed.endsWith(']')) return null;
    const inner = trimmed.slice(1, -1).trim();
    if (!inner) return [];
    /** @type {string[]} */
    const out = [];
    let buf = '';
    let inSingle = false;
    let inDouble = false;
    for (let i = 0; i < inner.length; i++) {
        const ch = inner[i];
        if (ch === "'" && !inDouble) {
            inSingle = !inSingle;
            buf += ch;
        } else if (ch === '"' && !inSingle && inner[i - 1] !== '\\') {
            inDouble = !inDouble;
            buf += ch;
        } else if (ch === ',' && !inSingle && !inDouble) {
            const item = unquoteLanYamlScalar(buf);
            if (item) out.push(item);
            buf = '';
        } else {
            buf += ch;
        }
    }
    const last = unquoteLanYamlScalar(buf);
    if (last) out.push(last);
    return out;
}

/**
 * @param {string} raw
 * @returns {boolean}
 */
function isLoopbackWhitelistEntry(raw) {
    const s = String(raw || '').trim().toLowerCase();
    if (!s) return true;
    return s === '::1'
        || s === '127.0.0.1'
        || s === '::ffff:127.0.0.1'
        || s === 'localhost'
        || s === '127.0.0.0/8'
        || s === '127.0.0.1/32'
        || s === '::1/128';
}

/**
 * @param {string} cidr
 * @param {boolean} [allowHostPrefix]
 * @returns {{ start: number, end: number } | null}
 */
function parseLanIpv4CidrRange(cidr, allowHostPrefix = false) {
    const parts = String(cidr || '').trim().split('/');
    if (parts.length !== 2 || !/^\d{1,2}$/.test(parts[1])) return null;
    const prefix = Number(parts[1]);
    if (!Number.isInteger(prefix) || prefix < 0 || prefix > 32) return null;
    if (!allowHostPrefix && prefix > 30) return null;
    const octets = parseLanIpv4Octets(parts[0].trim());
    if (!octets) return null;
    if (prefix === 0 && octets.some((o) => o !== 0)) return null;
    const mask = prefix === 0 ? 0 : ((0xffffffff << (32 - prefix)) >>> 0);
    const start = (lanIpv4OctetsToUint32(octets) & mask) >>> 0;
    const end = (start | ((~mask) >>> 0)) >>> 0;
    return { start, end };
}

/**
 * @param {number} start
 * @param {number} end
 * @returns {boolean}
 */
function isIpv4RangeLoopbackOnly(start, end) {
    return start >= 0x7f000000 && end <= 0x7fffffff;
}

/**
 * @param {string[]} whitelist
 * @param {string} primarySubnetCidr
 * @returns {{ hasLanWhitelist: boolean, hasSubnetWhitelist: boolean, whitelistMatchesPrimarySubnet: boolean }}
 */
function summarizeLanWhitelist(whitelist, primarySubnetCidr) {
    let hasLanWhitelist = false;
    let hasSubnetWhitelist = false;
    /** @type {Array<{ start: number, end: number }>} */
    const ipv4Subnets = [];

    for (const rawEntry of whitelist) {
        const entry = String(rawEntry || '').trim();
        if (!entry || isLoopbackWhitelistEntry(entry)) continue;
        hasLanWhitelist = true;

        if (entry.includes('/')) {
            const v4Cidr = parseLanIpv4CidrRange(entry, false);
            if (v4Cidr) {
                if (!isIpv4RangeLoopbackOnly(v4Cidr.start, v4Cidr.end)) {
                    hasSubnetWhitelist = true;
                    ipv4Subnets.push(v4Cidr);
                }
                continue;
            }
            const slashIdx = entry.indexOf('/');
            const addrPart = entry.slice(0, slashIdx).trim().toLowerCase();
            const prefixPart = entry.slice(slashIdx + 1).trim();
            if (addrPart.includes(':') && /^\d{1,3}$/.test(prefixPart)) {
                const v6Prefix = Number(prefixPart);
                if (v6Prefix >= 0 && v6Prefix < 128 && addrPart !== '::1') {
                    hasSubnetWhitelist = true;
                }
            }
            continue;
        }

        const rangeMatch = entry.match(/^([0-9.]+)\s*-\s*([0-9.]+)$/);
        if (rangeMatch) {
            const startOctets = parseLanIpv4Octets(rangeMatch[1]);
            const endOctets = parseLanIpv4Octets(rangeMatch[2]);
            if (startOctets && endOctets) {
                const start = lanIpv4OctetsToUint32(startOctets);
                const end = lanIpv4OctetsToUint32(endOctets);
                if (start < end && !isIpv4RangeLoopbackOnly(start, end)) {
                    hasSubnetWhitelist = true;
                    ipv4Subnets.push({ start, end });
                }
            }
        }
    }

    const primaryRange = primarySubnetCidr ? parseLanIpv4CidrRange(primarySubnetCidr, true) : null;
    const whitelistMatchesPrimarySubnet = primaryRange
        ? ipv4Subnets.some((r) => r.start <= primaryRange.start && r.end >= primaryRange.end)
        : hasSubnetWhitelist;

    return {
        hasLanWhitelist,
        hasSubnetWhitelist,
        whitelistMatchesPrimarySubnet,
    };
}

/**
 * Reads only non-sensitive LAN flags from config.yaml without touching secrets or credentials.
 * @param {string} serverDirectory
 * @param {number} fallbackPort
 * @param {string} [primarySubnetCidr]
 * @returns {{ listen: boolean, port: number, sslEnabled: boolean, whitelistMode: boolean, hasLanWhitelist: boolean, hasSubnetWhitelist: boolean, whitelistMatchesPrimarySubnet: boolean, hasLegacyWhitelistTxt: boolean }}
 */
function readLanConfigSummary(serverDirectory, fallbackPort, primarySubnetCidr = '') {
    let listen = false;
    let port = fallbackPort;
    let sslEnabled = false;
    let whitelistMode = true;
    /** @type {string[]} */
    let whitelist = [];
    let hasLegacyWhitelistTxt = false;

    try {
        hasLegacyWhitelistTxt = fs.existsSync(path.join(serverDirectory, 'whitelist.txt'));
    } catch {}

    try {
        const cfgPath = path.join(serverDirectory, 'config.yaml');
        if (fs.existsSync(cfgPath)) {
            const lines = fs.readFileSync(cfgPath, 'utf8').split(/\r?\n/);
            let topSection = '';
            let subSection = '';
            for (const rawLine of lines) {
                const stripped = stripLanYamlComment(rawLine);
                if (!stripped.trim()) continue;
                const indentMatch = rawLine.match(/^(\s*)/);
                const indent = indentMatch ? indentMatch[1].length : 0;
                const listMatch = stripped.trim().match(/^-\s+(.+)$/);
                if (listMatch) {
                    const item = unquoteLanYamlScalar(listMatch[1]);
                    if (topSection === 'whitelist' && !subSection && item) {
                        whitelist.push(item);
                    }
                    continue;
                }
                const m = stripped.trim().match(/^([a-zA-Z0-9_-]+):\s*(.*)$/);
                if (!m) continue;
                const key = m[1];
                const rawVal = m[2].trim();
                const val = unquoteLanYamlScalar(rawVal);
                const valLower = val.toLowerCase();

                if (indent === 0) {
                    topSection = key;
                    subSection = '';
                    if (key === 'port' && val) {
                        const parsedPort = Number(val);
                        if (Number.isInteger(parsedPort) && parsedPort >= 1 && parsedPort <= 65535) {
                            port = parsedPort;
                        }
                    }
                    if (key === 'listen' && val) listen = valLower === 'true';
                    if (key === 'whitelistMode' && val) whitelistMode = valLower === 'true';
                    if (key === 'whitelist' && rawVal) {
                        const flowItems = parseLanYamlFlowArray(rawVal);
                        if (flowItems) whitelist = flowItems;
                    }
                } else if (indent <= 2) {
                    if (!rawVal) {
                        subSection = key;
                    } else if (topSection === 'ssl' && key === 'enabled') {
                        sslEnabled = valLower === 'true';
                    }
                } else if (!subSection && topSection === 'ssl' && key === 'enabled' && rawVal) {
                    sslEnabled = valLower === 'true';
                }
            }
        }
    } catch {}

    const wlSummary = summarizeLanWhitelist(whitelist, primarySubnetCidr);
    return {
        listen,
        port,
        sslEnabled,
        whitelistMode,
        hasLanWhitelist: wlSummary.hasLanWhitelist,
        hasSubnetWhitelist: wlSummary.hasSubnetWhitelist,
        whitelistMatchesPrimarySubnet: wlSummary.whitelistMatchesPrimarySubnet,
        hasLegacyWhitelistTxt,
    };
}

/**
 * Initializes the zero-core-edit SillyTavern server plugin routes under /api/plugins/st-lagfix-server.
 * @param {{ get: Function, post: Function }} router
 * @param {Record<string, any>} [deps]
 * @returns {Promise<boolean>}
 */
export async function init(router, deps = {}) {
    if (!router || typeof router.get !== 'function' || typeof router.post !== 'function') {
        return false;
    }

    if (deps.disableQuickEdit !== false && deps.skipQuickEditGuard !== true) {
        disableWindowsQuickEdit({
            platform: deps.platform ?? process.platform,
            stdinIsTTY: deps.stdinIsTTY ?? Boolean(process.stdin?.isTTY),
            env: deps.env ?? process.env,
            spawnFn: deps.spawnFn ?? spawn,
        });
    }

    const serverDirectory = path.resolve(deps.serverDirectory || resolveDefaultServerDir());
    const publicRoot = path.resolve(deps.publicRoot || path.join(serverDirectory, 'public'));
    const telemetryPath = resolveTelemetryPath(serverDirectory, deps);
    const isMultiUser = resolveEnableUserAccounts(serverDirectory, deps);
    const requireMultiUserAdmin = (req, res) => {
        if (!isMultiUser || req?.user?.profile?.admin === true) return true;
        res.status(403).json({ ok: false, error: 'Admin privileges required' });
        return false;
    };
    const requireMultiUserSession = (req, res) => {
        if (!isMultiUser || Boolean(req?.user?.profile?.handle)) return true;
        res.status(403).json({ ok: false, error: 'Authentication required' });
        return false;
    };

    const bootEngine = deps.bootEngine || await importOptionalSidecar('../../src/st-v8-boot-engine.js');
    const httpEngine = deps.httpEngine || await importOptionalSidecar('../../src/st-v8-http-engine.js');
    const cdnCacheMod = deps.cdnCacheMod || await importOptionalSidecar('../../src/st-v9-cdn-cache.js');
    const wiPagerMod = deps.wiPagerMod || await importOptionalSidecar('../../src/st-v9-wi-pager.js');
    const sqliteMod = deps.sqliteMod || await importOptionalSidecar('../../src/st-sqlite-store.js');
    const sqliteStore = deps.sqliteStore || sqliteMod?.stSqliteStore || null;
    const ramCoreMod = deps.ramCoreMod
        || await importOptionalSidecar('../../src/st-server-ram-core.js')
        || await importOptionalSidecar('./st-server-ram-core.js');

    const buildServerRamPayload = () => {
        if (ramCoreMod && typeof ramCoreMod.buildServerRamPayload === 'function') {
            return ramCoreMod.buildServerRamPayload({ stRoot: serverDirectory, sqliteStore });
        }
        return { ok: false, error: 'Server RAM core module unavailable' };
    };

    let cdnStore = null;
    if (cdnCacheMod && typeof cdnCacheMod.createCdnCacheStore === 'function') {
        const cacheDir = path.join(path.dirname(telemetryPath), 'v9_cdn');
        cdnStore = typeof cdnCacheMod.getSharedCdnCacheStore === 'function'
            ? cdnCacheMod.getSharedCdnCacheStore({ cacheDir })
            : cdnCacheMod.createCdnCacheStore({ cacheDir });
    }

    const wiBookCache = new Map();
    const invalidatePluginWiCache = (filePath) => {
        if (filePath) wiBookCache.delete(path.resolve(String(filePath)));
        else wiBookCache.clear();
    };
    const prevInv = globalThis.__ST_INVALIDATE_WI_PLUGIN_CACHE__;
    const wiInvalidators = (prevInv && /** @type {any} */ (prevInv)._stListeners instanceof Set)
        ? /** @type {Set<(filePath?: string) => void>} */ (/** @type {any} */ (prevInv)._stListeners)
        : new Set(typeof prevInv === 'function' ? [prevInv] : []);
    wiInvalidators.add(invalidatePluginWiCache);
    if (!prevInv || !(/** @type {any} */ (prevInv)._stListeners instanceof Set)) {
        /** @param {string} [filePath] */
        const dispatch = (filePath) => {
            for (const fn of wiInvalidators) {
                try { fn(filePath); } catch {}
            }
        };
        dispatch._stListeners = wiInvalidators;
        globalThis.__ST_INVALIDATE_WI_PLUGIN_CACHE__ = dispatch;
    }
    const sanitizeWorldBookSegment = (raw) => {
        let out = '';
        for (let i = 0; i < raw.length; i++) {
            const code = raw.charCodeAt(i);
            const ch = raw[i];
            if (code < 0x20 || ch === '<' || ch === '>' || ch === ':' || ch === '"' || ch === '/' || ch === '\\' || ch === '|' || ch === '?' || ch === '*') {
                continue;
            }
            out += ch;
        }
        return out.replace(/[. ]+$/, '').trim();
    };
    const resolveWorldBookPath = (worldsDir, rawName) => {
        const name = String(rawName || '').trim();
        if (!name || !worldsDir || name.includes('..') || /[\\/]/.test(name)) {
            return { status: 400, error: 'Invalid world info book name or directory', name, fp: '' };
        }
        const resolvedDir = path.resolve(worldsDir);
        const directTarget = path.resolve(resolvedDir, `${name}.json`);
        if (directTarget.startsWith(resolvedDir + path.sep) && fs.existsSync(directTarget)) {
            return { status: 200, error: '', name, fp: directTarget };
        }
        const sanitizedBase = sanitizeWorldBookSegment(name);
        if (sanitizedBase && sanitizedBase !== name && !sanitizedBase.includes('..')) {
            const sanitizedTarget = path.resolve(resolvedDir, `${sanitizedBase}.json`);
            if (sanitizedTarget.startsWith(resolvedDir + path.sep) && fs.existsSync(sanitizedTarget)) {
                return { status: 200, error: '', name, fp: sanitizedTarget };
            }
        }
        return { status: 404, error: 'World file not found', name, fp: '' };
    };
    const getCachedWorldBook = (fp) => {
        const resolvedFp = path.resolve(fp);
        const st = fs.statSync(resolvedFp);
        const cached = wiBookCache.get(resolvedFp);
        if (cached && cached.mtimeMs === st.mtimeMs && cached.size === st.size) {
            wiBookCache.delete(resolvedFp);
            wiBookCache.set(resolvedFp, cached);
            return cached;
        }
        const rawText = fs.readFileSync(resolvedFp, 'utf8');
        const book = JSON.parse(rawText);
        if (!book || typeof book !== 'object' || Array.isArray(book)) {
            throw new Error('Corrupt or non-object world info JSON');
        }
        const index = (wiPagerMod && typeof wiPagerMod.buildBookIndex === 'function')
            ? wiPagerMod.buildBookIndex(book)
            : null;
        const entry = { mtimeMs: st.mtimeMs, size: st.size, book, index };
        if (wiBookCache.size >= WI_INDEX_CACHE_MAX) {
            wiBookCache.delete(wiBookCache.keys().next().value);
        }
        wiBookCache.set(resolvedFp, entry);
        return entry;
    };

    const imgProxyStats = {
        hits: 0,
        misses: 0,
        bypasses: 0,
        errors: 0,
        bytesIn: 0,
        bytesOut: 0,
    };

    router.get('/health', (_req, res) => {
        const ramBudgetMB = Number(process.env.ST_SERVER_RAM_BUDGET_MB) || null;
        return res.json({
            ok: true,
            plugin: info.id,
            version: '14.3.0',
            node: process.version,
            uptimeSec: Math.round(process.uptime()),
            ramBudgetMB,
            preloadCacheEnabled: Boolean(globalThis.__ST_V10_PRELOAD_CACHE__?.enabled || process.env.NODE_COMPILE_CACHE),
            imgProxyStats: { ...imgProxyStats },
            routes: [
                '/health',
                '/extensions-bundle',
                '/asset-manifest',
                '/ext-cache',
                '/wi-page',
                '/wi-keys',
                '/presets-etags',
                '/quick-replies-list',
                '/worldinfo-names',
                '/host-ram',
                '/server-ram',
                '/server-ram-scan',
                '/server-ram-clear',
                '/sqlite-clear',
                '/sqlite-fts',
                '/sqlite-vault-list',
                '/sqlite-vault-restore',
                '/tokenizer-asset/:assetId',
                '/telemetry',
                '/preconnect-llm',
                '/img-proxy',
                '/lan-info',
            ],
        });
    });

    router.get('/tokenizer-asset/:assetId', (req, res) => {
        const assetId = typeof req.params?.assetId === 'string' ? req.params.assetId : '';
        const spec = TOKENIZER_ASSET_MAP.get(assetId);
        if (!spec) {
            return res.status(404).json({ ok: false, error: 'Tokenizer asset not found' });
        }
        let absPath;
        let cacheControl;
        if (spec.fromDataCache) {
            const cacheDir = resolveStDataCacheDir(serverDirectory, deps.dataRoot || null);
            absPath = path.resolve(cacheDir, spec.cacheFile);
            const prefix = cacheDir.endsWith(path.sep) ? cacheDir : `${cacheDir}${path.sep}`;
            if (!absPath.startsWith(prefix)) {
                return res.status(404).json({ ok: false, error: 'Tokenizer asset not found' });
            }
            cacheControl = 'public, max-age=86400';
        } else {
            absPath = path.resolve(serverDirectory, ...(spec.rel || []));
            cacheControl = 'public, max-age=31536000, immutable';
        }
        if (!fs.existsSync(absPath)) {
            return res.status(404).json({ ok: false, error: 'Tokenizer asset unavailable on server' });
        }
        try {
            const buf = fs.readFileSync(absPath);
            res.setHeader?.('Content-Type', spec.contentType);
            res.setHeader?.('Cache-Control', cacheControl);
            res.setHeader?.('X-Content-Type-Options', 'nosniff');
            return res.status(200).end(buf);
        } catch (err) {
            return res.status(500).json({ ok: false, error: err?.message || 'Tokenizer asset read failed' });
        }
    });

    router.get('/extensions-bundle', (req, res) => {
        try {
            const extRoot = path.join(publicRoot, 'scripts', 'extensions');
            const userExtDir = req.user?.directories?.extensions || deps.userExtDir || null;
            const globalExtDir = path.join(extRoot, 'third-party');
            if (bootEngine && typeof bootEngine.collectExtensionManifests === 'function') {
                const data = bootEngine.collectExtensionManifests({
                    builtInDir: extRoot,
                    userExtDir,
                    globalExtDir,
                });
                return res.json({ ok: true, ...data });
            }
            return res.json({ ok: true, ...collectFallbackManifests(publicRoot, userExtDir) });
        } catch (err) {
            return res.status(500).json({ ok: false, error: err?.message || 'Bundle failed' });
        }
    });

    const assetManifestHandler = (httpEngine && typeof httpEngine.createAssetManifestHandler === 'function')
        ? httpEngine.createAssetManifestHandler(publicRoot)
        : (_req, res) => {
            try {
                if (httpEngine && typeof httpEngine.buildAssetManifest === 'function') {
                    res.setHeader?.('Cache-Control', 'no-cache');
                    return res.json({ ok: true, ...httpEngine.buildAssetManifest(publicRoot) });
                }
                return res.json({ ok: true, versionHash: '', count: 0, files: {} });
            } catch (err) {
                return res.status(500).json({ ok: false, error: err?.message || 'Asset manifest failed' });
            }
        };
    router.get('/asset-manifest', assetManifestHandler);

    const handleCdnRequest = (cdnStore && cdnCacheMod && typeof cdnCacheMod.createCdnCacheRequestHandler === 'function')
        ? cdnCacheMod.createCdnCacheRequestHandler(cdnStore, {
            cacheHeader: 'X-ST-V10-Plugin-Cache',
            parseBody: ensureBodyParsed,
        })
        : async (req, res) => {
            if (!cdnStore) {
                return res.status(404).json({ ok: false, error: 'CDN cache module unavailable' });
            }
            try {
                let rawUrl = String(req.query?.url || '');
                if (!rawUrl && req.method === 'POST') {
                    const body = await ensureBodyParsed(req);
                    rawUrl = String(body?.url || '');
                }
                const out = await cdnStore.getOrFetch(rawUrl);
                if (!out.ok) {
                    return res.status(out.status || 400).json({ error: out.error });
                }
                const safeMime = typeof cdnCacheMod?.sanitizeProxyContentType === 'function'
                    ? cdnCacheMod.sanitizeProxyContentType(out.contentType)
                    : 'application/octet-stream';
                res.setHeader?.('Content-Type', safeMime);
                res.setHeader?.('X-Content-Type-Options', 'nosniff');
                res.setHeader?.('Content-Security-Policy', 'sandbox');
                res.setHeader?.('Cache-Control', 'public, max-age=86400');
                res.setHeader?.('X-ST-V10-Plugin-Cache', out.source);
                return res.status(200).end(out.buf);
            } catch (err) {
                return res.status(502).json({ error: err?.message || 'CDN proxy error' });
            }
        };

    const guardedCdnRequest = (req, res) => {
        if (!requireMultiUserSession(req, res)) return;
        return handleCdnRequest(req, res);
    };
    router.get('/ext-cache', guardedCdnRequest);
    router.post('/ext-cache', guardedCdnRequest);

    router.post('/wi-page', async (req, res) => {
        try {
            if (!wiPagerMod || typeof wiPagerMod.queryWorldInfoPage !== 'function') {
                return res.status(404).json({ ok: false, error: 'World info pager module unavailable' });
            }
            const body = await ensureBodyParsed(req);
            const worldsDir = deps.worldsDir || req.user?.directories?.worlds;
            const resolved = resolveWorldBookPath(worldsDir, body?.name);
            if (!resolved.fp) {
                return res.status(resolved.status).json({ ok: false, error: resolved.error });
            }
            const { name, fp } = resolved;
            const cached = getCachedWorldBook(fp);
            const paged = cached.index
                ? wiPagerMod.queryWorldInfoPage(null, body, cached.index)
                : wiPagerMod.queryWorldInfoPage(cached.book, body);
            const keyCount = cached.index?.sortedKeys?.length ?? paged?.keyCount ?? 0;
            return res.json({
                ok: true,
                name,
                mtimeMs: cached.mtimeMs,
                keyCount,
                ...paged,
            });
        } catch (err) {
            return res.status(500).json({ ok: false, error: err?.message || 'World info page failed' });
        }
    });

    router.post('/wi-keys', async (req, res) => {
        try {
            if (!wiPagerMod || typeof wiPagerMod.queryWorldInfoKeys !== 'function') {
                return res.status(404).json({ ok: false, error: 'World info pager module unavailable' });
            }
            const body = await ensureBodyParsed(req);
            const worldsDir = deps.worldsDir || req.user?.directories?.worlds;
            const resolved = resolveWorldBookPath(worldsDir, body?.name);
            if (!resolved.fp) {
                return res.status(resolved.status).json({ ok: false, error: resolved.error });
            }
            const { name, fp } = resolved;
            const cached = getCachedWorldBook(fp);
            const keysRes = cached.index
                ? wiPagerMod.queryWorldInfoKeys(null, body, cached.index)
                : wiPagerMod.queryWorldInfoKeys(cached.book, body);
            return res.json({ ok: true, name, ...keysRes });
        } catch (err) {
            return res.status(500).json({ ok: false, error: err?.message || 'World info keys failed' });
        }
    });

    router.post('/presets-etags', (req, res) => {
        try {
            const oaiDir = deps.openAiSettingsDir || req.user?.directories?.openAI_Settings;
            if (!oaiDir || !fs.existsSync(oaiDir)) return res.json({ ok: true, etags: {} });
            const etags = {};
            for (const e of fs.readdirSync(oaiDir, { withFileTypes: true })) {
                if (!e.isFile() || !e.name.toLowerCase().endsWith('.json')) continue;
                try {
                    const st = fs.statSync(path.join(oaiDir, e.name));
                    etags[path.parse(e.name).name] = `${st.size}-${Math.trunc(st.mtimeMs)}`;
                } catch {}
            }
            return res.json({ ok: true, etags });
        } catch (err) {
            return res.status(500).json({ ok: false, error: err?.message || 'ETag scan failed' });
        }
    });

    router.post('/quick-replies-list', (req, res) => {
        try {
            const dir = deps.quickRepliesDir || req.user?.directories?.quickreplies;
            if (!dir || !fs.existsSync(dir)) return res.json({ quickReplyPresets: [] });
            const files = fs
                .readdirSync(dir)
                .filter((x) => path.parse(x).ext === '.json')
                .sort();
            const quickReplyPresets = [];
            for (const item of files) {
                try {
                    quickReplyPresets.push(JSON.parse(fs.readFileSync(path.join(dir, item), 'utf8')));
                } catch {
                    // skip invalid files
                }
            }
            return res.json({ quickReplyPresets });
        } catch (err) {
            return res.status(500).json({ ok: false, error: err?.message || 'Quick reply list failed' });
        }
    });

    router.post('/worldinfo-names', (req, res) => {
        try {
            const dir = deps.worldsDir || req.user?.directories?.worlds;
            if (!dir || !fs.existsSync(dir)) return res.json({ world_names: [] });
            const worldFiles = fs
                .readdirSync(dir)
                .filter((file) => path.extname(file).toLowerCase() === '.json')
                .sort((a, b) => a.localeCompare(b));
            const world_names = worldFiles.map((item) => path.parse(item).name);
            return res.json({ world_names });
        } catch (err) {
            return res.status(500).json({ ok: false, error: err?.message || 'World info names failed' });
        }
    });

    router.get('/host-ram', (req, res) => {
        if (!requireMultiUserSession(req, res)) return;
        return res.json(buildServerRamPayload());
    });

    router.post('/server-ram', async (req, res) => {
        if (!requireMultiUserAdmin(req, res)) return;
        if (!ramCoreMod || typeof ramCoreMod.applyServerRamUpdate !== 'function') {
            return res.status(404).json({ ok: false, error: 'Server RAM core module unavailable' });
        }
        try {
            const body = await ensureBodyParsed(req);
            const out = ramCoreMod.applyServerRamUpdate(body, { stRoot: serverDirectory, sqliteStore });
            return res.status(out.status).json(out.body);
        } catch (err) {
            return res.status(500).json({ ok: false, error: err?.message || 'Server RAM update failed' });
        }
    });

    router.post('/server-ram-scan', async (req, res) => {
        if (!requireMultiUserAdmin(req, res)) return;
        if (!ramCoreMod || typeof ramCoreMod.scanServerRamDirs !== 'function') {
            return res.status(404).json({ ok: false, error: 'Server RAM core module unavailable' });
        }
        try {
            const dirs = deps.userDirs || req.user?.directories || {};
            const out = await ramCoreMod.scanServerRamDirs(dirs);
            return res.json(out);
        } catch (err) {
            return res.status(500).json({ ok: false, error: err?.message || 'Scan failed' });
        }
    });

    router.post('/server-ram-clear', (req, res) => {
        if (!requireMultiUserAdmin(req, res)) return;
        if (ramCoreMod && typeof ramCoreMod.clearServerRamCaches === 'function') {
            return res.json(ramCoreMod.clearServerRamCaches({ stRoot: serverDirectory, sqliteStore }));
        }
        const bus = globalThis.__ST_SERVER_RAM_BUS__;
        if (bus && bus.caches) {
            for (const ctrl of Object.values(bus.caches)) {
                try { if (typeof ctrl?.clear === 'function') ctrl.clear(); } catch {}
            }
        }
        return res.json({ ok: true, ...buildServerRamPayload() });
    });

    router.post('/sqlite-clear', (req, res) => {
        if (!requireMultiUserAdmin(req, res)) return;
        const bus = globalThis.__ST_SERVER_RAM_BUS__;
        try { (bus?.sqlite || sqliteStore)?.clear?.(); } catch {}
        return res.json({ ok: true, ...buildServerRamPayload() });
    });

    router.post('/sqlite-fts', async (req, res) => {
        if (!requireMultiUserAdmin(req, res)) return;
        const body = await ensureBodyParsed(req);
        const mode = String(body?.mode || 'auto');
        const bus = globalThis.__ST_SERVER_RAM_BUS__;
        try { (bus?.sqlite || sqliteStore)?.setFts5Mode?.(mode); } catch {}
        return res.json({ ok: true, ...buildServerRamPayload() });
    });

    router.post('/sqlite-vault-list', async (req, res) => {
        if (!requireMultiUserSession(req, res)) return;
        if (!sqliteStore || typeof sqliteStore.listVaultSnapshots !== 'function') {
            return res.status(404).json({ ok: false, error: 'SQLite vault unavailable', snapshots: [] });
        }
        try {
            const body = await ensureBodyParsed(req);
            const limit = Number(body?.limit) || 30;
            const vaultUserHandle = (isMultiUser && req.user?.profile?.admin !== true)
                ? String(req.user?.profile?.handle || '')
                : null;
            return res.json({ ok: true, snapshots: sqliteStore.listVaultSnapshots(limit, vaultUserHandle), vault: sqliteStore.getStats?.()?.vault });
        } catch (err) {
            return res.status(500).json({ ok: false, error: err?.message || 'Vault list failed', snapshots: [] });
        }
    });

    router.post('/sqlite-vault-restore', async (req, res) => {
        if (!requireMultiUserSession(req, res)) return;
        if (!sqliteStore || typeof sqliteStore.restoreVaultSnapshotToBackupDir !== 'function') {
            return res.status(404).json({ ok: false, error: 'SQLite vault unavailable' });
        }
        try {
            const body = await ensureBodyParsed(req);
            const id = Number(body?.id);
            if (!Number.isFinite(id) || id <= 0) {
                return res.status(400).json({ ok: false, error: 'ID mốc backup không hợp lệ.' });
            }
            const vaultUserHandle = (isMultiUser && req.user?.profile?.admin !== true)
                ? String(req.user?.profile?.handle || '')
                : null;
            const backupsDir = deps.backupsDir || req.user?.directories?.backups;
            const out = sqliteStore.restoreVaultSnapshotToBackupDir(id, backupsDir, vaultUserHandle);
            return res.status(out.ok ? 200 : (out.status || 400)).json(out);
        } catch (err) {
            return res.status(500).json({ ok: false, error: err?.message || 'Vault restore failed' });
        }
    });

    router.post('/telemetry', async (req, res) => {
        if (!requireMultiUserSession(req, res)) return;
        try {
            const body = await ensureBodyParsed(req);
            const snap = sanitizeTelemetrySnapshot(body);
            const doc = readJsonSafe(telemetryPath, { version: 1, baseline: null, history: [] });
            const history = Array.isArray(doc?.history) ? doc.history.map(sanitizeTelemetrySnapshot) : [];
            const isCleanBaseline = snap.bootMs === null || snap.bootMs <= AUTO_BASELINE_MAX_BOOT_MS;
            const baseline = doc?.baseline && typeof doc.baseline === 'object'
                ? sanitizeTelemetrySnapshot(doc.baseline)
                : (isCleanBaseline ? snap : null);
            history.push(snap);
            const trimmed = history.slice(-TELEMETRY_MAX);
            writeJsonAtomic(telemetryPath, { version: 1, baseline, history: trimmed });
            return res.json({ ok: true, count: trimmed.length, latest: snap });
        } catch (err) {
            return res.status(500).json({ ok: false, error: err?.message || 'Telemetry write failed' });
        }
    });

    router.get('/telemetry', (req, res) => {
        if (!requireMultiUserSession(req, res)) return;
        const doc = readJsonSafe(telemetryPath, { version: 1, baseline: null, history: [] });
        const history = Array.isArray(doc?.history) ? doc.history.map(sanitizeTelemetrySnapshot) : [];
        const baseline = doc?.baseline && typeof doc.baseline === 'object' ? sanitizeTelemetrySnapshot(doc.baseline) : null;
        return res.json({ ok: true, count: history.length, version: 1, baseline, history });
    });

    const preconnectCooldownMs = Number.isFinite(Number(deps.preconnectCooldownMs)) && Number(deps.preconnectCooldownMs) >= 0
        ? Number(deps.preconnectCooldownMs)
        : PRECONNECT_COOLDOWN_MS;
    const preconnectNow = typeof deps.nowFn === 'function' ? deps.nowFn : () => Date.now();
    const preconnectLookup = typeof deps.lookupFn === 'function' ? deps.lookupFn : defaultLookupAll;
    const preconnectRun = typeof deps.preconnectFn === 'function' ? deps.preconnectFn : defaultTlsWarmup;
    /** @type {Map<string, number>} */
    const lastPreconnectByOrigin = new Map();

    router.post('/preconnect-llm', async (req, res) => {
        if (!requireMultiUserSession(req, res)) return;
        try {
            const body = await ensureBodyParsed(req);
            const rawTarget = typeof body?.url === 'string' && body.url.trim()
                ? body.url.trim()
                : (typeof body?.origin === 'string' ? body.origin.trim() : '');
            const check = await validatePreconnectTarget(rawTarget, preconnectLookup);
            if (!check.ok) {
                return res.status(check.status).json({ ok: false, error: check.error });
            }
            const now = preconnectNow();
            const prevAt = lastPreconnectByOrigin.get(check.origin) ?? -Infinity;
            if ((now - prevAt) < preconnectCooldownMs) {
                return res.json({ ok: true, preconnected: false, cooldown: true });
            }
            if (!lastPreconnectByOrigin.has(check.origin) && lastPreconnectByOrigin.size >= PRECONNECT_CACHE_MAX) {
                const oldestKey = lastPreconnectByOrigin.keys().next().value;
                if (oldestKey !== undefined) lastPreconnectByOrigin.delete(oldestKey);
            }
            lastPreconnectByOrigin.delete(check.origin);
            lastPreconnectByOrigin.set(check.origin, now);
            const preconnected = Boolean(await preconnectRun(check));
            return res.json({ ok: true, preconnected });
        } catch {
            return res.json({ ok: true, preconnected: false });
        }
    });

    const imgProxyCacheMaxEntries = Number.isFinite(Number(deps.imgProxyCacheMaxEntries)) && Number(deps.imgProxyCacheMaxEntries) > 0
        ? Math.floor(Number(deps.imgProxyCacheMaxEntries))
        : IMG_PROXY_CACHE_MAX_ENTRIES;
    const imgProxyCacheMaxBytes = Number.isFinite(Number(deps.imgProxyCacheMaxBytes)) && Number(deps.imgProxyCacheMaxBytes) > 0
        ? Math.floor(Number(deps.imgProxyCacheMaxBytes))
        : IMG_PROXY_CACHE_MAX_BYTES;
    const imgProxyMinBytes = Number.isFinite(Number(deps.imgProxyMinBytes)) && Number(deps.imgProxyMinBytes) >= 0
        ? Math.floor(Number(deps.imgProxyMinBytes))
        : IMG_PROXY_MIN_BYTES;
    const imgProxyMaxConcurrent = Number.isFinite(Number(deps.imgProxyMaxConcurrent)) && Number(deps.imgProxyMaxConcurrent) > 0
        ? Math.floor(Number(deps.imgProxyMaxConcurrent))
        : (process.platform === 'android' ? 2 : 3);
    const loadImgProxyJimp = typeof deps.jimpLoader === 'function'
        ? deps.jimpLoader
        : createLazyJimpLoader(serverDirectory);
    /** @type {Map<string, { buf: Buffer, etag: string }>} */
    const imgProxyCache = new Map();
    /** @type {Map<string, Promise<{ unavailable: true } | { buf: Buffer, contentType: string, etag: string, status: string }>>} */
    const imgProxyInFlight = new Map();
    let imgProxyCacheBytes = 0;
    let imgProxyActiveJobs = 0;

    /**
     * @param {string} key
     * @param {Buffer} buf
     * @param {string} etag
     */
    const putImgProxyCache = (key, buf, etag) => {
        if (!buf || buf.length === 0 || buf.length > Math.min(4 * 1024 * 1024, imgProxyCacheMaxBytes)) return;
        const existing = imgProxyCache.get(key);
        if (existing) {
            imgProxyCacheBytes = Math.max(0, imgProxyCacheBytes - existing.buf.length);
            imgProxyCache.delete(key);
        }
        while (
            imgProxyCache.size > 0
            && (imgProxyCache.size >= imgProxyCacheMaxEntries || (imgProxyCacheBytes + buf.length) > imgProxyCacheMaxBytes)
        ) {
            const oldestKey = imgProxyCache.keys().next().value;
            if (oldestKey === undefined) break;
            const old = imgProxyCache.get(oldestKey);
            imgProxyCacheBytes = Math.max(0, imgProxyCacheBytes - (old?.buf?.length || 0));
            imgProxyCache.delete(oldestKey);
        }
        imgProxyCache.set(key, { buf, etag });
        imgProxyCacheBytes += buf.length;
    };

    const defaultDataRoot = deps.dataRoot
        ? path.resolve(deps.dataRoot)
        : path.dirname(resolveStDataCacheDir(serverDirectory, null));

    /**
     * @param {any} req
     * @returns {ImgProxyDirs}
     */
    const resolveRequestImgDirs = (req) => {
        const reqDirs = req?.user?.directories && typeof req.user.directories === 'object'
            ? req.user.directories
            : null;
        const depDirs = deps.userDirs && typeof deps.userDirs === 'object'
            ? deps.userDirs
            : null;
        const fallbackRoot = (typeof reqDirs?.root === 'string' && reqDirs.root.trim())
            ? reqDirs.root
            : (!isMultiUser
                ? ((typeof depDirs?.root === 'string' && depDirs.root.trim())
                    ? depDirs.root
                    : path.join(defaultDataRoot, 'default-user'))
                : undefined);
        return {
            root: fallbackRoot,
            userImages: reqDirs?.userImages || depDirs?.userImages || deps.userImagesDir || undefined,
            backgrounds: reqDirs?.backgrounds || depDirs?.backgrounds || deps.backgroundsDir || undefined,
            characters: reqDirs?.characters || depDirs?.characters || deps.charactersDir || undefined,
            avatars: reqDirs?.avatars || depDirs?.avatars || deps.avatarsDir || undefined,
        };
    };

    router.get('/img-proxy', async (req, res) => {
        res.setHeader?.('X-Content-Type-Options', 'nosniff');
        if (!requireMultiUserSession(req, res)) {
            imgProxyStats.errors++;
            return;
        }
        try {
            const resolved = resolveProxyImagePath(req.query?.src, resolveRequestImgDirs(req));
            if (!resolved.ok) {
                imgProxyStats.errors++;
                return res.status(resolved.status).json({ ok: false, error: resolved.error });
            }
            const { realTarget, rootKey, relPath, ext, mime, stat } = resolved;
            if (stat.size > IMG_PROXY_MAX_INPUT_BYTES) {
                imgProxyStats.errors++;
                return res.status(413).json({ ok: false, error: 'Image too large for display proxy' });
            }
            const targetW = clampProxyWidth(req.query?.w, IMG_PROXY_DEFAULT_WIDTH);
            const mtimeTrunc = Math.trunc(stat.mtimeMs);
            const origEtag = `W/"${stat.size.toString(16)}-${mtimeTrunc.toString(16)}-orig"`;
            const proxyEtag = `W/"${stat.size.toString(16)}-${mtimeTrunc.toString(16)}-w${targetW}"`;

            if (IMG_PROXY_ANIMATED_EXTS.has(ext)) {
                const origBuf = await fs.promises.readFile(realTarget);
                const sent = sendImgProxyResponse(req, res, origBuf, mime, origEtag, 'bypass-animated');
                imgProxyStats.bypasses++;
                imgProxyStats.bytesIn += origBuf.length;
                imgProxyStats.bytesOut += sent;
                return;
            }
            if (stat.size < imgProxyMinBytes) {
                const origBuf = await fs.promises.readFile(realTarget);
                const sent = sendImgProxyResponse(req, res, origBuf, mime, origEtag, 'bypass-small');
                imgProxyStats.bypasses++;
                imgProxyStats.bytesIn += origBuf.length;
                imgProxyStats.bytesOut += sent;
                return;
            }

            const userScope = String(req.user?.profile?.handle || 'default-user');
            const cacheKey = `${userScope}:${rootKey}:${relPath}:w${targetW}:${stat.mtimeMs}:${stat.size}`;
            const cached = imgProxyCache.get(cacheKey);
            if (cached) {
                imgProxyCache.delete(cacheKey);
                imgProxyCache.set(cacheKey, cached);
                const sent = sendImgProxyResponse(req, res, cached.buf, 'image/webp', cached.etag, 'hit');
                imgProxyStats.hits++;
                imgProxyStats.bytesOut += sent;
                return;
            }

            const sharedJob = imgProxyInFlight.get(cacheKey);
            if (sharedJob) {
                const sharedRes = await sharedJob;
                if ('unavailable' in sharedRes) {
                    imgProxyStats.errors++;
                    return res.status(501).json({ ok: false, error: 'Image proxy encoder unavailable' });
                }
                const sent = sendImgProxyResponse(req, res, sharedRes.buf, sharedRes.contentType, sharedRes.etag, sharedRes.status);
                if (sharedRes.status === 'miss') imgProxyStats.hits++;
                else imgProxyStats.bypasses++;
                imgProxyStats.bytesOut += sent;
                return;
            }

            const origBuf = await fs.promises.readFile(realTarget);
            if (isAnimatedImageBuffer(origBuf, ext)) {
                const sent = sendImgProxyResponse(req, res, origBuf, mime, origEtag, 'bypass-animated');
                imgProxyStats.bypasses++;
                imgProxyStats.bytesIn += origBuf.length;
                imgProxyStats.bytesOut += sent;
                return;
            }

            const recheckedInFlight = imgProxyInFlight.get(cacheKey);
            if (recheckedInFlight) {
                const sharedRes = await recheckedInFlight;
                if ('unavailable' in sharedRes) {
                    imgProxyStats.errors++;
                    return res.status(501).json({ ok: false, error: 'Image proxy encoder unavailable' });
                }
                const sent = sendImgProxyResponse(req, res, sharedRes.buf, sharedRes.contentType, sharedRes.etag, sharedRes.status);
                if (sharedRes.status === 'miss') imgProxyStats.hits++;
                else imgProxyStats.bypasses++;
                imgProxyStats.bytesOut += sent;
                return;
            }

            if (imgProxyActiveJobs >= imgProxyMaxConcurrent) {
                const sent = sendImgProxyResponse(req, res, origBuf, mime, origEtag, 'bypass-busy');
                imgProxyStats.bypasses++;
                imgProxyStats.bytesIn += origBuf.length;
                imgProxyStats.bytesOut += sent;
                return;
            }

            imgProxyActiveJobs++;
            const jobPromise = (async () => {
                try {
                    const Jimp = await loadImgProxyJimp();
                    if (!Jimp || typeof Jimp.read !== 'function') {
                        return { unavailable: /** @type {const} */ (true) };
                    }
                    try {
                        const image = await Jimp.read(origBuf);
                        const origWidth = Number(image?.bitmap?.width) || 0;
                        const origHeight = Number(image?.bitmap?.height) || 0;
                        if (origWidth > 0 && origHeight > 0 && (origWidth * origHeight) > IMG_PROXY_MAX_PIXELS) {
                            return { buf: origBuf, contentType: mime, etag: origEtag, status: 'bypass-pixels' };
                        }
                        if (origWidth <= 0 || origWidth <= targetW) {
                            return { buf: origBuf, contentType: mime, etag: origEtag, status: 'bypass-width' };
                        }
                        image.resize({ w: targetW });
                        const webpBuf = await image.getBuffer('image/webp', { quality: IMG_PROXY_WEBP_QUALITY });
                        if (!Buffer.isBuffer(webpBuf) || webpBuf.length === 0 || webpBuf.length >= origBuf.length) {
                            return { buf: origBuf, contentType: mime, etag: origEtag, status: 'bypass-larger' };
                        }
                        putImgProxyCache(cacheKey, webpBuf, proxyEtag);
                        return { buf: webpBuf, contentType: 'image/webp', etag: proxyEtag, status: 'miss' };
                    } catch {
                        return { buf: origBuf, contentType: mime, etag: origEtag, status: 'bypass-fallback' };
                    }
                } finally {
                    imgProxyActiveJobs = Math.max(0, imgProxyActiveJobs - 1);
                    imgProxyInFlight.delete(cacheKey);
                }
            })();
            imgProxyInFlight.set(cacheKey, jobPromise);

            const jobRes = await jobPromise;
            if ('unavailable' in jobRes) {
                imgProxyStats.errors++;
                return res.status(501).json({ ok: false, error: 'Image proxy encoder unavailable' });
            }
            const sent = sendImgProxyResponse(req, res, jobRes.buf, jobRes.contentType, jobRes.etag, jobRes.status);
            imgProxyStats.bytesIn += origBuf.length;
            imgProxyStats.bytesOut += sent;
            if (jobRes.status === 'miss') imgProxyStats.misses++;
            else imgProxyStats.bypasses++;
            return;
        } catch (err) {
            imgProxyStats.errors++;
            return res.status(500).json({ ok: false, error: err?.message || 'Image proxy failed' });
        }
    });

    router.get('/lan-info', (req, res) => {
        res.setHeader?.('Cache-Control', 'no-store');
        res.setHeader?.('X-Content-Type-Options', 'nosniff');
        if (!isLoopbackRequest(req)) {
            return res.status(403).json({ ok: false, error: 'Loopback only' });
        }
        try {
            const rawLocalPort = Number(req?.socket?.localPort);
            const fallbackPort = (Number.isInteger(rawLocalPort) && rawLocalPort >= 1 && rawLocalPort <= 65535)
                ? rawLocalPort
                : 8000;
            const envObj = deps.env || process.env;
            const hostPlatRaw = typeof deps.platform === 'string' && deps.platform ? deps.platform : process.platform;
            const isAndroidHost = resolvePluginIsAndroidHost({
                isAndroid: deps.isAndroid,
                platform: hostPlatRaw,
                env: deps.env,
            });
            const hostPlatform = isAndroidHost ? 'android' : hostPlatRaw;
            const ifaceRes = collectLanInterfaces(deps.rawIfaces, {
                platform: hostPlatRaw,
                isAndroid: isAndroidHost,
                env: envObj,
                execFileSyncFn: deps.execFileSyncFn,
            });
            const cfg = readLanConfigSummary(serverDirectory, fallbackPort, ifaceRes.primary?.subnetCidr || '');
            const scheme = cfg.sslEnabled ? 'https' : 'http';
            const urls = ifaceRes.interfaces.map((iface) => ({
                name: iface.name,
                address: iface.address,
                subnetCidr: iface.subnetCidr,
                url: `${scheme}://${iface.address}:${cfg.port}`,
                isVirtual: iface.isVirtual,
                tag: iface.tag,
            }));
            return res.json({
                ok: true,
                hostPlatform,
                listen: cfg.listen,
                port: cfg.port,
                sslEnabled: cfg.sslEnabled,
                whitelistMode: cfg.whitelistMode,
                hasLanWhitelist: cfg.hasLanWhitelist,
                hasSubnetWhitelist: cfg.hasSubnetWhitelist,
                whitelistMatchesPrimarySubnet: cfg.whitelistMatchesPrimarySubnet,
                hasLegacyWhitelistTxt: cfg.hasLegacyWhitelistTxt,
                primary: ifaceRes.primary,
                interfaces: ifaceRes.interfaces,
                urls,
            });
        } catch {
            return res.status(500).json({ ok: false, error: 'Unable to read LAN info' });
        }
    });

    return true;
}

/**
 * @returns {Promise<boolean>}
 */
export async function exit() {
    return true;
}

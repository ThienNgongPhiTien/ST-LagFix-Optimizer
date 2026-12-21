import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const PKG_VERSION = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8')).version;

export function resolveRealStDir() {
    const envDir = process.env.ST_TEST_DIR;
    if (envDir !== undefined) {
        const trimmed = String(envDir).trim();
        if (!trimmed) return null;
        return fs.existsSync(path.join(trimmed, 'package.json')) ? trimmed : null;
    }
    const fallback = 'D:\\ST\\SillyTavern';
    return fs.existsSync(path.join(fallback, 'package.json')) ? fallback : null;
}

export function resolveVanillaFixture(relPath) {
    const norm = String(relPath || '').replace(/\\/g, '/').replace(/^\/+/, '');
    const stDir = resolveRealStDir();
    if (stDir) {
        const basePath = path.join(stDir, '_st_vanilla_baseline/files', norm);
        if (fs.existsSync(basePath)) return { path: basePath, source: 'real-vanilla' };
        const livePath = path.join(stDir, norm);
        if (fs.existsSync(livePath)) return { path: livePath, source: 'real-live' };
    }
    const fixturePath = path.join(ROOT_DIR, 'tests/fixtures/st-vanilla', norm);
    if (fs.existsSync(fixturePath)) return { path: fixturePath, source: 'fixture' };
    return null;
}

export function createRng(seed = 0x630C0DE) {
    let a = seed >>> 0;
    return () => {
        a |= 0;
        a = (a + 0x6D2B79F5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

export function randInt(rng, min, max) {
    return Math.floor(rng() * (max - min + 1)) + min;
}

export function pick(rng, arr) {
    return arr[Math.floor(rng() * arr.length)];
}

/**
 * Runs an async/sync callback with an isolated OS temp directory and always deletes it afterward.
 */
export async function withTempDir(prefix, fn) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix || 'st-tmp-'));
    try {
        return await fn(dir);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
}

/**
 * Creates a temporary mock SillyTavern directory tree for upgrade, scanner, and patcher tests.
 */
export function createMockStSandbox({
    prefix = 'st-mock-',
    version = '1.19.1',
    userHandle = 'default-user',
    includeBaseFiles = true,
} = {}) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    const userDir = path.join(root, 'data', userHandle);

    const write = (relPath, content) => {
        const abs = path.join(root, relPath);
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, content, 'utf8');
        return abs;
    };

    const read = (relPath) => fs.readFileSync(path.join(root, relPath), 'utf8');
    const exists = (relPath) => fs.existsSync(path.join(root, relPath));
    const checkSyntax = (relPath) => {
        const abs = path.isAbsolute(relPath) ? relPath : path.join(root, relPath);
        execFileSync(process.execPath, ['--check', abs]);
        return abs;
    };
    const cleanup = () => {
        fs.rmSync(root, { recursive: true, force: true });
    };

    if (includeBaseFiles) {
        write('server.js', '// st\n');
        write('package.json', JSON.stringify({ version }));
        write(`data/${userHandle}/settings.json`, '{}');
    }

    return { root, userDir, write, read, exists, checkSyntax, cleanup };
}

/**
 * Runs a callback inside a fresh MockStSandbox and guarantees temp cleanup on success or failure.
 */
export async function withMockStSandbox(optsOrFn, maybeFn) {
    const opts = typeof optsOrFn === 'function' ? {} : (optsOrFn || {});
    const fn = typeof optsOrFn === 'function' ? optsOrFn : maybeFn;
    const sb = createMockStSandbox(opts);
    try {
        return await fn(sb);
    } finally {
        sb.cleanup();
    }
}

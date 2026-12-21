import fs from 'node:fs';
import path from 'node:path';

const MAX_MANIFEST_CACHE = 512;
const manifestFileCache = new Map();

function isPathInsideDir(parentDir, childPath) {
    const rel = path.relative(parentDir, childPath);
    return rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel);
}

// [ST-LagFix v11.5.1] Mirrors ST 1.20.0 PR #6369 resolveFileInDirectory(): allows symlinked extension folders
// while blocking manifest.json symlinks that escape the extension's real directory.
function resolveManifestInExtensionDir(extDir) {
    try {
        const realRoot = fs.realpathSync(extDir);
        const realManifest = fs.realpathSync(path.join(extDir, 'manifest.json'));
        return isPathInsideDir(realRoot, realManifest) ? realManifest : null;
    } catch {
        return null;
    }
}

function readManifestCached(extDir) {
    const manifestPath = resolveManifestInExtensionDir(extDir);
    if (!manifestPath) return null;
    let st;
    try {
        st = fs.statSync(manifestPath);
        if (!st.isFile()) return null;
    } catch {
        return null;
    }

    const hit = manifestFileCache.get(manifestPath);
    if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) {
        return hit.json;
    }

    try {
        const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
        if (manifestFileCache.size >= MAX_MANIFEST_CACHE) {
            manifestFileCache.delete(manifestFileCache.keys().next().value);
        }
        manifestFileCache.set(manifestPath, { mtimeMs: st.mtimeMs, size: st.size, json: parsed });
        return parsed;
    } catch {
        return null;
    }
}

function isDirEntry(parentDir, ent) {
    if (ent.isDirectory()) return true;
    if (ent.isSymbolicLink()) {
        try {
            return fs.statSync(path.join(parentDir, ent.name)).isDirectory();
        } catch {
            return false;
        }
    }
    return false;
}

export function clearBootManifestCache() {
    manifestFileCache.clear();
}

export function collectExtensionManifests({ builtInDir, userExtDir, globalExtDir }) {
    const extensions = [];
    const manifests = Object.create(null);

    if (builtInDir && fs.existsSync(builtInDir)) {
        for (const ent of fs.readdirSync(builtInDir, { withFileTypes: true })) {
            if (ent.name === 'third-party' || !isDirEntry(builtInDir, ent)) continue;
            const json = readManifestCached(path.join(builtInDir, ent.name));
            if (!json) continue;
            extensions.push({ type: 'system', name: ent.name });
            manifests[ent.name] = json;
        }
    }

    const seenThirdParty = new Set();
    if (userExtDir && fs.existsSync(userExtDir)) {
        for (const ent of fs.readdirSync(userExtDir, { withFileTypes: true })) {
            if (!isDirEntry(userExtDir, ent)) continue;
            const json = readManifestCached(path.join(userExtDir, ent.name));
            if (!json) continue;
            const fullName = `third-party/${ent.name}`;
            seenThirdParty.add(fullName);
            extensions.push({ type: 'local', name: fullName });
            manifests[fullName] = json;
        }
    }

    if (globalExtDir && fs.existsSync(globalExtDir)) {
        for (const ent of fs.readdirSync(globalExtDir, { withFileTypes: true })) {
            if (!isDirEntry(globalExtDir, ent)) continue;
            const fullName = `third-party/${ent.name}`;
            if (seenThirdParty.has(fullName)) continue;
            const json = readManifestCached(path.join(globalExtDir, ent.name));
            if (!json) continue;
            extensions.push({ type: 'global', name: fullName });
            manifests[fullName] = json;
        }
    }

    return { extensions, manifests };
}

export function registerV8BootRoutes(router, deps) {
    if (!router || typeof router.get !== 'function') return;
    router.get('/st-v8-manifests', function (request, response) {
        try {
            const userExtDir = path.join(request.user.directories.extensions);
            const globalExtDir = deps.PUBLIC_DIRECTORIES.globalExtensions;
            if (!fs.existsSync(userExtDir)) fs.mkdirSync(userExtDir, { recursive: true });
            if (!fs.existsSync(globalExtDir)) fs.mkdirSync(globalExtDir, { recursive: true });

            const result = collectExtensionManifests({
                builtInDir: deps.PUBLIC_DIRECTORIES.extensions,
                userExtDir,
                globalExtDir,
            });
            return response.json({ ok: true, ...result });
        } catch (err) {
            console.error('[ST-LagFix v8 boot]', err);
            return response.status(500).json({ ok: false, error: err?.message || 'Manifest index error' });
        }
    });
}

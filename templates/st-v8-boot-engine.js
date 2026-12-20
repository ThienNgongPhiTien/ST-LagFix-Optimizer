import fs from 'node:fs';
import path from 'node:path';

const MAX_MANIFEST_CACHE = 512;
const manifestFileCache = new Map();

function readManifestCached(manifestPath) {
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
            const json = readManifestCached(path.join(builtInDir, ent.name, 'manifest.json'));
            if (!json) continue;
            extensions.push({ type: 'system', name: ent.name });
            manifests[ent.name] = json;
        }
    }

    const seenThirdParty = new Set();
    if (userExtDir && fs.existsSync(userExtDir)) {
        for (const ent of fs.readdirSync(userExtDir, { withFileTypes: true })) {
            if (!isDirEntry(userExtDir, ent)) continue;
            const json = readManifestCached(path.join(userExtDir, ent.name, 'manifest.json'));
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
            const json = readManifestCached(path.join(globalExtDir, ent.name, 'manifest.json'));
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

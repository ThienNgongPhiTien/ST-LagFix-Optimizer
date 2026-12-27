// @ts-check
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
    BACKUP_MANIFEST_KEYS,
    PATCH_ANCHOR_MARKERS,
    PLUGIN_ROUTES,
    ST_GLOBAL_KEYS,
} from '../modules/shared-constants.mjs';

const REPO_ROOT = path.resolve(new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:\/)/, '$1'));

function listJsFilesRecursive(absTarget, out = []) {
    if (!fs.existsSync(absTarget)) return out;
    const st = fs.statSync(absTarget);
    if (st.isFile()) {
        if (/\.(?:m?js)$/.test(absTarget)) out.push(absTarget);
        return out;
    }
    for (const ent of fs.readdirSync(absTarget, { withFileTypes: true })) {
        listJsFilesRecursive(path.join(absTarget, ent.name), out);
    }
    return out;
}

function readRepoFile(relPath) {
    return fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
}

function normalizeRouteBase(routePath) {
    return routePath.replace(/\/:[^/]+/g, '');
}

test('FM4: all __ST_*__ globals shared across >=2 source files and ST_GLOBAL_KEYS exist in types/globals.d.ts', () => {
    assert.equal(Object.isFrozen(ST_GLOBAL_KEYS), true);

    const sourceRoots = [
        'app.mjs',
        'modules',
        'public/js',
        'scripts',
        'templates',
        'extensions/ST-SpeedBoost',
    ];
    const files = sourceRoots.flatMap((rel) => listJsFilesRecursive(path.join(REPO_ROOT, rel)));
    assert.ok(files.length >= 111, `Expected >=111 source JS/MJS files, found ${files.length}`);

    const occurrences = new Map();
    for (const absFile of files) {
        const relFile = path.relative(REPO_ROOT, absFile).replace(/\\/g, '/');
        const text = fs.readFileSync(absFile, 'utf8');
        const matches = new Set(text.match(/__ST_[A-Z0-9_]+__/g) || []);
        for (const sym of matches) {
            if (!occurrences.has(sym)) occurrences.set(sym, []);
            occurrences.get(sym).push(relFile);
        }
    }

    const dtsText = readRepoFile('types/globals.d.ts');
    const ifaceBodyMatch = dtsText.match(/interface StLagFixGlobals \{([\s\S]*?)\r?\n\}/);
    assert.ok(ifaceBodyMatch, 'StLagFixGlobals interface must exist in types/globals.d.ts');
    const ifaceKeys = new Set([...ifaceBodyMatch[1].matchAll(/(__ST_[A-Z0-9_]+__)\??:/g)].map((m) => m[1]));
    const declareVarKeys = new Set([...dtsText.matchAll(/declare var (__ST_[A-Z0-9_]+__):/g)].map((m) => m[1]));

    const sharedGlobals = [...occurrences.entries()]
        .filter(([, fileList]) => fileList.length >= 2)
        .map(([sym]) => sym)
        .toSorted();

    assert.ok(sharedGlobals.length >= 49, `Expected >=49 shared globals, found ${sharedGlobals.length}`);

    const missingIface = sharedGlobals.filter((sym) => !ifaceKeys.has(sym));
    const missingDeclareVar = sharedGlobals.filter((sym) => !declareVarKeys.has(sym));
    assert.deepEqual(missingIface, [], `Missing from StLagFixGlobals in types/globals.d.ts: ${missingIface.join(', ')}`);
    assert.deepEqual(missingDeclareVar, [], `Missing declare var in types/globals.d.ts: ${missingDeclareVar.join(', ')}`);

    const exportedValues = Object.values(ST_GLOBAL_KEYS);
    assert.equal(new Set(exportedValues).size, exportedValues.length, 'ST_GLOBAL_KEYS values must be unique');
    for (const sym of sharedGlobals) {
        assert.ok(exportedValues.includes(sym), `ST_GLOBAL_KEYS missing shared global ${sym}`);
    }
    for (const sym of exportedValues) {
        assert.ok(ifaceKeys.has(sym), `ST_GLOBAL_KEYS entry ${sym} missing from types/globals.d.ts`);
    }
});

test('PLUGIN_ROUTES stays in parity between st-v10-server-plugin.mjs, st-v10-plugin-client.js, and client callers', () => {
    assert.equal(Object.isFrozen(PLUGIN_ROUTES), true);

    const PLUGIN_PREFIX = '/api/plugins/st-lagfix-server';
    const SERVER_ROUTE_FILES = new Set([
        'st-v10-server-plugin.mjs',
        'st-companion-relay.mjs',
    ]);
    const serverSrc = readRepoFile('templates/st-v10-server-plugin.mjs');
    const relaySrc = readRepoFile('templates/st-companion-relay.mjs');
    const combinedServerSrc = `${serverSrc}\n${relaySrc}`;
    const pluginClientSrc = readRepoFile('templates/st-v10-plugin-client.js');

    // st-v10-plugin-client.js provides the generic fetchPluginFirst() adapter while
    // concrete /api/plugins/st-lagfix-server/* calls live in templates/, ST-SpeedBoost/, and modules/patches/.
    assert.match(pluginClientSrc, /export async function fetchPluginFirst\s*\(/);

    const healthRoutesMatch = serverSrc.match(/routes:\s*\[([\s\S]*?)\]/);
    assert.ok(healthRoutesMatch, 'st-v10-server-plugin.mjs /health must expose routes array');
    const healthSubpaths = new Set(
        [...healthRoutesMatch[1].matchAll(/'(\/[^']+)'/g)].map((m) => m[1]),
    );
    const registeredSubpaths = new Set(
        [...combinedServerSrc.matchAll(/router\.(?:get|post)\('(\/[^']+)'/g)].map((m) => m[1]),
    );

    const clientCallerFiles = [
        ...listJsFilesRecursive(path.join(REPO_ROOT, 'templates'))
            .filter((f) => !SERVER_ROUTE_FILES.has(path.basename(f))),
        ...listJsFilesRecursive(path.join(REPO_ROOT, 'extensions/ST-SpeedBoost')),
        ...listJsFilesRecursive(path.join(REPO_ROOT, 'modules/patches')),
    ];
    const combinedClientSrc = clientCallerFiles
        .map((f) => {
            let src = fs.readFileSync(f, 'utf8');
            if (/(?:var|const|let)\s+API\s*=\s*['"]\/api\/plugins\/st-lagfix-server['"]/.test(src)) {
                src = src.replace(/\bAPI\s*\+\s*['"](\/[a-z0-9-]+)['"]/g, `${PLUGIN_PREFIX}$1`);
            }
            return src;
        })
        .join('\n');

    const SERVER_ONLY_ROUTES = new Set([
        PLUGIN_ROUTES.HEALTH,
        PLUGIN_ROUTES.WI_KEYS,
    ]);

    const normalizedConstantBases = new Set();
    for (const [constName, fullPath] of Object.entries(PLUGIN_ROUTES)) {
        assert.ok(
            fullPath.startsWith(`${PLUGIN_PREFIX}/`),
            `PLUGIN_ROUTES.${constName} must start with ${PLUGIN_PREFIX}/`,
        );
        const subpath = fullPath.slice(PLUGIN_PREFIX.length);
        assert.ok(
            registeredSubpaths.has(subpath),
            `Server plugin missing router registration for ${subpath}`,
        );
        assert.ok(
            healthSubpaths.has(subpath),
            `Server plugin /health routes list missing ${subpath}`,
        );

        const normalizedBase = normalizeRouteBase(fullPath);
        normalizedConstantBases.add(normalizedBase);
        if (!SERVER_ONLY_ROUTES.has(fullPath)) {
            assert.ok(
                combinedClientSrc.includes(normalizedBase),
                `No client caller references ${normalizedBase} (from PLUGIN_ROUTES.${constName})`,
            );
        }
    }

    for (const subpath of registeredSubpaths) {
        const expectedFull = `${PLUGIN_PREFIX}${subpath}`;
        assert.ok(
            Object.values(PLUGIN_ROUTES).includes(expectedFull),
            `Server route ${expectedFull} is missing from PLUGIN_ROUTES`,
        );
    }

    const clientRouteCalls = new Set(
        [...combinedClientSrc.matchAll(/\/api\/plugins\/st-lagfix-server\/[a-z0-9-]+/g)].map((m) => m[0]),
    );
    for (const clientRoute of clientRouteCalls) {
        assert.ok(
            normalizedConstantBases.has(clientRoute),
            `Client caller route ${clientRoute} is missing from PLUGIN_ROUTES`,
        );
    }
});

test('BACKUP_MANIFEST_KEYS matches per-key ownership in patch-primitives.mjs, permanent-backup.mjs, and contracts.d.ts', () => {
    assert.equal(Object.isFrozen(BACKUP_MANIFEST_KEYS), true);

    const primitivesSrc = readRepoFile('modules/patch-primitives.mjs');
    const permanentSrc = readRepoFile('modules/permanent-backup.mjs');
    const contractsSrc = readRepoFile('types/contracts.d.ts');

    const expectedOwners = {
        id: ['primitives', 'permanent'],
        createdAt: ['primitives', 'permanent'],
        stPath: ['primitives'],
        userHandle: ['primitives', 'permanent'],
        selectedIds: ['primitives'],
        entries: ['primitives', 'permanent'],
        permanent: ['permanent'],
        unlimited: ['permanent'],
        kind: ['primitives', 'permanent'],
        restoringFromBackupId: ['permanent'],
        source: ['primitives', 'permanent'],
        dataRootAbs: ['primitives', 'permanent'],
        fingerprint: ['permanent'],
        totalBytes: ['permanent'],
        totalMB: ['permanent'],
        capMB: ['permanent'],
        fileCount: ['permanent'],
        skippedOversizedCount: ['permanent'],
        action: ['primitives', 'permanent'],
        relPath: ['primitives', 'permanent'],
        backupRelPath: ['primitives', 'permanent'],
        isDir: ['primitives'],
        size: ['permanent'],
        mtimeMs: ['permanent'],
        targetAbs: ['primitives', 'permanent'],
    };

    const keyValues = Object.values(BACKUP_MANIFEST_KEYS);
    assert.deepEqual(
        keyValues.toSorted(),
        Object.keys(expectedOwners).toSorted(),
        'BACKUP_MANIFEST_KEYS must match the exact audited backup manifest key set',
    );

    for (const [constName, key] of Object.entries(BACKUP_MANIFEST_KEYS)) {
        const owners = expectedOwners[key];
        const fieldRegex = new RegExp(`(?:\\.|\\b)${key}(?:\\s*:|\\b)|BACKUP_MANIFEST_KEYS\\.${constName}\\b`);
        if (owners.includes('primitives')) {
            assert.match(primitivesSrc, fieldRegex, `patch-primitives.mjs missing backup key "${key}"`);
        }
        if (owners.includes('permanent')) {
            assert.match(permanentSrc, fieldRegex, `permanent-backup.mjs missing backup key "${key}"`);
        }
    }

    const manifestMatch = contractsSrc.match(/interface BackupManifest \{([\s\S]*?)\}/);
    const entryMatch = contractsSrc.match(/interface BackupEntry \{([\s\S]*?)\}/);
    assert.ok(manifestMatch, 'BackupManifest interface must exist in types/contracts.d.ts');
    assert.ok(entryMatch, 'BackupEntry interface must exist in types/contracts.d.ts');
    const contractBlocks = `${manifestMatch[1]}\n${entryMatch[1]}`;
    const contractFields = new Set(
        [...contractBlocks.matchAll(/^\s*([A-Za-z0-9_]+)\??:/gm)].map((m) => m[1]),
    );
    const manifestFields = new Set(
        [...manifestMatch[1].matchAll(/^\s*([A-Za-z0-9_]+)\??:/gm)].map((m) => m[1]),
    );
    for (const contractField of contractFields) {
        assert.ok(
            keyValues.includes(contractField),
            `BackupManifest/BackupEntry field "${contractField}" in types/contracts.d.ts missing from BACKUP_MANIFEST_KEYS`,
        );
    }
    for (const key of keyValues) {
        assert.ok(
            contractFields.has(key),
            `BACKUP_MANIFEST_KEYS key "${key}" missing from BackupManifest/BackupEntry in types/contracts.d.ts`,
        );
    }
    for (const manifestKey of [
        BACKUP_MANIFEST_KEYS.CAP_MB,
        BACKUP_MANIFEST_KEYS.FILE_COUNT,
        BACKUP_MANIFEST_KEYS.SKIPPED_OVERSIZED_COUNT,
    ]) {
        assert.ok(
            manifestFields.has(manifestKey),
            `BackupManifest missing "${manifestKey}" in types/contracts.d.ts`,
        );
    }
});

test('PATCH_ANCHOR_MARKERS appear in modules/patches/*.mjs and core-patch-specs/inspector', () => {
    assert.equal(Object.isFrozen(PATCH_ANCHOR_MARKERS), true);

    const patcherFiles = listJsFilesRecursive(path.join(REPO_ROOT, 'modules/patches'));
    assert.ok(patcherFiles.length >= 15, `Expected >=15 patcher files, found ${patcherFiles.length}`);
    const combinedPatchersSrc = patcherFiles.map((f) => fs.readFileSync(f, 'utf8')).join('\n');
    const specsSrc = readRepoFile('modules/core-patch-specs.mjs');
    const inspectorSrc = readRepoFile('modules/core-patch-inspector.mjs');
    const combinedInspectorsSrc = `${specsSrc}\n${inspectorSrc}`;

    const values = Object.values(PATCH_ANCHOR_MARKERS);
    assert.equal(new Set(values).size, values.length, 'PATCH_ANCHOR_MARKERS values must be unique');
    assert.ok(values.length > 0, 'PATCH_ANCHOR_MARKERS must not be empty');

    assert.match(specsSrc, /import\s+\{[^}]*\bPATCH_ANCHOR_MARKERS\b[^}]*\}\s+from\s+'\.\/shared-constants\.mjs'/);
    assert.match(inspectorSrc, /import\s+\{[^}]*\bPATCH_ANCHOR_MARKERS\b[^}]*\}\s+from\s+'\.\/shared-constants\.mjs'/);

    for (const [name, marker] of Object.entries(PATCH_ANCHOR_MARKERS)) {
        assert.ok(
            combinedPatchersSrc.includes(marker),
            `PATCH_ANCHOR_MARKERS.${name} ("${marker}") not found in modules/patches/*.mjs`,
        );
        const constRefRe = new RegExp(`\\bPATCH_ANCHOR_MARKERS\\.${name}\\b`);
        assert.ok(
            constRefRe.test(combinedInspectorsSrc) || combinedInspectorsSrc.includes(marker),
            `PATCH_ANCHOR_MARKERS.${name} ("${marker}") not referenced in core-patch-specs.mjs or core-patch-inspector.mjs`,
        );
    }
});

test('FM3: pack-release-zip.py excludes types/ and jsconfig.json while keeping modules/ and pure shared-constants', () => {
    const packPy = readRepoFile('scripts/pack-release-zip.py');
    const keepDirsMatch = packPy.match(/KEEP_DIRS\s*=\s*\{([\s\S]*?)\}/);
    const keepFilesMatch = packPy.match(/KEEP_FILES\s*=\s*\{([\s\S]*?)\}/);
    assert.ok(keepDirsMatch, 'KEEP_DIRS set must exist in scripts/pack-release-zip.py');
    assert.ok(keepFilesMatch, 'KEEP_FILES set must exist in scripts/pack-release-zip.py');

    const keepDirs = new Set([...keepDirsMatch[1].matchAll(/'([^']+)'/g)].map((m) => m[1]));
    const keepFiles = new Set([...keepFilesMatch[1].matchAll(/'([^']+)'/g)].map((m) => m[1]));

    assert.equal(keepDirs.has('modules'), true, 'KEEP_DIRS must include modules');
    assert.equal(keepDirs.has('types'), false, 'KEEP_DIRS must exclude types');
    assert.equal(keepDirs.has('types/'), false, 'KEEP_DIRS must exclude types/');
    assert.equal(keepFiles.has('jsconfig.json'), false, 'KEEP_FILES must exclude jsconfig.json');

    const sharedConstSrc = readRepoFile('modules/shared-constants.mjs');
    assert.equal(/^\s*import\s+/m.test(sharedConstSrc), false, 'modules/shared-constants.mjs must have zero runtime imports');

    const standaloneFiles = [
        ...listJsFilesRecursive(path.join(REPO_ROOT, 'templates')),
        ...listJsFilesRecursive(path.join(REPO_ROOT, 'extensions/ST-SpeedBoost')),
    ];
    assert.ok(standaloneFiles.length > 0, 'Expected standalone JS/MJS files under templates/ and extensions/ST-SpeedBoost/');
    const sharedConstImportRe = /(?:(?:import|from)\s+['"`][^'"`]*shared-constants\.mjs['"`]|(?:import|require)\s*\(\s*['"`][^'"`]*shared-constants\.mjs['"`]\s*\))/;
    for (const absFile of standaloneFiles) {
        const relFile = path.relative(REPO_ROOT, absFile).replace(/\\/g, '/');
        const src = fs.readFileSync(absFile, 'utf8');
        assert.equal(
            sharedConstImportRe.test(src),
            false,
            `${relFile} must deploy standalone and never import shared-constants.mjs`,
        );
    }
});

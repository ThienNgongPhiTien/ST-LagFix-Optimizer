// @ts-check
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SEMVER_RE = /^\d+\.\d+\.\d+$/;

/** @type {Array<{ file: string, re: RegExp }>} */
const TARGETS = [
    { file: 'package.json', re: /("version"\s*:\s*")\d+\.\d+\.\d+(")/g },
    { file: 'extensions/ST-SpeedBoost/manifest.json', re: /("version"\s*:\s*")\d+\.\d+\.\d+(")/g },
    { file: 'extensions/ST-SpeedBoost/index.js', re: /(toolVersion:\s*')\d+\.\d+\.\d+(')/g },
    { file: 'extensions/ST-SpeedBoost/diagnostics-telemetry.js', re: /(toolVersion\s*=\s*')\d+\.\d+\.\d+(')/g },
    { file: 'templates/st-v10-server-plugin.mjs', re: /(version:\s*')\d+\.\d+\.\d+(')/g },
    { file: 'public/js/main.mjs', re: /(state\.toolVersion\s*\|\|\s*')\d+\.\d+\.\d+(')/g },
    { file: 'README.md', re: /(Phiên bản hiện tại:\*\*\s*`v)\d+\.\d+\.\d+(`)/g },
    { file: 'SECURITY.md', re: /(ST-LagFix-Optimizer-v)\d+\.\d+\.\d+(\.zip)/g },
    { file: 'templates/st-v12-wasm-bridge.js', re: /(const WASM_ASSET_VERSION\s*=\s*')\d+\.\d+\.\d+(')/g },
    { file: 'rust/st-lagfix-core/Cargo.toml', re: /(name\s*=\s*"st-lagfix-core"\r?\nversion\s*=\s*")\d+\.\d+\.\d+(")/g },
    { file: 'rust/st-lagfix-core/Cargo.lock', re: /(name\s*=\s*"st-lagfix-core"\r?\nversion\s*=\s*")\d+\.\d+\.\d+(")/g },
];

const arg = String(process.argv[2] || '').trim();
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));
const currentVersion = String(pkg.version || '').trim();

if (!arg || arg === '--check') {
    /** @type {string[]} */
    const mismatches = [];
    for (const target of TARGETS) {
        const text = fs.readFileSync(path.join(ROOT_DIR, target.file), 'utf8');
        const matches = [...text.matchAll(target.re)];
        if (matches.length === 0) {
            mismatches.push(`${target.file}: version marker not found`);
            continue;
        }
        for (const m of matches) {
            const found = m[0].match(/\d+\.\d+\.\d+/)?.[0];
            if (found !== currentVersion) {
                mismatches.push(`${target.file}: found ${found}, expected ${currentVersion}`);
            }
        }
    }
    if (mismatches.length > 0) {
        console.error(`Version drift detected (package.json=${currentVersion}):\n- ${mismatches.join('\n- ')}`);
        process.exit(1);
    }
    console.log(`VERSION_OK: all ${TARGETS.length} files match ${currentVersion}`);
    process.exit(0);
}

const nextVersion = arg.replace(/^v/i, '');
if (!SEMVER_RE.test(nextVersion)) {
    console.error('Usage: node scripts/bump-version.mjs <MAJOR.MINOR.PATCH | --check>');
    process.exit(1);
}

let updatedCount = 0;
for (const target of TARGETS) {
    const fullPath = path.join(ROOT_DIR, target.file);
    const prev = fs.readFileSync(fullPath, 'utf8');
    const next = prev.replace(target.re, (match) => match.replace(/\d+\.\d+\.\d+/, nextVersion));
    if (next === prev && !prev.includes(nextVersion)) {
        console.error(`Failed to update version in ${target.file}`);
        process.exit(1);
    }
    if (next !== prev) {
        fs.writeFileSync(fullPath, next, 'utf8');
        updatedCount++;
    }
}

console.log(`Updated version ${currentVersion} -> ${nextVersion} across ${updatedCount} file(s).`);
console.log('Next: update CHANGELOG.md, run tests, commit, tag v' + nextVersion + ', push, and publish Release zip.');

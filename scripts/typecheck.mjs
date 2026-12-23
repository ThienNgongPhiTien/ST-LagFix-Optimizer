// @ts-check
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const IS_WIN = process.platform === 'win32';

/**
 * Finds a local or PATH executable for the requested CLI tool.
 * @param {string} toolName
 * @returns {string | null}
 */
function findBinary(toolName) {
    const names = IS_WIN ? [`${toolName}.cmd`, `${toolName}.exe`, toolName] : [toolName];
    const searchDirs = [path.join(ROOT_DIR, 'node_modules', '.bin')];
    const pathEnv = process.env.PATH || process.env.Path || '';
    for (const dir of pathEnv.split(path.delimiter)) {
        if (dir) searchDirs.push(dir);
    }
    for (const dir of searchDirs) {
        for (const name of names) {
            const candidate = path.join(dir, name);
            if (fs.existsSync(candidate)) return candidate;
        }
    }
    return null;
}

/**
 * Quotes a single CLI argument for safe shell invocation when needed on Windows.
 * @param {string} arg
 * @returns {string}
 */
function quoteShellArg(arg) {
    if (!/[ \t"&|<>^()]/.test(arg)) return arg;
    return `"${arg.replace(/"/g, '\\"')}"`;
}

const extraArgs = process.argv.slice(2);
const tscArgs = extraArgs.length > 0 ? extraArgs : ['-p', 'jsconfig.json', '--noEmit'];
const localTsc = findBinary('tsc');

let result;
if (localTsc) {
    const needsShell = IS_WIN && /\.(cmd|bat)$/i.test(localTsc);
    result = needsShell
        ? spawnSync([quoteShellArg(localTsc), ...tscArgs.map(quoteShellArg)].join(' '), { stdio: 'inherit', shell: true })
        : spawnSync(localTsc, tscArgs, { stdio: 'inherit' });
} else {
    const npxArgs = ['--yes', '--package=typescript@5.8', 'tsc', ...tscArgs];
    result = IS_WIN
        ? spawnSync(['npx', ...npxArgs.map(quoteShellArg)].join(' '), { stdio: 'inherit', shell: true })
        : spawnSync('npx', npxArgs, { stdio: 'inherit' });
}

if (result.error) {
    console.error(result.error.message);
    process.exit(1);
}
if (result.signal) {
    console.error(`tsc terminated by signal ${result.signal}`);
}
process.exit(result.status ?? 1);

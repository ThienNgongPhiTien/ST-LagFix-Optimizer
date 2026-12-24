// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
import fs from 'node:fs';
import module from 'node:module';
import path from 'node:path';

/**
 * @param {string} [baseDir]
 * @returns {{ enabled: boolean, reason?: string, status?: number, directory?: string }}
 */
export function enableV9CompileCache(baseDir) {
    if (process.env.ST_V9_DISABLE_COMPILE_CACHE === '1') {
        return { enabled: false, reason: 'disabled_by_env' };
    }
    if (typeof process.versions?.bun === 'string') {
        return { enabled: false, reason: 'bun_runtime' };
    }
    if (typeof module.enableCompileCache !== 'function') {
        return { enabled: false, reason: 'unsupported_node_version' };
    }
    try {
        const root = baseDir ? path.resolve(String(baseDir)) : process.cwd();
        const cacheDir = path.join(root, 'data', '_cache', 'v8_compile_cache');
        fs.mkdirSync(cacheDir, { recursive: true });
        const res = module.enableCompileCache(cacheDir);
        const status = res?.status ?? 1;
        const compileCacheStatus = /** @type {any} */ (module).constants?.compileCacheStatus;
        return {
            enabled: status === 1 || status === 2 || status === compileCacheStatus?.ENABLED || status === compileCacheStatus?.ALREADY_ENABLED,
            status,
            directory: res?.directory || cacheDir,
        };
    } catch (err) {
        return { enabled: false, reason: err?.message || 'compile_cache_error' };
    }
}

// @ts-check
import path from 'node:path';
import { patchJsFile } from '../patch-primitives.mjs';
import { isCoreHookApplied } from '../core-patch-specs.mjs';

export const COLD_ROUTER_ALLOWLIST = Object.freeze([
    'tokenizers',
    'novelai',
    'stable-diffusion',
    'horde',
    'vectors',
    'translate',
    'classify',
    'caption',
    'search',
    'speech',
    'azure',
    'minimax',
    'volcengine',
]);

const LAZY_ROUTER_HELPER = [
    'function _stLazyRouterV14(specifier) {',
    '    let loaded = null;',
    '    let pending = null;',
    '    return (req, res, next) => {',
    '        if (loaded) return loaded(req, res, next);',
    '        if (!pending) {',
    '            pending = import(specifier).then((mod) => {',
    "                if (!mod || typeof mod.router !== 'function') {",
    '                    throw new Error(`Lazy router module missing router export: ${specifier}`);',
    '                }',
    '                loaded = mod.router;',
    '                return loaded;',
    '            }).catch((err) => {',
    '                pending = null;',
    '                throw err;',
    '            });',
    '        }',
    '        pending.then((router) => {',
    '            try {',
    '                router(req, res, next);',
    '            } catch (err) {',
    '                next(err);',
    '            }',
    '        }, next);',
    '    };',
    '}',
].join('\n');

/**
 * @param {string} value
 * @returns {string}
 */
function escapeRegExp(value) {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Converts eligible cold Express routers in `src/server-startup.js` to lazy dynamic imports.
 * @param {{
 *   stPath: string,
 *   backup: import('../patch-primitives.mjs').BackupSession | null,
 * }} ctx
 * @returns {Promise<{ changed: boolean, status: string, reason?: string }>}
 */
export async function patchServerStartupLazyRouters(ctx) {
    const targetPath = path.join(ctx.stPath, 'src/server-startup.js');
    return patchJsFile(ctx.backup, targetPath, (src) => {
        if (isCoreHookApplied('patch_v14_lazy_routers', 'src/server-startup.js', src)) {
            return { status: 'already_applied' };
        }
        if (!src.includes('export function setupPrivateEndpoints(')) {
            return { status: 'incompatible', reason: 'Missing setupPrivateEndpoints in src/server-startup.js' };
        }

        let out = src;
        let converted = 0;

        for (const name of COLD_ROUTER_ALLOWLIST) {
            const importRe = new RegExp(
                `^[ \\t]*import\\s*\\{\\s*router\\s+as\\s+([A-Za-z_$][\\w$]*)\\s*\\}\\s*from\\s*['"]\\.\\/endpoints\\/${escapeRegExp(name)}\\.js['"];?[ \\t]*\\n`,
                'm',
            );
            const importMatch = importRe.exec(out);
            if (!importMatch) continue;

            const alias = importMatch[1];
            const mountRe = new RegExp(
                `(app\\.use\\(\\s*['"][^'"]+['"]\\s*,\\s*)${escapeRegExp(alias)}(\\s*\\);)`,
                'g',
            );
            const mounts = [...out.matchAll(mountRe)];
            if (mounts.length === 0) continue;

            const withoutImportAndMounts = out
                .replace(importMatch[0], '')
                .replace(mountRe, '$1$2');
            if (new RegExp(`\\b${escapeRegExp(alias)}\\b`).test(withoutImportAndMounts)) {
                continue;
            }

            const specifier = `./endpoints/${name}.js`;
            out = out
                .replace(importMatch[0], '')
                .replace(mountRe, `$1_stLazyRouterV14('${specifier}')$2`);
            converted++;
        }

        if (converted === 0) {
            return { status: 'incompatible', reason: 'No convertible cold routers found in src/server-startup.js' };
        }

        const anchorWithJsdocRe = /(\/\*\*(?:(?!\*\/)[\s\S])*\*\/\s*)?export function setupPrivateEndpoints\(/;
        if (!anchorWithJsdocRe.test(out)) {
            return { status: 'incompatible', reason: 'Could not locate helper injection anchor in src/server-startup.js' };
        }
        out = out.replace(anchorWithJsdocRe, (match) => `${LAZY_ROUTER_HELPER}\n\n${match}`);

        return { status: 'applied', content: out };
    });
}

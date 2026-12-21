import fs from 'node:fs';
import path from 'node:path';
import { patchJsFile } from '../patch-primitives.mjs';
import { isCoreHookApplied, needsSafeExtDeletePatch } from '../core-patch-specs.mjs';
import { replaceTokenSequence } from '../structural-patcher.mjs';

export async function applyServerMiscPatch(ctx) {
    const { stPath, selected, backup, results, incompatibleFiles } = ctx;
    if (selected.has('patch_server_misc')) {
        const appliedParts = [];
        const failedParts = [];

        // 14a. server-main.js (loopback gzip skip + native zstd + zero-parse raw JSON pass-through /api/settings/save + scoped static cache + parallel boot v6.0.0)
        const rMain = await patchJsFile(backup, path.join(stPath, 'src/server-main.js'), (src) => {
            if (isCoreHookApplied('patch_server_misc', 'src/server-main.js', src)) {
                return { status: 'already_applied' };
            }
            const oldStockAnchor = 'app.use(compression());';
            const oldPatchedAnchor = `app.use(compression({\n    level: 1,\n    filter: (req, res) => {\n        const ip = req.socket?.remoteAddress || '';\n        const isLoopback = !req.headers['x-forwarded-for'] && (ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1');\n        if (isLoopback) {\n            return false;\n        }\n        return compression.filter(req, res);\n    },\n}));`;
            const hasStock = src.includes(oldStockAnchor);
            const hasOldPatched = !hasStock && src.includes(oldPatchedAnchor);
            const hasV52Zstd = src.includes('_stZstdRemoteMiddleware');
            if (!hasStock && !hasOldPatched && !hasV52Zstd) return { status: 'incompatible' };

            let out = src;
            let didChange = false;
            if (!out.includes("import zlib from 'node:zlib';") && !out.includes("import zlib from 'zlib';")) {
                const fsImp = "import fs from 'node:fs';";
                if (out.includes(fsImp)) out = out.replace(fsImp, `${fsImp}\nimport zlib from 'node:zlib';`);
                else out = `import zlib from 'node:zlib';\n${out}`;
                didChange = true;
            }

            if (!hasV52Zstd) {
                const replacement = `const _stHasHttpZstd = typeof zlib.zstdCompress === 'function';
const _stHttpZstdOpts = _stHasHttpZstd && zlib.constants?.ZSTD_c_compressionLevel !== undefined ? { params: { [zlib.constants.ZSTD_c_compressionLevel]: 1 } } : undefined;
function _stZstdRemoteMiddleware(req, res, next) {
    if (!_stHasHttpZstd || req.method === 'HEAD' || req.headers.range) return next();
    const ip = req.socket?.remoteAddress || '';
    const isLoopback = !req.headers['x-forwarded-for'] && (ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1');
    if (isLoopback) return next();
    const ae = String(req.headers['accept-encoding'] || '');
    if (!/\\bzstd\\b/i.test(ae)) return next();

    const origSend = res.send.bind(res);
    let handled = false;
    res.send = function stZstdSend(body) {
        if (handled || res.headersSent || res.getHeader('Content-Encoding') || res.statusCode < 200 || res.statusCode === 204 || res.statusCode === 304) {
            return origSend(body);
        }
        const isStr = typeof body === 'string';
        const isBuf = Buffer.isBuffer(body);
        if (!isStr && !isBuf) {
            return origSend(body);
        }
        const ct = String(res.getHeader('Content-Type') || '');
        if ((isBuf && !ct) || (ct && /^(?:image|audio|video|font)\\/|text\\/event-stream|application\\/(?:octet-stream|zip|gzip|zstd|wasm|pdf)/i.test(ct)) || /no-transform/i.test(String(res.getHeader('Cache-Control') || ''))) {
            handled = true;
            return origSend(body);
        }
        const buf = isStr ? Buffer.from(body, 'utf8') : body;
        if (buf.length < 2048) {
            handled = true;
            return origSend(body);
        }
        handled = true;
        if (!ct) {
            res.setHeader('Content-Type', isStr ? 'text/html; charset=utf-8' : 'application/octet-stream');
        }
        res.vary('Accept-Encoding');
        zlib.zstdCompress(buf, _stHttpZstdOpts, (err, compressed) => {
            if (res.headersSent || res.writableEnded) return;
            if (err || !compressed || compressed.length >= buf.length) {
                origSend(buf);
                return;
            }
            res.setHeader('Content-Encoding', 'zstd');
            res.setHeader('Content-Length', compressed.length);
            origSend(compressed);
        });
        return res;
    };
    return next();
}
app.use(_stZstdRemoteMiddleware);
app.use(compression({
    level: 1,
    filter: (req, res) => {
        const ip = req.socket?.remoteAddress || '';
        const isLoopback = !req.headers['x-forwarded-for'] && (ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1');
        if (isLoopback) {
            return false;
        }
        return compression.filter(req, res);
    },
}));`;
                out = out.replace(hasStock ? oldStockAnchor : oldPatchedAnchor, replacement);
                didChange = true;
            }

            if (!out.includes('_stRawSettingsSaveV53')) {
                const bpAnchor = `app.use(bodyParser.json({ limit: '500mb' }));`;
                if (out.includes(bpAnchor)) {
                    const rawSaveMw = `// [ST-LagFix v5.3.0] _stRawSettingsSaveV53 — Zero-parse/zero-stringify raw JSON pass-through for uncompressed POST /api/settings/save
app.post('/api/settings/save', (req, res, next) => {
    const ct = String(req.headers['content-type'] || '').toLowerCase();
    const ce = String(req.headers['content-encoding'] || '').trim();
    if (!ct.includes('application/json') || (ce && ce.toLowerCase() !== 'identity')) {
        return next();
    }
    const expectedLen = req.headers['content-length'] !== undefined ? Number(req.headers['content-length']) : null;
    const MAX_BYTES = 500 * 1024 * 1024;
    if (expectedLen !== null && (!Number.isFinite(expectedLen) || expectedLen < 2 || expectedLen > MAX_BYTES)) {
        return res.status(400).send('Invalid Content-Length');
    }
    const chunks = [];
    let totalBytes = 0;
    let aborted = false;
    req.on('data', (chunk) => {
        if (aborted) return;
        totalBytes += chunk.length;
        if (totalBytes > MAX_BYTES) {
            aborted = true;
            req.pause();
            return res.status(413).send('Payload Too Large');
        }
        chunks.push(chunk);
    });
    req.on('aborted', () => { aborted = true; });
    req.on('error', (err) => { if (!aborted) { aborted = true; next(err); } });
    req.on('end', () => {
        if (aborted) return;
        if (expectedLen !== null && totalBytes !== expectedLen) {
            return res.status(400).send('Request body size mismatch');
        }
        const rawStr = (chunks.length === 1 ? chunks[0] : Buffer.concat(chunks, totalBytes)).toString('utf8');
        const trimmed = rawStr.trim();
        if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) {
            return res.status(400).send('Invalid JSON object');
        }
        try {
            const parsedCheck = JSON.parse(rawStr);
            if (!parsedCheck || typeof parsedCheck !== 'object' || Array.isArray(parsedCheck)) {
                return res.status(400).send('Invalid JSON object');
            }
        } catch {
            return res.status(400).send('Invalid JSON object');
        }
        req._stRawSettingsJson = rawStr;
        req.body = {};
        req._body = true;
        next();
    });
});
`;
                    out = out.replace(bpAnchor, rawSaveMw + bpAnchor);
                    didChange = true;
                }
            }

            if (!out.includes('_stStaticCacheV53')) {
                const oldStatic = `app.use(express.static(path.join(serverDirectory, 'public'), {}));`;
                if (out.includes(oldStatic)) {
                    const newStatic = `// [ST-LagFix v5.3.0] _stStaticCacheV53 — 24h Cache-Control for immutable fonts/images/libs only (scripts stay max-age=0)
app.use(express.static(path.join(serverDirectory, 'public'), {
    etag: true,
    lastModified: true,
    setHeaders: (res, filePath) => {
        const norm = String(filePath).replace(/\\\\/g, '/');
        if (/\\/public\\/(?:webfonts|img|lib)\\//i.test(norm)) {
            res.setHeader('Cache-Control', 'public, max-age=86400');
        }
    },
}));`;
                    out = out.replace(oldStatic, newStatic);
                    didChange = true;
                }
            }

            if (!out.includes('_stParallelBootV6')) {
                const oldPreSetup = `async function preSetupTasks() {
    const version = await getVersion();

    // Print formatted header
    console.log();
    console.log(\`SillyTavern \${version.pkgVersion}\`);
    if (version.gitBranch && version.commitDate) {
        const date = new Date(version.commitDate);
        const localDate = date.toLocaleString('en-US', { timeZoneName: 'short' });
        console.log(\`Running '\${version.gitBranch}' (\${version.gitRevision}) - \${localDate}\`);
        if (!version.isLatest && ['staging', 'release'].includes(version.gitBranch)) {
            console.log('INFO: Currently not on the latest commit.');
            console.log('      Run \\'git pull\\' to update. If you have any merge conflicts, run \\'git reset --hard\\' and \\'git pull\\' to reset your branch.');
        }
    }
    console.log();

    const directories = await getUserDirectoriesList();
    await migrateGroupChatsMetadataFormat(directories);
    await checkForNewContent(directories);
    await diskCache.verify(directories);
    migrateFlatSecrets(directories);
    cleanUploads();
    migrateAccessLog();

    await settingsInit();
    await statsInit();`;
                const newPreSetup = `async function preSetupTasks() {
    // [ST-LagFix v6.0.0] _stParallelBootV6 — Overlap getVersion() git calls & parallelize IO boot tasks
    const _stVersionPromise = getVersion();
    const directories = await getUserDirectoriesList();
    await migrateGroupChatsMetadataFormat(directories);
    await Promise.all([
        checkForNewContent(directories),
        diskCache.verify(directories),
        settingsInit(),
        statsInit(),
    ]);
    migrateFlatSecrets(directories);
    cleanUploads();
    migrateAccessLog();

    const version = await _stVersionPromise;
    console.log();
    console.log(\`SillyTavern \${version.pkgVersion}\`);
    if (version.gitBranch && version.commitDate) {
        const date = new Date(version.commitDate);
        const localDate = date.toLocaleString('en-US', { timeZoneName: 'short' });
        console.log(\`Running '\${version.gitBranch}' (\${version.gitRevision}) - \${localDate}\`);
        if (!version.isLatest && ['staging', 'release'].includes(version.gitBranch)) {
            console.log('INFO: Currently not on the latest commit.');
            console.log('      Run \\'git pull\\' to update. If you have any merge conflicts, run \\'git reset --hard\\' and \\'git pull\\' to reset your branch.');
        }
    }
    console.log();`;
                if (out.includes(oldPreSetup)) {
                    out = out.replace(oldPreSetup, newPreSetup);
                    didChange = true;
                } else {
                    const preMatch = out.match(/async function preSetupTasks\(\) \{\n([\t ]*const version = await getVersion\(\);[\s\S]*?console\.log\(\);\n)\n[\t ]*const directories = await getUserDirectoriesList\(\);\n([\s\S]*?)\n[\t ]*await statsInit\(\);/);
                    if (preMatch) {
                        const versionBlock = preMatch[1];
                        const bodyLines = preMatch[2].split('\n').map(l => l.trim()).filter(Boolean);
                        const mgLine = bodyLines.find(l => l.includes('migrateGroupChatsMetadataFormat(')) || '';
                        const skipRe = /^(?:await\s+)?(?:migrateGroupChatsMetadataFormat|checkForNewContent|diskCache\.verify|settingsInit|statsInit)\(/;
                        const extraLines = bodyLines.filter(l => !skipRe.test(l));
                        const fallbackNewPre = [
                            'async function preSetupTasks() {',
                            '    // [ST-LagFix v6.0.0] _stParallelBootV6 — Overlap getVersion() git calls & parallelize IO boot tasks',
                            '    const _stVersionPromise = getVersion();',
                            '    const directories = await getUserDirectoriesList();',
                            ...(mgLine ? [`    ${mgLine}`] : []),
                            '    await Promise.all([',
                            '        checkForNewContent(directories),',
                            '        diskCache.verify(directories),',
                            '        settingsInit(),',
                            '        statsInit(),',
                            '    ]);',
                            ...extraLines.map(l => `    ${l}`),
                            '',
                            versionBlock.replace('const version = await getVersion();', 'const version = await _stVersionPromise;').trimEnd(),
                        ].join('\n');
                        out = out.replace(preMatch[0], () => fallbackNewPre);
                        didChange = true;
                    }
                }
            }

            return didChange ? { status: 'applied', content: out } : { status: 'already_applied' };
        });
        if (rMain.changed) appliedParts.push('zstd LAN + pass-through raw /api/settings/save + static cache webfonts/img/lib');
        if (rMain.status === 'incompatible') incompatibleFiles.push({ checkId: 'patch_server_misc', rel: 'src/server-main.js', needle: 'app.use(compression())' });
        if (rMain.status === 'failed') failedParts.push(rMain.reason);

        // 14b. endpoints/settings.js
        const rSet = await patchJsFile(backup, path.join(stPath, 'src/endpoints/settings.js'), (src) => {
            if (isCoreHookApplied('patch_server_misc', 'src/endpoints/settings.js', src)) return { status: 'already_applied' };
            const oldBlock = `    const content1 = fs.readFileSync(file1);\n    const content2 = fs.readFileSync(file2);\n    return content1.toString() === content2.toString();`;
            const newBlock = `    if (fs.statSync(file1).size !== fs.statSync(file2).size) {\n        return false;\n    }\n\n    const content1 = fs.readFileSync(file1);\n    const content2 = fs.readFileSync(file2);\n    return content1.equals(content2);`;
            if (!src.includes(oldBlock)) return { status: 'incompatible' };
            return { status: 'applied', content: src.replace(oldBlock, newBlock) };
        });
        if (rSet.changed) appliedParts.push('Buffer.equals cho areFilesEqual');
        if (rSet.status === 'incompatible') incompatibleFiles.push({ checkId: 'patch_server_misc', rel: 'src/endpoints/settings.js', needle: 'areFilesEqual' });
        if (rSet.status === 'failed') failedParts.push(rSet.reason);

        // 14c. middleware/webpack-serve.js (supports ST v1.14 and v1.15–v1.19+ + cached publicLibConfig in devMiddleware v5.2.0)
        const rWp = await patchJsFile(backup, path.join(stPath, 'src/middleware/webpack-serve.js'), (src) => {
            if (isCoreHookApplied('patch_server_misc', 'src/middleware/webpack-serve.js', src)) return { status: 'already_applied' };
            let out = src;
            let didChange = false;
            if (out.includes('if (!forceDist && !pruneCache && outputPath && outputFile)')) {
                out = out.replace('if (!forceDist && !pruneCache && outputPath && outputFile)', 'if (!forceDist && outputPath && outputFile)');
                didChange = true;
            }
            const oldDevMw = `    function devMiddleware(req, res, next) {\n        const publicLibConfig = getPublicLibConfig();\n        const outputPath = publicLibConfig.output?.path;\n        const outputFile = publicLibConfig.output?.filename;\n        const parsedPath = path.parse(req.path);\n\n        if (req.method === 'GET' && parsedPath.dir === '/' && parsedPath.base === outputFile) {\n            return res.sendFile(outputFile, { root: outputPath });\n        }\n\n        next();\n    }`;
            const newDevMw = `    // [ST-LagFix v5.2.0] _stCachedWpConfigV52\n    const _stCachedWpCfg = getPublicLibConfig();\n    const _stWpOutPath = _stCachedWpCfg.output?.path;\n    const _stWpOutFile = _stCachedWpCfg.output?.filename;\n    const _stWpRoutePath = _stWpOutFile ? '/' + _stWpOutFile : '';\n    function devMiddleware(req, res, next) {\n        if (req.method === 'GET' && _stWpRoutePath && req.path === _stWpRoutePath) {\n            return res.sendFile(_stWpOutFile, { root: _stWpOutPath });\n        }\n\n        next();\n    }`;
            if (!out.includes('_stCachedWpConfigV52') && out.includes(oldDevMw)) {
                out = out.replace(oldDevMw, newDevMw);
                didChange = true;
            }
            if (!out.includes('using cached bundle')) {
                const oldImport = `import path from 'node:path';`;
                const oldCompilerV14 = `    devMiddleware.runWebpackCompiler = ({ forceDist = false } = {}) => {\n        const publicLibConfig = getPublicLibConfig(forceDist);\n        const compiler = webpack(publicLibConfig);`;
                const oldCompilerV19 = `    devMiddleware.runWebpackCompiler = ({ forceDist = false, pruneCache = false } = {}) => {\n        console.log();\n        console.log('Compiling frontend libraries...');\n\n        const publicLibConfig = getPublicLibConfig({ forceDist, pruneCache });\n        const compiler = webpack(publicLibConfig);`;

                const isV14 = out.includes(oldCompilerV14);
                const isV19 = !isV14 && out.includes(oldCompilerV19);
                if (!isV14 && !isV19 && !didChange) return { status: 'incompatible' };

                if (!out.includes("import fs from 'node:fs';") && out.includes(oldImport)) {
                    out = out.replace(oldImport, `import fs from 'node:fs';\n${oldImport}`);
                }

                if (isV14) {
                    const newCompilerV14 = `    devMiddleware.runWebpackCompiler = ({ forceDist = false } = {}) => {\n        const publicLibConfig = getPublicLibConfig(forceDist);\n        const outputPath = publicLibConfig.output?.path;\n        const outputFile = publicLibConfig.output?.filename;\n        const entryFile = typeof publicLibConfig.entry === 'string' ? publicLibConfig.entry : '';\n        const pkgFile = path.resolve(process.cwd(), 'package.json');\n\n        if (!forceDist && outputPath && outputFile) {\n            const builtPath = path.join(outputPath, outputFile);\n            try {\n                if (fs.existsSync(builtPath)) {\n                    const builtMtime = fs.statSync(builtPath).mtimeMs;\n                    const entryMtime = entryFile && fs.existsSync(entryFile) ? fs.statSync(entryFile).mtimeMs : 0;\n                    const pkgMtime = fs.existsSync(pkgFile) ? fs.statSync(pkgFile).mtimeMs : 0;\n                    if (builtMtime >= entryMtime && builtMtime >= pkgMtime) {\n                        console.log('Frontend libraries already compiled (using cached bundle).');\n                        return Promise.resolve();\n                    }\n                }\n            } catch {\n                // Fall back to compiling\n            }\n        }\n\n        const compiler = webpack(publicLibConfig);`;
                    out = out.replace(oldCompilerV14, newCompilerV14);
                    didChange = true;
                } else if (isV19) {
                    const newCompilerV19 = `    devMiddleware.runWebpackCompiler = ({ forceDist = false, pruneCache = false } = {}) => {\n        const publicLibConfig = getPublicLibConfig({ forceDist, pruneCache });\n        const outputPath = publicLibConfig.output?.path;\n        const outputFile = publicLibConfig.output?.filename;\n        const entryFile = typeof publicLibConfig.entry === 'string' ? publicLibConfig.entry : '';\n        const pkgFile = path.resolve(process.cwd(), 'package.json');\n\n        if (!forceDist && outputPath && outputFile) {\n            const builtPath = path.join(outputPath, outputFile);\n            try {\n                if (fs.existsSync(builtPath)) {\n                    const builtMtime = fs.statSync(builtPath).mtimeMs;\n                    const entryMtime = entryFile && fs.existsSync(entryFile) ? fs.statSync(entryFile).mtimeMs : 0;\n                    const pkgMtime = fs.existsSync(pkgFile) ? fs.statSync(pkgFile).mtimeMs : 0;\n                    if (builtMtime >= entryMtime && builtMtime >= pkgMtime) {\n                        console.log('Frontend libraries already compiled (using cached bundle).');\n                        return Promise.resolve();\n                    }\n                }\n            } catch {\n                // Fall back to compiling\n            }\n        }\n\n        console.log();\n        console.log('Compiling frontend libraries...');\n        const compiler = webpack(publicLibConfig);`;
                    out = out.replace(oldCompilerV19, newCompilerV19);
                    didChange = true;
                }
            }
            return didChange ? { status: 'applied', content: out } : { status: 'already_applied' };
        });
        if (rWp.changed) appliedParts.push('cache bundle + middleware Webpack');
        if (rWp.status === 'incompatible') incompatibleFiles.push({ checkId: 'patch_server_misc', rel: 'src/middleware/webpack-serve.js', needle: 'runWebpackCompiler' });
        if (rWp.status === 'failed') failedParts.push(rWp.reason);

        // 14d (Phase 4D / v5.2.0): src/users.js — 7-day HTTP Cache-Control on /user/images/* + non-blocking static sendFile (no extra sync existsSync)
        const rUsers = await patchJsFile(backup, path.join(stPath, 'src/users.js'), (src) => {
            if (isCoreHookApplied('patch_server_misc', 'src/users.js', src)) return { status: 'already_applied' };
            let out = src;
            let didChange = false;
            if (!out.includes("maxAge: '7d'")) {
                const oldHandler = `function createRouteHandler(directoryFn) {\n    return async (req, res) => {`;
                const oldSend = `            return res.sendFile(filePath, { root: directory });`;
                const oldImgRoute = `router.use('/user/images/*', createRouteHandler(req => req.user.directories.userImages));`;
                if (!out.includes(oldHandler) || !out.includes(oldSend) || !out.includes(oldImgRoute)) {
                    return { status: 'incompatible' };
                }
                out = out
                    .replace(oldHandler, `function createRouteHandler(directoryFn, sendOpts = {}) {\n    return async (req, res) => {`)
                    .replace(oldSend, `            return res.sendFile(filePath, { root: directory, ...sendOpts });`)
                    .replace(oldImgRoute, `router.use('/user/images/*', createRouteHandler(req => req.user.directories.userImages, { maxAge: '7d' }));`);
                didChange = true;
            }
            if (!out.includes('_stFastStaticSendV52')) {
                const oldStaticBody = `            const exists = fs.existsSync(fullPath);\n            if (!exists) {\n                return res.sendStatus(404);\n            }\n\n            invalidateFirefoxCache(filePath, req, res);\n            return res.sendFile(filePath, { root: directory, ...sendOpts });`;
                const oldStaticBodyV120 = `            const exists = fs.existsSync(fullPath);\n            if (!exists) {\n                return res.sendStatus(404);\n            }\n\n            invalidateFirefoxCache(filePath, req, res);\n            setUserFileHeaders(filePath, res);\n            return res.sendFile(filePath, { root: directory, ...sendOpts });`;
                const newStaticBody = `            // [ST-LagFix v5.2.0] _stFastStaticSendV52\n            invalidateFirefoxCache(filePath, req, res);\n            return res.sendFile(filePath, { root: directory, ...sendOpts }, (err) => {\n                if (err && !res.headersSent) {\n                    const status = (err.statusCode === 404 || err.code === 'ENOENT' || err.code === 'EISDIR') ? 404 : (err.statusCode || 500);\n                    res.sendStatus(status);\n                }\n            });`;
                const newStaticBodyV120 = `            // [ST-LagFix v5.2.0] _stFastStaticSendV52\n            invalidateFirefoxCache(filePath, req, res);\n            setUserFileHeaders(filePath, res);\n            return res.sendFile(filePath, { root: directory, ...sendOpts }, (err) => {\n                if (err && !res.headersSent) {\n                    const status = (err.statusCode === 404 || err.code === 'ENOENT' || err.code === 'EISDIR') ? 404 : (err.statusCode || 500);\n                    res.sendStatus(status);\n                }\n            });`;
                if (out.includes(oldStaticBodyV120)) {
                    out = out.replace(oldStaticBodyV120, newStaticBodyV120);
                    didChange = true;
                } else if (out.includes(oldStaticBody)) {
                    out = out.replace(oldStaticBody, newStaticBody);
                    didChange = true;
                }
            }
            return didChange ? { status: 'applied', content: out } : { status: 'already_applied' };
        });
        if (rUsers.changed) appliedParts.push('HTTP cache 7 ngày + bỏ sync stat thừa static files (users.js)');
        if (rUsers.status === 'incompatible') incompatibleFiles.push({ checkId: 'patch_server_misc', rel: 'src/users.js', needle: 'createRouteHandler' });
        if (rUsers.status === 'failed') failedParts.push(rUsers.reason);

        // 14e (v7.0.0 / v11.2.0): src/util.js — O(1) MemoryLimitedMap LRU + Schwartzian removeOldBackups + Zero-Spawn Pure-FS .git getVersion() + synchronous-close readFirstLine()
        const rUtil = await patchJsFile(backup, path.join(stPath, 'src/util.js'), (src) => {
            if (isCoreHookApplied('patch_server_misc', 'src/util.js', src)) {
                return { status: 'already_applied' };
            }
            let out = src;
            let didChange = false;

            if (!out.includes('_stO1LruMapV52')) {
                const oldLru = `export class MemoryLimitedMap {\n    /**\n     * Creates an instance of MemoryLimitedMap.\n     * @param {string} cacheCapacity - Maximum memory usage in human-readable format (e.g., '1 GB').\n     */\n    constructor(cacheCapacity) {\n        this.maxMemory = bytes.parse(cacheCapacity) ?? 0;\n        this.currentMemory = 0;\n        this.map = new Map();\n        this.queue = [];\n    }\n\n    /**\n     * Estimates the memory usage of a string in bytes.\n     * Assumes each character occupies 2 bytes (UTF-16).\n     * @param {string} str\n     * @returns {number}\n     */\n    static estimateStringSize(str) {\n        return str ? str.length * 2 : 0;\n    }\n\n    /**\n     * Adds or updates a key-value pair in the map.\n     * If adding the new value exceeds the memory limit, evicts oldest entries.\n     * @param {string} key\n     * @param {string} value\n     */\n    set(key, value) {\n        if (this.maxMemory <= 0) {\n            return;\n        }\n\n        if (typeof key !== 'string' || typeof value !== 'string') {\n            return;\n        }\n\n        const newValueSize = MemoryLimitedMap.estimateStringSize(value);\n\n        // If the new value itself exceeds the max memory, reject it\n        if (newValueSize > this.maxMemory) {\n            return;\n        }\n\n        // Check if the key already exists to adjust memory accordingly\n        if (this.map.has(key)) {\n            const oldValue = this.map.get(key);\n            const oldValueSize = MemoryLimitedMap.estimateStringSize(oldValue);\n            this.currentMemory -= oldValueSize;\n            // Remove the key from its current position in the queue\n            const index = this.queue.indexOf(key);\n            if (index > -1) {\n                this.queue.splice(index, 1);\n            }\n        }\n\n        // Evict oldest entries until there's enough space\n        while (this.currentMemory + newValueSize > this.maxMemory && this.queue.length > 0) {\n            const oldestKey = this.queue.shift();\n            const oldestValue = this.map.get(oldestKey);\n            const oldestValueSize = MemoryLimitedMap.estimateStringSize(oldestValue);\n            this.map.delete(oldestKey);\n            this.currentMemory -= oldestValueSize;\n        }\n\n        // After eviction, check again if there's enough space\n        if (this.currentMemory + newValueSize > this.maxMemory) {\n            return;\n        }\n\n        // Add the new key-value pair\n        this.map.set(key, value);\n        this.queue.push(key);\n        this.currentMemory += newValueSize;\n    }\n\n    /**\n     * Retrieves the value associated with the given key.\n     * @param {string} key\n     * @returns {string | undefined}\n     */\n    get(key) {\n        return this.map.get(key);\n    }\n\n    /**\n     * Checks if the map contains the given key.\n     * @param {string} key\n     * @returns {boolean}\n     */\n    has(key) {\n        return this.map.has(key);\n    }\n\n    /**\n     * Deletes the key-value pair associated with the given key.\n     * @param {string} key\n     * @returns {boolean} - Returns true if the key was found and deleted, else false.\n     */\n    delete(key) {\n        if (!this.map.has(key)) {\n            return false;\n        }\n        const value = this.map.get(key);\n        const valueSize = MemoryLimitedMap.estimateStringSize(value);\n        this.map.delete(key);\n        this.currentMemory -= valueSize;\n\n        // Remove the key from the queue\n        const index = this.queue.indexOf(key);\n        if (index > -1) {\n            this.queue.splice(index, 1);\n        }\n\n        return true;\n    }\n\n    /**\n     * Clears all entries from the map.\n     */\n    clear() {\n        this.map.clear();\n        this.queue = [];\n        this.currentMemory = 0;\n    }`;
                const newLru = `// [ST-LagFix v5.2.0] _stO1LruMapV52\nexport class MemoryLimitedMap {\n    /**\n     * Creates an instance of MemoryLimitedMap.\n     * @param {string} cacheCapacity - Maximum memory usage in human-readable format (e.g., '1 GB').\n     */\n    constructor(cacheCapacity) {\n        this.maxMemory = bytes.parse(cacheCapacity) ?? 0;\n        this.currentMemory = 0;\n        this.map = new Map();\n    }\n\n    /**\n     * Estimates the memory usage of a string in bytes.\n     * Assumes each character occupies 2 bytes (UTF-16).\n     * @param {string} str\n     * @returns {number}\n     */\n    static estimateStringSize(str) {\n        return str ? str.length * 2 : 0;\n    }\n\n    /**\n     * Adds or updates a key-value pair in the map.\n     * If adding the new value exceeds the memory limit, evicts oldest entries.\n     * @param {string} key\n     * @param {string} value\n     */\n    set(key, value) {\n        if (this.maxMemory <= 0) {\n            return;\n        }\n\n        if (typeof key !== 'string' || typeof value !== 'string') {\n            return;\n        }\n\n        const newValueSize = MemoryLimitedMap.estimateStringSize(value);\n        if (newValueSize > this.maxMemory) {\n            return;\n        }\n\n        if (this.map.has(key)) {\n            const oldValue = this.map.get(key);\n            this.currentMemory -= MemoryLimitedMap.estimateStringSize(oldValue);\n            this.map.delete(key);\n        }\n\n        while (this.currentMemory + newValueSize > this.maxMemory && this.map.size > 0) {\n            const oldestKey = this.map.keys().next().value;\n            const oldestValue = this.map.get(oldestKey);\n            this.map.delete(oldestKey);\n            this.currentMemory -= MemoryLimitedMap.estimateStringSize(oldestValue);\n        }\n\n        if (this.currentMemory + newValueSize > this.maxMemory) {\n            return;\n        }\n\n        this.map.set(key, value);\n        this.currentMemory += newValueSize;\n    }\n\n    /**\n     * Retrieves the value associated with the given key.\n     * @param {string} key\n     * @returns {string | undefined}\n     */\n    get(key) {\n        const val = this.map.get(key);\n        if (val !== undefined) {\n            this.map.delete(key);\n            this.map.set(key, val);\n        }\n        return val;\n    }\n\n    /**\n     * Checks if the map contains the given key.\n     * @param {string} key\n     * @returns {boolean}\n     */\n    has(key) {\n        return this.map.has(key);\n    }\n\n    /**\n     * Deletes the key-value pair associated with the given key.\n     * @param {string} key\n     * @returns {boolean} - Returns true if the key was found and deleted, else false.\n     */\n    delete(key) {\n        if (!this.map.has(key)) {\n            return false;\n        }\n        const value = this.map.get(key);\n        this.map.delete(key);\n        this.currentMemory -= MemoryLimitedMap.estimateStringSize(value);\n        return true;\n    }\n\n    /**\n     * Clears all entries from the map.\n     */\n    clear() {\n        this.map.clear();\n        this.currentMemory = 0;\n    }`;
                if (out.includes(oldLru)) {
                    out = out.replace(oldLru, newLru);
                    didChange = true;
                }
            }

            const hasUpstreamBackupPrune = out.includes('function getBackupTimestamp(') && out.includes('backupPattern');
            if (!out.includes('_stFastBackupPruneV52') && !hasUpstreamBackupPrune) {
                const oldRemoveBk = `export function removeOldBackups(directory, prefix, limit = null) {\n    const MAX_BACKUPS = limit ?? Number(getConfigValue('backups.common.numberOfBackups', 50, 'number'));\n\n    let files = fs.readdirSync(directory).filter(f => f.startsWith(prefix));\n    if (files.length > MAX_BACKUPS) {\n        files = files.map(f => path.join(directory, f));\n        files.sort((a, b) => fs.statSync(a).mtimeMs - fs.statSync(b).mtimeMs);\n\n        while (files.length > MAX_BACKUPS) {\n            const oldest = files.shift();\n            if (!oldest) {\n                break;\n            }\n\n            fs.unlinkSync(oldest);\n        }\n    }\n}`;
                const newRemoveBk = `// [ST-LagFix v5.2.0] _stFastBackupPruneV52\nexport function removeOldBackups(directory, prefix, limit = null) {\n    const MAX_BACKUPS = limit ?? Number(getConfigValue('backups.common.numberOfBackups', 50, 'number'));\n\n    const files = fs.readdirSync(directory).filter(f => f.startsWith(prefix));\n    if (files.length > MAX_BACKUPS) {\n        const withTime = files.map(f => {\n            const full = path.join(directory, f);\n            let mtimeMs = 0;\n            try { mtimeMs = fs.statSync(full).mtimeMs; } catch {}\n            return { full, mtimeMs };\n        });\n        withTime.sort((a, b) => a.mtimeMs - b.mtimeMs);\n        const removeCount = withTime.length - Math.max(0, MAX_BACKUPS);\n        for (let i = 0; i < removeCount; i++) {\n            try { fs.unlinkSync(withTime[i].full); } catch {}\n        }\n    }\n}`;
                if (out.includes(oldRemoveBk)) {
                    out = out.replace(oldRemoveBk, newRemoveBk);
                    didChange = true;
                }
            }

            if (!out.includes('_stFastGitVersionV7')) {
                const v52Header = `// [ST-LagFix v5.2.0] _stCachedVersionV52\nlet _stVersionCache = null;\nlet _stVersionCacheAt = 0;\nlet _stVersionInFlight = null;\nexport async function getVersion() {`;
                const v52Footer = `    const ver = await _stVersionInFlight;\n        _stVersionCache = ver;\n        _stVersionCacheAt = Date.now();\n        return ver;\n    } finally {\n        _stVersionInFlight = null;\n    }\n}`;
                const stockGetVerStart = `export async function getVersion() {\n    let pkgVersion = 'UNKNOWN';`;
                const stockGetVerEnd = `    const agent = \`SillyTavern:\${pkgVersion}:Cohee#1207\`;\n    return { agent, pkgVersion, gitRevision, gitBranch, commitDate: commitDate?.trim() ?? null, isLatest };\n}`;
                const fastGitReplacement = `// [ST-LagFix v7.0.0] _stFastGitVersionV7 (Zero-Spawn Pure-FS .git reader + 60s cache)
let _stVersionCache = null;
let _stVersionCacheAt = 0;
let _stVersionInFlight = null;

export function _stReadGitInfoFast(rootDir) {
    let gitRevision = null;
    let gitBranch = null;
    const commitDate = null;
    let isLatest = true;
    try {
        const dotGitPath = path.join(rootDir, '.git');
        if (!fs.existsSync(dotGitPath)) {
            return { gitRevision, gitBranch, commitDate, isLatest };
        }
        let gitDir = dotGitPath;
        const st = fs.statSync(dotGitPath);
        if (st.isFile()) {
            const rawPtr = fs.readFileSync(dotGitPath, 'utf8').trim();
            if (rawPtr.startsWith('gitdir:')) {
                gitDir = path.resolve(rootDir, rawPtr.slice(7).trim());
            }
        }
        const headRaw = fs.readFileSync(path.join(gitDir, 'HEAD'), 'utf8').trim();
        const resolveRef = (refName) => {
            const loose = path.join(gitDir, refName);
            if (fs.existsSync(loose)) {
                return fs.readFileSync(loose, 'utf8').trim();
            }
            const packedPath = path.join(gitDir, 'packed-refs');
            if (fs.existsSync(packedPath)) {
                const lines = fs.readFileSync(packedPath, 'utf8').split(String.fromCharCode(10));
                for (let i = 0; i < lines.length; i++) {
                    const line = lines[i].trim();
                    if (!line || line[0] === '#' || line[0] === '^') continue;
                    const sp = line.indexOf(' ');
                    if (sp > 0 && line.slice(sp + 1).trim() === refName) {
                        return line.slice(0, sp).trim();
                    }
                }
            }
            return null;
        };
        let localHash = null;
        if (headRaw.startsWith('ref: ')) {
            const refPath = headRaw.slice(5).trim();
            gitBranch = refPath.startsWith('refs/heads/') ? refPath.slice(11) : path.basename(refPath);
            localHash = resolveRef(refPath);
            const remoteHash = resolveRef('refs/remotes/origin/' + gitBranch);
            if (localHash && remoteHash) {
                isLatest = localHash === remoteHash;
            }
        } else if (/^[0-9a-f]{7,40}$/i.test(headRaw)) {
            gitBranch = 'HEAD';
            localHash = headRaw;
        }
        if (localHash && /^[0-9a-f]{7,40}$/i.test(localHash)) {
            gitRevision = localHash.slice(0, 7);
        }
    } catch {
        // Ignore missing or partial .git metadata
    }
    return { gitRevision, gitBranch, commitDate, isLatest };
}

export async function getVersion() {
    const now = Date.now();
    if (_stVersionCache && (now - _stVersionCacheAt) < 60000) {
        return _stVersionCache;
    }
    if (_stVersionInFlight) return _stVersionInFlight;
    _stVersionInFlight = (async () => {
        let pkgVersion = 'UNKNOWN';
        try {
            const pkgRaw = fs.readFileSync(path.join(serverDirectory, 'package.json'), 'utf8');
            pkgVersion = JSON.parse(pkgRaw)?.version || 'UNKNOWN';
        } catch {}
        const gitInfo = _stReadGitInfoFast(serverDirectory);
        const agent = \`SillyTavern:\${pkgVersion}:Cohee#1207\`;
        return {
            agent,
            pkgVersion,
            gitRevision: gitInfo.gitRevision,
            gitBranch: gitInfo.gitBranch,
            commitDate: gitInfo.commitDate,
            isLatest: gitInfo.isLatest,
        };
    })();
    try {
        const ver = await _stVersionInFlight;
        _stVersionCache = ver;
        _stVersionCacheAt = Date.now();
        return ver;
    } finally {
        _stVersionInFlight = null;
    }
}`;
                if (out.includes(v52Header)) {
                    const sIdx = out.indexOf(v52Header);
                    const eIdx = out.indexOf(v52Footer, sIdx);
                    if (sIdx >= 0 && eIdx > sIdx) {
                        out = out.slice(0, sIdx) + fastGitReplacement + out.slice(eIdx + v52Footer.length);
                        didChange = true;
                    }
                } else {
                    const sIdx = out.indexOf(stockGetVerStart);
                    const eIdx = sIdx >= 0 ? out.indexOf(stockGetVerEnd, sIdx) : -1;
                    if (sIdx >= 0 && eIdx > sIdx) {
                        out = out.slice(0, sIdx) + fastGitReplacement + out.slice(eIdx + stockGetVerEnd.length);
                        didChange = true;
                    }
                }
            }

            const hasUpstreamReadFirstLine = out.includes('export async function readFirstLine(filePath)')
                && out.includes('stream.destroy();')
                && out.includes('await closed;');
            if (!hasUpstreamReadFirstLine && (!out.includes('_stSyncFirstLineV112') || !out.includes('_stSyncFirstLineV1131')) && (out.includes('export function readFirstLine(filePath)') || out.includes('export async function readFirstLine(filePath)'))) {
                const stockReadFirstLine = [
                    'export function readFirstLine(filePath) {',
                    "    const stream = fs.createReadStream(filePath, { encoding: 'utf8' });",
                    '    const rl = readline.createInterface({ input: stream });',
                    '    return new Promise((resolve, reject) => {',
                    '        let resolved = false;',
                    "        rl.on('line', line => {",
                    '            resolved = true;',
                    '            rl.close();',
                    '            stream.close();',
                    '            resolve(line);',
                    '        });',
                    '',
                    "        rl.on('error', error => {",
                    '            resolved = true;',
                    '            reject(error);',
                    '        });',
                    '',
                    '        // Handle empty files',
                    "        stream.on('end', () => {",
                    '            if (!resolved) {',
                    '                resolved = true;',
                    "                resolve('');",
                    '            }',
                    '        });',
                    '    });',
                    '}',
                ].join('\n');
                const syncReadFirstLine = [
                    '// [ST-LagFix v11.3.1] _stSyncFirstLineV112 _stSyncFirstLineV1131: closes Windows file handle synchronously + retries transient EPERM/EBUSY locks',
                    'export function readFirstLine(filePath) {',
                    '    return (async () => {',
                    '        let lastErr = null;',
                    '        for (let attempt = 0; attempt < 6; attempt++) {',
                    '            let fd;',
                    '            try {',
                    "                fd = fs.openSync(filePath, 'r');",
                    '                const chunks = [];',
                    '                const chunk = Buffer.allocUnsafe(65536);',
                    '                let pos = 0;',
                    '                let done = false;',
                    '                while (!done) {',
                    '                    const bytesRead = fs.readSync(fd, chunk, 0, chunk.length, pos);',
                    '                    if (bytesRead <= 0) break;',
                    '                    pos += bytesRead;',
                    '                    const nl = chunk.indexOf(0x0A, 0);',
                    '                    if (nl !== -1 && nl < bytesRead) {',
                    '                        if (nl > 0) chunks.push(Buffer.from(chunk.subarray(0, nl)));',
                    '                        done = true;',
                    '                    } else {',
                    '                        chunks.push(Buffer.from(chunk.subarray(0, bytesRead)));',
                    '                    }',
                    '                }',
                    '                let joined = chunks.length === 0 ? Buffer.alloc(0) : (chunks.length === 1 ? chunks[0] : Buffer.concat(chunks));',
                    '                if (joined.length > 0 && joined[joined.length - 1] === 0x0D) {',
                    '                    joined = joined.subarray(0, joined.length - 1);',
                    '                }',
                    "                let line = joined.toString('utf8');",
                    '                if (line.charCodeAt(0) === 0xFEFF) {',
                    '                    line = line.slice(1);',
                    '                }',
                    '                return line;',
                    '            } catch (error) {',
                    '                lastErr = error;',
                    '                const code = error?.code;',
                    "                if (attempt < 5 && (code === 'EBUSY' || code === 'EPERM' || code === 'EACCES')) {",
                    '                    await new Promise((r) => setTimeout(r, 25 * (attempt + 1)));',
                    '                    continue;',
                    '                }',
                    '                throw error;',
                    '            } finally {',
                    '                if (fd !== undefined) {',
                    '                    try { fs.closeSync(fd); } catch {}',
                    '                }',
                    '            }',
                    '        }',
                    "        throw lastErr || new Error('Failed to read first line');",
                    '    })();',
                    '}',
                ].join('\n');
                const v112ReadFirstLineRe = /\/\/ \[ST-LagFix v11\.2\.0\] _stSyncFirstLineV112[^\n]*\r?\nexport function readFirstLine\(filePath\) \{[\s\S]*?\n\}/;
                if (v112ReadFirstLineRe.test(out)) {
                    out = out.replace(v112ReadFirstLineRe, () => syncReadFirstLine);
                    didChange = true;
                } else if (out.includes(stockReadFirstLine)) {
                    out = out.replace(stockReadFirstLine, () => syncReadFirstLine);
                    didChange = true;
                } else {
                    const stRfl = replaceTokenSequence(out, stockReadFirstLine, null, syncReadFirstLine);
                    if (stRfl.ok && stRfl.content !== out) {
                        out = stRfl.content;
                        didChange = true;
                    }
                }
            }

            return didChange ? { status: 'applied', content: out } : { status: 'already_applied' };
        });
        if (rUtil.changed) appliedParts.push('LRU O(1) + dọn backup Schwartzian + cache getVersion() 60s + đóng handle readFirstLine tức thì (util.js)');
        if (rUtil.status === 'incompatible') incompatibleFiles.push({ checkId: 'patch_server_misc', rel: 'src/util.js', needle: 'MemoryLimitedMap / getVersion' });
        if (rUtil.status === 'failed') failedParts.push(rUtil.reason);

        // 14f (v5.2.0): src/endpoints/stats.js — Streaming JSONL stats calculation + concurrency pool + O(N) final assign
        const rStats = await patchJsFile(backup, path.join(stPath, 'src/endpoints/stats.js'), (src) => {
            if (isCoreHookApplied('patch_server_misc', 'src/endpoints/stats.js', src)) return { status: 'already_applied' };
            const oldCollect = `async function collectAndCreateStats(chatsPath, charactersPath) {\n    const files = await readdir(charactersPath);\n\n    const pngFiles = files.filter((file) => file.endsWith('.png'));\n\n    let processingPromises = pngFiles.map((file) =>\n        calculateStats(chatsPath, file),\n    );\n    const statsArr = await Promise.all(processingPromises);\n\n    let finalStats = {};\n    for (let stat of statsArr) {\n        finalStats = { ...finalStats, ...stat };\n    }\n    // tag with timestamp on when stats were generated\n    finalStats.timestamp = Date.now();\n    return finalStats;\n}`;
            const oldCalcStats = `const calculateStats = (chatsPath, item) => {\n    const chatDir = path.join(chatsPath, item.replace('.png', ''));`;
            const oldCalcStatsTail = `                const chatStat = fs.statSync(path.join(chatDir, chat));`;
            const oldCalcTotal = `function calculateTotalGenTimeAndWordCount(\n    chatDir,\n    chat,\n    uniqueGenStartTimes,\n) {\n    let filepath = path.join(chatDir, chat);\n    let lines = readAndParseFile(filepath);`;
            const oldCalcLoopEnd = `    return {\n        totalGenTime,\n        userWordCount,\n        nonUserWordCount,\n        userMsgCount,\n        nonUserMsgCount,\n        totalSwipeCount,\n        firstChatTime,\n    };\n}`;
            if (!src.includes(oldCollect) || !src.includes(oldCalcStats) || !src.includes(oldCalcTotal) || !src.includes(oldCalcLoopEnd)) {
                return { status: 'incompatible' };
            }
            let out = src;
            if (!out.includes("from 'node:readline'") && !out.includes('from "node:readline"')) {
                out = out.replace("import fs from 'node:fs';", "import fs from 'node:fs';\nimport readline from 'node:readline';");
            }
            const newCollect = `// [ST-LagFix v5.2.0] _stStreamStatsV52\nasync function collectAndCreateStats(chatsPath, charactersPath) {\n    const files = await readdir(charactersPath);\n    const pngFiles = files.filter((file) => file.endsWith('.png'));\n\n    const statsArr = new Array(pngFiles.length);\n    let _stIdx = 0;\n    const _stWorkers = Math.min(8, Math.max(1, pngFiles.length));\n    await Promise.all(Array.from({ length: _stWorkers }, async () => {\n        while (_stIdx < pngFiles.length) {\n            const i = _stIdx++;\n            statsArr[i] = await calculateStats(chatsPath, pngFiles[i]);\n        }\n    }));\n\n    const finalStats = {};\n    for (let i = 0; i < statsArr.length; i++) {\n        if (statsArr[i]) Object.assign(finalStats, statsArr[i]);\n    }\n    finalStats.timestamp = Date.now();\n    return finalStats;\n}`;
            out = out
                .replace(oldCollect, newCollect)
                .replace(
                    `const calculateStats = (chatsPath, item) => {\n    const chatDir = path.join(chatsPath, item.replace('.png', ''));`,
                    `const calculateStats = async (chatsPath, item) => {\n    const chatDir = path.join(chatsPath, item.replace('.png', ''));`,
                )
                .replace(
                    `    if (fs.existsSync(chatDir)) {\n        const chats = fs.readdirSync(chatDir);\n        if (Array.isArray(chats) && chats.length) {\n            for (const chat of chats) {\n                const result = calculateTotalGenTimeAndWordCount(\n                    chatDir,\n                    chat,\n                    uniqueGenStartTimes,\n                );`,
                    `    let chats = null;\n    try { chats = await readdir(chatDir); } catch { chats = null; }\n    if (Array.isArray(chats) && chats.length) {\n        for (const chat of chats) {\n            try {\n                const chatStat = await fs.promises.stat(path.join(chatDir, chat));\n                if (!chatStat.isFile()) continue;\n                const result = await calculateTotalGenTimeAndWordCount(\n                    chatDir,\n                    chat,\n                    uniqueGenStartTimes,\n                );`,
                )
                .replace(
                    `                const chatStat = fs.statSync(path.join(chatDir, chat));\n                stats.chat_size += chatStat.size;`,
                    `                stats.chat_size += chatStat.size;`,
                )
                .replace(
                    `                stats.date_first_chat = Math.min(\n                    stats.date_first_chat,\n                    result.firstChatTime,\n                );\n            }\n        }\n    }`,
                    `                stats.date_first_chat = Math.min(\n                    stats.date_first_chat,\n                    result.firstChatTime,\n                );\n            } catch {}\n        }\n    }`,
                )
                .replace(
                    oldCalcTotal,
                    `async function calculateTotalGenTimeAndWordCount(\n    chatDir,\n    chat,\n    uniqueGenStartTimes,\n) {\n    const filepath = path.join(chatDir, chat);`,
                );
            // Replace the synchronous `for (let line of lines) { ... }` inside calculateTotalGenTimeAndWordCount with async `for await (const line of rl)`
            const loopStartMarker = `    for (let line of lines) {\n        if (line.length) {`;
            const loopEndMarker = `            }\n        }\n    }\n    return {\n        totalGenTime,`;
            if (out.includes(loopStartMarker) && out.includes(loopEndMarker)) {
                out = out
                    .replace(
                        loopStartMarker,
                        `    const _rlStream = fs.createReadStream(filepath, { encoding: 'utf8', highWaterMark: 262144 });\n    const _rl = readline.createInterface({ input: _rlStream, crlfDelay: Infinity });\n    try {\n        for await (const line of _rl) {\n            if (line.length) {`,
                    )
                    .replace(
                        loopEndMarker,
                        `            }\n        }\n        }\n    } catch (error) {\n        console.error(\`Error reading file at \${filepath}: \${error}\`);\n    } finally {\n        try { _rl.close(); } catch {}\n        try { _rlStream.destroy(); } catch {}\n    }\n    return {\n        totalGenTime,`,
                    );
            } else {
                return { status: 'incompatible' };
            }
            return { status: 'applied', content: out };
        });
        if (rStats.changed) appliedParts.push('streaming JSONL & worker pool thống kê (stats.js)');
        if (rStats.status === 'incompatible') incompatibleFiles.push({ checkId: 'patch_server_misc', rel: 'src/endpoints/stats.js', needle: 'collectAndCreateStats' });
        if (rStats.status === 'failed') failedParts.push(rStats.reason);

        // 14g (v5.2.0 + v11.1.0): src/endpoints/extensions.js — withFileTypes + Set lookup in /discover & safe Windows .git delete
        const rExt = await patchJsFile(backup, path.join(stPath, 'src/endpoints/extensions.js'), (src) => {
            if (isCoreHookApplied('patch_server_misc', 'src/endpoints/extensions.js', src)) {
                return { status: 'already_applied' };
            }
            const oldDiscoverBody = `    // Get all folders in system extensions folder, excluding third-party\n    const builtInExtensions = fs\n        .readdirSync(PUBLIC_DIRECTORIES.extensions)\n        .filter(f => fs.statSync(path.join(PUBLIC_DIRECTORIES.extensions, f)).isDirectory())\n        .filter(f => f !== 'third-party')\n        .filter(f => hasManifest(PUBLIC_DIRECTORIES.extensions, f))\n        .map(f => ({ type: 'system', name: f }));\n\n    // Get all folders in local extensions folder\n    const userExtensions = fs\n        .readdirSync(path.join(request.user.directories.extensions))\n        .filter(f => fs.statSync(path.join(request.user.directories.extensions, f)).isDirectory())\n        .filter(f => hasManifest(request.user.directories.extensions, f))\n        .map(f => ({ type: 'local', name: \`third-party/\${f}\` }));\n\n    // Get all folders in global extensions folder\n    // In case of a conflict, the extension will be loaded from the user folder\n    const globalExtensions = fs\n        .readdirSync(PUBLIC_DIRECTORIES.globalExtensions)\n        .filter(f => fs.statSync(path.join(PUBLIC_DIRECTORIES.globalExtensions, f)).isDirectory())\n        .filter(f => hasManifest(PUBLIC_DIRECTORIES.globalExtensions, f))\n        .map(f => ({ type: 'global', name: \`third-party/\${f}\` }))\n        .filter(f => !userExtensions.some(e => e.name === f.name));`;
            let out = src;
            let didChange = false;
            if (!out.includes('_stFastDiscoverV52')) {
                if (!out.includes(oldDiscoverBody)) {
                    if (out.includes("router.get('/discover'") && !needsSafeExtDeletePatch(out)) {
                        return { status: 'incompatible' };
                    }
                } else {
                    const newDiscoverBody = `    // [ST-LagFix v5.2.0] _stFastDiscoverV52\n    const isDirEnt = (parentDir, ent) => {\n        if (ent.isDirectory()) return true;\n        if (ent.isSymbolicLink()) {\n            try { return fs.statSync(path.join(parentDir, ent.name)).isDirectory(); } catch { return false; }\n        }\n        return false;\n    };\n    const builtInExtensions = fs\n        .readdirSync(PUBLIC_DIRECTORIES.extensions, { withFileTypes: true })\n        .filter(d => d.name !== 'third-party' && isDirEnt(PUBLIC_DIRECTORIES.extensions, d) && hasManifest(PUBLIC_DIRECTORIES.extensions, d.name))\n        .map(d => ({ type: 'system', name: d.name }));\n\n    const userExtDir = path.join(request.user.directories.extensions);\n    const userExtensions = fs\n        .readdirSync(userExtDir, { withFileTypes: true })\n        .filter(d => isDirEnt(userExtDir, d) && hasManifest(request.user.directories.extensions, d.name))\n        .map(d => ({ type: 'local', name: \`third-party/\${d.name}\` }));\n\n    const userExtSet = new Set(userExtensions.map(e => e.name));\n    const globalExtensions = fs\n        .readdirSync(PUBLIC_DIRECTORIES.globalExtensions, { withFileTypes: true })\n        .filter(d => isDirEnt(PUBLIC_DIRECTORIES.globalExtensions, d) && hasManifest(PUBLIC_DIRECTORIES.globalExtensions, d.name))\n        .map(d => ({ type: 'global', name: \`third-party/\${d.name}\` }))\n        .filter(f => !userExtSet.has(f.name));`;
                    out = out.replace(oldDiscoverBody, newDiscoverBody);
                    didChange = true;
                }
            }
            if (needsSafeExtDeletePatch(out)) {
                const oldRmLine = '        await fs.promises.rm(extensionPath, { recursive: true });';
                const safeRmBlock = [
                    '        // [ST-LagFix v11.1.0] _stSafeExtDeleteV111: Windows .git read-only & transient lock resilience',
                    '        try {',
                    '            await fs.promises.rm(extensionPath, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 });',
                    '        } catch (rmErr) {',
                    "            const rmCode = rmErr?.code || '';",
                    "            if (rmCode === 'EPERM' || rmCode === 'EBUSY' || rmCode === 'EACCES' || rmCode === 'ENOTEMPTY') {",
                    '                const _stUnlockTree = async (dir) => {',
                    '                    let entries = [];',
                    '                    try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { return; }',
                    '                    for (const ent of entries) {',
                    '                        const p = path.join(dir, ent.name);',
                    '                        if (ent.isDirectory()) {',
                    '                            await _stUnlockTree(p);',
                    '                            await fs.promises.chmod(p, 0o777).catch(() => {});',
                    '                        } else {',
                    '                            await fs.promises.chmod(p, 0o666).catch(() => {});',
                    '                        }',
                    '                    }',
                    '                };',
                    '                await _stUnlockTree(extensionPath).catch(() => {});',
                    '                await new Promise((r) => setTimeout(r, 200));',
                    '                await fs.promises.rm(extensionPath, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 });',
                    '            } else {',
                    '                throw rmErr;',
                    '            }',
                    '        }',
                ].join('\n');
                out = out.replace(oldRmLine, () => safeRmBlock);
                didChange = true;
            }
            return didChange ? { status: 'applied', content: out } : { status: 'incompatible' };
        });
        if (rExt.changed) appliedParts.push('quét extensions 1-pass + xóa an toàn khóa .git (extensions.js)');
        if (rExt.status === 'incompatible') {
            try {
                if (fs.readFileSync(path.join(stPath, 'src/endpoints/extensions.js'), 'utf8').includes('/discover')) {
                    incompatibleFiles.push({ checkId: 'patch_server_misc', rel: 'src/endpoints/extensions.js', needle: '/discover' });
                }
            } catch {}
        }
        if (rExt.status === 'failed') failedParts.push(rExt.reason);

        // 14h (v5.3.0): src/endpoints/assets.js — mtimeMs-validated cache + async non-blocking dir scan for /character & /get
        const assetsPath = path.join(stPath, 'src/endpoints/assets.js');
        if (fs.existsSync(assetsPath)) {
            const rAssets = await patchJsFile(backup, assetsPath, (src) => {
                if (isCoreHookApplied('patch_server_misc', 'src/endpoints/assets.js', src)) return { status: 'already_applied' };
                const routerAnchor = 'export const router = express.Router();';
                const oldGetCheck = `        if (fs.existsSync(folderPath) && fs.statSync(folderPath).isDirectory()) {`;
                const oldCharTry = `    try {\n        if (fs.existsSync(folderPath) && fs.statSync(folderPath).isDirectory()) {\n            // Live2d assets\n            if (category == 'live2d') {\n                const folders = fs.readdirSync(folderPath, { withFileTypes: true });\n                for (const folderInfo of folders) {\n                    if (!folderInfo.isDirectory()) continue;\n\n                    const modelFolder = folderInfo.name;\n                    const live2dModelPath = path.join(folderPath, modelFolder);\n                    for (let file of fs.readdirSync(live2dModelPath)) {\n                        //console.debug("Character live2d model found:", file)\n                        if (file.includes('model') && file.endsWith('.json'))\n                            output.push(path.join('characters', name, category, modelFolder, file));\n                    }\n                }\n                return response.send(output);\n            }\n\n            // Other assets\n            const files = fs.readdirSync(folderPath)\n                .filter(filename => {\n                    return filename != '.placeholder';\n                });\n\n            for (let i of files)\n                output.push(\`/characters/\${name}/\${category}/\${i}\`);\n        }\n        return response.send(output);`;
                const oldCharTryV120 = `    try {\n        if (fs.existsSync(folderPath) && fs.statSync(folderPath).isDirectory()) {\n            // Live2d assets\n            if (category == 'live2d') {\n                const folders = fs.readdirSync(folderPath, { withFileTypes: true });\n                for (const folderInfo of folders) {\n                    if (!folderInfo.isDirectory()) continue;\n\n                    const modelFolder = folderInfo.name;\n                    const live2dModelPath = path.join(folderPath, modelFolder);\n                    for (let file of fs.readdirSync(live2dModelPath)) {\n                        //console.debug("Character live2d model found:", file)\n                        if (file.includes('model') && file.endsWith('.json'))\n                            output.push(path.join('characters', name, category, modelFolder, file));\n                    }\n                }\n                return response.send(output);\n            }\n\n            // Other assets\n            const files = fs.readdirSync(folderPath)\n                .filter(filename => {\n                    return filename != '.placeholder';\n                });\n\n            for (let i of files)\n                output.push(clientRelativeUrl(request.user.directories.root, path.join(folderPath, i)));\n        }\n        return response.send(output);`;
                const useCharTryV120 = src.includes(oldCharTryV120);
                if (!src.includes(routerAnchor) || (!useCharTryV120 && !src.includes(oldCharTry))) return { status: 'incompatible' };
                const cacheHelper = `// [ST-LagFix v5.3.0] _stFastAssetsV53\nconst _stCharAssetCache = new Map();\nfunction _stSetCharAssetCache(key, val) {\n    if (_stCharAssetCache.size >= 200) _stCharAssetCache.delete(_stCharAssetCache.keys().next().value);\n    _stCharAssetCache.set(key, val);\n}\n\n`;
                const assetPushLine = useCharTryV120
                    ? `                if (files[i] != '.placeholder') output.push(clientRelativeUrl(request.user.directories.root, path.join(folderPath, files[i])));`
                    : `                if (files[i] != '.placeholder') output.push(\`/characters/\${name}/\${category}/\${files[i]}\`);`;
                const newCharTry = `    try {\n        let dirStat;\n        try { dirStat = await fs.promises.stat(folderPath); } catch {}\n        if (dirStat && dirStat.isDirectory()) {\n            // Live2d assets (async readdir without stale nested cache)\n            if (category == 'live2d') {\n                const folders = await fs.promises.readdir(folderPath, { withFileTypes: true });\n                for (const folderInfo of folders) {\n                    if (!folderInfo.isDirectory()) continue;\n\n                    const modelFolder = folderInfo.name;\n                    const live2dModelPath = path.join(folderPath, modelFolder);\n                    const subFiles = await fs.promises.readdir(live2dModelPath);\n                    for (const file of subFiles) {\n                        if (file.includes('model') && file.endsWith('.json'))\n                            output.push(path.join('characters', name, category, modelFolder, file));\n                    }\n                }\n                return response.send(output);\n            }\n\n            const cached = _stCharAssetCache.get(folderPath);\n            if (cached && cached.mtimeMs === dirStat.mtimeMs) {\n                return response.send(cached.output);\n            }\n            const files = await fs.promises.readdir(folderPath);\n            for (let i = 0; i < files.length; i++) {\n${assetPushLine}\n            }\n            _stSetCharAssetCache(folderPath, { mtimeMs: dirStat.mtimeMs, output });\n        }\n        return response.send(output);`;
                let out = src.replace(routerAnchor, cacheHelper + routerAnchor);
                if (out.includes(oldGetCheck)) {
                    out = out.replace(oldGetCheck, `        let _stAssetDirOk = false;\n        try { _stAssetDirOk = (await fs.promises.stat(folderPath)).isDirectory(); } catch {}\n        if (_stAssetDirOk) {`);
                }
                out = out.replace(useCharTryV120 ? oldCharTryV120 : oldCharTry, newCharTry);
                return { status: 'applied', content: out };
            });
            if (rAssets.changed) appliedParts.push('cache mtime & async readdir danh sách assets nhân vật (assets.js)');
            if (rAssets.status === 'incompatible') incompatibleFiles.push({ checkId: 'patch_server_misc', rel: 'src/endpoints/assets.js', needle: 'live2d / character assets' });
            if (rAssets.status === 'failed') failedParts.push(rAssets.reason);
        }

        // 14i (v5.3.0): src/endpoints/sprites.js — mtimeMs-validated cache + async readdir for /get + auto-invalidation
        const spritesPath = path.join(stPath, 'src/endpoints/sprites.js');
        if (fs.existsSync(spritesPath)) {
            const rSprites = await patchJsFile(backup, spritesPath, (src) => {
                if (isCoreHookApplied('patch_server_misc', 'src/endpoints/sprites.js', src)) return { status: 'already_applied' };
                const routerAnchor = 'export const router = express.Router();';
                const oldGetRoute = `router.get('/get', function (request, response) {\n    const name = String(request.query.name);\n    const isSubfolder = name.includes('/');\n    const spritesPath = getSpritesPath(request.user.directories, name, isSubfolder);\n    let sprites = [];\n\n    try {\n        if (spritesPath && fs.existsSync(spritesPath) && fs.statSync(spritesPath).isDirectory()) {\n            sprites = fs.readdirSync(spritesPath)\n                .filter(file => {\n                    const mimeType = mime.lookup(file);\n                    return mimeType && mimeType.startsWith('image/');\n                })\n                .map((file) => {\n                    const pathToSprite = path.join(spritesPath, file);\n                    const mtime = fs.statSync(pathToSprite).mtime?.toISOString().replace(/[^0-9]/g, '').slice(0, 14);\n\n                    const fileName = path.parse(pathToSprite).name.toLowerCase();\n                    // Extract the label from the filename via regex, which can be suffixed with a sub-name, either connected with a dash or a dot.\n                    // Examples: joy.png, joy-1.png, joy.expressive.png\n                    const label = fileName.match(/^(.+?)(?:[-\\\\.].*?)?$/)?.[1] ?? fileName;\n\n                    return {\n                        label: label,\n                        path: \`/characters/\${name}/\${file}\` + (mtime ? \`?t=\${mtime}\` : ''),\n                    };\n                });\n        }\n    } catch (err) {\n        console.error(err);\n    }\n    return response.send(sprites);\n});`;
                const oldGetRouteV120 = `router.get('/get', function (request, response) {\n    const name = String(request.query.name);\n    const isSubfolder = name.includes('/');\n    const spritesPath = getSpritesPath(request.user.directories, name, isSubfolder);\n    let sprites = [];\n\n    try {\n        if (spritesPath && fs.existsSync(spritesPath) && fs.statSync(spritesPath).isDirectory()) {\n            sprites = fs.readdirSync(spritesPath)\n                .filter(file => {\n                    const mimeType = mime.lookup(file);\n                    return mimeType && mimeType.startsWith('image/');\n                })\n                .map((file) => {\n                    const pathToSprite = path.join(spritesPath, file);\n                    const mtime = fs.statSync(pathToSprite).mtime?.toISOString().replace(/[^0-9]/g, '').slice(0, 14);\n\n                    const fileName = path.parse(pathToSprite).name.toLowerCase();\n                    // Extract the label from the filename via regex, which can be suffixed with a sub-name, either connected with a dash or a dot.\n                    // Examples: joy.png, joy-1.png, joy.expressive.png\n                    const label = fileName.match(/^(.+?)(?:[-\\\\.].*?)?$/)?.[1] ?? fileName;\n\n                    return {\n                        label: label,\n                        path: clientRelativeUrl(request.user.directories.root, pathToSprite) + (mtime ? \`?t=\${mtime}\` : ''),\n                    };\n                });\n        }\n    } catch (err) {\n        console.error(err);\n    }\n    return response.send(sprites);\n});`;
                const useSpritesV120 = src.includes(oldGetRouteV120);
                if (!src.includes(routerAnchor) || (!useSpritesV120 && !src.includes(oldGetRoute))) return { status: 'incompatible' };
                const cacheHelper = `// [ST-LagFix v5.3.0] _stFastSpritesV53\nconst _stSpritesListCache = new Map();\nfunction _stSetSpritesListCache(key, val) {\n    if (_stSpritesListCache.size >= 200) _stSpritesListCache.delete(_stSpritesListCache.keys().next().value);\n    _stSpritesListCache.set(key, val);\n}\n\n`;
                const spritePathExpr = useSpritesV120
                    ? `clientRelativeUrl(request.user.directories.root, pathToSprite) + (mtime ? \`?t=\${mtime}\` : '')`
                    : `\`/characters/\${name}/\${file}\` + (mtime ? \`?t=\${mtime}\` : '')`;
                const newGetRoute = `router.get('/get', async function (request, response) {\n    const name = String(request.query.name);\n    const isSubfolder = name.includes('/');\n    const spritesPath = getSpritesPath(request.user.directories, name, isSubfolder);\n    let sprites = [];\n\n    try {\n        if (spritesPath) {\n            let dirStat;\n            try { dirStat = await fs.promises.stat(spritesPath); } catch {}\n            if (dirStat && dirStat.isDirectory()) {\n                const cached = _stSpritesListCache.get(spritesPath);\n                if (cached && cached.mtimeMs === dirStat.mtimeMs) {\n                    return response.send(cached.sprites);\n                }\n                const entries = await fs.promises.readdir(spritesPath, { withFileTypes: true });\n                const imgFiles = entries\n                    .filter(e => !e.isDirectory())\n                    .map(e => e.name)\n                    .filter(file => {\n                        const mimeType = mime.lookup(file);\n                        return mimeType && mimeType.startsWith('image/');\n                    });\n                sprites = await Promise.all(imgFiles.map(async (file) => {\n                    const pathToSprite = path.join(spritesPath, file);\n                    let mtime = '';\n                    try {\n                        const st = await fs.promises.stat(pathToSprite);\n                        mtime = st.mtime?.toISOString().replace(/[^0-9]/g, '').slice(0, 14) || '';\n                    } catch {}\n                    const fileName = path.parse(pathToSprite).name.toLowerCase();\n                    const label = fileName.match(/^(.+?)(?:[-\\\\.].*?)?$/)?.[1] ?? fileName;\n                    return {\n                        label: label,\n                        path: ${spritePathExpr},\n                    };\n                }));\n                _stSetSpritesListCache(spritesPath, { mtimeMs: dirStat.mtimeMs, sprites });\n            }\n        }\n    } catch (err) {\n        console.error(err);\n    }\n    return response.send(sprites);\n});`;
                let out = src.replace(routerAnchor, cacheHelper + routerAnchor);
                out = out.replace(useSpritesV120 ? oldGetRouteV120 : oldGetRoute, newGetRoute);
                out = out
                    .replace(`        return response.sendStatus(200);`, `        _stSpritesListCache.delete(spritesPath);\n        return response.sendStatus(200);`)
                    .replace(`        return response.send({ ok: true, count: sprites.length });`, `        _stSpritesListCache.delete(spritesPath);\n        return response.send({ ok: true, count: sprites.length });`)
                    .replace(`        return response.send({ ok: true });`, `        _stSpritesListCache.delete(spritesPath);\n        return response.send({ ok: true });`);
                return { status: 'applied', content: out };
            });
            if (rSprites.changed) appliedParts.push('cache mtime & async stat danh sách sprites (sprites.js)');
            if (rSprites.status === 'incompatible') incompatibleFiles.push({ checkId: 'patch_server_misc', rel: 'src/endpoints/sprites.js', needle: "router.get('/get')" });
            if (rSprites.status === 'failed') failedParts.push(rSprites.reason);
        }

        if (failedParts.length > 0) {
            results.push({ id: 'patch_server_misc', status: 'failed', message: failedParts.join('; ') });
        } else if (appliedParts.length > 0) {
            results.push({ id: 'patch_server_misc', status: 'applied', message: `Đã tối ưu: ${appliedParts.join(', ')}.` });
        } else {
            results.push({ id: 'patch_server_misc', status: 'skipped', message: 'Các tối ưu server đã được áp dụng trước đó.' });
        }
    }
}

export async function applyExtFetchHooksPatch(ctx) {
    const { stPath, selected, backup, results } = ctx;
    if (selected.has('patch_ext_fetch_hooks')) {
        const reverted = [];
        const failed = [];

        const prefillAbs = path.join(stPath, 'public/scripts/extensions/third-party/PrefillCompatFix/index.js');
        if (fs.existsSync(prefillAbs)) {
            const r1 = await patchJsFile(backup, prefillAbs, (src) => {
                const re = /\r?\n[ \t]*const _fastUrl = getFetchRequestUrl\(input\);\r?\n[ \t]*if \(\/\^\\\/api\\\/\(settings\|worldinfo[^\r\n]*\.test\(_fastUrl\)\) \{\r?\n[ \t]*return originalFetch\.apply\(realmWindow, \[input, init\]\);\r?\n[ \t]*\}[ \t]*(?:\r?\n)?/;
                if (!re.test(src)) return { status: 'already_applied' };
                return { status: 'applied', content: src.replace(re, '') };
            });
            if (r1.changed) reverted.push('PrefillCompatFix');
            if (r1.status === 'failed') failed.push(r1.reason);
        }

        const rrlAbs = path.join(stPath, 'public/scripts/extensions/third-party/RecentRequestLog/index.js');
        if (fs.existsSync(rrlAbs)) {
            const r2 = await patchJsFile(backup, rrlAbs, (src) => {
                const re = /\r?\n[ \t]*if \(!simulateCapture && \/\^\\\/api\\\/\(settings\|worldinfo[^\r\n]*\.test\(requestUrl\)\) \{\r?\n[ \t]*return originalFetch\.apply\(realmWindow, \[input, init\]\);\r?\n[ \t]*\}/;
                if (!re.test(src)) return { status: 'already_applied' };
                return { status: 'applied', content: src.replace(re, '') };
            });
            if (r2.changed) reverted.push('RecentRequestLog');
            if (r2.status === 'failed') failed.push(r2.reason);
        }

        const chatu8Abs = path.join(stPath, 'public/scripts/extensions/third-party/st-chatu8/index.js');
        if (fs.existsSync(chatu8Abs)) {
            const r3 = await patchJsFile(backup, chatu8Abs, (src) => {
                const logPatch = 'console.debug("[WorldBook] Processed globalLore and charLore entries"); // _stChatu8LogFixV62';
                if (!src.includes(logPatch)) return { status: 'already_applied' };
                return {
                    status: 'applied',
                    content: src.replace(logPatch, () => 'console.log("[WorldBook] Processed globalLore and charLore entries", JSON.stringify(data));'),
                };
            });
            if (r3.changed) reverted.push('st-chatu8');
            if (r3.status === 'failed') failed.push(r3.reason);
        }

        const dnaAbs = path.join(stPath, 'public/scripts/extensions/third-party/st-chatu8-dna/dna.js');
        if (fs.existsSync(dnaAbs)) {
            const r4 = await patchJsFile(backup, dnaAbs, (src) => {
                const re = /[ \t]*\/\/ \[ST-LagFix v7\.0\.0\] _stDnaObsFixV7\r?\n[\s\S]*?const obs = new MutationObserver\(\(mutations\) => \{[\s\S]*?\r?\n[ \t]*\}\);/;
                if (!re.test(src)) return { status: 'already_applied' };
                const origObs = `        const obs = new MutationObserver(() => {\n            /* 没气泡时几乎零开销 */\n            if (document.querySelector('.st-chatu8-click-trigger-bubble')) ensureClickTriggerDnaButton();\n        });`;
                return { status: 'applied', content: src.replace(re, () => origObs) };
            });
            if (r4.changed) reverted.push('st-chatu8-dna');
            if (r4.status === 'failed') failed.push(r4.reason);
        }

        if (failed.length > 0) results.push({ id: 'patch_ext_fetch_hooks', status: 'failed', message: failed.join('; ') });
        else if (reverted.length > 0) results.push({ id: 'patch_ext_fetch_hooks', status: 'applied', message: `Đã hoàn nguyên repo Git sạch cho: ${reverted.join(', ')} (chuyển sang runtime guard trong ST-SpeedBoost).` });
        else results.push({ id: 'patch_ext_fetch_hooks', status: 'skipped', message: 'Các repo extension bên thứ ba đã sạch (dùng runtime guard trong ST-SpeedBoost).' });
    }
}

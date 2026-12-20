import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { promisify } from 'node:util';
import zlib from 'node:zlib';

const execFileAsync = promisify(execFile);

const GIT_ENV = {
    ...process.env,
    GIT_TERMINAL_PROMPT: '0',
    GIT_AUTHOR_NAME: 'BugHunter',
    GIT_AUTHOR_EMAIL: 'bughunter@localhost',
    GIT_COMMITTER_NAME: 'BugHunter',
    GIT_COMMITTER_EMAIL: 'bughunter@localhost',
};

async function runGit(args, cwd) {
    return await execFileAsync('git', args, {
        cwd,
        env: GIT_ENV,
        windowsHide: true,
        timeout: 30000,
    });
}

function getSafeContentType(relPath) {
    if (relPath.endsWith('.json')) return 'application/json; charset=utf-8';
    if (relPath.endsWith('.js') || relPath.endsWith('.mjs')) return 'text/javascript; charset=utf-8';
    return 'application/octet-stream';
}

function pktLine(str) {
    const byteLen = Buffer.byteLength(str, 'utf8') + 4;
    return byteLen.toString(16).padStart(4, '0') + str;
}

function readRequestBody(req) {
    return new Promise((resolve, reject) => {
        const chunks = [];
        req.on('data', (chunk) => chunks.push(chunk));
        req.on('end', () => {
            const raw = Buffer.concat(chunks);
            const enc = String(req.headers['content-encoding'] || '').toLowerCase();
            if (enc.includes('gzip')) {
                try {
                    resolve(zlib.gunzipSync(raw));
                } catch (err) {
                    reject(err);
                }
                return;
            }
            resolve(raw);
        });
        req.on('error', reject);
    });
}

export async function createLocalGitExtensionServer({
    tempRoot,
    repoName = 'BH_Demo_Ext',
} = {}) {
    if (!tempRoot) {
        throw new Error('createLocalGitExtensionServer requires tempRoot');
    }
    const baseDir = path.resolve(tempRoot);
    const reposRoot = path.join(baseDir, 'git-repos');
    const workDir = path.join(baseDir, 'work', repoName);
    const bareDir = path.join(reposRoot, `${repoName}.git`);
    fs.mkdirSync(reposRoot, { recursive: true });
    fs.mkdirSync(workDir, { recursive: true });
    fs.mkdirSync(bareDir, { recursive: true });

    let initialized = false;
    let currentVersion = '0.0.0';

    const publishBare = async () => {
        await runGit(['push', bareDir, 'HEAD:refs/heads/main', '--force'], workDir);
        await runGit(['symbolic-ref', 'HEAD', 'refs/heads/main'], bareDir);
        await runGit(['update-server-info'], bareDir);
    };

    const createV1 = async () => {
        if (!initialized) {
            await runGit(['init', '--bare', '-b', 'main', '.'], bareDir);
            await runGit(['init', '-b', 'main', '.'], workDir);
            initialized = true;
        }
        currentVersion = '1.0.0';
        fs.writeFileSync(path.join(workDir, 'manifest.json'), JSON.stringify({
            display_name: repoName,
            loading_order: 50,
            requires: [],
            optional: [],
            js: 'index.js',
            author: 'BugHunter',
            version: currentVersion,
            homePage: 'http://127.0.0.1/',
        }, null, 2), 'utf8');
        fs.writeFileSync(path.join(workDir, 'index.js'), [
            `globalThis.__BH_DEMO_EXT_VERSION__ = '${currentVersion}';`,
            `export function getDemoExtVersion() { return '${currentVersion}'; }`,
            '',
        ].join('\n'), 'utf8');
        await runGit(['add', '-A'], workDir);
        await runGit(['commit', '-m', 'Initial demo extension v1.0.0'], workDir);
        await publishBare();
        return { version: currentVersion };
    };

    const bumpToV2 = async () => {
        if (!initialized) await createV1();
        currentVersion = '2.0.0';
        fs.writeFileSync(path.join(workDir, 'manifest.json'), JSON.stringify({
            display_name: repoName,
            loading_order: 50,
            requires: [],
            optional: [],
            js: 'index.js',
            author: 'BugHunter',
            version: currentVersion,
            homePage: 'http://127.0.0.1/',
        }, null, 2), 'utf8');
        fs.writeFileSync(path.join(workDir, 'index.js'), [
            `globalThis.__BH_DEMO_EXT_VERSION__ = '${currentVersion}';`,
            `export function getDemoExtVersion() { return '${currentVersion}'; }`,
            '',
        ].join('\n'), 'utf8');
        await runGit(['add', '-A'], workDir);
        await runGit(['commit', '-m', 'Update demo extension v2.0.0'], workDir);
        await publishBare();
        return { version: currentVersion };
    };

    const mirroredRepos = new Map();
    const addLocalMirrorRepo = async (name, sourceGitDir) => {
        const safeName = String(name || '').replace(/[^a-zA-Z0-9._-]/g, '_');
        if (!safeName) throw new Error('Invalid extension mirror name');
        const targetBare = path.join(reposRoot, `${safeName}.git`);
        fs.rmSync(targetBare, { recursive: true, force: true });
        await runGit(['clone', '--bare', '--local', path.resolve(sourceGitDir), targetBare], reposRoot);
        await runGit(['update-server-info'], targetBare);
        mirroredRepos.set(safeName, targetBare);
        return `${baseUrl}/${safeName}.git`;
    };

    const resolveSafeRepoDir = (repoSeg) => {
        const cleanSeg = String(repoSeg || '').replace(/^\/+/, '');
        if (!cleanSeg || cleanSeg.includes('..') || cleanSeg.includes('/') || cleanSeg.includes('\\')) {
            return null;
        }
        const absRepo = path.resolve(reposRoot, cleanSeg);
        if (!absRepo.startsWith(reposRoot + path.sep) || !fs.existsSync(absRepo)) {
            return null;
        }
        return fs.statSync(absRepo).isDirectory() ? absRepo : null;
    };

    const server = http.createServer(async (req, res) => {
        try {
            const urlObj = new URL(req.url || '/', 'http://127.0.0.1');
            const pathname = decodeURIComponent(urlObj.pathname);
            const method = String(req.method || 'GET').toUpperCase();

            // Smart-HTTP Git: GET /:repo.git/info/refs?service=git-upload-pack
            const infoRefsMatch = pathname.match(/^\/([^/]+)\/info\/refs$/);
            if (method === 'GET' && infoRefsMatch && urlObj.searchParams.get('service') === 'git-upload-pack') {
                const repoDir = resolveSafeRepoDir(infoRefsMatch[1]);
                if (!repoDir) {
                    res.writeHead(404, { 'Connection': 'close' });
                    res.end('Repo not found');
                    return;
                }
                const { stdout } = await execFileAsync(
                    'git',
                    ['upload-pack', '--stateless-rpc', '--advertise-refs', '.'],
                    {
                        cwd: repoDir,
                        env: GIT_ENV,
                        windowsHide: true,
                        encoding: 'buffer',
                        maxBuffer: 16 * 1024 * 1024,
                        timeout: 15000,
                    },
                );
                const payload = Buffer.concat([
                    Buffer.from(pktLine('# service=git-upload-pack\n') + '0000', 'utf8'),
                    stdout,
                ]);
                res.writeHead(200, {
                    'Content-Type': 'application/x-git-upload-pack-advertisement',
                    'Content-Length': payload.length,
                    'Cache-Control': 'no-cache',
                    'Connection': 'close',
                });
                res.end(payload);
                return;
            }

            // Smart-HTTP Git: POST /:repo.git/git-upload-pack (supports --depth 1 shallow clone & pull)
            const uploadPackMatch = pathname.match(/^\/([^/]+)\/git-upload-pack$/);
            if (method === 'POST' && uploadPackMatch) {
                const repoDir = resolveSafeRepoDir(uploadPackMatch[1]);
                if (!repoDir) {
                    res.writeHead(404, { 'Connection': 'close' });
                    res.end('Repo not found');
                    return;
                }
                const reqBody = await readRequestBody(req);
                const outBuf = await new Promise((resolve, reject) => {
                    const proc = spawn('git', ['upload-pack', '--stateless-rpc', '.'], {
                        cwd: repoDir,
                        env: GIT_ENV,
                        windowsHide: true,
                    });
                    const outChunks = [];
                    const errChunks = [];
                    const timer = setTimeout(() => {
                        try { proc.kill(); } catch {}
                        reject(new Error('git upload-pack timeout'));
                    }, 20000);
                    proc.stdout.on('data', (c) => outChunks.push(c));
                    proc.stderr.on('data', (c) => errChunks.push(c));
                    proc.on('error', (err) => { clearTimeout(timer); reject(err); });
                    proc.on('close', (code) => {
                        clearTimeout(timer);
                        if (code !== 0) {
                            reject(new Error(`git upload-pack exited ${code}: ${Buffer.concat(errChunks).toString('utf8')}`));
                            return;
                        }
                        resolve(Buffer.concat(outChunks));
                    });
                    proc.stdin.end(reqBody);
                });
                res.writeHead(200, {
                    'Content-Type': 'application/x-git-upload-pack-result',
                    'Content-Length': outBuf.length,
                    'Cache-Control': 'no-cache',
                    'Connection': 'close',
                });
                res.end(outBuf);
                return;
            }

            const cleanPath = pathname.replace(/^\/+/, '');
            const absPath = path.resolve(reposRoot, cleanPath);
            if (!absPath.startsWith(reposRoot + path.sep) || !fs.existsSync(absPath)) {
                res.writeHead(404, { 'Connection': 'close' });
                res.end('Not found');
                return;
            }
            const stat = fs.statSync(absPath);
            if (!stat.isFile()) {
                res.writeHead(404, { 'Connection': 'close' });
                res.end('Not found');
                return;
            }
            const data = fs.readFileSync(absPath);
            res.writeHead(200, {
                'Content-Type': getSafeContentType(cleanPath),
                'Content-Length': data.length,
                'Cache-Control': 'no-store',
                'Connection': 'close',
            });
            res.end(data);
        } catch {
            if (!res.headersSent) {
                res.writeHead(500, { 'Connection': 'close' });
            }
            res.end('Internal error');
        }
    });

    await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', () => {
            server.removeListener('error', reject);
            resolve();
        });
    });

    const port = server.address().port;
    const baseUrl = `http://127.0.0.1:${port}`;
    const repoUrl = `${baseUrl}/${repoName}.git`;

    return {
        port,
        baseUrl,
        repoUrl,
        repoName,
        bareDir,
        workDir,
        getVersion: () => currentVersion,
        createV1,
        bumpToV2,
        addLocalMirrorRepo,
        async close() {
            try { server.closeAllConnections?.(); } catch {}
            await new Promise((r) => server.close(r));
        },
    };
}

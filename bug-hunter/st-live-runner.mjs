import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { createIsolatedStDataRoot } from './st-sandbox-data.mjs';

export function pickFreePort() {
    return new Promise((resolve, reject) => {
        const srv = net.createServer();
        srv.unref();
        srv.on('error', reject);
        srv.listen(0, '127.0.0.1', () => {
            const addr = srv.address();
            const port = addr && typeof addr === 'object' ? addr.port : 0;
            srv.close(() => resolve(port));
        });
    });
}

function createStHttpClient(baseUrl) {
    let cookieHeader = '';
    let csrfToken = '';

    const absorbCookies = (res) => {
        try {
            const setCookies = typeof res.headers.getSetCookie === 'function'
                ? res.headers.getSetCookie()
                : [];
            if (!setCookies.length) {
                const raw = res.headers.get('set-cookie');
                if (raw) setCookies.push(raw);
            }
            if (setCookies.length) {
                const pairs = new Map();
                for (const existing of cookieHeader.split(';')) {
                    const idx = existing.indexOf('=');
                    if (idx > 0) pairs.set(existing.slice(0, idx).trim(), existing.slice(idx + 1).trim());
                }
                for (const sc of setCookies) {
                    const first = String(sc).split(';')[0];
                    const idx = first.indexOf('=');
                    if (idx > 0) pairs.set(first.slice(0, idx).trim(), first.slice(idx + 1).trim());
                }
                cookieHeader = Array.from(pairs.entries()).map(([k, v]) => `${k}=${v}`).join('; ');
            }
        } catch {}
    };

    const ensureCsrf = async () => {
        if (csrfToken) return csrfToken;
        const res = await fetch(`${baseUrl}/csrf-token`, {
            headers: cookieHeader ? { Cookie: cookieHeader } : {},
        });
        absorbCookies(res);
        if (res.ok) {
            const j = await res.json();
            if (j?.token && j.token !== 'disabled') csrfToken = String(j.token);
            else csrfToken = 'disabled';
        }
        return csrfToken;
    };

    return {
        async get(urlPath) {
            const headers = {};
            if (cookieHeader) headers.Cookie = cookieHeader;
            const res = await fetch(`${baseUrl}${urlPath}`, { headers });
            absorbCookies(res);
            return res;
        },
        async postJson(urlPath, bodyObj = {}) {
            await ensureCsrf();
            const headers = { 'Content-Type': 'application/json' };
            if (cookieHeader) headers.Cookie = cookieHeader;
            if (csrfToken && csrfToken !== 'disabled') headers['X-CSRF-Token'] = csrfToken;
            const res = await fetch(`${baseUrl}${urlPath}`, {
                method: 'POST',
                headers,
                body: JSON.stringify(bodyObj),
            });
            absorbCookies(res);
            return res;
        },
        async postForm(urlPath, formData) {
            await ensureCsrf();
            const headers = {};
            if (cookieHeader) headers.Cookie = cookieHeader;
            if (csrfToken && csrfToken !== 'disabled') headers['X-CSRF-Token'] = csrfToken;
            const res = await fetch(`${baseUrl}${urlPath}`, {
                method: 'POST',
                headers,
                body: formData,
            });
            absorbCookies(res);
            return res;
        },
        async postText(urlPath, textBody, contentType = 'application/x-ndjson') {
            await ensureCsrf();
            const headers = { 'Content-Type': contentType };
            if (cookieHeader) headers.Cookie = cookieHeader;
            if (csrfToken && csrfToken !== 'disabled') headers['X-CSRF-Token'] = csrfToken;
            const res = await fetch(`${baseUrl}${urlPath}`, {
                method: 'POST',
                headers,
                body: String(textBody ?? ''),
            });
            absorbCookies(res);
            return res;
        },
    };
}

/**
 * Starts a real SillyTavern instance on an ephemeral 127.0.0.1 port using an ISOLATED temporary --dataRoot
 * so live CRUD / save / browser tests never mutate real user data/ or collide with a running :8000 ST instance.
 * On Windows, opens a visible CMD window running Start-Fast-Node.bat (when available) so tests mirror real user launch.
 */
export async function startLiveStServer(stPath, { timeoutMs = 25000, isolateData = true, userHandle = 'default-user', selectedCard = 'auto6', visibleCmd = true, tempBaseDir = '', keepTemp = false, sandboxFactory = createIsolatedStDataRoot } = {}) {
    const absRoot = path.resolve(String(stPath || ''));
    if (!fs.existsSync(path.join(absRoot, 'server.js'))) {
        throw new Error(`Invalid SillyTavern root: ${absRoot}`);
    }

    const sandbox = isolateData ? sandboxFactory(absRoot, { userHandle, selectedCard, tempBaseDir }) : null;
    if (isolateData) {
        const realDataAbs = path.resolve(absRoot, 'data');
        const sbDataAbs = path.resolve(String(sandbox?.dataRoot || ''));
        if (!sandbox || !sandbox.dataRoot || sbDataAbs === realDataAbs || sbDataAbs.startsWith(realDataAbs + path.sep)) {
            throw new Error('SECURITY_BLOCK: Refusing to launch live SillyTavern against real data/ directory');
        }
    }
    const port = await pickFreePort();
    const cleanEnv = { ...process.env, NODE_ENV: 'production' };
    delete cleanEnv.NODE_OPTIONS;

    const cliArgs = ['server.js', '--port', String(port), '--browserLaunchEnabled', 'false'];
    if (sandbox) {
        cliArgs.push('--dataRoot', sandbox.dataRoot);
    }

    const fastBatPath = path.join(absRoot, 'Start-Fast-Node.bat');
    const useVisibleWinCmd = process.platform === 'win32' && visibleCmd !== false;
    const launcherMode = useVisibleWinCmd
        ? (fs.existsSync(fastBatPath) ? 'Start-Fast-Node.bat (CMD thật)' : 'node server.js (CMD thật)')
        : 'node server.js';

    let proc = null;
    let visibleCmdPid = null;
    let stdout = '';
    let stderr = '';
    let exitCode = null;

    if (useVisibleWinCmd) {
        const launchDir = sandbox?.dataRoot || absRoot;
        const cmdFile = path.join(launchDir, `bh-launch-${port}.cmd`);
        const extraFlags = `--port ${port} --browserLaunchEnabled false${sandbox ? ` --dataRoot "${sandbox.dataRoot}"` : ''}`;
        const cmdBody = fs.existsSync(fastBatPath)
            ? `@echo off\r\ncd /d "${absRoot}"\r\ncall "${fastBatPath}" ${extraFlags}\r\n`
            : `@echo off\r\ncd /d "${absRoot}"\r\nset NODE_ENV=production\r\nnode server.js ${extraFlags}\r\n`;
        fs.writeFileSync(cmdFile, cmdBody, 'utf8');

        const pidStr = execFileSync(
            'powershell.exe',
            [
                '-NoProfile',
                '-Command',
                '$p = Start-Process -FilePath "cmd.exe" -ArgumentList @("/c", $env:BH_CMD_FILE) -WorkingDirectory $env:BH_ST_ROOT -PassThru; Write-Output $p.Id',
            ],
            {
                env: {
                    ...cleanEnv,
                    BH_CMD_FILE: cmdFile,
                    BH_ST_ROOT: absRoot,
                },
                encoding: 'utf8',
                windowsHide: true,
                timeout: 10000,
            },
        ).trim();
        const parsedPid = Number.parseInt(pidStr, 10);
        if (!Number.isFinite(parsedPid) || parsedPid <= 0) {
            throw new Error(`Failed to obtain visible CMD PID (got "${pidStr}")`);
        }
        visibleCmdPid = parsedPid;
        stdout = `[BugHunter] Đã mở cửa sổ CMD (${launcherMode}, PID=${visibleCmdPid}) tại cổng tạm ${port}\n`;
    } else {
        proc = spawn(process.execPath, cliArgs, {
            cwd: absRoot,
            env: cleanEnv,
            stdio: ['ignore', 'pipe', 'pipe'],
            windowsHide: true,
        });
        proc.stdout.on('data', (c) => {
            if (stdout.length < 32768) stdout += c.toString('utf8');
        });
        proc.stderr.on('data', (c) => {
            if (stderr.length < 32768) stderr += c.toString('utf8');
        });
        proc.once('exit', (code) => {
            exitCode = code;
        });
    }

    const isPidAlive = (pid) => {
        if (!pid) return false;
        try {
            process.kill(pid, 0);
            return true;
        } catch {
            return false;
        }
    };

    const stop = async () => {
        if (visibleCmdPid) {
            if (process.platform === 'win32') {
                await new Promise((resolve) => {
                    const k = spawn('taskkill', ['/F', '/T', '/PID', String(visibleCmdPid)], { stdio: 'ignore', windowsHide: true });
                    k.on('exit', resolve);
                    k.on('error', resolve);
                });
            } else {
                try { process.kill(visibleCmdPid, 'SIGKILL'); } catch {}
            }
            visibleCmdPid = null;
        }
        if (proc && exitCode === null) {
            try { proc.kill('SIGTERM'); } catch {}
            await new Promise((resolve) => {
                const t = setTimeout(resolve, 1500);
                proc.once('exit', () => { clearTimeout(t); resolve(); });
            });
            if (exitCode === null) {
                try { proc.kill('SIGKILL'); } catch {}
                if (process.platform === 'win32' && proc.pid) {
                    await new Promise((resolve) => {
                        const k = spawn('taskkill', ['/F', '/T', '/PID', String(proc.pid)], { stdio: 'ignore', windowsHide: true });
                        k.on('exit', resolve);
                        k.on('error', resolve);
                    });
                }
            }
        }
        if (sandbox && !keepTemp) sandbox.cleanup();
    };

    const baseUrl = `http://127.0.0.1:${port}`;
    const deadline = Date.now() + timeoutMs;
    try {
        while (Date.now() < deadline) {
            if (exitCode !== null) {
                throw new Error(`SillyTavern exited early (code=${exitCode}):\n${stderr || stdout}`.slice(0, 600));
            }
            if (visibleCmdPid && !isPidAlive(visibleCmdPid)) {
                throw new Error(`Visible CMD window (${launcherMode}) exited early before SillyTavern started on ${baseUrl}`);
            }
            try {
                const res = await fetch(`${baseUrl}/`, { redirect: 'manual' });
                if (res.status >= 200 && res.status < 400) {
                    return {
                        port,
                        baseUrl,
                        isolated: Boolean(sandbox),
                        sandbox,
                        sandboxMeta: sandbox?.sandboxMeta || null,
                        launcherMode,
                        cmdPid: visibleCmdPid || proc?.pid || null,
                        http: createStHttpClient(baseUrl),
                        getLogs: () => ({ stdout, stderr, exitCode }),
                        stop,
                    };
                }
            } catch {}
            await new Promise((r) => setTimeout(r, 250));
        }
        throw new Error(`Timed out after ${timeoutMs}ms waiting for SillyTavern on ${baseUrl}:\n${stderr || stdout}`.slice(0, 600));
    } catch (err) {
        await stop();
        throw err;
    }
}

// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { evaluateNodeRuntimePolicy, isAndroidEnv } from './modules/system-info.mjs';
import { SessionLogger } from './modules/logger.mjs';
import { createOptimizerServer, createNoopLogger } from './modules/optimizer-controller.mjs';

const nodePolicy = evaluateNodeRuntimePolicy(process.version);
if (!nodePolicy.supported) {
    console.error('=======================================================');
    console.error(`  [LOI] ${nodePolicy.message}`);
    console.error('  - Windows / macOS: Tai Node.js 26 LTS (>= 26.15.1) tai https://nodejs.org/');
    console.error('  - Android Termux:  pkg upgrade nodejs-lts');
    console.error('  - Giu Node 22/24:  o lai ST-LagFix Optimizer v13.1.1');
    console.error('=======================================================');
    process.exit(1);
}
if (nodePolicy.needsSecurityUpdate) {
    console.warn(`[LUU Y BAO MAT] ${nodePolicy.message}`);
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const NO_OPEN = args.includes('--no-open') || process.env.ST_NO_OPEN === '1';
const NO_LOG_FILE = args.includes('--no-log-file') || process.env.ST_NO_LOG_FILE === '1';
const portArg = args.find(a => a.startsWith('--port='));
const START_PORT = portArg ? (Number(portArg.split('=')[1]) || 8787) : 8787;

const logger = NO_LOG_FILE ? createNoopLogger() : new SessionLogger(__dirname);

let server = null;
server = createOptimizerServer({
    appRootDir: __dirname,
    publicDir: path.join(__dirname, 'public'),
    logger,
    onShutdown: () => {
        setTimeout(() => {
            if (server) server.close(() => process.exit(0));
            process.exit(0);
        }, 250);
    },
});

function openBrowserUrl(url) {
    try {
        if (process.platform === 'win32') {
            const child = spawn('cmd.exe', ['/c', 'start', '', url], {
                detached: true,
                stdio: 'ignore',
                windowsHide: true,
            });
            child.unref();
        } else if (isAndroidEnv()) {
            const child = spawn('termux-open-url', [url], { detached: true, stdio: 'ignore' });
            child.on('error', () => {});
            child.unref();
        } else if (process.platform === 'darwin') {
            const child = spawn('open', [url], { detached: true, stdio: 'ignore' });
            child.unref();
        } else {
            const child = spawn('xdg-open', [url], { detached: true, stdio: 'ignore' });
            child.on('error', () => {});
            child.unref();
        }
    } catch {
        // User can open URL manually from console output
    }
}

function startListening(port) {
    server.once('error', (err) => {
        if (err.code === 'EADDRINUSE' && port < START_PORT + 25) {
            startListening(port + 1);
        } else {
            logger.error('STARTUP', `Không thể mở cổng ${port}: ${err.message}`, err);
            console.error('[ST-LagFix] Không thể mở cổng:', err.message);
            process.exit(1);
        }
    });

    server.listen(port, '127.0.0.1', () => {
        const url = `http://127.0.0.1:${port}`;
        logger.info('STARTUP', `Máy chủ lắng nghe tại ${url} | File log: ${logger.filePath || 'disabled'}`);
        console.log('=======================================================');
        console.log('  ST-LagFix Optimizer | Tac gia: Thiên Ngỗng Phi Tiên');
        console.log(`  --> ${url}`);
        if (logger.filePath) console.log(`  --> Nhat ky log: ${logger.filePath}`);
        if (process.platform === 'win32') {
            console.log('  [MEO] Dung Start-Fast-Node.bat (Node >= 26.0.0, khuyen >= 26.15.1) hoac Start-Bun.bat deu rat nhanh!');
        } else if (process.platform === 'darwin') {
            console.log('  [MEO] Tren macOS hay mo ST bang Start-Fast-Node.command (Node >= 26.0.0, khuyen >= 26.15.1) hoac Start-Bun.command (hoac bash start-fast.sh / start-bun.sh)!');
        }
        console.log('  (Giu cua so nay mo trong luc su dung, bam Ctrl+C de tat)');
        console.log('=======================================================');
        server.controller.ensureSystemInfo().catch((err) => logger.error('SYSTEM_INFO', 'Lỗi đọc phần cứng', err));
        if (!NO_OPEN) {
            openBrowserUrl(url);
        }
    });
}

startListening(START_PORT);

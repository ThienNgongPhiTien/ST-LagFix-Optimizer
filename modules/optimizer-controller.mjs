// @ts-check
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    getSystemInfo,
    isAndroidEnv,
    evaluateNodeRuntimePolicy,
    computeRecommendations,
    browseWindowsFolder,
    autoFindSillyTavern,
    installBun,
    listDirectoryChildren,
} from './system-info.mjs';
import { scanSillyTavern } from './scanner.mjs';
import {
    applyOptimizations,
    cleanReinstallOptimizations,
    listBackups,
    restoreBackup,
    createPermanentBackup,
    listPermanentBackups,
    restorePermanentBackup,
    deletePermanentBackup,
    installLagProfiler,
    removeLagProfiler,
    toggleUltraLiteMode,
} from './patcher.mjs';
import { isTcpPortBusy, recoverGitConflictsAndReapply, runSafeStUpdate } from './safe-st-updater.mjs';
import {
    inspectChatJsonl,
    cleanChatJsonl,
    repairChatJsonlFormat,
    browseJsonlWindowsFile,
    listCharactersForLocalImport,
    importChatLocal,
    scanForeignChatMetadata,
    cleanForeignChatMetadata,
} from './chat-cleaner.mjs';
import { scanHeavyCulprits } from './heavy-radar.mjs';
import { GLOSSARY_TERMS } from './plain-glossary.mjs';
import {
    auditBrowserEnvironment,
    analyzeGpuLog,
    applyBrowserGpuPreference,
    rollbackBrowserGpuPreference,
    createSmoothBrowserShortcut,
    classifyLiveBrowserProbe,
} from './browser-audit.mjs';
import { runDryRunPreflight } from './preflight-engine.mjs';
import { runSaveSafetyAudit } from './save-safety-auditor.mjs';
import { readTelemetrySummary, markTelemetryBaseline } from './telemetry-store.mjs';
import { inspectLanSetup, applyLanSetup, applyWindowsFirewallRule } from './lan-helper.mjs';
import { TOOL_VERSION } from './logger.mjs';
import { clampServerRamMB } from './server-ram-policy.mjs';
import { sendJson, createRouteRegistrar } from './http-route-registrar.mjs';
import { parseConfigYaml } from './st-workspace.mjs';

export { clampServerRamMB };

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_APP_ROOT = path.resolve(MODULE_DIR, '..');

/**
 * Side-effect-free logger matching SessionLogger's public interface for tests and --no-log-file runs.
 */
export function createNoopLogger() {
    return {
        fileName: '',
        filePath: '',
        logsDir: '',
        info() {},
        error() {},
        logSystemInfo() {},
        logScan() {},
        logApply() {},
        logRestore() {},
        logBunInstall() {},
        readLogFile() {
            return null;
        },
        getFullText() {
            return '';
        },
        listLogFiles() {
            return [];
        },
        openLogsFolder() {
            return false;
        },
    };
}

/**
 * Builds the HTTP request controller with injectable backend, FS, and logger dependencies.
 */
export function createOptimizerController(deps = {}) {
    const appRootDir = path.resolve(deps.appRootDir || DEFAULT_APP_ROOT);
    const publicDir = path.resolve(deps.publicDir || path.join(appRootDir, 'public'));
    const jsRoot = path.resolve(publicDir, 'js');
    const cssRoot = path.resolve(publicDir, 'css');
    const publicHtmlPath = path.join(publicDir, 'index.html');
    const toolVersion = deps.toolVersion || TOOL_VERSION;
    const logger = deps.logger || createNoopLogger();

    const svc = {
        getSystemInfo: deps.getSystemInfo || getSystemInfo,
        computeRecommendations: deps.computeRecommendations || computeRecommendations,
        browseWindowsFolder: deps.browseWindowsFolder || browseWindowsFolder,
        autoFindSillyTavern: deps.autoFindSillyTavern || autoFindSillyTavern,
        installBun: deps.installBun || installBun,
        listDirectoryChildren: deps.listDirectoryChildren || listDirectoryChildren,
        scanSillyTavern: deps.scanSillyTavern || scanSillyTavern,
        applyOptimizations: deps.applyOptimizations || applyOptimizations,
        cleanReinstallOptimizations: deps.cleanReinstallOptimizations || cleanReinstallOptimizations,
        recoverGitConflictsAndReapply: deps.recoverGitConflictsAndReapply || recoverGitConflictsAndReapply,
        runSafeStUpdate: deps.runSafeStUpdate || runSafeStUpdate,
        listBackups: deps.listBackups || listBackups,
        restoreBackup: deps.restoreBackup || restoreBackup,
        createPermanentBackup: deps.createPermanentBackup || createPermanentBackup,
        listPermanentBackups: deps.listPermanentBackups || listPermanentBackups,
        restorePermanentBackup: deps.restorePermanentBackup || restorePermanentBackup,
        deletePermanentBackup: deps.deletePermanentBackup || deletePermanentBackup,
        installLagProfiler: deps.installLagProfiler || installLagProfiler,
        removeLagProfiler: deps.removeLagProfiler || removeLagProfiler,
        toggleUltraLiteMode: deps.toggleUltraLiteMode || toggleUltraLiteMode,
        inspectChatJsonl: deps.inspectChatJsonl || inspectChatJsonl,
        cleanChatJsonl: deps.cleanChatJsonl || cleanChatJsonl,
        repairChatJsonlFormat: deps.repairChatJsonlFormat || repairChatJsonlFormat,
        browseJsonlWindowsFile: deps.browseJsonlWindowsFile || browseJsonlWindowsFile,
        listCharactersForLocalImport: deps.listCharactersForLocalImport || listCharactersForLocalImport,
        importChatLocal: deps.importChatLocal || importChatLocal,
        scanForeignChatMetadata: deps.scanForeignChatMetadata || scanForeignChatMetadata,
        cleanForeignChatMetadata: deps.cleanForeignChatMetadata || cleanForeignChatMetadata,
        scanHeavyCulprits: deps.scanHeavyCulprits || scanHeavyCulprits,
        auditBrowserEnvironment: deps.auditBrowserEnvironment || auditBrowserEnvironment,
        analyzeGpuLog: deps.analyzeGpuLog || analyzeGpuLog,
        applyBrowserGpuPreference: deps.applyBrowserGpuPreference || applyBrowserGpuPreference,
        rollbackBrowserGpuPreference: deps.rollbackBrowserGpuPreference || rollbackBrowserGpuPreference,
        createSmoothBrowserShortcut: deps.createSmoothBrowserShortcut || createSmoothBrowserShortcut,
        classifyLiveBrowserProbe: deps.classifyLiveBrowserProbe || classifyLiveBrowserProbe,
        runDryRunPreflight: deps.runDryRunPreflight || runDryRunPreflight,
        runSaveSafetyAudit: deps.runSaveSafetyAudit || runSaveSafetyAudit,
        readTelemetrySummary: deps.readTelemetrySummary || readTelemetrySummary,
        markTelemetryBaseline: deps.markTelemetryBaseline || markTelemetryBaseline,
        inspectLanSetup: deps.inspectLanSetup || deps.lanHelper?.inspectLanSetup || inspectLanSetup,
        applyLanSetup: deps.applyLanSetup || deps.lanHelper?.applyLanSetup || applyLanSetup,
        applyWindowsFirewallRule: deps.applyWindowsFirewallRule || deps.lanHelper?.applyWindowsFirewallRule || applyWindowsFirewallRule,
        isTcpPortBusy: deps.isTcpPortBusy || isTcpPortBusy,
        existsSync: deps.existsSync || fs.existsSync,
        onShutdown: deps.onShutdown || null,
    };

    let cachedPublicHtml = null;
    let cachedPublicHtmlMtime = 0;
    const staticAssetCache = new Map();
    let cachedSystemInfo = null;
    let systemInfoInflight = null;
    let loggedSystemOnce = false;
    let activeMutationOp = null;

    async function withMutationLock(res, opLabel, fn) {
        if (activeMutationOp) {
            return sendJson(res, 409, {
                ok: false,
                code: 'OP_IN_PROGRESS',
                activeOp: activeMutationOp,
                error: `Đang có thao tác khác chạy (${activeMutationOp}). Vui lòng chờ hoàn tất trước khi thực hiện "${opLabel}".`,
            });
        }
        activeMutationOp = opLabel;
        try {
            return await fn();
        } finally {
            activeMutationOp = null;
        }
    }

    const NODE_UPGRADE_COMMANDS = Object.freeze({
        windows: 'https://nodejs.org/ (tải Node.js 26 LTS >= 26.15.1)',
        macos: 'brew install node (hoặc tải Node.js 26 LTS >= 26.15.1 tại https://nodejs.org/)',
        linux: 'Cài Node.js 26 LTS (>= 26.15.1) từ https://nodejs.org/',
        androidTermux: 'pkg upgrade nodejs-lts',
        legacyFallback: 'Nếu cần giữ Node 22/24 cũ, hãy ở lại ST-LagFix Optimizer v13.1.1.',
    });

    function resolveNodePolicy(sys) {
        const node = sys?.node;
        if (!node) return null;
        if (typeof node.major === 'number' && Number.isFinite(node.major)) {
            if (typeof node.version === 'string' && node.version.trim()) {
                const parsed = evaluateNodeRuntimePolicy(node.version);
                if (parsed.major === node.major) return parsed;
            }
            return evaluateNodeRuntimePolicy(`${node.major}.0.0`);
        }
        if (typeof node.version === 'string' && node.version.trim()) {
            return evaluateNodeRuntimePolicy(node.version);
        }
        return null;
    }

    function guardNodeRuntime(res, sys) {
        const policy = resolveNodePolicy(sys);
        if (!policy || policy.supported) return true;
        sendJson(res, 426, {
            ok: false,
            code: 'NODE_TOO_OLD',
            error: policy.message,
            nodeVersion: policy.version,
            required: '>=26.0.0',
            upgradeCommands: NODE_UPGRADE_COMMANDS,
        });
        return false;
    }

    async function guardStNotRunning(res, body, actionLabel) {
        if (body?.forceWhenRunning === true) return true;
        let port = 8000;
        if (body?.stPath) {
            try {
                const cfg = parseConfigYaml(path.join(path.resolve(body.stPath), 'config.yaml'));
                port = Number(cfg?.port) || 8000;
            } catch {
                port = 8000;
            }
        }
        const busy = await svc.isTcpPortBusy(port);
        if (busy) {
            sendJson(res, 409, {
                ok: false,
                code: 'ST_RUNNING',
                port,
                error: `SillyTavern đang chạy trên cổng ${port}. Hãy đóng SillyTavern trước khi ${actionLabel} (hoặc xác nhận tiếp tục nếu bạn chắc chắn).`,
            });
            return false;
        }
        return true;
    }

    async function ensureSystemInfo(forceRefresh = false) {
        if (!forceRefresh && cachedSystemInfo) return cachedSystemInfo;
        if (systemInfoInflight) return systemInfoInflight;
        systemInfoInflight = (async () => {
            try {
                cachedSystemInfo = await svc.getSystemInfo();
                if (!loggedSystemOnce || forceRefresh) {
                    loggedSystemOnce = true;
                    logger.logSystemInfo(cachedSystemInfo);
                }
                return cachedSystemInfo;
            } finally {
                systemInfoInflight = null;
            }
        })();
        return systemInfoInflight;
    }

    async function resolveLanHostOpts() {
        let sys = null;
        try {
            sys = await ensureSystemInfo();
        } catch {}
        const isAndroid = Boolean(sys?.isAndroid ?? isAndroidEnv());
        const platform = typeof sys?.platform === 'string' && sys.platform
            ? sys.platform
            : (isAndroid ? 'android' : process.platform);
        return { isAndroid, platform };
    }

    async function finalizeMutationScan(stPath, sys, userHandle) {
        const updatedScan = await svc.scanSillyTavern(stPath, sys, userHandle || '');
        const backups = svc.listBackups(stPath);
        const permanentBackups = svc.listPermanentBackups(stPath);
        return {
            rawUpdatedScan: updatedScan,
            updatedScan: updatedScan.ok ? { ...updatedScan, backups, permanentBackups } : null,
            backups,
            permanentBackups,
            logFileName: logger.fileName,
        };
    }

    async function sendMutationOutcome(res, result, {
        stPath,
        sys,
        userHandle,
        extra = {},
        includeBackups = true,
        includePermanentBackups = false,
        includeLogPath = false,
    }) {
        const tail = await finalizeMutationScan(stPath, sys, userHandle);
        return {
            tail,
            sent: sendJson(res, result.ok ? 200 : 400, {
                ...result,
                ...extra,
                updatedScan: tail.updatedScan,
                ...(includeBackups ? { backups: tail.backups } : {}),
                ...(includePermanentBackups ? { permanentBackups: svc.listPermanentBackups(stPath) } : {}),
                logFileName: tail.logFileName,
                ...(includeLogPath ? { logFilePath: logger.filePath } : {}),
            }),
        };
    }

    function serveHtml(res) {
        const st = fs.statSync(publicHtmlPath);
        if (!cachedPublicHtml || cachedPublicHtmlMtime !== st.mtimeMs) {
            cachedPublicHtml = fs.readFileSync(publicHtmlPath);
            cachedPublicHtmlMtime = st.mtimeMs;
        }
        res.writeHead(200, {
            'Content-Type': 'text/html; charset=utf-8',
            'Content-Length': cachedPublicHtml.length,
            'Cache-Control': 'no-store',
        });
        res.end(cachedPublicHtml);
    }

    function serveStaticAsset(pathname, prefix, rootDir, filePattern, contentType, res) {
        let rel = pathname.slice(prefix.length);
        try {
            rel = decodeURIComponent(rel);
        } catch {
            return sendJson(res, 404, { ok: false, error: 'Not found' });
        }
        if (!filePattern.test(rel) || rel.includes('..')) {
            return sendJson(res, 404, { ok: false, error: 'Not found' });
        }
        const resolved = path.resolve(rootDir, rel);
        if (!resolved.startsWith(rootDir + path.sep) || !fs.existsSync(resolved)) {
            return sendJson(res, 404, { ok: false, error: 'Not found' });
        }
        const st = fs.statSync(resolved);
        if (!st.isFile()) {
            return sendJson(res, 404, { ok: false, error: 'Not found' });
        }
        const cached = staticAssetCache.get(resolved);
        let buf;
        if (cached && cached.mtimeMs === st.mtimeMs) {
            buf = cached.buf;
        } else {
            buf = fs.readFileSync(resolved);
            staticAssetCache.set(resolved, { mtimeMs: st.mtimeMs, buf });
        }
        res.writeHead(200, {
            'Content-Type': contentType,
            'Content-Length': buf.length,
            'Cache-Control': 'no-store',
        });
        res.end(buf);
    }

    function serveStaticJs(pathname, res) {
        return serveStaticAsset(pathname, '/js/', jsRoot, /^[a-z0-9._-]+\.mjs$/i, 'application/javascript; charset=utf-8', res);
    }

    function serveStaticCss(pathname, res) {
        return serveStaticAsset(pathname, '/css/', cssRoot, /^[a-z0-9._-]+\.css$/i, 'text/css; charset=utf-8', res);
    }

    function registerCoreAndBackupRoutes(reg) {
        reg.get('/', async (_req, res) => serveHtml(res));
        reg.get('/index.html', async (_req, res) => serveHtml(res));
        reg.get('/favicon.ico', async (_req, res) => {
            res.writeHead(204, { 'Cache-Control': 'public, max-age=86400' });
            res.end();
        });

        reg.get('/api/system', async (_req, res, urlObj) => {
            const force = urlObj.searchParams.get('refresh') === '1';
            const system = await ensureSystemInfo(force);
            return sendJson(res, 200, { ok: true, toolVersion, system });
        });

        reg.get('/api/auto-find', async (_req, res) => {
            const sys = await ensureSystemInfo();
            const installs = await svc.autoFindSillyTavern(sys.disks || []);
            logger.info('AUTO_FIND', installs.length
                ? `Tìm thấy ${installs.length} bản ST: ${installs.map(i => `${i.path} (v${i.version})`).join(', ')}`
                : 'Không tự tìm thấy thư mục SillyTavern ở các đường dẫn mặc định.');
            return sendJson(res, 200, { ok: true, installs });
        });

        reg.get('/api/glossary', async (_req, res) => {
            return sendJson(res, 200, { ok: true, terms: GLOSSARY_TERMS });
        });

        reg.post('/api/browse-folder', async (_req, res) => {
            const selectedPath = await svc.browseWindowsFolder();
            return sendJson(res, 200, { ok: true, path: selectedPath });
        });

        reg.postJson('/api/list-dirs', async ({ res, body }) => {
            const listing = svc.listDirectoryChildren(body.dir || '');
            return sendJson(res, listing.ok ? 200 : 400, listing);
        });

        reg.postJson('/api/scan', async ({ res, body }) => {
            const sys = await ensureSystemInfo();
            if (!guardNodeRuntime(res, sys)) return;
            const report = await svc.scanSillyTavern(body.stPath, sys, body.userHandle || '');
            logger.logScan(report);
            if (!report.ok) {
                return sendJson(res, 400, report);
            }
            const backups = svc.listBackups(report.stPath);
            const permanentBackups = svc.listPermanentBackups(report.stPath);
            return sendJson(res, 200, { ...report, backups, permanentBackups, logFileName: logger.fileName });
        });

        reg.postJson(
            '/api/apply',
            { required: ['stPath'], requiredArrays: ['selectedIds'], missingError: 'Thiếu stPath hoặc danh sách mục cần tối ưu.' },
            async ({ res, body }) => withMutationLock(res, 'Áp dụng tối ưu', async () => {
                const sys = await ensureSystemInfo();
                if (!guardNodeRuntime(res, sys)) return;
                if (!(await guardStNotRunning(res, body, 'áp dụng tối ưu'))) return;
                const mergedOptions = {
                    isAndroid: Boolean(sys.isAndroid),
                    platform: sys.platform,
                    totalRamGB: sys.ram?.totalGB,
                    ...(body.options || {}),
                };
                const applyRes = await svc.applyOptimizations(
                    body.stPath,
                    body.userHandle || 'default-user',
                    body.selectedIds,
                    mergedOptions,
                );
                if (!applyRes.ok) {
                    logger.logApply(body.stPath, body.userHandle || 'default-user', body.selectedIds, mergedOptions, applyRes, null);
                    return sendJson(res, 400, applyRes);
                }
                const tail = await finalizeMutationScan(body.stPath, sys, body.userHandle);
                logger.logApply(body.stPath, body.userHandle || 'default-user', body.selectedIds, mergedOptions, applyRes, tail.rawUpdatedScan);
                return sendJson(res, 200, {
                    ...applyRes,
                    updatedScan: tail.updatedScan,
                    backups: tail.backups,
                    permanentBackups: svc.listPermanentBackups(body.stPath),
                    logFileName: tail.logFileName,
                    logFilePath: logger.filePath,
                });
            }),
        );

        reg.postJson(
            '/api/clean-reinstall',
            { required: ['stPath'], missingError: 'Thiếu stPath.' },
            async ({ res, body }) => withMutationLock(res, 'Cài lại sạch từ gốc ST', async () => {
                const sys = await ensureSystemInfo();
                if (!guardNodeRuntime(res, sys)) return;
                if (!(await guardStNotRunning(res, body, 'cài lại sạch từ gốc ST'))) return;
                const mergedOptions = {
                    isAndroid: Boolean(sys.isAndroid),
                    platform: sys.platform,
                    ...(body.options || {}),
                    ...(Array.isArray(body.selectedIds) && body.selectedIds.length ? { selectedIds: body.selectedIds } : {}),
                };
                const applyRes = await svc.cleanReinstallOptimizations(
                    body.stPath,
                    body.userHandle || 'default-user',
                    mergedOptions,
                );
                if (!applyRes.ok) {
                    logger.logApply(body.stPath, body.userHandle || 'default-user', body.selectedIds || [], mergedOptions, applyRes, null);
                    return sendJson(res, 400, applyRes);
                }
                const tail = await finalizeMutationScan(body.stPath, sys, body.userHandle);
                logger.logApply(body.stPath, body.userHandle || 'default-user', body.selectedIds || [], mergedOptions, applyRes, tail.rawUpdatedScan);
                return sendJson(res, 200, {
                    ...applyRes,
                    updatedScan: tail.updatedScan,
                    backups: tail.backups,
                    permanentBackups: svc.listPermanentBackups(body.stPath),
                    logFileName: tail.logFileName,
                    logFilePath: logger.filePath,
                });
            }),
        );

        reg.get('/api/backups', async (_req, res, urlObj) => {
            const stPath = urlObj.searchParams.get('stPath') || '';
            if (!stPath) return sendJson(res, 400, { ok: false, error: 'Thiếu stPath' });
            return sendJson(res, 200, {
                ok: true,
                backups: svc.listBackups(stPath),
                permanentBackups: svc.listPermanentBackups(stPath),
            });
        });

        reg.postJson(
            '/api/restore',
            { required: ['stPath', 'backupId'], missingError: 'Thiếu stPath hoặc backupId.' },
            async ({ res, body }) => withMutationLock(res, 'Khôi phục bản sao lưu', async () => {
                if (!(await guardStNotRunning(res, body, 'khôi phục bản sao lưu'))) return;
                const restoreRes = svc.restoreBackup(body.stPath, body.backupId);
                logger.logRestore(body.stPath, body.backupId, restoreRes);
                const sys = await ensureSystemInfo();
                await sendMutationOutcome(res, restoreRes, {
                    stPath: body.stPath,
                    sys,
                    userHandle: body.userHandle,
                    includePermanentBackups: true,
                });
            }),
        );

        reg.get('/api/permanent-backups', async (_req, res, urlObj) => {
            const stPath = urlObj.searchParams.get('stPath') || '';
            if (!stPath) return sendJson(res, 400, { ok: false, error: 'Thiếu stPath' });
            return sendJson(res, 200, { ok: true, permanentBackups: svc.listPermanentBackups(stPath) });
        });

        reg.postJson(
            '/api/permanent-backups/create',
            { required: ['stPath'], missingError: 'Thiếu stPath' },
            async ({ res, body }) => withMutationLock(res, 'Tạo Backup Vĩnh Viễn', async () => {
                const created = svc.createPermanentBackup(body.stPath, {
                    userHandle: body.userHandle || 'default-user',
                    source: 'optimizer-manual',
                    force: Boolean(body.force),
                    ...(body.maxMB !== undefined ? { maxMB: body.maxMB } : {}),
                    ...(body.maxCount !== undefined ? { maxCount: body.maxCount } : {}),
                });
                return sendJson(res, created.ok ? 200 : 400, {
                    ...created,
                    permanentBackups: svc.listPermanentBackups(body.stPath),
                });
            }),
        );

        reg.postJson(
            '/api/permanent-backups/restore',
            { required: ['stPath', 'backupId'], missingError: 'Thiếu stPath hoặc backupId.' },
            async ({ res, body }) => withMutationLock(res, 'Khôi phục Backup Vĩnh Viễn', async () => {
                if (!(await guardStNotRunning(res, body, 'khôi phục Backup Vĩnh Viễn'))) return;
                const rr = svc.restorePermanentBackup(body.stPath, body.backupId, {
                    isStRunning: false,
                    forceWhenRunning: Boolean(body.forceWhenRunning),
                });
                const sys = await ensureSystemInfo();
                const tail = await finalizeMutationScan(body.stPath, sys, body.userHandle);
                return sendJson(res, rr.ok ? 200 : 400, {
                    ...rr,
                    updatedScan: tail.updatedScan,
                    permanentBackups: svc.listPermanentBackups(body.stPath),
                });
            }),
        );

        reg.postJson(
            '/api/permanent-backups/delete',
            { required: ['stPath', 'backupId'], missingError: 'Thiếu stPath hoặc backupId.' },
            async ({ res, body }) => withMutationLock(res, 'Xóa Backup Vĩnh Viễn', async () => {
                const dr = svc.deletePermanentBackup(body.stPath, body.backupId, { userConfirmed: body.confirm === true });
                return sendJson(res, dr.ok ? 200 : 400, {
                    ...dr,
                    permanentBackups: svc.listPermanentBackups(body.stPath),
                });
            }),
        );

        reg.get('/api/logs', async (_req, res, urlObj) => {
            const requested = urlObj.searchParams.get('file') || logger.fileName;
            const fileObj = logger.readLogFile(requested);
            const content = fileObj ? fileObj.content : logger.getFullText();
            return sendJson(res, 200, {
                ok: true,
                currentFile: logger.fileName,
                selectedFile: fileObj ? fileObj.fileName : logger.fileName,
                logsDir: logger.logsDir,
                files: logger.listLogFiles(),
                content,
            });
        });

        reg.get('/api/logs/download', async (_req, res, urlObj) => {
            const requested = urlObj.searchParams.get('file') || logger.fileName;
            const fileObj = logger.readLogFile(requested);
            const content = fileObj ? fileObj.content : logger.getFullText();
            const downloadName = (fileObj ? fileObj.fileName : logger.fileName) || 'st-lagfix.log';
            const buf = Buffer.from(content, 'utf8');
            res.writeHead(200, {
                'Content-Type': 'text/plain; charset=utf-8',
                'Content-Disposition': `attachment; filename="${downloadName}"`,
                'Content-Length': buf.length,
                'Cache-Control': 'no-store',
            });
            return res.end(buf);
        });

        reg.post('/api/install-bun', async (_req, res) => withMutationLock(res, 'Cài đặt Bun', async () => {
            logger.info('BUN_INSTALL', 'Người dùng yêu cầu cài đặt Bun tự động...');
            const installRes = await svc.installBun();
            logger.logBunInstall(installRes);
            const system = await ensureSystemInfo(true);
            return sendJson(res, installRes.ok ? 200 : 400, {
                ...installRes,
                system,
                logFileName: logger.fileName,
            });
        }));

        reg.postJson(
            '/api/save-server-ram',
            { required: ['stPath'], missingError: 'Hãy chọn và quét thư mục SillyTavern trước.' },
            async ({ res, body }) => withMutationLock(res, 'Lưu Trần RAM Server', async () => {
                if (!(await guardStNotRunning(res, body, 'lưu Trần RAM Server'))) return;
                const sys = await ensureSystemInfo();
                const preScan = await svc.scanSillyTavern(body.stPath, sys, body.userHandle || '');
                const rec = preScan.ok ? preScan.recommendations : null;
                const { clampedRamMB, wasClamped, maxSafeMB } = clampServerRamMB(body.v8MaxOldSpaceMB, rec, 4096);
                const targetIds = ['create_start_fast', 'config_cache_backups'];
                const stRootAbs = path.resolve(body.stPath);
                const hasBunLauncher = sys.platform === 'win32'
                    ? svc.existsSync(path.join(stRootAbs, 'Start-Bun.bat'))
                    : (svc.existsSync(path.join(stRootAbs, 'start-bun.sh')) || svc.existsSync(path.join(stRootAbs, 'Start-Bun.command')));
                if (!sys.isAndroid && hasBunLauncher) {
                    targetIds.push('opt_create_start_bun');
                }
                const mergedOptions = {
                    isAndroid: Boolean(sys.isAndroid),
                    platform: sys.platform,
                    totalRamGB: sys.ram?.totalGB,
                    memoryCacheCapacity: body.memoryCacheCapacity || rec?.memoryCacheCapacity || '1gb',
                    v8MaxOldSpaceMB: clampedRamMB,
                    forceUpdateLauncher: true,
                    uvThreadpoolSize: rec?.uvThreadpoolSize || 8,
                };
                const applyRes = await svc.applyOptimizations(body.stPath, body.userHandle || 'default-user', targetIds, mergedOptions);
                const { tail } = await sendMutationOutcome(res, applyRes, {
                    stPath: body.stPath,
                    sys,
                    userHandle: body.userHandle,
                    extra: { clampedRamMB, wasClamped, maxSafeMB },
                });
                logger.logApply(body.stPath, body.userHandle || 'default-user', targetIds, mergedOptions, applyRes, tail.rawUpdatedScan);
            }),
        );

        reg.postJson(
            '/api/create-bun-launcher',
            { required: ['stPath'], missingError: 'Hãy chọn và quét thư mục SillyTavern trước.' },
            async ({ res, body }) => withMutationLock(res, 'Tạo launcher Bun', async () => {
                const sys = await ensureSystemInfo();
                const preScan = await svc.scanSillyTavern(body.stPath, sys, body.userHandle || '');
                const rec = preScan.ok ? preScan.recommendations : svc.computeRecommendations(sys, { stPath: body.stPath });
                const requested = body.v8MaxOldSpaceMB || preScan.currentServerRamMB;
                const { clampedRamMB } = clampServerRamMB(requested, rec, 4096);
                const bunOpts = {
                    isAndroid: Boolean(sys.isAndroid),
                    platform: sys.platform,
                    uvThreadpoolSize: rec.uvThreadpoolSize,
                    v8MaxOldSpaceMB: clampedRamMB,
                    forceUpdateLauncher: true,
                };
                const applyRes = await svc.applyOptimizations(
                    body.stPath,
                    body.userHandle || 'default-user',
                    ['opt_create_start_bun'],
                    bunOpts,
                );
                const { tail } = await sendMutationOutcome(res, applyRes, {
                    stPath: body.stPath,
                    sys,
                    userHandle: body.userHandle,
                    extra: { clampedRamMB },
                });
                logger.logApply(body.stPath, body.userHandle || 'default-user', ['opt_create_start_bun'], bunOpts, applyRes, tail.rawUpdatedScan);
            }),
        );

        reg.postJson(
            '/api/ultra-lite',
            { required: ['stPath'], missingError: 'Hãy chọn và quét thư mục SillyTavern trước.' },
            async ({ res, body }) => withMutationLock(res, 'Bật/tắt Chế Độ Siêu Đơn Giản', async () => {
                if (!(await guardStNotRunning(res, body, 'bật/tắt Chế Độ Siêu Đơn Giản'))) return;
                const sys = await ensureSystemInfo();
                const preScan = await svc.scanSillyTavern(body.stPath, sys, body.userHandle || '');
                const rec = preScan.ok ? preScan.recommendations : svc.computeRecommendations(sys, { stPath: body.stPath });
                const resUl = await svc.toggleUltraLiteMode(
                    body.stPath,
                    body.userHandle || 'default-user',
                    Boolean(body.enabled),
                    {
                        isAndroid: Boolean(sys.isAndroid),
                        platform: sys.platform,
                        ultraLiteRamMB: rec.ultraLiteRamMB,
                        ultraLiteCache: rec.ultraLiteCache,
                        currentServerRamMB: preScan.ok ? preScan.currentServerRamMB : null,
                        normalServerRamMB: rec.v8MaxOldSpaceMB,
                        normalMemoryCache: rec.memoryCacheCapacity,
                        normalThumbnailQuality: rec.thumbnailQuality,
                        normalUvThreads: rec.uvThreadpoolSize,
                    },
                );
                logger.info('ULTRA_LITE', `Toggle (${body.stPath}, enabled=${Boolean(body.enabled)}): ok=${resUl.ok} | ${resUl.message || resUl.error}`);
                await sendMutationOutcome(res, resUl, {
                    stPath: body.stPath,
                    sys,
                    userHandle: body.userHandle,
                });
            }),
        );

        reg.post('/api/shutdown', async (_req, res) => {
            logger.info('SERVER', 'Người dùng đã chọn tắt công cụ.');
            sendJson(res, 200, { ok: true, message: 'Đang tắt ST-LagFix Optimizer...' });
            if (typeof svc.onShutdown === 'function') {
                svc.onShutdown();
            }
        });
    }

    function registerChatAndRadarRoutes(reg) {
        reg.post('/api/chat-clean/browse', async (_req, res) => {
            const selectedPath = await svc.browseJsonlWindowsFile();
            return sendJson(res, 200, { ok: true, path: selectedPath });
        });

        reg.postJson(
            '/api/chat-clean/inspect',
            { required: ['filePath'], missingError: 'Vui lòng chọn hoặc dán đường dẫn file .jsonl.' },
            async ({ res, body }) => {
                const resInsp = await svc.inspectChatJsonl(body.filePath, {
                    keepRecent: Number(body.keepRecent) || 20,
                    keepLine0Tmn: body.keepLine0Tmn !== false,
                    stPath: body.stPath || '',
                    userHandle: body.userHandle || 'default-user',
                    allowOutsideWorkspace: body.allowOutsideWorkspace === true,
                });
                logger.info('CHAT_INSPECT', `Inspect (${body.filePath}): ok=${resInsp.ok}${resInsp.ok ? ` | ${resInsp.sizeMB} MB (${resInsp.totalMessages} tin) -> est smart=${resInsp.estimatedSmartMB} MB` : ` | ${resInsp.error}`}`);
                return sendJson(res, resInsp.ok ? 200 : 400, { ...resInsp, logFileName: logger.fileName });
            },
        );

        reg.postJson(
            '/api/chat-clean/run',
            { required: ['filePath'], missingError: 'Vui lòng chọn hoặc dán đường dẫn file .jsonl.' },
            async ({ res, body }) => withMutationLock(res, 'Làm nhẹ file save chat', async () => {
                if (!(await guardStNotRunning(res, body, 'làm nhẹ file save chat'))) return;
                const resClean = await svc.cleanChatJsonl(body.filePath, {
                    mode: body.mode === 'lossless' ? 'lossless' : 'smart',
                    keepRecent: Number(body.keepRecent) || 20,
                    keepLine0Tmn: body.keepLine0Tmn !== false,
                    stPath: body.stPath || '',
                    userHandle: body.userHandle || 'default-user',
                    allowOutsideWorkspace: body.allowOutsideWorkspace === true,
                });
                logger.info('CHAT_CLEAN', `Clean (${body.filePath}, mode=${body.mode || 'smart'}, keepTmn=${body.keepLine0Tmn !== false}): ok=${resClean.ok}${resClean.ok ? ` | ${resClean.beforeMB} MB -> ${resClean.afterMB} MB (-${resClean.savedPct}%)` : ` | ${resClean.error}`}`);
                return sendJson(res, resClean.ok ? 200 : 400, { ...resClean, logFileName: logger.fileName });
            }),
        );

        reg.postJson(
            '/api/chat-clean/repair-format',
            { required: ['filePath'], missingError: 'Vui lòng chọn hoặc dán đường dẫn file .jsonl.' },
            async ({ res, body }) => withMutationLock(res, 'Sửa định dạng file save chat', async () => {
                if (!(await guardStNotRunning(res, body, 'sửa định dạng file save chat'))) return;
                const resRepair = await svc.repairChatJsonlFormat(body.filePath, {
                    inPlace: body.inPlace === true,
                    stPath: body.stPath || '',
                    userHandle: body.userHandle || 'default-user',
                    allowOutsideWorkspace: body.allowOutsideWorkspace === true,
                });
                logger.info('CHAT_REPAIR_FORMAT', `Repair (${body.filePath}, inPlace=${body.inPlace === true}): ok=${resRepair.ok}${resRepair.ok ? ` | valid=${resRepair.validMessages} | issues=${resRepair.repairedIssues?.length || 0} | corrupt=${resRepair.corruptLinesCount || 0}` : ` | ${resRepair.error}`}`);
                return sendJson(res, resRepair.ok ? 200 : 400, { ...resRepair, logFileName: logger.fileName });
            }),
        );

        reg.postJson(
            '/api/chat-clean/characters',
            { required: ['stPath'], missingError: 'Thiếu đường dẫn SillyTavern.', extraErrorPayload: { characters: [] } },
            async ({ res, body }) => {
                const resChars = svc.listCharactersForLocalImport(body.stPath, body.userHandle || 'default-user');
                return sendJson(res, resChars.ok ? 200 : 400, resChars);
            },
        );

        reg.postJson(
            '/api/chat-clean/import-local',
            { required: ['filePath', 'stPath', 'charDirName'], missingError: 'Thiếu đường dẫn file .jsonl, thư mục SillyTavern hoặc tên thẻ nhân vật.' },
            async ({ res, body }) => withMutationLock(res, 'Nhập save chat qua Local', async () => {
                if (!(await guardStNotRunning(res, body, 'nhập save chat qua Local'))) return;
                const resImp = await svc.importChatLocal(
                    body.filePath,
                    body.stPath,
                    body.userHandle || 'default-user',
                    body.charDirName,
                    {
                        mode: body.mode || 'smart',
                        keepRecent: Number(body.keepRecent) || 20,
                        keepLine0Tmn: body.keepLine0Tmn !== false,
                    },
                );
                logger.info('CHAT_IMPORT_LOCAL', `ImportLocal (${body.filePath} -> ${body.charDirName}, mode=${body.mode || 'smart'}): ok=${resImp.ok}${resImp.ok ? ` | ${resImp.beforeMB} MB -> ${resImp.afterMB} MB` : ` | ${resImp.error}`}`);
                return sendJson(res, resImp.ok ? 200 : 400, { ...resImp, logFileName: logger.fileName });
            }),
        );

        reg.postJson('/api/chat-clean/scan-foreign-meta', async ({ res, body }) => {
            const resScan = await svc.scanForeignChatMetadata(body.stPath, body.userHandle || 'default-user');
            logger.info('CHAT_SCAN_FOREIGN_META', `Scan (${body.userHandle || 'default-user'}): ok=${resScan.ok} | scanned=${resScan.scannedFiles || 0} | affected=${(resScan.affectedFiles || []).length} | totalForeignMB=${resScan.totalForeignMB || 0}`);
            return sendJson(res, resScan.ok ? 200 : 400, { ...resScan, logFileName: logger.fileName });
        });

        reg.postJson('/api/chat-clean/clean-foreign-meta', async ({ res, body }) => withMutationLock(res, 'Dọn khóa ngoại lai trong file save', async () => {
            if (!(await guardStNotRunning(res, body, 'dọn khóa ngoại lai trong file save'))) return;
            const resClean = await svc.cleanForeignChatMetadata(body.filePath, body.keysToRemove || [], {
                stPath: body.stPath || '',
                userHandle: body.userHandle || 'default-user',
                allowOutsideWorkspace: body.allowOutsideWorkspace === true,
            });
            logger.info('CHAT_CLEAN_FOREIGN_META', `Clean (${body.filePath}): ok=${resClean.ok}${resClean.ok ? ` | ${resClean.beforeMB} MB -> ${resClean.afterMB} MB | removed=${(resClean.removedKeys || []).length} | backup=${resClean.backupPath}` : ` | ${resClean.error}`}`);
            return sendJson(res, resClean.ok ? 200 : 400, { ...resClean, logFileName: logger.fileName });
        }));

        reg.postJson('/api/heavy-radar', async ({ res, body }) => {
            const resRadar = await svc.scanHeavyCulprits(body.stPath, body.userHandle || 'default-user');
            logger.info('HEAVY_RADAR', `Scan (${body.userHandle || 'default-user'}): ok=${resRadar.ok} | culprits=${(resRadar.culprits || []).length}`);
            return sendJson(res, resRadar.ok ? 200 : 400, { ...resRadar, logFileName: logger.fileName });
        });

        reg.postJson(
            '/api/profiler/install',
            { required: ['stPath'], missingError: 'Hãy chọn thư mục SillyTavern trước.' },
            async ({ res, body }) => withMutationLock(res, 'Cài ST-SpeedBoost & LagLog', async () => {
                const resInst = await svc.installLagProfiler(body.stPath);
                logger.info('LAG_PROFILER', `Install (${body.stPath}): ok=${resInst.ok} | ${resInst.message || resInst.error}`);
                const sys = await ensureSystemInfo();
                await sendMutationOutcome(res, resInst, {
                    stPath: body.stPath,
                    sys,
                    userHandle: body.userHandle,
                    includeBackups: false,
                });
            }),
        );

        reg.postJson(
            '/api/profiler/remove',
            { required: ['stPath'], missingError: 'Hãy chọn thư mục SillyTavern trước.' },
            async ({ res, body }) => withMutationLock(res, 'Gỡ ST-SpeedBoost & LagLog', async () => {
                const resRem = svc.removeLagProfiler(body.stPath);
                logger.info('LAG_PROFILER', `Remove (${body.stPath}): ok=${resRem.ok} | ${resRem.message || resRem.error}`);
                const sys = await ensureSystemInfo();
                await sendMutationOutcome(res, resRem, {
                    stPath: body.stPath,
                    sys,
                    userHandle: body.userHandle,
                    includeBackups: false,
                });
            }),
        );
    }

    function registerBrowserAndDiagnosticRoutes(reg) {
        reg.get('/api/browser-audit', async (_req, res) => {
            const sys = await ensureSystemInfo();
            const audit = await svc.auditBrowserEnvironment(sys, appRootDir);
            return sendJson(res, 200, audit);
        });

        reg.postJson('/api/browser/classify', async ({ res, body }) => {
            const sys = await ensureSystemInfo();
            const effectiveAudit = body.audit !== undefined
                ? body.audit
                : await svc.auditBrowserEnvironment(sys, appRootDir);
            const classification = svc.classifyLiveBrowserProbe(body.probe || {}, sys, effectiveAudit);
            return sendJson(res, 200, { ...classification, audit: effectiveAudit });
        });

        reg.postJson(
            '/api/browser/analyze-gpu-log',
            { maxBytes: 4 * 1024 * 1024 },
            async ({ res, body }) => {
                const report = svc.analyzeGpuLog(body.rawText || '');
                logger.info('BROWSER_GPU_LOG', `Analyzed GPU log (${String(body.rawText || '').length} chars): findings=${report.findings?.length || 0}`);
                return sendJson(res, report.ok ? 200 : 400, report);
            },
        );

        reg.postJson('/api/browser/gpu-preference', async ({ res, body }) => {
            const resPref = await svc.applyBrowserGpuPreference({
                exePath: body.exePath,
                browserName: body.browserName || '',
                preference: body.preference ?? 2,
                appRootDir,
            });
            logger.info('BROWSER_GPU_PREF', `Apply (${body.exePath}): ok=${resPref.ok}${resPref.ok ? ` | ${resPref.newValue} (backup=${resPref.backupId})` : ` | ${resPref.error}`}`);
            const sys = await ensureSystemInfo();
            const audit = await svc.auditBrowserEnvironment(sys, appRootDir);
            return sendJson(res, resPref.ok ? 200 : 400, { ...resPref, audit });
        });

        reg.postJson('/api/browser/gpu-preference/rollback', async ({ res, body }) => {
            const resRb = await svc.rollbackBrowserGpuPreference({
                backupId: body.backupId,
                appRootDir,
            });
            logger.info('BROWSER_GPU_PREF', `Rollback (${body.backupId}): ok=${resRb.ok}${resRb.ok ? ` | restoredExisted=${resRb.restoredExisted}` : ` | ${resRb.error}`}`);
            const sys = await ensureSystemInfo();
            const audit = await svc.auditBrowserEnvironment(sys, appRootDir);
            return sendJson(res, resRb.ok ? 200 : 400, { ...resRb, audit });
        });

        reg.postJson('/api/browser/create-shortcut', async ({ res, body }) => {
            const sys = await ensureSystemInfo();
            const resSc = svc.createSmoothBrowserShortcut({
                stPath: body.stPath,
                browserExe: body.browserExe || '',
                port: Number(body.port) || 8000,
                flags: Array.isArray(body.flags) ? body.flags : [],
                isolatedProfile: body.isolatedProfile !== false,
                platform: sys.isAndroid ? 'android' : sys.platform,
            });
            logger.info('BROWSER_SHORTCUT', `Create (${body.stPath}): ok=${resSc.ok}${resSc.ok ? ` | ${resSc.fileName} flags=[${resSc.appliedFlags.join(' ')}]` : ` | ${resSc.error}`}`);
            return sendJson(res, resSc.ok ? 200 : 400, resSc);
        });

        reg.postJson(
            '/api/preflight',
            { required: ['stPath'], missingError: 'Thiếu đường dẫn SillyTavern.' },
            async ({ res, body }) => {
                const sys = await ensureSystemInfo();
                const preRes = await svc.runDryRunPreflight(body.stPath, body.userHandle || '', body.selectedIds || [], {
                    ...(body.options || {}),
                    isAndroid: sys.isAndroid,
                    platform: sys.platform,
                });
                logger.info('PREFLIGHT', `Dry-run (${body.stPath}): status=${preRes.status} ready=${preRes.summary?.ready ?? 0}`);
                return sendJson(res, preRes.error ? 400 : 200, preRes);
            },
        );

        reg.postJson(
            '/api/recover-git-conflicts',
            { required: ['stPath'], missingError: 'Thiếu đường dẫn SillyTavern.' },
            async ({ res, body }) => withMutationLock(res, 'Cứu xung đột Git', async () => {
                if (!(await guardStNotRunning(res, body, 'cứu xung đột Git'))) return;
                const sys = await ensureSystemInfo();
                const mergedOptions = {
                    ...(body.options || {}),
                    isAndroid: sys.isAndroid,
                    platform: sys.platform,
                };
                const recRes = await svc.recoverGitConflictsAndReapply(body.stPath, body.userHandle || '', mergedOptions);
                logger.info('GIT_RECOVER', `Recover conflicts (${body.stPath}): ok=${recRes.ok} files=${recRes.recoveredFiles?.length ?? 0}`);
                const tail = await finalizeMutationScan(body.stPath, sys, body.userHandle);
                return sendJson(res, recRes.ok ? 200 : 400, {
                    ...recRes,
                    updatedScan: tail.updatedScan,
                    backups: tail.backups,
                    permanentBackups: svc.listPermanentBackups(body.stPath),
                });
            }),
        );

        reg.postJson(
            '/api/safe-update-st',
            { required: ['stPath'], missingError: 'Thiếu đường dẫn SillyTavern.' },
            async ({ res, body }) => withMutationLock(res, 'Cập nhật SillyTavern an toàn', async () => {
                if (!(await guardStNotRunning(res, body, 'cập nhật SillyTavern an toàn'))) return;
                const sys = await ensureSystemInfo();
                const mergedOptions = {
                    ...(body.options || {}),
                    isAndroid: sys.isAndroid,
                    platform: sys.platform,
                };
                const updRes = await svc.runSafeStUpdate(body.stPath, body.userHandle || '', mergedOptions);
                logger.info('SAFE_ST_UPDATE', `Safe update (${body.stPath}): ok=${updRes.ok} ${updRes.beforeVersion || '?'} -> ${updRes.afterVersion || '?'} stage=${updRes.stage || 'done'}`);
                const tail = await finalizeMutationScan(body.stPath, sys, body.userHandle);
                return sendJson(res, updRes.ok ? 200 : 400, {
                    ...updRes,
                    updatedScan: tail.updatedScan,
                    backups: tail.backups,
                    permanentBackups: svc.listPermanentBackups(body.stPath),
                });
            }),
        );

        reg.postJson(
            '/api/save-safety-audit',
            { required: ['stPath'], missingError: 'Thiếu đường dẫn SillyTavern.' },
            async ({ res, body }) => {
                const auditRes = await svc.runSaveSafetyAudit(body.stPath, body.userHandle || 'default-user');
                logger.info('SAVE_AUDIT', `Save safety (${body.stPath}): status=${auditRes.status} passed=${auditRes.passedCount}/${auditRes.totalCount}`);
                return sendJson(res, 200, auditRes);
            },
        );

        reg.postJson(
            '/api/telemetry/summary',
            { required: ['stPath'], missingError: 'Thiếu đường dẫn SillyTavern.' },
            async ({ res, body }) => {
                return sendJson(res, 200, svc.readTelemetrySummary(body.stPath));
            },
        );

        reg.postJson(
            '/api/telemetry/mark-baseline',
            { required: ['stPath'], missingError: 'Thiếu đường dẫn SillyTavern.' },
            async ({ res, body }) => {
                const mode = body.mode === 'clear' ? 'clear' : 'latest';
                return sendJson(res, 200, svc.markTelemetryBaseline(body.stPath, mode));
            },
        );

        reg.post('/api/logs/open-folder', async (_req, res) => {
            const opened = logger.openLogsFolder();
            return sendJson(res, 200, { ok: opened, logsDir: logger.logsDir });
        });
    }

    function registerLanRoutes(reg) {
        reg.postJson(
            '/api/lan/status',
            { required: ['stPath'], missingError: 'Thiếu đường dẫn SillyTavern.' },
            async ({ res, body }) => {
                const hostOpts = await resolveLanHostOpts();
                const status = await svc.inspectLanSetup(body.stPath, hostOpts);
                if (!status?.ok) {
                    return sendJson(res, 400, { ok: false, error: status?.error || 'Không tìm thấy thư mục SillyTavern.' });
                }
                return sendJson(res, 200, { ok: true, ...status });
            },
        );

        reg.postJson(
            '/api/lan/apply',
            { required: ['stPath'], missingError: 'Thiếu đường dẫn SillyTavern.' },
            async ({ res, body }) => withMutationLock(res, 'cập nhật cấu hình LAN', async () => {
                const hostOpts = await resolveLanHostOpts();
                const applyRes = await svc.applyLanSetup(body.stPath, body.userHandle || 'default-user', {
                    listen: body.listen,
                    whitelistMode: body.whitelistMode,
                    addWhitelistEntries: body.addWhitelistEntries,
                    removeWhitelistEntries: body.removeWhitelistEntries,
                    basicAuthMode: body.basicAuthMode,
                    basicAuthUsername: body.basicAuthUsername,
                    basicAuthPassword: body.basicAuthPassword,
                    ...hostOpts,
                });
                logger.info(
                    'LAN_APPLY',
                    `Apply (${body.stPath}): ok=${Boolean(applyRes?.ok)} changed=${Boolean(applyRes?.changed)}${applyRes?.backupId ? ` backup=${applyRes.backupId}` : ''}${applyRes?.error ? ` | ${applyRes.error}` : ''}`,
                );
                return sendJson(res, applyRes?.ok ? 200 : 400, applyRes);
            }),
        );

        reg.postJson(
            '/api/lan/firewall',
            { required: ['port', 'action'], missingError: 'Thiếu cổng hoặc hành động Firewall.' },
            async ({ res, body }) => withMutationLock(res, 'cấu hình Windows Firewall', async () => {
                const rawPort = body.port;
                const port = typeof rawPort === 'number'
                    ? rawPort
                    : (typeof rawPort === 'string' && /^\d+$/.test(rawPort.trim()) ? Number(rawPort.trim()) : NaN);
                if (!Number.isInteger(port) || port < 1024 || port > 65535) {
                    return sendJson(res, 400, {
                        ok: false,
                        error: 'Cổng TCP không hợp lệ (chỉ chấp nhận số nguyên từ 1024 đến 65535).',
                    });
                }
                const action = body.action;
                if (action !== 'add' && action !== 'remove') {
                    return sendJson(res, 400, {
                        ok: false,
                        error: 'Hành động Firewall không hợp lệ (chỉ chấp nhận add hoặc remove).',
                    });
                }
                const fwRes = await svc.applyWindowsFirewallRule(port, action);
                logger.info(
                    'LAN_FIREWALL',
                    `Firewall (${action} port=${port}): ok=${Boolean(fwRes?.ok)}${fwRes?.cancelled ? ' (cancelled)' : ''}${fwRes?.error ? ` | ${fwRes.error}` : ''}`,
                );
                return sendJson(res, fwRes?.ok ? 200 : 400, fwRes);
            }),
        );
    }

    const registrar = createRouteRegistrar();
    registerCoreAndBackupRoutes(registrar);
    registerChatAndRadarRoutes(registrar);
    registerBrowserAndDiagnosticRoutes(registrar);
    registerLanRoutes(registrar);
    const routes = registrar.toMap();

    const LOOPBACK_HOST_RE = /^(?:127\.0\.0\.1|localhost|\[::1\])(?::(\d{1,5}))?$/i;

    function isAllowedLocalRequest(req, httpMethod) {
        const headers = req.headers || {};
        const hostHeader = headers.host;
        let expectedPort = '';
        if (hostHeader !== undefined) {
            const hostMatch = LOOPBACK_HOST_RE.exec(String(hostHeader).trim());
            if (!hostMatch) return { ok: false, error: 'Blocked non-local Host header' };
            expectedPort = hostMatch[1] || '80';
        }

        if (httpMethod !== 'GET' && httpMethod !== 'HEAD') {
            const secFetchSite = headers['sec-fetch-site'];
            if (secFetchSite !== undefined) {
                const site = String(secFetchSite).toLowerCase().trim();
                if (site && site !== 'same-origin' && site !== 'none') {
                    return { ok: false, error: 'Blocked cross-site request' };
                }
            }
            const origin = headers.origin;
            if (origin !== undefined) {
                try {
                    const originUrl = new URL(String(origin));
                    const isLocalOrigin = originUrl.protocol === 'http:' && LOOPBACK_HOST_RE.test(originUrl.host);
                    const originPort = originUrl.port || '80';
                    if (!isLocalOrigin || (expectedPort && originPort !== expectedPort)) {
                        return { ok: false, error: 'Blocked cross-origin request' };
                    }
                } catch {
                    return { ok: false, error: 'Blocked invalid Origin header' };
                }
            }
            if ((origin !== undefined || secFetchSite !== undefined) && headers['x-st-optimizer-request'] !== '1') {
                return { ok: false, error: 'Missing required local request header' };
            }
        }
        return { ok: true };
    }

    async function handleRequest(req, res) {
        try {
            const urlObj = new URL(req.url || '/', 'http://127.0.0.1');
            const pathname = urlObj.pathname;
            const httpMethod = String(req.method || 'GET').toUpperCase();

            const guard = isAllowedLocalRequest(req, httpMethod);
            if (!guard.ok) {
                return sendJson(res, 403, { ok: false, error: guard.error });
            }

            if (httpMethod === 'GET' && pathname.startsWith('/js/')) {
                return serveStaticJs(pathname, res);
            }
            if (httpMethod === 'GET' && pathname.startsWith('/css/')) {
                return serveStaticCss(pathname, res);
            }

            const handler = routes.get(`${httpMethod} ${pathname}`);
            if (handler) {
                return await handler(req, res, urlObj);
            }

            return sendJson(res, 404, { ok: false, error: 'Not found' });
        } catch (err) {
            logger.error('HTTP', `Lỗi tại ${req.method} ${req.url}: ${err?.message}`, err);
            return sendJson(res, 500, { ok: false, error: 'Internal server error' });
        }
    }

    return {
        handleRequest,
        ensureSystemInfo,
        routes,
    };
}

/**
 * @param {Record<string, any>} [deps]
 * @returns {import('node:http').Server & { controller: ReturnType<typeof createOptimizerController> }}
 */
export function createOptimizerServer(deps = {}) {
    const controller = createOptimizerController(deps);
    const server = /** @type {import('node:http').Server & { controller: ReturnType<typeof createOptimizerController> }} */ (http.createServer((req, res) => {
        controller.handleRequest(req, res);
    }));
    server.controller = controller;
    return server;
}

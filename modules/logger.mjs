// @ts-check
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const PKG_JSON = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
export const TOOL_VERSION = PKG_JSON.version;

function pad2(n) {
    return String(n).padStart(2, '0');
}

function formatLocalTime(d = new Date()) {
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

function makeFileStamp(d = new Date()) {
    return `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}-${pad2(d.getHours())}${pad2(d.getMinutes())}${pad2(d.getSeconds())}`;
}

/**
 * Extracts tiny safe code-context snippets around known anchors when a file is marked
 * incompatible on a different SillyTavern version — super helpful for updating patches later.
 */
function collectIncompatibleFingerprints(stPath, checks = []) {
    const incompatible = checks.filter(c => c.status === 'incompatible');
    if (!incompatible.length) return [];

    const targetsByCheck = {
        patch_png_simd: [
            { rel: 'src/png/encode.js', needle: 'function encode' },
            { rel: 'src/character-card-parser.js', needle: 'export const read' },
        ],
        patch_worldinfo_perf: [
            { rel: 'public/scripts/world-info.js', needle: 'updateWorldInfoList' },
            { rel: 'public/scripts/world-info.js', needle: 'worldEntryKeyOptionsCache' },
            { rel: 'src/endpoints/worldinfo.js', needle: 'express.Router' },
        ],
        patch_quickreply_list: [
            { rel: 'src/endpoints/quick-replies.js', needle: 'express.Router' },
            { rel: 'public/scripts/extensions/quick-reply/index.js', needle: 'loadSets' },
        ],
        patch_characters_cache: [
            { rel: 'src/endpoints/characters.js', needle: 'readCharacterData' },
            { rel: 'src/endpoints/characters.js', needle: 'processCharacter' },
        ],
        patch_png_workers: [
            { rel: 'src/endpoints/characters.js', needle: "router.post('/all'" },
        ],
        patch_chats_buffer: [
            { rel: 'src/endpoints/chats.js', needle: 'getChatInfo' },
        ],
        patch_tokenizer_cache: [
            { rel: 'src/endpoints/tokenizers.js', needle: '/openai/count' },
        ],
        patch_ram_caches: [
            { rel: 'src/endpoints/worldinfo.js', needle: 'readWorldInfoFile' },
            { rel: 'src/endpoints/settings.js', needle: 'readPresetsFromDirectory' },
        ],
        patch_openai_presets_lazy: [
            { rel: 'src/endpoints/presets.js', needle: 'express.Router' },
            { rel: 'src/endpoints/settings.js', needle: 'openAI_Settings' },
            { rel: 'public/script.js', needle: 'export async function getSettings' },
            { rel: 'public/scripts/openai.js', needle: 'function loadOpenAISettings' },
        ],
        patch_server_misc: [
            { rel: 'src/server-main.js', needle: 'compression' },
            { rel: 'src/middleware/webpack-serve.js', needle: 'runWebpackCompiler' },
            { rel: 'src/util.js', needle: 'getVersion' },
        ],
        patch_macros2_perf: [
            { rel: 'public/scripts/macros/engine/MacroEngine.js', needle: 'evaluateMacros' },
            { rel: 'public/scripts/macros/engine/MacroLexer.js', needle: 'Plaintext' },
            { rel: 'public/scripts/macros/engine/MacroParser.js', needle: 'parseMacro' },
        ],
        patch_frontend_render_perf: [
            { rel: 'public/script.js', needle: 'export async function saveSettings' },
            { rel: 'public/scripts/PromptManager.js', needle: 'makeDraggable' },
            { rel: 'public/scripts/a11y.js', needle: 'applyA11yRules' },
            { rel: 'public/scripts/extensions/regex/engine.js', needle: 'runRegexScript' },
            { rel: 'public/scripts/extensions/regex/index.js', needle: 'loadRegexScripts' },
        ],
        patch_sqlite_index: [
            { rel: 'src/server-main.js', needle: 'st-sqlite-store' },
        ],
        patch_ext_fetch_hooks: [
            { rel: 'public/scripts/extensions/third-party/st-chatu8/index.js', needle: 'Processed globalLore and charLore entries' },
            { rel: 'public/scripts/extensions/third-party/st-chatu8-dna/dna.js', needle: 'st-chatu8-click-trigger-bubble' },
        ],
        patch_v8_wave1_pipeline: [
            { rel: 'public/scripts/world-info.js', needle: 'st-v8-wi-engine.js' },
            { rel: 'src/endpoints/tokenizers.js', needle: 'registerV8TokenBatchRoute' },
            { rel: 'public/scripts/tokenizers.js', needle: 'batchCountOpenAIMessages' },
            { rel: 'public/script.js', needle: 'renderStreamIncremental' },
        ],
        patch_v8_wave2_storage: [
            { rel: 'src/endpoints/chats.js', needle: 'registerV8ChatDeltaRoute' },
            { rel: 'src/endpoints/settings.js', needle: 'registerV8SettingsPatchRoute' },
            { rel: 'public/script.js', needle: 'tryDeltaSaveChat' },
            { rel: 'public/script.js', needle: 'saveSettingsWithDelta' },
        ],
        patch_v8_wave3_boot_ui: [
            { rel: 'src/endpoints/extensions.js', needle: 'registerV8BootRoutes' },
            { rel: 'src/server-main.js', needle: 'registerV8HttpOptimizer' },
            { rel: 'public/scripts/extensions.js', needle: '/api/extensions/st-v8-manifests' },
            { rel: 'public/scripts/filters.js', needle: 'fastSearchWorldInfoUI' },
            { rel: 'public/scripts/world-info.js', needle: 'batchPopulateWorldInfoSelects' },
            { rel: 'public/script.js', needle: 'installChatMediaBlobLru' },
        ],
        patch_v8_wave4_final: [
            { rel: 'public/scripts/extensions.js', needle: 'activateExtensionsParallel' },
            { rel: 'public/scripts/events.js', needle: 'installEventLaneScheduler' },
            { rel: 'public/scripts/world-info.js', needle: 'if (page.length <= 8)' },
            { rel: 'public/script.js', needle: 'installDomQuarantine' },
            { rel: 'public/script.js', needle: 'internChatVariables' },
            { rel: 'src/endpoints/chats.js', needle: 'getChatJsonBufCached' },
        ],
        patch_v9_wave1_foundation: [
            { rel: 'src/endpoints/chats.js', needle: 'sanitizeChatHeaderVariables' },
            { rel: 'src/server-main.js', needle: 'registerV9CdnCacheRoutes' },
            { rel: 'public/script.js', needle: 'installV9FetchShield' },
            { rel: 'public/script.js', needle: 'createChatSwitchGuard' },
        ],
        patch_v9_wave2_boot_dom: [
            { rel: 'src/endpoints/worldinfo.js', needle: 'registerV9WorldInfoPagerRoutes' },
            { rel: 'public/scripts/world-info.js', needle: 'fetchWorldInfoPage' },
            { rel: 'public/scripts/world-info.js', needle: 'markWorldEntryKeyOptionsPending' },
            { rel: 'public/script.js', needle: 'installV9IframeAndVibrantScheduler' },
            { rel: 'public/script.js', needle: 'installV9LazyDom' },
            { rel: 'public/script.js', needle: 'installV9SelectionGuard' },
        ],
        patch_v9_wave3_final: [
            { rel: 'server.js', needle: 'enableV9CompileCache' },
            { rel: 'src/endpoints/chats.js', needle: 'createAsyncChatPrewarmerAndLanZstd' },
            { rel: 'src/endpoints/presets.js', needle: 'st-v9-etags' },
            { rel: 'public/script.js', needle: 'createCharListVirtualController' },
            { rel: 'public/script.js', needle: 'memoizePromptRegexTurn' },
            { rel: 'public/scripts/openai.js', needle: 'installV9PresetMirror' },
        ],
    };

    const out = [];
    for (const chk of incompatible) {
        const list = targetsByCheck[chk.id] || [];
        for (const t of list) {
            const fp = path.join(stPath, t.rel);
            if (!fs.existsSync(fp)) {
                out.push(`[FINGERPRINT ${chk.id}] ${t.rel}: FILE NOT FOUND`);
                continue;
            }
            try {
                const lines = fs.readFileSync(fp, 'utf8').replace(/\r\n/g, '\n').split('\n');
                const idx = lines.findIndex(l => l.includes(t.needle));
                if (idx === -1) {
                    out.push(`[FINGERPRINT ${chk.id}] ${t.rel} (${lines.length} lines): needle "${t.needle}" NOT FOUND`);
                } else {
                    const snippet = lines.slice(Math.max(0, idx - 1), Math.min(lines.length, idx + 12))
                        .map((l, k) => `    ${Math.max(0, idx - 1) + k + 1}: ${l.slice(0, 160)}`)
                        .join('\n');
                    out.push(`[FINGERPRINT ${chk.id}] ${t.rel} (${lines.length} lines, around L${idx + 1}):\n${snippet}`);
                }
            } catch (err) {
                out.push(`[FINGERPRINT ${chk.id}] ${t.rel}: read error (${err.message})`);
            }
        }
    }
    return out;
}

/**
 * Privacy-safe diagnostic session logger.
 * Never logs secrets.json, API keys, or private chat message contents.
 */
export class SessionLogger {
    constructor(toolRootDir) {
        this.logsDir = path.join(toolRootDir, 'logs');
        fs.mkdirSync(this.logsDir, { recursive: true });
        this.fileName = `ST-LagFix-Log-${makeFileStamp()}.log`;
        this.filePath = path.join(this.logsDir, this.fileName);
        this.lines = [];

        this.appendRaw([
            '========================================================================',
            `  ST-LagFix Optimizer v${TOOL_VERSION} — Nhật Ký Chẩn Đoán & Tối Ưu`,
            '  Tác giả: Thiên Ngỗng Phi Tiên',
            `  Thời gian mở tool: ${formatLocalTime()}`,
            `  OS: ${os.platform()} ${os.release()} (${os.arch()}) | Node: ${process.version}`,
            '  (An toàn quyền riêng tư: KHÔNG ghi API key, secrets.json hay nội dung chat)',
            '========================================================================',
            '',
        ].join('\n'));
    }

    appendRaw(text) {
        this.lines.push(text);
        try {
            fs.appendFileSync(this.filePath, text + '\n', 'utf8');
        } catch {}
    }

    info(tag, message) {
        this.appendRaw(`[${formatLocalTime()}] [${tag}] ${message}`);
    }

    /**
     * @param {string} tag
     * @param {string} message
     * @param {Error | null} [err]
     */
    error(tag, message, err = null) {
        const stack = err?.stack ? `\n${err.stack}` : '';
        this.appendRaw(`[${formatLocalTime()}] [ERROR:${tag}] ${message}${stack}`);
    }

    logSystemInfo(sys) {
        if (!sys) return;
        const gpus = (sys.gpus || []).map(g => `${g.name}${g.vramGB ? ` (${g.vramGB} GB VRAM)` : ''}`).join(' | ') || 'N/A';
        const disks = (sys.disks || []).map(d => `${d.drive} [${d.isNVMe ? 'NVMe SSD' : (d.isSSD ? 'SSD' : 'HDD')}] ${d.model} (Free ${d.freeGB}/${d.sizeGB} GB)`).join('; ') || 'N/A';
        const androidLine = sys.isAndroid
            ? `  Device: ${sys.android?.model || 'Android'} | SoC: ${sys.android?.soc || '?'} | Android ${sys.android?.androidVersion || '?'} | Termux: ${sys.android?.isTermux ? 'YES' : 'NO'}`
            : null;
        this.appendRaw([
            `[${formatLocalTime()}] [SYSTEM_INFO]`,
            ...(androidLine ? [androidLine] : []),
            `  CPU   : ${sys.cpu?.model || 'Unknown'} (${sys.cpu?.threads || '?'} threads)`,
            `  RAM   : ${sys.ram?.totalGB || '?'} GB total (${sys.ram?.freeGB || '?'} GB free)`,
            `  GPU   : ${gpus}`,
            `  Node  : ${sys.node?.version || process.version} (zlib.crc32 SIMD: ${sys.node?.hasNativeCrc32 ? 'YES' : 'NO'})`,
            `  Bun   : ${sys.bun?.unsupportedOnAndroid ? 'Unsupported on Android Termux' : (sys.bun?.installed ? `v${sys.bun.version} (${sys.bun.exePath})` : 'Not installed')}`,
            `  Disks : ${disks}`,
            '',
        ].join('\n'));
    }

    logScan(report) {
        if (!report) return;
        if (!report.ok) {
            this.error('SCAN', `Quét thất bại: ${report.error}`);
            return;
        }
        const st = report.stats || {};
        const lines = [
            `[${formatLocalTime()}] [SCAN] Hoàn tất trong ${report.scanMs} ms`,
            `  Target      : ${report.stPath} (SillyTavern v${report.stVersion})`,
            `  User Handle : ${report.userHandle} (tất cả users: ${(report.userHandles || []).join(', ') || 'default-user'})`,
            `  ST Running  : ${report.stRunning ? `YES (port ${report.config?.port})` : 'NO'}`,
            `  HealthScore : ${report.healthScore}/100`,
            `  Config      : memoryCacheCapacity=${report.config?.memoryCacheCapacity}, lazyLoad=${report.config?.lazyLoadCharacters}, useDiskCache=${report.config?.useDiskCache}, numBackups=${report.config?.numberOfBackups}, maxChatBackups=${report.config?.maxTotalBackups}`,
            `  Recommend   : memoryCacheCapacity=${report.recommendations?.memoryCacheCapacity}, diskAdvice=${report.recommendations?.diskAdvice ? 'SUGGEST_SSD' : 'NONE'}`,
            `  Stats       : settings.json=${st.settings?.sizeMB ?? '?'} MB (orphans=${st.settings?.orphanTempFiles?.length ?? 0}, bloatedDisabled=${st.settings?.bloatedDisabledScripts?.length ?? 0}, cotSettings=${st.settings?.cotRedosCount ?? 0}) | presets=${st.presets?.totalFiles ?? 0} (${st.presets?.totalMB ?? 0} MB, bloated=${st.presets?.bloatedPresets?.length ?? 0}, cotPresets=${st.presets?.cotRedosPresets?.length ?? 0}) | cards=${st.cards?.cardCount ?? 0} (${st.cards?.totalPngMB ?? 0} MB PNG, ~${st.cards?.totalCardUtf16MB ?? 0} MB UTF-16 RAM, dupScripts=${st.cards?.duplicateCardScripts?.length ?? 0}) | dupExts=${st.duplicateExtensions?.length ?? 0} | charCache=${st.charCache?.totalMB ?? 0} MB | backups=${st.backups?.totalMB ?? 0} MB`,
            '  Checks:',
        ];
        for (const c of report.checks || []) {
            const detail = (c.details || []).slice(0, 3).join(' ; ');
            lines.push(`    - [${c.status.padEnd(15)}] ${c.id} (${c.impact})${detail ? ` -> ${detail}` : ''}`);
        }

        const fps = collectIncompatibleFingerprints(report.stPath, report.checks);
        if (fps.length) {
            lines.push('  Incompatible Code Fingerprints (dành cho developer cập nhật tool):');
            lines.push(...fps);
        }
        lines.push('');
        this.appendRaw(lines.join('\n'));
    }

    /**
     * @param {string} stPath
     * @param {string} userHandle
     * @param {string[]} selectedIds
     * @param {Record<string, any>} options
     * @param {Record<string, any>} applyRes
     * @param {Record<string, any> | null} [updatedScan]
     */
    logApply(stPath, userHandle, selectedIds, options, applyRes, updatedScan = null) {
        const lines = [
            `[${formatLocalTime()}] [APPLY] Bắt đầu / Kết quả áp dụng tối ưu`,
            `  Target      : ${stPath} (user: ${userHandle})`,
            `  Selected    : ${(selectedIds || []).join(', ')}`,
            `  Options     : ${JSON.stringify(options || {})}`,
            `  Status      : ok=${applyRes?.ok} | applied=${applyRes?.summary?.applied ?? 0}, skipped=${applyRes?.summary?.skipped ?? 0}, failed=${applyRes?.summary?.failed ?? 0}`,
            `  Backup ID   : ${applyRes?.backupId || 'none'}`,
        ];

        if (applyRes?.error) {
            lines.push(`  Error       : ${applyRes.error}`);
        }
        if (Array.isArray(applyRes?.results)) {
            lines.push('  Details:');
            for (const r of applyRes.results) {
                lines.push(`    - [${String(r.status).toUpperCase().padEnd(7)}] ${r.id}: ${r.message}`);
            }
        }
        if (Array.isArray(applyRes?.backedUpFiles) && applyRes.backedUpFiles.length) {
            lines.push(`  Modified/Backed-up Files (${applyRes.backedUpFiles.length}):`);
            for (const f of applyRes.backedUpFiles) {
                lines.push(`    * [${f.action}] ${f.relPath}`);
            }
        }
        if (Array.isArray(applyRes?.incompatibleFiles) && applyRes.incompatibleFiles.length) {
            lines.push('  Patcher Incompatible Code Fingerprints (dành cho developer hỗ trợ bản ST mới):');
            for (const item of applyRes.incompatibleFiles) {
                const fp = path.join(stPath, item.rel);
                try {
                    if (!fs.existsSync(fp)) {
                        lines.push(`    [FINGERPRINT ${item.checkId}] ${item.rel}: NOT FOUND`);
                        continue;
                    }
                    const flines = fs.readFileSync(fp, 'utf8').replace(/\r\n/g, '\n').split('\n');
                    const idx = flines.findIndex(l => l.includes(item.needle));
                    if (idx === -1) {
                        lines.push(`    [FINGERPRINT ${item.checkId}] ${item.rel} (${flines.length} lines): needle "${item.needle}" NOT FOUND`);
                    } else {
                        const snippet = flines.slice(Math.max(0, idx - 1), Math.min(flines.length, idx + 14))
                            .map((l, k) => `      ${Math.max(0, idx - 1) + k + 1}: ${l.slice(0, 160)}`)
                            .join('\n');
                        lines.push(`    [FINGERPRINT ${item.checkId}] ${item.rel} (${flines.length} lines, L${idx + 1}):\n${snippet}`);
                    }
                } catch {}
            }
        }
        if (updatedScan?.ok) {
            lines.push(`  Post-Apply HealthScore : ${updatedScan.healthScore}/100 | settings.json=${updatedScan.stats?.settings?.sizeMB ?? '?'} MB | presets=${updatedScan.stats?.presets?.totalMB ?? '?'} MB`);
        }
        lines.push('');

        const block = lines.join('\n');
        this.appendRaw(block);

        // Also save a copy right inside the backup folder for easy correlation
        if (applyRes?.backupDir && fs.existsSync(applyRes.backupDir)) {
            try {
                fs.writeFileSync(path.join(applyRes.backupDir, 'run-report.log'), this.getFullText(), 'utf8');
            } catch {}
        }
    }

    logRestore(stPath, backupId, restoreRes) {
        const lines = [
            `[${formatLocalTime()}] [RESTORE] Backup ID: ${backupId} (${stPath})`,
            `  Status      : ok=${restoreRes?.ok} | restoredCount=${restoreRes?.restoredCount ?? 0}`,
        ];
        if (restoreRes?.error) lines.push(`  Error       : ${restoreRes.error}`);
        for (const msg of restoreRes?.restored || []) {
            lines.push(`    + ${msg}`);
        }
        for (const err of restoreRes?.errors || []) {
            lines.push(`    ! ${err}`);
        }
        lines.push('');
        this.appendRaw(lines.join('\n'));
    }

    logBunInstall(res) {
        const lines = [
            `[${formatLocalTime()}] [BUN_INSTALL] ok=${res?.ok} | alreadyInstalled=${!!res?.alreadyInstalled} | version=${res?.bun?.version || 'none'}`,
        ];
        if (res?.error) lines.push(`  Error  : ${res.error}`);
        if (res?.output) lines.push(`  Output : ${String(res.output).slice(0, 1200)}`);
        lines.push('');
        this.appendRaw(lines.join('\n'));
    }

    getFullText() {
        try {
            if (fs.existsSync(this.filePath)) {
                return fs.readFileSync(this.filePath, 'utf8');
            }
        } catch {}
        return this.lines.join('\n');
    }

    listLogFiles() {
        try {
            if (!fs.existsSync(this.logsDir)) return [];
            return fs.readdirSync(this.logsDir, { withFileTypes: true })
                .filter(e => e.isFile() && e.name.endsWith('.log'))
                .map(e => {
                    const fp = path.join(this.logsDir, e.name);
                    const st = fs.statSync(fp);
                    return {
                        name: e.name,
                        sizeKB: +(st.size / 1024).toFixed(1),
                        mtime: st.mtime.toISOString(),
                        isCurrent: e.name === this.fileName,
                    };
                })
                .sort((a, b) => b.name.localeCompare(a.name));
        } catch {
            return [];
        }
    }

    readLogFile(fileName) {
        if (!fileName || /[\\/]/.test(fileName) || fileName.includes('..') || !fileName.endsWith('.log')) {
            return null;
        }
        const fp = path.join(this.logsDir, fileName);
        if (!fs.existsSync(fp)) return null;
        return { fileName, filePath: fp, content: fs.readFileSync(fp, 'utf8') };
    }

    openLogsFolder() {
        try {
            fs.mkdirSync(this.logsDir, { recursive: true });
            if (process.platform === 'win32') {
                const child = spawn('explorer.exe', [this.logsDir], { detached: true, stdio: 'ignore' });
                child.unref();
                return true;
            }
            if (process.platform === 'darwin') {
                const child = spawn('open', [this.logsDir], { detached: true, stdio: 'ignore' });
                child.on('error', () => {});
                child.unref();
                return true;
            }
            if (process.platform === 'linux') {
                const child = spawn('xdg-open', [this.logsDir], { detached: true, stdio: 'ignore' });
                child.on('error', () => {});
                child.unref();
                return true;
            }
        } catch {}
        return false;
    }
}

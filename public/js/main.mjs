import { api, esc } from './api-client.mjs';
import {
    getPlatformUi,
    formatServerRamSub,
    clampServerRamInput,
    getScorePresentation,
    statusBadge,
    isCheckDisabled,
    isCheckDefaultChecked,
    groupScanChecks,
    buildLaunchHint,
} from './dashboard-model.mjs';
import { refreshBrowserGpuPanel, initBrowserPanel } from './browser-panel.mjs';
import { loadChatImportCharacters, initChatToolsPanel } from './chat-tools-panel.mjs';
import { initModals, openWebFolderBrowser, openLogModal, downloadCurrentLog, getPreferredPermanentEnabled, getPreferredPermanentCapMB, getPreferredPermanentMaxCount, refreshPermanentBackupViews, showConfirm, showToast } from './modals.mjs';
import { initV10Panels, refreshTelemetrySummary } from './v10-panels.mjs';

const state = {
    system: null,
    scan: null,
    backups: [],
    permanentBackups: [],
    browserAudit: null,
    browserProbe: null,
    toolVersion: '',
    isBusy: false,
};

const BUSY_BUTTON_IDS = [
    'btnApply',
    'btnCleanReinstall',
    'btnSafeStUpdate',
    'btnRecoverGitConflicts',
    'btnToggleUltraLite',
    'btnInstallProfiler',
    'btnRemoveProfiler',
    'btnSaveServerRam',
    'btnCreateBunBat',
    'btnInstallBun',
    'btnRunChatClean',
    'btnRepairChatFormat',
    'btnImportChatLocal',
    'btnScanForeignMeta',
    'btnScan',
];
const BUSY_BUTTON_SELECTOR = '.btn-restore-one, .btn-perm-create, .btn-perm-restore, .btn-perm-delete, .btn-clean-foreign-file';

function collectBusyButtons() {
    const list = [];
    const seen = new Set();
    for (const id of BUSY_BUTTON_IDS) {
        const el = $(id);
        if (el && !seen.has(el)) {
            seen.add(el);
            list.push(el);
        }
    }
    document.querySelectorAll(BUSY_BUTTON_SELECTOR).forEach((el) => {
        if (!seen.has(el)) {
            seen.add(el);
            list.push(el);
        }
    });
    return list;
}

function setBusyLock(busy) {
    const buttons = collectBusyButtons();
    if (busy) {
        for (const el of buttons) {
            if (el.dataset.prevDisabled === undefined) {
                el.dataset.prevDisabled = el.disabled ? '1' : '0';
            }
            el.disabled = true;
        }
        return;
    }
    for (const el of buttons) {
        if (el.dataset.prevDisabled !== undefined) {
            el.disabled = el.dataset.prevDisabled === '1';
            delete el.dataset.prevDisabled;
        }
    }
    updateSelectedCount();
    const btnInstallBun = $('btnInstallBun');
    if (btnInstallBun && state.system) {
        btnInstallBun.disabled = Boolean(state.system.bun?.installed);
    }
    const btnCreateBun = $('btnCreateBunBat');
    if (btnCreateBun && state.scan) {
        const bunCheck = (state.scan.checks || []).find(c => c.id === 'opt_create_start_bun');
        btnCreateBun.disabled = bunCheck?.status === 'already_applied';
    }
}

async function runWithBusy(fn) {
    if (state.isBusy) return null;
    state.isBusy = true;
    setBusyLock(true);
    try {
        return await fn();
    } finally {
        state.isBusy = false;
        setBusyLock(false);
    }
}

async function postMutation(url, payload = {}) {
    const res = await api(url, {
        method: 'POST',
        body: JSON.stringify(payload),
    });
    if (!res.ok && res.status === 409 && res.code === 'ST_RUNNING' && payload?.forceWhenRunning !== true) {
        const proceed = await showConfirm(`🚨 ${res.error}\n\nBấm Hủy để đóng SillyTavern trước (Khuyên dùng), hoặc Tiếp tục nếu bạn chắc chắn muốn chạy.`, { title: 'SillyTavern đang chạy', confirmText: 'Vẫn tiếp tục', isDanger: true });
        if (!proceed) {
            return { ok: false, cancelled: true, status: 409, code: 'ST_RUNNING', error: res.error };
        }
        return api(url, {
            method: 'POST',
            body: JSON.stringify({ ...payload, forceWhenRunning: true }),
        });
    }
    return res;
}

const browseState = {
    currentDir: '',
    parentDir: null,
};

const $ = (id) => document.getElementById(id);

function applyToolVersion(toolVersion) {
    const v = String(toolVersion || '').trim();
    if (!v) return;
    state.toolVersion = v;
    document.title = `ST-LagFix Optimizer v${v} — Tối Ưu Toàn Diện SillyTavern`;
    const pill = $('toolVersionPill');
    if (pill) {
        pill.textContent = `v${v} • Tác giả: Thiên Ngỗng Phi Tiên`;
    }
    document.querySelectorAll('.js-tool-version').forEach((el) => {
        el.textContent = `v${v}`;
    });
}

function renderHardware(sys) {
    const ui = getPlatformUi(sys);
    const btnBrowseChat = $('btnBrowseChatJsonl');
    if (btnBrowseChat) btnBrowseChat.classList.toggle('hidden', !ui.isWin);
    const isAndroid = ui.isAndroid;
    if (isAndroid) {
        $('runtimeCompareCard').classList.add('hidden');
        $('androidTipsCard').classList.remove('hidden');
        const sysDetails = $('groupSystemRuntime');
        if (sysDetails) sysDetails.open = true;
        $('stPathInput').placeholder = 'Ví dụ: /data/data/com.termux/files/home/SillyTavern';
    } else {
        $('runtimeCompareCard').classList.remove('hidden');
        $('androidTipsCard').classList.add('hidden');
        if (ui.isMac) {
            $('stPathInput').placeholder = 'Ví dụ: /Users/ten-ban/SillyTavern (thư mục chứa server.js và config.yaml)';
        } else if (!ui.isWin) {
            $('stPathInput').placeholder = 'Ví dụ: /home/ten-ban/SillyTavern (thư mục chứa server.js và config.yaml)';
        }
        document.querySelectorAll('.js-node-launcher').forEach(el => { el.textContent = ui.nodeLauncher; });
        document.querySelectorAll('.js-bun-launcher').forEach(el => { el.textContent = ui.bunLauncher; });
        document.querySelectorAll('.js-old-launcher').forEach(el => { el.textContent = ui.oldLauncher; });
        document.querySelectorAll('.js-reload-key').forEach(el => { el.textContent = ui.reloadKey; });
        const rtTip = $('rtTipBanner');
        if (rtTip && !ui.isWin) {
            rtTip.innerHTML = `<strong>MẸO CHỌN RUNTIME TRÊN ${esc(ui.osUpper)}:</strong> Nên cập nhật lên <strong>Node.js <code>v26</code> (<code>v26.14.0+</code>)</strong> và dùng <code>${esc(ui.nodeLauncher)}</code>${ui.nodeAlt ? ` (hoặc <code>${esc(ui.nodeAlt)}</code>)` : ''} — khi chạy Node.js v26, <strong>Node.js nhanh hơn cả Bun</strong> và tương thích <strong>100%</strong> mọi extension/plugin! <strong>Bun</strong> (<code>${esc(ui.bunLauncher)}</code>${ui.bunAlt ? ` / <code>${esc(ui.bunAlt)}</code>` : ''}) là tùy chọn phụ dùng chung 100% dữ liệu.`;
        }
        const rtMust = $('rtMustUseNote');
        if (rtMust && ui.isMac) {
            rtMust.innerHTML = `<strong>LƯU Ý BẮT BUỘC TRÊN MACBOOK:</strong> Hãy nâng cấp <strong>Node.js lên v26</strong> và <strong>LUÔN mở SillyTavern bằng <code>Start-Fast-Node.command</code></strong> (hoặc chạy <code>bash start-fast.sh</code> — khuyên dùng mặc định, nhanh hơn Bun) hoặc <code>Start-Bun.command</code> / <code>bash start-bun.sh</code> (tùy chọn phụ) — <strong>KHÔNG</strong> dùng <code>./start.sh</code> cũ! Chỉ file mới mới tự nạp Homebrew/NVM PATH, bỏ bước <code>npm install</code> thừa lúc mở, bật <code>NODE_ENV=production</code>, <code>NODE_COMPILE_CACHE</code>, đa luồng <code>UV_THREADPOOL_SIZE</code> và Trần RAM Server <code>ST_SERVER_RAM_BUDGET_MB</code>.`;
        }
        const btnSaveRam = $('btnSaveServerRam');
        if (btnSaveRam) {
            btnSaveRam.title = `Lưu ngay Trần RAM Server (cả ${ui.nodeLauncher} & ${ui.bunLauncher}) + memoryCacheCapacity`;
        }
        const btnCreateBunInit = $('btnCreateBunBat');
        if (btnCreateBunInit && !state.scan) {
            btnCreateBunInit.textContent = `📝 Tạo / nâng cấp ${ui.bunLauncher} trong thư mục ST`;
        }
    }

    const gpuText = (sys.gpus || []).length
        ? sys.gpus.map(g => `${esc(g.name)}${g.vramGB ? ` (${esc(g.vramGB)} GB VRAM)` : ''}`).join('<br>')
        : 'Không xác định';

    const disksHtml = (sys.disks || []).map(d => {
        const cls = d.isSSD ? 'pill-green' : 'pill-amber';
        const tag = d.isSdcard ? 'FUSE chậm' : (d.isNVMe ? 'NVMe SSD' : (d.isSSD ? (isAndroid ? 'Bộ nhớ gốc' : 'SSD') : 'HDD'));
        return `<span class="pill ${cls}" title="${esc(d.model)}">${esc(d.drive)} ${tag} (${d.freeGB} GB trống)</span>`;
    }).join('');

    const nodeVerParts = String(sys.node?.version || '').replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
    const isNode2614Plus = (nodeVerParts[0] > 26) || (nodeVerParts[0] === 26 && nodeVerParts[1] >= 14);
    const nodeBadge = sys.node?.hasNativeCrc32
        ? `<span class="pill pill-green">${sys.node?.hasNativeZstd ? 'SIMD + zstd + Compile Cache ✅' : 'SIMD zlib.crc32 ✅'}</span>${(!isAndroid && !isNode2614Plus) ? ' <span class="pill pill-blue" title="Khuyên nâng lên Node.js v26.14.0+ để có đủ node:sqlite, zstd và hiệu năng tốt nhất">Khuyên lên Node v26.14.0+</span>' : ''}`
        : `<span class="pill pill-amber">${isAndroid ? 'Chạy pkg upgrade nodejs-lts' : 'Nên lên Node v26.14.0+'}</span>`;

    const bunBadge = isAndroid
        ? ''
        : (sys.bun?.installed
            ? `<span class="pill pill-green">Bun v${esc(sys.bun.version)} ✅</span>`
            : '<span class="pill pill-gray">Bun: Chưa cài</span>');

    if (!isAndroid) {
        const bunTopBadge = $('bunStatusBadge');
        const btnInstallBun = $('btnInstallBun');
        if (sys.bun?.installed) {
            bunTopBadge.className = 'pill pill-green';
            bunTopBadge.textContent = `Đã cài sẵn Bun v${sys.bun.version}`;
            btnInstallBun.textContent = `Đã cài Bun v${sys.bun.version}`;
            btnInstallBun.disabled = true;
        } else {
            bunTopBadge.className = 'pill pill-gray';
            bunTopBadge.textContent = 'Bun chưa cài (Tùy chọn)';
            btnInstallBun.textContent = 'Cài đặt Bun (bun.sh)';
            btnInstallBun.disabled = false;
        }
    }

    const deviceOrGpuCard = isAndroid
        ? `<div class="hw-tile">
            <div class="hw-label">Thiết Bị Android</div>
            <div class="hw-val">${esc(sys.android?.model || 'Android')}</div>
            <div class="hw-sub">Android ${esc(sys.android?.androidVersion || '?')} • Termux ${sys.android?.isTermux ? '✅' : ''}</div>
          </div>`
        : `<div class="hw-tile">
            <div class="hw-label">Card Đồ Họa (GPU)</div>
            <div class="hw-val" style="font-size: 13.5px;">${gpuText}</div>
          </div>`;

    $('hwGrid').innerHTML = `
      <div class="hw-tile">
        <div class="hw-label">${isAndroid ? 'Chip SoC (CPU)' : 'Bộ Xử Lý (CPU)'}</div>
        <div class="hw-val">${esc(sys.cpu?.model)}</div>
        <div class="hw-sub">${sys.cpu?.threads || '?'} luồng xử lý</div>
      </div>
      <div class="hw-tile">
        <div class="hw-label">Bộ Nhớ (RAM)</div>
        <div class="hw-val">${sys.ram?.totalGB || '?'} GB RAM</div>
        <div class="hw-sub">Còn trống khoảng ${sys.ram?.freeGB || '?'} GB</div>
      </div>
      ${deviceOrGpuCard}
      <div class="hw-tile">
        <div class="hw-label">${isAndroid ? 'Node.js &amp; Bộ Nhớ Trong' : 'Runtime (Node.js / Bun) &amp; Ổ Đĩa'}</div>
        <div class="hw-val" style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
          <span>Node ${esc(sys.node?.version)}</span> ${nodeBadge} ${bunBadge}
        </div>
        <div class="disk-list">${disksHtml || '<span class="hw-sub">Không đọc được ổ đĩa</span>'}</div>
      </div>
    `;
    if (state.isBusy) setBusyLock(true);
}

function renderScore(score) {
    const pres = getScorePresentation(score);
    const arc = $('scoreArc');
    arc.style.stroke = pres.color;
    arc.style.strokeDashoffset = String(pres.offset);
    $('scoreVal').textContent = score;
    $('scoreVal').style.color = pres.color;
    $('scoreLabel').textContent = pres.label;
    $('scoreLabel').style.color = pres.color;
}

function updateSelectedCount() {
    const count = document.querySelectorAll('.fix-cb:checked:not(:disabled)').length;
    $('selectedCount').textContent = count;
    $('btnApply').disabled = count === 0;
}

function renderScanReport(scan) {
    state.scan = scan;
    state.backups = scan.backups || [];
    state.permanentBackups = scan.permanentBackups || [];
    $('backupBadge').textContent = state.backups.length + state.permanentBackups.length;
    $('btnOpenBackups').disabled = false;
    $('reportSection').classList.remove('hidden');
    refreshPermanentBackupViews(ctx);

    const ui = getPlatformUi(state.system);
    const bunCheck = (scan.checks || []).find(c => c.id === 'opt_create_start_bun');
    const btnCreateBun = $('btnCreateBunBat');
    if (bunCheck?.status === 'already_applied') {
        btnCreateBun.textContent = `✅ ${ui.bunLauncher} đã có bản mới nhất`;
        btnCreateBun.disabled = true;
    } else {
        btnCreateBun.textContent = `📝 Tạo / nâng cấp ${ui.bunLauncher} (có UV_THREADPOOL_SIZE)`;
        btnCreateBun.disabled = false;
    }

    const prof = scan.lagProfiler || { installed: false };
    const latestVer = state.toolVersion || '12.4.0';
    if (prof.installed && prof.unified && !(prof.legacyFolders && prof.legacyFolders.length)) {
        $('profilerBadge').className = 'pill pill-green';
        $('profilerBadge').textContent = `Đã gộp gọn v${prof.version || latestVer}`;
        $('btnInstallProfiler').textContent = 'Cập nhật lại ST-SpeedBoost & LagLog';
        $('btnRemoveProfiler').classList.remove('hidden');
    } else if (prof.installed) {
        $('profilerBadge').className = 'pill pill-amber';
        $('profilerBadge').textContent = 'Bản cũ tách rời — nên gộp';
        $('btnInstallProfiler').textContent = `Gộp ngay vào 1 thư mục (v${latestVer})`;
        $('btnRemoveProfiler').classList.remove('hidden');
    } else {
        $('profilerBadge').className = 'pill pill-gray';
        $('profilerBadge').textContent = 'Chưa cài';
        $('btnInstallProfiler').textContent = `Cài ST-SpeedBoost & LagLog v${latestVer}`;
        $('btnRemoveProfiler').classList.add('hidden');
    }
    if (scan.config?.port && $('shortcutPortInput')) {
        $('shortcutPortInput').value = String(scan.config.port);
    }

    const ul = scan.ultraLite || { enabled: false };
    const ulCard = $('ultraLiteCard');
    const ulStatus = $('ultraLiteStatusBadge');
    const ulRec = $('ultraLiteRecBadge');
    const ulBtn = $('btnToggleUltraLite');
    if (ulCard && ulStatus && ulBtn) {
        ulCard.classList.toggle('is-active', Boolean(ul.enabled));
        if (ul.enabled) {
            ulStatus.className = 'pill pill-green';
            ulStatus.textContent = '🟢 ĐANG BẬT';
            ulRec.classList.add('hidden');
            ulBtn.className = 'btn-ultra-off';
            ulBtn.textContent = '🔌 Tắt Chế Độ Siêu Đơn Giản (Về Bình Thường)';
        } else {
            ulStatus.className = 'pill pill-gray';
            ulStatus.textContent = '⚪ ĐANG TẮT';
            if (ul.recommendedForHardware) {
                ulRec.classList.remove('hidden');
                ulRec.textContent = '💡 Khuyên bật cho cấu hình máy này';
            } else {
                ulRec.classList.add('hidden');
            }
            ulBtn.className = 'btn-ultra-on';
            ulBtn.textContent = '🥔 Bật Chế Độ Siêu Đơn Giản';
        }
        if (ul.recommendedForHardware && ul.reason && !ul.enabled) {
            $('ultraLiteDesc').innerHTML = `<strong>💡 Phát hiện cấu hình máy vừa/yếu:</strong> ${esc(ul.reason)}`;
        } else if (ul.enabled) {
            $('ultraLiteDesc').innerHTML = `<strong>🟢 Đang chạy Chế Độ Siêu Đơn Giản:</strong> Giữ <b>12 tin/chat</b>, <b>Render Depth = 1</b>, <b>1 iframe mới nhất</b>, Server RAM nhẹ (<code>${ul.ultraRamMB || 1536} MB</code> / <code>${esc(ul.ultraCache || '128mb')}</code>), tắt hiệu ứng nặng &amp; tắt <code>compile_workers</code> chống treo 0% CPU.`;
        } else {
            $('ultraLiteDesc').innerHTML = 'Chế độ tối giản 1 chạm dành riêng cho máy RAM 4–8 GB / GPU onboard yếu giúp chơi mượt các card siêu nặng 30–60 MB (như <b>Luân Hồi Lạc Viên zod</b>):';
        }
    }

    const sel = $('userHandleSelect');
    if ((scan.userHandles || []).length > 1) {
        sel.classList.remove('hidden');
        sel.innerHTML = scan.userHandles.map(u => `<option value="${esc(u)}" ${u === scan.userHandle ? 'selected' : ''}>User: ${esc(u)}</option>`).join('');
    } else {
        sel.classList.add('hidden');
    }
    loadChatImportCharacters(ctx, scan.stPath, scan.userHandle);
    refreshTelemetrySummary(ctx);

    const alerts = [];
    if (scan.gitConflicts && scan.gitConflicts.count > 0) {
        const listHtml = (scan.gitConflicts.files || []).slice(0, 8).map((f) => `<code>${esc(f.relPath)}</code>`).join(', ');
        const more = scan.gitConflicts.count > 8 ? ` (+${scan.gitConflicts.count - 8} file khác)` : '';
        alerts.push(`<div id="gitConflictBanner" class="alert alert-red" style="flex-wrap:wrap; align-items:center;"><div>🚨</div><div style="flex:1;"><strong>Phát hiện ${scan.gitConflicts.count} file lõi bị xung đột Git (<code>&lt;&lt;&lt;&lt;&lt;&lt;&lt;</code>)!</strong> Nguyên nhân thường do chạy <code>UpdateAndStart.bat</code> trên ST đã vá LagFix khiến ST lỗi cú pháp không mở được. File ảnh hưởng: ${listHtml}${more}.<br><span style="font-size:12px;">Khôi phục chỉ chạm file code lõi, <strong>giữ nguyên 100% <code>data/</code>, chat, card, <code>config.yaml</code></strong>.</span></div><button id="btnRecoverGitConflicts" type="button" class="btn-success" style="padding:9px 14px; font-size:13px; white-space:nowrap;">🛠️ Cứu xung đột Git &amp; Cài lại LagFix sạch</button></div>`);
    }
    const safeUpdateBtn = $('btnSafeStUpdate');
    if (safeUpdateBtn) safeUpdateBtn.classList.toggle('hidden', !scan.hasGit);
    if (scan.stRunning) {
        alerts.push(`<div class="alert alert-red"><div>🚨</div><div><strong>SillyTavern đang chạy trên cổng ${scan.config.port}!</strong> Hãy đóng cửa sổ SillyTavern trước khi bấm "Áp Dụng Tối Ưu" để tránh ST ghi đè ngược lại file <code>settings.json</code>.</div></div>`);
    }
    if (scan.checks?.some(c => c.id === 'info_pipeline_profiler')) {
        alerts.push('<div class="alert alert-amber"><div>⚠️</div><div><strong>Phát hiện <code>ST-Pipeline-Profiler</code> đang cài sẵn:</strong> Extension này bọc toàn bộ <code>JSON.stringify / JSON.parse / EventEmitter</code> và chiếm ~200–577 ms CPU ngay cả khi đang cuộn chat. Hãy <strong>tạm tắt trong Extensions → Manage Extensions</strong> lúc chơi bình thường (chỉ bật khi tự đo; tool <strong>không tự xóa</strong> extension này của bạn).</div></div>');
    }
    if (scan.recommendations?.diskAdvice) {
        const title = scan.recommendations.diskAdvice.kind === 'android_sdcard_fuse'
            ? 'Cảnh báo lưu trong /sdcard/ (FUSE chậm):'
            : 'Cảnh báo ổ đĩa HDD:';
        alerts.push(`<div class="alert alert-red"><div>💾</div><div><strong>${title}</strong> ${esc(scan.recommendations.diskAdvice.message)}</div></div>`);
    } else if (scan.recommendations?.currentDisk?.isSSD) {
        const d = scan.recommendations.currentDisk;
        const lbl = scan.recommendations.isAndroid ? 'bộ nhớ gốc Termux' : `ổ <strong>${esc(d.drive)} ${d.isNVMe ? 'SSD NVMe' : 'SSD'}</strong>`;
        alerts.push(`<div class="alert alert-green"><div>⚡</div><div>SillyTavern đang nằm trên ${lbl} (${esc(d.model)}, trống ${d.freeGB} GB) — tốc độ đọc/ghi rất tốt!</div></div>`);
    }
    if (scan.recommendations?.lowSpaceAdvice) {
        alerts.push(`<div class="alert alert-amber"><div>⚠️</div><div><strong>Ổ đĩa gần đầy:</strong> ${esc(scan.recommendations.lowSpaceAdvice.message)}</div></div>`);
    }
    if (state.system && !state.system.node?.hasNativeCrc32) {
        alerts.push(`<div class="alert alert-amber"><div>⚠️</div><div>${esc(scan.recommendations.nodeAdvice)}</div></div>`);
    }
    if (scan.xray) {
        const xr = scan.xray;
        const xrLines = [];
        if (xr.orphanedSettingsKeys?.length) {
            xrLines.push(`• <strong>Dữ liệu của extension ĐANG TẮT trong <code>settings.json</code>:</strong> ${xr.orphanedSettingsKeys.map(k => `<code>${esc(k.shortKey)}</code> (${k.mb} MB)`).join(', ')}`);
        }
        if (xr.disabledThScriptsBloat && xr.disabledThScriptsBloat.totalMB >= 6) {
            const b = xr.disabledThScriptsBloat;
            const topDesc = Array.isArray(b.topNames) && b.topNames.length
                ? ` (${b.topNames.map((t) => `${esc(t.name)}: ${t.mb} MB`).join(', ')})`
                : '';
            xrLines.push(`• <strong>Script TavernHelper đang TẮT chiếm dung lượng lớn trong <code>settings.json</code>:</strong> ${b.count} script đang tắt nặng tổng cộng <strong>${b.totalMB} MB</strong>${topDesc}. Tool chỉ báo để bạn biết và <strong>tuyệt đối không tự xóa</strong> — nếu không còn dùng tới, bạn có thể xuất sao lưu rồi tự xóa bớt trong TavernHelper để nhẹ file <code>settings.json</code>.`);
        }
        if (xr.heavyEnabledThScripts && xr.heavyEnabledThScripts.totalMB >= 3) {
            const h = xr.heavyEnabledThScripts;
            const topDesc = Array.isArray(h.topNames) && h.topNames.length
                ? ` (${h.topNames.map((t) => `${esc(t.name)}: ${t.mb} MB`).join(', ')})`
                : '';
            xrLines.push(`• <strong>Script TavernHelper toàn cục đang BẬT nặng (chỉ báo, tuyệt đối không tự tắt/xóa):</strong> ${h.count} script tổng cộng <strong>${h.totalMB} MB</strong>${topDesc} — luôn chiếm RAM nền trình duyệt trên mọi thẻ.`);
        }
        if (xr.heavyGlobalRegexes && xr.heavyGlobalRegexes.count > 0) {
            const g = xr.heavyGlobalRegexes;
            const topDesc = Array.isArray(g.topNames) && g.topNames.length
                ? ` (${g.topNames.map((t) => `${esc(t.name)}: ${t.kb} KB${t.userInput ? ' • tin nhắn người dùng' : ''}`).join(', ')})`
                : '';
            xrLines.push(`• <strong>Regex toàn cục có khung HTML lớn (chỉ báo, tuyệt đối không tự sửa):</strong> ${g.count} regex &ge; 100 KB (tổng <strong>${g.totalKB} KB</strong>)${topDesc}.`);
        }
        if (Array.isArray(xr.disabledCardRegexBloat) && xr.disabledCardRegexBloat.length > 0) {
            const cardDesc = xr.disabledCardRegexBloat.slice(0, 4).map((c) => `<code>${esc(c.file)}</code> (${c.count} regex tắt: ${c.totalMB} MB)`).join('; ');
            xrLines.push(`• <strong>Thẻ nhân vật chứa regex ĐÃ TẮT nặng (chỉ báo, tuyệt đối không tự sửa file thẻ):</strong> ${cardDesc}.`);
        }
        if (xr.bloatedChats?.length) {
            xrLines.push(`• <strong>Chat có header <code>chat_metadata</code> phình lớn (chỉ báo, không đụng vào):</strong> ${xr.bloatedChats.slice(0, 4).map(c => `<code>${esc(c.char)}</code> (${c.fileMB} MB — riêng <code>${esc(c.topKey)}</code>: ${c.topKeyMB} MB)`).join('; ')}`);
        }
        if (xr.noManifestExtFolders?.length) {
            xrLines.push(`• <strong>Thư mục thiếu <code>manifest.json</code> (gây cảnh báo mỗi lần bật ST):</strong> ${xr.noManifestExtFolders.map(n => `<code>${esc(n)}</code>`).join(', ')}`);
        }
        if (xr.userImages?.totalMB >= 50) {
            xrLines.push(`• <strong>Kho ảnh <code>user/images/</code>:</strong> ${xr.userImages.count.toLocaleString('vi-VN')} ảnh (${xr.userImages.totalMB} MB) — đã có HTTP cache 7 ngày + tải lười ảnh trong ST-SpeedBoost v${esc(state.toolVersion || '12.4.0')}.`);
        }
        if (xrLines.length) {
            alerts.push(`<div class="alert alert-amber"><div>🩻</div><div><strong>Soi X-Quang Phình Ngầm (Chỉ đọc — tool tuyệt đối không tự xóa dữ liệu chat/extension):</strong><br>${xrLines.join('<br>')}</div></div>`);
        }
    }
    $('alertsBox').innerHTML = alerts.join('');
    $('btnRecoverGitConflicts')?.addEventListener('click', runRecoverGitConflicts);

    $('scanMeta').textContent = `SillyTavern v${scan.stVersion} • User: ${scan.userHandle} • Quét xong trong ${scan.scanMs} ms`;
    renderScore(scan.healthScore);

    const st = scan.stats;
    $('metricsGrid').innerHTML = `
      <div class="metric-box">
        <div class="m-label">settings.json</div>
        <div class="m-val" style="color: ${st.settings.sizeMB > 40 ? '#fca5a5' : '#6ee7b7'}">${st.settings.sizeMB} MB</div>
        <div class="m-sub">${st.settings.orphanTempFiles.length ? `+ ${st.settings.orphanTempFiles.length} file rác tạm` : 'Không có file rác tạm'}</div>
      </div>
      <div class="metric-box">
        <div class="m-label">Thẻ Nhân Vật (Cards)</div>
        <div class="m-val">${st.cards.cardCount} thẻ</div>
        <div class="m-sub">${st.cards.totalPngMB} MB PNG (~${Math.round(st.cards.totalCardUtf16MB)} MB RAM cache)</div>
      </div>
      <div class="metric-box">
        <div class="m-label">OpenAI Presets</div>
        <div class="m-val">${st.presets.totalFiles} preset</div>
        <div class="m-sub">${st.presets.totalMB} MB ${st.presets.cotRedosPresets.length ? `• ${st.presets.cotRedosPresets.length} dính ReDoS` : ''}</div>
      </div>
      <div class="metric-box">
        <div class="m-label">Disk Cache / Backups</div>
        <div class="m-val">${(st.charCache.totalMB + st.backups.totalMB).toFixed(0)} MB</div>
        <div class="m-sub">Cache: ${st.charCache.totalMB} MB • Backup: ${st.backups.totalMB} MB</div>
      </div>
    `;

    const rec = scan.recommendations;
    const activeTargetCache = ul.enabled ? (ul.ultraCache || rec.ultraLiteCache) : rec.memoryCacheCapacity;
    if ([...$('optMemoryCache').options].some(o => o.value === activeTargetCache)) {
        $('optMemoryCache').value = activeTargetCache;
    }
    const srvRamIn = $('optServerMaxRam');
    const isAndr = Boolean(state.system?.isAndroid);
    const curSrvRam = scan.currentServerRamMB || (ul.enabled ? ul.ultraRamMB : rec.v8MaxOldSpaceMB) || (isAndr ? 1024 : 4096);
    const maxSafeRam = rec.serverMaxRamSafeMB || (isAndr ? 2048 : 8192);
    const minSafeRam = rec.serverMaxRamMinMB || (isAndr ? 512 : 1024);
    srvRamIn.min = String(minSafeRam);
    srvRamIn.max = String(maxSafeRam);
    srvRamIn.step = isAndr ? '128' : '512';
    srvRamIn.value = String(Math.max(minSafeRam, Math.min(maxSafeRam, curSrvRam)));
    $('serverRamSub').textContent = formatServerRamSub(Number(srvRamIn.value), rec, maxSafeRam, isAndr);
    $('serverRamWarn').className = 'alert alert-amber hidden ui-s81';
    $('recNote').textContent = '💡 Đề xuất tự động: ' + rec.cacheReason;

    const groups = groupScanChecks(scan.checks);
    $('checklistContainer').innerHTML = groups.map(g => `
      <div class="group-header">${g.title}</div>
      ${g.items.map(c => {
          const disabled = isCheckDisabled(c);
          const checked = isCheckDefaultChecked(c);
          const detailsHtml = (c.details || []).length
              ? `<ul class="check-details">${c.details.slice(0, 6).map(d => `<li>${esc(d)}</li>`).join('')}${c.details.length > 6 ? `<li>... và ${c.details.length - 6} mục khác</li>` : ''}</ul>`
              : '';
          return `
            <label class="check-item ${disabled ? 'is-done' : ''}">
              <input type="checkbox" class="fix-cb" data-id="${esc(c.id)}" data-rec="${c.defaultSelected ? '1' : '0'}" ${checked ? 'checked' : ''} ${disabled ? 'disabled' : ''} />
              <div class="check-body">
                <div class="check-top">
                  <span class="check-title">${esc(c.title)}</span>
                  ${statusBadge(c.status)}
                  <span class="pill pill-blue">${esc(c.impact)}</span>
                </div>
                <div class="check-desc">${esc(c.description)}</div>
                ${detailsHtml}
              </div>
            </label>
          `;
      }).join('')}
    `).join('');

    document.querySelectorAll('.fix-cb').forEach(cb => cb.addEventListener('change', updateSelectedCount));
    updateSelectedCount();
    if (state.isBusy) setBusyLock(true);
}

async function runScan() {
    const stPath = $('stPathInput').value.trim();
    if (!stPath) {
        $('scanError').textContent = 'Vui lòng chọn hoặc nhập đường dẫn thư mục SillyTavern trước.';
        $('scanError').classList.remove('hidden');
        return;
    }
    $('scanError').classList.add('hidden');
    $('ultraLiteMsg').classList.add('hidden');
    $('btnScan').innerHTML = '<span class="spinner"></span> Đang quét...';
    await runWithBusy(async () => {
        try {
            const userHandle = $('userHandleSelect').classList.contains('hidden') ? '' : $('userHandleSelect').value;
            const res = await api('/api/scan', {
                method: 'POST',
                body: JSON.stringify({ stPath, userHandle }),
            });
            if (!res.ok) {
                $('scanError').textContent = res.error || 'Quét thất bại.';
                $('scanError').classList.remove('hidden');
            } else {
                renderScanReport(res);
            }
        } catch (err) {
            $('scanError').textContent = 'Lỗi khi quét: ' + (err?.message || 'Không xác định');
            $('scanError').classList.remove('hidden');
        } finally {
            $('btnScan').innerHTML = '<svg class="icon" aria-hidden="true"><use href="#ic-search"/></svg> Quét Chẩn Đoán';
        }
    });
}

async function runApply() {
    if (!state.scan || state.isBusy) return;
    if (state.scan.stRunning) {
        const proceed = await showConfirm('🚨 CẢNH BÁO: SillyTavern đang chạy trên cổng ' + state.scan.config.port + '!\nHãy ĐÓNG cửa sổ SillyTavern trước khi bấm tối ưu để tránh xung đột ghi settings.json (có thể làm ST ghi đè cài đặt/Regex).\n\nBấm Hủy để tắt ST trước (Khuyên dùng), hoặc Tiếp tục nếu bạn chắc chắn.', { title: 'SillyTavern đang chạy', confirmText: 'Vẫn áp dụng', isDanger: true });
        if (!proceed) return;
    }
    const selectedIds = [...document.querySelectorAll('.fix-cb:checked:not(:disabled)')].map(cb => cb.dataset.id);
    if (!selectedIds.length) return;

    const autoPermEnabled = getPreferredPermanentEnabled();
    await runWithBusy(async () => {
        $('btnApply').innerHTML = '<span class="spinner"></span> Đang sao lưu &amp; tối ưu...';
        try {
            const res = await postMutation('/api/apply', {
                stPath: state.scan.stPath,
                userHandle: state.scan.userHandle,
                selectedIds,
                forceWhenRunning: Boolean(state.scan.stRunning),
                options: {
                    isAndroid: Boolean(state.system?.isAndroid),
                    memoryCacheCapacity: $('optMemoryCache').value,
                    v8MaxOldSpaceMB: Number($('optServerMaxRam').value) || state.scan.recommendations?.v8MaxOldSpaceMB || 4096,
                    uvThreadpoolSize: state.scan.recommendations?.uvThreadpoolSize || 8,
                    renderDepth: state.scan.recommendations?.renderDepth || 3,
                    skipPermanentBackup: !autoPermEnabled,
                    permanentBackupMaxMB: getPreferredPermanentCapMB(),
                    permanentBackupMaxCount: getPreferredPermanentMaxCount(),
                },
            });
            if (res.cancelled) return;

            if (!res.ok) {
                showToast('Lỗi khi áp dụng tối ưu: ' + (res.error || 'Không xác định'), 'error', 7000);
                return;
            }

            if (res.updatedScan) {
                renderScanReport(res.updatedScan);
            }
            if (Array.isArray(res.permanentBackups)) {
                state.permanentBackups = res.permanentBackups;
                refreshPermanentBackupViews(ctx);
            }

            const card = $('applyResultCard');
            card.classList.remove('hidden');
            $('applySummaryPills').innerHTML = `
              <span class="pill pill-green">Đã vá: ${res.summary.applied}</span>
              <span class="pill pill-gray">Bỏ qua: ${res.summary.skipped}</span>
              ${res.summary.incompatible ? `<span class="pill pill-amber">Lệch bản: ${res.summary.incompatible}</span>` : ''}
              ${res.summary.failed ? `<span class="pill pill-red">Lỗi: ${res.summary.failed}</span>` : ''}
            `;
            const ui = getPlatformUi(state.system);
            const launchHint = buildLaunchHint(ui);
            const pb = res.permanentBackup;
            const cbCount = res.cleanBaseReport?.counts?.reset || 0;
            const cleanBaseLine = cbCount > 0
                ? `<br>🧹 Đã tự đưa <b>${cbCount}</b> file code lõi về bản gốc sạch rồi áp 1 lượt mới nhất (0 đụng thư mục <code>data/</code>).`
                : '';
            const permBannerLine = pb?.ok
                ? `<br>🛡️ Kho Backup Vĩnh Viễn: <code>_st_permanent_backups/${esc(pb.id)}</code> (${esc(pb.totalMB)} MB • ${pb.fileCount} file${pb.reused ? ' • giữ mốc hiện tại vì dữ liệu chưa đổi' : ''}).`
                : (!autoPermEnabled ? '<br>🛡️ Đã bỏ qua tự tạo Backup Vĩnh Viễn theo tùy chọn của bạn (bản sao lưu code lõi vẫn đã tạo).' : '');
            const permSkipLine = (pb?.ok && Number(pb.skippedOversizedCount) > 0)
                ? `<br><span style="color:#fcd34d;">⚠️ Có ${pb.skippedOversizedCount} file vượt trần bị bỏ qua — có thể tăng trần hoặc chọn ∞ Không giới hạn trong nút <b>Khôi Phục Backup</b>.</span>`
                : '';
            $('applyBanner').innerHTML = `<div>🎉</div><div style="flex:1;">
              <strong>Tối ưu hoàn tất!</strong>
              ${res.backupId ? `Bản sao lưu an toàn đã được lưu tại <code>_st_optimizer_backups/${esc(res.backupId)}</code>.` : ''}
              ${cleanBaseLine}${permBannerLine}${permSkipLine}
              ${res.logFileName ? `<br>📄 Nhật ký chi tiết đã tự lưu tại <code>logs/${esc(res.logFileName)}</code>.` : ''}
              <br>👉 ${launchHint}
              <div style="display:flex; flex-wrap:wrap; gap:8px; margin-top:10px;">
                <button type="button" class="btn-primary" style="padding:6px 12px; font-size:12.5px;" data-action="download-log">⬇️ Tải file Log (gửi nếu cần hỗ trợ)</button>
                <button type="button" class="btn-ghost" style="padding:6px 12px; font-size:12.5px;" data-action="open-log-modal">📄 Xem Nhật Ký Log</button>
              </div>
            </div>`;

            $('applyResultsList').innerHTML = (res.results || []).map(r => {
                const badge = r.status === 'applied'
                    ? '<span class="pill pill-green">Thành công</span>'
                    : (r.status === 'failed' ? '<span class="pill pill-red">Lỗi</span>' : (r.status === 'incompatible' ? '<span class="pill pill-amber">Lệch bản</span>' : '<span class="pill pill-gray">Bỏ qua</span>'));
                return `<div class="result-row">${badge}<div><strong>${esc(r.id)}</strong>: ${esc(r.message)}</div></div>`;
            }).join('');

            card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        } catch (err) {
            showToast('Lỗi kết nối khi áp dụng tối ưu: ' + (err?.message || 'Không xác định'), 'error', 7000);
        } finally {
            $('btnApply').innerHTML = '<svg class="icon" aria-hidden="true"><use href="#ic-bolt"/></svg> Áp Dụng Tối Ưu';
        }
    });
}

async function runCleanReinstall() {
    if (!state.scan || state.isBusy) return;
    if (state.scan.stRunning) {
        const proceedRun = await showConfirm('🚨 SillyTavern đang chạy!\nHãy ĐÓNG SillyTavern trước khi Cài lại sạch từ gốc ST.', { title: 'SillyTavern đang chạy', confirmText: 'Vẫn tiếp tục', isDanger: true });
        if (!proceedRun) return;
    }
    const okConfirm = await showConfirm(
        '🧹 Cài lại sạch từ gốc ST:\n' +
        '• Tool sẽ tự sao lưu bản hiện tại vào _st_optimizer_backups/ & Kho Backup Vĩnh Viễn.\n' +
        '• Đưa các file CODE LÕI của SillyTavern về nguyên bản sạch (từ .git hoặc Kho Code Gốc) rồi cài lại toàn bộ bản tối ưu mới nhất trong 1 lượt.\n' +
        '• Tuyệt đối KHÔNG đụng 1 byte vào thư mục data/ (Save, Card, Lorebook, Settings).\n\nTiếp tục?',
        { title: 'Cài lại sạch từ gốc ST', confirmText: 'Cài lại sạch' },
    );
    if (!okConfirm) return;
    const autoPermEnabled = getPreferredPermanentEnabled();
    const btn = $('btnCleanReinstall');
    await runWithBusy(async () => {
        btn.innerHTML = '<span class="spinner"></span> Đang cài lại sạch...';
        try {
            const res = await postMutation('/api/clean-reinstall', {
                stPath: state.scan.stPath,
                userHandle: state.scan.userHandle,
                forceWhenRunning: Boolean(state.scan.stRunning),
                options: {
                    isAndroid: Boolean(state.system?.isAndroid),
                    memoryCacheCapacity: $('optMemoryCache').value,
                    v8MaxOldSpaceMB: Number($('optServerMaxRam').value) || state.scan.recommendations?.v8MaxOldSpaceMB || 4096,
                    uvThreadpoolSize: state.scan.recommendations?.uvThreadpoolSize || 8,
                    renderDepth: state.scan.recommendations?.renderDepth || 3,
                    skipPermanentBackup: !autoPermEnabled,
                    permanentBackupMaxMB: getPreferredPermanentCapMB(),
                    permanentBackupMaxCount: getPreferredPermanentMaxCount(),
                },
            });
            if (res.cancelled) return;
            if (!res.ok) {
                showToast('Lỗi khi cài lại sạch từ gốc ST: ' + (res.error || 'Không xác định'), 'error', 7000);
                return;
            }
            if (res.updatedScan) renderScanReport(res.updatedScan);
            if (Array.isArray(res.permanentBackups)) {
                state.permanentBackups = res.permanentBackups;
                refreshPermanentBackupViews(ctx);
            }
            const card = $('applyResultCard');
            card.classList.remove('hidden');
            const cbCount = res.cleanBaseReport?.counts?.reset || 0;
            $('applySummaryPills').innerHTML = `
              <span class="pill pill-green">Đã vá: ${res.summary.applied}</span>
              <span class="pill pill-gray">Bỏ qua: ${res.summary.skipped}</span>
              ${res.summary.incompatible ? `<span class="pill pill-amber">Lệch bản: ${res.summary.incompatible}</span>` : ''}
              ${res.summary.failed ? `<span class="pill pill-red">Lỗi: ${res.summary.failed}</span>` : ''}
            `;
            $('applyBanner').innerHTML = `<div>🧹</div><div style="flex:1;">
              <strong>Cài lại sạch từ gốc ST hoàn tất!</strong>
              Đã khôi phục gốc sạch cho <b>${cbCount}</b> file code lõi rồi áp lại 1 lượt mới nhất.
              ${res.backupId ? ` Sao lưu trước khi làm tại <code>_st_optimizer_backups/${esc(res.backupId)}</code>.` : ''}
              ${res.permanentBackup?.ok ? `<br>🛡️ Kho Backup Vĩnh Viễn: <code>_st_permanent_backups/${esc(res.permanentBackup.id)}</code>.` : ''}
            </div>`;
            $('applyResultsList').innerHTML = (res.results || []).map(r => {
                const badge = r.status === 'applied'
                    ? '<span class="pill pill-green">Thành công</span>'
                    : (r.status === 'failed' ? '<span class="pill pill-red">Lỗi</span>' : (r.status === 'incompatible' ? '<span class="pill pill-amber">Lệch bản</span>' : '<span class="pill pill-gray">Bỏ qua</span>'));
                return `<div class="result-row">${badge}<div><strong>${esc(r.id)}</strong>: ${esc(r.message)}</div></div>`;
            }).join('');
            card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        } catch (err) {
            showToast('Lỗi kết nối khi cài lại sạch từ gốc ST: ' + (err?.message || 'Không xác định'), 'error', 7000);
        } finally {
            btn.textContent = 'Cài lại sạch';
        }
    });
}

async function loadSystem(refresh = false) {
    try {
        const res = await api('/api/system' + (refresh ? '?refresh=1' : ''));
        if (res.ok) {
            if (res.toolVersion) applyToolVersion(res.toolVersion);
            state.system = res.system;
            renderHardware(res.system);
            refreshBrowserGpuPanel(ctx).catch(() => {});
        } else {
            $('hwGrid').innerHTML = `<div class="hw-tile"><div class="hw-label">Lỗi đọc phần cứng</div><div class="hw-val" style="color:#fca5a5;">${esc(res.error || 'Không xác định')}</div></div>`;
        }
    } catch (err) {
        $('hwGrid').innerHTML = `<div class="hw-tile"><div class="hw-label">Lỗi kết nối</div><div class="hw-val" style="color:#fca5a5;">${esc(err?.message || 'Không kết nối được máy chủ.')}</div></div>`;
    }
}

async function loadAutoFind() {
    const row = $('autoFindRow');
    try {
        const res = await api('/api/auto-find');
        if (res.ok && res.installs?.length) {
            row.innerHTML = '<span style="font-size: 12.5px; color: var(--text-dim);">✨ Tự tìm thấy trên máy:</span>' +
                res.installs.map(ins =>
                    `<button class="autofind-pill" data-path="${esc(ins.path)}">📁 ${esc(ins.path)} (v${esc(ins.version)})</button>`,
                ).join('');
            row.querySelectorAll('.autofind-pill').forEach(btn => {
                btn.addEventListener('click', () => {
                    $('stPathInput').value = btn.dataset.path;
                    runScan();
                });
            });
            if (!$('stPathInput').value.trim()) {
                $('stPathInput').value = res.installs[0].path;
            }
            loadChatImportCharacters(ctx, $('stPathInput').value.trim());
            await refreshPermanentBackupViews(ctx, { fetchFresh: true });
        } else if (!res.ok) {
            row.innerHTML = `<span style="font-size: 12.5px; color: #fca5a5;">❌ ${esc(res.error || 'Không tự tìm được thư mục SillyTavern.')}</span>`;
            refreshPermanentBackupViews(ctx);
        } else {
            row.innerHTML = '<span style="font-size: 12.5px; color: var(--text-dim);">💡 Bấm "Chọn Thư Mục..." hoặc dán đường dẫn tới thư mục gốc SillyTavern (nơi chứa server.js).</span>';
            refreshPermanentBackupViews(ctx);
        }
    } catch (err) {
        row.innerHTML = `<span style="font-size: 12.5px; color: #fca5a5;">❌ Lỗi kết nối khi tự tìm SillyTavern: ${esc(err?.message || 'Không rõ')}</span>`;
        refreshPermanentBackupViews(ctx);
    }
}

const ctx = {
    $,
    state,
    browseState,
    renderScanReport,
    runScan,
    setBusyLock,
    runWithBusy,
    postMutation,
};

$('btnRefreshHw').addEventListener('click', () => loadSystem(true));
$('btnBrowse').addEventListener('click', async () => {
    if (state.system?.platform !== 'win32') {
        openWebFolderBrowser(ctx, $('stPathInput').value.trim());
        return;
    }
    $('btnBrowse').disabled = true;
    try {
        const res = await api('/api/browse-folder', { method: 'POST', body: '{}' });
        if (res.ok && res.path) {
            $('stPathInput').value = res.path;
            runScan();
        } else if (!res.ok) {
            $('scanError').textContent = res.error || 'Không mở được hộp thoại chọn thư mục.';
            $('scanError').classList.remove('hidden');
        }
    } catch (err) {
        $('scanError').textContent = 'Lỗi mở hộp thoại chọn thư mục: ' + (err?.message || 'Không xác định');
        $('scanError').classList.remove('hidden');
    } finally {
        $('btnBrowse').disabled = false;
    }
});
$('btnScan').addEventListener('click', runScan);
$('stPathInput').addEventListener('change', () => {
    refreshPermanentBackupViews(ctx, { fetchFresh: true });
});
$('userHandleSelect').addEventListener('change', runScan);
$('stPathInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') runScan(); });

$('btnSelectRecommended').addEventListener('click', () => {
    document.querySelectorAll('.fix-cb:not(:disabled)').forEach(cb => { cb.checked = cb.dataset.rec === '1'; });
    updateSelectedCount();
});
$('btnDeselectAll').addEventListener('click', () => {
    document.querySelectorAll('.fix-cb:not(:disabled)').forEach(cb => { cb.checked = false; });
    updateSelectedCount();
});
async function runRecoverGitConflicts() {
    if (!state.scan || state.isBusy) return;
    if (!(await showConfirm('🛠️ Cứu xung đột Git & Cài lại LagFix sạch:\n• Tự sao lưu các file bị lỗi trước khi sửa.\n• Trả sạch các file code lõi dính dấu <<<<<<< về bản Git HEAD chuẩn rồi cài lại LagFix.\n• Tuyệt đối KHÔNG đụng data/, chat, card, config.yaml.\n\nTiếp tục?', { title: 'Cứu xung đột Git', confirmText: 'Khôi phục & Cài lại' }))) return;
    const btn = $('btnRecoverGitConflicts');
    await runWithBusy(async () => {
        if (btn) btn.innerHTML = '<span class="spinner"></span> Đang cứu xung đột...';
        try {
            const res = await postMutation('/api/recover-git-conflicts', {
                stPath: state.scan.stPath,
                userHandle: state.scan.userHandle,
                options: {
                    isAndroid: Boolean(state.system?.isAndroid),
                    memoryCacheCapacity: $('optMemoryCache').value,
                    v8MaxOldSpaceMB: Number($('optServerMaxRam').value) || state.scan.recommendations?.v8MaxOldSpaceMB || 4096,
                    uvThreadpoolSize: state.scan.recommendations?.uvThreadpoolSize || 8,
                    renderDepth: state.scan.recommendations?.renderDepth || 3,
                },
            });
            if (res.cancelled) return;
            if (!res.ok) {
                showToast('Lỗi cứu xung đột Git: ' + (res.error || 'Không xác định'), 'error', 7000);
                return;
            }
            if (res.updatedScan) renderScanReport(res.updatedScan);
            showToast(`Đã cứu sạch ${res.recoveredFiles?.length || 0} file xung đột Git và cài lại ST-LagFix sạch!`, 'success', 6000);
        } catch (err) {
            showToast('Lỗi kết nối khi cứu xung đột Git: ' + (err?.message || 'Không xác định'), 'error', 7000);
        } finally {
            if (btn) btn.textContent = 'Cứu xung đột Git & Cài lại LagFix sạch';
        }
    });
}

async function runSafeStUpdateUi() {
    if (!state.scan || state.isBusy) return;
    if (state.scan.stRunning) {
        showToast('🚨 SillyTavern đang chạy! Hãy đóng hẳn cửa sổ SillyTavern trước khi cập nhật an toàn.', 'warning', 6000);
        return;
    }
    if (!(await showConfirm('🔄 Cập nhật SillyTavern An Toàn:\n• Đảm bảo đã tắt hẳn cửa sổ SillyTavern.\n• Tool sẽ trả sạch file lõi → chạy git pull --ff-only (không bao giờ dính autostash xung đột) → cài lại ST-LagFix sạch.\n• Dữ liệu data/, chat, card, config.yaml được giữ nguyên 100%.\n\nTiếp tục?', { title: 'Cập nhật SillyTavern An Toàn', confirmText: 'Cập nhật ngay' }))) return;
    const btn = $('btnSafeStUpdate');
    await runWithBusy(async () => {
        btn.innerHTML = '<span class="spinner"></span> Đang cập nhật ST...';
        try {
            const res = await postMutation('/api/safe-update-st', {
                stPath: state.scan.stPath,
                userHandle: state.scan.userHandle,
                options: {
                    isAndroid: Boolean(state.system?.isAndroid),
                    memoryCacheCapacity: $('optMemoryCache').value,
                    v8MaxOldSpaceMB: Number($('optServerMaxRam').value) || state.scan.recommendations?.v8MaxOldSpaceMB || 4096,
                    uvThreadpoolSize: state.scan.recommendations?.uvThreadpoolSize || 8,
                    renderDepth: state.scan.recommendations?.renderDepth || 3,
                },
            });
            if (res.cancelled) return;
            if (!res.ok) {
                showToast('Cập nhật ST An Toàn chưa hoàn tất: ' + (res.error || 'Không xác định'), 'error', 7000);
                return;
            }
            if (res.updatedScan) renderScanReport(res.updatedScan);
            showToast(`Hoàn tất cập nhật ST an toàn (${res.beforeVersion || '?'} → ${res.afterVersion || '?'}). Đã tự cài lại ST-LagFix sạch!`, 'success', 6000);
        } catch (err) {
            showToast('Lỗi kết nối khi cập nhật ST An Toàn: ' + (err?.message || 'Không xác định'), 'error', 7000);
        } finally {
            btn.textContent = 'Cập nhật ST An Toàn';
        }
    });
}

$('btnApply').addEventListener('click', runApply);
$('btnSafeStUpdate')?.addEventListener('click', runSafeStUpdateUi);
$('btnCleanReinstall')?.addEventListener('click', runCleanReinstall);

$('applyBanner').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    if (btn.dataset.action === 'download-log') downloadCurrentLog(ctx);
    else if (btn.dataset.action === 'open-log-modal') openLogModal(ctx);
});

$('btnInstallBun').addEventListener('click', async () => {
    if (state.isBusy) return;
    const ui = getPlatformUi(state.system);
    if (!(await showConfirm('Tải và cài đặt Bun từ trang chính chủ https://bun.sh?\n(Quá trình mất khoảng 10–30 giây tùy tốc độ mạng, không ảnh hưởng gì tới Node.js đang có.)', { title: 'Cài đặt Bun', confirmText: 'Tải & Cài đặt' }))) return;
    const btn = $('btnInstallBun');
    const msg = $('bunActionMsg');
    await runWithBusy(async () => {
        btn.innerHTML = '<span class="spinner"></span> Đang tải &amp; cài Bun...';
        msg.style.color = 'var(--text-dim)';
        msg.textContent = `Đang chạy trình cài đặt chính chủ ${ui.bunInstallCmd || 'bun.sh'}...`;
        try {
            const res = await postMutation('/api/install-bun', {});
            if (res.system) {
                state.system = res.system;
                renderHardware(res.system);
            }
            if (res.ok) {
                msg.style.color = '#6ee7b7';
                msg.textContent = `🎉 Cài đặt thành công Bun v${res.bun?.version || ''}! Bây giờ bạn có thể tạo và chạy ${ui.bunLauncher}.`;
            } else {
                msg.style.color = '#fca5a5';
                msg.textContent = '❌ ' + (res.error || 'Cài Bun thất bại (xem chi tiết trong Nhật Ký Log).');
                btn.dataset.prevDisabled = '0';
                btn.textContent = '⬇️ Thử cài đặt Bun lại';
            }
        } catch (err) {
            msg.style.color = '#fca5a5';
            msg.textContent = '❌ Lỗi kết nối khi cài Bun: ' + (err?.message || 'Không rõ');
            btn.dataset.prevDisabled = '0';
            btn.textContent = '⬇️ Cài đặt Bun tự động (chính chủ bun.sh)';
        }
    });
});

$('btnToggleUltraLite').addEventListener('click', async () => {
    if (!state.scan || state.isBusy) return;
    if (state.scan.stRunning) {
        const proceed = await showConfirm('🚨 CẢNH BÁO: SillyTavern đang chạy trên cổng ' + state.scan.config.port + '!\nHãy ĐÓNG cửa sổ SillyTavern trước khi Bật/Tắt Chế Độ Siêu Đơn Giản để tránh ST ghi đè ngược lại settings.json.\n\nBấm Hủy để tắt ST trước (Khuyên dùng), hoặc Tiếp tục nếu bạn chắc chắn.', { title: 'SillyTavern đang chạy', confirmText: 'Vẫn tiếp tục', isDanger: true });
        if (!proceed) return;
    }
    const nextEnable = !Boolean(state.scan.ultraLite?.enabled);
    const btn = $('btnToggleUltraLite');
    const msg = $('ultraLiteMsg');
    await runWithBusy(async () => {
        btn.innerHTML = `<span class="spinner"></span> Đang ${nextEnable ? 'bật' : 'tắt'} Chế Độ Siêu Đơn Giản...`;
        try {
            const res = await postMutation('/api/ultra-lite', {
                stPath: state.scan.stPath,
                userHandle: state.scan.userHandle,
                enabled: nextEnable,
                forceWhenRunning: Boolean(state.scan.stRunning),
            });
            if (res.cancelled) return;
            if (res.ok) {
                if (res.updatedScan) renderScanReport(res.updatedScan);
                const ui = getPlatformUi(state.system);
                const launcher = ui.isAndroid ? 'bash start-fast.sh' : `${ui.nodeLauncher} / ${ui.bunLauncher}`;
                msg.className = 'alert alert-green';
                msg.style.cssText = 'margin-top: 10px; margin-bottom: 0; padding: 9px 12px; font-size: 12.6px;';
                msg.innerHTML = `<div>${nextEnable ? '🥔' : '✅'}</div><div><strong>${esc(res.message)}</strong><br>👉 Hãy mở lại SillyTavern bằng <code>${esc(launcher)}</code> và nhấn <strong>${esc(ui.reloadKey)}</strong> trên trình duyệt. (Có thể bật/tắt lại ngay trong <b>Extensions → ⚡ ST-SpeedBoost</b>!)</div>`;
                msg.classList.remove('hidden');
            } else {
                msg.className = 'alert alert-red';
                msg.style.cssText = 'margin-top: 10px; margin-bottom: 0; padding: 9px 12px; font-size: 12.6px;';
                msg.textContent = '❌ ' + (res.error || 'Thao tác thất bại');
                msg.classList.remove('hidden');
            }
        } catch (err) {
            msg.className = 'alert alert-red';
            msg.style.cssText = 'margin-top: 10px; margin-bottom: 0; padding: 9px 12px; font-size: 12.6px;';
            msg.textContent = '❌ Lỗi kết nối: ' + (err?.message || 'Không xác định');
            msg.classList.remove('hidden');
        } finally {
            if (state.scan) {
                const isEn = Boolean(state.scan.ultraLite?.enabled);
                btn.className = isEn ? 'btn-ultra-off' : 'btn-ultra-on';
                btn.textContent = isEn ? '🔌 Tắt Chế Độ Siêu Đơn Giản (Về Bình Thường)' : '🥔 Bật Chế Độ Siêu Đơn Giản';
            }
        }
    });
});

$('btnInstallProfiler').addEventListener('click', async () => {
    if (!state.scan || state.isBusy) return;
    const msg = $('profilerMsg');
    await runWithBusy(async () => {
        try {
            const res = await postMutation('/api/profiler/install', {
                stPath: state.scan.stPath,
                userHandle: state.scan.userHandle,
            });
            if (res.ok) {
                msg.style.color = '#6ee7b7';
                msg.textContent = '✅ ' + res.message;
                if (res.updatedScan) renderScanReport(res.updatedScan);
            } else {
                msg.style.color = '#fca5a5';
                msg.textContent = '❌ ' + (res.error || 'Không cài được ST-SpeedBoost & LagLog');
            }
        } catch (err) {
            msg.style.color = '#fca5a5';
            msg.textContent = '❌ Lỗi kết nối: ' + (err?.message || 'Không xác định');
        }
    });
});

$('btnRemoveProfiler').addEventListener('click', async () => {
    if (!state.scan || state.isBusy) return;
    if (!(await showConfirm('Gỡ extension ST-SpeedBoost & LagLog khỏi SillyTavern?', { title: 'Gỡ extension', confirmText: 'Gỡ ngay', isDanger: true }))) return;
    const msg = $('profilerMsg');
    await runWithBusy(async () => {
        try {
            const res = await postMutation('/api/profiler/remove', {
                stPath: state.scan.stPath,
                userHandle: state.scan.userHandle,
            });
            if (res.ok) {
                msg.style.color = '#cbd5e1';
                msg.textContent = '🗑️ ' + res.message;
                if (res.updatedScan) renderScanReport(res.updatedScan);
            } else {
                msg.style.color = '#fca5a5';
                msg.textContent = '❌ ' + (res.error || 'Gỡ thất bại');
            }
        } catch (err) {
            msg.style.color = '#fca5a5';
            msg.textContent = '❌ Lỗi kết nối: ' + (err?.message || 'Không xác định');
        }
    });
});

$('optServerMaxRam').addEventListener('change', () => {
    if (!state.scan) return;
    const rec = state.scan.recommendations || {};
    const clamped = clampServerRamInput($('optServerMaxRam').value, rec);
    const warnEl = $('serverRamWarn');
    $('optServerMaxRam').value = String(clamped.valueMB);
    if (clamped.warnKind === 'min') {
        warnEl.className = 'alert alert-amber';
        warnEl.textContent = `⚠️ Trần RAM Server tối thiểu là ${clamped.minSafe.toLocaleString('vi-VN')} MB để SillyTavern chạy ổn định.`;
        warnEl.classList.remove('hidden');
    } else if (clamped.warnKind === 'max') {
        const ui = getPlatformUi(state.system);
        warnEl.className = 'alert alert-amber';
        warnEl.textContent = `⚠️ Máy của bạn (${state.system?.ram?.totalGB || '?'} GB RAM) chỉ cho phép đặt Trần RAM Server ST tối đa ${clamped.maxSafe.toLocaleString('vi-VN')} MB (${(clamped.maxSafe / 1024).toFixed(1)} GB) để chừa RAM an toàn cho ${ui.osName} & trình duyệt — đã tự khóa về ${clamped.maxSafe.toLocaleString('vi-VN')} MB!`;
        warnEl.classList.remove('hidden');
    } else {
        warnEl.className = 'alert alert-amber hidden';
    }
    const isAndr = Boolean(state.system?.isAndroid);
    $('serverRamSub').textContent = formatServerRamSub(clamped.valueMB, rec, clamped.maxSafe, isAndr);
});

$('btnSaveServerRam').addEventListener('click', async () => {
    if (!state.scan || state.isBusy) return;
    const btn = $('btnSaveServerRam');
    const warnEl = $('serverRamWarn');
    await runWithBusy(async () => {
        btn.textContent = '⏳ Đang lưu...';
        try {
            const res = await postMutation('/api/save-server-ram', {
                stPath: state.scan.stPath,
                userHandle: state.scan.userHandle,
                v8MaxOldSpaceMB: Number($('optServerMaxRam').value),
                memoryCacheCapacity: $('optMemoryCache').value,
            });
            if (res.cancelled) return;
            const ui = getPlatformUi(state.system);
            if (res.ok) {
                if (res.updatedScan) renderScanReport(res.updatedScan);
                warnEl.className = 'alert alert-green';
                warnEl.style.cssText = 'width:100%; margin:4px 0 0; padding:8px 12px; font-size:12.5px;';
                const restartFiles = ui.isAndroid ? 'bash start-fast.sh' : `${ui.nodeLauncher} / ${ui.bunLauncher}`;
                warnEl.textContent = `✅ Đã lưu Trần RAM Server ST = ${res.clampedRamMB.toLocaleString('vi-VN')} MB (${(res.clampedRamMB / 1024).toFixed(1)} GB) & RAM Cache thẻ = ${$('optMemoryCache').value}! Hãy tắt rồi mở lại ST bằng ${restartFiles} để áp dụng ngay.`;
                warnEl.classList.remove('hidden');
            } else {
                warnEl.className = 'alert alert-red';
                warnEl.style.cssText = 'width:100%; margin:4px 0 0; padding:8px 12px; font-size:12.5px;';
                warnEl.textContent = '❌ ' + (res.error || 'Lưu thất bại');
                warnEl.classList.remove('hidden');
            }
        } catch (err) {
            warnEl.className = 'alert alert-red';
            warnEl.style.cssText = 'width:100%; margin:4px 0 0; padding:8px 12px; font-size:12.5px;';
            warnEl.textContent = '❌ Lỗi kết nối: ' + (err?.message || 'Không xác định');
            warnEl.classList.remove('hidden');
        } finally {
            btn.textContent = 'Lưu Trần RAM';
        }
    });
});

$('btnCreateBunBat').addEventListener('click', async () => {
    if (!state.scan) {
        showToast('Hãy chọn và quét thư mục SillyTavern trước!', 'warning');
        return;
    }
    if (state.isBusy) return;
    const ui = getPlatformUi(state.system);
    const btn = $('btnCreateBunBat');
    const msg = $('bunActionMsg');
    let createdOk = false;
    let updatedScanPresent = false;
    await runWithBusy(async () => {
        btn.innerHTML = `<span class="spinner"></span> Đang tạo ${esc(ui.bunLauncher)}...`;
        try {
            const res = await postMutation('/api/create-bun-launcher', {
                stPath: state.scan.stPath,
                userHandle: state.scan.userHandle,
                v8MaxOldSpaceMB: Number($('optServerMaxRam').value) || state.scan.recommendations?.v8MaxOldSpaceMB || 4096,
            });
            if (res.ok) {
                createdOk = true;
                msg.style.color = '#6ee7b7';
                msg.textContent = `✅ Đã tạo / nâng cấp ${ui.bunLauncher}${ui.bunAlt ? ` & ${ui.bunAlt.replace(/^bash /, '')}` : ''} (đồng bộ 100% NODE_ENV=production + UV_THREADPOOL_SIZE + Trần RAM BUN_JSC + ST_SERVER_RAM_BUDGET_MB)! Lưu ý: luôn mở ST bằng ${ui.bunLauncher} hoặc ${ui.nodeLauncher}, không dùng ${ui.oldLauncher} cũ.`;
                if (res.updatedScan) {
                    updatedScanPresent = true;
                    renderScanReport(res.updatedScan);
                }
            } else {
                msg.style.color = '#fca5a5';
                msg.textContent = '❌ ' + (res.error || `Không tạo được ${ui.bunLauncher}`);
            }
        } catch (err) {
            msg.style.color = '#fca5a5';
            msg.textContent = '❌ Lỗi kết nối khi tạo launcher Bun: ' + (err?.message || 'Không rõ');
        } finally {
            if (!updatedScanPresent) {
                btn.dataset.prevDisabled = '0';
                btn.textContent = createdOk
                    ? `✅ Đã tạo ${ui.bunLauncher}`
                    : `📝 Tạo / nâng cấp ${ui.bunLauncher} (có UV_THREADPOOL_SIZE)`;
            }
        }
    });
});

$('btnShutdown').addEventListener('click', async () => {
    if (!(await showConfirm('Tắt ứng dụng ST-LagFix Optimizer?', { title: 'Tắt Tool', confirmText: 'Tắt Tool', isDanger: true }))) return;
    await api('/api/shutdown', { method: 'POST', body: '{}' }).catch(() => {});
    document.body.innerHTML = '<div style="display:grid;place-items:center;height:100vh;color:#9aa9cc;font-family:Segoe UI,sans-serif;text-align:center;"><div><h2 style="color:#eaf0ff;margin-bottom:8px;">✅ Đã tắt ST-LagFix Optimizer</h2><p>Bạn có thể đóng tab trình duyệt này.</p></div></div>';
});

initBrowserPanel(ctx);
initChatToolsPanel(ctx);
initModals(ctx);
initV10Panels(ctx);
refreshPermanentBackupViews(ctx);

(async () => {
    await loadSystem();
    await loadAutoFind();
})();

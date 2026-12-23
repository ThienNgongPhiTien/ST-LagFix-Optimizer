import { api, esc } from './api-client.mjs';
import { getBrowserCompatPresentation } from './dashboard-model.mjs';
import { showConfirm, showToast } from './modals.mjs';

/**
 * Collects client-side browser, WebGL renderer, heap limit, and rAF cadence signals.
 */
export async function runBrowserLiveProbe() {
    const ua = navigator.userAgent || '';
    let browserName = 'Unknown Browser';
    let browserVersion = '';
    let bitness = null;
    try {
        if (navigator.userAgentData?.getHighEntropyValues) {
            const hev = await navigator.userAgentData.getHighEntropyValues(['architecture', 'bitness', 'fullVersionList', 'platformVersion']);
            bitness = hev.bitness || null;
            const brands = hev.fullVersionList || navigator.userAgentData.brands || [];
            const pick = brands.find(b => /Edge|Opera|Brave|CocCoc|Chrome/i.test(b.brand) && !/Not/i.test(b.brand)) || brands[0];
            if (pick) {
                browserName = pick.brand;
                browserVersion = pick.version || '';
            }
        }
    } catch {}
    if (browserName === 'Unknown Browser') {
        if (/CocCocBrowser\/([\d.]+)/i.test(ua)) { browserName = 'Cốc Cốc'; browserVersion = RegExp.$1; }
        else if (/Edg\/([\d.]+)/i.test(ua)) { browserName = 'Microsoft Edge'; browserVersion = RegExp.$1; }
        else if (/OPR\/([\d.]+)/i.test(ua)) { browserName = 'Opera'; browserVersion = RegExp.$1; }
        else if (navigator.brave && /Chrome\/([\d.]+)/i.test(ua)) { browserName = 'Brave'; browserVersion = RegExp.$1; }
        else if (/Firefox\/([\d.]+)/i.test(ua)) { browserName = 'Mozilla Firefox'; browserVersion = RegExp.$1; }
        else if (/Chrome\/([\d.]+)/i.test(ua)) { browserName = 'Google Chrome'; browserVersion = RegExp.$1; }
        else if (/Version\/([\d.]+).*Safari/i.test(ua)) { browserName = 'Safari'; browserVersion = RegExp.$1; }
    } else if (/CocCocBrowser/i.test(ua)) {
        browserName = 'Cốc Cốc';
    }

    let webglAvailable = false;
    let webglVendor = '';
    let webglRenderer = '';
    try {
        const c = document.createElement('canvas');
        const gl = c.getContext('webgl2') || c.getContext('webgl') || c.getContext('experimental-webgl');
        if (gl) {
            webglAvailable = true;
            const dbg = gl.getExtension('WEBGL_debug_renderer_info');
            webglVendor = String(dbg ? gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR) || '');
            webglRenderer = String(dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER) || '');
            const lose = gl.getExtension('WEBGL_lose_context');
            if (lose) lose.loseContext();
        }
    } catch {}

    const heapLimitMB = performance?.memory?.jsHeapSizeLimit ? +(performance.memory.jsHeapSizeLimit / 1048576).toFixed(0) : null;
    const heapUsedMB = performance?.memory?.usedJSHeapSize ? +(performance.memory.usedJSHeapSize / 1048576).toFixed(1) : null;

    const rafDts = [];
    await new Promise((resolve) => {
        let last = performance.now();
        let count = 0;
        function step(now) {
            if (count > 0) rafDts.push(now - last);
            last = now;
            if (++count <= 18) requestAnimationFrame(step);
            else resolve();
        }
        requestAnimationFrame(step);
    });
    const sortedRaf = [...rafDts].sort((a, b) => a - b);
    const medRaf = sortedRaf[Math.floor(sortedRaf.length / 2)] || 16.67;
    const estHz = Math.round(1000 / medRaf);

    return {
        browserName,
        browserVersion,
        engine: /Firefox/i.test(browserName) ? 'Gecko' : (/Safari/i.test(browserName) ? 'WebKit' : 'Blink/Chromium'),
        bitness,
        userAgent: ua,
        webglAvailable,
        webglVendor,
        webglRenderer,
        heapLimitMB,
        heapUsedMB,
        estHz,
        medRafMs: +medRaf.toFixed(1),
    };
}

/**
 * Probes live browser capabilities and delegates classification to POST /api/browser/classify.
 */
export async function refreshBrowserGpuPanel(ctx) {
    const { $, state } = ctx;
    const probe = await runBrowserLiveProbe();
    state.browserProbe = probe;

    const classification = await api('/api/browser/classify', {
        method: 'POST',
        body: JSON.stringify({ probe }),
    }).catch(() => ({
        ok: false,
        status: 'ok',
        gpuMode: 'unknown',
        bitnessEstimate: 'Không xác định',
        findings: [],
        matchedAudit: null,
        audit: null,
    }));

    const audit = classification.audit || null;
    state.browserAudit = audit;
    const sys = state.system;
    const matchedAudit = classification.matchedAudit || null;
    const pres = getBrowserCompatPresentation(classification, probe);

    const badge = $('browserCompatBadge');
    badge.className = 'pill ' + pres.pillClass;
    badge.textContent = pres.pillText;

    $('browserProbeGrid').innerHTML = `
      <div class="hw-tile">
        <div class="hw-label">Trình Duyệt Đang Mở</div>
        <div class="hw-val">${esc(probe.browserName)} ${esc(probe.browserVersion)}</div>
        <div class="hw-sub">${esc(probe.engine)} • ${esc(classification.bitnessEstimate || 'Không xác định')}</div>
      </div>
      <div class="hw-tile">
        <div class="hw-label">GPU Renderer (WebGL Live)</div>
        <div class="hw-val" style="font-size:12.8px;">${esc(probe.webglRenderer || 'WebGL bị tắt')}</div>
        <div class="hw-sub">${esc(pres.gpuRoleLabel)}${probe.webglVendor ? ' • ' + esc(probe.webglVendor) : ''}</div>
      </div>
      <div class="hw-tile">
        <div class="hw-label">JS Heap &amp; rAF Nhịp Khung Hình</div>
        <div class="hw-val">${probe.heapUsedMB !== null ? `${probe.heapUsedMB} / ${probe.heapLimitMB} MB` : 'Không lộ performance.memory'}</div>
        <div class="hw-sub">Ước tính rAF ~${probe.estHz} Hz (${probe.medRafMs} ms) — không luôn bằng Hz màn hình thật</div>
      </div>
      <div class="hw-tile">
        <div class="hw-label">Cấu Hình Trình Duyệt (OS Read-Only)</div>
        <div class="hw-val" style="font-size:12.8px;">${audit?.browsers?.length ? audit.browsers.map(b => `${esc(b.name)}${b.gpuPreference === 2 ? ' ⚡(GPU rời)' : ''}`).join(', ') : (audit?.platform === 'android' ? 'Android Mobile Tab' : 'Không đọc được từ OS')}</div>
        <div class="hw-sub">${matchedAudit ? `HWA: ${matchedAudit.hardwareAccelerationEnabled === false ? 'TẮT' : 'BẬT'} • SleepingTabs: ${matchedAudit.sleepingTabsEnabled === true ? 'BẬT' : 'Tắt/Mặc định'}` : 'Chỉ đọc khóa hiệu năng, không đọc dữ liệu cá nhân'}</div>
      </div>
    `;

    $('browserFindingsBox').innerHTML = (classification.findings || []).map(f => {
        const aCls = f.severity === 'critical' ? 'alert-red' : (f.severity === 'warning' ? 'alert-amber' : 'alert-green');
        const ico = f.severity === 'critical' ? '🚨' : (f.severity === 'warning' ? '⚠️' : '✅');
        return `<div class="alert ${aCls}" style="margin-bottom:0; font-size:12.6px;">
          <div>${ico}</div>
          <div><strong>${esc(f.title)}</strong><br>
          <span style="color:#cbd5e1;">Bằng chứng: <code>${esc(f.evidence)}</code></span><br>
          ${esc(f.explanation)}<br>
          <span style="color:#7dd3fc;">👉 ${esc(f.actionHint)}</span></div>
        </div>`;
    }).join('');

    const isAndroid = Boolean(sys?.isAndroid || audit?.platform === 'android');
    const isWin = !isAndroid && (sys?.platform === 'win32' || audit?.platform === 'win32');
    const browsers = audit?.browsers || [];
    const gpuPrefRow = $('gpuPrefFixRow');
    const shortcutRow = $('browserShortcutRow');

    if (isWin && browsers.filter(b => b.chromium).length > 0) {
        gpuPrefRow.classList.remove('hidden');
        $('gpuPrefBrowserSelect').innerHTML = browsers.filter(b => b.chromium).map(b =>
            `<option value="${esc(b.exePath)}" data-name="${esc(b.name)}">${esc(b.name)}${b.gpuPreference === 2 ? ' (Đã ép GPU rời)' : ''}</option>`,
        ).join('');
        const activeBackup = (audit?.backups || []).find(bk => !bk.restoredAt);
        const rbBtn = $('btnRollbackGpuPref');
        if (activeBackup) {
            rbBtn.dataset.backupId = activeBackup.id;
            rbBtn.classList.remove('hidden');
            rbBtn.textContent = `↩️ Hoàn tác (${activeBackup.browserName})`;
        } else {
            rbBtn.classList.add('hidden');
        }
    } else {
        gpuPrefRow.classList.add('hidden');
    }

    if (isAndroid) {
        shortcutRow.classList.add('hidden');
    } else {
        shortcutRow.classList.remove('hidden');
        const isMac = (sys?.platform === 'darwin' || audit?.platform === 'darwin');
        $('shortcutTitleText').textContent = `🚀 Tạo Shortcut Mở SillyTavern Tối Ưu (${isMac ? 'Mo-ST-Web-Muot.command' : 'Mo-ST-Web-Muot.bat'})`;
        const chromiums = browsers.filter(b => b.chromium);
        const browserSel = $('shortcutBrowserSelect');
        const prevBrowser = browserSel.value;
        browserSel.innerHTML = chromiums.length
            ? chromiums.map(b => `<option value="${esc(b.exePath)}">${esc(b.name)}</option>`).join('')
            : '<option value="">Trình duyệt mặc định</option>';
        if (prevBrowser && chromiums.some(b => b.exePath === prevBrowser)) {
            browserSel.value = prevBrowser;
        }
        document.querySelectorAll('.shortcut-flag-cb').forEach(cb => {
            if (cb.dataset.userTouched === '1') return;
            if (cb.value === '--disable-features=SkiaGraphite') cb.checked = pres.suggestSkia;
            if (cb.value === '--disable-smooth-scrolling') cb.checked = pres.suggestSmooth;
        });
    }
}

/**
 * Binds event listeners for the Browser/GPU Probe, GPU preference controls, shortcut builder, and chrome://gpu analyzer.
 */
export function initBrowserPanel(ctx) {
    const { $ } = ctx;

    $('btnRefreshBrowserProbe').addEventListener('click', async () => {
        const btn = $('btnRefreshBrowserProbe');
        btn.disabled = true;
        try {
            await refreshBrowserGpuPanel(ctx);
        } catch (err) {
            const box = $('browserFindingsBox');
            if (box) {
                box.innerHTML = `<div class="alert alert-red" style="margin-bottom:0; font-size:12.6px;"><div>❌</div><div><strong>Không quét lại được trình duyệt:</strong> ${esc(err?.message || 'Lỗi kết nối')}</div></div>`;
            }
        } finally {
            btn.disabled = false;
        }
    });

    document.querySelectorAll('.js-copy-uri').forEach(btn => {
        btn.addEventListener('click', async () => {
            const uri = btn.dataset.uri || '';
            const orig = btn.textContent;
            try {
                await navigator.clipboard.writeText(uri);
                btn.textContent = '✅ Đã copy!';
                setTimeout(() => { btn.textContent = orig; }, 1400);
            } catch {
                prompt('Copy đường dẫn này dán vào thanh địa chỉ trình duyệt:', uri);
            }
        });
    });

    $('btnApplyGpuPref').addEventListener('click', async () => {
        const sel = $('gpuPrefBrowserSelect');
        const exePath = sel?.value || '';
        const browserName = sel?.selectedOptions?.[0]?.dataset?.name || 'Trình duyệt';
        if (!exePath) return;
        if (!(await showConfirm(`Xác nhận đặt GPU Preference = High Performance (GPU rời) cho ${browserName}?\n\nFile: ${exePath}\nTool sẽ tự sao lưu giá trị Registry cũ trước khi ghi và luôn có nút Hoàn tác.`, { title: 'Đặt GPU Preference', confirmText: 'Áp dụng' }))) return;
        const btn = $('btnApplyGpuPref');
        const msg = $('gpuPrefMsg');
        btn.disabled = true;
        try {
            const res = await api('/api/browser/gpu-preference', {
                method: 'POST',
                body: JSON.stringify({ exePath, browserName, preference: 2 }),
            });
            if (res.ok) {
                msg.style.color = '#6ee7b7';
                msg.textContent = `✅ Đã lưu High Performance (${res.newValue}) & sao lưu (${res.backupId}). Hãy ĐÓNG TOÀN BỘ cửa sổ ${browserName} và mở lại để áp dụng!`;
                await refreshBrowserGpuPanel(ctx);
            } else {
                msg.style.color = '#fca5a5';
                msg.textContent = '❌ ' + (res.error || 'Không lưu được GPU Preference.');
            }
        } catch (err) {
            msg.style.color = '#fca5a5';
            msg.textContent = '❌ ' + (err?.message || 'Lỗi kết nối khi lưu GPU Preference.');
        } finally {
            btn.disabled = false;
        }
    });

    $('btnRollbackGpuPref').addEventListener('click', async () => {
        const btn = $('btnRollbackGpuPref');
        const backupId = btn.dataset.backupId || '';
        const msg = $('gpuPrefMsg');
        if (!backupId) return;
        if (!(await showConfirm('Hoàn tác cấu hình GPU Preference của trình duyệt về nguyên trạng trước đó?', { title: 'Hoàn tác GPU Preference', confirmText: 'Hoàn tác' }))) return;
        btn.disabled = true;
        try {
            const res = await api('/api/browser/gpu-preference/rollback', {
                method: 'POST',
                body: JSON.stringify({ backupId }),
            });
            if (res.ok) {
                msg.style.color = '#7dd3fc';
                msg.textContent = `↩️ Đã khôi phục nguyên trạng GPU Preference (${res.restoredExisted ? res.restoredValue : 'đã xóa khóa mới thêm'}). Khởi động lại trình duyệt để áp dụng.`;
                await refreshBrowserGpuPanel(ctx);
            } else {
                msg.style.color = '#fca5a5';
                msg.textContent = '❌ ' + (res.error || 'Hoàn tác thất bại.');
            }
        } catch (err) {
            msg.style.color = '#fca5a5';
            msg.textContent = '❌ ' + (err?.message || 'Lỗi kết nối khi hoàn tác GPU Preference.');
        } finally {
            btn.disabled = false;
        }
    });

    document.querySelectorAll('.shortcut-flag-cb').forEach((cb) => {
        cb.addEventListener('change', () => {
            cb.dataset.userTouched = '1';
        });
    });

    $('btnCreateBrowserShortcut').addEventListener('click', async () => {
        const stPath = $('stPathInput').value.trim();
        if (!stPath) {
            showToast('Hãy chọn hoặc quét thư mục SillyTavern trước!', 'warning');
            return;
        }
        const browserExe = $('shortcutBrowserSelect').value || '';
        const port = Number($('shortcutPortInput').value) || 8000;
        const isolatedProfile = Boolean($('shortcutIsolatedCb').checked);
        const flags = [...document.querySelectorAll('.shortcut-flag-cb:checked')].map(el => el.value);
        const btn = $('btnCreateBrowserShortcut');
        const msg = $('browserShortcutMsg');
        btn.disabled = true;
        try {
            const res = await api('/api/browser/create-shortcut', {
                method: 'POST',
                body: JSON.stringify({ stPath, browserExe, port, flags, isolatedProfile }),
            });
            if (res.ok) {
                msg.style.color = '#6ee7b7';
                msg.innerHTML = `✅ Đã tạo <code>${esc(res.filePath)}</code>${res.flags?.length || res.appliedFlags?.length ? ` với cờ <code>${esc((res.appliedFlags || []).join(' '))}</code>` : ' (không thêm cờ thừa)'}. Hãy mở ST server trước rồi chạy shortcut này!`;
            } else {
                msg.style.color = '#fca5a5';
                msg.textContent = '❌ ' + (res.error || 'Tạo shortcut thất bại.');
            }
        } catch (err) {
            msg.style.color = '#fca5a5';
            msg.textContent = '❌ ' + (err?.message || 'Lỗi kết nối khi tạo shortcut.');
        } finally {
            btn.disabled = false;
        }
    });

    $('btnClearGpuLog').addEventListener('click', () => {
        $('gpuLogInput').value = '';
        $('gpuLogMsg').textContent = '';
        $('gpuLogResultBox').classList.add('hidden');
        $('gpuLogResultBox').innerHTML = '';
    });

    $('btnAnalyzeGpuLog').addEventListener('click', async () => {
        const rawText = $('gpuLogInput').value || '';
        const msg = $('gpuLogMsg');
        const box = $('gpuLogResultBox');
        if (!rawText.trim()) {
            msg.style.color = '#fca5a5';
            msg.textContent = 'Vui lòng dán nội dung log từ chrome://gpu hoặc edge://gpu trước.';
            return;
        }
        const btn = $('btnAnalyzeGpuLog');
        btn.disabled = true;
        try {
            const res = await api('/api/browser/analyze-gpu-log', {
                method: 'POST',
                body: JSON.stringify({ rawText }),
            });
            if (!res.ok) {
                msg.style.color = '#fca5a5';
                msg.textContent = '❌ ' + (res.error || 'Phân tích thất bại.');
                return;
            }
            msg.style.color = '#7dd3fc';
            msg.textContent = `✅ Đã phân tích (${res.findings?.length || 0} mục kết luận chi tiết).`;
            const s = res.summary || {};
            const sumHtml = s.chromeVersion || s.skiaBackend || s.activeGpu ? `
              <div class="hw-grid" style="margin-bottom:10px;">
                <div class="hw-tile"><div class="hw-label">Trình Duyệt &amp; OS</div><div class="hw-val" style="font-size:12.5px;">${esc(s.chromeVersion || 'N/A')}</div><div class="hw-sub">${esc(s.osVersion || '')}</div></div>
                <div class="hw-tile"><div class="hw-label">GPU Đang Hoạt Động (*ACTIVE*)</div><div class="hw-val" style="font-size:12.5px;">${esc(s.activeGpu?.raw || s.glRenderer || 'N/A')}</div><div class="hw-sub">Display: ${esc(s.displayType || 'N/A')}</div></div>
                <div class="hw-tile"><div class="hw-label">Skia Backend &amp; Crash Count</div><div class="hw-val" style="font-size:12.5px;">${esc(s.skiaBackend || 'N/A')}</div><div class="hw-sub">GPU Crash: ${s.crashCount !== null ? esc(s.crashCount) : 'N/A'} • Workarounds: ${esc(s.workaroundsCount || 0)}</div></div>
              </div>` : '';
            const fHtml = (res.findings || []).map(f => {
                const aCls = f.severity === 'critical' ? 'alert-red' : (f.severity === 'warning' ? 'alert-amber' : 'alert-green');
                const ico = f.severity === 'critical' ? '🚨' : (f.severity === 'warning' ? '⚠️' : 'ℹ️');
                return `<div class="alert ${aCls}" style="margin-bottom:8px; font-size:12.5px; line-height:1.5;">
                  <div>${ico}</div>
                  <div>
                    <strong>1. Phát hiện:</strong> ${esc(f.what)}<br>
                    <strong>2. Nguyên nhân có thể:</strong> ${esc(f.cause)}<br>
                    <strong>3. Mức độ:</strong> <code>${esc(String(f.severity || '').toUpperCase())}</code><br>
                    <strong>4. Ảnh hưởng trực tiếp SillyTavern:</strong> ${esc(f.affectsSillyTavern)}<br>
                    <strong>5. Cách khắc phục:</strong> ${esc(f.howToFix)}<br>
                    <strong>6. Cách xác minh:</strong> ${esc(f.howToVerify)}
                  </div>
                </div>`;
            }).join('');
            box.innerHTML = sumHtml + fHtml;
            box.classList.remove('hidden');
        } catch (err) {
            msg.style.color = '#fca5a5';
            msg.textContent = '❌ ' + (err?.message || 'Lỗi kết nối khi phân tích log GPU.');
        } finally {
            btn.disabled = false;
        }
    });
}

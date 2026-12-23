// @ts-check
import { api, esc } from './api-client.mjs';

/** @typedef {import('./main.mjs').UiContext} UiContext */

/**
 * Formats a percentage delta pill badge.
 * @param {number | null | undefined} pct
 * @param {boolean} [higherIsBetter]
 * @returns {string}
 */
function fmtDeltaBadge(pct, higherIsBetter = false) {
    if (pct === null || pct === undefined || !Number.isFinite(pct)) return '';
    if (pct === 0) return '<span class="pill pill-gray">0%</span>';
    const good = higherIsBetter ? pct > 0 : pct < 0;
    const sign = pct > 0 ? '+' : '';
    return `<span class="pill ${good ? 'pill-green' : 'pill-amber'}">${sign}${pct}%</span>`;
}

/**
 * Formats a numeric telemetry metric with an optional unit suffix.
 * @param {number | null | undefined} val
 * @param {string} [unit]
 * @returns {string}
 */
function fmtMetricVal(val, unit = '') {
    if (val === null || val === undefined || !Number.isFinite(val)) return 'Chưa có';
    return `${val}${unit}`;
}

/**
 * Renders dry-run preflight compatibility and parity check results.
 * @param {UiContext} ctx
 * @param {{ ok?: boolean, status?: string | number, durationMs?: number, error?: string, summary?: Record<string, number>, items?: Array<Record<string, any>>, incompatibleFiles?: Array<Record<string, any>>, parityFailures?: Array<Record<string, any>> } | null | undefined} res
 * @returns {void}
 */
export function renderPreflightResult(ctx, res) {
    const { $ } = ctx;
    const box = $('preflightResultBox');
    if (!box) return;
    if (!res || (!res.ok && res.error)) {
        box.className = 'alert alert-red';
        box.innerHTML = `<div>❌</div><div><strong>Không chạy thử được:</strong> ${esc(res?.error || 'Lỗi không rõ')}</div>`;
        box.classList.remove('hidden');
        return;
    }

    const s = res.summary || {};
    const incompatFiles = Array.isArray(res.incompatibleFiles) ? res.incompatibleFiles : [];
    const parityFailures = Array.isArray(res.parityFailures) ? res.parityFailures : [];
    const issueCount = Math.max(s.incompatible || 0, incompatFiles.length, parityFailures.length) + (s.failed || 0);
    /** @type {Record<'green' | 'yellow' | 'red', { cls: string, icon: string, title: string }>} */
    const statusMap = {
        green: {
            cls: 'alert-green',
            icon: '🟢',
            title: `Xanh — ${s.ready || 0} gói sẵn sàng cài mượt 100% (đã đối chiếu đồng bộ, 0 byte chạm ổ đĩa, ${res.durationMs || 0} ms)`,
        },
        yellow: {
            cls: 'alert-amber',
            icon: '🟡',
            title: `Vàng — Phát hiện ${issueCount || 1} phần chưa đồng bộ hoặc khác phiên bản ST (nên bấm "🧹 Cài lại sạch từ gốc ST")`,
        },
        red: {
            cls: 'alert-red',
            icon: '🔴',
            title: `Đỏ — Phát hiện ${s.failed || issueCount || 1} lỗi khi chạy thử (không ghi gì ra ổ đĩa)`,
        },
    };
    const meta = (typeof res.status === 'string' && res.status in statusMap)
        ? statusMap[/** @type {'green'|'yellow'|'red'} */ (res.status)]
        : statusMap.yellow;

    const itemLines = (res.items || [])
        .filter(i => i.status === 'incompatible' || i.status === 'failed')
        .map(n => `<li><strong>${esc(n.title)}:</strong> ${esc(n.message || n.status)}</li>`);
    const fileLines = incompatFiles.map(
        f => `<li><strong>${esc(f.rel || f.checkId || 'File khác bản')}:</strong> ${esc(f.needle || 'Khác định dạng / anchor phiên bản ST')}</li>`,
    );
    const parityLines = parityFailures.map(
        p => `<li><strong>[Lệch quét-vá] ${esc(p.title || p.id)}:</strong> Sau khi vá thử vẫn báo <code>${esc(p.actual)}</code></li>`,
    );
    const detailLines = [...itemLines, ...fileLines, ...parityLines];
    const detailHtml = detailLines.length
        ? `<ul class="check-details" style="margin-top:6px;">${detailLines.join('')}</ul>`
        : '';

    box.className = `alert ${meta.cls}`;
    box.style.marginTop = '12px';
    box.innerHTML = `
      <div>${meta.icon}</div>
      <div style="flex:1;">
        <div><strong>${meta.title}</strong></div>
        <div style="font-size:12.4px; margin-top:4px; opacity:0.95;">
          Sẵn sàng cài: <b>${s.ready || 0}</b> • Đã có sẵn: <b>${s.alreadyApplied || 0}</b> • Bỏ qua: <b>${s.skipped || 0}</b> • Lỗi/lệch bản: <b>${issueCount}</b>
        </div>
        ${detailHtml}
      </div>
    `;
    box.classList.remove('hidden');
}

/**
 * Renders the 3-second Save-Safety audit checklist and status banner.
 * @param {UiContext} ctx
 * @param {SaveSafetyAuditResult | { ok: false, error?: string } | null | undefined} res
 * @returns {void}
 */
export function renderSaveSafetyAudit(ctx, res) {
    const { $ } = ctx;
    const box = $('saveSafetyResultBox');
    if (!box) return;
    if (!res || !('checks' in res) || (!res.ok && res.error)) {
        box.className = 'alert alert-red';
        box.innerHTML = `<div>❌</div><div><strong>Lỗi kiểm tra an toàn Save:</strong> ${esc(res?.error || 'Không rõ')}</div>`;
        box.classList.remove('hidden');
        return;
    }

    const cls = res.status === 'pass' ? 'alert-green' : (res.status === 'warn' ? 'alert-amber' : 'alert-red');
    const icon = res.status === 'pass' ? '🛡️' : (res.status === 'warn' ? '⚠️' : '🚨');
    const title = res.status === 'pass'
        ? `An toàn tuyệt đối (${res.passedCount}/${res.totalCount} chốt chặn đạt • ${res.durationMs || 0} ms)`
        : `Cảnh báo bảo vệ Save (${res.passedCount}/${res.totalCount} chốt chặn đạt)`;

    const rowsHtml = (res.checks || []).map(c => {
        const badge = c.status === 'pass'
            ? '<span class="pill pill-green">Đạt</span>'
            : (c.status === 'warn' ? '<span class="pill pill-amber">Lưu ý</span>' : '<span class="pill pill-red">Thiếu</span>');
        return `<li style="margin-bottom:5px;">${badge} <strong>${esc(c.title)}:</strong> <span style="opacity:0.9;">${esc(c.detail)}</span></li>`;
    }).join('');

    box.className = `alert ${cls}`;
    box.style.marginTop = '12px';
    box.innerHTML = `
      <div>${icon}</div>
      <div style="flex:1;">
        <div style="margin-bottom:6px;"><strong>${title}</strong></div>
        <ul style="list-style:none; font-size:12.4px; margin:0; padding:0;">${rowsHtml}</ul>
      </div>
    `;
    box.classList.remove('hidden');
}

/**
 * Renders Before/After technical telemetry metrics collected from SillyTavern.
 * @param {UiContext} ctx
 * @param {{ ok?: boolean, count?: number, latest?: TelemetrySnapshot | null, baseline?: TelemetrySnapshot | null, deltas?: Record<string, number | null>, surfaceMismatch?: boolean } | null | undefined} summary
 * @param {{ manual?: boolean, isUnchanged?: boolean }} [options]
 * @returns {void}
 */
export function renderTelemetrySummary(ctx, summary, { manual = false, isUnchanged = false } = {}) {
    const { $, state } = ctx;
    const card = $('telemetryCard');
    const grid = $('telemetryMetricsGrid');
    const note = $('telemetryStatusNote');
    if (!card || !grid || !note) return;

    if (!summary || !summary.ok || summary.count === 0 || !summary.latest) {
        note.dataset.lastKey = '0:0';
        const checkedHint = manual
            ? ` (Đã kiểm tra lúc ${new Date().toLocaleTimeString('vi-VN')} — chưa nhận được mốc đo mới.)`
            : '';
        note.textContent = `Chưa có số liệu đo từ SillyTavern — hãy mở/F5 SillyTavern và giữ tab hiển thị ~10 giây rồi bấm Làm mới để xem tốc độ Trước / Sau trên máy bạn.${checkedHint}`;
        grid.innerHTML = `
          <div class="metric-box"><div class="m-label">Mở SillyTavern</div><div class="m-val">Chờ đo</div><div class="m-sub">Tự gửi khi mở ST</div></div>
          <div class="metric-box"><div class="m-label">Độ mượt cuộn (FPS)</div><div class="m-val">Chờ đo</div><div class="m-sub">Không tốn CPU nền</div></div>
          <div class="metric-box"><div class="m-label">Đứng hình lâu nhất</div><div class="m-val">Chờ đo</div><div class="m-sub">Long Task ms</div></div>
          <div class="metric-box"><div class="m-label">RAM Tab &amp; DOM</div><div class="m-val">Chờ đo</div><div class="m-sub">Không đọc nội dung chat</div></div>
        `;
        return;
    }

    const base = summary.baseline || summary.latest;
    const cur = summary.latest;
    const d = summary.deltas || {};
    const timeStr = new Date(cur.timestamp).toLocaleString('vi-VN');
    note.dataset.lastKey = `${summary.count}:${cur.timestamp || 0}`;
    /** @param {string} s @returns {string} */
    const surfaceLabel = (s) => (s === 'chat' ? 'Đang mở chat' : (s === 'home' ? 'Màn hình chính' : 'Chưa rõ ngữ cảnh'));
    const curSurf = surfaceLabel(cur.surface);
    const baseSurf = surfaceLabel(base.surface);
    const mismatchHint = summary.surfaceMismatch
        ? ` • ⚠️ Khác ngữ cảnh (${curSurf} vs mốc Trước: ${baseSurf}) — ẩn % lệch để tránh hiểu nhầm; bấm "📌 Đặt mốc Trước" nếu muốn so từ hiện tại.`
        : (cur.surface ? ` • Ngữ cảnh: ${curSurf}` : '');
    const staleVersionHint = (state?.toolVersion && cur.toolVersion && cur.toolVersion !== state.toolVersion)
        ? ` • Mốc đo cũ từ v${cur.toolVersion} (hiện tại: v${state.toolVersion})`
        : '';
    const singleHint = summary.count === 1
        ? ' • Cần thêm 1 mốc đo mới từ ST để tính % Trước / Sau.'
        : '';
    const unchangedHint = (manual && isUnchanged)
        ? ` • Đã kiểm tra lúc ${new Date().toLocaleTimeString('vi-VN')}: chưa có mốc đo mới (hãy mở/F5 ST, giữ tab hiển thị ~10 giây và kiểm tra không bật "Chế độ Tương thích v9").`
        : '';
    note.textContent = `Đã ghi ${summary.count} mốc đo (chỉ lưu số đo kỹ thuật, 0 nội dung chat) • Lần đo mới nhất: ${timeStr}${mismatchHint}${staleVersionHint}${singleHint}${unchangedHint}`;

    const p95Sub = cur.p95FrameMs !== null && cur.p95FrameMs !== undefined
        ? ` • P95 khung: ${cur.p95FrameMs} ms`
        : '';
    const appReadySub = cur.appReadyMs !== null && cur.appReadyMs !== undefined
        ? ` • Lõi sẵn sàng: ${cur.appReadyMs} ms`
        : '';

    grid.innerHTML = `
      <div class="metric-box">
        <div class="m-label">Thời gian mở ST</div>
        <div class="m-val">${fmtMetricVal(cur.bootMs, ' ms')} ${fmtDeltaBadge(d.bootMsPct, false)}</div>
        <div class="m-sub">Mốc Trước: ${fmtMetricVal(base.bootMs, ' ms')}${appReadySub}</div>
      </div>
      <div class="metric-box">
        <div class="m-label">Độ mượt (FPS)</div>
        <div class="m-val">${fmtMetricVal(cur.avgFps, ' FPS')} ${fmtDeltaBadge(d.avgFpsPct, true)}</div>
        <div class="m-sub">Mốc Trước: ${fmtMetricVal(base.avgFps, ' FPS')}${p95Sub}</div>
      </div>
      <div class="metric-box">
        <div class="m-label">Khựng lâu nhất</div>
        <div class="m-val">${fmtMetricVal(cur.maxLongTaskMs, ' ms')} ${fmtDeltaBadge(d.maxLongTaskPct, false)}</div>
        <div class="m-sub">Mốc Trước: ${fmtMetricVal(base.maxLongTaskMs, ' ms')}</div>
      </div>
      <div class="metric-box">
        <div class="m-label">DOM / RAM Trình duyệt</div>
        <div class="m-val">${fmtMetricVal(cur.domNodes, ' node')} ${fmtDeltaBadge(d.domNodesPct, false)}</div>
        <div class="m-sub">Heap: ${fmtMetricVal(cur.jsHeapMB, ' MB')} • Trước: ${fmtMetricVal(base.domNodes, ' node')}</div>
      </div>
    `;
}

/**
 * Fetches latest telemetry summary from `/api/telemetry/summary` and updates the card.
 * @param {UiContext} ctx
 * @param {{ manual?: boolean }} [options]
 * @returns {Promise<void>}
 */
export async function refreshTelemetrySummary(ctx, { manual = false } = {}) {
    const { $, state } = ctx;
    if (!state.scan?.stPath) return;
    const note = $('telemetryStatusNote');
    const prevKey = note?.dataset?.lastKey || '';
    try {
        const res = await api('/api/telemetry/summary', {
            method: 'POST',
            body: JSON.stringify({ stPath: state.scan.stPath }),
        });
        if (!res.ok) {
            if (note) note.textContent = `⚠️ Không tải được số liệu đo thực tế: ${res.error || 'Lỗi không rõ'}`;
            return;
        }
        const nextKey = `${res.count || 0}:${res.latest?.timestamp || 0}`;
        renderTelemetrySummary(ctx, res, { manual, isUnchanged: Boolean(prevKey && prevKey === nextKey) });
    } catch (err) {
        if (note) note.textContent = `⚠️ Lỗi kết nối khi tải số liệu đo: ${err?.message || 'Không rõ'}`;
    }
}

/**
 * Binds event listeners for dry-run preflight, Save-Safety audit, and telemetry controls.
 * @param {UiContext} ctx
 * @returns {void}
 */
export function initV10Panels(ctx) {
    const { $, state } = ctx;

    $('btnPreflight')?.addEventListener('click', async () => {
        if (!state.scan) return;
        const scan = state.scan;
        const selectedIds = [...document.querySelectorAll('.fix-cb:checked:not(:disabled)')].map(cb => /** @type {HTMLElement} */ (cb).dataset.id);
        if (selectedIds.length === 0) {
            renderPreflightResult(ctx, {
                ok: true,
                status: 'yellow',
                durationMs: 0,
                summary: { total: 0, ready: 0, alreadyApplied: 0, skipped: 0, incompatible: 0, failed: 0 },
                items: [{ title: 'Chưa chọn mục tối ưu', status: 'incompatible', message: 'Bạn chưa tích chọn gói tối ưu nào ở danh sách trên để chạy thử.' }],
                incompatibleFiles: [],
            });
            return;
        }
        const btn = /** @type {HTMLButtonElement | null} */ ($('btnPreflight'));
        if (btn) {
            btn.disabled = true;
            btn.innerHTML = '<span class="spinner"></span> Đang chạy thử...';
        }
        try {
            const optMemSel = /** @type {HTMLSelectElement | null} */ ($('optMemoryCache'));
            const srvRamIn = /** @type {HTMLInputElement | null} */ ($('optServerMaxRam'));
            const res = await api('/api/preflight', {
                method: 'POST',
                body: JSON.stringify({
                    stPath: scan.stPath,
                    userHandle: scan.userHandle,
                    selectedIds,
                    options: {
                        isAndroid: Boolean(state.system?.isAndroid),
                        memoryCacheCapacity: optMemSel?.value,
                        v8MaxOldSpaceMB: Number(srvRamIn?.value) || scan.recommendations?.v8MaxOldSpaceMB || 4096,
                        uvThreadpoolSize: scan.recommendations?.uvThreadpoolSize || 8,
                        renderDepth: scan.recommendations?.renderDepth || 3,
                    },
                }),
            });
            renderPreflightResult(ctx, res);
        } catch (err) {
            renderPreflightResult(ctx, { ok: false, error: err?.message || 'Lỗi kết nối chạy thử' });
        } finally {
            if (btn) {
                btn.disabled = false;
                btn.textContent = '🧪 Chạy thử trong RAM';
            }
        }
    });

    $('btnSaveSafetyAudit')?.addEventListener('click', async () => {
        if (!state.scan) return;
        const scan = state.scan;
        const btn = /** @type {HTMLButtonElement | null} */ ($('btnSaveSafetyAudit'));
        if (btn) {
            btn.disabled = true;
            btn.innerHTML = '<span class="spinner"></span> Đang kiểm định...';
        }
        try {
            const res = await api('/api/save-safety-audit', {
                method: 'POST',
                body: JSON.stringify({
                    stPath: scan.stPath,
                    userHandle: scan.userHandle,
                }),
            });
            renderSaveSafetyAudit(ctx, /** @type {SaveSafetyAuditResult | { ok: false, error?: string }} */ (res));
        } catch (err) {
            renderSaveSafetyAudit(ctx, { ok: false, error: err?.message || 'Lỗi kết nối kiểm định save' });
        } finally {
            if (btn) {
                btn.disabled = false;
                btn.textContent = '🛡️ Kiểm tra An toàn Save (3 giây)';
            }
        }
    });

    $('btnRefreshTelemetry')?.addEventListener('click', async () => {
        const btn = /** @type {HTMLButtonElement | null} */ ($('btnRefreshTelemetry'));
        if (btn) {
            btn.disabled = true;
            btn.textContent = 'Đang làm mới...';
        }
        try {
            await refreshTelemetrySummary(ctx, { manual: true });
        } finally {
            if (btn) {
                btn.disabled = false;
                btn.textContent = 'Làm mới số liệu';
            }
        }
    });

    $('btnPinTelemetryBaseline')?.addEventListener('click', async () => {
        if (!state.scan?.stPath) return;
        const btn = /** @type {HTMLButtonElement | null} */ ($('btnPinTelemetryBaseline'));
        const note = $('telemetryStatusNote');
        if (btn) btn.disabled = true;
        try {
            const res = await api('/api/telemetry/mark-baseline', {
                method: 'POST',
                body: JSON.stringify({ stPath: state.scan.stPath, mode: 'latest' }),
            });
            if (!res.ok) {
                if (note) note.textContent = `⚠️ Không đặt được mốc Trước: ${res.error || 'Lỗi không rõ'}`;
                return;
            }
            await refreshTelemetrySummary(ctx);
        } catch (err) {
            if (note) note.textContent = `⚠️ Lỗi kết nối khi đặt mốc Trước: ${err?.message || 'Không rõ'}`;
        } finally {
            if (btn) btn.disabled = false;
        }
    });

    $('btnClearTelemetry')?.addEventListener('click', async () => {
        if (!state.scan?.stPath) return;
        const btn = /** @type {HTMLButtonElement | null} */ ($('btnClearTelemetry'));
        const note = $('telemetryStatusNote');
        if (btn) btn.disabled = true;
        try {
            const res = await api('/api/telemetry/mark-baseline', {
                method: 'POST',
                body: JSON.stringify({ stPath: state.scan.stPath, mode: 'clear' }),
            });
            if (!res.ok) {
                if (note) note.textContent = `⚠️ Không xóa được lịch sử đo: ${res.error || 'Lỗi không rõ'}`;
                return;
            }
            await refreshTelemetrySummary(ctx);
        } catch (err) {
            if (note) note.textContent = `⚠️ Lỗi kết nối khi xóa lịch sử đo: ${err?.message || 'Không rõ'}`;
        } finally {
            if (btn) btn.disabled = false;
        }
    });
}

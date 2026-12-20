import { sanitizeLogText } from './report-log.mjs';
import { GLOSSARY_TERMS } from '../modules/plain-glossary.mjs';

function escHtml(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

const GROUP_LABELS = {
    optimizer: 'Nội bộ & Khôi phục',
    'live-st': 'Server & An toàn Save',
    crud: 'Nhập / Mở / Xóa Thẻ-Lore-Preset',
    'save-lag': 'Bảo toàn Save & Đo Lag',
    'live-browser': 'Trình Duyệt Thật & Di Động',
    general: 'Khác',
};

function renderDetailsTableHtml(rows = []) {
    if (!Array.isArray(rows) || rows.length === 0) return '';
    const body = rows.map((row) => {
        const badge = row.status === 'pass'
            ? '<span style="background:#064e3b;color:#6ee7b7;padding:2px 7px;border-radius:999px;font-size:11px;font-weight:700;">ĐẠT</span>'
            : (row.status === 'warn'
                ? '<span style="background:#451a03;color:#fde68a;padding:2px 7px;border-radius:999px;font-size:11px;font-weight:700;">CẢNH BÁO</span>'
                : (row.status === 'missing'
                    ? '<span style="background:#334155;color:#cbd5e1;padding:2px 7px;border-radius:999px;font-size:11px;font-weight:700;">CHƯA CÓ</span>'
                    : '<span style="background:#7f1d1d;color:#fca5a5;padding:2px 7px;border-radius:999px;font-size:11px;font-weight:700;">LỖI</span>'));
        return `
          <tr>
            <td>${escHtml(row.category)}</td>
            <td>${escHtml(row.cardName || '—')}</td>
            <td style="font-family:monospace;">${row.sizeMB !== undefined && row.sizeMB !== '—' ? escHtml(`${row.sizeMB} MB`) : '—'}</td>
            <td style="font-family:monospace;">${row.openMs ? escHtml(`${row.openMs} ms`) : '—'}</td>
            <td style="font-family:monospace;">${row.mesCount ? escHtml(`${row.mesCount}`) : '0'}</td>
            <td style="font-family:monospace;">${escHtml(row.scrollText || '—')}</td>
            <td>${badge}${row.note ? ` <span style="color:#9aa9cc;font-size:11.5px;">${escHtml(row.note)}</span>` : ''}</td>
          </tr>
        `;
    }).join('');
    return `
      <table style="margin-top:8px;background:#0e1528;border:1px solid #253358;border-radius:8px;">
        <thead>
          <tr><th>Loại thẻ</th><th>Tên thẻ</th><th>Dung lượng</th><th>Mở thẻ</th><th>Tin</th><th>Cuộn</th><th>Trạng thái</th></tr>
        </thead>
        <tbody>${body}</tbody>
      </table>
    `;
}

/**
 * Generates a self-contained offline Vietnamese HTML report for any Bug Hunter result object.
 */
export function buildBugHuntHtmlReport(report = {}) {
    const r = report || {};
    const results = Array.isArray(r.results) ? r.results : [];
    const ts = r.timestamp ? new Date(r.timestamp).toLocaleString('vi-VN') : new Date().toLocaleString('vi-VN');
    const overallBadge = r.failed > 0
        ? `<span style="background:#7f1d1d;color:#fecaca;padding:4px 10px;border-radius:999px;font-weight:700;">Phát hiện ${r.failed} lỗi</span>`
        : `<span style="background:#064e3b;color:#a7f3d0;padding:4px 10px;border-radius:999px;font-weight:700;">An toàn (${r.passed || 0}/${r.total || 0} đạt)</span>`;

    const rowsHtml = results.map((item) => {
        const badgeStyle = item.status === 'pass'
            ? 'background:#064e3b;color:#6ee7b7;'
            : (item.status === 'fail'
                ? 'background:#7f1d1d;color:#fca5a5;'
                : 'background:#451a03;color:#fde68a;');
        const label = item.status === 'pass' ? 'ĐẠT' : (item.status === 'fail' ? 'LỖI' : 'BỎ QUA');
        const grp = GROUP_LABELS[item.group] || item.group || 'Khác';
        const diagHtml = item.diagnostics
            ? `<div style="font-family:monospace;font-size:11.5px;color:#cbd5e1;background:#0b1020;border:1px solid #253358;border-radius:6px;padding:6px 8px;margin-top:6px;">${escHtml(sanitizeLogText(JSON.stringify(item.diagnostics)))}</div>`
            : '';
        const shotHtml = item.screenshot
            ? `<div style="margin-top:8px;"><div style="font-size:11.5px;color:#fca5a5;margin-bottom:4px;">Ảnh chụp lúc xảy ra lỗi:</div><img src="${escHtml(item.screenshot)}" alt="Screenshot lỗi" style="max-width:460px;width:100%;border-radius:8px;border:1px solid #7f1d1d;" /></div>`
            : '';
        return `
          <tr>
            <td><span style="${badgeStyle}padding:3px 9px;border-radius:999px;font-size:12px;font-weight:700;">${label}</span></td>
            <td style="font-family:monospace;font-size:12.5px;color:#93c5fd;">${escHtml(item.id)}</td>
            <td>${escHtml(grp)}</td>
            <td>
              <div style="font-weight:600;color:#f8fafc;">${escHtml(item.title)}</div>
              <div style="font-size:12.5px;color:${item.status === 'fail' ? '#fca5a5' : '#9aa9cc'};margin-top:4px;white-space:pre-wrap;">${escHtml(sanitizeLogText(item.message))}</div>
              ${renderDetailsTableHtml(item.detailsTable)}
              ${diagHtml}
              ${shotHtml}
            </td>
            <td style="font-family:monospace;text-align:right;white-space:nowrap;">${Number(item.durationMs) || 0} ms</td>
          </tr>
        `;
    }).join('');

    const perf = r.perfMetrics || null;
    const perfHtml = perf
        ? `<div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
        <h2 style="margin:0;font-size:16px;">📊 Thông Số Hiệu Năng Thực Tế ${r.perfGrade?.label ? `<span style="font-size:13px;color:#6ee7b7;margin-left:8px;">(${escHtml(r.perfGrade.label)})</span>` : ''}</h2>
      </div>
      <div class="grid">
        <div class="stat"><div class="k">Mở trang (Boot)</div><div class="v">${perf.bootMs ?? '—'} ms</div></div>
        <div class="stat"><div class="k">FPS Cuộn (Med / Min)</div><div class="v" style="color:#6ee7b7;">${perf.scrollFpsMed ?? '—'} / ${perf.scrollFpsMin ?? '—'} FPS</div></div>
        <div class="stat"><div class="k">Frame Time (Med/P95/Max)</div><div class="v" style="font-size:16px;">${perf.medFrameMs ?? '—'} / ${perf.p95FrameMs ?? '—'} / ${perf.maxFrameMs ?? '—'} ms</div></div>
        <div class="stat"><div class="k">TBT / Long Tasks</div><div class="v" style="font-size:17px;">${perf.tbtMs ?? 0} ms (${perf.longTaskCount ?? 0})</div></div>
        <div class="stat"><div class="k">RAM JS Heap / DOM</div><div class="v" style="font-size:17px;">${perf.heapMB ?? '—'} MB • ${perf.domNodes ?? '—'}</div></div>
        <div class="stat"><div class="k">Iframes / GPU</div><div class="v" style="font-size:16px;">${perf.iframes ?? '—'} • ${escHtml(perf.gpuType || 'unknown')}</div></div>
      </div>
    </div>`
        : '';

    const suggList = Array.isArray(r.suggestions) ? r.suggestions : [];
    const suggHtml = suggList.length
        ? `<div class="card">
      <h2 style="margin:0 0 10px;font-size:16px;">💡 Gợi Ý Sửa Ngay</h2>
      ${suggList.map((s) => `<div style="margin-bottom:8px;padding:10px 12px;border-radius:10px;background:#17213d;border:1px solid ${s.severity === 'critical' ? '#ef4444' : (s.severity === 'warn' ? '#f59e0b' : '#10b981')};"><div style="font-weight:700;">${escHtml(s.title)}</div><div style="font-size:12.5px;color:#cbd5e1;margin-top:3px;">${escHtml(s.reason)}</div><div style="font-size:12.5px;color:#a7f3d0;margin-top:4px;">👉 ${escHtml(s.action)}</div></div>`).join('')}
    </div>`
        : '';

    const glossaryHtml = `<details class="card">
      <summary style="cursor:pointer;font-weight:700;font-size:15px;">📖 Giải thích từng thông số &amp; thuật ngữ (dành cho người không biết code)</summary>
      <div style="margin-top:12px;display:grid;gap:10px;">
        ${GLOSSARY_TERMS.map((g) => `<div style="padding:10px 12px;background:#17213d;border:1px solid #253358;border-radius:10px;"><div style="font-weight:700;color:#93c5fd;">${escHtml(g.term)} — <span style="color:#e2e8f0;font-weight:500;">${escHtml(g.shortTitle)}</span></div><div style="font-size:12.5px;color:#cbd5e1;margin-top:4px;">${escHtml(g.meaning)}</div><div style="font-size:12px;color:#9aa9cc;margin-top:3px;"><i>Ví dụ:</i> ${escHtml(g.analogy)}</div><div style="font-size:12px;color:#6ee7b7;margin-top:3px;"><b>Tốt:</b> ${escHtml(g.goodRange)} | <span style="color:#fde68a;"><b>Cảnh báo:</b> ${escHtml(g.warnRange)}</span></div><div style="font-size:12px;color:#c7d2fe;margin-top:2px;"><b>Cách xử lý:</b> ${escHtml(g.howToFix)}</div></div>`).join('')}
      </div>
    </details>`;

    return `<!DOCTYPE html>
<html lang="vi">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>Báo cáo Săn Bug — ST-LagFix Bug Hunter</title>
<style>
  body { font-family: 'Segoe UI', system-ui, sans-serif; background: #0b1020; color: #eaf0ff; margin: 0; padding: 28px 18px; line-height: 1.5; }
  .wrap { max-width: 1120px; margin: 0 auto; }
  .card { background: #121a30; border: 1px solid #253358; border-radius: 14px; padding: 20px; margin-bottom: 18px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 12px; margin-top: 14px; }
  .stat { background: #17213d; border: 1px solid #253358; border-radius: 10px; padding: 12px; }
  .stat .k { font-size: 12px; color: #9aa9cc; }
  .stat .v { font-size: 22px; font-weight: 700; margin-top: 2px; }
  table { width: 100%; border-collapse: collapse; margin-top: 10px; }
  th, td { border-bottom: 1px solid #253358; padding: 9px 8px; text-align: left; vertical-align: top; font-size: 13px; }
  th { color: #9aa9cc; font-size: 11.5px; text-transform: uppercase; letter-spacing: 0.4px; }
</style>
</head>
<body>
  <div class="wrap">
    <div class="card">
      <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:12px;">
        <div>
          <h1 style="margin:0;font-size:21px;">🐞 Báo cáo Kiểm Tra Thực Tế — ST-LagFix Bug Hunter v${escHtml(r.version || '10.2.0')}</h1>
          <div style="font-size:13px;color:#9aa9cc;margin-top:4px;">
            Thư mục ST: <code>${escHtml(sanitizeLogText(r.stPath || 'Chế độ Offline'))}</code> • Thẻ: <code>${escHtml(r.selectedCard || 'auto6')}</code> • Timeout: <code>${escHtml(String(r.timeoutScale ?? 1.5))}x</code> • Lúc: ${escHtml(ts)}
          </div>
        </div>
        ${overallBadge}
      </div>
      <div class="grid">
        <div class="stat"><div class="k">Tổng kịch bản</div><div class="v">${r.total || 0}</div></div>
        <div class="stat"><div class="k">Đạt (PASS)</div><div class="v" style="color:#10b981;">${r.passed || 0}</div></div>
        <div class="stat"><div class="k">Lỗi (FAIL)</div><div class="v" style="color:#ef4444;">${r.failed || 0}</div></div>
        <div class="stat"><div class="k">Tổng thời gian</div><div class="v">${((Number(r.durationMs) || 0) / 1000).toFixed(2)}s</div></div>
      </div>
    </div>
    ${perfHtml}
    ${suggHtml}
    <div class="card">
      <table>
        <thead>
          <tr><th>Trạng thái</th><th>Mã kịch bản</th><th>Nhóm</th><th>Nội dung &amp; Chi tiết</th><th style="text-align:right;">Thời gian</th></tr>
        </thead>
        <tbody>${rowsHtml || '<tr><td colspan="5">Chưa có dữ liệu chạy kiểm tra.</td></tr>'}</tbody>
      </table>
    </div>
    ${glossaryHtml}
  </div>
</body>
</html>`;
}

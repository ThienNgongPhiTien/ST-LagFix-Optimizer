import { TOOL_VERSION } from '../modules/logger.mjs';

/**
 * Redacts personal home directories, user handles, API keys, and sensitive tokens from Bug Hunter logs.
 */
export function sanitizeLogText(input) {
    let s = String(input ?? '');
    if (!s) return '';
    // Windows & POSIX user home directories
    s = s.replace(/[A-Za-z]:\\Users\\[^\\\s"'`<>|]+/gi, '<USER_HOME>');
    s = s.replace(/\/Users\/[^/\s"'`<>|]+/g, '<USER_HOME>');
    s = s.replace(/\/home\/[^/\s"'`<>|]+/g, '<USER_HOME>');
    // Common API key / Bearer tokens
    s = s.replace(/\b(sk-[A-Za-z0-9_\-]{12,}|AIza[0-9A-Za-z_\-]{16,}|ghp_[A-Za-z0-9]{16,})\b/g, '<REDACTED_KEY>');
    s = s.replace(/(Bearer\s+)[A-Za-z0-9._\-]{12,}/gi, '$1<REDACTED_TOKEN>');
    s = s.replace(/((?:api[_-]?key|x-api-key|authorization|token|secret)\s*[:=]\s*["']?)[^\s"',;}]+/gi, '$1<REDACTED>');
    return s;
}

function isExtensionDetailsTable(rows) {
    return Array.isArray(rows) && rows.some((row) => row?.category === 'Extension đang bật' || row?.category === 'Ngăn cài đặt Ext');
}

function formatTableLine(row, extTable = false) {
    const status = row.status === 'pass'
        ? 'PASS'
        : (row.status === 'warn' ? 'WARN' : (row.status === 'missing' ? 'MISSING' : 'FAIL'));
    const name = row.cardName || '—';
    const openMs = row.openMs ? `${row.openMs} ms` : '—';
    if (extTable) {
        const stateText = row.scrollText || '—';
        const note = row.note ? ` (${row.note})` : '';
        return `    - [${status}] ${row.category} | ${name} | Trạng thái: ${stateText} | Mở: ${openMs}${note}`;
    }
    const size = row.sizeMB !== undefined && row.sizeMB !== '—' ? `${row.sizeMB} MB` : '—';
    const mes = row.mesCount ? `${row.mesCount} tin` : '0 tin';
    const scroll = row.scrollText || '—';
    const note = row.note ? ` (${row.note})` : '';
    return `    - [${status}] ${row.category} | ${name} | ${size} | Mở: ${openMs} | ${mes} | Cuộn: ${scroll}${note}`;
}

/**
 * Formats a concise, privacy-clean plain-text .log report suitable for sharing on Discord/GitHub.
 */
export function buildBugHuntLogText(report = {}) {
    const r = report || {};
    const results = Array.isArray(r.results) ? r.results : [];
    const ts = r.timestamp ? new Date(r.timestamp).toISOString() : new Date().toISOString();
    const lines = [
        '========================================================================',
        `ST-LagFix Bug Hunter Log — v${r.version || TOOL_VERSION}`,
        '========================================================================',
        `Thời gian: ${ts}`,
        `Thư mục ST: ${sanitizeLogText(r.stPath || 'Offline')}`,
        `Chế độ: ${r.offline ? 'Offline' : 'Live ST (--dataRoot cách ly)'} | Nhóm: ${r.group || 'Tất cả'}`,
        `Thẻ chọn: ${r.selectedCard || 'auto6'} | Hệ số Timeout: ${r.timeoutScale ?? 1.5}x`,
        `Tổng kết: ${r.passed || 0} PASS | ${r.failed || 0} FAIL | ${r.skipped || 0} SKIP / Tổng ${r.total || results.length} (${((Number(r.durationMs) || 0) / 1000).toFixed(2)}s)`,
        ...(r.perfMetrics ? [
            `Hiệu năng đo thực tế: Boot=${r.perfMetrics.bootMs ?? '—'}ms | Cuộn=${r.perfMetrics.scrollFpsMed ?? '—'} FPS (min ${r.perfMetrics.scrollFpsMin ?? '—'} FPS) | Frame med/p95/max=${r.perfMetrics.medFrameMs ?? '—'}/${r.perfMetrics.p95FrameMs ?? '—'}/${r.perfMetrics.maxFrameMs ?? '—'}ms | TBT=${r.perfMetrics.tbtMs ?? 0}ms (${r.perfMetrics.longTaskCount ?? 0} LongTasks) | Heap=${r.perfMetrics.heapMB ?? '—'}MB | DOM=${r.perfMetrics.domNodes ?? '—'} | Iframes=${r.perfMetrics.iframes ?? '—'} | GPU=${r.perfMetrics.gpuType || 'unknown'}`,
        ] : []),
        ...(Array.isArray(r.suggestions) && r.suggestions.length ? [
            'Gợi ý sửa nhanh:',
            ...r.suggestions.map((sg) => `  * [${String(sg.severity || 'info').toUpperCase()}] ${sanitizeLogText(sg.title)} -> ${sanitizeLogText(sg.action)}`),
        ] : []),
        '------------------------------------------------------------------------',
    ];

    for (const item of results) {
        const tag = item.status === 'pass' ? '[PASS]' : (item.status === 'fail' ? '[FAIL]' : '[SKIP]');
        lines.push(`${tag} ${item.id} (${item.durationMs || 0} ms) — ${sanitizeLogText(item.title)}`);
        lines.push(`  -> ${sanitizeLogText(item.message)}`);
        if (Array.isArray(item.detailsTable) && item.detailsTable.length > 0) {
            const extTable = isExtensionDetailsTable(item.detailsTable);
            lines.push(extTable ? '  Bảng chi tiết Extension đang bật:' : '  Bảng chi tiết 6 loại thẻ:');
            for (const row of item.detailsTable) {
                lines.push(sanitizeLogText(formatTableLine(row, extTable)));
            }
        }
        if (item.status === 'fail' && item.diagnostics) {
            lines.push(`  Chẩn đoán hiện trường: ${sanitizeLogText(JSON.stringify(item.diagnostics))}`);
        }
        if (item.screenshot) {
            lines.push('  Ảnh chụp lỗi: (có đính kèm trong Web UI & file báo cáo HTML)');
        }
    }

    lines.push('========================================================================');
    return lines.join('\n') + '\n';
}

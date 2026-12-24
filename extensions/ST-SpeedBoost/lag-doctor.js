// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
/**
 * @param {any} val
 * @returns {string}
 */
function escHtml(val) {
    return String(val ?? '').replace(/[&<>"']/g, (c) => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
    }[c] || c));
}

/**
 * @param {any} v
 * @returns {number}
 */
function toPosNum(v) {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : 0;
}

/**
 * @param {any} raw
 * @returns {string}
 */
function sanitizeSourceLabel(raw) {
    const s = String(raw ?? '').trim();
    if (!s) return '(không rõ nguồn)';
    return s.split('?')[0].slice(0, 120);
}

/**
 * Pure diagnostic aggregator ("Bác Sĩ Soi Thủ Phạm Lag").
 * Never inspects or emits chat text, prompts, worldbook content, or secrets.
 * @param {Record<string, any>} [snapshot]
 * @returns {{ severity: 'ok' | 'warn' | 'crit', score: number, culprits: Array<Record<string, any>>, summaryLine: string, wasmStats: Record<string, any> | null }}
 */
export function analyzeLagDiagnosis(snapshot = {}) {
    /** @type {Record<string, any>} */
    const snap = snapshot && typeof snapshot === 'object' ? snapshot : {};
    const preSendTraces = Array.isArray(snap.preSendTraces) ? snap.preSendTraces : [];
    const freezes = Array.isArray(snap.freezes) ? snap.freezes : [];
    const slowApis = Array.isArray(snap.slowApis) ? snap.slowApis : [];
    const tokStats = snap.tokenWorkerStats && typeof snap.tokenWorkerStats === 'object' ? snap.tokenWorkerStats : null;
    const iframeStats = snap.iframeStats && typeof snap.iframeStats === 'object' ? snap.iframeStats : null;
    const sqliteStats = snap.sqliteStats && typeof snap.sqliteStats === 'object' ? snap.sqliteStats : null;
    const domStats = snap.domStats && typeof snap.domStats === 'object' ? snap.domStats : null;
    const wasmStats = snap.wasmStats && typeof snap.wasmStats === 'object' ? snap.wasmStats : null;

    const culprits = [];
    const scriptTotals = new Map();

    // 1. Slow scripts from recent PreSendTracer traces & LoAF freezes (>= 300ms)
    for (let i = 0; i < preSendTraces.length; i++) {
        const list = preSendTraces[i]?.slowScripts;
        if (!Array.isArray(list)) continue;
        for (let j = 0; j < list.length; j++) {
            const sc = list[j];
            const ms = toPosNum(sc?.durMs);
            if (ms < 120) continue;
            const src = sanitizeSourceLabel(sc?.url || sc?.fn);
            const cur = scriptTotals.get(src) || { totalMs: 0, maxMs: 0, count: 0 };
            cur.totalMs += ms;
            if (ms > cur.maxMs) cur.maxMs = ms;
            cur.count++;
            scriptTotals.set(src, cur);
        }
    }
    for (let i = 0; i < freezes.length; i++) {
        const list = freezes[i]?.scripts;
        if (!Array.isArray(list)) continue;
        for (let j = 0; j < list.length; j++) {
            const sc = list[j];
            const ms = toPosNum(sc?.durMs);
            if (ms < 150) continue;
            const src = sanitizeSourceLabel(sc?.url || sc?.fn);
            const cur = scriptTotals.get(src) || { totalMs: 0, maxMs: 0, count: 0 };
            cur.totalMs += ms;
            if (ms > cur.maxMs) cur.maxMs = ms;
            cur.count++;
            scriptTotals.set(src, cur);
        }
    }
    for (const [src, agg] of scriptTotals.entries()) {
        if (agg.maxMs < 300 && agg.totalMs < 600) continue;
        const isCdn = /^https?:\/\//i.test(src) && /jsdelivr|unpkg|github|cdn/i.test(src);
        const isThirdParty = /\/third-party\//i.test(src) || isCdn;
        const isEjs = /prompt-template|ejs/i.test(src);
        culprits.push({
            source: src,
            category: isThirdParty ? 'script_ext' : 'script_core',
            impactMs: Math.round(agg.maxMs),
            count: agg.count,
            explanation: isEjs
                ? `Script mẫu prompt (EJS) chạy tới ${Math.round(agg.maxMs)} ms trên luồng chính.`
                : (isThirdParty
                    ? `Script/extension ngoài chiếm tới ${Math.round(agg.maxMs)} ms (${agg.count} lần), gây khựng khi mở thẻ hoặc gửi tin.`
                    : `Hàm JS xử lý nặng tới ${Math.round(agg.maxMs)} ms (${agg.count} lần).`),
            advice: isThirdParty
                ? 'Không tự sửa code bên thứ 3 — thử tạm tắt hoặc cập nhật extension/script này nếu thấy chậm rõ.'
                : 'Nếu lặp lại thường xuyên, bấm tải file LagLog (.log) để đối chiếu chính xác.',
        });
    }

    // 2. Token HTTP bursts & Worker Tokenizer fallbacks
    const latestTrace = preSendTraces.length > 0 ? preSendTraces[preSendTraces.length - 1] : null;
    if (latestTrace) {
        const preTokMs = toPosNum(latestTrace.stages?.tokenizers);
        const preTokCnt = toPosNum(latestTrace.apis?.tokenizers?.count);
        const callers = Array.isArray(latestTrace.tokenCallers) ? latestTrace.tokenCallers : [];
        if (preTokMs >= 600 || preTokCnt >= 15) {
            const topCaller = callers[0]?.caller ? sanitizeSourceLabel(callers[0].caller) : 'Token HTTP';
            culprits.push({
                source: topCaller,
                category: 'token_http',
                impactMs: Math.round(preTokMs),
                count: Math.round(preTokCnt),
                explanation: `Gọi đếm token qua HTTP ${Math.round(preTokCnt)} lần (${Math.round(preTokMs)} ms) trước khi gửi.`,
                advice: tokStats && !tokStats.enabled
                    ? 'Bật công tắc "Đếm Token mọi model tại chỗ (Web Worker)" trên PC ≥8 GB RAM.'
                    : 'Kiểm tra extension gọi lặp token hoặc chờ 1 lượt để Worker cache xong bảng mã model.',
            });
        }
    }
    if (tokStats && tokStats.serverFallbacks >= 40 && tokStats.workerHits === 0) {
        culprits.push({
            source: 'Browser Worker Tokenizer',
            category: 'token_fallback',
            impactMs: Math.min(3000, Math.round(tokStats.serverFallbacks * 8)),
            count: Math.round(tokStats.serverFallbacks),
            explanation: `Worker Tokenizer chưa phục vụ được lượt nào (${Math.round(tokStats.serverFallbacks)} lượt rơi về server).`,
            advice: tokStats.enabled
                ? 'Đảm bảo model đang dùng đã có file tokenizer trong src/tokenizers hoặc data/_cache.'
                : 'Đang tắt do cấu hình thủ công, Android/RAM <8 GB, hoặc chế độ Siêu Đơn Giản.',
        });
    }

    // 3. Slow API requests (>= 1000ms excluding AI generation)
    const slowNonGen = slowApis.filter((a) => {
        const url = String(a?.url || '');
        if (/\/generate|\/chat-completions/i.test(url)) return false;
        return toPosNum(a?.ms) >= 1000;
    });
    if (slowNonGen.length > 0) {
        const worst = slowNonGen.reduce((a, b) => (toPosNum(b.ms) > toPosNum(a.ms) ? b : a), slowNonGen[0]);
        culprits.push({
            source: sanitizeSourceLabel(worst.url),
            category: 'slow_api',
            impactMs: Math.round(toPosNum(worst.ms)),
            count: slowNonGen.length,
            explanation: `Có ${slowNonGen.length} yêu cầu nội bộ chậm ≥1s (nặng nhất ${Math.round(toPosNum(worst.ms))} ms).`,
            advice: 'Kiểm tra tốc độ ổ đĩa/HDD, dung lượng file chat hoặc extension gửi request nền.',
        });
    }

    // 4. Excessive mounted <iframe> count
    const iframeCount = Math.round(toPosNum(domStats?.iframeCount ?? iframeStats?.mountedCount));
    if (iframeCount >= 8) {
        culprits.push({
            source: `Khung <iframe> (${iframeCount})`,
            category: 'iframes',
            impactMs: Math.min(2500, iframeCount * 120),
            count: iframeCount,
            explanation: `Đang gắn ${iframeCount} khung <iframe> cùng lúc trong tab, dễ tụt FPS khi cuộn trên Edge/laptop yếu.`,
            advice: 'Bật "Dựng lười <iframe> ngoài màn hình" và giảm số tin hiển thị (Render Depth) trong ST-SpeedBoost.',
        });
    }

    // 5. SQLite WAL bloat (> 20 MB)
    const walBytes = toPosNum(sqliteStats?.walBytes);
    const walMB = walBytes / 1048576;
    if (walMB > 20) {
        culprits.push({
            source: 'SQLite WAL (data/_cache)',
            category: 'sqlite_wal',
            impactMs: Math.min(2000, Math.round(walMB * 10)),
            count: 1,
            explanation: `File đệm SQLite WAL đang phình tới ${walMB.toFixed(1)} MB (trên ngưỡng 16 MB).`,
            advice: 'Khởi động lại SillyTavern sạch với bản v12.1.0+ để tự động checkpoint & thu gọn WAL về ≤16 MB.',
        });
    }

    // 6. High tab JS Heap (> 2000 MB)
    const heapMB = toPosNum(domStats?.heapMB);
    if (heapMB > 2000) {
        culprits.push({
            source: 'RAM Tab Trình Duyệt',
            category: 'heap',
            impactMs: Math.round(Math.min(3000, (heapMB - 1500) * 1.2)),
            count: 1,
            explanation: `Bộ nhớ tab JS Heap đang ở mức ${heapMB.toFixed(0)} MB (tiệm cận trần ~4 GB của Chrome/Edge).`,
            advice: 'Lưu chat rồi bấm F5 để giải phóng RAM, bật Chế độ Siêu Nhẹ hoặc giảm số tin chat hiển thị.',
        });
    }

    culprits.sort((a, b) => b.impactMs - a.impactMs || b.count - a.count);

    let penalty = 0;
    for (let i = 0; i < culprits.length; i++) {
        penalty += Math.min(35, Math.max(8, Math.round(culprits[i].impactMs / 80)));
    }
    const score = Math.max(0, Math.min(100, 100 - penalty));
    const severity = score < 55 || culprits.some((c) => c.impactMs >= 2000)
        ? 'crit'
        : (culprits.length > 0 ? 'warn' : 'ok');

    const summaryLine = culprits.length === 0
        ? 'Không phát hiện điểm nghẽn nổi bật — máy & ST đang chạy gọn.'
        : `Phát hiện ${culprits.length} điểm cần chú ý — nặng nhất: ${culprits[0].source} (${culprits[0].impactMs} ms).`;

    return {
        severity,
        score,
        culprits,
        summaryLine,
        wasmStats,
    };
}

/**
 * @param {Record<string, any> | null | undefined} diagnosis
 * @returns {string}
 */
export function renderLagDoctorHtml(diagnosis) {
    if (!diagnosis || typeof diagnosis !== 'object') {
        return '<div style="opacity:0.8;">🩺 Bấm <b>Khám Nhanh Thủ Phạm Lag</b> để kiểm tra script/extension chậm, iframe, RAM &amp; SQLite WAL.</div>';
    }
    const toneColor = diagnosis.severity === 'crit'
        ? '#fca5a5'
        : (diagnosis.severity === 'warn' ? '#fcd34d' : '#6ee7b7');
    const icon = diagnosis.severity === 'crit' ? '🔴' : (diagnosis.severity === 'warn' ? '🟡' : '🟢');
    const head = `<div style="margin-bottom:4px;"><b style="color:${toneColor};">${icon} Điểm sức khỏe: ${Number(diagnosis.score) || 0}/100</b> — ${escHtml(diagnosis.summaryLine)}</div>`;
    let wasmLine = '';
    if (diagnosis.wasmStats && typeof diagnosis.wasmStats === 'object') {
        const ws = diagnosis.wasmStats;
        const memMB = ws.memoryBytes > 0 ? (ws.memoryBytes / 1048576).toFixed(2) : '0.00';
        const statusText = ws.disabled
            ? 'Đang tắt'
            : (ws.ready ? `Đang chạy (${memMB} MB)` : 'JS thuần (fallback)');
        wasmLine = `<div style="margin-bottom:4px;font-size:11.5px;opacity:0.9;">🦀 <b>Rust WASM:</b> ${escHtml(statusText)}</div>`;
    }
    const items = Array.isArray(diagnosis.culprits) ? diagnosis.culprits.slice(0, 6) : [];
    if (!items.length) return head + wasmLine;
    const rows = items.map((c) => (
        `<div style="margin-top:4px;padding:4px 6px;border-radius:4px;background:rgba(15,23,42,0.55);border-left:2px solid ${toneColor};">`
        + `<div><b>${escHtml(c.source)}</b> • <span>${Math.round(toPosNum(c.impactMs))} ms</span></div>`
        + `<div style="opacity:0.9;">${escHtml(c.explanation)}</div>`
        + `<div style="opacity:0.78;font-size:11px;">💡 ${escHtml(c.advice)}</div>`
        + '</div>'
    )).join('');
    return head + wasmLine + rows;
}

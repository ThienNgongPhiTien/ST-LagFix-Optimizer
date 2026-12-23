// @ts-check
/**
 * Escapes HTML special characters for safe template literal interpolation.
 * @param {unknown} s
 * @returns {string}
 */
export function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, c => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
    }[c]));
}

/**
 * JSON fetch wrapper with structured Vietnamese errors for network, HTTP, and parse failures.
 * @param {string} url
 * @param {RequestInit} [opts]
 * @returns {Promise<{ ok: boolean, status: number, error?: string, networkError?: boolean, parseError?: boolean, [key: string]: any }>}
 */
export async function api(url, opts = {}) {
    const { headers: customHeaders, ...restOpts } = opts;
    let res;
    try {
        res = await fetch(url, {
            ...restOpts,
            headers: {
                'Content-Type': 'application/json',
                'X-ST-Optimizer-Request': '1',
                ...(customHeaders || {}),
            },
        });
    } catch (err) {
        return {
            ok: false,
            status: 0,
            networkError: true,
            error: 'Không thể kết nối tới ST-LagFix Optimizer (có thể công cụ đã tắt hoặc mất kết nối cục bộ).',
            detail: String(err?.message || err || ''),
        };
    }

    let rawText = '';
    try {
        rawText = await res.text();
    } catch (err) {
        return {
            ok: false,
            status: res.status || 0,
            networkError: true,
            error: `Không đọc được phản hồi từ máy chủ (HTTP ${res.status || 0}).`,
            detail: String(err?.message || err || ''),
        };
    }

    let data;
    if (!rawText) {
        data = { ok: res.ok };
    } else {
        try {
            const parsed = JSON.parse(rawText);
            data = (parsed && typeof parsed === 'object' && !Array.isArray(parsed))
                ? parsed
                : { ok: res.ok, data: parsed };
        } catch {
            return {
                ok: false,
                status: res.status,
                parseError: true,
                error: `Phản hồi từ máy chủ không phải JSON hợp lệ (HTTP ${res.status}).`,
            };
        }
    }

    data.status = res.status;
    if (!res.ok) {
        data.ok = false;
        if (!data.error) data.error = 'Lỗi HTTP ' + res.status;
    } else if (data.ok === undefined) {
        data.ok = true;
    }
    return data;
}

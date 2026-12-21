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
 * JSON fetch wrapper with consistent HTTP error fallback messages.
 * @param {string} url
 * @param {RequestInit} [opts]
 * @returns {Promise<{ ok?: boolean, error?: string, [key: string]: any }>}
 */
export async function api(url, opts = {}) {
    const { headers: customHeaders, ...restOpts } = opts;
    const res = await fetch(url, {
        ...restOpts,
        headers: {
            'Content-Type': 'application/json',
            'X-ST-Optimizer-Request': '1',
            ...(customHeaders || {}),
        },
    });
    const data = await res.json();
    if (!res.ok && !data.error) data.error = 'Lỗi HTTP ' + res.status;
    return data;
}

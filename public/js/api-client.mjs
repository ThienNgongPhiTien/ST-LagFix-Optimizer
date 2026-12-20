/**
 * Escapes HTML special characters for safe template literal interpolation.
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
 */
export async function api(url, opts = {}) {
    const res = await fetch(url, {
        headers: { 'Content-Type': 'application/json' },
        ...opts,
    });
    const data = await res.json();
    if (!res.ok && !data.error) data.error = 'Lỗi HTTP ' + res.status;
    return data;
}

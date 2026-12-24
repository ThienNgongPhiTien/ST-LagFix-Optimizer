// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
const AVAIL_KEY = '__ST_V10_PLUGIN_AVAIL__';

/**
 * @returns {boolean | null}
 */
export function getPluginAvailability() {
    const val = globalThis[AVAIL_KEY];
    return val === true || val === false ? val : null;
}

/**
 * @returns {void}
 */
export function resetPluginAvailability() {
    globalThis[AVAIL_KEY] = null;
}

/**
 * @param {Response | null | undefined} resp
 * @returns {boolean}
 */
export function isMissingPlugin404(resp) {
    if (!resp || resp.status !== 404) return false;
    const ct = typeof resp.headers?.get === 'function'
        ? String(resp.headers.get('content-type') || '').toLowerCase()
        : '';
    return !ct.includes('application/json');
}

/**
 * @param {string} pluginUrl
 * @param {string | null | undefined} fallbackUrl
 * @param {RequestInit} [init]
 * @param {{ fetchFn?: typeof fetch | null, checkOk?: ((resp: Response) => boolean) | null, fallbackOnJson404?: boolean }} [options]
 * @returns {Promise<Response | null>}
 */
export async function fetchPluginFirst(pluginUrl, fallbackUrl, init = undefined, options = {}) {
    const {
        fetchFn = globalThis.fetch,
        checkOk = null,
        fallbackOnJson404 = true,
    } = options || {};
    if (typeof fetchFn !== 'function') return null;

    if (globalThis[AVAIL_KEY] === false && fallbackUrl) {
        return fetchFn(fallbackUrl, init);
    }

    let lastResp = null;
    try {
        const resp = await fetchFn(pluginUrl, init);
        lastResp = resp;
        if (resp) {
            if (!isMissingPlugin404(resp)) {
                globalThis[AVAIL_KEY] = true;
                if (resp.status !== 404) {
                    const accepted = typeof checkOk === 'function' ? checkOk(resp) : true;
                    if (accepted || !fallbackUrl) return resp;
                } else if (!fallbackOnJson404 || !fallbackUrl) {
                    return resp;
                }
            } else {
                globalThis[AVAIL_KEY] = false;
            }
        }
    } catch (err) {
        if (!fallbackUrl) throw err;
    }

    if (fallbackUrl) {
        return fetchFn(fallbackUrl, init);
    }
    return lastResp;
}

if (typeof globalThis !== 'undefined') {
    globalThis.__ST_V10_PLUGIN_CLIENT__ = {
        fetchPluginFirst,
        getPluginAvailability,
        resetPluginAvailability,
        isMissingPlugin404,
    };
}

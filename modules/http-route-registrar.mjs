// @ts-check
/**
 * Writes a JSON response with Cache-Control: no-store.
 * @param {import('node:http').ServerResponse} res
 * @param {number} statusCode
 * @param {unknown} payload
 */
export function sendJson(res, statusCode, payload) {
    const body = Buffer.from(JSON.stringify(payload), 'utf8');
    res.writeHead(statusCode, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': body.length,
        'Cache-Control': 'no-store',
    });
    res.end(body);
}

/**
 * Reads and parses a bounded UTF-8 JSON request body.
 */
export function readJsonBody(req, maxBytes = 2 * 1024 * 1024) {
    return new Promise((resolve, reject) => {
        const chunks = [];
        let total = 0;
        req.on('data', (chunk) => {
            total += chunk.length;
            if (total > maxBytes) {
                reject(new Error('Request body too large'));
                req.destroy();
                return;
            }
            chunks.push(chunk);
        });
        req.on('end', () => {
            try {
                const raw = Buffer.concat(chunks).toString('utf8').trim();
                const parsed = raw ? JSON.parse(raw) : {};
                if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
                    reject(new Error('Invalid JSON object'));
                    return;
                }
                resolve(parsed);
            } catch {
                reject(new Error('Invalid JSON payload'));
            }
        });
        req.on('error', reject);
    });
}

/**
 * Fail-fast HTTP route registry with duplicate detection and declarative JSON field validation.
 */
export function createRouteRegistrar() {
    const routes = new Map();

    function register(httpMethod, pathname, handler) {
        const key = `${httpMethod} ${pathname}`;
        if (routes.has(key)) {
            throw new Error(`Duplicate route key: ${key}`);
        }
        routes.set(key, handler);
    }

    function get(pathname, handler) {
        register('GET', pathname, handler);
    }

    function post(pathname, handler) {
        register('POST', pathname, handler);
    }

    function postJson(pathname, optsOrHandler, maybeHandler) {
        const opts = typeof optsOrHandler === 'function' ? {} : (optsOrHandler || {});
        const handler = typeof optsOrHandler === 'function' ? optsOrHandler : maybeHandler;
        if (typeof handler !== 'function') {
            throw new Error(`Missing handler for POST ${pathname}`);
        }
        const {
            required = [],
            requiredArrays = [],
            missingError = 'Thiếu tham số bắt buộc.',
            extraErrorPayload = null,
            maxBytes = 2 * 1024 * 1024,
        } = opts;

        register('POST', pathname, async (req, res, urlObj) => {
            const contentType = req.headers?.['content-type'];
            if (contentType && !String(contentType).toLowerCase().trim().startsWith('application/json')) {
                return sendJson(res, 415, {
                    ok: false,
                    error: 'Content-Type phải là application/json.',
                });
            }
            const body = await readJsonBody(req, maxBytes);
            for (const field of required) {
                const val = body?.[field];
                if (val === undefined || val === null || val === '') {
                    return sendJson(res, 400, {
                        ok: false,
                        error: missingError,
                        ...(extraErrorPayload || {}),
                    });
                }
            }
            for (const field of requiredArrays) {
                if (!Array.isArray(body?.[field])) {
                    return sendJson(res, 400, {
                        ok: false,
                        error: missingError,
                        ...(extraErrorPayload || {}),
                    });
                }
            }
            return handler({ req, res, urlObj, body });
        });
    }

    return {
        get,
        post,
        postJson,
        routes,
        toMap: () => routes,
    };
}

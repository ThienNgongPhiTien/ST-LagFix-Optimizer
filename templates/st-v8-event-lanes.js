// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
const LANE1_RX = /wordcount|vibrant|coloriz|pipeline.?profiler|userStats|chatStats/i;
const WELCOME_SCREEN_RX = /\b(?:openWelcomeScreen|sendWelcomePanel)\b/;

/**
 * @returns {Promise<void>}
 */
function yieldFallback() {
    if (typeof MessageChannel === 'function') {
        try {
            const ch = new MessageChannel();
            return new Promise((resolve) => {
                ch.port1.onmessage = () => {
                    ch.port1.onmessage = null;
                    try { ch.port1.close(); } catch {}
                    try { ch.port2.close(); } catch {}
                    resolve(undefined);
                };
                try {
                    ch.port2.postMessage(null);
                } catch {
                    ch.port1.onmessage = null;
                    try { ch.port1.close(); } catch {}
                    try { ch.port2.close(); } catch {}
                    setTimeout(resolve, 0);
                }
            });
        } catch {}
    }
    return new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * @returns {Promise<void>}
 */
export function yieldToMain() {
    const sch = /** @type {any} */ (globalThis).scheduler;
    if (sch && typeof sch.yield === 'function') {
        try {
            return Promise.resolve(sch.yield()).catch(() => yieldFallback());
        } catch {}
    }
    return yieldFallback();
}

/**
 * @param {unknown} fn
 * @returns {0 | 1}
 */
export function classifyChatChangedListener(fn) {
    if (typeof fn !== 'function') return 0;
    try {
        const name = String(fn.name || '');
        if (name && LANE1_RX.test(name)) return 1;
        const snippet = String(fn).slice(0, 260);
        if (LANE1_RX.test(snippet)) return 1;
    } catch {}
    return 0;
}

/**
 * @param {unknown} fn
 * @returns {boolean}
 */
export function isWelcomeScreenListener(fn) {
    if (typeof fn !== 'function') return false;
    try {
        const name = String(fn.name || '');
        if (/^(?:bound\s+)?openWelcomeScreen$/.test(name)) return true;
        const snippet = String(fn).slice(0, 600);
        if (WELCOME_SCREEN_RX.test(snippet)) return true;
    } catch {}
    return false;
}

/**
 * @param {() => void} fn
 */
function scheduleDeferred(fn) {
    const sch = /** @type {any} */ (globalThis).scheduler;
    if (sch && typeof sch.postTask === 'function') {
        try {
            Promise.resolve(sch.postTask(fn, { priority: 'background' })).catch(() => {});
            return;
        } catch {}
    }
    if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => { void yieldToMain().then(fn); });
    } else {
        void yieldToMain().then(fn);
    }
}

/**
 * @param {any} eventSource
 * @param {Record<string, any> | null | undefined} eventTypes
 * @returns {boolean}
 */
export function installEventLaneScheduler(eventSource, eventTypes) {
    if (!eventSource || typeof eventSource.emit !== 'function' || eventSource.__stV8LaneInstalled) {
        return false;
    }
    const targetEvent = eventTypes?.CHAT_CHANGED || 'chat_id_changed';
    const appReadyEvent = eventTypes?.APP_READY || 'app_ready';
    const origEmit = eventSource.emit.bind(eventSource);
    eventSource.__stV8LaneInstalled = true;

    eventSource.emit = async function stV8LanedEmit(event, ...args) {
        if (globalThis.__ST_V8_DISABLE_EVENT_LANES__ === true) {
            return await origEmit(event, ...args);
        }

        if (event === appReadyEvent) {
            const rawList = eventSource.events?.[event];
            const listeners = Array.isArray(rawList) ? rawList.slice() : [];
            const readyCore = [];
            const welcomeListeners = [];

            for (let i = 0; i < listeners.length; i++) {
                const fn = listeners[i];
                if (isWelcomeScreenListener(fn)) welcomeListeners.push(fn);
                else readyCore.push(fn);
            }

            if (welcomeListeners.length === 0) {
                return await origEmit(event, ...args);
            }

            for (let i = 0; i < readyCore.length; i++) {
                try {
                    await readyCore[i].apply(eventSource, args);
                } catch (err) {
                    console.error(err);
                }
            }

            if (eventSource.autoFireAfterEmit?.has?.(event)) {
                eventSource.autoFireLastArgs?.set?.(event, args);
            }

            for (let i = 0; i < welcomeListeners.length; i++) {
                try {
                    await welcomeListeners[i].apply(eventSource, args);
                } catch (err) {
                    console.error(err);
                }
            }
            return;
        }

        if (event !== targetEvent) {
            return await origEmit(event, ...args);
        }

        const rawList = eventSource.events?.[event];
        const listeners = Array.isArray(rawList) ? rawList.slice() : [];
        const lane0Core = [];
        const lane0Welcome = [];
        const lane1 = [];

        for (let i = 0; i < listeners.length; i++) {
            const fn = listeners[i];
            if (classifyChatChangedListener(fn) === 1) lane1.push(fn);
            else if (isWelcomeScreenListener(fn)) lane0Welcome.push(fn);
            else lane0Core.push(fn);
        }
        const lane0 = lane0Welcome.length > 0 ? lane0Core.concat(lane0Welcome) : lane0Core;

        let budgetStart = typeof performance !== 'undefined' ? performance.now() : Date.now();
        for (let i = 0; i < lane0.length; i++) {
            try {
                await lane0[i].apply(eventSource, args);
            } catch (err) {
                console.error(err);
            }
            const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
            if (i + 1 < lane0.length && (now - budgetStart) > 12) {
                await yieldToMain();
                budgetStart = typeof performance !== 'undefined' ? performance.now() : Date.now();
            }
        }

        if (eventSource.autoFireAfterEmit?.has?.(event)) {
            eventSource.autoFireLastArgs?.set?.(event, args);
        }

        if (lane1.length > 0) {
            scheduleDeferred(() => {
                for (let i = 0; i < lane1.length; i++) {
                    try {
                        Promise.resolve(lane1[i].apply(eventSource, args)).catch((err) => {
                            console.error('[ST-LagFix v8 lane1]', err);
                        });
                    } catch (err) {
                        console.error('[ST-LagFix v8 lane1]', err);
                    }
                }
            });
        }
    };

    return true;
}

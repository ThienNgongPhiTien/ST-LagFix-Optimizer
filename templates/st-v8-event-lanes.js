// @ts-check
const LANE1_RX = /wordcount|vibrant|coloriz|pipeline.?profiler|userStats|chatStats/i;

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
 * @param {any} eventSource
 * @param {Record<string, any> | null | undefined} eventTypes
 * @returns {boolean}
 */
export function installEventLaneScheduler(eventSource, eventTypes) {
    if (!eventSource || typeof eventSource.emit !== 'function' || eventSource.__stV8LaneInstalled) {
        return false;
    }
    const targetEvent = eventTypes?.CHAT_CHANGED || 'chat_id_changed';
    const origEmit = eventSource.emit.bind(eventSource);
    eventSource.__stV8LaneInstalled = true;

    /**
     * @param {() => void} fn
     */
    const scheduleDeferred = (fn) => {
        if (typeof requestAnimationFrame === 'function') {
            requestAnimationFrame(() => setTimeout(fn, 0));
        } else {
            setTimeout(fn, 0);
        }
    };

    eventSource.emit = async function stV8LanedEmit(event, ...args) {
        if (event !== targetEvent || globalThis.__ST_V8_DISABLE_EVENT_LANES__ === true) {
            return await origEmit(event, ...args);
        }

        const rawList = eventSource.events?.[event];
        const listeners = Array.isArray(rawList) ? rawList.slice() : [];
        const lane0 = [];
        const lane1 = [];

        for (let i = 0; i < listeners.length; i++) {
            const fn = listeners[i];
            if (classifyChatChangedListener(fn) === 1) lane1.push(fn);
            else lane0.push(fn);
        }

        let budgetStart = typeof performance !== 'undefined' ? performance.now() : Date.now();
        for (let i = 0; i < lane0.length; i++) {
            try {
                await lane0[i].apply(eventSource, args);
            } catch (err) {
                console.error(err);
            }
            const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
            if (i + 1 < lane0.length && (now - budgetStart) > 12) {
                await new Promise((r) => setTimeout(r, 0));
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

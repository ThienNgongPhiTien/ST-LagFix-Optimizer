// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
/**
 * @returns {{
 *   beginLoad: () => { gen: number, signal: AbortSignal | undefined },
 *   isCurrent: (gen: number) => boolean,
 *   finishLoad: (gen: number) => void,
 *   getStats: () => { generation: number, abortedCount: number },
 * }}
 */
export function createChatSwitchGuard() {
    let generation = 0;
    /** @type {AbortController | null} */
    let activeController = null;
    let abortedCount = 0;

    return {
        beginLoad() {
            generation++;
            if (typeof globalThis !== 'undefined') globalThis.__ST_V9_CHAT_SWITCHING__ = true;
            if (activeController) {
                try {
                    activeController.abort(new DOMException('Superseded by newer chat switch', 'AbortError'));
                } catch {}
                abortedCount++;
                if (typeof globalThis !== 'undefined' && globalThis.__ST_V9_TELEMETRY__) {
                    globalThis.__ST_V9_TELEMETRY__.abortedSwitches = (globalThis.__ST_V9_TELEMETRY__.abortedSwitches || 0) + 1;
                }
            }
            activeController = typeof AbortController !== 'undefined' ? new AbortController() : null;
            return { gen: generation, signal: activeController?.signal };
        },
        isCurrent(gen) {
            return gen === generation;
        },
        finishLoad(gen) {
            if (gen === generation) {
                activeController = null;
                if (typeof globalThis !== 'undefined') globalThis.__ST_V9_CHAT_SWITCHING__ = false;
            }
        },
        getStats() {
            return { generation, abortedCount };
        },
    };
}

// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
let prewarmInstalled = false;

/**
 * @param {{ getCharacters?: () => any[], getCurrentChid?: () => number, getHeadersFn?: () => Record<string, string> }} [options]
 * @returns {boolean}
 */
export function installHoverPrewarmer({ getCharacters, getCurrentChid, getHeadersFn } = {}) {
    if (typeof document === 'undefined' || prewarmInstalled) return false;
    prewarmInstalled = true;

    /** @type {ReturnType<typeof setTimeout> | null} */
    let hoverTimer = null;
    /** @type {AbortController | null} */
    let activeAbort = null;
    /** @type {Map<string, number>} */
    const recentCooldown = new Map();

    /**
     * @param {string | null | undefined} chidStr
     */
    const triggerPrewarm = (chidStr) => {
        if (globalThis.__ST_V8_DISABLE_HOVER_PREWARM__ === true) return;
        const chars = typeof getCharacters === 'function' ? getCharacters() : null;
        if (!Array.isArray(chars)) return;
        const idx = Number(chidStr);
        const curIdx = Number(typeof getCurrentChid === 'function' ? getCurrentChid() : -1);
        if (!Number.isInteger(idx) || idx < 0 || idx >= chars.length || idx === curIdx) return;

        const charObj = chars[idx];
        const avatarUrl = charObj?.avatar;
        const fileName = charObj?.chat;
        if (!avatarUrl || !fileName) return;

        const key = `${avatarUrl}|${fileName}`;
        const now = Date.now();
        if ((now - (recentCooldown.get(key) || 0)) < 30000) return;
        recentCooldown.set(key, now);
        if (recentCooldown.size > 64) {
            const oldestKey = recentCooldown.keys().next().value;
            if (oldestKey !== undefined) recentCooldown.delete(oldestKey);
        }

        if (activeAbort) {
            try { activeAbort.abort(); } catch {}
        }
        activeAbort = typeof AbortController !== 'undefined' ? new AbortController() : null;
        const hdrs = typeof getHeadersFn === 'function' ? getHeadersFn() : { 'Content-Type': 'application/json' };
        fetch('/api/chats/st-v8-prewarm', {
            method: 'POST',
            headers: hdrs,
            body: JSON.stringify({ avatar_url: avatarUrl, file_name: fileName }),
            signal: activeAbort?.signal,
        }).catch(() => {});
    };

    /**
     * @param {Event} ev
     */
    const handleEnter = (ev) => {
        if (globalThis.__ST_V8_DISABLE_HOVER_PREWARM__ === true) return;
        const card = /** @type {any} */ (ev.target)?.closest?.('.character_select[data-chid]');
        if (!card) return;
        const chid = card.getAttribute('data-chid');
        if (hoverTimer) clearTimeout(hoverTimer);
        hoverTimer = setTimeout(() => {
            hoverTimer = null;
            triggerPrewarm(chid);
        }, 120);
    };

    /**
     * @param {Event} ev
     */
    const handleLeave = (ev) => {
        if (!/** @type {any} */ (ev.target)?.closest?.('.character_select[data-chid]')) return;
        if (hoverTimer) {
            clearTimeout(hoverTimer);
            hoverTimer = null;
        }
    };

    document.addEventListener('pointerenter', handleEnter, { capture: true, passive: true });
    document.addEventListener('pointerleave', handleLeave, { capture: true, passive: true });
    return true;
}

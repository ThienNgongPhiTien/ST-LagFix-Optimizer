let prewarmInstalled = false;

export function installHoverPrewarmer({ getCharacters, getCurrentChid, getHeadersFn } = {}) {
    if (typeof document === 'undefined' || prewarmInstalled) return false;
    prewarmInstalled = true;

    let hoverTimer = null;
    let activeAbort = null;
    const recentCooldown = new Map();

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
            recentCooldown.delete(recentCooldown.keys().next().value);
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

    const handleEnter = (ev) => {
        if (globalThis.__ST_V8_DISABLE_HOVER_PREWARM__ === true) return;
        const card = ev.target?.closest?.('.character_select[data-chid]');
        if (!card) return;
        const chid = card.getAttribute('data-chid');
        if (hoverTimer) clearTimeout(hoverTimer);
        hoverTimer = setTimeout(() => {
            hoverTimer = null;
            triggerPrewarm(chid);
        }, 120);
    };

    const handleLeave = (ev) => {
        if (!ev.target?.closest?.('.character_select[data-chid]')) return;
        if (hoverTimer) {
            clearTimeout(hoverTimer);
            hoverTimer = null;
        }
    };

    document.addEventListener('pointerenter', handleEnter, { capture: true, passive: true });
    document.addEventListener('pointerleave', handleLeave, { capture: true, passive: true });
    return true;
}

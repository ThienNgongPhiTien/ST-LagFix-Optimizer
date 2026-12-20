export default {
    id: '41-st-live-tab-switch-anti-reset-and-bg-trim',
    title: 'Chuyển sang tab Chrome khác 3 lượt rồi quay lại: 0 tự F5/reset web, giữ nguyên nháp & xả cache nền',
    group: 'live-browser',
    requiresRealSt: true,
    requiresLiveServer: true,
    requiresBrowser: true,
    timeoutMs: 45000,
    async run(ctx) {
        const { assert, getLiveServer, getBrowser, ensurePageReady, filterFatalEvents } = ctx;
        const srv = await getLiveServer();
        const br = await getBrowser();
        if (!srv || !br) ctx.skip('Thiếu server sống hoặc trình duyệt thật');

        await ensurePageReady(br, srv);
        br.clearEvents();

        const markerToken = `bh_tab_${Date.now()}`;
        const draftText = `BH_TabDraft_${Date.now()} - Giữ nguyên khi đổi tab`;

        try {
            // 1. Ensure a character chat is open so DOM/cache load is realistic
            const prep = await br.evaluate(`(async () => {
                const stCtx = window.SillyTavern?.getContext?.();
                if (!stCtx) return { ok: false, reason: 'Missing SillyTavern context' };
                if (stCtx.characterId === undefined || stCtx.characterId === null) {
                    if (!Array.isArray(stCtx.characters) || stCtx.characters.length === 0) {
                        await stCtx.getCharacters?.();
                    }
                    if (Array.isArray(stCtx.characters) && stCtx.characters.length > 0) {
                        const playableIdx = stCtx.characters.findIndex((c) => c && String(c.first_mes || c.data?.first_mes || '').trim().length > 0);
                        await stCtx.selectCharacterById?.(playableIdx >= 0 ? playableIdx : 0, { switchMenu: false });
                    }
                }
                return { ok: true, chid: stCtx.characterId ?? null };
            })()`, 20000);
            assert.equal(prep.ok, true, prep.reason || 'Failed to prepare character chat');

            if (prep.chid !== null && prep.chid !== undefined) {
                await br.waitFor(`document.querySelectorAll('#chat .mes').length > 0`, 10000).catch(() => {});
            }

            // 2. Plant sentinel, draft input, verify Web Lock & SW has not cached HTML navigation
            const before = await br.evaluate(`(async () => {
                const stCtx = window.SillyTavern?.getContext?.();
                window.__bhTabSessionToken = ${JSON.stringify(markerToken)};
                const ta = document.getElementById('send_textarea');
                if (ta) {
                    ta.value = ${JSON.stringify(draftText)};
                    ta.dispatchEvent(new Event('input', { bubbles: true }));
                }
                const swHtmlCached = [];
                if (window.caches) {
                    const keys = await caches.keys();
                    for (const key of keys) {
                        if (!/^st-v[89]-assets-/i.test(key)) continue;
                        const c = await caches.open(key);
                        const reqs = await c.keys();
                        for (const req of reqs) {
                            const p = new URL(req.url).pathname;
                            if (p === '/' || p === '/index.html') swHtmlCached.push(key + ':' + p);
                        }
                    }
                }
                return {
                    hasTextarea: Boolean(ta),
                    chid: stCtx?.characterId ?? null,
                    mesCount: document.querySelectorAll('#chat .mes').length,
                    navCount: typeof performance?.getEntriesByType === 'function'
                        ? performance.getEntriesByType('navigation').length
                        : 1,
                    guardStats: window.__ST_TAB_ANTI_RESET_V1092__?.getStats?.() || null,
                    hasSaveGuardTrim: typeof window.__ST_V8_TRIM_SAVE_GUARD__ === 'function',
                    swHtmlCached,
                };
            })()`, 12000);

            assert.equal(before.hasTextarea, true, '#send_textarea not found');
            assert.ok(before.guardStats, 'Missing window.__ST_TAB_ANTI_RESET_V1092__ anti-reset guard');
            assert.equal(before.guardStats.lockHeld, true, 'Web Lock st_lagfix_tab_keepalive must be held while ST tab is active');
            assert.equal(before.hasSaveGuardTrim, true, 'Missing window.__ST_V8_TRIM_SAVE_GUARD__');
            assert.equal(before.swHtmlCached.length, 0, `SW must never cache HTML navigation: ${before.swHtmlCached.join(', ')}`);

            // 3. Open second Chrome tab and switch away/back 3 real rounds
            const swRes = await br.switchTabAndReturn({ rounds: 3, awayMs: 1200 });
            assert.equal(swRes.hiddenObservedCount, 3, `Expected 3 hidden tab transitions, got ${swRes.hiddenObservedCount}/3`);
            assert.equal(swRes.visibleReturnedCount, 3, `Expected 3 visible returns, got ${swRes.visibleReturnedCount}/3`);

            // 4. Verify SillyTavern tab did NOT reset/reload, draft & chat intact, bgTrims ran
            const after = await br.evaluate(`(() => {
                const stCtx = window.SillyTavern?.getContext?.();
                const ta = document.getElementById('send_textarea');
                return {
                    token: window.__bhTabSessionToken || null,
                    draft: ta ? ta.value : null,
                    chid: stCtx?.characterId ?? null,
                    mesCount: document.querySelectorAll('#chat .mes').length,
                    navCount: typeof performance?.getEntriesByType === 'function'
                        ? performance.getEntriesByType('navigation').length
                        : 1,
                    guardStats: window.__ST_TAB_ANTI_RESET_V1092__?.getStats?.() || null,
                };
            })()`, 10000);

            assert.equal(after.token, markerToken, 'SillyTavern page reset/reloaded after switching Chrome tabs!');
            assert.equal(after.navCount, before.navCount, 'Unexpected navigation entry recorded after tab switch');
            assert.equal(after.draft, draftText, `Draft text in #send_textarea was lost after tab switch (got ${after.draft})`);
            assert.equal(after.chid, before.chid, 'Active characterId changed unexpectedly after tab switch');
            assert.ok(after.mesCount >= before.mesCount, `Chat messages dropped (${before.mesCount} -> ${after.mesCount})`);
            assert.ok(
                after.guardStats && after.guardStats.bgTrims >= (before.guardStats.bgTrims || 0) + 3,
                `Expected bgTrims >= ${(before.guardStats.bgTrims || 0) + 3}, got ${after.guardStats?.bgTrims}`,
            );
            assert.equal(after.guardStats.lockHeld, true, 'Web Lock must stay held after returning to ST tab');

            const fatal = filterFatalEvents(br.getEvents());
            assert.equal(fatal.js.length, 0, `JS exceptions during tab-switch check:\n${fatal.js.join('\n')}`);
            assert.equal(fatal.http.length, 0, `HTTP errors during tab-switch check:\n${fatal.http.join('\n')}`);

            const iframeNote = Array.isArray(fatal.thirdPartyIframeJs) && fatal.thirdPartyIframeJs.length > 0
                ? ` (bỏ qua ${fatal.thirdPartyIframeJs.length} lỗi nội bộ iframe thẻ bên thứ 3 about:srcdoc)`
                : '';
            return `Chuyển tab 3/3 lượt (hidden→visible OK): 0 tự F5/reset, giữ nguyên nháp & ${after.mesCount} tin, Web Lock OK, bgTrims ${before.guardStats.bgTrims}→${after.guardStats.bgTrims}, 0 lỗi JS/HTTP${iframeNote}`;
        } finally {
            await br.evaluate(`(() => {
                delete window.__bhTabSessionToken;
                const ta = document.getElementById('send_textarea');
                if (ta) {
                    ta.value = '';
                    ta.dispatchEvent(new Event('input', { bubbles: true }));
                }
            })()`, 5000).catch(() => {});
        }
    },
};

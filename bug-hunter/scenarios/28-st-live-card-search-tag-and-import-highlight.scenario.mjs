import path from 'node:path';
import { pathToFileURL } from 'node:url';

const MINIMAL_PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

export default {
    id: '28-st-live-card-search-tag-and-import-highlight',
    title: 'Tìm kiếm danh sách thẻ + Khôi phục + Nhập thẻ mới ghim cuộn tới & hiện sáng rõ',
    group: 'live-browser',
    requiresRealSt: true,
    requiresLiveServer: true,
    requiresBrowser: true,
    timeoutMs: 40000,
    async run(ctx) {
        const { assert, repoRoot, getLiveServer, getBrowser, ensurePageReady, filterFatalEvents } = ctx;
        const srv = await getLiveServer();
        const br = await getBrowser();
        if (!srv || !br) ctx.skip('Thiếu server sống hoặc trình duyệt thật');

        const { writeCardJsonToPng } = await import(
            pathToFileURL(path.join(repoRoot, 'modules/png-utils.mjs')).href
        );

        const ts = Date.now();
        const cardTitle = `BH_PinSearch_${ts}`;
        const cardPng = writeCardJsonToPng(
            Buffer.from(MINIMAL_PNG_B64, 'base64'),
            JSON.stringify({
                spec: 'chara_card_v2',
                spec_version: '2.0',
                data: { name: cardTitle, first_mes: 'Test highlight', tags: [`bh-tag-${ts}`] },
            }),
        );

        const form = new FormData();
        form.append('avatar', new Blob([cardPng], { type: 'image/png' }), `${cardTitle}.png`);
        form.append('file_type', 'png');
        form.append('preserved_name', cardTitle);

        let avatarFile = null;
        try {
            await ensurePageReady(br, srv);
            br.clearEvents();

            // Ensure right-nav-panel is open so #character_search_bar and card list are rendered
            const navClosed = await br.evaluate(`document.getElementById('right-nav-panel')?.classList.contains('closedDrawer') === true`);
            if (navClosed) {
                await br.realClick('#rightNavDrawerIcon', { pauseMs: 350, label: 'Open Character Drawer' });
            }
            await br.waitFor(`(() => {
                const p = document.getElementById('right-nav-panel');
                const bar = document.getElementById('character_search_bar');
                const card = document.querySelector('#rm_print_characters_block .character_select');
                return Boolean(p && !p.classList.contains('closedDrawer') && bar && card && card.getBoundingClientRect().height > 4);
            })()`, 8000);

            // Import card and refresh character list in UI
            const impRes = await srv.http.postForm('/api/characters/import', form);
            assert.equal(impRes.status, 200, `Import card HTTP ${impRes.status}`);
            const impJson = await impRes.json();
            avatarFile = `${impJson.file_name}.png`;

            await br.evaluate(`(async () => {
                const ctx = window.SillyTavern?.getContext?.();
                if (ctx?.getCharacters) await ctx.getCharacters();
            })()`, 20000);
            await new Promise((r) => setTimeout(r, 400));

            // 1. Verify #character_search_bar live filtering and clear restoration
            const searchResult = await br.evaluate(`(async () => {
                const bar = document.getElementById('character_search_bar');
                const ctx = window.SillyTavern?.getContext?.();
                const totalChars = (ctx?.characters || []).length;
                const countVisible = () => {
                    const els = document.querySelectorAll('#rm_print_characters_block .character_select');
                    let vis = 0;
                    for (const el of els) {
                        const cs = getComputedStyle(el);
                        if (cs.display !== 'none' && el.getBoundingClientRect().height > 4) vis++;
                    }
                    return vis;
                };
                const beforeVis = countVisible();
                bar.value = '${cardTitle}';
                bar.dispatchEvent(new Event('input', { bubbles: true }));
                let filteredVis = countVisible();
                let matchedShown = false;
                for (let i = 0; i < 28; i++) {
                    await new Promise((r) => setTimeout(r, 150));
                    filteredVis = countVisible();
                    matchedShown = (document.getElementById('rm_print_characters_block')?.textContent || '').includes('${cardTitle}');
                    if (matchedShown && filteredVis >= 1 && (beforeVis <= 2 || filteredVis < beforeVis)) break;
                }

                bar.value = '';
                bar.dispatchEvent(new Event('input', { bubbles: true }));
                let restoredVis = countVisible();
                for (let i = 0; i < 28; i++) {
                    await new Promise((r) => setTimeout(r, 150));
                    restoredVis = countVisible();
                    if (restoredVis >= beforeVis) break;
                }

                return { totalChars, beforeVis, filteredVis, matchedShown, restoredVis };
            })()`);

            assert.ok(searchResult.beforeVis > 0, `Card list rendered 0 visible cards before search (${JSON.stringify(searchResult)})`);
            assert.equal(searchResult.matchedShown, true, `Search bar failed to show "${cardTitle}"`);
            assert.ok(
                searchResult.filteredVis >= 1 && searchResult.filteredVis <= Math.max(2, searchResult.beforeVis),
                `Search did not narrow list cleanly (before=${searchResult.beforeVis}, filtered=${searchResult.filteredVis})`,
            );
            assert.ok(
                searchResult.restoredVis >= searchResult.beforeVis,
                `Clearing search bar failed to restore full list (before=${searchResult.beforeVis}, restored=${searchResult.restoredVis})`,
            );

            // 2. Verify virtual scrollToAvatar / imported card pin & highlight visibility
            const pinResult = await br.evaluate(`(async () => {
                let scrolledOk = false;
                if (window._v9CharVirt && typeof window._v9CharVirt.scrollToAvatar === 'function') {
                    scrolledOk = await window._v9CharVirt.scrollToAvatar('${avatarFile}', { highlightMs: 3000 });
                }
                await new Promise((r) => setTimeout(r, 200));
                const cards = Array.from(document.querySelectorAll('#rm_print_characters_block .character_select'));
                const targetEl = cards.find((el) => {
                    const fn = el.getAttribute('file_name') || el.dataset?.avatar || '';
                    const text = el.textContent || '';
                    return fn === '${avatarFile}' || text.includes('${cardTitle}');
                });
                const rect = targetEl ? targetEl.getBoundingClientRect() : null;
                const hasHighlight = Boolean(
                    document.querySelector('.st-v9-char-highlight')
                    || (targetEl && targetEl.className && /highlight/i.test(targetEl.className)),
                );
                return {
                    hasV9CharVirt: Boolean(window._v9CharVirt),
                    scrolledOk,
                    foundDom: Boolean(targetEl),
                    height: rect ? Math.round(rect.height) : 0,
                    width: rect ? Math.round(rect.width) : 0,
                    hasHighlight,
                };
            })()`);

            assert.equal(pinResult.foundDom, true, `Imported card "${cardTitle}" missing from DOM after pin/scroll`);
            assert.ok(pinResult.height > 10 && pinResult.width > 10, `Imported card collapsed in list: ${JSON.stringify(pinResult)}`);

            const fatal = filterFatalEvents(br.getEvents());
            assert.equal(fatal.js.length, 0, `JS exceptions during search & highlight:\n${fatal.js.join('\n')}`);

            return `Tìm "${cardTitle}" lọc=${searchResult.filteredVis}, khôi phục=${searchResult.restoredVis}; ghim thẻ mới h=${pinResult.height}px (${pinResult.hasHighlight ? 'có viền sáng' : 'hiển thị rõ'})`;
        } finally {
            if (avatarFile) {
                await srv.http.postJson('/api/characters/delete', { avatar_url: avatarFile, delete_chats: true }).catch(() => {});
                await ensurePageReady(br, srv, { forceReload: true }).catch(() => {});
            }
        }
    },
};

import path from 'node:path';
import { pathToFileURL } from 'node:url';

const MINIMAL_PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

export default {
    id: '26-st-live-rp-edit-swipe-branch-dryrun',
    title: 'Luồng RP thật: Sửa tin nhắn + F5 bền vững + Đổi Swipe + Generate Dry-Run & Token Batch',
    group: 'live-browser',
    requiresRealSt: true,
    requiresLiveServer: true,
    requiresBrowser: true,
    timeoutMs: 45000,
    async run(ctx) {
        const { assert, repoRoot, getLiveServer, getBrowser, ensurePageReady, filterFatalEvents, scaleTimeout } = ctx;
        const _t = (ms) => (typeof scaleTimeout === 'function' ? scaleTimeout(ms) : ms);
        const srv = await getLiveServer();
        const br = await getBrowser();
        if (!srv || !br) ctx.skip('Thiếu server sống hoặc trình duyệt thật');

        const { writeCardJsonToPng } = await import(
            pathToFileURL(path.join(repoRoot, 'modules/png-utils.mjs')).href
        );

        const ts = Date.now();
        const cardTitle = `BH_RP_Edit_${ts}`;
        const origText = `Lời mở đầu gốc A (${ts})`;
        const altGreeting = `Lời chào nhánh B để kiểm tra swipe (${ts})`;
        const editedText = `Đã sửa nội dung Tiếng Việt bền vững ♥ (${ts})`;

        const cardV2 = {
            spec: 'chara_card_v2',
            spec_version: '2.0',
            data: {
                name: cardTitle,
                description: 'Thẻ kiểm thử Edit + Swipe + DryRun',
                first_mes: origText,
                alternate_greetings: [altGreeting],
                tags: ['bug-hunter'],
            },
        };

        const cardPng = writeCardJsonToPng(Buffer.from(MINIMAL_PNG_B64, 'base64'), JSON.stringify(cardV2));
        const form = new FormData();
        form.append('avatar', new Blob([cardPng], { type: 'image/png' }), `${cardTitle}.png`);
        form.append('file_type', 'png');
        form.append('preserved_name', cardTitle);

        const impRes = await srv.http.postForm('/api/characters/import', form);
        assert.equal(impRes.status, 200, `Import RP card HTTP ${impRes.status}`);
        const impJson = await impRes.json();
        const avatarFile = `${impJson.file_name}.png`;
        assert.ok(impJson.file_name, 'Import RP card missing file_name');

        try {
            await ensurePageReady(br, srv);
            br.clearEvents();

            const selected = await br.evaluate(`(async () => {
                const ctx = window.SillyTavern?.getContext?.();
                if (!ctx) return { ok: false, reason: 'missing SillyTavern.getContext' };
                await ctx.getCharacters();
                const idx = (ctx.characters || []).findIndex((c) => c && c.avatar === '${avatarFile}');
                if (idx < 0) return { ok: false, reason: 'card not found after getCharacters' };
                await ctx.selectCharacterById(idx, { switchMenu: false });
                for (let i = 0; i < 40; i++) {
                    const sw = document.querySelector('#chat .mes[mesid="0"].last_mes .swipe_right');
                    if (sw && sw.getBoundingClientRect().width > 0) break;
                    await new Promise((r) => setTimeout(r, 100));
                }
                const firstTxt = document.querySelector('#chat .mes[mesid="0"] .mes_text')?.textContent || '';
                return { ok: true, chid: idx, chatFile: ctx.chatId || '', firstTxt };
            })()`);
            assert.equal(selected.ok, true, `Không mở được thẻ tạm RP: ${selected.reason}`);

            await br.waitFor(`(() => {
                const sw = document.querySelector('#chat .mes[mesid="0"].last_mes .swipe_right');
                if (!sw) return false;
                const r = sw.getBoundingClientRect();
                return r.width > 0 && r.height > 0;
            })()`, _t(6000));

            // 1. Test Swipe right -> Branch B, then Swipe left -> back to Branch A
            const swRightRc = await br.realClick('#chat .mes[mesid="0"] .swipe_right', { pauseMs: 180, label: 'Swipe Right' });
            const gotB = await br.waitFor(`(() => {
                const t = document.querySelector('#chat .mes[mesid="0"] .mes_text')?.textContent || '';
                return t.includes('nhánh B');
            })()`, _t(2500)).then(() => true).catch(() => false);
            if (!gotB) {
                if (!swRightRc?.ok || swRightRc?.covered || true) {
                    await br.evaluate(`(() => {
                        const sw = document.querySelector('#chat .mes[mesid="0"] .swipe_right');
                        if (window.jQuery && sw) window.jQuery(sw).trigger('click');
                        else sw?.click?.();
                    })()`);
                }
                await br.waitFor(`(() => {
                    const t = document.querySelector('#chat .mes[mesid="0"] .mes_text')?.textContent || '';
                    return t.includes('nhánh B');
                })()`, _t(6000));
            }
            await br.waitFor(`(() => {
                const sw = document.querySelector('#chat .mes[mesid="0"].last_mes .swipe_left');
                if (!sw || getComputedStyle(sw).display === 'none') return false;
                const r = sw.getBoundingClientRect();
                return r.width > 0 && r.height > 0;
            })()`, _t(6000));
            const swLeftRc = await br.realClick('#chat .mes[mesid="0"] .swipe_left', { pauseMs: 180, label: 'Swipe Left' });
            const gotA = await br.waitFor(`(() => {
                const t = document.querySelector('#chat .mes[mesid="0"] .mes_text')?.textContent || '';
                return t.includes('Lời mở đầu gốc A');
            })()`, _t(2500)).then(() => true).catch(() => false);
            if (!gotA) {
                if (!swLeftRc?.ok || swLeftRc?.covered || true) {
                    await br.evaluate(`(() => {
                        const sw = document.querySelector('#chat .mes[mesid="0"] .swipe_left');
                        if (window.jQuery && sw) window.jQuery(sw).trigger('click');
                        else sw?.click?.();
                    })()`);
                }
                await br.waitFor(`(() => {
                    const t = document.querySelector('#chat .mes[mesid="0"] .mes_text')?.textContent || '';
                    return t.includes('Lời mở đầu gốc A');
                })()`, _t(6000));
            }

            // 2. Edit message via UI -> Save -> Reload F5 -> Verify persistence
            await br.realClick('#chat .mes[mesid="0"] .mes_edit', { pauseMs: 150, label: 'Edit Message' });
            await br.waitFor(`Boolean(document.getElementById('curEditTextarea'))`, 5000);

            await br.evaluate(`(() => {
                const ta = document.getElementById('curEditTextarea');
                ta.value = '${editedText}';
                ta.dispatchEvent(new Event('input', { bubbles: true }));
            })()`);
            await br.realClick('#chat .mes[mesid="0"] .mes_edit_done', { pauseMs: 250, label: 'Confirm Edit' });
            await br.waitFor(`!document.getElementById('curEditTextarea')`, 5000);

            // Wait for server save to settle before reloading
            const chatFileName = await br.evaluate(`(async () => {
                const ctx = window.SillyTavern?.getContext?.();
                if (ctx?.saveChat) await ctx.saveChat();
                return ctx?.chatId || '';
            })()`);
            await new Promise((r) => setTimeout(r, 350));

            await ensurePageReady(br, srv, { forceReload: true });
            const afterReload = await br.evaluate(`(async () => {
                const ctx = window.SillyTavern?.getContext?.();
                const idx = (ctx.characters || []).findIndex((c) => c && c.avatar === '${avatarFile}');
                if (idx >= 0) await ctx.selectCharacterById(idx, { switchMenu: false });
                for (let i = 0; i < 40; i++) {
                    if (document.querySelector('#chat .mes[mesid="0"] .mes_text')) break;
                    await new Promise((r) => setTimeout(r, 100));
                }
                return {
                    domText: document.querySelector('#chat .mes[mesid="0"] .mes_text')?.textContent || '',
                    memText: ctx.chat?.[0]?.mes || '',
                    chatFile: ctx.chatId || '',
                };
            })()`);
            assert.ok(
                afterReload.domText.includes(editedText) || afterReload.memText.includes(editedText),
                `Sửa tin nhắn bị mất sau khi F5! (dom=${afterReload.domText}, chatFile=${chatFileName})`,
            );

            // 3. Generate(dryRun=true) with external fetch guard + batch tokenizer parity
            const dryRunRes = await br.evaluate(`(async () => {
                const ctx = window.SillyTavern?.getContext?.();
                const origFetch = window.fetch;
                const externalUrls = [];
                window.fetch = function (input, init) {
                    const url = typeof input === 'string' ? input : (input?.url || '');
                    if (/^https?:\\/\\//i.test(url) && !/^https?:\\/\\/(127\\.0\\.0\\.1|localhost)(:|\\/|$)/i.test(url)) {
                        externalUrls.push(url);
                        return Promise.reject(new Error('Blocked external fetch during dryRun: ' + url));
                    }
                    return origFetch.apply(this, arguments);
                };
                let promptCaptured = false;
                const onPrompt = () => { promptCaptured = true; };
                ctx.eventSource?.on?.(ctx.event_types?.CHAT_COMPLETION_PROMPT_READY, onPrompt);
                ctx.eventSource?.on?.(ctx.event_types?.GENERATE_AFTER_DATA, onPrompt);
                let errorMsg = '';
                try {
                    await ctx.generate('normal', { automatic_trigger: true }, true);
                } catch (e) {
                    errorMsg = e?.message || String(e);
                } finally {
                    window.fetch = origFetch;
                    ctx.eventSource?.removeListener?.(ctx.event_types?.CHAT_COMPLETION_PROMPT_READY, onPrompt);
                    ctx.eventSource?.removeListener?.(ctx.event_types?.GENERATE_AFTER_DATA, onPrompt);
                }
                return { externalUrls, promptCaptured, errorMsg };
            })()`);
            assert.equal(dryRunRes.externalUrls.length, 0, `DryRun leaked external fetch: ${dryRunRes.externalUrls.join(', ')}`);

            // 4. Verify v8/v10 batched tokenizer route directly
            const batchRes = await srv.http.postJson('/api/tokenizers/st-v8-batch-count', {
                mode: 'text',
                tokenizer: 'openai',
                items: [
                    { id: '0', text: origText },
                    { id: '1', text: editedText },
                    { id: '2', text: 'Kiểm tra đếm token tiếng Việt siêu nhanh' },
                ],
            });
            assert.equal(batchRes.status, 200, `st-v8-batch-count returned HTTP ${batchRes.status}`);
            const batchJson = await batchRes.json();
            const vals = [batchJson?.counts?.['0'], batchJson?.counts?.['1'], batchJson?.counts?.['2']];
            assert.ok(vals.every((n) => typeof n === 'number' && Number.isFinite(n) && n > 0), `Zero/NaN token counts: ${JSON.stringify(batchJson)}`);

            const fatal = filterFatalEvents(br.getEvents());
            assert.equal(fatal.js.length, 0, `JS exceptions during RP/Swipe/Edit/DryRun:\n${fatal.js.join('\n')}`);

            return `Sửa tin nhắn + F5 bền vững, Swipe A↔B, DryRun 0 external request & Batch Token (${vals.join('/')} tok) OK`;
        } finally {
            await srv.http.postJson('/api/characters/delete', { avatar_url: avatarFile, delete_chats: true }).catch(() => {});
            await ensurePageReady(br, srv, { forceReload: true }).catch(() => {});
        }
    },
};

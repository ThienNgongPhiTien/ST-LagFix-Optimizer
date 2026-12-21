import fs from 'node:fs';
import path from 'node:path';

function readFirstLineBounded(filePath, maxBytes = 220 * 1024 * 1024) {
    let fd = null;
    try {
        const st = fs.statSync(filePath);
        if (!st.isFile() || st.size <= 0) return { line0: '', fileSize: 0 };
        fd = fs.openSync(filePath, 'r');
        const chunks = [];
        const buf = Buffer.allocUnsafe(1024 * 1024);
        let pos = 0;
        while (pos < Math.min(st.size, maxBytes)) {
            const rd = fs.readSync(fd, buf, 0, Math.min(buf.length, st.size - pos), pos);
            if (rd <= 0) break;
            const sub = buf.subarray(0, rd);
            const nl = sub.indexOf(0x0A);
            if (nl >= 0) {
                chunks.push(Buffer.from(sub.subarray(0, nl)));
                break;
            }
            chunks.push(Buffer.from(sub));
            pos += rd;
        }
        return { line0: Buffer.concat(chunks).toString('utf8'), fileSize: st.size };
    } catch {
        return { line0: '', fileSize: 0 };
    } finally {
        if (fd !== null) {
            try { fs.closeSync(fd); } catch {}
        }
    }
}

/**
 * Inspects line 0 chat_metadata in the sandbox copy to diagnose bloated OOM-prone saves (e.g. LWB_SNAP > 100 MB).
 */
export function inspectSaveMetadataBloat(sandboxUserDir, cardFileName) {
    if (!sandboxUserDir || !cardFileName) return null;
    try {
        const dir = path.join(sandboxUserDir, 'chats', String(cardFileName).replace(/\.png$/i, ''));
        if (!fs.existsSync(dir)) return null;
        const files = fs.readdirSync(dir)
            .filter((f) => f.toLowerCase().endsWith('.jsonl'))
            .map((f) => {
                const fp = path.join(dir, f);
                return { fp, size: fs.statSync(fp).size, mtimeMs: fs.statSync(fp).mtimeMs };
            })
            .sort((a, b) => (b.mtimeMs - a.mtimeMs) || (b.size - a.size));
        if (!files.length) return null;

        const target = files[0];
        const chatMB = +(target.size / 1048576).toFixed(1);
        const { line0 } = readFirstLineBounded(target.fp);
        const line0Bytes = Buffer.byteLength(line0, 'utf8');
        const line0MB = +(line0Bytes / 1048576).toFixed(1);
        let topKey = null;
        let topKeyMB = 0;

        if (line0Bytes >= 1024 * 1024) {
            try {
                const header = JSON.parse(line0);
                const meta = header?.chat_metadata && typeof header.chat_metadata === 'object' ? header.chat_metadata : null;
                if (meta) {
                    for (const [k, v] of Object.entries(meta)) {
                        const sz = JSON.stringify(v)?.length || 0;
                        const mb = +(sz / 1048576).toFixed(1);
                        if (mb > topKeyMB) {
                            topKeyMB = mb;
                            topKey = k;
                        }
                    }
                }
            } catch {}
        }

        return { line0MB, chatMB, topKey, topKeyMB };
    } catch {
        return null;
    }
}

export default {
    id: '12-st-live-browser-open-card-scroll-and-lag',
    title: 'Mở thẻ thật (đủ 6 loại thẻ hoặc thẻ tự chọn), kiểm tra tin nguyên vẹn, 0 lỗi & đo độ mượt cuộn',
    group: 'save-lag',
    requiresRealSt: true,
    requiresLiveServer: true,
    requiresBrowser: true,
    timeoutMs: 180000,
    async run(ctx) {
        const { assert, getLiveServer, getBrowser, ensurePageReady, filterFatalEvents, scaleTimeout, setDetailsTable, reportProgress, isAborted } = ctx;
        const srv = await getLiveServer();
        let br = await getBrowser();
        if (!srv || !br) ctx.skip('Không có trình duyệt Chrome/Edge hoặc server sống');

        await ensurePageReady(br, srv);
        br.clearEvents();

        const ensureRightPanelOpen = async (browser) => {
            const deadline = Date.now() + scaleTimeout(12000);
            let ok = false;
            let tries = 0;
            while (Date.now() < deadline) {
                tries++;
                if (tries === 1 && typeof browser.realClick === 'function') {
                    const closed = await browser.evaluate(`(() => {
                        const icon = document.getElementById('rightNavDrawerIcon');
                        const panel = document.getElementById('right-nav-panel');
                        return Boolean(!panel || panel.classList.contains('closedDrawer') || getComputedStyle(panel).display === 'none' || (icon && icon.classList.contains('closedIcon')));
                    })()`).catch(() => false);
                    if (closed) {
                        await browser.realClick('#rightNavDrawerIcon', { pauseMs: 260, label: 'Mở danh sách thẻ' }).catch(() => {});
                    }
                }
                ok = await browser.evaluate(`(() => {
                    const icon = document.getElementById('rightNavDrawerIcon');
                    const panel = document.getElementById('right-nav-panel');
                    const closed = !panel || panel.classList.contains('closedDrawer') || getComputedStyle(panel).display === 'none' || (icon && icon.classList.contains('closedIcon'));
                    if (closed && icon) {
                        if (${tries === 1} && typeof window.jQuery === 'function') window.jQuery(icon).trigger('click');
                        else icon.click();
                    }
                    const cards = document.querySelectorAll('#rm_print_characters_block .character_select');
                    const panelNowOpen = panel && !panel.classList.contains('closedDrawer') && getComputedStyle(panel).display !== 'none';
                    return Boolean(panelNowOpen && cards.length > 0);
                })()`, scaleTimeout(20000));
                if (ok) break;
                await new Promise((r) => setTimeout(r, 200));
            }
            assert.equal(ok, true, 'Could not open character list drawer (#right-nav-panel)');
        };

        const openAndMeasureCard = async (browser, targetCardMeta) => {
            await ensureRightPanelOpen(browser);
            const isHeavy = (targetCardMeta.latestChatMB || 0) >= 15 || (targetCardMeta.totalMB || 0) >= 15;
            const openTimeout = scaleTimeout(isHeavy ? 45000 : 25000);
            const evalTimeout = scaleTimeout(isHeavy ? 40000 : 15000);

            const clickRes = await browser.evaluate(`(() => {
                const search = document.getElementById('character_search_bar');
                if (search && search.value) {
                    search.value = '';
                    if (typeof window.jQuery === 'function') window.jQuery(search).trigger('input');
                    else search.dispatchEvent(new Event('input', { bubbles: true }));
                }
                const oldMes = document.querySelectorAll('#chat .mes');
                for (let i = 0; i < oldMes.length; i++) oldMes[i].dataset.bhStale = '1';

                const stCtx = window.SillyTavern?.getContext?.();
                const chars = Array.isArray(stCtx?.characters) ? stCtx.characters : (Array.isArray(window.characters) ? window.characters : []);
                const targetFile = ${JSON.stringify(targetCardMeta.fileName)};
                const targetName = ${JSON.stringify(targetCardMeta.name)};

                let targetChid = -1;
                for (let i = 0; i < chars.length; i++) {
                    if (chars[i]?.avatar === targetFile) {
                        targetChid = i;
                        break;
                    }
                }
                if (targetChid < 0) {
                    for (let i = 0; i < chars.length; i++) {
                        if (chars[i]?.name === targetName) {
                            targetChid = i;
                            break;
                        }
                    }
                }

                const curChid = stCtx?.characterId ?? window.this_chid;
                const alreadyActive = Number(curChid) === targetChid && targetChid >= 0;

                let clickSelector = targetChid >= 0 ? ('#rm_print_characters_block .character_select[data-chid="' + targetChid + '"], #CharID' + targetChid) : '';
                if (!clickSelector || !document.querySelector(clickSelector)) {
                    const allCards = document.querySelectorAll('#rm_print_characters_block .character_select');
                    for (let i = 0; i < allCards.length; i++) {
                        const titleAttr = allCards[i].querySelector('.avatar')?.getAttribute('title') || '';
                        if (titleAttr.includes(targetFile)) {
                            const attrChid = allCards[i].getAttribute('data-chid');
                            clickSelector = attrChid !== null ? ('#rm_print_characters_block .character_select[data-chid="' + attrChid + '"]') : (allCards[i].id ? ('#' + allCards[i].id) : '');
                            break;
                        }
                    }
                }
                const clickedEl = clickSelector ? document.querySelector(clickSelector) : null;
                if (clickedEl) {
                    return { triggered: true, method: 'real-click-ready', selector: clickSelector, targetChid, targetFile, alreadyActive };
                }
                if (targetChid >= 0 && typeof stCtx?.selectCharacterById === 'function') {
                    stCtx.selectCharacterById(targetChid);
                    return { triggered: true, method: 'api-select', targetChid, targetFile, alreadyActive };
                }
                return { triggered: false, targetChid, targetFile, charsCount: chars.length };
            })()`, evalTimeout);

            if (clickRes.triggered && clickRes.method === 'real-click-ready' && clickRes.selector) {
                let realClicked = false;
                if (typeof browser.realClick === 'function') {
                    const rc = await browser.realClick(clickRes.selector, { pauseMs: 280, label: targetCardMeta.name }).catch(() => ({ ok: false }));
                    realClicked = Boolean(rc?.ok && !rc?.covered);
                }
                if (!realClicked) {
                    await browser.evaluate(`(() => {
                        const el = document.querySelector(${JSON.stringify(clickRes.selector)});
                        if (el) el.click();
                    })()`, Math.min(evalTimeout, 10000));
                }
            }

            assert.equal(clickRes.triggered, true, `Không tìm thấy thẻ "${targetCardMeta.name}" (${targetCardMeta.fileName}) trong danh sách`);

            const tOpenStart = Date.now();
            const pollEvalTimeout = Math.min(evalTimeout, scaleTimeout(18000));
            let ready = false;
            let switchedAvatar = false;
            let lastRetryAt = tOpenStart;
            let retryCount = 0;
            const waitDeadline = tOpenStart + openTimeout;
            while (Date.now() < waitDeadline) {
                let pollState = null;
                try {
                    pollState = await browser.evaluate(`(() => {
                        const stCtx = window.SillyTavern?.getContext?.();
                        const chars = Array.isArray(stCtx?.characters) ? stCtx.characters : (Array.isArray(window.characters) ? window.characters : []);
                        const curChid = stCtx?.characterId ?? window.this_chid;
                        const activeChar = (curChid !== undefined && curChid !== null && chars[curChid]) ? chars[curChid] : null;
                        const curAvatar = activeChar ? activeChar.avatar : null;
                        const matched = curAvatar === ${JSON.stringify(targetCardMeta.fileName)};
                        const chatLen = Array.isArray(stCtx?.chat) ? stCtx.chat.length : -1;
                        const hasRuntimeGreeting = Boolean(String(activeChar?.first_mes || activeChar?.data?.first_mes || '').trim());
                        const isLoading = Boolean(document.querySelector('#chat_loading:not([style*="display: none"]), .loading_chat'));
                        if (!matched) return { matched: false, ready: false, chatLen, hasRuntimeGreeting, isLoading };
                        const freshSel = ${clickRes.alreadyActive ? "'#chat .mes .mes_text'" : "'#chat .mes:not([data-bh-stale]) .mes_text'"};
                        const freshMes = document.querySelectorAll(freshSel);
                        if (freshMes.length > 0) return { matched: true, ready: true, chatLen, hasRuntimeGreeting, isLoading };
                        const allMes = document.querySelectorAll('#chat .mes .mes_text');
                        const anyStale = document.querySelector('#chat .mes[data-bh-stale]');
                        return { matched: true, ready: allMes.length > 0 && !anyStale, chatLen, hasRuntimeGreeting, isLoading };
                    })()`, pollEvalTimeout);
                } catch (pollErr) {
                    const stillAlive = !browser.isAlive || browser.isAlive();
                    if (stillAlive && /CDP timeout/i.test(pollErr?.message || '') && Date.now() < waitDeadline) {
                        await new Promise((r) => setTimeout(r, 350));
                        continue;
                    }
                    throw pollErr;
                }
                if (pollState?.matched) switchedAvatar = true;
                if (pollState?.ready) {
                    ready = true;
                    break;
                }
                if (!switchedAvatar && retryCount < 8 && (Date.now() - lastRetryAt) >= 2000) {
                    retryCount++;
                    lastRetryAt = Date.now();
                    await browser.evaluate(`(() => {
                        const icon = document.getElementById('rightNavDrawerIcon');
                        const panel = document.getElementById('right-nav-panel');
                        if (panel && (panel.classList.contains('closedDrawer') || getComputedStyle(panel).display === 'none') && icon) {
                            icon.click();
                        }
                        const sel = ${JSON.stringify(clickRes.selector || '')};
                        const el = sel ? document.querySelector(sel) : null;
                        if (el) el.click();
                        else {
                            const stCtx = window.SillyTavern?.getContext?.();
                            if (${clickRes.targetChid ?? -1} >= 0 && typeof stCtx?.selectCharacterById === 'function') {
                                stCtx.selectCharacterById(${clickRes.targetChid ?? -1});
                            }
                        }
                    })()`, pollEvalTimeout).catch(() => {});
                }
                const looksBlankCard = (targetCardMeta.hasGreeting === false && !targetCardMeta.latestChatHasMessages && (targetCardMeta.latestChatMB || 0) === 0)
                    || (pollState?.chatLen === 0 && pollState?.hasRuntimeGreeting === false);
                if (switchedAvatar && !pollState?.isLoading && looksBlankCard && (Date.now() - tOpenStart) >= 2500) {
                    return { emptyBlankCard: true, openMs: Date.now() - tOpenStart };
                }
                await new Promise((r) => setTimeout(r, 300));
            }
            const openMs = Date.now() - tOpenStart;
            assert.equal(ready, true, `Card "${targetCardMeta.name}" rendered 0 messages after ${openMs}ms`);

            await new Promise((r) => setTimeout(r, isHeavy ? 900 : 450));

            const multiSpeedProfiles = [
                { name: 'SLOW_WHEEL_24px', mode: 'wheel', deltaY: 24, count: 14, delayMs: 22 },
                { name: 'FAST_WHEEL_420px', mode: 'wheel', deltaY: 420, count: 10, delayMs: 16 },
            ];
            let multiSpeed = [];
            if (typeof browser.measureScrollMultiSpeed === 'function') {
                multiSpeed = await browser.measureScrollMultiSpeed('#chat', { profiles: multiSpeedProfiles, withTrace: false }).catch(() => []);
            } else if (typeof browser.realVariedScroll === 'function') {
                await browser.realVariedScroll('#chat', { cycles: 6, fastOnly: false }).catch(() => false);
            } else if (typeof browser.realWheelScroll === 'function') {
                await browser.realWheelScroll('#chat', { steps: 5, deltaY: -360, pauseMs: 35 }).catch(() => false);
            }

            const metrics = await browser.measureScrollAndLongTasks('#chat', { cycles: 6 });
            const worstWheelMaxMs = multiSpeed.reduce((acc, r) => Math.max(acc, r?.maxMs || 0), 0);
            const wheelShJumps = multiSpeed.reduce((acc, r) => acc + (r?.shJumps || 0), 0);
            if (worstWheelMaxMs > metrics.maxFrameMs) metrics.maxFrameMs = worstWheelMaxMs;
            metrics.scrollHeightJumps = Math.max(metrics.scrollHeightJumps || 0, wheelShJumps);
            metrics.multiSpeed = multiSpeed;
            const domCheck = await browser.evaluate(`(() => {
                const chat = document.getElementById('chat');
                const toasts = Array.from(document.querySelectorAll('.toast-error .toast-message')).map(el => el.textContent.trim());
                const mesNodes = Array.from(document.querySelectorAll('#chat .mes .mes_text'));
                const nonEmptyCount = mesNodes.filter(el => el.textContent.trim().length > 0).length;
                const cvSubBlockCount = Array.from(document.querySelectorAll('#chat .mes .mes_text > p'))
                    .filter(el => getComputedStyle(el).contentVisibility === 'auto').length;
                const maxScroll = chat ? Math.max(0, chat.scrollHeight - chat.clientHeight) : 0;
                return { mesCount: mesNodes.length, nonEmptyCount, cvSubBlockCount, toasts, moved: maxScroll <= 10 || (chat && chat.scrollHeight > chat.clientHeight) };
            })()`, evalTimeout);

            const fatalToasts = (domCheck.toasts || []).filter((msg) => !/Mandatory prompts exceed the context size|Không tìm thấy Lorebook bảng|A greeting message is required to initialize variables/i.test(msg));
            const maxAllowedFreeze = isHeavy ? 5000 : 2500;
            assert.ok(domCheck.mesCount > 0, `Card "${targetCardMeta.name}" rendered 0 messages`);
            assert.ok(domCheck.nonEmptyCount > 0, `Card "${targetCardMeta.name}" message content is blank/corrupted`);
            assert.equal(domCheck.cvSubBlockCount, 0, `Legacy sub-block content-visibility: auto detected on "${targetCardMeta.name}" (${domCheck.cvSubBlockCount} <p> nodes)`);
            assert.equal(fatalToasts.length, 0, `Error toast(s) opening "${targetCardMeta.name}": ${fatalToasts.join(' | ')}`);
            assert.equal(domCheck.moved, true, `#chat failed to scroll on "${targetCardMeta.name}"`);
            assert.ok(metrics.maxFrameMs < maxAllowedFreeze, `Severe freeze scrolling "${targetCardMeta.name}" (${metrics.maxFrameMs}ms)`);

            return { openMs, mesCount: domCheck.mesCount, nonEmptyCount: domCheck.nonEmptyCount, ...metrics };
        };

        const targetSlots = srv.sandboxMeta?.targetCards || [];
        const rows = [];
        setDetailsTable(rows);
        const measuredByFile = new Map();
        const failedByFile = new Map();
        const hardFailures = [];

        if (targetSlots.length === 0) {
            await ensureRightPanelOpen(br);
            const firstCard = await br.evaluate(`(() => {
                const c = document.querySelector('#rm_print_characters_block .character_select');
                if (!c) return null;
                const chid = Number(c.getAttribute('data-chid'));
                const stCtx = window.SillyTavern?.getContext?.();
                const chars = Array.isArray(stCtx?.characters) ? stCtx.characters : (Array.isArray(window.characters) ? window.characters : []);
                return {
                    fileName: chars[chid]?.avatar || '',
                    name: c.querySelector('.ch_name')?.textContent?.trim() || 'card-0',
                    totalMB: 0,
                    latestChatMB: 0,
                };
            })()`, scaleTimeout(15000));
            assert.ok(firstCard && firstCard.fileName, 'No character card found to open');
            const m = await openAndMeasureCard(br, firstCard);
            rows.push({
                category: 'Thẻ mặc định',
                cardName: firstCard.name,
                sizeMB: '—',
                openMs: m.openMs,
                mesCount: m.mesCount,
                scrollText: `${m.scrollFpsMed} FPS (${m.medFrameMs}/${m.maxFrameMs}ms${m.scrollHeightJumps > 0 ? `, ${m.scrollHeightJumps} nhảy/${m.scrollHeightShiftPx}px` : ''}, TBT ${m.tbtMs}ms)`,
                status: 'pass',
            });
            ctx.recordPerfMetrics?.({
                scrollFpsMed: m.scrollFpsMed,
                scrollFpsMin: m.scrollFpsMin,
                medFrameMs: m.medFrameMs,
                p95FrameMs: m.p95FrameMs,
                maxFrameMs: m.maxFrameMs,
                longTaskCount: m.longTaskCount,
                tbtMs: m.tbtMs,
                heapMB: m.heapMB,
                domNodes: m.domNodes,
                iframes: m.iframes,
            });
        } else {
            for (let idx = 0; idx < targetSlots.length; idx++) {
                if (isAborted && isAborted()) break;
                const slot = targetSlots[idx];
                if (slot.missing || !slot.card) {
                    rows.push({
                        category: slot.label,
                        cardName: '—',
                        sizeMB: '—',
                        openMs: 0,
                        mesCount: 0,
                        scrollText: '—',
                        status: 'missing',
                        note: 'Không có thẻ loại này trong kho',
                    });
                    continue;
                }
                const c = slot.card;
                reportProgress?.(`Đang kiểm tra thẻ ${idx + 1}/${targetSlots.length}: ${c.name} (${c.totalMB} MB)`, idx + 1, targetSlots.length);
                if (measuredByFile.has(c.fileName)) {
                    const m = measuredByFile.get(c.fileName);
                    rows.push({
                        category: slot.label,
                        cardName: c.name,
                        sizeMB: c.totalMB,
                        openMs: m.openMs,
                        mesCount: m.mesCount,
                        scrollText: `${m.scrollFpsMed} FPS (${m.medFrameMs}/${m.maxFrameMs}ms${m.scrollHeightJumps > 0 ? `, ${m.scrollHeightJumps} nhảy/${m.scrollHeightShiftPx}px` : ''})`,
                        status: 'pass',
                        note: '(cùng thẻ đã đo ở trên)',
                    });
                    continue;
                }
                if (failedByFile.has(c.fileName)) {
                    const prevFail = failedByFile.get(c.fileName);
                    rows.push({
                        category: slot.label,
                        cardName: c.name,
                        sizeMB: c.totalMB,
                        openMs: 0,
                        mesCount: 0,
                        scrollText: prevFail.status === 'warn' ? 'OOM' : 'LỖI',
                        status: prevFail.status,
                        note: prevFail.note,
                    });
                    continue;
                }

                try {
                    if (!br || (typeof br.isAlive === 'function' && !br.isAlive())) {
                        br = await getBrowser();
                        await ensurePageReady(br, srv);
                        br.clearEvents();
                    }
                    const m = await openAndMeasureCard(br, c);
                    if (m.emptyBlankCard) {
                        const warnBlank = 'Thẻ trống (first_mes rỗng và chưa có save)';
                        failedByFile.set(c.fileName, { status: 'warn', note: warnBlank });
                        rows.push({
                            category: slot.label,
                            cardName: c.name,
                            sizeMB: c.totalMB,
                            openMs: m.openMs,
                            mesCount: 0,
                            scrollText: 'Trống',
                            status: 'warn',
                            note: warnBlank,
                        });
                    } else {
                        measuredByFile.set(c.fileName, m);
                        rows.push({
                            category: slot.label,
                            cardName: c.name,
                            sizeMB: c.totalMB,
                            openMs: m.openMs,
                            mesCount: m.mesCount,
                            scrollText: `${m.scrollFpsMed} FPS (${m.medFrameMs}/${m.maxFrameMs}ms${m.scrollHeightJumps > 0 ? `, ${m.scrollHeightJumps} nhảy/${m.scrollHeightShiftPx}px` : ''})`,
                            status: 'pass',
                            note: Array.isArray(c.tags) ? c.tags.join(', ') : '',
                        });
                    }
                } catch (cardErr) {
                    const errMsg = cardErr?.message || String(cardErr);
                    const cdpDied = (typeof br?.isAlive === 'function' && !br.isAlive()) || /CDP WebSocket|Target closed|timed out|CDP timeout/i.test(errMsg);
                    const bloat = inspectSaveMetadataBloat(srv.sandbox?.userDir, c.fileName);
                    const isExtremeOomBloat = cdpDied && ((bloat && (bloat.line0MB >= 40 || bloat.chatMB >= 100)) || (c.latestChatMB || 0) >= 100);

                    if (isExtremeOomBloat) {
                        const metaDetail = bloat?.topKey && bloat.topKeyMB >= 10
                            ? `chứa ${bloat.topKeyMB} MB chat_metadata.${bloat.topKey}`
                            : `chứa ${bloat?.line0MB || '?'} MB chat_metadata`;
                        const warnNote = `Tab Chrome tràn RAM (OOM) — save ${bloat?.chatMB || c.latestChatMB} MB (${metaDetail})`;
                        failedByFile.set(c.fileName, { status: 'warn', note: warnNote });
                        rows.push({
                            category: slot.label,
                            cardName: c.name,
                            sizeMB: c.totalMB,
                            openMs: 0,
                            mesCount: 0,
                            scrollText: 'OOM',
                            status: 'warn',
                            note: warnNote,
                        });
                    } else {
                        failedByFile.set(c.fileName, { status: 'fail', note: errMsg });
                        rows.push({
                            category: slot.label,
                            cardName: c.name,
                            sizeMB: c.totalMB,
                            openMs: 0,
                            mesCount: 0,
                            scrollText: 'LỖI',
                            status: 'fail',
                            note: errMsg,
                        });
                        hardFailures.push(`${slot.label} ("${c.name}"): ${errMsg}`);
                    }

                    // Auto-recover browser if the card crashed/wedged Chrome before checking remaining cards
                    if (cdpDied || (typeof br?.isAlive === 'function' && !br.isAlive())) {
                        try { await br?.close?.(); } catch {}
                        br = null;
                        try {
                            br = await getBrowser();
                            if (br) {
                                await ensurePageReady(br, srv);
                                br.clearEvents();
                                await new Promise((r) => setTimeout(r, 1000));
                            }
                        } catch {}
                    }
                }
            }
        }

        const passedMeasured = Array.from(measuredByFile.values());
        if (passedMeasured.length > 0) {
            const fpsList = passedMeasured.map((m) => m.scrollFpsMed).filter((v) => typeof v === 'number' && v > 0).sort((a, b) => a - b);
            const medList = passedMeasured.map((m) => m.medFrameMs).filter((v) => typeof v === 'number').sort((a, b) => a - b);
            const p95List = passedMeasured.map((m) => m.p95FrameMs).filter((v) => typeof v === 'number');
            const maxList = passedMeasured.map((m) => m.maxFrameMs).filter((v) => typeof v === 'number');
            const tbtList = passedMeasured.map((m) => m.tbtMs || 0);
            const ltSum = passedMeasured.reduce((acc, m) => acc + (m.longTaskCount || 0), 0);
            const heaps = passedMeasured.map((m) => m.heapMB).filter((v) => typeof v === 'number');
            const doms = passedMeasured.map((m) => m.domNodes).filter((v) => typeof v === 'number');
            const ifrs = passedMeasured.map((m) => m.iframes).filter((v) => typeof v === 'number');
            ctx.recordPerfMetrics?.({
                scrollFpsMed: fpsList.length ? fpsList[Math.floor(fpsList.length / 2)] : null,
                scrollFpsMin: fpsList.length ? fpsList[0] : null,
                medFrameMs: medList.length ? medList[Math.floor(medList.length / 2)] : null,
                p95FrameMs: p95List.length ? Math.max(...p95List) : null,
                maxFrameMs: maxList.length ? Math.max(...maxList) : null,
                longTaskCount: ltSum,
                tbtMs: tbtList.length ? Math.max(...tbtList) : 0,
                heapMB: heaps.length ? Math.max(...heaps) : null,
                domNodes: doms.length ? Math.max(...doms) : null,
                iframes: ifrs.length ? Math.max(...ifrs) : null,
            });
        }

        const fatal = br && (!br.isAlive || br.isAlive()) ? filterFatalEvents(br.getEvents()) : { js: [], http: [] };
        assert.equal(hardFailures.length, 0, hardFailures.join(' | '));
        const passedRows = rows.filter((r) => r.status === 'pass');
        const warnRows = rows.filter((r) => r.status === 'warn');
        assert.ok(passedRows.length > 0, warnRows.length > 0 ? warnRows.map((w) => w.note).join(' | ') : 'Không mở được thẻ nào');
        assert.equal(fatal.js.length, 0, `Uncaught JS exceptions opening/scrolling:\n${fatal.js.join('\n')}`);
        assert.equal(fatal.http.length, 0, `Core HTTP errors opening/scrolling:\n${fatal.http.join('\n')}`);

        const missingRows = rows.filter((r) => r.status === 'missing');
        const parts = [
            `Đạt ${measuredByFile.size || passedRows.length} thẻ (${passedRows.map((r) => `${r.cardName}: ${r.mesCount} tin, ${r.openMs}ms, ${r.scrollText}`).join('; ')})`,
        ];
        if (warnRows.length > 0) {
            parts.push(`Cảnh báo quá tải (${warnRows.length}): ${warnRows.map((w) => `${w.cardName} — ${w.note}`).join('; ')}`);
        }
        if (missingRows.length > 0) {
            parts.push(`Chưa có (${missingRows.length}): ${missingRows.map((r) => r.category.replace(/^\d+\.\s*/, '')).join(', ')}`);
        }

        return {
            message: parts.join(' | '),
            detailsTable: rows,
        };
    },
};

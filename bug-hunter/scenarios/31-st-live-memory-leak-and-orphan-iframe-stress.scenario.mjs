export default {
    id: '31-st-live-memory-leak-and-orphan-iframe-stress',
    title: 'Stress Test 3 chu kỳ chuyển thẻ liên tục: Phát hiện rò rỉ RAM (JS Heap) & Iframe mồ côi',
    group: 'live-browser',
    requiresRealSt: true,
    requiresLiveServer: true,
    requiresBrowser: true,
    timeoutMs: 60000,
    async run(ctx) {
        const { assert, getLiveServer, getBrowser, ensurePageReady, filterFatalEvents } = ctx;
        const srv = await getLiveServer();
        const br = await getBrowser();
        if (!srv || !br) ctx.skip('Thiếu server sống hoặc trình duyệt thật');

        await ensurePageReady(br, srv);
        br.clearEvents();

        const pickInfo = await br.evaluate(`(() => {
            const ctx = window.SillyTavern?.getContext?.();
            const chars = ctx?.characters || [];
            const candidates = [];
            for (let i = 0; i < chars.length; i++) {
                const c = chars[i];
                if (!c || !c.name) continue;
                if (/asmr/i.test(c.name) || /asmr/i.test(c.avatar || '')) continue;
                candidates.push({ idx: i, name: c.name, avatar: c.avatar || '' });
            }
            return { total: chars.length, candidates: candidates.slice(0, 6) };
        })()`);

        if (pickInfo.candidates.length < 2) {
            ctx.skip(`Cần ít nhất 2 thẻ không phải ASMR để stress switch (hiện có ${pickInfo.candidates.length})`);
        }

        // Prefer first 3 distinct non-ASMR cards
        const chosen = pickInfo.candidates.slice(0, 3);
        const snapExpr = `(() => {
            const heapMB = performance.memory ? +(performance.memory.usedJSHeapSize / 1048576).toFixed(1) : null;
            return {
                heapMB,
                domNodes: document.getElementsByTagName('*').length,
                totalIframes: document.querySelectorAll('iframe').length,
                chatIframes: document.querySelectorAll('#chat iframe').length,
            };
        })()`;

        const takeSnap = async () => {
            if (typeof br.collectGarbage === 'function') {
                await br.collectGarbage();
            }
            return await br.evaluate(snapExpr);
        };

        // Warmup switch into first card so background singletons (e.g. TH-script--*) settle
        await br.evaluate(`(async () => {
            const ctx = window.SillyTavern?.getContext?.();
            await ctx.selectCharacterById(${chosen[0].idx}, { switchMenu: false });
        })()`);
        await new Promise((r) => setTimeout(r, 700));
        const baseline = await takeSnap();

        const cycleStats = [];
        for (let cycle = 1; cycle <= 3; cycle++) {
            for (const c of chosen) {
                await br.evaluate(`(async () => {
                    const ctx = window.SillyTavern?.getContext?.();
                    await ctx.selectCharacterById(${c.idx}, { switchMenu: false });
                })()`, 15000);
                await new Promise((r) => setTimeout(r, 350));
            }
            const snap = await takeSnap();
            cycleStats.push({ cycle, ...snap });
        }

        // Return to first card and let microtasks settle
        await br.evaluate(`(async () => {
            const ctx = window.SillyTavern?.getContext?.();
            await ctx.selectCharacterById(${chosen[0].idx}, { switchMenu: false });
        })()`, 15000);
        await new Promise((r) => setTimeout(r, 500));
        const finalSnap = await takeSnap();

        const iframeDelta = finalSnap.totalIframes - baseline.totalIframes;
        assert.ok(
            iframeDelta <= 15,
            `Rò rỉ iframe mồ côi sau 3 chu kỳ chuyển thẻ: baseline=${baseline.totalIframes}, final=${finalSnap.totalIframes} (+${iframeDelta})`,
        );

        // Compare Cycle 1 steady-state (after all 3 cards loaded once) vs Final so one-time cache warmup is separated from continuous memory leaks
        const warmRef = cycleStats[0];
        let heapSummary = 'N/A';
        if (warmRef?.heapMB !== null && finalSnap.heapMB !== null && warmRef.heapMB > 0) {
            const cycleDeltaMB = +(finalSnap.heapMB - warmRef.heapMB).toFixed(1);
            const cycleGrowthPct = +((cycleDeltaMB / warmRef.heapMB) * 100).toFixed(1);
            heapSummary = `base=${baseline.heapMB}MB, c1=${warmRef.heapMB}→final=${finalSnap.heapMB}MB (Δc1=${cycleDeltaMB >= 0 ? '+' : ''}${cycleDeltaMB}MB / ${cycleGrowthPct}%)`;
            assert.equal(
                cycleDeltaMB > 180 && cycleGrowthPct > 50,
                false,
                `Rò rỉ RAM liên tục qua các chu kỳ: ${heapSummary}`,
            );
        }

        const fatal = filterFatalEvents(br.getEvents());
        assert.equal(fatal.js.length, 0, `JS exceptions during 3-cycle stress:\n${fatal.js.join('\n')}`);

        return `Stress 3 chu kỳ (${chosen.length} thẻ): Heap [${heapSummary}], Iframes ${baseline.totalIframes}→${finalSnap.totalIframes} (Δ${iframeDelta >= 0 ? '+' : ''}${iframeDelta}), DOM ${finalSnap.domNodes}`;
    },
};

export default {
    id: '42-st-live-console-oom-guard',
    title: 'Chặn rò rỉ console.log đa tầng (kể cả khi script bọc đè sau) & kiểm tra bộ cảnh báo RAM Tab',
    group: 'live-browser',
    requiresRealSt: true,
    requiresLiveServer: true,
    requiresBrowser: true,
    timeoutMs: 35000,
    async run(ctx) {
        const { assert, getLiveServer, getBrowser, ensurePageReady, filterFatalEvents } = ctx;
        const srv = await getLiveServer();
        const br = await getBrowser();
        if (!srv || !br) ctx.skip('Thiếu server sống hoặc trình duyệt thật');

        await ensurePageReady(br, srv);
        br.clearEvents();

        const res = await br.evaluate(`(() => {
            const guard = window.__ST_CONSOLE_LOG_GUARD__;
            if (!guard || !guard.installed) {
                return { ok: false, reason: 'Thiếu window.__ST_CONSOLE_LOG_GUARD__' };
            }
            const beforeStats = guard.getStats();
            const captured = [];
            const prevLog = console.log;
            let shortSeen = false;
            let maxArgLenSeen = 0;

            try {
                // Simulate late-loading interceptor (App Terminal Debug / kaiz-collection) wrapping console.log after ST-SpeedBoost
                console.log = function (...args) {
                    const joined = args.map((a) => typeof a === 'string' ? a : String(a)).join(' ');
                    if (joined.includes('bh_normal_ok')) shortSeen = true;
                    if (joined.length > maxArgLenSeen) maxArgLenSeen = joined.length;
                    captured.push(joined.length);
                    return prevLog.apply(this, args);
                };

                console.log('bh_normal_ok', 42);
                console.log('[WorldBook] Processed globalLore and charLore entries', 'X'.repeat(120 * 1024));
                console.log('bh_giant_dump', 'Y'.repeat(320 * 1024));
            } finally {
                console.log = prevLog;
            }

            const afterStats = guard.getStats();
            const ramGuard = window.__ST_TAB_RAM_GUARD__?.checkNow?.() || null;

            return {
                ok: true,
                lockedProperty: Boolean(guard.lockedProperty),
                shortSeen,
                maxArgLenSeen,
                capturedCount: captured.length,
                wbDelta: afterStats.suppressedWorldBook - beforeStats.suppressedWorldBook,
                truncDelta: afterStats.truncatedLogs - beforeStats.truncatedLogs,
                savedKBDelta: afterStats.savedKB - beforeStats.savedKB,
                ramGuard,
            };
        })()`, 15000);

        assert.equal(res.ok, true, res.reason || 'Console OOM guard check failed');
        assert.equal(res.lockedProperty, true, 'console.log getter/setter guard must stay locked');
        assert.equal(res.shortSeen, true, 'Normal short console.log must pass through intact');
        assert.ok(res.wbDelta >= 1, `Expected WorldBook dump suppression >= 1, got ${res.wbDelta}`);
        assert.ok(res.truncDelta >= 1, `Expected generic giant log truncation >= 1, got ${res.truncDelta}`);
        assert.ok(res.maxArgLenSeen > 0 && res.maxArgLenSeen < 2048, `Late wrapper must never see multi-hundred-KB strings, got max=${res.maxArgLenSeen}`);
        assert.ok(res.savedKBDelta >= 400, `Expected savedKB >= 400 KB, got ${res.savedKBDelta}`);
        assert.ok(res.ramGuard && res.ramGuard.supported === true, 'Tab RAM guard must report supported=true on Chromium');
        assert.ok(res.ramGuard.limitMB > 0 && res.ramGuard.warnThresholdMB > 0, 'Invalid Tab RAM guard metrics');

        const fatal = filterFatalEvents(br.getEvents());
        assert.equal(fatal.js.length, 0, `JS errors: ${fatal.js.join(' | ')}`);
        return `Chặn đa tầng OK (WB=${res.wbDelta}, trunc=${res.truncDelta}, max wrapper=${res.maxArgLenSeen} ký tự, cứu ${res.savedKBDelta} KB) • RAM Tab=${res.ramGuard.usedMB}/${res.ramGuard.limitMB} MB (ngưỡng ${res.ramGuard.warnThresholdMB} MB)`;
    },
};

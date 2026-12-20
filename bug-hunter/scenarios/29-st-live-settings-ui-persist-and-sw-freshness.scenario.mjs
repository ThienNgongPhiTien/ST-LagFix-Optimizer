export default {
    id: '29-st-live-settings-ui-persist-and-sw-freshness',
    title: 'Đổi Setting UI + F5 giữ nguyên (Delta-Patch) & Service Worker không cache đè file cốt lõi',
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

        const markerVal = `bh_persist_${Date.now()}`;
        let hadOrig = false;
        let origVal = undefined;

        const readProbeFromServer = async () => {
            const res = await srv.http.postJson('/api/settings/get', {});
            if (res.status !== 200) return undefined;
            const d = await res.json();
            const s = typeof d?.settings === 'string' ? JSON.parse(d.settings) : d?.settings;
            return s?.extension_settings?.__bh_settings_probe;
        };

        try {
            // 1. Persist a clean marker through real ST extension_settings + saveSettingsDebounced, awaiting SETTINGS_UPDATED
            const before = await br.evaluate(`(async () => {
                const ctx = window.SillyTavern?.getContext?.();
                const ext = ctx?.extensionSettings;
                if (!ext) return { ok: false, reason: 'missing extensionSettings' };
                const had = Object.prototype.hasOwnProperty.call(ext, '__bh_settings_probe');
                const oldVal = ext.__bh_settings_probe;
                const evName = ctx.event_types?.SETTINGS_UPDATED || 'settings_updated';
                let fired = false;
                let timerId = 0;
                const waitUpdated = new Promise((resolve) => {
                    const handler = () => {
                        fired = true;
                        if (timerId) clearTimeout(timerId);
                        resolve(true);
                    };
                    if (typeof ctx.eventSource?.once === 'function') {
                        ctx.eventSource.once(evName, handler);
                    } else if (typeof ctx.eventSource?.on === 'function') {
                        const wrap = () => {
                            ctx.eventSource?.removeListener?.(evName, wrap);
                            handler();
                        };
                        ctx.eventSource.on(evName, wrap);
                    }
                    timerId = setTimeout(() => resolve(false), 14000);
                });
                ext.__bh_settings_probe = '${markerVal}';
                ctx.saveSettingsDebounced?.();
                const updated = await waitUpdated;
                return { ok: true, had, oldVal, updated, fired };
            })()`, 18000);
            assert.equal(before.ok, true, before.reason || 'extensionSettings unavailable');
            assert.equal(before.updated, true, 'SETTINGS_UPDATED event did not fire within 14s after saveSettingsDebounced()');
            hadOrig = Boolean(before.had);
            origVal = before.oldVal;

            let serverVal = await readProbeFromServer();
            const pollDeadline = Date.now() + 4000;
            while (serverVal !== markerVal && Date.now() < pollDeadline) {
                await new Promise((r) => setTimeout(r, 200));
                serverVal = await readProbeFromServer();
            }
            assert.equal(serverVal, markerVal, `Server /api/settings/get did not return __bh_settings_probe=${markerVal} after SETTINGS_UPDATED (got ${serverVal})`);

            await ensurePageReady(br, srv, { forceReload: true });
            const afterF5 = await br.evaluate(`window.SillyTavern?.getContext?.()?.extensionSettings?.__bh_settings_probe || null`);
            assert.equal(afterF5, markerVal, `Setting saved via saveSettingsDebounced did not survive F5 (got ${afterF5})`);

            // 2. Service Worker script freshness + bucket audit
            const swRes = await srv.http.get('/st-v8-sw.js');
            assert.equal(swRes.status, 200, `/st-v8-sw.js returned HTTP ${swRes.status}`);
            const swText = await swRes.text();
            assert.ok(
                swText.includes("'/script.js'") && /st-v\[89\]-/.test(swText) && swText.includes("'/scripts/extensions/'"),
                'st-v8-sw.js missing exclusion rules for core scripts',
            );

            const swAudit = await br.evaluate(`(async () => {
                const regs = navigator.serviceWorker ? await navigator.serviceWorker.getRegistrations() : [];
                const cacheKeys = window.caches ? await caches.keys() : [];
                const staleCoreUrls = [];
                let totalCached = 0;
                for (const key of cacheKeys) {
                    if (!/^st-v[89]-assets-/i.test(key)) continue;
                    const cache = await caches.open(key);
                    const reqs = await cache.keys();
                    totalCached += reqs.length;
                    for (const req of reqs) {
                        const p = new URL(req.url).pathname;
                        if (p === '/script.js' || /^\\/scripts\\/st-v[89]-/i.test(p)) {
                            staleCoreUrls.push(key + ':' + p);
                        }
                    }
                }
                return { regCount: regs.length, cacheKeys, totalCached, staleCoreUrls };
            })()`);
            assert.equal(
                swAudit.staleCoreUrls.length,
                0,
                `Service Worker illegally cached core script/sidecar: ${swAudit.staleCoreUrls.join(', ')}`,
            );

            const fatal = filterFatalEvents(br.getEvents());
            assert.equal(fatal.js.length, 0, `JS exceptions during Settings/SW check:\n${fatal.js.join('\n')}`);

            return `Setting Delta-Patch giữ nguyên sau F5 (${markerVal}); SW (${swAudit.regCount} reg, ${swAudit.totalCached} cached static, 0 file lõi bị cache đè)`;
        } finally {
            await br.evaluate(`(async () => {
                const ctx = window.SillyTavern?.getContext?.();
                const ext = ctx?.extensionSettings;
                if (!ext) return;
                const evName = ctx.event_types?.SETTINGS_UPDATED || 'settings_updated';
                const waitClean = new Promise((resolve) => {
                    const timerId = setTimeout(() => resolve(false), 8000);
                    const done = () => { clearTimeout(timerId); resolve(true); };
                    if (typeof ctx.eventSource?.once === 'function') ctx.eventSource.once(evName, done);
                    else done();
                });
                if (${hadOrig ? 'true' : 'false'}) ext.__bh_settings_probe = ${JSON.stringify(origVal)};
                else delete ext.__bh_settings_probe;
                ctx.saveSettingsDebounced?.();
                await waitClean;
            })()`, 10000).catch(() => {});
        }
    },
};

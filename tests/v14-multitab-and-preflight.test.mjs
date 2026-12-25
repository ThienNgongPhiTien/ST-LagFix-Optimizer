// @ts-check
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const REPO_ROOT = path.resolve(new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:\/)/, '$1'));

/**
 * In-memory BroadcastChannel hub that faithfully mimics same-origin cross-tab delivery.
 */
function createMockBroadcastHub() {
    /** @type {Map<string, Set<any>>} */
    const channelsByName = new Map();
    /** @type {Array<{ channel: string, data: any, bytes: number }>} */
    const sentLog = [];

    class MockBroadcastChannel {
        /** @param {string} name */
        constructor(name) {
            this.name = String(name);
            this.closed = false;
            /** @type {((ev: { data: any }) => void) | null} */
            this.onmessage = null;
            /** @type {Set<(ev: { data: any }) => void>} */
            this._listeners = new Set();
            if (!channelsByName.has(this.name)) channelsByName.set(this.name, new Set());
            channelsByName.get(this.name).add(this);
        }

        /** @param {string} type @param {(ev: any) => void} fn */
        addEventListener(type, fn) {
            if (type === 'message' && typeof fn === 'function') this._listeners.add(fn);
        }

        /** @param {string} type @param {(ev: any) => void} fn */
        removeEventListener(type, fn) {
            if (type === 'message') this._listeners.delete(fn);
        }

        /** @param {any} data */
        postMessage(data) {
            if (this.closed) throw new Error('BroadcastChannel is closed');
            const cloned = structuredClone(data);
            const serialized = JSON.stringify(cloned);
            sentLog.push({
                channel: this.name,
                data: cloned,
                bytes: Buffer.byteLength(serialized, 'utf8'),
            });
            const peers = channelsByName.get(this.name);
            if (!peers) return;
            for (const peer of [...peers]) {
                if (peer === this || peer.closed) continue;
                const ev = { data: structuredClone(cloned) };
                if (typeof peer.onmessage === 'function') peer.onmessage(ev);
                for (const fn of peer._listeners) fn(ev);
            }
        }

        close() {
            this.closed = true;
            channelsByName.get(this.name)?.delete(this);
        }
    }

    return {
        MockBroadcastChannel,
        sentLog,
        openCount(name = 'st-lagfix-sync-v14') {
            return channelsByName.get(name)?.size ?? 0;
        },
    };
}

/**
 * Creates an isolated mock browser window + document pair for multi-tab tests.
 * @param {any} BroadcastChannelCtor
 * @param {{ withLocks?: boolean, visibilityState?: string }} [opts]
 */
function createMockTabEnv(BroadcastChannelCtor, { withLocks = false, visibilityState = 'visible' } = {}) {
    /** @type {Map<string, Set<Function>>} */
    const winListeners = new Map();
    /** @type {Map<string, Set<Function>>} */
    const docListeners = new Map();
    /** @type {Array<{ name: string, options: any, released: boolean }>} */
    const lockCalls = [];

    const doc = {
        visibilityState,
        addEventListener(ev, fn) {
            if (!docListeners.has(ev)) docListeners.set(ev, new Set());
            docListeners.get(ev).add(fn);
        },
        removeEventListener(ev, fn) {
            docListeners.get(ev)?.delete(fn);
        },
        dispatch(ev, payload = {}) {
            for (const fn of [...(docListeners.get(ev) || [])]) fn(payload);
        },
    };

    /** @type {Record<string, any>} */
    const nav = { userAgent: 'Mozilla/5.0 Chrome/135.0' };
    if (withLocks) {
        /** @type {Set<string>} */
        const heldNames = new Set();
        nav.locks = {
            async request(name, options, cb) {
                const record = { name, options, released: false };
                lockCalls.push(record);
                if (options?.ifAvailable && heldNames.has(name)) {
                    return await cb(null);
                }
                heldNames.add(name);
                try {
                    return await cb({ name });
                } finally {
                    heldNames.delete(name);
                    record.released = true;
                }
            },
        };
    }

    /** @type {Record<string, any>} */
    const win = {
        BroadcastChannel: BroadcastChannelCtor,
        navigator: nav,
        addEventListener(ev, fn) {
            if (!winListeners.has(ev)) winListeners.set(ev, new Set());
            winListeners.get(ev).add(fn);
        },
        removeEventListener(ev, fn) {
            winListeners.get(ev)?.delete(fn);
        },
        dispatch(ev, payload = {}) {
            for (const fn of [...(winListeners.get(ev) || [])]) fn(payload);
        },
    };

    return { win, doc, lockCalls, winListeners, docListeners };
}

test('FM7: BroadcastChannel 2-tab sync invalidates preset, WI, settings & tokenCache with <200B payload, zero chat text & zero echo loop', async () => {
    const { installMultiTabSync, CHANNEL_NAME } = await import('../extensions/ST-SpeedBoost/multitab-sync.js');
    const { createPresetMirrorStore } = await import('../templates/st-v9-preset-mirror.js');
    const { createShardedTokenCacheController } = await import('../templates/st-v8-token-client.js');

    assert.equal(CHANNEL_NAME, 'st-lagfix-sync-v14');

    const hub = createMockBroadcastHub();
    const envA = createMockTabEnv(hub.MockBroadcastChannel);
    const envB = createMockTabEnv(hub.MockBroadcastChannel);

    const idbData = new Map();
    const sharedIdb = {
        async getAll() { return [...idbData.values()]; },
        async put(rec) { idbData.set(rec.name, rec); return true; },
        async del(name) { idbData.delete(name); return true; },
    };

    const presetA = createPresetMirrorStore({ idbBackend: sharedIdb, targetGlobal: envA.win });
    const presetB = createPresetMirrorStore({ idbBackend: sharedIdb, targetGlobal: envB.win });
    presetB.put('MainPreset', 'etag-1', { temperature: 0.8 }, { fromIdb: true });
    assert.deepEqual(presetB.getSync('MainPreset'), { temperature: 0.8 });

    const wiCacheB = new Map([['FantasyBook', { entries: { 0: { uid: 0 } } }]]);
    let settingsResetsB = 0;

    const shardDisk = new Map([
        ['tc:chat-alpha', { 'gpt4-h1': 11 }],
        ['tc:__chats__', ['chat-alpha']],
    ]);
    const shardStore = {
        async getItem(k) { return shardDisk.has(k) ? structuredClone(shardDisk.get(k)) : null; },
        async setItem(k, v) { shardDisk.set(k, structuredClone(v)); },
        async removeItem(k) { shardDisk.delete(k); },
        async keys() { return [...shardDisk.keys()]; },
    };

    const cacheA = { 'chat-alpha': { 'gpt4-h1': 11 } };
    const cacheB = {};
    const tokA = createShardedTokenCacheController({ store: shardStore, cache: cacheA, targetGlobal: envA.win });
    const tokB = createShardedTokenCacheController({ store: shardStore, cache: cacheB, targetGlobal: envB.win });
    await tokB.loadActiveChat('chat-alpha');
    assert.equal(cacheB['chat-alpha']['gpt4-h1'], 11);

    const syncA = installMultiTabSync({
        targetWindow: envA.win,
        targetDocument: envA.doc,
        BroadcastChannelCtor: hub.MockBroadcastChannel,
    });
    const syncB = installMultiTabSync({
        targetWindow: envB.win,
        targetDocument: envB.doc,
        BroadcastChannelCtor: hub.MockBroadcastChannel,
        worldInfoCache: wiCacheB,
        onInvalidateSettings: () => { settingsResetsB++; },
    });

    try {
        // 1. Preset put on Tab A invalidates Tab B RAM mirror without deleting Tab A's fresh IDB record or echoing
        const countBeforePreset = hub.sentLog.length;
        presetA.put('MainPreset', 'etag-2', { temperature: 1.1 });
        assert.equal(presetB.getSync('MainPreset'), null, 'Tab B RAM preset must be invalidated');
        assert.equal(idbData.has('MainPreset'), true, 'Remote invalidate must NOT delete fresh IDB entry');
        assert.equal(hub.sentLog.length, countBeforePreset + 1, 'Must emit exactly once with zero echo loop');

        // 2. WorldInfo invalidation across tabs
        const countBeforeWi = hub.sentLog.length;
        syncA.broadcast({ type: 'wi', key: 'FantasyBook', etag: 'wi-2' });
        assert.equal(wiCacheB.has('FantasyBook'), false, 'Tab B worldInfoCache entry must be deleted');
        assert.equal(hub.sentLog.length, countBeforeWi + 1);

        // 3. Settings saveSettingsWithDelta emits across tabs & remote resetSettingsDeltaState runs without echo loop
        const { saveSettingsWithDelta, primeSettingsBaseline, resetSettingsDeltaState } = await import('../templates/st-v8-settings-client.js');
        const prevSyncGlobal = globalThis.__ST_MULTITAB_SYNC__;
        try {
            const countBeforeSettings = hub.sentLog.length;
            globalThis.__ST_MULTITAB_SYNC__ = envA.win.__ST_MULTITAB_SYNC__;
            resetSettingsDeltaState();
            await primeSettingsBaseline({ theme: 'dark', extension_settings: { a: 1 } });
            const saveRes = await saveSettingsWithDelta({
                payload: { theme: 'light', extension_settings: { a: 1 } },
                fetchFn: async () => ({ ok: true, status: 200 }),
                fallbackFullSaveFn: async () => ({ ok: true, status: 200 }),
            });
            assert.equal(saveRes.ok, true);
            assert.equal(settingsResetsB, 1, 'Tab B settings delta reset hook must run after Tab A save');
            assert.equal(hub.sentLog.length, countBeforeSettings + 1, 'Settings save must emit once with zero echo loop');
        } finally {
            globalThis.__ST_MULTITAB_SYNC__ = prevSyncGlobal;
            resetSettingsDeltaState();
        }

        // 4. Sharded tokenCache flush on Tab A invalidates Tab B so next load reads updated shard
        const countBeforeTok = hub.sentLog.length;
        cacheA['chat-alpha']['gpt4-h2'] = 42;
        tokA.markDirty('chat-alpha');
        await tokA.flushDirty();
        assert.equal(hub.sentLog.length, countBeforeTok + 1, 'Token flush must emit once with zero echo loop');
        const reloadedB = await tokB.loadActiveChat('chat-alpha');
        assert.equal(reloadedB['gpt4-h2'], 42, 'Tab B must reload updated token shard after remote invalidation');

        // 5. Payload schema & < 200 B enforcement + zero chat text leak
        syncA.broadcast(/** @type {any} */ ({
            type: 'wi',
            key: 'x'.repeat(500),
            etag: 'e'.repeat(200),
            mes: 'SECRET_CHAT_MESSAGE_NEVER_LEAK',
            chat: [{ mes: 'PRIVATE_RP_TEXT' }],
            text: 'SHOULD_BE_STRIPPED',
        }));

        const allowedKeys = new Set(['type', 'key', 'etag', 'tabId', 'ts']);
        for (const entry of hub.sentLog) {
            assert.equal(entry.channel, 'st-lagfix-sync-v14');
            assert.ok(entry.bytes < 200, `Payload must stay < 200 B, got ${entry.bytes} B`);
            for (const k of Object.keys(entry.data)) {
                assert.ok(allowedKeys.has(k), `Unexpected payload field: ${k}`);
            }
            const json = JSON.stringify(entry.data);
            assert.equal(json.includes('SECRET_CHAT_MESSAGE_NEVER_LEAK'), false);
            assert.equal(json.includes('PRIVATE_RP_TEXT'), false);
            assert.equal(json.includes('SHOULD_BE_STRIPPED'), false);
        }
    } finally {
        syncA.destroy();
        syncB.destroy();
        tokA.destroy();
        tokB.destroy();
    }
});

test('FM7: claimChat resolves <= 150ms when peer is frozen and fires soft non-blocking warning on peer ack', async () => {
    const { installMultiTabSync } = await import('../extensions/ST-SpeedBoost/multitab-sync.js');
    const hub = createMockBroadcastHub();
    const envA = createMockTabEnv(hub.MockBroadcastChannel);
    const envB = createMockTabEnv(hub.MockBroadcastChannel);

    /** @type {any[]} */
    const warningsA = [];
    const syncA = installMultiTabSync({
        targetWindow: envA.win,
        targetDocument: envA.doc,
        BroadcastChannelCtor: hub.MockBroadcastChannel,
        claimTimeoutMs: 120,
        onDuplicateChatWarning: (info) => warningsA.push(info),
    });

    try {
        // Solo / frozen peer tab: must resolve without throwing within timeout budget
        const t0 = Date.now();
        const solo = await syncA.claimChat('char-solo/chat-001');
        const elapsed = Date.now() - t0;
        assert.equal(solo.claimed, true);
        assert.equal(solo.conflict, false);
        assert.equal(solo.timedOut, true);
        assert.ok(elapsed < 300, `claimChat must not stall (elapsed=${elapsed}ms)`);
        assert.equal(warningsA.length, 0);

        // Peer tab opens same chat first -> Tab A claims -> peer acks -> soft warning fires fast
        const syncB = installMultiTabSync({
            targetWindow: envB.win,
            targetDocument: envB.doc,
            BroadcastChannelCtor: hub.MockBroadcastChannel,
            claimTimeoutMs: 120,
        });
        try {
            await syncB.claimChat('char-shared/chat-999');
            const t1 = Date.now();
            const resA = await syncA.claimChat('char-shared/chat-999');
            const conflictElapsed = Date.now() - t1;
            assert.equal(resA.claimed, true);
            assert.equal(resA.conflict, true);
            assert.equal(resA.timedOut, false);
            assert.ok(resA.peers.includes(syncB.tabId));
            assert.ok(conflictElapsed < 100, `Conflict ack should resolve fast, got ${conflictElapsed}ms`);
            assert.equal(warningsA.length, 1);
            assert.equal(warningsA[0].chatKey, 'char-shared/chat-999');
            assert.equal(warningsA[0].peerTabId, syncB.tabId);
        } finally {
            syncB.destroy();
        }
    } finally {
        syncA.destroy();
    }
});

test('FM7: HTTP LAN (navigator.locks undefined) works safely, Tier 2 Web Locks uses ifAvailable, pagehide/pageshow protects bfcache & v9CompatMode disables cleanly', async () => {
    const { installMultiTabSync } = await import('../extensions/ST-SpeedBoost/multitab-sync.js');
    const hub = createMockBroadcastHub();

    // 1. HTTP LAN: navigator.locks is undefined
    const lanEnv = createMockTabEnv(hub.MockBroadcastChannel, { withLocks: false });
    assert.equal(lanEnv.win.navigator.locks, undefined);
    const lanSync = installMultiTabSync({
        targetWindow: lanEnv.win,
        targetDocument: lanEnv.doc,
        BroadcastChannelCtor: hub.MockBroadcastChannel,
    });
    const lanWriteRes = await lanSync.withWriteLock('token:chat-1', (ctx) => ({ ok: true, mode: ctx.mode }));
    assert.deepEqual(lanWriteRes, { ok: true, mode: 'noop' });
    lanSync.destroy();

    // 2. Secure Context: Tier 2 Web Locks + pagehide releases lock & closes BC, pageshow (persisted) re-opens & revalidates
    const secEnv = createMockTabEnv(hub.MockBroadcastChannel, { withLocks: true });
    const revalidations = [];
    const secSync = installMultiTabSync({
        targetWindow: secEnv.win,
        targetDocument: secEnv.doc,
        BroadcastChannelCtor: hub.MockBroadcastChannel,
        onRevalidate: (info) => revalidations.push(info),
    });

    assert.equal(hub.openCount(), 1);
    /** @type {(() => void) | null} */
    let finishWork = null;
    const pendingLock = secSync.withWriteLock('preset:Main', () => new Promise((resolve) => {
        finishWork = () => resolve('done');
    }));
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(secEnv.lockCalls.length, 1);
    assert.deepEqual(secEnv.lockCalls[0].options, { ifAvailable: true });
    assert.equal(secEnv.lockCalls[0].released, false);

    // Simulate pagehide (entering bfcache) -> must release held lock & close BroadcastChannel
    secEnv.win.dispatch('pagehide', { persisted: true });
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(secEnv.lockCalls[0].released, true, 'pagehide must release Tier 2 Web Lock for bfcache');
    assert.equal(hub.openCount(), 0, 'pagehide must close BroadcastChannel for bfcache');
    finishWork?.();
    await pendingLock;

    // Simulate pageshow from bfcache -> must reopen BroadcastChannel and revalidate
    secEnv.win.dispatch('pageshow', { persisted: true });
    assert.equal(hub.openCount(), 1, 'pageshow must reopen BroadcastChannel');
    assert.equal(revalidations.length, 1);
    assert.equal(revalidations[0].reason, 'pageshow');
    assert.equal(revalidations[0].persisted, true);

    // Simulate hidden -> remote broadcast -> visible revalidation
    const peerEnv = createMockTabEnv(hub.MockBroadcastChannel);
    const peerSync = installMultiTabSync({
        targetWindow: peerEnv.win,
        targetDocument: peerEnv.doc,
        BroadcastChannelCtor: hub.MockBroadcastChannel,
    });
    secEnv.doc.visibilityState = 'hidden';
    peerSync.broadcast({ type: 'preset', key: 'BgPreset', etag: 'v9' });
    secEnv.doc.visibilityState = 'visible';
    secEnv.doc.dispatch('visibilitychange');
    assert.equal(revalidations.length, 2);
    assert.equal(revalidations[1].reason, 'visibilitychange');

    peerSync.destroy();
    secSync.destroy();
    assert.equal(hub.openCount(), 0);

    // 3. v9CompatMode === true disables cleanly without opening BroadcastChannel
    const compatEnv = createMockTabEnv(hub.MockBroadcastChannel);
    const compatSync = installMultiTabSync({
        targetWindow: compatEnv.win,
        targetDocument: compatEnv.doc,
        BroadcastChannelCtor: hub.MockBroadcastChannel,
        prefs: { v9CompatMode: true },
    });
    assert.equal(compatSync.installed, false);
    assert.equal(hub.openCount(), 0);
    assert.equal(compatSync.broadcast({ type: 'settings' }), false);
    compatSync.destroy();
});

test('V14-6 standalone & workspace invariants: ST_SPEEDBOOST_FILES registers multitab-sync.js, zero modules/ imports, index.js < 650 lines, patcher.mjs < 600 lines', async () => {
    const { ST_SPEEDBOOST_FILES } = await import('../modules/st-workspace.mjs');
    assert.ok(ST_SPEEDBOOST_FILES.includes('multitab-sync.js'), 'ST_SPEEDBOOST_FILES must include multitab-sync.js');

    const mtSrc = fs.readFileSync(path.join(REPO_ROOT, 'extensions/ST-SpeedBoost/multitab-sync.js'), 'utf8');
    assert.equal(/from\s+['"][^'"]*modules\//.test(mtSrc), false, 'multitab-sync.js must stay 100% standalone');
    assert.equal(mtSrc.includes('shared-constants'), false);

    const indexLines = fs.readFileSync(path.join(REPO_ROOT, 'extensions/ST-SpeedBoost/index.js'), 'utf8').split(/\r?\n/).length;
    assert.ok(indexLines < 650, `extensions/ST-SpeedBoost/index.js must stay < 650 lines, got ${indexLines}`);

    const patcherLines = fs.readFileSync(path.join(REPO_ROOT, 'modules/patcher.mjs'), 'utf8').split(/\r?\n/).length;
    assert.ok(patcherLines < 600, `modules/patcher.mjs must stay < 600 lines, got ${patcherLines}`);
});

test('V14-6: drop src/endpoints/quick-replies.js core patch cleanly, keep 404 plugin fallback & preserve Safe ST Updater marker', async () => {
    const { applyPngAndCharsPatches } = await import('../modules/patches/png-and-chars.mjs');
    const { BackupSession, syntaxCheckJs } = await import('../modules/patch-primitives.mjs');
    const { isCoreHookApplied } = await import('../modules/core-patch-specs.mjs');
    const { getPatchDescriptor } = await import('../modules/patch-registry.mjs');
    const { isLikelyStLagFixModified } = await import('../modules/vanilla-baseline.mjs');

    // Registry no longer targets src/endpoints/quick-replies.js
    const desc = getPatchDescriptor('patch_quickreply_list');
    assert.ok(desc);
    assert.deepEqual(desc.targets, ['public/scripts/extensions/quick-reply/index.js']);

    // Vanilla baseline STILL recognizes v13.1.1-patched quick-replies.js for Safe ST Updater recovery
    assert.equal(isLikelyStLagFixModified("router.post('/st-list', () => {});"), true);

    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'st-v14-qr-'));
    try {
        const qrSrvRel = 'src/endpoints/quick-replies.js';
        const qrCliRel = 'public/scripts/extensions/quick-reply/index.js';
        const qrSrvAbs = path.join(tmpRoot, qrSrvRel);
        const qrCliAbs = path.join(tmpRoot, qrCliRel);
        fs.mkdirSync(path.dirname(qrSrvAbs), { recursive: true });
        fs.mkdirSync(path.dirname(qrCliAbs), { recursive: true });

        const vanillaSrv = 'export const router = express.Router();\n';
        const vanillaCli = [
            'const loadSets = async () => {',
            "    const response = await fetch('/api/settings/get', {",
            "        method: 'POST',",
            '        headers: getRequestHeaders(),',
            '        body: JSON.stringify({}),',
            '    });',
            '',
            '    if (response.ok) {',
            '        const setList = (await response.json()).quickReplyPresets ?? [];',
            '        return setList;',
            '    }',
            '    return [];',
            '};',
        ].join('\n');

        fs.writeFileSync(qrSrvAbs, vanillaSrv, 'utf8');
        fs.writeFileSync(qrCliAbs, vanillaCli, 'utf8');

        const bk = new BackupSession(tmpRoot, 'default-user', ['patch_quickreply_list']);
        const results = [];
        const incompatibleFiles = [];
        await applyPngAndCharsPatches({
            stPath: tmpRoot,
            selected: new Set(['patch_quickreply_list']),
            backup: bk,
            results,
            incompatibleFiles,
        });

        assert.equal(fs.readFileSync(qrSrvAbs, 'utf8'), vanillaSrv, 'src/endpoints/quick-replies.js MUST remain completely untouched');
        assert.deepEqual(incompatibleFiles, []);
        assert.equal(results[0]?.status, 'applied');

        const patchedCli = fs.readFileSync(qrCliAbs, 'utf8');
        assert.equal((await syntaxCheckJs(qrCliAbs)).ok, true);
        assert.equal(patchedCli.includes('/api/quick-replies/st-list'), false, 'Client must NOT reference removed /api/quick-replies/st-list');
        assert.ok(patchedCli.includes('/api/plugins/st-lagfix-server/quick-replies-list'));
        assert.ok(patchedCli.includes('/api/settings/get'));
        assert.equal(isCoreHookApplied('patch_quickreply_list', qrCliRel, patchedCli), true);

        // Execute patched loadSets: 404 plugin -> clean native /api/settings/get fallback
        const runLoadSets = new Function('fetch', 'getRequestHeaders', `${patchedCli}\nreturn loadSets;`);
        const called404 = [];
        const fallbackSets = await runLoadSets(async (url) => {
            called404.push(url);
            if (url === '/api/plugins/st-lagfix-server/quick-replies-list') {
                return { ok: false, status: 404, json: async () => ({ error: 'not found' }) };
            }
            return { ok: true, status: 200, json: async () => ({ quickReplyPresets: [{ name: 'NativeFallback' }] }) };
        }, () => ({}))();
        assert.deepEqual(called404, ['/api/plugins/st-lagfix-server/quick-replies-list', '/api/settings/get']);
        assert.deepEqual(fallbackSets, [{ name: 'NativeFallback' }]);

        // Execute patched loadSets: 200 plugin -> skips /api/settings/get completely
        const called200 = [];
        const pluginSets = await runLoadSets(async (url) => {
            called200.push(url);
            return { ok: true, status: 200, json: async () => ({ quickReplyPresets: [{ name: 'PluginFast' }] }) };
        }, () => ({}))();
        assert.deepEqual(called200, ['/api/plugins/st-lagfix-server/quick-replies-list']);
        assert.deepEqual(pluginSets, [{ name: 'PluginFast' }]);

        // Verify v13.1.1-patched quick-reply/index.js cleanly upgrades to drop /api/quick-replies/st-list
        const v13Cli = patchedCli.replace(
            "['/api/plugins/st-lagfix-server/quick-replies-list', '/api/settings/get']",
            "['/api/plugins/st-lagfix-server/quick-replies-list', '/api/quick-replies/st-list', '/api/settings/get']",
        );
        fs.writeFileSync(qrCliAbs, v13Cli, 'utf8');
        assert.equal(isCoreHookApplied('patch_quickreply_list', qrCliRel, v13Cli), false);
        const upgResults = [];
        await applyPngAndCharsPatches({
            stPath: tmpRoot,
            selected: new Set(['patch_quickreply_list']),
            backup: new BackupSession(tmpRoot, 'default-user', ['patch_quickreply_list']),
            results: upgResults,
            incompatibleFiles: [],
        });
        assert.equal(upgResults[0]?.status, 'applied');
        assert.equal(fs.readFileSync(qrCliAbs, 'utf8').includes('/api/quick-replies/st-list'), false);
    } finally {
        fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
});

test('V14-6b: patch_quickreply_list upgrades v11.x, v10, reformatted loadSets & guards brace depth; vanilla-baseline recognizes client markers', async () => {
    const { applyPngAndCharsPatches } = await import('../modules/patches/png-and-chars.mjs');
    const { BackupSession, syntaxCheckJs } = await import('../modules/patch-primitives.mjs');
    const { isCoreHookApplied } = await import('../modules/core-patch-specs.mjs');
    const { isLikelyStLagFixModified } = await import('../modules/vanilla-baseline.mjs');

    const v11Cli = [
        'const loadSets = async () => {',
        "    let response = await fetch('/api/quick-replies/st-list', {",
        "        method: 'POST',",
        '        headers: getRequestHeaders(),',
        '        body: JSON.stringify({}),',
        '    });',
        '    let payload = response.ok ? await response.json().catch(() => null) : null;',
        '',
        '    if (!payload || !Array.isArray(payload.quickReplyPresets)) {',
        "        response = await fetch('/api/settings/get', {",
        "            method: 'POST',",
        '            headers: getRequestHeaders(),',
        '            body: JSON.stringify({}),',
        '        });',
        '        payload = response.ok ? await response.json().catch(() => null) : null;',
        '    }',
        '',
        '    if (response.ok && payload) {',
        '        const setList = payload.quickReplyPresets ?? [];',
        '        return setList;',
        '    }',
        '    return [];',
        '};',
    ].join('\n');

    const v10Cli = [
        'const loadSets = async () => {',
        "    let response = await fetch('/api/quick-replies/list', {",
        "        method: 'POST',",
        '        headers: getRequestHeaders(),',
        '        body: JSON.stringify({}),',
        '    });',
        '',
        '    if (!response.ok) {',
        "        response = await fetch('/api/settings/get', {",
        "            method: 'POST',",
        '            headers: getRequestHeaders(),',
        '            body: JSON.stringify({}),',
        '        });',
        '    }',
        '',
        '    if (response.ok) {',
        '        const setList = (await response.json()).quickReplyPresets ?? [];',
        '        return setList;',
        '    }',
        '    return [];',
        '};',
    ].join('\n');

    const reformattedCli = [
        'const loadSets = async () => {',
        '  // custom formatting variant',
        '  let response = await fetch("/api/quick-replies/st-list", {',
        '    method: "POST",',
        '    headers: getRequestHeaders(),',
        '    body: JSON.stringify({}),',
        '  });',
        '',
        '  let payload = response.ok ? await response.json() : null;',
        '  if (response.ok && payload) {',
        '    const setList = payload.quickReplyPresets ?? [];',
        '    return setList;',
        '  }',
        '  return [];',
        '};',
    ].join('\n');

    const earlyReturnCli = [
        'const loadSets = async () => {',
        "    const response = await fetch('/api/settings/get', {",
        "        method: 'POST',",
        '        headers: getRequestHeaders(),',
        '        body: JSON.stringify({}),',
        '    });',
        '    if (!response.ok) return [];',
        '    const setList = (await response.json()).quickReplyPresets ?? [];',
        '    return setList;',
        '};',
    ].join('\n');

    const vanillaCli = [
        'const loadSets = async () => {',
        "    const response = await fetch('/api/settings/get', {",
        "        method: 'POST',",
        '        headers: getRequestHeaders(),',
        '        body: JSON.stringify({}),',
        '    });',
        '    if (response.ok) {',
        '        const setList = (await response.json()).quickReplyPresets ?? [];',
        '        return setList;',
        '    }',
        '    return [];',
        '};',
    ].join('\n');

    const futureVanillaCli = vanillaCli.replace('/api/settings/get', '/api/quick-replies/list');

    // Marker detection checks
    assert.equal(isLikelyStLagFixModified(v11Cli), true);
    assert.equal(isLikelyStLagFixModified(v10Cli), true);
    assert.equal(
        isLikelyStLagFixModified("for (const ep of ['/api/plugins/st-lagfix-server/quick-replies-list', '/api/settings/get']) {}"),
        true,
    );
    assert.equal(isLikelyStLagFixModified(vanillaCli), false);
    assert.equal(isLikelyStLagFixModified(futureVanillaCli), false);

    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'st-v14-qr-legacy-'));
    try {
        const qrCliRel = 'public/scripts/extensions/quick-reply/index.js';
        const qrCliAbs = path.join(tmpRoot, qrCliRel);
        fs.mkdirSync(path.dirname(qrCliAbs), { recursive: true });

        for (const [label, input] of [
            ['v11', v11Cli],
            ['v10', v10Cli],
            ['reformatted', reformattedCli],
        ]) {
            fs.writeFileSync(qrCliAbs, input, 'utf8');
            const results = [];
            const incompatibleFiles = [];
            await applyPngAndCharsPatches({
                stPath: tmpRoot,
                selected: new Set(['patch_quickreply_list']),
                backup: new BackupSession(tmpRoot, 'default-user', ['patch_quickreply_list']),
                results,
                incompatibleFiles,
            });
            assert.equal(results[0]?.status, 'applied', `${label} should apply cleanly`);
            assert.deepEqual(incompatibleFiles, [], `${label} should have no incompatibleFiles`);
            assert.equal((await syntaxCheckJs(qrCliAbs)).ok, true, `${label} output must pass syntax check`);
            const out = fs.readFileSync(qrCliAbs, 'utf8');
            assert.equal(isCoreHookApplied('patch_quickreply_list', qrCliRel, out), true, `${label} output must satisfy post-check`);
            assert.equal(out.includes('/api/quick-replies/st-list'), false, `${label} output must remove /api/quick-replies/st-list`);

            if (label === 'v11') {
                const runLoadSets = new Function('fetch', 'getRequestHeaders', `${out}\nreturn loadSets;`);
                const called200 = [];
                const fastSets = await runLoadSets(async (url) => {
                    called200.push(url);
                    return { ok: true, status: 200, json: async () => ({ quickReplyPresets: [{ name: 'Fast' }] }) };
                }, () => ({}))();
                assert.deepEqual(called200, ['/api/plugins/st-lagfix-server/quick-replies-list']);
                assert.deepEqual(fastSets, [{ name: 'Fast' }]);

                const called404 = [];
                const fallbackSets = await runLoadSets(async (url) => {
                    called404.push(url);
                    if (url === '/api/plugins/st-lagfix-server/quick-replies-list') {
                        return { ok: false, status: 404, json: async () => ({}) };
                    }
                    return { ok: true, status: 200, json: async () => ({ quickReplyPresets: [{ name: 'Fallback' }] }) };
                }, () => ({}))();
                assert.deepEqual(called404, ['/api/plugins/st-lagfix-server/quick-replies-list', '/api/settings/get']);
                assert.deepEqual(fallbackSets, [{ name: 'Fallback' }]);
            }
        }

        // Negative brace-depth guard
        fs.writeFileSync(qrCliAbs, earlyReturnCli, 'utf8');
        const negResults = [];
        const negIncompatible = [];
        await applyPngAndCharsPatches({
            stPath: tmpRoot,
            selected: new Set(['patch_quickreply_list']),
            backup: new BackupSession(tmpRoot, 'default-user', ['patch_quickreply_list']),
            results: negResults,
            incompatibleFiles: negIncompatible,
        });
        assert.equal(negIncompatible.length, 1);
        assert.equal(negIncompatible[0]?.checkId, 'patch_quickreply_list');
        assert.equal(fs.readFileSync(qrCliAbs, 'utf8'), earlyReturnCli, 'early-return loadSets must remain untouched');
    } finally {
        fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
});

test('V14-6: weekly ST staging preflight CI workflow exists and has safe read-only structure', () => {
    const wfPath = path.join(REPO_ROOT, '.github/workflows/st-staging-preflight.yml');
    assert.equal(fs.existsSync(wfPath), true, '.github/workflows/st-staging-preflight.yml must exist');
    const yml = fs.readFileSync(wfPath, 'utf8');
    assert.match(yml, /schedule:/);
    assert.match(yml, /cron:/);
    assert.match(yml, /workflow_dispatch:/);
    assert.match(yml, /permissions:\s*\r?\n\s+contents:\s*read/);
    assert.equal(/contents:\s*write/.test(yml), false, 'Preflight CI must be strictly read-only');
    assert.match(yml, /node-version:\s*['"]?26['"]?/);
    assert.match(yml, /SillyTavern\/SillyTavern/);
    assert.match(yml, /staging/);
    assert.match(yml, /--depth\s+1/);
    assert.match(yml, /runDryRunPreflight/);
    assert.match(yml, /GITHUB_STEP_SUMMARY/);
    assert.match(yml, /upload-artifact/);
});

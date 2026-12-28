// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { PassThrough } from 'node:stream';
import { fileURLToPath } from 'node:url';

import {
    CORE_CHAT_META_KEYS,
    CORE_MSG_KEYS,
    DEFAULT_DISABLED_EXT_THRESHOLD_BYTES,
    DEFAULT_DISABLED_SCRIPT_THRESHOLD_BYTES,
    DEFAULT_HEADER_META_THRESHOLD_BYTES,
    DEFAULT_KEEP_RECENT_MSGS,
    DEFAULT_OLD_MSG_FIELD_THRESHOLD_BYTES,
    MOBILE_HYDRATE_HEADER,
    MOBILE_REF_KEY,
    MOBILE_STR_REF_PREFIX,
    MobileRehydrateError,
    PROTECTED_SETTINGS_EXT_KEYS,
    dehydrateChatJsonBufferForMobile,
    dehydrateSettingsForMobile,
    hasAnyMobileRefFast,
    isMobileHydrateRequest,
    isMobileRefObj,
    parseMobileStrRef,
    rehydrateChatArrayFromDisk,
    rehydrateDeltaTailLinesFromDisk,
    rehydrateJsonlFileFromDisk,
    rehydrateSettingsDeltaPatch,
    rehydrateSettingsObjectFromDisk,
    sha256JsonValue,
    sha256Utf8,
} from '../templates/st-v15-mobile-hydrate.js';
import { processChatDeltaSave, streamNdjsonChatResponse } from '../templates/st-v8-storage-engine.js';
import { registerV8SettingsPatchRoute } from '../templates/st-v8-settings-engine.js';
import { BackupSession } from '../modules/patch-primitives.mjs';
import { isCoreHookApplied } from '../modules/core-patch-specs.mjs';
import { patchChatsBufferServer } from '../modules/patches/chats-buffer-server-patch.mjs';
import { patchChatsBufferClient } from '../modules/patches/chats-buffer-client-patch.mjs';
import { applyRamCachesPatch } from '../modules/patches/ram-caches-and-tokens-patch.mjs';
import { applyFrontendRenderPatch } from '../modules/patches/frontend-render-patch.mjs';

const REPO_ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));

function readRepo(relPath) {
    return fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
}

function checkJsSyntax(absPath) {
    execFileSync(process.execPath, ['--check', absPath], { stdio: 'pipe' });
}

async function withTmp(prefix, fn) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    try {
        await fn(dir);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
}

function buildHeavyChatFixture() {
    const snapBlob = {
        chapters: Array.from({ length: 120 }, (_, idx) => ({
            id: `ch_${idx}`,
            summary: `Summary block ${idx}: ` + 'AlphaBetaGammaDelta '.repeat(1600),
        })),
    };
    const bloatedVarCache = {
        archive: Array.from({ length: 90 }, (_, idx) => ({
            turn: idx,
            payload: `Archive entry ${idx}: ` + 'HeavyStateData '.repeat(1400),
        })),
    };
    const header = {
        user_name: 'Player',
        character_name: 'Companion',
        create_date: '2026-12-01@00h00m00s',
        chat_metadata: {
            integrity: 'slug-w2-integrity-001',
            tainted: false,
            note_prompt: 'Keep note prompt intact',
            timedWorldInfo: { sticky: {} },
            chat_id_hash: 123456789,
            extensions: { customFlag: true },
            heavy_snapshot: snapBlob,
            variables: {
                stat_data: { hp: 100, mp: 50, quest: 'active' },
                heavy_var_cache: bloatedVarCache,
            },
        },
    };

    const msgs = Array.from({ length: 25 }, (_, i) => {
        const isOld = i < 25 - DEFAULT_KEEP_RECENT_MSGS;
        const heavyMsgVars = [
            {
                stat_data: { turn: i, hp: 100 - i },
                blob: isOld ? (`MsgVar_${i}_` + 'V'.repeat(90000)) : `recent_${i}`,
            },
        ];
        const heavySwipeInfo = [
            {
                send_date: `2026-12-01@00h00m${String(i).padStart(2, '0')}s`,
                extra: { trace: isOld ? (`Swipe_${i}_` + 'S'.repeat(90000)) : `recent_swipe_${i}` },
            },
        ];
        return {
            name: i % 2 === 0 ? 'Companion' : 'Player',
            is_user: i % 2 === 1,
            is_system: false,
            send_date: `2026-12-01@00h00m${String(i).padStart(2, '0')}s`,
            swipe_id: 0,
            mes: `Message #${i} dialogue text remains 100% lossless.`,
            variables: heavyMsgVars,
            swipe_info: heavySwipeInfo,
            swipes: [`Message #${i} dialogue text remains 100% lossless.`],
        };
    });

    const fullArr = [header, ...msgs];
    const fullJsonBuf = Buffer.from(JSON.stringify(fullArr), 'utf8');
    const fullJsonl = fullArr.map((row) => JSON.stringify(row)).join('\n');
    return { header, msgs, fullArr, fullJsonBuf, fullJsonl };
}

function createMockStreamResponse() {
    const stream = new PassThrough();
    /** @type {Record<string, string>} */
    const headers = {};
    /** @type {Buffer[]} */
    const chunks = [];
    stream.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
    const res = Object.assign(stream, {
        statusCode: 200,
        headers,
        setTimeout: () => {},
        setHeader: (k, v) => { headers[String(k).toLowerCase()] = String(v); },
        getHeader: (k) => headers[String(k).toLowerCase()],
        removeHeader: (k) => { delete headers[String(k).toLowerCase()]; },
        status(code) { this.statusCode = code; return this; },
        json(obj) { this.end(JSON.stringify(obj)); return this; },
        getBodyBuffer() { return Buffer.concat(chunks); },
        getBodyText() { return Buffer.concat(chunks).toString('utf8'); },
    });
    return res;
}

test('V15.2-W2-1: Chat wire-dehydration shrinks 6+ MB chat >85% on mobile while keeping newest 15 msgs & stat_data 100% intact and PC untouched', async () => {
    assert.equal(MOBILE_HYDRATE_HEADER, 'x-st-mobile-hydrate');
    assert.equal(MOBILE_REF_KEY, '__st_m_ref');
    assert.equal(MOBILE_STR_REF_PREFIX, '__ST_M_REF_V1__:');
    assert.equal(DEFAULT_HEADER_META_THRESHOLD_BYTES, 256 * 1024);
    assert.equal(DEFAULT_OLD_MSG_FIELD_THRESHOLD_BYTES, 64 * 1024);
    assert.equal(DEFAULT_KEEP_RECENT_MSGS, 15);
    assert.equal(DEFAULT_DISABLED_SCRIPT_THRESHOLD_BYTES, 16 * 1024);
    assert.equal(DEFAULT_DISABLED_EXT_THRESHOLD_BYTES, 256 * 1024);
    assert.equal(CORE_CHAT_META_KEYS.has('variables'), true);
    assert.equal(CORE_MSG_KEYS.has('mes'), true);
    assert.equal(PROTECTED_SETTINGS_EXT_KEYS.has('tavern_helper'), true);

    assert.equal(isMobileHydrateRequest({ headers: { 'x-st-mobile-hydrate': '1' } }), true);
    assert.equal(isMobileHydrateRequest({ headers: { 'x-st-mobile-hydrate': '0' } }), false);
    assert.equal(isMobileHydrateRequest({ headers: {} }), false);

    const { header, fullArr, fullJsonBuf, fullJsonl } = buildHeavyChatFixture();
    assert.ok(fullJsonBuf.length > 6 * 1024 * 1024, `Expected >6 MB chat fixture, got ${fullJsonBuf.length}`);

    const origSnap = JSON.stringify(fullArr);
    const { buf: mobBuf, dehydratedCount, savedBytes } = dehydrateChatJsonBufferForMobile(fullJsonBuf);
    assert.ok(dehydratedCount >= 22, `Expected >=22 dehydrated fields, got ${dehydratedCount}`);
    assert.ok(savedBytes > 5 * 1024 * 1024);
    assert.ok(
        mobBuf.length < fullJsonBuf.length * 0.15,
        `Expected >85% shrink, got ${mobBuf.length} / ${fullJsonBuf.length}`,
    );

    // Input PC buffer/objects stay 100% untouched
    assert.equal(JSON.stringify(fullArr), origSnap);
    assert.equal(hasAnyMobileRefFast(fullArr), false);

    const mobArr = JSON.parse(mobBuf.toString('utf8'));
    assert.equal(mobArr.length, fullArr.length);
    assert.equal(hasAnyMobileRefFast(mobArr), true);

    // Core header keys & stat_data preserved 100%
    assert.equal(mobArr[0].chat_metadata.integrity, 'slug-w2-integrity-001');
    assert.equal(mobArr[0].chat_metadata.note_prompt, 'Keep note prompt intact');
    assert.deepEqual(mobArr[0].chat_metadata.variables.stat_data, header.chat_metadata.variables.stat_data);
    assert.equal(isMobileRefObj(mobArr[0].chat_metadata.heavy_snapshot), true);
    assert.equal(mobArr[0].chat_metadata.heavy_snapshot.kind, 'hdr_meta');
    assert.equal(mobArr[0].chat_metadata.heavy_snapshot.sha256, sha256JsonValue(header.chat_metadata.heavy_snapshot));
    assert.equal(isMobileRefObj(mobArr[0].chat_metadata.variables.heavy_var_cache), true);
    assert.equal(mobArr[0].chat_metadata.variables.heavy_var_cache.kind, 'hdr_var');
    assert.equal(
        mobArr[0].chat_metadata.variables.heavy_var_cache.sha256,
        sha256JsonValue(header.chat_metadata.variables.heavy_var_cache),
    );

    // Old messages (idx 0..9) dehydrated; newest 15 messages (idx 10..24) 100% untouched
    for (let msgIdx = 0; msgIdx < 10; msgIdx++) {
        const m = mobArr[msgIdx + 1];
        assert.equal(m.mes, fullArr[msgIdx + 1].mes);
        assert.equal(isMobileRefObj(m.variables), true);
        assert.equal(m.variables.kind, 'msg_field');
        assert.equal(m.variables.idx, msgIdx);
        assert.equal(m.variables.field, 'variables');
        assert.equal(m.variables.sha256, sha256JsonValue(fullArr[msgIdx + 1].variables));
        assert.equal(isMobileRefObj(m.swipe_info), true);
        assert.equal(m.swipe_info.sha256, sha256JsonValue(fullArr[msgIdx + 1].swipe_info));
    }
    for (let msgIdx = 10; msgIdx < 25; msgIdx++) {
        assert.deepEqual(mobArr[msgIdx + 1], fullArr[msgIdx + 1]);
        assert.equal(hasAnyMobileRefFast(mobArr[msgIdx + 1]), false);
    }

    // Streaming NDJSON response: mobile header shrinks >85%, PC stream delivers exact bytes
    await withTmp('st-w2-ndjson-', async (dir) => {
        const chatPath = path.join(dir, 'chat.jsonl');
        fs.writeFileSync(chatPath, fullJsonl, 'utf8');
        const st = fs.statSync(chatPath);

        const mobRes = createMockStreamResponse();
        await streamNdjsonChatResponse(mobRes, chatPath, st.size, {
            request: {
                headers: { 'x-st-mobile-hydrate': '1', host: '127.0.0.1:8000' },
                socket: { remoteAddress: '127.0.0.1' },
            },
            disableZstd: true,
        });
        const mobLines = mobRes.getBodyText().trim().split('\n').map((ln) => JSON.parse(ln));
        assert.equal(mobLines.length, fullArr.length);
        assert.ok(mobRes.getBodyBuffer().length < st.size * 0.15);
        assert.deepEqual(mobLines[0].chat_metadata.variables.stat_data, header.chat_metadata.variables.stat_data);
        assert.equal(isMobileRefObj(mobLines[0].chat_metadata.heavy_snapshot), true);
        assert.equal(isMobileRefObj(mobLines[1].variables), true);
        assert.deepEqual(mobLines[11], fullArr[11]);

        const pcRes = createMockStreamResponse();
        await streamNdjsonChatResponse(pcRes, chatPath, st.size, {
            request: {
                headers: { host: '127.0.0.1:8000' },
                socket: { remoteAddress: '127.0.0.1' },
            },
            disableZstd: true,
        });
        const pcLines = pcRes.getBodyText().trim().split('\n').map((ln) => JSON.parse(ln));
        assert.deepEqual(pcLines, fullArr);
    });
});

test('V15.2-W2-2: Lossless SHA-256 round-trip rehydration & fail-closed 409 across array, stream, and delta replace_tail/append', async () => {
    const { fullArr, fullJsonBuf, fullJsonl } = buildHeavyChatFixture();
    const { buf: mobBuf } = dehydrateChatJsonBufferForMobile(fullJsonBuf);
    const mobArr = JSON.parse(mobBuf.toString('utf8'));

    await withTmp('st-w2-rehyd-', async (dir) => {
        const diskPath = path.join(dir, 'chat.jsonl');
        fs.writeFileSync(diskPath, fullJsonl, 'utf8');

        // 1. Array round-trip
        const arrRes = rehydrateChatArrayFromDisk(mobArr, diskPath);
        assert.ok(arrRes.rehydratedCount >= 22);
        assert.deepEqual(arrRes.chatData, fullArr);
        assert.equal(hasAnyMobileRefFast(arrRes.chatData), false);

        // 2. Deleting an old message still rehydrates shifted messages via ref.idx fallback
        const deletedMid = [mobArr[0], ...mobArr.slice(1, 4), ...mobArr.slice(5)];
        const deletedRes = rehydrateChatArrayFromDisk(deletedMid, diskPath);
        assert.equal(deletedRes.chatData.length, fullArr.length - 1);
        assert.deepEqual(deletedRes.chatData[4], fullArr[5]);

        // 3. Streaming JSONL file rehydration
        const tmpStreamIn = path.join(dir, 'stream.tmp');
        const tmpStreamOut = path.join(dir, 'stream.out');
        fs.writeFileSync(tmpStreamIn, mobArr.map((x) => JSON.stringify(x)).join('\n'), 'utf8');
        const streamRes = await rehydrateJsonlFileFromDisk(tmpStreamIn, diskPath, tmpStreamOut);
        assert.equal(streamRes.rehydratedCount, arrRes.rehydratedCount);
        assert.equal(fs.readFileSync(tmpStreamOut, 'utf8'), fullJsonl);
        assert.equal(streamRes.writtenBytes, Buffer.byteLength(fullJsonl, 'utf8'));

        // 4. Delta replace_tail rehydration & processChatDeltaSave
        const tailMobLines = mobArr.slice(5).map((x) => JSON.stringify(x));
        const tailRehyd = await rehydrateDeltaTailLinesFromDisk(tailMobLines, 5, diskPath);
        assert.ok(tailRehyd.rehydratedCount >= 10);
        assert.deepEqual(tailRehyd.lines.map((l) => JSON.parse(l)), fullArr.slice(5));

        const diskStat = fs.statSync(diskPath);
        const deltaDeps = {
            checkChatIntegrity: async (_fp, slug) => slug === 'slug-w2-integrity-001',
            getBackupKey: (s) => s,
            generateTimestamp: () => '20261228-000001',
        };
        const deltaOk = await processChatDeltaSave({
            op: 'replace_tail',
            chatFilePath: diskPath,
            cardName: 'Companion',
            backupDirectory: path.join(dir, 'backups'),
            integritySlug: 'slug-w2-integrity-001',
            expectedSize: diskStat.size,
            expectedLines: fullArr.length,
            fromLine: 5,
            lines: tailMobLines,
        }, deltaDeps);
        assert.equal(deltaOk.status, 200);
        assert.equal(fs.readFileSync(diskPath, 'utf8'), fullJsonl);

        // 5. Fail-closed 409 checks
        const missingDiskPath = path.join(dir, 'does-not-exist.jsonl');
        assert.throws(
            () => rehydrateChatArrayFromDisk(mobArr, missingDiskPath),
            (err) => err instanceof MobileRehydrateError && err.statusCode === 409 && err.code === 'MOBILE_REHYDRATE_CONFLICT',
        );
        await assert.rejects(
            () => rehydrateJsonlFileFromDisk(tmpStreamIn, missingDiskPath, path.join(dir, 'miss.out')),
            (err) => err instanceof MobileRehydrateError && err.statusCode === 409,
        );
        assert.equal(fs.existsSync(path.join(dir, 'miss.out')), false);

        // Tampered SHA-256 in header & message
        const tamperedHdr = structuredClone(mobArr);
        tamperedHdr[0].chat_metadata.heavy_snapshot.sha256 = '0'.repeat(64);
        assert.throws(
            () => rehydrateChatArrayFromDisk(tamperedHdr, diskPath),
            (err) => err instanceof MobileRehydrateError && err.statusCode === 409,
        );

        const tamperedMsg = structuredClone(mobArr);
        tamperedMsg[2].variables.sha256 = 'f'.repeat(64);
        assert.throws(
            () => rehydrateChatArrayFromDisk(tamperedMsg, diskPath),
            (err) => err instanceof MobileRehydrateError && err.statusCode === 409,
        );
        fs.writeFileSync(tmpStreamIn, tamperedMsg.map((x) => JSON.stringify(x)).join('\n'), 'utf8');
        await assert.rejects(
            () => rehydrateJsonlFileFromDisk(tmpStreamIn, diskPath, path.join(dir, 'tamper.out')),
            (err) => err instanceof MobileRehydrateError && err.statusCode === 409,
        );
        assert.equal(fs.existsSync(path.join(dir, 'tamper.out')), false);

        // Lingering unresolved ref nested inside message.extra
        const lingeringArr = structuredClone(mobArr);
        lingeringArr[1].extra = { nestedRef: { [MOBILE_REF_KEY]: 'v1', kind: 'msg_field', idx: 0, field: 'variables', sha256: 'a'.repeat(64) } };
        assert.throws(
            () => rehydrateChatArrayFromDisk(lingeringArr, diskPath),
            (err) => err instanceof MobileRehydrateError && err.statusCode === 409,
        );

        // Delta append with mobile ref -> HTTP 409
        const appendRefRes = await processChatDeltaSave({
            op: 'append',
            chatFilePath: diskPath,
            cardName: 'Companion',
            backupDirectory: path.join(dir, 'backups'),
            integritySlug: 'slug-w2-integrity-001',
            expectedSize: fs.statSync(diskPath).size,
            expectedLines: fullArr.length,
            lines: [JSON.stringify(mobArr[1])],
        }, deltaDeps);
        assert.equal(appendRefRes.status, 409);
        assert.equal(appendRefRes.payload.code, 'MOBILE_REHYDRATE_CONFLICT');
        assert.equal(fs.readFileSync(diskPath, 'utf8'), fullJsonl);

        // Delta replace_tail fromLine=0 with ref -> HTTP 409
        await assert.rejects(
            () => rehydrateDeltaTailLinesFromDisk([JSON.stringify(mobArr[0])], 0, diskPath),
            (err) => err instanceof MobileRehydrateError && err.statusCode === 409,
        );
        const tailTampered = await processChatDeltaSave({
            op: 'replace_tail',
            chatFilePath: diskPath,
            cardName: 'Companion',
            backupDirectory: path.join(dir, 'backups'),
            integritySlug: 'slug-w2-integrity-001',
            expectedSize: fs.statSync(diskPath).size,
            expectedLines: fullArr.length,
            fromLine: 5,
            lines: [JSON.stringify(tamperedMsg[2])],
        }, deltaDeps);
        assert.equal(tailTampered.status, 409);
        assert.equal(fs.readFileSync(diskPath, 'utf8'), fullJsonl);
    });
});

test('V15.2-W2-3: Settings wire-dehydration, lossless rehydration (full + delta /st-v8-patch), and fail-closed 409', async () => {
    const disabledScriptContent = '// disabled helper\n' + 'const x = 1;\n'.repeat(2000);
    const disabledUnnamedContent = '// unnamed helper\n' + 'const y = 2;\n'.repeat(2000);
    const enabledScriptContent = '// enabled helper\n' + 'const z = 3;\n'.repeat(2000);
    const heavyDisabledExtPayload = {
        profiles: Array.from({ length: 40 }, (_, i) => ({ id: i, data: 'HeavyExtData '.repeat(700) })),
    };
    const heavyProtectedPayload = {
        note: 'Protected key stays intact: ' + 'P'.repeat(300 * 1024),
    };

    const origSettings = {
        theme: 'Dark',
        extension_settings: {
            disabledExtensions: ['third-party/heavy_ext_demo', 'third-party/memory'],
            tavern_helper: {
                script: {
                    scripts: [
                        { id: 'scr-disabled-1', name: 'Disabled One', enabled: false, content: disabledScriptContent },
                        { name: 'Disabled By Name', enabled: false, content: disabledUnnamedContent },
                        { id: 'scr-enabled-1', name: 'Enabled Core', enabled: true, content: enabledScriptContent },
                    ],
                },
            },
            'heavy-ext-demo': heavyDisabledExtPayload,
            memory: heavyProtectedPayload,
        },
    };
    const origSnapshot = JSON.stringify(origSettings);

    const { obj: mobSettings, dehydratedCount, savedBytes } = dehydrateSettingsForMobile(origSettings);
    assert.equal(dehydratedCount, 3);
    assert.ok(savedBytes > 300 * 1024);
    assert.equal(JSON.stringify(origSettings), origSnapshot, 'Must not mutate original settings');

    const mobScripts = mobSettings.extension_settings.tavern_helper.script.scripts;
    assert.ok(mobScripts[0].content.startsWith(MOBILE_STR_REF_PREFIX));
    assert.deepEqual(parseMobileStrRef(mobScripts[0].content), {
        sha256: sha256Utf8(disabledScriptContent),
        bytes: Buffer.byteLength(disabledScriptContent, 'utf8'),
    });
    assert.ok(mobScripts[1].content.startsWith(MOBILE_STR_REF_PREFIX));
    assert.equal(mobScripts[2].content, enabledScriptContent);
    assert.equal(isMobileRefObj(mobSettings.extension_settings['heavy-ext-demo']), true);
    assert.equal(mobSettings.extension_settings['heavy-ext-demo'].kind, 'set_ext');
    assert.deepEqual(mobSettings.extension_settings.memory, heavyProtectedPayload);

    // Lossless JSON string round-trip rehydration
    const wireParsed = JSON.parse(JSON.stringify(mobSettings));
    const rehydObj = rehydrateSettingsObjectFromDisk(wireParsed, origSettings);
    assert.equal(rehydObj.rehydratedCount, 3);
    assert.deepEqual(rehydObj.obj, origSettings);
    assert.equal(hasAnyMobileRefFast(rehydObj.obj), false);

    // Fail-closed 409 on SHA-256 mismatch
    const badSettings = structuredClone(wireParsed);
    badSettings.extension_settings.tavern_helper.script.scripts[0].content =
        `${MOBILE_STR_REF_PREFIX}${'0'.repeat(64)}:${Buffer.byteLength(disabledScriptContent, 'utf8')}`;
    assert.throws(
        () => rehydrateSettingsObjectFromDisk(badSettings, origSettings),
        (err) => err instanceof MobileRehydrateError && err.statusCode === 409,
    );

    const badExt = structuredClone(wireParsed);
    badExt.extension_settings['heavy-ext-demo'].sha256 = 'a'.repeat(64);
    assert.throws(
        () => rehydrateSettingsObjectFromDisk(badExt, origSettings),
        (err) => err instanceof MobileRehydrateError && err.statusCode === 409,
    );

    // Delta patch rehydration (direct + /st-v8-patch route)
    const deltaPatch = {
        set: { theme: 'Light' },
        extSet: { 'heavy-ext-demo': wireParsed.extension_settings['heavy-ext-demo'] },
        extPathsSet: [
            [['tavern_helper', 'script', 'scripts'], wireParsed.extension_settings.tavern_helper.script.scripts],
        ],
    };
    const deltaRehyd = rehydrateSettingsDeltaPatch(deltaPatch, origSettings);
    assert.equal(deltaRehyd.rehydratedCount, 3);
    assert.deepEqual(deltaRehyd.patch.extSet['heavy-ext-demo'], heavyDisabledExtPayload);
    assert.equal(deltaRehyd.patch.extPathsSet[0][1][0].content, disabledScriptContent);

    await withTmp('st-w2-v8patch-', async (dir) => {
        const settingsPath = path.join(dir, 'settings.json');
        fs.writeFileSync(settingsPath, JSON.stringify(origSettings, null, 4), 'utf8');
        let ramRaw = fs.readFileSync(settingsPath, 'utf8');
        let ramStat = fs.statSync(settingsPath);
        const routes = new Map();
        registerV8SettingsPatchRoute(
            { post: (p, fn) => routes.set(p, fn) },
            {
                SETTINGS_FILE: 'settings.json',
                readSettingsCached: () => ({ raw: ramRaw, mtimeMs: ramStat.mtimeMs, size: ramStat.size }),
                writeSettingsCoalesced: async (fp, serialized) => {
                    fs.writeFileSync(fp, serialized, 'utf8');
                    ramRaw = serialized;
                    ramStat = fs.statSync(fp);
                },
                triggerAutoSave: () => {},
            },
        );
        const handler = routes.get('/st-v8-patch');
        assert.ok(handler);
        const invokePatch = async (body) => {
            const out = { statusCode: 200, jsonBody: null };
            await handler(
                { body, user: { directories: { root: dir }, profile: { handle: 'default-user' } } },
                {
                    status(c) { out.statusCode = c; return this; },
                    json(b) { out.jsonBody = b; return this; },
                },
            );
            return out;
        };

        const okRes = await invokePatch(deltaPatch);
        assert.equal(okRes.statusCode, 200);
        assert.equal(okRes.jsonBody.result, 'ok');
        const savedDisk = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
        assert.equal(savedDisk.theme, 'Light');
        assert.equal(savedDisk.extension_settings.tavern_helper.script.scripts[0].content, disabledScriptContent);
        assert.deepEqual(savedDisk.extension_settings['heavy-ext-demo'], heavyDisabledExtPayload);

        const beforeBad = fs.readFileSync(settingsPath, 'utf8');
        const badRes = await invokePatch({
            extSet: { 'heavy-ext-demo': badExt.extension_settings['heavy-ext-demo'] },
        });
        assert.equal(badRes.statusCode, 409);
        assert.equal(badRes.jsonBody.code, 'MOBILE_REHYDRATE_CONFLICT');
        assert.equal(fs.readFileSync(settingsPath, 'utf8'), beforeBad);
    });
});

test('V15.2-W2-4: End-to-end patch application smoke test across chats/settings server & client with PC cache isolation', async () => {
    const vanillaChats = readRepo('tests/fixtures/st-vanilla/src/endpoints/chats.js');
    const vanillaScript = readRepo('tests/fixtures/st-vanilla/public/script.js');

    await withTmp('st-w2-e2e-', async (dir) => {
        const chatsPath = path.join(dir, 'src/endpoints/chats.js');
        const settingsEpPath = path.join(dir, 'src/endpoints/settings.js');
        const wiEpPath = path.join(dir, 'src/endpoints/worldinfo.js');
        const scriptPath = path.join(dir, 'public/script.js');
        fs.mkdirSync(path.dirname(chatsPath), { recursive: true });
        fs.mkdirSync(path.dirname(scriptPath), { recursive: true });

        fs.writeFileSync(chatsPath, vanillaChats, 'utf8');
        fs.writeFileSync(scriptPath, vanillaScript, 'utf8');
        fs.writeFileSync(wiEpPath, [
            "export function readWorldInfoFile(directories, name) {",
            "    const worldInfoText = fs.readFileSync(pathToWorldInfo, 'utf8');",
            "    const worldInfo = JSON.parse(worldInfoText);",
            "    return worldInfo;",
            "}",
            "router.post('/get', (request, response) => {",
            "    if (!request.body?.name) { return response.sendStatus(400); }",
            "    const file = readWorldInfoFile(request.user.directories, request.body.name, true);",
            "    return response.send(file);",
            "});",
            "fs.unlinkSync(pathToWorldInfo);",
            "writeFileAtomicSync(pathToNewFile, fileContents);",
            "writeFileAtomicSync(pathToFile, JSON.stringify(request.body.data, null, 4));",
        ].join('\n'), 'utf8');
        fs.writeFileSync(settingsEpPath, [
            "import fs from 'node:fs';",
            "import path from 'node:path';",
            "function readAndParseFromDirectory(directoryPath, fileExtension = '.json') {",
            '    const files = fs',
            '        .readdirSync(directoryPath)',
            '        .filter(x => path.parse(x).ext == fileExtension)',
            '        .sort();',
            '',
            '    const parsedFiles = [];',
            '',
            '    files.forEach(item => {',
            '        try {',
            "            const file = fs.readFileSync(path.join(directoryPath, item), 'utf-8');",
            "            parsedFiles.push(fileExtension == '.json' ? JSON.parse(file) : file);",
            '        } catch {',
            '            // skip',
            '        }',
            '    });',
            '',
            '    return parsedFiles;',
            '}',
            'function readPresetsFromDirectory(directoryPath, options = {}) {',
            '    const {',
            '        sortFunction,',
            '        removeFileExtension = false,',
            "        fileExtension = '.json',",
            '    } = options;',
            '',
            '    const files = fs.readdirSync(directoryPath).sort(sortFunction).filter(x => path.parse(x).ext == fileExtension);',
            '    const fileContents = [];',
            '    const fileNames = [];',
            '',
            '    files.forEach(item => {',
            '        try {',
            "            const file = fs.readFileSync(path.join(directoryPath, item), 'utf8');",
            '            JSON.parse(file);',
            '            fileContents.push(file);',
            "            fileNames.push(removeFileExtension ? item.replace(/\\.[^/.]+$/, '') : item);",
            '        } catch {',
            '            // skip',
            '            console.warn(`${item} is not a valid JSON`);',
            '        }',
            '    });',
            '',
            '    return { fileContents, fileNames };',
            '}',
            'export const router = express.Router();',
            "router.post('/save', function (request, response) {",
            '    try {',
            '        const pathToSettings = path.join(request.user.directories.root, SETTINGS_FILE);',
            "        writeFileAtomicSync(pathToSettings, JSON.stringify(request.body, null, 4), 'utf8');",
            '        triggerAutoSave(request.user.profile.handle);',
            "        response.send({ result: 'ok' });",
            '    } catch (err) {',
            '        console.error(err);',
            '        response.send(err);',
            '    }',
            '});',
            "router.post('/get', (request, response) => {",
            '    let settings;',
            '    try {',
            '        const pathToSettings = path.join(request.user.directories.root, SETTINGS_FILE);',
            "        settings = fs.readFileSync(pathToSettings, 'utf8');",
            '    } catch (e) {',
            '        return response.sendStatus(500);',
            '    }',
            '    response.send({',
            '        settings,',
            '        themes: [],',
            '    });',
            '});',
            "router.post('/get-snapshots', () => {});",
        ].join('\n'), 'utf8');

        const backup = new BackupSession(dir, 'default-user', [
            'patch_chats_buffer',
            'patch_ram_caches',
            'patch_frontend_render_perf',
        ]);

        const srvChatRes = await patchChatsBufferServer({ stPath: dir, backup });
        assert.equal(srvChatRes.status, 'applied');
        checkJsSyntax(chatsPath);

        const cliChatRes = await patchChatsBufferClient({ stPath: dir, backup, incompatibleFiles: [] });
        assert.equal(cliChatRes.status, 'applied');
        checkJsSyntax(scriptPath);

        /** @type {any[]} */
        const ramResults = [];
        await applyRamCachesPatch({
            stPath: dir,
            selected: new Set(['patch_ram_caches']),
            backup,
            results: ramResults,
            incompatibleFiles: [],
        });
        assert.equal(ramResults[0]?.status, 'applied');
        checkJsSyntax(settingsEpPath);

        /** @type {any[]} */
        const feResults = [];
        await applyFrontendRenderPatch({
            stPath: dir,
            selected: new Set(['patch_frontend_render_perf']),
            backup,
            results: feResults,
            incompatibleFiles: [],
        });
        assert.equal(feResults[0]?.status, 'applied');
        checkJsSyntax(scriptPath);

        const patchedChats = fs.readFileSync(chatsPath, 'utf8');
        const patchedSettings = fs.readFileSync(settingsEpPath, 'utf8');
        const patchedScript = fs.readFileSync(scriptPath, 'utf8');

        assert.equal(fs.existsSync(path.join(dir, 'src/st-v15-mobile-hydrate.js')), true);
        assert.equal(isCoreHookApplied('patch_chats_buffer', 'src/endpoints/chats.js', patchedChats), true);
        assert.equal(isCoreHookApplied('patch_chats_buffer', 'public/script.js', patchedScript), true);
        assert.equal(isCoreHookApplied('patch_ram_caches', 'src/endpoints/settings.js', patchedSettings), true);
        assert.equal(isCoreHookApplied('patch_frontend_render_perf', 'public/script.js', patchedScript), true);

        // Verify client getSettings() sends X-ST-Mobile-Hydrate ONLY on mobile LAN / thin client, never on PC loopback or when opted out
        const getSettingsMatch = patchedScript.match(/export async function getSettings\([\s\S]*?\n\}/);
        assert.ok(getSettingsMatch);
        const getSettingsFnCode = getSettingsMatch[0].replace(/^export /, '');
        const runGetSettings = async ({ ua, platform = 'Win32', touch = 0, host = '127.0.0.1', thin, optOut = false, thinPrefOff = false, legacyThinPrefOff = false }) => {
            const prevNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
            const prevLoc = Object.getOwnPropertyDescriptor(globalThis, 'location');
            const prevLs = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
            const prevThin = globalThis.__ST_IOS_THIN_CLIENT__;
            try {
                Object.defineProperty(globalThis, 'navigator', {
                    configurable: true,
                    value: { userAgent: ua, platform, maxTouchPoints: touch },
                });
                Object.defineProperty(globalThis, 'location', {
                    configurable: true,
                    value: { hostname: host },
                });
                Object.defineProperty(globalThis, 'localStorage', {
                    configurable: true,
                    value: {
                        getItem: (k) => {
                            if (optOut && k === 'st_sb_mobile_hydrate_v1') return 'off';
                            if (thinPrefOff && k === 'st_speedboost_prefs_v2') return JSON.stringify({ iosThinClient: 'off' });
                            if (legacyThinPrefOff && k === 'st_speedboost_prefs_v2') return JSON.stringify({ iosThinClientMode: 'off' });
                            return null;
                        },
                    },
                });
                if (thin === undefined) delete globalThis.__ST_IOS_THIN_CLIENT__;
                else globalThis.__ST_IOS_THIN_CLIENT__ = thin;

                /** @type {Record<string, string>} */
                let capturedHeaders = {};
                const mockFetch = async (_url, init) => {
                    capturedHeaders = { ...init.headers };
                    throw new Error('HEADER_CAPTURED');
                };
                const fn = new Function(
                    'fetch',
                    'getRequestHeaders',
                    `${getSettingsFnCode}\nreturn getSettings();`,
                );
                await fn(mockFetch, () => ({ 'X-CSRF-Token': 'tok' })).catch((err) => {
                    if (err?.message !== 'HEADER_CAPTURED') throw err;
                });
                return capturedHeaders;
            } finally {
                if (prevNav) Object.defineProperty(globalThis, 'navigator', prevNav);
                else delete globalThis.navigator;
                if (prevLoc) Object.defineProperty(globalThis, 'location', prevLoc);
                else delete globalThis.location;
                if (prevLs) Object.defineProperty(globalThis, 'localStorage', prevLs);
                else delete globalThis.localStorage;
                if (prevThin === undefined) delete globalThis.__ST_IOS_THIN_CLIENT__;
                else globalThis.__ST_IOS_THIN_CLIENT__ = prevThin;
            }
        };

        const pcHeaders = await runGetSettings({
            ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/134.0.0.0',
            host: '127.0.0.1',
        });
        assert.equal('X-ST-Mobile-Hydrate' in pcHeaders, false);

        const androidLoopbackHeaders = await runGetSettings({
            ua: 'Mozilla/5.0 (Linux; Android 14) Mobile Safari/537.36',
            host: 'localhost',
        });
        assert.equal('X-ST-Mobile-Hydrate' in androidLoopbackHeaders, false);

        const iosLanHeaders = await runGetSettings({
            ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148',
            platform: 'iPhone',
            touch: 5,
            host: '192.0.2.10',
        });
        assert.equal(iosLanHeaders['X-ST-Mobile-Hydrate'], '1');

        const ipadLanHeaders = await runGetSettings({
            ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15',
            platform: 'MacIntel',
            touch: 5,
            host: '192.0.2.10',
        });
        assert.equal(ipadLanHeaders['X-ST-Mobile-Hydrate'], '1');

        const optOutHeaders = await runGetSettings({
            ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148',
            host: '192.0.2.10',
            thin: true,
            optOut: true,
        });
        assert.equal('X-ST-Mobile-Hydrate' in optOutHeaders, false);

        const thinPrefOffHeaders = await runGetSettings({
            ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148',
            host: '192.0.2.10',
            thin: true,
            thinPrefOff: true,
        });
        assert.equal('X-ST-Mobile-Hydrate' in thinPrefOffHeaders, false);

        const legacyThinPrefOffHeaders = await runGetSettings({
            ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148',
            host: '192.0.2.10',
            thin: true,
            legacyThinPrefOff: true,
        });
        assert.equal('X-ST-Mobile-Hydrate' in legacyThinPrefOffHeaders, false);

        // Verify /save and /group/save both have 409 MobileRehydrateError catch BEFORE IntegrityMismatchError
        const saveIdx = patchedChats.indexOf("router.post('/save'");
        const groupSaveIdx = patchedChats.indexOf("router.post('/group/save'");
        assert.ok(saveIdx >= 0 && groupSaveIdx > saveIdx);
        const saveSlice = patchedChats.slice(saveIdx, groupSaveIdx);
        const groupSaveSlice = patchedChats.slice(groupSaveIdx);
        const rehyd409Anchor = 'if (error instanceof _stMobileRehydrateError || error?.statusCode === 409) {';
        const integrityAnchor = 'if (error instanceof IntegrityMismatchError) {';
        assert.ok(saveSlice.includes(rehyd409Anchor) && saveSlice.indexOf(rehyd409Anchor) < saveSlice.indexOf(integrityAnchor));
        assert.ok(groupSaveSlice.includes(rehyd409Anchor) && groupSaveSlice.indexOf(rehyd409Anchor) < groupSaveSlice.indexOf(integrityAnchor));

        // Verify patched settings.js /get isolates PC _stSettingsRespBufCache from mobile dehydration
        // and patched /save rehydrates both _stRawSettingsJson and body and rejects mismatches with 409
        const userDir = path.join(dir, 'user');
        const subDirs = [
            'novel', 'oai', 'textgen', 'kobold', 'worlds', 'themes',
            'movingui', 'qr', 'instruct', 'context', 'sysprompt', 'reasoning',
        ].map((n) => path.join(userDir, n));
        for (const d of subDirs) fs.mkdirSync(d, { recursive: true });
        const userSettingsFile = path.join(userDir, 'settings.json');
        const heavyScript = '// big disabled script\n' + 'const v = 1;\n'.repeat(2000);
        const origSetObj = {
            theme: 'Classic',
            extension_settings: {
                tavern_helper: {
                    script: {
                        scripts: [{ id: 's1', name: 'Disabled', enabled: false, content: heavyScript }],
                    },
                },
            },
        };
        fs.writeFileSync(userSettingsFile, JSON.stringify(origSetObj, null, 4), 'utf8');

        const settingsRoutes = { post: new Map() };
        const fakeExpress = { Router: () => ({ post: (p, fn) => settingsRoutes.post.set(p, fn) }) };
        const settingsModuleUrl = `${new URL(`file:///${settingsEpPath.replace(/\\/g, '/')}`).href}?t=${Date.now()}`;
        // Evaluate patched settings.js with mocked globals for express / ST helpers
        const strippedSettingsSrc = patchedSettings
            .replace(/^import .*$/gm, (line) => (line.includes('node:') || line.includes('../st-') ? line : ''))
            .replace(/export async function init\(\)/g, 'async function init()')
            .replace(/export const router =/g, 'const router =');
        const testHarnessPath = path.join(dir, 'src/endpoints/settings-harness.mjs');
        fs.writeFileSync(testHarnessPath, [
            "import express_unused from 'node:fs';",
            'const express = globalThis.__MOCK_EXPRESS__;',
            'const SETTINGS_FILE = "settings.json";',
            'const writeFileAtomicSync = (p, d) => fs.writeFileSync(p, d);',
            'const getUserDirectories = () => ({ root: globalThis.__MOCK_USER_DIR__, backups: globalThis.__MOCK_USER_DIR__ });',
            'const getSettingsBackupFilePrefix = () => "settings_";',
            'const generateTimestamp = () => "20261228";',
            'const removeOldBackups = () => {};',
            'const triggerAutoSave = () => {};',
            'const backupSettings = async () => {};',
            'const _ = { throttle: (fn) => fn };',
            'const AUTOSAVE_INTERVAL = 1000;',
            strippedSettingsSrc,
            'export { router, _stSettingsRespBufCache };',
        ].join('\n'), 'utf8');
        assert.ok(settingsModuleUrl);
        globalThis.__MOCK_EXPRESS__ = fakeExpress;
        globalThis.__MOCK_USER_DIR__ = userDir;
        try {
            const mod = await import(`${new URL(`file:///${testHarnessPath.replace(/\\/g, '/')}`).href}`);
            const userDirsObj = {
                root: userDir,
                novelAI_Settings: subDirs[0],
                openAI_Settings: subDirs[1],
                textGen_Settings: subDirs[2],
                koboldAI_Settings: subDirs[3],
                worlds: subDirs[4],
                themes: subDirs[5],
                movingUI: subDirs[6],
                quickreplies: subDirs[7],
                instruct: subDirs[8],
                context: subDirs[9],
                sysprompt: subDirs[10],
                reasoning: subDirs[11],
            };
            const invokeSettingsRoute = async (route, reqOverrides) => {
                const fn = mod.router && settingsRoutes.post.get(route);
                assert.ok(fn, `Missing settings route ${route}`);
                const res = {
                    statusCode: 200,
                    headers: {},
                    body: null,
                    setHeader(k, v) { this.headers[k] = v; },
                    status(c) { this.statusCode = c; return this; },
                    sendStatus(c) { this.statusCode = c; return this; },
                    send(b) { this.body = b; return this; },
                    end(b) { this.body = b; return this; },
                };
                await fn(
                    {
                        headers: {},
                        socket: { remoteAddress: '192.0.2.10' },
                        user: { directories: userDirsObj, profile: { handle: 'default' } },
                        body: {},
                        ...reqOverrides,
                    },
                    res,
                );
                return res;
            };

            // PC /get populates _stSettingsRespBufCache with full payload
            const pcGet = await invokeSettingsRoute('/get', {
                headers: {},
                body: { st_raw_settings_obj: true },
            });
            assert.equal(pcGet.statusCode, 200);
            const pcParsed = JSON.parse(pcGet.body.toString('utf8'));
            assert.equal(pcParsed.settings_obj.extension_settings.tavern_helper.script.scripts[0].content, heavyScript);
            assert.equal(mod._stSettingsRespBufCache.size, 1);

            // Mobile /get gets dehydrated payload and NEVER pollutes _stSettingsRespBufCache
            const mobGet = await invokeSettingsRoute('/get', {
                headers: { 'x-st-mobile-hydrate': '1' },
                body: { st_raw_settings_obj: true },
            });
            assert.equal(mobGet.statusCode, 200);
            const mobParsed = JSON.parse(mobGet.body.toString('utf8'));
            assert.ok(mobParsed.settings_obj.extension_settings.tavern_helper.script.scripts[0].content.startsWith(MOBILE_STR_REF_PREFIX));
            assert.equal(mod._stSettingsRespBufCache.size, 1);
            const cachedPcBuf = [...mod._stSettingsRespBufCache.values()][0];
            assert.equal(cachedPcBuf.toString('utf8').includes(MOBILE_STR_REF_PREFIX), false);

            // Mobile /save via _stRawSettingsJson rehydrates losslessly
            mobParsed.settings_obj.theme = 'Light';
            const rawMobSave = JSON.stringify(mobParsed.settings_obj);
            const saveOk = await invokeSettingsRoute('/save', {
                _stRawSettingsJson: rawMobSave,
                body: mobParsed.settings_obj,
            });
            assert.equal(saveOk.statusCode, 200);
            const onDiskAfterSave = JSON.parse(fs.readFileSync(userSettingsFile, 'utf8'));
            assert.equal(onDiskAfterSave.theme, 'Light');
            assert.equal(onDiskAfterSave.extension_settings.tavern_helper.script.scripts[0].content, heavyScript);

            // Mobile /save via body with tampered SHA-256 -> HTTP 409 without overwriting disk
            const badBody = structuredClone(mobParsed.settings_obj);
            badBody.theme = 'Corrupted';
            badBody.extension_settings.tavern_helper.script.scripts[0].content =
                `${MOBILE_STR_REF_PREFIX}${'0'.repeat(64)}:${Buffer.byteLength(heavyScript, 'utf8')}`;
            const save409 = await invokeSettingsRoute('/save', { body: badBody });
            assert.equal(save409.statusCode, 409);
            assert.equal(save409.body.code, 'MOBILE_REHYDRATE_CONFLICT');
            assert.equal(JSON.parse(fs.readFileSync(userSettingsFile, 'utf8')).theme, 'Light');
        } finally {
            delete globalThis.__MOCK_EXPRESS__;
            delete globalThis.__MOCK_USER_DIR__;
        }
    });
});

test('V15.2-W2-5: Fail-closed depth-70 & malformed refs, missing/corrupt settings 409, and non-canonical stream header bytes', async () => {
    const { fullArr, fullJsonl } = buildHeavyChatFixture();

    await withTmp('st-w2-hardening-', async (dir) => {
        const diskPath = path.join(dir, 'chat.jsonl');
        const spacedHeader = `{   "user_name": "Player", "character_name": "Companion", "chat_metadata": { "integrity": "slug-w2-integrity-001", "note": "spaced" }   }`;
        const spacedJsonl = [spacedHeader, ...fullArr.slice(1).map((m) => JSON.stringify(m))].join('\n');
        fs.writeFileSync(diskPath, spacedJsonl, 'utf8');

        // 1. Non-canonical header spacing preserves exact savedHeaderRawBytes in rehydrateJsonlFileFromDisk
        const streamIn = path.join(dir, 'stream-spaced.tmp');
        const streamOut = path.join(dir, 'stream-spaced.out');
        fs.writeFileSync(streamIn, spacedJsonl, 'utf8');
        const streamRes = await rehydrateJsonlFileFromDisk(streamIn, diskPath, streamOut);
        assert.equal(streamRes.savedHeaderRawBytes, Buffer.byteLength(spacedHeader, 'utf8'));
        assert.notEqual(streamRes.savedHeaderRawBytes, Buffer.byteLength(JSON.stringify(streamRes.savedHeaderObj), 'utf8'));

        // 2. Depth-70 nested ref and malformed refs fail closed with MobileRehydrateError (409)
        const deepLeaf = { [MOBILE_REF_KEY]: 'v1', kind: 'msg_field', idx: 0, field: 'variables', sha256: 'a'.repeat(64) };
        let deepObj = deepLeaf;
        for (let i = 0; i < 70; i++) {
            deepObj = { nested: deepObj };
        }
        assert.equal(hasAnyMobileRefFast(deepObj), true);

        const deepChat = structuredClone(fullArr);
        deepChat[2].extra = deepObj;
        assert.throws(
            () => rehydrateChatArrayFromDisk(deepChat, diskPath),
            (err) => err instanceof MobileRehydrateError && err.statusCode === 409,
        );

        const badStrChat = structuredClone(fullArr);
        badStrChat[2].extra = { token: `${MOBILE_STR_REF_PREFIX}bad` };
        assert.equal(hasAnyMobileRefFast(badStrChat), true);
        assert.throws(
            () => rehydrateChatArrayFromDisk(badStrChat, diskPath),
            (err) => err instanceof MobileRehydrateError && err.statusCode === 409,
        );

        const badObjChat = structuredClone(fullArr);
        badObjChat[2].extra = { [MOBILE_REF_KEY]: 'bad' };
        assert.equal(hasAnyMobileRefFast(badObjChat), true);
        assert.throws(
            () => rehydrateChatArrayFromDisk(badObjChat, diskPath),
            (err) => err instanceof MobileRehydrateError && err.statusCode === 409,
        );

        fs.writeFileSync(streamIn, badStrChat.map((x) => JSON.stringify(x)).join('\n'), 'utf8');
        await assert.rejects(
            () => rehydrateJsonlFileFromDisk(streamIn, diskPath, path.join(dir, 'bad-str.out')),
            (err) => err instanceof MobileRehydrateError && err.statusCode === 409,
        );

        const diskSetObj = { theme: 'Classic', extension_settings: { tavern_helper: { script: { scripts: [] } } } };
        assert.throws(
            () => rehydrateSettingsObjectFromDisk({ extension_settings: { a: { [MOBILE_REF_KEY]: 'bad' } } }, diskSetObj),
            (err) => err instanceof MobileRehydrateError && err.statusCode === 409,
        );
        assert.throws(
            () => rehydrateSettingsDeltaPatch({ extSet: { bad: `${MOBILE_STR_REF_PREFIX}bad` } }, diskSetObj),
            (err) => err instanceof MobileRehydrateError && err.statusCode === 409,
        );
        assert.throws(
            () => rehydrateSettingsDeltaPatch({ extSet: { deep: deepObj } }, diskSetObj),
            (err) => err instanceof MobileRehydrateError && err.statusCode === 409,
        );

        // 3. /st-v8-patch returns HTTP 409 when settings.json is missing or corrupt for a mobile delta patch
        const settingsPath = path.join(dir, 'settings.json');
        const routes = new Map();
        registerV8SettingsPatchRoute(
            { post: (p, fn) => routes.set(p, fn) },
            {
                SETTINGS_FILE: 'settings.json',
                readSettingsCached: (fp) => {
                    const raw = fs.readFileSync(fp, 'utf8');
                    const st = fs.statSync(fp);
                    return { raw, mtimeMs: st.mtimeMs, size: st.size };
                },
                writeSettingsCoalesced: () => {},
            },
        );
        const patchHandler = routes.get('/st-v8-patch');
        assert.ok(patchHandler);
        const invokePatch = async (body) => {
            const out = { statusCode: 200, jsonBody: null, status(c) { this.statusCode = c; return this; }, json(b) { this.jsonBody = b; return this; } };
            await patchHandler({ body, user: { directories: { root: dir }, profile: { handle: 'default' } } }, out);
            return out;
        };

        const mobileRefPatch = {
            extSet: {
                'heavy-ext-demo': {
                    [MOBILE_REF_KEY]: 'v1',
                    kind: 'set_ext',
                    key: 'heavy-ext-demo',
                    sha256: sha256JsonValue({ big: 1 }),
                    bytes: 9,
                },
            },
        };
        const missingSetRes = await invokePatch(mobileRefPatch);
        assert.equal(missingSetRes.statusCode, 409);
        assert.equal(missingSetRes.jsonBody.code, 'MOBILE_REHYDRATE_CONFLICT');

        fs.writeFileSync(settingsPath, '{not-valid-json', 'utf8');
        const corruptSetRes = await invokePatch(mobileRefPatch);
        assert.equal(corruptSetRes.statusCode, 409);
        assert.equal(corruptSetRes.jsonBody.code, 'MOBILE_REHYDRATE_CONFLICT');
        void fullJsonl;
    });
});

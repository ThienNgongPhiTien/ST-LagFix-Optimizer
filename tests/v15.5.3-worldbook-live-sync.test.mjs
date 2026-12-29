// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { withTempDir } from './helpers/mock-st-sandbox.mjs';
import { syntaxCheckJs } from '../modules/patch-primitives.mjs';
import { isCoreHookApplied } from '../modules/core-patch-specs.mjs';
import { patchWorldInfoServer } from '../modules/patches/worldinfo-server-patch.mjs';
import { applyWorldInfoRuntimeHooks } from '../modules/patches/worldinfo-runtime-hooks-patch.mjs';
import { init as initV10Plugin } from '../templates/st-v10-server-plugin.mjs';
import * as wiClient from '../templates/st-v9-wi-client.js';
import {
    createClosedDomLifecycle,
    dehydrateSelectOptions,
    rehydrateSelectOptions,
} from '../templates/st-v9-closed-dom.js';

function makeFakeClassList(initial = []) {
    const set = new Set(initial);
    return {
        contains: (c) => set.has(c),
        add: (c) => set.add(c),
        remove: (c) => set.delete(c),
        toggle: (c, force) => {
            if (force === undefined) {
                if (set.has(c)) {
                    set.delete(c);
                    return false;
                }
                set.add(c);
                return true;
            }
            if (force) set.add(c);
            else set.delete(c);
            return Boolean(force);
        },
    };
}

function makeFakeFrag() {
    return {
        isFrag: true,
        childNodes: /** @type {any[]} */ ([]),
        get firstChild() {
            return this.childNodes[0] || null;
        },
        appendChild(c) {
            if (c?.parentNode && Array.isArray(c.parentNode.childNodes)) {
                const idx = c.parentNode.childNodes.indexOf(c);
                if (idx >= 0) c.parentNode.childNodes.splice(idx, 1);
            }
            if (c) c.parentNode = this;
            this.childNodes.push(c);
            return c;
        },
    };
}

function makeFakeElement(id, opts = {}) {
    /** @type {any} */
    const el = {
        id,
        tagName: opts.tagName || 'DIV',
        style: { ...opts.style },
        hidden: Boolean(opts.hidden),
        disabled: Boolean(opts.disabled),
        dataset: { ...opts.dataset },
        classList: makeFakeClassList(opts.classes || []),
        childNodes: /** @type {any[]} */ ([]),
        parentNode: null,
        get firstChild() {
            return this.childNodes[0] || null;
        },
        appendChild(child) {
            if (child && child.isFrag) {
                while (child.childNodes.length) {
                    const c = child.childNodes.shift();
                    c.parentNode = this;
                    this.childNodes.push(c);
                }
                return child;
            }
            if (child?.parentNode && Array.isArray(child.parentNode.childNodes)) {
                const idx = child.parentNode.childNodes.indexOf(child);
                if (idx >= 0) child.parentNode.childNodes.splice(idx, 1);
            }
            if (child) child.parentNode = this;
            this.childNodes.push(child);
            return child;
        },
        insertBefore(beforeFrag, refNode) {
            const idx = this.childNodes.indexOf(refNode);
            const items = beforeFrag?.isFrag ? beforeFrag.childNodes.splice(0) : [beforeFrag];
            for (const c of items) {
                if (c) c.parentNode = this;
            }
            this.childNodes.splice(idx >= 0 ? idx : 0, 0, ...items);
            return beforeFrag;
        },
        querySelectorAll(sel) {
            if (sel === '*') {
                /** @type {any[]} */
                const acc = [];
                const walk = (node) => {
                    for (const c of node.childNodes || []) {
                        acc.push(c);
                        walk(c);
                    }
                };
                walk(this);
                return acc;
            }
            return [];
        },
        querySelector(sel) {
            return opts.querySelector ? opts.querySelector(sel, this) : null;
        },
        addEventListener() {},
        removeEventListener() {},
        click() {
            if (opts.onClick) opts.onClick();
        },
    };
    return el;
}

function makeFakeSelect(optionSpecs) {
    /** @type {any[]} */
    const optNodes = optionSpecs.map((o) => ({
        value: o.value,
        text: o.text,
        textContent: o.text,
        selected: Boolean(o.selected),
        parentNode: null,
        remove() {
            if (this.parentNode && Array.isArray(this.parentNode.childNodes)) {
                const idx = this.parentNode.childNodes.indexOf(this);
                if (idx >= 0) this.parentNode.childNodes.splice(idx, 1);
            }
            this.parentNode = null;
        },
    }));
    const sel = makeFakeElement('test_select', { tagName: 'SELECT' });
    sel.selectedIndex = 0;
    sel.childNodes = optNodes;
    Object.defineProperty(sel, 'options', {
        configurable: true,
        get() {
            return this.childNodes;
        },
    });
    Object.defineProperty(sel, 'children', {
        configurable: true,
        get() {
            return this.childNodes;
        },
    });
    sel.querySelectorAll = (q) => {
        if (q === 'option:not([value=""])') {
            return sel.childNodes.filter((o) => o.value !== '');
        }
        return [];
    };
    for (const o of optNodes) o.parentNode = sel;
    return sel;
}

function makeFakeOption(text, value) {
    return {
        text,
        value,
        selected: false,
        parentNode: null,
        remove() {},
    };
}

function buildVanillaWorldInfoServer(eol) {
    return [
        "import fs from 'node:fs';",
        "import path from 'node:path';",
        "import express from 'express';",
        "import sanitize from 'sanitize-filename';",
        "import { sync as writeFileAtomicSync } from 'write-file-atomic';",
        'export const router = express.Router();',
        "router.post('/delete', (request, response) => {",
        '    if (!request.body?.name) return response.sendStatus(400);',
        '    const worldInfoName = request.body.name;',
        '    const filename = sanitize(`${worldInfoName}.json`);',
        '    const pathToWorldInfo = path.join(request.user.directories.worlds, filename);',
        '    if (!fs.existsSync(pathToWorldInfo)) {',
        "        throw new Error(`World info file ${filename} doesn't exist.`);",
        '    }',
        '    fs.unlinkSync(pathToWorldInfo);',
        '    return response.sendStatus(200);',
        '});',
        "router.post('/import', (request, response) => {",
        '    const pathToNewFile = path.join(request.user.directories.worlds, filename);',
        '    const worldName = path.parse(pathToNewFile).name;',
        '    writeFileAtomicSync(pathToNewFile, fileContents);',
        '    return response.send({ name: worldName });',
        '});',
        "router.post('/edit', (request, response) => {",
        '    writeFileAtomicSync(pathToFile, JSON.stringify(request.body.data, null, 4));',
        '    return response.send({ ok: true });',
        '});',
    ].join(eol);
}

test('v15.5.3 [1]: worldinfo-server-patch injects settings cache invalidation into /delete and /import (fresh, in-place upgrade, idempotent, LF & CRLF)', async () => {
    const noopBackup = /** @type {any} */ ({
        backupFile() {},
        recordCreated() {},
        restoreSingleFile() {},
    });

    for (const eol of ['\n', '\r\n']) {
        await withTempDir('st-v1553-wi-srv-fresh-', async (stRoot) => {
            const wiSrvPath = path.join(stRoot, 'src/endpoints/worldinfo.js');
            fs.mkdirSync(path.dirname(wiSrvPath), { recursive: true });
            fs.writeFileSync(wiSrvPath, buildVanillaWorldInfoServer(eol), 'utf8');

            const r1 = await patchWorldInfoServer({ stPath: stRoot, backup: noopBackup });
            assert.equal(r1.status, 'applied');
            const out1 = fs.readFileSync(wiSrvPath, 'utf8');
            if (eol === '\r\n') {
                assert.ok(out1.includes('\r\n'), 'CRLF must be preserved on fresh apply');
            } else {
                assert.equal(out1.includes('\r\n'), false, 'LF must be preserved on fresh apply');
            }
            const norm1 = out1.replace(/\r\n/g, '\n');
            assert.ok(
                norm1.includes(
                    '            try { globalThis.__ST_INVALIDATE_SETTINGS_RESP_CACHE__?.(); } catch {}\n            try { globalThis.__ST_INVALIDATE_WI_PLUGIN_CACHE__?.(pathToWorldInfo); } catch {}',
                ),
                '/delete must invalidate settings cache immediately before plugin cache',
            );
            assert.ok(
                norm1.includes(
                    '            try { globalThis.__ST_INVALIDATE_SETTINGS_RESP_CACHE__?.(); } catch {}\n            try { globalThis.__ST_INVALIDATE_WI_PLUGIN_CACHE__?.(pathToNewFile); } catch {}',
                ),
                '/import must invalidate settings cache immediately before plugin cache',
            );
            assert.equal((await syntaxCheckJs(wiSrvPath)).ok, true);

            const r2 = await patchWorldInfoServer({ stPath: stRoot, backup: noopBackup });
            assert.equal(r2.status, 'already_applied', '2nd run after fresh apply must be already_applied');

            const legacyNorm = norm1
                .replace(
                    '            try { globalThis.__ST_INVALIDATE_SETTINGS_RESP_CACHE__?.(); } catch {}\n            try { globalThis.__ST_INVALIDATE_WI_PLUGIN_CACHE__?.(pathToWorldInfo); } catch {}',
                    '            try { globalThis.__ST_INVALIDATE_WI_PLUGIN_CACHE__?.(pathToWorldInfo); } catch {}',
                )
                .replace(
                    '            try { globalThis.__ST_INVALIDATE_SETTINGS_RESP_CACHE__?.(); } catch {}\n            try { globalThis.__ST_INVALIDATE_WI_PLUGIN_CACHE__?.(pathToNewFile); } catch {}',
                    '            try { globalThis.__ST_INVALIDATE_WI_PLUGIN_CACHE__?.(pathToNewFile); } catch {}',
                );
            const legacyRaw = eol === '\r\n' ? legacyNorm.replace(/\n/g, '\r\n') : legacyNorm;
            fs.writeFileSync(wiSrvPath, legacyRaw, 'utf8');
            assert.equal(
                isCoreHookApplied('patch_worldinfo_perf', 'src/endpoints/worldinfo.js', legacyRaw),
                false,
                'v15.5.2-patched worldinfo.js must fail isCoreHookApplied so 1-Click Apply triggers upgrade',
            );

            const u1 = await patchWorldInfoServer({ stPath: stRoot, backup: noopBackup });
            assert.equal(u1.status, 'applied', 'in-place upgrade must apply to legacy _stWiIoQueueV1401 file');
            const upgRaw = fs.readFileSync(wiSrvPath, 'utf8');
            assert.equal(
                isCoreHookApplied('patch_worldinfo_perf', 'src/endpoints/worldinfo.js', upgRaw),
                true,
                'upgraded worldinfo.js must pass isCoreHookApplied',
            );
            if (eol === '\r\n') {
                assert.ok(upgRaw.includes('\r\n'), 'CRLF must be preserved on in-place upgrade');
            } else {
                assert.equal(upgRaw.includes('\r\n'), false, 'LF must be preserved on in-place upgrade');
            }
            const upgNorm = upgRaw.replace(/\r\n/g, '\n');
            assert.ok(
                upgNorm.includes(
                    '            try { globalThis.__ST_INVALIDATE_SETTINGS_RESP_CACHE__?.(); } catch {}\n            try { globalThis.__ST_INVALIDATE_WI_PLUGIN_CACHE__?.(pathToWorldInfo); } catch {}',
                ),
                'in-place upgrade must inject settings cache invalidation into /delete',
            );
            assert.ok(
                upgNorm.includes(
                    '            try { globalThis.__ST_INVALIDATE_SETTINGS_RESP_CACHE__?.(); } catch {}\n            try { globalThis.__ST_INVALIDATE_WI_PLUGIN_CACHE__?.(pathToNewFile); } catch {}',
                ),
                'in-place upgrade must inject settings cache invalidation into /import',
            );
            assert.equal((await syntaxCheckJs(wiSrvPath)).ok, true);

            const u2 = await patchWorldInfoServer({ stPath: stRoot, backup: noopBackup });
            assert.equal(u2.status, 'already_applied', '2nd run after in-place upgrade must be already_applied');
        });
    }
});

test('v15.5.3 [2]: st-v10-server-plugin POST /worldinfo-names returns 503 when worldsDir missing and 200 when present', async () => {
    await withTempDir('st-v1553-plugin-wi-names-', async (tmpDir) => {
        const missingDir = path.join(tmpDir, 'does-not-exist');
        const validDir = path.join(tmpDir, 'worlds');
        fs.mkdirSync(validDir, { recursive: true });
        fs.writeFileSync(path.join(validDir, 'Beta.json'), '{}', 'utf8');
        fs.writeFileSync(path.join(validDir, 'Alpha.json'), '{}', 'utf8');
        fs.writeFileSync(path.join(validDir, 'readme.txt'), 'skip', 'utf8');

        const invokeNamesRoute = async (worldsDir) => {
            const routes = { get: new Map(), post: new Map() };
            const fakeRouter = {
                get: (p, h) => routes.get.set(p, h),
                post: (p, h) => routes.post.set(p, h),
            };
            await initV10Plugin(fakeRouter, { serverDirectory: tmpDir, worldsDir });
            let status = 200;
            let body = null;
            const res = {
                status(code) {
                    status = code;
                    return this;
                },
                json(d) {
                    body = d;
                    return this;
                },
                setHeader() {},
            };
            await routes.post.get('/worldinfo-names')({}, res);
            return { status, body };
        };

        const missingRes = await invokeNamesRoute(missingDir);
        assert.equal(missingRes.status, 503);
        assert.deepEqual(missingRes.body, { ok: false, error: 'World info directory unavailable' });

        const undefRes = await invokeNamesRoute(undefined);
        assert.equal(undefRes.status, 503);
        assert.deepEqual(undefRes.body, { ok: false, error: 'World info directory unavailable' });

        const okRes = await invokeNamesRoute(validDir);
        assert.equal(okRes.status, 200);
        assert.deepEqual(okRes.body, { world_names: ['Alpha', 'Beta'] });
    });
});

test('v15.5.3 [3]: batchPopulateWorldInfoSelects syncs globalThis.world_names and emits st-worldinfo-list-updated with changed flag', () => {
    assert.equal(typeof /** @type {any} */ (wiClient).resetWorldNamesNotifyState, 'function');

    const saved = {
        document: globalThis.document,
        window: globalThis.window,
        Option: globalThis.Option,
        world_names: /** @type {any} */ (globalThis).world_names,
    };
    /** @type {Array<{ type: string, detail: any }>} */
    const dispatched = [];

    try {
        /** @type {any} */ (globalThis).Option = makeFakeOption;
        /** @type {any} */ (globalThis).document = {
            createDocumentFragment: () => makeFakeFrag(),
        };
        /** @type {any} */ (globalThis).window = {
            dispatchEvent(ev) {
                dispatched.push({ type: ev.type, detail: ev.detail });
                return true;
            },
        };
        delete /** @type {any} */ (globalThis).world_names;
        /** @type {any} */ (wiClient).resetWorldNamesNotifyState();

        const worldInfoEl = makeFakeSelect([{ value: '', text: 'None' }]);
        const worldEditorEl = makeFakeSelect([{ value: '', text: 'None' }]);

        wiClient.batchPopulateWorldInfoSelects({
            worldNames: ['Alpha', 'Beta'],
            selectedWorldInfo: ['Alpha'],
            editorSelected: 'Beta',
            worldInfoEl,
            worldEditorEl,
        });

        assert.deepEqual(/** @type {any} */ (globalThis).world_names, ['Alpha', 'Beta']);
        assert.equal(dispatched.length, 1);
        assert.equal(dispatched[0].type, 'st-worldinfo-list-updated');
        assert.deepEqual(dispatched[0].detail, { worldNames: ['Alpha', 'Beta'], changed: true });

        wiClient.batchPopulateWorldInfoSelects({
            worldNames: ['Alpha', 'Beta'],
            selectedWorldInfo: ['Alpha'],
            editorSelected: 'Beta',
            worldInfoEl,
            worldEditorEl,
        });
        assert.equal(dispatched.length, 2);
        assert.deepEqual(dispatched[1].detail, { worldNames: ['Alpha', 'Beta'], changed: false });

        wiClient.batchPopulateWorldInfoSelects({
            worldNames: ['Alpha', 'Beta', 'Gamma'],
            selectedWorldInfo: ['Alpha'],
            editorSelected: 'Gamma',
            worldInfoEl,
            worldEditorEl,
        });
        assert.deepEqual(/** @type {any} */ (globalThis).world_names, ['Alpha', 'Beta', 'Gamma']);
        assert.equal(dispatched.length, 3);
        assert.deepEqual(dispatched[2].detail, { worldNames: ['Alpha', 'Beta', 'Gamma'], changed: true });
    } finally {
        globalThis.document = saved.document;
        globalThis.window = saved.window;
        globalThis.Option = saved.Option;
        if (saved.world_names === undefined) {
            delete /** @type {any} */ (globalThis).world_names;
        } else {
            /** @type {any} */ (globalThis).world_names = saved.world_names;
        }
        /** @type {any} */ (wiClient).resetWorldNamesNotifyState?.();
    }
});

test('v15.5.3 [4]: worldinfo-runtime-hooks-patch syncs characters[chid].data.extensions.world and emits WORLDINFO_UPDATED in importEmbeddedWorldInfo (fresh, in-place upgrade, save-safe, idempotent)', async () => {
    const freshVanilla = [
        'export async function importEmbeddedWorldInfo(skipPopup = false) {',
        '    await saveWorldInfo(bookName, convertedBook, true);',
        '    await updateWorldInfoList();',
        "    $('#character_world').val(bookName).trigger('change');",
        '',
        "    toastr.success(t`The world '${bookName}' has been imported and linked to the character successfully.`, t`World/Lorebook imported`);",
        '',
        '    const newIndex = world_names.indexOf(bookName);',
        '    return newIndex;',
        '}',
    ].join('\n');

    const fresh1 = applyWorldInfoRuntimeHooks(freshVanilla);
    assert.equal(fresh1.didChange, true);
    assert.ok(fresh1.content.includes('_stWiEmbedSyncV1553'), 'fresh patch must inject _stWiEmbedSyncV1553');
    assert.equal(fresh1.content.includes('createOrEditCharacter'), false, 'MUST NOT call createOrEditCharacter');
    assert.equal(applyWorldInfoRuntimeHooks(fresh1.content).didChange, false, 'fresh patch must be idempotent');

    const legacyAlreadyPatched = [
        'export async function importEmbeddedWorldInfo(skipPopup = false) {',
        '    await saveWorldInfo(bookName, convertedBook, true);',
        '    await updateWorldInfoList();',
        '    let _resolvedBookName = bookName;',
        "    if (!world_names.includes(_resolvedBookName) && typeof getSanitizedFilename === 'function') {",
        '        const _sanBook = await getSanitizedFilename(bookName);',
        '        if (_sanBook && world_names.includes(_sanBook)) {',
        '            _resolvedBookName = _sanBook;',
        "            if (typeof _stBumpWiCacheGen === 'function') _stBumpWiCacheGen(_resolvedBookName);",
        '            worldInfoCache.delete(_resolvedBookName);',
        '        }',
        '    }',
        "    $('#character_world').val(_resolvedBookName).trigger('change');",
        '',
        "    toastr.success(t`The world '${_resolvedBookName}' has been imported and linked to the character successfully.`, t`World/Lorebook imported`);",
        '',
        '    const newIndex = world_names.indexOf(_resolvedBookName);',
        '    return newIndex;',
        '}',
    ].join('\n');

    const upg1 = applyWorldInfoRuntimeHooks(legacyAlreadyPatched);
    assert.equal(upg1.didChange, true, 'in-place upgrade must patch legacy _resolvedBookName block');
    assert.ok(upg1.content.includes('_stWiEmbedSyncV1553'));
    assert.equal(upg1.content.includes('createOrEditCharacter'), false, 'MUST NOT call createOrEditCharacter');
    assert.equal(applyWorldInfoRuntimeHooks(upg1.content).didChange, false, 'upgraded patch must be idempotent');

    const legacyCrlf = legacyAlreadyPatched.replace(/\n/g, '\r\n');
    const upgCrlf = applyWorldInfoRuntimeHooks(legacyCrlf);
    assert.equal(upgCrlf.didChange, true);
    assert.equal(/(?<!\r)\n/.test(upgCrlf.content), false, 'direct CRLF upgrade must preserve CRLF with zero bare LF');

    const v1552WiClientStub = [
        'worldEntryKeyOptionsMap worldEntryKeyCollator /api/worldinfo/names window.__ST_WI_REGEX_CACHE__',
        'async scanActiveKeywords() _stCreateWiVirtualCtrlV12 _stMarkWiDirty(data, 0, true);',
        'window.__ST_WI_LRU_STATS__ (now - ts) < 300000) _stParseDecoratorsRaw',
        '_stWiHyperEngineV6 _stWiInFlightV61 _stWiFastSortedV62 _stWiQuietLogV63',
        legacyAlreadyPatched,
    ].join('\n');
    assert.equal(
        isCoreHookApplied('patch_worldinfo_perf', 'public/scripts/world-info.js', v1552WiClientStub),
        false,
        'v15.5.2-patched world-info.js without _stWiEmbedSyncV1553 must fail isCoreHookApplied',
    );
    const v1552VanillaEmbedStub = v1552WiClientStub.replace(
        "$('#character_world').val(_resolvedBookName).trigger('change');",
        "$('#character_world').val(bookName).trigger('change');",
    );
    assert.equal(
        isCoreHookApplied('patch_worldinfo_perf', 'public/scripts/world-info.js', v1552VanillaEmbedStub),
        false,
        'world-info.js with un-upgraded bookName embed without _stWiEmbedSyncV1553 must fail isCoreHookApplied',
    );
    const upgWiClientStub = applyWorldInfoRuntimeHooks(v1552WiClientStub);
    assert.equal(
        isCoreHookApplied('patch_worldinfo_perf', 'public/scripts/world-info.js', upgWiClientStub.content),
        true,
        'upgraded world-info.js with _stWiEmbedSyncV1553 must pass isCoreHookApplied',
    );

    /** @type {string[]} */
    const callOrder = [];
    /** @type {Array<any[]>} */
    const emitted = [];
    const convertedBook = { entries: { '0': { uid: 0, content: 'Hero lore' } } };
    const characters = [{ data: {} }];
    const world_names = ['ExistingBook'];
    const simCtx = {
        chid: 0,
        characters,
        bookName: 'New: Embedded?',
        convertedBook,
        world_names,
        worldInfoCache: new Map(),
        saveWorldInfo: async () => {
            callOrder.push('saveWorldInfo');
        },
        updateWorldInfoList: async () => {
            callOrder.push('updateWorldInfoList');
            world_names.push('New Embedded');
        },
        getSanitizedFilename: async (n) => n.replace(/[:?]/g, ''),
        $: () => ({
            val: (v) => ({
                trigger: (ev) => {
                    callOrder.push(`jquery:${v}:${ev}`);
                },
            }),
        }),
        toastr: { success: () => {} },
        t: (strings, ...vals) => strings.reduce((a, s, i) => a + s + (vals[i] ?? ''), ''),
        event_types: { WORLDINFO_UPDATED: 'worldinfo_updated' },
        eventSource: {
            emit: async (ev, ...args) => {
                callOrder.push(`emit:${ev}:${args[0]}`);
                emitted.push([ev, ...args]);
            },
        },
        createOrEditCharacter: () => {
            throw new Error('createOrEditCharacter must never be called');
        },
    };
    const runnable = fresh1.content.replace(/export\s+async\s+function/g, 'async function');
    vm.runInNewContext(`${runnable}\nglobalThis.__run = importEmbeddedWorldInfo;`, simCtx);
    const idx = await /** @type {any} */ (simCtx).__run();

    assert.equal(idx, 1);
    assert.equal(/** @type {any} */ (characters[0].data).extensions.world, 'New Embedded');
    assert.equal(emitted.length, 1);
    assert.equal(emitted[0][0], 'worldinfo_updated');
    assert.equal(emitted[0][1], 'New Embedded');
    assert.equal(emitted[0][2], convertedBook);
    assert.ok(callOrder.indexOf('updateWorldInfoList') < callOrder.indexOf('emit:worldinfo_updated:New Embedded'));

    const emittedNoChid = [];
    const simNoChid = {
        characters: [{ data: {} }],
        bookName: 'SoloBook',
        convertedBook,
        world_names: [],
        worldInfoCache: new Map(),
        saveWorldInfo: async () => {},
        updateWorldInfoList: async () => { simNoChid.world_names.push('SoloBook'); },
        $: () => ({ val: () => ({ trigger: () => {} }) }),
        toastr: { success: () => {} },
        t: (strings, ...vals) => strings.reduce((a, s, i) => a + s + (vals[i] ?? ''), ''),
        event_types: { WORLDINFO_UPDATED: 'worldinfo_updated' },
        eventSource: { emit: async (ev, ...args) => emittedNoChid.push([ev, ...args]) },
    };
    vm.runInNewContext(`${runnable}\nglobalThis.__run = importEmbeddedWorldInfo;`, simNoChid);
    await /** @type {any} */ (simNoChid).__run();
    assert.equal(emittedNoChid.length, 1, 'missing chid must not throw ReferenceError or block WORLDINFO_UPDATED');
});

test('v15.5.3 [5]: ClosedDomLifecycle live worldbook sync, CHAT_CHANGED DNA-only refresh, WORLDINFO_UPDATED existing-book filter, stale select guard, and destroy cleanup', async () => {
    const saved = {
        document: globalThis.document,
        window: globalThis.window,
        MutationObserver: globalThis.MutationObserver,
        SillyTavern: globalThis.SillyTavern,
        world_names: /** @type {any} */ (globalThis).world_names,
    };

    /** @type {Map<string, Set<(...args: any[]) => void>>} */
    const winListeners = new Map();
    /** @type {Map<string, Set<(...args: any[]) => void>>} */
    const stListeners = new Map();
    /** @type {string[]} */
    const clickedButtons = [];
    /** @type {Array<{ target: any, cb: () => void }>} */
    const observers = [];

    const makeBtn = (name, disabled = false) => makeFakeElement(name, {
        disabled,
        onClick: () => clickedButtons.push(name),
    });

    const btnSendWorlds = makeBtn('send-worlds');
    const btnKb2Worlds = makeBtn('kb2-worlds');
    const btnDnaGen = makeBtn('dna-gen');
    const btnDnaSend = makeBtn('dna-send');

    const selectorMap = {
        '#ch-send-data-refresh-worlds': btnSendWorlds,
        '#ch-kb2-refresh-worlds': btnKb2Worlds,
        '#dna-tab [data-dna="genReload"]': btnDnaGen,
        '#dna-tab [data-dna="sendReload"]': btnDnaSend,
    };

    const modal = makeFakeElement('ch-settings-modal', {
        style: { display: 'none' },
        querySelector: (sel, self) => (self.childNodes.length > 0 ? selectorMap[sel] || null : null),
    });
    modal.appendChild(makeFakeElement('ch-inner'));

    const wiSelect = makeFakeSelect([
        { value: '', text: 'None' },
        { value: '0', text: 'Alpha' },
    ]);

    /** @type {ReturnType<typeof createClosedDomLifecycle> | null} */
    let life = null;

    try {
        globalThis.MutationObserver = /** @type {any} */ (class {
            constructor(cb) {
                this.cb = cb;
                this.target = null;
            }
            observe(t) {
                this.target = t;
                observers.push({ target: t, cb: this.cb });
            }
            disconnect() {}
        });
        /** @type {any} */ (globalThis).document = {
            head: { appendChild() {} },
            body: makeFakeElement('body'),
            documentElement: makeFakeElement('html'),
            addEventListener() {},
            removeEventListener() {},
            createElement: () => makeFakeElement('el'),
            createDocumentFragment: () => makeFakeFrag(),
            getElementById(id) {
                if (id === 'ch-settings-modal') return modal;
                if (id === 'world_info') return wiSelect;
                return null;
            },
            querySelectorAll: () => [],
        };
        /** @type {any} */ (globalThis).window = {
            showChatuSettingsPanel: () => {},
            addEventListener(type, fn) {
                if (!winListeners.has(type)) winListeners.set(type, new Set());
                winListeners.get(type)?.add(fn);
            },
            removeEventListener(type, fn) {
                winListeners.get(type)?.delete(fn);
            },
            dispatchEvent(ev) {
                for (const fn of Array.from(winListeners.get(ev.type) || [])) fn(ev);
                return true;
            },
        };
        globalThis.SillyTavern = {
            getContext: () => ({
                eventTypes: {
                    CHAT_CHANGED: 'chat_changed',
                    CHARACTER_CHANGED: 'character_changed',
                    WORLDINFO_UPDATED: 'worldinfo_updated',
                },
                eventSource: {
                    on(ev, fn) {
                        if (!stListeners.has(ev)) stListeners.set(ev, new Set());
                        stListeners.get(ev)?.add(fn);
                    },
                    removeListener(ev, fn) {
                        stListeners.get(ev)?.delete(fn);
                    },
                },
            }),
        };
        const emitSt = (ev, ...args) => {
            for (const fn of Array.from(stListeners.get(ev) || [])) fn(...args);
        };

        life = createClosedDomLifecycle({ exposeGlobals: false });
        assert.equal(life.installLazyDom(), true);
        assert.equal(life._stashChatu8IfClosed(), true);
        assert.equal(life._isChatu8Stashed, true);

        globalThis.window.dispatchEvent({
            type: 'st-worldinfo-list-updated',
            detail: { worldNames: ['Alpha', 'Beta'], changed: true },
        });
        assert.equal(clickedButtons.length, 0, 'must not click while modal is stashed');

        modal.style.display = 'flex';
        assert.equal(life._hydrateChatu8Sync(), true);
        await new Promise((r) => setTimeout(r, 90));
        assert.deepEqual(clickedButtons, ['send-worlds', 'kb2-worlds', 'dna-gen', 'dna-send']);

        clickedButtons.length = 0;
        modal.style.display = 'none';
        life._openingGraceUntil = 0;
        assert.equal(life._stashChatu8IfClosed(), true);

        emitSt('chat_changed');
        assert.equal(clickedButtons.length, 0);

        modal.style.display = 'flex';
        assert.equal(life._hydrateChatu8Sync(), true);
        await new Promise((r) => setTimeout(r, 90));
        assert.deepEqual(clickedButtons, ['dna-gen', 'dna-send']);

        clickedButtons.length = 0;
        modal.style.display = 'none';
        life._openingGraceUntil = 0;
        assert.equal(life._stashChatu8IfClosed(), true);
        btnDnaSend.disabled = true;
        emitSt('character_changed');
        modal.style.display = 'flex';
        assert.equal(life._hydrateChatu8Sync(), true);
        await new Promise((r) => setTimeout(r, 90));
        assert.deepEqual(clickedButtons, ['dna-gen']);
        btnDnaSend.disabled = false;

        clickedButtons.length = 0;
        emitSt('worldinfo_updated', 'Alpha', { entries: {} });
        emitSt('worldinfo_updated', 'Beta', { entries: {} });
        await new Promise((r) => setTimeout(r, 90));
        assert.deepEqual(clickedButtons, [], 'editing existing worldbook must not trigger refresh clicks');

        emitSt('worldinfo_updated', 'GammaNew', { entries: {} });
        await new Promise((r) => setTimeout(r, 90));
        assert.deepEqual(clickedButtons, ['send-worlds', 'kb2-worlds', 'dna-gen', 'dna-send']);

        clickedButtons.length = 0;
        emitSt('worldinfo_updated', 'GammaNew', { entries: {} });
        await new Promise((r) => setTimeout(r, 90));
        assert.deepEqual(clickedButtons, [], 'consecutive WORLDINFO_UPDATED for newly recorded book must not re-click');

        clickedButtons.length = 0;
        globalThis.window.dispatchEvent({
            type: 'st-worldinfo-list-updated',
            detail: { worldNames: [], changed: true },
        });
        await new Promise((r) => setTimeout(r, 90));
        assert.deepEqual(clickedButtons, ['send-worlds', 'kb2-worlds', 'dna-gen', 'dna-send']);

        clickedButtons.length = 0;
        globalThis.window.dispatchEvent({
            type: 'st-worldinfo-list-updated',
            detail: { worldNames: [], changed: false },
        });
        await new Promise((r) => setTimeout(r, 90));
        assert.deepEqual(clickedButtons, [], 'repeated empty worldNames: [] dispatch must not re-trigger refresh loop');

        clickedButtons.length = 0;
        modal.style.display = 'none';
        globalThis.window.dispatchEvent({
            type: 'st-worldinfo-list-updated',
            detail: { worldNames: ['Alpha', 'Beta', 'GammaNew', 'Epsilon'], changed: true },
        });
        assert.equal(clickedButtons.length, 0, 'hidden modal must wait until visible');
        modal.style.display = 'flex';
        const modalObsEntry = observers.find((o) => o.target === modal);
        assert.ok(modalObsEntry);
        modalObsEntry.cb();
        await new Promise((r) => setTimeout(r, 90));
        assert.deepEqual(clickedButtons, ['send-worlds', 'kb2-worlds', 'dna-gen', 'dna-send']);

        clickedButtons.length = 0;
        modal.style.display = 'none';
        life._openingGraceUntil = 0;
        assert.equal(life._stashChatu8IfClosed(), true);
        globalThis.window.dispatchEvent({
            type: 'st-worldinfo-list-updated',
            detail: { worldNames: ['Alpha', 'Beta', 'Delta'], changed: true },
        });
        life.destroy();

        assert.equal(winListeners.get('st-worldinfo-list-updated')?.size ?? 0, 0, 'window listener must be removed on destroy');
        assert.equal(stListeners.get('chat_changed')?.size ?? 0, 0, 'CHAT_CHANGED listener must be removed on destroy');
        assert.equal(stListeners.get('character_changed')?.size ?? 0, 0, 'CHARACTER_CHANGED listener must be removed on destroy');
        assert.equal(stListeners.get('worldinfo_updated')?.size ?? 0, 0, 'WORLDINFO_UPDATED listener must be removed on destroy');
        assert.equal(life._worldSyncTimer, null, 'pending _worldSyncTimer must be cleared on destroy');
        assert.equal(life._worldListDirty, false);
        assert.equal(life._chatChangeDirtyWhileStashed, false);
        assert.equal(life._lastWorldListSig, '');
        assert.equal(life._worldListSigKnown, false);
        await new Promise((r) => setTimeout(r, 90));
        assert.deepEqual(clickedButtons, [], 'no refresh clicks may fire after destroy()');
    } finally {
        try { life?.destroy(); } catch {}
        globalThis.document = saved.document;
        globalThis.window = saved.window;
        globalThis.MutationObserver = saved.MutationObserver;
        globalThis.SillyTavern = saved.SillyTavern;
        if (saved.world_names === undefined) {
            delete /** @type {any} */ (globalThis).world_names;
        } else {
            /** @type {any} */ (globalThis).world_names = saved.world_names;
        }
    }

    const savedDoc = globalThis.document;
    try {
        /** @type {any} */ (globalThis).document = {
            createDocumentFragment: () => makeFakeFrag(),
        };

        const specs = Array.from({ length: 105 }, (_, i) => ({ value: `old_${i}`, text: `Old ${i}` }));
        const selMulti = makeFakeSelect(specs);
        selMulti.selectedIndex = 3;
        const stashMulti = dehydrateSelectOptions(selMulti);
        assert.ok(stashMulti);
        assert.equal(selMulti.options.length, 1);
        Object.defineProperty(selMulti, 'value', { configurable: true, get: () => 'override', set() {} });
        selMulti.childNodes.length = 0;
        selMulti.appendChild({ value: 'fresh_1', text: 'Fresh 1', parentNode: null });
        selMulti.appendChild({ value: 'fresh_2', text: 'Fresh 2', parentNode: null });

        const okMulti = rehydrateSelectOptions(selMulti, stashMulti);
        assert.equal(okMulti, false, 'repopulated select (>1 options) must discard stale stash');
        assert.deepEqual(selMulti.options.map((o) => o.value), ['fresh_1', 'fresh_2']);
        assert.equal(Object.prototype.hasOwnProperty.call(selMulti, 'value'), false, 'own value override must be deleted');
        assert.equal(selMulti.dataset.stV9SelectDehydrated, undefined, 'dehydrated dataset flag must be cleared');

        const selReplaced = makeFakeSelect(specs);
        selReplaced.selectedIndex = 2;
        const stashReplaced = dehydrateSelectOptions(selReplaced);
        assert.ok(stashReplaced);
        Object.defineProperty(selReplaced, 'value', { configurable: true, get: () => 'override', set() {} });
        selReplaced.childNodes.length = 0;
        selReplaced.appendChild({ value: 'fresh_only', text: 'Fresh Only', parentNode: null });

        const okReplaced = rehydrateSelectOptions(selReplaced, stashReplaced);
        assert.equal(okReplaced, false, 'repopulated select (replaced sole option) must discard stale stash');
        assert.deepEqual(selReplaced.options.map((o) => o.value), ['fresh_only']);
        assert.equal(Object.prototype.hasOwnProperty.call(selReplaced, 'value'), false);
        assert.equal(selReplaced.dataset.stV9SelectDehydrated, undefined);

        const selCleared = makeFakeSelect(specs);
        selCleared.selectedIndex = 4;
        const stashCleared = dehydrateSelectOptions(selCleared);
        assert.ok(stashCleared);
        Object.defineProperty(selCleared, 'value', { configurable: true, get: () => 'override', set() {} });
        selCleared.childNodes.length = 0;

        const okCleared = rehydrateSelectOptions(selCleared, stashCleared);
        assert.equal(okCleared, false, 'select intentionally cleared to 0 options must discard stale stash');
        assert.equal(selCleared.options.length, 0);
        assert.equal(Object.prototype.hasOwnProperty.call(selCleared, 'value'), false);
        assert.equal(selCleared.dataset.stV9SelectDehydrated, undefined);

        const selUntouched = makeFakeSelect(specs);
        selUntouched.selectedIndex = 5;
        const stashUntouched = dehydrateSelectOptions(selUntouched);
        assert.ok(stashUntouched);
        assert.equal(selUntouched.options.length, 1);
        const okUntouched = rehydrateSelectOptions(selUntouched, stashUntouched);
        assert.equal(okUntouched, true, 'untouched select must rehydrate normally');
        assert.equal(selUntouched.options.length, 105);
        assert.deepEqual(selUntouched.options.map((o) => o.value), specs.map((s) => s.value));
        assert.equal(selUntouched.dataset.stV9SelectDehydrated, undefined);
    } finally {
        globalThis.document = savedDoc;
    }
});

function setupBootOrderScenario(populateBeforeStash) {
    /** @type {Map<string, Set<(...args: any[]) => void>>} */
    const winListeners = new Map();
    /** @type {string[]} */
    const clickedButtons = [];
    const makeBtn = (name) => makeFakeElement(name, {
        onClick: () => clickedButtons.push(name),
    });
    const selectorMap = {
        '#ch-send-data-refresh-worlds': makeBtn('send-worlds'),
        '#ch-kb2-refresh-worlds': makeBtn('kb2-worlds'),
        '#dna-tab [data-dna="genReload"]': makeBtn('dna-gen'),
        '#dna-tab [data-dna="sendReload"]': makeBtn('dna-send'),
    };
    const modal = makeFakeElement('ch-settings-modal', {
        style: { display: 'none' },
        querySelector: (sel, self) => (self.childNodes.length > 0 ? selectorMap[sel] || null : null),
    });
    modal.appendChild(makeFakeElement('ch-inner'));
    const wiSelect = makeFakeSelect([{ value: '', text: 'None' }]);
    /** @type {ReturnType<typeof createClosedDomLifecycle> | null} */
    let life = null;

    try {
        delete /** @type {any} */ (globalThis).world_names;
        wiClient.resetWorldNamesNotifyState();
        /** @type {any} */ (globalThis).Option = makeFakeOption;
        globalThis.MutationObserver = /** @type {any} */ (class {
            observe() {}
            disconnect() {}
        });
        /** @type {any} */ (globalThis).document = {
            head: { appendChild() {} },
            body: makeFakeElement('body'),
            documentElement: makeFakeElement('html'),
            addEventListener() {},
            removeEventListener() {},
            createElement: () => makeFakeElement('el'),
            createDocumentFragment: () => makeFakeFrag(),
            getElementById(id) {
                if (id === 'ch-settings-modal') return modal;
                if (id === 'world_info') return wiSelect;
                return null;
            },
            querySelectorAll: () => [],
        };
        /** @type {any} */ (globalThis).window = {
            showChatuSettingsPanel: () => {},
            addEventListener(type, fn) {
                if (!winListeners.has(type)) winListeners.set(type, new Set());
                winListeners.get(type)?.add(fn);
            },
            removeEventListener(type, fn) {
                winListeners.get(type)?.delete(fn);
            },
            dispatchEvent(ev) {
                for (const fn of Array.from(winListeners.get(ev.type) || [])) fn(ev);
                return true;
            },
        };
        globalThis.SillyTavern = undefined;

        life = createClosedDomLifecycle({ exposeGlobals: false });
        assert.equal(life.installLazyDom(), true);
        assert.equal(life._worldListSigKnown, false, '#world_info is empty at boot so sig must remain unseeded');

        if (populateBeforeStash) {
            wiSelect.appendChild({ value: '0', text: 'Alpha', textContent: 'Alpha', parentNode: null, remove() {} });
        }

        assert.equal(life._stashChatu8IfClosed(), true);
        return { life, modal, wiSelect, clickedButtons };
    } catch (err) {
        try { life?.destroy(); } catch {}
        throw err;
    }
}

test('v15.5.3 [6]: boot-order regression — _markWorldListUpdated does not self-seed from post-update #world_info, and _stashChatu8IfClosed seeds boot baseline', async () => {
    const saved = {
        document: globalThis.document,
        window: globalThis.window,
        Option: globalThis.Option,
        MutationObserver: globalThis.MutationObserver,
        SillyTavern: globalThis.SillyTavern,
        world_names: /** @type {any} */ (globalThis).world_names,
    };

    try {
        const a = setupBootOrderScenario(false);
        try {
            assert.equal(a.life._worldListSigKnown, false);
            wiClient.batchPopulateWorldInfoSelects({
                worldNames: ['Alpha', 'NewBook'],
                worldInfoEl: a.wiSelect,
            });
            assert.equal(a.clickedButtons.length, 0);
            a.modal.style.display = 'flex';
            assert.equal(a.life._hydrateChatu8Sync(), true);
            await new Promise((r) => setTimeout(r, 90));
            assert.deepEqual(
                a.clickedButtons,
                ['send-worlds', 'kb2-worlds', 'dna-gen', 'dna-send'],
                'post-update DOM must not fool _markWorldListUpdated into thinking list was unchanged',
            );
        } finally {
            a.life.destroy();
        }

        const b = setupBootOrderScenario(true);
        try {
            assert.equal(b.life._worldListSigKnown, true, '_stashChatu8IfClosed must seed boot baseline when #world_info is populated');
            assert.equal(b.life._lastWorldListSig, 'Alpha');

            wiClient.batchPopulateWorldInfoSelects({
                worldNames: ['Alpha'],
                worldInfoEl: b.wiSelect,
            });
            b.modal.style.display = 'flex';
            assert.equal(b.life._hydrateChatu8Sync(), true);
            await new Promise((r) => setTimeout(r, 90));
            assert.deepEqual(b.clickedButtons, [], 'unchanged list after seeded boot baseline must not click');

            b.modal.style.display = 'none';
            b.life._openingGraceUntil = 0;
            assert.equal(b.life._stashChatu8IfClosed(), true);
            wiClient.batchPopulateWorldInfoSelects({
                worldNames: ['Alpha', 'NewBook'],
                worldInfoEl: b.wiSelect,
            });
            b.modal.style.display = 'flex';
            assert.equal(b.life._hydrateChatu8Sync(), true);
            await new Promise((r) => setTimeout(r, 90));
            assert.deepEqual(b.clickedButtons, ['send-worlds', 'kb2-worlds', 'dna-gen', 'dna-send']);
        } finally {
            b.life.destroy();
        }
    } finally {
        globalThis.document = saved.document;
        globalThis.window = saved.window;
        globalThis.Option = saved.Option;
        globalThis.MutationObserver = saved.MutationObserver;
        globalThis.SillyTavern = saved.SillyTavern;
        if (saved.world_names === undefined) {
            delete /** @type {any} */ (globalThis).world_names;
        } else {
            /** @type {any} */ (globalThis).world_names = saved.world_names;
        }
        wiClient.resetWorldNamesNotifyState();
    }
});

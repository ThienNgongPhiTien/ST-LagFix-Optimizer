// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    LOCAL_EXT_FILTER_STORAGE_KEY,
    PROTECTED_CORE_EXT_SLUGS,
    activateExtensionsParallel,
    filterCandidatesByLocalConfig,
    isBuiltInExtensionName,
    isProtectedExtensionCandidate,
    normalizeExtensionSlug,
    readLocalExtFilterConfig,
} from '../templates/st-v8-ext-loader.js';
import { ST_SPEEDBOOST_FILES } from '../modules/st-workspace.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function createMemoryStorage(initial = {}) {
    const map = new Map(Object.entries(initial));
    return {
        getItem(key) {
            return map.has(key) ? map.get(key) : null;
        },
        setItem(key, val) {
            map.set(key, String(val));
        },
        removeItem(key) {
            map.delete(key);
        },
    };
}

function withGlobalRestore(fn) {
    const prevFilterActive = globalThis.__ST_V8_EXT_LOADER_FILTER_ACTIVE__;
    const prevSkipped = globalThis.__ST_LOCAL_EXT_SKIPPED__;
    const prevDisableParallel = globalThis.__ST_V8_DISABLE_EXT_PARALLEL__;
    const desc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    return Promise.resolve()
        .then(fn)
        .finally(() => {
            if (prevFilterActive === undefined) delete globalThis.__ST_V8_EXT_LOADER_FILTER_ACTIVE__;
            else globalThis.__ST_V8_EXT_LOADER_FILTER_ACTIVE__ = prevFilterActive;

            if (prevSkipped === undefined) delete globalThis.__ST_LOCAL_EXT_SKIPPED__;
            else globalThis.__ST_LOCAL_EXT_SKIPPED__ = prevSkipped;

            if (prevDisableParallel === undefined) delete globalThis.__ST_V8_DISABLE_EXT_PARALLEL__;
            else globalThis.__ST_V8_DISABLE_EXT_PARALLEL__ = prevDisableParallel;

            if (desc) Object.defineProperty(globalThis, 'localStorage', desc);
            else delete globalThis.localStorage;
        });
}

test('helper exports: slug normalization, built-in detection, protected slugs, and safe storage parsing', () => {
    assert.equal(LOCAL_EXT_FILTER_STORAGE_KEY, 'st_sb_local_ext_filter_v1');

    const expectedSlugs = [
        'st-speedboost',
        'js-slash-runner',
        'tavernhelper',
        'st-prompt-template',
        'littlewhitebox',
        'st-memory-database',
        'st-memory-enhancement',
        'prefillcompatfix',
        'sillytavern-custommodels',
    ];
    for (const slug of expectedSlugs) {
        assert.equal(PROTECTED_CORE_EXT_SLUGS.has(slug), true, `Missing protected slug ${slug}`);
    }
    assert.equal(PROTECTED_CORE_EXT_SLUGS.size, expectedSlugs.length);

    assert.equal(normalizeExtensionSlug('third-party/ST-SpeedBoost'), 'st-speedboost');
    assert.equal(normalizeExtensionSlug('  Third-Party/JS-Slash-Runner  '), 'js-slash-runner');
    assert.equal(normalizeExtensionSlug('regex'), 'regex');
    assert.equal(normalizeExtensionSlug(null), '');

    assert.equal(isBuiltInExtensionName('regex'), true);
    assert.equal(isBuiltInExtensionName('quick-reply'), true);
    assert.equal(isBuiltInExtensionName('third-party/neon-theme'), false);
    assert.equal(isBuiltInExtensionName('Third-Party/ST-SpeedBoost'), false);
    assert.equal(isBuiltInExtensionName('   '), false);

    assert.equal(isProtectedExtensionCandidate({ name: 'regex' }), true);
    assert.equal(isProtectedExtensionCandidate({ name: 'third-party/ST-SpeedBoost' }), true);
    assert.equal(
        isProtectedExtensionCandidate({
            name: 'third-party/card-interceptor-ext',
            manifest: { generate_interceptor: 'customInterceptor' },
        }),
        true,
    );
    assert.equal(
        isProtectedExtensionCandidate({
            name: 'third-party/neon-theme',
            manifest: { display_name: 'Neon Theme' },
        }),
        false,
    );

    assert.equal(readLocalExtFilterConfig(null), null);
    assert.equal(readLocalExtFilterConfig({ getItem: () => { throw new Error('blocked'); } }), null);
    assert.equal(readLocalExtFilterConfig(createMemoryStorage()), null);
    assert.equal(readLocalExtFilterConfig(createMemoryStorage({ [LOCAL_EXT_FILTER_STORAGE_KEY]: '{bad-json' })), null);
    assert.equal(
        readLocalExtFilterConfig(createMemoryStorage({ [LOCAL_EXT_FILTER_STORAGE_KEY]: JSON.stringify({ version: 2, preset: 'mobile_slim' }) })),
        null,
    );
    assert.equal(
        readLocalExtFilterConfig(createMemoryStorage({ [LOCAL_EXT_FILTER_STORAGE_KEY]: JSON.stringify({ version: 1, preset: 'unknown' }) })),
        null,
    );

    assert.deepEqual(
        readLocalExtFilterConfig(
            createMemoryStorage({
                [LOCAL_EXT_FILTER_STORAGE_KEY]: JSON.stringify({
                    version: 1,
                    preset: 'custom',
                    disabled: ['third-party/heavy-theme', '  ', 42],
                }),
            }),
        ),
        { version: 1, preset: 'custom', disabled: ['third-party/heavy-theme'] },
    );
});

test('missing, off, and corrupt localStorage configs keep 100% of candidates untouched', async () => {
    const candidates = [
        { name: 'regex', manifest: { display_name: 'Regex' } },
        { name: 'third-party/ST-SpeedBoost', manifest: { display_name: 'SpeedBoost' } },
        { name: 'third-party/neon-theme', manifest: { display_name: 'Neon Theme' } },
    ];

    for (const rawConfig of [
        undefined,
        '{corrupt-json',
        JSON.stringify({ version: 1, preset: 'off', disabled: ['third-party/neon-theme'] }),
    ]) {
        await withGlobalRestore(async () => {
            const store = rawConfig === undefined
                ? createMemoryStorage()
                : createMemoryStorage({ [LOCAL_EXT_FILTER_STORAGE_KEY]: rawConfig });
            Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: store });

            const activated = [];
            const res = await activateExtensionsParallel(candidates, async (item) => {
                activated.push(item.name);
                return item.name;
            });

            assert.equal(globalThis.__ST_V8_EXT_LOADER_FILTER_ACTIVE__, true);
            assert.deepEqual(globalThis.__ST_LOCAL_EXT_SKIPPED__, []);
            assert.equal(res.length, 3);
            assert.deepEqual(new Set(activated), new Set(candidates.map((c) => c.name)));
        });
    }
});

test('mobile_slim keeps built-ins, core protected slugs, interceptors, and transitive dependencies while skipping decorative extensions', async () => {
    const candidates = [
        { name: 'regex', manifest: { display_name: 'Regex', loading_order: 1 } },
        { name: 'quick-reply', manifest: { display_name: 'Quick Reply', loading_order: 2 } },
        { name: 'third-party/ST-SpeedBoost', manifest: { display_name: 'ST-SpeedBoost', loading_order: 3 } },
        {
            name: 'third-party/JS-Slash-Runner',
            manifest: { display_name: 'JS-Slash-Runner', loading_order: 4, dependencies: ['third-party/shared-ui-lib'] },
        },
        { name: 'third-party/ST-Prompt-template', manifest: { display_name: 'Prompt Template', loading_order: 5 } },
        { name: 'third-party/LittleWhiteBox', manifest: { display_name: 'LittleWhiteBox', loading_order: 6 } },
        {
            name: 'third-party/card-logic-hook',
            manifest: { display_name: 'Card Logic Hook', loading_order: 7, generate_interceptor: 'cardLogicInterceptor' },
        },
        {
            name: 'third-party/shared-ui-lib',
            manifest: { display_name: 'Shared UI Lib', loading_order: 10, dependencies: ['base-utils-lib'] },
        },
        {
            name: 'third-party/base-utils-lib',
            manifest: { display_name: 'Base Utils Lib', loading_order: 11 },
        },
        {
            name: 'third-party/neon-theme',
            manifest: { display_name: 'Neon Theme', loading_order: 20, dependencies: ['third-party/theme-extra-font'] },
        },
        { name: 'third-party/theme-extra-font', manifest: { display_name: 'Theme Extra Font', loading_order: 21 } },
        { name: 'third-party/chat-widget', manifest: { display_name: 'Chat Widget', loading_order: 22 } },
        { name: 'third-party/fps-profiler', manifest: { display_name: 'FPS Profiler', loading_order: 23 } },
    ];

    await withGlobalRestore(async () => {
        const activated = [];
        await activateExtensionsParallel(
            candidates,
            async (item) => {
                activated.push(item.name);
                return item.name;
            },
            { localFilterConfig: { version: 1, preset: 'mobile_slim', disabled: [] } },
        );

        assert.equal(globalThis.__ST_V8_EXT_LOADER_FILTER_ACTIVE__, true);
        assert.deepEqual(
            new Set(activated),
            new Set([
                'regex',
                'quick-reply',
                'third-party/ST-SpeedBoost',
                'third-party/JS-Slash-Runner',
                'third-party/ST-Prompt-template',
                'third-party/LittleWhiteBox',
                'third-party/card-logic-hook',
                'third-party/shared-ui-lib',
                'third-party/base-utils-lib',
            ]),
        );

        for (const skippedName of [
            'third-party/neon-theme',
            'third-party/theme-extra-font',
            'third-party/chat-widget',
            'third-party/fps-profiler',
        ]) {
            assert.equal(activated.includes(skippedName), false, `${skippedName} must never be activated`);
        }

        assert.deepEqual(globalThis.__ST_LOCAL_EXT_SKIPPED__, [
            { name: 'third-party/neon-theme', displayName: 'Neon Theme', reason: 'mobile_slim', hasInterceptor: false },
            { name: 'third-party/theme-extra-font', displayName: 'Theme Extra Font', reason: 'mobile_slim', hasInterceptor: false },
            { name: 'third-party/chat-widget', displayName: 'Chat Widget', reason: 'mobile_slim', hasInterceptor: false },
            { name: 'third-party/fps-profiler', displayName: 'FPS Profiler', reason: 'mobile_slim', hasInterceptor: false },
        ]);
    });
});

test('custom preset protects built-ins and ST-SpeedBoost while allowing user override and enforcing dependency closure', async () => {
    const candidates = [
        { name: 'regex', manifest: { display_name: 'Regex' } },
        { name: 'third-party/ST-SpeedBoost', manifest: { display_name: 'ST-SpeedBoost' } },
        { name: 'third-party/heavy-theme', manifest: { display_name: 'Heavy Theme' } },
        {
            name: 'third-party/kept-plugin',
            manifest: { display_name: 'Kept Plugin', dependencies: ['third-party/dep-plugin'] },
        },
        { name: 'third-party/dep-plugin', manifest: { display_name: 'Dep Plugin' } },
    ];

    const { kept, skipped } = filterCandidatesByLocalConfig(candidates, {
        version: 1,
        preset: 'custom',
        disabled: ['third-party/heavy-theme', 'third-party/ST-SpeedBoost', 'regex', 'third-party/dep-plugin'],
    });

    assert.deepEqual(
        kept.map((c) => c.name),
        ['regex', 'third-party/ST-SpeedBoost', 'third-party/kept-plugin', 'third-party/dep-plugin'],
    );
    assert.deepEqual(skipped, [
        { name: 'third-party/heavy-theme', displayName: 'Heavy Theme', reason: 'custom', hasInterceptor: false },
    ]);
});

test('filtering executes before __ST_V8_DISABLE_EXT_PARALLEL__ serial fallback', async () => {
    const candidates = [
        { name: 'regex', manifest: { display_name: 'Regex' } },
        { name: 'third-party/ST-SpeedBoost', manifest: { display_name: 'ST-SpeedBoost' } },
        { name: 'third-party/heavy-theme', manifest: { display_name: 'Heavy Theme' } },
    ];

    await withGlobalRestore(async () => {
        globalThis.__ST_V8_DISABLE_EXT_PARALLEL__ = true;
        const store = createMemoryStorage({
            [LOCAL_EXT_FILTER_STORAGE_KEY]: JSON.stringify({
                version: 1,
                preset: 'custom',
                disabled: ['third-party/heavy-theme'],
            }),
        });
        Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: store });

        const activated = [];
        const results = await activateExtensionsParallel(candidates, async (item) => {
            activated.push(item.name);
            return item.name;
        });

        assert.equal(globalThis.__ST_V8_EXT_LOADER_FILTER_ACTIVE__, true);
        assert.deepEqual(activated, ['regex', 'third-party/ST-SpeedBoost']);
        assert.deepEqual(results, ['regex', 'third-party/ST-SpeedBoost']);
        assert.deepEqual(globalThis.__ST_LOCAL_EXT_SKIPPED__, [
            { name: 'third-party/heavy-theme', displayName: 'Heavy Theme', reason: 'custom', hasInterceptor: false },
        ]);
    });
});

class MockDomElement {
    constructor(tagName, ownerDocument, id = '') {
        this.tagName = String(tagName || 'div').toUpperCase();
        this.ownerDocument = ownerDocument;
        this.id = id;
        this.children = [];
        this.parentNode = null;
        this.attributes = new Map();
        this.style = {};
        this.listeners = new Map();
        this.disabled = false;
        this.checked = false;
        this.open = false;
        this.className = '';
        this.type = '';
        this._textContent = '';
        this._innerHTML = '';
    }

    get textContent() {
        if (this.children.length > 0) {
            return this._textContent + this.children.map((c) => c.textContent).join('');
        }
        return this._textContent;
    }

    set textContent(val) {
        this.children = [];
        this._innerHTML = '';
        this._textContent = String(val ?? '');
    }

    get innerHTML() {
        return this._innerHTML;
    }

    set innerHTML(val) {
        this.children = [];
        this._textContent = '';
        this._innerHTML = String(val ?? '');
    }

    setAttribute(k, v) {
        const str = String(v);
        this.attributes.set(k, str);
        if (k === 'id') this.id = str;
        if (k === 'class') this.className = str;
        if (k === 'type') this.type = str;
    }

    getAttribute(k) {
        return this.attributes.get(k) ?? null;
    }

    appendChild(child) {
        child.parentNode = this;
        this.children.push(child);
        return child;
    }

    removeChild(child) {
        const idx = this.children.indexOf(child);
        if (idx >= 0) {
            this.children.splice(idx, 1);
            child.parentNode = null;
        }
        return child;
    }

    remove() {
        if (this.parentNode) this.parentNode.removeChild(this);
    }

    findById(id) {
        if (this.id === id) return this;
        for (const ch of this.children) {
            const hit = ch.findById(id);
            if (hit) return hit;
        }
        return null;
    }

    findAll(predicate, out = []) {
        if (predicate(this)) out.push(this);
        for (const ch of this.children) ch.findAll(predicate, out);
        return out;
    }

    addEventListener(type, fn) {
        if (!this.listeners.has(type)) this.listeners.set(type, []);
        this.listeners.get(type).push(fn);
    }

    removeEventListener(type, fn) {
        const list = this.listeners.get(type);
        if (!list) return;
        const idx = list.indexOf(fn);
        if (idx >= 0) list.splice(idx, 1);
    }

    async dispatchEvent(type, evt = {}) {
        const list = [...(this.listeners.get(type) || [])];
        const eventObj = { type, target: this, currentTarget: this, preventDefault() {}, ...evt };
        for (const fn of list) {
            await fn(eventObj);
        }
    }
}

function createMockUiDom() {
    const doc = {
        body: null,
        createElement(tag) {
            return new MockDomElement(tag, doc);
        },
        getElementById(id) {
            return doc.body ? doc.body.findById(id) : null;
        },
    };
    doc.body = new MockDomElement('body', doc, 'mock_body');
    const container = new MockDomElement('div', doc, 'st_sb_local_ext_filter_root');
    doc.body.appendChild(container);
    return { doc, container };
}

test('V14.2-2 invariants: workspace registration, line budgets, standalone isolation & drawer-ui wiring', () => {
    assert.equal(ST_SPEEDBOOST_FILES.includes('local-ext-filter.js'), true);

    const indexLines = fs.readFileSync(path.join(REPO_ROOT, 'extensions/ST-SpeedBoost/index.js'), 'utf8').split(/\r?\n/).length;
    assert.ok(indexLines < 650, `extensions/ST-SpeedBoost/index.js must stay < 650 lines, got ${indexLines}`);

    const patcherLines = fs.readFileSync(path.join(REPO_ROOT, 'modules/patcher.mjs'), 'utf8').split(/\r?\n/).length;
    assert.ok(patcherLines < 600, `modules/patcher.mjs must stay < 600 lines, got ${patcherLines}`);

    const modPath = path.join(REPO_ROOT, 'extensions/ST-SpeedBoost/local-ext-filter.js');
    const modSrc = fs.readFileSync(modPath, 'utf8');
    assert.ok(modSrc.includes('// @ts-check'));
    assert.ok(modSrc.includes('PolyForm Strict License 1.0.0'));
    assert.equal(/from\s+['"][^'"]*(?:modules\/|shared-constants\.mjs)/.test(modSrc), false);
    assert.equal(/saveSettingsDebounced|disabledExtensions|power_user/.test(modSrc), false);

    const drawerSrc = fs.readFileSync(path.join(REPO_ROOT, 'extensions/ST-SpeedBoost/drawer-ui.js'), 'utf8');
    assert.ok(drawerSrc.includes("from './local-ext-filter.js'"));
    assert.ok(drawerSrc.includes('mountLocalExtFilterPanel'));
    assert.ok(drawerSrc.includes('st_sb_local_ext_filter_root'));
});

test('V14.2-2 storage & catalog: safe localStorage round-trip and multi-source catalog loading with skipped merge', async () => {
    const uiMod = await import('../extensions/ST-SpeedBoost/local-ext-filter.js');

    assert.equal(uiMod.LOCAL_EXT_FILTER_STORAGE_KEY, 'st_sb_local_ext_filter_v1');
    assert.deepEqual([...uiMod.PROTECTED_CORE_EXT_SLUGS], [...PROTECTED_CORE_EXT_SLUGS]);
    assert.equal(uiMod.normalizeExtensionSlug('third-party/ST-SpeedBoost'), 'st-speedboost');

    assert.deepEqual(uiMod.readLocalExtFilterConfig(null), {
        version: 1,
        preset: 'off',
        disabled: [],
        updatedAt: 0,
    });
    assert.deepEqual(uiMod.readLocalExtFilterConfig(createMemoryStorage({ st_sb_local_ext_filter_v1: '{bad' })), {
        version: 1,
        preset: 'off',
        disabled: [],
        updatedAt: 0,
    });

    const throwingStore = {
        getItem() { throw new Error('blocked'); },
        setItem() { throw new Error('QuotaExceededError'); },
    };
    assert.equal(uiMod.readLocalExtFilterConfig(throwingStore).preset, 'off');
    assert.equal(uiMod.writeLocalExtFilterConfig({ version: 1, preset: 'mobile_slim', disabled: [], updatedAt: 100 }, throwingStore), false);

    const mem = createMemoryStorage();
    assert.equal(
        uiMod.writeLocalExtFilterConfig({ version: 1, preset: 'custom', disabled: ['third-party/neon-theme', 'third-party/ST-SpeedBoost'], updatedAt: 12345 }, mem),
        true,
    );
    assert.deepEqual(uiMod.readLocalExtFilterConfig(mem), {
        version: 1,
        preset: 'custom',
        disabled: ['third-party/neon-theme'],
        updatedAt: 12345,
    });

    await withGlobalRestore(async () => {
        globalThis.__ST_LOCAL_EXT_SKIPPED__ = [
            { name: 'third-party/skipped-theme', displayName: 'Skipped Theme', reason: 'mobile_slim', hasInterceptor: false },
        ];
        const fetchedUrls = [];
        const catalog = await uiMod.loadExtensionCatalog({
            fetchImpl: async (url) => {
                fetchedUrls.push(url);
                return {
                    ok: true,
                    async json() {
                        return {
                            ok: true,
                            manifests: {
                                regex: { display_name: 'Regex' },
                                'third-party/ST-SpeedBoost': { display_name: 'ST-SpeedBoost' },
                                'third-party/card-hook': { display_name: 'Card Hook', generate_interceptor: 'runHook' },
                            },
                        };
                    },
                };
            },
        });
        assert.deepEqual(fetchedUrls, ['/api/plugins/st-lagfix-server/extensions-bundle']);
        const byName = new Map(catalog.map((e) => [e.name, e]));
        assert.equal(byName.get('regex').isBuiltIn, true);
        assert.equal(byName.get('regex').isCoreProtected, true);
        assert.equal(byName.get('third-party/ST-SpeedBoost').isCoreProtected, true);
        assert.equal(byName.get('third-party/card-hook').hasInterceptor, true);
        assert.equal(byName.get('third-party/skipped-theme').displayName, 'Skipped Theme');
    });
});

test('V14.2-2 UI isolation, protection warnings, ST-SpeedBoost lock & XSS-safe textContent rendering', async () => {
    const uiMod = await import('../extensions/ST-SpeedBoost/local-ext-filter.js');

    await withGlobalRestore(async () => {
        const prevSave = globalThis.saveSettingsDebounced;
        const prevSt = globalThis.SillyTavern;
        let saveCalls = 0;
        const sharedDisabled = ['third-party/already-pc-disabled'];
        globalThis.saveSettingsDebounced = () => { saveCalls += 1; };
        globalThis.SillyTavern = {
            getContext: () => ({
                extensionSettings: { disabledExtensions: sharedDisabled },
                saveSettingsDebounced: () => { saveCalls += 1; },
            }),
        };

        try {
            delete globalThis.__ST_V8_EXT_LOADER_FILTER_ACTIVE__;
            globalThis.__ST_LOCAL_EXT_SKIPPED__ = [];

            const storage = createMemoryStorage();
            const { doc, container } = createMockUiDom();
            const manifests = {
                regex: { display_name: 'Regex' },
                'third-party/ST-SpeedBoost': { display_name: 'ST-SpeedBoost' },
                'third-party/JS-Slash-Runner': { display_name: 'JS-Slash-Runner' },
                'third-party/card-interceptor': { display_name: 'Card Interceptor', generate_interceptor: 'hookFn' },
                'third-party/evil-theme': { display_name: '<img src=x onerror=alert(1)>' },
            };

            const confirmCalls = [];
            let confirmAnswer = false;
            const handle = uiMod.mountLocalExtFilterPanel(container, {
                doc,
                storage,
                manifests,
                confirmFn: (msg) => {
                    confirmCalls.push(msg);
                    return confirmAnswer;
                },
            });

            assert.ok(doc.getElementById('st_sb_local_ext_loader_warn'), 'Missing loader active flag must render warning banner');

            const reloadBanner = doc.getElementById('st_sb_local_ext_reload_banner');
            assert.ok(reloadBanner);
            assert.equal(reloadBanner.style.display, 'none');

            const checkboxes = container.findAll((el) => el.tagName === 'INPUT' && el.type === 'checkbox');
            const bySlug = new Map(checkboxes.map((cb) => [cb.getAttribute('data-ext-slug'), cb]));
            assert.equal(bySlug.has('regex'), false, 'Built-in extensions must not appear as toggleable checkboxes');

            const sbCb = bySlug.get('st-speedboost');
            assert.ok(sbCb);
            assert.equal(sbCb.checked, true);
            assert.equal(sbCb.disabled, true);

            const evilSpanText = container.textContent;
            assert.ok(evilSpanText.includes('<img src=x onerror=alert(1)>'));
            const injectedImgs = container.findAll((el) => el.tagName === 'IMG');
            assert.equal(injectedImgs.length, 0, 'Untrusted display_name must never create raw DOM elements');
            const rawHtmlNodes = container.findAll((el) => typeof el._innerHTML === 'string' && el._innerHTML.includes('<img'));
            assert.equal(rawHtmlNodes.length, 0, 'Untrusted display_name must never be interpolated into innerHTML');

            const slimBtn = doc.getElementById('st_sb_local_ext_slim_btn');
            assert.ok(slimBtn);
            await slimBtn.dispatchEvent('click');

            assert.equal(saveCalls, 0);
            assert.deepEqual(sharedDisabled, ['third-party/already-pc-disabled']);
            assert.equal(uiMod.readLocalExtFilterConfig(storage).preset, 'mobile_slim');
            assert.notEqual(reloadBanner.style.display, 'none');

            const resetBtn = doc.getElementById('st_sb_local_ext_reset_btn');
            assert.ok(resetBtn);
            await resetBtn.dispatchEvent('click');
            assert.equal(uiMod.readLocalExtFilterConfig(storage).preset, 'off');
            assert.equal(reloadBanner.style.display, 'none');

            const hookCb = bySlug.get('card-interceptor');
            assert.ok(hookCb);
            confirmAnswer = false;
            hookCb.checked = false;
            await hookCb.dispatchEvent('change');
            assert.equal(confirmCalls.length, 1);
            assert.equal(hookCb.checked, true, 'Canceling confirmFn must revert interceptor checkbox');
            assert.equal(uiMod.readLocalExtFilterConfig(storage).preset, 'off');

            confirmAnswer = true;
            hookCb.checked = false;
            await hookCb.dispatchEvent('change');
            assert.equal(confirmCalls.length, 2);
            assert.equal(hookCb.checked, false);
            const customCfg = uiMod.readLocalExtFilterConfig(storage);
            assert.equal(customCfg.preset, 'custom');
            assert.deepEqual(customCfg.disabled, ['third-party/card-interceptor']);
            assert.notEqual(reloadBanner.style.display, 'none');
            assert.equal(saveCalls, 0);
            assert.deepEqual(sharedDisabled, ['third-party/already-pc-disabled']);

            globalThis.__ST_V8_EXT_LOADER_FILTER_ACTIVE__ = true;
            uiMod.mountLocalExtFilterPanel(container, { doc, storage, manifests });
            assert.equal(doc.getElementById('st_sb_local_ext_loader_warn').style.display, 'none');
            assert.equal(container.findAll((el) => el.id === 'st_sb_local_ext_slim_btn').length, 1, 'Remounting must be idempotent');

            handle.destroy();
        } finally {
            if (prevSave === undefined) delete globalThis.saveSettingsDebounced;
            else globalThis.saveSettingsDebounced = prevSave;
            if (prevSt === undefined) delete globalThis.SillyTavern;
            else globalThis.SillyTavern = prevSt;
        }
    });
});

test('V14.2-2 catalog fallback & array guard: 404 on /extensions-bundle falls back to /api/extensions/st-v8-manifests and ignores array metadata', async () => {
    const uiMod = await import('../extensions/ST-SpeedBoost/local-ext-filter.js');

    await withGlobalRestore(async () => {
        const prevAvail = globalThis.__ST_V10_PLUGIN_AVAIL__;
        try {
            delete globalThis.__ST_V10_PLUGIN_AVAIL__;
            globalThis.__ST_LOCAL_EXT_SKIPPED__ = [];

            const fetched404 = [];
            const catalogFallback = await uiMod.loadExtensionCatalog({
                fetchImpl: async (url) => {
                    fetched404.push(url);
                    if (url === '/api/plugins/st-lagfix-server/extensions-bundle') {
                        return { ok: false, status: 404, async json() { return {}; } };
                    }
                    return {
                        ok: true,
                        status: 200,
                        async json() {
                            return {
                                ok: true,
                                extensions: ['regex', 'third-party/my-ext'],
                                manifests: {
                                    regex: { display_name: 'Regex' },
                                    'third-party/my-ext': { display_name: 'My Ext' },
                                },
                            };
                        },
                    };
                },
            });
            assert.deepEqual(fetched404, [
                '/api/plugins/st-lagfix-server/extensions-bundle',
                '/api/extensions/st-v8-manifests',
            ]);
            assert.deepEqual(
                catalogFallback.map((e) => e.name),
                ['regex', 'third-party/my-ext'],
            );

            globalThis.__ST_V10_PLUGIN_AVAIL__ = false;
            const fetchedSkippedPlugin = [];
            const catalogDirectFallback = await uiMod.loadExtensionCatalog({
                fetchImpl: async (url) => {
                    fetchedSkippedPlugin.push(url);
                    return {
                        ok: true,
                        status: 200,
                        async json() {
                            return {
                                ok: true,
                                manifests: {
                                    'third-party/direct-ext': { display_name: 'Direct Ext' },
                                },
                            };
                        },
                    };
                },
            });
            assert.deepEqual(fetchedSkippedPlugin, ['/api/extensions/st-v8-manifests']);
            assert.deepEqual(catalogDirectFallback.map((e) => e.name), ['third-party/direct-ext']);

            delete globalThis.__ST_V10_PLUGIN_AVAIL__;
            const bogusCatalog = await uiMod.loadExtensionCatalog({
                fetchImpl: async () => ({
                    ok: true,
                    status: 200,
                    async json() {
                        return { ok: true, extensions: ['foo'] };
                    },
                }),
            });
            assert.deepEqual(bogusCatalog, []);
        } finally {
            if (prevAvail === undefined) delete globalThis.__ST_V10_PLUGIN_AVAIL__;
            else globalThis.__ST_V10_PLUGIN_AVAIL__ = prevAvail;
        }
    });
});

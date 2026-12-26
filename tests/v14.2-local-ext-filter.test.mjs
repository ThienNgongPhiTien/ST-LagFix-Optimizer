// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
import test from 'node:test';
import assert from 'node:assert/strict';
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

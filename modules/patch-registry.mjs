// @ts-check
import { CORE_PATCH_SIDECARS } from './core-patch-specs.mjs';
import { CORE_PATCH_UNITS } from './patch-units.mjs';
import { ST_SPEEDBOOST_FILES } from './st-workspace.mjs';

function sidecarsFor(id, explicit = []) {
    if (CORE_PATCH_SIDECARS[id]) return CORE_PATCH_SIDECARS[id].map(([tpl]) => tpl);
    return explicit;
}

/**
 * @typedef {object} PatchDescriptor
 * @property {string} id
 * @property {'settings'|'config'|'png_chars'|'worldinfo'|'chats_tokens'|'frontend_server'|'waves'|'maintenance'} group
 * @property {'core'|'optional'} category
 * @property {string} title
 * @property {string[]} targets
 * @property {string[]} dependsOn
 * @property {string[]} sidecars
 * @property {'safe'|'optional'|'core'|'critical_safety'|'locked_safe'} safetyTier
 */

/** @type {PatchDescriptor[]} */
export const PATCH_REGISTRY = [
    {
        id: 'cot_redos_fix',
        group: 'settings',
        category: 'core',
        title: 'Vá lỗi treo CoT ReDoS trên script TavernHelper',
        targets: ['data/<user>/settings.json', 'data/<user>/characters/*', 'data/<user>/worlds/*'],
        dependsOn: [],
        sidecars: [],
        safetyTier: 'safe',
    },
    {
        id: 'settings_dead_cache',
        group: 'settings',
        category: 'core',
        title: 'Dọn cache bản đồ biến chết trong settings.json',
        targets: ['data/<user>/settings.json'],
        dependsOn: [],
        sidecars: [],
        safetyTier: 'safe',
    },
    {
        id: 'opt_render_depth',
        group: 'settings',
        category: 'core',
        title: 'Giới hạn số tầng render TavernHelper',
        targets: ['data/<user>/settings.json'],
        dependsOn: [],
        sidecars: [],
        safetyTier: 'safe',
    },
    {
        id: 'opt_mobile_ui_lite',
        group: 'settings',
        category: 'core',
        title: 'Bật giao diện nhẹ (giảm hiệu ứng làm mờ / giới hạn tin hiển thị)',
        targets: ['data/<user>/settings.json'],
        dependsOn: [],
        sidecars: [],
        safetyTier: 'safe',
    },
    {
        id: 'opt_disable_pipeline_profiler',
        group: 'settings',
        category: 'optional',
        title: 'Tắt ST-Pipeline-Profiler trong settings.json',
        targets: ['data/<user>/settings.json'],
        dependsOn: [],
        sidecars: [],
        safetyTier: 'optional',
    },
    {
        id: 'preset_mqzn_cleanup',
        group: 'settings',
        category: 'core',
        title: 'Dọn dữ liệu TMN rác dư thừa khỏi OpenAI Preset',
        targets: ['data/<user>/OpenAI Settings/*'],
        dependsOn: [],
        sidecars: [],
        safetyTier: 'safe',
    },
    {
        id: 'duplicate_extensions',
        group: 'settings',
        category: 'optional',
        title: 'Xử lý extension trùng lặp',
        targets: ['public/scripts/extensions/third-party/*'],
        dependsOn: [],
        sidecars: [],
        safetyTier: 'optional',
    },
    {
        id: 'duplicate_card_scripts',
        group: 'settings',
        category: 'optional',
        title: 'Tắt script thẻ nhân vật trùng lặp',
        targets: ['data/<user>/settings.json'],
        dependsOn: [],
        sidecars: [],
        safetyTier: 'optional',
    },
    {
        id: 'config_cache_backups',
        group: 'config',
        category: 'core',
        title: 'Tối ưu RAM Cache trong config.yaml (giữ nguyên 100% hạn mức Backup)',
        targets: ['config.yaml'],
        dependsOn: [],
        sidecars: [],
        safetyTier: 'safe',
    },
    {
        id: 'create_start_fast',
        group: 'config',
        category: 'core',
        title: 'Tạo/nâng cấp file chạy nhanh Node.js (UV_THREADPOOL + Trần RAM)',
        targets: ['Start-Fast-Node.bat', 'start-fast.sh', 'Start-Fast-Node.command'],
        dependsOn: [],
        sidecars: [],
        safetyTier: 'safe',
    },
    {
        id: 'opt_create_start_bun',
        group: 'config',
        category: 'optional',
        title: 'Tạo/nâng cấp file chạy bằng Bun',
        targets: ['Start-Bun.bat', 'start-bun.sh', 'Start-Bun.command'],
        dependsOn: [],
        sidecars: [],
        safetyTier: 'optional',
    },
    {
        id: 'opt_mobile_boost_ext',
        group: 'config',
        category: 'core',
        title: 'Cài/nâng cấp extension ST-SpeedBoost & LagLog',
        targets: ['public/scripts/extensions/third-party/ST-SpeedBoost/*'],
        dependsOn: [],
        sidecars: ST_SPEEDBOOST_FILES.map((f) => `extensions/ST-SpeedBoost/${f}`),
        safetyTier: 'safe',
    },
    {
        id: 'patch_png_simd',
        group: 'png_chars',
        category: 'core',
        title: 'Tăng tốc đọc/ghi PNG bằng Buffer zero-copy & SIMD CRC32',
        targets: ['src/png/encode.js', 'src/character-card-parser.js'],
        dependsOn: [],
        sidecars: sidecarsFor('patch_png_simd'),
        safetyTier: 'core',
    },
    {
        id: 'patch_worldinfo_perf',
        group: 'worldinfo',
        category: 'core',
        title: 'Tối ưu World Info toàn diện (Aho-Corasick + Virtual List + Delta Save)',
        targets: ['public/scripts/world-info.js', 'src/endpoints/worldinfo.js'],
        dependsOn: [],
        sidecars: sidecarsFor('patch_worldinfo_perf'),
        safetyTier: 'core',
    },
    {
        id: 'patch_quickreply_list',
        group: 'png_chars',
        category: 'core',
        title: 'Tách API /api/quick-replies/st-list tránh tải lặp settings',
        targets: ['src/endpoints/quick-replies.js', 'public/scripts/extensions/quick-reply/index.js'],
        dependsOn: [],
        sidecars: [],
        safetyTier: 'core',
    },
    {
        id: 'patch_characters_cache',
        group: 'png_chars',
        category: 'core',
        title: 'Sửa rò rỉ DiskCache & bật ShallowCache danh sách nhân vật',
        targets: ['src/endpoints/characters.js'],
        dependsOn: [],
        sidecars: [],
        safetyTier: 'core',
    },
    {
        id: 'patch_png_workers',
        group: 'png_chars',
        category: 'core',
        title: 'Đọc đa nhân thật (node:worker_threads) cho thẻ PNG chưa cache',
        targets: ['src/png/card-worker.js', 'src/endpoints/characters.js'],
        dependsOn: ['patch_characters_cache'],
        sidecars: sidecarsFor('patch_png_workers'),
        safetyTier: 'core',
    },
    {
        id: 'patch_chats_buffer',
        group: 'chats_tokens',
        category: 'core',
        title: 'Lá chắn Chống Mất Save & Nạp chat Streaming lossless',
        targets: ['src/endpoints/chats.js', 'public/script.js'],
        dependsOn: [],
        sidecars: [],
        safetyTier: 'critical_safety',
    },
    {
        id: 'patch_tokenizer_cache',
        group: 'chats_tokens',
        category: 'core',
        title: 'Cache LRU SHA-256 + Gộp request + Cache đoạn cho Đếm Token',
        targets: ['src/endpoints/tokenizers.js'],
        dependsOn: [],
        sidecars: [],
        safetyTier: 'core',
    },
    {
        id: 'patch_ram_caches',
        group: 'chats_tokens',
        category: 'core',
        title: 'RAM Cache Server tự co giãn (Worldbook, Preset, Thumbnail)',
        targets: ['src/endpoints/worldinfo.js', 'src/endpoints/settings.js', 'src/endpoints/thumbnails.js', 'public/script.js'],
        dependsOn: ['patch_worldinfo_perf'],
        sidecars: [],
        safetyTier: 'core',
    },
    {
        id: 'patch_openai_presets_lazy',
        group: 'chats_tokens',
        category: 'core',
        title: 'Tải lười OpenAI Presets khi mở ST',
        targets: ['src/endpoints/presets.js', 'src/endpoints/settings.js', 'public/script.js', 'public/scripts/openai.js'],
        dependsOn: ['patch_ram_caches'],
        sidecars: [],
        safetyTier: 'core',
    },
    {
        id: 'patch_macros2_perf',
        group: 'chats_tokens',
        category: 'core',
        title: 'Tăng tốc Macros 2.0 O(N) & Cache LRU CST',
        targets: [
            'public/scripts/macros/engine/MacroEngine.js',
            'public/scripts/macros/engine/MacroLexer.js',
            'public/scripts/macros/engine/MacroParser.js',
        ],
        dependsOn: [],
        sidecars: [],
        safetyTier: 'core',
    },
    {
        id: 'patch_frontend_render_perf',
        group: 'frontend_server',
        category: 'core',
        title: 'Tăng tốc Full-UI 60/120Hz Render, Drawer, Regex & Stream',
        targets: [
            'public/script.js',
            'public/scripts/PromptManager.js',
            'public/scripts/extensions.js',
            'public/scripts/keyboard.js',
            'public/scripts/extensions/regex/engine.js',
            'public/scripts/extensions/regex/index.js',
            'public/scripts/extensions/expressions/index.js',
            'public/scripts/extensions/stable-diffusion/index.js',
            'public/scripts/util/showdown-patch.js',
            'public/scripts/util/StructuredCloneMap.js',
            'public/scripts/st-context.js',
            'public/scripts/backgrounds.js',
            'public/scripts/templates.js',
            'public/scripts/request-compression.js',
            'public/scripts/a11y.js',
            'public/scripts/chats.js',
            'public/scripts/dom-handlers.js',
            'public/scripts/utils.js',
            'public/scripts/RossAscends-mods.js',
        ],
        dependsOn: ['patch_chats_buffer'],
        sidecars: sidecarsFor('patch_frontend_render_perf'),
        safetyTier: 'core',
    },
    {
        id: 'patch_server_misc',
        group: 'frontend_server',
        category: 'core',
        title: 'Tắt gzip localhost, bật Zstd LAN, Buffer.equals & Zero-Spawn Git',
        targets: [
            'src/server-main.js',
            'src/util.js',
            'src/middleware/webpack-serve.js',
            'src/endpoints/assets.js',
            'src/endpoints/sprites.js',
            'src/endpoints/extensions.js',
            'src/endpoints/stats.js',
            'src/users.js',
        ],
        dependsOn: [],
        sidecars: [],
        safetyTier: 'core',
    },
    {
        id: 'patch_ext_fetch_hooks',
        group: 'frontend_server',
        category: 'core',
        title: 'Hoàn nguyên extension bên thứ ba để Git Update bình thường',
        targets: [
            'public/scripts/extensions/third-party/PrefillCompatFix/*',
            'public/scripts/extensions/third-party/RecentRequestLog/*',
            'public/scripts/extensions/third-party/st-chatu8/*',
            'public/scripts/extensions/third-party/st-chatu8-dna/*',
        ],
        dependsOn: [],
        sidecars: [],
        safetyTier: 'safe',
    },
    {
        id: 'patch_sqlite_index',
        group: 'frontend_server',
        category: 'core',
        title: 'Index SQLite L2 (node:sqlite / bun:sqlite) + FTS5 + Lá chắn Save',
        targets: ['src/st-sqlite-store.js', 'src/endpoints/chats.js', 'src/endpoints/worldinfo.js', 'src/endpoints/tokenizers.js', 'src/endpoints/characters.js', 'src/endpoints/settings.js'],
        dependsOn: ['patch_chats_buffer', 'patch_tokenizer_cache', 'patch_ram_caches'],
        sidecars: sidecarsFor('patch_sqlite_index'),
        safetyTier: 'critical_safety',
    },
    {
        id: 'patch_v8_wave1_pipeline',
        group: 'waves',
        category: 'core',
        title: 'v8.0.0 Đợt 1: World Info LRU + Gom lô Token + AI Stream O(T)',
        targets: ['public/scripts/world-info.js', 'src/endpoints/tokenizers.js', 'public/scripts/tokenizers.js', 'public/script.js'],
        dependsOn: ['patch_worldinfo_perf', 'patch_tokenizer_cache', 'patch_chats_buffer', 'patch_frontend_render_perf', 'patch_sqlite_index'],
        sidecars: sidecarsFor('patch_v8_wave1_pipeline'),
        safetyTier: 'core',
    },
    {
        id: 'patch_v8_wave2_storage',
        group: 'waves',
        category: 'core',
        title: 'v8.0.0 Đợt 2: Delta-Save (tắt mặc định) + Settings Delta-Patch',
        targets: ['src/endpoints/chats.js', 'public/script.js', 'src/endpoints/settings.js'],
        dependsOn: ['patch_chats_buffer', 'patch_ram_caches', 'patch_v8_wave1_pipeline'],
        sidecars: sidecarsFor('patch_v8_wave2_storage'),
        safetyTier: 'critical_safety',
    },
    {
        id: 'patch_v8_wave3_boot_ui',
        group: 'waves',
        category: 'core',
        title: 'v8.0.0 Đợt 3: Boot Song Song + WI UI O(N) + Blob LRU + HTTP RAM Cache',
        targets: ['src/server-main.js', 'src/endpoints/extensions.js', 'public/scripts/extensions.js', 'public/scripts/filters.js', 'public/scripts/world-info.js', 'public/script.js'],
        dependsOn: ['patch_server_misc', 'patch_worldinfo_perf', 'patch_frontend_render_perf', 'patch_v8_wave1_pipeline', 'patch_v8_wave2_storage'],
        sidecars: sidecarsFor('patch_v8_wave3_boot_ui'),
        safetyTier: 'core',
    },
    {
        id: 'patch_v8_wave4_final',
        group: 'waves',
        category: 'core',
        title: 'v8.0.0 Đợt 4: DAG Ext + SW + Cách ly DOM + Event Lanes + Intern + Prewarm',
        targets: ['public/scripts/extensions.js', 'public/scripts/events.js', 'public/scripts/world-info.js', 'src/endpoints/chats.js', 'public/script.js'],
        dependsOn: ['patch_v8_wave3_boot_ui', 'patch_v8_wave2_storage'],
        sidecars: sidecarsFor('patch_v8_wave4_final'),
        safetyTier: 'core',
    },
    {
        id: 'patch_v9_wave1_foundation',
        group: 'waves',
        category: 'core',
        title: 'v9.0.0 Đợt 9.1: 0-Layout + Tường lửa TMN + Cache CDN + Switch Guard + HUD',
        targets: ['src/endpoints/chats.js', 'src/server-main.js', 'public/script.js'],
        dependsOn: ['patch_v8_wave4_final', 'opt_mobile_boost_ext'],
        sidecars: sidecarsFor('patch_v9_wave1_foundation'),
        safetyTier: 'critical_safety',
    },
    {
        id: 'patch_v9_wave2_boot_dom',
        group: 'waves',
        category: 'core',
        title: 'v9.0.0 Đợt 9.2: Iframe Stagger + WI Pager + Lazy DOM + Selection Guard',
        targets: ['src/endpoints/worldinfo.js', 'public/scripts/world-info.js', 'public/script.js'],
        dependsOn: ['patch_v9_wave1_foundation', 'patch_sqlite_index'],
        sidecars: sidecarsFor('patch_v9_wave2_boot_dom'),
        safetyTier: 'core',
    },
    {
        id: 'patch_v9_wave3_final',
        group: 'waves',
        category: 'core',
        title: 'v9.0.0 Đợt 9.3: A1-v9 Settings + Virtual CharList + Prewarm Zstd + Prompt Memo + CompileCache + Preset Mirror',
        targets: ['server.js', 'src/endpoints/chats.js', 'src/endpoints/presets.js', 'public/script.js', 'public/scripts/openai.js'],
        dependsOn: ['patch_v9_wave2_boot_dom', 'patch_openai_presets_lazy'],
        sidecars: sidecarsFor('patch_v9_wave3_final'),
        safetyTier: 'core',
    },
    {
        id: 'patch_v10_server_plugin',
        group: 'waves',
        category: 'core',
        title: 'v10.0.0 Plugin Server 0-Xung-Đột + Cầu Nối Đo Thực Tế (HUD Telemetry)',
        targets: ['plugins/st-lagfix-server/index.mjs', 'config.yaml'],
        dependsOn: ['patch_v9_wave3_final'],
        sidecars: sidecarsFor('patch_v10_server_plugin'),
        safetyTier: 'safe',
    },
    {
        id: 'patch_v14_lazy_routers',
        group: 'frontend_server',
        category: 'core',
        title: 'v14.0.0 Nạp lười (lazy mount) 13 router lạnh trong server-startup.js',
        targets: ['src/server-startup.js'],
        dependsOn: [],
        sidecars: [],
        safetyTier: 'safe',
    },
    {
        id: 'opt_clear_char_cache',
        group: 'maintenance',
        category: 'optional',
        title: 'Dọn file cache thẻ thừa trong cache/',
        targets: ['cache/*'],
        dependsOn: [],
        sidecars: [],
        safetyTier: 'optional',
    },
    {
        id: 'opt_prune_backups',
        group: 'maintenance',
        category: 'optional',
        title: 'Bảo vệ 100% thư mục backups/ (đã khóa xóa)',
        targets: [],
        dependsOn: [],
        sidecars: [],
        safetyTier: 'locked_safe',
    },
];

export const PATCH_REGISTRY_MAP = new Map(PATCH_REGISTRY.map(d => [d.id, d]));

export const PATCH_INSPECTOR_STATUS_KEY = Object.freeze({
    ...Object.fromEntries(CORE_PATCH_UNITS.map((u) => [u.id, u.statusKey])),
    opt_mobile_boost_ext: 'mobileBoostStatus',
    create_start_fast: 'startFastStatus',
});

export const CORE_CLEAN_REINSTALL_IDS = resolvePatchOrder([
    'create_start_fast',
    'opt_mobile_boost_ext',
    'patch_png_simd',
    'patch_worldinfo_perf',
    'patch_quickreply_list',
    'patch_characters_cache',
    'patch_png_workers',
    'patch_chats_buffer',
    'patch_tokenizer_cache',
    'patch_ram_caches',
    'patch_openai_presets_lazy',
    'patch_macros2_perf',
    'patch_frontend_render_perf',
    'patch_server_misc',
    'patch_sqlite_index',
    'patch_v8_wave1_pipeline',
    'patch_v8_wave2_storage',
    'patch_v8_wave3_boot_ui',
    'patch_v8_wave4_final',
    'patch_v9_wave1_foundation',
    'patch_v9_wave2_boot_dom',
    'patch_v9_wave3_final',
    'patch_v10_server_plugin',
    'patch_v14_lazy_routers',
]);

export function getPatchDescriptor(id) {
    return PATCH_REGISTRY_MAP.get(id) || null;
}

/**
 * Topologically orders selected patch IDs respecting `dependsOn` links.
 * @param {string[]} [selectedIds]
 * @returns {string[]}
 */
export function resolvePatchOrder(selectedIds = []) {
    const inputList = Array.isArray(selectedIds) ? [...selectedIds] : [];
    const selectedSet = new Set(inputList);
    const ordered = [];
    const visited = new Set();
    const visiting = new Set();

    const visit = (id) => {
        if (visited.has(id)) return;
        if (visiting.has(id)) return;
        visiting.add(id);
        const desc = PATCH_REGISTRY_MAP.get(id);
        if (desc && Array.isArray(desc.dependsOn)) {
            for (const dep of desc.dependsOn) {
                if (selectedSet.has(dep) && !visited.has(dep)) {
                    visit(dep);
                }
            }
        }
        visiting.delete(id);
        visited.add(id);
        ordered.push(id);
    };

    for (const id of inputList) {
        visit(id);
    }
    return ordered;
}

/**
 * @param {string[]} [selectedIds]
 * @param {Map<string, string> | null} [statusById]
 * @returns {string[]}
 */
export function findMissingDependencies(selectedIds = [], statusById = null) {
    const requested = Array.isArray(selectedIds) ? selectedIds : [];
    const selectedSet = new Set(requested);
    const missing = [];
    const visited = new Set();

    const visit = (id) => {
        if (visited.has(id)) return;
        visited.add(id);
        const desc = PATCH_REGISTRY_MAP.get(id);
        if (!desc || !Array.isArray(desc.dependsOn)) return;
        for (const dep of desc.dependsOn) {
            if (!PATCH_REGISTRY_MAP.has(dep)) continue;
            const depStatus = statusById ? statusById.get(dep) : null;
            const isSatisfied = depStatus === 'already_applied' || depStatus === 'not_applicable';
            if (selectedSet.has(dep)) {
                visit(dep);
            } else if (!isSatisfied) {
                visit(dep);
                if (!missing.includes(dep)) missing.push(dep);
            }
        }
    };

    for (const id of requested) {
        visit(id);
    }
    return missing;
}

/**
 * @param {string[]} [selectedIds]
 * @param {Map<string, string> | null} [statusById]
 * @returns {string[]}
 */
export function expandPatchDependencies(selectedIds = [], statusById = null) {
    const requested = Array.isArray(selectedIds) ? [...selectedIds] : [];
    const missing = findMissingDependencies(requested, statusById);
    return resolvePatchOrder([...new Set([...requested, ...missing])]);
}

/**
 * Collects unique concrete relative file paths touched by the selected patch IDs.
 * @param {string[]} [selectedIds]
 * @param {string} [userHandle]
 * @returns {string[]}
 */
export function collectTargetFiles(selectedIds = [], userHandle = 'default-user') {
    const files = new Set([
        'server.js',
        'package.json',
        'config.yaml',
        `data/${userHandle}/settings.json`,
        'public/index.html',
        'public/st-v8-sw.js',
        'src/endpoints/search.js',
    ]);

    for (const desc of PATCH_REGISTRY) {
        if (desc.group === 'config' || desc.group === 'maintenance') continue;
        for (const t of desc.targets || []) {
            if (!t || t.includes('*') || t.startsWith('data/') || t.startsWith('plugins/')) continue;
            files.add(t);
        }
    }

    for (const id of selectedIds) {
        const desc = PATCH_REGISTRY_MAP.get(id);
        if (!desc) continue;
        for (const t of desc.targets || []) {
            if (!t || t.includes('*')) continue;
            files.add(t.replace('<user>', userHandle));
        }
    }
    return [...files];
}

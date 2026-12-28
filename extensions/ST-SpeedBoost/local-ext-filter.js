// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */

export const LOCAL_EXT_FILTER_STORAGE_KEY = 'st_sb_local_ext_filter_v1';

export const PROTECTED_CORE_EXT_SLUGS = new Set([
    'st-speedboost',
    'js-slash-runner',
    'tavernhelper',
    'st-prompt-template',
    'littlewhitebox',
    'st-memory-database',
    'st-memory-enhancement',
    'prefillcompatfix',
    'sillytavern-custommodels',
]);

const EXT_BUNDLE_URL = '/api/plugins/st-lagfix-server/extensions-bundle';
const EXT_MANIFESTS_FALLBACK_URL = '/api/extensions/st-v8-manifests';

/**
 * @typedef {{ version: 1, preset: 'off' | 'mobile_slim' | 'custom', disabled: string[], updatedAt: number }} LocalExtFilterConfig
 * @typedef {{
 *   name: string,
 *   slug: string,
 *   displayName: string,
 *   isBuiltIn: boolean,
 *   isCoreProtected: boolean,
 *   hasInterceptor: boolean,
 *   dependencies: string[],
 * }} CatalogExtensionEntry
 */

/** @type {WeakMap<object, () => void>} */
const mountedCleanupMap = new WeakMap();

/**
 * @param {unknown} name
 * @returns {string}
 */
export function normalizeExtensionSlug(name) {
    const trimmed = (name == null ? '' : String(name)).trim().toLowerCase();
    return trimmed.startsWith('third-party/') ? trimmed.slice('third-party/'.length).trim() : trimmed;
}

/**
 * @param {unknown} name
 * @returns {boolean}
 */
function isBuiltInName(name) {
    const trimmed = (name == null ? '' : String(name)).trim().toLowerCase();
    return trimmed.length > 0 && !trimmed.startsWith('third-party/');
}

/**
 * @param {unknown} rawList
 * @returns {string[]}
 */
function sanitizeDisabledList(rawList) {
    if (!Array.isArray(rawList)) return [];
    /** @type {string[]} */
    const out = [];
    /** @type {Set<string>} */
    const seen = new Set();
    for (const item of rawList) {
        if (typeof item !== 'string') continue;
        const trimmed = item.trim();
        if (!trimmed) continue;
        const slug = normalizeExtensionSlug(trimmed);
        if (!slug || slug === 'st-speedboost' || isBuiltInName(trimmed)) continue;
        const key = trimmed.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(trimmed);
    }
    return out;
}

/**
 * @returns {LocalExtFilterConfig}
 */
function defaultConfig() {
    return { version: 1, preset: 'off', disabled: [], updatedAt: 0 };
}

/**
 * @param {Pick<Storage, 'getItem'> | null | undefined} [storage]
 * @returns {LocalExtFilterConfig}
 */
export function readLocalExtFilterConfig(storage = globalThis.localStorage) {
    try {
        if (!storage || typeof storage.getItem !== 'function') return defaultConfig();
        const raw = storage.getItem(LOCAL_EXT_FILTER_STORAGE_KEY);
        if (!raw || typeof raw !== 'string') return defaultConfig();
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return defaultConfig();
        if (parsed.version !== 1) return defaultConfig();
        const preset = parsed.preset;
        if (preset !== 'off' && preset !== 'mobile_slim' && preset !== 'custom') return defaultConfig();
        const updatedAt = Number.isFinite(Number(parsed.updatedAt)) && Number(parsed.updatedAt) >= 0
            ? Number(parsed.updatedAt)
            : 0;
        return {
            version: 1,
            preset,
            disabled: preset === 'custom' ? sanitizeDisabledList(parsed.disabled) : [],
            updatedAt,
        };
    } catch {
        return defaultConfig();
    }
}

/**
 * @param {Partial<LocalExtFilterConfig> | null | undefined} cfg
 * @param {Pick<Storage, 'setItem'> | null | undefined} [storage]
 * @returns {boolean}
 */
export function writeLocalExtFilterConfig(cfg, storage = globalThis.localStorage) {
    try {
        if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) return false;
        if (!storage || typeof storage.setItem !== 'function') return false;
        const preset = cfg.preset;
        if (preset !== 'off' && preset !== 'mobile_slim' && preset !== 'custom') return false;
        const updatedAt = Number.isFinite(Number(cfg.updatedAt)) && Number(cfg.updatedAt) >= 0
            ? Number(cfg.updatedAt)
            : Date.now();
        /** @type {LocalExtFilterConfig} */
        const normalized = {
            version: 1,
            preset,
            disabled: preset === 'custom' ? sanitizeDisabledList(cfg.disabled) : [],
            updatedAt,
        };
        storage.setItem(LOCAL_EXT_FILTER_STORAGE_KEY, JSON.stringify(normalized));
        return true;
    } catch {
        return false;
    }
}

/**
 * @param {LocalExtFilterConfig} a
 * @param {LocalExtFilterConfig} b
 * @returns {boolean}
 */
function configsDiffer(a, b) {
    if (a.preset !== b.preset) return true;
    if (a.preset !== 'custom') return false;
    const sa = [...a.disabled].map((x) => normalizeExtensionSlug(x)).toSorted();
    const sb = [...b.disabled].map((x) => normalizeExtensionSlug(x)).toSorted();
    if (sa.length !== sb.length) return true;
    for (let i = 0; i < sa.length; i++) {
        if (sa[i] !== sb[i]) return true;
    }
    return false;
}

/**
 * @param {any} source
 * @returns {Map<string, any>}
 */
function extractManifestMap(source) {
    /** @type {Map<string, any>} */
    const map = new Map();
    if (!source || typeof source !== 'object') return map;

    if (Array.isArray(source)) {
        for (const item of source) {
            if (!item || typeof item !== 'object') continue;
            const name = String(item.name || '').trim();
            if (!name) continue;
            const manifest = item.manifest && typeof item.manifest === 'object' ? item.manifest : item;
            map.set(name, manifest);
        }
        return map;
    }

    const manifestsObj = source.manifests && typeof source.manifests === 'object' && !Array.isArray(source.manifests)
        ? source.manifests
        : source;

    for (const [key, val] of Object.entries(manifestsObj)) {
        const name = String(key || '').trim();
        if (!name || !val || typeof val !== 'object' || Array.isArray(val)) continue;
        map.set(name, val);
    }

    if (Array.isArray(source.extensions)) {
        for (const ext of source.extensions) {
            const name = String(ext?.name || '').trim();
            if (name && !map.has(name)) {
                map.set(name, {});
            }
        }
    }

    return map;
}

/**
 * @param {Map<string, any>} manifestMap
 * @param {unknown} skippedList
 * @returns {CatalogExtensionEntry[]}
 */
function buildCatalogEntries(manifestMap, skippedList) {
    /** @type {Map<string, { name: string, manifest: any, skippedDisplayName?: string, skippedInterceptor?: boolean }>} */
    const combined = new Map();
    /** @type {Map<string, string>} */
    const lowerToKey = new Map();

    for (const [rawName, manifest] of manifestMap.entries()) {
        const name = rawName.trim();
        if (!name) continue;
        const lower = name.toLowerCase();
        combined.set(name, { name, manifest });
        lowerToKey.set(lower, name);
    }

    const skippedArr = Array.isArray(skippedList) ? skippedList : [];
    for (const sk of skippedArr) {
        if (!sk || typeof sk !== 'object') continue;
        const name = String(sk.name || '').trim();
        if (!name) continue;
        const lower = name.toLowerCase();
        const existingKey = lowerToKey.get(lower);
        if (existingKey && combined.has(existingKey)) {
            const entry = /** @type {{ name: string, manifest: any, skippedDisplayName?: string, skippedInterceptor?: boolean }} */ (combined.get(existingKey));
            if (!entry.skippedDisplayName && sk.displayName) entry.skippedDisplayName = String(sk.displayName).trim();
            if (sk.hasInterceptor) entry.skippedInterceptor = true;
        } else {
            combined.set(name, {
                name,
                manifest: {},
                skippedDisplayName: sk.displayName ? String(sk.displayName).trim() : name,
                skippedInterceptor: Boolean(sk.hasInterceptor),
            });
            lowerToKey.set(lower, name);
        }
    }

    /** @type {CatalogExtensionEntry[]} */
    const entries = [];
    for (const item of combined.values()) {
        const slug = normalizeExtensionSlug(item.name);
        const builtIn = isBuiltInName(item.name);
        const isCoreProtected = builtIn || PROTECTED_CORE_EXT_SLUGS.has(slug);
        const rawDisplay = item.manifest?.display_name ?? item.skippedDisplayName ?? item.name;
        const displayName = String(rawDisplay || item.name).trim() || item.name;
        const hasInterceptor = Boolean(item.manifest?.generate_interceptor || item.skippedInterceptor);
        const dependencies = Array.isArray(item.manifest?.dependencies)
            ? item.manifest.dependencies
                .filter((/** @type {unknown} */ d) => typeof d === 'string' && d.trim().length > 0)
                .map((/** @type {string} */ d) => d.trim())
            : [];
        entries.push({
            name: item.name,
            slug,
            displayName,
            isBuiltIn: builtIn,
            isCoreProtected,
            hasInterceptor,
            dependencies,
        });
    }

    entries.sort((a, b) => {
        if (a.isBuiltIn !== b.isBuiltIn) return a.isBuiltIn ? -1 : 1;
        if (a.slug === 'st-speedboost' && b.slug !== 'st-speedboost') return -1;
        if (b.slug === 'st-speedboost' && a.slug !== 'st-speedboost') return 1;
        if (a.isCoreProtected !== b.isCoreProtected) return a.isCoreProtected ? -1 : 1;
        if (a.hasInterceptor !== b.hasInterceptor) return a.hasInterceptor ? -1 : 1;
        return a.displayName.localeCompare(b.displayName);
    });

    return entries;
}

/**
 * @param {Record<string, any>} [opts]
 * @returns {{ entries: CatalogExtensionEntry[], needsFetch: boolean }}
 */
function resolveSyncCatalog(opts = {}) {
    const skippedList = opts.skipped !== undefined ? opts.skipped : globalThis.__ST_LOCAL_EXT_SKIPPED__;
    if (opts.manifests !== undefined && opts.manifests !== null) {
        return {
            entries: buildCatalogEntries(extractManifestMap(opts.manifests), skippedList),
            needsFetch: false,
        };
    }

    const ctxManifests = opts.extensionManifests
        ?? globalThis.SillyTavern?.getContext?.()?.extensionManifests
        ?? /** @type {any} */ (globalThis).extensionManifests;
    const ctxMap = extractManifestMap(ctxManifests);
    if (ctxMap.size > 0) {
        return {
            entries: buildCatalogEntries(ctxMap, skippedList),
            needsFetch: false,
        };
    }

    return {
        entries: buildCatalogEntries(new Map(), skippedList),
        needsFetch: true,
    };
}

/**
 * @param {{
 *   manifests?: any,
 *   extensionManifests?: any,
 *   fetchImpl?: typeof fetch,
 *   skipped?: any[],
 * }} [opts]
 * @returns {Promise<CatalogExtensionEntry[]>}
 */
export async function loadExtensionCatalog(opts = {}) {
    const syncRes = resolveSyncCatalog(opts);
    if (!syncRes.needsFetch) return syncRes.entries;

    const skippedList = opts.skipped !== undefined ? opts.skipped : globalThis.__ST_LOCAL_EXT_SKIPPED__;
    const fetchImpl = opts.fetchImpl || globalThis.fetch;
    /** @type {Map<string, any>} */
    let manifestMap = new Map();

    if (typeof fetchImpl === 'function') {
        const urls = globalThis.__ST_V10_PLUGIN_AVAIL__ === false
            ? [EXT_MANIFESTS_FALLBACK_URL]
            : [EXT_BUNDLE_URL, EXT_MANIFESTS_FALLBACK_URL];
        for (const url of urls) {
            try {
                const res = await fetchImpl(url, { method: 'GET', cache: 'no-cache' });
                if (res && res.ok) {
                    const json = await res.json();
                    manifestMap = extractManifestMap(json);
                    if (manifestMap.size > 0) break;
                }
            } catch {}
        }
    }

    return buildCatalogEntries(manifestMap, skippedList);
}

/**
 * @param {CatalogExtensionEntry[]} thirdPartyEntries
 * @param {LocalExtFilterConfig} cfg
 * @returns {Set<string>}
 */
function computeEnabledThirdPartySlugs(thirdPartyEntries, cfg) {
    /** @type {Set<string>} */
    const enabled = new Set();
    if (cfg.preset === 'off') {
        for (const item of thirdPartyEntries) enabled.add(item.slug);
        return enabled;
    }

    const disabledSlugs = new Set(cfg.disabled.map((d) => normalizeExtensionSlug(d)));
    /** @type {Map<string, CatalogExtensionEntry>} */
    const bySlug = new Map();
    for (const item of thirdPartyEntries) {
        bySlug.set(item.slug, item);
        const alwaysOn = item.slug === 'st-speedboost';
        if (alwaysOn) {
            enabled.add(item.slug);
        } else if (cfg.preset === 'mobile_slim') {
            if (item.isCoreProtected || item.hasInterceptor) enabled.add(item.slug);
        } else if (!disabledSlugs.has(item.slug)) {
            enabled.add(item.slug);
        }
    }

    const queue = [...enabled];
    while (queue.length > 0) {
        const slug = /** @type {string} */ (queue.shift());
        const item = bySlug.get(slug);
        if (!item) continue;
        for (const dep of item.dependencies) {
            const depSlug = normalizeExtensionSlug(dep);
            if (!depSlug || !bySlug.has(depSlug) || enabled.has(depSlug)) continue;
            enabled.add(depSlug);
            queue.push(depSlug);
        }
    }

    return enabled;
}

/**
 * @param {HTMLElement | null | undefined} containerEl
 * @param {{
 *   doc?: Document,
 *   storage?: Storage | null,
 *   manifests?: any,
 *   extensionManifests?: any,
 *   fetchImpl?: typeof fetch,
 *   skipped?: any[],
 *   loaderActive?: boolean,
 *   autoMobileSlim?: boolean,
 *   bootConfig?: LocalExtFilterConfig,
 *   confirmFn?: (message?: string) => boolean,
 *   reloadFn?: () => void,
 * }} [opts]
 * @returns {{ refresh: () => Promise<CatalogExtensionEntry[]>, destroy: () => void, getConfig: () => LocalExtFilterConfig }}
 */
export function mountLocalExtFilterPanel(containerEl, opts = {}) {
    const storage = opts.storage !== undefined ? opts.storage : globalThis.localStorage;
    if (!containerEl) {
        return {
            refresh: async () => [],
            destroy: () => {},
            getConfig: () => readLocalExtFilterConfig(storage),
        };
    }

    const prevDestroy = mountedCleanupMap.get(containerEl);
    if (prevDestroy) prevDestroy();

    const doc = opts.doc || containerEl.ownerDocument || globalThis.document;
    const bootConfig = opts.bootConfig || readLocalExtFilterConfig(storage);
    const isAutoSlimBoot = (opts.autoMobileSlim !== undefined ? opts.autoMobileSlim : globalThis.__ST_LOCAL_EXT_AUTO_SLIM__) === true
        && bootConfig.preset === 'off'
        && bootConfig.updatedAt === 0;
    /** @type {LocalExtFilterConfig} */
    const effectiveBootConfig = isAutoSlimBoot
        ? { version: 1, preset: 'mobile_slim', disabled: [], updatedAt: 0 }
        : bootConfig;
    const confirmFn = typeof opts.confirmFn === 'function'
        ? opts.confirmFn
        : (typeof globalThis.confirm === 'function' ? globalThis.confirm.bind(globalThis) : null);
    const reloadFn = typeof opts.reloadFn === 'function'
        ? opts.reloadFn
        : (() => { try { globalThis.location?.reload?.(); } catch {} });

    /** @type {Array<{ el: any, type: string, fn: EventListenerOrEventListenerObject }>} */
    const listeners = [];
    /** @type {Array<{ el: any, type: string, fn: EventListenerOrEventListenerObject }>} */
    const rowListeners = [];
    /** @param {any} el @param {string} type @param {any} fn @param {boolean} [isRow] */
    const on = (el, type, fn, isRow = false) => {
        if (!el || typeof el.addEventListener !== 'function') return;
        el.addEventListener(type, fn);
        (isRow ? rowListeners : listeners).push({ el, type, fn });
    };

    containerEl.textContent = '';

    const panel = doc.createElement('div');
    panel.id = 'st_sb_local_ext_panel';
    panel.className = 'st-speedboost-row';
    panel.style.cssText = 'flex-direction:column; align-items:stretch; gap:8px; margin:6px 0; padding:9px 10px; border-radius:8px; border:1px solid rgba(148,163,184,0.32); background:rgba(15,23,42,0.42);';

    const headerRow = doc.createElement('div');
    headerRow.style.cssText = 'display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap;';
    const titleEl = doc.createElement('b');
    titleEl.textContent = '🧩 Bộ lọc Extension riêng thiết bị này';
    const statusPill = doc.createElement('span');
    statusPill.id = 'st_sb_local_ext_status_pill';
    statusPill.style.cssText = 'padding:2px 8px; border-radius:999px; font-size:11.5px; font-weight:600; border:1px solid rgba(56,189,248,0.45); background:rgba(56,189,248,0.14); color:#bae6fd;';
    headerRow.appendChild(titleEl);
    headerRow.appendChild(statusPill);
    panel.appendChild(headerRow);

    const hintEl = doc.createElement('span');
    hintEl.className = 'st-speedboost-hint';
    hintEl.style.marginTop = '0';
    hintEl.textContent = 'Chế độ cân bằng mặc định (Tắt chặn): Đủ 100% extension & script thứ 3, tự dàn tải mượt trên Điện thoại (Android & iPhone qua Wi-Fi LAN). Chỉ bật Siêu Gọn (tùy chọn chặn nặng) khi dùng máy RAM yếu; chỉ lưu riêng trên máy này (localStorage), hoàn toàn không sửa settings.json PC.';
    panel.appendChild(hintEl);

    const loaderWarn = doc.createElement('div');
    loaderWarn.id = 'st_sb_local_ext_loader_warn';
    loaderWarn.style.cssText = 'padding:6px 8px; border-radius:6px; border:1px solid rgba(245,158,11,0.48); background:rgba(245,158,11,0.14); color:#fde68a; font-size:11.5px; line-height:1.4;';
    loaderWarn.textContent = '⚠️ Bộ lọc tiền khởi động (Wave 8.4 ext-loader) chưa được áp dụng trên server này — cần chạy bản vá ST-LagFix Optimizer để chặn extension trước khi tải.';
    const loaderActive = (opts.loaderActive !== undefined ? opts.loaderActive : globalThis.__ST_V8_EXT_LOADER_FILTER_ACTIVE__) === true;
    loaderWarn.style.display = loaderActive ? 'none' : 'block';
    panel.appendChild(loaderWarn);

    const autoSlimNote = doc.createElement('div');
    autoSlimNote.id = 'st_sb_local_ext_auto_slim_note';
    autoSlimNote.style.cssText = 'display:none; padding:6px 8px; border-radius:6px; border:1px solid rgba(56,189,248,0.45); background:rgba(56,189,248,0.14); color:#bae6fd; font-size:11.5px; line-height:1.4;';
    panel.appendChild(autoSlimNote);

    const actionsRow = doc.createElement('div');
    actionsRow.style.cssText = 'display:flex; flex-wrap:wrap; gap:6px;';

    const slimBtn = doc.createElement('button');
    slimBtn.type = 'button';
    slimBtn.id = 'st_sb_local_ext_slim_btn';
    slimBtn.className = 'menu_button';
    slimBtn.style.cssText = 'width:auto; margin:0; padding:5px 10px; font-size:12px;';
    slimBtn.textContent = '📱 Bật Siêu Gọn (Tùy chọn máy RAM yếu)';

    const resetBtn = doc.createElement('button');
    resetBtn.type = 'button';
    resetBtn.id = 'st_sb_local_ext_reset_btn';
    resetBtn.className = 'menu_button';
    resetBtn.style.cssText = 'width:auto; margin:0; padding:5px 10px; font-size:12px;';
    resetBtn.textContent = 'Khôi phục tất cả trên máy này';

    actionsRow.appendChild(slimBtn);
    actionsRow.appendChild(resetBtn);
    panel.appendChild(actionsRow);

    const reloadBanner = doc.createElement('div');
    reloadBanner.id = 'st_sb_local_ext_reload_banner';
    reloadBanner.style.cssText = 'display:none; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap; padding:6px 9px; border-radius:6px; border:1px solid rgba(16,185,129,0.5); background:rgba(16,185,129,0.16); color:#a7f3d0; font-size:12px;';
    const reloadMsg = doc.createElement('span');
    reloadMsg.textContent = '🔄 Tải lại trang để áp dụng';
    const reloadBtn = doc.createElement('button');
    reloadBtn.type = 'button';
    reloadBtn.id = 'st_sb_local_ext_reload_btn';
    reloadBtn.className = 'menu_button';
    reloadBtn.style.cssText = 'width:auto; margin:0; padding:3px 9px; font-size:11.5px;';
    reloadBtn.textContent = 'Tải lại ngay';
    reloadBanner.appendChild(reloadMsg);
    reloadBanner.appendChild(reloadBtn);
    panel.appendChild(reloadBanner);

    const detailsEl = doc.createElement('details');
    detailsEl.id = 'st_sb_local_ext_details';
    const summaryEl = doc.createElement('summary');
    summaryEl.style.cssText = 'cursor:pointer; font-size:12px; font-weight:600; opacity:0.92;';
    summaryEl.textContent = 'Tùy chọn từng Extension bên thứ 3';
    detailsEl.appendChild(summaryEl);

    const builtInNoteEl = doc.createElement('div');
    builtInNoteEl.style.cssText = 'margin:5px 0 4px; font-size:11.5px; opacity:0.8;';
    detailsEl.appendChild(builtInNoteEl);

    const listEl = doc.createElement('div');
    listEl.id = 'st_sb_local_ext_list';
    listEl.style.cssText = 'display:flex; flex-direction:column; gap:5px; max-height:240px; overflow-y:auto; padding-top:4px;';
    detailsEl.appendChild(listEl);
    panel.appendChild(detailsEl);

    containerEl.appendChild(panel);

    /** @type {CatalogExtensionEntry[]} */
    let currentCatalog = [];
    /** @type {Array<{ entry: CatalogExtensionEntry, checkbox: HTMLInputElement }>} */
    let rowControls = [];
    let destroyed = false;

    const getSkippedList = () => {
        const list = opts.skipped !== undefined ? opts.skipped : globalThis.__ST_LOCAL_EXT_SKIPPED__;
        return Array.isArray(list) ? list : [];
    };

    /**
     * @param {LocalExtFilterConfig} rawCfg
     * @returns {{ isAutoSlimNow: boolean, effectiveCfg: LocalExtFilterConfig }}
     */
    const resolveEffectiveConfig = (rawCfg) => {
        const isAutoSlimNow = isAutoSlimBoot && rawCfg.preset === 'off' && rawCfg.updatedAt === 0;
        if (!isAutoSlimNow) return { isAutoSlimNow: false, effectiveCfg: rawCfg };
        return {
            isAutoSlimNow: true,
            effectiveCfg: { version: 1, preset: 'mobile_slim', disabled: [], updatedAt: 0 },
        };
    };

    const refreshHeaderAndBanner = () => {
        const { isAutoSlimNow, effectiveCfg } = resolveEffectiveConfig(readLocalExtFilterConfig(storage));
        const skippedCount = getSkippedList().length;
        const modeLabel = isAutoSlimNow
            ? 'Auto Mobile Slim'
            : (effectiveCfg.preset === 'mobile_slim'
                ? 'Siêu Gọn Điện Thoại'
                : (effectiveCfg.preset === 'custom' ? 'Tùy chỉnh' : 'Tắt mặc định (Giữ đủ 100% ext & script — dàn tải mượt)'));
        if (isAutoSlimNow) {
            autoSlimNote.style.display = 'block';
            autoSlimNote.textContent = skippedCount > 0
                ? `📱 Auto Mobile Slim đang tự động bật trên thiết bị di động này (đã bỏ qua ${skippedCount} extension PC không thiết yếu). Bấm "Khôi phục tất cả trên máy này" nếu muốn bật lại toàn bộ.`
                : '📱 Auto Mobile Slim đang tự động bật trên thiết bị di động này. Bấm "Khôi phục tất cả trên máy này" nếu muốn bật lại toàn bộ.';
        } else {
            autoSlimNote.style.display = 'none';
        }
        statusPill.textContent = skippedCount > 0
            ? `${modeLabel} • Đang tắt ${skippedCount}`
            : modeLabel;
        reloadBanner.style.display = configsDiffer(effectiveCfg, effectiveBootConfig) ? 'flex' : 'none';
    };

    const syncCheckboxesFromConfig = () => {
        const { effectiveCfg } = resolveEffectiveConfig(readLocalExtFilterConfig(storage));
        const thirdParty = currentCatalog.filter((e) => !e.isBuiltIn);
        const enabledSlugs = computeEnabledThirdPartySlugs(thirdParty, effectiveCfg);
        for (const row of rowControls) {
            row.checkbox.checked = row.entry.slug === 'st-speedboost' || enabledSlugs.has(row.entry.slug);
        }
    };

    /**
     * @param {CatalogExtensionEntry[]} catalog
     */
    const renderCatalog = (catalog) => {
        for (const item of rowListeners) {
            try { item.el.removeEventListener?.(item.type, item.fn); } catch {}
        }
        rowListeners.length = 0;
        currentCatalog = catalog;
        rowControls = [];
        listEl.textContent = '';

        const { effectiveCfg } = resolveEffectiveConfig(readLocalExtFilterConfig(storage));
        const builtIns = catalog.filter((e) => e.isBuiltIn);
        const thirdParty = catalog.filter((e) => !e.isBuiltIn);
        const enabledSlugs = computeEnabledThirdPartySlugs(thirdParty, effectiveCfg);
        const skippedNames = new Set(getSkippedList().map((s) => String(s?.name || '').trim().toLowerCase()).filter(Boolean));

        summaryEl.textContent = `Tùy chọn từng Extension bên thứ 3 (${thirdParty.length})`;
        builtInNoteEl.textContent = builtIns.length > 0
            ? `🔒 ${builtIns.length} extension mặc định của SillyTavern luôn được giữ bật & bảo vệ.`
            : '🔒 Các extension mặc định của SillyTavern và ST-SpeedBoost luôn được bảo vệ.';

        if (thirdParty.length === 0) {
            const emptyEl = doc.createElement('div');
            emptyEl.style.cssText = 'font-size:11.5px; opacity:0.75;';
            emptyEl.textContent = 'Chưa tìm thấy danh sách extension bên thứ 3.';
            listEl.appendChild(emptyEl);
            refreshHeaderAndBanner();
            return;
        }

        for (const entry of thirdParty) {
            const row = doc.createElement('label');
            row.style.cssText = 'display:flex; align-items:center; justify-content:space-between; gap:8px; padding:4px 6px; border-radius:6px; background:rgba(30,41,59,0.45); font-size:12px;';

            const leftWrap = doc.createElement('span');
            leftWrap.style.cssText = 'display:flex; align-items:center; gap:6px; min-width:0; flex:1;';

            const cb = doc.createElement('input');
            cb.type = 'checkbox';
            cb.setAttribute('data-ext-name', entry.name);
            cb.setAttribute('data-ext-slug', entry.slug);

            const isSelf = entry.slug === 'st-speedboost';
            cb.checked = isSelf || enabledSlugs.has(entry.slug);
            if (isSelf) cb.disabled = true;

            const nameSpan = doc.createElement('span');
            nameSpan.style.cssText = 'overflow:hidden; text-overflow:ellipsis; white-space:nowrap;';
            nameSpan.textContent = entry.displayName;

            leftWrap.appendChild(cb);
            leftWrap.appendChild(nameSpan);

            const badgeWrap = doc.createElement('span');
            badgeWrap.style.cssText = 'display:flex; align-items:center; gap:4px; flex-shrink:0;';

            const roleBadge = doc.createElement('span');
            roleBadge.style.cssText = 'padding:1px 6px; border-radius:999px; font-size:10.5px; border:1px solid rgba(148,163,184,0.35);';
            if (entry.isCoreProtected) {
                roleBadge.textContent = entry.hasInterceptor ? 'Bảo vệ Prompt • Interceptor' : 'Bảo vệ Prompt';
                roleBadge.style.borderColor = 'rgba(16,185,129,0.5)';
                roleBadge.style.color = '#6ee7b7';
            } else if (entry.hasInterceptor) {
                roleBadge.textContent = 'Interceptor';
                roleBadge.style.borderColor = 'rgba(245,158,11,0.55)';
                roleBadge.style.color = '#fde68a';
            } else {
                roleBadge.textContent = 'Trang trí & Công cụ';
                roleBadge.style.color = '#cbd5e1';
            }
            badgeWrap.appendChild(roleBadge);

            if (skippedNames.has(entry.name.toLowerCase())) {
                const skippedBadge = doc.createElement('span');
                skippedBadge.style.cssText = 'padding:1px 6px; border-radius:999px; font-size:10.5px; border:1px solid rgba(248,113,113,0.45); color:#fca5a5;';
                skippedBadge.textContent = 'Đang tắt phiên này';
                badgeWrap.appendChild(skippedBadge);
            }

            row.appendChild(leftWrap);
            row.appendChild(badgeWrap);
            listEl.appendChild(row);
            rowControls.push({ entry, checkbox: cb });

            on(cb, 'change', () => {
                if (isSelf) {
                    cb.checked = true;
                    return;
                }
                if (!cb.checked && entry.hasInterceptor && confirmFn) {
                    const approved = confirmFn(
                        `Extension "${entry.displayName}" có generate_interceptor (can thiệp prompt/biến của thẻ). Bạn có chắc muốn tắt riêng trên thiết bị này không?`,
                    );
                    if (!approved) {
                        cb.checked = true;
                        return;
                    }
                }
                const disabled = rowControls
                    .filter((item) => item.entry.slug !== 'st-speedboost' && !item.checkbox.checked)
                    .map((item) => item.entry.name);
                writeLocalExtFilterConfig(
                    { version: 1, preset: 'custom', disabled, updatedAt: Date.now() },
                    storage,
                );
                refreshHeaderAndBanner();
            }, true);
        }

        refreshHeaderAndBanner();
    };

    on(slimBtn, 'click', () => {
        writeLocalExtFilterConfig(
            { version: 1, preset: 'mobile_slim', disabled: [], updatedAt: Date.now() },
            storage,
        );
        syncCheckboxesFromConfig();
        refreshHeaderAndBanner();
    });

    on(resetBtn, 'click', () => {
        writeLocalExtFilterConfig(
            { version: 1, preset: 'off', disabled: [], updatedAt: Date.now() },
            storage,
        );
        syncCheckboxesFromConfig();
        refreshHeaderAndBanner();
    });

    on(reloadBtn, 'click', () => {
        reloadFn();
    });

    const syncRes = resolveSyncCatalog(opts);
    renderCatalog(syncRes.entries);

    /** @returns {Promise<CatalogExtensionEntry[]>} */
    const refresh = async () => {
        const entries = await loadExtensionCatalog(opts);
        if (!destroyed) renderCatalog(entries);
        return entries;
    };

    if (syncRes.needsFetch) {
        void refresh();
    }

    const destroy = () => {
        destroyed = true;
        for (const item of rowListeners) {
            try { item.el.removeEventListener?.(item.type, item.fn); } catch {}
        }
        rowListeners.length = 0;
        for (const item of listeners) {
            try { item.el.removeEventListener?.(item.type, item.fn); } catch {}
        }
        listeners.length = 0;
        mountedCleanupMap.delete(containerEl);
    };

    mountedCleanupMap.set(containerEl, destroy);

    return {
        refresh,
        destroy,
        getConfig: () => readLocalExtFilterConfig(storage),
    };
}

const MOBILE_TH_GATE_STORAGE_KEY = 'st_sb_mobile_th_gate_v1';
const DEFAULT_MOBILE_TH_GATE_BYTES = 150 * 1024;
const MOBILE_HYDRATE_STORAGE_KEY = 'st_sb_mobile_hydrate_v1';

/** @type {WeakMap<object, () => void>} */
const superOptCleanupMap = new WeakMap();

/**
 * @param {unknown} rawList
 * @returns {string[]}
 */
function sanitizeMobileGateIdList(rawList) {
    if (!Array.isArray(rawList)) return [];
    /** @type {string[]} */
    const out = [];
    /** @type {Set<string>} */
    const seen = new Set();
    for (let i = 0; i < rawList.length; i++) {
        const item = rawList[i];
        if (typeof item !== 'string') continue;
        const trimmed = item.trim();
        if (!trimmed || seen.has(trimmed)) continue;
        seen.add(trimmed);
        out.push(trimmed);
    }
    return out;
}

/**
 * @param {Pick<Storage, 'getItem'> | null | undefined} storage
 * @returns {{ version: 1, mode: 'auto' | 'on' | 'off', thresholdBytes: number, allowedIds: string[], blockedIds: string[] }}
 */
function readMobileThGateUiConfig(storage) {
    /** @type {{ version: 1, mode: 'auto' | 'on' | 'off', thresholdBytes: number, allowedIds: string[], blockedIds: string[] }} */
    const def = {
        version: 1,
        mode: 'off',
        thresholdBytes: DEFAULT_MOBILE_TH_GATE_BYTES,
        allowedIds: [],
        blockedIds: [],
    };
    try {
        if (!storage || typeof storage.getItem !== 'function') return def;
        const raw = storage.getItem(MOBILE_TH_GATE_STORAGE_KEY);
        if (!raw || typeof raw !== 'string') return def;
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return def;
        const mode = parsed.mode === 'auto' || parsed.mode === 'on' || parsed.mode === 'off' ? parsed.mode : 'off';
        const tb = Number(parsed.thresholdBytes);
        return {
            version: 1,
            mode,
            thresholdBytes: Number.isFinite(tb) && tb >= 16384 && tb <= 4194304 ? Math.round(tb) : DEFAULT_MOBILE_TH_GATE_BYTES,
            allowedIds: sanitizeMobileGateIdList(parsed.allowedIds),
            blockedIds: sanitizeMobileGateIdList(parsed.blockedIds),
        };
    } catch {
        return def;
    }
}

/**
 * @param {Pick<Storage, 'setItem'> | null | undefined} storage
 * @param {{ version?: number, mode: 'auto' | 'on' | 'off', thresholdBytes: number, allowedIds: string[], blockedIds: string[] }} cfg
 */
function writeMobileThGateUiConfig(storage, cfg) {
    try {
        if (!storage || typeof storage.setItem !== 'function') return;
        storage.setItem(MOBILE_TH_GATE_STORAGE_KEY, JSON.stringify({
            version: 1,
            mode: cfg.mode === 'auto' || cfg.mode === 'on' || cfg.mode === 'off' ? cfg.mode : 'off',
            thresholdBytes: cfg.thresholdBytes || DEFAULT_MOBILE_TH_GATE_BYTES,
            allowedIds: sanitizeMobileGateIdList(cfg.allowedIds),
            blockedIds: sanitizeMobileGateIdList(cfg.blockedIds),
        }));
    } catch {}
}

/**
 * Mounts Mobile Super-Optimizer controls (Global TH Script Gate & Lossless LAN Hydrate) inside Tab 3.
 * @param {HTMLElement | null | undefined} container
 * @param {{
 *   storage?: Storage | null,
 *   globalScope?: Record<string, any> | null,
 *   doc?: Document,
 * }} [opts]
 * @returns {{ refresh: () => void, destroy: () => void }}
 */
export function mountMobileSuperOptControls(container, opts = {}) {
    const storage = opts.storage !== undefined
        ? opts.storage
        : (() => { try { return globalThis.localStorage; } catch { return null; } })();
    const globalScope = opts.globalScope !== undefined ? opts.globalScope : globalThis;
    if (!container) {
        return { refresh: () => {}, destroy: () => {} };
    }

    const prevDestroy = superOptCleanupMap.get(container);
    if (prevDestroy) prevDestroy();

    const doc = opts.doc || container.ownerDocument || globalThis.document;
    /** @type {Array<{ el: any, type: string, fn: EventListenerOrEventListenerObject }>} */
    const listeners = [];
    /** @type {Array<{ el: any, type: string, fn: EventListenerOrEventListenerObject }>} */
    const rowListeners = [];
    /** @param {any} el @param {string} type @param {any} fn @param {boolean} [isRow] */
    const on = (el, type, fn, isRow = false) => {
        if (!el || typeof el.addEventListener !== 'function') return;
        el.addEventListener(type, fn);
        (isRow ? rowListeners : listeners).push({ el, type, fn });
    };

    container.textContent = '';

    // Card A — Global TavernHelper Script Gate on Mobile
    const cardA = doc.createElement('div');
    cardA.id = 'st_sb_mobile_th_gate_card';
    cardA.className = 'st-cc-card';

    const titleA = doc.createElement('h3');
    titleA.className = 'st-cc-card-title';
    titleA.textContent = '🛡️ Kiểm Soát Script Toàn Cục (TavernHelper) — Tùy Chọn Máy RAM Yếu';
    cardA.appendChild(titleA);

    const modeRow = doc.createElement('div');
    modeRow.className = 'st-speedboost-row';
    modeRow.style.cssText = 'flex-direction:column; align-items:stretch; gap:6px;';

    const modeLabel = doc.createElement('label');
    modeLabel.setAttribute('for', 'st_sb_mobile_th_gate_mode');
    modeLabel.style.cssText = 'display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap; margin:0; min-height:44px;';

    const modeTitle = doc.createElement('b');
    modeTitle.textContent = 'Chế độ chặn script toàn cục nặng';

    const modeSelect = doc.createElement('select');
    modeSelect.id = 'st_sb_mobile_th_gate_mode';
    modeSelect.className = 'text_pole';
    modeSelect.style.cssText = 'width:auto; min-width:220px; min-height:44px; margin:0; padding:6px 10px; font-size:12px;';

    const modeOptions = [
        { value: 'off', text: 'Tắt mặc định (Giữ đủ 100% ext & script — dàn tải mượt)' },
        { value: 'auto', text: 'Tùy chọn máy RAM yếu: Tự động chặn >= 150 KB trên Mobile LAN' },
        { value: 'on', text: 'Tùy chọn máy RAM yếu: Luôn bật trên thiết bị này' },
    ];
    for (const optDef of modeOptions) {
        const optEl = doc.createElement('option');
        optEl.value = optDef.value;
        optEl.textContent = optDef.text;
        modeSelect.appendChild(optEl);
    }

    modeLabel.appendChild(modeTitle);
    modeLabel.appendChild(modeSelect);
    modeRow.appendChild(modeLabel);

    const gateHint = doc.createElement('span');
    gateHint.className = 'st-speedboost-hint';
    gateHint.style.marginTop = '0';
    gateHint.textContent = 'Chế độ cân bằng mặc định (Tắt chặn): Đủ 100% extension & script thứ 3, tự dàn tải mượt trên Điện thoại (Android & iPhone qua Wi-Fi LAN). Chỉ bật tùy chọn chặn script nặng này khi dùng máy RAM yếu; script Thẻ nhân vật & lõi MVU/Zod luôn giữ 100%, không sửa settings.json PC.';
    modeRow.appendChild(gateHint);
    cardA.appendChild(modeRow);

    const reloadHintEl = doc.createElement('div');
    reloadHintEl.id = 'st_sb_mobile_th_gate_reload_hint';
    reloadHintEl.style.cssText = 'display:none; padding:6px 8px; margin-top:6px; border-radius:6px; border:1px solid rgba(16,185,129,0.45); background:rgba(16,185,129,0.14); color:#a7f3d0; font-size:12px;';
    reloadHintEl.textContent = '🔄 Đã lưu — tải lại trang để áp dụng chặn script khi khởi động.';
    cardA.appendChild(reloadHintEl);

    const entriesListEl = doc.createElement('div');
    entriesListEl.id = 'st_sb_mobile_th_gate_list';
    entriesListEl.style.cssText = 'display:flex; flex-direction:column; gap:6px; margin-top:8px;';
    cardA.appendChild(entriesListEl);

    // Card B — Lossless LAN Hydrate
    const cardB = doc.createElement('div');
    cardB.id = 'st_sb_mobile_hydrate_card';
    cardB.className = 'st-cc-card';

    const titleB = doc.createElement('h3');
    titleB.className = 'st-cc-card-title';
    titleB.textContent = '🧬 Tối Ưu Truyền Tải LAN Không Mất Dữ Liệu (Android & iPhone)';
    cardB.appendChild(titleB);

    const hydrateLabel = doc.createElement('label');
    hydrateLabel.className = 'st-speedboost-row';
    hydrateLabel.setAttribute('for', 'st_sb_mobile_hydrate_toggle');
    hydrateLabel.style.cssText = 'min-height:44px; align-items:center;';

    const hydrateCb = doc.createElement('input');
    hydrateCb.type = 'checkbox';
    hydrateCb.id = 'st_sb_mobile_hydrate_toggle';
    hydrateCb.style.cssText = 'min-width:20px; min-height:20px;';

    const hydrateTextWrap = doc.createElement('span');
    const hydrateBold = doc.createElement('b');
    hydrateBold.textContent = 'Rút gọn payload JSON truyền qua Wi-Fi LAN (Khuyên dùng)';
    const hydrateDesc = doc.createElement('span');
    hydrateDesc.className = 'st-speedboost-hint';
    hydrateDesc.textContent = 'Tự động cắt siêu dữ liệu extension đang tắt & trường nặng ở các tầng chat cũ khi tải về điện thoại, và phục hồi 100% nguyên bản theo mã kiểm tra SHA-256 khi lưu trên PC (tự chặn lưu HTTP 409 nếu lệch dữ liệu).';
    hydrateTextWrap.appendChild(hydrateBold);
    hydrateTextWrap.appendChild(hydrateDesc);

    hydrateLabel.appendChild(hydrateCb);
    hydrateLabel.appendChild(hydrateTextWrap);
    cardB.appendChild(hydrateLabel);

    container.appendChild(cardA);
    container.appendChild(cardB);

    let destroyed = false;

    const getGateApi = () => {
        try {
            return globalScope?.__ST_V9_MOBILE_TH_GATE__ || null;
        } catch {
            return null;
        }
    };

    const syncHydrateCheckbox = () => {
        let val = null;
        try {
            val = storage?.getItem?.(MOBILE_HYDRATE_STORAGE_KEY) ?? null;
        } catch {}
        hydrateCb.checked = val !== 'off';
    };

    const renderGateEntries = () => {
        for (const item of rowListeners) {
            try { item.el.removeEventListener?.(item.type, item.fn); } catch {}
        }
        rowListeners.length = 0;
        entriesListEl.textContent = '';

        const cfg = readMobileThGateUiConfig(storage);
        modeSelect.value = cfg.mode;

        const gateApi = getGateApi();
        const rawEntries = typeof gateApi?.getEntries === 'function' ? gateApi.getEntries() : [];
        const entries = Array.isArray(rawEntries) ? rawEntries : [];

        if (entries.length === 0) {
            const emptyEl = doc.createElement('div');
            emptyEl.style.cssText = 'font-size:12px; opacity:0.78; padding:4px 2px;';
            emptyEl.textContent = 'Chưa ghi nhận script toàn cục TavernHelper nào trên phiên này.';
            entriesListEl.appendChild(emptyEl);
            return;
        }

        for (const entry of entries) {
            if (!entry || typeof entry !== 'object') continue;
            const scriptId = String(entry.scriptId || entry.id || '').trim();
            if (!scriptId) continue;

            const row = doc.createElement('div');
            row.style.cssText = 'display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap; padding:6px 8px; border-radius:8px; border:1px solid rgba(148,163,184,0.24); background:rgba(15,23,42,0.42);';

            const infoWrap = doc.createElement('div');
            infoWrap.style.cssText = 'display:flex; flex-direction:column; gap:2px; min-width:0; flex:1;';

            const nameEl = doc.createElement('b');
            nameEl.style.cssText = 'font-size:12.5px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;';
            nameEl.textContent = String(entry.scriptName || scriptId);

            const metaRow = doc.createElement('div');
            metaRow.style.cssText = 'display:flex; align-items:center; gap:6px; flex-wrap:wrap; font-size:11.5px;';

            const sizeKb = Math.max(1, Math.round((Number(entry.bytes) || 0) / 1024));
            const sizeSpan = doc.createElement('span');
            sizeSpan.style.opacity = '0.82';
            sizeSpan.textContent = `${sizeKb} KB`;

            const isGated = Boolean(entry.gated) && !entry.loaded;
            const isCoreProtected = entry.reason === 'critical_mvu_core';
            const badge = doc.createElement('span');
            badge.style.cssText = isGated
                ? 'padding:1px 7px; border-radius:999px; border:1px solid rgba(245,158,11,0.5); color:#fde68a; background:rgba(245,158,11,0.14);'
                : (isCoreProtected
                    ? 'padding:1px 7px; border-radius:999px; border:1px solid rgba(56,189,248,0.5); color:#bae6fd; background:rgba(56,189,248,0.14);'
                    : 'padding:1px 7px; border-radius:999px; border:1px solid rgba(16,185,129,0.5); color:#6ee7b7; background:rgba(16,185,129,0.14);');
            badge.textContent = isGated ? 'Đang chặn nhẹ RAM' : (isCoreProtected ? 'Lõi MVU/Zod (Luôn giữ)' : 'Đang chạy');

            metaRow.appendChild(sizeSpan);
            metaRow.appendChild(badge);
            infoWrap.appendChild(nameEl);
            infoWrap.appendChild(metaRow);

            row.appendChild(infoWrap);
            if (!isCoreProtected) {
                const actionBtn = doc.createElement('button');
                actionBtn.type = 'button';
                actionBtn.className = 'menu_button';
                actionBtn.setAttribute('data-script-id', scriptId);
                actionBtn.style.cssText = 'width:auto; min-width:44px; min-height:44px; margin:0; padding:6px 12px; font-size:12px; font-weight:600;';
                actionBtn.textContent = isGated ? 'Bật ngay' : 'Chặn trên ĐT';

                on(actionBtn, 'click', () => {
                    const latestCfg = readMobileThGateUiConfig(storage);
                    if (isGated) {
                        try { gateApi?.loadScriptNow?.(scriptId); } catch {}
                        const nextAllowed = latestCfg.allowedIds.filter((x) => x !== scriptId);
                        nextAllowed.push(scriptId);
                        const nextBlocked = latestCfg.blockedIds.filter((x) => x !== scriptId);
                        writeMobileThGateUiConfig(storage, {
                            ...latestCfg,
                            allowedIds: nextAllowed,
                            blockedIds: nextBlocked,
                        });
                    } else {
                        const nextBlocked = latestCfg.blockedIds.filter((x) => x !== scriptId);
                        nextBlocked.push(scriptId);
                        const nextAllowed = latestCfg.allowedIds.filter((x) => x !== scriptId);
                        writeMobileThGateUiConfig(storage, {
                            ...latestCfg,
                            allowedIds: nextAllowed,
                            blockedIds: nextBlocked,
                        });
                        reloadHintEl.style.display = 'block';
                    }
                    if (!destroyed) renderGateEntries();
                }, true);
                row.appendChild(actionBtn);
            }
            entriesListEl.appendChild(row);
        }
    };

    on(modeSelect, 'change', () => {
        const cfg = readMobileThGateUiConfig(storage);
        const val = modeSelect.value;
        cfg.mode = val === 'on' || val === 'auto' ? val : 'off';
        writeMobileThGateUiConfig(storage, cfg);
        reloadHintEl.style.display = 'block';
    });

    on(hydrateCb, 'change', () => {
        try {
            storage?.setItem?.(MOBILE_HYDRATE_STORAGE_KEY, hydrateCb.checked ? 'auto' : 'off');
        } catch {}
    });

    const refresh = () => {
        if (destroyed) return;
        syncHydrateCheckbox();
        renderGateEntries();
    };

    refresh();

    const destroy = () => {
        destroyed = true;
        for (const item of rowListeners) {
            try { item.el.removeEventListener?.(item.type, item.fn); } catch {}
        }
        rowListeners.length = 0;
        for (const item of listeners) {
            try { item.el.removeEventListener?.(item.type, item.fn); } catch {}
        }
        listeners.length = 0;
        superOptCleanupMap.delete(container);
    };

    superOptCleanupMap.set(container, destroy);

    return { refresh, destroy };
}

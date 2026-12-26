// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
import { isLoopbackHostname } from './ios-thin-client.js';
/**
 * Fetches a plugin endpoint with automatic fallback if the server plugin is unavailable.
 * @param {string} pluginPath
 * @param {string} fallbackPath
 * @param {RequestInit} [init]
 * @returns {Promise<Response>}
 */
async function fetchPluginWithFallback(pluginPath, fallbackPath, init) {
    const shared = globalThis.__ST_V10_PLUGIN_CLIENT__;
    if (shared && typeof shared.fetchPluginFirst === 'function') {
        return shared.fetchPluginFirst(pluginPath, fallbackPath, init);
    }
    if (globalThis.__ST_V10_PLUGIN_AVAIL__ === false && fallbackPath) {
        return fetch(fallbackPath, init);
    }
    try {
        const resp = await fetch(pluginPath, init);
        if (resp) {
            const ct = typeof resp.headers?.get === 'function'
                ? String(resp.headers.get('content-type') || '').toLowerCase()
                : '';
            const missingPlugin404 = resp.status === 404 && !ct.includes('application/json');
            if (!missingPlugin404) {
                globalThis.__ST_V10_PLUGIN_AVAIL__ = true;
                if (resp.status !== 404 || !fallbackPath) return resp;
            } else {
                globalThis.__ST_V10_PLUGIN_AVAIL__ = false;
            }
        }
    } catch (err) {
        if (!fallbackPath) throw err;
    }
    return fetch(fallbackPath, init);
}

const DEFAULT_POLICY_SPEC = [
    [true, [0.12, 0.06, 0.03, 0.04, 4], [16, 30, 12, 16, 3000], [256, 300, 96, 128, 20000], [256, 200, 64, 96, 16000], [16, 10, 8, 16, 1000], 0.35, 32, 0.55],
    [false, [0.25, 0.08, 0.04, 0.06, 6], [64, 60, 16, 32, 4000], [4096, 1500, 512, 1024, 100000], [4096, 1500, 512, 1024, 100000], [64, 10, 8, 16, 2000], 0.65, 128, 0.72],
];
/** @type {{ android: ServerRamPolicy | null, desktop: ServerRamPolicy | null }} */
const defaultPolicies = { android: null, desktop: null };
/** @type {{ android: ServerRamPolicy | null, desktop: ServerRamPolicy | null }} */
const liveServerPolicies = { android: null, desktop: null };

/**
 * @param {number[]} caps
 * @returns {Readonly<{ chatsMB: number, worldinfoBooks: number, thumbnailsMB: number, presetsMB: number, tokenizersMax: number }>}
 */
function toCapRecord([chatsMB, worldinfoBooks, thumbnailsMB, presetsMB, tokenizersMax]) {
    return Object.freeze({ chatsMB, worldinfoBooks, thumbnailsMB, presetsMB, tokenizersMax });
}

/**
 * @param {boolean} isAndroid
 * @returns {ServerRamPolicy}
 */
function getMinimalDefaultPolicy(isAndroid) {
    const key = isAndroid ? 'android' : 'desktop';
    if (!defaultPolicies[key]) {
        const [, ratios, minCaps, maxCaps, autoMaxCaps, steps, chatsBudgetRatio, chatsBudgetMinMB, customHeadroomDivisor] = /** @type {any[]} */ (DEFAULT_POLICY_SPEC[isAndroid ? 0 : 1]);
        defaultPolicies[key] = Object.freeze({
            isAndroid: Boolean(isAndroid),
            ratios: Object.freeze({ chats: ratios[0], worldinfo: ratios[1], thumbnails: ratios[2], presets: ratios[3], tokenizers: ratios[4] }),
            minCaps: toCapRecord(minCaps),
            maxCaps: toCapRecord(maxCaps),
            autoMaxCaps: toCapRecord(autoMaxCaps),
            steps: toCapRecord(steps),
            chatsBudgetRatio,
            chatsBudgetMinMB,
            customHeadroomDivisor,
        });
    }
    return /** @type {ServerRamPolicy} */ (defaultPolicies[key]);
}

/**
 * @param {Record<string, any> | null} [serverRam]
 * @returns {ServerRamPolicy}
 */
export function resolveServerCachePolicy(serverRam = null) {
    if (serverRam?.cachePolicy && typeof serverRam.cachePolicy === 'object' && serverRam.cachePolicy.ratios) {
        return serverRam.cachePolicy;
    }
    const key = serverRam?.isAndroid ? 'android' : 'desktop';
    if (liveServerPolicies[key]) return /** @type {ServerRamPolicy} */ (liveServerPolicies[key]);
    return getMinimalDefaultPolicy(Boolean(serverRam?.isAndroid));
}

/**
 * @param {number} budgetMB
 * @param {Record<string, any> | null} [serverRam]
 */
export function computeServerCacheCapsFromPolicy(budgetMB, serverRam = null) {
    const budget = Math.max(512, Number(budgetMB) || 4096);
    const pol = resolveServerCachePolicy(serverRam);
    return {
        chatsMB: Math.max(pol.minCaps.chatsMB, Math.min(pol.autoMaxCaps.chatsMB, Math.round(budget * pol.ratios.chats))),
        worldinfoBooks: Math.max(pol.minCaps.worldinfoBooks, Math.min(pol.autoMaxCaps.worldinfoBooks, Math.round(budget * pol.ratios.worldinfo))),
        thumbnailsMB: Math.max(pol.minCaps.thumbnailsMB, Math.min(pol.autoMaxCaps.thumbnailsMB, Math.round(budget * pol.ratios.thumbnails))),
        presetsMB: Math.max(pol.minCaps.presetsMB, Math.min(pol.autoMaxCaps.presetsMB, Math.round(budget * pol.ratios.presets))),
        tokenizersMax: Math.max(pol.minCaps.tokenizersMax, Math.min(pol.autoMaxCaps.tokenizersMax, Math.round(budget * pol.ratios.tokenizers))),
    };
}

/**
 * @param {number} budgetMB
 * @param {Record<string, any> | null} [serverRam]
 */
export function getServerCacheBoundsFromPolicy(budgetMB, serverRam = null) {
    const b = Number(budgetMB) || 4096;
    const pol = resolveServerCachePolicy(serverRam);
    return {
        chatsMax: Math.min(pol.maxCaps.chatsMB, Math.max(pol.chatsBudgetMinMB, Math.floor(b * pol.chatsBudgetRatio))),
        chatsStep: pol.steps.chatsMB,
        wiMax: pol.maxCaps.worldinfoBooks,
        thumbMax: pol.maxCaps.thumbnailsMB,
        presetMax: pol.maxCaps.presetsMB,
        tokMax: pol.maxCaps.tokenizersMax,
        tokStep: pol.steps.tokenizersMax,
    };
}

/**
 * @param {number} chatsMB
 * @param {number} maxChat
 * @returns {number}
 */
export function clampChatCapForBudget(chatsMB, maxChat) {
    if (chatsMB <= maxChat) return chatsMB;
    return maxChat >= 64 ? Math.floor(maxChat / 64) * 64 : Math.max(0, maxChat);
}

/** @param {any} s */
const escHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] || c));

/**
 * @param {number} bytes
 * @returns {string}
 */
function fmtBytesMB(bytes) {
    const b = Number(bytes) || 0;
    if (b >= 1048576) return `${(b / 1048576).toFixed(1)} MB`;
    if (b >= 1024) return `${Math.round(b / 1024)} KB`;
    return '0 KB';
}

/**
 * @param {number} hits
 * @param {number} misses
 * @returns {string}
 */
function fmtHitRate(hits, misses) {
    const h = Number(hits) || 0;
    const m = Number(misses) || 0;
    const tot = h + m;
    return tot > 0 ? ` • Trúng <b>${h.toLocaleString('vi-VN')}</b> (${Math.round((h / tot) * 100)}%)` : '';
}

/**
 * @returns {Promise<Record<string, string>>}
 */
async function getAuthPostHeaders() {
    try {
        const ctxHeaders = window.SillyTavern?.getContext?.()?.getRequestHeaders?.();
        if (ctxHeaders && typeof ctxHeaders === 'object') {
            return { 'Content-Type': 'application/json', ...ctxHeaders };
        }
    } catch {}
    /** @type {Record<string, string>} */
    const h = { 'Content-Type': 'application/json' };
    try {
        const r = await fetch('/csrf-token', { credentials: 'same-origin' });
        if (r.ok) {
            const j = await r.json().catch(() => null);
            if (j?.token) h['X-CSRF-Token'] = j.token;
        }
    } catch {}
    return h;
}

/**
 * @param {string} prefix
 * @param {number} val
 * @param {number} maxVal
 * @param {number | null} [stepVal]
 */
function syncMiniSlider(prefix, val, maxVal, stepVal = null) {
    const rEl = /** @type {HTMLInputElement | null} */ (document.getElementById(`st_sb_c_${prefix}_r`));
    const nEl = /** @type {HTMLInputElement | null} */ (document.getElementById(`st_sb_c_${prefix}_n`));
    if (rEl) {
        if (Number(rEl.max) !== maxVal) rEl.max = String(maxVal);
        if (stepVal && Number(rEl.step) !== stepVal) rEl.step = String(stepVal);
        if (document.activeElement !== rEl && Number(rEl.value) !== val) rEl.value = String(val);
    }
    if (nEl) {
        if (Number(nEl.max) !== maxVal) nEl.max = String(maxVal);
        if (stepVal && Number(nEl.step) !== stepVal) nEl.step = String(stepVal);
        if (document.activeElement !== nEl && Number(nEl.value) !== val) nEl.value = String(val);
    }
}

/**
 * Creates the server RAM & 5-cache management panel controller inside the ST-SpeedBoost drawer.
 * @param {{
 *   isMobileUa: boolean,
 *   hostRamCacheKey: string,
 *   getDetectedHostRamGB: () => number | null,
 *   setDetectedHostRamGB: (gb: number) => void,
 *   getDetectedServerRam: () => Record<string, any> | null,
 *   setDetectedServerRam: (srv: Record<string, any>) => void,
 *   onServerRamSynced?: (() => void) | null,
 *   hostname?: string,
 *   targetWindow?: any,
 *   targetStorage?: Storage | null,
 * }} options
 */
export function createServerRamPanelController({
    isMobileUa,
    hostRamCacheKey,
    getDetectedHostRamGB,
    setDetectedHostRamGB,
    getDetectedServerRam,
    setDetectedServerRam,
    onServerRamSynced,
    hostname = undefined,
    targetWindow = typeof window !== 'undefined' ? window : globalThis,
    targetStorage = typeof sessionStorage !== 'undefined' ? sessionStorage : null,
}) {
    /** @type {number | null} */
    let srvDraftBudgetMB = null;
    let srvDraftMode = 'auto';
    /** @type {Record<string, number> | null} */
    let srvDraftCaps = null;
    let srvWarnMsg = '';
    let srvWarnIsOk = false;
    let srvLastClampAt = 0;
    /** @type {Record<string, any> | null} */
    let lastSrvScanData = null;
    let srvScanInFlight = false;

    const calcServerCacheCaps = (mb) => computeServerCacheCapsFromPolicy(mb, getDetectedServerRam());
    const getServerCacheBounds = (budgetMB) => getServerCacheBoundsFromPolicy(budgetMB, getDetectedServerRam());

    function readActiveCapsFromServer(s) {
        const fallback = computeServerCacheCapsFromPolicy(s?.budgetMB || 4096, s);
        const c = s?.caches || {};
        return {
            chatsMB: Number.isFinite(c.chats?.maxBytes) ? Math.round(c.chats.maxBytes / 1048576) : fallback.chatsMB,
            worldinfoBooks: Number.isFinite(c.worldinfo?.maxEntries) ? Math.round(c.worldinfo.maxEntries) : fallback.worldinfoBooks,
            thumbnailsMB: Number.isFinite(c.thumbnails?.maxBytes) ? Math.round(c.thumbnails.maxBytes / 1048576) : fallback.thumbnailsMB,
            presetsMB: Number.isFinite(c.presets?.maxBytes) ? Math.round(c.presets.maxBytes / 1048576) : fallback.presetsMB,
            tokenizersMax: Number.isFinite(c.tokenizers?.maxEntries) ? Math.round(c.tokenizers.maxEntries) : fallback.tokenizersMax,
        };
    }

    function getEffectiveDraftCaps() {
        const b = Number(srvDraftBudgetMB ?? getDetectedServerRam()?.budgetMB ?? 4096);
        if (srvDraftMode === 'custom' && srvDraftCaps) return srvDraftCaps;
        return calcServerCacheCaps(b);
    }

    function isServerDraftDirty() {
        const s = getDetectedServerRam();
        if (!s) return false;
        if (srvDraftBudgetMB !== s.budgetMB) return true;
        if (srvDraftMode !== (s.cacheMode || 'auto')) return true;
        if (srvDraftMode === 'custom' && srvDraftCaps) {
            const live = readActiveCapsFromServer(s);
            return srvDraftCaps.chatsMB !== live.chatsMB
                || srvDraftCaps.worldinfoBooks !== live.worldinfoBooks
                || srvDraftCaps.thumbnailsMB !== live.thumbnailsMB
                || srvDraftCaps.presetsMB !== live.presetsMB
                || srvDraftCaps.tokenizersMax !== live.tokenizersMax;
        }
        return false;
    }

    function ingestServerRamData(data) {
        if (!data || !Number.isFinite(Number(data.server_rss_mb)) || Number(data.server_rss_mb) <= 0) return;
        const srvAndr = Boolean(data.server_is_android);
        const srvPolicy = (data.cache_policy && typeof data.cache_policy === 'object' && data.cache_policy.ratios)
            ? data.cache_policy
            : null;
        if (srvPolicy) {
            liveServerPolicies[srvAndr ? 'android' : 'desktop'] = srvPolicy;
        }
        setDetectedServerRam({
            isAndroid: srvAndr,
            runtime: typeof data.server_runtime === 'string' && data.server_runtime ? data.server_runtime : 'Node.js',
            hostRamGB: Number(data.host_ram_gb) || getDetectedHostRamGB() || 8,
            hostFreeGB: Number.isFinite(Number(data.host_free_gb)) ? Number(data.host_free_gb) : null,
            rssMB: Math.round(Number(data.server_rss_mb)),
            heapMB: Math.round(Number(data.server_heap_mb) || 0),
            limitMB: Math.round(Number(data.server_heap_limit_mb) || (srvAndr ? 1024 : 4096)),
            startupCeilingMB: Math.round(Number(data.server_startup_ceiling_mb) || Number(data.server_heap_limit_mb) || (srvAndr ? 1024 : 4096)),
            budgetMB: Math.round(Number(data.server_budget_mb) || Number(data.server_heap_limit_mb) || (srvAndr ? 1024 : 4096)),
            minMB: Math.round(Number(data.server_min_mb) || (srvAndr ? 512 : 1024)),
            recMB: Math.round(Number(data.server_rec_mb) || (srvAndr ? 1024 : 4096)),
            maxSafeMB: Math.round(Number(data.server_max_safe_mb) || (srvAndr ? 2048 : 8192)),
            cacheMode: data.cache_mode === 'custom' ? 'custom' : 'auto',
            cachePolicy: (data.cache_policy && typeof data.cache_policy === 'object') ? data.cache_policy : null,
            caches: (data.caches && typeof data.caches === 'object') ? data.caches : {},
            sqlite: (data.sqlite && typeof data.sqlite === 'object') ? data.sqlite : null,
        });
    }

    function refreshServerRamUi(msg, isOk = false) {
        if (typeof msg === 'string') {
            srvWarnMsg = msg;
            srvWarnIsOk = isOk;
        }
        if (typeof document === 'undefined') return;
        const tierEl = document.getElementById('st_sb_srv_tier');
        const rangeEl = /** @type {HTMLInputElement | null} */ (document.getElementById('st_sb_srv_range'));
        const numEl = /** @type {HTMLInputElement | null} */ (document.getElementById('st_sb_srv_num'));
        const applyBtn = /** @type {HTMLButtonElement | null} */ (document.getElementById('st_sb_srv_apply'));
        const warnEl = document.getElementById('st_sb_srv_warn');
        const infoEl = document.getElementById('st_sb_srv_info');
        const modeBarEl = document.getElementById('st_sb_srv_mode_bar');
        const modeLblEl = document.getElementById('st_sb_srv_mode_label');
        const autoBtnEl = document.getElementById('st_sb_srv_auto_btn');
        const cachesBoxEl = document.getElementById('st_sb_srv_caches_box');
        const summaryEl = document.getElementById('st_sb_srv_summary');
        if (!infoEl) return;

        const s = getDetectedServerRam();
        if (!s) {
            if (tierEl) tierEl.textContent = 'Đang đọc cấu hình Server ST...';
            infoEl.innerHTML = `<div style="opacity:0.78;">⏳ Đang lấy thông số RAM &amp; 5 kho cache từ server SillyTavern...</div>`;
            if (modeBarEl) modeBarEl.style.display = 'none';
            if (cachesBoxEl) cachesBoxEl.style.display = 'none';
            if (summaryEl) summaryEl.innerHTML = '';
            return;
        }

        const srvAndr = Boolean(s.isAndroid);
        const minMB = s.minMB || (srvAndr ? 512 : 1024);
        const maxSafeMB = s.maxSafeMB || (srvAndr ? 2048 : 8192);
        const recMB = s.recMB || (srvAndr ? 1024 : 4096);
        const stepMB = srvAndr ? 128 : 512;
        if (srvDraftBudgetMB === null) {
            srvDraftBudgetMB = Math.max(minMB, Math.min(maxSafeMB, s.budgetMB || recMB));
            srvDraftMode = s.cacheMode === 'custom' ? 'custom' : 'auto';
            srvDraftCaps = readActiveCapsFromServer(s);
        }
        const draftMB = Math.max(minMB, Math.min(maxSafeMB, srvDraftBudgetMB));
        const bounds5 = getServerCacheBounds(draftMB);
        const maxChatCap = bounds5.chatsMax;
        if (srvDraftMode === 'custom' && srvDraftCaps && srvDraftCaps.chatsMB > maxChatCap) {
            srvDraftCaps.chatsMB = clampChatCapForBudget(srvDraftCaps.chatsMB, maxChatCap);
        }
        const caps = getEffectiveDraftCaps();
        const isDirty = isServerDraftDirty();

        if (tierEl) {
            const maxSafeLabel = maxSafeMB >= 1024 ? `${(maxSafeMB / 1024).toFixed(maxSafeMB % 1024 === 0 ? 0 : 1)} GB` : `${maxSafeMB} MB`;
            const platPrefix = srvAndr ? 'Android Termux • ' : '';
            tierEl.textContent = `${platPrefix}${s.hostRamGB || '?'} GB RAM • ${s.runtime || 'Node.js'} • Trần an toàn: ${maxSafeMB.toLocaleString('vi-VN')} MB (${maxSafeLabel})`;
        }
        if (rangeEl) {
            rangeEl.min = String(minMB);
            rangeEl.max = String(maxSafeMB);
            rangeEl.step = String(stepMB);
            if (document.activeElement !== rangeEl && Number(rangeEl.value) !== draftMB) rangeEl.value = String(draftMB);
        }
        if (numEl) {
            numEl.min = String(minMB);
            numEl.max = String(maxSafeMB);
            numEl.step = String(stepMB);
            if (document.activeElement !== numEl && Number(numEl.value) !== draftMB) numEl.value = String(draftMB);
        }
        if (applyBtn) {
            applyBtn.classList.toggle('is-dirty', isDirty);
            applyBtn.textContent = isDirty ? '💾 Áp dụng*' : '💾 Áp dụng';
        }
        if (warnEl) {
            if (srvWarnMsg) {
                warnEl.textContent = srvWarnMsg;
                warnEl.classList.add('is-show');
                warnEl.classList.toggle('is-ok', !!srvWarnIsOk);
            } else {
                warnEl.textContent = '';
                warnEl.classList.remove('is-show', 'is-ok');
            }
        }

        const hostRamMB = Math.max(1024, (s.hostRamGB || 8) * 1024);
        const draftGB = (draftMB / 1024).toFixed(1);
        const draftPctHost = ((draftMB / hostRamMB) * 100).toFixed(1);
        const remainHostGB = Math.max(0, ((hostRamMB - draftMB) / 1024)).toFixed(1);
        const rssPctBudget = ((s.rssMB / Math.max(1, s.budgetMB)) * 100).toFixed(1);
        const rssPctHost = ((s.rssMB / hostRamMB) * 100).toFixed(1);
        const tabHeapMB = performance?.memory?.usedJSHeapSize ? +(performance.memory.usedJSHeapSize / 1048576).toFixed(1) : null;
        const tabCmp = tabHeapMB !== null ? ` • Tab ST đang dùng <b>${tabHeapMB} MB</b>` : '';
        const freeHostStr = Number.isFinite(s.hostFreeGB) ? `, trống <b>${s.hostFreeGB} GB</b>` : '';
        const dirtyTag = isDirty ? ` <span style="color:#fcd34d;">(chưa bấm 💾 Áp dụng)</span>` : '';
        const restartTag = (s.startupCeilingMB && s.budgetMB > s.startupCeilingMB)
            ? ` <span style="color:#fcd34d;">(5 cache đã áp dụng nóng • khởi động lại ST để mở trần cứng ${s.startupCeilingMB.toLocaleString('vi-VN')} → ${s.budgetMB.toLocaleString('vi-VN')} MB)</span>`
            : '';

        let topHtml = '';
        topHtml += `<div>• <b>Trần RAM tổng (${draftMB.toLocaleString('vi-VN')} MB = ${draftGB} GB):</b> tối đa <b>${draftPctHost}%</b> RAM máy (${s.hostRamGB || '?'} GB) • chừa <b>${remainHostGB} GB</b> cho OS &amp; trình duyệt <span style="color:#6ee7b7;">(0 MB tab ST • 0 MB VRAM)</span>${dirtyTag}.</div>`;
        topHtml += `<div>• <b>Server ST (${escHtml(s.runtime || 'Node.js')}) thực tế:</b> <b>${s.rssMB.toLocaleString('vi-VN')} MB</b> / trần <b>${s.budgetMB.toLocaleString('vi-VN')} MB</b> (${rssPctBudget}%) • chiếm <b>${rssPctHost}%</b> RAM máy${freeHostStr}${tabCmp}.${restartTag}</div>`;
        infoEl.innerHTML = topHtml;

        const c = s.caches || {};
        const hasLiveBus = Object.keys(c).length > 0;
        if (!hasLiveBus) {
            if (modeBarEl) modeBarEl.style.display = 'none';
            if (cachesBoxEl) cachesBoxEl.style.display = 'none';
            if (summaryEl) summaryEl.innerHTML = `<div style="color:#fcd34d;">• <b>Lưu ý:</b> Khởi động lại ST (sau khi chạy ST-LagFix Optimizer v1.6.1+) để bật kéo riêng từng kho trong 5 kho RAM Cache trực tiếp tại đây.</div>`;
            return;
        }

        if (modeBarEl) modeBarEl.style.display = 'flex';
        if (cachesBoxEl) cachesBoxEl.style.display = 'flex';
        if (modeLblEl) {
            modeLblEl.textContent = srvDraftMode === 'custom'
                ? '🎛️ 5 kho RAM Cache — Đang tùy chỉnh riêng từng kho (kéo về 0 để tắt):'
                : '🔄 5 kho RAM Cache — Tự chia theo Trần RAM (kéo bất kỳ kho nào để tùy chỉnh riêng):';
        }
        if (autoBtnEl) autoBtnEl.style.display = srvDraftMode === 'custom' ? 'inline-block' : 'none';

        const cChat = c.chats || {};
        const cWi = c.worldinfo || {};
        const cThumb = c.thumbnails || {};
        const cPre = c.presets || {};
        const cTok = c.tokenizers || {};

        const offBadge = `<span style="color:#94a3b8;">(TẮT)</span>`;
        const setLine = (id, html) => { const el = document.getElementById(id); if (el) el.innerHTML = html; };

        const chatUsedMB = (cChat.usedBytes || 0) / 1048576;
        const thumbUsedMB = (cThumb.usedBytes || 0) / 1048576;
        const preUsedMB = (cPre.usedBytes || 0) / 1048576;
        const chatZstdTxt = (cChat.zstdEntries > 0) ? ` • zstd:${cChat.zstdEntries} (-${fmtBytesMB(cChat.zstdSavedBytes)})` : '';
        const wiZstdTxt = (cWi.zstdEntries > 0) ? ` • zstd:${cWi.zstdEntries} (-${fmtBytesMB(cWi.zstdSavedBytes)})` : '';
        setLine('st_sb_c_chats_s', `💬 <b>Hot Chat JSON:</b> ${caps.chatsMB === 0 ? offBadge : `<b>${fmtBytesMB(cChat.usedBytes)}</b> / <b>${caps.chatsMB.toLocaleString('vi-VN')} MB</b> (${((chatUsedMB / Math.max(1, caps.chatsMB)) * 100).toFixed(1)}%)`} • ${cChat.entries || 0} chat (+${cChat.metaEntries || 0} mục lục)${chatZstdTxt}${fmtHitRate(cChat.hits, cChat.misses)}`);
        setLine('st_sb_c_wi_s', `📖 <b>Worldbook thô:</b> ${caps.worldinfoBooks === 0 ? offBadge : `<b>${cWi.entries || 0} / ${caps.worldinfoBooks.toLocaleString('vi-VN')}</b> cuốn (~${fmtBytesMB(cWi.usedBytes)} • ${cWi.metaEntries || 0} mục lục)`}${wiZstdTxt}${fmtHitRate(cWi.hits, cWi.misses)}`);
        setLine('st_sb_c_thumb_s', `🖼️ <b>Ảnh Thumbnail/Avatar:</b> ${caps.thumbnailsMB === 0 ? offBadge : `<b>${fmtBytesMB(cThumb.usedBytes)}</b> / <b>${caps.thumbnailsMB.toLocaleString('vi-VN')} MB</b> (${((thumbUsedMB / Math.max(1, caps.thumbnailsMB)) * 100).toFixed(1)}%)`} • ${cThumb.entries || 0} ảnh${fmtHitRate(cThumb.hits, cThumb.misses)}`);
        setLine('st_sb_c_preset_s', `⚙️ <b>OpenAI Presets Lazy:</b> ${caps.presetsMB === 0 ? offBadge : `<b>${fmtBytesMB(cPre.usedBytes)}</b> / <b>${caps.presetsMB.toLocaleString('vi-VN')} MB</b> (${((preUsedMB / Math.max(1, caps.presetsMB)) * 100).toFixed(1)}%)`} • ${cPre.entries || 0} preset${fmtHitRate(cPre.hits, cPre.misses)}`);
        setLine('st_sb_c_tok_s', `🔢 <b>Tokenizer SHA-256:</b> ${caps.tokenizersMax === 0 ? offBadge : `<b>${(cTok.entries || 0).toLocaleString('vi-VN')} / ${caps.tokenizersMax.toLocaleString('vi-VN')}</b> mục (~${fmtBytesMB(cTok.usedBytes)})`}${fmtHitRate(cTok.hits, cTok.misses)}`);

        syncMiniSlider('chats', caps.chatsMB, bounds5.chatsMax, bounds5.chatsStep);
        syncMiniSlider('wi', caps.worldinfoBooks, bounds5.wiMax, 10);
        syncMiniSlider('thumb', caps.thumbnailsMB, bounds5.thumbMax, 8);
        syncMiniSlider('preset', caps.presetsMB, bounds5.presetMax, 16);
        syncMiniSlider('tok', caps.tokenizersMax, bounds5.tokMax, bounds5.tokStep);

        const avgWiMB = (lastSrvScanData && lastSrvScanData.worlds?.count > 0 && lastSrvScanData.worlds?.mb > 0)
            ? (lastSrvScanData.worlds.mb / lastSrvScanData.worlds.count)
            : 1.15;
        const totalCacheUsedBytes = (cChat.usedBytes || 0) + (cWi.usedBytes || 0) + (cThumb.usedBytes || 0) + (cPre.usedBytes || 0) + (cTok.usedBytes || 0);
        const estMax5MB = Math.round(caps.chatsMB + (caps.worldinfoBooks * avgWiMB) + caps.thumbnailsMB + caps.presetsMB + ((caps.tokenizersMax * 180) / 1048576));
        const pctOfCeiling = ((estMax5MB / Math.max(1, draftMB)) * 100).toFixed(1);
        const safeCeilingLimit = Math.round(draftMB * 0.78);
        const headroomNote = estMax5MB > safeCeilingLimit
            ? ` <span style="color:#fcd34d;">(⚠️ vượt ~78% Trần RAM ${draftMB.toLocaleString('vi-VN')} MB — nên tăng Trần tổng lên ≥ ${Math.min(maxSafeMB, Math.ceil((estMax5MB / 0.72) / stepMB) * stepMB).toLocaleString('vi-VN')} MB hoặc giảm bớt 1 kho)</span>`
            : ` <span style="color:#6ee7b7;">(an toàn trong Trần RAM • 0 MB trình duyệt)</span>`;
        if (summaryEl) {
            summaryEl.innerHTML = `<div>• <b>Tổng 5 kho:</b> đang dùng <b>${fmtBytesMB(totalCacheUsedBytes)}</b> • Trần 5 kho đang đặt ~<b>${estMax5MB.toLocaleString('vi-VN')} MB</b> (<b>${pctOfCeiling}%</b> Trần Server)${headroomNote}.</div>`;
        }

        const sqlEl = document.getElementById('st_sb_sqlite_summary');
        const ftsBox = document.getElementById('st_sb_wi_fts_box');
        const sq = s.sqlite;
        if (typeof window !== 'undefined') window.__ST_SQLITE_STATS__ = sq || null;
        if (sqlEl) {
            if (sq && sq.available) {
                const t = sq.tables || {};
                const h = sq.hits || {};
                const totalSqlHits = (h.chat || 0) + (h.worldinfo || 0) + (h.token || 0) + (h.char || 0);
                const sbTxt = sq.safetyBackups > 0 ? ` • 🛡️ <b>Lá chắn Save: ${sq.safetyBackups}</b>` : ' • 🛡️ Lá chắn Save: BẬT';
                const jmTxt = sq.journalMode ? `/${String(sq.journalMode).toUpperCase()}` : '';
                const vInfo = sq.vault || {};
                const vaultTxt = vInfo.count > 0
                    ? ` • 📦 Vault ${escHtml(vInfo.codec || 'zstd')}: <b>${vInfo.count}</b> mốc (${fmtBytesMB(vInfo.compBytes)} ← ${fmtBytesMB(vInfo.rawBytes)}, gọn <b>${vInfo.savedPct}%</b>)`
                    : ` • 📦 Vault ${escHtml(vInfo.codec || 'zstd')}: sẵn sàng`;
                let wiLruTxt = '';
                try {
                    const lru = window.__ST_WI_LRU_STATS__?.();
                    if (lru) wiLruTxt = ` • 📚 WB Tab: <b>${lru.size}/${lru.maxBooks}</b> (ghim ${lru.pinnedCount}${lru.evicted > 0 ? `, giải phóng ${lru.evicted}` : ''})`;
                } catch {}
                const ftsStateTxt = sq.fts5Enabled
                    ? `<span style="color:#6ee7b7;">BẬT</span>`
                    : `<span style="color:#fbbf24;">TẮT</span>`;
                const hwReason = sq.fts5HwInfo?.reason ? ` (${escHtml(sq.fts5HwInfo.reason)})` : '';
                const ftsCountTxt = sq.fts5Available
                    ? ` • 🔎 FTS5: ${ftsStateTxt} [Chat:${t.chat_fts || 0}, WB:${t.worldinfo_fts_books || 0}]`
                    : '';
                const ftsModeSel = sq.fts5Available
                    ? `<select id="st_sb_sqlite_fts_sel" class="text_pole" style="width:auto;margin:0;padding:2px 6px;font-size:11.5px;" title="Tự động: BẬT trên PC, TẮT mặc định trên Android để tiết kiệm bộ nhớ (tự lùi về chuỗi con khi FTS5 không khớp đầu từ)">
                         <option value="auto"${sq.fts5Mode === 'auto' ? ' selected' : ''}>FTS5: Tự động${hwReason}</option>
                         <option value="on"${sq.fts5Mode === 'on' ? ' selected' : ''}>FTS5: Luôn BẬT</option>
                         <option value="off"${sq.fts5Mode === 'off' ? ' selected' : ''}>FTS5: TẮT (gọn đĩa)</option>
                       </select>`
                    : '';
                sqlEl.style.display = 'block';
                sqlEl.innerHTML = `<div style="display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap;"><span>🗄️ <b>SQLite L2 (${escHtml(sq.engine)} v${escHtml(sq.sqliteVersion || '?')}${escHtml(jmTxt)}):</b> <b>${fmtBytesMB(sq.dbSizeBytes)}</b> • Chat:${t.chat_meta || 0} • WB:${t.worldinfo_meta || 0} • Card:${t.char_shallow || 0} • Token:${(t.token_cache || 0).toLocaleString('vi-VN')} • Hit:${totalSqlHits.toLocaleString('vi-VN')}${ftsCountTxt}${vaultTxt}${wiLruTxt}${sbTxt}</span><span style="display:inline-flex;gap:5px;align-items:center;flex-wrap:wrap;">${ftsModeSel}<button type="button" class="st-sb-srv-auto-btn" id="st_sb_vault_toggle_btn" title="Xem & khôi phục các mốc backup chat nén zstd trong SQLite Vault (xuất an toàn sang thư mục Backups)">📦 Vault (${vInfo.count || 0})</button><button type="button" class="st-sb-srv-auto-btn" id="st_sb_sqlite_clear_btn" title="Xóa & tạo lại file index SQLite phụ (giữ nguyên 100% chat/thẻ/WB gốc và Kho Backup Vault)">🧹 Làm mới Index</button></span></div>`;
                document.getElementById('st_sb_sqlite_clear_btn')?.addEventListener('click', () => clearSqliteIndex());
                document.getElementById('st_sb_sqlite_fts_sel')?.addEventListener('change', (e) => setSqliteFtsMode(/** @type {HTMLSelectElement | null} */ (e.target)?.value || 'auto'));
                document.getElementById('st_sb_vault_toggle_btn')?.addEventListener('click', () => toggleVaultList());
                if (ftsBox) ftsBox.style.display = sq.fts5Enabled ? 'block' : 'none';
            } else if (sq && !sq.available) {
                const sbTxt = sq.safetyBackups > 0 ? ` • 🛡️ <b>Lá chắn Save: ${sq.safetyBackups}</b>` : ' • 🛡️ Lá chắn Save: ĐANG BẬT (độc lập)';
                sqlEl.style.display = 'block';
                sqlEl.innerHTML = `<span style="opacity:0.85;">🗄️ <b>SQLite L2:</b> Tắt (cần Node ≥ 22.13 hoặc Bun — đang chạy RAM Cache chuẩn)${sbTxt}.</span>`;
                if (ftsBox) ftsBox.style.display = 'none';
            } else {
                sqlEl.style.display = 'none';
                if (ftsBox) ftsBox.style.display = 'none';
            }
        }
    }

    /** @type {any} */
    let sliderRafId = null;
    let sliderRafIsTimer = false;
    let pendingSliderWarn = '';
    let pendingSliderIsOk = false;

    function cancelSliderRefresh() {
        if (sliderRafId === null) return;
        if (!sliderRafIsTimer && typeof cancelAnimationFrame === 'function') {
            try { cancelAnimationFrame(sliderRafId); } catch {}
        } else {
            clearTimeout(sliderRafId);
        }
        sliderRafId = null;
        sliderRafIsTimer = false;
    }

    function scheduleSliderRefresh(warn, isOk) {
        pendingSliderWarn = warn;
        pendingSliderIsOk = isOk;
        if (sliderRafId !== null) return;
        const run = () => {
            sliderRafId = null;
            sliderRafIsTimer = false;
            refreshServerRamUi(pendingSliderWarn, pendingSliderIsOk);
        };
        if (typeof requestAnimationFrame === 'function') {
            sliderRafIsTimer = false;
            sliderRafId = requestAnimationFrame(run);
        } else {
            sliderRafIsTimer = true;
            sliderRafId = setTimeout(run, 16);
        }
    }

    function updateServerRamDraft(rawVal, fromTyping = false, fromDrag = false) {
        const curSrv = getDetectedServerRam();
        if (!curSrv) return;
        if (fromTyping && String(rawVal ?? '').trim() === '') return;
        const parsed = Math.round(Number(rawVal));
        if (!Number.isFinite(parsed) || parsed <= 0) {
            if (!fromTyping) refreshServerRamUi();
            return;
        }
        const minMB = curSrv.minMB || (isMobileUa ? 512 : 1024);
        const maxSafeMB = curSrv.maxSafeMB || 8192;
        let warn = '';
        let clamped = parsed;
        let wasClamped = false;
        if (parsed > maxSafeMB) {
            clamped = maxSafeMB;
            wasClamped = true;
            srvLastClampAt = Date.now();
            warn = `⚠️ Máy ${curSrv.hostRamGB || '?'} GB RAM chỉ cho phép đặt Trần RAM Server ST tối đa ${maxSafeMB.toLocaleString('vi-VN')} MB (${(maxSafeMB / 1024).toFixed(1)} GB) để chừa RAM an toàn cho hệ điều hành & trình duyệt — đã tự khóa về ${maxSafeMB.toLocaleString('vi-VN')} MB!`;
        } else if (parsed < minMB && !fromTyping) {
            clamped = minMB;
            wasClamped = true;
            srvLastClampAt = Date.now();
            warn = `⚠️ Trần RAM Server tối thiểu là ${minMB.toLocaleString('vi-VN')} MB để SillyTavern chạy ổn định — đã tự đặt về ${minMB.toLocaleString('vi-VN')} MB.`;
        } else if (!fromTyping && (parsed === maxSafeMB || parsed === minMB) && srvWarnMsg && !srvWarnIsOk && (Date.now() - srvLastClampAt < 5000)) {
            warn = srvWarnMsg;
        }
        srvDraftBudgetMB = clamped;
        if (srvDraftMode !== 'custom') {
            srvDraftCaps = calcServerCacheCaps(clamped);
        } else if (srvDraftCaps) {
            const maxChat = getServerCacheBounds(clamped).chatsMax;
            srvDraftCaps.chatsMB = clampChatCapForBudget(srvDraftCaps.chatsMB, maxChat);
        }
        const rEl = /** @type {HTMLInputElement | null} */ (document.getElementById('st_sb_srv_range'));
        const nEl = /** @type {HTMLInputElement | null} */ (document.getElementById('st_sb_srv_num'));
        if (rEl && !fromDrag) rEl.value = String(clamped);
        if (nEl && (!fromTyping || wasClamped)) nEl.value = String(clamped);
        if (fromDrag) {
            scheduleSliderRefresh(warn, false);
            return;
        }
        cancelSliderRefresh();
        refreshServerRamUi(warn, false);
        if (lastSrvScanData) renderServerScanBox(lastSrvScanData);
    }

    function updateSingleCacheDraft(field, prefix, maxVal, rawVal, fromTyping = false, fromDrag = false) {
        const curSrv = getDetectedServerRam();
        if (!curSrv) return;
        if (fromTyping && String(rawVal ?? '').trim() === '') return;
        const parsed = Math.round(Number(rawVal));
        if (!Number.isFinite(parsed) || parsed < 0) {
            if (!fromTyping) refreshServerRamUi();
            return;
        }
        const clamped = Math.max(0, Math.min(maxVal, parsed));
        const wasClamped = parsed > maxVal;
        if (!srvDraftCaps || srvDraftMode !== 'custom') {
            srvDraftCaps = { ...getEffectiveDraftCaps() };
        }
        srvDraftMode = 'custom';
        srvDraftCaps[field] = clamped;
        const rEl = /** @type {HTMLInputElement | null} */ (document.getElementById(`st_sb_c_${prefix}_r`));
        const nEl = /** @type {HTMLInputElement | null} */ (document.getElementById(`st_sb_c_${prefix}_n`));
        if (rEl && !fromDrag && document.activeElement !== rEl) rEl.value = String(clamped);
        if (nEl && (!fromTyping || wasClamped)) nEl.value = String(clamped);
        const warn = wasClamped
            ? `⚠️ Hạn mức tối đa an toàn cho kho này (ở Trần RAM ${(srvDraftBudgetMB || curSrv.budgetMB).toLocaleString('vi-VN')} MB) là ${maxVal.toLocaleString('vi-VN')} — đã tự khóa về ${maxVal.toLocaleString('vi-VN')}.`
            : '';
        if (fromDrag) {
            scheduleSliderRefresh(warn, false);
            return;
        }
        cancelSliderRefresh();
        refreshServerRamUi(warn, false);
        if (lastSrvScanData) renderServerScanBox(lastSrvScanData);
    }

    /**
     * @param {{ budgetMB?: number, mode?: string, caches?: Record<string, any> }} [opts]
     */
    async function applyServerRamBudget(opts = {}) {
        const curSrv = getDetectedServerRam();
        if (!curSrv) return;
        const budgetMB = typeof opts.budgetMB === 'number' && Number.isFinite(opts.budgetMB) ? Math.round(opts.budgetMB) : Number(srvDraftBudgetMB ?? curSrv.budgetMB);
        const mode = opts.mode || srvDraftMode || 'auto';
        const cachesPayload = mode === 'custom' ? (opts.caches || getEffectiveDraftCaps()) : undefined;
        const applyBtn = /** @type {HTMLButtonElement | null} */ (document.getElementById('st_sb_srv_apply'));
        if (applyBtn) {
            applyBtn.disabled = true;
            applyBtn.textContent = '⏳ Đang lưu...';
        }
        try {
            const headers = await getAuthPostHeaders();
            const resp = await fetchPluginWithFallback('/api/plugins/st-lagfix-server/server-ram', '/api/worldinfo/server-ram', {
                method: 'POST',
                credentials: 'same-origin',
                headers,
                body: JSON.stringify({ budget_mb: budgetMB, mode, ...(cachesPayload ? { caches: cachesPayload } : {}) }),
            });
            const data = await resp.json().catch(() => null);
            if (!resp.ok || !data?.ok) {
                refreshServerRamUi(`❌ Không cập nhật được Trần RAM Server (${data?.error || 'Hãy chạy ST-LagFix Optimizer v1.6.1+ & khởi động lại ST'}).`, false);
                return;
            }
            ingestServerRamData(data);
            srvDraftBudgetMB = data.server_budget_mb;
            srvDraftMode = data.cache_mode === 'custom' ? 'custom' : 'auto';
            srvDraftCaps = readActiveCapsFromServer(getDetectedServerRam());
            const lTxt = Array.isArray(data.updated_launchers) && data.updated_launchers.length
                ? ` & đồng bộ ${data.updated_launchers.join(', ')}`
                : '';
            const modeTxt = srvDraftMode === 'custom'
                ? 'theo mức TÙY CHỈNH RIÊNG 5 kho (đã lưu st-server-ram.json cho cả Node & Bun)'
                : `tự chia đều ở mức ${data.server_budget_mb.toLocaleString('vi-VN')} MB (${(data.server_budget_mb / 1024).toFixed(1)} GB)`;
            const rTxt = data.needs_restart_for_hard_cap
                ? ` — Khởi động lại ST 1 lần để nâng trần cứng ${data.server_startup_ceiling_mb.toLocaleString('vi-VN')} → ${data.server_budget_mb.toLocaleString('vi-VN')} MB`
                : '';
            refreshServerRamUi(`✅ Đã áp dụng NGAY ${modeTxt}${lTxt}!${rTxt}`, true);
            onServerRamSynced?.();
            if (lastSrvScanData) renderServerScanBox(lastSrvScanData);
        } catch (err) {
            refreshServerRamUi(`❌ Lỗi kết nối khi lưu Trần RAM: ${err?.message || err}`, false);
        } finally {
            if (applyBtn) applyBtn.disabled = false;
            refreshServerRamUi();
        }
    }

    function renderServerScanBox(res) {
        const box = document.getElementById('st_sb_srv_scan_box');
        if (!box) return;
        if (!res) {
            box.innerHTML = `<span style="opacity:0.78;">📊 Bấm <b>📊 Quét kho</b> để đo dung lượng thật kho Chat, Worldbook, Thumbnail &amp; Preset trên đĩa và tự chia vừa khít từng kho.</span>`;
            return;
        }
        const caps = getEffectiveDraftCaps();
        const chatFit = res.chats.mb <= caps.chatsMB
            ? `<span style="color:#6ee7b7;">✅ Đủ ôm 100%</span>`
            : `<span style="color:#fcd34d;">⚠️ Hạn mức ${caps.chatsMB.toLocaleString('vi-VN')} MB (ôm ~${Math.min(99, Math.round((caps.chatsMB / Math.max(1, res.chats.mb)) * 100))}%)</span>`;
        const wiFit = res.worlds.count <= caps.worldinfoBooks
            ? `<span style="color:#6ee7b7;">✅ Đủ ôm 100%</span>`
            : `<span style="color:#fcd34d;">⚠️ Hạn mức ${caps.worldinfoBooks.toLocaleString('vi-VN')} cuốn</span>`;
        const thFit = res.thumbnails.mb <= caps.thumbnailsMB
            ? `<span style="color:#6ee7b7;">✅ Đủ ôm 100%</span>`
            : `<span style="color:#fcd34d;">⚠️ Hạn mức ${caps.thumbnailsMB.toLocaleString('vi-VN')} MB</span>`;
        const preFit = res.presets.mb <= caps.presetsMB
            ? `<span style="color:#6ee7b7;">✅ Đủ ôm 100%</span>`
            : `<span style="color:#fcd34d;">⚠️ Hạn mức ${caps.presetsMB.toLocaleString('vi-VN')} MB</span>`;

        const liveSrv = getDetectedServerRam();
        const liveCaps = liveSrv ? readActiveCapsFromServer(liveSrv) : caps;
        const allAlreadyFit = res.chats.mb <= liveCaps.chatsMB
            && res.worlds.count <= liveCaps.worldinfoBooks
            && res.thumbnails.mb <= liveCaps.thumbnailsMB
            && res.presets.mb <= liveCaps.presetsMB;

        let fitHtml = '';
        if (res.suggested_custom && res.suggested_custom_budget_mb) {
            const sc = res.suggested_custom;
            const scB = res.suggested_custom_budget_mb;
            fitHtml = allAlreadyFit
                ? `<span style="color:#6ee7b7;">✅ 5 kho hiện tại đã đủ ôm 100%!</span> <button type="button" class="st-sb-wi-fit-btn" id="st_sb_srv_fit_custom" title="Chat ${sc.chatsMB}MB • WB ${sc.worldinfoBooks} • Ảnh ${sc.thumbnailsMB}MB • Preset ${sc.presetsMB}MB">⚡ Tối ưu gọn từng kho (${(scB / 1024).toFixed(1)} GB)</button>`
                : `<button type="button" class="st-sb-wi-fit-btn" id="st_sb_srv_fit_custom" title="Chat ${sc.chatsMB}MB • WB ${sc.worldinfoBooks} • Ảnh ${sc.thumbnailsMB}MB • Preset ${sc.presetsMB}MB">⚡ Chia vừa khít 100% từng kho (${(scB / 1024).toFixed(1)} GB)</button>`;
        } else {
            const sugMB = res.suggested_budget_mb;
            fitHtml = `<button type="button" class="st-sb-wi-fit-btn" id="st_sb_srv_fit_auto" data-srv-fit="${sugMB}">⚡ Đặt vừa ôm 100% (${sugMB.toLocaleString('vi-VN')} MB)</button>`;
        }

        const lines = [
            `<div>💬 <b>Kho Chat trên đĩa:</b> <b>${res.chats.count.toLocaleString('vi-VN')}</b> file (<b>${res.chats.mb.toLocaleString('vi-VN')} MB</b>) — ${chatFit}</div>`,
            `<div>📖 <b>Kho Worldbook trên đĩa:</b> <b>${res.worlds.count.toLocaleString('vi-VN')}</b> cuốn (<b>${res.worlds.mb.toLocaleString('vi-VN')} MB</b>) — ${wiFit}</div>`,
            `<div>🖼️ <b>Kho Thumbnail trên đĩa:</b> <b>${res.thumbnails.count.toLocaleString('vi-VN')}</b> ảnh (<b>${res.thumbnails.mb.toLocaleString('vi-VN')} MB</b>) — ${thFit}</div>`,
            `<div>⚙️ <b>Kho OpenAI Presets trên đĩa:</b> <b>${res.presets.count.toLocaleString('vi-VN')}</b> preset (<b>${res.presets.mb.toLocaleString('vi-VN')} MB</b>) — ${preFit}</div>`,
            `<div>📌 <b>Tổng kho trên đĩa:</b> <b>${res.total_cacheable_mb.toLocaleString('vi-VN')} MB</b>${res.characters?.count ? ` (+ ${res.characters.count} thẻ PNG = ${res.characters.mb} MB)` : ''} — ${fitHtml}</div>`,
        ];
        box.innerHTML = lines.join('');
        box.querySelector('#st_sb_srv_fit_custom')?.addEventListener('click', () => {
            if (!res.suggested_custom || !res.suggested_custom_budget_mb) return;
            srvDraftBudgetMB = res.suggested_custom_budget_mb;
            srvDraftMode = 'custom';
            srvDraftCaps = { ...res.suggested_custom };
            refreshServerRamUi('', false);
            applyServerRamBudget({ budgetMB: res.suggested_custom_budget_mb, mode: 'custom', caches: { ...res.suggested_custom } });
        });
        box.querySelector('#st_sb_srv_fit_auto')?.addEventListener('click', (ev) => {
            const targetVal = Number(/** @type {Element | null} */ (ev.currentTarget)?.getAttribute('data-srv-fit'));
            if (Number.isFinite(targetVal) && targetVal > 0) {
                srvDraftMode = 'auto';
                updateServerRamDraft(targetVal, false);
                applyServerRamBudget({ budgetMB: targetVal, mode: 'auto' });
            }
        });
    }

    async function runServerRamScan() {
        const box = document.getElementById('st_sb_srv_scan_box');
        if (srvScanInFlight) return;
        srvScanInFlight = true;
        if (box) box.innerHTML = `<span style="opacity:0.8;">⏳ Đang quét dung lượng kho Chat, Worldbook, Thumbnail &amp; Preset trên đĩa...</span>`;
        try {
            const headers = await getAuthPostHeaders();
            const resp = await fetchPluginWithFallback('/api/plugins/st-lagfix-server/server-ram-scan', '/api/worldinfo/server-ram-scan', {
                method: 'POST',
                credentials: 'same-origin',
                headers,
                body: '{}',
            });
            const data = await resp.json().catch(() => null);
            if (!resp.ok || !data?.ok) {
                if (box) box.innerHTML = `<span style="color:#fcd34d;">⚠️ Chạy lại ST-LagFix Optimizer v1.6.0+ &amp; khởi động lại ST để bật chức năng quét kho dữ liệu server.</span>`;
                return;
            }
            lastSrvScanData = data;
            renderServerScanBox(data);
        } catch (err) {
            if (box) box.innerHTML = `<span style="color:#fca5a5;">❌ Không quét được kho đĩa: ${escHtml(err?.message || err)}</span>`;
        } finally {
            srvScanInFlight = false;
        }
    }

    async function clearServerRamCaches() {
        try {
            const headers = await getAuthPostHeaders();
            const resp = await fetchPluginWithFallback('/api/plugins/st-lagfix-server/server-ram-clear', '/api/worldinfo/server-ram-clear', {
                method: 'POST',
                credentials: 'same-origin',
                headers,
                body: '{}',
            });
            const data = await resp.json().catch(() => null);
            if (!resp.ok || !data?.ok) {
                refreshServerRamUi('⚠️ Không xóa được cache server (hãy cập nhật ST-LagFix Optimizer v1.6.0+).', false);
                return;
            }
            ingestServerRamData(data);
            refreshServerRamUi(`🧹 Đã giải phóng sạch cả 5 kho RAM Cache trên Server ST (RSS hiện tại: ${data.server_rss_mb.toLocaleString('vi-VN')} MB).`, true);
            onServerRamSynced?.();
        } catch (err) {
            refreshServerRamUi(`❌ Lỗi khi xóa cache server: ${err?.message || err}`, false);
        }
    }

    async function setSqliteFtsMode(mode) {
        try {
            const headers = await getAuthPostHeaders();
            const resp = await fetchPluginWithFallback('/api/plugins/st-lagfix-server/sqlite-fts', '/api/worldinfo/sqlite-fts', {
                method: 'POST',
                credentials: 'same-origin',
                headers,
                body: JSON.stringify({ mode }),
            });
            const data = await resp.json().catch(() => null);
            if (!resp.ok || !data?.ok) {
                refreshServerRamUi('⚠️ Không đổi được chế độ FTS5.', false);
                return;
            }
            ingestServerRamData(data);
            const on = Boolean(data.sqlite?.fts5Enabled);
            refreshServerRamUi(on ? '🔎 Đã BẬT siêu tìm kiếm FTS5 (Chat & Worldbook).' : '🧹 Đã TẮT FTS5 và thu gọn dung lượng đĩa ngay lập tức.', true);
        } catch (err) {
            refreshServerRamUi(`❌ Lỗi khi đổi chế độ FTS5: ${err?.message || err}`, false);
        }
    }

    async function restoreVaultSnapshot(id, btn) {
        const msgEl = document.getElementById('st_sb_vault_msg');
        if (btn) btn.disabled = true;
        try {
            const headers = await getAuthPostHeaders();
            const resp = await fetchPluginWithFallback('/api/plugins/st-lagfix-server/sqlite-vault-restore', '/api/worldinfo/sqlite-vault-restore', {
                method: 'POST',
                credentials: 'same-origin',
                headers,
                body: JSON.stringify({ id: Number(id) }),
            });
            const data = await resp.json().catch(() => null);
            if (!resp.ok || !data?.ok) {
                if (msgEl) msgEl.innerHTML = `<span style="color:#fca5a5;">⚠️ ${escHtml(data?.error || 'Khôi phục thất bại.')}</span>`;
            } else {
                if (msgEl) msgEl.innerHTML = `<span style="color:#6ee7b7;">✅ Đã xuất an toàn thành <b>${escHtml(data.fileName)}</b> (${fmtBytesMB(data.rawBytes)}, ${data.msgCount} tin) vào thư mục <code>backups/</code>! Hãy mở <i>Chat History → Backups ^</i> để khôi phục.</span>`;
            }
        } catch (err) {
            if (msgEl) msgEl.innerHTML = `<span style="color:#fca5a5;">⚠️ Lỗi: ${escHtml(err?.message || 'Unknown')}</span>`;
        } finally {
            if (btn) btn.disabled = false;
        }
    }

    async function toggleVaultList() {
        const box = document.getElementById('st_sb_vault_box');
        if (!box) return;
        if (box.style.display === 'block') {
            box.style.display = 'none';
            return;
        }
        box.style.display = 'block';
        box.innerHTML = `<span style="opacity:0.8;">⏳ Đang tải danh sách mốc Backup nén trong SQLite Vault...</span>`;
        try {
            const headers = await getAuthPostHeaders();
            const resp = await fetchPluginWithFallback('/api/plugins/st-lagfix-server/sqlite-vault-list', '/api/worldinfo/sqlite-vault-list', {
                method: 'POST',
                credentials: 'same-origin',
                headers,
                body: JSON.stringify({ limit: 25 }),
            });
            const data = await resp.json().catch(() => null);
            if (!resp.ok || !data?.ok) {
                box.innerHTML = `<span style="color:#fcd34d;">⚠️ ${escHtml(data?.error || 'Không đọc được Vault.')}</span>`;
                return;
            }
            const list = Array.isArray(data.snapshots) ? data.snapshots : [];
            if (!list.length) {
                box.innerHTML = `<span style="opacity:0.8;">📦 Kho Backup nén zstd hiện chưa có mốc nào — sẽ tự động lưu mốc mới khi bạn chat (mỗi 3 phút/chat hoặc khi Lá chắn Save kích hoạt).</span>`;
                return;
            }
            const rows = list.map((s) => {
                const dt = new Date(s.created_at).toLocaleString('vi-VN');
                const badge = s.reason === 'safety_guard' ? '<span style="color:#fca5a5;font-weight:700;">[Lá chắn Save]</span>' : '<span style="opacity:0.7;">[Tự động]</span>';
                return `<div style="display:flex;align-items:center;justify-content:space-between;gap:6px;padding:4px 6px;margin-top:4px;border-radius:6px;background:rgba(15,23,42,0.55);border:1px solid rgba(148,163,184,0.2);font-size:11.5px;flex-wrap:wrap;">
                    <span>${badge} <b>${escHtml(s.chat_key)}</b> • ${s.msg_count} tin • ${fmtBytesMB(s.comp_bytes)} ← ${fmtBytesMB(s.raw_bytes)} (${escHtml(s.codec)}) • ${escHtml(dt)}</span>
                    <button type="button" class="st-sb-srv-auto-btn st-sb-vault-restore-btn" data-vid="${s.id}" title="Giải nén an toàn ra file .jsonl trong thư mục backups/ (không ghi đè chat đang mở)">↩️ Xuất ra Backups</button>
                </div>`;
            }).join('');
            box.innerHTML = `<div style="font-size:12px;opacity:0.88;margin-bottom:4px;">📦 <b>Kho Backup nén Vault (${list.length} mốc gần nhất)</b> — bấm <b>Xuất ra Backups</b> rồi mở <i>Chat History → Backups ^</i> để khôi phục an toàn:</div><div style="max-height:210px;overflow-y:auto;">${rows}</div><div id="st_sb_vault_msg" style="margin-top:4px;font-size:11.5px;"></div>`;
            box.querySelectorAll('.st-sb-vault-restore-btn').forEach((btn) => {
                btn.addEventListener('click', () => restoreVaultSnapshot(btn.getAttribute('data-vid'), btn));
            });
        } catch (err) {
            box.innerHTML = `<span style="color:#fca5a5;">⚠️ Lỗi tải Vault: ${escHtml(err?.message || 'Unknown')}</span>`;
        }
    }

    async function runWorldbookFtsSearch() {
        const inp = /** @type {HTMLInputElement | null} */ (document.getElementById('st_sb_wi_fts_q'));
        const out = document.getElementById('st_sb_wi_fts_res');
        if (!inp || !out) return;
        const q = String(inp.value || '').trim();
        if (!q) { out.innerHTML = ''; return; }
        out.innerHTML = `<span style="opacity:0.8;">⏳ Đang tìm xuyên toàn bộ Worldbook bằng FTS5...</span>`;
        const t0 = performance.now();
        try {
            const headers = await getAuthPostHeaders();
            const resp = await fetch('/api/worldinfo/st-search', {
                method: 'POST',
                credentials: 'same-origin',
                headers,
                body: JSON.stringify({ query: q, limit: 30 }),
            });
            const data = await resp.json().catch(() => null);
            const ms = Math.round(performance.now() - t0);
            if (!resp.ok || !data?.ok) {
                out.innerHTML = `<span style="color:#fcd34d;">⚠️ ${escHtml(data?.error || 'Không tìm được (hãy bật FTS5).')}</span>`;
                return;
            }
            const list = Array.isArray(data.results) ? data.results : [];
            const idxNote = data.indexedNow > 0 ? ` (lập chỉ mục mới ${data.indexedNow} cuốn lần đầu)` : '';
            const modeNote = data.usedFts5 ? 'FTS5' : (data.usedFallbackLike ? 'chuỗi con' : 'LIKE');
            if (!list.length) {
                out.innerHTML = `<span style="opacity:0.78;">Không thấy mục nào khớp "<b>${escHtml(q)}</b>" trong ${data.totalBooks || 0} cuốn Worldbook (${ms} ms, ${modeNote}${idxNote}).</span>`;
                return;
            }
            const rowsHtml = list.map((it) => `
                <div class="st-sb-wi-fts-item" data-book="${escHtml(it.book_name)}" style="padding:5px 7px;margin-top:4px;border-radius:6px;background:rgba(15,23,42,0.55);border:1px solid rgba(148,163,184,0.22);cursor:pointer;" title="Bấm để mở Worldbook này">
                    <div style="display:flex;justify-content:space-between;gap:6px;align-items:baseline;">
                        <b style="color:#7dd3fc;">📖 ${escHtml(it.book_name)}</b>
                        <span style="opacity:0.7;font-size:11px;">#${escHtml(it.uid)}</span>
                    </div>
                    ${it.comment ? `<div style="font-weight:600;color:#e2e8f0;">${escHtml(it.comment)}</div>` : ''}
                    ${it.keys ? `<div style="color:#fcd34d;font-size:11px;">🔑 ${escHtml(it.keys)}</div>` : ''}
                    ${it.preview ? `<div style="opacity:0.82;font-size:11.5px;margin-top:2px;">${escHtml(it.preview)}</div>` : ''}
                </div>
            `).join('');
            out.innerHTML = `<div style="opacity:0.85;margin-bottom:4px;">⚡ Tìm thấy <b>${list.length}</b> mục trong <b>${data.totalBooks || 0}</b> cuốn Worldbook (<b>${ms} ms</b> • ${modeNote}${idxNote}) — bấm vào mục để mở cuốn đó:</div>${rowsHtml}`;
            out.querySelectorAll('.st-sb-wi-fts-item').forEach((el) => {
                el.addEventListener('click', () => {
                    const bookName = el.getAttribute('data-book');
                    if (!bookName) return;
                    try {
                        const wiBtn = document.getElementById('WI-panel-button');
                        const wiDrawer = document.getElementById('WorldInfo');
                        if (wiDrawer && !wiDrawer.classList.contains('openDrawer')) wiBtn?.click();
                        const sel = /** @type {HTMLSelectElement | null} */ (document.getElementById('world_editor_select'));
                        if (sel) {
                            const opt = Array.from(sel.options).find(o => (o.textContent || '').trim() === bookName);
                            if (opt) {
                                sel.value = opt.value;
                                if (window.jQuery) window.jQuery(sel).trigger('change');
                                else sel.dispatchEvent(new Event('change', { bubbles: true }));
                            }
                        }
                    } catch {}
                });
            });
        } catch (err) {
            out.innerHTML = `<span style="color:#fca5a5;">❌ Lỗi tìm kiếm: ${escHtml(err?.message || err)}</span>`;
        }
    }

    async function clearSqliteIndex() {
        try {
            const headers = await getAuthPostHeaders();
            const resp = await fetchPluginWithFallback('/api/plugins/st-lagfix-server/sqlite-clear', '/api/worldinfo/sqlite-clear', {
                method: 'POST',
                credentials: 'same-origin',
                headers,
                body: '{}',
            });
            const data = await resp.json().catch(() => null);
            if (!resp.ok || !data?.ok) {
                refreshServerRamUi('⚠️ Không làm mới được Index SQLite.', false);
                return;
            }
            ingestServerRamData(data);
            refreshServerRamUi('🧹 Đã làm mới sạch Index SQLite L2 (dữ liệu gốc 100% nguyên vẹn).', true);
        } catch (err) {
            refreshServerRamUi(`❌ Lỗi khi làm mới Index SQLite: ${err?.message || err}`, false);
        }
    }

    async function syncHostRam() {
        try {
            const activeHost = hostname !== undefined
                ? String(hostname || '')
                : (typeof targetWindow?.location?.hostname === 'string'
                    ? targetWindow.location.hostname
                    : (typeof location !== 'undefined' ? String(location.hostname || '') : ''));
            const isLocalHost = isLoopbackHostname(activeHost);
            const cachedGb = isLocalHost ? getDetectedHostRamGB() : null;
            if (isLocalHost && cachedGb) {
                targetWindow?.__ST_WI_REGEX_CACHE__?.setHostRamGB?.(cachedGb);
                onServerRamSynced?.();
            }
            const resp = await fetchPluginWithFallback('/api/plugins/st-lagfix-server/host-ram', '/api/worldinfo/host-ram', { method: 'GET', credentials: 'same-origin' });
            if (resp.ok) {
                const data = await resp.json().catch(() => null);
                const gb = Number(data?.host_ram_gb);
                if (isLocalHost && Number.isFinite(gb) && gb > 0) {
                    const rounded = Math.round(gb);
                    setDetectedHostRamGB(rounded);
                    try { targetStorage?.setItem?.(hostRamCacheKey, String(rounded)); } catch {}
                    targetWindow?.__ST_WI_REGEX_CACHE__?.setHostRamGB?.(rounded);
                }
                ingestServerRamData(data);
                onServerRamSynced?.();
                refreshServerRamUi();
            }
        } catch {}
    }

    function bind() {
        /**
         * @param {string} field
         * @param {string} prefix
         * @param {() => number} getMax
         */
        const bindSingleCacheSlider = (field, prefix, getMax) => {
            document.getElementById(`st_sb_c_${prefix}_r`)?.addEventListener('input', (e) => updateSingleCacheDraft(field, prefix, getMax(), /** @type {HTMLInputElement | null} */ (e.target)?.value, false, true));
            document.getElementById(`st_sb_c_${prefix}_r`)?.addEventListener('change', (e) => updateSingleCacheDraft(field, prefix, getMax(), /** @type {HTMLInputElement | null} */ (e.target)?.value, false, false));
            document.getElementById(`st_sb_c_${prefix}_n`)?.addEventListener('change', (e) => updateSingleCacheDraft(field, prefix, getMax(), /** @type {HTMLInputElement | null} */ (e.target)?.value, false, false));
            document.getElementById(`st_sb_c_${prefix}_n`)?.addEventListener('input', (e) => updateSingleCacheDraft(field, prefix, getMax(), /** @type {HTMLInputElement | null} */ (e.target)?.value, true, false));
        };
        bindSingleCacheSlider('chatsMB', 'chats', () => getServerCacheBounds(srvDraftBudgetMB ?? getDetectedServerRam()?.budgetMB ?? 4096).chatsMax);
        bindSingleCacheSlider('worldinfoBooks', 'wi', () => getServerCacheBounds(srvDraftBudgetMB ?? getDetectedServerRam()?.budgetMB ?? 4096).wiMax);
        bindSingleCacheSlider('thumbnailsMB', 'thumb', () => getServerCacheBounds(srvDraftBudgetMB ?? getDetectedServerRam()?.budgetMB ?? 4096).thumbMax);
        bindSingleCacheSlider('presetsMB', 'preset', () => getServerCacheBounds(srvDraftBudgetMB ?? getDetectedServerRam()?.budgetMB ?? 4096).presetMax);
        bindSingleCacheSlider('tokenizersMax', 'tok', () => getServerCacheBounds(srvDraftBudgetMB ?? getDetectedServerRam()?.budgetMB ?? 4096).tokMax);

        document.getElementById('st_sb_srv_auto_btn')?.addEventListener('click', () => {
            srvDraftMode = 'auto';
            srvDraftCaps = calcServerCacheCaps(srvDraftBudgetMB ?? getDetectedServerRam()?.budgetMB ?? 4096);
            refreshServerRamUi('', false);
            if (lastSrvScanData) renderServerScanBox(lastSrvScanData);
        });

        document.getElementById('st_sb_srv_help_btn')?.addEventListener('click', () => {
            const btn = document.getElementById('st_sb_srv_help_btn');
            const box = document.getElementById('st_sb_srv_help_box');
            if (!btn || !box) return;
            const open = box.classList.toggle('is-open');
            btn.classList.toggle('is-open', open);
            btn.setAttribute('aria-expanded', open ? 'true' : 'false');
            btn.textContent = open ? '✖ Đóng giải thích' : '❓ Giải thích';
        });
        /** @type {any} */ (document.getElementById('st_sb_srv_range'))?.addEventListener('input', (e) => updateServerRamDraft(e.target.value, false, true));
        /** @type {any} */ (document.getElementById('st_sb_srv_range'))?.addEventListener('change', (e) => updateServerRamDraft(e.target.value, false, false));
        /** @type {any} */ (document.getElementById('st_sb_srv_num'))?.addEventListener('change', (e) => updateServerRamDraft(e.target.value, false, false));
        /** @type {any} */ (document.getElementById('st_sb_srv_num'))?.addEventListener('input', (e) => updateServerRamDraft(e.target.value, true, false));
        document.getElementById('st_sb_srv_apply')?.addEventListener('click', () => applyServerRamBudget());
        document.getElementById('st_sb_srv_rec')?.addEventListener('click', () => {
            const curSrv = getDetectedServerRam();
            if (!curSrv) return;
            srvDraftMode = 'auto';
            updateServerRamDraft(curSrv.recMB, false);
        });
        document.getElementById('st_sb_srv_scan_btn')?.addEventListener('click', () => runServerRamScan());
        document.getElementById('st_sb_srv_clear')?.addEventListener('click', () => clearServerRamCaches());
        document.getElementById('st_sb_wi_fts_btn')?.addEventListener('click', () => runWorldbookFtsSearch());
        document.getElementById('st_sb_wi_fts_q')?.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                runWorldbookFtsSearch();
            }
        });
        renderServerScanBox(null);
    }

    return {
        bind,
        refreshServerRamUi,
        renderServerScanBox,
        runServerRamScan,
        syncHostRam,
        hasScanData: () => Boolean(lastSrvScanData),
    };
}

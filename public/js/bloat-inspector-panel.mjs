// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
import { esc } from './api-client.mjs';
import {
    showConfirm as defaultShowConfirm,
    showToast as defaultShowToast,
    getPreferredPermanentEnabled,
    getPreferredPermanentCapMB,
    getPreferredPermanentMaxCount,
} from './modals.mjs';

const KB = 1024;
const MB = 1024 * 1024;
const GB = 1024 * 1024 * 1024;

const SAFE_CLEANUP_IDS = new Set([
    'opt_clear_char_cache',
    'settings_dead_cache',
    'preset_mqzn_cleanup',
    'duplicate_card_scripts',
    'duplicate_extensions',
]);

/**
 * @typedef {{
 *   name: string,
 *   sizeLabel: string,
 *   sizeBytes: number,
 * }} BloatOffenderPreview
 */

/**
 * @typedef {{
 *   id: string,
 *   checkId: string | null,
 *   title: string,
 *   detail: string,
 *   sizeBytes: number,
 *   sizeLabel: string,
 *   count: number,
 *   actionLabel?: string,
 *   safeToClean: boolean,
 *   advice?: string,
 *   topOffenders?: BloatOffenderPreview[],
 * }} BloatItem
 */

/**
 * @typedef {{
 *   name: string,
 *   category: 'cleanable' | 'browserRam' | 'storageWatch',
 *   groupLabel: string,
 *   sizeBytes: number,
 *   sizeLabel: string,
 *   pctOfMax: number,
 *   checkId: string | null,
 * }} BloatTopOffender
 */

/**
 * @typedef {{
 *   summary: {
 *     cleanableMB: number,
 *     browserRamHeavyMB: number,
 *     storageWatchMB: number,
 *     cleanableActionCount: number,
 *     totalFindings: number,
 *   },
 *   categories: {
 *     cleanable: BloatItem[],
 *     browserRam: BloatItem[],
 *     storageWatch: BloatItem[],
 *   },
 *   topOffenders: BloatTopOffender[],
 * }} BloatReportPayload
 */

/**
 * @typedef {import('./main.mjs').UiContext & {
 *   showConfirm?: typeof defaultShowConfirm,
 *   showToast?: typeof defaultShowToast,
 *   getApplyOptions?: (scan: Record<string, any>) => Record<string, any>,
 * }} BloatPanelContext
 */

/**
 * Formats a byte count into a concise human-readable size label.
 * @param {unknown} bytes
 * @returns {string}
 */
export function formatBloatSize(bytes) {
    const n = Number(bytes);
    const b = Number.isFinite(n) && n > 0 ? n : 0;
    if (b >= GB) return `${(b / GB).toFixed(2)} GB`;
    if (b >= MB) return `${(b / MB).toFixed(b >= 100 * MB ? 1 : 2)} MB`;
    if (b >= KB) return `${Math.round(b / KB)} KB`;
    return `${Math.round(b)} B`;
}

/**
 * Formats an MB numeric KPI concisely for summary cards.
 * @param {unknown} mb
 * @returns {string}
 */
function formatKpiMB(mb) {
    const n = Number(mb);
    if (!Number.isFinite(n) || n <= 0) return '0 MB';
    return formatBloatSize(n * MB);
}

/**
 * @param {unknown} cat
 * @returns {'cleanable' | 'browserRam' | 'storageWatch'}
 */
function normalizeCategory(cat) {
    if (cat === 'cleanable' || cat === 'browserRam' || cat === 'storageWatch') return cat;
    return 'storageWatch';
}

/**
 * @param {BloatOffenderPreview[] | undefined} list
 * @returns {string}
 */
function renderOffenderChips(list) {
    if (!Array.isArray(list) || list.length === 0) return '';
    return `<div class="bloat-chips">${list.slice(0, 5).map((o) => `
      <span class="bloat-chip">
        <span class="bloat-chip-name">${esc(o.name)}</span>
        ${o.sizeLabel ? `<span class="bloat-chip-size">${esc(o.sizeLabel)}</span>` : ''}
      </span>
    `).join('')}</div>`;
}

/**
 * @param {BloatItem[]} items
 * @returns {string}
 */
function renderCleanableList(items) {
    if (!items.length) {
        return `<div class="bloat-empty is-clean">✅ Không có rác dọn được — kho SillyTavern đang rất sạch!</div>`;
    }
    return `<div class="bloat-item-list">${items.map((item) => {
        const canClean = Boolean(item.safeToClean && item.checkId && SAFE_CLEANUP_IDS.has(item.checkId));
        return `
      <article class="bloat-item is-cleanable">
        <div class="bloat-item-main">
          <div class="bloat-item-head">
            <h4 class="bloat-item-title">${esc(item.title)}</h4>
            <div class="bloat-item-badges">
              <span class="pill pill-amber">${esc(item.sizeLabel)}</span>
              ${item.count > 0 ? `<span class="pill pill-gray">${esc(item.count)} mục</span>` : ''}
            </div>
          </div>
          <p class="bloat-item-detail">${esc(item.detail)}</p>
          ${renderOffenderChips(item.topOffenders)}
        </div>
        ${canClean ? `
          <div class="bloat-item-action">
            <button
              type="button"
              class="btn-success bloat-clean-btn"
              data-check-id="${esc(item.checkId)}"
              data-bloat-id="${esc(item.id)}"
            >${esc(item.actionLabel || 'Dọn ngay')}</button>
          </div>
        ` : ''}
      </article>
    `;
    }).join('')}</div>`;
}

/**
 * @param {BloatItem[]} items
 * @param {'browserRam' | 'storageWatch'} mode
 * @returns {string}
 */
function renderReadOnlyList(items, mode) {
    const isStorage = mode === 'storageWatch';
    const lockBanner = isStorage
        ? `<div class="bloat-lock-banner">🔒 <strong>Chỉ xem — tuyệt đối không tự xóa chat hay backup:</strong> Mọi thẻ PNG, lịch sử chat, kho ảnh và thư mục <code>backups/</code> đều được khóa bảo vệ 100%.</div>`
        : '';
    if (!items.length) {
        const msg = isStorage
            ? '✅ Chưa ghi nhận cảnh báo phình lưu trữ hay thẻ PNG nặng bất thường.'
            : '✅ Không phát hiện script TavernHelper hay Global Regex nào đang đè RAM trình duyệt.';
        return `${lockBanner}<div class="bloat-empty is-clean">${msg}</div>`;
    }
    const badgeHtml = isStorage
        ? '<span class="pill pill-blue">🔒 Chỉ xem — không tự xóa</span>'
        : '<span class="pill pill-gray">Chỉ xem • Tự tắt trong ST</span>';
    return `${lockBanner}<div class="bloat-item-list">${items.map((item) => {
        const sizePillClass = isStorage
            ? 'pill-blue'
            : (item.sizeBytes >= 5 * MB ? 'pill-red' : 'pill-amber');
        return `
      <article class="bloat-item is-${mode}">
        <div class="bloat-item-main">
          <div class="bloat-item-head">
            <h4 class="bloat-item-title">${esc(item.title)}</h4>
            <div class="bloat-item-badges">
              <span class="pill ${sizePillClass}">${esc(item.sizeLabel)}</span>
              ${badgeHtml}
            </div>
          </div>
          <p class="bloat-item-detail">${esc(item.detail)}</p>
          ${renderOffenderChips(item.topOffenders)}
          ${item.advice ? `<div class="bloat-item-advice">💡 ${esc(item.advice)}</div>` : ''}
        </div>
      </article>
    `;
    }).join('')}</div>`;
}

/**
 * @param {BloatTopOffender[]} topOffenders
 * @returns {string}
 */
function renderBarChart(topOffenders) {
    if (!Array.isArray(topOffenders) || topOffenders.length === 0) return '';
    return `
      <div class="bloat-chart-box">
        <div class="bloat-chart-head">
          <h3 class="bloat-chart-title">Top Thủ Phạm Nặng Nhất</h3>
          <div class="bloat-legend">
            <span class="bloat-legend-item"><i class="bloat-dot is-cleanable" aria-hidden="true"></i>Dọn an toàn</span>
            <span class="bloat-legend-item"><i class="bloat-dot is-browserRam" aria-hidden="true"></i>Đè RAM tab</span>
            <span class="bloat-legend-item"><i class="bloat-dot is-storageWatch" aria-hidden="true"></i>Lưu trữ (Chỉ đọc)</span>
          </div>
        </div>
        <div class="bloat-bars">
          ${topOffenders.slice(0, 8).map((o) => {
              const cat = normalizeCategory(o.category);
              const pct = Math.max(1, Math.min(100, Math.round(Number(o.pctOfMax) || 1)));
              return `
            <div class="bloat-bar-row">
              <div class="bloat-bar-meta">
                <span class="bloat-bar-name" title="${esc(o.name)}">${esc(o.name)}</span>
                <span class="bloat-bar-tag is-${cat}">${esc(o.groupLabel)}</span>
              </div>
              <div class="bloat-bar-track" aria-hidden="true">
                <div class="bloat-bar-fill is-${cat}" style="width:${pct}%"></div>
              </div>
              <span class="bloat-bar-size">${esc(o.sizeLabel)}</span>
            </div>
          `;
          }).join('')}
        </div>
      </div>
    `;
}

/**
 * Creates the interactive Visual Bloat & Heavy Culprit Inspector panel controller.
 * @param {BloatPanelContext} ctx
 * @returns {{ render: (scan: Record<string, any> | null | undefined) => void }}
 */
export function createBloatInspectorPanel(ctx) {
    const confirmFn = typeof ctx?.showConfirm === 'function' ? ctx.showConfirm : defaultShowConfirm;
    const toastFn = typeof ctx?.showToast === 'function' ? ctx.showToast : defaultShowToast;

    /** @type {'cleanable' | 'browserRam' | 'storageWatch'} */
    let activeTab = 'cleanable';
    let userPickedTab = false;
    let lastStPath = '';
    /** @type {Record<string, any> | null} */
    let currentScan = null;
    /** @type {HTMLElement | null} */
    let boundBodyEl = null;

    /**
     * @param {Record<string, any>} scan
     * @returns {Record<string, any>}
     */
    function buildApplyOptions(scan) {
        if (typeof ctx?.getApplyOptions === 'function') {
            return ctx.getApplyOptions(scan);
        }
        const optMemSel = /** @type {HTMLSelectElement | null} */ (ctx.$('optMemoryCache'));
        const srvRamIn = /** @type {HTMLInputElement | null} */ (ctx.$('optServerMaxRam'));
        const autoPermEnabled = getPreferredPermanentEnabled();
        return {
            isAndroid: Boolean(ctx.state?.system?.isAndroid),
            memoryCacheCapacity: optMemSel?.value || scan.recommendations?.memoryCacheCapacity,
            v8MaxOldSpaceMB: Number(srvRamIn?.value) || scan.recommendations?.v8MaxOldSpaceMB || 4096,
            uvThreadpoolSize: scan.recommendations?.uvThreadpoolSize || 8,
            renderDepth: scan.recommendations?.renderDepth || 3,
            forceOverwrite: true,
            skipPermanentBackup: !autoPermEnabled,
            permanentBackupMaxMB: getPreferredPermanentCapMB(),
            permanentBackupMaxCount: getPreferredPermanentMaxCount(),
        };
    }

    /**
     * @param {'cleanable' | 'browserRam' | 'storageWatch'} nextTab
     * @param {HTMLElement} bodyEl
     */
    function setActiveTab(nextTab, bodyEl) {
        activeTab = nextTab;
        bodyEl.querySelectorAll('[data-bloat-tab]').forEach((el) => {
            const btn = /** @type {HTMLButtonElement} */ (el);
            const isSel = btn.dataset.bloatTab === activeTab;
            btn.classList.toggle('is-active', isSel);
            btn.setAttribute('aria-selected', isSel ? 'true' : 'false');
            btn.tabIndex = isSel ? 0 : -1;
        });
        bodyEl.querySelectorAll('[data-bloat-panel]').forEach((el) => {
            const panel = /** @type {HTMLElement} */ (el);
            panel.classList.toggle('hidden', panel.dataset.bloatPanel !== activeTab);
        });
    }

    /**
     * @param {HTMLButtonElement} btn
     */
    async function handleCleanClick(btn) {
        const checkId = String(btn.dataset.checkId || '').trim();
        if (!SAFE_CLEANUP_IDS.has(checkId) || !currentScan || ctx.state?.isBusy) return;
        const scan = currentScan;
        /** @type {BloatReportPayload | undefined} */
        const report = scan.bloatReport;
        const item = (report?.categories?.cleanable || []).find((x) => x.checkId === checkId);
        const itemTitle = item?.title || checkId;
        const itemSize = item?.sizeLabel ? ` (${item.sizeLabel})` : '';
        const runningWarn = scan.stRunning
            ? `\n\n⚠️ SillyTavern đang chạy trên cổng ${scan.config?.port || 8000}. Nên đóng ST trước khi dọn để tránh ghi đè ngược settings.json.`
            : '';
        const ok = await confirmFn(
            `Bạn muốn dọn an toàn: "${itemTitle}"${itemSize}?\n\n🛡️ Bảo vệ dữ liệu: Thư mục backups/ và lịch sử chat của bạn được giữ nguyên 100%, hệ thống tự tạo bản sao lưu trước khi sửa.${runningWarn}`,
            {
                title: 'Xác nhận dọn rác an toàn 1 chạm',
                confirmText: item?.actionLabel || 'Dọn ngay',
                isDanger: Boolean(scan.stRunning),
            },
        );
        if (!ok) return;

        await ctx.runWithBusy(async () => {
            const prevHtml = btn.innerHTML;
            btn.innerHTML = '<span class="spinner"></span> Đang dọn...';
            try {
                const res = await ctx.postMutation('/api/apply', {
                    stPath: scan.stPath,
                    userHandle: scan.userHandle,
                    selectedIds: [checkId],
                    forceWhenRunning: Boolean(scan.stRunning),
                    options: buildApplyOptions(scan),
                });
                if (res?.cancelled) return;
                if (!res?.ok) {
                    toastFn(`Dọn thất bại: ${res?.error || 'Không xác định'}`, 'error', 6500);
                    return;
                }
                if (Array.isArray(res.permanentBackups) && ctx.state) {
                    ctx.state.permanentBackups = res.permanentBackups;
                }
                const matchRes = Array.isArray(res.results) ? res.results.find((r) => r?.id === checkId) : null;
                if (res.updatedScan) {
                    ctx.renderScanReport(res.updatedScan);
                }
                const toastVariant = matchRes?.status === 'failed'
                    ? 'error'
                    : (matchRes?.status === 'skipped' ? 'warning' : 'success');
                toastFn(matchRes?.message || `Đã dọn xong: ${itemTitle}`, toastVariant, 5500);
            } catch (err) {
                toastFn(`Lỗi kết nối khi dọn rác: ${err?.message || 'Không xác định'}`, 'error', 6500);
            } finally {
                if (btn.isConnected) btn.innerHTML = prevHtml;
            }
        });
    }

    /**
     * @param {HTMLElement} bodyEl
     */
    function bindEvents(bodyEl) {
        if (boundBodyEl === bodyEl) return;
        boundBodyEl = bodyEl;
        bodyEl.addEventListener('click', (ev) => {
            const target = /** @type {HTMLElement | null} */ (ev.target);
            if (!target) return;
            const tabBtn = /** @type {HTMLButtonElement | null} */ (target.closest('[data-bloat-tab]'));
            if (tabBtn) {
                const tabKey = normalizeCategory(tabBtn.dataset.bloatTab);
                userPickedTab = true;
                setActiveTab(tabKey, bodyEl);
                return;
            }
            const cleanBtn = /** @type {HTMLButtonElement | null} */ (target.closest('.bloat-clean-btn[data-check-id]'));
            if (cleanBtn) {
                handleCleanClick(cleanBtn);
            }
        });
        bodyEl.addEventListener('keydown', (ev) => {
            const target = /** @type {HTMLElement | null} */ (ev.target);
            const tabBtn = /** @type {HTMLButtonElement | null} */ (target?.closest('[data-bloat-tab]'));
            if (!tabBtn) return;
            if (ev.key !== 'ArrowRight' && ev.key !== 'ArrowLeft') return;
            ev.preventDefault();
            const tabs = /** @type {HTMLButtonElement[]} */ ([...bodyEl.querySelectorAll('[data-bloat-tab]')]);
            const idx = tabs.indexOf(tabBtn);
            if (idx === -1 || tabs.length === 0) return;
            const nextIdx = ev.key === 'ArrowRight'
                ? (idx + 1) % tabs.length
                : (idx - 1 + tabs.length) % tabs.length;
            const nextBtn = tabs[nextIdx];
            userPickedTab = true;
            setActiveTab(normalizeCategory(nextBtn.dataset.bloatTab), bodyEl);
            nextBtn.focus();
        });
    }

    /**
     * Renders the Bloat Inspector card for the given scan report.
     * @param {Record<string, any> | null | undefined} scan
     * @returns {void}
     */
    function render(scan) {
        const card = ctx.$('bloatInspectorCard');
        const bodyEl = ctx.$('bloatInspectorBody');
        const badgeEl = ctx.$('bloatSummaryBadge');
        if (!card || !bodyEl) return;

        /** @type {BloatReportPayload | null} */
        const report = scan?.ok && scan.bloatReport ? scan.bloatReport : null;
        if (!report || !scan) {
            currentScan = null;
            card.classList.add('hidden');
            return;
        }
        currentScan = scan;
        card.classList.remove('hidden');
        bindEvents(bodyEl);

        const summary = report.summary || {
            cleanableMB: 0,
            browserRamHeavyMB: 0,
            storageWatchMB: 0,
            cleanableActionCount: 0,
            totalFindings: 0,
        };
        const categories = report.categories || { cleanable: [], browserRam: [], storageWatch: [] };
        const cleanable = Array.isArray(categories.cleanable) ? categories.cleanable : [];
        const browserRam = Array.isArray(categories.browserRam) ? categories.browserRam : [];
        const storageWatch = Array.isArray(categories.storageWatch) ? categories.storageWatch : [];
        const topOffenders = Array.isArray(report.topOffenders) ? report.topOffenders : [];

        if (badgeEl) {
            if (summary.totalFindings === 0) {
                badgeEl.className = 'pill pill-green';
                badgeEl.textContent = 'Kho sạch • 0 MB rác';
            } else if (summary.cleanableMB > 0) {
                badgeEl.className = 'pill pill-amber';
                badgeEl.textContent = `Dọn an toàn: ${formatKpiMB(summary.cleanableMB)} (${summary.cleanableActionCount} mục)`;
            } else if (summary.cleanableActionCount > 0) {
                badgeEl.className = 'pill pill-amber';
                badgeEl.textContent = `${summary.cleanableActionCount} mục dọn được`;
            } else {
                badgeEl.className = 'pill pill-blue';
                badgeEl.textContent = `0 MB rác • ${summary.totalFindings} mục theo dõi`;
            }
        }

        const cleanablePill = summary.cleanableActionCount > 0 ? 'pill-amber' : 'pill-green';
        const cleanablePillText = summary.cleanableActionCount > 0 ? `${summary.cleanableActionCount} mục 1 chạm` : 'Đã sạch';
        const ramPill = summary.browserRamHeavyMB >= 5
            ? 'pill-red'
            : (summary.browserRamHeavyMB > 0 || browserRam.length > 0 ? 'pill-amber' : 'pill-green');
        const ramPillText = summary.browserRamHeavyMB > 0
            ? 'Nặng RAM tab'
            : (browserRam.length > 0 ? `${browserRam.length} lưu ý` : 'Nhẹ nhàng');

        const kpiHtml = `
          <div class="bloat-kpi-grid">
            <div class="bloat-kpi is-cleanable">
              <div class="bloat-kpi-top">
                <span class="bloat-kpi-label">Dọn an toàn 1 chạm</span>
                <span class="pill ${cleanablePill}">${esc(cleanablePillText)}</span>
              </div>
              <div class="bloat-kpi-val">${esc(formatKpiMB(summary.cleanableMB))}</div>
              <div class="bloat-kpi-sub">Cache nhân vật, rác settings.json &amp; Preset/WB • Tự sao lưu trước khi dọn</div>
            </div>
            <div class="bloat-kpi is-browserRam">
              <div class="bloat-kpi-top">
                <span class="bloat-kpi-label">Đè RAM trình duyệt</span>
                <span class="pill ${ramPill}">${esc(ramPillText)}</span>
              </div>
              <div class="bloat-kpi-val">${esc(formatKpiMB(summary.browserRamHeavyMB))}</div>
              <div class="bloat-kpi-sub">Script TavernHelper đang bật &amp; Global Regex HTML chạy nền trên tab</div>
            </div>
            <div class="bloat-kpi is-storageWatch">
              <div class="bloat-kpi-top">
                <span class="bloat-kpi-label">Lưu trữ &amp; Backup (Chỉ đọc)</span>
                <span class="pill pill-blue">🔒 Chỉ xem</span>
              </div>
              <div class="bloat-kpi-val">${esc(formatKpiMB(summary.storageWatchMB))}</div>
              <div class="bloat-kpi-sub">🔒 Khóa bảo vệ 100% backup &amp; chat — tuyệt đối không tự xóa</div>
            </div>
          </div>
        `;

        if (summary.totalFindings === 0) {
            bodyEl.innerHTML = `${kpiHtml}<div class="bloat-empty is-clean">✅ Kho SillyTavern đang rất sạch — 0 MB rác dọn được, không phát hiện thủ phạm đè RAM hay phình lưu trữ!</div>`;
            return;
        }

        if (String(scan.stPath || '') !== lastStPath) {
            lastStPath = String(scan.stPath || '');
            userPickedTab = false;
        }
        if (!userPickedTab) {
            if (cleanable.length > 0) activeTab = 'cleanable';
            else if (browserRam.length > 0) activeTab = 'browserRam';
            else activeTab = 'storageWatch';
        }

        // Do not bake disabled into .bloat-clean-btn; main.mjs setBusyLock owns busy disabling via BUSY_BUTTON_SELECTOR.
        const tabsHtml = `
          <div class="bloat-tabs" role="tablist" aria-label="Nhóm phân loại rác và thủ phạm nặng máy">
            <button type="button" role="tab" id="bloatTabCleanable" class="bloat-tab ${activeTab === 'cleanable' ? 'is-active' : ''}" data-bloat-tab="cleanable" aria-selected="${activeTab === 'cleanable'}" aria-controls="bloatPanelCleanable" tabindex="${activeTab === 'cleanable' ? '0' : '-1'}">
              <span>🧹 Dọn an toàn</span>
              <span class="bloat-tab-count">${cleanable.length}</span>
            </button>
            <button type="button" role="tab" id="bloatTabBrowserRam" class="bloat-tab ${activeTab === 'browserRam' ? 'is-active' : ''}" data-bloat-tab="browserRam" aria-selected="${activeTab === 'browserRam'}" aria-controls="bloatPanelBrowserRam" tabindex="${activeTab === 'browserRam' ? '0' : '-1'}">
              <span>🧠 Đè RAM trình duyệt</span>
              <span class="bloat-tab-count">${browserRam.length}</span>
            </button>
            <button type="button" role="tab" id="bloatTabStorageWatch" class="bloat-tab ${activeTab === 'storageWatch' ? 'is-active' : ''}" data-bloat-tab="storageWatch" aria-selected="${activeTab === 'storageWatch'}" aria-controls="bloatPanelStorageWatch" tabindex="${activeTab === 'storageWatch' ? '0' : '-1'}">
              <span>💾 Lưu trữ &amp; Thẻ PNG</span>
              <span class="bloat-tab-count">${storageWatch.length}</span>
            </button>
          </div>
          <div id="bloatPanelCleanable" role="tabpanel" aria-labelledby="bloatTabCleanable" data-bloat-panel="cleanable" class="bloat-panel ${activeTab === 'cleanable' ? '' : 'hidden'}">
            ${renderCleanableList(cleanable)}
          </div>
          <div id="bloatPanelBrowserRam" role="tabpanel" aria-labelledby="bloatTabBrowserRam" data-bloat-panel="browserRam" class="bloat-panel ${activeTab === 'browserRam' ? '' : 'hidden'}">
            ${renderReadOnlyList(browserRam, 'browserRam')}
          </div>
          <div id="bloatPanelStorageWatch" role="tabpanel" aria-labelledby="bloatTabStorageWatch" data-bloat-panel="storageWatch" class="bloat-panel ${activeTab === 'storageWatch' ? '' : 'hidden'}">
            ${renderReadOnlyList(storageWatch, 'storageWatch')}
          </div>
        `;

        bodyEl.innerHTML = `${kpiHtml}${renderBarChart(topOffenders)}${tabsHtml}`;
    }

    return { render };
}

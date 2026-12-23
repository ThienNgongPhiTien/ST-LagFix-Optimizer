// @ts-check
import { api, esc } from './api-client.mjs';

/** @typedef {import('./main.mjs').UiContext} UiContext */

/**
 * Opens a `<dialog>` element cleanly with fallback for non-dialog elements.
 * @param {HTMLDialogElement | HTMLElement | null | undefined} el
 * @returns {void}
 */
export function openDialog(el) {
    if (!el) return;
    if ('showModal' in el && typeof el.showModal === 'function') {
        if (!el.open) el.showModal();
    } else {
        el.setAttribute('open', '');
    }
}

/**
 * Closes an open `<dialog>` element cleanly with fallback for non-dialog elements.
 * @param {HTMLDialogElement | HTMLElement | null | undefined} el
 * @returns {void}
 */
export function closeDialog(el) {
    if (!el) return;
    if ('close' in el && typeof el.close === 'function' && 'open' in el && el.open) {
        el.close();
    } else {
        el.removeAttribute('open');
    }
}

/**
 * Checks whether a modal dialog element is currently open.
 * @param {HTMLDialogElement | HTMLElement | null | undefined} el
 * @returns {boolean}
 */
export function isDialogOpen(el) {
    return Boolean(el && (('open' in el && el.open) || el.hasAttribute?.('open')));
}

/**
 * Displays a transient toast notification in the bottom-right container.
 * @param {unknown} message
 * @param {string} [variant]
 * @param {number} [durationMs]
 * @returns {void}
 */
export function showToast(message, variant = 'info', durationMs = 4500) {
    const container = document.getElementById('toastContainer');
    const text = String(message ?? '').trim();
    if (!text) return;
    if (!container) {
        window.alert(text);
        return;
    }
    const toast = document.createElement('div');
    toast.className = `toast-item toast-${variant}`;
    const body = document.createElement('span');
    body.textContent = text;
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'toast-close';
    closeBtn.setAttribute('aria-label', 'Đóng thông báo');
    closeBtn.textContent = '✕';
    const dismiss = () => toast.remove();
    closeBtn.addEventListener('click', dismiss);
    toast.append(body, closeBtn);
    container.appendChild(toast);
    while (container.children.length > 4) {
        container.firstElementChild?.remove();
    }
    if (durationMs > 0) {
        setTimeout(dismiss, durationMs);
    }
}

/**
 * Opens an accessible confirmation dialog and resolves to true only if confirmed.
 * @param {unknown} message
 * @param {{ title?: string, cancelText?: string, confirmText?: string, isDanger?: boolean }} [options]
 * @returns {Promise<boolean>}
 */
export function showConfirm(message, options = {}) {
    const dialog = /** @type {HTMLDialogElement | null} */ (document.getElementById('confirmDialog'));
    const titleEl = document.getElementById('confirmDialogTitle');
    const msgEl = document.getElementById('confirmDialogMessage');
    const cancelBtn = document.getElementById('confirmDialogCancel');
    const okBtn = document.getElementById('confirmDialogOk');
    const text = String(message ?? '');
    if (!dialog || !msgEl || !cancelBtn || !okBtn || isDialogOpen(dialog)) {
        return Promise.resolve(window.confirm(text));
    }
    if (titleEl) titleEl.textContent = options.title || 'Xác nhận thao tác';
    msgEl.textContent = text;
    cancelBtn.textContent = options.cancelText || 'Hủy';
    okBtn.textContent = options.confirmText || 'Tiếp tục';
    okBtn.className = options.isDanger ? 'btn-danger-solid' : 'btn-primary';
    dialog.returnValue = '';

    return new Promise((resolve) => {
        const onCancel = () => closeDialog(dialog);
        const onOk = () => {
            dialog.returnValue = 'confirm';
            closeDialog(dialog);
        };
        /** @param {MouseEvent} e */
        const onBackdrop = (e) => {
            if (e.target === dialog) closeDialog(dialog);
        };
        const onClose = () => {
            cancelBtn.removeEventListener('click', onCancel);
            okBtn.removeEventListener('click', onOk);
            dialog.removeEventListener('click', onBackdrop);
            resolve(dialog.returnValue === 'confirm');
        };
        cancelBtn.addEventListener('click', onCancel);
        okBtn.addEventListener('click', onOk);
        dialog.addEventListener('click', onBackdrop);
        dialog.addEventListener('close', onClose, { once: true });
        openDialog(dialog);
    });
}

const PERM_CAP_STORAGE_KEY = 'st_lagfix_perm_cap_mb';
const PERM_COUNT_STORAGE_KEY = 'st_lagfix_perm_max_count';
const PERM_ENABLED_STORAGE_KEY = 'st_lagfix_perm_enabled';

/**
 * Reads whether auto Permanent Backup creation before apply is enabled.
 * @returns {boolean}
 */
export function getPreferredPermanentEnabled() {
    try {
        const raw = localStorage.getItem(PERM_ENABLED_STORAGE_KEY);
        if (raw === '0' || raw === 'false') return false;
    } catch {}
    return true;
}

/**
 * Persists the auto Permanent Backup enabled preference.
 * @param {unknown} enabled
 * @returns {boolean}
 */
export function setPreferredPermanentEnabled(enabled) {
    const norm = Boolean(enabled);
    try { localStorage.setItem(PERM_ENABLED_STORAGE_KEY, norm ? '1' : '0'); } catch {}
    return norm;
}

/**
 * Reads the preferred per-snapshot Permanent Backup size cap in MB (0 = unlimited).
 * @returns {number}
 */
export function getPreferredPermanentCapMB() {
    try {
        const raw = localStorage.getItem(PERM_CAP_STORAGE_KEY);
        if (raw === null || raw === '') return 500;
        const n = Number(raw);
        if (Number.isFinite(n) && n >= 0) return n === 0 ? 0 : Math.max(1, Math.round(n));
    } catch {}
    return 500;
}

/**
 * Persists the preferred per-snapshot Permanent Backup size cap in MB.
 * @param {unknown} val
 * @returns {number}
 */
export function setPreferredPermanentCapMB(val) {
    const n = Number(val);
    const normalized = (val === 'unlimited' || val === 0 || val === '0' || (Number.isFinite(n) && n === 0))
        ? 0
        : (Number.isFinite(n) && n > 0 ? Math.max(1, Math.round(n)) : 500);
    try { localStorage.setItem(PERM_CAP_STORAGE_KEY, String(normalized)); } catch {}
    return normalized;
}

/**
 * Reads the preferred maximum retained Permanent Backup count (0 = unlimited).
 * @returns {number}
 */
export function getPreferredPermanentMaxCount() {
    try {
        const raw = localStorage.getItem(PERM_COUNT_STORAGE_KEY);
        if (raw === null || raw === '') return 0;
        const n = Number(raw);
        if (Number.isFinite(n) && n > 0) return Math.max(1, Math.floor(n));
    } catch {}
    return 0;
}

/**
 * Persists the preferred maximum retained Permanent Backup count.
 * @param {unknown} val
 * @returns {number}
 */
export function setPreferredPermanentMaxCount(val) {
    const n = Number(val);
    const normalized = (val === 'unlimited' || val === 0 || val === '0' || !Number.isFinite(n) || n <= 0)
        ? 0
        : Math.max(1, Math.floor(n));
    try { localStorage.setItem(PERM_COUNT_STORAGE_KEY, String(normalized)); } catch {}
    return normalized;
}

/**
 * @param {UiContext} ctx
 * @returns {string}
 */
function getActiveStPath(ctx) {
    const stInput = /** @type {HTMLInputElement | null} */ (ctx.$('stPathInput'));
    return ctx.state?.scan?.stPath || stInput?.value?.trim() || '';
}

/**
 * @param {UiContext} ctx
 * @returns {string}
 */
function getActiveUserHandle(ctx) {
    const sel = /** @type {HTMLSelectElement | null} */ (ctx.$('userHandleSelect'));
    const selectedHandle = (sel && !sel.classList.contains('hidden')) ? sel.value : '';
    return ctx.state?.scan?.userHandle || selectedHandle || 'default-user';
}

/**
 * @param {UiContext} ctx
 * @returns {void}
 */
function updatePermanentHeaderPills(ctx) {
    const { $, state } = ctx;
    const permCount = (state.permanentBackups || []).length;
    const totalCount = (state.backups || []).length + permCount;
    const backupBadge = $('backupBadge');
    if (backupBadge) backupBadge.textContent = String(totalCount);
    const pill = $('permBackupCountPill');
    if (pill) {
        const enabled = getPreferredPermanentEnabled();
        pill.className = enabled ? 'pill pill-green' : 'pill pill-amber';
        pill.textContent = `${permCount} mốc • ${enabled ? 'Tự động BẬT' : 'Tự động TẮT'}`;
    }
}

/**
 * @param {UiContext} ctx
 * @returns {{ runWithBusy: UiContext['runWithBusy'], postMutation: UiContext['postMutation'] }}
 */
function getModalRunners(ctx) {
    const runWithBusy = typeof ctx?.runWithBusy === 'function' ? ctx.runWithBusy : (fn) => fn();
    const postMutation = typeof ctx?.postMutation === 'function'
        ? ctx.postMutation
        : (url, payload) => api(url, { method: 'POST', body: JSON.stringify(payload) });
    return { runWithBusy, postMutation };
}

/**
 * Restores a selected backup snapshot and refreshes the diagnostic dashboard.
 * @param {UiContext} ctx
 * @param {string} backupId
 * @param {HTMLButtonElement} btn
 * @returns {Promise<void>}
 */
export async function runRestore(ctx, backupId, btn) {
    const { $, renderScanReport } = ctx;
    const stPath = getActiveStPath(ctx);
    if (!stPath || ctx.state?.isBusy) return;
    if (!(await showConfirm(`Bạn chắc chắn muốn khôi phục toàn bộ file về mốc sao lưu ${backupId}?`, { title: 'Khôi phục bản sao lưu', confirmText: 'Khôi phục' }))) return;
    const { runWithBusy, postMutation } = getModalRunners(ctx);
    await runWithBusy(async () => {
        btn.disabled = true;
        btn.textContent = 'Đang khôi phục...';
        try {
            const res = await postMutation('/api/restore', {
                stPath,
                backupId,
                userHandle: getActiveUserHandle(ctx),
            });
            if (res.cancelled) return;
            if (res.ok) {
                showToast(`Đã khôi phục thành công ${res.restoredCount} mục về trạng thái gốc!`, 'success');
                closeDialog($('backupModal'));
                if (res.updatedScan) renderScanReport(res.updatedScan);
                else await refreshPermanentBackupViews(ctx, { fetchFresh: true });
            } else {
                showToast('Khôi phục gặp lỗi: ' + (res.error || (res.errors || []).join('\n')), 'error', 7000);
            }
        } catch (err) {
            showToast('Lỗi kết nối khi khôi phục: ' + (err?.message || 'Không xác định'), 'error', 7000);
        } finally {
            btn.disabled = false;
            btn.textContent = '↩️ Khôi phục';
        }
    });
}

/**
 * Creates a manual Permanent Backup snapshot under the active SillyTavern directory.
 * @param {UiContext} ctx
 * @param {HTMLButtonElement} btn
 * @returns {Promise<void>}
 */
export async function runPermanentCreate(ctx, btn) {
    const { state } = ctx;
    const stPath = getActiveStPath(ctx);
    if (!stPath) {
        showToast('Hãy chọn hoặc dán đường dẫn thư mục SillyTavern trước.', 'warning');
        return;
    }
    if (state?.isBusy) return;
    const { runWithBusy, postMutation } = getModalRunners(ctx);
    await runWithBusy(async () => {
        btn.disabled = true;
        btn.textContent = '⏳ Đang sao lưu...';
        try {
            const capMB = getPreferredPermanentCapMB();
            const maxCount = getPreferredPermanentMaxCount();
            const res = await postMutation('/api/permanent-backups/create', {
                stPath,
                userHandle: getActiveUserHandle(ctx),
                force: true,
                maxMB: capMB,
                maxCount,
            });
            if (res.cancelled) return;
            if (res.ok) {
                state.permanentBackups = res.permanentBackups || state.permanentBackups || [];
                await refreshPermanentBackupViews(ctx);
                const capNote = (res.unlimited || res.capMB === 0) ? 'Không giới hạn' : `trần ${res.capMB} MB`;
                const pruneNote = (res.prunedIds?.length > 0) ? ` Đã tự xoay vòng xóa ${res.prunedIds.length} mốc cũ (giữ tối đa ${maxCount} mốc).` : '';
                showToast(`Đã tạo Backup Vĩnh Viễn (${res.totalMB} MB / ${res.fileCount} file • ${capNote}).${pruneNote}`, 'success', 6000);
            } else {
                showToast('Không tạo được Backup Vĩnh Viễn: ' + (res.error || 'Lỗi không rõ'), 'error', 7000);
            }
        } catch (err) {
            showToast('Lỗi kết nối khi tạo Backup Vĩnh Viễn: ' + (err?.message || 'Không rõ'), 'error', 7000);
        } finally {
            btn.disabled = false;
            btn.textContent = '➕ Tạo Backup Vĩnh Viễn ngay';
        }
    });
}

/**
 * Restores settings, recent chats, and worldbooks from a Permanent Backup snapshot.
 * @param {UiContext} ctx
 * @param {string} backupId
 * @param {HTMLButtonElement} btn
 * @returns {Promise<void>}
 */
export async function runPermanentRestore(ctx, backupId, btn) {
    const { $, state, renderScanReport } = ctx;
    const stPath = getActiveStPath(ctx);
    if (!stPath || state?.isBusy) return;
    if (!(await showConfirm(`Khôi phục dữ liệu quan trọng (settings/save gần đây/worldbook) về mốc Backup Vĩnh Viễn ${backupId}?`, { title: 'Khôi phục Backup Vĩnh Viễn', confirmText: 'Khôi phục' }))) return;
    const { runWithBusy, postMutation } = getModalRunners(ctx);
    await runWithBusy(async () => {
        btn.disabled = true;
        btn.textContent = 'Đang khôi phục...';
        try {
            const res = await postMutation('/api/permanent-backups/restore', {
                stPath,
                backupId,
                userHandle: getActiveUserHandle(ctx),
            });
            if (res.cancelled) return;
            if (res.ok) {
                state.permanentBackups = res.permanentBackups || state.permanentBackups || [];
                showToast(`Đã khôi phục thành công ${res.restoredCount} file dữ liệu từ Backup Vĩnh Viễn!`, 'success');
                closeDialog($('backupModal'));
                if (res.updatedScan) renderScanReport(res.updatedScan);
                else await refreshPermanentBackupViews(ctx);
            } else {
                showToast('Khôi phục gặp lỗi: ' + (res.error || (res.errors || []).join('\n')), 'error', 7000);
            }
        } catch (err) {
            showToast('Lỗi kết nối khi khôi phục Backup Vĩnh Viễn: ' + (err?.message || 'Không rõ'), 'error', 7000);
        } finally {
            btn.disabled = false;
            btn.textContent = '↩️ Khôi phục';
        }
    });
}

/**
 * Manually deletes a user-selected Permanent Backup snapshot after confirmation.
 * @param {UiContext} ctx
 * @param {string} backupId
 * @param {HTMLButtonElement} btn
 * @returns {Promise<void>}
 */
export async function runPermanentDelete(ctx, backupId, btn) {
    const { state } = ctx;
    const stPath = getActiveStPath(ctx);
    if (!stPath || state?.isBusy) return;
    if (!(await showConfirm(`Xác nhận xóa THỦ CÔNG mốc Backup Vĩnh Viễn ${backupId}?\n(Công cụ KHÔNG BAO GIỜ tự xóa kho này — chỉ xóa khi chính bạn xác nhận)`, { title: 'Xóa Backup Vĩnh Viễn', confirmText: 'Xóa mốc này', isDanger: true }))) return;
    const { runWithBusy, postMutation } = getModalRunners(ctx);
    await runWithBusy(async () => {
        btn.disabled = true;
        try {
            const res = await postMutation('/api/permanent-backups/delete', {
                stPath,
                backupId,
                confirm: true,
            });
            if (res.cancelled) return;
            if (res.ok) {
                state.permanentBackups = res.permanentBackups || [];
                await refreshPermanentBackupViews(ctx);
            } else {
                showToast('Không xóa được: ' + (res.error || 'Lỗi'), 'error', 6000);
            }
        } catch (err) {
            showToast('Lỗi kết nối khi xóa Backup Vĩnh Viễn: ' + (err?.message || 'Không rõ'), 'error', 6000);
        } finally {
            btn.disabled = false;
        }
    });
}

/**
 * @param {UiContext} ctx
 * @param {{ includeRefresh?: boolean }} [options]
 * @returns {string}
 */
function buildPermanentSectionHtml(ctx, { includeRefresh = false } = {}) {
    const { state } = ctx;
    const stPath = getActiveStPath(ctx);
    const permList = state.permanentBackups || [];
    const autoEnabled = getPreferredPermanentEnabled();
    const currentCapMB = getPreferredPermanentCapMB();
    const isCurrentUnlimited = currentCapMB === 0;
    const currentMaxCount = getPreferredPermanentMaxCount();
    const presets = [
        { val: 250, label: '250 MB' },
        { val: 500, label: '500 MB (Mặc định)' },
        { val: 1024, label: '1 GB (1024 MB)' },
        { val: 2048, label: '2 GB (2048 MB)' },
        { val: 0, label: '∞ Không giới hạn' },
    ];
    const countPresets = [
        { val: 0, label: '∞ Không giới hạn (0)' },
        { val: 3, label: '3 mốc' },
        { val: 5, label: '5 mốc' },
        { val: 10, label: '10 mốc' },
        { val: 20, label: '20 mốc' },
    ];

    const listHtml = !stPath
        ? '<div style="color:var(--text-dim);font-size:13px;">Hãy chọn hoặc dán thư mục SillyTavern ở trên để xem và quản lý danh sách Backup Vĩnh Viễn trên máy.</div>'
        : (permList.length === 0
            ? '<div style="color:var(--text-dim);font-size:13px;">Chưa có mốc Backup Vĩnh Viễn nào — sẽ tự tạo ngay lần Áp dụng tối ưu tiếp theo (nếu đang bật) hoặc khi bấm nút Tạo ngay.</div>'
            : permList.map(b => {
                const capTag = (b.unlimited || b.capMB === 0) ? 'Trần ∞' : `Trần ${esc(b.capMB || 500)} MB`;
                const skipWarn = Number(b.skippedOversizedCount) > 0
                    ? `<div style="font-size:11.5px;color:#fcd34d;">⚠️ Bỏ qua ${b.skippedOversizedCount} file vượt trần (chọn trần cao hơn hoặc ∞ Không giới hạn để sao lưu đủ)</div>`
                    : '';
                return `
              <div class="backup-item">
                <div>
                  <div style="font-weight:700;">🛡️ Mốc ${esc(b.id)} <span style="font-size:11.5px;color:#6ee7b7;">(${esc(b.totalMB)} MB • ${b.fileCount} file • ${capTag})</span></div>
                  <div style="font-size:12px;color:var(--text-dim);">
                    ${new Date(b.createdAt).toLocaleString('vi-VN')} • Nguồn: ${esc(b.source || 'auto')} • User: ${esc(b.userHandle)}
                  </div>
                  ${skipWarn}
                </div>
                <div style="display:flex;gap:6px;flex-wrap:wrap;">
                  <button type="button" class="btn-ghost btn-perm-restore" data-id="${esc(b.id)}">↩️ Khôi phục</button>
                  <button type="button" class="btn-ghost btn-perm-delete" data-id="${esc(b.id)}" style="color:#fca5a5;border-color:rgba(239,68,68,0.4);">🗑️ Xóa thủ công</button>
                </div>
              </div>
            `;
            }).join(''));

    return `
      <div style="padding:12px;border-radius:10px;border:1px solid rgba(16,185,129,0.35);background:rgba(16,185,129,0.08);">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:10px;">
          <div>
            <div style="font-weight:700;color:#6ee7b7;">🛡️ Kho Backup Vĩnh Viễn (${isCurrentUnlimited ? 'Không giới hạn' : `Tối đa ${currentCapMB} MB/mốc`} • ${currentMaxCount === 0 ? 'Giữ tất cả mốc' : `Xoay vòng tối đa ${currentMaxCount} mốc`})</div>
            <div style="font-size:12px;color:var(--text-dim);">Thư mục <code>_st_permanent_backups/</code> • Tự sao lưu cấu hình &amp; save quan trọng; mặc định (0) không bao giờ tự xóa.</div>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            ${includeRefresh ? '<button type="button" class="btn-ghost btn-perm-refresh" style="padding:6px 10px;font-size:12.5px;">🔄 Làm mới</button>' : ''}
            <button type="button" class="btn-ghost btn-perm-create" ${stPath ? '' : 'disabled'} style="border-color:rgba(16,185,129,0.5);color:#6ee7b7;">➕ Tạo Backup Vĩnh Viễn ngay</button>
          </div>
        </div>
        <label style="display:flex;align-items:center;gap:8px;margin-bottom:${autoEnabled ? '10px' : '6px'};padding:8px 10px;border-radius:8px;background:rgba(15,23,42,0.55);border:1px solid ${autoEnabled ? 'rgba(16,185,129,0.35)' : 'rgba(245,158,11,0.4)'};cursor:pointer;font-size:13px;">
          <input type="checkbox" class="perm-auto-enabled-cb" ${autoEnabled ? 'checked' : ''} style="width:17px;height:17px;accent-color:#10b981;cursor:pointer;" />
          <span><strong>Tự động lưu Backup Vĩnh Viễn trước khi Áp Dụng Tối Ưu / Cài lại sạch</strong> <span style="color:var(--text-dim);font-size:12px;">(Mặc định: BẬT)</span></span>
        </label>
        ${autoEnabled ? '' : '<div style="font-size:12px;color:#fcd34d;margin-bottom:10px;padding:6px 10px;border-radius:8px;background:rgba(245,158,11,0.1);border:1px solid rgba(245,158,11,0.3);">⚠️ Đang TẮT tự động lưu vào <code>_st_permanent_backups/</code> — file code lõi vẫn được sao lưu vào <code>_st_optimizer_backups/</code> và bạn vẫn có thể bấm tạo thủ công bất cứ lúc nào.</div>'}
        <div style="display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-bottom:10px;padding:8px 10px;border-radius:8px;background:rgba(15,23,42,0.5);border:1px solid rgba(148,163,184,0.18);">
          <span style="font-size:12px;color:var(--text-dim);margin-right:4px;">Trần mỗi mốc backup:</span>
          ${presets.map(p => {
              const active = p.val === currentCapMB;
              return `<button type="button" class="btn-ghost perm-cap-chip" data-cap="${p.val}" style="padding:4px 9px;font-size:12px;${active ? 'border-color:#10b981;background:rgba(16,185,129,0.22);color:#ecfdf5;font-weight:700;' : ''}">${p.label}</button>`;
          }).join('')}
          <input type="number" class="perm-cap-custom-input" min="0" step="50" value="${currentCapMB}" title="Nhập MB (0 = Không giới hạn)" style="width:82px;padding:4px 8px;border-radius:6px;border:1px solid rgba(148,163,184,0.3);background:#0f172a;color:#e2e8f0;font-size:12px;" />
          <span style="font-size:11.5px;color:var(--text-dim);">MB (0 = ∞)</span>
        </div>
        <div style="display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-bottom:10px;padding:8px 10px;border-radius:8px;background:rgba(15,23,42,0.5);border:1px solid rgba(148,163,184,0.18);">
          <span style="font-size:12px;color:var(--text-dim);margin-right:4px;">Số lượng mốc tối đa:</span>
          ${countPresets.map(p => {
              const active = p.val === currentMaxCount;
              return `<button type="button" class="btn-ghost perm-count-chip" data-count="${p.val}" style="padding:4px 9px;font-size:12px;${active ? 'border-color:#10b981;background:rgba(16,185,129,0.22);color:#ecfdf5;font-weight:700;' : ''}">${p.label}</button>`;
          }).join('')}
          <input type="number" class="perm-max-count-custom-input" min="0" step="1" value="${currentMaxCount}" title="Nhập số mốc tối đa (0 = Không giới hạn)" style="width:76px;padding:4px 8px;border-radius:6px;border:1px solid rgba(148,163,184,0.3);background:#0f172a;color:#e2e8f0;font-size:12px;" />
          <span style="font-size:11.5px;color:var(--text-dim);">mốc (0 = giữ tất cả)</span>
        </div>
        ${isCurrentUnlimited ? '<div style="font-size:11.5px;color:#fcd34d;margin-bottom:8px;">⚠️ Chế độ Không giới hạn sẽ chép toàn bộ save/worldbook cả file rất lớn — chú ý dung lượng trống ổ đĩa.</div>' : ''}
        ${listHtml}
      </div>
    `;
}

/**
 * @param {UiContext} ctx
 * @param {HTMLElement | null} rootEl
 * @returns {void}
 */
function bindPermanentSectionEvents(ctx, rootEl) {
    if (!rootEl) return;
    const autoCb = /** @type {HTMLInputElement | null} */ (rootEl.querySelector('.perm-auto-enabled-cb'));
    if (autoCb) {
        autoCb.addEventListener('change', () => {
            setPreferredPermanentEnabled(autoCb.checked);
            refreshPermanentBackupViews(ctx);
        });
    }
    const btnRefresh = rootEl.querySelector('.btn-perm-refresh');
    if (btnRefresh) {
        btnRefresh.addEventListener('click', () => refreshPermanentBackupViews(ctx, { fetchFresh: true }));
    }
    const btnCreatePerm = /** @type {HTMLButtonElement | null} */ (rootEl.querySelector('.btn-perm-create'));
    if (btnCreatePerm) {
        btnCreatePerm.addEventListener('click', () => runPermanentCreate(ctx, btnCreatePerm));
    }
    rootEl.querySelectorAll('.perm-cap-chip').forEach(el => {
        const chip = /** @type {HTMLElement} */ (el);
        chip.addEventListener('click', () => {
            setPreferredPermanentCapMB(chip.dataset.cap);
            refreshPermanentBackupViews(ctx);
        });
    });
    const customCapInput = /** @type {HTMLInputElement | null} */ (rootEl.querySelector('.perm-cap-custom-input'));
    if (customCapInput) {
        customCapInput.addEventListener('change', () => {
            setPreferredPermanentCapMB(customCapInput.value);
            refreshPermanentBackupViews(ctx);
        });
    }
    rootEl.querySelectorAll('.perm-count-chip').forEach(el => {
        const chip = /** @type {HTMLElement} */ (el);
        chip.addEventListener('click', () => {
            setPreferredPermanentMaxCount(chip.dataset.count);
            refreshPermanentBackupViews(ctx);
        });
    });
    const customCountInput = /** @type {HTMLInputElement | null} */ (rootEl.querySelector('.perm-max-count-custom-input'));
    if (customCountInput) {
        customCountInput.addEventListener('change', () => {
            setPreferredPermanentMaxCount(customCountInput.value);
            refreshPermanentBackupViews(ctx);
        });
    }
    rootEl.querySelectorAll('.btn-perm-restore').forEach(el => {
        const btn = /** @type {HTMLButtonElement} */ (el);
        btn.addEventListener('click', () => runPermanentRestore(ctx, btn.dataset.id || '', btn));
    });
    rootEl.querySelectorAll('.btn-perm-delete').forEach(el => {
        const btn = /** @type {HTMLButtonElement} */ (el);
        btn.addEventListener('click', () => runPermanentDelete(ctx, btn.dataset.id || '', btn));
    });
}

/**
 * @param {UiContext} ctx
 * @returns {void}
 */
function renderModalBackupList(ctx) {
    const { $, state } = ctx;
    const container = $('backupListContainer');
    if (!container) return;
    const optList = state.backups || [];
    const permHtml = `<div style="margin-bottom:16px;">${buildPermanentSectionHtml(ctx)}</div>`;
    const optHtml = !optList.length
        ? '<div style="color: var(--text-dim); font-size: 13.5px; padding: 8px 0;">Chưa có bản sao lưu code lõi nào trong thư mục <code>_st_optimizer_backups/</code>.</div>'
        : `<div style="font-weight:700;margin-bottom:8px;">📦 Bản Sao Lưu Code Lõi ST (1-Click Restore)</div>` + optList.map(b => `
          <div class="backup-item">
            <div>
              <div style="font-weight:700;">📦 Mốc ${esc(b.id)}</div>
              <div style="font-size:12px; color: var(--text-dim);">
                ${new Date(b.createdAt).toLocaleString('vi-VN')} • ${b.fileCount} mục đã sao lưu • User: ${esc(b.userHandle)}
              </div>
            </div>
            <button type="button" class="btn-ghost btn-restore-one" data-id="${esc(b.id)}">↩️ Khôi phục</button>
          </div>
        `).join('');
    container.innerHTML = permHtml + optHtml;
    bindPermanentSectionEvents(ctx, container);
    container.querySelectorAll('.btn-restore-one').forEach(el => {
        const btn = /** @type {HTMLButtonElement} */ (el);
        btn.addEventListener('click', () => runRestore(ctx, btn.dataset.id || '', btn));
    });
}

/**
 * Syncs the inline Permanent Backup Vault panel and open Backup Modal from shared state/preferences.
 * @param {UiContext} ctx
 * @param {{ fetchFresh?: boolean }} [options]
 * @returns {Promise<void>}
 */
export async function refreshPermanentBackupViews(ctx, { fetchFresh = false } = {}) {
    const { $, state } = ctx;
    const stPath = getActiveStPath(ctx);
    if (fetchFresh && stPath) {
        try {
            const fresh = await api('/api/backups?stPath=' + encodeURIComponent(stPath));
            if (fresh && fresh.ok) {
                if (Array.isArray(fresh.backups)) state.backups = fresh.backups;
                if (Array.isArray(fresh.permanentBackups)) state.permanentBackups = fresh.permanentBackups;
            }
        } catch {}
    }
    updatePermanentHeaderPills(ctx);
    const inlinePanel = $('permanentBackupPanel');
    if (inlinePanel) {
        inlinePanel.innerHTML = buildPermanentSectionHtml(ctx, { includeRefresh: true });
        bindPermanentSectionEvents(ctx, inlinePanel);
    }
    if (isDialogOpen($('backupModal'))) {
        renderModalBackupList(ctx);
    }
    if (state.isBusy && typeof ctx.setBusyLock === 'function') {
        ctx.setBusyLock(true);
    }
}

/**
 * Opens the Restore Backup modal populated with Permanent Vault & Optimizer code backups.
 * @param {UiContext} ctx
 * @param {{ skipFetch?: boolean }} [options]
 * @returns {Promise<void>}
 */
export async function openBackupModal(ctx, { skipFetch = false } = {}) {
    const { $ } = ctx;
    openDialog($('backupModal'));
    await refreshPermanentBackupViews(ctx, { fetchFresh: !skipFetch });
}

/**
 * Opens the cross-platform touch-friendly folder picker modal.
 * @param {UiContext} ctx
 * @param {string} [dir]
 * @returns {Promise<void>}
 */
export async function openWebFolderBrowser(ctx, dir = '') {
    const { $, runScan } = ctx;
    openDialog($('folderModal'));
    const listContainer = $('folderListContainer');
    let res;
    try {
        res = await api('/api/list-dirs', { method: 'POST', body: JSON.stringify({ dir }) });
    } catch (err) {
        if (listContainer) listContainer.innerHTML = `<div style="color:#fca5a5;">Lỗi kết nối khi đọc thư mục: ${esc(err?.message || 'Không rõ')}</div>`;
        return;
    }
    if (!res.ok) {
        if (listContainer) listContainer.innerHTML = `<div style="color:#fca5a5;">Không đọc được thư mục: ${esc(res.error)}</div>`;
        return;
    }
    ctx.browseState.currentDir = res.current;
    ctx.browseState.parentDir = res.parent;
    const currentPathEl = $('folderCurrentPath');
    if (currentPathEl) currentPathEl.textContent = res.current;
    const btnDirUp = /** @type {HTMLButtonElement | null} */ ($('btnDirUp'));
    if (btnDirUp) btnDirUp.disabled = !res.parent;
    $('btnUseCurrentDir')?.classList.toggle('hidden', !res.isCurrentST);

    if (!listContainer) return;
    if (!res.dirs.length) {
        listContainer.innerHTML = '<div style="color:var(--text-dim); padding:10px 0;">Không có thư mục con nào.</div>';
    } else {
        listContainer.innerHTML = res.dirs.map(d => `
          <button type="button" class="dir-row ${d.isST ? 'is-st' : ''}" data-path="${esc(d.path)}" data-st="${d.isST ? '1' : '0'}">
            <span>${d.isST ? '⚡' : '📁'} ${esc(d.name)}</span>
            ${d.isST ? '<span class="pill pill-green">Thư mục ST ✅ (Chạm chọn)</span>' : '<span style="color:var(--text-dim);" aria-hidden="true">›</span>'}
          </button>
        `).join('');
        listContainer.querySelectorAll('.dir-row').forEach(el => {
            const row = /** @type {HTMLElement} */ (el);
            row.addEventListener('click', () => {
                if (row.dataset.st === '1') {
                    const stInput = /** @type {HTMLInputElement | null} */ ($('stPathInput'));
                    if (stInput) stInput.value = row.dataset.path || '';
                    closeDialog($('folderModal'));
                    runScan();
                } else {
                    openWebFolderBrowser(ctx, row.dataset.path || '');
                }
            });
        });
    }
}

/**
 * Fetches log file list and content into the Log Viewer modal.
 * @param {UiContext} ctx
 * @param {string} [selectedFile]
 * @returns {Promise<void>}
 */
export async function loadLogModal(ctx, selectedFile = '') {
    const { $ } = ctx;
    const logPre = $('logContentPre');
    const q = selectedFile ? ('?file=' + encodeURIComponent(selectedFile)) : '';
    try {
        const res = await api('/api/logs' + q);
        if (!res.ok) {
            if (logPre) logPre.textContent = `❌ Không tải được nhật ký: ${res.error || 'Lỗi không rõ'}`;
            return;
        }
        const sel = /** @type {HTMLSelectElement | null} */ ($('logFileSelect'));
        if (sel) {
            sel.innerHTML = (res.files || []).map(f =>
                `<option value="${esc(f.name)}" ${f.name === res.selectedFile ? 'selected' : ''}>${esc(f.name)} (${f.sizeKB} KB)${f.isCurrent ? ' — Phiên hiện tại' : ''}</option>`,
            ).join('');
        }
        if (logPre) logPre.textContent = res.content || '(Chưa có nhật ký)';
    } catch (err) {
        if (logPre) logPre.textContent = `❌ Lỗi kết nối khi tải nhật ký: ${err?.message || 'Không rõ'}`;
    }
}

/**
 * Opens the Log Viewer modal and loads the active session log.
 * @param {UiContext} ctx
 * @returns {Promise<void>}
 */
export async function openLogModal(ctx) {
    const { $ } = ctx;
    openDialog($('logModal'));
    await loadLogModal(ctx);
}

/**
 * Triggers download of the currently selected log file.
 * @param {UiContext} ctx
 * @returns {void}
 */
export function downloadCurrentLog(ctx) {
    const { $ } = ctx;
    const f = /** @type {HTMLSelectElement | null} */ ($('logFileSelect'))?.value || '';
    window.location.href = '/api/logs/download' + (f ? ('?file=' + encodeURIComponent(f)) : '');
}

/**
 * Binds event listeners for backup, folder browser, and log viewer modals.
 * @param {UiContext} ctx
 * @returns {void}
 */
export function initModals(ctx) {
    const { $, runScan } = ctx;

    $('btnCloseFolderModal')?.addEventListener('click', () => closeDialog($('folderModal')));
    $('folderModal')?.addEventListener('click', (e) => { if (e.target === $('folderModal')) closeDialog($('folderModal')); });
    $('btnDirUp')?.addEventListener('click', () => {
        if (ctx.browseState.parentDir) openWebFolderBrowser(ctx, ctx.browseState.parentDir);
    });
    $('btnUseCurrentDir')?.addEventListener('click', () => {
        const stInput = /** @type {HTMLInputElement | null} */ ($('stPathInput'));
        if (stInput) stInput.value = ctx.browseState.currentDir;
        closeDialog($('folderModal'));
        runScan();
    });

    $('btnOpenLogs')?.addEventListener('click', () => openLogModal(ctx));
    $('btnCloseLogModal')?.addEventListener('click', () => closeDialog($('logModal')));
    $('logModal')?.addEventListener('click', (e) => { if (e.target === $('logModal')) closeDialog($('logModal')); });
    $('logFileSelect')?.addEventListener('change', () => {
        const logSel = /** @type {HTMLSelectElement | null} */ ($('logFileSelect'));
        loadLogModal(ctx, logSel?.value || '');
    });
    $('btnDownloadLog')?.addEventListener('click', () => downloadCurrentLog(ctx));
    $('btnOpenLogFolder')?.addEventListener('click', async () => {
        try {
            const res = await api('/api/logs/open-folder', { method: 'POST', body: '{}' });
            if (!res.ok) showToast('Không mở được thư mục logs: ' + (res.error || 'Lỗi không rõ'), 'error', 6000);
        } catch (err) {
            showToast('Lỗi kết nối khi mở thư mục logs: ' + (err?.message || 'Không rõ'), 'error', 6000);
        }
    });
    $('btnCopyLog')?.addEventListener('click', async () => {
        const copyBtn = $('btnCopyLog');
        try {
            await navigator.clipboard.writeText($('logContentPre')?.textContent || '');
            if (copyBtn) {
                copyBtn.textContent = 'Đã copy';
                setTimeout(() => { copyBtn.innerHTML = '<svg class="icon" aria-hidden="true"><use href="#ic-copy"/></svg> Copy Log'; }, 1600);
            }
        } catch {
            showToast('Không tự copy được, bạn hãy bấm nút Tải file .log nhé.', 'warning', 5000);
        }
    });

    $('btnOpenBackups')?.addEventListener('click', () => openBackupModal(ctx));
    $('btnCloseModal')?.addEventListener('click', () => closeDialog($('backupModal')));
    $('backupModal')?.addEventListener('click', (e) => { if (e.target === $('backupModal')) closeDialog($('backupModal')); });

    /** @type {Array<Record<string, any>> | null} */
    let cachedGlossaryTerms = null;
    /**
     * @param {string} [query]
     * @returns {void}
     */
    const renderGlossaryRows = (query = '') => {
        const box = $('glossaryListContainer');
        if (!box || !Array.isArray(cachedGlossaryTerms)) return;
        const q = String(query || '').trim().toLowerCase();
        const filtered = cachedGlossaryTerms.filter((t) => {
            if (!q) return true;
            return `${t.term} ${t.shortTitle} ${t.meaning} ${t.analogy} ${t.howToFix}`.toLowerCase().includes(q);
        });
        if (!filtered.length) {
            box.innerHTML = '<div style="color:var(--text-dim);padding:10px 0;">Không tìm thấy thuật ngữ phù hợp.</div>';
            return;
        }
        box.innerHTML = filtered.map((t) => `
          <div style="padding:11px 13px;background:var(--bg-card-2);border:1px solid var(--border);border-radius:11px;">
            <div style="font-weight:700;color:#a5b4fc;font-size:13.5px;">${esc(t.term)} <span style="font-weight:500;color:var(--text-dim);">— ${esc(t.shortTitle)}</span></div>
            <div style="font-size:12.8px;color:#e2e8f0;margin-top:4px;">${esc(t.meaning)}</div>
            <div style="font-size:12.2px;color:var(--text-dim);margin-top:3px;"><i>Ví dụ dễ hiểu:</i> ${esc(t.analogy)}</div>
            <div style="font-size:12.2px;margin-top:4px;"><span style="color:#6ee7b7;"><b>Mức tốt:</b> ${esc(t.goodRange)}</span> • <span style="color:#fde68a;"><b>Cảnh báo:</b> ${esc(t.warnRange)}</span></div>
            <div style="font-size:12.2px;color:#c7d2fe;margin-top:3px;"><b>Cách xử lý:</b> ${esc(t.howToFix)}</div>
          </div>
        `).join('');
    };

    const btnOpenGlossary = $('btnOpenGlossary');
    if (btnOpenGlossary && $('glossaryModal')) {
        btnOpenGlossary.addEventListener('click', async () => {
            openDialog($('glossaryModal'));
            const glossaryBox = $('glossaryListContainer');
            if (!cachedGlossaryTerms) {
                if (glossaryBox) glossaryBox.innerHTML = '<div style="color:var(--text-dim);">Đang tải danh sách giải thích...</div>';
                try {
                    const res = await api('/api/glossary');
                    if (!res.ok || !Array.isArray(res.terms)) {
                        if (glossaryBox) glossaryBox.innerHTML = `<div style="color:#fca5a5;">❌ Không tải được thuật ngữ: ${esc(res.error || 'Lỗi không rõ')}</div>`;
                        return;
                    }
                    cachedGlossaryTerms = res.terms;
                } catch (err) {
                    if (glossaryBox) glossaryBox.innerHTML = `<div style="color:#fca5a5;">❌ Lỗi kết nối khi tải thuật ngữ: ${esc(err?.message || 'Không rõ')}</div>`;
                    return;
                }
            }
            const searchIn = /** @type {HTMLInputElement | null} */ ($('glossarySearchInput'));
            renderGlossaryRows(searchIn?.value || '');
        });
        $('btnCloseGlossaryModal')?.addEventListener('click', () => closeDialog($('glossaryModal')));
        $('glossaryModal')?.addEventListener('click', (e) => { if (e.target === $('glossaryModal')) closeDialog($('glossaryModal')); });
        $('glossarySearchInput')?.addEventListener('input', () => {
            const searchIn = /** @type {HTMLInputElement | null} */ ($('glossarySearchInput'));
            renderGlossaryRows(searchIn?.value || '');
        });
    }
}

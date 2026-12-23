// @ts-check
import { api, esc } from './api-client.mjs';
import { guessCharacterDirFromPath } from './dashboard-model.mjs';
import { showConfirm, showToast } from './modals.mjs';

/** @typedef {import('./main.mjs').UiContext} UiContext */

/**
 * Populates the target character dropdown for local >500MB chat import.
 * @param {UiContext} ctx
 * @param {string} [stPathArg]
 * @param {string} [userHandleArg]
 * @returns {Promise<void>}
 */
export async function loadChatImportCharacters(ctx, stPathArg = '', userHandleArg = '') {
    const { $ } = ctx;
    const stInput = /** @type {HTMLInputElement | null} */ ($('stPathInput'));
    const stPath = (stPathArg || stInput?.value || '').trim();
    const sel = /** @type {HTMLSelectElement | null} */ ($('chatLocalCharSelect'));
    if (!stPath || !sel) return;
    const prevVal = sel.value;
    const userSel = /** @type {HTMLSelectElement | null} */ ($('userHandleSelect'));
    const userHandle = userHandleArg || ctx.state?.scan?.userHandle || ((!userSel || userSel.classList.contains('hidden')) ? 'default-user' : (userSel.value || 'default-user'));
    try {
        const res = await api('/api/chat-clean/characters', {
            method: 'POST',
            body: JSON.stringify({ stPath, userHandle }),
        });
        if (!res.ok || !Array.isArray(res.characters)) return;
        if (!res.characters.length) {
            sel.innerHTML = '<option value="">-- Chưa tìm thấy thẻ nhân vật nào --</option>';
            return;
        }
        sel.innerHTML = res.characters.map(c =>
            `<option value="${esc(c.dirName)}">${esc(c.dirName)}${c.chatCount ? ` (${c.chatCount} save)` : ''}</option>`,
        ).join('');
        if (prevVal && res.characters.some(c => c.dirName === prevVal)) {
            sel.value = prevVal;
        }
        const chatPathInput = /** @type {HTMLInputElement | null} */ ($('chatCleanPathInput'));
        const guessed = guessCharacterDirFromPath(chatPathInput?.value || '', res.characters);
        if (guessed) sel.value = guessed;
    } catch {}
}

/**
 * Renders foreign chat_metadata.variables scan results with per-key checkboxes.
 * @param {UiContext} ctx
 * @param {{ ok: boolean, error?: string, affectedFiles?: Array<Record<string, any>>, scannedFiles?: number, durationMs?: number, totalForeignMB?: number }} res
 * @returns {void}
 */
export function renderForeignMetaScan(ctx, res) {
    const { $ } = ctx;
    const box = $('foreignMetaResult');
    if (!box) return;
    if (!res.ok) {
        box.className = 'alert alert-red';
        box.innerHTML = `<div>❌</div><div><strong>Lỗi quét khóa ngoại lai:</strong> ${esc(res.error || 'Không rõ lỗi')}</div>`;
        box.classList.remove('hidden');
        return;
    }
    const affected = res.affectedFiles || [];
    if (affected.length === 0) {
        box.className = 'alert alert-green';
        box.innerHTML = `<div>✅</div><div>Đã quét <b>${res.scannedFiles}</b> file save &ge;10 MB trong <b>${res.durationMs} ms</b>: không phát hiện khóa ngoại lai timestamp nào trong <code>chat_metadata.variables</code>.</div>`;
        box.classList.remove('hidden');
        return;
    }
    box.className = '';
    box.innerHTML = `<div style="font-size:12.5px; color:#fde68a; margin-bottom:8px;">⚠️ Tìm thấy <b>${affected.length}</b> file save có khóa ngoại lai (tổng <b>${res.totalForeignMB} MB</b> trên ${res.scannedFiles} file đã quét trong ${res.durationMs} ms):</div>`
        + affected.map((f, idx) => `
          <div class="alert alert-yellow" style="flex-direction:column; align-items:stretch; gap:8px; margin-bottom:8px;">
            <div style="display:flex; justify-content:space-between; flex-wrap:wrap; gap:6px; font-size:12.6px;">
              <span>📁 <strong>${esc(f.character)}</strong> / <code>${esc(f.fileName)}</code></span>
              <span>Dung lượng: <b>${f.fileMB} MB</b> (Dòng 0: ${f.line0MB} MB • Ngoại lai: <b style="color:#f87171;">${f.foreignMB} MB</b> / ${f.foreignPct}%)</span>
            </div>
            <div style="display:flex; flex-direction:column; gap:4px; max-height:170px; overflow:auto; padding:6px 8px; background:rgba(15,23,42,0.55); border-radius:8px;">
              ${f.foreignKeys.map(k => `
                <label style="display:flex; align-items:center; justify-content:space-between; gap:8px; font-size:12px; cursor:pointer;">
                  <span style="display:flex; align-items:center; gap:6px;">
                    <input type="checkbox" class="foreign-key-cb" data-file-idx="${idx}" value="${esc(k.key)}" checked style="accent-color:#f43f5e;" />
                    <code>${esc(k.key)}</code>
                  </span>
                  <span style="color:#fca5a5; white-space:nowrap;">${k.mb >= 0.1 ? (k.mb + ' MB') : (k.kb + ' KB')}</span>
                </label>
              `).join('')}
            </div>
            <div style="display:flex; justify-content:flex-end; gap:8px;">
              <button type="button" class="btn-primary btn-clean-foreign-file" data-file-idx="${idx}" data-file-path="${esc(f.filePath)}" data-file-name="${esc(f.fileName)}">🛡️ Sao Lưu &amp; Dọn Khóa Đã Chọn</button>
            </div>
          </div>
        `).join('');
    box.classList.remove('hidden');
}

/**
 * Binds event listeners for .jsonl chat rescue/local import, foreign metadata cleaner, and Heavy Radar.
 * @param {UiContext} ctx
 * @returns {void}
 */
export function initChatToolsPanel(ctx) {
    const { $ } = ctx;
    const runWithBusy = typeof ctx?.runWithBusy === 'function' ? ctx.runWithBusy : (fn) => fn();
    const postMutation = typeof ctx?.postMutation === 'function'
        ? ctx.postMutation
        : (url, payload) => api(url, { method: 'POST', body: JSON.stringify(payload) });

    $('btnBrowseChatJsonl')?.addEventListener('click', async () => {
        const btn = /** @type {HTMLButtonElement | null} */ ($('btnBrowseChatJsonl'));
        const box = $('chatCleanResult');
        if (btn) btn.disabled = true;
        try {
            const res = await api('/api/chat-clean/browse', { method: 'POST', body: '{}' });
            if (res.ok && res.path) {
                const pathInput = /** @type {HTMLInputElement | null} */ ($('chatCleanPathInput'));
                if (pathInput) pathInput.value = res.path;
                $('btnInspectChatJsonl')?.click();
            } else if (!res.ok && box) {
                box.className = 'alert alert-red';
                box.textContent = '❌ ' + (res.error || 'Không mở được hộp thoại chọn file .jsonl.');
                box.classList.remove('hidden');
            }
        } catch (err) {
            if (box) {
                box.className = 'alert alert-red';
                box.textContent = '❌ Lỗi kết nối khi chọn file .jsonl: ' + (err?.message || 'Không rõ');
                box.classList.remove('hidden');
            }
        } finally {
            if (btn) btn.disabled = false;
        }
    });

    $('btnInspectChatJsonl')?.addEventListener('click', async () => {
        const filePath = /** @type {HTMLInputElement | null} */ ($('chatCleanPathInput'))?.value.trim() || '';
        const keepLine0Tmn = Boolean(/** @type {HTMLInputElement | null} */ ($('chatKeepLine0Tmn'))?.checked ?? true);
        const box = $('chatCleanResult');
        if (!filePath) {
            if (box) {
                box.className = 'alert alert-red';
                box.textContent = 'Vui lòng chọn hoặc dán đường dẫn file .jsonl trước.';
                box.classList.remove('hidden');
            }
            return;
        }
        const btn = /** @type {HTMLButtonElement | null} */ ($('btnInspectChatJsonl'));
        if (btn) {
            btn.disabled = true;
            btn.innerHTML = '<span class="spinner"></span> Đang soi streaming...';
        }
        try {
            const res = await api('/api/chat-clean/inspect', {
                method: 'POST',
                body: JSON.stringify({ filePath, keepRecent: 20, keepLine0Tmn }),
            });
            if (box) {
                if (!res.ok) {
                    box.className = 'alert alert-red';
                    box.textContent = '❌ ' + (res.error || 'Không đọc được file .jsonl');
                } else {
                    const b = res.breakdown || {};
                    box.className = res.exceedsV8Limit ? 'alert alert-amber' : 'alert alert-green';
                    box.style.marginBottom = '0';
                    box.innerHTML = `<div>📊</div><div style="flex:1; font-size:12.8px; line-height:1.55;">
                  <strong>${esc(res.fileName)}</strong>: <b>${res.sizeMB} MB</b> • <b>${res.totalMessages.toLocaleString('vi-VN')}</b> tin nhắn
                  ${res.exceedsV8Limit ? '<br><span style="color:#fca5a5;">⚠️ <b>Vượt ngưỡng 500 MB / 512 MiB của SillyTavern &amp; Node V8</b> → không thể nhập trực tiếp nếu chưa làm nhẹ!</span>' : ''}
                  <ul style="margin:6px 0 6px 18px;">
                    <li><b><code>mqzn_chat_data</code> (lịch sử trùng Script TMN):</b> ${b.mqznMB} MB (${b.mqznSlots} lần chép)</li>
                    <li><b><code>hash_sheets</code> + <code>tableEditMatches</code> + cell chết:</b> ${(b.hashSheetsMB + b.tableEditMB + b.cellHistoryDeadMB).toFixed(2)} MB</li>
                    <li><b><code>swipes</code> trùng/cũ + <code>swipe_info</code>:</b> ${(b.swipesTotalMB + b.swipeInfoMB).toFixed(2)} MB</li>
                    <li><b><code>reasoning_signature</code> (token suy nghĩ ẩn):</b> ${b.reasoningSigMB} MB</li>
                    <li><b>Biến MVU <code>stat_data</code> lặp theo lượt cũ:</b> ${b.oldVarsMB} MB</li>
                    <li><b>Nội dung truyện thật (<code>mes</code> cả ${res.totalMessages} tin):</b> ${b.mesMB} MB</li>
                  </ul>
                  👉 <b>Dự kiến sau làm nhẹ:</b> Cân bằng siêu mượt ≈ <b>${res.estimatedSmartMB} MB</b> • Chỉ xóa rác chết ≈ <b>${res.estimatedLosslessMB} MB</b>
                </div>`;
                }
                box.classList.remove('hidden');
            }
        } catch (err) {
            if (box) {
                box.className = 'alert alert-red';
                box.textContent = '❌ Lỗi kết nối khi soi file .jsonl: ' + (err?.message || 'Không rõ');
                box.classList.remove('hidden');
            }
        } finally {
            if (btn) {
                btn.disabled = false;
                btn.textContent = 'Soi Dung Lượng';
            }
        }
    });

    $('btnRefreshLocalChars')?.addEventListener('click', () => loadChatImportCharacters(ctx));

    $('btnRunChatClean')?.addEventListener('click', async () => {
        if (ctx.state?.isBusy) return;
        const filePath = /** @type {HTMLInputElement | null} */ ($('chatCleanPathInput'))?.value.trim() || '';
        const mode = /** @type {HTMLSelectElement | null} */ ($('chatCleanMode'))?.value || '';
        const keepLine0Tmn = Boolean(/** @type {HTMLInputElement | null} */ ($('chatKeepLine0Tmn'))?.checked);
        const box = $('chatCleanResult');
        if (!filePath) {
            if (box) {
                box.className = 'alert alert-red';
                box.textContent = 'Vui lòng chọn hoặc dán đường dẫn file .jsonl trước.';
                box.classList.remove('hidden');
            }
            return;
        }
        const btn = /** @type {HTMLButtonElement | null} */ ($('btnRunChatClean'));
        await runWithBusy(async () => {
            if (btn) {
                btn.disabled = true;
                btn.innerHTML = '<span class="spinner"></span> Đang xử lý streaming...';
            }
            try {
                const res = await postMutation('/api/chat-clean/run', { filePath, mode, keepRecent: 20, keepLine0Tmn });
                if (res.cancelled) return;
                if (box) {
                    if (!res.ok) {
                        box.className = 'alert alert-red';
                        box.textContent = '❌ ' + (res.error || 'Tối ưu save thất bại');
                    } else {
                        const s = res.stats || {};
                        box.className = 'alert alert-green';
                        box.style.marginBottom = '0';
                        box.innerHTML = `<div>🎉</div><div style="flex:1; font-size:12.8px; line-height:1.55;">
                      <strong>Xuất file làm nhẹ thành công trong ${(res.durationMs / 1000).toFixed(1)}s!</strong><br>
                      <b>${res.beforeMB} MB → ${res.afterMB} MB</b> (giảm <b>${res.savedMB} MB / ${res.savedPct}%</b> • giữ nguyên 100% <b>${res.totalMessages}</b> lời thoại${res.keptLine0Tmn ? ' + dữ liệu TMN dòng 0' : ''}!)<br>
                      📁 <b>File mới:</b> <code>${esc(res.outputPath)}</code><br>
                      <span style="opacity:0.85;">Đã dọn: ${s.mqznRemovedSlots || 0} bản sao <code>mqzn_chat_data</code>, ${s.deadCellsRemoved || 0} cell bảng chết, ${s.oldHashSheetsRemoved || 0} snapshot bảng cũ, ${s.oldVarsRemoved || 0} bản sao biến cũ, ${s.oldSwipesRemoved || 0} swipe cũ, ${s.oldReasoningSigRemoved || 0} chữ ký thinking ẩn.</span>
                    </div>`;
                    }
                    box.classList.remove('hidden');
                }
            } catch (err) {
                if (box) {
                    box.className = 'alert alert-red';
                    box.textContent = '❌ Lỗi kết nối khi tối ưu save: ' + (err?.message || 'Không rõ');
                    box.classList.remove('hidden');
                }
            } finally {
                if (btn) {
                    btn.disabled = false;
                    btn.textContent = 'Chỉ Xuất File [DA-TOI-UU]';
                }
            }
        });
    });

    $('btnRepairChatFormat')?.addEventListener('click', async () => {
        if (ctx.state?.isBusy) return;
        const filePath = /** @type {HTMLInputElement | null} */ ($('chatCleanPathInput'))?.value.trim() || '';
        const box = $('chatCleanResult');
        if (!filePath) {
            if (box) {
                box.className = 'alert alert-red';
                box.textContent = 'Vui lòng chọn hoặc dán đường dẫn file .jsonl trước.';
                box.classList.remove('hidden');
            }
            return;
        }
        const btn = /** @type {HTMLButtonElement | null} */ ($('btnRepairChatFormat'));
        await runWithBusy(async () => {
            if (btn) {
                btn.disabled = true;
                btn.innerHTML = '<span class="spinner"></span> Đang sao lưu &amp; kiểm tra định dạng...';
            }
            try {
                const res = await postMutation('/api/chat-clean/repair-format', { filePath, inPlace: false });
                if (res.cancelled) return;
                if (box) {
                    if (!res.ok) {
                        box.className = 'alert alert-red';
                        box.textContent = '❌ ' + (res.error || 'Sửa định dạng save thất bại');
                    } else {
                        const issuesHtml = (res.repairedIssues || []).length > 0
                            ? `<ul style="margin:6px 0 6px 18px;">${res.repairedIssues.map(i => `<li>${esc(i)}</li>`).join('')}</ul>`
                            : '<div>✅ File save đã đúng chuẩn 100% định dạng .jsonl của SillyTavern (không phát hiện lỗi cấu trúc).</div>';
                        const corruptNote = res.corruptLogPath
                            ? `<br>⚠️ <b>Các dòng bị cắt cụt tách riêng:</b> <code>${esc(res.corruptLogPath)}</code>`
                            : '';
                        box.className = res.corruptLinesCount > 0 ? 'alert alert-amber' : 'alert alert-green';
                        box.style.marginBottom = '0';
                        box.innerHTML = `<div>🛠️</div><div style="flex:1; font-size:12.8px; line-height:1.55;">
                      <strong>Đã kiểm tra &amp; xuất save chuẩn định dạng trong ${(res.durationMs / 1000).toFixed(2)}s!</strong><br>
                      Giữ nguyên <b>${res.validMessages}</b> tin nhắn hợp lệ • <b>${res.beforeMB} MB → ${res.afterMB} MB</b><br>
                      ${issuesHtml}
                      🛡️ <b>Bản backup gốc (không sửa):</b> <code>${esc(res.backupPath)}</code><br>
                      📁 <b>File save đã sửa chuẩn:</b> <code>${esc(res.outputPath)}</code>${corruptNote}
                    </div>`;
                    }
                    box.classList.remove('hidden');
                }
            } catch (err) {
                if (box) {
                    box.className = 'alert alert-red';
                    box.textContent = '❌ Lỗi kết nối khi sửa định dạng save: ' + (err?.message || 'Không rõ');
                    box.classList.remove('hidden');
                }
            } finally {
                if (btn) {
                    btn.disabled = false;
                    btn.textContent = 'Sửa Định Dạng Save (.jsonl)';
                }
            }
        });
    });

    $('btnImportChatLocal')?.addEventListener('click', async () => {
        if (ctx.state?.isBusy) return;
        const filePath = /** @type {HTMLInputElement | null} */ ($('chatCleanPathInput'))?.value.trim() || '';
        const stPath = /** @type {HTMLInputElement | null} */ ($('stPathInput'))?.value.trim() || '';
        const charDirName = /** @type {HTMLSelectElement | null} */ ($('chatLocalCharSelect'))?.value || '';
        const mode = /** @type {HTMLSelectElement | null} */ ($('chatLocalImportMode'))?.value || '';
        const keepLine0Tmn = Boolean(/** @type {HTMLInputElement | null} */ ($('chatKeepLine0Tmn'))?.checked);
        const userSel = /** @type {HTMLSelectElement | null} */ ($('userHandleSelect'));
        const userHandle = (!userSel || userSel.classList.contains('hidden')) ? 'default-user' : (userSel.value || 'default-user');
        const box = $('chatCleanResult');

        if (!filePath) {
            if (box) {
                box.className = 'alert alert-red';
                box.textContent = 'Vui lòng chọn hoặc dán đường dẫn file .jsonl trước.';
                box.classList.remove('hidden');
            }
            return;
        }
        if (!stPath || !charDirName) {
            if (box) {
                box.className = 'alert alert-red';
                box.textContent = 'Vui lòng chọn thư mục SillyTavern (bên trên) và thẻ nhân vật nhận save.';
                box.classList.remove('hidden');
            }
            return;
        }

        const btn = /** @type {HTMLButtonElement | null} */ ($('btnImportChatLocal'));
        await runWithBusy(async () => {
            if (btn) {
                btn.disabled = true;
                btn.innerHTML = '<span class="spinner"></span> Đang nhập qua Local...';
            }
            try {
                const res = await postMutation('/api/chat-clean/import-local', { filePath, stPath, userHandle, charDirName, mode, keepRecent: 20, keepLine0Tmn });
                if (res.cancelled) return;
                if (box) {
                    if (!res.ok) {
                        box.className = 'alert alert-red';
                        box.textContent = '❌ ' + (res.error || 'Nhập Local thất bại');
                    } else {
                        box.className = res.v8Warning ? 'alert alert-amber' : 'alert alert-green';
                        box.style.marginBottom = '0';
                        const v8Msg = res.v8Warning
                            ? '<br><span style="color:#fca5a5;">⚠️ <b>Cảnh báo kỹ thuật:</b> File vẫn nặng <b>' + res.afterMB + ' MB</b> (&gt;490 MB) — chạm trần chuỗi <code>512 MiB</code> của engine Chromium/Node V8 nên SillyTavern có thể báo <code>ERR_STRING_TOO_LONG</code> khi mở! Khuyên chọn chế độ <b>"⚡ Nhập Local + Cắt bản sao rác &amp; làm nhẹ"</b> để đưa về dưới 100 MB (giữ 100% lời thoại &amp; TMN!).</span>'
                            : '';
                        const sizeNote = res.mode === 'raw'
                            ? `<b>${res.afterMB} MB</b> (chép nguyên bản 100%)`
                            : `<b>${res.beforeMB} MB → ${res.afterMB} MB</b> (giảm <b>${res.savedPct}%</b> • giữ 100% <b>${res.totalMessages}</b> lời thoại${res.keptLine0Tmn ? ' + TMN dòng 0' : ''})`;
                        box.innerHTML = `<div>📥</div><div style="flex:1; font-size:12.8px; line-height:1.55;">
                      <strong>Đã nhập Save vào thẻ "${esc(res.charDirName)}" qua Local thành công (${(res.durationMs / 1000).toFixed(1)}s)!</strong><br>
                      ${sizeNote}<br>
                      📁 <b>Đã chép vào:</b> <code>${esc(res.destPath)}</code>${v8Msg}<br>
                      👉 Mở SillyTavern → chọn thẻ <b>${esc(res.charDirName)}</b> → <b>Manage Chat Files</b> → chọn <code>${esc(res.destFileName)}</code> để chơi ngay!
                    </div>`;
                        loadChatImportCharacters(ctx, stPath, userHandle);
                    }
                    box.classList.remove('hidden');
                }
            } catch (err) {
                if (box) {
                    box.className = 'alert alert-red';
                    box.textContent = '❌ Lỗi kết nối khi nhập Local: ' + (err?.message || 'Không rõ');
                    box.classList.remove('hidden');
                }
            } finally {
                if (btn) {
                    btn.disabled = false;
                    btn.textContent = 'Nhập Save Qua Local';
                }
            }
        });
    });

    $('btnScanForeignMeta')?.addEventListener('click', async () => {
        const stPath = /** @type {HTMLInputElement | null} */ ($('stPathInput'))?.value.trim() || '';
        const userHandle = /** @type {HTMLSelectElement | null} */ ($('userHandleSelect'))?.value || 'default-user';
        const box = $('foreignMetaResult');
        if (!stPath) {
            if (box) {
                box.className = 'alert alert-red';
                box.innerHTML = '<div>⚠️</div><div>Hãy nhập hoặc quét đường dẫn thư mục SillyTavern ở trên trước.</div>';
                box.classList.remove('hidden');
            }
            return;
        }
        const btn = /** @type {HTMLButtonElement | null} */ ($('btnScanForeignMeta'));
        if (btn) {
            btn.disabled = true;
            btn.textContent = '⏳ Đang quét dòng 0...';
        }
        try {
            const res = await api('/api/chat-clean/scan-foreign-meta', {
                method: 'POST',
                body: JSON.stringify({ stPath, userHandle }),
            });
            renderForeignMetaScan(ctx, res);
        } catch (err) {
            if (box) {
                box.className = 'alert alert-red';
                box.innerHTML = `<div>❌</div><div><strong>Lỗi kết nối khi quét khóa ngoại lai:</strong> ${esc(err?.message || 'Không rõ')}</div>`;
                box.classList.remove('hidden');
            }
        } finally {
            if (btn) {
                btn.disabled = false;
                btn.textContent = 'Quét Save ≥10 MB Có Biến Rác';
            }
        }
    });

    $('foreignMetaResult')?.addEventListener('click', async (e) => {
        const target = /** @type {HTMLElement | null} */ (e.target);
        const btn = /** @type {HTMLButtonElement | null} */ (target?.closest?.('.btn-clean-foreign-file') || null);
        if (!btn || ctx.state?.isBusy) return;
        const idx = btn.dataset.fileIdx || '';
        const filePath = btn.dataset.filePath || '';
        const fileName = btn.dataset.fileName || '';
        const selectedKeys = [...document.querySelectorAll(`.foreign-key-cb[data-file-idx="${idx}"]:checked`)].map(cb => /** @type {HTMLInputElement} */ (cb).value);
        if (selectedKeys.length === 0) {
            showToast('Bạn chưa tích chọn khóa ngoại lai nào để dọn.', 'warning');
            return;
        }
        const okConfirm = await showConfirm(`Tool sẽ tạo bản sao lưu SHA-256 của "${fileName}" trước khi xóa ${selectedKeys.length} khóa ngoại lai đã chọn.\nCác lời thoại (dòng 1..hết) được giữ nguyên từng byte.\n\nTiếp tục?`, { title: 'Dọn khóa ngoại lai', confirmText: 'Sao lưu & Dọn', isDanger: true });
        if (!okConfirm) return;
        await runWithBusy(async () => {
            btn.disabled = true;
            btn.textContent = '⏳ Đang sao lưu SHA-256 & dọn...';
            const box = $('chatCleanResult');
            try {
                const stPath = /** @type {HTMLInputElement | null} */ ($('stPathInput'))?.value.trim() || '';
                const userHandle = /** @type {HTMLSelectElement | null} */ ($('userHandleSelect'))?.value || 'default-user';
                const res = await postMutation('/api/chat-clean/clean-foreign-meta', {
                    filePath,
                    keysToRemove: selectedKeys,
                    stPath,
                    userHandle,
                });
                if (res.cancelled) return;
                if (box) {
                    if (!res.ok) {
                        box.className = 'alert alert-red';
                        box.innerHTML = `<div>❌</div><div><strong>Dọn thất bại:</strong> ${esc(res.error || 'Lỗi')}</div>`;
                    } else {
                        box.className = 'alert alert-green';
                        box.innerHTML = `<div>✅</div><div style="font-size:12.6px; line-height:1.55;">
                      <strong>Đã sao lưu &amp; dọn sạch ${res.removedKeys.length} khóa ngoại lai trong <code>${esc(res.fileName)}</code> (${res.durationMs} ms)!</strong><br>
                      <b>${res.beforeMB} MB → ${res.afterMB} MB</b> (giảm <b>${res.savedMB} MB / ${res.savedPct}%</b> • giữ <b>${res.keptKeysCount}</b> biến hợp lệ)<br>
                      🛡️ Bản backup gốc: <code>${esc(res.backupPath)}</code>
                    </div>`;
                        setTimeout(() => $('btnScanForeignMeta')?.click(), 0);
                    }
                    box.classList.remove('hidden');
                }
            } catch (err) {
                if (box) {
                    box.className = 'alert alert-red';
                    box.innerHTML = `<div>❌</div><div><strong>Lỗi kết nối khi dọn khóa ngoại lai:</strong> ${esc(err?.message || 'Không rõ')}</div>`;
                    box.classList.remove('hidden');
                }
            } finally {
                btn.disabled = false;
                btn.textContent = 'Sao Lưu & Dọn Khóa Đã Chọn';
            }
        });
    });

    $('btnScanHeavyRadar')?.addEventListener('click', async () => {
        const stPath = /** @type {HTMLInputElement | null} */ ($('stPathInput'))?.value.trim() || '';
        const box = $('heavyRadarResult');
        if (!stPath) {
            if (box) {
                box.className = 'alert alert-amber';
                box.innerHTML = '<div>⚠️</div><div>Hãy chọn thư mục SillyTavern trước khi quét Radar.</div>';
                box.classList.remove('hidden');
            }
            return;
        }
        const btn = /** @type {HTMLButtonElement | null} */ ($('btnScanHeavyRadar'));
        if (btn) {
            btn.disabled = true;
            btn.textContent = '⏳ Đang soi...';
        }
        try {
            const userHandle = /** @type {HTMLSelectElement | null} */ ($('userHandleSelect'))?.value || 'default-user';
            const res = await api('/api/heavy-radar', {
                method: 'POST',
                body: JSON.stringify({ stPath, userHandle }),
            });
            if (box) {
                if (!res.ok) {
                    box.className = 'alert alert-red';
                    box.innerHTML = `<div>❌</div><div>${esc(res.error || 'Lỗi quét Radar')}</div>`;
                } else {
                    const rows = (res.culprits || []).map(c => {
                        const badge = c.severity === 'high' ? '#f87171' : (c.severity === 'medium' ? '#fbbf24' : '#38bdf8');
                        return `<div style="padding:7px 10px; margin-bottom:6px; border:1px solid var(--border); border-radius:8px; background:rgba(15,23,42,0.55); font-size:12.2px;">
                      <span style="color:${badge}; font-weight:700;">[${esc(c.category)}] ${esc(c.name)}</span>
                      <span class="pill" style="margin-left:6px;">${esc(c.metric)}</span><br>
                      <span style="color:var(--text-dim);">${esc(c.detail)}</span><br>
                      <span style="color:#a7f3d0;">💡 ${esc(c.recommendation)}</span>
                    </div>`;
                    }).join('');
                    box.className = 'alert alert-green';
                    box.innerHTML = `<div style="width:100%;">
                  <div style="font-size:12.6px; margin-bottom:8px;">
                    ✅ <b>Radar (${res.durationMs} ms)</b>: <code>settings.json</code> <b>${res.summary.settingsSizeMB} MB</b> • Worldbook <b>${res.summary.worldbookCount}</b> cuốn (${res.summary.worldbookTotalMB} MB) • Preset <b>${res.summary.presetCount}</b> (${res.summary.presetTotalMB} MB) • TMN ngoại lai <b>${res.summary.foreignTmnMB} MB</b>
                  </div>
                  ${rows || '<div>Không phát hiện tác nhân gây nặng bất thường.</div>'}
                </div>`;
                }
                box.classList.remove('hidden');
            }
        } catch (err) {
            if (box) {
                box.className = 'alert alert-red';
                box.innerHTML = `<div>❌</div><div>Lỗi kết nối khi quét Radar: ${esc(err?.message || 'Không rõ')}</div>`;
                box.classList.remove('hidden');
            }
        } finally {
            if (btn) {
                btn.disabled = false;
                btn.textContent = 'Quét Tác Nhân Gây Nặng';
            }
        }
    });
}

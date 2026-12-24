// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
const B64_DATA_URI_RE = /data:(?:image|audio|video|font|application|text)\/[a-zA-Z0-9.+_-]+(?:;[a-zA-Z0-9=._-]+)*;base64,[A-Za-z0-9+/=]{512,}/g;
const B64_RAW_MAGIC_RE = /(?:iVBORw0KGgo|\/9j\/4[A-Za-z0-9+/]|UklGR|R0lGOD[lh]|d09GMg|T2dnUw|SUQz|JVBERi0)[A-Za-z0-9+/=]{2048,}/g;
const B64_TOKEN_RE = /⟦ST_B64_\d+\|[^⟧]+⟧/g;

const AUTO_FOLD_B64_BYTES = 16 * 1024;
const HEAVY_PREVIEW_CHARS = 150 * 1000;
const HEAVY_NOWRAP_CHARS = 30 * 1000;
const PREVIEW_SLICE_CHARS = 8000;

let b64TokenCounter = 0;

/**
 * @param {any} raw
 * @returns {string}
 */
function escapeToastHtml(raw) {
    return String(raw ?? '').replace(/[&<>"']/g, (ch) => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
    }[ch] || ch));
}

/**
 * @param {number} chars
 * @returns {string}
 */
export function fmtSize(chars) {
    if (chars >= 1024 * 1024) return `${(chars / (1024 * 1024)).toFixed(2)} MB`;
    if (chars >= 1024) return `${(chars / 1024).toFixed(1)} KB`;
    return `${chars} ký tự`;
}

/**
 * @param {string} str
 * @returns {number}
 */
export function countLinesFast(str) {
    if (!str) return 0;
    let lines = 1;
    for (let i = 0; i < str.length; i++) {
        if (str.charCodeAt(i) === 10) lines++;
    }
    return lines;
}

/**
 * @param {string} text
 * @param {Map<string, string>} b64Map
 * @returns {{ text: string, count: number, totalBytes: number }}
 */
export function foldBase64InText(text, b64Map) {
    let count = 0;
    let totalBytes = 0;

    /**
     * @param {string} label
     * @param {string} raw
     * @returns {string}
     */
    const makeToken = (label, raw) => {
        count++;
        totalBytes += raw.length;
        const kb = Math.max(1, Math.round(raw.length / 1024));
        let tok;
        do {
            b64TokenCounter++;
            tok = `⟦ST_B64_${b64TokenCounter}|${label}|${kb}KB⟧`;
        } while (b64Map.has(tok) || text.includes(tok));
        b64Map.set(tok, raw);
        return tok;
    };

    let out = text.replace(B64_DATA_URI_RE, (match) => {
        const mimeMatch = match.match(/^data:([^;]+);base64,/i);
        const mimeShort = mimeMatch ? mimeMatch[1].replace(/^image\//i, '').replace(/^application\//i, 'app/') : 'b64';
        return makeToken(mimeShort.slice(0, 18), match);
    });

    out = out.replace(B64_RAW_MAGIC_RE, (match) => makeToken('raw-b64', match));
    return { text: out, count, totalBytes };
}

/**
 * @param {string} text
 * @param {Map<string, string>} b64Map
 * @returns {string}
 */
export function unfoldBase64InText(text, b64Map) {
    if (!b64Map || b64Map.size === 0 || !text || !text.includes('⟦ST_B64_')) return text;
    return text.replace(B64_TOKEN_RE, (tok) => (b64Map.has(tok) ? (b64Map.get(tok) ?? tok) : tok));
}

/**
 * @param {string} text
 * @returns {boolean}
 */
export function hasAnyBase64Blob(text) {
    if (!text || text.length < 600) return false;
    B64_DATA_URI_RE.lastIndex = 0;
    if (B64_DATA_URI_RE.test(text)) return true;
    B64_RAW_MAGIC_RE.lastIndex = 0;
    return B64_RAW_MAGIC_RE.test(text);
}

/**
 * @param {number} fullLen
 * @param {number} b64FoldedBytes
 * @returns {string}
 */
export function buildPreviewBanner(fullLen, b64FoldedBytes) {
    const extra = b64FoldedBytes > 0 ? ` (chưa tính ${fmtSize(b64FoldedBytes)} Base64 đang thu gọn)` : '';
    return (
        `\n\n/* ═══ [ST-SpeedBoost: Đang ở chế độ Xem Nhanh ${PREVIEW_SLICE_CHARS.toLocaleString('vi-VN')} / ${fullLen.toLocaleString('vi-VN')} ký tự (${fmtSize(fullLen)}${extra}) để chống đơ ST] ═══\n` +
        `   • Toàn bộ dữ liệu gốc đang giữ an toàn 100% trong RAM.\n` +
        `   • Dùng thanh nút bên trên để: [✏️ Mở sửa hết], [🔍 Tìm & Thay], [📋 Copy gốc], [📥 Dán đè], [💾 Xuất .txt], [📂 Nạp .txt].\n` +
        `   • Nếu bạn chỉ sửa Tên / Find Regex / Tùy chọn rồi bấm Lưu (Save), toàn bộ nội dung gốc sẽ tự khôi phục 100% nguyên vẹn! */`
    );
}

/**
 * @param {Element | null | undefined} el
 * @returns {void}
 */
export function disableTextareaLagAttrs(el) {
    if (!el) return;
    el.setAttribute('spellcheck', 'false');
    el.setAttribute('autocorrect', 'off');
    el.setAttribute('autocapitalize', 'off');
    el.setAttribute('autocomplete', 'off');
}

/**
 * @typedef {{
 *   ta: HTMLTextAreaElement,
 *   popup: Element,
 *   isVue: boolean,
 *   filenameHint: string,
 *   b64Map: Map<string, string>,
 *   b64Folded: boolean,
 *   b64TotalBytes: number,
 *   previewMode: boolean,
 *   previewFullText: string,
 *   wrapOff: boolean,
 *   btnWrap: HTMLButtonElement | null,
 *   refreshUi: () => void,
 * }} EditorTextareaState
 */

/**
 * Creates the heavy Regex/Script editor booster controller (Base64 folding + preview mode).
 * @param {{ prefs: Record<string, any>, stats: Record<string, any>, updateStatsUi?: (() => void) | null }} options
 */
export function createEditorBooster({ prefs, stats, updateStatsUi }) {
    /** @type {WeakMap<HTMLTextAreaElement, EditorTextareaState>} */
    const editorStates = new WeakMap();
    /** @type {WeakMap<Element, { list: EditorTextareaState[], restoreAllInPopup: () => void }>} */
    const popupStates = new WeakMap();
    /** @type {MutationObserver | null} */
    let bodyEditorMo = null;
    let showModalHooked = false;

    function getWorkingLogicalText(st) {
        return st.previewMode ? st.previewFullText : st.ta.value;
    }

    function getFinalRestoredText(st) {
        const working = getWorkingLogicalText(st);
        return st.b64Folded ? unfoldBase64InText(working, st.b64Map) : working;
    }

    function syncTextareaToRawForSave(st) {
        if (!st || !st.ta) return;
        const needsRestore = st.previewMode || (st.b64Folded && st.b64Map.size > 0);
        if (!needsRestore) return;

        const finalText = getFinalRestoredText(st);
        st.previewMode = false;
        st.previewFullText = '';
        st.b64Folded = false;
        st.b64Map.clear();
        st.b64TotalBytes = 0;

        st.ta.readOnly = false;
        st.ta.classList.remove('st-preview-locked');
        st.ta.value = finalText;

        if (st.isVue) {
            st.ta.dispatchEvent(new Event('input', { bubbles: true }));
        }
    }

    /**
     * @param {Element} popup
     * @returns {{ list: EditorTextareaState[], restoreAllInPopup: () => void }}
     */
    function ensurePopupSaveHooks(popup) {
        const existing = popupStates.get(popup);
        if (existing) return existing;
        const list = [];
        const restoreAllInPopup = () => {
            for (const st of list) {
                try { syncTextareaToRawForSave(st); } catch {}
            }
        };

        // Capture phase runs before SillyTavern/Vue button click handlers read textarea.value
        popup.addEventListener('click', (e) => {
            const target = /** @type {Element | null} */ (e.target);
            if (!target || typeof target.closest !== 'function') return;
            if (target.closest('.st-ed-toolbar')) return;
            const btn = target.closest('.popup-button-ok, .fa-maximize, button');
            if (!btn) return;
            if (btn.classList.contains('popup-button-ok') || btn.classList.contains('fa-maximize')) {
                restoreAllInPopup();
                return;
            }
            const txt = (btn.textContent || '').trim();
            if (/^(?:确认|确定|保存|Save|Lưu|OK)$/i.test(txt)) {
                restoreAllInPopup();
            }
        }, true);

        popup.addEventListener('keydown', (ev) => {
            const e = /** @type {KeyboardEvent} */ (ev);
            if (/** @type {Element | null} */ (e.target)?.closest?.('.st-ed-toolbar')) return;
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey || (document.activeElement && document.activeElement.tagName !== 'TEXTAREA'))) {
                restoreAllInPopup();
            }
        }, true);

        const rec = { list, restoreAllInPopup };
        popupStates.set(popup, rec);
        return rec;
    }

    function setTextareaWrap(st, wrapOff) {
        st.wrapOff = !!wrapOff;
        st.ta.classList.toggle('st-heavy-nowrap', st.wrapOff);
        st.ta.setAttribute('wrap', st.wrapOff ? 'off' : 'soft');
        if (st.btnWrap) {
            st.btnWrap.textContent = st.wrapOff ? '↩️ Xuống dòng: TẮT' : '↩️ Xuống dòng: BẬT';
            st.btnWrap.classList.toggle('is-active', !st.wrapOff);
        }
    }

    function enterPreviewMode(st, fullText) {
        st.previewMode = true;
        st.previewFullText = fullText;
        st.ta.readOnly = true;
        st.ta.classList.add('st-preview-locked');
        st.ta.value = fullText.slice(0, PREVIEW_SLICE_CHARS) + buildPreviewBanner(fullText.length, st.b64TotalBytes);
        setTextareaWrap(st, true);
    }

    function exitPreviewMode(st) {
        if (!st.previewMode) return;
        const fullText = st.previewFullText;
        st.previewMode = false;
        st.previewFullText = '';
        st.ta.readOnly = false;
        st.ta.classList.remove('st-preview-locked');
        setTextareaWrap(st, fullText.length > HEAVY_NOWRAP_CHARS);
        st.ta.value = fullText;
        if (st.isVue) {
            st.ta.dispatchEvent(new Event('input', { bubbles: true }));
        }
    }

    function applyBase64Fold(st) {
        const working = getWorkingLogicalText(st);
        const res = foldBase64InText(working, st.b64Map);
        if (res.count === 0) return false;

        st.b64Folded = true;
        st.b64TotalBytes += res.totalBytes;
        stats.foldedBase64Count += res.count;
        updateStatsUi?.();

        if (st.previewMode) {
            if (res.text.length <= HEAVY_PREVIEW_CHARS) {
                st.previewMode = false;
                st.previewFullText = '';
                st.ta.readOnly = Boolean(st.isVue);
                st.ta.classList.toggle('st-preview-locked', Boolean(st.isVue));
                st.ta.value = res.text;
            } else {
                enterPreviewMode(st, res.text);
            }
        } else {
            if (st.isVue) {
                st.ta.readOnly = true;
                st.ta.classList.add('st-preview-locked');
            }
            st.ta.value = res.text;
        }
        return true;
    }

    function applyBase64Unfold(st) {
        if (!st.b64Folded) return false;
        const restored = unfoldBase64InText(getWorkingLogicalText(st), st.b64Map);
        st.b64Folded = false;
        st.b64Map.clear();
        st.b64TotalBytes = 0;

        if (restored.length > HEAVY_PREVIEW_CHARS) {
            enterPreviewMode(st, restored);
        } else {
            st.previewMode = false;
            st.previewFullText = '';
            st.ta.readOnly = false;
            st.ta.classList.remove('st-preview-locked');
            setTextareaWrap(st, restored.length > HEAVY_NOWRAP_CHARS);
            st.ta.value = restored;
            if (st.isVue) {
                st.ta.dispatchEvent(new Event('input', { bubbles: true }));
            }
        }
        return true;
    }

    function replaceAllWorkingContent(st, newRawText, sourceLabel) {
        st.b64Map.clear();
        st.b64Folded = false;
        st.b64TotalBytes = 0;
        st.previewMode = false;
        st.previewFullText = '';
        st.ta.readOnly = false;
        st.ta.classList.remove('st-preview-locked');

        let working = newRawText;
        if (!st.isVue && hasAnyBase64Blob(working)) {
            const tmpMap = new Map();
            const probe = foldBase64InText(working, tmpMap);
            if (probe.totalBytes >= AUTO_FOLD_B64_BYTES) {
                st.b64Map = tmpMap;
                st.b64Folded = true;
                st.b64TotalBytes = probe.totalBytes;
                working = probe.text;
                stats.foldedBase64Count += probe.count;
                updateStatsUi?.();
            }
        }

        if (working.length > HEAVY_PREVIEW_CHARS) {
            enterPreviewMode(st, working);
        } else {
            setTextareaWrap(st, working.length > HEAVY_NOWRAP_CHARS);
            st.ta.value = working;
            if (st.isVue) {
                st.ta.dispatchEvent(new Event('input', { bubbles: true }));
            }
        }

        st.refreshUi();
        if (window.toastr?.success) {
            window.toastr.success(`Đã cập nhật nội dung từ ${escapeToastHtml(sourceLabel)} (${fmtSize(newRawText.length)}).`, 'ST-SpeedBoost');
        }
    }

    function enhanceEditorTextarea(ta, popup, { isVue = false, filenameHint = 'regex-script' } = {}) {
        if (!ta || editorStates.has(ta)) return;
        disableTextareaLagAttrs(ta);
        ta.classList.add('st-boosted-ta');

        /** @type {EditorTextareaState} */
        const st = {
            ta,
            popup,
            isVue,
            filenameHint,
            b64Map: new Map(),
            b64Folded: false,
            b64TotalBytes: 0,
            previewMode: false,
            previewFullText: '',
            wrapOff: false,
            btnWrap: null,
            refreshUi: () => {},
        };
        editorStates.set(ta, st);
        ensurePopupSaveHooks(popup).list.push(st);

        let initialText = ta.value || '';
        if (!isVue && hasAnyBase64Blob(initialText)) {
            const tmpMap = new Map();
            const folded = foldBase64InText(initialText, tmpMap);
            if (folded.totalBytes >= AUTO_FOLD_B64_BYTES) {
                st.b64Map = tmpMap;
                st.b64Folded = true;
                st.b64TotalBytes = folded.totalBytes;
                initialText = folded.text;
                ta.value = initialText;
                stats.foldedBase64Count += folded.count;
                updateStatsUi?.();
            }
        }

        if (initialText.length > HEAVY_PREVIEW_CHARS) {
            enterPreviewMode(st, initialText);
        } else {
            setTextareaWrap(st, initialText.length > HEAVY_NOWRAP_CHARS);
        }

        const toolbar = document.createElement('div');
        toolbar.className = 'st-ed-toolbar';

        const metaEl = document.createElement('div');
        metaEl.className = 'st-ed-meta';
        toolbar.appendChild(metaEl);

        const mkBtn = (label, title, cls = '') => {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = `st-ed-btn ${cls}`.trim();
            b.textContent = label;
            if (title) b.title = title;
            toolbar.appendChild(b);
            return b;
        };

        const btnExpandAll = mkBtn('✏️ Mở sửa toàn bộ', 'Tải toàn bộ văn bản vào khung chỉnh sửa (đã tắt spellcheck & wrap)', 'is-primary');
        const btnB64 = mkBtn('📦 Thu gọn Base64', 'Thu gọn / bung lại chuỗi ảnh Base64 để hết lag (tự khôi phục 100% khi Lưu)');
        const btnFind = mkBtn('🔍 Tìm & Thay', 'Tìm và thay thế nhanh trực tiếp trên dữ liệu gốc (không lag dù nặng 3–4 MB)');
        const btnCopy = mkBtn('📋 Copy gốc', 'Copy toàn bộ nội dung gốc (kể cả Base64) vào Clipboard');
        const btnPaste = mkBtn('📥 Dán đè', 'Thay toàn bộ nội dung bằng văn bản đang có trong Clipboard');
        const btnExport = mkBtn('💾 .txt', 'Xuất toàn bộ nội dung gốc ra file .txt để dịch ngoài VSCode/Notepad++');
        const btnImport = mkBtn('📂 Nạp .txt', 'Nạp file .txt đã dịch đè vào khung này');
        const btnWrap = mkBtn('↩️ Xuống dòng', 'Bật / tắt tự xuống dòng mềm (tắt giúp siêu mượt với dòng dài)');
        const btnFull = mkBtn('⛶ Phóng to', 'Phóng to / thu nhỏ khung chỉnh sửa');
        st.btnWrap = btnWrap;

        const findBar = document.createElement('div');
        findBar.className = 'st-ed-findbar';
        findBar.innerHTML = `
            <input type="text" class="st-ed-find-in" placeholder="Tìm chữ / cụm từ..." />
            <input type="text" class="st-ed-rep-in" placeholder="Thay bằng..." />
            <label><input type="checkbox" class="st-ed-find-case" /> Phân biệt HOA/thường</label>
            <button type="button" class="st-ed-btn st-ed-find-count">Đếm</button>
            <button type="button" class="st-ed-btn is-primary st-ed-find-repall">Thay tất cả</button>
            <span class="st-ed-findstatus"></span>
        `;
        toolbar.appendChild(findBar);

        ta.parentElement?.insertBefore(toolbar, ta);

        const refreshUi = () => {
            const working = getWorkingLogicalText(st);
            const fullLen = working.length + st.b64TotalBytes;
            const lines = st.previewMode ? `~${countLinesFast(working).toLocaleString('vi-VN')}` : countLinesFast(working).toLocaleString('vi-VN');

            let badgesHtml = `<span>📏 <b>${fmtSize(fullLen)}</b> • ${lines} dòng</span>`;
            if (st.b64Folded && st.b64Map.size > 0) {
                badgesHtml += `<span class="st-ed-badge is-b64">📦 Đã thu gọn ${st.b64Map.size} Base64 (${fmtSize(st.b64TotalBytes)})</span>`;
            }
            if (st.previewMode) {
                badgesHtml += `<span class="st-ed-badge is-warn">⚡ Chế độ Siêu Nhẹ (Chống đơ)</span>`;
            }
            metaEl.innerHTML = badgesHtml;

            const canPreview = working.length > HEAVY_PREVIEW_CHARS;
            btnExpandAll.style.display = (st.previewMode || canPreview) ? '' : 'none';
            if (st.previewMode) {
                btnExpandAll.textContent = '✏️ Mở sửa toàn bộ';
                btnExpandAll.classList.add('is-primary');
                btnExpandAll.classList.remove('is-active');
            } else if (canPreview) {
                btnExpandAll.textContent = '⚡ Thu về Siêu Nhẹ';
                btnExpandAll.classList.remove('is-primary');
                btnExpandAll.classList.add('is-active');
            }

            const showB64 = st.b64Folded || hasAnyBase64Blob(working);
            btnB64.style.display = showB64 ? '' : 'none';
            if (st.b64Folded) {
                btnB64.textContent = `🔓 Bung Base64 (${st.b64Map.size})`;
                btnB64.classList.add('is-active');
            } else {
                btnB64.textContent = '📦 Thu gọn Base64';
                btnB64.classList.remove('is-active');
            }
            setTextareaWrap(st, st.wrapOff);
        };
        st.refreshUi = refreshUi;

        btnExpandAll.addEventListener('click', () => {
            if (st.previewMode) {
                exitPreviewMode(st);
            } else {
                const cur = st.ta.value || '';
                if (cur.length > HEAVY_PREVIEW_CHARS) {
                    enterPreviewMode(st, cur);
                }
            }
            refreshUi();
        });

        btnB64.addEventListener('click', () => {
            if (st.b64Folded) {
                applyBase64Unfold(st);
            } else {
                applyBase64Fold(st);
            }
            refreshUi();
        });

        btnFind.addEventListener('click', () => {
            const open = findBar.classList.toggle('is-open');
            btnFind.classList.toggle('is-active', open);
            if (open) /** @type {HTMLElement | null} */ (findBar.querySelector('.st-ed-find-in'))?.focus();
        });

        const findIn = /** @type {HTMLInputElement | null} */ (findBar.querySelector('.st-ed-find-in'));
        const repIn = /** @type {HTMLInputElement | null} */ (findBar.querySelector('.st-ed-rep-in'));
        const caseCb = /** @type {HTMLInputElement | null} */ (findBar.querySelector('.st-ed-find-case'));
        const statusSpan = /** @type {HTMLElement | null} */ (findBar.querySelector('.st-ed-findstatus'));

        findBar.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                e.stopPropagation();
                /** @type {HTMLElement | null} */ (findBar.querySelector('.st-ed-find-count'))?.click();
            }
        });

        /**
         * @param {string} query
         * @param {boolean} caseSensitive
         * @returns {RegExp}
         */
        const buildSearchRegex = (query, caseSensitive) => {
            const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            return new RegExp(escaped, caseSensitive ? 'g' : 'gi');
        };

        findBar.querySelector('.st-ed-find-count')?.addEventListener('click', () => {
            const q = findIn?.value || '';
            if (!q) { if (statusSpan) statusSpan.textContent = 'Nhập từ cần tìm.'; return; }
            const isCase = Boolean(caseCb?.checked);
            const working = getWorkingLogicalText(st);
            const matches = working.match(buildSearchRegex(q, isCase));
            const n = matches ? matches.length : 0;
            if (statusSpan) statusSpan.textContent = n > 0 ? `Tìm thấy ${n.toLocaleString('vi-VN')} kết quả.` : 'Không tìm thấy.';
            if (n > 0 && !st.previewMode) {
                const idx = isCase ? working.indexOf(q) : working.toLowerCase().indexOf(q.toLowerCase());
                if (idx >= 0) {
                    ta.focus();
                    ta.setSelectionRange(idx, idx + q.length);
                }
            }
        });

        findBar.querySelector('.st-ed-find-repall')?.addEventListener('click', () => {
            const q = findIn?.value || '';
            if (!q) { if (statusSpan) statusSpan.textContent = 'Nhập từ cần tìm.'; return; }
            const rep = repIn?.value || '';
            const isCase = Boolean(caseCb?.checked);
            const working = getWorkingLogicalText(st);
            const re = buildSearchRegex(q, isCase);
            let count = 0;
            const updated = working.replace(re, () => { count++; return rep; });
            if (count === 0) {
                if (statusSpan) statusSpan.textContent = 'Không có kết quả nào để thay.';
                return;
            }
            if (st.previewMode) {
                enterPreviewMode(st, updated);
            } else {
                ta.value = updated;
                if (st.isVue) ta.dispatchEvent(new Event('input', { bubbles: true }));
            }
            if (statusSpan) statusSpan.textContent = `Đã thay ${count.toLocaleString('vi-VN')} vị trí!`;
            refreshUi();
        });

        btnCopy.addEventListener('click', async () => {
            const full = getFinalRestoredText(st);
            try {
                await navigator.clipboard.writeText(full);
                if (window.toastr?.success) window.toastr.success(`Đã copy toàn bộ nội dung gốc (${fmtSize(full.length)}).`, 'ST-SpeedBoost');
            } catch {
                const tmp = document.createElement('textarea');
                tmp.value = full;
                tmp.style.position = 'fixed';
                tmp.style.opacity = '0';
                document.body.appendChild(tmp);
                tmp.select();
                document.execCommand('copy');
                tmp.remove();
                if (window.toastr?.success) window.toastr.success(`Đã copy toàn bộ (${fmtSize(full.length)}).`, 'ST-SpeedBoost');
            }
        });

        btnPaste.addEventListener('click', async () => {
            try {
                const clip = await navigator.clipboard.readText();
                if (typeof clip === 'string') {
                    replaceAllWorkingContent(st, clip, 'Clipboard');
                }
            } catch {
                if (window.toastr?.warning) {
                    window.toastr.warning('Trình duyệt chặn đọc Clipboard tự động. Hãy bấm [Mở sửa toàn bộ] hoặc dùng nút [📂 Nạp .txt].', 'ST-SpeedBoost');
                }
            }
        });

        btnExport.addEventListener('click', () => {
            const full = getFinalRestoredText(st);
            const rawName = /** @type {HTMLInputElement | null} */ (popup.querySelector('.regex_script_name, .TH-script-editor-container input[type="text"]'))?.value || st.filenameHint;
            const safeName = String(rawName).trim().replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 80) || 'regex-script';
            const blob = new Blob([full], { type: 'text/plain;charset=utf-8' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `${safeName}.txt`;
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 5000);
        });

        btnImport.addEventListener('click', () => {
            const inp = document.createElement('input');
            inp.type = 'file';
            inp.accept = '.txt,.html,.js,.css,.json,.md,text/*';
            inp.addEventListener('change', async () => {
                const file = inp.files?.[0];
                if (!file) return;
                const text = await file.text();
                replaceAllWorkingContent(st, text, file.name);
            });
            inp.click();
        });

        btnWrap.addEventListener('click', () => {
            setTextareaWrap(st, !st.wrapOff);
        });

        btnFull.addEventListener('click', () => {
            const targetPopup = st.ta.closest('dialog.popup, .popup') || st.popup;
            const thOuter = targetPopup?.closest?.('.TH-popup') || (st.popup?.classList?.contains('TH-popup') ? st.popup : null);
            const nextFull = !targetPopup.classList.contains('st-editor-fullscreen');
            targetPopup.classList.toggle('st-editor-fullscreen', nextFull);
            if (thOuter && thOuter !== targetPopup) {
                thOuter.classList.toggle('st-editor-fullscreen', nextFull);
            }
            btnFull.textContent = nextFull ? '🗗 Thu gọn' : '⛶ Phóng to';
            btnFull.classList.toggle('is-active', nextFull);
        });

        let typingTimer = null;
        ta.addEventListener('input', () => {
            if (st.previewMode) return;
            if (typingTimer) clearTimeout(typingTimer);
            typingTimer = setTimeout(refreshUi, 400);
        });

        refreshUi();
    }

    function enhancePopupElement(rootEl) {
        if (!prefs.regexEditorBoost || !rootEl || rootEl.nodeType !== 1) return;

        const regexEd = rootEl.classList?.contains('regex_editor') ? rootEl : rootEl.querySelector?.('.regex_editor');
        if (regexEd) {
            const popup = rootEl.closest?.('.popup') || (rootEl.classList?.contains('popup') ? rootEl : regexEd.closest('.popup') || rootEl);
            regexEd.querySelectorAll('input[type="text"], textarea').forEach(disableTextareaLagAttrs);
            const repTa = regexEd.querySelector('textarea.regex_replace_string');
            if (repTa) {
                enhanceEditorTextarea(repTa, popup, { isVue: false, filenameHint: 'regex-replace' });
            }
            return;
        }

        const isThPopup = rootEl.classList?.contains('TH-popup') || !!rootEl.querySelector?.('.TH-script-editor-container');
        if (isThPopup) {
            const hookHost = rootEl.closest?.('.TH-popup') || rootEl;
            const scanThTextareas = () => {
                const candidates = hookHost.querySelectorAll('.TH-script-editor-container textarea, textarea.text_pole');
                candidates.forEach((ta) => {
                    const ph = (ta.getAttribute('placeholder') || '').toLowerCase();
                    const isCodeField = /javascript|代码|code|script/i.test(ph) || ta.className.includes('min-h-[50vh]') || (ta.value || '').length > 15000 || hasAnyBase64Blob(ta.value || '');
                    if (isCodeField) {
                        const modalBox = ta.closest('dialog.popup, .popup') || hookHost.querySelector('.popup') || hookHost;
                        enhanceEditorTextarea(ta, modalBox, { isVue: true, filenameHint: 'tavern-script' });
                        const st = editorStates.get(ta);
                        if (st && hookHost !== modalBox) {
                            const outerRec = ensurePopupSaveHooks(hookHost);
                            if (!outerRec.list.includes(st)) outerRec.list.push(st);
                        }
                    } else {
                        disableTextareaLagAttrs(ta);
                    }
                });
            };
            scanThTextareas();

            if (!rootEl.__stThMo && typeof MutationObserver !== 'undefined') {
                const subMo = new MutationObserver(() => scanThTextareas());
                subMo.observe(hookHost, { childList: true, subtree: true });
                rootEl.__stThMo = subMo;
                activeSubObservers.add({ rootEl, hookHost, mo: subMo });
            }
        }
    }

    function hookDialogShowModal() {
        if (showModalHooked || typeof HTMLDialogElement === 'undefined') return;
        const origShowModal = HTMLDialogElement.prototype.showModal;
        if (typeof origShowModal !== 'function') return;
        showModalHooked = true;
        HTMLDialogElement.prototype.showModal = /** @this {HTMLDialogElement} */ function stSpeedBoostShowModal() {
            if (prefs.regexEditorBoost && this.classList?.contains('popup')) {
                try { enhancePopupElement(this); } catch {}
            }
            return origShowModal.apply(this, arguments);
        };
    }

    let popupEventsBound = false;
    const activeSubObservers = new Set();

    function cleanupDetachedSubObservers() {
        for (const rec of activeSubObservers) {
            if (!rec.hookHost?.isConnected && !rec.rootEl?.isConnected) {
                try { rec.mo.disconnect(); } catch {}
                if (rec.rootEl?.__stThMo === rec.mo) delete rec.rootEl.__stThMo;
                activeSubObservers.delete(rec);
            }
        }
    }

    function attachPopupEvents() {
        if (popupEventsBound) return false;
        try {
            const ctx = window.SillyTavern?.getContext?.();
            if (!ctx?.eventSource || !ctx?.eventTypes?.POPUP_OPENED || typeof ctx.eventSource.on !== 'function') {
                return false;
            }
            popupEventsBound = true;
            const onOpened = () => {
                if (!prefs.regexEditorBoost) return;
                const dialogs = document.querySelectorAll('dialog.popup[open], .popup:not([style*="display: none"])');
                for (let i = 0; i < dialogs.length; i++) {
                    enhancePopupElement(dialogs[i]);
                }
            };
            ctx.eventSource.on(ctx.eventTypes.POPUP_OPENED, onOpened);
            if (ctx.eventTypes.POPUP_CLOSED) {
                ctx.eventSource.on(ctx.eventTypes.POPUP_CLOSED, () => {});
            }
            return true;
        } catch {
            return false;
        }
    }

    function syncRegexEditorObserver() {
        if (!prefs.regexEditorBoost) {
            if (bodyEditorMo) {
                bodyEditorMo.disconnect();
                bodyEditorMo = null;
            }
            return;
        }
        hookDialogShowModal();
        const hasNativePopupEvents = attachPopupEvents();
        if (bodyEditorMo || typeof MutationObserver === 'undefined' || !document.body) return;

        bodyEditorMo = new MutationObserver((records) => {
            for (const rec of records) {
                for (const node of rec.addedNodes) {
                    if (!node || node.nodeType !== 1) continue;
                    const el = /** @type {Element} */ (node);
                    const isThPopup = el.classList?.contains('TH-popup');
                    if (isThPopup || (!hasNativePopupEvents && (el.tagName === 'DIALOG' || el.classList?.contains('popup')))) {
                        enhancePopupElement(el);
                    }
                }
                for (const node of rec.removedNodes) {
                    const anyNode = /** @type {any} */ (node);
                    if (anyNode?.__stThMo) {
                        try { anyNode.__stThMo.disconnect(); } catch {}
                        delete anyNode.__stThMo;
                    }
                }
                if (rec.removedNodes.length > 0 && activeSubObservers.size > 0) {
                    cleanupDetachedSubObservers();
                }
            }
        });
        bodyEditorMo.observe(document.body, { childList: true });
    }

    return {
        enhancePopupElement,
        hookDialogShowModal,
        syncRegexEditorObserver,
    };
}

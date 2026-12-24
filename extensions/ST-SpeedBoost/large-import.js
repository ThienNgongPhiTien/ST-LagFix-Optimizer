// @ts-check
/*! ST-LagFix Optimizer | Copyright Thiên Ngỗng Phi Tiên | PolyForm Strict License 1.0.0 (https://polyformproject.org/licenses/strict/1.0.0) */
/**
 * Installs the streaming large-chat import button next to SillyTavern's native import button.
 * @returns {boolean}
 */
export function installLargeChatImportButton() {
    if (document.getElementById('st_import_large_chat_btn')) return true;
    const importBtn = document.getElementById('chat_import_button');
    if (!importBtn || !importBtn.parentElement) return false;

    const btn = document.createElement('div');
    btn.id = 'st_import_large_chat_btn';
    btn.className = 'menu_button menu_button_icon st-import-large-btn';
    btn.title = 'Nhập save .jsonl >500 MB qua streaming (vượt giới hạn 500 MB của ST, tự dọn bản sao rác, giữ 100% lời thoại & Minh Nguyệt Thu Thanh dòng đầu)';
    btn.innerHTML = '<i class="fa-solid fa-bolt"></i><span>Import &gt;500MB</span>';

    const fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.id = 'st_import_large_chat_file';
    fileInput.accept = '.jsonl';
    fileInput.style.display = 'none';

    importBtn.insertAdjacentElement('afterend', btn);
    btn.insertAdjacentElement('afterend', fileInput);

    let isUploading = false;
    const defaultBtnHtml = '<i class="fa-solid fa-bolt"></i><span>Import &gt;500MB</span>';

    /** @returns {{ isGroup: boolean, avatarUrl: string, ctx?: any }} */
    const resolveActiveAvatarUrl = () => {
        const ctx = window.SillyTavern?.getContext?.();
        if (ctx?.groupId) return { isGroup: true, avatarUrl: '' };
        const charAvatar = ctx?.characters?.[ctx?.characterId]?.avatar || '';
        const domAvatar = /** @type {HTMLInputElement | null} */ (document.getElementById('chat_import_avatar_url'))?.value || '';
        return { isGroup: false, avatarUrl: String(charAvatar || domAvatar || '').trim(), ctx };
    };

    btn.addEventListener('click', () => {
        if (isUploading) {
            window.toastr?.info?.('Đang nhập file save lớn, vui lòng chờ hoàn tất...');
            return;
        }
        const { isGroup, avatarUrl } = resolveActiveAvatarUrl();
        if (isGroup) {
            window.toastr?.warning?.('Nút Import >500MB hiện hỗ trợ chat nhân vật đơn. Hãy mở nhân vật cần nhập save!');
            return;
        }
        if (!avatarUrl) {
            window.toastr?.warning?.('Hãy mở một nhân vật trước khi bấm Import >500MB!');
            return;
        }
        fileInput.click();
    });

    fileInput.addEventListener('change', async () => {
        const file = fileInput.files?.[0];
        if (!file) return;
        if (!/\.jsonl$/i.test(file.name)) {
            fileInput.value = '';
            window.toastr?.warning?.('Chỉ hỗ trợ nhập streaming file save đuôi .jsonl của SillyTavern!');
            return;
        }
        const { isGroup, avatarUrl, ctx } = resolveActiveAvatarUrl();
        if (isGroup || !avatarUrl) {
            fileInput.value = '';
            window.toastr?.warning?.('Hãy mở nhân vật đơn cần nhận file save trước khi nhập!');
            return;
        }

        isUploading = true;
        btn.classList.add('is-busy');
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i><span>Đang nhập...</span>';

        const sizeMB = (file.size / 1048576).toFixed(1);
        const safeFileName = String(file.name ?? '').replace(/[&<>"']/g, (ch) => ({
            '&': '&amp;',
            '<': '&lt;',
            '>': '&gt;',
            '"': '&quot;',
            "'": '&#39;',
        }[ch]));
        let progressToast = null;
        try {
            progressToast = window.toastr?.info?.(
                `Đang nhập streaming "${safeFileName}" (${sizeMB} MB)... Tự động dọn bản sao rác, giữ 100% lời thoại & Minh Nguyệt Thu Thanh. Đừng đóng tab!`,
                'ST-LagFix Import >500MB',
                { timeOut: 0, extendedTimeOut: 0 },
            );
        } catch {}

        try {
            const rawHeaders = (typeof ctx?.getRequestHeaders === 'function' ? ctx.getRequestHeaders() : {}) || {};
            const headers = { ...rawHeaders };
            delete headers['content-type'];
            delete headers['Content-Type'];
            headers['Content-Type'] = 'application/octet-stream';

            const qs = new URLSearchParams({
                avatar_url: avatarUrl,
                file_name: file.name,
                mode: 'smart',
                keep_tmn: '1',
                keep_recent: '20',
            });

            const resp = await fetch(`/api/chats/st-import-large?${qs.toString()}`, {
                method: 'POST',
                credentials: 'same-origin',
                headers,
                body: file,
            });

            try { if (progressToast) window.toastr?.clear?.(progressToast); } catch {}
            progressToast = null;

            if (resp.status === 404) {
                window.toastr?.warning?.(
                    'Server SillyTavern chưa nạp cổng /api/chats/st-import-large. Hãy chạy tối ưu ST-LagFix v4.7.1 rồi khởi động lại SillyTavern (Start-Fast-Node.bat / Start-Bun.bat)!',
                    'Cần khởi động lại SillyTavern',
                    { timeOut: 12000 },
                );
                return;
            }

            const data = await resp.json().catch(() => null);
            /**
             * @param {any} s
             * @returns {string}
             */
            const escMsg = (s) => String(s ?? '').replace(/[&<>"']/g, (ch) => ({
                '&': '&amp;',
                '<': '&lt;',
                '>': '&gt;',
                '"': '&quot;',
                "'": '&#39;',
            }[ch] || ch));
            if (!resp.ok || !data?.ok) {
                window.toastr?.error?.(
                    escMsg(data?.error || `Nhập save thất bại (HTTP ${resp.status})`),
                    'Import >500MB thất bại',
                    { timeOut: 10000 },
                );
                return;
            }

            window.toastr?.success?.(
                `Đã nhập "${escMsg(data.fileName)}" (${data.beforeMB} MB → ${data.afterMB} MB, -${data.savedPct}%) • ${data.totalMessages} tin nhắn (giữ 100% lời thoại${data.keptLine0Tmn ? ' & Minh Nguyệt Thu Thanh' : ''}).`,
                'Import >500MB thành công!',
                { timeOut: 10000 },
            );

            try {
                // @ts-ignore Runtime SillyTavern root script.js module when deployed under third-party extensions
                const stScript = await import('../../../../script.js');
                if (typeof stScript.displayPastChats === 'function') {
                    await stScript.displayPastChats([data.fileName]);
                } else {
                    (window.jQuery || window.$)?.('#option_select_chat')?.trigger('click');
                }
            } catch {
                (window.jQuery || window.$)?.('#option_select_chat')?.trigger('click');
            }
        } catch (err) {
            try { if (progressToast) window.toastr?.clear?.(progressToast); } catch {}
            window.toastr?.error?.(
                err?.message || 'Lỗi kết nối khi streaming file save lên SillyTavern.',
                'Import >500MB thất bại',
                { timeOut: 10000 },
            );
        } finally {
            isUploading = false;
            btn.classList.remove('is-busy');
            btn.innerHTML = defaultBtnHtml;
            fileInput.value = '';
        }
    });

    return true;
}

# Kế Hoạch Tối Ưu UI/UX & Accessibility cho `public/index.html`

Tài liệu mục tiêu: chuẩn hóa giao diện web nội bộ của **ST-LagFix Optimizer** (`http://127.0.0.1:8787` khi chạy `Chay-ST-Optimizer.bat`) đạt chuẩn **WCAG 2.1/2.2 AA** và kiến trúc **HTML/CSS hiện đại**.

Ràng buộc bất biến giữ nguyên xuyên suốt mọi đợt:
- `0 npm install`: không thêm framework, thư viện icon, hay bundler bên ngoài.
- Kiểm tra cú pháp mọi file `.mjs` đã sửa bằng `node --check`.
- Giữ nguyên 100% `id`, class móc sự kiện (`js-*`, `btn-*`, `shortcut-flag-cb`), thuộc tính `data-*` và hợp đồng API backend để không làm gãy logic điều phối.
- Không thêm chú thích giải thích trong mã nguồn hoặc tài liệu HTML/CSS/JS mới.
- Xác minh thay đổi giao diện trực tiếp trên trình duyệt thật (Chromium desktop + viewport di động `390x844`), không chỉ kiểm tra tĩnh.

---

## 0. Checklist Tiến Độ Triển Khai

> Quy ước: `- [x]` Đã hoàn thành · `- [ ]` Chưa xong.

### Đợt 1 — `P0` Độ tương phản WCAG, Focus Visible, Dark Color Scheme & Chuyển động

- [x] `U1 [P0]` Thêm `color-scheme: dark` và bảng design tokens chuẩn hóa trên `:root` trong `public/index.html`
- [x] `U2 [P0]` Chỉnh màu nền nút `.btn-primary`, `.btn-success`, `.btn-ultra-on` đạt tương phản chữ `>= 4.5:1` (WCAG 1.4.3)
- [x] `U3 [P0]` Nâng tương phản viền control/input (`--border-control`) đạt `>= 3:1` (WCAG 1.4.11)
- [x] `U4 [P0]` Gỡ `outline: none` không có phương án thay thế; thêm `:focus-visible` chuẩn (`outline` + `outline-offset`) cho mọi control tương tác
- [x] `U5 [P0]` Đồng bộ style cho `textarea` và `input[type="search"]`, nâng cỡ chữ input lên `>= 16px` (`1rem`) trên mobile tránh tự zoom iOS
- [x] `U6 [P0]` Bọc `.spinner` trong `@media (prefers-reduced-motion: no-preference)` và bổ sung `@media (forced-colors: active)` tối thiểu
- [x] `U7 [P0]` Thêm tiện ích `.visually-hidden` chuẩn (`clip-path: inset(50%)`) và chuẩn hóa target size tối thiểu `24x24px` (nâng vùng chạm với `@media (pointer: coarse)`)

### Đợt 2 — `P1` Cấu trúc Ngữ nghĩa, Form Labels, Bàn phím & Native `<dialog>`

- [x] `U8 [P1]` Bổ sung landmarks (`<header>`, `<main>`, `<section>`, `<footer>`) và sửa cấp heading tuần tự (`<h1>` → `<h2>` → `<h3>`, loại bỏ fake heading `<div class="section-title">`)
- [x] `U9 [P1]` Gắn `<label for="...">` (hiển thị hoặc `.visually-hidden`) cho toàn bộ 11 control chưa có nhãn liên kết; thêm `aria-describedby` cho ghi chú/cảnh báo gắn với input
- [x] `U10 [P1]` Thêm `type="button"` cho toàn bộ nút không submit; tắt `spellcheck="false" autocorrect="off" autocapitalize="none"` cho các ô đường dẫn và ô log
- [x] `U11 [P1]` Chuyển 4 modal (`#folderModal`, `#logModal`, `#backupModal`, `#glossaryModal`) từ `<div class="modal-backdrop">` sang native `<dialog>` với `.showModal()`, `closedby="any"` (kèm fallback click backdrop) và khôi phục focus về nút mở
- [x] `U12 [P1]` Đổi `.dir-row` trong `public/js/modals.mjs` từ `<div>` sang `<button type="button">` hỗ trợ đầy đủ `Tab` / `Enter` / `Space`
- [x] `U13 [P1]` Bổ sung `role="region" tabindex="0" aria-label="..."` + bọc `<code>` cho `<pre id="logContentPre">`; ẩn SVG/emoji trang trí bằng `aria-hidden="true"`

### Đợt 3 — `P1/P2` Phản hồi Trạng thái Trực tiếp (`aria-live`) & Tách CSS

- [x] `U14 [P1]` Thêm `role="status" aria-live="polite"` (hoặc `role="alert"` cho lỗi nghiêm trọng) cho các vùng thông báo động (`#scanError`, `#gpuPrefMsg`, `#browserShortcutMsg`, `#gpuLogMsg`, `#profilerMsg`, `#ultraLiteMsg`, `#serverRamWarn`, `#telemetryStatusNote`, `#applyBanner`)
- [x] `U15 [P2]` Xây dựng toast/confirm dialog trong trang thay thế dần `alert()` / `confirm()` ở `public/js/modals.mjs`, `public/js/main.mjs`, `public/js/browser-panel.mjs`, `public/js/chat-tools-panel.mjs`
- [x] `U16 [P2]` Thêm route tĩnh phục vụ `/css/*.css` (`Content-Type: text/css; charset=utf-8`, tái sử dụng `staticAssetCache` + chặn path traversal) trong `modules/optimizer-controller.mjs`
- [x] `U17 [P2]` Tách toàn bộ `<style>` và 151 thuộc tính `style="..."` nội tuyến khỏi `public/index.html` sang `public/css/optimizer.css`

### Đợt 4 — `P2` Tối ưu Kiến trúc Thông tin (Information Architecture)

- [x] `U18 [P2]` Tổ chức lại bố cục ưu tiên luồng chính (**Chọn thư mục ST → Quét Chẩn Đoán → Điểm Sức Khỏe → Checklist → Áp Dụng**) nằm ngay màn hình đầu tiên
- [x] `U19 [P2]` Gom các thẻ nâng cao (Browser/GPU Probe, `chrome://gpu` Log Analyzer, So sánh Node vs Bun, Quét khóa ngoại lai, Heavy Radar) vào `<details>` thu gọn hoặc thanh tab chuẩn ARIA (`role="tablist"` + mũi tên trái/phải)
- [x] `U20 [P2]` Rút gọn nhãn nút quá dài, đồng bộ giọng văn tiếng Việt nhất quán, đảm bảo thanh dính `.apply-bar` chỉ hiển thị và chừa khoảng trống khi `#reportSection` đang mở

### Cổng Kiểm Chứng (Gates)

- [ ] **GATE 1** (sau Đợt 1 + Đợt 2): Đối chiếu độ tương phản WCAG, kiểm tra bàn phím toàn bộ trang (`Tab`, `Shift+Tab`, `Enter`, `Space`, `Esc`), xác nhận focus trap & focus return trên 4 `<dialog>`
- [ ] **GATE 2** (sau Đợt 3 + Đợt 4): `node --check` cho mọi file `.mjs` đã sửa, `npm run test:dot`, xác minh live trên Chromium desktop (`1440x900`, `1280x720`) và mobile (`390x844`), `0` lỗi console, `0` thanh cuộn ngang

---

## 1. Hiện Trạng & Số Đo Độ Tương Phản Thực Tế

Kết quả kiểm tra trực tiếp trên `public/index.html` (841 dòng, 151 thuộc tính `style="..."` nội tuyến):

| Cặp màu hiện tại | Tỉ lệ tương phản | Chuẩn WCAG AA | Trạng thái |
| :--- | :---: | :---: | :---: |
| `--text #eaf0ff` trên `--bg-card #121a30` | `15.13:1` | `>= 4.5:1` | Đạt |
| `--text-dim #9aa9cc` trên `--bg-card #121a30` | `7.34:1` | `>= 4.5:1` | Đạt |
| `--text-dim #9aa9cc` trên `--bg-card-2 #17213d` | `6.75:1` | `>= 4.5:1` | Đạt |
| `#c7d2fe` trên `--bg-card #121a30` | `11.58:1` | `>= 4.5:1` | Đạt |
| `#7dd3fc` trên `--bg-card #121a30` | `10.36:1` | `>= 4.5:1` | Đạt |
| `#ffffff` trên `.btn-primary` (`#6366f1` → `#8b5cf6`) | `4.47:1` → `4.23:1` | `>= 4.5:1` | Không đạt |
| `#ffffff` trên `.btn-success` (`#059669` → `#10b981`) | `3.77:1` → `2.54:1` | `>= 4.5:1` | Không đạt |
| `#ffffff` trên `.btn-ultra-on` (`#f59e0b` → `#ea580c`) | `2.15:1` → `3.56:1` | `>= 4.5:1` | Không đạt |
| `--border #253358` trên `--bg-card #121a30` | `1.39:1` | `>= 3.0:1` (viền UI) | Không đạt |
| `--border #253358` trên `--bg-card-2 #17213d` | `1.28:1` | `>= 3.0:1` (viền UI) | Không đạt |

---

## 2. Chi Tiết Kỹ Thuật Từng Đợt

### Đợt 1 — Tokens, Tương phản, Focus & Chuyển động (`public/index.html`)

- **Bảng màu nút bấm đề xuất (giữ sắc độ gốc, đạt `>= 4.5:1`):**
  - `.btn-primary`: gradient `#4f46e5` → `#6d28d9` (hoặc chữ `#fff` trên `#4338ca` — kiểm tra đạt `>= 6.2:1`).
  - `.btn-success`: gradient `#047857` → `#065f46` với chữ `#ffffff` (đạt `>= 5.4:1`), hoặc giữ nền `#10b981` và đổi chữ sang `#041510`.
  - `.btn-ultra-on`: giữ nền cam/vàng `#f59e0b` → `#fb923c` nhưng đổi chữ sang `#1a1204`, hoặc đổi nền `#b45309` → `#c2410c` với chữ `#ffffff` (đạt `>= 5.0:1`).
- **Viền control/input:**
  - Tách biến `--border-subtle: #253358` (cho đường phân cách trang trí) và `--border-control: #526594` (cho `input`, `select`, `textarea`, button viền ghost, đạt `>= 3:1` trên `#0d1428` và `#121a30`).
- **Focus indicator:**
  - Bỏ `outline: none;` tại `public/index.html:109`.
  - Áp dụng `:where(a, button, input, select, textarea, summary, [tabindex]):focus-visible { outline: 2px solid #93c5fd; outline-offset: 2px; }`.
- **Native UI & Motion:**
  - Thêm `color-scheme: dark;` trong `:root`.
  - Đưa `animation: spin 0.7s linear infinite;` vào `@media (prefers-reduced-motion: no-preference)` và giữ trạng thái tĩnh an toàn khi người dùng chọn giảm chuyển động.
  - Bổ sung fallback `@media (forced-colors: active)` dùng `CanvasText` / `Highlight` / `ButtonText` cho viền nút và focus ring.
- **Kích thước vùng chạm & font input:**
  - Áp dụng chung `input[type="text"], input[type="number"], input[type="search"], select, textarea { font: inherit; font-size: max(1rem, 1em); }`.
  - Đảm bảo nút nhỏ (`.js-copy-uri`, `btnClose*`, checkbox trong `.check-item` và shortcut flags) có `min-block-size: 24px; min-inline-size: 24px;` (hoặc padding bao quanh `<label>` đủ lớn). Với `@media (pointer: coarse)`, nâng `min-block-size` của nút/input lên `40px–44px`.

### Đợt 2 — Semantic HTML, Labels & Native `<dialog>`

- **Landmarks & heading hierarchy:**
  - Giữ `<header>` duy nhất ở đầu trang với duy nhất một `<h1>` (`ST-LagFix Optimizer`).
  - Bọc toàn bộ nội dung chính trong `<main id="main-content">` kèm 1 skip link đầu trang (`<a class="skip-link visually-hidden" href="#main-content">Chuyển đến nội dung chính</a>`).
  - Đổi từng thẻ `.card` chính thành `<section aria-labelledby="...">` và đổi `<div class="section-title"><span>...</span></div>` thành `<h2 id="...">...</h2>` nằm cùng hàng flex với nút phụ. Các tiêu đề con trong thẻ (`Node.js`, `Bun`) giữ `<h3>` để đúng thứ bậc `<h1> → <h2> → <h3>`.
  - Thêm `<footer>` gọn ghi thông tin phiên bản và tác giả.
- **Danh sách 11 control cần bổ sung `<label for="...">`:**
  1. `#gpuPrefBrowserSelect` (`public/index.html:335`)
  2. `#shortcutBrowserSelect` (`public/index.html:350`)
  3. `#gpuLogInput` (`public/index.html:439`)
  4. `#stPathInput` (`public/index.html:524`)
  5. `#userHandleSelect` (`public/index.html:526`)
  6. `#chatCleanPathInput` (`public/index.html:555`)
  7. `#chatCleanMode` (`public/index.html:557`)
  8. `#chatLocalCharSelect` (`public/index.html:575`)
  9. `#chatLocalImportMode` (`public/index.html:579`)
  10. `#logFileSelect` (`public/index.html:801`)
  11. `#glossarySearchInput` (`public/index.html:834`)
  - Với checkbox đang lồng trong `<label>` (`#shortcutIsolatedCb`, `.shortcut-flag-cb`, `#chatKeepLine0Tmn`), thêm `id` duy nhất và liên kết tường minh `for`/`id`.
  - Gắn `spellcheck="false" autocorrect="off" autocapitalize="none"` cho `#stPathInput`, `#chatCleanPathInput` và `#gpuLogInput`.
- **Chuyển 4 modal sang native `<dialog>`:**
  - Thay cặp `<div class="modal-backdrop"><div class="modal" role="dialog" ...>` bằng `<dialog id="..." class="modal-dialog" aria-labelledby="...">`.
  - Mở bằng `dialog.showModal()`, đóng bằng `dialog.close()` (tự động có focus trap, phím `Esc`, `::backdrop`, và trả focus về phần tử mở trước đó).
  - Thêm `closedby="any"` kết hợp fallback kiểm tra click ngoài hộp thoại cho trình duyệt chưa hỗ trợ `closedby`.
  - Loại bỏ việc dùng `classList.add('open')` / `remove('open')` và bộ lắng nghe `Escape` thủ công ở `public/js/main.mjs:1134-1140` (cập nhật đồng bộ trong `public/js/modals.mjs` và các chỗ gọi mở modal).
- **Hàng thư mục `.dir-row` (`public/js/modals.mjs:462-465`):**
  - Chuyển từ `<div class="dir-row">` sang `<button type="button" class="dir-row">`, giữ nguyên `data-path`, `data-st` và class `is-st`.
- **Khối log & icon trang trí:**
  - `#logContentPre` (`public/index.html:806`): dùng `<pre role="region" aria-label="Nội dung nhật ký log" tabindex="0"><code id="logContentCode"></code></pre>` (hoặc giữ `id="logContentPre"` trên `<code>` nếu kiểm thử tham chiếu trực tiếp để không phải đổi selector JS).
  - Gắn `aria-hidden="true"` cho `.score-svg` (`public/index.html:659`) vì giá trị số đã hiển thị trực tiếp trong HTML `#scoreVal`.

### Đợt 3 — Live Regions, Inline Alerts & Tách CSS

- **Vùng thông báo động (`aria-live`):**
  - `role="alert"` (chỉ cho lỗi chặn thao tác): `#scanError`, `#serverRamWarn`.
  - `role="status" aria-live="polite"`: `#gpuPrefMsg`, `#browserShortcutMsg`, `#gpuLogMsg`, `#profilerMsg`, `#ultraLiteMsg`, `#telemetryStatusNote`, `#applyBanner`, `#bunActionMsg`.
- **Giảm phụ thuộc `alert()` / `confirm()`:**
  - Bổ sung 1 `<dialog id="confirmDialog">` tái sử dụng cho xác nhận khôi phục/xóa backup/chạy khi ST đang mở, và 1 thanh toast non-blocking (`role="status" aria-live="polite"`) cho các thông báo thành công/copy.
- **Mở rộng static server cho CSS (`modules/optimizer-controller.mjs`):**
  - Hiện tại `optimizer-controller.mjs` mới chỉ có `serveStaticJs` cho `/js/*.mjs` (dòng `265-296`, gọi tại dòng `1006-1008`).
  - Thêm hàm `serveStaticCss` (hoặc gộp thành `serveStaticAsset` cấu hình bảng MIME `{ '/js/': '.mjs', '/css/': '.css' }`) dùng chung `staticAssetCache`, kiểm tra regex tên file `^[a-z0-9._-]+\.css$` và chặn `..` / thoát khỏi `public/css/`.
- **Tách stylesheet:**
  - Tạo `public/css/optimizer.css` chứa toàn bộ CSS hiện có + các lớp tiện ích thay thế 151 `style="..."` nội tuyến (`flex-row`, `flex-col`, `gap-sm`, `gap-md`, `card-info`, `card-accent`, `card-purple`, `card-success`, `btn-sm`, `pre-log`, ...).
  - Liên kết bằng `<link rel="stylesheet" href="/css/optimizer.css">`.

### Đợt 4 — Tổ Chức Lại Luồng Người Dùng (Information Architecture)

Thứ tự ưu tiên trên trang chính để người dùng thao tác nhanh nhất ngay màn hình đầu tiên:
1. **Header gọn** (tên công cụ, phiên bản, 3–4 nút: *Giải thích*, *Log*, *Khôi phục*, *Tắt Tool*).
2. **Thẻ chọn thư mục SillyTavern & nút Quét Chẩn Đoán** (luôn ở trên cùng, nổi bật nhất).
3. **Báo cáo chẩn đoán `#reportSection`** (Điểm sức khỏe, Ultra-Lite 1 chạm, Telemetry Trước/Sau, Danh sách tối ưu + thanh `.apply-bar`).
4. **Nhóm công cụ phụ dạng `<details>` hoặc Tab chuẩn ARIA** (không đẩy luồng chính xuống dưới):
   - *Hệ thống & Runtime* (Cấu hình phần cứng, So sánh Node.js v26+ vs Bun, Mẹo Android Termux).
   - *Trình duyệt & GPU* (Live Probe, GPU Preference, Shortcut, Phân tích `chrome://gpu`).
   - *Save Chat & Sao Lưu* (Kho Backup Vĩnh Viễn, Nhập/Làm nhẹ `.jsonl` >500 MB, Quét khóa ngoại lai, Heavy Radar).
- Kiểm tra lại chữ trên các nút quá dài (rút gọn tiêu đề nút chính, chuyển diễn giải dài sang dòng mô tả `aria-describedby` ngay dưới nút).

---

## 3. Rủi Ro & Quy Tắc Tương Thích

| Rủi ro | Cách phòng tránh |
| :--- | :--- |
| Đổi cấu trúc modal làm lỗi JS đang gọi `.classList.add('open')` | Tạo helper `openDialog(id)` / `closeDialog(id)` trong `public/js/modals.mjs` và cập nhật đồng loạt mọi điểm tham chiếu trong `public/js/`. |
| Đổi thẻ `.dir-row` sang `<button>` làm lệch giao diện chữ/căn lề | Đặt `width: 100%; text-align: left; font: inherit; color: inherit;` trên `.dir-row`. |
| Thiếu route CSS khiến UI mất style khi chạy `Chay-ST-Optimizer.bat` | Thêm handler `/css/` trong `modules/optimizer-controller.mjs` **trước** khi xóa khối `<style>` khỏi `index.html`, và viết unit test kiểm tra `GET /css/optimizer.css` trả `200` + `text/css` + chặn path traversal `404`. |
| Gãy test hoặc script đọc `public/index.html` | Giữ nguyên toàn bộ `id` hiện hữu (`#stPathInput`, `#btnScan`, `#btnApply`, `#reportSection`, `#checklistContainer`, `#backupModal`, `#folderModal`, `#logModal`, `#glossaryModal`, ...). |

---

## 4. Lệnh Kiểm Chứng

```powershell
node --check modules/optimizer-controller.mjs; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
node --check public/js/main.mjs; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
node --check public/js/modals.mjs; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
npm run test:dot
```

Kiểm tra trực quan sau mỗi đợt trên trình duyệt thật tại `http://127.0.0.1:8787`:
- Phím `Tab` / `Shift+Tab` đi qua mọi control với viền `:focus-visible` rõ ràng, không lọt ra sau `<dialog>` đang mở.
- Mở và đóng cả 4 modal bằng chuột, nút `✕ Đóng`, click ngoài backdrop và phím `Esc`; focus quay về đúng nút đã bấm.
- Thử cả 2 kích thước `1440x900` và `390x844`: không có cuộn ngang, chữ nút rõ ràng dễ đọc, vùng chạm di động thoải mái.

---
description: Quy chuẩn viết và tối ưu JavaScript/ESM cho ST-LagFix-Optimizer (chống crash, layout thrashing, lỗi khóa file Windows và lỗ hổng bảo mật local).
---

# JS Optimization & Quality Guard (`ST-LagFix-Optimizer`)

Áp dụng bắt buộc cho mọi thay đổi mã nguồn `.js` / `.mjs` trong `modules/`, `templates/`, `extensions/`, `public/`, `scripts/`, `bug-hunter/` và `tests/`.

## 1. Bất biến nền tảng & Static Verification
- Giữ nguyên `0 npm install` trong `package.json` (chỉ dùng Node.js built-in modules `>= 22.13.0`).
- Mọi biến, tham số và import đều phải khai báo rõ ràng; tuyệt đối không dùng biến chưa khai báo hoặc quên destructure từ `ctx`.
- Áp dụng **cổng kiểm tra 2 tầng** để tránh tốn tài nguyên/output lặp lại:
  - **Trong lúc đang lặp sửa code (mỗi lượt chỉnh nhỏ):** Chỉ chạy `node scripts/test-fast.mjs <files đã sửa>` (tự `node --check` + chạy đúng các `tests/*.test.mjs` liên quan với output tóm tắt gọn, chỉ in chi tiết khi lỗi). Với file test lớn (`v10-architecture.test.mjs`, `frontend-sidecars.test.mjs`), lọc thêm bằng `--pattern "<regex>"`. **Không** chạy full `npm test`, `npx --yes oxlint`, hay `bug-hunter` sau mỗi lần sửa nhỏ.
  - **Bước chốt cuối (sau khi xong cả cụm/batch, trước PR hoặc release):**
    1. `npx --yes oxlint <files đã sửa>` (0 error ở mọi file đã chạm; không tạo thêm cảnh báo `correctness`/`perf` mới).
    2. `npm run test:dot` (hoặc `npm test` khi cần xem đầy đủ) và `npm run version:check`.
    3. Với thay đổi chạm patcher/inspector/SW/DOM/CSS/scroll, chạy `node bug-hunter/run.mjs --cases <danh sách liên quan>` đúng **1 lần** ở cuối đợt (chỉ chạy full 42 cases khi chuẩn bị release).

## 2. An toàn Node.js, I/O & Khóa File trên Windows
- Cấm vòng lặp busy-wait / spin-wait (`while (Date.now() < ...)`) trên luồng chính Node.js.
- Cấm đọc file đồng bộ (`fs.readFileSync`) cho tệp lớn hoặc trên đường nóng HTTP/scanner khi đã có đường `fs.promises` hoặc stream.
- Khi thay thế file trên Windows (`rename` / `renameSync`):
  - Bắt buộc đóng hoàn toàn mọi `ReadStream` / `WriteStream` (chờ sự kiện `'close'`) trước khi đổi tên đè lên file đích.
  - Ghi qua file tạm có hậu tố duy nhất (`pid` + `timestamp` + counter/random), có retry ngắn cho `EPERM`/`EBUSY`, và luôn dọn file `.tmp` trong nhánh lỗi.
- Mọi thao tác ghi đè cùng một file cấu hình/save (`settings.json`, `worldinfo/*.json`, `chats/*.jsonl`) phải đi qua cùng một hàng đợi tuần tự theo đường dẫn file; không mutate trực tiếp object đang nằm trong cache trước khi ghi đĩa thành công.
- Luôn xác thực JSON hợp lệ trước khi lưu hoặc ghép chuỗi JSON thô.

## 3. Hiệu năng Trình Duyệt, DOM, Scroll & Streaming
- Tách bạch hoàn toàn pha đọc hình học (`getBoundingClientRect`, `offsetHeight`, `scrollHeight`, `getComputedStyle`, `elementFromPoint`) trước pha ghi DOM/CSS; cấm đan xen read-write trong vòng lặp hoặc trên mỗi chunk streaming.
- Không quét DOM/Shadow DOM quy mô lớn hoặc gọi `XMLHttpRequest` đồng bộ trên luồng chính ở sự kiện `scroll`, `input`, hay lúc mở thẻ.
- Mọi `IntersectionObserver`, `MutationObserver`, `ResizeObserver`, `PerformanceObserver`, `setTimeout`/`setInterval` và `addEventListener` đều phải có cleanup đối xứng khi hủy hoặc đổi chat (`CHAT_CHANGED`).
- Khi ngắt và tạo lại `IntersectionObserver`, bắt buộc khởi tạo lại `WeakSet` theo dõi; mọi lần `unobserve(el)` phải đi kèm `delete(el)` khỏi `WeakSet`.
- Giữ nguyên Windows LCD ClearType (`P52`): tuyệt đối không đặt `will-change: scroll-position` lên `#chat`.

## 4. Bảo mật Cục Bộ & Xử lý Lỗi
- Mọi route mutating trên Optimizer HTTP server (`127.0.0.1:8787`) phải kiểm tra `Host` cục bộ, chặn cross-site `Origin`/`Sec-Fetch-Site`, và yêu cầu `Content-Type: application/json` + header định danh từ Web UI.
- Mọi đường dẫn ghi/đọc từ input người dùng phải kiểm tra chứa trong thư mục gốc hợp lệ (`assertInsideRoot` / `isPathUnderParent`) và chặn khóa `__proto__`, `constructor`, `prototype` khi gán thuộc tính object.
- Mọi proxy HTTP ra ngoài phải dùng `redirect: 'manual'`, kiểm tra lại allowlist sau từng bước chuyển hướng, giới hạn byte bằng stream trước khi nạp RAM, và gắn `X-Content-Type-Options: nosniff` + `Content-Security-Policy: sandbox` (không trả `text/html` lên cùng origin SillyTavern).
- Escape HTML toàn bộ dữ liệu động (tên file, tên thẻ, thông báo lỗi) trước khi đưa vào `innerHTML` hoặc `toastr`.
- Cấm dùng `catch {}` nuốt lỗi im lặng ở các handler thao tác người dùng trên Web UI (`public/js/*.mjs`); mọi lỗi mạng/JSON đều phải khôi phục trạng thái nút và hiển thị thông báo tiếng Việt rõ ràng.

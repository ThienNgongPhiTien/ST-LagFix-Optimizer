# ST-LagFix Optimizer `v12.0.0` — Bản Thiết Kế Tổng Thể

> **Trạng thái:** Đã duyệt triển khai (2026-12-21)  
> **Nguyên tắc xuyên suốt (mốc `v12.0.0`):** 100% JavaScript/ESM minh bạch (`v12.0.0` khởi điểm chưa kèm `.wasm`), giữ nguyên 100% chất lượng & từng byte prompt gửi AI, giữ nâng cấp 1-Click mượt từ `v11.x → v12.0.0`, **0 `npm install`**. Từ **`v12.2.0+`** (xem [`V12.1_V12.2_DESIGN.md`](V12.1_V12.2_DESIGN.md)), repo bổ sung duy nhất 1 nhân toán học Rust→WASM mã nguồn mở, `0` imports (`templates/st-lagfix-core.wasm`, biên dịch từ `rust/st-lagfix-core/` kèm Build Provenance trên CI và fallback JS thuần im lặng).

---

## 1. Kiến trúc Trước (`v11.9.1`) vs Sau (`v12.0.0`)

| Mặt trận | Trước (`v11.9.1`) | Sau (`v12.0.0`) |
| :--- | :--- | :--- |
| **Quản lý vá file lõi** | `public/script.js` bị `11` bản vá mở-sửa nối tiếp (`chats.js`: `6`, `world-info.js`: `5`). Thiếu hậu kiểm `Result<Ok, Err>` tập trung. | **`CoreFilePatchPipeline`** (`modules/core-file-pipeline.mjs`): 1 bản đồ sở hữu theo file lõi, kiểm chứng hậu điều kiện `isCoreHookApplied` kiểu `Result<Ok, Err>`, tự hạ trạng thái nếu phát hiện vá dở (cấm báo Xanh giả). |
| **Sidecar thực thụ** | Gần `3,800` dòng logic WorldInfo/Regex nằm dạng chuỗi trong `worldinfo-client-patch.mjs` (`2,148` dòng) và `frontend-regex-patch.mjs` (`1,660` dòng). | Tách phần lõi thuần/tái sử dụng ra sidecar `.js` thật: `templates/st-v12-wi-virtualizer.js` và `templates/st-v12-regex-virtualizer.js` (mối nối gọn trong file lõi ST, test trực tiếp được bằng Node). |
| **Đếm token** | Mọi máy đều gửi HTTP batch `/api/tokenizers/st-v8-batch-count` sang server Node.js. | **`Browser Worker Tokenizer`** (`templates/st-v12-token-worker.js`): dùng lại đúng `tiktoken_bg.wasm` + bảng mã (`cl100k_base`, `o200k_base`, ...) và `@agnai/web-tokenizers` **đã cài sẵn trong `node_modules` của SillyTavern** qua route danh sách trắng tĩnh trên plugin `st-lagfix-server`. **0 vòng mạng HTTP** trên PC `>= 8 GB RAM`; sai số `0` token; tự lùi về server batch cho model lạ/multimodal. |
| **Tác vụ nền trình duyệt** | Quét từ khóa World Info, chuẩn hóa tìm kiếm kho 500+ card, và băm chống lưu trùng chạy trên luồng vẽ chính. | **`Compute Worker`** siêu nhẹ (`< 3 MB` RAM, `templates/st-v12-compute-worker.js` + `templates/st-v12-worker-client.js`): chạy được cả PC lẫn Android; `searchFilter()` giữ **100% đồng bộ** nhờ chỉ mục dựng ngầm sẵn (`< 1 ms`/phím); quét Aho-Corasick trả `Uint32Array` zero-copy; băm Save không mất 1 byte dữ liệu. |

---

## 2. Ba Đợt Triển Khai Tuần Tự

### Đợt 1 (`PR #20`) — Trụ C: `CoreFilePatchPipeline` & Tách Sidecar Thật
- Thêm `modules/core-file-pipeline.mjs` (`ok`, `err`, `buildFileOwnershipPlan`, `verifyCommittedPatchPostConditions`) và gắn sau `commitJsBatch()` trong `modules/patcher.mjs`.
- Tách sidecar thật:
  - `templates/st-v12-wi-virtualizer.js` (thuộc sở hữu duy nhất `patch_worldinfo_perf`).
  - `templates/st-v12-regex-virtualizer.js` (thuộc sở hữu duy nhất `patch_frontend_render_perf`).
- Giữ nguyên toàn bộ ID bản vá và các mốc nâng cấp cũ để người dùng `v11.x` nâng cấp 1-Click liền mạch (không phá `P100` hay các chốt kiểm cũ).

### Đợt 2 (`PR #21`) — Trụ B: `Compute Worker` (`< 3 MB` RAM, PC & Android)
- Tạo `templates/st-v12-compute-worker.js` (3 op: `wi_scan`, `char_index_build`, `save_hash`) và `templates/st-v12-worker-client.js` (khởi tạo lười, timeout `2500 ms`, tự lùi an toàn về luồng chính).
- Đăng ký duy nhất dưới `patch_v8_wave3_boot_ui`.
- Tích hợp chỉ mục dựng ngầm vào `st-v9-wi-client.js` (`fastSearchEntitiesUI` đồng bộ `< 1 ms`), prewarm vào `st-v8-wi-engine.js`, và thêm công tắc `#st_sb_compute_worker` trong **ST-SpeedBoost** (giữ `index.js < 650` dòng).

### Đợt 3 (`PR #22`) — Trụ A: `Browser Worker Tokenizer` (WASM sẵn của ST) & Phát Hành `v12.0.0`
- Thêm route `GET /api/plugins/st-lagfix-server/tokenizer-asset/:assetId` dùng danh sách trắng cứng (`TOKENIZER_ASSET_MAP`) chỉ phục vụ lại file đã cài sẵn trong ST (mọi đường dẫn lạ trả `404`).
- Tạo `templates/st-v12-token-worker.js` (thuộc sở hữu duy nhất `patch_v8_wave1_pipeline`), cache vào Cache Storage `st-lagfix-tok-v12`.
- **Chính sách tự bật:** Tự bật trên **PC `>= 8 GB RAM`** (không bật khi đang dùng Android/mobile, RAM thấp, hoặc Ultra-Lite → `0 MB` WASM nạp trên máy yếu); có công tắc `#st_sb_worker_tokenizer` trong **ST-SpeedBoost**.
- Bài test **`P171`** bắt buộc đối chiếu **100/100 mẫu đa ngôn ngữ** (tiếng Việt, CJK, Emoji, JSON, code) với `tiktoken` thật của ST đạt **sai số = `0` token**.

---

## 3. Ngoài Phạm Vi `v12.0.0` (Dời sang `v12.1.0`)
- **"Bác Sĩ Soi Thủ Phạm Lag"** (bảng chỉ đích danh script/extension bên thứ 3 gây khựng gửi tin, giật cuộn, ngốn RAM).
- **Chế độ "0-Vá Lõi" (`Zero-Patch Mode`)** chỉ cài plugin + extension + Worker.
- *(Phạm vi `v12.0.0`)* Không kèm mã Rust biên dịch nhị phân tại mốc `v12.0.0`. Từ `v12.2.0+`, nhân toán học thuần `rust/st-lagfix-core/` (`templates/st-lagfix-core.wasm`, `0` imports/WASI, Build Provenance trên CI) đã được bổ sung theo thiết kế trong [`V12.1_V12.2_DESIGN.md`](V12.1_V12.2_DESIGN.md).
- **Không** tự ý sửa code extension bên thứ 3 hoặc `data/`.

---

## 4. Tiêu Chí Nghiệm Thu `v12.0.0`
- `npm test` đạt 100% (`0 fail`, `0 skipped`), gồm `P169`, `P170`, `P171` (chạy cả local lẫn `ST_TEST_DIR='C:\nonexistent-st'`).
- Áp dụng live `v12.0.0` trên `D:\ST\SillyTavern`: `POST_SCORE: 100`, `STILL_NEED: []`, `/health` trả `"version": "12.0.0"`.
- Bug Hunter 12 kịch bản (`1,5,6,7,8,9,10,12,14,16,18,24`) đạt **`12/12 PASS`**.
- Quét riêng tư sạch (`0` khớp), tại mốc `v12.0.0` file `.zip` chưa chứa `.wasm` (từ `v12.2.0+` chỉ cho phép duy nhất `templates/st-lagfix-core.wasm` `0`-import build trên CI từ `rust/st-lagfix-core/`), SHA-256 trên máy khớp 100% với GitHub Release `v12.0.0`.

# ST-LagFix Optimizer `v14.0.0` — Bản Thiết Kế Tổng Thể & Ma Trận Đo A/B

> **Trạng thái:** Bản thiết kế chờ duyệt (2026-12-24)  
> **Nền tảng:** `v13.1.1` (`main` @ `4114b76`)  
> **Kế hoạch triển khai:** [`V14_PLAN.md`](V14_PLAN.md)  
> **Giấy phép:** `PolyForm Noncommercial 1.0.0` (thiết kế sạch, không sao chép mã nguồn `AGPL-3.0`/`GPL-3.0`)  
> **Nguyên tắc xuyên suốt:** Khóa chuẩn **`Node.js >= 26.0.0`**, **`0 npm install`**, tải `.zip` chạy ngay, **`100%` từng byte prompt gửi AI** (SHA-256), **`100%` `SAVE-SAFETY-INVARIANTS.md`**, tương thích **SillyTavern `1.18.0 – 1.20.1+`** (Windows, Linux, Android/Termux; Edge, Chrome, Android Chrome), kiểm tra kiểu tĩnh **`// @ts-check`** (`0` lỗi), `oxlint` (`0` lỗi), và **mọi tối ưu phải thắng ngưỡng đo A/B bắt buộc trước khi giữ lại**.

---

## 1. Hiện Trạng Đo Gốc & Ma Trận Bài Đo A/B Bắt Buộc (`A1`–`A7`)

### 1.1. Số liệu đã đo sống trực tiếp trước khi lập kế hoạch

| Hạng mục | Bằng chứng đã đo | Kết luận thiết kế |
| :--- | :--- | :--- |
| **13 router lạnh trong `src/server-startup.js`** (`SillyTavern v1.20.1` + `Node v26.14.0`) | Sau khi nạp 11 router lõi (`109.1 MB` RSS), 13 router lạnh ăn thêm **`+118.21 MB` RSS (`109.1 → 227.3 MB`)** và **`+495.5 ms` khởi động lạnh** (riêng `vectors.js` = `+75.73 MB` / `+415.9 ms`; `tokenizers.js` = `+28.33 MB` / `+26.6 ms`; `volcengine.js` = `+9.27 MB` / `+4.0 ms`; `translate.js` = `+2.68 MB` / `+29.5 ms`; 9 router phụ = `+2.2 MB` / `+20 ms`). | `V14-1` (`lazyRouter`) là hạng mục P0 rẻ nhất và hiệu quả RAM/khởi động rõ rệt nhất. |
| **SQLite `worldinfo_fts_entries`** (`SQLite 3.54.1`) | `EXPLAIN QUERY PLAN SELECT id FROM worldinfo_fts_entries WHERE file_path = ?` trả về `SEARCH ... USING COVERING INDEX idx_wi_fts_entries_fp (file_path=?)`. | **Không** tạo thêm index `(file_path, id)` thừa; chỉ nâng vệ sinh `PRAGMA` ở `V14-4`. |
| **Chốt dòng `extensions/ST-SpeedBoost/index.js`** | Hiện đúng **`648` dòng** (trần bất biến `< 650`). | Mọi tính năng mới của `ST-SpeedBoost` bắt buộc tách thành module riêng và đăng ký vào `ST_SPEEDBOOST_FILES` trong `modules/st-workspace.mjs`. |
| **Cảnh báo bảo mật `Node 26` (`last30days`, 17–23/12/2026)** | `Node 26.x < 26.15.1` dính `CVE-2026-143945` trong `JSON.parse()` của V8 (đã vá ở **`26.15.1`**). | `V14-0` khóa cứng `>= 26.0.0`, đồng thời nhắc nhẹ không chặn nếu `< 26.15.1`. |
| **Kiểm chứng cross-import 13 router lạnh (`ST 1.18.0`, `1.19.1`, `1.20.1`)** | `13/13` router lạnh đều có mặt và **`0`** file nào khác trong `src/` import chúng ngoài `src/server-startup.js` trên cả 3 phiên bản. | `V14-1` (`lazyRouter`) an toàn tuyệt đối trên toàn ma trận `1.18.0 – 1.20.1+`. |
| **Đo gốc `A4` cô lập (`Node v26.14.0`, `SQLite 3.54.1`)** | Upload `32.43 MB` JSON (5 lượt, SHA-256 khớp `100%`): `fflate.gzip` **`368.2 ms`** (`+36.7 MB` RSS) vs `Blob.stream().pipeThrough(new CompressionStream('gzip'))` **`142.3 ms`** (`+21.2 MB` RSS) → **`-61.3%`** thời gian, **`-42.2%`** RSS delta. NDJSON `2.000` dòng (`45.4 MB` văn bản lặp giả lập) nén `zstd` level 1 trong **`9.8 ms`** (SHA-256 khớp `100%`). `SQLite 3.54.1` hỗ trợ đầy đủ `mod.Database`, `PRAGMA analysis_limit = 400`, `PRAGMA optimize(0x10002)`, `PRAGMA shrink_memory`. | Đã vượt ngưỡng thắng `A4` ngay ở phép đo gốc *(tỷ lệ nén thật sẽ đo lại trên chat đa dạng không lặp)*. |
| **Đo gốc `A2`/`A3` cô lập (`Edge`, CDP headless)** | `hasLoaf: true`, `typeof navigator.cpuPerformance === 'number'` (bật sẵn không cần flag trên Edge). `A2` trang mẫu nhẹ (`40` chunk × `10` observer): `mathScans: 40`, `thirdPartyCalls: 400`, P95 `16.8 ms` *(sẽ đo lại trên thẻ RPG nặng ở cổng `A2`)*. `A3` Swipe (`500` tin, trượt `100` tin): biến CSS trên `<html>` + reflow **`2.0 ms`** vs gắn trực tiếp phần tử **`0.2 ms` (`10×`)**. `A3` IndexedDB thật (`50.000` khóa / `100` chat): nguyên khối **`11.1 ms`** (`1.44 MB` JSON) vs mảnh `1` chat **`0.5 ms`** (`13.9 KB` JSON) → nhanh hơn **`22.2×`**, giảm **`-99.0%`** byte ghi. | `V14-3` & `v14.1 P4` đều có nền tảng thực nghiệm rõ ràng *(riêng Chrome CDP gặp race tải trang khi đo nhanh, sẽ đo lại ở cổng `A2`/`A3`)*. |
| **Kết quả sau Wave 1 — `A1` (`V14-1`, `Node v26.14.0`, sandbox cô lập)** | Import trực tiếp `src/server-startup.js`: boot **`1212.6 → 806.5 ms` (`-406.1 ms`)**, RSS **`223.65 → 141.30 MB` (`-82.35 MB`)**, `heapUsed` **`92.33 → 46.10 MB` (`-46.23 MB`)**. `node server.js` đầy đủ (`5` lượt lạnh, **bản ST gốc chưa tắt webpack**): boot **`2825.0 → 2294.4 ms` (`-530.6 ms`)**, RSS @10s **`390.61 → 355.02 MB` (`-35.59 MB`)** do `webpackMiddleware.runWebpackCompiler()` giữ đỉnh working set `~355 MB`. Cả `3` endpoint lạnh trả `HTTP 200`: `/api/vector/list` (`449.8 ms`), `/api/translate/google` (`472.2 ms`), `/api/tokenizers/gpt2/encode` (`65.5 ms`). | **Đạt cổng `A1`** (lưu ý `webpack` ở ST gốc chiếm RSS tạm; trên ST đã bật bỏ qua webpack giữ trọn mức giảm `~82 MB`). |
| **Kết quả sau Wave 1 — `A4` (`V14-4`, `Node v26.14.0`, 5 lượt, SHA-256 `100%`)** | NDJSON `35.11 MB` lặp (`2.000` tầng): thô `59.7 ms` vs `zstd-1` `125.3 ms` (`+6.3 MB` RSS delta), còn **`0.05 MB` (`-99.9%`)**. NDJSON `34.99 MB` **không lặp** (`2.000` tầng): thô `60.4 ms` vs `zstd-1` `211.6 ms` (`-15.2 MB` RSS delta), còn **`6.92 MB` (`-80.2%`)**. Upload `26.0 MB` không lặp: `CompressionStream('gzip')` giảm **`-83.6%`** (`4.27 MB`, `395.1 ms`). | **Đạt cổng `A4` phía Node/mạng** (`-80.2% > 65%`); *chưa đo sống trên trình duyệt LAN `20 Mbps` và Android Chrome `getChat` Max Long Task.* |

### 1.2. Ma trận 7 bài đo A/B bắt buộc (`A1`–`A7`)

> Mọi bài đo `A2`–`A7` được chạy **trước khi chốt giữ code** (mỗi bài tối thiểu `5` lượt, lấy trung vị & P95) trong môi trường cô lập, tuyệt đối không chạm dữ liệu thật `data/`. Hạng mục nào không đạt **Ngưỡng thắng tối thiểu** sẽ bị tắt mặc định hoặc loại bỏ khỏi bản phát hành `v14.0.0`.

| Mã | Hạng mục | Trạng thái gốc | Môi trường & dữ liệu đo | Chỉ số chính | Ngưỡng thắng tối thiểu (Pass/Kill Gate) | Điều kiện toàn vẹn bắt buộc |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **`A1`** | `V14-1` Lazy Routers (`src/server-startup.js`) | Đã đo gốc (`227.3 MB` RSS, `+495.5 ms` boot trên `Node 26.14.0`) | `node server.js` sandbox `--dataRoot` cô lập, `5` lượt lạnh (PC & Termux nếu có) | `process.memoryUsage().rss` sau `10 s`, thời gian tới `SillyTavern is listening`, độ trễ request đầu vào router lạnh | Giảm **`>= 80 MB`** idle RSS và **`>= 300 ms`** boot trên PC (**`>= 800 ms`** Android) | `HTTP 200` khớp `100%` cho `/api/vector/list`, `/api/translate`, `/api/tokenizers/gpt2/encode` |
| **`A2`** | `V14-2` RossAscends `<math>` + Observer Coalescing + `ResizeObserver` | Chưa đo sống sau sửa (đo ở đầu Chặng 2) | Bug Hunter CDP live (`Edge 159` & `Chrome 159`), thẻ RPG nặng + `>= 10` ext thứ 3, stream `2.000` ký tự @ `30 chunk/s` + cuộn `100` tầng | `LoAF.blockingDuration`, số Long Frame `> 50 ms`, P95 frame time | Giảm **`>= 30%`** `LoAF.blockingDuration` hoặc **`>= 25%`** P95 frame time | DOM sau `isFinal` khớp `100%`; `removedNodes` giữ nguyên; tắt sạch khi `v9CompatMode === true` |
| **`A3`** | `V14-3` INP (Swipe, Edit Cancel, Preset đóng, `#send_textarea`) + Sharded `tokenCache` | Chưa đo sống (đo ở đầu Chặng 2) | Event Timing API (`durationThreshold: 16`), chat `500` tầng + Preset `150` mục + `40` regex + `tokenCache` `50.000` khóa / `100` chat | Thời gian Swipe lặp, Edit Cancel, số lần `PromptManager.render()` khi panel đóng, INP P95 gõ phím, thời gian & byte `saveTokenCache()` | Swipe lặp **`>= 50%`** nhanh hơn; Edit Cancel **`< 1 ms`**; Preset đóng = **`0`** lượt render; `saveTokenCache` giảm **`>= 80%`** byte/thời gian; INP gõ P95 **`< 25 ms`** | Auto-resize `#send_textarea` không vỡ; `<iframe>`/biến MVU không bị cache cũ; `resetTokenCache()` xóa sạch cả `tc:*` lẫn khóa cũ |
| **`A4`** | `V14-4` LAN `CompressionStream('gzip')` + Zstd NDJSON + ngưỡng động + SQLite `3.54` | Chưa đo sống (đo ở đầu Chặng 1) | Upload chat `25 MB` (LAN `20 Mbps` uplink giả lập) & mở chat `2.000` tầng (`35 MB`) trên `Edge 159` & Android Chrome | Peak JS Heap, main-thread blocking, wall-clock upload, tỷ lệ timeout, tổng byte tải NDJSON, Max Long Task `getChat` | Nén upload nhanh hơn **`>= 60%`**, giảm **`>= 40%`** đỉnh RAM; giảm **`>= 65%`** byte tải NDJSON LAN; giảm **`>= 50%`** Max Long Task mở chat `35 MB` | SHA-256 mảng `chat[]` khớp **`100%`**; khóa `isChatLoading`/`_stSafeGetChatGuard` suốt lúc nạp lát; SQLite vẫn là L2 cache có thể xóa dựng lại |
| **`A5`** | `V14-5` Font Việt/CJK/Emoji + GPU sạch + Server `@jimp/wasm-webp` Display-Proxy | Chưa đo sống (đo ở đầu Chặng 3) | Chat `20` ảnh CG `2048–4096 px` ở cột `600 px` (PC + Android/LAN) & chat `200` tin hỗn hợp Việt + CJK + Emoji ZWJ | Tổng MB tải mạng ảnh LAN, RAM Renderer + GPU Process, thời gian hiện ảnh cuối, FOIT/Paint trace | Giảm **`>= 70%`** lưu lượng mạng ảnh trên LAN & **`>= 50%`** RAM/VRAM giải mã ảnh; `0` chớp trắng icon do `block` | **PC mặc định tắt proxy (ảnh gốc `100%`)**; file gốc trên ổ cứng không bao giờ đổi; `0` đứng ảnh GIF/WebP động/APNG; click `.mes_img` mở ảnh gốc full-res |
| **`A6`** | `V14-6` Đa tab 2 tầng (`BroadcastChannel` + `Web Locks`) & `bfcache` | Chưa đo sống (đo ở đầu Chặng 3) | `2` tab song song trên cả `127.0.0.1` lẫn HTTP LAN (`http://<lan-ip>:8000`) | Độ trễ vô hiệu hóa cache chéo tab, khả năng khôi phục `bfcache` Back/Forward, thời gian cảnh báo trùng chat | Đồng bộ **`< 50 ms`** cả `localhost` lẫn HTTP LAN, **`0`** deadlock, **`0`** phá `bfcache` | Không gửi nội dung chat qua `BroadcastChannel` (`< 200 B`/tin); timeout `150 ms` không chặn mở chat |
| **`A7`** | `V14-6` Thu gọn vá lõi & CI `staging` preflight | Chưa đo (`48` file tracked trên ST `1.20.1`) | `runDryRunPreflight` trên ma trận `1.18.0`, `1.19.1`, `1.20.1`, và `staging` | Số file lõi Git bị sửa, kết quả preflight, hiệu năng đối chiếu `B1–B8` của `v13` | Giảm từ **`48` → `~34–46`** file trên ST `1.20.1` (bỏ ít nhất `quick-replies.js` trước khi ST `1.21` ra mắt), CI `staging` chạy xanh | **`0%`** tụt điểm bộ `B1–B8`; fallback sạch khi `enableServerPlugins: false` |

### 1.3. Chú giải nhanh thuật ngữ kỹ thuật mới

| Thuật ngữ | Nghĩa đại bạch thoại trong `v14.0` |
| :--- | :--- |
| **INP (Interaction to Next Paint)** | Thời gian từ lúc bấm chuột/gõ phím tới lúc màn hình vẽ xong khung phản hồi tiếp theo (mục tiêu `< 50 ms`). |
| **Lazy Router Mounting** | Chỉ `import()` các nhóm API ít dùng (Vector/Dịch/TTS…) vào đúng lúc có yêu cầu đầu tiên thay vì nạp sẵn lúc mở server. |
| **Observer Coalescing** | Gom nhiều thông báo đổi DOM thành 1 nhịp `80–120 ms` lúc stream/cuộn, lọc bỏ nút DOM đã bị xóa (`!isConnected`) nhưng giữ nguyên `removedNodes`. |
| **Display-Proxy Image** | Bản thu nhỏ WebP tạo tạm theo yêu cầu để giảm băng thông Wi-Fi & bộ nhớ đồ họa (VRAM); file ảnh gốc giữ nguyên `100%`. |
| **Sharded IndexedDB** | Tách 1 khóa `'tokenCache'` khổng lồ thành từng khóa nhỏ `tc:<chatId>` độc lập để chỉ đọc/ghi đúng chat đang mở. |
| **HarfBuzz Text Shaping** | Bộ máy ghép chữ của Chromium dựng dấu tiếng Việt, chữ Hán/Nhật và chuỗi Emoji ghép (ZWJ) thành hình chữ và đo dòng. |

---

## 2. Ràng Buộc Bất Biến (`v14.0` Immutable Constraints)

| Ràng buộc | Yêu cầu bắt buộc |
| :--- | :--- |
| **Khóa cứng `Node.js >= 26.0.0`** | Cập nhật `package.json`, launcher `.bat/.sh/.command`, `app.mjs`, Scanner và API (`/api/scan`, `/api/apply`, `/api/clean-reinstall`). Khi chạy trên `Node < 26.0.0`: chặn chạy `v14`, hiển thị hướng dẫn nâng cấp `Node 26 LTS` rõ ràng cho Windows & Android Termux (`pkg upgrade nodejs-lts`) và gợi ý người dùng máy cũ ở lại **`v13.1.1`**. Riêng `Node 26.x < 26.15.1`: chỉ hiện **nhắc nhẹ không chặn** do lỗ hổng `CVE-2026-143945` (`JSON.parse()`). |
| **`0 npm install` & giấy phép sạch** | `package.json` giữ `0` `dependencies` và `0` `devDependencies`. Tuân thủ **`PolyForm Noncommercial 1.0.0`** (`NOTICE` đóng gói sẵn); tuyệt đối không sao chép mã nguồn `AGPL-3.0`/`GPL-3.0`. |
| **WASM `0-import`** | `templates/st-lagfix-core.wasm` giữ `0` imports, `< 45 KB`, build trên CI kèm Build Provenance và có fallback JS thuần. |
| **Chất lượng AI & an toàn lưu** | Từng byte prompt/WorldInfo/chat gửi LLM giữ **`100%` SHA-256**. Tuân thủ tuyệt đối [`SAVE-SAFETY-INVARIANTS.md`](../SAVE-SAFETY-INVARIANTS.md). `chat[]` nguyên vẹn trong RAM; SQLite chỉ là L2 cache có thể xóa dựng lại. |
| **Tương thích SillyTavern** | Hỗ trợ **`1.18.0 – 1.20.1+`** (LF & CRLF), Windows, Linux và Android/Termux; Edge, Chrome, Android Chrome. Mọi route mới trên `st-lagfix-server` đều phải có fallback khi `enableServerPlugins: false`. |
| **Ảnh mặc định trên PC** | Trên PC, **mặc định tắt Display-Proxy (`100%` ảnh gốc)**. Chỉ tự bật cho Android/LAN (PC có công tắc bật tay). File ảnh gốc không bao giờ bị sửa. |
| **Kỷ luật mã nguồn** | Mọi file thêm/sửa giữ `// @ts-check` (`npm run typecheck` = `0` lỗi), `npm run lint` = `0` lỗi, `tests/contracts-parity.test.mjs` PASS; `templates/` & `extensions/ST-SpeedBoost/` luôn độc lập (cấm import `modules/shared-constants.mjs`); **`extensions/ST-SpeedBoost/index.js` `< 650` dòng** (hiện `648/650`); mọi file mới trong `extensions/ST-SpeedBoost/` phải đăng ký vào `ST_SPEEDBOOST_FILES` (`modules/st-workspace.mjs`). |
| **Quyền riêng tư** | `0` đường dẫn máy cá nhân, email, thông số phần cứng riêng, tên thẻ riêng tư, tên file chat hay tham chiếu repo tối ưu ngoài. |

---

## 3. Kiến Trúc 3 Chặng (`v14.0.0`)

### Chặng 1 (Wave 1) — Nền Tảng `Node 26`, Lazy Routers & Đường Truyền LAN / SQLite `3.54`

- **`V14-0` — Khóa cứng `Node >= 26.0.0` + nhắc nhẹ `< 26.15.1`:**
  - Chặn sớm trong `app.mjs` (thông báo tiếng Việt rõ cho cả Windows & Termux, mã thoát khác `0`) và trong `Chay-ST-Optimizer.bat/.sh/.command` trước khi khởi động UI nếu phát hiện `Node < 26`.
  - Bổ sung `isNode26Plus` và `hasNode26JsonParseFix` (`>= 26.15.1`) trong `modules/system-info.mjs` (`getSystemInfo()`), cập nhật `types/contracts.d.ts`, `modules/optimizer-controller.mjs` (trả `HTTP 426` / `code: 'NODE_TOO_OLD'` ở `/api/scan`, `/api/apply`, `/api/clean-reinstall` khi máy chạy `Node < 26`), `modules/scan-checklist.mjs` (thêm mục `info` không trừ điểm khi `< 26.15.1`), `public/js/main.mjs` (màn hình chặn + hướng dẫn cài `Node 26` / ở lại `v13.1.1`), `public/index.html`, `package.json` (`"node": ">=26.0.0"`), `AGENTS.md`, `README.md`.
- **`V14-1` — Nạp lười 13 router lạnh ở `src/server-startup.js`:**
  - Tạo patcher mới `modules/patches/server-startup-patch.mjs` bọc 13 router lạnh (`tokenizers`, `novelai`, `stable-diffusion`, `horde`, `vectors`, `translate`, `classify`, `caption`, `search`, `speech`, `azure`, `minimax`, `volcengine`) qua hàm `lazyRouter(specifier)` (~12 dòng): dùng biến Promise chung để không `import()` trùng khi nhiều request đến đồng thời, giữ nguyên HTTP method/status/error forwarding (`next(err)`), **chỉ bọc những router thật sự có mặt trong file** để tương thích sạch `ST 1.18.0 – 1.20.1+`.
  - Đăng ký `src/server-startup.js` vào `modules/vanilla-baseline.mjs` (`ST_LAGFIX_CORE_MARKER_RE`), `modules/core-patch-specs.mjs`, `modules/patch-registry.mjs` và `modules/patch-units.mjs` để nút **Cập nhật ST An Toàn** tự nhận diện & hoàn tác sạch.
- **`V14-4` — Đường truyền LAN & SQLite `3.54`:**
  - **Upload LAN (`public/scripts/request-compression.js`):** Trong `patchRequestCompressionJs` (`modules/patches/frontend-render-patch.mjs`), trên kết nối non-loopback khi có `CompressionStream`, nén trực tiếp `new Blob([requestBody]).stream().pipeThrough(new CompressionStream('gzip'))` qua `new Response(stream).arrayBuffer()` — loại bỏ `TextEncoder().encode()` đồng bộ trên luồng chính và loại bỏ sao chép RAM `3×` sang Worker `fflate` (giữ nguyên `Content-Encoding: gzip`, giữ `fflate` làm fallback, giữ nguyên nhánh skip `127.0.0.1`/`localhost`).
  - **Streaming Zstd NDJSON trên LAN (`templates/st-v8-storage-engine.js`):** Trong `streamNdjsonChatResponse`, khi request không phải loopback gửi `Accept-Encoding: zstd` và không bật `ST_LAGFIX_DISABLE_LAN_ZSTD=1`, ống hóa stream qua `zlib.createZstdCompress({ params: { [zlib.constants.ZSTD_c_compressionLevel]: 1 } })` (Node 26 `zstd 1.5.7` tích hợp sẵn), xử lý `pipeline`/hủy sạch khi client ngắt kết nối.
  - **Hạ ngưỡng NDJSON động (`modules/patches/chats-buffer-server-patch.mjs`):** Thay ngưỡng cứng `> 128 MB` bằng ngưỡng động theo gợi ý thiết bị (`>= 8 MB` với Android / máy `<= 6 GB RAM` qua header hoặc User-Agent; `>= 24 MB` với PC), tận dụng `readNdjsonChatResponse()` cắt lát `yieldToMain()` sẵn có mà vẫn khóa chặt `isChatLoading` / `_stSafeGetChatGuard` tới khi nhận đủ 100% dòng.
  - **Vệ sinh SQLite `3.54` (`templates/st-sqlite-store.js`):** Đổi thứ tự khởi tạo sang `mod.Database || mod.DatabaseSync`, đặt `PRAGMA analysis_limit = 400;` và `PRAGMA optimize(0x10002);` ngay khi mở DB, chạy định kỳ `PRAGMA optimize;` mỗi `1.000` giao dịch ghi (tránh mất tối ưu khi Android Termux bị kill ngang), và gọi `PRAGMA shrink_memory;` trong đường trim RAM thấp. *(Tuyệt đối không thêm index thừa `idx_wi_fts_entries_fp_id`.)*

### Chặng 2 (Wave 2) — Khóa Observer (`V14-2`) & Gỡ Điểm Nóng INP + Sharded `tokenCache` (`V14-3`)

- **`V14-2` — RossAscends `<math>` Observer + Coalescer cho ext thứ 3 + `ResizeObserver`:**
  - Tạo module độc lập `extensions/ST-SpeedBoost/observer-coalescer.js` (đăng ký vào `ST_SPEEDBOOST_FILES` trong `modules/st-workspace.mjs`) và nối tối giản qua `extensions/ST-SpeedBoost/runtime-guards.js` (không làm phình `index.js` quá `649` dòng).
  - **Tầng A (RossAscends `<math>`):** Nhận diện/vá trực tiếp `public/scripts/RossAscends-mods.js` (`lines 70–88`): khi `globalThis.__ST_STREAM_ACTIVE__ === true`, bỏ qua quét `getElementsByTagName('math')` trên từng chunk và đăng ký xả 1 lần qua `globalThis.__ST_STREAM_SETTLED_HOOKS__` lúc `isFinal`.
  - **Tầng B (ext thứ 3):** Hợp nhất với wrapper `st-chatu8-dna` sẵn có trong `runtime-guards.js:340–378`. Chỉ gom nhịp `80–120 ms` cho `MutationObserver` ngoài hệ `ST-SpeedBoost` gắn `subtree: true` lên `document`/`documentElement`/`body`/`#chat` **khi** `__ST_STREAM_ACTIVE__ || __ST_IS_SCROLLING__`:
    - Tự nhả bypass ngay trong `300 ms` sau `pointerdown`/`keydown` để không trễ popup/click.
    - Khử trùng `addedNodes` không còn gắn cây (`!node.isConnected`) trước khi xả; **bắt buộc giữ nguyên toàn bộ `removedNodes`** để không phá bộ dọn bộ nhớ của ext thứ 3.
    - Xả đồng bộ tức thì nếu gặp `<iframe`, `<script`, `#curEditTextarea`, gọi `takeRecords()` hoặc sự kiện `isFinal`.
    - Bỏ qua các observer theo dõi `attributes`/`characterData` nhắm phần tử cụ thể; tắt sạch khi `prefs.v9CompatMode === true`.
  - **Tầng C (`ResizeObserver` trên `chatBlock`):** Trong `public/scripts/RossAscends-mods.js` (`lines 863–883`), đọc `entries[0]?.borderBoxSize?.[0]?.blockSize` thay cho `chatBlock.offsetHeight`, chỉ đọc `scrollHeight` và cập nhật `scrollTop` khi `Math.abs(deltaHeight) > 1`.
- **`V14-3` — Gỡ 4 điểm nóng INP + chia mảnh `tokenCache` theo `chatId`:**
  1. **Swipe (`public/script.js:11807–11900`):** Đặt `--slide-mes-x-start`, `--slide-mes-x-end`, `--slide-mes-x-duration` trực tiếp lên từng phần tử trong `swipedElementsDiv` (không ghi lên `document.documentElement`), sửa typo `--slide-mes-duration` → `--slide-mes-x-duration` khi kết thúc, bỏ `jQuery.animate({ duration: 0 })` dưới `html.st-smooth-gpu`. Thêm **Swipe Formatted-HTML LRU (`16` mục)** với khóa `chatId|mesId|swipeId|rawHash|regexEpoch|mvuVarEpoch` (bỏ qua nếu tin chứa `<iframe` hoặc macro động, vẫn phát đủ `MESSAGE_SWIPED` và `CHARACTER_MESSAGE_RENDERED`).
  2. **Hủy Sửa (`messageEditCancel`, `public/script.js:9755–9796`):** Chụp bản sao DOM `.mes_text` lúc mở chế độ Edit; khi bấm Hủy không lưu thì khôi phục trực tiếp `< 1 ms` thay vì xóa trắng và chạy lại `messageFormatting()` (vẫn gọi `appendMediaToMessage`/`addCopyToCodeBlocks` nếu cần và phát `MESSAGE_UPDATED`). Xóa snapshot ngay khi người dùng bấm Lưu hoặc đổi chat.
  3. **`PromptManager.render()` Visibility Gate (`public/scripts/PromptManager.js:884–916`):** Nối vào `patchPromptManagerJs` (`modules/patches/frontend-render-patch.mjs`): khi `#left-nav-panel` đang mang class `closedDrawer`, chỉ đánh dấu `_stPmDirty = true` và hoãn `tryGenerate()` + dựng DOM; ngay khi người dùng mở panel thì xả 1 lần (dựng khung danh sách trước `< 16 ms`, cập nhật số token bất đồng bộ sau).
  4. **Gõ `#send_textarea` (`RossAscends-mods.js:885–900` & `public/style.css:1603–1638`):** Sửa thành `if (sendTextArea.style.height !== 'auto') sendTextArea.style.height = 'auto';` (giữ nguyên auto-grow nhờ `field-sizing: content`), và qua CSS trong `extensions/ST-SpeedBoost/style.css` tắt `clip-path`/`transition: clip-path` trên `#send_textarea` khi thanh tiến độ đang tắt (`--prog: 0%` / không stream).
  5. **Sharded `tokenCache` (`public/scripts/tokenizers.js` + `templates/st-v8-token-client.js`):** Trong `wave-http-boot-patch.mjs`, tách khóa `'tokenCache'` thành các khóa mảnh `tc:<chatId>` trong `objectStore` (`localforage`/IndexedDB) + bảng chỉ mục nhẹ `tc:__chats__`: `loadTokenCache()` chỉ nạp đúng chat hiện tại (hoặc di trú lười 1 chiều từ `'tokenCache'` cũ nếu còn tồn tại); `saveTokenCache()` chỉ ghi đúng các `chatId` bị bẩn (`dirtyChatIds`); `resetTokenCache()` xóa toàn bộ `tc:*`, `tc:__chats__` và khóa `'tokenCache'` cũ. Hoạt động `100%` trên cả `localhost` lẫn HTTP LAN.

### Chặng 3 (Wave 3) — Font/GPU & Ảnh Display-Proxy (`V14-5`), Đa Tab & Bền Vững ST `1.21` (`V14-6`)

- **`V14-5` — Font Việt/CJK/Emoji, GPU sạch & Server `@jimp/wasm-webp` Display-Proxy:**
  - **Font & GPU sạch (mặc định BẬT, `0` đụng ảnh):**
    - Trong `extensions/ST-SpeedBoost/style.css` (`html.st-smooth-gpu`): gỡ `-webkit-transform: translateZ(0); -webkit-backface-visibility: hidden; -webkit-perspective: 1000;` thừa khi `backdrop-filter` đã tắt; giữ `#st_sb_gpu_lite` là công tắc riêng cho `text-shadow` trong `#chat` (chỉ tự bỏ khi `--shadowWidth == 0`).
    - Trong `modules/patches/wave-http-boot-patch.mjs` (`applyIndexHtmlModulePreloadPatch` hoặc hàm liền kề): thêm `<link rel="preload" as="font" type="font/woff2" crossorigin>` cho đúng 2 font nóng (`NotoSans-Regular.woff2`, `fa-solid-900.woff2`), ghi đè `@font-face` `Font Awesome 6 Free` sang `font-display: swap`, sửa `font-weight: 800` cho `ExtraBold`, và khai báo stack fallback Việt/CJK/Emoji rõ ràng sau `"Noto Sans"`.
  - **Server `@jimp/wasm-webp` Display-Proxy (mặc định TẮT trên PC, tự BẬT trên Android/LAN):**
    - Thêm `IMG_PROXY: '/api/plugins/st-lagfix-server/img-proxy'` vào `PLUGIN_ROUTES` (`modules/shared-constants.mjs`) và cài đặt trong `templates/st-v10-server-plugin.mjs` dùng chính `@jimp/core`, `@jimp/plugin-resize`, `@jimp/wasm-webp` đã có sẵn trong ST (`0 npm install`).
    - **Chốt bảo mật bắt buộc:** `requireMultiUserSession`, xác minh đường dẫn nằm chặt trong `request.user.directories.userImages` (giải `realpath` + kiểm tra tiền tố thư mục ngăn `..` / symlink escape), giới hạn `w` trong `[128, 2048]`, từ chối ảnh động bằng `isAnimatedWebP`/`isAnimatedApng` (hoặc magic bytes `ANIM`/`ANMF`/`acTL`/`NETSCAPE2.0`) và `.gif`/`.apng`/video, cache LRU có trần RAM/đĩa theo `(file, mtimeMs, size, width)`, trả `X-Content-Type-Options: nosniff`.
    - **Phía client (`extensions/ST-SpeedBoost/chat-viewport.js` + `drawer-ui.js`):** Thêm tùy chọn `displayImageProxy` (`'auto'` mặc định = chỉ bật khi Android hoặc non-loopback LAN; `'off'` trên PC nếu muốn ép tắt; `'on'` bật tay trên PC). Lưu `data-st-orig-src` và bảo toàn `expandMessageMedia()` (`chats.js:1011–1057`) luôn mở bản gốc full-res; tương thích sạch với `dehydrateOffscreenMessage` / `rehydrateMessage`. Fallback tức thì về URL gốc nếu plugin tắt hoặc lỗi HTTP.
- **`V14-6` — Đồng bộ đa tab 2 tầng, thu gọn vá lõi & CI `staging` preflight:**
  - **Đa tab 2 tầng (`extensions/ST-SpeedBoost/multitab-sync.js`, đăng ký `ST_SPEEDBOOST_FILES`):**
    - Lớp nền **`BroadcastChannel('st-lagfix-sync-v14')`** (chạy mọi nơi kể cả HTTP LAN): gửi tin `< 200 B` chỉ chứa `{ type, key, etag, tabId, ts }` (tuyệt đối `0` nội dung chat) để vô hiệu hóa chéo tab cho: `st-v9-preset-mirror.js` (`invalidate(name)`), `worldInfoCache` (`delete(name)`), `st-v8-settings-client.js` (`resetSettingsDeltaState()`), và `tokenCache` (đánh dấu reload chat). Dùng giao thức `chat_claim` / `chat_ack` timeout `150 ms` chỉ hiện **cảnh báo mềm không chặn** khi 2 tab mở cùng 1 file chat.
    - Lớp gia cố **`navigator.locks` `{ ifAvailable: true }`** khi có Secure Context: bọc khóa ngắn quanh ghi `tokenCache`/`preset-mirror`, nhả toàn bộ khóa ở `pagehide` và đối soát `etag` ở `pageshow` (`event.persisted`) / `visibilitychange` để bảo vệ `bfcache`.
  - **Thu gọn vá lõi server:** Bỏ vá thêm route trong `src/endpoints/quick-replies.js` bằng cách chuyển client sang `PLUGIN_ROUTES.QUICK_REPLIES_LIST` (kèm fallback về luồng gốc của ST khi `enableServerPlugins: false`) — giảm ngay số file Git bị sửa từ `48` → `47` (và thêm `src/server-startup.js` cho `V14-1`, giữ tổng ròng không tăng và dọn đường gộp tiếp khi ST `1.21` ra mắt).
  - **CI hàng tuần bắt sớm ST `1.21` (`.github/workflows/st-staging-preflight.yml`):** Chạy lịch `cron` mỗi tuần + `workflow_dispatch`, checkout `SillyTavern/SillyTavern` nhánh `staging` (shallow), chạy `runDryRunPreflight` (chỉ kiểm tra, không sửa repo), xuất báo cáo các anchor sắp gãy dưới dạng artifact / summary để chủ động sửa trước khi ST phát hành bản chính thức.

---

## 4. Lộ Trình `v14.1` (Cần Prototype Đo Trước) & Danh Sách Đã Loại Bỏ

### 4.1. Hạng mục dời sang `v14.1` (chỉ chốt khi prototype thắng A/B)
- **`P1` — `module.registerHooks()` (`Node >= 22.15`, đã có sẵn trên `Node 26`):** Áp dụng bản vá server trong RAM lúc nạp ESM (`Set` O(1) chứa đúng các URL `src/` mục tiêu) → tiến tới trên đĩa chỉ còn sửa đúng `1` file `server.js` (không phải duy trì nhánh `Node 22.13–22.14` cũ vì `v14` đã khóa `Node 26`!). Cần đo boot lần 1/lần 2, compile-cache hit, stack trace và hành vi với `worker_threads` (`card-worker.js`).
- **`P2` — Memo hóa đường đọc chung `Pre-Send` cho EJS (`ST-Prompt-template`) + MVU:** Bắt buộc chạy flamegraph thật trên thẻ EJS+MVU trước khi viết 1 dòng code; nếu `> 80%` thời gian nằm bên trong vòng lặp nội bộ của ext thứ 3 thì dừng ngay.
- **`P3` — Vệ sinh rò rỉ `Detached <iframe>` (`about:blank` teardown) & WASM DFA ReDoS có chọn lọc:** Chỉ thử sau khi đo số `Detached HTMLIFrameElement` trên thẻ HUD nặng và kiểm tra giới hạn `.wasm` sau khi cân nhắc `regex-automata`.
- **`P4` — Bộ điều tiết vòng kín `LoAF` + `navigator.cpuPerformance` (Chrome 152+):** Tự nâng/hạ mức bảo vệ theo độ giật thật (hysteresis `>= 15 s`, cần chạy CDP probe xác nhận cờ bật mặc định trên Edge 159 trước).

### 4.2. Công nghệ đã chủ động loại bỏ
- **`PressureObserver` (Compute Pressure API):** Android Chrome & WebView không hỗ trợ + tắt trên HTTP LAN.
- **`OPFS` (`createSyncAccessHandle`):** Chết trên HTTP LAN; nút thắt thật duy nhất (`tokenCache`) đã giải quyết gọn hơn `10×` bằng chia mảnh trên `localforage`/IndexedDB.
- **Compression Dictionary Transport (`dcz`/`dcb`, RFC 9842):** Bắt buộc HTTPS, vô dụng trên HTTP LAN, chậm hơn gửi thô trên `127.0.0.1`.
- **`wasm:js-string` builtins & đẩy xử lý chuỗi JS / `JSON.parse` sang WASM:** Phá chốt `0-import` và đã đo chậm hơn V8 `14.6` (`37.15 ms` vs `15.83 ms` trên `10 MB`).
- **Index `worldinfo_fts_entries(file_path, id)`:** Trùng thừa `100%` theo `EXPLAIN QUERY PLAN` sống trên `SQLite 3.54.1`.
- **WebGPU Compute / `SharedArrayBuffer` / Ép Bun trên Android / `@scope (.mes_text)`:** Giữ nguyên lý do loại từ `v13`.

---

## 5. Ngưỡng Nghiệm Thu & Luật Giữ/Bỏ

- Từng mục `V14-1` → `V14-6` bắt buộc vượt ngưỡng thắng tối thiểu ở bảng `A1`–`A7` (cấm giữ code chỉ đổi cấu trúc mà không nhanh/nhẹ hơn đo được).
- Toàn bộ cổng kỹ thuật xanh: `npm run version:check`, `npm run lint` (`0` errors), `npm run typecheck` (`0` errors), `tests/contracts-parity.test.mjs`, `npm run test:fast -- --all --ci-env` (`0` fail, `0` skip trên CI).
- Ma trận tương thích SillyTavern `1.18.0`, `1.19.1`, `1.20.1` (LF & CRLF) + `extensions/ST-SpeedBoost/index.js < 650` dòng + `pack-release-zip.py` sạch (đủ `NOTICE`, loại trừ `types/` & `jsconfig.json`) + quét riêng tư `0` rò rỉ.

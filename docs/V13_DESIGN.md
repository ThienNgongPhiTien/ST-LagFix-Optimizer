# ST-LagFix Optimizer `v13.0.0` — Bản Thiết Kế Tổng Thể Dựa Trên Số Đo Thực Tế

> **Trạng thái:** Bản nháp chờ duyệt (2026-12-23)  
> **Nền tảng:** `v12.5.0` (`main` @ `c78063d`)  
> **Kế hoạch triển khai:** [`V13_PLAN.md`](V13_PLAN.md)  
> **Nguyên tắc xuyên suốt:** Giữ nguyên **`0 npm install`**, tải `.zip` chạy ngay, **100% từng byte prompt gửi AI**, **100% `SAVE-SAFETY-INVARIANTS.md`**, tương thích **SillyTavern `1.18.0 – 1.20.1+`** (Windows, Linux, Android/Termux), kiểm tra kiểu tĩnh **`// @ts-check`** (`0` lỗi), `oxlint` (`0` lỗi), và **mọi tối ưu đều phải thắng số đo gốc trước khi giữ lại**.

---

## 1. Kết Quả Đo Gốc Thực Tế (`v12.5.0` vs Hướng `v13`)

Tất cả số liệu dưới đây được đo cô lập (không chạm repo hay dữ liệu thật) trên **`Node v26.14.0` / `SQLite 3.54.1`**, **`Edge 159`**, **`Chrome 159`**, và nhân **`templates/st-lagfix-core.wasm`** hiện hành (`41,136 bytes`):

| Mã đo | Hạng mục | Hiện trạng `v12.5.0` | Hướng `v13` | Kết quả thực đo / Quyết định |
| :--- | :--- | :--- | :--- | :--- |
| **B1** | Keep-Alive mạng LLM (`120 ms` RTT giả lập, SHA-256 payload trùng 100%) | `keepAlive: false`: **`186.04 ms`** (p95 `217.18 ms`) | `Agent({ keepAlive: true })`: **`123.53 ms`** (p95 `124.38 ms`); `fetch` (Undici): **`138.45 ms`** (p95 `198.44 ms`) | **`-62.51 ms` (`-33.6%`) trên HTTP** (~**`182.5 ms`** khi có HTTPS/TLS 1.3). **`Agent({ keepAlive: true })` ổn định hơn `fetch`**. |
| **B2** | Nạp lạnh `/api/characters/all` (`500` thẻ × `4` chat = `2,000` tệp, JSON khớp 100%) | `statSync` + `calculateChatSize` + đọc SQL từng dòng + `JSON.parse/stringify`: **`227.32 ms`** | 1-query `setReturnArrays(true)` + `chat_dir_stats` + `fsp.stat` song song giới hạn + ghép JSON trực tiếp: **`14.89 ms`** | **Nhanh hơn `15.26×`**. Riêng SQL `setReturnArrays`: `0.38 → 0.24 ms` (`1.57×`). CJK `LIKE` → `FTS5 trigram`: `1.355 → 0.131 ms` (`10.3×`, kích thước DB `1.9×`). |
| **B3** | Lõi Rust → WASM (`41,136 B`, biên dịch `0.492 ms`) | `acScan` (`3,000` từ khóa / `50 KB`): **`0.564 ms`** (so với JS ngây thơ `33.442 ms` = `59.3×`, khớp `13/13`); `hashStreamingChunks` `50 MB Uint8Array`: **`95.26 ms`** (`0.51 GB/s`); băm chuỗi JS `10 MB`: WASM **`37.15 ms`** vs JS **`15.83 ms`** | Flat CSR Aho-Corasick + `+simd128` cho **`Uint8Array`** + `wasm-opt -Oz` + `compileStreaming` | **Xác nhận:** SIMD128 chỉ nhắm vào `Uint8Array` (`0.51 GB/s`), **không** dùng WASM để băm chuỗi JS trực tiếp. |
| **B4** | Streaming HTML/CSS (đủ 3 hook `DOMPurify` của ST, parity `100%`, giữ `custom-*` & chặn media ngoài) | **HTML RPG `25.8 KB`:** Edge `7.7 ms` (p95 `9.6 ms`, lượt lạnh đầu `17.4 ms`), Chrome `159` `7.8 ms` (p95 `8.7 ms`)<br>**Markdown sạch `12 KB`:** Chrome `159` `3.6 ms` | **Markdown sạch `12 KB` — `Element.setHTML()`:** **`0.4 ms` (`9.0×` nhanh hơn!)**<br>**HTML RPG — `RETURN_DOM_FRAGMENT`:** Edge `7.7 ms` (p95 `8.3 ms`), Chrome `159` `7.7 ms` (`13.4 KB`: `4.9 → 4.4 ms`, **`-10.2%`**)<br>**Chữ thường `Text.appendData`:** **`0.0 ms`** | **Bổ sung kiến trúc 3 tầng:** `Text.appendData` (chữ thường) → **`Element.setHTML()`** (Markdown sạch, đã ship trên cả **Chrome 159 & Edge 159**, **`9.0×`** nhanh hơn, DOM khớp `100%`) → `DOMPurify(RETURN_DOM_FRAGMENT)` (HTML RPG có hook ST). |
| **B5** | `scheduler.yield()` (`40` lát cắt dưới `15` timer extension nền bận rộn) | `setTimeout(0)`: **`236.7 ms`** Edge / **`237.3 ms`** Chrome `159` (`4.6 ms` độ trễ giữa mỗi lát) | `scheduler.yield()`: **`60.1 ms`** Edge / **`60.1 ms`** Chrome `159` (`0.0 ms` độ trễ giữa mỗi lát) | **`-74.6%` / `-74.7%` (nhanh hơn `3.95×`)** trên cả Edge lẫn Chrome. |
| **B6 / B6b** | `adoptedStyleSheets` so với `<style>` dedupe đơn hiện tại | `100` thẻ `<style>` thô: `447.7 ms` Edge / `471.4 ms` Chrome `159`; `<style>` dedupe đơn (`v12.5.0`): `18.6 ms` / `17.6 ms` (7 lượt trung vị Edge: **`38.6 ms`**) | `adoptedStyleSheets` **phẳng (KHÔNG `@scope`)**: **`34.4 ms`** (`-10.9%`); **CÓ `@scope (.mes_text)`**: **`39.2 ms`** (`+1.6%` chậm hơn; B6 chậm hơn `-5.9%` Edge / `-9.7%` Chrome `159`) | **Sửa hướng quan trọng:** **Loại bỏ `@scope (.mes_text)`**, chỉ dùng **`adoptedStyleSheets` phẳng** (tách CSS trước khi gắn DOM) + fallback `<style>` cho `@import`. |
| **B7 / B7b** | Rút ruột DOM ngoài màn hình (`150` tin nặng, giữ `25` tin gần nhất) | Nút DOM đang gắn: **`12,300`**; `querySelectorAll`: `0.2 ms` Edge / `0.1 ms` Chrome `159` | Nút DOM đang gắn: **`2,175`**; `querySelectorAll`: `0.1 ms` / `0.0 ms`; `scrollTop`: **`49700 → 49700`** | **`-82.3%` số nút DOM sống**, **`0 px` nhảy cuộn** (bắt buộc khóa `box-sizing: border-box` + `contentVisibility: visible` + `getBoundingClientRect().height`). |
| **B8** | `<link rel="modulepreload">` (`18` module ESM 4 tầng trên HTTP/1.1 `127.0.0.1`, trễ đĩa `4 ms`/tệp) | **Edge 159:** **`70.5 ms`**<br>**Chrome 159:** **`66.3 ms`** | **Edge 159:** **`40.8 ms`**<br>**Chrome 159:** **`21.8 ms`** | **`-42.1%` Edge (`29.7 ms`)** / **`-67.1%` Chrome `159` (`44.5 ms`)** ngay trên HTTP/1.1 mặc định. |

### 3 Điều Chỉnh Quan Trọng Nhờ Đo Trước Khi Viết Code
1. **Bỏ `@scope (.mes_text)`:** Đo thực tế cho thấy bọc `@scope` làm chậm hơn so với `<style>` dedupe phẳng hiện có (`+1.6%` đến `+9.7%` trên Chrome/Edge 159). `v13` chỉ dùng **`adoptedStyleSheets` phẳng** với `@layer st-mes-shared`.
2. **Giữ `http/https.Agent({ keepAlive: true })` thay vì ép đổi sang `fetch`/Undici:** Trong B1, `Agent({ keepAlive: true })` vừa nhanh hơn (`123.53 ms` vs `138.45 ms`), vừa ổn định vượt trội (p95 `124.38 ms` vs `198.44 ms`), lại gắn gọn với `PrivateRequestAgent` và `ProxyAgent` của SillyTavern.
3. **Stream 3 tầng kết hợp `Element.setHTML()` (nhánh Markdown sạch) + `DOMPurify(RETURN_DOM_FRAGMENT)` (nhánh HTML RPG):** Trên **Chrome 159 & Edge 159**, `Element.setHTML()` nhanh hơn `DOMPurify` tới **`9.0×` (`0.4 ms` vs `3.6 ms`)** cho phần văn xuôi Markdown sạch (khớp DOM `100%`). Tuy nhiên **không** thay toàn cục `DOMPurify`, vì nhánh HTML RPG vẫn bắt buộc chạy 3 hook ST (`custom-*`, chặn URL media ngoài, `\n → <br>` trong thẻ XML lạ) → giữ `DOMPurify(RETURN_DOM_FRAGMENT: true)` + tự lùi khi có hook extension ngoài hoặc trình duyệt cũ chưa hỗ trợ `setHTML`.

---

## 2. Ràng Buộc Bất Biến (Immutable Constraints)

| Ràng buộc | Yêu cầu bắt buộc |
| :--- | :--- |
| **`0 npm install`** | `package.json` giữ nguyên `0` `dependencies` và `0` `devDependencies`. Gói `.zip` độc lập qua `scripts/pack-release-zip.py` loại trừ `types/` & `jsconfig.json`. |
| **WASM `0-import` & fallback** | `templates/st-lagfix-core.wasm` giữ `0` imports (không WASI/fs/net), `< 45 KB`, build trên CI kèm Build Provenance; tự lùi êm về JS thuần nếu thiếu `.wasm` hoặc thiếu hỗ trợ SIMD128. |
| **Prompt & Save Safety** | Từng byte prompt gửi LLM phải trùng khớp `100%` (SHA-256). Tuân thủ tuyệt đối [`SAVE-SAFETY-INVARIANTS.md`](../SAVE-SAFETY-INVARIANTS.md); `chat[]` giữ nguyên `100%` trong RAM; SQLite chỉ là L2 cache có thể xóa và dựng lại. |
| **Tương thích nền tảng** | SillyTavern **`1.18.0 – 1.20.1+`** (LF & CRLF), Windows, Linux và Android/Termux. Route mới trên `st-lagfix-server` phải có fallback sạch khi `enableServerPlugins: false`. |
| **Chuẩn mã nguồn `v12.5.0+`** | Toàn bộ file sửa/thêm giữ `// @ts-check` (`npm run typecheck` = `0` lỗi), `npm run lint` = `0` lỗi, `tests/contracts-parity.test.mjs` PASS; `templates/` & `extensions/ST-SpeedBoost/` luôn 100% độc lập (cấm import `modules/shared-constants.mjs`); `extensions/ST-SpeedBoost/index.js` giữ `< 650` dòng. |
| **Quyền riêng tư** | `0` đường dẫn máy cá nhân, email, thông số phần cứng riêng, tên thẻ riêng tư hay tên file chat trong code, test, docs hoặc changelog. |

---

## 3. Kiến Trúc 2 Chặng (`v13.0.0`)

### Chặng 1 (Wave 1 — Mạng, Lịch Trình, Khởi Động & SQLite — Ít Rủi Ro, Lợi Ích Lớn Ngay)

- **W1.1 — Keep-Alive + `/preconnect-llm` (`1.1`):**
  - Bật mặc định `enableKeepAlive: true` trong luồng vá `config.yaml` / `server-main.js` (giữ công tắc tắt cho người dùng có proxy kén socket idle), cấu hình `keepAliveMsecs` / `keepAliveTimeout` an toàn (`25–45s`) tương thích `PrivateRequestAgent` / `ProxyAgent`.
  - Thêm route `POST /api/plugins/st-lagfix-server/preconnect-llm` (đồng bộ vào `PLUGIN_ROUTES` trong `modules/shared-constants.mjs`): chỉ mở sẵn socket TLS khi người dùng đang gõ vào `#send_textarea` (debounce `450 ms`, cách lần ấm trước `> 45s`), **không** gửi API key hay prompt body, đi qua `private-request-filter` và `requireMultiUserSession`, tự bỏ qua êm khi `enableServerPlugins: false`.
  - Ship helper `retryOnceOnPreBodyReset` (đã kiểm thử đơn vị) trong `modules/patches/wave-http-boot-patch.mjs` để chỉ retry tối đa `1` lần khi socket tái sử dụng bị `ECONNRESET` trước pha gửi body; việc nối tự động vào từng HTTP client gọi LLM upstream được **chủ động dời lại** nhằm tránh gửi trùng `POST` không lũy đẳng khi thiếu tín hiệu `body-sent` riêng theo từng client.
- **W1.2 — `scheduler.yield()` & `scheduler.postTask()` (`1.3`):**
  - Thay `setTimeout(..., 0)` bằng helper `yieldToMain()` (`scheduler.yield()` → fallback `MessageChannel` → `setTimeout(0)`) trên toàn bộ `12+` vòng cắt lát nóng: `st-v8-chat-io.js`, `st-v8-event-lanes.js`, `st-v8-settings-client.js`, `st-v8-token-client.js`, `st-v12-wasm-bridge.js`, `frontend-render-patch.mjs`, và các vòng cắt lát `script.js`.
  - Dùng `scheduler.postTask(..., { priority: 'background' })` (fallback tự động) cho tác vụ nền không gấp.
- **W1.3 — Nạp lạnh `/api/characters/all` Bulk SQLite + `chat_dir_stats` + `FTS5 Trigram` + Semi-Space (`1.6`):**
  - Thêm bảng `chat_dir_stats (char_name PRIMARY KEY, dir_mtime_ms, total_bytes, file_count)` trong `templates/st-sqlite-store.js`, xóa cache theo nhân vật qua hook `__ST_INVALIDATE_CHAR_CHAT_STATS__` khi ghi/xóa chat (toàn bộ route ghi/nối/đổi tên/xóa chat của ST trong `chats-buffer-server-patch.mjs` và `st-v8-storage-engine.js` đều vô hiệu hóa `chat_dir_stats` qua `__ST_INVALIDATE_CHAR_CHAT_STATS__`; các thao tác sửa trực tiếp tệp bên ngoài ST tự làm mới khi xóa cache hoặc khi `mtime` thư mục thay đổi).
  - Bổ sung hàm đọc hàng loạt 1-query dùng `stmt.setReturnArrays(true)` (tự lùi về object mode nếu bản Node/Bun cũ không có) + kiểm tra `fs.promises.stat` song song có giới hạn concurrency + ghép chuỗi JSON mảng trực tiếp (`'[' + parts.join(',') + ']'`) không `JSON.parse`/`JSON.stringify` lại.
  - Bỏ qua ghi hàng nghìn file nhỏ `node-persist` khi SQLite L2 đang sẵn sàng.
  - Thêm tùy chọn bật `FTS5 trigram` trên PC còn dư ổ trống (tắt mặc định trên Android để tiết kiệm bộ nhớ).
  - Thêm cờ `--max-semi-space-size=32` (`64` trên PC `>= 16 GB`, giữ nguyên trên Android) trong launcher Node PC (`modules/server-ram-policy.mjs` / `config-and-settings.mjs`).
- **W1.4 — `<link rel="modulepreload">` (`1.7`):**
  - Tiêm danh sách `12–18` module ESM lõi nằm trên đường khởi động chính vào `<head>` của `public/index.html` (chạy `100%` trên HTTP/1.1 `127.0.0.1`).
  - Đảm bảo `templates/st-v8-sw.js` giữ URL ổn định (không chèn query ngẫu nhiên) để trình duyệt lưu kèm V8 Bytecode Cache.
- **W1.5 — Dọn chuỗi chờ Pre-Send ở client (`1.9`):**
  - Rút ngắn `pingServer()`: bỏ qua gọi `/api/ping` nếu vừa có HTTP `200` từ server trong `5–8 giây` gần nhất (vẫn ping thật sau lỗi mạng hoặc sau khi tab ngủ dậy).
  - Đưa `getRegexScripts()` ra ngoài vòng `coreChat.map` (cache theo epoch trong phạm vi 1 lượt `Generate()`).
  - Đệm ấm chỉ-đọc khi người dùng đang gõ (`450 ms` debounce, listener `{ passive: true }`): chỉ làm ấm LRU token (`getTokenCountAsync`) cho bản nháp, tin chat cuối và preset đang dùng — **không** gọi `prewarmWorldInfoBundles` bằng khóa tổng hợp để tránh đẩy mất slot 0 Aho-Corasick WASM trước khi gửi (không chạm `chat[]`, `chat_metadata`, `saveChatConditional` hay thứ tự `MESSAGE_SENT`).

### Chặng 2 (Wave 2 — Stream, CSS, Giảm RAM DOM/Ảnh, `LoAF` & WASM)

- **W2.1 — Stream 3 tầng siêu tốc (`1.2` + `Element.setHTML()` nhánh sạch):**
  - **Tầng 1 (`Text.appendData`, `~0.0 ms`):** Khi delta mới chỉ là chữ thường nối đuôi (không chứa ký tự kích hoạt Markdown/HTML/Regex `markdownOnly`).
  - **Tầng 2 (`Element.setHTML()` bản địa C++, `9.0×` nhanh hơn `DOMPurify` trên Chrome 159 & Edge 159!):** Chỉ kích hoạt khi khung HTML hoàn toàn chỉ gồm thẻ Markdown sạch (`<p>`, `<strong>`, `<em>`, `<q>`, `<code>`, `<br>`, `<ul>`, `<ol>`, `<li>`, `<blockquote>`, `<h1>–<h6>`, `<hr>`, **không** có `class=`, `style=`, `<style>`, `<a>`, `<img>`, media, thẻ XML lạ `<status>`/`<thinking>`, và **không** có hook extension ngoài nào khác móc thêm vào `DOMPurify`).
  - **Tầng 3 (`DOMPurify(RETURN_DOM_FRAGMENT: true)` + `replaceChildren(frag)`):** Cho mọi thẻ RPG có HTML/CSS/`class=`/`<status>`/media hoặc trình duyệt chưa có `setHTML()` — giữ `100%` 3 hook ST và giữ nguyên `messageFormatting()` trả về `string` cho extension bên thứ 3; vẫn reconcile lại an toàn ở `isFinal` khi có regex xuyên khối / `TH-render`.
- **W2.2 — `adoptedStyleSheets` phẳng tách trước khi gắn DOM (`1.4`, KHÔNG `@scope`):**
  - Tách & khử trùng khối `<style>` lặp **trước khi gắn vào DOM** rồi nạp vào `CSSStyleSheet` phẳng bọc `@layer st-mes-shared { ... }` (giữ độ ưu tiên thấp hơn `user.css` của người dùng; **tuyệt đối không bọc `@scope (.mes_text)`** theo số đo B6b).
  - Fallback tự động về `<style>` thường đối với CSS có `@import` hoặc trình duyệt không hỗ trợ `adoptedStyleSheets`.
- **W2.3 — Rút ruột DOM & ảnh RGBA ngoài màn hình + `LoAF` + `Element.moveBefore()` (`1.5`):**
  - Tự động rút ruột `.mes_text` và giải phóng bitmap ảnh lớn đối với tin cũ ngoài `25` tin gần nhất và cách viewport `> 2500 px` khi `domNodes > 12,000` hoặc bộ nhớ tab vượt ngưỡng (có công tắc bật/tắt trong `ST-SpeedBoost`, mặc định an toàn).
  - Khóa chiều cao bằng `box-sizing: border-box` + `contentVisibility: visible` + `getBoundingClientRect().height` để đảm bảo **`0 px` nhảy cuộn** (như B7b), giữ nguyên `100%` `chat[]` trong RAM và giữ vỏ `.mes[mesid]`, tự phục hồi khi cuộn lại gần (`rootMargin: '1800px 0px'`), khi sửa tin hoặc khi mở tìm kiếm.
  - Nâng cấp `extensions/ST-SpeedBoost/diagnostics-telemetry.js` từ `longtask` lên `LoAF` (`long-animation-frame`, chạy được cả PC lẫn Android Chrome 123+).
  - Chỉ dùng `Element.moveBefore()` khi dời `<iframe>` **đang sống** mà không làm reload (giữ tùy chọn dỡ `srcdoc` riêng cho mục tiêu giải phóng RAM `<iframe>` cũ).
- **W2.4 — Rust → WASM Flat CSR Aho-Corasick + `SIMD128` (`Uint8Array`) + `wasm-opt` + `compileStreaming` (`1.8`):**
  - Sau pha `build()` trong `rust/st-lagfix-core/src/aho_corasick.rs`, nén toàn bộ `Vec<(u16, u32)>` thành bảng cạnh phẳng Flat CSR liền kề trong RAM để tối ưu L1 CPU cache.
  - Bật `-C target-feature=+simd128` cho đường băm nhị phân `XXH3` `Uint8Array` (giữ JS fallback cho chuỗi JS) và chạy `wasm-opt -Oz` trên CI (`< 45 KB`, `0 imports`).
  - Đổi `templates/st-v12-wasm-bridge.js` sang `WebAssembly.compileStreaming` kèm phép thử 16-byte kiểm tra SIMD128 lúc chạy (máy quá cũ tự lùi êm về JS fallback).

---

## 4. Ngoài Phạm Vi `v13.0.0` (Đã Chủ Động Loại Hoặc Dời Prototype Riêng)

- **Đã loại thẳng tay:** WebGPU Compute Shaders, `SharedArrayBuffer` (COOP/COEP phá thẻ RPG/CDN), viết lại `JSON.parse`/`JSON.stringify` hoặc băm chuỗi JS bằng WASM, ép chuyển sang Bun trên Android, nén Zstd/Gzip trên `127.0.0.1` loopback, thay toàn cục `DOMPurify` bằng `Element.setHTML()`, mở rộng `103 Early Hints` trên HTTP/1.1, dùng `PressureObserver` làm cảm biến chính trên Android, bọc `@scope (.mes_text)` quanh CSS dedupe.
- **Để sau (chỉ thử prototype nếu cần):** Markdown 1-pass riêng cho streaming (`2.1`), `OPFS` / Tail-First Hydration (`2.3`), `wasm:js-string` builtins (`2.4`), Rust `regex-automata` DFA chống ReDoS (`2.5`). *(Riêng `Element.setHTML()` cho nhánh Markdown sạch đã được **đưa thẳng vào `W2.1`** sau khi Chrome `159` & Edge `159` đều hỗ trợ và đo thắng **`9.0×`**!)*

---

## 5. Ngưỡng Nghiệm Thu & Luật Giữ/Bỏ

- Từng mục phải **thắng rõ ràng** số đo gốc `v12.5.0` ở mục 1 trên bài đo tương ứng (cấm giữ code không nhanh hơn hoặc làm tụt số đo).
- `npm run lint` = `0` errors, `npm run typecheck` = `0` errors, `tests/contracts-parity.test.mjs` PASS, `npm test` (`--ci-env`) = `100%` PASS (`0` fail, `0` skip).
- Ma trận tương thích SillyTavern `1.18.0`, `1.19.1`, `1.20.1` (LF & CRLF) + smoke test Android/Termux + Bug Hunter live Edge/Chrome PASS.
- Đóng gói thử `scripts/pack-release-zip.py`: không lọt `types/` hay `jsconfig.json`, SHA-256 prompt gửi LLM trùng `100%`, quét riêng tư `0` kết quả khớp.

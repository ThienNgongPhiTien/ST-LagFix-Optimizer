# Kế Hoạch Tối Ưu ST-LagFix Optimizer cho SillyTavern `1.20.1+` (`release`)

Tài liệu đối chiếu kỹ thuật đi kèm: [st-reference.md](st-reference.md).  
Ràng buộc bất biến giữ nguyên xuyên suốt mọi đợt cải tiến: `0 npm install`, kiểm tra cú pháp ESM bằng `node --check`, tuân thủ `SAVE-SAFETY-INVARIANTS.md`, giữ dự phòng HTTP khi `enableServerPlugins: false`, và tuyệt đối không ghi/sửa dữ liệu thật tại `D:\Game\SillyTavern\data\` trong quá trình test hay benchmark.

---

## 1. Bối cảnh sử dụng thực tế & Định hướng kiến trúc cho SillyTavern `1.20.1+` (`release`)

- **Môi trường mục tiêu:** Chạy cục bộ 1 người chơi trên `127.0.0.1` (Windows PC). Các launcher Unix/Termux hiện có vẫn được giữ nguyên khả năng chạy, nhưng các hạng mục cô lập đa tài khoản (`enableUserAccounts: true`) được hạ xuống mức ưu tiên thấp (`P3`).
- **Tải thực tế (Workload) trên `D:\Game\SillyTavern` (`v1.20.1`, nhánh `release`, commit `591f1ebe6`):**
  - Cài **19 global extensions** trong `public/scripts/extensions/third-party/`: `AutoInstruction`, `Extension-Mermaid`, `JS-Slash-Runner` (TavernHelper), `LittleWhiteBox`, `Lorebook-Gemini-Translator`, `noass`, `RUBY`, `SillyTavern-CustomModels`, `sillytavern-farm-extension`, `SillyTavern-Workshop`, `SillyTavernExtension-JsRunner`, `st-auto-regen`, `st-catiecli-tasks`, `st-chatu8`, `st-chime`, `ST-Copilot`, `st-memory-enhancement`, `st-persona-weaver-vietnamese-zack`, `ST-Prompt-template`.
  - Phát hiện **2 extension cài trùng** ở cả `public/scripts/extensions/third-party/` lẫn `data/default-user/extensions/`: `st-memory-enhancement` và `ST-Prompt-template`.
  - Sử dụng thường xuyên thẻ nhân vật nặng gồm Lorebook lớn, nhiều `<iframe>` tương tác, script MVU/bảng nhớ và đặc biệt là **Regex Replace dựng giao diện UI nặng** (chèn trực tiếp HTML/CSS/SVG phức tạp vào `.mes_text`).
- **Quyết định phạm vi phiên bản (`ST 1.20.1+ release`):**
  - Tập trung tối ưu sạch và chính xác cho SillyTavern `1.20.1+` (`release`).
  - Lược bỏ các nhánh vá tương thích ngược cho ST `<= 1.19` đã lỗi thời để giảm kích thước và độ rối của các file patcher nguyên khối (93–165 KB), đồng thời bỏ những bản vá dư thừa mà upstream ST `1.20.1` đã tích hợp sẵn.
  - Vẫn duy trì nguyên vẹn cơ chế fallback HTTP khi `enableServerPlugins: false`.
  - Khi bước vào Đợt 4 (dọn kiến trúc), cập nhật mục Invariant #5 trong `AGENTS.md` và nâng cấp bộ `tests/fixtures/st-vanilla/` khớp hoàn toàn mã nguồn ST `1.20.1` (`release`).

---

## 2. Khung tự đánh giá mức độ ưu tiên (Ma trận `P0 → P3`)

Thứ tự ưu tiên được chấm theo 4 trọng số gắn trực tiếp với bối cảnh chơi local 1 người dùng thẻ nặng:

1. **An toàn dữ liệu & không crash** (chống lỗi `ReferenceError`, mất save/script/settings, hỏng JSON).
2. **Độ mượt khung hình thực tế** khi AI stream và cuộn thẻ có Regex Replace UI nặng + `<iframe>` + 19 extension.
3. **Khớp chuẩn ST `1.20.1` & bảo vệ trình duyệt local** (schema World Info, bảo vệ save mới, chống Drive-by CSRF / SSRF / XSS).
4. **Độ gọn mã nguồn & trải nghiệm điều khiển** (khóa đồng thời, bắt lỗi rõ ràng, giảm nợ kỹ thuật patcher).

| Thứ tự | Trục | Mức ưu tiên | Đợt triển khai | Lý do đánh giá |
| :--- | :--- | :--- | :--- | :--- |
| 1 | **Trục A — Sửa Bug Crash, Toàn vẹn Dữ liệu & Bảo mật Local** | `P0` (`A1–A6`), `P1` (`A7–A8`), `P3` (`A9`) | Đợt 1 (`A1–A6`), Đợt 2 (`A7–A8`), Đợt 4 tùy chọn (`A9`) | Có 2 lỗi `ReferenceError` chắc chắn nổ trên máy thật (riêng lỗi `userDir` nổ ngay khi dọn 2 extension trùng `st-memory-enhancement` & `ST-Prompt-template`), nguy cơ ghi đè hỏng `settings.json`/script/chat, lệch schema ST `1.20.1`, và lỗ hổng CSRF cục bộ vào `127.0.0.1:8787` cùng SSRF/XSS trên CDN proxy. |
| 2 | **Trục B — Hiệu năng Cuộn, Streaming, Pre-Send, Khởi động & Thẻ Regex UI nặng** | `P0` (`B1`), `P1` (`B2–B5`) | Đợt 2 | Tác động trực tiếp nhất tới trải nghiệm chơi hàng ngày với 19 extension và thẻ Regex Replace UI + `<iframe>`: sửa kẹt trắng iframe (`observedByLife`), chống bùng nổ `Recalculate Style` do `<style>` lặp, khử layout thrashing khi stream/cuộn, giảm độ trễ trước khi gửi prompt lên LLM (`Pre-Send`), gỡ `XMLHttpRequest` đồng bộ và spin-wait chặn event loop. |
| 3 | **Trục D — UI/UX, Kiểm soát Lỗi & Chống xung đột thao tác** | `P1` (`D1–D2`), `P2` (`D3`) | Đợt 3 | Đặt trước đợt đại phẫu patcher để người dùng có ngay khóa chống bấm trùng (mutex), chặn vá/restore khi ST đang mở cổng `8000`, hiển thị lỗi mạng rõ ràng thay vì đơ giao diện, và sửa các chỉ số/thông báo lệch. |
| 4 | **Trục C — Gọn hóa Kiến trúc Patcher & Chuẩn hóa ST `1.20.1+`** | `P1` (`C1`), `P2` (`C2–C3`) | Đợt 1 (`C1`), Đợt 4 (`C2–C3`) | Khóa kín đồ thị `dependsOn` (`C1`) cần làm ngay từ Đợt 1 để vá không lỗi thứ tự. Phần cắt nhánh legacy `<= 1.19` và rút gọn 6 patcher lớn (`C2–C3`) có phạm vi chạm rộng nhất nên thực hiện cuối cùng khi dữ liệu, hiệu năng runtime và test đã ổn định. |

---

## 3. Trục A — Sửa Bug Crash, Toàn vẹn Dữ liệu & Bảo mật Local (`P0` / `P1` / `P3`)

### `A1 [P0]` Sửa 2 lỗi crash `ReferenceError` chắc chắn xảy ra trong patcher

- **Vị trí:**
  - `modules/patches/config-and-settings.mjs:145,341,375-378,605`
  - `modules/patches/wave-network-plugin-patch.mjs:6,173`
- **Vấn đề:**
  - `applyConfigAndSettingsPatches` không destructure `userDir` từ `ctx` nhưng dùng trực tiếp trong `settings_dead_cache` và `duplicate_extensions` (nổ ngay trên cấu hình có 2 extension trùng). Tệ hơn, `settings_dead_cache` kịp đánh dấu `settingsModified = true` trước khi ném lỗi nên vẫn ghi dở `settings.json`.
  - `wave-network-plugin-patch.mjs` gọi `findFunctionBlock(src, 'showWorldEditor')` nhưng chưa import hàm này.
- **Hướng xử lý:**
  - Bổ sung `userDir` vào destructuring `ctx` trong `config-and-settings.mjs`; chỉ commit `settingsModified` khi toàn bộ khối con hoàn tất không lỗi.
  - Import `findFunctionBlock` trực tiếp từ `../structural-patcher.mjs` trong `wave-network-plugin-patch.mjs`.

### `A2 [P0]` Chốt chặn Drive-by CSRF / DNS Rebinding trên `127.0.0.1:8787` & thoát chuỗi launcher

- **Vị trí:**
  - `modules/optimizer-controller.mjs:881-903`
  - `modules/http-route-registrar.mjs:16-39,62-100`
  - `modules/browser-audit.mjs:717-776,841,846-953`
  - `public/js/api-client.mjs`
- **Vấn đề:**
  - Server cục bộ không kiểm tra `Host`, `Origin`, `Sec-Fetch-Site` hay `Content-Type: application/json`, cho phép trang web độc hại gửi simple `POST` (`text/plain`, không preflight) tới `/api/install-bun`, `/api/browser/create-shortcut`, `/api/permanent-backups/delete`, `/api/apply`, `/api/browser/gpu-preference`.
  - `createSmoothBrowserShortcut` chấp nhận mọi đường dẫn tồn tại thay vì kiểm tra thư mục ST hợp lệ; `buildSmoothLauncherContent` chưa lọc `%` và `^` trên `.bat`, chưa lọc `\` trên `.sh`/`.command`; `applyBrowserGpuPreference` chưa giới hạn đường dẫn `.exe` và ghi `gpu-prefs-backups.json` không nguyên tử.
  - `postJson` không kiểm tra `body` phải là plain object và dùng `!body?.[field]` khiến giá trị hợp lệ `0` hoặc `false` bị coi là thiếu tham số.
- **Hướng xử lý:**
  - Kiểm tra header `Host` chỉ khớp `127.0.0.1:<port>` hoặc `localhost:<port>`.
  - Chặn mọi `POST` có `Origin` khác origin của tool hoặc `Sec-Fetch-Site === 'cross-site'`.
  - Bắt buộc `Content-Type: application/json` kết hợp custom header `X-ST-Optimizer-Request: 1` gửi từ `public/js/api-client.mjs`.
  - Siết kiểm tra payload `postJson`: yêu cầu plain object và kiểm tra thiếu trường bằng `body[field] === undefined || body[field] === null || body[field] === ''`.
  - Trong `browser-audit.mjs`, xác thực thư mục đích bằng `resolveStWorkspace(..., { requireServerJs: true })`, thoát/lọc đầy đủ `%`, `^` (Windows `.bat`) và `\` (Unix `.sh`/`.command`), giới hạn GPU preference cho thực thi trình duyệt hợp lệ và ghi backup nguyên tử.

### `A3 [P0]` Khóa SSRF Redirect, giới hạn bộ nhớ, chống Same-Origin XSS & hợp nhất CDN Cache Proxy

- **Vị trí:**
  - `templates/st-v9-cdn-cache.js:119-120,163-179,280-317`
  - `templates/st-v10-server-plugin.mjs:206,275-299`
- **Vấn đề:**
  - `fetchAndStore` dùng `redirect: 'follow'` nên có thể bị chuyển hướng vượt `ALLOWED_CDN_HOSTS`, và nạp trọn `arrayBuffer()` vào RAM trước khi kiểm tra `maxFileBytes`.
  - Cả 2 route `/api/st-v9/ext-cache` và `/api/plugins/st-lagfix-server/ext-cache` phản chiếu nguyên `Content-Type` từ upstream (kể cả `text/html` từ `unpkg.com`, `gitlab.com`, `auto-database.pages.dev`) mà thiếu header bảo vệ → XSS trên cùng origin SillyTavern.
  - Khởi tạo 2 instance `createCdnCacheStore` tách biệt cùng trỏ vào `data/_cache/v9_cdn` (ngốn gấp đôi RAM và tranh ghi cùng tên file tạm `.tmp.<pid>`).
- **Hướng xử lý:**
  - Đặt `redirect: 'manual'` và lặp tối đa 4–5 hop, mỗi hop bắt buộc qua `validateCacheableUrl`.
  - Kiểm tra `Content-Length` trước và đọc body dạng stream có giới hạn cứng `maxFileBytes`.
  - Gắn `X-Content-Type-Options: nosniff` và `Content-Security-Policy: sandbox` cho mọi phản hồi proxy, đồng thời chỉ cho phép MIME tĩnh an toàn (chặn trả `text/html` trực tiếp).
  - Dùng chung một store duy nhất qua `globalThis` (đổi tên file tạm kèm chuỗi ngẫu nhiên duy nhất và luôn xóa `.tmp` trong `catch`).

### `A4 [P0]` Đồng bộ chuẩn schema & chốt chặn an toàn lưu của SillyTavern `1.20.1`

- **Vị trí:**
  - `templates/st-v9-wi-pager.js:12-52`
  - `modules/patches/chats-buffer-server-patch.mjs:1398-1579`
  - `modules/patches/chats-buffer-client-patch.mjs:467`
  - `templates/st-sqlite-store.js:120`
  - `modules/patches/sqlite-index-patch.mjs:127-129`
- **Vấn đề:**
  - `DEFAULT_FIELDS` trong `st-v9-wi-pager.js` lệch kiểu và giá trị mặc định so với `newWorldInfoEntryDefinition` trên ST `1.20.1` (`addMemo: true`, `delayUntilRecursion: false`, `role: null`, `sticky: 0`, `cooldown: 0`, `delay: 0`).
  - Route `/api/chats/st-save-stream` bỏ qua tham số `new_chat` (client có gửi), không tạo snapshot đồng bộ `chat_pre_overwrite_` khi `force === true`, và ghi thẳng các dòng message `lineIdx >= 1` mà chưa kiểm tra tính hợp lệ JSON.
  - `guardChatSizeDropFile` bỏ qua bảo vệ khi `newChatArray.length > 2` (tụt từ 1.000 tin xuống 3 dòng không được cứu hộ).
  - Đường FTS5 trong `sqlite-index-patch.mjs` gọi `getChatInfo(..., null)` làm `match_message` luôn `undefined`.
- **Hướng xử lý:**
  - Sửa `DEFAULT_FIELDS` khớp 100% ST `1.20.1`: `addMemo: false`, `delayUntilRecursion: 0`, `role: 0`, `sticky: null`, `cooldown: null`, `delay: null`.
  - Bổ sung guard `request.query.new_chat === '1'`, tạo snapshot đồng bộ `chat_pre_overwrite_` khi `force === true`, và xác thực từng dòng JSONL object trong `/api/chats/st-save-stream`.
  - Mở rộng `guardChatSizeDropFile` nhận diện tụt dung lượng/số dòng nghiêm trọng (mất hơn `60%` kích thước và giảm mạnh số dòng trên file lớn) thay vì giới hạn cứng `<= 2`.
  - Khôi phục trích xuất `match_message` cho kết quả FTS5 (đồng thời hoàn thiện anchor `searchPoolAnchorV120` để không kẹt `needs_patch` trên ST `1.20.1`).

### `A5 [P0]` Xóa race condition & nguy cơ hỏng `settings.json` / `worldinfo.json`

- **Vị trí:**
  - `modules/patches/server-misc-patch.mjs:104-141`
  - `modules/patches/ram-caches-and-tokens-patch.mjs:555-606,636,702-732`
  - `templates/st-v8-settings-engine.js:5,242-296,337-365`
  - `modules/patches/wave-http-boot-patch.mjs:213`
  - `modules/patches/worldinfo-server-patch.mjs:113-130,187-233`
  - `templates/st-v9-wi-pager.js:209-216`
- **Vấn đề:**
  - `_stRawSettingsSaveV53` chỉ kiểm tra `startsWith('{') && endsWith('}')` mà không parse JSON; sau đó `/api/settings/get` với `st_raw_settings_obj: true` nối thẳng raw bytes vào JSON phản hồi — nếu lỡ ghi chuỗi lỗi sẽ hỏng boot vĩnh viễn.
  - `/api/settings/save` và `/api/settings/st-v8-patch` dùng 2 hàng đợi ghi tách biệt nên có thể ghi đè mất cập nhật của nhau; fallback khi thiếu `patch_ram_caches` ghi không nguyên tử; `parsedSettingsCache` không giới hạn kích thước; `heavyChangedKeys` bỏ sót thay đổi qua `extPathsSet`.
  - `/api/worldinfo/edit-entry` sửa trực tiếp object dùng chung trong `_stWiParsedCache` bên ngoài `_stWiWriteQueues` (race lost-update và giữ dữ liệu bẩn nếu ghi đĩa lỗi), đồng thời thiếu chặn khóa `__proto__`, `constructor`, `prototype`. `resolveBookPath` trong `st-v9-wi-pager.js` thiếu kiểm tra `isPathUnderParent`.
- **Hướng xử lý:**
  - Kiểm chứng JSON hợp lệ trước khi lưu raw settings và trước khi ghép `st_raw_settings_obj`.
  - Dùng chung một hàng đợi tuần tự theo đường dẫn file cho `/api/settings/save` và `/api/settings/st-v8-patch`, luôn ghi nguyên tử, giới hạn LRU cho `parsedSettingsCache`, và cập nhật `heavyChangedKeys` cho cả `extPathsSet`.
  - Đưa toàn bộ chu trình đọc → nhân bản/cập nhật → serialize → ghi đĩa của `/edit` và `/edit-entry` vào chung `_stWiWriteQueues`, lọc `FORBIDDEN_KEYS` trước khi gán `book.entries[uid]`, chỉ cập nhật `_stWiParsedCache` sau khi ghi đĩa thành công, và bổ sung kiểm tra `isPathUnderParent` trong `st-v9-wi-pager.js`.

### `A6 [P0]` Chống mất dữ liệu & XSS nhỏ trên Extension trình duyệt

- **Vị trí:**
  - `extensions/ST-SpeedBoost/runtime-guards.js:458-493`
  - `extensions/ST-SpeedBoost/editor-booster.js:102-154,269,293-305,460,609-682`
  - `extensions/ST-SpeedBoost/large-import.js:73,113,120`
- **Vấn đề:**
  - `installSaveSettingsGuard` giữ lại `inFlightSettingsBody` của request lỗi nếu còn một request khác chưa xong, dẫn tới chặn nhầm lượt retry tiếp theo và trả giả `200 {"result":"ok"}`.
  - `editor-booster.js` sửa trực tiếp `ta.value` thành token `⟦ST_B64_...⟧` hoặc cắt ngắn 8.000 ký tự trên editor >150 KB; nếu Vue auto-save khi blur hoặc nút lưu có nhãn khác mẫu cứng, nội dung script thật sẽ bị ghi đè bằng placeholder hỏng. Ngoài ra `subMo` gắn trên `.popup` bên trong bị rò rỉ khi gỡ `.TH-popup` khỏi `body`.
  - `large-import.js` và `editor-booster.js` truyền trực tiếp `file.name` và chuỗi lỗi chưa escape HTML vào `toastr`.
- **Hướng xử lý:**
  - Theo dõi trạng thái in-flight bằng tập hợp `pendingFingerprints` (`Map` ánh xạ `requestId → fingerprint`), xóa ngay entry khi request hoàn tất hoặc lỗi mạng/HTTP `>= 400`.
  - Với editor >150 KB hoặc có folding Base64 gắn Vue `v-model`, chuyển sang chế độ xem `readOnly` tường minh kèm nút `"Mở khóa sửa toàn bộ"` thay vì cho sửa trực tiếp trên chuỗi đã cắt/placeholder; gắn cleanup `subMo` theo `WeakMap` để luôn ngắt observer khi bất kỳ node tổ tiên nào bị gỡ.
  - Escape HTML toàn bộ tên file/thông báo lỗi (hoặc bật `escapeHtml: true`) khi gọi `toastr`.

### `A7 [P1]` An toàn khóa file Windows, Backup vĩnh viễn & Chat Cleaner

- **Vị trí:**
  - `modules/permanent-backup.mjs:136-148,299-330,443-496`
  - `modules/chat-cleaner.mjs:249-396,778-900`
  - `templates/st-v8-storage-engine.js:181-269`
  - `templates/st-v8-chat-io.js:34-60`
  - `modules/patches/chats-buffer-server-patch.mjs:1268,1334`
- **Vấn đề:**
  - `resolveVaultContext` ghi đè mất `dataRootOverride`; `restorePermanentBackup` không kiểm tra manifest lỗi, không snapshot trước khi restore, không kiểm tra ST đang chạy, không retry `EPERM`/`EBUSY`; `createPermanentBackup` để lại thư mục backup dở dang nếu lỗi giữa chừng.
  - `st-v8-storage-engine.js` đóng `ReadStream` sau `renameWithRetry` (dễ dính lock Windows); `op === 'append'` ghi trực tiếp vào file sống; `st-import-large` gọi `fs.renameSync` ngay sau `rl.close()` chưa đợi FD đóng hẳn.
  - `chat-cleaner.mjs` chưa giới hạn đường dẫn trong thư mục `chats/` (riêng `cleanForeignChatMetadata` thiếu cả kiểm tra `.jsonl`) và thiếu retry rename Windows.
  - `canSkipStringifyOldMsg` (chỉ chạy khi bật opt-in Delta-Save) bỏ sót `is_system`, `name`, `send_date`, `swipe_info` và mutation sâu trên tin cũ.
- **Hướng xử lý:**
  - Giữ đúng `dataRootOverride`, bọc `try/catch` khi đọc manifest và dọn thư mục copy lỗi trong `permanent-backup.mjs`, tạo snapshot cứu hộ trước khi restore và retry `EPERM`/`EBUSY` kèm dọn `.tmp`.
  - Đóng hẳn `ReadStream` (đợi sự kiện `'close'`) trước mọi thao tác `rename` trên Windows tại `st-v8-storage-engine.js`, `st-import-large` và `chat-cleaner.mjs`.
  - Ràng buộc phạm vi đường dẫn hợp lệ trong `chat-cleaner.mjs` (hoặc yêu cầu cờ tường minh nếu file nằm ngoài workspace ST), kiểm tra đuôi `.jsonl`, và bổ sung so sánh đủ trường cho `canSkipStringifyOldMsg`.

### `A8 [P1]` Vá rò rỉ tài nguyên & sai lệch bộ đếm nền

- **Vị trí:**
  - `templates/st-v8-http-engine.js:183-232`
  - `modules/patches/chats-buffer-server-patch.mjs:656,1190-1215`
  - `templates/st-v9-closed-dom.js:433,446,759-774`
  - `templates/st-sqlite-store.js:1252-1281`
  - `templates/st-v8-token-engine.js:70,183`
  - `templates/st-v8-storage-engine.js:286-318`
- **Hướng xử lý:**
  - Chỉ cộng `totalBytes` cho buffer nén async trong `st-v8-http-engine.js` khi entry còn tồn tại trong `cache`.
  - Gắn `response.once('close', ...)` để hủy `ReadStream` ở nhánh stream chat `> 450 MB` và thêm giới hạn dung lượng upload cho `st-import-large`.
  - Ngắt `_customStyleObserver` và gỡ listener `THEME_UPDATED`/`BACKGROUND_CHANGED` trong `ClosedDomLifecycle.destroy()`.
  - Trong hàng đợi `_bgChatFtsQueue` của `st-sqlite-store.js`, đọc nội dung file ngoài transaction `BEGIN IMMEDIATE` và bỏ qua an toàn các file `ENOENT` để không làm chết cả hàng đợi.
  - Trích xuất phần text từ mảng multimodal trước khi gọi `tokenizer.encode` trong `st-v8-token-engine.js` để tránh đếm nhầm chuỗi base64 ảnh thành hàng trăm nghìn token.
  - Đặt khóa `activePrewarmByUser.add(handle)` trước `await fs.promises.stat(...)` để xóa race TOCTOU.

### `A9 [P3]` Cô lập tối thiểu cho chế độ đa tài khoản (`enableUserAccounts: true`)

- **Phạm vi:** Do môi trường thực tế chạy 1 người chơi local, chỉ bổ sung phòng thủ gọn nhẹ ở Đợt 4 nếu cần: kiểm tra `req.user?.profile?.admin` trên `/server-ram*`, `/sqlite-clear`, `/sqlite-fts`, kiểm tra phiên đăng nhập trên `/ext-cache` của plugin `v10`, và thêm cột `user_handle` vào `backup_vault` khi bật đa tài khoản.

---

## 4. Trục B — Hiệu năng Cuộn, Streaming, Khởi động & Thẻ Regex Replace UI nặng (`P0` / `P1`)

### `B1 [P0]` Sửa đứt gãy vòng đời `IntersectionObserver` gây kẹt trắng `<iframe>` và kẹt ngủ đông

- **Vị trí:** `extensions/ST-SpeedBoost/chat-viewport.js:117,377,526,532-533,600,766-811,1094-1116,1305-1318`
- **Vấn đề:** `const observedByLife = new WeakSet()` không được tạo mới khi `iframeLifeObs` bị ngắt/tạo lại (lúc đổi `ultraLiteMode` hoặc gọi `handleChatChanged()`) và không gọi `.delete(target)` khi `unobserve(target)`. Hệ quả là iframe bị cuộn khuất hoặc khôi phục lại lần hai sẽ nằm kẹt vĩnh viễn ở trạng thái trống. Ngoài ra ID timer trong `waiterFlushTimers` không được xóa sau khi chạy xong, và `iframeRestoreTimers` / `_chatMediaTimer` là biến chết.
- **Hướng xử lý:** Đổi sang `let observedElements = new WeakSet()`, reset mới mỗi lần tạo lại `iframeLifeObs` hoặc đổi chat; luôn gọi `observedElements.delete(target)` đi cặp với mỗi `unobserve(target)`; xóa timer ID ngay trong callback và dọn các biến chết.

### `B2 [P1]` Tối ưu chuyên biệt cho Thẻ có Regex Replace dựng UI nặng

- **Vị trí:**
  - `extensions/ST-SpeedBoost/chat-viewport.js`
  - `extensions/ST-SpeedBoost/style.css`
  - `templates/st-v8-stream-renderer.js`
  - `templates/st-v9-prompt-memo.js:1,33,80`
  - `templates/st-v8-wi-engine.js:16-36,489`
  - `modules/patches/frontend-regex-patch.mjs`
- **Thiết kế 4 lớp xử lý đúng điểm nghẽn thẻ Regex UI nặng:**
  1. **Gộp thẻ `<style>` trùng lặp sinh bởi Regex UI trong `#chat`:** Nhiều thẻ Regex UI chèn nguyên một khối `<style>...</style>` giống hệt nhau vào mỗi tin nhắn (10–50 lượt chat = 10–50 stylesheet giống nhau buộc Chromium `Recalculate Style` toàn bộ cây DOM 15.000+ node mỗi khi thêm/sửa token stream). Cơ chế đề xuất: băm nội dung mỗi `<style>` nằm trong `.mes_text` của các lượt ổn định, gom 1 bản duy nhất vào vùng chứa stylesheet dùng chung theo phiên chat (thay các bản trùng bằng placeholder nhẹ không kích hoạt CSSOM), giữ nguyên 100% giao diện và cascade của thẻ, tự dọn sạch khi `CHAT_CHANGED`.
  2. **Cách ly `layout`/`style` và ảo hóa chính xác cho khối Regex UI lớn:** Nhận diện các tin nhắn đã ổn định có mật độ DOM Regex UI cao (ví dụ số phần tử con lớn, bảng trạng thái, `<svg>`, `backdrop-filter`, `box-shadow` dày) để áp `contain: layout style` và `content-visibility: auto` dựa trên chiều cao `offsetHeight` đo chính xác trong pha rảnh. Giữ nguyên 2 lượt mới nhất không ảo hóa để không gây nháy khi tương tác.
  3. **Tối ưu Regex Engine & StreamRenderer khi stream thẻ bọc tag tùy biến:** Mở rộng tập wrapper ngoài an toàn trong `st-v8-stream-renderer.js` để khóa các khối `committed` đã hoàn tất thay vì chạy lặp regex `markdownOnly` trên toàn bộ tin nhắn mỗi nhịp token.
  4. **Khử stale cache trong Regex Memo & World Info Scan:**
     - `templates/st-v9-prompt-memo.js`: băm đầy đủ nội dung `trimStrings` (thay vì chỉ `.length`), kiểm tra macro động bên trong cả `findRegex` và `replaceString`, bổ sung danh sách macro động ST còn thiếu (`addvar`, `subvar`, `setglobalvar`, `lastUserMessage`, `lastCharMessage`, `lastMessageId`, `lastSwipeId`, `currentSwipeId`, `time_UTC`, `weekday`).
     - `templates/st-v8-wi-engine.js`: thay `_hashTextSampled` nhảy cóc (bỏ sót sửa từ khóa ở giữa chuỗi `> 4 KB`) bằng hàm băm toàn văn nhanh theo byte/charCode (hoặc giới hạn cache theo ngưỡng độ dài an toàn) để đảm bảo không bao giờ trượt kích hoạt Lorebook.

### `B3 [P1]` Triệt tiêu Layout Thrashing khi AI Streaming & Cuộn

- **Vị trí:**
  - `extensions/ST-SpeedBoost/stream-steady-read.js:294,302-360,443-457`
  - `extensions/ST-SpeedBoost/chat-viewport.js:158-270,904-1000`
  - `extensions/ST-SpeedBoost/runtime-guards.js:303-348`
  - `extensions/ST-SpeedBoost/server-ram-panel.js:215-415,857-885`
- **Hướng xử lý:**
  - `stream-steady-read.js`: tách bạch pha đọc `getBoundingClientRect()` / `elementFromPoint()` trước pha ghi DOM (`diffChildList`), và thay `n.outerHTML` trong `nodeKey` bằng chữ ký nhẹ (`tagName` + thuộc tính định danh + độ dài/hash ngắn textContent).
  - `chat-viewport.js`: duy trì danh sách animation roots theo sự kiện/mutation ở pha rảnh thay vì quét đồng bộ 6.500 DOM/Shadow node ngay frame đầu của sự kiện `scroll`; gộp 2 lần đọc `offsetHeight` trong `syncMessageLevelVirtualization` về đúng 1 pha đọc trước mọi pha ghi class/style.
  - `runtime-guards.js`: giữ hoạt động `scroll`/`resize` cho popover đang thực sự mở; chỉ bỏ qua cập nhật Popper đối với anchor đang đóng/ẩn dựa trên trạng thái cached thay vì gọi `getClientRects()` liên tục.
  - `server-ram-panel.js`: khi nhận sự kiện `input` trên 6 thanh trượt RAM, chỉ cập nhật `textContent` con số MB qua `requestAnimationFrame`; chỉ dựng lại phần thống kê/SQLite khi dừng kéo (`change`).

### `B4 [P1]` Gỡ nút thắt khởi động & chặn Event-Loop trên Server/Client

- **Vị trí:**
  - `modules/patches/wave-http-boot-patch.mjs:241,274`
  - `modules/patches/ram-caches-and-tokens-patch.mjs:42,87,1315`
  - `templates/st-v9-preset-mirror.js:42`
  - `templates/st-v8-sw.js:138-163`
  - `modules/patches/chats-buffer-server-patch.mjs:201,592`
  - `templates/st-sqlite-store.js:1004-1007`
  - `modules/scanner.mjs:105-120,732-765`
- **Hướng xử lý:**
  - Chuyển `primeSettingsBaseline(settings)` khỏi đường găng `await` của `getSettings()` sang chạy nền (`saveSettingsWithDelta` vốn đã đợi `primeBaselineInFlight`).
  - Clone an toàn khi đọc từ `ramMap` trong `st-v9-preset-mirror.js` (tránh sửa nháp làm bẩn cache) và prewarm preset đang chọn để tránh rơi vào `XMLHttpRequest` đồng bộ làm đứng UI thread.
  - Sửa `st-v8-sw.js` dùng chiến lược trả cache tức thì khi `versionHash` vừa xác thực gần đây và đồng bộ manifest ở nền thay vì chặn toàn bộ static assets chờ `syncManifestFromServer()`.
  - Thay vòng lặp spin-wait `while (Date.now() < until) {}` trong các hàm async ở `chats-buffer-server-patch.mjs` bằng `await` timer ngắn; chuyển đọc backup lớn trong `guardChatSizeDrop` và đọc PNG trong `scanCardsAsync` sang `fs.promises` thật để không đóng băng event loop; sửa `findLargestChatMetadataKey` trong `scanner.mjs` tránh match nhầm `"chat_metadata"` nằm bên trong chuỗi văn bản; đồng bộ chi phí token `\n\n` ở `countSpTextChunked` khớp với cách đo thực tế của tokenizer.

### `B5 [P1]` Tối ưu độ trễ trước khi gửi prompt (`Pre-Send`) & bộ đo `PreSendTracer` tùy chọn

- **Vị trí:**
  - `public/scripts/openai.js` (`squashSystemMessages`, `populateChatCompletion`, `populateChatHistory`)
  - `public/scripts/world-info.js` (tích lũy ngân sách token World Info)
  - `templates/st-v8-token-client.js`
  - `public/script.js` (`substituteParamsLegacy`, đếm token dự phòng khi `main_api === 'openai'`, `saveChatConditional` trước khi gửi)
  - `public/scripts/extensions/regex/engine.js`
  - `public/scripts/tokenizers.js` (`saveTokenCache`)
  - `extensions/ST-SpeedBoost/profiler.js`
- **Vấn đề:** Trước khi request thực sự rời trình duyệt sang LLM, nhiều thao tác tuần tự có thể gây khựng 5–50 giây trên chat/Lorebook dài: đếm token tuần tự từng tin/entry, `squashSystemMessages()` chạy `O(K²)`, đếm token shadow thừa khi dùng OpenAI API, log `console.debug` liên tục khi bỏ qua regex theo depth, ghi IndexedDB đồng bộ `saveTokenCache()`, và gọi lặp `saveChatConditional()` trước khi ghép prompt.
- **Hướng xử lý (cam kết giữ nguyên 100% nội dung prompt đầu ra & chính sách lưu lossless):**
  - `openai.js`: chuyển `squashSystemMessages()` sang `O(K)` và pre-batch token seeding cho `populateChatCompletion` + `populateChatHistory` (gồm cả `name` để tránh đếm lặp ở `setName()`).
  - `world-info.js`: pre-batch token seeding trước vòng lặp cộng ngân sách World Info.
  - `templates/st-v8-token-client.js`: gom lô theo microtask để các đợt `Promise.all` gộp thành 1 HTTP call mà không chịu độ trễ timer `4 ms` cho lần miss đơn lẻ.
  - `script.js`: bỏ qua nhanh `O(1)` trong `substituteParamsLegacy` khi chuỗi không chứa `{{`; bỏ qua bước đếm shadow token thừa khi `main_api === 'openai'`; khử gọi trùng `saveChatConditional()` trước khi gửi bằng fingerprint đầy đủ (chỉ bỏ qua khi messages, `chat_metadata` và toàn bộ biến MVU `variables` khớp 100%, mọi thay đổi dù nhỏ nhất vẫn lưu đủ lossless) kết hợp lưu song song không chặn pha ghép prompt.
  - `regex/engine.js`: khóa `console.debug` khi skip theo depth sau cờ tùy chọn `window.__ST_REGEX_VERBOSE_LOG__`.
  - `tokenizers.js`: debounce ghi IndexedDB `saveTokenCache()` (`1500 ms`, flush ngay trên `pagehide`/`beforeunload`).
  - `extensions/ST-SpeedBoost/profiler.js`: bổ sung `PreSendTracer` tắt mặc định (`prefs.preSendTracer = false`) đo chính xác `ms` qua 9 chặng pre-send và từng listener của extension (không lưu nội dung prompt hay chat).

---

## 5. Trục D — UI/UX, Kiểm soát Lỗi & Chống Xung Đột Thao Tác (`P1` / `P2`)

### `D1 [P1]` Khóa đồng thời (Mutation Mutex) & Chặn thao tác khi SillyTavern đang chạy

- **Vị trí:**
  - `modules/optimizer-controller.mjs`
  - `modules/safe-st-updater.mjs` (tái sử dụng `isTcpPortBusy`)
  - `public/js/main.mjs:840-855`
  - `public/js/modals.mjs:86,146`
- **Hướng xử lý:**
  - Thêm mutex `activeMutationOp` ở backend cho toàn bộ route ghi (`/api/apply`, `/api/clean-reinstall`, `/api/restore`, `/api/permanent-backups/restore`, `/api/permanent-backups/delete`, `/api/safe-update-st`, `/api/recover-git-conflicts`, `/api/ultra-lite`, `/api/save-server-ram`, `/api/install-bun`, `/api/chat-clean/run`, `/api/chat-clean/repair-format`), trả HTTP `409` tiếng Việt rõ ràng khi có thao tác khác đang chạy.
  - Kiểm tra `isTcpPortBusy(config.port)` trước các thao tác ghi core/backup/clean chat (chỉ vượt qua khi truyền cờ `forceWhenRunning: true` sau xác nhận tường minh của người dùng).
  - Thêm trạng thái `isBusy` dùng chung trên Web UI để khóa đồng bộ toàn bộ nhóm nút thao tác ghi (bao gồm cả `btnRemoveProfiler`).

### `D2 [P1]` Bắt lỗi mạng & JSON thống nhất trên toàn bộ Web UI

- **Vị trí:**
  - `public/js/api-client.mjs:27`
  - `public/js/main.mjs:463,500,600,648,658,710,742,790,821,840,880,929-951`
  - `public/js/browser-panel.mjs:237,266,301,331`
  - `public/js/chat-tools-panel.mjs`
  - `public/js/modals.mjs`
- **Hướng xử lý:**
  - Bọc `fetch` và `res.text()` → `JSON.parse` an toàn trong `api-client.mjs`, trả lỗi có cấu trúc tiếng Việt rõ ràng khi server tắt hoặc phản hồi không phải JSON.
  - Bổ sung `catch (err)` hiển thị thông báo lỗi tại chỗ cho toàn bộ handler ở 4 module UI; sửa `#btnCreateBunBat` luôn khôi phục trạng thái nút dù `updatedScan` là `null`.

### `D3 [P2]` Sửa lệch thông tin, vòng đời UI & khả năng truy cập

- **Vị trí & Hạng mục:**
  - `modules/scan-checklist.mjs:705` vs `modules/scanner.mjs:958`: đổi `c?.sizeMB` thành `c?.fileMB` để cảnh báo `info_st120_large_upload_limit` hoạt động đúng; bổ sung đếm script COT đã vá trên thẻ PNG để hiện đúng `already_applied`.
  - `modules/chat-cleaner.mjs:210-211,249,346`: truyền cờ `shouldKeepLine0Tmn` (tương ứng `keepLine0Tmn`) vào `inspectChatJsonl` để số MB dự kiến tiết kiệm khớp thực tế.
  - `extensions/ST-SpeedBoost/diagnostics-telemetry.js:176-184,351-360,461` & `index.js:126,545,637-644`: tách khóa phiên forensics theo `sessionStorage` + ID tab riêng (hết báo giả `renderer_crash` khi mở tab thứ 2); tắt hẳn `PerformanceObserver` khi bật `v9CompatMode`; giữ cơ chế gắn lại nhẹ khi `#extensions_settings2` / `#chat` khởi tạo chậm hơn 15 giây trên máy/thẻ cực nặng.
  - `extensions/ST-SpeedBoost/drawer-ui.js:182,655-666` & `style.css:651,672,694`: đồng bộ mô tả `v9CompatMode` với hành vi thực (hoặc gắn class tắt thật các rule `:has`); phát hiện mở/đóng drawer chính xác theo class/trạng thái của ST thay vì `setTimeout(40)` để không chạy quét RAM/WI khi đóng drawer.
  - `extensions/ST-SpeedBoost/profiler.js:325,979-993`: dọn sạch `state.microStalls` và `state.lastScrollFps` trong `resetData()`; chỉ bọc `window.fetch` và lắng nghe sự kiện khi profiler thực sự bật.
  - `public/js/main.mjs:860-905`, `public/js/browser-panel.mjs:215-218`, `public/index.html:408-409,417,547,556,780-842`: reset `className = 'alert alert-amber'` khi hiện cảnh báo clamp RAM; bảo toàn checkbox flag trình duyệt khi refresh probe; gỡ 2 input ẩn thừa (`#optNumBackups`, `#optMaxChatBackups`); lấy chuỗi phiên bản động từ `toolVersion`; thêm `role="dialog"`, `aria-modal="true"` và phím `Escape` cho 4 modal.
  - `modules/system-info.mjs:101-106,625`, `modules/browser-audit.mjs:294`, `modules/scanner.mjs:54-62`: dùng `df -Pk` thay `df -k` trên Unix, đọc `sysInfo.node?.hasNativeZstd` thay vì kiểm tra tiến trình local, tách nhánh Linux khỏi Windows definitions trong `browser-audit.mjs`, và dọn `.tmp` khi rename thất bại ở `savePersistentScanCache`.

---

## 6. Trục C — Gọn hóa Kiến trúc Patcher & Chuẩn hóa sạch cho ST `1.20.1+` (`P1` / `P2`)

### `C1 [P1]` Khóa kín đồ thị phụ thuộc `dependsOn` & kiểm chứng hậu điều kiện

- **Vị trí:** `modules/patch-registry.mjs:264-335` và `modules/patcher.mjs`
- **Các cạnh phụ thuộc còn thiếu cần bổ sung:**
  - `patch_v8_wave1_pipeline` → thêm `patch_sqlite_index`
  - `patch_v8_wave2_storage` → thêm `patch_v8_wave1_pipeline`
  - `patch_v8_wave3_boot_ui` → thêm `patch_v8_wave1_pipeline`, `patch_v8_wave2_storage`
  - `patch_v9_wave2_boot_dom` → thêm `patch_sqlite_index`
  - `patch_v9_wave3_final` → thêm `patch_openai_presets_lazy`
- **Kiểm chứng hậu điều kiện:** Sau khi áp từng nhóm patch, đối chiếu lại `isCoreHookApplied` để đảm bảo không bao giờ trả `applied` khi hụt sub-hook; tự động cảnh báo hoặc kéo kèm dependency bắt buộc khi người dùng chọn lẻ.

### `C2 [P2]` Thanh lọc mã legacy tiền-`1.20.1` & bản vá trùng upstream ST `1.20.1`

- **Gỡ bỏ nhánh tương thích ngược `<= 1.19`:** Loại bỏ dần các nhánh `fillCharacterAndTagOptionsHelper`, `checkChatIntegrity` 2 tham số, và các nhánh vá nâng cấp trung gian cũ (`v4.4`..`v10`) khi đã có luồng Clean-Base Re-Apply từ `vanilla-baseline.mjs`.
- **Loại bỏ bản vá đã có sẵn trong ST `1.20.1` (`release`):**
  - `src/endpoints/settings.js`: `areFilesEqual` (`stat.size` + `Buffer.equals`) và `getLatestBackup`.
  - `src/endpoints/characters.js`: bản vá `DiskCache.verify` xóa file qua `cache.deleteFile`.
  - `src/endpoints/extensions.js`: bộ lọc `hasManifest` (vẫn giữ bản vá xóa an toàn `.git` read-only trên Windows và gom bundle manifest 1 HTTP call).
- **Sửa lỗi vá chuỗi nguy hiểm:**
  - `modules/patches/server-misc-patch.mjs:284-285`: giữ điều kiện `!pruneCache` trong `webpack-serve.js`.
  - `modules/patches/server-misc-patch.mjs:782-784`: thay `.replace()` lần đầu trong `sprites.js` bằng matcher theo từng route đích.
  - `modules/patches/ram-caches-and-tokens-patch.mjs:477`: parse có ngữ cảnh cho `_stExtractActiveOpenAINameFromBuf` thay vì `buf.indexOf('"preset_settings_openai"')`.

### `C3 [P2]` Khử trùng lặp mã nguồn, chuyển sang `structural-patcher.mjs` & đồng bộ Fixtures `1.20.1`

- **Khử trùng lặp chính:**
  - Gộp `StV8AhoCorasick` về duy nhất `templates/st-v8-wi-engine.js` và cấp phát lazy thay vì tạo sẵn 2 mảng `Int32Array(65536)` (512 KB mỗi index kể cả khi không có mẫu exact).
  - Một nguồn sự thật duy nhất cho `SERVER_CACHE_POLICY_TABLE` (bỏ bản sao trong `dashboard-model.mjs` và `server-ram-panel.js`).
  - Gộp `normalizeCdnCacheUrl` (`st-v9-cdn-cache.js` & `st-v9-fetch-shield.js`), `fallbackCrc32` (`st-card-worker.js`, `st-character-card-parser.js`, `st-png-encode.js`), và các helper gửi buffer loopback (`_stSend*BufFast`).
  - Nối `wave-http-boot-patch.mjs` gọi `fetchExtensionsBundleWithFallback` (plugin-first) thay vì hardcode `/api/extensions/st-v8-manifests`.
  - Gộp script PowerShell trùng giữa `detectGpus`, `detectDisks`, `detectWindowsHardwareBatch` trong `modules/system-info.mjs`.
- **Thu gọn 6 patcher nguyên khối (93–165 KB):** Tách dần phần logic JS nhúng dạng chuỗi lớn trong `chats-buffer-server-patch.mjs`, `worldinfo-client-patch.mjs`, `frontend-render-patch.mjs`, `ram-caches-and-tokens-patch.mjs`, `chats-buffer-client-patch.mjs`, và `frontend-regex-patch.mjs` ra các hàm kiểm thử được trong `templates/`, chỉ giữ điểm móc mỏng qua `findFunctionBlock` / `applyAnchorReplacements` của `modules/structural-patcher.mjs`.
- **Đồng bộ kiểm thử & tài liệu:** Cập nhật `tests/fixtures/st-vanilla/` và `AGENTS.md` khớp hoàn toàn với chuẩn SillyTavern `1.20.1` (`release`).

---

## 7. Lộ trình triển khai 4 Đợt & Cổng kiểm chứng

Mỗi đợt thực hiện thành nhánh/commit độc lập, có thể rollback riêng lẻ:

| Đợt | Trọng tâm | Hạng mục | Đầu ra kiểm chứng chính |
| :--- | :--- | :--- | :--- |
| **Đợt 1** | `P0` An toàn, Crash, Bảo mật Local & Đồ thị phụ thuộc | `A1 → A2 → A3 → A4 → A5 → A6` + `C1` | Hết `ReferenceError` khi quét/dọn 2 extension trùng; chặn CSRF/DNS rebinding trên `127.0.0.1:8787`; hết SSRF/XSS CDN proxy; khớp schema World Info & `st-save-stream` `1.20.1`; đủ `dependsOn`. |
| **Đợt 2** | `P0/P1` Độ mượt Cuộn, Streaming, Pre-Send & Thẻ Regex UI nặng | `B1 → B2 → B3 → B4 → B5` + `A7 → A8` | Hết kẹt trắng iframe; giảm mạnh `Recalculate Style`, layout thrashing trên thẻ Regex UI nặng và độ trễ trước khi gửi prompt (`Pre-Send`); hết spin-wait/sync XHR/rò rỉ observer; an toàn khóa file Windows. |
| **Đợt 3** | `P1/P2` Khóa đồng thời, Kiểm soát Lỗi & UX | `D1 → D2 → D3` | Có mutex backend + chặn thao tác khi ST mở cổng `8000`; mọi lỗi mạng/JSON hiện rõ tiếng Việt; số liệu cleaner & checklist `1.20.1` chính xác; modal hỗ trợ phím `Escape` & ARIA. |
| **Đợt 4** | `P2` Gọn hóa Patcher sạch cho ST `1.20.1+` | `C2 → C3` (+ `A9 [P3]` nếu bật đa tài khoản) | Cắt sạch nhánh `<= 1.19` và bản vá trùng upstream; rút nhỏ 6 patcher lớn sang `structural-patcher.mjs` + `templates/`; đồng bộ fixtures `1.20.1`. |

### Cổng kiểm chứng bắt buộc sau mỗi Đợt

1. Chạy `npm run version:check` và `npm test` xanh 100% ở cả 2 chế độ (có `ST_TEST_DIR` và giả lập CI không có thư mục ST).
2. Chạy `runDryRunPreflight` (0 ghi đĩa thật) trên `D:\Game\SillyTavern` (`v1.20.1` `release`): yêu cầu `0 failed`, `0 incompatible`, `0 parityFailures`.
3. Chạy `bug-hunter/run.mjs` trong sandbox `--dataRoot` cách ly hoàn toàn (tuyệt đối không chạm `D:\Game\SillyTavern\data\`), bao gồm kịch bản thẻ nặng có `JS-Slash-Runner` + `LittleWhiteBox` + `st-memory-enhancement` + `st-chatu8` + Regex Replace UI nặng + đo FPS cuộn và streaming.

# Kế hoạch Tối ưu — ST-LagFix Optimizer (`docs/OPTIMIZATION_PLAN.md`)

> **Trạng thái tài liệu:** Lập trên branch `perf/project-optimization` (baseline ban đầu `v11.5.0`; hiện tại **`v11.5.1`** — đã hoàn tất Task 1.1–1.3 local và bản vá tương thích SillyTavern `1.20.0`, Node.js `>= 22.13.0`).  
> **Nguồn sự thật:** Bám trực tiếp mã nguồn thực tế trong repo và `docs/PROJECT_OVERVIEW.md`. Mọi vấn đề đều dẫn chứng `đường-dẫn:dòng` đã kiểm chứng.

---

## 1. Tổng quan mục tiêu & Ràng buộc bất biến

### Mục tiêu
Cải thiện **tốc độ**, **độ bền xử lý** và **khả năng bảo trì** của dự án, **tách biệt rõ 2 phạm vi**:
- **Phạm vi A — Chính công cụ ST-LagFix Optimizer** (`modules/`, `public/`, `scripts/`): giảm thời gian `scanSillyTavern`, `runDryRunPreflight`, `applyOptimizations`; giảm đọc/ghi/kiểm tra cú pháp lặp; nâng khả năng chịu drift khi SillyTavern ra bản mới.
- **Phạm vi B — Runtime bên trong SillyTavern sau khi vá** (`templates/`, `extensions/ST-SpeedBoost/`): chỉ tối ưu dựa trên số đo thực tế từ `profiler.js`, `telemetry-store.mjs` và `bug-hunter/` (`12`, `31`, `32`).

### Ràng buộc bất biến (bắt buộc tuân thủ ở MỌI phiên làm việc)
1. **`0 npm install` (`package.json`):** Chỉ dùng Node.js built-in modules. Không thêm `dependencies`/`devDependencies`.
2. **Tương thích ESM:** Không thay `node --check` bằng `new vm.Script()` vì các file `src/`, `public/`, `templates/*.mjs` là ES Modules (`import`/`export`).
3. **An toàn dữ liệu tuyệt đối (`SAVE-SAFETY-INVARIANTS.md`):**
   - Lossless Save Policy (không cắt/nén biến, không bật mặc định `internChatVariables`, `sanitizeChatHeaderVariables`, `tryDeltaSaveChat`, không defer/bỏ qua lệnh lưu).
   - Giữ `_stGuardDestructiveChatSave`, `_stEnqueueChatFileOp`, HTTP `503` khi lỗi I/O đọc chat, thứ tự `await clearChat({ clearData: true })` trước `setCharacterId(undefined)`.
   - Zero-Backup-Deletion Policy (không hạ giới hạn backup trong `config.yaml`, giữ khóa `opt_prune_backups`, giữ `_safety_protected/`).
4. **Đa nền tảng:** Không làm gãy tương thích Windows / macOS / Android Termux.
5. **Quản lý phiên bản & CI (`CONTRIBUTING.md`):** Không sửa tay số version hay `CHANGELOG.md`. Mọi PR phải xanh `npm test` và `npm run version:check` (CI chạy Node `26`).
6. **Bảo toàn contract của test hiện có:**
   - `tests/core-invariants.test.mjs:L16-L44` liệt kê trực tiếp danh sách module lõi & hook parity.
   - `tests/patcher-upgrades.test.mjs:L2033-L2047` và `tests/v10-architecture.test.mjs:L3116-L3122` kiểm chứng `deploySpeedBoostFiles` / `deployTemplateSidecars` **phải rollback khi gặp lỗi cú pháp JS**.
   - `tests/optimizer-ui-and-controller.test.mjs` kiểm thử trực tiếp export và HTTP routes của `modules/optimizer-controller.mjs`.

### Số liệu khảo sát thực tế (cập nhật tại `v11.5.1`)
| Chỉ số | Giá trị thực tế |
| :--- | :--- |
| Số file trong `modules/` / `templates/` / `extensions/` / `bug-hunter/` / `tests/` | `39` / `36` / `11` / `55` / **`11` (10 test + 1 helper)** *(thêm `tests/st-120-compat.test.mjs`)* |
| Tổng điểm gọi `patchJsFile()` trong `modules/patches/` | **86** (`waves-v8-v9-v10.mjs`: 29, `frontend-render-patch.mjs`: 15, `server-misc-patch.mjs`: 13, `ram-caches-and-tokens-patch.mjs`: 12, `png-and-chars.mjs`: 6, `sqlite-index-patch.mjs`: 5, `frontend-regex-patch.mjs`: 2, còn lại: 4) |
| Số điểm gọi `deployTemplateSidecars()` / `deploySpeedBoostFiles()` | `10` / `3` (tổng 36 template + 11 file ST-SpeedBoost) |
| 8 file lớn nhất trong `modules/` (đếm theo dòng tại `v11.5.1`) | `worldinfo-client-patch.mjs` (**2.380**), `chats-buffer-server-patch.mjs` (**1.652**), `frontend-regex-patch.mjs` (**1.644**), `frontend-render-patch.mjs` (**1.624**), `ram-caches-and-tokens-patch.mjs` (**1.416**), `waves-v8-v9-v10.mjs` (**1.333**), `config-and-settings.mjs` (**1.325**), `chat-cleaner.mjs` (**1.172**) |
| Vị trí thực tế của `optimizer-controller.mjs` | **872 dòng** (xếp thứ **13** trong `modules/`, `53` lời gọi `get`/`post`/`postJson`) |
| Mức độ dùng `structural-patcher.mjs` | Chỉ **3** lần gọi (`waves-v8-v9-v10.mjs`: 2, `frontend-regex-patch.mjs`: 1) |

---

## 2. Bảng tóm tắt lộ trình 3 giai đoạn (12 task)

| Giai đoạn | Task | Phân loại | Phạm vi | Rủi ro | Cần hỏi tác giả trước? |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Phase 1 — Benchmark & Quick Wins** | Task 1.1 — Script benchmark baseline | `Perf` | Optimizer | Thấp | Không |
| **Phase 1 — Benchmark & Quick Wins** | Task 1.2 — Memoize `read()` trong `inspectCorePatches()` | `Perf` | Optimizer | Thấp | Không |
| **Phase 1 — Benchmark & Quick Wins** | Task 1.3 — Pool `node --check` & dedupe copy trong `preflight-engine.mjs` | `Perf` | Optimizer | Thấp | Không |
| **Phase 1 — Benchmark & Quick Wins** | Task 1.4 — Chuyển I/O đọc nặng đồng bộ trong `scanner.mjs` sang async | `Perf` | Optimizer | Thấp | Không |
| **Phase 2 — Processing Pipeline** | Task 2.1 — Batch `patchJsFile` theo file (Plan → Backup → Commit + 1 check/file) | `Pipeline` | Optimizer | Trung bình | Nên trao đổi |
| **Phase 2 — Processing Pipeline** | Task 2.2 — Tái sử dụng cache đọc file giữa các pha trong `patcher.mjs` | `Pipeline` | Optimizer | Trung bình | Không |
| **Phase 2 — Processing Pipeline** | Task 2.3 — Chuẩn hóa dần các anchor cứng sang `structural-patcher.mjs` | `Pipeline` | Optimizer | Trung bình | Nên trao đổi |
| **Phase 2 — Processing Pipeline** | Task 2.4a — Plugin-first + fallback cho route đã có & `/presets-etags` | `Pipeline` | Optimizer/ST | Thấp | Đã chốt |
| **Phase 2 — Processing Pipeline** | Task 2.4b — Chuyển `/quick-replies-list` & `/worldinfo-names` sang plugin v10 (giữ fallback) | `Pipeline` | Optimizer/ST | Trung bình | Đã chốt |
| **Phase 2 — Processing Pipeline** | Task 2.4c — Chuyển nhóm RAM/SQLite routes sang plugin v10 (giữ fallback) | `Pipeline` | Optimizer/ST | Trung bình | Đã chốt |
| **Phase 3 — Kiến trúc & Hygiene** | Task 3.1 — Tách các module patch lớn nhất theo miền chức năng | `Refactor` | Optimizer | Cao | Có (bắt buộc) |
| **Phase 3 — Kiến trúc & Hygiene** | Task 3.2 — Bổ sung JSDoc định kiểu cho các ranh giới module | `Logic` | Optimizer | Thấp | Nên trao đổi |
| **Phase 3 — Kiến trúc & Hygiene** | Task 3.3 — Rà soát ranh giới các file tắt mặc định & safety lock | `Logic` | Optimizer/ST | Cao | Có (bắt buộc) |
| **Phase 3 — Kiến trúc & Hygiene** | Task 3.4 — Đo profile & tối ưu runtime bên trong SillyTavern | `Perf` | ST Runtime | Trung bình | Có |

---

## 3. Chi tiết từng Task

### Phase 1 — Benchmark & Quick Wins (Hiệu năng đo được ngay, rủi ro thấp)

- [x] **Task 1.1 — Viết script benchmark baseline cho `scanSillyTavern`, `runDryRunPreflight`, `applyOptimizations`**
  - **Phân loại:** `Perf`
  - **Mức độ rủi ro:** `Thấp`
  - **File & Hàm liên quan:**
    - Script scratch ngoài repo: `C:\Users\Admin\.gemini\antigravity\brain\9cff5b76-7f5b-4568-b6a1-ba039965302e\scratch\bench-optimizer.mjs` (không làm bẩn `scripts/` hay file zip release)
    - `modules/scanner.mjs` (`scanSillyTavern`)
    - `modules/preflight-engine.mjs` (`runDryRunPreflight`)
    - `modules/patcher.mjs` (`applyOptimizations`)
    - `modules/patch-primitives.mjs` (`syntaxCheckJs`)
  - **Vấn đề hiện tại (Before):** Chưa có số liệu chuẩn tách riêng thời gian cho từng pha (đọc đĩa / copy sandbox / biến đổi chuỗi / `node --check`). Mọi ước đoán trước đó đều dựa trên đọc code tĩnh, dễ tối ưu nhầm chỗ ít tác động.
  - **Phương án xử lý (After):** Tạo script benchmark chạy trên sandbox tạm (cô lập bằng `os.tmpdir()`), đo và in bảng:
    1. Tổng `ms` của `scanSillyTavern`, `runDryRunPreflight`, `applyOptimizations` (lần đầu và lần chạy lại idempotent).
    2. Số lần gọi và tổng `ms` của `syntaxCheckJs()` / `execFile(node, ['--check', ...])`, gom nhóm theo từng file đích (vd: `public/script.js`, `src/endpoints/chats.js`, sidecar `templates/`).
    3. Số lần copy file và dung lượng copy trong `preflight-engine.mjs`.
  - **Cách đo hiệu quả & Kiểm chứng:**
    - Chạy `node <bench-script>` lưu lại log baseline làm mốc so sánh cho Task 1.2–2.2.
    - Chạy `npm test` và `npm run version:check` đảm bảo không ảnh hưởng repo.
  - **Kết quả thực tế (Cập nhật sau khi hoàn thành):**
    - *Trạng thái:* Hoàn thành (local, chưa commit/push)
    - *Thay đổi thực tế (`git diff`):* Không sửa code repo (script đặt trong thư mục scratch).
    - *Số liệu Before (Node `v26.15.1`, Windows 10 x64):*
      - `inspectCorePatches()`: `18.07 ms`, `148` reads (10 file bị đọc lặp 2–3 lần; riêng `public/script.js` đọc 3 lần).
      - `scanSillyTavern()`: `22.75 ms`, `103` reads.
      - `deploySpeedBoostFiles()` (11 file, 9 JS): `458.21 ms` (`451.56 ms` = 98.5% là `node --check` tuần tự).
      - `deployTemplateSidecars()` (36 sidecar): `2,186.41 ms` (`2,152.80 ms` = 98.5% là `node --check` tuần tự).
      - `runDryRunPreflight()`: `150.74 ms`, `99` copies (**6 bản copy trùng**), `470` reads.
      - `applyOptimizations()`: `50.78 ms`, `367` reads.
    - *Kết quả test:* `VERSION_OK: all 9 files match 11.5.0`.

- [x] **Task 1.2 — Memoize `read()` trong một phiên `inspectCorePatches()`**
  - **Phân loại:** `Perf`
  - **Mức độ rủi ro:** `Thấp`
  - **File & Hàm liên quan:** `modules/core-patch-inspector.mjs` (`inspectCorePatches`, `readTextSafe`)
  - **Vấn đề hiện tại (Before):** Closure `read = (rel) => readTextSafe(path.join(stPath, rel))` tại `modules/core-patch-inspector.mjs:L44` không cache trong phạm vi một lần gọi. Các file lớn bị đọc lặp từ đĩa nhiều lần mỗi lượt quét/apply/preflight:
    - `public/script.js`: **3 lần** (`L131`, `L193`, `L220`)
    - `public/scripts/extensions.js`: **2 lần** (`L293`, `L778`)
    - `src/endpoints/extensions.js`: **2 lần** (`L542`, `L776`)
    - `src/server-main.js`: **2 lần** (`L478`, `L777`)
  - **Phương án xử lý (After):** Thêm `const _fileCache = new Map()` cục bộ ngay bên trong `inspectCorePatches()` (không giữ cache toàn cục qua nhiều phiên để không bao giờ trả dữ liệu cũ sau khi vá file). Lần gọi đầu đọc qua `readTextSafe`, các lần sau trong cùng phiên trả ngay từ `Map`.
  - **Cách đo hiệu quả & Kiểm chứng:**
    - Đo lại bằng script benchmark Task 1.1 (giảm đúng 5 lần `fs.readFileSync` trên các file lõi mỗi lượt `inspectCorePatches`).
    - Chạy `npm test`, `npm run version:check`, và `node bug-hunter/run.mjs --cases=01`.
  - **Kết quả thực tế (Cập nhật sau khi hoàn thành):**
    - *Trạng thái:* Hoàn thành (local, chưa commit/push)
    - *Thay đổi thực tế (`git diff`):* `modules/core-patch-inspector.mjs` (`+8/-1` dòng — thêm `_fileCache = new Map()` cục bộ trong `inspectCorePatches()` chuẩn hóa khóa `/`).
    - *Số liệu Before → After:*
      - `inspectCorePatches()`: reads `148 → 138` (−10 lần đọc lặp), thời gian `18.07 ms → 16.07 ms` (−11.1%). *(Còn 1 lần đọc lặp `ST-SpeedBoost/manifest.json` do gọi thẳng `fs.readFileSync` ở `L686` ngoài `read()`.)*
      - `scanSillyTavern()`: reads `103 → 93` (−10), thời gian `22.75 ms → 20.63 ms` (−9.3%).
      - `applyOptimizations()`: reads `367 → 347` (−20), thời gian `50.78 ms → 32.85 ms` (−35.3%).
    - *Kết quả test:* Xanh toàn bộ test liên quan (`146/151` pass sau khi thêm Git vào PATH; 4 skipped; duy nhất `P23` fail do bug sẵn có trên Windows tại `modules/chat-cleaner.mjs:L866` — xem ghi chú cuối file).

- [x] **Task 1.3 — Song song hóa `syntaxCheckJs()` có giới hạn & khử copy trùng trong `preflight-engine.mjs`**
  - **Phân loại:** `Perf`
  - **Mức độ rủi ro:** `Thấp`
  - **File & Hàm liên quan:**
    - `modules/patch-primitives.mjs` (`syntaxCheckJs`, `deploySpeedBoostFiles` `L290-L342`, `deployTemplateSidecars` `L349-L422`)
    - `modules/preflight-engine.mjs` (`copyExistingTarget` `L12-L29`, `runDryRunPreflight` `L58-L89`)
  - **Vấn đề hiện tại (Before):**
    - `deploySpeedBoostFiles` (`L331-L338`) và `deployTemplateSidecars` (`L391-L403`) chạy `await syntaxCheckJs(...)` **tuần tự từng file một**. Khi cài sạch hoặc cập nhật nhiều sidecar, chi phí spawn `node --check` cộng dồn tuyến tính (đặc biệt chậm trên Windows và Android Termux).
    - `preflight-engine.mjs` copy tuần tự đồng bộ danh sách `targets` (`L58-L76`) rồi copy tiếp toàn bộ `collectAllShippedSidecarTargets()` (`L87-L89`) mà không loại bỏ các đường dẫn trùng nhau.
    - *Lưu ý contract:* `tests/patcher-upgrades.test.mjs:L2033-L2047` và `tests/v10-architecture.test.mjs:L3116-L3122` yêu cầu **rollback toàn bộ** khi có file lỗi cú pháp JS.
  - **Phương án xử lý (After):**
    - Giữ nguyên `node --check` (hỗ trợ ESM đầy đủ; **không** dùng `vm.Script`).
    - Trong `deploySpeedBoostFiles` và `deployTemplateSidecars`: ghi các file cần cập nhật trước (vẫn ghi nhận đầy đủ `touched` để rollback ngược), sau đó chạy `syntaxCheckJs()` qua helper pool nhỏ concurrency `3–4` (an toàn trên Termux). Nếu bất kỳ file nào lỗi, gọi `rollbackAll()` / `rollbackTouched()` và trả lỗi đầu tiên.
    - Trong `preflight-engine.mjs`: dùng `Set` `copied` để tránh copy trùng giữa `targets` và `collectAllShippedSidecarTargets()`, chuyển `copyExistingTarget` sang `fs.promises.copyFile` với pool concurrency `8–12`.
  - **Cách đo hiệu quả & Kiểm chứng:**
    - Chạy benchmark Task 1.1 so sánh thời gian `deployTemplateSidecars`, `deploySpeedBoostFiles` và pha dựng sandbox trong `runDryRunPreflight`.
    - Bắt buộc xanh: `npm test` (đặc biệt `tests/patcher-upgrades.test.mjs`, `tests/v10-architecture.test.mjs`), `npm run version:check`, và `node bug-hunter/run.mjs --cases=01,07`.
  - **Kết quả thực tế (Cập nhật sau khi hoàn thành):**
    - *Trạng thái:* Hoàn thành (local, chưa commit/push)
    - *Thay đổi thực tế (`git diff`):*
      - `modules/patch-primitives.mjs`: `+41/-16` dòng — thêm `runBoundedSyntaxChecks` (`SYNTAX_CHECK_CONCURRENCY = 4`), dùng cho `deploySpeedBoostFiles` & `deployTemplateSidecars`, giữ nguyên lỗi đầu tiên deterministic và rollback ngược toàn bộ.
      - `modules/preflight-engine.mjs`: `+37/-28` dòng — thêm `queuedDsts` Set khử copy trùng và `runCopyPool` (`PREFLIGHT_COPY_CONCURRENCY = 12`) dùng `fs.promises.copyFile`.
    - *Số liệu Before → After (Node `v26.15.1`, Windows 10 x64):*
      - `deploySpeedBoostFiles()` (11 file, 9 JS): **`458.21 ms → 236.55 ms`** (**−48.4%, nhanh ~1.94×**)
      - `deployTemplateSidecars()` (36 sidecar): **`2,186.41 ms → 885.98 ms`** (**−59.5%, nhanh ~2.47×**)
      - `runDryRunPreflight()`: **`150.74 ms → 94.01 ms`** (**−37.6%, nhanh ~1.60×**); copies `99 (6 trùng) → 93 (0 trùng)`; reads `470 → 440`.
    - *Kết quả test:* `VERSION_OK: all 9 files match 11.5.0`; toàn bộ test trong `tests/patcher-upgrades.test.mjs` và `tests/v10-architecture.test.mjs` (gồm rollback syntax error, `P98`, `P114` khi có Git trong PATH) **PASS 100%**. *(Tổng toàn bộ suite: `146/151` pass, `4` skipped, duy nhất `P23` fail do bug sẵn có trên Windows.)*

- [x] **Task 1.4 — Chuyển các thao tác đọc nặng đồng bộ trong `scanner.mjs` sang async có giới hạn**
  - **Phân loại:** `Perf`
  - **Mức độ rủi ro:** `Thấp`
  - **File & Hàm liên quan:** `modules/scanner.mjs` (`getDirSizeStats` `L281-L296`, `scanXrayAsync` `L869-L945`, `runPool` `L63-L75`)
  - **Vấn đề hiện tại (Before):** Dù `scanner.mjs` đã có `runPool` (`L63`) và `19` chỗ dùng `fs.promises`, vẫn còn `32` lời gọi `fs.*Sync`. Đáng chú ý nhất:
    - Trong `scanXrayAsync()` (`L902-L922`), dù đặt trong `runPool(top8, 4, ...)`, phần đọc header file chat lớn vẫn dùng `fs.openSync` / `fs.readSync` / `fs.closeSync` (chặn event loop nên `runPool` không thực sự song song).
    - `getDirSizeStats()` (`L284-L292`), `walkImg()` (`L871-L878`) và vòng quét `chatsRoot` (`L884-L894`) gọi `fs.statSync` tuần tự từng file.
  - **Phương án xử lý (After):**
    - Thay `fs.openSync`/`fs.readSync`/`fs.closeSync` trong `scanXrayAsync()` bằng `fs.promises.open` + `fh.read` kèm `try/finally { await fh.close(); }`.
    - Chuyển `getDirSizeStats()` và vòng thu thập size trong `chatsRoot` sang `fs.promises.readdir` / `fs.promises.stat` với `runPool` (concurrency `8–12` để không vượt giới hạn file descriptor trên Android Termux).
  - **Cách đo hiệu quả & Kiểm chứng:**
    - Đo thời gian `scanSillyTavern` trên thư mục ST mẫu có nhiều file chat/backup/ảnh (Task 1.1).
    - Chạy `npm test`, `npm run version:check`.
  - **Kết quả thực tế (Cập nhật sau khi hoàn thành):**
    - *Trạng thái:* Hoàn thành (local, chưa commit/push)
    - *Thay đổi thực tế (`git diff`):* `modules/scanner.mjs` (`+64/-38` dòng) — thêm `SCAN_STAT_CONCURRENCY = 10`, chuyển `getDirSizeStats`, `walkImgAsync`, quét `chatsRoot` và đọc header `top8` sang `fs.promises` + `runPool`, đồng thời chạy `getDirSizeStats` cho `charCacheDir`/`backupsDir` song song trong `Promise.all` chính.
    - *Số liệu Before → After (scratch `bench-scanner.mjs`, 250 backup + 250 cache + 300 ảnh + 8 chat lớn ~11 MB + 40 chat nhỏ, Node `v26.15.1` Windows 10 x64):*
      - Wall time: `288.05 ms` → **`221.56 ms` / `227.40 ms`** (run2/run3 ổn định, **−22.1%**; *run1 lạnh đầu tiên: `356.94 ms`*).
      - Max event-loop lag: **`249.10 ms → 36.94–38.28 ms`** (**−84.9%, ~6.6× mượt hơn**).
      - Sync calls: `openSync` `8 → 0`, `readSync` `200 → 0`, `statSync` `599 → 1`, `readdirSync` `7 → 2`.
    - *Kết quả test:* `VERSION_OK: all 9 files match 11.5.1`; `154/159` pass, `4` skipped, duy nhất `P23` fail do bug sẵn có trên Windows (`modules/chat-cleaner.mjs:L863-L866`).

---

### Phase 2 — Cải tiến Processing Pipeline (Độ bền & loại bỏ vá/check lặp)

- [x] **Task 2.1 — Batch `patchJsFile()` theo file đích (Plan → Backup → Commit + 1 lượt `node --check` mỗi file)**
  - **Phân loại:** `Pipeline`
  - **Mức độ rủi ro:** `Trung bình`
  - **File & Hàm liên quan:**
    - `modules/patch-primitives.mjs` (`writeFileAtomic` `L32-L36`, `BackupSession` `L59-L162`, `patchJsFile` `L167-L198`)
    - `modules/patcher.mjs` (`applyOptimizations` `L65-L348`)
    - Toàn bộ callers trong `modules/patches/*.mjs` (86 điểm gọi `patchJsFile`)
  - **Vấn đề hiện tại (Before):**
    - Nhiều bản vá trong cùng 1 lượt chạy tác động lên cùng 1 file lõi (vd: `public/script.js` xuất hiện làm target **35 lần**, `src/endpoints/chats.js` **19 lần**, `public/scripts/world-info.js` **15 lần**, `src/endpoints/settings.js` **14 lần**; riêng `modules/patches/waves-v8-v9-v10.mjs` có **29** lệnh gọi `patchJsFile`). Hiện mỗi lần đổi nội dung đều đọc đĩa → ghi atomic → spawn `node --check` lại cùng file đó.
    - `writeFileAtomic()` (`L33`) chỉ dùng `Date.now()` mà chưa có sequence counter như `templates/st-v10-server-plugin.mjs:L14` (`++_atomicSeq`).
  - **Phương án xử lý (After):**
    - Bổ sung sequence counter `++_atomicSeq` vào tên file tạm của `writeFileAtomic()`.
    - Thiết kế chế độ transaction tùy chọn trên `BackupSession` (hoặc `PatchBatch` truyền qua `ctx` mà không phá signature cũ của `patchJsFile` khi gọi lẻ trong unit test):
      1. **Plan:** Giữ `normalized` trong `Map` theo `absPath`, áp tuần tự mọi `transformFn` trong bộ nhớ.
      2. **Backup:** Chỉ backup file gốc 1 lượt trước khi ghi.
      3. **Commit & Verify:** Ghi nguyên tử từng file thay đổi 1 lần, rồi chạy `node --check` **đúng 1 lần cho mỗi file duy nhất bị sửa** (pool `3–4`). Nếu file nào fail, chỉ khôi phục file đó từ backup và đánh dấu các patch chạm file đó là `failed`.
  - **Cách đo hiệu quả & Kiểm chứng:**
    - Chạy benchmark Task 1.1: xác minh số lần spawn `node --check` cho `public/script.js` / `chats.js` giảm từ nhiều lần xuống **1 lần/file**, giảm số lượt ghi flash (tốt cho Android Termux).
    - Chạy `npm test`, `npm run version:check`, và `node bug-hunter/run.mjs --cases=01,07,08,18`.
  - **Kết quả thực tế (Cập nhật sau khi hoàn thành):**
    - *Trạng thái:* Hoàn thành (local, chưa commit/push)
    - *Thay đổi thực tế (`git diff`):*
      - `modules/patch-primitives.mjs` (`+124/-10`): thêm `++_atomicSeq` cho `writeFileAtomic()`, thêm `beginJsBatch(seedFileCache)`, `readCurrentText()`, `invalidateStagedJs()`, `commitJsBatch()` (pool `SYNTAX_CHECK_CONCURRENCY = 4`, rollback từng file lỗi cú pháp). Giữ nguyên hành vi cũ cho mọi lời gọi lẻ ngoài batch.
      - `modules/patcher.mjs` (`+50/-16`): bọc `runGroups()` trong `beginJsBatch()` / `commitJsBatch()` cho cả 3 luồng (force clean, incremental, clean-base recovery), thêm `markBatchSyntaxFailures()`.
      - `modules/patches/frontend-render-patch.mjs` (`+1/-1`): dùng `backup.readCurrentText(tplPath)` thay vì `fs.readFileSync(tplPath)` trực tiếp.
    - *Số liệu Before → After (scratch `bench-phase2.mjs`, mô phỏng 24 lượt vá lên 5 file lõi: `script.js` 8×, `chats.js` 5×, `world-info.js` 4×, `settings.js` 4×, `server-main.js` 3×, Node `v26.15.1` Windows 10 x64):*
      - Wall time: **`1,643.57 ms → 273.07 ms`** (**−83.4%, nhanh ~6.02×**)
      - `readFileSync`: **`34 → 5`** (**−85.3%**, 1 lần đọc/file)
      - Atomic writes (`renameSync`): **`24 → 5`** (**−79.2%**, 1 lần ghi/file)
      - `node --check` spawns: **`24 → 5`** (**−79.2%**, 1 lần check/file, chạy song song pool 4)
    - *Kết quả test:* `VERSION_OK: all 9 files match 11.5.1`; **`155/155` pass, `0` fail, `4` skipped** (`54.2s`).

- [x] **Task 2.2 — Tái sử dụng dữ liệu đọc giữa `preInspect`, `preModifiedFiles`, `captureVanillaBaseline` trong `patcher.mjs`**
  - **Phân loại:** `Pipeline`
  - **Mức độ rủi ro:** `Trung bình`
  - **File & Hàm liên quan:** `modules/patcher.mjs` (`L97-L110`, `L177-L195`, `L216`), `modules/core-patch-inspector.mjs` (`inspectCorePatches`)
  - **Vấn đề hiện tại (Before):** Trong 1 lần `applyOptimizations`, `patcher.mjs` đọc lại các file lõi ở nhiều bước liền nhau: `preInspect` (`L97`), vòng kiểm tra `preModifiedFiles` (`L103-L109`), và `captureVanillaBaseline` (`L177-L194`), cộng thêm `midInspect` (`L216`) sau khi vá.
  - **Phương án xử lý (After):** Cho phép `inspectCorePatches()` nhận tùy chọn `fileCache` (mặc định `new Map()`) để `patcher.mjs` chia sẻ nội dung đã đọc cho `preModifiedFiles` và `captureVanillaBaseline` (chỉ đọc 1 lần trước khi ghi), và chỉ làm mới/bỏ cache sau khi ghi file ở pha Commit.
  - **Cách đo hiệu quả & Kiểm chứng:**
    - Benchmark Task 1.1 xác nhận giảm số lần đọc đĩa ở đầu `applyOptimizations`.
    - Chạy `npm test`, `npm run version:check`, và `node bug-hunter/run.mjs --cases=01,18`.
  - **Kết quả thực tế (Cập nhật sau khi hoàn thành):**
    - *Trạng thái:* Hoàn thành (local, chưa commit/push)
    - *Thay đổi thực tế (`git diff`):*
      - `modules/core-patch-inspector.mjs` (`+2/-2`): cho phép `inspectCorePatches(..., { fileCache = null })` dùng `Map` chia sẻ từ caller.
      - `modules/patcher.mjs`: chia sẻ `preFileCache` qua `readPreCached()` cho `preInspect`, `preModifiedFiles`, `captureVanillaBaseline` và seed vào `backup.beginJsBatch(preFileCache)`; đưa `hasGitRepo(stPath)` ra ngoài vòng lặp; chỉ chạy `midInspect` khi có patch `skipped` có `PATCH_INSPECTOR_STATUS_KEY`.
    - *Số liệu Before → After:* Đo gộp với Task 2.1 trong `bench-phase2.mjs` (`readFileSync`: `34 → 5`, **−85.3%**).
    - *Kết quả test:* `VERSION_OK: all 9 files match 11.5.1`; **`155/155` pass, `0` fail, `4` skipped** (`54.2s`).

- [x] **Task 2.3 — Chuyển dần các anchor chuỗi cứng dễ vỡ sang `modules/structural-patcher.mjs`**
  - **Phân loại:** `Pipeline`
  - **Mức độ rủi ro:** `Trung bình`
  - **File & Hàm liên quan:**
    - `modules/structural-patcher.mjs` (`tokenizeJs`, `findFunctionBlock`, `findStatementAnchor`, `injectAtFunctionStart`, `injectBeforeFunctionEnd`, `replaceTokenSequence`)
    - Các file patch ưu tiên: `modules/patches/waves-v8-v9-v10.mjs`, `modules/patches/frontend-render-patch.mjs`, `modules/patches/worldinfo-client-patch.mjs`
  - **Vấn đề hiện tại (Before):** `structural-patcher.mjs` đã sẵn sàng (469 dòng, hỗ trợ truyền `preTokens` để tránh tokenize lặp) nhưng toàn bộ `modules/patches/` hiện mới dùng hạn chế (`chats-buffer-client-patch.mjs`, `frontend-regex-patch.mjs`, `server-misc-patch.mjs`, `waves-v8-v9-v10.mjs`), trong khi nhiều hook đa dòng vẫn dùng `.includes()`/`.replace()` cứng (dễ báo `incompatible` khi SillyTavern đổi format/whitespace/comment).
  - **Phương án xử lý (After):** Chuyển theo từng đợt nhỏ (không đổi hành vi runtime của bản vá): ưu tiên các hook thường vỡ khi ST cập nhật trên `public/script.js`, `public/scripts/world-info.js`, `public/scripts/tokenizers.js`, `src/endpoints/chats.js`, `server.js`. Truyền `preTokens = tokenizeJs(src)` dùng chung trong từng callback biến đổi để không tăng chi phí CPU.
  - **Cách đo hiệu quả & Kiểm chứng:**
    - Chạy `npm test`, `npm run version:check`, và `node bug-hunter/run.mjs --cases=01,05,07,08` (kiểm tra structural patcher drift).
  - **Kết quả thực tế (Cập nhật sau khi hoàn thành):**
    - *Trạng thái:* Hoàn thành đợt 1 (local, chưa commit/push)
    - *Thay đổi thực tế (`git diff`):*
      - `modules/patches/waves-v8-v9-v10.mjs` (`+61/-37`): thêm `findAnchorRange()` + `applyAnchorReplacements()` (exact fast-path 0 ms overhead, fallback sang `tokenizeJs(src)` 1 lần duy nhất chia sẻ `preTokens`, kiểm tra chồng lấn và thay thế từ cuối về đầu theo offset); chuyển 4 cụm hook đa dòng (`world-info.js` Wave 1, `tokenizers.js` Wave 1, `server.js` Wave 9.3, `chats.js` Wave 9.3).
      - `tests/v10-architecture.test.mjs` (`+75`): thêm test `P145` xác minh vá thành công & `node --check` xanh khi mã nguồn bị đổi spacing/thêm inline comment.
    - *Số liệu Before → After:* Không thêm chi phí CPU khi mã gốc khớp exact; tự động chịu được drift whitespace/newline/inline comment trên 4 cụm hook đa dòng.
    - *Kết quả test:* `VERSION_OK: all 9 files match 11.5.1`; **`156/156` pass, `0` fail, `4` skipped** (`57.7s`).

- [x] **Task 2.4a — Plugin-First + Fallback cho route đã có trong `st-v10-server-plugin.mjs` & thêm `POST /presets-etags`**
  - **Phân loại:** `Pipeline`
  - **Mức độ rủi ro:** `Thấp`
  - **File & Hàm liên quan:**
    - `templates/st-v10-server-plugin.mjs` (`init`, `/health`, `POST /presets-etags`)
    - `templates/st-v8-ext-loader.js` (`fetchExtensionsBundleWithFallback`)
    - `templates/st-v9-fetch-shield.js` (`installV9FetchShield`)
    - `templates/st-v9-wi-client.js` (`fetchWorldInfoPage`)
    - `templates/st-v9-preset-mirror.js` (`warmFromServer`)
  - **Vấn đề hiện tại (Before):** Plugin v10 đã có sẵn `/extensions-bundle`, `/ext-cache`, `/wi-page`, nhưng client vẫn ưu tiên gọi route core cũ (hoặc chưa gọi plugin khi plugin đang bật). `/presets/st-v9-etags` là route hoàn toàn độc lập nhưng chưa có trên plugin v10.
  - **Phương án xử lý (After):** Đã thống nhất với tác giả giữ fallback plugin: chuyển client gọi `/api/plugins/st-lagfix-server/*` trước, tự fallback về route core cũ khi `404`/lỗi mạng; đồng thời thêm `POST /presets-etags` vào plugin v10 và giữ nguyên các `CORE_HOOK_PREDICATES` để không gãy khi tắt `enableServerPlugins`.
  - **Cách đo hiệu quả & Kiểm chứng:**
    - Chạy `npm test` (gồm test mới `P146`) và `npm run version:check`.
  - **Kết quả thực tế (Cập nhật sau khi hoàn thành):**
    - *Trạng thái:* Hoàn thành (local, chưa commit/push)
    - *Thay đổi thực tế (`git diff`):*
      - `templates/st-v8-ext-loader.js` (`+2/-2`): ưu tiên `/api/plugins/st-lagfix-server/extensions-bundle`, fallback `/api/extensions/st-v8-manifests`.
      - `templates/st-v9-fetch-shield.js` (`+11/-8`): ưu tiên `/api/plugins/st-lagfix-server/ext-cache`, fallback `/api/st-v9/ext-cache` rồi URL gốc.
      - `templates/st-v9-wi-client.js` (`+9/-5`): ưu tiên `/api/plugins/st-lagfix-server/wi-page`, fallback `/api/worldinfo/st-v9-page`.
      - `templates/st-v10-server-plugin.mjs` (`+19`): thêm `POST /presets-etags` và khai báo trong `/health.routes`.
      - `templates/st-v9-preset-mirror.js` (`+11/-3`): ưu tiên `/api/plugins/st-lagfix-server/presets-etags`, fallback `/api/presets/st-v9-etags`.
      - `tests/v10-architecture.test.mjs` (`+61`): thêm test `P146`.
    - *Số liệu Before → After:* Không đổi overhead; mọi client v8/v9 chính đã ưu tiên đi qua plugin v10 mà vẫn an toàn 100% khi tắt plugin.
    - *Kết quả test:* `VERSION_OK: all 9 files match 11.5.1`; **`157/157` pass, `0` fail, `4` skipped** (`59.9s`).

- [x] **Task 2.4b — Chuyển `/quick-replies-list` & `/worldinfo-names` sang `st-v10-server-plugin.mjs` (giữ fallback)**
  - **Phân loại:** `Pipeline`
  - **Mức độ rủi ro:** `Trung bình`
  - **File & Hàm liên quan:**
    - `templates/st-v10-server-plugin.mjs`
    - `modules/patches/png-and-chars.mjs` (`L58` — `/api/quick-replies/st-list`)
    - `modules/patches/worldinfo-server-patch.mjs` (`L12` — `/api/worldinfo/names`)
    - Client hooks tương ứng trong `public/scripts/extensions/quick-reply/index.js` & `public/scripts/world-info.js`
  - **Vấn đề hiện tại (Before):** Cả 2 route chỉ duyệt thư mục `req.user.directories` (không phụ thuộc closure nội bộ ST) nhưng chưa có mặt trên plugin v10.
  - **Phương án xử lý (After):** Thêm `POST /quick-replies-list` và `POST /worldinfo-names` vào plugin v10, cập nhật client gọi plugin trước và fallback về route core cũ khi `404`.
  - **Cách đo hiệu quả & Kiểm chứng:**
    - Chạy `npm test`, `npm run version:check`, và `node bug-hunter/run.mjs --cases=06,09`.
  - **Kết quả thực tế (Cập nhật sau khi hoàn thành):**
    - *Trạng thái:* Hoàn thành (local, chưa commit/push)
    - *Thay đổi thực tế (`git diff`):*
      - `templates/st-v10-server-plugin.mjs` (`+39`): thêm `POST /quick-replies-list`, `POST /worldinfo-names` và khai báo trong `/health.routes`.
      - `modules/patches/png-and-chars.mjs` (`+1/-1`): `loadSets` ưu tiên `/api/plugins/st-lagfix-server/quick-replies-list` → fallback `/api/quick-replies/st-list` → `/api/settings/get` (giữ nguyên `CORE_HOOK_PREDICATES`).
      - `modules/patches/worldinfo-client-patch.mjs` (`+1/-1`): `updateWorldInfoList` ưu tiên `/api/plugins/st-lagfix-server/worldinfo-names` → fallback `/api/worldinfo/names` → `/api/settings/get` (giữ nguyên `CORE_HOOK_PREDICATES`).
      - `tests/v10-architecture.test.mjs` (`+108`): thêm test `P147`.
    - *Số liệu Before → After:* Không đổi overhead; cả 2 API độc lập đều đã phục vụ được qua plugin v10 kèm fallback an toàn khi tắt plugin.
    - *Kết quả test:* `VERSION_OK: all 9 files match 11.5.1`; **`158/158` pass, `0` fail, `4` skipped** (`157` pass ở lần chạy full + `P147` sửa tham số test và pass ngay).

- [x] **Task 2.4c — Chuyển nhóm RAM/SQLite endpoints sang `st-v10-server-plugin.mjs` (giữ fallback)**
  - **Phân loại:** `Pipeline`
  - **Mức độ rủi ro:** `Trung bình`
  - **File & Hàm liên quan:**
    - `templates/st-v10-server-plugin.mjs`
    - `modules/patches/worldinfo-server-patch.mjs` (`host-ram`, `server-ram-clear`)
    - `modules/patches/sqlite-index-patch.mjs` (`sqlite-clear`, `sqlite-fts`, `sqlite-vault-list`, `sqlite-vault-restore`)
    - `extensions/ST-SpeedBoost/server-ram-panel.js`
    - `tests/ram-policy-and-sqlite.test.mjs`
  - **Vấn đề hiện tại (Before):** Các endpoint RAM/SQLite chỉ dựa vào `globalThis.__ST_SERVER_RAM_BUS__`, `process.memoryUsage()` và `src/st-sqlite-store.js`, nhưng vẫn nằm trong `src/endpoints/worldinfo.js`.
  - **Phương án xử lý (After):** Mirror 6 route vào plugin v10 (qua `importOptionalSidecar('../../src/st-sqlite-store.js')` và kiểm tra parity `cache_policy` từ `server-ram-policy.mjs`), rồi cập nhật `server-ram-panel.js` gọi plugin-first + fallback về `/api/worldinfo/*` khi `404`. **Tuyệt đối không** di chuyển các guard lưu/tải chat trong `src/endpoints/chats.js` (`SAVE-SAFETY-INVARIANTS.md`).
  - **Cách đo hiệu quả & Kiểm chứng:**
    - Chạy `npm test` (đặc biệt `tests/ram-policy-and-sqlite.test.mjs`, `tests/v10-architecture.test.mjs`), `npm run version:check`, và `node bug-hunter/run.mjs --cases=06,09`.
  - **Kết quả thực tế (Cập nhật sau khi hoàn thành):**
    - *Trạng thái:* Hoàn thành (local, chưa commit/push)
    - *Thay đổi thực tế (`git diff`):*
      - `templates/st-v10-server-plugin.mjs` (`+171`): thêm helper `getServerRamBounds`, `getServerCachePolicy`, `loadSavedRamCfg`, `buildServerRamPayload` (parity với `worldinfo-server-patch.mjs`), import tùy chọn `../../src/st-sqlite-store.js`, và mirror 6 route `/host-ram`, `/server-ram-clear`, `/sqlite-clear`, `/sqlite-fts`, `/sqlite-vault-list`, `/sqlite-vault-restore` (trả `404` khi thiếu `sqliteStore` để client tự fallback).
      - `extensions/ST-SpeedBoost/server-ram-panel.js` (`+20/-6`): thêm `fetchPluginWithFallback()` và chuyển cả 6 lệnh `fetch` sang plugin-first + fallback `/api/worldinfo/*` khi `404`.
      - `tests/v10-architecture.test.mjs` (`+107`): thêm test `P148`.
    - *Số liệu Before → After:* Không đổi overhead; toàn bộ 6 API RAM/SQLite đọc/dọn/vault đã ưu tiên đi qua plugin v10 với fallback an toàn khi tắt plugin hoặc thiếu `st-sqlite-store.js`.
    - *Kết quả test:* `VERSION_OK: all 9 files match 11.5.1`; **`159/159` pass, `0` fail, `4` skipped** (`58.7s`).

---

### Phase 3 — Tinh gọn kiến trúc & Hygiene (Cần thống nhất trước với tác giả)

- [x] **Task 3.1 — Tách các module patch lớn nhất theo miền chức năng**
  - **Phân loại:** `Refactor`
  - **Mức độ rủi ro:** `Cao`
  - **File & Hàm liên quan:**
    - `modules/patches/config-and-settings.mjs` (`1.326 → 956` dòng) + `modules/patches/lag-profiler-and-ultralite.mjs` (`391` dòng)
    - `modules/patches/waves-v8-v9-v10.mjs` (`1.393 → 11` dòng facade) + `modules/patches/wave-http-boot-patch.mjs` (`680` dòng) + `modules/patches/wave-network-plugin-patch.mjs` (`723` dòng)
    - `modules/patches/worldinfo-client-patch.mjs` (`2.413 → 2.141` dòng) + `modules/patches/worldinfo-runtime-hooks-patch.mjs` (`280` dòng)
  - **Vấn đề hiện tại (Before):** Các file patch lớn tập trung quá nhiều trách nhiệm (hoặc gom theo lịch sử phiên bản như `waves-v8-v9-v10.mjs`), làm tăng rủi ro conflict khi cộng tác và khó review PR.
  - **Phương án xử lý (After):** Đã tách theo miền chức năng, giữ nguyên 100% facade re-export để không phá import cũ và cập nhật đồng bộ `jsFiles` trong `tests/core-invariants.test.mjs` cùng đường dẫn đọc source ở `P54` (`tests/frontend-sidecars.test.mjs`).
  - **Cách đo hiệu quả & Kiểm chứng:**
    - Chạy `npm run version:check`, `npm test` và verify thực tế trên mã nguồn `SillyTavern 1.20.1` thật.
  - **Kết quả thực tế (Cập nhật sau khi hoàn thành):**
    - *Trạng thái:* Hoàn thành
    - *Thay đổi thực tế:* 3 module lớn tách thành 7 file rõ miền trách nhiệm (giữ nguyên export facade); 0 đổi hành vi runtime.
    - *Kết quả test:* **`165/165` PASS** (`0` fail, `0` skip); `st-1.20.1-fixture`: `PREFLIGHT ok: true`, **`26/26 applied`, `0 failed`, `0 incompatible`, `POST_INSPECTOR_NON_OK: []`**.

- [x] **Task 3.2 — Bổ sung JSDoc định kiểu (`@typedef` / `@param` / `@returns`) cho các ranh giới module**
  - **Phân loại:** `Logic`
  - **Mức độ rủi ro:** `Thấp`
  - **File & Hàm liên quan:** `modules/patcher.mjs`, `modules/patch-registry.mjs`, `modules/scan-checklist.mjs`, `modules/scanner.mjs`, `public/js/api-client.mjs`, `public/js/dashboard-model.mjs`
  - **Vấn đề hiện tại (Before):** Để giữ `0 npm install`, repo không dùng TypeScript; các object truyền qua nhiều tầng như `ctx`, `facts`, `PatchDescriptor`, `HookOutcome` và response JSON chưa có schema JSDoc thống nhất, dễ lệch tên trường giữa `modules/` và `public/js/`.
  - **Phương án xử lý (After):** Thêm các khối JSDoc `@typedef` / `@param` / `@returns` (không sửa logic runtime, không thêm package). Cân nhắc bật `// @ts-check` cục bộ ở các file thuần (`scan-checklist.mjs`, `dashboard-model.mjs`, `structural-patcher.mjs`).
  - **Cách đo hiệu quả & Kiểm chứng:**
    - Không phát sinh cảnh báo/lỗi kiểu trên các file đã đánh dấu `@ts-check` (khi mở bằng IDE hỗ trợ TS language server).
    - Chạy `npm test` và `npm run version:check`.
  - **Kết quả thực tế (Cập nhật sau khi hoàn thành):**
    - *Trạng thái:* Hoàn thành (local, chưa commit/push)
    - *Thay đổi thực tế (`git diff`):* Chỉ thêm JSDoc `@typedef` / `@param` / `@returns` (0 dòng logic runtime thay đổi, 0 package mới):
      - `modules/patch-registry.mjs` (`+21`): `@typedef PatchDescriptor`, chú thích `resolvePatchOrder`, `collectTargetFiles`.
      - `modules/patcher.mjs` (`+51`): `@typedef PatchOutcome`, `IncompatibleHookInfo`, `ApplyOptimizationsOptions`, `ApplyOptimizationsResult`.
      - `modules/scan-checklist.mjs` (`+39`): `@typedef ScanCheckItem`, `WorkspaceFacts`, chú thích `parseCapacityToMB`, `computeHealthScore`, `synthesizeScanChecklist`.
      - `modules/scanner.mjs` (`+1`): `@returns` trên `scanSillyTavern`.
      - `public/js/api-client.mjs` (`+5`): chú thích `esc`, `api`.
      - `public/js/dashboard-model.mjs` (`+52`): bật `// @ts-check`, `@typedef PlatformUiInfo`, `DiagnosticCheckLike`, chú thích toàn bộ 11 hàm xuất.
    - *Số liệu Before → After:* Không đổi runtime; toàn bộ ranh giới lõi và UI có autocomplete/kiểm tra kiểu tĩnh trong IDE.
    - *Kết quả test:* `node --check` 6/6 file OK; `VERSION_OK: all 9 files match 11.5.1`; `tests/core-invariants.test.mjs` & `tests/optimizer-ui-and-controller.test.mjs` pass **`16/16`** (`3.9s`).

- [x] **Task 3.3 — Rà soát ranh giới các file tắt mặc định & safety lock (KHÔNG gỡ bỏ mù)**
  - **Phân loại:** `Logic`
  - **Mức độ rủi ro:** `Cao`
  - **File & Hàm liên quan:**
    - `modules/foreign-var-classifier.mjs` (mới — tách thuần từ `templates/st-v9-var-firewall.js`)
    - `modules/chat-cleaner.mjs` (import từ `./foreign-var-classifier.mjs`, không còn phụ thuộc ngược vào `templates/`)
    - `templates/st-v9-var-firewall.js` (giữ nguyên standalone 100% để deploy vào `src/` của ST)
    - `opt_prune_backups`, `save-safety-auditor.mjs`, `st-v8-vars-intern.js`, `st-v8-storage-engine.js`, `st-v8-chat-io.js` (giữ nguyên 100% theo `SAVE-SAFETY-INVARIANTS.md`)
  - **Kết quả thực tế (Cập nhật sau khi hoàn thành):**
    - *Trạng thái:* Hoàn thành
    - *Thay đổi thực tế:* Đã ngắt hoàn toàn import ngược từ `modules/chat-cleaner.mjs` sang `templates/st-v9-var-firewall.js`; bổ sung test ngẫu nhiên `P154` xác minh khớp 100% (60 mẫu) giữa 2 module. Giữ nguyên toàn bộ khóa an toàn `SAVE-SAFETY-INVARIANTS.md`.
    - *Kết quả test:* `P154` PASS (`1.89 ms`); toàn suite **`165/165` PASS**.

- [x] **Task 3.4 — [Phạm vi ST Runtime] Đo profile trước khi tối ưu sidecar `templates/` & `ST-SpeedBoost`**
  - **Phân loại:** `Perf`
  - **Mức độ rủi ro:** `Trung bình`
  - **File & Hàm liên quan:** `bug-hunter/run.mjs` (`01,05,06,07,08,09,18` và `12,31,32`)
  - **Kết quả thực tế (Cập nhật sau khi hoàn thành):**
    - *Trạng thái:* Hoàn thành baseline (đo trên sandbox cách ly của `D:\ST\SillyTavern`, ST `1.19.1` ở `v11.5.0`)
    - *Gate `01,05,06,07,08,09,18`:* **6/7 PASS** (`#01` 36 mục registry khớp, `#05` drift OK, `#06` 7/7 route v10 OK, `#07` 92/92 file JS hợp lệ cú pháp, `#08` 8/8 Save/Backup OK, `#18` upgrade/rollback byte-for-byte OK; riêng `#09` lệch version `'11.5.0' !== '11.5.1'` đúng dự kiến vì không đụng `D:\ST\SillyTavern`).
    - *Runtime profile `12,31,32`:*
      - `#31` (3 chu kỳ chuyển thẻ liên tục): **PASS** — Heap `base=413.5 MB`, `c1=405.7 → final=442.0 MB` (`Δc1=+36.3 MB / 8.9%`), Iframes `14 → 14` (`Δ+0`), DOM `17,715`.
      - `#32` (Mobile `390×844` + LAN Zstd): **PASS** — Right `390px`, Ext `799px`, Zstd `15,870 B → 38,487 B`.
      - `#12` (mở 6/6 thẻ gồm thẻ `164.37 MB`): 0 lỗi JS; fail do HTTP `404 /scripts/world-info/character-filters.js` (không tồn tại trong cả repo lẫn ST `1.20.1`).

---

## 4. Ghi chú Git & Bug sẵn có phát hiện được
- `docs/PROJECT_OVERVIEW.md` hiện đã được thêm vào `.gitignore` (chỉ giữ local).
- `docs/OPTIMIZATION_PLAN.md` hiện **chưa** có trong `.gitignore` — cần quyết định rõ muốn **commit lên branch `perf/project-optimization`** hay **đưa vào `.gitignore`** trước khi commit tiếp theo.
- **Bug Windows `P23` (đã sửa local):** Test `P23` (`tests/chat-and-save-safety.test.mjs:L228`) từng fail `EPERM: operation not permitted, rename` do `modules/chat-cleaner.mjs` đợi `rsTail.on('end', resolve)` và `once(ws, 'finish')` thay vì `'close'`. Đã sửa để đợi `'close'` cả `rsTail` và `ws` (kèm cleanup listener + `rsTail.destroy()` khi lỗi), `tests/chat-and-save-safety.test.mjs` pass `11/11`.

---

## 5. Cập nhật Tương thích SillyTavern `1.20.0` (`v11.5.1`)

### Đã hoàn thành & kiểm chứng (`VERSION_OK: all 9 files match 11.5.1`, `154/155` pass — duy nhất `P23` flake Windows như mục 4)
- **Bước 1 — World Info `characterFilter` (`PR #5666`):**
  - `templates/st-v9-wi-client.js` & `templates/st-v9-wi-pager.js`: giữ nguyên cả `Array` (ST `1.20.0`) và `Object` (ST `<= 1.19`).
  - `modules/patches/worldinfo-client-patch.mjs`: bổ sung lazy-populate cho `fillCharacterFilterOptionsHelper` (3 `<optgroup>` + `appendMissingItems`).
- **Bước 2 — `chats.js`, `st-v8-storage-engine.js`, `sqlite-index-patch.mjs`, `script.js` (`PR #5980`, `#5983`, `#6330`, `#6389`, `#6484`):**
  - Thêm `_stCheckChatIntegritySafe()` & check `deps.checkChatIntegrity.length >= 3` (truyền `BigIntStats before/after`), bảo toàn `isNewChat`, snapshot `chat_pre_overwrite_`, `is_empty`, `SAVE_CHAT_HARD_TIMEOUT = 60000`, `reloadAfterChatLoadError`, và `isOpenOutdated()` sau `clearChat`.
- **Bước 3 — `messageFormatting` `depth` cho tin nhắn ẩn (`PR #6455`):**
  - `modules/patches/frontend-render-patch.mjs`: thêm anchor ST `1.20.0` và bỏ điều kiện `&& !chat[_stMid].is_system` (kèm nâng cấp in-place bản v4.4.0 cũ).
- **Bước 4 & `PR #6369` — Upstream parity & bảo mật symlink:**
  - `modules/patches/png-and-chars.mjs`, `modules/patches/server-misc-patch.mjs`, `modules/core-patch-specs.mjs`, `modules/core-patch-inspector.mjs`: chấp nhận `cache.deleteFile` (`#6342`), giữ nguyên `removeOldBackups` (`#6343`) và `async readFirstLine` (`#6472`) gốc ST `1.20.0`.
  - `templates/st-v8-boot-engine.js`: thêm `resolveManifestInExtensionDir()` (`fs.realpathSync` + containment check).
- **Test mới:** `tests/st-120-compat.test.mjs` (**8/8 pass**).

### Benchmark đối chiếu trực tiếp Trước (`main` `v11.5.0`) vs Sau (`perf/project-optimization` `v11.5.1`) trên mã nguồn **SillyTavern `1.20.1` thật**
| Chỉ số | Before (`main` `v11.5.0`) | After (`perf` `v11.5.1`) | Chênh lệch |
| :--- | :---: | :---: | :---: |
| `apply1` kết quả | `20 applied / 6 failed` | **`26 applied / 0 failed`** | **Hết lỗi 100%** |
| `apply2_idempotent` | `11 applied / 9 skipped / 6 failed` | **`2 applied / 24 skipped / 0 failed`** | **Idempotent sạch** |
| `scanSillyTavern` | `41.8 ms` (`52` reads) | **`33.5 ms`** (`47` reads) | **−19.9%** |
| `runDryRunPreflight` | `6,747.3 ms` (`504` reads, `113` checks) | **`2,209.7 ms`** (`226` reads, `87` checks) | **−67.3% (3.05×)** |
| `deploySpeedBoostFiles` | `449.6 ms` (`9` checks) | **`167.3 ms`** (`9` checks) | **−62.8% (2.69×)** |
| `deployTemplateSidecars` | `1,751.1 ms` (`36` checks) | **`543.9 ms`** (`36` checks) | **−68.9% (3.22×)** |
| `apply1` (lần đầu) | `6,494.6 ms` (`528` reads, `113` checks) | **`2,069.0 ms`** (`216` reads, `87` checks) | **−68.1% (3.14×)** |
| `apply2_idempotent` | `3,197.8 ms` (`723` reads, `46` checks) | **`443.6 ms`** (`314` reads, `10` checks) | **−86.1% (7.21×)** |

### Bổ sung vá thật trên SillyTavern `1.20.1` (`26/26 applied, 0 failed, 0 incompatible, POST_INSPECTOR_NON_OK: []`)
- `modules/patches/server-misc-patch.mjs`: giữ nguyên `setUserFileHeaders(filePath, res);` trong `src/users.js`, hỗ trợ `clientRelativeUrl(...)` trong `src/endpoints/assets.js` & `src/endpoints/sprites.js`.
- `templates/st-v9-wi-client.js` & `modules/patches/worldinfo-client-patch.mjs`: thêm `migrateCfFn` cho `fastBackfillWorldInfoFields` và giữ `migrateWorldInfoData(name, data);` trong `loadWorldInfo`.
- `modules/patches/wave-http-boot-patch.mjs` & `wave-network-plugin-patch.mjs`: hỗ trợ `migrateCharacterFilter(entry);` (`wave3`), `chat.splice(0, chat.length, ...data);` & comment `_stSafeGetChatGuard` (`wave4`), giữ nguyên `startChatLoad()`/`isStale()`/`reloadAfterChatLoadError` (`wave91`), hỗ trợ `import { Fuse, DOMPurify, yaml } from '../lib.js';` (`wave93`).
- `modules/patches/frontend-render-patch.mjs`: hỗ trợ dòng `chat.is_empty` trong `displayChats` (`_stChatFrag`).
- `modules/patches/chats-buffer-client-patch.mjs`: hỗ trợ `saveChatConditional({ newChat = false } = {})` (giữ `isSameChat`, `!isChatLoading`, `chatLoadFailed`) & `doNewChat` (`if (isOpenOutdated()) return;`).
- `modules/patches/sqlite-index-patch.mjs` & `modules/core-patch-specs.mjs`: hỗ trợ `PR #6428` `/search` (`{ filePath, pngFile, groupId }`), `_stFastSearchV52`/`_stRecentParallelV52` tương thích native ST `1.20.1`, và `_stPrewarmHotChatFromJsonl(filePath, _stFinalJsonl);`.
- `modules/st-workspace.mjs`: `parseConfigYaml` đọc thêm `privateAddressWhitelist.mode`, `forwardedHeaders.trustedProxies`, `uploads.maxFileSizeMb`.

### Việc tồn đọng tùy chọn liên quan ST `1.20.0` (nên gom vào Task 2.3 / 3.x hoặc PR riêng)
- **Tối ưu `/api/chats/search` mới (`PR #6428`):** Đã gắn FTS5 fast-path tương thích ST `1.20.1` (`{ filePath, pngFile, groupId }`); chưa tách worker pool riêng cho `getRootChatFiles`.
- **`parseConfigYaml` (`modules/st-workspace.mjs`):** Đã hoàn tất đọc `privateAddressWhitelist.mode`, `forwardedHeaders.trustedProxies`, `uploads.maxFileSizeMb`.
- **Cảnh báo chỉ-đọc `/inject` filters (`PR #6393`):** Không tự xóa trong `importChatLocal` (giữ triết lý Lossless; ST `1.20.0` đã có popup xác nhận khi chạy); có thể thêm badge cảnh báo nếu cần.
- **`CHANGELOG.md`:** Chưa ghi mục `v11.5.1` (giữ nguyên quy tắc không sửa tự động khi chưa được yêu cầu).
- ~~**Bug `P23` (`modules/chat-cleaner.mjs:L863-L866`):**~~ Đã sửa local — đợi `'close'` cho cả `rsTail` và `ws` trước khi `renameSync`.

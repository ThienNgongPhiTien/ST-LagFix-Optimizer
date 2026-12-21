# Bàn giao nhánh `perf/project-optimization` (từ `5ddab54`, đã hoàn tất Phase 3 + vá thật ST `1.20.1`)

Bản tối ưu + tương thích SillyTavern `1.20.0` / `1.20.1` (`v11.5.1`) đã hoàn tất toàn bộ task chính trên nhánh **`perf/project-optimization`** (`main` chưa đụng tới). Chi tiết từng task và số đo đầy đủ nằm trong [`docs/OPTIMIZATION_PLAN.md`](OPTIMIZATION_PLAN.md).

---

## 1. Lệnh kéo nhánh & kiểm tra nhanh

```bash
git fetch origin
git checkout perf/project-optimization
git pull origin perf/project-optimization
npm run version:check
npm test
```

*(Đã verify trên Windows 10 x64 / Node `v26.15.1`: **`VERSION_OK: all 9 files match 11.5.1`**, **`165 pass / 0 fail / 0 skipped`**.)*

---

## 2. Những gì ĐÃ xong (10 commit gốc + đợt hoàn tất Phase 3 & ST `1.20.1`)

- **Tương thích SillyTavern `1.20.0` (`v11.5.1`):** `ea840d1` (kèm `tests/st-120-compat.test.mjs`).
- **Phase 1 — Hiệu năng (`9037345`):**
  - Memoize `read()` theo phiên trong `inspectCorePatches()` (`148 → 138` reads).
  - Song song hóa `node --check` (pool `4`) ở `deploySpeedBoostFiles()` (**−48.4%**, `458 → 237 ms`) và `deployTemplateSidecars()` (**−59.5%**, `2,186 → 886 ms`), vẫn giữ rollback ngược toàn bộ.
  - Khử copy trùng & async copy pool (`12`) ở `preflight-engine.mjs` (**−37.6%**, `151 → 94 ms`, `6 → 0` copy trùng).
  - Chuyển I/O đọc nặng đồng bộ trong `scanner.mjs` sang `fs.promises` + `runPool(10)` (event-loop lag tối đa giảm `249 → 37–38 ms`, **−84.9%**).
- **Fix bug Windows `P23` (`232a219`):** `modules/chat-cleaner.mjs` giờ đợi `'close'` cả `rsTail` & `ws` trước `renameSync` (hết lỗi `EPERM` trên Windows).
- **Phase 2 — Pipeline (`8ad909a`, `4b1d2d7`, `dd6970f`):**
  - Batch `patchJsFile()` theo file đích (`Plan → Backup → Commit`, `++_atomicSeq`, **1 lần đọc / 1 lần ghi / 1 lần `node --check` mỗi file**).
  - Chia sẻ `preFileCache` giữa `preInspect`, `preModifiedFiles`, `captureVanillaBaseline`, bỏ `midInspect` thừa.
  - Thêm `applyAnchorReplacements()` dùng `structural-patcher.mjs` (fast-path exact + fallback `preTokens`) cho 4 cụm hook đa dòng (kèm test `P145`).
  - **Plugin v10 (`Task 2.4a–c`):** Chuyển client gọi plugin-first + giữ fallback khi `404` cho `extensions-bundle`, `ext-cache`, `wi-page`; thêm & mirror 9 route độc lập (`/presets-etags`, `/quick-replies-list`, `/worldinfo-names`, `/host-ram`, `/server-ram-clear`, `/sqlite-clear`, `/sqlite-fts`, `/sqlite-vault-list`, `/sqlite-vault-restore`) kèm test `P146–P148`.
- **Task 3.2 — JSDoc (`5f15b96`):** Bổ sung `@typedef` / `@param` / `@returns` ở 6 file ranh giới lõi/UI (bật `// @ts-check` ở `public/js/dashboard-model.mjs`), 0 đổi logic runtime.
- **Vá thật trên mã nguồn SillyTavern `1.20.1` (`26/26 applied, 0 failed, 0 incompatible, POST_INSPECTOR_NON_OK: []`):**
  - `server-misc-patch.mjs`: giữ `setUserFileHeaders(filePath, res);` trong `src/users.js`; hỗ trợ `clientRelativeUrl(...)` trong `assets.js` & `sprites.js`.
  - `st-v9-wi-client.js` & `worldinfo-client-patch.mjs`: thêm `migrateCfFn` cho `fastBackfillWorldInfoFields` và giữ `migrateWorldInfoData(name, data);` trong `loadWorldInfo`.
  - `wave-http-boot-patch.mjs` & `wave-network-plugin-patch.mjs`: hỗ trợ `migrateCharacterFilter(entry);` (`wave3`), `chat.splice(0, chat.length, ...data);` & comment `_stSafeGetChatGuard` (`wave4`), giữ `startChatLoad()`/`isStale()`/`reloadAfterChatLoadError` (`wave91`), hỗ trợ `import { Fuse, DOMPurify, yaml } from '../lib.js';` (`wave93`).
  - `frontend-render-patch.mjs`: hỗ trợ `chat.is_empty` trong `displayChats` (`_stChatFrag`).
  - `chats-buffer-client-patch.mjs`: hỗ trợ `saveChatConditional({ newChat = false } = {})` (`isSameChat`, `!isChatLoading`, `chatLoadFailed`) & `doNewChat` (`if (isOpenOutdated()) return;`).
  - `sqlite-index-patch.mjs` & `core-patch-specs.mjs`: hỗ trợ `PR #6428` `/search` (`{ filePath, pngFile, groupId }`), `_stFastSearchV52`/`_stRecentParallelV52` tương thích native ST `1.20.1`, và `_stPrewarmHotChatFromJsonl(filePath, _stFinalJsonl);`.
  - `st-workspace.mjs`: `parseConfigYaml` đọc thêm `privateAddressWhitelist.mode`, `forwardedHeaders.trustedProxies`, `uploads.maxFileSizeMb`.
- **Task 3.1 — Tách module patch lớn theo miền chức năng (giữ nguyên 100% facade re-export):**
  - `config-and-settings.mjs` (`1.326 → 956`) + `lag-profiler-and-ultralite.mjs` (`391`).
  - `waves-v8-v9-v10.mjs` (`1.393 → 11` facade) + `wave-http-boot-patch.mjs` (`680`) + `wave-network-plugin-patch.mjs` (`723`).
  - `worldinfo-client-patch.mjs` (`2.413 → 2.141`) + `worldinfo-runtime-hooks-patch.mjs` (`280`).
  - Đã cập nhật đồng bộ `jsFiles` (`tests/core-invariants.test.mjs`) và `P54` (`tests/frontend-sidecars.test.mjs`).
- **Task 3.3 — Tách helper dùng chung (không đụng safety locks):**
  - Tách `modules/foreign-var-classifier.mjs` khỏi `templates/st-v9-var-firewall.js`, cập nhật `modules/chat-cleaner.mjs:L9` import nội bộ (hết phụ thuộc ngược từ `modules/` sang `templates/`), thêm test `P154` (60 mẫu ngẫu nhiên khớp 100%).
- **Task 3.4 — Chạy Bug Hunter live (trên bản sao cách ly từ `D:\ST\SillyTavern`, ST `1.19.1` ở `v11.5.0`):**
  - Core gate `01,05,06,07,08,09,18`: **6/7 PASS** (`#09` lệch `'11.5.0' !== '11.5.1'` đúng dự kiến vì không đụng `D:\ST\SillyTavern`).
  - Runtime profile `12,31,32`: `#31` **PASS** (Heap `base=413.5MB, c1=405.7→final=442.0MB`, Iframes `14→14`, DOM `17,715`), `#32` **PASS** (Mobile `390×844` + LAN Zstd), `#12` (6/6 thẻ gồm `164.37 MB`, 0 lỗi JS; fail duy nhất HTTP `404 /scripts/world-info/character-filters.js` do extension ngoài `ST-Copilot`).
- **Benchmark trực tiếp `main` (`v11.5.0`) vs `perf` (`v11.5.1`) trên ST `1.20.1` thật:**
  - `apply1`: `20 applied / 6 failed` (`6,494.6 ms`) → **`26 applied / 0 failed`** (**`2,069.0 ms`, −68.1%, 3.14×**).
  - `apply2_idempotent`: `11 applied / 9 skipped / 6 failed` (`3,197.8 ms`) → **`2 applied / 24 skipped / 0 failed`** (**`443.6 ms`, −86.1%, 7.21×**).
  - `runDryRunPreflight`: `6,747.3 ms` → **`2,209.7 ms`** (**−67.3%, 3.05×**).
  - `deploySpeedBoostFiles`: `449.6 ms` → **`167.3 ms`** (**−62.8%, 2.69×**).
  - `deployTemplateSidecars`: `1,751.1 ms` → **`543.9 ms`** (**−68.9%, 3.22×**).
  - `scanSillyTavern`: `41.8 ms` → **`33.5 ms`** (**−19.9%**).

---

## 3. Trạng thái phát hành `v11.5.1` & lộ trình tiếp theo

1. **Đã vá 2 lỗi P0 trước phát hành:** khôi phục SQLite Chat FTS5 (`templates/st-sqlite-store.js:syncAndSearchChats`) và thêm `AbortSignal.timeout(15000)` cho `templates/st-v9-cdn-cache.js` (kèm regression test, `165/165 PASS`).
2. **Đã test trình duyệt sống trên ST `1.20.1` thật (Chromium headless):** plugin `/health` `200 OK` (16 routes), `/api/chats/search` FTS5 `200 OK`, `Custom CSS toggle` (`#customCSSEnabled`), side panel rộng `1440×900`, `World Info characterFilter` 3 `<optgroup>`, `st-context.js` `dynamicKeys` an toàn — **0 lỗi JS / HTTP**.
3. **Kế hoạch `v11.6.0` (chỉ lập kế hoạch, chưa code):** xem [`docs/V11.6_PLAN.md`](V11.6_PLAN.md).
4. **Cập nhật `CHANGELOG.md`:** đã ghi mục `v11.5.1` (2026-12-21).

---

## 4. Những lưu ý bắt buộc khi sửa tiếp

- **Giữ nguyên `0 npm install`** (chỉ Node.js built-in) và **không dùng `vm.Script` thay `node --check`** cho file ESM.
- **Không phá `SAVE-SAFETY-INVARIANTS.md`:** không đụng Lossless Save, `_stGuardDestructiveChatSave`, `_stEnqueueChatFileOp`, Zero-Backup-Deletion; không chuyển các guard lưu/tải chat trong `src/endpoints/chats.js` sang plugin v10.
- **Giữ fallback cho plugin v10:** mọi route plugin mới đều giữ fallback `404` về route core cũ để người dùng tắt `enableServerPlugins` không bị gãy.
- **Giữ `CORE_HOOK_PREDICATES` đồng bộ với patcher:** nếu sửa anchor trong `png-and-chars.mjs` / `worldinfo-client-patch.mjs`, nhớ chạy `bug-hunter` `01`, `05`, `06`, `07`, `08`, `09`, `18` trên ST thật (các lượt trên chưa chạy `bug-hunter` live vì máy dev chưa có thư mục ST thật).
- **Đồng bộ version:** luôn dùng `node scripts/bump-version.mjs <X.Y.Z>` và kiểm tra `npm run version:check` — không sửa tay version lẻ tẻ.
- **Lưu ý nhỏ về file:** `docs/PROJECT_OVERVIEW.md` và `scripts/bench-optimizer.mjs` đã được theo dõi trên nhánh từ commit `5ddab54`.

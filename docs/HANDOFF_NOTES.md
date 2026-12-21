# Bàn giao nhánh `perf/project-optimization` (từ commit `5f15b96`)

Bản tối ưu + tương thích SillyTavern `1.20.0` (`v11.5.1`) đang được phát triển riêng trên nhánh **`perf/project-optimization`** (`main` chưa đụng tới). Chi tiết từng task và số đo đầy đủ nằm trong [`docs/OPTIMIZATION_PLAN.md`](OPTIMIZATION_PLAN.md).

---

## 1. Lệnh kéo nhánh & kiểm tra nhanh

```bash
git fetch origin
git checkout perf/project-optimization
git pull origin perf/project-optimization
npm run version:check
npm test
```

*(Đã verify trên Windows 10 x64 / Node `v26.15.1`: **`VERSION_OK: all 9 files match 11.5.1`**, **`159 pass / 0 fail / 4 skipped`**.)*

---

## 2. Những gì ĐÃ xong (8 commit)

- **Tương thích SillyTavern `1.20.0` (`v11.5.1`):** `ea840d1` (kèm `tests/st-120-compat.test.mjs`).
- **Phase 1 — Hiệu năng (`9037345`):**
  - Memoize `read()` theo phiên trong `inspectCorePatches()` (`148 → 138` reads).
  - Song song hóa `node --check` (pool `4`) ở `deploySpeedBoostFiles()` (**−48.4%**, `458 → 237 ms`) và `deployTemplateSidecars()` (**−59.5%**, `2,186 → 886 ms`), vẫn giữ rollback ngược toàn bộ.
  - Khử copy trùng & async copy pool (`12`) ở `preflight-engine.mjs` (**−37.6%**, `151 → 94 ms`, `6 → 0` copy trùng).
  - Chuyển I/O đọc nặng đồng bộ trong `scanner.mjs` sang `fs.promises` + `runPool(10)` (event-loop lag tối đa giảm `249 → 37–38 ms`, **−84.9%**).
- **Fix bug Windows `P23` (`232a219`):** `modules/chat-cleaner.mjs` giờ đợi `'close'` cả `rsTail` & `ws` trước `renameSync` (hết lỗi `EPERM` trên Windows).
- **Phase 2 — Pipeline (`8ad909a`, `4b1d2d7`, `dd6970f`):**
  - Batch `patchJsFile()` theo file đích (`Plan → Backup → Commit`, `++_atomicSeq`, **1 lần đọc / 1 lần ghi / 1 lần `node --check` mỗi file** — mô phỏng 24 lượt vá lên 5 file: **`1,644 → 273 ms`**, nhanh **~6×**).
  - Chia sẻ `preFileCache` giữa `preInspect`, `preModifiedFiles`, `captureVanillaBaseline`, bỏ `midInspect` thừa.
  - Thêm `applyAnchorReplacements()` dùng `structural-patcher.mjs` (fast-path exact + fallback `preTokens`) cho 4 cụm hook đa dòng trong `waves-v8-v9-v10.mjs` (kèm test `P145`).
  - **Plugin v10 (`Task 2.4a–c`):** Chuyển client gọi plugin-first + giữ fallback khi `404` cho `extensions-bundle`, `ext-cache`, `wi-page`; thêm & mirror 9 route độc lập (`/presets-etags`, `/quick-replies-list`, `/worldinfo-names`, `/host-ram`, `/server-ram-clear`, `/sqlite-clear`, `/sqlite-fts`, `/sqlite-vault-list`, `/sqlite-vault-restore`) kèm test `P146–P148`.
- **Task 3.2 — JSDoc (`5f15b96`):** Bổ sung `@typedef` / `@param` / `@returns` ở 6 file ranh giới lõi/UI (bật `// @ts-check` ở `public/js/dashboard-model.mjs`), 0 đổi logic runtime.

---

## 3. Các task CÒN LẠI để làm tiếp trên nhánh này

1. **`Task 3.1` — Tách các module patch lớn nhất theo miền chức năng:**
   - Top file lớn nhất hiện tại (tại `v11.5.1`): `worldinfo-client-patch.mjs` (`2.380` dòng), `chats-buffer-server-patch.mjs` (`1.652`), `frontend-regex-patch.mjs` (`1.644`), `frontend-render-patch.mjs` (`1.624`), `ram-caches-and-tokens-patch.mjs` (`1.416`), `waves-v8-v9-v10.mjs` (`1.333`), `config-and-settings.mjs` (`1.325`).
   - *(Lưu ý: `optimizer-controller.mjs` chỉ có `872` dòng — xếp thứ 13 — nên tách sau cùng.)*
   - Khi tách, giữ facade re-export để không vỡ import cũ và **cập nhật mảng `jsFiles` trong `tests/core-invariants.test.mjs:L16-L44`**.
2. **`Task 3.3` — Rà soát file tắt mặc định & phụ thuộc chéo:**
   - **`templates/st-v9-var-firewall.js` KHÔNG phải code chết** — đang được `modules/chat-cleaner.mjs:L9` import trực tiếp (`classifyForeignChatVarKey`). Nếu muốn tách riêng thì tách helper đó ra module dùng chung.
   - **`opt_prune_backups` KHÔNG xóa** — là safety lock được 4 unit test khóa cứng.
   - `st-v8-vars-intern.js`, `st-v8-storage-engine.js`, `st-v8-chat-io.js` đang gắn với `save-safety-auditor.mjs` và bộ test save-safety.
3. **`Task 3.4` — Đo profile ST runtime thật:**
   - Chạy **`bug-hunter` kịch bản `12`, `31`, `32`** trên SillyTavern thật để lấy số liệu P95 Long Task / RAM / thời gian mở thẻ trước khi tối ưu thêm sidecar `templates/` hoặc `ST-SpeedBoost`.
4. **Mục tồn đọng tùy chọn từ ST `1.20.0` (mục 5 trong `docs/OPTIMIZATION_PLAN.md`):**
   - Tối ưu `/api/chats/search` mới (`PR #6428`).
   - Đọc các khóa config mới trong `parseConfigYaml` (`privateAddressWhitelist.mode`, `forwardedHeaders.trustedProxies`, `uploads.maxFileSizeMb`).
   - Badge cảnh báo chỉ-đọc `/inject` filters (`PR #6393`).
   - Cập nhật mục `v11.5.1` vào `CHANGELOG.md` khi chốt phát hành.

---

## 4. Những lưu ý bắt buộc khi sửa tiếp

- **Giữ nguyên `0 npm install`** (chỉ Node.js built-in) và **không dùng `vm.Script` thay `node --check`** cho file ESM.
- **Không phá `SAVE-SAFETY-INVARIANTS.md`:** không đụng Lossless Save, `_stGuardDestructiveChatSave`, `_stEnqueueChatFileOp`, Zero-Backup-Deletion; không chuyển các guard lưu/tải chat trong `src/endpoints/chats.js` sang plugin v10.
- **Giữ fallback cho plugin v10:** mọi route plugin mới đều giữ fallback `404` về route core cũ để người dùng tắt `enableServerPlugins` không bị gãy.
- **Giữ `CORE_HOOK_PREDICATES` đồng bộ với patcher:** nếu sửa anchor trong `png-and-chars.mjs` / `worldinfo-client-patch.mjs`, nhớ chạy `bug-hunter` `01`, `05`, `06`, `07`, `08`, `09`, `18` trên ST thật (các lượt trên chưa chạy `bug-hunter` live vì máy dev chưa có thư mục ST thật).
- **Đồng bộ version:** luôn dùng `node scripts/bump-version.mjs <X.Y.Z>` và kiểm tra `npm run version:check` — không sửa tay version lẻ tẻ.
- **Lưu ý nhỏ về file:** `docs/PROJECT_OVERVIEW.md` đã đưa vào `.gitignore` và `scripts/bench-optimizer.mjs` đang giữ local ở máy dev (không có trên nhánh).

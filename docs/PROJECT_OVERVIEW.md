# Tài liệu Kỹ thuật Tổng quan — ST-LagFix Optimizer (`v11.5.1`)

> [!NOTE]
> **Bản chụp tham khảo mốc `v11.5.1` (trước khi tách file ở `v11.5.1`–`v11.5.2`).** Giữ nguyên để tra cứu lịch sử; khi làm việc hoặc sửa code, AI và cộng tác viên **ưu tiên `AGENTS.md`, `GLOSSARY.md`, `docs/V11.6_PLAN.md` và mã nguồn thật**.

> **Nguồn sự thật:** Tài liệu này bám sát 100% mã nguồn hiện có của repository `ST-LagFix-Optimizer` (phiên bản `11.5.1`, `package.json`, `engines.node >= 22.13.0`, giấy phép `CC-BY-NC-4.0`, đã hỗ trợ tương thích SillyTavern `<= 1.19.x` và `1.20.0+`). Không suy diễn tính năng ngoài mã nguồn.

---

## 1. Kiến trúc tổng thể & Luồng chạy

`ST-LagFix Optimizer` là **công cụ chạy độc lập** (KHÔNG phải extension SillyTavern, không được giải nén đè vào thư mục SillyTavern). Nó chạy một HTTP server cục bộ tại `127.0.0.1:8787` (tự động thử cổng kế tiếp tối đa `+25` nếu `EADDRINUSE`), phục vụ giao diện web tiếng Việt trong `public/`, rồi thực hiện quét, sao lưu, vá mã nguồn an toàn và triển khai các sidecar (`templates/`) cùng extension nội bộ (`extensions/ST-SpeedBoost/`) vào thư mục SillyTavern đích.

### 1.1 Sơ đồ luồng kết nối tổng thể

```mermaid
flowchart TD
    L["Chay-ST-Optimizer.bat / .command / .sh"] --> APP["app.mjs<br/>(CLI flags, SessionLogger, openBrowserUrl)"]
    APP --> CTRL["modules/optimizer-controller.mjs<br/>(createOptimizerServer / createOptimizerController)"]
    CTRL --> REG["modules/http-route-registrar.mjs<br/>(createRouteRegistrar, sendJson, readJsonBody)"]

    UI["public/index.html & public/js/*.mjs<br/>(Web UI cục bộ 127.0.0.1:8787)"] <-->|HTTP JSON & /js/*.mjs| CTRL

    CTRL --> MODS["modules/*.mjs<br/>(system-info, scanner, scan-checklist, preflight-engine,<br/>patcher, chat-cleaner, heavy-radar, browser-audit,<br/>save-safety-auditor, telemetry-store, permanent-backup)"]

    MODS --> PATCHES["modules/patches/*.mjs<br/>(config-and-settings, png-and-chars, worldinfo-*,<br/>chats-buffer-*, ram-caches-and-tokens, frontend-*,<br/>server-misc, sqlite-index, waves-v8-v9-v10)"]
    MODS --> SPEC["modules/patch-registry.mjs<br/>& modules/core-patch-specs.mjs"]
    MODS --> PRIM["modules/patch-primitives.mjs<br/>(BackupSession, writeFileAtomic, syntaxCheckJs)"]

    PATCHES --> TPL["templates/*<br/>(36 sidecar JS/MJS & plugin v10)"]
    MODS --> EXT["extensions/ST-SpeedBoost/*<br/>(11 file: extension ST-SpeedBoost & LagLog)"]

    TPL -->|deployTemplateSidecars| ST["Thư mục SillyTavern đích<br/>(server.js, src/, public/, plugins/, config.yaml)"]
    EXT -->|deploySpeedBoostFiles| ST_EXT["SillyTavern/public/scripts/extensions/<br/>third-party/ST-SpeedBoost/"]
    PATCHES -->|patchJsFile + node --check| ST
    PRIM -->|Backup trước khi sửa| BK["SillyTavern/_st_optimizer_backups/<br/>& _st_permanent_backups/"]

    ST --> ST_LAUNCH["Start-Fast-Node.bat / start-fast.sh / Start-Fast-Node.command<br/>(hoặc Start-Bun.* tùy chọn phụ)"]
```

### 1.2 Nguyên tắc đa nền tảng & `0 npm install`

- **Không có `dependencies` hay `devDependencies` trong `package.json`:** Toàn bộ công cụ, unit test (`node --test tests/*.test.mjs`) và Bug Hunter chạy hoàn toàn bằng **Node.js built-in modules** (`node:http`, `node:fs`, `node:path`, `node:crypto`, `node:child_process`, `node:os`, `node:url`, `node:util`, `node:test`, `node:assert/strict`).
- **Tự nhận diện nền tảng trong `modules/system-info.mjs` (`isAndroidEnv()`, `getSystemInfo()`):**
  - **Windows (`Chay-ST-Optimizer.bat`):** Thiết lập `chcp 65001`, kiểm tra `node`, chạy `node app.mjs %*` (tự mở trình duyệt bằng `cmd.exe /c start "" <url>`). Tạo launcher `Start-Fast-Node.bat` (mặc định, tối ưu `NODE_ENV=production` và `UV_THREADPOOL_SIZE` theo CPU) và tùy chọn `Start-Bun.bat`.
  - **macOS (`Chay-ST-Optimizer.command` / `Chay-ST-Optimizer.sh`):** Bổ sung `PATH` cho Homebrew Apple Silicon (`/opt/homebrew/bin`), Intel (`/usr/local/bin`), Bun, Volta, FNM, ASDF, Mise và nạp NVM (`~/.nvm/nvm.sh`). Tự mở trình duyệt qua `open <url>`. Tạo launcher `Start-Fast-Node.command` / `start-fast.sh` và `Start-Bun.command` / `start-bun.sh`.
  - **Android Termux (`Chay-ST-Optimizer.sh`):** Phát hiện qua `TERMUX_VERSION`, `ANDROID_ROOT`, hoặc `/data/data/com.termux/files/home`; mở trình duyệt qua `termux-open-url` nếu có. Hướng dẫn chạy `bash start-fast.sh` (tích hợp `termux-wake-lock` + trần RAM V8 chống Android kill ngầm).
  - **Linux / Unix (`Chay-ST-Optimizer.sh`):** Mở trình duyệt qua `xdg-open <url>`.
- **Hỗ trợ cờ CLI của `app.mjs`:**
  - `--no-open` (hoặc `ST_NO_OPEN=1`): Không tự mở trình duyệt.
  - `--no-log-file` (hoặc `ST_NO_LOG_FILE=1`): Dùng `createNoopLogger()` thay cho `SessionLogger`.
  - `--port=<số>`: Chỉ định cổng bắt đầu (mặc định `8787`, tự dò lên đến `START_PORT + 24`).
- **Đóng gói phát hành & CI (`.github/workflows/`):**
  - `.github/workflows/test.yml`: Chạy trên Node.js `26` — `node scripts/bump-version.mjs --check` và `node --test tests/*.test.mjs`.
  - `.github/workflows/codeql.yml`: Quét bảo mật CodeQL (`javascript-typescript`) mỗi push/PR vào `main` và lịch hàng tuần.
  - `.github/workflows/release.yml`: Khi đẩy tag `v*.*.*`, kiểm tra khớp `package.json`, chạy unit test, đóng gói zip sạch qua `scripts/pack-release-zip.py` kèm file `.sha256` và `actions/attest-build-provenance@v2`, rồi đăng lên GitHub Release.

---

## 2. Bản đồ chi tiết từng thư mục (`Codebase Map`)

### 2.1 Thư mục gốc & Launchers / Tài liệu

| Đường dẫn | Vai trò |
| :--- | :--- |
| `app.mjs` | Entry point khởi động HTTP server cục bộ (`createOptimizerServer`), parse CLI flags (`--no-open`, `--no-log-file`, `--port=`), tự mở trình duyệt đa nền tảng. |
| `package.json` | Khai báo metadata (`version: "11.5.1"` là nguồn gốc duy nhất), `"type": "module"`, `engines.node >= 22.13.0`, 5 npm scripts (`start`, `test`, `bug-hunter`, `version:check`, `version:bump`). Không có dependency ngoài. |
| `Chay-ST-Optimizer.bat` / `.command` / `.sh` | Trình khởi chạy Optimizer 1-click cho Windows / macOS / Termux & Linux. |
| `Chay-San-Bug.bat` / `.command` / `.sh` | Trình khởi chạy Bug Hunter: không tham số hoặc `--ui`/`--web` mở `bug-hunter/web-server.mjs`; có tham số khác chạy CLI `bug-hunter/run.mjs`. |
| `README.md` | Hướng dẫn người dùng cuối (Windows, Android Termux, cập nhật, xuất 2 loại log). |
| `GLOSSARY.md` | Từ điển 15 khái niệm/seam kiến trúc nội bộ (`ChatDomLifecycle`, `StreamRenderer`, `ClosedDomLifecycle`, `Lossless Stream Save`, `ConsoleLogShield`,...). |
| `SAVE-SAFETY-INVARIANTS.md` | Hợp đồng bất khả xâm phạm về dữ liệu save chat & backup (Lossless Save, chống ghi đè, Zero-Backup-Deletion). |
| `CONTRIBUTING.md` | Quy trình branch/PR, quy ước SemVer (`bump-version.mjs`), quy tắc phát hành. |
| `SECURITY.md` | Cam kết bảo mật, không đụng `secrets.json`, cách đối chiếu SHA-256 file zip. |
| `CHANGELOG.md` | Lịch sử chi tiết các phiên bản. |
| `LICENSE` | Giấy phép `CC BY-NC 4.0`. |

### 2.2 Thư mục `modules/` (24 file gốc + 15 file trong `modules/patches/` = 39 file)

#### `modules/*.mjs` (Core Engine & Services)

| Đường dẫn | Vai trò | Hàm / Export chính | Phụ thuộc chính |
| :--- | :--- | :--- | :--- |
| `modules/browser-audit.mjs` | Kiểm tra môi trường trình duyệt/GPU, phân tích GPU log, chỉnh/rollback Windows GPU Preference Registry, tạo shortcut trình duyệt mượt. | `mergeGpuPreferenceValue`, `parseRegistryGpuPreferencesOutput`, `auditBrowserEnvironment`, `analyzeGpuLog`, `applyBrowserGpuPreference`, `rollbackBrowserGpuPreference`, `createSmoothBrowserShortcut`, `classifyLiveBrowserProbe` | `node:fs`, `node:path`, `node:child_process`, `node:os` |
| `modules/chat-cleaner.mjs` | Phân tích, làm sạch (`lossless`/`smart`), sửa định dạng `.jsonl`, import chat local và quét/dọn metadata ngoại lai trong chat. | `inspectChatJsonl`, `cleanChatJsonl`, `repairChatJsonlFormat`, `browseJsonlWindowsFile`, `listCharactersForLocalImport`, `importChatLocal`, `scanForeignChatMetadata`, `cleanForeignChatMetadata` | `node:fs`, `node:readline`, `node:path`, `./st-workspace.mjs` |
| `modules/core-patch-inspector.mjs` | Kiểm tra trạng thái thực tế của từng bản vá lõi trên thư mục SillyTavern đích (`already_applied` / `needs_patch` / `incompatible`). | `sidecarUpToDate`, `readTextSafe`, `inspectCorePatches` | `./st-workspace.mjs`, `./core-patch-specs.mjs` |
| `modules/core-patch-specs.mjs` | Single Source of Truth ánh xạ `patchId` → danh sách template sidecar (`CORE_PATCH_SIDECARS`) và hàm kiểm tra hook (`CORE_HOOK_PREDICATES`). | `CORE_PATCH_SIDECARS`, `needsSafeExtDeletePatch`, `getPatchSidecarSpecs`, `collectAllShippedSidecarTargets`, `arePatchSidecarsUpToDate`, `CORE_HOOK_PREDICATES`, `isCoreHookApplied`, `hasCoreHookPredicate` | `./st-workspace.mjs` |
| `modules/heavy-radar.mjs` | Radar chỉ-đọc phát hiện extension/script nặng, `st-chatu8-BREAK`, script rò rỉ console, cặp extension trùng lặp. | `scanHeavyCulprits` | `node:fs`, `node:path`, `./st-workspace.mjs` |
| `modules/http-route-registrar.mjs` | Bộ đăng ký route HTTP fail-fast (chặn trùng `METHOD /path`), đọc/kiểm tra JSON body và gửi response JSON `no-store`. | `sendJson`, `readJsonBody`, `createRouteRegistrar` | Built-in Node HTTP |
| `modules/logger.mjs` | Ghi nhật ký phiên ra `logs/ST-LagFix-Log-*.log`, đọc/liệt kê/mở thư mục log, tự động ẩn thông tin nhạy cảm; export `TOOL_VERSION` từ `package.json`. | `TOOL_VERSION`, `SessionLogger` | `node:fs`, `node:path`, `node:child_process` |
| `modules/optimizer-controller.mjs` | Bộ điều phối HTTP API & static `/js/*.mjs` + `index.html`, cho phép inject dependency khi test. | `clampServerRamMB`, `createNoopLogger`, `createOptimizerController`, `createOptimizerServer` | Tất cả module dịch vụ trong `modules/`, `http-route-registrar.mjs`, `server-ram-policy.mjs` |
| `modules/patch-primitives.mjs` | Các nguyên thủy an toàn cho patch engine: đọc template, ghi file nguyên tử, kiểm tra `node --check`, quản lý `BackupSession`, triển khai sidecar/extension có rollback ngược. | `BACKUP_ROOT_NAME`, `readTemplateText`, `makeTimestampId`, `writeFileAtomic`, `assertInsideRoot`, `syntaxCheckJs`, `BackupSession`, `patchJsFile`, `listBackups`, `restoreBackup`, `deploySpeedBoostFiles`, `deployTemplateSidecars` | `node:fs`, `node:path`, `node:child_process`, `./st-workspace.mjs` |
| `modules/patch-registry.mjs` | Danh mục chuẩn toàn bộ bản vá (`PATCH_REGISTRY`), thứ tự phụ thuộc topo (`dependsOn`), ánh xạ status inspector và tập file đích. | `PATCH_REGISTRY`, `PATCH_REGISTRY_MAP`, `PATCH_INSPECTOR_STATUS_KEY`, `CORE_CLEAN_REINSTALL_IDS`, `getPatchDescriptor`, `resolvePatchOrder`, `collectTargetFiles` | `./core-patch-specs.mjs`, `./st-workspace.mjs` |
| `modules/patcher.mjs` | Điều phối áp dụng các bản vá theo nhóm, Clean-Base Recovery, rollback file lỗi, cập nhật `_st_lagfix_state.json`, tạo backup vĩnh viễn. | `applyOptimizations`, `cleanReinstallOptimizations`, re-export backup/profiler/ultra-lite helpers | `./st-workspace.mjs`, `./patch-primitives.mjs`, `./permanent-backup.mjs`, `./patch-registry.mjs`, `./core-patch-inspector.mjs`, `./vanilla-baseline.mjs`, `./patches/*` |
| `modules/permanent-backup.mjs` | Kho sao lưu vĩnh viễn (`_st_permanent_backups/`), mặc định không bao giờ tự xóa, giới hạn kích thước/số lượng tùy chọn. | `PERMANENT_BACKUP_DIR_NAME`, `DEFAULT_PERMANENT_MAX_BYTES`, `DEFAULT_PERMANENT_MAX_MB`, `DEFAULT_PERMANENT_MAX_COUNT`, `resolvePermanentBackupMaxCount`, `prunePermanentBackupsByCount`, `resolvePermanentBackupCap`, `createPermanentBackup`, `listPermanentBackups`, `restorePermanentBackup`, `deletePermanentBackup` | `node:crypto`, `node:fs`, `./patch-primitives.mjs`, `./st-workspace.mjs` |
| `modules/plain-glossary.mjs` | Danh sách thuật ngữ tiếng Việt hiển thị trong UI (`/api/glossary`), chấm điểm hiệu năng và đề xuất tự sửa. | `GLOSSARY_TERMS`, `gradePerformanceMetrics`, `buildAutoFixSuggestions` | Không phụ thuộc file khác |
| `modules/png-utils.mjs` | Đọc/ghi JSON metadata trong thẻ nhân vật PNG bằng `crc32Fast`. | `crc32Fast`, `readCardJsonFast`, `readCardJsonFastFromFile`, `writeCardJsonToPng` | `node:fs`, `node:zlib` |
| `modules/preflight-engine.mjs` | Mô phỏng chạy toàn bộ bản vá trong sandbox tạm (`os.tmpdir()`), 0 ghi byte vào thư mục ST thật, kiểm tra parity giữa patcher & inspector. | `runDryRunPreflight` | `./st-workspace.mjs`, `./patch-registry.mjs`, `./core-patch-specs.mjs`, `./patcher.mjs`, `./core-patch-inspector.mjs` |
| `modules/save-safety-auditor.mjs` | Kiểm toán 8 điểm an toàn Save & Backup (<3s), không sửa file người dùng. | `runSaveSafetyAudit` | `./st-workspace.mjs`, `./core-patch-inspector.mjs`, `../templates/st-sqlite-store.js` |
| `modules/scan-checklist.mjs` | Tổng hợp thuần bộ nhớ (0 `node:fs`/`node:path`) từ `facts` thành checklist chẩn đoán và điểm sức khỏe (`0–100`). | `parseCapacityToMB`, `computeHealthScore`, `synthesizeScanChecklist` | Thuần JS, không import I/O |
| `modules/scanner.mjs` | Thu thập dữ liệu thực tế trên đĩa (`collectWorkspaceFacts`) rồi gọi `synthesizeScanChecklist` để tạo báo cáo quét ST. | `scanSillyTavern`, `walkTavernHelperScripts`, re-export `parseConfigYaml`, `listUserHandles`, `sidecarUpToDate`, `parseCapacityToMB`, `synthesizeScanChecklist`, `computeHealthScore` | `./st-workspace.mjs`, `./core-patch-inspector.mjs`, `./scan-checklist.mjs`, `./system-info.mjs`, `./png-utils.mjs` |
| `modules/server-ram-policy.mjs` | Bảng chính sách 5 kho cache RAM server & biên giới hạn RAM V8 chuẩn dùng chung giữa Optimizer và SillyTavern. | `COMPILE_CACHE_DIR_NAME`, `getCompileCacheDir`, `computeServerRamBounds`, `clampServerRamMB`, `getServerCachePolicy`, ... | Không phụ thuộc I/O nặng |
| `modules/st-workspace.mjs` | Parse `config.yaml` (0 dependency YAML), liệt kê user handle, chặn path traversal, danh sách file `ST_SPEEDBOOST_FILES`. | `parseConfigYaml`, `listUserHandles`, `sanitizeUserHandle`, `ST_SPEEDBOOST_FILES`, `resolveStWorkspace` | `node:fs`, `node:path` |
| `modules/structural-patcher.mjs` | Tokenizer JS & bộ tìm khối hàm/câu lệnh theo cấu trúc (thay thế anchor chuỗi cứng dễ vỡ khi ST đổi code). | `tokenizeJs`, `findFunctionBlock`, `findStatementAnchor` | Thuần JS |
| `modules/system-info.mjs` | Đo CPU/RAM/GPU/ổ đĩa, phát hiện Android/Bun/Node, tự tìm thư mục ST, duyệt thư mục, cài đặt Bun tự động. | `isAndroidEnv`, `detectBun`, `installBun`, `getSystemInfo`, `isAndroidSdcardPath`, `computeRecommendations`, `browseWindowsFolder`, `autoFindSillyTavern`, `listDirectoryChildren` | `node:os`, `node:fs`, `node:child_process`, `node:path` |
| `modules/telemetry-store.mjs` | Lưu/đọc tóm tắt số liệu đo hiệu năng cục bộ (gắn nhãn `surface`: `home`/`chat`), tái sử dụng `sanitizeTelemetrySnapshot` từ plugin v10. | `sanitizeTelemetrySnapshot`, `getTelemetryFilePath`, `isEligibleAutoBaseline`, `appendTelemetrySnapshot`, `readTelemetrySummary`, `markTelemetryBaseline` | `../templates/st-v10-server-plugin.mjs` |
| `modules/vanilla-baseline.mjs` | Quản lý `_st_vanilla_baseline/` & `_st_lagfix_state.json`, khôi phục mã gốc sạch từ git `HEAD` hoặc bản vault đã chụp khi Clean-Base Upgrade. | `VANILLA_BASELINE_DIR`, `LAGFIX_STATE_FILE`, `normalizeCoreRelPath`, `isSafeCoreCodeRelPath`, `isLikelyStLagFixModified`, `sha256Normalized`, `hasGitRepo`, `readStPackageVersion`, `captureVanillaBaseline`, `resolveCleanCoreSource`, `prepareCleanCoreFiles`, `loadLagFixState`, `saveLagFixState` | `node:fs`, `node:path`, `node:crypto`, `node:child_process` |

#### `modules/patches/*.mjs` (15 module bản vá)

| Đường dẫn | Vai trò | Hàm / Export chính | Phụ thuộc chính |
| :--- | :--- | :--- | :--- |
| `modules/patches/config-and-settings.mjs` | Xử lý `config.yaml`, tạo `Start-Fast-Node.*`/`Start-Bun.*`, cài/nâng cấp `ST-SpeedBoost`, vá `settings.json` (CoT ReDoS, dead cache, render depth, UI lite, tắt profiler/script trùng), dọn TMN preset, `toggleUltraLiteMode`, `installLagProfiler`/`removeLagProfiler`. | `updateConfigYamlText`, `applyConfigAndSettingsPatches`, `applyMaintenancePatches`, `installLagProfiler`, `removeLagProfiler`, `toggleUltraLiteMode` | `patch-primitives.mjs`, `server-ram-policy.mjs`, `st-workspace.mjs` |
| `modules/patches/png-and-chars.mjs` | Triển khai `patch_png_simd`, `patch_quickreply_list`, `patch_characters_cache` (tương thích ST `1.20.0` `cache.deleteFile` PR `#6342`), `patch_png_workers`. | `applyPngAndCharsPatches` | `patch-primitives.mjs`, `core-patch-specs.mjs` |
| `modules/patches/worldinfo-patches.mjs` | Facade mỏng gọi `patchWorldInfoServer` → `patchWorldInfoClient`. | `applyWorldInfoPatches` | `worldinfo-server-patch.mjs`, `worldinfo-client-patch.mjs` |
| `modules/patches/worldinfo-server-patch.mjs` | Vá `src/endpoints/worldinfo.js` (endpoint tối ưu + chính sách 5 kho cache RAM). | `patchWorldInfoServer` | `patch-primitives.mjs`, `server-ram-policy.mjs` |
| `modules/patches/worldinfo-client-patch.mjs` | Vá `public/scripts/world-info.js` (Map/Collator, Aho-Corasick, Virtual List, scroller cache, lazy `characterFilter` hỗ trợ cả ST `1.19` lẫn 3 `<optgroup>` + `appendMissingItems` của ST `1.20.0` PR `#5666`). | `patchWorldInfoClient` | `patch-primitives.mjs`, `core-patch-specs.mjs` |
| `modules/patches/chats-and-tokens.mjs` | Facade mỏng điều phối `patchChatsBufferServer`, `patchChatsBufferClient`, tokenizer, RAM caches, lazy OpenAI presets, Macros 2.0. | `applyChatsAndTokensPatches` | `chats-buffer-*-patch.mjs`, `ram-caches-and-tokens-patch.mjs` |
| `modules/patches/chats-buffer-server-patch.mjs` | Vá `src/endpoints/chats.js`: lá chắn chống mất save (`_stGuardDestructiveChatSave`), `_stCheckChatIntegritySafe` đa chữ ký (2-arg ST `<=1.19` & 3-arg `BigIntStats` PR `#6389`), bảo toàn `isNewChat` (PR `#6330`), snapshot `chat_pre_overwrite_` (PR `#5980`), `is_empty` (PR `#6484`), hàng đợi khóa file (`_stEnqueueChatFileOp`), retry EPERM/EBUSY, streaming `/api/chats/st-save-stream`. | `patchChatsBufferServer` | `patch-primitives.mjs`, `core-patch-specs.mjs` |
| `modules/patches/chats-buffer-client-patch.mjs` | Vá `public/script.js` cho lưu/nạp chat streaming lossless (tương thích ST `1.20.0`: `new_chat`, `reloadAfterChatLoadError`, `SAVE_CHAT_HARD_TIMEOUT` PR `#5983`, `isOpenOutdated` PR `#6330`), estimator MVU/metadata, khóa thứ tự `selectCharacterById`. | `patchChatsBufferClient` | `patch-primitives.mjs`, `core-patch-specs.mjs` |
| `modules/patches/ram-caches-and-tokens-patch.mjs` | Vá `tokenizers.js`, `worldinfo.js`, `settings.js`, `thumbnails.js`, `presets.js`, `openai.js`, `MacroEngine/Lexer/Parser`. | `applyTokenizerCachePatch`, `applyRamCachesPatch`, `applyOpenAiPresetsLazyPatch`, `applyMacros2PerfPatch` | `patch-primitives.mjs`, `core-patch-specs.mjs` |
| `modules/patches/frontend-and-server.mjs` | Facade mỏng (`9` dòng) gọi render patch, server misc, ext fetch hooks. | `applyFrontendAndServerPatches` | `frontend-render-patch.mjs`, `server-misc-patch.mjs` |
| `modules/patches/frontend-render-patch.mjs` | Vá toàn diện luồng render 60/120Hz trên `public/script.js` (tính `depth` O(depth) cả tin nhắn ẩn khớp ST `1.20.0` PR `#6455`), `PromptManager.js`, `extensions.js`, `keyboard.js`, `expressions/index.js`, `a11y.js`,... | `applyFrontendRenderPatch` | `patch-primitives.mjs`, `frontend-regex-patch.mjs`, `structural-patcher.mjs` |
| `modules/patches/frontend-regex-patch.mjs` | Vá `regex/engine.js` và `regex/index.js` bằng matcher cấu trúc (`findFunctionBlock`) kèm kiểm tra bất biến ngữ nghĩa. | `patchRegexEngine`, `patchRegexUi` | `patch-primitives.mjs`, `structural-patcher.mjs` |
| `modules/patches/server-misc-patch.mjs` | Vá `server-main.js`, `util.js` (giữ nguyên `removeOldBackups` regex timestamp PR `#6343` & `async readFirstLine` PR `#6472` của ST `1.20.0`), `webpack-serve.js`, `assets.js`, `sprites.js`, `extensions.js` (safe delete Windows), `stats.js`, `users.js`, và hoàn nguyên fetch hook extension bên thứ ba. | `applyServerMiscPatch`, `applyExtFetchHooksPatch` | `patch-primitives.mjs`, `core-patch-specs.mjs` |
| `modules/patches/sqlite-index-patch.mjs` | Triển khai `templates/st-sqlite-store.js` và móc SQLite L2 (`is_empty` parity PR `#6484`) + FTS5 + lá chắn Save (khớp `new_chat` PR `#6330`) vào các endpoint ST. | `applySqliteIndexPatch` | `patch-primitives.mjs`, `core-patch-specs.mjs` |
| `modules/patches/waves-v8-v9-v10.mjs` | Triển khai các đợt kiến trúc `v8` (4 wave), `v9` (3 wave) và plugin server `v10` kèm các hook vào `server.js`, `src/`, `public/`. | `applyWavePatches` | `patch-primitives.mjs`, `core-patch-specs.mjs`, `structural-patcher.mjs` |

### 2.3 Thư mục `public/` (Web UI Optimizer — 8 file)

| Đường dẫn | Vai trò | Hàm / Export chính | Phụ thuộc chính |
| :--- | :--- | :--- | :--- |
| `public/index.html` | Giao diện chính tiếng Việt (chẩn đoán phần cứng, checklist, cấu hình RAM Server, công cụ chat `.jsonl`, Heavy Radar, trình duyệt/GPU, v10 Preflight/Telemetry, modal Backup & Log). | Trang HTML duy nhất | Nạp `public/js/main.mjs` |
| `public/js/api-client.mjs` | Helper escape HTML và gọi `fetch` JSON tới API cục bộ. | `esc`, `api` | Browser `fetch` |
| `public/js/dashboard-model.mjs` | Hàm thuần tính nhãn giao diện theo nền tảng, clamp input RAM Server, điểm sức khỏe. | `getPlatformUi`, `formatServerRamSub`, `clampServerRamInput`, `getScoreColor`, ... | Không phụ thuộc I/O |
| `public/js/main.mjs` | Controller giao diện chính: quản lý state, quét ST, chọn mục tối ưu, áp dụng/cài sạch, tạo Bun launcher, Ultra-Lite, khôi phục backup. | ES module entry | `api-client.mjs`, `dashboard-model.mjs`, `modals.mjs`, `chat-tools-panel.mjs`, `browser-panel.mjs`, `v10-panels.mjs` |
| `public/js/modals.mjs` | Quản lý hộp thoại Backup tạm & Permanent Vault (tùy chọn bật/giới hạn MB), xem/tải Log, bảng thuật ngữ (Glossary), hướng dẫn. | `getPreferredPermanentEnabled`, `setPreferredPermanentEnabled`, `getPreferredPermanentCapMB`, `setPreferredPermanentCapMB`, ... | `api-client.mjs` |
| `public/js/chat-tools-panel.mjs` | Giao diện dọn/sửa định dạng `.jsonl`, import chat local, quét/dọn metadata ngoại lai, Heavy Radar. | `loadChatImportCharacters`, `renderForeignMetaScan`, `initChatToolsPanel` | `api-client.mjs` |
| `public/js/browser-panel.mjs` | Chạy live probe GPU trình duyệt, phân tích GPU log, bật/rollback Windows GPU Preference, tạo shortcut trình duyệt mượt. | `runBrowserLiveProbe`, `refreshBrowserGpuPanel`, `initBrowserPanel` | `api-client.mjs` |
| `public/js/v10-panels.mjs` | Hiển thị kết quả Preflight Dry-Run (xanh/vàng/đỏ), kiểm toán an toàn Save 8 điểm, bảng so sánh Telemetry trước/sau (gắn nhãn `surface`). | `renderPreflightResult`, `renderSaveSafetyAudit`, `renderTelemetrySummary`, `refreshTelemetrySummary`, ... | `api-client.mjs` |

### 2.4 Thư mục `extensions/ST-SpeedBoost/` (Extension tiêm vào SillyTavern — 11 file)

| Đường dẫn | Vai trò | Hàm / Export chính | Phụ thuộc chính |
| :--- | :--- | :--- | :--- |
| `extensions/ST-SpeedBoost/manifest.json` | Manifest chuẩn extension SillyTavern (`loading_order: 1`, `auto_update: false`, `version: "11.5.1"`). | Metadata JSON | ST Extension Loader |
| `extensions/ST-SpeedBoost/index.js` | Điểm vào IIFE của extension: nạp `localStorage` prefs (`st_speedboost_prefs_v2`), khởi tạo LagProfiler, runtime guards, viewport, Steady-Read, editor booster, drawer UI. | Không export (self-boot) | Toàn bộ module JS cùng thư mục |
| `extensions/ST-SpeedBoost/style.css` | Styles cho drawer ST-SpeedBoost, virtual `content-visibility` có kiểm soát (`.st-mes-cv-virt`), pill Steady-Read, LagLog toast, GPU Lite mode. | CSS | Được ST nạp tự động theo manifest |
| `extensions/ST-SpeedBoost/chat-viewport.js` | Chủ sở hữu duy nhất `#chat` `MutationObserver` (`__ST_CHAT_DOM_OWNER__ = 'ST-SpeedBoost'`), virtualize tin nhắn cũ (>12 tin), dựng lười `<iframe>` ngoài màn hình (chừa 2 tin mới nhất), tích hợp `sweepChatMediaBlobs`. | `RECENT_UNVIRTUALIZED_MES_COUNT`, `CV_VIRT_MIN_MES_COUNT`, `CV_VIRT_KEEP_RECENT`, `isInNewestMessages`, `createChatViewportController`, ... | `templates/st-v8-media-lru.js` (runtime global) |
| `extensions/ST-SpeedBoost/drawer-ui.js` | Dựng giao diện drawer điều khiển trong mục Extensions của ST (công tắc tính năng, thống kê, hộp đen TabResetForensics, ủy quyền panel RAM cho `server-ram-panel.js`). | `createDrawerUi` | `server-ram-panel.js` |
| `extensions/ST-SpeedBoost/server-ram-panel.js` | Panel chỉnh trần RAM Server, 5 thanh trượt kho cache theo `cache_policy`, quét đĩa, tóm tắt SQLite L2, tìm kiếm FTS5 và khôi phục Vault. | `resolveServerCachePolicy`, `computeServerCacheCapsFromPolicy`, `getServerCacheBoundsFromPolicy`, ... | API `/api/worldinfo/host-ram`, `/api/worldinfo/server-ram`, SQLite routes |
| `extensions/ST-SpeedBoost/runtime-guards.js` | Bộ bảo vệ runtime: `ConsoleLogShield` (bọc `console.log` chống rò rỉ RAM WorldBook/chuỗi lớn), `TabRamWarning` (cảnh báo trước ngưỡng ~4 GB V8), `TabAntiResetGuard` (Web Lock keepalive), `TabResetForensics`, `SaveSettingsGuard`, `PerfHud`, `TelemetryReporter`, `FreeCropHook`, `HiddenPopperGuard`. | `installStyleNoopGuard`, `installConsoleLogShield`, `installTabRamWarning`, `installThirdPartyRuntimeGuards`, `createToastrPerfSync`, `installSaveSettingsGuard`, `installTabAntiResetGuard`, `installTabResetForensics`, `createPerfHudController`, `createTelemetryReporter`, `installFreeCropHook`, `installHiddenPopperGuard` | Browser APIs (`localStorage`, `navigator.locks`, `performance.memory`) |
| `extensions/ST-SpeedBoost/profiler.js` | Bộ ghi `LagLog` tích hợp (`ST-LiveLag-Report-*.log`): theo dõi Long Tasks ≥500ms, frame drop, API chậm, ẩn khi mượt, xuất file `.log` không chứa PII/API key. | `initLagProfiler` | Browser `PerformanceObserver` |
| `extensions/ST-SpeedBoost/stream-steady-read.js` | Chế độ `Steady-Read` tùy chọn (`prefs.streamSteadyRead`, mặc định `false`): giữ đứng dòng chữ (`0px` drift) khi AI stream, hiện pill nổi khi đang tạo chữ. | `createStreamSteadyReadController` | DOM `#chat` |
| `extensions/ST-SpeedBoost/editor-booster.js` | Tăng tốc trình soạn thảo Regex / WorldBook / Prompt: thu gọn chuỗi Base64 nặng (`foldBase64InText`/`unfoldBase64InText`), đếm dòng nhanh. | `fmtSize`, `countLinesFast`, `foldBase64InText`, `unfoldBase64InText`, `hasAnyBase64Blob`, ... | Thuần JS / DOM |
| `extensions/ST-SpeedBoost/large-import.js` | Nút nhập file chat `.jsonl` lớn trực tiếp từ UI SillyTavern. | `installLargeChatImportButton` | DOM ST |

### 2.5 Thư mục `templates/` (Sidecar & Plugin tiêm vào ST — 36 file)

Toàn bộ file trong `templates/` được sao chép sang SillyTavern theo ánh xạ trong `modules/core-patch-specs.mjs` (`CORE_PATCH_SIDECARS`). Mỗi file chỉ có **1 wave sở hữu duy nhất**.

| Đường dẫn | Vai trò | Hàm / Export chính | Phụ thuộc chính |
| :--- | :--- | :--- | :--- |
| `templates/st-png-encode.js` | Encoder PNG dùng Buffer zero-copy & CRC32 nhanh (`src/png/encode.js`). | `default encode` | Node `Buffer` |
| `templates/st-character-card-parser.js` | Đọc/ghi metadata thẻ nhân vật PNG nhanh (`src/character-card-parser.js`). | `write`, `read`, `parse` | `./png/encode.js` (trong ST) |
| `templates/st-card-worker.js` | Worker thread (`node:worker_threads`) parse thẻ PNG đa nhân (`src/png/card-worker.js`). | Worker script (không export) | `node:worker_threads` |
| `templates/st-sqlite-store.js` | Kho chỉ mục SQLite L2 (`node:sqlite` / `bun:sqlite`), WAL, FTS5 contentless, tự phục hồi, và `guardChatSizeDropFile` (`_safety_protected/`). | `guardChatSizeDropFile`, `createSqliteStore`, `stSqliteStore` | Built-in `node:sqlite` / `bun:sqlite` |
| `templates/st-v8-wi-engine.js` | Engine World Info Aho-Corasick + LRU + scan memo. | `StV8AhoCorasick`, `getOrBuildWiIndex`, `scanTextWithCache`, ... | Thuần JS |
| `templates/st-v8-token-engine.js` | Route backend gom lô đếm token. | `processTokenBatchRequest`, `registerV8TokenBatchRoute` | Express router (trong ST) |
| `templates/st-v8-token-client.js` | Client đếm token LRU + gom lô OpenAI messages + prewarm. | `getGlobalTokenLru`, `setGlobalTokenLru`, `getCachedOpenAIMsg`, `batchCountOpenAIMessages`, ... | `fetch` |
| `templates/st-v8-stream-renderer.js` | Render streaming tăng dần `O(T)` gom theo rAF, tự gỡ wrapper `<content>`/`<story>`/`<response>`/`<maintext>`. | `splitSafeStreamBlocks`, `ensureStreamBlockSpacingStyle`, `flushStreamStateNow`, `clearStreamState`, ... | Browser DOM |
| `templates/st-v8-storage-engine.js` | Backend delta-save chat (`/api/chats/st-v8-delta`, chỉ dùng khi bật tường minh; hỗ trợ `checkChatIntegrity` 3-arg `BigIntStats` ST `1.20.0` PR `#6389`). | `processChatDeltaSave`, `registerV8ChatDeltaRoute` | Node `fs`, ST lock queue |
| `templates/st-v8-chat-io.js` | Client theo dõi đồng bộ delta-save chat (mặc định tắt để giữ lossless save chuẩn). | `invalidateDeltaChatState`, `recordFullChatSynced`, `tryDeltaSaveChat` | `fetch` |
| `templates/st-v8-settings-engine.js` | Backend nhận deep-diff delta patch cho `settings.json` (`/api/settings/st-v8-patch`). | `applySettingsDeltaPatch`, `createIncrementalSettingsSerializer`, `registerV8SettingsPatchRoute` | Node `fs` |
| `templates/st-v8-settings-client.js` | Coordinator phía client: tạo baseline `prevHashes`, `prevStringRefs`, `extDeepSigs` và gửi delta patch nhẹ cho `settings.json`. | `SettingsSaveCoordinator`, `createSettingsSaveCoordinator`, `primeSettingsBaseline`, ... | `fetch` |
| `templates/st-v8-boot-engine.js` | Backend cache manifest extension khi boot (tích hợp `resolveManifestInExtensionDir` theo `realpathSync` chặn symlink `manifest.json` thoát thư mục, khớp PR `#6369`). | `clearBootManifestCache`, `collectExtensionManifests`, `registerV8BootRoutes` | Node `fs` |
| `templates/st-v8-http-engine.js` | Cache RAM/ETag cho static assets + manifest handler dùng chung giữa core & plugin v10. | `isLoopbackIp`, `buildWeakEtag`, `createStaticRamCache`, `buildAssetManifest`, `createAssetManifestHandler`, ... | Node `fs` / `http` |
| `templates/st-v8-media-lru.js` | Quản lý LRU cho `blob:` URL ảnh trong `#chat`, bảo vệ ảnh `st-chatu8`. | `decodeDataImageUri`, `isChatu8ManagedImage`, `MediaBlobLru`, `getMediaBlobLruInstance`, `sweepChatMediaBlobs`, ... | Browser DOM |
| `templates/st-v8-ext-loader.js` | Lập lịch nạp extension song song theo DAG, giữ thứ tự nối tiếp cho các extension nhạy cảm (`JS-Slash-Runner`, `TavernHelper`, `LittleWhiteBox`, `ST-Prompt-template`, `st-memory-enhancement`). | `SERIAL_SENSITIVE_EXT_RE`, `isSerialSensitiveExtension`, `planExtensionLoad`, ... | Thuần JS |
| `templates/st-v8-event-lanes.js` | Phân làn ưu tiên listener sự kiện `CHAT_CHANGED`. | `classifyChatChangedListener`, `installEventLaneScheduler` | Thuần JS |
| `templates/st-v8-vars-intern.js` | Chia sẻ tham chiếu biến chat (`internChatVariables`), **tắt mặc định** theo `SAVE-SAFETY-INVARIANTS.md`. | `internChatVariables` | Thuần JS |
| `templates/st-v8-sw.js` | Service Worker cache static asset (`public/st-v8-sw.js`). | SW script | Service Worker API |
| `templates/st-v8-hover-prewarm.js` | Prewarm dữ liệu nhân vật khi rê chuột qua danh sách thẻ. | `installHoverPrewarmer` | Browser DOM / `fetch` |
| `templates/st-v9-var-firewall.js` | Phân loại/lọc biến header chat ngoại lai (`ST_V9_ENABLE_VAR_FIREWALL`, **tắt mặc định**). | `FOREIGN_CHAT_TS_BROAD_RE`, `hasForeignTmnSchema`, `classifyForeignChatVarKey`, ... | Thuần JS |
| `templates/st-v9-cdn-cache.js` | Proxy GET chỉ-đọc có allowlist cho CDN (jsDelivr, HuggingFace Xenova, GitHub/GitLab raw) + circuit breaker ComfyUI. | `ALLOWED_CDN_HOSTS`, `normalizeCdnCacheUrl`, `validateCacheableUrl`, `createCdnCacheStore`, `createComfyCircuitBreaker`, `createCdnCacheRequestHandler` | Node `fs` / `http` |
| `templates/st-v9-fetch-shield.js` | Hook `fetch` client chuyển hướng GET thuộc allowlist qua `/api/st-v9/ext-cache`. | `normalizeCacheUrl`, `shouldProxyExternalGet`, `installV9FetchShield` | Browser `fetch` |
| `templates/st-v9-switch-guard.js` | Guard hủy lượt chuyển thẻ cũ khi người dùng bấm đổi nhân vật liên tục. | `createChatSwitchGuard` | `AbortController` |
| `templates/st-v9-iframe-scheduler.js` | Lập lịch giãn nhịp dựng `<iframe>` + cache bảng màu Vibrant cho ảnh. | `buildVibrantCacheKey`, `serializeSwatches`, `hydrateSwatches`, `createVibrantCacheStore`, ... | Browser DOM / `localStorage` |
| `templates/st-v9-wi-pager.js` | Phân trang và truy vấn World Info phía server (bảo toàn `characterFilter` cả dạng `Array` ST `1.20.0` lẫn `Object` ST `<=1.19`). | `buildBookIndex`, `queryWorldInfoPage`, `queryWorldInfoKeys`, ... | `st-v9-wi-shared.js` |
| `templates/st-v9-wi-shared.js` | Hàm dùng chung index/tokenize/score tìm kiếm World Info. | `buildWiSearchRecord`, `tokenizeWiQuery`, `scoreWiSearchTokens`, `countWiEntryKeys`, ... | Thuần JS |
| `templates/st-v9-wi-client.js` | Tìm kiếm & điền `<select>` nhanh cho World Info UI phía client (`fastBackfillWorldInfoFields` bảo toàn cả `Array` & `Object` `characterFilter`). | `clearWiUiSearchCache`, `fastSearchWorldInfoUI`, `batchPopulateWorldInfoSelects`, `fastBackfillWorldInfoFields`, ... | `st-v9-wi-shared.js` |
| `templates/st-v9-closed-dom.js` | Chủ sở hữu duy nhất cách ly DOM cho drawer đóng (`content-visibility: hidden`) & dehydrate `<select>` lớn (bảo vệ node cross-realm & Vue/React). | `QUARANTINE_CLASS`, `STYLE_ID`, `isHotBodyHasSelector`, `PROTECTED_SELECT_IDS`, `classifyQuarantineState`, `stashElement`, ... | Browser DOM |
| `templates/st-v9-selection-guard.js` | Throttle sự kiện `selectionchange` tránh layout thrashing. | `createSelectionChangeThrottle`, `installV9SelectionGuard` | Browser DOM |
| `templates/st-v9-charlist-virtual.js` | Ảo hóa danh sách thẻ nhân vật khi số lượng ≥48. | `computeCharVirtualWindow`, `computeSpacerCss`, `createCharListVirtualController` | Browser DOM |
| `templates/st-v9-chat-async-prewarm.js` | Chuyển đổi JSONL→JSON Array theo lát `4 MB` không chặn event loop + hỗ trợ LAN Zstd. | `jsonlBufToJsonArrayBufAsync`, `createAsyncChatPrewarmerAndLanZstd` | Node `Buffer` / `zlib` |
| `templates/st-v9-prompt-memo.js` | Ghi nhớ kết quả regex/prompt cho các lượt tĩnh không có macro động. | `hasDynamicPromptMacro`, `buildPromptRegexSignature`, `createPromptTurnMemoizer` | Thuần JS |
| `templates/st-v9-compile-cache.js` | Bật `module.enableCompileCache` của Node.js (`v8_compile_cache`). | `enableV9CompileCache` | `node:module` |
| `templates/st-v9-preset-mirror.js` | Sao lưu gương preset trên IndexedDB phía trình duyệt. | `createPresetMirrorStore`, `installV9PresetMirror` | IndexedDB |
| `templates/st-v10-server-plugin.mjs` | Server plugin ST `plugins/st-lagfix-server/index.mjs`: gom route v10, endpoint nhận/đọc telemetry chuẩn hóa số (0 PII). | `info`, `sanitizeTelemetrySnapshot`, `init`, `exit` | `st-v8-http-engine.js`, `st-v9-cdn-cache.js` (trong ST) |

### 2.6 Thư mục `bug-hunter/` (12 file core + 1 UI + 42 scenarios = 55 file)

| Đường dẫn | Vai trò | Hàm / Export chính | Phụ thuộc chính |
| :--- | :--- | :--- | :--- |
| `bug-hunter/run.mjs` | CLI runner thực thi các scenario `01–42` trên bản clone code + `--dataRoot` cách ly, ghi lịch sử và tạo báo cáo HTML/Log. | `extractScenarioNumber`, `parseScenarioSelection`, `matchesScenarioSelection`, ... | `real-st-clone.mjs`, `cdp-driver.mjs`, `st-live-runner.mjs`, `history-store.mjs`, `temp-storage.mjs` |
| `bug-hunter/web-server.mjs` | HTTP server giao diện Web UI cho Bug Hunter (`Chay-San-Bug.*`). | `createBugHunterWebServer`, `startBugHunterWeb` | `bug-hunter/public/index.html`, `run.mjs`, `report-html.mjs`, `report-log.mjs` |
| `bug-hunter/public/index.html` | Giao diện web điều khiển chạy Bug Hunter, chọn card/scenario, xem lịch sử & báo cáo. | Trang HTML | Kết nối `web-server.mjs` |
| `bug-hunter/cdp-driver.mjs` | Điều khiển Chrome/Edge headless qua Chrome DevTools Protocol (CDP), lọc lỗi JS/HTTP (`BENIGN_HTTP_RE`, tách lỗi extension bên thứ ba). | `BENIGN_HTTP_RE`, `filterFatalBrowserEvents`, `launchHeadlessBrowser`, ... | WebSocket / CDP |
| `bug-hunter/st-live-runner.mjs` | Khởi động server SillyTavern thật trên cổng trống với `--dataRoot` cách ly. | `pickFreePort`, `startLiveStServer` | `node:child_process`, `st-sandbox-data.mjs` |
| `bug-hunter/st-sandbox-data.mjs` | Tạo bản sao `--dataRoot` cô lập (không sửa dữ liệu `data/` thật của người dùng), chọn card mẫu (`auto6`...). | `createIsolatedStDataRoot` | `node:fs`, `card-catalog.mjs` |
| `bug-hunter/real-st-clone.mjs` | Sao chép mã nguồn ST thật sang thư mục tạm để test vá/nâng cấp/rollback an toàn. | `cloneRealStCode` | `node:fs`, `node:path` |
| `bug-hunter/card-catalog.mjs` | Quét thẻ PNG, phân loại đặc trưng (`classifyCardFeatures`), chọn 6 thẻ đa dạng nhất (`selectAutoSixCards`). | `readPngCharaJson`, `classifyCardFeatures`, `selectAutoSixCards`, `estimateAllCards`, ... | `node:fs`, `node:zlib` |
| `bug-hunter/local-git-server.mjs` | Git HTTP server cục bộ để test kịch bản cài/cập nhật/xóa extension offline (`39`). | `createLocalGitExtensionServer` | `node:http`, `node:child_process` |
| `bug-hunter/history-store.mjs` | Lưu tối đa 20 lần chạy Bug Hunter gần nhất tại `logs/bughunter-history.json` và so sánh diff. | `REPO_ROOT`, `DEFAULT_HISTORY_PATH`, `MAX_HISTORY_ENTRIES`, `summarizeReportFindings`, `appendBugHuntHistory`, `computeHistoryDiff`, `loadBugHuntHistory` | `node:fs` |
| `bug-hunter/report-html.mjs` | Xuất báo cáo Bug Hunter định dạng HTML. | `buildBugHuntHtmlReport` | Thuần JS |
| `bug-hunter/report-log.mjs` | Xuất báo cáo dạng `.log` đã ẩn đường dẫn/thông tin nhạy cảm. | `sanitizeLogText`, `buildBugHuntLogText` | Thuần JS |
| `bug-hunter/temp-storage.mjs` | Theo dõi dung lượng đĩa (`WARN_FREE_GB = 3.0`, `CRITICAL_FREE_GB = 1.5`), dọn thư mục tạm an toàn qua thùng rác `_st_bughunter_temp_trash`. | `WARN_FREE_GB`, `CRITICAL_FREE_GB`, `TRASH_DIR_NAME`, `TEMP_ENTRY_RE`, `validateTempBaseDir`, `assessDiskHealth`, ... | `node:fs`, `node:os` |
| `bug-hunter/scenarios/01..42-*.scenario.mjs` | 42 kịch bản kiểm thử tự động (xem chi tiết tại Mục 3.5). Mỗi file `export default { ... }`. | `export default` | `cdp-driver.mjs`, `st-live-runner.mjs`, `modules/*` |

### 2.7 Thư mục `scripts/` (2 file)

| Đường dẫn | Vai trò | Hàm / Export chính | Phụ thuộc chính |
| :--- | :--- | :--- | :--- |
| `scripts/bump-version.mjs` | Kiểm tra (`--check`) và đồng bộ phiên bản SemVer từ `package.json` sang 9 file mục tiêu (`package.json`, `extensions/ST-SpeedBoost/{manifest.json,index.js,runtime-guards.js}`, `templates/st-v10-server-plugin.mjs`, `public/index.html`, `public/js/main.mjs`, `README.md`, `SECURITY.md`). | CLI script | `node:fs`, `node:path` |
| `scripts/pack-release-zip.py` | Đóng gói file zip phát hành sạch (loại `.git`, `.github`, `logs`, `data`, `dist`, `*.zip`, `*.log`, `*.tmp`), giữ quyền thực thi `+x` cho `.sh`/`.command`, kiểm tra `testzip()` và ghi file `.sha256`. | `add_file_to_zip`, `build_zip`, `main` | Python stdlib (`zipfile`, `hashlib`, `stat`) |

### 2.8 Thư mục `tests/` (10 file test + 1 helper = 11 file)

| Đường dẫn | Vai trò |
| :--- | :--- |
| `tests/helpers/mock-st-sandbox.mjs` | Helper tạo sandbox SillyTavern giả lập & RNG xác định (`ROOT_DIR`, `createRng`, `randInt`, `pick`,...). |
| `tests/browser-audit.test.mjs` | Kiểm thử `modules/browser-audit.mjs` (GPU preference registry, parse log, phân loại live probe, shortcut). |
| `tests/chat-and-save-safety.test.mjs` | Kiểm thử `chat-cleaner.mjs`, `save-safety-auditor.mjs`, bất biến Lossless Save & chống ghi đè mất save. |
| `tests/core-invariants.test.mjs` | Kiểm thử bất biến kiến trúc lõi, `PATCH_REGISTRY`, `CORE_HOOK_PREDICATES`, `scan-checklist.mjs`, `permanent-backup.mjs`, `structural-patcher.mjs`. |
| `tests/frontend-sidecars.test.mjs` | Kiểm thử các sidecar frontend (`st-v8-*`, `st-v9-*`), `ST-SpeedBoost`, `ConsoleLogShield`, `TabRamWarning`. |
| `tests/optimizer-ui-and-controller.test.mjs` | Kiểm thử `http-route-registrar.mjs`, `optimizer-controller.mjs` (tất cả API routes) và logic UI `dashboard-model.mjs`. |
| `tests/patcher-upgrades.test.mjs` | Kiểm thử nâng cấp patcher, idempotence, Clean-Base recovery, syntax check, rollback lỗi. |
| `tests/ram-policy-and-sqlite.test.mjs` | Kiểm thử `server-ram-policy.mjs` (5 kho cache) và `templates/st-sqlite-store.js` (`guardChatSizeDropFile`, FTS5). |
| `tests/st-120-compat.test.mjs` | Kiểm thử tương thích SillyTavern `1.20.0` (PR `#5666` `characterFilter`, `#5980`, `#5983`, `#6330`, `#6342`, `#6343`, `#6369`, `#6389`, `#6455`, `#6472`, `#6484`). |
| `tests/v10-architecture.test.mjs` | Kiểm thử kiến trúc v10 plugin, telemetry, preflight dry-run, đồng bộ sidecar & route handler dùng chung. |
| `tests/worldinfo-and-tokens.test.mjs` | Kiểm thử World Info engine (Aho-Corasick, pager, search) và tokenizer cache/batch. |

---

## 3. Phân tích các luồng nghiệp vụ cốt lõi

### 3.1 API giữa `public/` và `app.mjs` (`modules/optimizer-controller.mjs`)

Toàn bộ route được đăng ký fail-fast qua `createRouteRegistrar()` (`modules/http-route-registrar.mjs`). Nếu trùng `METHOD /path`, server sẽ ném lỗi ngay khi khởi động. Các route `POST` dùng `postJson` để kiểm tra `required` / `requiredArrays` trước khi vào handler. Ngoài ra `GET /js/<file>.mjs` phục vụ file tĩnh trong `public/js/` với kiểm tra regex tên file chống path traversal.

| Method | Path | Chức năng | Hàm xử lý tương ứng |
| :--- | :--- | :--- | :--- |
| `GET` | `/` , `/index.html` | Phục vụ `public/index.html` (cache theo `mtimeMs`, `no-store`). | `serveHtml()` |
| `GET` | `/favicon.ico` | Trả `204 No Content`. | inline handler |
| `GET` | `/js/*.mjs` | Phục vụ static ES module trong `public/js/` (cache theo `mtimeMs`). | `serveStaticJs()` |
| `GET` | `/api/system` | Lấy thông tin phần cứng (CPU/RAM/GPU/disk), `?refresh=1` để đo lại. | `system-info.mjs: getSystemInfo()` |
| `GET` | `/api/auto-find` | Tự dò tìm thư mục cài đặt SillyTavern trên các ổ đĩa. | `system-info.mjs: autoFindSillyTavern()` |
| `GET` | `/api/glossary` | Trả bảng thuật ngữ tiếng Việt cho UI. | `plain-glossary.mjs: GLOSSARY_TERMS` |
| `POST` | `/api/browse-folder` | Mở hộp thoại chọn thư mục (Windows). | `system-info.mjs: browseWindowsFolder()` |
| `POST` | `/api/list-dirs` | Liệt kê thư mục con (cho trình duyệt file nội bộ UI). | `system-info.mjs: listDirectoryChildren()` |
| `POST` | `/api/scan` | Quét chẩn đoán SillyTavern + trả danh sách backup. | `scanner.mjs: scanSillyTavern()` |
| `POST` | `/api/apply` | Áp dụng danh sách `selectedIds` tối ưu (có backup + syntax check). | `patcher.mjs: applyOptimizations()` |
| `POST` | `/api/clean-reinstall` | Khôi phục file code lõi về bản sạch rồi áp lại toàn bộ bản vá mới. | `patcher.mjs: cleanReinstallOptimizations()` |
| `GET` | `/api/backups` | Liệt kê backup tạm & permanent vault theo `?stPath=`. | `listBackups()`, `listPermanentBackups()` |
| `POST` | `/api/restore` | Khôi phục 1-Click từ một bản backup trong `_st_optimizer_backups/`. | `patch-primitives.mjs: restoreBackup()` |
| `GET` | `/api/permanent-backups` | Liệt kê mốc sao lưu vĩnh viễn theo `?stPath=`. | `permanent-backup.mjs: listPermanentBackups()` |
| `POST` | `/api/permanent-backups/create` | Tạo mốc sao lưu vĩnh viễn thủ công. | `permanent-backup.mjs: createPermanentBackup()` |
| `POST` | `/api/permanent-backups/restore` | Khôi phục từ mốc sao lưu vĩnh viễn. | `permanent-backup.mjs: restorePermanentBackup()` |
| `POST` | `/api/permanent-backups/delete` | Xóa 1 mốc sao lưu vĩnh viễn (bắt buộc `confirm === true`). | `permanent-backup.mjs: deletePermanentBackup()` |
| `GET` | `/api/logs` | Đọc nội dung và danh sách file log trong `logs/`. | `SessionLogger.readLogFile()` / `listLogFiles()` |
| `GET` | `/api/logs/download` | Tải file `.log` về máy (`Content-Disposition: attachment`). | `SessionLogger.readLogFile()` |
| `POST` | `/api/install-bun` | Tải/cài Bun (chỉ khi người dùng chủ động bấm). | `system-info.mjs: installBun()` |
| `POST` | `/api/save-server-ram` | Clamp & lưu trần RAM Server V8 + cache vào launcher & `config.yaml`. | `clampServerRamMB()`, `applyOptimizations()` |
| `POST` | `/api/create-bun-launcher` | Tạo/nâng cấp `Start-Bun.*` theo cấu hình máy. | `applyOptimizations(['opt_create_start_bun'])` |
| `POST` | `/api/ultra-lite` | Bật/tắt chế độ Siêu Nhẹ (Ultra-Lite). | `config-and-settings.mjs: toggleUltraLiteMode()` |
| `POST` | `/api/shutdown` | Tắt server Optimizer an toàn. | `onShutdown()` trong `app.mjs` |
| `POST` | `/api/chat-clean/browse` | Mở hộp thoại chọn file `.jsonl` (Windows). | `chat-cleaner.mjs: browseJsonlWindowsFile()` |
| `POST` | `/api/chat-clean/inspect` | Phân tích dung lượng file `.jsonl` và ước tính sau dọn. | `chat-cleaner.mjs: inspectChatJsonl()` |
| `POST` | `/api/chat-clean/run` | Dọn file `.jsonl` theo chế độ `lossless` hoặc `smart`. | `chat-cleaner.mjs: cleanChatJsonl()` |
| `POST` | `/api/chat-clean/repair-format` | Sửa lỗi định dạng `.jsonl` bị hỏng/lệch cấu trúc. | `chat-cleaner.mjs: repairChatJsonlFormat()` |
| `POST` | `/api/chat-clean/characters` | Liệt kê thẻ nhân vật phục vụ import chat local. | `chat-cleaner.mjs: listCharactersForLocalImport()` |
| `POST` | `/api/chat-clean/import-local` | Nhập file chat `.jsonl` thẳng vào nhân vật. | `chat-cleaner.mjs: importChatLocal()` |
| `POST` | `/api/chat-clean/scan-foreign-meta` | Quét metadata ngoại lai tồn đọng trong chat. | `chat-cleaner.mjs: scanForeignChatMetadata()` |
| `POST` | `/api/chat-clean/clean-foreign-meta` | Xóa các khóa metadata ngoại lai đã chọn (có backup). | `chat-cleaner.mjs: cleanForeignChatMetadata()` |
| `POST` | `/api/heavy-radar` | Quét chỉ-đọc phát hiện extension/script/thẻ gây nặng hoặc rò rỉ console. | `heavy-radar.mjs: scanHeavyCulprits()` |
| `POST` | `/api/profiler/install` | Cài/nâng cấp `ST-SpeedBoost & LagLog`. | `config-and-settings.mjs: installLagProfiler()` |
| `POST` | `/api/profiler/remove` | Gỡ bỏ bộ ghi LagLog/profiler. | `config-and-settings.mjs: removeLagProfiler()` |
| `GET` | `/api/browser-audit` | Kiểm tra trình duyệt/GPU hiện tại trên máy. | `browser-audit.mjs: auditBrowserEnvironment()` |
| `POST` | `/api/browser/classify` | Phân loại kết quả live probe GPU trình duyệt. | `browser-audit.mjs: classifyLiveBrowserProbe()` |
| `POST` | `/api/browser/analyze-gpu-log` | Phân tích nội dung GPU log (tối đa `4 MB` body). | `browser-audit.mjs: analyzeGpuLog()` |
| `POST` | `/api/browser/gpu-preference` | Ghi Windows GPU Preference cho trình duyệt (có backup registry). | `browser-audit.mjs: applyBrowserGpuPreference()` |
| `POST` | `/api/browser/gpu-preference/rollback` | Hoàn tác thay đổi GPU Preference. | `browser-audit.mjs: rollbackBrowserGpuPreference()` |
| `POST` | `/api/browser/create-shortcut` | Tạo shortcut mở trình duyệt kèm flag mượt/isolated profile. | `browser-audit.mjs: createSmoothBrowserShortcut()` |
| `POST` | `/api/preflight` | Chạy mô phỏng vá thử (`Dry-Run`) trong sandbox tạm, 0 ghi vào ST thật. | `preflight-engine.mjs: runDryRunPreflight()` |
| `POST` | `/api/save-safety-audit` | Kiểm toán 8 điểm an toàn dữ liệu Save & Backup. | `save-safety-auditor.mjs: runSaveSafetyAudit()` |
| `POST` | `/api/telemetry/summary` | Đọc tóm tắt số liệu hiệu năng trước/sau. | `telemetry-store.mjs: readTelemetrySummary()` |
| `POST` | `/api/telemetry/mark-baseline` | Đánh dấu hoặc xóa mốc baseline (`latest` / `clear`). | `telemetry-store.mjs: markTelemetryBaseline()` |
| `POST` | `/api/logs/open-folder` | Mở thư mục `logs/` trên hệ điều hành. | `SessionLogger.openLogsFolder()` |

### 3.2 Cơ chế Quét & Vá file (Patch Engine)

- **Cấu trúc một bản vá (`modules/patch-registry.mjs`):** Mỗi phần tử trong `PATCH_REGISTRY` có dạng:
  ```js
  {
      id: 'patch_png_simd',          // Khóa định danh duy nhất
      group: 'png_chars',            // Nhóm thực thi: settings | config | png_chars | worldinfo | chats_tokens | frontend_server | waves | maintenance
      category: 'core',              // 'core' | 'optional'
      title: 'Tăng tốc đọc/ghi PNG...',
      targets: ['src/png/encode.js', 'src/character-card-parser.js'],
      dependsOn: [],                 // Dùng để sắp xếp topo qua resolvePatchOrder()
      sidecars: sidecarsFor('patch_png_simd'), // Tự suy từ CORE_PATCH_SIDECARS
      safetyTier: 'core',            // 'safe' | 'optional' | 'core' | 'critical_safety' | 'locked_safe'
  }
  ```
- **Tách biệt thu thập & tổng hợp:** `scanner.mjs` đọc thực tế trên đĩa (`collectWorkspaceFacts`) → `inspectCorePatches()` kiểm tra trạng thái từng bản vá qua `CORE_HOOK_PREDICATES` & `arePatchSidecarsUpToDate()` (so sánh nội dung chuẩn hóa `\r\n`→`\n` giữa file đã cài và template) → `scan-checklist.mjs` tổng hợp checklist & điểm sức khỏe thuần trong bộ nhớ.
- **Các trạng thái phát hiện / thực thi:**
  - `already_applied`: Đã có đủ hook và sidecar khớp byte với template mới nhất (idempotent — chạy lại không sửa file).
  - `needs_patch`: File đích đúng cấu trúc chuẩn của ST nhưng chưa vá hoặc cần nâng cấp sidecar/hook.
  - `incompatible`: File đích không khớp anchor/invariants (ST đã đổi code) → bỏ qua an toàn và ghi vào `incompatibleFiles`.
  - `skipped`: Không tìm thấy file hoặc không áp dụng cho phiên bản/nền tảng hiện tại.
  - `applied`: Đã biến đổi thành công, ghi nguyên tử và pass `node --check`.
  - `failed`: Lỗi cú pháp hoặc I/O → tự động hoàn tác file đó từ `BackupSession`.
- **An toàn cú pháp & Chạy lặp (Idempotence):**
  - `patchJsFile()` (`modules/patch-primitives.mjs`) giữ nguyên EOL gốc (`CRLF`/`LF`), ghi qua file tạm rồi `fs.renameSync` (`writeFileAtomic`), sau đó chạy `node --check <file>` (`syntaxCheckJs`, timeout `15s`). Nếu lỗi cú pháp, tự gọi `backup.restoreSingleFile()`.
  - `deployTemplateSidecars()` kiểm tra cú pháp từng file `.js`/`.mjs` mới triển khai; nếu bất kỳ file nào lỗi sẽ rollback theo thứ tự ngược lại (`touched`).
  - **Clean-Base Recovery (`modules/patcher.mjs` + `modules/vanilla-baseline.mjs`):** Trước khi vá lần đầu, tool lưu bản gốc chưa vá vào `_st_vanilla_baseline/`. Nếu lần vá tăng dần gặp `incompatible` trên file trước đó đã bị LagFix sửa, tool tự khôi phục file đó về bản gốc sạch (`git HEAD` hoặc vault), gom lại các patch phụ thuộc và vá lại một lượt sạch. File nào vẫn lỗi sẽ bị hoàn tác riêng lẻ.
  - **Structural Patcher (`modules/structural-patcher.mjs`):** Dùng tokenizer JS (`findFunctionBlock`, `findStatementAnchor`) cho các hàm nhạy cảm thay vì chỉ tìm chuỗi literal cứng.

### 3.3 Cơ chế Sao lưu & Khôi phục 1-Click

Có **hai lớp sao lưu độc lập** nằm trong thư mục SillyTavern đích:
1. **`_st_optimizer_backups/<YYYYMMDD-HHMMSS-mmm>/`** (`modules/patch-primitives.mjs` — `BackupSession`):
   - Tự động tạo cho mỗi phiên `applyOptimizations` / `cleanReinstallOptimizations`.
   - Chỉ backup file bị đụng chạm (`modified` → lưu trong `files/`, `moved` → lưu trong `moved/`, `created` → ghi nhận để xóa khi restore).
   - Lưu `manifest.json` sau cùng (`saveManifest()`).
   - **Khôi phục 1-Click (`restoreBackup`):** Kiểm tra `assertInsideRoot` chống path traversal, chép trả lại mọi file `modified`/`moved` và xóa các file `created`.
2. **`_st_permanent_backups/`** (`modules/permanent-backup.mjs`):
   - Mặc định **bật** và **không bao giờ tự xóa** (`DEFAULT_PERMANENT_MAX_COUNT = 0`, hỗ trợ tùy chọn giới hạn MB/số lượng qua UI).
   - Lưu các mốc bảo vệ dài hạn trước mỗi lần vá; xóa thủ công bắt buộc `confirm === true`.

**Các quy tắc bất biến từ `SAVE-SAFETY-INVARIANTS.md`:**
1. **Lossless Save Policy:** Không cắt/nén tự động (`variables`, `swipes`, `swipe_info`, `hash_sheets`, `tableEditMatches`, `reasoning_signature`, `mqzn_chat_data`); `internChatVariables`, `sanitizeChatHeaderVariables`, `tryDeltaSaveChat` đều **tắt mặc định**; không defer/bỏ qua lệnh lưu.
2. **Chống ghi đè mất save:** Luôn kiểm tra `integrity` kể cả khi `slug === undefined`; `_stGuardDestructiveChatSave` chặn 0 tin/tin giữ chỗ/tụt dung lượng đột ngột ghi đè save thật; `/api/chats/get` retry khi Windows lock (`EPERM`/`EBUSY`) và trả `503` thay vì `200 []`; mọi thao tác ghi/stream/delta/backup lớn dùng chung hàng đợi `_stEnqueueChatFileOp`; đổi nhân vật phải `await clearChat({ clearData: true })` trước `setCharacterId(undefined)`.
3. **Zero-Backup-Deletion Policy:** Không hạ `backups.common.numberOfBackups` hay `backups.chat.maxTotalBackups` trong `config.yaml` (trừ khi bật tường minh `allowBackupLimitChange: true`); khóa vĩnh viễn `opt_prune_backups` (`safetyTier: 'locked_safe'`); bản sao bảo vệ từ `guardChatSizeDropFile` luôn ghi vào `backups/_safety_protected/safety_chat_*.jsonl` (ngoài tầm quét xóa của ST); backup save lớn dùng giãn cách `30s` kèm trailing timer và flush khi `process.on('exit')`.

### 3.4 Tiện ích trong `extensions/` (`ST-SpeedBoost & LagLog`)

- **Cách cài vào SillyTavern:** `deploySpeedBoostFiles()` (`modules/patch-primitives.mjs`) sao chép đủ 11 file trong `ST_SPEEDBOOST_FILES` (`modules/st-workspace.mjs`) từ `extensions/ST-SpeedBoost/` sang `public/scripts/extensions/third-party/ST-SpeedBoost/`, backup file cũ nếu có, chạy `node --check` trên từng file `.js` và rollback toàn bộ nếu có lỗi.
- **Quản lý RAM / cache / iframe / GPU:**
  - `chat-viewport.js`: Sở hữu duy nhất `#chat` `MutationObserver`, không ảo hóa khi chat `<= 12` tin (`<= 6` ở Ultra-Lite), chừa 2 tin mới nhất khỏi lazy iframe, tạm dừng quan sát khi `window.__ST_STREAM_ACTIVE__ === true`, phối hợp `sweepChatMediaBlobs()` từ `st-v8-media-lru.js`.
  - `server-ram-panel.js`: Đọc `cache_policy` từ server ST để đồng bộ thanh trượt trần RAM và 5 kho cache, quét đĩa, quản lý SQLite L2 & Vault restore.
  - `runtime-guards.js`: `ConsoleLogShield` (bọc setter `console.log` chống rò rỉ chuỗi lớn/WorldBook), `TabRamWarning` (cảnh báo trước ngưỡng ~4 GB V8, cooldown `180s`), `TabAntiResetGuard` (Web Lock `st_lagfix_tab_keepalive`), `TabResetForensics`, chế độ tương thích `v9CompatMode` (mặc định `false`).
  - `style.css`: Hỗ trợ `gpuLiteMode` (mặc định bật trên mobile UA) để giảm hiệu ứng nặng GPU.
- **Thu thập `LagLog` (`profiler.js`):** Khởi tạo bởi `initLagProfiler({ enabled })` trong `index.js` (mặc định `lagProfilerEnabled: false` từ `prefsVersion >= 460`, người dùng bật trong drawer). Ghi nhận long tasks (≥500ms), frame drop, API chậm và xuất file `ST-LiveLag-Report-*.log` không chứa API key hay nội dung chat.

### 3.5 Hệ thống `bug-hunter/` và `tests/`

- **Cách chạy cách ly (`--dataRoot`):**
  - `bug-hunter/st-sandbox-data.mjs` (`createIsolatedStDataRoot`) và `bug-hunter/real-st-clone.mjs` (`cloneRealStCode`) tạo bản sao mã nguồn + thư mục dữ liệu tạm, khởi chạy server ST thật trên cổng trống (`st-live-runner.mjs`) với `--dataRoot` cô lập nên **0 đụng chạm dữ liệu `data/` thật**.
  - Khởi chạy qua `Chay-San-Bug.bat` / `.command` / `.sh` (mở Web UI `bug-hunter/web-server.mjs`), hoặc CLI `node bug-hunter/run.mjs --cases=...` / `npm run bug-hunter`.
- **42 kịch bản `bug-hunter/scenarios/`:**
  - `01–08`: Kiểm tra parity registry/preflight, an toàn CWD launcher, telemetry null/idempotence, UI contract, structural patcher drift, v10 plugin routes, syntax toàn bộ file đã vá, kiểm toán an toàn Save.
  - `09–12`: Boot server thật, trình duyệt thật mở danh sách thẻ, test Chatu8/MVU/Regex/WI, mở thẻ nặng & đo cuộn/lag.
  - `13–15`: CRUD thẻ nhân vật, lorebook, preset.
  - `16–24`: Chống xóa save đột ngột, viewport mobile & streaming, upgrade/rollback roundtrip, sức khỏe tất cả extension đang bật, race save đồng thời, abort giữa stream, đổi tên chat & cache parity, race `settings.json`, kho backup vĩnh viễn.
  - `25–32`: Burst UI race, edit/swipe/branch RP, cô lập khi chuyển nhiều chat, tìm kiếm/tag thẻ, persist settings & SW freshness, probe animation/GPU, stress memory leak & orphan iframe, mobile drawers & LAN Zstd.
  - `33–39`: Test E2E qua UI thật cho import/link/delete thẻ, lorebook, chat completion preset, regex, persona, TavernHelper script, và cài/update/xóa extension qua `local-git-server.mjs`.
  - `40–42`: Smoke test sạch 0 extension, chuyển tab anti-reset & background trim, lá chắn OOM `console.log`.
- **10 file unit test (`npm test` / `node --test tests/*.test.mjs`):** Chạy không cần `npm install` và không cần trình duyệt:
  - `browser-audit.test.mjs`, `chat-and-save-safety.test.mjs`, `core-invariants.test.mjs`, `frontend-sidecars.test.mjs`, `optimizer-ui-and-controller.test.mjs`, `patcher-upgrades.test.mjs`, `ram-policy-and-sqlite.test.mjs`, `st-120-compat.test.mjs`, `v10-architecture.test.mjs`, `worldinfo-and-tokens.test.mjs`.

---

## 4. Hướng dẫn nhanh cho Contributor mới

### 4.1 Checklist thêm một bản vá tối ưu mới

1. **Đăng ký bản vá** trong `modules/patch-registry.mjs`: thêm entry vào `PATCH_REGISTRY` (khai báo đúng `targets`, `dependsOn`, `safetyTier`) và ánh xạ status key vào `PATCH_INSPECTOR_STATUS_KEY` nếu là core patch.
2. **Nếu có file sidecar mới:** Đặt file mẫu trong `templates/` và đăng ký đúng **1 wave sở hữu duy nhất** trong `CORE_PATCH_SIDECARS` (`modules/core-patch-specs.mjs`).
3. **Khai báo hook predicate** trong `CORE_HOOK_PREDICATES` (`modules/core-patch-specs.mjs`) cho mọi cặp `(patchId, target)` JS/MJS không phải sidecar — đảm bảo patcher và inspector dùng chung 1 nguồn sự thật.
4. **Viết hàm vá idempotent** trong module phù hợp thuộc `modules/patches/` (dùng `patchJsFile` + `deployTemplateSidecars` từ `modules/patch-primitives.mjs`, ưu tiên `findFunctionBlock` từ `modules/structural-patcher.mjs` thay vì neo chuỗi literal dễ vỡ).
5. **Cập nhật bộ kiểm tra trạng thái** trong `modules/core-patch-inspector.mjs` để trả về đúng `already_applied` / `needs_patch` / `incompatible`.
6. **Hiển thị trong checklist** nếu cần trong `modules/scan-checklist.mjs` (giữ file này **0 import I/O**).
7. **Chạy kiểm chứng trước khi tạo PR:**
   ```bash
   npm test
   npm run version:check
   ```

**Code mẫu ngắn khớp convention trong `modules/patches/`:**

```js
import path from 'node:path';
import { patchJsFile } from '../patch-primitives.mjs';
import { isCoreHookApplied } from '../core-patch-specs.mjs';

export async function applyMyFeaturePatch(ctx, appliedParts, failedParts) {
    const rel = 'src/endpoints/example.js';
    const abs = path.join(ctx.stPath, rel);
    const res = await patchJsFile(ctx.backup, abs, (src) => {
        if (isCoreHookApplied('patch_my_feature', rel, src)) {
            return { status: 'already_applied' };
        }
        const anchor = 'export const router = express.Router();';
        if (!src.includes(anchor)) {
            return { status: 'incompatible', reason: 'Thiếu anchor router' };
        }
        return {
            status: 'applied',
            content: src.replace(anchor, `${anchor}\n// _stMyFeatureV115`),
        };
    });
    ctx.recordHookOutcome('patch_my_feature', rel, res, rel, appliedParts, failedParts);
}
```

### 4.2 Checklist sửa UI trong `public/`

1. Sửa markup trong `public/index.html` (chú ý thoát XSS bằng `esc()` từ `public/js/api-client.mjs` khi render dữ liệu động).
2. Tách logic thuần (không đụng DOM) vào `public/js/dashboard-model.mjs` để dễ test.
3. Gắn sự kiện / gọi API qua `api()` trong module panel tương ứng (`main.mjs`, `modals.mjs`, `chat-tools-panel.mjs`, `browser-panel.mjs`, `v10-panels.mjs`).
4. Nếu thêm endpoint mới: đăng ký bằng `createRouteRegistrar()` trong `modules/optimizer-controller.mjs` (không dùng route trùng) và kiểm tra bằng `tests/optimizer-ui-and-controller.test.mjs`.

### 4.3 Những vùng nhạy cảm & quy ước ngầm dễ gây lỗi

- **Không thêm `npm install` / dependency ngoài:** Toàn bộ repo phải chạy thẳng trên Node.js built-in (test CI chạy Node `26`).
- **Không phá vỡ `SAVE-SAFETY-INVARIANTS.md`:** Tuyệt đối không bật mặc định `internChatVariables`, `sanitizeChatHeaderVariables`, `tryDeltaSaveChat`; không hạ giới hạn backup trong `config.yaml`; không mở lại xóa backup ở `opt_prune_backups`.
- **Single-Owner Sidecars & Single DOM/CSS Owner:** Mỗi file trong `templates/` chỉ thuộc đúng **1 wave** trong `CORE_PATCH_SIDECARS`. `#chat` `MutationObserver` thuộc `chat-viewport.js`; cách ly drawer đóng thuộc `st-v9-closed-dom.js` (không thêm rule trùng vào `ST-SpeedBoost/style.css`).
- **Cross-Realm DOM:** Với drawer từ TavernHelper / Vue 3 iframe, `el instanceof HTMLElement` sẽ trả `false` — luôn kiểm tra `el?.nodeType === 1`.
- **Đồng bộ phiên bản:** Không sửa tay version lẻ tẻ nhiều file; luôn dùng `node scripts/bump-version.mjs <X.Y.Z>` và kiểm tra bằng `npm run version:check` (CI sẽ chặn PR nếu lệch).
- **Parity giữa Patcher & Inspector:** Mỗi cặp `(patchId, target)` JS/MJS non-sidecar phải có predicate trong `CORE_HOOK_PREDICATES`, nếu không preflight dry-run và unit test `tests/core-invariants.test.mjs` sẽ fail.
- **Tương thích song song SillyTavern `<= 1.19.x` & `1.20.0+`:**
  - `entry.characterFilter` có thể là `Object` (1.19) hoặc `Array` (1.20.0) — không bao giờ ép ghi đè kiểu dữ liệu hợp lệ.
  - Luôn gọi `_stCheckChatIntegritySafe()` (hoặc kiểm tra `fn.length >= 3` kèm `BigIntStats before/after`) thay vì gọi thẳng `checkChatIntegrity()` 2 tham số.
  - Giữ nguyên các bản sửa upstream tốt hơn của ST `1.20.0` (`cache.deleteFile`, `removeOldBackups` regex timestamp, `async readFirstLine`, `depth` cho tin nhắn ẩn).
  - Trong sidecar đọc extension (`st-v8-boot-engine.js`), kiểm tra `realpathSync` để chặn `manifest.json` symlink thoát khỏi thư mục extension (`PR #6369`).

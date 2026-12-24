# ST-LagFix Optimizer `v14.0.0` Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deliver `v14.0.0` across 3 measured waves — locking the platform floor to **Node.js `>= 26.0.0`**, cutting **> 100 MB** idle server RSS via lazy cold routers, optimizing LAN/Android upload/NDJSON/SQLite `3.54`, coalescing RossAscends & third-party DOM observers, fixing 4 INP hotspots plus sharded `tokenCache`, adding clean Vietnamese/CJK/Emoji font+GPU tuning with opt-in/Android-LAN `@jimp/wasm-webp` image display-proxy, adding HTTP-LAN-safe 2-tier multi-tab sync, reducing core server patches, and enabling weekly ST `staging` preflight CI.

**Architecture:** Grounded in [`docs/V14_DESIGN.md`](V14_DESIGN.md) and the verified `v13.1.1` (`main` @ `4114b76`) codebase survey. Organized into **Wave 1 (Tasks 1–3 + Gate `A1`/`A4`)**, **Wave 2 (Tasks 4–6 + Gate `A2`/`A3`)**, and **Wave 3 (Tasks 7–10 + Gate `A5`/`A6`/`A7` + Release Gate)**. Every new `ST-SpeedBoost` capability lives in its own module registered in `ST_SPEEDBOOST_FILES` (`modules/st-workspace.mjs`) because `extensions/ST-SpeedBoost/index.js` is at **`648/650`** lines.

**Tech Stack:** Pure ESM JavaScript (**Node.js `>= 26.0.0`**, `V8 14.6`, `SQLite 3.54`, `zstd 1.5.7`), JSDoc `// @ts-check` + `types/*.d.ts` + `jsconfig.json`, Oxlint, `node:sqlite`, `node:test`, Rust/WASM (`0` imports, `< 45 KB`), `@jimp/core` + `@jimp/wasm-webp` (already bundled by SillyTavern), Python 3 (`scripts/pack-release-zip.py`), Bug Hunter CDP (`Edge` / `Chrome`).

**Spec:** [`docs/V14_DESIGN.md`](V14_DESIGN.md)

## Global Constraints

- **Node.js floor**: **`>= 26.0.0`** hard gate across `package.json`, launchers, `app.mjs`, Scanner, and HTTP API (`HTTP 426` / `NODE_TOO_OLD` below `26.0.0`; suggest staying on `v13.1.1`). Non-blocking security hint when `Node 26.x < 26.15.1` (`CVE-2026-143945`).
- **`0 npm install`**: Zero `dependencies` and zero `devDependencies` in `package.json`. Runtime uses Node.js built-ins (and SillyTavern's already-installed `@jimp/*` only inside the ST server plugin).
- **License**: `PolyForm-Noncommercial-1.0.0` (`NOTICE` always packed into release `.zip`). Clean-room implementation only; zero code copied from `AGPL-3.0`/`GPL-3.0` repos.
- **Byte-identical prompts & save safety**: `100%` SHA-256 parity on LLM prompts/WorldInfo/chat. Strictly obey [`SAVE-SAFETY-INVARIANTS.md`](../SAVE-SAFETY-INVARIANTS.md). `chat[]` stays intact in RAM; SQLite remains strictly a rebuildable L2 cache.
- **PC image quality default**: Display-Proxy is **OFF by default on PC** (auto-enabled only on Android/LAN; manual toggle available on PC). Original image files on disk are NEVER modified; `expandMessageMedia()` always opens full-res originals.
- **SillyTavern compatibility**: Support **`1.18.0 – 1.20.1+`** (LF & CRLF), Windows, Linux, Android/Termux; Edge, Chrome, Android Chrome. Every new plugin route MUST keep a clean fallback when `enableServerPlugins: false`.
- **Standalone & line limits**: `templates/` and `extensions/ST-SpeedBoost/` NEVER import `modules/shared-constants.mjs`. Every new file inside `extensions/ST-SpeedBoost/` MUST be added to `ST_SPEEDBOOST_FILES` in `modules/st-workspace.mjs`. **`extensions/ST-SpeedBoost/index.js` MUST stay `< 650` lines** (currently `648`).
- **Checks & shell**: Keep `// @ts-check` (`npm run typecheck` = `0` errors), `npm run lint` = `0` errors, `tests/contracts-parity.test.mjs` PASS. Validate `.mjs` with `node --check`. PowerShell 5.1 commands use `;` + `$LASTEXITCODE` (never `&&` or `||`). Never kill port `8000` or touch live `data/`.
- **Version bumps**: Only via `node scripts/bump-version.mjs 14.0.0`.
- **Privacy & comments**: Zero personal paths, emails, private hardware specs, card names, chat filenames, or external optimizer repo names. Follow `no-ai-comments` rules.

## Review Focus

| ID | Failure Mode | Where Pinned |
| :--- | :--- | :--- |
| **FM1** | `Node < 26.0.0` bypassing the gate via HTTP API (`/api/scan`, `/api/apply`, `/api/clean-reinstall`) or `Node 26.14.0` getting wrongly blocked instead of receiving a non-blocking `< 26.15.1` hint | **Task 1** (`tests/v14-node26-gate.test.mjs`) |
| **FM2** | Concurrent first requests to a lazy-mounted cold router triggering duplicate `import()`, losing HTTP method/body/error propagation, or failing on ST `1.18/1.19` where newer routers don't exist | **Task 2** (`tests/v14-lazy-routers.test.mjs`) |
| **FM3** | Dynamic NDJSON threshold or LAN Zstd streaming breaking partial-load save guards, dropping lines, hanging on client abort, or failing when `Accept-Encoding` omits `zstd` | **Task 3** (`tests/v14-lan-sqlite.test.mjs`) |
| **FM4** | `MutationObserver` coalescer dropping `removedNodes`, leaving dead detached `addedNodes`, delaying `<iframe>`/`<script>`/`#curEditTextarea` mounts, interfering with `pointerdown`/`keydown` within `300 ms`, or staying active under `v9CompatMode === true` | **Task 4** (`tests/v14-observer-coalescer.test.mjs`) |
| **FM5** | Swipe LRU serving stale HTML after regex/MVU change or caching live `<iframe>`s; `#send_textarea` height guard breaking `field-sizing: content` auto-grow; sharded `tokenCache` migration losing legacy entries or leaving orphans on `resetTokenCache()` | **Tasks 5 & 6** (`tests/v14-inp-and-tokencache.test.mjs`) |
| **FM6** | `@jimp/wasm-webp` `/img-proxy` allowing path traversal / symlink escape outside `userImages`, freezing animated GIF/WebP/APNG, failing multi-user session guard, or accidentally activating by default on PC `127.0.0.1` | **Tasks 7 & 8** (`tests/v14-font-gpu-imgproxy.test.mjs`) |
| **FM7** | `BroadcastChannel` multi-tab sync leaking chat text, stalling chat open when a background Android tab doesn't ack within `150 ms`, calling `navigator.locks` unguarded on HTTP LAN, or breaking `bfcache` on `pagehide`/`pageshow` | **Task 9** (`tests/v14-multitab-and-preflight.test.mjs`) |

---

## Wave 1 — Nền Tảng `Node 26`, Lazy Routers & Đường Truyền LAN / SQLite `3.54` (Tasks 1–3)

### Task 1: `V14-0` — Hard `Node >= 26.0.0` Gate & Non-Blocking `< 26.15.1` Security Hint

**Files:**
- Modify: `package.json:14-16`
- Modify: `app.mjs:1-89`
- Modify: `Chay-ST-Optimizer.bat`, `Chay-ST-Optimizer.sh`, `Chay-ST-Optimizer.command`
- Modify: `modules/system-info.mjs:405-461,590-594`
- Modify: `types/contracts.d.ts` (update `node` info typedef)
- Modify: `modules/optimizer-controller.mjs:318-394` (gate `/api/scan`, `/api/apply`, `/api/clean-reinstall`)
- Modify: `modules/scan-checklist.mjs:67-79,792-795`
- Modify: `public/js/main.mjs:190-276,414-416` & `public/index.html:240-278`
- Modify: `AGENTS.md`, `README.md`
- Create: `tests/v14-node26-gate.test.mjs`

**Interfaces:**
- Produces: `evaluateNodeRuntimePolicy(versionStr: string)` exported from `modules/system-info.mjs` returning `{ version: string, major: number, minor: number, patch: number, supported: boolean, needsSecurityUpdate: boolean, code: 'ok' | 'NODE_TOO_OLD' | 'NODE_SECURITY_HINT', message: string }`; included in `getSystemInfo().node` (`isNode26Plus`, `hasNode26JsonParseFix`).
- HTTP contract: `POST /api/scan`, `POST /api/apply`, `POST /api/clean-reinstall` return `HTTP 426` `{ ok: false, code: 'NODE_TOO_OLD', error, upgradeCommands }` when injected `sysInfo.node.major < 26`.

- [ ] **Step 1: Write failing FM1 tests in `tests/v14-node26-gate.test.mjs`**
  - Assert `v22.13.0` and `v24.10.0` → `supported: false`, `code: 'NODE_TOO_OLD'`.
  - Assert `v26.14.0` → `supported: true`, `needsSecurityUpdate: true`, `code: 'NODE_SECURITY_HINT'` (non-blocking, `computeHealthScore` does NOT deduct points).
  - Assert `v26.15.1` → `supported: true`, `needsSecurityUpdate: false`, `code: 'ok'`.
  - Assert mock HTTP `optimizer-controller` with `major: 24` returns `426` + `NODE_TOO_OLD` on `/api/scan`, `/api/apply`, `/api/clean-reinstall` and mentions `v13.1.1`.
  - Assert launchers contain Node `>= 26` check text for Windows & Termux (`pkg upgrade nodejs-lts`).
- [ ] **Step 2: Run test to verify it fails**
  - Run: `node --test tests/v14-node26-gate.test.mjs`
  - Expected: FAIL (`evaluateNodeRuntimePolicy` missing).
- [ ] **Step 3: Implement `evaluateNodeRuntimePolicy` and wire the gate across CLI, launchers, server API, Scanner, UI, and docs**
  - Update `package.json` `"engines": { "node": ">=26.0.0" }`.
  - Add top-level version guard in `app.mjs` printing plain-Vietnamese Windows/Termux instructions + `v13.1.1` pointer before starting HTTP server.
  - Wire `426 NODE_TOO_OLD` in `modules/optimizer-controller.mjs` and non-blocking `info_node26_security_update` item in `modules/scan-checklist.mjs`.
  - Update `public/js/main.mjs` (`renderHardware`, `renderScanReport`) and `public/index.html` runtime card to surface clear upgrade banner when `< 26.0.0` and soft note when `< 26.15.1`.
  - Update `AGENTS.md` and `README.md` Node floor lines cleanly.
- [ ] **Step 4: Verify**
  ```powershell
  npm run typecheck; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  npm run lint; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  node --test tests/v14-node26-gate.test.mjs tests/contracts-parity.test.mjs; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  ```
  Expected: `0` typecheck/lint errors; all tests PASS.
- [ ] **Step 5: Commit**
  ```powershell
  git add package.json app.mjs Chay-ST-Optimizer.bat Chay-ST-Optimizer.sh Chay-ST-Optimizer.command modules/system-info.mjs modules/optimizer-controller.mjs modules/scan-checklist.mjs types/contracts.d.ts public/js/main.mjs public/index.html AGENTS.md README.md tests/v14-node26-gate.test.mjs
  git commit -m "feat(runtime): enforce Node >= 26.0.0 gate with < 26.15.1 security hint (V14-0)"
  ```

---

### Task 2: `V14-1` — Lazy Mount 13 Cold Routers in `src/server-startup.js`

**Files:**
- Create: `modules/patches/server-startup-patch.mjs` (`// @ts-check`)
- Modify: `modules/vanilla-baseline.mjs:11` (add lazy-router marker `_stLazyRouterV14` to `ST_LAGFIX_CORE_MARKER_RE`)
- Modify: `modules/core-patch-specs.mjs` (add `'patch_v14_lazy_routers::src/server-startup.js'` predicate)
- Modify: `modules/patch-units.mjs` & `modules/patch-registry.mjs` (register `patch_v14_lazy_routers` targeting `src/server-startup.js`, `dependsOn: []`, `safetyTier: 'safe'`)
- Modify: `modules/patcher.mjs` & `modules/scan-checklist.mjs` (wire the new patch unit & checklist entry)
- Create: `tests/v14-lazy-routers.test.mjs`

**Interfaces:**
- Consumes: `patchJsFile` (`modules/patch-primitives.mjs`), `isCoreHookApplied` (`modules/core-patch-specs.mjs`).
- Produces: `patchServerStartupLazyRouters(ctx)` returning `{ changed: boolean, status: string, reason?: string }`.
- Cold router allowlist (only transform routers actually imported & mounted in the target file — safe across ST `1.18.0 – 1.20.1+`): `tokenizers`, `novelai`, `stable-diffusion`, `horde`, `vectors`, `translate`, `classify`, `caption`, `search`, `speech`, `azure`, `minimax`, `volcengine`.
- Injected helper signature inside `src/server-startup.js`: `function _stLazyRouterV14(specifier)` returning Express middleware `(req, res, next) => ...` that dedupes `import(specifier)` via a shared Promise, caches the resolved `router`, forwards `next(err)` on import failure, and dispatches `router(req, res, next)`.

- [ ] **Step 1: Write failing FM2 tests in `tests/v14-lazy-routers.test.mjs`**
  - Verify ST `1.20.1`-shape `server-startup.js` (all 13 routers, LF & CRLF): static imports replaced cleanly, `node --check` passes, idempotent on re-run (`already_applied`), `isCoreHookApplied` flips `false → true`.
  - Verify ST `1.18/1.19`-shape fixture (missing `volcengine`, `minimax`): only present cold routers converted; zero broken references.
  - Execute generated `_stLazyRouterV14` against a temp mock ESM router: assert 5 concurrent requests trigger exactly **`1`** dynamic `import()`, preserve HTTP method/URL/status/body, and forward rejected import via `next(err)`.
  - Verify `isLikelyStLagFixModified()` matches patched `src/server-startup.js` so **Cập nhật ST An Toàn** restores it cleanly.
- [ ] **Step 2: Run test to verify it fails**
  - Run: `node --test tests/v14-lazy-routers.test.mjs`
  - Expected: FAIL (`server-startup-patch.mjs` not found).
- [ ] **Step 3: Implement `modules/patches/server-startup-patch.mjs` and register in baseline/specs/units/registry/patcher/checklist**
  - Leave all 11 core routers and any router with boot-time side effects eagerly imported.
  - Never modify `src/endpoints/*.js` inside this task.
- [ ] **Step 4: Verify & run A/B Gate `A1`**
  ```powershell
  npm run typecheck; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  npm run lint; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  node --test tests/v14-lazy-routers.test.mjs tests/contracts-parity.test.mjs; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  ```
  - **A/B Gate `A1`**: Measure `5` cold boots in an isolated `--dataRoot` sandbox (before vs after): confirm idle RSS drop **`>= 80 MB`**, PC cold boot drop **`>= 300 ms`** (`>= 800 ms` Android), and `HTTP 200` on `/api/vector/list`, `/api/translate`, `/api/tokenizers/gpt2/encode`.
- [ ] **Step 5: Commit**
  ```powershell
  git add modules/patches/server-startup-patch.mjs modules/vanilla-baseline.mjs modules/core-patch-specs.mjs modules/patch-units.mjs modules/patch-registry.mjs modules/patcher.mjs modules/scan-checklist.mjs tests/v14-lazy-routers.test.mjs
  git commit -m "feat(boot): lazy-mount 13 cold Express routers in server-startup.js (V14-1)"
  ```

---

### Task 3: `V14-4` — LAN `CompressionStream('gzip')`, Zstd NDJSON, Dynamic Threshold & SQLite `3.54` Hygiene

**Files:**
- Modify: `modules/patches/frontend-render-patch.mjs:1212-1224` (`patchRequestCompressionJs` — add native `CompressionStream('gzip')` path for non-loopback with `fflate` fallback)
- Modify: `modules/core-patch-specs.mjs:465-466` (`request-compression.js` predicate for `_stNativeGzipStreamV14`)
- Modify: `templates/st-v8-storage-engine.js:759-782` (`streamNdjsonChatResponse` — add `zlib.createZstdCompress` level 1 when non-loopback + `Accept-Encoding: zstd` + `!ST_LAGFIX_DISABLE_LAN_ZSTD`)
- Modify: `modules/patches/chats-buffer-server-patch.mjs:434-439` (dynamic NDJSON threshold: `8 MB` Android/`<= 6 GB` RAM, `24 MB` PC; preserve `isChatLoading`/`_stSafeGetChatGuard`)
- Modify: `templates/st-sqlite-store.js:385,461-498,565-617` (`mod.Database || mod.DatabaseSync`, `PRAGMA analysis_limit = 400`, `PRAGMA optimize(0x10002)` on open, periodic `PRAGMA optimize` every `1000` writes, `PRAGMA shrink_memory` helper)
- Create: `tests/v14-lan-sqlite.test.mjs`

**Interfaces:**
- Consumes: `zlib.createZstdCompress`, `zlib.constants.ZSTD_c_compressionLevel`, `readNdjsonChatResponse` (`templates/st-v8-chat-io.js:545-601`).
- Produces: `streamNdjsonChatResponse(response, chatFilePath, fileSize, options?)` with `{ request?, disableZstd? }` backwards compatibility; `store.shrinkMemory()` and periodic `optimize` in `createSqliteStore()`.

- [ ] **Step 1: Write failing FM3 tests in `tests/v14-lan-sqlite.test.mjs`**
  - Assert patched `request-compression.js` skips `127.0.0.1`/`localhost`, uses `CompressionStream('gzip')` via `Blob.stream()` on non-loopback hosts, falls back to `fflate` when `CompressionStream` is absent or throws, and produces valid gzip bytes matching original JSON byte-for-byte.
  - Assert `streamNdjsonChatResponse` emits `Content-Encoding: zstd` ONLY for non-loopback requests sending `Accept-Encoding: zstd` when `ST_LAGFIX_DISABLE_LAN_ZSTD !== '1'`, decodes cleanly via `zlib.zstdDecompressSync` with exact SHA-256 parity, skips zstd on `127.0.0.1` or when `Accept-Encoding` omits `zstd`, and cleans up stream on premature `res.close` abort.
  - Assert dynamic NDJSON threshold selects `8 MB` for Android/low-RAM hints and `24 MB` for PC (never hardcoded `128 MB`), preserving `X-ST-NDJSON: force` and `st.size > 450 MB` fallback.
  - Assert `st-sqlite-store.js` opens via `mod.Database || mod.DatabaseSync`, runs `PRAGMA analysis_limit = 400` & `PRAGMA optimize(0x10002)` without error on Node 26 `SQLite 3.54`, runs periodic `optimize` on write count threshold, exposes `shrinkMemory()`, and does NOT add redundant `idx_wi_fts_entries_fp_id`.
- [ ] **Step 2: Run test to verify it fails**
  - Run: `node --test tests/v14-lan-sqlite.test.mjs`
  - Expected: FAIL.
- [ ] **Step 3: Implement changes across the 5 target files**
  - Keep `SAVE-SAFETY-INVARIANTS.md` intact: `getChat` MUST keep `isChatLoading` / `_stSafeGetChatGuard` active throughout chunked NDJSON streaming.
  - Update `tests/st-120-compat.test.mjs` or `tests/chat-and-save-safety.test.mjs` only if an old literal assertion pinned `128 * 1024 * 1024`.
- [ ] **Step 4: Verify & run Wave 1 Benchmark Checkpoint (`A1` + `A4`)**
  ```powershell
  npm run typecheck; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  npm run lint; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  node --test tests/v14-lan-sqlite.test.mjs tests/chat-and-save-safety.test.mjs tests/st-120-compat.test.mjs; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  ```
  - **A/B Gate `A4`**: Benchmark `25 MB` LAN upload (`20 Mbps` simulated uplink: `CompressionStream` vs `fflate`) and `35 MB` / `2.000`-turn chat load (Zstd NDJSON vs raw JSON): confirm `>= 60%` faster upload compression, `>= 40%` lower peak RAM, `>= 65%` fewer NDJSON LAN bytes, `>= 50%` lower Max Long Task, `100%` SHA-256 `chat[]` parity.
- [ ] **Step 5: Commit**
  ```powershell
  git add modules/patches/frontend-render-patch.mjs modules/core-patch-specs.mjs templates/st-v8-storage-engine.js modules/patches/chats-buffer-server-patch.mjs templates/st-sqlite-store.js tests/v14-lan-sqlite.test.mjs
  git commit -m "feat(lan,sqlite): native CompressionStream upload, zstd NDJSON, dynamic threshold & SQLite 3.54 pragmas (V14-4)"
  ```

---

## Wave 2 — Khóa Observer (`V14-2`) & Điểm Nóng INP + Sharded `tokenCache` (`V14-3`) (Tasks 4–6)

### Task 4: `V14-2` — RossAscends `<math>` Guard, Safe 3rd-Party `MutationObserver` Coalescer & `ResizeObserver`

**Files:**
- Create: `extensions/ST-SpeedBoost/observer-coalescer.js` (`// @ts-check`, standalone — NO `modules/` imports!)
- Modify: `modules/st-workspace.mjs` (register `'observer-coalescer.js'` in `ST_SPEEDBOOST_FILES`)
- Modify: `extensions/ST-SpeedBoost/runtime-guards.js:327-378` (delegate `st-chatu8-dna` + generalized 3rd-party observer coalescing to `observer-coalescer.js`; honor `prefs.v9CompatMode === true`)
- Modify: `modules/patches/frontend-render-patch.mjs` (patch `public/scripts/RossAscends-mods.js` lines `70–88` `<math>` guard + lines `863–883` `ResizeObserver` `borderBoxSize`)
- Modify: `modules/core-patch-specs.mjs` (predicate for `RossAscends-mods.js` `_stRossObserverV14`)
- Create: `tests/v14-observer-coalescer.test.mjs`

**Interfaces:**
- Consumes: `globalThis.__ST_STREAM_ACTIVE__`, `globalThis.__ST_IS_SCROLLING__`, `globalThis.__ST_STREAM_SETTLED_HOOKS__`, `prefs.v9CompatMode`.
- Produces: `installObserverCoalescer(win, prefs)` returning `{ destroy(): void, flushNow(): void, getStats(): { coalesced: number, flushed: number, droppedDetachedAdded: number, preservedRemoved: number } }`.

- [ ] **Step 1: Write failing FM4 tests in `tests/v14-observer-coalescer.test.mjs`**
  - Assert `st-chatu8-dna` behavior stays preserved.
  - Assert subtree observer on `#chat`/`body` coalesces bursts into `80–120 ms` batches ONLY while `__ST_STREAM_ACTIVE__ || __ST_IS_SCROLLING__`, immediately bypasses within `300 ms` of `pointerdown`/`keydown`, deduplicates detached `addedNodes` (`isConnected === false`), **preserves 100% of `removedNodes`**, flushes synchronously on `<iframe>`, `<script>`, `#curEditTextarea`, `takeRecords()`, and `__ST_STREAM_SETTLED_HOOKS__` (`isFinal`).
  - Assert observers targeting `attributes`/`characterData` on specific child elements bypass coalescing.
  - Assert `v9CompatMode === true` disables the coalescer cleanly (`destroy()` restores native `MutationObserver`).
  - Assert patched `RossAscends-mods.js` skips `<math>` scan while streaming, flushes once on settled hook, and reads `entry.borderBoxSize?.[0]?.blockSize` with `Math.abs(deltaHeight) > 1` guard.
  - Assert `extensions/ST-SpeedBoost/index.js` line count remains `< 650` and `ST_SPEEDBOOST_FILES` includes `observer-coalescer.js`.
- [ ] **Step 2: Run test to verify it fails**
  - Run: `node --test tests/v14-observer-coalescer.test.mjs`
  - Expected: FAIL.
- [ ] **Step 3: Implement `observer-coalescer.js`, wire into `runtime-guards.js` and `ST_SPEEDBOOST_FILES`, and patch `RossAscends-mods.js`**
  - Do NOT add lines to `extensions/ST-SpeedBoost/index.js` (currently `648/650`).
- [ ] **Step 4: Verify & run A/B Gate `A2`**
  ```powershell
  npm run typecheck; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  npm run lint; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  node --test tests/v14-observer-coalescer.test.mjs tests/contracts-parity.test.mjs; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  ```
  - **A/B Gate `A2`**: Bug Hunter CDP live (`Edge 159` & `Chrome 159`, heavy RPG card + `>= 10` ext, `2.000` chars @ `30 chunk/s` + 100-floor scroll): confirm `>= 30%` `LoAF.blockingDuration` drop or `>= 25%` P95 frame time drop, `100%` DOM parity post-`isFinal`.
- [ ] **Step 5: Commit**
  ```powershell
  git add extensions/ST-SpeedBoost/observer-coalescer.js extensions/ST-SpeedBoost/runtime-guards.js modules/st-workspace.mjs modules/patches/frontend-render-patch.mjs modules/core-patch-specs.mjs tests/v14-observer-coalescer.test.mjs
  git commit -m "feat(perf): guard RossAscends math observer and coalesce 3rd-party MutationObservers safely (V14-2)"
  ```

---

### Task 5: `V14-3` (Part A) — Swipe, `messageEditCancel`, `PromptManager.render()` Gate & `#send_textarea`

**Files:**
- Modify: `modules/patches/frontend-render-patch.mjs` (patch `public/script.js` Swipe `11807–11900` + `messageEditCancel` `9755–9796`; extend `patchPromptManagerJs` `1234–1333` for `render()` visibility gate; patch `RossAscends-mods.js:885–900` `#send_textarea` height guard)
- Modify: `extensions/ST-SpeedBoost/style.css` (suppress `#send_textarea` `clip-path`/`transition: clip-path` when `--prog: 0%` / idle)
- Modify: `modules/core-patch-specs.mjs` (update detection predicates for `script.js`, `PromptManager.js`, `RossAscends-mods.js`)
- Create: `tests/v14-inp-and-tokencache.test.mjs` (Part A INP tests; Task 6 appends sharded `tokenCache` tests)

**Interfaces:**
- Produces:
  - Swipe LRU (`maxEntries = 16`, key `chatId|mesId|swipeId|rawHash|regexEpoch|mvuVarEpoch`, bypasses `<iframe` and dynamic macros, still emits `MESSAGE_SWIPED`/`CHARACTER_MESSAGE_RENDERED`), sets `--slide-mes-x-*` on `swipedElementsDiv` elements (never `document.documentElement`), clears `--slide-mes-x-duration` (fixing stock ST typo).
  - Edit-cancel DOM snapshot helper (`_stEditCancelSnapshots` `Map<number, DocumentFragment | string>`, cleared on save/chat change).
  - `PromptManager.render()` visibility gate (`_stPmDirty = true` while `#left-nav-panel.closedDrawer`, flushed once on drawer open with async token recount).
  - `#send_textarea` guard: `if (sendTextArea.style.height !== 'auto') sendTextArea.style.height = 'auto';` (preserving `field-sizing: content`).

- [ ] **Step 1: Write failing FM5 (Part A) tests in `tests/v14-inp-and-tokencache.test.mjs`**
  - Verify Swipe sets CSS vars on `swipedElementsDiv` (0 writes to `document.documentElement.style`), cleans `--slide-mes-x-duration`, skips `jQuery.animate` under `st-smooth-gpu`, hits LRU on repeated swipe with unchanged key, invalidates on regex/MVU epoch bump, and bypasses messages containing `<iframe`.
  - Verify `messageEditCancel` restores snapshot without calling `messageFormatting()`, clears snapshot on save or chat switch.
  - Verify `PromptManager.render()` skips `tryGenerate()` & DOM rebuild while `#left-nav-panel` has `closedDrawer`, sets `_stPmDirty = true`, and flushes once when drawer opens.
  - Verify `#send_textarea` sets `style.height = 'auto'` on first input (`'' → 'auto'`) and skips subsequent keystrokes (`'auto'`).
- [ ] **Step 2: Run test to verify it fails**
  - Run: `node --test tests/v14-inp-and-tokencache.test.mjs`
  - Expected: FAIL.
- [ ] **Step 3: Implement minimal patches across `frontend-render-patch.mjs`, `core-patch-specs.mjs`, and `extensions/ST-SpeedBoost/style.css`**
  - Preserve LF & CRLF support and existing `patchPromptManagerJs` `_stFastPromptToggleV51` / `_stLazyDragV114` hooks.
- [ ] **Step 4: Verify**
  ```powershell
  npm run typecheck; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  npm run lint; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  node --test tests/v14-inp-and-tokencache.test.mjs tests/st-120-compat.test.mjs; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  ```
  Expected: `0` typecheck/lint errors; all tests PASS.
- [ ] **Step 5: Commit**
  ```powershell
  git add modules/patches/frontend-render-patch.mjs modules/core-patch-specs.mjs extensions/ST-SpeedBoost/style.css tests/v14-inp-and-tokencache.test.mjs
  git commit -m "feat(inp): localize swipe vars + LRU, snapshot edit cancel, gate closed PromptManager & smooth textarea (V14-3a)"
  ```

---

### Task 6: `V14-3` (Part B) — Sharded `tokenCache` by `chatId` on `localforage`/IndexedDB

**Files:**
- Modify: `templates/st-v8-token-client.js` (add standalone sharded store helpers: `createShardedTokenCacheController({ store, legacyKey, indexKey })`)
- Modify: `modules/patches/wave-http-boot-patch.mjs:216-245` (wire `loadTokenCache`, `saveTokenCache`, `resetTokenCache`, `getTokenCacheObject` in `public/scripts/tokenizers.js` to sharded `tc:<chatId>` keys)
- Modify: `modules/core-patch-specs.mjs` (`tokenizers.js` predicate for `_stShardedTokCacheV14`)
- Modify: `tests/v14-inp-and-tokencache.test.mjs` (append FM5 Part B sharding tests)

**Interfaces:**
- Consumes: ST's `localforage` `objectStore` (`SillyTavern_ChatCompletions`), `templates/st-v8-token-client.js`.
- Produces: `createShardedTokenCacheController` with `{ loadActiveChat(chatId), markDirty(chatId), flushDirty(), resetAll(), getIndex(), migrateLegacyOnce() }` using keys `tc:<chatId>` and index `tc:__chats__`.

- [ ] **Step 1: Add failing FM5 (Part B) tests to `tests/v14-inp-and-tokencache.test.mjs`**
  - Verify saving chat A writes ONLY `tc:chat-a` and `tc:__chats__` (never rewrites chat B or monolithic `'tokenCache'`).
  - Verify lazy 1-way migration from legacy `'tokenCache'` preserves 100% of token entries across all chats and clears legacy key only after all shards persist cleanly.
  - Verify `resetAll()` removes every `tc:*` shard, `tc:__chats__`, and legacy `'tokenCache'`.
  - Verify works identically on HTTP LAN (zero OPFS/Secure Context dependency).
  - Verify `getTokenCacheObject()` callers remain 100% backwards compatible.
- [ ] **Step 2: Run test to verify it fails**
  - Run: `node --test tests/v14-inp-and-tokencache.test.mjs`
  - Expected: FAIL.
- [ ] **Step 3: Implement sharded `tokenCache` in `templates/st-v8-token-client.js` and wire in `modules/patches/wave-http-boot-patch.mjs`**
  - Keep `pagehide`/`beforeunload` flush intact from `_stDebounceTokCacheV119`.
- [ ] **Step 4: Verify & run Wave 2 Benchmark Checkpoint (`A2` + `A3`)**
  ```powershell
  npm run typecheck; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  npm run lint; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  node --test tests/v14-inp-and-tokencache.test.mjs tests/contracts-parity.test.mjs; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  ```
  - **A/B Gate `A3`**: Event Timing API (`500` turns, `150` preset items, `40` regex, `50.000` token keys across `100` chats): confirm Swipe repeat `>= 50%` faster, Edit Cancel `< 1 ms`, closed Preset `0` renders, `saveTokenCache` `>= 80%` fewer bytes/ms, typing INP P95 `< 25 ms`.
- [ ] **Step 5: Commit**
  ```powershell
  git add templates/st-v8-token-client.js modules/patches/wave-http-boot-patch.mjs modules/core-patch-specs.mjs tests/v14-inp-and-tokencache.test.mjs
  git commit -m "feat(storage): shard IndexedDB tokenCache per chatId with safe legacy migration (V14-3b)"
  ```

---

## Wave 3 — Font/GPU & Display-Proxy (`V14-5`), Đa Tab & Bền Vững ST `1.21` (`V14-6`) (Tasks 7–10)

### Task 7: `V14-5` (Part A) — Clean Font (Việt/CJK/Emoji) & GPU Layer Cleanup (Zero Image Changes)

**Files:**
- Modify: `modules/patches/wave-http-boot-patch.mjs:28-75` (inject font preloads for `NotoSans-Regular.woff2` + `fa-solid-900.woff2`, `font-display: swap` override for Font Awesome 6 Free, `font-weight: 800` for `ExtraBold`, and Vietnamese/CJK/Emoji fallback stack)
- Modify: `extensions/ST-SpeedBoost/style.css` (under `html.st-smooth-gpu`: override `html` `-webkit-transform: none; -webkit-backface-visibility: visible; -webkit-perspective: none;` while keeping `#st_sb_gpu_lite` opt-in for `#chat` `text-shadow`)
- Create: `tests/v14-font-gpu-imgproxy.test.mjs` (Part A font/GPU tests; Task 8 appends proxy tests)

**Interfaces:**
- Produces: idempotent `<!-- [ST-LagFix v14] font-preload -->` block in `public/index.html` and clean `html.st-smooth-gpu` compositor reset.

- [ ] **Step 1: Write failing font/GPU tests in `tests/v14-font-gpu-imgproxy.test.mjs`**
  - Assert `public/index.html` gets `<link rel="preload" as="font" type="font/woff2" crossorigin>` for exactly `NotoSans-Regular.woff2` and `fa-solid-900.woff2` (idempotent on re-run, preserves existing `modulepreload` block).
  - Assert `font-display: swap` override applies to `"Font Awesome 6 Free"` and fallback stack covers Vietnamese, CJK (`Noto Sans CJK` / `PingFang` / `Yu Gothic` / `Microsoft YaHei`), and Color Emoji.
  - Assert `extensions/ST-SpeedBoost/style.css` resets `html` `translateZ(0)` / `perspective: 1000` inside `html.st-smooth-gpu` without forcibly stripping `#chat` `text-shadow` outside `#st_sb_gpu_lite`.
- [ ] **Step 2: Run test to verify it fails**
  - Run: `node --test tests/v14-font-gpu-imgproxy.test.mjs`
  - Expected: FAIL.
- [ ] **Step 3: Implement font preload injection in `wave-http-boot-patch.mjs` and GPU reset in `extensions/ST-SpeedBoost/style.css`**
- [ ] **Step 4: Verify**
  ```powershell
  npm run typecheck; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  npm run lint; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  node --test tests/v14-font-gpu-imgproxy.test.mjs tests/v13-boot-and-presend.test.mjs; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  ```
  Expected: `0` typecheck/lint errors; all tests PASS.
- [ ] **Step 5: Commit**
  ```powershell
  git add modules/patches/wave-http-boot-patch.mjs extensions/ST-SpeedBoost/style.css tests/v14-font-gpu-imgproxy.test.mjs
  git commit -m "feat(ui,gpu): preload hot woff2 fonts, add Vi/CJK/Emoji fallbacks & clear root translateZ(0) (V14-5a)"
  ```

---

### Task 8: `V14-5` (Part B) — Server `@jimp/wasm-webp` Display-Proxy (Auto on Android/LAN, OFF by Default on PC)

**Files:**
- Modify: `modules/shared-constants.mjs` (add `IMG_PROXY: '/api/plugins/st-lagfix-server/img-proxy'` to `PLUGIN_ROUTES`)
- Modify: `templates/st-v10-server-plugin.mjs` (implement `GET /img-proxy` using ST's bundled `@jimp/core`, `@jimp/plugin-resize`, `@jimp/wasm-webp` via dynamic import — `0 npm install`)
- Modify: `extensions/ST-SpeedBoost/chat-viewport.js:408-439,480-759` (opt-in Display-Proxy URL rewriter preserving `data-st-orig-src`, `expandMessageMedia()` full-res click, and clean dehydration/rehydration)
- Modify: `extensions/ST-SpeedBoost/drawer-ui.js` (add `displayImageProxy` select: `auto` [default = Android/LAN only, **OFF on PC**] / `off` / `on`)
- Modify: `tests/v14-font-gpu-imgproxy.test.mjs` (append FM6 security & default-off PC tests)

**Interfaces:**
- Consumes: `requireMultiUserSession`, ST `request.user.directories.userImages`, `isAnimatedWebP` / `isAnimatedApng` magic byte checks.
- Produces: `GET /api/plugins/st-lagfix-server/img-proxy?src=<rel>&w=<128..2048>` returning resized WebP (`X-Content-Type-Options: nosniff`, `ETag`, LRU cap) or redirecting/returning original untouched for animated/small/unsupported files.

- [ ] **Step 1: Add failing FM6 tests to `tests/v14-font-gpu-imgproxy.test.mjs`**
  - Assert traversal paths (`../secrets.json`, absolute paths, symlink escaping `userImages`) return `400`/`403`.
  - Assert multi-user request without `req.user.profile.handle` returns `403`.
  - Assert animated WebP (`ANIM`/`ANMF`), APNG (`acTL`), and `.gif` are bypassed untouched (never frozen).
  - Assert `displayImageProxy: 'auto'` evaluates to **`false`** on PC `127.0.0.1`/`localhost` and **`true`** on Android or non-loopback LAN hosts.
  - Assert rewriting sets `data-st-orig-src`, falls back to original URL on proxy error/404 (`enableServerPlugins: false`), and keeps `expandMessageMedia()` reading `mediaAttachment.url` full-res.
  - Assert `extensions/ST-SpeedBoost/index.js` stays `< 650` lines.
- [ ] **Step 2: Run test to verify it fails**
  - Run: `node --test tests/v14-font-gpu-imgproxy.test.mjs`
  - Expected: FAIL.
- [ ] **Step 3: Implement `/img-proxy` in `templates/st-v10-server-plugin.mjs` and client hook in `chat-viewport.js` + `drawer-ui.js`**
  - Register `IMG_PROXY` in `modules/shared-constants.mjs`. Keep `templates/` and `extensions/` standalone.
- [ ] **Step 4: Verify & run A/B Gate `A5`**
  ```powershell
  npm run typecheck; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  npm run lint; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  node --test tests/v14-font-gpu-imgproxy.test.mjs tests/contracts-parity.test.mjs; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  ```
  - **A/B Gate `A5`**: Chat with `20` CG images `2048–4096 px` in `600 px` column (LAN/Android): confirm `>= 70%` fewer network bytes, `>= 50%` lower Renderer+GPU image RAM/VRAM, `0` frozen animations, `0` broken full-res zoom, PC default `100%` original images.
- [ ] **Step 5: Commit**
  ```powershell
  git add modules/shared-constants.mjs templates/st-v10-server-plugin.mjs extensions/ST-SpeedBoost/chat-viewport.js extensions/ST-SpeedBoost/drawer-ui.js tests/v14-font-gpu-imgproxy.test.mjs
  git commit -m "feat(images): add @jimp/wasm-webp display-proxy auto-enabled only on Android/LAN (V14-5b)"
  ```

---

### Task 9: `V14-6` — 2-Tier Multi-Tab Sync (`BroadcastChannel` + `Web Locks`), Drop `quick-replies.js` Patch & Weekly ST `staging` Preflight CI

**Files:**
- Create: `extensions/ST-SpeedBoost/multitab-sync.js` (`// @ts-check`, standalone — NO `modules/` imports!)
- Modify: `modules/st-workspace.mjs` (register `'multitab-sync.js'` in `ST_SPEEDBOOST_FILES`)
- Modify: `extensions/ST-SpeedBoost/runtime-guards.js` (wire `installMultiTabSync()` beside `installTabAntiResetGuard()`)
- Modify: `templates/st-v9-preset-mirror.js:92-100,217-232`, `templates/st-v8-settings-client.js:1058-1062` (emit/listen minimal invalidation hooks on `globalThis`)
- Modify: `modules/patches/png-and-chars.mjs:64-85` & `modules/core-patch-specs.mjs` (stop injecting `/st-list` into `src/endpoints/quick-replies.js`; route client lookup to `PLUGIN_ROUTES.QUICK_REPLIES_LIST` with native ST fallback when `enableServerPlugins: false`)
- Create: `.github/workflows/st-staging-preflight.yml` (weekly cron + `workflow_dispatch`, runs `runDryRunPreflight` against `SillyTavern/SillyTavern` `staging` shallow clone, read-only)
- Create: `tests/v14-multitab-and-preflight.test.mjs`

**Interfaces:**
- Produces: `installMultiTabSync(opts)` returning `{ broadcast(evt), claimChat(chatKey), destroy() }`. Broadcast payload strictly `{ type: 'preset' | 'wi' | 'settings' | 'token' | 'chat_claim' | 'chat_ack', key?: string, etag?: string, tabId: string, ts: number }` (`< 200 B`, zero chat text).

- [ ] **Step 1: Write failing FM7 tests in `tests/v14-multitab-and-preflight.test.mjs`**
  - Assert `BroadcastChannel` sync invalidates `preset-mirror`, `worldInfoCache`, `resetSettingsDeltaState()`, and `tokenCache` across 2 simulated tabs with payload `< 200 B` and zero message body leak.
  - Assert `claimChat()` resolves within `150 ms` without throwing/blocking when peer tab never responds (frozen Android tab), and triggers soft non-blocking warning callback when peer acks the same chat.
  - Assert HTTP LAN mock (`navigator.locks === undefined`) works cleanly via `BroadcastChannel` without throwing.
  - Assert `pagehide` releases held lock and `pageshow` (`persisted: true`) revalidates without blocking `bfcache`.
  - Assert `src/endpoints/quick-replies.js` is no longer modified by `png-and-chars.mjs`, and client fallback works cleanly when plugin returns `404`.
  - Assert `.github/workflows/st-staging-preflight.yml` parses cleanly and references `runDryRunPreflight`.
  - Assert `extensions/ST-SpeedBoost/index.js` `< 650` lines.
- [ ] **Step 2: Run test to verify it fails**
  - Run: `node --test tests/v14-multitab-and-preflight.test.mjs`
  - Expected: FAIL.
- [ ] **Step 3: Implement `multitab-sync.js`, invalidation hooks, `quick-replies.js` patch removal, and `.github/workflows/st-staging-preflight.yml`**
- [ ] **Step 4: Verify & run Wave 3 Benchmark Checkpoints (`A6` + `A7`)**
  ```powershell
  npm run typecheck; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  npm run lint; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  node --test tests/v14-multitab-and-preflight.test.mjs tests/contracts-parity.test.mjs; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  ```
  - **A/B Gate `A6` & `A7`**: Verify 2-tab sync `< 50 ms` on `127.0.0.1` + HTTP LAN (`0` deadlock, `0` `bfcache` break), confirm `quick-replies.js` clean in `git diff`, and run `runDryRunPreflight` across ST `1.18.0 / 1.19.1 / 1.20.1 / staging` (`0%` regression vs `v13` `B1–B8`).
- [ ] **Step 5: Commit**
  ```powershell
  git add extensions/ST-SpeedBoost/multitab-sync.js extensions/ST-SpeedBoost/runtime-guards.js modules/st-workspace.mjs templates/st-v9-preset-mirror.js templates/st-v8-settings-client.js modules/patches/png-and-chars.mjs modules/core-patch-specs.mjs .github/workflows/st-staging-preflight.yml tests/v14-multitab-and-preflight.test.mjs
  git commit -m "feat(sync,ci): add HTTP-LAN 2-tier multi-tab sync, drop quick-replies core patch & add ST staging preflight CI (V14-6)"
  ```

---

### Task 10: Version Bump `14.0.0`, Full Verification Gate, Release Packaging & Final Whole-Branch Review

**Files:**
- Modify (via script): `node scripts/bump-version.mjs 14.0.0` (updates 9 tracked version files)
- Modify: `CHANGELOG.md` (prepend `## v14.0.0` in plain Vietnamese with measured `A1`–`A7` results, zero private info, zero external optimizer repo mentions)

- [ ] **Step 1: Bump version & write `CHANGELOG.md`**
  ```powershell
  node scripts/bump-version.mjs 14.0.0; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  ```
- [ ] **Step 2: Run full local verification & privacy gates**
  ```powershell
  npm run version:check; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  npm run lint; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  npm run typecheck; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  npm run test:fast -- --all --ci-env; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  $lines = (Get-Content 'extensions\ST-SpeedBoost\index.js').Count
  Write-Host "ST-SpeedBoost/index.js lines: $lines"
  if ($lines -ge 650) { exit 1 }
  python -X utf8 scripts/pack-release-zip.py; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  ```
  Expected: `VERSION_OK 14.0.0`, `0` lint/typecheck errors, all tests PASS (note `ST_RUNNING` if live port `8000` is active), `index.js < 650`, release `.zip` contains `NOTICE` and excludes `types/` & `jsconfig.json`.
- [ ] **Step 3: Independent whole-branch review (fresh read-only reviewer)**
  - Verify `git diff main` for: privacy (`0` local paths/emails/hardware/card names), license compliance (`PolyForm-Noncommercial-1.0.0`, zero external-repo mentions), `SAVE-SAFETY-INVARIANTS.md`, `A1`–`A7` pass/kill gates documented honestly, and clean `ST-SpeedBoost` standalone boundaries.
- [ ] **Step 4: Commit & open PR (do NOT merge/tag/release until user explicitly approves)**
  - Commit `chore(release): prepare v14.0.0`, push feature branch, open PR, wait for CI (`unit-tests`, `Analyze`, `CodeQL`), then report results and wait for user approval to merge & publish `v14.0.0`.

# ST-LagFix-Optimizer — Domain Glossary (`GLOSSARY.md`)

Canonical terms for the core modules, seams, and invariants of `ST-LagFix-Optimizer` (introduced and formalized in `v11.3.0`).

## 1. ChatDomLifecycle
- **Files**: `extensions/ST-SpeedBoost/chat-viewport.js`, `extensions/ST-SpeedBoost/style.css`, `templates/st-v8-media-lru.js`
- **Role**: Single owner (`__ST_CHAT_DOM_OWNER__ = 'ST-SpeedBoost'`) of `#chat` DOM observation, viewport virtualization, scroll-state tracking, and lazy media/iframe scheduling.
- **Invariants**:
  - **Single `#chat` MutationObserver (`v11.4.4`)**: When `ST-SpeedBoost` owns `#chat`, `chat-viewport.js` detaches any standalone observer from `st-v8-media-lru.js` and drives `sweepChatMediaBlobs()` on its single `#chat` observer + `handleChatChanged()` lifecycle (zero duplicate subtree scans).
  - `RECENT_UNVIRTUALIZED_MES_COUNT = 2`: The 2 newest messages stay excluded from iframe deferral so active turns never flicker.
  - `CV_VIRT_MIN_MES_COUNT = 12` & `CV_VIRT_KEEP_RECENT = 6` (`v11.3.2`): Sub-block `content-visibility: auto` on `.mes_text > p, div, ...` is forbidden (wrong `96px` height guesses cause `scrollHeight` jumps while scrolling). Instead, chats `<= 12` messages (`<= 6` in Ultra-Lite) use 0 virtualization, while longer chats measure exact `offsetHeight` in a 2-phase read→write batch during idle time and apply `.st-mes-cv-virt` (`contain-intrinsic-block-size: auto <h>px`) only to older settled turns.
  - **Zero Scroll-Notch Reflow**: Never toggles a subtree-wide CSS class like `#chat.st-is-scrolling *` and never calls synchronous `getBoundingClientRect()` or injects `<style>` into iframe `contentDocument`s during scroll.
  - **Streaming Pause Seam (`window.__ST_STREAM_ACTIVE__`)**: While AI streaming is active, chat-level `MutationObserver` work in `chat-viewport.js`, `st-v8-media-lru.js`, `keyboard.js`, and `a11y.js` yields/defers until streaming settles so frame pacing stays near display refresh rate.

## 2. StreamRenderer & Steady-Read Mode
- **Files**: `templates/st-v8-stream-renderer.js`, `extensions/ST-SpeedBoost/stream-steady-read.js`, `modules/patches/waves-v8-v9-v10.mjs`, `modules/patches/frontend-and-server.mjs`
- **Role**:
  - `StreamRenderer`: rAF-coalesced `O(T)` incremental block formatter for `onProgressStreaming` (replaces forced `syncFlush: true` except on `isFinal`). Automatically unwraps single outer prose wrappers (`<content>`, `<maintext>`, `<story>`, `<response>`) during incremental block splitting so wrapped RPG cards stay `O(tail)` instead of re-formatting the entire turn on every token.
  - `Steady-Read Mode` (`prefs.streamSteadyRead`, default `false` in `ST-SpeedBoost`): Opt-in toggle that freezes visible lines (`0px` drift) while AI streams, shows a compact floating pill (`📌 Đứng chữ: BẬT/TẮT` + `↓ Xuống cuối`) only while generating, and automatically yields if the standalone TavernHelper script `ST-Stream-Steady-Read.js` is already active.

## 3. ClosedDomLifecycle
- **Files**: `templates/st-v9-closed-dom.js`, `extensions/ST-SpeedBoost/index.js`
- **Role**: Single owner of closed-drawer DOM quarantine (`st-v8-quarantined`, `content-visibility: hidden`) and closed-drawer large `<select>` option dehydration.
- **Invariants**:
  - **Cross-Realm DOM Safety**: Never relies on `el instanceof HTMLElement` or `ev.target instanceof Element` for extension drawers (TavernHelper / Vue 3 panels such as **MVU Variable Framework** create nodes in an iframe realm where `instanceof window.HTMLElement === false`). Always checks `el?.nodeType === 1` and preserves computed flex/grid display when opening `.inline-drawer-content`.
  - **Framework Select Protection**: `shouldDehydrateSelect()` skips `<select>` elements inside script/framework-managed roots (`[script_id]`, `data-v-*`, `__vueParentComponent`, or `PROTECTED_SELECT_IDS`) so Vue 3 / React VNode trees are never mutated underneath their framework.
  - **Single Quarantine CSS Owner**: Closed-drawer containment lives exclusively in `st-v9-closed-dom.js` (no duplicate `contain: strict` or `#extensions_settings2 > div:not(#regex_container)` rules in `ST-SpeedBoost/style.css`).

## 4. Lossless Stream Save
- **Files**: `modules/patches/chats-and-tokens.mjs`, `src/endpoints/chats.js`
- **Role**: Lossless NDJSON Blob streaming save (`/api/chats/st-save-stream`) with bidirectional fallback to `/api/chats/save`.
- **Invariants**:
  - **100% Lossless, Zero Save Skipping**: Never drops, deduplicates, truncates, or compresses chat save contents.
  - **MVU/Metadata-Aware Size Estimator (`_stMvuSaveEstV1132`) & Lossless Time-Sliced Streamer (`_stChunkedBlobSaveV1132`)**: Tracks actual loaded byte length from `getChat()` (`_stLoadedChatBytesByFile`) and runs a bounded zero-stringify byte walker (`_stEstJsonBytes`) over `msg.variables` + full `chat_metadata` (`LWB_SNAP`, etc.) so saves `>= 12 MB` route directly to `/api/chats/st-save-stream` and serialize heavy objects in `4 ms` cooperative slices (`_appendJson`) directly into `1 MB` `Blob` chunks without blocking scrolling.
  - **Integrity & Concurrency Serialization (`v11.3.1`)**: `trySaveChat` and `/api/chats/st-save-stream` serialize `checkChatIntegrity` + `_stGuardDestructiveChatSave` + `_stWriteChatAtomicDirect` inside `_stEnqueueChatFileOp(filePath)` (and `get` waits for active writes), while client `saveChat()` snapshots character target synchronously before `await`, tracks `_stActiveChatSaves` across switches, and chains overlapping per-file saves.

## 5. Tab Anti-Reset Guard & TabResetForensics (`v11.4.0`)
- **Files**: `extensions/ST-SpeedBoost/runtime-guards.js`, `extensions/ST-SpeedBoost/index.js`, `extensions/ST-SpeedBoost/drawer-ui.js`, `templates/st-v8-media-lru.js`, `templates/st-v9-closed-dom.js`
- **Role**: Prevents Chromium from urgently discarding/F5-resetting background SillyTavern tabs via an open-ended Web Lock (`st_lagfix_tab_keepalive`), fixed `deviceMemory` handling (`>= 8 GB` or `undefined`/`NaN` treated as normal desktop rather than low-RAM 0ms eviction), active-DOM `blob:` & Chatu8 image (`data-full-src`, `.st-chatu8-image-container`) preservation, built-in **TabResetForensics** ("Hộp đen chẩn đoán Reset Tab" in localStorage), and an opt-in **v9 Compatibility Mode (`v9CompatMode`, default `false`)** toggle that bypasses telemetry beacons, Web Lock keepalive, and `st-v9-closed-dom.js` CSS neutralization for troubleshooting.
- **Policy**:
  - **Known Low-RAM / Mobile (`0 < deviceMemory <= 6` or mobile UA)**: Trims renderer caches after leaving tab.
  - **Desktop / Masked `deviceMemory` (`undefined` / `>= 8 GB`)**: Keeps `PromptTurnMemoizer` and `MediaBlobLru` warm during short Alt-Tabs; only runs background cache trim after continuous hidden time `>= 5 minutes` (cancels immediately upon returning).
  - **Chatu8 Image Protection**: `st-v8-media-lru.js` never revokes `blob:` URLs still referenced inside live `#chat` DOM nodes or Chatu8 full-resolution image wrappers.

## 6. SettingsSaveCoordinator (`v11.4.0` Deep-Diff Delta Patch)
- **Files**: `templates/st-v8-settings-client.js`, `templates/st-v8-settings-engine.js`, `modules/patches/waves-v8-v9-v10.mjs`
- **Role**: Avoids multi-megabyte full `settings.json` saves by priming `prevHashes` + O(1) string-reference cache (`prevStringRefs`) + depth-3 `extDeepSigs` at boot (`primeSettingsBaseline`), then sending surgical `extPathsSet` / `extPathsDel` leaf deltas over `/api/settings/st-v8-patch` whenever only nested extension keys (e.g. a single regex rule or toggle inside a multi-MB `tavern_helper` setup) changed.

## 7. RegexAccel, ExprPollGuard & SlicedShowMore (`v11.4.0`)
- **Files**: `modules/patches/frontend-and-server.mjs`, `modules/patches/worldinfo-patches.mjs`, `modules/patches/chats-and-tokens.mjs`, `modules/patches/png-and-chars.mjs`
- **Role**: Pre-compiles literal prefilters and tail splitters for multi-term regexes (`_stFastRegexV114`), eliminates 1s `.is(':visible')` layout thrashing in `expressions/index.js` (`_stExprNoThrashV114`), defers `PromptManager.js` jQuery `.sortable()` until list pointer interaction (`_stLazyDragV114`), slices `showMoreMessages` in `4 ms` batches with `scrollHeight` anchor restoration (`_stSlicedShowMoreV114`), caches connected WorldInfo scrollers (`_stWiScrollerCacheV114`), adds 30s negative cache for missing thumbnail files (`_stThumbMissingCacheV114`), and unifies character cache invalidation through `_stInvalidateCharacterCaches` (`_stInvalidateCharCachesV114`).

## 8. Context-Tagged Telemetry
- **Files**: `modules/telemetry-store.mjs` (imports `sanitizeTelemetrySnapshot` directly from `templates/st-v10-server-plugin.mjs`), `templates/st-v10-server-plugin.mjs`, `extensions/ST-SpeedBoost/runtime-guards.js`, `public/js/v10-panels.mjs`
- **Role**: Records numeric-only local performance snapshots (zero chat text or PII) for the Optimizer dashboard.
- **Invariants**:
  - Every snapshot carries `surface` (`'home'` or `'chat'`), `appReadyMs`, `bootMs`, `avgFps`, `p95FrameMs`, `maxLongTaskMs`, `domNodes`, and `jsHeapMB`.
  - Before/After percentage deltas compare **only matching surfaces** (`surfaceMismatch: true` suppresses misleading apples-to-oranges percentages), and outlier spikes (`bootMs > 30000`) are never auto-pinned as the permanent Before baseline.

## 9. Fetch Shield & Local CDN Cache
- **Files**: `templates/st-v9-fetch-shield.js`, `templates/st-v9-cdn-cache.js`
- **Role**: Allowlisted read-only GET cache proxy (`/api/st-v9/ext-cache`) serving HuggingFace Xenova tokenizers, jsDelivr (`npm` and `gh`, including `fastly.jsdelivr.net` / `testingcf.jsdelivr.net` mirrors), and GitHub/GitLab raw card scripts & manifests from local RAM + disk cache. Strips numeric/hex cache-buster query params (`t`, `_`, `cb`, `ts`, `rand`, `nocache`, `cachebust`) on `manifest.json` / `channels.json` while keeping `?ref=...` intact.

## 10. Bug Hunter Regression Gates
- **Files**: `bug-hunter/run.mjs`, `bug-hunter/cdp-driver.mjs`, `bug-hunter/scenarios/*.scenario.mjs`
- **Role**: Real-server + real-browser automated regression suite running inside an isolated `--dataRoot` sandbox (zero mutation of user `data/`), verifying CRUD, MVU drawer opening before Regex, slow mouse-wheel scroll smoothness, live DOM streaming FPS, clean 0-extension boot, and tab-switch stability. Passes lightweight `QuickReplies/*.json` into sandbox and separates noisy non-SpeedBoost third-party extension errors (`thirdPartyExtJs`) from core ST / ST-LagFix fatal JS errors.

## 11. PatchCatalog & Modular Patchers (`v11.4.2`–`v11.4.3`)
- **Files**: `modules/core-patch-specs.mjs`, `modules/patch-registry.mjs`, `modules/core-patch-inspector.mjs`, `modules/preflight-engine.mjs`, `modules/patches/*.mjs`
- **Role**: Single authoritative catalog mapping every SillyTavern patch (`PATCH_REGISTRY`), its shipped sidecar files (`CORE_PATCH_SIDECARS` + `collectAllShippedSidecarTargets`), dynamically derived core target files (`collectTargetFiles`), and **100% of core JS/MJS per-file hook predicates** (`CORE_HOOK_PREDICATES`, queried via `isCoreHookApplied` / `hasCoreHookPredicate`).
- **Invariants**:
  - Every concrete non-sidecar JS/MJS `(patchId, target)` pair in `PATCH_REGISTRY` has a registered predicate in `CORE_HOOK_PREDICATES` (verified automatically by `P136`), eliminating inspector-vs-patcher drift.
  - `preflight-engine.mjs` discovers shipped sidecar targets via `collectAllShippedSidecarTargets()` instead of filename regexes.
  - `frontend-and-server.mjs`, `chats-and-tokens.mjs`, and `worldinfo-patches.mjs` act as slim facades (`< 80` lines) delegating cleanly to single-responsibility `modules/patches/*-patch.mjs` modules, with zero pass-through sidecar shims.

## 12. ServerRamPolicy & ServerRamPanel (`v11.4.4`)
- **Files**: `modules/server-ram-policy.mjs`, `modules/patches/worldinfo-server-patch.mjs`, `extensions/ST-SpeedBoost/server-ram-panel.js`, `extensions/ST-SpeedBoost/drawer-ui.js`
- **Role**: Single canonical platform 5-cache policy table (`getServerCachePolicy`, `_stGetServerCachePolicy` emitted as `cache_policy` on `/api/worldinfo/host-ram` & `/api/worldinfo/server-ram`) shared across Optimizer backend, SillyTavern server routes, and the extracted `server-ram-panel.js` browser controller.
- **Invariants**:
  - `createDrawerUi()` accepts a clean structured handle (`{ prefs, stats, env, hostRam, forensics, actions }`) and delegates all 5-cache sliders, Disk Scan, SQLite L2 summary, FTS5 search, and Vault restore UI to `server-ram-panel.js`.
  - In-place upgrade of `src/endpoints/worldinfo.js` replaces only `_stGetServerRamBounds()` through `/server-ram-clear` so existing SQLite L2 routes (`/sqlite-clear`..`/sqlite-vault-restore`) and payload telemetry stay intact.

## 13. WorkspaceFactCollector / ChecklistSynthesizer & RouteRegistrar (`v11.4.5`)
- **Files**: `modules/scanner.mjs`, `modules/scan-checklist.mjs`, `modules/http-route-registrar.mjs`, `modules/optimizer-controller.mjs`
- **Role**: Separates disk/workspace probing (`collectWorkspaceFacts` in `scanner.mjs`) from pure in-memory checklist/health-score synthesis (`synthesizeScanChecklist` and `computeHealthScore` in `scan-checklist.mjs`), and consolidates Optimizer HTTP route registration + JSON validation behind `createRouteRegistrar()` (`http-route-registrar.mjs`).
- **Invariants**:
  - `modules/scan-checklist.mjs` performs zero filesystem I/O (`0` `node:fs` / `node:path` imports) and can be exhaustively verified in-memory in `0ms`.
  - `createRouteRegistrar()` rejects duplicate `METHOD /path` keys fail-fast at startup, validates required JSON body fields/arrays declaratively (`postJson`), and preserves exact `P48` bare-`method` hygiene across `app.mjs`, `http-route-registrar.mjs`, and `optimizer-controller.mjs`.

## 14. Single-Owner Sidecars, Structural Seams & Shared Route Handlers (`v11.4.9`)
- **Files**: `modules/core-patch-specs.mjs`, `modules/patches/waves-v8-v9-v10.mjs`, `modules/patches/frontend-regex-patch.mjs`, `templates/st-v8-http-engine.js`, `templates/st-v9-cdn-cache.js`, `templates/st-v10-server-plugin.mjs`, `extensions/ST-SpeedBoost/index.js`
- **Role**: Eliminates repeated sidecar ownership across wave definitions, replaces brittle literal patch anchors (`saveSettings` and `getRegexedString`) with `findFunctionBlock` structural matchers guarded by semantic invariants, shares route-handler factories (`createAssetManifestHandler`, `createCdnCacheRequestHandler`) between core-patched and plugin v10 mounts, and snapshots/restores `EjsTemplate.compile_workers` and `cache_enabled` symmetrically in Ultra-Lite mode.
- **Invariants**:
  - Every template path in `CORE_PATCH_SIDECARS` has exactly **1 owning wave** (ordering is enforced solely by `dependsOn` in `modules/patch-registry.mjs`).
  - `findGetRegexedStringLoop()` refuses to patch if any required semantic guard (`markdownOnly`, `promptOnly`, `runOnEdit`, `minDepth`, `maxDepth`, `placement`) is absent.
  - Ultra-Lite (`setUltraLiteMode`) round-trips `render.depth`, `EjsTemplate.compile_workers`, and `EjsTemplate.cache_enabled` cleanly on toggle-off.

## 15. ConsoleLogShield & TabRamWarning (`v11.5.0`)
- **Files**: `extensions/ST-SpeedBoost/runtime-guards.js`, `extensions/ST-SpeedBoost/diagnostics-telemetry.js`, `extensions/ST-SpeedBoost/index.js`, `extensions/ST-SpeedBoost/drawer-ui.js`, `modules/heavy-radar.mjs`, `bug-hunter/scenarios/42-st-live-console-oom-guard.scenario.mjs`
- **Role**: Keeps `ST-SpeedBoost`'s `console.log` sanitization outermost via an `Object.defineProperty` getter/setter (`window.__ST_CONSOLE_LOG_GUARD__`) so late-loading log interceptors cannot retain multi-MB WorldBook or generic string dumps in tab RAM, warns non-blockingly via `window.__ST_TAB_RAM_GUARD__` before Chromium's ~4 GB per-tab V8 limit (`Out of Memory`), and surfaces read-only Heavy Radar warnings for `st-chatu8-BREAK`, console-leaking scripts, duplicate extension/folder pairs, and bloated disabled TavernHelper scripts.
- **Invariants**:
  - Late assignments to `console.log` are automatically wrapped with `inShield` re-entrancy protection; normal short logs pass through unchanged; `prefs.consoleLogGuard = false` bypasses sanitization cleanly.
  - `TabRamWarning` never force-reloads the tab, skips hidden/streaming ticks, cools down for `180s`, and re-arms only after heap drops below `85%` of threshold.
  - `heavy-radar.mjs` stays strictly read-only (never modifies third-party extensions or disables user scripts).

## 16. `st-v8-sw.js` `nav-sync` (`v11.5.2`)
- **Files**: `templates/st-v8-sw.js`
- **Role**: Prevents blank/dark-screen deadlock when SillyTavern upgrades across versions (e.g., `1.19.1` → `1.20.1`) with an active Service Worker cache.
- **Invariants**: On `navigate` and `activate`, syncs `/api/plugins/st-lagfix-server/asset-manifest` (fallback `/api/st-v8/asset-manifest`), purges stale cache buckets before serving `/scripts/*.js` or `/style.css`, and falls through to network when the manifest cannot be verified.

## 17. Foreign Variable Classifier (`v11.5.1`)
- **Files**: `modules/foreign-var-classifier.mjs`, `templates/st-v9-var-firewall.js`, `modules/heavy-radar.mjs`
- **Role**: Shared read-only/quarantine classifier identifying foreign-chat TMN variable dumps (`dreamtalkHistory`, `capturedContents`, `dynamicProfiles`) and oversized timestamped foreign-chat keys (`>= 16 KB`) without altering valid current-chat variables.

## 18. ST `1.20.0+` `characterFilter` Array Format (`PR #5666`)
- **Files**: `templates/st-v9-wi-client.js`, `modules/patches/worldinfo-server-patch.mjs`, `modules/scan-checklist.mjs`
- **Role**: ST `1.20.0+` migrated World Info `entry.characterFilter` from legacy object `{ isExclude, names, tags }` to array `[{ type, name, state }]` (one-way migration).
- **Invariants**: Backfill code must preserve array `characterFilter` values untouched, and `/api/worldinfo/edit-entry` rejects partial delta writes that would mix array patches into a legacy object book on disk (returning `fallbackFullSave: true` so the client saves the clean full book via `/api/worldinfo/edit`).

## 19. `diagnostics-telemetry.js` (`v11.6.0`)
- **Files**: `extensions/ST-SpeedBoost/diagnostics-telemetry.js`, `extensions/ST-SpeedBoost/runtime-guards.js`
- **Role**: Separates observability/diagnostics (`installTabRamWarning`, `createPerfHudController`, `createTelemetryReporter`, `classifyTabResetEvent`, `installTabResetForensics`) from runtime browser/save/MVU guards in `runtime-guards.js`, which re-exports `diagnostics-telemetry.js` for backward compatibility.

## 20. `v11.7.0` Scroll Overhaul Modules (Planned — see `docs/V11.7_SCROLL_PLAN.md`)
- **`ScrollActivityScheduler`**: Single generation-token scheduler replacing fragmented scroll/idle timers (`isScrolling()`, `waitIdle()`, `scheduleWhenIdle(key, fn, opts)`), enforcing `~1.0s` (`900–1000 ms`) heavy-idle settle for spaced slow wheel ticks, canceling queued jobs on resumed scroll, and avoiding `0 ms` forced `unlock()` on `pointerdown`/`mousedown`.
- **`ChatIframeLifecycle`**: Single `root: #chat` `IntersectionObserver` + 4-state machine (`active | hibernated | deferred | queued`) owning iframe deferral and hibernation with explicit scheduler cancel/immediate-write adapters (`cancelQueuedSrcdoc`, `writeImmediateSrcdoc`) and idle batch-populated `dataset.stHibH` heights.
- **`ScrollBenchmarkHarness`**: Dedicated 4-speed benchmark module (`ULTRA_SLOW_3px`, `SLOW_WHEEL_24px`, `MED_WHEEL_120px`, `FAST_WHEEL_420px`) capturing both display VSync FPS and CDP `Tracing` CPU/Paint `ms/frame` headroom (`<= 2.5 ms/frame`, `>= 400 FPS` headroom) across Microsoft Edge and Chrome without forcing `scrollHeight` reads inside `rAF`.
- **Flat-Color Chrome Policy (Outside `#chat` Only)**: Replaces ST chrome `filter: grayscale(0.5)` / `drop-shadow` / `box-shadow` / `opacity < 1` (including `world_entry.disabledWIEntry`) with flat muted colors and pauses outside-`#chat` floating widget animations only while scrolling; keeps `#chat .mes *` and Windows LCD ClearType (`P52`, no `will-change: scroll-position` on `#chat`) 100% intact.

## 21. `SafeStUpdater` (`v11.9.0`)
- **Files**: `modules/safe-st-updater.mjs`, `modules/vanilla-baseline.mjs`, `modules/server-ram-policy.mjs`, `modules/optimizer-controller.mjs`
- **Role**: Prevents `UpdateAndStart.bat` (`git pull --rebase --autostash`) merge conflicts (`<<<<<<< Updated upstream`) on LagFix-patched SillyTavern core files via 3 tiers: automatic conflict detection + anti-poisoning baseline guards + 1-click core-only recovery, generated `Update-ST-Safe.bat` / `update-st-safe.sh` (`git pull --ff-only`, excluding `data/`, `config.yaml`, and `third-party/`), and the **"Cập nhật ST An Toàn"** UI action.

## 22. `PreSendTracer` (`v11.9.0`)
- **Files**: `extensions/ST-SpeedBoost/profiler.js`, `extensions/ST-SpeedBoost/drawer-ui.js`, `extensions/ST-SpeedBoost/index.js`
- **Role**: Opt-in pre-send latency tracer (default **OFF**, `prefs.preSendTracer = false`; zero event listeners or overhead when disabled) capturing up to 10 recent sends across 9 numeric stages (`saveChat`, `worldinfo`, `tokenizers`, `regex`, `promptAssembly`, `listeners`, `backendWait`, `firstByte`, `totalMs`), `/api/tokenizers/*` + `/api/chats/save*` + `/api/worldinfo/*` request counts/ms, and slow LoAF scripts without recording any prompt text, chat text, or API keys.

## 23. `CoreFilePatchPipeline` (`v12.0.0` Wave 1)
- **Files**: `modules/core-file-pipeline.mjs`, `modules/patcher.mjs`, `templates/st-v12-wi-virtualizer.js`, `templates/st-v12-regex-virtualizer.js`
- **Role**: Centralizes core-file ownership planning (`buildFileOwnershipPlan`) and post-commit verification (`verifyCommittedPatchPostConditions`) using explicit `Result<Ok, Err>` helpers (`ok`, `err`) backed by `isCoreHookApplied`, while extracting reusable World Info and Regex logic out of inline patch strings into standalone testable ESM sidecars.
- **Invariants**: Never reports false-green when a core hook is missing after commit; preserves existing patch IDs for 1-Click upgrades from `v11.x` to `v12.0.0`.

## 24. `ComputeWorker` (`v12.0.0` Wave 2)
- **Files**: `templates/st-v12-compute-worker.js`, `templates/st-v12-worker-client.js`, `templates/st-v9-wi-client.js`, `templates/st-v8-wi-engine.js`
- **Role**: Lightweight pure-JS Web Worker (`< 3 MB` RAM, runs on both PC and Android) offloading World Info Aho-Corasick scanning (`wi_scan`, Transferable `Uint32Array`), Vietnamese accent-folded character search index construction (`char_index_build`), and lossless 2-lane FNV save hashing (`save_hash`).
- **Invariants**: `fastSearchEntitiesUI` remains 100% synchronous (reads Worker-built index once ready); lazy initialization with `2500 ms` timeout and silent main-thread fallback; toggleable via `#st_sb_compute_worker`.

## 25. `BrowserWorkerTokenizer` (`v12.0.0` Wave 3)
- **Files**: `templates/st-v12-token-worker.js`, `templates/st-v8-token-client.js`, `templates/st-v10-server-plugin.mjs`
- **Role**: Pure-JS ESM Web Worker that reuses SillyTavern's own pre-installed `tiktoken/lite/tiktoken_bg.wasm` (`~1.07 MB`), `tiktoken_bg.js`, and encoder JSONs served through a strict static allowlist route (`GET /api/plugins/st-lagfix-server/tokenizer-asset/:assetId`, cached in Cache Storage `st-lagfix-tok-v12`) to count tokens locally with `0` HTTP round-trips and `0` token delta.
- **Invariants**: Zero `.wasm` binaries in the repository or release `.zip`; unknown/traversal `:assetId` keys always return `404`; auto-ON on PC `>= 8 GB RAM`, auto-OFF on Android/low-RAM/Ultra-Lite (`0 MB` WASM loaded); unsupported models or multimodal messages transparently fall back to `/api/tokenizers/st-v8-batch-count`; toggleable via `#st_sb_worker_tokenizer`.

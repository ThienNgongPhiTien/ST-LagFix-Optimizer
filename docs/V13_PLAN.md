# ST-LagFix Optimizer v13.0.0 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deliver measured, zero-regression performance breakthroughs across all 5 SillyTavern bottlenecks in 2 waves — **Wave 1** (Keep-Alive + `/preconnect-llm`, `scheduler.yield()`, cold `/api/characters/all` bulk SQLite + `chat_dir_stats` + `FTS5 trigram` + semi-space, `<link rel="modulepreload">`, pre-send client cleanup) and **Wave 2** (3-tier streaming with `Text.appendData` + guarded `Element.setHTML()` for clean Markdown + `DOMPurify(RETURN_DOM_FRAGMENT)` for RPG HTML, plain `adoptedStyleSheets` pre-DOM dedupe without `@scope`, Offscreen DOM & RGBA Image Dehydration + `LoAF` + `Element.moveBefore()`, and Rust→WASM Flat CSR Aho-Corasick + `SIMD128` for `Uint8Array` + `wasm-opt` + `compileStreaming`).

**Architecture:** Grounded directly in the verified `v12.5.0` empirical baseline (`docs/V13_DESIGN.md` Section 1: `B1`–`B8` on `Node v26.14.0`, `SQLite 3.54.1`, `Edge 159`, `Chrome 159`, `st-lagfix-core.wasm`). Split cleanly into **Chặng 1 (Tasks 1–5)** and **Chặng 2 (Tasks 6–10)** with a strict benchmark checkpoint after Wave 1 and a full release gate at Task 10.

**Tech Stack:** Pure ESM JavaScript (`Node.js >= 22.13.0`, CI Node `26`), JSDoc `// @ts-check` + `types/*.d.ts` + `jsconfig.json`, Oxlint, `node:sqlite`, `node:test`, Rust (`wasm32-unknown-unknown`, `0` imports, `wasm-opt -Oz` on CI), Python 3 (`scripts/pack-release-zip.py`), Bug Hunter CDP (`Edge` / `Chrome`).

**Spec:** [`docs/V13_DESIGN.md`](V13_DESIGN.md)

---

## Global Constraints

- **`0 npm install`**: Never add `dependencies` or `devDependencies` to `package.json`. Runtime code uses Node.js built-ins only (`>= 22.13.0`).
- **ESM syntax check**: Validate `.mjs` files with `node --check`, never `new vm.Script()`.
- **Byte-identical LLM prompts**: Every prompt/request body sent to LLM APIs must keep 100% SHA-256 parity (zero truncation/mutation of chat or WorldInfo).
- **Lossless save safety (`SAVE-SAFETY-INVARIANTS.md`)**: Never skip/delay `saveChatConditional`, never mutate or truncate `chat[]` in memory, SQLite remains strictly a rebuildable L2 cache.
- **SillyTavern compatibility**: Preserve support for **ST `1.18.0 – 1.20.1+`** (LF and CRLF) across Windows, Linux, and Android/Termux. Every new server plugin route must keep a clean fallback when `enableServerPlugins: false`.
- **Typing & lint invariants (`v12.5.0`)**: Every new/modified source file keeps `// @ts-check` (`npm run typecheck` = `0` errors) and passes `npm run lint` (`0` errors). Keep `templates/` and `extensions/ST-SpeedBoost/` 100% standalone (NEVER import `modules/shared-constants.mjs`). Keep `extensions/ST-SpeedBoost/index.js` `< 650` lines.
- **WASM invariants**: `templates/st-lagfix-core.wasm` must have `0` imports (no WASI/fs/net), stay `< 45 KB`, build on CI with provenance, and fall back silently to pure JS on unsupported browsers/devices.
- **Release `.zip` hygiene**: Root `types/` and `jsconfig.json` stay excluded from `scripts/pack-release-zip.py`.
- **PowerShell 5.1**: Chain commands with `;` and check `$LASTEXITCODE` (never `&&` or `||`).
- **Comment rules (`no-ai-comments`)**: JSDoc type contracts and concise non-obvious invariants only — zero narration/edit-history comments.
- **Strict privacy**: Zero local machine paths, emails, personal hardware details, private card names, or chat filenames.
- **Version bumps**: Always use `node scripts/bump-version.mjs 13.0.0` (never edit version numbers manually).

---

## Review Focus (6 Failure Modes Pinned to Task Tests)

| ID | Failure Mode | Where Pinned |
| :--- | :--- | :--- |
| **FM1** | `Keep-Alive` `ECONNRESET` on idle socket reuse, SSRF/private-network bypass, or missing multi-user guard on `/preconnect-llm` | **Task 1** (`tests/v13-network-and-scheduler.test.mjs`: `private-request-filter` rejection, `requireMultiUserSession` check, 1× safe retry, request body SHA-256 parity) |
| **FM2** | `chat_dir_stats` returning stale chat sizes after write/delete, or zero-parse JSON assembly drifting from standard `JSON.stringify` | **Task 3** (`tests/v13-sqlite-chars.test.mjs`: invalidation via `__ST_INVALIDATE_CHAR_CHAT_STATS__`, deep-equality of assembled JSON vs baseline, `setReturnArrays` fallback test) |
| **FM3** | `Text.appendData`, guarded `Element.setHTML()`, or `DOMPurify({ RETURN_DOM_FRAGMENT: true })` breaking ST's 3 hooks (`custom-*`, external media block, `HTMLUnknownElement` `<br>`), third-party `DOMPurify` hooks, or `messageFormatting()` string callers | **Task 6** (`tests/v13-stream-dom.test.mjs` + Bug Hunter Edge/Chrome parity across 200 RPG HTML samples + clean-Markdown `setHTML` guard rejection tests + `messageFormatting()` string contract check) |
| **FM4** | Plain `adoptedStyleSheets` overriding `user.css` cascade, failing on `@import`, or re-introducing `@scope (.mes_text)` regression | **Task 7** (`tests/v13-styles-dehydration.test.mjs`: `@layer st-mes-shared` cascade test, `@import` `<style>` fallback, assertion forbidding `@scope` wrapper) |
| **FM5** | Offscreen DOM Dehydration causing `scrollTop` jump (`scrollDeltaPx > 0`), mutating `chat[]`, or breaking `Ctrl+F` / edit / recent 25 messages | **Task 8** (`tests/v13-styles-dehydration.test.mjs` + Bug Hunter: `scrollDeltaPx === 0`, `chat[]` unchanged, automatic rehydration on approach/edit/search, `index.js < 650` lines) |
| **FM6** | WASM `+simd128` breaking non-SIMD browsers, diverging from JS `XXH3`/AC reference, exceeding `45 KB`, or introducing WASM imports | **Task 9** (`cargo test`, `build-wasm.mjs --verify-only`, `P178`/`P180` bit-exact parity, 16-byte SIMD128 probe JS-fallback test, `imports.length === 0`, `byteLength < 45000`) |

---

## Chặng 1 (Wave 1) — Mạng, Lịch Trình, Khởi Động & SQLite (Tasks 1–5)

### Task 1: Keep-Alive Agent + Typing-Triggered `/preconnect-llm` (`1.1`)

**Files:**
- Modify: `modules/patches/config-and-settings.mjs` (enable `enableKeepAlive: true` with opt-out toggle)
- Modify: `modules/patches/wave-http-boot-patch.mjs` (safe `keepAliveMsecs` / `keepAliveTimeout` `25–45s` + 1× pre-body `ECONNRESET` retry while preserving `PrivateRequestAgent`/`ProxyAgent`)
- Modify: `modules/shared-constants.mjs` (add `PRECONNECT_LLM: '/api/plugins/st-lagfix-server/preconnect-llm'` to `PLUGIN_ROUTES`)
- Modify: `templates/st-v10-server-plugin.mjs` (implement `POST /preconnect-llm`: TLS socket warm-up only, zero API key/prompt body, respects `private-request-filter` & `requireMultiUserSession`)
- Modify: `extensions/ST-SpeedBoost/runtime-guards.js` (typing-debounced `450 ms`, `> 45s` cooldown trigger calling `/preconnect-llm` with clean no-op when `enableServerPlugins: false`)
- Create: `tests/v13-network-and-scheduler.test.mjs` (Keep-Alive & FM1 tests; scheduler tests added in Task 2)

**Interfaces:**
- Consumes: `PLUGIN_ROUTES`, `requireMultiUserSession`, ST `private-request-filter`.
- Produces: warm HTTP/HTTPS agent (`enableKeepAlive: true`) and safe TLS preconnect endpoint (FM1).

- [ ] **Step 1:** Write failing FM1 tests in `tests/v13-network-and-scheduler.test.mjs` covering: Keep-Alive payload SHA-256 parity across sequential POSTs, 1× retry on pre-body `ECONNRESET`, SSRF/private-IP rejection on `/preconnect-llm`, multi-user session guard, and clean no-op fallback when plugin unavailable.
- [ ] **Step 2:** Update `modules/shared-constants.mjs`, `modules/patches/config-and-settings.mjs`, `modules/patches/wave-http-boot-patch.mjs`, `templates/st-v10-server-plugin.mjs`, and `extensions/ST-SpeedBoost/runtime-guards.js` (keep `// @ts-check`, keep `templates/` & `extensions/` standalone).
- [ ] **Step 3:** Verify:
  ```powershell
  npm run typecheck; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  npm run lint; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  node --test tests/v13-network-and-scheduler.test.mjs tests/contracts-parity.test.mjs tests/st-120-compat.test.mjs; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  ```
  Expected: `0` typecheck/lint errors; all tests PASS.

---

### Task 2: Replace `setTimeout(0)` With `scheduler.yield()` & `scheduler.postTask()` (`1.3`)

**Files:**
- Modify: `templates/st-v8-chat-io.js`, `templates/st-v8-event-lanes.js`, `templates/st-v8-settings-client.js`, `templates/st-v8-token-client.js`, `templates/st-v12-wasm-bridge.js`, `modules/patches/frontend-render-patch.mjs`
- Modify: `tests/v13-network-and-scheduler.test.mjs` (append `yieldToMain` priority & fallback tests)

**Interfaces:**
- Consumes: `globalThis.scheduler?.yield`, `globalThis.scheduler?.postTask`, `MessageChannel`, `setTimeout`.
- Produces: consistent `yieldToMain()` (`scheduler.yield()` → `MessageChannel` → `setTimeout(0)`) across all `12+` hot client slicing loops, plus background `postTask` in `st-v8-event-lanes.js`.

- [ ] **Step 1:** Add unit tests proving `yieldToMain()` prefers `scheduler.yield()`, falls back to `MessageChannel`, then `setTimeout(0)` without altering yielded chunk outputs.
- [ ] **Step 2:** Replace every hot `setTimeout(..., 0)` slice yield across the 6 target files (preserving standalone boundaries — each standalone template defines its tiny 4-line local helper).
- [ ] **Step 3:** Verify:
  ```powershell
  npm run typecheck; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  npm run lint; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  node --test tests/v13-network-and-scheduler.test.mjs; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  node scripts/test-fast.mjs templates/st-v8-chat-io.js templates/st-v8-event-lanes.js templates/st-v8-settings-client.js templates/st-v8-token-client.js templates/st-v12-wasm-bridge.js; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  ```
  Expected: `0` typecheck/lint errors; all tests PASS (`ST_RUNNING` noted if port `8000` live).

---

### Task 3: Cold `/api/characters/all` Bulk SQLite + `chat_dir_stats` + `FTS5 Trigram` + Semi-Space (`1.6`)

**Files:**
- Modify: `templates/st-sqlite-store.js` (`chat_dir_stats` table, `getAllCharShallowBulk()` & `getAllChatDirStatsBulk()` using `setReturnArrays(true)` with object-mode fallback, opt-in `FTS5 trigram` on PC with free disk)
- Modify: `modules/patches/png-and-chars.mjs` (wire bulk SQLite read + bounded `fs.promises.stat` + zero-parse JSON array assembly + skip redundant `node-persist` writes when SQLite L2 ready, preserving `__ST_INVALIDATE_CHAR_CHAT_STATS__` invalidation)
- Modify: `modules/server-ram-policy.mjs` & `modules/patches/config-and-settings.mjs` (add `--max-semi-space-size=32` / `64` on PC `>= 16 GB`, unchanged on Android)
- Create: `tests/v13-sqlite-chars.test.mjs` (FM2 tests)

**Interfaces:**
- Consumes: `node:sqlite` (`StatementSync.setReturnArrays`), `__ST_INVALIDATE_CHAR_CHAT_STATS__`, `types/node-env.d.ts` (add `setReturnArrays?(enabled: boolean): void;` if absent).
- Produces: bulk cold `/api/characters/all` loader with `100%` JSON parity and automatic cache invalidation (FM2).

- [ ] **Step 1:** Write failing FM2 tests in `tests/v13-sqlite-chars.test.mjs`: `chat_dir_stats` invalidation on chat add/modify/delete, exact JSON parity between bulk zero-parse assembly and baseline, fallback when `setReturnArrays` is absent, `FTS5 trigram` CJK/substring search parity, and launcher semi-space flag PC-only guard (Android unchanged).
- [ ] **Step 2:** Implement `templates/st-sqlite-store.js`, `modules/patches/png-and-chars.mjs`, `modules/server-ram-policy.mjs`, and `modules/patches/config-and-settings.mjs` (preserve ST `1.18.0 – 1.20.1+` LF/CRLF anchors and `SAVE-SAFETY-INVARIANTS.md`).
- [ ] **Step 3:** Verify:
  ```powershell
  npm run typecheck; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  npm run lint; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  node --test tests/v13-sqlite-chars.test.mjs tests/st-120-compat.test.mjs tests/contracts-parity.test.mjs; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  ```
  Expected: `0` typecheck/lint errors; all tests PASS.

---

### Task 4: `<link rel="modulepreload">` (`1.7`) + Pre-Send Client Cleanup (`1.9`)

**Files:**
- Modify: `modules/patches/wave-http-boot-patch.mjs` (inject top `12–18` critical-path ST ESM `<link rel="modulepreload">` tags into `<head>` of `public/index.html`, idempotent across re-apply and ST `1.18–1.20.1+`)
- Modify: `templates/st-v8-sw.js` (confirm stable URL cache key without cache-busting query strings for V8 bytecode caching)
- Modify: `modules/patches/wave-network-plugin-patch.mjs` (`pingServer()` `5–8s` recent-200 short-circuit, always ping after error/tab-wake; hoist `getRegexScripts()` out of `coreChat.map` per-turn epoch cache; read-only `450 ms` typing pre-warm for token LRU + ComputeWorker AC readiness)
- Create: `tests/v13-boot-and-presend.test.mjs`

**Interfaces:**
- Consumes: `public/index.html`, `script.js` anchors (ST `1.18.0 – 1.20.1+` LF & CRLF).
- Produces: idempotent `modulepreload` tags and lower client pre-send latency with zero `MESSAGE_SENT` / `saveChatConditional` order changes.

- [ ] **Step 1:** Write unit tests in `tests/v13-boot-and-presend.test.mjs`: `modulepreload` injection is idempotent and yields `12–18` valid ST module paths, `pingServer` skips only within `5–8s` of a real `200` and resets on error/wake, `getRegexScripts` is called once per `Generate()` epoch, prompt SHA-256 unchanged.
- [ ] **Step 2:** Implement changes cleanly in `wave-http-boot-patch.mjs`, `st-v8-sw.js`, and `wave-network-plugin-patch.mjs`.
- [ ] **Step 3:** Verify:
  ```powershell
  npm run typecheck; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  npm run lint; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  node --test tests/v13-boot-and-presend.test.mjs tests/st-120-compat.test.mjs; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  ```
  Expected: `0` typecheck/lint errors; all tests PASS.

---

### Task 5: Wave 1 Gate & Empirical Benchmark Checkpoint

**Files:**
- Modify: none (verification & benchmark checkpoint before starting Wave 2)

- [ ] **Step 1:** Run full Wave 1 automated gate:
  ```powershell
  npm run lint; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  npm run typecheck; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  node --test tests/contracts-parity.test.mjs tests/st-120-compat.test.mjs tests/v13-network-and-scheduler.test.mjs tests/v13-sqlite-chars.test.mjs tests/v13-boot-and-presend.test.mjs; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  node scripts/test-fast.mjs --all --ci-env; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  ```
- [ ] **Step 2:** Re-run Wave 1 benchmarks (`B1`, `B2`, `B5`, `B8`) against the `v12.5.0` baseline JSON (`docs/V13_DESIGN.md` Section 1) and record exact before → after deltas. Confirm zero regressions before entering Wave 2.

---

## Chặng 2 (Wave 2) — Stream, CSS, Giảm RAM DOM/Ảnh, `LoAF` & WASM (Tasks 6–10)

### Task 6: 3-Tier Stream Fast-Path (`Text.appendData` + Guarded `Element.setHTML()` + `RETURN_DOM_FRAGMENT`) (`1.2`)

**Files:**
- Modify: `templates/st-v8-stream-renderer.js` (3 tiers: (1) tightly guarded `Text.appendData` `~0 ms`, (2) guarded native `Element.setHTML()` `9.0×` faster on Chrome/Edge 159 ONLY for clean Markdown tags `<p>/<strong>/<em>/<q>/<code>/<br>/<ul>/<ol>/<li>/<blockquote>/<h1-6>/<hr>` with zero `class=`/`style=`/`<style>`/`<a>`/`<img>`/unknown tags/third-party `DOMPurify` hooks, (3) internal `messageFormattingToFragment` using `DOMPurify.sanitize(..., { ...cfg, RETURN_DOM_FRAGMENT: true })` + `replaceChildren(frag)` for RPG HTML & legacy browsers; safe `isFinal` reconciliation)
- Modify: `modules/patches/frontend-render-patch.mjs` (wire internal fragment helper without changing public `messageFormatting()` string return contract)
- Create: `tests/v13-stream-dom.test.mjs` (FM3 tests)

**Interfaces:**
- Consumes: `Element.prototype.setHTML` (feature-detected), ST `DOMPurify` (with all 3 mandatory ST hooks: `custom-*`, external media block, `HTMLUnknownElement` `<br>`).
- Produces: 3-tier zero double-parse streaming (`9.0×` faster clean Markdown on Chrome/Edge 159, lower p95 on RPG HTML) (FM3).

- [ ] **Step 1:** Write failing FM3 tests in `tests/v13-stream-dom.test.mjs`: `200`-sample parity test comparing `DOMPurify(string) + innerHTML` vs `RETURN_DOM_FRAGMENT + replaceChildren` (`custom-*`, media blocking, `<status>\n</status>` `<br>`), `setHTML()` clean-Markdown allowlist parity AND bail-out whenever `class=`/`style=`/`<style>`/`<a>`/`<img>`/`<status>`/third-party `DOMPurify` hook is present, plain-text `Text.appendData` trigger vs bail-out on Markdown/HTML/Regex characters, and confirmation that public `messageFormatting()` still returns `string`.
- [ ] **Step 2:** Implement in `templates/st-v8-stream-renderer.js` and `modules/patches/frontend-render-patch.mjs` (keep `templates/st-v8-stream-renderer.js` 100% standalone).
- [ ] **Step 3:** Verify:
  ```powershell
  npm run typecheck; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  npm run lint; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  node --test tests/v13-stream-dom.test.mjs tests/st-120-compat.test.mjs; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  ```
  Expected: `0` typecheck/lint errors; all tests PASS.

---

### Task 7: Plain `adoptedStyleSheets` Pre-DOM Dedupe (`1.4` — NO `@scope`)

**Files:**
- Modify: `extensions/ST-SpeedBoost/chat-viewport.js` (extract & dedupe repeated `<style>` blocks BEFORE DOM insertion into plain `CSSStyleSheet` wrapped in `@layer st-mes-shared { ... }` — **NO `@scope (.mes_text)`** per B6b evidence; automatic `<style>` fallback for `@import` or unsupported browsers)
- Create: `tests/v13-styles-dehydration.test.mjs` (FM4 tests; FM5 added in Task 8)

**Interfaces:**
- Consumes: `document.adoptedStyleSheets`, `CSSStyleSheet.replaceSync`.
- Produces: pre-DOM deduplicated stylesheet layer with lower cascade priority than `user.css` and zero `@scope` overhead (FM4).

- [ ] **Step 1:** Write failing FM4 tests in `tests/v13-styles-dehydration.test.mjs`: dedupe extracts repeated `<style>` before DOM insertion, wraps in `@layer st-mes-shared`, contains **zero `@scope`**, falls back to `<style>` when `@import` is present or `adoptedStyleSheets` throws/absent, and preserves `user.css` higher cascade priority.
- [ ] **Step 2:** Implement cleanly in `extensions/ST-SpeedBoost/chat-viewport.js` (standalone, `// @ts-check`).
- [ ] **Step 3:** Verify:
  ```powershell
  npm run typecheck; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  npm run lint; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  node --test tests/v13-styles-dehydration.test.mjs; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  ```
  Expected: `0` typecheck/lint errors; all tests PASS.

---

### Task 8: Offscreen DOM & Image Dehydration + `LoAF` + `Element.moveBefore()` (`1.5`)

**Files:**
- Modify: `extensions/ST-SpeedBoost/chat-viewport.js` (dehydrate `.mes_text` + large offscreen images beyond `25` most recent & `> 2500 px` away when `domNodes > 12,000` or heap threshold hit; lock height via `box-sizing: border-box` + `contentVisibility: visible` + `getBoundingClientRect().height` for **`0 px` scroll jump**; auto-rehydrate on scroll approach `rootMargin: '1800px 0px'`, edit, or search; use `Element.moveBefore()` ONLY when relocating live `<iframe>` panels without reload)
- Modify: `extensions/ST-SpeedBoost/diagnostics-telemetry.js` (upgrade `longtask` → `long-animation-frame` `LoAF` with `longtask` fallback for older browsers; feeds `LagDoctor` script attribution on both Desktop & Android 123+)
- Modify: `extensions/ST-SpeedBoost/drawer-ui.js` (toggle for Offscreen DOM/Image Dehydration — keep `extensions/ST-SpeedBoost/index.js` `< 650` lines!)
- Modify: `tests/v13-styles-dehydration.test.mjs` (append FM5 tests)

**Interfaces:**
- Consumes: `IntersectionObserver`, `PerformanceObserver` (`long-animation-frame`), `Element.prototype.moveBefore`.
- Produces: `-60%` to `-85%` live DOM nodes on long chats with `0 px` scroll jump and `100%` intact `chat[]` (FM5).

- [ ] **Step 1:** Add failing FM5 tests to `tests/v13-styles-dehydration.test.mjs`: never dehydrates last `25` messages, `chat[]` untouched, locks height with `box-sizing: border-box` + `contentVisibility: visible` (`scrollDeltaPx === 0`), rehydrates on edit/search/approach, `LoAF` falls back cleanly to `longtask`, `index.js` `< 650` lines.
- [ ] **Step 2:** Implement in `chat-viewport.js`, `diagnostics-telemetry.js`, and `drawer-ui.js` (keep all files standalone & `// @ts-check`).
- [ ] **Step 3:** Verify:
  ```powershell
  npm run typecheck; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  npm run lint; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  node --test tests/v13-styles-dehydration.test.mjs; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  node scripts/test-fast.mjs extensions/ST-SpeedBoost/chat-viewport.js extensions/ST-SpeedBoost/diagnostics-telemetry.js extensions/ST-SpeedBoost/drawer-ui.js extensions/ST-SpeedBoost/index.js; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  ```
  Expected: `0` typecheck/lint errors; all tests PASS (`ST_RUNNING` noted if port `8000` live).

---

### Task 9: Rust → WASM Flat CSR Aho-Corasick + `SIMD128` (`Uint8Array`) + `wasm-opt` + `compileStreaming` (`1.8`)

**Files:**
- Modify: `rust/st-lagfix-core/src/aho_corasick.rs` (flatten `AcSlot` transitions after `build()` into contiguous Flat CSR arrays)
- Modify: `rust/st-lagfix-core/src/hash.rs` (add `wasm32` `simd128` fast path for `XXH3` `Uint8Array` streaming with scalar fallback — leave JS string hashing on JS path)
- Modify: `scripts/build-wasm.mjs` (enable `-C target-feature=+simd128`, run `wasm-opt -Oz` when installed, enforce `0` imports and `< 45 KB` cap, rebuild `templates/st-lagfix-core.wasm`)
- Modify: `templates/st-v12-wasm-bridge.js` (`WebAssembly.compileStreaming` + 16-byte static SIMD128 runtime probe falling back silently to pure JS on non-SIMD browsers)

**Interfaces:**
- Consumes: `rust/st-lagfix-core/`, `cargo`, `wasm32-unknown-unknown`, optional `wasm-opt`.
- Produces: faster Flat CSR AC + SIMD128 `Uint8Array` `XXH3` kernel (`0` imports, `< 45 KB`, 100% bit-exact parity — FM6).

- [ ] **Step 1:** Run existing `cargo test --manifest-path rust/st-lagfix-core/Cargo.toml` baseline and verify `wasm-opt` availability.
- [ ] **Step 2:** Implement Flat CSR in `aho_corasick.rs`, `simd128` `XXH3` path in `hash.rs`, build flags & size/import gates in `scripts/build-wasm.mjs`, and `compileStreaming` + 16-byte SIMD probe in `templates/st-v12-wasm-bridge.js`.
- [ ] **Step 3:** Rebuild & verify **FM6**:
  ```powershell
  cargo test --manifest-path rust/st-lagfix-core/Cargo.toml; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  node scripts/build-wasm.mjs; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  node scripts/build-wasm.mjs --verify-only; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  npm run typecheck; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  npm run lint; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  node scripts/test-fast.mjs templates/st-v12-wasm-bridge.js; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  ```
  Expected: `cargo test` PASS, `0` imports, `< 45 KB`, `P178`/`P180` bit-exact parity PASS, SIMD probe fallback PASS.

---

### Task 10: Full `v13.0.0` Release Gate, Live Bug Hunter Benchmark & Version Bump

**Files:**
- Modify: `CHANGELOG.md` (concise plain-Vietnamese `v13.0.0` entry with real before/after numbers, zero private info)
- Modify (via script ONLY): version files updated by `node scripts/bump-version.mjs 13.0.0`

- [ ] **Step 1:** Run full automated verification matrix (`lint`, `typecheck`, `contracts-parity`, `st-120-compat`, all `tests/v13-*.test.mjs`, `node scripts/test-fast.mjs --all --ci-env`, `node --check` on all `.mjs`).
- [ ] **Step 2:** Re-run full `B1`–`B8` benchmark suite (`Edge` + `Chrome` + `Node v26`) and Bug Hunter targeted smoke suite (`01,05,06,07,08,09,10,12,18,30,42`) verifying every kept optimization beats `v12.5.0` baseline and zero regressions appear (scroll jump `0 px`, prompt SHA-256 `100%` match, 0 console errors).
- [ ] **Step 3:** Verify ST `1.18.0`, `1.19.1`, `1.20.1` (LF & CRLF) compatibility + release `.zip` hygiene (`scripts/pack-release-zip.py` dry-run confirming `HAS_TYPES=False`, `HAS_JSCONFIG=False`, `HAS_SHARED_CONSTANTS=True`, single `0`-import `.wasm < 45 KB`).
- [ ] **Step 4:** Run privacy grep across `git diff main..HEAD` (`0` new hits), update `CHANGELOG.md`, run `node scripts/bump-version.mjs 13.0.0` + `npm run version:check`, and confirm `package.json` still has `0` `dependencies` / `0` `devDependencies`.

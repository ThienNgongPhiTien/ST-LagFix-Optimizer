# ST-LagFix-Optimizer — AI Agent Guide (`AGENTS.md`)

> Concise orientation map for AI assistants working in this repository (Antigravity, Claude, Codex, etc.).

## 1. Repository Map

- `modules/` — Optimizer backend, scanner, patch registry, safety auditors, and HTTP controller:
  - `st-workspace.mjs` — `parseConfigYaml`, `resolveStWorkspace`, `ST_SPEEDBOOST_FILES`.
  - `scanner.mjs` — disk/workspace fact collector (`collectWorkspaceFacts`).
  - `scan-checklist.mjs` — pure in-memory diagnostic checklist & health score synthesizer (`0` fs I/O).
  - `patch-registry.mjs` & `core-patch-specs.mjs` — patch ordering (`dependsOn`), sidecar ownership, and `CORE_HOOK_PREDICATES`.
  - `core-patch-inspector.mjs` — inspects applied/needs_patch/incompatible state against SillyTavern files.
  - `structural-patcher.mjs` — JS lexer & semantic anchor helpers.
  - `patch-primitives.mjs` — `BackupSession`, atomic writes, rollback, sidecar deployment.
  - `server-ram-policy.mjs` — canonical 5-cache RAM policy table.
  - `save-safety-auditor.mjs` — verifies lossless chat-save shields.
  - `shared-constants.mjs` — frozen canonical contracts (`ST_GLOBAL_KEYS`, `PLUGIN_ROUTES`, `BACKUP_MANIFEST_KEYS`, `PATCH_ANCHOR_MARKERS`; zero runtime imports).
- `modules/patches/` — SillyTavern core patchers grouped by domain (`chats-buffer-*`, `worldinfo-*`, `frontend-*`, `wave-*`, `sqlite-index-patch.mjs`, `ram-caches-and-tokens-patch.mjs`, `server-misc-patch.mjs`, `png-and-chars.mjs`, `config-and-settings.mjs`).
- `templates/` — standalone runtime sidecars deployed into SillyTavern (`st-v8-*`, `st-v9-*`, `st-v10-server-plugin.mjs`, `st-sqlite-store.js`, `st-card-worker.js`, `st-png-encode.js`).
- `extensions/ST-SpeedBoost/` — browser extension deployed into SillyTavern (`index.js`, `chat-viewport.js`, `stream-steady-read.js`, `editor-booster.js`, `runtime-guards.js`, `diagnostics-telemetry.js`, `drawer-ui.js`, `server-ram-panel.js`, `large-import.js`, `lag-doctor.js`, `profiler.js`, `style.css`).
- `types/` — ambient JSDoc/TypeScript declarations (`node-env.d.ts`, `contracts.d.ts`, `globals.d.ts`; check-only, excluded from runtime and release zip).
- `public/` — Optimizer local Web UI (`http://127.0.0.1:8787`).
- `bug-hunter/` — real-server + real-browser regression suite running inside isolated `--dataRoot` sandboxes.
- `tests/` — `node:test` unit & property tests (`tests/helpers/mock-st-sandbox.mjs`, `tests/fixtures/st-vanilla/`).
- `scripts/` — release/maintenance helpers (`bump-version.mjs`, `ship-release.mjs` [excluded from release zip], version/lint/typecheck runners).

## 2. Six Immutable Invariants

1. **`0 npm install` (`package.json`)**: Node.js built-in modules only (`>= 26.0.0` hard gate, `>= 26.15.1` recommended for `CVE-2026-143945`; legacy Node 22/24 users stay on `v13.1.1`). Never add `dependencies` or `devDependencies`.
2. **ESM Syntax Checking**: Always use `node --check` for ESM files (`src/`, `public/`, `templates/*.mjs`, `modules/*.mjs`). Never validate ESM with `new vm.Script()`.
3. **Lossless Save & Backup Safety (`SAVE-SAFETY-INVARIANTS.md`)**:
   - Never truncate, compress, or skip chat saves.
   - Never auto-enable `internChatVariables`, `sanitizeChatHeaderVariables`, or `tryDeltaSaveChat`.
   - Preserve `_stGuardDestructiveChatSave`, `_stEnqueueChatFileOp`, HTTP `503` on read I/O failure, and `await clearChat({ clearData: true })` before `setCharacterId(undefined)`.
   - Zero auto-deletion of user backups (`_safety_protected/`, permanent backups).
4. **Real-ST + Real-Browser Verification Gate**: Any change to patchers, inspectors, service worker (`st-v8-sw.js`), DOM/CSS, or scroll/event handlers must be verified against real SillyTavern code (and live Chromium via Bug Hunter / CDP for UI/CSS/SW changes), never unit mocks alone.
5. **ST 1.18.0 – 1.20.1+ Compatibility & Plugin Fallback**: Core patchers must support SillyTavern `1.18.0 – 1.20.1+` (LF and CRLF), preserving legacy `<= 1.19` branches alongside `1.20.1+` targets; every v10 server plugin route must keep a clean HTTP fallback when `enableServerPlugins: false`.
6. **Repo & Tooling Hygiene**:
   - Keep `graphify-out/` in `.gitignore` (never commit it).
   - Never edit version numbers manually — always run `node scripts/bump-version.mjs <ver>`.
   - JSDoc type contracts (`// @ts-check`, `@param`, `@returns`, `@type`, `@typedef`) are required contracts and are distinct from banned narration/edit-history/debugging-diary code comments (`no-ai-comments`).
   - On Windows PowerShell 5.1, chain commands with `;` and check `$LASTEXITCODE` (never `&&` / `||`).
   - Never mutate real user `D:\ST\SillyTavern\data\` during tests or benchmarks — always use isolated `--dataRoot` sandboxes.

## 3. Common Commands

```powershell
# Fast edit-loop check: node --check + only matched tests/*.test.mjs (compact output + bug-hunter hint)
node scripts/test-fast.mjs modules/patches/worldinfo-client-patch.mjs

# Filter inside large test files (v10-architecture, frontend-sidecars)
node scripts/test-fast.mjs tests/v10-architecture.test.mjs --pattern "regex"

# Inspect matched tests & bug-hunter --cases without executing
node scripts/test-fast.mjs --dry-run templates/st-v8-sw.js

# Auto-detect modified files when git is available
node scripts/test-fast.mjs --changed

# Compact full unit suite (run once at batch end / before PR, not every edit)
npm run test:dot

# Full verbose unit test suite (CI equivalent; uses ST_TEST_DIR if set, or D:\ST\SillyTavern if present)
npm test

# Simulate GitHub Actions CI (no local SillyTavern install; must still pass 0 fail, 0 skip)
node scripts/test-fast.mjs --all --ci-env

# Version consistency check across manifests, package.json, and runtime constants
npm run version:check

# Bump version everywhere safely
node scripts/bump-version.mjs 11.6.0

# One-command release pipeline (Pre-check -> Push/PR -> Watch CI -> Merge -> Signed Tag -> Watch release.yml -> Verify ZIP -> Apply ST)
node scripts/ship-release.mjs --dry-run
node scripts/ship-release.mjs --merge --admin --zip-dir "<release-zip-dir>" --st-dir "<path-to-sillytavern>"
# Optional flags: --no-merge | --no-release | --no-apply | --no-admin | --user <handle> | --pr-title "<title>"
# Env fallbacks (avoid hardcoding local paths): ST_RELEASE_ZIP_DIR, ST_LIVE_DIR

# Focused Bug Hunter smoke run (run once at end of batch, not per edit)
npm run bug-hunter:smoke
node bug-hunter/run.mjs --st "D:\ST\SillyTavern" --cases 01,05,06,07,08,09,18,10,11,12,30,42
```

> **Quota-saving verification loop**: During iterative edits, use `scripts/test-fast.mjs <touched files>` (and `--pattern` for large test files). Run `npm run lint`, `npm run typecheck`, `npm run version:check`, `npm run test:dot` (or `npm test`), and targeted `bug-hunter --cases` **once** at the end of a batch.

## 4. Oxlint & JSDoc Typecheck

- `.oxlintrc.json` — Oxlint configuration (`eslint`, `unicorn`, `node`, `promise`, `oxc` plugins; `correctness: "error"`) with environment overrides for browser (`extensions/**/*.js`, `public/**/*.mjs`, client `templates/`), service worker (`templates/st-v8-sw.js`), workers (`templates/st-v12-*-worker.js`, `templates/st-v12-wasm-bridge.js`), and `tests/**/*.test.mjs`.
- `jsconfig.json` — TypeScript JSDoc checking (`checkJs: true`, `strictNullChecks: true`, `noImplicitThis: true`, `module: "NodeNext"`) covering **100% (`111/111`)** of baseline source files (`app.mjs`, `modules/*.mjs`, `modules/patches/*.mjs`, `public/js/*.mjs`, `scripts/*.mjs`, `extensions/ST-SpeedBoost/*.js`, and all 45 `templates/*.(js|mjs)`), plus `modules/shared-constants.mjs`, `scripts/{typecheck,lint}.mjs`, and `types/**/*.d.ts`.
- `npm run lint` (`scripts/lint.mjs`) — runs `oxlint` using a local binary or `npx --yes --package=oxlint`.
- `npm run typecheck` (`scripts/typecheck.mjs`) — runs `tsc -p jsconfig.json --noEmit` using a local binary or `npx --yes --package=typescript@5.8`.
- `types/*.d.ts` — ambient declarations (`node-env.d.ts`, `contracts.d.ts`, `globals.d.ts`), excluded from `oxlint` via `ignorePatterns`.
- `modules/shared-constants.mjs` & `tests/contracts-parity.test.mjs` — frozen shared constants (`ST_GLOBAL_KEYS`, `PLUGIN_ROUTES`, `BACKUP_MANIFEST_KEYS`, `PATCH_ANCHOR_MARKERS`) with automated parity tests against `types/globals.d.ts`, `types/contracts.d.ts`, server plugin routes, and backup manifests. Standalone `templates/` and `extensions/ST-SpeedBoost/` deploy directly into SillyTavern and must never import `modules/shared-constants.mjs`.

## 5. Key References

- [`GLOSSARY.md`](GLOSSARY.md) — Canonical module/seam names and runtime invariants.
- [`SAVE-SAFETY-INVARIANTS.md`](SAVE-SAFETY-INVARIANTS.md) — Mandatory chat-save safety contract.
- [`docs/UPDATE_OPTIMIZATION_1.20.1.md`](docs/UPDATE_OPTIMIZATION_1.20.1.md) — Active prioritized 4-axis optimization plan targeting SillyTavern `1.20.1+` (`release`).
- [`docs/st-reference.md`](docs/st-reference.md) — Verified SillyTavern `1.20.1` (`release`) schemas, routes, and runtime contracts.
- [`CONTRIBUTING.md`](CONTRIBUTING.md) — Contribution & PR workflow.
- [`CHANGELOG.md`](CHANGELOG.md) — Release history.

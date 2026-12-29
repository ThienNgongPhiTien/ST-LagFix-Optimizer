# SillyTavern Reference Specification (`release` v1.20.1)

Nguồn kiểm chứng trực tiếp từ bản cài đặt thực tế tại `<ST_ROOT>`:

- **Nhánh:** `release`
- **Commit:** `591f1ebe6` (`Merge pull request #6514 from SillyTavern/fix/remove-symbolic-link-release`)
- **Phiên bản (`package.json`):** `1.20.1` (`"type": "module"`, Node `>= 20`)

---

## 1. Cấu trúc Server, Middleware & Thứ tự khởi động (`src/server-main.js`, `src/server-startup.js`, `src/plugin-loader.js`)

### Thứ tự middleware bắt buộc (không được đảo ngược)

1. `helmet({ contentSecurityPolicy: false })` → `compression()` → `responseTime()`
2. `bodyParser.json({ limit: '500mb' })` → `bodyParser.urlencoded({ extended: true, limit: '500mb' })`
3. `cors` (khi `cors.enabled: true`) → `basicAuthMiddleware` → `whitelistMiddleware` → `hostWhitelistMiddleware` → `accessLoggerMiddleware`
4. `cookieSession` (`sameSite: 'lax'`, `httpOnly: true`) → `setUserDataMiddleware`
5. `csrfSyncProtection` (GET `/csrf-token`, header `x-csrf-token` cho mọi request mutating trừ khi `--disableCsrf`)
6. Public static: `GET /`, `GET /callback/:source?`, `GET /login`, `webpackMiddleware`, `userCssMiddleware`, `express.static('public')`, `/api/users` (public)
7. **`requireLoginMiddleware`** — toàn bộ route phía dưới bắt buộc đăng nhập:
   - `POST /api/ping`, `/proxy/:url(*)`
   - Upload middleware (`getUploadMiddleware`, `multerMonkeyPatch`, `removeUploadWhenDone`), `GET /version`
   - `redirectDeprecatedEndpoints(app)` (HTTP `308`) → `setupPrivateEndpoints(app)`
8. `preSetupTasks()` chạy trước khi mở cổng HTTP/HTTPS:
   - `migrateGroupChatsMetadataFormat` → `checkForNewContent` → `diskCache.verify` → `migrateFlatSecrets` → `cleanUploads` → `migrateAccessLog` → `settingsInit` → `statsInit`
   - `loadPlugins(app, pluginsDirectory)` mount plugin tại `/api/plugins/<info.id>` (yêu cầu `enableServerPlugins: true`, `info: { id, name, description }` với `id` khớp `/^[a-z0-9_-]+$/`, hàm `init(router)`, tùy chọn `exit()`).
   - `initPrivateRequestFilter(...)` chặn SSRF dải IP nội bộ khi `privateAddressWhitelist.mode` là `true` hoặc `auto` (tự bật khi `listen: true` hoặc `enableUserAccounts: true`).

### Các trường `config.yaml` liên quan trực tiếp (`default/config.yaml`)

- `dataRoot` (`./data`), `port` (`8000`), `listen` (`false`), `enableUserAccounts` (`false`)
- `privateAddressWhitelist.mode` (`auto` | `true` | `false`), `privateAddressWhitelist.allowedRanges`
- `forwardedHeaders.trustedProxies`, `uploads.maxFileSizeMb` (`500`)
- `backups.common.numberOfBackups` (`30`), `backups.chat.enabled` (`true`), `backups.chat.checkIntegrity` (`true`), `backups.chat.maxTotalBackups` (`-1`), `backups.chat.throttleInterval` (`10000`)
- `thumbnails.enabled` (`true`), `thumbnails.format` (`"jpg"`), `thumbnails.quality` (`95`), `thumbnails.dimensions` (`{ bg: [160,90], avatar: [96,144], persona: [96,144] }`)
- `performance.lazyLoadCharacters` (`false`), `performance.memoryCacheCapacity` (`'100mb'`), `performance.useDiskCache` (`true`), `performance.requestCompression.{enabled, minPayloadSize, maxPayloadSize, timeout}`
- `extensions.enabled` (`true`), `extensions.autoUpdate` (`true`), `git.backend` (`auto`), `enableServerPlugins` (`false`), `enableServerPluginsAutoUpdate` (`true`)

---

## 2. Chat JSONL & Cơ chế bảo vệ lưu (`src/endpoints/chats.js`, `public/script.js`)

### Định dạng file `.jsonl`

- **Dòng 0 (Header):** `{ chat_metadata: { integrity?: string, script_injects?: object, ... }, user_name: string, character_name: string }`. Cho phép UTF-8 BOM đầu file (phải strip `/^\uFEFF/` trước khi `JSON.parse`).
- **Dòng 1..N (Message):** `{ name, is_user, is_system?, send_date, mes, swipes?, swipe_id?, swipe_info?, extra?, variables?, ... }`.
- Đường dẫn: `data/<user>/chats/<avatarWithoutPng>/<sanitizedFileName>.jsonl` (group chat: `data/<user>/group chats/<sanitizedId>.jsonl`).

### API & Hợp đồng bảo vệ bắt buộc trong ST `1.20.1`

- `POST /api/chats/save` payload: `{ ch_name, file_name, chat: [chatHeader, ...messages], avatar_url, force, new_chat }`.
- `trySaveChat(chatData, filePath, skipIntegrityCheck = false, handle, cardName, backupDirectory, isNewChat = false)`:
  1. `checkChatIntegrity(filePath, integritySlug, before)`: nhận 3 tham số (`before = fs.statSync(filePath, { bigint: true, throwIfNoEntry: false })`), kiểm tra lại `after` sau khi đọc dòng 0 (`before?.ino === after?.ino && before?.mtimeNs === after?.mtimeNs && before?.size === after?.size` từ ST `1.20.2` PR #6530 — trước đó ST `1.20.1` so sánh `ctimeNs`, dễ báo lỗi giả khi antivirus/backup chạm metadata). Nếu file không rỗng nhưng dòng 0 lỗi JSON → trả `false` (chặn ghi đè). Nếu dòng 0 không có `chat_metadata.integrity` → coi là chat legacy hợp lệ.
  2. Guard `isNewChat`: nếu `doIntegrityCheck && isNewChat` và file đích đã có `> 1` dòng non-empty → ném `IntegrityMismatchError` (HTTP `400 { error: 'integrity' }`).
  3. Snapshot trước khi ép ghi đè (`skipIntegrityCheck === true`): sao lưu đồng bộ file cũ với prefix `chat_pre_overwrite_` trước khi ghi file mới.
  4. Backup key: `getBackupKey(name)` gắn hậu tố `_<sha256[0..8]>` khi tên chứa ký tự ngoài ASCII (`[^\x20-\x7E]`) để tránh trùng hạn mức backup cho tên tiếng Việt/CJK.
- `getChatData(chatFilePath)` / `POST /api/chats/get`:
  - Chỉ trả `[]` khi file thực sự `ENOENT` hoặc rỗng 0 byte. Mọi lỗi đọc I/O hoặc dòng JSON hỏng bắt buộc ném lỗi (HTTP `500`/`503`), **tuyệt đối không trả `[]`**.
- `POST /api/chats/search`: hỗ trợ `{ query, avatar_url, group_id, all, max }`, dùng `listAllChatFiles` trả `{ filePath, pngFile, groupId, mtime }`, mỗi kết quả có `{ file_name, file_size, message_count, is_empty, last_mes, preview_message, match_message, avatar, group }`.
- Client `saveChat` (`public/script.js:7636`): bỏ qua khi `chatLoadFailed`, `areChatSavesPaused`, hoặc `isChatLoading && !Array.isArray(chatData)`. Khi gặp `error === 'integrity'` và `newChat === true` thì gọi `reloadAfterChatLoadError(...)` thay vì hiện popup `OVERWRITE`.

---

## 3. World Info / Lorebook (`src/endpoints/worldinfo.js`, `public/scripts/world-info.js`, `public/scripts/world-info-character-filter.js`)

### Cấu trúc file JSON (`data/<user>/worlds/<name>.json`)

- Bắt buộc có trường `entries` (object map theo `uid`, khóa chuỗi số `"0"`, `"1"`, ...), tùy chọn `originalData`, `name`, `extensions`.

### Schema Entry chuẩn ST `1.20.1` (`newWorldInfoEntryDefinition`)

- Trường và giá trị mặc định trong `newWorldInfoEntryTemplate`:
  - `key`: `[]` (`array`), `keysecondary`: `[]` (`array`), `comment`: `""` (`string`), `content`: `""` (`string`)
  - `constant`: `false`, `vectorized`: `false`, `selective`: `true`, `selectiveLogic`: `0` (`AND_ANY=0, NOT_ALL=1, NOT_ANY=2, AND_ALL=3`)
  - `addMemo`: `false` (lưu ý: mặc định là `false`, không phải `true`), `order`: `100`, `position`: `0` (`before=0, after=1, ANTop=2, ANBottom=3, atDepth=4, EMTop=5, EMBottom=6, outlet=7`)
  - `disable`: `false`, `ignoreBudget`: `false`, `excludeRecursion`: `false`, `preventRecursion`: `false`
  - `matchPersonaDescription`, `matchCharacterDescription`, `matchCharacterPersonality`, `matchCharacterDepthPrompt`, `matchScenario`, `matchCreatorNotes`: đều `false`
  - `delayUntilRecursion`: `0` (`number`, không phải `boolean`)
  - `probability`: `100`, `useProbability`: `true`, `depth`: `4`, `outletName`: `""`
  - `group`: `""`, `groupOverride`: `false`, `groupWeight`: `100`
  - `scanDepth`: `null`, `caseSensitive`: `null`, `matchWholeWords`: `null`, `useGroupScoring`: `null`
  - `automationId`: `""`, `role`: `0` (`enum`/`number`, không phải `null`)
  - `sticky`: `null`, `cooldown`: `null`, `delay`: `null` (`number?`, không phải `0`)
  - `triggers`: `[]` (`array`)
- Trường `characterFilter` (`excludeFromTemplate: true`, bắt buộc chuẩn mảng trên ST `1.20.0+`):
  - Định dạng hiện hành: `Array<{ type: 'character' | 'tag' | 'persona', name: string, state: 'oneOf' | 'required' | 'excluded' }>`.
  - Di trú 1 chiều bởi `migrateCharacterFilter(entry)` trong `loadWorldInfo()` → `migrateWorldInfoData(name, data)` (tự động `saveWorldInfo` nếu có entry vừa được migrate).
  - Thứ tự đánh giá trong `evaluateCharacterFilter`: `excluded` (bất kỳ khớp → loại) → `required` (phải khớp tất cả) → `oneOf` (nếu có ít nhất 1 mục thì phải khớp tối thiểu 1).

### Thứ tự & Ràng buộc API

- Routes: `POST /api/worldinfo/{list, get, delete, import, edit}`.
- `worldInfoCache` là `StructuredCloneMap({ cloneOnGet: true, cloneOnSet: false })`.
- `WorldInfoBuffer.get()` ghép haystack bằng separator `\x01` + `\n\x01`, loại bỏ `recurseBuffer` khi `scanState === scan_state.MIN_ACTIVATIONS`.
- Sau khi `_save` hoàn tất phải phát `eventSource.emit(event_types.WORLDINFO_UPDATED, name, data)`.

---

## 4. Character Card & PNG Metadata (`src/character-card-parser.js`, `src/endpoints/characters.js`, `public/scripts/char-data.js`)

### Chuẩn PNG `tEXt` chunks (`src/character-card-parser.js`)

- **Đọc (`read`)**: Ưu tiên `ccv3` (Spec V3) trước `chara` (Spec V2/V1), decode `base64` → UTF-8 JSON.
- **Ghi (`write`)**: Xóa mọi chunk `tEXt` có keyword `chara` hoặc `ccv3` (không phân biệt hoa/thường), chèn trước chunk `IEND`:
  1. `tEXt` keyword `chara` = base64(raw JSON)
  2. `tEXt` keyword `ccv3` = base64(JSON với `spec = 'chara_card_v3'`, `spec_version = '3.0'`)
- CRC32 phải tính trên `[chunkType (4 bytes) + chunkData]` theo chuẩn PNG.

### Schema Character Card & Shallow Projection (`src/endpoints/characters.js`)

- Spec V2: `{ name, description, personality, scenario, first_mes, mes_example, creatorcomment, avatar, chat, talkativeness, fav, tags, spec: 'chara_card_v2', spec_version: '2.0', data: { name, description, personality, scenario, first_mes, mes_example, creator_notes, system_prompt, post_history_instructions, tags, creator, character_version, alternate_greetings, character_book?, extensions: { talkativeness, fav, world, depth_prompt, regex_scripts, ... } } }`.
- **Shallow payload (`toShallow`)** khi `performance.lazyLoadCharacters: true` bắt buộc giữ đủ các khóa: `shallow: true`, `name`, `avatar`, `chat`, `fav`, `date_added`, `create_date`, `date_last_chat`, `chat_size`, `data_size`, `tags`, và `data: { name, character_version, creator, creator_notes, tags, extensions: { fav, world } }`.
- Cache đĩa `DiskCache` (`data/_cache/characters`) dùng `node-persist` với khóa `${inputFile}-${stat.mtimeMs}`; bản ST `1.20.1` đã dùng `cache.deleteFile(path.join(this.cachePath, key))` trong `verify()`.
- Routes: `POST /api/characters/{create, rename, edit, edit-avatar, edit-attribute, merge-attributes, delete, all, get, chats, import, duplicate, export}`.

---

## 5. Regex Extension (`public/scripts/extensions/regex/engine.js`)

### Thứ tự ưu tiên chạy script (`SCRIPT_TYPES`)

1. `GLOBAL = 0` (`extension_settings.regex`)
2. `PRESET = 2` (`presetManager.readPresetExtensionField({ path: 'regex_scripts' })`, chỉ chạy khi `allowedOnly` pass `extension_settings.preset_allowed_regex[apiId]`)
3. `SCOPED = 1` (`characters[this_chid].data.extensions.regex_scripts`, chỉ chạy khi `allowedOnly` pass `extension_settings.character_allowed_regex`)

### Schema `RegexScriptData` & Điều kiện lọc trong `getRegexedString`

- Trường: `{ id, scriptName, findRegex, replaceString, trimStrings, placement, disabled, markdownOnly, promptOnly, runOnEdit, substituteRegex, minDepth, maxDepth }`.
- `regex_placement`: `MD_DISPLAY=0` (deprecated), `USER_INPUT=1`, `AI_OUTPUT=2`, `SLASH_COMMAND=3`, `WORLD_INFO=5`, `REASONING=6`.
- `substitute_find_regex`: `NONE=0`, `RAW=1`, `ESCAPED=2`.
- Thứ tự lọc trong `getRegexedString(rawString, placement, { characterOverride, isMarkdown, isPrompt, isEdit, depth })`:
  - Bỏ qua toàn bộ nếu `extension_settings.disabledExtensions.includes('regex')`, `!rawString`, hoặc `placement === undefined`.
  - Điều kiện mode: `(markdownOnly && isMarkdown) || (promptOnly && isPrompt) || (!markdownOnly && !promptOnly && !isMarkdown && !isPrompt)`.
  - Nếu `isEdit && !script.runOnEdit` → bỏ qua.
  - Nếu `typeof depth === 'number'`: kiểm tra `minDepth >= -1 && depth < minDepth` và `maxDepth >= 0 && depth > maxDepth`.
  - Kiểm tra `script.placement.includes(placement)` rồi gọi `runRegexScript(...)`.
- Trong `runRegexScript`: thay `{{match}}` (case-insensitive) → `$0`, giải nhóm `$N` và `$<name>`, áp `trimStrings` (có `substituteParams`), cuối cùng gọi `substituteParams(replaceWithGroups)`. `RegexProvider` đặt lại `regex.lastIndex = 0` cho regex `g`/`y`.

---

## 6. Settings, Presets, Quick Replies, Extensions & Events

### Settings & Presets (`src/endpoints/settings.js`, `src/endpoints/presets.js`, `public/scripts/openai.js`)

- `POST /api/settings/save` ghi nguyên tử `data/<user>/settings.json`, gọi `triggerAutoSave` (throttle 10 phút → `backups/settings_<handle>_<timestamp>.json`, đã có so sánh `stat.size` + `Buffer.equals` sẵn trong ST `1.20.1`).
- `POST /api/settings/get` trả `{ settings, koboldai_settings, koboldai_setting_names, world_names, novelai_settings, novelai_setting_names, openai_settings, openai_setting_names, textgenerationwebui_presets, textgenerationwebui_preset_names, themes, movingUIPresets, quickReplyPresets, instruct, context, sysprompt, reasoning, enable_extensions, enable_extensions_auto_update, enable_accounts, request_compression }`.
- `openai.js` `loadOpenAISettings`: yêu cầu `openai_setting_names` (mảng tên) tương ứng chỉ mục với `openai_settings` (mảng chuỗi JSON đã stringify), sau đó chuyển thành map `{ [name]: index }`; giữ `custom_provider_state` tách biệt khỏi serialization preset.
- `POST /api/presets/{save, delete, restore}` ánh xạ `apiId` (`kobold`, `koboldhorde`, `novel`, `textgenerationwebui`, `openai`, `instruct`, `context`, `sysprompt`, `reasoning`) tới thư mục người dùng tương ứng.

### Extensions (`src/endpoints/extensions.js`) & Quick Replies (`src/endpoints/quick-replies.js`)

- `GET /api/extensions/discover`: chỉ liệt kê thư mục có `manifest.json` (`hasManifest`); thứ tự ưu tiên xung đột là `local` (`data/<user>/extensions`) ghi đè `global` (`public/scripts/extensions/third-party`).
- `POST /api/extensions/delete` trong ST `1.20.1` vẫn gọi `fs.promises.rm(extensionPath, { recursive: true })` (không có `force: true` hay xử lý read-only `.git` trên Windows).
- `POST /api/quick-replies/{save, delete}` lưu từng preset thành `<sanitizedName>.json` trong `directories.quickreplies`.

### Events & Prompt / Macro (`public/scripts/events.js`, `public/scripts/PromptManager.js`, `public/scripts/macros/engine/MacroEngine.js`)

- Các sự kiện chuẩn ST `1.20.1` công cụ phụ thuộc: `APP_INITIALIZED`, `APP_READY`, `CHAT_CHANGED` (`'chat_id_changed'`), `CHAT_LOADED` (`'chatLoaded'`), `GENERATION_STARTED`, `GENERATION_STOPPED`, `GENERATION_ENDED`, `STREAM_TOKEN_RECEIVED` (`SMOOTH_STREAM_TOKEN_RECEIVED` là alias), `OAI_PRESET_SAVED`, `THEME_UPDATED`, `WORLDINFO_UPDATED`, `POPUP_OPENED`, `POPUP_CLOSED`.
- `PromptManager`: mỗi prompt có `{ enabled, identifier, role, content, name, system_prompt, position, injection_position (RELATIVE=0 | ABSOLUTE=1), injection_depth, injection_order, forbid_overrides }`.
- `MacroEngine`: chạy `#preProcessors` (sắp theo `priority` tăng dần) → parse/walk CST → `#postProcessors`.

---

## 7. Phần chưa kiểm chứng hết (cần người dùng xác nhận nếu ưu tiên sửa)

1. **Extension bên thứ ba cài trong bản ST thực tế của bạn** (`TavernHelper`, `st-chatu8`, `MVU Variable Framework`, các thư mục tài nguyên tùy chỉnh ở root `<ST_ROOT>`): chưa đọc mã nguồn extension bên thứ ba để tuân thủ phạm vi tối thiểu; cần xác nhận danh sách extension bạn đang bật thực tế và liệu bạn có dùng chế độ đa tài khoản (`enableUserAccounts: true`) hay truy cập qua LAN (`listen: true`) không.
2. **Chi tiết nội bộ của `PromptManager` / `openai.js` (`squashSystemMessages`, `populateChatCompletion`) & `MacroLexer`/`MacroParser` cho kế hoạch `v11.9.0`**: chỉ mới xác nhận chữ ký hàm và ranh giới file; chưa đọc toàn bộ thân hàm 2.000+ dòng của `PromptManager.js` và `openai.js`.
3. **`src/endpoints/thumbnails.js` & `public/scripts/tokenizers.js`**: đã kiểm chứng toàn bộ `thumbnails.js` (cổng `GET /thumbnail?file=&type=&animated=`) và danh sách route của `src/endpoints/tokenizers.js`; chưa đọc chi tiết client `public/scripts/tokenizers.js` (IndexedDB token cache).

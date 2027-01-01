# 📜 Changelog — ST-LagFix Optimizer

> **Tác giả:** Thiên Ngỗng Phi Tiên

---

## [15.5.7] - 2027-01-02 — Sửa Lỗi Lệch Khung Kéo & Tự Nhảy Về Chỗ Cũ Khi Sắp Xếp Entry Worldbook

> Bản vá trải nghiệm biên tập Worldbook/Lorebook khắc phục triệt để 2 lỗi khi kéo-thả sắp xếp entry ở chế độ **Custom**: (1) **dòng đang kéo bị tụt lệch xuống dưới (~240 px)** do `contain: layout` trên khung tĩnh `#world_popup` / `#world_popup_entries_list[data-st-virtual="1"]` làm sai mốc tọa độ của jQuery UI Sortable, và (2) **thả chuột ra tự nhảy về vị trí cũ / không lưu thứ tự** do dòng chờ (`.st-wi-dormant`) thiếu `$(el).data('uid')`, bộ ảo hóa thiếu khóa `isDragging` khi kéo, và `sortable.stop` dùng `data` cũ hoặc tính sai `minDisplayIndex`. Đã kiểm chứng A/B trên Chromium thật (`0 px` lệch khi kéo, tốc độ cuộn `200` entry giữ nguyên `~100–102 FPS`, cách ly layout của `#WorldInfo.openDrawer` giữ nguyên `contain: layout style paint`). Giữ nguyên **`0 npm install`**, `PolyForm Strict License 1.0.0`, `SAVE-SAFETY-INVARIANTS.md`, `extensions/ST-SpeedBoost/index.js` (`629/650` dòng), `modules/patcher.mjs` (`598/600` dòng) và `extensions/ST-SpeedBoost/server-ram-panel.js` (`0` dòng thay đổi).

- **📐 Khớp Tọa Độ 0 px Khi Kéo Entry Worldbook ([extensions/ST-SpeedBoost/style.css](extensions/ST-SpeedBoost/style.css), [templates/st-v12-wi-virtualizer.js](templates/st-v12-wi-virtualizer.js)):**
  - Chuyển `#world_popup` và `#world_popup_entries_list[data-st-virtual="1"]` sang `contain: style` (trong khi `#WorldInfo.openDrawer` vẫn giữ `contain: layout style paint` để cô lập hoàn toàn khỏi khung `#chat`).
  - Bổ sung `:not(.ui-sortable-helper)` cho các quy tắc `.world_entry` và thêm rule riêng cho `.world_entry.ui-sortable-helper` (`contain: none !important; content-visibility: visible !important; transition: none !important; z-index: 3020;`).
- **🧲 Chống Tự Nhảy Về Chỗ Cũ & Lưu Thứ Tự Chuẩn ([templates/st-v12-wi-virtualizer.js](templates/st-v12-wi-virtualizer.js), [modules/patches/worldinfo-client-patch.mjs](modules/patches/worldinfo-client-patch.mjs), [modules/patches/wave-network-plugin-patch.mjs](modules/patches/wave-network-plugin-patch.mjs), [modules/core-patch-specs.mjs](modules/core-patch-specs.mjs), [modules/shared-constants.mjs](modules/shared-constants.mjs)):**
  - Đồng bộ đầy đủ `attr('uid')`, `dataset.uid` và `$(el).data('uid')` trong `fillDormantRow()`; bổ sung `beginDrag()`, `commitDragOrder()` và khóa `isDragging` xuyên suốt `onScroll`, `renderWindow`, `fillViewportBottomGap`, `settleTimer`, `scheduleHydrateVisible` và `hydrateIndex`.
  - Bỏ qua `.drag-handle` và chống nhấp nhầm `suppressClickUntil` trong `interactHandler`; giữ `topSpacer` / `bottomSpacer` không đẩy `#WIEntryHeaderTitlesPC`.
  - Nâng cấp `sortable.start`/`stop` (`_stWiSortableFixV1557`): dùng `activeData` (`_stWiVirtualCtrl.data` mới nhất thay vì closure cũ), đồng bộ lại viewport bằng `rAF` sau khi thả, tính lại đúng `minDisplayIndex` với `parseFinite` cho cả chế độ không ảo hóa, và chặn nạp nền khi đang kéo (`.ui-sortable-helper` / `isDragging`).
- **🧪 Kiểm Thử Hồi Quy ([tests/v15.5.7-worldbook-drag-reorder.test.mjs](tests/v15.5.7-worldbook-drag-reorder.test.mjs)):**
  - Bổ sung 4 bộ test `WB-DRAG-1..4` phủ hợp đồng CSS, đồng bộ `uid`, khóa kéo/thả, `commitDragOrder()`, nâng cấp sạch `patchWorldInfoClient()` và ưu tiên `activeData`.

## [15.5.6] - 2026-12-31 — Chống Mất Tin Khi Lưu Chat Nặng, Vá Trắng Tab Regex & Nhảy Cuộn Trên Android Chế Độ PC

> Bản vá bảo vệ dữ liệu và trải nghiệm đa nền tảng quan trọng: (1) **chặn triệt để lỗi mất lượt chat vừa sinh khi thoát chat nặng** (`>= 200` tin / hàng chục MB có MVU hoặc extension lưu kèm) trên SillyTavern `1.18–1.20.2` nhờ khóa tuần tự lưu phía client, bỏ đánh dấu nhầm vân tay khi lưu lỗi, nới thời gian chờ lưu `1s → 30s` và đưa thao tác làm ấm/xóa cache phía server vào trong khóa ghi, (2) **khắc phục trắng tab Regex & nhảy ngược danh sách thẻ** trên Android bật *"Trang web cho máy tính"* (GPU Mali / Brave Shields), và (3) **thêm `#gcba-fab` vào danh sách loại trừ mặc định** của Bộ Gom Nút Nổi. Giữ nguyên **`0 npm install`**, `PolyForm Strict License 1.0.0`, `SAVE-SAFETY-INVARIANTS.md`, `extensions/ST-SpeedBoost/index.js` (`629/650` dòng), `modules/patcher.mjs` (`598/600` dòng) và `extensions/ST-SpeedBoost/server-ram-panel.js` (`0` dòng thay đổi).

- **🛡️ Chống Mất Lượt Chat Khi Lưu Chat Nặng & Tuần Tự Hóa Cache Server ([templates/st-v8-chat-io.js](templates/st-v8-chat-io.js), [modules/patches/chats-buffer-client-patch.mjs](modules/patches/chats-buffer-client-patch.mjs), [modules/patches/chats-buffer-server-patch.mjs](modules/patches/chats-buffer-server-patch.mjs), [modules/patches/sqlite-index-patch.mjs](modules/patches/sqlite-index-patch.mjs), [modules/patches/wave-http-boot-patch.mjs](modules/patches/wave-http-boot-patch.mjs), [modules/core-patch-specs.mjs](modules/core-patch-specs.mjs), [modules/patch-units.mjs](modules/patch-units.mjs), [modules/shared-constants.mjs](modules/shared-constants.mjs)):**
  - **Khóa tuần tự & bảo vệ vân tay lưu phía client:** `runCoalescedChatSave()` xếp hàng các lượt lưu chồng lấp qua `while (inFlightSavePromise)`, kiểm tra kết quả lưu thực tế (`res !== false` và `res.saved !== false`), xóa sạch `lastSaveFingerprint` khi thất bại / lỗi / lệch vân tay / không có vân tay hoặc `chatLoadFailed`, đồng thời bổ sung `activeCoalescedCount` và `awaitCoalescedChatSaveIdle()` (giới hạn thời gian + nhường microtask an toàn) để `closeCurrentChat()` xả trọn hàng đợi trước khi xóa bộ nhớ chat.
  - **Bỏ cắt nhịp chậm & chuẩn hóa mọi nhánh trả về của `saveChat()`:** `estimateChatSaveBytes()` bỏ mốc nhảy cứng `16 MB` ở `200` tin (chuyển sang lấy mẫu 5 điểm theo kích thước nội dung thật); `buildCooperativeNdjsonBlob()` bỏ nghỉ `12 ms` mỗi lát khi đang stream; nới thời gian chờ lưu từ `1s` lên tối thiểu `30s`; bổ sung `_stSnapAvatar` cho ST `<= 1.19`; đảm bảo mọi nhánh lỗi/hủy/không khớp integrity/reload/force-retry trên ST `1.18–1.20.2` đều trả `false` rõ ràng; chuyển sửa khối `neutralCharacterName`, `if (_v8Delta?.handled)` và `if (result.ok)` sang bộ tách token có cân bằng ngoặc `replaceTopLevelReturnInIfBlock()` (`tokenizeJs`) để tương thích an toàn với mã có ngoặc lồng từ Wave 2.
  - **Tuần tự hóa cache & xả hàng đợi phía server:** Đưa `_stPrewarmHotChatFromJsonl` (trong `trySaveChat`) và `invalidateChatRamCaches` (trong `/st-save-stream`) vào trong khóa `_stEnqueueChatFileOp`, giữ `saveVaultSnapshotAsync` ở ngoài khóa (`sqlite-index-patch.mjs` khớp chính xác `saveWriteAnchor` mới); thêm bước chờ xả `_stChatWriteQueues` (tối đa `2000 ms`, bọc `try/catch`, dọn timer trong `.finally()`) ở đầu `POST /api/chats/recent`; đồng bộ phát hiện sidecar cũ trong `patch-units.mjs` và nới ngưỡng khớp nâng cấp `600 → 1200` ký tự đồng bộ giữa `chats-buffer-server-patch.mjs` và `core-patch-specs.mjs`.
- **📱 Vá Trắng Tab Regex & Nhảy Ngược Danh Sách Thẻ Trên Android Chế Độ PC ([templates/st-v12-regex-virtualizer.js](templates/st-v12-regex-virtualizer.js), [templates/st-v9-charlist-virtual.js](templates/st-v9-charlist-virtual.js), [extensions/ST-SpeedBoost/style.css](extensions/ST-SpeedBoost/style.css), [extensions/ST-SpeedBoost/ios-thin-client.js](extensions/ST-SpeedBoost/ios-thin-client.js), [extensions/ST-SpeedBoost/chat-viewport.js](extensions/ST-SpeedBoost/chat-viewport.js)):**
  - Bộ ảo hóa Regex tự co giãn `TOTAL_BUDGET` theo chiều cao khung nhìn dọc cao, bật render đầy đủ an toàn khi tổng script `<= TOTAL_BUDGET`, dọn `minHeight` trên ngăn ẩn, theo dõi `#rm_extensions_block` bằng `ResizeObserver` và bỏ qua sự kiện click nổi bọt từ bên trong.
  - Gia cố bộ ảo hóa danh sách thẻ trước cử chỉ cảm ứng bị tách node (`touchStartAt` 15s + listener `window` capture), sửa ngưỡng phát hiện spacer theo `containerRowGap`, reset mạch đếm khi cuộn chậm lên trên, bỏ qua rung `ResizeObserver <= 18 px` của thanh cuộn, nới containment cho GPU Mali và chặn Brave Android (DPR cao, `deviceMemory = 0`) bị đẩy nhầm vào `ultra tier`.
- **🧲 Loại Trừ Mặc Định Cho Bộ Gom Nút Nổi ([extensions/ST-SpeedBoost/floating-dock.js](extensions/ST-SpeedBoost/floating-dock.js)):**
  - Bổ sung `#gcba-fab` vào `DEFAULT_EXCLUDED_RULES` để nút điều khiển chính của thẻ luôn nổi ngoài dock như `.acu-desk-pet` và `#lhlv-fab`.
- **🧪 Kiểm Thử Hồi Quy (`687/687` PASS):**
  - Bổ sung [tests/v15.5.6-android-desktop-regex-and-scroll.test.mjs](tests/v15.5.6-android-desktop-regex-and-scroll.test.mjs) (`W1.1–W1.7`, `W2.1–W2.9`), [tests/v15.5.6-chat-save-reliability.test.mjs](tests/v15.5.6-chat-save-reliability.test.mjs) (`W3.1–W3.6`, `W4.1–W4.7`), cập nhật `V15.5.6-1` trong [tests/v14.4-floating-dock.test.mjs](tests/v14.4-floating-dock.test.mjs), đồng bộ fixture `P49` (`frontend-sidecars.test.mjs`) và `P73` Case C (`patcher-upgrades.test.mjs`).

## [15.5.5] - 2026-12-30 — Chống Tự Thu Nhỏ Giao Diện 50% Trên Điện Thoại Android Chế Độ PC

> Bản vá trải nghiệm di động khắc phục triệt để 3 nguyên nhân gốc khiến giao diện SillyTavern trên điện thoại Android bật *"Trang web cho máy tính" (Desktop Site)* bị **tự thu nhỏ lại còn 1 nửa** giữa phiên chơi: (1) biến `--st-vv-height` tụt 50% khi phóng to (`pinch-zoom`) hoặc kẹt chiều cao sau khi đóng bàn phím ảo, (2) tràn ngang `scrollWidth` từ bảng HTML rộng hoặc overlay bên thứ 3 khiến Chrome Chế độ PC tự thu nhỏ toàn trang (`shrink-to-fit`), và (3) khung nhìn dọc vượt mốc `1000 px` làm SillyTavern hạ `#sheld` / `#top-bar` từ `100dvw` xuống `50vw`. Giữ nguyên **`0 npm install`**, `PolyForm Strict License 1.0.0`, `SAVE-SAFETY-INVARIANTS.md`, `extensions/ST-SpeedBoost/index.js` (`629/650` dòng), `modules/patcher.mjs` (`598/600` dòng) và `extensions/ST-SpeedBoost/server-ram-panel.js` (`0` dòng thay đổi).

- **📐 Khóa Chiều Cao Viewport Theo Hệ Số Phóng To & Khôi Phục Đóng Bàn Phím ([extensions/ST-SpeedBoost/ios-thin-client.js](extensions/ST-SpeedBoost/ios-thin-client.js), [extensions/ST-SpeedBoost/runtime-guards.js](extensions/ST-SpeedBoost/runtime-guards.js)):**
  - Bổ sung `computeEffectiveViewportHeight()` nhân bù `visualViewport.scale`, chặn giá trị méo `< 160 px` khi chuyển trạng thái và kiểm tra hữu hạn `innerHeight` — áp dụng đồng bộ cho cả `--st-vv-height` và `isKeyboardOpen()` để phóng to `2×` không bao giờ bóp `#sheld` còn 1 nửa chiều cao.
  - Bổ sung đồng bộ qua `window.resize`, `orientationchange` và `focusout` (`180 ms` sau khi rời ô nhập liệu, gọi `win.clearTimeout` đúng ngữ cảnh và dọn sạch khi `destroy()`), đồng thời sửa lỗi kẹt `vvRafId` khi `requestAnimationFrame` chạy đồng bộ.
  - `installRootScrollLockGuard()` nhận diện trạng thái phóng to (`isPinchZoomed`, `scale > 1.02`) để giữ mượt thao tác kéo xem khi đang zoom, và tự đưa `scrollLeft` lệch ngang về `0` khi không zoom trên Android Chế độ PC.
- **🛡️ Khiên Chống Tràn Ngang & Giữ Đủ 100% Bề Ngang Màn Dọc Trên Android Chế Độ PC ([extensions/ST-SpeedBoost/style.css](extensions/ST-SpeedBoost/style.css)):**
  - Tự gắn lớp `html.st-android-desktop-guard` (và `html.st-android-desktop-phone` riêng cho điện thoại) **chỉ** khi phát hiện Android Chế độ PC (`0` tác động lên PC thật, laptop, iPhone/iPad hay Android chế độ di động thường, và tự nhường khi bật `v9CompatMode`).
  - Khóa tràn ngang `overflow-x: clip` trên `html`/`body` (kèm `position: relative` ở `>= 1001 px`) và bật `overflow-x: auto` trong `#chat > .mes .mes_text` để bảng rộng tự cuộn gọn trong khung tin nhắn mà không phình `documentElement.scrollWidth`.
  - Trong `@media (orientation: portrait) and (min-width: 1001px)` riêng cho điện thoại Android Chế độ PC, giữ `#sheld`, `#top-bar`, `#top-settings-holder` và ngăn kéo trái/phải luôn đủ `100dvw`, kèm `top: var(--topBarBlockSize) !important` và `max-height: calc(100dvh - var(--topBarBlockSize)) !important` cho `#left-nav-panel` / `#right-nav-panel` để `#top-bar` không che đỉnh ngăn kéo.
- **🧪 Kiểm Thử Hồi Quy & Kiểm Chứng Sống ([tests/v15.5.5-android-desktop-viewport-guard.test.mjs](tests/v15.5.5-android-desktop-viewport-guard.test.mjs)):**
  - Bổ sung 5 bộ test `V15.5.5-1`..`V15.5.5-5` phủ phóng to `2×`, khôi phục sau đóng bàn phím, lớp gốc Android Desktop Mode không nhận nhầm PC/tablet, `isPinchZoomed` / `scrollLeft` và hợp đồng CSS (`0` `html[style*=...]`, `0` `html:has(...)`); kiểm chứng sống trực tiếp trên SillyTavern `1.20.2` (`1050×1914` dọc tràn `1800 px`, `1914×1050` ngang và PC Windows `1440×900`).

## [15.5.4] - 2026-12-30 — Chống Giật Ngược Danh Sách Card Với Theme CSS Grid / Lưới & Nhận Diện Android Bật Chế Độ PC

> Bản vá nóng khắc phục dứt điểm lỗi **tab danh sách nhân vật (`#rm_print_characters_block`) không cuộn xuống được, cứ tự giật ngược lên trên** khi dùng kèm Theme / Custom CSS chia lưới card (`display: grid` hoặc ghi đè `> * { flex: ... !important }`), giảm mạnh khựng cuộn khi vuốt cảm ứng trên điện thoại, đồng thời bổ sung nhận diện chuẩn **Android Chrome bật "Trang web cho máy tính" (Desktop Site)** trên toàn bộ bộ bảo vệ cuộn gốc, Thin-Client LAN và bộ nạp giãn nhịp di động. Giữ nguyên **`0 npm install`**, `PolyForm Strict License 1.0.0`, `SAVE-SAFETY-INVARIANTS.md`, `extensions/ST-SpeedBoost/index.js` (`629/650` dòng), `modules/patcher.mjs` (`598/600` dòng) và `extensions/ST-SpeedBoost/server-ram-panel.js` (`0` dòng thay đổi).

- **🧲 Gia Cố Bộ Ảo Hóa Danh Sách Card Chống Giật Ngược & Giảm Khựng Vuốt ([templates/st-v9-charlist-virtual.js](templates/st-v9-charlist-virtual.js)):**
  - **Khóa khối đệm chống xung đột Theme / CSS Grid:** `computeSpacerCss()` bổ sung `gridColumn: '1 / -1'` và `maxWidth: 'none'`; `applySpacerStyle()` đặt ưu tiên `!important` cho `grid-column`, `flex`, `width`, `min-width`, `max-width`, `height`, `box-sizing`, `margin/padding/border`, `overflow-anchor: none`, đồng thời đặt `overflow-anchor: none` trực tiếp lên `#rm_print_characters_block` (tự khôi phục khi gỡ).
  - **Nhận diện chuẩn CSS Grid, thư mục Tag & số cột thật từ DOM:** Bổ sung `isGridLayout()`, đưa `.bogus_folder_select` vào bộ dò mẫu card đầu, và thêm `measureDomColumns()` đo số cột thực tế trên tối đa 6 hàng hiển thị đầu (hỗ trợ cả hàng mở đầu toàn chiều ngang, lưới có margin/gap tùy biến và bố cục LTR/RTL).
  - **Tái sử dụng DOM từng phần thay vì `replaceChildren()` xóa trắng mỗi nhịp cuộn:** Giữ nguyên các thẻ card đang nằm trong vùng giao nhau (`===` danh tính DOM & sự kiện, không xóa thẻ đang nằm dưới ngón tay khi vuốt cảm ứng trên điện thoại) và chỉ thêm/gỡ phần mép trên/dưới.
  - **Mạch ngắt tự cứu & sửa `panelObserver`:** Tự phát hiện khối đệm bị theme ép sai bề ngang (có trừ `paddingLeft/paddingRight` để tránh kích nhầm ở thanh bên hẹp) hoặc `compensateAnchorShift()` giật ngược liên tiếp `>= 4` khung hình khi đang cuộn xuống → tự động `materializeAll()` giữ nguyên `scrollTop` để không bao giờ kẹt vòng lặp giật ngược; tôn trọng `__ST_V9_COMPAT_MODE__`; thu hẹp `panelObserver` chỉ vẽ lại khi `#right-nav-panel` thực sự chuyển từ `closedDrawer` sang mở.
- **📱 Nhận Diện Chuẩn Android Bật Chế Độ PC (Desktop Site) ([extensions/ST-SpeedBoost/ios-thin-client.js](extensions/ST-SpeedBoost/ios-thin-client.js), [extensions/ST-SpeedBoost/index.js](extensions/ST-SpeedBoost/index.js), [templates/st-v8-ext-loader.js](templates/st-v8-ext-loader.js), [templates/st-v9-iframe-scheduler.js](templates/st-v9-iframe-scheduler.js)):**
  - Bổ sung `isAndroidDesktopModeClient()` nhận diện chính xác điện thoại/máy tính bảng Android bật *"Trang web cho máy tính"* (UA giả lập `X11; Linux x86_64` kết hợp `maxTouchPoints > 0` và tín hiệu phần cứng di động `minScreenDim <= 600` hoặc tablet HiDPI `pointer: coarse` + `hover: none`), đảm bảo **`0` nhận nhầm** trên laptop cảm ứng Windows/Linux (`1080p`/`HiDPI`), macOS hay headless CI.
  - Gắn đồng bộ vào `detectClientProfile()` (tự động giúp `installRootScrollLockGuard()` không bật nhầm khóa cuộn gốc `st-root-scroll-clip` và mở kích hoạt `Android LAN Thin-Client`), `index.js`, `detectAutoMobileSlimClient()` và `detectMobileLanClient()`.
- **🧪 Kiểm Thử Hồi Quy & Kiểm Chứng Sống ([tests/v15.5.4-charlist-grid-and-android-desktop.test.mjs](tests/v15.5.4-charlist-grid-and-android-desktop.test.mjs)):**
  - Bổ sung 13 bài kiểm thử hồi quy (`W1-1`..`W1-8`, `W2-1`..`W2-5`) phủ CSS Grid 3 cột, `> * { flex: ... !important }`, tái sử dụng DOM không tách node, mạch ngắt tự cứu, `panelObserver`, Android Desktop Mode và chống nhận nhầm laptop cảm ứng; kiểm chứng trực tiếp trên SillyTavern `1.20.2` với giả lập cảm ứng `891×1624 @3.30x` (`0` lần giật ngược).

## [15.5.3] - 2026-12-29 — Đồng Bộ Danh Sách Lorebook Tức Thì Không Cần F5 & Khiên Chống Đơ Tab Vòng Lặp `MutationObserver`

> Bản vá trải nghiệm thực tế quan trọng giải quyết 2 lỗi khó chịu khi nhập thẻ/lorebook mới và mở extension vẽ ảnh (`st-chatu8` / `st-chatu8-dna`): (1) **đồng bộ danh sách Worldbook/Lorebook tức thì không cần F5** ở cả phía server, lõi client lẫn các bộ chọn lorebook bên trong `#ch-settings-modal` (`send_data`, `knowledgeBase`, `DNA genBook`, `DNA send`), và (2) **chặn đứt vòng lặp microtask vô tận của `MutationObserver`** (như va chạm giữa script Việt hóa toàn trang của thẻ nhân vật với `initAboutProtection` tự xóa-tạo lại `.st-chatu8-disclaimer` trong `st-chatu8`) gây treo cứng 100% CPU cả tab SillyTavern. Giữ nguyên **`0 npm install`**, `PolyForm Strict License 1.0.0`, `SAVE-SAFETY-INVARIANTS.md`, `extensions/ST-SpeedBoost/index.js` (`628/650` dòng), `modules/patcher.mjs` (`598/600` dòng) và `extensions/ST-SpeedBoost/server-ram-panel.js` (`0` dòng thay đổi).

- **🛡️ Khiên Chống Đơ Tab Vòng Lặp `MutationObserver` ([extensions/ST-SpeedBoost/observer-coalescer.js](extensions/ST-SpeedBoost/observer-coalescer.js)):**
  - Bổ sung khiên đích danh cho observer chống sửa `.st-chatu8-disclaimer` (`injectProtectedDisclaimer`): vẫn cho phép khôi phục nội dung disclaimer bình thường, sau đó xả ngay `takeRecords()` tự sinh trong `finally` kèm hạ nhiệt `1500 ms` để cắt đứt vòng lặp tự xóa → tự bắn `removedNodes` ở microtask tiếp theo.
  - Bổ sung **cầu chì chống bão microtask toàn cục** cho mọi `MutationObserver` đi qua `GuardedMO`: tự xả hàng đợi và hạ nhiệt `1500 ms` khi cùng một observer bắn liên tiếp `>= 16` lần cách nhau `< 8 ms` (không ảnh hưởng các observer 60 Hz / streaming bình thường và tự động nhường khi bật `v9CompatMode`), đồng thời xuất chỉ số `loopBreaks` trong `getStats()`.
- **📚 Đồng Bộ Danh Sách Lorebook/Card Mới Tức Thì Không Cần F5 ([templates/st-v9-closed-dom.js](templates/st-v9-closed-dom.js), [templates/st-v9-wi-client.js](templates/st-v9-wi-client.js), [modules/patches/worldinfo-runtime-hooks-patch.mjs](modules/patches/worldinfo-runtime-hooks-patch.mjs), [modules/patches/worldinfo-server-patch.mjs](modules/patches/worldinfo-server-patch.mjs), [templates/st-v10-server-plugin.mjs](templates/st-v10-server-plugin.mjs), [modules/core-patch-specs.mjs](modules/core-patch-specs.mjs), [modules/shared-constants.mjs](modules/shared-constants.mjs)):**
  - **Xóa cache phía server & fallback an toàn:** Gọi `globalThis.__ST_INVALIDATE_SETTINGS_RESP_CACHE__?.()` ngay trong `/api/worldinfo/import` và `/api/worldinfo/delete` (hỗ trợ cả cài mới lẫn nâng cấp tại chỗ LF/CRLF); sửa `POST /worldinfo-names` trên server plugin trả `HTTP 503` khi thiếu thư mục `worlds` thay vì `200 { world_names: [] }` để client tự lùi về fallback chuẩn.
  - **Đồng bộ tên sách & lorebook đính kèm thẻ:** `batchPopulateWorldInfoSelects()` đồng bộ luôn `globalThis.world_names` và phát sự kiện `st-worldinfo-list-updated`; `importEmbeddedWorldInfo()` (`_stWiEmbedSyncV1553`) cập nhật ngay `characters[chid].data.extensions.world` trong bộ nhớ (không ghi đè file nhân vật) và phát `WORLDINFO_UPDATED` sau khi `updateWorldInfoList()` hoàn tất.
  - **Tự làm mới bộ chọn bên trong `#ch-settings-modal` & chặn đổ option cũ:** `ClosedDomLifecycle` theo dõi thay đổi danh sách worldbook và `CHAT_CHANGED`/`CHARACTER_CHANGED` trong lúc modal đang cất tạm (khởi tạo baseline an toàn khi boot/stash để tránh đọc nhầm DOM sau cập nhật và tránh lặp khi danh sách rỗng), tự làm mới nhẹ `send_data`, `knowledgeBase`, `DNA genBook` và `DNA send` ngay khi mở lại modal; đồng thời sửa `rehydrateSelectOptions()` bỏ qua bản chụp option cũ nếu `<select>` đã bị extension cập nhật mới hoặc xóa rỗng khi ngăn kéo đang đóng.
- **🧪 Kiểm Thử Tự Động & Thực Tế (`639/639` PASS):**
  - Bổ sung [tests/v15.5.3-mo-loop-guard.test.mjs](tests/v15.5.3-mo-loop-guard.test.mjs) (`5/5 PASS`) và [tests/v15.5.3-worldbook-live-sync.test.mjs](tests/v15.5.3-worldbook-live-sync.test.mjs) (`6/6 PASS`), kiểm chứng `npm run typecheck` = `0` lỗi, `npm run lint` = `0` lỗi / `0` cảnh báo mới, và test sống trực tiếp trên `SillyTavern 1.20.2`.

## [15.5.2] - 2026-12-29 — Sửa Lỗi Nâng Cấp Rehydration Lưu `settings.json` (`v15.1 → v15.2+`), Tự Khôi Phục SHA-256 & Sửa Giao Diện Tab 5 Trên Android/Mobile

> Bản vá bảo vệ dữ liệu quan trọng phát hiện trong quá trình kiểm thử thực tế trên trình duyệt PC và Android (`SillyTavern 1.20.2`): sửa triệt để lỗi nâng cấp tại chỗ khiến route `POST /api/settings/save` trên các máy nâng từ `<= v15.1.0` lên `v15.2–v15.5.1` bị bỏ sót lớp giải nén mobile rehydration, bổ sung chốt chặn tầng cuối ngay trong `writeCoalesced`, thêm cơ chế **tự phát hiện & khôi phục nguyên bản khớp SHA-256** các script bị kẹt mã giữ chỗ `__ST_M_REF_V1__` từ backup ngay trong `settings_dead_cache`, đồng thời sửa lỗi giãn trống `200–220px` và cắt viền focus trên màn hình dọc di động ở Tab 5. Giữ nguyên **`0 npm install`**, `PolyForm Strict License 1.0.0`, `SAVE-SAFETY-INVARIANTS.md`, `extensions/ST-SpeedBoost/index.js` (`628/650` dòng), `modules/patcher.mjs` (`598/600` dòng) và `extensions/ST-SpeedBoost/server-ram-panel.js` (`0` dòng thay đổi).

- **🛡️ Sửa Lỗi Nâng Cấp Route `/api/settings/save` & Chốt Chặn 2 Tầng Chống Lọt Mã Mobile Ref ([modules/patches/ram-caches-and-tokens-patch.mjs](modules/patches/ram-caches-and-tokens-patch.mjs), [modules/core-patch-specs.mjs](modules/core-patch-specs.mjs), [modules/patches/chats-buffer-server-patch.mjs](modules/patches/chats-buffer-server-patch.mjs), [templates/st-v8-settings-engine.js](templates/st-v8-settings-engine.js)):**
  - Sửa biểu thức `legacySaveRouteRe` / `v151SaveRouteRe` khớp chuẩn cả dạng kết thúc `));` của `v15.1.0` lẫn dạng cũ `);`, đồng thời khóa cứng nguyên tắc **fail-closed**: tuyệt đối không bơm `_stDehydrateSettingsForMobile(` vào `/api/settings/get` nếu route `/api/settings/save` chưa có `_stRehydrateSettingsObjectFromDisk(`.
  - Chuyển toàn bộ bộ nhận diện trong `core-patch-specs.mjs`, `ram-caches-and-tokens-patch.mjs` và `chats-buffer-server-patch.mjs` sang kiểm tra đúng **lời gọi hàm có dấu `(`** (`_stRehydrateSettingsObjectFromDisk(`, `_stDehydrateSettingsForMobile(`, `_stRehydrateChatArrayFromDisk(`, `_stRehydrateJsonlFileFromDisk(`) để dòng `import` thừa ở đầu file không bao giờ đánh lừa trạng thái `already_applied`.
  - Bổ sung chốt chặn tầng cuối trực tiếp trong `createSettingsBufferStore().writeCoalesced` (`templates/st-v8-settings-engine.js`): từ chối ghi đĩa và ném `MobileRehydrateError` (`HTTP 409`) nếu payload vẫn còn bất kỳ mã giữ chỗ `__ST_M_REF_V1__:` hoặc `__st_m_ref` chưa giải nén nào.
- **♻️ Tự Phát Hiện & Khôi Phục Nguyên Bản Khớp SHA-256 Từ Backup ([modules/settings-mobile-ref-recovery.mjs](modules/settings-mobile-ref-recovery.mjs), [modules/scanner.mjs](modules/scanner.mjs), [modules/scan-checklist.mjs](modules/scan-checklist.mjs), [modules/patches/config-and-settings.mjs](modules/patches/config-and-settings.mjs)):**
  - Bổ sung module chuyên trách [modules/settings-mobile-ref-recovery.mjs](modules/settings-mobile-ref-recovery.mjs) quét nhanh (`0 ms` chi phí trên máy sạch, `SCAN_CACHE_VERSION = 'v15.5.2'`) để phát hiện mã giữ chỗ mobile bị kẹt trên đĩa từ các bản trước và tự khôi phục đúng từng byte khi **khớp `100%` SHA-256** từ `_st_permanent_backups`, `data/<user>/backups` và `_st_optimizer_backups` (chống symlink bằng `lstatSync` + `realpathSync`, cô lập chặt theo từng user, giới hạn `128 MB`/file và `200` bản sao lưu mới nhất, không giữ chuỗi `raw` trong RAM để tránh OOM trên Android/Termux, và không bao giờ đoán hay xóa mục chưa tìm thấy backup).
- **📱 Sửa Lỗi Bố Cục Mobile Tab 5 Quản Lý Cache Trình Duyệt ([extensions/ST-SpeedBoost/style.css](extensions/ST-SpeedBoost/style.css)):**
  - Đặt lại `flex: 0 0 auto; width: 100%;` cho `.st-bc-title-wrap` và `.st-bc-search` trong `@media (max-width: 768px)` khi đổi sang `flex-direction: column` (loại bỏ hoàn toàn khoảng trống dọc `220px` dưới tiêu đề và ô tìm kiếm bị kéo cao `200px` trên Android/iPhone, đưa về chuẩn `74px` / `44px`), đồng thời thêm `padding: 3px 2px` cho `.st-cc-tablist` để không cắt viền focus trên thanh tab ngang.
- **🧪 Kiểm Thử Tự Động & Thực Tế PC + Android:**
  - Bổ sung 5 bộ test `V15.5.2-1`..`V15.5.2-5` trong [tests/v15.2-mobile-wire-hydrate.test.mjs](tests/v15.2-mobile-wire-hydrate.test.mjs) và `V15.5.2-UI` trong [tests/v15.5-browser-cache-manager.test.mjs](tests/v15.5-browser-cache-manager.test.mjs); kiểm chứng trực tiếp trên cả trình duyệt PC lẫn Chrome Android (`360×560 @2x`, HTTP LAN): `POST /api/settings/get` (`X-ST-Mobile-Hydrate: 1`) + `POST /api/settings/save` giải nén `200 OK`, chặn giả mạo SHA-256 `409`, `0` mã giữ chỗ lọt xuống đĩa, `oxlint` + `typecheck` = `0` lỗi.

## [15.5.1] - 2026-12-29 — Tương Thích Hoàn Toàn SillyTavern 1.20.2 & Đồng Bộ Bản Vá Lỗi "Chat integrity check failed" (`mtimeNs`)

> Bản vá tương thích **SillyTavern `1.20.2`** (cập nhật theo upstream PR `#6530` & giữ nguyên `100%` các bản vá bảo mật PR `#6608`, `corsProxy`, `stable-diffusion`): đồng bộ cơ chế kiểm tra toàn vẹn file chat sang **`mtimeNs`** (thay vì `ctimeNs`) trên toàn bộ 3 đường lưu chat của ST-LagFix (`/api/chats/save`, `/api/chats/st-save-stream`, `/api/chats/st-v8-delta`), giúp chống báo giả *"Chat integrity check failed while saving the file"* khi phần mềm diệt virus, sao lưu hoặc đồng bộ chỉ chạm vào metadata thời gian của file chat, đồng thời vẫn khóa chặt `100%` khi có tranh chấp ghi nội dung/kích thước/inode. Hỗ trợ tự động nâng cấp tại chỗ cho các bản đã cài ST-LagFix `<= v15.5.0`. Giữ nguyên **`0 npm install`**, `PolyForm Strict License 1.0.0`, `SAVE-SAFETY-INVARIANTS.md`, `extensions/ST-SpeedBoost/index.js` (`628/650` dòng), `modules/patcher.mjs` (`598/600` dòng) và `extensions/ST-SpeedBoost/server-ram-panel.js` (`0` dòng thay đổi).

- **🛡️ Đồng Bộ Kiểm Tra Toàn Vẹn File Chat Theo SillyTavern `1.20.2` (`mtimeNs`) ([modules/patches/chats-buffer-server-patch.mjs](modules/patches/chats-buffer-server-patch.mjs), [templates/st-v8-storage-engine.js](templates/st-v8-storage-engine.js), [modules/core-patch-specs.mjs](modules/core-patch-specs.mjs)):**
  - Chuyển điều kiện so khớp stat trước/sau khi đọc dòng đầu trong `_stCheckChatIntegritySafe` (áp cho cả `/api/chats/save` và `/api/chats/st-save-stream`) và `processChatDeltaSave` (`/api/chats/st-v8-delta`) từ `before?.ctimeNs === after?.ctimeNs` sang `before?.mtimeNs === after?.mtimeNs` (giữ nguyên đồng thời so khớp `before?.ino === after?.ino` và `before?.size === after?.size`).
  - Khắc phục triệt để tình trạng bản vá `<= v15.5.0` ghi đè ngược bản sửa lỗi PR `#6530` của SillyTavern `1.20.2` về lại `ctimeNs`.
  - Bổ sung cơ chế phát hiện (`hasSafeIntegrityWrapperV1151` / `hasMtimeIntegrityV1551`) và nâng cấp tại chỗ (`LF` & `CRLF`) để các máy đã cài ST-LagFix `<= v15.5.0` chỉ cần quét & áp lại 1 lần là tự nâng lên chuẩn `mtimeNs` ngay lập tức.
  - Bảo toàn nguyên vẹn `100%` toàn bộ bản vá bảo mật và sửa lỗi của SillyTavern `1.20.2`: kiểm tra `!fs.statSync(filename).isFile()` và `rl.on('error', ...)` trong `/api/chats/export`, `corsProxy`, `stable-diffusion`, `process.exit(1)` trong `server.js`, `backgrounds.js` và tùy chọn group chat trong `public/script.js`.
- **📘 Tài Liệu & Kiểm Thử Hồi Quy ([docs/st-reference.md](docs/st-reference.md), [tests/st-120-compat.test.mjs](tests/st-120-compat.test.mjs)):**
  - Cập nhật [docs/st-reference.md](docs/st-reference.md) phản ánh chuẩn `mtimeNs` mới của SillyTavern `1.20.2`.
  - Bổ sung 3 bộ test hồi quy trong [tests/st-120-compat.test.mjs](tests/st-120-compat.test.mjs) kiểm chứng: áp mới lên ST `1.20.2` (`LF`/`CRLF`, idempotent, giữ chặt cả `isFile()` lẫn `rl.on('error')` bên trong route `/export`), nâng cấp tại chỗ từ `<= v15.5.0`, và kiểm chứng runtime (`ctimeNs` thay đổi metadata-only vẫn lưu thành công, trong khi thay đổi `mtimeNs`/`size`/`ino`/nội dung bị chặn đúng chuẩn HTTP `400 integrity`).
  - Toàn bộ **`622/622`** unit/integration tests PASS, `oxlint` + `typecheck` = `0` lỗi, và đã kiểm chứng thực tế trọn quy trình Safe ST Update lên SillyTavern `1.20.2` (`87/87` file qua `node --check`, khởi động server xanh không lỗi).

## [15.5.0] - 2026-12-29 — Hình Icon Thật Cho Danh Sách Loại Trừ Nút Nổi, Trình Quản Lý Cache Trình Duyệt (Local) & Tinh Gọn Cỡ Ô Bento

> Bản nâng cấp giúp nhận diện nút nổi bằng **hình icon thật ngay trong danh sách loại trừ Tab 2**, bổ sung **Trình Quản Lý Cache Trình Duyệt (Local)** ngay trong **Tab 5 (RAM & Cache)** để lọc, xem trước an toàn và dọn gọn cache từng thẻ nhân vật / extension (có khóa lõi, Hoàn tác 1 chạm & Sao lưu/Khôi phục JSON), đồng thời thu gọn kích cỡ ô **Bộ Gom Nút Nổi** trên hộp Bento ngoài. Giữ nguyên **`0 npm install`**, `PolyForm Strict License 1.0.0`, `SAVE-SAFETY-INVARIANTS.md` (`0` lần ghi `POST /api/settings/save`, `0` đụng Cookie hay file server/backup/chat), `extensions/ST-SpeedBoost/index.js` (`628/650` dòng), `modules/patcher.mjs` (`598/600` dòng) và `extensions/ST-SpeedBoost/server-ram-panel.js` (`0` dòng thay đổi).

- **🖼️ Hình Icon Thật (`36×36px`) Trong Danh Sách Loại Trừ — Tab 2 ([extensions/ST-SpeedBoost/widget-icon-preview.js](extensions/ST-SpeedBoost/widget-icon-preview.js), [extensions/ST-SpeedBoost/floating-dock.js](extensions/ST-SpeedBoost/floating-dock.js), [extensions/ST-SpeedBoost/drawer-ui.js](extensions/ST-SpeedBoost/drawer-ui.js), [extensions/ST-SpeedBoost/style.css](extensions/ST-SpeedBoost/style.css), [modules/st-workspace.mjs](modules/st-workspace.mjs)):**
  - Tách module độc lập `widget-icon-preview.js` (đăng ký trong `ST_SPEEDBOOST_FILES`, `0` `innerHTML`), trích xuất ảnh thu nhỏ thực tế cho đủ 6 dạng nút nổi: `<img>` (kiểm duyệt URL chặt), `<svg>` nội tuyến (dựng AST an toàn qua `createElementNS`, tự đổi tiền tố toàn bộ ID `<defs>` chống xung đột gradient với nút thật), FontAwesome `<i>`, nền màu/gradient CSS, `<canvas>` (thu nhỏ `32×32` chống lỗi tainted) và Emoji/ký tự ngắn.
  - Trích xuất duy nhất trong Pha 1 của `rescan()` và lưu đệm bằng `WeakMap` (giữ trọn bất biến gom đọc/ghi không giật layout và không dời DOM gốc), hiển thị ô icon `36×36px` ngay bên trái mỗi dòng ở `#st_sb_dock_widget_list` để nhìn phát nhận ra nút cần loại trừ.
- **🗂️ Trình Quản Lý Cache Trình Duyệt (Local) — Tab 5 ([extensions/ST-SpeedBoost/browser-cache-manager.js](extensions/ST-SpeedBoost/browser-cache-manager.js), [extensions/ST-SpeedBoost/drawer-ui.js](extensions/ST-SpeedBoost/drawer-ui.js), [extensions/ST-SpeedBoost/style.css](extensions/ST-SpeedBoost/style.css), [modules/st-workspace.mjs](modules/st-workspace.mjs)):**
  - Nạp lười độc lập trong `#st_sb_browser_cache_mount` (Tab 5 — `0 ms` chi phí khi khởi động, chỉ quét khi mở Tab 5), hỗ trợ đủ 4 lớp lưu trữ trình duyệt: **`localStorage`** (thanh đo **KB / 5 MB**, tự gom nhóm theo tiền tố Card/Extension, lọc nhanh theo tên/loại/nặng `>= 10 KB`, nút **Xem** ẩn sẵn chuỗi dạng API key/token), **`sessionStorage`**, **`Cache Storage` (SW & WASM)** (tự báo lịch sự trên HTTP LAN khi không có `window.caches`, xác nhận 2 chạm với cache bên thứ 3) và **`IndexedDB`** (tương thích Safari WebKit cũ không dùng `.toSorted()`, xử lý rõ `onblocked`).
  - **Bảo hiểm đa tầng chống xóa nhầm:** Khóa bảo vệ mặc định toàn bộ 8 khóa cấu hình ST-LagFix, các khóa lõi SillyTavern và các cơ sở dữ liệu IndexedDB quan trọng/bên thứ 3 (chỉ cho xóa khi chủ động bật mở khóa + xác nhận 2 lần), kèm nút **Dọn Cache Tạm ST-LagFix** an toàn 1 chạm, **Hoàn tác 1 chạm (Undo)** ngay trong phiên và **Sao lưu / Khôi phục JSON** (chặn khóa `__proto__`/`constructor`/`prototype`, tự bỏ qua khóa bảo vệ khi đang khóa và xử lý an toàn `QuotaExceededError`).
- **📐 Tinh Gọn Cỡ Ô Bento Ngoài ([extensions/ST-SpeedBoost/style.css](extensions/ST-SpeedBoost/style.css)):**
  - Ép `.st-cc-sr-check` ra khỏi luồng flex bằng `!important` để không bị CSS `input[type="checkbox"]` mặc định của SillyTavern đẩy khoảng trống đầu ô, thu gọn tỉ lệ lưới Bento `0.94fr / 1.06fr` cho ô **Bộ Gom Nút Nổi** và **Siêu Đơn Giản** cân đối, gọn mắt.
- **🧪 Kiểm Thử Toàn Diện:**
  - Bổ sung [tests/v15.5-widget-icon-preview.test.mjs](tests/v15.5-widget-icon-preview.test.mjs) (`9/9 PASS`), [tests/v15.5-browser-cache-manager.test.mjs](tests/v15.5-browser-cache-manager.test.mjs) (`11/11 PASS`) và ca tích hợp `V15.5-W3` trong [tests/v14.4-drawer-integration.test.mjs](tests/v14.4-drawer-integration.test.mjs); `oxlint` + `typecheck` = `0` lỗi.

## [15.4.0] - 2026-12-29 — Giao Diện Buồng Lái Bento (`⚡ ST-SpeedBoost` & Trung Tâm Điều Khiển Mẫu A), Element Picker Chọn Nút Nổi Trực Tiếp & Bảng Soi Rác/Nặng Máy Trực Quan

> Bản nâng cấp lớn về trải nghiệm sử dụng và khả năng kiểm soát trực quan trên cả SillyTavern lẫn Optimizer Web UI: thiết kế lại đồng bộ hộp gọn **`⚡ ST-SpeedBoost`** và **Trung Tâm Điều Khiển** theo phong cách **Buồng Lái Bento**, bổ sung công cụ **Chọn Nút Nổi trực tiếp trên màn hình (Element Picker)** cho Bộ Gom Nút Nổi và **Bảng Soi Rác & Thủ Phạm Nặng Máy** trong Web UI Optimizer. Giữ nguyên **`0 npm install`**, `PolyForm Strict License 1.0.0`, `SAVE-SAFETY-INVARIANTS.md` (`0` lần ghi `POST /api/settings/save` từ extension, khóa chỉ-đọc `100%` với `backups/` và file chat), `extensions/ST-SpeedBoost/index.js` (`628/650` dòng), `modules/patcher.mjs` (`598/600` dòng) và `extensions/ST-SpeedBoost/server-ram-panel.js` (`0` dòng thay đổi).

- **⚡ Hộp Gọn Ngoài `⚡ ST-SpeedBoost` — Mẫu Buồng Lái Bento & Tooltip Tiếng Việt ([extensions/ST-SpeedBoost/drawer-ui.js](extensions/ST-SpeedBoost/drawer-ui.js), [extensions/ST-SpeedBoost/style.css](extensions/ST-SpeedBoost/style.css)):**
  - Rút gọn tiêu đề thanh kéo ngoài thành **`⚡ ST-SpeedBoost`** (hiển thị phiên bản tinh gọn bên trong hộp), kèm thanh tiến trình sức khỏe và nút điểm bấm trực tiếp để chạy **Chẩn Đoán Tổng Thể 1 chạm**.
  - Tổ chức lại 3 nút nhanh thành **lưới Bento 2 cột bất đối xứng**: ô trái lớn **Bộ Gom Nút Nổi** (hiện số nút đã gom), 2 ô phải là **Chọn Nút Nổi (Element Picker 1 chạm)** và **Siêu Đơn Giản (Cứu lag cấp tốc 1 chạm)** đồng bộ 2 chiều với Trung Tâm; hàng đáy 1 dòng gọn (**Trung Tâm Điều Khiển** + **QR LAN**).
  - Bổ sung **Tooltip tiếng Việt thuần CSS** (`data-tip` + `title`, mở xuống dưới ở hàng trên, hỗ trợ bàn phím `:focus-within`, tự tắt trên màn cảm ứng `@media (hover: none)`, `0` `backdrop-filter`) cho cả 6 ô/nút ngoài.
- **🎛️ Trung Tâm Điều Khiển — Buồng Lái Bento (Mẫu A) & Giải Thích Đầy Đủ Tab 3 ([extensions/ST-SpeedBoost/control-center.js](extensions/ST-SpeedBoost/control-center.js), [extensions/ST-SpeedBoost/drawer-ui.js](extensions/ST-SpeedBoost/drawer-ui.js), [extensions/ST-SpeedBoost/style.css](extensions/ST-SpeedBoost/style.css)):**
  - Nâng cấp Tab Tổng Quan thành **lưới Bento 2 cột** với vòng tròn điểm sức khỏe SVG, 3 thẻ chỉ số trực tiếp (`FPS` / `DOM` / `Heap`), badge trạng thái sống trên thanh tab trái (`Tổng Quan`, `Nút Nổi`, `Nâng Cao & Log`) và hiển thị **đầy đủ 100% tiêu đề/mô tả không cắt chữ `...`**, đồng bộ trọn bộ 5 bảng màu Theme Studio.
  - Bổ sung khung giải thích 3 dòng rõ ràng (*Tác dụng / Khi nào nên bật / Ảnh hưởng giao diện*) cho **Chế Độ Siêu Nhẹ Di Động / LAN** trong **Tab 3 (Di Động & LAN)**.
- **🎯 Chọn Nút Nổi Trực Tiếp Trên Màn Hình — Element Picker ([extensions/ST-SpeedBoost/dock-picker.js](extensions/ST-SpeedBoost/dock-picker.js), [modules/st-workspace.mjs](modules/st-workspace.mjs)):**
  - Tách module độc lập `dock-picker.js` (đăng ký trong `ST_SPEEDBOOST_FILES`, `0` chi phí nền khi tắt): bấm từ hộp ngoài hoặc Tab 2 để di chuột / chạm trực tiếp lên bất kỳ nút nổi bên thứ 3 nào trên màn hình rồi chọn 1 chạm **Giữ nổi (Loại trừ)** hoặc **Gom vào khay** mà không cần biết `#id` hay `.class`.
  - Chặn toàn bộ sự kiện chuột/chạm ở pha capture (`pointerdown`/`pointerup`/`mousedown`/`mouseup`/`touchstart`/`touchend`/`click`) để không bấm nhầm vào extension gốc, lọc bỏ ID ngẫu nhiên và class tiện ích ký tự đặc biệt khi sinh luật selector an toàn, hỗ trợ Shadow DOM và lưu `100%` trong `localStorage` (`0` chạm `settings.json`).
- **🧹 Bảng "Soi Rác & Thủ Phạm Nặng Máy" Trực Quan Trong Optimizer Web UI ([modules/bloat-inspector.mjs](modules/bloat-inspector.mjs), [modules/scanner.mjs](modules/scanner.mjs), [public/js/bloat-inspector-panel.mjs](public/js/bloat-inspector-panel.mjs), [public/index.html](public/index.html), [public/js/main.mjs](public/js/main.mjs), [public/css/optimizer.css](public/css/optimizer.css)):**
  - Tái sử dụng dữ liệu quét sẵn (`0` lượt đọc đĩa bổ sung, đồng nhất cache nóng `SCAN_CACHE_VERSION = 'v15.4.0'`, lọc sạch tuyệt đối đường dẫn tuyệt đối) để xuất `scan.bloatReport` gồm 3 thẻ KPI tổng quan, biểu đồ thanh tỉ lệ **Top 8 thủ phạm nặng nhất** và 3 tab rõ ràng: **Dọn an toàn 1 chạm** (chỉ cho phép 5 mã dọn an toàn đã kiểm duyệt), **Đè RAM trình duyệt** (chỉ xem & hướng dẫn tắt script/regex nặng) và **Lưu trữ & Thẻ PNG** (khóa chỉ-đọc `100%` với `backups/` và file chat).
- **🧪 Kiểm Thử Toàn Diện:**
  - Toàn bộ **`598/598`** unit/integration tests toàn repo đều PASS (gồm [tests/v15.4-dock-picker.test.mjs](tests/v15.4-dock-picker.test.mjs), [tests/v15.4-bloat-inspector.test.mjs](tests/v15.4-bloat-inspector.test.mjs) và bộ test nâng cấp trong [tests/v14.4-drawer-integration.test.mjs](tests/v14.4-drawer-integration.test.mjs)), `oxlint` + `typecheck` = `0` lỗi.

## [15.3.1] - 2026-12-29 — Tinh Chỉnh Bộ Gom Nút Nổi (Giữ Nổi Mặc Định `#lhlv-fab` & Hỗ Trợ Thẻ Dọc Bám Mép Mảnh)

> Bản vá gọn cải thiện độ thông minh khi nhận diện và loại trừ mặc định của **Bộ Gom Nút Nổi (Floating Dock)** trong `ST-SpeedBoost`. Giữ nguyên **`0 npm install`**, `PolyForm Strict License 1.0.0`, `SAVE-SAFETY-INVARIANTS.md` (`0` lần ghi `POST /api/settings/save`, `100%` nguyên bản prompt & lưu dữ liệu), `extensions/ST-SpeedBoost/index.js` (`628/650` dòng), `modules/patcher.mjs` (`598/600` dòng) và `extensions/ST-SpeedBoost/server-ram-panel.js` (`0` dòng thay đổi).

- **🧲 Loại Trừ Mặc Định Nút Bảng Chính `#lhlv-fab` ([extensions/ST-SpeedBoost/floating-dock.js](extensions/ST-SpeedBoost/floating-dock.js)):**
  - Bổ sung `'#lhlv-fab'` vào `DEFAULT_EXCLUDED_RULES` (cùng cơ chế với `.acu-desk-pet`): mặc định luôn giữ nổi bên ngoài để người dùng bấm mở bảng điều khiển chính của thẻ nhanh chóng, đồng thời vẫn hiển thị trong **Tab 2 (Bộ Gom Nút Nổi)** với nút 1 chạm **"Gom vào khay"** (tự lưu qua `includedDefaults` và khôi phục mặc định khi bấm **"Đặt lại loại trừ"**).
- **📐 Nhận Diện & Gom Gọn Thẻ Dọc Bám Mép Mảnh (`14–44px × 36–140px`) ([extensions/ST-SpeedBoost/floating-dock.js](extensions/ST-SpeedBoost/floating-dock.js)):**
  - Mở rộng `classifyFloatingWidget()` nhận thêm các thẻ dọc bám mép màn hình siêu mảnh (ví dụ tab cạnh `18×64px` dạng `#sfn-edge-bar`) vào khay gom mà vẫn chặn sạch chấm nhỏ (`16×16px`), huy hiệu nhỏ (`18×28px`), vạch chia mỏng (`10×80px`) và thanh bên cao (`18×300px`).
  - Tách kiểm tra từ chối cấu trúc (`isStructurallyDenyListed`) khi duyệt khung bọc trong suốt `pointer-events: none` / `0×0` để vẫn tìm và gom được nút nổi ngay cả khi hộp thoại anh em bên trong cùng khung bọc đang mở ô nhập chữ (bản thân hộp thoại và ô nhập vẫn bị chặn tuyệt đối bởi `isDenyListedElement`).
- **🧪 Kiểm Thử Hồi Quy ([tests/v14.4-floating-dock.test.mjs](tests/v14.4-floating-dock.test.mjs), [tests/v14.4-drawer-integration.test.mjs](tests/v14.4-drawer-integration.test.mjs)):**
  - Bổ sung 3 ca kiểm thử cho `#lhlv-fab` mặc định giữ nổi + gom 1 chạm/đặt lại, và thẻ dọc bám mép `18×64px` đặt cạnh hộp thoại chứa `<textarea>` mở sẵn (`41/41 PASS`, `oxlint` + `typecheck` = `0` lỗi).

## [15.3.0] - 2026-12-28 — Tăng Tốc Toàn Diện SillyTavern Gốc Trên Điện Thoại (Android & iPhone LAN): Cache Nén 2–16 MB + TTL 300s, Dàn Tải Mượt 100% Extension/Script, WebP Thumbnail & Tải Lười Avatar Persona

> Bản phát hành tập trung tăng tốc triệt để **giao diện SillyTavern gốc `100%`** trên cả **Android và iPhone qua Wi-Fi LAN** mà không cần tắt các extension hay script bên thứ 3 theo mặc định, đồng thời lược bỏ toàn bộ tầng Lite Companion cũ để giảm mạnh độ phức tạp bảo trì. Giữ nguyên **`0 npm install`**, `PolyForm Strict License 1.0.0`, `SAVE-SAFETY-INVARIANTS.md` (`0` lần ghi `POST /api/settings/save` từ extension, `100%` nguyên bản từng byte prompt & lưu dữ liệu), `extensions/ST-SpeedBoost/index.js` (`628/650` dòng), `modules/patcher.mjs` (`598/600` dòng) và `extensions/ST-SpeedBoost/server-ram-panel.js` (`0` dòng thay đổi).

- **🚀 Cache Tĩnh LAN Nâng Cấp (`2–16 MB` Chỉ Lưu Bản Nén + TTL `300s`) ([templates/st-v8-http-engine.js](templates/st-v8-http-engine.js)):**
  - Nâng `DEFAULT_LAN_STATIC_MAX_AGE` từ `30s` lên **`300s`** (5 phút trên Wi-Fi LAN cho `.js`/`.mjs`/`.css`/`.wasm`/`.svg` dưới `/scripts/` và `/css/`; vẫn tôn trọng biến `ST_LAN_STATIC_MAX_AGE`, giữ `no-cache` trên PC loopback và luôn `no-cache` cho `/`, `/index.html`, `manifest.json`, `asset-manifest`).
  - Bổ sung **LRU cache chỉ lưu bản nén `zstd`/`gzip` (trần `24 MB`)** cho các gói mã/tài nguyên nén được có dung lượng **`2–16 MB`**: kiểm tra `stat` theo `statTtlMs` (`1500 ms`), trả ngay `304` khi khớp `If-None-Match`, đọc tệp một lần và nén bất đồng bộ rồi **loại bỏ ngay buffer chưa nén** (không ghim dữ liệu thô trong RAM), tránh nghẽn CPU nén trực tiếp mỗi lần điện thoại tải các gói extension nhiều MB. Bỏ qua hoàn toàn trên loopback (`127.0.0.1`/`::1`) và tôn trọng công tắc `ST_V8_DISABLE_HTTP_OPT=1`.
- **🖼️ Tải Lười Avatar Persona/Inline & Nén WebP Trong Bộ Nhớ Cho `/thumbnail` Trên Mobile LAN ([extensions/ST-SpeedBoost/chat-viewport.js](extensions/ST-SpeedBoost/chat-viewport.js), [extensions/ST-SpeedBoost/index.js](extensions/ST-SpeedBoost/index.js), [templates/st-v8-settings-engine.js](templates/st-v8-settings-engine.js), [modules/patches/ram-caches-and-tokens-patch.mjs](modules/patches/ram-caches-and-tokens-patch.mjs), [modules/core-patch-specs.mjs](modules/core-patch-specs.mjs), [modules/patch-units.mjs](modules/patch-units.mjs)):**
  - Chuyển và mở rộng `applyCharListLazyImages` sang `chat-viewport.js` (giảm `index.js` xuống `628/650` dòng) để gắn `loading="lazy"` và `decoding="async"` cho thêm `user_avatar_template`, `inline_avatar_template`, `#user_avatar_block` và `#persona_connections_list` (có thể đảo ngược qua `prefs.charListBoost`, `0` ảnh hưởng PC).
  - Bổ sung `maybeEncodeThumbWebp()` tích hợp vào `src/endpoints/thumbnails.js`: bỏ qua hoàn toàn với `0` chi phí trên PC loopback; trên Mobile LAN khi trình duyệt gửi `Accept: image/webp`, ảnh là PNG/JPEG tĩnh `>= 6 KB`, tự chuyển sang WebP bằng `src/jimp.js` sẵn của ST trong LRU giới hạn (`192` mục / `8 MB`, khóa `${path}:${mtimeMs}:${size}`) và chỉ trả WebP kèm `Vary: Accept` nếu nhỏ hơn `< 88%` kích thước gốc. Tuyệt đối không sửa tệp trên đĩa và hỗ trợ tắt bằng `ST_V8_DISABLE_THUMB_WEBP=1`.
- **⚡ Dàn Tải Mượt 100% Extension/Script Thứ 3 & Triệt Tiêu Nghẽn CPU Khởi Động Di Động ([templates/st-v8-ext-loader.js](templates/st-v8-ext-loader.js), [templates/st-v9-iframe-scheduler.js](templates/st-v9-iframe-scheduler.js), [templates/st-v8-settings-client.js](templates/st-v8-settings-client.js), [extensions/ST-SpeedBoost/floating-dock.js](extensions/ST-SpeedBoost/floating-dock.js), [modules/patches/frontend-render-patch.mjs](modules/patches/frontend-render-patch.mjs)):**
  - Đổi chế độ mặc định trên **Điện thoại (Android & iPhone qua Wi-Fi LAN)** sang **Đủ 100% extension & script thứ 3, tự dàn tải mượt** (chia 2 pha tải extension không cắt bớt và dàn hàng đợi `<iframe>` theo ưu tiên thẻ đang mở → nhẹ → nặng có khoảng nghỉ khung hình); giữ các bộ lọc/chặn nặng dưới dạng tùy chọn bật thêm cho máy RAM yếu.
  - Sửa lỗi phát hiện nâng cấp header `X-ST-Mobile-Hydrate` trên `public/script.js` (kể cả tệp CRLF), giới hạn kích thước lấy mẫu Vibrant `<= 32×32` dùng chung 1 canvas có bảo vệ tainting, trì hoãn `primeSettingsBaseline` khi mở trên di động và bỏ gọi `getComputedStyle` thừa trong Floating Dock lúc khởi động.
- **📱 Đồng Nhất Android & iPhone LAN, Gọn Hóa QR LAN & Dọn Sidecar Cũ ([extensions/ST-SpeedBoost/ios-thin-client.js](extensions/ST-SpeedBoost/ios-thin-client.js), [extensions/ST-SpeedBoost/drawer-ui.js](extensions/ST-SpeedBoost/drawer-ui.js), [extensions/ST-SpeedBoost/local-ext-filter.js](extensions/ST-SpeedBoost/local-ext-filter.js), [extensions/ST-SpeedBoost/qr-lan-widget.js](extensions/ST-SpeedBoost/qr-lan-widget.js), [extensions/ST-SpeedBoost/style.css](extensions/ST-SpeedBoost/style.css), [modules/patch-primitives.mjs](modules/patch-primitives.mjs)):**
  - Đảm bảo bảo vệ GPU/DOM mượt, tạm dừng animation khi ẩn tab (`st-page-hidden`) hoặc khung `<iframe>` ngủ đông, ảo hóa khung chat và Display-Proxy WebP hoạt động nhất quán trên cả **Android LAN và iPhone LAN**; cập nhật rõ tiêu đề & hướng dẫn trong **Tab 3 (Di Động & LAN)**.
  - Gỡ bỏ hoàn toàn tầng Lite Companion cũ cùng các route/tệp liên quan, đơn giản hóa popup Mã QR về 1 chế độ trực tiếp vào SillyTavern LAN và tự động sao lưu + dọn sạch tệp sidecar cũ khi nâng cấp.

## [15.2.0] - 2026-12-28 — Siêu Tối Ưu Giao Diện SillyTavern Gốc Trên Điện Thoại LAN (Chặn Script Toàn Cục Nặng, Tự Động Siêu Gọn Extension & Rút Gọn Truyền Tải Không Mất Save)

> Bản phát hành đột phá giúp mở thẳng **giao diện SillyTavern gốc `100%`** (`http://<lan-ip>:8000` — giữ nguyên toàn bộ 9 thanh công cụ, cài đặt, World Info, Persona và mọi bảng giao diện thẻ nhân vật) trên điện thoại iOS/Android qua Wi-Fi LAN mà không bị tràn RAM Safari Jetsam hay đơ khởi động, hoàn toàn không ảnh hưởng PC (`127.0.0.1`) và không mất bất kỳ 1 byte dữ liệu lưu nào. Giữ nguyên **`0 npm install`**, `PolyForm Strict License 1.0.0`, `SAVE-SAFETY-INVARIANTS.md`, `extensions/ST-SpeedBoost/index.js` (`648/650` dòng), `modules/patcher.mjs` (`598/600` dòng) và `extensions/ST-SpeedBoost/server-ram-panel.js` (`0` dòng thay đổi).

- **🛡️ Chặn Tạm Script Toàn Cục (`TH-script--*`) Nặng Chỉ Trên Di Động ([templates/st-v9-iframe-scheduler.js](templates/st-v9-iframe-scheduler.js), [extensions/ST-SpeedBoost/local-ext-filter.js](extensions/ST-SpeedBoost/local-ext-filter.js), [extensions/ST-SpeedBoost/drawer-ui.js](extensions/ST-SpeedBoost/drawer-ui.js)):**
  - Can thiệp ngay trước khi WebKit nạp `srcdoc` của các `<iframe id="TH-script--...">` thuộc danh mục **script toàn cục** dung lượng `>= 150 KB` khi truy cập từ iOS / Mobile LAN — tránh dựng hàng loạt `<iframe>` ngầm và hàng chục nghìn nút DOM trước cả khi mở thẻ.
  - **Bảo vệ tuyệt đối 100% thẻ đang chơi & lõi trạng thái:** không bao giờ chặn `TH-message--*`, không chặn script riêng của thẻ nhân vật / preset, tự fail-closed khi chưa có danh mục toàn cục, và luôn giữ chạy các script lõi MVU/Zod/MagVar (kể cả provider gán `.Mvu =`).
  - Lưu cấu hình 100% trong `localStorage['st_sb_mobile_th_gate_v1']` (0 đụng `settings.json` PC), kèm bảng quản lý trực tiếp ngay trong **Tab 3 (Di Động & LAN)** để xem dung lượng từng script, bấm **`Bật ngay`** tức thì không cần tải lại trang hoặc chặn thêm theo ý muốn.
- **⚡ Tự Động Bật Chế Độ Siêu Gọn Extension (`Auto Mobile Slim`) Trên iOS / Mobile LAN ([templates/st-v8-ext-loader.js](templates/st-v8-ext-loader.js), [extensions/ST-SpeedBoost/local-ext-filter.js](extensions/ST-SpeedBoost/local-ext-filter.js)):**
  - Khi điện thoại mở SillyTavern qua Wi-Fi LAN lần đầu (chưa tự cấu hình tay trong `localStorage`), tự kích hoạt `mobile_slim` ngay từ lúc khởi động để bỏ qua các extension PC ngoài lõi (vẫn giữ nguyên 100% extension tích hợp sẵn, nhóm lõi, mọi `generate_interceptor` và chuỗi phụ thuộc để bảo toàn 100% prompt gửi AI).
  - Không bao giờ tự bật trên PC (`127.0.0.1`/`localhost`) hay Android Termux cục bộ; giữ nút 1 chạm **Khôi phục tất cả trên máy này** để tôn trọng lựa chọn tắt thủ công (`preset: 'off'`).
- **🧬 Rút Gọn Truyền Tải LAN Không Mất Dữ Liệu + Hoàn Nguyên SHA-256 Bắt Buộc ([templates/st-v15-mobile-hydrate.js](templates/st-v15-mobile-hydrate.js), [templates/st-v8-storage-engine.js](templates/st-v8-storage-engine.js), [templates/st-v8-settings-engine.js](templates/st-v8-settings-engine.js), [modules/patches/chats-buffer-server-patch.mjs](modules/patches/chats-buffer-server-patch.mjs), [modules/patches/ram-caches-and-tokens-patch.mjs](modules/patches/ram-caches-and-tokens-patch.mjs), [modules/patches/chats-buffer-client-patch.mjs](modules/patches/chats-buffer-client-patch.mjs), [modules/patches/frontend-render-patch.mjs](modules/patches/frontend-render-patch.mjs)):**
  - Khi nhận header `X-ST-Mobile-Hydrate: 1` từ điện thoại LAN (chưa tắt trong Tab 3 và chưa tắt Thin-Client): chỉ rút gọn trên **đường truyền HTTP** (tuyệt đối không chạm RAM cache dùng chung của PC hay file trên đĩa) đối với siêu dữ liệu phình lớn `>= 256 KB` ở dòng header chat (trừ các trường lõi & `stat_data`), trường nặng `>= 64 KB` ở các tầng chat cũ hơn `15` tầng mới nhất, script đã tắt `>= 16 KB` và cài đặt extension đã tắt `>= 256 KB`.
  - **Hoàn nguyên 100% nguyên bản theo SHA-256 trên cả 5 đường ghi** (`/api/chats/save`, `/api/chats/group/save`, `/api/chats/st-save-stream`, `/api/chats/st-v8-delta`, `/api/settings/save` gồm cả luồng JSON thô `_stRawSettingsJson`, và `/api/settings/st-v8-patch`) bên trong hàng đợi khóa theo tệp trước các lớp bảo vệ toàn vẹn; tự **chặn lưu (HTTP `409`)** ngay nếu file đĩa thiếu, sai mã SHA-256, lồng sâu quá `64` tầng hoặc chứa vật giữ chỗ bị sửa lỗi.
- **📱 Tối Ưu Trải Nghiệm Di Động Mặc Định & Vá Di Trú Theme `/lite` ([extensions/ST-SpeedBoost/ios-thin-client.js](extensions/ST-SpeedBoost/ios-thin-client.js), [extensions/ST-SpeedBoost/floating-dock.js](extensions/ST-SpeedBoost/floating-dock.js), [extensions/ST-SpeedBoost/qr-lan-widget.js](extensions/ST-SpeedBoost/qr-lan-widget.js), [templates/st-lite-companion-ui.mjs](templates/st-lite-companion-ui.mjs)):**
  - Hạ số tin dựng khởi đầu mặc định trên di động từ `16`/`10` xuống **`6` tin (`standard`) / `4` tin (`ultra`)** (vẫn giữ nút nạp thêm tin cũ `#show_more_messages`).
  - Tự động bật **Bộ Gom Nút Nổi (Tay Cầm Mép Phải)** lần đầu khi truy cập từ Mobile LAN (không bật tự động trên PC hay localhost; vẫn tôn trọng nút tắt tay của người dùng).
  - Làm rõ tùy chọn **🌐 ST Gốc (100% Giao Diện • Siêu Tối Ưu Mobile)** trong popup Mã QR, và sửa lỗi di trú `st_lite_theme='dark'` từ `v15.0.0` giúp `/lite` tự nhận đúng chế độ **Theo PC** sau khi nâng cấp (vẫn giữ lựa chọn Sáng thủ công).
- **🧪 Kiểm Chứng Tự Động & Đo A/B Thực Tế Playwright WebKit Mobile (`428×926 @3x`):**
  - Toàn bộ **8/8 cổng** trong [scripts/bench-v15.2-real-st-mobile.mjs](scripts/bench-v15.2-real-st-mobile.mjs) đều PASS: giảm **`92.9%`** dữ liệu truyền tải (`9229.9 KB → 652.0 KB`), chặn `2/2` script toàn cục nặng trong khi giữ sống `100%` MVU + script thẻ + `TH-message--*`, lọc extension `18 → 9`, tự gom `11/11` nút nổi (khôi phục sạch khi tắt), dựng `6` tin với đủ `9/9` thanh công cụ ST gốc ở **`65.3 FPS`** (`0` khung `> 50 ms`), khớp **SHA-256 100%** qua cả 4 đường lưu và chặn sạch **HTTP `409`** khi giả mạo mã băm.

## [15.1.0] - 2026-12-28 — Nâng Cấp `/lite` Giống 95% SillyTavern Mobile, Optimistic UI Phản Hồi Tức Thì & Chiếu Khung Tương Tác Từ PC

> Bản nâng cấp lớn biến giao diện di động **Mobile Lite Companion (`/lite`)** đạt ~95% thẩm mỹ và độ quen thuộc của SillyTavern Mobile (đồng bộ màu chủ đề, màu chữ thoại/in nghiêng/gạch chân, kiểu bong bóng, ảnh nền `#bg1`, CSS riêng của thẻ nhân vật, ảnh đại diện tròn, số tầng `#floor`, nút sao chép mọi tin và `+ Chat mới`), phản hồi tức thì ở khung hình 0 (**Optimistic UI** kèm tự hoàn tác khi lỗi mạng) và hỗ trợ **phản chiếu khung `<iframe>` tương tác chạy trực tiếp trên tab PC** mà điện thoại vẫn giữ **`0` `<iframe>` sống** và cuộn chạm **`66.7 FPS` (`maxFrame = 16 ms`)**. Giữ nguyên **`0 npm install`**, `PolyForm Strict License 1.0.0`, `SAVE-SAFETY-INVARIANTS.md`, `extensions/ST-SpeedBoost/index.js` (`648/650` dòng), `modules/patcher.mjs` (`598/600` dòng), `extensions/ST-SpeedBoost/server-ram-panel.js` (`0` dòng thay đổi) và **`0` route HTTP mới**.

- **🎨 Đồng Bộ Giao Diện SillyTavern PC & Thẻ Nhân Vật Đẹp Như Bản Gốc ([extensions/ST-SpeedBoost/companion-host.js](extensions/ST-SpeedBoost/companion-host.js), [templates/st-lite-companion-ui.mjs](templates/st-lite-companion-ui.mjs)):**
  - **Đồng bộ màu chủ đề & ảnh nền PC tự động:** Trích trực tiếp biến màu `--SmartTheme*` (chữ chính, chữ in nghiêng `em`, chữ hội thoại `q`, chữ gạch chân `u`, màu nền khung AI/người dùng, viền, cỡ chữ, font, chế độ bong bóng `body.bubblechat`) và hình nền `#bg1` (chuyển qua `/img-proxy?w=960`, từ chối SVG, tự kiểm tra tương phản WCAG và trộn sẵn màu viền/bong bóng đặc cho WebKit `@3x` để giữ cuộn mượt `66.7 FPS`). Hỗ trợ đổi nhanh giữa **Theo PC / Sáng / Tối** và tùy chọn **Ảnh nền PC: Gọn (60 FPS) / Đầy màn hình** ngay trong menu `⋯`.
  - **Giữ giao diện thẻ HTML/CSS riêng của thẻ nhân vật (`scopedCss`):** Tự trích và khóa phạm vi `<style>` trong từng tin nhắn theo `.lt-msg[data-mes-id="..."]` (tối đa `8 KB/tin`, `24 KB/lần đồng bộ`), chặn thoát phạm vi (`+`/`~`), `@import`, `backdrop-filter`, `position: fixed/sticky`, đường dẫn `..` (kể cả `%2e%2e`) và lọc lại lần 2 ngay trên trình duyệt di động qua 3 khe `<style nonce="...">` chuẩn CSP.
  - **Bố cục đọc quen thuộc & chặn rò rỉ nút trang chào:** Hiển thị ảnh đại diện tròn mỗi tin nhắn, số tầng `#0`, `#1`…, nút sao chép nhanh trên từng tin nhắn, nút **`+ Chat mới`** trong bảng Đổi Thẻ / Chat, và lọc chặn nút hệ thống/trang chào SillyTavern để không rò rỉ nhầm vào thanh gợi ý chọn cốt truyện.
- **⚡ Optimistic UI Phản Hồi Tức Thì Khung Hình 0 & Tự Hoàn Tác ([templates/st-lite-companion-ui.mjs](templates/st-lite-companion-ui.mjs)):**
  - Gửi tin, Swipe ◀/▶ (chống bấm đúp khi đang xử lý), bấm chip Quick Reply / chọn cốt truyện, Sửa tin cuối và Xóa tin cuối phản hồi ngay lập tức ở khung hình 0 không chờ vòng mạng (chỉ dùng `textContent` an toàn cho tin nháp/sửa).
  - Nếu PC báo lỗi (`cmd_ack` thất bại hoặc `503 HOST_OFFLINE`), tự động hoàn tác sạch trạng thái (khôi phục nguyên văn tin đang gõ vào `#lt_input` và bản nháp `localStorage`, kể cả khi có `snapshot` chen ngang) và báo toast gọn.
- **⊞ Phản Chiếu Khung Tương Tác (`<iframe>`) Từ PC — `0` `<iframe>` Trên Điện Thoại ([extensions/ST-SpeedBoost/companion-host.js](extensions/ST-SpeedBoost/companion-host.js), [templates/st-companion-relay.mjs](templates/st-companion-relay.mjs), [templates/st-lite-companion-ui.mjs](templates/st-lite-companion-ui.mjs)):**
  - Mỗi `<iframe>` bị lược bỏ trên `/lite` nay hiện nút mở bảng chiếu **`#lt_mirror_sheet`**: tab PC trích cây DOM + trạng thái live (`.value`, `.checked`, `.selected`), chuyển `<canvas>` thành ảnh WebP qua `/lite-host-media`, gửi qua sự kiện SSE `mirror_resp` (trần `512 KB`); người dùng bấm nút / gõ chữ (tôn trọng IME tiếng Việt) / đổi tùy chọn trên điện thoại → chạy thật trong `<iframe>` cùng nguồn trên PC và phản chiếu kết quả ngược lại tức thì, kèm kiểm duyệt XSS tầng 2 (chặn `<script>`, `<iframe>`, `<svg>`, `<form>`, `input[type=password|file]`, `on*`, `javascript:`) và báo rõ khi gặp `CROSS_ORIGIN_IFRAME`.
  - Bổ sung nén **`gzip`** bằng `node:zlib` tích hợp sẵn cho `GET /lite` khi trình duyệt hỗ trợ (`Accept-Encoding: gzip`).
- **🧪 Kiểm Chứng Thực Tế 12/12 Cổng Playwright WebKit Mobile (`428×926 @3x`):**
  - Toàn bộ **12/12 cổng** trong [scripts/bench-v15.0-lite-companion.mjs](scripts/bench-v15.0-lite-companion.mjs) đều đạt xanh: gói vỏ `/lite` `68.223 B < 73.728 B`, TTI trung vị **`133.1 ms`** (`< 1000 ms`), **`424`** nút DOM (`< 800`), **`0`** `<iframe>` sống (kể cả khi mở bảng chiếu), **`0`** bộ đếm rảnh, cuộn chạm **`66.7 FPS`** (`maxFrame = 16 ms`, `0` khung `> 50 ms`), **`0`** `backdrop-filter`, **`0`** lỗi XSS (12 vector), tương thích IME tiếng Việt, khớp SHA-256 100% file lưu PC, và cổng `G12` xác nhận đồng bộ màu PC + `#bg1` + CSS thẻ + bấm nút chiếu `Count: 0 -> 1` + `<canvas>` WebP + hoàn tác khi PC ngoại tuyến.

## [15.0.0] - 2026-12-28 — Mobile Lite Companion (`/lite`), Nút Mã QR Điện Thoại 1 Chạm & Giữ Log LagLog Qua F5

> Bản phát hành đột phá giúp điện thoại (iPhone / iPad / Android qua Wi-Fi LAN) điều khiển trực tiếp phiên SillyTavern đang mở trên tab PC thông qua giao diện siêu nhẹ `/lite` (`~52 KB`), giữ nguyên 100% hook extension/EJS/MVU/World Info/lưu JSONL trên PC và nâng cấp mã QR 1 chạm. Giữ nguyên **`0 npm install`**, `PolyForm Strict License 1.0.0`, `SAVE-SAFETY-INVARIANTS.md`, `extensions/ST-SpeedBoost/index.js` (`648/650` dòng), `modules/patcher.mjs` (`598/600` dòng) và `extensions/ST-SpeedBoost/server-ram-panel.js` (`0` dòng thay đổi).

- **📱 PC Tab Gánh Lõi + Mobile Lite Companion (`/lite`, `< 60 KB`) ([templates/st-companion-relay.mjs](templates/st-companion-relay.mjs), [templates/st-lite-companion-ui.mjs](templates/st-lite-companion-ui.mjs), [extensions/ST-SpeedBoost/companion-host.js](extensions/ST-SpeedBoost/companion-host.js), [templates/st-v10-server-plugin.mjs](templates/st-v10-server-plugin.mjs)):**
  - Kiến trúc 3 tầng giữ 100% hook SillyTavern (Prompt Template/EJS, JS-Slash-Runner/MVU, Regex, World Info, lưu JSONL gốc) chạy trên tab PC (cảnh báo `Web Lock` nếu mở nhiều tab, `0` timer chạy ngầm khi tắt), truyền trạng thái & stream theo thời gian thực qua SSE (`/lite-stream`) và hàng đợi lệnh (`/lite-cmd`).
  - Trang `/lite` tự chứa toàn bộ (`53.234 B` < `61.440 B`, `0` yêu cầu ngoài, `0` `<iframe>` sống, `0` `backdrop-filter`, `< 800` nút DOM, cuộn chạm mượt `60 FPS`, `0` timer khi đứng yên): hỗ trợ gõ tiếng Việt IME (`>= 16px`) + tự lưu nháp theo chat, bảng chỉ số MVU HTML thuần có tìm kiếm, thanh Quick Reply / nút chọn cốt truyện, Đổi Thẻ / Đổi Chat, nạp tin cũ phân trang, và Swipe / Tạo lại / Sửa / Xóa tin cuối an toàn (qua `deleteMessage`, giữ nguyên swipe & metadata).
  - Bảo mật 2 tầng (lọc HTML/CSS an toàn trên PC & trong trình duyệt di động, chặn prototype pollution `__proto__`/`constructor`), chuyển ảnh cục bộ qua `/img-proxy` và ảnh `data:image/*` qua `/lite-media`, cách ly đa người dùng theo `userHandle` (`enableUserAccounts`).
- **📲 Nút Mã QR Điện Thoại 1 Chạm & Popup QR 2 Chế Độ ([extensions/ST-SpeedBoost/qr-lan-widget.js](extensions/ST-SpeedBoost/qr-lan-widget.js), [extensions/ST-SpeedBoost/drawer-ui.js](extensions/ST-SpeedBoost/drawer-ui.js), [extensions/ST-SpeedBoost/style.css](extensions/ST-SpeedBoost/style.css)):**
  - Đưa nút **📱 Mã QR Điện Thoại** ra ngay hộp thu gọn `ST-SpeedBoost` (chỉ hiện trên PC `localhost`).
  - Nâng cấp bộ vẽ mã QR lên ISO Version 5–6 (`106 byte`), hỗ trợ quét vào thẳng 1 chạm bằng token ngắn hạn qua URL fragment (`#t=` → đổi cookie `HttpOnly` và xóa `#t=` ngay khi khởi chạy để không lộ vào `access.log`), tùy chọn bật mã PIN 6 số, 1 chạm **Thu hồi mọi thiết bị**, và chuyển nhanh giữa QR **Lite Companion** và **ST Đầy Đủ**.
- **🩺 LagLog Tự Giữ Nguyên Log Qua F5 ([extensions/ST-SpeedBoost/profiler.js](extensions/ST-SpeedBoost/profiler.js), [extensions/ST-SpeedBoost/drawer-ui.js](extensions/ST-SpeedBoost/drawer-ui.js)):**
  - Khi đang bật LagLog / PreSendTracer, log tự lưu vào `localStorage` (`<= 220 KB`, hạn 24 giờ, `0` listener khi tắt) và tự khôi phục nối tiếp sau khi bấm F5; bấm **Ghi lại** để xóa sạch bắt đầu mới.

## [14.5.1] - 2026-12-28 — Sửa Lỗi Nút Nổi Bị Hiện Lại Sau Khi Đóng Bảng Tiện Ích Trên Bộ Gom Nút Nổi

- **Khóa trạng thái thu gọn cho nút nổi đang `parked` & hỗ trợ nút tạm ẩn (`display: none` / `v-if`) khi mở-đóng bảng tiện ích ([extensions/ST-SpeedBoost/floating-dock.js](extensions/ST-SpeedBoost/floating-dock.js), [extensions/ST-SpeedBoost/style.css](extensions/ST-SpeedBoost/style.css)):**
  - **Nguyên nhân:** Một số extension/script bên thứ 3 (cả Light DOM lẫn Open Shadow DOM) tự xóa `style.visibility = ''`, ghi đè toàn bộ `style.cssText`, tạm chuyển `display: none` khi mở bảng rồi bật lại `display: flex` khi đóng bảng, hoặc gỡ/gắn lại nút (`v-if`) bên trong khung bọc đã tạm giãn chiều cao lúc bảng đang mở — khiến nút nổi bung ngược ra màn hình cho tới khi người dùng mở rồi đóng lại khay Dock.
  - **Cách sửa:**
    - Bổ sung quy tắc CSS `[data-st-dock="parked"] { visibility: hidden !important; pointer-events: none !important; }` để khóa tức thì nút Light DOM ở khung hình 0.
    - Mở rộng bộ quan sát `MutationObserver` duy nhất theo dõi thuộc tính `style` / `hidden` / `class` trên chính các nút đang thu gọn (`<= 32` nút lá, `0` quét `subtree`, ngắt hoàn toàn khi tắt Dock): ngay khi tiện ích bên thứ 3 ghi đè style lúc đóng bảng, bộ canh cập nhật vị trí/style mới vào `StyleSnapshot` (bảo toàn 100% khôi phục khi tắt Dock) và khóa lại `visibility: hidden !important; pointer-events: none !important` ngay trước khung vẽ (kể cả bên trong Open Shadow DOM).
    - Bổ sung tập theo dõi tạm ẩn `dormantParkedEls` và bộ nhớ khung bọc `knownWidgetWrappers`: không đánh rơi nút khi tiện ích tạm ẩn bằng `display: none` / `hidden` hoặc tạm gỡ-gắn lại trong lúc bảng điều khiển mở; tự gom lại ngay lập tức khi bảng đóng.
- **Kiểm chứng:** `npm run version:check` (`11/11` tệp khớp `14.5.1`), `npm run typecheck` (`0` lỗi), `oxlint` (`0` lỗi, `0` cảnh báo mới), bổ sung test hồi quy `V14.5.1` phủ cả 3 kịch bản (`545/545` test PASS), và kiểm chứng 3 nhân trình duyệt thật (`scripts/bench-v14.4-control-center-dock.mjs --require-webkit`: Chromium Desktop `13/13`, Chromium Mobile `14/14`, Playwright WebKit Mobile `14/14`).

## [14.5.0] - 2026-12-28 — Quét Open Shadow DOM & Khung Bọc Sâu Cho Bộ Gom Nút Nổi, Sửa Lỗi Di Chuột Mất Thú Cưng & Studio Tùy Chỉnh Giao Diện / Màu Viền Kèm Xem Trước

> Bản phát hành nâng cấp toàn diện khả năng tương thích của **Bộ Gom Nút Nổi** với các tiện ích dựng bằng Open Shadow DOM, khung bọc Vue/React lồng sâu và thú cưng màn hình động; đồng thời bổ sung **Studio Tùy Chỉnh Giao Diện & Màu Viền Nút Thu Gọn** với 8 bảng màu (7 nền tối + 1 nền sáng), 4 phong cách hình khối, 4 kiểu viền nút thu gọn và khung xem trước trực tiếp ngay trong Trung Tâm Điều Khiển. Giữ nguyên **`0 npm install`**, `PolyForm Strict License 1.0.0`, `100%` từng byte prompt gửi AI, `SAVE-SAFETY-INVARIANTS.md` (`0` lần ghi `settings.json`), `index.js` (`648/650` dòng) và `modules/patcher.mjs` (`598/600` dòng).

- **Bộ Gom Nút Nổi — Quét Xuyên Open Shadow DOM & Khung Bọc Lồng Sâu ([extensions/ST-SpeedBoost/floating-dock.js](extensions/ST-SpeedBoost/floating-dock.js)):**
  - Mở rộng bộ quét theo chiều rộng (tối đa 3 tầng khung bọc diện tích `0` như `width <= 1 || height <= 1` hoặc `pointer-events: none`) và **đi xuyên vào Open Shadow DOM (`el.shadowRoot`)**, gom được cả các nút `position: fixed` lẫn nút `position: absolute` bám trong Shadow Host `position: fixed`.
  - Tự động nâng tạm `z-index` lên `9997` cho Shadow Host có `z-index < 9997` (hoặc `position: fixed; z-index: auto`) khi khay Dock đang mở để nút không bị chìm sau khay, và khôi phục nguyên trạng `z-index` gốc khi đóng/tắt Dock.
  - Dùng `event.composedPath()` (có fallback an toàn) để bấm nút bên trong Shadow DOM vẫn tự thu gọn khay và phát hiện bung popup chính xác; chặn `role="status"` / `role="alert"` để không gom nhầm bong bóng thông báo.
- **Sửa Lỗi Di Chuột Mất Nút/Thú Cưng Động Trong Khay Dock & Mặc Định Giữ Nổi `.acu-desk-pet` ([extensions/ST-SpeedBoost/floating-dock.js](extensions/ST-SpeedBoost/floating-dock.js), [extensions/ST-SpeedBoost/drawer-ui.js](extensions/ST-SpeedBoost/drawer-ui.js)):**
  - Tận dụng `MutationObserver` duy nhất (chỉ theo dõi thuộc tính `style` của `1–12` nút đang chiếu **khi khay Dock đang mở**, tắt ngay khi đóng để `0` tốn CPU nền): khi tiện ích reactive (Vue/React) ghi đè inline `transform: translate3d(...)` lúc di chuột, bộ canh ghi nhận trạng thái mới vào bản sao lưu và khóa lại `scale(...) !important` trước khung vẽ — chấm dứt hoàn toàn hiện tượng nút văng khỏi màn hình khi hover.
  - Bổ sung quy tắc loại trừ mặc định `DEFAULT_EXCLUDED_RULES = ['.acu-desk-pet']` kèm `includedDefaults` trong `localStorage['st_sb_floating_dock_v1']`: thú cưng màn hình được giữ nổi mặc định nhưng hiện rõ nhãn **`Mặc định giữ nổi`** + nút **`Gom vào khay`** 1 chạm trong Tab 2 nếu người dùng muốn gom vào.
- **Studio Tùy Chỉnh Giao Diện Trung Tâm & Màu Viền Nút Thu Gọn Kèm Xem Trước Trực Tiếp ([extensions/ST-SpeedBoost/theme-studio.js](extensions/ST-SpeedBoost/theme-studio.js), [extensions/ST-SpeedBoost/control-center.js](extensions/ST-SpeedBoost/control-center.js), [extensions/ST-SpeedBoost/style.css](extensions/ST-SpeedBoost/style.css), [modules/st-workspace.mjs](modules/st-workspace.mjs)):**
  - **Khung Xem Trước Trực Tiếp:** hiển thị đồng thời mẫu Trung Tâm thu nhỏ và cả 2 dạng nút thu gọn (Nút tròn FAB & Tay cầm mép), cập nhật tức thì trên cả bản xem trước lẫn Trung Tâm và nút thu gọn thật; thêm nút tắt **`Giao diện`** ngay trên thanh tiêu đề Trung Tâm.
  - **8 bảng màu độc bản** (`Xanh Điện Quang`, `Ngọc Lục Bảo`, `Hổ Phách Rèn`, `Tím Tinh Vân`, `Hồng Anh Đào`, `Đỏ Hỏa Diệm`, `Tối Giản Graphite`, `Sáng Thanh Lịch`), **4 phong cách giao diện** (`Buồng Lái`, `Góc Cạnh Pro`, `Bo Tròn Mềm`, `Phẳng Tối Giản`), cùng **màu nhấn Trung Tâm tùy chọn**.
  - **Tùy chỉnh riêng nút thu gọn:** chọn đồng bộ hoặc màu viền riêng (`10` ô màu nhanh + bộ chọn mã màu tự do `<input type="color">` tự tính chữ tương phản WCAG cho chấm số), **4 kiểu viền** (`Viền Sắc Nét`, `Phát Sáng Neon`, `Phủ Màu Nổi`, `Tàng Hình Nhẹ`), **4 độ dày viền** (`1px`, `1.5px`, `2px`, `2.5px`) và nút `Đặt lại mặc định`. Lưu 100% cục bộ trong `localStorage['st_sb_ui_theme_v1']`, `0` ghi `<html>` inline style, `0` `backdrop-filter`, `0` `:has(`.
- **Kiểm chứng:** `npm run version:check` khớp `11/11` tệp `14.5.0`, `npm run typecheck` (`0` lỗi), `oxlint` (`0` lỗi, `0` cảnh báo mới), `544/544` test tự động PASS (bổ sung [tests/v14.4-theme-studio.test.mjs](tests/v14.4-theme-studio.test.mjs) và test hồi quy Shadow DOM / hover guard / default exclusion), và kiểm chứng 3 nhân trình duyệt thật (`scripts/bench-v14.4-control-center-dock.mjs --require-webkit`: Chromium Desktop `13/13`, Chromium Mobile `14/14`, Playwright WebKit Mobile `14/14`).

## [14.4.1] - 2026-12-27 — Sửa Lỗi Mất Thẻ PNG Siêu Nặng (`tEXt` > 32 MB) & Kẹt Cache Bản Cập Nhật Trên Fetch Shield / CDN Cache

- **Bỏ giới hạn cứng `MAX_TEXT_CHUNK_BYTES = 32 MB` ở bộ đọc PNG dạng luồng ([templates/st-character-card-parser.js](templates/st-character-card-parser.js), [templates/st-card-worker.js](templates/st-card-worker.js)):**
  - **Nguyên nhân:** Với các thẻ nhân vật dung lượng lớn (đặc biệt thẻ remote sau khi bấm cập nhật nóng có kèm ảnh/script/worldbook nhúng làm mỗi chunk `tEXt` `chara` và `ccv3` vượt `32 MB`), đường đọc streaming (`fileSize >= 4 MB`) trước đây bỏ qua cả hai chunk khiến `parse()` báo lỗi `No PNG metadata.` và danh sách thẻ `/api/characters/all` không hiển thị thẻ sau khi tải lại trang (**dữ liệu thẻ gốc trên ổ cứng không hề bị xóa**).
  - **Cách sửa:** Xác minh toàn bộ CRC32 từng chunk qua bộ đệm `256 KB`, chỉ ghi nhận vị trí (`dataStart`, `length`, `nulIdx`) của chunk `ccv3`/`chara`, rồi sau khi qua `IEND` mới cấp phát đúng **1 bộ đệm duy nhất** cho chunk thắng cuộc (`ccv3` ưu tiên hơn `chara`). Vừa đọc trọn thẻ PNG `> 32 MB` (hợp lệ theo `crcEnd <= fileSize`), vừa giữ kiểm tra `0x00` và CRC32 đầy đủ, đồng thời giảm khoảng ~50% đỉnh RAM cấp phát khi đọc thẻ có cả `chara` và `ccv3`.
- **Sửa lỗi kẹt bản cập nhật cũ trên Fetch Shield & CDN Cache ([templates/st-v9-fetch-shield.js](templates/st-v9-fetch-shield.js), [templates/st-v9-cdn-cache.js](templates/st-v9-cdn-cache.js), [templates/st-v10-server-plugin.mjs](templates/st-v10-server-plugin.mjs)):**
  - **Nguyên nhân:** Yêu cầu kiểm tra cập nhật từ script thẻ remote gắn tham số phá cache (`?t=...`, `?_=`...) hoặc `{ cache: 'no-store' }` vẫn bị chuyển qua proxy `/ext-cache`, mất cờ `no-store` và bị đóng dấu `Cache-Control: public, max-age=86400` cùng chế độ `stale-while-revalidate` 24 giờ — khiến trình duyệt trả lặp bản `channels.json` / `manifest.json` cũ trong 1–2 ngày.
  - **Cách sửa:** Bổ sung `shouldBypassCdnProxy()` để đi thẳng ra mạng gốc (giữ nguyên query & `cache`) khi có `cache: 'no-store' | 'no-cache' | 'reload'`, header `Cache-Control`/`Pragma` chống cache hoặc tham số phá cache; bổ sung `isMutableCdnUrl()` chuyển sang **Network-First** (RAM ngắn `30s`, chỉ fallback đĩa khi mạng lỗi) và trả **`Cache-Control: no-store`** cho các tệp manifest/channels/release và nhánh GitHub/jsDelivr đang trượt (trong khi vẫn giữ cache 24 giờ cho HuggingFace, npm và tag/SHA cố định).
- **Kiểm thử hồi quy (`tests/v13-render-guard-and-png-stream.test.mjs`, `tests/frontend-sidecars.test.mjs`):** Bổ sung bài test `A2 regression (v14.4.1)` cho thẻ PNG `> 64 MB` (`chara` & `ccv3` đều `> 32 MB`) và `P195 [v14.4.1 Fetch Shield & Mutable CDN Cache Freshness]`.

## [14.4.0] - 2026-12-27 — Bộ Gom Nút Nổi Tiện Ích & Trung Tâm Điều Khiển ST-LagFix

> Bản phát hành tập trung giải phóng khung đọc trên điện thoại và PC nhiều extension với **Bộ Gom Nút Nổi Tiện Ích (Hardened Zero-Reparenting v2)** và tổ chức lại toàn bộ bảng `⚡ ST-SpeedBoost` thành **Trung Tâm Điều Khiển ST-LagFix (Dark Telemetry Cockpit 6 Tab)** kèm ngăn Extensions thu gọn 3 nút nhanh. Giữ nguyên **`0 npm install`**, giấy phép `PolyForm Strict License 1.0.0`, **`100%` từng byte prompt gửi AI**, `SAVE-SAFETY-INVARIANTS.md`, `extensions/ST-SpeedBoost/index.js` (`648/650` dòng), `modules/patcher.mjs` (`598/600` dòng) và `extensions/ST-SpeedBoost/server-ram-panel.js` (`0` dòng thay đổi).

- **Bộ Gom Nút Nổi Tiện Ích — Hardened Zero-Reparenting v2 ([extensions/ST-SpeedBoost/floating-dock.js](extensions/ST-SpeedBoost/floating-dock.js), [modules/st-workspace.mjs](modules/st-workspace.mjs)):**
  - **Không nhân bản, không chuyển cha DOM (`Zero-Reparenting`):** Giữ nguyên 100% phần tử nút nổi bên thứ 3 tại vị trí cây DOM gốc để bảo toàn toàn bộ listener sự kiện, closure và trạng thái framework; lưu `StyleSnapshot` (11 thuộc tính nội tuyến kèm mức `!important`) trong `WeakMap` để khôi phục nguyên trạng 100% khi tắt hoặc loại trừ.
  - **Quét an toàn 2 pha & bộ lọc Containing Block:** Tách pha đọc `getComputedStyle`/`getBoundingClientRect` trước khi ghi style; bỏ qua node nằm trong cha có `transform`/`filter`/`perspective`/`contain`/`will-change`, bảo vệ cứng khung lõi SillyTavern (`#top-bar`, `#sheld`, `#chat`, `#send_form`, `#qr--bar`, popup/drawer/dialog, ô nhập liệu) và các thành phần `ST-SpeedBoost`.
  - **Trình chiếu 2 vùng & tự nhả popup tại chỗ:** Hỗ trợ kiểu **Tay Cầm Mép** (mặc định bên phải trên di động khi bật lần đầu, kéo dọc mượt bằng `translate3d` kẹp `[12%, 82%]`, kèm thanh trượt + nút `Lên`/`Xuống` trong Tab Nút Nổi) và **Nút Tròn FAB** (mặc định trên PC); phân trang cố định `<= 12` widget mỗi trang (0 thanh cuộn lồng trên iOS Safari), tự thu gọn khay sau khi bấm (hoặc giữ mở nếu bật tùy chọn), và tự nhả khôi phục tức thì nếu widget bung menu tại chỗ `> 120 px`.
  - **Danh sách loại trừ chọn nhanh & nhập tay (`#id` / `.class` / từ khóa):** Hiển thị các nút nổi đang phát hiện kèm nút gạt **Loại trừ (giữ nổi bên ngoài)**, ô nhập tay `#id`/`.class`/từ khóa (hỗ trợ cả nút tải trễ qua `MutationObserver` siêu nhẹ), thẻ gắn loại trừ xóa từng mục và **loại trừ lẫn nhau** với công tắc ẩn toàn bộ cũ `#st_sb_hide_floating_widgets` (lưu 100% trong `localStorage['st_sb_floating_dock_v1']`, `0` lần ghi `settings.json`).
- **Trung Tâm Điều Khiển ST-LagFix — Dark Telemetry Cockpit 6 Tab & Ngăn Thu Gọn ([extensions/ST-SpeedBoost/control-center.js](extensions/ST-SpeedBoost/control-center.js), [extensions/ST-SpeedBoost/drawer-ui.js](extensions/ST-SpeedBoost/drawer-ui.js), [extensions/ST-SpeedBoost/style.css](extensions/ST-SpeedBoost/style.css)):**
  - **Ngăn `#st_speedboost_drawer` thu gọn siêu nhẹ:** Khi mở trong tab Extensions chỉ hiện tóm tắt chế độ + điểm sức khỏe, banner gợi ý 1 chạm trên di động khi có `>= 3` nút nổi, **đúng 3 nút bật/tắt nhanh** đồng bộ 2 chiều (**Bộ Gom Nút Nổi**, **Chế Độ Siêu Nhẹ Di Động / LAN**, **Đứng Chữ Khi Streaming**) và nút mở Trung Tâm Điều Khiển — **không** kích hoạt quét Server RAM / Worldbook / danh mục extension khi chỉ mở ngăn Extensions.
  - **6 Tab đầy đủ & kích hoạt lười:** Phân bổ toàn bộ ID `#st_sb_*` hiện có vào 6 Tab (**Tổng Quan**, **Nút Nổi**, **Di Động & LAN**, **Mượt & Hiển Thị**, **RAM & Cache**, **Nâng Cao & Log**), chuyển tự động giữa Modal PC (`<= 960 px`) và Full-Sheet Mobile (`<= 768 px`, vùng chạm `>= 44 px`, `safe-area`, `100dvh`/`--st-vv-height`), hỗ trợ đầy đủ ARIA `tablist`/bàn phím (`ArrowLeft`/`ArrowRight`/`Home`/`End`/`Escape`), focus trap và tự đóng modal khi bấm nhảy từ kết quả tìm kiếm Worldbook FTS5 (`#st_sb_wi_fts_res`).
  - **Kỷ luật thẩm mỹ & GPU:** Bảng màu buồng lái tối (`#0b111c` / `#38bdf8` Electric Volt), giữ `0` `backdrop-filter: blur`, `0` `transition: all`, `0` `html[style*=...]`, `0` bộ chọn `:has(` mới và `0` biến toàn cục `__ST_*__` mới.
- **Sửa Lỗi Tự Quy Kết LoAF & Cache Điểm Sức Khỏe 24 Giờ ([extensions/ST-SpeedBoost/browser-doctor.js](extensions/ST-SpeedBoost/browser-doctor.js)):**
  - Nhường 1 khung hình trước khi gắn `PerformanceObserver` (`long-animation-frame`) trong `measureLivePerformance()` và bỏ qua tự quy kết invoker `#st_sb_full_diag_btn`, chấm dứt cảnh báo giả gắn nhầm `ST-SpeedBoost/drawer-ui.js`.
  - Lưu cục bộ điểm sức khỏe gần nhất vào `localStorage['st_sb_last_diag_score_v1']` (hạn `24 giờ`, hiển thị trực tiếp trên ngăn thu gọn và header Trung Tâm Điều Khiển).
- **Kiểm Chứng Tự Động Qua Trình Duyệt & Toàn Bộ Bộ Kiểm Thử ([scripts/bench-v14.4-control-center-dock.mjs](scripts/bench-v14.4-control-center-dock.mjs), `tests/v14.4-*.test.mjs`):**
  - Kiểm chứng thực tế qua `scripts/bench-v14.4-control-center-dock.mjs` đạt **`100%`** trên cả 3 môi trường: **Chromium Desktop (`13/13`)**, **Chromium Mobile (`14/14`)** và **Playwright WebKit Mobile (`14/14`)** (6 dạng nút nổi giữ nguyên sự kiện & khôi phục 100%, `0` khung LoAF `>= 50 ms` khi kéo tay cầm, mở Trung Tâm `< 30 ms`, `0` tràn ngang ở `390 px`, vùng chạm `>= 44 px`, `0` lần ghi `POST /api/settings/save`, `0` tự quy kết LoAF).

## [14.3.1] - 2026-12-26 — Tắt QuickEdit CMD Windows, Tương Thích Streaming Làm Đẹp Hội Thoại & Mở Thẻ Từ Recent Chats Nạp Đủ Tavern Helper

- **Tự động tắt QuickEdit trên cửa sổ CMD/PowerShell Windows (chống treo khi bấm chuột):** gắn lệnh Win32 P/Invoke thuần bộ nhớ (không tạo file tạm, không chạy `csc.exe`, có `PreserveSig`, hỗ trợ tắt bằng `ST_LAGFIX_KEEP_QUICKEDIT=1`) vào `Start-Fast-Node.bat`, `Start-Bun.bat`, `Update-ST-Safe.bat`, `Chay-ST-Optimizer.bat` và `Chay-San-Bug.bat`; bổ sung kiểm tra độ mới launcher Windows trong `modules/patches/config-and-settings.mjs` & `modules/core-patch-inspector.mjs` để tự nâng cấp file `.bat` khi bấm Áp Dụng lại (không ảnh hưởng Linux/macOS/Android; giữ nguyên quy ước bảo mật không gọi PowerShell trong `templates/st-v10-server-plugin.mjs`).
- **Tương thích mượt khi AI đang streaming cùng các extension làm đẹp khung hội thoại (như Visual Novel Dialogue Beautifier):** bổ sung `detectExternalStreamingDomRewrite()` trong `templates/st-v8-stream-renderer.js` tự nhận diện khi `.mes_text` bị biến đổi sang khối hội thoại ngoài (`.vn-block` / `data-vn-processed` hoặc node ngoài tách `st.tailEl`) để chuyển sang xả đồng bộ `external_compat_sync` trước khung vẽ và bật cờ `__ST_STREAM_EXTERNAL_DOM_COMPAT__`; `extensions/ST-SpeedBoost/observer-coalescer.js` tự nhả `MutationObserver` khi đang streaming có bộ làm đẹp ngoài (vẫn gom bình thường khi cuộn trang hoặc khi không dùng bộ làm đẹp hội thoại ngoài), chấm dứt hiện tượng giật thu-giãn liên tục lúc đang streaming.
- **Sửa lỗi mới khởi động SillyTavern vào thẻ từ `Recent Chats` trên màn hình chính không nạp công cụ Tavern Helper:** cập nhật `templates/st-v8-event-lanes.js` nhận diện `openWelcomeScreen` (kể cả `.bind(...)` / bọc hàm) để chạy xong toàn bộ listener lõi/extension của `APP_READY` (`JS-Slash-Runner`, `quick-reply`, ...) và ghi nhận `autoFireLastArgs` trước khi `openWelcomeScreen` dựng danh sách `Recent Chats`; trên `CHAT_CHANGED` cũng đẩy `openWelcomeScreen` xuống cuối `lane0` trước `lane1` (0 bản vá mới vào file lõi ST).
- **Kiểm chứng:** `npm run version:check` khớp 11/11 tệp `14.3.1`, `0` lỗi `oxlint` & `typecheck`, bổ sung 3 bộ test hồi quy (`v14-3-1-quickedit-guard.test.mjs`, `v14-3-1-streaming-beautifier-compat.test.mjs`, `v14-3-1-recent-chats-app-ready.test.mjs`), toàn bộ bộ test xanh (`506/506`). Ghi chú trung thực: kiểm thử thực địa trên phiên bản trình duyệt kèm các extension bên thứ 3 cụ thể cần người dùng xác nhận lại sau khi cập nhật.

## [14.3.0] - 2026-12-26 — Hỗ Trợ Toàn Diện Wi-Fi LAN Cho Android (Máy Khách Đa Trình Duyệt & Máy Chủ Termux)

> Bản phát hành hoàn thiện trải nghiệm **Wi-Fi LAN & USB Tethering trên cả hai chiều cho Android**: (1) máy điện thoại/tablet Android chơi SillyTavern từ máy chủ PC qua Chrome, Edge, Samsung Internet, Firefox Android hoặc WebView không còn rơi về `Thin-Client = 'off'`, được bảo vệ bàn phím ảo + tự cứu nháp `pagehide` và tải chat/WASM nén mượt trên HTTP LAN; (2) cải thiện xếp hạng card mạng & tường lửa đa card cho `USB Tethering` / `Windows Mobile Hotspot`; và (3) hỗ trợ **Android 11+ (Termux)** làm máy chủ phát LAN + mã QR an toàn. Giữ nguyên **`0 npm install`**, giấy phép `PolyForm Strict License 1.0.0`, **`100%` từng byte prompt gửi AI**, `SAVE-SAFETY-INVARIANTS.md`, và hành vi ổn định của **PC Desktop (`127.0.0.1`)** cùng **iOS / iPadOS**.

- **Trụ 1 — Mobile Thin-Client Chuẩn Cho Mọi Trình Duyệt Android & Bảo Vệ Bàn Phím / Bản Nháp (`V14.3-1`, `V14.3-3`, [extensions/ST-SpeedBoost/ios-thin-client.js](extensions/ST-SpeedBoost/ios-thin-client.js), [extensions/ST-SpeedBoost/runtime-guards.js](extensions/ST-SpeedBoost/runtime-guards.js), [extensions/ST-SpeedBoost/style.css](extensions/ST-SpeedBoost/style.css), [templates/st-v8-media-lru.js](templates/st-v8-media-lru.js), [extensions/ST-SpeedBoost/drawer-ui.js](extensions/ST-SpeedBoost/drawer-ui.js), [extensions/ST-SpeedBoost/diagnostics-telemetry.js](extensions/ST-SpeedBoost/diagnostics-telemetry.js)):**
  - Mở rộng `detectClientProfile()` với `isAndroidTablet` (`minScreenDim >= 600`) và `isAndroidPhone`: tự bật nấc **`Standard`** khi thiết bị Android `4–8 GB` (hoặc tablet Android) truy cập qua Wi-Fi LAN (`isAndroid && isLan`), và tự bật nấc **`Ultra`** cho Android `<= 3 GB` hoặc điện thoại Firefox Android / WebView thiếu `navigator.deviceMemory` có màn hình gọn (`minScreenDim <= 375` hoặc `dpr <= 2`); Android `>= 4 GB` chạy cục bộ trên Termux (`127.0.0.1`, `!isLan`) giữ `tier === 'off'`, iPad giữ `'standard'` (tuyệt đối không vào `'ultra'`), PC Desktop giữ nguyên `'off'`.
  - Gắn theo dõi `visualViewport` (`--st-vv-height`, áp dụng qua `html.st-mobile-lite` và `html.st-ios-jetsam-guard`) và tự cứu nháp `#send_textarea` + vị trí cuộn qua `pagehide` / `visibilitychange` cho mọi thiết bị di động (bao gồm Android chạy cục bộ trên Termux `127.0.0.1`), đồng thời bổ sung `isMobileKeyboardOpen()` miễn trừ `installRootScrollLockGuard()` (`st-root-scroll-clip` và ép `scrollTop = 0`) khi đang mở bàn phím ảo hoặc focus ô nhập trên di động.
  - Đảm bảo `MediaBlobLru` hạ kích thước ảnh Base64 tĩnh đồng nhất cho cả `Standard` (`1024 px`) và `Ultra` (`768 px`) trên Android LAN, chuẩn hóa nhãn giao diện trung lập di động trong `drawer-ui.js` (giữ nguyên ID `#st_sb_ios_thin_mode` và khóa `localStorage`), và cập nhật `diagnostics-telemetry.js` (`detectAndroidBrowserLabel`) để nhận diện đúng Chrome, Firefox Android, Samsung Internet, Edge và WebView.
- **Trụ 2 — Nâng Cấp Truyền Tải HTTP LAN & Gợi Ý HTTPS-First (`V14.3-2`, `V14.3-3`, [templates/st-v8-http-engine.js](templates/st-v8-http-engine.js), [templates/st-v8-storage-engine.js](templates/st-v8-storage-engine.js), [extensions/ST-SpeedBoost/qr-lan-widget.js](extensions/ST-SpeedBoost/qr-lan-widget.js), [public/js/lan-panel.mjs](public/js/lan-panel.mjs)):**
  - Thêm `.wasm: 'application/wasm'` vào `MIME_MAP` của `registerV8HttpOptimizer()` (phục vụ `/scripts/st-lagfix-core.wasm?v=...` qua LAN với `Cache-Control: public, max-age=86400`, weak `ETag` và nén `zstd`/`gzip`; loopback giữ `no-cache`, `/asset-manifest` và `*/manifest.json` giữ `no-cache`).
  - Bổ sung `acceptsGzipEncoding()` và nhánh nén **`gzip` level 1** (`Content-Encoding: gzip`, `Vary: Accept-Encoding`) dự phòng trong `streamNdjsonChatResponse()` cho trình duyệt Android cũ không gửi `zstd`, giữ nguyên 100% SHA-256 từng byte `.jsonl` và tôn trọng `ST_LAGFIX_DISABLE_LAN_ZSTD=1` / loopback.
  - Thêm ghi chú ngắn nhắc lỗi trình duyệt Chrome Android tự đổi `http://` sang `https://` ("HTTPS-First") ngay dưới hộp QR ở cả `qr-lan-widget.js` lẫn `lan-panel.mjs`.
- **Trụ 3 — Chấm Điểm Chuẩn USB Tethering / Hotspot & Kiểm Tra Firewall Đa Card Mạng (`V14.3-4`, [modules/lan-helper.mjs](modules/lan-helper.mjs), [templates/st-v10-server-plugin.mjs](templates/st-v10-server-plugin.mjs), [public/js/lan-panel.mjs](public/js/lan-panel.mjs)):**
  - Đồng bộ hóa bộ phân loại & chấm điểm card mạng: `Windows Mobile Hotspot` (`Local Area Connection* N` / `192.168.137.1`) nhận điểm `92` + tag `Điểm phát Wi-Fi` để không bao giờ vượt mặt Wi-Fi nhà (`108`) hoặc Ethernet (`110`), `USB Tethering` (`Remote NDIS` / `192.168.42.x`) nhận điểm `102` + tag `USB Tethering`, và điểm phát từ điện thoại (`192.168.43.x` / `172.20.10.x`) gắn tag `Điểm phát di động`.
  - Nâng cấp `buildReadOnlyFirewallInspectPs()` kiểm tra đồng thời nhiều profile mạng có kết nối `Internet` / `LocalNetwork` và trả thêm `publicInterfaces` (giữ nguyên `networkCategory` / `networkName`), giúp cảnh báo ngay trong UI khi card `USB Tethering` hoặc `Hotspot` đang ở hồ sơ `Public`.
- **Trụ 4 — Hỗ Trợ Android (Termux) Làm Máy Chủ Phát Wi-Fi LAN & Mã QR (`V14.3-5`, [modules/lan-helper.mjs](modules/lan-helper.mjs), [modules/optimizer-controller.mjs](modules/optimizer-controller.mjs), [templates/st-v10-server-plugin.mjs](templates/st-v10-server-plugin.mjs), [public/index.html](public/index.html), [public/css/optimizer.css](public/css/optimizer.css), [public/js/lan-panel.mjs](public/js/lan-panel.mjs), [types/contracts.d.ts](types/contracts.d.ts)):**
  - Bổ sung `detectAndroidLanFallbackInterfaces()` (chỉ chạy khi `os.networkInterfaces()` rỗng hoặc lỗi trên Android/Termux, dùng `execFileSync` mảng tham số cố định không qua shell, timeout `<= 1000 ms`): thử lần lượt `ip route get 1.1.1.1` → `ip -4 -o addr show` → `termux-wifi-connectioninfo`, gắn `detectionSource: 'os' | 'termux-fallback' | 'none'`.
  - Bổ sung ô nhập tay địa chỉ IPv4 LAN (`validateManualLanIpv4()`, chặn loopback/wildcard/link-local/multicast/ký tự điều khiển, tự suy dải `/24` và vẽ QR SVG tức thì); khóa `#btnLanEnable` và chặn ở `applyLanSetup()` khi `listen: true` + `whitelistMode: true` nhưng `whitelist` cuối cùng vẫn chỉ chứa loopback (tránh lỗi `403 Forbidden`).
  - Truyền `isAndroid` qua `registerLanRoutes()` và xuất `hostPlatform` trong `/api/plugins/st-lagfix-server/lan-info` để giao diện Optimizer và hộp QR trong SillyTavern ẩn khung Windows Firewall trên máy chủ Android/POSIX, tránh hiện nhầm lệnh `ufw`/`firewalld` trong Termux `proot` và nhắc giữ `termux-wake-lock`.
- **Kiểm Chứng A/B Tự Động Qua CDP & Toàn Bộ Bộ Kiểm Thử (`V14.3-6`, `V14.3-7`, [scripts/bench-v14.3-android-lan.mjs](scripts/bench-v14.3-android-lan.mjs), [docs/V14.3_ANDROID_LAN_DESIGN.md](docs/V14.3_ANDROID_LAN_DESIGN.md), `tests/v14.3-*.test.mjs`):**
  - Đo 5 lượt luân phiên `v14.2.0` (Nhánh A) vs `v14.3.0` (Nhánh B) qua Chrome CDP (`127.0.0.1:0`, Node.js `v26.14.0`, `AB_GATE_PASS=true`):
    - **Android `4 GB` Chrome LAN (`412×915 @2.625x`, `deviceMemory=4`, `4×` CPU throttle):** tự bật **`standard`** (`trunc=16`), gói `/api/characters/all` (120 thẻ) giảm **`97,86%`** (`3.243,4 KB → 69,4 KB`), `decodedImgMB` giảm **`69,02%`** (`45,87 MB → 14,21 MB`), `<iframe>` sống trong `#chat` giảm **`60,0%`** (`5 → 2`, giữ `2/2` `TH-script--*` ngoài `#chat`), nút DOM giảm **`77,65%`** (`4.318 → 965`), lỗi kéo ép bàn phím ảo `3/3 → 0/3`, khôi phục nháp `pagehide` đạt **`100%` (`5/5`)**.
    - **Firefox Android RAM thấp LAN (`360×740 @2x`, `deviceMemory=undefined`, `performance.memory=undefined`, `Accept-Encoding: gzip, deflate`, `6×` CPU throttle):** tự bật **`ultra`** (`trunc=10`), `/api/characters/all` giảm **`97,86%`** (`3.243,4 KB → 69,4 KB`), `decodedImgMB` giảm **`87,15%`** (`44,11 MB → 5,67 MB`), `<iframe>` sống giảm **`80,0%`** (`5 → 1`), nút DOM giảm **`84,14%`** (`4.318 → 685`), luồng chat NDJSON `gzip` giảm **`95,06%`** (`57,8 KB → 2,9 KB`), `.wasm` LAN nén `gzip` + `max-age=86400` giảm **`58,41%`** (`43,1 KB → 17,9 KB`), lỗi bàn phím ảo `3/3 → 0/3`, khôi phục nháp đạt **`100%` (`5/5`)**.
    - **Chống thoái lui & toàn vẹn:** PC Desktop (`127.0.0.1`) giữ `tier === 'off'`, iPad giữ `'standard'` (không vào `'ultra'`), Android Termux cục bộ `8 GB` (`127.0.0.1`) giữ `tier === 'off'` kèm bảo vệ bàn phím ảo (`0/3` clamp) & tự cứu nháp (`100%`); **`10/10`** cặp khớp SHA-256 prompt, **`20/20`** lượt khớp `.jsonl` gốc, `settings.json` PC **`0`** lần ghi, **`7/7`** ảnh PNG gốc khớp SHA-256, **`8/8`** `runSaveSafetyAudit()`, **`0`** lỗi JS/HTTP.
  - **Phạm vi kiểm chứng thực tế:** Hỗ trợ Android LAN & máy chủ Termux trong `v14.3.0` đã được xác minh qua bộ unit test tự động (`tests/v14.3-*.test.mjs`) và mô phỏng Chrome CDP (giả lập Android Chrome `4 GB` và Firefox Android không có `deviceMemory`); **việc kiểm thử trực tiếp trên phần cứng điện thoại Android thật & môi trường Termux Android 11+ thật hiện vẫn đang chờ kiểm tra trên thiết bị thực tế.**
  - Giữ `extensions/ST-SpeedBoost/index.js` ở `648/650` dòng và `modules/patcher.mjs` ở `598/600` dòng; `templates/st-lagfix-core.wasm` biên dịch sạch cho `v14.3.0` (`44.147 B`, `0` imports).

## [14.2.0] - 2026-12-26 — Chế Độ Siêu Nhẹ Máy Di Động RAM Thấp (2–3 GB), Bộ Lọc Extension Cục Bộ & Tăng Tốc Tải Lại HTTP LAN

> Bản phát hành tối ưu sâu cho **máy di động RAM thấp (2–3 GB)** (thiết bị iOS màn hình gọn và thiết bị Android `RAM <= 3 GB`) khi chơi SillyTavern qua mạng Wi-Fi LAN gia đình (/24): cho phép bỏ qua extension trang trí nặng ngay trên thiết bị đó trước khi tải JS/CSS, siết nấc **Ultra** giảm bộ nhớ ảnh & `<iframe>`, sửa lỗi chạm vuốt tắt bộ gom Observer, và giảm bão `304` khi tải lại trên HTTP LAN — **PC giữ nguyên 100% giao diện & danh sách extension**. Giữ nguyên **`0 npm install`**, giấy phép `PolyForm Strict License 1.0.0`, **`100%` từng byte prompt gửi AI** và `SAVE-SAFETY-INVARIANTS.md`.

- **Bộ lọc Extension cục bộ theo từng thiết bị (`V14.2-1`, `V14.2-2`, [templates/st-v8-ext-loader.js](templates/st-v8-ext-loader.js), [extensions/ST-SpeedBoost/local-ext-filter.js](extensions/ST-SpeedBoost/local-ext-filter.js), [extensions/ST-SpeedBoost/drawer-ui.js](extensions/ST-SpeedBoost/drawer-ui.js), [modules/shared-constants.mjs](modules/shared-constants.mjs), [modules/st-workspace.mjs](modules/st-workspace.mjs), [types/globals.d.ts](types/globals.d.ts)):**
  - Chặn sớm ngay đầu `activateExtensionsParallel()` trong `templates/st-v8-ext-loader.js` (**0 KB tải JS/CSS, 0 phân tích cú pháp, 0 thực thi** cho extension bị tắt cục bộ), giữ nguyên 100% danh sách manifest và `extension_settings` / `disabledExtensions` của PC (`settings.json` PC **`0` lần ghi**).
  - Lưu 100% trong `localStorage` (`st_sb_local_ext_filter_v1`), **mặc định TẮT** khi mới vào; thêm nút 1 chạm **📱 Bật Chế Độ Siêu Gọn Điện Thoại**, nút **Khôi phục tất cả trên máy này**, danh sách tích chọn từng extension bên thứ 3 ngay trong `⚡ ST-SpeedBoost` và thanh nhắc **🔄 Tải lại trang để áp dụng**.
  - Tự động bảo vệ 100% extension tích hợp sẵn của SillyTavern, nhóm lõi tối ưu/prompt/thẻ (`ST-SpeedBoost`, `JS-Slash-Runner`, `TavernHelper`, `ST-Prompt-template`, `LittleWhiteBox`, `ST-Memory-Database`, `st-memory-enhancement`, `PrefillCompatFix`, `SillyTavern-CustomModels`), mọi extension có `generate_interceptor === true`, và đóng kín chuỗi phụ thuộc `manifest.dependencies`.
- **Tăng tốc tải lại HTTP LAN & Cảnh báo thiếu dải mạng `/24` trong hộp QR (`V14.2-3`, [templates/st-v8-http-engine.js](templates/st-v8-http-engine.js), [templates/st-v10-server-plugin.mjs](templates/st-v10-server-plugin.mjs), [extensions/ST-SpeedBoost/qr-lan-widget.js](extensions/ST-SpeedBoost/qr-lan-widget.js)):**
  - Mở rộng `Cache-Control: public, max-age=86400` cho `/img/` và URL có tham số phiên bản `?v=`/`?ver=`/`?t=`; bật cache ngắn **`public, max-age=30`** (kèm `ETag`) cho tệp tĩnh `.js`/`.css` dưới `/scripts/` và `/css/` riêng trên kết nối LAN không phải loopback (tắt được qua `ST_LAN_STATIC_MAX_AGE=0`, giữ nguyên `no-cache` trên `127.0.0.1` và cho `/`, `/asset-manifest`, `*/manifest.json`).
  - Bổ sung `hasSubnetWhitelist` và `whitelistMatchesPrimarySubnet` vào `readLanConfigSummary()` & `GET /api/plugins/st-lagfix-server/lan-info`, hiển thị dải cảnh báo `#st_sb_lan_qr_subnet_warn` ngay trong hộp QR của `⚡ ST-SpeedBoost` khi `config.yaml` thiếu dải mạng `/24` của Wi-Fi LAN gia đình để tránh lỗi `Forbidden` khi thiết bị đổi IP.
- **Chế độ Thin-Client 2 cấp (`Standard` vs `Ultra`) cho máy RAM thấp 2–3 GB (`V14.2-4`, [extensions/ST-SpeedBoost/ios-thin-client.js](extensions/ST-SpeedBoost/ios-thin-client.js), [extensions/ST-SpeedBoost/chat-viewport.js](extensions/ST-SpeedBoost/chat-viewport.js), [extensions/ST-SpeedBoost/drawer-ui.js](extensions/ST-SpeedBoost/drawer-ui.js), [extensions/ST-SpeedBoost/browser-doctor.js](extensions/ST-SpeedBoost/browser-doctor.js), [templates/st-v8-media-lru.js](templates/st-v8-media-lru.js), [templates/st-v8-wi-engine.js](templates/st-v8-wi-engine.js)):**
  - Tự động nhận diện `isLowRamMobile` an toàn (loại trừ bẫy `dpr === 2` trên máy tính bảng iPad): tự kích hoạt nấc **Ultra** cho thiết bị iOS màn hình gọn (`minScreenDim <= 375` hoặc `dpr <= 2` không phải iPad) và thiết bị Android `RAM <= 3 GB` (`deviceMemory <= 3`); mở rộng tùy chọn `auto` / `standard` / `ultra` / `off` trong `⚡ ST-SpeedBoost` (tương thích ngược `'on'` → `'standard'`, PC giữ `'off'`), xuất `globalThis.__ST_IOS_THIN_TIER__` và giữ nguyên `__ST_IOS_THIN_CLIENT__`.
  - Siết tham số nấc **Ultra** so với **Standard**: dựng ban đầu tối đa **`10`** tầng (`16` ở Standard), xả DOM khi `> 1.800` nút hoặc `> 8` tin (giữ `4` tin gần nhất, khoảng cách xả `700 px`, biên nạp lại `600 px`), trần tối đa **`1`** `<iframe>` sống trong `#chat` (tháo thật `about:blank`, giữ nguyên `TH-script--*` ngoài `#chat`), ảnh `/img-proxy` tối đa **`w=640`** (`960 px` ở Standard), `MediaBlobLru` hạ còn **`4` mục / `4 MB` / `768 px`**, trần `wiRegexCacheMax <= 800`, và hạ ngưỡng cảnh báo `browser-doctor.js` (`domCount 2.000`, `iframeActive 2`).
- **Sửa lỗi chạm vuốt tắt bộ gom Observer & Cắt vẽ chồng GPU (`V14.2-5`, [extensions/ST-SpeedBoost/observer-coalescer.js](extensions/ST-SpeedBoost/observer-coalescer.js), [extensions/ST-SpeedBoost/chat-viewport.js](extensions/ST-SpeedBoost/chat-viewport.js), [extensions/ST-SpeedBoost/style.css](extensions/ST-SpeedBoost/style.css), [extensions/ST-SpeedBoost/drawer-ui.js](extensions/ST-SpeedBoost/drawer-ui.js)):**
  - Thu hẹp nhánh bypass `300 ms` của `pointerdown` về đúng phần tử tương tác (`isInteractivePointerTarget`) và hủy bypass ngay lập tức khi có `touchmove` / `__ST_IS_SCROLLING__`; nâng cửa sổ gom `getCoalesceWindowMs()` lên **`180 ms`** trong nấc Ultra hoặc khi đang cuộn cảm ứng (`100 ms` lúc bình thường), bảo toàn `100%` `removedNodes` và gắn `touchmove` thụ động `{ passive: true }` trên `#chat`.
  - Thêm class tĩnh `html.st-ios-ultra-lite` (giảm `animation`/`transition` về `0.001ms`, đặt `will-change: auto`, tắt đổ bóng/filter dư thừa, tuyệt đối không dùng `html[style*=...]` hay `html:has(...)`) và công tắc `localStorage` **Thu gọn nút nổi ngoài khi đọc** (`html.st-hide-floating-widgets`) có danh sách miễn trừ chặt cho các thành phần lõi ST & `ST-SpeedBoost`.
- **Kiểm chứng A/B tự động qua CDP `375×667 @2x` (`6×` CPU throttle) & Toàn bộ bộ kiểm thử (`V14.2-6`, [scripts/bench-v14.2-low-ram-mobile.mjs](scripts/bench-v14.2-low-ram-mobile.mjs), [docs/V14.2_LOW_RAM_MOBILE_DESIGN.md](docs/V14.2_LOW_RAM_MOBILE_DESIGN.md), `tests/v14.2-*.test.mjs`):**
  - Đo 5 lượt luân phiên **A (`v14.1.0` Standard + 20 extension thứ 3 giả lập)** vs **B (`v14.2.0` Ultra + Mobile Slim)** trên cấu hình giả lập máy di động RAM thấp (`375×667 @2x`, `6×` CPU throttle, ẩn `performance.memory`):
    - Extension thứ 3 nạp lúc khởi động giảm **`75,0%` số file / `86,56%` dung lượng** (`40` file / `573,2 KB` → `10` file / `77,0 KB`, bỏ qua `15/20` ext, giữ `100%` built-in, lõi bảo vệ, `generate_interceptor` & `manifest.dependencies`).
    - Bộ nhớ giải mã ảnh `decodedImgMB` giảm **`58,12%`** (`13,54 MB → 5,67 MB`, riêng `#bg1` giảm **`55,65%`** từ `4,69 MB → 2,08 MB`, `7/7` ảnh gốc khớp SHA-256 `100%`).
    - Số `<iframe>` sống trong `#chat` sau cuộn 30 tầng giảm **`50,0%`** (`2 → 1`, `2/2` `TH-script--*` ngoài `#chat` sống nguyên) và tổng nút DOM giảm **`29,08%`** (`963 → 683`, `wiCache 800/800`, `trunc=10`).
    - Callback `MutationObserver` khi vuốt cảm ứng `1,8 s` giảm **`47,5%`** (`40 → 21` lần gọi, biên độ `-42,5%` đến `-54,76%`, bảo toàn `12/12` `removedNodes`, nhấn `<button>` xả tức thì `0,1 ms`).
    - Request `304` khi tải lại ấm HTTP LAN (`< 30 s`) giảm **`100,0%`** (`26 → 0` lượt `304`, `2/2` manifest giữ `no-cache`, tải lại cứng trả `26/26` `200 OK`).
    - Khớp **`100%` SHA-256 prompt (`5/5`) & lưu `.jsonl` (`10/10`)**, `settings.json` PC **`0` lần ghi**, **`8/8` Save-Safety**, PC Desktop (`1366×900 @1x`, `127.0.0.1`) giữ `tier === 'off'`, `23/23` ext nạp, `0` lỗi trình duyệt (`AB_GATE_PASS=true`).
  - Giữ `extensions/ST-SpeedBoost/index.js` ở `648/650` dòng và `modules/patcher.mjs` ở `598/600` dòng; `templates/st-lagfix-core.wasm` biên dịch sạch cho `v14.2.0` (`44.147 B`, `0` imports).

---

## v14.1.0 (2026-12-26) — Chơi ST PC Qua Wi-Fi LAN + Mã QR & Chống Tràn RAM Safari iOS (Thin Client)

> Bản phát hành tập trung cho nhu cầu **chạy SillyTavern trên PC rồi mở chơi trực tiếp trên iPhone / iPad / Android qua Wi-Fi nhà**: bật kết nối LAN + Firewall + mã QR chỉ trong 1 chạm, đồng thời cắt mạnh đỉnh RAM khởi động, bộ nhớ ảnh giải mã (`IOSurface`/VRAM) và `<iframe>` để chống tràn RAM Safari iOS (Jetsam) mà **giữ nguyên 100% giao diện & chất lượng trên PC**. Giữ nguyên **`0 npm install`**, giấy phép `PolyForm Strict License 1.0.0`, **`100%` từng byte prompt gửi AI** và `SAVE-SAFETY-INVARIANTS.md`.

- **Trụ 1 — Kết Nối PC ↔ Điện Thoại 1 Chạm, Bảo Mật LAN, Firewall & Mã QR SVG Thuần ([modules/lan-helper.mjs](modules/lan-helper.mjs), [modules/st-workspace.mjs](modules/st-workspace.mjs), [modules/optimizer-controller.mjs](modules/optimizer-controller.mjs), [public/js/qr-svg.mjs](public/js/qr-svg.mjs), [public/js/lan-panel.mjs](public/js/lan-panel.mjs), [public/index.html](public/index.html), [public/css/optimizer.css](public/css/optimizer.css), [public/js/main.mjs](public/js/main.mjs)):**
  - Tự động quét IPv4 LAN thật qua `os.networkInterfaces()`, ưu tiên Wi-Fi/Ethernet nội bộ (RFC1918), tách và đẩy card mạng ảo/VPN (`vEthernet`, `WSL`, `VMware`, `Tailscale`, `ZeroTier`, `Hamachi`...) xuống cuối danh sách `<select>`, và tính đúng dải mạng con CIDR (giới hạn an toàn tối đa `/24`, từ chối `0.0.0.0/0`).
  - Đọc và sửa `config.yaml` theo từng dòng giữ nguyên comment, tạo backup qua `BackupSession` trước khi ghi nguyên tử (`writeFileAtomic`): bật `listen: true` + giữ `whitelistMode: true` với đúng dải LAN nhà, cảnh báo khi gặp `whitelist.txt` cũ, `privateAddressWhitelist.mode` hoặc hồ sơ Wi-Fi `Public` (gợi ý bật `basicAuthMode` — tuyệt đối không xuất mật khẩu ra API/log).
  - Kiểm tra chỉ-đọc Windows Firewall (`0 UAC`) và hỗ trợ mở/gỡ rule **`ST-LagFix-SillyTavern-LAN-Private`** (`Profile = Private`, `RemoteAddress = LocalSubnet`, kiểm tra cứng cổng `1024..65535`, kèm nút sao chép lệnh PowerShell).
  - Cài bộ mã hóa QR SVG thuần (`0 npm install`, ISO/IEC 18004 Byte mode Versions 1–4, EC Level M, quiet zone 4 ô) ngay trong mục **Chơi Trên Điện Thoại (LAN + Mã QR)** của Optimizer Web UI; toàn bộ tuyến `/api/lan/status`, `/api/lan/apply`, `/api/lan/firewall` giữ cứng biên loopback `127.0.0.1` chỉ dành cho PC.
- **Trụ 1 (trong SillyTavern) — Quét Mã QR Trực Tiếp Ngay Trong Bảng `⚡ ST-SpeedBoost` ([templates/st-v10-server-plugin.mjs](templates/st-v10-server-plugin.mjs), [extensions/ST-SpeedBoost/qr-lan-widget.js](extensions/ST-SpeedBoost/qr-lan-widget.js), [extensions/ST-SpeedBoost/drawer-ui.js](extensions/ST-SpeedBoost/drawer-ui.js)):**
  - Bổ sung tuyến chỉ-đọc, chỉ-PC (`127.0.0.1` / `::1`, không `x-forwarded-for`, trả `HTTP 403` với request LAN/ngoài) `GET /api/plugins/st-lagfix-server/lan-info` đọc lại IPv4 LAN hiện hành mỗi khi mở, không sửa file cấu hình hay bật PowerShell từ trình duyệt.
  - Thêm nút **`📱 Hiện mã QR cho Điện thoại`** ngay trong bảng `⚡ ST-SpeedBoost` (chỉ hiện khi mở ST trên PC localhost) kèm bộ vẽ QR SVG thuần, bộ chọn card mạng và nút sao chép URL — sau lần bật LAN đầu tiên ở Optimizer, các lần chơi sau chỉ cần quét thẳng từ màn hình SillyTavern.
- **Trụ 2 (Server) — Cô Lập Cache `/img-proxy`, Rút Gọn `/api/characters/all` Theo Thiết Bị & Ngưỡng NDJSON `4 MB` Cho iOS ([templates/st-v10-server-plugin.mjs](templates/st-v10-server-plugin.mjs), [modules/patches/png-and-chars.mjs](modules/patches/png-and-chars.mjs), [modules/patches/chats-buffer-server-patch.mjs](modules/patches/chats-buffer-server-patch.mjs), [modules/patches/chats-buffer-client-patch.mjs](modules/patches/chats-buffer-client-patch.mjs)):**
  - Mở rộng `/api/plugins/st-lagfix-server/img-proxy` hỗ trợ thêm `/backgrounds/*`, `/characters/*` và `/User%20Avatars/*` bên cạnh `/user/images/*`, giữ nguyên khóa cô lập cache theo từng user (`userHandle`), kiểm tra `fs.realpathSync()` chặn thoát thư mục, bỏ qua ảnh động GIF/APNG/WebP, và ghi đếm ẩn danh (`hits`, `bypasses`, `bytesIn`, `bytesOut`) trong `/health`.
  - Bổ sung chế độ opt-in cho `/api/characters/all` khi client mỏng gửi `X-ST-Thin-Chars: 1` hoặc `st_shallow: true`: tách riêng khóa cache `:thin` (không đụng cache PC), trả khung `shallow: true` kèm cắt gọn `data.creator_notes` (bỏ `<style>` / `data:image/...`, tối đa `280` ký tự thuần); khi chạm mở thẻ, `unshallowCharacter()` của ST tự nạp lại 100% nguyên bản.
  - Hạ ngưỡng streaming NDJSON `/api/chats/get` xuống **`4 MB`** cho iOS/thin-client (`8 MB` Android/RAM yếu, giữ `24 MB` trên PC) và kẹp cục bộ số tầng dựng ban đầu tối đa **`16`** tầng khi `__ST_LOCAL_CHAT_TRUNCATION__` bật trên iOS (không sửa `settings.json`, nút `#show_more_messages` vẫn nạp thêm tầng cũ bình thường).
- **Trụ 2 (Client) — Chế Độ `iOS WebKit Thin-Client` (`iOS Jetsam Guard`), Trần `2` `<iframe>`, `#bg1` Proxy, Phím Ảo & Lưu Nháp ([extensions/ST-SpeedBoost/ios-thin-client.js](extensions/ST-SpeedBoost/ios-thin-client.js), [extensions/ST-SpeedBoost/chat-viewport.js](extensions/ST-SpeedBoost/chat-viewport.js), [extensions/ST-SpeedBoost/runtime-guards.js](extensions/ST-SpeedBoost/runtime-guards.js), [extensions/ST-SpeedBoost/server-ram-panel.js](extensions/ST-SpeedBoost/server-ram-panel.js), [extensions/ST-SpeedBoost/style.css](extensions/ST-SpeedBoost/style.css), [templates/st-v8-media-lru.js](templates/st-v8-media-lru.js), [extensions/ST-SpeedBoost/browser-doctor.js](extensions/ST-SpeedBoost/browser-doctor.js), [extensions/ST-SpeedBoost/diagnostics-telemetry.js](extensions/ST-SpeedBoost/diagnostics-telemetry.js)):**
  - Cô lập 100% theo trình duyệt trong `localStorage` (`iosThinClient: 'auto' | 'on' | 'off'`, mặc định tự bật trên iOS/iPadOS bao gồm cả `MacIntel` + `maxTouchPoints > 1`, tắt trên PC/Android, tuyệt đối không ghi đè `settings.json` PC); chặn rò `host_ram_gb` của PC sang LAN trong `server-ram-panel.js`.
  - Tắt Token Worker & Compute Worker (`__ST_V12_DISABLE_TOKEN_WORKER__`, `__ST_V12_DISABLE_COMPUTE_WORKER__`), co gọn cache JS nội bộ (`GLOBAL_LRU_MAX` `20.000 → 2.000`, `wiRegexCacheMax <= 1.500`, `PresetMirror = 4`, `exactMaxTotalChars = 0`), sửa nhận diện iPadOS và thu nhỏ ảnh Base64 tĩnh `> 1024 px` qua `<canvas>` với LRU `8` mục / `8 MB` (`st-v8-media-lru.js`, thu hồi `blob:` ngay khi xả tầng chat, giữ nguyên 100% dữ liệu trong `chat[i].mes` và `.jsonl`).
  - Xả DOM/ảnh tất định không lệ thuộc `performance.memory` (`domNodes > 3.000` hoặc `> 14` tin, giữ `6` tin gần nhất), áp trần tối đa **`2`** `<iframe>` sống trong `#chat` và **tháo thật** (`srcdoc` → `about:blank`) khi cuộn xa `> 1.200 px` rồi nạp lại khi kéo ngược lên (giữ nguyên 100% `TH-script--*` ngoài `#chat`), viết lại ảnh nền `#bg1` qua `/img-proxy?w=960` có fallback URL gốc, và tắt blur/bóng GPU nặng qua class tĩnh `html.st-ios-jetsam-guard`.
  - Sửa xung đột bàn phím ảo `visualViewport` trên iOS, lưu nháp `#send_textarea` + vị trí cuộn vào `localStorage` (`st_sb_ios_recovery_v1`, TTL 24 giờ, xóa ngay khi gửi tin), chủ động xả RAM nền khi `visibilitychange(hidden)` / `pagehide`, sửa sao chép báo cáo trên HTTP LAN, cập nhật nhãn phân loại `iOS WebKit (Jetsam)` và bổ sung `decodedImgMB`, `dehydratedMesCount`, `iosThinActive` vào **🩺 Chẩn Đoán Tổng Thể (1-Click)**.
- **Kiểm Chứng A/B Trên Chrome CDP `428×926 @3x` & Toàn Bộ Bộ Kiểm Thử ([scripts/bench-v14.1-lan-ios.mjs](scripts/bench-v14.1-lan-ios.mjs), [docs/V14.1_LAN_IOS_DESIGN.md](docs/V14.1_LAN_IOS_DESIGN.md), `tests/v14.1-*.test.mjs`):**
  - Đo 5 lượt luân phiên `A (v14.0.6)` vs `B (v14.1.0 Thin Client ON)` giả lập `performance.memory = undefined`: lưu lượng tải khởi động + ảnh LAN giảm **`94,05%`** (`6.016,3 KB → 357,9 KB`), ảnh giải mã `decodedImgMB` giảm **`94,49%`** (`132,94 MB → 7,32 MB`), số `<iframe>` sống trong `#chat` giảm từ **`4 → 1`** (tối đa `2`, `2/2` `TH-script--*` ngoài `#chat` sống nguyên), tổng nút DOM giảm **`85,21%`** (`7.200 → 1.065`, `44` tầng đã xả), blur GPU `3 → 0`, **`100%` khớp SHA-256 prompt (`5/5`) & lưu `.jsonl` (`5/5`)**, `settings.json` PC **`0` lần ghi**, **`8/8` Save-Safety**, `0` lỗi JS/HTTP (`AB_GATE_PASS=true`).
  - Đạt **`434/434`** bài test toàn repo (`0` lỗi, `0` bỏ qua), `0` lỗi `oxlint` và `0` lỗi `tsc --noEmit`, giữ `extensions/ST-SpeedBoost/index.js` ở `648/650` dòng và `modules/patcher.mjs` ở `598/600` dòng; `templates/st-lagfix-core.wasm` biên dịch sạch cho `v14.1.0` (`44.147 B`, `0` imports).

---

## v14.0.6 (2026-12-26) — Sửa Lỗi Giật Ngược Danh Sách Card Khi Có Card Gắn Nhiều Tag

> Bản vá nóng khắc phục dứt điểm lỗi danh sách nhân vật (`#rm_print_characters_block`) bị giật ngược về giữa, không kéo xuống đáy được khi kho thẻ có hơn 24 card và xen lẫn các card gắn nhiều tag (cao gấp 4–5 lần card thường). Giữ nguyên **`0 npm install`**, giấy phép `PolyForm Strict License 1.0.0`, `100%` từng byte prompt gửi AI và `SAVE-SAFETY-INVARIANTS.md`.

- **Ảo hóa danh sách Card hỗ trợ chiều cao biến thiên theo từng hàng ([templates/st-v9-charlist-virtual.js](templates/st-v9-charlist-virtual.js)):**
  - Nâng cấp `computeCharVirtualWindow()` hỗ trợ bảng cộng dồn chiều cao thật từng hàng (`rowHeights`, tìm kiếm nhị phân theo tọa độ cuộn) thay vì mặc định mọi card cao bằng card đầu tiên, giữ nguyên công thức O(1) khi bỏ trống `rowHeights`.
  - Bổ sung `measureMountedRows()` tự đo chiều cao thật từng hàng đã gắn trên DOM, trừ đúng `row-gap` của CSS trên `topSpacer` / `botSpacer` để không cộng đúp, và ước lượng hàng chưa cuộn tới bằng phân vị thấp (`quantile 0.4`) để tránh tụt `scrollHeight` đột ngột ở cả chế độ danh sách lẫn chế độ lưới (`charListGrid`).
  - Bổ sung neo hình ảnh (`findVisibleAnchor` + `compensateAnchorShift`) kèm `overflow-anchor: none` trên spacer để bù lệch `scrollTop` trong cùng 1 khung hình (`0 px` giật hình khi cuộn xuống lẫn cuộn ngược lên), trừ đúng chiều cao `leadNodes` và căn chính xác vị trí đích cho `scrollToChid` / `scrollToAvatar` / `scrollToGroupId`.
  - Khóa vòng lặp `ResizeObserver`: chỉ reset bảng chiều cao khi bề rộng thực sự đổi (`> 2px`), tách riêng theo dõi chiều cao khung cuộn ngoài (`#right-nav-panel`, kể cả khi drawer đóng lúc khởi động), chặn đo nhầm hàng lệch cột khi chuyển chế độ lưới (`mountedCols`), và chống kẹt `requestAnimationFrame` qua `rafGen` khi `teardown()` + `mount()` liên tiếp.
- **Kiểm chứng thực tế trên Chrome `159` & kiểm thử hồi quy ([tests/frontend-sidecars.test.mjs](tests/frontend-sidecars.test.mjs)):**
  - Đối chứng trên Chrome `159` thật (33 card xen lẫn 7 card 42 tag, khung cuộn tự thân, `#right-nav-panel` có header 150px, 80 card và lưới 3 cột 60 card): giảm từ **72 lần giật ngược (`143 px`, không xuống được card cuối, lệch hình `207–999 px`, tụt chiều cao `212–338 px`)** xuống **`0` lần giật ngược, `0 px` lệch hình, `0 px` tụt chiều cao** ở cả 4 kịch bản.
  - Bổ sung 3 bài test hồi quy mới (`P49b`, `P49c`, `P49d`), nâng tổng bộ kiểm thử lên **392/392 đạt (`0` lỗi, `0` bỏ qua)**.

---

## v14.0.5 (2026-12-25) — Chẩn Đoán Trình Duyệt Tổng Thể 1-Click & Ghi Đè Sạch Không Bỏ Qua

> Bổ sung nút **🩺 Chẩn Đoán Tổng Thể Trình Duyệt (1-Click)** chạy ngay trong bảng `⚡ ST-SpeedBoost` của SillyTavern (không cần mở F12 hay gõ lệnh) và sửa triệt để tình trạng các mục báo đỏ `Cần tối ưu` bị hiện **`Bỏ qua`** khi nâng cấp hoặc bấm **`Cài lại sạch`**. Giữ nguyên **`0 npm install`**, giấy phép `PolyForm Strict License 1.0.0`, `100%` từng byte prompt gửi AI và `SAVE-SAFETY-INVARIANTS.md`.

- **🩺 Chẩn Đoán Tổng Thể Trình Duyệt 1-Click ngay trong SillyTavern ([extensions/ST-SpeedBoost/browser-doctor.js](extensions/ST-SpeedBoost/browser-doctor.js), [extensions/ST-SpeedBoost/drawer-ui.js](extensions/ST-SpeedBoost/drawer-ui.js), [extensions/ST-SpeedBoost/diagnostics-telemetry.js](extensions/ST-SpeedBoost/diagnostics-telemetry.js), [modules/st-workspace.mjs](modules/st-workspace.mjs)):**
  - Đặt nổi bật ngay đầu bảng `⚡ ST-SpeedBoost`: bấm 1 nút, tự chạy 4 bước (~3 giây) không cần F12 hay gõ lệnh:
    1. Kiểm tra phiên bản `ST-SpeedBoost` đang chạy trong tab so với ổ cứng (bắt ngay lỗi quên `Ctrl + F5`), kiểm tra `Smooth GPU`, `Chế độ tương thích v9`, `Rust WASM`, `Worker`, `Service Worker`, tốc độ phản hồi máy chủ ST cục bộ (RTT) & `Server Plugin v10`.
    2. Soi GPU WebGL (bắt ngay trường hợp bị tụt về vẽ bằng CPU `SwiftShader` / `Microsoft Basic Render Driver`), RAM Heap tab, bộ nhớ web và các hiệu ứng CSS nặng GPU (`backdrop-filter: blur`, `mask-image`, `background-attachment: fixed`).
    3. Tự đo FPS đứng yên và tự động cuộn mượt `#chat` (~1.8 giây rồi tự trả về đúng vị trí `scrollTop` ban đầu), bắt trực tiếp khung hình chậm **LoAF (Long Animation Frames)** để chỉ đích danh script/extension gây khựng (ví dụ `MoonlitEchoesTheme`, `RossAscends-mods.js`).
    4. Soi X-Quang DOM/thẻ đang mở (tổng nút DOM, số tin nhắn, số tin đã ẩn ngoài màn hình, số `<iframe>` đang chạy sống vs trì hoãn, ảnh Base64, danh sách extension thứ 3 đang nạp).
  - Xuất bảng kết quả tiếng Việt kèm điểm sức khỏe `0–100`, danh sách thủ phạm xếp theo mức độ nặng, nút **`📋 Sao chép báo cáo`** (có fallback khi trình duyệt chặn Clipboard API) và nút **`⬇️ Tải file .log`** (`ST-FullDiagnosis-*.log`).
  - Bảo mật quyền riêng tư 100%: tuyệt đối không đọc/lưu nội dung chat, prompt, Worldbook hay API key; tự che dấu mọi chuỗi nhạy cảm (`sk-...`, token) và thoát HTML chống XSS.
- **Ghi đè sạch không bỏ qua khi bấm `Áp Dụng Tối Ưu` & `Cài lại sạch` ([modules/patch-primitives.mjs](modules/patch-primitives.mjs), [modules/patcher.mjs](modules/patcher.mjs), [public/js/main.mjs](public/js/main.mjs), `modules/patches/*.mjs`):**
  - Sửa lỗi làm rơi mất cờ thay đổi (`sidecarRes.changedCount > 0`) ở `patchWorldInfoClient`, `patchWorldInfoServer`, `patchChatsBufferClient`, `patchChatsBufferServer` và `ram-caches-and-tokens-patch` khiến cập nhật file dùng chung (`st-lagfix-core.wasm`) lại hiện nhầm **`Bỏ qua`**.
  - Thêm cờ `forceOverwrite` (mặc định `false` khi gọi trực tiếp ở unit test để giữ nguyên tính idempotent; tự bật `true` trên cả nút **`Áp Dụng Tối Ưu`** lẫn **`Cài lại sạch`** của giao diện Web): luôn ghi đè sạch toàn bộ sidecar, `ST-SpeedBoost`, `Plugin Server v10.0.0`, file khởi chạy (`Start-Fast-Node`, `Update-ST-Safe`, `Start-Bun`) và làm mới file lõi qua nền sạch nếu cần — vẫn giữ sao lưu đúng 1 lần trước khi ghi đè để **Khôi phục Backup** trả về nguyên trạng ban đầu, và giữ nguyên khóa bất biến `opt_prune_backups` + `data/`.
  - Kiểm chứng `runDryRunPreflight` trên bộ cài SillyTavern `1.20.1` thực tế: **`6/6` sẵn sàng (`0` bỏ qua)** khi nâng cấp 6 mục và **`24/24` sẵn sàng (`0` bỏ qua)** khi `Cài lại sạch`.
- **Kiểm thử hồi quy ([tests/v14-browser-doctor.test.mjs](tests/v14-browser-doctor.test.mjs), [tests/patcher-upgrades.test.mjs](tests/patcher-upgrades.test.mjs)):**
  - Bổ sung 10 bài test mới (6 test cho `browser-doctor.js` + `drawer-ui.js` & 4 test `P74a–P74d` cho `forceOverwrite` + `restoreBackup`), đạt **389/389** unit test, kiểm tra thực tế trên Chrome `159` thật (`restoredScrollTop` chuẩn từng pixel, `0` rò rỉ dữ liệu).

---

## v14.0.4 (2026-12-25) — Khử Bão Tính Lại CSS Trên `<html>` & Chạy Mượt Chung Với `SillyTavern-MoonlitEchoesTheme`

> Bản vá nóng triệt tiêu hiện tượng tụt khung hình cuộn (`141 FPS → 12–18 FPS`, khung chậm `100–145 ms`) khi dùng `v14` cùng các theme/extension ghi biến CSS lên thẻ gốc `<html>` (như `SillyTavern-MoonlitEchoesTheme` trên thẻ có gần `20.000` node DOM). Giữ nguyên **`0 npm install`**, giấy phép `PolyForm Strict License 1.0.0`, `100%` từng byte prompt gửi AI và `SAVE-SAFETY-INVARIANTS.md`.

- **Loại bỏ toàn bộ selector `[style*=...]` và `:has()` trên thẻ gốc `<html>` ([extensions/ST-SpeedBoost/style.css](extensions/ST-SpeedBoost/style.css)):**
  - Thay 16 dòng `html.st-smooth-gpu[style*="--shadowWidth: 0;"] #chat *` (`*::before`, `*::after`) bằng 4 dòng class tĩnh `html.st-smooth-gpu.st-no-shadow` — loại bỏ hoàn toàn việc Blink đánh dấu bẩn style toàn bộ `#chat *` mỗi khi bất kỳ theme/script nào sửa `document.documentElement.style`.
  - Thay `html:not(.st-v9-compat):not(:has(> body.scrollY))` bằng class tĩnh `html.st-root-scroll-clip:not(.st-v9-compat)` để không gắn cờ theo dõi `:has()` lên `<html>`.
  - Bổ sung `html.st-smooth-gpu #sheld::before` vào danh sách tắt `backdrop-filter` khi bật Smooth GPU (tránh lớp mờ toàn màn hình của `MoonlitEchoesTheme` kéo nặng khi cuộn).
- **Chốt chặn ghi trùng biến CSS (`--*`) & hoãn ghi `--formSheldHeight` lúc đang cuộn/stream ([extensions/ST-SpeedBoost/runtime-guards.js](extensions/ST-SpeedBoost/runtime-guards.js)):**
  - `installStyleNoopGuard()` chặn ghi trùng cho mọi CSS custom property (`--*`) trên `CSSStyleDeclaration.prototype.setProperty` khi giá trị & priority không đổi, đồng bộ tức thì class `html.st-no-shadow` khi `--shadowWidth` / `body.noShadows` thay đổi, và gom hoãn ghi `--formSheldHeight` lên `<html>` trong lúc đang cuộn/stream (tự xả 1 lần khi dừng cuộn, tôn trọng `v9CompatMode`).
  - `installRootScrollLockGuard()` đồng bộ `html.st-root-scroll-clip` và `html.st-no-shadow` qua observer đơn node trên `document.body` (không `subtree: true`).
- **Đo kiểm chứng A/B trên Chrome `159.0.8154.113` thật (`19.599` node DOM, nạp nguyên `public/style.css` + `MoonlitEchoesTheme` CSS):**
  - Thao tác `updateFormSheldHeight()` lúc đang cuộn: **`51.9 ms` (P95 `56.6 ms`) → `0.0 ms` (P95 `0.0 ms`)**.
  - Ghi lặp cùng chiều cao: **`0.0 ms`**; khi chiều cao thật sự đổi lúc đứng yên: **`51.9 ms` → `34.9 ms` (`-32.8%`)** (và trên CSS ST thuần: **`34.1 ms` → `7.4 ms`**, nhanh hơn **`4.6×`**).
- **Kiểm thử hồi quy ([tests/v14-font-gpu-imgproxy.test.mjs](tests/v14-font-gpu-imgproxy.test.mjs), [tests/v14-inp-and-tokencache.test.mjs](tests/v14-inp-and-tokencache.test.mjs)):**
  - Khóa cứng cấm mọi selector `html[style*=...]` và `html:has(...)` trong `style.css`, kiểm chứng `setProperty` no-op guard, đồng bộ `st-no-shadow` / `st-root-scroll-clip`, và hoãn ghi `--formSheldHeight` lúc đang cuộn.

---

## v14.0.3 (2026-12-25) — Sửa Lỗi Lệch Neo `patch_v9_wave2_boot_dom` Khi Cài Mới / `Cài Lại Sạch`

> Bản vá nóng khắc phục lỗi **`patch_v9_wave2_boot_dom: hook public/scripts/world-info.js không khớp anchor`** khi cài mới từ đầu hoặc bấm **`Cài lại sạch`** trên `v14.0.1` / `v14.0.2`. Giữ nguyên **`0 npm install`**, giấy phép `PolyForm Strict License 1.0.0`, `100%` từng byte prompt gửi AI và `SAVE-SAFETY-INVARIANTS.md`.

- **Tương thích nối tiếp giữa `patch_worldinfo_perf` (`v14.0.1`) và `patch_v9_wave2_boot_dom` ([modules/patches/wave-network-plugin-patch.mjs](modules/patches/wave-network-plugin-patch.mjs)):**
  - Cập nhật `cacheSetAnchor` để nhận diện cả dạng có `if (typeof _stBumpWiCacheGen === 'function') _stBumpWiCacheGen(name);` (do `v14.0.1` chèn khi vá World Info trước) lẫn dạng SillyTavern gốc trước `v14.0.1`, đồng thời giữ nguyên dòng `_stBumpWiCacheGen(name)` và thêm khóa `if (!data.__stV9PagedPartial)`.
- **Bổ sung kiểm thử hồi quy chuỗi cài mới ([tests/worldinfo-and-tokens.test.mjs](tests/worldinfo-and-tokens.test.mjs)):**
  - Thêm bài test `P186` kiểm chứng cả luồng cài mới (`applyWorldInfoRuntimeHooks` → `patch_v9_wave2_boot_dom`) lẫn luồng trước `v14.0.1`, bảo đảm không lệch neo, đúng cú pháp và giữ nguyên đủ cả `_stBumpWiCacheGen` lẫn bảo vệ cache phân trang.

---

## v14.0.2 (2026-12-25) — Sửa Lỗi Hậu Kiểm `patch_quickreply_list` Khi Nâng Cấp Từ Bản Cũ

> Bản vá nhỏ xử lý lỗi `patch_quickreply_list: Hậu kiểm thất bại (chưa đủ neo vá trên: public/scripts/extensions/quick-reply/index.js)` khi người dùng nâng cấp từ ST-LagFix `v11.x` / `v10.x` lên `v14`, giữ nguyên **`0 npm install`**, giấy phép `PolyForm Strict License 1.0.0`, `100%` từng byte prompt gửi AI và `SAVE-SAFETY-INVARIANTS.md`.

- **Hỗ trợ nâng cấp thẳng từ bản `v11.x` / `v10.x` & khớp cấu trúc an toàn cho `loadSets` ([modules/patches/png-and-chars.mjs](modules/patches/png-and-chars.mjs)):**
  - Bổ sung mẫu nâng cấp `oldV11Block` (`fetch('/api/quick-replies/st-list', ...)` + fallback `/api/settings/get`) còn thiếu từ thời `v11.4.9`.
  - Bổ sung nhánh dự phòng khớp cấu trúc bằng `findFunctionBlock` + `tokenizeJs` trong hàm `async loadSets` (giới hạn phạm vi `< 1500` ký tự, khớp đúng endpoint Quick Reply đã biết và kiểm tra chặt độ sâu ngoặc `{}` bằng `1` để tránh làm hỏng file khi gặp cấu trúc `return` sớm hoặc file bị chỉnh sửa khác chuẩn).
- **Nhận diện đầy đủ dấu vết Quick Reply cũ trong cơ chế tự khôi phục nền sạch ([modules/vanilla-baseline.mjs](modules/vanilla-baseline.mjs)):**
  - Bổ sung `/api/quick-replies/st-list`, `/api/plugins/st-lagfix-server/` và `let response = await fetch('/api/quick-replies/list'` vào `ST_LAGFIX_CORE_MARKER_RE` để Clean-Base Recovery & Safe ST Updater nhận diện đúng file đã vá và không chụp nhầm vào `_st_vanilla_baseline/` (không gây nhận diện nhầm trên bản SillyTavern gốc).
- **Bổ sung kiểm thử hồi quy ([tests/v14-multitab-and-preflight.test.mjs](tests/v14-multitab-and-preflight.test.mjs)):**
  - Thêm bài kiểm thử `V14-6b` bao phủ nâng cấp `v11.x`, `v10.x`, `loadSets` đổi định dạng, chạy thử `loadSets` cả nhánh plugin `200` lẫn fallback `404`, khóa bảo vệ độ sâu ngoặc âm tính và kiểm tra `isLikelyStLagFixModified`.

---

## v14.0.1 (2026-12-25) — Chuyển Giấy Phép `PolyForm Strict License 1.0.0` & Gia Cố Chứng Cứ Nguồn Gốc Lớp 1

> Bản vá pháp lý & minh bạch nguồn gốc: giữ nguyên **`0 npm install`**, `100%` hành vi tối ưu SillyTavern, `100%` từng byte prompt gửi AI và `SAVE-SAFETY-INVARIANTS.md`. Không chỉnh sửa lịch sử commit hoặc các mục lịch sử bản cũ trong `CHANGELOG.md`.

- **Chuyển giấy phép hiện hành sang `PolyForm Strict License 1.0.0` ([LICENSE](LICENSE), [NOTICE](NOTICE), [package.json](package.json), [rust/st-lagfix-core/Cargo.toml](rust/st-lagfix-core/Cargo.toml), [README.md](README.md), [CONTRIBUTING.md](CONTRIBUTING.md), [docs/V14_DESIGN.md](docs/V14_DESIGN.md), [docs/V14_PLAN.md](docs/V14_PLAN.md)):**
  - Cập nhật `LICENSE` nguyên văn bản chính thức `PolyForm Strict License 1.0.0` (`https://polyformproject.org/licenses/strict/1.0.0`), cập nhật `NOTICE` yêu cầu sự đồng ý trước bằng văn bản cho sao chép, chỉnh sửa, bản phái sinh và tái phân phối.
  - Đổi `package.json` sang `"license": "SEE LICENSE IN LICENSE"` và `Cargo.toml` sang `license-file = "../../LICENSE"`.
- **Gia cố chứng cứ nguồn gốc công khai Lớp 1 ([.github/allowed_signers](.github/allowed_signers), [scripts/build-wasm.mjs](scripts/build-wasm.mjs), [scripts/bump-version.mjs](scripts/bump-version.mjs), [scripts/pack-release-zip.py](scripts/pack-release-zip.py), [.github/workflows/release.yml](.github/workflows/release.yml), [SECURITY.md](SECURITY.md)):**
  - Hỗ trợ ký mật mã SSH cho commit/tag mới qua `.github/allowed_signers` (chỉ dùng email `noreply` của GitHub).
  - Bổ sung `--remap-path-prefix` (`CARGO_ENCODED_RUSTFLAGS`), nhúng WebAssembly Custom Section công khai `st-lagfix-license` (`PolyForm Strict License 1.0.0` + phiên bản) vào `templates/st-lagfix-core.wasm` (vẫn `0` imports, `<= 45 KB`), đồng bộ version `Cargo.toml` / `Cargo.lock` trong `bump-version.mjs`.
  - Hỗ trợ đóng gói `.zip` tất định qua `SOURCE_DATE_EPOCH`, xuất kèm file `manifest.sha256` từng file trong gói và ký Build Provenance cho cả `.zip`, `manifest.sha256` lẫn `templates/st-lagfix-core.wasm`.
  - Gắn dòng tiêu đề bản quyền hợp lệ `/*! ... */` (tồn tại qua minifier) ở `app.mjs`, `modules/patcher.mjs`, `extensions/ST-SpeedBoost/*.js` và `templates/*.{js,mjs}`, kèm metadata `license`/`copyright` trong `manifest.json` và `st-v10-server-plugin.mjs`.
- **Sửa lỗi chập chờn nhập thẻ & thêm Lorebook bị hiện trống (`1-0 .. 0`) — đặc biệt khi xóa thẻ cũ rồi nhập lại ([modules/patches/worldinfo-runtime-hooks-patch.mjs](modules/patches/worldinfo-runtime-hooks-patch.mjs), [modules/patches/worldinfo-server-patch.mjs](modules/patches/worldinfo-server-patch.mjs), [modules/patches/ram-caches-and-tokens-patch.mjs](modules/patches/ram-caches-and-tokens-patch.mjs), [templates/st-v10-server-plugin.mjs](templates/st-v10-server-plugin.mjs), [templates/st-v9-wi-pager.js](templates/st-v9-wi-pager.js), [templates/st-v9-wi-client.js](templates/st-v9-wi-client.js)):**
  - Chặn `loadWorldInfo()` lưu nhầm sách rỗng `{ entries: {} }` vào `worldInfoCache` khi server trả file chưa tồn tại (thêm header `X-ST-WI-Missing: 1`, vẫn giữ HTTP `200` + `{ entries: {} }`) và thêm bộ đếm thế hệ `_stWiCacheGen` để request cũ về trễ không ghi đè dữ liệu sách mới vừa lưu/nhập.
  - Sửa lỗi chạy đua khi ghi đè Lorebook trùng tên (`importWorldInfo` / `createNewWorldInfo`): chờ `deleteWorldInfo()` xóa xong trước khi gọi `/api/worldinfo/import`, xóa cache cũ trước khi mở editor, và tuần tự hóa `/delete` + `/import` trên server qua hàng đợi `_stEnqueueWiOp` giống `/edit`.
  - Đồng bộ xóa cache sách trên plugin `/wi-page` (`wiBookCache`) và pager (`indexCache`) ngay khi lưu/nhập/xóa (`__ST_INVALIDATE_WI_PLUGIN_CACHE__`), hỗ trợ fallback tên file đã làm sạch (`sanitize`) và bù `uid` bị thiếu để không bao giờ trả trang rỗng giả (`1-0 .. 0`).
  - Xử lý an toàn tên Lorebook nhúng có ký tự đặc biệt trong `importEmbeddedWorldInfo()` để luôn chọn đúng sách mới nhập trong trình sửa World Info.

---

## v14.0.0 (2026-12-24) — Chuẩn `Node >= 26`, Lazy 13 Router, LAN Zstd/Gzip, Gỡ Điểm Nóng INP, Sửa Lỗi `Page Down`, Display-Proxy Android/LAN & Đồng Bộ Đa Tab HTTP LAN

> Bản phát hành lớn nâng nền tảng lên **`Node.js >= 26.0.0`**, giữ nguyên **`0 npm install`**, giấy phép **PolyForm Noncommercial 1.0.0**, `100%` từng byte prompt gửi AI và toàn bộ bất biến an toàn lưu chat trong `SAVE-SAFETY-INVARIANTS.md`, tương thích SillyTavern `1.18.0 – 1.20.1+` (Windows, Linux, Android/Termux).

- **Khóa chuẩn `Node.js >= 26.0.0` & nhắc bảo mật `< 26.15.1` (`V14-0`, [app.mjs](app.mjs), [modules/system-info.mjs](modules/system-info.mjs), [modules/optimizer-controller.mjs](modules/optimizer-controller.mjs), [modules/scan-checklist.mjs](modules/scan-checklist.mjs), [public/js/main.mjs](public/js/main.mjs)):**
  - Chặn chạy sớm từ launcher (`.bat`/`.sh`/`.command`), `app.mjs` và API (`/api/scan`, `/api/apply`, `/api/clean-reinstall` trả `HTTP 426` / `NODE_TOO_OLD`) nếu máy chạy `Node < 26`, kèm hướng dẫn nâng cấp `Node 26 LTS` cho Windows/Android Termux (`pkg upgrade nodejs-lts`) và gợi ý máy cũ ở lại `v13.1.1`.
  - Hiển thị nhắc nhẹ (không chặn, không trừ điểm) trên `Node 26.x < 26.15.1` do lỗ hổng `CVE-2026-143945` trong `JSON.parse()`.
- **Nạp lười 13 router lạnh trên server (`V14-1`, [modules/patches/server-startup-patch.mjs](modules/patches/server-startup-patch.mjs), [modules/patcher.mjs](modules/patcher.mjs), [modules/patch-registry.mjs](modules/patch-registry.mjs)):**
  - Chỉ `import()` 13 router ít dùng (`vectors`, `tokenizers`, `translate`, `novelai`, `stable-diffusion`, `horde`, `classify`, `caption`, `search`, `speech`, `azure`, `minimax`, `volcengine`) khi có yêu cầu đầu tiên, gom chung Promise nếu nhiều request đến đồng thời, tự khôi phục khi retry và giữ nguyên các router lõi.
- **Tăng tốc đường truyền LAN & vệ sinh SQLite `3.54` (`V14-4`, [modules/patches/frontend-render-patch.mjs](modules/patches/frontend-render-patch.mjs), [templates/st-v8-storage-engine.js](templates/st-v8-storage-engine.js), [modules/patches/chats-buffer-server-patch.mjs](modules/patches/chats-buffer-server-patch.mjs), [templates/st-sqlite-store.js](templates/st-sqlite-store.js)):**
  - Upload trên mạng LAN chuyển sang `CompressionStream('gzip')` gốc của trình duyệt (bỏ mã hóa đồng bộ trên luồng chính và bỏ sao chép RAM sang Worker `fflate`, giữ `fflate` làm fallback và bỏ qua `127.0.0.1`/`localhost`).
  - Streaming NDJSON trên LAN hỗ trợ nén `zstd` level 1 tích hợp sẵn trên Node 26 khi client gửi `Accept-Encoding: zstd` (tắt được qua `ST_LAGFIX_DISABLE_LAN_ZSTD=1`), đồng thời hạ ngưỡng NDJSON động từ `128 MB` xuống **`8 MB`** (Android / thiết bị `<= 6 GB RAM`) và **`24 MB`** (PC).
  - SQLite L2 ưu tiên `mod.Database || mod.DatabaseSync`, chạy `PRAGMA analysis_limit = 400` + `PRAGMA optimize(0x10002)` lúc mở DB, `PRAGMA optimize;` định kỳ mỗi `1.000` lượt ghi và `PRAGMA shrink_memory;` khi thu hồi RAM (không thêm index thừa).
- **Khóa bão observer lúc stream/cuộn (`V14-2`, [extensions/ST-SpeedBoost/observer-coalescer.js](extensions/ST-SpeedBoost/observer-coalescer.js), [extensions/ST-SpeedBoost/runtime-guards.js](extensions/ST-SpeedBoost/runtime-guards.js), [modules/patches/frontend-render-patch.mjs](modules/patches/frontend-render-patch.mjs)):**
  - Hoãn quét `<math>` trong `public/scripts/RossAscends-mods.js` khi đang stream AI và xả đúng 1 lần lúc `isFinal`; chuyển `ResizeObserver` trên `#chat` sang đọc `borderBoxSize` bỏ reflow cưỡng bức.
  - Gom nhịp `80–120 ms` an toàn cho `MutationObserver` `subtree: true` của extension thứ 3 trong lúc stream/cuộn, giữ nguyên toàn bộ `removedNodes`, xả ngay khi tương tác phím/chuột hoặc gặp `<iframe>`/`<script>` và tắt sạch khi bật `v9CompatMode`.
- **Gỡ 4 điểm nóng INP, chia mảnh `tokenCache` & sửa lỗi `Page Down` tụt khung nền (`V14-3`, [modules/patches/frontend-render-patch.mjs](modules/patches/frontend-render-patch.mjs), [modules/patches/wave-http-boot-patch.mjs](modules/patches/wave-http-boot-patch.mjs), [templates/st-v8-token-client.js](templates/st-v8-token-client.js), [extensions/ST-SpeedBoost/runtime-guards.js](extensions/ST-SpeedBoost/runtime-guards.js), [extensions/ST-SpeedBoost/style.css](extensions/ST-SpeedBoost/style.css)):**
  - **Swipe nhanh & ổn định:** Gắn biến `--slide-mes-x-*` trực tiếp lên phần tử trượt (không ghi lên `<html>`), sửa typo `--slide-mes-duration` và thêm bộ nhớ đệm HTML đã format LRU `16` mục theo `(chatId, mesId, swipeId, rawHash, regexEpoch, mvuVarEpoch)` (bỏ qua tin có `<iframe>` hoặc macro động).
  - **Hủy Sửa (`Edit Cancel`) `< 1 ms`:** Khôi phục trực tiếp bản chụp DOM `.mes_text` thay vì chạy lại toàn bộ `messageFormatting()`.
  - **Cổng đóng ngăn `PromptManager` & gõ `#send_textarea`:** Hoãn `PromptManager.render()` khi `#left-nav-panel` đang đóng (`closedDrawer`) rồi xả 1 lần lúc mở; bỏ gán lặp `style.height = 'auto'` và tắt `clip-path` khi thanh tiến độ ẩn trên `#send_textarea`.
  - **Chia mảnh `tokenCache` theo từng chat (`tc:<chatId>`):** Đọc/ghi đúng chat đang mở trên IndexedDB, tự di trú lười 1 chiều từ khóa `'tokenCache'` cũ và xóa sạch cả khóa mới lẫn cũ khi reset.
  - **Sửa lỗi nhấn `Page Down` làm tụt khung nền lộ dải đen:** Khóa tràn cuộn gốc bằng `overflow: clip` kết hợp `installRootScrollLockGuard` để giữ nguyên khung nền ổn định khi dùng phím cuộn trang.
- **Font Việt/CJK/Emoji, GPU sạch & Server `@jimp/wasm-webp` Display-Proxy (`V14-5`, [modules/patches/wave-http-boot-patch.mjs](modules/patches/wave-http-boot-patch.mjs), [modules/shared-constants.mjs](modules/shared-constants.mjs), [templates/st-v10-server-plugin.mjs](templates/st-v10-server-plugin.mjs), [extensions/ST-SpeedBoost/chat-viewport.js](extensions/ST-SpeedBoost/chat-viewport.js), [extensions/ST-SpeedBoost/drawer-ui.js](extensions/ST-SpeedBoost/drawer-ui.js), [extensions/ST-SpeedBoost/style.css](extensions/ST-SpeedBoost/style.css)):**
  - Preload đúng 2 font nóng (`NotoSans-Regular.woff2`, `fa-solid-900.woff2`), áp `font-display: swap` cho Font Awesome, bổ sung chuỗi fallback Việt/CJK/Emoji rõ ràng và gỡ `translateZ(0)`/`perspective` dư thừa trên gốc khi `backdrop-filter` đã tắt.
  - Bổ sung route `GET /api/plugins/st-lagfix-server/img-proxy` dùng `@jimp/*` có sẵn của ST (`0 npm install`) kèm chặn path traversal/symlink, kiểm tra phiên đa tài khoản, LRU cache có trần và tự đi thẳng với ảnh động (`GIF`, `WebP ANIM`, `APNG acTL`). **Tự bật riêng cho Android/LAN; mặc định TẮT trên PC (`100%` ảnh gốc)**, file trên đĩa không bao giờ bị sửa và bấm vào ảnh vẫn mở bản gốc full-res.
- **Đồng bộ đa tab 2 tầng HTTP LAN, thu gọn vá lõi & CI `staging` (`V14-6`, [extensions/ST-SpeedBoost/multitab-sync.js](extensions/ST-SpeedBoost/multitab-sync.js), [modules/st-workspace.mjs](modules/st-workspace.mjs), [modules/patches/png-and-chars.mjs](modules/patches/png-and-chars.mjs), [.github/workflows/st-staging-preflight.yml](.github/workflows/st-staging-preflight.yml)):**
  - Lớp nền `BroadcastChannel` (`< 200 B`/gói, `0` nội dung chat) đồng bộ vô hiệu hóa cache chéo tab (`preset-mirror`, `worldInfoCache`, `settings`, `tokenCache`) và cảnh báo mềm trùng chat (timeout `150 ms`) chạy thông suốt trên cả `localhost` lẫn HTTP LAN; lớp gia cố `navigator.locks({ ifAvailable: true })` tự nhả ở `pagehide` để giữ `bfcache`.
  - Bỏ vá `src/endpoints/quick-replies.js` (chuyển sang route plugin kèm fallback gốc của ST), giữ số file lõi server không tăng ròng (`19` server: `-1 quick-replies.js + 1 server-startup.js`), và thêm workflow hàng tuần `.github/workflows/st-staging-preflight.yml` chỉ-đọc kiểm tra sớm nhánh `staging` của SillyTavern.
- **Tổng hợp kết quả đo kiểm A/B (`A1`–`A7`, chi tiết tại [docs/V14_DESIGN.md](docs/V14_DESIGN.md)):**
  - **`A1` (Lazy Routers):** Import `server-startup.js` boot `-406.1 ms` (`1212.6 → 806.5 ms`), RSS `-82.35 MB` (`223.65 → 141.30 MB`); `node server.js` đầy đủ boot `-530.6 ms` (`2825.0 → 2294.4 ms`), `3/3` endpoint lạnh trả `HTTP 200`.
  - **`A2` (Observer Coalescing, CDP Edge & Chrome):** `mathScans` `85 → 1` (`-98.8%`), `thirdPartyCalls` `600 → 200` (`-66.7%`), `observerCpuMs` `-59.1%` / `-59.0%`, khớp DOM `100%`.
  - **`A3` (INP & Sharded `tokenCache`, CDP Edge):** Swipe lặp `-50.0%` trung vị (`6.6 → 3.3 ms`) / `-61.8%` P95; Edit Cancel `0.1 ms`; `PromptManager` đóng `10 → 0` lần render; `#send_textarea` P95 `3.631 ms`; `tokenCache` ghi `-97.7%` (`8.8 → 0.2 ms`) và `-98.99%` byte ghi.
  - **`A4` (LAN & SQLite `3.54`):** NDJSON không lặp nén `zstd-1` giảm **`-80.2%`** (`34.99 → 6.92 MB`), upload `CompressionStream('gzip')` giảm **`-83.6%`**, SHA-256 khớp `100%`.
  - **`A5` (Display-Proxy, `20` ảnh CG PNG `2048–4096 px`):** Mạng **`67.46 → 0.38 MB` (`-99.44%`)**, RGBA giải mã **`455.64 → 26.60 MB` (`-94.16%`)**, warm LRU hit `1.42 ms`, `20/20` ảnh gốc khớp SHA-256, `3/3` ảnh động nguyên vẹn, PC mặc định TẮT.
  - **`A6` (Đa tab, CDP Chrome 159):** `BroadcastChannel` trung vị `0 ms` (P95 `1 ms`), gói tối đa `98 B`, `ack` `1 ms`, timeout tab đóng băng `153 ms` (`0` deadlock), `bfcache` nguyên vẹn, HTTP LAN chạy sạch.
  - **`A7` (Preflight ST `1.20.1` gốc sạch):** `status: "green"`, `24/24` patch `ready` (`0` lỗi, `2481 ms`), `src/endpoints/quick-replies.js` nguyên vẹn (`untouched: true`), tổng `49` file lõi (`19` server / `30` client).
  - *Lưu ý trung thực về phạm vi đo:* Các số liệu `A2`–`A6` trên được đo trên harness cô lập, server thật cục bộ và trình duyệt Chrome/Edge headless CDP; bài đo trực tiếp trên giao diện SillyTavern chạy sống với thẻ RPG nặng và bài đo RAM GPU / mạng LAN thật trên máy Android sẽ được nghiệm thu ở bước kiểm thử thiết bị thực tế.

---

## v13.1.1 (2026-12-24) — Sửa Lỗi Tạo/Lưu Chat Mới Trên SillyTavern Cũ (`1.18–1.20.0`) & Bổ Sung Nhận Diện Nút Cập Nhật An Toàn

> Bản vá khẩn khắc phục lỗi không tạo/lưu được chat mới (`ReferenceError`) trên các bản SillyTavern `1.18.x`, `1.19.x` và `1.20.0` (trước PR #6330), đồng thời mở rộng bộ nhận diện của nút **Cập nhật ST An Toàn** để khôi phục đủ `48/48` file lõi. Giữ nguyên `0 npm install`, tương thích SillyTavern `1.18.0 – 1.20.1+`, giữ nguyên `100%` chất lượng AI và `SAVE-SAFETY-INVARIANTS.md`.

- **Sửa lỗi `saveChatConditional` gây `ReferenceError` trên SillyTavern `1.18.x / 1.19.x / 1.20.0` ([modules/patches/chats-buffer-client-patch.mjs](modules/patches/chats-buffer-client-patch.mjs), [modules/core-patch-specs.mjs](modules/core-patch-specs.mjs)):**
  - Tách riêng mẫu lõi `SAVE_CHAT_COND_CORE_V120` không phụ thuộc `newChat`, `isChatLoading`, `chatLoadFailed` cho SillyTavern `1.20.0` cũ (tránh sinh lời gọi `_stSaveChatConditionalCore({ newChat })` treo biến).
  - Bọc kiểm tra `typeof !== 'undefined'` quanh `isChatLoading` và `chatLoadFailed` trong `buildSaveChatConditionalWrapper`, giữ nguyên cơ chế gộp lưu an toàn (khi `_stIsChatLoading` đang bật sẽ bỏ qua gộp lưu và chuyển tiếp cho `saveChat()` kiểm tra an toàn).
  - Bổ sung tự sửa tại chỗ cho cả 3 dạng máy đã cài bản cũ bị lỗi (`v12.4.0–v13.1.0` trên ST `1.20.0`, wrapper `v12.4.0–v13.1.0` trên ST `1.18/1.19`, và bản inline `v11.9.0–v12.3.1`).
- **Hoàn thiện bộ nhận diện file lõi cho nút Cập nhật ST An Toàn ([modules/vanilla-baseline.mjs](modules/vanilla-baseline.mjs)):**
  - Mở rộng `ST_LAGFIX_CORE_MARKER_RE` để nhận diện thêm `src/png/encode.js` (`fallbackCrc32` / `hasNativeCrc32`), `public/scripts/macros/engine/MacroParser.js` (`_macroCstCache`), `src/endpoints/quick-replies.js` (`router.post('/st-list'`) và nhóm tệp phụ `st-v12-*` (loại trừ tệp phụ khỏi danh sách reset Git lõi).
  - Đã kiểm chứng phủ kín `48/48` file lõi được Git theo dõi (`0` file bỏ sót).
- **Kiểm thử hồi quy ([tests/st-120-compat.test.mjs](tests/st-120-compat.test.mjs)):**
  - Kiểm thử chạy thật `saveChatConditional()` trên bản cài mới ST `1.19` (LF/CRLF), ST `1.20.0`, ST `1.20.1`, cả 3 tình huống tự sửa tại chỗ, và kiểm thử bộ nhận diện nút Cập nhật ST An Toàn.

---

## v13.1.0 (2026-12-24) — Chốt Hủy Thế Hệ Chống Lẫn Tin Nhắn, Đọc PNG Phân Khối `256 KB` & Giấy Phép PolyForm Noncommercial 1.0.0

> Bản cập nhật vá lỗi đồng bộ giao diện khi đổi thẻ nhanh, giảm mạnh đỉnh RAM khi quét lạnh thẻ PNG nặng (đặc biệt trên Android/Termux) và chuyển sang giấy phép **PolyForm Noncommercial License 1.0.0** kèm dòng ghi công bắt buộc (`Required Notice:`). Giữ nguyên `0 npm install`, tương thích SillyTavern `1.18.0 – 1.20.1+`, giữ nguyên `100%` chất lượng AI và `SAVE-SAFETY-INVARIANTS.md`.

- **Chốt hủy thế hệ sau `await _stYield()` trong `redisplayChat` và `showMoreMessages` ([modules/patches/frontend-render-patch.mjs](modules/patches/frontend-render-patch.mjs), [modules/core-patch-specs.mjs](modules/core-patch-specs.mjs), [modules/patch-units.mjs](modules/patch-units.mjs), [modules/shared-constants.mjs](modules/shared-constants.mjs)):**
  - Sửa lỗi phiên vẽ tin cũ tỉnh dậy sau `await _stYield()` đổ nhầm tin nhắn thẻ cũ vào `#chat` thẻ mới (và sửa điều kiện `_stChatRef !== chat` bị vô hiệu do SillyTavern xóa mảng tại chỗ `chat.length = 0`).
  - Dùng bộ đếm thế hệ tăng đơn điệu kết hợp `chatLoadCount` (ST `1.20+`), `this_chid`, `selected_group` và neo phần tử đầu, tự tương thích ngược với ST `1.18/1.19`.
  - Đo thực tế bằng click chuột thật trên Edge 159 / Chrome 159: lẫn tin thẻ cũ giảm từ `1.200` / `850` node (`6/6` lượt dính) và `300` node (`Show more`) về **`0` node**; vẽ xong thẻ cuối nhanh hơn **`79.1%` / `66.7%`** (`513.8 → 107.4 ms` / `124.7 → 41.5 ms`); P95 khung hình về **`16.75 ms`**; **`0`** lần hủy nhầm khi dùng bình thường.
- **Đọc PNG phân khối `256 KB` + `zlib.crc32` SIMD cuốn chiếu cho thẻ PNG `>= 4 MB` ([templates/st-card-worker.js](templates/st-card-worker.js), [templates/st-character-card-parser.js](templates/st-character-card-parser.js), [templates/st-png-encode.js](templates/st-png-encode.js)):**
  - Thẻ `< 4 MB` giữ nguyên đường nhanh `fs.readFileSync()`; thẻ `>= 4 MB` đọc theo khối `256 KB` bằng 1 bộ đệm dùng lại + kiểm tra CRC32 cuốn chiếu `zlib.crc32(slice, prevCrc)` (mở rộng thêm `prevCrc` tương thích ngược cho `fallbackCrc32`).
  - Đo quét lạnh `50` thẻ (`437.3 MB`, gồm `20` thẻ nặng `12–30 MB`): đỉnh RAM `RSS` giảm **`-58.4%`** (1 luồng), **`-68.8%`** (4 worker Android) và **`-66.7%`** (8 worker PC); đỉnh Buffer giảm **`-82.9%` / `-90.8%` / `-93.3%`**; tổng thời gian quét lạnh nhanh hơn **`28.0%` / `36.4%` / `36.8%`**, giữ `100%` kiểm tra CRC32 và khớp JSON từng byte.
- **Chuyển giấy phép sang PolyForm Noncommercial License 1.0.0 ([LICENSE](LICENSE), [NOTICE](NOTICE), [package.json](package.json), [rust/st-lagfix-core/Cargo.toml](rust/st-lagfix-core/Cargo.toml), [README.md](README.md), [CONTRIBUTING.md](CONTRIBUTING.md), [scripts/pack-release-zip.py](scripts/pack-release-zip.py)):**
  - Cập nhật `LICENSE` nguyên văn chuẩn SPDX `PolyForm-Noncommercial-1.0.0`, thêm tệp `NOTICE` chứa `Required Notice:` bắt buộc và tự động đóng gói `NOTICE` vào mọi file `.zip` phát hành.
- **Kiểm thử hồi quy:** Bổ sung [tests/v13-render-guard-and-png-stream.test.mjs](tests/v13-render-guard-and-png-stream.test.mjs) kiểm tra cài mới/nâng cấp A1 (LF, CRLF, `v12.5`, `v13.0`), mô phỏng đổi thẻ tại chỗ có/không `chatLoadCount`, CRC32 cuốn chiếu, đọc PNG `< 4 MB` & `>= 4 MB` cả trên `worker_threads` và toàn bộ ca lỗi biên.

---

## v13.0.0 (2026-12-23) — Keep-Alive & Preconnect, `scheduler.yield()`, Bulk SQLite, Stream 3 Tầng (`Element.setHTML()`), `adoptedStyleSheets`, Rút Ruột DOM/Ảnh, `LoAF` & WASM `SIMD128`

> Đợt nâng cấp hiệu năng lớn trên cả đường mạng, khởi động, đọc/tìm kho thẻ SQLite, stream AI, cuộn thẻ nặng, đo khung hình giật và lõi Rust → WebAssembly (`0 npm install`, tương thích SillyTavern `1.18.0 – 1.20.1+`, giữ nguyên `100%` nội dung prompt và an toàn lưu chat theo `SAVE-SAFETY-INVARIANTS.md`).

- **Mạng & giảm chờ trước khi gửi tin ([modules/patches/wave-http-boot-patch.mjs](modules/patches/wave-http-boot-patch.mjs), [modules/patches/config-and-settings.mjs](modules/patches/config-and-settings.mjs), [templates/st-v10-server-plugin.mjs](templates/st-v10-server-plugin.mjs), [extensions/ST-SpeedBoost/runtime-guards.js](extensions/ST-SpeedBoost/runtime-guards.js)):**
  - Bật `Keep-Alive` cho `http/https.globalAgent`, `PrivateRequestAgent` và `ProxyAgent` (tôn trọng `enableKeepAlive: false` trong `config.yaml` và biến `ST_LAGFIX_DISABLE_KEEPALIVE=1`). Đo mô phỏng độ trễ `120 ms` RTT (HTTP): `185.90 → 123.86 ms` (**`-33.4%`**, ước tính tiết kiệm `~182 ms`/lượt trên HTTPS TLS 1.3), khớp SHA-256 `100%`.
  - Thêm route `POST /api/plugins/st-lagfix-server/preconnect-llm` hâm nóng socket TLS khi dừng gõ `450 ms` (cách nhau `45 s`, không gửi API Key/prompt, bắt buộc phiên đa tài khoản, chặn địa chỉ mạng nội bộ/SSRF/DNS-rebinding, ghim IP đã kiểm tra). Phản hồi `404` chỉ tắt cục bộ route mới mà không tắt lây các endpoint khác; địa chỉ bị `403` được ghi nhớ tối đa `32` mục trong phiên để không spam lặp.
  - Hàm `retryOnceOnPreBodyReset` được cung cấp kèm unit test riêng (tạm chưa tự đấu nối vào máy khách gửi AI để tránh rủi ro gửi đúp yêu cầu không idempotent).
- **Nhường khung hình mượt hơn (`scheduler.yield()` / `scheduler.postTask()`) ([templates/st-v8-chat-io.js](templates/st-v8-chat-io.js), [templates/st-v8-event-lanes.js](templates/st-v8-event-lanes.js), [templates/st-v8-settings-client.js](templates/st-v8-settings-client.js), [templates/st-v8-token-client.js](templates/st-v8-token-client.js), [templates/st-v12-wasm-bridge.js](templates/st-v12-wasm-bridge.js), [modules/patches/frontend-render-patch.mjs](modules/patches/frontend-render-patch.mjs)):**
  - Thay `setTimeout(0)` ở các vòng cắt lát nóng bằng `yieldToMain()` (`scheduler.yield()` → `MessageChannel` có dọn cổng → `setTimeout(0)`) kèm nâng cấp an toàn cho các bản `_stProgressivePrintV7` cũ.
  - Đo thực tế dưới `15` timer nền (Edge 159 / Chrome 159): `246.3 → 60.6 ms` (**`-75.4%`**) và `245.7 → 61.2 ms` (**`-75.1%`**), độ trễ mỗi lát giảm từ `4.7 ms` về **`0.0 ms`**.
- **Nạp lạnh kho thẻ SQLite siêu nhanh & tìm chữ Trung/Nhật ([templates/st-sqlite-store.js](templates/st-sqlite-store.js), [modules/patches/png-and-chars.mjs](modules/patches/png-and-chars.mjs), [modules/patches/sqlite-index-patch.mjs](modules/patches/sqlite-index-patch.mjs), [modules/server-ram-policy.mjs](modules/server-ram-policy.mjs), [modules/core-patch-inspector.mjs](modules/core-patch-inspector.mjs)):**
  - Thêm bảng `chat_dir_stats`, đọc gộp `1` truy vấn qua `setReturnArrays(true)` (tự lùi khi runtime thiếu), ghép mảng JSON trực tiếp bằng `_stAssembleShallowCharJson` (tự lùi khi gặp key thoát `\uXXXX`), và bỏ ghi thừa `node-persist` khi SQLite L2 sẵn sàng (giữ nguyên lá chắn `!isAndroid` cho bộ nhớ RAM).
  - Đo thực tế `500` thẻ × `4` chat (`2.000` file): `200.92 → 15.27 ms` (**nhanh gấp `13.16×`**), khớp JSON `100%`.
  - Tùy chọn `FTS5 trigram` chỉ dành cho PC (tắt mặc định trên Android): tìm chữ Trung trên `5.000` mục WorldInfo từ `2.680 → 0.512 ms` (**nhanh gấp `5.2×`**).
  - Bổ sung `--max-semi-space-size=32/64` trên launcher Node PC (kiểm tra cả trong `inspectLaunchers()`, giữ nguyên Android).
- **Khởi động nhanh & dọn chờ trước khi gửi tin ([modules/patches/wave-http-boot-patch.mjs](modules/patches/wave-http-boot-patch.mjs), [templates/st-v8-sw.js](templates/st-v8-sw.js), [modules/patches/wave-network-plugin-patch.mjs](modules/patches/wave-network-plugin-patch.mjs)):**
  - Tiêm `16` thẻ `<link rel="modulepreload">` lõi vào `public/index.html` và giữ khóa cache Service Worker ổn định không thêm query ngẫu nhiên. Đo trên Edge 159 / Chrome 159: `60.7 → 32.2 ms` (**`-47.0%`**) và `69.6 → 24.4 ms` (**`-64.9%`**).
  - Bỏ qua `/api/ping` khi vừa có HTTP `200` thật từ `/api/` cùng origin trong `6.000 ms` (đặt lại ngay khi lỗi mạng, khác `200` hoặc `visibilitychange`), gom `getRegexScripts()` xuống `1` lần mỗi lượt `Generate()`, và hâm nóng LRU token chỉ-đọc sau khi dừng gõ `450 ms`.
- **Stream AI 3 tầng siêu tốc ([templates/st-v8-stream-renderer.js](templates/st-v8-stream-renderer.js), [modules/patches/frontend-render-patch.mjs](modules/patches/frontend-render-patch.mjs), [modules/patches/wave-http-boot-patch.mjs](modules/patches/wave-http-boot-patch.mjs)):**
  - **Tầng 1 (`Text.appendData`):** Nối đuôi chữ thường trực tiếp (**`0.0 ms`**), tự tắt khi gặp ký tự Markdown/HTML/nháy cong/regex hoặc `isFinal`.
  - **Tầng 2 (`Element.setHTML()` có lá chắn):** Chỉ dùng cho HTML Markdown sạch không thuộc tính/hook ngoài/media. Đo trên Edge 159 / Chrome 159: `5.8 → 0.5 ms` (**`11.6×`**) và `5.4 → 0.5 ms` (**`10.8×`**), khớp DOM `100%`.
  - **Tầng 3 (`RETURN_DOM_FRAGMENT` + `replaceChildren`):** Định tuyến trực tiếp HTML RPG qua `_stMessageFormattingToFragment` (bỏ qua `<style>`/`<custom-style>` để không chạy formatter 2 lần; giữ nguyên `messageFormatting()` trả về `string`). Đo Edge 159 p95 `17.2 → 15.2 ms`, Chrome 159 p95 `16.2 → 15.4 ms`, khớp DOM `100%`.
- **Gom CSS phẳng (`adoptedStyleSheets`, không `@scope`), rút ruột DOM/ảnh ngoài màn hình & `LoAF` ([extensions/ST-SpeedBoost/chat-viewport.js](extensions/ST-SpeedBoost/chat-viewport.js), [extensions/ST-SpeedBoost/diagnostics-telemetry.js](extensions/ST-SpeedBoost/diagnostics-telemetry.js), [extensions/ST-SpeedBoost/drawer-ui.js](extensions/ST-SpeedBoost/drawer-ui.js), [extensions/ST-SpeedBoost/index.js](extensions/ST-SpeedBoost/index.js)):**
  - Thêm `extractAndDedupeInlineStyles` bọc `@layer st-mes-shared { ... }` (tuyệt đối không `@scope`, tự lùi về `<style>` khi gặp `@import`/`@charset` hoặc lỗi API). Đo `100` khối `<style>` lặp: `114.7 → 40.3 ms` trên Edge 159 (`103.4 → 39.4 ms` Chrome 159), nhanh hơn bản fallback `<style>` đơn (`41.9` / `39.8 ms`) và trả sạch sheet khi đổi chat.
  - Thêm rút ruột `.mes_text` và xả ảnh nền ngoài màn hình (`> 25` tin gần nhất, `> 2.500 px`, `> 12.000` nút DOM hoặc RAM cao; có công tắc trong `ST-SpeedBoost`, giữ nguyên `chat[]`, tự khôi phục khi cuộn gần `1.800 px`, sửa tin hoặc tìm kiếm). Đo thực tế trên Edge 159 / Chrome 159: `12.300 → 2.300` nút DOM sống (**`-81.3%`**), **`0 px` nhảy cuộn**.
  - Thêm `moveLiveIframePanel()` dùng `Element.moveBefore()` (fallback `insertBefore`) và nâng cấp theo dõi giật lên `LoAF` (`long-animation-frame`, fallback `longtask`, chỉ gửi số lên telemetry).
  - Giữ `extensions/ST-SpeedBoost/index.js` đúng `648` dòng (`< 650`).
- **Tối ưu lõi Rust → WASM `SIMD128` + Flat CSR Aho-Corasick + `compileStreaming` ([rust/st-lagfix-core/src/aho_corasick.rs](rust/st-lagfix-core/src/aho_corasick.rs), [rust/st-lagfix-core/src/hash.rs](rust/st-lagfix-core/src/hash.rs), [scripts/build-wasm.mjs](scripts/build-wasm.mjs), [templates/st-lagfix-core.wasm](templates/st-lagfix-core.wasm), [templates/st-v12-wasm-bridge.js](templates/st-v12-wasm-bridge.js)):**
  - Nén bảng cạnh Aho-Corasick sang Flat CSR liền kề và giải phóng `node.edges` sau khi `build()`; đo quét `3.000` mẫu / `50 KB` ở `0.539 ms` (**`61.8×`** nhanh hơn tìm JS thuần).
  - Bật `SIMD128` cho băm nhị phân `XXH3-128` (`Uint8Array` streaming) kèm kiểm tra khớp bit `100%`; đo từ `v12.5.0` → `v13.0.0`: `10 MB` `18.95 → 2.48 ms` (`3.93 GB/s`), `50 MB` `95.26 → 13.93 ms` (**`6.8×` nhanh hơn baseline v12.5.0**, `3.50 GB/s`; micro-bench tách rời đạt tới `6.09 ms` / `8.01 GB/s`).
  - Kích thước `.wasm`: **`43.872 B` (`42.84 KB`)**, `0` imports, `ABI=1` (nằm dưới trần `45 KB` ngay cả khi chưa chạy `wasm-opt`). Bổ sung `isWasmSimdSupported()` (tự lùi êm về JS) và ưu tiên `WebAssembly.compileStreaming()` có kiểm tra chính xác MIME `application/wasm` + bọc an toàn `res.clone()`.

---

## v12.5.0 (2026-12-23) — Kiểm Tra Kiểu JSDoc Toàn Dự Án (`111/111` Tệp), Hợp Đồng Chia Sẻ & Cổng CI Kép

> Bổ sung hệ thống kiểm tra kiểu tĩnh qua JSDoc (`// @ts-check` + `types/*.d.ts`) trên toàn bộ mã nguồn mà vẫn giữ nguyên `0 npm install` (không thêm phụ thuộc vào `package.json`), không đổi hành vi runtime/bảo toàn lưu chat và tương thích SillyTavern `1.18.0 – 1.20.1+`.

- **Kiểm tra kiểu JSDoc phủ `100%` (`111/111` tệp mã nguồn gốc) ([jsconfig.json](jsconfig.json), [types/globals.d.ts](types/globals.d.ts)):**
  - Khai báo hợp đồng kiểu tĩnh trong [types/node-env.d.ts](types/node-env.d.ts), [types/contracts.d.ts](types/contracts.d.ts) và [types/globals.d.ts](types/globals.d.ts) (tự động loại khỏi gói `.zip` phát hành).
  - Bật `// @ts-check` và chuẩn hóa chữ ký `@param` / `@returns` / `@typedef` trên [app.mjs](app.mjs), `28` module lõi trong `modules/`, `15` patcher trong `modules/patches/`, `public/js/`, `scripts/`, `11` tệp tiện ích `extensions/ST-SpeedBoost/*.js` và toàn bộ `45` tệp `templates/*.(js|mjs)`.
- **Hợp đồng hằng số dùng chung & kiểm thử đối chiếu ([modules/shared-constants.mjs](modules/shared-constants.mjs), [tests/contracts-parity.test.mjs](tests/contracts-parity.test.mjs)):**
  - Tập trung `ST_GLOBAL_KEYS`, `PLUGIN_ROUTES`, `BACKUP_MANIFEST_KEYS` và `PATCH_ANCHOR_MARKERS` tại `modules/shared-constants.mjs` (được đóng gói vào bản phát hành; giữ nguyên tính độc lập của `templates/` và `extensions/ST-SpeedBoost/` không import chéo).
  - Bổ sung [tests/contracts-parity.test.mjs](tests/contracts-parity.test.mjs) đối chiếu tự động giữa hằng số runtime, `types/*.d.ts`, route plugin máy chủ và manifest sao lưu.
- **Cổng kiểm soát CI kép & đồng bộ tài liệu (`.oxlintrc.json`, [scripts/lint.mjs](scripts/lint.mjs), [scripts/typecheck.mjs](scripts/typecheck.mjs), [AGENTS.md](AGENTS.md)):**
  - Kích hoạt đồng thời `npm run lint` (`oxlint`) và `npm run typecheck` (`tsc -p jsconfig.json --noEmit`) trong quy trình kiểm thử, đồng bộ số lượng tệp kiểm tra tại Mục 4 của [AGENTS.md](AGENTS.md) và giữ nguyên `0` `dependencies`/`devDependencies` trong [package.json](package.json).

---

## v12.4.0 (2026-12-23) — Giao Diện Mới WCAG AA, Gia Cố An Toàn ST `1.20.1+`, Build Lại WASM & Vá 4 Lỗi Kiểm Toán

> Hợp nhất toàn bộ nhánh tối ưu & giao diện mới (`perf/project-optimization`), biên dịch lại `st-lagfix-core.wasm` từ mã nguồn Rust (`41.136 B`, giảm ~7 KB), và khắc phục trọn vẹn các lỗi nghiêm trọng phát hiện khi kiểm thử cài mới sạch SillyTavern `1.20.1` cùng chế độ đa tài khoản.

- **Sửa 4 lỗi nghiêm trọng trước khi phát hành:**
  - **Cài mới sạch ST `1.20.1` không còn gãy dây chuyền 4 sóng ([modules/patches/chats-buffer-client-patch.mjs](modules/patches/chats-buffer-client-patch.mjs), [modules/patches/wave-http-boot-patch.mjs](modules/patches/wave-http-boot-patch.mjs)):** Hỗ trợ đồng thời cả comment `_stSafeGetChatGuard` ngắn/dài khi vá `patch_v8_wave4_final` và khôi phục dấu `:` cho mốc ST cũ.
  - **Khôi phục được snapshot khẩn cấp `pre-perm-restore-*` ([modules/permanent-backup.mjs](modules/permanent-backup.mjs), [modules/patch-primitives.mjs](modules/patch-primitives.mjs)):** Bổ sung `backupRelPath` (và `targetAbs` có kiểm soát phạm vi) vào `manifest.json` để `restoreBackup()` không còn bỏ qua ngầm tệp backup.
  - **Lá chắn chống tụt dung lượng chat `>60%` ở `replace_tail` ([templates/st-sqlite-store.js](templates/st-sqlite-store.js), [templates/st-v8-storage-engine.js](templates/st-v8-storage-engine.js)):** Chuyển tiếp tham số thứ 7 `{ newBytes: validatedBytes }` qua `StSqliteStore.guardChatSizeDrop()`.
  - **Chốt phiên đa tài khoản trên `/api/st-v9/ext-cache` ([templates/st-v9-cdn-cache.js](templates/st-v9-cdn-cache.js)):** Thay biến chết `__ST_ACCOUNTS_ENABLED__` bằng kiểm tra `globalThis.__ST_ENABLE_USER_ACCOUNTS__` kèm fallback đọc `config.yaml`.
- **Biên dịch lại nhân Rust/WASM ([templates/st-lagfix-core.wasm](templates/st-lagfix-core.wasm)):** Đạt `41.136 B` (`40.17 KB`, `0 imports`, `ABI=1`), khớp chính xác mã nguồn sau khi gỡ `html_scanner.rs` và bổ sung giới hạn `MAX_AC_NODES = 65_536`.
- **Gia cố nâng cấp & chất lượng mã nguồn:**
  - `modules/patches/ram-caches-and-tokens-patch.mjs`: Chặn trùng khai báo khi tiêm import `st-v8-settings-engine.js`, bổ sung nâng cấp hàng đợi `__ST_SETTINGS_FILE_QUEUES__` và kiểm tra `isValidJson` cho nhánh nâng cấp `settings.js`.
  - `modules/core-patch-specs.mjs`: `arePatchSidecarsUpToDate()` kiểm tra thêm cả `SHARED_SIDECAR_DEPS` cho các bản vá cài lẻ.
  - `extensions/ST-SpeedBoost/chat-viewport.js`: Đặt container dedupe `<style>` hợp lệ trong `<body>` thay vì `<div>` trong `<head>` (giữ fallback mock thiếu `doc.body`).
  - `.oxlintrc.json`: Thêm `templates/st-v12-heavy-code-shield.js` vào nhóm `env.browser`.
- **Hoàn thiện giao diện mới (`public/index.html`, `public/js/main.mjs`, `public/js/chat-tools-panel.mjs`):** Sửa toàn bộ `106` chỗ mất dấu cách sau thẻ đóng inline (`</strong>`, `</b>`, `</code>`, `</span>`), bỏ emoji cũ còn sót khi khôi phục nhãn nút, và tự mở nhóm `Hệ Thống, Phần Cứng & Runtime` khi chạy trên Android.
- **Kiểm thử hồi quy:** Bổ sung `P192` kiểm tra trọn gói cả 6 hạng mục trên.
- *(Lưu ý tương thích: nhánh này tập trung tối ưu sạch cho **SillyTavern `1.20.1+`**, đã lược bỏ một số mốc vá tương thích ngược cũ cho ST `<= 1.19`.)*

- **Chuẩn hóa tương phản, focus & chuyển động ([public/index.html](public/index.html), [public/css/optimizer.css](public/css/optimizer.css)):**
  - Thêm `color-scheme: dark`, design tokens rõ ràng trên `:root`, chỉnh màu nền `.btn-primary`, `.btn-success`, `.btn-ultra-on` đạt tương phản chữ `>= 4.5:1` (WCAG 1.4.3), nâng `--border-control` đạt `>= 3:1` (WCAG 1.4.11).
  - Gỡ `outline: none`, thêm `:focus-visible` rõ nét (`#93c5fd`), đồng bộ `textarea`/`input[type="search"]`, nâng cỡ chữ input `max(1rem, 1em)` trên mobile, bọc `.spinner` trong `@media (prefers-reduced-motion: no-preference)`, hỗ trợ `@media (forced-colors: active)`, bổ sung `.visually-hidden` và nâng target size trên `@media (pointer: coarse)`.
- **HTML ngữ nghĩa, bàn phím & native `<dialog>` ([public/index.html](public/index.html), [public/js/modals.mjs](public/js/modals.mjs), [public/js/main.mjs](public/js/main.mjs)):**
  - Bổ sung skip link, `<main>`, `<section aria-labelledby>`, `<footer>`, sửa thứ bậc heading `<h1> → <h2> → <h3>`, gắn `<label for>` cho `19/19` control, thêm `type="button"` cho `53/53` nút, tắt `spellcheck`/`autocorrect`/`autocapitalize` cho ô đường dẫn & log.
  - Chuyển cả 4 modal (`#folderModal`, `#logModal`, `#backupModal`, `#glossaryModal`) sang native `<dialog>` với `.showModal()` và `closedby="any"` (tự quản lý focus trap, phím `Esc`, khóa cuộn nền và khôi phục focus); đổi `.dir-row` sang `<button type="button">`; bọc `<pre><code>` cho `#logContentPre`.
- **Phản hồi `aria-live`, toast/confirm & tách CSS ([modules/optimizer-controller.mjs](modules/optimizer-controller.mjs), [public/css/optimizer.css](public/css/optimizer.css), [public/js/modals.mjs](public/js/modals.mjs), [public/js/browser-panel.mjs](public/js/browser-panel.mjs), [public/js/chat-tools-panel.mjs](public/js/chat-tools-panel.mjs)):**
  - Thêm `role="alert"` / `role="status" aria-live="polite"` cho các vùng thông báo động; thay `alert()`/`confirm()` trực tiếp bằng `#toastContainer` và `<dialog id="confirmDialog">`.
  - Gộp `serveStaticAsset` phục vụ tĩnh cả `/js/*.mjs` và `/css/*.css` (`text/css; charset=utf-8`, tái sử dụng `staticAssetCache`, chặn path traversal) kèm unit test trong [tests/optimizer-ui-and-controller.test.mjs](tests/optimizer-ui-and-controller.test.mjs).
  - Tách toàn bộ `<style>` và thay thế hết inline `style="..."` sang [public/css/optimizer.css](public/css/optimizer.css).
- **Tối ưu bố cục & hệ icon ([public/index.html](public/index.html), [public/css/optimizer.css](public/css/optimizer.css), [public/js/main.mjs](public/js/main.mjs)):**
  - Đưa luồng chính (**Chọn Thư Mục → Quét Chẩn Đoán → Báo Cáo → Áp Dụng**) lên ngay màn hình đầu tiên; gom 3 nhóm công cụ phụ vào `<details class="tool-group">`; rút gọn nhãn nút quá dài.
  - Gỡ `105` emoji thô khỏi `public/index.html`, thay bằng inline SVG sprite tối giản (11 `<symbol>`) và khôi phục màu vàng-cam (`#fbbf24` / `#ea580c`) cho icon tia sét logo.
- **Hợp nhất `v12.3.1` & dọn quy chuẩn ([templates/st-v8-settings-client.js](templates/st-v8-settings-client.js), [templates/st-v12-wasm-bridge.js](templates/st-v12-wasm-bridge.js), [extensions/ST-SpeedBoost/index.js](extensions/ST-SpeedBoost/index.js), [tests/v10-architecture.test.mjs](tests/v10-architecture.test.mjs)):**
  - Merge `origin/main` (`a84e8f9`, `4bd0eac`), giữ trọn cơ chế chốt backend băm WASM/JS (`V12-1`) cùng bản vá `v12.3.1` cho `ST-Memory-Database` (`effBudget`, `_sliceStart`, `_maybeYieldSlice`, diff sâu `__userscripts`, `alignAcuSettingsConfirm`), đồng bộ `st-v12-wasm-bridge.js` lên `12.3.1`.
  - Dọn comment giải thích trong test `P191` và chuẩn hóa tên biến (`isScrolling`, `isStreaming`, `pathSegments`, `targetGlobal`).

---

## v12.3.1 (2026-12-22) — Sửa Báo Động Giả Xác Nhận Lưu Cài Đặt Riêng Cho `ST-Memory-Database` (`shujuku_v120`)

> Khắc phục cả nguyên nhân gốc (độ trễ lưu cài đặt vượt ngưỡng chờ `10 s` trên máy nhiều extension) lẫn xung đột nhịp xác nhận sớm riêng của `ST-Memory-Database` (`__ACU_STAR_DB_III_LOADED__ === true`). Không sửa bất kỳ file extension bên thứ 3 nào, `0 ms` độ trễ thêm cho người dùng không cài extension này, giữ nguyên `.wasm` (`48.126 B`, `0 imports`, `ABI=1`).

- **[templates/st-v8-settings-client.js](templates/st-v8-settings-client.js):**
  - **Gỡ nghẽn vòng lặp LRU `prevStringRefs` trên máy tính:** Nâng trần tham chiếu chuỗi trên bản desktop từ `16 MB` lên `64 MB` (`Math.max(exactMaxTotalChars * 16, 64 * 1024 * 1024)`), giữ nguyên mức `0` trên máy RAM thấp (`exactMaxTotalChars === 0`). Với `settings.json` nặng ~`22–24 MB` chuỗi, lượt lưu lặp lại không còn quét băm trượt hàng trăm chuỗi và nhường `setTimeout` hàng chục lần làm trễ sự kiện `SETTINGS_UPDATED` quá `10 s`.
  - **Diff sâu tầng 3 cho nhánh chỉ có 1 con (`__userscripts`):** Cho phép `_diffExtDeepTree()` kiểm tra nhánh con không đổi ở tầng 2 thay vì chỉ tầng 1 (`hasAnyUnchangedSibling`). Khi `ST-Memory-Database` chỉ đổi mốc `__acuSettingsWrittenAt` trong `shujuku_v120__userscript_settings_v1`, gói gửi giảm từ nguyên khối đa-MB xuống bản vá `extPathsSet` vài trăm byte (nếu toàn bộ nhánh con đều đổi vẫn tự lùi về gửi `extSet`).
  - **Đồng hồ lát cắt dùng chung (`_sliceStart`) & ngân sách `16 ms` khi rảnh:** Khắc phục lỗi các khung đệ quy cha/con tự nhường `setTimeout(0)` dây chuyền khi mở thẻ nặng (vẫn giữ chặt `4 ms` khi đang cuộn hoặc streaming AI).
  - **Căn nhịp xác nhận riêng cho `ST-Memory-Database` (`readLatestAcuSettingsWrittenAt()` / `alignAcuSettingsConfirm()`):** Chỉ kích hoạt khi `globalThis.__ACU_STAR_DB_III_LOADED__ === true` và có mốc `__acuSettingsWrittenAt` mới. Nếu có lượt ghi mới xảy ra **trong lúc** gói lưu cũ đang chạy, gói cũ không nuốt mốc mới mà ghi nhận `lastAcuMidFlightEmitAt` để lượt lưu kế tiếp căn đúng qua ngưỡng watchdog (`+1050 ms`).
- **Kiểm thử hồi quy:** Mở rộng `P191` bao phủ căn nhịp xác nhận, diff sâu `__userscripts`, xử lý ghi chen ngang giữa chừng, trần cache `64 MB` desktop và mức `0` trên RAM thấp.

---

## v12.3.0 (2026-12-22) — Lá Chắn Pre-Layout `<pre><code>` Nặng, Trì Hoãn Iframe Trước Khi Nạp & Soi X-Quang Thẻ Nặng

> Khắc phục triệt để tình trạng nổ RAM `7–9+ GB` và đứng cứng 1–2 phút khi mở các thẻ có khối HTML/JS nén siêu lớn (không chạm mã Rust / file `.wasm`, giữ nguyên `48.126 B`, `0 imports`, `ABI=1`).

- **Lá chắn Pre-Layout & `hljs` cho `<pre><code>` siêu nặng (`_stHeavyCodeShieldV123` trong [modules/patches/frontend-render-patch.mjs](modules/patches/frontend-render-patch.mjs), [modules/core-patch-specs.mjs](modules/core-patch-specs.mjs), [modules/patch-units.mjs](modules/patch-units.mjs), [templates/st-v8-stream-renderer.js](templates/st-v8-stream-renderer.js), [extensions/ST-SpeedBoost/style.css](extensions/ST-SpeedBoost/style.css)):**
  - Chặn khe hở dàn chữ `white-space: pre-wrap` giữa lúc SillyTavern dán HTML tin nhắn vào `#chat` và lúc TavernHelper chuyển thành `<iframe>`.
  - Bỏ qua `hljs.highlightElement` với khối code `>= 64 KB` hoặc HTML frontend `>= 16 KB`; khóa CSS `white-space: pre; max-height: 420px; overflow: auto; contain: layout style paint` cho khối siêu nặng hoặc có dòng đơn `>= 8 KB`.
  - Khi TavernHelper Render đang bật, ẩn tạm `<pre>` frontend siêu nặng (`st-pre-th-pending`) ngay trước khi gắn DOM, tự mở lại khi người dùng bấm nút xem mã nguồn hoặc sau `1.8 s` nếu không có iframe thay thế (không làm mất code thông thường).
- **Trì hoãn iframe tầng cũ ngay trước khi ghi `srcdoc` ([templates/st-v9-iframe-scheduler.js](templates/st-v9-iframe-scheduler.js), [extensions/ST-SpeedBoost/chat-viewport.js](extensions/ST-SpeedBoost/chat-viewport.js)):**
  - Bổ sung hook `shouldPreDefer` trong `createThIframeScheduler` (hạ ngưỡng `messageHeavyBytes` xuống `100 KB`) và hàm `__ST_PRE_DEFER_TH_IFRAME__` để đưa thẳng các iframe `TH-message--` ngoài 2 tin mới nhất vào trạng thái trì hoãn ngay khi nạp chat, tránh vừa chạy JS xong rồi mới gỡ ra.
  - Bảo vệ `drainRestoreQueue()` bằng kiểm tra tọa độ so với `#chat` để không nạp nhầm iframe tầng cũ trước khi `scrollChatToBottom` hoàn tất.
- **Soi X-Quang thẻ & script nặng — chỉ đọc ([modules/scanner.mjs](modules/scanner.mjs), [modules/scan-checklist.mjs](modules/scan-checklist.mjs), [public/js/main.mjs](public/js/main.mjs)):**
  - Báo rõ (tuyệt đối không tự xóa/sửa, không trừ điểm sức khỏe) khi có tổng script toàn cục TavernHelper đang bật `>= 3 MB`, regex toàn cục `markdownOnly` có khung HTML `>= 100 KB`, hoặc thẻ PNG chứa regex đã tắt `>= 500 KB`.
- **Kiểm thử hồi quy:** Bổ sung `P187–P190`.

---

## v12.2.2 (2026-12-22) — Tách Quét HTML Stream Về JS Thuần & Cache `getMemViews()` Trong Cầu Nối WASM

> Tinh gọn đường nóng dựa trên số đo benchmark thực tế giữa `v11` và `v12.2.1` (0 thay đổi mã Rust / file `.wasm`, giữ nguyên `48.126 B`, `0 imports`, `ABI=1`).

- **[templates/st-v8-stream-renderer.js](templates/st-v8-stream-renderer.js):** Gỡ bước chép chuỗi qua biên WASM cho `splitSafeStreamBlocks` và `detectUnclosedHeavyHtmlStart` (chuyển hẳn về JS thuần chạy thẳng trên V8 JIT, giữ nguyên 100% `StreamHtmlGuard` chống đứng Edge) và bổ sung lối tắt `indexOf('<') === -1` bỏ qua siêu nhanh khung stream thuần chữ.
- **[templates/st-v12-wasm-bridge.js](templates/st-v12-wasm-bridge.js):** Cache 4 TypedArray view (`u8`, `u16`, `u32`, `dv`) trong `getMemViews()` theo `wasmState.memory.buffer` (tự làm mới khi bộ nhớ thay đổi hoặc gọi `resetWasmCoreForTest()`), loại bỏ cấp phát thừa ở mọi lượt gọi `XXH3-128`, `Aho-Corasick` và `vn_fold`. Giữ nguyên export tương thích ngược trên cầu nối.
- **Kiểm thử hồi quy:** Cập nhật `P179` (đối chiếu trực tiếp hàm WASM với hàm JS thuần) và bổ sung `P186`.

---

## v12.2.1 (2026-12-22) — Vá Bảo Đảm Nhân Rust/WASM, Tiền Lọc Regex, Phụ Thuộc Sidecar & Chuẩn Unicode

> Bản vá độ ổn định sau đợt tổng rà soát chuyên sâu `v12.2.0` (4 lỗi Nghiêm trọng, 6 lỗi Trung bình, 4 mục Nhẹ), kèm 5 cổng kiểm thử hồi quy tự động `P181–P185`.

### Sửa lỗi Nghiêm trọng (`N1–N4`)
- **`[N1]` Tách trạng thái băm bất đồng bộ `HASH_STATE_ASYNC` & hàng đợi tuần tự (`rust/st-lagfix-core/src/lib.rs`, `templates/st-v12-wasm-bridge.js`):** Khắc phục race condition khi `hashStr128Async` tạm dừng (`await`) bị lệnh băm đồng bộ khác ghi đè `HASH_STATE`; bổ sung fallback JS an toàn nếu WASM bị tắt giữa chừng.
- **`[N2]` Sửa phân tích escape / Unicode / cờ `/v` trong tiền lọc Regex (`templates/st-v12-regex-virtualizer.js`, `modules/patches/frontend-regex-patch.mjs`, `modules/core-patch-specs.mjs`):** Xử lý đúng `\uXXXX`, `\u{...}`, `\xXX`, `\p{...}`, `\P{...}`, `\k<name>`, `\cX`, cặp surrogate emoji ở chế độ `/u`, cờ `/v` và cặp `/iu` với `k`/`s`; tự nâng cấp tại chỗ (`_stRegexEscFixV1221`) cho `engine.js` đã vá bản cũ.
- **`[N3]` Chia sẻ `WASM_CORE_SIDECARS` & kiểm tra import tĩnh trong Preflight (`modules/core-patch-specs.mjs`, `modules/preflight-engine.mjs`):** Mọi gói vá import `./st-v12-wasm-bridge.js` đều tự triển khai kèm bridge + `.wasm` khi cài chọn lọc; `runDryRunPreflight` kiểm tra mọi `import`/`export` tương đối và báo `red` nếu thiếu file đích.
- **`[N4]` Thu hẹp bảng passthrough `vn_fold.rs` đạt `0/65.536` lệch BMP (`rust/st-lagfix-core/src/vn_fold.rs`):** Loại bỏ 730 mã BMP lệch JS `normalize('NFD')` (gồm 58 Kana tiếng Nhật có dakuten/handakuten như `が/ガ/ゴブリン`) khỏi fast-path để tự lùi về JS NFD chuẩn 100%, giữ fast-path cho tiếng Việt, Hán tự và emoji (`U+1F000..=U+1FBFF`).

### Sửa lỗi Trung bình & Nhẹ (`T1–T6`)
- **`[T1]` Đồng bộ công tắc `#st_sb_wasm_core` vào Compute Worker & đọc sớm `localStorage` (`templates/st-v12-wasm-bridge.js`, `templates/st-v12-compute-worker.js`, `templates/st-v12-worker-client.js`, `extensions/ST-SpeedBoost/drawer-ui.js`):** Tắt WASM dừng cả luồng chính lẫn Worker; tải lại trang khi đã tắt sẽ không nạp `.wasm` thừa.
- **`[T2]` An toàn bộ nhớ biên ABI Rust/WASM (`rust/st-lagfix-core/src/lib.rs`, `rust/st-lagfix-core/src/aho_corasick.rs`):** Căn lề 4 byte bằng `AlignedBuf`, sửa tràn số `io_u16_slice(u16_len)` (`n > IO_BUF_CAP / 2`), kẹp biên `read_hits`, bỏ cấp phát `vec!` 64 KB lặp lại trong `scan_stream_blocks` bằng buffer tĩnh.
- **`[T3]` Chống lỗi đầu vào rỗng / `null` / `undefined` / phi-JSON (`templates/st-v8-stream-renderer.js`, `templates/st-v8-token-client.js`, `templates/st-v12-compute-worker.js`):** Chặn `TypeError` và chặn trả số âm `-2` khi mảng tin rỗng.
- **`[T4]` Cache-busting `.wasm` & mở rộng loại trừ Service Worker (`templates/st-v12-wasm-bridge.js`, `templates/st-v8-sw.js`):** Thêm `?v=12.2.1` với `cache: 'default'`; loại trừ `st-v10-*`, `st-v12-*` và `st-lagfix-core.wasm` khỏi cache SW.
- **`[T5]` Cài lặp lượt 2 không ghi đè/backup thừa `ST-SpeedBoost` (`modules/patch-primitives.mjs`):** `deploySpeedBoostFiles` đối chiếu nội dung trước khi ghi; lượt 2 trả `copied = 0`.
- **`[T6]` & Dọn dẹp nhỏ:** Xóa toàn bộ đường dẫn ổ đĩa cục bộ trong `CHANGELOG.md` & `docs/OPTIMIZATION_PLAN.md`; sửa `"PR 3"` → `"PR #30"`; cập nhật `OWN_CODE_RE` trong `bug-hunter/cdp-driver.mjs`, thông báo `LagDoctor`, chú thích `st-v12-token-worker.js` và tham số mặc định `computeRecommendations`.

### Kiểm thử hồi quy mới
- **`P181–P185`** (`tests/v10-architecture.test.mjs`): Khóa chặt race băm async, 12 mẫu Regex escape/Unicode/v-flag, cài lẻ từng gói vá + Preflight thiếu import, quét vét cạn `65.536` mã BMP + tìm thẻ tiếng Nhật dakuten, tràn biên ABI WASM, đầu vào `null`/`undefined`, công tắc Worker, idempotency `ST-SpeedBoost` và quét đường dẫn riêng tư trong `CHANGELOG.md`.

---

## v12.2.0 (2026-12-22) — Lõi Toán Học Rust → WASM (0 WASI), Tiền Lọc Regex Aho-Corasick & 7 Chốt Kiểm Thử

> Hoàn tất Chặng 2 theo thiết kế [`docs/V12.1_V12.2_DESIGN.md`](docs/V12.1_V12.2_DESIGN.md) · Triển khai tuần tự 3 PR (`PR #28` → `PR #29` → `PR #30`). Biên dịch tái lập trực tiếp từ `rust/st-lagfix-core/` trên GitHub Actions kèm Build Provenance.

### PR 1 (`PR #28`) — Nhân Toán Học Rust Thuần `st-lagfix-core.wasm` & Cầu Nối Duy Nhất
- **[rust/st-lagfix-core/](rust/st-lagfix-core/Cargo.toml) → [templates/st-lagfix-core.wasm](templates/st-lagfix-core.wasm):** Crate Rust `0` phụ thuộc ngoài, **`46.12 KB`**, **`0` import hệ thống (`0` WASI)**, `ABI_VERSION = 1`, vùng đệm tĩnh `256 KB` (`io_buf`) + `64 KB` (`aux_buf`).
  1. **Streaming `XXH3-128`** chuẩn Yann Collet (giữ RAM WASM `< 2 MB` kể cả khi băm `100 MB`).
  2. **Aho-Corasick UTF-16 dùng chung (4 slot)** hỗ trợ biên từ ASCII vắt ngang ranh giới chunk.
  3. **UTF-16 HTML/Markdown Stream Scanner** khớp 100% logic tách khối & nhận diện thẻ nặng chưa đóng.
  4. **Vietnamese Fold** theo bảng đã kiểm chứng (trả `-1` để fallback JS nếu gặp ký tự Unicode hiếm).
- **[scripts/build-wasm.mjs](scripts/build-wasm.mjs) & CI (`.github/workflows/test.yml`, `.github/workflows/release.yml`):** Tự kiểm tra trần `<= 160 KB`, `0 imports`, `ABI=1`; Release tự biên dịch lại từ source Rust trước khi đóng gói `.zip`.
- **[modules/patch-primitives.mjs](modules/patch-primitives.mjs), [modules/core-patch-inspector.mjs](modules/core-patch-inspector.mjs), [modules/core-patch-specs.mjs](modules/core-patch-specs.mjs):** Hỗ trợ triển khai & kiểm tra byte-for-byte file sidecar nhị phân `.wasm`.

### PR 2 (`PR #29`) — Đấu Nối Toàn Bộ Consumer, Tiền Lọc Regex & Công Tắc `ST-SpeedBoost`
- Hợp nhất 5 consumer băm/tính toán về cầu nối duy nhất [templates/st-v12-wasm-bridge.js](templates/st-v12-wasm-bridge.js): `st-v8-settings-client.js`, `st-v8-chat-io.js`, `st-v8-media-lru.js`, `st-v12-compute-worker.js`, `st-v8-wi-engine.js` (có khóa chủ sở hữu slot `slotOwners`).
- Đấu nối UTF-16 HTML Scanner vào [templates/st-v8-stream-renderer.js](templates/st-v8-stream-renderer.js) (tự fallback JS khi chuỗi lớn hoặc tắt WASM).
- Thêm **Shared Aho-Corasick Regex Literal Prefilter** vào [templates/st-v12-regex-virtualizer.js](templates/st-v12-regex-virtualizer.js) và hook vào `public/scripts/extensions/regex/engine.js` (`_stRegexBatchPrefilterV122`), bỏ qua `>= 70%` luật chắc chắn không khớp và tự `rescan` khi luật trước sửa nội dung.
- Thêm công tắc bật/tắt **🦀 Nhân Toán Học Rust WASM** trong `ST-SpeedBoost` (`#st_sb_wasm_core`) và dòng trạng thái trong `LagDoctor`.

### PR #30 — Trọn Bộ 7 Chốt Kiểm Thử (`P177–P180`) & Phát Hành `v12.2.0`
- **`P177`:** Kiểm toán nhị phân (`0 imports`, `<= 160 KB`), trần RAM `100 MB <= 4 MB`, 4 kịch bản ép lỗi fallback (`missing`, `corrupt`, `ABI mismatch`, `disabled`) và công tắc UI.
- **`P178`:** `520` fuzz vector `XXH3-128` (`0..300 KB`) + `500` phép biến đổi MVU/Settings sâu 8 tầng (`WASM === JS` 100%).
- **`P179`:** `220` mẫu UTF-16 HTML stream & `220` chuỗi tiếng Việt/CJK/Emoji (`WASM === JS` 100%).
- **`P180`:** Đối chiếu `2.000` mục World Info AC + `150` luật Regex Prefilter (`skipRatio >= 70%`, khớp 100%) + nâng cấp LF/CRLF.

---

## v12.1.0 (2026-12-22) — Sửa Lỗi Edge Đứng Khi Stream HTML, Đếm Token WASM Mọi Model, Khóa Phình SQLite WAL & `LagDoctor`

> Thiết kế tổng thể 2 chặng (`v12.1.0` → `v12.2.0`): [`docs/V12.1_V12.2_DESIGN.md`](docs/V12.1_V12.2_DESIGN.md) · Triển khai tuần tự 3 PR (`PR #24` → `PR #25` → PR 3). **0 file `.wasm` tự biên dịch trong repo hay `.zip`.**

### PR 1 (`PR #24`) — `StreamHtmlGuard`: Sửa Triệt Để Lỗi Edge Đứng Khi Stream Gặp HTML/CSS
- **[templates/st-v8-stream-renderer.js](templates/st-v8-stream-renderer.js):**
  - Mở rộng tách khối an toàn cho thẻ bọc chính văn cấp 1 (`div`, `section`, `article`, `main`, `blockquote`) và lồng 1 tầng trong `content`/`maintext`/`story`/`response`/`prose` (giữ nguyên `<details>`, `<status>`, code fence và comment HTML không bị cắt ngang).
  - Thêm `detectUnclosedHeavyHtmlStart(text)`: khi gặp `<style>`, `<script>`, `<iframe>`, `<svg>`, `<html>`, `<head>`, `<!doctype>`, hoặc `<!--` đang mở dở, tạm hiển thị thanh chờ nhẹ `⏳ Đang nạp khung HTML...` và khử lặp ghi DOM để `JS-Slash-Runner` (`MutationObserver`) không bị kích dựng lại liên tục; ngay khi đóng thẻ hoặc `isFinal` sẽ dựng 100% chuẩn pixel.
  - Thêm `containsHtmlForFadeBypass(html)`: tự bỏ qua `morphdom`/`Stream Fade-In` khi khối HTML chứa thẻ cấu trúc/nặng.
- **[modules/patches/wave-http-boot-patch.mjs](modules/patches/wave-http-boot-patch.mjs):** Vá `public/scripts/util/stream-fadein.js` (`_stFadeInSafeHtmlV121`) bỏ qua `style, script, svg, iframe, textarea`.
- **Kiểm thử:** Thêm `P173`.

### PR 2 (`PR #25`) — `AllModelTokenWorker`: Đếm Token Trong Trình Duyệt Cho Mọi Model Sẵn Của ST
- **[templates/st-v10-server-plugin.mjs](templates/st-v10-server-plugin.mjs):** Mở rộng danh sách trắng tĩnh `TOKENIZER_ASSET_MAP` phục vụ lại `src/tokenizers/*.model` (`gemma`, `llama`, `mistral`, `yi`, `jamba`, `nerdstash`, `nerdstash_v2`), `claude.json`, `llama3.json`, `web-tokenizers.js`, và các file đã tải sẵn trong `data/_cache/` (`deepseek.json`, `qwen2.json`, `command-r.json`, `command-a.json`, `nemo.json`) với kiểm tra chặn vượt thư mục & trả `404` nếu thiếu.
- **[templates/st-v12-token-worker.js](templates/st-v12-token-worker.js) & [templates/st-v8-token-client.js](templates/st-v8-token-client.js):**
  - Nạp `@agnai/web-tokenizers` sẵn của ST bằng native ESM `import()` (0 `eval`/`new Function`).
  - Chính sách RAM: LRU **tối đa `1` model non-tiktoken**, tự `.dispose()` ngay khi đổi model; tự bật trên PC `>= 8 GB RAM`, tự tắt trên Android/RAM thấp/Ultra-Lite.
  - Khớp 100% công thức cắt đoạn `\n\n` trên `8192` ký tự của ST (`0` token sai lệch).
- **Kiểm thử:** Thêm `P174` (100+ mẫu đa ngôn ngữ đối chiếu `0` delta trên `gemma`, `llama`, `claude`, `llama3`, `deepseek`).

### PR 3 — `HeavyCardAccel`, Khóa Phình SQLite WAL & `LagDoctor` ("Bác Sĩ Soi Thủ Phạm Lag")
- **Khóa phình SQLite WAL ([templates/st-sqlite-store.js](templates/st-sqlite-store.js)):** Đặt `PRAGMA wal_autocheckpoint = 1000;`, `PRAGMA journal_size_limit = 16777216;`, thêm `checkpointWal()` (`PASSIVE` định kỳ khi rảnh & `TRUNCATE` lúc đóng), và báo `walBytes` trong `getStats()`.
- **Sửa 2 lỗi ẩn từ `v12.0.0`:**
  - [templates/st-v8-wi-engine.js](templates/st-v8-wi-engine.js): `prewarmBundlesInWorker` xuất đúng `index.sig` và danh sách từ khóa thật (`acPriKeys`/`acSecKeys`).
  - [templates/st-v12-compute-worker.js](templates/st-v12-compute-worker.js): `computeSaveHash` băm đầy đủ `JSON.stringify(m)` để không bao giờ sót nhánh dữ liệu MVU sâu hay khóa riêng của extension ngoài.
- **Tối ưu đường chạy Card Nặng:**
  - [modules/patches/ram-caches-and-tokens-patch.mjs](modules/patches/ram-caches-and-tokens-patch.mjs) (`openai.js`): nâng cấp `_stPreWarmAllPromptsV121` (khớp khóa cache `{ role, content }` với `Message.createAsync`) và `_stPreBatchTokV121` (tái dùng `_stPreparedPool` tránh gọi `preparePrompt` 2 lần mỗi tin).
  - [modules/patches/frontend-render-patch.mjs](modules/patches/frontend-render-patch.mjs) (`extensions.js`): gom bão gọi `saveMetadataDebounced()` trùng lặp liên tiếp trong `60 ms` (`_stMetaDebCoalesceV121`), không bao giờ chạm lệnh `saveMetadata()` trực tiếp.
  - [templates/st-v9-iframe-scheduler.js](templates/st-v9-iframe-scheduler.js): ưu tiên dựng 2 tin mới nhất khi mở chat dài nhiều `<iframe>`.
- **`LagDoctor` ([extensions/ST-SpeedBoost/lag-doctor.js](extensions/ST-SpeedBoost/lag-doctor.js), [profiler.js](extensions/ST-SpeedBoost/profiler.js), [drawer-ui.js](extensions/ST-SpeedBoost/drawer-ui.js), [server-ram-panel.js](extensions/ST-SpeedBoost/server-ram-panel.js)):** Nút **🩺 Khám Nhanh Thủ Phạm Lag** tổng hợp script/extension chậm (`>= 300 ms`), bão gọi Token HTTP, số `<iframe>`, dung lượng SQLite WAL và RAM tab bằng tiếng Việt dễ hiểu (0 lưu nội dung chat/prompt, 0 sửa extension bên thứ 3).
- **Kiểm thử:** Thêm `P175`, `P176`.

---

## v12.0.1 (2026-12-21) — Sửa Triệt Để Lỗi Hiện 2 Nút Gửi/Dừng Lúc Vừa Bấm Gửi & Tách Rõ Token Chạy Nền Trong `PreSendTracer`

- **Sửa lỗi vừa bấm gửi hiện song song 2 nút (`#mes_stop` + `#send_but`) rồi vài giây sau mới còn 1 nút (2 lớp bảo vệ):**
  - **Lớp CSS tức thì ([style.css](extensions/ST-SpeedBoost/style.css)):** Thêm quy tắc loại trừ lẫn nhau thuần CSS3 (`#rightSendForm > #mes_stop[style*="flex"] ~ :is(#send_but, #mes_continue, #mes_impersonate)` và `body[data-generating="true"] #rightSendForm > ...`) — không dùng `:has()`, **0 chi phí layout**, ẩn ngay nút Gửi/Tiếp tục/Giả lập ngay khi nút Dừng hiện.
  - **Lớp JS cho ST `1.20.1` ([wave-network-plugin-patch.mjs](modules/patches/wave-network-plugin-patch.mjs), [core-patch-specs.mjs](modules/core-patch-specs.mjs)):**
    - Bổ sung `_stStopBtnSyncV1201` vào `showStopButton()` để đồng bộ `document.body.dataset.generating = 'true'` ngay khoảnh khắc `#mes_stop` bật lên.
    - Cập nhật neo `unblockGeneration(type)` khớp với ST `1.20.1` (`isRunningTools || (streamingProcessor && !streamingProcessor.isFinished)`), áp dụng lại lá chắn `_stKeepStopBtnForActiveExtGen` và chặn lệnh mở khóa `quiet` khi lượt gửi chính vẫn đang chạy (`is_send_press`).
- **Sửa độ chính xác `PreSendTracer` ([profiler.js](extensions/ST-SpeedBoost/profiler.js), [drawer-ui.js](extensions/ST-SpeedBoost/drawer-ui.js)):**
  - Chốt mốc `backendSentAt` **ngay lúc bắt đầu gửi request AI** (thay vì chờ AI trả về xong 15s mới chốt).
  - Tách riêng mọi lượt `/api/tokenizers/` chạy **nền sau khi gửi** (ví dụ `RecentRequestLog`) sang mục `Token chạy nền sau khi gửi (không chặn gửi)` thay vì cộng nhầm vào thời gian `Token` chặn trước khi gửi; đồng thời bỏ qua khung bọc `RecentRequestLog/index.js` (`hookedFetch`) / `st-v9-fetch-shield.js` / `st-v8-token-client.js` để hiện đúng tên script gọi gốc.
- **Kiểm thử:** Thêm `P172`.

---

## v12.0.0 (2026-12-21) — Kiến Trúc Sidecar Thực Thụ, Compute Worker Siêu Nhẹ & Đếm Token WASM Sẵn Của ST (`0` File `.wasm` Trong Repo)

> Thiết kế tổng thể: [`docs/V12_DESIGN.md`](docs/V12_DESIGN.md) · Triển khai tuần tự 3 đợt (`PR #20` → `PR #21` → `PR #22`).

### Đợt 1 (`PR #20`) — Trụ C: `CoreFilePatchPipeline` & Sidecar Thực Thụ
- **`CoreFilePatchPipeline` ([modules/core-file-pipeline.mjs](modules/core-file-pipeline.mjs), [modules/patcher.mjs](modules/patcher.mjs)):**
  - Bổ sung kiểu `Result<Ok, Err>` (`ok`, `err`), bản đồ sở hữu file lõi (`buildFileOwnershipPlan`), và hậu kiểm sau ghi (`verifyCommittedPatchPostConditions`) dùng chính `isCoreHookApplied`, tự động hạ trạng thái nếu vá dở thay vì báo xanh giả.
- **Tách sidecar `.js` thực thụ khỏi chuỗi inline:**
  - `templates/st-v12-wi-virtualizer.js` (thuộc sở hữu duy nhất `patch_worldinfo_perf`).
  - `templates/st-v12-regex-virtualizer.js` (thuộc sở hữu duy nhất `patch_frontend_render_perf`).
  - Giữ nguyên toàn bộ ID bản vá cũ để nâng cấp 1-Click mượt từ `v11.x → v12.0.0`.
- **Kiểm thử:** Thêm `P169`.

### Đợt 2 (`PR #21`) — Trụ B: `Compute Worker` Siêu Nhẹ (`< 3 MB` RAM, PC & Android)
- **Tạo `templates/st-v12-compute-worker.js` và `templates/st-v12-worker-client.js`** (thuộc sở hữu duy nhất `patch_v8_wave3_boot_ui`):
  - `wi_scan`: Quét Aho-Corasick trả `Uint32Array` Transferable (zero-copy).
  - `char_index_build`: Dựng chỉ mục tìm kiếm không dấu tiếng Việt chạy ngầm để `fastSearchEntitiesUI` vẫn **100% đồng bộ** (`< 1 ms`/phím).
  - `save_hash`: Băm 2 làn FNV không mất dữ liệu (phát hiện thay đổi dù chỉ 1 ký tự hoặc 1 biến MVU).
  - Khởi tạo lười, timeout `2500 ms`, tự lùi an toàn về luồng chính khi Worker bị chặn.
- **Công tắc trong ST-SpeedBoost:** Thêm `#st_sb_compute_worker` (`drawer-ui.js`, `index.js` `< 650` dòng).
- **Kiểm thử:** Thêm `P170` (200 lượt đối chiếu Việt/CJK/ASCII).

### Đợt 3 (`PR #22`) — Trụ A: `Browser Worker Tokenizer` (Dùng WASM Sẵn Của ST)
- **Route danh sách trắng tĩnh trên plugin `st-lagfix-server` (`GET /api/plugins/st-lagfix-server/tokenizer-asset/:assetId`):**
  - Phục vụ lại `tiktoken/lite/tiktoken_bg.wasm` (`~1.07 MB`), `tiktoken_bg.js`, bảng mã (`o200k_base`, `cl100k_base`, `p50k_base`, `p50k_edit`, `r50k_base`, `gpt2`, `model_to_encoding.json`), và `@agnai/web-tokenizers` **đã cài sẵn trong `node_modules` của SillyTavern** kèm header `immutable`.
  - Mọi đường dẫn ngoài danh sách trắng (`../secrets.json`, `secrets.json`, `__proto__`, ...) đều trả `404`. **Repo và file `.zip` chứa `0` file `.wasm`.**
- **`templates/st-v12-token-worker.js` + tích hợp vào `templates/st-v8-token-client.js`:**
  - Cache tài nguyên vào Cache Storage `st-lagfix-tok-v12`.
  - Đếm token cục bộ trong Web Worker (`0` vòng mạng HTTP trên PC `>= 8 GB RAM`, sai số **`0` token** so với `tiktoken` của ST); tự lùi về server batch `/api/tokenizers/st-v8-batch-count` cho model không phải `tiktoken` hoặc nội dung multimodal.
  - Chính sách tự bật: **Tự bật trên PC `>= 8 GB RAM`**, **tự tắt trên Android/RAM thấp/Ultra-Lite** (`0 MB` WASM nạp).
  - Thêm công tắc `#st_sb_worker_tokenizer` trong **ST-SpeedBoost**.
- **Kiểm thử:** Thêm `P171` (chặn traversal, xác nhận `0` `.wasm` trong repo, ma trận tự bật, đối chiếu **100/100 mẫu đa ngôn ngữ** với `tiktoken` thật của ST sai số `0` token).

---

## v11.9.1 (2026-12-21) — Gom Đủ Lô Token Preset/World Info (An Toàn 100% Macro Động) & Tách Rõ Frontend/Backend Trong `PreSendTracer`

- **Gom trước token cho toàn bộ prompt trong `openai.js` (`_stPreWarmAllPromptsV1191`):**
  - Mở rộng từ 7 ô prompt mặc định sang **toàn bộ `prompts.collection` đang bật** (cả preset tùy chỉnh, `absolute` và prompt của extension) trong 1 đợt microtask `Promise.all`; đồng thời nâng mức tiền nạp lịch sử chat (`populateChatHistory`) từ `64` lên **`160`** tin.
  - Chỉ tính trước vào `tokenCache`, giữ nguyên 100% thứ tự, nội dung và chất lượng prompt gửi AI.
- **Gom trước token cho tới `500` mục World Info & tránh chạy trùng `substituteParams` (`_stWiBatchTokV1191`):**
  - Mở rộng giới hạn tiền nạp từ `64` lên **`500`** mục `newEntries` không `ignoreBudget` và tái sử dụng kết quả `substituteParams` cho các mục tĩnh (tránh tính lặp 2 lần).
  - Tự động **bỏ qua** mọi mục chứa macro có tác dụng phụ hoặc ngẫu nhiên/thời gian (`setvar`, `addvar`, `incvar`, `decvar`, `setglobalvar`, `addglobalvar`, `incglobalvar`, `decglobalvar`, `flushvar`, `flushglobalvar`, `random`, `pick`, `roll`, `time`, `date`, `weekday`, `isotime`, `isodate`, `idle_duration`) để chúng vẫn chạy nguyên vẹn đúng thứ tự gốc (100% bảo toàn MVU và xúc xắc).
- **Nâng cấp bảng `PreSendTracer` (`ST-LagProfiler v1.5.1`):**
  - Tách rõ 2 con số **`Trước khi gửi (Frontend)`** và **`Chờ AI (Backend)`** thay vì cộng gộp dễ gây hiểu nhầm.
  - Ghi thêm danh sách **nguồn gọi Token (`tokenCallers`)** (chỉ lưu đường dẫn script, số request và ms — tuyệt đối không lưu nội dung chat hay prompt).
- **Kiểm thử:** Thêm `P168`.

## v11.9.0 (2026-12-21) — Sửa Lỗi SQLite `1.20.1`, Cập Nhật ST An Toàn 3 Lớp & Tối Ưu Độ Trễ Trước Khi Gửi + `PreSendTracer`

- **Sửa lỗi `patch_sqlite_index` kẹt "Cần tối ưu" trên ST `1.20.1` & dọn 4 file cầu nối cũ (`PR #16`):**
  - Cập nhật neo `_stSearchPoolV120` trong `modules/patches/sqlite-index-patch.mjs` (`searchPoolAnchorV120` → `searchLoopFts5V120Parallel`) cùng kiểm tra hậu điều kiện `isCoreHookApplied` trên `chats.js`, `worldinfo.js`, `tokenizers.js`, `characters.js`.
  - Vá xung đột bộ nhớ đệm `_stWiParsedCache` khi xóa file World Info (`_deleteWorldInfoRaw` trong `ram-caches-and-tokens-patch.mjs` + chặn nâng cấp an toàn trong `worldinfo-server-patch.mjs`).
  - Xóa 4 file cầu nối `@deprecated` (`worldinfo-patches.mjs`, `chats-and-tokens.mjs`, `frontend-and-server.mjs`, `waves-v8-v9-v10.mjs`).
- **Chống & tự khôi phục xung đột Git khi cập nhật SillyTavern — 3 lớp bảo vệ (`PR #17`):**
  - Tự phát hiện dấu xung đột `<<<<<<< Updated upstream` (từ `UpdateAndStart.bat` chạy `git pull --rebase --autostash`), không bao giờ ghi file xung đột vào `_st_vanilla_baseline`, và không báo nhầm `already_applied`.
  - Thêm cảnh báo **1-Click Khôi Phục file lõi** (`POST /api/recover-git-conflicts`), nút **Cập nhật ST An Toàn** (`POST /api/safe-update-st`, `modules/safe-st-updater.mjs`) chạy `git pull --ff-only` (tuyệt đối không đụng `data/`, `config.yaml`, `third-party/`), và tự sinh sẵn `Update-ST-Safe.bat` / `update-st-safe.sh`.
- **Giảm độ trễ trước khi gửi tin nhắn (`frontend → backend`) & `PreSendTracer` tùy chọn (`PR #18`):**
  - `st-v8-token-client.js`: gộp lô đếm token bằng `queueMicrotask` (cắt độ trễ `4 ms` mỗi đợt chờ) kèm tiền nạp song song trước các vòng lặp `openai.js` (`populateChatCompletion`, `populateChatHistory`) và `world-info.js` (`_stWiBatchTokV119`).
  - `openai.js`: viết lại `squashSystemMessages()` từ `O(K²)` về `O(K)` (`_stFastSquashV119`) — chỉ đếm token 1 lần cho mỗi cụm tin `system` liền kề.
  - `script.js`: bỏ qua nhanh `substituteParamsLegacy` khi chuỗi không chứa `{{` (`_stSubParamsFastSkipV119`), bỏ đếm token bóng thừa khi dùng `main_api === 'openai'` (`_stSkipOaiShadowTokV119`), và khử lưu chat trùng lặp không mất dữ liệu + gộp lệnh đang chạy + lưu song song khi gửi tin (`_stPreSendSaveOptV119` — băm đầy đủ mọi tin nhắn, swipe, metadata và biến MVU; chỉ bỏ qua khi khớp 100%).
  - `tokenizers.js`: gom ghi `tokenCache` xuống IndexedDB (`_stDebounceTokCacheV119`, tự xả khi đóng/rời trang).
  - `regex/engine.js`: tắt log `console.debug` dày đặc mỗi lượt bỏ qua regex theo depth (`_stRegexQuietSkipV119`, bật lại bằng `globalThis.__ST_REGEX_VERBOSE_LOG__ = true`).
  - Thêm **`PreSendTracer`** (mặc định **TẮT**, `0` listener nền, `0` lưu nội dung chat/prompt) trong **Extensions → ⚡ ST-SpeedBoost** đo 10 lượt gửi gần nhất theo 9 bước.
- **Kiểm thử:** Thêm `P165`, `P166`, `P167`.

## v11.8.0 (2026-12-21) — Đại Tu Kiến Trúc Sâu (`A1–A3`), Kiểm Tra Nâng Cấp Lorebook `409` & Công Tắc Tạm Dừng Animation Khi Cuộn

- **Một nguồn sự thật cho Chính sách RAM Server & 5 Kho Cache (`A2`) ([st-server-ram-core.js](templates/st-server-ram-core.js), [server-ram-policy.mjs](modules/server-ram-policy.mjs), [worldinfo-server-patch.mjs](modules/patches/worldinfo-server-patch.mjs), [st-v10-server-plugin.mjs](templates/st-v10-server-plugin.mjs)):**
  - Tách toàn bộ bảng hệ số RAM, tính toán giới hạn 5 kho cache, đọc/ghi `st-server-ram.json`, đồng bộ file khởi chạy và quét dung lượng đĩa vào duy nhất `src/st-server-ram-core.js`.
  - Xóa bỏ phần lớn code trùng lặp trong `server-ram-policy.mjs`, `worldinfo-server-patch.mjs` và plugin server `v10`, giúp 2 đường gọi `/api/worldinfo/*` và `/api/plugins/st-lagfix-server/*` luôn trả số liệu khớp 100%.
- **Hợp nhất lớp gọi Plugin `v10` & bổ sung route RAM Server (`A3`) ([st-v10-plugin-client.js](templates/st-v10-plugin-client.js), [st-v10-server-plugin.mjs](templates/st-v10-server-plugin.mjs), [server-ram-panel.js](extensions/ST-SpeedBoost/server-ram-panel.js), [drawer-ui.js](extensions/ST-SpeedBoost/drawer-ui.js)):**
  - Đưa `POST /server-ram` và `POST /server-ram-scan` lên plugin `st-lagfix-server`.
  - Tạo helper dùng chung `fetchPluginFirst` nhớ trạng thái `pluginAvailable`: khi tắt plugin chỉ dò 1 lần (hết bắn `404` lặp lại); lỗi `404` dạng JSON hợp lệ từ plugin (như thiếu file) không làm tắt cờ plugin.
  - Chuyển toàn bộ 5 file client (`st-v8-ext-loader.js`, `st-v9-fetch-shield.js`, `st-v9-wi-client.js`, `st-v9-preset-mirror.js`, `server-ram-panel.js`) sang helper chung; dọn bỏ `normalizeDrawerHandle` thừa trong `drawer-ui.js`.
- **Gom metadata/predicate/inspector thành `PatchUnit` sâu & mở rộng `structural-patcher.mjs` (`A1`) ([patch-units.mjs](modules/patch-units.mjs), [core-patch-inspector.mjs](modules/core-patch-inspector.mjs), [patch-registry.mjs](modules/patch-registry.mjs), [structural-patcher.mjs](modules/structural-patcher.mjs)):**
  - Đưa `applyAnchorReplacements` vào `modules/structural-patcher.mjs` và bổ sung dự phòng token-level cho các neo dễ vỡ trong các patcher lớn.
  - Gom 22 đơn vị vá lõi vào `CORE_PATCH_UNITS`, suy diễn động `PATCH_INSPECTOR_STATUS_KEY` và rút gọn `core-patch-inspector.mjs` từ `978` xuống `< 160` dòng.
  - Chuyển `modules/patcher.mjs` và test nội bộ sang import trực tiếp các patcher lá; giữ tạm 4 file cầu nối mỏng thêm 1 bản minor (đã đánh dấu `@deprecated`) để an toàn cho nhánh cộng tác viên.
- **Kiểm tra nâng cấp Lorebook `409 characterFilter_schema_migration` ([worldinfo-server-patch.mjs](modules/patches/worldinfo-server-patch.mjs), [core-patch-specs.mjs](modules/core-patch-specs.mjs)):**
  - Phát hiện và tự nâng cấp các máy đã vá `src/endpoints/worldinfo.js` từ bản `v11.5.1` còn thiếu lá chắn `409 characterFilter_schema_migration` trong `/edit-entry`.
- **Thêm công tắc `Tạm dừng animation lặp khi đang cuộn` (mặc định TẮT) ([index.js](extensions/ST-SpeedBoost/index.js), [drawer-ui.js](extensions/ST-SpeedBoost/drawer-ui.js), [chat-viewport.js](extensions/ST-SpeedBoost/chat-viewport.js)):**
  - Người dùng muốn giữ nguyên hiệu ứng khi cuộn thì để mặc định TẮT; máy yếu hoặc thẻ nặng có thể bật công tắc `⏸️ Tạm dừng animation lặp khi đang cuộn` trong **Extensions → ST-SpeedBoost** để tạm dừng animation lặp vô hạn (cả Shadow DOM & `<iframe>`) khi đang cuộn và tự chạy lại ngay khi dừng hoặc tắt công tắc.
- **Kiểm thử:** Thêm `P162`, `P163`, `P164`; cập nhật `P159`/`P160`/`P161`.

## v11.7.4 (2026-12-21) — Giữ Tạm Dừng Animation Theo Nhịp Cuộn Dài, Quét Đủ Shadow DOM Trực Tiếp, Nâng Cấp Lite GPU Tùy Chọn & Nhắc Cờ Edge

- **Giữ WAAPI pause/resume theo nhịp cuộn dài `heavyScrolling` (~`950 ms`) thay vì `140 ms` ([chat-viewport.js](extensions/ST-SpeedBoost/chat-viewport.js)):**
  - Khi người dùng lăn chuột theo từng nấc cách nhau ~`200 ms`, mốc `140 ms` khiến animation lặp vô hạn bị dừng rồi chạy lại liên tục giữa hai nấc cuộn, kéo vọt chi phí `Paint` và `UpdateLayoutTree`. Chuyển sang giữ tạm dừng suốt nhịp `heavyScrolling` (`950 ms`) và chỉ chạy lại khi dừng cuộn hẳn.
- **Quét trước các host Shadow DOM trực tiếp của `document.body` ([chat-viewport.js](extensions/ST-SpeedBoost/chat-viewport.js)):**
  - Quét thẳng `body.children` kiểm tra `shadowRoot` (với ngân sách riêng `500` nút cho shadow con) trước khi duyệt sâu cây light-DOM (`2.000` nút), để các widget gắn cuối `<body>` không bị bỏ sót khi các phần tử đứng trước có quá nhiều nút con.
- **Nâng cấp tùy chọn `Chế độ Lite giảm tải GPU` (mặc định TẮT trên PC) ([style.css](extensions/ST-SpeedBoost/style.css), [drawer-ui.js](extensions/ST-SpeedBoost/drawer-ui.js)):**
  - Khi người dùng chủ động bật, `html.st-mobile-lite` sẽ tắt thêm `box-shadow`, `text-shadow` và `filter` (gồm `drop-shadow` / `brightness`) bên trong `#chat .mes *` cùng pseudo-element `::before`/`::after` để giảm áp lực rasterize trên trình duyệt bị khựng bóng đổ.
- **Nhắc cờ `edge://flags` tự động cho Microsoft Edge trên Windows ([browser-audit.mjs](modules/browser-audit.mjs), [dashboard-model.mjs](public/js/dashboard-model.mjs)):**
  - Bổ sung cảnh báo `EDGE_SKIA_GRAPHITE_ADVISORY` (severity `warning`, bật `suggestSkia`) khi quét Microsoft Edge trên Windows nếu `Local State` chưa tắt `Skia Graphite` (`Disabled`) và cố định `Choose ANGLE graphics backend` = `D3D11` (lưu ý không chọn `D3D11 WARP`).
- **Tài liệu:** Lưu kế hoạch kiến trúc đã chốt `v11.8.0` tại [V11.8_ARCHITECTURE_PLAN.md](docs/V11.8_ARCHITECTURE_PLAN.md).
- **Kiểm thử:** Cập nhật `P159`/`P160` theo nhịp `heavySettleMs`, thêm `P161` ([frontend-sidecars.test.mjs](tests/frontend-sidecars.test.mjs)).

## v11.7.3 (2026-12-21) — Tạm Dừng Sâu Animation Lặp Vô Hạn Trong Shadow DOM & `<iframe>` Tin Nhắn

- **Mở rộng WAAPI pause/resume xuống Shadow DOM mở và `<iframe>` cùng nguồn trong `#chat` ([chat-viewport.js](extensions/ST-SpeedBoost/chat-viewport.js)):**
  - Bản `v11.7.2` chỉ gọi `document.getAnimations()` nên bỏ sót các animation lặp vô hạn nằm trong Shadow DOM (ngoài trang chính hoặc trong `.mes`) và trong `<iframe>` tin nhắn — vốn vẫn kích hoạt bão `Paint` liên tục khi cuộn.
  - `ScrollActivityScheduler` nay lưu cache danh sách host Shadow DOM (quét lại tối đa mỗi 5s hoặc khi đổi chat qua `resetForChatChange()`, bỏ qua `.mes` đã ảo hóa `content-visibility: auto`, giới hạn nút quét `2.000` body + `4.000` `#chat`) và gọi `getAnimations()` an toàn (kèm `try/catch` chống lỗi cross-origin) trên từng `shadowRoot` mở và `iframe.contentDocument` trong `#chat`. Chỉ tạm dừng animation `iterations === Infinity` đang chạy khi `st-smooth-gpu` bật, rồi tự chạy lại khi dừng cuộn.
- **Kiểm thử:** Thêm test hồi quy `P160` ([frontend-sidecars.test.mjs](tests/frontend-sidecars.test.mjs)) xác minh pause/resume đa tầng (Document, body Shadow DOM, active `#chat .mes` Shadow DOM lồng nhau, same-origin `#chat` iframe), bỏ qua `.mes` ảo hóa / animation hữu hạn / iframe cross-origin và làm mới cache khi đổi chat.

## v11.7.2 (2026-12-21) — Gỡ Chặn GPU Compositor Scroll (`dom-handlers.js`, `utils.js`) & Tạm Dừng Animation `#chat` Đúng Lúc Cuộn

- **Gỡ listener `wheel { passive: false }` toàn cục ở lõi SillyTavern ([frontend-render-patch.mjs](modules/patches/frontend-render-patch.mjs), [core-patch-inspector.mjs](modules/core-patch-inspector.mjs), [core-patch-specs.mjs](modules/core-patch-specs.mjs)):**
  - `public/scripts/dom-handlers.js` mặc định gắn `document.addEventListener('wheel', ..., { passive: false })` vĩnh viễn chỉ để chỉnh ô `<input type="number" step>`, khiến trình duyệt buộc tạo vùng chặn `WheelEventHandler` phủ kín toàn bộ `#chat` và kéo luồng cuộn về main thread (`HitTest` / `EventDispatch` / `Commit`).
  - Đổi sang gắn lười (`_stLazyInputWheelV1172`): chỉ gắn listener `wheel` đúng khi người dùng focus vào ô số có `step`, tự gỡ ngay khi `focusout` hoặc `window.blur` — giữ nguyên hành vi lăn chuột trên ô số, trả lại GPU compositor scroll cho `#chat`.
- **Chuyển `addLongPressEvent` sang passive touch listener ([frontend-render-patch.mjs](modules/patches/frontend-render-patch.mjs)):**
  - `public/scripts/utils.js` trước đó gắn `touchstart { passive: false }` toàn cục (trong khi `event.preventDefault()` nằm trong `setTimeout(500)` nên vốn không còn tác dụng ở trình duyệt) và `touchmove` không khai báo `passive: true`.
  - Đổi cả hai sang `{ passive: true }` (`_stPassiveLongPressV1172`) để bỏ vùng chặn `TouchEventHandler` trên `#chat`.
- **Tạm dừng animation lặp vô hạn bằng Web Animations API (`document.getAnimations()`) không gây recalc style toàn trang ([chat-viewport.js](extensions/ST-SpeedBoost/chat-viewport.js), [style.css](extensions/ST-SpeedBoost/style.css)):**
  - Tránh bật/tắt class toàn cục lên `#chat .mes *` (vì sẽ ép trình duyệt quét lại style hàng nghìn nút DOM mỗi lần bắt đầu/dừng cuộn). Thay vào đó, `ScrollActivityScheduler` chỉ tạm dừng đúng các animation lặp vô hạn (`iterations === Infinity`) đang chạy trong `140 ms` khi đang cuộn (`uiChatScrolling`), giữ nguyên animation hữu hạn và các animation đã tạm dừng sẵn, rồi tự khôi phục khi dừng cuộn (giữ rule CSS cũ làm fallback nếu thiếu `getAnimations`). Không đổi màu, `opacity`, `filter`, `shadow` hay ClearType.
  - Gỡ `will-change: height` vô hiệu trên `#chat details.custom-thinking-description` (`will-change: auto !important;`).
- **Kiểm thử:** Cập nhật `P157` (không dùng bộ chọn rộng `#chat .mes *` trên `st-active-scroll`), thêm test hồi quy `P159` ([frontend-sidecars.test.mjs](tests/frontend-sidecars.test.mjs)) kiểm tra LF/CRLF, parity, idempotency, runtime `focusin`/`focusout`/`blur`, WAAPI pause/resume theo `st-smooth-gpu` và `will-change: auto`.

## v11.7.1 (2026-12-21) — Cảnh Báo Hồ Sơ Tắt Tối Ưu Cuộn, Mở Rộng `loading="lazy"` Ảnh & Ghi Nhận Khựng Nhẹ `100–349 ms`

- **Cảnh báo cấu hình cuộn bị tắt riêng trên từng hồ sơ trình duyệt ([drawer-ui.js](extensions/ST-SpeedBoost/drawer-ui.js), [style.css](extensions/ST-SpeedBoost/style.css)):**
  - Nếu hồ sơ Edge/Chrome đang lưu `localStorage` tắt bất kỳ mục nào trong 3 công tắc lõi (`content-visibility: auto`, `Dựng lười <iframe>`, `Smooth GPU`), bảng **ST-SpeedBoost** hiện cảnh báo rõ lý do có thể giật hơn hồ sơ mặc định kèm nút **`⚡ Bật lại cấu hình mượt mặc định`** (1-click khôi phục).
- **Mở rộng `applyLazyChatMedia` an toàn ([chat-viewport.js](extensions/ST-SpeedBoost/chat-viewport.js)):**
  - Bổ sung `img[src*="/thumbnail?"]`, `img[data-full-src]`, `.st-chatu8-image-container img`, `.chatu8-image-container img`, `[data-chatu8-img] img` để gắn `decoding="async"` và `loading="lazy"` trên tin nhắn cũ — giữ nguyên `src`/`data-full-src` (không đụng nút zoom/xóa của `st-chatu8`, `P127`) và không ép `lazy` lên 2 tin mới nhất.
- **`LagLog` ghi nhận khựng nhẹ `100–349 ms` không làm phiền ([profiler.js](extensions/ST-SpeedBoost/profiler.js)):**
  - Nâng `ST-LagProfiler` lên `v1.4.5`: âm thầm ghi tối đa `80` đợt `LoAF` `100–349 ms` vào mục `[3b]` trong file `.log` xuất ra (kèm script đầu bảng) mà **không** bật popup toast đỏ (popup vẫn chỉ nổ khi đứng thật `>= 500 ms`).
- **Dọn thông tin phần cứng & tên thẻ riêng tư trong tài liệu:**
  - Loại bỏ tên GPU, độ phân giải/tần số quét màn hình cụ thể và tên thẻ cá nhân khỏi `docs/` và `CHANGELOG.md` (thay bằng mô tả trung tính).
- **Kiểm thử:** Thêm test hồi quy `P158` ([frontend-sidecars.test.mjs](tests/frontend-sidecars.test.mjs)).

## v11.7.0 (2026-12-21) — Đại Tu Kiến Trúc Cuộn Thẻ Nặng (`C4 → C2 → C1 → C3 → C5`), Phẳng Hóa Màu Ngoài `#chat` & Kiểm Chứng Edge `159` / Chrome `140`

- **Phẳng hóa màu ngoài `#chat` (không đụng 1% đến Regex / độ đẹp trong `#chat .mes *`) ([style.css](extensions/ST-SpeedBoost/style.css)):**
  - Thay `filter: grayscale(0.5)` / `brightness(...)` / `drop-shadow(...)` của ST lõi trên khung ngoài `#chat` (`.menu_button`, `.menu_button_icon`, `.right_menu_button`, `.inline-drawer-icon`, `input[type="checkbox"]`, `input[type="range"]`, `.neo-range-slider`, `.tag`, `.editor_maximize`, `.checkbox_label`, `.drag-grabber`, `.ch_fav_icon`, `.prompt_order .disabled`, `.fa-solid`) bằng màu phẳng — giảm số phần tử `filter:` từ **`2,204 → 207–219` (`−90.1%` đến `−90.6%`)**; `IN_FILTERS` trong `#chat .mes` bằng `0` trên `Thẻ nặng A` / `Thẻ nặng B`.
  - Đổi `.world_entry.disabledWIEntry` từ `opacity: 0.45` sang màu chữ/viền xám phẳng (`opacity: 1`), khôi phục độ tương phản khi hover/focus.
  - Tạm dừng animation của các widget nổi ngoài `#chat` (`#lhlv-fab`, `#lhlv-fab *`, `.acu-desk-pet__body`, `.fab-art-img`, `.fab-upd-dot.show`, `[class*="lhf-"]`, `#st-steady-read-pill`) đúng lúc đang cuộn (`html.st-active-scroll`) — giảm `Layout` tới **`−86%`** (`303 → 42–43` trên `Thẻ nặng A`, `39–40` trên `Thẻ nặng B`), dừng cuộn chạy lại bình thường. Giữ nguyên độ nét Windows LCD ClearType (`P52`, không bật `will-change: scroll-position` trên `#chat`).
- **`ScrollActivityScheduler` & chống bỏ đói `content-visibility: auto` ([chat-viewport.js](extensions/ST-SpeedBoost/chat-viewport.js), [st-v8-settings-client.js](templates/st-v8-settings-client.js)):**
  - Gom toàn bộ khóa cuộn/hẹn giờ rời rạc vào `createScrollActivityScheduler()` dùng generation token, tách khóa hover UI (`140 ms`) khỏi thời gian chờ việc nặng (**`HEAVY_IDLE_SETTLE_MS = 950 ms`** để lăn chuột chậm cách nhịp không bị khựng giữa chừng), đổi `markChatScroll()` sang mốc `lastScrollTs` (bỏ hủy/tạo timer liên tục mỗi frame), bỏ ép `unlock()` `0 ms` khi bấm giữ thanh cuộn (`pointerdown`/`mousedown`), đổi `instanceof` sang kiểm tra an toàn cross-realm (`nodeType === 1`).
  - Vá lỗi thật khiến `chat-dai-49-tin.jsonl` (`49` tin nhắn, `69,618` node, `496,127 px`) bị **`cvAuto = 0`**: thêm `scheduler.hasJob('mes-virt')` và `settleMs: 16` để mutation của thẻ không bỏ đói job ảo hóa (`0/43 → 43/43` tin cũ ảo hóa + `21` khung iframe ngủ đông!), kèm tự đo lại chiều cao theo lô cho tin cũ dirty khi ảnh tải xong.
  - Cập nhật `yieldSlice()` trong `st-v8-settings-client.js` tiếp tục nhường tối đa `2.7s` khi đang cuộn dài (không quay lại băm `settings.json` giữa lúc cuộn).
- **`ChatIframeLifecycle` & vá 2 lỗi xuyên seam ([chat-viewport.js](extensions/ST-SpeedBoost/chat-viewport.js), [st-v9-iframe-scheduler.js](templates/st-v9-iframe-scheduler.js)):**
  - Hợp nhất `io` và `chatMesVpObs` thành 1 `IntersectionObserver` duy nhất có `root: #chat`.
  - Bọc thêm `Element.prototype.removeAttribute('srcdoc')`, xuất adapter `cancelQueued` (`__ST_V9_CANCEL_TH_IFRAME__`) và `writeImmediate` (`__ST_V9_WRITE_TH_IFRAME_NOW__`) để tránh ghi đè `srcdoc` cũ lên iframe đã defer hoặc re-queue gây trắng khung khi khôi phục.
  - Đổ dữ liệu thật vào `dataset.stHibH` trong pha đọc `offsetHeight` lúc rảnh (`cacheIframeWrapHeightsBatch`, bỏ qua tin có `<pre>` chưa ẩn) để `.st-iframe-hibernated-wrap` không co về `0px`; phá vòng lặp write→read→write trong `deferIframesBatch`.
- **Gom 1 observer `#chat` duy nhất ([chat-viewport.js](extensions/ST-SpeedBoost/chat-viewport.js), [stream-steady-read.js](extensions/ST-SpeedBoost/stream-steady-read.js), [index.js](extensions/ST-SpeedBoost/index.js)):**
  - Cấp seam `onChatMutations(cb)` cho `stream-steady-read.js` (bỏ `MutationObserver` thứ hai lên `#chat`), và thu hẹp `applyLazyChatMedia(document)` lúc boot về `#chat`.
- **`ScrollBenchmarkHarness` ([scroll-benchmark.mjs](bug-hunter/scroll-benchmark.mjs), [cdp-driver.mjs](bug-hunter/cdp-driver.mjs), [12-st-live-browser-open-card-scroll-and-lag.scenario.mjs](bug-hunter/scenarios/12-st-live-browser-open-card-scroll-and-lag.scenario.mjs)):**
  - Tách module đo đủ 4 tốc độ (`ULTRA_SLOW_3px`, `SLOW_WHEEL_24px`, `MED_WHEEL_120px`, `FAST_WHEEL_420px`) kèm CDP Tracing CPU `ms/frame` headroom, sửa đọc `el.scrollHeight` gây reflow trong `rAF` (dùng `ResizeObserver`), và giữ số đo con lăn chuột thật trong kịch bản `#12`.
- **Kết quả đo thực tế (`màn hình Desktop (khóa VSync)`, `--disable-extensions`, [V11.7_SCROLL_PLAN.md](docs/V11.7_SCROLL_PLAN.md)):**
  - **`SLOW / MED / FAST` (18/18 lượt Edge `159` + Chrome `140`):** đều đạt **`≤ 2.06 ms/frame` (`485–2,128 FPS` headroom)** (`98–100 FPS` khóa sát trần màn `trần VSync`).
  - **`Thẻ nặng B` (`ULTRA_SLOW_3px`):** Edge **`90 FPS / 4.72 ms/f → 100 FPS / 3.09 ms/f` (`0` frame `> 20 ms`, `0` nhảy `scrollHeight`, `layout = 39`)**; Chrome `99 FPS / 3.30 ms/f` (`0` frame `> 20 ms`).
  - **`Thẻ nặng A` (`3` tin):** Edge `SLOW` **`100 FPS / 1.56 ms/f`**, `MED` **`100 FPS / 1.66 ms/f`** (`0` frame `> 20 ms`), `ULTRA_SLOW_3px` **`96 FPS / 2.85 ms/f`** (Chrome `89 FPS / 3.69 ms/f`).
  - **`chat-dai-49-tin.jsonl` (`49` tin, `69.6k` node, `496k px`):** **`cvAuto = 43`, `hib = 21`**, Edge **`100 / 100 / 98 FPS`** (`1.85 / 1.50 / 1.68 ms/f`), Chrome **`100 / 100 / 100 FPS`** (`0` frame `> 20 ms` ở cả `SLOW/MED/FAST`). *(Ghi chú trung thực: `ULTRA_SLOW_3px` còn chịu chi phí từ script bên thứ ba `SillyTavernWordCount`, `JS-Slash-Runner` `hideAll`, `about:srcdoc` scroll listener của thẻ và `keyboard.js`; trên hồ sơ Edge thật có cài `Dark Reader` nên tắt riêng cho `127.0.0.1`.)*
- **Lộ trình & kiểm định:** Dời Phase 3 kiến trúc sâu (`A1–A3` + mục nhỏ `worldinfo.js` `409`) sang **`v11.8.0`** ([V11.6_PLAN.md](docs/V11.6_PLAN.md)); cập nhật `P58`, `P156`, bổ sung `P157`.

---

## v11.6.1 (2026-12-21) — Hotfix Hồi Quy Cuộn `v11.6.0` (Khởi Động `applyCssModes()` & Khoảng Nghỉ Xả Iframe Trên Edge/Chrome)

- **Khôi phục `applyCssModes()` ngay khi khởi động ([index.js](extensions/ST-SpeedBoost/index.js)):**
  - Sửa hồi quy của `v11.6.0` (vô tình làm rơi lệnh gọi `applyCssModes()` lúc khởi động khi thay `setInterval(250ms)` ở Phase 2), đảm bảo `html.st-smooth-gpu` / `html.st-cv-auto` được gắn ngay từ frame đầu.
  - Kéo dài chuỗi thử lại `bootBackoffDelays` từ `[300, 1000, 2500]` (`3.8s`) lên `[300, 600, 1200, 2000, 3000, 4000, 4000]` (`~15s`) để không trượt bước gắn giao diện khi thẻ/extension nặng khởi động chậm.
- **Giảm khựng cuộn liên tiếp trên thẻ nhiều iframe ([chat-viewport.js](extensions/ST-SpeedBoost/chat-viewport.js)):**
  - Bổ sung `hasPendingWake()`: khi có iframe cần đánh thức vào vùng nhìn thấy thì vẫn xử lý ngay (`0 ms`), còn tác vụ ngủ đông (`pendingHibernationMap`) và khôi phục lười (`pendingRestoreSet`) chờ đủ `380 ms` sau khi dừng cuộn (và `220 ms` trong `syncLazyIframeObservers` thay vì `40 ms`).
  - Gọi `cancelRestoreDrain()` và `cancelHibernationDrain()` ngay trong sự kiện `scroll` để các nhịp lăn chuột liên tiếp không bị chen ngang bởi đợt ngủ đông/nạp iframe.
- **Kiểm chứng thực tế trên Microsoft Edge `159` (`màn hình Desktop`, `Thẻ nặng A`, bánh xe chuột thật):**
  - `v11.6.0`: `COLD = 78 FPS / max 608.8 ms / 5 shJ`.
  - `v11.6.1`: **`COLD = 96 FPS / max 69.9 ms / 0 shJ`**, **`WARM = 99 FPS / max 59.9 ms / 0 shJ`** (tương đương `v11.5.2`: `97/99 FPS`).
  - Đã đối chiếu đảo thứ tự CSS (`BASE_1/2/3` vs `OVERSCROLL_CONTAIN` vs `NO_CONTAIN` vs `CONTAIN_CHAT_ONLY`) trên Edge `159` với cả `Thẻ nặng A` và `Thẻ nặng B`: `BASE_2` đạt `100 FPS / max 10.1–10.2 ms / 0 gt15` nên giữ nguyên `contain: layout style` và không bật `will-change: scroll-position` (bảo toàn độ nét LCD ClearType).
- **Kiểm định:** Cập nhật unit test `P156` ([frontend-sidecars.test.mjs](tests/frontend-sidecars.test.mjs)), đồng bộ phiên bản `11.6.1`.

---

## v11.6.0 (2026-12-21) — Cuộn Mượt Thẻ Nặng, Tối Ưu ST `1.20.1+` & Node `26`, Event Gốc & Nền Cộng Tác `0 skipped`

- **Cuộn mượt trên thẻ nặng ([chat-viewport.js](extensions/ST-SpeedBoost/chat-viewport.js), [style.css](extensions/ST-SpeedBoost/style.css)):**
  - Chặn khôi phục `lazyIframes` và ngủ đông/đánh thức iframe (`toggleInChatIframeHibernation`) giữa lúc đang lăn chuột (`isChatActivelyScrolling`): xếp hàng chờ đến lúc dừng cuộn rồi xả mượt **1 iframe/frame** (`rAF`), đồng thời dãn nhịp đánh thức `_stScrollIdleWaiters` bằng `setTimeout` (`16 ms`/job) thay vì gọi đồng bộ trong `unlock()`.
  - Vá lỗi TavernHelper đóng băng chiều cao giả `247k–855k px` khi đo `<pre>` chưa ẩn (`#chat .TH-render > pre.hidden\! { display: none !important }` + `hasUnhiddenRawFrontendPre`), và giữ `contain: layout style` (không ép `content-visibility: auto` trên chat `<= 12` tin theo kết quả A/B 4 chế độ — mượt hơn cả lượt cuộn lạnh lẫn nóng).
  - Gỡ `filter: drop-shadow(...)` / `brightness(...)` / `grayscale(...)` thừa trên nút tin nhắn, ô chọn và thanh sửa tin trong `#chat` (giữ nguyên độ nét Windows LCD ClearType — không dùng `will-change: scroll-position` trên `#chat`).
  - Gắn `ResizeObserver` (debounce `200 ms`) lên `#chat` để tự đo lại chiều cao ảo hóa khi kéo `Chat Width` hoặc bật/tắt Custom CSS.
  - Sửa 2 lỗi thật ở bộ quét: `core-patch-inspector.mjs` giờ đọc thêm `diagnostics-telemetry.js` (hết báo sai `needs_patch` cho `patch_v9_wave1_foundation`), và `scan-checklist.mjs` đọc đúng `worldsStats.totalFiles` thay vì `worldsStats.count`.
- **Nền cộng tác, AI & CI (`0 skipped` trên mọi máy):**
  - Thêm [AGENTS.md](AGENTS.md) bản đồ ngắn gọn cho AI ở thư mục gốc và cập nhật [GLOSSARY.md](GLOSSARY.md) (mục 16–19).
  - Bỏ 4 chỗ gõ cứng phiên bản trong test (`PKG_VERSION`) và 6 chỗ gõ cứng `<thư mục SillyTavern>` (`resolveRealStDir()` / `resolveVanillaFixture()` + bộ fixture nhỏ gọn tại `tests/fixtures/st-vanilla/`).
  - Dọn worktree cũ `ST-LagFix-Optimizer-perf` và nhánh `perf/project-optimization`.
- **Phase 1 — ST `1.20.1+` Polish & Node `26` Hardening:**
  - Scanner ([st-workspace.mjs](modules/st-workspace.mjs), [scan-checklist.mjs](modules/scan-checklist.mjs)): đọc thêm `listen` / `enableUserAccounts` và hiển thị 3 thẻ gợi ý `info` (không trừ điểm sức khỏe) cho `privateAddressWhitelist`, trần upload `500 MB`, và sao lưu Lorebook `characterFilter` 1 chiều.
  - Bảo vệ delta save World Info ([worldinfo-server-patch.mjs](modules/patches/worldinfo-server-patch.mjs)): trả `409 { ok: false, fallbackFullSave: true }` nếu sắp ghi đè mảng `characterFilter` lên sách cũ dạng object trên đĩa, để client tự lưu toàn bộ 1 lần sạch sẽ.
  - Cải tiến `comfyBreaker` ([st-v9-cdn-cache.js](templates/st-v9-cdn-cache.js)): giảm cooldown từ `5 phút` xuống `45s`, không khóa với `403` (kèm nhắc `privateAddressWhitelist`), hỗ trợ `?force=1` / header `x-st-comfy-retry: 1`, và đặt route sau `setupPrivateEndpoints(app)` ([wave-network-plugin-patch.mjs](modules/patches/wave-network-plugin-patch.mjs)).
  - Chặn nghẽn tìm kiếm all-chats ([st-sqlite-store.js](templates/st-sqlite-store.js), [sqlite-index-patch.mjs](modules/patches/sqlite-index-patch.mjs), [chats-buffer-server-patch.mjs](modules/patches/chats-buffer-server-patch.mjs)): giới hạn index lạnh mỗi lượt (`≤ 40` file / `250 ms`), phần dư chạy nền theo lô `15` file; bổ sung pool quét song song theo lô `8` cho ST `1.20.1`.
  - Node `26` built-in hardening: nén Zstd/Gzip bất đồng bộ có gộp job (`getCompressedBufferAsync` trong [st-v8-http-engine.js](templates/st-v8-http-engine.js)), chuyển 4 chỗ `crypto.createHash` sang `crypto.hash()` có fallback Node `22`, và bật `{ defensive: true }` có feature-detect cho `node:sqlite`.
- **Phase 2 — Event gốc ST `1.20.0+` & Tách `runtime-guards.js`:**
  - Ưu tiên `ctx?.isGenerating?.()` ([stream-steady-read.js](extensions/ST-SpeedBoost/stream-steady-read.js)), `POPUP_OPENED`/`POPUP_CLOSED` ([editor-booster.js](extensions/ST-SpeedBoost/editor-booster.js)), `OAI_PRESET_SAVED`/`OAI_PRESET_CHANGED_AFTER` ([st-v9-preset-mirror.js](templates/st-v9-preset-mirror.js)), và theo dõi `#custom-style` + `THEME_UPDATED`/`BACKGROUND_CHANGED` ([st-v9-closed-dom.js](templates/st-v9-closed-dom.js), [index.js](extensions/ST-SpeedBoost/index.js)) kèm fallback ST `<= 1.19`.
  - Tách nhóm theo dõi & chẩn đoán (`installTabRamWarning`, `createPerfHudController`, `createTelemetryReporter`, `classifyTabResetEvent`, `installTabResetForensics`) sang [diagnostics-telemetry.js](extensions/ST-SpeedBoost/diagnostics-telemetry.js) (re-export từ [runtime-guards.js](extensions/ST-SpeedBoost/runtime-guards.js) để giữ tương thích 100%).
  - Thay vòng lặp `setInterval(250ms)` khởi động trong [index.js](extensions/ST-SpeedBoost/index.js) bằng event `APP_READY`/`APP_INITIALIZED` + timer lùi bậc đơn (`300 / 1000 / 2500 ms`).

---

## v11.5.2 (2026-12-21) — Vá Triệt Để Màn Hình Đen Khi Nâng Cấp ST (`st-v8-sw.js`) & Đồng Bộ `saveChat()` / `clearChat()` Cho ST `1.20.1`

- **Vá lỗi màn hình đen trống khi nâng cấp SillyTavern (vd `1.19.1 → 1.20.1`) ([st-v8-sw.js](templates/st-v8-sw.js)):**
  - Service Worker nay chủ động đối chiếu `/api/plugins/st-lagfix-server/asset-manifest` (fallback `/api/st-v8/asset-manifest`) ngay khi mở/tải lại trang (`navigate`) và khi kích hoạt (`activate`), tự xóa sạch bucket cache phiên bản cũ trước khi trả bất kỳ file `/scripts/*.js` hay `/style.css` nào.
  - Nếu không xác minh được manifest mới từ server, Service Worker đi thẳng qua mạng thay vì trả file cache cũ gây lỗi lệch ES module (`#preloader` đứng tối).
  - Bổ sung test hồi quy `P155` ([frontend-sidecars.test.mjs](tests/frontend-sidecars.test.mjs)) và kiểm chứng sống tự phục hồi trên `<thư mục SillyTavern>` (`1.20.1`) khi giả lập cache hỏng `1.19.1`.
- **Đồng bộ khóa chụp nhanh `saveChat()` & `clearChat()` cho ST `1.20.1` ([chats-buffer-client-patch.mjs](modules/patches/chats-buffer-client-patch.mjs), [chat-and-save-safety.test.mjs](tests/chat-and-save-safety.test.mjs)):**
  - Giữ trọn vẹn `characterId`, `chatId`, `isLoadStarted`, `isChatLoading` mới của ST `1.20.1` trong khi vẫn chụp nhanh `_stSnapChar` / `_stSnapAvatar` / `_stSnapCharName` để chống ghi nhầm khi đổi thẻ nhanh.
  - Bọc thêm khóa `_stIsClearingChat` cho `clearChat()` bản ST `1.20.1` (giữ nguyên `chat.length = 0; isChatLoading = true; chatLoadCount++;` ở đầu hàm), và cập nhật `P121` nhận diện cả `export async function readFirstLine` gốc của ST `1.20.0+` (`PR #6472`).

---

## v11.5.1 (2026-12-21) — Tương Thích Hoàn Toàn SillyTavern `1.20.0 / 1.20.1`, Tăng Tốc Pipeline 3×–7× & Vá 2 Lỗi Ẩn P0

- **Tương thích trọn vẹn SillyTavern `1.20.0` / `1.20.1` (`26/26` áp dụng thành công, kiểm thử sống trên trình duyệt thật):**
  - **World Info `characterFilter` (`PR #5666`):** Hỗ trợ đầy đủ cả định dạng mảng mới `[{ type, name, state }]` lẫn object cũ (`<= 1.19`) trong [st-v9-wi-client.js](templates/st-v9-wi-client.js), [st-v9-wi-pager.js](templates/st-v9-wi-pager.js) và [worldinfo-client-patch.mjs](modules/patches/worldinfo-client-patch.mjs); giữ nguyên `migrateCharacterFilter(entry)` và `migrateWorldInfoData(name, data)` cùng bộ chọn 3 `<optgroup>`.
  - **Bảo mật & endpoint lõi:** Giữ nguyên lời gọi `setUserFileHeaders(filePath, res)` trong `src/users.js`, hỗ trợ `clientRelativeUrl(...)` trong `assets.js` & `sprites.js`, hỗ trợ kiểm tra symlink `realpathSync` (`PR #6369`), giữ nguyên `removeOldBackups` (`#6343`) và `async readFirstLine` (`#6472`).
  - **Chat, UI & Config `1.20.1`:** Tương thích `startChatLoad()` / `isStale()` / `reloadAfterChatLoadError`, `saveChatConditional({ newChat })`, `doNewChat` (`isOpenOutdated()`), dòng lý do `chat.is_empty`, `chat.splice(...)`, `import { Fuse, DOMPurify, yaml } from '../lib.js'` (`openai.js`), `messageFormatting` depth cho tin nhắn ẩn (`PR #6455`), `/api/chats/search` tìm toàn bộ chat (`PR #6428`), và `parseConfigYaml` đọc thêm `privateAddressWhitelist.mode`, `forwardedHeaders.trustedProxies`, `uploads.maxFileSizeMb`.
  - **Đã kiểm chứng sống trên SillyTavern `1.20.1` thật (Chromium headless):** `plugin /health` `200 OK` (`16` route), `Custom CSS toggle` (`#customCSSEnabled`), `side panel` rộng ở `1440×900` (`--sheldWidth: 100vw`), `World Info characterFilter` 3 `<optgroup>`, và `POST /api/chats/search` `200 OK` với **0 lỗi JS / HTTP**.
- **Tăng tốc Pipeline tối ưu của chính công cụ (đo trực tiếp trên mã nguồn ST `1.20.1` thật):**
  - `apply1` (vá lần đầu): **`6,494.6 ms → 2,069.0 ms`** (**−68.1%, nhanh 3.14×**; `20/6 lỗi → 26/0 lỗi`).
  - `apply2_idempotent` (chạy lại): **`3,197.8 ms → 443.6 ms`** (**−86.1%, nhanh 7.21×**).
  - `runDryRunPreflight`: **`6,747.3 ms → 2,209.7 ms`** (**−67.3%, nhanh 3.05×**).
  - `deployTemplateSidecars`: **`1,751.1 ms → 543.9 ms`** (**−68.9%, nhanh 3.22×**); `deploySpeedBoostFiles`: **`449.6 ms → 167.3 ms`** (**−62.8%, nhanh 2.69×**).
  - Batch `patchJsFile()` theo file (1 lần đọc / 1 lần ghi / 1 lần `node --check` mỗi file), memoize `inspectCorePatches()`, async pool cho `scanner.mjs` (event-loop lag tối đa giảm `−84.9%`), và fallback cấu trúc bằng `structural-patcher.mjs`.
- **Vá 2 lỗi ẩn P0 & lỗi Windows `P23`:**
  - **Khôi phục SQLite Chat FTS5 ([st-sqlite-store.js](templates/st-sqlite-store.js)):** Xóa đoạn code Worldbook dán nhầm gây `ReferenceError` trong `syncAndSearchChats()`, giúp tìm kiếm chat siêu tốc FTS5 hoạt động trở lại (kèm unit test hồi quy).
  - **Thêm giới hạn chờ `AbortSignal.timeout(15000)` cho tải CDN ([st-v9-cdn-cache.js](templates/st-v9-cdn-cache.js)):** Tránh kẹt yêu cầu vĩnh viễn trong `inFlight` khi máy chủ ngoài bị treo (kèm unit test).
  - **Sửa lỗi Windows `P23` ([chat-cleaner.mjs](modules/chat-cleaner.mjs)):** Đợi sự kiện `'close'` cả `rsTail` & `ws` trước khi `renameSync` để hết lỗi `EPERM`.
- **Kiến trúc & Plugin v10:**
  - Chuyển client ưu tiên gọi Plugin `st-lagfix-server` (giữ nguyên fallback `404` khi tắt plugin) và mirror 9 route độc lập (`/presets-etags`, `/quick-replies-list`, `/worldinfo-names`, `/host-ram`, `/server-ram-clear`, `/sqlite-clear`, `/sqlite-fts`, `/sqlite-vault-list`, `/sqlite-vault-restore`).
  - Tách 3 file patch lớn theo đúng chức năng (giữ nguyên export cũ), tách [foreign-var-classifier.mjs](modules/foreign-var-classifier.mjs) gỡ phụ thuộc ngược từ `modules/` sang `templates/`, bổ sung JSDoc `@typedef` (giữ nguyên `0 npm install`).
  - Lập sẵn lộ trình kiến trúc đợt tiếp theo trong [docs/V11.6_PLAN.md](docs/V11.6_PLAN.md).

---

## v11.5.0 (2026-12-20) — Lá Chắn `console.log` Đa Tầng, Cảnh Báo Sớm RAM Tab & Radar Phát Hiện Rò Rỉ `Out of Memory`

- **Lá chắn `console.log` đa tầng luôn giữ lớp ngoài cùng ([runtime-guards.js](extensions/ST-SpeedBoost/runtime-guards.js), [index.js](extensions/ST-SpeedBoost/index.js), [drawer-ui.js](extensions/ST-SpeedBoost/drawer-ui.js)):**
  - Dùng `Object.defineProperty` getter/setter (`window.__ST_CONSOLE_LOG_GUARD__`) để tự bọc lại mọi script nạp sau (như `App Terminal Debug`, `kaiz-collection`, `SoliUmbra`) trước khi chúng kịp nhân bản chuỗi log lớn vào bộ nhớ tab.
  - Tự đẩy log WorldBook `[WorldBook] Processed globalLore and charLore entries` `> 50 KB` (từ `st-chatu8-BREAK`) sang `console.debug` và cắt gọn mọi đối số chuỗi khác `> 256 KB` xuống bản xem trước `240` ký tự kèm ghi chú dung lượng đã cắt; giữ nguyên log ngắn bình thường. Có thể bật/tắt bằng ô tích `prefs.consoleLogGuard` (mặc định: BẬT) trong `ST-SpeedBoost`.
- **Cảnh báo sớm trước khi chạm trần RAM tab ~4 GB ([runtime-guards.js](extensions/ST-SpeedBoost/runtime-guards.js), [index.js](extensions/ST-SpeedBoost/index.js), [drawer-ui.js](extensions/ST-SpeedBoost/drawer-ui.js)):**
  - Bổ sung `installTabRamWarning` (`window.__ST_TAB_RAM_GUARD__`) kiểm tra `performance.memory` mỗi `15 giây` (bỏ qua khi tab ẩn hoặc đang streaming), nhắc nhẹ bằng `toastr.warning` (hoặc thanh nổi `#st_sb_ram_warn_banner` nếu thiếu `toastr`) khi vượt `min(2600 MB, 65% limit)` (để người dùng kịp lưu chat & F5 trước lỗi `Out of Memory`), không tự reload; có thời gian nghỉ `180 giây` và chỉ nạp lại cảnh báo khi RAM hạ dưới `85%` ngưỡng. Bật/tắt qua `prefs.tabRamWarn` (mặc định: BẬT).
- **Mở rộng Radar phát hiện nguy cơ rò rỉ RAM & trùng lặp (chỉ đọc) ([heavy-radar.mjs](modules/heavy-radar.mjs)):**
  - Tự phát hiện 4 nhóm rủi ro mới mà không tự sửa/tắt file bên thứ ba: `st-chatu8-BREAK` (kiểm tra `index.js` xem có `JSON.stringify` WorldBook vào `console.log` và nhắc bản `st-chatu8` mới hơn nếu có), script chặn `console.log` nguy hiểm (`App Terminal Debug`, `DebugData.consoleLogs`), cặp extension + thư mục Global Script trùng lặp (ví dụ `kaiz-collection` ↔ `@Kaiz Collection`), và script TavernHelper đang tắt nhưng nặng `>= 1 MB` làm phình `settings.json`.
- **Kịch bản Bug Hunter `#42` & kiểm định ([42-st-live-console-oom-guard.scenario.mjs](bug-hunter/scenarios/42-st-live-console-oom-guard.scenario.mjs), [bug-hunter/public/index.html](bug-hunter/public/index.html), [bug-hunter/run.mjs](bug-hunter/run.mjs)):**
  - Bổ sung kịch bản kiểm thử sống `#42` giả lập script bọc đè `console.log` sau `ST-SpeedBoost`, xác nhận lọc WorldBook, cắt log `> 256 KB`, giữ log ngắn và kiểm tra `window.__ST_TAB_RAM_GUARD__.checkNow()`.
  - Sửa `destroy()` của `installConsoleLogShield` xóa thuộc tính riêng nếu `console.log` gốc kế thừa từ prototype; thêm unit test `P153`, nâng phiên bản đồng bộ `11.5.0` (SemVer minor).

---

## v11.4.9 (2026-12-19) — Tìm Kiếm Từ Khóa Kho Card Siêu Tốc O(N), Vá Lỗi Khôi Phục EJS Ultra-Lite & Dọn Kiến Trúc Gói Đầy Đủ

- **Loại bỏ nghẽn `Fuse.js` (`67–441 ms`/phím trên 112 thẻ nặng) trong kho nhân vật ([st-v9-wi-client.js](templates/st-v9-wi-client.js), [waves-v8-v9-v10.mjs](modules/patches/waves-v8-v9-v10.mjs), [core-patch-specs.mjs](modules/core-patch-specs.mjs)):**
  - Bổ sung `fastSearchEntitiesUI` dùng `WeakMap` cache theo đối tượng thẻ, chuẩn hóa bỏ dấu tiếng Việt (`đ → d`), giới hạn an toàn trường dài (`alternate_greetings`, `first_mes`, `description`, `creator_notes`), hỗ trợ bắt lỗi chính tả nhẹ (`boundedLevenshtein`) trên tên & tag để không treo khi gõ từ khóa 0 kết quả; giữ tương thích 100% khi dùng toán tử mở rộng Fuse (`'`, `^`, `$`, `!`, `|`).
- **Xóa double-debounce (`300+100 ms → 140 ms`) & ngừng dựng lại 5 danh sách Tag + `favsToHotswap` + `updatePersonaConnectionsAvatarList` mỗi lần gõ tìm ([waves-v8-v9-v10.mjs](modules/patches/waves-v8-v9-v10.mjs), [core-patch-specs.mjs](modules/core-patch-specs.mjs), [core-patch-inspector.mjs](modules/core-patch-inspector.mjs)):**
  - Đánh dấu `_stFastCharSearchV1149`, hạ ngưỡng ảo hóa `_v9CharVirt` từ `48 → 24` để danh sách kết quả 25–48 thẻ vẫn ảo hóa mượt.
- **Vá lỗi Ultra-Lite quên khôi phục `EjsTemplate` khi tắt ([index.js](extensions/ST-SpeedBoost/index.js), [drawer-ui.js](extensions/ST-SpeedBoost/drawer-ui.js)):**
  - Lưu cả `EjsTemplate.compile_workers` và `EjsTemplate.cache_enabled` vào `st_speedboost_ultra_lite_prev` trước khi bật và trả lại đúng như cũ khi tắt; ghi chú rõ trên nút gạt Ultra-Lite.
- **Chuẩn hóa sở hữu sidecar, khớp cấu trúc bền hơn & dùng chung handler route ([core-patch-specs.mjs](modules/core-patch-specs.mjs), [waves-v8-v9-v10.mjs](modules/patches/waves-v8-v9-v10.mjs), [frontend-regex-patch.mjs](modules/patches/frontend-regex-patch.mjs), [st-v8-http-engine.js](templates/st-v8-http-engine.js), [st-v9-cdn-cache.js](templates/st-v9-cdn-cache.js), [st-v10-server-plugin.mjs](templates/st-v10-server-plugin.mjs)):**
  - Loại bỏ 9 khai báo sidecar lặp qua nhiều wave trong `CORE_PATCH_SIDECARS` (mỗi template có đúng 1 wave làm chủ).
  - Thay 6 chuỗi `settingsCandidates` (~130 dòng) bằng `findSaveSettingsTryBlock` dùng `findFunctionBlock`, giúp bền hơn trước thay đổi định dạng của ST.
  - Bổ sung `findGetRegexedStringLoop` dùng `findFunctionBlock` + kiểm tra 6 ràng buộc ngữ nghĩa (`markdownOnly`, `promptOnly`, `runOnEdit`, `minDepth`, `maxDepth`, `placement`).
  - Xuất `createAssetManifestHandler` và `createCdnCacheRequestHandler` dùng chung cho cả tuyến core-patch lẫn plugin v10.
- **Kiểm định:** Sửa stub `P148`, bổ sung `P149–P152`, nâng phiên bản đồng bộ `11.4.9`.

---

## v11.4.8 (2026-12-18) — Khóa Cột Chống Trống Regex `Global Scripts`, Đưa Kho Backup Ra Trang Chính & Công Tắc Backup Vĩnh Viễn

- **Vá lỗi cột Regex nhảy xuống 1 cột / trống trơn `Global Scripts` trong bảng Extensions ([frontend-regex-patch.mjs](modules/patches/frontend-regex-patch.mjs), [style.css](extensions/ST-SpeedBoost/style.css), [core-patch-specs.mjs](modules/core-patch-specs.mjs), [core-patch-inspector.mjs](modules/core-patch-inspector.mjs)):**
  - Nâng cấp bộ vá Tab Regex với đánh dấu `_stRegexLayoutLockV1148`: khóa `min-width: 0; max-width: 100%` trên `#extensions_settings`, `#extensions_settings2`, `#regex_container`, `.regex-script-container` và `.regex-script-label` (kèm `overflow-wrap: anywhere` cho `.regex_script_name`) để ngăn flexbox tự đẩy cột Regex xuống dưới cột `Tavern Helper` rồi tháo trắng toàn bộ dòng khi nhảy ngược lại lên trên; bổ sung chống tháo nhầm trong pha tái đo (`_calibrating`), thêm `ResizeObserver` và đồng bộ lại sau `260 ms` khi đóng/mở các ngăn kéo `.inline-drawer-toggle`.
- **Hiển thị `🛡️ Kho Backup Vĩnh Viễn` ngay trang chính ST-LagFix Optimizer & thêm công tắc Bật/Tắt tự động lưu Backup Vĩnh Viễn (mặc định: BẬT) ([index.html](public/index.html), [modals.mjs](public/js/modals.mjs), [main.mjs](public/js/main.mjs), [bug-hunter/public/index.html](bug-hunter/public/index.html), [bug-hunter/web-server.mjs](bug-hunter/web-server.mjs), [bug-hunter/run.mjs](bug-hunter/run.mjs)):**
  - Đưa toàn bộ bảng quản lý Backup Vĩnh Viễn (danh sách mốc, Khôi phục, Xóa thủ công, chỉnh trần MB/mốc, chỉnh số lượng mốc tối đa, nút Tạo ngay) ra ngay trang chính ST-LagFix Optimizer đồng bộ 2 chiều với hộp thoại Khôi Phục Backup.
  - Bổ sung tích chọn **Tự động lưu Backup Vĩnh Viễn** (mặc định BẬT, lưu bền vững trên trình duyệt) cho cả ST-LagFix Optimizer và Bug Hunter, nối vào tùy chọn `skipPermanentBackup` / `--skip-permanent-backup`.
- **Tự lưu file `.log` của Bug Hunter xuống thư mục `logs/` ngay khi chạy xong ([web-server.mjs](bug-hunter/web-server.mjs)):**
  - Tự động ghi `logs/ST-LagFix-BugHunter-*.log` khi phiên chạy hoàn tất và phục vụ lại file mới nhất qua `/api/report.log` khi mở lại tool sau khi lỡ đóng CMD.
- **Kiểm định:** Bổ sung `P147`, nâng phiên bản đồng bộ `11.4.8`.

---

## v11.4.7 (2026-12-18) — Gộp Nạp Iframe Card Nặng & Mở Rộng Giãn Đoạn Stream

- **Chống chạy trùng nhiều đợt nạp iframe `TH-message--*` siêu nặng (`>= 200 KB`) khi mở card / đổi chat ([st-v9-iframe-scheduler.js](templates/st-v9-iframe-scheduler.js)):**
  - Bộ điều phối nay quản lý cả `TH-message--*` (giữ nguyên nạp tức thì với thanh trạng thái `< 200 KB`, không chặn `TH-message--` kể cả khi HTML có chữ `MagVarUpdate`), thêm độ trễ ổn định `220 ms` (trần chờ khi đang đổi chat `450 ms`) để tự hủy các đợt iframe Wave 1/2 bị tháo trước khi trình duyệt kịp biên dịch, ưu tiên dựng tầng mới nhất trước (`mesId` lớn nhất) và bỏ qua nạp lại khi cùng phần tử nhận y nguyên `srcdoc` trong vòng `4 giây`.
- **Mở rộng quy tắc giãn đoạn văn khi streaming ([st-v8-stream-renderer.js](templates/st-v8-stream-renderer.js), [style.css](extensions/ST-SpeedBoost/style.css)):**
  - Bổ sung selector `:is(story, response, prose) > p:last-child` và `> div > p:last-child` bên cạnh `<content>` và `<maintext>`.
- **Kiểm định:** Bổ sung `P146`, đồng bộ phiên bản `11.4.7`.

---

## v11.4.6 (2026-12-18) — Vá Giật Cuộn Tab Regex & Chống Đứng Khung Chat Khi Stream Card Nặng

- **Chống giật thu gọn/mở ra khi cuộn Tab Regex ([frontend-regex-patch.mjs](modules/patches/frontend-regex-patch.mjs), [core-patch-specs.mjs](modules/core-patch-specs.mjs), [core-patch-inspector.mjs](modules/core-patch-inspector.mjs)):**
  - Nâng cấp `_stRenderRegexWindows` & `_stSyncWindowRange` (`_stRegexSmoothVirtV1146`): đo chiều cao thực tế từng dòng `.regex-script-label` cộng `rowGap`, tính offset cộng dồn đồng nhất làm 1 nguồn chuẩn cho `minHeight`, ngưỡng ẩn/hiện (kèm vùng trễ `90 px` chống nhấp nháy mép) và spacer trên/dưới, bù `scrollTop` khi chiều cao ước lượng phía trên tinh chỉnh lại và sắp đúng thứ tự mục Global → Preset → Scoped như DOM thật của SillyTavern (giữ nguyên trần `<= 28` dòng DOM).
- **Chống đơ/không cuộn được khung chat khi stream Card chứa khối HTML > 1 MB ([st-v8-stream-renderer.js](templates/st-v8-stream-renderer.js), [stream-steady-read.js](extensions/ST-SpeedBoost/stream-steady-read.js)):**
  - Sửa lỗi `splitSafeStreamBlocks` nuốt nhầm dấu xuống dòng sau ```` ``` ```` đóng khối khiến block HTML `39 KB`–`1 MB` bị kẹt lại trong phần tail phải format lại liên tục; chống nhân bản DOM cho các block `>= 128 KB` trùng chữ ký trong lúc stream; thêm nhịp nghỉ thích ứng (`90–450 ms`) sau khung hình nặng (khi `isFinal` vẫn flush 0 ms trọn vẹn như gốc) và chặn `Steady-Read` chạy diff `outerHTML` lên payload `> 64 KB`, `<!DOCTYPE` hoặc `<iframe>`.
- **Kiểm định:** Bổ sung `P144`–`P145`, đồng bộ phiên bản `11.4.6`.

---

## v11.4.5 (2026-12-18) — Đợt 5 Tách Seam Quét Checklist Thuần & Bộ Đăng Ký Route HTTP Chống Trùng

- **Tách ranh giới đọc đĩa khỏi tổng hợp checklist trong [scanner.mjs](modules/scanner.mjs) & [scan-checklist.mjs](modules/scan-checklist.mjs):**
  - Tách phần đọc ổ cứng/cache/X-Ray thành `collectWorkspaceFacts()`, còn toàn bộ hàm tính điểm `computeHealthScore()` và dựng danh sách khuyến nghị `synthesizeScanChecklist()` được đưa sang module thuần túy [scan-checklist.mjs](modules/scan-checklist.mjs) (`0` lệnh đọc đĩa), kiểm thử trực tiếp trong RAM trong `<1ms`.
- **Siết bộ điều phối HTTP bằng `RouteRegistrar` ([http-route-registrar.mjs](modules/http-route-registrar.mjs), [optimizer-controller.mjs](modules/optimizer-controller.mjs)):**
  - Hợp nhất việc kiểm tra trùng route ngay lúc khởi tạo, đọc/kiểm tra dữ liệu JSON đầu vào qua `postJson()`, gom 39 route thành 3 nhóm rành mạch và rút gọn phần trả kết quả sau cập nhật qua `sendMutationOutcome()`, thu gọn [optimizer-controller.mjs](modules/optimizer-controller.mjs) (`880L` → ~`570L`); bổ sung test `P142`–`P143` hoàn tất trọn vẹn lộ trình 5 đợt làm vững kiến trúc.

---

## v11.4.4 (2026-12-18) — Đợt 4 Hợp Nhất Chính Sách 5 Kho RAM, Tách Panel RAM & Gộp Bộ Theo Dõi `#chat` / Telemetry

- **Hợp nhất công thức 5 kho RAM Server về 1 bảng chuẩn ([server-ram-policy.mjs](modules/server-ram-policy.mjs), [worldinfo-server-patch.mjs](modules/patches/worldinfo-server-patch.mjs)):** Server ST trả sẵn `cache_policy` qua `/api/worldinfo/host-ram` và `/api/worldinfo/server-ram`, bỏ hoàn toàn việc lặp tay hệ số `0.12/0.25` giữa tool, server và trình duyệt; nhánh tự nâng cấp giữ nguyên 100% 5 route SQLite L2/FTS5/Vault.
- **Tách riêng bảng điều khiển RAM Server khỏi `drawer-ui.js` ([server-ram-panel.js](extensions/ST-SpeedBoost/server-ram-panel.js), [drawer-ui.js](extensions/ST-SpeedBoost/drawer-ui.js), [index.js](extensions/ST-SpeedBoost/index.js), [st-workspace.mjs](modules/st-workspace.mjs)):** Thu gọn `drawer-ui.js` (`1.614L` → ~`805L`), thu hẹp đầu vào `createDrawerUi()` từ 24 tham số rời sang object nhóm gọn gàng, đăng ký `server-ram-panel.js` vào `ST_SPEEDBOOST_FILES`.
- **Giữ duy nhất 1 bộ theo dõi khung `#chat` (`ChatDomLifecycle`) & dùng chung 1 bộ lọc Telemetry ([chat-viewport.js](extensions/ST-SpeedBoost/chat-viewport.js), [st-v8-media-lru.js](templates/st-v8-media-lru.js), [telemetry-store.mjs](modules/telemetry-store.mjs)):** Khi `ST-SpeedBoost` đang chạy, `chat-viewport.js` sở hữu duy nhất 1 `MutationObserver` trên `#chat` và điều phối `sweepChatMediaBlobs` (tự ngắt observer thứ hai của `st-v8-media-lru.js`); `telemetry-store.mjs` dùng chung `sanitizeTelemetrySnapshot` trực tiếp từ plugin server; bổ sung test khóa chuẩn `P140`–`P141`.

---

## v11.4.3 (2026-12-18) — Đợt 3 Tách 3 Bộ Vá Khổng Lồ & Dọn 4 File Thừa

- **Tách nhỏ 3 file vá chuỗi lớn nhất thành 9 module gọn gàng, đúng 1 nhiệm vụ mỗi file (giữ nguyên toàn bộ hành vi vá & facade giao tiếp):**
  - `frontend-and-server.mjs` (`4.171L` → `10L`) → [frontend-regex-patch.mjs](modules/patches/frontend-regex-patch.mjs), [frontend-render-patch.mjs](modules/patches/frontend-render-patch.mjs), [server-misc-patch.mjs](modules/patches/server-misc-patch.mjs), [sqlite-index-patch.mjs](modules/patches/sqlite-index-patch.mjs).
  - `chats-and-tokens.mjs` (`3.889L` → `39L`) → [chats-buffer-server-patch.mjs](modules/patches/chats-buffer-server-patch.mjs), [chats-buffer-client-patch.mjs](modules/patches/chats-buffer-client-patch.mjs), [ram-caches-and-tokens-patch.mjs](modules/patches/ram-caches-and-tokens-patch.mjs).
  - `worldinfo-patches.mjs` (`2.482L` → `18L`) → [worldinfo-server-patch.mjs](modules/patches/worldinfo-server-patch.mjs), [worldinfo-client-patch.mjs](modules/patches/worldinfo-client-patch.mjs).
- **Xóa 4 file mẫu bắc cầu / file chết (`templates/st-v10-preload.mjs`, `st-v8-dom-quarantine.js`, `st-v9-lazy-dom.js`, `st-v8-wi-ui-engine.js`):** Trỏ `import` trực tiếp sang `st-v9-closed-dom.js` và `st-v9-wi-client.js`, kèm nhánh tự nâng cấp an toàn cho máy đang dùng bản cũ trong [waves-v8-v9-v10.mjs](modules/patches/waves-v8-v9-v10.mjs), [core-patch-specs.mjs](modules/core-patch-specs.mjs), [GLOSSARY.md](GLOSSARY.md) và 2 test khóa quy chuẩn `P138`–`P139`.

---

## v11.4.2 (2026-12-18) — Đợt 2 Thống Nhất Danh Mục Vá & Kiểm Định (Deep `PatchCatalog`)

- **Phủ 100% bảng kiểm tra hook lõi trong [core-patch-specs.mjs](modules/core-patch-specs.mjs):** Gom toàn bộ 34 điều kiện kiểm tra từng bị viết rời vào `CORE_HOOK_PREDICATES` (nâng tổng lên 81 khóa phủ đủ mọi file JS/MJS lõi trong `PATCH_REGISTRY`), kèm các hàm tra cứu `getPatchSidecarSpecs`, `collectAllShippedSidecarTargets`, `hasCoreHookPredicate` và `areCoreHooksApplied`.
- **Loại bỏ danh sách gõ cứng ở [patch-registry.mjs](modules/patch-registry.mjs) và [preflight-engine.mjs](modules/preflight-engine.mjs):**
  - `PATCH_REGISTRY.sidecars` lấy 100% từ `CORE_PATCH_SIDECARS` + `ST_SPEEDBOOST_FILES`.
  - `collectTargetFiles()` tự tổng hợp toàn bộ file mục tiêu từ `PATCH_REGISTRY` (kể cả `expressions/index.js` và `MacroEngine/Lexer/Parser.js`).
  - `runDryRunPreflight()` sao chép file phụ trợ theo `collectAllShippedSidecarTargets()` thay cho regex tên file gõ cứng.
- **Thống nhất 1 nguồn duy nhất giữa bộ quét ([core-patch-inspector.mjs](modules/core-patch-inspector.mjs)) và bộ vá ([worldinfo-patches.mjs](modules/patches/worldinfo-patches.mjs), [chats-and-tokens.mjs](modules/patches/chats-and-tokens.mjs), [frontend-and-server.mjs](modules/patches/frontend-and-server.mjs)):** Cùng gọi `isCoreHookApplied(...)`, triệt tiêu nguy cơ lệch bản giữa lúc kiểm tra và lúc cài/nâng cấp; bổ sung mục `PatchCatalog` vào [GLOSSARY.md](GLOSSARY.md) và 2 test kiểm định `P136`–`P137`.

---

## v11.4.1 (2026-12-18) — Đợt 1 Vá 6 Lỗi Cốt Lõi & Đồng Bộ Kiểm Định

- **Ngừng tự tạo thư mục `data/_cache/st-lagfix-index.sqlite` trong `ST-LagFix-Optimizer` ([st-sqlite-store.js](templates/st-sqlite-store.js)):** Chuyển `stSqliteStore` sang khởi tạo lười qua `Proxy` để import các hàm kiểm tra save an toàn không mở SQLite khi không chạy trong SillyTavern.
- **Sửa đếm sai hạn mức RAM trong `SettingsSaveCoordinator` ([st-v8-settings-client.js](templates/st-v8-settings-client.js)):** Tách riêng bộ đếm `prevExactOnlyChars` và `prevStringRefChars` (trên máy tính giữ cache chuỗi `===` không đẩy đói `prevExactStrings`, còn máy RAM yếu `exactMaxTotalChars <= 0` không lưu chuỗi vào `prevStringRefs`).
- **Đồng bộ kiểm tra nâng cấp & chống lặp/lệch metadata ([core-patch-specs.mjs](modules/core-patch-specs.mjs), [core-patch-inspector.mjs](modules/core-patch-inspector.mjs), [patch-registry.mjs](modules/patch-registry.mjs), [png-and-chars.mjs](modules/patches/png-and-chars.mjs), [scanner.mjs](modules/scanner.mjs), [config-and-settings.mjs](modules/patches/config-and-settings.mjs)):**
  - Bổ sung kiểm tra `enqueueFileOp:` trong `CORE_HOOK_PREDICATES` cho `patch_v8_wave2_storage` (`src/endpoints/chats.js`) để máy từ bản cũ trước v11.3.1 luôn được vá khóa hàng đợi ghi chat.
  - Bỏ lặp `ST_SPEEDBOOST_FILES` khỏi `patch_v9_wave1_foundation` (trả về chủ sở hữu duy nhất `opt_mobile_boost_ext`), đồng bộ động `PATCH_REGISTRY.sidecars` với `CORE_PATCH_SIDECARS` + `ST_SPEEDBOOST_FILES` (đủ `stream-steady-read.js`) và dùng `TOOL_VERSION` thay cho chuỗi bản cũ `v10.0.0`/`v7.0.0` gõ cứng.
  - Đưa `st-png-encode.js` và `st-character-card-parser.js` vào `CORE_PATCH_SIDECARS` + đối chiếu từng byte để tự nâng cấp sạch về sau.
- **Xóa đường dẫn HTTP bị khai báo trùng trong [optimizer-controller.mjs](modules/optimizer-controller.mjs):** Gỡ route lặp `POST /api/chat-clean/repair-format` và bổ sung `buildRouteMap` tự báo lỗi nếu đăng ký trùng key route.

---

## v11.4.0 (2026-12-17) — Vá Reset Tab Chrome, Bảo Vệ Ảnh `st-chatu8`, Tăng Tốc Regex/Drawer & Nén Lát `settings.json`

- **Chấm dứt áp lực RAM/CPU gây Reset Tab Chrome khi Alt-Tab & chống lỗi vỡ ảnh `st-chatu8` ([runtime-guards.js](extensions/ST-SpeedBoost/runtime-guards.js), [st-v8-media-lru.js](templates/st-v8-media-lru.js), [st-v9-closed-dom.js](templates/st-v9-closed-dom.js), [index.js](extensions/ST-SpeedBoost/index.js), [drawer-ui.js](extensions/ST-SpeedBoost/drawer-ui.js)):**
  - Vá lỗi trong `isHighRamDesktop()`: trình duyệt ẩn/chặn `navigator.deviceMemory` (`undefined`/`NaN`) trước đây bị xếp nhầm vào nhóm RAM thấp và kích hoạt xả cache `0 ms` ngay lúc rời tab.
  - Trang bị **Hộp đen chẩn đoán Reset Tab (`TabResetForensics`)** ghi nhận vòng đời chuyển tab vào `localStorage` kèm nút sao chép/xóa log, và tùy chọn **Chế độ Tương thích v9 (`v9CompatMode`, mặc định TẮT)** giúp bỏ qua telemetry beacon, WebLock keepalive và bước trung hòa `body:has(...)` khi cần đối chiếu/chẩn đoán.
  - Bảo vệ ảnh `blob:` và vùng ảnh `st-chatu8` (`data-full-src`, `.st-chatu8-image-container`) đang nằm trên `#chat` khỏi lệnh thu hồi của `MediaBlobLru` (`_stV8TrimMediaLru`), đồng thời hoãn lượt dọn khi đổi chat sang `requestAnimationFrame`.
- **Delta-Patch `settings.json` sâu 4 tầng & đồng bộ mốc lúc khởi động ([st-v8-settings-client.js](templates/st-v8-settings-client.js), [st-v8-settings-engine.js](templates/st-v8-settings-engine.js), [waves-v8-v9-v10.mjs](modules/patches/waves-v8-v9-v10.mjs)):**
  - `waves-v8-v9-v10.mjs` gọi `primeSettingsBaseline(settings)` ngay sau khi nạp `settings.json` để tránh lượt lưu đầu tiên gửi nguyên file hàng chục MB.
  - `st-v8-settings-client.js` hạ ngưỡng diff chi tiết xuống `1 KB`, thêm cache so sánh tham chiếu `===` O(1) (`prevStringRefs` kèm quét khóa cũ) và băm sâu 3 tầng (`extDeepSigs`) phát `extPathsSet`/`extPathsDel` qua `/api/settings/st-v8-patch`.
- **5 tối ưu hiệu năng cốt lõi & 4 lớp đồng nhất kiến trúc ([frontend-and-server.mjs](modules/patches/frontend-and-server.mjs), [worldinfo-patches.mjs](modules/patches/worldinfo-patches.mjs), [chats-and-tokens.mjs](modules/patches/chats-and-tokens.mjs), [png-and-chars.mjs](modules/patches/png-and-chars.mjs), [core-patch-specs.mjs](modules/core-patch-specs.mjs), [core-patch-inspector.mjs](modules/core-patch-inspector.mjs)):**
  - `regex/engine.js` (`_stFastRegexV114`): thêm bộ lọc literal tĩnh và cắt đuôi an toàn chống `O(N²)` lúc streaming.
  - `expressions/index.js` (`_stExprNoThrashV114`): cache trạng thái VN/offline, bỏ polling `.is(':visible')` mỗi 1 giây gây ép bố cục và tạm nghỉ khi đang cuộn/streaming.
  - `PromptManager.js` (`_stLazyDragV114`): hoãn gắn `.sortable()` tới khi người dùng chạm/rê chuột vào danh sách prompt.
  - `public/script.js` (`_stSlicedShowMoreV114`): chia lát `4 ms` kèm giữ nguyên vị trí cuộn trong `showMoreMessages()`, và cache `scrollerEl` đang kết nối ở WorldInfo (`_stWiScrollerCacheV114`).
  - `thumbnails.js` (`_stThumbMissingCacheV114`): cache âm 30 giây cho thumbnail mất file gốc để ngừng spam console; chuẩn hóa URL CDN bỏ tham số cache-buster động (`st-v9-fetch-shield.js`, `st-v9-cdn-cache.js`); nhường token queue khi đang cuộn (`st-v8-token-client.js`); thống nhất xóa cache thẻ qua `_stInvalidateCharacterCaches` (`_stInvalidateCharCachesV114`).
- **X-Quang script TavernHelper tắt >6 MB (chỉ đọc) & Bug Hunter ([scanner.mjs](modules/scanner.mjs), [main.mjs](public/js/main.mjs), [bug-hunter](bug-hunter/run.mjs)):**
  - Cảnh báo chỉ đọc khi các script TavernHelper đang TẮT chiếm `>= 6 MB` trong `settings.json` (không bao giờ tự xóa).
  - Bug Hunter sao chép `QuickReplies/*.json` nhẹ vào sandbox, tách riêng lỗi JS từ extension bên thứ 3 (`thirdPartyExtJs`), bỏ qua thẻ rỗng khi chọn thẻ nhẹ nhất và tăng độ ổn định trên ổ HDD.
- **Số liệu đo thực tế trên Chrome CDP (`<thư mục SillyTavern>` chạy trong sandbox tách biệt):**
  - Lưu thay đổi `extension_settings` (`~25,6 MB`) qua `/api/settings/st-v8-patch`: chỉ gửi **67 bytes** (thêm khóa lá) & **51 bytes** (xóa khóa lá), `exactHits` tăng lên **1.920** (`0` lần rớt về gửi nguyên file 25 MB).
  - `regex/engine.js` (`_stFastRegexV114`): **19** quy tắc đang bật xử lý qua **30** mốc văn bản tăng dần (~18 KB) chỉ tốn **1,9 ms** tổng cộng.
  - Mở ngăn cấu hình AI/Prompt (`PromptManager.js`): **31,2 ms**, trì hoãn `.sortable()` cho tới khi người dùng chạm/rê chuột vào danh sách (`sortableDeferredUntilHover: true`).
  - Bảo vệ ảnh `st-chatu8` (`chatu8Survived: true` sau `__ST_V8_TRIM_MEDIA_LRU__()`), giữ Web Lock chống ngủ tab (`tabAntiResetLockHeld: true`), trễ dọn cache nền trên PC **5 phút (`300.000 ms`)** & Hộp đen `TabResetForensics` hoạt động chuẩn xác.

---

## v11.3.2 (2026-12-17) — Cuộn Chuột 0 Giật Nhảy (Ảo Hóa Theo Tin Nhắn Đo Thật) & Lưu Save Nặng Metadata Không Khựng

- **Chấm dứt tận gốc lỗi cuộn chuột bị giật / nhảy dòng trên thẻ dài RPG & `st-chatu8` ([ST-SpeedBoost/style.css](extensions/ST-SpeedBoost/style.css), [chat-viewport.js](extensions/ST-SpeedBoost/chat-viewport.js), [index.js](extensions/ST-SpeedBoost/index.js), [drawer-ui.js](extensions/ST-SpeedBoost/drawer-ui.js)):**
  - **Nguyên nhân gốc đo được qua Chrome Trace:** Luật `content-visibility: auto; contain-intrinsic-block-size: auto 96px;` gắn lên **506 thẻ đoạn văn con** (`.mes_text > p, div, table...`) khiến trình duyệt đoán nhầm chiều cao mọi đoạn `26–52 px` hoặc ảnh `~550 px` thành `96 px` (đẩy tổng chiều cao `#chat` vọt từ `40.617 px` lên `66.378 px`). Mỗi lượt cuộn làm trình duyệt nảy chiều cao tới **227 lần (`51.980 px` trượt lên/xuống)**, ép **Paint `353,1 ms`** (514 lần), **Layout `262,4 ms`** và `IntersectionObserver` `335,5 ms` khiến khung hình khựng cục bộ.
  - **Cách sửa:** Xóa bỏ hoàn toàn `content-visibility: auto` ở cấp đoạn `<p>/<div>` con; chuyển sang **ảo hóa thông minh theo từng khối tin nhắn (`.st-mes-cv-virt`)** với ngưỡng kích hoạt thông minh:
    - Chat ngắn/vừa (`<= 12` tin ở chế độ thường, `<= 6` tin ở Siêu Đơn Giản): tắt hẳn ảo hóa (`0` nút bị ẩn vẽ) để cuộn thuần trên GPU mượt tuyệt đối (`0` dịch chuyển chiều cao).
    - Chat dài (`> 12` tin): giữ `6` tin mới nhất (`2` tin ở Siêu Đơn Giản) luôn dựng sẵn, các tin cũ hơn được **đo trước `offsetHeight` thật theo 2 pha Đọc→Ghi** rồi mới gán chuẩn `contain-intrinsic-block-size: auto <h>px` (bỏ qua tin đang mở sửa `.edit_textarea` hoặc có `<img>` chưa tải xong; tự đo lại khi đổi bề rộng cửa sổ trình duyệt).
    - Bổ sung `html.st-smooth-gpu #chat` vào danh sách tắt `backdrop-filter` để loại bỏ lớp mờ thừa trên vùng cuộn chính.
- **Triệt tiêu khựng 1,64 giây lúc mới mở thẻ/cuộn khi chat chứa Metadata nặng (như `LWB_SNAP` `~147 MB` — [chats-and-tokens.mjs](modules/patches/chats-and-tokens.mjs), [core-patch-inspector.mjs](modules/core-patch-inspector.mjs)):**
  - `getChat()` (`_stO1NdjsonRead`) ghi nhận đúng dung lượng byte vừa đọc theo tên file (`_stLoadedChatBytesByFile`), kết hợp bộ ước lượng không stringify `_stEstJsonBytes` duyệt trọn `chat_metadata` (`_stMvuSaveEstV1132`) để định tuyến chính xác save nặng `>= 12 MB` sang `/api/chats/st-save-stream` ngay từ đầu (triệt tiêu hoàn toàn cảnh rớt về `_stLegacySave` gây treo `JSON.stringify` ~`507–553 ms` + `PrefillCompatFix JSON.parse` ~`279–297 ms`).
  - Nâng cấp `_stSendStreamSave` (`_stChunkedBlobSaveV1132`) với bộ ghép JSON chia lát `4 ms` `_appendJson` xuất thẳng sang mảnh `Blob` `1 MB` — giữ nguyên **100% từng byte dữ liệu save** (`0` cắt xén, giữ nguyên toàn bộ chốt chặn `_stSaveIntegrityGuardV1131`) và không chặn luồng cuộn chuột.
- **Dọn sạch khựng nền ở 4 Sidecar khi đang cuộn ([st-v8-settings-client.js](templates/st-v8-settings-client.js), [st-v8-token-client.js](templates/st-v8-token-client.js), [st-v9-selection-guard.js](templates/st-v9-selection-guard.js), [st-v9-fetch-shield.js](templates/st-v9-fetch-shield.js)):**
  - Nâng trần chia lát cây cài đặt `extension_settings` từ `4 → 7` tầng + bổ sung băm chuỗi không đồng bộ `_hashStr128Async` cho chuỗi >`512 KB`.
  - Cho `installTokenPrewarmer` và `flushQueue` (khi lô `>4` mục) tự nhường khi người dùng đang cuộn (`__ST_IS_SCROLLING__`).
  - Kiểm tra cờ chuyển chat `isSwitching()` **trước** khi gọi `window.getSelection()` trong `st-v9-selection-guard.js` (bỏ hẳn `89 ms` ép tính bố cục lúc đổi thẻ).
  - Đưa `st-v9-fetch-shield.js` về đường trả đồng bộ 0-Promise-bọc cho toàn bộ request nội bộ không thuộc danh sách CDN.
- **Gia cố Bug Hunter Kịch bản `12` ([cdp-driver.mjs](bug-hunter/cdp-driver.mjs), [12](bug-hunter/scenarios/12-st-live-browser-open-card-scroll-and-lag.scenario.mjs)) & Kiểm thử `P124` ([frontend-sidecars.test.mjs](tests/frontend-sidecars.test.mjs)):**
  - Bắt buộc `cvSubBlockCount === 0` (không còn `<p>` gắn `content-visibility: auto`) và theo dõi số lần nhảy `scrollHeight` trong quá trình cuộn thật; `P124` fuzz 100 mẫu ngẫu nhiên chứng minh `_appendJson === JSON.stringify` 100% chính xác từng byte.
- **Đo thực tế Trước → Sau trên Chrome thật (thẻ `Thẻ nặng C`, chat `~171 MB` với `147,5 MB` `LWB_SNAP`):**
  - **Nhảy chiều cao khi cuộn (`scrollHeightJumps`):** `227` lần / `51.980 px` (xuống) & `61` lần / `23.380 px` (lên) → **còn `0` lần / `0 px` khi cuộn lên & `1` lần dàn trang ban đầu khi cuộn xuống (`0` lặp lại)**.
  - **Thời gian vẽ Paint & IntersectionObserver:** Paint giảm từ `353,1 ms` xuống `< 21,3 ms` khi cuộn xuống (`40 ms` cả 108 lượt cuộn lên), `IntersectionObserver` từ `335,5 ms` xuống **`0 ms`**.
  - **Độ mượt FPS:** `62,7 FPS` → **`91,8 FPS` (cuộn xuống) & `99,8 FPS` (cuộn lên, `p95: 10,1 ms`, `max: 20 ms`, `0` khung giật >20ms, `0` LongTask)**.
  - **Khựng `JSON.stringify`/`JSON.parse` save `165 MB` giữa lúc cuộn:** `1.636 ms` (tổng 4 cú treo lớn) → **`0` lần (`0 ms`)**.

---

## v11.3.1 (2026-12-17) — Vá Triệt Để Lỗi `Chat integrity check failed` Khi Lưu Chat & Chống Đua Lệnh Lưu Song Song

- **Chấm dứt 6 nguyên nhân gốc gây bật bảng báo đỏ `ERROR: Chat integrity check failed while saving the file.` ([chats-and-tokens.mjs](modules/patches/chats-and-tokens.mjs), [frontend-and-server.mjs](modules/patches/frontend-and-server.mjs), [core-patch-inspector.mjs](modules/core-patch-inspector.mjs), [waves-v8-v9-v10.mjs](modules/patches/waves-v8-v9-v10.mjs), [save-safety-auditor.mjs](modules/save-safety-auditor.mjs)):**
  - **Khóa tuần tự theo từng file trên server (`_stIntegrityRaceFixV1131`):** Gom trọn 3 bước `kiểm tra mã toàn vẹn (checkChatIntegrity) → chốt chặn chống mất save (_stGuardDestructiveChatSave) → ghi đĩa nguyên tử (_stWriteChatAtomicDirect)` vào **cùng 1 hàng đợi** trên từng file `.jsonl` ở cả `trySaveChat` lẫn `/api/chats/st-save-stream` (gỡ bỏ lượt đọc trước ngoài hàng đợi ở `/st-save-stream`), đồng thời cho `/api/chats/get` đợi lượt ghi đang chạy dở trên cùng file xong mới đọc, triệt tiêu cảnh 2 lệnh lưu/đọc chồng nhau trên Windows đọc nhầm file đang copy dở dẫn tới báo lỗi integrity giả.
  - **Thử lại khóa Windows tạm thời trong `readFirstLine()` (`_stSyncFirstLineV1131`, [src/util.js](modules/patches/frontend-and-server.mjs)):** Khi gặp `EBUSY` / `EPERM` / `EACCES` thoáng qua do Windows Defender / OneDrive, `readFirstLine` tự thử lại tối đa 6 nhịp thay vì làm `checkChatIntegrity` hỏng dây chuyền.
  - **Đọc đủ dòng đầu `.jsonl` dù nặng `>256 KB` (`_stInspectDiskChatHead`):** Quét động từng đoạn `64 KB` tới khi đọc trọn vẹn dòng `chat_metadata` & tin nhắn #1 (tới 64 MB cho dòng đầu thay vì bị cắt cụt ở mức `256 KB` trên thẻ MVU / LittleWhiteBox).
  - **Tự giữ mã `integrity` gốc cho Extension lưu không hủy diệt (`_stTryHealMissingIntegritySlug`):** Khi Extension thứ ba gọi lưu đầy đủ tin nhắn (cùng ngày giờ tin nhắn #1 `send_date`) nhưng quên gửi kèm trường `chat_metadata.integrity`, server tự nối lại đúng mã `integrity` đang có trên đĩa trước khi ghi và nạp đồng bộ lại vào cache RAM (`_stFinalJsonl` qua `_stPrewarmHotChatFromJsonl`, `saveVaultSnapshotAsync`, `backupChat`) thay vì bật nhầm popup `OVERWRITE`.
  - **Phân biệt thao tác xóa hợp lệ của người chơi với lỗi trắng save (`tainted` & `doNewChat`):** Cho phép xóa hết tin nhắn khi chính người dùng chủ động xóa trên SillyTavern (`chat_metadata.tainted === true` kèm khớp mã `integrity` đĩa), và trong `doNewChat({ deleteCurrentChat: true })` tự động sao lưu chat đầy đủ **trước** khi gọi `clearChat({ clearData: true })` làm trống `chat[]`. Các cú tụt 0 tin / `"..."` bất thường do lag/bug vẫn bị **chặn cứng 100%** và tự tạo bản cứu hộ trong `_safety_protected/`.
  - **Chụp cứng thẻ/nhân vật & xếp hàng lưu tuần tự phía trình duyệt (`_stSaveIntegrityGuardV1131`):** Chụp sẵn `_stSnapAvatar` & `_stSnapCharName` ngay đầu hàm `saveChat()` trước mọi `await`; theo dõi `_stActiveChatSaves` và cờ `_stIsClearingChat` để Extension gọi `ctx.saveChat()` trực tiếp không bao giờ va chạm giữa lúc người dùng đổi nhân vật / tải lại chat, **giữ nguyên 100% lượt lưu (0 bỏ qua)**.
- **Kiểm thử hồi quy & xác thực:** Bổ sung bộ kiểm thử `P121` trong [chat-and-save-safety.test.mjs](tests/chat-and-save-safety.test.mjs) và mở rộng Kịch bản `16` ([16-st-live-save-integrity-and-sudden-wipe-guard.scenario.mjs](bug-hunter/scenarios/16-st-live-save-integrity-and-sudden-wipe-guard.scenario.mjs)) chạy 12 request lưu/đọc song song + Header >300 KB + Extension quên integrity + xóa tin hợp lệ trên SillyTavern sống.

---

## v11.3.0 (2026-12-17) — Phục Hồi Siêu Mượt Streaming & Cuộn Chậm (100 FPS / 0 LongTask), Khắc Phục `body:has()` Blink & Tích Hợp Đứng Chữ Khi Stream

- **Đột phá hiệu năng — Triệt tiêu tụt FPS gấp 14 lần sau khi mở bảng Cài Đặt / Extensions (`body:has()` Zero-Taint Guard, [st-v9-closed-dom.js](templates/st-v9-closed-dom.js)):**
  - Nguyên nhân gốc tìm được bằng Chrome Blink Timeline Trace: quy tắc `body:has(.drawer-content.maximized) #top-settings-holder:has(...)` trong `/style.css` gốc của SillyTavern và `body:has(.TH-popup)::before` của TavernHelper khiến công cụ dựng hình Chromium tự đóng dấu `AncestorsOrSiblingsAffectedByHas` vĩnh viễn lên toàn bộ `<body>` ngay lần đầu người dùng mở bất kỳ ngăn kéo thanh trên nào (Settings, Extensions, World Info…). Từ đó trở đi, mọi lần thêm chữ lúc AI đang streaming hoặc cuộn chuột đều ép trình duyệt tính lại CSS cho toàn bộ ~38.000 nút DOM (~30–39 ms/khung → tụt từ ~95 FPS xuống 18–25 FPS trên cả SillyTavern gốc lẫn bản tối ưu).
  - Cách sửa: thay thế 2 quy tắc `body:has(...)` trong CSSOM bằng cặp class đồng bộ tức thời (`body.st-has-floating-popup #top-settings-holder.st-has-open-center-drawer` và `body.st-has-th-popup::before`), giữ nguyên 100% lớp phủ nền tối và thứ tự hiển thị z-index, cắt thời gian tính lại khung hình từ `36.1 ms` xuống `2.5 ms` (**nhanh hơn 14 lần**).
- **Khôi phục độ mượt Streaming & Cuộn chuột chậm (Gói 1 — [waves-v8-v9-v10.mjs](modules/patches/waves-v8-v9-v10.mjs), [st-v8-stream-renderer.js](templates/st-v8-stream-renderer.js), [chat-viewport.js](extensions/ST-SpeedBoost/chat-viewport.js), [style.css](extensions/ST-SpeedBoost/style.css), [frontend-and-server.mjs](modules/patches/frontend-and-server.mjs), [st-v9-charlist-virtual.js](templates/st-v9-charlist-virtual.js)):**
  - Khôi phục gom khung hình rAF (`syncFlush: false`) cho bộ dựng Streaming tăng dần `O(T)`, mở tách khối an toàn bên trong thẻ bọc chữ RPG (`<content>`, `<maintext>`, `<story>`, `<response>`, `<prose>`), khóa `contain: layout style` ổn định, tạm nghỉ `MutationObserver` / `IntersectionObserver` trong lúc stream (`__ST_STREAM_ACTIVE__`) và tăng nhịp trần pacer (`90 ms` thay vì `250 ms`).
  - Gỡ bỏ cơ chế bật/tắt class `#chat.st-is-scrolling` trên từng nấc cuộn chuột chậm (loại bỏ giật khựng Style Recalc khi cuộn chậm), hạ số tin mới giữ nguyên từ `4` xuống `2` (`RECENT_UNVIRTUALIZED_MES_COUNT = 2`), bỏ đo `getBoundingClientRect()` đồng bộ và bỏ chèn `<style>` vào trong iframe khi ngủ đông.
  - Tối ưu sâu cho `keyboard.js` (`_stFastKeyboardObserverV113`), `a11y.js` (`_stA11yFastV113`) và bộ nhớ đệm vị trí cuộn của `st-v9-charlist-virtual.js`.
  - Chống làm lạnh cache khi Alt-Tab ngắn trên PC (`>= 8 GB RAM`, không phải điện thoại): trì hoãn dọn `PromptTurnMemoizer`, `MediaBlobLru` và `SettingsCache` trong **5 phút** (`300.000 ms`, hủy ngay nếu quay lại tab), máy RAM yếu / Android vẫn xả ngay để chống văng tab.
- **Tích hợp tùy chọn "📌 Đứng chữ khi đang streaming" trong `ST-SpeedBoost` ([stream-steady-read.js](extensions/ST-SpeedBoost/stream-steady-read.js), [drawer-ui.js](extensions/ST-SpeedBoost/drawer-ui.js), [index.js](extensions/ST-SpeedBoost/index.js)):**
  - Mặc định **TẮT** (0 tốn tài nguyên, không móc DOM khi tắt); khi bật sẽ giữ dòng chữ đang đọc đứng yên lúc AI đang viết, tự nhường nếu người dùng đã bật script rời `ST-Stream-Steady-Read`, và tối ưu bỏ reflow đồng bộ trên `.st-v8-stream-tail` (đạt **98 FPS / 0 LongTask** ngay cả khi bật).
- **Diệt sạch khựng 100–200 ms khi đổi Card / lưu Cài đặt & lưu Chat nặng 100% nguyên vẹn (Gói 3 — [st-v8-settings-client.js](templates/st-v8-settings-client.js), [chats-and-tokens.mjs](modules/patches/chats-and-tokens.mjs), [st-v9-cdn-cache.js](templates/st-v9-cdn-cache.js), [st-v9-fetch-shield.js](templates/st-v9-fetch-shield.js)):**
  - Chia lát sâu 4 tầng cho `SettingsSaveCoordinator` và `_stStringifyObjSliced` (`_stSlicedSettingsSaveV113`), cắt sớm khi vượt ngưỡng patch `8 MB` và tái dùng baseline đã băm sẵn (xóa sạch loạt LongTask 100–200 ms khi `extension_settings.tavern_helper` nặng ~18 MB).
  - **Cam kết 0 bỏ qua lượt lưu save:** giữ 100% mọi lời gọi lưu chat nguyên vẹn; bổ sung ước lượng dung lượng gồm cả biến MVU/metadata (`_stMvuSaveEstV113`), hạ ngưỡng dùng đường lưu stream nguyên vẹn xuống `12 MB` và ghép `Blob` chia mảnh `1 MB` không sao chép đồng bộ (`_stChunkedBlobSaveV113`, loại bỏ đợt khựng ~196 ms của `new Blob`).
  - Mở rộng Fetch Shield / CDN Cache nội bộ cho các gương `fastly.jsdelivr.net`, `testingcf.jsdelivr.net` và nhánh `jsdelivr.net/gh/...` (manifest/channels/script từ xa).
- **Vá dứt điểm lỗi MVU Variable Framework phải mở mục Regex trước mới hiện & sửa bảng Telemetry (Gói 2 & 3 — [index.js](extensions/ST-SpeedBoost/index.js), [st-v9-closed-dom.js](templates/st-v9-closed-dom.js), [frontend-and-server.mjs](modules/patches/frontend-and-server.mjs), [telemetry-store.mjs](modules/telemetry-store.mjs), [v10-panels.mjs](public/js/v10-panels.mjs)):**
  - Bảo vệ tương thích xuyên-realm (`el.nodeType === 1`) trong `stInstantWiSlideToggle`, giữ nguyên kiểu hiển thị `flex` thay vì ép `block`, bảo vệ `<select>` thuộc Vue / `[script_id]` khỏi bị rút option, gỡ cách ly đồng bộ khi mở ngăn kéo, và kiểm tra `#regex_container .inline-drawer-content` đang mở trước khi dựng dòng Regex (`_stRegexDrawerVisFixV113`).
  - Sửa bộ đệm PNG `writeCharacterData()` dọn đồng thời cả `diskCache` và mọi khóa `memoryCache` khớp đường dẫn (`_stWriteCharAllInvV113`).
  - Sửa bảng Đo Thực Tế (`Telemetry`): gắn nhãn ngữ cảnh `surface` (`home` vs `chat`), đo `p95FrameMs` thật, từ chối mốc tự động lệch ngoại lai `> 30s`, và không hiển thị `%` so sánh lệch pha (tránh cảnh báo giả `+665%`).
- **Gia cố Bug Hunter & Tài liệu thuật ngữ (Gói 4 — [cdp-driver.mjs](bug-hunter/cdp-driver.mjs), [run.mjs](bug-hunter/run.mjs), Kịch bản `12`, `17`, `19`, `33`, `40`, [GLOSSARY.md](GLOSSARY.md)):**
  - Gỡ 2 phương thức định nghĩa trùng trong `cdp-driver.mjs`, sửa đặt lại đồng hồ `tBoot0` khi thử lại, bổ sung kiểm thử cuộn chậm (`#12`), streaming rAF + thẻ `<content>` + công tắc Đứng chữ (`#17`), mở MVU trước Regex (`#19`), ổn định lưu Primary Lorebook trước F5 (`#33`) và khởi tạo ST Trống 0-extension (`#40`).
  - Bổ sung từ điển kiến trúc [GLOSSARY.md](GLOSSARY.md) và 4 bộ kiểm thử đơn vị mới (`P120`–`P123`, tổng **120/120 PASS**).
- **Kết quả đo thực tế trên Chrome (Card nặng ~33.7 MB, đo ngay SAU KHI đã mở/đóng bảng Extensions + MVU):**
  - **Cuộn chuột chậm (12 lên + 12 xuống @ 220 ms):** `v11.2.2` `53.2 FPS` → **`v11.3.0` `100.0 FPS`** (`p95: 10.1 ms`, `0` khung giật >33 ms, `0` LongTask).
  - **Streaming 60 chunk (14 KB @ 16 ms):** ST gốc sau mở Extensions `18.0 FPS` / `v11.2.2` `37.0 FPS` → **`v11.3.0` `97.1 FPS`** (`1.36s`, `0` khung giật >33 ms, `0` LongTask, `0 ms` TBT).
  - **Streaming tốc độ cao 90 chunk (14 KB @ 10 ms):** `v11.2.2` `~19.8 FPS` → **`v11.3.0` `100.0 FPS`** (`1.50s`, `max: 10.3 ms`, `0` LongTask).
  - **Streaming 60 chunk + Bật chế độ Đứng chữ:** **`98.0 FPS`** (`1.35s`, `0` LongTask).

---

## v11.2.2 (2026-12-16) — Vá Mất Gắn Primary Lorebook Khi Sửa Thẻ Nhân Vật & Gia Cố 3 Kịch Bản Bug Hunter

- **Vá lỗi nghiêm trọng khiến gắn Primary Lorebook / sửa thuộc tính thẻ nhân vật qua `/api/characters/merge-attributes` bị mất tác dụng sau khi F5 (`_stWriteCharAllInvV1122`, [png-and-chars.mjs](modules/patches/png-and-chars.mjs), [core-patch-specs.mjs](modules/core-patch-specs.mjs)):**
  - Nguyên nhân gốc: điều kiện kiểm tra `!out.includes('_stInvalidateCharAllCache();')` ở phần nâng cấp `characters.js` bị trùng chuỗi con với phần móc ở đầu file, khiến `writeCharacterData()` không xóa `_stCharAllRespCache` (bộ đệm danh sách thẻ `/api/characters/all`). Khi người dùng gắn **Primary Lorebook** hoặc sửa mô tả thẻ trên giao diện, file PNG trên đĩa đã đổi nhưng `/api/characters/all` vẫn trả bản cũ trong RAM khi F5.
  - Cách sửa: sửa điều kiện chèn xóa cache đầu hàm `writeCharacterData()` và bổ sung khối dọn đồng bộ `_stInvalidateCharAllCache()`, `memoryCache`, `shallowCache` và `stSqliteStore.deleteCharShallow()` **ngay sau** khi ghi xong file PNG (`writeFileAtomicSync`), đồng thời tự động nâng cấp các máy đang cài `v6–v11.2.1`.
- **Gia cố Bug Hunter ([st-sandbox-data.mjs](bug-hunter/st-sandbox-data.mjs), Kịch bản `11`, `26`, `39`):**
  - Kịch bản `11` & `st-sandbox-data.mjs`: ưu tiên chọn Worldbook có ít nhất 1 mục thay vì cuốn `Chat_Book_*` rỗng (0 mục) làm lệch kiểm thử UI.
  - Kịch bản `26`: chờ `.swipe_left` hiển thị rõ, thêm cơ chế dự phòng click khi nút swipe bị che tạm thời và nới timeout theo hệ số máy.
  - Kịch bản `39`: định vị chính xác hộp thoại nhập link Git Extension (`dialog.popup[open]:has(.popup-input)`), fallback khi nút bị lớp phủ che và ghi rõ log toast/popup nếu thất bại.
- **Kiểm thử tự động `P118` ([core-invariants.test.mjs](tests/core-invariants.test.mjs)):** kiểm chứng cài mới trên `characters.js` gốc và nâng cấp trực tiếp từ bản `v11.2.1` khớp bộ quét `core-patch-specs.mjs`.

---

## v11.2.1 (2026-12-16) — Vá Lỗi Ẩn Regex `Preset Scripts` Khi Mở Thẻ Nhân Vật & Gia Cố Bug Hunter

- **Vá triệt để lỗi khu vực `Preset Scripts` (tab Regex) bị trắng xóa / ẩn mất khi đang mở Card nhân vật có nhiều Regex và tự hiện lại khi đóng Card (`_stRegexSectionVisFixV1121`, [frontend-and-server.mjs](modules/patches/frontend-and-server.mjs), [core-patch-inspector.mjs](modules/core-patch-inspector.mjs)):**
  - Nguyên nhân gốc: hàm `_stRenderRegexWindows()` duyệt tuần tự 3 mục `GLOBAL → SCOPED → PRESET` chung một ngân sách `budget = 28` dòng DOM. Khi người dùng vào thẻ nhân vật có thêm Regex riêng của thẻ (`SCOPED`), chỉ cần `GLOBAL + SCOPED >= 28` thì dù đã cuộn tuột xuống dưới xem `Preset Scripts`, 2 mục nằm ngoài màn hình phía trên vẫn ăn hết sạch toàn bộ `28` dòng ngân sách khiến `PRESET` nhận `budget = 0` và chỉ dựng hộp đệm rỗng (`0` dòng). Đóng Card làm `SCOPED` về `0`, ngân sách dư ra nên `Preset Scripts` lại hiện bình thường. Đồng thời offset đo vị trí từng mục trước đó có thể bị lệch sau khi mở/đóng Card.
  - Cách sửa: đồng bộ `minHeight` rồi đo lại vị trí 3 mục trước khi đụng DOM, bỏ qua hẳn các mục nằm ngoài khung nhìn (`0` dòng tiêu tốn ngân sách), và chia đều tối đa `28` dòng chỉ cho các mục thực sự đang hiện trên màn hình; tự nâng cấp in-place cả máy đang cài bản cũ `v7–v11.2.0`.
- **Gia cố Bug Hunter ([30-st-live-media-animation-and-gpu-probe.scenario.mjs](bug-hunter/scenarios/30-st-live-media-animation-and-gpu-probe.scenario.mjs), [36-st-live-ui-regex-create-edit-save-delete.scenario.mjs](bug-hunter/scenarios/36-st-live-ui-regex-create-edit-save-delete.scenario.mjs), [bug-hunter/run.mjs](bug-hunter/run.mjs)):**
  - Kịch bản `30`: bỏ qua ảnh nằm trong ngăn kéo đang đóng ẩn (`offsetParent === null`, như `#right-nav-panel` đóng sẵn) và đợi ngắn tối đa 2 giây cho ảnh đang giải mã để không báo đỏ nhầm trên máy cấu hình yếu/Software Rendering.
  - Kịch bản `36`: bổ sung bước kiểm tra hồi quy thực tế — mở thẻ nhân vật với `>=38` Regex Global+Scoped và cuộn xuống `#saved_preset_scripts`, xác nhận `Preset Scripts` vẫn dựng dòng hiển thị bình thường trong giới hạn `<= 28` DOM.
  - Bộ chạy `run.mjs`: tự đóng tiến trình Chrome treo và thử lại 1 lần khi gặp đứt kết nối `CDP WebSocket` giữa chừng để tránh chuỗi lỗi dây chuyền ở các kịch bản sau.
- **Kiểm thử tự động `P117` ([v10-architecture.test.mjs](tests/v10-architecture.test.mjs)):** kiểm chứng cửa sổ 3 khu vực (`GLOBAL=35, SCOPED=20, PRESET=15`), mở/đóng Card liên tục và nâng cấp từ `v11.2.0` cả LF lẫn CRLF.

---

## v11.2.0 (2026-12-15) — Vá Triệt Để Lỗi `Chat could not be saved` (HTTP 499 Stream & `rename EPERM` Windows) + Công Cụ Sửa Định Dạng Save `.jsonl`

- **Vá lỗi nghiêm trọng khiến 100% lần lưu qua đường `/api/chats/st-save-stream` trả về HTTP `499 Client aborted chat stream` (`_stStreamCompleteFixV112`, [chats-and-tokens.mjs](modules/patches/chats-and-tokens.mjs), [core-patch-inspector.mjs](modules/core-patch-inspector.mjs)):**
  - Nguyên nhân gốc: trong Node.js (`autoDestroy: true`), ngay khi `readline` đọc xong luồng dữ liệu POST bình thường tới cuối file, thuộc tính `request.destroyed` tự chuyển thành `true` trong khi `request.complete` đã là `true`. Kiểm tra `request.destroyed` không kèm `!request.complete` làm mọi save cũ/nặng (`>=400` tin hoặc `>64 MB`) hoặc save fallback sang đường stream đều bị trả nhầm mã `499`, còn phía client chưa fallback ở mã `499` nên bật thông báo đỏ `Chat could not be saved`.
  - Cách sửa: nghe thêm sự kiện `close` chỉ đánh dấu hủy khi `!request.complete`, bỏ kiểm tra `request.destroyed` đơn lẻ ở cuối luồng (`!request.complete`), và cho phép `public/script.js` fallback hai chiều cả khi gặp `499`.
- **Vá tận gốc lỗi Windows khóa tay `rename` (`EPERM` / `EBUSY`) trên cả save mới lẫn save cũ (`_stSyncFirstLineV112`, `_stWinSafeRenameV112`, [frontend-and-server.mjs](modules/patches/frontend-and-server.mjs), [chats-and-tokens.mjs](modules/patches/chats-and-tokens.mjs)):**
  - Hàm `readFirstLine()` trong `src/util.js` của SillyTavern đóng `fs.createReadStream` bất đồng bộ rồi trả kết quả ngay, khiến Windows vẫn còn giữ file descriptor mở đúng lúc `trySaveChat` / `st-save-stream` vừa kiểm tra `checkChatIntegrity()` xong và gọi `rename()`. Đã thay bằng bộ đọc đồng bộ `openSync / readSync / closeSync` trong `try/finally` (hỗ trợ dòng đầu siêu dài & UTF-8 BOM) để đóng tay nắm trước khi trả về.
  - Bổ sung `_stRenameFileWindowsSafe()` thử lại 12 lần (~2.8 giây), tự gỡ chỉ-đọc `0o666` nếu cần và chuyển an toàn sang `copyFile` + xác thực kích thước byte + dọn file tạm nếu phần mềm diệt virus / OneDrive vẫn chặn `rename`, dùng chung cho `_stWriteChatAtomic`, `/st-save-stream` và `/rename`.
- **Công cụ sửa định dạng save `.jsonl` an toàn có backup bắt buộc (`repairChatJsonlFormat()`, [chat-cleaner.mjs](modules/chat-cleaner.mjs), [optimizer-controller.mjs](modules/optimizer-controller.mjs), [public/index.html](public/index.html), [chat-tools-panel.mjs](public/js/chat-tools-panel.mjs)):**
  - Luôn chép nguyên vẹn bản `.backup_before_repair_<ts>.jsonl` trước khi đụng bất kỳ dòng nào; tự gỡ BOM, chuẩn hóa CRLF → LF, chuyển mảng JSON `[...]` nhầm sang NDJSON, bù header + `chat_metadata.integrity` bị thiếu mà không làm mất tin nhắn #1, gỡ ký tự `\0` và tách các dòng hỏng/cắt cụt ra file `.corrupt_lines_<ts>.txt` riêng để không bao giờ im lặng vứt dữ liệu.
- **Nâng cấp kiểm thử (`P116` trong [v10-architecture.test.mjs](tests/v10-architecture.test.mjs) & Kịch bản `21` [21-st-live-mid-stream-abort-and-corrupt-guard.scenario.mjs](bug-hunter/scenarios/21-st-live-mid-stream-abort-and-corrupt-guard.scenario.mjs)):**
  - Kịch bản `21` nay bắt buộc chạy cả lưu stream hợp lệ file nhỏ lẫn file `>1.5 MB` trả `HTTP 200` & đọc ngược kiểm tra toàn vẹn trước khi kiểm tra đứt mạng giữa chừng.

---

## v11.1.0 (2026-12-15) — Vá Lỗi HTTP 500 Khi Xóa Extension Trên Windows & Đợt 2 Kiến Trúc Một Nguồn Sự Thật (`core-patch-specs.mjs`)

- **Vá triệt để lỗi không xóa được Extension có Git trên Windows (`HTTP 500`, `_stSafeExtDeleteV111`, [frontend-and-server.mjs](modules/patches/frontend-and-server.mjs), [core-patch-inspector.mjs](modules/core-patch-inspector.mjs)):**
  - SillyTavern gốc gọi `fs.promises.rm(extensionPath, { recursive: true })` không có `force: true` và không thử lại khi gặp khóa ngắn của Git/Windows Defender hay file pack chỉ-đọc trong `.git/objects/pack/*`, gây lỗi HTTP `500` ở đường `/api/extensions/delete` (lộ rõ trên Kịch bản `39` của Bug Hunter).
  - Bổ sung `_stSafeExtDeleteV111` (dùng `force: true`, thử lại nhiều lần, và tự mở khóa quyền ghi tạm bên trong thư mục extension trước khi xóa nếu gặp `EPERM / EBUSY / EACCES / ENOTEMPTY`), đồng thời thêm bước chờ `450 ms` sau `git pull` & bọc `scaleTimeout` trong [39-st-live-ui-extension-install-update-delete.scenario.mjs](bug-hunter/scenarios/39-st-live-ui-extension-install-update-delete.scenario.mjs).
- **Đợt 2 Kiến Trúc — Gom Một Nguồn Sự Thật & Giảm Lặp Code ([core-patch-specs.mjs](modules/core-patch-specs.mjs), [patch-primitives.mjs](modules/patch-primitives.mjs)):**
  - Tách [core-patch-specs.mjs](modules/core-patch-specs.mjs) giữ chung bảng sidecar `CORE_PATCH_SIDECARS` và bộ kiểm tra `CORE_HOOK_PREDICATES` để **cả** bộ quét `core-patch-inspector.mjs` **lẫn** các module vá (`png-and-chars.mjs`, `waves-v8-v9-v10.mjs`, `frontend-and-server.mjs`) dùng cùng 1 chuẩn — không bao giờ còn cảnh "máy quét kiểm 1 kiểu, bộ vá kiểm 1 kiểu".
  - Thêm hàm `deployTemplateSidecars()` & `readTemplateText()` trong [patch-primitives.mjs](modules/patch-primitives.mjs) thay thế 8 vòng lặp chép + kiểm tra cú pháp + hoàn tác lặp lại trong [waves-v8-v9-v10.mjs](modules/patches/waves-v8-v9-v10.mjs), và dọn bỏ 2 đoạn code thừa chép nhầm ở `patch_sqlite_index` trong [frontend-and-server.mjs](modules/patches/frontend-and-server.mjs).
  - Tách 3 template PNG đang nhúng chuỗi dài trong [png-and-chars.mjs](modules/patches/png-and-chars.mjs) ra thư mục [templates/](templates) ([st-png-encode.js](templates/st-png-encode.js), [st-character-card-parser.js](templates/st-character-card-parser.js), [st-card-worker.js](templates/st-card-worker.js)) và cập nhật [patch-registry.mjs](modules/patch-registry.mjs).
- **Kiểm thử hồi quy:** Bổ sung `P115` trong [v10-architecture.test.mjs](tests/v10-architecture.test.mjs).

---

## v11.0.0 (2026-12-15) — Đợt 1 Kiến Trúc Nâng Cấp Về Gốc Sạch (`VanillaBaselineStore`), Cổng Đối Chiếu Đồng Bộ & Cài Lại Sạch 1 Chạm

- **Kho Code Gốc Sạch & Chuẩn Hóa Đường Nâng Cấp (`VanillaBaselineStore`, [vanilla-baseline.mjs](modules/vanilla-baseline.mjs), [patcher.mjs](modules/patcher.mjs)):**
  - Tự động đưa các file code lõi bị sửa từ bản cũ (`v4`–`v10`) về bản gốc sạch của SillyTavern trước khi áp dụng 1 lượt bản tối ưu mới nhất, theo chuỗi nguồn chuẩn: `git show HEAD:<file>` → file sạch chưa vá trên đĩa (tự phát hiện khi giải nén `.zip` SillyTavern mới hơn để không tụt phiên bản) → Kho Code Gốc Sạch (`_st_vanilla_baseline/`) → bản sao sạch cũ nhất trong `_st_optimizer_backups/` → fallback nối tiếp khi không có cả 4 nguồn.
  - Khóa cứng `isSafeCoreCodeRelPath()` chỉ cho phép chạm file `.js`/`.mjs` lõi dưới `server.js`, `src/`, `public/` (loại trừ 100% `data/`, backups, logs và extension bên thứ 3), luôn sao lưu bản đang chạy qua `BackupSession` trước khi khôi phục và tự hoàn nguyên file nếu bản vá mới báo `incompatible`.
  - Tự mở rộng áp đủ các bản vá đồng sở hữu cùng file lõi (ví dụ `public/script.js`) khi file đó vừa được đưa về gốc sạch, và lưu sổ trạng thái `_st_lagfix_state.json`.
- **Cổng Kiểm Tra Đồng Bộ (`PreflightParityGate`, [preflight-engine.mjs](modules/preflight-engine.mjs), [patch-registry.mjs](modules/patch-registry.mjs)):**
  - Khắc phục triệt để lệch danh sách `targets` trong `patch-registry.mjs` (`patch_ram_caches`, `patch_sqlite_index`, `patch_server_misc`, `patch_v8_wave3_boot_ui`) và bổ sung bản đồ đối chiếu `PATCH_INSPECTOR_STATUS_KEY` + `CORE_CLEAN_REINSTALL_IDS`.
  - Vá 4 chỗ trả về `skipped` giả khi file lệch cấu trúc ([waves-v8-v9-v10.mjs](modules/patches/waves-v8-v9-v10.mjs) thêm nhánh linh hoạt `syncFlush: true` + báo `incompatible` nếu không khớp, [frontend-and-server.mjs](modules/patches/frontend-and-server.mjs), [worldinfo-patches.mjs](modules/patches/worldinfo-patches.mjs), [chats-and-tokens.mjs](modules/patches/chats-and-tokens.mjs)).
  - Chạy thử RAM (`runDryRunPreflight`) nay bắt buộc kiểm tra trạng thái hậu áp dụng của từng gói đã chọn; nếu vẫn còn `needs_patch` hoặc `incompatible` thì hạ xuống `yellow` và ghi rõ vào `parityFailures`.
- **Route `POST /api/clean-reinstall` & Nút `🧹 Cài lại sạch từ gốc ST` ([optimizer-controller.mjs](modules/optimizer-controller.mjs), [public/index.html](public/index.html), [public/js/main.mjs](public/js/main.mjs), [public/js/v10-panels.mjs](public/js/v10-panels.mjs)):**
  - Người dùng có thể bấm 1 chạm để đưa toàn bộ file code lõi về gốc SillyTavern rồi áp lại 1 lượt bản mới nhất mà không ảnh hưởng `data/`.
- **Kiểm thử hồi quy:** Bổ sung `P114` trong [v10-architecture.test.mjs](tests/v10-architecture.test.mjs).

---

## v10.9.6 (2026-12-15) — Vá Nâng Cấp Regex `TypeError: t is not a function` & Sửa 5 Lỗi + Giao Diện Bug Hunter

- **Vá bỏ sót nâng cấp `_stRegexShadowFixV107` trên `public/scripts/extensions/regex/index.js` ([core-patch-inspector.mjs](modules/core-patch-inspector.mjs), [frontend-and-server.mjs](modules/patches/frontend-and-server.mjs)):**
  - `inspectCorePatches` trước đây chỉ kiểm tra `_stRegexVirtV7`, khiến các máy từng cài bản cũ (`v7–v10.6`) không được nâng cấp `_stRegexShadowFixV107` và vẫn văng `TypeError: t is not a function` tại `regex/index.js:895` khi bấm xóa/di chuyển Regex (Kịch bản `36`).
  - Yêu cầu kiểm tra đồng thời `_stRegexVirtV7 && _stRegexShadowFixV107`, đồng thời thêm nhánh fallback cho biến `targetEl` chưa gắn dấu để không bị vòng lặp `needs_patch ↔ skipped`.
- **Sửa lỗi báo giả thẻ trống `Assistant` & giữ lại chỉ số FPS ở Kịch bản `12` ([card-catalog.mjs](bug-hunter/card-catalog.mjs), [12-st-live-browser-open-card-scroll-and-lag.scenario.mjs](bug-hunter/scenarios/12-st-live-browser-open-card-scroll-and-lag.scenario.mjs)):**
  - Bổ sung `jsonlHasMessageLine()` kiểm tra file save `.jsonl` có thực sự chứa ít nhất 1 dòng tin nhắn hay chỉ có dòng tiêu đề, tránh chọn nhầm thẻ không lời chào vào nhóm `Thẻ nhẹ nhất` và nhận diện đúng thẻ trống (`first_mes` rỗng + 0 tin) khi kiểm tra runtime.
  - Ghi `ctx.recordPerfMetrics(...)` ngay sau khi gom kết quả các thẻ đã chạy đạt, trước bước `assert.equal(hardFailures.length, 0)` để giao diện luôn hiển thị đủ FPS/Frame/Heap/DOM ngay cả khi 1 thẻ khác bị lỗi.
- **Gia cố Kịch bản `33`, `37` & `41` ([33](bug-hunter/scenarios/33-st-live-ui-card-import-lorebook-link-delete.scenario.mjs), [37](bug-hunter/scenarios/37-st-live-ui-persona-create-lorebook-lock-delete.scenario.mjs), [41](bug-hunter/scenarios/41-st-live-tab-switch-anti-reset-and-bg-trim.scenario.mjs), [cdp-driver.mjs](bug-hunter/cdp-driver.mjs), [run.mjs](bug-hunter/run.mjs)):**
  - Kịch bản `33`: Mở lại `#right-nav-panel` nếu thanh phải tự thu gọn trước khi bấm `#delete_button` và nhân hệ số `scaleTimeout`.
  - Kịch bản `37` + `cdp-driver.mjs` + `run.mjs`: Thêm `br.reload()` dọn `onbeforeunload`/`dialog[open]`, nới timeout từng lượt thăm dò `waitFor()`, và tự thử tải lại 1 lần kèm log chi tiết nếu `ensurePageReady` bị nghẽn tải trang sau F5.
  - Kịch bản `41` + `filterFatalBrowserEvents`: Tách riêng lỗi nội bộ iframe thẻ bên thứ 3 (`about:srcdoc` không chứa code ST-SpeedBoost) khỏi lỗi JS nghiêm trọng, và ưu tiên mở thẻ có lời chào trước khi kiểm tra chuyển tab.
- **Sửa giao diện nút `?` giải thích thuật ngữ ([bug-hunter/public/index.html](bug-hunter/public/index.html)):** Tăng độ ưu tiên `button.qmark` với `padding: 0; line-height: 1;` để nút giữ đúng hình tròn `18×18px` thay vì bị rule `button` toàn cục kéo thành hình bầu dục.
- **Kiểm thử hồi quy:** Bổ sung `P113` trong [v10-architecture.test.mjs](tests/v10-architecture.test.mjs).

---

## v10.9.5 (2026-12-15) — Vá Mất Hiển Thị Backup Vĩnh Viễn, Backup Chat Nguyên Tử Khi Tắt CMD & Dự Phòng Lưu 2 Chiều

- **Vá lỗi danh sách Kho Backup Vĩnh Viễn bị ẩn mất sau khi Áp dụng / Khôi phục ([optimizer-controller.mjs](modules/optimizer-controller.mjs), [modals.mjs](public/js/modals.mjs), [main.mjs](public/js/main.mjs)):**
  - Hàm `finalizeMutationScan` trước đây quên đính kèm `permanentBackups` vào `updatedScan`, khiến `renderScanReport` ghi đè `state.permanentBackups = []` dù file trong `_st_permanent_backups/` vẫn nằm nguyên trên đĩa.
  - `openBackupModal()` nay chủ động gọi `/api/backups` lấy danh sách mới nhất từ đĩa mỗi khi mở hộp thoại, hiển thị cảnh báo rõ nếu có file save vượt trần `80 MB`, và `runApply()` báo trực tiếp mốc Backup Vĩnh Viễn ngay trên banner hoàn tất.
- **Bảo toàn Backup Chat & xả hàng đợi khi đóng cửa sổ CMD ([chats-and-tokens.mjs](modules/patches/chats-and-tokens.mjs), [core-patch-inspector.mjs](modules/core-patch-inspector.mjs)):**
  - Chuyển cả `backupChat` thường và `_stRunLargeBackupCopy` sang ghi file `.sttmp.` rồi `rename` nguyên tử (`_stAtomicBackupV1095`), chỉ dọn các bản backup cũ **sau khi** đổi tên thành công.
  - Gắn `process.prependListener('SIGINT' | 'SIGTERM', _stFlushAllChatBackupsSync)` bên cạnh `exit` để xả đồng bộ các bản backup chat đang hẹn giờ ngay khi người dùng tắt CMD bằng `Ctrl+C` hoặc đóng cửa sổ.
- **Dự phòng lưu chat 2 chiều khi gặp `413 / 5xx` ([chats-and-tokens.mjs](modules/patches/chats-and-tokens.mjs), [core-patch-inspector.mjs](modules/core-patch-inspector.mjs)):**
  - Nếu `/api/chats/save` trả về HTTP `413` hoặc `>= 500`, trình duyệt tự động thử lại qua đường stream `/api/chats/st-save-stream`; ngược lại nếu đường stream trả về `404` hoặc `>= 500`, tự thử lại qua `/api/chats/save`.
- **Kiểm thử hồi quy:** Bổ sung `P112` trong [v10-architecture.test.mjs](tests/v10-architecture.test.mjs).

---

## v10.9.4 (2026-12-15) — Bug Hunter #41: Kiểm Thử Chuyển Tab Chrome Thật (Chống Reset Web & Xả Cache Nền)

- **Bổ sung hàm chuyển tab thật `switchTabAndReturn()` ([cdp-driver.mjs](bug-hunter/cdp-driver.mjs)):** Mở tab Chrome thứ hai qua CDP (`/json/new` → `/json/activate/` → `/json/close/` luôn đóng sạch trong `finally`), xác nhận `document.visibilityState` chuyển thật giữa `hidden` và `visible` qua từng lượt.
- **Thêm Kịch bản #41 ([41-st-live-tab-switch-anti-reset-and-bg-trim.scenario.mjs](bug-hunter/scenarios/41-st-live-tab-switch-anti-reset-and-bg-trim.scenario.mjs)):** Mở sẵn thẻ nhân vật, gõ chữ nháp vào `#send_textarea`, chuyển sang tab khác 3 lượt liên tiếp rồi quay lại kiểm tra: 0 tự F5/reload, còn nguyên nháp & nội dung chat, `Web Lock` còn giữ, `bgTrims` tăng `>= +3` (tự xả cache nền), Service Worker không cache HTML điều hướng và 0 lỗi JS/HTTP.
- **Cập nhật bộ đếm Bug Hunter `40 → 41` ([bug-hunter/public/index.html](bug-hunter/public/index.html), [bug-hunter/run.mjs](bug-hunter/run.mjs)) & Kiểm thử hồi quy `P111` ([v10-architecture.test.mjs](tests/v10-architecture.test.mjs)).**

---

## v10.9.3 (2026-12-15) — Vá Vòng Lặp Cài `patch_chats_buffer` & Triệt Tiêu Nguyên Nhân Reset Tab Từ v10

- **Vá lỗi không cài được mục `patch_chats_buffer` ("Lá chắn Chống Mất Save & Backup an toàn v9.0.9 + Nạp chat 13.5×", [chats-and-tokens.mjs](modules/patches/chats-and-tokens.mjs), [core-patch-inspector.mjs](modules/core-patch-inspector.mjs)):**
  - Bộ quét `inspectCorePatches` kiểm tra 3 điểm nâng cấp (`oldSelectCharOrder`, `preResultAnchor`, `(trimmedChat.length === 0 && !metadata?.integrity)`), nhưng nhánh trả về sớm `already_applied` của bộ vá `rChatClient` bị thiếu 3 điều kiện này khiến máy còn bản cũ bị lặp vòng **Cần tối ưu → SKIPPED**. Đã tách chung hàm `hasAllChatClientMarkers()` (hỗ trợ cả file xuống dòng Windows `CRLF`), đồng bộ `patchedSrv` với `const outLine = line;` và thêm nhánh thay thế dự phòng cho điều kiện `trimmedChat.length === 0`.
- **Vá nốt 3 nguyên nhân phát sinh từ nhánh `v9.1 / v10` gây trình duyệt tự reset tab SillyTavern ([st-v8-sw.js](templates/st-v8-sw.js), [runtime-guards.js](extensions/ST-SpeedBoost/runtime-guards.js)):**
  - **Service Worker ([st-v8-sw.js](templates/st-v8-sw.js)):** Trả về trực tiếp trước `event.respondWith` đối với mọi request điều hướng (`navigate` / `document`), trang `/`, ảnh/avatar/audio (chỉ xử lý các đuôi tài nguyên tĩnh `.js/.mjs/.css/.woff2/.svg`), và bỏ qua đồng bộ nếu URL không nằm trong `manifestSet` đã nạp — loại bỏ chi phí thức Service Worker và Cache Storage không cần thiết.
  - **Xả bản sao `settings.json` trong `installSaveSettingsGuard` ([runtime-guards.js](extensions/ST-SpeedBoost/runtime-guards.js)):** Tự giải phóng `lastSavedSettingsBody` (~20–30 MB) ngay khi hết cửa sổ chống lưu trùng 15 giây và ngay lập tức khi chuyển tab (`__ST_V8_TRIM_SAVE_GUARD__`) trong `installTabAntiResetGuard`.
  - **Thu gọn Telemetry v10 (`createTelemetryReporter`, [runtime-guards.js](extensions/ST-SpeedBoost/runtime-guards.js)):** Thêm hẹn giờ an toàn và lắng nghe `visibilitychange` để không treo `requestAnimationFrame` khi đổi tab giữa chừng, giãn chu kỳ thu thập từ 60s lên 300s và tự dừng sau tối đa 6 mẫu mỗi phiên.
- **Kiểm thử hồi quy:** Bổ sung `P109` ([v10-architecture.test.mjs](tests/v10-architecture.test.mjs)) & `P110` ([frontend-sidecars.test.mjs](tests/frontend-sidecars.test.mjs)).

---

## v10.9.2 (2026-12-15) — Vá Lỗi Lưu Chat `const outLine` (`Chat could not be saved`), Nâng Cấp Từ `v5.x`, Giảm Reset Tab Chrome & Gia Cố Bug Hunter

- **Vá lỗi crash `TypeError: Assignment to constant variable` trên `/api/chats/st-save-stream` ([chats-and-tokens.mjs](modules/patches/chats-and-tokens.mjs), [waves-v8-v9-v10.mjs](modules/patches/waves-v8-v9-v10.mjs)):**
  - Chuyển `const outLine = line;` thành `let outLine = line;` và chỉ gán lại `outLine = JSON.stringify(headerObj)` khi tường lửa biến thực sự có sửa header — loại bỏ lỗi HTTP 500 kèm thông báo đỏ `Chat could not be saved` khi lưu chat qua đường stream.
- **Vá lỗi nâng cấp từ `v5.x` lên `v10.x` ([chats-and-tokens.mjs](modules/patches/chats-and-tokens.mjs), [core-patch-inspector.mjs](modules/core-patch-inspector.mjs), [save-safety-auditor.mjs](modules/save-safety-auditor.mjs)):**
  - Chặn tình huống Bước 5 gắn dấu `_stSaveSafetyShieldV908` sớm khiến Bước 6 bỏ qua việc gỡ `const _stKeepRecent = 30;` và bỏ qua nâng cấp `_stEstHeavy` lên ngưỡng `64 MB` (`v5.x → v10.x`).
  - Nâng cấp `inspectCorePatches` & `runSaveSafetyAudit` để phát hiện bản `chats.js` / `script.js` bị lỗi cũ và tự sửa sạch khi bấm Áp dụng Tối ưu.
- **Chống Chrome tự reset tab SillyTavern khi chuyển tab ([st-v8-settings-client.js](templates/st-v8-settings-client.js), [st-v9-prompt-memo.js](templates/st-v9-prompt-memo.js), [st-v8-media-lru.js](templates/st-v8-media-lru.js), [runtime-guards.js](extensions/ST-SpeedBoost/runtime-guards.js), [browser-audit.mjs](modules/browser-audit.mjs), [index.html](public/index.html)):**
  - Thu gọn bộ nhớ đệm giữ trên trình duyệt: đổi `SettingsSaveCoordinator` sang băm 128-bit `h128` kèm giới hạn cache `4 MB` (`0 MB` trên máy RAM yếu), thêm giới hạn dung lượng `maxTotalChars` cho `PromptTurnMemoizer` (`6 MB` / `2 MB`), tự xả cache dư khi tab ẩn (`visibilitychange -> hidden`), giữ Web Lock `st_lagfix_tab_keepalive` chống đóng băng tab nền, và bổ sung hướng dẫn định dạng host + `chrome://discards`.
- **Gia cố Bug Hunter chạy ổn định trên máy người dùng ([cdp-driver.mjs](bug-hunter/cdp-driver.mjs), các kịch bản `11, 12, 19, 25, 40`):**
  - Bổ sung cơ chế fallback `el.click()` trong `realClick` khi nút bị che hoặc cửa sổ bị mất focus, loại trừ lỗi 404 ảnh nền/locale extension thiếu sẵn trên máy (`BENIGN_HTTP_RE`), nới timeout đánh giá kịch bản `11`, bỏ qua toast cấu hình người dùng ở `12`/`25`, phân biệt drawer rỗng `0` mục ở `19`, và tự thử lại CSRF khởi động ở `40`.
- **Kiểm thử hồi quy:** Bổ sung `P107` & `P108` trong [v10-architecture.test.mjs](tests/v10-architecture.test.mjs).

---

## v10.9.1 (2026-12-15) — Vá Lỗi Chạy Đua Bấm F5 Quá Sớm Ở Kịch Bản 33, 36 & 37 (Bug Hunter)

- **Vá kịch bản `33` ([33-st-live-ui-card-import-lorebook-link-delete.scenario.mjs](bug-hunter/scenarios/33-st-live-ui-card-import-lorebook-link-delete.scenario.mjs)):** Khi bấm lưu gắn Lorebook cho nhân vật, **Primary Lorebook** được ghi vào file PNG qua `/api/characters/merge-attributes` (tách riêng với `settings.json`). Bổ sung vòng kiểm tra cả `/api/characters/get` lẫn `/api/settings/get` xác nhận server đã ghi xong cả 2 phần rồi mới bấm `F5`.
- **Vá kịch bản `36` ([36-st-live-ui-regex-create-edit-save-delete.scenario.mjs](bug-hunter/scenarios/36-st-live-ui-regex-create-edit-save-delete.scenario.mjs)):** Bỏ thời gian chờ cứng `1400 ms` dễ cắt ngang `saveSettingsDebounced()` (1000 ms + gom patch); chờ đóng hộp thoại và xác nhận `/api/settings/get` trên server đã lưu tên Regex mới chỉnh (`BH_UI_Regex_Edited_*`) trước khi `F5`, và xác nhận xóa sạch xong trước khi sang bài `37`.
- **Gia cố chủ động kịch bản `37` ([37-st-live-ui-persona-create-lorebook-lock-delete.scenario.mjs](bug-hunter/scenarios/37-st-live-ui-persona-create-lorebook-lock-delete.scenario.mjs)):** Thay ngủ cứng `2000 ms` bằng xác nhận `/api/settings/get` đã lưu đủ tên, mô tả, Lorebook và khóa gắn Card của Persona trước khi `F5`.
- **Kiểm thử hồi quy:** Bổ sung `P106` trong [v10-architecture.test.mjs](tests/v10-architecture.test.mjs).

---

## v10.9.0 (2026-12-15) — Cảnh Báo Ổ Đĩa Gần Đầy, Đổi Ổ Chứa File Tạm & Thùng Rác Tạm Khôi Phục Được (`%TEMP%`)

- **Quét dung lượng ổ đĩa & Chọn ổ đĩa chứa file tạm khác ([temp-storage.mjs](bug-hunter/temp-storage.mjs), [run.mjs](bug-hunter/run.mjs), [web-server.mjs](bug-hunter/web-server.mjs), [index.html](bug-hunter/public/index.html)):**
  - Tự đo dung lượng trống thực tế bằng `fs.statfsSync` và ước lượng mức cần dùng cho lượt test: báo **Vàng (`< 3 GB`)** hoặc **Đỏ (`< 1.5 GB` hoặc `< 2×` dung lượng cần)** kèm xác nhận trước khi chạy khi ở mức Đỏ.
  - Bổ sung nút chọn nhanh ổ đĩa còn trống nhiều chỗ (VD `D:\ST-BugHunter-Temp`), ô nhập đường dẫn tùy chọn (`tempBaseDir` / `--temp-dir`), chặn tuyệt đối các đường dẫn hệ thống hoặc bên trong `data/` & Backup gốc (`SECURITY_BLOCK`).
- **Giữ file tạm mặc định (`keepTemp: true`) & Quản lý Xóa / Thùng rác tạm / Khôi phục ([temp-storage.mjs](bug-hunter/temp-storage.mjs), [st-sandbox-data.mjs](bug-hunter/st-sandbox-data.mjs), [st-live-runner.mjs](bug-hunter/st-live-runner.mjs), [cdp-driver.mjs](bug-hunter/cdp-driver.mjs)):**
  - Đặt mặc định giữ lại thư mục tạm sau khi chạy xong (có cờ CLI `--auto-cleanup-temp` khi muốn tự dọn ngay) và gom `bh-launch-*.cmd` vào trong chính thư mục sandbox.
  - Bổ sung hai nút cạnh nhau trên Web UI (`GET /api/storage-status`, `POST /api/temp/trash`, `POST /api/temp/restore`, `POST /api/temp/purge`): **🗂️ Chuyển vào Thùng rác tạm** (ghi `manifest.json` để bấm **↩️ Khôi phục lại** bất cứ lúc nào) và **🗑️ Xóa hẳn file tạm ngay** (yêu cầu xác nhận), hoàn toàn tách biệt với Kho Backup Vĩnh Viễn.
- **Kiểm thử hồi quy:** Bổ sung `P105` trong [v10-architecture.test.mjs](tests/v10-architecture.test.mjs).

---

## v10.8.1 (2026-12-15) — Vá Lỗi Bỏ Sót Thay Đổi Cài Đặt Giữa Lúc Lưu & Race Kịch Bản 29

- **Vá lỗi chụp mốc `captureBaseline` muộn trong [st-v8-settings-client.js](templates/st-v8-settings-client.js) (`_fullSaveWithSafeBaseline`):** Chuyển `captureBaseline` lên **trước** khi gửi `fallbackFullSaveFn()` (tắt `baselineSynced` suốt lúc gửi mạng và chỉ bật lại khi lưu thành công). Nhờ đó, bất kỳ cài đặt nào bị sửa giữa lúc lượt lưu đầy đủ đang gửi đi sẽ **không** bị ghi nhận nhầm là đã lên server, nên lượt lưu nối tiếp không bao giờ bỏ qua nhầm thành `noop`.
- **Vá race sự kiện cũ ở kịch bản `29` ([29-st-live-settings-ui-persist-and-sw-freshness.scenario.mjs](bug-hunter/scenarios/29-st-live-settings-ui-persist-and-sw-freshness.scenario.mjs)):** Chờ tối đa `4000 ms` đồng bộ kiểm tra `/api/settings/get` sau `SETTINGS_UPDATED` nếu sự kiện đầu tiên đến từ lượt lưu trước đó còn sót lại.
- **Kiểm thử hồi quy:** Bổ sung `P104` trong [v10-architecture.test.mjs](tests/v10-architecture.test.mjs) kiểm chứng đột biến `extension_settings` giữa lúc lưu `full_baseline`, `fallback_full` và lỗi mạng/trả về `false`.

---

## v10.8.0 (2026-12-15) — Bug Hunter: Chạy Nhanh Theo Khoảng / Từng Kịch Bản Cụ Thể & Tái Chạy Bài Lỗi

- **Bộ lọc chạy nhanh theo khoảng / danh sách trên CLI & Web API ([run.mjs](bug-hunter/run.mjs), [web-server.mjs](bug-hunter/web-server.mjs)):** Bổ sung `extractScenarioNumber`, `parseScenarioSelection`, `matchesScenarioSelection` hỗ trợ `--from <N>`, `--to <M>`, `--cases <spec>` (hoặc `--only` / `--range`, VD: `31`, `31-35`, `12,31-35,38`) và `--failed-only` (chỉ chạy lại các bài `status === 'fail'` ở lần chạy gần nhất).
- **Điều khiển trực tiếp trên Bug Hunter Web UI ([index.html](bug-hunter/public/index.html)):** Thêm khung **Từ bài → đến bài**, ô **Hoặc nhập lẻ/khoảng**, nút **🧹 Xóa lọc (Chạy Full 40 bài)**, nút **🔁 Chạy lại các bài LỖI vừa rồi** và nút **⚡ Chạy riêng #N** trên từng kịch bản; hiển thị xem trước chính xác số kịch bản sẽ chạy và nhắc chạy đủ 40 bài khi cập nhật.
- **Bảo toàn mốc lịch sử Full (`Regression Diff`):** Các lượt chạy chọn lọc (`isPartialRun: true`) tự động không ghi đè vào mốc lịch sử đầy đủ `bughunter-history.json` trừ khi truyền rõ `--save-history` / `saveHistory: true`.

---

## v10.7.1 (2026-12-15) — Vá Báo Động Giả Kịch Bản 31, Khung Cam Kết An Toàn Bug Hunter & Giới Hạn Số Mốc Backup Vĩnh Viễn

- **Vá báo động giả rò rỉ RAM ở kịch bản `31` ([cdp-driver.mjs](bug-hunter/cdp-driver.mjs), [31-st-live-memory-leak-and-orphan-iframe-stress.scenario.mjs](bug-hunter/scenarios/31-st-live-memory-leak-and-orphan-iframe-stress.scenario.mjs)):** Thêm hàm `collectGarbage()` (`HeapProfiler.collectGarbage`) và gọi trước mỗi mốc đo ở kịch bản `31` để đo đúng lượng RAM giữ lại thật sau khi Chrome dọn rác, loại bỏ chênh lệch do trình duyệt chưa kịp chạy GC.
- **Khung lưu ý an toàn nổi bật trên giao diện Bug Hunter ([index.html](bug-hunter/public/index.html)):** Giải thích rõ ngay đầu trang vì sao chạy Bug Hunter hoàn toàn không ảnh hưởng SillyTavern gốc (cổng tạm, `--dataRoot` hộp cát trong `%TEMP%`, khóa chặn ghi `data/` thật, luôn tạo Backup Vĩnh Viễn trước khi chạy).
- **Tùy chỉnh số lượng mốc Backup Vĩnh Viễn tối đa (`maxCount`) trên cả 2 giao diện ([permanent-backup.mjs](modules/permanent-backup.mjs), [modals.mjs](public/js/modals.mjs), [main.mjs](public/js/main.mjs), [patcher.mjs](modules/patcher.mjs), [optimizer-controller.mjs](modules/optimizer-controller.mjs), [web-server.mjs](bug-hunter/web-server.mjs), [run.mjs](bug-hunter/run.mjs)):** Mặc định `0` (Không giới hạn — không bao giờ tự xóa); nếu người dùng chọn mức trần `> 0` (`3`, `5`, `10`, `20` hoặc nhập tay), hệ thống tự xoay vòng xóa các mốc cũ nhất vượt quá số lượng đã chọn khi tạo mốc mới.
- **Vá lỗi chuyển thẻ nhanh trong `checkWorldInfo` (`_stWiSafeAnV1071`, [worldinfo-patches.mjs](modules/patches/worldinfo-patches.mjs), [core-patch-inspector.mjs](modules/core-patch-inspector.mjs)):** Bọc optional chaining bảo vệ `context.extensionPrompts?.[NOTE_MODULE_NAME]?.value ?? ''` trong `public/scripts/world-info.js`, tránh văng `TypeError: Cannot read properties of undefined (reading 'value')` khi một lượt quét World Info bất đồng bộ chạy chồng lúc người dùng đảo thẻ liên tục (kịch bản `31`).

---

## v10.7.0 (2026-12-15) — 40 Kịch Bản UI Thật (Card/Lore/Chat Completion Preset/Regex/Persona/TH/Ext), Bảng FPS/TBT & Từ Điển Người Mới

### Bổ sung 8 kịch bản thao tác giao diện UI thật mới (`33` → `40`)
- **`33`–`35` (Card, Lorebook, Chat Completion Preset trên UI thật):** Nâng cấp [cdp-driver.mjs](bug-hunter/cdp-driver.mjs) với `uploadFile` (`DOM.setFileInputFiles`), kiểm thử trực tiếp trên Chrome việc nạp file `.png`/`.json`, gắn Primary & Additional Lorebooks vào Card (`33`), tạo/sửa/xóa mục World Info (`34`), mở Prompt Manager của Chat Completion sửa nội dung + bật/tắt mục + đổi `temperature` rồi **ấn nút 💾 `#update_oai_preset`** và F5 xác minh bền vững trước khi bấm xóa (`35`).
- **`36`–`38` (Regex UI, Persona UI, TavernHelper Script):** Tạo/sửa/lưu/xóa quy tắc trên danh sách Regex ảo hóa (`36`); tạo Persona mới, sửa mô tả, gắn Lorebook Persona & khóa gắn theo Card rồi F5 (`37`); tạo/sửa/lưu/xóa Script của `TavernHelper / JS-Slash-Runner` kèm kiểm tra F5 (`38`).
- **`39`–`40` (Extension Manager UI & ST Trống 0 Extension ngoài):** Bổ sung [local-git-server.mjs](bug-hunter/local-git-server.mjs) phục vụ Git HTTP cục bộ (`127.0.0.1`) để test thật luồng Cài v1 → Update v2 → Xóa sạch Extension trong sandbox, kèm tùy chọn `--test-all-extensions` quét toàn bộ kho Extension Git trên máy (bản sao cục bộ nhanh hoặc GitHub thật); thêm kịch bản `40` test lại toàn bộ thao tác cốt lõi trên bản SillyTavern sạch không có extension bên thứ ba nào ngoài `ST-SpeedBoost`.

### Bảng Thông Số Hiệu Năng FPS/TBT, Gợi Ý Sửa Ngay & Từ Điển Thuật Ngữ Cho Người Mới
- **Đo thông số tổng hợp ([cdp-driver.mjs](bug-hunter/cdp-driver.mjs), [run.mjs](bug-hunter/run.mjs), [history-store.mjs](bug-hunter/history-store.mjs)):** Đo thật `Boot ms`, `FPS cuộn (Med/Min)`, `Frame Time (Med/P95/Max)`, `Long Tasks (>50ms)`, `TBT`, `RAM JS Heap`, `DOM Nodes`, `Iframes`, phân loại `GPU` và lưu ẩn danh thông số để so sánh `ΔFPS / ΔRAM / ΔTBT` giữa các lần chạy.
- **Giải thích thông số & Gợi ý tự động ([plain-glossary.mjs](modules/plain-glossary.mjs)):** Thêm nút **📖 Giải thích thuật ngữ** trên cả **ST-LagFix Optimizer** ([optimizer-controller.mjs](modules/optimizer-controller.mjs), [index.html](public/index.html), [modals.mjs](public/js/modals.mjs)), **Bug Hunter Web UI** ([web-server.mjs](bug-hunter/web-server.mjs), [index.html](bug-hunter/public/index.html)) và trong báo cáo HTML/Log ([report-html.mjs](bug-hunter/report-html.mjs), [report-log.mjs](bug-hunter/report-log.mjs)), kèm thẻ **💡 Gợi ý sửa ngay** và dấu `(?)` cạnh từng chỉ số.

### Sửa lỗi thật do Bug Hunter kịch bản `36` bắt được
- **Vá lỗi bấm nút Xóa / Chuyển nhóm Regex không có tác dụng (`_stRegexShadowFixV107`, [frontend-and-server.mjs](modules/patches/frontend-and-server.mjs)):** Trong bộ ảo hóa danh sách Regex (`_stRegexVirtV7`), biến cục bộ `const t = e.target` ở bộ lắng nghe `click` đã vô tình che mất hàm dịch `t\`...\`` của SillyTavern khiến bấm `.delete_regex`, `.move_to_global`, `.move_to_scoped`, `.move_to_preset` ném `TypeError`. Đã đổi tên thành `targetEl` và hỗ trợ tự động nâng cấp tại chỗ khi áp dụng lại.

---

## v10.6.0 (2026-12-15) — 32 Kịch Bản Săn Bug Toàn Diện & So Sánh Trước / Sau (Regression Diff)

### Bổ sung 7 kịch bản săn bug thực chiến mới (`26` → `32`)
- **`26-st-live-rp-edit-swipe-branch-dryrun`:** Thử sửa tin nhắn trên UI → F5 kiểm tra bền vững, đổi nhánh Swipe A↔B, chạy `Generate(..., dryRun=true)` bảo đảm 0 request ra API ngoài và test endpoint `/api/tokenizers/st-v8-batch-count`.
- **`27-st-live-multi-chat-switch-isolation`:** Đảo qua lại 2 chat `A ↔ B ↔ A ↔ B` + F5 trên cùng thẻ để bắt lỗi rò rỉ biến `variables` hoặc ghi đè chéo file save.
- **`28-st-live-card-search-tag-and-import-highlight`:** Gõ lọc `#character_search_bar`, xóa lọc khôi phục danh sách, nhập thẻ PNG mới và kiểm tra hàm cuộn ghim `scrollToAvatar` + hiển thị rõ không sụp khung.
- **`29-st-live-settings-ui-persist-and-sw-freshness`:** Thay đổi setting qua `saveSettingsDebounced` → F5 xác minh lưu bền vững qua Delta-Patch, đồng thời kiểm tra cache Service Worker (`st-v8-sw.js`) không giữ bản cũ của `/script.js`, `/scripts/st-v8-*`, `/scripts/st-v9-*`.
- **`30-st-live-media-animation-and-gpu-probe`:** Xác minh ảnh nội bộ tải đủ (`naturalWidth > 0`), CSS `@keyframes` không bị đóng băng toàn cục và kiểm tra `UNMASKED_RENDERER_WEBGL` (cảnh báo lỗi nếu tụt về Software/SwiftShader).
- **`31-st-live-memory-leak-and-orphan-iframe-stress`:** Stress Test chuyển thẻ 3 chu kỳ liên tiếp (bỏ qua thẻ ASMR nặng) để đo độ phình `JS Heap` và phát hiện rò rỉ `iframe` mồ côi.
- **`32-st-live-mobile-drawers-and-lan-zstd`:** Kiểm tra mở/đóng ngăn `#right-nav-panel`, `#rm_extensions_block`, modal `st-chatu8` vừa khít khung `390×844`, và gửi request giả lập LAN (`X-Forwarded-For`, `Accept-Encoding: zstd`) để xác minh nén Zstd trả JSON giải nén chuẩn.

### Lịch sử chạy & Bảng So sánh Trước / Sau (`Regression Diff`)
- **Lưu trữ nguyên tử an toàn quyền riêng tư ([history-store.mjs](bug-hunter/history-store.mjs)):** Lưu vòng đệm tối đa `20` lần chạy gần nhất tại `logs/bughunter-history.json` (ghi `.tmp` → `rename`, loại bỏ hoàn toàn đường dẫn ổ đĩa, tên người dùng và nội dung chat).
- **Web UI & API ([web-server.mjs](bug-hunter/web-server.mjs), [run.mjs](bug-hunter/run.mjs), [index.html](bug-hunter/public/index.html)):** Thêm route `GET /api/history` và thẻ **📊 So sánh Trước / Sau (Regression Diff)** hiển thị ngay lỗi mới (Regression), lỗi đã sửa và kịch bản chậm/nhanh hơn giữa 2 mốc.

---

## v10.5.0 (2026-12-14) — Cuộn Lên Xuống 5–6 Lượt Đa Tốc Độ & Tùy Chọn Trần Backup Vĩnh Viễn (Mặc Định 500 MB / Không Giới Hạn)

### Kiểm thử cuộn chuột thực tế đa dạng hơn
- **Luân phiên cuộn lên → xuống 5–6 lượt, đan xen nhanh & chậm ([cdp-driver.mjs](bug-hunter/cdp-driver.mjs)):** Bổ sung `realVariedScroll` cho trình duyệt thật: cuộn lên từ từ, kéo xuống nhanh, cuộn lên nhanh, cuộn xuống chậm... và áp dụng cho danh sách Regex ([11](bug-hunter/scenarios/11-st-live-browser-chatu8-mvu-regex-wi.scenario.mjs)), đo khung hình thẻ ([12](bug-hunter/scenarios/12-st-live-browser-open-card-scroll-and-lag.scenario.mjs)) và Vòng 2 tốc độ tối đa ([25](bug-hunter/scenarios/25-st-live-fast-burst-ui-race.scenario.mjs)).

### Tùy chọn giới hạn dung lượng Backup Vĩnh Viễn (500 MB / Tùy chỉnh / Không giới hạn)
- **Mở khóa trần tùy chọn ([permanent-backup.mjs](modules/permanent-backup.mjs)):** Bổ sung `resolvePermanentBackupCap` hỗ trợ mặc định `500 MB`, nhập mức MB cao hơn (`1 GB`, `2 GB`, tùy ý) hoặc `0` / `'unlimited'` (**Không giới hạn**, kèm fingerprint riêng để không tái sử dụng nhầm mốc giới hạn cũ).
- **Đồng bộ cả ST-LagFix Optimizer & Bug Hunter:** Thêm bộ chọn nhanh + ô nhập tay MB (`0 = ∞`) trong modal Backup ([modals.mjs](public/js/modals.mjs), [main.mjs](public/js/main.mjs), [patcher.mjs](modules/patcher.mjs), [optimizer-controller.mjs](modules/optimizer-controller.mjs)) và trên Bug Hunter Web UI / CLI `--backup-cap-mb` ([run.mjs](bug-hunter/run.mjs), [web-server.mjs](bug-hunter/web-server.mjs), [index.html](bug-hunter/public/index.html)).

### Kiểm thử
- Bổ sung **`P93`** & **`P94`** nâng tổng bộ test lõi lên **`92` bài test (`node --test tests/*.test.mjs`)**.

---

## v10.4.0 (2026-12-14) — Bug Hunter Mở Thật CMD `Start-Fast-Node.bat` + Trình Duyệt Có GPU, 2 Vòng Chuột Thật & Vá Sót File `.tmp`

### Mở thật cửa sổ CMD + Trình duyệt GPU & Kiểm tra 2 vòng
- **Mở cửa sổ CMD `Start-Fast-Node.bat` thật ([st-live-runner.mjs](bug-hunter/st-live-runner.mjs)):** Trên Windows mặc định khởi động qua `Start-Fast-Node.bat` kèm `--port` tạm và `--dataRoot` hộp cát tạm, giữ nguyên cấu hình tối ưu RAM/I-O thật mà không đụng cổng `8000` hay dữ liệu gốc.
- **Mở cửa sổ Chrome/Edge thật có GPU + Chuột thật CDP ([cdp-driver.mjs](bug-hunter/cdp-driver.mjs)):** Bỏ `--headless=new` và `--disable-gpu`, hỗ trợ `DevToolsActivePort` fallback, bổ sung `realClick` (có vòng tròn sáng báo vị trí bấm), `realWheelScroll` và chạy đủ **2 vòng**:
  - **Vòng 1 (Nhịp vừa mắt ~280 ms)** ở các bài `10`, `11`, `12`, `19`.
  - **Vòng 2 tốc độ tối đa (`25-st-live-fast-burst-ui-race`)**: chuyển nhanh nhiều thẻ, cuộn gắt và đóng/mở liên hoàn `st-chatu8` + ngăn Extension ở tốc độ `0 ms` nghỉ.
- **Giữ hiện trường khi có LỖI trên Web UI ([run.mjs](bug-hunter/run.mjs), [web-server.mjs](bug-hunter/web-server.mjs), [index.html](bug-hunter/public/index.html)):** Tự đóng sạch khi đạt 100%, giữ cửa sổ mở khi có lỗi để người dùng tự kiểm tra kèm nút **🧹 Đóng cửa sổ test (CMD + Trình duyệt)** (`/api/close-session`).

### Sửa lỗi thực tế phát hiện từ log người dùng
- **Vá Bài `21` (`Leftover temp files .stsave.*.tmp`) trong [chats-and-tokens.mjs](modules/patches/chats-and-tokens.mjs):** Thêm chốt chặn `request.aborted || request.destroyed || !request.complete` cho `/api/chats/st-save-stream` và chờ đóng hoàn toàn WriteStream (`close`) + thử `unlink` lặp lại tránh khóa file Windows (`_stSafeCleanupTmpFileV104`), đồng thời tự nâng cấp các bản `chats.js` đã vá trước đó.
- **Sửa báo cáo `.log` ([report-log.mjs](bug-hunter/report-log.mjs)):** Hiển thị đúng phiên bản `v10.4.0` và tách riêng tiêu đề/cột `Bảng chi tiết Extension đang bật:` khỏi `Bảng chi tiết 6 loại thẻ:`.

### Kiểm thử
- Bổ sung **`P91`** & **`P92`** nâng tổng bộ test lõi lên **`90` bài test (`node --test tests/*.test.mjs`)** cùng **`25` kịch bản thực tế** Bug Hunter.

---

## v10.3.0 (2026-12-14) — Kho Backup Vĩnh Viễn (≤ 500 MB), Test Toàn Bộ Extension, Test All Cards & 24 Kịch Bản Chống Mất Save

### Kho Backup Vĩnh Viễn không tự xóa (`modules/permanent-backup.mjs`)
- **Giới hạn `≤ 500 MB` & chỉ giữ file quan trọng:** Tự sao lưu `config.yaml`, `settings.json`, `secrets.json` cùng chat/preset/worldbook mới nhất (bỏ qua file đơn lẻ `> 80 MB` để không làm phình ổ đĩa), tự nhận diện trùng lặp bằng fingerprint để không chép đè tốn dung lượng.
- **Bất biến không bao giờ tự xóa:** Nằm riêng tại `_st_permanent_backups/`, không bị các chức năng dọn cache/backup cũ động tới; muốn xóa bắt buộc phải xác nhận chủ động từ người dùng (`userConfirmed: true`).
- **Tích hợp 2 chiều:** Tự động tạo trước khi `applyOptimizations` trong **ST-LagFix Optimizer** (kèm quản lý Tạo / Khôi phục / Xóa trong modal Backup) và trước khi **Bug Hunter** bật server sống (kèm bảng Kho Backup Vĩnh Viễn trên Web UI).

### Nâng cấp Bug Hunter lên 24 kịch bản thực tế (`bug-hunter/`)
- **Bài `19` (`19-st-live-all-enabled-extensions-health.scenario.mjs`):** Tự động kiểm tra toàn bộ extension bên thứ ba đang bật (nạp sạch 0 lỗi JS/404, bung/gập drawer cài đặt, bấm mở popup extension như `st-chatu8`, `st-chatu8-dna`, `ST-Copilot`...) và xuất bảng chi tiết từng extension.
- **Tùy chọn Test TẤT CẢ Card (`--card all`) + Dừng an toàn:** Thêm ước tính thời gian chạy, cảnh báo máy mạnh trước khi chạy, hiển thị tiến độ trực tiếp và nút `⏹️ Dừng an toàn` (`POST /api/stop` + `AbortSignal`).
- **5 kịch bản dữ liệu & mất Save mới (`20`–`24`) + Khóa cách ly `--dataRoot`:** Kiểm thử race condition lưu chat song song (`20`), ngắt streaming & header hỏng (`21`), đổi tên chat tiếng Việt giữ đồng bộ RAM cache (`22`), race lưu `settings.json` Delta-Patch (`23`), bảo vệ bất biến Kho Backup Vĩnh Viễn (`24`) và chốt `SECURITY_BLOCK` trong [st-live-runner.mjs](bug-hunter/st-live-runner.mjs).

### Kiểm thử
- Bổ sung **`P88`**, **`P89`**, **`P90`** nâng tổng bộ test lõi lên **`88` bài test (`node --test tests/*.test.mjs`)** cùng **`24` kịch bản thực tế** Bug Hunter.

---

## v10.2.0 (2026-12-14) — Bug Hunter Web UI Đủ 6 Loại Thẻ, Timeout Máy Yếu, Ảnh Lỗi & Xuất File `.log`

### Sửa 3 lỗi canh thời gian trong Bug Hunter
- **Bài `10` (`#right-nav-panel` bị đóng lúc đo):** Chờ `#preloader` ẩn và `jQuery` sẵn sàng trong `ensurePageReady`, đồng thời mở chắc chắn ngăn danh sách thẻ trước khi đo chiều cao thẻ (`> 10px`).
- **Bài `12` (`rendered 0 messages` do đo trúng khoảnh khắc đổi thẻ):** Reset `active_character` trong `settings.json` sandbox, gắn nhãn `data-bh-stale` cho tin Assistant cũ trước khi bấm mở Card mới và chờ đúng `avatar` đích xuất hiện kèm tin mới.
- **Bài `11` (`Worldbook mở 0 mục DOM`):** Kích hoạt sự kiện `change` qua `jQuery` trên `#world_editor_select` thay vì `Event('change')` thuần và chờ hàng mục DOM xuất hiện thật trước khi kiểm tra tìm kiếm.

### Tính năng mới cho Web UI & Báo cáo Bug Hunter
- **Phân loại kho thẻ tự động 6 nhóm ([card-catalog.mjs](bug-hunter/card-catalog.mjs), [st-sandbox-data.mjs](bug-hunter/st-sandbox-data.mjs)):** Quét `tEXt` PNG (`ccv3`/`chara`) bằng Node thuần để nhận diện **Thẻ nặng nhất, Thẻ nhẹ nhất, Thuần text, MVU/Zod, EJS + MVU/Zod, Frontend**, kèm menu tự chọn bất kỳ Card nào trên Web UI và bảng tổng hợp chi tiết 6 loại thẻ ngay trong kết quả bài `12`.
- **Chụp ảnh màn hình khi có lỗi ([cdp-driver.mjs](bug-hunter/cdp-driver.mjs), [run.mjs](bug-hunter/run.mjs)):** Tự động chụp ảnh JPEG qua CDP + gom chẩn đoán DOM khi kịch bản trình duyệt thất bại, hiện trực tiếp trên Web UI (bấm để phóng to) và nhúng vào báo cáo HTML.
- **Tùy chỉnh Timeout cho máy yếu & Tải file Log sạch ([web-server.mjs](bug-hunter/web-server.mjs), [report-log.mjs](bug-hunter/report-log.mjs), [index.html](bug-hunter/public/index.html)):** Thêm nút `1× / 1.5× / 2.5×` + ô nhập tay, CLI `--card` / `--timeout-scale`, và nút **Tải Log Lỗi (.log)** tự động che thư mục cá nhân/API key qua `/api/report.log?download=1`.

### Kiểm thử
- Bổ sung **`P86`** & **`P87`** nâng tổng bộ test lõi lên **`85` bài test (`node --test tests/*.test.mjs`)** cùng **`18` kịch bản thực tế** Bug Hunter.

---

## v10.1.0 (2026-12-14) — Bug Hunter v2: Giao Diện Web Riêng, Cách Ly `--dataRoot` & Đủ 18 Kịch Bản Thực Tế

### Nâng cấp kiến trúc Bug Hunter (`bug-hunter/`)
- **Cách ly hoàn toàn dữ liệu khi thử SillyTavern sống ([st-sandbox-data.mjs](bug-hunter/st-sandbox-data.mjs), [st-live-runner.mjs](bug-hunter/st-live-runner.mjs)):** Sinh thư mục `--dataRoot` tạm chứa bản sao nhẹ của settings/thẻ/Worldbook/Preset (không chép API key thật) để chạy thử mọi thao tác ghi/nhập/xóa/bảo vệ save mà **0 chạm 1 byte vào dữ liệu thật** và không đụng phiên ST đang mở ở `:8000`.
- **Gia cố trình điều khiển trình duyệt CDP ([cdp-driver.mjs](bug-hunter/cdp-driver.mjs)):** Sửa race condition điều hướng trang bằng `Page.loadEventFired`, gỡ listener sau khi lấy port WS, tự hủy promise khi WS đóng, bắt thêm `Network.loadingFailed`, tự xử lý hộp thoại `alert`/`confirm`, và hỗ trợ đổi kích thước khung hình di động (`setViewport`).
- **Mở rộng từ `12` lên `18` kịch bản săn bug (`bug-hunter/scenarios/01..18`):**
  - **Nhóm Nhập/Mở/Xóa & Toàn vẹn nội dung (`13`–`15`):** Nhập Card PNG Tiếng Việt + Lore → kiểm tra `/api/characters/get` & `/all` → xóa sạch; Tạo Lorebook + sửa Delta `/edit-entry` + kiểm tra `/wi-page` → xóa sạch; Lưu Preset OpenAI → kiểm tra `/st-get-openai` → xóa sạch.
  - **Nhóm Save, Chống Mất Save & Lag (`12`, `16`):** Mở thẻ thật + kiểm tra nội dung `.mes_text` nguyên vẹn + đo độ mượt cuộn `medFrameMs`/`maxFrameMs`; Lưu chat 6 tin + giả lập tụt đột ngột về **0 tin** (`/api/chats/save`) và tin giữ chỗ **`"..."`** (`/api/chats/st-save-stream`) để xác minh server **chặn ghi đè**, giữ nguyên 6 tin & tạo bản cứu hộ `_safety_protected/`, đồng thời kiểm tra Settings Delta-Patch.
  - **Nhóm Toàn Diện UI & Vòng Đời (`11`, `17`, `18`):** Mở thật `#ch-settings-modal` (`st-chatu8`), kiểm tra MVU Stop Guard, mở & cuộn Tab Regex, chọn mở & gõ tìm trong Worldbook Editor, kiểm tra giao diện **di động `390×844`** + AI Stream `O(T)`, và kiểm tra vòng đời nâng cấp → `restoreBackup()` trên bản sao ST thật.
- **Giao diện Web riêng cho người dùng & Báo cáo HTML ([web-server.mjs](bug-hunter/web-server.mjs), [public/index.html](bug-hunter/public/index.html), [report-html.mjs](bug-hunter/report-html.mjs)):** Bấm đúp `Chay-San-Bug.bat` / `Chay-San-Bug.command` để mở web tối đồng bộ với Optimizer, chọn chế độ chạy (Toàn diện 18 kịch bản / CRUD / Save & Lag / Offline), xem tiến độ trực tiếp và xuất báo cáo HTML offline; AI/CLI chạy gọn bằng `node bug-hunter/run.mjs`.

### Lỗi thật trên SillyTavern do Bug Hunter v2 phát hiện & vá ngay trong `v10.1.0`
- **Chặn crash Server (`unhandledRejection`) khi lá chắn Save ném lỗi ([chats-and-tokens.mjs](modules/patches/chats-and-tokens.mjs), [worldinfo-patches.mjs](modules/patches/worldinfo-patches.mjs), [st-v8-storage-engine.js](templates/st-v8-storage-engine.js)):** Kịch bản `16` bắt được lỗi thực tế trên `/api/chats/st-save-stream`: các hàm hàng đợi ghi file (`_stEnqueueChatFileOp`, `_stWritePresetAtomic`, `_stWriteWorldInfoAtomic`, `enqueueFileOp`) dùng nhánh rời `next.finally(() => ...)` không gắn `.catch(() => {})`, khiến khi `IntegrityMismatchError` chặn ghi đè `"..."` hoặc 0 tin, nhánh `finally` phát sinh lỗi thoát ngầm làm sập server Node thay vì trả HTTP `400`. Đã vá triệt để cả 4 hàng đợi kèm nhánh tự nâng cấp sạch cho bản ST đã vá sẵn.

### Kiểm thử
- Bổ sung **`P84`** & **`P85`** nâng tổng bộ test lõi lên **`83` bài test (`node --test tests/*.test.mjs`)** cùng **`18` kịch bản thực tế** của Bug Hunter v2.

---

## v10.0.1 (2026-12-14) — Công Cụ Săn Bug Sống Trên SillyTavern & Vá Sạch 6 Lỗi Thực Tế

### Công cụ mới: ST-LagFix Bug Hunter (`bug-hunter/` + `Chay-San-Bug.bat` / `Chay-San-Bug.sh`)
- Kiến trúc mở rộng 1 file = 1 kịch bản lỗi (`bug-hunter/scenarios/*.scenario.mjs`): chỉ cần chạy 1 lệnh là tự kiểm tra đồng thời các lỗi nối dây nội bộ và lỗi thật sau khi áp dụng lên SillyTavern (kiểm tra cú pháp toàn bộ file đã vá, chạy thử server SillyTavern thật ở cổng ngẫu nhiên, mở trình duyệt thật Chrome/Edge headless bằng WebSocket có sẵn trong Node để bắt lỗi JS/HTTP, mở danh sách thẻ, mở World Info, kiểm tra `st-chatu8`, MVU và mở thẻ đọc-chỉ + cuộn `#chat`).

### 6 Sửa Lỗi Trọng Tâm (Critical & High)
1. **Chặn `Number(null) === 0` trong Telemetry ([telemetry-store.mjs](modules/telemetry-store.mjs), [st-v10-server-plugin.mjs](templates/st-v10-server-plugin.mjs))**: Thêm hàm lọc số `toNonNegFinite()` giữ nguyên giá trị trống `null` cả lúc ghi lẫn lúc đọc lại (tránh báo giả `0 FPS` khi tab ẩn).
2. **An toàn `NODE_OPTIONS` trên mọi máy & tiến trình con ([server-ram-policy.mjs](modules/server-ram-policy.mjs), [st-v10-preload.mjs](templates/st-v10-preload.mjs))**: Gỡ `--import ./src/st-v10-preload.mjs` khỏi biến `NODE_OPTIONS` dùng chung để không làm sập tiến trình Node con chạy ở thư mục khác hoặc Node cũ; chuẩn hóa đường dẫn preload theo `import.meta.url`.
3. **Đồng bộ Sổ Đăng Ký & Preflight ([patch-registry.mjs](modules/patch-registry.mjs), [preflight-engine.mjs](modules/preflight-engine.mjs))**: Sửa 4 đường dẫn file thật (`public/scripts/a11y.js`, `src/users.js`, bổ sung `public/scripts/chats.js`, `public/scripts/filters.js`, `public/st-v8-sw.js`) và tên sidecar để Preflight không bỏ sót và báo Xanh giả.
4. **Sửa Giao Diện Preflight Đỏ & Vàng ([optimizer-controller.mjs](modules/optimizer-controller.mjs), [v10-panels.mjs](public/js/v10-panels.mjs))**: Trả HTTP `200` cho báo cáo Preflight hoàn chỉnh (`green`/`yellow`/`red`), hiển thị đầy đủ danh sách `incompatibleFiles` ở trạng thái Vàng, thêm thông báo khi chưa chọn mục nào, và bọc `try/catch/finally` cho các nút Telemetry.
5. **Kích hoạt lại nhánh dự phòng cấu trúc `chats.js`/`script.js` ([chats-and-tokens.mjs](modules/patches/chats-and-tokens.mjs), [save-safety-auditor.mjs](modules/save-safety-auditor.mjs))**: Kiểm tra đúng mẫu kết quả cuối thay vì từ khóa có sẵn trong code gốc giúp nhánh fallback `replaceTokenSequence` hoạt động thật trên bản ST tương lai; tránh `Number('') === 0` khi đọc giới hạn backup YAML.
6. **Chuẩn hóa Plugin Server v10 ([st-v10-server-plugin.mjs](templates/st-v10-server-plugin.mjs), [st-v9-wi-pager.js](templates/st-v9-wi-pager.js), [st-v8-ext-loader.js](templates/st-v8-ext-loader.js))**: Sửa `serverDirectory` theo vị trí plugin thay vì `process.cwd()`, truyền đúng `userExtDir` + `globalExtDir` cho `/extensions-bundle` (đúng loại `system | local | global`), đồng bộ schema `files` ở `/asset-manifest`, thêm LRU cache `(mtimeMs, size)` kèm `keyCount` cho `/wi-page` & `/wi-keys`, và sửa URL `/api/extensions/st-v8-manifests` trong `fetchExtensionsBundleWithFallback`.

---

## v10.0.0 (2026-12-14) — Đại Tu Kiến Trúc 5 Trụ Cột: Chạy Thử Trong RAM, Plugin Server, Tự Kiểm Định Save & Đo Trước/Sau Thực Tế

### 5 Trụ Cột Kiến Trúc Mới
1. **Chạy thử trong RAM & Sổ Đăng Ký Thống Nhất ([preflight-engine.mjs](modules/preflight-engine.mjs), [patch-registry.mjs](modules/patch-registry.mjs))**:
   - Thống nhất toàn bộ thông tin, file đích và thứ tự phụ thuộc của mọi gói tối ưu vào `PATCH_REGISTRY` (`resolvePatchOrder`).
   - Thêm nút **"🧪 Chạy thử trong RAM"** (`POST /api/preflight`) chạy thử toàn bộ bản vá cùng kiểm tra cú pháp `node --check` trong hộp cát tạm (`0` byte chạm vào thư mục SillyTavern thật), trả kết quả đèn **Xanh / Vàng / Đỏ** trước khi áp dụng.
2. **Plugin Server 0-Xung-Đột & Node Preload ([st-v10-server-plugin.mjs](templates/st-v10-server-plugin.mjs), [st-v10-preload.mjs](templates/st-v10-preload.mjs), [server-ram-policy.mjs](modules/server-ram-policy.mjs))**:
   - Hạng mục `patch_v10_server_plugin` triển khai `plugins/st-lagfix-server/index.mjs` (`/api/plugins/st-lagfix-server`: `/health`, `/extensions-bundle`, `/asset-manifest`, `/ext-cache`, `/wi-page`, `/wi-keys`, `/telemetry`), bật `enableServerPlugins: true` trong `config.yaml` (giữ nguyên toàn bộ hạn mức backup), và gắn `src/st-v10-preload.mjs` qua launcher để nạp V8 Compile Cache không cần sửa `server.js`.
   - Thêm đường fallback an toàn cho [st-v8-ext-loader.js](templates/st-v8-ext-loader.js) và [st-v9-wi-client.js](templates/st-v9-wi-client.js) sang plugin khi bản ST chưa vá route cũ.
3. **Bộ Móc Nối Hiểu Cấu Trúc JS ([structural-patcher.mjs](modules/structural-patcher.mjs))**:
   - Bổ sung bộ tách từ vựng JS thuần không cần thư viện ngoài (bỏ qua khoảng trắng, comment, nhận diện chuỗi mẫu `${...}` và RegExp), tìm hàm (`findFunctionBlock`) và cụm lệnh (`findStatementAnchor`) để làm fallback bền vững trong `patch_chats_buffer` và `showWorldEditor`.
4. **Chia Gọn `patcher.mjs` & Nút *"🛡️ Kiểm tra An toàn Save (3 giây)"* ([patcher.mjs](modules/patcher.mjs), `modules/patches/*.mjs`, [save-safety-auditor.mjs](modules/save-safety-auditor.mjs))**:
   - Rút gọn `modules/patcher.mjs` từ `12.189` dòng xuống `87` dòng điều phối sạch sẽ, tách thành `6` mô-đun chuyên biệt trong `modules/patches/`.
   - Thêm nút **"🛡️ Kiểm tra An toàn Save (3 giây)"** (`POST /api/save-safety-audit`) kiểm định `8` chốt chặn: hạn mức backup, kho `_safety_protected/`, lá chắn `chats.js` + `script.js`, Delta-Save mặc định tắt, thử nghiệm tụt 4 tin → 0 tin giả lập, MVU/API guard và cú pháp JS lõi.
5. **Cầu Nối Đo Thực Tế "Trước / Sau" ([telemetry-store.mjs](modules/telemetry-store.mjs), [runtime-guards.js](extensions/ST-SpeedBoost/runtime-guards.js), [v10-panels.mjs](public/js/v10-panels.mjs))**:
   - `ST-SpeedBoost` gửi nhẹ số liệu thuần số (thời gian mở ST, FPS, Long Task, DOM, RAM) về `/api/plugins/st-lagfix-server/telemetry` (tuyệt đối không gửi nội dung chat hay thông tin cá nhân) để hiển thị ngay mức cải thiện **Trước / Sau** trên bảng điều khiển Optimizer.

### Kiểm thử
- Bổ sung tệp [v10-architecture.test.mjs](tests/v10-architecture.test.mjs) (`P77`–`P83`) nâng tổng bộ test lên **`81` bài test tự động**, đạt 100% (`0` lỗi, `0` bỏ qua).

---

## v9.1.1 (2026-12-14) — Vá Toàn Diện Độ Ổn Định Save, Cài Đặt Delta, Bộ Quét & Sidecar Trước Lên v10

### Sửa lỗi Trọng tâm (Critical & High)
- **Đủ 3 lớp bảo vệ Save & đồng bộ trình quét ([patcher.mjs](modules/patcher.mjs), [core-patch-inspector.mjs](modules/core-patch-inspector.mjs))**: Chạy vô điều kiện các bước bảo vệ `6e`/`6f`/`6g` và nâng cấp khối chặn cũ trên máy cài mới; cập nhật `patchedCli` kiểm tra đủ cả 3 lớp (`!oldSelectCharOrderCli`, `!preResultAnchorCli`, và tham số mới `metadata?.integrity`); bỏ mô tả tính năng cũ đã gỡ trên giao diện.
- **Bảo vệ xóa khóa cài đặt Delta & dọn lỗi ghi ([st-v8-settings-client.js](templates/st-v8-settings-client.js), [st-v8-settings-engine.js](templates/st-v8-settings-engine.js), [runtime-guards.js](extensions/ST-SpeedBoost/runtime-guards.js))**: Ghi nhớ chữ ký đầy đủ cho nhánh cài đặt `> 8 KB` không đổi để tránh rụng key khi xóa khóa anh em; hủy `parsedSettingsCache` nếu ghi đĩa thất bại; theo dõi `inFlightCount` + reset `lastSavedSettingsBody` lúc gửi tin để tránh hoàn tác nhầm khi đang lưu song song; giải phóng trạng thái nút Dừng MVU khi nhận `GENERATION_STOPPED` không kèm `genId`.
- **An toàn triển khai & khôi phục ([patch-primitives.mjs](modules/patch-primitives.mjs), [patcher.mjs](modules/patcher.mjs), [scanner.mjs](modules/scanner.mjs))**: Thêm mili-giây vào tên thư mục backup và đánh số chống trùng; tự hoàn tác toàn bộ file khi `deploySpeedBoostFiles` gặp lỗi cú pháp JS; lưu manifest backup khi hủy giữa chừng vì lệch ngữ cảnh regex hoặc tắt chế độ siêu nhẹ lỗi; gia cố `installLagProfiler` qua `BackupSession` (không `rmSync` bừa khi thất bại); lưu trạng thái tắt `ST-Pipeline-Profiler` trước khi ghi `settings.json` và bổ sung cờ `pipelineProfilerDisabled` vào bộ quét; dọn mã chết ở `patch_sqlite_index` và bổ sung ghi nhận tương thích trên các nhánh vá lõi còn thiếu.

### Sửa lỗi Ổn định & Giao diện (Medium & Low)
- **Service Worker, Worldbook & Tìm kiếm SQLite ([st-v8-sw.js](templates/st-v8-sw.js), [st-v9-wi-client.js](templates/st-v9-wi-client.js), [st-sqlite-store.js](templates/st-sqlite-store.js), [st-v9-cdn-cache.js](templates/st-v9-cdn-cache.js))**: Nạp lại metadata cache của SW khi khởi động lại từ ngủ đông; tối ưu kiểm tra cache Worldbook theo từng khóa giữ nguyên tốc độ khi mở sách lớn và hỗ trợ xóa mục đúng cách trong chế độ lưu từng phần; giới hạn đọc đầu file `256 KB` khi kiểm tra tụt dung lượng save và bảo vệ ngưỡng chuỗi V8 khi tạo vault; tự dọn chỉ mục Worldbook đã xóa trên đĩa, thoát `%`/`_`/`\` trong tìm kiếm `LIKE`, chuyển truy vấn chứa dấu `_` sang `LIKE` an toàn (tránh lỗi phrase query của FTS5 `detail=none`), và đợi ghi đĩa CDN hoàn tất sạch sẽ.
- **DOM Ảo hóa, Iframe, Profiler, UI & Công cụ hệ thống ([chat-viewport.js](extensions/ST-SpeedBoost/chat-viewport.js), [profiler.js](extensions/ST-SpeedBoost/profiler.js), [st-v9-closed-dom.js](templates/st-v9-closed-dom.js), [st-v9-charlist-virtual.js](templates/st-v9-charlist-virtual.js), [drawer-ui.js](extensions/ST-SpeedBoost/drawer-ui.js), [browser-audit.mjs](modules/browser-audit.mjs), [chat-cleaner.mjs](modules/chat-cleaner.mjs), [public/index.html](public/index.html), [public/js/main.mjs](public/js/main.mjs), [public/js/chat-tools-panel.mjs](public/js/chat-tools-panel.mjs))**: Theo dõi lại iframe vừa kéo vào gần màn hình và xóa dấu quan sát khi đổi chat; giữ hook `profiler.js` ngủ yên khi chưa bật công tắc đo; ngắt `MutationObserver` dư sau khi mở modal và giữ thuộc tính `.value` trên `<select>` đang nén; bắt đúng khung cuộn danh sách thẻ và lọc observer đổi bố cục; cho phép kéo thanh RAM chat Android xuống dưới `64 MB` và bỏ kích sự kiện lặp; hỗ trợ tạo launcher `.sh` cho Linux, lọc ký tự nguy hiểm khỏi đường dẫn trình duyệt, chỉ lưu lịch sử Registry sau khi ghi thành công; ước lượng chuẩn biến tin nhắn đầu trong `inspectChatJsonl`, dùng sao chép file thô bất đồng bộ, và thoát HTML tên GPU trên giao diện.

### Kiểm thử
- Toàn bộ các bài test thuộc tính cũ và nhóm test mới cho từng lỗi đã vá ở `v9.1.1` đều vượt qua 100% (`node --test tests/*.test.mjs`).

---

## v9.1.0 (2026-12-14) — Khóa Tuyệt Đối Không Xóa Backup & Tái Cấu Trúc Kiến Trúc 6 Đợt

### An toàn Dữ liệu & Khóa Bảo Vệ Backup (Zero-Backup-Deletion Lockdown)
- **Cấm tuyệt đối thao tác giảm hoặc xóa file Backup của SillyTavern ([patcher.mjs](modules/patcher.mjs), [scanner.mjs](modules/scanner.mjs), [SAVE-SAFETY-INVARIANTS.md](SAVE-SAFETY-INVARIANTS.md))**:
  - Ngừng can thiệp các khóa `numberOfBackups` và `maxTotalBackups` trong `config.yaml` (luôn giữ nguyên cài đặt gốc của người dùng).
  - Khóa cứng mục dọn backup cũ (`opt_prune_backups`) luôn trả về `deleted: 0`, không bao giờ xóa file trong `backups/` dù chạy chế độ nào.
  - Chuẩn hóa lại [SAVE-SAFETY-INVARIANTS.md](SAVE-SAFETY-INVARIANTS.md) (Mục 3) xác nhận không xóa bất kỳ bản backup tự động hoặc thủ công nào.

### Tái Cấu Trúc Kiến Trúc 6 Đợt (Nâng Độ Sạch, Độ Tin Cậy & Dễ Bảo Trì)
1. **Đợt 1 (`#11` + `#13`)**: Tách [st-workspace.mjs](modules/st-workspace.mjs) quản lý đường dẫn workspace chuẩn (`config.yaml`), thống nhất quy tắc lọc biến ngoại lai TMN `< 16 KB` ở cả firewall lẫn trình dọn save, chia bộ kiểm thử thành 6 file theo miền + [test-helpers.mjs](tests/test-helpers.mjs).
2. **Đợt 2 (`#4` + `#6` + `#10`)**: Tách [optimizer-controller.mjs](modules/optimizer-controller.mjs) để làm mỏng `app.mjs`, gộp `classifyLiveBrowserProbe` vào [browser-audit.mjs](modules/browser-audit.mjs) (1 nguồn logic trình duyệt/GPU duy nhất), và tách giao diện web thành 6 ES modules trong `public/js/`.
3. **Đợt 3 (`#7` + `#8`)**: Gom chính sách RAM Server (Node & Bun, 5 kho cache) vào [server-ram-policy.mjs](modules/server-ram-policy.mjs); chuyển `createSqliteStore` & `guardChatSizeDropFile` sang chế độ tiêm phụ thuộc độc lập trong [st-sqlite-store.js](templates/st-sqlite-store.js) (loại bỏ cờ `ST_TEST_*`, thu hồi trang trống freelist bất đồng bộ khi dọn Vault).
4. **Đợt 4 (`#5` + `#9` + `#12`)**:
   - Hợp nhất cách ly DOM đóng + lười nạp `<select>`/`#ch-settings-modal` vào [st-v9-closed-dom.js](templates/st-v9-closed-dom.js) (`ClosedDomLifecycle`, dùng chung 1 `MutationObserver` & giữ cổng chuyển tiếp ở `st-v8-dom-quarantine.js` / `st-v9-lazy-dom.js`).
   - Đóng gói trạng thái lưu cài đặt Delta thành lớp `SettingsSaveCoordinator` cô lập trong [st-v8-settings-client.js](templates/st-v8-settings-client.js).
   - Trích xuất bộ chấm điểm & đếm khóa Worldbook dùng chung cả Trình duyệt lẫn Server vào [st-v9-wi-shared.js](templates/st-v9-wi-shared.js) và hợp nhất UI client vào [st-v9-wi-client.js](templates/st-v9-wi-client.js).
5. **Đợt 5 (`#3`)**: Chia gọn `extensions/ST-SpeedBoost/index.js` (từ `3,871` dòng xuống `606` dòng điều phối) cùng 5 module chuyên biệt: [runtime-guards.js](extensions/ST-SpeedBoost/runtime-guards.js), [chat-viewport.js](extensions/ST-SpeedBoost/chat-viewport.js), [editor-booster.js](extensions/ST-SpeedBoost/editor-booster.js), [large-import.js](extensions/ST-SpeedBoost/large-import.js), [drawer-ui.js](extensions/ST-SpeedBoost/drawer-ui.js), quản lý đồng bộ bằng danh sách chuẩn `ST_SPEEDBOOST_FILES`.
6. **Đợt 6**: Tách nguyên thủy giao dịch vá & khôi phục ([patch-primitives.mjs](modules/patch-primitives.mjs): `BackupSession`, `writeFileAtomic`, `patchJsFile`, `restoreBackup`) khỏi `patcher.mjs` và tách [core-patch-inspector.mjs](modules/core-patch-inspector.mjs) (`inspectCorePatches`, `sidecarUpToDate`) khỏi `scanner.mjs`.

### Kiểm thử & Chất lượng
- Nâng tổng số kiểm thử thuộc tính/tích hợp lên **`69` bài test** (`P1`–`P71` trải trên 6 tệp trong `tests/`), chạy `node --test tests` đạt **69/69 PASS (0 lỗi)** và `0` file log thừa.

---

## v9.0.10 (2026-12-14) — Sửa Lỗi Giật Nhảy Cuộn Giữa 2 Turn Mới Nhất & Gia Cố MVU / TavernHelper

### Sửa lỗi Khẩn cấp (P0)
- **Chữa dứt điểm lỗi giật nhảy vào giữa turn khi cuộn từ từ qua 2 turn mới nhất (`extensions/ST-SpeedBoost/style.css`, `extensions/ST-SpeedBoost/index.js`)**:
  - Loại bỏ `overflow-anchor: none` trên `#chat > .mes` (cả chế độ Thường và Siêu Đơn Giản) để trình duyệt giữ neo đúng dòng đang đọc khi phần nội dung phía trên đổi chiều cao.
  - Bỏ hoàn toàn `content-visibility: auto` khỏi các khối con bên trong `.last_mes` và nâng phạm vi miễn ảo hóa lên **4 tin mới nhất** (`.st-mes-recent` + `:nth-last-child(-n+4)`), giữ chiều cao chính xác 100% cho cả 2 turn AI mới nhất cùng tin người chơi xen giữa (chấm dứt độ lệch +3.100–4.140 px khi cuộn).
  - Sửa ngủ đông iframe trong chat (`toggleInChatIframeHibernation`): đổi `.st-iframe-hibernated-wrap` từ `contain: strict` sang `contain: layout style paint`, tuyệt đối không ngủ đông 4 tin mới nhất, chỉ ngủ đông khi đo được `height > 32px` và khóa `height`/`minHeight` trước khi ẩn, đồng thời bảo vệ iframe `TH-script--*` và URL `blob:` khỏi bị trì hoãn nạp.
- **Gia cố đồng bộ MVU & TavernHelper (`templates/st-v9-iframe-scheduler.js`, `templates/st-v8-ext-loader.js`)**:
  - Thêm `shouldBypassThIframeStagger`: cho phép các iframe `TH-script--*` cung cấp biến/global lõi (`MVU` / `ZOD` / `MagVarUpdate` / `initializeGlobal` / `registerMvuSchema` / `window.Mvu =`) chạy ngay lập tức (`immediate`), trong khi các script giao diện phụ nặng >120 KB vẫn dàn nhịp chạy sau để không đua trước `MVU` và tránh race condition khi thẻ đang tải.
  - Thêm `isSerialSensitiveExtension`: tách riêng các extension nhạy cảm vòng đời (`JS-Slash-Runner`, `TavernHelper`, `LittleWhiteBox`, `ST-Prompt-template`, `st-memory-enhancement`) vào tier tuần tự độc lập bên trong cùng `loading_order`.

### Kiểm thử
- Bổ sung **`P58`** trong `tests/property.test.mjs` kiểm chứng quy tắc CSS chống nhảy cuộn, bảo vệ 4 tin mới nhất & iframe `blob:`/`TH-script--*`, bypass MVU trên `st-v9-iframe-scheduler.js`, tách tier tuần tự `st-v8-ext-loader.js`, và khả năng tự phát hiện nâng cấp từ `v9.0.9` → `v9.0.10` qua `scanner.mjs`.

---

## v9.0.9 (2026-12-14) — Sửa Lỗi Mở Recent Chat & Vá Toàn Diện 7 Lỗ Hổng Bảo Vệ Save / SW / I/O

### Sửa lỗi Khẩn cấp (P0)
- **Chữa dứt điểm lỗi `"Failed to open recent chat"` khi mở thẻ / chuyển chat (`modules/patcher.mjs`, `modules/scanner.mjs`)**:
  - Loại bỏ tàn dư điều kiện `_stDeferredMetaOnly || _stDeferredFullSave || _stDeferredSaveTimer` trong `clearChat()` và `_stInChatChanged` trong `getChatResult()` khỏi mọi nhánh vá `public/script.js` (tránh văng `ReferenceError: _stDeferredMetaOnly is not defined` khi chọn lại thẻ từ Recent Chats), đồng thời tự động dọn sạch đoạn code lỗi này trên máy đã cài `v9.0.8`.
  - Sửa mỏ neo `patch_v8_wave2_storage` (`saveChatPreAnchor`) để tự nhận diện `_stApproxBytes` sau `patch_chats_buffer`, giúp cài mới đồng thời `v9.0.9` + `Wave 8.2` không báo `incompatible`.

### Sửa lỗi Kiểm toán Bảo mật & Độ ổn định Save / Sidecar
1. **Chèn đầy đủ `_stGuardDestructiveChatSave(...)` vào `trySaveChat` (`modules/patcher.mjs`, `modules/scanner.mjs`)**: Sửa bẫy tự khớp chuỗi định nghĩa hàm để `/api/chats/save` và `/api/chats/group/save` luôn có lá chắn chặn ghi đè 0 tin / tin giữ chỗ `"..."` / tụt dung lượng đột ngột kể cả với file chat cũ chưa có `integrity`.
2. **Đọc Save chặt chẽ khi lỗi I/O (`_stReadIoStrictV909`)**: `_stJsonlFileToJsonArrayBuf` xử lý sạch UTF-8 BOM, retry 3 lần khi gặp lock Windows (`EBUSY`/`EPERM`/`EACCES`/`EMFILE`), ném lỗi ra ngoài thay vì nuốt thành `[]`, và `_stStreamChatGetResponse` trả HTTP `503` nếu file khác rỗng nhưng buffer đọc về rỗng.
3. **Khóa kiểm tra `checkChatIntegrity` trong `/api/chats/st-save-stream`**: Kiểm tra lại `checkChatIntegrity(chatFilePath, savedHeaderSlug)` bên trong hàng đợi khóa file `_stEnqueueChatFileOp` ngay trước khi `rename` để triệt tiêu TOCTOU race condition.
4. **Chống cache cũ trên Service Worker (`templates/st-v8-sw.js`)**: Nâng bucket `st-v9-assets-`, tự xóa cache cũ `st-v8-assets-*`, và loại trừ `/script.js`, `/scripts/st-v8-*`, `/scripts/st-v9-*`, `/scripts/extensions/` khỏi cache-first để cập nhật Optimizer có hiệu lực ngay từ lượt F5 đầu tiên.
5. **Đồng bộ xóa cache trùng settings khi dùng Delta-Patch (`extensions/ST-SpeedBoost/index.js`)**: Reset `lastSavedSettingsBody` mỗi khi gửi `/api/settings/st-v8-patch`, tránh bỏ sót thao tác hoàn tác ngay sau đó qua `/api/settings/save`.
6. **Hardening `templates/st-v8-storage-engine.js`**: Thêm retry `EPERM`/`EBUSY` cho `rename` ở nhánh `replace_tail` và đồng bộ chu kỳ backup `48 MB / 30s`.
7. **Tắt request `op: 'stat'` thừa (`templates/st-v8-chat-io.js`)**: `recordFullChatSynced` trả về ngay với 0 HTTP request khi Delta-Save đang tắt mặc định.

### Kiểm thử
- Bổ sung **`P57`** trong `tests/property.test.mjs` kiểm chứng toàn bộ 7 bản vá trên + kịch bản `clearChat({ clearData: true })` không lỗi `ReferenceError` + cài mới sạch `patch_chats_buffer` → `patch_v8_wave2_storage`.

---

## v9.0.8 (2026-12-14) — Lá Chắn Chống Mất Save & Bảo Vệ Backup Tuyệt Đối (Không Can Thiệp Dữ Liệu Save)

### Sửa lỗi & Bảo vệ Dữ liệu (Save & Backup Safety)
- **Cam kết nguyên vẹn dữ liệu Save 100% — chấm dứt hoàn toàn việc sửa, cắt, nén hoặc chia sẻ tham chiếu Save (`modules/patcher.mjs`, `templates/st-v8-chat-io.js`, `templates/st-v9-var-firewall.js`, `templates/st-v8-vars-intern.js`)**:
  - Tắt hoàn toàn cơ chế nén cuốn (`_stCompactChatArrayInPlace`) và xóa slot biến (`_stStripMqznOnMsg`) ở cả client lẫn server (`/api/chats/save`, `/api/chats/st-save-stream`, `/api/chats/get`).
  - Đưa `tryDeltaSaveChat`, `internChatVariables`, và `sanitizeChatHeaderVariables` về chế độ **mặc định tắt (opt-in)** để save đang chơi (kể cả save rất nặng) luôn được giữ nguyên vẹn 100% từng dòng JSONL; mặc định dùng đường lưu chuẩn của SillyTavern và chỉ chuyển sang stream khi file vượt `64 MB`.
  - Bỏ cơ chế hoãn lưu `600 ms` và bỏ qua lưu theo so sánh nông ở `saveMetadata()` / `saveChatConditional()`, sửa luôn thứ tự `selectCharacterById` để dọn/lưu chat trước khi xóa `this_chid`.
- **Chặn đứng mọi đường rò rỉ gây ghi đè mất Save đang chơi (`modules/patcher.mjs`, `templates/st-v8-storage-engine.js`)**:
  - Sửa lỗ hổng bỏ qua `checkChatIntegrity(filePath, slug)` khi `slug` bị thiếu (`undefined`) ở cả 3 endpoint (`/save`, `/st-save-stream`, `/st-v8-delta`).
  - Thêm `_stGuardDestructiveChatSave`: chặn cứng (ném `400 integrity`) mọi nỗ lực ghi 0 tin, tin giữ chỗ `"..."`, hoặc tụt dung lượng/số tin đột ngột đè lên save đã có trên đĩa.
  - Hợp nhất hàng đợi khóa file chung `_stEnqueueChatFileOp` + retry `rename` trên Windows `EPERM`/`EBUSY`; `/api/chats/get` retry khi lỗi lock và trả HTTP `503` (tuyệt đối không trả `200 []` khiến client tưởng chat rỗng rồi tự ghi đè lời chào); client chỉ hạ cờ `_stIsChatLoading` sau khi `getChat()` tải thành công.
- **Bảo vệ Backup không bị xóa nhầm (`templates/st-sqlite-store.js`, `modules/patcher.mjs`, `modules/scanner.mjs`)**:
  - `guardChatSizeDrop` bảo vệ file từ `>= 4 KB` (thay vì `100 KB`), luôn sao lưu bản bất khả xâm phạm vào `backups/_safety_protected/safety_chat_*.jsonl` + `backups/chat_safety_*.jsonl` + SQLite Vault.
  - Sửa `_stBackupLargeChatAsync` dùng chu kỳ `30s`, bổ sung **trailing timer**, retry khi lỗi copy, và flush đồng bộ khi tắt server (`process.on('exit')`).
  - Sửa `opt_prune_backups` để **tuyệt đối không xóa** `chat_safety_*` / `safety_chat_*`, tách riêng hạn mức `settings_*.json` (giữ 15) khỏi `chat_*.jsonl` (giữ `>= 30` bản và `>= 2` bản mới nhất mỗi nhân vật).
- **Quy chuẩn bất biến lâu dài**: Tạo [SAVE-SAFETY-INVARIANTS.md](SAVE-SAFETY-INVARIANTS.md) quy định các nguyên tắc cấm vi phạm ở mọi bản update sau này.

### Kiểm thử & Xác minh
- Cập nhật `P30`, `P34`, `P51` và bổ sung **`P56`** (kiểm chứng chặn ghi đè thiếu `integrity`, chặn `replace_tail` phá hoại, `tryDeltaSaveChat` opt-in & hash đầy đủ, `guardChatSizeDrop` bảo vệ `_safety_protected`, `opt_prune_backups` không xóa `chat_safety_*`, và nâng cấp `chats.js` / `script.js` sang `_stSaveSafetyShieldV908`) trong `tests/property.test.mjs`.

---

## v9.0.7 (2026-12-13) — Chữa Dứt Điểm Mất Bảng `st-chatu8` Khi Nâng Cấp & Đồng Bộ Tự Động Toàn Bộ Sidecar

### Sửa lỗi (Bug Fixes)
- **Triệt tiêu hoàn toàn nguy cơ `#st-chatu8-settings` bị kẹp `height: 0` bởi `.st-v8-quarantined` (`templates/st-v8-dom-quarantine.js`)**:
  - Loại bỏ selector `#st-chatu8-settings.st-v8-quarantined` khỏi `#st-v8-dom-quarantine-css`.
  - Trong `classifyQuarantineState(el)`, luôn trả về `false` cho `#st-chatu8-settings` trước mọi kiểm tra thuộc tính ẩn (`el.hidden`, `display: none`, ...), chỉ áp dụng cách ly trên `#ch-settings-modal` khi modal thực sự đóng.
  - Tự động gỡ class `st-v8-quarantined` khỏi `#st-chatu8-settings` ở mọi nhịp đồng bộ (`syncChatu8`, `attachChatu8`, `attachModal`), đồng thời ngắt `chatu8Obs` ngay sau khi `#ch-settings-modal` xuất hiện để tiết kiệm tài nguyên.
- **Bổ sung kiểm tra sai lệch byte (`sidecarUpToDate`) cho toàn bộ Sidecar & `ST-SpeedBoost` (`modules/scanner.mjs`)**:
  - Trước đây, `scanner.mjs` chỉ kiểm tra file sidecar có tồn tại trên đĩa hay có vài từ khóa đại diện; khi người dùng nâng cấp từ `v9.0.3` / `v9.0.4` lên `v9.0.5` hoặc mới hơn, các wave chứa bản vá mới (`st-v8-dom-quarantine.js`, `st-v9-lazy-dom.js`, `st-v8-stream-renderer.js`, `ST-SpeedBoost/style.css`, ...) vẫn báo `already_applied` và bị bỏ qua không chép đè bản sửa lỗi.
  - Từ `v9.0.7`, mọi module sidecar (SQLite store, v8 Wave 1–4, v9 Wave 9.1–9.3, `ST-SpeedBoost`) đều được đối chiếu nội dung chuẩn hóa LF với bản mẫu đi kèm; chỉ cần lệch dù 1 dòng sẽ tự chuyển trạng thái `needs_patch` để nút **Áp dụng Tối ưu** tự động đồng bộ sạch sẽ bản vá mới nhất.
- **Đồng bộ phiên bản UI**: Cập nhật `TOOL_VERSION = '9.0.7'` (`modules/logger.mjs`) và nhãn giao diện (`public/index.html`).

### Kiểm thử & Xác minh
- Cập nhật `P29`, `P33` theo quy tắc không bao giờ cách ly `#st-chatu8-settings`, và bổ sung **`P55`** mô phỏng nâng cấp từ bản sidecar cũ (`v9.0.3`–`v9.0.5`) lên `v9.0.7` trong `tests/property.test.mjs`.

---

## v9.0.6 (2026-12-13) — Sửa Lỗi Crash Khởi Động `invalidateChatRamCaches` (ST 1.16–1.18 / Android) & Giữ Nút Dừng Khi MVU Chạy Nền

### Sửa lỗi (Bug Fixes)
- **Fix lỗi crash server `ReferenceError: invalidateChatRamCaches is not defined` trên SillyTavern bản cũ (`1.16`–`1.18`, đặc biệt trên Android Termux) (`modules/patcher.mjs`, `modules/scanner.mjs`)**:
  - Trước đây, `getChatInfo()` trên ST `1.16`–`1.18` dùng `return new Promise(async (res) => { ... res(chatData); })` và `trySaveChat` gọi `getBackupFunction(handle)(...)` thay vì chữ ký ST `1.19+`, khiến `patch_chats_buffer` không khớp anchor (và tự báo nhầm `skipped`), làm `invalidateChatRamCaches` chưa được khai báo; nhưng `patch_v8_wave2_storage` vẫn chèn `invalidateChatRamCaches,` vào `registerV8ChatDeltaRoute(...)` dẫn tới crash ngay khi khởi động `start-fast.sh` / `server.js`.
  - Đã bổ sung **Variant C** cho `patch_chats_buffer` và `patch_sqlite_index` hỗ trợ đầy đủ ST `1.16`–`1.18` (giữ nguyên toàn bộ tăng tốc `chatInfoRamCache`, `_stScanLargeChatFile` >8 MB, SQLite L2, Delta-Save, TMN Firewall và Async Prewarm/LAN Zstd).
  - Bọc `typeof ... === 'function'` an toàn cho toàn bộ callback truyền vào `registerV8ChatDeltaRoute`, `registerV8TokenBatchRoute` và `registerV9WorldInfoPagerRoutes`; tự động **chữa lành (auto-heal)** các máy từng bị kẹt v9.0.5 chỉ bằng 1 lần bấm **Áp dụng Tối ưu** ở v9.0.6, đồng thời báo rõ trạng thái `failed` nếu gặp phiên bản `chats.js` khác chuẩn thay vì âm thầm `skipped`.
- **Fix lỗi nút Dừng (`#mes_stop`) tự biến mất sau ~1 giây quay về nút Gửi trong khi MVU / TavernHelper vẫn đang gen ngầm (`extensions/ST-SpeedBoost/index.js`, `modules/patcher.mjs`, `modules/scanner.mjs`)**:
  - Nguyên nhân: Khi tin chính kết thúc/hủy (ví dụ gần chạm mốc 500s) và MVU kích hoạt `TavernHelper.generateRaw(...)` nối tiếp (`deactivateSendButtons()`), tác vụ dọn hậu kỳ của lượt chính gọi `unblockGeneration()` → `activateSendButtons()` → `hideStopButton()`, xóa mất nút Dừng dù hàng đợi `CI` của TavernHelper vẫn đang chạy nền.
  - Đã bổ sung runtime tracker `_stMvuStopGuardV906` trong `ST-SpeedBoost/index.js` (theo dõi `js_generation_requested` / `js_generation_ended` / `GENERATION_STOPPED`, bọc an toàn `TavernHelper.generate` & `generateRaw`, bỏ qua `should_silence: true` và tự dọn mục quá hạn 15 phút) kết hợp chốt giữ nút Dừng `_stKeepStopBtnForActiveExtGen` trong `unblockGeneration()` và bộ đếm `_stActiveQuietGens` tại `public/script.js`.
- **Đồng bộ phiên bản UI**: Cập nhật `TOOL_VERSION = '9.0.6'` (`modules/logger.mjs`) và nhãn giao diện (`public/index.html`).

### Kiểm thử & Xác minh
- Bổ sung **`P53`** (mô phỏng đầy đủ ST `1.16`–`1.18` `chats.js`, auto-heal v9.0.5 bị gãy, `node --check` và chạy `vm` kiểm chứng 0 lỗi `ReferenceError`) và **`P54`** (mô phỏng race giữa `unblockGeneration('normal')`, `TavernHelper.generateRaw` resolve / user Stop / reject error, và `Generate('quiet')` lồng nhau) trong `tests/property.test.mjs`.

---

## v9.0.5 (2026-12-13) — Sửa Lỗi Bấm Bong Bóng st-chatu8, Giữ Sạch Git Extension Thứ 3, Chống Giật Stream & Giữ Chữ Nét/Màu Bảng Chuẩn

### Sửa lỗi (Bug Fixes)
- **Fix không bấm mở được bong bóng nổi `st-chatu8` (`templates/st-v8-dom-quarantine.js`, `templates/st-v9-lazy-dom.js`)**:
  - Trước đây `#st-chatu8-settings` chỉ là thẻ bọc ngoài không có `style.display`, trong khi popup thật nằm ở thẻ con `#ch-settings-modal`, khiến `st-v8-dom-quarantine.js` luôn gắn `.st-v8-quarantined` (`content-visibility: hidden !important`) lên thẻ bọc ngoài — đồng thời quan sát `subtree: true` kèm `classList.remove` gây treo microtask khi mở modal.
  - Đã chuyển cách ly chính xác sang `#ch-settings-modal` (không bao giờ ẩn thẻ bọc ngoài `#st-chatu8-settings` khi chứa `#ch-settings-modal`), gắn `MutationObserver` riêng cho modal với guard `.contains(QUARANTINE_CLASS)` chống vòng lặp, và mở rộng trigger selector `.st-chatu8-fab` / `#st-chatu8-fab` trong `st-v9-lazy-dom.js`.
- **Không sửa file repo Git của extension bên thứ ba & tự hoàn nguyên sạch bản cũ (`extensions/ST-SpeedBoost/index.js`, `modules/patcher.mjs`, `modules/scanner.mjs`)**:
  - Chuyển 2 lớp tối ưu (`_stChatu8LogFixV905` triệt tiêu dump `JSON.stringify` Worldbook đa MB ra `console.log` và `_stDnaObsFixV905` lọc `addedNodes` + debounce `MutationObserver` cho `st-chatu8-dna`) sang **runtime guard bên trong `ST-SpeedBoost/index.js`**.
  - Mục `patch_ext_fetch_hooks` tự động khôi phục nguyên trạng 4 file từng bị vá trên đĩa (`PrefillCompatFix/index.js`, `RecentRequestLog/index.js`, `st-chatu8/index.js`, `st-chatu8-dna/dna.js`) để `git status` luôn sạch và thao tác **Update Extension** trong SillyTavern hoạt động bình thường.
- **Fix giật tung màn hình khi AI streaming (`templates/st-v8-stream-renderer.js`, `modules/patcher.mjs`, `extensions/ST-SpeedBoost/style.css`)**:
  - Bỏ `display: contents` khỏi `.st-v8-stream-block` / `.st-v8-stream-tail`, thay xóa-rồi-thêm bằng `dom.replaceChildren(...)` nguyên tử (không bao giờ sập chiều cao xuống `0px`), tự ổn định về render đầy đủ nếu Regex thẻ sửa lại đoạn trước ≥ 2 lần (`forceFull`), gắn `syncFlush: true` trong hook `public/script.js` để `scrollChatToBottom` và `Stopwatch` đo đúng chiều cao thực, đồng thời tạm giữ `content-visibility: visible !important` trên tin nhắn đang stream (`data-st-stream-active="1"`).
- **Khôi phục chữ sắc nét (ClearType) và màu bảng / đổ bóng gốc dưới chế độ Smooth GPU mặc định (`extensions/ST-SpeedBoost/style.css`)**:
  - Gỡ `will-change: scroll-position` khỏi `#chat`, các drawer mở, `#curEditTextarea` và `#WorldInfo.openDrawer` (tránh trình duyệt ép tách layer làm mờ subpixel chữ trên Windows).
  - Thu hẹp `backdrop-filter: none` về riêng khung giao diện SillyTavern (`#bg1`, `#top-bar`, `#send_form`, `#sheld`, `.drawer-content`, `.popup`), gỡ quy tắc xóa `box-shadow` / `text-shadow` / SVG filter bên trong `#chat .mes *` để bảng trạng thái và màu chữ trong tin nhắn giữ nguyên 100% thiết kế gốc của thẻ.
- **Đồng bộ phiên bản UI**: Cập nhật `TOOL_VERSION = '9.0.5'` (`modules/logger.mjs`) và nhãn giao diện (`public/index.html`).

### Kiểm thử & Xác minh
- Toàn bộ **`50/50` Property Tests** (`P1`–`P52`) trong `tests/property.test.mjs` đạt **PASS** (`0` fail, `0` skipped, `10.6s`).
- Áp dụng trên `<thư mục SillyTavern>`: điểm quét đạt **`100/100`**; cả 4 repo extension bên thứ ba (`st-chatu8`, `st-chatu8-dna`, `PrefillCompatFix`, `RecentRequestLog`) đều có `git status --short` trống hoàn toàn (`[]`).
- Kiểm chứng live qua Chrome CDP: bấm `#st-chatu8-fab` sau khi Lazy DOM đã nén `16,214` node vẫn giải nén đủ `16,214` node và mở `#ch-settings-modal` (`1424×805`) trong `475 ms`; `getComputedStyle(#chat).willChange === 'auto'`; mô phỏng streaming 15 đoạn tăng chiều cao đơn điệu `62 → 1326 px` với `display: block` (`0` lần rỗng `0px`).

---

## v9.0.4 (2026-12-13) — Tương Thích Nhánh Staging SillyTavern & Kiểm Thử E2E PC + Android

### Sửa lỗi & Cải tiến (Bug Fixes & Improvements)
- **Khắc phục triệt để 3 lỗi lệch anchor trên nhánh `staging` mới của SillyTavern 1.19.1 gây tụt điểm từ `100 → 68/100`** (`modules/patcher.mjs`, `modules/logger.mjs`, `public/index.html`):
  - **1) `public/scripts/openai.js` (`patch_openai_presets_lazy`, `-8` điểm & kéo theo `patch_v9_wave3_final` `-8` điểm):** Giữ nguyên toàn bộ phần đầu `loadOpenAISettings(data, settings)` (bao gồm `settings.custom_provider_state`) bằng cách chỉ thay thế phần thân bắt đầu từ `openai_setting_names = ...`.
  - **2) `public/scripts/st-context.js` (`patch_frontend_render_perf`, `-8` điểm):** Thay thế cơ chế khớp nguyên văn khối object lớn trong `getContext()` bằng bộ phân tích non-destructive `splitTopEntries` giữ nguyên mọi thuộc tính tĩnh mới (bao gồm `customProviders`), chỉ chuyển các trường biến đổi động sang getter trực tiếp trong `_stBuildContext()`.
  - **3) `public/script.js` (`patch_chats_buffer`, `-8` điểm):** Bổ sung biến thể `getCurrentChatId()` cho bước `_stSaveChatCoalesceV61`, fallback regex an toàn cho `_stStreamSaveScrollAwareV7`, gắn độc lập `_stChatLoadSaveGuardV7` ngay cả khi `_stIsChatLoading` đã được khai báo từ `_v9SwitchGuard`, và xác minh đủ 8 marker.
  - **Đồng bộ nhãn phiên bản UI:** Cập nhật `<title>` và header badge trong `public/index.html` lên `v9.0.4` khớp với `TOOL_VERSION = '9.0.4'`.
- **Kiểm thử & Xác minh thực tế (PC Playwright + Android LDPlayer 9):**
  - Thêm `P51 [v9.0.4 Staging Compatibility]` trong `tests/property.test.mjs`; toàn bộ `49/49` Property Tests đạt **PASS** (`0` fail, `0` skipped).
  - Mô phỏng áp dụng cả trên **SillyTavern 1.19.1 sạch** và **SillyTavern 1.19.1 staging** (`custom_provider_state` + `customProviders` + `await unshallowCharacter(this_chid);`): đều đạt **`5/100 → 100/100`** (`0` failed, `0` incompatible, pass `node --check`).
  - **Playwright PC E2E QA (7 nhóm thao tác):** Đã kiểm chứng `st-v8-sw.js` hoạt động, 0 lỗi JS từ module tối ưu, ảo hóa 109 thẻ List/Grid + tìm kiếm + Bulk Edit + `select_rm_info` tự cuộn & ghim viền vàng (`650ms` & `1250ms`), chuyển 3 thẻ nặng + `35/35` iframe TavernHelper + nút `⚡ Import >500MB` + Prompt Memo (`65 → 78` hits), World Info `1,296` mục mở trong `816 ms` với phân trang `S4-v9`, Regex, OpenAI Preset `118` mục + Prompt Manager `292` dòng, Lazy DOM `st-chatu8` (`0 → 17,312` nodes khi mở), `ST-SpeedBoost` Perf HUD bật/tắt, mobile viewport `390×844` (`body.scrollWidth === 390`) và giao diện Web Optimizer (`100/100`, Radar dữ liệu nặng).
  - **Android E2E QA thực tế (LDPlayer 9 `720×1280` — Chrome 124 / Android 10):** Đã kiểm chứng `st-v8-sw.js` chạy trên Chrome Android, `body.scrollWidth === 360`, List (`9/109`) & Grid (`24/109`) CharList, mở thẻ nặng `35/35` iframe, World Info `25` mục phân trang & `ST-SpeedBoost` đều mượt, 0 lỗi JS từ module tối ưu.

---

## v9.0.3 (2026-12-13) — Hotfix Kẹt 48/52 Điểm Khi Cài Mới Hoặc Nâng Từ v7.0.0

### Sửa lỗi (Bug Fixes)
- **Fix lỗi dây chuyền làm tụt còn `48–52/100` điểm khi cài sạch SillyTavern v1.19.1 hoặc nâng cấp từ bản v7.0.0** (`modules/patcher.mjs`, `modules/logger.mjs`):
  - **Nguyên nhân #1 (`-48` điểm = `6 × -8` từ `patch_v8_wave2_storage` → `patch_v9_wave3_final`):** `patch_ram_caches` ghi block `saveSettings()` đánh dấu `// [ST-LagFix v7.0.0]`, trong khi `patch_v8_wave2_storage` chỉ tìm đúng chuỗi `// [ST-LagFix v6.2.0]` cũ nên trả về `incompatible` và làm gãy chuỗi import cho toàn bộ 6 đợt `v8.2 → v9.3` phía sau. Đã mở rộng nhận diện đủ mọi biến thể `saveSettings()` (v7.0.0, v6.2.0 lát 6/8, v5.3.0/v5.3.1 và bản gốc SillyTavern) kèm kiểm tra an toàn `_stStringifyObjSliced` / `_stLastSavedSettingsBody`.
  - **Nguyên nhân #2 (`-4` điểm từ `patch_server_misc`):** `_stParallelBootV6` trong `src/server-main.js` chỉ khớp nguyên văn 27 dòng `preSetupTasks()`; nếu file lệch dù 1 dòng (ví dụ thêm/đảo thứ tự bước phụ), hàm bỏ qua âm thầm khiến `scanner.mjs` vẫn báo thiếu `-4` điểm. Đã bổ sung fallback regex giữ nguyên mọi dòng tùy biến bên trong `preSetupTasks()` nhưng vẫn song song hóa `getVersion()` + `checkForNewContent` / `diskCache.verify` / `settingsInit` / `statsInit`.
  - **Báo cáo trung thực khi lệch anchor:** Toàn bộ các hook của `v8.2 → v9.3` đều ghi nhận `incompatibleFiles` và `failedParts` thay vì tự động báo `[SKIPPED] đã bật sẵn`.
  - Cập nhật `TOOL_VERSION = '9.0.3'`.
- **Kiểm thử & Xác minh:**
  - Mô phỏng cài mới từ `SillyTavern v1.19.1` sạch lẫn biến thể `preSetupTasks()` có thêm dòng phụ: **`5/100 → 100/100`** ngay trong 1 lần bấm (`0` failed, `0` incompatible, tất cả file pass `node --check`).
  - Thêm `P50 [v9.0.3 Fresh v7->v8->v9 Chain & ParallelBoot Fallback]` trong `tests/property.test.mjs`; toàn bộ `48/48` Property Tests đạt **PASS** (`0` fail, `0` skipped).

---

## v9.0.2 (2026-12-13) — Hotfix Auto-Scroll & Viền Vàng Khi Nhập Card Mới

### Sửa lỗi (Bug Fixes)
- **Fix mất tự động cuộn tới card mới nhập và mất hiệu ứng viền vàng nhấp nháy (`flashHighlight`)** (`templates/st-v9-charlist-virtual.js`, `modules/patcher.mjs`, `modules/scanner.mjs`, `modules/logger.mjs`):
  - **Nguyên nhân:** Khi nhập/tạo card hoặc group (`select_rm_info` trong `public/script.js`), ảo hóa danh sách thẻ `A4-v9` chỉ mount các card trong khung nhìn đầu tiên nên card nằm ngoài viewport không tồn tại để `waitUntilCondition` cuộn tới; đồng thời khi cuộn, `renderWindow` gọi `replaceChildren` làm mất phần tử DOM vừa được gắn `.flash.animated`, và công thức `scrollOffset` cũ chưa cộng `scrollTop()` hiện tại.
  - **Khắc phục:**
    - Bổ sung `isActive`, `scrollToIndex`, `scrollToAvatar`, `scrollToGroupId` và cơ chế ghim node (`pinnedNode` / `pinnedIdx` / `pinnedUntil`) trong `st-v9-charlist-virtual.js` để giữ nguyên đúng phần tử DOM đang nhấp nháy viền vàng xuyên suốt các nhịp vẽ lại khi cuộn.
    - Nâng cấp móc nối trong `select_rm_info` (`modules/patcher.mjs`, hỗ trợ nâng cấp trực tiếp cả từ v9.0.0/v9.0.1 lẫn cài mới) để gọi `scrollToAvatar(..., { highlightMs: 5000 })` / `scrollToGroupId(..., { highlightMs: 5000 })` và tính `scrollOffset` cộng `element.parent().scrollTop()`.
    - Cập nhật `scanner.mjs` + `TOOL_VERSION = '9.0.2'` (`logger.mjs`).
- **Kiểm thử & Xác minh:**
  - Thêm `P49 [v9.0.2 Card Import Auto-Scroll & Highlight Pin]` trong `tests/property.test.mjs`; toàn bộ `47/47` Property Tests đạt **PASS** (`0` fail, `0` skipped).
  - Kiểm chứng live qua Chrome CDP trên SillyTavern (`109` thẻ): gọi `select_rm_info` cho card ngoài vùng nhìn trong cả **List Mode** (`650 ms` & `1300 ms`) và **Grid Mode** (`650 ms`) đều tự mở drawer, cuộn đưa card vào giữa vùng nhìn (`inViewport: true`) và giữ nguyên `flash` + `animated` (`animationName: "flash"`, `2s`).

---

## v9.0.1 (2026-12-13) — Hotfix Danh Sách Card & API Optimizer

### Sửa lỗi (Bug Fixes)
- **Fix lỗi `❌ method is not defined` trên giao diện Optimizer** (`app.mjs`):
  - Sửa 3 nhánh route `/api/chat-clean/scan-foreign-meta`, `/api/chat-clean/clean-foreign-meta`, `/api/heavy-radar` dùng nhầm biến `method` thành `req.method`, khôi phục hoàn toàn các nút bấm phía sau như **Cập nhật lại ST-SpeedBoost & LagLog**, **Gỡ ST-SpeedBoost**, và **Quét Radar nặng**.
  - Kiểm chứng live HTTP `POST /api/profiler/install` (`200`, `ok: true`), `POST /api/heavy-radar` (`200`, `ok: true`), `GET /api/browser-audit` (`200`, `ok: true`).
- **Fix lỗi không hiển thị danh sách nhân vật (`#rm_print_characters_block`)** (`templates/st-v9-charlist-virtual.js`, `modules/scanner.mjs`, `modules/logger.mjs`):
  - Trong chế độ danh sách dọc (`flex-flow: column`), thuộc tính `flex: 0 0 100%` cũ trên `.st-v9-char-spacer-top` / `.st-v9-char-spacer-bot` kéo giãn spacer theo trục dọc hết 100% chiều cao khung, đẩy toàn bộ card ra ngoài tầm nhìn.
  - Bổ sung `computeSpacerCss(padPx, isRowFlex)` dùng `flex: 0 0 auto` và `display: none` khi `padPx === 0` cho chế độ cột dọc, giữ `flex: 0 0 100%` riêng cho chế độ lưới (`body.charListGrid`), đồng thời theo dõi đổi chế độ List/Grid (`charListGrid`), Bulk Edit (`group_overlay_mode_select`), `ResizeObserver`, và `scrollToChid` có fallback canh giữa.
  - Kiểm chứng live trên SillyTavern (Headless Chrome CDP, 110 thẻ): List Mode hiển thị `6` card đầu khung (`firstTopOffset: 1px`, `topSpacer rectH: 0px`), cuộn tại `1800px` / `4500px` / `0px` đều render đúng vùng nhìn (`4–6` card hiển thị), Grid Mode chuyển `3` cột (`12–15` card hiển thị), `scrollToChid(20)` trả về node hợp lệ.
- **Kiểm thử hồi quy & nâng cấp tự động**:
  - `scanner.mjs` nhận diện bản `st-v9-charlist-virtual.js` chưa có `computeSpacerCss` để nâng cấp tự động từ `v9.0.0` lên `v9.0.1` (`TOOL_VERSION = '9.0.1'`).
  - Thêm `P48 [v9.0.1 Hotfix Regression]` trong `tests/property.test.mjs`; toàn bộ `46/46` Property Tests đạt **PASS** (`0` fail, `0` skipped).

---

## v9.0.0 (2026-12-13) — Đợt 9.3 Final Release (`A1-v9 + A4-v9 + A5-v9 + A6-v9 + B3-v9 + B4-v9 + B5-v9`)

> Hoàn thiện kiến trúc **v9.0.0** với đầy đủ 3 đợt (`9.1` -> `9.2` -> `9.3`), đồng bộ tiêu chuẩn an toàn Sidecar (0 dependency ngoài, Atomic Write, giữ nguyên 100% API, Card, Regex, World Info, Save, ACU, TavernHelper & `35/35` iframe nền).

### Tính năng & Tối ưu mới trong Đợt 9.3

- **`A1-v9` Incremental Settings Serializer & Client Snapshot Cache** (`templates/st-v8-settings-engine.js`, `templates/st-v8-settings-client.js`):
  - Phía client bổ sung bộ nhớ đệm chuỗi khớp chính xác (`===`) cho các nhánh chuỗi dài (`> 8,192` ký tự) kèm bộ đếm `__ST_V9_SETTINGS_CLIENT_STATS__`, tránh băm lại chuỗi lớn chưa đổi.
  - Phía server bổ sung `createIncrementalSettingsSerializer` cùng sao lưu bóng bất đồng bộ `_v9_settings_blobs/`, trong khi vẫn ghi `settings.json` chuẩn 100%.
  - **Đo thực tế** trên `settings.json` `24.24 MB` (in-memory): `JSON.stringify` toàn phần `92.25 ms` -> `applyPatchAndSerialize` (1 khóa) `28.00 ms` (**nhanh hơn `3.3×`**); CDP thực tế ghi nhận `exactHits: 80` lượt bỏ qua băm lại và `hashStrPair` chỉ còn `143 / 24,899` mẫu CPU (`0.57%`).
- **`A4-v9` Character List Virtualizer (`#rm_print_characters_block`)** (`templates/st-v9-charlist-virtual.js`):
  - Ảo hóa danh sách thẻ nhân vật khi số thẻ vượt ngưỡng `48`, chỉ mount vùng nhìn thấy + overscan và cung cấp API `globalThis.__ST_V9_CHARLIST_VIRT__` (`scrollToChid`, `materializeAll`, `getStats`).
  - **Đo thực tế (CDP):** trên kho `109` nhân vật, DOM chỉ mount `15` thẻ thay vì toàn bộ `109`.
- **`A5-v9` Async Non-Blocking Chat Prewarm & LAN Zstd Buffer Cache** (`templates/st-v9-chat-async-prewarm.js`, `templates/st-v8-storage-engine.js`):
  - Prewarm chuyển đổi `.jsonl` sang mảng JSON bất đồng bộ theo lát cắt `4 MB` (`setImmediate`) để không chặn Event Loop, kết hợp bộ đệm nén Zstd sẵn trên RAM (`getOrBuildLanZstdBufAsync`) cho truy cập LAN/điện thoại.
  - **Đo thực tế** trên chat `Thẻ nặng A` (`5,784,516`–`5,786,859` bytes): HTTP `POST /api/chats/st-v8-prewarm` mất `14.9 ms`; nén Zstd `5,786,861` bytes -> `866,815` bytes trong `8.97 ms` (**giảm `85.0%` dung lượng**, truy xuất lại từ RAM `0.01 ms`).
- **`A6-v9` Prompt Static-Turn Regex Memoization** (`templates/st-v9-prompt-memo.js`):
  - Ghi nhớ kết quả xử lý Regex cho các tin nhắn tĩnh ở xa (`depth >= 3`) không chứa macro động/EJS (`__ST_V9_PROMPT_MEMO_STATS__`).
  - **Đo thực tế (CDP)** trên chat 19 tin `Thẻ nặng A` (`Generate('normal', {}, true)`): lần 1 `4,900.1 ms` (`hits: 32, misses: 16`) -> lần 2 `1,000.5 ms` (**nhanh hơn `4.9×`**, `hits: 48, misses: 16`, `0` miss phát sinh thêm ở lượt 2).
- **`B3-v9` Node V8 Compile Cache** (`templates/st-v9-compile-cache.js`):
  - Kích hoạt `module.enableCompileCache` vào `data/_cache/v8_compile` ngay khi khởi động `server.js` (xác nhận `enabled: true, status: 1` trên Node.js).
- **`B4-v9` Preset Mirror (IndexedDB + ETag Sync)** (`templates/st-v9-preset-mirror.js`):
  - Đồng bộ danh sách ETag qua `POST /api/presets/st-v9-etags` và lưu trữ `OpenAI Settings` Preset trong IndexedDB `st_v9_preset_mirror_v1` (`__ST_V9_PRESET_MIRROR__`).
  - **Đo thực tế (CDP):** đồng bộ `118` ETag trong `27.3 ms`; truy cập preset sau reload ấm đạt `accessMs: 0 ms` (`idbWarms: 2, ramHits: 2, misses: 0`).
- **`B5-v9` Heavy Culprit Radar & UI Card** (`modules/heavy-radar.mjs`, `app.mjs`, `public/index.html`):
  - Thêm API `POST /api/heavy-radar` và thẻ Radar rà soát nguyên nhân nặng (Worldbook, Preset, `settings.json`, `TH-script`, file ngoại lai, extension nặng) trên giao diện Optimizer (`scanHeavyCulprits` quét thực tế `7` điểm nặng trong `14.66s`).
- **Kiểm thử & Độ ổn định:**
  - `CORE_NEEDS: []` (đầy đủ toàn bộ bản vá lõi trên `<thư mục SillyTavern>`).
  - Property-Based Tests (`P1`–`P47`, `45/45 PASS`).
  - Stress Test 3 chu kỳ chuyển qua lại giữa 3 thẻ đại diện (`Thẻ nặng E` -> `Thẻ nặng F` -> `Thẻ nặng A`): hoàn tất ổn định (`4,337 ms` / `4,248 ms` / `4,523 ms`), giữ nguyên `35/35` iframe `TH-script--*`, và `0` lỗi console từ `st-v8`/`st-v9`.
  - Làm sạch hoàn toàn mọi thông số phần cứng cá nhân khỏi `CHANGELOG.md` và bộ kiểm thử.

---

## v9.0.0-wave2 (2026-12-13) — Đợt 9.2 Boot, DOM & Worldbook Editor (`S3-v9 + S4-v9 + A3-v9 + B2-v9`)

Triển khai **Đợt 9.2** của `v9.0.0` (0 dependency ngoài, Sidecar module tách biệt, mỗi phân hệ có công tắc tắt nóng & `BackupSession` hoàn chỉnh):

### Các phân hệ mới & sửa lỗi
- **`S3-v9` — Staggered `TH-script--*` Iframe Scheduler & Cache `Vibrant` (`templates/st-v9-iframe-scheduler.js`, móc `public/script.js`):**
  - Dàn đều nạp các iframe `TH-script--*` nặng (`>= 120 KB`, ví dụ `Ánh Sáng Luke V9.0` `3.54 MB`, `B-3` `576 KB`) theo nhịp `1` iframe mỗi khung hình (`rAF`) hậu paint thay vì đổ bộ đồng thời cùng lúc, vẫn nạp ngay các script nhẹ (`< 120 KB`) và giữ nguyên toàn bộ `35/35` iframe của `JS-Slash-Runner`.
  - Bọc `window.Vibrant` (thu nhỏ ảnh avatar lớn về tối đa `64px` trên canvas off-DOM lúc Cold Boot và lưu bảng màu rút gọn vào `localStorage` LRU `256` mục cho các lần mở sau). Công tắc tắt: `globalThis.__ST_V9_DISABLE_IFRAME_SCHEDULER__ = true`, `globalThis.__ST_V9_DISABLE_VIBRANT_CACHE__ = true`.
- **`S4-v9` — Worldbook Server-Side Pager & Lazy Key Options (`templates/st-v9-wi-pager.js` + `templates/st-v9-wi-client.js`, móc `src/endpoints/worldinfo.js` & `public/scripts/world-info.js`):**
  - Backend thêm `POST /api/worldinfo/st-v9-page` và `POST /api/worldinfo/st-v9-keys` với bộ đệm chỉ mục LRU theo `mtimeMs`/`size` (nâng `_stWiParsedCache` lên `6` sách), trả về đúng trang đang xem (`25` mục = `145.7 KB` thay vì tải cả `14.14 MB` ở Worldbook `1,296` mục) kèm nạp bù đầy đủ ở nền.
  - Frontend trì hoãn dựng & sắp xếp `Intl.Collator` cho `13,051` khóa Select2 tới khi người dùng mở ô nhập khóa (`markWorldEntryKeyOptionsPending` / `ensureWorldEntryKeyOptionsCache`), kèm chốt chặn `guardPartialWorldSave` không bao giờ cho phép gửi object phân trang tạm lên `/api/worldinfo/edit`. Công tắc tắt: `globalThis.__ST_V9_DISABLE_WI_PAGER__ = true`.
- **`A3-v9` — True Lazy DOM Hydration cho `#ch-settings-modal` & `<select>` Phình (`templates/st-v9-lazy-dom.js`, móc `public/script.js`):**
  - Khi `#ch-settings-modal` (`st-chatu8-settings`) đang đóng, tự động dời `16,205` node con vào `DocumentFragment` ngoài DOM (và cất tạm các `<option>` ngoài mục đang chọn trên `4` thẻ `<select>` có `> 100` options trong drawer đóng, giữ nguyên `select.value` & không đụng các `<select>` lõi của ST/World Info).
  - Bọc đồng bộ `showChatuSettingsPanel`, `#option_toggle_AN88`, FAB và `MutationObserver` để gắn lại DOM tức thì trước khi mở bảng cài đặt `st-chatu8`, rồi dọn lại sau khi đóng `600 ms`. Công tắc tắt: `globalThis.__ST_V9_DISABLE_LAZY_DOM__ = true`, khôi phục tay: `window.__ST_V9_RESTORE_ALL_LAZY_DOM__()`.
- **`B2-v9` — `selectionchange` Throttle Guard (`templates/st-v9-selection-guard.js`, cập nhật `templates/st-v9-switch-guard.js`, móc `public/script.js`):**
  - Tiết lưu riêng từng listener `selectionchange` trong trạng thái collapsed lặp lại lúc chuyển thẻ (`cooldownMs: 250`) nhưng đi qua ngay lập tức khi có vùng chọn văn bản thật hoặc chuyển từ đang chọn sang bỏ chọn. Công tắc tắt: `globalThis.__ST_V9_DISABLE_SELECTION_GUARD__ = true`.
- **Sửa lỗi nền (phát hiện qua `P21`):**
  - Sửa race condition trong `templates/st-v8-storage-engine.js` (`op === 'replace_tail'`): mở đích `.tmp` trước khi tạo `readline` stream trên file nguồn để tránh rớt dòng khi file nhỏ đọc xong trong lúc chờ mở file tạm.

### Kết quả đo thực tế (`v9.0.0-wave1` → `v9.0.0-wave2` trên `<thư mục SillyTavern>`)
- **Property-Based Tests (`node --test tests/property.test.mjs`):** **`39/39` PASS** (`0` fail/skip — bổ sung `P38` `S3-v9`, `P39` `S4-v9` 50 vòng, `P40` `A3-v9`, `P41` `B2-v9`).
- **Live V8 CPU Profiler & Kiểm thử chức năng (`:8019` Chrome CDP):**
  - **Boot & DOM (`S3-v9 + A3-v9`):** DOM lúc khởi động giảm **`37,528 → 20,478` nodes** (`-45.4%`); CPU `Vibrant.min.js`: **`327.6 ms → 174.4 ms`** (Cold) → **`1.5 ms`** (Warm, `vibrantHits: 49`, **`180×–218×`** nhanh hơn); `querySelectorAll`: `538.1 ms → 208.9–250.2 ms`; `GC`: `162–342 ms → 68.5–86.6 ms`.
  - **`st-chatu8` (`A3-v9`):** `#ch-settings-modal` tự cất `16,205` node lúc đóng (`stV9Stashed: "1"`), bấm `#option_toggle_AN88` mở lại tức thì (`display: "grid"`, `afterOpenDom: 36,878`), chuyển tab `llm` bình thường (`llmActivated: true`), đóng xong tự cất lại (`20,677` nodes).
  - **Worldbook Editor (`S4-v9` trên `Luan_Hoi_Lac_Vien_worldbook_fullv1`, `1,296` mục, `13,051` khóa):** API `/api/worldinfo/st-v9-page` (`25` mục) chỉ **`145.7 KB` trong `64.2 ms`** so với `/api/worldinfo/get` **`14.14 MB` (`402.7 ms`)** — nhẹ hơn **`97.1×`**; `st-v9-keys` chỉ **`991 bytes` (`4.4 ms`)**; mở editor ở cấu hình `1000/trang` tăng tốc **`2,653.8 ms → 346.2–880.7 ms`**, lọc tìm kiếm (`42` → `9` mục), mở rộng mục & hiển thị trường sửa chuẩn xác, file JSON gốc bất biến (`0` lỗi).
  - **TavernHelper & `B2-v9` (Stress Test 3 chu kỳ × 3 thẻ):** **`9/9` lượt chuyển ổn định `286.6–761.6 ms`** (trung vị **`444.3 ms`**), **`35/35` `TH-script--*` iframes** (`withSrcdoc: 35`, `loadedBodies: 35`, `hasGlobalTH: true`), `B2-v9` chặn `105/106` bão `selectionchange` rỗng (`readSelection`: **`137.1 ms → 11.3 ms`**) trong khi chọn chữ thật vẫn nhận ngay ở lần đầu (`10` ký tự → `calls: 1`).

---

## v9.0.0-wave1 (2026-12-13) — Đợt 9.1 Nền Tảng Cốt Lõi (`P0.1 + S1-v9 + S2-v9 + A2-v9 + B1-v9`)

Triển khai **Đợt 9.1** của `v9.0.0` (0 dependency ngoài, móc tối thiểu vào lõi ST, mỗi module đều có công tắc tắt nóng & `BackupSession` hoàn chỉnh):

### Các phân hệ mới & sửa lỗi gốc
- **`P0.1` — Zero-Layout DOM Quarantine (`templates/st-v8-dom-quarantine.js`):**
  - Triệt tiêu **100%** các lời gọi Forced Synchronous Layout (`getClientRects`, `getBoundingClientRect`, `getComputedStyle`) từng tốn `144.6 ms` lúc Boot và `542.1 ms` khi đổi thẻ; tách riêng observer của `#top-settings-holder` và `#st-chatu8-settings` ở độ phức tạp `O(1)` thuần `classList`/`style`.
- **`S1-v9` — Tường Lửa Chặn Rò Biến Chéo TMN & Nâng Cấp `B7` (`templates/st-v9-var-firewall.js`, `modules/chat-cleaner.mjs`, móc `src/endpoints/chats.js`):**
  - Tự động phát hiện và tách các khóa ngoại lai chứa schema `dreamtalkHistory` / `capturedContents` / `dynamicProfiles` (kể cả khóa `"undefined"` và mốc giờ có dấu cách `"YYYY-M-D @HHh MMm SSs"`) ra khỏi dòng 0 `chat_metadata.variables` trước khi `trySaveChat` và `/st-save-stream` ghi xuống đĩa (lưu 1 bản sao nguyên tử sang `_v9_tmn_quarantine/`, giữ nguyên 100% biến của chat hiện tại). Công tắc tắt: `process.env.ST_V9_DISABLE_VAR_FIREWALL = '1'`.
  - Mở rộng bộ quét `B7` (`scanForeignChatMetadata`) bắt đủ mọi định dạng rác TMN ngoại lai (tăng vùng phát hiện từ `770.07 MB` → **`1,636.65 MB`** trên `25/35` save; riêng `Thẻ nặng E` lộ rõ **`109.91 MB` / `97.3%`** trên `38` khóa).
- **`S2-v9` — Local CDN Cache Proxy + Deduplicator + ComfyUI Circuit Breaker (`templates/st-v9-cdn-cache.js` + `templates/st-v9-fetch-shield.js`, móc `src/server-main.js` & `public/script.js`):**
  - Backend thêm `GET /api/st-v9/ext-cache` (whitelist nghiêm ngặt 7 host CDN/HF/GitHub/GitLab HTTPS, RAM LRU `32 MB` + cache đĩa `data/_cache/v9_cdn/` Stale-While-Revalidate 24h, khử trùng lặp in-flight) và bộ ngắt mạch ComfyUI (`cooldownMs: 300,000` cho `POST /api/sd/comfy/ping` khi cổng `8188` trả `500`).
  - Frontend `installV9FetchShield()` tự động gộp `6` lượt gọi `huggingface.co/Xenova/t5-small` trùng nhau lúc Boot thành 1 qua proxy cục bộ (không bao giờ đụng API LLM hay proxy AI). Công tắc tắt: `globalThis.__ST_V9_DISABLE_FETCH_SHIELD__ = true`, `process.env.ST_V9_DISABLE_COMFY_BREAKER = '1'`.
- **`A2-v9` — Abortable Card Switch Guard (`templates/st-v9-switch-guard.js`, móc `public/script.js`):**
  - Theo dõi thế hệ tải chat (`generation++`) và `AbortController` trong `getChat()`, hủy ngay fetch/parse chat cũ khi bấm đổi thẻ liên tục mà không báo lỗi giả.
- **`B1-v9` — Native Perf HUD Siêu Nhẹ & Cảnh Báo `ST-Pipeline-Profiler` (`extensions/ST-SpeedBoost/index.js`, `modules/scanner.mjs`, `modules/patcher.mjs`):**
  - Tích hợp công tắc `perfHud` (tắt mặc định, `0` monkey-patch) theo dõi live FPS / LongTask / DOM / Heap / CDN hits, kèm tùy chọn `opt_disable_pipeline_profiler` để tắt `ST-Pipeline-Profiler` (`~133–215 ms` CPU) an toàn trong `settings.json`.

### Kết quả đo thực tế (`v8.0.0` → `v9.0.0-wave1` trên `<thư mục SillyTavern>`)
- **Property-Based Tests (`node --test tests/property.test.mjs`):** **`35/35` PASS** (`0` fail/skip — bổ sung P33 `P0.1`, P34 `S1-v9 + B7` 30 vòng, P35 `S2-v9` whitelist + dedup 6→1 + Comfy breaker, P36 `A2-v9` 50 chuỗi abort, P37 `B1-v9`).
- **Live V8 CPU Profiler (`:8019` Chrome CDP):**
  - `P0.1` `classifyQuarantineState` lúc Boot: **`144.6 ms → 0.0 ms`**; `getClientRects` trong Stress Test 3 chu kỳ: **`542.1 ms → 0.0 ms`** (`quarantineMs: 0`).
  - `S2-v9` Fetch Shield & ComfyUI Breaker: Cold Boot **`cdnHits: 6, cdnDedups: 6, cdnFallbacks: 0`**; Warm Boot **`cdnHits: 4`**; `POST /api/sd/comfy/ping` lần 2 trả ngay `"ComfyUI ping circuit-breaker active (cached cooldown)"`.
  - `A2-v9` Bấm đổi 3 thẻ liên tiếp cách nhau `15 ms`: **`abortedSwitches: 2`**, chuyển chuẩn tới `Thẻ nặng A` (`0` lỗi).
  - Stress Test 3 chu kỳ (`Thẻ nặng E` → `Thẻ nặng F` → `Thẻ nặng A` × 3): **`9/9` lượt chuyển ổn định trong `163.1–399.9 ms`** (hết hẳn đột biến `18.4s`), **`35/35` `TH-script--*` iframes nguyên vẹn**, `heapMB: 596.2 MB`, **`0` lỗi `st-v8/v9-*`**.
- **Quét `B7` nâng cấp chỉ-đọc trên `<thư mục SillyTavern>`:** Phát hiện trọn vẹn **`1,636.65 MB`** rác biến ngoại lai trên `25/35` save (`9,782 ms`), riêng `Thẻ nặng E` có **`109.91 MB` (`97.3%`)** trên `38` khóa (file gốc giữ nguyên).

---

## v8.0.0 (2026-12-13) — Đợt 4 Final Release (`A1 + A3 + A4 + A5 + A6 + B3 + S5` • Kiến Trúc Sidecar Toàn Diện)

Hoàn tất **Đợt 4 (bản phát hành chính thức `v8.0.0`)**, khép lại toàn bộ lộ trình 4 đợt Sidecar cho `<thư mục SillyTavern>` (`v1.19.1`, 0 dependency ngoài, mỗi phân hệ có công tắc tắt nóng & backup/rollback riêng):

### Các phân hệ mới trong Đợt 4 (`templates/` → `<thư mục SillyTavern>`)
- **`A1` — Tiered Parallel Extension Loader (`templates/st-v8-ext-loader.js`, móc `public/scripts/extensions.js`):**
  - `planExtensionActivationTiers()` xếp lịch kích hoạt theo DAG `manifest.dependencies` và từng tầng `loading_order`, chạy song song tối đa `6` extension đồng thời trong mỗi tầng (thay cho `await` tuần tự 44+ extension, tự phá vòng phụ thuộc nếu có). Công tắc tắt: `globalThis.__ST_V8_DISABLE_EXT_PARALLEL__ = true`.
- **`A3` — Content-Hashed Asset Manifest & Service Worker (`templates/st-v8-sw.js` + mở rộng `templates/st-v8-http-engine.js`, móc `public/script.js`):**
  - Xuất `/api/st-v8/asset-manifest` (`172` tài nguyên `.js`/`.css` lõi kèm `versionHash` theo `size-mtimeMs`) + `/st-v8-sw.js`: tự động cache Cache-Storage, tự dọn bucket cũ khi `versionHash` đổi, không bao giờ chạm `/api/*`. Công tắc tắt: `globalThis.__ST_V8_DISABLE_SW__ = true` (kèm helper `window.__stV8ClearSwCache()`).
- **`A4` — Hidden-DOM Quarantine (`templates/st-v8-dom-quarantine.js`, móc `public/script.js`):**
  - Tiêm `#st-v8-dom-quarantine-css` áp `content-visibility: hidden; contain: layout style paint` cho các `.drawer-content.closedDrawer` trong `#top-settings-holder` và `#st-chatu8-settings` khi đang đóng (nhả lại tức thì khi mở, không xóa DOM nên mọi selector jQuery vẫn hoạt động 100%). Công tắc tắt: `globalThis.__ST_V8_DISABLE_DOM_QUARANTINE__ = true`.
- **`A5` — `CHAT_CHANGED` Event Lane Scheduler (`templates/st-v8-event-lanes.js`, móc `public/scripts/events.js`):**
  - Giữ toàn bộ listener lõi, TavernHelper, ACU, Regex, World Info, st-chatu8 ở **Lane 0** (nhường nhịp nhẹ chỉ khi vượt ngưỡng `12 ms`) và đẩy các plugin trang trí/thống kê (`wordcount`, `vibrant`, `coloriz`, `pipeline-profiler`, `userStats`/`chatStats`) sang **Lane 1** sau `requestAnimationFrame`. Công tắc tắt: `globalThis.__ST_V8_DISABLE_EVENT_LANES__ = true`.
- **`A6` — Structural Sharing Interning cho `variables` (`templates/st-v8-vars-intern.js`, móc `public/script.js`):**
  - Khi tải lịch sử chat, khử trùng lặp các nhánh `msg.variables[slot][subKey]` (`>= 512` ký tự) ở tin nhắn cũ (bỏ qua dòng 0, lời chào đầu và 5 tin mới nhất), chia sẻ tham chiếu plain object giữ nguyên `JSON.stringify` & `structuredClone`. Công tắc tắt: `globalThis.__ST_V8_DISABLE_VARS_INTERN__ = true`.
- **`B3` — Speculative Hover Pre-Warm (`templates/st-v8-hover-prewarm.js` + route `/api/chats/st-v8-prewarm` trong `templates/st-v8-storage-engine.js`, móc `src/endpoints/chats.js` & `public/script.js`):**
  - Khi rê chuột `>= 120 ms` lên thẻ chưa mở (`.character_select`), gửi `POST /api/chats/st-v8-prewarm` đọc đệm sẵn chat `<= 64 MB` vào RAM server. Công tắc tắt: `globalThis.__ST_V8_DISABLE_HOVER_PREWARM__ = true`.
- **`S5` — World Info Virtualization ngay từ `25/trang` (`public/scripts/world-info.js`):**
  - Hạ ngưỡng ảo hóa `displayWorldEntries` từ `> 35` xuống `> 8` mục/trang để cấu hình mặc định `25/trang` luôn kích hoạt `_stWiVirtualCtrl` (`data-st-virtual="1"`).

### Kết quả đo thực tế (`v8.0.0-wave3` → `v8.0.0`) & Tổng hợp toàn bộ 4 Đợt
- **Property-Based Tests (`node --test tests/property.test.mjs`):** **`30/30` PASS** (`0` fail, `0` skip — bổ sung P28 `A1` 50 đồ thị DAG + chu kỳ, P29 `A4+A5` Quarantine & Event Lanes, P30 `A6` 50 chat intern >50% + `structuredClone`, P31 `A3` manifest `mtime` + SW, P32 `B3` prewarm route + guard path traversal).
- **Live Chrome CDP (`:8019`):**
  - **`A3` SW & Manifest:** `/api/st-v8/asset-manifest` trả `200` (`172` assets), `/st-v8-sw.js` kích hoạt (`swReady: true`, `swController: true`); Warm Reload ghi nhận `swControlled: true`, `status304Count: 0` (chuyển sang Cache Storage, `coldReadyMs: 6,434.9 ms` / `warmReadyMs: 6,420.9 ms` do phần lớn thời gian nằm ở thực thi JS & 35 iframe bên thứ ba).
  - **`A4` Quarantine:** `9` drawer đóng + `#st-chatu8-settings` đã được gắn `.st-v8-quarantined` tự động.
  - **`S5` World Info `25/trang`:** Mở `Luan_Hoi_Lac_Vien_worldbook_fullv1` (`1,296` mục) bật `data-st-virtual="1"` với đúng `25` hàng tóm tắt (`wiOpenMs: 2,653.8 ms` ở lượt đầu bao gồm tải HTTP `13.5 MB`).
  - **`B3` Prewarm:** `POST /api/chats/st-v8-prewarm` trả `200` (`prewarmed: true`, `bytes: 470,745`).
  - **Stress Test 3 chu kỳ (`Thẻ nặng E` → `Thẻ nặng F` → `Thẻ nặng A` × 3):** `8/9` lượt chuyển `197.8–566 ms` (1 lượt `18,442.1 ms` khi nạp card zod nặng), **`35/35` `TH-script--*` iframes nguyên vẹn**, `domNodes: 42,902`, `heapMB: 643.5 MB` (giảm `186.1 MB` so với `829.6 MB` ở Wave 3), **`0` lỗi `st-v8-*`**.

---

## v8.0.0-wave3 (2026-12-13) — Đợt 3 Sidecar Boot, World Info UI, Media Blob LRU & HTTP Engine (`S5 + A4 + A6 + B6`)

Triển khai **Đợt 3** của kiến trúc Sidecar `v8.0.0`, hoàn thiện tối ưu tải khởi động, tìm kiếm UI World Info quy mô lớn, giải phóng RAM ảnh chat Base64 và phục vụ tài nguyên tĩnh qua RAM/ETag/LAN pre-compress:

### Các phân hệ mới (`templates/` → `<thư mục SillyTavern>`)
- **`S5` — Batched Extension Manifest Indexer & Parallel Boot (`templates/st-v8-boot-engine.js`, móc `src/endpoints/extensions.js`, `public/scripts/extensions.js`, `public/script.js`):**
  - Thêm route `GET /api/extensions/st-v8-manifests` gom toàn bộ danh sách extension (`system`, `local`, `global`) cùng `manifest.json` đã cache theo `mtimeMs + size` vào **1 HTTP request duy nhất** ở lúc khởi động.
  - Song song hóa `getClientVersion() + initSecrets()→readSecretState() + initLocales()` và `getUserAvatars() + getCharacters() + getBackgrounds() + initTokenizers()` qua `Promise.all`; bỏ qua `DOMPurify.sanitize()` thừa trên tên thẻ không chứa ký tự `<>&`.
  - Công tắc tắt nhanh: `globalThis.__ST_V8_DISABLE_BOOT_OPT__ = true`.
- **`A4` — World Info UI Fast Search `O(N)`, Option Batching & Backfill Cache (`templates/st-v8-wi-ui-engine.js`, móc `public/scripts/filters.js`, `public/scripts/world-info.js`):**
  - `fastSearchWorldInfoUI()`: đánh chỉ mục chữ thường từng mục bằng `WeakMap` (tự làm mới khi chiều dài/trường thay đổi), khớp đa từ khóa trong `O(N)` theo đúng trọng số (`key: 20, group: 15, comment: 10, keysecondary: 10, content: 3, uid/automationId: 1`), chỉ lùi về `Fuse.js` khi 0 kết quả khớp chính xác (và lọc lại bằng `Set` `O(N)` thay vì `.find()` `O(N²)`).
  - `batchPopulateWorldInfoSelects()` dùng `DocumentFragment` và selector DOM chuẩn `option:not([value=""])`; `fastBackfillWorldInfoFields()` cache mô tả template thay cho `Object.entries` + `structuredClone` lặp lại trên từng mục.
  - Công tắc tắt nhanh: `globalThis.__ST_V8_DISABLE_WI_UI__ = true`.
- **`A6` — Chat Base64 Media → Blob URL LRU & Async Decode (`templates/st-v8-media-lru.js`, móc `public/script.js`):**
  - `MediaBlobLru` (`maxEntries: 48`, `maxBytes: 64 MB`, ngưỡng `>= 16 KB`): theo dõi DOM `#chat` bằng `MutationObserver` gom nhịp `requestAnimationFrame`, chuyển `img[src^="data:image/"]` cỡ lớn sang `URL.createObjectURL(Blob)` + `decoding="async"` + `loading="lazy"` (không sửa mảng dữ liệu `chat`), và thu hồi Blob URL cũ khi `CHAT_CHANGED`.
  - Công tắc tắt nhanh: `globalThis.__ST_V8_DISABLE_MEDIA_LRU__ = true`.
- **`B6` — Static Asset RAM/ETag Cache, Pre-Compressed LAN & HTTP 103 Early Hints (`templates/st-v8-http-engine.js`, móc `src/server-main.js`):**
  - Cache RAM tối đa `32 MB` cho các file tĩnh `.js`, `.mjs`, `.css`, `.woff2`, `.svg` (`<= 2 MB`, kiểm tra `mtimeMs` mỗi `1.5s`, chặn path traversal `..`/`%2e%2e`/null byte), phát `ETag` yếu trả `304 Not Modified` trực tiếp từ RAM, gửi buffer gốc `0`-gzip CPU cho `127.0.0.1`/`::1`, và nén trước `zstd`/`gzip` trong RAM cho máy LAN/điện thoại, kèm `writeEarlyHints` (`Link` preload `script.js`, `style.css`, `lib.js`) trên `GET /`.
  - Công tắc tắt nhanh: `process.env.ST_V8_DISABLE_HTTP_OPT = '1'`.

### Kết quả đo thực tế (`v8.0.0-wave2` → `v8.0.0-wave3` trên `<thư mục SillyTavern>`)
- **Property-Based Tests (`node --test tests/property.test.mjs`):** **`25/25` PASS** (`0` fail/skip — bổ sung P24 `S5` độ ưu tiên manifest & cache `mtimeMs`, P25 `A4` 100 truy vấn ngẫu nhiên + selector chuẩn DOM `DocumentFragment` + backfill, P26 `A6` 50 URI Base64 + LRU giữ pin refCount, P27 `B6` chặn path traversal + ETag/zstd/gzip LAN parity).
- **`A4` Tìm kiếm UI Worldbook `Luan_Hoi_Lac_Vien_worldbook_fullv1` (`1,296` mục, Chrome CDP `:8019`):**
  - Tổng 3 truy vấn (`Giang Dật`, `Thẻ nặng A`, `cảnh giới`): `Fuse.js` gốc **`2,244.8 ms`** → `fastSearchWorldInfoUI` lạnh **`64.1 ms` (`35.0×`)** → ấm **`29.4 ms` (`76.4×`)** (`sampleHits: 282`), `updateWorldInfoList` `229` sách = `971 ms`.
- **`B6` HTTP Loopback & Warm Reload (`/scripts/world-info.js`, `366,847 B`):**
  - Loopback `Content-Encoding: null` (`0` CPU nén gzip), cấp `ETag` & trả **`304 Not Modified` trong `3.31 ms`** (`coldMs: 38.39 ms`); Warm Reload qua Chrome CDP ghi nhận **`73` lượt `304` + `89` browser cache hits** (`warmReadyMs: 5,682.5 ms` do thời gian thực thi JS 35 iframe khởi động).
- **`S5` Cold Boot Chrome CDP:** `/api/extensions/st-v8-manifests` trả `200`, kéo số request `/manifest.json` lẻ xuống còn `2`, `coldReadyMs: 5,839.7 ms` (`109` thẻ, `111` DOM card).
- **`A6` Live DOM Test:** Ảnh thử nghiệm `data:image/png;base64` (`24 KB`) trong `#chat` tự động chuyển sang `blob:` (`convertedToBlob: true`, `decoding: "async"`, `hasBlobKey: true`).
- **Stress Test 3 chu kỳ (`Thẻ nặng E` → `Thẻ nặng F` → `Thẻ nặng A` × 3):** **`35/35` `TH-script--*` iframes nguyên vẹn**, `46,521` DOM nodes, `heapMB: 829.6 MB`, **`0` lỗi `st-v8-*`**.

---

## v8.0.0-wave2 (2026-12-13) — Đợt 2 Sidecar Storage & Settings Delta Architecture (`S3` Chat Delta-Save + `S4` Settings Delta-Patch + `B7` Foreign Metadata Scanner)

Triển khai **Đợt 2** của kiến trúc Sidecar `v8.0.0` tập trung vào đường dẫn ghi đĩa & mạng cho các save/settings nặng hàng chục MB:

### Các phân hệ mới (`templates/` & Optimizer → `<thư mục SillyTavern>`)
- **`S3` — Chat Delta-Save Engine + Verified Atomic Write (`templates/st-v8-storage-engine.js` + `templates/st-v8-chat-io.js`, móc `src/endpoints/chats.js` & `public/script.js`):**
  - Thêm route `POST /api/chats/st-v8-delta` hỗ trợ `stat`, `append` (ghi nối cuối file `r+` + `fsync`, không parse/serialize lại các dòng cũ) và `replace_tail` (chép stream phần đầu + đuôi mới ra `.tmp` → `verifyAtomicChatTmp()` kiểm tra khớp số dòng, dòng 0 JSON header và dòng cuối → `rename` nguyên tử + hàng đợi ghi tuần tự theo từng file).
  - Client `ChatDeltaTracker` tự đối chiếu hash Msg #0 + 5 lượt cuối và guard phần lịch sử cũ để chọn `noop` (`0 B`), `append` hoặc `replace_tail`; có đồng bộ `syncEpoch` chống race condition khi chuyển chat nhanh và tự lùi về full save nếu phát hiện sai lệch kích thước/dòng (`409`) hay sửa lịch sử cũ.
  - Công tắc tắt nhanh: `globalThis.__ST_V8_DISABLE_DELTA_SAVE__ = true`.
- **`S4` — Cooperative Sliced Settings Delta-Patch (`templates/st-v8-settings-engine.js` + `templates/st-v8-settings-client.js`, móc `src/endpoints/settings.js` & `public/script.js`):**
  - **Backend:** Thêm route `POST /api/settings/st-v8-patch` giữ cache `parsedSettingsCache` theo `mtimeMs + size`, áp dụng `applySettingsDeltaPatch` (chặn tuyệt đối `__proto__`, `constructor`, `prototype`) rồi ghi qua `_stWriteSettingsCoalesced` + `triggerAutoSave`.
  - **Frontend:** `saveSettingsWithDelta()` chia lát hashing `<= 4 ms` (hỗ trợ cả object và array lớn ở độ sâu `< 2`, tự nhường khi đang cuộn) để phân tách `noop` (`0 B`) hoặc chỉ gửi phần khóa thay đổi thay cho toàn bộ `24+ MB` `settings.json`; tự fallback toàn phần khi cần.
  - Công tắc tắt nhanh: `globalThis.__ST_V8_DISABLE_SETTINGS_PATCH__ = true`.
- **`B7` — Quét & Dọn Khóa Ngoại Lai `chat_metadata.variables` An Toàn (`modules/chat-cleaner.mjs`, `app.mjs`, `public/index.html`):**
  - Quét dòng 0 (bounded chunk read, không nạp toàn bộ file lời thoại) các save `>= 10 MB` để phát hiện khóa timestamp của chat khác nằm trong `chat_metadata.variables` (`scanForeignChatMetadata`), nối qua `/api/chat-clean/scan-foreign-meta` & `/api/chat-clean/clean-foreign-meta`.
  - **Không bao giờ tự động xóa:** hiển thị checklist từng khóa kèm dung lượng để người dùng tự tích chọn; khi chạy `cleanForeignChatMetadata()` bắt buộc tạo bản sao lưu kiểm tra khớp **SHA-256** trước, chỉ viết lại dòng 0 và pipe nguyên từng byte dòng `1..EOF` ra `.tmp` rồi `rename` nguyên tử.

### Kết quả đo thực tế (`v8.0.0-wave1` → `v8.0.0-wave2`)
- **Property-Based Tests (`node --test tests/property.test.mjs`):** **`21/21` PASS** (`0` fail/skip, `3,566.55 ms` — bổ sung P21 `S3` 50 vòng ngẫu nhiên append/replace_tail/guard `400`/`409`, P22 `S4` 50 vòng patch giữ nguyên subtree nặng & chặn prototype pollution, P23 `B7` 20 file save ngẫu nhiên xác thực backup SHA-256 & khớp byte dòng `1..EOF`).
- **`S3` Live Delta Benchmark (`5.58 MB` bản sao `Thẻ nặng A` qua Chrome CDP `:8019`):**
  - `append`: **`294 B`** / `15.5 ms` HTTP (`139.8 ms` tổng) vs `5,858,328 B` full stream save (**nhỏ hơn `19,926×`**).
  - `replace_tail`: **`329 B`** / `63.1 ms` HTTP (`169.8 ms` tổng).
  - `noop`: **`0` request HTTP (`0 B`)**, `108.9 ms`.
- **`S4` Live Settings Delta-Patch (`25.45 MB` payload `settings.json`):**
  - `noop`: **`0` request HTTP (`0 B`)**, `124.3 ms`.
  - `patch` (`/api/settings/st-v8-patch`): `163,952 B` (~`155×` nhỏ hơn `25,452,158 B`), `146.2 ms` HTTP, **`0` Long Tasks** (`patchLongTasks: []`).
- **`Generate('normal', {}, true)` (`dryRun`) trên `Thẻ nặng A` sau Stress Test 3 chu kỳ:** **`2,364.4 ms`** (so với `3,231.1–8,269.2 ms` ở Wave 1); triệt tiêu 3 lượt `/api/chats/st-save-stream` thừa (`1,276.7 ms` trước đây), giữ nguyên **`35/35` `TH-script--*` iframes** và **`0` lỗi sidecar `st-v8-*`**.
- **Quét `B7` chỉ-đọc trên `<thư mục SillyTavern>`:** Quét `35` save `>= 10 MB` trong `12,110 ms` → phát hiện **`25` file** dính **`770.07 MB`** khóa timestamp ngoại lai (ví dụ `Thẻ nặng E` `112.9 MB` chứa **`40.22 MB` / `35.6%`** qua `13` khóa ngoại lai).

---

## v8.0.0-wave1 (2026-12-13) — Đợt 1 Drop-in Sidecar Architecture (`S1` World Info LRU + `S2` Batched/Prewarm Tokenizers + `A2` Incremental AI Streaming `O(T)`)

Triển khai **Đợt 1** của kiến trúc Sidecar `v8.0.0` (0 dependency ngoài, tách logic vào 4 module sidecar độc lập, chỉ móc `1–3` dòng vào lõi SillyTavern để dễ bảo trì khi `git pull`, kèm công tắc tắt nóng toàn cục & backup/rollback đầy đủ):

### Các phân hệ mới (`templates/` → `<thư mục SillyTavern>`)
- **`S1` — World Info Multi-World LRU + Scan Memoization + `getScore()` `O(1)` (`templates/st-v8-wi-engine.js`, móc `public/scripts/world-info.js`):**
  - Bộ đệm LRU 8 Worldbook tự động hóa Aho-Corasick không build lại khi chuyển thẻ/sách (`21.5 ms → 0.6 ms`), kết hợp LRU 64 kết quả quét buffer (`0.9 ms` lạnh → `0.0 ms` lặp lại) và đếm `priCount`/`secCount` chuẩn xác để hàm chấm điểm nhóm `WorldInfoBuffer.getScore()` chạy trong `0.4 ms` trên toàn bộ `1,282` mục (`14,310` từ khóa).
  - Bảo toàn 100% ngữ nghĩa `matchWholeWords` (`_isAsciiWord` khớp `(?:^|\W)...(?:$|\W)`), `caseSensitive`, 4 chế độ `selectiveLogic`, `{{macro}}` và `/regex/` (kể cả phân biệt khóa chưa `.trim()` khi chấm `getScore`).
  - Công tắc tắt nhanh: `globalThis.__ST_V8_DISABLE_WI__ = true`.
- **`S2` — Batched & Idle Pre-Warmed Token Counting (`templates/st-v8-token-engine.js` + `templates/st-v8-token-client.js`, móc `src/endpoints/tokenizers.js` & `public/scripts/tokenizers.js`):**
  - **Backend:** Thêm route `POST /api/tokenizers/st-v8-batch-count` xử lý tối đa 500 mục/request, khử trùng lặp trong lô và dùng chung kho RAM LRU + SQLite `token_cache` với kết quả khớp 100% từng tokenizer (`tiktoken`, `claude`, `llama3`, `qwen2`, `deepseek`, `gemma`, `llama`, `mistral`...).
  - **Frontend:** LRU liên chat `20,000` mục + bộ gom vi tác vụ `4 ms` (`batchCountOpenAIMessages` / `coalescedCountText`) gom các lượt gọi đồng thời thành **1 HTTP request**, tự fallback về route gốc nếu cần, cộng thêm **Idle Pre-Warmer** (`CHAT_CHANGED` / `MESSAGE_RECEIVED` qua `requestIdleCallback`) làm nóng trước 20 tin cuối.
  - Công tắc tắt nhanh: `globalThis.__ST_V8_DISABLE_TOKEN_BATCH__ = true`.
- **`A2` — Incremental Block + rAF-Coalesced AI Streaming (`templates/st-v8-stream-renderer.js`, móc `public/script.js`):**
  - `splitSafeStreamBlocks()` phân tách tuyến tính `O(N)` theo ranh giới đoạn an toàn (không cắt ngang khối mã `` ``` `` / `~~~`, comment `<!-- -->`, inline backticks hay thẻ HTML/RPG mở như `<details>`, `<status>`, `<UpdateVariable>`).
  - Đóng băng các đoạn đã xong trong `.st-v8-stream-block`, chỉ format & cập nhật phần đuôi đang stream trong `.st-v8-stream-tail` gom nhịp `requestAnimationFrame`; khi `isFinal = true` chạy 1 lượt `messageFormatting` đầy đủ cuối cùng để DOM cuối khớp **100% từng ký tự** với bản gốc.
  - Công tắc tắt nhanh: `globalThis.__ST_V8_DISABLE_STREAM__ = true`.

### Kết quả đo thực tế (`v7.0.0` → `v8.0.0-wave1` trên `<thư mục SillyTavern>`)
- **Property-Based Tests (`node --test tests/property.test.mjs`):** **`18/18` PASS** (bổ sung P18 `S1` 500 tập ngẫu nhiên Việt/CJK/ASCII, P19 `S2` 50 lô ngẫu nhiên + gom 12 request thành 1 HTTP, P20 `A2` 200 tài liệu ngẫu nhiên + tính chất `O(T)` & khớp HTML 100%).
- **`S1` Worldbook `Luan_Hoi_Lac_Vien_worldbook_fullv1` (`1,282` mục bật, `14,310` từ khóa):** `542.76 ms` quét tuyến tính (`v7` baseline đối chiếu) → **`0.9 ms` lạnh / `0.0 ms` memoized** (`21.5 ms` build lần đầu / `0.6 ms` hit LRU), `computeEntryScoreFast` cho cả `1,282` mục = **`0.4 ms`**.
- **`S2` Đếm Token 15 tin đồng thời trên `Thẻ nặng A` (`258,043` tokens):** `2,559.4 ms` → **`63.5 ms` lạnh (1 HTTP batch duy nhất — nhanh hơn `40.3×`)** và **`3.5 ms` ấm**, `parityOk: true`. Lưu ý: trong `Generate('normal', { dryRun: true })` thực tế, thời gian tổng giảm ở lượt đã làm nóng (`8,269.2 ms → 3,231.1 ms` ở lượt đo thứ 2), trong khi các hàm bên thứ 3/ST vẫn gọi `await` tuần tự từng tin nên phần ghi chat `/api/chats/st-save-stream` (`1,276.7 ms` cho 3 lượt) & `settings.json` (`257.7 ms`) là điểm nghẽn tiếp theo ở **Đợt 2 (`S3 + S4`)**.
- **`A2` AI Streaming `17.1 KB` / `250` chunks trên `Thẻ nặng F` (`136` Regex):** `720.8 ms` → **`209.4 ms`** chế độ flush từng chunk (`3.4×`) và **`108.9 ms`** chế độ gom `rAF` (**`6.6×`**); tổng số ký tự phải format giảm **`2,137,500 → 49,081`** (**`43.5×` ít CPU hơn**), `finalDomParityOk: true`.
- **Stress Test 3 chu kỳ (`Thẻ nặng E` → `Thẻ nặng F` → `Thẻ nặng A` × 3):** `9/9` lượt chuyển thẻ thành công (`35/35` `TH-script--*` iframe nguyên vẹn qua cả 3 chu kỳ, `0` lỗi từ sidecar `st-v8-*`).

---

## v7.0.0 (2026-12-13) — Hyper-Performance & 120Hz+ Edition (Windowing Regex 19×, Popper Scroll Guard, Scroll-Aware Scheduler, In-Chat Iframe Hibernation & Save Load-Guard)

Khảo sát lại toàn diện trên Chrome `140.0` CDP không giới hạn nhịp (`--disable-frame-rate-limit --disable-gpu-vsync`), bóc tách Flamegraph & Invalidation Tracking từ `v6.3.0` (PC thử nghiệm, Node `v26.14.0`, SillyTavern `v1.19.1`, `109` thẻ nhân vật):

### Đột phá kiến trúc & Tối ưu P0 / P1 / P2
- **P0.1 — Universal Hidden-Popper Scroll Guard (`extensions/ST-SpeedBoost/index.js`, `stable-diffusion/index.js`, `chats.js`, `_stPopperNoScrollV7`):**
  - Triệt tiêu **1,419 ms** hàm `dn @ /lib.js:1` (`Popper.forceUpdate()` kích hoạt `3,190 ms` `UpdateLayoutTree` + `1,477 ms` `Layout` khi cuộn Drawer): tắt `scroll: false, resize: false` trong modifiers của Popper cho `#sd_dropdown` (`stable-diffusion/index.js`) & menu đính kèm (`chats.js`), kết hợp bọc Proxy `window.Popper.createPopper` toàn cục (`installHiddenPopperGuard`, an toàn tuyệt đối với getter ESM chỉ-đọc) để bỏ qua `update()`/`forceUpdate()` khi popover đang ẩn.
- **P0.2 — Cửa sổ ảo Tab Regex `O(1)` (`≤ 28` dòng) + Slot Pool Không `childList` Mutation (`public/scripts/extensions/regex/index.js`, `extensions/ST-SpeedBoost/style.css`, `_stRegexVirtV7`):**
  - Chuyển từ render tất cả `136+` dòng Regex (`9,825` DOM nodes, `1,496` listener) sang Virtual Window tối đa **`28` dòng** có spacer giữ chiều cao thực (`.st-rv-spacer-top` / `.st-rv-spacer-bot` + `min-height` khóa rung), nạp lười khi đóng `#rm_extensions_block`, ủy quyền sự kiện 1 gốc trên `#regex_container`, `Set _stBulkSelectedIds` giúp chọn hàng loạt toàn bộ 136 dòng tức thì `<0.1 ms` dù không mount hết DOM.
  - **Slot Pool tái chế tại chỗ + Hysteresis căn giữa (`Text.nodeValue`):** Loại bỏ 3.865 DOM `childList` mutations khi cuộn và bỏ `content-visibility: auto` trên các bảng extension lân cận trong `#extensions_settings`/`#extensions_settings2` (chỉ giữ `contain: layout style`), giữ nguyên toàn bộ thao tác kéo-thả SortableJS (capture `mousedown` trên `.drag-handle` mở đủ dòng cùng chỗ bằng `_stMaterializeForDragInPlace` mà không tách node đang bấm, rồi tự thu gọn lại sau `mouseup`/`stop`).
- **P0.3 — Scroll-Aware Cooperative Scheduler + Vá Lỗi Kẹt & Ghi Đè Chat Khi Đổi Thẻ (`extensions/ST-SpeedBoost/index.js`, `public/script.js`):**
  - Xuất trạng thái cuộn toàn cục `window.__ST_IS_SCROLLING__` & `__ST_WAIT_SCROLL_IDLE__(ms)`; `_stSendStreamSave()` (`_stStreamSaveScrollAwareV7`) và `_stStringifyObjSliced()` (`_stSlicedSettingsSaveV7`) chia lát `6 ms` và tự nhường khi người dùng đang cuộn (`<= 1000 ms`).
  - `selectCharacterById()` chờ tối đa `1800 ms` cho `isChatSaving` hoàn tất (`_stSelectCharWaitV7`) thay vì hủy ngang lúc đổi thẻ nhanh; bổ sung **`_stChatLoadSaveGuardV7`** chặn `saveChat()` ghi file `0 tin` lúc cửa sổ chuyển giao `clearChat() -> getChat()` khi extension gọi lưu nền (ngăn mất file save `Thẻ nặng A` `32.62 MB` & `5.51 MB`).
- **P0.4 — Cô Lập Drawer Đóng & Ngủ Đông Iframe Trong `#chat` An Toàn (`extensions/ST-SpeedBoost/style.css` & `index.js`):**
  - `html.st-cv-auto .drawer-content.closedDrawer { content-visibility: hidden !important; contain: strict; }` + lưu chiều cao thật từ `IntersectionObserverEntry.boundingClientRect` (0 reflow) + tạm dừng animation của `.TH-render` / `.st-has-iframe` nằm **bên trong `#chat`** khi cuộn xa (`rootMargin: 450px`, chỉ khi `.closest('#chat') && !.last_mes`) — **giữ nguyên 100%** `36` iframe nền `body > iframe` (`TH-script--*`).
- **P1.1 — Zero-Spawn Pure-FS `.git` Reader (`src/util.js`, `_stFastGitVersionV7`):** Đọc trực tiếp `.git/HEAD`, loose refs, `packed-refs` và `.git` worktree file thay cho 6 lần gọi `git.exe` (`881.4 ms → 3.4 ms`, **259× nhanh hơn**).
- **P1.2 — Lazy `PromptManager.makeDraggable()` & Zero-Reflow `select_selected_character()` (`public/scripts/PromptManager.js`, `public/script.js`):** Hoãn `.sortable()` (~378 ms `compareDocumentPosition` lúc khởi động) cho đến khi mở/chạm `#left-nav-panel`; thay `.show()/.toggle()` bằng set `style.display` trực tiếp trên nút bảng nhân vật (giữ 100% các input `.value` đồng bộ ngay để không lỗi extension khác) và chỉ hoãn render HTML `#creator_notes_spoiler` đến khi mở `#right-nav-panel`.
- **P1.3 — `a11y.js` (`_stA11yFastV7`) & `st-chatu8-dna/dna.js` (`_stDnaObsFixV7`):** Bỏ qua `querySelectorAll` cho node lá (`childElementCount === 0`), bỏ ghi trùng `role`, gom `MutationObserver` `a11y.js` vào `rAF` lát `≤ 5 ms`; lọc `addedNodes` & debounce `120 ms` cho `dna.js` (xóa ~325 ms `querySelector` toàn DOM).
- **P2.1 – P2.3:** Tắt animation Toastr trong `ST-SmoothGPU/UltraLite` (`showDuration: 0, hideDuration: 0`), `redisplayChat()` lát `6 ms` dùng `scheduler.yield()`, và thêm banner cảnh báo chỉ-đọc trong `#alertsBox` khi phát hiện `ST-Pipeline-Profiler`.

### Kết quả đo thực tế (`v6.3.0` → `v7.0.0`, Chrome `140.0` CDP không giới hạn 60Hz)
- **Property-Based Tests (`node --test tests/property.test.mjs`):** **`15/15` pass** (bổ sung P13 Regex Windowing & Hysteresis, P14 Pure-FS `.git` Reader, P15 Popper Guard & `#chat`-only Iframe Guard, P16 `a11y`/`dna` Fast-Paths, P17 Integrity + Export + `_stChatLoadSaveGuardV7` trên `<thư mục SillyTavern>`), `0` fail, `0` skip.
- **Endpoint `/version` & Boot `APP_READY`:** `/version` `881.4 ms` → **`3.4 ms`** (**`259×`**); `APP_READY` `6,689.4 ms` → **`4,180.7 ms`** (`-37.5%`), Boot TBT `1,545 ms` → **`517 ms`** (`3.0×` giảm đơ).
- **Tab Regex (`136` dòng, `P0.2` verified):** `9.0 / 10.3 FPS` (`med = 96.9 ms`, `UpdateLayoutTree 3,190 ms`, `Layout 1,477 ms`, `TBT 2,397 ms`) → **`59.2 / 196.1 FPS`** có Tracing (`med = 5.1 ms` — **`19.0×`**, `UpdateLayoutTree 471.8 ms`, `Layout 70.0 ms`, `TBT 185 ms`, **`≤ 28` dòng DOM**) và **`84.4 / 250.0 FPS`** không Tracing (`med = 4.0 ms`). Kéo-thả Sortable (`mountedDuringDrag: 40 → mountedAfterUp: 28`, node bấm giữ `isConnected === true`) & Select-All theo cuộn (`28/28` checked) đều hoạt động chuẩn xác.
- **`Thẻ nặng A` (save `32.62 MB`, `43` tin, `75,258 px`, 36 `body > iframe` nguyên vẹn):** Cuộn `#chat` `18.5 / 36.2 FPS` (`med 27.6 ms`, `p95 175.8 ms`, `max 911.7 ms`, `TBT 1,746 ms`) → **`63.4 / 95.2 FPS`** (`med 10.5 ms`, **`p95 28.7 ms` (`6.1×`)**, `max 223.4 ms`, `TBT 159 ms` (**`11.0×` giảm đơ**)).
- **`Thẻ nặng F` (`1,193 px` `#chat`):** `med = 3.1 ms` (`322.6 FPS`), `p95 = 41.4 ms`, `max = 111.9 ms` → **`med = 1.3 ms` (`769.2 FPS`)**, `p95 = 7.2 ms` (`5.75×`), `max = 18.5 ms` (`96.7%` khung `≤ 8.33 ms`).
- **`Thẻ nặng E`:** Mở thẻ `3,972.4 ms` (`TBT 2,106 ms`) → **`1,166.2 ms`** (**`3.4×`**, `TBT 303 ms` — **`6.95×`**); Cuộn `med 50.9 ms` (`19.6 FPS`) → **`med 3.5 ms` (`285.7 FPS` — `14.5×`)**, `p95 176.2 ms → 32.4 ms`.
- **Stress Test 3 chu kỳ liên tiếp (`Thẻ nặng A -> Thẻ nặng F -> Thẻ nặng E` × 3):** `9/9` lượt chuyển thẻ thành công (`0` kẹt `isChatSaving`), `0` lỗi Popper/LagFix, hai file save `44` dòng (`32.62 MB`) & `20` dòng (`5.51 MB`) giữ nguyên **`100%`** sau stress test nhờ `_stChatLoadSaveGuardV7`.
- *(Lưu ý đo đạc trung thực: `196–769 FPS` là tốc độ Main-Thread rAF không khóa vsync khi chạy headless Chrome CDP; trên màn hình thật, tốc độ hiển thị tối đa khóa theo tần số quét màn hình `60Hz / 120Hz / 144Hz`, nhưng `medFrameMs ≤ 8.33 ms` chứng minh CPU trình duyệt đủ nhanh để giữ mượt 120Hz. Ngoài ra `ST-Pipeline-Profiler` nếu người dùng tự bật vẫn chiếm ~200–350 ms nền và nên tắt khi chơi bình thường.)*

---

## v6.3.0 (2026-12-13) — Chẩn Đoán Trình Duyệt & GPU Toàn Diện, `.last_mes` Fix, Mượt Tab Regex, Quiet World Info Log & Property-Based Tests

Thực hiện khảo sát, benchmark đa tầng và kiểm thử tự động trên môi trường thực tế (PC thử nghiệm, Node `v26.14.0`, Chrome `140.0` CDP, SillyTavern `v1.19.1` với 109 thẻ nhân vật):

### Tính năng chẩn đoán & sửa lỗi Trình duyệt / GPU mới (`modules/browser-audit.mjs` + `app.mjs` + `public/index.html`)
- **Card `🌐 Kiểm Tra Trình Duyệt & Tương Thích CPU/GPU`:**
  - Live Probe nhận diện trình duyệt (`Chrome`, `Edge`, `Brave`, `Cốc Cốc`, `Firefox`, `Opera`, `Safari`, ưu tiên `navigator.userAgentData` + fallback UA), `WebGL UNMASKED_VENDOR/RENDERER` (tự gọi `WEBGL_lose_context()` chống rò rỉ context), JS Heap Limit, 32/64-bit đa tín hiệu và ước tính rAF Hz (gắn rõ giới hạn đo).
  - Tự đối chiếu với GPU vật lý từ `system-info.mjs` (bổ sung `driverVersion`, `driverDate`, `status`, `isDiscrete` từ WMI với `0 ms` tốn thêm) và cấu hình đọc chỉ-đọc ở mức OS để phân loại **Critical / Warning / Info** kèm bằng chứng.
- **Module `modules/browser-audit.mjs` (Read-Only OS Audit — Windows / macOS / Android):**
  - **Windows:** Đọc `HKCU\Software\Microsoft\DirectX\UserGpuPreferences` + allowlist khóa hiệu năng trong `Local State` / `Preferences` (`hardware_acceleration_mode`, `enabled_labs_experiments`, `edge.sleeping_tabs`, `performance_tuning`) — **tuyệt đối không chạm** Cookies, Passwords, History hay Auth Tokens.
  - **macOS & Android:** Adapter tách biệt (`/Applications` + `~/Library/Application Support` trên macOS; Live Probe di động trên Android — không gọi `reg.exe` / PowerShell).
- **Card `🔬 Phân Tích Chuyên Sâu chrome://gpu / edge://gpu`:**
  - Có nút Copy nhanh `chrome://gpu` / `edge://gpu`, phân tích báo cáo 6 điểm (Phát hiện / Nguyên nhân / Mức độ / Ảnh hưởng ST / Khắc phục / Xác minh), nhận diện chính xác `disable_graphite_d3d11_delay_flush` là Driver Workaround advisory (`warning`) chứ không báo nhầm thành lỗi hỏng GPU.
- **Hệ thống Fix an toàn có Backup & Rollback:**
  - Nút **`⚡ Ép trình duyệt chạy GPU rời (High Performance)`** trên Windows: gộp an toàn `GpuPreference=2;` mà bảo toàn 100% token cũ (`AppStatus=...;`), sao lưu vào `_st_optimizer_browser_backups/gpu-prefs-backups.json`, có hộp xác nhận + nút **`↩️ Hoàn tác (Rollback)`**, không tự tắt iGPU.
  - Tạo **`Mo-ST-Web-Muot.bat`** (Windows) / **`Mo-ST-Web-Muot.command`** (macOS) với profile tách biệt và các cờ cho phép bật/tắt có giải thích (`--disable-features=SkiaGraphite`, `--disable-smooth-scrolling`, `--disable-background-timer-throttling`), kèm hướng dẫn thủ công có nút Copy nhanh.

### Sửa lỗi & Tối ưu hiệu năng từ Benchmark & Root Cause Analysis
- **Vá selector `:last-child` bị `<div class="acu-wrapper">` vô hiệu hóa (`extensions/ST-SpeedBoost/style.css` & `index.js`):** Đổi `#chat > .mes:not(:last-child)` / `:last-child` sang `.not(.last_mes)` / `.last_mes` trong cả chế độ thường lẫn Siêu Đơn Giản, và tìm 2 tin `.mes` cuối chuẩn xác trong `applyLazyChatMedia()`.
- **Tối ưu cuộn Tab Regex & Cô lập Extension (`extensions/ST-SpeedBoost/style.css` & `index.js`):** Khôi phục `content-visibility: auto; contain-intrinsic-block-size: auto 36px; contain: layout style;` (không dùng `contain: paint`) cho `#regex_container .regex-script-label:not(.ui-sortable-helper)`, cô lập `#extensions_settings > div:not(#regex_container)`, mở rộng pointer-events scroll lock cho `#rm_extensions_block.st-is-scrolling`, và dọn `IntersectionObserver` / timer ở `CHAT_CHANGED` + khi xóa `.mes`/`iframe`.
- **Triệt tiêu `console.debug` vòng lặp nóng World Info (`modules/patcher.mjs`, `_stWiQuietLogV63`):** Thay closure `function log(...args)` + `console.debug(..., entry)` mỗi entry trong `public/scripts/world-info.js:6702` bằng `_stWiNoopLog` tĩnh khi tắt `window.__ST_WI_VERBOSE_LOG__`.
- **Vá lỗi UI & Đồng bộ (`public/index.html`, `app.mjs`, `logger.mjs`):** Sửa lỗi checkbox `info_pipeline_profiler` thiếu badge & vẫn bấm được (`status === 'info'` nay bị khóa `disabled`), thêm `GET /favicon.ico` (`204 No Content`, hết lỗi Console 404), cập nhật `TOOL_VERSION = '6.3.0'` + 4 fingerprint.
- **Bộ Kiểm Thử Tự Động `tests/property.test.mjs` (0 dependency, `node:test`):** 10 suite / 12 nhóm Property-Based Tests & Implicit Invariants biến mọi lỗi lịch sử (`saveSettings` mất `export`, TDZ `_chatMediaObs`, Ultra-Lite màu rìa, `:last-child` + `.acu-wrapper`, `info` checkbox, nén `.jsonl` TMN, FastClone + SlicedStringify, Browser/GPU Classifier, GPU Log Parser, 200 vòng Registry Backup/Rollback `rollback(apply(S)) === S`, Privacy & Cross-Platform) thành kiểm thử lặp lại tự động.

### Kết quả đo thực tế (`v6.2.0` → `v6.3.0`, Chrome `140.0` CDP + 3 Card đại diện)
- **Property-Based Tests (`node --test tests/property.test.mjs`):** **`10/10` pass**, 0 lỗi, 0 skip.
- **Optimizer Web UI (`port 8791`):** Scan UI `418.6 / 197.8 ms` → **`187.7 / 109.4 ms`**, DOM cố định `991` node qua 5 lần quét, `consoleErrors = []` (`0` lỗi 404).
- **Khởi động SillyTavern (`APP_READY`):** `6,935.2 ms` → **`3,690.9 ms`** (`1.88×`).
- **Card 1 — `Thẻ nặng E` (save `112.90 MB`, `991.6 KB` Regex):** Mở thẻ `4,675.4 ms` → **`1,694.9 ms`** (**`2.76×`**); TBT `2,777 ms` → **`671 ms`** (`-75.8%`); Cuộn `#chat` `32.9 FPS` → **`64.9 FPS`**, `bottomDriftPx = 0`.
- **Card 2 — `Thẻ nặng F` (`37` Regex):** Mở thẻ `3,499.6 ms` → **`1,883.3 ms`**, Cuộn `#chat` `24.2 FPS` → **`62.0 FPS`**, Click-to-Paint `63.0 ms` → **`28.2 ms`**, Tab Regex (`136` dòng) `7.5–9.0 FPS` (`105–128 ms`) → **`15.2 FPS`** (`med = 57.0 ms`, Blink Layout/Paint giảm `2,551.9 → 1,498.1 ms`).
- **Card 3 — `Thẻ nặng A` (save `32.62 MB`, `15` TH scripts / `37` iframes, `9` WB ngoài):** Mở thẻ `8,119.6 ms` → **`3,645.1 ms`** (**`2.23×`**); Long Tasks `43` (`TBT 4,849 ms`) → **`16`** (`TBT 1,452 ms`, giảm `70.1%`); Cuộn `#chat` `13.1 FPS` (`max = 947.4 ms`) → **`30.6 FPS`** (`med = 14.0 ms`, `max = 184.7 ms`, `bottomDriftPx = 0`).
- **World Info `log()` hot-loop (`world-info.js:6702`):** Biến mất hoàn toàn khỏi Top 15 V8 CPU hotspot.

---

## v6.2.0 (2026-12-12) — V8 Flamegraph Tuned: Fast Plain-JSON Clone `6.5×`, Zero-Alloc `getContext()`, Chia Lát `saveSettings()` & Vá Log 16 MB `st-chatu8`

Phân tích V8 CPU Flamegraph trực tiếp trên Chrome (`12.6s` trace lúc mở thẻ `Thẻ nặng A`) để bóc tách tiếp các nút thắt CPU phía trình duyệt sau `v6.1.0`:

### Cải tiến cốt lõi
- **Fast Plain-JSON Clone cho `StructuredCloneMap` (`public/scripts/util/StructuredCloneMap.js`, `_stFastCloneV62`):** Thay `structuredClone()` lặp gần `2.000` lần trên `worldInfoCache` bằng `_stFastCloneJson()` (tự lùi về `structuredClone()` cho prototype đặc biệt hoặc độ sâu `> 48`; đo đơn vị trên Worldbook `3.2 MB`: `5.21 ms → 0.80 ms`, nhanh gấp **`6.5×`**, khớp byte `100%` & cách ly tham chiếu).
- **Zero-Alloc `getContext()` Singleton (`public/scripts/st-context.js`, `_stFastContextV62`):** Cấp phát tĩnh 1 lần toàn bộ `125+` hàm, class và `.bind(...)`, dùng `Object.defineProperties` getter `enumerable` cho ~23 biến trạng thái động (`chat`, `characters`, `chatMetadata`, `oai_settings`, v.v.).
- **World Info Warmup Bất Đồng Bộ + Cache Hash/Decorator (`public/scripts/world-info.js`, `_stWiFastSortedV62`):** Đẩy `getSortedEntries()` ở `CHAT_CHANGED` ra `setTimeout(350 ms)` khỏi luồng mở thẻ chính, thêm `_stMapSortedEntriesFast()` so sánh nông `_stWiSnapMatch()` thay `JSON.stringify` + `getStringHash` lặp lại, và thay `structuredClone(entries)` bằng `_stFastCloneWi()`.
- **Chia lát `saveSettings()` (`_stSlicedSettingsSaveV62`) & Progressive `redisplayChat()` (`_stProgressivePrintV62`) (`public/script.js`):**
  - `_stStringifyObjSliced(payload, 'extension_settings', 8)` chia lát serialize `settings.json` (`25.43 MB`, khớp byte `100%` với `JSON.stringify`) và gộp gọi trùng khi đang lưu.
  - `redisplayChat()` nhường luồng sau mỗi lát `14 ms` khi dựng tin dài; đồng thời đẩy `_stSnapChatSynced` sau `saveChat()` sang `setTimeout(..., 0)`.
- **Vá `st-chatu8` in log `16.5 MB` JSON & Cảnh báo `ST-Pipeline-Profiler` (`modules/patcher.mjs` + `modules/scanner.mjs`):**
  - Tắt lệnh `console.log("[WorldBook] Processed globalLore and charLore entries", JSON.stringify(data));` trong `st-chatu8/index.js` (`_stChatu8LogFixV62`, cắt hơn `511 ms` CPU/lượt + `16.5 MB` log rác Console).
  - Thêm mục thông báo trong `scanner.mjs` khi phát hiện đang bật extension `ST-Pipeline-Profiler` (gây tốn thêm `~900–974 ms` CPU nền vì bọc mọi `JSON.stringify`/`JSON.parse`/`EventEmitter`).

### Kết quả đo thực tế trên Chrome (`v6.1.0` → `v6.2.0`, thẻ `Thẻ nặng A` / chat `32.62 MB`, `76,378 px`)
- **Thời gian `window.structuredClone` trong lúc mở thẻ:** `846.1 ms` (`1,953` lần) → **`173.6 ms`** (**4.87× nhanh hơn**, tự thân `649.1 ms → 131.2 ms`)
- **Long Tasks cực đại (`maxLongTaskMs`):** `1,759 ms` (`v6.0.0`) → `1,037 ms` (`v6.1.0`) → **`649 ms`** (**giảm 63.1%**)
- **Tổng thời gian Long Tasks:** `13,743 ms` (`v6.0.0`) → `6,697 ms` (`v6.1.0`) → **`5,871 ms`** (`v6.2.0`)
- **`worldinfo_entries_loaded`:** `950.7 ms` (`v6.1.0`) → **`352.3 ms`**
- **`st-chatu8` `JSON.stringify(16.5 MB)` & `getContext()`:** **`511.2 ms` + `186.3 ms` → biến mất khỏi Top 20 CPU hotspot**, GC giảm `482.1 ms → 360.1 ms`
- **Cuộn `#chat` (`75,793 px`):** **`91.5 FPS`** (`p95 = 18.7 ms`, `max = 24.7 ms`, **`0` khung >33.3 ms**, `0 px` giật đáy, vòng xoay ngoài `#chat` giữ nguyên `12s`/`17s`)

---

## v6.1.0 (2026-12-12) — Diệt Khựng 15–20s Khi Mở Thẻ Nặng & Hết Lag Cuộn Chat (`_stWiInFlightV61` + `_stSaveChatCoalesceV61` + Scoped In-Chat Anim Killer)

Khắc phục triệt để nguyên nhân thực tế gây đơ 15–20 giây ngay lúc mở thẻ/chat nặng (`Thẻ nặng A` `32.61 MB`) và khựng FPS khi cuộn chat:

### Cải tiến cốt lõi
- **Chống bão lưu chat 27 MB & No-Op Guard lúc mở thẻ (`public/script.js`, `_stSaveChatCoalesceV61`):**
  - Theo dõi trạng thái đồng bộ gần nhất (`_stSnapChatSynced` / `_stIsMetaUnchanged`) ngay khi `getChatResult()` vừa nạp xong và sau mỗi lần `saveChat()` thành công; nếu `saveMetadata()` được extension gọi khi `chat_metadata` và tin nhắn không đổi → bỏ qua ngay (không bắn `POST /api/chats/save` `27 MB` vô ích).
  - Trong cửa sổ `CHAT_CHANGED`, gộp các lệnh lưu hợp lệ thay vì chạy nối tiếp nhiều đợt; đồng thời nâng cấp `_stEstHeavy` trong `saveChat()` nhận diện thêm `variables` và `chat_metadata` lớn để dùng luồng NDJSON `_stSendStreamSave()` chia lát `12 ms` thay vì chặn main thread ~`650 ms`/lần bằng `_stLegacySave()`.
- **Chống tải trùng song song `loadWorldInfo()` (`public/scripts/world-info.js`, `_stWiInFlightV61`):**
  - Bổ sung `_stWiInFlight` (`Map`) trong `loadWorldInfo(name)`: khi nhiều extension gọi đồng thời cùng 1 Worldbook trước khi `worldInfoCache` kịp điền, tất cả cùng chờ chung **1 request `/api/worldinfo/get`** + `response.json()` duy nhất.
- **Diệt animation & bóng đổ nặng bên trong `#chat .mes` + Ảo hóa phần trên `:last-child` (`extensions/ST-SpeedBoost/style.css`):**
  - Tắt `animation-duration`, `transition-duration`, `box-shadow`, `text-shadow` bên trong `html.st-smooth-gpu #chat .mes *` (trừ `.fa-spin`, `.flash`, `.animated`, `.st-keep-anim`) và tạm dừng animation khi `#chat.st-is-scrolling`, nhưng **không đụng tới phần tử gắn ngoài `#chat` trên `body`** để vòng xoay / huy hiệu nổi của card vẫn xoay mượt.
  - Mở rộng `content-visibility: auto; contain-intrinsic-block-size: auto 96px;` lên các khối phía trên của tin nhắn cuối cùng `:last-child` khổng lồ (giữ nguyên 4–6 khối cuối cùng luôn `visible` → vừa ảo hóa tin cuối hàng chục nghìn px vừa giữ `0 px` giật đáy), và tắt `filter: drop-shadow(...)` thừa trên `.prompt-manager-*-action`.

### Kết quả đo thực tế trên Chrome (`v6.0.0` → `v6.1.0`, thẻ `Thẻ nặng A` / chat `32.62 MB`, `43` tin, `76,474 px`)
- **Sự kiện mở thẻ `chat_id_changed`:** `15,672.5 ms` → **`3,184.5 ms`** (**`4.92×`** nhanh hơn, giảm `79.7%`)
- **Tổng thời gian treo Long Tasks lúc mở thẻ:** `13,743.0 ms` (`52` lượt, max `1,759.0 ms`) → **`6,697.0 ms`** (`41` lượt, max `1,037.0 ms`, giảm `51.3%`)
- **Bão tải Worldbook `/api/worldinfo/get`:** `13` request (kèm nhiều request trùng `1,268–1,334 ms`) → **`9` request** duy nhất (`0` request trùng giữa các cuốn)
- **Lưu chat lúc mở thẻ:** `3×` `/api/chats/save` đồng bộ (`4,847 ms` tổng) → chuyển sang `/api/chats/st-save-stream` chia lát `12 ms` (`685.2 ms` tổng 3 lần gọi sau mở thẻ — nhanh hơn **`7.07×`**)
- **Hiệu ứng & Bóng đổ bên trong `#chat .mes`:** `37` animation + `53` `box-shadow` → **`0`** animation + **`0`** `box-shadow`, trong khi **vòng xoay / huy hiệu ngoài `#chat`** vẫn xoay bình thường (`lhlvSpin` `12s`/`17s`, `lhlvBreath` `3.6s`, `lhf-spin` `16s`)
- **Cuộn mượt `#chat` (`75,889 px`):** **`92.4 FPS`** trung bình (`p95 = 18.3 ms`, `max = 25.9 ms`, **`0` khung >33.3 ms**, `0 px` giật đáy)

---

## v6.0.0 (2026-12-12) — Hyper Engine: World Info Aho-Corasick, Zero-Copy Buffer Response Caches, Parallel Boot & Compiled Regex

Nâng cấp toàn stack (Optimizer CLI, World Info Engine, Back-end Node/Bun, Frontend + Regex Engine & `ST-SpeedBoost`), giữ nguyên **100%** hành vi API/Proxy, logic kích hoạt World Info, kết quả Regex, MVU/TavernHelper và dữ liệu chat người dùng:

### Cải tiến cốt lõi
- **World Info Engine `O(Haystack)` Aho-Corasick (`public/scripts/world-info.js`, `_stWiHyperEngineV6`):**
  - Đổi vòng lặp đối chiếu từng entry/keyword tuần tự sang `_StAhoCorasick` với bảng chuyển root trực tiếp `Int32Array(65536)`, kiểm tra biên từ ASCII `_stHasWholeWord`, cache `WorldInfoBuffer.getBundle()` + `#depthBaseCache`, đánh giá chính xác `dynPri`/`dynSec` cho macro `{{` / `/regex/` và tính Token Budget tuyến tính `O(K)`.
- **Zero-Copy `Buffer` Response Caches & `st_raw_settings_obj` (`settings.js`, `worldinfo.js`, `presets.js`, `characters.js`, `chats.js`, `public/script.js`):**
  - Cache dữ liệu và toàn bộ HTTP response `Buffer` cho `/api/settings/get` (2 tầng Full + Tail theo 12 `mtimeMs` thư mục, hỗ trợ `st_raw_settings_obj: true` tránh double-parse 31+ MB trên trình duyệt), `/api/worldinfo/get` (`rawBuf`/`zBuf`), `/api/presets/st-get-openai`, `/api/characters/all`, `/api/chats/get` (`_stJsonlBufToJsonArrayBuf`).
  - Gửi thẳng loopback bằng `res.end(buf)` (`Content-Length` chính xác) và giữ nguyên luồng nén `zstd` cho mạng LAN qua `res.send(buf)`.
- **Khởi động Server Song Song (`server-main.js` + `settings.js`, `_stParallelBootV6`):**
  - Chạy `getVersion()` chồng lấp cùng `checkForNewContent`, `diskCache.verify`, `settingsInit()` (`setImmediate`) và `statsInit()`.
- **Regex Compiled Replace Plan, Fast-Guards & Mở khóa `@keyframes` Card (`regex/engine.js`, `public/script.js`, `ST-SpeedBoost/style.css`):**
  - Biên dịch 1 lần kế hoạch thay thế (`_ST_REPL_PLAN_CACHE`), lọc `placement` trước `depth`/`runOnEdit`, fast-guard các regex đắt trong `messageFormatting()` (quote, `{align*}`, `<code>`, `<style>`), gộp `DocumentFragment` trong `printCharacters()`, và thu hẹp `animation-duration: 0.001ms` của `html.st-smooth-gpu` riêng cho khung UI SillyTavern để vòng xoay / animation của card hoạt động bình thường.
- **Tăng tốc Optimizer (`system-info.mjs`, `scanner.mjs`, `png-utils.mjs`, `app.mjs`):**
  - Gộp truy vấn GPU + Disk PowerShell chạy song song `detectBun()`, thêm `readCardJsonFastFromFile()` bỏ qua chunk `IDAT`, pool quét 16 luồng, và cache quét `mtimeMs` + `scan-cache`.

### Kết quả đo thực tế (`v5.3.1` → `v6.0.0`)
- **Optimizer (`<thư mục SillyTavern>`):**
  - `getSystemInfo()`: `3,063.0 ms` → `1,845.6 ms`
  - `scanSillyTavern()`: `6,677.9 ms` → `2,364.6 ms` (cold không cache) / `105.6 ms` (tiến trình mới đọc disk cache) / **`49.8 ms`** (warm RAM cache — **`134.1×`**, `healthScore = 100`)
- **World Info Engine (`Luan_Hoi_Lac_Vien_worldbook_fullv1.json`, `1.282` entries đang bật / `14.310` keys, 4 lượt tới `178.427` ký tự):**
  - `globalWW = true`: Stock `24,759.50 ms` → Cold `73.16 ms + 19.09 ms` (`268.4×`), Warm **`12.21 ms`** (**`2,027.8×`**, `0` diffs)
  - `globalWW = false`: Stock `24,154.98 ms` → Cold `55.40 ms + 12.64 ms` (`355.0×`), Warm **`12.02 ms`** (**`2,009.6×`**, `0` diffs)
- **Live Server API (`Node v26.14.0` & `Bun v1.4.5`, cổng `8019`, HTTP 200 + JSON hợp lệ + `24/24` key `settings_obj` khớp legacy + LAN `zstd` đạt chuẩn):**
  - `POST /api/settings/get` (`31.38 MB` `raw_obj`): `381.9 ms / 159.4 ms` (`v5.3.1`) → `179.7 ms cold / 90.7 ms warm` (`Node`) | `404.8 ms cold / 101.1 ms warm` (`Bun`)
  - `POST /api/worldinfo/get` (`16.76 MB`): `103.0 ms / 54.8 ms` → `63.8 ms cold / 33.1 ms warm` (`Node`) | `71.7 ms cold / 60.1 ms warm` (`Bun`)
  - `POST /api/characters/all` (`109` cards): `53.2 ms / 17.0 ms` → `47.2 ms cold / 1.4 ms warm` (`Node`) | `47.3 ms cold / 1.7 ms warm` (`Bun`)
  - `POST /api/chats/get` (`5.50 MB`): `17.3 ms cold / 14.4 ms warm` (`Node`) | `15.8 ms cold / 16.9 ms warm` (`Bun`)
  - `GET /`: `8.3 ms` → `4.4 ms` (`Node`) | `9.0 ms` (`Bun`); `GET /api/extensions/discover`: `8.8 ms` → `3.9 ms` (`Node`) | `1.8 ms` (`Bun`)

---

## v5.3.1 (2026-12-10) — Hotfix Màn Hình Đen Sau Khi Vá `v5.3.0` (`saveSettings` Export & TDZ Observer)

### Sửa lỗi khẩn cấp
- **Vá triệt để lỗi màn hình đen không hiện giao diện (`modules/patcher.mjs` → `public/script.js`):**
  - Ở `v5.3.0`, mẫu neo chèn `let _stLastSavedSettingsBody = null;` khớp vào `async function saveSettings(loopCounter = 0) {` bên trong `export async function saveSettings(...)`, vô tình biến dòng đầu thành `export let _stLastSavedSettingsBody = null;` và làm hàm `saveSettings` mất từ khóa `export` → trình duyệt báo `Uncaught SyntaxError: The requested module '../script.js' does not provide an export named 'saveSettings'` ở `/scripts/preset-manager.js:17`, dừng tải trước khi ẩn `#preloader`.
  - Đã neo đúng vào `export async function saveSettings(loopCounter = 0) {` đồng thời **tự động phát hiện và sửa chữa lại** `public/script.js` nếu máy người dùng đã từng cài bản `v5.3.0`.
- **Vá Temporal Dead Zone `_chatMediaObs` (`extensions/ST-SpeedBoost/index.js`):**
  - Đưa khai báo `let _chatMediaObs = null;` và `let _chatMediaTimer = null;` lên đầu scope cùng `let mo = null;` (trước `syncLazyIframeObservers()`), loại bỏ hoàn toàn nguy cơ `ReferenceError` lúc khởi động.
- **Đồng bộ phát hiện nâng cấp Launcher Android / macOS (`modules/scanner.mjs`):**
  - Bổ sung kiểm tra dấu hiệu `BASH_SOURCE[0]` khi quét `start-fast.sh`, `Start-Fast-Node.command`, `start-bun.sh` và `Start-Bun.command` để máy Android Termux / macOS cũ tự nhận diện và báo nâng cấp bộ script mới của `v5.3.x`.

---

## v5.3.0 (2026-12-10) — Pre-Escaped Settings, Raw Save Pass-Through, SQLite Auto-Vacuum & VRAM Boost

Áp dụng và đo kiểm trực tiếp theo quy trình benchmark trên dữ liệu thật (`~32 MB` `settings.json`, `113` OpenAI Preset, `108` Character, `st-lagfix-index.sqlite` `169.5 MB` trên cổng test `8011`), giữ nguyên **100%** hành vi API/Proxy, quét từ khóa World Info, Regex và extension người dùng:

### Sửa lỗi & Cải tiến cốt lõi
- **Vá phạm vi biến `_stSettingsEntry` + Pre-Escaped `/api/settings/get` (`src/endpoints/settings.js`)**:
  - Đưa `let _stSettingsEntry = null` ra ngoài khối `try` để nhánh `st_lazy_openai` lấy thẳng tên preset OpenAI đang kích hoạt (`activeOpenAIName`) không còn bị fallback về `JSON.parse(~32 MB)` (`43.5 ms`).
  - Cache sẵn chuỗi `escapedJson` của `settings.json` trong RAM và ghép JSON phản hồi trực tiếp (`_stPreEscapedSettingsV53`), loại bỏ lần `JSON.stringify(~32 MB)` khóa event-loop mỗi lần tải/F5 trang.
- **Pass-Through Raw JSON `/api/settings/save` + No-Op Diff Guard (`src/server-main.js`, `settings.js`, `public/script.js`)**:
  - Thêm middleware route-scoped `_stRawSettingsSaveV53` trước `bodyParser.json` cho request JSON không nén tới `POST /api/settings/save` (bỏ hoàn toàn việc parse rồi re-stringify `~32 MB` không cần thiết trên CPU/RAM; vẫn tự fallback về `bodyParser.json` cho payload nén `gzip`).
  - Kiểm tra trùng trong `_stSettingsRamCache` trên server để bỏ qua ghi đĩa khi giống hệt RAM cache, đồng thời thêm `_stSettingsNoopGuardV53` trong `saveSettings()` phía trình duyệt để không gửi lại HTTP POST `~32 MB` khi cài đặt chưa đổi.
- **SQLite L2 `INCREMENTAL` Auto-Vacuum + 3 Index còn thiếu (`templates/st-sqlite-store.js`)**:
  - Tự động nâng cấp DB cũ sang `PRAGMA auto_vacuum = INCREMENTAL` (chạy `VACUUM;` 1 lần khi phát hiện `freelist_count >= 512`), gọi `PRAGMA incremental_vacuum(512)` sau mỗi đợt cắt tỉa `token_cache` / `backup_vault`, và chạy `PRAGMA optimize;` khi thoát.
  - Bổ sung 3 index đã kiểm chứng bằng `EXPLAIN QUERY PLAN`: `idx_backup_vault_created` (`backup_vault(created_at DESC)`, bỏ `USE TEMP B-TREE`), partial index `idx_wi_meta_th` (`WHERE has_th_script = 1`), và covering index `idx_token_cache_lru_cov(last_used_at, cache_key)`.
- **Scoped HTTP Static Cache & Async Cache cho `assets.js` / `sprites.js` (`src/server-main.js`, `assets.js`, `sprites.js`)**:
  - Bật `Cache-Control: public, max-age=86400` + `ETag` riêng cho thư mục bất biến `/img/`, `/webfonts/`, `/lib/` (vẫn giữ `/script.js` và `/scripts/extensions/...` ở `public, max-age=0` để mọi bản vá/extension nhận ngay).
  - Thêm cache theo `mtimeMs` + `fs.promises.readdir(..., { withFileTypes: true })` cho `/api/assets/character` và `/api/sprites/get` kèm tự động làm mới khi xóa/tải lên.
- **Nhẹ VRAM GPU & Gộp `#chat` Observer (`extensions/ST-SpeedBoost/style.css` & `index.js`)**:
  - Thu hẹp `will-change: scroll-position` chỉ gắn khi drawer/panel đang mở (`.openDrawer` / `#select_chat_div:not(:empty)`), giữ nguyên `contain: layout style` để tiết kiệm VRAM cho iGPU 4–8 GB RAM & điện thoại.
  - Tinh gọn `#chat` `MutationObserver` chỉ quét `iframe` khi phần tử có con và chỉ gọi `scheduleChatRescan()` khi thêm/xóa `IFRAME` hoặc `.mes`, kiêm luôn kích hoạt `scheduleLazyChatMedia()` tránh gắn 2 observer song song lúc AI đang stream.
- **Gia cố bộ Script khởi chạy macOS / Android Termux & Bun (`Chay-ST-Optimizer.sh`, `Chay-ST-Optimizer.command`, `start-fast.sh`, `start-bun.sh`)**:
  - Thêm `set -uo pipefail`, `SCRIPT_DIR` dùng `BASH_SOURCE[0]` an toàn với symlink/tên thư mục có khoảng trắng, `${1+"$@"}` tương thích cả Bash 3.2 trên macOS, và in rõ phiên bản `Node` / `Bun` lúc khởi động.

### Kết quả đo thực tế (`v5.2.0` vs `v5.3.0`)
- **`POST /api/settings/get` (`st_lazy_openai: true`, `113` preset)**: **`291.42 – 307.9 ms` → `114.83 – 120.3 ms`** qua HTTP (**~2.54×** nhanh hơn; server `x-response-time`: **`56.77 – 61.16 ms`**), trả đúng preset kích hoạt (`4,295,969` ký tự, `112` preset ẩn = `null`).
- **`POST /api/settings/save` (`~32 MB`)**: raw pass-through **`177.17 ms`** server (`209.1 ms` client) vs `389.09 ms` server trên nhánh parsed/stringify (`gzip` fallback), và `575.18 – 605.42 ms` ở v5.2.0; no-op skip trên server **`56.90 ms`** (`0` lần ghi đĩa); `0` file `.sttmp`.
- **SQLite L2 (`st-lagfix-index.sqlite`)**: `auto_vacuum: 0 → 2 (INCREMENTAL)`, `freelist_count: 18,510 → 0` (giải phóng `72.3 MB` trang chết), `page_count: 43,392 → 25,883` trang (`101.11 MB` dữ liệu thực); cả 3 `EXPLAIN QUERY PLAN` đều dùng đúng index mới.
- **Static Cache & Assets/Sprites**: `/img/` và `/webfonts/` trả `public, max-age=86400` + `ETag`, `/script.js` và extension giữ `public, max-age=0`; `/api/assets/character` (`0.79 ms`, server `0.325 ms`), `/api/sprites/get` (`0.72–0.73 ms`, server `0.312–0.323 ms`).

---

## v5.2.0 (2026-12-10) — Toàn Diện Back-End: Thuật Toán O(N), Async I/O & Vá Dead-Code 522 MB

Tối ưu chuyên sâu toàn bộ back-end SillyTavern (kiểm chứng trên dữ liệu thật `107` Character, `219` Worldbook = `257.53 MB`, `113` OpenAI Preset = `149.48 MB`, `267` Chat = `2.60 GB`, `settings.json` = `31.77 MB` và save `522.32 MB` trên cổng test `8011`), giữ nguyên **100%** hành vi API/Proxy, quét từ khóa World Info, Regex và extension người dùng:

### Vá 2 lỗi Dead-Code từ các bản trước
- **Vá kích hoạt `_stScanLargeChatFile` trong `src/endpoints/chats.js`**: sửa điều kiện kiểm tra để `getChatInfo()` thực sự gọi hàm quét theo chunk `1 MB` (hạ ngưỡng từ `32 MB` xuống **`8 MB`**), triệt tiêu lỗi đọc nguyên tệp `522.32 MB` vào RAM.
- **Vá kích hoạt `parsedDirFileCache` trong `src/endpoints/settings.js`**: sửa mẫu khớp `} catch {` trong `readAndParseFromDirectory`, loại bỏ đọc/parse lặp lại `99` file JSON mỗi lần mở `/api/settings/get`.

### Nâng cấp Thuật Toán, Bộ Nhớ & Async I/O Back-End
- **SQLite FTS Chunked Reader & Desktop `mmap` (`templates/st-sqlite-store.js`)**: Viết lại `extractChatTextForFts` sang đọc từng chunk `256 KB` (`fs.readSync`), dừng ngay khi đủ `MAX_CHAT_FTS_CHARS` (`524,288` ký tự), thoát hoàn toàn lỗi văng `ERR_STRING_TOO_LONG` trên save `>512 MiB`; bổ sung `PRAGMA mmap_size = 67108864;` trên máy tính (trừ Android).
- **Tìm kiếm Chat O(M) & Quét Recent Song Song (`src/endpoints/chats.js`)**:
  - Đổi matcher đa đoạn trong `/api/chats/search` sang `Set` tuyến tính `O(M)` + pool đồng thời `8` file; thay tuần tự trong `/api/chats/recent` bằng worker pool `16` + `Set` kiểm tra pinned `O(1)`.
  - Bổ sung ghi nguyên tử tuần tự bất đồng bộ (`_stWriteChatAtomic`), backup nền bất đồng bộ (chỉ fallback sync khi `process.on('exit')`), đổi tên file tức thì bằng `fs.promises.rename` (fallback `EXDEV`), export chat bất đồng bộ không nối chuỗi trực tiếp, và tự động làm mới cache thống kê character khi save/import/rename/delete.
- **Settings RAM Cache & Coalesced Atomic Save (`src/endpoints/settings.js`)**:
  - Giữ `_stSettingsRamCache` trong RAM, trích tên preset OpenAI đang bật bằng regex nhanh (`_stExtractActiveOpenAIName`) thay cho `JSON.parse(31.77 MB)`, gộp nhiều lần `POST /api/settings/save` liên tiếp qua `_stWriteSettingsCoalesced`, và tính hash/backup user bằng SHA-256 bất đồng bộ không chặn event-loop.
- **World Info, Presets & Characters (`worldinfo.js`, `presets.js`, `characters.js`)**:
  - Cache LRU `2` Worldbook đã parse cho `/api/worldinfo/edit-entry` (`_stWiParsedCache`) + pool đồng thời `16` cho `/api/worldinfo/list`.
  - Chuyển `POST /api/presets/save` sang ghi bất đồng bộ (`_stWritePresetAtomic`) + làm nóng `oaiPresetRamCache` ngay sau khi lưu.
  - Cache thống kê dung lượng/số chat từng nhân vật TTL `30s` (`_stCharChatCacheV52`), gọi `statSync` 1 lần cho `getCacheKey`, và đổi thư mục nhân vật bằng `fs.renameSync` trước khi copy/xoá.
- **Tokenizer Đếm Gia Tăng & Chống Nạp Trùng (`src/endpoints/tokenizers.js`)**:
  - Chống nạp trùng cold-start (`#loadPromise`) + gắn `_stTokModel` định danh chuẩn; thêm cache từng trường chính xác cho `tiktoken` (`_stTikFieldCacheV52`) và đếm gia tăng từng tin nhắn nối `\n\n` cho `WebTokenizer` (`claude`, `llama3`, `qwen2`, `deepseek`, v.v.).
- **Hạ Tầng Server, LRU, Backup, Thumbnail & Thống Kê (`util.js`, `thumbnails.js`, `stats.js`, `extensions.js`, `webpack-serve.js`, `users.js`)**:
  - Cache `getVersion()` TTL `60s` + in-flight dedup (tránh gọi 6 tiến trình `git.exe` liên tiếp); nâng `MemoryLimitedMap` lên LRU `O(1)`; đổi `removeOldBackups` sang Schwartzian transform (giảm số lần `statSync` theo hàm mũ).
  - Bổ sung header `ETag` + `Cache-Control` và trả **`HTTP 304 Not Modified`** cho `/thumbnail`; quét `/api/extensions/discover` bằng `withFileTypes: true` + `Set`; chuyển `/api/stats` sang streaming `readline` + pool `8`; cache `getPublicLibConfig()` ngoài hot path của `webpack-serve.js` và bỏ `fs.existsSync` sync thừa trước `res.sendFile` trong `users.js`.

### Kết quả đo thực tế (v5.2.0 trên dữ liệu thật & save 522.32 MB)
- **`getChatInfo(522.32 MB)`**: **`97.6 ms`** quét chunk lạnh (`1,373.5 ms` + `+523.3 MB` RSS trước đó), **`1.08 ms`** khi trúng cache SQLite (`+0.28 MB` RSS).
- **Trích FTS `extractChatTextForFts(522.32 MB)`**: **`38.6 ms`** cho `524,288` ký tự (trước đó văng `ERR_STRING_TOO_LONG`).
- **`POST /api/chats/search` (từ khoá không khớp)**: **`470.49 ms`** qua HTTP (so với `12,433.7 ms` matcher `O(M²)` cũ).
- **`POST /api/tokenizers/openai/count` (`100` tin = `3.46 MB` + `1` tin mới)**: **`31.12 ms`** (`gpt-4o`) và **`31.65 ms`** (`claude`) qua HTTP (so với `499.6 ms` / `1,435.5 ms` chưa cache gia tăng).
- **`GET /version` / `GET /thumbnail` / `POST /api/worldinfo/edit-entry` / `POST /api/presets/save`**: lần lượt **`0.96–2.28 ms`**, **`0.85 ms` (`304`)**, **`1.30–1.78 ms`**, **`1.31 ms`** (`0` file `.sttmp` sót lại).

---

## v5.1.0 (2026-12-10) — Stress-Tested Zero-Jitter Scroll, 94 FPS Chat & Save Guard

Phát hành sau khi stress test cực hạn bản **v4.9.0 vs v5.0.0** trên save thật **522.32 MB** (559 tin nhắn, 111 Regex, 287 Prompt, 107 Character) và soi CDP/MutationObserver trực tiếp để triệt tiêu toàn bộ điểm nghẽn chỉ lộ ra khi tải nặng:

### Sửa lỗi & Cải tiến cốt lõi
- **Fix giật/tụt đáy khi rê chuột cuối chat (`bottomDriftPx: 3,415 px → 0 px`)**: Giới hạn `content-visibility: auto` trên `#chat` chỉ áp dụng `:not(:last-child)` trong cả chế độ thường và Siêu Đơn Giản, loại bỏ lỗi phình/nhảy chiều cao ở tin cuối khi nút mở rộng xuất hiện.
- **Vá bão RecalcStyle (`<style>` No-Op Guard & Popper Scroll-Lock)**:
  - Thêm `__ST_STYLE_NOOP_GUARD__` trên `HTMLStyleElement.prototype` (`textContent` / `innerHTML`) ngăn extension ngoài ghi đè chuỗi CSS giống hệt vào `<head>` mỗi khung hình (tránh invalidate hơn 13.000 rule CSS trên ~25.000 node).
  - Tắt Popper scroll listener thừa cho các dropdown ẩn trong `public/script.js` (`optionsPopper`, `exportPopper`) và `public/scripts/extensions.js`.
- **Tối ưu GPU Scroll & bỏ CV-Auto sai chỗ (Tab Regex, Chat History, Prompt Manager)**:
  - Bỏ `content-visibility: auto` trên `.regex-script-label`, `#select_chat_div > .select_chat_block_wrapper`, `#completion_prompt_manager_list > li` (giữ `contain: layout style`), chuyển khóa hover `.st-is-scrolling` về đúng vùng cuộn thay vì gắn trên `<html>`, đồng thời bật GPU scroll cho `#left-nav-panel > .scrollableInner`, `#right-nav-panel > .scrollableInner`, `#rm_extensions_block`, `#select_chat_div`, `#rm_print_characters_block`.
  - Tắt animation xuất hiện tin nhắn thừa trên `#chat .mes:not(.flash):not(.animated)` và filter sepia ảnh đại diện nặng máy.
- **Prompt Manager Rapid-Toggle Coalescing (`public/scripts/PromptManager.js`)**: Gộp thao tác bật/tắt prompt liên tiếp với debounce `300 ms` + flush an toàn khi `pagehide`/`beforeunload`, giảm TBT từ **87,714 ms** (v4.9.0) / **19,824 ms** (v5.0.0) xuống còn **36 ms**.
- **Keyboard Observer O(1) (`public/scripts/keyboard.js`)**: Gộp 28 lần `querySelectorAll` trong `MutationObserver` thành 1 selector cache kết hợp `attributeOldValue` + `Set` chống trùng.
- **Nạp/Lưu Save 522 MB O(N) & Chống ghi đè mất save (`src/endpoints/chats.js`, `public/script.js`)**:
  - Streaming cắt `mqzn_chat_data` trên server qua `readline` (`lineIdx >= 1`, >256 KB) không làm hỏng file gốc; reader client dùng `pendingParts[]` O(N) thay vì `chunk` concat, đưa RAM tăng khi mở save 522.32 MB từ **+902.36 MB** (v5.0.0) xuống **+56.39 MB**, thời gian lưu chat giảm xuống **1,167 ms** (v4.9.0: `7,367 ms`, v5.0.0: `2,178 ms`).
  - Thêm `_stSafeGetChatGuard` chặn bug gốc của ST trong `catch` block (`getChat()` -> `saveChatConditional()`), tránh ghi đè file chat 522 MB bằng greeting 1 tin nhắn nếu gặp lỗi nạp.
- **Kết quả đo thực tế (v5.1.0 trên save 522.32 MB)**:
  - Cuộn `#chat`: **94.0 FPS** (`p50: 10.0 ms`, `layout: 37.38 ms`, `bottomDriftPx: 0`) so với `9.9 FPS` (v4.9.0) và `11.1 FPS` (v5.0.0).
  - Cuộn Tab Regex (111 dòng): **51.9 FPS** (`ltCount: 2`, `layout: 150.55 ms`) so với `17.6 FPS` / `264 LT` (v4.9.0) và `18.8 FPS` / `352 LT` (v5.0.0).
  - Mở Chat History (thấy file 522.32 MB): **232 ms** (`0` Long Task) so với `10,409 ms` (v4.9.0) và `2,308 ms` (v5.0.0).

---

## v5.0.0 (2026-12-10) — Full-UI 60/120Hz Boost & Mượt Tab Regex (0% ảnh hưởng API / Proxy / Keyword / Regex)
- **Mượt Tab Regex (`ST-SpeedBoost/style.css` & `index.js`)**: Gắn `content-visibility: auto; contain-intrinsic-block-size: auto 34px; contain: layout style paint` cho từng dòng `.regex-script-label`; thay `filter: grayscale()` nặng trên các script tắt & icon `.regex-toggle-off` bằng `opacity: 0.55`; bật GPU scroll (`will-change: scroll-position`) & khóa `:hover` tạm `110 ms` lúc lăn chuột trên `#rm_extensions_block`.
- **GPU Compositor & Ảo Hóa Toàn Bộ Bảng Dài**: Áp dụng cho `#select_chat_div` (kèm `DocumentFragment` batching trong `displayChats`), `#completion_prompt_manager_list`, `#rm_print_characters_block`, `#left-nav-panel`, `#right-nav-panel`; triệt tiêu `animation`/`transition` hover thừa trên danh sách thẻ & `.drawer-content` (giữ nguyên `.flash.animated`).
- **Phản Hồi Tức Thì Toàn UI (`public/script.js` & `PromptManager.js` & `ST-SpeedBoost/index.js`)**:
  - Mở tức thì `.inline-drawer-content` toàn hệ thống PC & Mobile (không chạy `slideToggle` 24 frame), bỏ `delay(animation_duration)` khi chuyển tab thanh trên (`_stInstantDrawerSwitch`) và mở menu `...` trên tin nhắn (`_stInstantExtraBtns`) trong `< 8 ms`.
  - Bật/tắt công tắc Prompt tại chỗ (`_stFastPromptToggle` trong `PromptManager.js`) với `< 1 ms` cập nhật DOM + debounce `render()` `400 ms` (vẫn `saveServiceSettings()` ngay lập tức).
  - Tắt `spellcheck` trên `#send_textarea` & `#curEditTextarea` + giới hạn `#curEditTextarea` ở `75vh` có cuộn GPU riêng.

---

## v4.9.0 (2026-12-10) — Ultra-FPS 60/120Hz Cuộn & Stream Boost
- **Ảo hóa từng khối con (`Sub-Block content-visibility: auto`)** trong `ST-SpeedBoost/style.css`: chuyển từ khóa nguyên khối `.mes` (`80–150 KB/tin`) sang từng khối con `.mes_text > p, div:not(.st-has-iframe), table, details, blockquote, pre, ul, ol, section, article` (`~96px/khối`), xóa cú đứng `1–2 giây` khi lăn chuột chạm mép tin siêu dài.
- **GPU Compositor `#chat` + Scroll Hover Lock (`120 ms`) + Scroll-Settle `180 ms` cho Lazy Iframe** (`ST-SpeedBoost/index.js` & `style.css`): tách luồng cuộn `#chat` lên GPU (`will-change: scroll-position`, `contain: layout style`), cách ly `#form_sheld`/`#send_form`, tắt `text-shadow` kế thừa & `filter` avatar lặp, khóa tạm `:hover` đúng lúc lăn chuột (mở tức thì khi `pointerdown`), và chỉ nạp `<iframe>` khi dừng cuộn trong vùng nhìn `180 ms`.
- **Tối ưu nóng phía client (`public/script.js` & `public/scripts/extensions/regex/engine.js`)**:
  - Gom `chatScrollHandler` chạy tối đa 1 lần/frame qua `requestAnimationFrame` (`_stChatScrollRafHandler`).
  - Adaptive rAF Streaming Pacer (`_stBaseStreamInterval`) tự giãn nhịp render khi tin dài render quá `12 ms` và giảm `structuredClone(extra)` lặp giữa chừng xuống tối đa 1 lần/giây.
  - Cache SVG icon model trong RAM (`_stSvgTextCache`) thay cho tải/inject lặp lại 50–100 lần lúc mở chat.
  - Fast-path C++ trong `runRegexScript` (`_stFastRegexReplace`) bỏ callback/filter thừa cho regex tĩnh và `trimStrings` rỗng.

---

## v4.8.0 (2026-12-10) — Phá Trần Save >500 MB Khi Chơi/Lưu/Tải & Nén Cuốn Tự Động
- **Streaming NDJSON Load & Save (`/api/chats/get` NDJSON + `/api/chats/st-save-stream`)**: phân mảnh thời gian tuần tự hóa (`Blob` + `yield 14 ms`) và parse từng dòng, vượt hoàn toàn giới hạn `500 MB` của Express `bodyParser`/`multer` và trần chuỗi `512 MiB` của V8.
- **Quét `getChatInfo` theo đoạn `1 MB` (`_stScanLargeChatFile`) & Backup bất đồng bộ (`_stBackupLargeChatAsync`)** cho save lớn để không chặn event-loop.
- **Nén cuốn tự động lúc chơi (`_stCompactChatArrayInPlace` + client compaction)**: giữ `100%` lời thoại (`mes`), `extra.reasoning`, multi-swipe (`swipes.length > 1`), `Msg #0`, `Minh Nguyệt Thu Thanh` dòng 0 và toàn bộ trạng thái 30 lượt mới nhất; tự dọn clone thừa & snapshot/cell cũ.

---

## v4.7.1 (2026-12-10) — Nút `⚡ Import >500MB` Ngay Trong SillyTavern
- Thêm nút native **`⚡ Import >500MB`** ngay cạnh `Import Chat` trong hộp **Chat History** của SillyTavern (`ST-SpeedBoost`), stream nhị phân (`application/octet-stream`) thẳng tới **`POST /api/chats/st-import-large`** (`0 MB` RAM trình duyệt, tự dọn 2 lượt & giữ `Minh Nguyệt Thu Thanh` dòng 0).

---

## v4.7.0 (2026-12-10) — Nhập Save Local `>500 MB – 5 GB` & Bảo Vệ `Minh Nguyệt Thu Thanh`
- Thêm **Antigravity / ST-LagFix Local Importer & Streaming Save Cleaner** (`modules/chat-cleaner.mjs`) đọc/dọn file `.jsonl` `500 MB – 5 GB` với `<50 MB` RAM mà vẫn giữ nguyên `Minh Nguyệt Thu Thanh (TMN)` dòng 0.
- Thêm **Chống nhân bản `mqzn_chat_data` sống** khi lưu chat, **Zero-Parse Raw JSONL→Array** (`_stJsonlFileToJsonArray`), **Hot Chat Prewarm**, và **Bỏ gzip JS trên localhost** (`request-compression.js`).

---

## v4.6.0 (2026-12-10) — Chế Độ Thường Mượt Ngang Siêu Đơn Giản & Sửa Màu Rìa
- Sửa lỗi mất màu 2 bên rìa chính văn trong `html.st-ultra-lite` (bỏ ghi đè màu nền cứng trên `#bg1, #bg_custom`).
- Bật mặc định **Chế độ Mượt GPU (`st-smooth-gpu`)** & **Lazy Iframe** cho cả chế độ thường, tắt mặc định bộ ghi LagLog nền (`0` CPU nền), khôi phục `content-visibility: auto` và gỡ `prefetchTemplates` tranh chấp socket HTTP/1.1 lúc khởi động.

---

## v4.5.0 (2026-12-10) — Chế Độ Siêu Đơn Giản 1-Click & Sửa Treo EJS `0% CPU`
- Sửa triệt để lỗi treo vô hạn `"đang chạy lệnh"` `0% CPU` trên card EJS nặng (như *Thẻ nặng A*): giữ `EjsTemplate.cache_enabled = 2` và đặt `compile_workers = false`.
- Thêm nút Bật/Tắt 1-Click **`🥔 Chế Độ Siêu Đơn Giản (Máy Cực Yếu: 4–8 GB RAM)`** có đảo ngược an toàn trong cả Optimizer lẫn `ST-SpeedBoost`.

---

## v4.4.0 – v4.4.1 (2026-12-08) — Tối Ưu Lõi Frontend & Macro Văn Bản Lớn
- Chuyển Matcher `Plaintext` (`MacroLexer.js`) và `{{trim}}` (`MacroEngine.js`) sang quét tuyến tính `O(N)` chống tràn ngăn xếp `RangeError` văn bản `2–8 MB` + LRU Cache CST (`MacroParser.js`).
- Sửa tính depth chat `public/script.js` từ `O(N²)` → `O(depth)` 0-cấp-phát, gộp phục hồi HTML span Markdown `O(N)` (`showdown-patch.js`), và dựng lười DOM thư viện hình nền (`backgrounds.js`).

---

## v4.3.0 – v4.3.2 (2026-12-05) — SQLite L2, Virtualizer Worldbook 60 FPS & Hỗ Trợ macOS / Bun
- Thêm **SQLite L2 Index + Contentless FTS5 + zstd Compressed Vault + Lá chắn Safety Guard** (`src/st-sqlite-store.js`), **Worldbook Virtualizer 60 FPS** (`public/scripts/world-info.js`), **Server RAM Bus tự co giãn theo RAM máy**, **Start-Bun** & bộ launcher `.command` / `.sh` cho **macOS / Android Termux**.

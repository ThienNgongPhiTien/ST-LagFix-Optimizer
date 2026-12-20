# SAVE SAFETY INVARIANTS — Quy Tắc Bất Khả Xâm Phạm Cho Dữ Liệu Save & Backup

Tài liệu này là hợp đồng kỹ thuật bắt buộc cho mọi phiên bản **ST-LagFix Optimizer** từ `v9.0.8` trở đi. **Cấm tuyệt đối** thay đổi hoặc gỡ bỏ các bất biến dưới đây trong các bản cập nhật tương lai.

## 1. Tuyệt đối KHÔNG sửa đổi nội dung dữ liệu Save đang chơi (Lossless Save Policy)
- **Không cắt/nén tự động (No rolling compaction)**: Không xóa `variables`, `swipes`, `swipe_info`, `hash_sheets`, `tableEditMatches`, `reasoning_signature`, hay `mqzn_chat_data` khỏi bất kỳ tin nhắn hoặc header nào khi đọc (`/api/chats/get`, `/st-save-stream`) hoặc lưu (`/api/chats/save`, `/st-save-stream`).
- **Không chia sẻ tham chiếu biến (`internChatVariables`) mặc định**: Chỉ chạy khi được bật tường minh (`__ST_V8_ENABLE_VARS_INTERN__ === true` hoặc `forceEnable: true`). Mặc định giữ nguyên đối tượng độc lập cho từng tin nhắn.
- **Không tự ý xóa khóa biến (`sanitizeChatHeaderVariables`) mặc định**: Chỉ chạy khi được bật tường minh (`ST_V9_ENABLE_VAR_FIREWALL === '1'` hoặc `forceEnable: true`). Save nặng hay chứa key cũ vẫn phải được giữ nguyên 100%.
- **Không dùng Delta-Save (`tryDeltaSaveChat`) mặc định**: Chỉ chạy khi bật tường minh (`__ST_V8_ENABLE_DELTA_SAVE__ === true`). Mặc định luôn lưu đầy đủ qua đường chuẩn của SillyTavern (`/api/chats/save`, chỉ chuyển sang streaming `/api/chats/st-save-stream` khi save > `64 MB` hoặc tràn `JSON.stringify`).
- **Không trì hoãn hoặc bỏ qua lệnh lưu (`saveMetadata` / `saveChatConditional`)**: Mọi lệnh lưu gọi từ người dùng, MVU hoặc extension phải đi thẳng tới lõi lưu, không defer 600 ms và không bỏ qua bằng so sánh nông.

## 2. Chống ghi đè mất Save khi tải lỗi, chuyển thẻ hoặc trùng khóa file
- **Kiểm tra `integrity` không bao giờ bị bỏ qua vì thiếu slug**: Khi `checkIntegrity` bật (`!force`), luôn gọi `checkChatIntegrity(filePath, slug)` ngay cả khi `slug === undefined` (tránh lỗ hổng client đang load gửi thiếu `integrity` làm server bỏ qua kiểm tra và ghi đè file 30+ MB).
- **Chặn cứng ghi đè phá hoại (`_stGuardDestructiveChatSave`)**:
  - Chặn 0 tin (`newLines <= 1`) ghi đè file đã có tin (`disk.lineCount >= 2`).
  - Chặn tin giữ chỗ chưa load (`newLines === 2` với `name` rỗng hoặc `mes === '...'`) ghi đè file `>= 3` dòng.
  - Chặn file cũ chưa có `integrity` bị ghi đè tụt đột ngột (`disk.lineCount >= 4`, `disk.size >= 4096`, `newLines <= 2`, `newBytes < disk.size * 0.4`, khác `send_date`).
- **Không trả HTTP `200 []` khi đọc đĩa lỗi**: `/api/chats/get` phải retry khi gặp lock Windows (`EPERM`/`EBUSY`) và trả HTTP `503` khi lỗi I/O (chỉ trả `[]` khi thật sự `ENOENT`), để client không bao giờ tưởng save trống mà ghi đè lời chào.
- **Hàng đợi khóa chung cho từng đường dẫn chat (`_stEnqueueChatFileOp`)**: `/api/chats/save`, `/api/chats/st-save-stream`, `/api/chats/st-v8-delta`, và copy backup lớn phải dùng chung hàng đợi và retry rename khi Windows khóa file.
- **Thứ tự dọn khi đổi nhân vật (`selectCharacterById`)**: Bắt buộc gọi `await clearChat({ clearData: true })` TRƯỚC khi `setCharacterId(undefined)`.

## 3. Bảo vệ Backup không bao giờ bị xóa nhầm (Zero-Backup-Deletion Policy)
- **Không hạ giới hạn backup trong `config.yaml`**: `config_cache_backups` và `toggleUltraLiteMode` tuyệt đối không sửa giảm `backups.common.numberOfBackups` hay `backups.chat.maxTotalBackups` (trừ khi người dùng bật tường minh `allowBackupLimitChange: true` trong API nâng cao).
- **Khóa vĩnh viễn xóa file backup (`opt_prune_backups`)**: Mục `opt_prune_backups` bị vô hiệu hóa hoàn toàn (0 lần `unlink` trong `backups/`), kể cả khi được gọi qua API.
- **Thư mục miễn nhiễm `backups/_safety_protected/safety_chat_*.jsonl`**: Mọi bản sao bảo vệ từ `guardChatSizeDrop` / `_stWriteSafetyBackupCopy` luôn được ghi vào `_safety_protected/` (ngoài tầm quét của `removeOldBackups` theo prefix `chat_`), đồng thời giữ bản `chat_safety_*.jsonl` để hiển thị trên UI Backup của SillyTavern.
- **Không khóa mù backup save lớn**: `_stBackupLargeChatAsync` dùng giãn cách mặc định `30s`, có trailing timer không bỏ sót lượt cuối, retry khi gặp lock file, và flush đồng bộ khi server tắt (`process.on('exit')`).

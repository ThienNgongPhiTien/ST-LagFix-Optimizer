## Tóm tắt thay đổi
- Mô tả ngắn lỗi vừa vá / tính năng vừa thêm.

## Kiểm tra trước khi gửi PR
- [ ] Đã chạy `npm test` (tương đương `node --test tests/*.test.mjs`) và đạt 100%.
- [ ] Đã chạy `npm run version:check` nếu có nâng phiên bản.
- [ ] Không commit `data/`, `logs/`, `graphify-out/`, `*.zip`, `*.log` hay dữ liệu cá nhân.
- [ ] Không thêm thư viện ngoài (`npm install`).
- [ ] Tuân thủ các nguyên tắc bảo vệ save trong `SAVE-SAFETY-INVARIANTS.md`.

# Hướng dẫn Đóng góp & Phát hành (Contributing Guide)

Cảm ơn bạn đã muốn cùng cải thiện **ST-LagFix Optimizer**! Để nhánh `main` luôn sạch và an toàn cho người dùng, vui lòng làm theo quy trình chuẩn GitHub dưới đây:

## 1. Quy trình nhánh (Branch & Pull Request)

1. **Fork** repo (hoặc tạo nhánh riêng nếu bạn đã được mời làm Collaborator).
2. **Không đẩy thẳng lên `main`.** Tạo nhánh mới từ `main`:
   ```bash
   git checkout -b fix/ten-sua-ngan-gon
   ```
   *(Quy ước tiền tố commit chuẩn GitHub: `feat:`, `fix:`, `docs:`, `perf:`, `refactor:`, `ci:`, `chore:`.)*
3. Sửa code gọn đúng phạm vi, không kèm file tạm (`data/`, `logs/`, `graphify-out/`, `*.zip`, `*.log`).
4. **Chạy toàn bộ unit test & kiểm tra đồng bộ phiên bản trước khi gửi PR:**
   ```bash
   npm test
   npm run version:check
   ```
   *(Hoặc `node --test tests/*.test.mjs` — không cần `npm install`.)*
5. Mở **Pull Request (PR)** vào nhánh `main`. Nhánh `main` đã bật bảo vệ: PR phải qua cả **`Tests`**, **`CodeQL`** và **được maintainer duyệt** mới gộp vào được.

## 2. Quy ước đánh số phiên bản chuẩn GitHub (SemVer)

Dự án dùng **[Semantic Versioning (`MAJOR.MINOR.PATCH`)](https://semver.org/)** lấy **`package.json`** làm nguồn gốc duy nhất *(không cần `npm install`)*:

- **`PATCH`** (`11.4.9 → 11.4.10`): Vá lỗi nhỏ, tối ưu nhẹ, không đổi cách dùng.
- **`MINOR`** (`11.4.9 → 11.5.0`): Thêm tính năng mới tương thích ngược với bản cũ.
- **`MAJOR`** (`11.4.9 → 12.0.0`): Thay đổi lớn cấu trúc hoặc cách hoạt động.

**Không sửa số phiên bản thủ công lẻ tẻ nhiều file.** Khi phát hành bản mới:

```bash
node scripts/bump-version.mjs 11.5.0
```

Lệnh này tự đồng bộ `package.json`, `extensions/ST-SpeedBoost/*`, `templates/st-v10-server-plugin.mjs`, `public/index.html`, `public/js/main.mjs`, `README.md` và `SECURITY.md`.

## 3. Quy trình phát hành bản mới (Release)

1. Chạy `node scripts/bump-version.mjs <X.Y.Z>` và cập nhật mục mới trên đầu [`CHANGELOG.md`](CHANGELOG.md).
2. Chạy `npm test` và `npm run version:check` đảm bảo đạt 100%.
3. Commit `chore(release): vX.Y.Z`, gắn tag `git tag -a vX.Y.Z -m "ST-LagFix Optimizer vX.Y.Z"`, đẩy `main` và tag lên GitHub.
4. Nén `ST-LagFix-Optimizer-vX.Y.Z.zip` rồi đăng vào **GitHub Release `vX.Y.Z`** để mã `SHA-256` giữa file gửi Discord và file trên Release khớp 100%.

## 4. Nguyên tắc bắt buộc khi sửa code

- **An toàn dữ liệu là số 1:** Tuyệt đối không xóa/bỏ qua nội dung chat, không đụng `secrets.json`, và giữ nguyên [`SAVE-SAFETY-INVARIANTS.md`](SAVE-SAFETY-INVARIANTS.md).
- **Không thêm thư viện ngoài (`npm install`):** Giữ tool gọn nhẹ chạy thẳng bằng Node.js built-in (khuyên dùng **Node.js `v26+`**).
- **Kiểm tra thuật ngữ nội bộ:** Xem nhanh [`GLOSSARY.md`](GLOSSARY.md) trước khi sửa các module lõi.
- **Không gửi file `.zip` hay dữ liệu cá nhân vào PR.**

## 5. Giấy phép đóng góp

Bằng việc gửi Pull Request vào repo này, bạn xác nhận mình có đầy đủ quyền hợp lệ đối với phần đóng góp của mình, tuân thủ giấy phép [**`PolyForm Strict 1.0.0`**](LICENSE) (xem thêm [`NOTICE`](NOTICE)), đồng thời trao cho tác giả dự án quyền sử dụng, chỉnh sửa, tích hợp và phân phối phần đóng góp đó như một phần của **ST-LagFix Optimizer** theo giấy phép hiện hành của dự án.

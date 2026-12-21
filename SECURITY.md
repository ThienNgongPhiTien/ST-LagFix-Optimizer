# Chính sách Bảo mật (Security Policy)

## ST-LagFix Optimizer làm gì — và KHÔNG làm gì?

Tool được thiết kế để người dùng **tự kiểm chứng 100%** bằng mắt thường:

- **Mã nguồn mở, đọc trực tiếp:** 100% file `.js`, `.mjs`, `.html`, `.bat`, `.sh`, `.command` không bị mã hóa rối (no obfuscation), không đóng gói thành file `.exe` kín, không cần `npm install` mù quáng từ bên thứ ba.
- **Chạy hoàn toàn nội bộ (`127.0.0.1`):** Giao diện điều khiển và Bug Hunter chỉ mở cục bộ trên máy bạn.
- **KHÔNG đụng API Key hay nội dung riêng tư:**
  - Không đọc, không sửa và không xuất file `secrets.json` (API key).
  - Không gửi nội dung chat, prompt, thẻ nhân vật hay dữ liệu người dùng ra máy chủ bên ngoài.
  - Các file log chẩn đoán (`.log`) tự động ẩn đường dẫn cá nhân, API key và token trước khi xuất.
- **Chỉ kết nối Internet khi bạn chủ động bấm:** Ví dụ khi bạn tự bấm nút cài **Bun** từ trang chính chủ `https://bun.sh` (tùy chọn).
- **Sao lưu trước khi sửa:** Mọi file gốc trước khi vá đều lưu tại `_st_optimizer_backups/` (và các mốc vĩnh viễn tại `_st_permanent_backups/`), có thể **Khôi Phục 1-Click** bất cứ lúc nào.

## Cách tự kiểm tra file `.zip` tải về có bị chỉnh sửa không (SHA-256)

Mỗi bản phát hành trên trang [**Releases**](https://github.com/ThienNgongPhiTien/ST-LagFix-Optimizer/releases) đều có sẵn mã băm **`sha256`** do GitHub tự tính.

Trên Windows (mở **PowerShell** tại thư mục chứa file `.zip`):

```powershell
Get-FileHash .\ST-LagFix-Optimizer-v11.6.1.zip -Algorithm SHA256
```

Nếu chuỗi **Hash** in ra khớp từng ký tự với mã **`sha256:`** trên trang Release của GitHub, file trên máy bạn **chính xác 100%** là bản gốc chưa bị ai chỉnh sửa.

## Báo cáo lỗi bảo mật

Nếu phát hiện lỗ hổng bảo mật, nguy cơ mất dữ liệu hoặc file giả mạo mạo danh dự án:

- Liên hệ trực tiếp tác giả **@Thiên Ngỗng Phi Tiên** (Discord ID: `761975020444319814`), hoặc mở Issue trên repo *(KHÔNG dán API key, `secrets.json`, hay nội dung chat riêng tư vào Issue công khai)*.
- Nếu đính kèm file `.log`, hãy kiểm tra sơ trước để chắc chắn không lẫn thông tin nhạy cảm cá nhân.

# ⚡ ST-LagFix Optimizer — Công Cụ Tối Ưu Toàn Diện SillyTavern

> **Tác giả:** `@Thiên Ngỗng Phi Tiên`  
> **Người đóng góp:** `@Hệ Hệ Hệ`  
> **Phiên bản hiện tại:** `v15.5.2` · **Giấy phép:** [`PolyForm Strict 1.0.0`](LICENSE) · <a href="https://github.com/ThienNgongPhiTien/ST-LagFix-Optimizer/actions/workflows/test.yml"><img src="https://github.com/ThienNgongPhiTien/ST-LagFix-Optimizer/actions/workflows/test.yml/badge.svg" alt="Tests" height="20" /></a> <a href="https://github.com/ThienNgongPhiTien/ST-LagFix-Optimizer/actions/workflows/codeql.yml"><img src="https://github.com/ThienNgongPhiTien/ST-LagFix-Optimizer/actions/workflows/codeql.yml/badge.svg" alt="CodeQL" height="20" /></a>  
> [**⬇️ Tải `.zip` mới nhất (Releases)**](https://github.com/ThienNgongPhiTien/ST-LagFix-Optimizer/releases/latest) · [**📜 Lịch sử cập nhật (`CHANGELOG.md`)**](CHANGELOG.md) · [**🛡️ Bảo mật (`SECURITY.md`)**](SECURITY.md) · [**🤝 Đóng góp (`CONTRIBUTING.md`)**](CONTRIBUTING.md)

> [!CAUTION]
> **ĐỌC KỸ TRƯỚC KHI TẢI — ĐÂY LÀ CÔNG CỤ CHẠY ĐỘC LẬP, KHÔNG PHẢI EXTENSION SILLYTAVERN!**
>
> - **BẮT BUỘC** tải file **`.zip`** ở mục [**Releases**](https://github.com/ThienNgongPhiTien/ST-LagFix-Optimizer/releases/latest) rồi giải nén vào một **thư mục RIÊNG** trên máy (chạy `Chay-ST-Optimizer.bat` / `Chay-ST-Optimizer.sh`).
> - **KHÔNG giải nén đè** vào bên trong thư mục **SillyTavern**!
> - **KHÔNG dán link GitHub này vào mục cài Extension của SillyTavern** *(cài kiểu đó sẽ không chạy được hoặc gây lỗi!)*.

Công cụ giúp tự động phân tích cấu hình máy (**CPU, RAM, GPU, SSD/HDD**) và tối ưu toàn diện **SillyTavern** — **0 cần cài thêm thư viện (`npm install`)**, tự sao lưu 100% file gốc, có **Khôi Phục 1-Click**, và **tuyệt đối không đụng API Key (`secrets.json`) hay nội dung chat**.

> [!TIP]
> **Bản mới nhất** luôn nằm ở mục [**Releases trên GitHub**](https://github.com/ThienNgongPhiTien/ST-LagFix-Optimizer/releases/latest) hoặc bài **GHIM** trên Discord.  
> Để xem chi tiết thay đổi qua từng phiên bản, xem riêng tại [**`CHANGELOG.md`**](CHANGELOG.md).

---

> [!IMPORTANT]
> **【𝕯𝖎𝖘𝖈𝖑𝖆𝖎𝖒𝖊𝖗】**
>
> - **Tự chịu trách nhiệm:** Bằng việc sử dụng công cụ và làm theo hướng dẫn này, bạn mặc định xác nhận đã đọc, hiểu các thông tin, lưu ý và tự chịu trách nhiệm đối với những thao tác do mình thực hiện. Ngỗng cùng các thành viên tham gia đóng góp không chịu trách nhiệm đối với thiệt hại, tổn thất hoặc sự cố phát sinh từ việc sử dụng sai hướng dẫn, cấu hình không phù hợp hoặc các yếu tố nằm ngoài phạm vi kiểm soát.
> - **Bản quyền & phi thương mại ([`PolyForm Strict 1.0.0`](LICENSE)):** Nội dung hướng dẫn, tài liệu biên soạn, hình ảnh minh họa và mã nguồn trong dự án là thành quả của Ngỗng cùng các thành viên đóng góp. Bạn được phép **sử dụng cho mục đích cá nhân, phi thương mại** (học tập, nghiên cứu, thử nghiệm, giải trí cá nhân); **nghiêm cấm mọi mục đích thương mại**, và **không được sao chép mã nguồn, chỉnh sửa, tạo bản phái sinh hay phân phối lại** nếu chưa có sự đồng ý trước bằng văn bản từ tác giả (xem chi tiết tại [`LICENSE`](LICENSE) và [`NOTICE`](NOTICE)).
> - **Không liên kết chính thức:** **ST-LagFix Optimizer** là công cụ cộng đồng độc lập, **không phải sản phẩm chính thức** và **không liên kết** với đội ngũ phát triển SillyTavern.
> - **Quyền sở hữu bên thứ ba:** Mọi tên dự án, runtime và extension được nhắc tới (`SillyTavern`, `Node.js`, `Bun`, `TavernHelper`, `st-chatu8`, `Minh Nguyệt Thu Thanh`...) **đều thuộc quyền sở hữu của các tác giả và nhóm phát triển tương ứng** *(không thuộc quyền sở hữu của dự án này)*. Repo này **chỉ tương tác cục bộ trên máy người dùng**, không mạo danh và không phân phối lại mã nguồn của các bên đó.
> - **Hỗ trợ:** Nếu gặp thắc mắc, lỗi kỹ thuật hoặc vấn đề phát sinh trong quá trình cài đặt và sử dụng, vui lòng liên hệ trực tiếp **@Thiên Ngỗng Phi Tiên** (Discord ID: `761975020444319814`) — người đại diện tiếp nhận câu hỏi và phối hợp cùng các thành viên đóng góp để hỗ trợ giải quyết.
> - **Phạm vi hỗ trợ:** Chỉ áp dụng đối với nội dung hướng dẫn gốc và những cấu hình được trình bày trong repo. Các lỗi phát sinh từ việc tự ý chỉnh sửa, sử dụng extension bên thứ ba, cài đặt không tương thích hoặc áp dụng phương pháp ngoài phạm vi hướng dẫn sẽ không thuộc trách nhiệm hỗ trợ của nhóm đóng góp.

---

> [!WARNING]
> **LƯU Ý TRƯỚC KHI CÀI:**
> - **Cập nhật tất cả các Extension** trên SillyTavern trước khi tải và chạy **ST-LagFix Optimizer**.
> - **Yêu cầu Node.js `>= 26.0.0`** (khuyến nghị **`>= 26.15.1`** để vá `CVE-2026-143945`) tại [nodejs.org](https://nodejs.org) — khi chạy **Node.js v26**, **`Start-Fast-Node.bat` nhanh hơn cả Bun** và tương thích 100% mọi extension/plugin *(trên Android Termux: chạy `pkg upgrade nodejs-lts`; nếu cần giữ Node 22/24 cũ hãy ở lại `v13.1.1`)*.

---

## 1. Cách cài & chạy lần đầu

### 💻 Trên Windows (PC / Laptop)

1. Giải nén thư mục **`ST-LagFix-Optimizer`** ra một thư mục riêng trên máy.  
   > [!CAUTION]
   > **KHÔNG GIẢI NÉN ĐÈ VÀO THƯ MỤC SILLY TAVERN!**
2. **Đóng SillyTavern trước** (nếu đang mở).
3. Bấm đúp file **`Chay-ST-Optimizer.bat`** → trình duyệt sẽ tự mở giao diện tiếng Việt (bố cục gọn ưu tiên luồng chính ở màn hình đầu, các nhóm công cụ phụ thu gọn trong `<details>`, chuẩn tương phản WCAG AA, hỗ trợ điều hướng bàn phím & `<dialog>` gốc, tách CSS ngoài `public/css/optimizer.css` và dùng bộ icon SVG tối giản).
4. Chọn thư mục **SillyTavern** → bấm **Quét Chẩn Đoán** → bấm **Áp Dụng Tối Ưu**.

*(Nếu dùng macOS: chạy `Chay-ST-Optimizer.command` hoặc `bash Chay-ST-Optimizer.sh`.)*

---

### 📱 Trên Android (Termux)

1. Tải **`ST-LagFix-Optimizer.zip`** về máy, mở **Termux** và giải nén vào bộ nhớ gốc *(chỉ cần chạy 1 lần)*:
   ```bash
   termux-setup-storage
   pkg install unzip -y
   unzip /sdcard/Download/ST-LagFix-Optimizer*.zip -d ~/
   ```
   *(Nếu bạn đã tự giải nén sẵn vào `~/ST-LagFix-Optimizer` thì bỏ qua bước này.)*

2. **Tắt SillyTavern** nếu đang chạy (`Ctrl + C`), rồi chạy tool tối ưu:
   ```bash
   cd ~/ST-LagFix-Optimizer
   bash Chay-ST-Optimizer.sh
   ```

3. Mở Chrome / Edge vào địa chỉ **`http://127.0.0.1:8787`**:
   - Chạm **Chọn Thư Mục...** → chọn thư mục **SillyTavern**.
   - Bấm **Quét Chẩn Đoán** → **Áp Dụng Tối Ưu**.
   - Xong thì bấm **⏻ Tắt Tool** *(hoặc `Ctrl + C` trong Termux)*.

4. **BẮT BUỘC** mở lại SillyTavern bằng **`bash start-fast.sh`** *(KHÔNG dùng `./start.sh` cũ)*:
   ```bash
   cd ~/SillyTavern
   bash start-fast.sh
   ```

5. Tải lại trang SillyTavern trên trình duyệt → vào **Extensions → ⚡ ST-SpeedBoost** để chỉnh **Trần RAM**, kéo riêng **5 kho cache**, hoặc bấm **📊 Quét kho → ⚡ Chia vừa khít 100% từng kho**.

> [!TIP]
> **Mẹo Android 12–15:** Vào **Cài đặt → Ứng dụng → Termux → Pin → Không hạn chế (`Unrestricted`)** để Android không tự tắt server khi khóa màn hình hoặc chuyển app. Luôn đặt SillyTavern ở `~/SillyTavern` *(tránh `/sdcard/`)*.

**🎬 Video hướng dẫn cài cho Android** *(kênh **Chim cút** — có chỗ nào chưa hiểu cứ ném lên AI cho nó chỉ từng bước)*:
- YouTube Shorts: https://youtube.com/shorts/n8tRDzUrvjs?feature=share
- Video đầy đủ: [Hướng dẫn cài ST-LagFix trên Android](https://www.youtube.com/watch?v=n8tRDzUrvjs)

---

### 📱 Chơi qua Wi-Fi LAN / USB Tethering + Mã QR (iPhone / iPad / Android)

> [!TIP]
> **Không cần cài thêm app hay nhớ địa chỉ IP:** PC chạy SillyTavern gánh toàn bộ phần nặng; **iPhone / iPad / Android** cùng Wi-Fi nhà (hoặc cắm **USB Tethering**) chỉ cần quét mã QR để chơi mượt mà không chạm vào cấu hình PC — **chiều ngược lại**, máy **Android (Termux 11+)** cũng có thể làm máy chủ phát Wi-Fi LAN + mã QR cho PC hoặc máy khác truy cập.

1. **Thiết lập 1 lần trong ST-LagFix Optimizer trên PC (hoặc Termux):**
   - Sau khi bấm **Áp Dụng Tối Ưu**, mở mục **Chơi Trên Điện Thoại (LAN + Mã QR)** ở màn hình Optimizer.
   - Chọn đúng card mạng **Wi-Fi / Ethernet / USB Tethering** đang dùng *(tool tự ưu tiên Wi-Fi/Ethernet chính, đẩy card ảo/VPN xuống cuối và không để `Windows Mobile Hotspot` cướp IP chính)* rồi bấm **Bật LAN Gia Đình (/24)** *(giữ `whitelistMode: true` chỉ mở cho dải mạng nhà, tự sao lưu trước khi sửa; trên Android 11+ Termux nếu hệ thống ẩn card mạng, tool tự dò IPv4 dự phòng hoặc cho phép nhập tay IP để tạo mã QR và chặn bật nhầm `whitelist` rỗng)*.
   - Trên Windows, bấm **Mở cổng Firewall (Private LAN)** để cho phép thiết bị trong cùng Wi-Fi nhà kết nối vào cổng SillyTavern *(chỉ mở trên hồ sơ `Private` + `LocalSubnet`, có cảnh báo nếu card `USB Tethering` / `Hotspot` đang ở `Public`)*.
   - Quét trực tiếp **mã QR** hiện trên màn hình bằng camera điện thoại để mở SillyTavern *(nếu Chrome Android nhắc "HTTPS-First", chọn **Tiếp tục tới trang web (HTTP)**)*.
2. **Các lần chơi sau — Quét QR ngay trong SillyTavern:**
   - Mở SillyTavern trên máy chủ (`Start-Fast-Node.bat` trên PC hoặc `start-fast.sh` trên Termux) → vào **Extensions → ⚡ ST-SpeedBoost** → bấm **📱 Hiện mã QR cho Điện thoại (LAN)** *(nút này chỉ hiện trên localhost máy chủ, tự cập nhật IP LAN mới nhất mỗi khi mở, cảnh báo ngay nếu `config.yaml` thiếu dải `/24` và hiển thị đúng hướng dẫn theo hệ điều hành máy chủ)*.
3. **Chế độ Thin-Client 2 cấp & Hỗ trợ toàn diện Android LAN (`v14.3.0`, 100% `localStorage` riêng từng thiết bị):**
   - **Tự động theo thiết bị & trình duyệt:** Thiết bị **iOS** và **Android `4–8 GB`** (Chrome, Edge, Samsung Internet, tablet Android) vào qua Wi-Fi LAN tự bật nấc **`Standard`**; thiết bị iOS màn hình gọn, Android **`RAM <= 3 GB`** hoặc **Firefox Android / WebView** thiếu `navigator.deviceMemory` màn hình gọn tự bật nấc **`Ultra`** *(trần `1` `<iframe>` sống trong `#chat`, dựng tối đa `10` tầng ban đầu, nén ảnh `/img-proxy` ở `w=640`, giới hạn cache regex `<= 800`, giảm hiệu ứng GPU và giữ nhịp gom Observer mượt khi chạm vuốt)*; có thể đổi tay giữa `Tự động` / `Standard` / `Ultra` / `Tắt` trong **⚡ ST-SpeedBoost** mà **tuyệt đối không làm thay đổi cấu hình trên PC**.
   - **Bảo vệ bàn phím ảo, tự cứu nháp & truyền tải LAN:** Tự bảo vệ khung nhập khi mở bàn phím ảo di động và lưu nháp `#send_textarea` + vị trí cuộn qua `pagehide` trên mọi thiết bị di động *(kể cả Android chạy cục bộ trên Termux `127.0.0.1`)*; bổ sung nén **`gzip`** dự phòng cho luồng chat NDJSON và cache/nén `.wasm` trên HTTP LAN cho trình duyệt Android đời cũ.
   - **Bộ lọc Extension cục bộ theo thiết bị:** Mặc định tắt lúc mới vào (**giữ đủ 100% extension & script thứ 3 tương tác bình thường**); trong **⚡ ST-SpeedBoost** có nút 1 chạm **📱 Bật Chế Độ Siêu Gọn Điện Thoại** và danh sách tích chọn từng extension bên thứ 3 *(chỉ bỏ qua khi người dùng chủ động bật, tự động giữ nguyên 100% extension tích hợp sẵn, nhóm lõi, `generate_interceptor` & phụ thuộc, `0` tác động tới `settings.json` PC)* cùng công tắc **Thu gọn nút nổi ngoài khi đọc** và cache tĩnh HTTP LAN `300s` + bộ đệm nén `2–16 MB` & WebP thumbnail giảm bão tải lại trên Wi-Fi.

### 🎛️ Trung Tâm Điều Khiển ST-LagFix & Bộ Gom Nút Nổi (`v14.4.0`)

- **Ngăn thu gọn 3 nút nhanh + Trung Tâm Điều Khiển 6 Tab:** Mở **Extensions → ⚡ ST-SpeedBoost** giờ chỉ hiện tóm tắt trạng thái, điểm sức khỏe gần nhất *(lưu cache 24 giờ)* và 3 công tắc hay dùng nhất (**Bộ Gom Nút Nổi**, **Chế Độ Siêu Nhẹ Di Động / LAN**, **Đứng Chữ Khi Streaming**); bấm **Mở Trung Tâm Điều Khiển ST-LagFix** để mở bảng 6 Tab (*Tổng Quan, Nút Nổi, Di Động & LAN, Mượt & Hiển Thị, RAM & Cache, Nâng Cao & Log*) theo chuẩn modal trên PC / full-sheet trên di động (`100%` cục bộ, không quét nặng khi chỉ mở ngăn Extensions).
- **Bộ Gom Nút Nổi Tiện Ích (`Hardened Zero-Reparenting v2`):** Mặc định **TẮT** *(trên di động tự gợi ý 1 chạm khi có `>= 3` nút nổi che khung chat)*; gom gọn nút nổi và pill bên thứ 3 vào **Tay Cầm Mép** *(di động)* hoặc **Nút Tròn FAB** *(PC)* mà **không nhân bản hay di chuyển node DOM gốc**, giữ nguyên 100% sự kiện click, tự nhả khi widget bung popup tại chỗ và hỗ trợ **Danh sách loại trừ** chọn nhanh hoặc nhập tay `#id`/`.class`/từ khóa *(lưu 100% trong `localStorage`, `0` ghi `settings.json`)*.

### 📱 Chơi ST Gốc Trên Điện Thoại Qua Wi-Fi LAN (Siêu Tối Ưu iOS & Android)

- **🌐 Giao Diện SillyTavern Gốc `100%` — Dàn Tải Mượt, Giữ Đủ 100% Extension & Script Trên iOS & Android (`v15.3.0`):** Mở trực tiếp `http://<lan-ip>:8000` trên điện thoại để dùng **giống hệt 100% giao diện ST gốc** (đủ 9 thanh công cụ, cài đặt, World Info, Persona và mọi bảng thẻ nhân vật) mà vẫn giữ nguyên toàn bộ extension & script bên thứ 3 hoạt động bình thường (`0` ảnh hưởng PC):
  - **Dàn tải mượt không chặn bỏ:** Mặc định **giữ đủ 100% extension & script thứ 3** — nạp ưu tiên lõi trước rồi dàn nhịp nền extension UI, dàn tải `TH-script--*` từ `1 KB` theo thứ tự ưu tiên (lõi MVU/Zod → script của thẻ → script toàn cục nhẹ trước nặng sau) kèm khoảng nghỉ frame trên di động. Các nút chặn **`Auto Mobile Slim`** và **Chặn tạm script toàn cục `>= 150 KB`** vẫn có sẵn trong **Tab 3** dạng tùy chọn tự bật cho máy RAM rất thấp.
  - **Tối ưu CPU, ảnh & bộ đệm LAN cho cả Android lẫn iPhone:** Hạ mẫu quét màu `Vibrant` xuống `32×32` dùng canvas chung chống taint, hoãn `primeSettingsBaseline` ra sau lúc mở trang, tối ưu bộ quét `floating-dock.js`, gắn `loading="lazy" decoding="async"` cho avatar Persona/inline, cache tĩnh LAN `300s` + bộ đệm nén `2–16 MB` (`zstd`/`gzip` không ghim buffer thô) và chuyển WebP trong RAM cho `/thumbnail` qua LAN.
  - **Rút gọn truyền tải LAN không mất dữ liệu (`Lossless Wire-Dehydration`):** cắt tạm siêu dữ liệu phình nặng của extension đã tắt & trường nặng ở tầng chat cũ hơn `15` tầng mới nhất khi gửi sang điện thoại, **tự hoàn nguyên 100% theo SHA-256 trên PC khi lưu** (chặn lưu HTTP `409` nếu sai lệch).
  - **Tự bật Bộ Gom Nút Nổi (Tay Cầm Mép Phải)** & hạ mức dựng ban đầu xuống `6`/`4` tin trên Mobile LAN.
- **📲 Nút 📱 Mã QR Điện Thoại 1 Chạm & LagLog Giữ Log Qua F5:** Nằm ngay trong hộp thu gọn `ST-SpeedBoost` trên PC (`localhost`) — quét 1 chạm mở thẳng SillyTavern gốc qua Wi-Fi LAN (`http://<lan-ip>:<port>`) trên cả iPhone và Android (hỗ trợ chọn card mạng LAN, sao chép link & cảnh báo cấu hình `listen`/`whitelist`); LagLog tự giữ log qua F5 (`<= 220 KB` / 24 giờ).

---

## 2. Mỗi khi chơi cần mở file nào? (RẤT QUAN TRỌNG!)

### Trên Windows
**BẮT BUỘC** mở SillyTavern bằng 1 trong 2 file mới nằm trong thư mục gốc **SillyTavern**:

| File mở | Mô tả |
| :--- | :--- |
| **`Start-Fast-Node.bat`** *(khuyên dùng mặc định)* | **Nhanh nhất khi dùng Node.js `v26+` (nhanh hơn cả Bun)** và tương thích **100%** mọi plugin / extension |
| **`Start-Bun.bat`** *(tùy chọn phụ)* | Dùng chung 100% dữ liệu chat/card/preset với Node — dành cho máy muốn thử thêm hoặc chưa nâng cấp lên Node.js v26 |

> [!IMPORTANT]
> **KHÔNG dùng file `Start.bat` cũ hay shortcut cũ** (dùng file cũ sẽ mất chế độ `NODE_ENV=production` và đa luồng `UV_THREADPOOL_SIZE` tự tối ưu theo CPU).

### Trên Android (Termux)
Luôn chạy lệnh sau trong thư mục **SillyTavern** *(có sẵn `termux-wake-lock` + trần RAM V8 chống Android tắt ngầm)*:
```bash
cd ~/SillyTavern
bash start-fast.sh
```

> Sau lần tối ưu đầu tiên, nhớ bấm **`Ctrl + F5`** trên trình duyệt để nạp sạch cache cũ.

---

## 3. Cần làm gì mỗi khi có cập nhật mới?

### Khi có bản cập nhật mới của ST-LagFix Optimizer
**Không cần khôi phục backup hay gỡ gì cả!**
1. Đóng SillyTavern.
2. Giải nén bản tool mới ra thư mục riêng.
3. Chạy **`Chay-ST-Optimizer.bat`** *(hoặc `bash Chay-ST-Optimizer.sh` trên Android)* → **Quét Chẩn Đoán** → **Áp Dụng Tối Ưu** — tool tự nhận các mục mới / bản vá mới và nâng cấp gọn gàng.
4. Mở lại SillyTavern bằng `Start-Fast-Node.bat` *(hoặc `start-fast.sh`)* → bấm **`Ctrl + F5`**.

### Khi bạn cập nhật SillyTavern (KHUYÊN DÙNG từ `v11.9.0+`)
> [!TIP]
> **Không nên dùng `UpdateAndStart.bat` gốc** vì nó chạy `git pull --rebase --autostash` dễ tạo lỗi xung đột `<<<<<<< Updated upstream` trên các file lõi đã tối ưu!

- **Cách dễ nhất (1-Click):** Mở **ST-LagFix Optimizer** → Quét thư mục ST → bấm **Cập nhật ST An Toàn** *(hoặc chạy trực tiếp file **`Update-ST-Safe.bat`** trên Windows / **`bash update-st-safe.sh`** trên Android/macOS nằm ngay trong thư mục gốc SillyTavern)*. Tool dùng `git pull --ff-only`, **chỉ chạm file lõi ST**, giữ nguyên 100% `data/`, `config.yaml` và extension bên thứ ba, rồi tự áp lại bản vá tối ưu.
- **Nếu lỡ cập nhật bằng `UpdateAndStart.bat` bị lỗi `Unexpected token '<<'`:** Mở **ST-LagFix Optimizer** → tool sẽ tự phát hiện file xung đột và hiện khung **Khôi Phục 1-Click** (hoặc tự trả file lõi sạch khi bấm Áp Dụng Tối Ưu).
- **Cách thủ công (`git pull` / Launcher):** Nếu `git pull` báo xung đột, bấm **Khôi Phục Backup** trước khi update ST; update xong chạy lại tool → **Quét Chẩn Đoán** → **Áp Dụng Tối Ưu** *(tool tự kiểm tra cú pháp và bỏ qua an toàn nếu đoạn code nào ST đã đổi)*.

---

## 4. Những điều cần lưu ý

- **Luôn tắt hẳn cửa sổ SillyTavern** trước khi bấm **Áp Dụng Tối Ưu** *(tránh ST đang chạy ghi đè ngược lại `settings.json`)*.
- **Tự động sao lưu & Khôi phục 1-Click:**
  - File gốc của từng lần vá được lưu tại **`_st_optimizer_backups/`** trong thư mục SillyTavern.
  - Các mốc sao lưu vĩnh viễn nằm tại **`_st_permanent_backups/`** *(mặc định bật, không bao giờ tự xóa trừ khi bạn chủ động xóa)*.
  - Gặp bất kỳ vấn đề gì chỉ cần mở tool → bấm **↩️ Khôi Phục Backup** là quay về nguyên trạng ban đầu.
- **Nếu máy gặp thẻ cực nặng hoặc vẫn bị đứng:**
  - Vào mục **Extensions → ⚡ ST-SpeedBoost (Tối Ưu Mượt)**, thử tick bật **Dựng lười `<iframe>` ngoài màn hình** *(hoặc **Chế độ Lite GPU** nếu dùng laptop yếu / điện thoại)*.
  - Nếu cần hỗ trợ chẩn đoán chính xác: gửi kèm **2 file `.log`** theo hướng dẫn ở mục 5 bên dưới lên thread để hỗ trợ nhanh nhất!

---

## 5. Gặp lỗi hoặc vẫn bị đơ? Cách xuất Log gửi tác giả

Nếu gặp lỗi khi chạy tool, khác phiên bản ST, hoặc mở thẻ nào đó vẫn bị đơ/giật, hãy xuất file `.log` gửi cho tác giả *(kèm mô tả ngắn bạn đang làm gì / mở thẻ nào)* để kiểm tra và vá chính xác!

> [!NOTE]
> **Bảo mật 100%:** Cả 2 loại file log đều **KHÔNG lưu API Key (`secrets.json`), nội dung chat hay prompt** — chỉ lưu cấu hình phần cứng, GPU trình duyệt, API chậm và hàm JS gây đứng.

### Loại 1: Log của Tool tối ưu (`ST-LagFix-Log-*.log`)
*Gửi khi tool báo lỗi / quét không khớp phiên bản ST.*
- **Cách 1 (trong giao diện tool):** Bấm nút **📄 Nhật Ký Log** ở góc phải trên *(hoặc nút **⬇️ Tải file Log** ngay dưới khung kết quả sau khi chạy xong)* → bấm **⬇️ Tải file `.log`**.
- **Cách 2 (lấy trực tiếp trên máy):** Mở thư mục **`ST-LagFix-Optimizer\logs\`** *(nằm ngay cạnh file `Chay-ST-Optimizer.bat`)* và gửi file `.log` mới nhất.

### Loại 2: Log đo đơ / lag trực tiếp trong SillyTavern (`ST-LiveLag-Report-*.log`)
*Gửi khi chơi / mở thẻ vẫn bị đơ hoặc giật.*
1. Mở **ST-LagFix Optimizer** → **Quét thư mục ST** → nếu dùng bản cũ thì cài **📡 Bộ Ghi Log Lag Trực Tiếp (`ST-LagProfiler`)** *(từ các bản mới, bộ ghi LagLog đã được **tích hợp sẵn** trong `ST-SpeedBoost & LagLog`)*.
2. Mở lại SillyTavern *(bằng `Start-Fast-Node.bat` / `Start-Bun.bat`)*, bấm **`Ctrl + F5`** rồi thao tác đúng chỗ bị lag/đơ *(bộ ghi chạy ngầm hoàn toàn, tự ẩn khi mượt)*.
3. Xuất file log bằng **1 trong 2 cách**:
   - **Ngay khi vừa bị đơ ≥ 500 ms:** Bấm vào thông báo nhỏ **📊 LagLog** vừa hiện ở góc phải dưới *(tự ẩn sau 90 giây)* → bấm **⬇️ Tải Log Lag (`.log`)**.
   - **Bất cứ lúc nào *(kể cả khi thông báo đã ẩn)*:** Vào mục **Extensions** trong SillyTavern → mở thanh **⚡ ST-SpeedBoost (Tối Ưu Mượt)** → bấm **⬇️ Tải Log (`.log`)** *(hoặc **📊 Xem chi tiết LagLog**)*.
4. Gửi file `.log` đó cho tác giả **`@Thiên Ngỗng Phi Tiên`**. *(Đo xong có thể tắt hoặc gỡ bộ ghi bất cứ lúc nào.)*

---

## 6. Tài liệu khác trong repo

- [**`CHANGELOG.md`**](CHANGELOG.md) — Lịch sử chi tiết toàn bộ các bản cập nhật.
- [**`LICENSE`**](LICENSE) — Giấy phép sử dụng **PolyForm Strict License 1.0.0** (`https://polyformproject.org/licenses/strict/1.0.0`).
- [**`NOTICE`**](NOTICE) — Thông báo bản quyền & yêu cầu xin phép tác giả bằng văn bản trước khi sao chép, chỉnh sửa, tạo bản phái sinh hoặc tái phân phối.
- [**`SECURITY.md`**](SECURITY.md) — Cam kết bảo mật, quyền riêng tư & cách tự kiểm tra mã `SHA-256`.
- [**`CONTRIBUTING.md`**](CONTRIBUTING.md) — Hướng dẫn chia branch & gửi Pull Request cho cộng tác viên.
- [**`SAVE-SAFETY-INVARIANTS.md`**](SAVE-SAFETY-INVARIANTS.md) — Các nguyên tắc bảo vệ file save chat & chống mất dữ liệu.
- [**`GLOSSARY.md`**](GLOSSARY.md) — Thuật ngữ kiến trúc nội bộ dành cho người đóng góp code.
- [**`docs/UI_OPTIMIZATION.md`**](docs/UI_OPTIMIZATION.md) — Kế hoạch & checklist chuẩn hóa UI/UX, Accessibility cho Web UI Optimizer.
- [**`docs/UPDATE_OPTIMIZATION_1.20.1.md`**](docs/UPDATE_OPTIMIZATION_1.20.1.md) — Lộ trình tối ưu ưu tiên cho SillyTavern `1.20.1+` (`release`).
- [**`docs/V14.1_LAN_IOS_DESIGN.md`**](docs/V14.1_LAN_IOS_DESIGN.md) — Thiết kế kết nối Wi-Fi LAN + mã QR & chế độ `iOS WebKit Thin-Client` chống tràn RAM Safari.
- [**`docs/V14.2_LOW_RAM_MOBILE_DESIGN.md`**](docs/V14.2_LOW_RAM_MOBILE_DESIGN.md) — Thiết kế chế độ siêu nhẹ cho máy di động RAM thấp (2–3 GB), bộ lọc extension cục bộ & tăng tốc tải lại HTTP LAN.
- [**`docs/V14.3_ANDROID_LAN_DESIGN.md`**](docs/V14.3_ANDROID_LAN_DESIGN.md) — Thiết kế hỗ trợ toàn diện Wi-Fi LAN cho Android (máy khách nhiều trình duyệt & máy chủ Termux 11+).
- [**`docs/V14.4_CONTROL_CENTER_DOCK_DESIGN.md`**](docs/V14.4_CONTROL_CENTER_DOCK_DESIGN.md) — Thiết kế Bộ Gom Nút Nổi Tiện Ích (`Hardened Zero-Reparenting v2`) & Trung Tâm Điều Khiển ST-LagFix 6 Tab.
- **Công cụ kiểm tra tự động (Bug Hunter):** Chạy **`Chay-San-Bug.bat`** *(hoặc `bash Chay-San-Bug.sh`)* để test trên bản sao dữ liệu cách ly (`--dataRoot`), không đụng dữ liệu gốc.

---

Copyright Thiên Ngỗng Phi Tiên (https://github.com/ThienNgongPhiTien/ST-LagFix-Optimizer) — PolyForm Strict License 1.0.0

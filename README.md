# Nhok Jin Shop — Website Bán Hàng Điện Tử & Gia Dụng

Website thương mại điện tử **Nhok Jin Shop** chuyên cung cấp thiết bị điện tử, phụ kiện sạc nhanh công nghệ GaN và đồ gia dụng thông minh chính hãng. Thiết kế 2 tông màu nền **Xám Đậm (`#181A1F`)** và **Xám Trắng (`#F1F2F5`)** đồng bộ với bộ nhận diện logo NJ Shop, kết hợp màu nhấn khuyến mãi trẻ trung.

---

## Tính năng nổi bật

### 1. Cổng Xác Minh Bảo Mật (Chống Bot)
- Trước khi vào trang bán hàng hoặc gọi API dữ liệu, khách truy cập đi qua cổng xác minh tại `/verify` (**Xác minh không phải là bot** bằng thanh trượt bảo mật hoặc phép tính xác minh).
- Xác minh hoàn toàn phía máy chủ bằng cookie ký HMAC (`HttpOnly`), kiểm tra hành vi kéo, honeypot và giới hạn tần suất (không cần API key bên thứ 3).
- Đường dẫn `/api/health` luôn mở để Render kiểm tra trạng thái dịch vụ.

### 2. Giao diện Mua sắm (Storefront `/`) & App Di Động PWA
- **Kho hàng sạch 100% của riêng bạn**: Không còn sản phẩm mẫu hay đơn hàng mẫu tự động nạp lại; trang chủ chỉ hiển thị đúng các sản phẩm bạn đăng bán trong Admin (kèm khu vực Flash Sale tự động hiện khi bạn đánh dấu sản phẩm Flash Sale).
- **Danh mục & Bộ lọc thông minh**: Lọc theo 5 danh mục (*Âm thanh & Tai nghe*, *Phụ kiện & Sạc nhanh*, *Gia dụng nhà bếp*, *Chăm sóc nhà cửa*, *Thiết bị thông minh*), tìm kiếm tức thì theo tên/SKU, sắp xếp theo giá/khuyến mãi/bán chạy.
- **Chi tiết sản phẩm**: Modal hiển thị thông số kỹ thuật, chính sách bảo hành, tồn kho thực tế và nút **Mua ngay COD**.
- **Giỏ hàng & Thanh toán COD**: Lưu giỏ hàng trên `localStorage`, thanh tiến trình Freeship từ `500.000₫`, áp dụng mã giảm giá (`NHOKJIN10`, `GIAM50K`, `FREESHIP`), tính toán giá & kiểm tra tồn kho an toàn phía server, tự động sinh mã đơn `NJ-YYYYMMDD-XXXX`.
- **Tra cứu đơn hàng**: Tra cứu theo mã đơn hàng hoặc số điện thoại với thanh trạng thái 4 bước trực quan (`Chờ xác nhận` → `Đã xác nhận` → `Đang giao hàng` → `Đã giao thành công`).

### 3. Trang Quản trị Riêng Tư (Private Admin Portal & App NJ Admin)
- **Ẩn hoàn toàn khỏi giao diện công khai**: Không hiển thị nút Quản trị / Admin ngoài trang chủ; các đường dẫn công khai như `/admin`, `/admin.html` trả về `404`.
- **Đường dẫn riêng cấu hình qua biến môi trường `ADMIN_PATH`**: Mặc định `/nj-portal-quan-tri`, khuyến nghị đặt lại đường dẫn bí mật riêng trên Render Dashboard → **Environment**.
- **Lưu trữ bền vững trên Turso Cloud + Ảnh lưu trong DB (`media_assets`)**: Tự động kết nối **Turso Cloud SQLite** khi cấu hình `TURSO_DATABASE_URL` + `TURSO_AUTH_TOKEN`; ảnh sản phẩm tải lên được nén gọn và lưu trực tiếp trong bảng `media_assets` (phục vụ tại `/uploads/:id`), không bị mất khi Render Free khởi động lại.
- **Thống kê doanh thu & Quản lý toàn diện**: Thẻ KPI, **biểu đồ cột SVG theo ngày**, cảnh báo tồn kho, chỉ báo trạng thái lưu trữ (`☁️ Turso Cloud` / `💾 SQLite cục bộ`), thêm/sửa/xóa sản phẩm (hỗ trợ chụp ảnh điện thoại), xử lý đơn COD, tự động hoàn kho khi hủy đơn và đổi mật khẩu.

---

## Công nghệ sử dụng

- **Runtime**: Node.js **22** (`node:sqlite` cục bộ + `@libsql/client/web` cho Turso Cloud SQLite).
- **Backend**: Express `^4.21.2`, Multer `^2.0.2`.
- **Cơ sở dữ liệu**: SQLite3 / Turso libSQL (8 bảng bao gồm `media_assets`, tự động khởi tạo schema, 5 danh mục, 3 voucher và tài khoản Admin khi chạy lần đầu).
- **Frontend**: HTML5, Vanilla CSS (2-tone design system), Vanilla ES Modules JS + Dual PWA (`manifest-shop.json` & manifest động cho Admin).

---

## Hướng dẫn chạy & kiểm thử tại máy (Local)

Yêu cầu: **Node.js >= 22.13.0**

```bash
# 1. Cài đặt dependencies
npm install

# 2. Chạy server (mặc định http://localhost:3000)
npm start

# 3. Chạy bộ test tự động (Bot Guard + DB + Media Upload + API + PWA)
npm test
```

---

## Triển khai miễn phí & lưu dữ liệu vĩnh viễn trên Render + Turso (2 phút)

1. Tạo database miễn phí tại [Turso](https://turso.tech/) → lấy **`TURSO_DATABASE_URL`** (dạng `libsql://...`) và **`TURSO_AUTH_TOKEN`** (chọn thời hạn *Never*).
2. Vào **Render Dashboard** → chọn service **`nhok-jin-shop`** → **Environment** → thêm:
   - `TURSO_DATABASE_URL`: dán URL từ Turso
   - `TURSO_AUTH_TOKEN`: dán Token từ Turso
   - `ADMIN_PATH`: đường dẫn quản trị bí mật của riêng bạn (VD: `/quan-ly-jin-8899`)
   - `ADMIN_DEFAULT_PASSWORD`: mật khẩu quản trị khởi tạo của bạn
3. Bấm **Save, rebuild, and deploy** → vào trang Admin kiểm tra góc dưới hoặc thanh công cụ thống kê hiện huy hiệu xanh **`☁️ Turso Cloud · Lưu vĩnh viễn`**.

---

## Cài đặt 2 App trên Điện thoại (PWA)

1. **App Nhok Jin Shop (cho khách hàng):** Mở trang chủ web → bấm **📲 Cài App** trên đầu trang (Android Chrome bấm *Cài đặt*; iPhone Safari bấm *Chia sẻ ⬆️* → *Thêm vào MH chính*).
2. **App NJ Admin (dành riêng cho chủ shop):** Mở đúng đường dẫn bí mật `ADMIN_PATH` của bạn → bấm **📲 Cài App Admin** → cài tương tự để có biểu tượng **NJ SHOP · ADMIN** riêng ngoài màn hình chính.

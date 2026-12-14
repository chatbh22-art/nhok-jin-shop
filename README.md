# Nhok Jin Shop — Website Bán Hàng Điện Tử & Gia Dụng

Website thương mại điện tử **Nhok Jin Shop** chuyên cung cấp thiết bị điện tử, phụ kiện sạc nhanh công nghệ GaN và đồ gia dụng thông minh chính hãng. Thiết kế 2 tông màu nền **Xám Đậm (`#181A1F`)** và **Xám Trắng (`#F1F2F5`)** đồng bộ với bộ nhận diện logo NJ Shop, kết hợp màu nhấn khuyến mãi trẻ trung.

---

## Tính năng nổi bật

### 1. Cổng Xác Minh Bảo Mật (Chống Bot)
- Trước khi vào trang bán hàng hoặc gọi API dữ liệu, khách truy cập đi qua cổng xác minh tại `/verify` (**Xác minh không phải là bot** bằng thanh trượt bảo mật hoặc phép tính xác minh).
- Xác minh hoàn toàn phía máy chủ bằng cookie ký HMAC (`HttpOnly`), kiểm tra hành vi kéo, honeypot và giới hạn tần suất (không cần API key bên thứ 3).
- Đường dẫn `/api/health` luôn mở để Render kiểm tra trạng thái dịch vụ.

### 2. Giao diện Mua sắm (Storefront `/`)
- **Flash Sale & Đồng hồ đếm ngược**: Khu vực deal sốc nổi bật mức giảm giá (`-33%` đến `-40%`), thanh tiến độ đã bán và nút mua nhanh.
- **Danh mục & Bộ lọc thông minh**: Lọc theo 5 danh mục (*Âm thanh & Tai nghe*, *Phụ kiện & Sạc nhanh*, *Gia dụng nhà bếp*, *Chăm sóc nhà cửa*, *Thiết bị thông minh*), tìm kiếm tức thì theo tên/SKU, sắp xếp theo giá/khuyến mãi/bán chạy.
- **Chi tiết sản phẩm**: Modal hiển thị thông số kỹ thuật, chính sách bảo hành, tồn kho thực tế và nút **Mua ngay COD**.
- **Giỏ hàng & Thanh toán COD**: Lưu giỏ hàng trên `localStorage`, thanh tiến trình Freeship từ `500.000₫`, áp dụng mã giảm giá (`NHOKJIN10`, `GIAM50K`, `FREESHIP`), tính toán giá & kiểm tra tồn kho an toàn phía server, tự động sinh mã đơn `NJ-YYYYMMDD-XXXX`.
- **Tra cứu đơn hàng**: Tra cứu theo mã đơn hàng hoặc số điện thoại với thanh trạng thái 4 bước trực quan (`Chờ xác nhận` → `Đã xác nhận` → `Đang giao hàng` → `Đã giao thành công`).

### 3. Trang Quản trị Riêng Tư (Private Admin Portal)
- **Ẩn hoàn toàn khỏi giao diện công khai**: Không hiển thị nút Quản trị / Admin ngoài trang chủ; các đường dẫn công khai như `/admin`, `/admin.html` trả về `404`.
- **Đường dẫn riêng cấu hình qua biến môi trường `ADMIN_PATH`**: Mặc định `/nj-portal-quan-tri`, khuyến nghị đặt lại đường dẫn bí mật riêng trên Render Dashboard → **Environment**.
- **Xác thực bảo mật**: Đăng nhập bằng tài khoản quản trị với mật khẩu băm `scrypt` + session HTTP-only lưu trên SQLite.
- **Thống kê doanh thu**: Thẻ KPI tổng quan, **biểu đồ cột SVG tương tác theo ngày** (7 / 14 / 30 ngày), doanh thu theo danh mục, top sản phẩm bán chạy và đơn hàng gần đây.
- **Quản lý sản phẩm & đơn hàng (CRUD)**: Thêm, sửa, xóa sản phẩm (hỗ trợ tải ảnh trực tiếp), xử lý trạng thái đơn COD, tự động hoàn kho khi hủy đơn, in phiếu đơn và đổi mật khẩu quản trị.

---

## Công nghệ sử dụng

- **Runtime**: Node.js **22** (sử dụng module `node:sqlite` tích hợp sẵn — không cần biên dịch native C++ khi deploy).
- **Backend**: Express `^4.21.2`, Multer `^2.0.2`.
- **Cơ sở dữ liệu**: SQLite3 (WAL mode, Foreign Keys, tự động khởi tạo schema & seed dữ liệu mẫu ngay khi chạy lần đầu).
- **Frontend**: HTML5, Vanilla CSS (2-tone design system), Vanilla ES Modules JS.

---

## Hướng dẫn chạy & kiểm thử tại máy (Local)

Yêu cầu: **Node.js >= 22.13.0**

```bash
# 1. Cài đặt dependencies
npm install

# 2. Chạy server (mặc định http://localhost:3000)
npm start

# 3. Chạy bộ test tự động (Bot Guard + API + SQLite + Auth + CRUD)
npm test
```

### Bảo mật & Truy cập Quản trị
- Trang bán hàng: `http://localhost:3000/` (tự động yêu cầu xác minh không phải bot lần đầu).
- Trang quản trị mặc định: `http://localhost:3000/nj-portal-quan-tri` *(hoặc đặt `ADMIN_PATH=/duong-dan-bi-mat` trong biến môi trường)*.
- Tài khoản quản trị khởi tạo lần đầu: `admin` / `admin123` *(có thể đổi trước bằng biến `ADMIN_DEFAULT_PASSWORD` hoặc đổi ngay trong mục **Đổi mật khẩu** sau khi đăng nhập)*.

### Mã giảm giá mẫu tích hợp sẵn
- `NHOKJIN10`: Giảm 10% (tối đa `150.000₫`) cho đơn từ `300.000₫`
- `GIAM50K`: Giảm trực tiếp `50.000₫` cho đơn từ `400.000₫`
- `FREESHIP`: Miễn phí vận chuyển cho mọi đơn hàng

---

## Triển khai lên Render (Deploy with `render.yaml`)

Kho mã nguồn đã đi kèm cấu hình **`render.yaml`** (Render Blueprint) chuẩn chạy **Node 22**:

1. Đăng nhập [Render Dashboard](https://dashboard.render.com/).
2. Chọn **New +** → **Blueprint** → kết nối kho **`nhok-jin-shop`**.
3. Sau khi deploy xong, vào Service **`nhok-jin-shop`** → **Environment** → **Add Environment Variable** để đặt riêng link quản trị bí mật (không lộ trên GitHub công khai):
   - Key: `ADMIN_PATH` → Value: `/ten-duong-dan-bi-mat-cua-ban` *(bắt đầu bằng dấu `/`)*
   - *(Khuyến nghị)* Key: `ADMIN_DEFAULT_PASSWORD` → Value: mật khẩu riêng của bạn, rồi nhấn **Save, rebuild, and deploy**.

> **Lưu ý về lưu trữ SQLite trên Render**: Gói `free` sử dụng hệ thống tệp tạm thời (ephemeral disk), do đó cơ sở dữ liệu SQLite sẽ được tự động khởi tạo lại dữ liệu mẫu mỗi khi service khởi động lại hoặc redeploy. Nếu nâng cấp lên gói trả phí (**Starter**) và muốn lưu dữ liệu bền vững lâu dài, hãy bỏ comment phần `disk:` trong `render.yaml` và đổi `DB_PATH` thành `/var/data/nhok-jin-shop.sqlite`.

---

## Cài đặt 2 App trên Điện thoại (PWA)

Hệ thống hỗ trợ cài đặt thành **2 ứng dụng riêng biệt** ngay từ trình duyệt (hoạt động trên cả iPhone và Android):

1. **App Nhok Jin Shop (cho khách hàng):** Mở trang chủ web → bấm nút **📲 Cài App** trên đầu trang (hoặc dùng menu trình duyệt).
   - **Android (Chrome):** Bấm **Cài đặt** ngay khi hộp thoại hiện lên (hoặc menu `⋮` → *Cài đặt ứng dụng*).
   - **iPhone (Safari):** Bấm nút **Chia sẻ (⬆️)** ở thanh dưới → chọn **Thêm vào MH chính** → bấm **Thêm**.
2. **App NJ Admin (dành riêng cho chủ shop):** Mở đúng đường dẫn bí mật `ADMIN_PATH` của bạn → bấm **📲 Cài App Admin** → cài đặt tương tự như trên để có biểu tượng riêng **NJ SHOP · ADMIN** trên màn hình chính.


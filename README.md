# Nhok Jin Shop — Website Bán Hàng Điện Tử & Gia Dụng

Website thương mại điện tử **Nhok Jin Shop** chuyên cung cấp thiết bị điện tử, phụ kiện sạc nhanh công nghệ GaN và đồ gia dụng thông minh chính hãng. Thiết kế 2 tông màu nền **Xám Đậm (`#181A1F`)** và **Xám Trắng (`#F1F2F5`)** đồng bộ với bộ nhận diện logo NJ Shop, kết hợp màu nhấn khuyến mãi trẻ trung.

---

## Tính năng nổi bật

### 1. Giao diện Mua sắm (Storefront `/`)
- **Flash Sale & Đồng hồ đếm ngược**: Khu vực deal sốc nổi bật mức giảm giá (`-33%` đến `-40%`), thanh tiến độ đã bán và nút mua nhanh.
- **Danh mục & Bộ lọc thông minh**: Lọc theo 5 danh mục (*Âm thanh & Tai nghe*, *Phụ kiện & Sạc nhanh*, *Gia dụng nhà bếp*, *Chăm sóc nhà cửa*, *Thiết bị thông minh*), tìm kiếm tức thì theo tên/SKU, sắp xếp theo giá/khuyến mãi/bán chạy.
- **Chi tiết sản phẩm**: Modal hiển thị thông số kỹ thuật, chính sách bảo hành, tồn kho thực tế và nút **Mua ngay COD**.
- **Giỏ hàng & Thanh toán COD**: Lưu giỏ hàng trên `localStorage`, thanh tiến trình Freeship từ `500.000₫`, áp dụng mã giảm giá (`NHOKJIN10`, `GIAM50K`, `FREESHIP`), tính toán giá & kiểm tra tồn kho an toàn phía server, tự động sinh mã đơn `NJ-YYYYMMDD-XXXX`.
- **Tra cứu đơn hàng**: Tra cứu theo mã đơn hàng hoặc số điện thoại với thanh trạng thái 4 bước trực quan (`Chờ xác nhận` → `Đã xác nhận` → `Đang giao hàng` → `Đã giao thành công`).

### 2. Trang Quản trị Admin (`/admin`)
- **Xác thực bảo mật**: Đăng nhập bằng tài khoản quản trị với mật khẩu băm `scrypt` + session HTTP-only lưu trên SQLite.
- **Thống kê doanh thu**: Thẻ KPI tổng quan (Doanh thu đã giao, Doanh thu đang xử lý, Tổng đơn, Giá trị TB & Cảnh báo tồn kho), **biểu đồ cột SVG tương tác theo ngày** (7 / 14 / 30 ngày), doanh thu theo danh mục, top sản phẩm bán chạy và đơn hàng gần đây.
- **Quản lý sản phẩm (CRUD)**: Thêm, sửa, xóa sản phẩm; hỗ trợ tải ảnh trực tiếp (`POST /api/admin/upload`) hoặc nhập URL; xóa sản phẩm không làm mất dữ liệu lịch sử đơn hàng.
- **Quản lý đơn hàng (CRUD)**: Lọc theo trạng thái, tìm kiếm theo mã/SĐT/tên khách, đổi trạng thái nhanh ngay trên bảng, sửa thông tin khách/phí ship/giảm giá, tự động hoàn kho khi hủy đơn, in phiếu đơn.
- **Đổi mật khẩu**: Cập nhật mật khẩu quản trị ngay trong giao diện Admin và tự động vô hiệu hóa các phiên đăng nhập cũ.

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

# 3. Chạy bộ test tự động (API + SQLite + Auth + CRUD)
npm test
```

### Tài khoản Admin mặc định
- Đường dẫn: `http://localhost:3000/admin` (hoặc `<domain>/admin`)
- Tên đăng nhập: **`admin`**
- Mật khẩu mặc định: **`admin123`** *(hoặc thiết lập qua biến môi trường `ADMIN_DEFAULT_PASSWORD` khi khởi tạo lần đầu)*
- **Lưu ý bảo mật**: Hãy đổi mật khẩu ngay sau lần đăng nhập đầu tiên tại mục **Đổi mật khẩu** trong Admin Portal.

### Mã giảm giá mẫu tích hợp sẵn
- `NHOKJIN10`: Giảm 10% (tối đa `150.000₫`) cho đơn từ `300.000₫`
- `GIAM50K`: Giảm trực tiếp `50.000₫` cho đơn từ `400.000₫`
- `FREESHIP`: Miễn phí vận chuyển cho mọi đơn hàng

---

## Triển khai lên Render (Deploy with `render.yaml`)

Kho mã nguồn đã đi kèm cấu hình **`render.yaml`** (Render Blueprint) chuẩn chạy **Node 22**:

1. Đăng nhập [Render Dashboard](https://dashboard.render.com/).
2. Chọn **New +** → **Blueprint**.
3. Kết nối kho GitHub **`nhok-jin-shop`**.
4. Render sẽ tự động đọc file `render.yaml` (`runtime: node`, `NODE_VERSION: 22`, `buildCommand: npm install`, `startCommand: npm start`, `healthCheckPath: /api/health`) và triển khai ngay lập tức.

> **Lưu ý về lưu trữ SQLite trên Render**: Gói `free` sử dụng hệ thống tệp tạm thời (ephemeral disk), do đó cơ sở dữ liệu SQLite sẽ được tự động khởi tạo lại dữ liệu mẫu mỗi khi service khởi động lại hoặc redeploy. Nếu nâng cấp lên gói trả phí (**Starter**) và muốn lưu dữ liệu bền vững lâu dài, hãy bỏ comment phần `disk:` trong `render.yaml` và đổi `DB_PATH` thành `/var/data/nhok-jin-shop.sqlite`.

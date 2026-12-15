# Nhok Jin Shop — Website Bán Hàng Điện Tử & Gia Dụng

Website thương mại điện tử **Nhok Jin Shop** chuyên cung cấp thiết bị điện tử, phụ kiện sạc nhanh công nghệ GaN và đồ gia dụng thông minh chính hãng. Thiết kế 2 tông màu nền **Xám Đậm (`#181A1F`)** và **Xám Trắng (`#F1F2F5`)** đồng bộ với bộ nhận diện logo NJ Shop, kết hợp màu nhấn khuyến mãi trẻ trung.

---

## Tính năng nổi bật

### 1. Chống Bot thông minh & Chuẩn SEO Google (`/robots.txt`, `/sitemap.xml`, `/san-pham/:slug`)
- **Trang chủ `/` và trang từng sản phẩm `/san-pham/:slug` mở hoàn toàn cho Googlebot** (render sẵn HTML phía server kèm Open Graph, Canonical URL, Schema.org `Store` + `WebSite` + `ItemList` + `Product` + `BreadcrumbList` và tự động cập nhật `/sitemap.xml`).
- **Xác minh chống bot đúng điểm nhạy cảm**: Bật tự động qua cửa sổ xác minh ngay tại chỗ (hoặc `/verify`) ở bước **Đặt hàng COD (`POST /api/orders`)**, **Tra cứu đơn (`GET /api/orders/track`)** và **trang Quản trị riêng** — vừa chặn bot spam đơn ảo, vừa không mất chữ đã điền, vừa giúp web lên top Google.
- Đường dẫn `/api/health` luôn mở để Render kiểm tra trạng thái và giữ web thức 24/7 qua `cron-job.org`.

### 2. Giao diện Mua sắm (Storefront `/`) & App Di Động PWA
- **Kho hàng sạch 100% của riêng bạn**: Không còn sản phẩm mẫu hay đơn hàng mẫu tự động nạp lại; trang chủ chỉ hiển thị đúng các sản phẩm bạn đăng bán trong Admin (kèm khu vực Flash Sale tự động hiện khi bạn đánh dấu sản phẩm Flash Sale).
- **Danh mục & Bộ lọc thông minh**: Lọc theo 5 danh mục (*Âm thanh & Tai nghe*, *Phụ kiện & Sạc nhanh*, *Gia dụng nhà bếp*, *Chăm sóc nhà cửa*, *Thiết bị thông minh*), tìm kiếm tức thì theo tên/SKU, sắp xếp theo giá/khuyến mãi/bán chạy.
- **Chi tiết sản phẩm & Link SEO riêng**: Mỗi sản phẩm có trang riêng `/san-pham/:slug` chuẩn SEO để chia sẻ lên Zalo/Facebook/TikTok và cho Google lập chỉ mục kèm giá bán, cùng xem nhanh modal và nút **Mua ngay COD**.
- **Giỏ hàng & Thanh toán COD**: Lưu giỏ hàng trên `localStorage`, thanh tiến trình Freeship từ `500.000₫`, áp dụng mã giảm giá (`NHOKJIN10`, `GIAM50K`, `FREESHIP`), tính toán giá & kiểm tra tồn kho an toàn phía server, tự động sinh mã đơn `NJ-YYYYMMDD-XXXX`.
- **Tra cứu đơn hàng**: Tra cứu theo mã đơn hàng hoặc số điện thoại với thanh trạng thái 4 bước trực quan (`Chờ xác nhận` → `Đã xác nhận` → `Đang giao hàng` → `Đã giao thành công`).

### 3. Trang Quản trị Riêng Tư (Private Admin Portal & App NJ Admin)
- **Ẩn hoàn toàn khỏi giao diện công khai**: Không hiển thị nút Quản trị / Admin ngoài trang chủ; các đường dẫn công khai như `/admin`, `/admin.html` trả về `404`.
- **Đường dẫn riêng cấu hình qua biến môi trường `ADMIN_PATH`**: Mặc định `/nj-portal-quan-tri`, khuyến nghị đặt lại đường dẫn bí mật riêng trên Render Dashboard → **Environment**.
- **Lưu trữ bền vững trên Turso Cloud + Ảnh lưu trong DB (`media_assets`)**: Tự động kết nối **Turso Cloud SQLite** khi cấu hình `TURSO_DATABASE_URL` + `TURSO_AUTH_TOKEN`; ảnh sản phẩm tải lên được nén gọn và lưu trực tiếp trong bảng `media_assets` (phục vụ tại `/uploads/:id`), không bị mất khi Render Free khởi động lại.
- **Thống kê doanh thu & Quản lý toàn diện**: Thẻ KPI, **biểu đồ cột SVG theo ngày**, cảnh báo tồn kho, chỉ báo trạng thái lưu trữ (`☁️ Turso Cloud` / `💾 SQLite cục bộ`), **link SEO 1 chạm** cho từng sản phẩm, thêm/sửa/xóa sản phẩm (hỗ trợ chụp ảnh điện thoại), xử lý đơn COD, tự động hoàn kho khi hủy đơn và đổi mật khẩu.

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

## Triển khai miễn phí, Giữ thức 24/7 & SEO Google (Render + Turso)

1. Tạo database miễn phí tại [Turso](https://turso.tech/) → lấy **`TURSO_DATABASE_URL`** (dạng `libsql://...`) và **`TURSO_AUTH_TOKEN`** (chọn thời hạn *Never*).
2. Vào **Render Dashboard** → chọn service **`nhok-jin-shop`** → **Environment** → thêm:
   - `TURSO_DATABASE_URL`: dán URL từ Turso
   - `TURSO_AUTH_TOKEN`: dán Token từ Turso
   - `ADMIN_PATH`: đường dẫn quản trị bí mật của riêng bạn (VD: `/quan-ly-jin-8899`)
   - `ADMIN_DEFAULT_PASSWORD`: mật khẩu quản trị khởi tạo của bạn
   - *(Tùy chọn SEO)* `SITE_URL` (link web chính thức) và `GOOGLE_SITE_VERIFICATION` (mã xác minh Google Search Console)
3. Bấm **Save, rebuild, and deploy** → vào trang Admin kiểm tra góc dưới hoặc thanh công cụ thống kê hiện huy hiệu xanh **`☁️ Turso Cloud · Lưu vĩnh viễn`**.
4. **Giữ web thức 24/7 miễn phí**: Tạo Cronjob miễn phí tại `cron-job.org` gọi `https://<link-render-cua-ban>/api/health` mỗi **10 phút**.
5. **Nộp web lên Google miễn phí**: Đăng ký Google Search Console → nộp đường dẫn `/sitemap.xml` để Google lập chỉ mục trang chủ và từng trang sản phẩm `/san-pham/:slug`.

---

## Cài đặt 2 App trên Điện thoại (PWA)

1. **App Nhok Jin Shop (cho khách hàng):** Mở trang chủ web → bấm **📲 Cài App** trên đầu trang (Android Chrome bấm *Cài đặt*; iPhone Safari bấm *Chia sẻ ⬆️* → *Thêm vào MH chính*).
2. **App NJ Admin (dành riêng cho chủ shop):** Mở đúng đường dẫn bí mật `ADMIN_PATH` của bạn → bấm **📲 Cài App Admin** → cài tương tự để có biểu tượng **NJ SHOP · ADMIN** riêng ngoài màn hình chính.

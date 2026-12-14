'use strict';

const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const { hashPassword } = require('./auth');

function runInTransaction(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore rollback error if transaction already closed
    }
    throw err;
  }
}

function initSchema(db) {
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;

    CREATE TABLE IF NOT EXISTS categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      slug TEXT NOT NULL UNIQUE,
      icon TEXT NOT NULL DEFAULT '📦',
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sku TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      slug TEXT NOT NULL UNIQUE,
      category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE RESTRICT,
      short_desc TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL DEFAULT '',
      specs_json TEXT NOT NULL DEFAULT '[]',
      original_price INTEGER NOT NULL,
      sale_price INTEGER NOT NULL,
      stock INTEGER NOT NULL DEFAULT 0,
      sold_count INTEGER NOT NULL DEFAULT 0,
      rating REAL NOT NULL DEFAULT 4.8,
      warranty_months INTEGER NOT NULL DEFAULT 12,
      image_url TEXT NOT NULL,
      is_featured INTEGER NOT NULL DEFAULT 0,
      is_flash_sale INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_code TEXT NOT NULL UNIQUE,
      customer_name TEXT NOT NULL,
      customer_phone TEXT NOT NULL,
      customer_email TEXT NOT NULL DEFAULT '',
      shipping_address TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      subtotal INTEGER NOT NULL,
      discount_amount INTEGER NOT NULL DEFAULT 0,
      shipping_fee INTEGER NOT NULL DEFAULT 0,
      total_amount INTEGER NOT NULL,
      voucher_code TEXT NOT NULL DEFAULT '',
      payment_method TEXT NOT NULL DEFAULT 'COD',
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'shipping', 'delivered', 'cancelled')),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS order_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
      product_name TEXT NOT NULL,
      product_image TEXT NOT NULL DEFAULT '',
      unit_price INTEGER NOT NULL,
      quantity INTEGER NOT NULL,
      line_total INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS admins (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      full_name TEXT NOT NULL DEFAULT 'Quản trị viên',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS admin_sessions (
      token TEXT PRIMARY KEY,
      admin_id INTEGER NOT NULL REFERENCES admins(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS vouchers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      discount_type TEXT NOT NULL CHECK (discount_type IN ('percent', 'fixed', 'freeship')),
      discount_value INTEGER NOT NULL DEFAULT 0,
      min_order INTEGER NOT NULL DEFAULT 0,
      max_discount INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_products_category ON products(category_id);
    CREATE INDEX IF NOT EXISTS idx_orders_code ON orders(order_code);
    CREATE INDEX IF NOT EXISTS idx_orders_phone ON orders(customer_phone);
    CREATE INDEX IF NOT EXISTS idx_orders_status_created ON orders(status, created_at);
    CREATE INDEX IF NOT EXISTS idx_order_items_order ON order_items(order_id);
  `);
}

function seedDatabase(db) {
  runInTransaction(db, () => {
    const catCount = db.prepare('SELECT COUNT(*) AS count FROM categories').get().count;
    if (catCount === 0) {
      const insertCat = db.prepare(
        'INSERT INTO categories (name, slug, icon, sort_order) VALUES (?, ?, ?, ?)'
      );
      const categories = [
        ['Âm thanh & Tai nghe', 'am-thanh', '🎧', 1],
        ['Phụ kiện & Sạc nhanh', 'phu-kien', '⚡', 2],
        ['Gia dụng nhà bếp', 'gia-dung-bep', '🍳', 3],
        ['Chăm sóc nhà cửa', 'cham-soc-nha', '🏠', 4],
        ['Thiết bị thông minh', 'thiet-bi-thong-minh', '⌚', 5]
      ];
      for (const c of categories) {
        insertCat.run(...c);
      }
    }

    const catMap = {};
    for (const row of db.prepare('SELECT id, slug FROM categories').all()) {
      catMap[row.slug] = row.id;
    }

    const prodCount = db.prepare('SELECT COUNT(*) AS count FROM products').get().count;
    if (prodCount === 0) {
      const insertProd = db.prepare(`
        INSERT INTO products (
          sku, name, slug, category_id, short_desc, description, specs_json,
          original_price, sale_price, stock, sold_count, rating, warranty_months,
          image_url, is_featured, is_flash_sale, is_active
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
      `);

      const products = [
        [
          'NJ-AT-001',
          'Tai nghe Bluetooth Nhok Jin Pro X ANC',
          'tai-nghe-bluetooth-nhok-jin-pro-x-anc',
          catMap['am-thanh'],
          'Chống ồn chủ động -42dB, pin tổng 32 giờ, chuẩn kháng nước IPX5.',
          'Tai nghe True Wireless Nhok Jin Pro X ANC sở hữu driver dynamic 11mm phủ titan mang lại âm bass sâu chắc và dải treble trong trẻo. Công nghệ chống ồn chủ động thích ứng -42dB cùng 4 micro lọc gió đàm thoại giúp bạn tập trung tối đa khi làm việc hoặc di chuyển.',
          JSON.stringify([
            { label: 'Kết nối', value: 'Bluetooth 5.3 độ trễ thấp 55ms' },
            { label: 'Chống ồn', value: 'Active Noise Cancelling -42dB + Xuyên âm' },
            { label: 'Thời lượng pin', value: '7 giờ tai nghe + 25 giờ hộp sạc USB-C' },
            { label: 'Chuẩn kháng nước', value: 'IPX5 chống mồ hôi & mưa nhẹ' },
            { label: 'Trọng lượng', value: '4.3g / tai nghe' }
          ]),
          1490000,
          890000,
          42,
          284,
          4.9,
          12,
          '/images/products/tai-nghe-pro-x.jpg',
          1,
          1
        ],
        [
          'NJ-AT-002',
          'Loa Bluetooth Bass Pulse 20W IPX7',
          'loa-bluetooth-bass-pulse-20w-ipx7',
          catMap['am-thanh'],
          'Âm thanh vòm 360 độ 20W, ghép đôi TWS 2 loa, chống nước chuẩn IPX7.',
          'Loa Bluetooth Bass Pulse 20W thiết kế trụ đứng bọc lưới acoustic dệt kim xám than phối viền nhôm anodized sang trọng. Bộ khuếch đại DSP kép tái tạo âm trầm mạnh mẽ không rè ở mức âm lượng cao, pin 4.000mAh phát nhạc liên tục 14 giờ.',
          JSON.stringify([
            { label: 'Công suất', value: '20W RMS + Bộ cộng hưởng trầm kép' },
            { label: 'Kết nối', value: 'Bluetooth 5.3 / AUX 3.5mm / Ghép đôi TWS' },
            { label: 'Thời lượng pin', value: 'Lên đến 14 giờ (sạc nhanh USB-C)' },
            { label: 'Kháng nước', value: 'IPX7 ngâm nước 1m trong 30 phút' }
          ]),
          1190000,
          750000,
          28,
          165,
          4.8,
          12,
          '/images/products/loa-bluetooth-pulse.jpg',
          1,
          0
        ],
        [
          'NJ-PK-003',
          'Pin sạc dự phòng 20.000mAh PD 65W Laptop & Phone',
          'pin-sac-du-phong-20000mah-pd-65w',
          catMap['phu-kien'],
          'Sạc nhanh laptop MacBook/Ultrabook 65W, màn hình LED hiển thị % pin & công suất.',
          'Pin sạc dự phòng vỏ hợp kim graphite chống trầy tích hợp lõi pin Polymer mật độ cao 20.000mAh. Hỗ trợ Power Delivery 65W hai chiều giúp sạc đầy MacBook Air hoặc điện thoại flagship siêu tốc, kèm màn hình OLED theo dõi chính xác phần trăm pin còn lại.',
          JSON.stringify([
            { label: 'Dung lượng', value: '20.000mAh (74Wh - mang lên máy bay)' },
            { label: 'Cổng ra', value: '2x USB-C PD 65W + 1x USB-A QC 22.5W' },
            { label: 'Màn hình', value: 'LED kỹ thuật số hiển thị % pin & PD' },
            { label: 'An toàn', value: 'Bảo vệ quá nhiệt, quá dòng, ngắn mạch 9 lớp' }
          ]),
          1090000,
          690000,
          36,
          312,
          4.9,
          18,
          '/images/products/pin-sac-pd65w.jpg',
          1,
          1
        ],
        [
          'NJ-PK-004',
          'Củ sạc nhanh GaN 100W 4 cổng USB-C + USB-A',
          'cu-sac-nhanh-gan-100w-4-cong',
          catMap['phu-kien'],
          'Chip GaN thế hệ 3 siêu mát, sạc cùng lúc 4 thiết bị laptop, tablet, điện thoại.',
          'Thay thế toàn bộ bộ sạc cồng kềnh bằng một củ sạc GaN 100W nhỏ gọn chân gập tiện lợi. Công nghệ phân bổ công suất thông minh tự nhận diện MacBook Pro, iPad, iPhone, Samsung PPS 45W với hiệu suất chuyển đổi cao và nhiệt độ vận hành mát mẻ.',
          JSON.stringify([
            { label: 'Công suất tối đa', value: '100W PD 3.0 / PPS / QC 4+' },
            { label: 'Số cổng sạc', value: '3x USB-C + 1x USB-A' },
            { label: 'Công nghệ', value: 'Gallium Nitride (GaN III) tản nhiệt nhanh' },
            { label: 'Thiết kế', value: 'Chân cắm gập gọn 90°, nặng 195g' }
          ]),
          950000,
          590000,
          50,
          219,
          4.8,
          18,
          '/images/products/cu-sac-gan-100w.jpg',
          0,
          1
        ],
        [
          'NJ-GD-005',
          'Nồi chiên không dầu Điện tử 6.5L Cửa kính LED',
          'noi-chien-khong-dau-dien-tu-6-5l-cua-kinh',
          catMap['gia-dung-bep'],
          'Dung tích lớn 6.5L nướng gà nguyên con, cửa kính cường lực quan sát trực tiếp.',
          'Nồi chiên không dầu Nhok Jin 6.5L nâng tầm căn bếp hiện đại với thân máy xám graphite sang trọng, bảng điều khiển cảm ứng LED nghiêng dễ thao tác và cửa kính 2 lớp chịu nhiệt có đèn chiếu sáng khoang chiên giúp kiểm soát độ vàng giòn mà không cần kéo khay.',
          JSON.stringify([
            { label: 'Dung tích', value: '6.5 Lít (phù hợp gia đình 4-6 người)' },
            { label: 'Công suất', value: '1750W đối lưu khí nóng Rapid Air 360°' },
            { label: 'Nhiệt độ / Hẹn giờ', value: '60°C – 200°C | 1 – 60 phút, 8 chế độ cài sẵn' },
            { label: 'Chất liệu lòng nồi', value: 'Thép phủ chống dính Ceramic an toàn' }
          ]),
          2490000,
          1490000,
          19,
          198,
          4.9,
          24,
          '/images/products/noi-chien-khong-dau.jpg',
          1,
          1
        ],
        [
          'NJ-GD-006',
          'Ấm siêu tốc Inox 304 1.8L Đế giữ nhiệt kỹ thuật số',
          'am-sieu-toc-inox-304-1-8l-de-giu-nhiet',
          catMap['gia-dung-bep'],
          'Ruột Inox 304 liền khối không gỉ, chọn nhiệt độ 45°C/60°C/85°C/100°C trên đế.',
          'Ấm đun siêu tốc thiết kế thân Inox 304 xước mờ cách nhiệt 2 lớp chống bỏng, tích hợp đế cảm ứng LED hiển thị nhiệt độ thời gian thực và chế độ giữ ấm 12 giờ cho pha trà, cà phê hay pha sữa tiện lợi.',
          JSON.stringify([
            { label: 'Dung tích & Công suất', value: '1.8 Lít | 1800W đun sôi trong 4 phút' },
            { label: 'Chất liệu ruột ấm', value: 'Inox 304 chuẩn thực phẩm đúc liền khối' },
            { label: 'Mức nhiệt tùy chỉnh', value: '45°C / 60°C / 85°C / 100°C + Giữ ấm' },
            { label: 'Bộ điều nhiệt', value: 'Strix tự ngắt khi sôi hoặc cạn nước' }
          ]),
          680000,
          420000,
          45,
          240,
          4.8,
          12,
          '/images/products/am-sieu-toc-inox.jpg',
          0,
          0
        ],
        [
          'NJ-GD-007',
          'Máy xay sinh tố Cối thủy tinh 1000W Lưỡi 6 cánh',
          'may-xay-sinh-to-coi-thuy-tinh-1000w',
          catMap['gia-dung-bep'],
          'Cối thủy tinh Borosilicate dày 1.5L chịu nhiệt, xay đá nhuyễn mịn trong 15 giây.',
          'Máy xay sinh tố công suất lớn 1000W sử dụng động cơ lõi đồng nguyên chất kết hợp 6 lưỡi dao thép không gỉ 3D cắt đa tầng. Núm xoay cơ bọc kim loại có đèn báo LED cho phép chỉnh tốc độ vô cấp và chế độ nhồi Pulse cực khỏe.',
          JSON.stringify([
            { label: 'Công suất', value: '1000W động cơ đồng bền bỉ' },
            { label: 'Dung tích cối', value: '1.5 Lít thủy tinh Borosilicate chịu lực' },
            { label: 'Lưỡi dao', value: '6 cánh Inox 304 tháo rời vệ sinh dễ dàng' },
            { label: 'An toàn', value: 'Chân đế hít chống rung + khóa an toàn cối' }
          ]),
          1250000,
          790000,
          24,
          132,
          4.7,
          12,
          '/images/products/may-xay-sinh-to.jpg',
          0,
          0
        ],
        [
          'NJ-CS-008',
          'Máy hút bụi cầm tay không dây 22.000Pa HEPA',
          'may-hut-bui-cam-tay-khong-day-22000pa',
          catMap['cham-soc-nha'],
          'Lực hút lốc xoáy 22.000Pa siêu sạch, trọng lượng nhẹ 1.4kg, kèm đầu đèn LED soi bụi.',
          'Máy hút bụi không dây Nhok Jin sở hữu động cơ không chổi than tốc độ 100.000 vòng/phút tạo lực hút 22.000Pa cuốn bay bụi mịn, tóc và lông thú cưng. Bộ lọc HEPA 5 lớp giữ lại 99.97% bụi mịn PM0.3, pin rời tháo lắp sạc tiện dụng.',
          JSON.stringify([
            { label: 'Lực hút tối đa', value: '22.000Pa (2 chế độ Eco / Turbo)' },
            { label: 'Thời lượng pin', value: 'Tối đa 45 phút sử dụng liên tục' },
            { label: 'Bộ lọc', value: 'Lốc xoáy đa nón + Lõi HEPA H13 rửa được' },
            { label: 'Phụ kiện kèm', value: 'Đầu sàn LED, đầu khe hẹp, chổi sofa 2-in-1' }
          ]),
          2890000,
          1790000,
          15,
          147,
          4.9,
          24,
          '/images/products/may-hut-bui-khong-day.jpg',
          1,
          1
        ],
        [
          'NJ-CS-009',
          'Máy lọc không khí HEPA H13 Cảm biến bụi mịn PM2.5',
          'may-loc-khong-khi-hepa-h13-pm25',
          catMap['cham-soc-nha'],
          'Diện tích lọc 35–45m², hút gió 360°, màn hình vòng màu báo chỉ số PM2.5.',
          'Máy lọc không khí trụ tròn hút gió đa hướng 360 độ kết hợp màng lọc 3 lớp (lọc thô, HEPA H13, than hoạt tính khử mùi). Cảm biến laser đo bụi mịn PM2.5 hiển thị số trực quan trên mặt trước và tự động điều chỉnh tốc độ quạt siêu êm 24dB ban đêm.',
          JSON.stringify([
            { label: 'Lưu lượng CADR', value: '320 m³/h (phòng 35 – 45m²)' },
            { label: 'Màng lọc', value: '3 trong 1: Lọc thô + HEPA H13 + Than hoạt tính' },
            { label: 'Độ ồn chế độ ngủ', value: 'Chỉ 24dB êm ái cho phòng ngủ' },
            { label: 'Tính năng', value: 'Cảm biến PM2.5, chế độ Auto, khóa trẻ em, hẹn giờ' }
          ]),
          2650000,
          1690000,
          22,
          118,
          4.8,
          24,
          '/images/products/may-loc-khong-khi.jpg',
          0,
          0
        ],
        [
          'NJ-TB-010',
          'Đồng hồ thông minh NJ Watch S3 AMOLED Nghe gọi',
          'dong-ho-thong-minh-nj-watch-s3-amoled',
          catMap['thiet-bi-thong-minh'],
          'Màn hình AMOLED 1.96" sáng 1000 nits, khung hợp kim titan, nghe gọi Bluetooth.',
          'NJ Watch S3 trang bị khung viền hợp kim titan sang trọng đồng bộ với núm xoay Digital Crown mượt mà. Hỗ trợ nghe gọi trực tiếp trên cổ tay, đo nhịp tim, SpO2, theo dõi giấc ngủ, 100+ chế độ luyện tập và thời lượng pin lên đến 10 ngày.',
          JSON.stringify([
            { label: 'Màn hình', value: '1.96 inch AMOLED 60Hz kính cong chống trầy' },
            { label: 'Tính năng sức khỏe', value: 'Nhịp tim 24/7, SpO2, Stress, Giấc ngủ' },
            { label: 'Pin & Sạc', value: 'Pin 10 ngày | Đế sạc từ tính tiện lợi' },
            { label: 'Kháng nước', value: 'IP68 đi mưa, rửa tay thoải mái' }
          ]),
          1590000,
          990000,
          31,
          206,
          4.8,
          12,
          '/images/products/dong-ho-thong-minh.jpg',
          1,
          0
        ]
      ];

      for (const p of products) {
        insertProd.run(...p);
      }
    }

    const voucherCount = db.prepare('SELECT COUNT(*) AS count FROM vouchers').get().count;
    if (voucherCount === 0) {
      const insertVoucher = db.prepare(
        'INSERT INTO vouchers (code, discount_type, discount_value, min_order, max_discount, is_active) VALUES (?, ?, ?, ?, ?, 1)'
      );
      insertVoucher.run('NHOKJIN10', 'percent', 10, 300000, 150000);
      insertVoucher.run('GIAM50K', 'fixed', 50000, 400000, 50000);
      insertVoucher.run('FREESHIP', 'freeship', 30000, 0, 30000);
    }

    const adminCount = db.prepare('SELECT COUNT(*) AS count FROM admins').get().count;
    if (adminCount === 0) {
      const defaultPass = process.env.ADMIN_DEFAULT_PASSWORD || 'admin123';
      db.prepare(
        'INSERT INTO admins (username, password_hash, full_name) VALUES (?, ?, ?)'
      ).run('admin', hashPassword(defaultPass), 'Quản trị viên Nhok Jin');
    }

    const orderCount = db.prepare('SELECT COUNT(*) AS count FROM orders').get().count;
    if (orderCount === 0) {
      const prodRows = db
        .prepare('SELECT id, slug, name, image_url, sale_price FROM products')
        .all();
      const bySlug = {};
      for (const p of prodRows) {
        bySlug[p.slug] = p;
      }

      const insertOrder = db.prepare(`
        INSERT INTO orders (
          order_code, customer_name, customer_phone, customer_email,
          shipping_address, note, subtotal, discount_amount, shipping_fee,
          total_amount, voucher_code, payment_method, status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'COD', ?, datetime('now', ?), datetime('now', ?))
      `);
      const insertItem = db.prepare(`
        INSERT INTO order_items (
          order_id, product_id, product_name, product_image, unit_price, quantity, line_total
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
      `);

      const seedOrders = [
        {
          code: 'NJ-20261208-2104',
          name: 'Trần Minh Khôi',
          phone: '0912345678',
          email: 'khoi.tran@example.com',
          address: '45 Nguyễn Thị Minh Khai, Quận 1, TP. Hồ Chí Minh',
          note: 'Giao giờ hành chính',
          status: 'delivered',
          offset: '-6 days',
          voucher: 'NHOKJIN10',
          discount: 149000,
          shipping: 0,
          items: [
            { slug: 'noi-chien-khong-dau-dien-tu-6-5l-cua-kinh', qty: 1 }
          ]
        },
        {
          code: 'NJ-20261210-3389',
          name: 'Nguyễn Thảo Vy',
          phone: '0987654321',
          email: 'vy.nguyen@example.com',
          address: '112 Cầu Giấy, Quận Cầu Giấy, Hà Nội',
          note: 'Gọi trước khi giao 15 phút',
          status: 'delivered',
          offset: '-4 days',
          voucher: 'GIAM50K',
          discount: 50000,
          shipping: 0,
          items: [
            { slug: 'tai-nghe-bluetooth-nhok-jin-pro-x-anc', qty: 1 },
            { slug: 'pin-sac-du-phong-20000mah-pd-65w', qty: 1 }
          ]
        },
        {
          code: 'NJ-20261211-4512',
          name: 'Lê Hoàng Nam',
          phone: '0938112233',
          email: '',
          address: '78 Lê Duẩn, Quận Hải Châu, Đà Nẵng',
          note: '',
          status: 'delivered',
          offset: '-3 days',
          voucher: '',
          discount: 0,
          shipping: 0,
          items: [
            { slug: 'may-hut-bui-cam-tay-khong-day-22000pa', qty: 1 }
          ]
        },
        {
          code: 'NJ-20261212-5620',
          name: 'Phạm Gia Hân',
          phone: '0977554433',
          email: 'han.pham@example.com',
          address: '219 Hai Bà Trưng, Quận 3, TP. Hồ Chí Minh',
          note: 'Kiểm tra hàng trước khi thanh toán COD',
          status: 'shipping',
          offset: '-2 days',
          voucher: 'NHOKJIN10',
          discount: 150000,
          shipping: 0,
          items: [
            { slug: 'may-loc-khong-khi-hepa-h13-pm25', qty: 1 },
            { slug: 'am-sieu-toc-inox-304-1-8l-de-giu-nhiet', qty: 1 }
          ]
        },
        {
          code: 'NJ-20261213-7741',
          name: 'Võ Quốc Bảo',
          phone: '0909887766',
          email: '',
          address: '18 Trần Phú, TP. Nha Trang, Khánh Hòa',
          note: '',
          status: 'confirmed',
          offset: '-1 days',
          voucher: '',
          discount: 0,
          shipping: 0,
          items: [
            { slug: 'dong-ho-thong-minh-nj-watch-s3-amoled', qty: 1 },
            { slug: 'cu-sac-nhanh-gan-100w-4-cong', qty: 1 }
          ]
        },
        {
          code: 'NJ-20261214-1001',
          name: 'Đặng Ngọc Anh',
          phone: '0901234567',
          email: 'ngocanh@example.com',
          address: '88 Phan Xích Long, Quận Phú Nhuận, TP. Hồ Chí Minh',
          note: 'Đơn mẫu để khách tra cứu thử nghiệm',
          status: 'pending',
          offset: '0 days',
          voucher: 'NHOKJIN10',
          discount: 150000,
          shipping: 0,
          items: [
            { slug: 'tai-nghe-bluetooth-nhok-jin-pro-x-anc', qty: 1 },
            { slug: 'loa-bluetooth-bass-pulse-20w-ipx7', qty: 1 }
          ]
        }
      ];

      for (const ord of seedOrders) {
        let subtotal = 0;
        const resolvedItems = [];
        for (const item of ord.items) {
          const prod = bySlug[item.slug];
          if (!prod) continue;
          const lineTotal = prod.sale_price * item.qty;
          subtotal += lineTotal;
          resolvedItems.push({ prod, qty: item.qty, lineTotal });
        }
        const total = Math.max(0, subtotal - ord.discount + ord.shipping);
        const res = insertOrder.run(
          ord.code,
          ord.name,
          ord.phone,
          ord.email,
          ord.address,
          ord.note,
          subtotal,
          ord.discount,
          ord.shipping,
          total,
          ord.voucher,
          ord.status,
          ord.offset,
          ord.offset
        );
        const orderId = Number(res.lastInsertRowid);
        for (const ri of resolvedItems) {
          insertItem.run(
            orderId,
            ri.prod.id,
            ri.prod.name,
            ri.prod.image_url,
            ri.prod.sale_price,
            ri.qty,
            ri.lineTotal
          );
        }
      }
    }
  });
}

function initDb(customDbPath) {
  const dbPath = path.resolve(
    customDbPath || process.env.DB_PATH || path.join(process.cwd(), 'data', 'nhok-jin-shop.sqlite')
  );
  const dataDir = path.dirname(dbPath);
  const uploadsDir = path.resolve(process.env.UPLOADS_DIR || path.join(dataDir, 'uploads'));

  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(uploadsDir, { recursive: true });

  const db = new DatabaseSync(dbPath);
  initSchema(db);
  seedDatabase(db);

  return {
    db,
    dbPath,
    uploadsDir,
    runInTransaction: (fn) => runInTransaction(db, fn)
  };
}

module.exports = {
  initDb,
  runInTransaction
};

'use strict';

const crypto = require('crypto');
const path = require('path');
const express = require('express');
const multer = require('multer');
const { runInTransaction } = require('../db');
const {
  hashPassword,
  verifyPassword,
  createSession,
  parseCookies,
  setSessionCookie,
  clearSessionCookie,
  requireAdmin,
  checkLoginRateLimit,
  recordFailedLogin,
  clearFailedLogins,
  COOKIE_NAME
} = require('../auth');
const {
  slugify,
  normalizePhone,
  parseSpecs,
  calculateDiscountPercent,
  toInt,
  toSqlBool
} = require('../utils/helpers');
const { formatProductRow } = require('./public');

const VALID_STATUSES = ['pending', 'confirmed', 'shipping', 'delivered', 'cancelled'];

function formatVnDate(date) {
  const vn = new Date(date.getTime() + 7 * 60 * 60 * 1000);
  const y = vn.getUTCFullYear();
  const m = String(vn.getUTCMonth() + 1).padStart(2, '0');
  const d = String(vn.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function attachItems(db, orders) {
  if (!orders.length) return [];
  const stmt = db.prepare(`
    SELECT id, order_id, product_id, product_name, product_image, unit_price, quantity, line_total
    FROM order_items
    WHERE order_id = ?
    ORDER BY id ASC
  `);
  return orders.map((o) => {
    const items = stmt.all(o.id);
    const items_count = items.reduce((sum, item) => sum + item.quantity, 0);
    return { ...o, items, items_count };
  });
}

function ensureUniqueSlug(db, baseName, excludeId = null) {
  const root = slugify(baseName) || `san-pham-${Date.now()}`;
  let candidate = root;
  let counter = 2;
  const checkStmt = excludeId
    ? db.prepare('SELECT id FROM products WHERE slug = ? AND id != ?')
    : db.prepare('SELECT id FROM products WHERE slug = ?');

  while (true) {
    const exists = excludeId ? checkStmt.get(candidate, excludeId) : checkStmt.get(candidate);
    if (!exists) return candidate;
    candidate = `${root}-${counter}`;
    counter += 1;
  }
}

function ensureUniqueSku(db, requestedSku, excludeId = null) {
  let candidate = String(requestedSku || '').trim().toUpperCase();
  if (!candidate) {
    candidate = `NJ-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  }
  const checkStmt = excludeId
    ? db.prepare('SELECT id FROM products WHERE sku = ? AND id != ?')
    : db.prepare('SELECT id FROM products WHERE sku = ?');
  if (!checkStmt.get(...(excludeId ? [candidate, excludeId] : [candidate]))) {
    return candidate;
  }
  return `${candidate}-${Date.now().toString(36).slice(-3).toUpperCase()}`;
}

function createAdminRouter(db, uploadsDir) {
  const router = express.Router();

  const allowedExts = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif']);
  const allowedMimes = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);

  const storage = multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, uploadsDir),
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname || '').toLowerCase();
      const safeExt = allowedExts.has(ext) ? ext : '.jpg';
      const rand = crypto.randomBytes(6).toString('hex');
      cb(null, `prod-${Date.now()}-${rand}${safeExt}`);
    }
  });

  const upload = multer({
    storage,
    limits: { fileSize: 5 * 1024 * 1024 },
    fileFilter: (_req, file, cb) => {
      const ext = path.extname(file.originalname || '').toLowerCase();
      if (!allowedMimes.has(file.mimetype) || !allowedExts.has(ext)) {
        const err = new Error('Chỉ hỗ trợ định dạng ảnh JPG, PNG, WEBP hoặc GIF.');
        err.statusCode = 400;
        return cb(err);
      }
      return cb(null, true);
    }
  });

  // Public admin auth endpoints
  router.post('/login', (req, res) => {
    const rateCheck = checkLoginRateLimit(req);
    if (!rateCheck.allowed) {
      return res.status(429).json({
        error: `Bạn đã thử sai quá nhiều lần. Vui lòng thử lại sau ${rateCheck.retryMinutes} phút.`
      });
    }

    const username = String(req.body?.username || '').trim();
    const password = String(req.body?.password || '');

    if (!username || !password) {
      return res.status(400).json({ error: 'Vui lòng nhập tên đăng nhập và mật khẩu.' });
    }

    const admin = db.prepare('SELECT * FROM admins WHERE username = ?').get(username);
    if (!admin || !verifyPassword(password, admin.password_hash)) {
      recordFailedLogin(req);
      return res.status(401).json({ error: 'Tên đăng nhập hoặc mật khẩu không chính xác.' });
    }

    clearFailedLogins(req);
    const session = createSession(db, admin.id);
    setSessionCookie(req, res, session.token);

    return res.json({
      admin: {
        id: admin.id,
        username: admin.username,
        full_name: admin.full_name
      }
    });
  });

  router.post('/logout', (req, res) => {
    const cookies = parseCookies(req.headers.cookie);
    const token = cookies[COOKIE_NAME];
    if (token) {
      db.prepare('DELETE FROM admin_sessions WHERE token = ?').run(token);
    }
    clearSessionCookie(req, res);
    return res.json({ ok: true });
  });

  router.get('/session', (req, res) => {
    const cookies = parseCookies(req.headers.cookie);
    const token = cookies[COOKIE_NAME];
    if (!token) {
      return res.json({ authenticated: false, admin: null });
    }
    const row = db
      .prepare(`
        SELECT a.id, a.username, a.full_name
        FROM admin_sessions s
        JOIN admins a ON a.id = s.admin_id
        WHERE s.token = ? AND s.expires_at > datetime('now')
      `)
      .get(token);
    if (!row) {
      return res.json({ authenticated: false, admin: null });
    }
    return res.json({ authenticated: true, admin: row });
  });

  // Protected admin routes
  router.use(requireAdmin(db));

  router.get('/me', (req, res) => {
    res.json({ admin: req.admin });
  });

  router.put('/password', (req, res) => {
    const currentPassword = String(req.body?.currentPassword || '');
    const newPassword = String(req.body?.newPassword || '');
    const confirmPassword = String(req.body?.confirmPassword || '');

    if (!currentPassword || !newPassword || !confirmPassword) {
      return res.status(400).json({ error: 'Vui lòng điền đầy đủ thông tin mật khẩu.' });
    }
    if (newPassword.length < 6) {
      return res.status(400).json({ error: 'Mật khẩu mới phải có ít nhất 6 ký tự.' });
    }
    if (newPassword !== confirmPassword) {
      return res.status(400).json({ error: 'Xác nhận mật khẩu mới không khớp.' });
    }

    const admin = db.prepare('SELECT * FROM admins WHERE id = ?').get(req.admin.id);
    if (!admin || !verifyPassword(currentPassword, admin.password_hash)) {
      return res.status(400).json({ error: 'Mật khẩu hiện tại không đúng.' });
    }

    const newHash = hashPassword(newPassword);
    runInTransaction(db, () => {
      db.prepare("UPDATE admins SET password_hash = ?, updated_at = datetime('now') WHERE id = ?").run(
        newHash,
        req.admin.id
      );
      db.prepare('DELETE FROM admin_sessions WHERE admin_id = ? AND token != ?').run(
        req.admin.id,
        req.sessionToken
      );
    });

    return res.json({ ok: true, message: 'Đổi mật khẩu quản trị thành công!' });
  });

  router.get('/stats', (req, res) => {
    const parsedDays = Number(req.query.days);
    const days = Number.isFinite(parsedDays) ? Math.min(365, Math.max(7, Math.round(parsedDays))) : 30;

    const statusCounts = {
      pending: 0,
      confirmed: 0,
      shipping: 0,
      delivered: 0,
      cancelled: 0
    };

    const statusRows = db
      .prepare('SELECT status, COUNT(*) AS cnt, COALESCE(SUM(total_amount), 0) AS sum_total FROM orders GROUP BY status')
      .all();

    let totalOrders = 0;
    let deliveredRevenue = 0;
    let pipelineRevenue = 0;
    let nonCancelledCount = 0;
    let nonCancelledTotal = 0;

    for (const r of statusRows) {
      if (Object.prototype.hasOwnProperty.call(statusCounts, r.status)) {
        statusCounts[r.status] = r.cnt;
      }
      totalOrders += r.cnt;
      if (r.status === 'delivered') {
        deliveredRevenue += r.sum_total;
      }
      if (r.status === 'pending' || r.status === 'confirmed' || r.status === 'shipping') {
        pipelineRevenue += r.sum_total;
      }
      if (r.status !== 'cancelled') {
        nonCancelledCount += r.cnt;
        nonCancelledTotal += r.sum_total;
      }
    }

    const averageOrderValue = nonCancelledCount > 0 ? Math.round(nonCancelledTotal / nonCancelledCount) : 0;

    const prodStats = db
      .prepare(`
        SELECT
          COUNT(*) AS total_products,
          COALESCE(SUM(CASE WHEN is_active = 1 THEN 1 ELSE 0 END), 0) AS active_products,
          COALESCE(SUM(CASE WHEN is_active = 1 AND stock > 0 AND stock <= 5 THEN 1 ELSE 0 END), 0) AS low_stock_count,
          COALESCE(SUM(CASE WHEN is_active = 1 AND stock = 0 THEN 1 ELSE 0 END), 0) AS out_of_stock_count
        FROM products
      `)
      .get();

    const dayRows = db
      .prepare(`
        SELECT
          DATE(created_at, '+7 hours') AS day,
          COALESCE(SUM(CASE WHEN status != 'cancelled' THEN total_amount ELSE 0 END), 0) AS revenue,
          COALESCE(SUM(CASE WHEN status = 'delivered' THEN total_amount ELSE 0 END), 0) AS delivered_revenue,
          COUNT(*) AS orders
        FROM orders
        WHERE DATE(created_at, '+7 hours') >= DATE('now', '+7 hours', ?)
        GROUP BY day
        ORDER BY day ASC
      `)
      .all(`-${days - 1} days`);

    const dayMap = new Map();
    for (const r of dayRows) {
      dayMap.set(r.day, {
        date: r.day,
        revenue: r.revenue,
        deliveredRevenue: r.delivered_revenue,
        orders: r.orders
      });
    }

    const revenueByDay = [];
    const now = new Date();
    for (let i = days - 1; i >= 0; i--) {
      const d = new Date(now.getTime() - i * 86400000);
      const dateStr = formatVnDate(d);
      revenueByDay.push(
        dayMap.get(dateStr) || {
          date: dateStr,
          revenue: 0,
          deliveredRevenue: 0,
          orders: 0
        }
      );
    }

    const revenueByCategory = db
      .prepare(`
        SELECT
          c.id,
          c.name,
          c.slug,
          c.icon,
          COALESCE(SUM(CASE WHEN o.id IS NOT NULL AND o.status != 'cancelled' THEN oi.line_total ELSE 0 END), 0) AS revenue,
          COALESCE(SUM(CASE WHEN o.id IS NOT NULL AND o.status != 'cancelled' THEN oi.quantity ELSE 0 END), 0) AS units_sold
        FROM categories c
        LEFT JOIN products p ON p.category_id = c.id
        LEFT JOIN order_items oi ON oi.product_id = p.id
        LEFT JOIN orders o ON o.id = oi.order_id
        GROUP BY c.id
        ORDER BY revenue DESC, c.sort_order ASC
      `)
      .all();

    const topProducts = db
      .prepare(`
        SELECT
          COALESCE(p.id, 0) AS id,
          oi.product_name AS name,
          COALESCE(NULLIF(p.image_url, ''), oi.product_image) AS image_url,
          COALESCE(p.sku, '') AS sku,
          COALESCE(SUM(oi.quantity), 0) AS units_sold,
          COALESCE(SUM(oi.line_total), 0) AS revenue
        FROM order_items oi
        JOIN orders o ON o.id = oi.order_id
        LEFT JOIN products p ON p.id = oi.product_id
        WHERE o.status != 'cancelled'
        GROUP BY COALESCE(p.id, oi.product_name), oi.product_name
        ORDER BY revenue DESC, units_sold DESC
        LIMIT 6
      `)
      .all();

    const recentRows = db
      .prepare('SELECT * FROM orders ORDER BY created_at DESC, id DESC LIMIT 6')
      .all();

    return res.json({
      days,
      summary: {
        deliveredRevenue,
        pipelineRevenue,
        totalOrders,
        statusCounts,
        averageOrderValue,
        totalProducts: prodStats.total_products,
        activeProducts: prodStats.active_products,
        lowStockCount: prodStats.low_stock_count,
        outOfStockCount: prodStats.out_of_stock_count
      },
      revenueByDay,
      revenueByCategory,
      topProducts,
      recentOrders: attachItems(db, recentRows)
    });
  });

  // Products CRUD
  router.get('/products', (req, res) => {
    const conditions = ['1 = 1'];
    const params = [];

    const search = String(req.query.search || '').trim();
    if (search) {
      const pattern = `%${search}%`;
      conditions.push('(p.name LIKE ? OR p.sku LIKE ? OR p.short_desc LIKE ?)');
      params.push(pattern, pattern, pattern);
    }

    const category = String(req.query.category || '').trim();
    if (category && category !== 'all') {
      if (/^\d+$/.test(category)) {
        conditions.push('p.category_id = ?');
        params.push(Number(category));
      } else {
        conditions.push('c.slug = ?');
        params.push(category);
      }
    }

    const stockFilter = String(req.query.stock_filter || '').trim();
    if (stockFilter === 'low') {
      conditions.push('p.stock > 0 AND p.stock <= 5');
    } else if (stockFilter === 'out') {
      conditions.push('p.stock = 0');
    }

    const rows = db
      .prepare(`
        SELECT p.*, c.name AS category_name, c.slug AS category_slug, c.icon AS category_icon
        FROM products p
        JOIN categories c ON c.id = p.category_id
        WHERE ${conditions.join(' AND ')}
        ORDER BY p.updated_at DESC, p.id DESC
      `)
      .all(...params);

    res.json({ products: rows.map(formatProductRow) });
  });

  router.post('/products', (req, res) => {
    const name = String(req.body?.name || '').trim();
    const categoryId = Number(req.body?.category_id);
    const salePrice = toInt(req.body?.sale_price, -1);
    let originalPrice = toInt(req.body?.original_price, salePrice);
    const stock = toInt(req.body?.stock, 0);
    const warrantyMonths = toInt(req.body?.warranty_months, 12);
    const rating = Math.min(5, Math.max(1, Number(req.body?.rating) || 4.8));
    const shortDesc = String(req.body?.short_desc || '').trim();
    const description = String(req.body?.description || '').trim();
    const imageUrl = String(req.body?.image_url || '').trim() || '/images/products/tai-nghe-pro-x.jpg';

    if (name.length < 2) {
      return res.status(400).json({ error: 'Tên sản phẩm phải có ít nhất 2 ký tự.' });
    }
    const categoryExists = db.prepare('SELECT id FROM categories WHERE id = ?').get(categoryId);
    if (!categoryExists) {
      return res.status(400).json({ error: 'Vui lòng chọn danh mục hợp lệ.' });
    }
    if (salePrice <= 0) {
      return res.status(400).json({ error: 'Giá bán khuyến mãi phải lớn hơn 0₫.' });
    }
    if (originalPrice < salePrice) {
      originalPrice = salePrice;
    }

    const specs = parseSpecs(req.body?.specs || req.body?.specs_json);
    const slug = ensureUniqueSlug(db, req.body?.slug || name);
    const sku = ensureUniqueSku(db, req.body?.sku);
    const isFeatured = toSqlBool(req.body?.is_featured, 0);
    const isFlashSale = toSqlBool(req.body?.is_flash_sale, 0);
    const isActive = toSqlBool(req.body?.is_active, 1);

    const result = db
      .prepare(`
        INSERT INTO products (
          sku, name, slug, category_id, short_desc, description, specs_json,
          original_price, sale_price, stock, sold_count, rating, warranty_months,
          image_url, is_featured, is_flash_sale, is_active
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        sku,
        name,
        slug,
        categoryId,
        shortDesc,
        description,
        JSON.stringify(specs),
        originalPrice,
        salePrice,
        stock,
        toInt(req.body?.sold_count, 0),
        rating,
        warrantyMonths,
        imageUrl,
        isFeatured,
        isFlashSale,
        isActive
      );

    const newId = Number(result.lastInsertRowid);
    const created = db
      .prepare(`
        SELECT p.*, c.name AS category_name, c.slug AS category_slug, c.icon AS category_icon
        FROM products p
        JOIN categories c ON c.id = p.category_id
        WHERE p.id = ?
      `)
      .get(newId);

    return res.status(201).json({
      product: formatProductRow(created),
      message: 'Thêm sản phẩm mới thành công!'
    });
  });

  router.put('/products/:id', (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
    if (!existing) {
      return res.status(404).json({ error: 'Không tìm thấy sản phẩm để cập nhật.' });
    }

    const name = req.body?.name !== undefined ? String(req.body.name).trim() : existing.name;
    if (name.length < 2) {
      return res.status(400).json({ error: 'Tên sản phẩm phải có ít nhất 2 ký tự.' });
    }

    const categoryId = req.body?.category_id !== undefined ? Number(req.body.category_id) : existing.category_id;
    const categoryExists = db.prepare('SELECT id FROM categories WHERE id = ?').get(categoryId);
    if (!categoryExists) {
      return res.status(400).json({ error: 'Danh mục không hợp lệ.' });
    }

    const salePrice = req.body?.sale_price !== undefined ? toInt(req.body.sale_price, -1) : existing.sale_price;
    if (salePrice <= 0) {
      return res.status(400).json({ error: 'Giá bán phải lớn hơn 0₫.' });
    }

    let originalPrice =
      req.body?.original_price !== undefined ? toInt(req.body.original_price, salePrice) : existing.original_price;
    if (originalPrice < salePrice) {
      originalPrice = salePrice;
    }

    const stock = req.body?.stock !== undefined ? toInt(req.body.stock, 0) : existing.stock;
    const warrantyMonths =
      req.body?.warranty_months !== undefined ? toInt(req.body.warranty_months, 12) : existing.warranty_months;
    const rating =
      req.body?.rating !== undefined ? Math.min(5, Math.max(1, Number(req.body.rating) || 4.8)) : existing.rating;
    const shortDesc = req.body?.short_desc !== undefined ? String(req.body.short_desc).trim() : existing.short_desc;
    const description =
      req.body?.description !== undefined ? String(req.body.description).trim() : existing.description;
    const imageUrl =
      req.body?.image_url !== undefined
        ? String(req.body.image_url).trim() || existing.image_url
        : existing.image_url;

    const specsJson =
      req.body?.specs !== undefined || req.body?.specs_json !== undefined
        ? JSON.stringify(parseSpecs(req.body?.specs ?? req.body?.specs_json))
        : existing.specs_json;

    const slug =
      req.body?.slug !== undefined ? ensureUniqueSlug(db, req.body.slug || name, id) : existing.slug;
    const sku = req.body?.sku !== undefined ? ensureUniqueSku(db, req.body.sku, id) : existing.sku;
    const isFeatured =
      req.body?.is_featured !== undefined ? toSqlBool(req.body.is_featured, 0) : existing.is_featured;
    const isFlashSale =
      req.body?.is_flash_sale !== undefined ? toSqlBool(req.body.is_flash_sale, 0) : existing.is_flash_sale;
    const isActive =
      req.body?.is_active !== undefined ? toSqlBool(req.body.is_active, 1) : existing.is_active;

    db.prepare(`
      UPDATE products SET
        sku = ?, name = ?, slug = ?, category_id = ?, short_desc = ?, description = ?,
        specs_json = ?, original_price = ?, sale_price = ?, stock = ?, rating = ?,
        warranty_months = ?, image_url = ?, is_featured = ?, is_flash_sale = ?,
        is_active = ?, updated_at = datetime('now')
      WHERE id = ?
    `).run(
      sku,
      name,
      slug,
      categoryId,
      shortDesc,
      description,
      specsJson,
      originalPrice,
      salePrice,
      stock,
      rating,
      warrantyMonths,
      imageUrl,
      isFeatured,
      isFlashSale,
      isActive,
      id
    );

    const updated = db
      .prepare(`
        SELECT p.*, c.name AS category_name, c.slug AS category_slug, c.icon AS category_icon
        FROM products p
        JOIN categories c ON c.id = p.category_id
        WHERE p.id = ?
      `)
      .get(id);

    return res.json({
      product: formatProductRow(updated),
      message: 'Cập nhật sản phẩm thành công!'
    });
  });

  router.delete('/products/:id', (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT id, name FROM products WHERE id = ?').get(id);
    if (!existing) {
      return res.status(404).json({ error: 'Không tìm thấy sản phẩm để xóa.' });
    }
    db.prepare('DELETE FROM products WHERE id = ?').run(id);
    return res.json({ ok: true, id, message: `Đã xóa sản phẩm "${existing.name}".` });
  });

  router.post('/upload', upload.single('image'), (req, res) => {
    if (!req.file) {
      return res.status(400).json({ error: 'Vui lòng chọn tệp ảnh hợp lệ để tải lên.' });
    }
    return res.json({
      image_url: `/uploads/${req.file.filename}`
    });
  });

  // Orders CRUD
  router.get('/orders', (req, res) => {
    const conditions = ['1 = 1'];
    const params = [];

    const status = String(req.query.status || '').trim();
    if (status && status !== 'all' && VALID_STATUSES.includes(status)) {
      conditions.push('status = ?');
      params.push(status);
    }

    const search = String(req.query.search || '').trim();
    if (search) {
      const pattern = `%${search}%`;
      conditions.push('(order_code LIKE ? OR customer_name LIKE ? OR customer_phone LIKE ?)');
      params.push(pattern, pattern, pattern);
    }

    const rows = db
      .prepare(`SELECT * FROM orders WHERE ${conditions.join(' AND ')} ORDER BY created_at DESC, id DESC`)
      .all(...params);

    res.json({ orders: attachItems(db, rows) });
  });

  router.get('/orders/:id', (req, res) => {
    const id = Number(req.params.id);
    const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(id);
    if (!order) {
      return res.status(404).json({ error: 'Không tìm thấy đơn hàng.' });
    }
    return res.json({ order: attachItems(db, [order])[0] });
  });

  router.put('/orders/:id', (req, res) => {
    const id = Number(req.params.id);

    try {
      const updatedOrder = runInTransaction(db, () => {
        const existing = db.prepare('SELECT * FROM orders WHERE id = ?').get(id);
        if (!existing) {
          const err = new Error('Không tìm thấy đơn hàng.');
          err.statusCode = 404;
          throw err;
        }

        const newStatus = req.body?.status !== undefined ? String(req.body.status).trim() : existing.status;
        if (!VALID_STATUSES.includes(newStatus)) {
          const err = new Error('Trạng thái đơn hàng không hợp lệ.');
          err.statusCode = 400;
          throw err;
        }

        const customerName =
          req.body?.customer_name !== undefined ? String(req.body.customer_name).trim() : existing.customer_name;
        if (customerName.length < 2) {
          const err = new Error('Tên khách hàng tối thiểu 2 ký tự.');
          err.statusCode = 400;
          throw err;
        }

        let customerPhone = existing.customer_phone;
        if (req.body?.customer_phone !== undefined) {
          const normalized = normalizePhone(req.body.customer_phone);
          if (!normalized) {
            const err = new Error('Số điện thoại không hợp lệ.');
            err.statusCode = 400;
            throw err;
          }
          customerPhone = normalized;
        }

        const customerEmail =
          req.body?.customer_email !== undefined ? String(req.body.customer_email).trim() : existing.customer_email;
        const shippingAddress =
          req.body?.shipping_address !== undefined
            ? String(req.body.shipping_address).trim()
            : existing.shipping_address;
        if (shippingAddress.length < 5) {
          const err = new Error('Địa chỉ giao hàng quá ngắn.');
          err.statusCode = 400;
          throw err;
        }

        const note = req.body?.note !== undefined ? String(req.body.note).trim() : existing.note;
        const shippingFee =
          req.body?.shipping_fee !== undefined ? toInt(req.body.shipping_fee, 0) : existing.shipping_fee;
        const discountAmount =
          req.body?.discount_amount !== undefined ? toInt(req.body.discount_amount, 0) : existing.discount_amount;

        // Synchronize stock on status transition to/from cancelled
        const items = db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(id);
        if (existing.status !== 'cancelled' && newStatus === 'cancelled') {
          const restoreStmt = db.prepare(
            "UPDATE products SET stock = stock + ?, sold_count = MAX(0, sold_count - ?), updated_at = datetime('now') WHERE id = ?"
          );
          for (const item of items) {
            if (item.product_id) {
              restoreStmt.run(item.quantity, item.quantity, item.product_id);
            }
          }
        } else if (existing.status === 'cancelled' && newStatus !== 'cancelled') {
          const checkStmt = db.prepare('SELECT id, name, stock FROM products WHERE id = ?');
          const deductStmt = db.prepare(
            "UPDATE products SET stock = stock - ?, sold_count = sold_count + ?, updated_at = datetime('now') WHERE id = ?"
          );
          for (const item of items) {
            if (item.product_id) {
              const prod = checkStmt.get(item.product_id);
              if (prod) {
                if (prod.stock < item.quantity) {
                  const err = new Error(
                    `Không thể khôi phục đơn vì "${prod.name}" chỉ còn ${prod.stock} sản phẩm trong kho.`
                  );
                  err.statusCode = 400;
                  throw err;
                }
                deductStmt.run(item.quantity, item.quantity, item.product_id);
              }
            }
          }
        }

        const totalAmount = Math.max(0, existing.subtotal - discountAmount + shippingFee);

        db.prepare(`
          UPDATE orders SET
            customer_name = ?,
            customer_phone = ?,
            customer_email = ?,
            shipping_address = ?,
            note = ?,
            shipping_fee = ?,
            discount_amount = ?,
            total_amount = ?,
            status = ?,
            updated_at = datetime('now')
          WHERE id = ?
        `).run(
          customerName,
          customerPhone,
          customerEmail,
          shippingAddress,
          note,
          shippingFee,
          discountAmount,
          totalAmount,
          newStatus,
          id
        );

        const row = db.prepare('SELECT * FROM orders WHERE id = ?').get(id);
        return attachItems(db, [row])[0];
      });

      return res.json({
        order: updatedOrder,
        message: `Cập nhật đơn hàng ${updatedOrder.order_code} thành công!`
      });
    } catch (err) {
      if (err.statusCode) {
        return res.status(err.statusCode).json({ error: err.message });
      }
      throw err;
    }
  });

  router.delete('/orders/:id', (req, res) => {
    const id = Number(req.params.id);

    try {
      const deletedCode = runInTransaction(db, () => {
        const existing = db.prepare('SELECT id, order_code, status FROM orders WHERE id = ?').get(id);
        if (!existing) {
          const err = new Error('Không tìm thấy đơn hàng để xóa.');
          err.statusCode = 404;
          throw err;
        }

        if (existing.status === 'pending' || existing.status === 'confirmed') {
          const items = db.prepare('SELECT product_id, quantity FROM order_items WHERE order_id = ?').all(id);
          const restoreStmt = db.prepare(
            "UPDATE products SET stock = stock + ?, sold_count = MAX(0, sold_count - ?), updated_at = datetime('now') WHERE id = ?"
          );
          for (const item of items) {
            if (item.product_id) {
              restoreStmt.run(item.quantity, item.quantity, item.product_id);
            }
          }
        }

        db.prepare('DELETE FROM orders WHERE id = ?').run(id);
        return existing.order_code;
      });

      return res.json({ ok: true, id, message: `Đã xóa đơn hàng ${deletedCode}.` });
    } catch (err) {
      if (err.statusCode) {
        return res.status(err.statusCode).json({ error: err.message });
      }
      throw err;
    }
  });

  return router;
}

module.exports = {
  createAdminRouter
};

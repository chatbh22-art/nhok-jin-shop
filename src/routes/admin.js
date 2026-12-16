'use strict';

const crypto = require('crypto');
const path = require('path');
const express = require('express');
const multer = require('multer');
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
  asyncHandler,
  slugify,
  normalizePhone,
  parseSpecs,
  toInt,
  toSqlBool,
  parseGallery,
  parseVariantGroups
} = require('../utils/helpers');
const { formatProductRow } = require('./public');
const {
  ensureVapidKeys,
  sendPushToAllAdmins,
  isAllowedPushEndpoint
} = require('../webPush');
const { createAdminChatRouter } = require('./chat');

const VALID_STATUSES = ['pending', 'confirmed', 'shipping', 'delivered', 'cancelled'];

function formatVnDate(date) {
  const vn = new Date(date.getTime() + 7 * 60 * 60 * 1000);
  const y = vn.getUTCFullYear();
  const m = String(vn.getUTCMonth() + 1).padStart(2, '0');
  const d = String(vn.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

async function attachItems(db, orders) {
  if (!orders.length) return [];
  const sql = `
    SELECT id, order_id, product_id, product_name, variant_label, product_image, unit_price, quantity, line_total
    FROM order_items
    WHERE order_id = ?
    ORDER BY id ASC
  `;
  const results = [];
  for (const o of orders) {
    const items = await db.all(sql, [o.id]);
    const items_count = items.reduce((sum, item) => sum + item.quantity, 0);
    results.push({ ...o, items, items_count });
  }
  return results;
}

async function getOrderStatusCounts(db) {
  const rows = await db.all('SELECT status, COUNT(*) AS cnt FROM orders GROUP BY status');
  const counts = {
    all: 0,
    pending: 0,
    confirmed: 0,
    shipping: 0,
    delivered: 0,
    cancelled: 0
  };
  for (const r of rows) {
    const n = Number(r.cnt || 0);
    counts.all += n;
    if (Object.prototype.hasOwnProperty.call(counts, r.status)) {
      counts[r.status] = n;
    }
  }
  return counts;
}

async function ensureUniqueSlug(db, baseName, excludeId = null) {
  const root = slugify(baseName) || `san-pham-${Date.now()}`;
  let candidate = root;
  let counter = 2;

  while (true) {
    const exists = excludeId
      ? await db.get('SELECT id FROM products WHERE slug = ? AND id != ?', [candidate, excludeId])
      : await db.get('SELECT id FROM products WHERE slug = ?', [candidate]);
    if (!exists) return candidate;
    candidate = `${root}-${counter}`;
    counter += 1;
  }
}

async function ensureUniqueSku(db, requestedSku, excludeId = null) {
  let candidate = String(requestedSku || '')
    .trim()
    .toUpperCase();
  if (!candidate) {
    candidate = `NJ-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  }
  const exists = excludeId
    ? await db.get('SELECT id FROM products WHERE sku = ? AND id != ?', [candidate, excludeId])
    : await db.get('SELECT id FROM products WHERE sku = ?', [candidate]);
  if (!exists) {
    return candidate;
  }
  return `${candidate}-${Date.now().toString(36).slice(-3).toUpperCase()}`;
}

function createAdminRouter(db, options = {}) {
  const router = express.Router();
  const adminPath = options.adminPath || '/nj-portal-quan-tri';

  const allowedExts = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif']);
  const allowedMimes = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
  const mimeToExt = {
    'image/jpeg': '.jpg',
    'image/png': '.png',
    'image/webp': '.webp',
    'image/gif': '.gif'
  };

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 3 * 1024 * 1024 },
    fileFilter: (_req, file, cb) => {
      const ext = path.extname(file.originalname || '').toLowerCase();
      const mime = String(file.mimetype || '').toLowerCase();
      if (!allowedMimes.has(mime) || (ext && !allowedExts.has(ext))) {
        const err = new Error('Chỉ hỗ trợ định dạng ảnh JPG, PNG, WEBP hoặc GIF.');
        err.statusCode = 400;
        return cb(err);
      }
      return cb(null, true);
    }
  });

  // Public admin auth endpoints
  router.post(
    '/login',
    asyncHandler(async (req, res) => {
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

      const admin = await db.get('SELECT * FROM admins WHERE username = ?', [username]);
      if (!admin || !verifyPassword(password, admin.password_hash)) {
        recordFailedLogin(req);
        return res.status(401).json({ error: 'Tên đăng nhập hoặc mật khẩu không chính xác.' });
      }

      clearFailedLogins(req);
      const session = await createSession(db, admin.id);
      setSessionCookie(req, res, session.token);

      return res.json({
        admin: {
          id: admin.id,
          username: admin.username,
          full_name: admin.full_name
        },
        storage: db.mode
      });
    })
  );

  router.post(
    '/logout',
    asyncHandler(async (req, res) => {
      const cookies = parseCookies(req.headers.cookie);
      const token = cookies[COOKIE_NAME];
      if (token) {
        await db.run('DELETE FROM admin_sessions WHERE token = ?', [token]);
      }
      clearSessionCookie(req, res);
      return res.json({ ok: true });
    })
  );

  router.get(
    '/session',
    asyncHandler(async (req, res) => {
      const cookies = parseCookies(req.headers.cookie);
      const token = cookies[COOKIE_NAME];
      if (!token) {
        return res.json({ authenticated: false, admin: null, storage: db.mode });
      }
      const row = await db.get(
        `
        SELECT a.id, a.username, a.full_name
        FROM admin_sessions s
        JOIN admins a ON a.id = s.admin_id
        WHERE s.token = ? AND s.expires_at > datetime('now')
      `,
        [token]
      );
      if (!row) {
        return res.json({ authenticated: false, admin: null, storage: db.mode });
      }
      return res.json({ authenticated: true, admin: row, storage: db.mode });
    })
  );

  // Protected admin routes
  router.use(requireAdmin(db));

  router.get('/me', (req, res) => {
    res.json({ admin: req.admin, storage: db.mode });
  });

  // Web Push notification subscription & test bell endpoints
  router.get(
    '/push/vapid-key',
    asyncHandler(async (_req, res) => {
      const [vapid, countRow] = await Promise.all([
        ensureVapidKeys(db),
        db.get('SELECT COUNT(*) AS cnt FROM push_subscriptions')
      ]);
      res.json({
        public_key: vapid.publicKey,
        subscribed_count: Number(countRow?.cnt || 0)
      });
    })
  );

  router.post(
    '/push/subscribe',
    asyncHandler(async (req, res) => {
      const endpoint = String(req.body?.endpoint || '').trim();
      const p256dh = String(req.body?.keys?.p256dh || '').trim();
      const auth = String(req.body?.keys?.auth || '').trim();
      const deviceLabel = String(req.body?.device_label || '').trim().slice(0, 80);

      if (!isAllowedPushEndpoint(endpoint)) {
        return res.status(400).json({ error: 'Endpoint Web Push không hợp lệ.' });
      }
      const p256dhBuf = Buffer.from(p256dh, 'base64url');
      const authBuf = Buffer.from(auth, 'base64url');
      if (p256dhBuf.length !== 65 || p256dhBuf[0] !== 0x04 || authBuf.length !== 16) {
        return res.status(400).json({ error: 'Khóa mã hóa Web Push không hợp lệ.' });
      }

      await db.run(
        `
        INSERT INTO push_subscriptions (admin_id, endpoint, p256dh, auth, device_label, updated_at)
        VALUES (?, ?, ?, ?, ?, datetime('now'))
        ON CONFLICT(endpoint) DO UPDATE SET
          admin_id = excluded.admin_id,
          p256dh = excluded.p256dh,
          auth = excluded.auth,
          device_label = excluded.device_label,
          updated_at = datetime('now')
      `,
        [req.admin.id, endpoint, p256dh, auth, deviceLabel]
      );

      const countRow = await db.get('SELECT COUNT(*) AS cnt FROM push_subscriptions');
      return res.status(201).json({
        ok: true,
        subscribed_count: Number(countRow?.cnt || 0)
      });
    })
  );

  router.post(
    '/push/unsubscribe',
    asyncHandler(async (req, res) => {
      const endpoint = String(req.body?.endpoint || '').trim();
      if (endpoint) {
        await db.run('DELETE FROM push_subscriptions WHERE endpoint = ?', [endpoint]);
      }
      const countRow = await db.get('SELECT COUNT(*) AS cnt FROM push_subscriptions');
      return res.json({
        ok: true,
        subscribed_count: Number(countRow?.cnt || 0)
      });
    })
  );

  router.post(
    '/push/test',
    asyncHandler(async (_req, res) => {
      const result = await sendPushToAllAdmins(db, {
        kind: 'test',
        title: '🔔 Thử chuông Nhok Jin Admin',
        body: 'Chuông và thông báo đẩy đã kết nối thành công trên thiết bị này!',
        url: `${adminPath}?tab=orders`,
        tag: `nj-test-${Date.now()}`
      });
      return res.json({ ok: true, ...result });
    })
  );

  router.use('/chat', createAdminChatRouter(db));

  router.put(
    '/password',
    asyncHandler(async (req, res) => {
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

      const admin = await db.get('SELECT * FROM admins WHERE id = ?', [req.admin.id]);
      if (!admin || !verifyPassword(currentPassword, admin.password_hash)) {
        return res.status(400).json({ error: 'Mật khẩu hiện tại không đúng.' });
      }

      const newHash = hashPassword(newPassword);
      await db.transaction(async (tx) => {
        await tx.run(
          "UPDATE admins SET password_hash = ?, updated_at = datetime('now') WHERE id = ?",
          [newHash, req.admin.id]
        );
        await tx.run('DELETE FROM admin_sessions WHERE admin_id = ? AND token != ?', [
          req.admin.id,
          req.sessionToken
        ]);
      });

      return res.json({ ok: true, message: 'Đổi mật khẩu quản trị thành công!' });
    })
  );

  router.get(
    '/stats',
    asyncHandler(async (req, res) => {
      const parsedDays = Number(req.query.days);
      const days = Number.isFinite(parsedDays)
        ? Math.min(365, Math.max(7, Math.round(parsedDays)))
        : 30;

      const statusCounts = {
        pending: 0,
        confirmed: 0,
        shipping: 0,
        delivered: 0,
        cancelled: 0
      };

      const statusRows = await db.all(
        'SELECT status, COUNT(*) AS cnt, COALESCE(SUM(total_amount), 0) AS sum_total FROM orders GROUP BY status'
      );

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

      const averageOrderValue =
        nonCancelledCount > 0 ? Math.round(nonCancelledTotal / nonCancelledCount) : 0;

      const prodStats = await db.get(`
        SELECT
          COUNT(*) AS total_products,
          COALESCE(SUM(CASE WHEN is_active = 1 THEN 1 ELSE 0 END), 0) AS active_products,
          COALESCE(SUM(CASE WHEN is_active = 1 AND stock > 0 AND stock <= 5 THEN 1 ELSE 0 END), 0) AS low_stock_count,
          COALESCE(SUM(CASE WHEN is_active = 1 AND stock = 0 THEN 1 ELSE 0 END), 0) AS out_of_stock_count
        FROM products
      `);

      const dayRows = await db.all(
        `
        SELECT
          DATE(created_at, '+7 hours') AS day,
          COALESCE(SUM(CASE WHEN status != 'cancelled' THEN total_amount ELSE 0 END), 0) AS revenue,
          COALESCE(SUM(CASE WHEN status = 'delivered' THEN total_amount ELSE 0 END), 0) AS delivered_revenue,
          COUNT(*) AS orders
        FROM orders
        WHERE DATE(created_at, '+7 hours') >= DATE('now', '+7 hours', ?)
        GROUP BY day
        ORDER BY day ASC
      `,
        [`-${days - 1} days`]
      );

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

      const revenueByCategory = await db.all(`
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
      `);

      const topProducts = await db.all(`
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
      `);

      const recentRows = await db.all(
        'SELECT * FROM orders ORDER BY created_at DESC, id DESC LIMIT 6'
      );

      return res.json({
        days,
        storage: db.mode,
        summary: {
          deliveredRevenue,
          pipelineRevenue,
          totalOrders,
          statusCounts,
          averageOrderValue,
          totalProducts: prodStats?.total_products || 0,
          activeProducts: prodStats?.active_products || 0,
          lowStockCount: prodStats?.low_stock_count || 0,
          outOfStockCount: prodStats?.out_of_stock_count || 0
        },
        revenueByDay,
        revenueByCategory,
        topProducts,
        recentOrders: await attachItems(db, recentRows)
      });
    })
  );

  // Products CRUD
  router.get(
    '/products',
    asyncHandler(async (req, res) => {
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

      const rows = await db.all(
        `
        SELECT p.*, c.name AS category_name, c.slug AS category_slug, c.icon AS category_icon
        FROM products p
        JOIN categories c ON c.id = p.category_id
        WHERE ${conditions.join(' AND ')}
        ORDER BY p.updated_at DESC, p.id DESC
      `,
        params
      );

      res.json({ products: rows.map(formatProductRow) });
    })
  );

  router.post(
    '/products',
    asyncHandler(async (req, res) => {
      const name = String(req.body?.name || '').trim();
      const categoryId = Number(req.body?.category_id);
      const salePrice = toInt(req.body?.sale_price, -1);
      let originalPrice = toInt(req.body?.original_price, salePrice);
      const stock = toInt(req.body?.stock, 0);
      const warrantyMonths = toInt(req.body?.warranty_months, 12);
      const rating = Math.min(5, Math.max(1, Number(req.body?.rating) || 4.8));
      const shortDesc = String(req.body?.short_desc || '').trim();
      const description = String(req.body?.description || '').trim();
      const imageUrl = String(req.body?.image_url || '').trim() || '/images/logo.jpg';

      if (name.length < 2) {
        return res.status(400).json({ error: 'Tên sản phẩm phải có ít nhất 2 ký tự.' });
      }
      const categoryExists = await db.get('SELECT id FROM categories WHERE id = ?', [categoryId]);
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
      const gallery = parseGallery(req.body?.gallery ?? req.body?.gallery_json, imageUrl);
      const variantGroups = parseVariantGroups(
        req.body?.variant_groups ?? req.body?.variants_json
      );
      const slug = await ensureUniqueSlug(db, req.body?.slug || name);
      const sku = await ensureUniqueSku(db, req.body?.sku);
      const isFeatured = toSqlBool(req.body?.is_featured, 0);
      const isFlashSale = toSqlBool(req.body?.is_flash_sale, 0);
      const isActive = toSqlBool(req.body?.is_active, 1);

      const result = await db.run(
        `
        INSERT INTO products (
          sku, name, slug, category_id, short_desc, description, specs_json,
          original_price, sale_price, stock, sold_count, rating, warranty_months,
          image_url, gallery_json, variants_json, is_featured, is_flash_sale, is_active
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
        [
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
          JSON.stringify(gallery),
          JSON.stringify(variantGroups),
          isFeatured,
          isFlashSale,
          isActive
        ]
      );

      const newId = Number(result.lastInsertRowid);
      const created = await db.get(
        `
        SELECT p.*, c.name AS category_name, c.slug AS category_slug, c.icon AS category_icon
        FROM products p
        JOIN categories c ON c.id = p.category_id
        WHERE p.id = ?
      `,
        [newId]
      );

      return res.status(201).json({
        product: formatProductRow(created),
        message: 'Thêm sản phẩm mới thành công!'
      });
    })
  );

  router.put(
    '/products/:id',
    asyncHandler(async (req, res) => {
      const id = Number(req.params.id);
      const existing = await db.get('SELECT * FROM products WHERE id = ?', [id]);
      if (!existing) {
        return res.status(404).json({ error: 'Không tìm thấy sản phẩm để cập nhật.' });
      }

      const name = req.body?.name !== undefined ? String(req.body.name).trim() : existing.name;
      if (name.length < 2) {
        return res.status(400).json({ error: 'Tên sản phẩm phải có ít nhất 2 ký tự.' });
      }

      const categoryId =
        req.body?.category_id !== undefined ? Number(req.body.category_id) : existing.category_id;
      const categoryExists = await db.get('SELECT id FROM categories WHERE id = ?', [categoryId]);
      if (!categoryExists) {
        return res.status(400).json({ error: 'Danh mục không hợp lệ.' });
      }

      const salePrice =
        req.body?.sale_price !== undefined ? toInt(req.body.sale_price, -1) : existing.sale_price;
      if (salePrice <= 0) {
        return res.status(400).json({ error: 'Giá bán phải lớn hơn 0₫.' });
      }

      let originalPrice =
        req.body?.original_price !== undefined
          ? toInt(req.body.original_price, salePrice)
          : existing.original_price;
      if (originalPrice < salePrice) {
        originalPrice = salePrice;
      }

      const stock = req.body?.stock !== undefined ? toInt(req.body.stock, 0) : existing.stock;
      const warrantyMonths =
        req.body?.warranty_months !== undefined
          ? toInt(req.body.warranty_months, 12)
          : existing.warranty_months;
      const rating =
        req.body?.rating !== undefined
          ? Math.min(5, Math.max(1, Number(req.body.rating) || 4.8))
          : existing.rating;
      const shortDesc =
        req.body?.short_desc !== undefined ? String(req.body.short_desc).trim() : existing.short_desc;
      const description =
        req.body?.description !== undefined
          ? String(req.body.description).trim()
          : existing.description;
      const imageUrl =
        req.body?.image_url !== undefined
          ? String(req.body.image_url).trim() || existing.image_url
          : existing.image_url;

      const specsJson =
        req.body?.specs !== undefined || req.body?.specs_json !== undefined
          ? JSON.stringify(parseSpecs(req.body?.specs ?? req.body?.specs_json))
          : existing.specs_json;

      const galleryJson =
        req.body?.gallery !== undefined || req.body?.gallery_json !== undefined
          ? JSON.stringify(parseGallery(req.body?.gallery ?? req.body?.gallery_json, imageUrl))
          : existing.gallery_json || '[]';

      const variantsJson =
        req.body?.variant_groups !== undefined || req.body?.variants_json !== undefined
          ? JSON.stringify(parseVariantGroups(req.body?.variant_groups ?? req.body?.variants_json))
          : existing.variants_json || '[]';

      const slug =
        req.body?.slug !== undefined
          ? await ensureUniqueSlug(db, req.body.slug || name, id)
          : existing.slug;
      const sku =
        req.body?.sku !== undefined ? await ensureUniqueSku(db, req.body.sku, id) : existing.sku;
      const isFeatured =
        req.body?.is_featured !== undefined
          ? toSqlBool(req.body.is_featured, 0)
          : existing.is_featured;
      const isFlashSale =
        req.body?.is_flash_sale !== undefined
          ? toSqlBool(req.body.is_flash_sale, 0)
          : existing.is_flash_sale;
      const isActive =
        req.body?.is_active !== undefined ? toSqlBool(req.body.is_active, 1) : existing.is_active;

      await db.run(
        `
        UPDATE products SET
          sku = ?, name = ?, slug = ?, category_id = ?, short_desc = ?, description = ?,
          specs_json = ?, original_price = ?, sale_price = ?, stock = ?, rating = ?,
          warranty_months = ?, image_url = ?, gallery_json = ?, variants_json = ?,
          is_featured = ?, is_flash_sale = ?, is_active = ?, updated_at = datetime('now')
        WHERE id = ?
      `,
        [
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
          galleryJson,
          variantsJson,
          isFeatured,
          isFlashSale,
          isActive,
          id
        ]
      );

      const updated = await db.get(
        `
        SELECT p.*, c.name AS category_name, c.slug AS category_slug, c.icon AS category_icon
        FROM products p
        JOIN categories c ON c.id = p.category_id
        WHERE p.id = ?
      `,
        [id]
      );

      return res.json({
        product: formatProductRow(updated),
        message: 'Cập nhật sản phẩm thành công!'
      });
    })
  );

  router.delete(
    '/products/:id',
    asyncHandler(async (req, res) => {
      const id = Number(req.params.id);
      const existing = await db.get('SELECT id, name FROM products WHERE id = ?', [id]);
      if (!existing) {
        return res.status(404).json({ error: 'Không tìm thấy sản phẩm để xóa.' });
      }
      await db.run('DELETE FROM products WHERE id = ?', [id]);
      return res.json({ ok: true, id, message: `Đã xóa sản phẩm "${existing.name}".` });
    })
  );

  router.post(
    '/upload',
    upload.single('image'),
    asyncHandler(async (req, res) => {
      if (!req.file || !req.file.buffer) {
        return res.status(400).json({ error: 'Vui lòng chọn tệp ảnh hợp lệ để tải lên.' });
      }

      const ext = path.extname(req.file.originalname || '').toLowerCase();
      const safeExt = allowedExts.has(ext)
        ? ext
        : mimeToExt[String(req.file.mimetype).toLowerCase()] || '.jpg';
      const rand = crypto.randomBytes(6).toString('hex');
      const id = `img-${Date.now()}-${rand}${safeExt}`;
      const base64 = req.file.buffer.toString('base64');

      await db.run(
        'INSERT INTO media_assets (id, mime_type, data_base64, size_bytes) VALUES (?, ?, ?, ?)',
        [id, req.file.mimetype, base64, req.file.size]
      );

      return res.json({
        image_url: `/uploads/${id}`
      });
    })
  );

  // Orders CRUD
  router.get(
    '/orders',
    asyncHandler(async (req, res) => {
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

      const rows = await db.all(
        `SELECT * FROM orders WHERE ${conditions.join(' AND ')} ORDER BY created_at DESC, id DESC`,
        params
      );

      const [ordersWithItems, statusCounts] = await Promise.all([
        attachItems(db, rows),
        getOrderStatusCounts(db)
      ]);

      res.json({ orders: ordersWithItems, status_counts: statusCounts });
    })
  );

  router.get(
    '/orders/notifications',
    asyncHandler(async (req, res) => {
      const [latestRow, statusCounts, unreadChatRow, latestChatRow] = await Promise.all([
        db.get('SELECT MAX(id) AS latest_id FROM orders'),
        getOrderStatusCounts(db),
        db.get('SELECT COALESCE(SUM(unread_admin), 0) AS cnt FROM chat_conversations'),
        db.get("SELECT MAX(id) AS latest_id FROM chat_messages WHERE sender_type = 'customer'")
      ]);
      const latestId = Number(latestRow?.latest_id || 0);
      const latestChatMsgId = Number(latestChatRow?.latest_id || 0);
      const unreadChatCount = Number(unreadChatRow?.cnt || 0);
      const rawSince = req.query.since_id;
      const rawSinceChat = req.query.since_chat_msg_id;

      let newOrders = [];
      if (rawSince !== undefined && String(rawSince).trim() !== '') {
        const sinceId = Math.max(0, Number.parseInt(String(rawSince), 10) || 0);
        const newRows = await db.all(
          'SELECT * FROM orders WHERE id > ? ORDER BY id DESC LIMIT 10',
          [sinceId]
        );
        newOrders = await attachItems(db, newRows);
      }

      let newChatMessages = [];
      if (rawSinceChat !== undefined && String(rawSinceChat).trim() !== '') {
        const sinceChatId = Math.max(0, Number.parseInt(String(rawSinceChat), 10) || 0);
        newChatMessages = await db.all(
          `
          SELECT m.id, m.conversation_id, m.content, m.created_at,
                 c.customer_name, c.customer_phone
          FROM chat_messages m
          JOIN chat_conversations c ON c.id = m.conversation_id
          WHERE m.sender_type = 'customer' AND m.id > ?
          ORDER BY m.id DESC
          LIMIT 10
        `,
          [sinceChatId]
        );
      }

      res.json({
        latest_id: latestId,
        pending_count: statusCounts.pending,
        status_counts: statusCounts,
        new_orders: newOrders,
        unread_chat_count: unreadChatCount,
        latest_chat_msg_id: latestChatMsgId,
        new_chat_messages: newChatMessages
      });
    })
  );

  router.get(
    '/orders/:id',
    asyncHandler(async (req, res) => {
      const id = Number(req.params.id);
      const order = await db.get('SELECT * FROM orders WHERE id = ?', [id]);
      if (!order) {
        return res.status(404).json({ error: 'Không tìm thấy đơn hàng.' });
      }
      const [withItems] = await attachItems(db, [order]);
      return res.json({ order: withItems });
    })
  );

  router.put(
    '/orders/:id',
    asyncHandler(async (req, res) => {
      const id = Number(req.params.id);

      try {
        const updatedOrder = await db.transaction(async (tx) => {
          const existing = await tx.get('SELECT * FROM orders WHERE id = ?', [id]);
          if (!existing) {
            const err = new Error('Không tìm thấy đơn hàng.');
            err.statusCode = 404;
            throw err;
          }

          const newStatus =
            req.body?.status !== undefined ? String(req.body.status).trim() : existing.status;
          if (!VALID_STATUSES.includes(newStatus)) {
            const err = new Error('Trạng thái đơn hàng không hợp lệ.');
            err.statusCode = 400;
            throw err;
          }

          const customerName =
            req.body?.customer_name !== undefined
              ? String(req.body.customer_name).trim()
              : existing.customer_name;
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
            req.body?.customer_email !== undefined
              ? String(req.body.customer_email).trim()
              : existing.customer_email;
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
          const shippingCarrier =
            req.body?.shipping_carrier !== undefined
              ? String(req.body.shipping_carrier).trim().slice(0, 60)
              : existing.shipping_carrier || '';
          const trackingCode =
            req.body?.tracking_code !== undefined
              ? String(req.body.tracking_code).trim().toUpperCase().slice(0, 60)
              : existing.tracking_code || '';
          const sortingCode =
            req.body?.sorting_code !== undefined
              ? String(req.body.sorting_code).trim().toUpperCase().slice(0, 40)
              : existing.sorting_code || '';
          const weightGrams =
            req.body?.weight_grams !== undefined
              ? Math.max(50, Math.min(500000, toInt(req.body.weight_grams, 500)))
              : Math.max(50, Number(existing.weight_grams) || 500);
          const shippingFee =
            req.body?.shipping_fee !== undefined
              ? toInt(req.body.shipping_fee, 0)
              : existing.shipping_fee;
          const discountAmount =
            req.body?.discount_amount !== undefined
              ? toInt(req.body.discount_amount, 0)
              : existing.discount_amount;

          const items = await tx.all('SELECT * FROM order_items WHERE order_id = ?', [id]);
          if (existing.status !== 'cancelled' && newStatus === 'cancelled') {
            for (const item of items) {
              if (item.product_id) {
                await tx.run(
                  "UPDATE products SET stock = stock + ?, sold_count = MAX(0, sold_count - ?), updated_at = datetime('now') WHERE id = ?",
                  [item.quantity, item.quantity, item.product_id]
                );
              }
            }
          } else if (existing.status === 'cancelled' && newStatus !== 'cancelled') {
            for (const item of items) {
              if (item.product_id) {
                const prod = await tx.get('SELECT id, name, stock FROM products WHERE id = ?', [
                  item.product_id
                ]);
                if (prod) {
                  if (prod.stock < item.quantity) {
                    const err = new Error(
                      `Không thể khôi phục đơn vì "${prod.name}" chỉ còn ${prod.stock} sản phẩm trong kho.`
                    );
                    err.statusCode = 400;
                    throw err;
                  }
                  await tx.run(
                    "UPDATE products SET stock = stock - ?, sold_count = sold_count + ?, updated_at = datetime('now') WHERE id = ?",
                    [item.quantity, item.quantity, item.product_id]
                  );
                }
              }
            }
          }

          const totalAmount = Math.max(0, existing.subtotal - discountAmount + shippingFee);

          await tx.run(
            `
            UPDATE orders SET
              customer_name = ?,
              customer_phone = ?,
              customer_email = ?,
              shipping_address = ?,
              note = ?,
              shipping_carrier = ?,
              tracking_code = ?,
              sorting_code = ?,
              weight_grams = ?,
              shipping_fee = ?,
              discount_amount = ?,
              total_amount = ?,
              status = ?,
              updated_at = datetime('now')
            WHERE id = ?
          `,
            [
              customerName,
              customerPhone,
              customerEmail,
              shippingAddress,
              note,
              shippingCarrier,
              trackingCode,
              sortingCode,
              weightGrams,
              shippingFee,
              discountAmount,
              totalAmount,
              newStatus,
              id
            ]
          );

          const row = await tx.get('SELECT * FROM orders WHERE id = ?', [id]);
          const [withItems] = await attachItems(tx, [row]);
          return withItems;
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
    })
  );

  router.delete(
    '/orders/:id',
    asyncHandler(async (req, res) => {
      const id = Number(req.params.id);

      try {
        const deletedCode = await db.transaction(async (tx) => {
          const existing = await tx.get('SELECT id, order_code, status FROM orders WHERE id = ?', [
            id
          ]);
          if (!existing) {
            const err = new Error('Không tìm thấy đơn hàng để xóa.');
            err.statusCode = 404;
            throw err;
          }

          if (existing.status === 'pending' || existing.status === 'confirmed') {
            const items = await tx.all(
              'SELECT product_id, quantity FROM order_items WHERE order_id = ?',
              [id]
            );
            for (const item of items) {
              if (item.product_id) {
                await tx.run(
                  "UPDATE products SET stock = stock + ?, sold_count = MAX(0, sold_count - ?), updated_at = datetime('now') WHERE id = ?",
                  [item.quantity, item.quantity, item.product_id]
                );
              }
            }
          }

          await tx.run('DELETE FROM orders WHERE id = ?', [id]);
          return existing.order_code;
        });

        return res.json({ ok: true, id, message: `Đã xóa đơn hàng ${deletedCode}.` });
      } catch (err) {
        if (err.statusCode) {
          return res.status(err.statusCode).json({ error: err.message });
        }
        throw err;
      }
    })
  );

  return router;
}

module.exports = {
  createAdminRouter
};

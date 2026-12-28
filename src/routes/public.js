'use strict';

const express = require('express');
const {
  asyncHandler,
  normalizePhone,
  generateOrderCode,
  parseSpecs,
  calculateDiscountPercent,
  toInt,
  parseGallery,
  parseVariantGroups,
  buildProductImages,
  resolveProductVariantSelection
} = require('../utils/helpers');
const { sendPushToAllAdmins } = require('../webPush');

const FREE_SHIP_THRESHOLD = 500000;
const STANDARD_SHIPPING_FEE = 30000;

function formatProductRow(row) {
  if (!row) return null;
  const gallery = parseGallery(row.gallery_json, row.image_url);
  const variantGroups = parseVariantGroups(row.variants_json);
  const images = buildProductImages({
    image_url: row.image_url,
    gallery,
    variant_groups: variantGroups
  });
  return {
    id: row.id,
    sku: row.sku,
    name: row.name,
    slug: row.slug,
    category_id: row.category_id,
    category_name: row.category_name || '',
    category_slug: row.category_slug || '',
    category_icon: row.category_icon || '',
    short_desc: row.short_desc,
    description: row.description,
    specs: parseSpecs(row.specs_json),
    original_price: row.original_price,
    sale_price: row.sale_price,
    discount_percent: calculateDiscountPercent(row.original_price, row.sale_price),
    stock: row.stock,
    sold_count: row.sold_count,
    rating: row.rating,
    warranty_months: row.warranty_months,
    image_url: row.image_url,
    gallery,
    images,
    variant_groups: variantGroups,
    is_featured: Boolean(row.is_featured),
    is_flash_sale: Boolean(row.is_flash_sale),
    is_active: Boolean(row.is_active),
    created_at: row.created_at,
    updated_at: row.updated_at
  };
}

async function evaluateVoucher(db, rawCode, subtotal) {
  const code = String(rawCode || '').trim().toUpperCase();
  if (!code) {
    return { ok: false, status: 400, error: 'Vui lòng nhập mã giảm giá.' };
  }

  const voucher = await db.get(
    'SELECT * FROM vouchers WHERE UPPER(code) = ? AND is_active = 1',
    [code]
  );

  if (!voucher) {
    return { ok: false, status: 404, error: `Mã giảm giá "${code}" không tồn tại hoặc đã hết hạn.` };
  }

  if (subtotal < voucher.min_order) {
    return {
      ok: false,
      status: 400,
      error: `Mã ${voucher.code} áp dụng cho đơn từ ${voucher.min_order.toLocaleString('vi-VN')}₫.`
    };
  }

  let discountAmount = 0;
  let freeShipping = false;

  if (voucher.discount_type === 'percent') {
    discountAmount = Math.round((subtotal * voucher.discount_value) / 100);
    if (voucher.max_discount > 0) {
      discountAmount = Math.min(discountAmount, voucher.max_discount);
    }
    discountAmount = Math.min(discountAmount, subtotal);
  } else if (voucher.discount_type === 'fixed') {
    discountAmount = Math.min(subtotal, voucher.discount_value);
  } else if (voucher.discount_type === 'freeship') {
    freeShipping = true;
    discountAmount = 0;
  }

  return {
    ok: true,
    voucher: {
      code: voucher.code,
      discount_type: voucher.discount_type,
      discount_value: voucher.discount_value,
      min_order: voucher.min_order,
      max_discount: voucher.max_discount
    },
    discount_amount: discountAmount,
    free_shipping: freeShipping
  };
}

async function attachOrderItems(db, orders) {
  if (!orders.length) return [];
  const sql = `
    SELECT id, order_id, product_id, product_name, variant_label, product_image, unit_price, quantity, line_total
    FROM order_items
    WHERE order_id = ?
    ORDER BY id ASC
  `;
  const results = [];
  for (const order of orders) {
    const items = await db.all(sql, [order.id]);
    results.push({ ...order, items });
  }
  return results;
}

function createPublicRouter(db, options = {}) {
  const router = express.Router();
  const adminPath = options.adminPath || '/nj-portal-quan-tri';
  const protectAction = options.requireHumanApi
    ? options.requireHumanApi(db)
    : (_req, _res, next) => next();

  router.get(
    '/health',
    asyncHandler(async (_req, res) => {
      const check = await db.get('SELECT 1 AS ok');
      res.json({
        status: 'ok',
        service: 'nhok-jin-shop',
        node: process.version,
        db: check && check.ok === 1 ? 'connected' : 'error',
        storage: db.mode,
        timestamp: new Date().toISOString()
      });
    })
  );

  router.get(
    '/categories',
    asyncHandler(async (_req, res) => {
      const rows = await db.all(`
        SELECT c.id, c.name, c.slug, c.icon, c.sort_order,
               COUNT(CASE WHEN p.is_active = 1 THEN 1 END) AS product_count
        FROM categories c
        LEFT JOIN products p ON p.category_id = c.id
        GROUP BY c.id
        ORDER BY c.sort_order ASC, c.id ASC
      `);
      res.json({ categories: rows });
    })
  );

  router.get(
    '/products',
    asyncHandler(async (req, res) => {
      const conditions = ['p.is_active = 1'];
      const params = [];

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

      const search = String(req.query.search || '').trim();
      const normalizeText = (s) =>
        String(s || '')
          .toLowerCase()
          .replace(/đ/g, 'd')
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .replace(/\s+/g, ' ')
          .trim();

      if (req.query.flash_sale === '1' || req.query.flash_sale === 'true') {
        conditions.push('p.is_flash_sale = 1');
      }

      if (req.query.featured === '1' || req.query.featured === 'true') {
        conditions.push('p.is_featured = 1');
      }

      if (req.query.on_sale === '1' || req.query.on_sale === 'true') {
        conditions.push('p.original_price > p.sale_price');
      }

      const sortMap = {
        featured: 'p.is_featured DESC, p.is_flash_sale DESC, p.sold_count DESC, p.id DESC',
        discount:
          'CASE WHEN p.original_price > 0 THEN CAST((p.original_price - p.sale_price) AS REAL) / p.original_price ELSE 0 END DESC, p.sold_count DESC',
        price_asc: 'p.sale_price ASC, p.id DESC',
        price_desc: 'p.sale_price DESC, p.id DESC',
        newest: 'p.created_at DESC, p.id DESC',
        bestseller: 'p.sold_count DESC, p.id DESC'
      };
      const sortKey = String(req.query.sort || 'featured');
      const orderBy = sortMap[sortKey] || sortMap.featured;

      const sql = `
        SELECT p.*, c.name AS category_name, c.slug AS category_slug, c.icon AS category_icon
        FROM products p
        JOIN categories c ON c.id = p.category_id
        WHERE ${conditions.join(' AND ')}
        ORDER BY ${orderBy}
      `;
      let rows = await db.all(sql, params);
      if (search) {
        const tokens = normalizeText(search).split(' ').filter(Boolean);
        if (tokens.length > 0) {
          rows = rows.filter((r) => {
            const haystack = normalizeText(
              `${r.name} ${r.sku} ${r.short_desc} ${r.description} ${r.category_name}`
            );
            return tokens.every((tok) => haystack.includes(tok));
          });
        }
      }
      const products = rows.map(formatProductRow);
      res.json({ products, total: products.length });
    })
  );

  router.get(
    '/products/:idOrSlug',
    asyncHandler(async (req, res) => {
      const key = String(req.params.idOrSlug || '').trim();
      const sql = `
        SELECT p.*, c.name AS category_name, c.slug AS category_slug, c.icon AS category_icon
        FROM products p
        JOIN categories c ON c.id = p.category_id
        WHERE p.is_active = 1 AND (p.id = ? OR p.slug = ?)
        LIMIT 1
      `;
      const numericId = /^\d+$/.test(key) ? Number(key) : -1;
      const row = await db.get(sql, [numericId, key]);
      if (!row) {
        return res.status(404).json({ error: 'Không tìm thấy sản phẩm.' });
      }
      return res.json({ product: formatProductRow(row) });
    })
  );

  router.get(
    '/vouchers',
    asyncHandler(async (_req, res) => {
      const vouchers = await db.all(
        'SELECT code, discount_type, discount_value, min_order, max_discount FROM vouchers WHERE is_active = 1 ORDER BY id ASC'
      );
      res.json({ vouchers });
    })
  );

  router.post(
    '/vouchers/validate',
    asyncHandler(async (req, res) => {
      const code = req.body?.code;
      const subtotal = toInt(req.body?.subtotal, 0);
      const result = await evaluateVoucher(db, code, subtotal);
      if (!result.ok) {
        return res.status(result.status).json({ error: result.error });
      }
      const baseShipping =
        subtotal >= FREE_SHIP_THRESHOLD || result.free_shipping ? 0 : STANDARD_SHIPPING_FEE;
      return res.json({
        valid: true,
        voucher: result.voucher,
        discount_amount: result.discount_amount,
        free_shipping: result.free_shipping,
        shipping_fee: baseShipping,
        total_preview: Math.max(0, subtotal - result.discount_amount + baseShipping)
      });
    })
  );

  router.post(
    '/orders',
    protectAction,
    asyncHandler(async (req, res) => {
      const customerName = String(req.body?.customer_name || '').trim();
      const customerPhone = normalizePhone(req.body?.customer_phone);
      const customerEmail = String(req.body?.customer_email || '').trim();
      const shippingAddress = String(req.body?.shipping_address || '').trim();
      const note = String(req.body?.note || '').trim();
      const voucherCodeRaw = String(req.body?.voucher_code || '')
        .trim()
        .toUpperCase();
      const rawItems = Array.isArray(req.body?.items) ? req.body.items : [];

      if (customerName.length < 2) {
        return res
          .status(400)
          .json({ error: 'Vui lòng nhập họ tên người nhận (tối thiểu 2 ký tự).' });
      }
      if (!customerPhone) {
        return res
          .status(400)
          .json({ error: 'Số điện thoại không hợp lệ (ví dụ: 0901234567).' });
      }
      if (shippingAddress.length < 8) {
        return res
          .status(400)
          .json({ error: 'Vui lòng nhập địa chỉ giao hàng chi tiết (tối thiểu 8 ký tự).' });
      }
      if (rawItems.length === 0) {
        return res.status(400).json({ error: 'Giỏ hàng đang trống. Vui lòng chọn sản phẩm.' });
      }

      const normalizedItems = [];
      const qtyCheckMap = new Map();
      for (const item of rawItems) {
        const productId = Number(item?.product_id);
        const quantity = Number(item?.quantity);
        if (
          !Number.isInteger(productId) ||
          productId <= 0 ||
          !Number.isInteger(quantity) ||
          quantity < 1 ||
          quantity > 50
        ) {
          return res.status(400).json({ error: 'Số lượng sản phẩm không hợp lệ (từ 1 đến 50).' });
        }
        const prev = qtyCheckMap.get(productId) || 0;
        if (prev + quantity > 50) {
          return res
            .status(400)
            .json({ error: 'Mỗi sản phẩm tối đa 50 chiếc trong một đơn hàng.' });
        }
        qtyCheckMap.set(productId, prev + quantity);
        normalizedItems.push({
          productId,
          quantity,
          variant_label: item?.variant_label,
          selected_options: item?.selected_options
        });
      }

      try {
        const createdOrder = await db.transaction(async (tx) => {
          const productCache = new Map();
          const productQtyMap = new Map();
          const lineMap = new Map();

          for (const item of normalizedItems) {
            let product = productCache.get(item.productId);
            if (!product) {
              product = await tx.get(
                'SELECT * FROM products WHERE id = ? AND is_active = 1',
                [item.productId]
              );
              if (!product) {
                const err = new Error('Sản phẩm trong giỏ không còn kinh doanh.');
                err.statusCode = 400;
                throw err;
              }
              productCache.set(item.productId, product);
            }

            const resolved = resolveProductVariantSelection(product, item);
            if (!resolved.ok) {
              const err = new Error(resolved.error);
              err.statusCode = 400;
              throw err;
            }

            productQtyMap.set(product.id, (productQtyMap.get(product.id) || 0) + item.quantity);

            const lineKey = `${product.id}::${resolved.variantLabel}`;
            const prevLine = lineMap.get(lineKey);
            if (prevLine) {
              prevLine.quantity += item.quantity;
              prevLine.lineTotal = prevLine.unitPrice * prevLine.quantity;
            } else {
              lineMap.set(lineKey, {
                product,
                variantLabel: resolved.variantLabel,
                unitPrice: resolved.unitPrice,
                imageUrl: resolved.imageUrl,
                quantity: item.quantity,
                lineTotal: resolved.unitPrice * item.quantity
              });
            }
          }

          for (const [productId, totalQty] of productQtyMap.entries()) {
            const product = productCache.get(productId);
            if (product.stock < totalQty) {
              const err = new Error(
                product.stock === 0
                  ? `Sản phẩm "${product.name}" hiện đã hết hàng.`
                  : `Sản phẩm "${product.name}" chỉ còn ${product.stock} sản phẩm trong kho.`
              );
              err.statusCode = 400;
              throw err;
            }
          }

          const resolvedItems = Array.from(lineMap.values());
          const subtotal = resolvedItems.reduce((sum, entry) => sum + entry.lineTotal, 0);

          let discountAmount = 0;
          let freeShippingByVoucher = false;
          let appliedVoucherCode = '';

          if (voucherCodeRaw) {
            const vCheck = await evaluateVoucher(tx, voucherCodeRaw, subtotal);
            if (!vCheck.ok) {
              const err = new Error(vCheck.error);
              err.statusCode = vCheck.status;
              throw err;
            }
            discountAmount = vCheck.discount_amount;
            freeShippingByVoucher = vCheck.free_shipping;
            appliedVoucherCode = vCheck.voucher.code;
          }

          const shippingFee =
            subtotal >= FREE_SHIP_THRESHOLD || freeShippingByVoucher
              ? 0
              : STANDARD_SHIPPING_FEE;
          const totalAmount = Math.max(0, subtotal - discountAmount + shippingFee);
          const orderCode = await generateOrderCode(tx);

          const orderRes = await tx.run(
            `
            INSERT INTO orders (
              order_code, customer_name, customer_phone, customer_email,
              shipping_address, note, subtotal, discount_amount, shipping_fee,
              total_amount, voucher_code, payment_method, status
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'COD', 'pending')
          `,
            [
              orderCode,
              customerName,
              customerPhone,
              customerEmail,
              shippingAddress,
              note,
              subtotal,
              discountAmount,
              shippingFee,
              totalAmount,
              appliedVoucherCode
            ]
          );

          const orderId = Number(orderRes.lastInsertRowid);
          for (const entry of resolvedItems) {
            await tx.run(
              `
              INSERT INTO order_items (
                order_id, product_id, product_name, variant_label, product_image, unit_price, quantity, line_total
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            `,
              [
                orderId,
                entry.product.id,
                entry.product.name,
                entry.variantLabel,
                entry.imageUrl,
                entry.unitPrice,
                entry.quantity,
                entry.lineTotal
              ]
            );
          }

          for (const [productId, totalQty] of productQtyMap.entries()) {
            await tx.run(
              `
              UPDATE products
              SET stock = stock - ?, sold_count = sold_count + ?, updated_at = datetime('now')
              WHERE id = ?
            `,
              [totalQty, totalQty, productId]
            );
          }

          const orderRow = await tx.get('SELECT * FROM orders WHERE id = ?', [orderId]);
          const [withItems] = await attachOrderItems(tx, [orderRow]);
          return withItems;
        });

        const firstItemName = createdOrder.items?.[0]?.product_name || 'Sản phẩm mới';
        const totalStr = `${Math.max(0, Math.round(Number(createdOrder.total_amount) || 0)).toLocaleString('vi-VN')}₫`;
        sendPushToAllAdmins(db, {
          kind: 'order',
          orderId: createdOrder.id,
          orderCode: createdOrder.order_code,
          title: `🔔 Đơn hàng mới ${createdOrder.order_code}`,
          body: `${createdOrder.customer_name} (${createdOrder.customer_phone}) · ${totalStr} — ${firstItemName}`,
          url: `${adminPath}?tab=orders&order_id=${createdOrder.id}`,
          tag: `nj-order-${createdOrder.id}`
        }).catch(() => {});

        return res.status(201).json({
          order: createdOrder,
          message: 'Đặt hàng COD thành công! Nhok Jin Shop sẽ liên hệ xác nhận sớm nhất.'
        });
      } catch (err) {
        if (err.statusCode) {
          return res.status(err.statusCode).json({ error: err.message });
        }
        throw err;
      }
    })
  );

  router.get(
    '/orders/track',
    protectAction,
    asyncHandler(async (req, res) => {
      const rawQuery = String(req.query.q || '').trim();
      if (rawQuery.length < 6) {
        return res.status(400).json({
          error: 'Vui lòng nhập mã đơn hàng (VD: NJ-...) hoặc số điện thoại (tối thiểu 6 ký tự).'
        });
      }

      const upperCode = rawQuery.toUpperCase();
      const normalizedPhone = normalizePhone(rawQuery);

      let rows = [];
      if (normalizedPhone) {
        rows = await db.all(
          `
          SELECT * FROM orders
          WHERE UPPER(order_code) = ? OR UPPER(tracking_code) = ? OR customer_phone = ?
          ORDER BY created_at DESC, id DESC
          LIMIT 10
        `,
          [upperCode, upperCode, normalizedPhone]
        );
      } else {
        rows = await db.all(
          `
          SELECT * FROM orders
          WHERE UPPER(order_code) = ? OR UPPER(tracking_code) = ?
          ORDER BY created_at DESC, id DESC
          LIMIT 10
        `,
          [upperCode, upperCode]
        );
      }

      return res.json({
        orders: await attachOrderItems(db, rows),
        query: rawQuery
      });
    })
  );

  return router;
}

module.exports = {
  createPublicRouter,
  formatProductRow
};

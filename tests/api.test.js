'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { createApp } = require('../server');

let tmpDir;
let app;
let server;
let baseUrl;
let adminCookie = '';

async function reqJson(urlPath, { method = 'GET', body, cookie } = {}) {
  const headers = {};
  let payload;
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  if (cookie) {
    headers.Cookie = cookie;
  }
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers,
    body: payload
  });
  const data = await res.json();
  return { status: res.status, headers: res.headers, data };
}

test.before(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nhok-jin-test-'));
  const dbPath = path.join(tmpDir, 'test.sqlite');
  process.env.UPLOADS_DIR = path.join(tmpDir, 'uploads');
  app = createApp(dbPath);
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

test.after(async () => {
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  if (app) {
    app.locals.close();
  }
  if (tmpDir && fs.existsSync(tmpDir)) {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('1. Health, categories, and catalog filtering/sorting', async () => {
  const health = await reqJson('/api/health');
  assert.equal(health.status, 200);
  assert.equal(health.data.status, 'ok');
  assert.equal(health.data.db, 'connected');
  assert.match(health.data.node, /^v22\./);

  const cats = await reqJson('/api/categories');
  assert.equal(cats.status, 200);
  assert.equal(cats.data.categories.length, 5);

  const allProds = await reqJson('/api/products');
  assert.equal(allProds.status, 200);
  assert.equal(allProds.data.products.length, 10);

  const flashProds = await reqJson('/api/products?flash_sale=1');
  assert.equal(flashProds.status, 200);
  assert.ok(flashProds.data.products.length >= 4);
  assert.ok(flashProds.data.products.every((p) => p.is_flash_sale === true));

  const sortedAsc = await reqJson('/api/products?sort=price_asc');
  for (let i = 1; i < sortedAsc.data.products.length; i++) {
    assert.ok(sortedAsc.data.products[i].sale_price >= sortedAsc.data.products[i - 1].sale_price);
  }

  const searchRes = await reqJson('/api/products?search=GaN');
  assert.equal(searchRes.status, 200);
  assert.ok(searchRes.data.products.some((p) => p.sku === 'NJ-PK-004'));

  const detail = await reqJson('/api/products/tai-nghe-bluetooth-nhok-jin-pro-x-anc');
  assert.equal(detail.status, 200);
  assert.ok(Array.isArray(detail.data.product.specs));
  assert.ok(detail.data.product.specs.length >= 4);
});

test('2. Voucher validation rules', async () => {
  const valid = await reqJson('/api/vouchers/validate', {
    method: 'POST',
    body: { code: 'nhokjin10', subtotal: 890000 }
  });
  assert.equal(valid.status, 200);
  assert.equal(valid.data.valid, true);
  assert.equal(valid.data.discount_amount, 89000);
  assert.equal(valid.data.shipping_fee, 0);

  const belowMin = await reqJson('/api/vouchers/validate', {
    method: 'POST',
    body: { code: 'NHOKJIN10', subtotal: 100000 }
  });
  assert.equal(belowMin.status, 400);

  const invalid = await reqJson('/api/vouchers/validate', {
    method: 'POST',
    body: { code: 'NOT_EXIST', subtotal: 500000 }
  });
  assert.equal(invalid.status, 404);
});

test('3. COD order creation, stock enforcement, and tracking', async () => {
  const prodsRes = await reqJson('/api/products');
  const earbuds = prodsRes.data.products.find((p) => p.sku === 'NJ-AT-001');
  const initialStock = earbuds.stock;

  // Reject bad phone
  const badPhone = await reqJson('/api/orders', {
    method: 'POST',
    body: {
      customer_name: 'Khách Test',
      customer_phone: '123',
      shipping_address: '123 Đường Lê Lợi, Quận 1, TP.HCM',
      items: [{ product_id: earbuds.id, quantity: 1 }]
    }
  });
  assert.equal(badPhone.status, 400);

  // Valid COD order with voucher
  const created = await reqJson('/api/orders', {
    method: 'POST',
    body: {
      customer_name: 'Nguyễn Minh Tuấn',
      customer_phone: '+84 918 223 344',
      customer_email: 'tuan@example.com',
      shipping_address: '250 Võ Văn Ngân, Thủ Đức, TP.HCM',
      note: 'Giao giờ hành chính',
      voucher_code: 'NHOKJIN10',
      items: [{ product_id: earbuds.id, quantity: 2 }]
    }
  });
  assert.equal(created.status, 201);
  const ord = created.data.order;
  assert.match(ord.order_code, /^NJ-\d{8}-[A-Z0-9]{4}$/);
  assert.equal(ord.customer_phone, '0918223344');
  assert.equal(ord.subtotal, earbuds.sale_price * 2);
  assert.equal(ord.discount_amount, 150000); // capped at max_discount
  assert.equal(ord.shipping_fee, 0);
  assert.equal(ord.total_amount, earbuds.sale_price * 2 - 150000);
  assert.equal(ord.payment_method, 'COD');
  assert.equal(ord.status, 'pending');

  // Verify stock decremented
  const afterProd = await reqJson(`/api/products/${earbuds.id}`);
  assert.equal(afterProd.data.product.stock, initialStock - 2);

  // Reject exceeding stock
  const overStock = await reqJson('/api/orders', {
    method: 'POST',
    body: {
      customer_name: 'Khách Over',
      customer_phone: '0918223344',
      shipping_address: '123 Nguyễn Huệ, Quận 1, TP.HCM',
      items: [{ product_id: earbuds.id, quantity: 50 }]
    }
  });
  assert.equal(overStock.status, 400);

  // Track by order_code and phone
  const byCode = await reqJson(`/api/orders/track?q=${encodeURIComponent(ord.order_code)}`);
  assert.equal(byCode.status, 200);
  assert.equal(byCode.data.orders.length, 1);
  assert.equal(byCode.data.orders[0].items.length, 1);

  const byPhone = await reqJson('/api/orders/track?q=0918223344');
  assert.equal(byPhone.status, 200);
  assert.ok(byPhone.data.orders.some((o) => o.order_code === ord.order_code));

  const tooShort = await reqJson('/api/orders/track?q=123');
  assert.equal(tooShort.status, 400);
});

test('4. Admin auth guard and login session', async () => {
  const unauth = await reqJson('/api/admin/stats');
  assert.equal(unauth.status, 401);

  const badLogin = await reqJson('/api/admin/login', {
    method: 'POST',
    body: { username: 'admin', password: 'wrong-password' }
  });
  assert.equal(badLogin.status, 401);

  const goodLogin = await reqJson('/api/admin/login', {
    method: 'POST',
    body: { username: 'admin', password: 'admin123' }
  });
  assert.equal(goodLogin.status, 200);
  assert.equal(goodLogin.data.admin.username, 'admin');

  const setCookie = goodLogin.headers.get('set-cookie');
  assert.ok(setCookie && setCookie.includes('nj_admin_session='));
  adminCookie = setCookie.split(';')[0];

  const me = await reqJson('/api/admin/me', { cookie: adminCookie });
  assert.equal(me.status, 200);
  assert.equal(me.data.admin.username, 'admin');
});

test('5. Admin product upload, CRUD, and safe delete preserving historical order items', async () => {
  // Multipart upload test (1x1 PNG)
  const pngBytes = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'base64'
  );
  const form = new FormData();
  form.append('image', new Blob([pngBytes], { type: 'image/png' }), 'sample.png');

  const uploadRes = await fetch(`${baseUrl}/api/admin/upload`, {
    method: 'POST',
    headers: { Cookie: adminCookie },
    body: form
  });
  assert.equal(uploadRes.status, 200);
  const uploadData = await uploadRes.json();
  assert.match(uploadData.image_url, /^\/uploads\/prod-.*\.png$/);

  // Verify uploaded static file is served
  const staticCheck = await fetch(`${baseUrl}${uploadData.image_url}`);
  assert.equal(staticCheck.status, 200);

  // Create product
  const createdProd = await reqJson('/api/admin/products', {
    method: 'POST',
    cookie: adminCookie,
    body: {
      name: 'Quạt tích điện Mini Nhok Jin Turbo',
      category_id: 4,
      original_price: 550000,
      sale_price: 390000,
      stock: 15,
      warranty_months: 12,
      short_desc: 'Pin 5000mAh chạy liên tục 12 giờ.',
      specs: 'Pin: 5000mAh\nCổng sạc: USB-C',
      image_url: uploadData.image_url,
      is_flash_sale: true,
      is_featured: true,
      is_active: true
    }
  });
  assert.equal(createdProd.status, 201);
  const prod = createdProd.data.product;
  assert.equal(prod.discount_percent, 29);
  assert.equal(prod.specs.length, 2);

  // Update product
  const updatedProd = await reqJson(`/api/admin/products/${prod.id}`, {
    method: 'PUT',
    cookie: adminCookie,
    body: {
      sale_price: 350000,
      stock: 12
    }
  });
  assert.equal(updatedProd.status, 200);
  assert.equal(updatedProd.data.product.sale_price, 350000);
  assert.equal(updatedProd.data.product.stock, 12);

  // Create an order with this product, then delete the product
  const ordRes = await reqJson('/api/orders', {
    method: 'POST',
    body: {
      customer_name: 'Trần Hữu Phước',
      customer_phone: '0944556677',
      shipping_address: '99 Pasteur, Quận 1, TP.HCM',
      items: [{ product_id: prod.id, quantity: 1 }]
    }
  });
  assert.equal(ordRes.status, 201);
  const orderCode = ordRes.data.order.order_code;

  const delProd = await reqJson(`/api/admin/products/${prod.id}`, {
    method: 'DELETE',
    cookie: adminCookie
  });
  assert.equal(delProd.status, 200);

  // Historical order still retains snapshot item details
  const trackAfterDelete = await reqJson(`/api/orders/track?q=${encodeURIComponent(orderCode)}`);
  assert.equal(trackAfterDelete.status, 200);
  assert.equal(trackAfterDelete.data.orders[0].items[0].product_name, 'Quạt tích điện Mini Nhok Jin Turbo');
  assert.equal(trackAfterDelete.data.orders[0].items[0].product_id, null);
});

test('6. Admin stats, order status transitions, stock restore, and deletion', async () => {
  const beforeStats = await reqJson('/api/admin/stats?days=7', { cookie: adminCookie });
  assert.equal(beforeStats.status, 200);
  assert.equal(beforeStats.data.revenueByDay.length, 7);
  const prevDeliveredRev = beforeStats.data.summary.deliveredRevenue;

  const ordersRes = await reqJson('/api/admin/orders?status=pending', { cookie: adminCookie });
  assert.equal(ordersRes.status, 200);
  assert.ok(ordersRes.data.orders.length >= 2);
  const targetOrder = ordersRes.data.orders[0];

  // Mark delivered -> revenue must rise
  const markDelivered = await reqJson(`/api/admin/orders/${targetOrder.id}`, {
    method: 'PUT',
    cookie: adminCookie,
    body: { status: 'delivered', shipping_fee: 0 }
  });
  assert.equal(markDelivered.status, 200);

  const afterStats = await reqJson('/api/admin/stats?days=7', { cookie: adminCookie });
  assert.equal(
    afterStats.data.summary.deliveredRevenue,
    prevDeliveredRev + markDelivered.data.order.total_amount
  );

  // Cancel another order -> stock must be restored
  const pendingOrder = ordersRes.data.orders[1];
  const itemPid = pendingOrder.items.find((i) => i.product_id)?.product_id;
  if (itemPid) {
    const qty = pendingOrder.items.find((i) => i.product_id === itemPid).quantity;
    const stockBeforeCancel = (await reqJson(`/api/products/${itemPid}`)).data.product.stock;

    const cancelRes = await reqJson(`/api/admin/orders/${pendingOrder.id}`, {
      method: 'PUT',
      cookie: adminCookie,
      body: { status: 'cancelled' }
    });
    assert.equal(cancelRes.status, 200);

    const stockAfterCancel = (await reqJson(`/api/products/${itemPid}`)).data.product.stock;
    assert.equal(stockAfterCancel, stockBeforeCancel + qty);
  }

  // Delete order
  const delRes = await reqJson(`/api/admin/orders/${pendingOrder.id}`, {
    method: 'DELETE',
    cookie: adminCookie
  });
  assert.equal(delRes.status, 200);
});

test('7. Admin password change enforces new credentials', async () => {
  const badCurr = await reqJson('/api/admin/password', {
    method: 'PUT',
    cookie: adminCookie,
    body: {
      currentPassword: 'wrong',
      newPassword: 'newpass456',
      confirmPassword: 'newpass456'
    }
  });
  assert.equal(badCurr.status, 400);

  const changeOk = await reqJson('/api/admin/password', {
    method: 'PUT',
    cookie: adminCookie,
    body: {
      currentPassword: 'admin123',
      newPassword: 'newpass456',
      confirmPassword: 'newpass456'
    }
  });
  assert.equal(changeOk.status, 200);

  const oldLogin = await reqJson('/api/admin/login', {
    method: 'POST',
    body: { username: 'admin', password: 'admin123' }
  });
  assert.equal(oldLogin.status, 401);

  const newLogin = await reqJson('/api/admin/login', {
    method: 'POST',
    body: { username: 'admin', password: 'newpass456' }
  });
  assert.equal(newLogin.status, 200);
});

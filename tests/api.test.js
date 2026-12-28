'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { createApp } = require('../server');
const { initDb, normalizeTursoUrl } = require('../src/db');

let tmpDir;
let app;
let server;
let baseUrl;
let humanCookie = '';
let adminCookie = '';
let earbudsProd = null;
let ganChargerProd = null;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function combinedCookies(extra) {
  return [humanCookie, extra].filter(Boolean).join('; ');
}

async function reqJson(urlPath, { method = 'GET', body, cookie, useHuman = true } = {}) {
  const headers = {};
  let payload;
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const cookieHeader = useHuman ? combinedCookies(cookie) : cookie;
  if (cookieHeader) {
    headers.Cookie = cookieHeader;
  }
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers,
    body: payload,
    redirect: 'manual'
  });
  const text = await res.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  return { status: res.status, headers: res.headers, data };
}

test.before(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nhok-jin-test-'));
  const dbPath = path.join(tmpDir, 'test.sqlite');
  process.env.UPLOADS_DIR = path.join(tmpDir, 'uploads');
  app = await createApp(dbPath);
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

test('0. Anti-bot gate, clean empty store start, normalizeTursoUrl, and hidden /admin', async () => {
  assert.equal(normalizeTursoUrl('  "turso://myshop-user.turso.io"  '), 'libsql://myshop-user.turso.io');
  assert.equal(normalizeTursoUrl('libsql://shop-user.turso.io'), 'libsql://shop-user.turso.io');

  // Health endpoint remains open for Render
  const health = await reqJson('/api/health', { useHuman: false });
  assert.equal(health.status, 200);
  assert.equal(health.data.status, 'ok');
  assert.equal(health.data.db, 'connected');
  assert.equal(health.data.storage, 'local');
  assert.match(health.data.node, /^v22\./);

  // Storefront root, robots.txt, sitemap.xml, and read-only catalog APIs are open for Googlebot
  const crawlHome = await reqJson('/', { useHuman: false });
  assert.equal(crawlHome.status, 200);
  assert.match(crawlHome.data, /rel="canonical"/);
  assert.match(crawlHome.data, /property="og:title"/);
  assert.match(crawlHome.data, /application\/ld\+json/);
  assert.match(crawlHome.data, /"@type":"Store"/);
  assert.equal(crawlHome.data.includes('/admin'), false);
  assert.equal(crawlHome.data.includes('Quản trị'), false);
  assert.equal(crawlHome.data.includes('Tai nghe Bluetooth Nhok Jin Pro X ANC'), false);
  assert.equal(crawlHome.data.includes('NJ-20261214-1001'), false);
  assert.equal(crawlHome.data.includes('/images/products/'), false);

  const robotsRes = await reqJson('/robots.txt', { useHuman: false });
  assert.equal(robotsRes.status, 200);
  assert.match(robotsRes.headers.get('content-type') || '', /text\/plain/);
  assert.match(robotsRes.data, /Allow: \/san-pham\//);
  assert.match(robotsRes.data, /Sitemap: http:\/\/127\.0\.0\.1:\d+\/sitemap\.xml/);
  assert.equal(robotsRes.data.includes('/nj-portal-quan-tri'), false);

  const sitemapRes = await reqJson('/sitemap.xml', { useHuman: false });
  assert.equal(sitemapRes.status, 200);
  assert.match(sitemapRes.headers.get('content-type') || '', /application\/xml/);
  assert.match(sitemapRes.data, /<urlset xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/);
  assert.match(sitemapRes.data, /<loc>http:\/\/127\.0\.0\.1:\d+\/<\/loc>/);

  const openProducts = await reqJson('/api/products', { useHuman: false });
  assert.equal(openProducts.status, 200);
  assert.equal(openProducts.data.products.length, 0);

  // Unverified visitor to private admin portal is redirected to /verify
  const unverifiedAdmin = await reqJson('/nj-portal-quan-tri', { useHuman: false });
  assert.equal(unverifiedAdmin.status, 302);
  assert.equal(unverifiedAdmin.headers.get('location'), '/verify?next=%2Fnj-portal-quan-tri');

  const verifyPage = await reqJson('/verify', { useHuman: false });
  assert.equal(verifyPage.status, 200);
  assert.match(verifyPage.data, /Xác minh bảo mật/);

  // Unverified spam-sensitive requests (COD order submit, order track, admin API) blocked with 403
  const blockedOrder = await reqJson('/api/orders', {
    useHuman: false,
    method: 'POST',
    body: { customer_name: 'Bot', items: [] }
  });
  assert.equal(blockedOrder.status, 403);
  assert.equal(blockedOrder.data.require_verification, true);

  const blockedTrack = await reqJson('/api/orders/track?q=NJ-TEST123', { useHuman: false });
  assert.equal(blockedTrack.status, 403);
  assert.equal(blockedTrack.data.require_verification, true);

  const blockedAdminApi = await reqJson('/api/admin/stats', { useHuman: false });
  assert.equal(blockedAdminApi.status, 403);
  assert.equal(blockedAdminApi.data.require_verification, true);

  // Tampered cookie rejected on protected tracking & admin APIs
  const tamperedRes = await reqJson('/api/orders/track?q=NJ-TEST123', {
    useHuman: false,
    cookie:
      'nj_human_verified=9999999999999.0000000000000000000000000000000000000000000000000000000000000000'
  });
  assert.equal(tamperedRes.status, 403);

  // Honeypot filled rejected
  const ch1 = await reqJson('/api/bot-guard/challenge', { useHuman: false });
  assert.equal(ch1.status, 200);
  await sleep(380);
  const hpRes = await reqJson('/api/bot-guard/verify', {
    useHuman: false,
    method: 'POST',
    body: {
      challengeId: ch1.data.challengeId,
      website: 'http://spam.bot',
      mode: 'slider',
      position: ch1.data.targetPercent,
      trace: [0, 20, 45, ch1.data.targetPercent]
    }
  });
  assert.equal(hpRes.status, 400);

  // Too fast submission rejected & single-use consumed
  const ch2 = await reqJson('/api/bot-guard/challenge', { useHuman: false });
  const fastRes = await reqJson('/api/bot-guard/verify', {
    useHuman: false,
    method: 'POST',
    body: {
      challengeId: ch2.data.challengeId,
      mode: 'slider',
      position: ch2.data.targetPercent,
      trace: [0, 25, 50, ch2.data.targetPercent]
    }
  });
  assert.equal(fastRes.status, 400);

  // Wrong slider position rejected & challenge consumed
  const ch3 = await reqJson('/api/bot-guard/challenge', { useHuman: false });
  await sleep(380);
  const wrongPos = await reqJson('/api/bot-guard/verify', {
    useHuman: false,
    method: 'POST',
    body: {
      challengeId: ch3.data.challengeId,
      mode: 'slider',
      position: 10,
      trace: [0, 4, 8, 10]
    }
  });
  assert.equal(wrongPos.status, 400);

  // Replay of consumed challenge rejected
  const replayRes = await reqJson('/api/bot-guard/verify', {
    useHuman: false,
    method: 'POST',
    body: {
      challengeId: ch3.data.challengeId,
      mode: 'slider',
      position: ch3.data.targetPercent,
      trace: [0, 25, 50, ch3.data.targetPercent]
    }
  });
  assert.equal(replayRes.status, 400);

  // Valid slider verification succeeds and issues signed cookie
  const ch4 = await reqJson('/api/bot-guard/challenge', { useHuman: false });
  await sleep(380);
  const passRes = await reqJson('/api/bot-guard/verify', {
    useHuman: false,
    method: 'POST',
    body: {
      challengeId: ch4.data.challengeId,
      mode: 'slider',
      position: ch4.data.targetPercent,
      trace: [0, 18, 42, ch4.data.targetPercent],
      next: '/'
    }
  });
  assert.equal(passRes.status, 200);
  assert.equal(passRes.data.ok, true);
  assert.equal(passRes.data.redirect, '/');

  const rawHumanCookie = passRes.headers.get('set-cookie');
  assert.ok(rawHumanCookie && rawHumanCookie.includes('nj_human_verified='));
  assert.ok(rawHumanCookie.includes('HttpOnly'));
  humanCookie = rawHumanCookie.split(';')[0];

  // Storefront loads cleanly with ZERO hardcoded demo products or /admin links
  const homeRes = await reqJson('/');
  assert.equal(homeRes.status, 200);
  assert.match(homeRes.data, /NHOK JIN SHOP/);
  assert.equal(homeRes.data.includes('/admin'), false);
  assert.equal(homeRes.data.includes('Quản trị'), false);
  assert.equal(homeRes.data.includes('Tai nghe Bluetooth Nhok Jin Pro X ANC'), false);
  assert.equal(homeRes.data.includes('NJ-20261214-1001'), false);
  assert.equal(homeRes.data.includes('/images/products/'), false);

  // Fresh database starts with 0 demo products, 5 categories, and 3 vouchers
  const emptyProds = await reqJson('/api/products');
  assert.equal(emptyProds.status, 200);
  assert.equal(emptyProds.data.products.length, 0);

  const cats = await reqJson('/api/categories');
  assert.equal(cats.status, 200);
  assert.equal(cats.data.categories.length, 5);

  const vouchers = await reqJson('/api/vouchers');
  assert.equal(vouchers.status, 200);
  assert.equal(vouchers.data.vouchers.length, 3);

  // Legacy /admin and /admin.html return 404
  const oldAdmin = await reqJson('/admin');
  assert.equal(oldAdmin.status, 404);
  const oldAdminHtml = await reqJson('/admin.html');
  assert.equal(oldAdminHtml.status, 404);

  // Private admin path serves clean login view without default password leak
  const privateAdmin = await reqJson('/nj-portal-quan-tri');
  assert.equal(privateAdmin.status, 200);
  assert.match(privateAdmin.data, /NHOK JIN ADMIN/);
  assert.equal(privateAdmin.data.includes('admin123'), false);

  // Custom ADMIN_PATH instance test
  const customDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nj-custom-admin-'));
  const customApp = await createApp(path.join(customDir, 'custom.sqlite'), {
    adminPath: '/rieng-tu-9988'
  });
  const customServer = http.createServer(customApp);
  await new Promise((resolve) => customServer.listen(0, '127.0.0.1', resolve));
  const customPort = customServer.address().port;
  try {
    const customRes = await fetch(`http://127.0.0.1:${customPort}/rieng-tu-9988`, {
      headers: { Cookie: humanCookie }
    });
    assert.equal(customRes.status, 200);
    const customHtml = await customRes.text();
    assert.match(customHtml, /NHOK JIN ADMIN/);

    const defaultOnCustom = await fetch(`http://127.0.0.1:${customPort}/nj-portal-quan-tri`, {
      headers: { Cookie: humanCookie }
    });
    const defaultHtml = await defaultOnCustom.text();
    assert.equal(defaultHtml.includes('NHOK JIN ADMIN'), false);
  } finally {
    await new Promise((resolve) => customServer.close(resolve));
    customApp.locals.close();
    fs.rmSync(customDir, { recursive: true, force: true });
  }
});

test('1. Admin auth guard, login session, and persistent DB media upload', async () => {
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
  assert.equal(goodLogin.data.storage, 'local');

  const setCookie = goodLogin.headers.get('set-cookie');
  assert.ok(setCookie && setCookie.includes('nj_admin_session='));
  adminCookie = setCookie.split(';')[0];

  const me = await reqJson('/api/admin/me', { cookie: adminCookie });
  assert.equal(me.status, 200);
  assert.equal(me.data.admin.username, 'admin');
  assert.equal(me.data.storage, 'local');

  // Fresh admin stats has 0 orders and 0 revenue
  const emptyStats = await reqJson('/api/admin/stats?days=7', { cookie: adminCookie });
  assert.equal(emptyStats.status, 200);
  assert.equal(emptyStats.data.storage, 'local');
  assert.equal(emptyStats.data.summary.totalOrders, 0);
  assert.equal(emptyStats.data.summary.deliveredRevenue, 0);

  // Multipart upload stores PNG in media_assets table and serves with immutable cache
  const pngBytes = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'base64'
  );
  const form = new FormData();
  form.append('image', new Blob([pngBytes], { type: 'image/png' }), 'sample.png');

  const uploadRes = await fetch(`${baseUrl}/api/admin/upload`, {
    method: 'POST',
    headers: { Cookie: combinedCookies(adminCookie) },
    body: form
  });
  assert.equal(uploadRes.status, 200);
  const uploadData = await uploadRes.json();
  assert.match(uploadData.image_url, /^\/uploads\/img-.*\.png$/);

  const mediaGet = await fetch(`${baseUrl}${uploadData.image_url}`);
  assert.equal(mediaGet.status, 200);
  assert.equal(mediaGet.headers.get('content-type'), 'image/png');
  assert.match(mediaGet.headers.get('cache-control') || '', /immutable/);
  const mediaBuf = Buffer.from(await mediaGet.arrayBuffer());
  assert.deepEqual(mediaBuf, pngBytes);

  // Create owner's own real products
  const p1Res = await reqJson('/api/admin/products', {
    method: 'POST',
    cookie: adminCookie,
    body: {
      sku: 'NJ-AT-001',
      name: 'Tai nghe Bluetooth Pro X',
      category_id: 1,
      original_price: 1490000,
      sale_price: 890000,
      stock: 20,
      warranty_months: 12,
      short_desc: 'Chống ồn chủ động, pin 32 giờ.',
      specs: 'Bluetooth: 5.3\nPin: 32 giờ',
      image_url: uploadData.image_url,
      is_flash_sale: true,
      is_featured: true,
      is_active: true
    }
  });
  assert.equal(p1Res.status, 201);
  earbudsProd = p1Res.data.product;

  const p2Res = await reqJson('/api/admin/products', {
    method: 'POST',
    cookie: adminCookie,
    body: {
      sku: 'NJ-PK-004',
      name: 'Củ sạc nhanh GaN 100W',
      category_id: 2,
      original_price: 950000,
      sale_price: 590000,
      stock: 15,
      warranty_months: 18,
      short_desc: 'Sạc nhanh 4 cổng USB-C + USB-A.',
      specs: 'Công suất: 100W\nCổng: 3x USB-C, 1x USB-A',
      image_url: '/images/logo.jpg',
      is_flash_sale: false,
      is_featured: true,
      is_active: true
    }
  });
  assert.equal(p2Res.status, 201);
  ganChargerProd = p2Res.data.product;
});

test('2. Categories and catalog filtering/sorting on owner products', async () => {
  const allProds = await reqJson('/api/products');
  assert.equal(allProds.status, 200);
  assert.equal(allProds.data.products.length, 2);

  const flashProds = await reqJson('/api/products?flash_sale=1');
  assert.equal(flashProds.status, 200);
  assert.equal(flashProds.data.products.length, 1);
  assert.equal(flashProds.data.products[0].sku, 'NJ-AT-001');

  const sortedAsc = await reqJson('/api/products?sort=price_asc');
  assert.equal(sortedAsc.data.products[0].sku, 'NJ-PK-004');
  assert.equal(sortedAsc.data.products[1].sku, 'NJ-AT-001');

  const searchRes = await reqJson('/api/products?search=GaN');
  assert.equal(searchRes.status, 200);
  assert.equal(searchRes.data.products.length, 1);
  assert.equal(searchRes.data.products[0].sku, 'NJ-PK-004');

  const detail = await reqJson(`/api/products/${earbudsProd.slug}`);
  assert.equal(detail.status, 200);
  assert.equal(detail.data.product.specs.length, 2);
});

test('3. Voucher validation rules', async () => {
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

test('4. COD order creation, stock enforcement, and tracking', async () => {
  const initialStock = earbudsProd.stock;

  const badPhone = await reqJson('/api/orders', {
    method: 'POST',
    body: {
      customer_name: 'Khách Test',
      customer_phone: '123',
      shipping_address: '123 Đường Lê Lợi, Quận 1, TP.HCM',
      items: [{ product_id: earbudsProd.id, quantity: 1 }]
    }
  });
  assert.equal(badPhone.status, 400);

  const created = await reqJson('/api/orders', {
    method: 'POST',
    body: {
      customer_name: 'Nguyễn Minh Tuấn',
      customer_phone: '+84 918 223 344',
      customer_email: 'tuan@example.com',
      shipping_address: '250 Võ Văn Ngân, Thủ Đức, TP.HCM',
      note: 'Giao giờ hành chính',
      voucher_code: 'NHOKJIN10',
      items: [{ product_id: earbudsProd.id, quantity: 2 }]
    }
  });
  assert.equal(created.status, 201);
  const ord = created.data.order;
  assert.match(ord.order_code, /^NJ-\d{8}-[A-Z0-9]{4}$/);
  assert.equal(ord.customer_phone, '0918223344');
  assert.equal(ord.subtotal, earbudsProd.sale_price * 2);
  assert.equal(ord.discount_amount, 150000);
  assert.equal(ord.shipping_fee, 0);
  assert.equal(ord.total_amount, earbudsProd.sale_price * 2 - 150000);
  assert.equal(ord.payment_method, 'COD');
  assert.equal(ord.status, 'pending');

  const afterProd = await reqJson(`/api/products/${earbudsProd.id}`);
  assert.equal(afterProd.data.product.stock, initialStock - 2);

  const overStock = await reqJson('/api/orders', {
    method: 'POST',
    body: {
      customer_name: 'Khách Over',
      customer_phone: '0918223344',
      shipping_address: '123 Nguyễn Huệ, Quận 1, TP.HCM',
      items: [{ product_id: earbudsProd.id, quantity: 50 }]
    }
  });
  assert.equal(overStock.status, 400);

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

test('5. Admin product CRUD and safe delete preserving historical order items', async () => {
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
      image_url: '/images/logo.jpg',
      is_flash_sale: true,
      is_featured: true,
      is_active: true
    }
  });
  assert.equal(createdProd.status, 201);
  const prod = createdProd.data.product;
  assert.equal(prod.discount_percent, 29);
  assert.equal(prod.specs.length, 2);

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

  const trackAfterDelete = await reqJson(`/api/orders/track?q=${encodeURIComponent(orderCode)}`);
  assert.equal(trackAfterDelete.status, 200);
  assert.equal(
    trackAfterDelete.data.orders[0].items[0].product_name,
    'Quạt tích điện Mini Nhok Jin Turbo'
  );
  assert.equal(trackAfterDelete.data.orders[0].items[0].product_id, null);
});

test('6. Admin stats, order status transitions, stock restore, and deletion', async () => {
  // Create one more order on earbudsProd so we have two pending orders to test delivered & cancel/delete
  const secondOrd = await reqJson('/api/orders', {
    method: 'POST',
    body: {
      customer_name: 'Lê Bảo Ngọc',
      customer_phone: '0908776655',
      shipping_address: '42 Hai Bà Trưng, Quận 1, TP.HCM',
      items: [{ product_id: ganChargerProd.id, quantity: 2 }]
    }
  });
  assert.equal(secondOrd.status, 201);

  const beforeStats = await reqJson('/api/admin/stats?days=7', { cookie: adminCookie });
  assert.equal(beforeStats.status, 200);
  assert.equal(beforeStats.data.revenueByDay.length, 7);
  const prevDeliveredRev = beforeStats.data.summary.deliveredRevenue;

  const ordersRes = await reqJson('/api/admin/orders?status=pending', { cookie: adminCookie });
  assert.equal(ordersRes.status, 200);
  assert.ok(ordersRes.data.orders.length >= 2);
  const targetOrder = ordersRes.data.orders.find((o) => o.id === secondOrd.data.order.id);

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

  // Cancel the earbuds pending order -> stock restores
  const pendingEarbudsOrd = ordersRes.data.orders.find(
    (o) => o.id !== targetOrder.id && o.items.some((i) => i.product_id === earbudsProd.id)
  );
  assert.ok(pendingEarbudsOrd);
  const qty = pendingEarbudsOrd.items.find((i) => i.product_id === earbudsProd.id).quantity;
  const stockBeforeCancel = (await reqJson(`/api/products/${earbudsProd.id}`)).data.product.stock;

  const cancelRes = await reqJson(`/api/admin/orders/${pendingEarbudsOrd.id}`, {
    method: 'PUT',
    cookie: adminCookie,
    body: { status: 'cancelled' }
  });
  assert.equal(cancelRes.status, 200);

  const stockAfterCancel = (await reqJson(`/api/products/${earbudsProd.id}`)).data.product.stock;
  assert.equal(stockAfterCancel, stockBeforeCancel + qty);

  const delRes = await reqJson(`/api/admin/orders/${pendingEarbudsOrd.id}`, {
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

test('8. Dual PWA manifests, service worker, offline page, and secret admin manifest isolation', async () => {
  const shopManifest = await reqJson('/manifest-shop.json', { useHuman: false });
  assert.equal(shopManifest.status, 200);
  assert.match(shopManifest.headers.get('content-type') || '', /application\/manifest\+json/);
  assert.equal(shopManifest.data.start_url, '/');
  assert.equal(shopManifest.data.display, 'standalone');
  for (const icon of shopManifest.data.icons) {
    const res = await fetch(`${baseUrl}${icon.src}`);
    assert.equal(res.status, 200);
  }

  const swRes = await reqJson('/sw.js', { useHuman: false });
  assert.equal(swRes.status, 200);
  assert.equal(swRes.headers.get('cache-control'), 'no-cache');
  assert.match(swRes.data, /nj-shop-static-v12/);

  const offlineRes = await reqJson('/offline.html', { useHuman: false });
  assert.equal(offlineRes.status, 200);
  assert.match(offlineRes.data, /Không có kết nối mạng/);

  const legacyManifest = await reqJson('/admin/manifest.json', { useHuman: false });
  assert.equal(legacyManifest.status, 404);

  const adminManifest = await reqJson('/nj-portal-quan-tri/manifest.json', { useHuman: false });
  assert.equal(adminManifest.status, 200);
  assert.match(adminManifest.headers.get('content-type') || '', /application\/manifest\+json/);
  assert.equal(adminManifest.data.id, '/nj-portal-quan-tri');
  assert.equal(adminManifest.data.start_url, '/nj-portal-quan-tri');
  assert.equal(adminManifest.data.short_name, 'NJ Admin');
  for (const icon of adminManifest.data.icons) {
    const res = await fetch(`${baseUrl}${icon.src}`);
    assert.equal(res.status, 200);
  }

  const adminHtmlRes = await reqJson('/nj-portal-quan-tri');
  assert.equal(adminHtmlRes.status, 200);
  assert.match(adminHtmlRes.data, /href="\/nj-portal-quan-tri\/manifest\.json"/);
  assert.equal(adminHtmlRes.data.includes('__ADMIN_MANIFEST_URL__'), false);

  const customDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nj-pwa-custom-'));
  const customApp = await createApp(path.join(customDir, 'custom.sqlite'), {
    adminPath: '/rieng-tu-9988'
  });
  const customServer = http.createServer(customApp);
  await new Promise((resolve) => customServer.listen(0, '127.0.0.1', resolve));
  const customPort = customServer.address().port;
  try {
    const customManifestRes = await fetch(
      `http://127.0.0.1:${customPort}/rieng-tu-9988/manifest.json`
    );
    assert.equal(customManifestRes.status, 200);
    const customManifest = await customManifestRes.json();
    assert.equal(customManifest.start_url, '/rieng-tu-9988');
    assert.equal(customManifest.short_name, 'NJ Admin');

    const oldDefaultManifest = await fetch(
      `http://127.0.0.1:${customPort}/nj-portal-quan-tri/manifest.json`
    );
    assert.equal(oldDefaultManifest.status, 404);
  } finally {
    await new Promise((resolve) => customServer.close(resolve));
    customApp.locals.close();
    fs.rmSync(customDir, { recursive: true, force: true });
  }
});

test('9. SEO SSR product pages (/san-pham/:slug), Schema.org Product JSON-LD, dynamic sitemap.xml, and clean 404', async () => {
  // Homepage SSR contains active product links and ItemList schema for Googlebot
  const ssrHome = await reqJson('/', { useHuman: false });
  assert.equal(ssrHome.status, 200);
  assert.ok(ssrHome.data.includes(`/san-pham/${encodeURIComponent(earbudsProd.slug)}`));
  assert.ok(ssrHome.data.includes(earbudsProd.name));
  assert.match(ssrHome.data, /"@type":"ItemList"/);
  assert.match(ssrHome.data, /https:\/\/zalo\.me\/0708776481/);
  assert.match(ssrHome.data, /mailto:tranminhhoang18111993@gmail\.com/);
  assert.match(ssrHome.data, /"telephone":"\+84708776481"/);
  assert.ok(!ssrHome.data.includes('1900 6868'));

  // Individual product page renders complete SSR SEO HTML, Open Graph, and Schema.org Product
  const slugPath = `/san-pham/${encodeURIComponent(earbudsProd.slug)}`;
  const pdpRes = await reqJson(slugPath, { useHuman: false });
  assert.equal(pdpRes.status, 200);
  assert.match(pdpRes.headers.get('content-type') || '', /text\/html/);
  assert.ok(pdpRes.data.includes(`<title>${earbudsProd.name}`));
  assert.ok(pdpRes.data.includes(`<link rel="canonical" href="${baseUrl}${slugPath}">`));
  assert.match(pdpRes.data, /property="og:type" content="product"/);
  assert.match(pdpRes.data, /property="og:image" content="http:\/\/127\.0\.0\.1:\d+\//);
  assert.match(pdpRes.data, /"@type":"Product"/);
  assert.match(pdpRes.data, /"priceCurrency":"VND"/);
  assert.match(pdpRes.data, /"@type":"BreadcrumbList"/);
  assert.ok(pdpRes.data.includes(earbudsProd.sku));
  assert.ok(pdpRes.data.includes(`/san-pham/${encodeURIComponent(ganChargerProd.slug)}`));
  assert.match(pdpRes.data, /https:\/\/zalo\.me\/0708776481/);
  assert.match(pdpRes.data, /mailto:tranminhhoang18111993@gmail\.com/);
  assert.ok(!pdpRes.data.includes('1900 6868'));
  assert.ok(!pdpRes.data.includes('cskh@nhokjinshop.vn'));

  // Numeric ID route redirects permanently (301) to canonical slug URL
  const idRedirect = await reqJson(`/san-pham/${earbudsProd.id}`, { useHuman: false });
  assert.equal(idRedirect.status, 301);
  assert.equal(idRedirect.headers.get('location'), slugPath);

  // Sitemap dynamically includes active products
  const sitemap = await reqJson('/sitemap.xml', { useHuman: false });
  assert.equal(sitemap.status, 200);
  assert.ok(sitemap.data.includes(`<loc>${baseUrl}${slugPath}</loc>`));

  // Missing product and unknown paths return real HTTP 404 with noindex (no soft-404)
  const missingProd = await reqJson('/san-pham/khong-ton-tai-999', { useHuman: false });
  assert.equal(missingProd.status, 404);
  assert.match(missingProd.data, /noindex/);

  const unknownRoute = await reqJson('/duong-dan-khong-ton-tai', { useHuman: false });
  assert.equal(unknownRoute.status, 404);
  assert.match(unknownRoute.data, /noindex/);
});

test('10. Admin order notifications endpoint, status counts, and color/notification markup', async () => {
  const unauth = await reqJson('/api/admin/orders/notifications');
  assert.equal(unauth.status, 401);

  const baseline = await reqJson('/api/admin/orders/notifications', { cookie: adminCookie });
  assert.equal(baseline.status, 200);
  assert.equal(typeof baseline.data.latest_id, 'number');
  assert.equal(Array.isArray(baseline.data.new_orders), true);
  assert.equal(baseline.data.new_orders.length, 0);
  for (const key of ['all', 'pending', 'confirmed', 'shipping', 'delivered', 'cancelled']) {
    assert.equal(typeof baseline.data.status_counts?.[key], 'number');
  }
  assert.equal(baseline.data.pending_count, baseline.data.status_counts.pending);

  const newOrd = await reqJson('/api/orders', {
    method: 'POST',
    body: {
      customer_name: 'Phạm Minh Tuấn',
      customer_phone: '0912345678',
      shipping_address: '15 Lê Lợi, Quận 1, TP.HCM',
      items: [{ product_id: earbudsProd.id, quantity: 1 }]
    }
  });
  assert.equal(newOrd.status, 201);

  const afterPoll = await reqJson(
    `/api/admin/orders/notifications?since_id=${baseline.data.latest_id}`,
    { cookie: adminCookie }
  );
  assert.equal(afterPoll.status, 200);
  assert.ok(afterPoll.data.latest_id > baseline.data.latest_id);
  assert.equal(afterPoll.data.new_orders.length, 1);
  assert.equal(afterPoll.data.new_orders[0].order_code, newOrd.data.order.order_code);
  assert.equal(afterPoll.data.new_orders[0].items.length, 1);
  assert.equal(afterPoll.data.pending_count, baseline.data.pending_count + 1);

  const secondPoll = await reqJson(
    `/api/admin/orders/notifications?since_id=${afterPoll.data.latest_id}`,
    { cookie: adminCookie }
  );
  assert.equal(secondPoll.status, 200);
  assert.equal(secondPoll.data.new_orders.length, 0);

  const listRes = await reqJson('/api/admin/orders', { cookie: adminCookie });
  assert.equal(listRes.status, 200);
  assert.equal(listRes.data.status_counts.pending, afterPoll.data.pending_count);

  const adminHtmlRes = await reqJson('/nj-portal-quan-tri');
  assert.equal(adminHtmlRes.status, 200);
  assert.match(adminHtmlRes.data, /id="orderNotifyStack"/);
  assert.match(adminHtmlRes.data, /id="toggleOrderAlertBtn"/);
  assert.match(adminHtmlRes.data, /id="sidebarPendingOrdersBadge"/);
  assert.match(adminHtmlRes.data, /filter-pill-pending/);
  assert.match(adminHtmlRes.data, /\/css\/admin\.css\?v=12/);
});

test('11. Product multi-image gallery, variants (color/version pricing), multi-variant COD order, and legacy DB migration', async () => {
  const catsRes = await reqJson('/api/categories', { useHuman: false });
  assert.equal(catsRes.status, 200);
  const categoryId = catsRes.data.categories[0].id;

  const created = await reqJson('/api/admin/products', {
    method: 'POST',
    cookie: adminCookie,
    body: {
      name: 'Chuột không dây trong suốt Jin Test',
      category_id: categoryId,
      original_price: 179000,
      sale_price: 99000,
      stock: 10,
      warranty_months: 6,
      image_url: '/images/logo.jpg',
      gallery: ['/images/favicon.png', '/images/icons/shop-192.png'],
      variant_groups: [
        {
          name: 'Màu sắc',
          options: [
            { label: 'Trắng trong suốt', price: 0, image_url: '/images/logo.jpg' },
            { label: 'Đen khói', price: 0, image_url: '/images/favicon.png' }
          ]
        },
        {
          name: 'Phiên bản',
          options: [
            { label: 'Bản 2.4G', price: 0, image_url: '' },
            { label: 'Bản Pro Bluetooth', price: 149000, image_url: '' }
          ]
        }
      ]
    }
  });
  assert.equal(created.status, 201);
  const vp = created.data.product;
  assert.equal(vp.gallery.length, 2);
  assert.equal(vp.images.length, 3);
  assert.equal(vp.variant_groups.length, 2);

  // Public API returns complete gallery & variant groups
  const pubRes = await reqJson(`/api/products/${encodeURIComponent(vp.slug)}`, { useHuman: false });
  assert.equal(pubRes.status, 200);
  assert.equal(pubRes.data.product.gallery.length, 2);
  assert.equal(pubRes.data.product.images.length, 3);
  assert.equal(pubRes.data.product.variant_groups.length, 2);

  // SSR Product Detail Page renders gallery track, thumbs, variant chips, and multi-image JSON-LD
  const pdpRes = await reqJson(`/san-pham/${encodeURIComponent(vp.slug)}`, { useHuman: false });
  assert.equal(pdpRes.status, 200);
  assert.ok(pdpRes.data.includes('id="pdpGalleryTrack"'));
  assert.ok(pdpRes.data.includes('class="gallery-nav gallery-prev is-hidden" id="pdpGalleryPrev"'));
  assert.ok(pdpRes.data.includes('class="gallery-nav gallery-next" id="pdpGalleryNext"'));
  assert.ok(pdpRes.data.includes('id="pdpGalleryThumbs"'));
  assert.ok(pdpRes.data.includes('id="pdpVariants"'));
  assert.ok(pdpRes.data.includes('Trắng trong suốt'));
  assert.ok(pdpRes.data.includes('Đen khói'));
  assert.ok(pdpRes.data.includes('Bản Pro Bluetooth'));
  assert.ok(pdpRes.data.includes('"image":['));

  // COD order with TWO variants of the same product
  const ordRes = await reqJson('/api/orders', {
    method: 'POST',
    body: {
      customer_name: 'Nguyễn Gia Bảo',
      customer_phone: '0933445566',
      shipping_address: '88 Nguyễn Huệ, Quận 1, TP.HCM',
      items: [
        {
          product_id: vp.id,
          quantity: 1,
          selected_options: [
            { group: 'Màu sắc', option: 'Trắng trong suốt' },
            { group: 'Phiên bản', option: 'Bản 2.4G' }
          ]
        },
        {
          product_id: vp.id,
          quantity: 2,
          selected_options: [
            { group: 'Màu sắc', option: 'Đen khói' },
            { group: 'Phiên bản', option: 'Bản Pro Bluetooth' }
          ]
        }
      ]
    }
  });
  assert.equal(ordRes.status, 201);
  const placedOrder = ordRes.data.order;
  assert.equal(placedOrder.items.length, 2);
  assert.equal(placedOrder.subtotal, 99000 + 149000 * 2);
  assert.equal(placedOrder.items[0].variant_label, 'Màu sắc: Trắng trong suốt / Phiên bản: Bản 2.4G');
  assert.equal(placedOrder.items[0].unit_price, 99000);
  assert.equal(placedOrder.items[1].variant_label, 'Màu sắc: Đen khói / Phiên bản: Bản Pro Bluetooth');
  assert.equal(placedOrder.items[1].unit_price, 149000);
  assert.equal(placedOrder.items[1].line_total, 298000);

  // Stock decremented across both variant lines (10 - 3 = 7)
  const afterStock = await reqJson(`/api/products/${vp.id}`, { useHuman: false });
  assert.equal(afterStock.status, 200);
  assert.equal(afterStock.data.product.stock, 7);

  // Invalid variant option rejected with 400
  const invalidVarOrd = await reqJson('/api/orders', {
    method: 'POST',
    body: {
      customer_name: 'Lê Văn Kiểm',
      customer_phone: '0933445567',
      shipping_address: '12 Nguyễn Trãi, Hà Nội',
      items: [
        {
          product_id: vp.id,
          quantity: 1,
          selected_options: [{ group: 'Màu sắc', option: 'Màu Không Tồn Tại' }]
        }
      ]
    }
  });
  assert.equal(invalidVarOrd.status, 400);

  // Public tracking & admin order list both expose variant_label
  const trackRes = await reqJson(`/api/orders/track?q=${encodeURIComponent(placedOrder.order_code)}`);
  assert.equal(trackRes.status, 200);
  assert.equal(trackRes.data.orders[0].items.length, 2);
  assert.equal(
    trackRes.data.orders[0].items[1].variant_label,
    'Màu sắc: Đen khói / Phiên bản: Bản Pro Bluetooth'
  );

  const adminOrdList = await reqJson(`/api/admin/orders?search=${encodeURIComponent(placedOrder.order_code)}`, {
    cookie: adminCookie
  });
  assert.equal(adminOrdList.status, 200);
  assert.equal(
    adminOrdList.data.orders[0].items[0].variant_label,
    'Màu sắc: Trắng trong suốt / Phiên bản: Bản 2.4G'
  );

  // Partial update preserves gallery and variant_groups
  const partialUpd = await reqJson(`/api/admin/products/${vp.id}`, {
    method: 'PUT',
    cookie: adminCookie,
    body: { stock: 25 }
  });
  assert.equal(partialUpd.status, 200);
  assert.equal(partialUpd.data.product.stock, 25);
  assert.equal(partialUpd.data.product.gallery.length, 2);
  assert.equal(partialUpd.data.product.variant_groups.length, 2);

  // Reordering variant groups and options preserves exact user-defined order in API & SSR HTML
  const reorderedUpd = await reqJson(`/api/admin/products/${vp.id}`, {
    method: 'PUT',
    cookie: adminCookie,
    body: {
      variant_groups: [
        {
          name: 'Phiên bản',
          options: [
            { label: 'Bản Pro Bluetooth', price: 149000, image_url: '' },
            { label: 'Bản 2.4G', price: 0, image_url: '' }
          ]
        },
        {
          name: 'Màu sắc',
          options: [
            { label: 'Đen khói', price: 0, image_url: '/images/favicon.png' },
            { label: 'Trắng trong suốt', price: 0, image_url: '/images/logo.jpg' }
          ]
        }
      ]
    }
  });
  assert.equal(reorderedUpd.status, 200);
  assert.equal(reorderedUpd.data.product.variant_groups[0].name, 'Phiên bản');
  assert.equal(reorderedUpd.data.product.variant_groups[0].options[0].label, 'Bản Pro Bluetooth');
  assert.equal(reorderedUpd.data.product.variant_groups[1].name, 'Màu sắc');
  assert.equal(reorderedUpd.data.product.variant_groups[1].options[0].label, 'Đen khói');

  const pubReordered = await reqJson(`/api/products/${encodeURIComponent(vp.slug)}`, { useHuman: false });
  assert.equal(pubReordered.status, 200);
  assert.equal(pubReordered.data.product.variant_groups[0].name, 'Phiên bản');
  assert.equal(pubReordered.data.product.variant_groups[1].options[0].label, 'Đen khói');

  const pdpReordered = await reqJson(`/san-pham/${encodeURIComponent(vp.slug)}`, { useHuman: false });
  assert.equal(pdpReordered.status, 200);
  assert.ok(
    pdpReordered.data.indexOf('variant-group-label">Phiên bản:') <
      pdpReordered.data.indexOf('variant-group-label">Màu sắc:')
  );
  assert.ok(
    pdpReordered.data.indexOf('<span>Đen khói</span>') <
      pdpReordered.data.indexOf('<span>Trắng trong suốt</span>')
  );

  // Legacy DB migration adds new columns safely without losing existing rows
  const legacyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nj-legacy-mig-'));
  const legacyDbPath = path.join(legacyDir, 'legacy.sqlite');
  let migrated = null;
  try {
    const rawDb = new DatabaseSync(legacyDbPath);
    rawDb.exec(`
      CREATE TABLE categories (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        slug TEXT NOT NULL UNIQUE,
        icon TEXT NOT NULL DEFAULT '📦',
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE products (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        sku TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        slug TEXT NOT NULL UNIQUE,
        category_id INTEGER NOT NULL REFERENCES categories(id),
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
      CREATE TABLE order_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        order_id INTEGER NOT NULL,
        product_id INTEGER,
        product_name TEXT NOT NULL,
        product_image TEXT NOT NULL DEFAULT '',
        unit_price INTEGER NOT NULL,
        quantity INTEGER NOT NULL,
        line_total INTEGER NOT NULL
      );
    `);
    rawDb
      .prepare('INSERT INTO categories (name, slug) VALUES (?, ?)')
      .run('Âm thanh', 'am-thanh');
    rawDb
      .prepare(
        'INSERT INTO products (sku, name, slug, category_id, original_price, sale_price, stock, image_url) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .run('LEG-001', 'Sản phẩm cũ', 'san-pham-cu', 1, 200000, 150000, 5, '/images/logo.jpg');
    rawDb.close();

    migrated = await initDb(legacyDbPath);
    const prodCols = await migrated.db.all('PRAGMA table_info(products)');
    const itemCols = await migrated.db.all('PRAGMA table_info(order_items)');
    assert.ok(prodCols.some((c) => c.name === 'gallery_json'));
    assert.ok(prodCols.some((c) => c.name === 'variants_json'));
    assert.ok(itemCols.some((c) => c.name === 'variant_label'));

    const legacyProd = await migrated.db.get('SELECT * FROM products WHERE sku = ?', ['LEG-001']);
    assert.equal(legacyProd.name, 'Sản phẩm cũ');
    assert.equal(legacyProd.gallery_json, '[]');
    assert.equal(legacyProd.variants_json, '[]');
  } finally {
    if (migrated?.db) migrated.db.close();
    fs.rmSync(legacyDir, { recursive: true, force: true });
  }
});

function toB64UrlTest(buf) {
  return Buffer.from(buf)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function fromB64UrlTest(str) {
  const clean = String(str || '').replace(/-/g, '+').replace(/_/g, '/');
  const pad = clean.length % 4 === 0 ? '' : '='.repeat(4 - (clean.length % 4));
  return Buffer.from(clean + pad, 'base64');
}

function decryptAes128GcmPayload(rawBody, clientEcdh, authSecret) {
  const hmac = (k, d) => crypto.createHmac('sha256', k).update(d).digest();
  const hkdfExpand = (prk, info, len) =>
    hmac(prk, Buffer.concat([info, Buffer.from([0x01])])).subarray(0, len);

  const salt = rawBody.subarray(0, 16);
  const rs = rawBody.readUInt32BE(16);
  assert.equal(rs, 4096);
  const idlen = rawBody[20];
  assert.equal(idlen, 65);
  const asPublic = rawBody.subarray(21, 21 + idlen);
  const ciphertextAndTag = rawBody.subarray(21 + idlen);
  const ciphertext = ciphertextAndTag.subarray(0, -16);
  const tag = ciphertextAndTag.subarray(-16);

  const uaPublic = clientEcdh.getPublicKey();
  const ecdhSecret = clientEcdh.computeSecret(asPublic);
  const prkKey = hmac(authSecret, ecdhSecret);
  const ikm = hkdfExpand(
    prkKey,
    Buffer.concat([Buffer.from('WebPush: info\0', 'utf8'), uaPublic, asPublic]),
    32
  );
  const prk = hmac(salt, ikm);
  const cek = hkdfExpand(prk, Buffer.from('Content-Encoding: aes128gcm\0', 'utf8'), 16);
  const nonce = hkdfExpand(prk, Buffer.from('Content-Encoding: nonce\0', 'utf8'), 12);

  const decipher = crypto.createDecipheriv('aes-128-gcm', cek, nonce);
  decipher.setAuthTag(tag);
  const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  assert.equal(plain[plain.length - 1], 0x02);
  return JSON.parse(plain.subarray(0, -1).toString('utf8'));
}

test('12. Web Push VAPID keys, RFC 8291 aes128gcm encryption/decryption, order push, and 410 cleanup', async () => {
  const captured = [];
  let mockStatus = 201;
  const mockServer = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      captured.push({
        method: req.method,
        url: req.url,
        headers: req.headers,
        body: Buffer.concat(chunks)
      });
      res.writeHead(mockStatus);
      res.end();
    });
  });
  await new Promise((resolve) => mockServer.listen(0, '127.0.0.1', resolve));
  const mockPort = mockServer.address().port;

  try {
    const unauthVapid = await reqJson('/api/admin/push/vapid-key');
    assert.equal(unauthVapid.status, 401);

    const vapidRes = await reqJson('/api/admin/push/vapid-key', { cookie: adminCookie });
    assert.equal(vapidRes.status, 200);
    assert.equal(typeof vapidRes.data.public_key, 'string');
    const serverPubBuf = fromB64UrlTest(vapidRes.data.public_key);
    assert.equal(serverPubBuf.length, 65);
    assert.equal(serverPubBuf[0], 0x04);

    const clientEcdh = crypto.createECDH('prime256v1');
    clientEcdh.generateKeys();
    const authSecret = crypto.randomBytes(16);
    const endpoint = `http://127.0.0.1:${mockPort}/push/device-1`;

    const subRes = await reqJson('/api/admin/push/subscribe', {
      method: 'POST',
      cookie: adminCookie,
      body: {
        endpoint,
        keys: {
          p256dh: toB64UrlTest(clientEcdh.getPublicKey()),
          auth: toB64UrlTest(authSecret)
        },
        device_label: 'Android · App PWA'
      }
    });
    assert.equal(subRes.status, 201);
    assert.equal(subRes.data.subscribed_count, 1);

    const testPushRes = await reqJson('/api/admin/push/test', {
      method: 'POST',
      cookie: adminCookie
    });
    assert.equal(testPushRes.status, 200);
    assert.equal(testPushRes.data.sent, 1);
    assert.equal(captured.length, 1);

    const req1 = captured[0];
    assert.equal(req1.method, 'POST');
    assert.equal(req1.headers['content-encoding'], 'aes128gcm');
    assert.ok(String(req1.headers.authorization || '').startsWith('vapid t='));

    // Verify ES256 JWT VAPID signature against server's public key
    const authMatch = String(req1.headers.authorization).match(/^vapid t=([^,]+),\s*k=(.+)$/);
    assert.ok(authMatch);
    assert.equal(authMatch[2], vapidRes.data.public_key);
    const [jwtHead, jwtPayload, jwtSig] = authMatch[1].split('.');
    const serverKeyObj = crypto.createPublicKey({
      key: {
        kty: 'EC',
        crv: 'P-256',
        x: toB64UrlTest(serverPubBuf.subarray(1, 33)),
        y: toB64UrlTest(serverPubBuf.subarray(33, 65))
      },
      format: 'jwk'
    });
    const sigValid = crypto.verify(
      'sha256',
      Buffer.from(`${jwtHead}.${jwtPayload}`, 'utf8'),
      { key: serverKeyObj, dsaEncoding: 'ieee-p1363' },
      fromB64UrlTest(jwtSig)
    );
    assert.equal(sigValid, true);

    // Decrypt RFC 8291 aes128gcm payload
    const dec1 = decryptAes128GcmPayload(req1.body, clientEcdh, authSecret);
    assert.equal(dec1.kind, 'test');
    assert.match(dec1.title, /Thử chuông/);

    // Placing a COD order triggers a real Web Push with order details
    const ordRes = await reqJson('/api/orders', {
      method: 'POST',
      body: {
        customer_name: 'Trần Quốc Khải',
        customer_phone: '0977665544',
        shipping_address: '99 Hai Bà Trưng, Quận 3, TP.HCM',
        items: [{ product_id: earbudsProd.id, quantity: 1 }]
      }
    });
    assert.equal(ordRes.status, 201);
    await sleep(120);
    assert.equal(captured.length, 2);
    const decOrder = decryptAes128GcmPayload(captured[1].body, clientEcdh, authSecret);
    assert.equal(decOrder.kind, 'order');
    assert.equal(decOrder.orderCode, ordRes.data.order.order_code);

    // 410 Gone from push service auto-cleans stale subscription
    mockStatus = 410;
    const staleRes = await reqJson('/api/admin/push/test', {
      method: 'POST',
      cookie: adminCookie
    });
    assert.equal(staleRes.status, 200);
    assert.equal(staleRes.data.removed, 1);

    const afterClean = await reqJson('/api/admin/push/vapid-key', { cookie: adminCookie });
    assert.equal(afterClean.data.subscribed_count, 0);

    // Manual unsubscribe works cleanly too
    mockStatus = 201;
    await reqJson('/api/admin/push/subscribe', {
      method: 'POST',
      cookie: adminCookie,
      body: {
        endpoint,
        keys: {
          p256dh: toB64UrlTest(clientEcdh.getPublicKey()),
          auth: toB64UrlTest(authSecret)
        }
      }
    });
    const unsubRes = await reqJson('/api/admin/push/unsubscribe', {
      method: 'POST',
      cookie: adminCookie,
      body: { endpoint }
    });
    assert.equal(unsubRes.status, 200);
    assert.equal(unsubRes.data.subscribed_count, 0);
  } finally {
    await new Promise((resolve) => mockServer.close(resolve));
  }
});

test('13. Live-DB Chatbot, Customer <-> Admin Chat, Bot Toggle, Combined Notifications, and Keep-Alive/Widget Markup', async () => {
  // Storefront, SSR PDP, SW, and Admin portal include new Chat & Push elements
  const homeHtml = await reqJson('/', { useHuman: false });
  assert.equal(homeHtml.status, 200);
  assert.match(homeHtml.data, /\/js\/chatWidget\.js\?v=12/);

  const pdpHtml = await reqJson(`/san-pham/${encodeURIComponent(earbudsProd.slug)}`, {
    useHuman: false
  });
  assert.equal(pdpHtml.status, 200);
  assert.match(pdpHtml.data, /\/js\/chatWidget\.js\?v=12/);

  const swJs = await reqJson('/sw.js', { useHuman: false });
  assert.equal(swJs.status, 200);
  assert.ok(swJs.data.includes("addEventListener('push'"));
  assert.ok(swJs.data.includes("addEventListener('notificationclick'"));

  const adminHtml = await reqJson('/nj-portal-quan-tri');
  assert.equal(adminHtml.status, 200);
  assert.match(adminHtml.data, /id="tabChat"/);
  assert.match(adminHtml.data, /id="unreadChatBadge"/);
  assert.match(adminHtml.data, /id="enablePushBtn"/);
  assert.match(adminHtml.data, /id="testBellBtn"/);
  assert.match(adminHtml.data, /id="topbarTestBellBtn"/);

  // Start customer chat session without human bot-guard cookie
  const sessRes = await reqJson('/api/chat/session', {
    useHuman: false,
    method: 'POST',
    body: {
      customer_name: 'Chị Lan',
      customer_phone: '0908112233',
      page_url: `/san-pham/${encodeURIComponent(earbudsProd.slug)}`
    }
  });
  assert.equal(sessRes.status, 200);
  const convId = sessRes.data.conversation.id;
  const sessionToken = sessRes.data.conversation.session_token;
  assert.ok(sessionToken.length >= 20);
  assert.equal(sessRes.data.messages.length, 1);
  assert.equal(sessRes.data.messages[0].sender_type, 'bot');

  // Product query hits live DB catalog
  const prodMsgRes = await reqJson('/api/chat/messages', {
    useHuman: false,
    method: 'POST',
    body: {
      session_token: sessionToken,
      content: `Cho mình hỏi giá ${earbudsProd.name}`
    }
  });
  assert.equal(prodMsgRes.status, 201);
  assert.equal(prodMsgRes.data.customer_message.sender_type, 'customer');
  assert.equal(prodMsgRes.data.bot_message.sender_type, 'bot');
  assert.ok(prodMsgRes.data.bot_message.content.includes(earbudsProd.name));
  assert.ok(prodMsgRes.data.bot_message.content.includes(`/san-pham/${earbudsProd.slug}`));

  // Voucher query hits live vouchers table
  const voucherMsgRes = await reqJson('/api/chat/messages', {
    useHuman: false,
    method: 'POST',
    body: {
      session_token: sessionToken,
      content: 'Shop có mã giảm giá hay freeship không?'
    }
  });
  assert.equal(voucherMsgRes.status, 201);
  assert.ok(voucherMsgRes.data.bot_message.content.includes('NHOKJIN10'));
  assert.ok(voucherMsgRes.data.bot_message.content.includes('FREESHIP'));

  // Create order then verify bot looks up exact live order status
  const chatOrderRes = await reqJson('/api/orders', {
    method: 'POST',
    body: {
      customer_name: 'Chị Lan',
      customer_phone: '0908112233',
      shipping_address: '22 Trần Hưng Đạo, TP.HCM',
      items: [{ product_id: earbudsProd.id, quantity: 1 }]
    }
  });
  assert.equal(chatOrderRes.status, 201);
  const chatOrderCode = chatOrderRes.data.order.order_code;

  const orderLookupMsg = await reqJson('/api/chat/messages', {
    useHuman: false,
    method: 'POST',
    body: {
      session_token: sessionToken,
      content: `Kiểm tra giúp mình đơn ${chatOrderCode}`
    }
  });
  assert.equal(orderLookupMsg.status, 201);
  assert.ok(orderLookupMsg.data.bot_message.content.includes(chatOrderCode));
  assert.ok(orderLookupMsg.data.bot_message.content.includes('Chờ xác nhận'));

  // Admin combined notifications poll returns unread_chat_count & new_chat_messages
  const notifPoll = await reqJson('/api/admin/orders/notifications?since_chat_msg_id=0', {
    cookie: adminCookie
  });
  assert.equal(notifPoll.status, 200);
  assert.ok(notifPoll.data.unread_chat_count >= 3);
  assert.ok(notifPoll.data.latest_chat_msg_id > 0);
  assert.ok(notifPoll.data.new_chat_messages.length >= 3);

  // Admin conversation list & reading thread clears unread_admin
  const convList = await reqJson('/api/admin/chat/conversations', { cookie: adminCookie });
  assert.equal(convList.status, 200);
  assert.ok(convList.data.conversations.some((c) => c.id === convId && c.unread_admin >= 3));

  const threadRes = await reqJson(`/api/admin/chat/conversations/${convId}/messages`, {
    cookie: adminCookie
  });
  assert.equal(threadRes.status, 200);
  assert.equal(threadRes.data.conversation.unread_admin, 0);

  // Admin replies directly; customer receives reply in poll
  const replyRes = await reqJson(`/api/admin/chat/conversations/${convId}/reply`, {
    method: 'POST',
    cookie: adminCookie,
    body: { content: 'Chào chị Lan, shop đã chốt đơn và chuẩn bị giao ngay hôm nay ạ!' }
  });
  assert.equal(replyRes.status, 201);
  assert.equal(replyRes.data.message.sender_type, 'admin');

  const custPoll = await reqJson(
    `/api/chat/messages?session_token=${encodeURIComponent(sessionToken)}&after_id=${orderLookupMsg.data.bot_message.id}`,
    { useHuman: false }
  );
  assert.equal(custPoll.status, 200);
  assert.equal(custPoll.data.messages.length, 1);
  assert.equal(custPoll.data.messages[0].sender_type, 'admin');
  assert.ok(custPoll.data.messages[0].content.includes('Chào chị Lan'));

  // Toggle bot off for this conversation -> customer message no longer triggers bot auto-reply
  const botOffRes = await reqJson(`/api/admin/chat/conversations/${convId}`, {
    method: 'PATCH',
    cookie: adminCookie,
    body: { bot_enabled: false }
  });
  assert.equal(botOffRes.status, 200);
  assert.equal(botOffRes.data.conversation.bot_enabled, 0);

  const afterBotOffMsg = await reqJson('/api/chat/messages', {
    useHuman: false,
    method: 'POST',
    body: {
      session_token: sessionToken,
      content: 'Nhờ chủ shop ghi chú giao buổi chiều nhé'
    }
  });
  assert.equal(afterBotOffMsg.status, 201);
  assert.equal(afterBotOffMsg.data.bot_message, null);
  assert.equal(afterBotOffMsg.data.conversation.unread_admin, 1);

  // Delete conversation
  const delConv = await reqJson(`/api/admin/chat/conversations/${convId}`, {
    method: 'DELETE',
    cookie: adminCookie
  });
  assert.equal(delConv.status, 200);
  const afterDel = await reqJson(
    `/api/chat/messages?session_token=${encodeURIComponent(sessionToken)}`,
    { useHuman: false }
  );
  assert.equal(afterDel.status, 404);
});

test('14. Native Android Admin mobile login, Bearer auth without bot-gate, and signed APK download', async () => {
  const noAppHeader = await fetch(`${baseUrl}/api/admin/mobile-login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'newpass456' })
  });
  assert.equal(noAppHeader.status, 400);

  const badPassRes = await fetch(`${baseUrl}/api/admin/mobile-login`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-NJ-App': 'android-admin'
    },
    body: JSON.stringify({ username: 'admin', password: 'wrong-password' })
  });
  assert.equal(badPassRes.status, 401);

  const loginRes = await fetch(`${baseUrl}/api/admin/mobile-login`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-NJ-App': 'android-admin'
    },
    body: JSON.stringify({ username: 'admin', password: 'newpass456' })
  });
  assert.equal(loginRes.status, 200);
  const loginData = await loginRes.json();
  assert.ok(typeof loginData.token === 'string' && loginData.token.length >= 20);
  assert.equal(loginData.admin?.username, 'admin');
  assert.equal(loginData.admin_path, '/nj-portal-quan-tri');

  const notifRes = await fetch(`${baseUrl}/api/admin/orders/notifications`, {
    headers: { Authorization: `Bearer ${loginData.token}` }
  });
  assert.equal(notifRes.status, 200);
  const notifData = await notifRes.json();
  assert.ok('latest_id' in notifData);
  assert.ok('pending_count' in notifData);
  assert.ok('unread_chat_count' in notifData);

  const portalRes = await fetch(`${baseUrl}/nj-portal-quan-tri`, {
    headers: { Cookie: `nj_admin_session=${loginData.token}` },
    redirect: 'manual'
  });
  assert.equal(portalRes.status, 200);
  const portalHtml = await portalRes.text();
  assert.match(portalHtml, /\/downloads\/NhokJinAdmin\.apk/);

  const apkRes = await fetch(`${baseUrl}/downloads/NhokJinAdmin.apk`);
  assert.equal(apkRes.status, 200);
  assert.match(apkRes.headers.get('content-type') || '', /application\/vnd\.android\.package-archive/);
  const apkBuf = Buffer.from(await apkRes.arrayBuffer());
  assert.ok(apkBuf.length > 20000);
  assert.equal(apkBuf[0], 0x50);
  assert.equal(apkBuf[1], 0x4b);
  assert.equal(apkBuf[2], 0x03);
  assert.equal(apkBuf[3], 0x04);
});

test('15. Admin price inputs allow odd and sub-1000 VND values (e.g. 102500, 500)', async () => {
  const adminHtmlRes = await reqJson('/nj-portal-quan-tri', { cookie: adminCookie });
  assert.equal(adminHtmlRes.status, 200);
  assert.match(adminHtmlRes.data, /id="prodOriginalPrice"\s+min="1"\s+step="1"/);
  assert.match(adminHtmlRes.data, /id="prodSalePrice"\s+min="1"\s+step="1"/);
  assert.equal(adminHtmlRes.data.includes('step="1000"'), false);

  const adminJsRes = await reqJson('/js/admin.js', { useHuman: false });
  assert.equal(adminJsRes.status, 200);
  assert.equal(adminJsRes.data.includes('step="1000"'), false);

  const catRes = await reqJson('/api/categories');
  assert.equal(catRes.status, 200);
  assert.ok(Array.isArray(catRes.data.categories) && catRes.data.categories.length > 0);
  const categoryId = catRes.data.categories[0].id;

  const createRes = await reqJson('/api/admin/products', {
    method: 'POST',
    cookie: adminCookie,
    body: {
      name: 'Sản phẩm giá lẻ Test 15',
      category_id: categoryId,
      original_price: 120500,
      sale_price: 102500,
      stock: 5,
      variant_groups: [
        {
          name: 'Phiên bản',
          options: [{ label: 'Bản chuẩn', price: 102500, image_url: '' }]
        }
      ]
    }
  });
  assert.equal(createRes.status, 201);
  assert.equal(createRes.data.product.original_price, 120500);
  assert.equal(createRes.data.product.sale_price, 102500);
  assert.equal(createRes.data.product.variant_groups[0].options[0].price, 102500);

  const createdId = createRes.data.product.id;
  const updateRes = await reqJson(`/api/admin/products/${createdId}`, {
    method: 'PUT',
    cookie: adminCookie,
    body: {
      original_price: 900,
      sale_price: 500
    }
  });
  assert.equal(updateRes.status, 200);
  assert.equal(updateRes.data.product.original_price, 900);
  assert.equal(updateRes.data.product.sale_price, 500);

  const delRes = await reqJson(`/api/admin/products/${createdId}`, {
    method: 'DELETE',
    cookie: adminCookie
  });
  assert.equal(delRes.status, 200);
});

test('16. TikTok-Shop-style shipping label SVGs, carrier tracking persistence, and print portal markup', async () => {
  const { renderCode128Svg, renderQrSvg, buildShippingLabelHtml, buildJntCopyText } = await import(
    '../public/js/shippingLabel.js'
  );

  const barcodeSvg = renderCode128Svg('841234567890');
  assert.match(barcodeSvg, /<svg[^>]+viewBox="0 0 187 64"/);
  assert.match(barcodeSvg, /<rect /);
  assert.equal(barcodeSvg.includes('NaN'), false);

  const qrSvg = renderQrSvg('https://nhok-jin-shop.onrender.com/?track=NJ-20261216-ABCD');
  assert.match(qrSvg, /<svg[^>]+viewBox="0 0 41 41"/);
  assert.match(qrSvg, /<rect /);
  assert.equal(qrSvg.includes('NaN'), false);

  const sampleOrder = {
    id: 42,
    order_code: 'NJ-20261216-ABCD',
    customer_name: 'Gia Hao',
    customer_phone: '0918223344',
    shipping_address: '29A Nguyễn Đình Chiểu, Đa Kao, Quận 1, TP. Hồ Chí Minh',
    note: 'Gọi trước khi giao',
    subtotal: 102500,
    discount_amount: 0,
    shipping_fee: 0,
    total_amount: 102500,
    created_at: '2026-12-16 03:45:00',
    items: [
      {
        product_name: 'Cáp sạc nhanh 66W RGB',
        variant_label: 'Đen / 1.2m',
        unit_price: 102500,
        quantity: 1,
        line_total: 102500
      }
    ]
  };

  const labelWithItems = buildShippingLabelHtml(sampleOrder, {
    paperSize: 'a6',
    carrier: 'J&T Express',
    trackingCode: '841234567890',
    sortingCode: '000-G-00-B3',
    weightGrams: 500,
    showItems: true,
    allowInspect: true
  });
  assert.match(labelWithItems, /sl-rail-left/);
  assert.match(labelWithItems, /sl-rail-right/);
  assert.match(labelWithItems, /sl-cod-banner/);
  assert.match(labelWithItems, /J&amp;T EXPRESS/);
  assert.match(labelWithItems, /841234567890/);
  assert.match(labelWithItems, /000-G-00-B3/);
  assert.match(labelWithItems, /0\.500 KG/);
  assert.match(labelWithItems, /102\.500₫/);
  assert.match(labelWithItems, /sl-items-section/);

  const labelNoItems = buildShippingLabelHtml(sampleOrder, {
    paperSize: 'a5',
    carrier: 'J&T Express',
    trackingCode: '841234567890',
    sortingCode: '000-G-00-B3',
    weightGrams: 500,
    showItems: false,
    allowInspect: false
  });
  assert.equal(labelNoItems.includes('sl-items-section'), false);
  assert.match(labelNoItems, /Không đồng kiểm/);

  const jntText = buildJntCopyText(sampleOrder);
  assert.match(jntText, /Gia Hao/);
  assert.match(jntText, /102500 VND/);
  assert.match(jntText, /NJ-20261216-ABCD/);

  const ordListRes = await reqJson('/api/admin/orders', { cookie: adminCookie });
  assert.equal(ordListRes.status, 200);
  assert.ok(Array.isArray(ordListRes.data.orders) && ordListRes.data.orders.length > 0);
  const targetOrdId = ordListRes.data.orders[0].id;

  const updShipRes = await reqJson(`/api/admin/orders/${targetOrdId}`, {
    method: 'PUT',
    cookie: adminCookie,
    body: {
      shipping_carrier: 'J&T Express',
      tracking_code: '841234567890',
      sorting_code: '000-G-00-B3',
      weight_grams: 750
    }
  });
  assert.equal(updShipRes.status, 200);
  assert.equal(updShipRes.data.order.shipping_carrier, 'J&T Express');
  assert.equal(updShipRes.data.order.tracking_code, '841234567890');
  assert.equal(updShipRes.data.order.sorting_code, '000-G-00-B3');
  assert.equal(updShipRes.data.order.weight_grams, 750);

  const trackRes = await reqJson('/api/orders/track?q=841234567890');
  assert.equal(trackRes.status, 200);
  assert.ok(trackRes.data.orders.some((o) => o.id === targetOrdId && o.tracking_code === '841234567890'));

  const adminPortal = await reqJson('/nj-portal-quan-tri', { cookie: adminCookie });
  assert.equal(adminPortal.status, 200);
  assert.match(adminPortal.data, /id="shippingLabelBackdrop"/);
  assert.match(adminPortal.data, /id="printLabelRoot"/);

  const adminCss = await reqJson('/css/admin.css', { useHuman: false });
  assert.equal(adminCss.status, 200);
  assert.match(adminCss.data, /@media print/);
  assert.match(adminCss.data, /\.sl-cod-banner/);
});

test('17. Render self-keepalive pings /api/health reliably and workflow handles cold starts', async () => {
  const { startSelfKeepAlive } = require('../server');
  const ka = startSelfKeepAlive({ url: `${baseUrl}/api/health`, intervalMs: 60 });
  app.locals.getKeepAliveStats = ka.getStats;

  try {
    await sleep(180);
    const stats = ka.getStats();
    assert.equal(stats.enabled, true);
    assert.ok(stats.ping_count >= 1);
    assert.equal(stats.last_status, 200);
    assert.equal(stats.last_error, null);

    const healthRes = await reqJson('/api/health', { useHuman: false });
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.data.keep_alive?.enabled, true);
    assert.ok(healthRes.data.keep_alive?.ping_count >= 1);
  } finally {
    ka.stop();
    app.locals.getKeepAliveStats = null;
  }

  const wfPath = path.join(__dirname, '..', '.github', 'workflows', 'keep-alive.yml');
  const wfText = fs.readFileSync(wfPath, 'utf8');
  assert.match(wfText, /concurrency:/);
  assert.match(wfText, /seq 1 12/);
  assert.match(wfText, /"200"/);
});

test('18. Hero spotlight auto-rotates featured products every 3 seconds with controls', async () => {
  const homeRes = await reqJson('/', { useHuman: false });
  assert.equal(homeRes.status, 200);
  assert.match(homeRes.data, /id="spotlightSlideBody"/);
  assert.match(homeRes.data, /id="spotlightCarouselBar"/);
  assert.match(homeRes.data, /id="spotlightDots"/);
  assert.match(homeRes.data, /id="spotlightPrevBtn"/);
  assert.match(homeRes.data, /id="spotlightNextBtn"/);
  assert.match(homeRes.data, /id="spotlightCounter"/);

  const storeJs = await reqJson('/js/store.js', { useHuman: false });
  assert.equal(storeJs.status, 200);
  assert.match(storeJs.data, /SPOTLIGHT_INTERVAL_MS\s*=\s*3000/);
  assert.match(storeJs.data, /function getSpotlightProducts/);
  assert.match(storeJs.data, /function startSpotlightAutoplay/);
  assert.match(storeJs.data, /is_featured/);

  const storeCss = await reqJson('/css/store.css', { useHuman: false });
  assert.equal(storeCss.status, 200);
  assert.match(storeCss.data, /\.spotlight-carousel-bar/);
  assert.match(storeCss.data, /\.spotlight-dot/);
  assert.match(storeCss.data, /\.spotlight-slide-body\.is-switching/);
});

test('19. Single search clear button, live thumbnail suggestion ranking, and accent-insensitive search', async () => {
  const homeRes = await reqJson('/', { useHuman: false });
  assert.equal(homeRes.status, 200);
  assert.match(homeRes.data, /id="clearSearchBtn"/);
  assert.match(homeRes.data, /id="searchSuggestDropdown"/);
  assert.match(homeRes.data, /autocomplete="off"/);

  const storeCss = await reqJson('/css/store.css', { useHuman: false });
  assert.equal(storeCss.status, 200);
  assert.match(storeCss.data, /::-webkit-search-cancel-button/);
  assert.match(storeCss.data, /\.search-suggest-dropdown/);
  assert.match(storeCss.data, /\.search-suggest-thumb/);

  const { normalizeSearchText, rankProductMatches } = await import('../public/js/searchSuggest.js');
  assert.equal(normalizeSearchText('Chuột Không Dây Đẹp'), 'chuot khong day dep');

  const sampleList = [
    { id: 1, name: 'Chuột không dây trong suốt Jin', sku: 'NJ-CH-01', category_name: 'Phụ kiện', short_desc: '2.4G', is_featured: true, sold_count: 10 },
    { id: 2, name: 'Tai nghe Bluetooth ANC Pro', sku: 'NJ-TN-02', category_name: 'Âm thanh', short_desc: 'Pin 36h', is_featured: true, sold_count: 20 }
  ];
  const noAccent = rankProductMatches(sampleList, 'chuot');
  assert.equal(noAccent.totalMatches, 1);
  assert.equal(noAccent.matches[0].id, 1);

  const withAccent = rankProductMatches(sampleList, 'chuột');
  assert.equal(withAccent.totalMatches, 1);
  assert.equal(withAccent.matches[0].id, 1);

  const apiSearch = await reqJson('/api/products?search=sac');
  assert.equal(apiSearch.status, 200);
  assert.ok(apiSearch.data.products.some((p) => p.sku === 'NJ-PK-004'));
});

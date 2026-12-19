'use strict';

const fs = require('fs');
const path = require('path');
const express = require('express');
const { initDb } = require('./src/db');
const {
  verifyPassword,
  createSession,
  setSessionCookie,
  checkLoginRateLimit,
  recordFailedLogin,
  clearFailedLogins
} = require('./src/auth');
const { asyncHandler } = require('./src/utils/helpers');
const { createPublicRouter, formatProductRow } = require('./src/routes/public');
const { createAdminRouter } = require('./src/routes/admin');
const { createPublicChatRouter } = require('./src/routes/chat');
const {
  resolveSiteOrigin,
  renderRobotsTxt,
  renderSitemapXml,
  renderHomePageHtml,
  renderProductPageHtml,
  renderNotFoundPageHtml
} = require('./src/seo');
const {
  sanitizeNextUrl,
  isHumanVerified,
  issueChallenge,
  handleVerify,
  requireHumanPage,
  requireHumanApi
} = require('./src/botGuard');

const DEFAULT_ADMIN_PATH = '/nj-portal-quan-tri';

function resolveAdminPath(customPath) {
  const raw = String(customPath ?? process.env.ADMIN_PATH ?? DEFAULT_ADMIN_PATH).trim();
  if (!raw) return DEFAULT_ADMIN_PATH;
  const withSlash = raw.startsWith('/') ? raw : `/${raw}`;
  const clean = withSlash.replace(/\/+$/, '');
  const lower = clean.toLowerCase();

  if (
    !clean ||
    lower === '/' ||
    lower === '/admin' ||
    lower.startsWith('/admin/') ||
    lower === '/admin.html' ||
    lower === '/verify' ||
    lower === '/robots.txt' ||
    lower === '/sitemap.xml' ||
    lower === '/san-pham' ||
    lower.startsWith('/san-pham/') ||
    lower === '/api' ||
    lower.startsWith('/api/') ||
    lower === '/uploads' ||
    lower.startsWith('/uploads/')
  ) {
    return DEFAULT_ADMIN_PATH;
  }
  return clean;
}

async function createApp(customDbPath, options = {}) {
  const { db, dbPath, uploadsDir, mode } = await initDb(customDbPath, options);
  const app = express();
  const adminPath = resolveAdminPath(options.adminPath);

  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(express.json({ limit: '2mb' }));

  const publicDir = path.join(__dirname, 'public');
  const viewsDir = path.join(__dirname, 'views');
  const adminHtmlTemplate = fs.readFileSync(path.join(viewsDir, 'admin.html'), 'utf8');
  const indexHtmlTemplate = fs.readFileSync(path.join(viewsDir, 'index.html'), 'utf8');

  // 1. Always-open Render health check & dynamic SEO metadata endpoints
  app.get('/robots.txt', (req, res) => {
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.send(renderRobotsTxt(resolveSiteOrigin(req)));
  });

  app.get(
    '/sitemap.xml',
    asyncHandler(async (req, res) => {
      const products = await db.all(
        'SELECT slug, updated_at, created_at FROM products WHERE is_active = 1 ORDER BY updated_at DESC, id DESC'
      );
      res.setHeader('Content-Type', 'application/xml; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=300');
      res.send(renderSitemapXml(resolveSiteOrigin(req), products));
    })
  );

  app.get(
    '/api/health',
    asyncHandler(async (_req, res) => {
      const check = await db.get('SELECT 1 AS ok');
      res.json({
        status: 'ok',
        service: 'nhok-jin-shop',
        node: process.version,
        db: check && check.ok === 1 ? 'connected' : 'error',
        storage: mode,
        timestamp: new Date().toISOString(),
        keep_alive:
          typeof app.locals.getKeepAliveStats === 'function'
            ? app.locals.getKeepAliveStats()
            : { enabled: false }
      });
    })
  );

  // 2. PWA Service Worker & Shopper Manifest with explicit headers
  app.get('/sw.js', (_req, res) => {
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Service-Worker-Allowed', '/');
    res.sendFile(path.join(publicDir, 'sw.js'));
  });

  app.get('/manifest-shop.json', (_req, res) => {
    res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(path.join(publicDir, 'manifest-shop.json'));
  });

  // 3. Persistent DB media route (serves uploaded images stored in Turso / SQLite) + static assets
  app.get(
    '/uploads/:id',
    asyncHandler(async (req, res, next) => {
      const id = String(req.params.id || '').trim();
      if (!/^[a-zA-Z0-9._-]+$/.test(id)) {
        return res.status(404).send('Not found');
      }
      const asset = await db.get('SELECT mime_type, data_base64 FROM media_assets WHERE id = ?', [
        id
      ]);
      if (!asset) {
        return next();
      }
      res.setHeader('Content-Type', asset.mime_type);
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      return res.send(Buffer.from(asset.data_base64, 'base64'));
    })
  );
  app.get('/downloads/NhokJinAdmin.apk', (_req, res) => {
    const apkPath = path.join(publicDir, 'downloads', 'NhokJinAdmin.apk');
    if (!fs.existsSync(apkPath)) {
      return res.status(404).json({ error: 'Chưa có tệp cài đặt APK.' });
    }
    res.setHeader('Content-Type', 'application/vnd.android.package-archive');
    res.setHeader('Content-Disposition', 'attachment; filename="NhokJinAdmin.apk"');
    res.setHeader('Cache-Control', 'no-cache');
    return res.sendFile(apkPath);
  });
  app.use('/uploads', express.static(uploadsDir, { maxAge: '7d' }));
  app.use(express.static(publicDir, { index: false }));

  // 4. Anti-bot verification gate routes
  app.get('/verify', (req, res) => {
    if (isHumanVerified(req)) {
      return res.redirect(302, sanitizeNextUrl(req.query.next));
    }
    return res.sendFile(path.join(viewsDir, 'verify.html'));
  });

  app.get('/api/bot-guard/challenge', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(issueChallenge());
  });

  app.post('/api/bot-guard/verify', handleVerify);

  // 5. Permanently hide legacy public admin routes (including /admin/manifest.json)
  app.all(['/admin', '/admin/*', '/admin.html'], (_req, res) => {
    res.status(404).send('404 - Không tìm thấy trang.');
  });

  // 6. Dynamic private Admin PWA manifest & portal page
  app.get(`${adminPath}/manifest.json`, (_req, res) => {
    res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      id: adminPath,
      name: 'Nhok Jin Admin — Quản Lý Cửa Hàng',
      short_name: 'NJ Admin',
      description:
        'Ứng dụng quản trị doanh thu, sản phẩm và đơn hàng COD dành riêng cho chủ shop Nhok Jin.',
      lang: 'vi',
      start_url: adminPath,
      scope: adminPath,
      display: 'standalone',
      orientation: 'portrait-primary',
      background_color: '#181A1F',
      theme_color: '#181A1F',
      icons: [
        { src: '/images/icons/admin-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
        { src: '/images/icons/admin-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
        {
          src: '/images/icons/admin-maskable-512.png',
          sizes: '512x512',
          type: 'image/png',
          purpose: 'maskable'
        }
      ]
    });
  });

  app.get([adminPath, `${adminPath}/`], requireHumanPage(db), (_req, res) => {
    const html = adminHtmlTemplate.replace('__ADMIN_MANIFEST_URL__', `${adminPath}/manifest.json`);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('Cache-Control', 'no-store');
    res.send(html);
  });

  // Ensure no non-configured manifest.json falls through to HTML routes
  app.get('*/manifest.json', (_req, res) => {
    res.status(404).json({ error: 'Manifest không tồn tại.' });
  });

  // Native Android Admin App login endpoint (30-day session token; bypasses browser CAPTCHA gate)
  app.post(
    '/api/admin/mobile-login',
    asyncHandler(async (req, res) => {
      if (String(req.headers['x-nj-app'] || '').trim() !== 'android-admin') {
        return res.status(400).json({ error: 'Thiếu định danh ứng dụng di động hợp lệ.' });
      }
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
      const session = await createSession(db, admin.id, { days: 30 });
      setSessionCookie(req, res, session.token, 30 * 86400);

      return res.json({
        token: session.token,
        expires_at: session.expiresAt,
        admin: {
          id: admin.id,
          username: admin.username,
          full_name: admin.full_name
        },
        admin_path: adminPath,
        storage: db.mode
      });
    })
  );

  // 7. Public chatbot/live-chat, protected admin & action endpoints, open read-only catalog APIs for SEO
  app.use('/api/chat', createPublicChatRouter(db, { adminPath }));
  app.use('/api/admin', requireHumanApi(db), createAdminRouter(db, { adminPath }));
  app.use('/api', createPublicRouter(db, { requireHumanApi, adminPath }));

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint không tồn tại.' });
  });

  // 8. Crawlable SSR Storefront & Product SEO Pages (Googlebot-friendly)
  app.get(
    ['/', '/index.html'],
    asyncHandler(async (req, res) => {
      const origin = resolveSiteOrigin(req);
      const rows = await db.all(`
        SELECT p.*, c.name AS category_name, c.slug AS category_slug, c.icon AS category_icon
        FROM products p
        JOIN categories c ON c.id = p.category_id
        WHERE p.is_active = 1
        ORDER BY p.is_featured DESC, p.is_flash_sale DESC, p.sold_count DESC, p.id DESC
        LIMIT 24
      `);
      const products = rows.map(formatProductRow);
      const html = renderHomePageHtml(indexHtmlTemplate, origin, products);
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=60');
      res.send(html);
    })
  );

  app.get(
    '/san-pham/:idOrSlug',
    asyncHandler(async (req, res) => {
      const origin = resolveSiteOrigin(req);
      const key = String(req.params.idOrSlug || '').trim();
      const numericId = /^\d+$/.test(key) ? Number(key) : -1;
      const row = await db.get(
        `
        SELECT p.*, c.name AS category_name, c.slug AS category_slug, c.icon AS category_icon
        FROM products p
        JOIN categories c ON c.id = p.category_id
        WHERE p.is_active = 1 AND (p.id = ? OR p.slug = ?)
        LIMIT 1
      `,
        [numericId, key]
      );

      if (!row) {
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.setHeader('X-Robots-Tag', 'noindex, follow');
        return res.status(404).send(renderNotFoundPageHtml(origin));
      }

      if (/^\d+$/.test(key) && row.slug && row.slug !== key) {
        return res.redirect(301, `/san-pham/${encodeURIComponent(row.slug)}`);
      }

      const product = formatProductRow(row);
      const relatedRows = await db.all(
        `
        SELECT p.*, c.name AS category_name, c.slug AS category_slug, c.icon AS category_icon
        FROM products p
        JOIN categories c ON c.id = p.category_id
        WHERE p.is_active = 1 AND p.id != ?
        ORDER BY CASE WHEN p.category_id = ? THEN 0 ELSE 1 END,
                 p.is_featured DESC,
                 p.sold_count DESC,
                 p.id DESC
        LIMIT 4
      `,
        [product.id, product.category_id]
      );
      const relatedProducts = relatedRows.map(formatProductRow);

      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=60');
      return res.send(renderProductPageHtml(origin, product, relatedProducts));
    })
  );

  app.use((req, res, next) => {
    if (req.method !== 'GET' || req.path.startsWith('/api') || req.path.startsWith('/uploads')) {
      return next();
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('X-Robots-Tag', 'noindex, follow');
    return res.status(404).send(renderNotFoundPageHtml(resolveSiteOrigin(req)));
  });

  app.use((err, _req, res, _next) => {
    if (err && err.code === 'LIMIT_FILE_SIZE') {
      return res.status(400).json({ error: 'Kích thước ảnh vượt quá giới hạn 3MB.' });
    }
    if (err && err.statusCode) {
      return res.status(err.statusCode).json({ error: err.message });
    }
    console.error('Unhandled server error:', err);
    return res.status(500).json({ error: 'Đã xảy ra lỗi hệ thống. Vui lòng thử lại.' });
  });

  app.locals.db = db;
  app.locals.dbPath = dbPath;
  app.locals.uploadsDir = uploadsDir;
  app.locals.adminPath = adminPath;
  app.locals.close = () => {
    try {
      db.close();
    } catch {
      // ignore if already closed
    }
  };

  return app;
}

function startSelfKeepAlive(options = {}) {
  const enabledFlag = String(options.enabled ?? process.env.KEEPALIVE ?? '1').trim();
  if (enabledFlag === '0') {
    return {
      enabled: false,
      url: '',
      intervalMs: 0,
      pingOnce: async () => null,
      stop: () => {},
      getStats: () => ({ enabled: false })
    };
  }

  const rawExternal = String(
    options.url ||
      process.env.KEEPALIVE_URL ||
      (process.env.RENDER_EXTERNAL_URL
        ? `${String(process.env.RENDER_EXTERNAL_URL).replace(/\/+$/, '')}/api/health`
        : '')
  ).trim();

  if (!rawExternal) {
    return {
      enabled: false,
      url: '',
      intervalMs: 0,
      pingOnce: async () => null,
      stop: () => {},
      getStats: () => ({ enabled: false })
    };
  }

  const intervalMs =
    options.intervalMs !== undefined
      ? Math.max(50, Math.floor(Number(options.intervalMs)))
      : Math.max(60000, Math.floor(Number(process.env.KEEPALIVE_INTERVAL_MS) || 9 * 60 * 1000));

  const stats = {
    enabled: true,
    url: rawExternal,
    interval_ms: intervalMs,
    ping_count: 0,
    last_ping_at: null,
    last_status: null,
    last_error: null
  };

  async function pingOnce() {
    stats.last_ping_at = new Date().toISOString();
    try {
      const res = await fetch(rawExternal, {
        method: 'GET',
        headers: { 'User-Agent': 'nhok-jin-keepalive/1.0' },
        signal: AbortSignal.timeout(25000)
      });
      stats.ping_count += 1;
      stats.last_status = res.status;
      stats.last_error = null;
      return res.status;
    } catch (err) {
      stats.ping_count += 1;
      stats.last_status = null;
      stats.last_error = err?.message ? String(err.message) : String(err);
      return null;
    }
  }

  const timer = setInterval(() => {
    pingOnce();
  }, intervalMs);
  if (typeof timer.unref === 'function') {
    timer.unref();
  }

  return {
    enabled: true,
    url: rawExternal,
    intervalMs,
    pingOnce,
    stop: () => clearInterval(timer),
    getStats: () => ({ ...stats })
  };
}

if (require.main === module) {
  const PORT = Number(process.env.PORT) || 3000;
  createApp()
    .then((app) => {
      const server = app.listen(PORT, '0.0.0.0', () => {
        console.log(
          `Nhok Jin Shop running on http://0.0.0.0:${PORT} (Node ${process.version}, DB: ${app.locals.db.mode})`
        );
      });

      const keepAlive = startSelfKeepAlive();
      app.locals.getKeepAliveStats = keepAlive.getStats;
      if (keepAlive.enabled) {
        console.log(
          `Keep-alive self-ping active -> ${keepAlive.url} every ${Math.round(
            keepAlive.intervalMs / 1000
          )}s`
        );
      }

      const shutdown = (signal) => {
        console.log(`Received ${signal}, shutting down gracefully...`);
        keepAlive.stop();
        server.close(() => {
          app.locals.close();
          process.exit(0);
        });
        setTimeout(() => process.exit(1), 5000).unref();
      };

      process.on('SIGTERM', () => shutdown('SIGTERM'));
      process.on('SIGINT', () => shutdown('SIGINT'));
    })
    .catch((err) => {
      console.error('Failed to start Nhok Jin Shop:', err);
      process.exit(1);
    });
}

module.exports = { createApp, resolveAdminPath, startSelfKeepAlive };

'use strict';

const fs = require('fs');
const path = require('path');
const express = require('express');
const { initDb } = require('./src/db');
const { asyncHandler } = require('./src/utils/helpers');
const { createPublicRouter } = require('./src/routes/public');
const { createAdminRouter } = require('./src/routes/admin');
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

  // 1. Always-open Render health check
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
        timestamp: new Date().toISOString()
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

  // 7. Protected public & admin REST APIs
  app.use('/api/admin', requireHumanApi(db), createAdminRouter(db));
  app.use('/api', requireHumanApi(db), createPublicRouter(db));

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint không tồn tại.' });
  });

  // 8. Protected Storefront HTML routes
  app.get(['/', '/index.html'], requireHumanPage(db), (_req, res) => {
    res.sendFile(path.join(viewsDir, 'index.html'));
  });

  app.get('*', requireHumanPage(db), (req, res, next) => {
    if (req.path.startsWith('/api') || req.path.startsWith('/uploads')) {
      return next();
    }
    return res.sendFile(path.join(viewsDir, 'index.html'));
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

if (require.main === module) {
  const PORT = Number(process.env.PORT) || 3000;
  createApp()
    .then((app) => {
      const server = app.listen(PORT, '0.0.0.0', () => {
        console.log(
          `Nhok Jin Shop running on http://0.0.0.0:${PORT} (Node ${process.version}, DB: ${app.locals.db.mode})`
        );
      });

      const shutdown = (signal) => {
        console.log(`Received ${signal}, shutting down gracefully...`);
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

module.exports = { createApp, resolveAdminPath };

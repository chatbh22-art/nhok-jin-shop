'use strict';

const path = require('path');
const express = require('express');
const { initDb } = require('./src/db');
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

function createApp(customDbPath, options = {}) {
  const { db, dbPath, uploadsDir } = initDb(customDbPath);
  const app = express();
  const adminPath = resolveAdminPath(options.adminPath);

  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(express.json({ limit: '2mb' }));

  const publicDir = path.join(__dirname, 'public');
  const viewsDir = path.join(__dirname, 'views');

  // 1. Always-open Render health check
  app.get('/api/health', (_req, res) => {
    const check = db.prepare('SELECT 1 AS ok').get();
    res.json({
      status: 'ok',
      service: 'nhok-jin-shop',
      node: process.version,
      db: check && check.ok === 1 ? 'connected' : 'error',
      timestamp: new Date().toISOString()
    });
  });

  // 2. Static assets only (HTML templates live in views/ outside public/)
  app.use('/uploads', express.static(uploadsDir, { maxAge: '7d' }));
  app.use(express.static(publicDir, { index: false }));

  // 3. Anti-bot verification gate routes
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

  // 4. Permanently hide legacy public admin routes
  app.all(['/admin', '/admin/*', '/admin.html'], (_req, res) => {
    res.status(404).send('404 - Không tìm thấy trang.');
  });

  // 5. Private Admin Portal page (requires human verification first)
  app.get([adminPath, `${adminPath}/`], requireHumanPage(db), (_req, res) => {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.sendFile(path.join(viewsDir, 'admin.html'));
  });

  // 6. Protected public & admin REST APIs
  app.use('/api/admin', requireHumanApi(db), createAdminRouter(db, uploadsDir));
  app.use('/api', requireHumanApi(db), createPublicRouter(db));

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint không tồn tại.' });
  });

  // 7. Protected Storefront HTML routes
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
      return res.status(400).json({ error: 'Kích thước ảnh vượt quá giới hạn 5MB.' });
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
  const app = createApp();
  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`Nhok Jin Shop running on http://0.0.0.0:${PORT} (Node ${process.version})`);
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
}

module.exports = { createApp, resolveAdminPath };

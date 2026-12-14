'use strict';

const path = require('path');
const express = require('express');
const { initDb } = require('./src/db');
const { createPublicRouter } = require('./src/routes/public');
const { createAdminRouter } = require('./src/routes/admin');

function createApp(customDbPath) {
  const { db, dbPath, uploadsDir } = initDb(customDbPath);
  const app = express();

  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(express.json({ limit: '2mb' }));

  const publicDir = path.join(__dirname, 'public');
  app.use('/uploads', express.static(uploadsDir, { maxAge: '7d' }));
  app.use(express.static(publicDir, { extensions: ['html'] }));

  app.use('/api', createPublicRouter(db));
  app.use('/api/admin', createAdminRouter(db, uploadsDir));

  app.get(['/admin', '/admin/'], (_req, res) => {
    res.sendFile(path.join(publicDir, 'admin.html'));
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint không tồn tại.' });
  });

  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api') || req.path.startsWith('/uploads')) {
      return next();
    }
    return res.sendFile(path.join(publicDir, 'index.html'));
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

module.exports = { createApp };

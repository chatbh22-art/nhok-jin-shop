'use strict';

const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const { createClient } = require('@libsql/client/web');
const { hashPassword } = require('./auth');

function normalizeArg(v) {
  if (v === undefined) return null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  return v;
}

function normalizeArgs(params) {
  if (!Array.isArray(params)) return [];
  return params.map(normalizeArg);
}

function normalizeVal(v) {
  if (typeof v === 'bigint') return Number(v);
  return v;
}

function normalizeRow(row) {
  if (!row || typeof row !== 'object') return undefined;
  const out = {};
  for (const [k, v] of Object.entries(row)) {
    out[k] = normalizeVal(v);
  }
  return out;
}

function normalizeTursoUrl(raw) {
  let cleaned = String(raw || '').trim();
  if (
    (cleaned.startsWith('"') && cleaned.endsWith('"')) ||
    (cleaned.startsWith("'") && cleaned.endsWith("'"))
  ) {
    cleaned = cleaned.slice(1, -1).trim();
  }
  if (cleaned.startsWith('turso://')) {
    cleaned = `libsql://${cleaned.slice('turso://'.length)}`;
  }
  return cleaned;
}

function createLocalAdapter(dbPath) {
  const nativeDb = new DatabaseSync(dbPath);
  nativeDb.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');

  let txChain = Promise.resolve();

  const adapter = {
    mode: 'local',
    async get(sql, params = []) {
      const row = nativeDb.prepare(sql).get(...normalizeArgs(params));
      return normalizeRow(row);
    },
    async all(sql, params = []) {
      const rows = nativeDb.prepare(sql).all(...normalizeArgs(params));
      return rows.map(normalizeRow);
    },
    async run(sql, params = []) {
      const info = nativeDb.prepare(sql).run(...normalizeArgs(params));
      return {
        changes: Number(info.changes || 0),
        lastInsertRowid: info.lastInsertRowid != null ? Number(info.lastInsertRowid) : 0
      };
    },
    async exec(sql) {
      nativeDb.exec(sql);
    },
    transaction(fn) {
      const runSerialized = async () => {
        nativeDb.exec('BEGIN IMMEDIATE');
        try {
          const result = await fn(adapter);
          nativeDb.exec('COMMIT');
          return result;
        } catch (err) {
          try {
            nativeDb.exec('ROLLBACK');
          } catch {
            // ignore rollback error if already closed
          }
          throw err;
        }
      };
      const p = txChain.then(runSerialized, runSerialized);
      txChain = p.catch(() => {});
      return p;
    },
    close() {
      nativeDb.close();
    }
  };

  return adapter;
}

function extractRows(result) {
  const cols = Array.isArray(result?.columns) ? result.columns : [];
  const rawRows = Array.isArray(result?.rows) ? result.rows : [];
  return rawRows.map((row) => {
    const out = {};
    if (cols.length > 0) {
      cols.forEach((col, idx) => {
        const val = row[col] !== undefined ? row[col] : row[idx];
        out[col] = normalizeVal(val);
      });
    } else {
      for (const [k, v] of Object.entries(row)) {
        if (!/^\d+$/.test(k)) {
          out[k] = normalizeVal(v);
        }
      }
    }
    return out;
  });
}

function createTursoAdapter(url, authToken) {
  const client = createClient({
    url: normalizeTursoUrl(url),
    authToken: String(authToken || '').trim() || undefined
  });

  const wrapExecutor = (executor) => ({
    mode: 'turso',
    async get(sql, params = []) {
      const rs = await executor.execute({ sql, args: normalizeArgs(params) });
      const rows = extractRows(rs);
      return rows[0];
    },
    async all(sql, params = []) {
      const rs = await executor.execute({ sql, args: normalizeArgs(params) });
      return extractRows(rs);
    },
    async run(sql, params = []) {
      const rs = await executor.execute({ sql, args: normalizeArgs(params) });
      return {
        changes: Number(rs.rowsAffected || 0),
        lastInsertRowid: rs.lastInsertRowid != null ? Number(rs.lastInsertRowid) : 0
      };
    }
  });

  const base = wrapExecutor(client);

  return {
    ...base,
    async exec(sql) {
      await client.executeMultiple(sql);
    },
    async transaction(fn) {
      const tx = await client.transaction('write');
      try {
        const txAdapter = wrapExecutor(tx);
        const result = await fn(txAdapter);
        await tx.commit();
        return result;
      } catch (err) {
        try {
          await tx.rollback();
        } catch {
          // ignore rollback error
        }
        throw err;
      } finally {
        tx.close();
      }
    },
    close() {
      client.close();
    }
  };
}

const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS categories (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    slug TEXT NOT NULL UNIQUE,
    icon TEXT NOT NULL DEFAULT '📦',
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  `CREATE TABLE IF NOT EXISTS products (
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
    gallery_json TEXT NOT NULL DEFAULT '[]',
    variants_json TEXT NOT NULL DEFAULT '[]',
    is_featured INTEGER NOT NULL DEFAULT 0,
    is_flash_sale INTEGER NOT NULL DEFAULT 0,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  `CREATE TABLE IF NOT EXISTS orders (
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
    shipping_carrier TEXT NOT NULL DEFAULT '',
    tracking_code TEXT NOT NULL DEFAULT '',
    sorting_code TEXT NOT NULL DEFAULT '',
    weight_grams INTEGER NOT NULL DEFAULT 500,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  `CREATE TABLE IF NOT EXISTS order_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
    product_name TEXT NOT NULL,
    variant_label TEXT NOT NULL DEFAULT '',
    product_image TEXT NOT NULL DEFAULT '',
    unit_price INTEGER NOT NULL,
    quantity INTEGER NOT NULL,
    line_total INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS admins (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    full_name TEXT NOT NULL DEFAULT 'Quản trị viên',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  `CREATE TABLE IF NOT EXISTS admin_sessions (
    token TEXT PRIMARY KEY,
    admin_id INTEGER NOT NULL REFERENCES admins(id) ON DELETE CASCADE,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  `CREATE TABLE IF NOT EXISTS vouchers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT NOT NULL UNIQUE,
    discount_type TEXT NOT NULL CHECK (discount_type IN ('percent', 'fixed', 'freeship')),
    discount_value INTEGER NOT NULL DEFAULT 0,
    min_order INTEGER NOT NULL DEFAULT 0,
    max_discount INTEGER NOT NULL DEFAULT 0,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  `CREATE TABLE IF NOT EXISTS media_assets (
    id TEXT PRIMARY KEY,
    mime_type TEXT NOT NULL,
    data_base64 TEXT NOT NULL,
    size_bytes INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  `CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  `CREATE TABLE IF NOT EXISTS push_subscriptions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    admin_id INTEGER NOT NULL REFERENCES admins(id) ON DELETE CASCADE,
    endpoint TEXT NOT NULL UNIQUE,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    device_label TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  `CREATE TABLE IF NOT EXISTS chat_conversations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_token TEXT NOT NULL UNIQUE,
    customer_name TEXT NOT NULL DEFAULT 'Khách ghé thăm',
    customer_phone TEXT NOT NULL DEFAULT '',
    page_url TEXT NOT NULL DEFAULT '/',
    bot_enabled INTEGER NOT NULL DEFAULT 1,
    unread_admin INTEGER NOT NULL DEFAULT 0,
    unread_customer INTEGER NOT NULL DEFAULT 0,
    last_message TEXT NOT NULL DEFAULT '',
    last_sender TEXT NOT NULL DEFAULT 'customer',
    last_message_at TEXT NOT NULL DEFAULT (datetime('now')),
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  `CREATE TABLE IF NOT EXISTS chat_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    conversation_id INTEGER NOT NULL REFERENCES chat_conversations(id) ON DELETE CASCADE,
    sender_type TEXT NOT NULL CHECK (sender_type IN ('customer', 'bot', 'admin')),
    sender_name TEXT NOT NULL DEFAULT '',
    content TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
  'CREATE INDEX IF NOT EXISTS idx_products_category ON products(category_id)',
  'CREATE INDEX IF NOT EXISTS idx_orders_code ON orders(order_code)',
  'CREATE INDEX IF NOT EXISTS idx_orders_phone ON orders(customer_phone)',
  'CREATE INDEX IF NOT EXISTS idx_orders_status_created ON orders(status, created_at)',
  'CREATE INDEX IF NOT EXISTS idx_order_items_order ON order_items(order_id)',
  'CREATE INDEX IF NOT EXISTS idx_push_subs_admin ON push_subscriptions(admin_id)',
  'CREATE INDEX IF NOT EXISTS idx_chat_conv_last ON chat_conversations(last_message_at DESC)',
  'CREATE INDEX IF NOT EXISTS idx_chat_msg_conv ON chat_messages(conversation_id, id)'
];

async function ensureColumn(db, tableName, columnName, alterSql) {
  const cols = await db.all(`PRAGMA table_info(${tableName})`);
  const hasCol = cols.some((c) => String(c.name).toLowerCase() === columnName.toLowerCase());
  if (hasCol) return;
  try {
    await db.run(alterSql);
  } catch (err) {
    const msg = String(err?.message || '').toLowerCase();
    if (!msg.includes('duplicate column')) {
      throw err;
    }
  }
}

async function migrateSchema(db) {
  await ensureColumn(
    db,
    'products',
    'gallery_json',
    "ALTER TABLE products ADD COLUMN gallery_json TEXT NOT NULL DEFAULT '[]'"
  );
  await ensureColumn(
    db,
    'products',
    'variants_json',
    "ALTER TABLE products ADD COLUMN variants_json TEXT NOT NULL DEFAULT '[]'"
  );
  await ensureColumn(
    db,
    'order_items',
    'variant_label',
    "ALTER TABLE order_items ADD COLUMN variant_label TEXT NOT NULL DEFAULT ''"
  );
  await ensureColumn(
    db,
    'orders',
    'shipping_carrier',
    "ALTER TABLE orders ADD COLUMN shipping_carrier TEXT NOT NULL DEFAULT ''"
  );
  await ensureColumn(
    db,
    'orders',
    'tracking_code',
    "ALTER TABLE orders ADD COLUMN tracking_code TEXT NOT NULL DEFAULT ''"
  );
  await ensureColumn(
    db,
    'orders',
    'sorting_code',
    "ALTER TABLE orders ADD COLUMN sorting_code TEXT NOT NULL DEFAULT ''"
  );
  await ensureColumn(
    db,
    'orders',
    'weight_grams',
    'ALTER TABLE orders ADD COLUMN weight_grams INTEGER NOT NULL DEFAULT 500'
  );
}

async function initSchema(db) {
  for (const stmt of SCHEMA_STATEMENTS) {
    await db.run(stmt);
  }
  await migrateSchema(db);
}

async function seedEssentialData(db) {
  await db.transaction(async (tx) => {
    const catRow = await tx.get('SELECT COUNT(*) AS count FROM categories');
    if ((catRow?.count || 0) === 0) {
      const categories = [
        ['Âm thanh & Tai nghe', 'am-thanh', '🎧', 1],
        ['Phụ kiện & Sạc nhanh', 'phu-kien', '⚡', 2],
        ['Gia dụng nhà bếp', 'gia-dung-bep', '🍳', 3],
        ['Chăm sóc nhà cửa', 'cham-soc-nha', '🏠', 4],
        ['Thiết bị thông minh', 'thiet-bi-thong-minh', '⌚', 5]
      ];
      for (const c of categories) {
        await tx.run(
          'INSERT INTO categories (name, slug, icon, sort_order) VALUES (?, ?, ?, ?)',
          c
        );
      }
    }

    const voucherRow = await tx.get('SELECT COUNT(*) AS count FROM vouchers');
    if ((voucherRow?.count || 0) === 0) {
      const vouchers = [
        ['NHOKJIN10', 'percent', 10, 300000, 150000],
        ['GIAM50K', 'fixed', 50000, 400000, 50000],
        ['FREESHIP', 'freeship', 30000, 0, 30000]
      ];
      for (const v of vouchers) {
        await tx.run(
          'INSERT INTO vouchers (code, discount_type, discount_value, min_order, max_discount, is_active) VALUES (?, ?, ?, ?, ?, 1)',
          v
        );
      }
    }

    const adminRow = await tx.get('SELECT COUNT(*) AS count FROM admins');
    if ((adminRow?.count || 0) === 0) {
      const defaultPass = process.env.ADMIN_DEFAULT_PASSWORD || 'admin123';
      await tx.run('INSERT INTO admins (username, password_hash, full_name) VALUES (?, ?, ?)', [
        'admin',
        hashPassword(defaultPass),
        'Quản trị viên Nhok Jin'
      ]);
    }
  });
}

async function initDb(customDbPath, options = {}) {
  const tursoUrlRaw = !customDbPath ? options.tursoUrl ?? process.env.TURSO_DATABASE_URL : '';
  const tursoUrl = normalizeTursoUrl(tursoUrlRaw);
  const tursoToken = !customDbPath ? options.tursoAuthToken ?? process.env.TURSO_AUTH_TOKEN : '';

  let db;
  let dbPath = null;
  let uploadsDir = path.resolve(
    process.env.UPLOADS_DIR || path.join(process.cwd(), 'data', 'uploads')
  );

  if (tursoUrl) {
    db = createTursoAdapter(tursoUrl, tursoToken);
  } else {
    dbPath = path.resolve(
      customDbPath || process.env.DB_PATH || path.join(process.cwd(), 'data', 'nhok-jin-shop.sqlite')
    );
    const dataDir = path.dirname(dbPath);
    uploadsDir = path.resolve(process.env.UPLOADS_DIR || path.join(dataDir, 'uploads'));
    fs.mkdirSync(dataDir, { recursive: true });
    fs.mkdirSync(uploadsDir, { recursive: true });
    db = createLocalAdapter(dbPath);
  }

  await initSchema(db);
  await seedEssentialData(db);

  return {
    db,
    dbPath,
    uploadsDir,
    mode: db.mode
  };
}

module.exports = {
  initDb,
  normalizeTursoUrl
};

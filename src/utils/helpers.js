'use strict';

function asyncHandler(fn) {
  return function asyncRouteWrapper(req, res, next) {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

function slugify(text) {
  if (!text) return '';
  return String(text)
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function normalizePhone(phone) {
  if (!phone) return null;
  let cleaned = String(phone).trim().replace(/[\s.\-()]/g, '');
  if (cleaned.startsWith('+84')) {
    cleaned = '0' + cleaned.slice(3);
  } else if (cleaned.startsWith('84') && cleaned.length >= 11) {
    cleaned = '0' + cleaned.slice(2);
  }
  if (!/^0\d{8,10}$/.test(cleaned)) {
    return null;
  }
  return cleaned;
}

function formatVietnamDateCompact(date = new Date()) {
  const vnTime = new Date(date.getTime() + 7 * 60 * 60 * 1000);
  const y = vnTime.getUTCFullYear();
  const m = String(vnTime.getUTCMonth() + 1).padStart(2, '0');
  const d = String(vnTime.getUTCDate()).padStart(2, '0');
  return `${y}${m}${d}`;
}

async function generateOrderCode(db) {
  const datePart = formatVietnamDateCompact();
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

  for (let attempt = 0; attempt < 25; attempt++) {
    let suffix = '';
    for (let i = 0; i < 4; i++) {
      suffix += alphabet[Math.floor(Math.random() * alphabet.length)];
    }
    const candidate = `NJ-${datePart}-${suffix}`;
    const existing = await db.get('SELECT 1 FROM orders WHERE order_code = ?', [candidate]);
    if (!existing) {
      return candidate;
    }
  }
  return `NJ-${datePart}-${Date.now().toString(36).slice(-4).toUpperCase()}`;
}

function parseSpecs(input) {
  if (!input) return [];
  if (Array.isArray(input)) {
    return input
      .map((item) => ({
        label: item && item.label != null ? String(item.label).trim() : '',
        value: item && item.value != null ? String(item.value).trim() : ''
      }))
      .filter((item) => item.label && item.value);
  }

  const raw = String(input).trim();
  if (!raw) return [];

  if (raw.startsWith('[')) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parseSpecs(parsed);
      }
    } catch {
      // Fallback to line parsing
    }
  }

  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const idx = line.indexOf(':');
      if (idx === -1) return null;
      const label = line.slice(0, idx).trim();
      const value = line.slice(idx + 1).trim();
      if (!label || !value) return null;
      return { label, value };
    })
    .filter(Boolean);
}

function calculateDiscountPercent(originalPrice, salePrice) {
  const orig = Number(originalPrice) || 0;
  const sale = Number(salePrice) || 0;
  if (orig <= 0 || sale >= orig) return 0;
  return Math.min(99, Math.max(0, Math.round(((orig - sale) / orig) * 100)));
}

function toInt(val, fallback = 0) {
  if (val === undefined || val === null || val === '') return fallback;
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(0, Math.round(num));
}

function toSqlBool(val, defaultVal = 0) {
  if (val === undefined || val === null) return defaultVal ? 1 : 0;
  if (typeof val === 'boolean') return val ? 1 : 0;
  if (typeof val === 'number') return val ? 1 : 0;
  const s = String(val).trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(s)) return 1;
  if (['0', 'false', 'no', 'off', ''].includes(s)) return 0;
  return defaultVal ? 1 : 0;
}

module.exports = {
  asyncHandler,
  slugify,
  normalizePhone,
  generateOrderCode,
  parseSpecs,
  calculateDiscountPercent,
  toInt,
  toSqlBool
};

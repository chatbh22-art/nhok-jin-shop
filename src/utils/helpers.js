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

function sanitizeMediaUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if ((s.startsWith('/') && !s.startsWith('//')) || /^https?:\/\//i.test(s)) {
    return s.slice(0, 1000);
  }
  return '';
}

function parseGallery(input, excludeMainUrl = '') {
  const excluded = sanitizeMediaUrl(excludeMainUrl);
  let rawList = [];

  if (Array.isArray(input)) {
    rawList = input;
  } else if (typeof input === 'string') {
    const trimmed = input.trim();
    if (!trimmed) return [];
    if (trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) rawList = parsed;
      } catch {
        rawList = trimmed.split(/\r?\n/);
      }
    } else {
      rawList = trimmed.split(/\r?\n/);
    }
  } else {
    return [];
  }

  const seen = new Set();
  const out = [];
  for (const item of rawList) {
    const clean = sanitizeMediaUrl(item);
    if (!clean || clean === excluded || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= 12) break;
  }
  return out;
}

function parseVariantGroups(input) {
  let rawGroups = [];
  if (Array.isArray(input)) {
    rawGroups = input;
  } else if (typeof input === 'string') {
    const trimmed = input.trim();
    if (!trimmed || !trimmed.startsWith('[')) return [];
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) rawGroups = parsed;
    } catch {
      return [];
    }
  } else {
    return [];
  }

  const out = [];
  const seenGroups = new Set();
  for (const rawGroup of rawGroups) {
    if (!rawGroup || typeof rawGroup !== 'object') continue;
    const name = String(rawGroup.name || '').trim().slice(0, 40);
    if (!name) continue;
    const groupKey = name.toLowerCase();
    if (seenGroups.has(groupKey)) continue;

    const rawOpts = Array.isArray(rawGroup.options) ? rawGroup.options : [];
    const options = [];
    const seenOpts = new Set();

    for (const rawOpt of rawOpts) {
      let label = '';
      let price = 0;
      let imageUrl = '';
      if (typeof rawOpt === 'string') {
        label = rawOpt.trim().slice(0, 60);
      } else if (rawOpt && typeof rawOpt === 'object') {
        label = String(rawOpt.label || rawOpt.name || '').trim().slice(0, 60);
        price = toInt(rawOpt.price, 0);
        imageUrl = sanitizeMediaUrl(rawOpt.image_url);
      }
      if (!label) continue;
      const optKey = label.toLowerCase();
      if (seenOpts.has(optKey)) continue;
      seenOpts.add(optKey);
      options.push({
        label,
        price,
        image_url: imageUrl
      });
      if (options.length >= 20) break;
    }

    if (!options.length) continue;
    seenGroups.add(groupKey);
    out.push({ name, options });
    if (out.length >= 5) break;
  }
  return out;
}

function buildProductImages(product = {}) {
  const seen = new Set();
  const out = [];
  const add = (url) => {
    const clean = sanitizeMediaUrl(url);
    if (!clean || seen.has(clean)) return;
    seen.add(clean);
    out.push(clean);
  };

  add(product.image_url || '/images/logo.jpg');
  const gallery = Array.isArray(product.gallery)
    ? product.gallery
    : parseGallery(product.gallery_json, product.image_url);
  gallery.forEach(add);

  const groups = Array.isArray(product.variant_groups)
    ? product.variant_groups
    : parseVariantGroups(product.variants_json);
  for (const group of groups) {
    for (const opt of group.options || []) {
      add(opt.image_url);
    }
  }

  return out.length ? out : ['/images/logo.jpg'];
}

function resolveProductVariantSelection(product, rawItem = {}) {
  const basePrice = Number(product.sale_price || 0);
  const baseImage = sanitizeMediaUrl(product.image_url) || '/images/logo.jpg';
  const groups = Array.isArray(product.variant_groups)
    ? product.variant_groups
    : parseVariantGroups(product.variants_json);

  if (!groups.length) {
    return {
      ok: true,
      variantLabel: '',
      unitPrice: basePrice,
      imageUrl: baseImage,
      selections: []
    };
  }

  const reqMap = new Map();
  if (Array.isArray(rawItem?.selected_options)) {
    for (const entry of rawItem.selected_options) {
      if (!entry || typeof entry !== 'object') continue;
      const gName = String(entry.group || '').trim().toLowerCase();
      const oLabel = String(entry.option || '').trim();
      if (gName && oLabel) {
        reqMap.set(gName, oLabel);
      }
    }
  }
  if (reqMap.size === 0 && typeof rawItem?.variant_label === 'string' && rawItem.variant_label.trim()) {
    const parts = rawItem.variant_label.split('/').map((s) => s.trim()).filter(Boolean);
    for (const part of parts) {
      const idx = part.indexOf(':');
      if (idx === -1) continue;
      const gName = part.slice(0, idx).trim().toLowerCase();
      const oLabel = part.slice(idx + 1).trim();
      if (gName && oLabel) {
        reqMap.set(gName, oLabel);
      }
    }
  }

  let unitPrice = basePrice;
  let imageUrl = baseImage;
  const selections = [];

  for (const group of groups) {
    const reqOpt = reqMap.get(group.name.toLowerCase());
    let matched = null;
    if (!reqOpt) {
      matched = group.options[0];
    } else {
      matched = group.options.find(
        (opt) => opt.label.toLowerCase() === reqOpt.toLowerCase()
      );
      if (!matched) {
        return {
          ok: false,
          error: `Phân loại "${reqOpt}" của "${product.name}" không còn khả dụng.`
        };
      }
    }

    if (matched.price > 0) {
      unitPrice = matched.price;
    }
    if (matched.image_url) {
      imageUrl = matched.image_url;
    }
    selections.push({
      group: group.name,
      option: matched.label
    });
  }

  const variantLabel = selections.map((s) => `${s.group}: ${s.option}`).join(' / ');
  return {
    ok: true,
    variantLabel,
    unitPrice,
    imageUrl,
    selections
  };
}

module.exports = {
  asyncHandler,
  slugify,
  normalizePhone,
  generateOrderCode,
  parseSpecs,
  calculateDiscountPercent,
  toInt,
  toSqlBool,
  sanitizeMediaUrl,
  parseGallery,
  parseVariantGroups,
  buildProductImages,
  resolveProductVariantSelection
};

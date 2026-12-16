const SENDER_STORAGE_KEY = 'nj_sender_info_v1';

const DEFAULT_SENDER = {
  name: 'Nhok Jin Shop',
  phone: '0708776481',
  address: 'TP. Hồ Chí Minh • Hotline/Zalo: 0708776481'
};

// Official ISO/IEC 15417 Code 128 patterns (indices 0..106)
const CODE128_PATTERNS = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213',
  '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221', '223211', '221132',
  '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211',
  '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313',
  '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331',
  '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111',
  '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214',
  '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
  '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141',
  '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141',
  '114131', '311141', '411131', '211412', '211214', '211232', '2331112'
];

// QR Code Model 2 ECC Level L Versions 1..5
const QR_VERSIONS = [
  { version: 1, size: 21, dataCw: 19, ecCw: 7, align: [] },
  { version: 2, size: 25, dataCw: 34, ecCw: 10, align: [6, 18] },
  { version: 3, size: 29, dataCw: 55, ecCw: 15, align: [6, 22] },
  { version: 4, size: 33, dataCw: 80, ecCw: 20, align: [6, 26] },
  { version: 5, size: 37, dataCw: 108, ecCw: 26, align: [6, 30] }
];

const QR_FORMAT_ECC_L = [0x77c4, 0x72f3, 0x7daa, 0x789d, 0x662f, 0x6318, 0x6c41, 0x6976];

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i += 1) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
})();

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function escapeXml(val) {
  if (val === null || val === undefined) return '';
  return String(val)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatVndSafe(amount) {
  const num = Math.max(0, Math.round(Number(amount) || 0));
  return `${num.toLocaleString('vi-VN')}₫`;
}

export function getSavedSenderInfo() {
  try {
    if (typeof localStorage === 'undefined') return { ...DEFAULT_SENDER };
    const raw = localStorage.getItem(SENDER_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SENDER };
    const parsed = JSON.parse(raw);
    return {
      name: String(parsed?.name || DEFAULT_SENDER.name).trim() || DEFAULT_SENDER.name,
      phone: String(parsed?.phone || DEFAULT_SENDER.phone).trim() || DEFAULT_SENDER.phone,
      address: String(parsed?.address || DEFAULT_SENDER.address).trim() || DEFAULT_SENDER.address
    };
  } catch {
    return { ...DEFAULT_SENDER };
  }
}

export function saveSenderInfo(info = {}) {
  const clean = {
    name: String(info.name || DEFAULT_SENDER.name).trim() || DEFAULT_SENDER.name,
    phone: String(info.phone || DEFAULT_SENDER.phone).trim() || DEFAULT_SENDER.phone,
    address: String(info.address || DEFAULT_SENDER.address).trim() || DEFAULT_SENDER.address
  };
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(SENDER_STORAGE_KEY, JSON.stringify(clean));
    }
  } catch {
    // Ignore storage quota errors
  }
  return clean;
}

export function formatOrderTimeCompact(isoString) {
  if (!isoString) return '—';
  const raw = String(isoString).trim();
  const normalized = raw.includes('T') || raw.endsWith('Z') ? raw : `${raw.replace(' ', 'T')}Z`;
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return raw;

  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Ho_Chi_Minh',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    }).formatToParts(d);
    const get = (t) => parts.find((p) => p.type === t)?.value || '00';
    return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')}`;
  } catch {
    const vn = new Date(d.getTime() + 7 * 60 * 60 * 1000);
    const pad = (n) => String(n).padStart(2, '0');
    return `${vn.getUTCFullYear()}-${pad(vn.getUTCMonth() + 1)}-${pad(vn.getUTCDate())} ${pad(
      vn.getUTCHours()
    )}:${pad(vn.getUTCMinutes())}`;
  }
}

export function renderCode128Svg(text, options = {}) {
  const raw = String(text || '')
    .split('')
    .filter((ch) => {
      const code = ch.charCodeAt(0);
      return code >= 32 && code <= 126;
    })
    .join('')
    .slice(0, 48);
  const safeText = raw || 'NHOKJIN';
  const height = Math.max(24, Math.round(Number(options.height) || 64));
  const quietZone = 10;

  // Encode with Start Code B (index 104)
  const codes = [104];
  let checksum = 104;
  for (let i = 0; i < safeText.length; i += 1) {
    const val = safeText.charCodeAt(i) - 32;
    codes.push(val);
    checksum += val * (i + 1);
  }
  codes.push(checksum % 103);
  codes.push(106); // Stop

  const bars = [];
  let cursorX = quietZone;
  for (const codeIdx of codes) {
    const pattern = CODE128_PATTERNS[codeIdx] || CODE128_PATTERNS[0];
    for (let j = 0; j < pattern.length; j += 1) {
      const width = Number(pattern[j]);
      if (j % 2 === 0) {
        bars.push(`<rect x="${cursorX}" y="0" width="${width}" height="${height}" fill="#000"/>`);
      }
      cursorX += width;
    }
  }
  const totalWidth = cursorX + quietZone;

  return `<svg class="sl-barcode-svg" viewBox="0 0 ${totalWidth} ${height}" preserveAspectRatio="none" role="img" aria-label="Mã vạch ${escapeXml(
    safeText
  )}"><rect x="0" y="0" width="${totalWidth}" height="${height}" fill="#fff"/>${bars.join(
    ''
  )}</svg>`;
}

function computeRsEc(dataBytes, ecCw) {
  let gen = [1];
  for (let i = 0; i < ecCw; i += 1) {
    const next = new Array(gen.length + 1).fill(0);
    for (let j = 0; j < gen.length; j += 1) {
      next[j] ^= gen[j];
      next[j + 1] ^= gfMul(gen[j], GF_EXP[i]);
    }
    gen = next;
  }

  const work = new Array(dataBytes.length + ecCw).fill(0);
  for (let i = 0; i < dataBytes.length; i += 1) {
    work[i] = dataBytes[i];
  }
  for (let i = 0; i < dataBytes.length; i += 1) {
    const factor = work[i];
    if (factor === 0) continue;
    for (let j = 0; j < gen.length; j += 1) {
      work[i + j] ^= gfMul(gen[j], factor);
    }
  }
  return work.slice(dataBytes.length);
}

function buildQrMatrix(text) {
  const encoded = new TextEncoder().encode(String(text || 'https://nhok-jin-shop.onrender.com'));
  const maxBytesAllowed = 106;
  const payload = encoded.length > maxBytesAllowed ? encoded.slice(0, maxBytesAllowed) : encoded;

  let spec = QR_VERSIONS[QR_VERSIONS.length - 1];
  for (const candidate of QR_VERSIONS) {
    const usable = Math.floor((candidate.dataCw * 8 - 12) / 8);
    if (payload.length <= usable) {
      spec = candidate;
      break;
    }
  }

  const bits = [];
  const pushBits = (val, count) => {
    for (let i = count - 1; i >= 0; i -= 1) {
      bits.push((val >> i) & 1);
    }
  };

  pushBits(0b0100, 4); // Byte mode
  pushBits(payload.length, 8);
  for (const b of payload) {
    pushBits(b, 8);
  }
  const capacityBits = spec.dataCw * 8;
  const terminatorLen = Math.min(4, capacityBits - bits.length);
  for (let i = 0; i < terminatorLen; i += 1) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);
  let padToggle = 0;
  while (bits.length < capacityBits) {
    pushBits(padToggle % 2 === 0 ? 0xec : 0x11, 8);
    padToggle += 1;
  }

  const dataBytes = [];
  for (let i = 0; i < bits.length; i += 8) {
    let byteVal = 0;
    for (let j = 0; j < 8; j += 1) {
      byteVal = (byteVal << 1) | bits[i + j];
    }
    dataBytes.push(byteVal);
  }
  const ecBytes = computeRsEc(dataBytes, spec.ecCw);
  const allCodewords = [...dataBytes, ...ecBytes];

  const size = spec.size;
  const baseGrid = Array.from({ length: size }, () => new Int8Array(size).fill(-1));
  const isFunc = Array.from({ length: size }, () => new Uint8Array(size));

  const placeFinder = (row0, col0) => {
    for (let dr = -1; dr <= 7; dr += 1) {
      const r = row0 + dr;
      if (r < 0 || r >= size) continue;
      for (let dc = -1; dc <= 7; dc += 1) {
        const c = col0 + dc;
        if (c < 0 || c >= size) continue;
        isFunc[r][c] = 1;
        if (dr === -1 || dr === 7 || dc === -1 || dc === 7) {
          baseGrid[r][c] = 0;
        } else if (
          dr === 0 ||
          dr === 6 ||
          dc === 0 ||
          dc === 6 ||
          (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4)
        ) {
          baseGrid[r][c] = 1;
        } else {
          baseGrid[r][c] = 0;
        }
      }
    }
  };

  placeFinder(0, 0);
  placeFinder(0, size - 7);
  placeFinder(size - 7, 0);

  if (spec.align.length >= 2) {
    const center = spec.align[1];
    for (let dr = -2; dr <= 2; dr += 1) {
      for (let dc = -2; dc <= 2; dc += 1) {
        const r = center + dr;
        const c = center + dc;
        isFunc[r][c] = 1;
        baseGrid[r][c] =
          Math.abs(dr) === 2 || Math.abs(dc) === 2 || (dr === 0 && dc === 0) ? 1 : 0;
      }
    }
  }

  for (let i = 8; i < size - 8; i += 1) {
    if (!isFunc[6][i]) {
      isFunc[6][i] = 1;
      baseGrid[6][i] = i % 2 === 0 ? 1 : 0;
    }
    if (!isFunc[i][6]) {
      isFunc[i][6] = 1;
      baseGrid[i][6] = i % 2 === 0 ? 1 : 0;
    }
  }

  // Dark module
  isFunc[size - 8][8] = 1;
  baseGrid[size - 8][8] = 1;

  // Reserve format info strips
  for (let i = 0; i <= 8; i += 1) {
    if (i !== 6) {
      isFunc[8][i] = 1;
      isFunc[i][8] = 1;
    }
  }
  for (let i = 0; i < 8; i += 1) {
    isFunc[8][size - 1 - i] = 1;
    if (size - 1 - i !== size - 8) {
      isFunc[size - 1 - i][8] = 1;
    }
  }

  // Place data & EC bits
  const bitStream = [];
  for (const byteVal of allCodewords) {
    for (let b = 7; b >= 0; b -= 1) {
      bitStream.push((byteVal >> b) & 1);
    }
  }

  let streamIdx = 0;
  let upward = true;
  for (let right = size - 1; right > 0; right -= 2) {
    if (right === 6) right -= 1;
    for (let step = 0; step < size; step += 1) {
      const r = upward ? size - 1 - step : step;
      for (let offset = 0; offset < 2; offset += 1) {
        const c = right - offset;
        if (!isFunc[r][c]) {
          baseGrid[r][c] = streamIdx < bitStream.length ? bitStream[streamIdx] : 0;
          streamIdx += 1;
        }
      }
    }
    upward = !upward;
  }

  const maskFn = (mask, r, c) => {
    switch (mask) {
      case 0:
        return (r + c) % 2 === 0;
      case 1:
        return r % 2 === 0;
      case 2:
        return c % 3 === 0;
      case 3:
        return (r + c) % 3 === 0;
      case 4:
        return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
      case 5:
        return ((r * c) % 2 + (r * c) % 3) === 0;
      case 6:
        return (((r * c) % 2 + (r * c) % 3) % 2) === 0;
      default:
        return (((r + c) % 2 + (r * c) % 3) % 2) === 0;
    }
  };

  const writeFormat = (grid, mask) => {
    const fmt = QR_FORMAT_ECC_L[mask];
    for (let k = 0; k < 15; k += 1) {
      const bit = (fmt >> (14 - k)) & 1;
      // Copy 1: top-left strips
      if (k < 6) grid[8][k] = bit;
      else if (k === 6) grid[8][7] = bit;
      else if (k === 7) grid[8][8] = bit;
      else if (k === 8) grid[7][8] = bit;
      else grid[14 - k][8] = bit;

      // Copy 2: bottom-left + top-right strips
      if (k < 7) grid[size - 1 - k][8] = bit;
      else grid[8][size - 15 + k] = bit;
    }
  };

  const evaluatePenalty = (grid) => {
    let score = 0;
    let darkCount = 0;

    // Rule 1 & Rule 4 preparation
    for (let r = 0; r < size; r += 1) {
      let rowRunColor = grid[r][0];
      let rowRunLen = 0;
      let colRunColor = grid[0][r];
      let colRunLen = 0;
      for (let c = 0; c < size; c += 1) {
        if (grid[r][c] === 1) darkCount += 1;

        if (grid[r][c] === rowRunColor) {
          rowRunLen += 1;
        } else {
          if (rowRunLen >= 5) score += 3 + (rowRunLen - 5);
          rowRunColor = grid[r][c];
          rowRunLen = 1;
        }

        if (grid[c][r] === colRunColor) {
          colRunLen += 1;
        } else {
          if (colRunLen >= 5) score += 3 + (colRunLen - 5);
          colRunColor = grid[c][r];
          colRunLen = 1;
        }
      }
      if (rowRunLen >= 5) score += 3 + (rowRunLen - 5);
      if (colRunLen >= 5) score += 3 + (colRunLen - 5);
    }

    // Rule 2: 2x2 blocks
    for (let r = 0; r < size - 1; r += 1) {
      for (let c = 0; c < size - 1; c += 1) {
        const v = grid[r][c];
        if (v === grid[r][c + 1] && v === grid[r + 1][c] && v === grid[r + 1][c + 1]) {
          score += 3;
        }
      }
    }

    // Rule 3: 1:1:3:1:1 finder-like patterns
    const matchFinderPat = (arr, start) => {
      const a =
        arr[start] === 1 &&
        arr[start + 1] === 0 &&
        arr[start + 2] === 1 &&
        arr[start + 3] === 1 &&
        arr[start + 4] === 1 &&
        arr[start + 5] === 0 &&
        arr[start + 6] === 1 &&
        arr[start + 7] === 0 &&
        arr[start + 8] === 0 &&
        arr[start + 9] === 0 &&
        arr[start + 10] === 0;
      const b =
        arr[start] === 0 &&
        arr[start + 1] === 0 &&
        arr[start + 2] === 0 &&
        arr[start + 3] === 0 &&
        arr[start + 4] === 1 &&
        arr[start + 5] === 0 &&
        arr[start + 6] === 1 &&
        arr[start + 7] === 1 &&
        arr[start + 8] === 1 &&
        arr[start + 9] === 0 &&
        arr[start + 10] === 1;
      return a || b;
    };

    const colLine = new Int8Array(size);
    for (let i = 0; i < size; i += 1) {
      for (let r = 0; r < size; r += 1) colLine[r] = grid[r][i];
      for (let s = 0; s <= size - 11; s += 1) {
        if (matchFinderPat(grid[i], s)) score += 40;
        if (matchFinderPat(colLine, s)) score += 40;
      }
    }

    // Rule 4: dark ratio deviation from 50%
    const pct = (darkCount * 100) / (size * size);
    const k = Math.floor(Math.abs(pct - 50) / 5);
    score += k * 10;
    return score;
  };

  let bestGrid = null;
  let bestScore = Infinity;

  for (let mask = 0; mask < 8; mask += 1) {
    const candidate = baseGrid.map((row, r) => {
      const copy = new Int8Array(size);
      for (let c = 0; c < size; c += 1) {
        const val = row[c] < 0 ? 0 : row[c];
        copy[c] = !isFunc[r][c] && maskFn(mask, r, c) ? val ^ 1 : val;
      }
      return copy;
    });
    writeFormat(candidate, mask);
    const sc = evaluatePenalty(candidate);
    if (sc < bestScore) {
      bestScore = sc;
      bestGrid = candidate;
    }
  }

  return { size, grid: bestGrid };
}

export function renderQrSvg(text) {
  const { size, grid } = buildQrMatrix(text);
  const quiet = 4;
  const full = size + quiet * 2;
  const rects = [];
  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      if (grid[r][c] === 1) {
        rects.push(`<rect x="${c + quiet}" y="${r + quiet}" width="1" height="1" fill="#000"/>`);
      }
    }
  }
  return `<svg class="sl-qr-svg" viewBox="0 0 ${full} ${full}" shape-rendering="crispEdges" role="img" aria-label="Mã QR đơn hàng"><rect x="0" y="0" width="${full}" height="${full}" fill="#fff"/>${rects.join(
    ''
  )}</svg>`;
}

export function buildJntCopyText(order = {}, senderInfo) {
  const sender = senderInfo || getSavedSenderInfo();
  const weightGrams = Math.max(50, Math.round(Number(order.weight_grams) || 500));
  const itemsText = (order.items || [])
    .map(
      (i) =>
        `${i.product_name || 'Sản phẩm'}${i.variant_label ? ` (${i.variant_label})` : ''} x${
          Number(i.quantity) || 1
        }`
    )
    .join(', ');

  return [
    `Mã đơn shop: ${order.order_code || ''}`,
    `Người gửi: ${sender.name} - ${sender.phone} (${sender.address})`,
    `Người nhận: ${order.customer_name || ''}`,
    `SĐT người nhận: ${order.customer_phone || ''}`,
    `Địa chỉ giao: ${order.shipping_address || ''}`,
    `Tiền thu hộ COD: ${Math.max(0, Math.round(Number(order.total_amount) || 0))} VND`,
    `Khối lượng: ${weightGrams}g (${(weightGrams / 1000).toFixed(2)} kg)`,
    `Hàng hóa: ${itemsText || 'Phụ kiện & Gia dụng'}`,
    order.note ? `Ghi chú: ${order.note}` : 'Ghi chú: Cho khách xem hàng trước khi thanh toán'
  ].join('\n');
}

function getCarrierDisplayMeta(carrierRaw, totalAmount) {
  const c = String(carrierRaw || 'J&T Express').trim();
  const upper = c.toUpperCase();
  const isPaidZero = Math.round(Number(totalAmount) || 0) <= 0;

  let carrierLabel = c || 'J&T EXPRESS';
  let tagPrefix = 'NJ';
  if (upper.includes('J&T')) {
    carrierLabel = 'J&T EXPRESS';
    tagPrefix = 'J&T';
  } else if (upper.includes('GHN') || upper.includes('NHANH')) {
    carrierLabel = 'GIAO HÀNG NHANH';
    tagPrefix = 'GHN';
  } else if (upper.includes('GHTK') || upper.includes('TIẾT KIỆM')) {
    carrierLabel = 'GHTK EXPRESS';
    tagPrefix = 'GHTK';
  } else if (upper.includes('VIETTEL') || upper.includes('VTP')) {
    carrierLabel = 'VIETTEL POST';
    tagPrefix = 'VTP';
  } else if (upper.includes('TỰ GIAO') || upper.includes('SHOP')) {
    carrierLabel = 'SHOP GIAO COD';
    tagPrefix = 'NJ';
  }

  return {
    carrierLabel,
    serviceBadge: isPaidZero ? `${tagPrefix}-0Đ` : `${tagPrefix}-COD`
  };
}

export function buildShippingLabelHtml(order = {}, options = {}) {
  const sender = {
    ...DEFAULT_SENDER,
    ...(options.sender || {})
  };
  const paperSize = ['a6', 'a5', 'a4'].includes(options.paperSize) ? options.paperSize : 'a6';
  const showItems = options.showItems !== false;
  const allowInspect = options.allowInspect !== false;
  const carrier = options.carrier ?? order.shipping_carrier ?? 'J&T Express';
  const trackingCode = String(options.trackingCode ?? order.tracking_code ?? '')
    .trim()
    .toUpperCase();
  const orderCode = String(order.order_code || 'NJ-ORDER')
    .trim()
    .toUpperCase();
  const primaryCode = trackingCode || orderCode;
  const sortingCodeRaw = String(options.sortingCode ?? order.sorting_code ?? '')
    .trim()
    .toUpperCase();
  const autoSortCode = `NJ-COD-${String(order.id || 1).padStart(3, '0')}`;
  const sortingCode = sortingCodeRaw || autoSortCode;

  const weightGrams = Math.max(
    50,
    Math.round(Number(options.weightGrams ?? order.weight_grams) || 500)
  );
  const weightKgStr = `${(weightGrams / 1000).toFixed(3)} KG`;

  const totalAmount = Math.max(0, Math.round(Number(order.total_amount) || 0));
  const subtotal = Math.max(0, Math.round(Number(order.subtotal) || 0));
  const discountAmount = Math.max(0, Math.round(Number(order.discount_amount) || 0));
  const shippingFee = Math.max(0, Math.round(Number(order.shipping_fee) || 0));

  const items = Array.isArray(order.items) ? order.items : [];
  const totalQty = items.reduce((sum, item) => sum + (Number(item.quantity) || 1), 0);

  const originBase = String(options.originUrl || 'https://nhok-jin-shop.onrender.com').replace(
    /\/+$/,
    ''
  );
  const qrPayload = `${originBase}/?track=${encodeURIComponent(orderCode)}`;

  const { carrierLabel, serviceBadge } = getCarrierDisplayMeta(carrier, totalAmount);
  const barcodeSvg = renderCode128Svg(primaryCode, { height: 58 });
  const qrSvg = renderQrSvg(qrPayload);

  const railText = `${escapeXml(primaryCode)} &nbsp;&nbsp; ${escapeXml(
    primaryCode
  )} &nbsp;&nbsp; ${escapeXml(primaryCode)}`;

  const itemsHtml = items.length
    ? items
        .map(
          (item, idx) => `
          <tr>
            <td style="text-align:center;">${idx + 1}</td>
            <td>
              <div class="sl-item-name">${escapeXml(item.product_name || 'Sản phẩm')}</div>
              ${
                item.variant_label
                  ? `<div class="sl-item-var">Phân loại: ${escapeXml(item.variant_label)}</div>`
                  : ''
              }
            </td>
            <td style="text-align:center;" class="tabular">${Number(item.quantity) || 1}</td>
            <td style="text-align:right;" class="tabular">${formatVndSafe(item.unit_price)}</td>
            <td style="text-align:right;font-weight:700;" class="tabular">${formatVndSafe(
              item.line_total
            )}</td>
          </tr>
        `
        )
        .join('')
    : '<tr><td colspan="5" style="text-align:center;">Chưa có danh sách sản phẩm</td></tr>';

  return `
    <article class="sl-sheet sl-size-${escapeXml(paperSize)}">
      <div class="sl-rail sl-rail-left" aria-hidden="true"><span>${railText}</span></div>
      <div class="sl-main">
        <header class="sl-header">
          <div class="sl-brand-left">
            <img src="/images/logo.jpg" alt="Nhok Jin Shop" class="sl-brand-logo">
            <div class="sl-brand-names">
              <strong class="sl-shop-title">Nhok Jin Shop</strong>
              <span class="sl-shop-sub">Zalo: ${escapeXml(sender.phone)}</span>
            </div>
          </div>
          <div class="sl-carrier-center">
            <span class="sl-carrier-badge">${escapeXml(carrierLabel)}</span>
          </div>
          <div class="sl-service-box">${escapeXml(serviceBadge)}</div>
        </header>

        <section class="sl-barcode-box">
          ${barcodeSvg}
          <div class="sl-barcode-text">${escapeXml(primaryCode)}</div>
        </section>

        <section class="sl-body-grid">
          <div class="sl-col-left">
            <div class="sl-cell sl-sender-cell">
              <div class="sl-cell-label">Người gửi: <strong>${escapeXml(sender.name)}</strong> — <span class="mono">${escapeXml(sender.phone)}</span></div>
              <div class="sl-sender-addr">${escapeXml(sender.address)}</div>
            </div>
            <div class="sl-cell sl-recip-name-cell">
              <span class="sl-cell-label">Người nhận:</span>
              <strong class="sl-recip-name">${escapeXml(order.customer_name || 'Khách hàng')}</strong>
              <span class="sl-recip-phone mono">${escapeXml(order.customer_phone || '')}</span>
            </div>
            <div class="sl-cell sl-recip-addr-cell">
              ${escapeXml(order.shipping_address || '')}
            </div>
          </div>

          <div class="sl-col-right">
            <div class="sl-cell sl-sort-cell">${escapeXml(sortingCode)}</div>
            <div class="sl-cell sl-inspect-cell">
              <div class="sl-inspect-badge">${totalAmount > 0 ? 'THU HỘ COD' : 'ĐƠN 0Đ'}</div>
              <div class="sl-inspect-note">${
                allowInspect ? '✓ Cho kiểm tra hàng' : '✕ Không đồng kiểm'
              }</div>
            </div>
            <div class="sl-cell sl-qr-cell">
              ${qrSvg}
            </div>
          </div>
        </section>

        <section class="sl-cod-row">
          <div class="sl-cod-banner">
            <span class="sl-cod-tag">COD</span>
            <strong class="sl-cod-val tabular">${
              totalAmount > 0 ? formatVndSafe(totalAmount) : '0₫ (ĐÃ TT)'
            }</strong>
          </div>
          <div class="sl-weight-cell">
            <div class="sl-small-lbl">Trọng lượng tính phí:</div>
            <strong class="tabular">${escapeXml(weightKgStr)}</strong>
            <div class="sl-small-lbl">SL: ${totalQty} sản phẩm</div>
          </div>
          <div class="sl-sign-cell">
            <div class="sl-small-lbl">Người nhận ký:</div>
            <div class="sl-sign-space"></div>
            <div class="sl-sign-hint">(Xác nhận hàng nguyên vẹn)</div>
          </div>
        </section>

        <section class="sl-meta-row">
          <div>
            <span>Order ID: <strong class="mono">${escapeXml(orderCode)}</strong></span>
            ${
              trackingCode && trackingCode !== orderCode
                ? `<span style="margin-left:8px;">Vận đơn: <strong class="mono">${escapeXml(
                    trackingCode
                  )}</strong></span>`
                : ''
            }
          </div>
          <div>Thời gian đặt hàng: <strong class="mono">${escapeXml(
            formatOrderTimeCompact(order.created_at)
          )}</strong></div>
        </section>

        ${
          showItems
            ? `
          <section class="sl-items-section">
            <div class="sl-items-head">
              <strong>NỘI DUNG HÀNG HÓA &amp; HÓA ĐƠN BÁN LẺ</strong>
              <span>Tổng SL: ${totalQty}</span>
            </div>
            <table class="sl-items-table">
              <thead>
                <tr>
                  <th style="width:24px;text-align:center;">#</th>
                  <th>Sản phẩm / Phân loại</th>
                  <th style="width:28px;text-align:center;">SL</th>
                  <th style="width:68px;text-align:right;">Đơn giá</th>
                  <th style="width:74px;text-align:right;">T.Tiền</th>
                </tr>
              </thead>
              <tbody>${itemsHtml}</tbody>
            </table>
            ${
              order.note
                ? `<div class="sl-order-note"><strong>Ghi chú khách:</strong> ${escapeXml(
                    order.note
                  )}</div>`
                : ''
            }
            <div class="sl-totals-bar tabular">
              <span>Tạm tính: <strong>${formatVndSafe(subtotal)}</strong></span>
              <span>Giảm: <strong>-${formatVndSafe(discountAmount)}</strong></span>
              <span>Ship: <strong>${formatVndSafe(shippingFee)}</strong></span>
              <span>Tổng COD: <strong>${formatVndSafe(totalAmount)}</strong></span>
            </div>
            <div class="sl-support-foot">
              Cảm ơn Quý khách đã ủng hộ Nhok Jin Shop • Cần hỗ trợ gọi/Zalo: ${escapeXml(
                sender.phone
              )}
            </div>
          </section>
        `
            : ''
        }
      </div>
      <div class="sl-rail sl-rail-right" aria-hidden="true"><span>${railText}</span></div>
    </article>
  `;
}

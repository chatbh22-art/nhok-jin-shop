'use strict';

const { parseVariantGroups } = require('./utils/helpers');

const ORDER_STATUS_VI = {
  pending: 'Chờ xác nhận',
  confirmed: 'Đã xác nhận',
  shipping: 'Đang giao hàng',
  delivered: 'Đã giao thành công',
  cancelled: 'Đã hủy'
};

const STOP_WORDS = new Set([
  'gia',
  'bao',
  'nhieu',
  'tien',
  'co',
  'khong',
  'ko',
  'k',
  'con',
  'hang',
  'het',
  'mua',
  'dat',
  'shop',
  'oi',
  'ad',
  'admin',
  'cho',
  'hoi',
  'xem',
  'ban',
  'cua',
  'la',
  'the',
  'nao',
  'sao',
  'tu',
  'van',
  'minh',
  'em',
  'anh',
  'chi',
  'banh',
  'nay',
  'kia',
  'do',
  've',
  'voi',
  'giup',
  'nhe',
  'nha',
  'a',
  'ạ',
  'với',
  'tim',
  'san',
  'pham',
  'mau',
  'phien',
  'loai',
  'bao',
  'hanh',
  'khuyen',
  'mai'
]);

function normalizeVi(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/đ/g, 'd')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function formatVnd(amount) {
  return `${Math.max(0, Math.round(Number(amount) || 0)).toLocaleString('vi-VN')}₫`;
}

function getWelcomeMessage() {
  return (
    'Xin chào! Mình là Trợ lý AI của Nhok Jin Shop 🤖\n' +
    'Bạn có thể nhắn hỏi giá sản phẩm, tồn kho, mã giảm giá, tra cứu đơn COD (nhập mã NJ-...) hoặc nhắn trực tiếp cho Chủ shop — tin nhắn sẽ báo chuông ngay tới App Quản trị & chủ shop trả lời tại đây nhé!'
  );
}

function formatVariantSummary(variantsJson) {
  const groups = parseVariantGroups(variantsJson);
  if (!groups.length) return '';
  return groups
    .map((g) => `${g.name}: ${g.options.map((o) => o.label).join(', ')}`)
    .join(' | ');
}

function formatProductAnswer(p) {
  const stockTxt = Number(p.stock) > 0 ? `Còn ${p.stock} chiếc` : 'Tạm hết hàng';
  const varTxt = formatVariantSummary(p.variants_json);
  const origTxt =
    Number(p.original_price) > Number(p.sale_price)
      ? ` (giá gốc ${formatVnd(p.original_price)})`
      : '';
  return (
    `• ${p.name} — Giá ưu đãi ${formatVnd(p.sale_price)}${origTxt} · ${stockTxt}` +
    (varTxt ? ` · ${varTxt}` : '') +
    ` · Bảo hành ${p.warranty_months || 12} tháng\n` +
    `  Xem chi tiết: /san-pham/${p.slug}`
  );
}

function extractSlugFromPageUrl(pageUrl) {
  const raw = String(pageUrl || '').trim();
  const match = raw.match(/\/san-pham\/([^/?#]+)/);
  if (!match) return '';
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}

async function generateBotReply(db, rawMessage, context = {}) {
  const text = String(rawMessage || '').trim();
  const norm = normalizeVi(text);

  // 1. Direct order code lookup (e.g. NJ-20261215-AB12)
  const orderMatch = text.toUpperCase().match(/\bNJ-\d{6,10}-[A-Z0-9]{3,8}\b/);
  if (orderMatch) {
    const orderCode = orderMatch[0];
    const order = await db.get(
      'SELECT order_code, status, total_amount, customer_name FROM orders WHERE UPPER(order_code) = ?',
      [orderCode]
    );
    if (order) {
      const statusLabel = ORDER_STATUS_VI[order.status] || order.status;
      return (
        `📦 Thông tin đơn hàng ${order.order_code}:\n` +
        `• Trạng thái: ${statusLabel}\n` +
        `• Tổng thanh toán COD: ${formatVnd(order.total_amount)}\n` +
        `• Khách hàng: ${order.customer_name}\n\n` +
        `Tin nhắn này cũng đã gửi tới App Chủ shop — nếu cần đổi địa chỉ hoặc hỗ trợ gấp bạn nhắn thêm tại đây hoặc Zalo 0708776481 nhé!`
      );
    }
    return (
      `Mình chưa tìm thấy đơn hàng có mã ${orderCode} trên hệ thống. ` +
      `Bạn vui lòng kiểm tra lại mã đơn hoặc để lại SĐT — Chủ shop sẽ kiểm tra và phản hồi ngay!`
    );
  }

  // 2. Direct human / Zalo / contact request
  if (
    /\b(zalo|sdt|so dien thoai|hotline|goi dien|lien he|email|mail|chu shop|nhan vien|gap nguoi|nguoi that|tu van vien)\b/.test(
      norm
    )
  ) {
    return (
      `💬 Tin nhắn của bạn đã được chuyển thẳng kèm chuông báo tới App Quản trị của Chủ shop Nhok Jin — chủ shop sẽ trả lời bạn ngay tại khung chat này!\n\n` +
      `Hoặc bạn có thể liên hệ nhanh qua:\n` +
      `• Zalo / SĐT: https://zalo.me/0708776481 (0708776481)\n` +
      `• Email: tranminhhoang18111993@gmail.com`
    );
  }

  // 3. Vouchers / Discounts / Shipping / COD policy
  if (
    /\b(voucher|ma giam|giam gia|khuyen mai|freeship|free ship|mien phi ship|phi ship|ship|van chuyen|giao hang|cod|thanh toan)\b/.test(
      norm
    )
  ) {
    const vouchers = await db.all(
      'SELECT code, discount_type, discount_value, min_order, max_discount FROM vouchers WHERE is_active = 1 ORDER BY id ASC'
    );
    const vLines = vouchers.length
      ? vouchers
          .map((v) => {
            if (v.discount_type === 'freeship') {
              return `• ${v.code}: Miễn phí vận chuyển (tối đa ${formatVnd(v.max_discount || 30000)})`;
            }
            if (v.discount_type === 'percent') {
              return `• ${v.code}: Giảm ${v.discount_value}% (đơn từ ${formatVnd(v.min_order)}, tối đa ${formatVnd(v.max_discount)})`;
            }
            return `• ${v.code}: Giảm ngay ${formatVnd(v.discount_value)} (đơn từ ${formatVnd(v.min_order)})`;
          })
          .join('\n')
      : '• Hiện shop đang áp dụng giá khuyến mãi trực tiếp trên từng sản phẩm.';

    return (
      `🎟️ Ưu đãi & Giao hàng tại Nhok Jin Shop:\n${vLines}\n` +
      `• Freeship toàn quốc cho đơn từ 500.000₫ (dưới 500k phí ship 30.000₫).\n` +
      `• Thanh toán COD toàn quốc — được mở hộp đồng kiểm ngoại quan trước khi trả tiền.`
    );
  }

  // 4. Warranty & Return policy
  if (/\b(bao hanh|doi tra|hang loi|chinh hang|dong kiem|kiem hang)\b/.test(norm)) {
    return (
      `🛡️ Chính sách bảo hành & kiểm hàng tại Nhok Jin Shop:\n` +
      `• Bảo hành chính hãng 12–24 tháng tùy sản phẩm.\n` +
      `• Giao COD toàn quốc, hỗ trợ mở hộp đồng kiểm ngoại quan trước khi thanh toán.\n` +
      `• Hỗ trợ đổi mới nhanh nếu sản phẩm gặp lỗi kỹ thuật từ nhà sản xuất.`
    );
  }

  // 5. Product search against live DB (check active products & current PDP context)
  const products = await db.all(
    `SELECT id, name, slug, sku, short_desc, original_price, sale_price, stock, warranty_months, variants_json, is_flash_sale, is_featured, sold_count
     FROM products WHERE is_active = 1
     ORDER BY is_featured DESC, is_flash_sale DESC, sold_count DESC, id DESC`
  );

  // If visitor is currently on a product detail page and asks about "sản phẩm này" / "giá" / "màu"
  const pageSlug = extractSlugFromPageUrl(context.page_url);
  if (
    pageSlug &&
    /\b(san pham nay|cai nay|mau nay|con nay|gia bao nhieu|con hang|may mau|bao hanh)\b/.test(
      norm
    )
  ) {
    const currentProd = products.find((p) => p.slug === pageSlug);
    if (currentProd) {
      return (
        `🔎 Thông tin sản phẩm bạn đang xem:\n${formatProductAnswer(currentProd)}\n\n` +
        `Chủ shop cũng đã nhận được tin nhắn của bạn — bạn cần tư vấn chọn phiên bản nào cứ nhắn tiếp nhé!`
      );
    }
  }

  const queryTokens = norm
    .split(' ')
    .filter((tok) => tok.length >= 2 && !STOP_WORDS.has(tok));

  if (queryTokens.length > 0 && products.length > 0) {
    const scored = [];
    for (const p of products) {
      const hay = normalizeVi(
        `${p.name} ${p.sku} ${p.short_desc} ${formatVariantSummary(p.variants_json)}`
      );
      let score = 0;
      for (const tok of queryTokens) {
        if (hay.includes(tok)) score += tok.length >= 3 ? 2 : 1;
      }
      if (score > 0) {
        scored.push({ product: p, score });
      }
    }
    scored.sort((a, b) => b.score - a.score);
    if (scored.length > 0) {
      const topMatches = scored.slice(0, 3).map((entry) => formatProductAnswer(entry.product));
      return (
        `🔍 Mình tìm thấy sản phẩm phù hợp trên shop:\n${topMatches.join('\n')}\n\n` +
        `Tin nhắn của bạn đã gửi đồng thời tới Chủ shop — bạn có thể bấm vào link sản phẩm để đặt COD hoặc chờ chủ shop tư vấn thêm tại đây nhé!`
      );
    }
  }

  // 6. Generic catalog / Flash sale browsing
  if (
    /\b(flash sale|deal|san pham|ban gi|co ban gi|danh muc|ban chay|noi bat|xem hang|tat ca)\b/.test(
      norm
    )
  ) {
    if (!products.length) {
      return (
        `Hiện kho sản phẩm đang được chủ shop cập nhật thêm mẫu mới. ` +
        `Tin nhắn của bạn đã gửi thẳng tới Chủ shop Nhok Jin — chủ shop sẽ phản hồi ngay cho bạn hoặc liên hệ Zalo 0708776481 nhé!`
      );
    }
    const top4 = products.slice(0, 4).map(formatProductAnswer).join('\n');
    return (
      `⚡ Một số sản phẩm nổi bật đang mở bán tại Nhok Jin Shop:\n${top4}\n\n` +
      `Bạn quan tâm mẫu nào chỉ cần nhắn tên sản phẩm, mình sẽ báo giá & tồn kho chi tiết ngay!`
    );
  }

  // 7. Greeting
  if (/^(xin )?(chao|hi|hello|alo|hey|shop oi|ad oi|cho minh hoi|shop)\b/.test(norm)) {
    return (
      `Chào bạn! Rất vui được hỗ trợ bạn tại Nhok Jin Shop 😊\n` +
      `Bạn muốn xem sản phẩm nào, kiểm tra mã giảm giá hay tra cứu đơn COD? Hãy nhắn nhu cầu — cả Trợ lý AI và Chủ shop đều nhận được tin nhắn để trả lời bạn ngay nhé!`
    );
  }

  // 8. Fallback when bot isn't sure — reassure customer that Owner also received the notification
  return (
    `Cảm ơn bạn đã nhắn tin cho Nhok Jin Shop! 📩 Tin nhắn của bạn đã được gửi kèm thông báo chuông tới App Quản trị của Chủ shop — chủ shop sẽ phản hồi trực tiếp tại đây trong giây lát.\n\n` +
    `Trong lúc chờ, bạn có thể nhắn:\n` +
    `• Tên sản phẩm cần tìm (hoặc "Flash Sale")\n` +
    `• "Mã giảm giá" để xem ưu đãi & Freeship\n` +
    `• Mã đơn hàng (VD: NJ-...) để tra cứu tự động\n` +
    `• Hoặc nhắn Zalo nhanh: https://zalo.me/0708776481 (0708776481)`
  );
}

module.exports = {
  generateBotReply,
  getWelcomeMessage,
  normalizeVi
};

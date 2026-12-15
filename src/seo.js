'use strict';

function escapeHtml(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeXml(value) {
  return escapeHtml(value);
}

function safeJsonLd(obj) {
  return JSON.stringify(obj)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026');
}

function formatVnd(amount) {
  const num = Math.round(Number(amount) || 0);
  return `${num.toLocaleString('vi-VN')}₫`;
}

function truncateSeoText(text, maxLen = 158) {
  const cleaned = String(text || '').replace(/\s+/g, ' ').trim();
  if (!cleaned) return '';
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, maxLen - 1).trimEnd()}…`;
}

function resolveSiteOrigin(req) {
  const rawEnv = String(process.env.SITE_URL || '').trim().replace(/\/+$/, '');
  if (/^https?:\/\/[^/\s?#]+$/i.test(rawEnv)) {
    return rawEnv;
  }
  const host = req && typeof req.get === 'function' ? String(req.get('host') || '').trim() : '';
  const proto = req && req.protocol ? String(req.protocol).trim() : 'http';
  if (host) {
    return `${proto}://${host}`;
  }
  return 'http://localhost:3000';
}

function toAbsoluteUrl(origin, value) {
  const raw = String(value || '').trim();
  if (!raw) {
    return `${origin}/images/logo.jpg`;
  }
  if (/^https?:\/\//i.test(raw)) {
    return raw;
  }
  const normalized = raw.startsWith('/') ? raw : `/${raw}`;
  return `${origin}${normalized}`;
}

function getGoogleVerificationTag() {
  const token = String(process.env.GOOGLE_SITE_VERIFICATION || '').trim();
  if (!token) return '';
  return `  <meta name="google-site-verification" content="${escapeHtml(token)}">\n`;
}

function renderRobotsTxt(origin) {
  return [
    'User-agent: *',
    'Allow: /',
    'Allow: /san-pham/',
    'Disallow: /api/',
    'Disallow: /verify',
    'Disallow: /admin',
    '',
    `Sitemap: ${origin}/sitemap.xml`,
    ''
  ].join('\n');
}

function formatIsoDate(value) {
  const raw = String(value || '').trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(raw)) {
    return raw.slice(0, 10);
  }
  return new Date().toISOString().slice(0, 10);
}

function renderSitemapXml(origin, products = []) {
  const today = new Date().toISOString().slice(0, 10);
  const urlEntries = [
    [
      '  <url>',
      `    <loc>${escapeXml(`${origin}/`)}</loc>`,
      `    <lastmod>${today}</lastmod>`,
      '    <changefreq>daily</changefreq>',
      '    <priority>1.0</priority>',
      '  </url>'
    ].join('\n')
  ];

  for (const p of products) {
    if (!p || !p.slug) continue;
    const loc = `${origin}/san-pham/${encodeURIComponent(p.slug)}`;
    const lastmod = formatIsoDate(p.updated_at || p.created_at);
    urlEntries.push(
      [
        '  <url>',
        `    <loc>${escapeXml(loc)}</loc>`,
        `    <lastmod>${lastmod}</lastmod>`,
        '    <changefreq>weekly</changefreq>',
        '    <priority>0.8</priority>',
        '  </url>'
      ].join('\n')
    );
  }

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...urlEntries,
    '</urlset>',
    ''
  ].join('\n');
}

function buildProductCardHtml(p) {
  const slugUrl = `/san-pham/${encodeURIComponent(p.slug)}`;
  const stockClass = p.stock === 0 ? 'stock-out' : p.stock <= 5 ? 'stock-low' : 'stock-ok';
  const stockText =
    p.stock === 0 ? 'Hết hàng' : p.stock <= 5 ? `Còn ${p.stock} chiếc` : `Sẵn kho (${p.stock})`;
  const discountBadge =
    p.discount_percent > 0
      ? `<span class="discount-tag badge-corner-left tabular">-${p.discount_percent}%</span>`
      : '';
  const flashBadge = p.is_flash_sale ? '<span class="badge-corner-right">⚡ SALE</span>' : '';
  const origPrice =
    p.original_price > p.sale_price
      ? `<span class="product-orig-price tabular">${formatVnd(p.original_price)}</span>`
      : '';

  return `
    <article class="product-card">
      <div class="product-thumb" data-open-detail="${p.id}">
        ${discountBadge}
        ${flashBadge}
        <a href="${slugUrl}" aria-label="${escapeHtml(p.name)}" style="display:block;width:100%;height:100%;">
          <img src="${escapeHtml(p.image_url || '/images/logo.jpg')}" alt="${escapeHtml(p.name)}" loading="lazy">
        </a>
      </div>
      <div class="product-cat-label">${escapeHtml(p.category_icon)} ${escapeHtml(p.category_name)}</div>
      <h3 class="product-title"><a href="${slugUrl}">${escapeHtml(p.name)}</a></h3>
      <p class="product-short-desc">${escapeHtml(p.short_desc)}</p>
      <div class="product-meta-row">
        <span class="rating-pill tabular">★ ${Number(p.rating || 5).toFixed(1)} · Đã bán ${Number(p.sold_count || 0)}</span>
        <span class="${stockClass} tabular">${stockText}</span>
      </div>
      <div class="product-price-block">
        <span class="product-sale-price tabular">${formatVnd(p.sale_price)}</span>
        ${origPrice}
      </div>
      <div class="product-actions">
        <a href="${slugUrl}" class="btn btn-outline btn-sm">Chi tiết</a>
        <button type="button" class="btn btn-promo btn-sm" data-add-cart="${p.id}" ${p.stock <= 0 ? 'disabled' : ''}>
          ${p.stock <= 0 ? 'Hết hàng' : '+ Thêm vào giỏ'}
        </button>
      </div>
    </article>
  `;
}

function renderHomePageHtml(indexHtmlTemplate, origin, products = []) {
  const canonicalUrl = `${origin}/`;
  const logoUrl = toAbsoluteUrl(origin, '/images/logo.jpg');
  const title = 'Nhok Jin Shop — Điện Tử & Gia Dụng Chính Hãng, Deal Sốc Giao COD';
  const desc =
    'Nhok Jin Shop chuyên thiết bị điện tử, phụ kiện công nghệ và gia dụng thông minh chính hãng. Flash Sale giảm tới 40%, miễn phí vận chuyển từ 500K, giao hàng COD toàn quốc.';

  const graph = [
    {
      '@type': 'Store',
      '@id': `${origin}/#store`,
      name: 'Nhok Jin Shop',
      url: canonicalUrl,
      logo: logoUrl,
      image: logoUrl,
      priceRange: '₫₫',
      description: desc
    },
    {
      '@type': 'WebSite',
      '@id': `${origin}/#website`,
      name: 'Nhok Jin Shop',
      url: canonicalUrl,
      inLanguage: 'vi',
      publisher: { '@id': `${origin}/#store` },
      potentialAction: {
        '@type': 'SearchAction',
        target: `${origin}/?q={search_term_string}`,
        'query-input': 'required name=search_term_string'
      }
    }
  ];

  if (products.length > 0) {
    graph.push({
      '@type': 'ItemList',
      name: 'Sản phẩm nổi bật tại Nhok Jin Shop',
      numberOfItems: Math.min(24, products.length),
      itemListElement: products.slice(0, 24).map((p, idx) => ({
        '@type': 'ListItem',
        position: idx + 1,
        url: `${origin}/san-pham/${encodeURIComponent(p.slug)}`,
        name: p.name
      }))
    });
  }

  const seoHead = [
    getGoogleVerificationTag().trimEnd(),
    `  <link rel="canonical" href="${escapeHtml(canonicalUrl)}">`,
    '  <meta name="robots" content="index, follow, max-image-preview:large">',
    '  <meta property="og:type" content="website">',
    '  <meta property="og:locale" content="vi_VN">',
    '  <meta property="og:site_name" content="Nhok Jin Shop">',
    `  <meta property="og:title" content="${escapeHtml(title)}">`,
    `  <meta property="og:description" content="${escapeHtml(desc)}">`,
    `  <meta property="og:url" content="${escapeHtml(canonicalUrl)}">`,
    `  <meta property="og:image" content="${escapeHtml(logoUrl)}">`,
    '  <meta name="twitter:card" content="summary_large_image">',
    `  <meta name="twitter:title" content="${escapeHtml(title)}">`,
    `  <meta name="twitter:description" content="${escapeHtml(desc)}">`,
    `  <meta name="twitter:image" content="${escapeHtml(logoUrl)}">`,
    `  <script type="application/ld+json">${safeJsonLd({ '@context': 'https://schema.org', '@graph': graph })}</script>`
  ]
    .filter(Boolean)
    .join('\n');

  const ssrProductsHtml =
    products.length > 0
      ? products.slice(0, 24).map(buildProductCardHtml).join('\n')
      : `
        <div class="empty-catalog">
          <h3 style="margin:0 0 8px;">Gian hàng đang cập nhật sản phẩm mới</h3>
          <p style="margin:0;color:var(--text-on-light-muted);">Các sản phẩm điện tử &amp; gia dụng mới nhất của Nhok Jin Shop sẽ sớm lên kệ tại đây.</p>
        </div>
      `;

  return indexHtmlTemplate
    .replace('<!-- __SEO_HEAD__ -->', seoHead)
    .replace('<!-- __SSR_PRODUCTS__ -->', ssrProductsHtml);
}

function renderProductPageHtml(origin, product, relatedProducts = []) {
  const canonicalPath = `/san-pham/${encodeURIComponent(product.slug)}`;
  const canonicalUrl = `${origin}${canonicalPath}`;
  const imageUrl = toAbsoluteUrl(origin, product.image_url);
  const pageTitle = `${product.name} — ${formatVnd(product.sale_price)} | Nhok Jin Shop`;
  const seoDesc = truncateSeoText(
    product.short_desc ||
      product.description ||
      `${product.name} chính hãng tại Nhok Jin Shop. Giá ưu đãi ${formatVnd(product.sale_price)}, bảo hành ${product.warranty_months || 12} tháng, kiểm tra hàng trước khi thanh toán COD toàn quốc.`
  );
  const savings = Math.max(0, Number(product.original_price || 0) - Number(product.sale_price || 0));
  const outOfStock = Number(product.stock || 0) <= 0;
  const availabilityUrl = outOfStock
    ? 'https://schema.org/OutOfStock'
    : 'https://schema.org/InStock';

  const ldGraph = [
    {
      '@type': 'Product',
      name: product.name,
      sku: product.sku,
      image: [imageUrl],
      description: seoDesc,
      category: product.category_name || 'Điện tử & Gia dụng',
      brand: {
        '@type': 'Brand',
        name: 'Nhok Jin Shop'
      },
      offers: {
        '@type': 'Offer',
        url: canonicalUrl,
        priceCurrency: 'VND',
        price: Number(product.sale_price || 0),
        availability: availabilityUrl,
        itemCondition: 'https://schema.org/NewCondition',
        seller: {
          '@type': 'Organization',
          name: 'Nhok Jin Shop'
        }
      }
    },
    {
      '@type': 'BreadcrumbList',
      itemListElement: [
        {
          '@type': 'ListItem',
          position: 1,
          name: 'Trang chủ',
          item: `${origin}/`
        },
        {
          '@type': 'ListItem',
          position: 2,
          name: product.category_name || 'Sản phẩm',
          item: `${origin}/#san-pham`
        },
        {
          '@type': 'ListItem',
          position: 3,
          name: product.name,
          item: canonicalUrl
        }
      ]
    }
  ];

  const specsHtml =
    Array.isArray(product.specs) && product.specs.length > 0
      ? `
        <section class="pdp-section-block">
          <h2 class="pdp-subhead">Thông số kỹ thuật</h2>
          <table class="specs-table">
            <tbody>
              ${product.specs
                .map((s) => `<tr><th>${escapeHtml(s.label)}</th><td>${escapeHtml(s.value)}</td></tr>`)
                .join('')}
            </tbody>
          </table>
        </section>
      `
      : '';

  const relatedHtml =
    relatedProducts.length > 0
      ? `
        <section class="pdp-related-section">
          <div class="section-head">
            <div>
              <p class="section-eyebrow">Gợi ý dành riêng cho bạn</p>
              <h2 class="section-title">Sản phẩm liên quan</h2>
            </div>
            <a href="/#san-pham" class="btn btn-outline btn-sm">Xem tất cả sản phẩm</a>
          </div>
          <div class="product-grid">
            ${relatedProducts
              .map((rel) => {
                const relUrl = `/san-pham/${encodeURIComponent(rel.slug)}`;
                return `
                  <article class="product-card">
                    <div class="product-thumb">
                      ${rel.discount_percent > 0 ? `<span class="discount-tag badge-corner-left tabular">-${rel.discount_percent}%</span>` : ''}
                      <a href="${relUrl}" style="display:block;width:100%;height:100%;">
                        <img src="${escapeHtml(rel.image_url || '/images/logo.jpg')}" alt="${escapeHtml(rel.name)}" loading="lazy">
                      </a>
                    </div>
                    <div class="product-cat-label">${escapeHtml(rel.category_icon)} ${escapeHtml(rel.category_name)}</div>
                    <h3 class="product-title"><a href="${relUrl}">${escapeHtml(rel.name)}</a></h3>
                    <div class="product-price-block">
                      <span class="product-sale-price tabular">${formatVnd(rel.sale_price)}</span>
                      ${rel.original_price > rel.sale_price ? `<span class="product-orig-price tabular">${formatVnd(rel.original_price)}</span>` : ''}
                    </div>
                    <a href="${relUrl}" class="btn btn-promo btn-sm" style="width:100%;">Xem chi tiết</a>
                  </article>
                `;
              })
              .join('')}
          </div>
        </section>
      `
      : '';

  const productClientData = safeJsonLd({
    product_id: product.id,
    name: product.name,
    slug: product.slug,
    sale_price: Number(product.sale_price || 0),
    original_price: Number(product.original_price || 0),
    image_url: product.image_url || '/images/logo.jpg',
    stock: Number(product.stock || 0),
    canonical_url: canonicalUrl
  });

  return `<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
  <title>${escapeHtml(pageTitle)}</title>
  <meta name="description" content="${escapeHtml(seoDesc)}">
${getGoogleVerificationTag()}  <link rel="canonical" href="${escapeHtml(canonicalUrl)}">
  <meta name="robots" content="index, follow, max-image-preview:large">
  <meta property="og:type" content="product">
  <meta property="og:locale" content="vi_VN">
  <meta property="og:site_name" content="Nhok Jin Shop">
  <meta property="og:title" content="${escapeHtml(pageTitle)}">
  <meta property="og:description" content="${escapeHtml(seoDesc)}">
  <meta property="og:url" content="${escapeHtml(canonicalUrl)}">
  <meta property="og:image" content="${escapeHtml(imageUrl)}">
  <meta property="product:price:amount" content="${Number(product.sale_price || 0)}">
  <meta property="product:price:currency" content="VND">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${escapeHtml(pageTitle)}">
  <meta name="twitter:description" content="${escapeHtml(seoDesc)}">
  <meta name="twitter:image" content="${escapeHtml(imageUrl)}">
  <meta name="theme-color" content="#181A1F">
  <link rel="manifest" href="/manifest-shop.json">
  <link rel="apple-touch-icon" sizes="180x180" href="/images/icons/shop-180.png">
  <link rel="icon" type="image/png" href="/images/favicon.png">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Be+Vietnam+Pro:wght@400;500;600;700;800&family=JetBrains+Mono:wght@500;600;700&display=swap" rel="stylesheet">
  <link rel="stylesheet" href="/css/tokens.css?v=4">
  <link rel="stylesheet" href="/css/store.css?v=4">
  <script type="application/ld+json">${safeJsonLd({ '@context': 'https://schema.org', '@graph': ldGraph })}</script>
</head>
<body>
  <div class="promo-topbar">
    <div class="container promo-topbar-inner">
      <div class="promo-topbar-copy">
        <span>⚡ FLASH SALE GIẢM TỚI 40% · FREESHIP ĐƠN TỪ 500K · KIỂM TRA HÀNG TRƯỚC KHI TRẢ COD</span>
      </div>
      <div class="promo-topbar-codes">
        <a href="/#uu-dai" class="topbar-code-btn">XEM KHO VOUCHER</a>
      </div>
    </div>
  </div>

  <header class="site-header">
    <div class="container">
      <div class="header-inner">
        <a href="/" class="brand-link" aria-label="Trang chủ Nhok Jin Shop">
          <div class="brand-logo-wrap">
            <img src="/images/logo.jpg" alt="Logo Nhok Jin Shop">
          </div>
          <div class="brand-wordmark">
            <span class="brand-name">NHOK JIN SHOP</span>
            <span class="brand-sub">Điện tử &amp; Gia dụng thông minh</span>
          </div>
        </a>

        <form class="header-search" action="/" method="GET" role="search">
          <span class="search-icon" aria-hidden="true">🔍</span>
          <input type="search" name="q" placeholder="Tìm tai nghe, nồi chiên, sạc GaN, mã SKU..." aria-label="Tìm kiếm sản phẩm">
          <button type="submit" class="search-submit-btn">Tìm</button>
        </form>

        <nav class="header-nav" aria-label="Điều hướng chính">
          <a href="/" class="nav-link">Trang chủ</a>
          <a href="/#san-pham" class="nav-link">Sản phẩm</a>
          <a href="/#uu-dai" class="nav-link">Voucher</a>
          <a href="/#tra-cuu" class="nav-link">Tra cứu đơn</a>
        </nav>

        <div class="header-actions-right">
          <a href="/?cart=1" class="cart-trigger" aria-label="Mở giỏ hàng">
            <span>🛒 Giỏ hàng</span>
            <span class="cart-count-pill tabular" id="pdpCartCount">0</span>
          </a>
        </div>
      </div>
    </div>
  </header>

  <main class="seo-pdp-main">
    <div class="container">
      <nav class="breadcrumb-nav" aria-label="Breadcrumb">
        <a href="/">Trang chủ</a>
        <span aria-hidden="true">/</span>
        <a href="/#san-pham">${escapeHtml(product.category_name || 'Sản phẩm')}</a>
        <span aria-hidden="true">/</span>
        <span aria-current="page">${escapeHtml(product.name)}</span>
      </nav>

      <article class="pdp-shell">
        <div class="pdp-grid">
          <div class="pdp-media">
            ${product.discount_percent > 0 ? `<span class="discount-tag badge-corner-left tabular">GIẢM ${product.discount_percent}%</span>` : ''}
            ${product.is_flash_sale ? '<span class="badge-corner-right">⚡ DEAL HOT</span>' : ''}
            <img src="${escapeHtml(product.image_url || '/images/logo.jpg')}" alt="${escapeHtml(product.name)}">
          </div>

          <div class="pdp-info">
            <div class="pdp-badges">
              <span class="status-badge badge-confirmed">${escapeHtml(product.category_icon)} ${escapeHtml(product.category_name)}</span>
              <span class="mono pdp-sku">SKU: ${escapeHtml(product.sku)}</span>
            </div>

            <h1 class="pdp-title">${escapeHtml(product.name)}</h1>

            <div class="pdp-meta-line tabular">
              <span><strong style="color:#b45309;">★ ${Number(product.rating || 5).toFixed(1)}</strong></span>
              <span>Đã bán <strong>${Number(product.sold_count || 0)}</strong></span>
              <span>Bảo hành <strong>${Number(product.warranty_months || 12)} tháng</strong></span>
              <span>Kho: <strong class="${outOfStock ? 'stock-out' : 'stock-ok'}">${outOfStock ? 'Tạm hết hàng' : `${product.stock} chiếc`}</strong></span>
            </div>

            <div class="pdp-price-card">
              <div class="pdp-price-main">
                <span class="product-sale-price tabular" style="font-size:30px;">${formatVnd(product.sale_price)}</span>
                ${product.original_price > product.sale_price ? `<span class="product-orig-price tabular" style="font-size:16px;">${formatVnd(product.original_price)}</span>` : ''}
              </div>
              ${savings > 0 ? `<div class="pdp-savings">Tiết kiệm ngay ${formatVnd(savings)} khi đặt COD hôm nay</div>` : ''}
            </div>

            <p class="pdp-short-copy">${escapeHtml(product.short_desc || seoDesc)}</p>

            <div class="cod-banner" style="margin:14px 0 18px;">
              <span aria-hidden="true">✅</span>
              <div>
                <strong>Thanh toán COD toàn quốc:</strong> Mở hộp đồng kiểm ngoại quan trước khi thanh toán tiền mặt. Miễn phí ship cho đơn từ 500.000₫.
              </div>
            </div>

            <div class="pdp-actions">
              <div class="qty-controls">
                <button type="button" class="qty-btn" id="pdpQtyMinus" aria-label="Giảm số lượng">−</button>
                <span class="qty-val tabular" id="pdpQtyVal">1</span>
                <button type="button" class="qty-btn" id="pdpQtyPlus" aria-label="Tăng số lượng">+</button>
              </div>
              <button type="button" class="btn btn-outline" id="pdpAddCartBtn" ${outOfStock ? 'disabled' : ''}>
                ${outOfStock ? 'Tạm hết hàng' : '+ Thêm vào giỏ hàng'}
              </button>
              <button type="button" class="btn btn-promo" id="pdpBuyNowBtn" ${outOfStock ? 'disabled' : ''}>
                Mua ngay COD
              </button>
              <button type="button" class="btn btn-outline btn-sm" id="pdpCopyLinkBtn">
                🔗 Sao chép link
              </button>
            </div>

            <section class="pdp-section-block">
              <h2 class="pdp-subhead">Mô tả chi tiết sản phẩm</h2>
              <div class="pdp-description">${escapeHtml(product.description || product.short_desc || seoDesc)}</div>
            </section>

            ${specsHtml}
          </div>
        </div>
      </article>

      ${relatedHtml}
    </div>
  </main>

  <footer class="site-footer">
    <div class="container">
      <div class="footer-grid">
        <div>
          <div class="brand-link" style="margin-bottom:12px;">
            <div class="brand-logo-wrap">
              <img src="/images/logo.jpg" alt="Logo Nhok Jin Shop">
            </div>
            <div class="brand-wordmark">
              <span class="brand-name">NHOK JIN SHOP</span>
              <span class="brand-sub">Điện tử &amp; Gia dụng chính hãng</span>
            </div>
          </div>
          <p style="margin:0;font-size:13.5px;max-width:44ch;">
            Cửa hàng trực tuyến chuyên thiết bị công nghệ, âm thanh, sạc nhanh và gia dụng thông minh với chính sách kiểm hàng trước khi thanh toán COD.
          </p>
        </div>
        <div>
          <h3 class="footer-heading">Mua sắm nhanh</h3>
          <ul class="footer-links">
            <li><a href="/">Trang chủ Nhok Jin Shop</a></li>
            <li><a href="/#san-pham">Danh mục sản phẩm</a></li>
            <li><a href="/#uu-dai">Kho Voucher giảm giá</a></li>
            <li><a href="/#tra-cuu">Tra cứu đơn hàng COD</a></li>
          </ul>
        </div>
        <div>
          <h3 class="footer-heading">Hỗ trợ khách hàng</h3>
          <ul class="footer-links">
            <li>Hotline: <strong style="color:#fff;">1900 6868</strong> (8:00 - 22:00)</li>
            <li>Email: cskh@nhokjinshop.vn</li>
            <li>Thanh toán COD toàn quốc — Đồng kiểm khi nhận</li>
          </ul>
        </div>
      </div>
      <div class="footer-bottom">
        <span>© 2026 Nhok Jin Shop. Bản quyền thuộc về Nhok Jin Shop.</span>
      </div>
    </div>
  </footer>

  <div id="toastStack" class="toast-stack" aria-live="polite"></div>

  <script>
    (function () {
      var CART_KEY = 'nj_shop_cart_v1';
      var PRODUCT = ${productClientData};
      var qty = 1;

      function readCart() {
        try {
          var raw = localStorage.getItem(CART_KEY);
          var list = raw ? JSON.parse(raw) : [];
          return Array.isArray(list) ? list : [];
        } catch (e) {
          return [];
        }
      }

      function writeCart(cart) {
        localStorage.setItem(CART_KEY, JSON.stringify(cart));
        updateBadge(cart);
      }

      function updateBadge(cart) {
        var count = (cart || readCart()).reduce(function (s, i) {
          return s + (Number(i.quantity) || 0);
        }, 0);
        var el = document.getElementById('pdpCartCount');
        if (el) el.textContent = String(count);
      }

      function toast(msg, type) {
        var stack = document.getElementById('toastStack');
        if (!stack) return;
        var node = document.createElement('div');
        node.className = 'toast toast-' + (type || 'info');
        node.textContent = (type === 'success' ? '✓ ' : '★ ') + msg;
        stack.appendChild(node);
        setTimeout(function () {
          node.remove();
        }, 2800);
      }

      function addProductToCart(amount) {
        var cart = readCart();
        var existing = cart.find(function (i) {
          return i.product_id === PRODUCT.product_id;
        });
        var maxQty = Math.max(1, Math.min(99, PRODUCT.stock || 0));
        if (existing) {
          existing.quantity = Math.min(maxQty, (Number(existing.quantity) || 0) + amount);
          existing.sale_price = PRODUCT.sale_price;
          existing.original_price = PRODUCT.original_price;
          existing.image_url = PRODUCT.image_url;
          existing.stock = PRODUCT.stock;
        } else {
          cart.push({
            product_id: PRODUCT.product_id,
            name: PRODUCT.name,
            slug: PRODUCT.slug,
            sale_price: PRODUCT.sale_price,
            original_price: PRODUCT.original_price,
            image_url: PRODUCT.image_url,
            stock: PRODUCT.stock,
            quantity: Math.min(maxQty, amount)
          });
        }
        writeCart(cart);
      }

      updateBadge();

      var qtyValEl = document.getElementById('pdpQtyVal');
      var minusBtn = document.getElementById('pdpQtyMinus');
      var plusBtn = document.getElementById('pdpQtyPlus');
      if (minusBtn && qtyValEl) {
        minusBtn.addEventListener('click', function () {
          if (qty > 1) {
            qty -= 1;
            qtyValEl.textContent = String(qty);
          }
        });
      }
      if (plusBtn && qtyValEl) {
        plusBtn.addEventListener('click', function () {
          var limit = Math.min(50, Math.max(1, PRODUCT.stock || 1));
          if (qty < limit) {
            qty += 1;
            qtyValEl.textContent = String(qty);
          }
        });
      }

      var addBtn = document.getElementById('pdpAddCartBtn');
      if (addBtn) {
        addBtn.addEventListener('click', function () {
          if (PRODUCT.stock <= 0) return;
          addProductToCart(qty);
          toast('Đã thêm ' + qty + ' "' + PRODUCT.name + '" vào giỏ hàng!', 'success');
        });
      }

      var buyBtn = document.getElementById('pdpBuyNowBtn');
      if (buyBtn) {
        buyBtn.addEventListener('click', function () {
          if (PRODUCT.stock <= 0) return;
          addProductToCart(qty);
          window.location.href = '/?checkout=1';
        });
      }

      var copyBtn = document.getElementById('pdpCopyLinkBtn');
      if (copyBtn) {
        copyBtn.addEventListener('click', function () {
          var url = PRODUCT.canonical_url || window.location.href;
          if (navigator.clipboard && window.isSecureContext) {
            navigator.clipboard.writeText(url).then(function () {
              toast('Đã sao chép đường dẫn sản phẩm!', 'success');
            }).catch(function () {
              toast(url, 'info');
            });
          } else {
            toast(url, 'info');
          }
        });
      }
    })();
  </script>
</body>
</html>`;
}

function renderNotFoundPageHtml(origin) {
  return `<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="robots" content="noindex, follow">
  <title>Không tìm thấy trang (404) — Nhok Jin Shop</title>
  <link rel="icon" type="image/png" href="/images/favicon.png">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Be+Vietnam+Pro:wght@400;500;600;700;800&display=swap" rel="stylesheet">
  <link rel="stylesheet" href="/css/tokens.css?v=4">
  <link rel="stylesheet" href="/css/store.css?v=4">
</head>
<body class="seo-404-body">
  <main class="seo-404-wrap">
    <div class="seo-404-card">
      <div class="seo-404-code">404</div>
      <h1 style="margin:0 0 10px;font-size:24px;color:#ffffff;">Không tìm thấy sản phẩm hoặc trang này</h1>
      <p style="margin:0 0 22px;color:var(--text-on-dark-muted);font-size:14.5px;line-height:1.6;">
        Đường dẫn bạn truy cập có thể đã thay đổi hoặc sản phẩm đã ngừng kinh doanh. Mời bạn quay lại cửa hàng <strong>Nhok Jin Shop</strong> để xem các mẫu mới nhất.
      </p>
      <div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap;">
        <a href="${escapeHtml(origin)}/" class="btn btn-promo">Về trang chủ</a>
        <a href="${escapeHtml(origin)}/#san-pham" class="btn btn-silver">Xem danh mục sản phẩm</a>
      </div>
    </div>
  </main>
</body>
</html>`;
}

module.exports = {
  escapeHtml,
  safeJsonLd,
  resolveSiteOrigin,
  toAbsoluteUrl,
  renderRobotsTxt,
  renderSitemapXml,
  renderHomePageHtml,
  renderProductPageHtml,
  renderNotFoundPageHtml
};

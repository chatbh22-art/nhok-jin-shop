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
      telephone: '+84708776481',
      email: 'tranminhhoang18111993@gmail.com',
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
  const allImages =
    Array.isArray(product.images) && product.images.length
      ? product.images
      : [product.image_url || '/images/logo.jpg'];
  const allAbsImages = allImages.map((u) => toAbsoluteUrl(origin, u));
  const imageUrl = allAbsImages[0];
  const variantGroups = Array.isArray(product.variant_groups) ? product.variant_groups : [];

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
      image: allAbsImages.length > 1 ? allAbsImages : allAbsImages[0],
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

  const variantsHtml =
    variantGroups.length > 0
      ? `
        <div class="variant-groups-wrap" id="pdpVariants">
          ${variantGroups
            .map(
              (group, gIdx) => `
                <div class="variant-group" data-variant-group-wrap="${gIdx}">
                  <div class="variant-group-label">${escapeHtml(group.name)}: <strong data-variant-selected-label="${gIdx}">${escapeHtml(group.options[0].label)}</strong></div>
                  <div class="variant-chips">
                    ${group.options
                      .map(
                        (opt, oIdx) => `
                          <button type="button" class="variant-chip ${oIdx === 0 ? 'is-selected' : ''}" data-variant-group="${gIdx}" data-variant-option="${oIdx}">
                            ${opt.image_url ? `<img class="variant-chip-thumb" src="${escapeHtml(opt.image_url)}" alt="">` : ''}
                            <span>${escapeHtml(opt.label)}</span>
                            ${opt.price > 0 && opt.price !== Number(product.sale_price || 0) ? `<span class="variant-chip-price tabular">${formatVnd(opt.price)}</span>` : ''}
                          </button>
                        `
                      )
                      .join('')}
                  </div>
                </div>
              `
            )
            .join('')}
        </div>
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
    images: allImages,
    variant_groups: variantGroups,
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
  <link rel="stylesheet" href="/css/tokens.css?v=12">
  <link rel="stylesheet" href="/css/store.css?v=12">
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

        <form class="header-search" id="pdpSearchForm" action="/" method="GET" role="search">
          <span class="search-icon" aria-hidden="true">🔍</span>
          <input type="search" id="pdpSearchInput" name="q" placeholder="Tìm tai nghe, nồi chiên, sạc GaN, mã SKU..." aria-label="Tìm kiếm sản phẩm" autocomplete="off">
          <button type="button" class="search-clear-btn" id="pdpClearSearchBtn" aria-label="Xóa từ khóa">✕</button>
          <button type="submit" class="search-submit-btn">Tìm</button>
          <div class="search-suggest-dropdown" id="pdpSearchSuggestDropdown" role="listbox" aria-label="Gợi ý sản phẩm" hidden></div>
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
          <div class="product-gallery" id="pdpGallery">
            <div class="pdp-media gallery-stage">
              <span class="discount-tag badge-corner-left tabular" id="pdpDiscountTag" style="${product.discount_percent > 0 ? '' : 'display:none;'}">GIẢM ${product.discount_percent}%</span>
              ${product.is_flash_sale ? '<span class="badge-corner-right">⚡ DEAL HOT</span>' : ''}
              <div class="gallery-track" id="pdpGalleryTrack">
                ${allImages
                  .map(
                    (imgSrc, idx) =>
                      `<div class="gallery-slide"><img src="${escapeHtml(imgSrc)}" alt="${escapeHtml(product.name)} — ảnh ${idx + 1}" draggable="false"></div>`
                  )
                  .join('')}
              </div>
              ${
                allImages.length > 1
                  ? `
                    <button type="button" class="gallery-nav gallery-prev is-hidden" id="pdpGalleryPrev" aria-label="Ảnh trước" aria-hidden="true" tabindex="-1" disabled>‹</button>
                    <button type="button" class="gallery-nav gallery-next" id="pdpGalleryNext" aria-label="Ảnh tiếp theo">›</button>
                    <span class="gallery-swipe-hint" id="pdpGalleryHint">← Kéo sang trái xem thêm</span>
                    <span class="gallery-counter tabular" id="pdpGalleryCounter">1 / ${allImages.length}</span>
                  `
                  : ''
              }
            </div>
            ${
              allImages.length > 1
                ? `
                  <div class="gallery-thumbs" id="pdpGalleryThumbs" role="tablist" aria-label="Ảnh sản phẩm">
                    ${allImages
                      .map(
                        (imgSrc, idx) => `
                          <button type="button" class="gallery-thumb-btn ${idx === 0 ? 'is-active' : ''}" data-slide-idx="${idx}" aria-label="Xem ảnh ${idx + 1}">
                            <img src="${escapeHtml(imgSrc)}" alt="${escapeHtml(product.name)} thumbnail ${idx + 1}" loading="lazy">
                          </button>
                        `
                      )
                      .join('')}
                  </div>
                `
                : ''
            }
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
                <span class="product-sale-price tabular" id="pdpSalePrice" style="font-size:30px;">${formatVnd(product.sale_price)}</span>
                <span class="product-orig-price tabular" id="pdpOrigPrice" style="font-size:16px;${product.original_price > product.sale_price ? '' : 'display:none;'}">${formatVnd(product.original_price)}</span>
              </div>
              <div class="pdp-savings" id="pdpSavings" style="${savings > 0 ? '' : 'display:none;'}">Tiết kiệm ngay ${formatVnd(savings)} khi đặt COD hôm nay</div>
            </div>

            ${variantsHtml}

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
          <div class="footer-contact-list" aria-label="Thông tin liên hệ Nhok Jin Shop">
            <a class="footer-contact-link" href="https://zalo.me/0708776481" target="_blank" rel="noopener noreferrer" aria-label="Nhắn Zalo số điện thoại 0708776481">
              <span>📞</span>
              <span>SĐT / Zalo: <strong style="color:#fff;">0708776481</strong></span>
              <span class="footer-zalo-pill">Zalo</span>
            </a>
            <a class="footer-contact-link" href="mailto:tranminhhoang18111993@gmail.com">
              <span>✉️</span>
              <span>Email: <strong style="color:#fff;">tranminhhoang18111993@gmail.com</strong></span>
            </a>
          </div>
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
            <li>Zalo tư vấn: <a href="https://zalo.me/0708776481" target="_blank" rel="noopener noreferrer" style="color:#fff;font-weight:600;">0708776481</a></li>
            <li>Email: <a href="mailto:tranminhhoang18111993@gmail.com" style="color:#fff;font-weight:500;">tranminhhoang18111993@gmail.com</a></li>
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
      var selectedIndices = (Array.isArray(PRODUCT.variant_groups) ? PRODUCT.variant_groups : []).map(function () {
        return 0;
      });
      var currentSlide = 0;

      function formatVndClient(amount) {
        return Math.round(Number(amount) || 0).toLocaleString('vi-VN') + '₫';
      }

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

      function syncGalleryUi(idx) {
        var imgs = Array.isArray(PRODUCT.images) ? PRODUCT.images : [];
        currentSlide = Math.max(0, Math.min(imgs.length - 1, idx));
        var counter = document.getElementById('pdpGalleryCounter');
        if (counter && imgs.length > 1) {
          counter.textContent = (currentSlide + 1) + ' / ' + imgs.length;
        }
        var thumbs = document.querySelectorAll('#pdpGalleryThumbs .gallery-thumb-btn');
        thumbs.forEach(function (btn, i) {
          btn.classList.toggle('is-active', i === currentSlide);
        });
        if (currentSlide > 0) {
          var hint = document.getElementById('pdpGalleryHint');
          if (hint) hint.classList.add('is-hidden');
        }
        var prevBtn = document.getElementById('pdpGalleryPrev');
        var nextBtn = document.getElementById('pdpGalleryNext');
        var atFirst = currentSlide <= 0;
        var atLast = currentSlide >= imgs.length - 1;
        if (prevBtn) {
          prevBtn.classList.toggle('is-hidden', atFirst);
          prevBtn.setAttribute('aria-hidden', atFirst ? 'true' : 'false');
          prevBtn.tabIndex = atFirst ? -1 : 0;
          prevBtn.disabled = atFirst;
        }
        if (nextBtn) {
          nextBtn.classList.toggle('is-hidden', atLast);
          nextBtn.setAttribute('aria-hidden', atLast ? 'true' : 'false');
          nextBtn.tabIndex = atLast ? -1 : 0;
          nextBtn.disabled = atLast;
        }
      }

      function goToSlide(idx) {
        var track = document.getElementById('pdpGalleryTrack');
        var imgs = Array.isArray(PRODUCT.images) ? PRODUCT.images : [];
        if (!track || !imgs.length) return;
        var target = Math.max(0, Math.min(imgs.length - 1, idx));
        track.scrollTo({ left: target * track.clientWidth, behavior: 'smooth' });
        syncGalleryUi(target);
      }

      (function initPdpGallery() {
        var track = document.getElementById('pdpGalleryTrack');
        if (!track) return;
        var imgs = Array.isArray(PRODUCT.images) ? PRODUCT.images : [];
        if (imgs.length <= 1) return;

        var prevBtn = document.getElementById('pdpGalleryPrev');
        var nextBtn = document.getElementById('pdpGalleryNext');
        if (prevBtn) prevBtn.addEventListener('click', function () { goToSlide(currentSlide - 1); });
        if (nextBtn) nextBtn.addEventListener('click', function () { goToSlide(currentSlide + 1); });

        var thumbsWrap = document.getElementById('pdpGalleryThumbs');
        if (thumbsWrap) {
          thumbsWrap.addEventListener('click', function (e) {
            var btn = e.target.closest('[data-slide-idx]');
            if (!btn) return;
            goToSlide(Number(btn.getAttribute('data-slide-idx')) || 0);
          });
        }

        track.addEventListener('scroll', function () {
          var width = track.clientWidth || 1;
          var idx = Math.round(track.scrollLeft / width);
          if (track.scrollLeft <= 1) idx = 0;
          else if (track.scrollLeft + width >= track.scrollWidth - 2) idx = imgs.length - 1;
          if (idx !== currentSlide) syncGalleryUi(idx);
        }, { passive: true });

        var dragging = false;
        var startX = 0;
        var startScrollLeft = 0;
        track.addEventListener('mousedown', function (e) {
          if (e.button !== 0) return;
          dragging = true;
          startX = e.pageX;
          startScrollLeft = track.scrollLeft;
          track.classList.add('is-dragging');
        });
        track.addEventListener('mousemove', function (e) {
          if (!dragging) return;
          e.preventDefault();
          track.scrollLeft = startScrollLeft - (e.pageX - startX);
        });
        function finishDrag() {
          if (!dragging) return;
          dragging = false;
          track.classList.remove('is-dragging');
          var width = track.clientWidth || 1;
          goToSlide(Math.round(track.scrollLeft / width));
        }
        track.addEventListener('mouseup', finishDrag);
        track.addEventListener('mouseleave', finishDrag);
        syncGalleryUi(0);
      })();

      function getSelectedState() {
        var groups = Array.isArray(PRODUCT.variant_groups) ? PRODUCT.variant_groups : [];
        if (!groups.length) {
          return {
            variantLabel: '',
            selectedOptions: [],
            unitPrice: PRODUCT.sale_price,
            imageUrl: PRODUCT.image_url
          };
        }
        var unitPrice = PRODUCT.sale_price;
        var imageUrl = PRODUCT.image_url;
        var selectedOptions = [];
        var labels = [];
        for (var i = 0; i < groups.length; i++) {
          var g = groups[i];
          var opt = (g.options && (g.options[selectedIndices[i] || 0] || g.options[0])) || null;
          if (!opt) continue;
          if (opt.price > 0) unitPrice = opt.price;
          if (opt.image_url) imageUrl = opt.image_url;
          selectedOptions.push({ group: g.name, option: opt.label });
          labels.push(g.name + ': ' + opt.label);
        }
        return {
          variantLabel: labels.join(' / '),
          selectedOptions: selectedOptions,
          unitPrice: unitPrice,
          imageUrl: imageUrl
        };
      }

      function syncVariantPriceUi() {
        var sel = getSelectedState();
        var saleEl = document.getElementById('pdpSalePrice');
        var origEl = document.getElementById('pdpOrigPrice');
        var savEl = document.getElementById('pdpSavings');
        if (saleEl) saleEl.textContent = formatVndClient(sel.unitPrice);
        if (origEl) {
          origEl.style.display = PRODUCT.original_price > sel.unitPrice ? '' : 'none';
          origEl.textContent = formatVndClient(PRODUCT.original_price);
        }
        var sav = Math.max(0, PRODUCT.original_price - sel.unitPrice);
        if (savEl) {
          if (sav > 0) {
            savEl.style.display = '';
            savEl.textContent = 'Tiết kiệm ngay ' + formatVndClient(sav) + ' khi đặt COD hôm nay';
          } else {
            savEl.style.display = 'none';
          }
        }
        var discEl = document.getElementById('pdpDiscountTag');
        if (discEl) {
          var pct =
            PRODUCT.original_price > sel.unitPrice && PRODUCT.original_price > 0
              ? Math.min(99, Math.max(0, Math.round(((PRODUCT.original_price - sel.unitPrice) / PRODUCT.original_price) * 100)))
              : 0;
          if (pct > 0) {
            discEl.style.display = '';
            discEl.textContent = 'GIẢM ' + pct + '%';
          } else {
            discEl.style.display = 'none';
          }
        }
      }

      var variantsEl = document.getElementById('pdpVariants');
      if (variantsEl) {
        syncVariantPriceUi();
        variantsEl.addEventListener('click', function (e) {
          var chip = e.target.closest('[data-variant-group][data-variant-option]');
          if (!chip) return;
          var gIdx = Number(chip.getAttribute('data-variant-group'));
          var oIdx = Number(chip.getAttribute('data-variant-option'));
          var group = PRODUCT.variant_groups[gIdx];
          if (!group || !group.options || !group.options[oIdx]) return;
          selectedIndices[gIdx] = oIdx;

          var wrap = chip.closest('[data-variant-group-wrap]');
          if (wrap) {
            wrap.querySelectorAll('.variant-chip').forEach(function (el) {
              el.classList.toggle('is-selected', el === chip);
            });
            var lbl = wrap.querySelector('[data-variant-selected-label]');
            if (lbl) lbl.textContent = group.options[oIdx].label;
          }

          syncVariantPriceUi();
          var optImg = group.options[oIdx].image_url;
          if (optImg && Array.isArray(PRODUCT.images)) {
            var foundIdx = PRODUCT.images.indexOf(optImg);
            if (foundIdx >= 0) goToSlide(foundIdx);
          }
        });
      }

      function addProductToCart(amount) {
        var cart = readCart();
        var sel = getSelectedState();
        var cartKey = String(PRODUCT.product_id) + '::' + String(sel.variantLabel || '');
        var totalSameProduct = cart.reduce(function (s, i) {
          return i.product_id === PRODUCT.product_id ? s + (Number(i.quantity) || 0) : s;
        }, 0);
        var maxStock = Math.max(1, Math.min(99, PRODUCT.stock || 0));
        var allowedAdd = Math.max(0, maxStock - totalSameProduct);
        if (allowedAdd <= 0) {
          toast('Kho chỉ còn ' + PRODUCT.stock + ' sản phẩm "' + PRODUCT.name + '".', 'error');
          return false;
        }
        var addQty = Math.min(allowedAdd, amount);
        var existing = cart.find(function (i) {
          var k = i.cart_key || (String(i.product_id) + '::' + String(i.variant_label || ''));
          return k === cartKey;
        });
        if (existing) {
          existing.cart_key = cartKey;
          existing.quantity = (Number(existing.quantity) || 0) + addQty;
          existing.sale_price = sel.unitPrice;
          existing.original_price = PRODUCT.original_price;
          existing.image_url = sel.imageUrl;
          existing.variant_label = sel.variantLabel;
          existing.selected_options = sel.selectedOptions;
          existing.stock = PRODUCT.stock;
        } else {
          cart.push({
            cart_key: cartKey,
            product_id: PRODUCT.product_id,
            name: PRODUCT.name,
            slug: PRODUCT.slug,
            variant_label: sel.variantLabel,
            selected_options: sel.selectedOptions,
            sale_price: sel.unitPrice,
            original_price: PRODUCT.original_price,
            image_url: sel.imageUrl,
            stock: PRODUCT.stock,
            quantity: addQty
          });
        }
        writeCart(cart);
        return sel;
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
          var added = addProductToCart(qty);
          if (!added) return;
          var labelSuffix = added.variantLabel ? ' (' + added.variantLabel + ')' : '';
          toast('Đã thêm ' + qty + ' "' + PRODUCT.name + '"' + labelSuffix + ' vào giỏ hàng!', 'success');
        });
      }

      var buyBtn = document.getElementById('pdpBuyNowBtn');
      if (buyBtn) {
        buyBtn.addEventListener('click', function () {
          if (PRODUCT.stock <= 0) return;
          var added = addProductToCart(qty);
          if (!added) return;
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
  <script type="module" src="/js/chatWidget.js?v=12"></script>
  <script type="module">
    import { initSearchSuggestions } from '/js/searchSuggest.js?v=12';
    let cachedProducts = null;
    initSearchSuggestions({
      formEl: document.getElementById('pdpSearchForm'),
      inputEl: document.getElementById('pdpSearchInput'),
      clearBtnEl: document.getElementById('pdpClearSearchBtn'),
      dropdownEl: document.getElementById('pdpSearchSuggestDropdown'),
      getProducts: async () => {
        if (cachedProducts) return cachedProducts;
        const res = await fetch('/api/products?sort=featured');
        const data = await res.json();
        cachedProducts = Array.isArray(data.products) ? data.products : [];
        return cachedProducts;
      },
      onSelectProduct: (prod) => {
        window.location.href = '/san-pham/' + encodeURIComponent(prod.slug || prod.id);
      },
      onSubmitQuery: (q) => {
        window.location.href = q ? '/?q=' + encodeURIComponent(q) : '/';
      }
    });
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
  <link rel="stylesheet" href="/css/tokens.css?v=12">
  <link rel="stylesheet" href="/css/store.css?v=12">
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

import {
  STATUS_META,
  formatVND,
  formatDateTime,
  escapeHtml,
  apiFetch,
  showToast,
  copyToClipboard
} from './utils.js';
import { initPwa } from './pwa.js';

const CART_STORAGE_KEY = 'nj_shop_cart_v1';
const VOUCHER_STORAGE_KEY = 'nj_shop_voucher_v1';
const FREE_SHIP_THRESHOLD = 500000;
const STANDARD_SHIPPING_FEE = 30000;

const state = {
  categories: [],
  allProducts: [],
  flashProducts: [],
  vouchers: [],
  activeCategory: 'all',
  onSaleOnly: false,
  searchQuery: '',
  sort: 'featured',
  cart: loadCart(),
  appliedVoucher: loadVoucher(),
  selectedProductId: null
};

function loadCart() {
  try {
    const raw = localStorage.getItem(CART_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveCart() {
  localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(state.cart));
}

function loadVoucher() {
  try {
    const raw = localStorage.getItem(VOUCHER_STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function saveVoucher(v) {
  state.appliedVoucher = v;
  if (v) {
    localStorage.setItem(VOUCHER_STORAGE_KEY, JSON.stringify(v));
  } else {
    localStorage.removeItem(VOUCHER_STORAGE_KEY);
  }
}

function getCartSubtotal() {
  return state.cart.reduce((sum, item) => sum + item.sale_price * item.quantity, 0);
}

function computeTotals() {
  const subtotal = getCartSubtotal();
  let discountAmount = 0;
  let freeShipVoucher = false;

  if (state.appliedVoucher && subtotal > 0) {
    const v = state.appliedVoucher;
    if (subtotal >= (v.min_order || 0)) {
      if (v.discount_type === 'percent') {
        discountAmount = Math.round((subtotal * v.discount_value) / 100);
        if (v.max_discount > 0) discountAmount = Math.min(discountAmount, v.max_discount);
      } else if (v.discount_type === 'fixed') {
        discountAmount = Math.min(subtotal, v.discount_value);
      } else if (v.discount_type === 'freeship') {
        freeShipVoucher = true;
      }
    }
  }

  const shippingFee =
    subtotal === 0 || subtotal >= FREE_SHIP_THRESHOLD || freeShipVoucher ? 0 : STANDARD_SHIPPING_FEE;
  const total = Math.max(0, subtotal - discountAmount + shippingFee);
  return { subtotal, discountAmount, shippingFee, total, freeShipVoucher };
}

async function revalidateStoredVoucher() {
  const subtotal = getCartSubtotal();
  if (!state.appliedVoucher || subtotal === 0) return;
  try {
    const res = await apiFetch('/api/vouchers/validate', {
      method: 'POST',
      body: { code: state.appliedVoucher.code, subtotal }
    });
    saveVoucher(res.voucher);
  } catch {
    saveVoucher(null);
  }
}

function startFlashCountdown() {
  const hrsEl = document.getElementById('countdownHours');
  const minsEl = document.getElementById('countdownMinutes');
  const secsEl = document.getElementById('countdownSeconds');
  if (!hrsEl || !minsEl || !secsEl) return;

  const tick = () => {
    const now = new Date();
    const vnNow = new Date(now.getTime() + 7 * 60 * 60 * 1000);
    const secsPassed =
      vnNow.getUTCHours() * 3600 + vnNow.getUTCMinutes() * 60 + vnNow.getUTCSeconds();
    const remaining = Math.max(0, 86400 - secsPassed);
    const h = Math.floor(remaining / 3600);
    const m = Math.floor((remaining % 3600) / 60);
    const s = remaining % 60;
    hrsEl.textContent = String(h).padStart(2, '0');
    minsEl.textContent = String(m).padStart(2, '0');
    secsEl.textContent = String(s).padStart(2, '0');
  };
  tick();
  setInterval(tick, 1000);
}

function renderSpotlight() {
  const featured =
    state.flashProducts[0] || state.allProducts.find((p) => p.is_featured) || state.allProducts[0];
  const brandView = document.getElementById('spotlightBrandView');
  const productView = document.getElementById('spotlightProductView');

  if (!featured) {
    if (brandView) brandView.style.display = 'block';
    if (productView) productView.style.display = 'none';
    return;
  }

  if (brandView) brandView.style.display = 'none';
  if (productView) productView.style.display = 'block';

  const discEl = document.getElementById('spotlightDiscount');
  if (featured.discount_percent > 0) {
    discEl.textContent = `-${featured.discount_percent}%`;
    discEl.style.display = 'inline-flex';
  } else {
    discEl.style.display = 'none';
  }
  const imgEl = document.getElementById('spotlightImg');
  imgEl.src = featured.image_url;
  imgEl.alt = featured.name;
  document.getElementById('spotlightName').textContent = featured.name;
  document.getElementById('spotlightDesc').textContent = featured.short_desc;
  document.getElementById('spotlightSalePrice').textContent = formatVND(featured.sale_price);
  const origEl = document.getElementById('spotlightOrigPrice');
  if (featured.original_price > featured.sale_price) {
    origEl.textContent = formatVND(featured.original_price);
    origEl.style.display = 'inline';
  } else {
    origEl.style.display = 'none';
  }

  document.getElementById('spotlightDetailBtn').onclick = () => openProductModal(featured.id);
  document.getElementById('spotlightBuyBtn').onclick = () => {
    addToCart(featured, 1, { openDrawer: false });
    openCheckoutModal();
  };
}

function renderFlashSale() {
  const section = document.getElementById('flash-sale');
  const grid = document.getElementById('flashSaleGrid');
  if (!grid) return;

  if (!state.flashProducts.length) {
    if (section) section.style.display = 'none';
    grid.innerHTML = '';
    return;
  }

  if (section) section.style.display = '';
  grid.innerHTML = state.flashProducts
    .slice(0, 5)
    .map((p) => {
      const totalUnit = Math.max(1, p.sold_count + p.stock);
      const pct = Math.min(94, Math.max(24, Math.round((p.sold_count / totalUnit) * 100)));
      const outOfStock = p.stock <= 0;
      return `
        <article class="flash-card" data-product-id="${p.id}">
          <div class="flash-thumb" data-open-detail="${p.id}">
            ${
              p.discount_percent > 0
                ? `<span class="discount-tag badge-corner-left tabular">-${p.discount_percent}%</span>`
                : ''
            }
            <span class="badge-corner-right">⚡ DEAL HOT</span>
            <img src="${escapeHtml(p.image_url)}" alt="${escapeHtml(p.name)}" loading="lazy">
          </div>
          <h3 class="flash-name"><a href="/san-pham/${encodeURIComponent(p.slug)}">${escapeHtml(p.name)}</a></h3>
          <div class="flash-prices">
            <span class="flash-sale-price tabular">${formatVND(p.sale_price)}</span>
            ${
              p.original_price > p.sale_price
                ? `<span class="flash-orig-price tabular">${formatVND(p.original_price)}</span>`
                : ''
            }
          </div>
          <div class="sold-meter">
            <div class="sold-meter-track">
              <div class="sold-meter-fill" style="width:${pct}%"></div>
            </div>
            <span class="sold-meter-text tabular">Đã bán ${p.sold_count} · Còn ${p.stock}</span>
          </div>
          <button
            type="button"
            class="btn btn-promo btn-sm"
            data-add-cart="${p.id}"
            ${outOfStock ? 'disabled' : ''}
            style="width:100%;margin-top:auto;"
          >
            ${outOfStock ? 'Tạm hết hàng' : '+ Thêm vào giỏ'}
          </button>
        </article>
      `;
    })
    .join('');
}

function renderCategoryTabs() {
  const container = document.getElementById('categoryTabs');
  if (!container) return;

  const totalCount = state.categories.reduce((s, c) => s + (c.product_count || 0), 0);
  const tabs = [
    `<button type="button" class="cat-tab ${state.activeCategory === 'all' && !state.onSaleOnly ? 'is-active' : ''}" data-cat="all">
      <span>Tất cả</span><span class="cat-count tabular">(${totalCount})</span>
    </button>`
  ];

  for (const cat of state.categories) {
    const isActive = state.activeCategory === cat.slug && !state.onSaleOnly;
    tabs.push(`
      <button type="button" class="cat-tab ${isActive ? 'is-active' : ''}" data-cat="${escapeHtml(cat.slug)}">
        <span>${escapeHtml(cat.icon)} ${escapeHtml(cat.name)}</span>
        <span class="cat-count tabular">(${cat.product_count})</span>
      </button>
    `);
  }

  tabs.push(`
    <button type="button" class="cat-tab ${state.onSaleOnly ? 'is-active' : ''}" data-sale-only="1">
      <span>🔥 Flash Sale</span>
    </button>
  `);

  container.innerHTML = tabs.join('');
}

function renderCatalog(products) {
  const grid = document.getElementById('productGrid');
  const meta = document.getElementById('catalogResultMeta');
  const resetBtn = document.getElementById('resetFiltersBtn');
  if (!grid || !meta) return;

  const hasFilter = state.activeCategory !== 'all' || state.onSaleOnly || Boolean(state.searchQuery);
  resetBtn.style.display = hasFilter ? 'inline-flex' : 'none';

  const parts = [`Hiển thị <strong class="tabular">${products.length}</strong> sản phẩm`];
  if (state.searchQuery) parts.push(`cho từ khóa "<strong>${escapeHtml(state.searchQuery)}</strong>"`);
  meta.innerHTML = parts.join(' ');

  if (!products.length) {
    if (!hasFilter && state.allProducts.length === 0) {
      grid.innerHTML = `
        <div class="empty-catalog">
          <h3 style="margin:0 0 8px;">Cửa hàng đang cập nhật sản phẩm mới</h3>
          <p style="margin:0;color:var(--text-on-light-muted);">Quý khách vui lòng quay lại sau hoặc liên hệ Hotline <strong>1900 6868</strong> để được tư vấn nhanh.</p>
        </div>
      `;
      return;
    }

    grid.innerHTML = `
      <div class="empty-catalog">
        <h3 style="margin:0 0 8px;">Không tìm thấy sản phẩm phù hợp</h3>
        <p style="margin:0 0 16px;color:var(--text-on-light-muted);">Hãy thử từ khóa khác hoặc xem lại toàn bộ danh mục của Nhok Jin Shop.</p>
        <button type="button" class="btn btn-promo" id="emptyResetBtn">Xem tất cả sản phẩm</button>
      </div>
    `;
    const btn = document.getElementById('emptyResetBtn');
    if (btn) btn.onclick = resetAllFilters;
    return;
  }

  grid.innerHTML = products
    .map((p) => {
      const stockClass = p.stock === 0 ? 'stock-out' : p.stock <= 5 ? 'stock-low' : 'stock-ok';
      const stockText = p.stock === 0 ? 'Hết hàng' : p.stock <= 5 ? `Còn ${p.stock} chiếc` : `Sẵn kho (${p.stock})`;
      const slugUrl = `/san-pham/${encodeURIComponent(p.slug)}`;
      return `
        <article class="product-card">
          <div class="product-thumb" data-open-detail="${p.id}">
            ${
              p.discount_percent > 0
                ? `<span class="discount-tag badge-corner-left tabular">-${p.discount_percent}%</span>`
                : ''
            }
            ${p.is_flash_sale ? '<span class="badge-corner-right">⚡ SALE</span>' : ''}
            <img src="${escapeHtml(p.image_url)}" alt="${escapeHtml(p.name)}" loading="lazy">
          </div>
          <div class="product-cat-label">${escapeHtml(p.category_icon)} ${escapeHtml(p.category_name)}</div>
          <h3 class="product-title"><a href="${slugUrl}">${escapeHtml(p.name)}</a></h3>
          <p class="product-short-desc">${escapeHtml(p.short_desc)}</p>
          <div class="product-meta-row">
            <span class="rating-pill tabular">★ ${Number(p.rating).toFixed(1)} · Đã bán ${p.sold_count}</span>
            <span class="${stockClass} tabular">${stockText}</span>
          </div>
          <div class="product-price-block">
            <span class="product-sale-price tabular">${formatVND(p.sale_price)}</span>
            ${
              p.original_price > p.sale_price
                ? `<span class="product-orig-price tabular">${formatVND(p.original_price)}</span>`
                : ''
            }
          </div>
          <div class="product-actions">
            <a href="${slugUrl}" class="btn btn-outline btn-sm">Chi tiết</a>
            <button type="button" class="btn btn-promo btn-sm" data-add-cart="${p.id}" ${p.stock <= 0 ? 'disabled' : ''}>
              ${p.stock <= 0 ? 'Hết hàng' : '+ Thêm vào giỏ'}
            </button>
          </div>
        </article>
      `;
    })
    .join('');
}

function renderVouchers() {
  const grid = document.getElementById('voucherCardsGrid');
  const quickCart = document.getElementById('cartQuickVouchers');
  if (!grid) return;

  grid.innerHTML = state.vouchers
    .map((v) => {
      let title = '';
      if (v.discount_type === 'percent') {
        title = `Giảm ${v.discount_value}% (tối đa ${formatVND(v.max_discount)})`;
      } else if (v.discount_type === 'fixed') {
        title = `Giảm trực tiếp ${formatVND(v.discount_value)}`;
      } else {
        title = 'Miễn phí vận chuyển toàn quốc';
      }
      const cond = v.min_order > 0 ? `Áp dụng đơn từ ${formatVND(v.min_order)}` : 'Áp dụng cho mọi đơn hàng';
      return `
        <article class="voucher-card">
          <div>
            <span class="voucher-code-pill">${escapeHtml(v.code)}</span>
            <h3 class="voucher-title">${escapeHtml(title)}</h3>
            <p class="voucher-cond">${escapeHtml(cond)}</p>
          </div>
          <button type="button" class="btn btn-promo btn-sm" data-copy-code="${escapeHtml(v.code)}">Sao chép</button>
        </article>
      `;
    })
    .join('');

  if (quickCart) {
    quickCart.innerHTML = state.vouchers
      .map(
        (v) =>
          `<button type="button" class="voucher-mini-pill" data-quick-apply-voucher="${escapeHtml(v.code)}">${escapeHtml(v.code)}</button>`
      )
      .join('');
  }
}

function findProductById(id) {
  return (
    state.allProducts.find((p) => p.id === Number(id)) ||
    state.flashProducts.find((p) => p.id === Number(id))
  );
}

async function addToCart(productOrId, qty = 1, { openDrawer = true } = {}) {
  const prod = typeof productOrId === 'object' ? productOrId : findProductById(productOrId);
  if (!prod) {
    showToast('Không tìm thấy thông tin sản phẩm.', 'error');
    return;
  }
  if (prod.stock <= 0) {
    showToast(`Sản phẩm "${prod.name}" hiện đã hết hàng.`, 'error');
    return;
  }

  const existing = state.cart.find((item) => item.product_id === prod.id);
  const nextQty = (existing ? existing.quantity : 0) + qty;
  if (nextQty > prod.stock) {
    showToast(`Kho chỉ còn ${prod.stock} sản phẩm "${prod.name}".`, 'error');
    return;
  }

  if (existing) {
    existing.quantity = nextQty;
    existing.sale_price = prod.sale_price;
    existing.stock = prod.stock;
  } else {
    state.cart.push({
      product_id: prod.id,
      name: prod.name,
      image_url: prod.image_url,
      sale_price: prod.sale_price,
      stock: prod.stock,
      quantity: qty
    });
  }

  saveCart();
  await revalidateStoredVoucher();
  renderCart();
  showToast(`Đã thêm "${prod.name}" vào giỏ hàng`, 'success');
  if (openDrawer) openCartDrawer();
}

async function updateCartQty(productId, delta) {
  const item = state.cart.find((i) => i.product_id === Number(productId));
  if (!item) return;

  const prod = findProductById(productId);
  const maxStock = prod ? prod.stock : item.stock || 50;
  const nextQty = item.quantity + delta;

  if (nextQty <= 0) {
    state.cart = state.cart.filter((i) => i.product_id !== Number(productId));
  } else if (nextQty > maxStock) {
    showToast(`Tối đa ${maxStock} sản phẩm hiện có trong kho.`, 'error');
    return;
  } else {
    item.quantity = nextQty;
  }

  saveCart();
  await revalidateStoredVoucher();
  renderCart();
}

async function removeCartItem(productId) {
  state.cart = state.cart.filter((i) => i.product_id !== Number(productId));
  saveCart();
  await revalidateStoredVoucher();
  renderCart();
}

function renderCart() {
  const totalCount = state.cart.reduce((sum, i) => sum + i.quantity, 0);
  document.getElementById('cartBadgeCount').textContent = String(totalCount);
  const bottomBadge = document.getElementById('bottomCartBadge');
  if (bottomBadge) {
    bottomBadge.textContent = String(totalCount);
    bottomBadge.style.display = totalCount > 0 ? 'inline-flex' : 'none';
  }

  const container = document.getElementById('cartItemsContainer');
  const totals = computeTotals();
  const proceedBtn = document.getElementById('proceedCheckoutBtn');

  // Freeship progress bar
  const freeshipMsg = document.getElementById('freeshipMessage');
  const freeshipFill = document.getElementById('freeshipProgressFill');
  if (totals.subtotal >= FREE_SHIP_THRESHOLD || totals.freeShipVoucher) {
    freeshipMsg.innerHTML = '🎉 Bạn đã đạt điều kiện <strong>Miễn phí vận chuyển 0₫!</strong>';
    freeshipFill.style.width = '100%';
  } else {
    const remain = FREE_SHIP_THRESHOLD - totals.subtotal;
    const pct = Math.min(100, Math.round((totals.subtotal / FREE_SHIP_THRESHOLD) * 100));
    freeshipMsg.innerHTML = `Mua thêm <strong class="tabular">${formatVND(remain)}</strong> để được <strong>Freeship 0₫</strong>`;
    freeshipFill.style.width = `${pct}%`;
  }

  if (!state.cart.length) {
    container.innerHTML = `
      <div style="text-align:center;padding:42px 12px;color:var(--text-on-light-muted);">
        <p style="font-size:32px;margin:0 0 8px;">🛒</p>
        <p style="margin:0 0 14px;font-weight:600;">Giỏ hàng của bạn đang trống</p>
        <button type="button" class="btn btn-promo btn-sm" id="cartExploreBtn">Khám phá sản phẩm ngay</button>
      </div>
    `;
    const btn = document.getElementById('cartExploreBtn');
    if (btn) {
      btn.onclick = () => {
        closeCartDrawer();
        document.getElementById('san-pham')?.scrollIntoView({ behavior: 'smooth' });
      };
    }
    proceedBtn.disabled = true;
  } else {
    proceedBtn.disabled = false;
    container.innerHTML = state.cart
      .map(
        (item) => `
          <div class="cart-item">
            <img class="cart-item-img" src="${escapeHtml(item.image_url)}" alt="${escapeHtml(item.name)}">
            <div class="cart-item-info">
              <h4 class="cart-item-name">${escapeHtml(item.name)}</h4>
              <div class="cart-item-price tabular">${formatVND(item.sale_price)}</div>
              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
                <div class="qty-controls">
                  <button type="button" class="qty-btn" data-qty-minus="${item.product_id}" aria-label="Giảm số lượng">−</button>
                  <span class="qty-val tabular">${item.quantity}</span>
                  <button type="button" class="qty-btn" data-qty-plus="${item.product_id}" aria-label="Tăng số lượng">+</button>
                </div>
                <button type="button" class="btn btn-ghost btn-sm" data-remove-cart="${item.product_id}" style="color:var(--danger);padding:4px 8px;">Xóa</button>
              </div>
            </div>
          </div>
        `
      )
      .join('');
  }

  document.getElementById('cartSubtotalVal').textContent = formatVND(totals.subtotal);
  document.getElementById('cartShippingVal').textContent =
    totals.shippingFee === 0 ? 'Miễn phí (0₫)' : formatVND(totals.shippingFee);
  document.getElementById('cartTotalVal').textContent = formatVND(totals.total);

  const discRow = document.getElementById('cartDiscountRow');
  if (state.appliedVoucher && (totals.discountAmount > 0 || totals.freeShipVoucher)) {
    discRow.style.display = 'flex';
    document.getElementById('cartAppliedVoucherCode').textContent = state.appliedVoucher.code;
    document.getElementById('cartDiscountVal').textContent = totals.freeShipVoucher
      ? 'Freeship'
      : `-${formatVND(totals.discountAmount)}`;
    document.getElementById('cartVoucherInput').value = state.appliedVoucher.code;
  } else {
    discRow.style.display = 'none';
  }
}

async function applyVoucherCode(rawCode) {
  const code = String(rawCode || '').trim().toUpperCase();
  const subtotal = getCartSubtotal();
  if (!code) {
    saveVoucher(null);
    renderCart();
    return;
  }
  if (subtotal <= 0) {
    showToast('Vui lòng thêm sản phẩm vào giỏ trước khi áp mã giảm giá.', 'error');
    return;
  }
  try {
    const res = await apiFetch('/api/vouchers/validate', {
      method: 'POST',
      body: { code, subtotal }
    });
    saveVoucher(res.voucher);
    renderCart();
    showToast(`Áp dụng thành công mã ${res.voucher.code}!`, 'success');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function openCartDrawer() {
  const el = document.getElementById('cartDrawerBackdrop');
  el.classList.add('is-open');
  el.setAttribute('aria-hidden', 'false');
}

function closeCartDrawer() {
  const el = document.getElementById('cartDrawerBackdrop');
  el.classList.remove('is-open');
  el.setAttribute('aria-hidden', 'true');
}

async function openProductModal(idOrSlug) {
  const backdrop = document.getElementById('productModalBackdrop');
  const body = document.getElementById('productDetailBody');
  backdrop.classList.add('is-open');
  backdrop.setAttribute('aria-hidden', 'false');
  body.innerHTML = '<p style="text-align:center;padding:30px;">Đang tải chi tiết sản phẩm...</p>';

  try {
    const res = await apiFetch(`/api/products/${encodeURIComponent(idOrSlug)}`);
    const p = res.product;
    state.selectedProductId = p.id;
    document.getElementById('detailModalTitle').textContent = p.name;

    const specsRows = (p.specs || [])
      .map((s) => `<tr><th>${escapeHtml(s.label)}</th><td>${escapeHtml(s.value)}</td></tr>`)
      .join('');

    const savings = Math.max(0, p.original_price - p.sale_price);
    const out = p.stock <= 0;

    body.innerHTML = `
      <div class="detail-grid">
        <div class="detail-img-box">
          <img src="${escapeHtml(p.image_url)}" alt="${escapeHtml(p.name)}">
        </div>
        <div>
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px;">
            <span class="status-badge badge-confirmed">${escapeHtml(p.category_icon)} ${escapeHtml(p.category_name)}</span>
            <span class="mono" style="font-size:12px;color:var(--text-on-light-muted);">SKU: ${escapeHtml(p.sku)}</span>
            ${p.discount_percent > 0 ? `<span class="discount-tag tabular">GIẢM ${p.discount_percent}%</span>` : ''}
          </div>
          <h3 style="margin:0 0 8px;font-size:21px;line-height:1.3;">${escapeHtml(p.name)}</h3>
          <div style="font-size:13px;color:var(--text-on-light-muted);margin-bottom:14px;">
            <strong style="color:#b45309;">★ ${Number(p.rating).toFixed(1)}</strong> · Đã bán <strong class="tabular">${p.sold_count}</strong> · Bảo hành <strong class="tabular">${p.warranty_months} tháng</strong> · Kho: <strong class="tabular">${p.stock}</strong>
          </div>
          <div style="padding:12px 14px;border-radius:12px;background:var(--bg-light);margin-bottom:14px;">
            <span class="product-sale-price tabular" style="font-size:26px;">${formatVND(p.sale_price)}</span>
            ${p.original_price > p.sale_price ? `<span class="product-orig-price tabular" style="font-size:15px;">${formatVND(p.original_price)}</span>` : ''}
            ${savings > 0 ? `<div style="font-size:12.5px;color:#047857;font-weight:700;margin-top:4px;">Tiết kiệm ngay ${formatVND(savings)} khi đặt hôm nay</div>` : ''}
          </div>
          <p style="margin:0 0 14px;font-size:14px;line-height:1.6;">${escapeHtml(p.description || p.short_desc)}</p>

          <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:16px;">
            <div class="qty-controls">
              <button type="button" class="qty-btn" id="detailQtyMinus">−</button>
              <span class="qty-val tabular" id="detailQtyVal">1</span>
              <button type="button" class="qty-btn" id="detailQtyPlus">+</button>
            </div>
            <button type="button" class="btn btn-outline" id="detailAddBtn" ${out ? 'disabled' : ''}>
              ${out ? 'Tạm hết hàng' : '+ Thêm vào giỏ'}
            </button>
            <button type="button" class="btn btn-promo" id="detailBuyNowBtn" ${out ? 'disabled' : ''}>
              Mua ngay COD
            </button>
          </div>
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:14px;">
            <a href="/san-pham/${encodeURIComponent(p.slug)}" class="btn btn-outline btn-sm">🔗 Mở trang sản phẩm</a>
            <button type="button" class="btn btn-outline btn-sm" id="detailCopyLinkBtn">📋 Sao chép link</button>
          </div>

          ${
            specsRows
              ? `<h4 style="margin:12px 0 4px;font-size:14px;">Thông số kỹ thuật</h4>
                 <table class="specs-table"><tbody>${specsRows}</tbody></table>`
              : ''
          }
        </div>
      </div>
    `;

    let qty = 1;
    const qtyValEl = document.getElementById('detailQtyVal');
    document.getElementById('detailQtyMinus').onclick = () => {
      if (qty > 1) {
        qty -= 1;
        qtyValEl.textContent = String(qty);
      }
    };
    document.getElementById('detailQtyPlus').onclick = () => {
      if (qty < Math.min(50, Math.max(1, p.stock))) {
        qty += 1;
        qtyValEl.textContent = String(qty);
      }
    };
    document.getElementById('detailAddBtn').onclick = async () => {
      await addToCart(p, qty, { openDrawer: true });
      closeProductModal();
    };
    document.getElementById('detailBuyNowBtn').onclick = async () => {
      await addToCart(p, qty, { openDrawer: false });
      closeProductModal();
      openCheckoutModal();
    };
    document.getElementById('detailCopyLinkBtn').onclick = () => {
      const url = `${window.location.origin}/san-pham/${encodeURIComponent(p.slug)}`;
      copyToClipboard(url, 'đường dẫn sản phẩm');
    };
  } catch (err) {
    body.innerHTML = `<p style="color:var(--danger);">${escapeHtml(err.message)}</p>`;
  }
}

function closeProductModal() {
  const backdrop = document.getElementById('productModalBackdrop');
  backdrop.classList.remove('is-open');
  backdrop.setAttribute('aria-hidden', 'true');
}

function openCheckoutModal() {
  if (!state.cart.length) {
    showToast('Giỏ hàng đang trống. Vui lòng chọn sản phẩm trước.', 'error');
    return;
  }
  closeCartDrawer();
  const totals = computeTotals();
  document.getElementById('checkoutItemsList').innerHTML = state.cart
    .map(
      (item) => `
      <div style="display:flex;justify-content:space-between;gap:10px;font-size:13px;border-bottom:1px solid var(--border-light);padding-bottom:6px;">
        <span>${escapeHtml(item.name)} × <strong>${item.quantity}</strong></span>
        <strong class="tabular">${formatVND(item.sale_price * item.quantity)}</strong>
      </div>
    `
    )
    .join('');

  document.getElementById('checkoutSubtotal').textContent = formatVND(totals.subtotal);
  document.getElementById('checkoutShipping').textContent =
    totals.shippingFee === 0 ? 'Miễn phí (0₫)' : formatVND(totals.shippingFee);
  document.getElementById('checkoutTotal').textContent = formatVND(totals.total);

  const discRow = document.getElementById('checkoutDiscountRow');
  if (state.appliedVoucher && (totals.discountAmount > 0 || totals.freeShipVoucher)) {
    discRow.style.display = 'flex';
    document.getElementById('checkoutDiscount').textContent = totals.freeShipVoucher
      ? 'Freeship'
      : `-${formatVND(totals.discountAmount)}`;
  } else {
    discRow.style.display = 'none';
  }

  document.getElementById('checkoutErrorBox').style.display = 'none';
  const backdrop = document.getElementById('checkoutModalBackdrop');
  backdrop.classList.add('is-open');
  backdrop.setAttribute('aria-hidden', 'false');
}

function closeCheckoutModal() {
  const backdrop = document.getElementById('checkoutModalBackdrop');
  backdrop.classList.remove('is-open');
  backdrop.setAttribute('aria-hidden', 'true');
}

function showOrderSuccessModal(order) {
  const body = document.getElementById('orderSuccessBody');
  body.innerHTML = `
    <div style="text-align:center;">
      <div style="width:58px;height:58px;border-radius:999px;background:var(--success-soft);color:#047857;font-size:28px;display:inline-flex;align-items:center;justify-content:center;margin-bottom:10px;">✓</div>
      <h3 style="margin:0 0 6px;font-size:19px;">Cảm ơn ${escapeHtml(order.customer_name)}!</h3>
      <p style="margin:0 0 14px;color:var(--text-on-light-muted);font-size:14px;">
        Đơn hàng COD của bạn đã được ghi nhận vào hệ thống.
      </p>
      <div style="padding:14px;border-radius:12px;background:var(--bg-light);border:1px dashed var(--border-light-strong);margin-bottom:16px;">
        <div style="font-size:12px;color:var(--text-on-light-muted);margin-bottom:4px;">MÃ ĐƠN HÀNG CỦA BẠN</div>
        <div class="mono" style="font-size:22px;font-weight:800;color:var(--bg-dark);letter-spacing:0.04em;" id="createdOrderCodeText">${escapeHtml(order.order_code)}</div>
        <button type="button" class="btn btn-outline btn-sm" id="copyCreatedCodeBtn" style="margin-top:8px;">Sao chép mã đơn</button>
      </div>
      <div style="text-align:left;font-size:13.5px;display:flex;flex-direction:column;gap:6px;margin-bottom:18px;">
        <div><strong>Số tiền thanh toán COD:</strong> <span class="tabular" style="color:var(--promo-text-light);font-weight:800;">${formatVND(order.total_amount)}</span></div>
        <div><strong>Giao tới:</strong> ${escapeHtml(order.shipping_address)}</div>
        <div><strong>Điện thoại:</strong> <span class="mono">${escapeHtml(order.customer_phone)}</span></div>
      </div>
      <div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap;">
        <button type="button" class="btn btn-promo" id="trackCreatedOrderBtn">Tra cứu đơn hàng ngay</button>
        <button type="button" class="btn btn-outline" id="continueShoppingBtn">Tiếp tục mua sắm</button>
      </div>
    </div>
  `;

  document.getElementById('copyCreatedCodeBtn').onclick = () =>
    copyToClipboard(order.order_code, order.order_code);
  document.getElementById('continueShoppingBtn').onclick = closeSuccessModal;
  document.getElementById('trackCreatedOrderBtn').onclick = () => {
    closeSuccessModal();
    document.getElementById('trackQueryInput').value = order.order_code;
    document.getElementById('tra-cuu')?.scrollIntoView({ behavior: 'smooth' });
    performOrderTrack(order.order_code);
  };

  const backdrop = document.getElementById('orderSuccessBackdrop');
  backdrop.classList.add('is-open');
  backdrop.setAttribute('aria-hidden', 'false');
}

function closeSuccessModal() {
  const backdrop = document.getElementById('orderSuccessBackdrop');
  backdrop.classList.remove('is-open');
  backdrop.setAttribute('aria-hidden', 'true');
}

async function submitCodOrder(event) {
  event.preventDefault();
  const errBox = document.getElementById('checkoutErrorBox');
  const submitBtn = document.getElementById('submitOrderBtn');
  errBox.style.display = 'none';

  const payload = {
    customer_name: document.getElementById('checkoutName').value.trim(),
    customer_phone: document.getElementById('checkoutPhone').value.trim(),
    customer_email: document.getElementById('checkoutEmail').value.trim(),
    shipping_address: document.getElementById('checkoutAddress').value.trim(),
    note: document.getElementById('checkoutNote').value.trim(),
    voucher_code: state.appliedVoucher ? state.appliedVoucher.code : '',
    items: state.cart.map((i) => ({ product_id: i.product_id, quantity: i.quantity }))
  };

  submitBtn.disabled = true;
  submitBtn.textContent = 'Đang xử lý đơn hàng...';

  try {
    const res = await apiFetch('/api/orders', {
      method: 'POST',
      body: payload
    });
    state.cart = [];
    saveCart();
    saveVoucher(null);
    renderCart();
    closeCheckoutModal();
    document.getElementById('checkoutForm').reset();
    showOrderSuccessModal(res.order);
    // Refresh catalog stock & sold counters
    await loadCatalogProducts();
  } catch (err) {
    errBox.textContent = err.message;
    errBox.style.display = 'block';
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = 'Xác nhận đặt hàng COD';
  }
}

async function performOrderTrack(query) {
  const resultsEl = document.getElementById('trackResults');
  if (!resultsEl) return;

  resultsEl.innerHTML = '<p style="color:var(--text-on-light-muted);">Đang tra cứu đơn hàng...</p>';
  try {
    const res = await apiFetch(`/api/orders/track?q=${encodeURIComponent(query)}`);
    const orders = res.orders || [];
    if (!orders.length) {
      resultsEl.innerHTML = `
        <div class="track-order-card" style="text-align:center;">
          <p style="margin:0;font-weight:700;">Không tìm thấy đơn hàng nào khớp với "${escapeHtml(query)}".</p>
          <p style="margin:6px 0 0;font-size:13.5px;color:var(--text-on-light-muted);">Vui lòng kiểm tra lại đúng mã đơn hàng (VD: NJ-20261214-1001) hoặc số điện thoại.</p>
        </div>
      `;
      return;
    }

    const stepsOrder = ['pending', 'confirmed', 'shipping', 'delivered'];
    const stepLabels = ['Chờ xác nhận', 'Đã xác nhận', 'Đang giao hàng', 'Giao thành công'];

    resultsEl.innerHTML = orders
      .map((ord) => {
        const meta = STATUS_META[ord.status] || { label: ord.status, className: 'badge-pending' };
        const currentIdx = stepsOrder.indexOf(ord.status);

        const stepperHtml =
          ord.status === 'cancelled'
            ? `<div class="cancelled-banner">Đơn hàng này đã bị hủy. Vui lòng liên hệ hotline 1900 6868 nếu bạn cần hỗ trợ thêm.</div>`
            : `<div class="order-stepper">
                ${stepsOrder
                  .map((s, idx) => {
                    const cls = idx < currentIdx ? 'is-done' : idx === currentIdx ? 'is-current' : '';
                    const mark = idx < currentIdx ? '✓' : String(idx + 1);
                    return `
                      <div class="step-node ${cls}">
                        <span class="step-dot">${mark}</span>
                        <span>${stepLabels[idx]}</span>
                      </div>
                    `;
                  })
                  .join('')}
              </div>`;

        const itemsHtml = (ord.items || [])
          .map(
            (item) => `
              <div class="track-item-row">
                <div class="track-item-left">
                  <img src="${escapeHtml(item.product_image || '/images/logo.jpg')}" alt="${escapeHtml(item.product_name)}">
                  <div>
                    <div style="font-weight:700;">${escapeHtml(item.product_name)}</div>
                    <div style="font-size:12px;color:var(--text-on-light-muted);" class="tabular">${formatVND(item.unit_price)} × ${item.quantity}</div>
                  </div>
                </div>
                <strong class="tabular">${formatVND(item.line_total)}</strong>
              </div>
            `
          )
          .join('');

        return `
          <article class="track-order-card">
            <div class="track-order-head">
              <div>
                <div style="font-size:12px;color:var(--text-on-light-muted);">MÃ ĐƠN HÀNG</div>
                <strong class="mono" style="font-size:17px;">${escapeHtml(ord.order_code)}</strong>
              </div>
              <span class="status-badge ${meta.className}">${meta.label}</span>
            </div>
            ${stepperHtml}
            <div class="track-meta-grid">
              <div><strong>Người nhận:</strong> ${escapeHtml(ord.customer_name)}</div>
              <div><strong>Số điện thoại:</strong> <span class="mono">${escapeHtml(ord.customer_phone)}</span></div>
              <div><strong>Ngày đặt:</strong> ${escapeHtml(formatDateTime(ord.created_at))}</div>
              <div><strong>Thanh toán:</strong> ${escapeHtml(ord.payment_method)}</div>
              <div style="grid-column:1 / -1;"><strong>Địa chỉ giao:</strong> ${escapeHtml(ord.shipping_address)}</div>
            </div>
            <div class="track-items-list">${itemsHtml}</div>
            <div class="track-totals">
              <span>Tạm tính: <strong class="tabular">${formatVND(ord.subtotal)}</strong> · Giảm: <strong class="tabular">${formatVND(ord.discount_amount)}</strong> · Ship: <strong class="tabular">${formatVND(ord.shipping_fee)}</strong></span>
              <span style="font-size:16px;font-weight:800;color:var(--promo-text-light);">Tổng COD: <span class="tabular">${formatVND(ord.total_amount)}</span></span>
            </div>
          </article>
        `;
      })
      .join('');
  } catch (err) {
    resultsEl.innerHTML = `<p style="color:var(--danger);font-weight:600;">${escapeHtml(err.message)}</p>`;
  }
}

async function loadCatalogProducts() {
  const params = new URLSearchParams();
  if (state.activeCategory !== 'all' && !state.onSaleOnly) {
    params.set('category', state.activeCategory);
  }
  if (state.onSaleOnly) {
    params.set('flash_sale', '1');
  }
  if (state.searchQuery) {
    params.set('search', state.searchQuery);
  }
  params.set('sort', state.sort);

  const res = await apiFetch(`/api/products?${params.toString()}`);
  renderCatalog(res.products || []);
}

async function resetAllFilters() {
  state.activeCategory = 'all';
  state.onSaleOnly = false;
  state.searchQuery = '';
  state.sort = 'featured';
  document.getElementById('storeSearchInput').value = '';
  document.getElementById('clearSearchBtn').classList.remove('is-visible');
  document.getElementById('sortSelect').value = 'featured';
  renderCategoryTabs();
  await loadCatalogProducts();
}

function bindEvents() {
  // Copy voucher codes
  document.addEventListener('click', (e) => {
    const copyBtn = e.target.closest('[data-copy-code]');
    if (copyBtn) {
      const code = copyBtn.getAttribute('data-copy-code');
      copyToClipboard(code, code);
      const input = document.getElementById('cartVoucherInput');
      if (input) input.value = code;
      return;
    }

    const quickApplyBtn = e.target.closest('[data-quick-apply-voucher]');
    if (quickApplyBtn) {
      const code = quickApplyBtn.getAttribute('data-quick-apply-voucher');
      document.getElementById('cartVoucherInput').value = code;
      applyVoucherCode(code);
      return;
    }

    const detailEl = e.target.closest('[data-open-detail]');
    if (detailEl && !e.target.closest('a')) {
      openProductModal(detailEl.getAttribute('data-open-detail'));
      return;
    }

    const addCartEl = e.target.closest('[data-add-cart]');
    if (addCartEl) {
      addToCart(addCartEl.getAttribute('data-add-cart'), 1, { openDrawer: true });
      return;
    }

    const catBtn = e.target.closest('[data-cat]');
    if (catBtn) {
      state.activeCategory = catBtn.getAttribute('data-cat');
      state.onSaleOnly = false;
      renderCategoryTabs();
      loadCatalogProducts();
      return;
    }

    const saleOnlyBtn = e.target.closest('[data-sale-only]');
    if (saleOnlyBtn) {
      state.onSaleOnly = true;
      state.activeCategory = 'all';
      renderCategoryTabs();
      loadCatalogProducts();
      return;
    }

    const minusBtn = e.target.closest('[data-qty-minus]');
    if (minusBtn) {
      updateCartQty(minusBtn.getAttribute('data-qty-minus'), -1);
      return;
    }

    const plusBtn = e.target.closest('[data-qty-plus]');
    if (plusBtn) {
      updateCartQty(plusBtn.getAttribute('data-qty-plus'), 1);
      return;
    }

    const removeBtn = e.target.closest('[data-remove-cart]');
    if (removeBtn) {
      removeCartItem(removeBtn.getAttribute('data-remove-cart'));
      return;
    }

    const trackSampleBtn = e.target.closest('[data-track-sample]');
    if (trackSampleBtn) {
      const q = trackSampleBtn.getAttribute('data-track-sample');
      document.getElementById('trackQueryInput').value = q;
      performOrderTrack(q);
      return;
    }

    const footerCat = e.target.closest('[data-footer-cat]');
    if (footerCat) {
      state.activeCategory = footerCat.getAttribute('data-footer-cat');
      state.onSaleOnly = false;
      renderCategoryTabs();
      loadCatalogProducts();
    }
  });

  // Search form & live input clear toggle
  const searchInput = document.getElementById('storeSearchInput');
  const clearBtn = document.getElementById('clearSearchBtn');
  searchInput.addEventListener('input', () => {
    clearBtn.classList.toggle('is-visible', Boolean(searchInput.value.trim()));
  });
  clearBtn.addEventListener('click', () => {
    searchInput.value = '';
    clearBtn.classList.remove('is-visible');
    state.searchQuery = '';
    loadCatalogProducts();
  });
  document.getElementById('storeSearchForm').addEventListener('submit', (e) => {
    e.preventDefault();
    state.searchQuery = searchInput.value.trim();
    loadCatalogProducts();
    document.getElementById('san-pham')?.scrollIntoView({ behavior: 'smooth' });
  });

  // Sort & Flash shortcut & Reset
  document.getElementById('sortSelect').addEventListener('change', (e) => {
    state.sort = e.target.value;
    loadCatalogProducts();
  });
  document.getElementById('viewAllFlashBtn').addEventListener('click', () => {
    state.onSaleOnly = true;
    state.activeCategory = 'all';
    renderCategoryTabs();
    loadCatalogProducts();
    document.getElementById('san-pham')?.scrollIntoView({ behavior: 'smooth' });
  });
  document.getElementById('resetFiltersBtn').addEventListener('click', resetAllFilters);

  // Cart drawer controls
  document.getElementById('openCartBtn').addEventListener('click', openCartDrawer);
  document.getElementById('closeCartBtn').addEventListener('click', closeCartDrawer);
  document.getElementById('cartDrawerBackdrop').addEventListener('click', (e) => {
    if (e.target.id === 'cartDrawerBackdrop') closeCartDrawer();
  });
  document.getElementById('applyVoucherBtn').addEventListener('click', () => {
    applyVoucherCode(document.getElementById('cartVoucherInput').value);
  });
  document.getElementById('proceedCheckoutBtn').addEventListener('click', openCheckoutModal);

  // Modals close controls
  document.getElementById('closeProductModalBtn').addEventListener('click', closeProductModal);
  document.getElementById('productModalBackdrop').addEventListener('click', (e) => {
    if (e.target.id === 'productModalBackdrop') closeProductModal();
  });
  document.getElementById('closeCheckoutModalBtn').addEventListener('click', closeCheckoutModal);
  document.getElementById('checkoutModalBackdrop').addEventListener('click', (e) => {
    if (e.target.id === 'checkoutModalBackdrop') closeCheckoutModal();
  });
  document.getElementById('closeSuccessModalBtn').addEventListener('click', closeSuccessModal);
  document.getElementById('orderSuccessBackdrop').addEventListener('click', (e) => {
    if (e.target.id === 'orderSuccessBackdrop') closeSuccessModal();
  });

  // Escape key closes open overlays
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeCartDrawer();
      closeProductModal();
      closeCheckoutModal();
      closeSuccessModal();
    }
  });

  // Checkout & Tracking forms
  document.getElementById('checkoutForm').addEventListener('submit', submitCodOrder);
  document.getElementById('trackOrderForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const q = document.getElementById('trackQueryInput').value.trim();
    if (q) performOrderTrack(q);
  });

  // Mobile bottom app navigation
  document.getElementById('bottomCartBtn')?.addEventListener('click', openCartDrawer);
  const bottomNav = document.getElementById('shopBottomNav');
  if (bottomNav) {
    bottomNav.addEventListener('click', (e) => {
      const link = e.target.closest('a.bottom-nav-item');
      if (!link) return;
      bottomNav.querySelectorAll('.bottom-nav-item').forEach((el) => el.classList.remove('is-active'));
      link.classList.add('is-active');
    });
  }
}

function initInlineBotGuard() {
  const backdrop = document.getElementById('botVerifyModalBackdrop');
  if (!backdrop) return;

  const closeBtn = document.getElementById('inlineVerifyCloseBtn');
  const hpInput = document.getElementById('inlineHpWebsite');
  const sliderBox = document.getElementById('inlineSliderBox');
  const mathBox = document.getElementById('inlineMathBox');
  const toggleBtn = document.getElementById('inlineToggleModeBtn');
  const statusBox = document.getElementById('inlineVerifyStatus');
  const track = document.getElementById('inlineSliderTrack');
  const fill = document.getElementById('inlineSliderFill');
  const zone = document.getElementById('inlineSliderTargetZone');
  const hint = document.getElementById('inlineSliderHint');
  const handle = document.getElementById('inlineSliderHandle');
  const refreshSliderBtn = document.getElementById('inlineRefreshSliderBtn');
  const refreshMathBtn = document.getElementById('inlineRefreshMathBtn');
  const mathSvgHolder = document.getElementById('inlineMathSvgHolder');
  const mathForm = document.getElementById('inlineMathForm');
  const mathInput = document.getElementById('inlineMathInput');

  let activeResolver = null;
  let currentChallenge = null;
  let mathMode = false;
  let submitting = false;
  let dragging = false;
  let dragTrace = [];
  let currentPct = 0;

  const setStatus = (msg, type = 'error') => {
    if (!msg) {
      statusBox.style.display = 'none';
      return;
    }
    statusBox.textContent = msg;
    statusBox.className = `inline-verify-status ${type === 'success' ? 'is-success' : 'is-error'}`;
    statusBox.style.display = 'block';
  };

  const updateVisual = (pct) => {
    const maxLeft = Math.max(1, track.clientWidth - handle.offsetWidth - 6);
    const clamped = Math.max(0, Math.min(100, pct));
    const pxLeft = 3 + (clamped / 100) * maxLeft;
    handle.style.left = `${pxLeft}px`;
    handle.setAttribute('aria-valuenow', String(Math.round(clamped)));
    fill.style.width = `${pxLeft + handle.offsetWidth / 2}px`;
  };

  const placeZone = (targetPct) => {
    const maxLeft = Math.max(1, track.clientWidth - handle.offsetWidth - 6);
    const centerPx = 3 + (targetPct / 100) * maxLeft + handle.offsetWidth / 2;
    zone.style.left = `${centerPx}px`;
  };

  const resetSlider = () => {
    currentPct = 0;
    dragTrace = [];
    handle.classList.remove('is-dragging', 'is-verified');
    handle.textContent = '→';
    hint.style.opacity = '1';
    updateVisual(0);
  };

  const closeModal = (result) => {
    backdrop.classList.remove('is-open');
    backdrop.setAttribute('aria-hidden', 'true');
    dragging = false;
    if (activeResolver) {
      const resolve = activeResolver;
      activeResolver = null;
      resolve(Boolean(result));
    }
  };

  const loadChallenge = async () => {
    setStatus('');
    resetSlider();
    try {
      const res = await fetch('/api/bot-guard/challenge', {
        cache: 'no-store',
        credentials: 'same-origin'
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Không thể tải thử thách xác minh.');
      currentChallenge = data;
      placeZone(data.targetPercent);
      mathSvgHolder.innerHTML = data.mathSvg || '';
      mathInput.value = '';
    } catch (err) {
      setStatus(err.message, 'error');
    }
  };

  const submitChallenge = async (payload) => {
    if (submitting || !currentChallenge) return;
    submitting = true;
    setStatus('');
    try {
      const res = await fetch('/api/bot-guard/verify', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          challengeId: currentChallenge.challengeId,
          website: hpInput.value,
          next: '/',
          ...payload
        })
      });
      const data = await res.json();
      if (!res.ok) {
        setStatus(data.error || 'Xác minh chưa thành công, vui lòng thử lại.', 'error');
        await loadChallenge();
        return;
      }
      handle.classList.add('is-verified');
      handle.textContent = '✓';
      setStatus('Xác minh thành công! Đang tiếp tục...', 'success');
      setTimeout(() => closeModal(true), 320);
    } catch {
      setStatus('Lỗi kết nối máy chủ. Vui lòng thử lại.', 'error');
      await loadChallenge();
    } finally {
      submitting = false;
    }
  };

  const computePct = (clientX) => {
    const rect = track.getBoundingClientRect();
    const usable = Math.max(1, rect.width - handle.offsetWidth - 6);
    const rel = clientX - rect.left - handle.offsetWidth / 2 - 3;
    return Math.max(0, Math.min(100, (rel / usable) * 100));
  };

  handle.addEventListener('pointerdown', (e) => {
    if (submitting || !currentChallenge) return;
    dragging = true;
    dragTrace = [0];
    handle.classList.add('is-dragging');
    handle.setPointerCapture(e.pointerId);
    hint.style.opacity = '0.35';
    currentPct = computePct(e.clientX);
    dragTrace.push(Math.round(currentPct));
    updateVisual(currentPct);
  });

  handle.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    currentPct = computePct(e.clientX);
    dragTrace.push(Math.round(currentPct));
    updateVisual(currentPct);
  });

  handle.addEventListener('pointerup', async () => {
    if (!dragging) return;
    dragging = false;
    handle.classList.remove('is-dragging');
    dragTrace.push(Math.round(currentPct));
    if (currentPct < 10) {
      resetSlider();
      return;
    }
    await submitChallenge({
      mode: 'slider',
      position: Math.round(currentPct),
      trace: dragTrace.slice(0, 80)
    });
  });

  handle.addEventListener('pointercancel', () => {
    dragging = false;
    resetSlider();
  });

  refreshSliderBtn.addEventListener('click', loadChallenge);
  refreshMathBtn.addEventListener('click', loadChallenge);
  toggleBtn.addEventListener('click', () => {
    mathMode = !mathMode;
    sliderBox.style.display = mathMode ? 'none' : 'block';
    mathBox.style.display = mathMode ? 'block' : 'none';
    toggleBtn.textContent = mathMode ? 'Quay lại kéo thanh trượt' : 'Dùng xác minh phép tính';
    setStatus('');
    if (mathMode) mathInput.focus();
  });

  mathForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const ans = mathInput.value.trim();
    if (!ans) {
      setStatus('Vui lòng nhập đáp án phép tính.', 'error');
      return;
    }
    await submitChallenge({ mode: 'math', answer: Number(ans) });
  });

  closeBtn.addEventListener('click', () => closeModal(false));
  backdrop.addEventListener('click', (e) => {
    if (e.target.id === 'botVerifyModalBackdrop') closeModal(false);
  });

  window.__njRequestHumanVerify = () =>
    new Promise((resolve) => {
      if (activeResolver) {
        activeResolver(false);
      }
      activeResolver = resolve;
      mathMode = false;
      sliderBox.style.display = 'block';
      mathBox.style.display = 'none';
      toggleBtn.textContent = 'Dùng xác minh phép tính';
      backdrop.classList.add('is-open');
      backdrop.setAttribute('aria-hidden', 'false');
      loadChallenge();
    });
}

async function initStorefront() {
  initPwa({
    appTitle: 'Nhok Jin Shop',
    appSubtitle: 'Mua sắm điện tử & gia dụng COD',
    iconUrl: '/images/icons/shop-192.png'
  });
  initInlineBotGuard();
  startFlashCountdown();
  bindEvents();
  renderCart();

  const urlParams = new URLSearchParams(window.location.search);
  const initialQuery = (urlParams.get('q') || '').trim();
  const shouldOpenCart = urlParams.get('cart') === '1';
  const shouldOpenCheckout = urlParams.get('checkout') === '1';

  try {
    const [catRes, allRes, flashRes, voucherRes] = await Promise.all([
      apiFetch('/api/categories'),
      apiFetch('/api/products?sort=featured'),
      apiFetch('/api/products?flash_sale=1&sort=discount'),
      apiFetch('/api/vouchers')
    ]);

    state.categories = catRes.categories || [];
    state.allProducts = allRes.products || [];
    state.flashProducts = flashRes.products || [];
    state.vouchers = voucherRes.vouchers || [];

    renderSpotlight();
    renderFlashSale();
    renderCategoryTabs();
    renderCatalog(state.allProducts);
    renderVouchers();

    if (initialQuery) {
      const searchInput = document.getElementById('storeSearchInput');
      const clearBtn = document.getElementById('clearSearchBtn');
      if (searchInput) searchInput.value = initialQuery;
      if (clearBtn) clearBtn.classList.add('is-visible');
      state.searchQuery = initialQuery;
      await loadCatalogProducts();
      document.getElementById('san-pham')?.scrollIntoView({ behavior: 'smooth' });
    }

    if (shouldOpenCheckout && state.cart.length > 0) {
      openCheckoutModal();
      urlParams.delete('checkout');
      const qs = urlParams.toString();
      window.history.replaceState({}, '', qs ? `${window.location.pathname}?${qs}` : window.location.pathname);
    } else if (shouldOpenCart) {
      openCartDrawer();
      urlParams.delete('cart');
      const qs = urlParams.toString();
      window.history.replaceState({}, '', qs ? `${window.location.pathname}?${qs}` : window.location.pathname);
    }
  } catch (err) {
    showToast(`Không thể tải dữ liệu cửa hàng: ${err.message}`, 'error');
  }
}

initStorefront();

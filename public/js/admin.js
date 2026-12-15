import {
  STATUS_META,
  formatVND,
  formatDateTime,
  formatShortDate,
  escapeHtml,
  apiFetch,
  showToast
} from './utils.js';
import { initPwa } from './pwa.js';

const TAB_TITLES = {
  stats: 'Thống kê doanh thu',
  products: 'Quản lý sản phẩm',
  orders: 'Quản lý đơn hàng',
  password: 'Đổi mật khẩu quản trị'
};

const state = {
  admin: null,
  activeTab: 'stats',
  categories: [],
  statsDays: 30,
  statsData: null,
  products: [],
  orders: [],
  orderStatusFilter: 'all',
  confirmCallback: null,
  formGallery: [],
  formVariantGroups: [],
  orderPollTimer: null,
  lastSeenOrderId: null,
  notifiedOrderIds: new Set(),
  newOrderIds: new Set(),
  soundEnabled: (() => {
    try {
      return localStorage.getItem('nj_admin_sound') !== '0';
    } catch {
      return true;
    }
  })(),
  pollInFlight: false,
  baseDocTitle: 'Quản trị Admin — Nhok Jin Shop'
};

function updatePendingOrdersBadge(pendingCount) {
  const count = Number(pendingCount) || 0;
  ['pendingOrdersBadge', 'sidebarPendingOrdersBadge'].forEach((id) => {
    const badge = document.getElementById(id);
    if (!badge) return;
    badge.textContent = String(count);
    badge.classList.toggle('is-visible', count > 0);
  });
  document.title = count > 0 ? `(${count} đơn chờ) ${state.baseDocTitle}` : state.baseDocTitle;
}

function updateStatusPillCounts(statusCounts) {
  if (!statusCounts || typeof statusCounts !== 'object') return;
  document.querySelectorAll('#orderStatusTabs [data-status-count]').forEach((el) => {
    const key = el.getAttribute('data-status-count');
    if (key && Object.prototype.hasOwnProperty.call(statusCounts, key)) {
      el.textContent = String(Number(statusCounts[key]) || 0);
    }
  });
}

function renderStorageStatus(storageMode) {
  const isTurso = storageMode === 'turso';
  const label = isTurso ? '☁️ Turso Cloud · Lưu vĩnh viễn' : '💾 SQLite cục bộ · Dữ liệu tạm';
  const cls = `storage-pill ${isTurso ? 'storage-pill-turso' : 'storage-pill-local'}`;
  ['storageStatusPill', 'statsStoragePill'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) {
      el.textContent = label;
      el.className = cls;
    }
  });
}

function showLoginView() {
  stopOrderPolling();
  document.getElementById('adminLoginView').style.display = 'flex';
  document.getElementById('adminAppView').style.display = 'none';
}

function showAppView(admin) {
  state.admin = admin;
  document.getElementById('adminLoginView').style.display = 'none';
  document.getElementById('adminAppView').style.display = 'grid';
  document.getElementById('adminDisplayName').textContent = admin.full_name || admin.username;
}

function switchTab(tabName, options = {}) {
  state.activeTab = tabName;
  document.getElementById('adminPageHeading').textContent = TAB_TITLES[tabName] || 'Quản trị';

  document.querySelectorAll('.sidebar-btn[data-tab], .admin-bottom-btn[data-tab]').forEach((btn) => {
    btn.classList.toggle('is-active', btn.getAttribute('data-tab') === tabName);
  });

  document.querySelectorAll('.tab-panel').forEach((panel) => {
    panel.classList.remove('is-active');
  });

  const panelMap = {
    stats: 'tabStats',
    products: 'tabProducts',
    orders: 'tabOrders',
    password: 'tabPassword'
  };
  document.getElementById(panelMap[tabName])?.classList.add('is-active');

  closeMobileSidebar();

  if (!options.skipLoad) {
    if (tabName === 'stats') loadStats();
    if (tabName === 'products') loadProducts();
    if (tabName === 'orders') loadOrders();
  }
}

function openMobileSidebar() {
  document.getElementById('adminSidebar').classList.add('is-open');
  document.getElementById('sidebarBackdrop').classList.add('is-open');
}

function closeMobileSidebar() {
  document.getElementById('adminSidebar').classList.remove('is-open');
  document.getElementById('sidebarBackdrop').classList.remove('is-open');
}

function openConfirmModal(message, onConfirm) {
  state.confirmCallback = onConfirm;
  document.getElementById('confirmModalMessage').textContent = message;
  const backdrop = document.getElementById('confirmModalBackdrop');
  backdrop.classList.add('is-open');
  backdrop.setAttribute('aria-hidden', 'false');
}

function closeConfirmModal() {
  state.confirmCallback = null;
  const backdrop = document.getElementById('confirmModalBackdrop');
  backdrop.classList.remove('is-open');
  backdrop.setAttribute('aria-hidden', 'true');
}

/* ==================== TAB 1: STATS & SVG CHART ==================== */

async function loadStats() {
  try {
    const data = await apiFetch(`/api/admin/stats?days=${state.statsDays}`);
    state.statsData = data;
    if (data.storage) renderStorageStatus(data.storage);
    updatePendingOrdersBadge(data.summary?.statusCounts?.pending || 0);
    renderKpis(data.summary);
    renderRevenueChart(data.revenueByDay || []);
    renderCategoryRevenue(data.revenueByCategory || []);
    renderTopAndRecent(data.topProducts || [], data.recentOrders || []);
  } catch (err) {
    if (err.status === 401) {
      showLoginView();
      return;
    }
    showToast(err.message, 'error');
  }
}

function renderKpis(s) {
  const sc = s.statusCounts || {};
  document.getElementById('kpiGrid').innerHTML = `
    <article class="kpi-card">
      <div class="kpi-label">Doanh thu đã giao (COD)</div>
      <div class="kpi-value tabular" style="color:var(--promo-text-light);">${formatVND(s.deliveredRevenue)}</div>
      <div class="kpi-sub tabular">${sc.delivered || 0} đơn hoàn thành</div>
    </article>
    <article class="kpi-card">
      <div class="kpi-label">Doanh thu đang xử lý</div>
      <div class="kpi-value tabular">${formatVND(s.pipelineRevenue)}</div>
      <div class="kpi-sub tabular">${(sc.pending || 0) + (sc.confirmed || 0) + (sc.shipping || 0)} đơn chờ / đang giao</div>
    </article>
    <article class="kpi-card">
      <div class="kpi-label">Tổng số đơn hàng</div>
      <div class="kpi-value tabular">${s.totalOrders}</div>
      <div class="kpi-sub tabular">Chờ: ${sc.pending || 0} · Giao: ${sc.shipping || 0} · Hủy: ${sc.cancelled || 0}</div>
    </article>
    <article class="kpi-card">
      <div class="kpi-label">Giá trị TB &amp; Kho hàng</div>
      <div class="kpi-value tabular">${formatVND(s.averageOrderValue)}</div>
      <div class="kpi-sub tabular">${s.activeProducts} SP đang bán · Sắp hết: <strong>${s.lowStockCount}</strong> · Hết: <strong>${s.outOfStockCount}</strong></div>
    </article>
  `;
}

function renderRevenueChart(series) {
  const container = document.getElementById('revenueChartContainer');
  const tooltip = document.getElementById('chartTooltip');
  container.querySelector('svg')?.remove();

  if (!series.length) return;

  const width = 840;
  const height = 270;
  const pad = { top: 20, right: 20, bottom: 38, left: 72 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const maxVal = Math.max(500000, ...series.map((d) => d.revenue));
  const stepCount = 4;
  const labelStride = series.length <= 8 ? 1 : series.length <= 16 ? 2 : 4;
  const slotW = plotW / series.length;
  const barW = Math.min(26, Math.max(7, slotW * 0.56));

  let gridSvg = '';
  for (let i = 0; i <= stepCount; i++) {
    const val = Math.round((maxVal / stepCount) * i);
    const y = pad.top + plotH - (plotH * i) / stepCount;
    const shortLabel = val >= 1000000 ? `${(val / 1000000).toFixed(1)}tr` : `${Math.round(val / 1000)}k`;
    gridSvg += `
      <line x1="${pad.left}" y1="${y}" x2="${width - pad.right}" y2="${y}" stroke="#E6E9EE" stroke-width="1"/>
      <text x="${pad.left - 10}" y="${y + 4}" text-anchor="end" font-size="11" fill="#6B7280">${i === 0 ? '0' : shortLabel}</text>
    `;
  }

  let barsSvg = '';
  series.forEach((d, idx) => {
    const cx = pad.left + idx * slotW + slotW / 2;
    const x = cx - barW / 2;
    const totalH = (d.revenue / maxVal) * plotH;
    const delivH = (d.deliveredRevenue / maxVal) * plotH;
    const totalY = pad.top + plotH - totalH;
    const delivY = pad.top + plotH - delivH;

    barsSvg += `<g class="chart-bar-group" data-idx="${idx}" style="cursor:pointer;">`;
    barsSvg += `<rect x="${cx - slotW / 2}" y="${pad.top}" width="${slotW}" height="${plotH}" fill="transparent"/>`;
    if (d.revenue > 0) {
      barsSvg += `<rect x="${x}" y="${totalY}" width="${barW}" height="${Math.max(3, totalH)}" rx="4" fill="#C2C2BC"/>`;
    } else {
      barsSvg += `<rect x="${x}" y="${pad.top + plotH - 2}" width="${barW}" height="2" rx="1" fill="#D9DDE5"/>`;
    }
    if (d.deliveredRevenue > 0) {
      barsSvg += `<rect x="${x}" y="${delivY}" width="${barW}" height="${Math.max(3, delivH)}" rx="4" fill="#282C35"/>`;
    }
    if ((series.length - 1 - idx) % labelStride === 0) {
      barsSvg += `<text x="${cx}" y="${height - 12}" text-anchor="middle" font-size="11" fill="#6B7280">${formatShortDate(d.date)}</text>`;
    }
    barsSvg += '</g>';
  });

  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  svg.setAttribute('class', 'chart-svg');
  svg.innerHTML = gridSvg + barsSvg;
  container.insertBefore(svg, tooltip);

  svg.querySelectorAll('.chart-bar-group').forEach((g) => {
    const idx = Number(g.getAttribute('data-idx'));
    const d = series[idx];
    const showTip = (clientX, clientY) => {
      const rect = container.getBoundingClientRect();
      tooltip.innerHTML = `
        <div style="font-weight:800;margin-bottom:4px;">Ngày ${escapeHtml(formatShortDate(d.date))} (${escapeHtml(d.date)})</div>
        <div>Tổng đặt: <strong class="tabular">${formatVND(d.revenue)}</strong></div>
        <div>Đã giao: <strong class="tabular" style="color:#d6d6d2;">${formatVND(d.deliveredRevenue)}</strong></div>
        <div>Số đơn: <strong class="tabular">${d.orders} đơn</strong></div>
      `;
      tooltip.style.display = 'block';
      const left = Math.min(rect.width - 190, Math.max(8, clientX - rect.left + 12));
      const top = Math.max(8, clientY - rect.top - 72);
      tooltip.style.left = `${left}px`;
      tooltip.style.top = `${top}px`;
    };
    g.addEventListener('mousemove', (ev) => showTip(ev.clientX, ev.clientY));
    g.addEventListener('mouseleave', () => {
      tooltip.style.display = 'none';
    });
  });
}

function renderCategoryRevenue(cats) {
  const el = document.getElementById('categoryRevenueList');
  const maxRev = Math.max(1, ...cats.map((c) => c.revenue));
  el.innerHTML = cats
    .map((c) => {
      const pct = Math.round((c.revenue / maxRev) * 100);
      return `
        <div class="cat-bar-item">
          <div style="display:flex;justify-content:space-between;font-size:13.5px;">
            <strong>${escapeHtml(c.icon)} ${escapeHtml(c.name)}</strong>
            <span class="tabular"><strong>${formatVND(c.revenue)}</strong> (${c.units_sold} SP)</span>
          </div>
          <div class="cat-bar-track">
            <div class="cat-bar-fill" style="width:${pct}%"></div>
          </div>
        </div>
      `;
    })
    .join('');
}

function renderTopAndRecent(topProducts, recentOrders) {
  const topEl = document.getElementById('topProductsList');
  topEl.innerHTML = topProducts.length
    ? topProducts
        .map(
          (p) => `
          <div class="mini-list-row">
            <div class="mini-prod-left">
              <img src="${escapeHtml(p.image_url || '/images/logo.jpg')}" alt="${escapeHtml(p.name)}">
              <div style="min-width:0;">
                <div style="font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(p.name)}</div>
                <div style="font-size:12px;color:var(--text-on-light-muted);" class="tabular">Đã bán ${p.units_sold} chiếc</div>
              </div>
            </div>
            <strong class="tabular" style="color:var(--promo-text-light);">${formatVND(p.revenue)}</strong>
          </div>
        `
        )
        .join('')
    : '<p style="color:var(--text-on-light-muted);font-size:13px;">Chưa có dữ liệu bán hàng.</p>';

  const recentEl = document.getElementById('recentOrdersList');
  recentEl.innerHTML = recentOrders.length
    ? recentOrders
        .map((o) => {
          const meta = STATUS_META[o.status] || { label: o.status, className: 'badge-pending' };
          return `
            <div class="mini-list-row" style="cursor:pointer;" data-jump-order="${o.id}">
              <div>
                <strong class="mono">${escapeHtml(o.order_code)}</strong>
                <div style="font-size:12px;color:var(--text-on-light-muted);">${escapeHtml(o.customer_name)} · ${escapeHtml(o.customer_phone)}</div>
              </div>
              <div style="text-align:right;">
                <div class="tabular" style="font-weight:800;">${formatVND(o.total_amount)}</div>
                <span class="status-badge ${meta.className}" style="font-size:11px;">${meta.label}</span>
              </div>
            </div>
          `;
        })
        .join('')
    : '<p style="color:var(--text-on-light-muted);font-size:13px;">Chưa có đơn hàng.</p>';
}

/* ==================== TAB 2: PRODUCTS CRUD ==================== */

async function loadProducts() {
  const params = new URLSearchParams();
  const q = document.getElementById('adminProductSearch').value.trim();
  const cat = document.getElementById('adminProductCategory').value;
  const stockFilter = document.getElementById('adminProductStockFilter').value;
  if (q) params.set('search', q);
  if (cat && cat !== 'all') params.set('category', cat);
  if (stockFilter) params.set('stock_filter', stockFilter);

  try {
    const res = await apiFetch(`/api/admin/products?${params.toString()}`);
    state.products = res.products || [];
    renderProductsTable();
  } catch (err) {
    if (err.status === 401) showLoginView();
    else showToast(err.message, 'error');
  }
}

function renderProductsTable() {
  const tbody = document.getElementById('adminProductsTableBody');
  if (!state.products.length) {
    tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;padding:28px;color:var(--text-on-light-muted);">Không tìm thấy sản phẩm nào.</td></tr>';
    return;
  }

  tbody.innerHTML = state.products
    .map((p) => {
      const stockClass = p.stock === 0 ? 'badge-cancelled' : p.stock <= 5 ? 'badge-pending' : 'badge-delivered';
      const rowClass = !p.is_active
        ? 'product-row-hidden'
        : p.stock === 0
          ? 'product-row-out'
          : p.stock <= 5
            ? 'product-row-low'
            : '';
      return `
        <tr class="${rowClass}">
          <td>
            <div class="table-prod-cell">
              <img src="${escapeHtml(p.image_url)}" alt="${escapeHtml(p.name)}">
              <div>
                <div style="font-weight:700;">${escapeHtml(p.name)}</div>
                <div class="mono" style="font-size:12px;color:var(--text-on-light-muted);">
                  ${escapeHtml(p.sku)}
                  <a href="/san-pham/${encodeURIComponent(p.slug)}" target="_blank" rel="noopener" style="font-size:11.5px;color:#4b5563;text-decoration:underline;margin-left:6px;font-family:var(--font-sans);">🔗 Link SEO</a>
                </div>
              </div>
            </div>
          </td>
          <td>${escapeHtml(p.category_icon)} ${escapeHtml(p.category_name)}</td>
          <td class="tabular">
            <strong style="color:var(--promo-text-light);">${formatVND(p.sale_price)}</strong>
            ${p.discount_percent > 0 ? `<span class="status-badge badge-silver" style="margin-left:4px;">-${p.discount_percent}%</span>` : ''}
            <div style="font-size:12px;color:var(--text-on-light-muted);text-decoration:line-through;">${formatVND(p.original_price)}</div>
          </td>
          <td><span class="status-badge ${stockClass} tabular">${p.stock} chiếc</span></td>
          <td>
            <div style="display:flex;gap:4px;flex-wrap:wrap;">
              ${p.is_active ? '<span class="status-badge badge-delivered">Đang bán</span>' : '<span class="status-badge badge-cancelled">Đang ẩn</span>'}
              ${p.is_flash_sale ? '<span class="status-badge badge-silver">⚡ Flash</span>' : ''}
              ${Array.isArray(p.images) && p.images.length > 1 ? `<span class="status-badge badge-silver">🖼️ ${p.images.length} ảnh</span>` : ''}
              ${Array.isArray(p.variant_groups) && p.variant_groups.length > 0 ? `<span class="status-badge badge-confirmed">🎨 ${p.variant_groups.length} phân loại</span>` : ''}
            </div>
          </td>
          <td style="text-align:right;white-space:nowrap;">
            <button type="button" class="btn btn-outline btn-sm" data-edit-product="${p.id}">Sửa</button>
            <button type="button" class="btn btn-danger btn-sm" data-delete-product="${p.id}">Xóa</button>
          </td>
        </tr>
      `;
    })
    .join('');
}

function getAvailableFormImages() {
  const mainUrl = document.getElementById('prodImageUrl')?.value.trim() || '/images/logo.jpg';
  const seen = new Set();
  const out = [];
  [mainUrl, ...(state.formGallery || [])].forEach((u) => {
    const s = String(u || '').trim();
    if (!s || seen.has(s)) return;
    seen.add(s);
    out.push(s);
  });
  return out;
}

function addGalleryUrl(rawUrl, { silentDuplicate = false } = {}) {
  const url = String(rawUrl || '').trim();
  if (!url) return false;
  if (!((url.startsWith('/') && !url.startsWith('//')) || /^https?:\/\//i.test(url))) {
    showToast('Link ảnh phải bắt đầu bằng / hoặc http(s)://', 'error');
    return false;
  }
  const mainUrl = document.getElementById('prodImageUrl')?.value.trim() || '';
  if (url === mainUrl || state.formGallery.includes(url)) {
    if (!silentDuplicate) showToast('Ảnh này đã có trong sản phẩm.', 'info');
    return false;
  }
  if (state.formGallery.length >= 12) {
    if (!silentDuplicate) showToast('Tối đa 12 ảnh chi tiết phụ cho mỗi sản phẩm.', 'error');
    return false;
  }
  state.formGallery.push(url);
  renderAdminGalleryEditor();
  renderAdminVariantsEditor();
  return true;
}

function renderAdminGalleryEditor() {
  const container = document.getElementById('prodGalleryList');
  if (!container) return;
  if (!state.formGallery.length) {
    container.innerHTML =
      '<div class="variant-empty-hint" style="grid-column:1 / -1;">Chưa có ảnh chi tiết phụ. Bấm "Tải nhiều ảnh chi tiết" hoặc dán link ảnh để khách kéo sang trái xem tiếp.</div>';
    return;
  }

  container.innerHTML = state.formGallery
    .map(
      (url, idx) => `
      <div class="admin-gallery-card">
        <span class="admin-gallery-badge">Ảnh #${idx + 2}</span>
        <img class="admin-gallery-thumb" src="${escapeHtml(url)}" alt="Ảnh chi tiết ${idx + 2}">
        <div class="admin-gallery-actions">
          <button type="button" class="gallery-mini-btn" data-gallery-move="${idx}" data-dir="-1" title="Sang trái" ${idx === 0 ? 'disabled' : ''}>←</button>
          <button type="button" class="gallery-mini-btn" data-gallery-move="${idx}" data-dir="1" title="Sang phải" ${idx === state.formGallery.length - 1 ? 'disabled' : ''}>→</button>
          <button type="button" class="gallery-mini-btn" data-gallery-main="${idx}" title="Đặt làm ảnh chính">★</button>
          <button type="button" class="gallery-mini-btn gallery-mini-btn-del" data-gallery-del="${idx}" title="Xóa ảnh">✕</button>
        </div>
      </div>
    `
    )
    .join('');
}

function renderAdminVariantsEditor() {
  const container = document.getElementById('prodVariantsBuilder');
  if (!container) return;
  if (!state.formVariantGroups.length) {
    container.innerHTML =
      '<div class="variant-empty-hint">Chưa có phân loại. Bấm <strong>+ Màu sắc</strong>, <strong>+ Phiên bản</strong> hoặc <strong>+ Nhóm khác</strong> ở trên để cho khách chọn mẫu khi mua hàng.</div>';
    return;
  }

  const allImgs = getAvailableFormImages();
  const totalGroups = state.formVariantGroups.length;
  container.innerHTML = state.formVariantGroups
    .map((group, gIdx) => {
      const opts = group.options || [];
      const totalOpts = opts.length;
      const optionsHtml = opts
        .map((opt, oIdx) => {
          const previewSrc = opt.image_url || allImgs[0] || '/images/logo.jpg';
          const hasExactMatch = !opt.image_url || allImgs.includes(opt.image_url);
          const imgOpts =
            '<option value="">Ảnh mặc định</option>' +
            allImgs
              .map(
                (u, imgIdx) =>
                  `<option value="${escapeHtml(u)}" ${opt.image_url === u ? 'selected' : ''}>${imgIdx === 0 ? 'Ảnh chính (#1)' : `Ảnh #${imgIdx + 1}`}</option>`
              )
              .join('') +
            (!hasExactMatch
              ? `<option value="${escapeHtml(opt.image_url)}" selected>Ảnh riêng</option>`
              : '');

          return `
            <div class="variant-option-row">
              <input type="text" class="input" data-vg-idx="${gIdx}" data-vo-field="label" data-vo-idx="${oIdx}" value="${escapeHtml(opt.label)}" placeholder="Tên lựa chọn (VD: Đen, Trắng, Pro)">
              <input type="number" class="input tabular" data-vg-idx="${gIdx}" data-vo-field="price" data-vo-idx="${oIdx}" min="0" step="1000" value="${opt.price > 0 ? opt.price : ''}" placeholder="Giá riêng (trống = mặc định)">
              <div class="variant-opt-media">
                <img class="variant-opt-thumb" src="${escapeHtml(previewSrc)}" alt="">
                <select class="select" data-vg-idx="${gIdx}" data-vo-field="image_url" data-vo-idx="${oIdx}" aria-label="Ảnh cho lựa chọn">${imgOpts}</select>
                <label class="variant-opt-upload-btn" title="Tải ảnh riêng từ máy">📷<input type="file" accept="image/*" data-vo-upload-g="${gIdx}" data-vo-upload-o="${oIdx}" style="display:none;"></label>
              </div>
              <div class="variant-opt-actions">
                <button type="button" class="variant-opt-move-btn" data-vo-move-g="${gIdx}" data-vo-move-o="${oIdx}" data-dir="-1" title="Di chuyển lên" aria-label="Di chuyển lựa chọn lên" ${oIdx === 0 ? 'disabled' : ''}>↑</button>
                <button type="button" class="variant-opt-move-btn" data-vo-move-g="${gIdx}" data-vo-move-o="${oIdx}" data-dir="1" title="Di chuyển xuống" aria-label="Di chuyển lựa chọn xuống" ${oIdx === totalOpts - 1 ? 'disabled' : ''}>↓</button>
                <button type="button" class="variant-opt-del-btn" data-vo-del-g="${gIdx}" data-vo-del-o="${oIdx}" title="Xóa lựa chọn" aria-label="Xóa lựa chọn">✕</button>
              </div>
            </div>
          `;
        })
        .join('');

      return `
        <div class="variant-group-card">
          <div class="variant-group-head">
            <input type="text" class="input" data-vg-name="${gIdx}" value="${escapeHtml(group.name)}" placeholder="Tên nhóm (VD: Màu sắc, Phiên bản)">
            <div class="variant-group-move-btns">
              <button type="button" class="variant-opt-move-btn" data-vg-move="${gIdx}" data-dir="-1" title="Di chuyển nhóm lên" aria-label="Di chuyển nhóm lên" ${gIdx === 0 ? 'disabled' : ''}>↑</button>
              <button type="button" class="variant-opt-move-btn" data-vg-move="${gIdx}" data-dir="1" title="Di chuyển nhóm xuống" aria-label="Di chuyển nhóm xuống" ${gIdx === totalGroups - 1 ? 'disabled' : ''}>↓</button>
            </div>
            <button type="button" class="btn btn-outline btn-sm" data-vg-add-opt="${gIdx}">+ Thêm lựa chọn</button>
            <button type="button" class="btn btn-danger btn-sm" data-vg-del="${gIdx}">Xóa nhóm</button>
          </div>
          <div class="variant-options-list">
            ${optionsHtml}
          </div>
        </div>
      `;
    })
    .join('');
}

function addVariantPreset(groupName, presetLabels) {
  if (state.formVariantGroups.length >= 5) {
    showToast('Tối đa 5 nhóm phân loại cho mỗi sản phẩm.', 'error');
    return;
  }
  state.formVariantGroups.push({
    name: groupName,
    options: presetLabels.map((label) => ({ label, price: 0, image_url: '' }))
  });
  renderAdminVariantsEditor();
}

function openProductFormModal(product = null) {
  document.getElementById('prodFormError').style.display = 'none';
  document.getElementById('prodEditId').value = product ? String(product.id) : '';
  document.getElementById('productFormTitle').textContent = product
    ? `Chỉnh sửa: ${product.name}`
    : 'Thêm sản phẩm mới';

  document.getElementById('prodName').value = product ? product.name : '';
  document.getElementById('prodSku').value = product ? product.sku : '';
  document.getElementById('prodCategory').value = product
    ? String(product.category_id)
    : String(state.categories[0]?.id || 1);
  document.getElementById('prodStock').value = product ? String(product.stock) : '20';
  document.getElementById('prodWarranty').value = product ? String(product.warranty_months) : '12';
  document.getElementById('prodOriginalPrice').value = product ? String(product.original_price) : '990000';
  document.getElementById('prodSalePrice').value = product ? String(product.sale_price) : '690000';
  document.getElementById('prodShortDesc').value = product ? product.short_desc : '';
  document.getElementById('prodDescription').value = product ? product.description : '';
  document.getElementById('prodSpecs').value = product
    ? (product.specs || []).map((s) => `${s.label}: ${s.value}`).join('\n')
    : '';
  const imgUrl = product ? product.image_url : '/images/logo.jpg';
  document.getElementById('prodImageUrl').value = imgUrl;
  document.getElementById('prodImagePreview').src = imgUrl;
  document.getElementById('productImageFile').value = '';
  const galleryFileEl = document.getElementById('productGalleryFiles');
  if (galleryFileEl) galleryFileEl.value = '';
  const galleryUrlEl = document.getElementById('prodGalleryUrlInput');
  if (galleryUrlEl) galleryUrlEl.value = '';

  state.formGallery = Array.isArray(product?.gallery) ? [...product.gallery] : [];
  state.formVariantGroups = Array.isArray(product?.variant_groups)
    ? product.variant_groups.map((g) => ({
        name: String(g.name || ''),
        options: Array.isArray(g.options)
          ? g.options.map((opt) => ({
              label: String(opt.label || ''),
              price: Number(opt.price || 0),
              image_url: String(opt.image_url || '')
            }))
          : []
      }))
    : [];

  renderAdminGalleryEditor();
  renderAdminVariantsEditor();

  document.getElementById('prodIsFlashSale').checked = product ? Boolean(product.is_flash_sale) : false;
  document.getElementById('prodIsFeatured').checked = product ? Boolean(product.is_featured) : false;
  document.getElementById('prodIsActive').checked = product ? Boolean(product.is_active) : true;

  const backdrop = document.getElementById('productFormBackdrop');
  backdrop.classList.add('is-open');
  backdrop.setAttribute('aria-hidden', 'false');
}

function closeProductFormModal() {
  const backdrop = document.getElementById('productFormBackdrop');
  backdrop.classList.remove('is-open');
  backdrop.setAttribute('aria-hidden', 'true');
}

async function compressImageForUpload(file) {
  if (!file || file.type === 'image/gif' || file.size <= 350 * 1024) {
    return file;
  }
  try {
    const dataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
    const img = await new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = reject;
      image.src = dataUrl;
    });
    const maxDim = 1000;
    let w = img.width || maxDim;
    let h = img.height || maxDim;
    if (w > maxDim || h > maxDim) {
      const ratio = Math.min(maxDim / w, maxDim / h);
      w = Math.max(1, Math.round(w * ratio));
      h = Math.max(1, Math.round(h * ratio));
    }
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, w, h);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.84));
    if (!blob || blob.size >= file.size) return file;
    return new File([blob], 'photo.jpg', { type: 'image/jpeg' });
  } catch {
    return file;
  }
}

async function uploadImageAsset(file) {
  const prepared = await compressImageForUpload(file);
  const formData = new FormData();
  formData.append('image', prepared, prepared.name || 'photo.jpg');
  const res = await apiFetch('/api/admin/upload', {
    method: 'POST',
    body: formData
  });
  return res.image_url;
}

async function handleImageUpload(file) {
  if (!file) return;
  try {
    const uploadedUrl = await uploadImageAsset(file);
    document.getElementById('prodImageUrl').value = uploadedUrl;
    document.getElementById('prodImagePreview').src = uploadedUrl;
    renderAdminVariantsEditor();
    showToast('Tải ảnh sản phẩm lên thành công!', 'success');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function handleGalleryFilesUpload(fileList) {
  const files = Array.from(fileList || []).filter(Boolean);
  if (!files.length) return;
  const remainingSlots = Math.max(0, 12 - state.formGallery.length);
  if (remainingSlots <= 0) {
    showToast('Đã đạt tối đa 12 ảnh chi tiết phụ.', 'error');
    return;
  }
  const batch = files.slice(0, remainingSlots);
  let uploadedCount = 0;
  for (const file of batch) {
    try {
      const url = await uploadImageAsset(file);
      if (addGalleryUrl(url, { silentDuplicate: true })) {
        uploadedCount += 1;
      }
    } catch (err) {
      showToast(err.message, 'error');
    }
  }
  if (uploadedCount > 0) {
    showToast(`Đã thêm ${uploadedCount} ảnh vào album chi tiết!`, 'success');
  }
}

async function handleVariantOptionImageUpload(gIdx, oIdx, file) {
  const opt = state.formVariantGroups[gIdx]?.options?.[oIdx];
  if (!opt || !file) return;
  try {
    const url = await uploadImageAsset(file);
    opt.image_url = url;
    addGalleryUrl(url, { silentDuplicate: true });
    renderAdminGalleryEditor();
    renderAdminVariantsEditor();
    showToast('Đã tải ảnh cho phân loại sản phẩm!', 'success');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function saveProductForm(event) {
  event.preventDefault();
  const errBox = document.getElementById('prodFormError');
  const saveBtn = document.getElementById('saveProductBtn');
  errBox.style.display = 'none';

  const cleanedVariants = state.formVariantGroups
    .map((g) => ({
      name: String(g.name || '').trim(),
      options: (g.options || [])
        .map((opt) => ({
          label: String(opt.label || '').trim(),
          price: Math.max(0, Math.round(Number(opt.price) || 0)),
          image_url: String(opt.image_url || '').trim()
        }))
        .filter((opt) => opt.label)
    }))
    .filter((g) => g.name && g.options.length > 0);

  const editId = document.getElementById('prodEditId').value;
  const payload = {
    name: document.getElementById('prodName').value.trim(),
    sku: document.getElementById('prodSku').value.trim(),
    category_id: Number(document.getElementById('prodCategory').value),
    stock: Number(document.getElementById('prodStock').value),
    warranty_months: Number(document.getElementById('prodWarranty').value),
    original_price: Number(document.getElementById('prodOriginalPrice').value),
    sale_price: Number(document.getElementById('prodSalePrice').value),
    short_desc: document.getElementById('prodShortDesc').value.trim(),
    description: document.getElementById('prodDescription').value.trim(),
    specs: document.getElementById('prodSpecs').value,
    image_url: document.getElementById('prodImageUrl').value.trim(),
    gallery: [...state.formGallery],
    variant_groups: cleanedVariants,
    is_flash_sale: document.getElementById('prodIsFlashSale').checked,
    is_featured: document.getElementById('prodIsFeatured').checked,
    is_active: document.getElementById('prodIsActive').checked
  };

  saveBtn.disabled = true;
  saveBtn.textContent = 'Đang lưu...';
  try {
    const res = editId
      ? await apiFetch(`/api/admin/products/${editId}`, { method: 'PUT', body: payload })
      : await apiFetch('/api/admin/products', { method: 'POST', body: payload });
    closeProductFormModal();
    showToast(res.message || 'Đã lưu sản phẩm!', 'success');
    await loadProducts();
  } catch (err) {
    errBox.textContent = err.message;
    errBox.style.display = 'block';
  } finally {
    saveBtn.disabled = false;
    saveBtn.textContent = 'Lưu sản phẩm';
  }
}

/* ==================== TAB 3: ORDERS CRUD ==================== */

async function loadOrders() {
  const params = new URLSearchParams();
  if (state.orderStatusFilter !== 'all') params.set('status', state.orderStatusFilter);
  const q = document.getElementById('adminOrderSearch').value.trim();
  if (q) params.set('search', q);

  try {
    const res = await apiFetch(`/api/admin/orders?${params.toString()}`);
    state.orders = res.orders || [];
    if (res.status_counts) {
      updateStatusPillCounts(res.status_counts);
      updatePendingOrdersBadge(res.status_counts.pending);
    } else if (state.orderStatusFilter === 'all' && !q) {
      updatePendingOrdersBadge(state.orders.filter((o) => o.status === 'pending').length);
    }
    renderOrdersTable();
  } catch (err) {
    if (err.status === 401) showLoginView();
    else showToast(err.message, 'error');
  }
}

function renderOrdersTable() {
  const tbody = document.getElementById('adminOrdersTableBody');
  if (!state.orders.length) {
    tbody.innerHTML = '<tr><td colspan="7" style="text-align:center;padding:28px;color:var(--text-on-light-muted);">Không có đơn hàng nào khớp bộ lọc.</td></tr>';
    return;
  }

  tbody.innerHTML = state.orders
    .map((o) => {
      const optionsHtml = Object.entries(STATUS_META)
        .map(
          ([key, meta]) =>
            `<option value="${key}" ${o.status === key ? 'selected' : ''}>${meta.dot ? `${meta.dot} ` : ''}${meta.label}</option>`
        )
        .join('');
      const firstEntry = o.items?.[0];
      const firstItem = firstEntry?.product_name || 'Sản phẩm';
      const firstVariant = firstEntry?.variant_label || '';
      const extraCount = (o.items?.length || 1) - 1;
      const statusSlug = escapeHtml(o.status);
      const isNew = state.newOrderIds.has(o.id);
      return `
        <tr class="order-row-${statusSlug}" data-order-row-id="${o.id}">
          <td>
            <div style="display:flex;align-items:center;flex-wrap:wrap;gap:4px;">
              <strong class="mono">${escapeHtml(o.order_code)}</strong>
              ${isNew ? '<span class="order-new-pill">MỚI</span>' : ''}
            </div>
            ${o.voucher_code ? `<div class="mono" style="font-size:11px;color:#047857;">Mã: ${escapeHtml(o.voucher_code)}</div>` : ''}
          </td>
          <td>
            <div style="font-weight:700;">${escapeHtml(o.customer_name)}</div>
            <div class="mono" style="font-size:12px;color:var(--text-on-light-muted);">${escapeHtml(o.customer_phone)}</div>
          </td>
          <td>
            <div>${escapeHtml(firstItem)}</div>
            ${firstVariant ? `<div class="order-variant-tag">${escapeHtml(firstVariant)}</div>` : ''}
            <div style="font-size:12px;color:var(--text-on-light-muted);" class="tabular">${o.items_count} SP${extraCount > 0 ? ` (+${extraCount} loại)` : ''}</div>
          </td>
          <td class="tabular"><strong style="color:var(--promo-text-light);">${formatVND(o.total_amount)}</strong></td>
          <td style="font-size:12.5px;">${escapeHtml(formatDateTime(o.created_at))}</td>
          <td>
            <select class="inline-status-select status-select-${statusSlug}" data-inline-status-id="${o.id}" aria-label="Trạng thái đơn ${escapeHtml(o.order_code)}">
              ${optionsHtml}
            </select>
          </td>
          <td style="text-align:right;white-space:nowrap;">
            <button type="button" class="btn btn-outline btn-sm" data-edit-order="${o.id}">Chi tiết</button>
            <button type="button" class="btn btn-danger btn-sm" data-delete-order="${o.id}">Xóa</button>
          </td>
        </tr>
      `;
    })
    .join('');
}

function openOrderEditModal(order) {
  if (state.newOrderIds.delete(order.id)) {
    renderOrdersTable();
  }
  const body = document.getElementById('orderEditBody');
  document.getElementById('orderEditTitle').textContent = `Đơn hàng ${order.order_code}`;

  const statusOpts = Object.entries(STATUS_META)
    .map(
      ([k, m]) =>
        `<option value="${k}" ${order.status === k ? 'selected' : ''}>${m.dot ? `${m.dot} ` : ''}${m.label}</option>`
    )
    .join('');

  const itemsRows = (order.items || [])
    .map(
      (i) => `
        <tr>
          <td>
            <div>${escapeHtml(i.product_name)}</div>
            ${i.variant_label ? `<div class="order-variant-tag">${escapeHtml(i.variant_label)}</div>` : ''}
          </td>
          <td class="tabular">${formatVND(i.unit_price)}</td>
          <td class="tabular">${i.quantity}</td>
          <td class="tabular" style="text-align:right;"><strong>${formatVND(i.line_total)}</strong></td>
        </tr>
      `
    )
    .join('');

  body.innerHTML = `
    <form id="orderEditForm" style="display:flex;flex-direction:column;gap:14px;">
      <div class="form-grid-2">
        <div class="field">
          <label for="ordCustName">Khách hàng *</label>
          <input type="text" class="input" id="ordCustName" value="${escapeHtml(order.customer_name)}" required>
        </div>
        <div class="field">
          <label for="ordCustPhone">Số điện thoại *</label>
          <input type="tel" class="input" id="ordCustPhone" value="${escapeHtml(order.customer_phone)}" required>
        </div>
      </div>

      <div class="form-grid-2">
        <div class="field">
          <label for="ordCustEmail">Email</label>
          <input type="email" class="input" id="ordCustEmail" value="${escapeHtml(order.customer_email)}">
        </div>
        <div class="field">
          <label for="ordStatus">Trạng thái đơn hàng</label>
          <select class="select status-select-${escapeHtml(order.status)}" id="ordStatus">${statusOpts}</select>
        </div>
      </div>

      <div class="field">
        <label for="ordAddress">Địa chỉ giao hàng *</label>
        <textarea class="textarea" id="ordAddress" required>${escapeHtml(order.shipping_address)}</textarea>
      </div>

      <div class="field">
        <label for="ordNote">Ghi chú đơn hàng</label>
        <input type="text" class="input" id="ordNote" value="${escapeHtml(order.note)}">
      </div>

      <div class="form-grid-2">
        <div class="field">
          <label for="ordDiscount">Giảm giá (VNĐ)</label>
          <input type="number" class="input" id="ordDiscount" min="0" step="1000" value="${order.discount_amount}">
        </div>
        <div class="field">
          <label for="ordShippingFee">Phí giao hàng (VNĐ)</label>
          <input type="number" class="input" id="ordShippingFee" min="0" step="1000" value="${order.shipping_fee}">
        </div>
      </div>

      <div style="border:1px solid var(--border-light);border-radius:10px;overflow:hidden;">
        <table class="data-table" style="min-width:100%;">
          <thead>
            <tr>
              <th>Sản phẩm</th>
              <th>Đơn giá</th>
              <th>SL</th>
              <th style="text-align:right;">Thành tiền</th>
            </tr>
          </thead>
          <tbody>${itemsRows}</tbody>
        </table>
      </div>

      <div style="display:flex;justify-content:space-between;align-items:center;padding:12px 14px;background:var(--bg-light);border-radius:10px;">
        <span>Tạm tính: <strong class="tabular">${formatVND(order.subtotal)}</strong></span>
        <span style="font-size:16px;font-weight:800;">Tổng COD mới: <span class="tabular" id="ordPreviewTotal" style="color:var(--promo-text-light);">${formatVND(order.total_amount)}</span></span>
      </div>

      <div id="ordEditError" style="display:none;color:var(--danger);font-size:13.5px;font-weight:600;"></div>

      <div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;">
        <button type="button" class="btn btn-outline" id="printOrderBtn">🖨️ In phiếu</button>
        <div style="display:flex;gap:10px;">
          <button type="button" class="btn btn-outline" id="cancelOrderEditBtn">Đóng</button>
          <button type="submit" class="btn btn-promo" id="saveOrderEditBtn">Cập nhật đơn hàng</button>
        </div>
      </div>
    </form>
  `;

  const ordStatusEl = document.getElementById('ordStatus');
  ordStatusEl.addEventListener('change', (ev) => {
    Object.keys(STATUS_META).forEach((st) => {
      ordStatusEl.classList.remove(`status-select-${st}`);
    });
    ordStatusEl.classList.add(`status-select-${ev.target.value}`);
  });

  const updatePreview = () => {
    const disc = Math.max(0, Number(document.getElementById('ordDiscount').value) || 0);
    const ship = Math.max(0, Number(document.getElementById('ordShippingFee').value) || 0);
    const total = Math.max(0, order.subtotal - disc + ship);
    document.getElementById('ordPreviewTotal').textContent = formatVND(total);
  };
  document.getElementById('ordDiscount').addEventListener('input', updatePreview);
  document.getElementById('ordShippingFee').addEventListener('input', updatePreview);
  document.getElementById('cancelOrderEditBtn').onclick = closeOrderEditModal;
  document.getElementById('printOrderBtn').onclick = () => window.print();

  document.getElementById('orderEditForm').onsubmit = async (ev) => {
    ev.preventDefault();
    const errBox = document.getElementById('ordEditError');
    errBox.style.display = 'none';
    const saveBtn = document.getElementById('saveOrderEditBtn');
    saveBtn.disabled = true;
    try {
      const res = await apiFetch(`/api/admin/orders/${order.id}`, {
        method: 'PUT',
        body: {
          customer_name: document.getElementById('ordCustName').value.trim(),
          customer_phone: document.getElementById('ordCustPhone').value.trim(),
          customer_email: document.getElementById('ordCustEmail').value.trim(),
          shipping_address: document.getElementById('ordAddress').value.trim(),
          note: document.getElementById('ordNote').value.trim(),
          discount_amount: Number(document.getElementById('ordDiscount').value),
          shipping_fee: Number(document.getElementById('ordShippingFee').value),
          status: document.getElementById('ordStatus').value
        }
      });
      closeOrderEditModal();
      showToast(res.message || 'Cập nhật đơn hàng thành công!', 'success');
      await loadOrders();
      if (state.statsData) loadStats();
    } catch (err) {
      errBox.textContent = err.message;
      errBox.style.display = 'block';
    } finally {
      saveBtn.disabled = false;
    }
  };

  const backdrop = document.getElementById('orderEditBackdrop');
  backdrop.classList.add('is-open');
  backdrop.setAttribute('aria-hidden', 'false');
}

function closeOrderEditModal() {
  const backdrop = document.getElementById('orderEditBackdrop');
  backdrop.classList.remove('is-open');
  backdrop.setAttribute('aria-hidden', 'true');
}

/* ==================== NEW ORDER PUSH NOTIFICATIONS ==================== */

let audioCtx = null;

function unlockAudioContext() {
  try {
    const AudioContextCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextCtor) return;
    if (!audioCtx) {
      audioCtx = new AudioContextCtor();
    }
    if (audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
  } catch {
    // Ignore audio context restriction errors
  }
}

function playNewOrderChime() {
  if (!state.soundEnabled) return;
  try {
    const AudioContextCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextCtor) return;
    if (!audioCtx) {
      audioCtx = new AudioContextCtor();
    }
    if (audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
    const now = audioCtx.currentTime;
    const playTone = (freq, startOffset, duration) => {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + startOffset);
      gain.gain.setValueAtTime(0.0001, now + startOffset);
      gain.gain.exponentialRampToValueAtTime(0.16, now + startOffset + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + duration);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(now + startOffset);
      osc.stop(now + startOffset + duration + 0.02);
    };
    playTone(880, 0, 0.14);
    playTone(1174.66, 0.15, 0.24);
  } catch {
    // Ignore audio playback errors
  }
}

function updateOrderAlertToggleUi() {
  const btn = document.getElementById('toggleOrderAlertBtn');
  const label = document.getElementById('toggleOrderAlertLabel');
  if (!btn || !label) return;
  btn.classList.toggle('is-on', state.soundEnabled);
  if (!state.soundEnabled) {
    label.textContent = 'Thông báo đơn: Tắt';
  } else if ('Notification' in window && Notification.permission === 'default') {
    label.textContent = 'Bật thông báo đẩy';
  } else {
    label.textContent = 'Thông báo đơn: Bật';
  }
}

async function handleOrderAlertToggle() {
  unlockAudioContext();
  const hasNotifApi = 'Notification' in window;
  if (state.soundEnabled && hasNotifApi && Notification.permission === 'default') {
    try {
      const perm = await Notification.requestPermission();
      updateOrderAlertToggleUi();
      playNewOrderChime();
      if (perm === 'granted') {
        showToast('Đã bật thông báo đẩy trình duyệt & chuông báo đơn mới!', 'success');
      } else {
        showToast('Trình duyệt chưa cấp quyền thông báo hệ thống — vẫn báo thẻ góc phải & chuông.', 'info');
      }
    } catch {
      updateOrderAlertToggleUi();
    }
    return;
  }

  state.soundEnabled = !state.soundEnabled;
  try {
    localStorage.setItem('nj_admin_sound', state.soundEnabled ? '1' : '0');
  } catch {
    // Ignore storage errors
  }
  updateOrderAlertToggleUi();
  if (state.soundEnabled) {
    if (hasNotifApi && Notification.permission === 'default') {
      await Notification.requestPermission().catch(() => {});
      updateOrderAlertToggleUi();
    }
    playNewOrderChime();
    showToast('Đã bật chuông & thông báo đẩy đơn hàng mới.', 'success');
  } else {
    showToast('Đã tắt chuông báo đơn mới (thẻ góc phải vẫn hiển thị).', 'info');
  }
}

function syncOrderNotifyClearBar() {
  const stack = document.getElementById('orderNotifyStack');
  if (!stack) return;
  const cards = stack.querySelectorAll('.order-notify-card');
  let bar = stack.querySelector('.order-notify-clear-bar');
  if (cards.length >= 2) {
    if (!bar) {
      bar = document.createElement('div');
      bar.className = 'order-notify-clear-bar';
      bar.innerHTML = `<button type="button" class="order-notify-clear-btn" id="clearAllOrderNotifyBtn">Xóa tất cả thông báo (${cards.length})</button>`;
      stack.prepend(bar);
    } else {
      const btn = bar.querySelector('#clearAllOrderNotifyBtn');
      if (btn) btn.textContent = `Xóa tất cả thông báo (${cards.length})`;
      if (stack.firstElementChild !== bar) {
        stack.prepend(bar);
      }
    }
  } else if (bar) {
    bar.remove();
  }
}

function dismissOrderNotification(orderId) {
  const stack = document.getElementById('orderNotifyStack');
  if (!stack) return;
  const card = stack.querySelector(`.order-notify-card[data-notify-order-id="${orderId}"]`);
  if (!card) return;
  card.classList.add('is-leaving');
  setTimeout(() => {
    card.remove();
    syncOrderNotifyClearBar();
  }, 180);
}

function clearAllOrderNotifications() {
  const stack = document.getElementById('orderNotifyStack');
  if (stack) stack.innerHTML = '';
}

function showBrowserOrderNotification(order) {
  if (!state.soundEnabled || !('Notification' in window) || Notification.permission !== 'granted') {
    return;
  }
  try {
    const firstItem = order.items?.[0]?.product_name || 'Sản phẩm';
    const notif = new Notification(`Đơn hàng mới ${order.order_code}`, {
      body: `${order.customer_name} (${order.customer_phone}) · ${formatVND(order.total_amount)}\n${firstItem}`,
      icon: '/images/icons/admin-192.png',
      tag: `nj-order-${order.id}`
    });
    notif.onclick = () => {
      window.focus();
      notif.close();
      openOrderById(order.id);
    };
  } catch {
    // Ignore browser notification errors
  }
}

function pushOrderNotificationCard(order) {
  const stack = document.getElementById('orderNotifyStack');
  if (!stack) return;
  if (stack.querySelector(`.order-notify-card[data-notify-order-id="${order.id}"]`)) return;

  const firstEntry = order.items?.[0];
  const firstItem = firstEntry?.product_name || 'Đơn hàng mới';
  const firstVariant = firstEntry?.variant_label ? ` (${firstEntry.variant_label})` : '';
  const extraCount = Math.max(0, (order.items?.length || 1) - 1);
  const itemsCount = Number(
    order.items_count ||
      order.items?.reduce((sum, item) => sum + Number(item.quantity || 0), 0) ||
      1
  );

  const card = document.createElement('article');
  card.className = 'order-notify-card';
  card.setAttribute('data-notify-order-id', String(order.id));
  card.innerHTML = `
    <div class="order-notify-head">
      <span class="order-notify-title">🔔 Đơn hàng mới</span>
      <span class="order-notify-time">${escapeHtml(formatDateTime(order.created_at))}</span>
      <button type="button" class="order-notify-close" data-notify-close="${order.id}" aria-label="Đóng thông báo">✕</button>
    </div>
    <div class="order-notify-body">
      <span class="order-notify-code">${escapeHtml(order.order_code)}</span>
      <strong class="order-notify-total tabular">${formatVND(order.total_amount)}</strong>
    </div>
    <div class="order-notify-meta">
      <div>${escapeHtml(order.customer_name)} · <span class="mono">${escapeHtml(order.customer_phone)}</span></div>
      <div>${escapeHtml(firstItem)}${escapeHtml(firstVariant)}${extraCount > 0 ? ` (+${extraCount} SP khác)` : ''} · <strong class="tabular">${itemsCount} SP</strong></div>
    </div>
    <div class="order-notify-actions">
      <button type="button" class="order-notify-view-btn" data-notify-view="${order.id}">Xem đơn ngay</button>
      <button type="button" class="order-notify-dismiss-btn" data-notify-close="${order.id}">Đóng</button>
    </div>
  `;

  stack.prepend(card);

  const cards = stack.querySelectorAll('.order-notify-card');
  if (cards.length > 5) {
    for (let i = 5; i < cards.length; i += 1) {
      cards[i].remove();
    }
  }
  syncOrderNotifyClearBar();
}

async function openOrderById(orderId) {
  const id = Number(orderId);
  if (!id) return;
  state.newOrderIds.delete(id);

  let ord = state.orders.find((o) => o.id === id);
  if (!ord) {
    try {
      const res = await apiFetch(`/api/admin/orders/${id}`);
      ord = res.order;
    } catch (err) {
      if (err.status === 401) showLoginView();
      else showToast(err.message, 'error');
      return;
    }
  }

  const searchInput = document.getElementById('adminOrderSearch');
  const needsReset =
    (state.orderStatusFilter !== 'all' && ord && state.orderStatusFilter !== ord.status) ||
    Boolean(searchInput && searchInput.value.trim());

  if (needsReset) {
    state.orderStatusFilter = 'all';
    if (searchInput) searchInput.value = '';
    document.querySelectorAll('#orderStatusTabs .filter-pill').forEach((el) => {
      el.classList.toggle('is-active', el.getAttribute('data-order-status') === 'all');
    });
  }

  switchTab('orders', { skipLoad: true });
  await loadOrders();
  const fresh = state.orders.find((o) => o.id === id) || ord;
  if (fresh) {
    openOrderEditModal(fresh);
  }
}

async function pollOrderNotifications({ isInitial = false } = {}) {
  if (!state.admin || state.pollInFlight) return;
  state.pollInFlight = true;
  try {
    const url =
      isInitial || state.lastSeenOrderId === null
        ? '/api/admin/orders/notifications'
        : `/api/admin/orders/notifications?since_id=${state.lastSeenOrderId}`;
    const res = await apiFetch(url);
    const serverLatest = Number(res.latest_id || 0);

    if (res.status_counts) {
      updateStatusPillCounts(res.status_counts);
    }
    updatePendingOrdersBadge(res.pending_count ?? res.status_counts?.pending ?? 0);

    if (isInitial || state.lastSeenOrderId === null) {
      state.lastSeenOrderId = serverLatest;
      return;
    }

    state.lastSeenOrderId = Math.max(state.lastSeenOrderId, serverLatest);
    const incoming = Array.isArray(res.new_orders) ? res.new_orders : [];
    const unseen = incoming.filter((o) => !state.notifiedOrderIds.has(o.id));
    if (!unseen.length) return;

    unseen.forEach((o) => {
      state.notifiedOrderIds.add(o.id);
      state.newOrderIds.add(o.id);
    });

    playNewOrderChime();
    [...unseen].reverse().forEach((o) => {
      pushOrderNotificationCard(o);
      showBrowserOrderNotification(o);
    });

    if (state.activeTab === 'orders') {
      await loadOrders();
    } else if (state.activeTab === 'stats') {
      await loadStats();
    }
  } catch (err) {
    if (err.status === 401) {
      showLoginView();
    }
  } finally {
    state.pollInFlight = false;
  }
}

function stopOrderPolling() {
  if (state.orderPollTimer) {
    clearInterval(state.orderPollTimer);
    state.orderPollTimer = null;
  }
}

function startOrderPolling() {
  stopOrderPolling();
  pollOrderNotifications({ isInitial: state.lastSeenOrderId === null });
  state.orderPollTimer = setInterval(() => {
    pollOrderNotifications({ isInitial: false });
  }, 10000);
}

/* ==================== BOOTSTRAP & EVENTS ==================== */

async function loadCategories() {
  const res = await apiFetch('/api/categories');
  state.categories = res.categories || [];
  const filterSelect = document.getElementById('adminProductCategory');
  const formSelect = document.getElementById('prodCategory');

  filterSelect.innerHTML =
    '<option value="all">Tất cả danh mục</option>' +
    state.categories
      .map((c) => `<option value="${escapeHtml(c.slug)}">${escapeHtml(c.icon)} ${escapeHtml(c.name)}</option>`)
      .join('');

  formSelect.innerHTML = state.categories
    .map((c) => `<option value="${c.id}">${escapeHtml(c.icon)} ${escapeHtml(c.name)}</option>`)
    .join('');
}

function bindAdminEvents() {
  // Unlock Web Audio on first user interaction
  document.addEventListener('pointerdown', unlockAudioContext, { once: true, passive: true });
  document.addEventListener('keydown', unlockAudioContext, { once: true, passive: true });

  // Notification alert toggle & top-right card stack actions
  document.getElementById('toggleOrderAlertBtn')?.addEventListener('click', handleOrderAlertToggle);
  document.getElementById('orderNotifyStack')?.addEventListener('click', (e) => {
    if (e.target.closest('#clearAllOrderNotifyBtn')) {
      clearAllOrderNotifications();
      return;
    }
    const viewBtn = e.target.closest('[data-notify-view]');
    if (viewBtn) {
      const id = Number(viewBtn.getAttribute('data-notify-view'));
      dismissOrderNotification(id);
      openOrderById(id);
      return;
    }
    const closeBtn = e.target.closest('[data-notify-close]');
    if (closeBtn) {
      const id = Number(closeBtn.getAttribute('data-notify-close'));
      dismissOrderNotification(id);
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && state.admin && state.lastSeenOrderId !== null) {
      pollOrderNotifications({ isInitial: false });
    }
  });

  // Login form
  document.getElementById('loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errBox = document.getElementById('loginErrorBox');
    const btn = document.getElementById('loginSubmitBtn');
    errBox.style.display = 'none';
    btn.disabled = true;
    btn.textContent = 'Đang xác thực...';

    try {
      const res = await apiFetch('/api/admin/login', {
        method: 'POST',
        body: {
          username: document.getElementById('loginUsername').value.trim(),
          password: document.getElementById('loginPassword').value
        }
      });
      document.getElementById('loginForm').reset();
      showAppView(res.admin);
      if (res.storage) renderStorageStatus(res.storage);
      await loadCategories();
      switchTab('stats');
      updateOrderAlertToggleUi();
      startOrderPolling();
      showToast('Đăng nhập quản trị thành công!', 'success');
    } catch (err) {
      errBox.textContent = err.message;
      errBox.style.display = 'block';
    } finally {
      btn.disabled = false;
      btn.textContent = 'Đăng nhập quản trị';
    }
  });

  // Logout
  document.getElementById('logoutBtn').addEventListener('click', async () => {
    await apiFetch('/api/admin/logout', { method: 'POST' }).catch(() => {});
    state.admin = null;
    state.lastSeenOrderId = null;
    state.notifiedOrderIds.clear();
    state.newOrderIds.clear();
    clearAllOrderNotifications();
    updatePendingOrdersBadge(0);
    showLoginView();
    showToast('Đã đăng xuất khỏi hệ thống.', 'info');
  });

  // Sidebar & mobile bottom bar navigation
  document.querySelectorAll('.sidebar-btn[data-tab], .admin-bottom-btn[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.getAttribute('data-tab')));
  });
  document.getElementById('openSidebarBtn').addEventListener('click', openMobileSidebar);
  document.getElementById('sidebarBackdrop').addEventListener('click', closeMobileSidebar);

  // Stats controls
  document.getElementById('statsDaysSelect').addEventListener('change', (e) => {
    state.statsDays = Number(e.target.value) || 30;
    loadStats();
  });
  document.getElementById('refreshStatsBtn').addEventListener('click', loadStats);

  // Products filters & form
  let prodDebounce;
  document.getElementById('adminProductSearch').addEventListener('input', () => {
    clearTimeout(prodDebounce);
    prodDebounce = setTimeout(loadProducts, 220);
  });
  document.getElementById('adminProductCategory').addEventListener('change', loadProducts);
  document.getElementById('adminProductStockFilter').addEventListener('change', loadProducts);
  document.getElementById('openAddProductBtn').addEventListener('click', () => openProductFormModal(null));
  document.getElementById('closeProductFormBtn').addEventListener('click', closeProductFormModal);
  document.getElementById('cancelProductFormBtn').addEventListener('click', closeProductFormModal);
  document.getElementById('productFormBackdrop').addEventListener('click', (e) => {
    if (e.target.id === 'productFormBackdrop') closeProductFormModal();
  });
  document.getElementById('productImageFile').addEventListener('change', (e) => {
    if (e.target.files?.[0]) handleImageUpload(e.target.files[0]);
  });
  document.getElementById('prodImageUrl').addEventListener('input', (e) => {
    const val = e.target.value.trim();
    if (val) {
      document.getElementById('prodImagePreview').src = val;
      renderAdminVariantsEditor();
    }
  });
  document.getElementById('productGalleryFiles')?.addEventListener('change', (e) => {
    if (e.target.files?.length) handleGalleryFilesUpload(e.target.files);
    e.target.value = '';
  });
  document.getElementById('addGalleryUrlBtn')?.addEventListener('click', () => {
    const input = document.getElementById('prodGalleryUrlInput');
    if (!input) return;
    if (addGalleryUrl(input.value)) {
      input.value = '';
    }
  });
  document.getElementById('prodGalleryUrlInput')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      document.getElementById('addGalleryUrlBtn')?.click();
    }
  });
  document.getElementById('prodGalleryList')?.addEventListener('click', (e) => {
    const moveBtn = e.target.closest('[data-gallery-move]');
    if (moveBtn) {
      const idx = Number(moveBtn.getAttribute('data-gallery-move'));
      const dir = Number(moveBtn.getAttribute('data-dir'));
      const target = idx + dir;
      if (target >= 0 && target < state.formGallery.length) {
        const tmp = state.formGallery[idx];
        state.formGallery[idx] = state.formGallery[target];
        state.formGallery[target] = tmp;
        renderAdminGalleryEditor();
        renderAdminVariantsEditor();
      }
      return;
    }
    const mainBtn = e.target.closest('[data-gallery-main]');
    if (mainBtn) {
      const idx = Number(mainBtn.getAttribute('data-gallery-main'));
      const chosenUrl = state.formGallery[idx];
      if (!chosenUrl) return;
      const oldMain = document.getElementById('prodImageUrl').value.trim();
      state.formGallery.splice(idx, 1);
      if (oldMain && oldMain !== chosenUrl && !state.formGallery.includes(oldMain)) {
        state.formGallery.splice(idx, 0, oldMain);
      }
      document.getElementById('prodImageUrl').value = chosenUrl;
      document.getElementById('prodImagePreview').src = chosenUrl;
      renderAdminGalleryEditor();
      renderAdminVariantsEditor();
      return;
    }
    const delBtn = e.target.closest('[data-gallery-del]');
    if (delBtn) {
      const idx = Number(delBtn.getAttribute('data-gallery-del'));
      state.formGallery.splice(idx, 1);
      renderAdminGalleryEditor();
      renderAdminVariantsEditor();
    }
  });

  document.getElementById('addColorGroupBtn')?.addEventListener('click', () => {
    addVariantPreset('Màu sắc', ['Đen', 'Trắng']);
  });
  document.getElementById('addVersionGroupBtn')?.addEventListener('click', () => {
    addVariantPreset('Phiên bản', ['Tiêu chuẩn', 'Bản Pro']);
  });
  document.getElementById('addCustomGroupBtn')?.addEventListener('click', () => {
    addVariantPreset('Phân loại', ['Mẫu A']);
  });

  const variantsBuilder = document.getElementById('prodVariantsBuilder');
  if (variantsBuilder) {
    variantsBuilder.addEventListener('click', (e) => {
      const moveGrpBtn = e.target.closest('[data-vg-move][data-dir]');
      if (moveGrpBtn) {
        const gIdx = Number(moveGrpBtn.getAttribute('data-vg-move'));
        const dir = Number(moveGrpBtn.getAttribute('data-dir'));
        const target = gIdx + dir;
        if (target >= 0 && target < state.formVariantGroups.length) {
          const [grp] = state.formVariantGroups.splice(gIdx, 1);
          state.formVariantGroups.splice(target, 0, grp);
          renderAdminVariantsEditor();
        }
        return;
      }
      const moveOptBtn = e.target.closest('[data-vo-move-g][data-vo-move-o][data-dir]');
      if (moveOptBtn) {
        const gIdx = Number(moveOptBtn.getAttribute('data-vo-move-g'));
        const oIdx = Number(moveOptBtn.getAttribute('data-vo-move-o'));
        const dir = Number(moveOptBtn.getAttribute('data-dir'));
        const grp = state.formVariantGroups[gIdx];
        if (!grp || !Array.isArray(grp.options)) return;
        const target = oIdx + dir;
        if (target >= 0 && target < grp.options.length) {
          const [opt] = grp.options.splice(oIdx, 1);
          grp.options.splice(target, 0, opt);
          renderAdminVariantsEditor();
        }
        return;
      }
      const addOptBtn = e.target.closest('[data-vg-add-opt]');
      if (addOptBtn) {
        const gIdx = Number(addOptBtn.getAttribute('data-vg-add-opt'));
        const grp = state.formVariantGroups[gIdx];
        if (!grp) return;
        if ((grp.options || []).length >= 20) {
          showToast('Tối đa 20 lựa chọn trong một nhóm.', 'error');
          return;
        }
        grp.options.push({ label: '', price: 0, image_url: '' });
        renderAdminVariantsEditor();
        return;
      }
      const delGrpBtn = e.target.closest('[data-vg-del]');
      if (delGrpBtn) {
        const gIdx = Number(delGrpBtn.getAttribute('data-vg-del'));
        state.formVariantGroups.splice(gIdx, 1);
        renderAdminVariantsEditor();
        return;
      }
      const delOptBtn = e.target.closest('[data-vo-del-g][data-vo-del-o]');
      if (delOptBtn) {
        const gIdx = Number(delOptBtn.getAttribute('data-vo-del-g'));
        const oIdx = Number(delOptBtn.getAttribute('data-vo-del-o'));
        const grp = state.formVariantGroups[gIdx];
        if (!grp) return;
        grp.options.splice(oIdx, 1);
        renderAdminVariantsEditor();
      }
    });

    variantsBuilder.addEventListener('input', (e) => {
      const nameInput = e.target.closest('[data-vg-name]');
      if (nameInput) {
        const gIdx = Number(nameInput.getAttribute('data-vg-name'));
        if (state.formVariantGroups[gIdx]) {
          state.formVariantGroups[gIdx].name = nameInput.value;
        }
        return;
      }
      const optInput = e.target.closest('[data-vg-idx][data-vo-field][data-vo-idx]');
      if (optInput) {
        const gIdx = Number(optInput.getAttribute('data-vg-idx'));
        const oIdx = Number(optInput.getAttribute('data-vo-idx'));
        const field = optInput.getAttribute('data-vo-field');
        const opt = state.formVariantGroups[gIdx]?.options?.[oIdx];
        if (!opt) return;
        if (field === 'label') {
          opt.label = optInput.value;
        } else if (field === 'price') {
          opt.price = Math.max(0, Math.round(Number(optInput.value) || 0));
        }
      }
    });

    variantsBuilder.addEventListener('change', (e) => {
      const selImg = e.target.closest('select[data-vg-idx][data-vo-field="image_url"][data-vo-idx]');
      if (selImg) {
        const gIdx = Number(selImg.getAttribute('data-vg-idx'));
        const oIdx = Number(selImg.getAttribute('data-vo-idx'));
        const opt = state.formVariantGroups[gIdx]?.options?.[oIdx];
        if (!opt) return;
        opt.image_url = selImg.value;
        const thumb = selImg.closest('.variant-opt-media')?.querySelector('.variant-opt-thumb');
        if (thumb) {
          thumb.src = opt.image_url || getAvailableFormImages()[0] || '/images/logo.jpg';
        }
        return;
      }
      const uploadInput = e.target.closest('input[type="file"][data-vo-upload-g][data-vo-upload-o]');
      if (uploadInput && uploadInput.files?.[0]) {
        const gIdx = Number(uploadInput.getAttribute('data-vo-upload-g'));
        const oIdx = Number(uploadInput.getAttribute('data-vo-upload-o'));
        handleVariantOptionImageUpload(gIdx, oIdx, uploadInput.files[0]);
        uploadInput.value = '';
      }
    });
  }

  document.getElementById('productForm').addEventListener('submit', saveProductForm);

  // Orders filters & modal
  let orderDebounce;
  document.getElementById('adminOrderSearch').addEventListener('input', () => {
    clearTimeout(orderDebounce);
    orderDebounce = setTimeout(loadOrders, 220);
  });
  document.getElementById('refreshOrdersBtn').addEventListener('click', loadOrders);
  document.getElementById('orderStatusTabs').addEventListener('click', (e) => {
    const pill = e.target.closest('[data-order-status]');
    if (!pill) return;
    state.orderStatusFilter = pill.getAttribute('data-order-status');
    document.querySelectorAll('#orderStatusTabs .filter-pill').forEach((el) => {
      el.classList.toggle('is-active', el === pill);
    });
    loadOrders();
  });
  document.getElementById('closeOrderEditBtn').addEventListener('click', closeOrderEditModal);
  document.getElementById('orderEditBackdrop').addEventListener('click', (e) => {
    if (e.target.id === 'orderEditBackdrop') closeOrderEditModal();
  });

  // Confirm modal
  document.getElementById('closeConfirmBtn').addEventListener('click', closeConfirmModal);
  document.getElementById('cancelConfirmBtn').addEventListener('click', closeConfirmModal);
  document.getElementById('confirmModalBackdrop').addEventListener('click', (e) => {
    if (e.target.id === 'confirmModalBackdrop') closeConfirmModal();
  });
  document.getElementById('acceptConfirmBtn').addEventListener('click', async () => {
    const cb = state.confirmCallback;
    closeConfirmModal();
    if (cb) await cb();
  });

  // Delegated table & jump actions
  document.addEventListener('click', (e) => {
    const editProdBtn = e.target.closest('[data-edit-product]');
    if (editProdBtn) {
      const id = Number(editProdBtn.getAttribute('data-edit-product'));
      const prod = state.products.find((p) => p.id === id);
      if (prod) openProductFormModal(prod);
      return;
    }

    const delProdBtn = e.target.closest('[data-delete-product]');
    if (delProdBtn) {
      const id = Number(delProdBtn.getAttribute('data-delete-product'));
      const prod = state.products.find((p) => p.id === id);
      if (!prod) return;
      openConfirmModal(`Bạn có chắc muốn xóa sản phẩm "${prod.name}"? Hành động này không thể hoàn tác.`, async () => {
        try {
          const res = await apiFetch(`/api/admin/products/${id}`, { method: 'DELETE' });
          showToast(res.message || 'Đã xóa sản phẩm!', 'success');
          await loadProducts();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
      return;
    }

    const editOrderBtn = e.target.closest('[data-edit-order]');
    if (editOrderBtn) {
      const id = Number(editOrderBtn.getAttribute('data-edit-order'));
      const ord = state.orders.find((o) => o.id === id);
      if (ord) openOrderEditModal(ord);
      return;
    }

    const delOrderBtn = e.target.closest('[data-delete-order]');
    if (delOrderBtn) {
      const id = Number(delOrderBtn.getAttribute('data-delete-order'));
      const ord = state.orders.find((o) => o.id === id);
      if (!ord) return;
      openConfirmModal(
        `Bạn có chắc muốn xóa đơn hàng ${ord.order_code} của khách ${ord.customer_name}?`,
        async () => {
          try {
            const res = await apiFetch(`/api/admin/orders/${id}`, { method: 'DELETE' });
            state.newOrderIds.delete(id);
            dismissOrderNotification(id);
            showToast(res.message || 'Đã xóa đơn hàng!', 'success');
            await loadOrders();
            if (state.statsData) loadStats();
          } catch (err) {
            showToast(err.message, 'error');
          }
        }
      );
      return;
    }

    const jumpOrder = e.target.closest('[data-jump-order]');
    if (jumpOrder) {
      const id = Number(jumpOrder.getAttribute('data-jump-order'));
      openOrderById(id);
    }
  });

  // Inline quick status change
  document.addEventListener('change', async (e) => {
    const sel = e.target.closest('[data-inline-status-id]');
    if (!sel) return;
    const id = Number(sel.getAttribute('data-inline-status-id'));
    const nextStatus = sel.value;

    state.newOrderIds.delete(id);
    Object.keys(STATUS_META).forEach((st) => sel.classList.remove(`status-select-${st}`));
    sel.classList.add(`status-select-${nextStatus}`);
    const row = sel.closest('tr');
    if (row) {
      Object.keys(STATUS_META).forEach((st) => row.classList.remove(`order-row-${st}`));
      row.classList.add(`order-row-${nextStatus}`);
    }

    try {
      const res = await apiFetch(`/api/admin/orders/${id}`, {
        method: 'PUT',
        body: { status: nextStatus }
      });
      showToast(res.message || 'Đã cập nhật trạng thái đơn hàng!', 'success');
      await loadOrders();
      if (state.statsData) loadStats();
    } catch (err) {
      showToast(err.message, 'error');
      await loadOrders();
    }
  });

  // Change password form
  document.getElementById('changePasswordForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const msgBox = document.getElementById('passwordMsgBox');
    const btn = document.getElementById('savePasswordBtn');
    msgBox.style.display = 'none';

    const currentPassword = document.getElementById('currentPasswordInput').value;
    const newPassword = document.getElementById('newPasswordInput').value;
    const confirmPassword = document.getElementById('confirmPasswordInput').value;

    if (newPassword !== confirmPassword) {
      msgBox.style.color = 'var(--danger)';
      msgBox.textContent = 'Xác nhận mật khẩu mới không khớp.';
      msgBox.style.display = 'block';
      return;
    }

    btn.disabled = true;
    try {
      const res = await apiFetch('/api/admin/password', {
        method: 'PUT',
        body: { currentPassword, newPassword, confirmPassword }
      });
      document.getElementById('changePasswordForm').reset();
      msgBox.style.color = '#047857';
      msgBox.textContent = res.message;
      msgBox.style.display = 'block';
      showToast(res.message, 'success');
    } catch (err) {
      msgBox.style.color = 'var(--danger)';
      msgBox.textContent = err.message;
      msgBox.style.display = 'block';
    } finally {
      btn.disabled = false;
    }
  });
}

async function initAdminPortal() {
  initPwa({
    appTitle: 'NJ Admin',
    appSubtitle: 'Quản lý doanh thu, sản phẩm & đơn COD',
    iconUrl: '/images/icons/admin-192.png'
  });
  bindAdminEvents();
  updateOrderAlertToggleUi();
  try {
    const sess = await apiFetch('/api/admin/session');
    if (sess.authenticated && sess.admin) {
      showAppView(sess.admin);
      if (sess.storage) renderStorageStatus(sess.storage);
      await loadCategories();
      switchTab('stats');
      startOrderPolling();
    } else {
      showLoginView();
    }
  } catch {
    showLoginView();
  }
}

initAdminPortal();

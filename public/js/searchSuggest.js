import { formatVND, escapeHtml } from './utils.js';

export function normalizeSearchText(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/đ/g, 'd')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function rankProductMatches(products, rawQuery, limit = 6) {
  const normQuery = normalizeSearchText(rawQuery);
  if (!normQuery) {
    return { matches: [], totalMatches: 0 };
  }
  const tokens = normQuery.split(' ').filter(Boolean);
  if (!tokens.length) {
    return { matches: [], totalMatches: 0 };
  }

  const scored = [];
  for (const p of products || []) {
    if (!p) continue;
    const normName = normalizeSearchText(p.name);
    const normSku = normalizeSearchText(p.sku);
    const normCat = normalizeSearchText(p.category_name);
    const normShort = normalizeSearchText(p.short_desc);
    const combined = `${normName} ${normSku} ${normCat} ${normShort}`;

    if (!tokens.every((tok) => combined.includes(tok))) {
      continue;
    }

    let score = 0;
    if (normName.startsWith(normQuery)) score += 120;
    else if (normName.includes(normQuery)) score += 80;
    if (normSku && normSku.includes(normQuery)) score += 60;
    if (normCat && normCat.includes(normQuery)) score += 30;
    if (normShort && normShort.includes(normQuery)) score += 15;
    if (p.is_featured) score += 5;

    scored.push({ product: p, score });
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return (Number(b.product.sold_count) || 0) - (Number(a.product.sold_count) || 0);
  });

  return {
    matches: scored.slice(0, limit).map((entry) => entry.product),
    totalMatches: scored.length
  };
}

export function initSearchSuggestions({
  formEl,
  inputEl,
  clearBtnEl,
  dropdownEl,
  getProducts,
  onSelectProduct,
  onSubmitQuery,
  limit = 6
} = {}) {
  if (!formEl || !inputEl || !dropdownEl) {
    return { close: () => {}, refresh: () => {} };
  }

  let currentMatches = [];
  let activeIdx = -1;
  let requestSeq = 0;

  const syncClearBtn = () => {
    if (!clearBtnEl) return;
    clearBtnEl.classList.toggle('is-visible', inputEl.value.length > 0);
  };

  const close = () => {
    dropdownEl.hidden = true;
    dropdownEl.classList.remove('is-open');
    activeIdx = -1;
    inputEl.setAttribute('aria-expanded', 'false');
  };

  const setActiveIndex = (idx) => {
    const items = dropdownEl.querySelectorAll('[data-suggest-idx]');
    if (!items.length) {
      activeIdx = -1;
      return;
    }
    if (idx < -1) activeIdx = items.length - 1;
    else if (idx >= items.length) activeIdx = -1;
    else activeIdx = idx;

    items.forEach((el) => {
      const isAct = Number(el.getAttribute('data-suggest-idx')) === activeIdx;
      el.classList.toggle('is-active', isAct);
      el.setAttribute('aria-selected', isAct ? 'true' : 'false');
      if (isAct && typeof el.scrollIntoView === 'function') {
        el.scrollIntoView({ block: 'nearest' });
      }
    });
  };

  const renderResults = (query, matches, totalMatches) => {
    currentMatches = matches;
    activeIdx = -1;

    if (!matches.length) {
      dropdownEl.innerHTML = `
        <div class="search-suggest-empty">
          Không tìm thấy sản phẩm phù hợp với "<strong>${escapeHtml(query)}</strong>".
        </div>
      `;
    } else {
      const itemsHtml = matches
        .map((p, idx) => {
          const thumb = escapeHtml(p.image_url || '/images/logo.jpg');
          const metaParts = [p.category_name, p.sku ? `SKU: ${p.sku}` : '']
            .filter(Boolean)
            .map((part) => escapeHtml(part))
            .join(' · ');
          const hasOrig = Number(p.original_price) > Number(p.sale_price);
          const hasDisc = Number(p.discount_percent) > 0;
          const outOfStock = Number(p.stock) <= 0;

          return `
            <button type="button" class="search-suggest-item" role="option" aria-selected="false" data-suggest-idx="${idx}" data-product-id="${p.id}">
              <span class="search-suggest-thumb-wrap">
                <img class="search-suggest-thumb" src="${thumb}" alt="" loading="lazy">
              </span>
              <span class="search-suggest-info">
                <span class="search-suggest-name">${escapeHtml(p.name)}</span>
                ${metaParts ? `<span class="search-suggest-sub">${metaParts}</span>` : ''}
                <span class="search-suggest-price-row">
                  <span class="search-suggest-price tabular">${formatVND(p.sale_price)}</span>
                  ${hasOrig ? `<span class="search-suggest-orig tabular">${formatVND(p.original_price)}</span>` : ''}
                  ${
                    outOfStock
                      ? '<span class="search-suggest-stock-out">Hết hàng</span>'
                      : hasDisc
                        ? `<span class="search-suggest-disc tabular">-${p.discount_percent}%</span>`
                        : ''
                  }
                </span>
              </span>
            </button>
          `;
        })
        .join('');

      dropdownEl.innerHTML = `
        <div class="search-suggest-head">Gợi ý sản phẩm (${totalMatches})</div>
        <div class="search-suggest-list">${itemsHtml}</div>
        <button type="button" class="search-suggest-all-btn" data-suggest-all="1">
          Xem tất cả ${totalMatches} sản phẩm cho "${escapeHtml(query)}" →
        </button>
      `;
    }

    dropdownEl.hidden = false;
    dropdownEl.classList.add('is-open');
    inputEl.setAttribute('aria-expanded', 'true');
  };

  const refresh = async () => {
    syncClearBtn();
    const q = inputEl.value.trim();
    if (!q) {
      close();
      return;
    }
    const seq = ++requestSeq;
    let products = [];
    try {
      products = (await getProducts()) || [];
    } catch {
      products = [];
    }
    if (seq !== requestSeq) return;
    if (inputEl.value.trim() !== q) return;
    const { matches, totalMatches } = rankProductMatches(products, q, limit);
    renderResults(q, matches, totalMatches);
  };

  inputEl.setAttribute('aria-autocomplete', 'list');
  inputEl.setAttribute('aria-expanded', 'false');
  syncClearBtn();

  inputEl.addEventListener('input', () => {
    refresh();
  });

  inputEl.addEventListener('focus', () => {
    if (inputEl.value.trim()) {
      refresh();
    }
  });

  inputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      close();
      return;
    }
    if (dropdownEl.hidden || !currentMatches.length) {
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex(activeIdx + 1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex(activeIdx - 1);
    } else if (e.key === 'Enter' && activeIdx >= 0 && currentMatches[activeIdx]) {
      e.preventDefault();
      const chosen = currentMatches[activeIdx];
      close();
      if (onSelectProduct) onSelectProduct(chosen);
    }
  });

  if (clearBtnEl) {
    clearBtnEl.addEventListener('click', () => {
      requestSeq += 1;
      inputEl.value = '';
      syncClearBtn();
      close();
      if (onSubmitQuery) onSubmitQuery('');
      inputEl.focus();
    });
  }

  dropdownEl.addEventListener('click', (e) => {
    const allBtn = e.target.closest('[data-suggest-all]');
    if (allBtn) {
      const q = inputEl.value.trim();
      close();
      if (onSubmitQuery) onSubmitQuery(q);
      return;
    }
    const itemBtn = e.target.closest('[data-suggest-idx]');
    if (!itemBtn) return;
    const idx = Number(itemBtn.getAttribute('data-suggest-idx'));
    const product = currentMatches[idx];
    if (!product) return;
    close();
    if (onSelectProduct) onSelectProduct(product);
  });

  formEl.addEventListener('submit', (e) => {
    if (!onSubmitQuery) return;
    e.preventDefault();
    const q = inputEl.value.trim();
    close();
    onSubmitQuery(q);
  });

  document.addEventListener('click', (e) => {
    if (!formEl.contains(e.target)) {
      close();
    }
  });

  return { close, refresh };
}

export const STATUS_META = {
  pending: { label: 'Chờ xác nhận', dot: '🟡', className: 'badge-pending' },
  confirmed: { label: 'Đã xác nhận', dot: '🔵', className: 'badge-confirmed' },
  shipping: { label: 'Đang giao hàng', dot: '🟣', className: 'badge-shipping' },
  delivered: { label: 'Đã giao thành công', dot: '🟢', className: 'badge-delivered' },
  cancelled: { label: 'Đã hủy', dot: '🔴', className: 'badge-cancelled' }
};

export function formatVND(amount) {
  const num = Math.round(Number(amount) || 0);
  return `${num.toLocaleString('vi-VN')}₫`;
}

export function formatDateTime(isoString) {
  if (!isoString) return '—';
  const normalized = isoString.includes('T') || isoString.endsWith('Z')
    ? isoString
    : `${isoString.replace(' ', 'T')}Z`;
  const date = new Date(normalized);
  if (Number.isNaN(date.getTime())) return String(isoString);
  return date.toLocaleString('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
}

export function formatShortDate(dateStr) {
  if (!dateStr) return '';
  const parts = String(dateStr).split('-');
  if (parts.length !== 3) return dateStr;
  return `${parts[2]}/${parts[1]}`;
}

export function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export async function apiFetch(url, options = {}) {
  const config = {
    credentials: 'same-origin',
    ...options
  };

  if (config.body && !(config.body instanceof FormData) && typeof config.body === 'object') {
    config.headers = {
      'Content-Type': 'application/json',
      ...(config.headers || {})
    };
    config.body = JSON.stringify(config.body);
  }

  const res = await fetch(url, config);
  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await res.json() : null;

  if (!res.ok) {
    if (res.status === 403 && data && data.require_verification && typeof window !== 'undefined') {
      if (typeof window.__njRequestHumanVerify === 'function' && !options._retriedAfterVerify) {
        const verified = await window.__njRequestHumanVerify();
        if (verified) {
          return apiFetch(url, { ...options, _retriedAfterVerify: true });
        }
        const cancelErr = new Error('Vui lòng hoàn tất xác minh bảo mật để tiếp tục.');
        cancelErr.status = 403;
        cancelErr.data = data;
        throw cancelErr;
      }
      const nextUrl = encodeURIComponent(window.location.pathname + window.location.search);
      window.location.replace(`/verify?next=${nextUrl}`);
    }
    const err = new Error((data && data.error) || `Lỗi máy chủ (${res.status})`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

export function showToast(message, type = 'info') {
  let stack = document.getElementById('toastStack');
  if (!stack) {
    stack = document.createElement('div');
    stack.id = 'toastStack';
    stack.className = 'toast-stack';
    document.body.appendChild(stack);
  }

  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  const icon = type === 'success' ? '✓' : type === 'error' ? '!' : '★';
  toast.innerHTML = `<span aria-hidden="true">${icon}</span><span>${escapeHtml(message)}</span>`;
  stack.appendChild(toast);

  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateY(6px)';
    toast.style.transition = 'all 160ms ease';
    setTimeout(() => toast.remove(), 180);
  }, 3200);
}

export async function copyToClipboard(text, label = text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
    } else {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    showToast(`Đã sao chép: ${label}`, 'success');
  } catch {
    showToast(`Mã: ${label}`, 'info');
  }
}

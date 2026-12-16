import { escapeHtml, showToast } from './utils.js';

export function isStandaloneMode() {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    window.navigator.standalone === true
  );
}

export function isInAppBrowser() {
  const ua = window.navigator.userAgent || '';
  return /FBAN|FBAV|FB_IAB|Messenger|Instagram|Zalo|Line\/|TikTok/i.test(ua);
}

function isIosDevice() {
  const ua = window.navigator.userAgent || '';
  return (
    /iPhone|iPad|iPod/i.test(ua) ||
    (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1)
  );
}

function ensureInstallModal(appTitle, appSubtitle, iconUrl) {
  let backdrop = document.getElementById('pwaInstallModalBackdrop');
  if (backdrop) return backdrop;

  backdrop = document.createElement('div');
  backdrop.id = 'pwaInstallModalBackdrop';
  backdrop.className = 'modal-backdrop';
  backdrop.setAttribute('aria-hidden', 'true');

  const ios = isIosDevice();
  const inApp = isInAppBrowser();
  const inAppHtml = inApp
    ? `
      <div style="margin-bottom:12px;padding:10px 12px;border-radius:10px;background:#fffbeb;border:1px solid #f59e0b;color:#92400e;font-size:12.5px;line-height:1.5;">
        <strong>⚠️ Bạn đang mở trong ứng dụng (Messenger / Zalo / Facebook):</strong> Hãy bấm biểu tượng <strong>⋯</strong> ở góc trên và chọn <strong>“Mở bằng trình duyệt”</strong> (Chrome hoặc Safari) để cài App ra màn hình chính và bật chuông thông báo đẩy.
      </div>
    `
    : '';
  const stepsHtml = ios
    ? `
      <ol class="pwa-guide-steps">
        <li>Bấm nút <strong>Chia sẻ (⬆️)</strong> ở thanh công cụ dưới cùng của trình duyệt <strong>Safari</strong>.</li>
        <li>Cuộn xuống và chọn <strong>“Thêm vào MH chính”</strong> (Add to Home Screen).</li>
        <li>Kiểm tra tên <strong>${escapeHtml(appTitle)}</strong> rồi bấm <strong>“Thêm”</strong> ở góc trên phải.</li>
      </ol>
    `
    : `
      <ol class="pwa-guide-steps">
        <li>Trên trình duyệt <strong>Chrome / Edge</strong>, bấm biểu tượng <strong>⋮ (Menu)</strong> ở góc trên phải.</li>
        <li>Chọn <strong>“Cài đặt ứng dụng”</strong> hoặc <strong>“Thêm vào màn hình chính”</strong>.</li>
        <li>Bấm <strong>“Cài đặt”</strong> để đưa biểu tượng <strong>${escapeHtml(appTitle)}</strong> ra màn hình điện thoại.</li>
      </ol>
    `;

  backdrop.innerHTML = `
    <div class="modal-dialog modal-dialog-sm" role="dialog" aria-modal="true" aria-labelledby="pwaInstallModalTitle">
      <div class="modal-header">
        <h2 class="modal-title" id="pwaInstallModalTitle">📲 Cài đặt ${escapeHtml(appTitle)}</h2>
        <button type="button" class="modal-close" id="closePwaInstallBtn" aria-label="Đóng hướng dẫn">✕</button>
      </div>
      <div class="modal-body">
        <div class="pwa-modal-app-row">
          <img src="${escapeHtml(iconUrl)}" alt="${escapeHtml(appTitle)}" class="pwa-modal-icon">
          <div>
            <div style="font-size:16px;font-weight:800;">${escapeHtml(appTitle)}</div>
            <div style="font-size:13px;color:var(--text-on-light-muted);">${escapeHtml(appSubtitle)}</div>
          </div>
        </div>
        ${inAppHtml}
        ${stepsHtml}
        <p style="margin:14px 0 0;font-size:12.5px;color:var(--text-on-light-muted);">
          Sau khi thêm, bạn mở app trực tiếp từ màn hình chính toàn màn hình không cần gõ lại địa chỉ web.
        </p>
      </div>
    </div>
  `;

  document.body.appendChild(backdrop);

  const closeModal = () => {
    backdrop.classList.remove('is-open');
    backdrop.setAttribute('aria-hidden', 'true');
  };
  document.getElementById('closePwaInstallBtn')?.addEventListener('click', closeModal);
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) closeModal();
  });

  return backdrop;
}

export function initPwa({
  appTitle = 'Nhok Jin Shop',
  appSubtitle = 'Ứng dụng mua sắm di động',
  iconUrl = '/images/icons/shop-192.png',
  triggerSelectors = ['[data-pwa-install]']
} = {}) {
  let swRegPromise = null;
  if ('serviceWorker' in navigator) {
    swRegPromise = navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => null);
  }

  const getTriggers = () => {
    const els = [];
    for (const sel of triggerSelectors) {
      document.querySelectorAll(sel).forEach((el) => els.push(el));
    }
    return els;
  };

  const setTriggersVisible = (visible) => {
    getTriggers().forEach((el) => {
      el.style.display = visible ? '' : 'none';
    });
  };

  if (isStandaloneMode()) {
    setTriggersVisible(false);
    return { swRegPromise, isStandalone: true, isInApp: isInAppBrowser() };
  }

  let deferredPrompt = null;
  setTriggersVisible(true);

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e;
    setTriggersVisible(true);
  });

  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    setTriggersVisible(false);
    showToast(`Đã cài đặt ứng dụng ${appTitle} thành công!`, 'success');
  });

  document.addEventListener('click', async (e) => {
    const btn = triggerSelectors.map((sel) => e.target.closest(sel)).find(Boolean);
    if (!btn) return;

    if (deferredPrompt) {
      try {
        deferredPrompt.prompt();
        const choice = await deferredPrompt.userChoice;
        deferredPrompt = null;
        if (choice && choice.outcome === 'accepted') {
          setTriggersVisible(false);
          showToast(`Đang cài đặt ${appTitle}...`, 'success');
          return;
        }
      } catch {
        // fallback to guide modal
      }
    }

    const modal = ensureInstallModal(appTitle, appSubtitle, iconUrl);
    modal.classList.add('is-open');
    modal.setAttribute('aria-hidden', 'false');
  });

  return { swRegPromise, isStandalone: false, isInApp: isInAppBrowser() };
}

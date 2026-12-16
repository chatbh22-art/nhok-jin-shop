'use strict';

const SESSION_KEY = 'nj_chat_session_token';
const NAME_KEY = 'nj_chat_customer_name';
const PHONE_KEY = 'nj_chat_customer_phone';

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatChatTime(isoOrSql) {
  if (!isoOrSql) return '';
  const raw = String(isoOrSql).includes('T')
    ? String(isoOrSql)
    : `${String(isoOrSql).replace(' ', 'T')}Z`;
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
}

function formatMessageHtml(text) {
  let html = escapeHtml(text);
  // Linkify Zalo URLs
  html = html.replace(
    /(https:\/\/zalo\.me\/[a-zA-Z0-9._-]+)/g,
    '<a href="$1" target="_blank" rel="noopener noreferrer" class="nj-chat-link">$1</a>'
  );
  // Linkify internal product links (/san-pham/...)
  html = html.replace(
    /(^|[\s:(])(\/san-pham\/[a-zA-Z0-9._~%-]+)/g,
    '$1<a href="$2" class="nj-chat-link">$2</a>'
  );
  // Linkify owner email
  html = html.replace(
    /\b(tranminhhoang18111993@gmail\.com)\b/g,
    '<a href="mailto:$1" class="nj-chat-link">$1</a>'
  );
  return html.replace(/\n/g, '<br>');
}

let chatAudioCtx = null;
function playReplyTone() {
  try {
    const AudioCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtor) return;
    if (!chatAudioCtx) chatAudioCtx = new AudioCtor();
    if (chatAudioCtx.state !== 'running') return;
    const now = chatAudioCtx.currentTime;
    const osc = chatAudioCtx.createOscillator();
    const gain = chatAudioCtx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(784, now);
    osc.frequency.setValueAtTime(1046.5, now + 0.09);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(0.09, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    osc.connect(gain);
    gain.connect(chatAudioCtx.destination);
    osc.start(now);
    osc.stop(now + 0.24);
  } catch {
    // ignore audio restrictions
  }
}

function unlockChatAudio() {
  try {
    const AudioCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtor) return;
    if (!chatAudioCtx) chatAudioCtx = new AudioCtor();
    if (chatAudioCtx.state === 'suspended') {
      chatAudioCtx.resume().catch(() => {});
    }
  } catch {
    // ignore
  }
}

function initChatWidget() {
  if (document.getElementById('njChatWidgetRoot')) return;

  const root = document.createElement('div');
  root.id = 'njChatWidgetRoot';
  root.className = 'nj-chat-root';
  root.innerHTML = `
    <button type="button" class="nj-chat-launcher" id="njChatLauncherBtn" aria-label="Mở khung chat tư vấn & hỗ trợ">
      <span class="nj-chat-launcher-icon" aria-hidden="true">💬</span>
      <span class="nj-chat-launcher-label">Chat tư vấn</span>
      <span class="nj-chat-unread-badge tabular" id="njChatUnreadBadge" style="display:none;">0</span>
    </button>

    <section class="nj-chat-panel" id="njChatPanel" role="dialog" aria-label="Chat với Chatbot & Chủ shop Nhok Jin" aria-hidden="true">
      <header class="nj-chat-header">
        <div class="nj-chat-brand">
          <img src="/images/logo.jpg" alt="Nhok Jin Shop" class="nj-chat-avatar">
          <div>
            <div class="nj-chat-title">Nhok Jin Shop</div>
            <div class="nj-chat-sub"><span class="nj-chat-online-dot" aria-hidden="true"></span>🤖 Bot AI &amp; Chủ Shop trực tuyến</div>
          </div>
        </div>
        <div class="nj-chat-header-actions">
          <button type="button" class="nj-chat-icon-btn" id="njChatInfoToggleBtn" title="Cập nhật tên / SĐT của bạn" aria-label="Thông tin khách hàng">👤</button>
          <button type="button" class="nj-chat-icon-btn" id="njChatCloseBtn" aria-label="Đóng khung chat">✕</button>
        </div>
      </header>

      <div class="nj-chat-profile-bar" id="njChatProfileBar" style="display:none;">
        <div class="nj-chat-profile-row">
          <input type="text" class="nj-chat-mini-input" id="njChatNameInput" maxlength="60" placeholder="Tên của bạn (tùy chọn)">
          <input type="tel" class="nj-chat-mini-input" id="njChatPhoneInput" maxlength="24" placeholder="SĐT / Zalo (tùy chọn)">
        </div>
        <div class="nj-chat-profile-note">Điền SĐT giúp chủ shop liên hệ nhanh khi cần gửi báo giá hoặc đơn COD.</div>
      </div>

      <div class="nj-chat-messages" id="njChatMessages" aria-live="polite"></div>

      <div class="nj-chat-quick-bar" id="njChatQuickReplies">
        <button type="button" class="nj-chat-quick-chip" data-quick-msg="Shop đang có Flash Sale gì hot?">🔥 Flash Sale</button>
        <button type="button" class="nj-chat-quick-chip" data-quick-msg="Cho mình xin mã giảm giá hôm nay">🎟️ Mã giảm giá</button>
        <button type="button" class="nj-chat-quick-chip" data-quick-msg="Chính sách bảo hành & giao COD thế nào?">🛡️ Bảo hành COD</button>
        <button type="button" class="nj-chat-quick-chip" data-quick-msg="Mình muốn gặp trực tiếp chủ shop tư vấn">💬 Gặp chủ shop</button>
      </div>

      <form class="nj-chat-form" id="njChatForm">
        <input type="text" class="nj-chat-input" id="njChatInput" maxlength="1000" placeholder="Hỏi giá, tồn kho hoặc nhắn chủ shop..." autocomplete="off">
        <button type="submit" class="nj-chat-send-btn" id="njChatSendBtn" aria-label="Gửi tin nhắn">Gửi</button>
      </form>
    </section>
  `;
  document.body.appendChild(root);

  const launcherBtn = document.getElementById('njChatLauncherBtn');
  const panelEl = document.getElementById('njChatPanel');
  const closeBtn = document.getElementById('njChatCloseBtn');
  const infoToggleBtn = document.getElementById('njChatInfoToggleBtn');
  const profileBar = document.getElementById('njChatProfileBar');
  const nameInput = document.getElementById('njChatNameInput');
  const phoneInput = document.getElementById('njChatPhoneInput');
  const messagesEl = document.getElementById('njChatMessages');
  const unreadBadgeEl = document.getElementById('njChatUnreadBadge');
  const formEl = document.getElementById('njChatForm');
  const inputEl = document.getElementById('njChatInput');
  const sendBtn = document.getElementById('njChatSendBtn');
  const quickBar = document.getElementById('njChatQuickReplies');

  let isOpen = false;
  let sessionToken = '';
  let lastMessageId = 0;
  let unreadCount = 0;
  let pollTimer = null;
  let sending = false;
  const renderedIds = new Set();

  try {
    sessionToken = localStorage.getItem(SESSION_KEY) || '';
    if (nameInput) nameInput.value = localStorage.getItem(NAME_KEY) || '';
    if (phoneInput) phoneInput.value = localStorage.getItem(PHONE_KEY) || '';
  } catch {
    sessionToken = '';
  }

  function updateUnreadUi() {
    if (!unreadBadgeEl) return;
    if (unreadCount > 0 && !isOpen) {
      unreadBadgeEl.textContent = unreadCount > 9 ? '9+' : String(unreadCount);
      unreadBadgeEl.style.display = 'inline-flex';
    } else {
      unreadBadgeEl.style.display = 'none';
    }
  }

  function saveProfileLocal() {
    try {
      if (nameInput) localStorage.setItem(NAME_KEY, nameInput.value.trim());
      if (phoneInput) localStorage.setItem(PHONE_KEY, phoneInput.value.trim());
    } catch {
      // ignore storage errors
    }
  }

  function appendMessage(msg) {
    if (!msg || !messagesEl) return;
    if (msg.id && renderedIds.has(msg.id)) return;
    if (msg.id) {
      renderedIds.add(msg.id);
      lastMessageId = Math.max(lastMessageId, Number(msg.id) || 0);
    }

    const senderType = msg.sender_type || 'bot';
    const roleLabel =
      senderType === 'admin'
        ? '👨‍💼 Chủ shop Nhok Jin'
        : senderType === 'bot'
          ? '🤖 Trợ lý tự động'
          : '';
    const timeStr = formatChatTime(msg.created_at);

    const row = document.createElement('div');
    row.className = `nj-chat-msg nj-chat-msg-${senderType}`;
    row.innerHTML = `
      ${roleLabel ? `<div class="nj-chat-msg-sender">${escapeHtml(roleLabel)}</div>` : ''}
      <div class="nj-chat-bubble">${formatMessageHtml(msg.content)}</div>
      ${timeStr ? `<div class="nj-chat-msg-time">${escapeHtml(timeStr)}</div>` : ''}
    `;
    messagesEl.appendChild(row);
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }

  async function ensureSession() {
    const res = await fetch('/api/chat/session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        session_token: sessionToken || undefined,
        customer_name: nameInput ? nameInput.value.trim() : '',
        customer_phone: phoneInput ? phoneInput.value.trim() : '',
        page_url: window.location.pathname
      })
    });
    if (!res.ok) throw new Error('Không thể khởi tạo chat.');
    const data = await res.json();
    if (data.conversation?.session_token) {
      sessionToken = data.conversation.session_token;
      try {
        localStorage.setItem(SESSION_KEY, sessionToken);
      } catch {
        // ignore
      }
    }
    const list = Array.isArray(data.messages) ? data.messages : [];
    list.forEach(appendMessage);
    unreadCount = 0;
    updateUnreadUi();
    return data;
  }

  async function pollMessages({ peek = false } = {}) {
    if (!sessionToken) return;
    try {
      const qs = new URLSearchParams({
        session_token: sessionToken,
        after_id: String(lastMessageId),
        ...(peek ? { peek: '1' } : {})
      });
      const res = await fetch(`/api/chat/messages?${qs.toString()}`);
      if (res.status === 404) {
        sessionToken = '';
        try {
          localStorage.removeItem(SESSION_KEY);
        } catch {
          // ignore
        }
        return;
      }
      if (!res.ok) return;
      const data = await res.json();
      const incoming = Array.isArray(data.messages) ? data.messages : [];
      if (incoming.length) {
        let gotAdminReply = false;
        incoming.forEach((m) => {
          const isNew = m.id && !renderedIds.has(m.id);
          appendMessage(m);
          if (isNew && m.sender_type === 'admin') {
            gotAdminReply = true;
            if (!isOpen) unreadCount += 1;
          }
        });
        if (gotAdminReply) playReplyTone();
      }
      if (!isOpen && typeof data.conversation?.unread_customer === 'number') {
        unreadCount = Math.max(unreadCount, Number(data.conversation.unread_customer) || 0);
      } else if (isOpen) {
        unreadCount = 0;
      }
      updateUnreadUi();
    } catch {
      // ignore transient network errors
    }
  }

  function startPolling() {
    if (pollTimer) clearInterval(pollTimer);
    const intervalMs = isOpen ? 3000 : 15000;
    pollTimer = setInterval(() => {
      if (isOpen || sessionToken) {
        pollMessages({ peek: !isOpen });
      }
    }, intervalMs);
  }

  async function openPanel() {
    unlockChatAudio();
    isOpen = true;
    unreadCount = 0;
    updateUnreadUi();
    panelEl.classList.add('is-open');
    panelEl.setAttribute('aria-hidden', 'false');
    launcherBtn.classList.add('is-hidden');
    startPolling();

    try {
      await ensureSession();
    } catch {
      // render local welcome hint if offline
    }
    setTimeout(() => {
      inputEl?.focus();
    }, 120);
  }

  function closePanel() {
    isOpen = false;
    panelEl.classList.remove('is-open');
    panelEl.setAttribute('aria-hidden', 'true');
    launcherBtn.classList.remove('is-hidden');
    startPolling();
  }

  async function sendCustomerText(rawText) {
    const content = String(rawText || '').trim();
    if (!content || sending) return;
    unlockChatAudio();
    saveProfileLocal();

    sending = true;
    if (sendBtn) sendBtn.disabled = true;
    try {
      const res = await fetch('/api/chat/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          session_token: sessionToken || undefined,
          content,
          customer_name: nameInput ? nameInput.value.trim() : '',
          customer_phone: phoneInput ? phoneInput.value.trim() : '',
          page_url: window.location.pathname
        })
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || 'Không gửi được tin nhắn.');
      }
      if (data.conversation?.session_token) {
        sessionToken = data.conversation.session_token;
        try {
          localStorage.setItem(SESSION_KEY, sessionToken);
        } catch {
          // ignore
        }
      }
      if (data.customer_message) appendMessage(data.customer_message);
      if (data.bot_message) appendMessage(data.bot_message);
      if (inputEl) inputEl.value = '';
    } catch (err) {
      appendMessage({
        id: 0,
        sender_type: 'bot',
        content: err.message || 'Kết nối tạm gián đoạn, bạn vui lòng thử lại hoặc nhắn Zalo 0708776481.'
      });
    } finally {
      sending = false;
      if (sendBtn) sendBtn.disabled = false;
      inputEl?.focus();
    }
  }

  launcherBtn?.addEventListener('click', openPanel);
  closeBtn?.addEventListener('click', closePanel);
  infoToggleBtn?.addEventListener('click', () => {
    if (!profileBar) return;
    const shown = profileBar.style.display !== 'none';
    profileBar.style.display = shown ? 'none' : 'block';
  });
  nameInput?.addEventListener('change', saveProfileLocal);
  phoneInput?.addEventListener('change', saveProfileLocal);

  quickBar?.addEventListener('click', (e) => {
    const chip = e.target.closest('[data-quick-msg]');
    if (!chip) return;
    sendCustomerText(chip.getAttribute('data-quick-msg'));
  });

  formEl?.addEventListener('submit', (e) => {
    e.preventDefault();
    sendCustomerText(inputEl ? inputEl.value : '');
  });

  if (sessionToken) {
    pollMessages({ peek: true });
    startPolling();
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initChatWidget);
} else {
  initChatWidget();
}

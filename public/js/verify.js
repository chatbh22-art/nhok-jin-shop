let currentChallenge = null;
let mathMode = false;
let isSubmitting = false;
let dragging = false;
let dragTrace = [];
let currentPct = 0;

function getNextTarget() {
  const params = new URLSearchParams(window.location.search);
  const raw = params.get('next') || '/';
  if (!raw.startsWith('/') || raw.startsWith('//')) return '/';
  return raw;
}

function setStatus(message, type = 'error') {
  const box = document.getElementById('verifyStatusBox');
  if (!message) {
    box.style.display = 'none';
    return;
  }
  box.textContent = message;
  box.className = `verify-status ${type === 'success' ? 'is-success' : 'is-error'}`;
  box.style.display = 'block';
}

function updateSliderVisual(pct) {
  const track = document.getElementById('sliderTrack');
  const handle = document.getElementById('sliderHandle');
  const fill = document.getElementById('sliderFill');
  const maxLeft = Math.max(1, track.clientWidth - handle.offsetWidth - 6);
  const clamped = Math.max(0, Math.min(100, pct));
  const pxLeft = 3 + (clamped / 100) * maxLeft;

  handle.style.left = `${pxLeft}px`;
  handle.setAttribute('aria-valuenow', String(Math.round(clamped)));
  fill.style.width = `${pxLeft + handle.offsetWidth / 2}px`;
}

function positionTargetZone(targetPct) {
  const track = document.getElementById('sliderTrack');
  const handle = document.getElementById('sliderHandle');
  const zone = document.getElementById('sliderTargetZone');
  const maxLeft = Math.max(1, track.clientWidth - handle.offsetWidth - 6);
  const centerPx = 3 + (targetPct / 100) * maxLeft + handle.offsetWidth / 2;
  zone.style.left = `${centerPx}px`;
}

function resetSliderPosition() {
  currentPct = 0;
  dragTrace = [];
  const handle = document.getElementById('sliderHandle');
  handle.classList.remove('is-dragging', 'is-verified');
  handle.textContent = '→';
  document.getElementById('sliderHintText').style.opacity = '1';
  updateSliderVisual(0);
}

async function fetchChallenge() {
  setStatus('');
  resetSliderPosition();
  try {
    const res = await fetch('/api/bot-guard/challenge', {
      cache: 'no-store',
      credentials: 'same-origin'
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Không thể tải thử thách xác minh.');
    currentChallenge = data;
    positionTargetZone(data.targetPercent);
    document.getElementById('mathSvgHolder').innerHTML = data.mathSvg || '';
    document.getElementById('mathAnswerInput').value = '';
  } catch (err) {
    setStatus(err.message, 'error');
  }
}

async function submitVerification(payload) {
  if (isSubmitting || !currentChallenge) return;
  isSubmitting = true;
  setStatus('');

  try {
    const res = await fetch('/api/bot-guard/verify', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        challengeId: currentChallenge.challengeId,
        website: document.getElementById('hpWebsite').value,
        next: getNextTarget(),
        ...payload
      })
    });
    const data = await res.json();
    if (!res.ok) {
      setStatus(data.error || 'Xác minh chưa thành công, vui lòng thử lại.', 'error');
      await fetchChallenge();
      return;
    }

    const handle = document.getElementById('sliderHandle');
    handle.classList.add('is-verified');
    handle.textContent = '✓';
    setStatus('Xác minh thành công! Đang chuyển vào Nhok Jin Shop...', 'success');

    setTimeout(() => {
      window.location.replace(data.redirect || '/');
    }, 450);
  } catch {
    setStatus('Lỗi kết nối máy chủ. Vui lòng thử lại.', 'error');
    await fetchChallenge();
  } finally {
    isSubmitting = false;
  }
}

function bindSliderEvents() {
  const track = document.getElementById('sliderTrack');
  const handle = document.getElementById('sliderHandle');

  const computePctFromClientX = (clientX) => {
    const rect = track.getBoundingClientRect();
    const usable = Math.max(1, rect.width - handle.offsetWidth - 6);
    const rel = clientX - rect.left - handle.offsetWidth / 2 - 3;
    return Math.max(0, Math.min(100, (rel / usable) * 100));
  };

  handle.addEventListener('pointerdown', (e) => {
    if (isSubmitting || !currentChallenge) return;
    dragging = true;
    dragTrace = [0];
    handle.classList.add('is-dragging');
    handle.setPointerCapture(e.pointerId);
    document.getElementById('sliderHintText').style.opacity = '0.35';
    currentPct = computePctFromClientX(e.clientX);
    dragTrace.push(Math.round(currentPct));
    updateSliderVisual(currentPct);
  });

  handle.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    currentPct = computePctFromClientX(e.clientX);
    dragTrace.push(Math.round(currentPct));
    updateSliderVisual(currentPct);
  });

  const finishDrag = async () => {
    if (!dragging) return;
    dragging = false;
    handle.classList.remove('is-dragging');
    dragTrace.push(Math.round(currentPct));

    if (currentPct < 10) {
      resetSliderPosition();
      return;
    }

    await submitVerification({
      mode: 'slider',
      position: Math.round(currentPct),
      trace: dragTrace.slice(0, 80)
    });
  };

  handle.addEventListener('pointerup', finishDrag);
  handle.addEventListener('pointercancel', () => {
    dragging = false;
    resetSliderPosition();
  });

  window.addEventListener('resize', () => {
    if (currentChallenge) positionTargetZone(currentChallenge.targetPercent);
    updateSliderVisual(currentPct);
  });
}

function bindControls() {
  document.getElementById('refreshSliderBtn').addEventListener('click', fetchChallenge);
  document.getElementById('refreshMathBtn').addEventListener('click', fetchChallenge);

  document.getElementById('toggleModeBtn').addEventListener('click', () => {
    mathMode = !mathMode;
    document.getElementById('sliderModeBox').style.display = mathMode ? 'none' : 'block';
    document.getElementById('mathModeBox').style.display = mathMode ? 'block' : 'none';
    document.getElementById('toggleModeBtn').textContent = mathMode
      ? 'Quay lại kéo thanh trượt'
      : 'Dùng xác minh phép tính';
    setStatus('');
    if (mathMode) {
      document.getElementById('mathAnswerInput').focus();
    }
  });

  document.getElementById('mathVerifyForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const answer = document.getElementById('mathAnswerInput').value.trim();
    if (!answer) {
      setStatus('Vui lòng nhập đáp án phép tính.', 'error');
      return;
    }
    await submitVerification({
      mode: 'math',
      answer: Number(answer)
    });
  });
}

bindSliderEvents();
bindControls();
fetchChallenge();

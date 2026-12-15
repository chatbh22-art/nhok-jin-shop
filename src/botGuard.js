'use strict';

const crypto = require('crypto');
const { parseCookies, COOKIE_NAME: ADMIN_COOKIE_NAME } = require('./auth');

const HUMAN_COOKIE_NAME = 'nj_human_verified';
const HUMAN_MAX_AGE_SECONDS = 43200; // 12 hours
const CHALLENGE_TTL_MS = 180 * 1000; // 3 minutes
const MIN_ELAPSED_MS = 350;
const RATE_WINDOW_MS = 10 * 60 * 1000;
const RATE_MAX_FAILS = 20;

const BOT_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const challenges = new Map();
const failedVerifies = new Map();

function isHttpsRequest(req) {
  if (req.secure) return true;
  const forwardedProto = req.headers['x-forwarded-proto'];
  if (typeof forwardedProto === 'string') {
    return forwardedProto.split(',')[0].trim().toLowerCase() === 'https';
  }
  return false;
}

function sanitizeNextUrl(raw) {
  if (typeof raw !== 'string') return '/';
  const val = raw.trim();
  if (!val.startsWith('/') || val.startsWith('//') || /[\r\n\\]/.test(val)) {
    return '/';
  }
  return val;
}

function signHumanToken(expiresMs) {
  const payload = String(expiresMs);
  const sig = crypto.createHmac('sha256', BOT_SECRET).update(payload).digest('hex');
  return `${payload}.${sig}`;
}

function verifyHumanToken(token) {
  if (!token || typeof token !== 'string') return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [expiresStr, sigHex] = parts;
  if (!/^\d+$/.test(expiresStr) || !/^[0-9a-f]{64}$/i.test(sigHex)) return false;

  const expiresMs = Number(expiresStr);
  if (!Number.isFinite(expiresMs) || Date.now() >= expiresMs) return false;

  const expectedHex = crypto.createHmac('sha256', BOT_SECRET).update(expiresStr).digest('hex');
  try {
    return crypto.timingSafeEqual(Buffer.from(sigHex, 'hex'), Buffer.from(expectedHex, 'hex'));
  } catch {
    return false;
  }
}

function isHumanVerified(req) {
  const cookies = parseCookies(req.headers.cookie);
  return verifyHumanToken(cookies[HUMAN_COOKIE_NAME]);
}

async function hasValidAdminSession(db, req) {
  const cookies = parseCookies(req.headers.cookie);
  const adminToken = cookies[ADMIN_COOKIE_NAME];
  if (!adminToken) return false;
  const row = await db.get(
    "SELECT 1 FROM admin_sessions WHERE token = ? AND expires_at > datetime('now')",
    [adminToken]
  );
  return Boolean(row);
}

function setHumanCookie(req, res) {
  const expiresMs = Date.now() + HUMAN_MAX_AGE_SECONDS * 1000;
  const token = signHumanToken(expiresMs);
  const parts = [
    `${HUMAN_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'HttpOnly',
    'Path=/',
    'SameSite=Lax',
    `Max-Age=${HUMAN_MAX_AGE_SECONDS}`
  ];
  if (isHttpsRequest(req)) {
    parts.push('Secure');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

function getClientKey(req) {
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

function checkRateLimit(req) {
  const key = getClientKey(req);
  const now = Date.now();
  const entry = failedVerifies.get(key);
  if (!entry) return { allowed: true };
  if (now > entry.resetAt) {
    failedVerifies.delete(key);
    return { allowed: true };
  }
  if (entry.count >= RATE_MAX_FAILS) {
    const retryMinutes = Math.max(1, Math.ceil((entry.resetAt - now) / 60000));
    return { allowed: false, retryMinutes };
  }
  return { allowed: true };
}

function recordVerifyFailure(req) {
  const key = getClientKey(req);
  const now = Date.now();
  const entry = failedVerifies.get(key);
  if (!entry || now > entry.resetAt) {
    failedVerifies.set(key, { count: 1, resetAt: now + RATE_WINDOW_MS });
  } else {
    entry.count += 1;
  }
}

function clearVerifyFailures(req) {
  failedVerifies.delete(getClientKey(req));
}

function buildMathSvg(a, b) {
  const tokens = [String(a), '+', String(b), '=', '?'];
  let charsSvg = '';
  tokens.forEach((ch, idx) => {
    const x = 22 + idx * 31 + crypto.randomInt(-2, 3);
    const y = 36 + crypto.randomInt(-3, 4);
    const rot = crypto.randomInt(-11, 12);
    const fill = ch === '?' ? '#D3D3D1' : '#F4F5F8';
    charsSvg += `<text x="${x}" y="${y}" fill="${fill}" font-family="monospace" font-weight="800" font-size="25" transform="rotate(${rot} ${x} ${y})">${ch}</text>`;
  });

  let noise = '';
  for (let i = 0; i < 4; i++) {
    const x1 = crypto.randomInt(0, 50);
    const y1 = crypto.randomInt(6, 50);
    const x2 = crypto.randomInt(130, 180);
    const y2 = crypto.randomInt(6, 50);
    noise += `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="rgba(212,216,223,0.22)" stroke-width="1.3"/>`;
  }
  for (let i = 0; i < 14; i++) {
    const cx = crypto.randomInt(8, 172);
    const cy = crypto.randomInt(6, 50);
    noise += `<circle cx="${cx}" cy="${cy}" r="1.2" fill="rgba(194,194,188,0.35)"/>`;
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" width="180" height="56" viewBox="0 0 180 56" role="img" aria-label="Phép tính xác minh"><rect width="180" height="56" rx="10" fill="#181A1F" stroke="rgba(214,219,226,0.22)"/>${noise}${charsSvg}</svg>`;
}

function pruneExpiredChallenges() {
  const now = Date.now();
  for (const [id, ch] of challenges.entries()) {
    if (now - ch.createdAt > CHALLENGE_TTL_MS) {
      challenges.delete(id);
    }
  }
}

function issueChallenge() {
  pruneExpiredChallenges();
  const challengeId = crypto.randomBytes(16).toString('hex');
  const targetPercent = crypto.randomInt(58, 87);
  const a = crypto.randomInt(3, 10);
  const b = crypto.randomInt(2, 10);
  const createdAt = Date.now();

  challenges.set(challengeId, {
    targetPercent,
    answer: a + b,
    createdAt,
    minElapsedMs: MIN_ELAPSED_MS
  });

  return {
    challengeId,
    targetPercent,
    mathSvg: buildMathSvg(a, b),
    minElapsedMs: MIN_ELAPSED_MS
  };
}

function handleVerify(req, res) {
  const rateCheck = checkRateLimit(req);
  if (!rateCheck.allowed) {
    return res.status(429).json({
      error: `Bạn đã thử sai quá nhiều lần. Vui lòng chờ ${rateCheck.retryMinutes} phút rồi thử lại.`
    });
  }

  const honeypot = req.body?.website;
  if (typeof honeypot === 'string' && honeypot.trim().length > 0) {
    recordVerifyFailure(req);
    return res.status(400).json({ error: 'Phát hiện hành vi bất thường, xác minh thất bại.' });
  }

  const challengeId = String(req.body?.challengeId || '').trim();
  const challenge = challenges.get(challengeId);
  if (challengeId) {
    challenges.delete(challengeId); // Single-use challenge
  }

  if (!challenge || Date.now() - challenge.createdAt > CHALLENGE_TTL_MS) {
    recordVerifyFailure(req);
    return res.status(400).json({ error: 'Phiên xác minh đã hết hạn, vui lòng tải lại thử thách mới.' });
  }

  if (Date.now() - challenge.createdAt < challenge.minElapsedMs) {
    recordVerifyFailure(req);
    return res.status(400).json({ error: 'Thao tác quá nhanh, vui lòng thực hiện xác minh lại.' });
  }

  const mode = String(req.body?.mode || '').trim();
  let passed = false;

  if (mode === 'slider') {
    const pos = Number(req.body?.position);
    const rawTrace = req.body?.trace;
    if (Number.isFinite(pos) && Math.abs(pos - challenge.targetPercent) <= 5 && Array.isArray(rawTrace)) {
      const nums = rawTrace.map(Number).filter(Number.isFinite);
      if (nums.length >= 4) {
        const span = Math.max(...nums) - Math.min(...nums);
        if (span >= 20) {
          passed = true;
        }
      }
    }
    if (!passed) {
      recordVerifyFailure(req);
      return res.status(400).json({
        error: 'Chưa khớp vị trí mục tiêu. Vui lòng kéo thanh trượt vào đúng vùng đánh dấu.'
      });
    }
  } else if (mode === 'math') {
    const rawAnswer = req.body?.answer;
    const ans = rawAnswer === '' || rawAnswer === null || rawAnswer === undefined ? NaN : Number(rawAnswer);
    if (Number.isFinite(ans) && ans === challenge.answer) {
      passed = true;
    } else {
      recordVerifyFailure(req);
      return res.status(400).json({ error: 'Kết quả phép tính chưa chính xác. Vui lòng thử lại.' });
    }
  } else {
    recordVerifyFailure(req);
    return res.status(400).json({ error: 'Phương thức xác minh không hợp lệ.' });
  }

  clearVerifyFailures(req);
  setHumanCookie(req, res);
  return res.json({
    ok: true,
    redirect: sanitizeNextUrl(req.body?.next)
  });
}

function requireHumanPage(db) {
  return async function humanPageGuard(req, res, next) {
    try {
      if (isHumanVerified(req) || (await hasValidAdminSession(db, req))) {
        return next();
      }
      const nextUrl = sanitizeNextUrl(req.originalUrl || '/');
      return res.redirect(302, `/verify?next=${encodeURIComponent(nextUrl)}`);
    } catch (err) {
      return next(err);
    }
  };
}

function requireHumanApi(db) {
  return async function humanApiGuard(req, res, next) {
    try {
      if (isHumanVerified(req) || (await hasValidAdminSession(db, req))) {
        return next();
      }
      return res.status(403).json({
        error: 'Vui lòng xác minh bạn không phải là robot trước khi tiếp tục.',
        require_verification: true,
        verify_url: '/verify'
      });
    } catch (err) {
      return next(err);
    }
  };
}

module.exports = {
  HUMAN_COOKIE_NAME,
  sanitizeNextUrl,
  isHumanVerified,
  issueChallenge,
  handleVerify,
  requireHumanPage,
  requireHumanApi
};

'use strict';

const crypto = require('crypto');

const COOKIE_NAME = 'nj_admin_session';
const SESSION_MAX_AGE_SECONDS = 86400; // 24 hours
const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
const RATE_LIMIT_MAX_ATTEMPTS = 10;

const failedLoginAttempts = new Map();

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

function verifyPassword(password, storedHash) {
  if (!storedHash || typeof storedHash !== 'string') return false;
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, originalHex] = parts;
  if (!salt || !originalHex) return false;
  try {
    const derived = crypto.scryptSync(String(password), salt, 64);
    const original = Buffer.from(originalHex, 'hex');
    if (derived.length !== original.length) return false;
    return crypto.timingSafeEqual(derived, original);
  } catch {
    return false;
  }
}

async function createSession(db, adminId, options = {}) {
  await db.run("DELETE FROM admin_sessions WHERE expires_at <= datetime('now')");
  const token = crypto.randomBytes(32).toString('hex');
  const days = Math.max(1, Math.min(90, Math.floor(Number(options.days) || 1)));
  await db.run(
    `INSERT INTO admin_sessions (token, admin_id, expires_at) VALUES (?, ?, datetime('now', '+${days} days'))`,
    [token, Number(adminId)]
  );
  const row = await db.get('SELECT expires_at FROM admin_sessions WHERE token = ?', [token]);
  return { token, expiresAt: row ? row.expiresAt || row.expires_at : null };
}

function parseCookies(cookieHeader) {
  const cookies = {};
  if (!cookieHeader || typeof cookieHeader !== 'string') return cookies;
  const pairs = cookieHeader.split(';');
  for (const pair of pairs) {
    const idx = pair.indexOf('=');
    if (idx === -1) continue;
    const key = pair.slice(0, idx).trim();
    const rawVal = pair.slice(idx + 1).trim();
    if (!key) continue;
    try {
      cookies[key] = decodeURIComponent(rawVal);
    } catch {
      cookies[key] = rawVal;
    }
  }
  return cookies;
}

function extractAdminToken(req) {
  const authHeader = String(req?.headers?.authorization || '').trim();
  if (/^Bearer\s+/i.test(authHeader)) {
    const bearer = authHeader.replace(/^Bearer\s+/i, '').trim();
    if (bearer) return bearer;
  }
  const cookies = parseCookies(req?.headers?.cookie);
  return cookies[COOKIE_NAME] || '';
}

function isHttpsRequest(req) {
  if (req.secure) return true;
  const forwardedProto = req.headers['x-forwarded-proto'];
  if (typeof forwardedProto === 'string') {
    return forwardedProto.split(',')[0].trim().toLowerCase() === 'https';
  }
  return false;
}

function setSessionCookie(req, res, token, maxAgeSeconds = SESSION_MAX_AGE_SECONDS) {
  const parts = [
    `${COOKIE_NAME}=${encodeURIComponent(token)}`,
    'HttpOnly',
    'Path=/',
    'SameSite=Lax',
    `Max-Age=${Math.max(60, Math.floor(Number(maxAgeSeconds) || SESSION_MAX_AGE_SECONDS))}`
  ];
  if (isHttpsRequest(req)) {
    parts.push('Secure');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(req, res) {
  const parts = [
    `${COOKIE_NAME}=`,
    'HttpOnly',
    'Path=/',
    'SameSite=Lax',
    'Max-Age=0'
  ];
  if (isHttpsRequest(req)) {
    parts.push('Secure');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

function requireAdmin(db) {
  const sessionSql = `
    SELECT s.token, s.admin_id, s.expires_at, a.username, a.full_name
    FROM admin_sessions s
    JOIN admins a ON a.id = s.admin_id
    WHERE s.token = ? AND s.expires_at > datetime('now')
  `;
  const refreshSql = `
    UPDATE admin_sessions
    SET expires_at = CASE WHEN expires_at < datetime('now', '+1 day') THEN datetime('now', '+1 day') ELSE expires_at END
    WHERE token = ?
  `;

  return async function adminAuthMiddleware(req, res, next) {
    try {
      const token = extractAdminToken(req);
      if (!token) {
        return res.status(401).json({ error: 'Vui lòng đăng nhập quản trị viên.' });
      }

      const session = await db.get(sessionSql, [token]);
      if (!session) {
        clearSessionCookie(req, res);
        return res.status(401).json({ error: 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.' });
      }

      await db.run(refreshSql, [token]);
      req.admin = {
        id: session.admin_id,
        username: session.username,
        full_name: session.full_name
      };
      req.sessionToken = token;
      return next();
    } catch (err) {
      return next(err);
    }
  };
}

function getClientKey(req) {
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

function checkLoginRateLimit(req) {
  const key = getClientKey(req);
  const now = Date.now();
  const entry = failedLoginAttempts.get(key);
  if (!entry) return { allowed: true };
  if (now > entry.resetAt) {
    failedLoginAttempts.delete(key);
    return { allowed: true };
  }
  if (entry.count >= RATE_LIMIT_MAX_ATTEMPTS) {
    const retryMinutes = Math.max(1, Math.ceil((entry.resetAt - now) / 60000));
    return { allowed: false, retryMinutes };
  }
  return { allowed: true };
}

function recordFailedLogin(req) {
  const key = getClientKey(req);
  const now = Date.now();
  const entry = failedLoginAttempts.get(key);
  if (!entry || now > entry.resetAt) {
    failedLoginAttempts.set(key, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
  } else {
    entry.count += 1;
  }
}

function clearFailedLogins(req) {
  failedLoginAttempts.delete(getClientKey(req));
}

module.exports = {
  COOKIE_NAME,
  hashPassword,
  verifyPassword,
  createSession,
  parseCookies,
  extractAdminToken,
  setSessionCookie,
  clearSessionCookie,
  requireAdmin,
  checkLoginRateLimit,
  recordFailedLogin,
  clearFailedLogins
};

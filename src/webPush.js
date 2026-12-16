'use strict';

const crypto = require('crypto');

const vapidCache = new WeakMap();

function toBase64Url(buf) {
  return Buffer.from(buf)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function fromBase64Url(str) {
  const clean = String(str || '')
    .trim()
    .replace(/-/g, '+')
    .replace(/_/g, '/');
  if (!clean) return Buffer.alloc(0);
  const pad = clean.length % 4 === 0 ? '' : '='.repeat(4 - (clean.length % 4));
  return Buffer.from(clean + pad, 'base64');
}

function hmacSha256(key, data) {
  return crypto.createHmac('sha256', key).update(data).digest();
}

function hkdfExpand(prk, info, length) {
  const okm = hmacSha256(prk, Buffer.concat([info, Buffer.from([0x01])]));
  return okm.subarray(0, length);
}

function buildVapidResult(jwk) {
  const pubBuf = Buffer.concat([
    Buffer.from([0x04]),
    fromBase64Url(jwk.x),
    fromBase64Url(jwk.y)
  ]);
  const publicKey = toBase64Url(pubBuf);
  const privateKeyObj = crypto.createPrivateKey({ key: jwk, format: 'jwk' });
  const subject = String(
    process.env.VAPID_SUBJECT || 'mailto:tranminhhoang18111993@gmail.com'
  ).trim();
  return { publicKey, privateKeyObj, subject };
}

async function ensureVapidKeys(db) {
  if (vapidCache.has(db)) {
    return vapidCache.get(db);
  }

  const envPub = String(process.env.VAPID_PUBLIC_KEY || '').trim();
  const envPriv = String(process.env.VAPID_PRIVATE_KEY || '').trim();
  if (envPub && envPriv) {
    const pubBuf = fromBase64Url(envPub);
    if (pubBuf.length === 65 && pubBuf[0] === 0x04) {
      const jwk = {
        kty: 'EC',
        crv: 'P-256',
        x: toBase64Url(pubBuf.subarray(1, 33)),
        y: toBase64Url(pubBuf.subarray(33, 65)),
        d: toBase64Url(fromBase64Url(envPriv))
      };
      const result = buildVapidResult(jwk);
      vapidCache.set(db, result);
      return result;
    }
  }

  let row = await db.get('SELECT value FROM app_settings WHERE key = ?', ['vapid_keys_jwk']);
  if (!row || !row.value) {
    const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const jwk = privateKey.export({ format: 'jwk' });
    await db.run(
      'INSERT OR IGNORE INTO app_settings (key, value) VALUES (?, ?)',
      ['vapid_keys_jwk', JSON.stringify(jwk)]
    );
    row = await db.get('SELECT value FROM app_settings WHERE key = ?', ['vapid_keys_jwk']);
  }

  const jwk = JSON.parse(row.value);
  const result = buildVapidResult(jwk);
  vapidCache.set(db, result);
  return result;
}

function createVapidAuthHeader(endpoint, vapid) {
  const aud = new URL(endpoint).origin;
  const exp = Math.floor(Date.now() / 1000) + 12 * 3600;
  const sub = vapid.subject;
  const headerB64 = toBase64Url(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const payloadB64 = toBase64Url(JSON.stringify({ aud, exp, sub }));
  const signingInput = `${headerB64}.${payloadB64}`;
  const sig = crypto.sign('sha256', Buffer.from(signingInput, 'utf8'), {
    key: vapid.privateKeyObj,
    dsaEncoding: 'ieee-p1363'
  });
  return `vapid t=${signingInput}.${toBase64Url(sig)}, k=${vapid.publicKey}`;
}

function encryptPushPayload(payloadString, p256dhB64Url, authB64Url) {
  const uaPublic = fromBase64Url(p256dhB64Url);
  if (uaPublic.length !== 65 || uaPublic[0] !== 0x04) {
    throw new Error('Invalid client p256dh public key');
  }
  const authSecret = fromBase64Url(authB64Url);
  if (authSecret.length !== 16) {
    throw new Error('Invalid client auth secret');
  }

  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey();
  const ecdhSecret = ecdh.computeSecret(uaPublic);

  const salt = crypto.randomBytes(16);
  const prkKey = hmacSha256(authSecret, ecdhSecret);
  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0', 'utf8'), uaPublic, asPublic]);
  const ikm = hkdfExpand(prkKey, keyInfo, 32);

  const prk = hmacSha256(salt, ikm);
  const cek = hkdfExpand(prk, Buffer.from('Content-Encoding: aes128gcm\0', 'utf8'), 16);
  const nonce = hkdfExpand(prk, Buffer.from('Content-Encoding: nonce\0', 'utf8'), 12);

  const plaintext = Buffer.concat([
    Buffer.from(String(payloadString), 'utf8'),
    Buffer.from([0x02])
  ]);
  const cipher = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();

  const rsBuf = Buffer.alloc(4);
  rsBuf.writeUInt32BE(4096, 0);
  const header = Buffer.concat([salt, rsBuf, Buffer.from([asPublic.length]), asPublic]);
  return Buffer.concat([header, encrypted, tag]);
}

function isAllowedPushEndpoint(endpoint) {
  try {
    const url = new URL(String(endpoint || '').trim());
    if (url.protocol === 'https:') return true;
    if (
      url.protocol === 'http:' &&
      process.env.NODE_ENV !== 'production' &&
      (url.hostname === '127.0.0.1' || url.hostname === 'localhost')
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

async function sendPushToAllAdmins(db, payloadObj) {
  const subs = await db.all(
    'SELECT id, endpoint, p256dh, auth FROM push_subscriptions ORDER BY id DESC'
  );
  if (!subs.length) {
    return { sent: 0, failed: 0, removed: 0, total: 0 };
  }

  const vapid = await ensureVapidKeys(db);
  const payloadStr = JSON.stringify(payloadObj || {});

  let sent = 0;
  let failed = 0;
  let removed = 0;

  await Promise.allSettled(
    subs.map(async (sub) => {
      try {
        if (!isAllowedPushEndpoint(sub.endpoint)) {
          await db.run('DELETE FROM push_subscriptions WHERE id = ?', [sub.id]);
          removed += 1;
          return;
        }
        const body = encryptPushPayload(payloadStr, sub.p256dh, sub.auth);
        const authHeader = createVapidAuthHeader(sub.endpoint, vapid);
        const res = await fetch(sub.endpoint, {
          method: 'POST',
          headers: {
            Authorization: authHeader,
            TTL: '86400',
            Urgency: 'high',
            'Content-Type': 'application/octet-stream',
            'Content-Encoding': 'aes128gcm',
            'Content-Length': String(body.length)
          },
          body,
          signal: AbortSignal.timeout(10000)
        });
        if (res.ok) {
          sent += 1;
        } else if (res.status === 404 || res.status === 410) {
          await db.run('DELETE FROM push_subscriptions WHERE id = ?', [sub.id]);
          removed += 1;
        } else {
          failed += 1;
        }
      } catch {
        failed += 1;
      }
    })
  );

  return { sent, failed, removed, total: subs.length };
}

module.exports = {
  ensureVapidKeys,
  createVapidAuthHeader,
  encryptPushPayload,
  sendPushToAllAdmins,
  isAllowedPushEndpoint,
  toBase64Url,
  fromBase64Url
};

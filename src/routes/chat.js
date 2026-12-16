'use strict';

const crypto = require('crypto');
const express = require('express');
const { asyncHandler } = require('../utils/helpers');
const { generateBotReply, getWelcomeMessage } = require('../chatbot');
const { sendPushToAllAdmins } = require('../webPush');

function sanitizeSessionToken(raw) {
  const token = String(raw || '').trim();
  return /^[a-zA-Z0-9_-]{12,64}$/.test(token) ? token : '';
}

function sanitizeCustomerName(raw, fallback = 'Khách ghé thăm') {
  const cleaned = String(raw || '').trim().slice(0, 60);
  return cleaned || fallback;
}

function sanitizeCustomerPhone(raw) {
  return String(raw || '')
    .trim()
    .replace(/[^\d+\s.-]/g, '')
    .slice(0, 24);
}

function sanitizePageUrl(raw) {
  const cleaned = String(raw || '').trim();
  if (!cleaned.startsWith('/') || cleaned.startsWith('//')) return '/';
  return cleaned.slice(0, 220);
}

function createChatRateLimiter({ windowMs = 60 * 1000, max = 25 } = {}) {
  const buckets = new Map();
  return (req) => {
    const ip = String(req.ip || req.socket?.remoteAddress || 'unknown');
    const now = Date.now();
    if (buckets.size > 500) {
      for (const [k, v] of buckets.entries()) {
        if (now > v.resetAt) buckets.delete(k);
      }
    }
    const existing = buckets.get(ip);
    if (!existing || now > existing.resetAt) {
      buckets.set(ip, { count: 1, resetAt: now + windowMs });
      return true;
    }
    if (existing.count >= max) {
      return false;
    }
    existing.count += 1;
    return true;
  };
}

function createPublicChatRouter(db, options = {}) {
  const router = express.Router();
  const adminPath = options.adminPath || '/nj-portal-quan-tri';
  const allowChatPost = createChatRateLimiter({ windowMs: 60 * 1000, max: 25 });

  router.post(
    '/session',
    asyncHandler(async (req, res) => {
      const requestedToken = sanitizeSessionToken(req.body?.session_token);
      const hasName = Boolean(String(req.body?.customer_name || '').trim());
      const hasPhone = Boolean(String(req.body?.customer_phone || '').trim());
      const pageUrl = sanitizePageUrl(req.body?.page_url);

      let conv = null;
      if (requestedToken) {
        conv = await db.get('SELECT * FROM chat_conversations WHERE session_token = ?', [
          requestedToken
        ]);
      }

      if (!conv) {
        const newToken = requestedToken || crypto.randomBytes(18).toString('hex');
        const name = sanitizeCustomerName(req.body?.customer_name);
        const phone = sanitizeCustomerPhone(req.body?.customer_phone);
        const welcome = getWelcomeMessage();

        const created = await db.run(
          `
          INSERT INTO chat_conversations (
            session_token, customer_name, customer_phone, page_url,
            bot_enabled, unread_admin, unread_customer, last_message, last_sender
          ) VALUES (?, ?, ?, ?, 1, 0, 0, ?, 'bot')
        `,
          [newToken, name, phone, pageUrl, welcome.slice(0, 140)]
        );
        const convId = Number(created.lastInsertRowid);
        await db.run(
          `
          INSERT INTO chat_messages (conversation_id, sender_type, sender_name, content)
          VALUES (?, 'bot', 'Trợ lý AI Nhok Jin', ?)
        `,
          [convId, welcome]
        );
        conv = await db.get('SELECT * FROM chat_conversations WHERE id = ?', [convId]);
      } else {
        const nextName = hasName
          ? sanitizeCustomerName(req.body?.customer_name, conv.customer_name)
          : conv.customer_name;
        const nextPhone = hasPhone
          ? sanitizeCustomerPhone(req.body?.customer_phone)
          : conv.customer_phone;
        const nextPage = req.body?.page_url ? pageUrl : conv.page_url;
        if (
          nextName !== conv.customer_name ||
          nextPhone !== conv.customer_phone ||
          nextPage !== conv.page_url
        ) {
          await db.run(
            'UPDATE chat_conversations SET customer_name = ?, customer_phone = ?, page_url = ? WHERE id = ?',
            [nextName, nextPhone, nextPage, conv.id]
          );
          conv = await db.get('SELECT * FROM chat_conversations WHERE id = ?', [conv.id]);
        }
      }

      const messages = await db.all(
        'SELECT * FROM chat_messages WHERE conversation_id = ? ORDER BY id ASC LIMIT 100',
        [conv.id]
      );
      return res.json({ conversation: conv, messages });
    })
  );

  router.get(
    '/messages',
    asyncHandler(async (req, res) => {
      const token = sanitizeSessionToken(req.query.session_token);
      if (!token) {
        return res.status(400).json({ error: 'Thiếu session_token hợp lệ.' });
      }
      const conv = await db.get('SELECT * FROM chat_conversations WHERE session_token = ?', [
        token
      ]);
      if (!conv) {
        return res.status(404).json({ error: 'Không tìm thấy phiên trò chuyện.' });
      }
      if (req.query.peek !== '1' && Number(conv.unread_customer) > 0) {
        await db.run('UPDATE chat_conversations SET unread_customer = 0 WHERE id = ?', [conv.id]);
        conv.unread_customer = 0;
      }
      const afterId = Math.max(0, Math.floor(Number(req.query.after_id) || 0));
      const messages = await db.all(
        'SELECT * FROM chat_messages WHERE conversation_id = ? AND id > ? ORDER BY id ASC LIMIT 100',
        [conv.id, afterId]
      );
      return res.json({ conversation: conv, messages });
    })
  );

  router.post(
    '/messages',
    asyncHandler(async (req, res) => {
      if (!allowChatPost(req)) {
        return res
          .status(429)
          .json({ error: 'Bạn đang gửi tin quá nhanh. Vui lòng chờ vài giây rồi thử lại.' });
      }

      const content = String(req.body?.content || '').trim();
      if (!content || content.length > 1000) {
        return res
          .status(400)
          .json({ error: 'Vui lòng nhập nội dung tin nhắn (tối đa 1000 ký tự).' });
      }

      let token = sanitizeSessionToken(req.body?.session_token);
      let conv = token
        ? await db.get('SELECT * FROM chat_conversations WHERE session_token = ?', [token])
        : null;

      const reqName = String(req.body?.customer_name || '').trim();
      const reqPhone = String(req.body?.customer_phone || '').trim();
      const nextPage = req.body?.page_url ? sanitizePageUrl(req.body.page_url) : '';

      if (!conv) {
        token = token || crypto.randomBytes(18).toString('hex');
        const created = await db.run(
          `
          INSERT INTO chat_conversations (
            session_token, customer_name, customer_phone, page_url,
            bot_enabled, unread_admin, unread_customer, last_message, last_sender
          ) VALUES (?, ?, ?, ?, 1, 0, 0, '', 'customer')
        `,
          [
            token,
            sanitizeCustomerName(reqName),
            sanitizeCustomerPhone(reqPhone),
            nextPage || '/'
          ]
        );
        conv = await db.get('SELECT * FROM chat_conversations WHERE id = ?', [
          Number(created.lastInsertRowid)
        ]);
      } else {
        const updatedName = reqName
          ? sanitizeCustomerName(reqName, conv.customer_name)
          : conv.customer_name;
        const updatedPhone = reqPhone ? sanitizeCustomerPhone(reqPhone) : conv.customer_phone;
        const updatedPage = nextPage || conv.page_url;
        if (
          updatedName !== conv.customer_name ||
          updatedPhone !== conv.customer_phone ||
          updatedPage !== conv.page_url
        ) {
          await db.run(
            'UPDATE chat_conversations SET customer_name = ?, customer_phone = ?, page_url = ? WHERE id = ?',
            [updatedName, updatedPhone, updatedPage, conv.id]
          );
          conv.customer_name = updatedName;
          conv.customer_phone = updatedPhone;
          conv.page_url = updatedPage;
        }
      }

      const insCustomer = await db.run(
        `
        INSERT INTO chat_messages (conversation_id, sender_type, sender_name, content)
        VALUES (?, 'customer', ?, ?)
      `,
        [conv.id, conv.customer_name, content]
      );
      const customerMessage = await db.get('SELECT * FROM chat_messages WHERE id = ?', [
        Number(insCustomer.lastInsertRowid)
      ]);

      await db.run(
        `
        UPDATE chat_conversations
        SET unread_admin = unread_admin + 1,
            unread_customer = 0,
            last_message = ?,
            last_sender = 'customer',
            last_message_at = datetime('now')
        WHERE id = ?
      `,
        [content.slice(0, 140), conv.id]
      );

      let botMessage = null;
      if (Number(conv.bot_enabled) === 1) {
        const replyText = await generateBotReply(db, content, { page_url: conv.page_url });
        const insBot = await db.run(
          `
          INSERT INTO chat_messages (conversation_id, sender_type, sender_name, content)
          VALUES (?, 'bot', 'Trợ lý AI Nhok Jin', ?)
        `,
          [conv.id, replyText]
        );
        botMessage = await db.get('SELECT * FROM chat_messages WHERE id = ?', [
          Number(insBot.lastInsertRowid)
        ]);
      }

      const freshConv = await db.get('SELECT * FROM chat_conversations WHERE id = ?', [conv.id]);

      const senderLabel = freshConv.customer_phone
        ? `${freshConv.customer_name} (${freshConv.customer_phone})`
        : freshConv.customer_name;
      sendPushToAllAdmins(db, {
        kind: 'chat',
        convId: freshConv.id,
        title: `💬 Tin nhắn mới từ ${senderLabel}`,
        body: content.slice(0, 140),
        url: `${adminPath}?tab=chat&conv_id=${freshConv.id}`,
        tag: `nj-chat-${freshConv.id}`
      }).catch(() => {});

      return res.status(201).json({
        conversation: freshConv,
        customer_message: customerMessage,
        bot_message: botMessage
      });
    })
  );

  return router;
}

function createAdminChatRouter(db) {
  const router = express.Router();

  router.get(
    '/conversations',
    asyncHandler(async (req, res) => {
      const search = String(req.query.search || '').trim();
      let rows;
      if (search) {
        const pattern = `%${search}%`;
        rows = await db.all(
          `
          SELECT * FROM chat_conversations
          WHERE customer_name LIKE ? OR customer_phone LIKE ? OR last_message LIKE ?
          ORDER BY unread_admin DESC, last_message_at DESC, id DESC
          LIMIT 100
        `,
          [pattern, pattern, pattern]
        );
      } else {
        rows = await db.all(
          'SELECT * FROM chat_conversations ORDER BY unread_admin DESC, last_message_at DESC, id DESC LIMIT 100'
        );
      }

      const unreadRow = await db.get(
        'SELECT COALESCE(SUM(unread_admin), 0) AS total_unread FROM chat_conversations'
      );
      return res.json({
        conversations: rows,
        total_unread: Number(unreadRow?.total_unread || 0)
      });
    })
  );

  router.get(
    '/conversations/:id/messages',
    asyncHandler(async (req, res) => {
      const convId = Number(req.params.id);
      const conv = await db.get('SELECT * FROM chat_conversations WHERE id = ?', [convId]);
      if (!conv) {
        return res.status(404).json({ error: 'Không tìm thấy cuộc trò chuyện.' });
      }
      if (req.query.mark_read !== '0' && Number(conv.unread_admin) > 0) {
        await db.run('UPDATE chat_conversations SET unread_admin = 0 WHERE id = ?', [convId]);
        conv.unread_admin = 0;
      }
      const afterId = Math.max(0, Math.floor(Number(req.query.after_id) || 0));
      const messages = await db.all(
        'SELECT * FROM chat_messages WHERE conversation_id = ? AND id > ? ORDER BY id ASC LIMIT 200',
        [convId, afterId]
      );
      return res.json({ conversation: conv, messages });
    })
  );

  router.post(
    '/conversations/:id/reply',
    asyncHandler(async (req, res) => {
      const convId = Number(req.params.id);
      const conv = await db.get('SELECT * FROM chat_conversations WHERE id = ?', [convId]);
      if (!conv) {
        return res.status(404).json({ error: 'Không tìm thấy cuộc trò chuyện.' });
      }

      const content = String(req.body?.content || '').trim();
      if (!content || content.length > 1500) {
        return res
          .status(400)
          .json({ error: 'Vui lòng nhập nội dung trả lời khách (tối đa 1500 ký tự).' });
      }

      const senderName = req.admin?.full_name || 'Chủ shop Nhok Jin';
      const ins = await db.run(
        `
        INSERT INTO chat_messages (conversation_id, sender_type, sender_name, content)
        VALUES (?, 'admin', ?, ?)
      `,
        [convId, senderName, content]
      );
      const message = await db.get('SELECT * FROM chat_messages WHERE id = ?', [
        Number(ins.lastInsertRowid)
      ]);

      await db.run(
        `
        UPDATE chat_conversations
        SET unread_admin = 0,
            unread_customer = unread_customer + 1,
            last_message = ?,
            last_sender = 'admin',
            last_message_at = datetime('now')
        WHERE id = ?
      `,
        [content.slice(0, 140), convId]
      );
      const updatedConv = await db.get('SELECT * FROM chat_conversations WHERE id = ?', [convId]);

      return res.status(201).json({
        message,
        conversation: updatedConv
      });
    })
  );

  router.patch(
    '/conversations/:id',
    asyncHandler(async (req, res) => {
      const convId = Number(req.params.id);
      const existing = await db.get('SELECT * FROM chat_conversations WHERE id = ?', [convId]);
      if (!existing) {
        return res.status(404).json({ error: 'Không tìm thấy cuộc trò chuyện.' });
      }

      const nextBotEnabled =
        req.body?.bot_enabled !== undefined
          ? req.body.bot_enabled
            ? 1
            : 0
          : existing.bot_enabled;
      const nextName =
        req.body?.customer_name !== undefined
          ? sanitizeCustomerName(req.body.customer_name, existing.customer_name)
          : existing.customer_name;
      const nextPhone =
        req.body?.customer_phone !== undefined
          ? sanitizeCustomerPhone(req.body.customer_phone)
          : existing.customer_phone;

      await db.run(
        'UPDATE chat_conversations SET bot_enabled = ?, customer_name = ?, customer_phone = ? WHERE id = ?',
        [nextBotEnabled, nextName, nextPhone, convId]
      );
      const updated = await db.get('SELECT * FROM chat_conversations WHERE id = ?', [convId]);
      return res.json({ conversation: updated });
    })
  );

  router.delete(
    '/conversations/:id',
    asyncHandler(async (req, res) => {
      const convId = Number(req.params.id);
      const existing = await db.get('SELECT id FROM chat_conversations WHERE id = ?', [convId]);
      if (!existing) {
        return res.status(404).json({ error: 'Không tìm thấy cuộc trò chuyện.' });
      }
      await db.run('DELETE FROM chat_conversations WHERE id = ?', [convId]);
      return res.json({ ok: true, id: convId });
    })
  );

  return router;
}

module.exports = {
  createPublicChatRouter,
  createAdminChatRouter
};

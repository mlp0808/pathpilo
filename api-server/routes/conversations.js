/**
 * Request conversations (one per lead).
 *
 * Authenticated (mounted at /api/conversations):
 *   GET  /                      threads, newest activity first, with update flags
 *   GET  /:leadId               lead + messages + offers
 *   POST /:leadId/seen          clears the update
 *   POST /:leadId/messages      { body }  emails the client, Reply-To routes back here
 *   POST /:leadId/archive | /restore
 *
 * Public (mounted at /api/public/conversations):
 *   GET  /files/:name           stored attachment
 *   GET  /:token                web reply page data
 *   POST /:token/reply          { body }
 *
 * Inbound (mounted at /api/inbound):
 *   POST /resend                Resend `email.received` webhook (raw body, Svix-signed)
 */

const express = require('express');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const { pool } = require('../utils/database');
const { createNotification } = require('../utils/notifications');
const offers = require('./offers');
const {
  ensureConversationSchema,
  insertMessage,
  markClientActivity,
  ensureReplyToken,
  replyAddressFor,
  webReplyUrl,
  tokenFromRecipients,
  parseAddress,
  htmlToText,
  stripQuotedReply,
  preview,
  saveAttachment,
  attachmentPath,
} = require('../utils/conversations');
const {
  sendThreadMessage,
  notifyCompanyOfReply,
  sendUnknownRecipientReply,
  requestSummary,
  leadFullName,
  recipientEmail,
} = require('../utils/conversationEmail');

const router = express.Router();
const publicRouter = express.Router();
const inboundRouter = express.Router();

const JWT_SECRET = process.env.JWT_SECRET || 'your-secret-key';
const MAX_MESSAGE = 5000;
const MAX_ATTACHMENTS = 10;
const MAX_ATTACHMENT_BYTES = 15 * 1024 * 1024;

async function ensureSchema() {
  await offers.ensureOffersSchema();
  await ensureConversationSchema(pool);
}

function authenticateToken(req, res, next) {
  const token = (req.headers['authorization'] || '').split(' ')[1];
  if (!token) return res.status(401).json({ error: 'Access token required' });
  jwt.verify(token, JWT_SECRET, (err, user) => {
    if (err) return res.status(403).json({ error: 'Invalid or expired token' });
    req.user = user;
    next();
  });
}

function companyOf(req, res) {
  const companyId = req.user?.activeCompanyId;
  if (!companyId) {
    res.status(400).json({ error: 'No active company found in token' });
    return null;
  }
  return companyId;
}

const LEAD_SELECT = `
  SELECT l.*,
         c.name AS client_name, c.last_name AS client_last_name, c.client_type AS client_type,
         c.email AS client_email, c.phone AS client_phone,
         c.address AS client_address, c.zip_code AS client_zip_code, c.city AS client_city
  FROM leads l
  LEFT JOIN clients c ON c.id = l.client_id`;

function displayName(l) {
  if (l.client_name) {
    return l.client_type === 'company'
      ? String(l.client_name).trim()
      : `${l.client_name}${l.client_last_name ? ` ${l.client_last_name}` : ''}`.trim();
  }
  return leadFullName(l) || l.email || l.phone || '';
}

/** Leads inserted elsewhere (demo seed, older paths) carry no activity stamps; an untouched one is still a new request. */
function clientActivityAt(l) {
  return l.client_activity_at || (l.status === 'new' && !l.seen_at ? l.created_at : null);
}

function updateState(l) {
  const at = clientActivityAt(l);
  const has = !!at && (!l.seen_at || new Date(at) > new Date(l.seen_at));
  if (!has) return null;
  return !l.seen_at && l.source !== 'offer' ? 'new' : 'update';
}

function offerSummary(o) {
  const row = offers.listRow(o);
  return {
    id: row.id,
    number: row.number,
    status: row.status,
    delivery: row.delivery || 'online',
    title: row.title,
    total: row.total,
    sent_at: row.sent_at,
    last_sent_at: row.last_sent_at,
    sent_via: row.sent_via || null,
    sent_to: row.sent_to || null,
    version: row.version || 1,
    viewed_at: row.viewed_at,
    accepted_at: row.accepted_at,
    accepted_date: row.accepted_date,
    declined_at: row.declined_at,
    decline_reason: row.decline_reason,
    confirmed_at: row.confirmed_at,
    valid_until: row.valid_until,
    archived_at: row.archived_at,
    created_job_id: row.created_job_id,
    job_status: row.job_status,
    job_date: row.job_date,
    created_at: row.created_at,
  };
}

function threadRow(l, offerRows) {
  return {
    id: l.id,
    name: displayName(l),
    city: l.city || l.client_city || '',
    address: l.address || l.client_address || '',
    zip_code: l.zip_code || l.client_zip_code || '',
    email: l.email || l.client_email || '',
    phone: l.phone || l.client_phone || '',
    source: l.source,
    status: l.status,
    archived: l.status === 'lost',
    client_id: l.client_id,
    created_at: l.created_at,
    activity_at: l.activity_at || l.created_at,
    update: updateState(l),
    update_kind: l.client_activity_kind || (clientActivityAt(l) ? 'request' : null),
    update_at: clientActivityAt(l),
    request_text: preview(requestSummary(l), 200),
    last: l.last_at ? { direction: l.last_direction, kind: l.last_kind, body: preview(l.last_body, 200), at: l.last_at } : null,
    last_in: l.last_in_body ? preview(l.last_in_body, 200) : null,
    offers: offerRows,
  };
}

async function loadLead(companyId, leadId) {
  const res = await pool.query(`${LEAD_SELECT} WHERE l.id = $1 AND l.company_id = $2`, [leadId, companyId]);
  return res.rows[0] || null;
}

async function authorNameFor(userId) {
  if (!userId) return null;
  const r = await pool.query('SELECT first_name, last_name FROM users WHERE id = $1', [userId]).catch(() => ({ rows: [] }));
  const u = r.rows[0];
  return u ? `${u.first_name || ''} ${u.last_name || ''}`.trim() || null : null;
}

function messageOut(m) {
  return {
    id: m.id,
    direction: m.direction,
    kind: m.kind,
    channel: m.channel,
    body: m.body,
    has_full: !!m.body_full && m.body_full.trim() !== String(m.body || '').trim(),
    body_full: m.body_full || null,
    subject: m.subject,
    from_email: m.from_email,
    author_name: m.author_name,
    attachments: Array.isArray(m.attachments) ? m.attachments : [],
    email_status: m.email_status,
    created_at: m.created_at,
  };
}

// ── Authenticated ───────────────────────────────────────────────────────────

router.use(authenticateToken);

router.get('/', async (req, res) => {
  try {
    await ensureSchema();
    const companyId = companyOf(req, res);
    if (!companyId) return;

    const [leads, offerRes] = await Promise.all([
      pool.query(
        `SELECT l.id, l.source, l.status, l.first_name, l.last_name, l.email, l.phone, l.address, l.zip_code, l.city,
                l.message, l.meta, l.client_id, l.created_at, l.activity_at, l.seen_at,
                l.client_activity_at, l.client_activity_kind,
                c.name AS client_name, c.last_name AS client_last_name, c.client_type,
                c.email AS client_email, c.phone AS client_phone,
                c.address AS client_address, c.zip_code AS client_zip_code, c.city AS client_city,
                lm.direction AS last_direction, lm.kind AS last_kind, lm.body AS last_body, lm.created_at AS last_at,
                li.body AS last_in_body
         FROM leads l
         LEFT JOIN clients c ON c.id = l.client_id
         LEFT JOIN LATERAL (
           SELECT direction, kind, body, created_at FROM lead_messages
           WHERE lead_id = l.id ORDER BY created_at DESC, id DESC LIMIT 1
         ) lm ON true
         LEFT JOIN LATERAL (
           SELECT body FROM lead_messages
           WHERE lead_id = l.id AND direction = 'in' ORDER BY created_at DESC, id DESC LIMIT 1
         ) li ON true
         WHERE l.company_id = $1
         ORDER BY COALESCE(l.activity_at, l.created_at) DESC
         LIMIT 1000`,
        [companyId]
      ),
      pool.query(
        `${offers.OFFER_SELECT}
         WHERE o.company_id = $1 AND o.lead_id IS NOT NULL AND o.status <> 'revoked'
         ORDER BY o.created_at ASC`,
        [companyId]
      ),
    ]);

    const byLead = new Map();
    for (const o of offerRes.rows) {
      if (!byLead.has(o.lead_id)) byLead.set(o.lead_id, []);
      byLead.get(o.lead_id).push(offerSummary(o));
    }
    const threads = leads.rows.map((l) => threadRow(l, byLead.get(l.id) || []));
    res.json({ threads });
  } catch (error) {
    console.error('Error listing conversations:', error);
    res.status(500).json({ error: 'Failed to load requests' });
  }
});

router.get('/:leadId', async (req, res) => {
  try {
    await ensureSchema();
    const companyId = companyOf(req, res);
    if (!companyId) return;
    const lead = await loadLead(companyId, req.params.leadId);
    if (!lead) return res.status(404).json({ error: 'Request not found' });

    const [messages, offerRes, revisionRes] = await Promise.all([
      pool.query('SELECT * FROM lead_messages WHERE lead_id = $1 ORDER BY created_at ASC, id ASC', [lead.id]),
      pool.query(
        `${offers.OFFER_SELECT} WHERE o.company_id = $1 AND o.lead_id = $2 ORDER BY o.created_at ASC`,
        [companyId, lead.id]
      ),
      pool.query(
        `SELECT r.offer_id, r.version, r.emailed_to, r.emailed_at, r.channel, r.sent_at, r.created_at
         FROM offer_revisions r JOIN offers o ON o.id = r.offer_id
         WHERE o.company_id = $1 AND o.lead_id = $2
         ORDER BY r.created_at ASC`,
        [companyId, lead.id]
      ),
    ]);
    const token = await ensureReplyToken(pool, lead.id);

    res.json({
      thread: threadRow(lead, offerRes.rows.filter((o) => o.status !== 'revoked').map(offerSummary)),
      lead: {
        ...lead,
        name: displayName(lead),
        email: lead.email || lead.client_email || null,
        phone: lead.phone || lead.client_phone || null,
        address: lead.address || lead.client_address || null,
        zip_code: lead.zip_code || lead.client_zip_code || null,
        city: lead.city || lead.client_city || null,
      },
      previous_seen_at: lead.seen_at,
      messages: messages.rows.map(messageOut),
      offers: offerRes.rows.map(offers.listRow),
      revisions: revisionRes.rows,
      reply_address: replyAddressFor(token),
      web_reply_url: webReplyUrl(token),
    });
  } catch (error) {
    console.error('Error loading conversation:', error);
    res.status(500).json({ error: 'Failed to load request' });
  }
});

router.post('/:leadId/seen', async (req, res) => {
  try {
    await ensureSchema();
    const companyId = companyOf(req, res);
    if (!companyId) return;
    await pool.query('UPDATE leads SET seen_at = NOW() WHERE id = $1 AND company_id = $2', [req.params.leadId, companyId]);
    res.json({ ok: true });
  } catch (error) {
    console.error('Error marking conversation seen:', error);
    res.status(500).json({ error: 'Failed to update' });
  }
});

router.post('/:leadId/messages', async (req, res) => {
  try {
    await ensureSchema();
    const companyId = companyOf(req, res);
    if (!companyId) return;
    const body = String(req.body?.body || '').replace(/\r/g, '').trim();
    if (!body) return res.status(400).json({ error: 'Write a message first' });
    if (body.length > MAX_MESSAGE) return res.status(400).json({ error: 'Message is too long' });

    const lead = await loadLead(companyId, req.params.leadId);
    if (!lead) return res.status(404).json({ error: 'Request not found' });
    if (!recipientEmail(lead)) return res.status(400).json({ error: 'This client has no email address' });

    const company = await offers.loadCompany(companyId);
    const authorName = await authorNameFor(req.user.userId);
    const firstName = authorName ? authorName.split(/\s+/)[0] : null;
    const result = await sendThreadMessage(pool, { lead, company, body, authorName: firstName });

    const message = await insertMessage(pool, {
      companyId,
      leadId: lead.id,
      direction: 'out',
      channel: 'email',
      body,
      authorUserId: req.user.userId,
      authorName,
      providerId: result.providerId || null,
      emailStatus: result.status,
    });
    if (result.status === 'failed') {
      return res.status(502).json({ error: result.error || 'Email could not be sent', message: messageOut(message) });
    }
    await pool.query(
      `UPDATE leads SET seen_at = NOW(), activity_at = NOW(), updated_at = NOW(),
              status = CASE WHEN status = 'new' THEN 'contacted' ELSE status END
       WHERE id = $1`,
      [lead.id]
    );
    res.status(201).json({ message: messageOut(message) });
  } catch (error) {
    console.error('Error sending message:', error);
    res.status(500).json({ error: 'Failed to send message' });
  }
});

router.post('/:leadId/archive', async (req, res) => {
  try {
    await ensureSchema();
    const companyId = companyOf(req, res);
    if (!companyId) return;
    const r = await pool.query(
      `UPDATE leads SET status = 'lost', seen_at = NOW(), updated_at = NOW()
       WHERE id = $1 AND company_id = $2 RETURNING id`,
      [req.params.leadId, companyId]
    );
    if (!r.rows.length) return res.status(404).json({ error: 'Request not found' });
    res.json({ ok: true });
  } catch (error) {
    console.error('Error archiving conversation:', error);
    res.status(500).json({ error: 'Failed to archive' });
  }
});

router.post('/:leadId/restore', async (req, res) => {
  try {
    await ensureSchema();
    const companyId = companyOf(req, res);
    if (!companyId) return;
    const r = await pool.query(
      `UPDATE leads
       SET status = CASE
             WHEN EXISTS (SELECT 1 FROM offers o WHERE o.lead_id = leads.id AND o.status <> 'revoked') THEN 'quoted'
             ELSE 'contacted' END,
           activity_at = NOW(), updated_at = NOW()
       WHERE id = $1 AND company_id = $2 AND status = 'lost' RETURNING id`,
      [req.params.leadId, companyId]
    );
    if (!r.rows.length) return res.status(404).json({ error: 'Request not found' });
    res.json({ ok: true });
  } catch (error) {
    console.error('Error restoring conversation:', error);
    res.status(500).json({ error: 'Failed to restore' });
  }
});

// ── Incoming client messages (email + web) ─────────────────────────────────

async function recordClientMessage(lead, fields) {
  const message = await insertMessage(pool, {
    companyId: lead.company_id,
    leadId: lead.id,
    direction: 'in',
    ...fields,
  });
  await markClientActivity(pool, lead.id, 'message');
  const name = displayName(lead);
  createNotification(pool, {
    companyId: lead.company_id,
    type: 'lead.reply',
    entityType: 'lead',
    entityId: lead.id,
    meta: { name, city: lead.city || lead.client_city || '', message: preview(fields.body, 140) },
  });
  offers.loadCompany(lead.company_id)
    .then((company) => notifyCompanyOfReply(company, { ...lead, first_name: name, last_name: '' }, fields.body))
    .catch((e) => console.warn('[conversations] reply notify failed:', e?.message || e));
  return message;
}

// ── Public: web reply page ──────────────────────────────────────────────────

publicRouter.get('/files/:name', (req, res) => {
  const full = attachmentPath(req.params.name);
  if (!full) return res.status(404).json({ error: 'File not found' });
  res.setHeader('Cache-Control', 'private, max-age=86400');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.sendFile(full);
});

async function leadByToken(token) {
  await ensureSchema();
  if (!/^[a-f0-9]{16,40}$/i.test(String(token || ''))) return null;
  const r = await pool.query(`${LEAD_SELECT} WHERE l.reply_token = $1`, [String(token).toLowerCase()]);
  return r.rows[0] || null;
}

publicRouter.get('/:token', async (req, res) => {
  try {
    const lead = await leadByToken(req.params.token);
    if (!lead) return res.status(404).json({ error: 'Conversation not found' });
    const [company, messages, offerRes] = await Promise.all([
      offers.loadCompany(lead.company_id),
      pool.query(
        `SELECT id, direction, kind, body, author_name, attachments, created_at
         FROM lead_messages WHERE lead_id = $1 AND (email_status IS NULL OR email_status <> 'failed')
         ORDER BY created_at ASC, id ASC`,
        [lead.id]
      ),
      pool.query(
        `SELECT id, token, offer_number, status, sent_at, created_at FROM offers
         WHERE lead_id = $1 AND status NOT IN ('draft', 'revoked') ORDER BY created_at ASC`,
        [lead.id]
      ),
    ]);
    res.json({
      company: {
        name: company?.name || '',
        logoUrl: company?.logo_url || '',
        countryCode: company?.country_code || null,
        email: company?.email || '',
        phone: company?.phone || '',
      },
      firstName: String(lead.first_name || lead.client_name || '').split(/\s+/)[0] || '',
      request: {
        createdAt: lead.created_at,
        text: requestSummary(lead),
        address: [lead.address, [lead.zip_code, lead.city].filter(Boolean).join(' ')].filter(Boolean).join(', '),
      },
      messages: messages.rows.map((m) => ({
        id: m.id,
        direction: m.direction,
        kind: m.kind,
        body: m.body,
        author: m.direction === 'out' ? (m.author_name ? m.author_name.split(/\s+/)[0] : company?.name || '') : null,
        attachments: Array.isArray(m.attachments) ? m.attachments : [],
        createdAt: m.created_at,
      })),
      offers: offerRes.rows.map((o) => ({
        number: o.offer_number != null ? String(o.offer_number).padStart(4, '0') : '',
        status: o.status,
        url: offers.publicUrlFor(o.token),
        sentAt: o.sent_at || o.created_at,
      })),
    });
  } catch (error) {
    console.error('Error loading public conversation:', error);
    res.status(500).json({ error: 'Failed to load conversation' });
  }
});

publicRouter.post('/:token/reply', async (req, res) => {
  try {
    const lead = await leadByToken(req.params.token);
    if (!lead) return res.status(404).json({ error: 'Conversation not found' });
    const body = String(req.body?.body || '').replace(/\r/g, '').trim();
    if (!body) return res.status(400).json({ error: 'Write a message first' });
    if (body.length > MAX_MESSAGE) return res.status(400).json({ error: 'Message is too long' });
    const recent = await pool.query(
      `SELECT COUNT(*)::int AS n FROM lead_messages
       WHERE lead_id = $1 AND direction = 'in' AND created_at > NOW() - INTERVAL '1 hour'`,
      [lead.id]
    );
    if ((recent.rows[0]?.n || 0) >= 20) return res.status(429).json({ error: 'Too many messages — try again later' });

    const message = await recordClientMessage(lead, { channel: 'web', body });
    res.status(201).json({ ok: true, id: message.id, createdAt: message.created_at });
  } catch (error) {
    console.error('Error saving web reply:', error);
    res.status(500).json({ error: 'Failed to send reply' });
  }
});

// ── Inbound email (Resend) ──────────────────────────────────────────────────

function timingSafeEqualStr(a, b) {
  const ab = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
}

/** Svix signature check (Resend webhooks). Without a secret only non-production accepts. */
function verifyWebhook(raw, headers) {
  const secret = String(process.env.RESEND_WEBHOOK_SECRET || '').trim();
  if (!secret) return process.env.NODE_ENV !== 'production';
  const id = headers['svix-id'];
  const ts = headers['svix-timestamp'];
  const sig = headers['svix-signature'];
  if (!id || !ts || !sig) return false;
  if (Math.abs(Date.now() / 1000 - Number(ts)) > 300) return false;
  const key = Buffer.from(secret.startsWith('whsec_') ? secret.slice(6) : secret, 'base64');
  const expected = crypto.createHmac('sha256', key).update(`${id}.${ts}.${raw}`).digest('base64');
  return String(sig).split(' ').some((part) => {
    const s = part.includes(',') ? part.split(',')[1] : part;
    return s && timingSafeEqualStr(s, expected);
  });
}

async function resendGet(p) {
  const key = process.env.RESEND_API_KEY;
  if (!key) throw new Error('RESEND_API_KEY is not set');
  const r = await fetch(`https://api.resend.com${p}`, { headers: { Authorization: `Bearer ${key}` } });
  if (!r.ok) throw new Error(`Resend GET ${p} failed: ${r.status}`);
  return r.json();
}

function headerMap(raw) {
  const out = {};
  if (!raw) return out;
  if (Array.isArray(raw)) {
    for (const h of raw) if (h && h.name) out[String(h.name).toLowerCase()] = String(h.value ?? '');
  } else if (typeof raw === 'object') {
    for (const [k, v] of Object.entries(raw)) out[k.toLowerCase()] = Array.isArray(v) ? v.join(', ') : String(v ?? '');
  }
  return out;
}

function isAutomated(fromEmail, headers) {
  if (/^(mailer-daemon|postmaster|no-?reply|do-?not-?reply|bounce)/i.test(fromEmail)) return true;
  const auto = (headers['auto-submitted'] || '').toLowerCase();
  if (auto && auto !== 'no') return true;
  if (headers['x-autoreply'] || headers['x-autorespond'] || headers['x-auto-response-suppress']) return true;
  return /^(bulk|junk|list|auto_reply)$/i.test(headers.precedence || '');
}

const unknownReplied = new Map();
function shouldBounce(email) {
  const now = Date.now();
  const last = unknownReplied.get(email);
  if (last && now - last < 24 * 3600 * 1000) return false;
  unknownReplied.set(email, now);
  if (unknownReplied.size > 5000) unknownReplied.clear();
  return true;
}

async function leadBySender(email) {
  if (!email) return null;
  const r = await pool.query(
    `${LEAD_SELECT}
     WHERE LOWER(l.email) = $1 OR LOWER(c.email) = $1
     ORDER BY COALESCE(l.activity_at, l.created_at) DESC
     LIMIT 1`,
    [email]
  );
  return r.rows[0] || null;
}

async function saveInboundAttachments(emailId, declared) {
  if (!declared || declared.length === 0) return [];
  let list = [];
  try {
    const res = await resendGet(`/emails/receiving/${encodeURIComponent(emailId)}/attachments`);
    list = Array.isArray(res?.data) ? res.data : Array.isArray(res) ? res : [];
  } catch (e) {
    console.warn('[inbound] attachment list failed:', e?.message || e);
    return [];
  }
  const out = [];
  for (const a of list.slice(0, MAX_ATTACHMENTS)) {
    try {
      if (!a.download_url || (a.size && a.size > MAX_ATTACHMENT_BYTES)) continue;
      // Inline images (signatures, logos) are noise in the thread.
      if (a.content_disposition === 'inline' && /^image\//.test(a.content_type || '') && (a.size || 0) < 40 * 1024) continue;
      const r = await fetch(a.download_url);
      if (!r.ok) continue;
      const buf = Buffer.from(await r.arrayBuffer());
      if (buf.length > MAX_ATTACHMENT_BYTES) continue;
      out.push({
        name: a.filename || 'file',
        type: a.content_type || 'application/octet-stream',
        size: buf.length,
        url: saveAttachment(buf, a.filename || 'file'),
      });
    } catch (e) {
      console.warn('[inbound] attachment download failed:', e?.message || e);
    }
  }
  return out;
}

inboundRouter.post('/resend', async (req, res) => {
  const raw = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : typeof req.body === 'string' ? req.body : JSON.stringify(req.body || {});
  if (!verifyWebhook(raw, req.headers)) return res.status(401).json({ error: 'Invalid signature' });

  let event;
  try {
    event = JSON.parse(raw);
  } catch {
    return res.status(400).json({ error: 'Invalid JSON' });
  }
  if (event?.type !== 'email.received') return res.json({ ignored: true });

  try {
    await ensureSchema();
    const data = event.data || {};
    const emailId = data.email_id || data.id;
    if (!emailId) return res.json({ ignored: true });

    const dup = await pool.query('SELECT 1 FROM lead_messages WHERE provider_id = $1', [emailId]);
    if (dup.rows.length) return res.json({ duplicate: true });

    const full = await resendGet(`/emails/receiving/${encodeURIComponent(emailId)}`);
    const headers = headerMap(full.headers || data.headers);
    const from = parseAddress(full.from || data.from);
    const recipients = [
      ...[].concat(full.to || data.to || []),
      ...[].concat(full.cc || data.cc || []),
    ];

    const token = tokenFromRecipients(recipients);
    let lead = token ? await leadByToken(token) : null;
    if (!lead) lead = await leadBySender(from.email);

    if (!lead) {
      if (from.email && !isAutomated(from.email, headers) && shouldBounce(from.email)) {
        sendUnknownRecipientReply(from.email).catch((e) => console.warn('[inbound] bounce failed:', e?.message || e));
      }
      return res.json({ routed: false });
    }

    const text = full.text || htmlToText(full.html);
    const body = stripQuotedReply(text);
    const attachments = await saveInboundAttachments(emailId, full.attachments || data.attachments);
    await recordClientMessage(lead, {
      channel: 'email',
      body: body || (attachments.length ? '' : '(empty message)'),
      bodyFull: text,
      subject: full.subject || data.subject || null,
      fromEmail: from.email || null,
      authorName: from.name || null,
      attachments,
      providerId: emailId,
      messageId: full.message_id || headers['message-id'] || data.message_id || null,
    });
    res.json({ routed: true, lead_id: lead.id });
  } catch (error) {
    console.error('[inbound] processing failed:', error);
    // Non-2xx makes Resend retry; provider_id keeps retries idempotent.
    res.status(500).json({ error: 'Failed to process email' });
  }
});

module.exports = router;
module.exports.publicRouter = publicRouter;
module.exports.inboundRouter = inboundRouter;

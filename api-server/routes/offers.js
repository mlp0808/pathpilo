/**
 * Offers — draft / send / public accept.
 *
 * Authenticated:
 *   POST   /api/offers
 *   GET    /api/offers
 *   GET    /api/offers/:id
 *   PATCH  /api/offers/:id
 *   POST   /api/offers/:id/send       { to?, save_to_client? }
 *   POST   /api/offers/:id/mark-sent  { channel, to? }   (sent outside the app)
 *   POST   /api/offers/:id/confirm    { job_id? }   (accepted → booked)
 *   POST   /api/offers/:id/archive | /restore
 *   POST   /api/offers/:id/duplicate  (new draft, same conversation)
 *   GET    /api/offers/:id/revisions  (every version the client could see)
 *   DELETE /api/offers/:id            (revoke)
 *
 * An offer is 'sent' only once it reached the client: emailed by us, logged by the
 * user, or its link opened. Accepted, declined and withdrawn offers are locked; sent
 * ones are edited in place and each content change is kept in offer_revisions.
 *
 * Public (mounted at /api/public/offers):
 *   GET  /:token                       (?preview=1 skips the "viewed" stamp)
 *   POST /:token/accept   { date? }    creates a *pending* job the admin confirms
 *   POST /:token/decline  { reason? }
 *
 * Item prices are excl. tax, same as invoices; tax_rate is applied on top.
 */

const express = require('express');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const { pool } = require('../utils/database');
const mapTool = require('../services/mapTool');
const { sendEmail, STANDARD_FOOTER_PLACEHOLDER } = require('../utils/email');
const { setJobAutoTitleIfEmpty } = require('../utils/jobAutoTitle');
const { ensureItemCatalogSchema } = require('../utils/itemCatalogSchema');
const { ensurePipelineSchema } = require('../utils/pipelineSchema');
const { createNotification } = require('../utils/notifications');
const { scheduleAutomationSendsForJob } = require('../utils/automatedEmails');
const {
  ensureConversationSchema,
  markClientActivity,
  markActivity,
} = require('../utils/conversations');
const { threadEnvelope } = require('../utils/conversationEmail');
const { buildOfferPdf } = require('../utils/offerPdf');
const {
  ensureSnapshotColumns,
  taxLabelFor,
  currencyFor,
  invoiceLocaleFor,
  companyNumberLabelFor,
} = require('../utils/invoiceSnapshot');
const {
  formatLocality,
  DEFAULT_COUNTRY_CODE,
  displayLocaleForCountry,
  documentDateLocale,
} = require('../utils/countryRules');

const router = express.Router();
const publicRouter = express.Router();

const JWT_SECRET = process.env.JWT_SECRET || 'your-secret-key';
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DATES = 4;
const MAX_ITEMS = 30;
const DEFAULT_VALID_DAYS = 14;

function authenticateToken(req, res, next) {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];
  if (!token) return res.status(401).json({ error: 'Access token required' });
  jwt.verify(token, JWT_SECRET, (err, user) => {
    if (err) return res.status(403).json({ error: 'Invalid or expired token' });
    req.user = user;
    next();
  });
}

const getActiveCompanyId = (req) => {
  const activeCompanyId = req.user?.activeCompanyId;
  if (!activeCompanyId) return { error: 'No active company found in token', status: 400 };
  return { companyId: activeCompanyId };
};

function getWebAppBaseUrl() {
  const raw =
    process.env.WEB_APP_URL ||
    process.env.NEXT_PUBLIC_APP_URL ||
    process.env.APP_URL ||
    process.env.APP_BASE_URL ||
    'http://localhost:3000';
  return String(raw).replace(/\/$/, '');
}

/** Absolute logo URL for emails; null when it can't be made absolute. */
function absoluteLogoUrl(url) {
  if (!url) return null;
  if (/^https?:\/\//i.test(url)) return url;
  const base = process.env.API_SERVER_URL || process.env.NEXT_PUBLIC_API_URL || '';
  if (base && (url.startsWith('/api/') || url.startsWith('/uploads/'))) {
    return `${base.replace(/\/$/, '')}${url}`;
  }
  return null;
}

function escapeHtml(s) {
  if (s == null) return '';
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function ymd(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

let schemaEnsured = false;
async function ensureOffersSchema() {
  if (schemaEnsured) return;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS offers (
      id SERIAL PRIMARY KEY,
      company_id INTEGER NOT NULL,
      client_id INTEGER,
      lead_id INTEGER,
      token VARCHAR(64) UNIQUE NOT NULL,
      status VARCHAR(20) NOT NULL DEFAULT 'draft',
      title TEXT,
      message TEXT,
      contact_name TEXT,
      contact_email TEXT,
      contact_phone TEXT,
      address TEXT,
      zip_code TEXT,
      city TEXT,
      lat DOUBLE PRECISION,
      lng DOUBLE PRECISION,
      service_minutes INTEGER,
      price NUMERIC,
      proposed_dates JSONB NOT NULL DEFAULT '[]'::jsonb,
      accepted_date DATE,
      accepted_user_id INTEGER,
      created_job_id INTEGER,
      created_at TIMESTAMP DEFAULT NOW(),
      updated_at TIMESTAMP DEFAULT NOW()
    )
  `);
  const alters = [
    `ALTER TABLE offers ADD COLUMN IF NOT EXISTS items JSONB NOT NULL DEFAULT '[]'::jsonb`,
    `ALTER TABLE offers ADD COLUMN IF NOT EXISTS sent_at TIMESTAMP`,
    `ALTER TABLE offers ADD COLUMN IF NOT EXISTS viewed_at TIMESTAMP`,
    `ALTER TABLE offers ADD COLUMN IF NOT EXISTS accepted_at TIMESTAMP`,
    `ALTER TABLE offers ADD COLUMN IF NOT EXISTS offer_number INTEGER`,
    `ALTER TABLE offers ADD COLUMN IF NOT EXISTS tax_rate NUMERIC`,
    `ALTER TABLE offers ADD COLUMN IF NOT EXISTS valid_until DATE`,
    `ALTER TABLE offers ADD COLUMN IF NOT EXISTS zip_code TEXT`,
    `ALTER TABLE offers ADD COLUMN IF NOT EXISTS city TEXT`,
    `ALTER TABLE offers ADD COLUMN IF NOT EXISTS accepted_user_id INTEGER`,
    `ALTER TABLE offers ADD COLUMN IF NOT EXISTS created_job_id INTEGER`,
    `ALTER TABLE offers ADD COLUMN IF NOT EXISTS lead_id INTEGER`,
    `ALTER TABLE offers ADD COLUMN IF NOT EXISTS declined_at TIMESTAMP`,
    `ALTER TABLE offers ADD COLUMN IF NOT EXISTS decline_reason TEXT`,
    `ALTER TABLE offers ADD COLUMN IF NOT EXISTS confirmed_at TIMESTAMP`,
    `ALTER TABLE offers ADD COLUMN IF NOT EXISTS archived_at TIMESTAMP`,
    `ALTER TABLE offers ADD COLUMN IF NOT EXISTS state TEXT`,
    // 'online' = client picks a day on the offer page; 'pdf' = days are listed only.
    `ALTER TABLE offers ADD COLUMN IF NOT EXISTS delivery VARCHAR(10) NOT NULL DEFAULT 'online'`,
    `ALTER TABLE offers ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1`,
    `ALTER TABLE offers ADD COLUMN IF NOT EXISTS last_sent_at TIMESTAMP`,
    // Set on a duplicate so the app can offer to withdraw the original once the copy is sent.
    `ALTER TABLE offers ADD COLUMN IF NOT EXISTS replaces_offer_id INTEGER`,
    // How the latest version reached the client: 'email' (by us) or a channel the user logged.
    `ALTER TABLE offers ADD COLUMN IF NOT EXISTS sent_via VARCHAR(20)`,
    `ALTER TABLE offers ADD COLUMN IF NOT EXISTS sent_to TEXT`,
    // What the client could see, one row per content change while the offer was out.
    `CREATE TABLE IF NOT EXISTS offer_revisions (
       id SERIAL PRIMARY KEY,
       offer_id INTEGER NOT NULL,
       company_id INTEGER NOT NULL,
       version INTEGER NOT NULL,
       fingerprint TEXT NOT NULL,
       document JSONB NOT NULL,
       emailed_to TEXT,
       emailed_at TIMESTAMP,
       created_at TIMESTAMP NOT NULL DEFAULT NOW()
     )`,
    // channel: 'email' or a logged one (sms, own_email, in_person, other, link); sent_at: when this version reached the client.
    `ALTER TABLE offer_revisions ADD COLUMN IF NOT EXISTS channel VARCHAR(20)`,
    `ALTER TABLE offer_revisions ADD COLUMN IF NOT EXISTS sent_at TIMESTAMP`,
    `UPDATE offer_revisions SET channel = 'email', sent_at = emailed_at WHERE emailed_at IS NOT NULL AND channel IS NULL`,
    `CREATE INDEX IF NOT EXISTS idx_offer_revisions_offer ON offer_revisions(offer_id, version)`,
    `CREATE INDEX IF NOT EXISTS idx_offers_company ON offers(company_id)`,
    `CREATE INDEX IF NOT EXISTS idx_offers_token ON offers(token)`,
    `CREATE INDEX IF NOT EXISTS idx_offers_lead ON offers(lead_id)`,
  ];
  for (const sql of alters) await pool.query(sql);
  await ensureSnapshotColumns(pool).catch(() => {});
  await ensurePipelineSchema(pool);
  await ensureConversationSchema(pool);
  await backfillOfferLeads().catch((e) => console.warn('[offers] lead backfill failed:', e?.message || e));
  schemaEnsured = true;
}

/**
 * Every offer lives in a conversation. Offers made without a request get a
 * lead of their own (source 'offer') so they show up in the same inbox.
 */
async function createOfferLead(db, companyId, o, opts = {}) {
  const hasClient = !!o.client_name;
  const first = String((hasClient ? o.client_name : o.contact_name) || '').trim().slice(0, 100) || null;
  const last = hasClient ? String(o.client_last_name || '').trim().slice(0, 100) || null : null;
  const res = await db.query(
    `INSERT INTO leads
       (company_id, source, status, first_name, last_name, email, phone, address, zip_code, city,
        client_id, created_at, updated_at, activity_at, seen_at, client_activity_at, client_activity_kind)
     VALUES ($1, 'offer', $2, $3, $4, $5, $6, $7, $8, $9, $10,
             COALESCE($11::timestamp, NOW()), NOW(), COALESCE($12::timestamp, NOW()), $13, $14, $15)
     RETURNING id`,
    [
      companyId, opts.status || 'quoted', first, last,
      String(o.contact_email || o.client_email || '').trim().slice(0, 255) || null,
      String(o.contact_phone || o.client_phone || '').trim().slice(0, 50) || null,
      o.address || null, o.zip_code ? String(o.zip_code).slice(0, 20) : null, o.city ? String(o.city).slice(0, 100) : null,
      o.client_id || null,
      opts.createdAt || null, opts.activityAt || null,
      opts.seenAt === undefined ? new Date() : opts.seenAt,
      opts.clientActivityAt || null, opts.clientActivityKind || null,
    ]
  );
  return res.rows[0].id;
}

let offerLeadsBackfilled = false;
async function backfillOfferLeads() {
  if (offerLeadsBackfilled) return;
  const rows = await pool.query(
    `SELECT o.*, c.name AS client_name, c.last_name AS client_last_name,
            c.email AS client_email, c.phone AS client_phone
     FROM offers o LEFT JOIN clients c ON c.id = o.client_id
     WHERE o.lead_id IS NULL AND o.status <> 'revoked'
     ORDER BY o.id`
  );
  for (const o of rows.rows) {
    const needsConfirm = o.status === 'accepted' && !o.confirmed_at && !o.archived_at;
    const status = o.archived_at ? 'lost' : o.status === 'accepted' && o.confirmed_at ? 'won' : 'quoted';
    const answered = o.status === 'accepted' ? o.accepted_at : o.status === 'declined' ? o.declined_at : null;
    const leadId = await createOfferLead(pool, o.company_id, o, {
      status,
      createdAt: o.created_at,
      activityAt: o.updated_at || o.created_at,
      seenAt: needsConfirm ? null : new Date(),
      clientActivityAt: answered,
      clientActivityKind: answered ? `offer.${o.status}` : null,
    });
    await pool.query('UPDATE offers SET lead_id = $1 WHERE id = $2 AND lead_id IS NULL', [leadId, o.id]);
  }
  offerLeadsBackfilled = true;
}

function sanitizeItems(raw) {
  if (raw == null) return [];
  if (!Array.isArray(raw)) return null;
  const out = [];
  for (const it of raw.slice(0, MAX_ITEMS)) {
    if (!it || typeof it !== 'object') continue;
    const title = String(it.title || '').trim().slice(0, 200);
    if (!title) continue;
    const qty = Number(it.quantity);
    const priceRaw = it.unit_price ?? it.price;
    const unit = priceRaw != null && priceRaw !== '' ? Number(priceRaw) : 0;
    const mins = it.duration_minutes != null && it.duration_minutes !== ''
      ? parseInt(it.duration_minutes, 10)
      : null;
    const sid = it.service_id != null && it.service_id !== '' ? parseInt(it.service_id, 10) : null;
    out.push({
      service_id: Number.isFinite(sid) && sid > 0 ? sid : null,
      title,
      unit_price: Number.isFinite(unit) ? round2(unit) : 0,
      duration_minutes: Number.isFinite(mins) && mins > 0 ? mins : null,
      quantity: Number.isFinite(qty) && qty > 0 ? qty : 1,
    });
  }
  return out;
}

function sanitizeProposedDates(raw) {
  if (raw == null) return [];
  if (!Array.isArray(raw)) return null;
  const out = [];
  const seen = new Set();
  for (const d of raw) {
    if (out.length >= MAX_DATES) break;
    if (d == null) continue;
    const date = String(typeof d === 'string' ? d : d.date || '').slice(0, 10);
    if (!DATE_RE.test(date) || seen.has(date)) continue;
    seen.add(date);
    const userRaw = typeof d === 'object' ? d.user_id : null;
    const userId = userRaw != null && userRaw !== '' ? parseInt(String(userRaw), 10) : null;
    const extra = typeof d === 'object' && d.extra_minutes != null ? Number(d.extra_minutes) : null;
    out.push({
      date,
      user_id: Number.isFinite(userId) ? userId : null,
      user_name: typeof d === 'object' && typeof d.user_name === 'string' ? d.user_name.slice(0, 120) : null,
      extra_minutes: Number.isFinite(extra) ? extra : null,
    });
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : 1));
}

function sanitizeTaxRate(raw, fallback) {
  const n = Number(raw);
  if (Number.isFinite(n) && n >= 0 && n <= 100) return n;
  return fallback;
}

function sanitizeDate(raw) {
  const s = String(raw || '').slice(0, 10);
  return DATE_RE.test(s) ? s : null;
}

/** null = forever. Omitted on create → default window. */
function resolveValidUntil(raw, { fallbackDefault = false } = {}) {
  if (raw === null || raw === '' || raw === 'forever') return null;
  if (raw === undefined) {
    if (!fallbackDefault) return undefined;
    const d = new Date();
    d.setDate(d.getDate() + DEFAULT_VALID_DAYS);
    return ymd(d);
  }
  return sanitizeDate(raw);
}

function parseJsonArray(value) {
  if (Array.isArray(value)) return value;
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

function normalizeItem(it) {
  const qty = Number(it.quantity) > 0 ? Number(it.quantity) : 1;
  const unit = Number(it.unit_price ?? it.price) || 0;
  return {
    service_id: it.service_id || null,
    title: it.title || 'Item',
    quantity: qty,
    unit_price: unit,
    line_total: round2(unit * qty),
    duration_minutes: it.duration_minutes || null,
  };
}

function computeTotals(items, taxRate) {
  const normalized = items.map(normalizeItem);
  const subtotal = round2(normalized.reduce((s, it) => s + it.line_total, 0));
  const rate = Number(taxRate) || 0;
  const taxAmount = round2(subtotal * (rate / 100));
  const minutes = normalized.reduce((s, it) => s + (Number(it.duration_minutes) || 0) * it.quantity, 0);
  return { items: normalized, subtotal, taxRate: rate, taxAmount, total: round2(subtotal + taxAmount), minutes };
}

function publicUrlFor(token) {
  return `${getWebAppBaseUrl()}/o/${token}`;
}

function formatNumber(n) {
  return n != null ? String(n).padStart(4, '0') : '';
}

function recipientName(offer) {
  if (offer.client_name) {
    return `${offer.client_name}${offer.client_last_name ? ` ${offer.client_last_name}` : ''}`.trim();
  }
  return (offer.contact_name || '').trim();
}

async function loadCompany(companyId) {
  const res = await pool.query(
    `SELECT id, name, slug, address, zip_code, city, state, country, country_code, cvr_number,
            vat_number, email, phone, website, logo_url
     FROM companies WHERE id = $1`,
    [companyId]
  );
  return res.rows[0] || null;
}

/** Shape shared by the public page, admin detail and email. */
function buildDocument(offer, company) {
  const countryCode = company?.country_code || DEFAULT_COUNTRY_CODE;
  const totals = computeTotals(parseJsonArray(offer.items), offer.tax_rate);
  const proposed = parseJsonArray(offer.proposed_dates);
  const clientAddress = [
    offer.address,
    formatLocality({ zip: offer.zip_code, city: offer.city, state: offer.state || offer.client_state }, countryCode),
  ].filter(Boolean).join('\n');

  return {
    number: formatNumber(offer.offer_number),
    status: offer.status,
    delivery: offer.delivery === 'pdf' ? 'pdf' : 'online',
    title: offer.title || totals.items[0]?.title || '',
    message: offer.message || '',
    createdAt: offer.created_at,
    sentAt: offer.sent_at,
    viewedAt: offer.viewed_at,
    validUntil: offer.valid_until,
    acceptedAt: offer.accepted_at,
    acceptedDate: offer.accepted_date,
    confirmedAt: offer.confirmed_at || null,
    declinedAt: offer.declined_at || null,
    locale: invoiceLocaleFor(countryCode),
    moneyLocale: displayLocaleForCountry(countryCode),
    dateLocale: documentDateLocale(countryCode),
    countryCode,
    currency: currencyFor(countryCode),
    taxLabel: taxLabelFor(countryCode),
    taxRate: totals.taxRate,
    subtotal: totals.subtotal,
    taxAmount: totals.taxAmount,
    total: totals.total,
    durationMinutes: totals.minutes,
    company: {
      name: company?.name || '',
      address: company?.address || '',
      zipCity: formatLocality({ zip: company?.zip_code, city: company?.city, state: company?.state }, countryCode),
      cvr: company?.cvr_number || '',
      cvrLabel: companyNumberLabelFor(countryCode),
      vatNumber: company?.vat_number || '',
      email: company?.email || '',
      phone: company?.phone || '',
      website: company?.website || '',
      logoUrl: company?.logo_url || '',
    },
    client: {
      name: recipientName(offer),
      address: clientAddress,
      email: offer.client_email || offer.contact_email || '',
      phone: offer.client_phone || offer.contact_phone || '',
    },
    items: totals.items.map((it) => ({
      title: it.title,
      quantity: it.quantity,
      unitPrice: it.unit_price,
      lineTotal: it.line_total,
      durationMinutes: it.duration_minutes,
    })),
    days: proposed.map((d) => ({ date: d.date })),
  };
}

/** Offer + client + the job it created + the lead it came from. */
const OFFER_SELECT = `
  SELECT o.*,
         c.name AS client_name, c.last_name AS client_last_name,
         c.email AS client_email, c.phone AS client_phone, c.state AS client_state,
         j.scheduled_date AS job_date, j.booking_status AS job_booking_status,
         j.status AS job_status, j.assigned_user_id AS job_user_id,
         NULLIF(TRIM(CONCAT(u.first_name, ' ', u.last_name)), '') AS job_user_name,
         l.created_at AS lead_created_at, l.source AS lead_source
  FROM offers o
  LEFT JOIN clients c ON c.id = o.client_id
  LEFT JOIN jobs j ON j.id = o.created_job_id
  LEFT JOIN users u ON u.id = j.assigned_user_id
  LEFT JOIN leads l ON l.id = o.lead_id AND l.company_id = o.company_id`;

async function loadOffer(companyId, id) {
  const result = await pool.query(`${OFFER_SELECT} WHERE o.id = $1 AND o.company_id = $2`, [id, companyId]);
  return result.rows[0] || null;
}

/** Moves the lead behind an offer forward, never backwards. */
async function advanceLead(db, companyId, leadId, status, clientId) {
  if (!leadId) return;
  const from = status === 'won' ? ['new', 'contacted', 'quoted'] : ['new', 'contacted'];
  await db.query(
    `UPDATE leads
     SET status = CASE WHEN status = ANY($3::text[]) THEN $4 ELSE status END,
         client_id = COALESCE(client_id, $5),
         converted_at = CASE WHEN $5::int IS NOT NULL AND converted_at IS NULL THEN NOW() ELSE converted_at END,
         updated_at = NOW()
     WHERE id = $1 AND company_id = $2`,
    [leadId, companyId, from, status, clientId || null]
  ).catch((e) => console.warn('[offers] lead update failed:', e?.message || e));
}

function listRow(offer) {
  const totals = computeTotals(parseJsonArray(offer.items), offer.tax_rate);
  // pg parses DATE as local midnight; JSON would shift it to the previous day west of UTC+0.
  const day = (v) => (v instanceof Date ? ymd(v) : v);
  return {
    ...offer,
    accepted_date: day(offer.accepted_date),
    valid_until: day(offer.valid_until),
    number: formatNumber(offer.offer_number),
    recipient_name: recipientName(offer),
    total: totals.total,
    public_url: publicUrlFor(offer.token),
  };
}

// ── Versions ────────────────────────────────────────────────────────────────

/** Answered or withdrawn offers are final; changes go through a duplicate. */
const LOCKED_STATUSES = ['accepted', 'declined', 'revoked'];
const LOCKED_ERROR = { error: 'This offer is closed. Duplicate it to make changes.', code: 'locked' };

function offerFingerprint(o) {
  const content = {
    title: o.title || '',
    message: o.message || '',
    items: parseJsonArray(o.items).map(normalizeItem),
    days: parseJsonArray(o.proposed_dates).map((d) => d?.date || null),
    tax: Number(o.tax_rate) || 0,
    valid: o.valid_until instanceof Date ? ymd(o.valid_until) : o.valid_until || null,
    delivery: o.delivery || 'online',
    to: [o.contact_name, o.address, o.zip_code, o.city].map((v) => v || ''),
  };
  return crypto.createHash('sha1').update(JSON.stringify(content)).digest('hex');
}

async function latestRevision(offerId) {
  const r = await pool.query(
    'SELECT id, version, fingerprint FROM offer_revisions WHERE offer_id = $1 ORDER BY version DESC LIMIT 1',
    [offerId]
  );
  return r.rows[0] || null;
}

/**
 * Stores a copy of the offer as the client sees it. Unchanged content keeps its
 * version (a re-send only marks it emailed); changed content becomes the next version.
 */
async function recordRevision(offer, company, { emailedTo = null, channel = null, at = null } = {}) {
  const fingerprint = offerFingerprint(offer);
  const last = await latestRevision(offer.id);
  const via = emailedTo ? 'email' : channel;
  if (last && last.fingerprint === fingerprint) {
    if (via) {
      await pool.query(
        `UPDATE offer_revisions SET
           emailed_to = COALESCE(emailed_to, $2::text),
           emailed_at = CASE WHEN $2::text IS NULL THEN emailed_at ELSE COALESCE(emailed_at, NOW()) END,
           channel = COALESCE(channel, $3::text), sent_at = COALESCE(sent_at, NOW())
         WHERE id = $1`,
        [last.id, emailedTo, via]
      );
    }
    return { version: last.version, changed: false };
  }
  const version = (last?.version || 0) + 1;
  await pool.query(
    `INSERT INTO offer_revisions (offer_id, company_id, version, fingerprint, document, emailed_to, emailed_at, channel, sent_at, created_at)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6::text, CASE WHEN $6::text IS NULL THEN NULL ELSE NOW() END,
             $7::text, CASE WHEN $7::text IS NULL THEN NULL ELSE NOW() END, COALESCE($8::timestamp, NOW()))`,
    [offer.id, offer.company_id, version, fingerprint, JSON.stringify(buildDocument(offer, company)), emailedTo, via, at]
  );
  // "Opened" describes the version the client has now, so a changed offer starts unopened.
  await pool.query(
    'UPDATE offers SET version = $2, viewed_at = CASE WHEN $3::boolean THEN NULL ELSE viewed_at END WHERE id = $1',
    [offer.id, version, !!last]
  );
  return { version, changed: !!last };
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Ways a user can log that they got the offer to the client themselves. */
const MANUAL_CHANNELS = ['sms', 'own_email', 'in_person', 'other'];

/**
 * The address an offer went to becomes the conversation's address when it has none,
 * and the client card's when the user asked for that (or the card has none either).
 */
async function saveRecipientEmail(offer, email, saveToClient) {
  if (!email) return;
  if (offer.lead_id) {
    await pool.query(
      `UPDATE leads SET email = $2, updated_at = NOW() WHERE id = $1 AND (email IS NULL OR email = '' OR $3::boolean)`,
      [offer.lead_id, email, !!saveToClient]
    ).catch((e) => console.warn('[offers] lead email update failed:', e?.message || e));
  }
  if (offer.client_id && saveToClient) {
    await pool.query(
      'UPDATE clients SET email = $3, updated_at = NOW() WHERE id = $1 AND company_id = $2',
      [offer.client_id, offer.company_id, email]
    ).catch((e) => console.warn('[offers] client email update failed:', e?.message || e));
  }
}

/** Offers sent before versions existed get their sent state stored as version 1 before the first change. */
async function ensureBaselineRevision(offer, company) {
  if (offer.status !== 'sent') return;
  if (await latestRevision(offer.id)) return;
  await recordRevision(offer, company, { at: offer.last_sent_at || offer.sent_at || null });
}

// ── Email ───────────────────────────────────────────────────────────────────

const EMAIL_UI = {
  en: {
    doc: 'Offer',
    total: 'Total',
    from: 'From',
    to: 'To',
    date: 'Date',
    validUntil: 'Valid until',
    forever: 'No expiry',
    description: 'Description',
    qty: 'Qty',
    amount: 'Amount',
    subtotal: 'Subtotal',
    days: 'Suggested days',
    cta: 'View and accept offer',
    ctaPdf: 'View offer',
    pdfHint: 'The offer is attached as a PDF. Reply to this email with the day that suits you.',
    questions: 'Questions? Just reply to this email.',
    plainLink: 'Or open this link:',
    hello: 'Hi',
    lead: (company) => `Thank you for your interest. Here is your offer from ${company}.`,
    signOff: 'Kind regards',
    subject: (company, num) => `Offer${num ? ` #${num}` : ''} from ${company}`,
    updatedSubject: (company, num) => `Updated offer${num ? ` #${num}` : ''} from ${company}`,
    updatedNote: 'We have updated your offer. This version replaces the one you received earlier.',
    acceptedSubject: (name, num) => `${name || 'A client'} accepted offer${num ? ` #${num}` : ''}`,
    acceptedBody: 'accepted the offer',
    booked: 'Wants',
    confirmHint: 'It’s on your schedule in yellow. Verify the job to make it a normal visit.',
    openInApp: 'Verify job',
    declinedSubject: (name, num) => `${name || 'A client'} declined offer${num ? ` #${num}` : ''}`,
    declinedBody: 'declined the offer',
    confirmedSubject: (company) => `Your booking with ${company} is confirmed`,
    confirmedLead: 'Your booking is confirmed. We look forward to seeing you.',
    when: 'When',
    where: 'Where',
  },
  da: {
    doc: 'Tilbud',
    total: 'Total',
    from: 'Fra',
    to: 'Til',
    date: 'Dato',
    validUntil: 'Gyldigt til',
    forever: 'Uden udløb',
    description: 'Beskrivelse',
    qty: 'Antal',
    amount: 'Beløb',
    subtotal: 'Subtotal',
    days: 'Forslag til dage',
    cta: 'Se og accepter tilbud',
    ctaPdf: 'Se tilbud',
    pdfHint: 'Tilbuddet er vedhæftet som PDF. Svar på denne e-mail med den dag, der passer dig.',
    questions: 'Spørgsmål? Svar blot på denne e-mail.',
    plainLink: 'Eller åbn dette link:',
    hello: 'Hej',
    lead: (company) => `Tak for din interesse. Her er dit tilbud fra ${company}.`,
    signOff: 'Venlig hilsen',
    subject: (company, num) => `Tilbud${num ? ` #${num}` : ''} fra ${company}`,
    updatedSubject: (company, num) => `Opdateret tilbud${num ? ` #${num}` : ''} fra ${company}`,
    updatedNote: 'Vi har opdateret dit tilbud. Denne version erstatter den, du fik tidligere.',
    acceptedSubject: (name, num) => `${name || 'En kunde'} har accepteret tilbud${num ? ` #${num}` : ''}`,
    acceptedBody: 'har accepteret tilbuddet',
    booked: 'Ønsker',
    confirmHint: 'Det ligger gult i din kalender. Verificér jobbet for at gøre det til et almindeligt besøg.',
    openInApp: 'Verificér job',
    declinedSubject: (name, num) => `${name || 'En kunde'} har afvist tilbud${num ? ` #${num}` : ''}`,
    declinedBody: 'har afvist tilbuddet',
    confirmedSubject: (company) => `Din booking hos ${company} er bekræftet`,
    confirmedLead: 'Din booking er bekræftet. Vi glæder os til at se dig.',
    when: 'Hvornår',
    where: 'Hvor',
  },
};

const LOCALE_TAG = { en: 'en-GB', da: 'da-DK' };

function moneyFmt(amount, currency, locale) {
  try {
    return new Intl.NumberFormat(LOCALE_TAG[locale] || locale || 'en-GB', {
      style: 'currency',
      currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(Number(amount) || 0);
  } catch {
    return `${(Number(amount) || 0).toFixed(2)} ${currency}`;
  }
}

function dateFmt(value, locale, opts) {
  if (!value) return '—';
  const s = String(value instanceof Date ? ymd(value) : value).slice(0, 10);
  const [y, m, d] = s.split('-').map(Number);
  if (!y) return '—';
  return new Date(y, m - 1, d).toLocaleDateString(LOCALE_TAG[locale] || locale || 'en-GB', opts || {
    day: 'numeric', month: 'short', year: 'numeric',
  });
}

function buildOfferEmail(doc, link, { canReply = false, updated = false } = {}) {
  const ui = EMAIL_UI[doc.locale] || EMAIL_UI.en;
  const isPdf = doc.delivery === 'pdf';
  const money = (n) => escapeHtml(moneyFmt(n, doc.currency, doc.moneyLocale));
  const logo = absoluteLogoUrl(doc.company.logoUrl);
  const company = escapeHtml(doc.company.name);
  const firstName = escapeHtml(String(doc.client.name || '').split(/\s+/)[0] || '');
  const cell = 'font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;';
  const label = `font-size:11px;font-weight:600;color:#9ca3af;text-transform:uppercase;letter-spacing:0.04em;margin:0 0 4px;`;

  const rows = doc.items.map((it) => {
    const sub = it.quantity !== 1
      ? `<div style="font-size:12px;color:#9ca3af;margin-top:2px;">${escapeHtml(String(it.quantity))} × ${money(it.unitPrice)}</div>`
      : '';
    return `<tr>
      <td style="padding:12px 0;font-size:14px;color:#374151;border-bottom:1px solid #f3f4f6;${cell}">${escapeHtml(it.title)}${sub}</td>
      <td style="padding:12px 0 12px 16px;font-size:14px;color:#111827;font-weight:500;text-align:right;border-bottom:1px solid #f3f4f6;white-space:nowrap;vertical-align:top;${cell}">${money(it.lineTotal)}</td>
    </tr>`;
  }).join('');

  const taxRow = doc.taxRate > 0
    ? `<tr><td align="right" style="padding:4px 0;font-size:13px;color:#6b7280;${cell}">${escapeHtml(doc.taxLabel)} (${doc.taxRate}%)</td>
         <td align="right" style="padding:4px 0 4px 16px;font-size:13px;color:#111827;white-space:nowrap;${cell}">${money(doc.taxAmount)}</td></tr>`
    : '';

  const daysBlock = doc.days.length
    ? `<div style="margin:0 0 28px;">
        <p style="${label}${cell}">${escapeHtml(ui.days)}</p>
        <div>
          ${doc.days.map((d) => `<span style="display:inline-block;margin:0 6px 6px 0;padding:7px 12px;border-radius:8px;border:1px solid #e5e7eb;background:#ffffff;color:#111827;font-size:13px;font-weight:500;${cell}">${escapeHtml(dateFmt(d.date, doc.dateLocale, { weekday: 'short', day: 'numeric', month: 'short' }))}</span>`).join('')}
        </div>
      </div>`
    : '';

  const updatedNote = updated
    ? `<p style="margin:0 0 16px;padding:10px 14px;border-radius:8px;background:#fffbeb;border:1px solid #fde68a;font-size:14px;line-height:1.5;color:#92400e;${cell}">${escapeHtml(ui.updatedNote)}</p>`
    : '';
  const lead = updatedNote + (doc.message
    ? `<p style="margin:0 0 24px;font-size:15px;line-height:1.6;color:#4b5563;${cell}">${escapeHtml(doc.message).replace(/\n/g, '<br>')}</p>`
    : `<p style="margin:0 0 24px;font-size:15px;line-height:1.6;color:#4b5563;${cell}">${escapeHtml(ui.lead(doc.company.name))}</p>`);

  const offerTitle = doc.number ? `#${escapeHtml(doc.number)}` : escapeHtml(doc.title);

  const inner = `
${logo
    ? `<div style="margin:0 0 28px;"><img src="${escapeHtml(logo)}" alt="${company}" style="max-height:40px;max-width:160px;height:auto;display:block;" /></div>`
    : `<p style="margin:0 0 28px;font-size:15px;font-weight:600;color:#111827;${cell}">${company}</p>`
}
<p style="margin:0 0 6px;font-size:15px;color:#111827;${cell}">${escapeHtml(ui.hello)}${firstName ? ` ${firstName}` : ''},</p>
${lead}

<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 28px;border-collapse:separate;border:1px solid #e5e7eb;border-radius:10px;background:#ffffff;">
  <tr>
    <td style="padding:20px 22px;border-bottom:1px solid #e5e7eb;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
        <td style="vertical-align:top;">
          <p style="${label}${cell}">${escapeHtml(ui.doc)}</p>
          <p style="margin:0;font-size:20px;font-weight:600;color:#111827;line-height:1.25;${cell}">${offerTitle}</p>
        </td>
        <td align="right" style="vertical-align:top;">
          <p style="${label}${cell}">${escapeHtml(ui.total)}</p>
          <p style="margin:0;font-size:20px;font-weight:600;color:#111827;line-height:1.25;${cell}">${money(doc.total)}</p>
        </td>
      </tr></table>
    </td>
  </tr>
  <tr>
    <td style="padding:16px 22px;border-bottom:1px solid #e5e7eb;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
        <td width="50%" style="vertical-align:top;padding-right:12px;">
          <p style="${label}${cell}">${escapeHtml(ui.from)}</p>
          <p style="margin:0;font-size:14px;font-weight:500;color:#111827;${cell}">${company}</p>
        </td>
        <td width="50%" style="vertical-align:top;padding-left:12px;">
          <p style="${label}${cell}">${escapeHtml(ui.to)}</p>
          <p style="margin:0;font-size:14px;font-weight:500;color:#111827;${cell}">${escapeHtml(doc.client.name || '—')}</p>
        </td>
      </tr></table>
    </td>
  </tr>
  <tr>
    <td style="padding:16px 22px;border-bottom:1px solid #e5e7eb;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
        <td width="50%" style="vertical-align:top;padding-right:12px;">
          <p style="${label}${cell}">${escapeHtml(ui.date)}</p>
          <p style="margin:0;font-size:14px;color:#374151;${cell}">${escapeHtml(dateFmt(doc.sentAt || doc.createdAt, doc.dateLocale))}</p>
        </td>
        <td width="50%" style="vertical-align:top;padding-left:12px;">
          <p style="${label}${cell}">${escapeHtml(ui.validUntil)}</p>
          <p style="margin:0;font-size:14px;color:#374151;${cell}">${escapeHtml(doc.validUntil ? dateFmt(doc.validUntil, doc.dateLocale) : ui.forever)}</p>
        </td>
      </tr></table>
    </td>
  </tr>
  <tr>
    <td style="padding:8px 22px 4px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">
        <tr>
          <td style="padding:8px 0;font-size:11px;font-weight:600;color:#9ca3af;text-transform:uppercase;letter-spacing:0.04em;border-bottom:1px solid #e5e7eb;${cell}">${escapeHtml(ui.description)}</td>
          <td align="right" style="padding:8px 0;font-size:11px;font-weight:600;color:#9ca3af;text-transform:uppercase;letter-spacing:0.04em;border-bottom:1px solid #e5e7eb;width:110px;${cell}">${escapeHtml(ui.amount)}</td>
        </tr>
        ${rows}
      </table>
    </td>
  </tr>
  <tr>
    <td style="padding:12px 22px 20px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
        ${doc.taxRate > 0 ? `<tr><td align="right" style="padding:4px 0;font-size:13px;color:#6b7280;${cell}">${escapeHtml(ui.subtotal)}</td><td align="right" style="padding:4px 0 4px 16px;font-size:13px;color:#111827;white-space:nowrap;${cell}">${money(doc.subtotal)}</td></tr>` : ''}
        ${taxRow}
        <tr>
          <td align="right" style="padding:12px 0 0;font-size:14px;font-weight:600;color:#111827;border-top:1px solid #e5e7eb;${cell}">${escapeHtml(ui.total)}</td>
          <td align="right" style="padding:12px 0 0 16px;font-size:16px;font-weight:600;color:#111827;border-top:1px solid #e5e7eb;white-space:nowrap;${cell}">${money(doc.total)}</td>
        </tr>
      </table>
    </td>
  </tr>
</table>

${daysBlock}

${isPdf ? `<p style="margin:0 0 20px;font-size:14px;line-height:1.6;color:#374151;${cell}">${escapeHtml(ui.pdfHint)}</p>` : ''}

<div style="margin:0 0 28px;text-align:center;">
  <a href="${escapeHtml(link)}" style="display:inline-block;padding:12px 28px;background:${isPdf ? '#ffffff' : '#111827'};color:${isPdf ? '#111827' : '#ffffff'};border:1px solid ${isPdf ? '#e5e7eb' : '#111827'};text-decoration:none;border-radius:8px;font-size:14px;font-weight:600;${cell}">${escapeHtml(isPdf ? ui.ctaPdf : ui.cta)}</a>
  <p style="margin:14px 0 0;font-size:12px;line-height:1.5;color:#9ca3af;${cell}">${escapeHtml(ui.plainLink)}<br/><span style="color:#6b7280;word-break:break-all;">${escapeHtml(link)}</span></p>
</div>

<p style="margin:0;font-size:14px;line-height:1.55;color:#374151;${cell}">${escapeHtml(ui.signOff)}<br/><strong style="color:#111827;">${company}</strong></p>
${canReply ? `<p style="margin:20px 0 0;font-size:12px;line-height:1.5;color:#9ca3af;${cell}">${escapeHtml(ui.questions)}</p>` : ''}`;

  const html = `<!DOCTYPE html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#fafafa;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#fafafa;padding:32px 12px;">
  <tr><td align="center">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;border-collapse:separate;border-radius:12px;overflow:hidden;border:1px solid #e5e7eb;background:#ffffff;">
      <tr><td style="padding:32px 28px;${cell}font-size:15px;color:#111827;">
        ${inner}
        ${STANDARD_FOOTER_PLACEHOLDER}
      </td></tr>
    </table>
  </td></tr>
</table>
</body></html>`;

  const text = [
    `${ui.hello}${firstName ? ` ${doc.client.name.split(/\s+/)[0]}` : ''},`,
    '',
    ...(updated ? [ui.updatedNote, ''] : []),
    doc.message || ui.lead(doc.company.name),
    '',
    ...doc.items.map((it) => `${it.quantity !== 1 ? `${it.quantity} × ` : ''}${it.title} — ${moneyFmt(it.lineTotal, doc.currency, doc.moneyLocale)}`),
    '',
    `${ui.total}: ${moneyFmt(doc.total, doc.currency, doc.moneyLocale)}`,
    ...(doc.days.length ? ['', `${ui.days}: ${doc.days.map((d) => dateFmt(d.date, doc.dateLocale, { weekday: 'short', day: 'numeric', month: 'short' })).join(', ')}`] : []),
    '',
    ...(isPdf ? [ui.pdfHint, ''] : []),
    `${isPdf ? ui.ctaPdf : ui.cta}: ${link}`,
    ...(canReply ? ['', ui.questions] : []),
  ].join('\n');

  return { html, text, subject: (updated ? ui.updatedSubject : ui.subject)(doc.company.name, doc.number) };
}

function offerPdfFilename(doc) {
  const ui = EMAIL_UI[doc.locale] || EMAIL_UI.en;
  return `${ui.doc}${doc.number ? `-${doc.number}` : ''}.pdf`;
}

async function sendOfferEmail(offer, company, toOverride, { updated = false } = {}) {
  const to = String(toOverride || offer.client_email || offer.contact_email || '').trim();
  if (!to) return { sent: false, error: 'No email address' };
  const doc = buildDocument(offer, company);
  const lead = offer.lead_id
    ? (await pool.query('SELECT id, company_id FROM leads WHERE id = $1', [offer.lead_id])).rows[0]
    : null;
  const env = lead ? await threadEnvelope(pool, lead) : null;
  const { html, text, subject } = buildOfferEmail(doc, publicUrlFor(offer.token), { canReply: !!env?.replyTo, updated });
  const attachments = doc.delivery === 'pdf'
    ? [{ filename: offerPdfFilename(doc), content: await buildOfferPdf(doc), type: 'application/pdf' }]
    : undefined;
  await sendEmail({
    to,
    subject,
    html,
    text,
    attachments,
    companyId: offer.company_id,
    fromName: company?.name || undefined,
    replyTo: env?.replyTo || undefined,
    forceReplyTo: !!env?.replyTo,
    headers: env?.headers,
    // The standard footer says "do not reply" — wrong when replies land in the thread.
    skipFooter: !!env?.replyTo,
  });
  return { sent: true, to };
}

function pipelineLink(company, offerId) {
  const slug = company?.slug ? `/${company.slug}` : '';
  return `${getWebAppBaseUrl()}${slug}/pipeline?offer=${offerId}`;
}

async function notifyCompanyAccepted(offer, company, chosenDate) {
  const to = String(company?.email || '').trim();
  if (!to) return;
  const doc = buildDocument({ ...offer, status: 'accepted', accepted_date: chosenDate }, company);
  const ui = EMAIL_UI[doc.locale] || EMAIL_UI.en;
  const name = doc.client.name || '';
  const when = chosenDate ? `${ui.booked} ${dateFmt(chosenDate, doc.dateLocale, { weekday: 'long', day: 'numeric', month: 'long' })}` : '';
  const link = pipelineLink(company, offer.id);
  const html = `<div style="font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;font-size:15px;color:#111827;">
    <p style="margin:0 0 8px;"><strong>${escapeHtml(name)}</strong> ${escapeHtml(ui.acceptedBody)}${doc.number ? ` #${escapeHtml(doc.number)}` : ''}.</p>
    <p style="margin:0 0 8px;font-size:20px;font-weight:700;color:#193434;">${escapeHtml(moneyFmt(doc.total, doc.currency, doc.moneyLocale))}</p>
    ${when ? `<p style="margin:0 0 6px;color:#374151;">${escapeHtml(when)}</p>` : ''}
    <p style="margin:0 0 16px;color:#6b7280;font-size:13px;">${escapeHtml(ui.confirmHint)}</p>
    <a href="${escapeHtml(link)}" style="display:inline-block;padding:10px 20px;background:#193434;color:#fff;border-radius:8px;text-decoration:none;font-weight:600;font-size:14px;">${escapeHtml(ui.openInApp)}</a>
  </div>`;
  await sendEmail({
    to,
    subject: ui.acceptedSubject(name, doc.number),
    html,
    text: `${name} ${ui.acceptedBody}. ${when}\n${ui.confirmHint}\n${link}`.trim(),
    companyId: offer.company_id,
    skipFooter: true,
  });
}

async function notifyCompanyDeclined(offer, company, reason) {
  const to = String(company?.email || '').trim();
  if (!to) return;
  const doc = buildDocument(offer, company);
  const ui = EMAIL_UI[doc.locale] || EMAIL_UI.en;
  const name = doc.client.name || '';
  const link = pipelineLink(company, offer.id);
  const html = `<div style="font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;font-size:15px;color:#111827;">
    <p style="margin:0 0 8px;"><strong>${escapeHtml(name)}</strong> ${escapeHtml(ui.declinedBody)}${doc.number ? ` #${escapeHtml(doc.number)}` : ''}.</p>
    ${reason ? `<p style="margin:0 0 16px;padding:10px 14px;border-left:3px solid #e5e7eb;color:#374151;">${escapeHtml(reason)}</p>` : ''}
    <a href="${escapeHtml(link)}" style="display:inline-block;padding:10px 20px;background:#193434;color:#fff;border-radius:8px;text-decoration:none;font-weight:600;font-size:14px;">PathPilo</a>
  </div>`;
  await sendEmail({
    to,
    subject: ui.declinedSubject(name, doc.number),
    html,
    text: `${name} ${ui.declinedBody}. ${reason || ''}\n${link}`.trim(),
    companyId: offer.company_id,
    skipFooter: true,
  });
}

async function sendBookingConfirmedEmail(offer, company, jobDate) {
  const to = String(offer.client_email || offer.contact_email || '').trim();
  if (!to) return false;
  const doc = buildDocument(offer, company);
  const ui = EMAIL_UI[doc.locale] || EMAIL_UI.en;
  const firstName = escapeHtml(String(doc.client.name || '').split(/\s+/)[0] || '');
  const logo = absoluteLogoUrl(doc.company.logoUrl);
  const when = jobDate ? dateFmt(jobDate, doc.dateLocale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) : '';
  const where = doc.client.address.replace(/\n/g, ', ');
  const label = 'font-size:11px;font-weight:600;color:#6b7280;text-transform:uppercase;letter-spacing:0.06em;margin-bottom:4px;';
  const inner = `
${logo ? `<div style="margin:0 0 18px;"><img src="${escapeHtml(logo)}" alt="${escapeHtml(doc.company.name)}" style="max-height:48px;max-width:180px;height:auto;display:block;" /></div>` : ''}
<p style="margin:0 0 10px;font-size:16px;color:#111827;">${escapeHtml(ui.hello)}${firstName ? ` <strong>${firstName}</strong>` : ''},</p>
<p style="margin:0 0 20px;font-size:14px;line-height:1.6;color:#374151;">${escapeHtml(ui.confirmedLead)}</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:22px;border:1px solid #e5e7eb;border-radius:12px;">
  ${when ? `<tr><td style="padding:14px 18px;border-bottom:1px solid #f3f4f6;"><div style="${label}">${escapeHtml(ui.when)}</div><div style="font-size:15px;font-weight:700;color:#111827;">${escapeHtml(when)}</div></td></tr>` : ''}
  ${where ? `<tr><td style="padding:14px 18px;border-bottom:1px solid #f3f4f6;"><div style="${label}">${escapeHtml(ui.where)}</div><div style="font-size:14px;color:#111827;">${escapeHtml(where)}</div></td></tr>` : ''}
  <tr><td style="padding:14px 18px;"><div style="${label}">${escapeHtml(ui.total)}</div><div style="font-size:15px;font-weight:600;color:#111827;">${escapeHtml(moneyFmt(doc.total, doc.currency, doc.moneyLocale))}</div></td></tr>
</table>
<p style="margin:0;font-size:14px;line-height:1.55;color:#111827;">${escapeHtml(ui.signOff)}<br/><strong>${escapeHtml(doc.company.name)}</strong></p>`;
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"></head>
<body style="margin:0;padding:0;background:#f4f4f5;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f5;padding:24px 12px;"><tr><td align="center">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;border-radius:10px;border:1px solid #e4e4e7;background:#fff;">
    <tr><td style="padding:24px 22px;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;">${inner}${STANDARD_FOOTER_PLACEHOLDER}</td></tr>
  </table>
</td></tr></table></body></html>`;
  const lead = offer.lead_id
    ? (await pool.query('SELECT id, company_id FROM leads WHERE id = $1', [offer.lead_id])).rows[0]
    : null;
  const env = lead ? await threadEnvelope(pool, lead) : null;
  await sendEmail({
    to,
    subject: ui.confirmedSubject(doc.company.name),
    html,
    text: `${ui.confirmedLead}\n${when}\n${where}`.trim(),
    companyId: offer.company_id,
    fromName: company?.name || undefined,
    replyTo: env?.replyTo || undefined,
    forceReplyTo: !!env?.replyTo,
    skipFooter: !!env?.replyTo,
  });
  return true;
}

function notificationMeta(offer, extra = {}) {
  return {
    name: recipientName(offer) || offer.contact_name || '',
    number: formatNumber(offer.offer_number),
    total: computeTotals(parseJsonArray(offer.items), offer.tax_rate).total,
    ...extra,
  };
}

// ── Authenticated routes ────────────────────────────────────────────────────
router.use(authenticateToken);

function readBody(body, existing) {
  const pick = (key, fallback) => (body[key] !== undefined ? body[key] : fallback);
  return {
    client_id: pick('client_id', existing?.client_id ?? null) || null,
    contact_name: String(pick('contact_name', existing?.contact_name ?? '') || '').trim() || null,
    contact_email: String(pick('contact_email', existing?.contact_email ?? '') || '').trim() || null,
    contact_phone: String(pick('contact_phone', existing?.contact_phone ?? '') || '').trim() || null,
    address: pick('address', existing?.address ?? null) || null,
    zip_code: pick('zip_code', existing?.zip_code ?? null) || null,
    city: pick('city', existing?.city ?? null) || null,
    state: String(pick('state', existing?.state ?? '') || '').trim().slice(0, 40) || null,
    lat: Number.isFinite(Number(pick('lat', existing?.lat))) && pick('lat', existing?.lat) != null ? Number(pick('lat', existing?.lat)) : null,
    lng: Number.isFinite(Number(pick('lng', existing?.lng))) && pick('lng', existing?.lng) != null ? Number(pick('lng', existing?.lng)) : null,
    message: String(pick('message', existing?.message ?? '') || '').trim() || null,
    delivery: pick('delivery', existing?.delivery ?? 'online') === 'pdf' ? 'pdf' : 'online',
  };
}

router.post('/', async (req, res) => {
  try {
    await ensureOffersSchema();
    const companyAccess = getActiveCompanyId(req);
    if (companyAccess.error) return res.status(companyAccess.status).json({ error: companyAccess.error });
    const { companyId } = companyAccess;

    const body = req.body || {};
    const items = sanitizeItems(body.items);
    if (!items || items.length === 0) return res.status(400).json({ error: 'Add at least one item' });
    const dates = sanitizeProposedDates(body.proposed_dates);
    if (dates == null) return res.status(400).json({ error: 'Invalid dates' });

    const fields = readBody(body, null);
    if (!fields.client_id && !fields.contact_name) {
      return res.status(400).json({ error: 'Pick a client or add a name' });
    }
    if (fields.client_id) {
      const check = await pool.query('SELECT id FROM clients WHERE id = $1 AND company_id = $2', [fields.client_id, companyId]);
      if (check.rows.length === 0) return res.status(404).json({ error: 'Client not found' });
    }
    let leadId = null;
    if (body.lead_id != null && body.lead_id !== '') {
      const check = await pool.query('SELECT id FROM leads WHERE id = $1 AND company_id = $2', [body.lead_id, companyId]);
      if (check.rows.length === 0) return res.status(404).json({ error: 'Lead not found' });
      leadId = check.rows[0].id;
    } else {
      let client = null;
      if (fields.client_id) {
        client = (await pool.query(
          'SELECT name AS client_name, last_name AS client_last_name, email AS client_email, phone AS client_phone FROM clients WHERE id = $1',
          [fields.client_id]
        )).rows[0] || null;
      }
      leadId = await createOfferLead(pool, companyId, { ...fields, ...(client || {}) });
    }

    const taxRate = sanitizeTaxRate(body.tax_rate, 0);
    const totals = computeTotals(items, taxRate);
    const validUntil = resolveValidUntil(body.valid_until, { fallbackDefault: true });
    const title = String(body.title || items[0].title).trim().slice(0, 200);
    const status = body.status === 'sent' ? 'sent' : 'draft';

    const numberRes = await pool.query(
      'SELECT COALESCE(MAX(offer_number), 0) + 1 AS next FROM offers WHERE company_id = $1',
      [companyId]
    );
    const offerNumber = Number(numberRes.rows[0]?.next) || 1;
    const token = crypto.randomBytes(24).toString('hex');

    const result = await pool.query(
      `INSERT INTO offers
         (company_id, client_id, token, status, title, message,
          contact_name, contact_email, contact_phone,
          address, zip_code, city, lat, lng,
          service_minutes, price, items, proposed_dates,
          offer_number, tax_rate, valid_until, sent_at, lead_id, state, delivery)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17::jsonb,$18::jsonb,$19,$20,$21,
               CASE WHEN $22::boolean THEN NOW() ELSE NULL END, $23, $24, $25)
       RETURNING *`,
      [
        companyId, fields.client_id, token, status, title, fields.message,
        fields.contact_name, fields.contact_email, fields.contact_phone,
        fields.address, fields.zip_code, fields.city, fields.lat, fields.lng,
        totals.minutes || null, totals.total, JSON.stringify(items), JSON.stringify(dates),
        offerNumber, taxRate, validUntil, status === 'sent', leadId, fields.state, fields.delivery,
      ]
    );

    await advanceLead(pool, companyId, leadId, 'quoted', fields.client_id);
    await markActivity(pool, leadId);
    let offer = await loadOffer(companyId, result.rows[0].id);
    if (offer.status === 'sent') {
      const channel = MANUAL_CHANNELS.includes(body.sent_via) ? body.sent_via : 'other';
      await pool.query('UPDATE offers SET last_sent_at = sent_at, sent_via = $2 WHERE id = $1', [offer.id, channel]);
      await recordRevision(offer, await loadCompany(companyId), { channel });
      offer = await loadOffer(companyId, offer.id);
    }
    res.status(201).json({ offer: listRow(offer) });
  } catch (error) {
    console.error('Error creating offer:', error);
    res.status(500).json({ error: 'Failed to create offer' });
  }
});

router.get('/', async (req, res) => {
  try {
    await ensureOffersSchema();
    const companyAccess = getActiveCompanyId(req);
    if (companyAccess.error) return res.status(companyAccess.status).json({ error: companyAccess.error });

    // ?all=1 includes withdrawn and archived offers (the pipeline's archive).
    const params = [companyAccess.companyId];
    let where = req.query.all === '1'
      ? 'o.company_id = $1'
      : 'o.company_id = $1 AND o.status != \'revoked\' AND o.archived_at IS NULL';
    if (req.query.client_id) {
      params.push(parseInt(String(req.query.client_id), 10));
      where += ` AND o.client_id = $${params.length}`;
    }

    const result = await pool.query(
      `${OFFER_SELECT}
       WHERE ${where}
       ORDER BY o.created_at DESC
       LIMIT 2000`,
      params
    );
    res.json({ offers: result.rows.map(listRow) });
  } catch (error) {
    console.error('Error listing offers:', error);
    res.status(500).json({ error: 'Failed to list offers' });
  }
});

router.get('/:id', async (req, res) => {
  try {
    await ensureOffersSchema();
    const companyAccess = getActiveCompanyId(req);
    if (companyAccess.error) return res.status(companyAccess.status).json({ error: companyAccess.error });
    const offer = await loadOffer(companyAccess.companyId, req.params.id);
    if (!offer) return res.status(404).json({ error: 'Offer not found' });
    const company = await loadCompany(companyAccess.companyId);
    res.json({ offer: listRow(offer), document: buildDocument(offer, company) });
  } catch (error) {
    console.error('Error fetching offer:', error);
    res.status(500).json({ error: 'Failed to fetch offer' });
  }
});

router.patch('/:id', async (req, res) => {
  try {
    await ensureOffersSchema();
    const companyAccess = getActiveCompanyId(req);
    if (companyAccess.error) return res.status(companyAccess.status).json({ error: companyAccess.error });
    const existing = await loadOffer(companyAccess.companyId, req.params.id);
    if (!existing) return res.status(404).json({ error: 'Offer not found' });
    if (LOCKED_STATUSES.includes(existing.status)) return res.status(409).json(LOCKED_ERROR);
    const company = await loadCompany(companyAccess.companyId);
    await ensureBaselineRevision(existing, company);

    const body = req.body || {};
    const items = body.items !== undefined ? sanitizeItems(body.items) : parseJsonArray(existing.items);
    if (!items || items.length === 0) return res.status(400).json({ error: 'Add at least one item' });
    const dates = body.proposed_dates !== undefined
      ? sanitizeProposedDates(body.proposed_dates)
      : parseJsonArray(existing.proposed_dates);
    if (dates == null) return res.status(400).json({ error: 'Invalid dates' });

    const fields = readBody(body, existing);
    if (!fields.client_id && !fields.contact_name) {
      return res.status(400).json({ error: 'Pick a client or add a name' });
    }
    const taxRate = body.tax_rate !== undefined ? sanitizeTaxRate(body.tax_rate, 0) : Number(existing.tax_rate) || 0;
    const totals = computeTotals(items, taxRate);
    const validUntil = body.valid_until !== undefined
      ? resolveValidUntil(body.valid_until)
      : existing.valid_until;
    // Only /send and /mark-sent put an offer out; an edit never does.
    const status = existing.status;

    await pool.query(
      `UPDATE offers SET
         client_id = $1, title = $2, message = $3,
         contact_name = $4, contact_email = $5, contact_phone = $6,
         address = $7, zip_code = $8, city = $9, lat = $10, lng = $11,
         service_minutes = $12, price = $13, items = $14::jsonb, proposed_dates = $15::jsonb,
         tax_rate = $16, valid_until = $17, status = $18::text,
         sent_at = CASE WHEN $18::text = 'sent' AND sent_at IS NULL THEN NOW() ELSE sent_at END,
         declined_at = CASE WHEN $18::text = 'declined' THEN declined_at ELSE NULL END,
         state = $21, delivery = $22,
         updated_at = NOW()
       WHERE id = $19 AND company_id = $20`,
      [
        fields.client_id, String(body.title || items[0].title).slice(0, 200), fields.message,
        fields.contact_name, fields.contact_email, fields.contact_phone,
        fields.address, fields.zip_code, fields.city, fields.lat, fields.lng,
        totals.minutes || null, totals.total, JSON.stringify(items), JSON.stringify(dates),
        taxRate, validUntil, status,
        existing.id, companyAccess.companyId, fields.state, fields.delivery,
      ]
    );
    let offer = await loadOffer(companyAccess.companyId, existing.id);
    // A sent offer's link shows the change straight away, so it is a new version even before it's emailed.
    if (offer.status === 'sent') {
      await recordRevision(offer, company);
      offer = await loadOffer(companyAccess.companyId, existing.id);
    }
    res.json({ offer: listRow(offer) });
  } catch (error) {
    console.error('Error updating offer:', error);
    res.status(500).json({ error: 'Failed to update offer' });
  }
});

router.post('/:id/send', async (req, res) => {
  try {
    await ensureOffersSchema();
    const companyAccess = getActiveCompanyId(req);
    if (companyAccess.error) return res.status(companyAccess.status).json({ error: companyAccess.error });
    const offer = await loadOffer(companyAccess.companyId, req.params.id);
    if (!offer) return res.status(404).json({ error: 'Offer not found' });
    if (LOCKED_STATUSES.includes(offer.status)) return res.status(409).json(LOCKED_ERROR);

    const toOverride = String(req.body?.to || '').trim().slice(0, 255) || null;
    if (toOverride && !EMAIL_RE.test(toOverride)) return res.status(400).json({ error: 'That email address does not look right', code: 'bad_email' });
    if (!toOverride && !String(offer.client_email || offer.contact_email || '').trim()) {
      return res.status(400).json({ error: 'Add an email address to send the offer', code: 'no_email' });
    }
    const company = await loadCompany(companyAccess.companyId);
    await ensureBaselineRevision(offer, company);
    const last = await latestRevision(offer.id);
    const contentChanged = !last || last.fingerprint !== offerFingerprint(offer);
    const nextVersion = contentChanged ? (last?.version || 0) + 1 : last.version;
    const sentAt = offer.sent_at || new Date();
    let result;
    try {
      result = await sendOfferEmail(
        { ...offer, sent_at: sentAt, contact_email: toOverride || offer.contact_email },
        company,
        toOverride,
        { updated: nextVersion > 1 }
      );
    } catch (err) {
      console.error('Error sending offer email:', err?.message || err);
      return res.status(502).json({ error: 'Email could not be sent' });
    }
    if (!result.sent) return res.status(400).json({ error: result.error });

    await pool.query(
      `UPDATE offers SET status = 'sent', sent_at = COALESCE(sent_at, NOW()), last_sent_at = NOW(),
              declined_at = NULL, archived_at = NULL, updated_at = NOW(),
              contact_email = COALESCE($2, contact_email), sent_via = 'email', sent_to = $3
       WHERE id = $1`,
      [offer.id, toOverride, result.to]
    );
    await saveRecipientEmail(offer, result.to, req.body?.save_to_client === true);
    const sent = await loadOffer(companyAccess.companyId, offer.id);
    await recordRevision(sent, company, { emailedTo: result.to });
    await advanceLead(pool, companyAccess.companyId, offer.lead_id, 'quoted', offer.client_id);
    await markActivity(pool, offer.lead_id);
    const updated = await loadOffer(companyAccess.companyId, offer.id);
    res.json({ offer: listRow(updated), emailed: result.to });
  } catch (error) {
    console.error('Error sending offer:', error);
    res.status(500).json({ error: 'Failed to send offer' });
  }
});

/** The user got the offer to the client another way (their own email, a text, in person) and logs it. */
router.post('/:id/mark-sent', async (req, res) => {
  try {
    await ensureOffersSchema();
    const companyAccess = getActiveCompanyId(req);
    if (companyAccess.error) return res.status(companyAccess.status).json({ error: companyAccess.error });
    const offer = await loadOffer(companyAccess.companyId, req.params.id);
    if (!offer) return res.status(404).json({ error: 'Offer not found' });
    if (LOCKED_STATUSES.includes(offer.status)) return res.status(409).json(LOCKED_ERROR);
    const channel = String(req.body?.channel || '');
    if (!MANUAL_CHANNELS.includes(channel)) return res.status(400).json({ error: 'Pick how you sent it' });
    const to = String(req.body?.to || '').trim().slice(0, 255) || null;

    const company = await loadCompany(companyAccess.companyId);
    await ensureBaselineRevision(offer, company);
    await pool.query(
      `UPDATE offers SET status = 'sent', sent_at = COALESCE(sent_at, NOW()), last_sent_at = NOW(),
              declined_at = NULL, archived_at = NULL, updated_at = NOW(), sent_via = $2, sent_to = $3
       WHERE id = $1`,
      [offer.id, channel, to]
    );
    if (channel === 'own_email' && to && EMAIL_RE.test(to)) await saveRecipientEmail(offer, to, req.body?.save_to_client === true);
    const sent = await loadOffer(companyAccess.companyId, offer.id);
    await recordRevision(sent, company, { channel });
    await advanceLead(pool, companyAccess.companyId, offer.lead_id, 'quoted', offer.client_id);
    await markActivity(pool, offer.lead_id);
    res.json({ offer: listRow(await loadOffer(companyAccess.companyId, offer.id)) });
  } catch (error) {
    console.error('Error marking offer sent:', error);
    res.status(500).json({ error: 'Failed to mark the offer as sent' });
  }
});

router.delete('/:id', async (req, res) => {
  try {
    await ensureOffersSchema();
    const companyAccess = getActiveCompanyId(req);
    if (companyAccess.error) return res.status(companyAccess.status).json({ error: companyAccess.error });
    // Accepted offers can be withdrawn too (after a corrected duplicate went out); a job they booked stays.
    const result = await pool.query(
      `UPDATE offers SET status = 'revoked', updated_at = NOW()
       WHERE id = $1 AND company_id = $2 AND status != 'revoked'
       RETURNING id`,
      [req.params.id, companyAccess.companyId]
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'Offer not found or already withdrawn' });
    res.json({ deleted: true });
  } catch (error) {
    console.error('Error deleting offer:', error);
    res.status(500).json({ error: 'Failed to delete offer' });
  }
});

/** A new draft with the same content, in the same conversation. */
router.post('/:id/duplicate', async (req, res) => {
  try {
    await ensureOffersSchema();
    const companyAccess = getActiveCompanyId(req);
    if (companyAccess.error) return res.status(companyAccess.status).json({ error: companyAccess.error });
    const { companyId } = companyAccess;
    const source = await loadOffer(companyId, req.params.id);
    if (!source) return res.status(404).json({ error: 'Offer not found' });

    const today = ymd(new Date());
    const dates = parseJsonArray(source.proposed_dates).filter((d) => d?.date && d.date >= today);
    const numberRes = await pool.query(
      'SELECT COALESCE(MAX(offer_number), 0) + 1 AS next FROM offers WHERE company_id = $1',
      [companyId]
    );
    const result = await pool.query(
      `INSERT INTO offers
         (company_id, client_id, lead_id, token, status, title, message,
          contact_name, contact_email, contact_phone, address, zip_code, city, lat, lng, state,
          service_minutes, price, items, proposed_dates, offer_number, tax_rate, valid_until,
          delivery, replaces_offer_id)
       VALUES ($1,$2,$3,$4,'draft',$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18::jsonb,$19::jsonb,$20,$21,$22,$23,$24)
       RETURNING id`,
      [
        companyId, source.client_id, source.lead_id, crypto.randomBytes(24).toString('hex'),
        source.title, source.message,
        source.contact_name, source.contact_email, source.contact_phone,
        source.address, source.zip_code, source.city, source.lat, source.lng, source.state,
        source.service_minutes, source.price, JSON.stringify(parseJsonArray(source.items)), JSON.stringify(dates),
        Number(numberRes.rows[0]?.next) || 1, source.tax_rate,
        resolveValidUntil(undefined, { fallbackDefault: true }),
        source.delivery || 'online', source.id,
      ]
    );
    await markActivity(pool, source.lead_id);
    const offer = await loadOffer(companyId, result.rows[0].id);
    res.status(201).json({ offer: listRow(offer) });
  } catch (error) {
    console.error('Error duplicating offer:', error);
    res.status(500).json({ error: 'Failed to duplicate offer' });
  }
});

router.get('/:id/revisions', async (req, res) => {
  try {
    await ensureOffersSchema();
    const companyAccess = getActiveCompanyId(req);
    if (companyAccess.error) return res.status(companyAccess.status).json({ error: companyAccess.error });
    const result = await pool.query(
      `SELECT version, emailed_to, emailed_at, channel, sent_at, created_at, document
       FROM offer_revisions WHERE offer_id = $1 AND company_id = $2
       ORDER BY version DESC`,
      [req.params.id, companyAccess.companyId]
    );
    res.json({ revisions: result.rows });
  } catch (error) {
    console.error('Error listing offer revisions:', error);
    res.status(500).json({ error: 'Failed to load versions' });
  }
});

/**
 * Final admin check. With a pending job: books it (automations + client email).
 * Without one (accepted with no day): links the job the admin just created.
 */
router.post('/:id/confirm', async (req, res) => {
  try {
    await ensureOffersSchema();
    const companyAccess = getActiveCompanyId(req);
    if (companyAccess.error) return res.status(companyAccess.status).json({ error: companyAccess.error });
    const { companyId } = companyAccess;
    const offer = await loadOffer(companyId, req.params.id);
    if (!offer) return res.status(404).json({ error: 'Offer not found' });
    if (offer.status !== 'accepted') return res.status(409).json({ error: 'Only accepted offers can be confirmed' });
    if (offer.confirmed_at) {
      return res.json({ offer: listRow(offer), alreadyConfirmed: true });
    }

    const jobGone = !offer.job_status || ['deleted', 'cancelled'].includes(offer.job_status);
    let jobId = offer.created_job_id && !jobGone ? offer.created_job_id : null;
    const fromOffer = !!jobId;
    if (!jobId) {
      const linkId = parseInt(String(req.body?.job_id || ''), 10);
      if (!Number.isFinite(linkId)) return res.status(400).json({ error: 'Schedule a job first' });
      const check = await pool.query('SELECT id FROM jobs WHERE id = $1 AND company_id = $2', [linkId, companyId]);
      if (check.rows.length === 0) return res.status(404).json({ error: 'Job not found' });
      jobId = linkId;
    }

    const jobRes = await pool.query(
      `UPDATE jobs SET booking_status = NULL, offer_id = $3, updated_at = NOW()
       WHERE id = $1 AND company_id = $2
       RETURNING id, scheduled_date, booking_status`,
      [jobId, companyId, offer.id]
    );
    const job = jobRes.rows[0];
    if (!job) return res.status(404).json({ error: 'Job not found' });

    await pool.query(
      `UPDATE offers SET confirmed_at = NOW(), created_job_id = $2, updated_at = NOW() WHERE id = $1`,
      [offer.id, jobId]
    );
    await advanceLead(pool, companyId, offer.lead_id, 'won', offer.client_id);

    // Reminders now apply; our own confirmation replaces the generic "job created" email.
    const notify = req.body?.notify !== false && fromOffer;
    await scheduleAutomationSendsForJob(pool, companyId, jobId);
    let emailed = false;
    if (notify) {
      const company = await loadCompany(companyId);
      emailed = await sendBookingConfirmedEmail(offer, company, job.scheduled_date).catch((e) => {
        console.warn('[offers] confirmation email failed:', e?.message || e);
        return false;
      });
      if (emailed) {
        await pool.query(
          `DELETE FROM scheduled_automation_sends
           WHERE job_id = $1 AND company_id = $2 AND automation_key = 'email_job_created'`,
          [jobId, companyId]
        ).catch(() => {});
      }
    }

    mapTool.invalidateCompany(companyId);
    await markActivity(pool, offer.lead_id);
    const updated = await loadOffer(companyId, offer.id);
    res.json({ offer: listRow(updated), emailed });
  } catch (error) {
    console.error('Error confirming offer:', error);
    res.status(500).json({ error: 'Failed to confirm booking' });
  }
});

router.post('/:id/archive', async (req, res) => {
  try {
    await ensureOffersSchema();
    const companyAccess = getActiveCompanyId(req);
    if (companyAccess.error) return res.status(companyAccess.status).json({ error: companyAccess.error });
    const result = await pool.query(
      `UPDATE offers SET archived_at = NOW(), updated_at = NOW()
       WHERE id = $1 AND company_id = $2
         AND NOT (status = 'accepted' AND confirmed_at IS NULL)
       RETURNING id`,
      [req.params.id, companyAccess.companyId]
    );
    if (result.rows.length === 0) {
      return res.status(409).json({ error: 'Confirm or cancel the booking before archiving' });
    }
    const offer = await loadOffer(companyAccess.companyId, req.params.id);
    res.json({ offer: listRow(offer) });
  } catch (error) {
    console.error('Error archiving offer:', error);
    res.status(500).json({ error: 'Failed to archive offer' });
  }
});

router.post('/:id/restore', async (req, res) => {
  try {
    await ensureOffersSchema();
    const companyAccess = getActiveCompanyId(req);
    if (companyAccess.error) return res.status(companyAccess.status).json({ error: companyAccess.error });
    const result = await pool.query(
      `UPDATE offers
       SET archived_at = NULL,
           status = CASE WHEN status = 'revoked' THEN 'draft' ELSE status END,
           updated_at = NOW()
       WHERE id = $1 AND company_id = $2
       RETURNING id`,
      [req.params.id, companyAccess.companyId]
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'Offer not found' });
    const offer = await loadOffer(companyAccess.companyId, req.params.id);
    res.json({ offer: listRow(offer) });
  } catch (error) {
    console.error('Error restoring offer:', error);
    res.status(500).json({ error: 'Failed to restore offer' });
  }
});

// ── Public token routes ─────────────────────────────────────────────────────

async function findOfferByToken(token) {
  await ensureOffersSchema();
  const result = await pool.query(
    `SELECT o.*, c.name AS client_name, c.last_name AS client_last_name,
            c.email AS client_email, c.phone AS client_phone
     FROM offers o
     LEFT JOIN clients c ON c.id = o.client_id
     WHERE o.token = $1`,
    [token]
  );
  return result.rows[0] || null;
}

publicRouter.get('/:token', async (req, res) => {
  try {
    const offer = await findOfferByToken(String(req.params.token));
    if (!offer || offer.status === 'revoked') return res.status(404).json({ error: 'Offer not found' });

    const company = await loadCompany(offer.company_id);
    if (req.query.preview !== '1' && offer.status === 'draft') {
      // The user shared a draft's link without marking it sent; the client has it now.
      const flipped = await pool.query(
        `UPDATE offers SET status = 'sent', sent_at = COALESCE(sent_at, NOW()), last_sent_at = NOW(),
                viewed_at = NOW(), sent_via = 'link', updated_at = NOW()
         WHERE id = $1 AND status = 'draft' RETURNING id`,
        [offer.id]
      );
      if (flipped.rows.length) {
        const sent = await findOfferByToken(offer.token);
        await recordRevision(sent, company, { channel: 'link' });
        await pool.query('UPDATE offers SET viewed_at = NOW() WHERE id = $1', [offer.id]);
        await markActivity(pool, offer.lead_id);
        Object.assign(offer, sent);
      }
    } else if (req.query.preview !== '1' && !offer.viewed_at && offer.status === 'sent') {
      await pool.query(
        'UPDATE offers SET viewed_at = NOW() WHERE id = $1 AND viewed_at IS NULL',
        [offer.id]
      );
    }
    res.json({ document: buildDocument(offer, company) });
  } catch (error) {
    console.error('Error fetching public offer:', error);
    res.status(500).json({ error: 'Failed to fetch offer' });
  }
});

/** Accepts an offer: creates the client if needed and a *pending* job on the chosen day. */
async function acceptOfferCore(offer, chosen) {
    const items = parseJsonArray(offer.items).map(normalizeItem);

    // Schema DDL takes table locks; running it inside the transaction below deadlocks against our own inserts.
    if (chosen) await ensureItemCatalogSchema(pool);

    const dbClient = await pool.connect();
    let jobId = null;
    let clientId = offer.client_id;
    try {
      await dbClient.query('BEGIN');

      if (!clientId) {
        const clientResult = await dbClient.query(
          `INSERT INTO clients
             (company_id, name, client_type, address, zip_code, city, email, phone, lat, lng, state)
           VALUES ($1, $2, 'person', $3, $4, $5, $6, $7, $8, $9, $10)
           RETURNING id`,
          [
            offer.company_id, offer.contact_name || 'New client',
            offer.address, offer.zip_code, offer.city,
            offer.contact_email, offer.contact_phone,
            offer.lat, offer.lng, offer.state || null,
          ]
        );
        clientId = clientResult.rows[0].id;
      }

      if (chosen) {
        const assignedUserId = chosen.user_id || null;
        const maxSortResult = await dbClient.query(
          `SELECT COALESCE(MAX(sort_order), 0) AS max_sort FROM jobs
           WHERE company_id = $1
             AND scheduled_date IS NOT DISTINCT FROM $2
             AND assigned_user_id IS NOT DISTINCT FROM $3`,
          [offer.company_id, chosen.date, assignedUserId]
        );
        const nextSortOrder = (maxSortResult.rows[0]?.max_sort || 0) + 1;

        const jobResult = await dbClient.query(
          `INSERT INTO jobs
             (company_id, client_id, assigned_user_id, title, scheduled_date, sort_order, lat, lng,
              booking_status, offer_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'pending', $9)
           RETURNING id`,
          [
            offer.company_id, clientId, assignedUserId,
            offer.title || items[0]?.title || 'Offer',
            chosen.date, nextSortOrder, offer.lat, offer.lng, offer.id,
          ]
        );
        jobId = jobResult.rows[0].id;

        for (const it of items) {
          if (it.service_id) {
            await dbClient.query(
              `INSERT INTO job_services (job_id, service_id, custom_price, custom_duration_minutes, quantity, status)
               VALUES ($1, $2, $3, $4, $5, 'scheduled')`,
              [jobId, it.service_id, it.unit_price, it.duration_minutes, it.quantity]
            );
          } else {
            await dbClient.query(
              `INSERT INTO job_services (job_id, custom_title, custom_price, custom_duration_minutes, quantity, status)
               VALUES ($1, $2, $3, $4, $5, 'scheduled')`,
              [jobId, it.title, it.unit_price, it.duration_minutes, it.quantity]
            );
          }
        }
        await setJobAutoTitleIfEmpty(dbClient, jobId);
      }

      await dbClient.query(
        `UPDATE offers
         SET status = 'accepted', accepted_date = $1, accepted_user_id = $2,
             created_job_id = $3, client_id = $4, accepted_at = NOW(),
             viewed_at = COALESCE(viewed_at, NOW()), updated_at = NOW()
         WHERE id = $5`,
        [chosen?.date || null, chosen?.user_id || null, jobId, clientId, offer.id]
      );
      await dbClient.query('COMMIT');
    } catch (err) {
      await dbClient.query('ROLLBACK');
      throw err;
    } finally {
      dbClient.release();
    }

    mapTool.invalidateCompany(offer.company_id);
    await advanceLead(pool, offer.company_id, offer.lead_id, 'quoted', clientId);
    return { jobId, clientId };
}

function isPastValid(offer) {
  return !!offer.valid_until
    && String(offer.valid_until instanceof Date ? ymd(offer.valid_until) : offer.valid_until).slice(0, 10) < ymd(new Date());
}

publicRouter.post('/:token/accept', async (req, res) => {
  try {
    const offer = await findOfferByToken(String(req.params.token));
    if (!offer || offer.status === 'revoked') return res.status(404).json({ error: 'Offer not found' });
    if (offer.status === 'accepted') {
      return res.status(409).json({ error: 'Offer already accepted', accepted_date: offer.accepted_date });
    }
    if (offer.delivery === 'pdf') return res.status(409).json({ error: 'Reply to the email to accept this offer' });
    if (isPastValid(offer)) return res.status(410).json({ error: 'This offer has expired' });

    const proposed = parseJsonArray(offer.proposed_dates);
    let chosen = null;
    if (proposed.length > 0) {
      const chosenDate = String(req.body?.date || '').slice(0, 10);
      chosen = proposed.find((d) => d.date === chosenDate) || null;
      if (!chosen) return res.status(400).json({ error: 'Pick one of the suggested days' });
    }

    const { jobId } = await acceptOfferCore(offer, chosen);
    await markClientActivity(pool, offer.lead_id, 'offer.accepted');
    createNotification(pool, {
      companyId: offer.company_id,
      type: 'offer.accepted',
      entityType: 'offer',
      entityId: offer.id,
      meta: notificationMeta(offer, { date: chosen?.date || null, job_id: jobId }),
    });
    loadCompany(offer.company_id)
      .then((company) => notifyCompanyAccepted(offer, company, chosen?.date || null))
      .catch((e) => console.warn('[offers] accept notify failed:', e?.message || e));

    res.json({ accepted: true, date: chosen?.date || null });
  } catch (error) {
    console.error('Error accepting offer:', error);
    res.status(500).json({ error: 'Failed to accept offer' });
  }
});

/** PDF offers (and phone answers): the admin records the client's yes. Any day may be used. */
router.post('/:id/mark-accepted', async (req, res) => {
  try {
    await ensureOffersSchema();
    const companyAccess = getActiveCompanyId(req);
    if (companyAccess.error) return res.status(companyAccess.status).json({ error: companyAccess.error });
    const offer = await loadOffer(companyAccess.companyId, req.params.id);
    if (!offer || offer.status === 'revoked') return res.status(404).json({ error: 'Offer not found' });
    if (offer.status === 'accepted') return res.status(409).json({ error: 'Offer already accepted' });

    const date = sanitizeDate(req.body?.date);
    const proposed = parseJsonArray(offer.proposed_dates);
    const chosen = date
      ? proposed.find((d) => d.date === date) || { date, user_id: null }
      : null;
    await acceptOfferCore(offer, chosen);
    await markActivity(pool, offer.lead_id);
    const updated = await loadOffer(companyAccess.companyId, offer.id);
    res.json({ offer: listRow(updated) });
  } catch (error) {
    console.error('Error marking offer accepted:', error);
    res.status(500).json({ error: 'Failed to accept offer' });
  }
});

router.get('/:id/pdf', async (req, res) => {
  try {
    await ensureOffersSchema();
    const companyAccess = getActiveCompanyId(req);
    if (companyAccess.error) return res.status(companyAccess.status).json({ error: companyAccess.error });
    const offer = await loadOffer(companyAccess.companyId, req.params.id);
    if (!offer) return res.status(404).json({ error: 'Offer not found' });
    const doc = buildDocument(offer, await loadCompany(companyAccess.companyId));
    const pdf = await buildOfferPdf(doc);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `${req.query.inline === '1' ? 'inline' : 'attachment'}; filename="${offerPdfFilename(doc)}"`);
    res.send(pdf);
  } catch (error) {
    console.error('Error building offer PDF:', error);
    res.status(500).json({ error: 'Failed to build PDF' });
  }
});

publicRouter.get('/:token/pdf', async (req, res) => {
  try {
    const offer = await findOfferByToken(String(req.params.token));
    if (!offer || offer.status === 'revoked') return res.status(404).json({ error: 'Offer not found' });
    const doc = buildDocument(offer, await loadCompany(offer.company_id));
    const pdf = await buildOfferPdf(doc);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${offerPdfFilename(doc)}"`);
    res.send(pdf);
  } catch (error) {
    console.error('Error building public offer PDF:', error);
    res.status(500).json({ error: 'Failed to build PDF' });
  }
});

publicRouter.post('/:token/decline', async (req, res) => {
  try {
    const offer = await findOfferByToken(String(req.params.token));
    if (!offer || offer.status === 'revoked') return res.status(404).json({ error: 'Offer not found' });
    if (offer.status === 'accepted') return res.status(409).json({ error: 'Offer already accepted' });
    if (offer.status === 'declined') return res.json({ declined: true });

    const reason = String(req.body?.reason || '').trim().slice(0, 1000) || null;
    await pool.query(
      `UPDATE offers SET status = 'declined', declined_at = NOW(), decline_reason = $2,
              viewed_at = COALESCE(viewed_at, NOW()), updated_at = NOW()
       WHERE id = $1`,
      [offer.id, reason]
    );
    await markClientActivity(pool, offer.lead_id, 'offer.declined');
    createNotification(pool, {
      companyId: offer.company_id,
      type: 'offer.declined',
      entityType: 'offer',
      entityId: offer.id,
      meta: notificationMeta(offer, { reason }),
    });
    loadCompany(offer.company_id)
      .then((company) => notifyCompanyDeclined(offer, company, reason))
      .catch((e) => console.warn('[offers] decline notify failed:', e?.message || e));

    res.json({ declined: true });
  } catch (error) {
    console.error('Error declining offer:', error);
    res.status(500).json({ error: 'Failed to decline offer' });
  }
});

module.exports = router;
module.exports.publicRouter = publicRouter;
module.exports.ensureOffersSchema = ensureOffersSchema;
module.exports.OFFER_SELECT = OFFER_SELECT;
module.exports.listRow = listRow;
module.exports.loadCompany = loadCompany;
module.exports.buildDocument = buildDocument;
module.exports.publicUrlFor = publicUrlFor;

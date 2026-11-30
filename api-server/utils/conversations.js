/**
 * Request conversations. Every lead is a thread: the request itself, messages
 * in both directions (lead_messages) and the offers made for it (offers.lead_id).
 *
 * Clients answer by replying to the email (Reply-To r-<token>@INBOUND_EMAIL_DOMAIN,
 * received through Resend inbound) or on the web reply page /r/<token>.
 *
 * "Update" = client activity the company hasn't opened yet:
 *   leads.client_activity_at > leads.seen_at (or never seen).
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { ensurePipelineSchema } = require('./pipelineSchema');

const ATTACHMENT_DIR = path.resolve(__dirname, '..', 'uploads', 'conversations');
const MAX_BODY = 20000;

let ensured = null;

async function run(pool) {
  await ensurePipelineSchema(pool);
  const had = await pool.query(
    `SELECT 1 FROM information_schema.columns
     WHERE table_name = 'leads' AND column_name = 'client_activity_kind'`
  );

  await pool.query(`
    CREATE TABLE IF NOT EXISTS lead_messages (
      id SERIAL PRIMARY KEY,
      company_id INTEGER NOT NULL,
      lead_id INTEGER NOT NULL,
      direction VARCHAR(10) NOT NULL,
      kind VARCHAR(20) NOT NULL DEFAULT 'message',
      channel VARCHAR(10) NOT NULL DEFAULT 'app',
      body TEXT,
      body_full TEXT,
      subject TEXT,
      from_email TEXT,
      author_user_id INTEGER,
      author_name TEXT,
      attachments JSONB NOT NULL DEFAULT '[]'::jsonb,
      provider_id TEXT,
      message_id TEXT,
      email_status VARCHAR(20),
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    )
  `);
  const alters = [
    'CREATE INDEX IF NOT EXISTS idx_lead_messages_lead ON lead_messages(lead_id, created_at)',
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_lead_messages_provider ON lead_messages(provider_id) WHERE provider_id IS NOT NULL',
    'ALTER TABLE leads ADD COLUMN IF NOT EXISTS reply_token VARCHAR(40)',
    'ALTER TABLE leads ADD COLUMN IF NOT EXISTS seen_at TIMESTAMP',
    'ALTER TABLE leads ADD COLUMN IF NOT EXISTS activity_at TIMESTAMP',
    'ALTER TABLE leads ADD COLUMN IF NOT EXISTS client_activity_at TIMESTAMP',
    'ALTER TABLE leads ADD COLUMN IF NOT EXISTS client_activity_kind VARCHAR(30)',
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_leads_reply_token ON leads(reply_token) WHERE reply_token IS NOT NULL',
    'CREATE INDEX IF NOT EXISTS idx_leads_company_activity ON leads(company_id, activity_at DESC)',
  ];
  for (const sql of alters) await pool.query(sql);

  // First run: everything that already exists counts as seen, except requests
  // nobody has acted on yet.
  if (had.rows.length === 0) {
    await pool.query(`
      UPDATE leads SET
        activity_at = COALESCE(updated_at, created_at),
        client_activity_at = created_at,
        client_activity_kind = 'request',
        seen_at = CASE WHEN status = 'new' AND client_id IS NULL THEN NULL ELSE NOW() END
    `);
  }
}

function ensureConversationSchema(pool) {
  if (!ensured) {
    ensured = run(pool).catch((err) => {
      ensured = null;
      throw err;
    });
  }
  return ensured;
}

// ── Addresses ───────────────────────────────────────────────────────────────

function inboundDomain() {
  return String(process.env.INBOUND_EMAIL_DOMAIN || '').trim().toLowerCase().replace(/^@/, '');
}

function webAppBaseUrl() {
  const raw =
    process.env.WEB_APP_URL ||
    process.env.NEXT_PUBLIC_APP_URL ||
    process.env.APP_URL ||
    process.env.APP_BASE_URL ||
    'http://localhost:3000';
  return String(raw).replace(/\/$/, '');
}

async function ensureReplyToken(db, leadId) {
  const cur = await db.query('SELECT reply_token FROM leads WHERE id = $1', [leadId]);
  if (cur.rows[0]?.reply_token) return cur.rows[0].reply_token;
  const token = crypto.randomBytes(12).toString('hex');
  const res = await db.query(
    'UPDATE leads SET reply_token = COALESCE(reply_token, $2) WHERE id = $1 RETURNING reply_token',
    [leadId, token]
  );
  return res.rows[0]?.reply_token || null;
}

/** null when inbound email isn't configured — callers fall back to the company reply-to. */
function replyAddressFor(token) {
  const domain = inboundDomain();
  return domain && token ? `r-${token}@${domain}` : null;
}

function webReplyUrl(token) {
  return `${webAppBaseUrl()}/r/${token}`;
}

function conversationLink(companySlug, leadId) {
  return `${webAppBaseUrl()}${companySlug ? `/${companySlug}` : ''}/pipeline?lead=${leadId}`;
}

/** Token from any r-<token>@<inbound domain> recipient. */
function tokenFromRecipients(list) {
  const domain = inboundDomain();
  for (const raw of list || []) {
    const { email } = parseAddress(raw);
    const m = /^r-([a-f0-9]{16,40})@(.+)$/i.exec(email || '');
    if (!m) continue;
    if (domain && m[2].toLowerCase() !== domain) continue;
    return m[1].toLowerCase();
  }
  return null;
}

// ── Activity ────────────────────────────────────────────────────────────────

/** Client did something (request, reply, accept, decline) → shows as an update. Reopens archived threads. */
async function markClientActivity(db, leadId, kind) {
  if (!leadId) return;
  await db.query(
    `UPDATE leads SET client_activity_at = NOW(), client_activity_kind = $2, activity_at = NOW(),
            status = CASE WHEN status = 'lost' THEN 'contacted' ELSE status END,
            updated_at = NOW()
     WHERE id = $1`,
    [leadId, kind]
  ).catch((e) => console.warn('[conversations] client activity failed:', e?.message || e));
}

/** Company-side activity: bumps the thread in the list, never flags it. */
async function markActivity(db, leadId) {
  if (!leadId) return;
  await db.query('UPDATE leads SET activity_at = NOW() WHERE id = $1', [leadId])
    .catch((e) => console.warn('[conversations] activity failed:', e?.message || e));
}

async function insertMessage(db, m) {
  const res = await db.query(
    `INSERT INTO lead_messages
       (company_id, lead_id, direction, kind, channel, body, body_full, subject, from_email,
        author_user_id, author_name, attachments, provider_id, message_id, email_status)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13,$14,$15)
     RETURNING *`,
    [
      m.companyId, m.leadId, m.direction, m.kind || 'message', m.channel || 'app',
      m.body != null ? String(m.body).slice(0, MAX_BODY) : null,
      m.bodyFull != null ? String(m.bodyFull).slice(0, MAX_BODY * 3) : null,
      m.subject || null, m.fromEmail || null,
      m.authorUserId || null, m.authorName || null,
      JSON.stringify(m.attachments || []),
      m.providerId || null, m.messageId || null, m.emailStatus || null,
    ]
  );
  return res.rows[0];
}

// ── Text ────────────────────────────────────────────────────────────────────

function parseAddress(raw) {
  if (!raw) return { email: '', name: '' };
  if (typeof raw === 'object') {
    return { email: String(raw.email || raw.address || '').trim().toLowerCase(), name: String(raw.name || '').trim() };
  }
  const s = String(raw).trim();
  const m = /^(.*?)<([^>]+)>\s*$/.exec(s);
  if (m) return { email: m[2].trim().toLowerCase(), name: m[1].replace(/^"|"$/g, '').trim() };
  return { email: s.toLowerCase(), name: '' };
}

function decodeEntities(s) {
  return String(s)
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));
}

function htmlToText(html) {
  if (!html) return '';
  let s = String(html)
    .replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, '')
    // Quoted history in Gmail / Apple Mail / Outlook web.
    .replace(/<div[^>]*class="[^"]*gmail_quote[^"]*"[\s\S]*$/i, '')
    .replace(/<blockquote[\s\S]*?<\/blockquote>/gi, '')
    .replace(/<div[^>]*id="(?:divRplyFwdMsg|appendonsend)"[\s\S]*$/i, '');
  s = s
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, '');
  return decodeEntities(s).replace(/\r/g, '').replace(/\n{3,}/g, '\n\n').trim();
}

const QUOTE_START = [
  /^On\b.{0,300}\bwrote:\s*$/i,
  /^Den\b.{0,300}\bskrev.{0,120}:\s*$/i,
  /^Am\b.{0,300}\bschrieb.{0,120}:\s*$/i,
  /^Le\b.{0,300}\ba écrit\s*:\s*$/i,
  /^-{2,}\s*(Original Message|Oprindelig meddelelse|Ursprüngliche Nachricht|Opprinnelig melding)\s*-{2,}/i,
  /^_{8,}\s*$/,
  /^(From|Fra|Von|Från):\s.+/i,
  /^Sent from my\b/i,
  /^Sendt fra min\b/i,
];

/** The new part of an email reply: drops quoted history and "On … wrote:" blocks. */
function stripQuotedReply(text) {
  if (!text) return '';
  const lines = String(text).replace(/\r/g, '').split('\n');
  let cut = lines.length;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    const joined = `${line} ${(lines[i + 1] || '').trim()}`;
    if (line.startsWith('>')) { cut = i; break; }
    if (QUOTE_START.some((re) => re.test(line) || (i + 1 < lines.length && re.test(joined) && /wrote:|skrev|schrieb/i.test(joined)))) {
      cut = i;
      break;
    }
  }
  const out = lines.slice(0, cut).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  return out || String(text).trim();
}

function preview(s, n = 140) {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
}

function escapeHtml(s) {
  if (s == null) return '';
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// ── Attachments ─────────────────────────────────────────────────────────────

function safeFilename(name) {
  const base = path.basename(String(name || 'file')).replace(/[^\w.\-]+/g, '_').slice(-80);
  return base || 'file';
}

/** Stored under an unguessable name; served by GET /api/public/conversations/files/:name. */
function saveAttachment(buffer, filename) {
  fs.mkdirSync(ATTACHMENT_DIR, { recursive: true });
  const stored = `${crypto.randomBytes(16).toString('hex')}-${safeFilename(filename)}`;
  fs.writeFileSync(path.join(ATTACHMENT_DIR, stored), buffer);
  return `/api/public/conversations/files/${stored}`;
}

function attachmentPath(stored) {
  const name = path.basename(String(stored || ''));
  if (!/^[a-f0-9]{32}-[\w.\-]+$/.test(name)) return null;
  const full = path.join(ATTACHMENT_DIR, name);
  return fs.existsSync(full) ? full : null;
}

module.exports = {
  ensureConversationSchema,
  inboundDomain,
  webAppBaseUrl,
  ensureReplyToken,
  replyAddressFor,
  webReplyUrl,
  conversationLink,
  tokenFromRecipients,
  markClientActivity,
  markActivity,
  insertMessage,
  parseAddress,
  htmlToText,
  stripQuotedReply,
  preview,
  escapeHtml,
  saveAttachment,
  attachmentPath,
};

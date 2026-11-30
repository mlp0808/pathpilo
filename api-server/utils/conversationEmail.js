/**
 * Emails for request conversations. Every outgoing message is self-contained:
 * the message, then a recap of the original request, so the client never has
 * to dig for context. Reply-To routes answers back into the thread.
 */

const { sendEmail } = require('./email');
const { invoiceLocaleFor } = require('./invoiceSnapshot');
const {
  ensureReplyToken,
  replyAddressFor,
  webReplyUrl,
  conversationLink,
  escapeHtml,
  preview,
} = require('./conversations');

const LOCALE_TAG = { en: 'en-GB', da: 'da-DK' };

const UI = {
  en: {
    subject: (company) => `Re: Your request to ${company}`,
    yourRequest: 'Your request',
    address: 'Address',
    replyHint: 'Just reply to this email to answer.',
    replyOnline: 'Or reply online',
    signOff: 'Kind regards',
    replySubject: (name) => `${name || 'A client'} replied`,
    replyBody: 'replied to your conversation',
    open: 'Open conversation',
    unknownSubject: 'We couldn’t deliver your message',
    unknownBody: 'Your email was sent to an address we don’t recognise, so it didn’t reach anyone. Please reply directly to the latest email you received from the company, or contact them by phone.',
  },
  da: {
    subject: (company) => `Sv: Din forespørgsel til ${company}`,
    yourRequest: 'Din forespørgsel',
    address: 'Adresse',
    replyHint: 'Svar blot på denne e-mail.',
    replyOnline: 'Eller svar online',
    signOff: 'Venlig hilsen',
    replySubject: (name) => `${name || 'En kunde'} har svaret`,
    replyBody: 'har svaret i jeres samtale',
    open: 'Åbn samtale',
    unknownSubject: 'Vi kunne ikke levere din besked',
    unknownBody: 'Din e-mail blev sendt til en adresse, vi ikke kender, så den nåede ikke frem. Svar venligst direkte på den seneste e-mail fra virksomheden, eller kontakt dem på telefon.',
  },
};

function uiFor(countryCode) {
  const locale = invoiceLocaleFor(countryCode);
  return { ui: UI[locale] || UI.en, locale: UI[locale] ? locale : 'en' };
}

function dateLabel(value, locale) {
  if (!value) return '';
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString(LOCALE_TAG[locale] || 'en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
}

function leadFullName(lead) {
  return `${lead.first_name || ''} ${lead.last_name || ''}`.trim();
}

function requestSummary(lead) {
  const answers = Array.isArray(lead.meta?.answers) ? lead.meta.answers : [];
  return String(lead.message || answers.find((a) => a && a.value && a.type !== 'file')?.value || '').trim();
}

function shell(inner) {
  return `<!DOCTYPE html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#fafafa;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#fafafa;padding:28px 12px;">
  <tr><td align="center">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;border:1px solid #e5e7eb;border-radius:12px;background:#ffffff;">
      <tr><td style="padding:28px 26px;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;font-size:15px;line-height:1.6;color:#111827;">
        ${inner}
      </td></tr>
    </table>
  </td></tr>
</table>
</body></html>`;
}

/** The "Your request · 12 January 2026" block at the bottom of every message. */
function recapBlock(lead, ui, locale) {
  const summary = preview(requestSummary(lead), 320);
  const address = [lead.address, [lead.zip_code, lead.city].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  const cell = 'font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;';
  const html = `<div style="margin:28px 0 0;padding:14px 16px;border-radius:10px;background:#f9fafb;border:1px solid #f3f4f6;">
    <p style="margin:0 0 6px;font-size:11px;font-weight:600;color:#9ca3af;text-transform:uppercase;letter-spacing:0.04em;${cell}">${escapeHtml(ui.yourRequest)} · ${escapeHtml(dateLabel(lead.created_at, locale))}</p>
    ${summary ? `<p style="margin:0;font-size:13px;line-height:1.55;color:#4b5563;${cell}">${escapeHtml(summary)}</p>` : ''}
    ${address ? `<p style="margin:6px 0 0;font-size:12px;color:#6b7280;${cell}">${escapeHtml(ui.address)}: ${escapeHtml(address)}</p>` : ''}
  </div>`;
  const text = [
    `— ${ui.yourRequest} · ${dateLabel(lead.created_at, locale)}`,
    summary,
    address ? `${ui.address}: ${address}` : '',
  ].filter(Boolean).join('\n');
  return { html, text };
}

function replyFooter(ui, link) {
  const cell = 'font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;';
  return {
    html: `<p style="margin:20px 0 0;font-size:12px;line-height:1.5;color:#9ca3af;${cell}">${escapeHtml(ui.replyHint)} <a href="${escapeHtml(link)}" style="color:#6b7280;">${escapeHtml(ui.replyOnline)}</a></p>`,
    text: `${ui.replyHint}\n${ui.replyOnline}: ${link}`,
  };
}

/** Reply-To + threading headers shared by every client-facing email in a thread. */
async function threadEnvelope(db, lead) {
  const token = await ensureReplyToken(db, lead.id);
  const replyTo = replyAddressFor(token);
  const last = await db.query(
    `SELECT message_id FROM lead_messages
     WHERE lead_id = $1 AND direction = 'in' AND message_id IS NOT NULL
     ORDER BY created_at DESC LIMIT 1`,
    [lead.id]
  ).catch(() => ({ rows: [] }));
  const parent = last.rows[0]?.message_id;
  const headers = parent ? { 'In-Reply-To': parent, References: parent } : undefined;
  return { token, replyTo, headers, webUrl: webReplyUrl(token) };
}

function recipientEmail(lead) {
  return String(lead.email || lead.client_email || '').trim();
}

/**
 * Sends one message of the thread. Returns { status: 'sent'|'blocked'|'failed', providerId, error }.
 */
async function sendThreadMessage(db, { lead, company, body, authorName }) {
  const to = recipientEmail(lead);
  if (!to) return { status: 'failed', error: 'No email address' };
  const { ui, locale } = uiFor(company?.country_code);
  const env = await threadEnvelope(db, lead);
  const recap = recapBlock(lead, ui, locale);
  const footer = replyFooter(ui, env.webUrl);
  const companyName = company?.name || '';
  const cell = 'font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;';
  const sign = [authorName, companyName].filter(Boolean);

  const html = shell(`
    <div style="font-size:15px;line-height:1.65;color:#111827;${cell}">${escapeHtml(body).replace(/\n/g, '<br>')}</div>
    <p style="margin:18px 0 0;font-size:14px;line-height:1.5;color:#374151;${cell}">${escapeHtml(ui.signOff)}<br/>${sign.map((s, i) => (i === sign.length - 1 ? `<strong style="color:#111827;">${escapeHtml(s)}</strong>` : escapeHtml(s))).join('<br/>')}</p>
    ${recap.html}
    ${footer.html}
  `);
  const text = [body, '', ui.signOff, ...sign, '', recap.text, '', footer.text].join('\n');

  try {
    const result = await sendEmail({
      to,
      subject: ui.subject(companyName),
      html,
      text,
      companyId: lead.company_id,
      fromName: companyName || undefined,
      replyTo: env.replyTo || undefined,
      forceReplyTo: !!env.replyTo,
      headers: env.headers,
      skipFooter: true,
    });
    if (result?.blocked) return { status: 'blocked' };
    return { status: 'sent', providerId: result?.data?.id || result?.id || null };
  } catch (err) {
    return { status: 'failed', error: err?.message || 'Email could not be sent' };
  }
}

async function notifyCompanyOfReply(company, lead, text) {
  const to = String(company?.email || '').trim();
  if (!to) return;
  const { ui } = uiFor(company?.country_code);
  const name = leadFullName(lead) || lead.email || '';
  const link = conversationLink(company?.slug, lead.id);
  const html = `<div style="font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;font-size:15px;color:#111827;">
    <p style="margin:0 0 10px;"><strong>${escapeHtml(name)}</strong> ${escapeHtml(ui.replyBody)}.</p>
    ${text ? `<p style="margin:0 0 16px;padding:10px 14px;border-left:3px solid #e5e7eb;color:#374151;">${escapeHtml(preview(text, 400))}</p>` : ''}
    <a href="${escapeHtml(link)}" style="display:inline-block;padding:10px 20px;background:#193434;color:#fff;border-radius:8px;text-decoration:none;font-weight:600;font-size:14px;">${escapeHtml(ui.open)}</a>
  </div>`;
  await sendEmail({
    to,
    subject: ui.replySubject(name),
    html,
    text: `${name} ${ui.replyBody}.\n\n${preview(text, 400)}\n\n${link}`,
    companyId: lead.company_id,
    skipFooter: true,
  });
}

/** Mail to an address that doesn't belong to any thread. */
async function sendUnknownRecipientReply(to) {
  const ui = UI.en;
  const da = UI.da;
  await sendEmail({
    to,
    subject: `${ui.unknownSubject} / ${da.unknownSubject}`,
    text: `${ui.unknownBody}\n\n${da.unknownBody}`,
    html: shell(`<p style="margin:0 0 14px;">${escapeHtml(ui.unknownBody)}</p><p style="margin:0;color:#6b7280;">${escapeHtml(da.unknownBody)}</p>`),
    skipFooter: true,
    headers: { 'Auto-Submitted': 'auto-replied' },
  });
}

module.exports = {
  threadEnvelope,
  sendThreadMessage,
  notifyCompanyOfReply,
  sendUnknownRecipientReply,
  recapBlock,
  uiFor,
  requestSummary,
  leadFullName,
  recipientEmail,
};

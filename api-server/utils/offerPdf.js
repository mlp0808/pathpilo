/**
 * Offer PDF, laid out like the digital offer (OfferDocument.tsx): logo + number,
 * company | client, title and note, line items, totals, suggested days.
 * Input is the shape from buildDocument() in routes/offers.js.
 */

const fs = require('fs');
const path = require('path');
const PDFDocument = require('pdfkit');

const LABELS = {
  en: {
    doc: 'Offer',
    date: 'Date',
    validUntil: 'Valid until',
    forever: 'No expiry',
    description: 'Description',
    amount: 'Amount',
    subtotal: 'Subtotal',
    total: 'Total',
    days: 'Suggested days',
    estTime: 'Estimated time',
  },
  da: {
    doc: 'Tilbud',
    date: 'Dato',
    validUntil: 'Gyldigt til',
    forever: 'Uden udløb',
    description: 'Beskrivelse',
    amount: 'Beløb',
    subtotal: 'Subtotal',
    total: 'Total',
    days: 'Forslag til dage',
    estTime: 'Anslået tid',
  },
};

const LOCALE_TAG = { en: 'en-GB', da: 'da-DK' };
const LOGO_DIR = path.resolve(__dirname, '..', 'uploads', 'company-logos');

/** Standard PDF fonts are WinAnsi: swap the thin/narrow spaces Intl likes to use. */
function pdfSafe(s) {
  return String(s ?? '').replace(/[\u202f\u2009\u2007]/g, ' ').replace(/\u2212/g, '-');
}

function money(n, currency, locale) {
  try {
    return pdfSafe(new Intl.NumberFormat(LOCALE_TAG[locale] || locale || 'en-GB', {
      style: 'currency',
      currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(Number(n) || 0));
  } catch {
    return `${(Number(n) || 0).toFixed(2)} ${currency}`;
  }
}

function day(value, locale, opts) {
  if (!value) return '';
  const s = String(value instanceof Date ? value.toISOString() : value).slice(0, 10);
  const [y, m, d] = s.split('-').map(Number);
  if (!y) return '';
  return pdfSafe(new Date(y, m - 1, d).toLocaleDateString(LOCALE_TAG[locale] || locale || 'en-GB', opts || {
    day: 'numeric', month: 'short', year: 'numeric',
  }));
}

function localLogo(url) {
  if (!url) return null;
  const m = String(url).match(/\/(?:api\/companies\/logo|uploads\/company-logos)\/([^/?#]+)$/);
  if (!m) return null;
  const p = path.join(LOGO_DIR, path.basename(m[1]));
  return fs.existsSync(p) ? p : null;
}

function buildOfferPdf(data) {
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({ size: 'A4', margin: 48 });
      const chunks = [];
      doc.on('data', (c) => chunks.push(c));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      const L = LABELS[data.locale] || LABELS.en;
      const moneyLocale = data.moneyLocale || data.locale;
      const dateLocale = data.dateLocale || data.locale;
      const fmt = (n) => money(n, data.currency, moneyLocale);

      const margin = 48;
      const right = 595 - margin;
      const width = right - margin;
      const brand = '#193434';
      const gray100 = '#f3f4f6';
      const gray400 = '#9ca3af';
      const gray500 = '#6b7280';
      const gray600 = '#4b5563';
      const gray700 = '#374151';
      const gray900 = '#111827';
      const hairline = (y) => doc.moveTo(margin, y).lineTo(right, y).strokeColor(gray100).lineWidth(0.6).stroke();

      // Header
      const top = margin;
      let leftBottom = top;
      const logo = localLogo(data.company?.logoUrl);
      if (logo) {
        try {
          doc.image(logo, margin, top, { fit: [150, 44] });
          leftBottom = top + 44;
        } catch (_) { /* unreadable logo */ }
      }
      if (!logo && data.company?.name) {
        doc.font('Helvetica-Bold').fontSize(14).fillColor(brand).text(pdfSafe(data.company.name), margin, top, { width: 260 });
        leftBottom = doc.y;
      }
      doc.font('Helvetica').fontSize(10).fillColor(gray900)
        .text(day(data.sentAt || data.createdAt, dateLocale), right - 220, top, { width: 220, align: 'right' });
      doc.font('Helvetica-Bold').fontSize(20).fillColor(brand)
        .text(`${L.doc}${data.number ? ` #${data.number}` : ''}`, right - 220, top + 16, { width: 220, align: 'right' });
      doc.y = Math.max(leftBottom, top + 40) + 28;

      // Parties
      const partiesTop = doc.y;
      const colW = (width - 40) / 2;
      const drawLines = (lines, x, align) => {
        let y = partiesTop;
        for (const line of lines) {
          if (!line || !line.text) continue;
          doc.font(line.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(line.size || 9).fillColor(line.color || gray600);
          doc.text(pdfSafe(line.text), x, y, { width: colW, align, lineGap: 1 });
          y = doc.y + (line.after ?? 1.5);
        }
        return y;
      };
      const c = data.company || {};
      const fromBottom = drawLines([
        c.name ? { text: c.name, bold: true, size: 11, color: brand, after: 4 } : null,
        c.address ? { text: c.address } : null,
        c.zipCity ? { text: c.zipCity } : null,
        c.cvr ? { text: `${c.cvrLabel || ''} ${c.cvr}`.trim() } : null,
        c.email ? { text: c.email } : null,
        c.phone ? { text: c.phone } : null,
      ], margin, 'left');
      const cl = data.client || {};
      const toBottom = drawLines([
        { text: cl.name || '-', bold: true, size: 11, color: gray900, after: 4 },
        ...String(cl.address || '').split('\n').filter(Boolean).map((t) => ({ text: t })),
        cl.email ? { text: cl.email } : null,
        cl.phone ? { text: cl.phone } : null,
      ], margin + colW + 40, 'right');
      doc.y = Math.max(fromBottom, toBottom) + 22;
      hairline(doc.y);
      doc.y += 22;

      // Title + note
      if (data.title || data.message) {
        if (data.title) {
          doc.font('Helvetica-Bold').fontSize(13).fillColor(gray900).text(pdfSafe(data.title), margin, doc.y, { width });
          doc.y += 6;
        }
        if (data.message) {
          doc.font('Helvetica').fontSize(10).fillColor(gray700).text(pdfSafe(data.message), margin, doc.y, { width, lineGap: 2.5 });
        }
        doc.y += 14;
        hairline(doc.y);
        doc.y += 18;
      }

      // Items
      const amtW = 110;
      const descW = width - amtW - 12;
      doc.font('Helvetica-Bold').fontSize(7.5).fillColor(gray400);
      const headY = doc.y;
      doc.text(L.description.toUpperCase(), margin, headY, { width: descW, characterSpacing: 0.8 });
      doc.text(L.amount.toUpperCase(), margin, headY, { width, align: 'right', characterSpacing: 0.8 });
      doc.y = headY + 14;
      hairline(doc.y);
      doc.y += 10;
      for (const it of data.items || []) {
        if (doc.y > 720) { doc.addPage(); doc.y = margin; }
        const y = doc.y;
        doc.font('Helvetica').fontSize(10).fillColor(gray900).text(pdfSafe(it.title), margin, y, { width: descW, lineGap: 1.5 });
        let h = doc.y - y;
        if (Number(it.quantity) !== 1) {
          doc.font('Helvetica').fontSize(8).fillColor(gray400)
            .text(`${it.quantity} \u00d7 ${fmt(it.unitPrice)}`, margin, y + h + 2, { width: descW });
          h = doc.y - y;
        }
        doc.font('Helvetica-Bold').fontSize(10).fillColor(gray900).text(fmt(it.lineTotal), margin, y, { width, align: 'right' });
        doc.y = y + Math.max(h, 12) + 12;
        hairline(doc.y);
        doc.y += 10;
      }
      doc.y += 10;

      // Validity (left) + totals (right)
      const blockTop = doc.y;
      doc.font('Helvetica').fontSize(8.5).fillColor(gray500)
        .text(`${L.validUntil} \u00b7 ${data.validUntil ? day(data.validUntil, dateLocale) : L.forever}`, margin, blockTop, { width: width * 0.5 });
      if (data.durationMinutes > 0) {
        const h = Math.floor(data.durationMinutes / 60);
        const m = data.durationMinutes % 60;
        doc.text(`${L.estTime} \u00b7 ${h ? `${h} h ` : ''}${m ? `${m} min` : ''}`.trim(), margin, doc.y + 4, { width: width * 0.5 });
      }
      const leftEnd = doc.y;

      const totalsW = 220;
      const totalsX = right - totalsW;
      let ty = blockTop;
      const row = (label, value, opts = {}) => {
        const size = opts.size || 10;
        doc.font(opts.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(size).fillColor(opts.color || gray600);
        doc.text(pdfSafe(label), totalsX, ty, { width: totalsW - 100 });
        doc.font(opts.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(size).fillColor(opts.valueColor || gray900);
        doc.text(value, totalsX, ty, { width: totalsW, align: 'right' });
        ty += size + 8;
      };
      if (data.taxRate > 0) {
        row(L.subtotal, fmt(data.subtotal));
        row(`${data.taxLabel} (${data.taxRate}%)`, fmt(data.taxAmount));
        doc.moveTo(totalsX, ty).lineTo(right, ty).strokeColor(gray100).lineWidth(0.6).stroke();
        ty += 8;
      }
      row(L.total, fmt(data.total), { bold: true, size: 13, color: gray900, valueColor: brand });
      doc.y = Math.max(leftEnd, ty) + 24;

      // Suggested days
      if (Array.isArray(data.days) && data.days.length) {
        if (doc.y > 700) { doc.addPage(); doc.y = margin; }
        hairline(doc.y);
        doc.y += 18;
        doc.font('Helvetica-Bold').fontSize(7.5).fillColor(gray400).text(L.days.toUpperCase(), margin, doc.y, { characterSpacing: 0.8 });
        doc.y += 8;
        let x = margin;
        const chipY = doc.y;
        doc.font('Helvetica-Bold').fontSize(10);
        for (const d of data.days) {
          const label = day(d.date, dateLocale, { weekday: 'short', day: 'numeric', month: 'short' });
          const w = doc.widthOfString(label) + 20;
          if (x + w > right) break;
          doc.roundedRect(x, chipY, w, 24, 6).strokeColor('#e5e7eb').lineWidth(0.8).stroke();
          doc.fillColor(gray900).text(label, x + 10, chipY + 7, { width: w - 20, lineBreak: false });
          x += w + 8;
        }
        doc.y = chipY + 36;
      }

      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}

module.exports = { buildOfferPdf };

/**
 * A financial report (tenant statement, collection, arrears …) as an A4 PDF
 * on the company's letterhead: its logo, name and contact details, the
 * report's table over as many pages as it needs (headings repeated), totals
 * and notes. Built in the browser like the receipts (js/utils/pdf.js).
 */

import { createPdf, loadJpeg, A4 } from './pdf.js';
import { FIE_ICON } from '../components/brand.js';
import { cellText, contactLine } from '../components/financeViews.js';

const L = 40;
const R = A4.w - 40;
const TOP = 52;
const BOTTOM = 790;
const INK = [30, 35, 33];
const MUTE = [110, 118, 115];
const RULE = [217, 216, 210];
const SIZE = 8;

const numeric = (c) => ['money', 'number', 'percent'].includes(c.type);
const FIXED = { date: 56, money: 70, percent: 48, number: 44 };

/** Column widths: fixed for dates and amounts, the rest shared by the text columns (details get most). */
function widths(columns) {
  const fixed = columns.reduce((n, c) => n + (FIXED[c.type] || 0), 0);
  const texts = columns.filter((c) => !FIXED[c.type]);
  const weight = (c) => (/description|details|tenant|property|charge/i.test(`${c.key} ${c.label}`) ? 2.2 : 1);
  const total = texts.reduce((n, c) => n + weight(c), 0) || 1;
  const left = Math.max(0, R - L - fixed);
  return columns.map((c) => FIXED[c.type] || (left * weight(c)) / total);
}

/**
 * The PDF as a Blob. org: { name, address, phone, email, website, logo };
 * title: "Tenant statement"; meta: lines shown under the title on the right.
 */
export async function reportPdf({ org, title, meta = [], report, footer = '' }) {
  const pdf = createPdf();
  const ws = widths(report.columns);
  const xs = ws.reduce((acc, w, i) => [...acc, acc[i] + w], [L]);
  let page = 1;
  let y = TOP;

  // Letterhead (first page).
  const logo = await loadJpeg(org.logo || FIE_ICON);
  let tx = L;
  if (logo) { pdf.image(logo.bytes, logo.w, logo.h, L, y - 6, 40, 40 * (logo.h / logo.w)); tx = L + 50; }
  pdf.text(tx, y + 8, org.name, { size: 13, bold: true });
  const contact = contactLine(org);
  pdf.wrap(contact, 8, 250).slice(0, 3).forEach((ln, i) => pdf.text(tx, y + 22 + i * 10, ln, { size: 8, color: MUTE }));
  pdf.text(R, y + 8, title.toUpperCase(), { size: 14, bold: true, align: 'right' });
  meta.filter(Boolean).slice(0, 4).forEach((ln, i) => pdf.text(R, y + 24 + i * 12, ln, { size: 9, align: 'right', color: MUTE }));
  y += 30 + Math.max(36, meta.length * 12);
  pdf.line(L, y, R, y, { width: 1.2 });
  y += 22;

  const cell = (c, v) => cellText(c, v);
  const drawHead = () => {
    report.columns.forEach((c, i) => {
      const label = c.label.toUpperCase();
      if (numeric(c)) pdf.text(xs[i + 1] - 4, y, label, { size: 6.5, color: MUTE, align: 'right' });
      else pdf.text(xs[i] + 2, y, pdf.wrap(label, 6.5, ws[i] - 6)[0] || '', { size: 6.5, color: MUTE });
    });
    y += 5;
    pdf.line(L, y, R, y, { width: 0.8 });
    y += 12;
  };
  const footerLine = () => {
    pdf.line(L, 800, R, 800, { width: 0.3, color: RULE });
    pdf.text(L, 812, `${org.name}${footer ? ` · ${footer}` : ''}`, { size: 7.5, color: MUTE });
    pdf.text(R, 812, `Page ${page} · generated ${new Date().toLocaleDateString('en-GB')} with FIE`, { size: 7.5, color: MUTE, align: 'right' });
  };
  const newPage = () => {
    footerLine();
    pdf.addPage();
    page += 1;
    y = TOP;
    pdf.text(L, y, `${org.name} · ${title}`, { size: 8, color: MUTE });
    y += 22;
    drawHead();
  };

  const drawRow = (values, { bold = false, label = null } = {}) => {
    const lines = report.columns.map((c, i) => {
      const text = i === 0 && label != null ? label : cell(c, values[c.key]);
      return numeric(c) ? [text] : pdf.wrap(text, SIZE, ws[i] - 6, bold).slice(0, 4);
    });
    const height = Math.max(...lines.map((l) => l.length)) * 10;
    if (y + height > BOTTOM) newPage();
    lines.forEach((ls, i) => {
      const c = report.columns[i];
      ls.forEach((ln, k) => {
        if (numeric(c)) pdf.text(xs[i + 1] - 4, y + k * 10, ln, { size: SIZE, bold, align: 'right', color: INK });
        else pdf.text(xs[i] + 2, y + k * 10, ln, { size: SIZE, bold, color: INK });
      });
    });
    y += height - 10;
    y += 6;
    pdf.line(L, y, R, y, { width: 0.3, color: RULE });
    y += 12;
  };

  drawHead();
  if (!report.rows.length) {
    pdf.text(L + 2, y, 'Nothing to report for this selection.', { size: 9, color: MUTE });
    y += 18;
  }
  for (const row of report.rows) drawRow(row);
  if (report.totals) {
    if (y + 16 > BOTTOM) newPage();
    pdf.line(L, y - 12, R, y - 12, { width: 0.8 });
    drawRow(report.totals, { bold: true, label: report.totals[report.columns[0].key] || 'Total' });
  }
  for (const b of report.breakdown || []) {
    if (y + 14 > BOTTOM) newPage();
    pdf.text(L + 2, y, b.label, { size: 9 });
    pdf.text(R - 4, y, cell({ type: 'money' }, b.amount), { size: 9, align: 'right' });
    y += 14;
  }
  if (report.notes) {
    y += 8;
    for (const ln of pdf.wrap(report.notes, 8, R - L)) {
      if (y + 12 > BOTTOM) newPage();
      pdf.text(L, y, ln, { size: 8, color: MUTE });
      y += 11;
    }
  }
  footerLine();
  return pdf.blob();
}

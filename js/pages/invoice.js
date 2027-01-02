/**
 * Invoice — #/invoices/:chargeId
 * A bill written for a tenant as an A4 invoice: print, PDF, WhatsApp, or a
 * message in their portal, where the same invoice shows. A cancelled bill's
 * invoice is shown VOID. What is paid and left follows the charge.
 */
import { html, delegate, createCleanup } from '../utils/dom.js';
import { money, date } from '../utils/format.js';
import { fromMinor, sumMinor } from '../utils/money.js';
import { invoiceNumber, invoiceLines, payToLines } from '../utils/invoice.js';
import * as repo from '../services/repository.js';
import { icon } from '../components/icons.js';
import { FIE_ICON } from '../components/brand.js';
import { toast } from '../components/toast.js';
import { letterhead, notFoundPage, contactLine, invoiceMessage } from '../components/financeViews.js';
import { portalButton, portalNote, sendInPortal, showPortalNote } from '../components/portalSend.js';
import { createPdf, loadJpeg, A4 } from '../utils/pdf.js';
import { openWhatsApp, canShareFiles, sharePdf } from '../utils/whatsapp.js';
import { homeName } from '../utils/unitName.js';

export default async function invoicePage({ params, orgId }) {
  const c = await repo.getCharge(params.id);
  if (!c?.bill || c.organisationId !== orgId) return notFoundPage('Invoice', '#/charges', 'Charges');
  const org = repo.companyProfile(orgId);
  const no = invoiceNumber(c);
  const void_ = c.status === 'cancelled';
  const paid = !void_ && c.balance <= 0;
  const cash = (minor) => money(fromMinor(minor, c.currency));
  const lines = invoiceLines(c);
  const how = payToLines(org.payTo);
  const status = void_ ? 'Void · cancelled' : paid ? 'Paid in full' : c.amountPaid > 0 ? 'Part paid' : 'To be paid';
  const fields = [
    ['Bill to', c.tenantName + (c.tenantPhone ? ` · ${c.tenantPhone}` : '')],
    ['Home', homeName(c.unitLabel, c.propertyName)],
    ['Pay by', date(c.dueDate)],
    ['Payment reference', c.bill.reference || no],
  ];
  const totals = [
    ['Total', cash(sumMinor(lines, (l) => l.amountMinor))],
    ...(c.adjustment ? [['Adjustment', `${c.adjustment > 0 ? '+' : '−'}${money(Math.abs(c.adjustment))}`]] : []),
    ...(c.amountPaid > 0 ? [['Paid', `−${money(c.amountPaid)}`]] : []),
  ];
  const left = money(void_ ? 0 : c.balance);

  const doc = html`
    <article class="doc" aria-label="Invoice ${no}">
      ${void_ ? html`<div class="doc-watermark" aria-hidden="true">VOID</div>` : ''}
      ${letterhead(org, 'Invoice', `No. ${no}\nDate ${date(c.issueDate)}`)}
      <p style="margin:0 0 6mm"><span class="doc-status ${void_ ? 'doc-status--void' : 'doc-status--ok'}">${status}</span></p>
      <dl class="doc-grid">${fields.map(([k, v]) => html`<div class="doc-field"><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>
      <table class="doc-table">
        <thead><tr><th>Description</th><th class="is-num">Qty</th><th class="is-num">Price</th><th class="is-num">Amount</th></tr></thead>
        <tbody>${lines.map((l) => html`<tr><td>${l.description}</td><td class="is-num">${l.quantity}</td><td class="is-num">${cash(l.unitMinor)}</td><td class="is-num">${cash(l.amountMinor)}</td></tr>`)}</tbody>
        <tfoot>${totals.map(([k, v]) => html`<tr><td colspan="3">${k}</td><td class="is-num">${v}</td></tr>`)}</tfoot>
      </table>
      <div class="doc-amount"><div class="doc-amount__label">${paid ? 'Nothing left to pay' : 'Amount to pay'}</div><div class="doc-amount__value">${left}</div></div>
      ${c.bill.note ? html`<p class="doc-notes">${c.bill.note}</p>` : ''}
      ${void_ ? html`<p class="doc-notes"><strong>Cancelled:</strong> ${c.cancelReason || 'no reason given'}. Nothing is owed on this invoice.</p>` : ''}
      ${how.length && !void_ && !paid ? html`<h2 class="doc-section-title">How to pay</h2><dl class="doc-grid">${how.map(([k, v]) => html`<div class="doc-field"><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>` : ''}
      <footer class="doc-foot"><span>${org.name}${org.website ? ` · ${org.website}` : ''}</span><span>Issued with FIE</span></footer>
    </article>`;

  async function buildPdf() {
    const pdf = createPdf();
    const L = 46;
    const R = A4.w - 46;
    const mute = [110, 118, 115];
    const faint = { width: 0.3, color: [217, 216, 210] };
    const room = (need) => { if (y + need > 780) { pdf.addPage(); y = 60; } };
    const label = (x, s, align = 'left') => pdf.text(x, y, s.toUpperCase(), { size: 7, color: mute, align });
    let y = 52;
    const logo = await loadJpeg(org.logo || FIE_ICON);
    if (logo) pdf.image(logo.bytes, logo.w, logo.h, L, y - 6, 40, 40 * (logo.h / logo.w));
    const tx = logo ? L + 50 : L;
    pdf.text(tx, y + 8, org.name, { size: 13, bold: true });
    pdf.wrap(contactLine(org), 8, 250).forEach((ln, i) => pdf.text(tx, y + 22 + i * 10, ln, { size: 8, color: mute }));
    pdf.text(R, y + 8, 'INVOICE', { size: 16, bold: true, align: 'right' });
    pdf.text(R, y + 24, `No. ${no}`, { size: 9, align: 'right', color: mute });
    pdf.text(R, y + 36, `Date ${date(c.issueDate)}`, { size: 9, align: 'right', color: mute });
    y += 62;
    pdf.line(L, y, R, y, { width: 1.2 });
    y += 22;
    pdf.text(L, y, status.toUpperCase(), { size: 8, bold: true, color: void_ ? [150, 50, 40] : [47, 95, 62] });
    y += 22;
    const colW = (R - L) / 2;
    const pairs = (list) => {
      for (let i = 0; i < list.length; i += 2) {
        const cells = list.slice(i, i + 2).map(([k, v]) => [k, pdf.wrap(v, 10, colW - 16)]);
        const h = 18 + 12 * Math.max(...cells.map(([, v]) => v.length));
        room(h);
        cells.forEach(([k, v], j) => { label(L + j * colW, k); v.forEach((ln, n) => pdf.text(L + j * colW, y + 12 + n * 12, ln, { size: 10 })); });
        y += h;
      }
    };
    pairs(fields);
    y += 12;
    label(L, 'Description'); label(R - 170, 'Qty', 'right'); label(R - 85, 'Price', 'right'); label(R, 'Amount', 'right');
    y += 6;
    pdf.line(L, y, R, y, { width: 0.8 });
    for (const l of lines) {
      const text = pdf.wrap(l.description, 9, 270);
      room(20 + text.length * 11);
      y += 16;
      text.forEach((ln, i) => pdf.text(L, y + i * 11, ln, { size: 9 }));
      pdf.text(R - 170, y, String(l.quantity), { size: 9, align: 'right' });
      pdf.text(R - 85, y, cash(l.unitMinor), { size: 9, align: 'right' });
      pdf.text(R, y, cash(l.amountMinor), { size: 9, align: 'right' });
      y += (text.length - 1) * 11 + 8;
      pdf.line(L, y, R, y, faint);
    }
    for (const [k, v] of totals) { room(18); y += 16; pdf.text(L, y, k, { size: 9, bold: true }); pdf.text(R, y, v, { size: 9, bold: true, align: 'right' }); }
    room(60);
    y += 16;
    pdf.rect(L, y, R - L, 36, { fill: [243, 242, 238] });
    pdf.text(L + 12, y + 22, paid ? 'Nothing left to pay' : 'Amount to pay', { size: 9, color: mute });
    pdf.text(R - 12, y + 24, left, { size: 17, bold: true, align: 'right' });
    y += 58;
    for (const note of [c.bill.note, void_ ? `Cancelled: ${c.cancelReason || 'no reason given'}. Nothing is owed on this invoice.` : ''].filter(Boolean)) {
      for (const ln of pdf.wrap(note, 9, R - L)) { room(12); pdf.text(L, y, ln, { size: 9 }); y += 12; }
      y += 8;
    }
    if (how.length && !void_ && !paid) { room(50); pdf.text(L, y, 'How to pay', { size: 9, bold: true }); y += 16; pairs(how); }
    pdf.line(L, 800, R, 800, faint);
    pdf.text(L, 812, `${org.name}${org.website ? ` · ${org.website}` : ''}`, { size: 7.5, color: mute });
    pdf.text(R, 812, 'Issued with FIE', { size: 7.5, color: mute, align: 'right' });
    if (void_) pdf.rotated(A4.w / 2, A4.h / 2, 'VOID', { size: 110, color: [240, 205, 200], angle: 28 });
    return pdf;
  }
  const pdfName = `${no}${void_ ? '-VOID' : ''}.pdf`;
  const failed = (e) => toast({ tone: 'danger', title: 'PDF could not be created', text: e.message });
  const downloadPdf = () => buildPdf().then((pdf) => pdf.save(pdfName)).catch(failed);
  const message = invoiceMessage(c, org.name);

  return {
    title: `Invoice ${no}`,
    breadcrumbs: [{ label: 'Charges', href: '#/charges' }, { label: c.reference, href: `#/charges/${c.id}` }, { label: no }],
    actions: [{ id: 'pdf', label: 'Download PDF', icon: 'download' }, { id: 'print', label: 'Print', icon: 'print', variant: 'primary' }],
    html: html`
      <section class="page-head finance-head"><div>
        <p class="page-head__meta">${c.reference} · ${status.toLowerCase()}</p>
        <h1 class="display page-head__title">Invoice ${no}</h1>
        <p class="page-head__lede">${money(c.amountDue)} to ${c.tenantName}, to pay by ${date(c.dueDate)}.</p>
      </div></section>
      <div class="doc-toolbar no-print">
        <a class="btn btn--ghost btn--sm" href="#/charges/${c.id}">${icon('chevronLeft', 15)} Charge</a>
        <button class="btn btn--secondary btn--sm" type="button" data-pdf>${icon('download', 15)} Download PDF</button>
        ${void_ ? '' : html`${portalButton()}<button class="btn btn--secondary btn--sm" type="button" data-whatsapp title="Opens WhatsApp with the message ready; you press Send">${icon('message', 15)} WhatsApp</button>`}
        ${void_ || !canShareFiles() ? '' : html`<button class="btn btn--secondary btn--sm" type="button" data-share>${icon('upload', 15)} Share PDF</button>`}
        <button class="btn btn--primary btn--sm" type="button" data-print>${icon('print', 15)} Print</button>
      </div>
      ${void_ ? '' : portalNote()}
      <div class="doc-stage print-root">${doc}</div>`,
    onAction(id) {
      if (id === 'print') window.print();
      if (id === 'pdf') downloadPdf();
    },
    mount(root) {
      const cleanup = createCleanup();
      cleanup.add(delegate(root, 'click', '[data-print]', () => window.print()));
      cleanup.add(delegate(root, 'click', '[data-pdf]', downloadPdf));
      cleanup.add(delegate(root, 'click', '[data-whatsapp]', () => openWhatsApp(c.tenantPhone, message)));
      cleanup.add(delegate(root, 'click', '[data-portal-send]', (_e, el) => sendInPortal(el, c.tenantId, `${message} Open Payments in your portal to see the invoice and pay.`, 'invoice')));
      cleanup.add(delegate(root, 'click', '[data-share]', () => buildPdf().then((pdf) => sharePdf(pdf.blob(), pdfName, message)).catch(failed)));
      showPortalNote(root, c.tenantId, c.tenantName, 'invoice');
      return cleanup.run;
    },
  };
}

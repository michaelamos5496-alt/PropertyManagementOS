/**
 * Receipt — #/receipts/:paymentId
 * A4 receipt for a payment recorded by staff: print, download as PDF and
 * reprint at any time. A reversed payment's receipt is shown VOID.
 * Balances are as they stood when the payment was recorded, so a reprint
 * always matches the original.
 *
 * FIE issues receipts only for payments staff have confirmed receiving.
 * There is no online payment flow, so no receipt is ever issued for an
 * unverified online transaction.
 */

import { html, delegate, createCleanup } from '../utils/dom.js';
import { money, date } from '../utils/format.js';
import * as repo from '../services/repository.js';
import { icon } from '../components/icons.js';
import { toast } from '../components/toast.js';
import { letterhead, notFoundPage, contactLine } from '../components/financeViews.js';
import { createPdf, loadJpeg, A4 } from '../utils/pdf.js';
import { openWhatsApp, canShareFiles, sharePdf, greetingName } from '../utils/whatsapp.js';

const ONES = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
function words(num) {
  if (num === 0) return 'zero';
  const chunk = (x) => {
    let s = '';
    if (x >= 100) { s += `${ONES[Math.floor(x / 100)]} hundred`; x %= 100; if (x) s += ' and '; }
    if (x >= 20) { s += TENS[Math.floor(x / 10)]; if (x % 10) s += `-${ONES[x % 10]}`; } else if (x) s += ONES[x];
    return s;
  };
  const parts = [];
  for (const [size, name] of [[1e9, 'billion'], [1e6, 'million'], [1e3, 'thousand'], [1, '']]) {
    if (num >= size) {
      parts.push(`${chunk(Math.floor(num / size))}${name ? ` ${name}` : ''}`);
      num %= size;
    }
  }
  return parts.join(' ');
}
const UNITS = { GHS: ['Ghana cedis', 'pesewas'], USD: ['US dollars', 'cents'] };
export function amountInWords(amountMinor, cur) {
  const [major, minor] = UNITS[cur] || [cur, 'hundredths'];
  const whole = Math.floor(amountMinor / 100);
  const frac = amountMinor % 100;
  const text = `${words(whole)} ${major}${frac ? ` and ${words(frac)} ${minor}` : ' only'}`;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export default async function receiptPage(ctx) {
  const { params, orgId } = ctx;
  const [r, payment] = await Promise.all([repo.getReceipt(params.id), repo.getPayment(params.id)]);
  if (!r || !payment || payment.organisationId !== orgId) return notFoundPage('Receipt', '#/payments', 'Payments');
  const void_ = r.status === 'reversed';
  const org = r.organisation;

  const fields = [
    ['Received from', r.tenantName + (r.tenantPhone ? ` · ${r.tenantPhone}` : '')],
    ['Property', r.propertyName],
    ['Unit', r.unitLabel],
    ['Lease reference', r.leaseReference],
    ['Payment method', r.method + (r.momoNetwork ? ` · ${r.momoNetwork}` : '')],
    ['Transaction reference', r.transactionRef || '—'],
    ...(r.senderNumber ? [['Sender’s number', r.senderNumber]] : []),
    ['Payment reference', r.paymentReference],
  ];

  const doc = html`
    <article class="doc" aria-label="Receipt ${r.receiptNumber}">
      ${void_ ? html`<div class="doc-watermark" aria-hidden="true">VOID</div>` : ''}
      ${letterhead(org, 'Receipt', `No. ${r.receiptNumber}\nDate received ${date(r.paidOn)}`)}
      <p style="margin:0 0 6mm"><span class="doc-status ${void_ ? 'doc-status--void' : 'doc-status--ok'}">${void_ ? `Void · payment reversed ${date(r.reversedAt.slice(0, 10))}` : 'Payment received'}</span></p>
      <dl class="doc-grid">${fields.map(([k, v]) => html`<div class="doc-field"><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>
      <div class="doc-amount">
        <div><div class="doc-amount__label">Amount received</div><div class="doc-amount__words">${amountInWords(r.amountMinor, r.currency)}</div></div>
        <div class="doc-amount__value">${money(r.amount)}</div>
      </div>
      <h2 class="doc-section-title">Charges settled</h2>
      <table class="doc-table">
        <thead><tr><th>Charge</th><th>Due</th><th class="is-num">Amount due</th><th class="is-num">Paid now</th><th class="is-num">Remaining</th></tr></thead>
        <tbody>
          ${r.lines.length ? r.lines.map((l) => html`<tr><td>${l.description}<small>${l.reference}</small></td><td>${date(l.dueDate)}</td><td class="is-num">${money(l.amountDue)}</td><td class="is-num">${money(l.applied)}</td><td class="is-num">${money(l.remaining)}</td></tr>`)
            : html`<tr><td colspan="5">Advance payment — not applied to a charge at the time of receipt.</td></tr>`}
          ${r.credit > 0 ? html`<tr><td colspan="3">Held as credit on the tenant’s account (advance / overpayment)</td><td class="is-num">${money(r.credit)}</td><td></td></tr>` : ''}
        </tbody>
        <tfoot><tr><td colspan="3">Total received</td><td class="is-num">${money(r.amount)}</td><td></td></tr></tfoot>
      </table>
      <dl class="doc-grid">
        <div class="doc-field"><dt>Lease balance due after this payment</dt><dd>${money(r.leaseBalance)}</dd></div>
        <div class="doc-field"><dt>Received by</dt><dd>${r.receivedBy}</dd></div>
      </dl>
      ${r.notes ? html`<p class="doc-notes"><strong>Notes:</strong> ${r.notes}</p>` : ''}
      ${void_ ? html`<p class="doc-notes"><strong>Reversal:</strong> ${r.reversalReason}. This receipt is void and does not evidence payment.</p>` : ''}
      <div class="doc-sign"><div>Received by (signature)</div><div>Tenant (signature)</div></div>
      <footer class="doc-foot">
        <span>${org.name}${org.website ? ` · ${org.website}` : ''}</span>
        <span>Recorded manually by staff on ${date(r.issuedAt.slice(0, 10))} · issued with FIE</span>
      </footer>
    </article>`;

  async function buildPdf() {
    const pdf = createPdf();
    const L = 46;
    const R = A4.w - 46;
    const ink = [30, 35, 33];
    const mute = [110, 118, 115];
    let y = 52;
    const logo = await loadJpeg(org.logo);
    let tx = L;
    if (logo) { pdf.image(logo.bytes, logo.w, logo.h, L, y - 6, 40, 40 * (logo.h / logo.w)); tx = L + 50; }
    pdf.text(tx, y + 8, org.name, { size: 13, bold: true });
    const contact = contactLine(org);
    pdf.wrap(contact, 8, 250).forEach((ln, i) => pdf.text(tx, y + 22 + i * 10, ln, { size: 8, color: mute }));
    pdf.text(R, y + 8, 'RECEIPT', { size: 16, bold: true, align: 'right' });
    pdf.text(R, y + 24, `No. ${r.receiptNumber}`, { size: 9, align: 'right', color: mute });
    pdf.text(R, y + 36, `Date received ${date(r.paidOn)}`, { size: 9, align: 'right', color: mute });
    y += 62;
    pdf.line(L, y, R, y, { width: 1.2 });
    y += 22;
    pdf.text(L, y, void_ ? `VOID · PAYMENT REVERSED ${date(r.reversedAt.slice(0, 10))}` : 'PAYMENT RECEIVED', { size: 8, bold: true, color: void_ ? [150, 50, 40] : [47, 95, 62] });
    y += 22;
    const colW = (R - L) / 2;
    fields.forEach(([k, v], i) => {
      const x = L + (i % 2) * colW;
      const yy = y + Math.floor(i / 2) * 30;
      pdf.text(x, yy, k.toUpperCase(), { size: 7, color: mute });
      pdf.text(x, yy + 12, v, { size: 10 });
    });
    y += Math.ceil(fields.length / 2) * 30 + 8;
    pdf.rect(L, y, R - L, 46, { fill: [243, 242, 238] });
    pdf.text(L + 12, y + 18, 'Amount received', { size: 9, color: mute });
    pdf.wrap(amountInWords(r.amountMinor, r.currency), 8, 300).slice(0, 2).forEach((ln, i) => pdf.text(L + 12, y + 31 + i * 10, ln, { size: 8, color: mute }));
    pdf.text(R - 12, y + 29, money(r.amount), { size: 17, bold: true, align: 'right' });
    y += 68;
    pdf.text(L, y, 'CHARGES SETTLED', { size: 7, color: mute });
    y += 12;
    const cols = [L, L + 220, R - 160, R - 80, R];
    const head = ['Charge', 'Due', 'Amount due', 'Paid now', 'Remaining'];
    head.forEach((h, i) => pdf.text(cols[i], y, h.toUpperCase(), { size: 7, color: mute, align: i < 2 ? 'left' : 'right' }));
    y += 6;
    pdf.line(L, y, R, y, { width: 0.8 });
    const right = (x, yy, s) => pdf.text(x, yy, s, { size: 9, align: 'right' });
    const rows = r.lines.length ? r.lines : [];
    for (const l of rows) {
      y += 16;
      pdf.text(L, y, pdf.wrap(l.description, 9, 220)[0], { size: 9 });
      pdf.text(cols[1], y, date(l.dueDate), { size: 9 });
      right(cols[2], y, money(l.amountDue));
      right(cols[3], y, money(l.applied));
      right(cols[4], y, money(l.remaining));
      pdf.text(L, y + 10, l.reference, { size: 7, color: mute });
      y += 8;
      pdf.line(L, y + 4, R, y + 4, { width: 0.3, color: [217, 216, 210] });
    }
    if (!rows.length) { y += 16; pdf.text(L, y, 'Advance payment — not applied to a charge at the time of receipt.', { size: 9 }); y += 6; }
    if (r.credit > 0) { y += 16; pdf.text(L, y, 'Held as credit on the tenant’s account', { size: 9 }); right(cols[3], y, money(r.credit)); y += 6; }
    y += 12;
    pdf.line(L, y, R, y, { width: 0.8 });
    y += 14;
    pdf.text(L, y, 'Total received', { size: 9, bold: true });
    pdf.text(cols[3], y, money(r.amount), { size: 9, bold: true, align: 'right' });
    y += 30;
    pdf.text(L, y, 'LEASE BALANCE DUE AFTER THIS PAYMENT', { size: 7, color: mute });
    pdf.text(L + colW, y, 'RECEIVED BY', { size: 7, color: mute });
    pdf.text(L, y + 12, money(r.leaseBalance), { size: 10 });
    pdf.text(L + colW, y + 12, r.receivedBy, { size: 10 });
    y += 34;
    for (const note of [r.notes ? `Notes: ${r.notes}` : '', void_ ? `Reversal: ${r.reversalReason}. This receipt is void and does not evidence payment.` : ''].filter(Boolean)) {
      for (const ln of pdf.wrap(note, 9, R - L)) { pdf.text(L, y, ln, { size: 9, color: ink }); y += 12; }
      y += 4;
    }
    y = Math.max(y + 30, 700);
    pdf.line(L, y, L + 200, y, { width: 0.5 });
    pdf.line(R - 200, y, R, y, { width: 0.5 });
    pdf.text(L, y + 12, 'Received by (signature)', { size: 8, color: mute });
    pdf.text(R - 200, y + 12, 'Tenant (signature)', { size: 8, color: mute });
    pdf.line(L, 800, R, 800, { width: 0.3, color: [217, 216, 210] });
    pdf.text(L, 812, `${org.name}${org.website ? ` · ${org.website}` : ''}`, { size: 7.5, color: mute });
    pdf.text(R, 812, `Recorded manually by staff on ${date(r.issuedAt.slice(0, 10))} · issued with FIE`, { size: 7.5, color: mute, align: 'right' });
    if (void_) pdf.rotated(A4.w / 2, A4.h / 2, 'VOID', { size: 110, color: [240, 205, 200], angle: 28 });
    return pdf;
  }
  const pdfName = `${r.receiptNumber}${void_ ? '-VOID' : ''}.pdf`;
  const downloadPdf = async () => (await buildPdf()).save(pdfName);
  const failed = (e) => toast({ tone: 'danger', title: 'PDF could not be created', text: e.message });

  /** The receipt in a WhatsApp message: amount, date, what it paid, receipt number, balance left. */
  const settled = [...new Set(r.lines.map((l) => l.description))];
  const whatsappText = [
    `Hello ${greetingName(r.tenantName)}, thank you. ${org.name} has received ${money(r.amount)} from you on ${date(r.paidOn)}`,
    `${r.unitLabel && r.unitLabel !== '—' ? ` for unit ${r.unitLabel}` : ''}${settled.length ? ` (${settled.slice(0, 3).join(', ')}${settled.length > 3 ? '…' : ''})` : ''}.`,
    ` Receipt ${r.receiptNumber}.`,
    r.leaseBalance > 0 ? ` Balance still due on your lease: ${money(r.leaseBalance)}.` : ' Your lease is fully paid up to date.',
  ].join('');

  return {
    title: `Receipt ${r.receiptNumber}`,
    breadcrumbs: [{ label: 'Payments', href: '#/payments' }, { label: r.paymentReference, href: `#/payments/${params.id}` }, { label: r.receiptNumber }],
    actions: [
      { id: 'pdf', label: 'Download PDF', icon: 'download' },
      { id: 'print', label: 'Print', icon: 'print', variant: 'primary' },
    ],
    html: html`
      <section class="page-head finance-head">
        <div>
          <p class="page-head__meta">${r.paymentReference} · ${void_ ? 'void' : 'confirmed'}</p>
          <h1 class="display page-head__title">Receipt ${r.receiptNumber}</h1>
          <p class="page-head__lede">${money(r.amount)} from ${r.tenantName}, received ${date(r.paidOn)}. Reprint or download at any time; the figures never change.</p>
        </div>
      </section>
      <div class="doc-toolbar no-print">
        <a class="btn btn--ghost btn--sm" href="#/payments/${params.id}">${icon('chevronLeft', 15)} Payment</a>
        <button class="btn btn--secondary btn--sm" type="button" data-pdf>${icon('download', 15)} Download PDF</button>
        ${void_ ? '' : html`<button class="btn btn--secondary btn--sm" type="button" data-whatsapp title="Opens WhatsApp with the message ready; you press Send">${icon('message', 15)} WhatsApp</button>`}
        ${void_ || !canShareFiles() ? '' : html`<button class="btn btn--secondary btn--sm" type="button" data-share>${icon('upload', 15)} Share PDF</button>`}
        <button class="btn btn--primary btn--sm" type="button" data-print>${icon('print', 15)} Print</button>
      </div>
      <div class="doc-stage print-root">${doc}</div>`,
    onAction(id) {
      if (id === 'print') window.print();
      if (id === 'pdf') downloadPdf().catch(failed);
    },
    mount(root) {
      const cleanup = createCleanup();
      cleanup.add(delegate(root, 'click', '[data-print]', () => window.print()));
      cleanup.add(delegate(root, 'click', '[data-pdf]', () => downloadPdf().catch(failed)));
      cleanup.add(delegate(root, 'click', '[data-whatsapp]', () => openWhatsApp(r.tenantPhone, whatsappText)));
      cleanup.add(delegate(root, 'click', '[data-share]', () => buildPdf().then((pdf) => sharePdf(pdf.blob(), pdfName, whatsappText)).catch(failed)));
      return cleanup.run;
    },
  };
}

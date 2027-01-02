/**
 * Check a payment a tenant says they made, then record it. Missing details
 * (sender, reference, transaction ID) are flagged and have to be confirmed by
 * the person checking; recording is the normal record-payment form, filled in.
 */
import { html } from '../utils/dom.js';
import { date } from '../utils/format.js';
import { icon } from './icons.js';
import { openModal } from './modal.js';
import { toast } from './toast.js';
import { field, readForm, setBusy } from './formKit.js';
import { openRecordPayment } from './financeForms.js';
import { mountPhotos } from './tenantPhotos.js';
import * as repo from '../services/repository.js';
import * as notices from '../services/paymentNotices.js';

const { PAYMENT_METHODS, MOMO_NETWORKS } = repo.catalog;
const first = (name) => String(name || '').trim().split(/\s+/)[0];

/** A short message to the tenant about a notice: a question, or why it was refused. */
function openNoticeText({ notice, action, title, subtitle, text, confirmLabel, tone = 'primary' }) {
  const dialog = openModal({
    title, subtitle, className: 'modal--form',
    body: html`<form class="form" id="notice-text" novalidate>
      ${field({ name: 'text', label: 'What the tenant will read', full: true, control: html`<textarea class="input" name="text" rows="4" maxlength="500">${text}</textarea>` })}
      <p class="field__error" role="alert" data-problem></p></form>`,
    footer: html`<button class="btn btn--ghost" type="button" data-modal-close>Cancel</button><button class="btn btn--${tone}" type="submit" form="notice-text" data-submit>${confirmLabel}</button>`,
  });
  const form = dialog.element.querySelector('#notice-text');
  const submit = dialog.element.querySelector('[data-submit]');
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const value = form.elements.text.value.trim();
    if (value.length < 3) { form.querySelector('[data-problem]').textContent = 'Write a short message.'; return; }
    setBusy(submit, true, confirmLabel);
    try {
      await (action === 'ask' ? notices.askTenant(notice.id, value) : notices.refuseNotice(notice.id, value));
      dialog.close();
      toast({ tone: 'success', title: action === 'ask' ? `${first(notice.tenantName)} has been asked` : 'Marked as not received', text: action === 'ask' ? 'You’ll see their answer here.' : 'Nothing was recorded. The tenant can see why.' });
      await notices.refreshNotices();
    } catch (e) { setBusy(submit, false, confirmLabel); form.querySelector('[data-problem]').textContent = e.message; }
  });
}

export function openPaymentReview({ orgId, notice }) {
  const n = notice;
  const cash = n.method === 'cash';
  const flagged = n.missing.length > 0;
  const needsId = ['mobile_money', 'bank_transfer'].includes(n.method);
  const gap = (key) => (n.missing.includes(key) ? 'The tenant left this out.' : '');
  const dialog = openModal({
    title: `${notices.noticeAmount(n)} from ${n.tenantName}`,
    subtitle: `${PAYMENT_METHODS[n.method].label}${n.momoNetwork ? ` · ${MOMO_NETWORKS[n.momoNetwork]}` : ''} · paid ${date(n.paidOn)}`,
    className: 'modal--form',
    body: html`
      <form class="form" id="review-form" novalidate>
        ${flagged ? html`<div class="notice notice--warning">${icon('alert', 16)}<span><strong>Missing: ${notices.missingText(n)}.</strong> Find the payment in your ${cash ? 'cash book' : 'account or Mobile Money messages'}, or ask the tenant, then fill it in below.</span></div>`
          : html`<div class="notice">${icon('info', 16)}<span>Check that this money is in your ${cash ? 'cash book' : 'account or Mobile Money'} before you confirm. Nothing is recorded yet.</span></div>`}
        ${n.status === 'asked' ? html`<div class="notice">${icon('message', 16)}<span>Waiting for the tenant to answer: “${n.officeNote}”</span></div>` : ''}
        <div class="form-grid">
          ${field({ name: 'senderName', label: cash ? 'Paid by' : 'Sender’s name', hint: gap('sender'), control: html`<input class="input" name="senderName" maxlength="120" value="${n.senderName}">` })}
          ${field({ name: 'reference', label: cash ? 'Given to' : 'Reference', hint: gap('reference'), control: html`<input class="input" name="reference" maxlength="80" value="${n.reference}">` })}
          ${cash ? '' : field({ name: 'transactionId', label: 'Transaction ID', full: true, hint: gap('transaction_id') || 'FIE checks it hasn’t been recorded before.', control: html`<input class="input num" name="transactionId" maxlength="60" value="${n.transactionId}" autocomplete="off">` })}
        </div>
        <dl class="kv">${n.senderNumber ? html`<dt>Sender’s number</dt><dd class="num">${n.senderNumber}</dd>` : ''}${n.note ? html`<dt>Note</dt><dd>${n.note}</dd>` : ''}<dt>Sent</dt><dd>${date(n.at.slice(0, 10))}</dd></dl>
        <div data-proof></div>
        <label class="notice notice--info credit-confirm"><input type="checkbox" name="checked">
          <span><strong>I’ve checked that this money arrived${flagged ? ', and confirmed the missing details' : ''}.</strong></span></label>
        <p class="field__error" role="alert" data-problem></p>
      </form>`,
    footer: html`
      <button class="btn btn--ghost" type="button" data-refuse>Not received</button>
      <button class="btn btn--secondary" type="button" data-ask>Ask the tenant</button>
      <button class="btn btn--primary" type="submit" form="review-form" data-submit>Confirm and record</button>`,
  });
  const el = dialog.element;
  const form = el.querySelector('#review-form');
  const submit = el.querySelector('[data-submit]');
  if (n.photos) mountPhotos(el.querySelector('[data-proof]'), 'payment', n.id, `Proof from ${n.tenantName}`);

  el.querySelector('[data-ask]').addEventListener('click', () => {
    dialog.close();
    openNoticeText({ notice: n, action: 'ask', title: `Ask ${first(n.tenantName)}`, confirmLabel: 'Send', subtitle: n.portal ? 'They see it in their portal, under Payments and Messages.' : 'Their portal access is off, so they won’t see this until you turn it on. Call them instead.',
      text: `Hello ${first(n.tenantName)}, thank you for telling us about your payment of ${notices.noticeAmount(n)}. ${flagged ? `Please add the ${notices.missingText(n)} in your portal, under Payments` : 'We can’t find it yet. Please check the details you sent'}, so we can confirm it.` });
  });
  el.querySelector('[data-refuse]').addEventListener('click', () => {
    dialog.close();
    openNoticeText({ notice: n, action: 'refused', title: 'Payment not received', subtitle: 'Nothing is recorded and the tenant still owes the amount.', confirmLabel: 'Mark as not received', tone: 'danger',
      text: `We could not find a payment of ${notices.noticeAmount(n)} made on ${date(n.paidOn)}. Please contact the office.` });
  });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const d = readForm(form);
    const details = { senderName: (d.senderName || '').trim(), reference: (d.reference || '').trim(), transactionId: (d.transactionId || '').trim() };
    const problem = !details.senderName ? 'Enter the sender’s name.'
      : needsId && details.transactionId.length < 3 ? 'Enter the transaction ID from your account or from the tenant.'
        : !details.reference ? (cash ? 'Enter who received the cash.' : 'Enter the reference used. If the payment had none, write “None”.')
          : !form.elements.checked.checked ? 'Tick the box once you have checked that the money arrived.' : '';
    form.querySelector('[data-problem]').textContent = problem;
    if (problem) return;
    setBusy(submit, true, 'Confirm and record');
    try { await notices.claimNotice(n.id, details); } catch (e) {
      setBusy(submit, false, 'Confirm and record');
      form.querySelector('[data-problem]').textContent = e.message;
      notices.refreshNotices();
      return;
    }
    dialog.close();
    let recorded = false;
    openRecordPayment({
      orgId, tenantId: n.tenantId, leaseId: n.leaseId,
      prefill: { noticeId: n.id, amountMinor: n.amountMinor, method: n.method, paidOn: n.paidOn, ...(n.momoNetwork ? { momoNetwork: n.momoNetwork } : {}), senderNumber: n.senderNumber, transactionRef: details.transactionId,
        notes: `Sent by the tenant in their portal. ${cash ? 'Given to' : 'Reference'}: ${details.reference}. ${cash ? 'Paid by' : 'Sender'}: ${details.senderName}.` },
      onSaved: async (payment) => {
        recorded = true;
        try { await notices.finishNotice(n.id, payment.id); toast({ tone: 'success', title: 'The tenant can see it', text: `Receipt ${payment.receiptNumber} is in ${first(n.tenantName)}’s portal.` }); } catch { /* closed on the next refresh */ }
        notices.refreshNotices();
      },
      onClosed: () => { if (!recorded) notices.releaseNotice(n.id).then(() => notices.refreshNotices()); },
    });
  });
}

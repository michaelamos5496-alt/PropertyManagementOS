/**
 * Finance dialogs (Phase 4): the five-step record-payment workflow, charge
 * create / edit / adjust / cancel, schedule generation, payment reversal,
 * deposit movements, expenses and arrears follow-ups.
 *
 * Every rule is enforced again by js/services/financeService.js; checks
 * here only give earlier, friendlier feedback. Amounts are typed as text and
 * parsed to integer minor units (js/utils/money.js), never as floats.
 *
 * Payments are recorded MANUALLY by staff from money already received.
 * Nothing here collects money or contacts a bank or Mobile Money provider.
 */

import { html, $, $$, mount, delegate } from '../utils/dom.js';
import { money, date, pluralize, currency } from '../utils/format.js';
import { ymd, isDay, addDays } from '../utils/dates.js';
import { parseMoney, fromMinor, minorToFixed } from '../utils/money.js';
import { openModal } from './modal.js';
import { toast } from './toast.js';
import { icon } from './icons.js';
import { CHARGE_STATUS, statusOf, manualNotice, contactLine, invoiceMessage } from './financeViews.js';
import { FIE_ICON } from './brand.js';
import { portalState } from './portalSend.js';
import { invoiceLines, invoiceNumber, lineAmount, parseQuantity, payToLines } from '../utils/invoice.js';
import {
  field, section, options, readForm, bindValidation, applyServerError, showError, formErrorBanner, setBusy, demoNotice, rules,
} from './formKit.js';
import * as repo from '../services/repository.js';
import { openWhatsApp, greetingName, waNumber } from '../utils/whatsapp.js';
import { homeName, unitName } from '../utils/unitName.js';

const {
  PAYMENT_METHODS, MOMO_NETWORKS, EXPENSE_CATEGORIES, DEPOSIT_TXN_TYPES, DEPOSIT_DEDUCTION_REASONS,
  CHARGE_CANCEL_REASONS, ADJUSTMENT_REASONS, FOLLOW_UP_TYPES,
} = repo.catalog;

const REFERENCE_REQUIRED = new Set(['bank_transfer', 'mobile_money', 'cheque', 'card']);
const REF_LABEL = {
  bank_transfer: 'Bank transaction reference',
  mobile_money: 'Mobile Money transaction ID',
  cheque: 'Cheque number',
  card: 'Card terminal / approval reference',
  cash: 'Reference',
  other: 'Reference',
};

const cur = () => currency().code;
const moneyRule = (label, { optional = false } = {}) => (v) => {
  if (!v) return optional ? '' : `${label} is required.`;
  const minor = parseMoney(v, cur());
  if (minor === null) return `${label}: use a number with up to two decimals.`;
  if (minor <= 0) return `${label} must be more than zero.`;
  return '';
};
const dayRule = (label, { notFuture = false } = {}) => (v) => {
  if (!isDay(v)) return `Choose the ${label.toLowerCase()}.`;
  if (notFuture && v > ymd()) return `${label} can’t be in the future.`;
  return '';
};
const minor = (v) => parseMoney(v, cur()) ?? 0;
const fmtMinor = (m) => money(fromMinor(m, cur()));
const fixed = (m) => minorToFixed(m, cur());

async function save(form, submit, run, { success, onSaved, dialog }) {
  const label = submit.textContent;
  setBusy(submit, true, label);
  try {
    const result = await run();
    dialog.close();
    toast({ tone: 'success', ...success(result) });
    onSaved?.(result);
  } catch (error) {
    setBusy(submit, false, label);
    applyServerError(form, error);
  }
}

/** File inputs keep only a description of the file in demo mode. */
function attachmentOf(input) {
  const file = input?.files?.[0];
  return file ? { name: file.name, sizeKb: Math.round(file.size / 1024), type: file.type } : null;
}

const attachmentField = (name = 'attachment', label = 'Proof of payment') => field({
  name, label, optional: true, full: true,
  hint: 'Bank slip, MoMo screenshot or cheque image. Only the file name is recorded; the file itself is not uploaded yet.',
  control: html`<input class="input" type="file" name="${name}" accept="image/*,application/pdf">`,
});

/* ====================================================================== */
/* Record a payment — five steps                                           */
/* ====================================================================== */

const STEPS = ['Tenant', 'Lease', 'Charges', 'Payment', 'Review'];

/**
 * openRecordPayment({ orgId, tenantId?, leaseId?, chargeId?, onSaved })
 * A chargeId pre-selects its tenant, lease and that charge. prefill: a payment
 * the tenant told us about (components/paymentReview.js), opened at Payment.
 */
export async function openRecordPayment({ orgId, tenantId = '', leaseId = '', chargeId = '', prefill = null, onSaved, onClosed } = {}) {
  const state = {
    step: 0,
    tenants: [],
    tenantQuery: '',
    tenantId,
    context: null,
    leaseId,
    alloc: new Map(), // chargeId → amount text
    pay: { amount: '', paidOn: ymd(), method: 'mobile_money', transactionRef: '', momoNetwork: 'mtn', senderNumber: '', notes: '', attachment: null, acceptCredit: false, confirmReuse: false, ...(prefill ? { ...prefill, amount: fixed(prefill.amountMinor), momoNetwork: prefill.momoNetwork || 'mtn' } : {}) },
    dupWarning: '',
    sharedNote: '',
    error: '',
    busy: false,
  };

  const dialog = openModal({
    title: 'Record a payment',
    subtitle: 'Money already received from a tenant. FIE records it; it does not collect it.',
    size: 'wide',
    onClose: () => onClosed?.(),
    className: 'modal--form modal--wizard',
    body: html`<div class="wizard" data-wizard><div class="wizard__loading meta">Loading…</div></div>`,
    footer: html`
      <button class="btn btn--ghost" type="button" data-wiz-back>Cancel</button>
      <span class="wizard__foot-note meta" data-wiz-note></span>
      <button class="btn btn--primary" type="button" data-wiz-next>Continue</button>`,
  });
  const root = $('[data-wizard]', dialog.element);
  const backBtn = $('[data-wiz-back]', dialog.element);
  const nextBtn = $('[data-wiz-next]', dialog.element);
  const noteEl = $('[data-wiz-note]', dialog.element);

  try {
    state.tenants = await repo.listPayableTenants(orgId);
    if (chargeId) {
      const charge = await repo.getCharge(chargeId);
      if (charge) {
        state.tenantId = charge.tenantId;
        state.leaseId = charge.leaseId;
        state.alloc.set(charge.id, fixed(charge.outstandingMinor));
      }
    }
    if (state.tenantId) {
      await loadContext();
      state.step = state.leaseId ? 2 : 1;
      if (prefill && state.leaseId) {
        allocateOldestFirst(prefill.amountMinor);
        state.step = 3;
        if (prefill.transactionRef) await checkReference(prefill.transactionRef);
      } else if (state.leaseId && !state.alloc.size) preselectDue();
    }
  } catch (error) {
    state.error = error.message;
  }
  render();

  async function loadContext() {
    state.context = await repo.getPaymentContext(orgId, state.tenantId);
    if (!state.context) { state.error = 'Tenant not found.'; return; }
    const leases = state.context.leases;
    if (!leases.some((l) => l.id === state.leaseId)) state.leaseId = leases.length === 1 ? leases[0].id : (leases.find((l) => l.openMinor > 0)?.id || leases.find((l) => l.current)?.id || '');
  }

  function lease() { return state.context?.leases.find((l) => l.id === state.leaseId) || null; }
  function openCharges() { return lease()?.open || []; }
  function allocatedMinor() { return [...state.alloc.values()].reduce((s, v) => s + minor(v), 0); }

  function preselectDue() {
    state.alloc.clear();
    for (const c of openCharges()) if (c.isDue) state.alloc.set(c.id, fixed(c.outstandingMinor));
  }

  /** Spread an amount across the open charges, oldest first. */
  function allocateOldestFirst(totalMinor) {
    state.alloc.clear();
    for (const line of repo.suggestAllocation(openCharges(), totalMinor).lines) state.alloc.set(line.chargeId, fixed(line.amountMinor));
  }

  /* ---- Rendering ------------------------------------------------------ */

  function stepper() {
    return html`
      <ol class="wizard__steps" aria-label="Steps">
        ${STEPS.map((s, i) => html`<li class="wizard__step ${i === state.step ? 'is-current' : ''} ${i < state.step ? 'is-done' : ''}" ${i === state.step ? 'aria-current="step"' : ''}><span class="wizard__dot">${i < state.step ? icon('check', 12) : i + 1}</span><span>${s}</span></li>`)}
      </ol>`;
  }

  function summaryBar() {
    const t = state.context?.tenant;
    const l = lease();
    if (!t) return '';
    return html`
      <div class="wizard__context">
        <span><strong>${t.name}</strong>${t.phone ? html` · ${t.phone}` : ''}</span>
        ${l && state.step > 1 ? html`<span>${l.reference || 'Lease'} · ${unitName(l.unitLabel)} · ${l.propertyName}</span>` : ''}
        ${state.context.creditMinor > 0 ? html`<span class="badge badge--info">Credit ${fmtMinor(state.context.creditMinor)}</span>` : ''}
      </div>`;
  }

  function stepTenant() {
    const q = state.tenantQuery.trim().toLowerCase();
    const list = state.tenants.filter((t) => !q || `${t.name} ${t.phone}`.toLowerCase().includes(q));
    return html`
      <div class="wizard__body">
        <label class="input-icon">${icon('search', 15)}<span class="sr-only">Find tenant</span>
          <input class="input" type="search" data-tenant-search value="${state.tenantQuery}" placeholder="Search tenant name or phone" autocomplete="off">
        </label>
        <div class="pick-list" role="radiogroup" aria-label="Tenant">
          ${list.length ? list.slice(0, 60).map((t) => html`
            <label class="pick-row ${t.id === state.tenantId ? 'is-selected' : ''}">
              <input type="radio" name="tenant" value="${t.id}" ${t.id === state.tenantId ? 'checked' : ''}>
              <span class="pick-row__main"><strong>${t.name}</strong><span class="meta">${t.phone || 'No phone'}${t.archived ? ' · archived' : ''}</span></span>
              <span class="pick-row__aside num ${t.outstandingMinor ? 'text-danger' : 'subtle'}">${t.outstandingMinor ? `${money(t.outstanding)} due` : 'Nothing due'}</span>
            </label>`) : html`<p class="meta">No tenant matches “${state.tenantQuery}”. Only tenants with a lease can pay rent.</p>`}
        </div>
        ${list.length > 60 ? html`<p class="meta">Showing 60 of ${list.length}. Refine the search.</p>` : ''}
      </div>`;
  }

  function stepLease() {
    const leases = state.context?.leases || [];
    return html`
      <div class="wizard__body">
        ${summaryBar()}
        <p class="meta">Which lease and unit is this payment for?</p>
        <div class="pick-list" role="radiogroup" aria-label="Lease">
          ${leases.map((l) => html`
            <label class="pick-row ${l.id === state.leaseId ? 'is-selected' : ''}">
              <input type="radio" name="lease" value="${l.id}" ${l.id === state.leaseId ? 'checked' : ''}>
              <span class="pick-row__main"><strong>${unitName(l.unitLabel)} · ${l.propertyName}</strong>
                <span class="meta">${l.reference || ''} · ${date(l.startDate)} – ${date(l.lastDay)} · ${l.status}</span></span>
              <span class="pick-row__aside num ${l.openMinor ? 'text-danger' : 'subtle'}">${l.openMinor ? `${fmtMinor(l.openMinor)} due` : l.open.length ? `${pluralize(l.open.length, 'future charge')}` : 'Settled'}</span>
            </label>`)}
        </div>
      </div>`;
  }

  function stepCharges() {
    const open = openCharges();
    const total = allocatedMinor();
    return html`
      <div class="wizard__body">
        ${summaryBar()}
        <div class="wizard__row">
          <p class="meta">Tick the charges this payment settles. Part-payments are fine: change the amount on a line. Future charges can be paid in advance.</p>
          ${open.length ? html`<button class="btn btn--ghost btn--sm" type="button" data-select-due>Select all due</button>` : ''}
        </div>
        ${open.length ? html`
          <div class="table-wrap">
            <table class="table table--compact alloc-table">
              <thead><tr><th scope="col"><span class="sr-only">Apply</span></th><th scope="col">Charge</th><th scope="col">Due</th><th scope="col">Status</th><th scope="col" class="is-num">Outstanding</th><th scope="col" class="is-num">Apply</th></tr></thead>
              <tbody>
                ${open.map((c) => {
                  const on = state.alloc.has(c.id);
                  return html`
                    <tr class="${on ? 'is-selected' : ''}">
                      <td><input type="checkbox" data-alloc-check="${c.id}" ${on ? 'checked' : ''} aria-label="Apply to ${c.description}"></td>
                      <td><div>${c.description}</div><div class="meta">${c.reference}</div></td>
                      <td class="num">${date(c.dueDate)}</td>
                      <td>${statusOf(CHARGE_STATUS, c.status)}</td>
                      <td class="is-num num">${money(c.balance)}</td>
                      <td class="is-num"><input class="input input--sm num alloc-input" inputmode="decimal" data-alloc-amount="${c.id}" value="${state.alloc.get(c.id) || ''}" placeholder="0.00" ${on ? '' : 'disabled'} aria-label="Amount applied to ${c.description}"></td>
                    </tr>`;
                })}
              </tbody>
              <tfoot><tr><td colspan="5">Applied to charges</td><td class="is-num num" data-alloc-total>${fmtMinor(total)}</td></tr></tfoot>
            </table>
          </div>` : html`
          <div class="notice">${icon('info', 16)}<span>This lease has no open charges. You can still record the money as an advance payment: it is kept as credit on the tenant’s account and applied to future charges.</span></div>`}
      </div>`;
  }

  function stepPayment() {
    const p = state.pay;
    const allocated = allocatedMinor();
    const amt = minor(p.amount);
    const excess = amt - allocated;
    const isMomo = p.method === 'mobile_money';
    return html`
      <form class="wizard__body form" data-pay-form novalidate>
        ${summaryBar()}
        <div class="form-grid">
          ${field({ name: 'amount', label: `Amount received (${cur()})`, hint: allocated ? `Applied to charges: ${fmtMinor(allocated)}` : 'Not applied to a charge yet: it will be kept as credit.', control: html`<input class="input num" name="amount" inputmode="decimal" value="${p.amount}" placeholder="0.00" autocomplete="off">` })}
          ${field({ name: 'paidOn', label: 'Date received', control: html`<input class="input num" type="date" name="paidOn" value="${p.paidOn}" max="${ymd()}">` })}
          ${field({ name: 'method', label: 'Method', control: html`<select class="input" name="method">${options(Object.entries(PAYMENT_METHODS).map(([k, v]) => [k, v.label]), p.method)}</select>` })}
          ${field({ name: 'transactionRef', label: REF_LABEL[p.method] || 'Reference', optional: !REFERENCE_REQUIRED.has(p.method), hint: 'Checked against every recorded payment so the same transfer is never recorded twice.', control: html`<input class="input" name="transactionRef" value="${p.transactionRef}" maxlength="60" autocomplete="off">` })}
          ${isMomo ? html`
            ${field({ name: 'momoNetwork', label: 'Network', control: html`<select class="input" name="momoNetwork">${options(Object.entries(MOMO_NETWORKS), p.momoNetwork)}</select>` })}
            ${field({ name: 'senderNumber', label: 'Sender’s number', optional: true, control: html`<input class="input num" name="senderNumber" value="${p.senderNumber}" inputmode="tel" placeholder="024 412 3456">` })}` : ''}
          ${attachmentField()}
          ${field({ name: 'notes', label: 'Notes', optional: true, full: true, control: html`<textarea class="input" name="notes" maxlength="500" placeholder="Paid at the office, part of an agreed instalment plan…">${p.notes}</textarea>` })}
        </div>
        ${state.dupWarning ? html`<div class="notice notice--danger">${icon('alert', 16)}<span>${state.dupWarning}</span></div>
          <label class="notice notice--info credit-confirm">
            <input type="checkbox" name="confirmReuse" ${p.confirmReuse ? 'checked' : ''}>
            <span><strong>I've checked: this is not the same payment recorded twice.</strong> For example, one transfer paid both the deposit and the rent. The payment will note that you confirmed it.</span>
          </label>` : ''}
        ${!state.dupWarning && state.sharedNote ? html`<div class="notice">${icon('info', 16)}<span>${state.sharedNote}</span></div>` : ''}
        ${amt && excess < 0 ? html`
          <div class="notice notice--warning" data-field="allocations">${icon('alert', 16)}<span>The amount received is ${fmtMinor(-excess)} less than you applied to charges.
            <button class="btn btn--link" type="button" data-rebalance>Apply ${fmtMinor(amt)} oldest charge first</button></span></div>` : ''}
        ${amt && excess > 0 ? html`
          <label class="notice notice--info credit-confirm">
            <input type="checkbox" name="acceptCredit" ${p.acceptCredit ? 'checked' : ''}>
            <span><strong>Keep ${fmtMinor(excess)} as advance credit.</strong> It stays on ${state.context.tenant.name}’s account as unapplied credit, visible on their profile, and can be applied to later charges.</span>
          </label>
          <div class="field" data-field="acceptCredit"><span class="field__error" role="alert"></span></div>` : ''}
        ${p.attachment ? html`<p class="meta">${icon('file', 14)} ${p.attachment.name} (${p.attachment.sizeKb} KB) — name recorded only.</p>` : ''}
      </form>`;
  }

  function stepReview() {
    const p = state.pay;
    const l = lease();
    const amt = minor(p.amount);
    const lines = openCharges().filter((c) => state.alloc.has(c.id) && minor(state.alloc.get(c.id)) > 0);
    const allocated = allocatedMinor();
    return html`
      <div class="wizard__body">
        <dl class="review-grid">
          <div><dt>Tenant</dt><dd>${state.context.tenant.name}</dd></div>
          <div><dt>Lease · unit</dt><dd>${l.reference || '—'} · ${unitName(l.unitLabel)}, ${l.propertyName}</dd></div>
          <div><dt>Amount received</dt><dd class="num figure">${fmtMinor(amt)}</dd></div>
          <div><dt>Date</dt><dd>${date(p.paidOn)}</dd></div>
          <div><dt>Method</dt><dd>${PAYMENT_METHODS[p.method].label}${p.method === 'mobile_money' ? ` · ${MOMO_NETWORKS[p.momoNetwork] || ''}` : ''}</dd></div>
          <div><dt>Reference</dt><dd>${p.transactionRef || '—'}${p.senderNumber ? ` · from ${p.senderNumber}` : ''}</dd></div>
        </dl>
        <div class="table-wrap">
          <table class="table table--compact">
            <thead><tr><th scope="col">Charge</th><th scope="col">Due</th><th scope="col" class="is-num">Outstanding</th><th scope="col" class="is-num">Applied</th><th scope="col" class="is-num">Left to pay</th></tr></thead>
            <tbody>
              ${lines.map((c) => {
                const a = minor(state.alloc.get(c.id));
                return html`<tr><td>${c.description}<div class="meta">${c.reference}</div></td><td class="num">${date(c.dueDate)}</td><td class="is-num num">${money(c.balance)}</td><td class="is-num num">${fmtMinor(a)}</td><td class="is-num num">${fmtMinor(c.outstandingMinor - a)}</td></tr>`;
              })}
              ${amt > allocated ? html`<tr><td colspan="3"><strong>Advance credit</strong> <span class="meta">kept on the tenant’s account</span></td><td class="is-num num">${fmtMinor(amt - allocated)}</td><td></td></tr>` : ''}
            </tbody>
          </table>
        </div>
        ${p.notes ? html`<p class="meta">Notes: ${p.notes}</p>` : ''}
        ${manualNotice()}
        <div class="notice">${icon('receipt', 16)}<span>A receipt number is issued when you record it. The payment can’t be edited afterwards; a mistake is corrected by reversing it with a reason.</span></div>
        ${state.error ? html`<div class="notice notice--danger" role="alert">${icon('alert', 16)}<span>${state.error}</span></div>` : ''}
      </div>`;
  }

  function render() {
    const body = [stepTenant, stepLease, stepCharges, stepPayment, stepReview][state.step]();
    mount(root, html`${stepper()}${state.error && state.step !== 4 ? html`<div class="notice notice--danger" role="alert">${icon('alert', 16)}<span>${state.error}</span></div>` : ''}${body}`);
    backBtn.textContent = state.step === 0 ? 'Cancel' : 'Back';
    nextBtn.textContent = state.step === 4 ? 'Record payment' : 'Continue';
    nextBtn.disabled = state.busy;
    noteEl.textContent = `Step ${state.step + 1} of ${STEPS.length}`;
    const focusTarget = state.step === 0 ? $('[data-tenant-search]', root) : null;
    if (focusTarget && !state.tenantId) focusTarget.focus();
  }

  /* ---- Events ----------------------------------------------------------- */

  function readPayForm() {
    const form = $('[data-pay-form]', root);
    if (!form) return;
    const d = readForm(form);
    Object.assign(state.pay, {
      amount: d.amount || '', paidOn: d.paidOn || '', method: d.method || 'cash', transactionRef: d.transactionRef || '',
      momoNetwork: d.momoNetwork || state.pay.momoNetwork, senderNumber: d.senderNumber || '', notes: d.notes || '',
      acceptCredit: Boolean(form.elements.acceptCredit?.checked),
      confirmReuse: Boolean(form.elements.confirmReuse?.checked),
    });
    const att = attachmentOf(form.elements.attachment);
    if (att) state.pay.attachment = att;
  }

  let searchTimer;
  delegate(root, 'input', '[data-tenant-search]', (_e, el) => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      state.tenantQuery = el.value;
      const caret = el.selectionStart;
      render();
      const input = $('[data-tenant-search]', root);
      input.focus();
      try { input.setSelectionRange(caret, caret); } catch { /* ignore */ }
    }, 150);
  });
  delegate(root, 'change', 'input[name="tenant"]', async (_e, el) => {
    if (state.tenantId !== el.value) { state.tenantId = el.value; state.leaseId = ''; state.alloc.clear(); state.context = null; }
    $$('.pick-row', root).forEach((r) => r.classList.toggle('is-selected', r.contains(el)));
  });
  delegate(root, 'dblclick', '.pick-row', () => next());
  delegate(root, 'change', 'input[name="lease"]', (_e, el) => {
    if (state.leaseId !== el.value) { state.leaseId = el.value; state.alloc.clear(); }
    $$('.pick-row', root).forEach((r) => r.classList.toggle('is-selected', r.contains(el)));
  });
  delegate(root, 'change', '[data-alloc-check]', (_e, el) => {
    const c = openCharges().find((x) => x.id === el.dataset.allocCheck);
    if (el.checked) state.alloc.set(c.id, fixed(c.outstandingMinor));
    else state.alloc.delete(c.id);
    render();
  });
  delegate(root, 'input', '[data-alloc-amount]', (_e, el) => {
    state.alloc.set(el.dataset.allocAmount, el.value.trim());
    const t = $('[data-alloc-total]', root);
    if (t) t.textContent = fmtMinor(allocatedMinor());
  });
  delegate(root, 'click', '[data-select-due]', () => { preselectDue(); render(); });
  delegate(root, 'change', '[data-pay-form] select[name="method"]', () => { readPayForm(); render(); });
  delegate(root, 'change', '[data-pay-form] input[name="amount"]', () => { readPayForm(); render(); });
  delegate(root, 'change', '[data-pay-form] input[name="acceptCredit"]', (_e, el) => {
    state.pay.acceptCredit = el.checked;
    const wrap = root.querySelector('[data-field="acceptCredit"]');
    if (wrap && el.checked) { wrap.classList.remove('has-error'); wrap.querySelector('.field__error').textContent = ''; }
  });
  delegate(root, 'change', '[data-pay-form] input[name="attachment"]', (_e, el) => { state.pay.attachment = attachmentOf(el); });
  delegate(root, 'change', '[data-pay-form] input[name="transactionRef"]', async (_e, el) => {
    const before = [state.dupWarning, state.sharedNote];
    await checkReference(el.value.trim());
    if (before[0] !== state.dupWarning || before[1] !== state.sharedNote) { readPayForm(); render(); }
  });
  async function checkReference(ref) {
    state.pay.transactionRef = ref;
    if (ref.length < 3) { state.dupWarning = ''; return; }
    const r = await repo.checkPaymentReference(orgId, ref, state.tenantId || null);
    state.dupWarning = !r.duplicate ? '' : r.payment
      ? `Reference ${ref} is already recorded on payment ${r.payment.reference} (${r.payment.tenantName}, ${date(r.payment.paidOn)}, ${money(r.payment.amount)}). Check this transfer is not being recorded twice.`
      : r.message;
    state.sharedNote = r.shared ? `This reference is also on ${r.shared.tenantName}'s payment ${r.shared.reference} (${date(r.shared.paidOn)}, ${money(r.shared.amount)}). That's fine if one transfer paid for both tenants.` : '';
  }
  delegate(root, 'click', '[data-rebalance]', () => {
    readPayForm();
    allocateOldestFirst(minor(state.pay.amount));
    render();
  });

  backBtn.addEventListener('click', () => {
    if (state.step === 0) { dialog.close(); return; }
    if (state.step === 3) readPayForm();
    state.error = '';
    state.step -= 1;
    render();
  });
  nextBtn.addEventListener('click', () => next());

  function stepError(message) {
    state.error = message;
    render();
  }

  async function next() {
    if (state.busy) return;
    state.error = '';
    switch (state.step) {
      case 0: {
        if (!state.tenantId) return stepError('Choose the tenant who paid.');
        if (!state.context || state.context.tenant.id !== state.tenantId) {
          nextBtn.disabled = true;
          await loadContext();
        }
        if (!state.context.leases.length) return stepError('This tenant has no lease to pay against.');
        state.step = 1;
        break;
      }
      case 1: {
        if (!lease()) return stepError('Choose the lease this payment is for.');
        if (!state.alloc.size) preselectDue();
        state.step = 2;
        break;
      }
      case 2: {
        for (const [id, v] of state.alloc) {
          const c = openCharges().find((x) => x.id === id);
          const m = parseMoney(v, cur());
          if (m === null || m < 0) return stepError(`Check the amount applied to ${c.description}.`);
          if (m > c.outstandingMinor) return stepError(`${c.description} has only ${money(c.balance)} outstanding.`);
        }
        for (const [id, v] of [...state.alloc]) if (!minor(v)) state.alloc.delete(id);
        if (!state.pay.amount || minor(state.pay.amount) < allocatedMinor()) state.pay.amount = state.alloc.size ? fixed(allocatedMinor()) : state.pay.amount;
        state.step = 3;
        break;
      }
      case 3: {
        readPayForm();
        const form = $('[data-pay-form]', root);
        const p = state.pay;
        const errors = [];
        const set = (name, msg) => { if (msg) errors.push([name, msg]); };
        set('amount', moneyRule('Amount received')(p.amount));
        set('paidOn', dayRule('Date received', { notFuture: true })(p.paidOn));
        if (REFERENCE_REQUIRED.has(p.method) && p.transactionRef.trim().length < 3) set('transactionRef', `Enter the ${REF_LABEL[p.method].toLowerCase()}.`);
        if (p.method === 'mobile_money') set('senderNumber', rules.phone(p.senderNumber));
        const excess = minor(p.amount) - allocatedMinor();
        if (!errors.length && excess < 0) return stepError(`The amount received is less than you applied to charges. Reduce the amounts applied, or use “Apply oldest charge first”.`);
        if (!errors.length && excess > 0 && !p.acceptCredit) set('acceptCredit', `Confirm that ${fmtMinor(excess)} should be kept as advance credit, or go back and apply it to a charge.`);
        if (errors.length) {
          errors.forEach(([name, msg]) => applyServerError(form, { field: name, message: msg }));
          return;
        }
        state.step = 4;
        break;
      }
      case 4: {
        state.busy = true;
        nextBtn.disabled = true;
        nextBtn.textContent = 'Recording…';
        try {
          const p = state.pay;
          const payment = await repo.recordPayment(orgId, {
            tenantId: state.tenantId, leaseId: state.leaseId, amount: p.amount, paidOn: p.paidOn, method: p.method,
            transactionRef: p.transactionRef, momoNetwork: p.method === 'mobile_money' ? p.momoNetwork : '', senderNumber: p.method === 'mobile_money' ? p.senderNumber : '',
            notes: p.notes, attachment: p.attachment, noticeId: prefill?.noticeId || '',
            allocations: [...state.alloc].map(([chargeId, amount]) => ({ chargeId, amount })),
            acceptCredit: p.acceptCredit,
            confirmReuse: Boolean(state.dupWarning && p.confirmReuse),
          });
          const done = onSaved?.(payment); // before closing: onClosed must know it was recorded
          dialog.close();
          toast({ tone: 'success', title: 'Payment recorded', text: `${money(payment.amount)} from ${payment.tenantName} · receipt ${payment.receiptNumber}` });
          await done;
          // Every recorded payment's receipt is in the tenant's portal: say whether they can open it. (A payment they sent themselves is confirmed to them already.)
          if (!prefill?.noticeId) repo.billDelivery(payment.tenantId).then((where) => { const text = portalState(where, payment.tenantName, 'receipt'); if (text) toast({ tone: where === 'active' ? 'success' : 'info', title: `Receipt ${payment.receiptNumber}`, text, duration: 7000 }); });
        } catch (error) {
          state.busy = false;
          // Send the user back to the step that holds the faulty field.
          const back = { tenantId: 0, leaseId: 1, allocations: 2, amount: 3, paidOn: 3, method: 3, transactionRef: 3, senderNumber: 3, acceptCredit: 3 }[error.field];
          if (back !== undefined) state.step = back;
          state.error = error.message;
          render();
        }
        return;
      }
      default:
    }
    render();
  }

  return dialog;
}

/* ====================================================================== */
/* Generic "reason" dialog: reverse, cancel, void                          */
/* ====================================================================== */

function reasonDialog({ title, subtitle = '', warning, reasons = null, confirmLabel, tone = 'danger', run, success, onSaved, extra = '', minLength = 5 }) {
  const id = `reason-form-${Math.random().toString(36).slice(2, 7)}`;
  const dialog = openModal({
    title, subtitle, className: 'modal--form',
    body: html`
      <form class="form" id="${id}" novalidate>
        ${formErrorBanner()}
        ${warning ? html`<div class="notice notice--warning">${icon('alert', 16)}<span>${warning}</span></div>` : ''}
        <div class="form-grid">
          ${reasons ? field({ name: 'reasonPick', label: 'Reason', control: html`<select class="input" name="reasonPick"><option value="">Choose…</option>${options(reasons.map((r) => [r, r]), '')}</select>` }) : ''}
          ${field({ name: 'reason', label: reasons ? 'Details' : 'Reason', full: true, optional: Boolean(reasons), hint: 'Kept permanently in the audit trail.', control: html`<textarea class="input" name="reason" maxlength="200" required></textarea>` })}
          ${extra}
        </div>
      </form>`,
    footer: html`
      <button class="btn btn--ghost" type="button" data-modal-close>Keep it</button>
      <button class="btn btn--${tone}" type="submit" form="${id}" data-submit>${confirmLabel}</button>`,
  });
  const form = $(`#${id}`, dialog.element);
  const submit = $('[data-submit]', dialog.element);
  const reasonOf = (d) => {
    if (!reasons) return (d.reason || '').trim();
    const pick = d.reasonPick || '';
    const more = (d.reason || '').trim();
    if (!pick) return more;
    return pick === 'Other' ? more || '' : more ? `${pick}: ${more}` : pick;
  };
  const validate = bindValidation(form, reasons
    ? {
      reasonPick: rules.required('Reason'),
      reason: (v, f) => (f.elements.reasonPick.value === 'Other' && v.length < minLength ? 'Describe the reason.' : ''),
    }
    : { reason: (v) => (v.length >= minLength ? '' : 'Explain the reason (at least a few words).') });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!validate()) return;
    const d = readForm(form);
    save(form, submit, () => run({ ...d, reason: reasonOf(d) }), { dialog, onSaved, success });
  });
  return dialog;
}

export function openReversePaymentForm({ payment, onSaved }) {
  return reasonDialog({
    title: 'Reverse payment',
    subtitle: `${payment.reference} · ${money(payment.amount)} from ${payment.tenantName}`,
    warning: `Use this when the payment was recorded in error, a cheque bounced or a transfer was not actually received. The payment and receipt ${payment.receiptNumber} stay on record marked reversed (the receipt becomes void), and the charges it settled are owed again. This can’t be undone.`,
    reasons: ['Recorded in error', 'Recorded twice (duplicate)', 'Cheque returned unpaid', 'Transfer not received', 'Wrong tenant or lease', 'Other'],
    confirmLabel: 'Reverse payment',
    run: (d) => repo.reversePayment(payment.id, d),
    success: (p) => ({ title: 'Payment reversed', text: `${p.reference} · receipt ${p.receiptNumber} is void` }),
    onSaved,
  });
}

export function openCancelChargeForm({ charge, onSaved }) {
  return reasonDialog({
    title: 'Cancel charge',
    subtitle: `${charge.reference} · ${charge.description}`,
    warning: charge.amountPaid > 0
      ? `${money(charge.amountPaid)} has been paid on this charge. Cancelling releases it back to ${charge.tenantName}’s account as unapplied credit, which you can then apply to another charge.`
      : 'The charge stays on record as cancelled and is no longer owed. It still occupies its billing period, so the schedule will not create it again.',
    reasons: CHARGE_CANCEL_REASONS,
    confirmLabel: 'Cancel charge',
    minLength: 3,
    run: (d) => repo.cancelCharge(charge.id, d),
    success: (c) => ({ title: 'Charge cancelled', text: c.releasedToCredit ? `${money(c.releasedToCredit)} moved to tenant credit` : c.description }),
    onSaved,
  });
}

export function openVoidExpenseForm({ expense, onSaved }) {
  return reasonDialog({
    title: 'Void expense',
    subtitle: `${expense.reference} · ${expense.title}`,
    warning: 'The expense stays on record marked void and is excluded from every total and report.',
    confirmLabel: 'Void expense',
    run: (d) => repo.voidExpense(expense.id, d),
    success: (e) => ({ title: 'Expense voided', text: e.title }),
    onSaved,
  });
}

export function openReverseDepositTxnForm({ deposit, txn, onSaved }) {
  return reasonDialog({
    title: `Reverse ${txn.typeLabel.toLowerCase()}`,
    subtitle: `${txn.reference} · ${money(txn.amount)} · ${deposit.tenantName}`,
    warning: 'The entry stays on the deposit’s history, marked reversed, and no longer counts towards what is held.',
    confirmLabel: 'Reverse entry',
    run: (d) => repo.reverseDepositTransaction(txn.id, d),
    success: () => ({ title: 'Deposit entry reversed', text: txn.reference }),
    onSaved,
  });
}

/* ====================================================================== */
/* Charges                                                                 */
/* ====================================================================== */

/**
 * Add a charge to a lease, or edit one nothing has been paid on.
 * openChargeForm({ orgId, lease?, leases?, charge?, onSaved })
 */
export async function openChargeForm({ orgId, lease = null, charge = null, onSaved }) {
  const editing = Boolean(charge);
  const leases = editing || lease ? [] : (await repo.listLeases(orgId, { filter: 'all' })).filter((l) => l.status !== 'cancelled');
  const today = ymd();
  const c = charge || { kind: 'other', description: '', amount: '', dueDate: addDays(today, 7), issueDate: today };
  const dialog = openModal({
    title: editing ? 'Edit charge' : 'Add a charge',
    subtitle: editing ? `${charge.reference} · ${charge.tenantName}` : lease ? `${lease.tenantName} · ${unitName(lease.unitLabel)} · ${lease.reference || ''}` : 'A one-off or custom charge on a lease',
    className: 'modal--form',
    body: html`
      <form class="form" id="charge-form" novalidate>
        ${formErrorBanner()}
        ${editing ? html`<p class="meta">Editing is possible only until something is paid or adjusted on the charge. Every change is kept in the audit trail.</p>` : html`<p class="meta">Regular rent is created from the lease schedule. Use this for an instalment arrangement, a missed period, service charges or other agreed amounts.</p>`}
        <div class="form-grid">
          ${!editing && !lease ? field({ name: 'leaseId', label: 'Lease', full: true, control: html`<select class="input" name="leaseId"><option value="">Choose a lease…</option>${options(leases.map((l) => [l.id, `${l.tenantName} · ${unitName(l.unitLabel)}, ${l.propertyName}${l.reference ? ` · ${l.reference}` : ''}`]), '')}</select>` }) : ''}
          ${!editing ? field({ name: 'kind', label: 'Type', control: html`<select class="input" name="kind">${options([['other', 'Other charge'], ['rent', 'Rent (custom period)']], c.kind)}</select>` }) : ''}
          ${field({ name: 'description', label: 'Description', full: !editing ? false : true, control: html`<input class="input" name="description" value="${c.description}" maxlength="120" placeholder="Service charge · Q1 2027">` })}
          ${field({ name: 'amount', label: `Amount (${cur()})`, control: html`<input class="input num" name="amount" inputmode="decimal" value="${editing ? fixed(charge.amountMinor) : ''}" placeholder="0.00">` })}
          ${field({ name: 'issueDate', label: 'Issue date', control: html`<input class="input num" type="date" name="issueDate" value="${c.issueDate}">` })}
          ${field({ name: 'dueDate', label: 'Due date', control: html`<input class="input num" type="date" name="dueDate" value="${c.dueDate}">` })}
          ${!editing ? html`
            ${field({ name: 'periodStart', label: 'Period from', optional: true, control: html`<input class="input num" type="date" name="periodStart">` })}
            ${field({ name: 'periodEnd', label: 'Period to', optional: true, control: html`<input class="input num" type="date" name="periodEnd">` })}` : ''}
          ${charge?.bill ? html`
            ${field({ name: 'billReference', label: 'Reference', optional: true, full: true, control: html`<input class="input" name="billReference" maxlength="60" value="${charge.bill.reference}">` })}
            ${field({ name: 'billNote', label: 'Note to the tenant', optional: true, full: true, control: html`<textarea class="input" name="billNote" maxlength="300">${charge.bill.note}</textarea>` })}` : ''}
          ${editing ? field({ name: 'reason', label: 'Reason for the change', optional: true, full: true, control: html`<input class="input" name="reason" maxlength="200">` })
            : field({ name: 'notes', label: 'Notes', optional: true, full: true, control: html`<textarea class="input" name="notes" maxlength="400"></textarea>` })}
        </div>
        ${demoNotice()}
      </form>`,
    footer: html`
      <button class="btn btn--ghost" type="button" data-modal-close>Cancel</button>
      <button class="btn btn--primary" type="submit" form="charge-form" data-submit>${editing ? 'Save changes' : 'Add charge'}</button>`,
  });
  const form = $('#charge-form', dialog.element);
  const submit = $('[data-submit]', dialog.element);
  const validate = bindValidation(form, {
    ...(!editing && !lease ? { leaseId: rules.required('Lease') } : {}),
    description: rules.minLength(3, 'Describe the charge.'),
    amount: moneyRule('Amount'),
    issueDate: dayRule('Issue date'),
    dueDate: (v, f) => dayRule('Due date')(v) || (f.elements.issueDate.value > v ? 'The due date must be on or after the issue date.' : ''),
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!validate()) return;
    const d = readForm(form);
    save(form, submit, () => (editing ? repo.updateCharge(charge.id, d) : repo.createCharge(orgId, { ...d, leaseId: lease?.id || d.leaseId })), {
      dialog, onSaved, success: (r) => ({ title: editing ? 'Charge updated' : 'Charge added', text: `${r.description} · ${money(r.amountDue)}` }),
    });
  });
  return dialog;
}

export function openAdjustChargeForm({ charge, onSaved }) {
  const dialog = openModal({
    title: 'Adjust charge',
    subtitle: `${charge.reference} · ${charge.description} · ${charge.tenantName}`,
    className: 'modal--form',
    body: html`
      <form class="form" id="adjust-form" novalidate>
        ${formErrorBanner()}
        <dl class="review-grid review-grid--compact">
          <div><dt>Amount due</dt><dd class="num">${money(charge.amountDue)}</dd></div>
          <div><dt>Paid</dt><dd class="num">${money(charge.amountPaid)}</dd></div>
          <div><dt>Outstanding</dt><dd class="num">${money(charge.balance)}</dd></div>
        </dl>
        <p class="meta">An adjustment is a separate record with a reason and an approver. The original charge is kept unchanged.</p>
        <div class="form-grid">
          ${field({ name: 'direction', label: 'Adjustment', control: html`<select class="input" name="direction">${options([['decrease', 'Reduce the amount (discount, waiver)'], ['increase', 'Increase the amount']], 'decrease')}</select>` })}
          ${field({ name: 'amount', label: `By (${cur()})`, control: html`<input class="input num" name="amount" inputmode="decimal" placeholder="0.00">`, hint: `A reduction can be at most ${money(charge.balance)}, the unpaid part.` })}
          ${field({ name: 'reasonPick', label: 'Reason', control: html`<select class="input" name="reasonPick"><option value="">Choose…</option>${options(ADJUSTMENT_REASONS.map((r) => [r, r]), '')}</select>` })}
          ${field({ name: 'approvedBy', label: 'Approved by', control: html`<input class="input" name="approvedBy" maxlength="80" placeholder="Name of the approving manager">` })}
          ${field({ name: 'notes', label: 'Details', optional: true, full: true, control: html`<textarea class="input" name="notes" maxlength="400"></textarea>` })}
        </div>
        <p class="meta" data-effect aria-live="polite"></p>
      </form>`,
    footer: html`
      <button class="btn btn--ghost" type="button" data-modal-close>Cancel</button>
      <button class="btn btn--primary" type="submit" form="adjust-form" data-submit>Record adjustment</button>`,
  });
  const form = $('#adjust-form', dialog.element);
  const submit = $('[data-submit]', dialog.element);
  const dueMinor = charge.effectiveMinor;
  const balMinor = charge.outstandingMinor;
  const effect = () => {
    const m = parseMoney(form.elements.amount.value, cur());
    const out = $('[data-effect]', form);
    if (!m) { out.textContent = ''; return; }
    const sign = form.elements.direction.value === 'increase' ? 1 : -1;
    out.textContent = `New amount due ${fmtMinor(dueMinor + sign * m)} · outstanding ${fmtMinor(Math.max(0, balMinor + sign * m))}.`;
  };
  form.addEventListener('input', effect);
  form.addEventListener('change', effect);
  const validate = bindValidation(form, {
    amount: (v, f) => moneyRule('Amount')(v) || (f.elements.direction.value === 'decrease' && minor(v) > balMinor ? `Only ${money(charge.balance)} is unpaid.` : ''),
    reasonPick: rules.required('Reason'),
    approvedBy: rules.minLength(2, 'Name who approved it.'),
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!validate()) return;
    const d = readForm(form);
    const reason = d.reasonPick === 'Other' ? (d.notes || 'Other').slice(0, 160) : d.reasonPick;
    save(form, submit, () => repo.adjustCharge(charge.id, { ...d, reason }), {
      dialog, onSaved, success: (c) => ({ title: 'Adjustment recorded', text: `${c.description} · now ${money(c.amountDue)}` }),
    });
  });
  return dialog;
}

/** Generate missing rent charges: for one lease, or for every lease over a period. */
export function openGenerateChargesForm({ orgId, lease = null, properties = [], onSaved }) {
  const today = ymd();
  const monthStart = `${today.slice(0, 8)}01`;
  const nextMonthEnd = ymd(new Date(Number(today.slice(0, 4)), Number(today.slice(5, 7)) + 1, 0));
  const dialog = openModal({
    title: lease ? 'Generate rent charges' : 'Generate charges for a period',
    subtitle: lease ? `${lease.tenantName} · ${unitName(lease.unitLabel)} · ${lease.reference || ''}` : 'Fill in missing rent charges from each lease’s terms',
    className: 'modal--form',
    body: html`
      <form class="form" id="generate-form" novalidate>
        ${formErrorBanner()}
        <div class="notice">${icon('info', 16)}<span>Charges are created from the lease’s rent, frequency and payment day. A period that already has a charge, including a cancelled one, is skipped, so this is always safe to repeat and never duplicates.</span></div>
        <div class="form-grid">
          ${field({ name: 'from', label: lease ? 'Periods starting from' : 'Periods starting from', optional: Boolean(lease), control: html`<input class="input num" type="date" name="from" value="${lease ? '' : monthStart}">` })}
          ${field({ name: 'to', label: 'Up to', optional: Boolean(lease), hint: lease ? 'Leave both blank for the whole lease term.' : '', control: html`<input class="input num" type="date" name="to" value="${lease ? '' : nextMonthEnd}">` })}
          ${!lease && properties.length ? field({ name: 'propertyId', label: 'Property', optional: true, full: true, control: html`<select class="input" name="propertyId"><option value="">All properties</option>${options(properties.map((p) => [p.id, p.name]), '')}</select>` }) : ''}
        </div>
      </form>`,
    footer: html`
      <button class="btn btn--ghost" type="button" data-modal-close>Cancel</button>
      <button class="btn btn--primary" type="submit" form="generate-form" data-submit>Generate</button>`,
  });
  const form = $('#generate-form', dialog.element);
  const submit = $('[data-submit]', dialog.element);
  const validate = bindValidation(form, lease ? {} : {
    from: dayRule('Start date'),
    to: (v, f) => dayRule('End date')(v) || (v < f.elements.from.value ? 'The end must be on or after the start.' : ''),
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!validate()) return;
    const d = readForm(form);
    save(form, submit, () => (lease
      ? repo.generateLeaseCharges(lease.id, { from: d.from || null, to: d.to || null })
      : repo.generateChargesForPeriod(orgId, d)), {
      dialog, onSaved,
      success: (r) => ({ title: r.created ? `${pluralize(r.created, 'charge')} created` : 'Nothing to generate', text: r.created ? `${r.skipped ? `${r.skipped} existing periods skipped` : 'From the lease terms'}` : 'Every period already has a charge.' }),
    });
  });
  return dialog;
}

/* ====================================================================== */
/* Deposits                                                                */
/* ====================================================================== */

/** type: receipt | deduction | refund | forfeiture */
export function openDepositTxnForm({ deposit, type = 'receipt', onSaved }) {
  const needsMethod = type === 'receipt' || type === 'refund';
  const cap = type === 'receipt' ? deposit.outstanding : deposit.held;
  const capMinor = type === 'receipt' ? deposit.outstandingMinor : deposit.heldMinor;
  const titles = { receipt: 'Record deposit received', deduction: 'Record a deduction', refund: 'Record a refund', forfeiture: 'Forfeit deposit' };
  const notes = {
    receipt: 'Money received from the tenant as security. It is held on their behalf and is not rental income.',
    deduction: 'An amount kept from the held deposit, with the reason (damage, unpaid bills…). Record the refund of the rest separately.',
    refund: 'Money paid back to the tenant from the held deposit.',
    forfeiture: 'The whole held deposit is kept under the lease terms. Use only where the lease allows it.',
  };
  const dialog = openModal({
    title: titles[type],
    subtitle: `${deposit.reference} · ${deposit.tenantName} · ${unitName(deposit.unitLabel)}`,
    className: 'modal--form',
    body: html`
      <form class="form" id="deposit-form" novalidate>
        ${formErrorBanner()}
        <p class="meta">${notes[type]}</p>
        <dl class="review-grid review-grid--compact">
          <div><dt>Expected</dt><dd class="num">${money(deposit.expected)}</dd></div>
          <div><dt>Received</dt><dd class="num">${money(deposit.received)}</dd></div>
          <div><dt>Held now</dt><dd class="num">${money(deposit.held)}</dd></div>
        </dl>
        <div class="form-grid">
          ${field({ name: 'amount', label: `Amount (${cur()})`, hint: type === 'receipt' ? `Up to ${money(cap)} still expected.` : `Up to ${money(cap)} held.`, control: html`<input class="input num" name="amount" inputmode="decimal" value="${type === 'deduction' || !capMinor ? '' : fixed(capMinor)}" ${type === 'forfeiture' ? 'readonly' : ''}>` })}
          ${field({ name: 'date', label: 'Date', control: html`<input class="input num" type="date" name="date" value="${ymd()}" max="${ymd()}">` })}
          ${needsMethod ? field({ name: 'method', label: 'Method', control: html`<select class="input" name="method">${options(Object.entries(PAYMENT_METHODS).map(([k, v]) => [k, v.label]), 'bank_transfer')}</select>` }) : ''}
          ${needsMethod ? field({ name: 'transactionRef', label: 'Reference', optional: true, hint: 'Required for bank, Mobile Money, cheque and card.', control: html`<input class="input" name="transactionRef" maxlength="60">` }) : ''}
          ${needsMethod ? html`<label class="check-row" style="grid-column:1/-1"><input type="checkbox" name="confirmReuse" value="1"><span>This reference is already on another of ${deposit.tenantName}'s payments (one transfer paid the deposit and the rent). I've checked it is not recorded twice.</span></label>` : ''}
          ${type === 'deduction' ? field({ name: 'reasonPick', label: 'Reason', control: html`<select class="input" name="reasonPick"><option value="">Choose…</option>${options(DEPOSIT_DEDUCTION_REASONS.map((r) => [r, r]), '')}</select>` }) : ''}
          ${field({ name: 'reason', label: type === 'deduction' ? 'Details' : 'Reason', optional: type === 'receipt' || type === 'refund' || type === 'deduction', full: true, control: html`<input class="input" name="reason" maxlength="200" placeholder="${type === 'deduction' ? 'Broken louvre blades in bedroom 2 (invoice attached)' : ''}">` })}
          ${field({ name: 'notes', label: 'Notes', optional: true, full: true, control: html`<textarea class="input" name="notes" maxlength="400"></textarea>` })}
        </div>
        ${needsMethod ? manualNotice() : ''}
      </form>`,
    footer: html`
      <button class="btn btn--ghost" type="button" data-modal-close>Cancel</button>
      <button class="btn btn--${type === 'forfeiture' ? 'danger' : 'primary'}" type="submit" form="deposit-form" data-submit>${titles[type]}</button>`,
  });
  const form = $('#deposit-form', dialog.element);
  const submit = $('[data-submit]', dialog.element);
  const validate = bindValidation(form, {
    amount: (v) => moneyRule('Amount')(v) || (minor(v) > capMinor ? `At most ${money(cap)}.` : ''),
    date: dayRule('Date', { notFuture: true }),
    ...(needsMethod ? { transactionRef: (v, f) => (REFERENCE_REQUIRED.has(f.elements.method.value) && v.length < 3 ? 'Enter the transaction reference.' : '') } : {}),
    ...(type === 'deduction' ? { reasonPick: rules.required('Reason') } : {}),
    ...(type === 'forfeiture' ? { reason: rules.minLength(3, 'Give the reason.') } : {}),
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!validate()) return;
    const d = readForm(form);
    const reason = type === 'deduction' ? (d.reason ? `${d.reasonPick}: ${d.reason}` : d.reasonPick) : d.reason;
    save(form, submit, () => repo.recordDepositTransaction(deposit.id, { ...d, type, reason }), {
      dialog, onSaved, success: (dep) => ({ title: DEPOSIT_TXN_TYPES[type].label, text: `${dep.reference} · held ${money(dep.held)}` }),
    });
  });
  return dialog;
}

/* ====================================================================== */
/* Expenses                                                                */
/* ====================================================================== */

/** openExpenseForm({ orgId, expense?, preset: { propertyId, unitId, category, title, amount }, onSaved }) */
export async function openExpenseForm({ orgId, expense = null, preset = {}, onSaved }) {
  const editing = Boolean(expense);
  const filters = await repo.listFinanceFilters(orgId);
  const props = filters.properties.filter((p) => !p.archived || p.id === expense?.propertyId);
  const e = expense || { title: '', category: 'maintenance', date: ymd(), method: 'mobile_money', vendor: '', description: '', notes: '', transactionRef: '', ...preset };
  const dialog = openModal({
    title: editing ? 'Edit expense' : 'Record an expense',
    subtitle: editing ? `${expense.reference}` : 'Money spent on a property or by the company',
    size: 'wide',
    className: 'modal--form',
    body: html`
      <form class="form" id="expense-form" novalidate>
        ${formErrorBanner()}
        ${section('Expense', html`
          <div class="form-grid">
            ${field({ name: 'title', label: 'Title', full: true, control: html`<input class="input" name="title" value="${e.title}" maxlength="100" placeholder="ECG prepaid top-up — Block A">` })}
            ${field({ name: 'category', label: 'Category', control: html`<select class="input" name="category">${options(Object.entries(EXPENSE_CATEGORIES), e.category)}</select>` })}
            ${field({ name: 'amount', label: `Amount (${cur()})`, control: html`<input class="input num" name="amount" inputmode="decimal" value="${editing ? fixed(expense.amountMinor) : e.amount || ''}" placeholder="0.00">` })}
            ${field({ name: 'date', label: 'Expense date', control: html`<input class="input num" type="date" name="date" value="${e.date}" max="${ymd()}">` })}
            ${field({ name: 'vendor', label: 'Vendor / payee', optional: true, control: html`<input class="input" name="vendor" value="${e.vendor || ''}" maxlength="100" placeholder="Kofi Mensah Plumbing">` })}
            ${field({ name: 'description', label: 'Description', optional: true, full: true, control: html`<textarea class="input" name="description" maxlength="600">${e.description || ''}</textarea>` })}
          </div>`)}
        ${section('Linked to', html`
          <div class="form-grid">
            ${field({ name: 'propertyId', label: 'Property', optional: true, hint: 'Leave blank for a company-wide expense.', control: html`<select class="input" name="propertyId"><option value="">Company-wide</option>${options(props.map((p) => [p.id, p.name]), e.propertyId || '')}</select>` })}
            ${field({ name: 'buildingId', label: 'Building', optional: true, control: html`<select class="input" name="buildingId" data-building></select>` })}
            ${field({ name: 'unitId', label: 'Room / unit', optional: true, control: html`<select class="input" name="unitId" data-unit></select>` })}
          </div>`)}
        ${section('Payment', html`
          <div class="form-grid">
            ${field({ name: 'method', label: 'Paid by', control: html`<select class="input" name="method">${options(Object.entries(PAYMENT_METHODS).map(([k, v]) => [k, v.label]), e.method)}</select>` })}
            ${field({ name: 'transactionRef', label: 'Reference', optional: true, control: html`<input class="input" name="transactionRef" value="${e.transactionRef || ''}" maxlength="60">` })}
            ${attachmentField('attachment', 'Receipt or invoice')}
            ${editing && expense.attachment ? html`<p class="meta field--full">${icon('file', 14)} Current file: ${expense.attachment.name}</p>` : ''}
            ${field({ name: 'notes', label: 'Notes', optional: true, full: true, control: html`<textarea class="input" name="notes" maxlength="600">${e.notes || ''}</textarea>` })}
          </div>`)}
        ${demoNotice()}
      </form>`,
    footer: html`
      <button class="btn btn--ghost" type="button" data-modal-close>Cancel</button>
      <button class="btn btn--primary" type="submit" form="expense-form" data-submit>${editing ? 'Save changes' : 'Record expense'}</button>`,
  });
  const form = $('#expense-form', dialog.element);
  const submit = $('[data-submit]', dialog.element);
  const fillPlaces = (keep = {}) => {
    const p = props.find((x) => x.id === form.elements.propertyId.value);
    const bSel = form.elements.buildingId;
    const uSel = form.elements.unitId;
    bSel.disabled = !p || !p.buildings.length;
    uSel.disabled = !p;
    mount(bSel, html`<option value="">${p?.buildings.length ? 'Whole property' : '—'}</option>${p ? options(p.buildings.map((b) => [b.id, b.name]), keep.buildingId || '') : ''}`);
    const units = p ? p.units.filter((u) => !bSel.value || u.buildingId === bSel.value) : [];
    mount(uSel, html`<option value="">${p ? 'Not a specific unit' : '—'}</option>${options(units.map((u) => [u.id, `${u.label} · ${u.typeLabel}`]), keep.unitId || '')}`);
  };
  fillPlaces({ buildingId: e.buildingId, unitId: e.unitId });
  form.elements.propertyId.addEventListener('change', () => fillPlaces());
  form.elements.buildingId.addEventListener('change', () => fillPlaces({ buildingId: form.elements.buildingId.value }));
  const validate = bindValidation(form, {
    title: rules.minLength(3, 'Give the expense a title.'),
    amount: moneyRule('Amount'),
    date: dayRule('Expense date', { notFuture: true }),
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!validate()) return;
    const d = readForm(form);
    delete d.attachment;
    const attachment = attachmentOf(form.elements.attachment);
    const input = { ...d, ...(attachment ? { attachment } : {}) };
    save(form, submit, () => (editing ? repo.updateExpense(expense.id, input) : repo.createExpense(orgId, input)), {
      dialog, onSaved, success: (x) => ({ title: editing ? 'Expense updated' : 'Expense recorded', text: `${x.title} · ${money(x.amount)}` }),
    });
  });
  return dialog;
}

/* ====================================================================== */
/* Arrears follow-up                                                       */
/* ====================================================================== */

export function openFollowUpForm({ orgId, tenantId, tenantName, chargeId = '', chargeLabel = '', onSaved }) {
  const dialog = openModal({
    title: 'Add a follow-up',
    subtitle: `${tenantName}${chargeLabel ? ` · ${chargeLabel}` : ''}`,
    className: 'modal--form',
    body: html`
      <form class="form" id="followup-form" novalidate>
        ${formErrorBanner()}
        <p class="meta">Internal record of contact about arrears. FIE does not send messages to the tenant and applies no penalties.</p>
        <div class="form-grid">
          ${field({ name: 'type', label: 'Type', control: html`<select class="input" name="type">${options(Object.entries(FOLLOW_UP_TYPES), 'call')}</select>` })}
          ${field({ name: 'followUpOn', label: 'Follow up again on', optional: true, control: html`<input class="input num" type="date" name="followUpOn" min="${ymd()}">` })}
          ${field({ name: 'text', label: 'Note', full: true, control: html`<textarea class="input" name="text" maxlength="1000" placeholder="Spoke to tenant; promised to pay GHS 1,500 by Friday via MoMo."></textarea>` })}
        </div>
      </form>`,
    footer: html`
      <button class="btn btn--ghost" type="button" data-modal-close>Cancel</button>
      <button class="btn btn--primary" type="submit" form="followup-form" data-submit>Save note</button>`,
  });
  const form = $('#followup-form', dialog.element);
  const submit = $('[data-submit]', dialog.element);
  const validate = bindValidation(form, { text: rules.minLength(3, 'Write the note.') });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!validate()) return;
    save(form, submit, () => repo.addFollowUp(orgId, { ...readForm(form), tenantId, chargeId }), {
      dialog, onSaved, success: (f) => ({ title: 'Follow-up saved', text: f.typeLabel }),
    });
  });
  return dialog;
}

/** Apply a tenant's unapplied credit to their open charges (oldest first). */
export function openApplyCreditForm({ tenantId, tenantName, credit, onSaved }) {
  const dialog = openModal({
    title: 'Apply credit',
    subtitle: tenantName,
    className: 'modal--form',
    body: html`
      <form class="form" id="credit-form" novalidate>
        ${formErrorBanner()}
        <p>${tenantName} has <strong class="num">${money(credit)}</strong> of unapplied credit (overpayments and advance payments). Apply it to their open charges, oldest first?</p>
        <p class="meta">Each application is recorded as an allocation of the original payment, so its receipt and history stay intact.</p>
      </form>`,
    footer: html`
      <button class="btn btn--ghost" type="button" data-modal-close>Cancel</button>
      <button class="btn btn--primary" type="submit" form="credit-form" data-submit>Apply credit</button>`,
  });
  const form = $('#credit-form', dialog.element);
  const submit = $('[data-submit]', dialog.element);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    save(form, submit, () => repo.applyCredit(tenantId), { dialog, onSaved, success: (r) => ({ title: 'Credit applied', text: `${money(r.applied)} to ${pluralize(r.count, 'charge')}` }) });
  });
  return dialog;
}

/* ====================================================================== */
/* Bills                                                                   */
/* ====================================================================== */

/**
 * Write a bill for a tenant, laid out as the invoice they will get: items
 * with a quantity and price, a reference and a note. It is saved as a charge
 * and shows in their portal at once. With `charge`, corrects a bill nobody
 * has paid yet. openBillForm({ orgId, tenantId?, charge?, onSaved })
 */
export async function openBillForm({ orgId, tenantId = '', charge = null, onSaved }) {
  const leases = (await repo.listLeases(orgId, { filter: 'all' })).filter((l) => (charge ? l.id === charge.leaseId : l.status !== 'cancelled' && (!tenantId || l.tenantId === tenantId)));
  if (!leases.length) {
    toast({ tone: 'warning', title: 'No lease to bill', text: tenantId || charge ? 'Sign a lease for this tenant first. Bills are kept on the lease.' : 'Sign a lease first. Bills are kept on a tenant’s lease.' });
    return null;
  }
  const home = (l) => homeName(l.unitLabel, l.propertyName);
  const only = leases.length === 1 ? leases[0] : null;
  const org = repo.companyProfile(orgId);
  const code = charge?.currency || cur();
  const how = payToLines(org.payTo);
  const sendLabel = charge ? 'Save changes' : 'Send bill';
  const row = (l = {}) => html`
    <div class="inv-line" data-line>
      ${field({ name: 'item', label: 'Description', control: html`<input class="input" name="item" maxlength="120" value="${l.description || ''}" placeholder="Water bill for December" autocomplete="off">` })}
      ${field({ name: 'quantity', label: 'Qty', control: html`<input class="input num" name="quantity" inputmode="decimal" maxlength="10" value="${l.quantity || 1}" autocomplete="off">` })}
      ${field({ name: 'price', label: `Price (${cur()})`, control: html`<input class="input num" name="price" inputmode="decimal" value="${l.unitMinor ? minorToFixed(l.unitMinor, code) : ''}" placeholder="0.00" autocomplete="off">` })}
      <div class="inv-line__amount"><span class="field__label">Amount</span><output class="num" data-line-amount>—</output></div>
      <button class="icon-btn icon-btn--bare icon-btn--sm" type="button" data-line-remove aria-label="Remove this item">${icon('close', 15)}</button>
    </div>`;
  const dialog = openModal({
    title: charge ? 'Edit bill' : 'Write a bill',
    subtitle: charge ? 'The tenant sees the change in their portal' : 'The tenant gets it as an invoice in their portal',
    className: 'modal--form modal--invoice',
    body: html`
      <form class="form" id="bill-form" novalidate>
        ${formErrorBanner()}
        <div class="inv">
          <header class="inv__head">
            <img src="${org.logo || FIE_ICON}" alt="" width="44" height="44">
            <div class="inv__org"><strong>${org.name}</strong><span class="meta">${contactLine(org)}</span></div>
            <div class="inv__title"><strong>Invoice</strong><span class="meta">${charge ? `No. ${invoiceNumber(charge)}` : 'Numbered when you send it'}</span><span class="meta">${date(charge?.issueDate || ymd())}</span></div>
          </header>
          <div class="inv__meta">
            ${only ? html`<div class="field field--full"><span class="field__label">Bill to</span><strong>${only.tenantName}</strong><span class="meta">${home(only)}</span></div>`
              : field({ name: 'leaseId', label: 'Bill to', full: true, control: html`<select class="input" name="leaseId"><option value="">Choose…</option>${options(leases.map((l) => [l.id, `${l.tenantName} · ${home(l)}${l.status === 'active' ? '' : ` (${l.status})`}`]), '')}</select>` })}
            ${field({ name: 'dueDate', label: 'Pay by', control: html`<input class="input num" type="date" name="dueDate" min="${charge?.issueDate || ymd()}" value="${charge?.dueDate || addDays(ymd(), 7)}">` })}
            ${field({ name: 'billReference', label: 'Reference', optional: true, control: html`<input class="input" name="billReference" maxlength="60" value="${charge?.bill.reference || ''}" placeholder="Meter or account number" autocomplete="off">` })}
          </div>
          <div class="inv__lines" data-lines>${charge ? invoiceLines(charge).map(row) : row()}</div>
          <div class="inv__sum">
            <button class="btn btn--secondary btn--sm" type="button" data-line-add>${icon('plus', 14)} Add item</button>
            <div class="inv__total"><span>Total</span><output class="num" data-total>${money(0)}</output></div>
          </div>
          ${field({ name: 'billNote', label: 'Note to the tenant', optional: true, full: true, control: html`<textarea class="input" name="billNote" rows="2" maxlength="300">${charge?.bill.note || ''}</textarea>` })}
          <div class="inv__pay"><span class="field__label">How to pay</span>${how.length ? how.map(([k, v]) => html`<div><strong>${k}</strong> ${v}</div>`) : html`<span class="meta">No payment details yet. Add them in Settings → How tenants pay, and they print on every invoice.</span>`}</div>
        </div>
        <p class="meta">It is added to what the tenant owes, and counts as owed from its pay-by date.</p>
        ${demoNotice()}
      </form>`,
    footer: html`
      <button class="btn btn--ghost" type="button" data-modal-close>Cancel</button>
      <button class="btn btn--primary" type="submit" form="bill-form" data-submit>${sendLabel}</button>`,
  });
  const form = $('#bill-form', dialog.element);
  const submit = $('[data-submit]', dialog.element);
  const list = $('[data-lines]', form);
  const rows = () => $$('[data-line]', list);
  const at = (el, name) => $(`input[name^="${name}"]`, el);
  const read = (el) => ({ description: at(el, 'item').value.trim(), quantity: at(el, 'quantity').value, price: at(el, 'price').value });
  const problems = (l) => ({
    item: l.description.length < 3 ? 'Say what the bill is for.' : '',
    quantity: parseQuantity(l.quantity) ? '' : 'Enter a quantity above zero.',
    price: moneyRule('Price')(l.price.trim()),
  });
  const draw = () => {
    let total = 0;
    rows().forEach((el, i) => {
      for (const name of ['item', 'quantity', 'price']) { const input = at(el, name); input.name = `${name}-${i}`; input.closest('[data-field]').dataset.field = `${name}-${i}`; }
      const l = read(el);
      const quantity = parseQuantity(l.quantity);
      const unit = parseMoney(l.price, code);
      const sum = quantity && unit ? lineAmount(quantity, unit) : 0;
      total += sum;
      $('[data-line-amount]', el).textContent = sum ? money(fromMinor(sum, code)) : '—';
      $('[data-line-remove]', el).hidden = rows().length === 1;
    });
    $('[data-total]', form).textContent = money(fromMinor(total, code));
    $('[data-line-add]', form).hidden = rows().length >= 20;
  };
  draw();
  list.addEventListener('input', (event) => { draw(); if (event.target.closest('.has-error')) showError(form, event.target.name, problems(read(event.target.closest('[data-line]')))[event.target.name.split('-')[0]]); });
  form.addEventListener('click', (event) => {
    if (event.target.closest('[data-line-add]')) { list.insertAdjacentHTML('beforeend', String(row())); draw(); at(rows().at(-1), 'item').focus(); }
    const remove = event.target.closest('[data-line-remove]');
    if (remove) { remove.closest('[data-line]').remove(); draw(); at(rows().at(-1), 'item').focus(); }
  });
  const validate = bindValidation(form, {
    ...(only ? {} : { leaseId: rules.required(tenantId ? 'Home' : 'Tenant') }),
    dueDate: (v) => dayRule('Pay by')(v) || (v < (charge?.issueDate || ymd()) ? 'Choose a later day.' : ''),
  });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const fine = validate();
    let first = null;
    rows().forEach((el, i) => Object.entries(problems(read(el))).forEach(([name, message]) => { showError(form, `${name}-${i}`, message); if (message) first ||= { field: `${name}-${i}`, message }; }));
    if (first) applyServerError(form, first);
    if (!fine || first) return;
    const d = { ...readForm(form), lines: rows().map(read) };
    setBusy(submit, true, sendLabel);
    let bill;
    try {
      bill = charge ? await repo.updateCharge(charge.id, { ...d, issueDate: charge.issueDate }) : await repo.createCharge(orgId, { ...d, kind: 'other', bill: true, leaseId: only?.id || d.leaseId });
    } catch (e) { setBusy(submit, false, sendLabel); applyServerError(form, e); return; }
    if (charge) { dialog.close(); toast({ tone: 'success', title: 'Bill changed', text: `${bill.description} · ${money(bill.amountDue)}` }); onSaved?.(bill); return; }
    const state = await repo.billDelivery(bill.tenantId);
    dialog.close();
    onSaved?.(bill);
    showBillSent(bill, state, (await repo.getTenant(bill.tenantId).catch(() => null))?.phone);
  });
  return dialog;
}

const BILL_SENT = {
  active: (n) => ['Bill sent', `${n} can see it in their portal now.`],
  invited: (n) => ['Bill saved', `${n} hasn’t opened their portal yet. They will see it once they choose their PIN.`],
  expired: (n) => ['Bill saved', `${n}’s portal link ran out. Send a new one from their profile, and they will see the bill there.`],
  locked: (n) => ['Bill saved', `${n}’s portal is locked. Send a new link from their profile, and they will see the bill there.`],
  off: (n) => ['Bill saved, not seen yet', `${n} doesn’t have the tenant portal. Give them access from their profile, or send the bill another way.`],
  unsaved: () => ['Bill written, not sent yet', 'FIE couldn’t reach the server. It keeps trying; leave this page open until it says saved.'],
  unknown: (n) => ['Bill saved', `It shows in ${n}’s portal, if they have one.`],
  none: () => ['Bill added', 'Tenants see their bills in the tenant portal. The demo has no portal.'],
};
function showBillSent(bill, state, phone) {
  const [title, text] = (BILL_SENT[state] || BILL_SENT.unknown)(bill.tenantName);
  const wa = waNumber(phone);
  const dialog = openModal({
    title,
    subtitle: `${invoiceNumber(bill)} · ${bill.description} · ${money(bill.amountDue)} · pay by ${date(bill.dueDate)}`,
    body: html`<p data-bill-sent="${state}">${text}</p>`,
    footer: html`
      ${wa ? html`<button class="btn btn--secondary" type="button" data-bill-wa>${icon('message', 14)} WhatsApp too</button>` : ''}
      <button class="btn btn--secondary" type="button" data-bill-view>${icon('file', 14)} View invoice</button>
      <button class="btn btn--primary" type="button" data-modal-close>Done</button>`,
  });
  $('[data-bill-wa]', dialog.element)?.addEventListener('click', () => openWhatsApp(phone, invoiceMessage(bill, repo.currentCompanyName())));
  $('[data-bill-view]', dialog.element).addEventListener('click', () => { dialog.close(); location.hash = `#/invoices/${bill.id}`; });
}

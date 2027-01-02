/** How tenants pay (Settings): the Mobile Money and bank details shown in the tenant portal. */
import { html } from '../utils/dom.js';
import { openModal } from './modal.js';
import { toast } from './toast.js';
import { icon } from './icons.js';
import { field, section, options, readForm, applyServerError, formErrorBanner, setBusy } from './formKit.js';
import * as repo from '../services/repository.js';

const { MOMO_NETWORKS } = repo.catalog;

/** Lines for the Settings card: [label, value]. */
export const payToLines = (p = {}) => [
  p.momo?.number && ['Mobile Money', [MOMO_NETWORKS[p.momo.network], p.momo.number, p.momo.name].filter(Boolean).join(' · ')],
  p.bank?.account && ['Bank', [p.bank.bank, p.bank.branch, p.bank.account, p.bank.name].filter(Boolean).join(' · ')],
  p.cash && ['Cash', p.cash],
].filter(Boolean);

export function openPayToForm({ orgId, payTo = {} }) {
  const { momo = {}, bank = {}, cash = '' } = payTo;
  const input = (name, value, max, extra = '') => html`<input class="input" name="${name}" maxlength="${max}" value="${value || ''}" ${extra}>`;
  const dialog = openModal({
    title: 'How tenants pay', subtitle: 'Shown to every tenant in their portal when they press Make a payment.', className: 'modal--form',
    body: html`<form class="form" id="payto-form" novalidate>${formErrorBanner()}
      <div class="notice notice--warning">${icon('alert', 16)}<span>Check every number twice. Tenants send money to exactly what you type here.</span></div>
      ${section('Mobile Money', html`<div class="form-grid">
        ${field({ name: 'momoNetwork', label: 'Network', control: html`<select class="input" name="momoNetwork">${options(Object.entries(MOMO_NETWORKS), momo.network || 'mtn')}</select>` })}
        ${field({ name: 'momoNumber', label: 'Number or merchant ID', optional: true, control: input('momoNumber', momo.number, 20, html`inputmode="tel"`) })}
        ${field({ name: 'momoName', label: 'Name on the account', full: true, optional: true, hint: 'Tenants check this name before they send.', control: input('momoName', momo.name, 80) })}</div>`)}
      ${section('Bank transfer', html`<div class="form-grid">
        ${field({ name: 'bankName', label: 'Bank', optional: true, control: input('bankName', bank.bank, 60) })}
        ${field({ name: 'bankBranch', label: 'Branch', optional: true, control: input('bankBranch', bank.branch, 60) })}
        ${field({ name: 'bankAccount', label: 'Account number', optional: true, control: input('bankAccount', bank.account, 34, html`inputmode="numeric"`) })}
        ${field({ name: 'bankHolder', label: 'Account name', optional: true, control: input('bankHolder', bank.name, 80) })}</div>`)}
      ${section('Cash', field({ name: 'cash', label: 'Where and when to pay cash', full: true, optional: true, control: html`<textarea class="input" name="cash" rows="2" maxlength="200" placeholder="At the office, Monday to Friday, 9am to 4pm. Always ask for a receipt.">${cash}</textarea>` }))}
    </form>`,
    footer: html`<button class="btn btn--ghost" type="button" data-modal-close>Cancel</button><button class="btn btn--primary" type="submit" form="payto-form" data-submit>Save</button>`,
  });
  const form = dialog.element.querySelector('#payto-form');
  const submit = dialog.element.querySelector('[data-submit]');
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    setBusy(submit, true, 'Save');
    try {
      await repo.updatePayTo(orgId, readForm(form));
      dialog.close();
      toast({ tone: 'success', title: 'Payment details saved', text: 'Tenants see them in their portal.' });
    } catch (e) { setBusy(submit, false, 'Save'); applyServerError(form, e); }
  });
}

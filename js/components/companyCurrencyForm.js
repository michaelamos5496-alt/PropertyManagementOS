/**
 * Change the company's currency (CEO only): Ghana cedi or US dollar.
 * Opened from Settings → Organisation.
 *
 * Money already recorded is relabelled, not converted (GH₵ 2,400 becomes
 * US$ 2,400). While the company has no money records the change goes
 * straight through; once it has some, the CEO types the company's name to
 * confirm. The page reloads afterwards so every figure uses the new currency.
 */

import { html } from '../utils/dom.js';
import * as repo from '../services/repository.js';
import { CURRENCIES, number } from '../utils/format.js';
import { openModal } from './modal.js';
import { icon } from './icons.js';
import { toast } from './toast.js';
import { field, formErrorBanner, applyServerError, setBusy } from './formKit.js';

export function openCompanyCurrencyForm({ org }) {
  const current = org.currency || 'GHS';
  const count = repo.moneyRecordCount(org.id);
  const label = (c) => `${CURRENCIES[c].name} (${c}, ${CURRENCIES[c].symbol})`;

  const dialog = openModal({
    title: 'Company currency',
    subtitle: 'Every amount in FIE (rent, payments, deposits, expenses, receipts and reports) is shown in this currency.',
    body: html`
      <form class="form-grid" novalidate data-currency-form>
        ${formErrorBanner()}
        ${field({ name: 'currency', label: 'Currency', full: true,
          control: html`<select class="input" name="currency" data-currency>
            ${Object.keys(CURRENCIES).map((c) => html`<option value="${c}" ${c === current ? 'selected' : ''}>${label(c)}</option>`)}
          </select>`,
          hint: 'FIE doesn’t convert between currencies.' })}
        <div class="field--full" data-change-note hidden>
          ${count
            ? html`<div class="notice notice--warning">${icon('alert', 16)}<span>This company already has <strong>${number(count)} money ${count === 1 ? 'record' : 'records'}</strong>. Their figures will stay the same and only the currency label will change: <span data-example></span>. Use this to fix a currency chosen by mistake, not to convert your books. A restore point is kept.</span></div>`
            : html`<div class="notice">${icon('info', 16)}<span>No money has been recorded yet, so nothing else changes.</span></div>`}
        </div>
        ${count ? html`<div class="field--full" data-confirm-wrap hidden>
          ${field({ name: 'confirm', label: html`Type <strong>${org.name}</strong> to confirm`, full: true,
            control: html`<input class="input" name="confirm" autocomplete="off" spellcheck="false" data-confirm-input>` })}
        </div>` : ''}
      </form>`,
    footer: html`
      <button class="btn btn--ghost" type="button" data-modal-close>Cancel</button>
      <button class="btn btn--primary" type="button" data-save disabled>Change currency</button>`,
  });

  const el = dialog.element;
  const form = el.querySelector('[data-currency-form]');
  const select = el.querySelector('[data-currency]');
  const note = el.querySelector('[data-change-note]');
  const confirmWrap = el.querySelector('[data-confirm-wrap]');
  const confirmInput = el.querySelector('[data-confirm-input]');
  const example = el.querySelector('[data-example]');
  const save = el.querySelector('[data-save]');
  const key = (v) => String(v || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

  const refresh = () => {
    const changing = select.value !== current;
    note.hidden = !changing;
    if (confirmWrap) confirmWrap.hidden = !changing;
    if (example) example.textContent = `${CURRENCIES[current].symbol} 2,400 becomes ${CURRENCIES[select.value].symbol} 2,400`;
    save.disabled = !changing || (count > 0 && key(confirmInput?.value) !== key(org.name));
    save.classList.toggle('btn--danger', changing && count > 0);
    save.classList.toggle('btn--primary', !(changing && count > 0));
  };
  select.addEventListener('change', refresh);
  confirmInput?.addEventListener('input', refresh);
  refresh();

  save.addEventListener('click', async () => {
    setBusy(save, true, 'Change currency');
    try {
      const r = await repo.changeCompanyCurrency(org.id, select.value, confirmInput?.value || '');
      toast({ title: `Currency changed to ${CURRENCIES[r.currency].name}`, text: r.relabelled ? `${number(r.relabelled)} money records now show in ${r.currency}. Reloading…` : 'Reloading…', tone: 'success' });
      dialog.close();
      setTimeout(() => window.location.reload(), 600);
    } catch (e) {
      setBusy(save, false, 'Change currency');
      applyServerError(form, e);
    }
  });
  return dialog;
}

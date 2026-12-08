/**
 * Workflow dialogs: record payment, log maintenance.
 * (Property, building, floor and unit forms live in propertyForm.js and
 * structureForms.js.)
 *
 * Inline validation (on blur and on submit). Each write goes through the
 * repository, which keeps demonstration data in this browser only.
 */

import { html, $ } from '../utils/dom.js';
import { money, monthYear, isoDate, currency } from '../utils/format.js';
import { openModal } from './modal.js';
import { toast } from './toast.js';
import { icon } from './icons.js';
import { field, bindValidation, setBusy, demoNotice } from './formKit.js';
import * as repo from '../services/repository.js';

/* ---------------------------------------------------------------------- */
/* Record payment                                                          */
/* ---------------------------------------------------------------------- */

const METHODS = ['MTN Mobile Money', 'Telecel Cash', 'AirtelTigo Money', 'Bank transfer', 'Cheque', 'Cash'];

export async function openRecordPaymentModal({ orgId, chargeId, onRecorded }) {
  const charges = await repo.listOpenCharges(orgId);

  if (!charges.length) {
    openModal({
      title: 'Record a payment',
      body: html`<div class="empty"><div class="empty__icon">${icon('checkCircle', 22)}</div><div class="empty__title">No outstanding rent</div><p class="empty__text">Every rent charge that has fallen due is fully paid.</p></div>`,
    });
    return;
  }

  const option = (c) => html`<option value="${c.id}">${c.tenantName} · ${c.propertyName} ${c.unitLabel} · ${monthYear(c.dueDate)} · ${money(c.balance)} outstanding</option>`;

  const dialog = openModal({
    title: 'Record a payment',
    subtitle: 'Apply a payment received to an outstanding rent charge.',
    body: html`
      <form class="form" id="payment-form" novalidate>
        ${field({ name: 'chargeId', label: 'Rent charge', control: html`<select class="input" name="chargeId">${charges.map(option)}</select>` })}
        <div class="form-grid">
          ${field({ name: 'amount', label: `Amount received (${currency().symbol})`, control: html`<input class="input num" name="amount" type="number" min="0" step="0.01" inputmode="decimal">` })}
          ${field({ name: 'paidAt', label: 'Date received', control: html`<input class="input" name="paidAt" type="date" value="${isoDate()}" max="${isoDate()}">` })}
          ${field({ name: 'method', label: 'Payment method', control: html`<select class="input" name="method">${METHODS.map((m) => html`<option>${m}</option>`)}</select>` })}
          ${field({ name: 'reference', label: 'Reference (optional)', control: html`<input class="input" name="reference" placeholder="e.g. MoMo transaction ID" autocomplete="off">` })}
        </div>
        ${demoNotice()}
      </form>`,
    footer: html`
      <button class="btn btn--ghost" type="button" data-modal-close>Cancel</button>
      <button class="btn btn--accent" type="submit" form="payment-form" data-submit>Record payment</button>`,
  });

  const form = $('#payment-form', dialog.element);
  const submit = $('[data-submit]', dialog.element);
  const selectedCharge = () => charges.find((c) => c.id === form.elements.chargeId.value);
  const syncAmount = () => { form.elements.amount.value = selectedCharge()?.balance.toFixed(2) || ''; };

  if (chargeId && charges.some((c) => c.id === chargeId)) form.elements.chargeId.value = chargeId;
  syncAmount();
  form.elements.chargeId.addEventListener('change', syncAmount);

  const validate = bindValidation(form, {
    amount: (v) => {
      const n = Number(v);
      const max = selectedCharge()?.balance || 0;
      if (!(n > 0)) return 'Enter an amount greater than zero.';
      if (n > max + 0.001) return `Amount cannot exceed the outstanding ${money(max)}.`;
      return '';
    },
    paidAt: (v) => (!v ? 'Choose the date the payment was received.' : new Date(v) > new Date() ? 'The date cannot be in the future.' : ''),
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!validate()) return;
    setBusy(submit, true, 'Record payment');
    const data = Object.fromEntries(new FormData(form));
    try {
      const payment = await repo.recordPayment(orgId, { ...data, amount: Number(data.amount), paidAt: `${data.paidAt}T12:00:00` });
      dialog.close();
      toast({ title: `${money(payment.amount)} recorded`, text: `${payment.tenantName} · ${payment.method}`, tone: 'success' });
      onRecorded?.(payment);
    } catch (error) {
      setBusy(submit, false, 'Record payment');
      toast({ title: 'Payment not recorded', text: error.message, tone: 'warning' });
    }
  });
}

/* ---------------------------------------------------------------------- */
/* Log maintenance request                                                 */
/* ---------------------------------------------------------------------- */

const CATEGORIES = ['Plumbing', 'Electrical', 'HVAC', 'Structural', 'Generator', 'Water supply', 'Security', 'Grounds', 'Renovation', 'Other'];

export async function openMaintenanceModal({ orgId, propertyId, unitId, onCreated }) {
  const properties = await repo.listProperties(orgId);
  if (!properties.length) {
    toast({ title: 'Add a property first', text: 'Maintenance requests belong to a property.', tone: 'info' });
    return;
  }

  const dialog = openModal({
    title: 'Log a maintenance request',
    subtitle: 'Capture the issue now. Assign a vendor and schedule the work afterwards.',
    body: html`
      <form class="form" id="maintenance-form" novalidate>
        ${field({ name: 'title', label: 'What needs attention?', control: html`<input class="input" name="title" autocomplete="off" placeholder="e.g. Kitchen tap leaking" autofocus>` })}
        <div class="form-grid">
          ${field({ name: 'propertyId', label: 'Property', control: html`<select class="input" name="propertyId">${properties.map((p) => html`<option value="${p.id}">${p.name}</option>`)}</select>` })}
          ${field({ name: 'unitId', label: 'Unit', control: html`<select class="input" name="unitId"></select>`, hint: 'Leave as “Common area” for shared spaces.' })}
          ${field({ name: 'category', label: 'Category', control: html`<select class="input" name="category">${CATEGORIES.map((c) => html`<option>${c}</option>`)}</select>` })}
          ${field({ name: 'priority', label: 'Priority', control: html`<select class="input" name="priority"><option value="low">Low</option><option value="medium" selected>Medium</option><option value="high">High</option><option value="urgent">Urgent</option></select>` })}
        </div>
        ${field({ name: 'description', label: 'Details (optional)', control: html`<textarea class="input" name="description" placeholder="Where is it, when did it start, is anything at risk?"></textarea>` })}
        ${demoNotice()}
      </form>`,
    footer: html`
      <button class="btn btn--ghost" type="button" data-modal-close>Cancel</button>
      <button class="btn btn--primary" type="submit" form="maintenance-form" data-submit>Log request</button>`,
  });

  const form = $('#maintenance-form', dialog.element);
  const submit = $('[data-submit]', dialog.element);

  const loadUnits = async (preselect) => {
    const units = await repo.listUnitsForProperty(form.elements.propertyId.value);
    form.elements.unitId.innerHTML = String(html`<option value="">Common area</option>${units.map((u) => html`<option value="${u.id}">Unit ${u.label}</option>`)}`);
    if (preselect) form.elements.unitId.value = preselect;
  };

  if (propertyId) form.elements.propertyId.value = propertyId;
  await loadUnits(unitId);
  form.elements.propertyId.addEventListener('change', () => loadUnits());

  const validate = bindValidation(form, {
    title: (v) => (v.length < 4 ? 'Describe the issue in a few words.' : ''),
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!validate()) return;
    setBusy(submit, true, 'Log request');
    const data = Object.fromEntries(new FormData(form));
    try {
      const record = await repo.createMaintenanceRequest(orgId, data);
      dialog.close();
      toast({ title: 'Maintenance request logged', text: `${record.title} · ${record.propertyName}`, tone: 'success' });
      onCreated?.(record);
    } catch (error) {
      setBusy(submit, false, 'Log request');
      toast({ title: 'Request not logged', text: error.message, tone: 'warning' });
    }
  });
}


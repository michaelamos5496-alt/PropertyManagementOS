/**
 * Dialogs for tenants and leases (Phase 3): add / edit tenant, sign a lease
 * (with a live availability check), renew, terminate or cancel, and edit
 * lease terms. Business rules are enforced by js/services/tenancyService.js;
 * the checks here only give earlier feedback.
 */

import { html, $ } from '../utils/dom.js';
import { money, currency, date, pluralize } from '../utils/format.js';
import { ymd, addDays, endOfTerm, isDay, daysBetweenDays } from '../utils/dates.js';
import { openModal } from './modal.js';
import { toast } from './toast.js';
import { icon } from './icons.js';
import {
  field, section, options, readForm, bindValidation, applyServerError, formErrorBanner, setBusy, demoNotice, rules,
} from './formKit.js';
import * as repo from '../services/repository.js';

const { RENT_FREQUENCIES, TENANT_ID_TYPES, TERMINATION_REASONS, UNIT_TYPES } = repo.catalog;

const phoneRule = (label, { optional = true } = {}) => (v) => {
  const clean = v.replace(/[\s-]/g, '');
  if (!clean) return optional ? '' : `${label} is required.`;
  return /^(\+233|0)\d{9}$|^\+\d{7,15}$/.test(clean) ? '' : 'Enter a Ghana number (024 412 3456) or an international number starting with +.';
};
const dayRule = (label) => (v) => (isDay(v) ? '' : `Choose the ${label}.`);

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

/* ---------------------------------------------------------------------- */
/* Tenant                                                                  */
/* ---------------------------------------------------------------------- */

export function openTenantForm({ orgId, tenant = null, onSaved }) {
  const editing = Boolean(tenant);
  const t = tenant || { type: 'individual', nationality: 'Ghanaian', idType: 'ghana_card' };
  const dialog = openModal({
    title: editing ? `Edit ${tenant.name}` : 'Add a tenant',
    subtitle: editing ? 'Tenant profile' : 'A person or company who rents, or has applied to rent. Sign a lease for them afterwards.',
    size: 'wide',
    className: 'modal--form',
    body: html`
      <form class="form" id="tenant-form" novalidate>
        ${formErrorBanner()}
        ${section('Tenant', html`
          <div class="choice-cards" role="radiogroup" aria-label="Tenant type">
            ${[['individual', 'Individual', 'A person or household', 'user'], ['company', 'Company', 'A business or organisation', 'building']].map(([value, label, hint, ic]) => html`
              <label class="choice-card">
                <input type="radio" name="type" value="${value}" ${t.type === value ? 'checked' : ''}>
                <span class="choice-card__icon">${icon(ic, 18)}</span>
                <span class="choice-card__title">${label}</span>
                <span class="choice-card__text">${hint}</span>
              </label>`)}
          </div>
          <div class="form-grid">
            ${field({ name: 'name', label: html`<span data-when="individual">Full name</span><span data-when="company">Company name</span>`, control: html`<input class="input" name="name" value="${t.name || ''}" maxlength="80" autocomplete="off" autofocus>` })}
            <div data-when="company">${field({ name: 'contactName', label: 'Contact person', control: html`<input class="input" name="contactName" value="${t.type === 'company' ? t.contactName || '' : ''}" maxlength="80" autocomplete="off">` })}</div>
          </div>`)}

        ${section('Contact', html`
          <div class="form-grid">
            ${field({ name: 'phone', label: 'Phone', control: html`<input class="input num" name="phone" type="tel" value="${t.phone || ''}" placeholder="024 412 3456" autocomplete="off" inputmode="tel">` })}
            ${field({ name: 'altPhone', label: 'Other phone', optional: true, control: html`<input class="input num" name="altPhone" type="tel" value="${t.altPhone || ''}" autocomplete="off" inputmode="tel">` })}
            ${field({ name: 'email', label: 'Email', optional: true, control: html`<input class="input" name="email" type="email" value="${t.email || ''}" autocomplete="off">` })}
            ${field({ name: 'postalAddress', label: 'Postal / current address', optional: true, control: html`<input class="input" name="postalAddress" value="${t.postalAddress || ''}" maxlength="160" autocomplete="off" placeholder="e.g. P.O. Box 1234, Accra">` })}
          </div>`)}

        ${section('Identification', html`
          <div class="form-grid">
            ${field({ name: 'idType', label: 'ID type', optional: true, control: html`<select class="input" name="idType"><option value="">Not recorded</option>${options(Object.entries(TENANT_ID_TYPES), t.idType)}</select>` })}
            ${field({ name: 'idNumber', label: 'ID number', optional: true, hint: 'Ghana Card: GHA-123456789-0', control: html`<input class="input input--caps num" name="idNumber" value="${t.idNumber || ''}" maxlength="40" autocomplete="off">` })}
            ${field({ name: 'occupation', label: html`<span data-when="individual">Occupation</span><span data-when="company">Business sector</span>`, optional: true, control: html`<input class="input" name="occupation" value="${t.occupation || ''}" maxlength="80" autocomplete="off">` })}
            <div data-when="individual">${field({ name: 'employer', label: 'Employer', optional: true, control: html`<input class="input" name="employer" value="${t.employer || ''}" maxlength="80" autocomplete="off">` })}</div>
            <div data-when="individual">${field({ name: 'nationality', label: 'Nationality', optional: true, control: html`<input class="input" name="nationality" value="${t.nationality || ''}" maxlength="40" autocomplete="off">` })}</div>
          </div>`, { lede: 'ID numbers are personal data: record them only when the tenancy needs them.' })}

        <div data-when="individual">
          ${section('Emergency contact', html`
            <div class="form-grid form-grid--3">
              ${field({ name: 'emergencyName', label: 'Name', optional: true, control: html`<input class="input" name="emergencyName" value="${t.emergencyName || ''}" maxlength="80" autocomplete="off">` })}
              ${field({ name: 'emergencyPhone', label: 'Phone', optional: true, control: html`<input class="input num" name="emergencyPhone" type="tel" value="${t.emergencyPhone || ''}" autocomplete="off" inputmode="tel">` })}
              ${field({ name: 'emergencyRelation', label: 'Relationship', optional: true, control: html`<input class="input" name="emergencyRelation" value="${t.emergencyRelation || ''}" maxlength="40" autocomplete="off" placeholder="e.g. Sister">` })}
            </div>`)}
        </div>

        ${section('Notes', field({ name: 'notes', label: 'Notes', full: true, optional: true, control: html`<textarea class="input" name="notes" maxlength="1000" placeholder="References, preferences, anything the team should know…">${t.notes || ''}</textarea>` }))}
        ${demoNotice()}
      </form>`,
    footer: html`
      <button class="btn btn--ghost" type="button" data-modal-close>Cancel</button>
      <button class="btn btn--primary" type="submit" form="tenant-form" data-submit>${editing ? 'Save tenant' : 'Add tenant'}</button>`,
  });

  const form = $('#tenant-form', dialog.element);
  const submit = $('[data-submit]', dialog.element);
  const syncType = () => {
    const type = form.elements.type.value;
    form.querySelectorAll('[data-when]').forEach((el) => { el.hidden = el.dataset.when !== type; });
  };
  form.addEventListener('change', (e) => { if (e.target.name === 'type') syncType(); });
  syncType();

  const validate = bindValidation(form, {
    name: (v, f) => (v.trim().length >= 2 ? '' : f.elements.type.value === 'company' ? 'Enter the company name.' : 'Enter the tenant’s full name.'),
    contactName: (v, f) => (f.elements.type.value !== 'company' || v.trim().length >= 2 ? '' : 'Name a contact person at the company.'),
    phone: phoneRule('Phone', { optional: false }),
    altPhone: phoneRule('Other phone'),
    email: rules.email,
    emergencyPhone: phoneRule('Emergency phone'),
    idNumber: (v, f) => (f.elements.idType.value === 'ghana_card' && v && !/^GHA-\d{9}-\d$/i.test(v.trim()) ? 'Ghana Card numbers look like GHA-123456789-0.' : ''),
  });

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!validate()) return;
    const data = readForm(form);
    save(form, submit, () => (editing ? repo.updateTenant(tenant.id, data) : repo.createTenant(orgId, data)), {
      dialog, onSaved,
      success: (saved) => ({ title: editing ? `${saved.name} updated` : `${saved.name} added`, text: editing ? 'Tenant profile saved.' : 'Next: sign a lease for them from their profile.' }),
    });
  });
  return dialog;
}

/* ---------------------------------------------------------------------- */
/* Lease                                                                   */
/* ---------------------------------------------------------------------- */

const TERM_CHOICES = [3, 6, 12, 18, 24, 36, 60];

function termFields({ start, termMonths = 12, end }) {
  return html`
    ${field({ name: 'startDate', label: 'Start date', control: html`<input class="input num" name="startDate" type="date" value="${start}">` })}
    ${field({ name: 'termMonths', label: 'Term', control: html`<select class="input" name="termMonths">${options([...TERM_CHOICES.map((m) => [m, `${m} months${m % 12 === 0 ? ` (${m / 12} ${m === 12 ? 'year' : 'years'})` : ''}`]), ['', 'Custom end date']], termMonths)}</select>` })}
    ${field({ name: 'endDate', label: 'End date', hint: 'Last day of the lease.', control: html`<input class="input num" name="endDate" type="date" value="${end}">` })}`;
}

/** Keep term and end date in step: choosing a term sets the end date; editing the end date makes it custom. */
function bindTerm(form, { fixedStart = null } = {}) {
  const { termMonths, endDate } = form.elements;
  const start = () => fixedStart || form.elements.startDate.value;
  const fromTerm = () => { if (termMonths.value && isDay(start())) endDate.value = endOfTerm(start(), Number(termMonths.value)); };
  termMonths.addEventListener('change', fromTerm);
  form.elements.startDate?.addEventListener('change', fromTerm);
  endDate.addEventListener('input', () => {
    const match = TERM_CHOICES.find((m) => isDay(start()) && endOfTerm(start(), m) === endDate.value);
    termMonths.value = match ? String(match) : '';
  });
}

function moneyFields({ rent = '', rentFrequency = 'monthly', deposit = '', paymentDay = 1 }) {
  const sym = currency().symbol;
  return html`
    <div class="form-grid form-grid--3">
      ${field({ name: 'rent', label: `Rent (${sym})`, control: html`<input class="input num" name="rent" type="number" min="0" step="50" value="${rent}" inputmode="decimal">` })}
      ${field({ name: 'rentFrequency', label: 'Charged', control: html`<select class="input" name="rentFrequency">${options(Object.entries(RENT_FREQUENCIES).map(([k, v]) => [k, v.label]), rentFrequency)}</select>` })}
      ${field({ name: 'deposit', label: `Deposit (${sym})`, optional: true, control: html`<input class="input num" name="deposit" type="number" min="0" step="50" value="${deposit}" inputmode="decimal">` })}
    </div>
    <div class="form-grid">
      ${field({ name: 'paymentDay', label: 'Rent due on day', hint: 'Day of the month rent is expected, 1–28.', control: html`<input class="input num" name="paymentDay" type="number" min="1" max="28" value="${paymentDay}" inputmode="numeric">` })}
    </div>`;
}

const moneyRules = {
  rent: rules.number('Rent', { min: 1, max: 10_000_000, optional: false }),
  deposit: rules.number('Deposit', { min: 0, max: 100_000_000 }),
  paymentDay: rules.number('Payment day', { min: 1, max: 28, integer: true, optional: false }),
};

/** "Available for these dates" / "Let to … until …" under the dates, kept current as the form changes. */
function bindAvailability(form, { unitId, excludeLeaseId = null, onFreeFrom }) {
  const out = $('[data-availability]', form);
  let ticket = 0;
  const run = async () => {
    const mine = ++ticket;
    const id = unitId();
    const start = form.elements.startDate?.value || form.dataset.fixedStart;
    const end = form.elements.endDate.value;
    if (!id) { out.hidden = true; return; }
    const r = await repo.checkUnitAvailability(id, { startDate: start, endDate: end, excludeLeaseId });
    if (mine !== ticket) return;
    out.hidden = false;
    out.className = 'notice';
    if (r.reason) {
      out.classList.add('notice--danger');
      out.innerHTML = String(html`${icon('alert', 16)}<span>${r.reason}</span>`);
    } else if (r.available === false) {
      const c = r.conflict;
      out.classList.add('notice--danger');
      out.innerHTML = String(html`${icon('alert', 16)}<span>Not available: ${c.status === 'upcoming' ? 'booked' : 'let'} to <strong>${c.tenantName}</strong> from ${date(c.startDate)} to ${date(c.lastDay)}.</span>
        ${onFreeFrom && r.availableFrom ? html`<button class="btn btn--secondary btn--sm" type="button" data-free-from="${r.availableFrom}">Start ${date(r.availableFrom)}</button>` : ''}`);
    } else if (r.available) {
      out.classList.add('notice--success');
      const backdated = start < ymd();
      out.innerHTML = String(html`${icon('checkCircle', 16)}<span>Available for these dates.${backdated ? ` The start date is in the past: rent from ${date(start)} will be charged and show as due.` : ''}</span>`);
    } else {
      out.innerHTML = String(html`${icon('info', 16)}<span>${r.booked.length ? `Booked until ${date(addDays(r.availableFrom, -1))}. Free from ${date(r.availableFrom)}.` : 'Choose the dates to check availability.'}</span>`);
    }
  };
  out.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-free-from]');
    if (btn) onFreeFrom(btn.dataset.freeFrom);
  });
  form.addEventListener('change', run);
  form.addEventListener('input', (e) => { if (e.target.type === 'date') run(); });
  run();
  return run;
}

const unitOption = (u) => {
  const type = UNIT_TYPES[u.type]?.label || u.type;
  const state = u.status === 'maintenance' ? 'under maintenance'
    : u.status === 'occupied' ? `let to ${u.tenantName}, free ${date(u.freeFrom)}`
      : u.upcomingTenant ? `booked by ${u.upcomingTenant}` : u.status === 'reserved' ? 'reserved' : 'vacant';
  return html`<option value="${u.id}" ${u.status === 'maintenance' ? 'disabled' : ''}>${u.label} · ${type} · ${state}</option>`;
};

/**
 * Sign a new lease. preset: { tenantId, propertyId, unitId } to pre-select.
 */
export async function openLeaseForm({ orgId, preset = {}, onSaved }) {
  const [tenants, properties] = await Promise.all([repo.listTenants(orgId), repo.listLettableUnits(orgId)]);
  const unitById = new Map(properties.flatMap((p) => p.units.map((u) => [u.id, { ...u, propertyId: p.id }])));
  const presetUnit = preset.unitId ? unitById.get(preset.unitId) : null;
  const propertyId = presetUnit?.propertyId || preset.propertyId || properties[0]?.id || '';
  const today = ymd();
  const start = presetUnit?.freeFrom && presetUnit.freeFrom > today ? presetUnit.freeFrom : today;
  const tenantOrder = { applicant: 0, upcoming: 1, past: 2, current: 3 };
  const sortedTenants = [...tenants].sort((a, b) => tenantOrder[a.status] - tenantOrder[b.status] || a.name.localeCompare(b.name));
  const tenantLabel = (t) => `${t.name} · ${{ applicant: 'applicant', upcoming: 'moving in', past: 'former tenant', current: `rents ${t.unitLabel}` }[t.status]}`;

  const dialog = openModal({
    title: 'New lease',
    subtitle: 'Connect a tenant to a room or unit for a set term.',
    size: 'wide',
    className: 'modal--form',
    body: html`
      <form class="form" id="lease-form" novalidate>
        ${formErrorBanner()}
        ${section('Tenant', html`
          <div class="form-grid">
            ${field({ name: 'tenantId', label: 'Tenant', full: true, hint: 'Only existing tenants can sign a lease.', control: html`
              <div class="row gap-2">
                <select class="input" name="tenantId" style="flex:1">
                  <option value="">Choose a tenant…</option>
                  ${sortedTenants.map((t) => html`<option value="${t.id}" ${t.id === preset.tenantId ? 'selected' : ''}>${tenantLabel(t)}</option>`)}
                </select>
                <button class="btn btn--secondary btn--sm" type="button" data-new-tenant>${icon('plus', 14)} New tenant</button>
              </div>` })}
          </div>`)}

        ${section('Room or unit', html`
          <div class="form-grid">
            ${field({ name: 'propertyId', label: 'Property', control: html`<select class="input" name="propertyId">${options(properties.map((p) => [p.id, p.name]), propertyId)}</select>` })}
            ${field({ name: 'unitId', label: 'Room / unit', control: html`<select class="input" name="unitId"></select>` })}
          </div>`)}

        ${section('Term', html`
          <div class="form-grid form-grid--3">${termFields({ start, end: endOfTerm(start, 12) })}</div>
          <div class="notice" data-availability aria-live="polite" hidden></div>`)}

        ${section('Rent & deposit', moneyFields({}), { lede: 'Filled in from the unit’s asking rent; agree the actual figures with the tenant.' })}
        ${section('Notes', field({ name: 'notes', label: 'Notes', full: true, optional: true, control: html`<textarea class="input" name="notes" maxlength="1000" placeholder="Special terms, guarantor, inventory notes…"></textarea>` }))}
        ${demoNotice()}
      </form>`,
    footer: html`
      <button class="btn btn--ghost" type="button" data-modal-close>Cancel</button>
      <button class="btn btn--primary" type="submit" form="lease-form" data-submit>Sign lease</button>`,
  });

  const form = $('#lease-form', dialog.element);
  const submit = $('[data-submit]', dialog.element);
  const { propertyId: propSel, unitId: unitSel, tenantId: tenantSel } = form.elements;
  let rentTouched = false;
  form.elements.rent.addEventListener('input', () => { rentTouched = true; });
  form.elements.deposit.addEventListener('input', () => { form.elements.deposit.dataset.touched = '1'; });

  const fillMoney = () => {
    const u = unitById.get(unitSel.value);
    if (!u || rentTouched) return;
    form.elements.rent.value = u.rent || '';
    form.elements.rentFrequency.value = u.rentFrequency || 'monthly';
    if (!form.elements.deposit.dataset.touched) {
      const monthly = (u.rent || 0) / (RENT_FREQUENCIES[u.rentFrequency]?.months || 1);
      form.elements.deposit.value = monthly ? Math.round(monthly * 2) : '';
    }
  };
  const fillUnits = (selected) => {
    const p = properties.find((x) => x.id === propSel.value);
    const list = p?.units || [];
    const firstFree = list.find((u) => u.status === 'vacant' && !u.upcomingTenant) || list.find((u) => u.status !== 'maintenance');
    unitSel.innerHTML = String(html`${list.map(unitOption)}`);
    unitSel.value = selected && list.some((u) => u.id === selected) ? selected : firstFree?.id || '';
    fillMoney();
  };
  propSel.addEventListener('change', () => { fillUnits(); });
  unitSel.addEventListener('change', fillMoney);
  fillUnits(preset.unitId);
  bindTerm(form);
  bindAvailability(form, {
    unitId: () => unitSel.value,
    onFreeFrom: (day) => {
      form.elements.startDate.value = day;
      form.elements.startDate.dispatchEvent(new Event('change', { bubbles: true }));
    },
  });

  $('[data-new-tenant]', form).addEventListener('click', () => {
    openTenantForm({
      orgId,
      onSaved: (t) => {
        tenantSel.insertAdjacentHTML('afterbegin', String(html`<option value="${t.id}">${t.name} · applicant</option>`));
        tenantSel.value = t.id;
        tenantSel.dispatchEvent(new Event('change', { bubbles: true }));
      },
    });
  });

  const validate = bindValidation(form, {
    tenantId: rules.required('Tenant'),
    unitId: rules.required('Room / unit'),
    startDate: dayRule('start date'),
    endDate: (v, f) => (!isDay(v) ? 'Choose the end date.' : v < f.elements.startDate.value ? 'The end date must be on or after the start date.' : ''),
    ...moneyRules,
  });

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!validate()) return;
    const data = readForm(form);
    save(form, submit, () => repo.createLease(orgId, data), {
      dialog, onSaved,
      success: (l) => ({ title: `Lease signed for ${l.tenantName}`, text: `Unit ${l.unitLabel} · ${l.propertyName} · ${l.startDate === ymd() ? 'starts today' : `${l.status === 'upcoming' ? 'starts' : 'started'} ${date(l.startDate)}`}` }),
    });
  });
  return dialog;
}

/** Renew: a new lease for the same tenant and unit, from the day after this one ends. */
export function openRenewLeaseForm({ lease, onSaved }) {
  const expired = lease.status === 'expired';
  const start = expired ? (ymd() > lease.endDate ? ymd() : addDays(lease.endDate, 1)) : addDays(lease.endDate, 1);
  const term = lease.termMonths && TERM_CHOICES.includes(lease.termMonths) ? lease.termMonths : 12;
  const dialog = openModal({
    title: 'Renew lease',
    subtitle: `${lease.tenantName} · Unit ${lease.unitLabel} · ${lease.propertyName}`,
    className: 'modal--form',
    size: 'wide',
    body: html`
      <form class="form" id="renew-form" novalidate data-fixed-start="${expired ? '' : start}">
        ${formErrorBanner()}
        <div class="notice">${icon('info', 16)}<span>The current lease ${expired ? 'ended' : 'ends'} on <strong>${date(lease.endDate)}</strong> at ${money(lease.rent)} ${lease.frequencyLabel.toLowerCase()}. The renewal is a new lease; the current one is kept as history.</span></div>
        ${section('New term', html`
          <div class="form-grid form-grid--3">
            ${expired
              ? field({ name: 'startDate', label: 'Start date', hint: 'The unit has had no tenant since the lease ended.', control: html`<input class="input num" name="startDate" type="date" value="${start}" min="${addDays(lease.endDate, 1)}">` })
              : field({ name: 'startDisplay', label: 'Starts', hint: 'The day after the current lease ends.', control: html`<input class="input num" value="${date(start)}" disabled>` })}
            ${field({ name: 'termMonths', label: 'Term', control: html`<select class="input" name="termMonths">${options([...TERM_CHOICES.map((m) => [m, `${m} months`]), ['', 'Custom end date']], term)}</select>` })}
            ${field({ name: 'endDate', label: 'End date', control: html`<input class="input num" name="endDate" type="date" value="${endOfTerm(start, term)}">` })}
          </div>
          <div class="notice" data-availability aria-live="polite" hidden></div>`)}
        ${section('Rent & deposit', moneyFields({ rent: lease.rent, rentFrequency: lease.rentFrequency, deposit: lease.deposit, paymentDay: lease.paymentDay }), { lede: 'Change the rent here if it is being reviewed.' })}
        ${section('Notes', field({ name: 'notes', label: 'Notes', full: true, optional: true, control: html`<textarea class="input" name="notes" maxlength="1000" placeholder="Rent review, changed terms…"></textarea>` }))}
        <p class="meta" data-rent-change aria-live="polite"></p>
        ${demoNotice()}
      </form>`,
    footer: html`
      <button class="btn btn--ghost" type="button" data-modal-close>Cancel</button>
      <button class="btn btn--primary" type="submit" form="renew-form" data-submit>Renew lease</button>`,
  });
  const form = $('#renew-form', dialog.element);
  const submit = $('[data-submit]', dialog.element);
  bindTerm(form, { fixedStart: expired ? null : start });
  bindAvailability(form, { unitId: () => lease.unitId, excludeLeaseId: lease.id });
  const change = () => {
    const next = Number(form.elements.rent.value);
    const pct = lease.rent ? ((next - lease.rent) / lease.rent) * 100 : 0;
    $('[data-rent-change]', form).textContent = next && next !== lease.rent ? `Rent ${pct > 0 ? 'increase' : 'decrease'} of ${Math.abs(pct).toFixed(1)}% (${money(lease.rent)} → ${money(next)}).` : '';
  };
  form.addEventListener('input', change);
  change();

  const validate = bindValidation(form, {
    ...(expired ? { startDate: dayRule('start date') } : {}),
    endDate: (v) => (!isDay(v) ? 'Choose the end date.' : v < (form.elements.startDate?.value || start) ? 'The end date must be after the start.' : ''),
    ...moneyRules,
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!validate()) return;
    save(form, submit, () => repo.renewLease(lease.id, readForm(form)), {
      dialog, onSaved,
      success: (l) => ({ title: 'Lease renewed', text: `${l.tenantName} · Unit ${l.unitLabel} · ${date(l.startDate)} – ${date(l.endDate)}` }),
    });
  });
  return dialog;
}

/** Terminate a running lease early, or cancel one that has not started. */
export function openTerminateLeaseForm({ lease, onSaved }) {
  const cancelling = lease.status === 'upcoming';
  const today = ymd();
  const defaultDay = lease.status === 'notice' ? lease.lastDay : today < lease.startDate ? lease.startDate : today > lease.endDate ? lease.endDate : today;
  const dialog = openModal({
    title: cancelling ? 'Cancel lease' : 'End lease early',
    subtitle: `${lease.tenantName} · Unit ${lease.unitLabel} · ${lease.propertyName}`,
    className: 'modal--form',
    body: html`
      <form class="form" id="terminate-form" novalidate>
        ${formErrorBanner()}
        <div class="notice notice--warning">${icon('alert', 16)}<span>${cancelling
          ? `This lease was due to start on ${date(lease.startDate)}. Cancelling keeps it in the history as cancelled; the unit stays available.`
          : `The lease runs to ${date(lease.endDate)}. Ending it early keeps the lease, its charges and payments as history.`}</span></div>
        <div class="form-grid">
          ${cancelling ? '' : field({ name: 'lastDay', label: 'Last day of the tenancy', hint: 'Today or earlier ends the lease now and the unit becomes vacant straight away. A future date puts the lease on notice until then.', control: html`<input class="input num" name="lastDay" type="date" value="${defaultDay}" min="${lease.startDate}" max="${lease.endDate}">` })}
          ${field({ name: 'reason', label: 'Reason', control: html`<select class="input" name="reason"><option value="">Choose…</option>${options(TERMINATION_REASONS.map((r) => [r, r]), '')}</select>` })}
          ${cancelling || !lease.deposit ? '' : field({ name: 'depositReturned', label: `Deposit returned (${currency().symbol})`, optional: true, hint: `Of ${money(lease.deposit)} held. Leave blank if not settled yet.`, control: html`<input class="input num" name="depositReturned" type="number" min="0" max="${lease.deposit}" step="50" inputmode="decimal">` })}
          ${field({ name: 'notes', label: 'Notes', full: true, optional: true, control: html`<textarea class="input" name="notes" maxlength="1000" placeholder="Handover, inspection, keys returned…"></textarea>` })}
        </div>
        <p class="meta" data-effect aria-live="polite"></p>
        ${demoNotice()}
      </form>`,
    footer: html`
      <button class="btn btn--ghost" type="button" data-modal-close>Keep lease</button>
      <button class="btn btn--danger" type="submit" form="terminate-form" data-submit>${cancelling ? 'Cancel lease' : 'End lease'}</button>`,
  });
  const form = $('#terminate-form', dialog.element);
  const submit = $('[data-submit]', dialog.element);
  const effect = () => {
    if (cancelling) return;
    const day = form.elements.lastDay.value;
    if (!isDay(day)) { $('[data-effect]', form).textContent = ''; return; }
    const left = daysBetweenDays(day, lease.endDate);
    $('[data-effect]', form).textContent = day <= today
      ? `Ends ${day === today ? 'today' : `on ${date(day)}`}: ${pluralize(left, 'day')} before the agreed end. Unit ${lease.unitLabel} becomes vacant now.`
      : `On notice until ${date(day)}: ${pluralize(left, 'day')} before the agreed end. Unit ${lease.unitLabel} is vacant from ${date(addDays(day, 1))}.`;
  };
  form.addEventListener('input', effect);
  form.addEventListener('change', effect);
  effect();
  const validate = bindValidation(form, {
    ...(cancelling ? {} : {
      lastDay: (v) => (!isDay(v) ? 'Choose the last day.' : v < lease.startDate ? 'That is before the lease started.' : v > lease.endDate ? 'That is after the lease ends. Renew it instead.' : ''),
    }),
    reason: rules.required('Reason'),
    depositReturned: rules.number('Deposit returned', { min: 0, max: lease.deposit || 0 }),
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!validate()) return;
    save(form, submit, () => repo.terminateLease(lease.id, readForm(form)), {
      dialog, onSaved,
      success: (l) => ({ title: cancelling ? 'Lease cancelled' : l.status === 'notice' ? 'Lease on notice' : 'Lease ended', text: `${l.tenantName} · Unit ${l.unitLabel}${cancelling ? '' : ` · last day ${date(l.lastDay)}`}` }),
    });
  });
  return dialog;
}

/** Edit what does not change dates or occupancy: deposit, payment day, notes. */
export function openLeaseTermsForm({ lease, onSaved }) {
  const dialog = openModal({
    title: 'Edit lease details',
    subtitle: `${lease.tenantName} · Unit ${lease.unitLabel}`,
    className: 'modal--form',
    body: html`
      <form class="form" id="lease-terms-form" novalidate>
        ${formErrorBanner()}
        <p class="meta">Dates and rent are fixed once signed: renew the lease to change them, or end it early.</p>
        <div class="form-grid">
          ${field({ name: 'deposit', label: `Deposit held (${currency().symbol})`, control: html`<input class="input num" name="deposit" type="number" min="0" step="50" value="${lease.deposit}" inputmode="decimal">` })}
          ${field({ name: 'paymentDay', label: 'Rent due on day', control: html`<input class="input num" name="paymentDay" type="number" min="1" max="28" value="${lease.paymentDay || 1}" inputmode="numeric">` })}
          ${field({ name: 'notes', label: 'Notes', full: true, optional: true, control: html`<textarea class="input" name="notes" maxlength="1000">${lease.notes || ''}</textarea>` })}
        </div>
        ${demoNotice()}
      </form>`,
    footer: html`
      <button class="btn btn--ghost" type="button" data-modal-close>Cancel</button>
      <button class="btn btn--primary" type="submit" form="lease-terms-form" data-submit>Save</button>`,
  });
  const form = $('#lease-terms-form', dialog.element);
  const submit = $('[data-submit]', dialog.element);
  const validate = bindValidation(form, { deposit: moneyRules.deposit, paymentDay: moneyRules.paymentDay });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!validate()) return;
    save(form, submit, () => repo.updateLease(lease.id, readForm(form)), { dialog, onSaved, success: () => ({ title: 'Lease details saved' }) });
  });
  return dialog;
}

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
import { statusBadge, LEASE_STATUS } from './ui.js';
import { stayNights } from '../services/rentSchedule.js';
import { genderFromName } from '../data/firstNames.js';
import { depositFromPercent, leaseMonths } from '../data/catalog.js';

import { welcomeTenant } from './portalLinks.js';
import { unitName } from '../utils/unitName.js';

const { RENT_FREQUENCIES, TENANT_ID_TYPES, TERMINATION_REASONS, UNIT_TYPES, HOSTEL_GENDERS } = repo.catalog;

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
            ${field({ name: 'email', label: 'Email', control: html`<input class="input" name="email" type="email" value="${t.email || ''}" autocomplete="off">` })}
            ${field({ name: 'postalAddress', label: 'Postal / current address', control: html`<input class="input" name="postalAddress" value="${t.postalAddress || ''}" maxlength="160" autocomplete="off" placeholder="e.g. P.O. Box 1234, Accra">` })}
          </div>`)}

        ${section('Identification', html`
          <div class="form-grid">
            <div data-when="individual">${field({ name: 'gender', label: 'Gender', optional: true, hint: 'Left on “From the name”, FIE works it out from the first names. Choose Female or Male to set it yourself.', control: html`<select class="input" name="gender"><option value="" data-gender-auto>From the name</option>${options([['female', 'Female'], ['male', 'Male'], ['unknown', 'Don’t record']], t.gender || '')}</select>` })}</div>
            ${field({ name: 'idType', label: 'ID type', control: html`<select class="input" name="idType"><option value="">Choose the ID type</option>${options(Object.entries(TENANT_ID_TYPES), t.idType)}</select>` })}
            ${field({ name: 'idNumber', label: 'ID number', hint: 'As written on the ID. A Ghana Card looks like GHA-123456789-0.', control: html`<input class="input input--caps num" name="idNumber" value="${t.idNumber || ''}" maxlength="40" autocomplete="off">` })}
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
  // "From the name" shows what FIE reads from the name as it's typed.
  const autoGender = $('[data-gender-auto]', form);
  const showAutoGender = () => {
    if (!autoGender) return;
    const g = genderFromName(form.elements.name.value);
    autoGender.textContent = g ? `From the name: ${g === 'female' ? 'Female' : 'Male'}` : 'From the name (not clear yet)';
  };
  showAutoGender();
  form.elements.name?.addEventListener('input', showAutoGender);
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
    email: (v) => (!v.trim() ? 'Enter the email address.' : rules.email(v)),
    postalAddress: (v) => (v.trim() ? '' : 'Enter the address.'),
    idType: (v) => (v ? '' : 'Choose the type of identification.'),
    emergencyPhone: phoneRule('Emergency phone'),
    idNumber: (v, f) => (!v.trim() ? 'Enter the ID number.' : f.elements.idType.value === 'ghana_card' && !/^GHA-\d{9}-\d$/i.test(v.trim()) ? 'Ghana Card numbers look like GHA-123456789-0.' : ''),
  });

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!validate()) return;
    const data = readForm(form);
    save(form, submit, () => (editing ? repo.updateTenant(tenant.id, data) : repo.createTenant(orgId, data)), {
      dialog,
      onSaved: (saved) => { onSaved?.(saved); if (!editing) welcomeTenant(saved); },
      success: (saved) => ({ title: editing ? `${saved.name} updated` : `${saved.name} added`, text: editing ? 'Tenant profile saved.' : 'Next: sign a lease for them from their profile.' }),
    });
  });
  return dialog;
}

/* ---------------------------------------------------------------------- */
/* Lease                                                                   */
/* ---------------------------------------------------------------------- */

const TERM_CHOICES = [3, 6, 12, 18, 24, 36, 60];

const MAX_NIGHTS = 365;
const ACADEMIC_MONTHS = 9; // a typical academic year; the end date can be moved

/** The Term choices: months, a short stay counted in nights, or a custom end date. */
const termSelect = (selected, { long = true } = {}) => html`<select class="input" name="termMonths">${options([
  ...TERM_CHOICES.map((m) => [m, `${m} months${long && m % 12 === 0 ? ` (${m / 12} ${m === 12 ? 'year' : 'years'})` : ''}`]),
  ['academic', `Academic year (${ACADEMIC_MONTHS} months)`],
  ['nights', 'Short stay: custom nights'],
  ['', 'Custom end date'],
], selected)}</select>`;

const nightsField = (nights = 1) => field({
  name: 'nights', label: 'Nights',
  hint: 'Charged at the daily rate, as one bill due on arrival.',
  control: html`<input class="input num" name="nights" type="number" min="1" max="${MAX_NIGHTS}" step="1" value="${nights}" inputmode="numeric">`,
});

function termFields({ start, termMonths = 12, end }) {
  return html`
    ${field({ name: 'startDate', label: 'Start date', control: html`<input class="input num" name="startDate" type="date" value="${start}">` })}
    ${field({ name: 'termMonths', label: 'Term', control: termSelect(termMonths) })}
    ${field({ name: 'endDate', label: 'End date', hint: 'Last day of the lease.', control: html`<input class="input num" name="endDate" type="date" value="${end}">` })}
    ${nightsField()}`;
}

/** "Short stay" and "Academic year" are form choices, not terms: send the end date only. */
function termData(data) {
  if (data.termMonths === 'nights' || data.termMonths === 'academic') data.termMonths = '';
  delete data.nights;
  return data;
}

const nightsRule = (v, f) => {
  if (f.elements.termMonths.value !== 'nights') return '';
  const n = Number(v);
  return Number.isInteger(n) && n >= 1 && n <= MAX_NIGHTS ? '' : `Enter 1 to ${MAX_NIGHTS} nights.`;
};

/**
 * Keep term and end date in step: choosing a term sets the end date; editing
 * the end date makes it custom. A short stay counts nights (the end date is
 * the last night) and is charged daily; choosing a daily rate offers it.
 */
function bindTerm(form, { fixedStart = null } = {}) {
  const { termMonths, endDate, nights, rentFrequency } = form.elements;
  const start = () => fixedStart || form.elements.startDate.value;
  const isNights = () => termMonths.value === 'nights';
  const isAcademic = () => termMonths.value === 'academic';
  const nightsBox = nights?.closest('.field');
  const show = () => { if (nightsBox) nightsBox.style.display = isNights() ? '' : 'none'; };
  const fromTerm = () => {
    show();
    if (!isDay(start())) return;
    if (isNights()) {
      const n = Math.min(MAX_NIGHTS, Math.max(1, Math.round(Number(nights.value) || 1)));
      endDate.value = addDays(start(), n - 1);
      if (rentFrequency && rentFrequency.value !== 'daily') rentFrequency.value = 'daily';
    } else if (isAcademic()) {
      endDate.value = endOfTerm(start(), ACADEMIC_MONTHS);
      if (rentFrequency && rentFrequency.value !== 'academic') rentFrequency.value = 'academic';
    } else if (termMonths.value) {
      endDate.value = endOfTerm(start(), Number(termMonths.value));
    }
  };
  termMonths.addEventListener('change', fromTerm);
  nights?.addEventListener('input', fromTerm);
  form.elements.startDate?.addEventListener('change', fromTerm);
  endDate.addEventListener('input', () => {
    if (!isDay(start()) || !isDay(endDate.value)) return;
    if (isNights()) {
      if (endDate.value >= start()) nights.value = String(daysBetweenDays(start(), endDate.value) + 1);
      return;
    }
    if (isAcademic()) return; // the academic year's own end date
    const match = TERM_CHOICES.find((m) => endOfTerm(start(), m) === endDate.value);
    termMonths.value = match ? String(match) : '';
  });
  // A daily (short-stay) rate goes with a stay counted in nights.
  const toNights = () => {
    if (!rentFrequency || rentFrequency.value !== 'daily' || isNights() || !nights) return;
    termMonths.value = 'nights';
    nights.value = '1';
    fromTerm();
  };
  // Rent per academic year goes with an academic-year term.
  const toAcademic = () => {
    if (!rentFrequency || rentFrequency.value !== 'academic' || isAcademic()) return;
    termMonths.value = 'academic';
    fromTerm();
  };
  const fromRate = () => { toNights(); toAcademic(); };
  rentFrequency?.addEventListener('change', fromRate);
  form.addEventListener('fie:rent-filled', fromRate);
  show();
  fromRate();
}

function moneyFields({ rent = '', rentFrequency = 'monthly', deposit = '', paymentDay = 1 }) {
  const sym = currency().symbol;
  return html`
    <div class="form-grid form-grid--3">
      ${field({ name: 'rent', label: `Rent (${sym})`, control: html`<input class="input num" name="rent" type="number" min="0" step="50" value="${rent}" inputmode="decimal">` })}
      ${field({ name: 'rentFrequency', label: 'Charged', control: html`<select class="input" name="rentFrequency">${options(Object.entries(RENT_FREQUENCIES).map(([k, v]) => [k, v.label]), rentFrequency)}</select>` })}
      ${field({ name: 'deposit', label: `Security deposit (${sym})`, optional: true, control: html`<input class="input num" name="deposit" type="number" min="0" step="50" value="${deposit}" inputmode="decimal">` })}
    </div>
    <div class="form-grid">
      ${field({ name: 'paymentDay', label: 'Rent due on day', hint: 'Day of the month rent is expected, 1–28.', control: html`<input class="input num" name="paymentDay" type="number" min="1" max="28" value="${paymentDay}" inputmode="numeric">` })}
    </div>`;
}

const moneyRules = {
  rent: rules.number('Rent', { min: 1, max: 10_000_000, optional: false }),
  deposit: rules.number('Security deposit', { min: 0, max: 100_000_000 }),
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

const unitState = (u) => (u.status === 'maintenance' ? 'under maintenance'
  : u.status === 'occupied' ? `let to ${u.tenantName}, free ${date(u.freeFrom)}`
    : u.upcomingTenant ? `booked by ${u.upcomingTenant}` : u.status === 'reserved' ? 'reserved' : 'vacant');
const unitOption = (u) => {
  const type = UNIT_TYPES[u.type]?.label || u.type;
  return html`<option value="${u.id}" ${u.status === 'maintenance' ? 'disabled' : ''}>${u.label} · ${type} · ${unitState(u)}</option>`;
};
const isFree = (u) => u.status === 'vacant' && !u.upcomingTenant;
/* Rooms let by the bed: choose the room, then the bed. A room's beds share
   `room`; any other unit is a "room" of its own. */
const roomKey = (u) => u.room || u.label;
const bedOption = (u) => html`<option value="${u.id}" ${u.status === 'maintenance' ? 'disabled' : ''}>Bed ${u.bed} · ${unitState(u)}</option>`;
function roomOption(key, units) {
  const [u] = units;
  const who = u.roomGender ? ` · ${HOSTEL_GENDERS[u.roomGender].label}` : ''; // hostels: girls / boys / mixed
  if (!u.room) return html`<option value="${key}" ${u.status === 'maintenance' ? 'disabled' : ''}>${u.label}${who} · ${UNIT_TYPES[u.type]?.label || u.type} · ${unitState(u)}</option>`;
  const free = units.filter(isFree).length;
  const shut = units.every((u) => u.status === 'maintenance');
  return html`<option value="${key}" ${shut ? 'disabled' : ''}>Room ${key}${who} · ${units.length} beds · ${shut ? 'under maintenance' : free ? `${free} free` : 'full'}</option>`;
}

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
            <div data-room-field hidden>${field({ name: 'room', label: 'Room', control: html`<select class="input" name="room"></select>` })}</div>
            <div data-unit-field>${field({ name: 'unitId', label: 'Room / unit', control: html`<select class="input" name="unitId"></select>` })}</div>
          </div>`)}

        ${section('Term', html`
          <div class="form-grid form-grid--3">${termFields({ start, end: endOfTerm(start, 12) })}</div>
          <div class="notice" data-availability aria-live="polite" hidden></div>`)}

        ${section('Rent & security deposit', html`${moneyFields({})}<p class="meta" data-deposit-hint aria-live="polite"></p>`, { lede: 'Filled in from the unit’s asking rent; agree the actual figures with the tenant.' })}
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
    form.dispatchEvent(new Event('fie:rent-filled'));
    fillDeposit();
  };
  // The deposit: the property's percentage of the rent for the whole lease, if it has one;
  // otherwise two months' rent. Stops following once the deposit is typed in.
  const depositHint = $('[data-deposit-hint]', form);
  const fillDeposit = () => {
    const pct = properties.find((x) => x.id === propSel.value)?.depositPercent;
    const rent = Number(form.elements.rent.value) || 0;
    const freq = form.elements.rentFrequency.value || 'monthly';
    const term = form.elements.termMonths?.value;
    const months = /^\d+$/.test(term || '') ? Number(term) : term === 'academic' ? RENT_FREQUENCIES.academic.months : leaseMonths(form.elements.startDate?.value, form.elements.endDate?.value);
    const byPct = depositFromPercent({ percent: pct, rent, rentFrequency: freq, months });
    if (depositHint) depositHint.textContent = pct != null ? `This property’s security deposit is ${pct}% of the lease’s rent${byPct != null ? `: ${money(byPct)}` : ''}.` : '';
    if (form.elements.deposit.dataset.touched) return;
    if (byPct != null) { form.elements.deposit.value = byPct; return; }
    const monthly = rent / (RENT_FREQUENCIES[freq]?.months || 1);
    // Two months' rent; for rent per academic year, rounded to the nearest 50.
    form.elements.deposit.value = monthly ? (freq === 'academic' ? Math.round((monthly * 2) / 50) * 50 : Math.round(monthly * 2)) : '';
  };
  ['rent', 'rentFrequency', 'termMonths', 'startDate', 'endDate'].forEach((name) => {
    form.elements[name]?.addEventListener('input', fillDeposit);
    form.elements[name]?.addEventListener('change', fillDeposit);
  });
  const roomSel = form.elements.room;
  const roomField = $('[data-room-field]', form);
  const unitField = $('[data-unit-field]', form);
  const unitLabelEl = $('.field__label', unitField);
  const currentList = () => properties.find((x) => x.id === propSel.value)?.units || [];
  // The beds of the chosen room (or the one unit, when it isn't let by the bed).
  const fillBeds = (selected) => {
    const beds = currentList().filter((u) => roomKey(u) === roomSel.value);
    const byBed = Boolean(beds[0]?.room);
    unitSel.innerHTML = String(html`${beds.map(byBed ? bedOption : unitOption)}`);
    const firstFree = beds.find(isFree) || beds.find((u) => u.status !== 'maintenance');
    unitSel.value = selected && beds.some((u) => u.id === selected) ? selected : firstFree?.id || '';
    unitField.hidden = !byBed;
    if (unitLabelEl) unitLabelEl.textContent = byBed ? 'Bed' : 'Room / unit';
    fillMoney();
  };
  const fillUnits = (selected) => {
    const list = currentList();
    const firstFree = list.find(isFree) || list.find((u) => u.status !== 'maintenance');
    if (!list.some((u) => u.room)) {
      roomField.hidden = true;
      unitField.hidden = false;
      if (unitLabelEl) unitLabelEl.textContent = 'Room / unit';
      unitSel.innerHTML = String(html`${list.map(unitOption)}`);
      unitSel.value = selected && list.some((u) => u.id === selected) ? selected : firstFree?.id || '';
      fillMoney();
      return;
    }
    const rooms = new Map();
    for (const u of list) { if (!rooms.has(roomKey(u))) rooms.set(roomKey(u), []); rooms.get(roomKey(u)).push(u); }
    roomSel.innerHTML = [...rooms].map(([key, units]) => String(roomOption(key, units))).join('');
    const pick = list.find((u) => u.id === selected) || firstFree;
    roomSel.value = pick ? roomKey(pick) : '';
    roomField.hidden = false;
    fillBeds(pick?.id);
  };
  roomSel.addEventListener('change', () => { fillBeds(); });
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
    nights: nightsRule,
    ...moneyRules,
  });

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!validate()) return;
    const { room: _room, ...data } = termData(readForm(form)); // the room only narrows the bed list
    save(form, submit, () => repo.createLease(orgId, data), {
      dialog, onSaved,
      success: (l) => ({ title: `Lease signed for ${l.tenantName}`, text: `${unitName(l.unitLabel)} · ${l.propertyName} · ${l.startDate === ymd() ? 'starts today' : `${l.status === 'upcoming' ? 'starts' : 'started'} ${date(l.startDate)}`}` }),
    });
  });
  return dialog;
}

/** Renew: a new lease for the same tenant and unit, from the day after this one ends. */
export function openRenewLeaseForm({ lease, onSaved }) {
  const expired = lease.status === 'expired';
  const start = expired ? (ymd() > lease.endDate ? ymd() : addDays(lease.endDate, 1)) : addDays(lease.endDate, 1);
  const shortStay = lease.rentFrequency === 'daily';
  const stay = shortStay ? stayNights(lease) : 1;
  const term = shortStay ? 'nights' : lease.rentFrequency === 'academic' ? 'academic' : lease.termMonths && TERM_CHOICES.includes(lease.termMonths) ? lease.termMonths : 12;
  const dialog = openModal({
    title: 'Renew lease',
    subtitle: `${lease.tenantName} · ${unitName(lease.unitLabel)} · ${lease.propertyName}`,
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
            ${field({ name: 'termMonths', label: 'Term', control: termSelect(term, { long: false }) })}
            ${field({ name: 'endDate', label: 'End date', control: html`<input class="input num" name="endDate" type="date" value="${shortStay ? addDays(start, stay - 1) : endOfTerm(start, term)}">` })}
            ${nightsField(stay)}
          </div>
          <div class="notice" data-availability aria-live="polite" hidden></div>`)}
        ${section('Rent & security deposit', moneyFields({ rent: lease.rent, rentFrequency: lease.rentFrequency, deposit: lease.deposit, paymentDay: lease.paymentDay }), { lede: 'Change the rent here if it is being reviewed.' })}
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
    nights: nightsRule,
    ...moneyRules,
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!validate()) return;
    save(form, submit, () => repo.renewLease(lease.id, termData(readForm(form))), {
      dialog, onSaved,
      success: (l) => ({ title: 'Lease renewed', text: `${l.tenantName} · ${unitName(l.unitLabel)} · ${date(l.startDate)} – ${date(l.endDate)}` }),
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
    subtitle: `${lease.tenantName} · ${unitName(lease.unitLabel)} · ${lease.propertyName}`,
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
      ? `Ends ${day === today ? 'today' : `on ${date(day)}`}: ${pluralize(left, 'day')} before the agreed end. ${unitName(lease.unitLabel)} becomes vacant now.`
      : `On notice until ${date(day)}: ${pluralize(left, 'day')} before the agreed end. ${unitName(lease.unitLabel)} is vacant from ${date(addDays(day, 1))}.`;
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
      success: (l) => ({ title: cancelling ? 'Lease cancelled' : l.status === 'notice' ? 'Lease on notice' : 'Lease ended', text: `${l.tenantName} · ${unitName(l.unitLabel)}${cancelling ? '' : ` · last day ${date(l.lastDay)}`}` }),
    });
  });
  return dialog;
}

/** Edit what does not change dates or occupancy: deposit, payment day, notes. */
export function openLeaseTermsForm({ lease, onSaved }) {
  const dialog = openModal({
    title: 'Edit lease details',
    subtitle: `${lease.tenantName} · ${unitName(lease.unitLabel)}`,
    className: 'modal--form',
    body: html`
      <form class="form" id="lease-terms-form" novalidate>
        ${formErrorBanner()}
        <p class="meta">Dates and rent are fixed once signed: renew the lease to change them, or end it early.</p>
        <div class="form-grid">
          ${field({ name: 'deposit', label: `Security deposit held (${currency().symbol})`, control: html`<input class="input num" name="deposit" type="number" min="0" step="50" value="${lease.deposit}" inputmode="decimal">` })}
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

/* ---------------------------------------------------------------------- */
/* Change lease status                                                     */
/* ---------------------------------------------------------------------- */

/**
 * Every lease status can be moved on from here. Statuses come from the
 * dates, so each choice changes the dates (with a reason kept in the
 * history): extend, renew, give notice / end now, withdraw notice,
 * reinstate, change dates / move in now, cancel.
 */
export function openLeaseStatusDialog({ lease, onSaved }) {
  const l = lease;
  const today = ymd();
  const opt = (id, iconName, title, text, tone = '') => ({ id, iconName, title, text, tone });
  const choices = [];
  if (l.canReschedule) {
    choices.push(opt('reschedule', 'calendar', 'Change dates or move in now', `Starts ${date(l.startDate)}. Move the start (today makes it active straight away) or the end date.`));
  }
  if (l.canReinstate) {
    choices.push(l.status === 'notice'
      ? opt('reinstate', 'refresh', 'Withdraw notice', `Keep the lease running to its agreed end, ${date(l.endDate)}. Rent for the remaining periods is owed again.`)
      : opt('reinstate', 'restore', l.status === 'cancelled' ? 'Reinstate (undo cancellation)' : 'Reinstate (undo the ending)', `Back to running until ${date(l.endDate)}${l.endDate < today ? ' (already past, so it shows as expired; extend it next)' : ''}. Cancelled rent is restored.`));
  }
  if (l.status === 'notice') choices.push(opt('terminate', 'calendar', 'Change the last day', `Currently ${date(l.lastDay)}. Today or earlier ends the lease now.`));
  if (l.canExtend) choices.push(opt('extend', 'calendar', l.status === 'expired' ? 'Extend (reactivate)' : 'Extend the end date', `Currently ends ${date(l.endDate)}. Same lease and rent; the extra periods are charged.`));
  if (l.canRenew) choices.push(opt('renew', 'refresh', 'Renew', 'A new lease after this one, with new rent or term. This lease is kept as history.'));
  if (['active', 'expiring'].includes(l.status)) {
    choices.push(opt('terminate', 'close', 'Give notice or end now', 'Choose the last day: a future date puts it on notice, today or earlier ends it and frees the unit.', 'danger'));
  }
  if (l.status === 'notice') choices.push(opt('end-now', 'close', 'End now', 'The tenant has left: end the lease today and free the unit.', 'danger'));
  if (l.status === 'upcoming') choices.push(opt('terminate', 'close', 'Cancel the lease', 'It never starts; kept in the history as cancelled.', 'danger'));

  const explain = {
    upcoming: 'This lease hasn’t started yet. It becomes active automatically on its start date.',
    active: 'Running. It turns “expiring soon” 60 days before the end, then “expired” after it.',
    expiring: `Ends ${date(l.endDate)}. Renew or extend it, or let it expire.`,
    notice: `Ending early: the last day is ${date(l.lastDay)}, then the unit is free.`,
    expired: `Ended on ${date(l.endDate)} with no renewal. The unit is free unless it is extended or renewed.`,
    renewed: 'Ended and continued by a renewal. To change what happens next, open the renewal.',
    terminated: `Ended early on ${date(l.lastDay)}${l.terminationReason ? ` (${l.terminationReason})` : ''}.`,
    cancelled: 'Cancelled before it started.',
  }[l.status];

  const dialog = openModal({
    title: 'Change lease status',
    subtitle: `${l.tenantName} · ${unitName(l.unitLabel)} · ${l.propertyName}`,
    className: 'modal--form',
    body: html`
      <div class="status-now">
        <span class="meta">Now</span> ${statusBadge(LEASE_STATUS, l.status)}
        <p class="meta" style="margin:8px 0 0">${explain}</p>
      </div>
      ${choices.length ? html`
        <div class="status-choices" role="list">
          ${choices.map((c) => html`
            <button class="status-choice ${c.tone ? `status-choice--${c.tone}` : ''}" type="button" role="listitem" data-choice="${c.id}">
              <span class="status-choice__icon">${icon(c.iconName, 18)}</span>
              <span><span class="status-choice__title">${c.title}</span><span class="status-choice__text">${c.text}</span></span>
              ${icon('arrowRight', 15)}
            </button>`)}
        </div>` : html`
        <div class="notice" style="margin-top:16px">${icon('info', 16)}<span>${l.status === 'renewed' && l.renewalId
          ? html`This lease continues as its renewal. <a href="#/leases/${l.renewalId}" data-modal-close>Open the renewal</a> to change it; cancelling the renewal reopens this lease.`
          : 'No changes are possible from this status.'}</span></div>`}
      <p class="meta" style="margin-top:16px">Statuses follow the dates. Every change is kept in the lease history with your reason.</p>`,
    footer: html`<button class="btn btn--ghost" type="button" data-modal-close>Close</button>`,
  });

  const open = {
    reschedule: () => openRescheduleLeaseForm({ lease: l, onSaved }),
    reinstate: () => openReinstateLeaseForm({ lease: l, onSaved }),
    extend: () => openExtendLeaseForm({ lease: l, onSaved }),
    renew: () => openRenewLeaseForm({ lease: l, onSaved }),
    terminate: () => openTerminateLeaseForm({ lease: l, onSaved }),
    'end-now': () => openTerminateLeaseForm({ lease: { ...l, status: 'active', lastDay: today }, onSaved }),
  };
  dialog.element.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-choice]');
    if (!btn) return;
    dialog.close();
    open[btn.dataset.choice]?.();
  });
  return dialog;
}

const reasonField = (placeholder) => field({ name: 'reason', label: 'Reason', full: true, hint: 'Kept in the lease history.', control: html`<input class="input" name="reason" maxlength="200" placeholder="${placeholder}">` });

/** Withdraw notice, or undo a termination / cancellation. */
export function openReinstateLeaseForm({ lease, onSaved }) {
  const notice = lease.status === 'notice';
  const dialog = openModal({
    title: notice ? 'Withdraw notice' : 'Reinstate lease',
    subtitle: `${lease.tenantName} · ${unitName(lease.unitLabel)}`,
    className: 'modal--form',
    body: html`
      <form class="form" id="reinstate-form" novalidate>
        ${formErrorBanner()}
        <div class="notice">${icon('info', 16)}<span>The lease runs to its agreed end, ${date(lease.endDate)}, and ${unitName(lease.unitLabel)} is ${lease.startDate > ymd() ? 'booked again' : 'occupied again'}. Rent cancelled by the early end is owed again; money that became credit stays as credit to apply.${lease.depositReturned ? ` The deposit refund recorded when it ended stays on the deposit; reverse it there if it wasn’t paid.` : ''}</span></div>
        <div class="form-grid">${reasonField(notice ? 'e.g. Tenant decided to stay' : 'e.g. Ended by mistake')}</div>
      </form>`,
    footer: html`
      <button class="btn btn--ghost" type="button" data-modal-close>Cancel</button>
      <button class="btn btn--primary" type="submit" form="reinstate-form" data-submit>${notice ? 'Withdraw notice' : 'Reinstate'}</button>`,
  });
  const form = $('#reinstate-form', dialog.element);
  const submit = $('[data-submit]', dialog.element);
  const validate = bindValidation(form, { reason: (v) => (v.trim().length < 3 ? 'Give a short reason.' : '') });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!validate()) return;
    save(form, submit, () => repo.reinstateLease(lease.id, readForm(form)), {
      dialog, onSaved,
      success: (l) => ({ title: notice ? 'Notice withdrawn' : 'Lease reinstated', text: `${l.tenantName} · ${unitName(l.unitLabel)} · ${LEASE_STATUS[l.status]?.label || l.status} to ${date(l.endDate)}` }),
    });
  });
  return dialog;
}

/** Move the end date later (an expired lease becomes current again). */
export function openExtendLeaseForm({ lease, onSaved }) {
  const base = lease.endDate < ymd() ? ymd() : lease.endDate;
  const presets = [3, 6, 12].map((m) => [m, endOfTerm(addDays(lease.endDate, 1), m)]);
  const dialog = openModal({
    title: lease.status === 'expired' ? 'Extend and reactivate lease' : 'Extend lease',
    subtitle: `${lease.tenantName} · ${unitName(lease.unitLabel)} · ends ${date(lease.endDate)}`,
    className: 'modal--form',
    body: html`
      <form class="form" id="extend-form" novalidate>
        ${formErrorBanner()}
        <div class="row gap-2" style="flex-wrap:wrap;margin-bottom:12px">
          ${presets.map(([m, d]) => html`<button class="btn btn--secondary btn--sm" type="button" data-preset="${d}">+${m} months</button>`)}
        </div>
        <div class="form-grid">
          ${field({ name: 'endDate', label: 'New end date', control: html`<input class="input num" name="endDate" type="date" min="${addDays(base, 1)}" value="${presets[2][1]}">` })}
          ${reasonField('e.g. Tenant staying six more months')}
        </div>
        <p class="meta">Same rent (${money(lease.rent)} ${lease.frequencyLabel.toLowerCase()}) and terms. The added periods are charged on the usual schedule. To change the rent, renew instead.</p>
      </form>`,
    footer: html`
      <button class="btn btn--ghost" type="button" data-modal-close>Cancel</button>
      <button class="btn btn--primary" type="submit" form="extend-form" data-submit>Extend</button>`,
  });
  const form = $('#extend-form', dialog.element);
  const submit = $('[data-submit]', dialog.element);
  dialog.element.addEventListener('click', (event) => {
    const b = event.target.closest('[data-preset]');
    if (b) form.elements.endDate.value = b.dataset.preset;
  });
  const validate = bindValidation(form, {
    endDate: (v) => (!isDay(v) ? 'Choose the new end date.' : v <= lease.endDate ? `Choose a date after ${date(lease.endDate)}.` : ''),
    reason: (v) => (v.trim().length < 3 ? 'Give a short reason.' : ''),
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!validate()) return;
    save(form, submit, () => repo.extendLease(lease.id, readForm(form)), {
      dialog, onSaved,
      success: (l) => ({ title: 'Lease extended', text: `${l.tenantName} · ${unitName(l.unitLabel)} · now ends ${date(l.endDate)}` }),
    });
  });
  return dialog;
}

/** Change an upcoming lease's dates, or move the tenant in today. */
export function openRescheduleLeaseForm({ lease, onSaved }) {
  const today = ymd();
  const dialog = openModal({
    title: 'Change lease dates',
    subtitle: `${lease.tenantName} · ${unitName(lease.unitLabel)} · starts ${date(lease.startDate)}`,
    className: 'modal--form',
    body: html`
      <form class="form" id="reschedule-form" novalidate>
        ${formErrorBanner()}
        <button class="btn btn--secondary btn--sm" type="button" data-move-in style="margin-bottom:12px">${icon('key', 14)} Move in today</button>
        <div class="form-grid">
          ${field({ name: 'startDate', label: 'Start date', control: html`<input class="input num" name="startDate" type="date" min="${today}" value="${lease.startDate}">` })}
          ${field({ name: 'endDate', label: 'End date', control: html`<input class="input num" name="endDate" type="date" value="${lease.endDate}">` })}
          ${reasonField('e.g. Tenant moving in earlier')}
        </div>
        <p class="meta" data-effect aria-live="polite"></p>
        <p class="meta">Only while nothing has been paid against this lease. Its scheduled rent is rebuilt from the new dates; the old schedule is kept as superseded.</p>
      </form>`,
    footer: html`
      <button class="btn btn--ghost" type="button" data-modal-close>Cancel</button>
      <button class="btn btn--primary" type="submit" form="reschedule-form" data-submit>Save dates</button>`,
  });
  const form = $('#reschedule-form', dialog.element);
  const submit = $('[data-submit]', dialog.element);
  const months = lease.termMonths;
  const effect = () => {
    const s = form.elements.startDate.value;
    $('[data-effect]', form).textContent = isDay(s) ? (s <= today ? `Active from today; ${unitName(lease.unitLabel)} becomes occupied.` : `Starts ${date(s)}.`) : '';
  };
  // Moving the start keeps the term length.
  form.elements.startDate.addEventListener('change', () => {
    if (isDay(form.elements.startDate.value)) form.elements.endDate.value = endOfTerm(form.elements.startDate.value, months);
    effect();
  });
  $('[data-move-in]', form).addEventListener('click', () => {
    form.elements.startDate.value = today;
    form.elements.endDate.value = endOfTerm(today, months);
    if (!form.elements.reason.value) form.elements.reason.value = 'Tenant moved in early';
    effect();
  });
  effect();
  const validate = bindValidation(form, {
    startDate: (v) => (!isDay(v) ? 'Choose the start date.' : v < today ? 'The start can’t be in the past.' : ''),
    endDate: (v) => (!isDay(v) ? 'Choose the end date.' : v < form.elements.startDate.value ? 'The end must be after the start.' : ''),
    reason: (v) => (v.trim().length < 3 ? 'Give a short reason.' : ''),
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!validate()) return;
    save(form, submit, () => repo.rescheduleLease(lease.id, readForm(form)), {
      dialog, onSaved,
      success: (l) => ({ title: l.status === 'upcoming' ? 'Lease dates changed' : 'Tenant moved in', text: `${l.tenantName} · ${unitName(l.unitLabel)} · ${date(l.startDate)} – ${date(l.endDate)}` }),
    });
  });
  return dialog;
}

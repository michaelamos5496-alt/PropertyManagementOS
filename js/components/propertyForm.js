/**
 * Add / edit property dialog.
 *
 * Sections: basics, location, specifications, ownership, management,
 * photo, and, when creating, the first structure and optional documents.
 */

import { html, $, $$ } from '../utils/dom.js';
import { money, currency } from '../utils/format.js';
import { openModal as openBaseModal, confirmDialog } from './modal.js';
import { lockPriceFields } from './formKit.js';
import { pricesLocked } from '../services/portfolioService.js';

/** Every form here may show prices: locked for anyone but the CEO. */
const openModal = (options) => {
  const dialog = openBaseModal(options);
  lockPriceFields(dialog.element, pricesLocked());
  return dialog;
};
import { toast } from './toast.js';
import { icon } from './icons.js';
import { mountImagePicker } from './imagePicker.js';
import { createFloorPlan } from './floorPlan.js';
import {
  field, group, section, options, checkboxGroup, readForm, bindValidation, applyServerError,
  formErrorBanner, setBusy, demoNotice, rules,
} from './formKit.js';
import * as repo from '../services/repository.js';
import { openImportDialog, canImport } from './importDialog.js';
import { parseHouseNumbers } from '../utils/houseNumbers.js';

const { PROPERTY_TYPES, UNIT_TYPES, RENT_FREQUENCIES, OWNERSHIP_TYPES, PROPERTY_AMENITIES, REGIONS, DOCUMENT_CATEGORIES, PHOTO_LIBRARY, HOSTEL_GENDERS } = repo.catalog;

const LAYOUTS = [
  { id: 'building', title: 'Building with floors', text: 'Create a building, its floors and units now.', iconName: 'building' },
  { id: 'direct', title: 'Rooms or units only', text: 'No buildings or floors: rooms sit directly under the property.', iconName: 'door' },
  { id: 'empty', title: 'Start empty', text: 'Add buildings, floors and rooms afterwards.', iconName: 'layers' },
];

const VARIANT_HINT = 'For example “Studio”, “2-bedroom apartment” or “Penthouse”. Leave the rent blank if the price is on request. Halves are allowed for bathrooms.';

const extOf = (name) => (name.includes('.') ? name.split('.').pop().toUpperCase().slice(0, 6) : 'FILE');

let keySeq = 0;
const rowKey = () => `r${(keySeq += 1)}`;

/** Starting variants for each property type; the user edits them freely. */
function defaultVariants(type) {
  const row = (name, unitType, bedrooms, bathrooms, count, beds = '') => ({ key: rowKey(), name, unitType, bedrooms: bedrooms ?? '', bathrooms: bathrooms ?? '', bedSpaces: String(beds), sizeSqm: '', rent: '', rentMax: '', count: String(count) });
  return {
    apartments: [row('1-bedroom apartment', 'apartment', 1, 1, 4), row('2-bedroom apartment', 'apartment', 2, 2, 4)],
    townhouses: [row('4-bedroom house', 'house', 4, 4, 0)],
    house: [row('Whole house', 'house', 4, 4, 1)],
    rooms: [row('Single room', 'room', 1, 0, 6), row('Self-contained room', 'selfContained', 1, 1, 2)],
    hostel: [row('4-in-a-room', 'room', null, 0, 8, 4), row('2-in-a-room', 'room', null, 1, 4, 2)],
    commercial: [row('Office suite', 'office', null, 1, 4), row('Shop', 'shop', null, 0, 2)],
    mixed: [row('Shop', 'shop', null, 0, 3), row('2-bedroom apartment', 'apartment', 2, 2, 6)],
  }[type] || [row('Standard unit', PROPERTY_TYPES[type]?.defaultUnit || 'apartment', null, null, 4)];
}

export async function openPropertyForm({ orgId, orgName = '', property = null, onSaved }) {
  const editing = Boolean(property);
  const managers = await repo.listManagers(orgId);
  const p = property || {
    type: 'apartments', region: 'Greater Accra', city: 'Accra', ownershipType: 'company', owner: orgName, manager: managers[0], amenities: [],
  };
  const amenities = [...new Set([...PROPERTY_AMENITIES, ...(p.amenities || [])])];
  let documents = [];

  const structureSection = editing ? '' : section('What you let', html`
    <label class="row gap-2" data-house-parts hidden><input type="checkbox" name="inParts" value="1"> <span>Different tenants rent parts of this house, such as rooms or a boys’ quarters</span></label>
    <div class="choice-cards" role="radiogroup" aria-label="Structure">
      ${LAYOUTS.map((l, i) => html`
        <label class="choice-card">
          <input type="radio" name="layout" value="${l.id}" ${i === 0 ? 'checked' : ''}>
          <span class="choice-card__icon">${icon(l.iconName, 18)}</span>
          <span class="choice-card__title">${l.title}</span>
          <span class="choice-card__text">${l.text}</span>
        </label>`)}
    </div>
    <div class="form-grid form-grid--3" data-layout-fields="building">
      ${field({ name: 'buildingName', label: 'Building name', control: html`<input class="input" name="buildingName" value="Main Building" autocomplete="off">` })}
      ${field({ name: 'floors', label: 'Floors', hint: 'Then say below what is on each floor.', control: html`<input class="input num" name="floors" type="number" min="1" max="40" value="2" inputmode="numeric">` })}
    </div>
    ${group({
      name: 'variants',
      label: 'Variants: the kinds of unit this property offers',
      hint: VARIANT_HINT,
      body: html`
        <div class="variant-rows" data-variant-rows></div>
        <div class="variant-rows__foot">
          <button class="btn btn--secondary btn--sm" type="button" data-variant-add>${icon('plus', 14)} <span data-variant-word>Add another variant</span></button>
          <label class="row gap-2 meta" style="align-items:center">Rent charged
            <select class="input input--sm" name="rentFrequency" style="width:auto">${options(Object.entries(RENT_FREQUENCIES).map(([k, v]) => [k, v.label]), 'monthly')}</select>
          </label>
        </div>`,
    })}
    <div class="estate-houses" data-layout-fields="estate">
      <p class="field__label">House numbers you manage</p>
      <p class="field__hint">Write them as 1-40, or 12, 14, 24B. Add a row for each phase or street, or for each kind of house. Leave it blank to add the houses later.</p>
      <div data-house-rows></div>
      <button class="btn btn--secondary btn--sm" type="button" data-house-add>${icon('plus', 14)} Add another phase, street or kind</button>
    </div>
    <div class="floor-plan field" data-layout-fields="building" data-field="floorPlan">
      <div data-floor-plan></div>
      <p class="field__error" role="alert"></p>
    </div>
    <p class="meta" data-summary aria-live="polite"></p>`, { lede: 'Variants are saved with the property and reused whenever you add units. You can rename, move and fine-tune every unit afterwards.' });

  const documentsSection = editing ? '' : section('Documents', html`
    <div class="doc-intake" data-doc-list></div>
    <label class="btn btn--secondary btn--sm doc-intake__add">
      ${icon('file', 15)} Add document details
      <input class="sr-only" type="file" multiple data-doc-input>
    </label>
    <p class="field__hint">Only the name, type and size are recorded. File contents are not stored until secure storage (Supabase Storage) arrives in a later phase.</p>`, { lede: 'Optional. Title deeds, site plans, insurance and similar.' });

  const dialog = openModal({
    title: editing ? `Edit ${p.name}` : 'Add a property',
    subtitle: editing ? 'Update the property’s details. Buildings, floors and units are managed in the workspace.' : 'Set up the property and, if you like, its first building, floors and rooms.',
    size: 'wide',
    className: 'modal--form',
    body: html`
      <form class="form" id="property-form" novalidate>
        ${formErrorBanner()}
        ${!editing && canImport() ? html`
          <div class="notice notice--import">
            ${icon('upload', 16)}
            <span>Already have the property in Excel? Import it with its blocks, floors, rooms, tenants and leases in one go.</span>
            <button class="btn btn--secondary btn--sm" type="button" data-import-excel>${icon('upload', 14)} Import from Excel</button>
          </div>` : ''}
        ${section('Property', html`
          <div class="form-grid">
            ${field({ name: 'name', label: 'Property name', full: true, control: html`<input class="input" name="name" value="${p.name || ''}" autocomplete="off" placeholder="e.g. Dzorwulu Heights" maxlength="80" autofocus>` })}
            ${field({ name: 'type', label: 'Property type', hint: PROPERTY_TYPES[p.type]?.hint || ' ', control: html`<select class="input" name="type">${options(Object.entries(PROPERTY_TYPES).map(([k, v]) => [k, v.label]), p.type)}</select>` })}
            ${field({ name: 'gender', label: 'Hostel for', hint: 'Rooms follow this unless set on their own. Pink: girls, blue: boys, grey: mixed.', control: html`<select class="input" name="gender" ${repo.genderLocked() ? 'disabled' : ''}>${options(Object.entries(HOSTEL_GENDERS).map(([k, v]) => [k, v.label]), p.gender || 'mixed')}</select>` })}
            ${field({ name: 'code', label: 'Short code', optional: true, hint: 'Shown on unit references. Generated from the name if left blank.', control: html`<input class="input input--caps" name="code" value="${p.code || ''}" maxlength="6" autocomplete="off" placeholder="e.g. DZH" data-caps>` })}
            ${field({ name: 'description', label: 'Description', full: true, optional: true, control: html`<textarea class="input" name="description" maxlength="600" placeholder="What makes this property distinctive? Access, tenants it suits, notes for the team.">${p.description || ''}</textarea>` })}
          </div>`)}

        ${section('Location', html`
          <div class="form-grid">
            ${field({ name: 'address', label: 'Street address', full: true, control: html`<input class="input" name="address" value="${p.address || ''}" autocomplete="off" placeholder="e.g. 12 Blohum Street">` })}
            ${field({ name: 'area', label: 'Area / neighbourhood', control: html`<input class="input" name="area" value="${p.area || ''}" placeholder="e.g. Dzorwulu">` })}
            ${field({ name: 'city', label: 'City / town', control: html`<input class="input" name="city" value="${p.city || ''}" placeholder="e.g. Accra">` })}
            ${field({ name: 'region', label: 'Region', control: html`<select class="input" name="region">${options(REGIONS.map((r) => [r, r]), p.region)}</select>` })}
            ${field({ name: 'gps', label: 'Digital address', optional: true, hint: 'GhanaPostGPS, e.g. GA-183-8164', control: html`<input class="input input--caps" name="gps" value="${p.gps || ''}" autocomplete="off" placeholder="GA-000-0000" data-caps>` })}
          </div>`)}

        ${section('Specifications', html`
          <div class="form-grid form-grid--3">
            ${field({ name: 'yearBuilt', label: 'Year built', optional: true, control: html`<input class="input num" name="yearBuilt" type="number" min="1900" max="${new Date().getFullYear() + 3}" value="${p.yearBuilt ?? ''}" inputmode="numeric">` })}
            ${field({ name: 'landSizeAcres', label: 'Land size (acres)', optional: true, control: html`<input class="input num" name="landSizeAcres" type="number" min="0" step="0.01" value="${p.landSizeAcres ?? ''}" inputmode="decimal">` })}
            ${field({ name: 'parkingSpaces', label: 'Parking spaces', optional: true, control: html`<input class="input num" name="parkingSpaces" type="number" min="0" value="${p.parkingSpaces ?? ''}" inputmode="numeric">` })}
          </div>
          ${group({ name: 'amenities', label: 'Amenities', optional: true, body: checkboxGroup('amenities', amenities, p.amenities) })}`)}

        ${section('Ownership & management', html`
          <div class="form-grid">
            ${field({ name: 'ownershipType', label: 'Ownership', control: html`<select class="input" name="ownershipType">${options(Object.entries(OWNERSHIP_TYPES), p.ownershipType)}</select>` })}
            ${field({ name: 'owner', label: 'Owner', control: html`<input class="input" name="owner" value="${p.owner || ''}" autocomplete="off" placeholder="Company or landlord name">` })}
            ${field({ name: 'ownerPhone', label: 'Owner phone', optional: true, control: html`<input class="input" name="ownerPhone" type="tel" value="${p.ownerPhone || ''}" autocomplete="off" placeholder="024 000 0000">` })}
            ${field({ name: 'ownerEmail', label: 'Owner email', optional: true, control: html`<input class="input" name="ownerEmail" type="email" value="${p.ownerEmail || ''}" autocomplete="off" placeholder="name@example.com">` })}
            ${field({ name: 'managementFeePct', label: 'Management fee (% of rent)', optional: true, control: html`<input class="input num" name="managementFeePct" type="number" min="0" max="50" step="0.5" value="${p.managementFeePct ?? ''}" inputmode="decimal">` })}
            ${field({ name: 'depositPercent', label: 'Security deposit (% of the lease’s rent)', optional: true, hint: 'Fills in the deposit on new leases: e.g. 10% of a one-year lease at 1,000 a month is 1,200. You can still change it on a lease.', control: html`<input class="input num" name="depositPercent" type="number" min="0" max="100" step="0.5" value="${p.depositPercent ?? ''}" inputmode="decimal">` })}
            ${field({ name: 'manager', label: 'Property manager', control: html`<select class="input" name="manager">${options(managers.map((m) => [m, m]), p.manager)}</select>` })}
          </div>`)}

        ${section('Photo', html`<div data-photo></div>`, { lede: 'Shown on the portfolio card and the property workspace.' })}
        ${structureSection}
        ${documentsSection}
        ${demoNotice()}
      </form>`,
    footer: html`
      <button class="btn btn--ghost" type="button" data-modal-close>Cancel</button>
      <button class="btn btn--primary" type="submit" form="property-form" data-submit>${editing ? 'Save changes' : 'Create property'}</button>`,
  });

  const form = $('#property-form', dialog.element);
  // "Hostel for" (girls / boys / mixed) only applies to hostels.
  const syncGender = () => { form.querySelector('[data-field="gender"]').hidden = !PROPERTY_TYPES[form.elements.type.value]?.byBed; };
  form.elements.type.addEventListener('change', syncGender);
  syncGender();
  const typeHint = form.querySelector('[data-field="type"] .field__hint');
  const syncHint = () => { typeHint.textContent = PROPERTY_TYPES[form.elements.type.value]?.hint || ''; };
  form.elements.type.addEventListener('change', syncHint);
  syncHint();
  const submit = $('[data-submit]', dialog.element);
  const submitLabel = submit.textContent;
  const photo = mountImagePicker($('[data-photo]', form), {
    library: PHOTO_LIBRARY.property, value: p.image || repo.catalog.DEFAULT_PROPERTY_PHOTO[p.type], label: 'Property photo',
  });
  let photoTouched = editing;
  form.querySelector('[data-photo]').addEventListener('click', () => { photoTouched = true; });

  /* ---- Dependent fields ---- */
  const syncOwnership = () => {
    const company = form.elements.ownershipType.value === 'company';
    form.querySelector('[data-field="managementFeePct"]').hidden = company;
  };
  form.elements.ownershipType.addEventListener('change', syncOwnership);
  syncOwnership();

  const layoutValue = () => (whole() ? 'direct' : estate() ? 'estate' : form.elements.layout?.value || 'empty');

  /* ---- Variant rows ---- */
  let rows = editing ? [] : defaultVariants(p.type);
  let rowsTouched = false;
  const rowsEl = $('[data-variant-rows]', form);
  const VARIANT_KEYS = ['name', 'unitType', 'bedrooms', 'bathrooms', 'bedSpaces', 'sizeSqm', 'rent', 'rentMax', 'count'];

  /** Read what the user typed back into `rows` before re-rendering. */
  const readRows = () => {
    rows = rows.map((r, i) => ({ key: r.key, ...Object.fromEntries(VARIANT_KEYS.map((k) => [k, form.elements[`variants.${i}.${k}`]?.value ?? ''])) }));
  };
  /** A standalone house let to one tenant: only its rooms and rent are asked, and it is its own unit. */
  const whole = () => !editing && form.elements.type.value === 'house' && !form.elements.inParts.checked;
  /** An estate: its kinds of house, then the house numbers by phase or street. */
  const estate = () => !editing && form.elements.type.value === 'townhouses';
  let houseRows = [{ phase: '', numbers: '', variant: '' }];
  const houseRowsEl = $('[data-house-rows]', form);
  const readHouses = () => {
    houseRows = houseRows.map((h, i) => ({
      phase: form.elements[`houses.${i}.phase`]?.value ?? h.phase, numbers: form.elements[`houses.${i}.numbers`]?.value ?? h.numbers, variant: form.elements[`houses.${i}.variant`]?.value ?? h.variant,
    }));
  };
  const renderHouses = () => {
    if (!houseRowsEl) return;
    const kinds = rows.map((r, i) => [r.key, r.name.trim() || `Kind ${i + 1}`]);
    houseRowsEl.innerHTML = String(html`${houseRows.map((h, i) => html`
      <div class="house-row ${kinds.length > 1 ? 'house-row--kinds' : ''}">
        ${field({ name: `houses.${i}.phase`, label: 'Phase or street', optional: true, control: html`<input class="input" name="houses.${i}.phase" value="${h.phase}" maxlength="60" autocomplete="off" placeholder="e.g. Phase 1">` })}
        ${field({ name: `houses.${i}.numbers`, label: 'House numbers', control: html`<input class="input" name="houses.${i}.numbers" value="${h.numbers}" autocomplete="off" placeholder="e.g. 1-40, 42, 24B">` })}
        ${kinds.length > 1 ? field({ name: `houses.${i}.variant`, label: 'Kind of house', control: html`<select class="input" name="houses.${i}.variant">${options(kinds, h.variant)}</select>` }) : ''}
        <button class="icon-btn icon-btn--bare icon-btn--sm" type="button" data-house-remove="${i}" aria-label="Remove row ${i + 1}" ${houseRows.length === 1 ? 'disabled' : ''}>${icon('close', 15)}</button>
      </div>`)}`);
  };
  /** Keep the "Kind of house" choices in step with the kinds above. */
  const syncHouses = () => { if (estate()) { readHouses(); renderHouses(); } };
  const byBed = () => Boolean(PROPERTY_TYPES[form.elements.type.value]?.byBed);
  const renderRows = () => {
    if (!rowsEl) return;
    const sym = currency().symbol;
    rowsEl.innerHTML = String(html`${rows.map((r, i) => html`
      <div class="variant-row" data-variant-row="${i}">
        ${field({ name: `variants.${i}.name`, label: estate() ? 'Kind of house' : 'Variant', control: html`<input class="input" name="variants.${i}.name" value="${r.name}" maxlength="60" autocomplete="off" placeholder="e.g. 2-bedroom apartment" aria-label="Variant ${i + 1} name">` })}
        ${field({ name: `variants.${i}.unitType`, label: 'Category', control: html`<select class="input" name="variants.${i}.unitType">${options(Object.entries(UNIT_TYPES).map(([k, v]) => [k, v.label]), r.unitType)}</select>` })}
        ${byBed()
    ? field({ name: `variants.${i}.bedSpaces`, label: 'Beds per room', control: html`<input class="input num" name="variants.${i}.bedSpaces" type="number" min="1" max="20" value="${r.bedSpaces}" inputmode="numeric" placeholder="4" title="Each bed is let on its own: its own tenant, lease and rent." aria-label="Variant ${i + 1}: beds per room">` })
    : field({ name: `variants.${i}.bedrooms`, label: 'Bedrooms', control: html`<input class="input num" name="variants.${i}.bedrooms" type="number" min="0" max="20" value="${r.bedrooms}" inputmode="numeric" placeholder="–">` })}
        ${field({ name: `variants.${i}.bathrooms`, label: 'Baths', control: html`<input class="input num" name="variants.${i}.bathrooms" type="number" min="0" max="20" step="0.5" value="${r.bathrooms}" inputmode="decimal" placeholder="–">` })}
        ${byBed() ? '' : field({ name: `variants.${i}.bedSpaces`, label: 'Let by bed', control: html`<input class="input num" name="variants.${i}.bedSpaces" type="number" min="1" max="20" value="${r.bedSpaces}" inputmode="numeric" placeholder="–" title="Beds in each room that are let separately, each with its own tenant and lease (e.g. a hostel room with 4 beds). Leave blank to let the room whole." aria-label="Variant ${i + 1}: beds let separately in each room">` })}
        ${field({ name: `variants.${i}.sizeSqm`, label: 'm²', control: html`<input class="input num" name="variants.${i}.sizeSqm" type="number" min="1" step="0.1" value="${r.sizeSqm}" inputmode="decimal" placeholder="–">` })}
        ${field({ name: `variants.${i}.rent`, label: `${byBed() ? 'Rent per bed' : whole() ? 'Rent' : 'Rent from'} (${sym})`, control: html`<input class="input num" name="variants.${i}.rent" type="number" min="0" step="50" value="${r.rent}" inputmode="decimal" placeholder="On request">` })}
        ${field({ name: `variants.${i}.rentMax`, label: `Up to (${sym})`, control: html`<input class="input num" name="variants.${i}.rentMax" type="number" min="0" step="50" value="${r.rentMax}" inputmode="decimal" placeholder="–">` })}
        ${field({ name: `variants.${i}.count`, label: 'Units', control: html`<input class="input num" name="variants.${i}.count" type="number" min="0" max="200" value="${r.count}" inputmode="numeric">` })}
        <button class="icon-btn icon-btn--bare icon-btn--sm variant-row__remove" type="button" data-variant-remove="${i}" aria-label="Remove variant ${i + 1}" ${rows.length === 1 ? 'disabled' : ''}>${icon('close', 15)}</button>
      </div>`)}`);
    lockPriceFields(rowsEl.closest('.modal') || rowsEl, pricesLocked());
  };
  renderRows();

  /* ---- Floor by floor (building layout) ---- */
  const planHost = $('[data-floor-plan]', form);
  const plan = planHost ? createFloorPlan(planHost, { onChange: () => summarise({ fromPlan: true }) }) : null;
  /** Until the plan is edited, the variants' counts are spread over the floors, ground first. */
  const spread = (floors, columns) => {
    const queue = columns.flatMap((c) => Array.from({ length: Number(rows.find((r) => r.key === c.key)?.count) || 0 }, () => c.key));
    const perFloor = floors ? Math.ceil(queue.length / floors) : 0;
    return Array.from({ length: floors }, () => {
      const row = Object.fromEntries(columns.map((c) => [c.key, 0]));
      for (const key of queue.splice(0, perFloor)) row[key] += 1;
      return row;
    });
  };
  const syncPlan = () => {
    if (!plan) return;
    plan.set({
      floors: Number(form.elements.floors.value) || 0,
      columns: rows.filter((r) => r.name.trim()).map((r) => ({ key: r.key, label: r.name.trim(), beds: Number(r.bedSpaces) || 0 })),
      defaults: spread,
    });
  };

  const summarise = ({ fromPlan = false } = {}) => {
    if (editing) return;
    form.classList.toggle('is-whole-house', whole());
    form.classList.toggle('is-estate', estate());
    $('#grp-variants', form).textContent = estate() ? 'Kinds of house in the estate' : 'Variants: the kinds of unit this property offers';
    $('[data-variant-word]', form).textContent = estate() ? 'Add another kind of house' : 'Add another variant';
    $('[data-field="variants"] > .field__hint', form).textContent = estate() ? 'For example “4-bedroom house”. Leave the rent blank if it is on request.' : VARIANT_HINT;
    $('[data-house-parts]', form).hidden = form.elements.type.value !== 'house';
    const layout = layoutValue();
    $$('[data-layout-fields]', form).forEach((el) => { el.hidden = el.dataset.layoutFields !== layout; });
    form.querySelectorAll('[name$=".count"]').forEach((input) => { input.closest('.field').hidden = layout !== 'direct'; });
    if (!fromPlan) readRows();
    if (layout === 'building' && plan?.touched) {
      // The plan decides the counts: keep the hidden count fields in step.
      const values = plan.values();
      rows.forEach((r, i) => {
        r.count = String(values.reduce((n, floor) => n + (Number(floor[r.key]) || 0), 0));
        const input = form.elements[`variants.${i}.count`];
        if (input) input.value = r.count;
      });
    }
    const freq = RENT_FREQUENCIES[form.elements.rentFrequency.value];
    const count = rows.reduce((n, r) => n + (Number(r.count) || 0), 0);
    const potential = rows.reduce((sum, r) => sum + (Number(r.count) || 0) * (Number(r.rent) || 0), 0);
    const named = rows.filter((r) => r.name.trim()).length;
    const mix = rows.filter((r) => Number(r.count) > 0 && r.name.trim()).map((r) => `${r.count} × ${r.name.trim()}`).join(', ');
    let text = `Saves ${named} ${named === 1 ? 'variant' : 'variants'}; no units are created yet.`;
    const beds = rows.reduce((n, r) => n + (Number(r.bedSpaces) > 1 ? (Number(r.count) || 0) * Number(r.bedSpaces) : 0), 0);
    const bedNote = beds ? `, with ${beds} beds let separately` : '';
    if (layout === 'building') {
      const floors = Number(form.elements.floors.value) || 0;
      text = `Creates ${form.elements.buildingName.value || 'a building'} with ${floors} ${floors === 1 ? 'floor' : 'floors'} and ${count} vacant ${count === 1 ? 'room or unit' : 'rooms and units'}${mix ? ` (${mix})` : ''}${bedNote}.`;
    } else if (layout === 'direct') {
      text = `Creates ${count} vacant ${count === 1 ? 'unit' : 'units'} directly under the property${mix ? ` (${mix})` : ''}${bedNote}.`;
    }
    const bedRent = rows.reduce((sum, r) => sum + (Number(r.bedSpaces) > 1 ? (Number(r.count) || 0) * (Number(r.bedSpaces) - 1) * (Number(r.rent) || 0) : 0), 0);
    if (layout !== 'empty' && potential + bedRent) {
      text += form.elements.rentFrequency.value === 'academic'
        ? ` Potential rent from ${money(potential + bedRent, { whole: true })} an academic year${beds ? ' (rent per bed × beds in each room)' : ''}.`
        : ` Potential rent from ${money((potential + bedRent) / freq.months, { whole: true })} per month${beds ? ' (rent per bed × beds in each room)' : ''}.`;
    }
    if (estate()) {
      readHouses();
      const parsed = houseRows.map((h) => parseHouseNumbers(h.numbers));
      const n = parsed.reduce((sum, r) => sum + r.labels.length, 0);
      text = parsed.find((r) => r.problem)?.problem || (n ? `Creates ${n} vacant ${n === 1 ? 'house' : 'houses'}. You can set a different owner for any house afterwards.` : 'Creates the estate without houses. Add them from its Structure tab.');
    }
    if (whole()) text = `${form.elements.name.value.trim() || 'The house'} is let as one home.`;
    $('[data-summary]', form).textContent = text;
  };
  if (!editing) {
    form.addEventListener('input', (event) => {
      if (event.target.closest?.('[data-floor-plan]')) return; // the plan reports its own changes
      if (event.target.getAttribute?.('name')?.startsWith('variants.')) rowsTouched = true;
      readRows();
      syncPlan();
      summarise();
    });
    form.addEventListener('change', (event) => {
      if (event.target.closest?.('[data-floor-plan]')) return;
      readRows();
      if (/^variants\.\d+\.name$/.test(event.target.name || '')) syncHouses();
      syncPlan();
      summarise();
    });
    form.addEventListener('click', (event) => {
      if (event.target.closest('[data-house-add]')) {
        readHouses();
        houseRows.push({ phase: '', numbers: '', variant: houseRows.at(-1).variant });
        renderHouses();
        form.elements[`houses.${houseRows.length - 1}.phase`].focus();
      }
      const drop = event.target.closest('[data-house-remove]');
      if (drop && houseRows.length > 1) {
        readHouses();
        houseRows.splice(Number(drop.dataset.houseRemove), 1);
        renderHouses();
        summarise();
      }
      if (event.target.closest('[data-variant-add]')) {
        readRows();
        rows.push({ key: rowKey(), name: '', unitType: rows.at(-1)?.unitType || PROPERTY_TYPES[form.elements.type.value].defaultUnit, bedrooms: '', bathrooms: '', bedSpaces: '', sizeSqm: '', rent: '', rentMax: '', count: layoutValue() === 'empty' ? '' : '1' });
        rowsTouched = true;
        renderRows();
        syncHouses();
        syncPlan();
        summarise();
        form.elements[`variants.${rows.length - 1}.name`].focus();
      }
      const remove = event.target.closest('[data-variant-remove]');
      if (remove && rows.length > 1) {
        readRows();
        rows.splice(Number(remove.dataset.variantRemove), 1);
        rowsTouched = true;
        renderRows();
        syncHouses();
        syncPlan();
        summarise();
      }
    });
    form.elements.type.addEventListener('change', () => {
      const type = form.elements.type.value;
      // A hostel is usually paid per bed for the academic year; others monthly.
      form.elements.rentFrequency.value = PROPERTY_TYPES[type]?.defaultRentFrequency || 'monthly';
      form.elements.rentFrequency.dispatchEvent(new Event('change', { bubbles: true }));
      if (!rowsTouched || whole()) {
        rows = defaultVariants(type);
        renderRows();
        syncPlan();
      } else {
        readRows();
        renderRows(); // a hostel calls the bed column "Beds per room"
      }
      renderHouses();
      if (type === 'rooms' || type === 'house') form.querySelector('[name="layout"][value="direct"]').checked = true;
      summarise();
    });
    form.elements.inParts.addEventListener('change', () => {
      readRows();
      if (whole()) rows = defaultVariants('house');
      renderRows();
      syncPlan();
      summarise();
    });
    syncPlan();
    summarise();
  }
  // Keep the default photo in step with the type until the user picks one.
  form.elements.type.addEventListener('change', () => {
    if (photoTouched) return;
    photo.destroy();
    Object.assign(photo, mountImagePicker($('[data-photo]', form), {
      library: PHOTO_LIBRARY.property, value: repo.catalog.DEFAULT_PROPERTY_PHOTO[form.elements.type.value], label: 'Property photo',
    }));
  });

  /* ---- Document records ---- */
  const renderDocs = () => {
    const list = $('[data-doc-list]', form);
    if (!list) return;
    list.innerHTML = String(documents.length ? html`
      ${documents.map((d, i) => html`
        <div class="doc-intake__row">
          <span class="doc-icon">${icon('file', 16)}</span>
          <span class="doc-intake__name"><span class="truncate">${d.name}</span><span class="meta">${d.fileType} · ${Math.max(1, Math.round(d.sizeKb))} KB</span></span>
          <label class="sr-only" for="doc-cat-${i}">Category for ${d.name}</label>
          <select class="input input--sm" id="doc-cat-${i}" data-doc-category="${i}">${options(DOCUMENT_CATEGORIES.map((c) => [c, c]), d.category)}</select>
          <button class="icon-btn icon-btn--bare icon-btn--sm" type="button" data-doc-remove="${i}" aria-label="Remove ${d.name}">${icon('close', 15)}</button>
        </div>`)}` : html`<p class="meta">No documents added.</p>`);
  };
  renderDocs();
  form.addEventListener('change', (event) => {
    if (event.target.matches('[data-doc-input]')) {
      const files = [...event.target.files].slice(0, 10 - documents.length);
      documents = [...documents, ...files.map((f) => ({ name: f.name, fileType: extOf(f.name), sizeKb: f.size / 1024, category: /plan|draw/i.test(f.name) ? 'Plans & drawings' : /insur/i.test(f.name) ? 'Insurance' : /deed|title|land|indenture/i.test(f.name) ? 'Title & land' : 'Other' }))];
      event.target.value = '';
      renderDocs();
    }
    if (event.target.matches('[data-doc-category]')) documents[Number(event.target.dataset.docCategory)].category = event.target.value;
  });
  form.addEventListener('click', (event) => {
    const remove = event.target.closest('[data-doc-remove]');
    if (remove) {
      documents.splice(Number(remove.dataset.docRemove), 1);
      renderDocs();
    }
  });

  /* ---- Validation & submit ---- */
  const validate = bindValidation(form, {
    name: rules.minLength(3, 'Enter a property name (at least 3 characters).'),
    code: (v) => (!v || /^[A-Za-z0-9]{2,6}$/.test(v) ? '' : 'Use 2–6 letters or numbers.'),
    address: rules.required('Street address'),
    area: rules.required('Area'),
    city: rules.required('City or town'),
    gps: rules.digitalAddress,
    yearBuilt: rules.number('Year built', { min: 1900, max: new Date().getFullYear() + 3, integer: true }),
    landSizeAcres: rules.number('Land size', { min: 0, max: 10000 }),
    parkingSpaces: rules.number('Parking spaces', { min: 0, max: 5000, integer: true }),
    owner: rules.required('Owner'),
    ownerPhone: rules.phone,
    ownerEmail: rules.email,
    managementFeePct: rules.number('Management fee', { min: 0, max: 50 }),
    ...(editing ? {} : {
      floors: (v, f) => (layoutValue() !== 'building' ? '' : rules.number('Floors', { min: 1, max: 40, integer: true, optional: false })(v, f)),
    }),
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (photo.isBusy()) {
      toast({ title: 'Photo still preparing', text: 'Give it a moment, then save again.', tone: 'info' });
      return;
    }
    if (!validate()) return;
    if (!editing) {
      // Drop rows left completely empty, so error positions match what is on screen.
      readRows();
      readHouses();
      const kept = rows.filter((r) => r.name.trim() || Number(r.count) > 0 || r.rent !== '');
      if (kept.length !== rows.length) {
        rows = kept.length ? kept : rows.slice(0, 1);
        renderRows();
        summarise();
      }
    }
    const data = readForm(form, ['amenities']);
    const input = {
      ...data,
      image: photo.getValue(),
      ...(editing ? {} : {
        setup: { layout: layoutValue(), ...(estate() ? { houses: houseRows.map((h) => ({ phase: h.phase, numbers: h.numbers, variant: Math.max(0, rows.findIndex((r) => r.key === h.variant)) })) } : {}), whole: whole(), buildingName: data.buildingName, floors: data.floors },
        variants: rows.map(({ key: _key, ...r }) => ({ ...r, rentFrequency: data.rentFrequency, furnishing: 'unfurnished', amenities: [] })),
        ...(layoutValue() === 'building' && plan ? { floorPlan: plan.values().map((floor) => rows.map((r) => floor[r.key] || 0)) } : {}),
        documents: documents.map((d) => ({ ...d })),
      }),
    };
    setBusy(submit, true, submitLabel);
    try {
      const saved = editing ? await repo.updateProperty(p.id, input) : await repo.createProperty(orgId, input);
      dialog.close();
      toast({
        title: editing ? 'Property updated' : `${saved.name} created`,
        text: editing ? saved.name : whole() ? 'Ready to let.' : estate() ? (saved.stats.units ? `${saved.stats.units} vacant ${saved.stats.units === 1 ? 'house' : 'houses'} ready to let.` : 'Add its houses from the Structure tab.') : saved.stats.units ? `${saved.stats.units} vacant ${saved.stats.units === 1 ? 'unit' : 'units'} ready to let.` : 'Add buildings, floors and rooms from its workspace.',
        tone: 'success',
      });
      onSaved?.(saved);
    } catch (error) {
      setBusy(submit, false, submitLabel);
      applyServerError(form, error);
    }
  });

  // Protect unsaved work: ask before discarding a changed form.
  let dirty = false;
  form.addEventListener('input', () => { dirty = true; }, { once: true });
  const closeButtons = $$('[data-modal-close]', dialog.element);
  closeButtons.forEach((btn) => btn.addEventListener('click', async (event) => {
    if (!dirty || submit.disabled) return;
    event.stopImmediatePropagation();
    const discard = await confirmDialog({ title: 'Discard changes?', text: 'What you have entered in this form will be lost.', confirmLabel: 'Discard', tone: 'danger' });
    if (discard) { dirty = false; dialog.close(); }
  }, { capture: true }));

  // Switch to importing the property from Excel instead (asks first if the form was changed).
  $('[data-import-excel]', form)?.addEventListener('click', async () => {
    if (dirty && !(await confirmDialog({ title: 'Import from Excel instead?', text: 'What you have entered in this form will be lost.', confirmLabel: 'Import instead', tone: 'danger' }))) return;
    dirty = false;
    dialog.close();
    openImportDialog({ newProperty: true, orgId, onDone: () => {} });
  });
}

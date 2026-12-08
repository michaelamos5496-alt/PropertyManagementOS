/**
 * Dialogs for the physical structure of a property:
 * buildings, floors, rooms/units and document records, plus a shared
 * archive / restore flow with confirmation.
 */

import { html, $ } from '../utils/dom.js';
import { money } from '../utils/format.js';
import { openModal, confirmDialog } from './modal.js';
import { toast } from './toast.js';
import { icon } from './icons.js';
import { mountImagePicker } from './imagePicker.js';
import {
  field, group, section, options, checkboxGroup, readForm, bindValidation, applyServerError,
  formErrorBanner, setBusy, demoNotice, rules,
} from './formKit.js';
import * as repo from '../services/repository.js';

const {
  UNIT_TYPES, RENT_FREQUENCIES, FURNISHING, UNIT_AMENITIES, SETTABLE_UNIT_STATUSES, DOCUMENT_CATEGORIES, PHOTO_LIBRARY, PROPERTY_TYPES,
} = repo.catalog;

const STATUS_LABELS = { vacant: 'Vacant — available to let', reserved: 'Reserved — held for an applicant', maintenance: 'Under maintenance — off the market' };

/** Run a save and handle busy state, success toast and inline errors. */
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
/* Building                                                                */
/* ---------------------------------------------------------------------- */

export function openBuildingForm({ property, building = null, onSaved }) {
  const editing = Boolean(building);
  const dialog = openModal({
    title: editing ? `Edit ${building.name}` : 'Add a building',
    subtitle: `${property.name}${editing ? '' : ' · You can add floors now or later.'}`,
    body: html`
      <form class="form" id="building-form" novalidate>
        ${formErrorBanner()}
        <div class="form-grid">
          ${field({ name: 'name', label: 'Building name', control: html`<input class="input" name="name" value="${building?.name || ''}" placeholder="e.g. Block C" autocomplete="off" autofocus>` })}
          ${field({ name: 'code', label: 'Code', optional: true, hint: 'Prefixes unit numbers, e.g. C-101.', control: html`<input class="input input--caps" name="code" value="${building?.code || ''}" maxlength="4" placeholder="Auto" autocomplete="off" data-caps>` })}
          ${editing ? '' : field({ name: 'floors', label: 'Floors to create', optional: true, hint: 'Empty floors from the ground up. Add units to them afterwards.', control: html`<input class="input num" name="floors" type="number" min="0" max="40" value="1" inputmode="numeric">` })}
          ${field({ name: 'description', label: 'Notes', full: true, optional: true, control: html`<textarea class="input" name="description" maxlength="400" placeholder="Access, lift, meter room…">${building?.description || ''}</textarea>` })}
        </div>
        ${demoNotice()}
      </form>`,
    footer: html`
      <button class="btn btn--ghost" type="button" data-modal-close>Cancel</button>
      <button class="btn btn--primary" type="submit" form="building-form" data-submit>${editing ? 'Save building' : 'Add building'}</button>`,
  });
  const form = $('#building-form', dialog.element);
  const submit = $('[data-submit]', dialog.element);
  const validate = bindValidation(form, {
    name: rules.minLength(2, 'Enter a building name.'),
    code: (v) => (!v || /^[A-Za-z0-9]{1,4}$/.test(v) ? '' : 'Use 1–4 letters or numbers.'),
    ...(editing ? {} : { floors: rules.number('Floors', { min: 0, max: 40, integer: true }) }),
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!validate()) return;
    const data = readForm(form);
    save(form, submit, () => (editing ? repo.updateBuilding(building.id, data) : repo.createBuilding(property.id, data)), {
      dialog, onSaved,
      success: (b) => ({ title: editing ? 'Building updated' : `${b.name} added`, text: property.name }),
    });
  });
}

/* ---------------------------------------------------------------------- */
/* Floor                                                                   */
/* ---------------------------------------------------------------------- */

export async function openFloorForm({ property, floor = null, buildingId = null, onSaved }) {
  const buildings = await repo.listBuildingsForProperty(property.id);
  if (!buildings.length) {
    const add = await confirmDialog({
      title: 'Add a building first',
      text: 'Floors belong to a building. Create a building for this property, then add its floors.',
      confirmLabel: 'Add a building',
    });
    if (add) openBuildingForm({ property, onSaved });
    return;
  }
  const editing = Boolean(floor);
  const selected = floor?.buildingId || buildingId || buildings[0].id;
  const nextLevel = (bId) => {
    const levels = buildings.find((b) => b.id === bId)?.floors.map((f) => f.level) || [];
    return levels.length ? Math.max(...levels) + 1 : 0;
  };
  const defaultUnit = PROPERTY_TYPES[property.type]?.defaultUnit || 'apartment';

  const dialog = openModal({
    title: editing ? `Edit ${floor.name}` : 'Add a floor',
    subtitle: property.name,
    body: html`
      <form class="form" id="floor-form" novalidate>
        ${formErrorBanner()}
        <div class="form-grid">
          ${field({ name: 'buildingId', label: 'Building', full: true, hint: editing ? 'Moving a floor moves its units with it.' : '', control: html`<select class="input" name="buildingId">${options(buildings.map((b) => [b.id, `${b.name} (${b.code})`]), selected)}</select>` })}
          ${field({ name: 'level', label: 'Level', hint: '0 = ground, 1 = first, −1 = basement', control: html`<input class="input num" name="level" type="number" min="-5" max="99" value="${editing ? floor.level : nextLevel(selected)}" inputmode="numeric">` })}
          ${field({ name: 'name', label: 'Floor name', optional: true, hint: 'Leave blank for “First floor”, etc.', control: html`<input class="input" name="name" value="${floor?.name || ''}" autocomplete="off" placeholder="Auto">` })}
        </div>
        ${editing ? '' : section('Units on this floor', html`
          <div class="form-grid form-grid--3">
            ${field({ name: 'units', label: 'Add units now', optional: true, control: html`<input class="input num" name="units" type="number" min="0" max="60" value="0" inputmode="numeric">` })}
            ${field({ name: 'unitType', label: 'Category', control: html`<select class="input" name="unitType">${options(Object.entries(UNIT_TYPES).map(([k, v]) => [k, v.label]), defaultUnit)}</select>` })}
            ${field({ name: 'rent', label: 'Rent (GH₵)', control: html`<input class="input num" name="rent" type="number" min="0" step="50" value="0" inputmode="decimal">` })}
          </div>
          ${field({ name: 'rentFrequency', label: 'Charged', control: html`<select class="input" name="rentFrequency">${options(Object.entries(RENT_FREQUENCIES).map(([k, v]) => [k, v.label]), 'monthly')}</select>` })}`, { lede: 'Optional. Units are numbered from the building code and level, e.g. B-201.' })}
        ${demoNotice()}
      </form>`,
    footer: html`
      <button class="btn btn--ghost" type="button" data-modal-close>Cancel</button>
      <button class="btn btn--primary" type="submit" form="floor-form" data-submit>${editing ? 'Save floor' : 'Add floor'}</button>`,
  });
  const form = $('#floor-form', dialog.element);
  const submit = $('[data-submit]', dialog.element);
  if (!editing) form.elements.buildingId.addEventListener('change', () => { form.elements.level.value = nextLevel(form.elements.buildingId.value); });

  const validate = bindValidation(form, {
    level: rules.number('Level', { min: -5, max: 99, integer: true, optional: false }),
    ...(editing ? {} : { units: rules.number('Units', { min: 0, max: 60, integer: true }), rent: rules.number('Rent', { min: 0 }) }),
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!validate()) return;
    const data = readForm(form);
    save(form, submit, () => (editing ? repo.updateFloor(floor.id, data) : repo.createFloor(data)), {
      dialog, onSaved,
      success: (f) => ({ title: editing ? 'Floor updated' : `${f.name} added`, text: f.unitsCreated ? `${f.unitsCreated} vacant ${f.unitsCreated === 1 ? 'unit' : 'units'} created.` : property.name }),
    });
  });
}

/* ---------------------------------------------------------------------- */
/* Room / unit                                                             */
/* ---------------------------------------------------------------------- */

/**
 * preset: { buildingId, floorId } to pre-place a new unit (empty = directly
 * under the property).
 */
export async function openUnitForm({ property, unit = null, preset = {}, onSaved }) {
  const editing = Boolean(unit);
  const buildings = await repo.listBuildingsForProperty(property.id);
  const u = unit || {
    type: PROPERTY_TYPES[property.type]?.defaultUnit || 'room', rentFrequency: 'monthly', status: 'vacant', furnishing: 'unfurnished',
    amenities: [], images: [], buildingId: preset.buildingId || '', floorId: preset.floorId || '',
  };
  const occupied = editing && (unit.status === 'occupied' || unit.leaseId);
  const amenities = [...new Set([...UNIT_AMENITIES, ...(u.amenities || [])])];
  const floorsOf = (bId) => buildings.find((b) => b.id === bId)?.floors || [];
  const floorOptions = (bId, sel) => floorsOf(bId).map((f) => html`<option value="${f.id}" ${f.id === sel ? 'selected' : ''}>${f.name}</option>`);

  const dialog = openModal({
    title: editing ? `Edit unit ${unit.label}` : 'Add a room or unit',
    subtitle: property.name,
    size: 'wide',
    className: 'modal--form',
    body: html`
      <form class="form" id="unit-form" novalidate>
        ${formErrorBanner()}
        ${section('Identity & placement', html`
          <div class="form-grid">
            ${field({ name: 'label', label: 'Room / unit number', hint: 'Unique within the property, e.g. B-104 or Room 7.', control: html`<input class="input" name="label" value="${u.label || ''}" maxlength="24" autocomplete="off" placeholder="e.g. B-104" autofocus>` })}
            ${field({ name: 'type', label: 'Category', control: html`<select class="input" name="type">${options(Object.entries(UNIT_TYPES).map(([k, v]) => [k, v.label]), u.type)}</select>` })}
            ${field({ name: 'buildingId', label: 'Building', hint: buildings.length ? '' : 'This property has no buildings, so the unit sits directly under it.', control: html`
              <select class="input" name="buildingId" ${buildings.length ? '' : 'disabled'}>
                <option value="">None — directly under the property</option>
                ${buildings.map((b) => html`<option value="${b.id}" ${b.id === u.buildingId ? 'selected' : ''}>${b.name}</option>`)}
              </select>` })}
            ${field({ name: 'floorId', label: 'Floor', control: html`<select class="input" name="floorId">${floorOptions(u.buildingId, u.floorId)}</select>` })}
          </div>`)}

        ${section('Specifications', html`
          <div class="form-grid form-grid--3">
            ${field({ name: 'bedrooms', label: 'Bedrooms', optional: true, control: html`<input class="input num" name="bedrooms" type="number" min="0" max="20" value="${u.bedrooms ?? ''}" inputmode="numeric">` })}
            ${field({ name: 'bathrooms', label: 'Bathrooms', optional: true, control: html`<input class="input num" name="bathrooms" type="number" min="0" max="20" value="${u.bathrooms ?? ''}" inputmode="numeric">` })}
            ${field({ name: 'sizeSqm', label: 'Size (m²)', optional: true, control: html`<input class="input num" name="sizeSqm" type="number" min="1" step="0.1" value="${u.sizeSqm ?? ''}" inputmode="decimal">` })}
          </div>
          <div class="form-grid">
            ${field({ name: 'furnishing', label: 'Furnishing', control: html`<select class="input" name="furnishing">${options(Object.entries(FURNISHING), u.furnishing)}</select>` })}
          </div>
          ${group({ name: 'amenities', label: 'Amenities', optional: true, body: checkboxGroup('amenities', amenities, u.amenities) })}
          ${field({ name: 'description', label: 'Description', full: true, optional: true, control: html`<textarea class="input" name="description" maxlength="600" placeholder="Views, condition, what is included…">${u.description || ''}</textarea>` })}`)}

        ${section('Rent & availability', html`
          <div class="form-grid form-grid--3">
            ${field({ name: 'rent', label: 'Rent amount (GH₵)', control: html`<input class="input num" name="rent" type="number" min="0" step="50" value="${u.rent ?? ''}" inputmode="decimal">` })}
            ${field({ name: 'rentFrequency', label: 'Charged', control: html`<select class="input" name="rentFrequency">${options(Object.entries(RENT_FREQUENCIES).map(([k, v]) => [k, v.label]), u.rentFrequency)}</select>` })}
            ${field({ name: 'status', label: 'Availability', hint: occupied ? `Let to ${unit.tenantName || 'a tenant'}. Occupancy changes through the lease.` : '', control: html`
              <select class="input" name="status" ${occupied ? 'disabled' : ''}>
                ${occupied ? html`<option selected>Occupied</option>` : options(SETTABLE_UNIT_STATUSES.map((s) => [s, STATUS_LABELS[s]]), u.status)}
              </select>` })}
          </div>
          <p class="meta" data-rent-note aria-live="polite"></p>`)}

        ${section('Photos', html`<div data-photos></div>`, { lede: 'The first photo is the cover.' })}
        ${demoNotice()}
      </form>`,
    footer: html`
      <button class="btn btn--ghost" type="button" data-modal-close>Cancel</button>
      <button class="btn btn--primary" type="submit" form="unit-form" data-submit>${editing ? 'Save unit' : 'Add unit'}</button>`,
  });

  const form = $('#unit-form', dialog.element);
  const submit = $('[data-submit]', dialog.element);
  const photos = mountImagePicker($('[data-photos]', form), {
    library: PHOTO_LIBRARY.unit, value: u.images, multiple: true, max: 6, label: 'Unit photos', resize: { maxWidth: 1000, maxHeight: 750, quality: 0.7 },
  });

  const syncFloors = () => {
    const bId = form.elements.buildingId.value;
    const wrap = form.querySelector('[data-field="floorId"]');
    wrap.hidden = !bId;
    if (bId) {
      const current = form.elements.floorId.value;
      form.elements.floorId.innerHTML = String(html`${floorOptions(bId, current)}`);
      if (!floorsOf(bId).length) form.elements.floorId.innerHTML = String(html`<option value="">No floors yet</option>`);
    }
  };
  form.elements.buildingId.addEventListener('change', syncFloors);
  syncFloors();

  const rentNote = () => {
    const amount = Number(form.elements.rent.value) || 0;
    const freq = RENT_FREQUENCIES[form.elements.rentFrequency.value];
    $('[data-rent-note]', form).textContent = amount && freq.months > 1 ? `Equivalent to ${money(amount / freq.months)} per month, charged ${freq.label.toLowerCase()}.` : '';
  };
  form.addEventListener('input', rentNote);
  form.addEventListener('change', rentNote);
  rentNote();

  const validate = bindValidation(form, {
    label: rules.required('Room / unit number'),
    floorId: (v, f) => (f.elements.buildingId.value && !v ? 'Choose a floor, or add one to this building first.' : ''),
    bedrooms: rules.number('Bedrooms', { min: 0, max: 20, integer: true }),
    bathrooms: rules.number('Bathrooms', { min: 0, max: 20, integer: true }),
    sizeSqm: rules.number('Size', { min: 1, max: 100000 }),
    rent: rules.number('Rent', { min: 0, max: 10_000_000, optional: false }),
  });

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (photos.isBusy()) return;
    if (!validate()) return;
    const data = { ...readForm(form, ['amenities']), images: photos.getValue() };
    if (!form.elements.buildingId.value) Object.assign(data, { buildingId: '', floorId: '' });
    save(form, submit, () => (editing ? repo.updateUnit(unit.id, data) : repo.createUnit(property.id, data)), {
      dialog, onSaved,
      success: (saved) => ({ title: editing ? `Unit ${saved.label} updated` : `Unit ${saved.label} added`, text: `${property.name} · ${saved.placement}` }),
    });
  });
}

/* ---------------------------------------------------------------------- */
/* Document record                                                         */
/* ---------------------------------------------------------------------- */

export function openDocumentForm({ property, onSaved }) {
  const dialog = openModal({
    title: 'Record a document',
    subtitle: property.name,
    body: html`
      <form class="form" id="document-form" novalidate>
        ${formErrorBanner()}
        <label class="btn btn--secondary btn--sm" style="align-self:flex-start">
          ${icon('file', 15)} Pick a file to fill in its details
          <input class="sr-only" type="file" data-doc-file>
        </label>
        <div class="form-grid">
          ${field({ name: 'name', label: 'Document name', full: true, control: html`<input class="input" name="name" maxlength="120" autocomplete="off" placeholder="e.g. Fire certificate 2026" autofocus>` })}
          ${field({ name: 'category', label: 'Category', control: html`<select class="input" name="category">${options(DOCUMENT_CATEGORIES.map((c) => [c, c]), 'Compliance')}</select>` })}
          ${field({ name: 'fileType', label: 'File type', optional: true, control: html`<input class="input input--caps" name="fileType" maxlength="6" placeholder="PDF" data-caps>` })}
        </div>
        <input type="hidden" name="sizeKb" value="1">
        <div class="notice notice--warning">${icon('info', 16)}<span>Only the document’s details are recorded. The file itself is not stored until secure storage (Supabase Storage) arrives in a later phase.</span></div>
      </form>`,
    footer: html`
      <button class="btn btn--ghost" type="button" data-modal-close>Cancel</button>
      <button class="btn btn--primary" type="submit" form="document-form" data-submit>Record document</button>`,
  });
  const form = $('#document-form', dialog.element);
  const submit = $('[data-submit]', dialog.element);
  form.querySelector('[data-doc-file]').addEventListener('change', (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    form.elements.name.value = file.name.replace(/\.[^.]+$/, '');
    form.elements.fileType.value = file.name.includes('.') ? file.name.split('.').pop().toUpperCase().slice(0, 6) : '';
    form.elements.sizeKb.value = String(Math.max(1, Math.round(file.size / 1024)));
  });
  const validate = bindValidation(form, { name: rules.required('Document name') });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!validate()) return;
    save(form, submit, () => repo.addDocumentRecord(property.id, readForm(form)), {
      dialog, onSaved, success: (d) => ({ title: 'Document recorded', text: `${d.name} · details only` }),
    });
  });
}

/* ---------------------------------------------------------------------- */
/* Archive / restore                                                       */
/* ---------------------------------------------------------------------- */

const ARCHIVE = {
  property: { noun: 'property', run: repo.archiveProperty, restore: repo.restoreProperty },
  building: { noun: 'building', run: repo.archiveBuilding, restore: repo.restoreBuilding },
  floor: { noun: 'floor', run: repo.archiveFloor, restore: repo.restoreFloor },
  unit: { noun: 'unit', run: repo.archiveUnit, restore: repo.restoreUnit },
};

/**
 * Check, explain, confirm, archive. Returns true if archived.
 * name: display name for the record.
 */
export async function archiveWithConfirm(kind, id, name, { onDone } = {}) {
  const spec = ARCHIVE[kind];
  const check = await repo.canArchive(kind, id);
  if (!check.allowed) {
    openModal({
      title: `${name} can’t be archived yet`,
      body: html`<div class="notice notice--warning">${icon('info', 16)}<span>${check.reason}</span></div>`,
      footer: html`<button class="btn btn--primary" type="button" data-modal-close>OK</button>`,
    });
    return false;
  }
  const cascade = {
    property: 'It disappears from the portfolio, dashboards and search. Its records are kept and you can restore it at any time.',
    building: `Its floors${check.units ? ` and ${check.units} vacant ${check.units === 1 ? 'unit' : 'units'}` : ''} are archived with it. Restoring the building brings them back.`,
    floor: `${check.units ? `Its ${check.units} vacant ${check.units === 1 ? 'unit is' : 'units are'} archived with it. ` : ''}Restoring the floor brings ${check.units ? 'them' : 'it'} back.`,
    unit: 'It no longer appears in availability, structure or reports. You can restore it from the property’s archive.',
  }[kind];
  const ok = await confirmDialog({ title: `Archive ${name}?`, text: cascade, confirmLabel: `Archive ${spec.noun}`, tone: 'danger' });
  if (!ok) return false;
  try {
    await spec.run(id);
    toast({ title: `${name} archived`, text: 'Find it under “Show archived” to restore it.', tone: 'success' });
    onDone?.();
    return true;
  } catch (error) {
    toast({ title: 'Not archived', text: error.message, tone: 'warning' });
    return false;
  }
}

export async function restoreArchived(kind, id, name, { onDone } = {}) {
  try {
    await ARCHIVE[kind].restore(id);
    toast({ title: `${name} restored`, tone: 'success' });
    onDone?.();
    return true;
  } catch (error) {
    toast({ title: 'Not restored', text: error.message, tone: 'warning', duration: 6000 });
    return false;
  }
}

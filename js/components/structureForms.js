/**
 * Dialogs for the physical structure of a property:
 * buildings, floors, rooms/units and document records, plus a shared
 * archive / restore flow with confirmation.
 */

import { html, $ } from '../utils/dom.js';
import { money, currency, pluralize } from '../utils/format.js';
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
import { createFloorPlan, floorName } from './floorPlan.js';
import {
  field, group, section, options, checkboxGroup, readForm, bindValidation, applyServerError,
  formErrorBanner, setBusy, demoNotice, rules,
} from './formKit.js';
import * as repo from '../services/repository.js';
import { unitName } from '../utils/unitName.js';
import { parseHouseNumbers, houseLabel } from '../utils/houseNumbers.js';

const {
  UNIT_TYPES, RENT_FREQUENCIES, FURNISHING, UNIT_AMENITIES, SETTABLE_UNIT_STATUSES, DOCUMENT_CATEGORIES, PHOTO_LIBRARY, PROPERTY_TYPES, HOSTEL_GENDERS,
} = repo.catalog;

/** Hostels: who a room is for. '' follows the hostel's own setting. */
const genderControl = (property, value, name = 'gender') => html`
  <select class="input" name="${name}" ${repo.genderLocked() ? 'disabled title="Your access doesn’t include changing hostel gender"' : ''}>
    <option value="" ${value ? '' : 'selected'}>Same as the hostel (${HOSTEL_GENDERS[property.gender]?.label || 'Mixed'})</option>
    ${Object.entries(HOSTEL_GENDERS).map(([k, v]) => html`<option value="${k}" ${k === value ? 'selected' : ''}>${v.label}</option>`)}
  </select>`;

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

/** Unit categories that are rooms, and so can be let by the bed. */
const ROOM_TYPES = ['room', 'selfContained', 'chamberHall'];

export async function openBuildingForm({ property, building = null, onSaved }) {
  const editing = Boolean(building);
  // Editing reads the building back as a plan: its floors and the rooms of each kind on them.
  const current = editing ? await repo.getBuildingPlan(building.id) : null;
  const columns = editing ? current.columns : (property.variants || []).filter((v) => !v.archived).map((v) => ({ key: v.id, label: v.name, beds: v.bedSpaces || 0 }));
  const existing = current?.floors || [];
  const topLevel = existing.length ? existing.at(-1).level : -1;
  const otherRooms = existing.reduce((n, f) => n + f.other, 0);
  const dialog = openModal({
    title: editing ? `Edit ${building.name}` : 'Add a building',
    subtitle: `${property.name}${editing ? '' : ' · You can add floors now or later.'}`,
    size: columns.length ? 'wide' : undefined,
    body: html`
      <form class="form" id="building-form" novalidate>
        ${formErrorBanner()}
        <div class="form-grid">
          ${field({ name: 'name', label: 'Building name', control: html`<input class="input" name="name" value="${building?.name || ''}" placeholder="e.g. Block C" autocomplete="off" autofocus>` })}
          ${field({ name: 'code', label: 'Code', optional: true, hint: 'Prefixes unit numbers, e.g. C-101.', control: html`<input class="input input--caps" name="code" value="${building?.code || ''}" maxlength="4" placeholder="Auto" autocomplete="off" data-caps>` })}
          ${field({
    name: 'floors', label: editing ? 'Floors' : 'Floors to create', optional: !editing,
    hint: editing ? 'Raise it to add floors above the top one; lower it to take the top floors away (only empty ones).'
      : columns.length ? 'From the ground up. Say below what is on each floor.' : 'Empty floors from the ground up. Add units to them afterwards.',
    control: html`<input class="input num" name="floors" type="number" min="0" max="40" value="${editing ? existing.length : 1}" inputmode="numeric">`,
  })}
          ${field({ name: 'description', label: 'Notes', full: true, optional: true, control: html`<textarea class="input" name="description" maxlength="400" placeholder="Access, lift, meter room…">${building?.description || ''}</textarea>` })}
        </div>
        ${columns.length ? html`<div class="floor-plan field" data-field="floorPlan"><div data-floor-plan></div><p class="field__error" role="alert"></p></div>` : ''}
        ${editing && columns.length ? html`<p class="meta" data-plan-summary aria-live="polite"></p>` : ''}
        ${editing && otherRooms ? html`<p class="meta">${otherRooms} ${otherRooms === 1 ? 'room isn’t' : 'rooms aren’t'} made from a variant, so ${otherRooms === 1 ? 'it isn’t' : 'they aren’t'} counted above and stay as ${otherRooms === 1 ? 'it is' : 'they are'}. Edit or delete ${otherRooms === 1 ? 'it' : 'them'} from the room’s page.</p>` : ''}
        ${editing && columns.length ? html`<p class="meta">Lowering a number takes away empty rooms of that kind, newest first: never a room that has been let or has any history. Delete those from the room’s page if you mean to.</p>` : ''}
        ${!columns.length ? html`<p class="meta">To fill the floors with rooms by kind, add the kinds first (Variants), or add rooms to each floor afterwards.</p>` : ''}
        ${demoNotice()}
      </form>`,
    footer: html`
      <button class="btn btn--ghost" type="button" data-modal-close>Cancel</button>
      <button class="btn btn--primary" type="submit" form="building-form" data-submit>${editing ? 'Save building' : 'Add building'}</button>`,
  });
  const form = $('#building-form', dialog.element);
  const submit = $('[data-submit]', dialog.element);
  const planHost = $('[data-floor-plan]', form);
  const summaryEl = $('[data-plan-summary]', form);
  const beds = (key) => Math.max(1, Number(columns.find((c) => c.key === key)?.beds) || 1);

  // What saving would do, and whether it can: shown as the plan changes.
  const describe = () => {
    if (!editing) return { ok: true };
    const target = Math.max(0, Math.floor(Number(form.elements.floors.value) || 0));
    const rows = plan ? plan.values() : [];
    let addRooms = 0; let addBeds = 0; let takeRooms = 0; const problems = [];
    for (let i = 0; i < Math.max(target, existing.length); i += 1) {
      const f = existing[i];
      const name = f ? f.name : floorName(topLevel + 1 + (i - existing.length), Math.max(target, 2));
      if (i >= target) {
        const total = columns.reduce((n, c) => n + f.counts[c.key], 0);
        const blank = columns.reduce((n, c) => n + f.removable[c.key], 0);
        if (blank < total || f.other) problems.push(`${name} has rooms with tenants or history, so it can’t be taken away.`);
        takeRooms += total;
        continue;
      }
      for (const c of columns) {
        const now = f ? f.counts[c.key] : 0;
        const want = Number(rows[i]?.[c.key]) || 0;
        if (want > now) { addRooms += want - now; addBeds += (want - now) * beds(c.key); }
        if (want < now) {
          takeRooms += now - want;
          if (now - want > f.removable[c.key]) problems.push(`${name}: only ${f.removable[c.key]} of the ${now} “${c.label}” rooms are empty enough to take away.`);
        }
      }
    }
    const newFloors = Math.max(0, target - existing.length);
    const dropFloors = Math.max(0, existing.length - target);
    const parts = [
      newFloors ? `adds ${newFloors} ${newFloors === 1 ? 'floor' : 'floors'}` : '',
      addRooms ? `adds ${addRooms} ${addRooms === 1 ? 'room' : 'rooms'}${addBeds > addRooms ? ` (${addBeds} beds)` : ''}` : '',
      dropFloors ? `takes away the top ${dropFloors === 1 ? 'floor' : `${dropFloors} floors`}` : '',
      takeRooms ? `takes away ${takeRooms} ${takeRooms === 1 ? 'room' : 'rooms'}` : '',
    ].filter(Boolean);
    return { ok: !problems.length, text: parts.length ? `Saving ${parts.join(', ')}.` : 'No change to the floors or rooms.', problems };
  };
  const showSummary = () => {
    if (!summaryEl) return;
    const d = describe();
    summaryEl.innerHTML = String(html`${d.text}${d.problems.map((p) => html`<span class="text-danger" style="display:block">${p}</span>`)}`);
  };

  const plan = planHost ? createFloorPlan(planHost, { onChange: showSummary }) : null;
  const syncPlan = () => plan?.set({
    floors: Number(form.elements.floors.value) || 0,
    columns,
    defaults: (floors, cols) => Array.from({ length: floors }, (_x, i) => Object.fromEntries(cols.map((c) => [c.key, existing[i]?.counts[c.key] ?? 0]))),
    ...(editing ? {
      rowName: (i) => existing[i]?.name || floorName(topLevel + 1 + (i - existing.length), Math.max(Number(form.elements.floors.value) || 0, 2)),
      rowNote: (i) => (!existing[i] ? 'new floor' : existing[i].other ? `+ ${existing[i].other} other ${existing[i].other === 1 ? 'room' : 'rooms'}` : ''),
    } : {}),
  });
  if (plan) { syncPlan(); form.elements.floors.addEventListener('input', syncPlan); }
  if (editing && !plan) form.elements.floors.addEventListener('input', showSummary);
  const validate = bindValidation(form, {
    name: rules.minLength(2, 'Enter a building name.'),
    code: (v) => (!v || /^[A-Za-z0-9]{1,4}$/.test(v) ? '' : 'Use 1–4 letters or numbers.'),
    floors: rules.number('Floors', { min: 0, max: 40, integer: true, optional: !editing }),
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!validate()) return;
    const data = readForm(form);
    if (plan) data.floorPlan = plan.values();
    save(form, submit, () => (editing ? repo.updateBuilding(building.id, data) : repo.createBuilding(property.id, data)), {
      dialog, onSaved,
      success: (b) => {
        if (!editing) return { title: `${b.name} added`, text: b.unitsCreated ? `${property.name} · ${b.unitsCreated} vacant ${b.unitsCreated === 1 ? 'room or unit' : 'rooms and units'} ready to let.` : property.name };
        const bits = [
          b.floorsAdded ? `${b.floorsAdded} ${b.floorsAdded === 1 ? 'floor' : 'floors'} added` : '',
          b.floorsRemoved ? `${b.floorsRemoved} ${b.floorsRemoved === 1 ? 'floor' : 'floors'} taken away` : '',
          b.unitsCreated ? `${b.unitsCreated} vacant ${b.unitsCreated === 1 ? 'room or bed' : 'rooms and beds'} added` : '',
          b.roomsRemoved ? `${b.roomsRemoved} empty ${b.roomsRemoved === 1 ? 'room' : 'rooms'} taken away` : '',
        ].filter(Boolean);
        return { title: `${b.name} updated`, text: bits.length ? bits.join(' · ') : property.name };
      },
    });
  });
}

/* ---------------------------------------------------------------------- */
/* Floor                                                                   */
/* ---------------------------------------------------------------------- */

/** Let an existing room by the bed (room R-07 → beds R-07-A, R-07-B …). */
export function openSplitBedsForm({ unit, onSaved }) {
  const letters = 'ABCDEFGHJKLMNPQRSTUV';
  const dialog = openModal({
    title: `Let room ${unit.label} by the bed`,
    subtitle: 'Each bed gets its own tenant, lease and rent.',
    body: html`
      <form class="form" id="split-beds-form" novalidate>
        ${formErrorBanner()}
        <div class="form-grid">
          ${field({ name: 'beds', label: 'Beds in this room', hint: '2 to 20.', control: html`<input class="input num" name="beds" type="number" min="2" max="20" value="4" inputmode="numeric" autofocus>` })}
        </div>
        <p class="meta" data-split-summary aria-live="polite"></p>
        ${unit.tenantName ? html`<div class="notice">${icon('info', 16)}<span>${unit.tenantName} keeps their lease, rent and payments, on bed ${unit.label}-A. The other beds start vacant.</span></div>` : ''}
        ${demoNotice()}
      </form>`,
    footer: html`
      <button class="btn btn--ghost" type="button" data-modal-close>Cancel</button>
      <button class="btn btn--primary" type="submit" form="split-beds-form" data-submit>Split into beds</button>`,
  });
  const form = $('#split-beds-form', dialog.element);
  const submit = $('[data-submit]', dialog.element);
  const summary = () => {
    const n = Math.floor(Number(form.elements.beds.value) || 0);
    const rentNote = pricesLocked() ? ' New beds take the rent of the room’s variant; the CEO can change it.' : ` Each new bed starts at this room’s rent (${money(unit.rent || 0)}) as the rent per bed; change any bed afterwards.`;
    $('[data-split-summary]', form).textContent = n >= 2 && n <= 20 ? `Room ${unit.label} becomes ${n} beds: ${unit.label}-A to ${unit.label}-${letters[n - 1]}.${rentNote}` : '';
  };
  summary();
  form.addEventListener('input', summary);
  const validate = bindValidation(form, { beds: rules.number('Beds', { min: 2, max: 20, integer: true, optional: false }) });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!validate()) return;
    save(form, submit, () => repo.splitIntoBeds(unit.id, readForm(form)), {
      dialog, onSaved,
      success: (r) => ({ title: `Room ${r.room} is now let by the bed`, text: `${r.bedsCreated + 1} beds, each with its own lease.` }),
    });
  });
}

/**
 * Put separate units together as the beds of one room (e.g. four rooms an older
 * import made for four people sharing Z-01). Tenants, leases and payments stay.
 */
export async function openCombineRoomForm({ unit, onSaved }) {
  const letters = 'ABCDEFGHJKLMNPQRSTUV';
  const { room, units } = await repo.roomCandidates(unit.id);
  const others = units.filter((u) => u.id !== unit.id);
  const row = (u) => html`
    <label class="combine-row">
      <input type="checkbox" name="unitIds" value="${u.id}" ${u.suggested ? 'checked' : ''}>
      <span class="combine-row__label">${u.label}</span>
      <span class="meta">${u.tenantName || (u.status === 'vacant' ? 'Vacant' : u.status)} · ${u.placement}</span>
    </label>`;
  const dialog = openModal({
    title: `Combine into one room`,
    subtitle: 'The units you tick become beds of one room. Everyone keeps their lease, rent and payments.',
    body: html`
      <form class="form" id="combine-room-form" novalidate>
        ${formErrorBanner()}
        <div class="form-grid">
          ${field({ name: 'room', label: 'Room name', hint: 'Each bed adds “-A”, “-B” …', control: html`<input class="input" name="room" maxlength="21" value="${room}" autocomplete="off" autofocus>` })}
        </div>
        <p class="field__label">Put these in the room with ${unit.label}</p>
        ${others.length ? html`<div class="combine-list">${others.map(row)}</div>`
          : html`<p class="meta">There are no other separate units in this property to combine.</p>`}
        <p class="meta" data-combine-summary aria-live="polite"></p>
        ${demoNotice()}
      </form>`,
    footer: html`
      <button class="btn btn--ghost" type="button" data-modal-close>Cancel</button>
      <button class="btn btn--primary" type="submit" form="combine-room-form" data-submit>Combine</button>`,
  });
  const form = $('#combine-room-form', dialog.element);
  const submit = $('[data-submit]', dialog.element);
  const picked = () => [...form.querySelectorAll('input[name="unitIds"]:checked')].map((i) => i.value);
  const summary = () => {
    const n = picked().length + 1;
    const name = form.elements.room.value.trim().replace(/\s+/g, ' ');
    $('[data-combine-summary]', form).textContent = n < 2 ? 'Tick at least one unit to put in this room.'
      : n > letters.length ? `A room can hold up to ${letters.length} beds.`
        : `Room ${name || '…'} with ${n} beds: ${name}-A to ${name}-${letters[n - 1]}. Units on other floors move to ${unit.label}’s floor.`;
    submit.disabled = n < 2 || n > letters.length;
  };
  summary();
  form.addEventListener('input', summary);
  form.addEventListener('change', summary);
  const validate = bindValidation(form, { room: rules.required('Room name') });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!validate()) return;
    save(form, submit, () => repo.combineIntoRoom(unit.id, { room: form.elements.room.value, unitIds: picked() }), {
      dialog, onSaved,
      success: (r) => ({ title: `Room ${r.room} now has ${r.beds} beds`, text: 'Tenants, leases and payments moved with their beds.' }),
    });
  });
}

/** Copy a floor's rooms to new floors above the building's top floor. */
export function openCopyFloorForm({ property, floor, onSaved }) {
  const units = floor.units || [];
  const rooms = new Map();
  for (const u of units) {
    const key = u.room || u.label;
    const r = rooms.get(key) || { kind: u.variantName || u.typeLabel, beds: 0 };
    if (u.room) r.beds += 1;
    rooms.set(key, r);
  }
  const kinds = new Map();
  for (const r of rooms.values()) {
    const name = r.beds > 1 ? `${r.kind} (${r.beds} beds)` : r.kind;
    kinds.set(name, (kinds.get(name) || 0) + 1);
  }
  const mix = [...kinds].map(([name, n]) => `${n} × ${name}`).join(', ');
  const top = Math.max(...floor.building.floors.map((f) => f.level));
  const topName = floor.building.floors.find((f) => f.level === top)?.name || 'the top floor';
  if (!units.length) {
    toast({ tone: 'info', title: `${floor.name} is empty`, text: 'Add rooms or units to it first, then copy it.' });
    return;
  }
  const dialog = openModal({
    title: `Copy ${floor.name}`,
    subtitle: `${floor.building.name} · ${property.name}`,
    body: html`
      <form class="form" id="copy-floor-form" novalidate>
        ${formErrorBanner()}
        <p class="muted">Each new floor gets the same rooms as ${floor.name}: ${mix}. They are numbered for their own floor and start vacant.${pricesLocked() ? ' Rent comes from each room’s variant (the CEO sets prices).' : ''}</p>
        <div class="form-grid">
          ${field({ name: 'copies', label: 'How many new floors', hint: `Added above ${topName}.`, control: html`<input class="input num" name="copies" type="number" min="1" max="40" value="1" inputmode="numeric" autofocus>` })}
        </div>
        <p class="meta" data-copy-summary aria-live="polite"></p>
        ${demoNotice()}
      </form>`,
    footer: html`
      <button class="btn btn--ghost" type="button" data-modal-close>Cancel</button>
      <button class="btn btn--primary" type="submit" form="copy-floor-form" data-submit>Create floors</button>`,
  });
  const form = $('#copy-floor-form', dialog.element);
  const submit = $('[data-submit]', dialog.element);
  const summary = () => {
    const n = Math.max(0, Math.floor(Number(form.elements.copies.value) || 0));
    $('[data-copy-summary]', form).textContent = n ? `Creates ${n} ${n === 1 ? 'floor' : 'floors'} with ${n * units.length} vacant ${n * units.length === 1 ? 'room or bed' : 'rooms and beds'} in all.` : '';
  };
  summary();
  form.addEventListener('input', summary);
  const validate = bindValidation(form, { copies: rules.number('Floors', { min: 1, max: 40, integer: true, optional: false }) });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!validate()) return;
    const data = readForm(form);
    save(form, submit, () => repo.copyFloor(floor.id, data), {
      dialog, onSaved,
      success: (r) => ({ title: `${r.floorsCreated} ${r.floorsCreated === 1 ? 'floor' : 'floors'} added`, text: `${r.unitsCreated} vacant ${r.unitsCreated === 1 ? 'room or bed' : 'rooms and beds'} ready to let in ${floor.building.name}.` }),
    });
  });
}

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
  const variants = editing ? [] : await repo.listVariants(property.id);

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
          <div class="form-grid">
            ${field({ name: 'units', label: 'Add units now', optional: true, control: html`<input class="input num" name="units" type="number" min="0" max="60" value="0" inputmode="numeric">` })}
            ${field({ name: 'variantId', label: 'Variant', hint: variants.length ? 'Units copy its specification and price.' : 'Add variants in the Variants tab to reuse unit types.', control: html`
              <select class="input" name="variantId">
                <option value="">None — set category and rent</option>
                ${variants.map((v) => html`<option value="${v.id}" ${v.id === variants[0]?.id ? 'selected' : ''}>${v.name} · ${variantPrice(v)}</option>`)}
              </select>` })}
          </div>
          <div class="form-grid form-grid--3" data-custom-units>
            ${field({ name: 'unitType', label: 'Category', control: html`<select class="input" name="unitType">${options(Object.entries(UNIT_TYPES).map(([k, v]) => [k, v.label]), defaultUnit)}</select>` })}
            ${field({ name: 'bedSpaces', label: 'Beds per room', optional: !PROPERTY_TYPES[property.type]?.byBed, hint: 'Each bed is let on its own lease; the rent is per bed. Blank lets rooms whole.', control: html`<input class="input num" name="bedSpaces" type="number" min="1" max="20" value="${PROPERTY_TYPES[property.type]?.byBed ? 4 : ''}" inputmode="numeric" placeholder="–">` })}
            ${field({ name: 'rent', label: `Rent (${currency().symbol})`, control: html`<input class="input num" name="rent" type="number" min="0" step="50" value="0" inputmode="decimal">` })}
            ${field({ name: 'rentFrequency', label: 'Charged', control: html`<select class="input" name="rentFrequency">${options(Object.entries(RENT_FREQUENCIES).map(([k, v]) => [k, v.label]), PROPERTY_TYPES[property.type]?.defaultRentFrequency || 'monthly')}</select>` })}
          </div>
          ${PROPERTY_TYPES[property.type]?.byBed ? html`<div class="form-grid">${field({ name: 'gender', label: 'Rooms for', hint: 'Pink: girls, blue: boys, grey: mixed. Each room can be changed later.', control: genderControl(property, '') })}</div>` : ''}
          <p class="meta" data-label-preview aria-live="polite"></p>
          <p class="meta" data-floor-total aria-live="polite"></p>`, { lede: 'Optional. Units are named by continuing the pattern of this building’s units, or from the building code and level, e.g. B-201.' })}
        ${demoNotice()}
      </form>`,
    footer: html`
      <button class="btn btn--ghost" type="button" data-modal-close>Cancel</button>
      <button class="btn btn--primary" type="submit" form="floor-form" data-submit>${editing ? 'Save floor' : 'Add floor'}</button>`,
  });
  const form = $('#floor-form', dialog.element);
  const submit = $('[data-submit]', dialog.element);
  if (!editing) {
    form.elements.buildingId.addEventListener('change', () => { form.elements.level.value = nextLevel(form.elements.buildingId.value); });
    const syncVariant = () => { $('[data-custom-units]', form).hidden = Boolean(form.elements.variantId.value); };
    const syncFloorBeds = () => { $('[data-field="bedSpaces"]', form).style.display = ROOM_TYPES.includes(form.elements.unitType.value) ? '' : 'none'; };
    form.elements.unitType.addEventListener('change', syncFloorBeds);
    syncFloorBeds();
    // Rooms let by the bed: rent per bed × beds is what each room brings in.
    const floorTotal = () => {
      const rooms = Math.floor(Number(form.elements.units.value) || 0);
      const beds = ROOM_TYPES.includes(form.elements.unitType.value) && !form.elements.variantId.value ? Math.floor(Number(form.elements.bedSpaces.value) || 0) : 0;
      const rent = Number(form.elements.rent.value) || 0;
      const per = repo.catalog.perPeriod(RENT_FREQUENCIES[form.elements.rentFrequency.value]?.per || 'month');
      const label = $('[data-field="rent"] .field__label', form);
      if (label) label.textContent = `${beds > 1 ? 'Rent per bed' : 'Rent'} (${currency().symbol})`;
      $('[data-floor-total]', form).textContent = rooms && beds > 1 && rent
        ? `Each room: ${beds} beds × ${money(rent, { whole: true })} = ${money(rent * beds, { whole: true })} ${per}. The floor: ${rooms * beds} beds, ${money(rent * beds * rooms, { whole: true })} ${per}.`
        : '';
    };
    form.addEventListener('input', floorTotal);
    form.addEventListener('change', floorTotal);
    floorTotal();
    form.elements.variantId.addEventListener('change', syncVariant);
    syncVariant();
    bindLabelPreview(form, property, () => ({
      count: Number(form.elements.units.value), buildingId: form.elements.buildingId.value, level: form.elements.level.value,
      variantId: form.elements.variantId.value, unitType: form.elements.unitType.value,
    }));
  }

  const validate = bindValidation(form, {
    level: rules.number('Level', { min: -5, max: 99, integer: true, optional: false }),
    ...(editing ? {} : { units: rules.number('Units', { min: 0, max: 60, integer: true }), rent: rules.number('Rent', { min: 0 }), bedSpaces: rules.number('Beds per room', { min: 1, max: 20, integer: true }) }),
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!validate()) return;
    const data = readForm(form);
    if (!editing && !ROOM_TYPES.includes(data.unitType)) data.bedSpaces = '';
    save(form, submit, () => (editing ? repo.updateFloor(floor.id, data) : repo.createFloor(data)), {
      dialog, onSaved,
      success: (f) => ({ title: editing ? 'Floor updated' : `${f.name} added`, text: f.unitsCreated ? `${f.unitsCreated} vacant ${f.unitsCreated === 1 ? 'unit' : 'units'}${Number(data.bedSpaces) > 1 ? ' (beds)' : ''} created.` : property.name }),
    });
  });
}

/* ---------------------------------------------------------------------- */
/* Estates: phases or streets, houses and their owners                     */
/* ---------------------------------------------------------------------- */

/** Who owns the house: the estate's owner, or someone else with their own fee. */
const ownerSection = (property, u = {}) => section('Owner', html`
  <div class="form-grid">
    ${field({ name: 'houseOwner', label: 'Belongs to', full: true, control: html`<select class="input" name="houseOwner">${options([['estate', `The estate’s owner${property.owner ? ` (${property.owner})` : ''}`], ['own', 'Someone else']], u.owner ? 'own' : 'estate')}</select>` })}
    ${field({ name: 'owner', label: 'Owner’s name', control: html`<input class="input" name="owner" value="${u.owner || ''}" maxlength="120" autocomplete="off">` })}
    ${field({ name: 'ownerPhone', label: 'Owner phone', optional: true, control: html`<input class="input" name="ownerPhone" type="tel" value="${u.ownerPhone || ''}" autocomplete="off" placeholder="024 000 0000">` })}
    ${field({ name: 'ownerEmail', label: 'Owner email', optional: true, control: html`<input class="input" name="ownerEmail" type="email" value="${u.ownerEmail || ''}" autocomplete="off" placeholder="name@example.com">` })}
    ${field({ name: 'managementFeePct', label: 'Management fee (% of rent)', optional: true, control: html`<input class="input num" name="managementFeePct" type="number" min="0" max="50" step="0.5" value="${u.managementFeePct ?? ''}" inputmode="decimal">` })}
  </div>`);
const ownHouse = (f) => f.elements.houseOwner.value === 'own';
const ownerRules = {
  owner: (v, f) => (ownHouse(f) && !v.trim() ? 'Enter the owner’s name.' : ''),
  ownerPhone: (v, f) => (ownHouse(f) ? rules.phone(v, f) : ''),
  ownerEmail: (v, f) => (ownHouse(f) ? rules.email(v, f) : ''),
  managementFeePct: (v, f) => (ownHouse(f) ? rules.number('Management fee', { min: 0, max: 50 })(v, f) : ''),
};
function bindOwner(form) {
  const sync = () => { for (const n of Object.keys(ownerRules)) $(`[data-field="${n}"]`, form).hidden = !ownHouse(form); };
  form.elements.houseOwner.addEventListener('change', sync);
  sync();
}

/** "Phase or street": none, an existing one, or a new one typed in. */
const phaseFields = (buildings, selected = '') => html`
  ${field({ name: 'phaseId', label: 'Phase or street', control: html`<select class="input" name="phaseId">${options([['', 'None'], ...buildings.map((b) => [b.id, b.name]), ['new', 'Add a new one…']], selected)}</select>` })}
  ${field({ name: 'phase', label: 'New phase or street', control: html`<input class="input" name="phase" maxlength="60" autocomplete="off" placeholder="e.g. Phase 2">` })}`;
function bindPhase(form) {
  const sync = () => { $('[data-field="phase"]', form).hidden = form.elements.phaseId.value !== 'new'; };
  form.addEventListener('change', sync);
  sync();
}
const phaseRule = { phase: (v, f) => (f.elements.phaseId.value === 'new' && !v.trim() ? 'Enter the phase or street.' : '') };

/** Add one or many houses to an estate. preset: { phaseId: '' | 'new' | id } */
export async function openHousesForm({ property, preset = {}, onSaved }) {
  const [buildings, variants] = await Promise.all([repo.listBuildingsForProperty(property.id), repo.listVariants(property.id)]);
  const first = variants[0];
  const dialog = openModal({
    title: 'Add houses',
    subtitle: property.name,
    size: 'wide',
    className: 'modal--form',
    body: html`
      <form class="form" id="houses-form" novalidate>
        ${formErrorBanner()}
        ${section('Houses', html`
          <div class="form-grid">
            ${phaseFields(buildings, preset.phaseId || '')}
            ${field({ name: 'numbers', label: 'House numbers', full: true, hint: 'One or many, e.g. 24 or 1-40, 42, 24B.', control: html`<input class="input" name="numbers" autocomplete="off" placeholder="e.g. 1-40" autofocus>` })}
            ${variants.length ? field({ name: 'variantId', label: 'Kind of house', control: html`<select class="input" name="variantId">${options([...variants.map((v) => [v.id, v.name]), ['', 'Something else']], first.id)}</select>` }) : ''}
            ${field({ name: 'bedrooms', label: 'Bedrooms', optional: true, control: html`<input class="input num" name="bedrooms" type="number" min="0" max="20" value="${first?.bedrooms ?? ''}" inputmode="numeric">` })}
            ${field({ name: 'bathrooms', label: 'Bathrooms', optional: true, control: html`<input class="input num" name="bathrooms" type="number" min="0" max="20" step="0.5" value="${first?.bathrooms ?? ''}" inputmode="decimal">` })}
            ${field({ name: 'rent', label: `Rent for each house (${currency().symbol})`, optional: true, control: html`<input class="input num" name="rent" type="number" min="0" step="50" value="${first?.rent ?? ''}" inputmode="decimal">` })}
            ${field({ name: 'rentFrequency', label: 'Charged', control: html`<select class="input" name="rentFrequency">${options(Object.entries(RENT_FREQUENCIES).map(([k, v]) => [k, v.label]), first?.rentFrequency || 'monthly')}</select>` })}
          </div>
          <p class="meta" data-houses-note aria-live="polite"></p>`)}
        ${ownerSection(property)}
        ${demoNotice()}
      </form>`,
    footer: html`
      <button class="btn btn--ghost" type="button" data-modal-close>Cancel</button>
      <button class="btn btn--primary" type="submit" form="houses-form" data-submit>Add houses</button>`,
  });
  const form = $('#houses-form', dialog.element);
  const submit = $('[data-submit]', dialog.element);
  bindPhase(form);
  bindOwner(form);
  form.elements.variantId?.addEventListener('change', () => {
    const v = variants.find((x) => x.id === form.elements.variantId.value);
    if (!v) return;
    for (const k of ['bedrooms', 'bathrooms', 'rent', 'rentFrequency']) form.elements[k].value = v[k] ?? '';
  });
  form.addEventListener('input', () => {
    const { labels, problem } = parseHouseNumbers(form.elements.numbers.value);
    $('[data-houses-note]', form).textContent = problem || (labels.length > 1 ? `Adds ${labels.length} houses, ${labels[0]} to ${labels.at(-1)}.` : labels.length ? `Adds ${labels[0]}.` : '');
  });
  const validate = bindValidation(form, {
    ...phaseRule, ...ownerRules,
    numbers: (v, f) => (!v.trim() ? (f.elements.phaseId.value === 'new' ? '' : 'Enter the house numbers.') : parseHouseNumbers(v).problem),
    bedrooms: rules.number('Bedrooms', { min: 0, max: 20, integer: true }),
    bathrooms: halfRule('Bathrooms'),
    rent: rules.number('Rent', { min: 0, max: 10_000_000 }),
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!validate()) return;
    save(form, submit, () => repo.addHouses(property.id, readForm(form)), {
      dialog, onSaved,
      success: (r) => ({ title: r.created ? `${pluralize(r.created, 'house')} added` : `${r.phase} added`, text: r.created && r.phase ? `${property.name} · ${r.phase}` : property.name }),
    });
  });
}

/** Rename a phase or street. */
export function openPhaseForm({ property, building, onSaved }) {
  const dialog = openModal({
    title: `Rename ${building.name}`,
    subtitle: property.name,
    body: html`
      <form class="form" id="phase-form" novalidate>
        ${formErrorBanner()}
        ${field({ name: 'name', label: 'Phase or street', control: html`<input class="input" name="name" value="${building.name}" maxlength="60" autocomplete="off" autofocus>` })}
        ${demoNotice()}
      </form>`,
    footer: html`
      <button class="btn btn--ghost" type="button" data-modal-close>Cancel</button>
      <button class="btn btn--primary" type="submit" form="phase-form" data-submit>Save</button>`,
  });
  const form = $('#phase-form', dialog.element);
  const validate = bindValidation(form, { name: rules.minLength(2, 'Enter the phase or street.') });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!validate()) return;
    save(form, $('[data-submit]', dialog.element), () => repo.updateBuilding(building.id, { name: form.elements.name.value, code: building.code, description: building.description }), {
      dialog, onSaved, success: (b) => ({ title: 'Renamed', text: b.name }),
    });
  });
}

/** Turn a standalone house into a house of an estate, with everything attached to it. */
export async function openMoveHouseForm({ property, orgId, onSaved }) {
  const estates = (await repo.listProperties(orgId)).filter((p) => p.type === 'townhouses');
  if (!estates.length) {
    toast({ title: 'Add the estate first', text: 'Press Add property and choose Gated estate. You can leave its house numbers blank, then move this house in.', tone: 'info' });
    return;
  }
  const phases = new Map(await Promise.all(estates.map(async (e) => [e.id, await repo.listBuildingsForProperty(e.id)])));
  const dialog = openModal({
    title: `Move ${property.name} into an estate`,
    subtitle: 'Its tenant, lease, payments, repairs and owner stay with it.',
    body: html`
      <form class="form" id="move-house-form" novalidate>
        ${formErrorBanner()}
        <div class="form-grid">
          ${field({ name: 'estateId', label: 'Estate', full: true, control: html`<select class="input" name="estateId">${options(estates.map((e) => [e.id, `${e.name}${e.area ? `, ${e.area}` : ''}`]), estates[0].id)}</select>` })}
          ${phaseFields(phases.get(estates[0].id))}
          ${field({ name: 'number', label: 'House number', full: true, control: html`<input class="input" name="number" maxlength="24" autocomplete="off" placeholder="e.g. 24" autofocus>` })}
        </div>
        <p class="meta" data-move-note aria-live="polite"></p>
        <p class="meta">${property.name} is then archived as a separate property. Staff who only see some properties need the estate added to their access to keep seeing this house.</p>
        ${demoNotice()}
      </form>`,
    footer: html`
      <button class="btn btn--ghost" type="button" data-modal-close>Cancel</button>
      <button class="btn btn--primary" type="submit" form="move-house-form" data-submit>Move the house</button>`,
  });
  const form = $('#move-house-form', dialog.element);
  bindPhase(form);
  form.elements.estateId.addEventListener('change', () => {
    form.elements.phaseId.innerHTML = String(html`${options([['', 'None'], ...phases.get(form.elements.estateId.value).map((b) => [b.id, b.name]), ['new', 'Add a new one…']], '')}`);
  });
  const note = () => {
    const label = houseLabel(form.elements.number.value);
    $('[data-move-note]', form).textContent = label ? `It will be called ${label}, ${estates.find((e) => e.id === form.elements.estateId.value).name}.` : '';
  };
  form.addEventListener('input', note);
  form.addEventListener('change', note);
  const validate = bindValidation(form, { ...phaseRule, number: rules.required('House number') });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!validate()) return;
    save(form, $('[data-submit]', dialog.element), () => repo.moveIntoEstate(property.id, readForm(form)), {
      dialog, onSaved, success: (u) => ({ title: `${u.houseName} is now ${u.label}`, text: u.estateName }),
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
  const [buildings, variants] = await Promise.all([repo.listBuildingsForProperty(property.id), repo.listVariants(property.id)]);
  const presetVariant = variants.find((v) => v.id === preset.variantId) || null;
  const u = unit || {
    type: PROPERTY_TYPES[property.type]?.defaultUnit || 'room', rentFrequency: PROPERTY_TYPES[property.type]?.defaultRentFrequency || 'monthly', status: 'vacant', furnishing: 'unfurnished',
    amenities: [], images: [], buildingId: preset.buildingId || '', floorId: preset.floorId || '',
    ...(presetVariant ? {
      variantId: presetVariant.id, type: presetVariant.unitType, bedrooms: presetVariant.bedrooms, bathrooms: presetVariant.bathrooms,
      sizeSqm: presetVariant.sizeSqm, rent: presetVariant.rent ?? '', rentFrequency: presetVariant.rentFrequency,
      furnishing: presetVariant.furnishing, amenities: presetVariant.amenities, images: presetVariant.images, bedSpaces: presetVariant.bedSpaces,
    } : {}),
  };
  // An archived variant stays selectable for the units already linked to it.
  if (u.variantId && !variants.some((v) => v.id === u.variantId) && unit?.variantName) {
    variants.push({ id: u.variantId, name: `${unit.variantName} (archived)`, archived: true, rent: null });
  }
  const occupied = editing && (unit.status === 'occupied' || unit.leaseId);
  // Rooms can be let by the bed (a hostel always offers it, with 4 to start).
  // A unit that is already a bed can't be split again.
  const hostel = Boolean(PROPERTY_TYPES[property.type]?.byBed);
  const canSplit = !unit?.room;
  // An estate: houses by phase or street (a phase has one level, never shown).
  const estate = property.type === 'townhouses' && buildings.every((b) => b.floors.length <= 1);
  if (hostel && !editing && u.bedSpaces == null) u.bedSpaces = 4;
  const amenities = [...new Set([...UNIT_AMENITIES, ...(u.amenities || [])])];
  const floorsOf = (bId) => buildings.find((b) => b.id === bId)?.floors || [];
  const floorOptions = (bId, sel) => floorsOf(bId).map((f) => html`<option value="${f.id}" ${f.id === sel ? 'selected' : ''}>${f.name}</option>`);

  const dialog = openModal({
    title: estate ? (editing ? `Edit ${unitName(unit.label)}` : 'Add a house') : editing ? `Edit ${unit.room ? 'bed' : 'unit'} ${unit.label}` : hostel ? 'Add a room' : 'Add a room or unit',
    subtitle: property.name,
    size: 'wide',
    className: 'modal--form',
    body: html`
      <form class="form" id="unit-form" novalidate>
        ${formErrorBanner()}
        ${section('Identity & placement', html`
          <div class="form-grid">
            ${field({ name: 'variantId', label: 'Variant', full: true, optional: true, hint: variants.length ? 'Choosing a variant fills in its specification, price and photos. You can still change them for this unit.' : 'This property has no variants yet. Add them in the Variants tab to reuse unit types.', control: html`
              <select class="input" name="variantId" ${variants.length ? '' : 'disabled'}>
                <option value="">None — a one-off unit</option>
                ${variants.map((v) => html`<option value="${v.id}" ${v.id === u.variantId ? 'selected' : ''}>${v.name}${v.archived ? '' : ` · ${variantPrice(v)}`}</option>`)}
              </select>` })}
            ${field({ name: 'label', label: estate ? 'House number' : 'Room / unit number', hint: estate ? 'Unique within the estate, e.g. 24 or 24B.' : 'Unique within the property, e.g. B-104 or Room 7.', control: html`<input class="input" name="label" value="${u.label || ''}" maxlength="24" autocomplete="off" placeholder="${estate ? 'e.g. House 24' : 'e.g. B-104'}" autofocus>` })}
            ${field({ name: 'type', label: 'Category', control: html`<select class="input" name="type">${options(Object.entries(UNIT_TYPES).map(([k, v]) => [k, v.label]), u.type)}</select>` })}
            ${hostel ? field({ name: 'gender', label: 'Room for', hint: unit?.room ? `Applies to every bed in room ${unit.room}.` : 'Pink: girls, blue: boys, grey: mixed.', control: genderControl(property, u.gender || '') }) : ''}
            ${field({ name: 'buildingId', label: estate ? 'Phase or street' : 'Building', hint: buildings.length ? '' : estate ? 'This estate has no phases or streets yet. Add them from its Structure tab.' : 'This property has no buildings, so the unit sits directly under it.', control: html`
              <select class="input" name="buildingId" ${buildings.length ? '' : 'disabled'}>
                <option value="">${estate ? 'None' : 'None — directly under the property'}</option>
                ${buildings.filter((b) => !estate || b.floors.length).map((b) => html`<option value="${b.id}" ${b.id === u.buildingId ? 'selected' : ''}>${b.name}</option>`)}
              </select>` })}
            ${field({ name: 'floorId', label: 'Floor', control: html`<select class="input" name="floorId">${floorOptions(u.buildingId, u.floorId)}</select>` })}
          </div>`)}

        ${section('Specifications', html`
          <div class="form-grid form-grid--3">
            ${canSplit ? field({ name: 'bedSpaces', label: 'Beds in this room', optional: !hostel, hint: editing
    ? 'To let this room bed by bed: each bed gets its own tenant, lease and rent. Anyone renting the room now keeps their lease, on bed A.'
    : 'Each bed is let on its own: its own tenant, lease and rent. Leave blank to let the room whole.', control: html`<input class="input num" name="bedSpaces" type="number" min="1" max="20" value="${u.bedSpaces ?? ''}" inputmode="numeric" placeholder="–">` }) : ''}
            ${field({ name: 'bedrooms', label: 'Bedrooms', optional: true, control: html`<input class="input num" name="bedrooms" type="number" min="0" max="20" value="${u.bedrooms ?? ''}" inputmode="numeric">` })}
            ${field({ name: 'bathrooms', label: 'Bathrooms', optional: true, control: html`<input class="input num" name="bathrooms" type="number" min="0" max="20" step="0.5" value="${u.bathrooms ?? ''}" inputmode="decimal">` })}
            ${field({ name: 'sizeSqm', label: 'Size (m²)', optional: true, control: html`<input class="input num" name="sizeSqm" type="number" min="1" step="0.1" value="${u.sizeSqm ?? ''}" inputmode="decimal">` })}
          </div>
          ${unit?.room ? html`<p class="meta">Bed ${unit.bed} in room ${unit.room}, let on its own lease.</p>` : html`<p class="meta" data-beds-note aria-live="polite"></p>`}
          <div class="form-grid">
            ${field({ name: 'furnishing', label: 'Furnishing', control: html`<select class="input" name="furnishing">${options(Object.entries(FURNISHING), u.furnishing)}</select>` })}
          </div>
          ${group({ name: 'amenities', label: 'Amenities', optional: true, body: checkboxGroup('amenities', amenities, u.amenities) })}
          ${field({ name: 'description', label: 'Description', full: true, optional: true, control: html`<textarea class="input" name="description" maxlength="600" placeholder="Views, condition, what is included…">${u.description || ''}</textarea>` })}`)}

        ${section('Rent & availability', html`
          <div class="form-grid form-grid--3">
            ${field({ name: 'rent', label: `Rent amount (${currency().symbol})`, control: html`<input class="input num" name="rent" type="number" min="0" step="50" value="${u.rent ?? ''}" inputmode="decimal">` })}
            ${field({ name: 'rentFrequency', label: 'Charged', control: html`<select class="input" name="rentFrequency">${options(Object.entries(RENT_FREQUENCIES).map(([k, v]) => [k, v.label]), u.rentFrequency)}</select>` })}
            ${field({ name: 'status', label: 'Availability', hint: occupied ? `Let to ${unit.tenantName || 'a tenant'}. Occupancy changes through the lease.` : '', control: html`
              <select class="input" name="status" ${occupied ? 'disabled' : ''}>
                ${occupied ? html`<option selected>Occupied</option>` : options(SETTABLE_UNIT_STATUSES.map((s) => [s, STATUS_LABELS[s]]), u.status)}
              </select>` })}
          </div>
          <p class="meta" data-rent-note aria-live="polite"></p>`)}

        ${estate ? ownerSection(property, u) : ''}
        ${section('Photos', html`<div data-photos></div>`, { lede: 'The first photo is the cover.' })}
        ${demoNotice()}
      </form>`,
    footer: html`
      <button class="btn btn--ghost" type="button" data-modal-close>Cancel</button>
      <button class="btn btn--primary" type="submit" form="unit-form" data-submit>${editing ? `Save ${estate ? 'house' : 'unit'}` : `Add ${estate ? 'house' : 'unit'}`}</button>`,
  });

  const form = $('#unit-form', dialog.element);
  if (estate) bindOwner(form);
  const submit = $('[data-submit]', dialog.element);
  const pickerOptions = { library: PHOTO_LIBRARY.unit, multiple: true, max: 6, label: 'Unit photos', resize: { maxWidth: 1000, maxHeight: 750, quality: 0.7 } };
  const photos = mountImagePicker($('[data-photos]', form), { ...pickerOptions, value: u.images });

  // Choosing a variant fills in its specification; the unit can still differ.
  form.elements.variantId.addEventListener('change', () => {
    const v = variants.find((item) => item.id === form.elements.variantId.value);
    if (!v || v.archived) return;
    const set = (name, value) => { if (form.elements[name] && !form.elements[name].disabled) form.elements[name].value = value ?? ''; };
    set('type', v.unitType);
    set('bedrooms', v.bedrooms);
    set('bathrooms', v.bathrooms);
    set('sizeSqm', v.sizeSqm);
    set('bedSpaces', v.bedSpaces);
    syncCategory(); // the variant may change the category
    set('furnishing', v.furnishing);
    if (!occupied) {
      if (v.rent != null) set('rent', v.rent);
      set('rentFrequency', v.rentFrequency);
    }
    form.querySelectorAll('input[name="amenities"]').forEach((box) => { box.checked = v.amenities.includes(box.value); });
    if (v.images.length) {
      photos.destroy();
      Object.assign(photos, mountImagePicker($('[data-photos]', form), { ...pickerOptions, value: v.images }));
    }
    form.dispatchEvent(new Event('change'));
    toast({ title: `Filled in from ${v.name}`, text: v.rent == null ? 'This variant has no published price: set the rent for this unit.' : 'Review the details, then save.', tone: 'info' });
  });

  const syncFloors = () => {
    const bId = form.elements.buildingId.value;
    const wrap = form.querySelector('[data-field="floorId"]');
    wrap.hidden = !bId || estate;
    if (bId) {
      const current = form.elements.floorId.value;
      form.elements.floorId.innerHTML = String(html`${floorOptions(bId, current)}`);
      if (!floorsOf(bId).length) form.elements.floorId.innerHTML = String(html`<option value="">No floors yet</option>`);
    }
  };
  form.elements.buildingId.addEventListener('change', syncFloors);
  syncFloors();

  // New units: suggest the next name in this place's pattern until one is typed.
  if (!editing) {
    const labelInput = form.elements.label;
    const hint = $('[data-field="label"] .field__hint', form);
    let touched = false;
    let ticket = 0;
    const suggest = async () => {
      const mine = ++ticket;
      const bId = form.elements.buildingId.value;
      const r = await repo.suggestUnitLabels(property.id, {
        buildingId: bId, floorId: bId ? form.elements.floorId.value : '', variantId: form.elements.variantId.value, unitType: form.elements.type.value,
      });
      if (mine !== ticket || !r.labels[0]) return;
      if (!touched) labelInput.value = r.labels[0];
      hint.textContent = r.basedOn
        ? `Suggested ${r.labels[0]}, following the pattern of ${r.basedOn}. Type to use another name.`
        : `Suggested ${r.labels[0]}. Unique within the property; type to use another name.`;
    };
    labelInput.addEventListener('input', () => { touched = labelInput.value.trim() !== ''; });
    form.addEventListener('change', (event) => {
      if (['variantId', 'buildingId', 'floorId', 'type'].includes(event.target.getAttribute?.('name'))) suggest();
    });
    suggest();
  }

  const rentNote = () => {
    const amount = Number(form.elements.rent.value) || 0;
    const freq = RENT_FREQUENCIES[form.elements.rentFrequency.value];
    $('[data-rent-note]', form).textContent = amount && freq.months > 1 ? `Equivalent to ${money(amount / freq.months)} per month, charged ${freq.label.toLowerCase()}.` : '';
  };
  form.addEventListener('input', rentNote);
  form.addEventListener('change', rentNote);
  rentNote();
  // Beds for rooms; bedrooms for flats, houses and the rest.
  const syncCategory = () => {
    const room = ROOM_TYPES.includes(form.elements.type.value);
    const beds = $('[data-field="bedSpaces"]', form);
    if (beds) beds.style.display = room ? '' : 'none';
    $('[data-field="bedrooms"]', form).style.display = room ? 'none' : '';
  };
  form.elements.type.addEventListener('change', () => { syncCategory(); bedsNote(); });
  syncCategory();
  const bedsNote = () => {
    const note = $('[data-beds-note]', form);
    if (!note) return;
    if (form.elements.bedSpaces && form.elements.bedSpaces.closest('[data-field]').style.display === 'none') { note.textContent = ''; return; }
    const beds = Math.floor(Number(form.elements.bedSpaces?.value) || 0);
    const label = form.elements.label.value.trim() || 'the room';
    const rentLabel = $('[data-field="rent"] .field__label', form);
    if (rentLabel) rentLabel.textContent = `${beds > 1 ? 'Rent per bed' : 'Rent amount'} (${currency().symbol})`;
    const rent = Number(form.elements.rent.value) || 0;
    const per = RENT_FREQUENCIES[form.elements.rentFrequency.value]?.per || 'month';
    const total = beds > 1 && rent ? ` The room brings in ${beds} × ${money(rent, { whole: true })} = ${money(rent * beds, { whole: true })} ${repo.catalog.perPeriod(per)}.` : '';
    if (editing && beds > 1) { note.textContent = `Splits ${label} into ${beds} beds: ${label}-A to ${label}-${'ABCDEFGHJKLMNPQRSTUV'[Math.min(beds, 20) - 1]}, each let on its own lease.${total}`; return; }
    note.textContent = beds > 1 ? `Creates ${beds} beds: ${label}-A to ${label}-${'ABCDEFGHJKLMNPQRSTUV'[Math.min(beds, 20) - 1]}, each let on its own lease.${total}` : '';
  };
  form.addEventListener('input', bedsNote);
  form.addEventListener('change', bedsNote);
  bedsNote();

  const validate = bindValidation(form, {
    label: rules.required(estate ? 'House number' : 'Room / unit number'),
    ...(estate ? ownerRules : {}),
    floorId: (v, f) => (f.elements.buildingId.value && !v ? 'Choose a floor, or add one to this building first.' : ''),
    bedrooms: rules.number('Bedrooms', { min: 0, max: 20, integer: true }),
    bathrooms: halfRule('Bathrooms'),
    sizeSqm: rules.number('Size', { min: 1, max: 100000 }),
    rent: rules.number('Rent', { min: 0, max: 10_000_000, optional: false }),
    ...(canSplit ? { bedSpaces: rules.number('Beds in this room', { min: 1, max: 20, integer: true }) } : {}),
  });

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (photos.isBusy()) return;
    if (!validate()) return;
    const data = { ...readForm(form, ['amenities']), images: photos.getValue() };
    if (!form.elements.buildingId.value) Object.assign(data, { buildingId: '', floorId: '' });
    if (estate && data.type === 'house' && data.label !== unit?.label) data.label = houseLabel(data.label);
    // Beds only for rooms; editing a room into beds splits it after saving.
    const { bedSpaces, ...fields } = data;
    const beds = ROOM_TYPES.includes(data.type) ? Math.floor(Number(bedSpaces) || 0) : 0;
    const run = async () => {
      if (!editing) return repo.createUnit(property.id, { ...fields, bedSpaces: beds > 1 ? beds : '' });
      const saved = await repo.updateUnit(unit.id, fields);
      return beds > 1 ? { ...(await repo.splitIntoBeds(unit.id, { beds })), splitInto: beds } : saved;
    };
    save(form, submit, run, {
      dialog, onSaved,
      success: (saved) => ({
        title: saved.splitInto ? `Room ${saved.room} now has ${saved.splitInto} beds` : editing ? `${unitName(saved.label)} updated` : saved.room ? `Room ${saved.room} added with ${saved.unitsCreated} beds` : `${unitName(saved.label)} added`,
        text: `${property.name} · ${saved.placement}`,
      }),
    });
  });
}

/**
 * Edit a room let by the bed as a whole. Everything but each bed's
 * availability and lease applies to all its beds.
 */
export async function openRoomForm({ property, beds, onSaved }) {
  const first = beds[0];
  const room = first.room;
  const [buildings, variants] = await Promise.all([repo.listBuildingsForProperty(property.id), repo.listVariants(property.id)]);
  if (first.variantId && !variants.some((v) => v.id === first.variantId) && first.variantName) {
    variants.push({ id: first.variantId, name: `${first.variantName} (archived)`, archived: true, rent: null });
  }
  const hostel = Boolean(PROPERTY_TYPES[property.type]?.byBed);
  const sameRent = beds.every((b) => b.rent === first.rent && b.rentFrequency === first.rentFrequency);
  const amenities = [...new Set([...UNIT_AMENITIES, ...beds.flatMap((b) => b.amenities || [])])];
  const floorsOf = (bId) => buildings.find((b) => b.id === bId)?.floors || [];
  const floorOptions = (bId, sel) => floorsOf(bId).map((f) => html`<option value="${f.id}" ${f.id === sel ? 'selected' : ''}>${f.name}</option>`);
  const bedWord = beds.length === 1 ? 'its bed' : `all ${beds.length} beds`;

  const dialog = openModal({
    title: `Edit room ${room}`,
    subtitle: `${property.name} · changes apply to ${bedWord}`,
    size: 'wide',
    className: 'modal--form',
    body: html`
      <form class="form" id="room-form" novalidate>
        ${formErrorBanner()}
        ${section('Identity & placement', html`
          <div class="form-grid">
            ${field({ name: 'label', label: 'Room number', hint: `Its beds are renamed to match, e.g. ${room}-A.`, control: html`<input class="input" name="label" value="${room}" maxlength="21" autocomplete="off">` })}
            ${field({ name: 'type', label: 'Category', control: html`<select class="input" name="type">${options(ROOM_TYPES.map((k) => [k, UNIT_TYPES[k].label]), first.type)}</select>` })}
            ${hostel ? field({ name: 'gender', label: 'Room for', hint: 'Pink: girls, blue: boys, grey: mixed.', control: genderControl(property, first.gender || '') }) : ''}
            ${field({ name: 'variantId', label: 'Variant', optional: true, control: html`
              <select class="input" name="variantId" ${variants.length ? '' : 'disabled'}>
                <option value="">None — a one-off room</option>
                ${variants.map((v) => html`<option value="${v.id}" ${v.id === first.variantId ? 'selected' : ''}>${v.name}${v.archived ? '' : ` · ${variantPrice(v)}`}</option>`)}
              </select>` })}
            ${field({ name: 'buildingId', label: 'Building', control: html`
              <select class="input" name="buildingId" ${buildings.length ? '' : 'disabled'}>
                <option value="">None — directly under the property</option>
                ${buildings.map((b) => html`<option value="${b.id}" ${b.id === first.buildingId ? 'selected' : ''}>${b.name}</option>`)}
              </select>` })}
            ${field({ name: 'floorId', label: 'Floor', control: html`<select class="input" name="floorId">${floorOptions(first.buildingId, first.floorId)}</select>` })}
          </div>`)}

        ${section('Specifications', html`
          <div class="form-grid form-grid--3">
            ${field({ name: 'bathrooms', label: 'Bathrooms', optional: true, control: html`<input class="input num" name="bathrooms" type="number" min="0" max="20" step="0.5" value="${first.bathrooms ?? ''}" inputmode="decimal">` })}
            ${field({ name: 'sizeSqm', label: 'Floor area (m²)', optional: true, control: html`<input class="input num" name="sizeSqm" type="number" min="1" step="0.1" value="${first.sizeSqm ?? ''}" inputmode="decimal">` })}
            ${field({ name: 'furnishing', label: 'Furnishing', control: html`<select class="input" name="furnishing">${options(Object.entries(FURNISHING), first.furnishing)}</select>` })}
          </div>
          ${group({ name: 'amenities', label: 'Amenities', optional: true, body: checkboxGroup('amenities', amenities, first.amenities) })}
          ${field({ name: 'description', label: 'Description', full: true, optional: true, control: html`<textarea class="input" name="description" maxlength="600" placeholder="Views, condition, what is included…">${first.description || ''}</textarea>` })}`)}

        ${section('Rent per bed', html`
          <div class="form-grid">
            ${field({ name: 'rent', label: `Rent per bed (${currency().symbol})`, optional: !sameRent, hint: sameRent ? 'Tenants already renting keep the rent on their lease.' : 'The beds have different rents: leave blank to keep each one.', control: html`<input class="input num" name="rent" type="number" min="0" step="50" value="${sameRent ? first.rent ?? '' : ''}" inputmode="decimal" placeholder="${sameRent ? '' : 'Keep each bed’s rent'}">` })}
            ${field({ name: 'rentFrequency', label: 'Charged', control: html`<select class="input" name="rentFrequency">${options(Object.entries(RENT_FREQUENCIES).map(([k, v]) => [k, v.label]), first.rentFrequency)}</select>` })}
          </div>`, { lede: 'Each bed’s availability changes from its own page or through its lease.' })}

        ${section('Photos', html`<div data-photos></div>`, { lede: 'Shown for the room and each of its beds. The first photo is the cover.' })}
        ${demoNotice()}
      </form>`,
    footer: html`
      <button class="btn btn--ghost" type="button" data-modal-close>Cancel</button>
      <button class="btn btn--primary" type="submit" form="room-form" data-submit>Save room</button>`,
  });

  const form = $('#room-form', dialog.element);
  const submit = $('[data-submit]', dialog.element);
  const photos = mountImagePicker($('[data-photos]', form), {
    library: PHOTO_LIBRARY.unit, multiple: true, max: 6, label: 'Room photos', value: first.images || [], resize: { maxWidth: 1000, maxHeight: 750, quality: 0.7 },
  });
  const syncFloors = () => {
    const bId = form.elements.buildingId.value;
    form.querySelector('[data-field="floorId"]').hidden = !bId;
    if (!bId) return;
    const current = form.elements.floorId.value;
    form.elements.floorId.innerHTML = floorsOf(bId).length ? String(html`${floorOptions(bId, current)}`) : String(html`<option value="">No floors yet</option>`);
  };
  form.elements.buildingId.addEventListener('change', syncFloors);
  syncFloors();

  const validate = bindValidation(form, {
    label: rules.required('Room number'),
    floorId: (v, f) => (f.elements.buildingId.value && !v ? 'Choose a floor, or add one to this building first.' : ''),
    bathrooms: halfRule('Bathrooms'),
    sizeSqm: rules.number('Floor area', { min: 1, max: 100000 }),
    rent: rules.number('Rent', { min: 0, max: 10_000_000, optional: !sameRent }),
  });

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (photos.isBusy() || !validate()) return;
    const data = { ...readForm(form, ['amenities']), images: photos.getValue(), room };
    if (!form.elements.buildingId.value) Object.assign(data, { buildingId: '', floorId: '' });
    save(form, submit, () => repo.updateRoom(property.id, data), {
      dialog, onSaved,
      success: (saved) => ({ title: `Room ${saved.room} updated`, text: `${pluralize(saved.beds, 'bed')} · ${saved.placement}` }),
    });
  });
}

/* ---------------------------------------------------------------------- */
/* Variants                                                                */
/* ---------------------------------------------------------------------- */

const halfRule = (label) => (v) => rules.number(label, { min: 0, max: 20 })(v)
  || (v !== '' && !Number.isInteger(Number(v) * 2) ? `${label}: use whole or half numbers, e.g. 2.5.` : '');

/** "US$1,850 – US$2,300 a month", "Price on request" */
export function variantPrice(v) {
  if (v.rent == null) return 'Price on request';
  const per = RENT_FREQUENCIES[v.rentFrequency]?.per || 'month';
  return `${money(v.rent, { whole: true })}${v.rentMax ? ` – ${money(v.rentMax, { whole: true })}` : ''} ${repo.catalog.perPeriod(per)}`;
}

/** Building + floor pickers; "" building means directly under the property. */
function placementFields(buildings, { buildingId = '', floorId = '' } = {}) {
  const floorsOf = (bId) => buildings.find((b) => b.id === bId)?.floors || [];
  return html`
    ${field({ name: 'buildingId', label: 'Place units in', hint: buildings.length ? '' : 'This property has no buildings, so units sit directly under it.', control: html`
      <select class="input" name="buildingId" ${buildings.length ? '' : 'disabled'}>
        <option value="">Directly under the property</option>
        ${buildings.map((b) => html`<option value="${b.id}" ${b.id === buildingId ? 'selected' : ''}>${b.name}</option>`)}
      </select>` })}
    ${field({ name: 'floorId', label: 'Floor', control: html`<select class="input" name="floorId">${floorsOf(buildingId).map((f) => html`<option value="${f.id}" ${f.id === floorId ? 'selected' : ''}>${f.name}</option>`)}</select>` })}`;
}

function bindPlacement(form, buildings) {
  const floorsOf = (bId) => buildings.find((b) => b.id === bId)?.floors || [];
  const sync = () => {
    const bId = form.elements.buildingId.value;
    form.querySelector('[data-field="floorId"]').hidden = !bId;
    if (!bId) return;
    const list = floorsOf(bId);
    form.elements.floorId.innerHTML = list.length
      ? String(html`${list.map((f) => html`<option value="${f.id}">${f.name}</option>`)}`)
      : String(html`<option value="">No floors yet</option>`);
  };
  form.elements.buildingId.addEventListener('change', sync);
  sync();
  return (v, f) => (f.elements.buildingId.value && !v ? 'Choose a floor, or add one to this building first.' : '');
}

/** Live preview of the names new units will get, e.g. "A-104 – A-106, after A-103". */
function bindLabelPreview(form, property, read) {
  const out = $('[data-label-preview]', form);
  let ticket = 0;
  const run = async () => {
    const mine = ++ticket;
    const q = read();
    if (!(q.count > 0) || q.count > 200 || (q.buildingId && !q.floorId && q.level === undefined)) { out.textContent = ''; return; }
    const r = await repo.suggestUnitLabels(property.id, q).catch(() => null);
    if (mine !== ticket || !r?.labels.length) { if (mine === ticket) out.textContent = ''; return; }
    const names = r.labels.length <= 3 ? r.labels.join(', ') : `${r.labels[0]} – ${r.labels.at(-1)}`;
    out.textContent = `Will be named ${names}${r.basedOn ? `, following the pattern of ${r.basedOn}` : ''}.`;
  };
  form.addEventListener('input', run);
  form.addEventListener('change', run);
  run();
}

const placementOf = (form) => (form.elements.buildingId.value
  ? { buildingId: form.elements.buildingId.value, floorId: form.elements.floorId.value }
  : { buildingId: '', floorId: '' });

/**
 * Add or edit a variant: one kind of unit the property offers, with its
 * specification and price. New variants can create units straight away.
 */
export async function openVariantForm({ property, variant = null, onSaved }) {
  const editing = Boolean(variant);
  const buildings = editing ? [] : await repo.listBuildingsForProperty(property.id);
  const defaultType = PROPERTY_TYPES[property.type]?.defaultUnit || 'apartment';
  const hostel = Boolean(PROPERTY_TYPES[property.type]?.byBed);
  const v = variant || { unitType: defaultType, rentFrequency: PROPERTY_TYPES[property.type]?.defaultRentFrequency || 'monthly', furnishing: 'unfurnished', amenities: [], images: [], ...(hostel ? { bedSpaces: 4 } : {}) };
  const amenities = [...new Set([...UNIT_AMENITIES, ...(v.amenities || [])])];
  const sym = currency().symbol;
  const inUse = variant?.units || 0;
  const let_ = variant?.occupied || 0;

  const dialog = openModal({
    title: editing ? `Edit ${variant.name}` : 'Add a variant',
    subtitle: editing ? `${property.name} · ${variant.units} ${variant.units === 1 ? 'unit uses' : 'units use'} this variant` : `${property.name} · ${hostel ? 'A kind of room this hostel offers, e.g. “4-in-a-room”.' : 'A kind of unit this property offers, e.g. “2-bedroom apartment”.'}`,
    size: 'wide',
    className: 'modal--form',
    body: html`
      <form class="form" id="variant-form" novalidate>
        ${formErrorBanner()}
        ${section('Variant', html`
          <div class="form-grid">
            ${field({ name: 'name', label: 'Name', control: html`<input class="input" name="name" value="${v.name || ''}" maxlength="60" autocomplete="off" placeholder="e.g. 2-bedroom apartment" autofocus>` })}
            ${field({ name: 'unitType', label: 'Category', control: html`<select class="input" name="unitType">${options(Object.entries(UNIT_TYPES).map(([k, t]) => [k, t.label]), v.unitType)}</select>` })}
          </div>
          <div class="form-grid form-grid--3">
            ${hostel
    ? field({ name: 'bedSpaces', label: 'Beds per room', hint: 'Each bed is let on its own lease. The rent below is per bed.', control: html`<input class="input num" name="bedSpaces" type="number" min="1" max="20" value="${v.bedSpaces ?? ''}" inputmode="numeric" required>` })
    : field({ name: 'bedrooms', label: 'Bedrooms', optional: true, hint: '0 for a studio', control: html`<input class="input num" name="bedrooms" type="number" min="0" max="20" value="${v.bedrooms ?? ''}" inputmode="numeric">` })}
            ${field({ name: 'bathrooms', label: 'Bathrooms', optional: true, hint: 'Halves allowed, e.g. 2.5', control: html`<input class="input num" name="bathrooms" type="number" min="0" max="20" step="0.5" value="${v.bathrooms ?? ''}" inputmode="decimal">` })}
            ${field({ name: 'sizeSqm', label: 'Size (m²)', optional: true, control: html`<input class="input num" name="sizeSqm" type="number" min="1" step="0.1" value="${v.sizeSqm ?? ''}" inputmode="decimal">` })}
          </div>
          <div class="form-grid">
${hostel ? '' : html`            ${field({ name: 'bedSpaces', label: 'Beds let separately', optional: true, hint: 'For rooms shared by several tenants (e.g. hostel rooms with 4 beds): each new room of this kind becomes that many beds, each with its own tenant, lease and rent. The rent below is then per bed. Rooms already created don’t change.', control: html`<input class="input num" name="bedSpaces" type="number" min="1" max="20" value="${v.bedSpaces ?? ''}" inputmode="numeric" placeholder="–">` })}`}
          </div>`)}

        ${section('Price', html`
          <div class="form-grid form-grid--3">
            ${field({ name: 'rent', label: `Rent from (${sym})`, optional: true, hint: 'Leave blank for “price on request”.', control: html`<input class="input num" name="rent" type="number" min="0" step="50" value="${v.rent ?? ''}" inputmode="decimal">` })}
            ${field({ name: 'rentMax', label: `Rent up to (${sym})`, optional: true, hint: 'For a price range, e.g. by floor or finish.', control: html`<input class="input num" name="rentMax" type="number" min="0" step="50" value="${v.rentMax ?? ''}" inputmode="decimal">` })}
            ${field({ name: 'rentFrequency', label: 'Charged', control: html`<select class="input" name="rentFrequency">${options(Object.entries(RENT_FREQUENCIES).map(([k, f]) => [k, f.label]), v.rentFrequency)}</select>` })}
          </div>
          <p class="meta" data-price-note aria-live="polite"></p>`, { lede: 'New units start at the “from” price. Each unit’s rent can be adjusted afterwards.' })}

        ${section('Finish', html`
          <div class="form-grid">
            ${field({ name: 'furnishing', label: 'Furnishing', control: html`<select class="input" name="furnishing">${options(Object.entries(FURNISHING), v.furnishing)}</select>` })}
          </div>
          ${group({ name: 'amenities', label: 'Amenities', optional: true, body: checkboxGroup('amenities', amenities, v.amenities) })}
          ${field({ name: 'description', label: 'Description', full: true, optional: true, control: html`<textarea class="input" name="description" maxlength="600" placeholder="Layout, views, what is included…">${v.description || ''}</textarea>` })}`)}

        ${section('Photos', html`<div data-photos></div>`, { lede: 'Copied to new units of this variant.' })}

        ${editing
          ? (inUse ? html`<label class="check-row"><input type="checkbox" name="applyToUnits" value="1" checked><span>Update all ${inUse} ${hostel ? (inUse === 1 ? 'bed' : 'beds') : (inUse === 1 ? 'unit' : 'units')} of this variant across the property with this specification and asking rent.${let_ ? ` ${let_} let ${let_ === 1 ? 'one keeps' : 'ones keep'} the rent in ${let_ === 1 ? 'its lease' : 'their leases'} until renewal.` : ''}</span></label>` : '')
          : section('Create units now', html`
            <div class="form-grid form-grid--3">
              ${field({ name: 'count', label: hostel ? 'Number of rooms' : 'Number of units', optional: true, control: html`<input class="input num" name="count" type="number" min="0" max="200" value="0" inputmode="numeric">` })}
              ${placementFields(buildings)}
            </div>
            <p class="meta" data-label-preview aria-live="polite"></p>`, { lede: 'Optional. You can also add units from the variant later.' })}
        ${demoNotice()}
      </form>`,
    footer: html`
      <button class="btn btn--ghost" type="button" data-modal-close>Cancel</button>
      <button class="btn btn--primary" type="submit" form="variant-form" data-submit>${editing ? 'Save variant' : 'Add variant'}</button>`,
  });

  const form = $('#variant-form', dialog.element);
  const submit = $('[data-submit]', dialog.element);
  const photos = mountImagePicker($('[data-photos]', form), {
    library: PHOTO_LIBRARY.unit, value: v.images, multiple: true, max: 6, label: 'Variant photos', resize: { maxWidth: 1000, maxHeight: 750, quality: 0.7 },
  });
  const floorRule = editing ? null : bindPlacement(form, buildings);
  if (!editing) bindLabelPreview(form, property, () => ({ count: Number(form.elements.count.value), ...placementOf(form), unitType: form.elements.unitType.value }));

  const priceNote = () => {
    const rent = form.elements.rent.value;
    const beds = Math.floor(Number(form.elements.bedSpaces?.value) || 0);
    const max = Number(form.elements.rentMax.value) || null;
    const per = RENT_FREQUENCIES[form.elements.rentFrequency.value]?.per || 'month';
    $('[data-field="rent"] .field__label', form).firstChild.textContent = `${beds > 1 ? 'Rent per bed from' : 'Rent from'} (${sym}) `;
    $('[data-price-note]', form).textContent = rent === '' ? 'Shown as “Price on request”. Units created from it start with no rent set.'
      : `Shown as ${variantPrice({ rent: Number(rent), rentMax: max, rentFrequency: form.elements.rentFrequency.value })}${beds > 1 ? ` per bed. Each room brings in ${beds} × ${money(Number(rent), { whole: true })} = ${money(Number(rent) * beds, { whole: true })}${max ? ` to ${money(max * beds, { whole: true })}` : ''} ${repo.catalog.perPeriod(per)}` : ''}.`;
  };
  form.addEventListener('input', priceNote);
  form.addEventListener('change', priceNote);
  priceNote();

  const validate = bindValidation(form, {
    name: rules.minLength(2, 'Name the variant, e.g. “2-bedroom apartment”.'),
    bedrooms: rules.number('Bedrooms', { min: 0, max: 20, integer: true }),
    bathrooms: halfRule('Bathrooms'),
    sizeSqm: rules.number('Size', { min: 1, max: 100000 }),
    bedSpaces: rules.number('Beds let separately', { min: 1, max: 20, integer: true }),
    rent: rules.number('Rent', { min: 0, max: 10_000_000 }),
    rentMax: (val, f) => rules.number('Upper rent', { min: 0, max: 10_000_000 })(val)
      || (val !== '' && f.elements.rent.value === '' ? 'Enter the starting rent first.' : '')
      || (val !== '' && Number(val) < Number(f.elements.rent.value) ? 'Must be at least the starting rent.' : ''),
    ...(editing ? {} : { count: rules.number('Units', { min: 0, max: 200, integer: true }), floorId: (val, f) => (Number(f.elements.count.value) ? floorRule(val, f) : '') }),
  });

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (photos.isBusy()) return;
    if (!validate()) return;
    const data = { ...readForm(form, ['amenities']), images: photos.getValue() };
    if (!editing) Object.assign(data, placementOf(form));
    const applyTo = form.elements.applyToUnits?.checked ? 'all' : 'none';
    save(form, submit, () => (editing ? repo.updateVariant(variant.id, data, { applyTo }) : repo.createVariant(property.id, data)), {
      dialog, onSaved,
      success: (saved) => ({
        title: editing ? `${saved.name} updated` : `${saved.name} added`,
        text: saved.unitsCreated ? `${saved.unitsCreated} vacant ${saved.unitsCreated === 1 ? 'unit' : 'units'} created.`
          : saved.unitsUpdated ? `${saved.unitsUpdated} ${saved.unitsUpdated === 1 ? 'unit' : 'units'} updated across the property.` : property.name,
      }),
    });
  });
}

/** Create more units of an existing variant. */
export async function openVariantUnitsForm({ property, variant, onSaved }) {
  const buildings = await repo.listBuildingsForProperty(property.id);
  const dialog = openModal({
    title: `${variant.bedSpaces > 1 ? 'Add rooms' : 'Add units'}: ${variant.name}`,
    subtitle: `${property.name} · ${variantPrice(variant)}`,
    body: html`
      <form class="form" id="variant-units-form" novalidate>
        ${formErrorBanner()}
        <div class="form-grid form-grid--3">
          ${field({ name: 'count', label: variant.bedSpaces > 1 ? `Number of rooms (${variant.bedSpaces} beds each)` : 'Number of units', control: html`<input class="input num" name="count" type="number" min="1" max="200" value="1" inputmode="numeric" autofocus>` })}
          ${placementFields(buildings, { buildingId: buildings[0]?.id || '', floorId: buildings[0]?.floors[0]?.id || '' })}
        </div>
        <p class="meta" data-label-preview aria-live="polite"></p>
        <p class="meta">Units copy the variant’s specification, price and photos. All start vacant.</p>
        ${demoNotice()}
      </form>`,
    footer: html`
      <button class="btn btn--ghost" type="button" data-modal-close>Cancel</button>
      <button class="btn btn--primary" type="submit" form="variant-units-form" data-submit>Create units</button>`,
  });
  const form = $('#variant-units-form', dialog.element);
  const submit = $('[data-submit]', dialog.element);
  const floorRule = bindPlacement(form, buildings);
  bindLabelPreview(form, property, () => ({ count: Number(form.elements.count.value), ...placementOf(form), variantId: variant.id, unitType: variant.unitType }));
  const validate = bindValidation(form, { count: rules.number('Units', { min: 1, max: 200, integer: true, optional: false }), floorId: floorRule });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!validate()) return;
    save(form, submit, () => repo.createUnitsFromVariant(variant.id, { count: form.elements.count.value, ...placementOf(form) }), {
      dialog, onSaved,
      success: (r) => ({ title: `${r.unitsCreated} ${r.unitsCreated === 1 ? 'unit' : 'units'} created`, text: `${variant.name} · ${property.name}` }),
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
  variant: { noun: 'variant', run: repo.archiveVariant, restore: repo.restoreVariant },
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
    variant: 'It is no longer offered for new units. Units already created from it keep their details. You can restore it from the Variants tab.',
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

/**
 * Add / edit property dialog.
 *
 * Sections: basics, location, specifications, ownership, management,
 * photo, and, when creating, the first structure and optional documents.
 */

import { html, $, $$ } from '../utils/dom.js';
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

const { PROPERTY_TYPES, UNIT_TYPES, RENT_FREQUENCIES, OWNERSHIP_TYPES, PROPERTY_AMENITIES, REGIONS, DOCUMENT_CATEGORIES, PHOTO_LIBRARY } = repo.catalog;

const LAYOUTS = [
  { id: 'building', title: 'Building with floors', text: 'Create a building, its floors and units now.', iconName: 'building' },
  { id: 'direct', title: 'Rooms or units only', text: 'No buildings or floors: rooms sit directly under the property.', iconName: 'door' },
  { id: 'empty', title: 'Start empty', text: 'Add buildings, floors and rooms afterwards.', iconName: 'layers' },
];

const extOf = (name) => (name.includes('.') ? name.split('.').pop().toUpperCase().slice(0, 6) : 'FILE');

export async function openPropertyForm({ orgId, orgName = '', property = null, onSaved }) {
  const editing = Boolean(property);
  const managers = await repo.listManagers(orgId);
  const p = property || {
    type: 'apartments', region: 'Greater Accra', city: 'Accra', ownershipType: 'company', owner: orgName, manager: managers[0], amenities: [],
  };
  const amenities = [...new Set([...PROPERTY_AMENITIES, ...(p.amenities || [])])];
  let documents = [];

  const structureSection = editing ? '' : section('First structure', html`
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
      ${field({ name: 'floors', label: 'Floors', control: html`<input class="input num" name="floors" type="number" min="1" max="40" value="2" inputmode="numeric">` })}
      ${field({ name: 'unitsPerFloor', label: 'Units per floor', control: html`<input class="input num" name="unitsPerFloor" type="number" min="0" max="60" value="4" inputmode="numeric">` })}
    </div>
    <div class="form-grid form-grid--3" data-layout-fields="direct" hidden>
      ${field({ name: 'units', label: 'Number of rooms or units', control: html`<input class="input num" name="units" type="number" min="1" max="200" value="6" inputmode="numeric">` })}
    </div>
    <div class="form-grid form-grid--3" data-layout-fields="units">
      ${field({ name: 'unitType', label: 'Category', control: html`<select class="input" name="unitType">${options(Object.entries(UNIT_TYPES).map(([k, v]) => [k, v.label]), PROPERTY_TYPES[p.type].defaultUnit)}</select>` })}
      ${field({ name: 'rent', label: 'Default rent (GH₵)', control: html`<input class="input num" name="rent" type="number" min="0" step="50" value="3500" inputmode="decimal">` })}
      ${field({ name: 'rentFrequency', label: 'Charged', control: html`<select class="input" name="rentFrequency">${options(Object.entries(RENT_FREQUENCIES).map(([k, v]) => [k, v.label]), 'monthly')}</select>` })}
    </div>
    <p class="meta" data-summary aria-live="polite"></p>`, { lede: 'You can rename, move and fine-tune every unit afterwards.' });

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
        ${section('Property', html`
          <div class="form-grid">
            ${field({ name: 'name', label: 'Property name', full: true, control: html`<input class="input" name="name" value="${p.name || ''}" autocomplete="off" placeholder="e.g. Dzorwulu Heights" maxlength="80" autofocus>` })}
            ${field({ name: 'type', label: 'Property type', control: html`<select class="input" name="type">${options(Object.entries(PROPERTY_TYPES).map(([k, v]) => [k, v.label]), p.type)}</select>` })}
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

  const layoutValue = () => form.elements.layout?.value || 'empty';
  const summarise = () => {
    if (editing) return;
    const layout = layoutValue();
    $$('[data-layout-fields]', form).forEach((el) => {
      const key = el.dataset.layoutFields;
      el.hidden = key === 'units' ? layout === 'empty' : key !== layout;
    });
    const rent = Number(form.elements.rent.value) || 0;
    const freq = RENT_FREQUENCIES[form.elements.rentFrequency.value];
    const type = UNIT_TYPES[form.elements.unitType.value];
    let count = 0;
    let text = 'The property starts with no buildings or units.';
    if (layout === 'building') {
      const floors = Number(form.elements.floors.value) || 0;
      count = floors * (Number(form.elements.unitsPerFloor.value) || 0);
      text = `Creates ${form.elements.buildingName.value || 'a building'} with ${floors} ${floors === 1 ? 'floor' : 'floors'} and ${count} vacant ${count === 1 ? type.label.toLowerCase() : type.plural.toLowerCase()}.`;
    } else if (layout === 'direct') {
      count = Number(form.elements.units.value) || 0;
      text = `Creates ${count} vacant ${count === 1 ? type.label.toLowerCase() : type.plural.toLowerCase()} directly under the property.`;
    }
    if (count && rent) text += ` Potential rent ${money((count * rent) / freq.months, { whole: true })} per month.`;
    $('[data-summary]', form).textContent = text;
  };
  if (!editing) {
    form.addEventListener('input', summarise);
    form.addEventListener('change', summarise);
    form.elements.type.addEventListener('change', () => {
      form.elements.unitType.value = PROPERTY_TYPES[form.elements.type.value].defaultUnit;
      if (form.elements.type.value === 'rooms' || form.elements.type.value === 'house') {
        form.querySelector(`[name="layout"][value="${form.elements.type.value === 'rooms' ? 'direct' : 'building'}"]`).checked = true;
      }
      summarise();
    });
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
      unitsPerFloor: (v, f) => (layoutValue() !== 'building' ? '' : rules.number('Units per floor', { min: 0, max: 60, integer: true, optional: false })(v, f)),
      units: (v, f) => (layoutValue() !== 'direct' ? '' : rules.number('Rooms or units', { min: 1, max: 200, integer: true, optional: false })(v, f)),
      rent: (v, f) => (layoutValue() === 'empty' ? '' : rules.number('Default rent', { min: 0, max: 10_000_000, optional: false })(v, f)),
    }),
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (photo.isBusy()) {
      toast({ title: 'Photo still preparing', text: 'Give it a moment, then save again.', tone: 'info' });
      return;
    }
    if (!validate()) return;
    const data = readForm(form, ['amenities']);
    const input = {
      ...data,
      image: photo.getValue(),
      ...(editing ? {} : {
        setup: { layout: layoutValue(), buildingName: data.buildingName, floors: data.floors, unitsPerFloor: data.unitsPerFloor, units: data.units, unitType: data.unitType, rent: data.rent, rentFrequency: data.rentFrequency },
        documents: documents.map((d) => ({ ...d })),
      }),
    };
    setBusy(submit, true, submitLabel);
    try {
      const saved = editing ? await repo.updateProperty(p.id, input) : await repo.createProperty(orgId, input);
      dialog.close();
      toast({
        title: editing ? 'Property updated' : `${saved.name} created`,
        text: editing ? saved.name : saved.stats.units ? `${saved.stats.units} vacant ${saved.stats.units === 1 ? 'unit' : 'units'} ready to let.` : 'Add buildings, floors and rooms from its workspace.',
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
}

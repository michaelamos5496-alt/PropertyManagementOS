/**
 * Import from Excel: download the template, choose a filled-in file, check
 * the preview row by row, then import the rows that are ready. Saving goes
 * through the repository (the same permission checks and audit log as the
 * forms); nothing is saved before Import is chosen.
 */

import { html, mount } from '../utils/dom.js';
import { money, pluralize, date } from '../utils/format.js';
import * as repo from '../services/repository.js';
import { importTemplate, planImport, IMPORT_COLUMNS, newPropertyTemplate, readNewProperty, checkNewProperty, applyImportFix, cellOf } from '../services/importService.js';
import { readSpreadsheet, readWorkbook, writeXlsx } from '../utils/xlsx.js';
import { PROPERTY_TYPES, REGIONS } from '../data/catalog.js';
import { field, readForm, applyServerError, formErrorBanner } from './formKit.js';
import { downloadCSV } from '../utils/csv.js';
import { openModal } from './modal.js';
import { icon } from './icons.js';
import { toast } from './toast.js';
import { openPortalLinkList } from './portalLinks.js';

const MAX_BYTES = 5 * 1024 * 1024;

function download(bytes, filename, type) {
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const slug = (s) => String(s || 'property').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'property';

/**
 * property: the property to import into; or newProperty: true to create one
 * from the workbook (its details on a "Property" sheet, checked first).
 */
export function openImportDialog({ property, orgId, onDone, newProperty = false }) {
  let details = {}; // a new property's details (newProperty)
  let managers = [];
  if (newProperty) repo.listManagers(orgId).then((m) => { managers = m || []; }).catch(() => {});
  if (newProperty) property = { id: null, organisationId: orgId, name: 'the new property', type: 'apartments' };
  const target = () => (property.id ? property.id : property);
  let sheet = null; // rows of the chosen file
  let plan = null;
  let fileName = '';
  let busy = false;
  let onlyProblems = false;
  let choices = {}; // duplicate rows: what to do with each ({ [row]: option })
  let tidied = new Map(); // row → what FIE reformatted in it when the file was read

  const dialog = openModal({
    title: newProperty ? 'New property from Excel' : 'Import from Excel',
    subtitle: newProperty ? 'The property, its buildings, floors, units and tenants, from one workbook' : `Units, tenants and leases for ${property.name}`,
    size: 'wide',
    className: 'import-modal',
    body: html`<div data-import></div>`,
    footer: html`<div class="import-foot" data-import-foot></div>`,
  });
  const body = dialog.element.querySelector('[data-import]');
  const foot = dialog.element.querySelector('[data-import-foot]');

  /* ---- Step 1: template and file ---- */
  function showStart(error = '') {
    mount(body, html`
      <ol class="import-steps">
        <li>
          <span class="import-steps__n">1</span>
          <div>
            <h3>Download the template</h3>
            <p class="meta">${newProperty
              ? 'Two sheets: the property’s details (name, type, address, owner), then one row per unit, room or bed, with its building, floor and tenant.'
              : `An Excel sheet with every unit already in ${property.name}. Fill in who lives where, and add rows for units that aren’t in FIE yet.`} For rent already paid, choose Paid in full, Part paid (with the amount) or Not paid.</p>
            <button class="btn btn--secondary btn--sm" type="button" data-template>${icon('download', 15)} Download template</button>
          </div>
        </li>
        <li>
          <span class="import-steps__n">2</span>
          <div>
            <h3>Choose the filled-in file</h3>
            <p class="meta">Excel (.xlsx) or CSV. Your own sheet works too if its headings match, such as “Unit”, “Tenant”, “Phone”, “Start date”.</p>
            <label class="import-drop" data-drop>
              <input type="file" accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv" data-file>
              ${icon('upload', 22)}
              <span><b>Choose a file</b> or drop it here</span>
            </label>
            ${error ? html`<p class="import-error" role="alert">${icon('alert', 15)} ${error}</p>` : ''}
          </div>
        </li>
      </ol>
      <p class="meta import-safe">${icon('lock', 14)} Nothing is saved until you’ve checked the preview and chosen Import.</p>`);
    mount(foot, html`<button class="btn btn--ghost" type="button" data-modal-close>Cancel</button>`);
  }

  async function takeFile(file) {
    if (!file) return;
    if (file.size > MAX_BYTES) { showStart('That file is over 5 MB. Split it, or remove pictures and extra sheets.'); return; }
    fileName = file.name;
    mount(body, html`<p class="import-loading">${icon('refresh', 18)} Reading ${file.name}…</p>`);
    try {
      const buffer = await file.arrayBuffer();
      choices = {};
      tidied = new Map();
      if (newProperty) {
        const read = readNewProperty(await readWorkbook(buffer, file.name), file.name);
        sheet = read.rows;
        details = read.details;
        showDetails(read);
        return;
      }
      sheet = await readSpreadsheet(buffer, file.name);
      plan = planImport(target(), sheet, { choices });
      if (plan.error) { showStart(plan.error); return; }
      if (!plan.rows.length) { showStart('The sheet has no rows under its headings.'); return; }
      tidy();
      showPreview();
    } catch (e) {
      showStart(e?.message || 'FIE couldn’t read that file. Save it as .xlsx or .csv and try again.');
    }
  }

  /* ---- New property: its details, from the Property sheet ---- */
  function showDetails(read = { details, found: true }, error = null) {
    const d = details;
    const opt = (value, label, current) => html`<option value="${value}" ${value === current ? 'selected' : ''}>${label}</option>`;
    mount(body, html`
      <p class="import-will">${read.found ? 'Check the property’s details from your file, and fill in anything missing.' : 'Your file has no Property sheet: fill in the property’s details here.'}
        ${sheet.length ? '' : html` <b>No units sheet was found</b>: the property will be created empty.`}</p>
      ${read.typeRaw && !d.type ? html`<p class="import-problem">${icon('alert', 13)} “${read.typeRaw}” isn’t a property type FIE knows: choose one below.</p>` : ''}
      <form class="form-grid" novalidate data-new-property>
        ${formErrorBanner()}
        ${field({ name: 'name', label: 'Property name', full: true, control: html`<input class="input" name="name" maxlength="80" value="${d.name || ''}" required>` })}
        ${field({ name: 'type', label: 'Type', control: html`<select class="input" name="type" required><option value="">Choose…</option>${Object.entries(PROPERTY_TYPES).map(([k, t]) => opt(k, t.label, d.type))}</select>` })}
        ${field({ name: 'region', label: 'Region', control: html`<select class="input" name="region" required><option value="">Choose…</option>${REGIONS.map((r) => opt(r, r, d.region))}</select>` })}
        ${field({ name: 'address', label: 'Street address', full: true, control: html`<input class="input" name="address" maxlength="160" value="${d.address || ''}">` })}
        ${field({ name: 'area', label: 'Area', control: html`<input class="input" name="area" maxlength="80" value="${d.area || ''}">` })}
        ${field({ name: 'city', label: 'City or town', control: html`<input class="input" name="city" maxlength="80" value="${d.city || ''}">` })}
        ${field({ name: 'owner', label: 'Owner', control: html`<input class="input" name="owner" maxlength="120" value="${d.owner || ''}">` })}
        ${field({ name: 'ownerPhone', label: 'Owner phone', optional: true, control: html`<input class="input" name="ownerPhone" type="tel" maxlength="20" value="${d.ownerPhone || ''}">` })}
        ${field({ name: 'ownerEmail', label: 'Owner email', optional: true, control: html`<input class="input" name="ownerEmail" type="email" maxlength="120" value="${d.ownerEmail || ''}">` })}
        ${field({ name: 'manager', label: 'Property manager', control: html`<select class="input" name="manager">${(managers.length ? managers : [d.manager || 'Me']).map((m) => opt(m, m, managers.find((x) => x.toLowerCase() === String(d.manager || '').toLowerCase()) || d.manager || managers[0]))}</select>` })}
        ${field({ name: 'gps', label: 'GhanaPostGPS address', optional: true, control: html`<input class="input" name="gps" maxlength="20" value="${d.gps || ''}" placeholder="GA-183-8164">` })}
      </form>`);
    mount(foot, html`
      <button class="btn btn--ghost" type="button" data-again>Choose another file</button>
      <button class="btn btn--primary" type="button" data-details-next>Next: check the rows</button>`);
    if (error) applyServerError(body.querySelector('[data-new-property]'), error);
  }

  function detailsNext() {
    const form = body.querySelector('[data-new-property]');
    details = { ...details, ...readForm(form) };
    try {
      const clean = checkNewProperty(orgId, details);
      property = { id: null, organisationId: orgId, name: clean.name, type: clean.type };
      plan = sheet.length ? planImport(target(), sheet, { choices }) : { rows: [], missing: [], counts: { ready: 0, problems: 0, duplicates: 0 } };
      if (plan.error) { showStart(plan.error); return; }
      if (sheet.length) tidy();
      showPreview();
    } catch (e) { showDetails({ details, found: true }, e); }
  }

  /* ---- Step 2: preview ---- */
  // Suggested fixes: the first fix offered for each problem.
  // "Apply all" makes only real corrections, never leaving data out (fallbacks are for the user to choose).
  const firstFixes = () => plan.rows.flatMap((r) => (r.problemFixes || []).map((list) => list?.find((f) => !f.fallback)).map((f) => f && { line: r.line, set: f.set }).filter(Boolean));
  const fixable = () => firstFixes().length;
  const headerOf = (key) => IMPORT_COLUMNS.find(([k]) => k === key)?.[1] || key;
  // Reformat what FIE safely can as the file is read: a few rounds, since one fix can make another possible.
  const tidy = () => {
    for (let round = 0; round < 4; round += 1) {
      const all = firstFixes();
      if (!all.length) break;
      for (const f of all) {
        const notes = tidied.get(f.line) || [];
        for (const [key, value] of Object.entries(f.set)) notes.push(`${headerOf(key)}: “${cellOf(sheet, f.line, key) || 'empty'}” → “${value}”`);
        tidied.set(f.line, notes);
        sheet = applyImportFix(sheet, f.line, f.set);
      }
      plan = planImport(target(), sheet, { choices });
    }
  };
  const replan = () => { plan = planImport(target(), sheet, { choices }); showPreview(); };
  const statusOf = (r) => (r.problems.length ? ['danger', 'Fix'] : r.skip ? ['plain', 'Skipped'] : r.duplicate ? ['warning', 'Duplicate'] : ['success', 'Ready']);
  const unitCell = (r) => (r.unit ? html`<b>${r.unit.label}</b><small>${r.unit.action === 'new' ? (r.unit.bedSpaces ? `New room ${r.unit.room} · ${r.unit.bedSpaces} beds · ${r.unit.placement}` : `New · ${r.unit.placement}`) : r.unit.action === 'bed' ? `Bed in new room ${r.unit.room} (row ${r.unit.line})` : r.unit.action === 'same' ? `Same as row ${r.unit.line}` : r.unit.placement}</small>` : r.label ? html`<b>${r.label}</b>` : html`<small class="meta">—</small>`);
  const dupBox = (r) => html`
    <div class="import-dup">
      <p class="import-dup__text">${icon('alert', 13)} ${r.duplicate.text}</p>
      ${r.duplicate.options.length > 1
        ? html`<label class="import-dup__pick"><span class="meta">What to do</span><select class="input input--sm" data-dup="${r.line}">${r.duplicate.options.map((o) => html`<option value="${o.id}" ${o.id === r.duplicate.choice ? 'selected' : ''}>${o.label}</option>`)}</select></label>`
        : html`<p class="meta">${r.duplicate.options[0].label}.</p>`}
    </div>`;
  const tenantCell = (r) => {
    if (!r.tenant) return html`<small class="meta">—</small>`;
    const how = { new: 'New tenant', existing: 'Already in FIE', same: `Same as row ${r.tenant.line}` }[r.tenant.action];
    return html`<b>${r.tenant.name}</b><small>${how}</small>`;
  };
  const leaseCell = (r) => {
    if (!r.lease) return html`<small class="meta">—</small>`;
    const { input, dueNow, paid, payment } = r.lease;
    const paidText = paid?.whole ? `Paid in full · ${money(paid.amount)}`
      : payment ? [paid.count && `${pluralize(paid.count, 'charge')} paid`, paid.part && '1 part paid'].filter(Boolean).join(', ') + ` · ${money(paid.amount)}` : '';
    return html`<b>${money(input.rent)}</b><small>${date(input.startDate)} to ${date(input.endDate)}</small>${paidText ? html`<small class="import-paid">${paidText}${payment ? `, received ${date(payment.paidOn)}` : ''}</small>` : ''}${dueNow.count ? html`<small class="import-due">${pluralize(dueNow.count, 'charge')} still owed · ${money(dueNow.amount)}</small>` : ''}`;
  };

  function showPreview() {
    const c = plan.counts;
    // Rows with nothing to do (a unit listed in the template, left empty) are counted, not listed.
    const rows = plan.rows.filter((r) => (onlyProblems ? r.problems.length || r.duplicate : !r.skip || r.duplicate));
    mount(body, html`
      ${newProperty ? html`<p class="import-will"><b>${property.name}</b> · ${PROPERTY_TYPES[property.type]?.label || ''} will be created${c.ready ? ', with:' : ' empty.'}</p>` : ''}
      <div class="import-summary">
        <span class="badge badge--success">${c.ready} ready</span>
        ${c.problems ? html`<span class="badge badge--danger">${c.problems} to fix</span>` : ''}
        ${tidied.size ? html`<span class="badge badge--info">${pluralize([...tidied.values()].flat().length, 'value')} reformatted</span>` : ''}
        ${fixable() ? html`<button class="btn btn--primary btn--xs" type="button" data-fix-all>${icon('check', 13)} Apply ${pluralize(fixable(), 'suggested fix', 'suggested fixes')}</button>` : ''}
        ${c.duplicates ? html`<span class="badge badge--warning">${pluralize(c.duplicates, 'duplicate')}</span>` : ''}
        ${c.skipped ? html`<span class="meta">${pluralize(c.skipped, 'row')} with nothing to do</span>` : ''}
        <span class="meta import-file">${fileName}</span>
      </div>
      ${c.ready ? html`<p class="import-will">Importing will add ${[
        c.newBuildings && pluralize(c.newBuildings, 'building'),
        c.newFloors && pluralize(c.newFloors, 'floor'),
        c.newRooms && `${pluralize(c.newRooms, 'room')} with ${pluralize(c.newBeds, 'bed')}`,
        (c.newUnits - (c.newRooms || 0)) > 0 && pluralize(c.newUnits - (c.newRooms || 0), 'unit'),
        c.newTenants && pluralize(c.newTenants, 'tenant'),
        c.leases && pluralize(c.leases, 'lease'),
        c.newVariants && pluralize(c.newVariants, 'new variant'),
      ].filter(Boolean).join(', ') || 'nothing new'}.${c.paid ? html` <b>${money(c.paid)}</b> already paid on ${pluralize(c.paidLeases, 'lease')} comes in as Paid, with a receipt.` : ''}${c.dueNow ? html` <b>${money(c.dueNow)}</b> of rent will show as owed: if some of it is paid, fill in “Payment status” and “Amount paid”.` : ''}</p>` : ''}
      ${plan.variants?.length ? html`<p class="meta import-variants">${icon('layers', 14)} Variants: ${plan.variants.map((v) => `${v.name} (${pluralize(v.units, v.bedSpaces ? 'room' : 'unit')}${v.id ? ', already set up' : ', new'})`).join(' · ')}</p>` : ''}
      ${plan.missing.length ? html`<p class="meta">Columns not found: ${plan.missing.join(', ')}.</p>` : ''}
      ${c.duplicates ? html`<p class="import-will import-will--dup">${icon('alert', 14)} ${pluralize(c.duplicates, 'row')} ${c.duplicates === 1 ? 'looks' : 'look'} like ${c.duplicates === 1 ? 'a duplicate' : 'duplicates'}. Check each one below and choose what to do.</p>` : ''}
      ${c.problems || c.duplicates ? html`<label class="check import-filter"><input type="checkbox" data-only-problems ${onlyProblems ? 'checked' : ''}> Show only rows to fix or check</label>` : ''}
      ${rows.length ? '' : html`<p class="meta import-empty">No rows to import yet: fill in tenants or new units in the sheet.</p>`}
      <div class="table-wrap import-table" ${rows.length ? '' : 'hidden'}>
        <table class="table">
          <thead><tr><th scope="col">Row</th><th scope="col">Unit</th><th scope="col">Tenant</th><th scope="col">Lease</th><th scope="col">Status</th></tr></thead>
          <tbody>
            ${rows.map((r) => {
              const [tone, label] = statusOf(r);
              return html`
                <tr class="${r.problems.length ? 'is-problem' : r.duplicate ? 'is-duplicate' : ''}">
                  <td class="meta">${r.line}</td>
                  <td>${unitCell(r)}</td>
                  <td>${tenantCell(r)}</td>
                  <td>${leaseCell(r)}</td>
                  <td><span class="badge badge--${tone}">${label}</span></td>
                </tr>
                ${r.problems.length || r.notes.length || r.duplicate || tidied.has(r.line) ? html`
                  <tr class="import-notes ${r.problems.length ? 'is-problem' : r.duplicate ? 'is-duplicate' : ''}"><td></td><td colspan="4">
                    ${r.duplicate ? dupBox(r) : ''}
                    ${r.problems.map((p, pi) => html`
                      <p class="import-problem">${icon('alert', 13)} ${p}</p>
                      ${r.problemFixes?.[pi]?.length ? html`<div class="import-fixes"><span class="meta">Fix:</span>${r.problemFixes[pi].map((f, fi) => html`<button class="btn btn--secondary btn--xs" type="button" data-fix="${r.line}|${pi}|${fi}">${f.label}</button>`)}</div>` : ''}`)}
                    ${r.problems.length ? html`<div class="import-fixes"><button class="btn btn--ghost btn--xs" type="button" data-fix-skip="${r.line}">Leave this row out</button></div>` : ''}
                    ${(tidied.get(r.line) || []).map((n) => html`<p class="import-tidied">${icon('check', 13)} Reformatted ${n}</p>`)}
                    ${r.notes.map((n) => html`<p class="meta">${n}</p>`)}
                  </td></tr>` : ''}`;
            })}
          </tbody>
        </table>
      </div>`);
    mount(foot, html`
      <button class="btn btn--ghost" type="button" data-again>Choose another file</button>
      ${c.problems ? html`<button class="btn btn--secondary" type="button" data-fix-list>${icon('download', 15)} Rows to fix</button>` : ''}
      ${newProperty ? html`<button class="btn btn--ghost" type="button" data-back-details>Back to the details</button>` : ''}
      <button class="btn btn--primary" type="button" data-run ${c.ready || newProperty ? '' : 'disabled'}>${newProperty ? `Create ${property.name}${c.ready ? ` and ${pluralize(c.ready, 'row')}` : ''}` : `Import ${pluralize(c.ready, 'row')}`}</button>`);
  }

  /** The original cells of these rows plus what to fix, as a CSV to correct and import again. */
  function downloadFixList(items) {
    const headerAt = sheet.findIndex((r) => r.some((cell) => /unit|room/i.test(cell)));
    const headings = sheet[headerAt] || IMPORT_COLUMNS.map(([, h]) => h);
    const columns = [...headings.map((h, i) => ({ label: h || `Column ${i + 1}`, value: (x) => x.cells[i] ?? '' })), { label: 'What to fix', value: (x) => x.why }];
    downloadCSV(`${slug(property.name)}-rows-to-fix.csv`, columns, items.map(({ line, why }) => ({ cells: sheet[line - 1] || [], why })));
  }

  /* ---- Step 3: import ---- */
  async function run() {
    if (busy) return;
    busy = true;
    const ready = plan.rows.filter((r) => !r.problems.length && !r.skip);
    if (newProperty && !property.id) {
      mount(foot, '');
      mount(body, html`<div class="import-progress"><p>Creating ${property.name}…</p><span class="import-progress__bar"><i style="width:2%"></i></span></div>`);
      try {
        property = await repo.createProperty(orgId, { ownershipType: 'company', ...details, ...checkNewProperty(orgId, details), setup: { layout: 'empty' } });
      } catch (e) {
        busy = false;
        showDetails({ details, found: true }, e);
        return;
      }
    }
    const made = new Map(); // phone → tenant id created in this import
    const madeUnits = new Map(); // row → unit id created in this import
    const madeRooms = new Map(); // room → { bed letter → bed id } created in this import
    const madeBuildings = new Map(); // building name → id created in this import
    const madeFloors = new Map(); // `${buildingId}|${level}` → floor id created in this import
    const added = []; // new tenants, to send their portal links
    const done = { buildings: 0, floors: 0, units: 0, tenants: 0, leases: 0, rows: 0, variants: 0 };
    // Variants first: the kinds of the new units (existing ones are reused).
    const variantIds = new Map((plan.variants || []).filter((v) => v.id).map((v) => [v.key, v.id]));
    const variantOf = async (key) => {
      if (!key) return '';
      if (!variantIds.has(key)) {
        const v = plan.variants.find((x) => x.key === key);
        try {
          const made = await repo.createVariant(property.id, { name: v.name, unitType: v.unitType, bedSpaces: v.bedSpaces || '', rent: v.rent ?? '', rentFrequency: v.rentFrequency, count: 0 });
          variantIds.set(key, made.id);
          done.variants += 1;
        } catch { variantIds.set(key, ''); } // the units are still added, without a variant
      }
      return variantIds.get(key);
    };
    const placeOf = async (u) => {
      let buildingId = u.buildingId || '';
      if (!buildingId && u.newBuilding) {
        const k = u.newBuilding.toLowerCase();
        if (!madeBuildings.has(k)) { madeBuildings.set(k, (await repo.createBuilding(property.id, { name: u.newBuilding, floors: 0 })).id); done.buildings += 1; }
        buildingId = madeBuildings.get(k);
      }
      let floorId = u.floorId || '';
      if (!floorId && u.newFloor && buildingId) {
        const k = `${buildingId}|${u.newFloor.level}`;
        if (!madeFloors.has(k)) { madeFloors.set(k, (await repo.createFloor({ buildingId, level: u.newFloor.level, name: u.newFloor.name })).id); done.floors += 1; }
        floorId = madeFloors.get(k);
      }
      return { buildingId, floorId };
    };
    const failed = [];
    mount(foot, '');
    for (let i = 0; i < ready.length; i += 1) {
      const r = ready[i];
      mount(body, html`<div class="import-progress"><p>Importing row ${i + 1} of ${ready.length}…</p><span class="import-progress__bar"><i style="width:${Math.round((i / ready.length) * 100)}%"></i></span></div>`);
      try {
        let unitId = r.unit.action === 'same' ? madeUnits.get(r.unit.line) : r.unit.action === 'bed' ? madeRooms.get(r.unit.room.toLowerCase())?.[r.unit.bed] : r.unit.id;
        if (r.unit.action === 'bed' && !unitId) throw new Error(`Row ${r.unit.line}, which adds room ${r.unit.room}, wasn’t imported.`);
        if (r.unit.action === 'same' && !unitId) throw new Error(`Row ${r.unit.line}, which adds ${r.unit.label}, wasn’t imported.`);
        if (r.unit.action === 'new') {
          const place = await placeOf(r.unit);
          const variantId = await variantOf(r.unit.variantKey);
          const u = await repo.createUnit(property.id, { label: r.unit.bedSpaces ? r.unit.room : r.unit.label, type: r.unit.type, rent: r.unit.rent, rentFrequency: r.unit.rentFrequency, status: 'vacant', bedSpaces: r.unit.bedSpaces || '', variantId, ...place });
          unitId = u.id;
          if (r.unit.bedSpaces) {
            const beds = Object.fromEntries((u.bedIds || []).map((b) => [b.bed, b.id]));
            madeRooms.set(r.unit.room.toLowerCase(), beds);
            unitId = beds[r.unit.bed] || u.id;
            done.beds = (done.beds || 0) + (u.bedIds || []).length;
            done.rooms = (done.rooms || 0) + 1;
          }
          madeUnits.set(r.line, u.id);
          r.unit = { ...r.unit, action: 'existing', id: u.id };
          done.units += 1;
        }
        let tenantId = r.tenant?.id || made.get(r.tenant?.phone);
        if (r.tenant && !tenantId) {
          const t = await repo.createTenant(orgId, r.tenant.input);
          tenantId = t.id;
          made.set(r.tenant.phone, t.id);
          done.tenants += 1;
          added.push(t);
        }
        if (r.lease) {
          const lease = await repo.createLease(orgId, { tenantId, unitId, ...r.lease.input });
          done.leases += 1;
          if (r.lease.payment) {
            try {
              await repo.recordImportedPayment(orgId, lease.id, r.lease.payment);
              done.payments = (done.payments || 0) + 1;
            } catch (e) {
              failed.push({ line: r.line, why: `The lease was added, but the rent already paid wasn’t recorded (${e?.message || 'error'}). Record it on the Payments page.` });
            }
          }
        }
        done.rows += 1;
      } catch (e) {
        failed.push({ line: r.line, why: e?.message || 'Could not be saved.' });
      }
    }
    busy = false;
    const problems = plan.rows.filter((r) => r.problems.length).map((r) => ({ line: r.line, why: r.problems.join(' ') }));
    const toFix = [...failed, ...problems].sort((a, b) => a.line - b.line);
    mount(body, html`
      <div class="import-done">
        <span class="import-done__icon">${icon('checkCircle', 28)}</span>
        <h3>${newProperty ? `${property.name} is ready` : `Imported ${pluralize(done.rows, 'row')}`}</h3>
        <p class="meta">${[done.buildings && pluralize(done.buildings, 'building'), done.floors && pluralize(done.floors, 'floor'), done.rooms && `${pluralize(done.rooms, 'room')} with ${pluralize(done.beds, 'bed')}`, (done.units - (done.rooms || 0) > 0 || !done.rooms) && pluralize(done.units - (done.rooms || 0), 'unit'), pluralize(done.tenants, 'tenant'), pluralize(done.leases, 'lease'), done.variants && pluralize(done.variants, 'variant')].filter(Boolean).join(' · ')} added to ${property.name}.${done.payments ? ` Rent already paid recorded on ${pluralize(done.payments, 'lease')}, with receipts.` : ''}</p>
        ${failed.length ? html`<div class="import-failed">${failed.map((f) => html`<p class="import-problem">${icon('alert', 13)} Row ${f.line}: ${f.why}</p>`)}</div>` : ''}
        ${toFix.length ? html`<p class="meta">${pluralize(toFix.length, 'row')} still ${toFix.length === 1 ? 'needs' : 'need'} fixing. Download them, correct them and import that file.</p>` : ''}
      </div>`);
    mount(foot, html`
      ${added.length && repo.portalAvailable() ? html`<button class="btn btn--secondary" type="button" data-portal-links>${icon('message', 15)} Send portal links</button>` : ''}
      ${toFix.length ? html`<button class="btn btn--secondary" type="button" data-fix-done>${icon('download', 15)} Rows to fix</button>` : ''}
      ${newProperty ? html`<a class="btn btn--primary" href="#/properties/${property.id}" data-modal-close>Open ${property.name}</a>` : html`<button class="btn btn--primary" type="button" data-modal-close>Done</button>`}`);
    dialog.element.querySelector('[data-portal-links]')?.addEventListener('click', () => openPortalLinkList(added));
    dialog.element.querySelector('[data-fix-done]')?.addEventListener('click', () => downloadFixList(toFix));
    if (newProperty) toast({ title: `${property.name} created`, text: done.rows ? `${pluralize(done.rows, 'row')} imported` : 'Add its units from the property page.', tone: 'success' });
    else if (done.rows) toast({ title: `Imported ${pluralize(done.rows, 'row')}`, text: property.name, tone: 'success' });
    onDone?.(done);
  }

  /* ---- Events ---- */
  dialog.element.addEventListener('click', (event) => {
    if (event.target.closest('[data-template]')) {
      if (newProperty) download(writeXlsx(newPropertyTemplate()), 'new-property-import.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      else download(writeXlsx(importTemplate(property.id)), `${slug(property.name)}-import.xlsx`, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    } else if (event.target.closest('[data-again]')) {
      sheet = null; plan = null; onlyProblems = false; details = {}; showStart();
    } else if (event.target.closest('[data-details-next]')) {
      detailsNext();
    } else if (event.target.closest('[data-back-details]')) {
      showDetails({ details, found: true });
    } else if (event.target.closest('[data-fix-list]')) {
      downloadFixList(plan.rows.filter((r) => r.problems.length).map((r) => ({ line: r.line, why: r.problems.join(' ') })));
    } else if (event.target.closest('[data-fix]')) {
      const [line, pi, fi] = event.target.closest('[data-fix]').dataset.fix.split('|').map(Number);
      const fix = plan.rows.find((r) => r.line === line)?.problemFixes?.[pi]?.[fi];
      if (fix) { sheet = applyImportFix(sheet, line, fix.set); replan(); }
    } else if (event.target.closest('[data-fix-skip]')) {
      sheet = applyImportFix(sheet, Number(event.target.closest('[data-fix-skip]').dataset.fixSkip), null);
      replan();
    } else if (event.target.closest('[data-fix-all]')) {
      // A fix can make the next one possible (a readable start date lets FIE suggest the end): a few rounds.
      let applied = 0;
      for (let round = 0; round < 4; round += 1) {
        const all = firstFixes();
        if (!all.length) break;
        for (const f of all) sheet = applyImportFix(sheet, f.line, f.set);
        applied += all.length;
        plan = planImport(target(), sheet, { choices });
      }
      showPreview();
      toast({ tone: 'success', title: `${pluralize(applied, 'fix', 'fixes')} applied`, text: plan.counts.problems ? `${pluralize(plan.counts.problems, 'row')} still need you.` : 'Every row is ready.' });
    } else if (event.target.closest('[data-run]')) {
      run();
    }
  });
  dialog.element.addEventListener('change', (event) => {
    if (event.target.matches('[data-file]')) takeFile(event.target.files?.[0]);
    else if (event.target.matches('[data-only-problems]')) { onlyProblems = event.target.checked; showPreview(); }
    else if (event.target.matches('[data-dup]')) {
      choices[event.target.dataset.dup] = event.target.value;
      plan = planImport(target(), sheet, { choices });
      showPreview();
    }
  });
  dialog.element.addEventListener('dragover', (event) => {
    if (!event.target.closest('[data-drop]')) return;
    event.preventDefault();
    event.target.closest('[data-drop]').classList.add('is-over');
  });
  dialog.element.addEventListener('dragleave', (event) => event.target.closest('[data-drop]')?.classList.remove('is-over'));
  dialog.element.addEventListener('drop', (event) => {
    if (!event.target.closest('[data-drop]')) return;
    event.preventDefault();
    takeFile(event.dataTransfer?.files?.[0]);
  });

  showStart();
  return dialog;
}

/** Whether this person can import into a property (units, tenants and leases). */
export const canImport = () => repo.can('properties', 'manage') && repo.can('tenants', 'manage') && repo.can('leases', 'manage');

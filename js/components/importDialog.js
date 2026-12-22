/**
 * Import from Excel: download the template, choose a filled-in file, check
 * the preview row by row, then import the rows that are ready. Saving goes
 * through the repository (the same permission checks and audit log as the
 * forms); nothing is saved before Import is chosen.
 */

import { html, mount } from '../utils/dom.js';
import { money, pluralize, date } from '../utils/format.js';
import * as repo from '../services/repository.js';
import { importTemplate, planImport, IMPORT_COLUMNS } from '../services/importService.js';
import { readSpreadsheet, writeXlsx } from '../utils/xlsx.js';
import { downloadCSV } from '../utils/csv.js';
import { openModal } from './modal.js';
import { icon } from './icons.js';
import { toast } from './toast.js';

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

export function openImportDialog({ property, orgId, onDone }) {
  let sheet = null; // rows of the chosen file
  let plan = null;
  let fileName = '';
  let busy = false;
  let onlyProblems = false;
  let choices = {}; // duplicate rows: what to do with each ({ [row]: option })

  const dialog = openModal({
    title: 'Import from Excel',
    subtitle: `Units, tenants and leases for ${property.name}`,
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
            <p class="meta">An Excel sheet with every unit already in ${property.name}. Fill in who lives where, and add rows for units that aren’t in FIE yet.</p>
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
      sheet = await readSpreadsheet(await file.arrayBuffer(), file.name);
      choices = {};
      plan = planImport(property.id, sheet, { choices });
      if (plan.error) { showStart(plan.error); return; }
      if (!plan.rows.length) { showStart('The sheet has no rows under its headings.'); return; }
      showPreview();
    } catch (e) {
      showStart(e?.message || 'FIE couldn’t read that file. Save it as .xlsx or .csv and try again.');
    }
  }

  /* ---- Step 2: preview ---- */
  const statusOf = (r) => (r.problems.length ? ['danger', 'Fix'] : r.skip ? ['plain', 'Skipped'] : r.duplicate ? ['warning', 'Duplicate'] : ['success', 'Ready']);
  const unitCell = (r) => (r.unit ? html`<b>${r.unit.label}</b><small>${r.unit.action === 'new' ? `New · ${r.unit.placement}` : r.unit.action === 'same' ? `Same as row ${r.unit.line}` : r.unit.placement}</small>` : r.label ? html`<b>${r.label}</b>` : html`<small class="meta">—</small>`);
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
    const { input, dueNow } = r.lease;
    return html`<b>${money(input.rent)}</b><small>${date(input.startDate)} to ${date(input.endDate)}</small>${dueNow.count ? html`<small class="import-due">${pluralize(dueNow.count, 'charge')} already due · ${money(dueNow.amount)}</small>` : ''}`;
  };

  function showPreview() {
    const c = plan.counts;
    // Rows with nothing to do (a unit listed in the template, left empty) are counted, not listed.
    const rows = plan.rows.filter((r) => (onlyProblems ? r.problems.length || r.duplicate : !r.skip || r.duplicate));
    mount(body, html`
      <div class="import-summary">
        <span class="badge badge--success">${c.ready} ready</span>
        ${c.problems ? html`<span class="badge badge--danger">${c.problems} to fix</span>` : ''}
        ${c.duplicates ? html`<span class="badge badge--warning">${pluralize(c.duplicates, 'duplicate')}</span>` : ''}
        ${c.skipped ? html`<span class="meta">${pluralize(c.skipped, 'row')} with nothing to do</span>` : ''}
        <span class="meta import-file">${fileName}</span>
      </div>
      ${c.ready ? html`<p class="import-will">Importing will add ${[
        c.newBuildings && pluralize(c.newBuildings, 'building'),
        c.newFloors && pluralize(c.newFloors, 'floor'),
        c.newUnits && pluralize(c.newUnits, 'unit'),
        c.newTenants && pluralize(c.newTenants, 'tenant'),
        c.leases && pluralize(c.leases, 'lease'),
      ].filter(Boolean).join(', ') || 'nothing new'}.${c.dueNow ? html` <b>${money(c.dueNow)}</b> of rent will show as already due: check “Rent paid up to” if some of it is paid.` : ''}</p>` : ''}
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
                ${r.problems.length || r.notes.length || r.duplicate ? html`
                  <tr class="import-notes ${r.problems.length ? 'is-problem' : r.duplicate ? 'is-duplicate' : ''}"><td></td><td colspan="4">
                    ${r.duplicate ? dupBox(r) : ''}
                    ${r.problems.map((p) => html`<p class="import-problem">${icon('alert', 13)} ${p}</p>`)}
                    ${r.notes.map((n) => html`<p class="meta">${n}</p>`)}
                  </td></tr>` : ''}`;
            })}
          </tbody>
        </table>
      </div>`);
    mount(foot, html`
      <button class="btn btn--ghost" type="button" data-again>Choose another file</button>
      ${c.problems ? html`<button class="btn btn--secondary" type="button" data-fix-list>${icon('download', 15)} Rows to fix</button>` : ''}
      <button class="btn btn--primary" type="button" data-run ${c.ready ? '' : 'disabled'}>Import ${pluralize(c.ready, 'row')}</button>`);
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
    const made = new Map(); // phone → tenant id created in this import
    const madeUnits = new Map(); // row → unit id created in this import
    const madeBuildings = new Map(); // building name → id created in this import
    const madeFloors = new Map(); // `${buildingId}|${level}` → floor id created in this import
    const done = { buildings: 0, floors: 0, units: 0, tenants: 0, leases: 0, rows: 0 };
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
        let unitId = r.unit.action === 'same' ? madeUnits.get(r.unit.line) : r.unit.id;
        if (r.unit.action === 'same' && !unitId) throw new Error(`Row ${r.unit.line}, which adds ${r.unit.label}, wasn’t imported.`);
        if (r.unit.action === 'new') {
          const place = await placeOf(r.unit);
          const u = await repo.createUnit(property.id, { label: r.unit.label, type: r.unit.type, rent: r.unit.rent, rentFrequency: r.unit.rentFrequency, status: 'vacant', ...place });
          unitId = u.id;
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
        }
        if (r.lease) {
          await repo.createLease(orgId, { tenantId, unitId, ...r.lease.input });
          done.leases += 1;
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
        <h3>Imported ${pluralize(done.rows, 'row')}</h3>
        <p class="meta">${[done.buildings && pluralize(done.buildings, 'building'), done.floors && pluralize(done.floors, 'floor'), pluralize(done.units, 'unit'), pluralize(done.tenants, 'tenant'), pluralize(done.leases, 'lease')].filter(Boolean).join(' · ')} added to ${property.name}.</p>
        ${failed.length ? html`<div class="import-failed">${failed.map((f) => html`<p class="import-problem">${icon('alert', 13)} Row ${f.line}: ${f.why}</p>`)}</div>` : ''}
        ${toFix.length ? html`<p class="meta">${pluralize(toFix.length, 'row')} still ${toFix.length === 1 ? 'needs' : 'need'} fixing. Download them, correct them and import that file.</p>` : ''}
      </div>`);
    mount(foot, html`
      ${toFix.length ? html`<button class="btn btn--secondary" type="button" data-fix-done>${icon('download', 15)} Rows to fix</button>` : ''}
      <button class="btn btn--primary" type="button" data-modal-close>Done</button>`);
    dialog.element.querySelector('[data-fix-done]')?.addEventListener('click', () => downloadFixList(toFix));
    if (done.rows) toast({ title: `Imported ${pluralize(done.rows, 'row')}`, text: property.name, tone: 'success' });
    onDone?.(done);
  }

  /* ---- Events ---- */
  dialog.element.addEventListener('click', (event) => {
    if (event.target.closest('[data-template]')) {
      download(writeXlsx(importTemplate(property.id)), `${slug(property.name)}-import.xlsx`, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    } else if (event.target.closest('[data-again]')) {
      sheet = null; plan = null; onlyProblems = false; showStart();
    } else if (event.target.closest('[data-fix-list]')) {
      downloadFixList(plan.rows.filter((r) => r.problems.length).map((r) => ({ line: r.line, why: r.problems.join(' ') })));
    } else if (event.target.closest('[data-run]')) {
      run();
    }
  });
  dialog.element.addEventListener('change', (event) => {
    if (event.target.matches('[data-file]')) takeFile(event.target.files?.[0]);
    else if (event.target.matches('[data-only-problems]')) { onlyProblems = event.target.checked; showPreview(); }
    else if (event.target.matches('[data-dup]')) {
      choices[event.target.dataset.dup] = event.target.value;
      plan = planImport(property.id, sheet, { choices });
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

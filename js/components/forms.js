/**
 * Workflow dialogs: log maintenance. (Recording payments is the five-step
 * workflow in financeForms.js.)
 * (Property, building, floor and unit forms live in propertyForm.js and
 * structureForms.js.)
 *
 * Inline validation (on blur and on submit). Each write goes through the
 * repository, which keeps demonstration data in this browser only.
 */

import { html, $ } from '../utils/dom.js';
import { openModal } from './modal.js';
import { toast } from './toast.js';
import { field, bindValidation, setBusy, demoNotice } from './formKit.js';
import * as repo from '../services/repository.js';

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
        <label class="row gap-2" data-blocks-row style="align-items:flex-start;cursor:pointer;margin-bottom:12px" hidden>
          <input type="checkbox" name="blocksOccupancy" style="margin-top:3px">
          <span><strong>Take this unit off the market until it’s fixed</strong><span class="meta" style="display:block">It shows as Under maintenance and can’t be let; it becomes available again when the issue is resolved. A unit with a current tenant stays occupied.</span></span>
        </label>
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

  const blocksRow = $('[data-blocks-row]', form);
  const syncBlocks = () => {
    blocksRow.hidden = !form.elements.unitId.value;
    if (blocksRow.hidden) form.elements.blocksOccupancy.checked = false;
  };
  if (propertyId) form.elements.propertyId.value = propertyId;
  await loadUnits(unitId);
  syncBlocks();
  form.elements.propertyId.addEventListener('change', async () => { await loadUnits(); syncBlocks(); });
  form.elements.unitId.addEventListener('change', syncBlocks);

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


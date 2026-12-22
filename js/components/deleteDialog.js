/**
 * Permanent delete with an honest confirmation.
 *
 * deleteWithConfirm(kind, id, name, { onDone, confirmText }) asks the service what the
 * delete takes with it, lists that in the dialog, and — when live tenancies
 * or money records are involved — asks for the name to be typed first.
 * Archive remains the reversible option; this cannot be undone.
 */

import { html } from '../utils/dom.js';
import { money, pluralize } from '../utils/format.js';
import * as repo from '../services/repository.js';
import { icon } from './icons.js';
import { openModal } from './modal.js';
import { toast } from './toast.js';

const NOUN = {
  property: 'property', building: 'building', floor: 'floor', unit: 'unit', room: 'room', variant: 'variant',
  tenant: 'tenant', lease: 'lease', maintenance: 'request',
};

function impactLines(kind, impact) {
  const lines = [];
  if (impact.buildings) lines.push(pluralize(impact.buildings, 'building'));
  if (impact.floors) lines.push(pluralize(impact.floors, 'floor'));
  if (impact.units) lines.push(kind === 'room' ? `${pluralize(impact.units, 'bed')} (${impact.units === 1 ? 'its unit' : 'each its own unit'})` : pluralize(impact.units, 'room / unit', 'rooms / units'));
  if (impact.variants) lines.push(pluralize(impact.variants, 'variant'));
  if (impact.leases) lines.push(`${pluralize(impact.leases, 'lease')}${impact.currentLeases ? ` (${impact.currentLeases} current or upcoming)` : ''}`);
  if (impact.charges) lines.push(pluralize(impact.charges, 'rent charge'));
  if (impact.payments) lines.push(`${pluralize(impact.payments, 'confirmed payment')} (${money(impact.paidAmount)}) and their receipts`);
  if (impact.deposits) lines.push(`${pluralize(impact.deposits, 'security deposit')}${impact.depositHeld ? ` (${money(impact.depositHeld)} still held for the tenant)` : ''}`);
  if (impact.expenses) lines.push(pluralize(impact.expenses, 'expense record'));
  if (impact.maintenance) lines.push(pluralize(impact.maintenance, 'maintenance request'));
  if (impact.documents) lines.push(pluralize(impact.documents, 'document record'));
  return lines;
}

const NOTES = {
  property: 'Tenants stay in your tenant list; only their tenancies here are removed.',
  building: 'Units directly under the property and in other buildings are not affected.',
  floor: 'Other floors of the building are not affected.',
  unit: 'Its tenants stay in your tenant list; only their tenancies of this unit are removed.',
  room: 'Its tenants stay in your tenant list; only their tenancies of these beds are removed.',
  variant: 'Units made from this variant keep their details.',
  tenant: 'Units they rented become vacant.',
  lease: 'If the lease is running, the unit becomes vacant. To keep the financial history, end or cancel the lease instead.',
  maintenance: '',
};

/** Resolves true once deleted, false if cancelled or refused. */
export async function deleteWithConfirm(kind, id, name, { onDone, confirmText = name } = {}) {
  let impact;
  try {
    impact = await repo.deletionImpact(kind, id);
  } catch (error) {
    toast({ title: 'Can’t delete', text: error.message, tone: 'warning' });
    return false;
  }
  const lines = impactLines(kind, impact);
  const mustType = impact.serious;
  const noun = NOUN[kind] || 'record';

  return new Promise((resolve) => {
    let done = false;
    const dialog = openModal({
      title: `Delete ${name}?`,
      body: html`
        <div class="notice notice--danger" role="note" style="margin-bottom:14px">${icon('alert', 16)}<span>This permanently removes the ${noun}${lines.length ? ' and everything listed below' : ''}. It can’t be undone.${['property', 'building', 'floor', 'unit', 'variant', 'tenant'].includes(kind) ? ' To hide it but keep its history, archive it instead.' : ''}</span></div>
        ${impact.leaseIsCurrent ? html`<p class="muted" style="margin-bottom:10px"><strong>This lease is current or upcoming.</strong> To end a tenancy and keep the record, use “End early” or “Cancel lease”.</p>` : ''}
        ${lines.length ? html`
          <p class="muted" style="margin-bottom:6px">Also deleted:</p>
          <ul class="delete-impact" style="margin:0 0 12px 18px;list-style:disc">${lines.map((l) => html`<li>${l}</li>`)}</ul>` : ''}
        ${NOTES[kind] ? html`<p class="meta" style="margin-bottom:12px">${NOTES[kind]}</p>` : ''}
        ${mustType ? html`
          <label class="field" style="display:block">
            <span class="field__label" style="display:block;margin-bottom:6px">Type <strong>${confirmText}</strong> to confirm</span>
            <input class="input" data-delete-confirm autocomplete="off" spellcheck="false" autofocus>
          </label>` : ''}`,
      footer: html`
        <button class="btn btn--ghost" type="button" data-modal-close>Cancel</button>
        <button class="btn btn--danger" type="button" data-delete ${mustType ? 'disabled' : ''}>${icon('trash', 15)} Delete ${noun}</button>`,
      onClose: () => { if (!done) resolve(false); },
    });

    const button = dialog.element.querySelector('[data-delete]');
    const input = dialog.element.querySelector('[data-delete-confirm]');
    const matches = () => !input || input.value.trim().toLowerCase() === String(confirmText).trim().toLowerCase();
    input?.addEventListener('input', () => { button.disabled = !matches(); });
    input?.addEventListener('keydown', (event) => { if (event.key === 'Enter' && matches()) button.click(); });

    button.addEventListener('click', async () => {
      if (!matches()) return;
      button.disabled = true;
      button.classList.add('is-busy');
      try {
        await repo.deleteRecord(kind, id);
        done = true;
        dialog.close();
        toast({ title: `${name} deleted`, tone: 'success' });
        onDone?.();
        resolve(true);
      } catch (error) {
        button.disabled = false;
        button.classList.remove('is-busy');
        toast({ title: 'Not deleted', text: error.message, tone: 'warning', duration: 6000 });
      }
    });
  });
}

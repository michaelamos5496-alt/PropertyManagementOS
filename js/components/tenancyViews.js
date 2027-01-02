/**
 * Shared tenancy views: the tenancy card (one current or upcoming lease),
 * the lease history table and the renew / end actions they carry.
 * Used by the tenant profile, lease, property and unit pages.
 */

import { html, delegate } from '../utils/dom.js';
import { money, date, pluralize } from '../utils/format.js';
import { icon } from './icons.js';
import { meter, statusBadge, LEASE_STATUS } from './ui.js';
import { openRenewLeaseForm, openTerminateLeaseForm, openLeaseStatusDialog } from './tenancyForms.js';
import { can } from '../services/repository.js';
import { termLabel } from '../services/rentSchedule.js';
import { unitName } from '../utils/unitName.js';

/** The tenancy card for one current or upcoming lease. */
/** Lease link, or the unit's page for roles that can't open leases. */
const leaseHref = (l) => (can('leases') ? `#/leases/${l.id}` : `#/properties/${l.propertyId}/units/${l.unitId}`);

export function tenancyCard(l, { showTenant = false, editable = true } = {}) {
  const upcoming = l.status === 'upcoming';
  return html`
    <div class="tenancy">
      <div class="tenancy__head">
        <div>
          <a class="h3" href="${leaseHref(l)}">${showTenant ? l.tenantName : `${unitName(l.unitLabel)}`}</a>
          <div class="meta"><a href="#/properties/${l.propertyId}">${l.propertyName}</a>${showTenant ? ` · ${unitName(l.unitLabel)}` : ` · ${l.placement}`}</div>
        </div>
        ${statusBadge(LEASE_STATUS, l.status)}
      </div>
      <div class="tenancy__dates">
        <span>${date(l.startDate)}</span>
        <span class="tenancy__bar">${meter(l.progress, { label: 'Lease progress' })}</span>
        <span>${date(l.lastDay)}</span>
      </div>
      <p class="meta">${upcoming ? `Starts in ${pluralize(l.daysToStart, 'day')}` : l.status === 'notice' ? `Ending early: last day in ${pluralize(l.daysLeft, 'day')}` : `${pluralize(l.daysLeft, 'day')} left`} · ${termLabel(l, 'term')}${l.renewedToId ? ' · renewal signed' : ''}</p>
      <dl class="kv" style="margin-top:12px">
        ${can('finance') || can('leases') ? html`<dt>Rent</dt><dd class="num">${money(l.rent)} <span class="subtle">${l.frequencyLabel.toLowerCase()}</span></dd>` : ''}
        ${can('finance') ? html`<dt>Deposit held</dt><dd class="num">${money(l.deposit)}</dd>` : ''}
        <dt>Rent due on</dt><dd>Day ${l.paymentDay || 1}</dd>
      </dl>
      ${editable && can('leases') ? html`
        <div class="row gap-2" style="margin-top:16px;flex-wrap:wrap">
          <a class="btn btn--secondary btn--sm" href="#/leases/${l.id}">${icon('lease', 14)} Open lease</a>
          ${l.canRenew && can('leases', 'manage') ? html`<button class="btn btn--secondary btn--sm" type="button" data-renew="${l.id}">${icon('refresh', 14)} Renew</button>` : ''}
          ${can('leases', 'manage') ? html`<button class="btn btn--ghost btn--sm" type="button" data-lease-status="${l.id}">${icon('sliders', 14)} Change status</button>` : ''}
        </div>` : ''}
    </div>`;
}

/** Table of leases, newest first; rows open the lease. */
export function leaseHistoryTable(leases, { showTenant = false, showUnit = true } = {}) {
  return html`
    <div class="table-wrap" style="margin:0">
      <table class="table">
        <thead><tr>
          ${showTenant ? html`<th scope="col">Tenant</th>` : ''}
          ${showUnit ? html`<th scope="col">Property · unit</th>` : ''}
          <th scope="col">Start</th><th scope="col">End</th><th scope="col" class="is-num">Term</th><th scope="col" class="is-num">Rent</th><th scope="col">Status</th>
        </tr></thead>
        <tbody>
          ${leases.map((l) => html`
            <tr data-href="${leaseHref(l)}" tabindex="0">
              ${showTenant ? html`<td><a class="table__primary" href="${leaseHref(l)}">${l.tenantName}</a></td>` : ''}
              ${showUnit ? html`<td><a class="table__primary" href="${leaseHref(l)}">${l.propertyName}</a><span class="table__sub">${unitName(l.unitLabel)}</span></td>` : ''}
              <td>${date(l.startDate)}</td>
              <td>${l.status === 'cancelled' ? html`${date(l.endDate)}<span class="table__sub">never started</span>` : html`${date(l.lastDay)}${l.terminatedOn ? html`<span class="table__sub">agreed ${date(l.endDate)}</span>` : ''}`}</td>
              <td class="is-num">${termLabel(l, 'short')}</td>
              <td class="is-num">${money(l.rent, { whole: true })}<span class="table__sub">${l.frequencyLabel.toLowerCase()}</span></td>
              <td>${statusBadge(LEASE_STATUS, l.status)}${l.terminationReason ? html`<span class="table__sub">${l.terminationReason}</span>` : l.renewedFromId ? html`<span class="table__sub">Renewal</span>` : ''}</td>
            </tr>`)}
        </tbody>
      </table>
    </div>`;
}

export function bindLeaseActions(root, cleanup, findLease, { rows = true } = {}) {
  cleanup.add(delegate(root, 'click', '[data-renew]', (_e, el) => { const l = findLease(el.dataset.renew); if (l) openRenewLeaseForm({ lease: l }); }));
  cleanup.add(delegate(root, 'click', '[data-terminate]', (_e, el) => { const l = findLease(el.dataset.terminate); if (l) openTerminateLeaseForm({ lease: l }); }));
  cleanup.add(delegate(root, 'click', '[data-lease-status]', (_e, el) => { const l = findLease(el.dataset.leaseStatus); if (l) openLeaseStatusDialog({ lease: l }); }));
  if (!rows) return;
  cleanup.add(delegate(root, 'click', 'tr[data-href]', (event, row) => { if (!event.target.closest('a, button')) window.location.hash = row.dataset.href; }));
  cleanup.add(delegate(root, 'keydown', 'tr[data-href]', (event, row) => { if (event.key === 'Enter') window.location.hash = row.dataset.href; }));
}


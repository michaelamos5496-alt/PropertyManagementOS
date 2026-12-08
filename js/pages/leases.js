/**
 * Leases — every tenancy agreement, soonest-ending first.
 */

import { html, mount, $, delegate, createCleanup } from '../utils/dom.js';
import { money, date, pluralize } from '../utils/format.js';
import * as repo from '../services/repository.js';
import { emptyState, statusBadge, LEASE_STATUS } from '../components/ui.js';
import { config } from '../config.js';

const FILTERS = [
  { id: 'all', label: 'All leases' },
  { id: 'expiring', label: 'Expiring soon' },
  { id: 'active', label: 'Active' },
];

export default async function leasesPage(ctx) {
  const { orgId, query } = ctx;
  const leases = await repo.listLeases(orgId);
  let filter = FILTERS.some((f) => f.id === query.filter) ? query.filter : 'all';

  const expiring = leases.filter((l) => l.status === 'expiring');
  const rentAtRisk = expiring.reduce((s, l) => s + l.rent, 0);
  const deposits = leases.reduce((s, l) => s + l.deposit, 0);

  function table() {
    const rows = leases.filter((l) => filter === 'all' || l.status === filter);
    if (!rows.length) return html`<div class="card">${emptyState({ iconName: 'lease', title: 'No leases in this view' })}</div>`;
    return html`
      <div class="card card--flush">
        <div class="table-wrap" style="margin:0">
          <table class="table">
            <thead><tr><th scope="col">Tenant</th><th scope="col">Property · unit</th><th scope="col">Start</th><th scope="col">End</th><th scope="col" class="is-num">Days left</th><th scope="col" class="is-num">Monthly rent</th><th scope="col" class="is-num">Deposit</th><th scope="col">Status</th></tr></thead>
            <tbody>
              ${rows.map((l) => html`
                <tr data-href="#/properties/${l.propertyId}?tab=leases">
                  <td class="table__primary">${l.tenantName}</td>
                  <td><a href="#/properties/${l.propertyId}">${l.propertyName}</a><span class="table__sub">Unit ${l.unitLabel} · ${l.termMonths}-month term</span></td>
                  <td>${date(l.startDate)}</td>
                  <td>${date(l.endDate)}</td>
                  <td class="is-num ${l.daysLeft <= 30 ? 'text-danger' : ''}">${l.daysLeft}</td>
                  <td class="is-num">${money(l.rent, { whole: true })}</td>
                  <td class="is-num">${money(l.deposit, { whole: true })}</td>
                  <td>${statusBadge(LEASE_STATUS, l.status)}</td>
                </tr>`)}
            </tbody>
          </table>
        </div>
      </div>`;
  }

  return {
    title: 'Leases',
    breadcrumbs: [{ label: 'Overview', href: '#/' }, { label: 'Leases' }],
    html: html`
      <section class="page-head">
        <div>
          <p class="page-head__meta">${pluralize(leases.length, 'lease')} · ${expiring.length} ending within ${config.leaseExpiryWindowDays} days</p>
          <h1 class="display page-head__title">Leases</h1>
          <p class="page-head__lede">Tenancy agreements, renewal windows and deposits held.</p>
        </div>
      </section>
      <div class="summary-row" data-swipe="tiles" data-swipe-label="Summary">
        <div class="card stat-tile"><div class="stat-tile__label">Active leases</div><div class="stat-tile__value figure num">${leases.length}</div></div>
        <div class="card stat-tile"><div class="stat-tile__label">Expiring in ${config.leaseExpiryWindowDays} days</div><div class="stat-tile__value figure num">${expiring.length}</div></div>
        <div class="card stat-tile"><div class="stat-tile__label">Monthly rent up for renewal</div><div class="stat-tile__value figure num">${money(rentAtRisk, { whole: true })}</div></div>
        <div class="card stat-tile"><div class="stat-tile__label">Deposits held</div><div class="stat-tile__value figure num">${money(deposits, { whole: true })}</div></div>
      </div>
      <div class="toolbar">
        <div class="segmented" role="group" aria-label="Filter leases">
          ${FILTERS.map((f) => html`<button class="segmented__option" type="button" data-filter="${f.id}" aria-pressed="${f.id === filter}">${f.label}</button>`)}
        </div>
      </div>
      <div data-results>${table()}</div>`,
    mount(root) {
      const cleanup = createCleanup();
      cleanup.add(delegate(root, 'click', '[data-filter]', (_e, el) => {
        filter = el.dataset.filter;
        root.querySelectorAll('[data-filter]').forEach((b) => b.setAttribute('aria-pressed', String(b === el)));
        ctx.setQuery({ filter: filter === 'all' ? null : filter });
        mount($('[data-results]', root), table());
      }));
      cleanup.add(delegate(root, 'click', 'tr[data-href]', (event, row) => {
        if (!event.target.closest('a')) ctx.navigate(row.dataset.href);
      }));
      return cleanup.run;
    },
  };
}

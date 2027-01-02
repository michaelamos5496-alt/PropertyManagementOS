/**
 * Leases — every tenancy agreement: current, ending, starting soon and the
 * full history. Rows open the lease (#/leases/:id).
 */

import { html, mount, $, delegate, createCleanup } from '../utils/dom.js';
import { money, date, pluralize, number } from '../utils/format.js';
import * as repo from '../services/repository.js';
import { icon } from '../components/icons.js';
import { emptyState, statusBadge, LEASE_STATUS } from '../components/ui.js';
import { openLeaseForm } from '../components/tenancyForms.js';
import { config } from '../config.js';
import { termLabel } from '../services/rentSchedule.js';
import { unitName } from '../utils/unitName.js';

const FILTERS = [
  { id: 'current', label: 'Current' },
  { id: 'expiring', label: 'Expiring soon' },
  { id: 'notice', label: 'Ending early' },
  { id: 'upcoming', label: 'Starting soon' },
  { id: 'ended', label: 'Ended' },
  { id: 'all', label: 'All' },
];
const MATCH = {
  current: (l) => l.current,
  expiring: (l) => l.status === 'expiring',
  notice: (l) => l.status === 'notice',
  upcoming: (l) => l.status === 'upcoming',
  ended: (l) => l.ended,
  all: () => true,
};

export default async function leasesPage(ctx) {
  const { orgId, query } = ctx;
  const leases = await repo.listLeases(orgId);
  let filter = FILTERS.some((f) => f.id === query.filter) ? query.filter : 'current';
  let q = query.q || '';

  const current = leases.filter((l) => l.current);
  const expiring = leases.filter((l) => l.status === 'expiring');
  const upcoming = leases.filter((l) => l.status === 'upcoming');
  const rentRoll = current.reduce((s, l) => s + l.monthlyRent, 0);
  const deposits = current.reduce((s, l) => s + l.deposit, 0);

  function table() {
    const needle = q.trim().toLowerCase();
    const rows = leases.filter(MATCH[filter]).filter((l) => !needle || `${l.tenantName} ${l.propertyName} ${l.unitLabel}`.toLowerCase().includes(needle));
    if (!rows.length) {
      return html`<div class="card">${emptyState({ iconName: 'lease', title: 'No leases in this view', text: filter === 'upcoming' ? 'Leases signed to start later appear here.' : '', action: html`<button class="btn btn--primary btn--sm" type="button" data-action="new-lease">${icon('plus', 14)} New lease</button>` })}</div>`;
    }
    const timing = (l) => {
      if (l.status === 'upcoming') return html`<span>in ${pluralize(l.daysToStart, 'day')}</span><span class="table__sub">to start</span>`;
      if (l.ended) return html`<span class="subtle">Ended</span>`;
      return html`<span class="${l.daysLeft <= 30 ? 'text-danger' : ''}">${pluralize(l.daysLeft, 'day')}</span><span class="table__sub">left</span>`;
    };
    return html`
      <div class="card card--flush">
        <div class="card__head"><h3 class="card__title">${pluralize(rows.length, 'lease')}</h3></div>
        <div class="table-wrap" style="margin:0">
          <table class="table">
            <thead><tr><th scope="col">Tenant</th><th scope="col">Property · unit</th><th scope="col">Start</th><th scope="col">End</th><th scope="col" class="is-num">Time</th><th scope="col" class="is-num">Rent / month</th><th scope="col" class="is-num">Deposit</th><th scope="col">Status</th></tr></thead>
            <tbody>
              ${rows.map((l) => html`
                <tr data-href="#/leases/${l.id}" tabindex="0">
                  <td><a class="table__primary" href="#/leases/${l.id}">${l.tenantName}</a>${l.renewedFromId ? html`<span class="table__sub">Renewal</span>` : ''}</td>
                  <td><a href="#/properties/${l.propertyId}">${l.propertyName}</a><span class="table__sub">${unitName(l.unitLabel)} · ${termLabel(l, 'term')}</span></td>
                  <td>${date(l.startDate)}</td>
                  <td>${l.status === 'cancelled' ? html`${date(l.endDate)}<span class="table__sub">never started</span>` : html`${date(l.lastDay)}${l.terminatedOn ? html`<span class="table__sub">agreed ${date(l.endDate)}</span>` : ''}`}</td>
                  <td class="is-num">${timing(l)}</td>
                  <td class="is-num">${money(l.monthlyRent, { whole: true })}</td>
                  <td class="is-num">${money(l.deposit, { whole: true })}</td>
                  <td>${statusBadge(LEASE_STATUS, l.status)}</td>
                </tr>`)}
            </tbody>
          </table>
        </div>
      </div>`;
  }

  const newLease = () => openLeaseForm({ orgId, onSaved: (l) => ctx.navigate(`#/leases/${l.id}`) });

  return {
    title: 'Leases',
    breadcrumbs: [{ label: 'Overview', href: '#/' }, { label: 'Leases' }],
    actions: [{ id: 'new-lease', label: 'New lease', icon: 'plus', variant: 'primary' }],
    onAction(id) { if (id === 'new-lease') newLease(); },
    html: html`
      <section class="page-head">
        <div>
          <p class="page-head__meta">${pluralize(current.length, 'current lease')} · ${expiring.length} ending within ${config.leaseExpiryWindowDays} days · ${upcoming.length} starting soon</p>
          <h1 class="display page-head__title">Leases</h1>
          <p class="page-head__lede">Tenancy agreements, renewal windows and deposits held. Ended leases stay as history.</p>
        </div>
      </section>
      <div class="summary-row" data-swipe="tiles" data-swipe-label="Summary">
        <div class="card stat-tile"><div class="stat-tile__label">Current leases</div><div class="stat-tile__value figure num">${number(current.length)}</div><div class="stat-tile__note">${money(rentRoll, { whole: true })} a month</div></div>
        <div class="card stat-tile"><div class="stat-tile__label">Expiring in ${config.leaseExpiryWindowDays} days</div><div class="stat-tile__value figure num">${number(expiring.length)}</div><div class="stat-tile__note">${money(expiring.reduce((s, l) => s + l.monthlyRent, 0), { whole: true })} a month up for renewal</div></div>
        <div class="card stat-tile"><div class="stat-tile__label">Starting soon</div><div class="stat-tile__value figure num">${number(upcoming.length)}</div><div class="stat-tile__note">signed, not started</div></div>
        <div class="card stat-tile"><div class="stat-tile__label">Deposits held</div><div class="stat-tile__value figure num">${money(deposits, { whole: true })}</div><div class="stat-tile__note">on current leases</div></div>
      </div>
      <div class="toolbar">
        <div class="segmented" role="group" aria-label="Filter leases">
          ${FILTERS.map((f) => html`<button class="segmented__option" type="button" data-filter="${f.id}" aria-pressed="${f.id === filter}">${f.label}</button>`)}
        </div>
        <label class="input-icon" style="flex:1 1 220px;max-width:320px">
          ${icon('search', 16)}<span class="sr-only">Search leases</span>
          <input class="input" type="search" placeholder="Tenant, property or unit" value="${q}" data-search>
        </label>
      </div>
      <div data-results>${table()}</div>`,
    mount(root) {
      const cleanup = createCleanup();
      const rerender = () => mount($('[data-results]', root), table());
      cleanup.add(delegate(root, 'click', '[data-filter]', (_e, el) => {
        filter = el.dataset.filter;
        root.querySelectorAll('[data-filter]').forEach((b) => b.setAttribute('aria-pressed', String(b === el)));
        ctx.setQuery({ filter: filter === 'current' ? null : filter });
        rerender();
      }));
      cleanup.add(delegate(root, 'input', '[data-search]', (_e, el) => { q = el.value; ctx.setQuery({ q: q || null }); rerender(); }));
      cleanup.add(delegate(root, 'click', '[data-action="new-lease"]', newLease));
      cleanup.add(delegate(root, 'click', 'tr[data-href]', (event, row) => { if (!event.target.closest('a, button')) ctx.navigate(row.dataset.href); }));
      cleanup.add(delegate(root, 'keydown', 'tr[data-href]', (event, row) => { if (event.key === 'Enter') ctx.navigate(row.dataset.href); }));
      return cleanup.run;
    },
  };
}

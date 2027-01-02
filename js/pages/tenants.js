/**
 * Tenants — everyone renting, moving in, applying or who has rented before.
 * Rows open the tenant profile (#/tenants/:id).
 */

import { html, mount, $, delegate, createCleanup } from '../utils/dom.js';
import { money, date, number, pluralize } from '../utils/format.js';
import * as repo from '../services/repository.js';
import { icon } from '../components/icons.js';
import { avatar, emptyState, statusBadge, LEASE_STATUS, TENANT_STATUS } from '../components/ui.js';
import { openTenantForm } from '../components/tenancyForms.js';
import { waNumber, waLink, greetingName } from '../utils/whatsapp.js';
import { unitName } from '../utils/unitName.js';

const VIEWS = [
  { id: 'current', label: 'Current' },
  { id: 'upcoming', label: 'Moving in' },
  { id: 'applicant', label: 'Applicants' },
  { id: 'past', label: 'Former' },
  { id: 'all', label: 'All' },
  { id: 'archived', label: 'Archived' },
];

export default async function tenantsPage(ctx) {
  const { orgId, query } = ctx;
  const [everyone, archived] = await Promise.all([repo.listTenants(orgId), repo.listTenants(orgId, { status: 'archived' })]);
  let view = VIEWS.some((v) => v.id === query.view) ? query.view : 'current';
  let q = query.q || '';
  let type = ['individual', 'company'].includes(query.type) ? query.type : 'all';
  // Balances are money: only roles with access to rent and payments see them.
  const fin = repo.can('finance');
  const canAdd = repo.can('tenants', 'manage');
  // A tenant's rent is lease information: hidden from roles with neither leases nor money.
  const showRent = fin || repo.can('leases');
  const SORTS = fin ? { name: 'Name A–Z', balance: 'Largest balance first', ending: 'Lease ending soonest' } : { name: 'Name A–Z', ending: 'Lease ending soonest' };
  let sort = Object.hasOwn(SORTS, query.sort) ? query.sort : 'name';
  // Phones show the card list a page at a time; changing a filter starts again.
  const PAGE = 20;
  let shown = PAGE;

  const count = (status) => everyone.filter((t) => t.status === status).length;
  const inArrears = everyone.filter((t) => t.balance > 0);
  const arrears = inArrears.reduce((s, t) => s + t.balance, 0);

  function rowsFor() {
    const source = view === 'archived' ? archived : everyone;
    const needle = q.trim().toLowerCase();
    return source
      .filter((t) => view === 'all' || view === 'archived' || t.status === view)
      .filter((t) => type === 'all' || t.type === type)
      .filter((t) => !needle || `${t.name} ${t.contactName} ${t.propertyName || ''} ${t.unitLabel || ''} ${t.email} ${t.phone.replace(/\s/g, '')} ${t.phone} ${t.idNumber || ''}`.toLowerCase().includes(needle.replace(/^(unit|room)\s+/, '')))
      .sort(sort === 'balance' ? (a, b) => b.balance - a.balance || a.name.localeCompare(b.name)
        : sort === 'ending' ? (a, b) => (a.leaseEnd || '9999') .localeCompare(b.leaseEnd || '9999') || a.name.localeCompare(b.name)
        : (a, b) => a.name.localeCompare(b.name));
  }

  const where = (t) => (t.unitLabel
    ? html`<a href="#/properties/${t.propertyId}">${t.propertyName}</a><span class="table__sub">${unitName(t.unitLabel)}</span>`
    : html`<span class="subtle">No lease yet</span>`);

  const leaseCell = (t) => {
    if (!t.leaseId) return html`<span class="subtle">—</span>`;
    if (t.status === 'upcoming') return html`Starts ${date(t.leaseStart)}`;
    return html`${t.status === 'past' ? 'Ended' : 'Ends'} ${date(t.leaseEnd)} ${['expiring', 'notice', 'expired'].includes(t.leaseStatus) ? statusBadge(LEASE_STATUS, t.leaseStatus) : ''}`;
  };

  function table() {
    const rows = rowsFor();
    const showStatus = view === 'all' || view === 'archived';
    if (!rows.length) {
      return html`<div class="card">${emptyState({
        iconName: 'users',
        title: q || type !== 'all' ? 'No tenants match' : view === 'applicant' ? 'No applicants' : 'No tenants here yet',
        text: q || type !== 'all' ? 'Try a name, unit, phone number or property.' : 'Add a tenant, then sign a lease for them.',
        action: canAdd ? html`<button class="btn btn--primary btn--sm" type="button" data-action="add-tenant">${icon('plus', 14)} Add tenant</button>` : '',
      })}</div>`;
    }
    return html`
      <div class="card card--flush">
        <div class="card__head"><h3 class="card__title">${pluralize(rows.length, 'tenant')}</h3></div>
        <div class="table-wrap" style="margin:0">
          <table class="table">
            <thead><tr><th scope="col">Tenant</th>${showStatus ? html`<th scope="col">Status</th>` : ''}<th scope="col">Property · unit</th><th scope="col">Phone</th><th scope="col">Lease</th>${showRent ? html`<th scope="col" class="is-num">Monthly rent</th>` : ''}${fin ? html`<th scope="col" class="is-num">Balance</th>` : ''}</tr></thead>
            <tbody>
              ${rows.map((t) => html`
                <tr data-href="#/tenants/${t.id}" tabindex="0">
                  <td><div class="row gap-3">${avatar(t.name, { size: 'sm', square: t.type === 'company', tenant: t.id })}<div><a class="table__primary" href="#/tenants/${t.id}">${t.name}</a><span class="table__sub">${t.type === 'company' ? `Company · ${t.contactName}` : t.occupation || 'Individual'}</span></div></div></td>
                  ${showStatus ? html`<td>${statusBadge(TENANT_STATUS, t.status)}</td>` : ''}
                  <td>${where(t)}</td>
                  <td class="num" style="white-space:nowrap">${t.phone}${waNumber(t.phone) ? html` <a class="tenant-wa" href="${waLink(t.phone, `Hello ${greetingName(t.type === 'company' ? t.contactName || t.name : t.name)}. `)}" target="_blank" rel="noopener" title="WhatsApp ${t.name}" aria-label="WhatsApp ${t.name}">${icon('message', 14)}</a>` : ''}</td>
                  <td>${leaseCell(t)}</td>
                  ${showRent ? html`<td class="is-num">${t.rent ? money(t.rent, { whole: true }) : html`<span class="subtle">—</span>`}</td>` : ''}
                  ${fin ? html`<td class="is-num ${t.balance ? 'text-danger' : ''}">${money(t.balance)}</td>` : ''}
                </tr>`)}
            </tbody>
          </table>
        </div>
        <ul class="tenant-cards" aria-label="Tenants">
          ${rows.slice(0, shown).map((t) => html`
            <li>
              <a class="tenant-card" href="#/tenants/${t.id}">
                ${avatar(t.name, { size: 'sm', square: t.type === 'company', tenant: t.id })}
                <span class="tenant-card__body">
                  <span class="tenant-card__top">
                    <span class="tenant-card__name">${t.name}</span>
                    ${!fin ? '' : t.balance ? html`<span class="tenant-card__balance text-danger num">${money(t.balance)}</span>` : t.leaseId && t.status !== 'past' ? html`<span class="tenant-card__balance text-success">Paid up</span>` : ''}
                  </span>
                  <span class="tenant-card__sub">${t.type === 'company' ? `Company · ${t.contactName}` : t.occupation || 'Individual'}${showStatus ? html` · ${TENANT_STATUS[t.status]?.label || t.status}` : ''}</span>
                  <span class="tenant-card__where">${t.unitLabel ? `${t.propertyName} · ${unitName(t.unitLabel)}` : 'No lease yet'}</span>
                  <span class="tenant-card__meta">
                    ${t.leaseId ? html`<span>${t.status === 'upcoming' ? `Starts ${date(t.leaseStart)}` : `${t.status === 'past' ? 'Ended' : 'Ends'} ${date(t.leaseEnd)}`}</span>` : ''}
                    ${['expiring', 'notice', 'expired'].includes(t.leaseStatus) && t.status !== 'past' ? statusBadge(LEASE_STATUS, t.leaseStatus) : ''}
                    ${t.rent && showRent ? html`<span class="num">${money(t.rent, { whole: true })}/mo</span>` : ''}
                  </span>
                </span>
              </a>
              ${waNumber(t.phone) ? html`<a class="tenant-card__call tenant-card__wa" href="${waLink(t.phone, `Hello ${greetingName(t.type === 'company' ? t.contactName || t.name : t.name)}. `)}" target="_blank" rel="noopener" aria-label="WhatsApp ${t.name}">${icon('message', 16)}</a>` : ''}
              ${t.phone ? html`<a class="tenant-card__call" href="tel:${t.phone.replace(/\s/g, '')}" aria-label="Call ${t.name}">${icon('phone', 16)}</a>` : ''}
            </li>`)}
        </ul>
        ${rows.length > shown ? html`<div class="tenant-cards__more"><button class="btn btn--secondary" type="button" data-more>Show ${Math.min(PAGE, rows.length - shown)} more <span class="subtle">· ${number(rows.length - shown)} left</span></button></div>` : ''}
      </div>`;
  }

  const addTenant = () => openTenantForm({ orgId, onSaved: (t) => ctx.navigate(`#/tenants/${t.id}`) });

  return {
    title: 'Tenants',
    breadcrumbs: [{ label: 'Overview', href: '#/' }, { label: 'Tenants' }],
    actions: [{ id: 'add-tenant', label: 'Add tenant', icon: 'plus', variant: 'primary' }],
    onAction(id) { if (id === 'add-tenant') addTenant(); },
    html: html`
      <section class="page-head">
        <div>
          <p class="page-head__meta">${pluralize(count('current'), 'current tenant')} · ${number(count('upcoming'))} moving in · ${number(count('applicant'))} ${count('applicant') === 1 ? 'applicant' : 'applicants'}</p>
          <h1 class="display page-head__title">Tenants</h1>
          <p class="page-head__lede">People and businesses renting rooms, apartments, houses, offices and shops, with every past tenancy kept.</p>
        </div>
      </section>
      <div class="summary-row" data-swipe="tiles" data-swipe-label="Summary">
        <div class="card stat-tile"><div class="stat-tile__label">Current tenants</div><div class="stat-tile__value figure num">${number(count('current'))}</div><div class="stat-tile__note">${number(everyone.filter((t) => t.status === 'current' && t.type === 'company').length)} companies</div></div>
        <div class="card stat-tile"><div class="stat-tile__label">Moving in</div><div class="stat-tile__value figure num">${number(count('upcoming'))}</div><div class="stat-tile__note">signed, not started</div></div>
        <div class="card stat-tile"><div class="stat-tile__label">Applicants</div><div class="stat-tile__value figure num">${number(count('applicant'))}</div><div class="stat-tile__note">no lease yet</div></div>
        ${fin ? html`<div class="card stat-tile"><div class="stat-tile__label">With a balance due</div><div class="stat-tile__value figure num">${number(inArrears.length)}</div><div class="stat-tile__note">${money(arrears, { whole: true })} outstanding</div></div>` : ''}
      </div>
      <div class="toolbar">
        <div class="segmented" role="group" aria-label="Tenant status">
          ${VIEWS.map((v) => html`<button class="segmented__option" type="button" data-view="${v.id}" aria-pressed="${v.id === view}">${v.label}</button>`)}
        </div>
        <label class="input-icon" style="flex:1 1 240px;max-width:340px">
          ${icon('search', 16)}<span class="sr-only">Search tenants</span>
          <input class="input" type="search" placeholder="Name, unit, phone, ID or property" value="${q}" data-filter>
        </label>
        <select class="input" style="width:auto" data-sort aria-label="Sort tenants">
          ${Object.entries(SORTS).map(([id, label]) => html`<option value="${id}" ${id === sort ? 'selected' : ''}>${label}</option>`)}
        </select>
        <select class="input" style="width:auto" data-type aria-label="Tenant type">
          ${[['all', 'All types'], ['individual', 'Individuals'], ['company', 'Companies']].map(([id, label]) => html`<option value="${id}" ${id === type ? 'selected' : ''}>${label}</option>`)}
        </select>
      </div>
      <div data-results>${table()}</div>`,
    mount(root) {
      const cleanup = createCleanup();
      const results = $('[data-results]', root);
      const rerender = (keep = false) => { if (!keep) shown = PAGE; mount(results, table()); };
      cleanup.add(delegate(root, 'click', '[data-more]', () => { shown += PAGE; rerender(true); }));
      cleanup.add(delegate(root, 'input', '[data-filter]', (_e, el) => { q = el.value; ctx.setQuery({ q: q || null }); rerender(); }));
      cleanup.add(delegate(root, 'change', '[data-sort]', (_e, el) => { sort = el.value; ctx.setQuery({ sort: sort === 'name' ? null : sort }); rerender(); }));
      cleanup.add(delegate(root, 'change', '[data-type]', (_e, el) => { type = el.value; ctx.setQuery({ type: type === 'all' ? null : type }); rerender(); }));
      cleanup.add(delegate(root, 'click', '[data-view]', (_e, el) => {
        view = el.dataset.view;
        root.querySelectorAll('[data-view]').forEach((b) => b.setAttribute('aria-pressed', String(b === el)));
        ctx.setQuery({ view: view === 'current' ? null : view });
        rerender();
      }));
      cleanup.add(delegate(root, 'click', '[data-action="add-tenant"]', addTenant));
      cleanup.add(delegate(root, 'click', 'tr[data-href]', (event, row) => { if (!event.target.closest('a, button')) ctx.navigate(row.dataset.href); }));
      cleanup.add(delegate(root, 'keydown', 'tr[data-href]', (event, row) => { if (event.key === 'Enter') ctx.navigate(row.dataset.href); }));
      return cleanup.run;
    },
  };
}

/**
 * Tenants — directory of everyone renting across the portfolio.
 */

import { html, mount, $, delegate, createCleanup } from '../utils/dom.js';
import { money, date, number, pluralize } from '../utils/format.js';
import * as repo from '../services/repository.js';
import { icon } from '../components/icons.js';
import { avatar, emptyState, statusBadge, LEASE_STATUS } from '../components/ui.js';

export default async function tenantsPage(ctx) {
  const { orgId, query } = ctx;
  const tenants = await repo.listTenants(orgId);
  let q = query.q || '';
  let type = ['individual', 'company'].includes(query.type) ? query.type : 'all';

  const inArrears = tenants.filter((t) => t.balance > 0).length;
  const companies = tenants.filter((t) => t.type === 'company').length;

  function table() {
    const needle = q.trim().toLowerCase();
    const rows = tenants
      .filter((t) => type === 'all' || t.type === type)
      .filter((t) => !needle || `${t.name} ${t.contactName} ${t.propertyName} ${t.unitLabel} ${t.email} ${t.phone}`.toLowerCase().includes(needle));
    if (!rows.length) return html`<div class="card">${emptyState({ iconName: 'users', title: 'No tenants match', text: 'Try a name, unit, phone number or property.' })}</div>`;
    return html`
      <div class="card card--flush">
        <div class="card__head"><h3 class="card__title">${pluralize(rows.length, 'tenant')}</h3></div>
        <div class="table-wrap" style="margin:0">
          <table class="table">
            <thead><tr><th scope="col">Tenant</th><th scope="col">Property · unit</th><th scope="col">Contact</th><th scope="col">Lease ends</th><th scope="col" class="is-num">Monthly rent</th><th scope="col" class="is-num">Balance</th></tr></thead>
            <tbody>
              ${rows.map((t) => html`
                <tr data-href="#/properties/${t.propertyId}?tab=tenants">
                  <td><div class="row gap-3">${avatar(t.name, { size: 'sm', square: t.type === 'company' })}<div><span class="table__primary">${t.name}</span><span class="table__sub">${t.type === 'company' ? `Company · ${t.contactName}` : 'Individual'}</span></div></div></td>
                  <td><a href="#/properties/${t.propertyId}">${t.propertyName}</a><span class="table__sub">Unit ${t.unitLabel}</span></td>
                  <td><span class="num">${t.phone}</span><span class="table__sub">${t.email}</span></td>
                  <td>${t.leaseEnd ? html`${date(t.leaseEnd)} ${t.leaseStatus !== 'active' ? statusBadge(LEASE_STATUS, t.leaseStatus) : ''}` : '—'}</td>
                  <td class="is-num">${money(t.rent, { whole: true })}</td>
                  <td class="is-num ${t.balance ? 'text-danger' : ''}">${money(t.balance)}</td>
                </tr>`)}
            </tbody>
          </table>
        </div>
      </div>`;
  }

  return {
    title: 'Tenants',
    breadcrumbs: [{ label: 'Overview', href: '#/' }, { label: 'Tenants' }],
    html: html`
      <section class="page-head">
        <div>
          <p class="page-head__meta">${pluralize(tenants.length, 'active tenant')} · ${number(companies)} companies · ${number(inArrears)} with a balance due</p>
          <h1 class="display page-head__title">Tenants</h1>
          <p class="page-head__lede">Individuals and businesses renting rooms, apartments, houses, offices and shops.</p>
        </div>
      </section>
      <div class="toolbar">
        <label class="input-icon" style="flex:1 1 260px;max-width:380px">
          ${icon('search', 16)}<span class="sr-only">Search tenants</span>
          <input class="input" type="search" placeholder="Name, unit, phone or property" value="${q}" data-filter>
        </label>
        <div class="segmented" role="group" aria-label="Tenant type">
          ${[['all', 'All'], ['individual', 'Individuals'], ['company', 'Companies']].map(([id, label]) => html`<button class="segmented__option" type="button" data-type="${id}" aria-pressed="${id === type}">${label}</button>`)}
        </div>
      </div>
      <div data-results>${table()}</div>`,
    mount(root) {
      const cleanup = createCleanup();
      const results = $('[data-results]', root);
      cleanup.add(delegate(root, 'input', '[data-filter]', (_e, el) => {
        q = el.value;
        ctx.setQuery({ q: q || null });
        mount(results, table());
      }));
      cleanup.add(delegate(root, 'click', '[data-type]', (_e, el) => {
        type = el.dataset.type;
        root.querySelectorAll('[data-type]').forEach((b) => b.setAttribute('aria-pressed', String(b === el)));
        ctx.setQuery({ type: type === 'all' ? null : type });
        mount(results, table());
      }));
      cleanup.add(delegate(root, 'click', 'tr[data-href]', (event, row) => {
        if (!event.target.closest('a')) ctx.navigate(row.dataset.href);
      }));
      return cleanup.run;
    },
  };
}

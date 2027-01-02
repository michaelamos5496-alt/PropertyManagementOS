/**
 * Rent charges — #/charges
 * Every charge (rent from lease schedules, and one-off charges) with its
 * paid and outstanding amounts, filterable by status, property, tenant and
 * due date. Future charges are shown with status "Upcoming".
 */

import { html, delegate, createCleanup } from '../utils/dom.js';
import { money, date, pluralize } from '../utils/format.js';
import * as repo from '../services/repository.js';
import { emptyState } from '../components/ui.js';
import {
  CHARGE_STATUS, statusOf, selectFilter, searchFilter, bindFilters, queryNav, pageHead,
} from '../components/financeViews.js';
import { openBillForm, openChargeForm, openGenerateChargesForm } from '../components/financeForms.js';
import { unitName } from '../utils/unitName.js';

const LIMIT = 300;
const STATUS_FILTERS = [
  ['issued', 'Issued (excl. upcoming)'], ['open', 'Open balance'], ['overdue', 'Overdue'], ['partial', 'Partially paid'],
  ['unpaid', 'Unpaid'], ['paid', 'Paid'], ['upcoming', 'Upcoming'], ['cancelled', 'Cancelled'], ['all', 'All charges'],
];
const SORTS = [['due_desc', 'Due date, newest'], ['due_asc', 'Due date, oldest'], ['balance', 'Largest balance'], ['tenant', 'Tenant'], ['status', 'Status']];

export default async function chargesPage(ctx) {
  const { orgId, query, actions } = ctx;
  const nav = queryNav(ctx);
  const f = {
    status: query.status || 'issued', propertyId: query.property || '', tenantId: query.tenant || '',
    from: query.from || '', to: query.to || '', query: query.q || '', sort: query.sort || 'due_desc',
  };
  const [list, filters] = await Promise.all([repo.listCharges(orgId, f), repo.listFinanceFilters(orgId)]);
  const totals = list.reduce((t, c) => ({ due: t.due + c.amountDue, paid: t.paid + c.amountPaid, open: t.open + c.balance }), { due: 0, paid: 0, open: 0 });
  const shown = list.slice(0, LIMIT);

  const page = html`
    ${pageHead({ meta: 'Finance', title: 'Rent charges', lede: 'What each tenant owes, period by period. Paid and outstanding amounts come from payment allocations and approved adjustments.' })}
    <div class="fin-filters" role="search">
      ${searchFilter(f.query, 'Search tenant, unit, reference')}
      ${selectFilter('status', 'Status', STATUS_FILTERS, f.status)}
      ${selectFilter('property', 'Property', [['', 'All properties'], ...filters.properties.map((p) => [p.id, p.name])], f.propertyId)}
      ${selectFilter('tenant', 'Tenant', [['', 'All tenants'], ...filters.tenants.map((t) => [t.id, t.name])], f.tenantId)}
      <label class="filter"><span class="sr-only">Due from</span><input class="input input--sm" type="date" data-filter="from" value="${f.from}" aria-label="Due from"></label>
      <label class="filter"><span class="sr-only">Due to</span><input class="input input--sm" type="date" data-filter="to" value="${f.to}" aria-label="Due to"></label>
      ${selectFilter('sort', 'Sort', SORTS, f.sort)}
      ${f.from || f.to || f.propertyId || f.tenantId || f.query || f.status !== 'issued' ? html`<button class="btn btn--ghost btn--sm" type="button" data-clear>Clear</button>` : ''}
    </div>

    <div class="card card--flush">
      ${list.length ? html`
        <div class="table-wrap table-wrap--flat">
          <table class="table">
            <thead><tr>
              <th scope="col">Reference</th><th scope="col">Tenant</th><th scope="col">Property · unit</th><th scope="col">Description</th>
              <th scope="col">Due</th><th scope="col" class="is-num">Amount</th><th scope="col" class="is-num">Paid</th><th scope="col" class="is-num">Outstanding</th><th scope="col">Status</th><th scope="col"><span class="sr-only">Actions</span></th>
            </tr></thead>
            <tbody>
              ${shown.map((c) => html`
                <tr data-href="#/charges/${c.id}" class="${c.status === 'cancelled' ? 'is-muted' : ''}">
                  <td class="num nowrap"><a href="#/charges/${c.id}">${c.reference}</a><span class="table__sub">${c.leaseReference || ''}</span></td>
                  <td><a href="#/tenants/${c.tenantId}?tab=financial">${c.tenantName}</a></td>
                  <td>${c.propertyName}<span class="table__sub">${unitName(c.unitLabel)}</span></td>
                  <td>${c.description}${c.adjustment ? html`<span class="table__sub">Adjusted ${c.adjustment > 0 ? '+' : '−'}${money(Math.abs(c.adjustment))}</span>` : ''}</td>
                  <td class="num nowrap">${date(c.dueDate)}${c.daysOverdue ? html`<span class="table__sub text-danger">${pluralize(c.daysOverdue, 'day')} overdue</span>` : ''}</td>
                  <td class="is-num num">${money(c.amountDue)}</td>
                  <td class="is-num num">${money(c.amountPaid)}</td>
                  <td class="is-num num ${c.status === 'overdue' ? 'text-danger' : ''}">${money(c.balance)}</td>
                  <td>${statusOf(CHARGE_STATUS, c.status)}</td>
                  <td>${c.balance > 0 ? html`<button class="btn btn--secondary btn--sm" type="button" data-record="${c.id}">Record payment</button>` : ''}</td>
                </tr>`)}
            </tbody>
            <tfoot><tr><td colspan="5">${pluralize(list.length, 'charge')}${list.length > LIMIT ? ` · first ${LIMIT} shown` : ''}</td><td class="is-num num">${money(totals.due)}</td><td class="is-num num">${money(totals.paid)}</td><td class="is-num num">${money(totals.open)}</td><td colspan="2"></td></tr></tfoot>
          </table>
        </div>` : html`<div style="padding:24px">${emptyState({ iconName: 'file', title: 'No charges match', text: 'Change the filters, or generate charges from lease terms.' })}</div>`}
    </div>`;

  return {
    title: 'Rent charges',
    breadcrumbs: [{ label: 'Finance', href: '#/finance' }, { label: 'Charges' }],
    actions: [
      { id: 'generate', label: 'Generate charges', icon: 'refresh' },
      { id: 'add', label: 'Add charge', icon: 'plus' },
      { id: 'bill', label: 'Write a bill', icon: 'file' },
      { id: 'record', label: 'Record payment', icon: 'wallet', variant: 'primary' },
    ],
    html: page,
    onAction(id) {
      if (id === 'record') actions.recordPayment();
      if (id === 'bill') openBillForm({ orgId });
      if (id === 'add') openChargeForm({ orgId, onSaved: (c) => ctx.navigate(`#/charges/${c.id}`) });
      if (id === 'generate') openGenerateChargesForm({ orgId, properties: filters.properties.filter((p) => !p.archived) });
    },
    mount(root) {
      const cleanup = createCleanup();
      cleanup.add(bindFilters(root, (patch) => nav.go(Object.fromEntries(Object.entries(patch).map(([k, v]) => [k, k === 'status' && v === 'issued' ? null : v])))));
      nav.restore(root);
      cleanup.add(delegate(root, 'click', '[data-clear]', () => nav.go({ status: null, property: null, tenant: null, from: null, to: null, q: null, sort: null })));
      cleanup.add(delegate(root, 'click', '[data-record]', (_e, el) => actions.recordPayment(el.dataset.record)));
      cleanup.add(delegate(root, 'click', 'tr[data-href]', (event, row) => {
        if (!event.target.closest('a, button, input')) ctx.navigate(row.dataset.href);
      }));
      return cleanup.run;
    },
  };
}

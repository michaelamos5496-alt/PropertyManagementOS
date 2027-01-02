/**
 * Security deposits — #/deposits
 * Expected, received, held, deducted and refunded for every lease deposit.
 * Deposits are money held for tenants and are never counted as income.
 */

import { html, delegate, createCleanup } from '../utils/dom.js';
import { money, date, pluralize } from '../utils/format.js';
import * as repo from '../services/repository.js';
import { emptyState } from '../components/ui.js';
import {
  DEPOSIT_STATUS, statusOf, selectFilter, searchFilter, bindFilters, queryNav, pageHead, kpi,
} from '../components/financeViews.js';
import { unitName } from '../utils/unitName.js';

const STATUSES = [['all', 'All deposits'], ['open', 'Held or still expected'], ...Object.entries(DEPOSIT_STATUS).map(([k, v]) => [k, v.label])];

export default async function depositsPage(ctx) {
  const { orgId, query } = ctx;
  const nav = queryNav(ctx);
  const f = { status: query.status || 'all', propertyId: query.property || '', query: query.q || '' };
  const [list, filters] = await Promise.all([repo.listDeposits(orgId, f), repo.listFinanceFilters(orgId)]);
  const sum = (k) => list.reduce((s, d) => s + d[k], 0);
  const filtered = Boolean(f.propertyId || f.query || f.status !== 'all');

  const page = html`
    ${pageHead({ meta: 'Finance', title: 'Security deposits', lede: 'Money held on tenants’ behalf. Receipts, deductions and refunds are recorded separately from rent and never count as income.' })}
    <div class="kpi-grid">
      ${kpi({ label: 'Held now', iconName: 'shield', value: money(sum('held'), { whole: true }), note: pluralize(list.filter((d) => d.heldMinor > 0).length, 'deposit') })}
      ${kpi({ label: 'Still expected', iconName: 'clock', value: money(sum('outstanding'), { whole: true }), note: 'Agreed but not yet received', tone: sum('outstanding') ? 'warning' : '' })}
      ${kpi({ label: 'Deducted', iconName: 'sliders', value: money(sum('deducted') + sum('forfeited'), { whole: true }), note: 'Kept with a recorded reason' })}
      ${kpi({ label: 'Refunded', iconName: 'reverse', value: money(sum('refunded'), { whole: true }), note: 'Paid back to tenants' })}
    </div>
    <div class="fin-filters" role="search">
      ${searchFilter(f.query, 'Search tenant, unit, reference')}
      ${selectFilter('status', 'Status', STATUSES, f.status)}
      ${selectFilter('property', 'Property', [['', 'All properties'], ...filters.properties.map((p) => [p.id, p.name])], f.propertyId)}
      ${filtered ? html`<button class="btn btn--ghost btn--sm" type="button" data-clear>Clear</button>` : ''}
    </div>
    <div class="card card--flush">
      ${list.length ? html`
        <div class="table-wrap table-wrap--flat">
          <table class="table table--compact">
            <thead><tr>
              <th scope="col">Deposit</th><th scope="col">Tenant</th><th scope="col">Property · unit</th><th scope="col" class="is-num">Expected</th><th scope="col" class="is-num">Received</th>
              <th scope="col">Received on</th><th scope="col" class="is-num">Deductions</th><th scope="col" class="is-num">Refunded</th><th scope="col" class="is-num">Held</th><th scope="col" class="is-num">Outstanding</th><th scope="col">Refunded on</th><th scope="col">Status</th>
            </tr></thead>
            <tbody>
              ${list.map((d) => html`
                <tr data-href="#/deposits/${d.id}">
                  <td class="num nowrap"><a href="#/deposits/${d.id}">${d.reference}</a><span class="table__sub">${d.leaseReference || ''}</span></td>
                  <td><a href="#/tenants/${d.tenantId}?tab=financial">${d.tenantName}</a></td>
                  <td>${d.propertyName}<span class="table__sub">${unitName(d.unitLabel)}</span></td>
                  <td class="is-num num">${money(d.expected)}</td>
                  <td class="is-num num">${money(d.received)}</td>
                  <td class="num">${d.receivedOn ? date(d.receivedOn) : '—'}</td>
                  <td class="is-num num">${d.deducted + d.forfeited ? money(d.deducted + d.forfeited) : '—'}</td>
                  <td class="is-num num">${d.refunded ? money(d.refunded) : '—'}</td>
                  <td class="is-num num"><strong>${money(d.held)}</strong></td>
                  <td class="is-num num ${d.outstanding ? 'text-warning' : ''}">${d.outstanding ? money(d.outstanding) : '—'}</td>
                  <td class="num">${d.refundedOn ? date(d.refundedOn) : '—'}</td>
                  <td>${statusOf(DEPOSIT_STATUS, d.status)}</td>
                </tr>`)}
            </tbody>
            <tfoot><tr><td colspan="3">${pluralize(list.length, 'deposit')}</td><td class="is-num num">${money(sum('expected'))}</td><td class="is-num num">${money(sum('received'))}</td><td></td><td class="is-num num">${money(sum('deducted') + sum('forfeited'))}</td><td class="is-num num">${money(sum('refunded'))}</td><td class="is-num num">${money(sum('held'))}</td><td class="is-num num">${money(sum('outstanding'))}</td><td colspan="2"></td></tr></tfoot>
          </table>
        </div>` : html`<div style="padding:24px">${emptyState({ iconName: 'shield', title: 'No deposits match', text: 'Deposits are created automatically when a lease with a deposit is signed.' })}</div>`}
    </div>`;

  return {
    title: 'Security deposits',
    breadcrumbs: [{ label: 'Finance', href: '#/finance' }, { label: 'Deposits' }],
    html: page,
    mount(root) {
      const cleanup = createCleanup();
      cleanup.add(bindFilters(root, (patch) => nav.go(Object.fromEntries(Object.entries(patch).map(([k, v]) => [k, k === 'status' && v === 'all' ? null : v])))));
      nav.restore(root);
      cleanup.add(delegate(root, 'click', '[data-clear]', () => nav.go({ status: null, property: null, q: null })));
      cleanup.add(delegate(root, 'click', 'tr[data-href]', (event, row) => {
        if (!event.target.closest('a, button')) ctx.navigate(row.dataset.href);
      }));
      return cleanup.run;
    },
  };
}

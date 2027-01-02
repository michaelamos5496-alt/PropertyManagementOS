/**
 * Payments — #/payments
 * Every payment received, with search, filters (date, property, tenant,
 * method, status) and sorting. Payments are never deleted: a mistake is
 * reversed with a reason, and the record and its void receipt are kept.
 */

import { html, delegate, createCleanup } from '../utils/dom.js';
import { money, date, pluralize } from '../utils/format.js';
import * as repo from '../services/repository.js';
import { icon } from '../components/icons.js';
import { emptyState } from '../components/ui.js';
import {
  PAYMENT_STATUS, statusOf, selectFilter, searchFilter, bindFilters, queryNav, pageHead, kpi, manualNotice,
} from '../components/financeViews.js';
import { openReversePaymentForm } from '../components/financeForms.js';
import { noticesToCheck } from '../services/paymentNotices.js';
import { sendReceipt } from '../components/sendOnWhatsApp.js';
import { unitName } from '../utils/unitName.js';

const LIMIT = 250;
const { PAYMENT_METHODS } = repo.catalog;
const STATUS = [['all', 'All payments'], ['confirmed', 'Confirmed'], ['reversed', 'Reversed'], ['credit', 'With unapplied credit']];
const SORTS = [['date_desc', 'Newest first'], ['date_asc', 'Oldest first'], ['amount_desc', 'Largest amount'], ['amount_asc', 'Smallest amount'], ['tenant', 'Tenant']];

export default async function paymentsPage(ctx) {
  const { orgId, query, actions } = ctx;
  const nav = queryNav(ctx);
  const f = {
    query: query.q || '', from: query.from || '', to: query.to || '', propertyId: query.property || '', tenantId: query.tenant || '',
    method: query.method || '', status: query.status || 'all', sort: query.sort || 'date_desc',
  };
  const [list, filters] = await Promise.all([repo.listPayments(orgId, f), repo.listFinanceFilters(orgId)]);
  const confirmed = list.filter((p) => !p.reversed);
  const received = confirmed.reduce((s, p) => s + p.amount, 0);
  const credit = confirmed.reduce((s, p) => s + p.unapplied, 0);
  const reversed = list.length - confirmed.length;
  const byMethod = Object.entries(confirmed.reduce((m, p) => ({ ...m, [p.method]: (m[p.method] || 0) + p.amount }), {})).sort((a, b) => b[1] - a[1]);
  const filtered = Boolean(f.query || f.from || f.to || f.propertyId || f.tenantId || f.method || f.status !== 'all');
  const shown = list.slice(0, LIMIT);

  const page = html`
    ${pageHead({ meta: 'Finance', title: 'Payments', lede: 'Money received from tenants, recorded by staff. Each payment is split across the charges it settles, and has its own receipt.' })}
    ${noticesToCheck().length ? html`<div class="notice notice--warning" style="margin-bottom:20px">${icon('alert', 16)}<span>${pluralize(noticesToCheck().length, 'payment')} from the tenant portal to check. <a href="#/confirm-payments">Open payments to confirm</a></span></div>` : ''}
    <div class="kpi-grid">
      ${kpi({ label: filtered ? 'Received (filtered)' : 'Received, all time', iconName: 'wallet', value: money(received, { whole: true }), note: pluralize(confirmed.length, 'confirmed payment'), tone: 'success' })}
      ${kpi({ label: 'Unapplied credit', iconName: 'coins', value: money(credit, { whole: true }), note: 'Overpayments and advances held on tenant accounts', href: '#/payments?status=credit' })}
      ${kpi({ label: 'Reversed', iconName: 'reverse', value: String(reversed), note: 'Kept on record, receipts void', href: '#/payments?status=reversed' })}
      ${kpi({ label: 'Most used method', iconName: 'swap', value: byMethod[0]?.[0] || '—', note: byMethod[0] && received ? `${Math.round((byMethod[0][1] / received) * 100)}% of the amount received` : 'No payments' })}
    </div>
    <div class="fin-filters" role="search">
      ${searchFilter(f.query, 'Search tenant, receipt, reference, MoMo no.')}
      <label class="filter"><span class="sr-only">From</span><input class="input input--sm" type="date" data-filter="from" value="${f.from}" aria-label="Received from"></label>
      <label class="filter"><span class="sr-only">To</span><input class="input input--sm" type="date" data-filter="to" value="${f.to}" aria-label="Received to"></label>
      ${selectFilter('property', 'Property', [['', 'All properties'], ...filters.properties.map((p) => [p.id, p.name])], f.propertyId)}
      ${selectFilter('tenant', 'Tenant', [['', 'All tenants'], ...filters.tenants.map((t) => [t.id, t.name])], f.tenantId)}
      ${selectFilter('method', 'Method', [['', 'All methods'], ...Object.entries(PAYMENT_METHODS).map(([k, v]) => [k, v.label])], f.method)}
      ${selectFilter('status', 'Status', STATUS, f.status)}
      ${selectFilter('sort', 'Sort', SORTS, f.sort)}
      ${filtered ? html`<button class="btn btn--ghost btn--sm" type="button" data-clear>Clear</button>` : ''}
    </div>

    <div class="card card--flush">
      ${list.length ? html`
        <div class="table-wrap table-wrap--flat">
          <table class="table">
            <thead><tr>
              <th scope="col">Received</th><th scope="col">Payment</th><th scope="col">Tenant</th><th scope="col">Property · unit</th><th scope="col">Method</th>
              <th scope="col">Transaction ref.</th><th scope="col" class="is-num">Amount</th><th scope="col" class="is-num">Credit</th><th scope="col">Status</th><th scope="col"><span class="sr-only">Actions</span></th>
            </tr></thead>
            <tbody>
              ${shown.map((p) => html`
                <tr data-href="#/payments/${p.id}" class="${p.reversed ? 'is-muted' : ''}">
                  <td class="num nowrap">${date(p.paidOn)}</td>
                  <td class="num nowrap"><a href="#/payments/${p.id}">${p.reference}</a><span class="table__sub">${p.receiptNumber}</span></td>
                  <td><a href="#/tenants/${p.tenantId}?tab=financial">${p.tenantName}</a></td>
                  <td>${p.propertyName}<span class="table__sub">${unitName(p.unitLabel)}</span></td>
                  <td>${p.method}${p.momoNetwork ? html`<span class="table__sub">${repo.catalog.MOMO_NETWORKS[p.momoNetwork] || ''}</span>` : ''}</td>
                  <td class="num subtle">${p.transactionRef || '—'}</td>
                  <td class="is-num num ${p.reversed ? 'text-muted-strike' : 'text-success'}">${money(p.amount)}</td>
                  <td class="is-num num">${p.unapplied ? money(p.unapplied) : ''}</td>
                  <td>${statusOf(PAYMENT_STATUS, p.status)}</td>
                  <td><div class="row-actions">
                    <a class="icon-btn icon-btn--sm icon-btn--bare" href="#/receipts/${p.id}" aria-label="Receipt ${p.receiptNumber}" title="Receipt">${icon('receipt', 15)}</a>
                    ${p.reversed ? '' : html`<button class="icon-btn icon-btn--sm icon-btn--bare" type="button" data-wa-receipt="${p.id}" aria-label="Send receipt ${p.receiptNumber} on WhatsApp" title="Send receipt on WhatsApp">${icon('message', 15)}</button>`}
                    ${p.reversed ? '' : html`<button class="icon-btn icon-btn--sm icon-btn--bare" type="button" data-reverse="${p.id}" aria-label="Reverse payment ${p.reference}" title="Reverse">${icon('reverse', 15)}</button>`}
                  </div></td>
                </tr>`)}
            </tbody>
            <tfoot><tr><td colspan="6">${pluralize(list.length, 'payment')}${list.length > LIMIT ? ` · newest ${LIMIT} shown` : ''}</td><td class="is-num num">${money(received)}</td><td class="is-num num">${credit ? money(credit) : ''}</td><td colspan="2"></td></tr></tfoot>
          </table>
        </div>` : html`<div style="padding:24px">${emptyState({ iconName: 'wallet', title: filtered ? 'No payments match' : 'No payments recorded', text: filtered ? 'Change or clear the filters.' : 'Record the first payment received from a tenant.' })}</div>`}
    </div>
    <div style="margin-top:16px">${manualNotice()}</div>`;

  return {
    title: 'Payments',
    breadcrumbs: [{ label: 'Finance', href: '#/finance' }, { label: 'Payments' }],
    actions: [{ id: 'record', label: 'Record payment', icon: 'plus', variant: 'primary' }],
    html: page,
    onAction(id) {
      if (id === 'record') actions.recordPayment();
    },
    mount(root) {
      const cleanup = createCleanup();
      cleanup.add(bindFilters(root, (patch) => nav.go(Object.fromEntries(Object.entries(patch).map(([k, v]) => [k, (k === 'status' && v === 'all') || (k === 'sort' && v === 'date_desc') ? null : v])))));
      nav.restore(root);
      cleanup.add(delegate(root, 'click', '[data-clear]', () => nav.go({ q: null, from: null, to: null, property: null, tenant: null, method: null, status: null, sort: null })));
      cleanup.add(delegate(root, 'click', '[data-wa-receipt]', (_e, el) => sendReceipt(el.dataset.waReceipt)));
      cleanup.add(delegate(root, 'click', '[data-reverse]', (_e, el) => {
        const p = list.find((x) => x.id === el.dataset.reverse);
        if (p) openReversePaymentForm({ payment: p });
      }));
      cleanup.add(delegate(root, 'click', 'tr[data-href]', (event, row) => {
        if (!event.target.closest('a, button')) ctx.navigate(row.dataset.href);
      }));
      return cleanup.run;
    },
  };
}

/**
 * Arrears — #/arrears
 * Issued charges with a balance, grouped by how long they are overdue
 * (not yet overdue, 1–7, 8–30, 31–60, over 60 days). Actions: open the
 * tenant or charge, record a payment, add an internal note or follow-up.
 * FIE applies no automatic penalties and sends nothing to tenants.
 */

import { html, delegate, createCleanup } from '../utils/dom.js';
import { money, date, pluralize } from '../utils/format.js';
import { downloadCSV } from '../utils/csv.js';
import * as repo from '../services/repository.js';
import { icon } from '../components/icons.js';
import { emptyState, cardHead } from '../components/ui.js';
import {
  CHARGE_STATUS, statusOf, selectFilter, searchFilter, bindFilters, queryNav, pageHead,
} from '../components/financeViews.js';
import { openFollowUpForm } from '../components/financeForms.js';
import { unitName } from '../utils/unitName.js';

const SORTS = [['days', 'Most overdue'], ['amount', 'Largest balance'], ['tenant', 'Tenant'], ['due', 'Due date']];
const STATUSES = [['', 'Any status'], ['overdue', 'Overdue'], ['partial', 'Partially paid'], ['unpaid', 'Unpaid (not yet due)']];

export default async function arrearsPage(ctx) {
  const { orgId, query, actions } = ctx;
  const nav = queryNav(ctx);
  const f = { propertyId: query.property || '', bucket: query.bucket || '', status: query.status || '', minAmount: query.min || '', query: query.q || '', sort: query.sort || 'days' };
  const [a, filters] = await Promise.all([repo.getArrears(orgId, f), repo.listFinanceFilters(orgId)]);
  const filtered = Boolean(f.propertyId || f.bucket || f.status || f.minAmount || f.query);

  const page = html`
    ${pageHead({ meta: 'Finance', title: 'Arrears', lede: 'Who owes what and for how long. Contact notes are kept here for the team; no penalties are added automatically.' })}
    <div class="aging-groups" role="group" aria-label="Filter by age">
      ${a.groups.map((g) => html`
        <button class="aging-group ${g.amount ? `aging-group--${g.id}` : ''}" type="button" data-bucket="${g.id}" aria-pressed="${f.bucket === g.id}">
          <span class="aging-group__label">${g.label}</span>
          <span class="aging-group__value num">${money(g.amount, { whole: true })}</span>
          <span class="aging-group__note">${pluralize(g.count, 'charge')} · ${pluralize(g.tenants, 'tenant')}</span>
        </button>`)}
    </div>
    <div class="fin-filters" role="search">
      ${searchFilter(f.query, 'Search tenant, phone, unit, reference')}
      ${selectFilter('property', 'Property', [['', 'All properties'], ...filters.properties.map((p) => [p.id, p.name])], f.propertyId)}
      ${selectFilter('status', 'Status', STATUSES, f.status)}
      <label class="filter"><span class="sr-only">Minimum balance</span><input class="input input--sm num" style="width:130px" inputmode="decimal" data-filter="min" value="${f.minAmount}" placeholder="Min. balance" aria-label="Minimum balance"></label>
      ${selectFilter('sort', 'Sort', SORTS, f.sort)}
      ${filtered ? html`<button class="btn btn--ghost btn--sm" type="button" data-clear>Clear</button>` : ''}
      <span class="fin-filters__spacer"></span>
      <span class="fin-filters__count">${pluralize(a.rows.length, 'charge')} · ${pluralize(a.tenants, 'tenant')} · <strong class="num">${money(a.total)}</strong></span>
    </div>

    <div class="card card--flush">
      ${a.rows.length ? html`
        <div class="table-wrap table-wrap--flat">
          <table class="table table--compact">
            <thead><tr>
              <th scope="col">Tenant · phone</th><th scope="col">Property · unit</th><th scope="col">Charge · lease</th>
              <th scope="col" class="is-num">Original</th><th scope="col" class="is-num">Paid</th><th scope="col" class="is-num">Outstanding</th>
              <th scope="col">Due</th><th scope="col" class="is-num">Days late</th><th scope="col">Last payment</th><th scope="col">Status</th><th scope="col"><span class="sr-only">Actions</span></th>
            </tr></thead>
            <tbody>
              ${a.rows.map((r) => html`
                <tr>
                  <td><a class="table__primary" href="#/tenants/${r.tenantId}?tab=financial">${r.tenantName}</a><span class="table__sub num">${r.tenantPhone ? html`<a href="tel:${r.tenantPhone.replace(/\s/g, '')}">${r.tenantPhone}</a>` : 'No phone'}</span></td>
                  <td>${r.propertyName}<span class="table__sub">${unitName(r.unitLabel)}</span></td>
                  <td><a href="#/charges/${r.id}">${r.description}</a><span class="table__sub">${r.reference}${r.leaseReference ? html` · <a href="#/leases/${r.leaseId}">${r.leaseReference}</a>` : ''}</span></td>
                  <td class="is-num num">${money(r.amountDue)}</td>
                  <td class="is-num num">${money(r.amountPaid)}</td>
                  <td class="is-num num ${r.daysOverdue ? 'text-danger' : ''}">${money(r.balance)}</td>
                  <td class="num nowrap">${date(r.dueDate)}</td>
                  <td class="is-num num">${r.daysOverdue || '—'}</td>
                  <td class="num nowrap">${r.lastPaymentOn ? date(r.lastPaymentOn) : html`<span class="subtle">None</span>`}</td>
                  <td>${statusOf(CHARGE_STATUS, r.status)}</td>
                  <td><div class="row-actions">
                    <button class="btn btn--secondary btn--sm" type="button" data-record="${r.id}">Record</button>
                    <button class="icon-btn icon-btn--sm icon-btn--bare" type="button" data-note="${r.id}" aria-label="Add a follow-up for ${r.tenantName}" title="Note / follow-up">${icon('phone', 15)}</button>
                  </div></td>
                </tr>`)}
            </tbody>
            <tfoot><tr><td colspan="5">${pluralize(a.rows.length, 'charge')}</td><td class="is-num num">${money(a.total)}</td><td colspan="5"></td></tr></tfoot>
          </table>
        </div>` : html`<div style="padding:24px">${emptyState({ iconName: 'checkCircle', title: filtered ? 'Nothing matches these filters' : 'No arrears', text: filtered ? 'Change or clear the filters.' : 'Every issued charge is paid.' })}</div>`}
    </div>

    <section class="card" style="margin-top:20px">
      ${cardHead('Recent follow-ups')}
      ${a.followUps.length ? html`
        <div class="audit-list">
          ${a.followUps.slice(0, 15).map((n) => html`
            <div class="audit-item"><div>
              <div class="audit-item__text"><a href="#/tenants/${n.tenantId}?tab=financial"><strong>${n.tenantName}</strong></a> · ${n.typeLabel}: ${n.text}</div>
              <div class="audit-item__meta">${n.createdBy} · ${date(n.createdAt.slice(0, 10))}${n.followUpOn ? html` · <span class="${n.followUpOn <= new Date().toISOString().slice(0, 10) ? 'text-danger' : ''}">follow up ${date(n.followUpOn)}</span>` : ''}</div>
            </div></div>`)}
        </div>` : html`<p class="meta">No notes yet. Use the phone icon on a row to record a call, reminder, visit or promise to pay.</p>`}
    </section>`;

  const exportCsv = () => downloadCSV(`arrears-${new Date().toISOString().slice(0, 10)}.csv`, [
    { label: 'Tenant', value: (r) => r.tenantName }, { label: 'Phone', value: (r) => r.tenantPhone },
    { label: 'Property', value: (r) => r.propertyName }, { label: 'Unit', value: (r) => r.unitLabel },
    { label: 'Lease reference', value: (r) => r.leaseReference || '' }, { label: 'Charge reference', value: (r) => r.reference },
    { label: 'Description', value: (r) => r.description }, { label: 'Original amount', value: (r) => r.amountDue.toFixed(2) },
    { label: 'Paid', value: (r) => r.amountPaid.toFixed(2) }, { label: 'Outstanding', value: (r) => r.balance.toFixed(2) },
    { label: 'Currency', value: (r) => r.currency }, { label: 'Due date', value: (r) => r.dueDate },
    { label: 'Days overdue', value: (r) => r.daysOverdue }, { label: 'Last payment', value: (r) => r.lastPaymentOn || '' }, { label: 'Status', value: (r) => r.status },
  ], a.rows);

  return {
    title: 'Arrears',
    breadcrumbs: [{ label: 'Finance', href: '#/finance' }, { label: 'Arrears' }],
    actions: [
      { id: 'csv', label: 'Export CSV', icon: 'download' },
      { id: 'record', label: 'Record payment', icon: 'plus', variant: 'primary' },
    ],
    html: page,
    onAction(id) {
      if (id === 'record') actions.recordPayment();
      if (id === 'csv') exportCsv();
    },
    mount(root) {
      const cleanup = createCleanup();
      cleanup.add(bindFilters(root, (patch) => nav.go(Object.fromEntries(Object.entries(patch).map(([k, v]) => [k, k === 'sort' && v === 'days' ? null : v])))));
      nav.restore(root);
      cleanup.add(delegate(root, 'click', '[data-bucket]', (_e, el) => nav.go({ bucket: f.bucket === el.dataset.bucket ? null : el.dataset.bucket })));
      cleanup.add(delegate(root, 'click', '[data-clear]', () => nav.go({ property: null, bucket: null, status: null, min: null, q: null, sort: null })));
      cleanup.add(delegate(root, 'click', '[data-record]', (_e, el) => actions.recordPayment(el.dataset.record)));
      cleanup.add(delegate(root, 'click', '[data-note]', (_e, el) => {
        const r = a.rows.find((x) => x.id === el.dataset.note);
        if (r) openFollowUpForm({ orgId, tenantId: r.tenantId, tenantName: r.tenantName, chargeId: r.id, chargeLabel: r.description });
      }));
      return cleanup.run;
    },
  };
}

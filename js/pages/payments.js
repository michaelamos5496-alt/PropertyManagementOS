/**
 * Payments — the rent ledger (charges by status) and received payments.
 */

import { html, mount, $, delegate, createCleanup } from '../utils/dom.js';
import { money, monthYear, dateShort, time, pluralize, currency } from '../utils/format.js';
import * as repo from '../services/repository.js';
import { icon } from '../components/icons.js';
import { avatar, emptyState, statusBadge, CHARGE_STATUS } from '../components/ui.js';
import { deleteWithConfirm } from '../components/deleteDialog.js';

const VIEWS = [
  { id: 'received', label: 'Payments received' },
  { id: 'overdue', label: 'Overdue' },
  { id: 'due', label: 'Due' },
  { id: 'all', label: 'All charges' },
];

export default async function paymentsPage(ctx) {
  const { orgId, query, actions } = ctx;
  const [summary, payments, charges] = await Promise.all([
    repo.getPortfolioSummary(orgId),
    repo.listPayments(orgId),
    repo.listCharges(orgId),
  ]);

  const initial = query.status && VIEWS.some((v) => v.id === query.status) ? query.status : 'received';
  let view = initial;
  const counts = {
    overdue: charges.filter((c) => c.status === 'overdue').length,
    due: charges.filter((c) => c.status === 'due').length,
    all: charges.length,
    received: payments.length,
  };

  function content() {
    if (view === 'received') {
      if (!payments.length) return html`<div class="card">${emptyState({ iconName: 'wallet', title: 'No payments recorded' })}</div>`;
      return html`
        <div class="card card--flush">
          <div class="table-wrap" style="margin:0">
            <table class="table">
              <thead><tr><th scope="col">Received</th><th scope="col">Tenant</th><th scope="col">Property · unit</th><th scope="col">Method</th><th scope="col">Reference</th><th scope="col" class="is-num">Amount</th><th scope="col"><span class="sr-only">Actions</span></th></tr></thead>
              <tbody>
                ${payments.slice(0, 120).map((p) => html`
                  <tr data-href="#/properties/${p.propertyId}?tab=payments">
                    <td>${dateShort(p.paidAt)}<span class="table__sub">${time(p.paidAt)}</span></td>
                    <td><div class="row gap-3">${avatar(p.tenantName, { size: 'sm' })}<span class="table__primary">${p.tenantName}</span></div></td>
                    <td><a href="#/properties/${p.propertyId}">${p.propertyName}</a><span class="table__sub">Unit ${p.unitLabel}</span></td>
                    <td>${p.method}</td>
                    <td class="num subtle">${p.reference}</td>
                    <td class="is-num text-success">+${money(p.amount)}</td>
                    <td><button class="icon-btn icon-btn--sm icon-btn--bare" type="button" data-delete-payment="${p.id}" data-name="Payment ${p.reference}" aria-label="Delete payment ${p.reference}">${icon('trash', 15)}</button></td>
                  </tr>`)}
              </tbody>
            </table>
          </div>
          ${payments.length > 120 ? html`<p class="meta" style="padding:14px 24px">Showing the latest 120 of ${payments.length} payments.</p>` : ''}
        </div>`;
    }

    const rows = charges.filter((c) => view === 'all' || c.status === view);
    if (!rows.length) return html`<div class="card">${emptyState({ iconName: 'checkCircle', title: view === 'overdue' ? 'Nothing overdue' : 'Nothing in this view', text: 'Rent charges matching this status will appear here.' })}</div>`;
    return html`
      <div class="card card--flush">
        <div class="table-wrap" style="margin:0">
          <table class="table">
            <thead><tr><th scope="col">Period</th><th scope="col">Tenant</th><th scope="col">Property · unit</th><th scope="col" class="is-num">Rent due</th><th scope="col" class="is-num">Paid</th><th scope="col" class="is-num">Balance</th><th scope="col">Status</th><th scope="col"><span class="sr-only">Action</span></th></tr></thead>
            <tbody>
              ${rows.map((c) => html`
                <tr>
                  <td>${monthYear(c.dueDate)}</td>
                  <td class="table__primary">${c.tenantName}</td>
                  <td><a href="#/properties/${c.propertyId}?tab=payments">${c.propertyName}</a><span class="table__sub">Unit ${c.unitLabel}</span></td>
                  <td class="is-num">${money(c.amountDue)}</td>
                  <td class="is-num">${money(c.amountPaid)}</td>
                  <td class="is-num ${c.status === 'overdue' ? 'text-danger' : ''}">${money(c.balance)}</td>
                  <td>${statusBadge(CHARGE_STATUS, c.status)}</td>
                  <td>${c.balance > 0 ? html`<button class="btn btn--secondary btn--sm" type="button" data-record="${c.id}">Record</button>` : ''}</td>
                </tr>`)}
            </tbody>
          </table>
        </div>
      </div>`;
  }

  return {
    title: 'Payments',
    breadcrumbs: [{ label: 'Overview', href: '#/' }, { label: 'Payments' }],
    actions: [{ id: 'record', label: 'Record payment', icon: 'plus', variant: 'primary' }],
    html: html`
      <section class="page-head">
        <div>
          <p class="page-head__meta">Rent is due on the 1st · overdue after a 5-day grace period · ${currency().code}</p>
          <h1 class="display page-head__title">Payments</h1>
          <p class="page-head__lede">Rent charges, balances and payments received by Mobile Money, bank transfer and cheque.</p>
        </div>
      </section>
      <div class="summary-row" data-swipe="tiles" data-swipe-label="Summary">
        <div class="card stat-tile"><div class="stat-tile__label">${icon('wallet', 14)} Monthly rent roll</div><div class="stat-tile__value figure num">${money(summary.monthlyRentRoll, { whole: true })}</div></div>
        <div class="card stat-tile"><div class="stat-tile__label">${icon('checkCircle', 14)} Collected this month</div><div class="stat-tile__value figure num">${money(summary.collectedThisMonth, { whole: true })}</div><div class="stat-tile__note">of ${money(summary.billedThisMonth, { whole: true })} billed</div></div>
        <div class="card stat-tile"><div class="stat-tile__label">${icon('clock', 14)} Outstanding</div><div class="stat-tile__value figure num">${money(summary.outstanding, { whole: true })}</div><div class="stat-tile__note">${pluralize(counts.overdue + counts.due, 'open charge')}</div></div>
        <div class="card stat-tile"><div class="stat-tile__label">${icon('alert', 14)} Overdue</div><div class="stat-tile__value figure num ${summary.overdue ? 'text-danger' : ''}">${money(summary.overdue, { whole: true })}</div><div class="stat-tile__note">${pluralize(counts.overdue, 'charge')} past grace period</div></div>
      </div>
      <div class="toolbar">
        <div class="segmented" role="group" aria-label="Ledger view">
          ${VIEWS.map((v) => html`<button class="segmented__option" type="button" data-view="${v.id}" aria-pressed="${v.id === view}">${v.label} <span class="tab__count">${counts[v.id]}</span></button>`)}
        </div>
      </div>
      <div data-results>${content()}</div>`,
    onAction(id) {
      if (id === 'record') actions.recordPayment();
    },
    mount(root) {
      const cleanup = createCleanup();
      cleanup.add(delegate(root, 'click', '[data-view]', (_e, el) => {
        view = el.dataset.view;
        root.querySelectorAll('[data-view]').forEach((b) => b.setAttribute('aria-pressed', String(b === el)));
        ctx.setQuery({ status: view === 'received' ? null : view });
        mount($('[data-results]', root), content());
      }));
      cleanup.add(delegate(root, 'click', '[data-record]', (_e, el) => actions.recordPayment(el.dataset.record)));
      cleanup.add(delegate(root, 'click', '[data-delete-payment]', (_e, el) => deleteWithConfirm('payment', el.dataset.deletePayment, el.dataset.name)));
      cleanup.add(delegate(root, 'click', 'tr[data-href]', (event, row) => {
        if (!event.target.closest('a, button')) ctx.navigate(row.dataset.href);
      }));
      return cleanup.run;
    },
  };
}

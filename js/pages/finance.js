/**
 * Financial overview — #/finance?p=month|today|week|last-month|quarter|year|custom&from&to
 *
 * Every figure comes from the ledger (charges, allocations, payments,
 * deposits and expenses) for the selected period. Rent charged (what fell
 * due) and cash received are always shown separately.
 */

import { html, delegate, createCleanup } from '../utils/dom.js';
import { money, date, percent, pluralize, currency } from '../utils/format.js';
import * as repo from '../services/repository.js';
import { bindTooltips } from '../components/charts.js';
import { cardHead, emptyState, avatar } from '../components/ui.js';
import {
  periodPicker, bindPeriodPicker, kpi, pairChart, periodFromQuery, queryNav, ledgerRow, pageHead,
} from '../components/financeViews.js';

const TX_ICON = {
  payment: ['wallet', 'in'],
  expense: ['receipt', 'out'],
  deposit: ['shield', 'held'],
  adjustment: ['edit', ''],
};

export default async function financePage(ctx) {
  const { orgId, query, actions } = ctx;
  const period = periodFromQuery(query);
  const nav = queryNav(ctx);
  const o = await repo.getFinanceOverview(orgId, period);
  const k = o.kpis;
  const range = `from=${period.from}&to=${period.to}`;

  const txAmount = (t) => {
    if (t.direction === 'in') return t.reversed ? html`<span class="text-muted-strike">${money(t.amount)}</span>` : html`<span class="text-success">+${money(t.amount)}</span>`;
    if (t.direction === 'out') return html`<span>−${money(t.amount)}</span>`;
    if (t.direction === 'held') return html`<span>${money(t.amount)}</span>`;
    if (t.direction === 'out-held') return html`<span>−${money(t.amount)}</span>`;
    if (t.direction === 'charge+') return html`<span>+${money(t.amount)}</span>`;
    return html`<span>−${money(t.amount)}</span>`;
  };
  const txNote = (t) => ({ payment: t.reversed ? 'Reversed' : 'Received', expense: 'Expense', deposit: 'Deposit · not income', adjustment: t.direction === 'charge+' ? 'Charge increased' : 'Charge reduced' })[t.kind];

  const page = html`
    ${pageHead({
      meta: `${currency().code} · as of ${date(o.asOf)}`,
      title: 'Financial overview',
      lede: 'Rent due, cash received, balances, deposits and expenses, all calculated from recorded transactions.',
    })}
    <div class="toolbar finance-period">${periodPicker(period)}</div>

    <div class="kpi-grid" data-swipe="tiles" data-swipe-label="Financial summary">
      ${kpi({ label: 'Rent charged', iconName: 'file', value: money(k.rentCharged, { whole: true }), note: 'Charges falling due in the period', href: `#/charges?status=all&${range}` })}
      ${kpi({ label: 'Cash received', iconName: 'wallet', value: money(k.rentCollected, { whole: true }), note: `${pluralize(k.paymentsCount, 'payment')} received in the period`, tone: 'success', href: `#/payments?${range}` })}
      ${kpi({ label: 'Outstanding', iconName: 'clock', value: money(k.outstanding, { whole: true }), note: `${pluralize(k.tenantsInArrears, 'tenant')} with a balance due`, href: '#/arrears' })}
      ${kpi({ label: 'Overdue', iconName: 'alert', value: money(k.overdue, { whole: true }), note: 'Past the due date', tone: k.overdue ? 'danger' : '', href: '#/arrears' })}
      ${kpi({ label: 'Collection rate', iconName: 'checkCircle', value: k.collectionRate === null ? '—' : percent(k.collectionRate), note: k.collectionRate === null ? 'Nothing fell due in the period' : `${money(k.settled, { whole: true })} of the period’s charges paid` })}
      ${kpi({ label: 'Deposits held', iconName: 'shield', value: money(k.depositsHeld, { whole: true }), note: 'Held for tenants · not income', href: '#/deposits' })}
      ${kpi({ label: 'Expenses', iconName: 'receipt', value: money(k.expenses, { whole: true }), note: `${pluralize(k.expensesCount, 'expense')} in the period`, href: `#/expenses?${range}` })}
      ${kpi({ label: 'Net rental income', iconName: 'coins', value: money(k.netIncome, { whole: true }), note: 'Cash received − expenses', tone: k.netIncome < 0 ? 'danger' : '' })}
    </div>

    <div class="finance-grid">
      <section class="card">
        ${cardHead('Rent due and cash received')}
        <p class="section-note">Rent due counts charges by due date; cash received counts payments by the date the money arrived. They differ when tenants pay early or late.</p>
        ${o.series.length ? pairChart(o.series) : emptyState({ iconName: 'chart', title: 'No data for this period' })}
      </section>
      <section class="card">
        ${cardHead('Outstanding balances', html`<a class="btn btn--ghost btn--sm" href="#/arrears">Arrears</a>`)}
        ${o.outstandingTenants.length ? html`
          <div class="ledger-list">
            ${o.outstandingTenants.slice(0, 7).map((t) => html`
              <a class="ledger-row" href="#/tenants/${t.tenantId}?tab=financial">
                ${avatar(t.tenantName, { size: 'sm' })}
                <span style="min-width:0"><span class="ledger-row__title" style="display:block">${t.tenantName}</span>
                <span class="ledger-row__sub" style="display:block">${t.propertyName} · Unit ${t.unitLabel}</span></span>
                <span class="ledger-row__amount num ${t.overdue ? 'text-danger' : ''}">${money(t.outstanding)}<small>${t.daysOverdue ? `oldest ${pluralize(t.daysOverdue, 'day')} overdue` : 'due today'}</small></span>
              </a>`)}
          </div>` : emptyState({ iconName: 'checkCircle', title: 'Nothing outstanding', text: 'Every charge due so far is paid.' })}
      </section>
    </div>

    <div class="finance-grid">
      <section class="card card--flush">
        ${cardHead('Property performance')}
        ${o.properties.length ? html`
          <div class="table-wrap table-wrap--flat">
            <table class="table table--compact">
              <thead><tr><th scope="col">Property</th><th scope="col" class="is-num">Rent charged</th><th scope="col" class="is-num">Cash received</th><th scope="col" class="is-num">Collection</th><th scope="col" class="is-num">Outstanding</th><th scope="col" class="is-num">Expenses</th><th scope="col" class="is-num">Net</th></tr></thead>
              <tbody>
                ${o.properties.map((p) => html`
                  <tr>
                    <td><a href="#/properties/${p.id}">${p.name}</a></td>
                    <td class="is-num num">${money(p.charged, { whole: true })}</td>
                    <td class="is-num num">${money(p.collected, { whole: true })}</td>
                    <td class="is-num num">${p.rate === null ? '—' : percent(p.rate)}</td>
                    <td class="is-num num ${p.outstanding ? 'text-danger' : ''}">${money(p.outstanding, { whole: true })}</td>
                    <td class="is-num num">${money(p.expenses, { whole: true })}</td>
                    <td class="is-num num ${p.net < 0 ? 'text-danger' : ''}">${money(p.net, { whole: true })}</td>
                  </tr>`)}
              </tbody>
            </table>
          </div>` : html`<div style="padding:0 24px 24px">${emptyState({ iconName: 'building', title: 'No activity in this period' })}</div>`}
      </section>
      <section class="card">
        ${cardHead('Recent transactions', html`<a class="btn btn--ghost btn--sm" href="#/payments?${range}">All payments</a>`)}
        ${o.transactions.length ? html`
          <div class="ledger-list">
            ${o.transactions.map((t) => ledgerRow({
              href: t.href, iconName: TX_ICON[t.kind][0], tone: t.kind === 'payment' && t.reversed ? '' : TX_ICON[t.kind][1],
              title: t.title, sub: `${date(t.date)} · ${t.detail}`, amountText: txAmount(t), note: txNote(t),
            }))}
          </div>` : emptyState({ iconName: 'wallet', title: 'No transactions in this period' })}
      </section>
    </div>

    <p class="meta">Collection rate = paid so far on charges due in the period ÷ those charges. Net rental income is on a cash basis: money received less expenses paid, in the period. Security deposits are held for tenants and never counted as income.</p>`;

  return {
    title: 'Financial overview',
    breadcrumbs: [{ label: 'Finance' }, { label: 'Overview' }],
    actions: [
      { id: 'expense', label: 'Record expense', icon: 'receipt' },
      { id: 'record', label: 'Record payment', icon: 'plus', variant: 'primary' },
    ],
    html: page,
    onAction(id) {
      if (id === 'record') actions.recordPayment();
      if (id === 'expense') actions.addExpense();
    },
    mount(root) {
      const cleanup = createCleanup();
      cleanup.add(bindPeriodPicker(root, nav.go));
      cleanup.add(bindTooltips(root));
      return cleanup.run;
    },
  };
}

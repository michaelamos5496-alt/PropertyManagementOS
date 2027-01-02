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
import { unitName } from '../utils/unitName.js';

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
  // Links carry the same dates to the page they open (as a custom period, so they are honoured).
  const range = `p=custom&from=${period.from}&to=${period.to}`;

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

    <div class="kpi-grid kpi-grid--finance">
      ${kpi({ label: 'Rent charged', iconName: 'file', value: money(k.rentCharged, { whole: true }), note: 'Charges falling due in the period', href: `#/charges?status=all&${range}` })}
      ${kpi({ label: 'Cash received', iconName: 'wallet', value: money(k.rentCollected, { whole: true }), note: `${pluralize(k.paymentsCount, 'payment')} received in the period`, tone: 'success', href: `#/payments?${range}` })}
      ${kpi({ label: 'Outstanding', iconName: 'clock', value: money(k.outstanding, { whole: true }), note: `${pluralize(k.tenantsInArrears, 'tenant')} with a balance due`, href: '#/arrears' })}
      ${kpi({ label: 'Overdue', iconName: 'alert', value: money(k.overdue, { whole: true }), note: 'Past the due date', tone: k.overdue ? 'danger' : '', href: '#/arrears' })}
      ${kpi({ label: 'Collection rate', iconName: 'checkCircle', value: k.collectionRate === null ? '—' : percent(k.collectionRate), note: k.collectionRate === null ? 'Nothing has fallen due yet' : `${money(k.settled, { whole: true })} of ${money(k.dueSoFar, { whole: true })} due so far` })}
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
                ${avatar(t.tenantName, { size: 'sm', tenant: t.tenantId })}
                <span style="min-width:0"><span class="ledger-row__title" style="display:block">${t.tenantName}</span>
                <span class="ledger-row__sub" style="display:block">${t.propertyName} · ${unitName(t.unitLabel)}</span></span>
                <span class="ledger-row__amount num ${t.overdue ? 'text-danger' : ''}">${money(t.outstanding)}<small>${t.daysOverdue ? `oldest ${pluralize(t.daysOverdue, 'day')} overdue` : 'due today'}</small></span>
              </a>`)}
          </div>` : emptyState({ iconName: 'checkCircle', title: 'Nothing outstanding', text: 'Every charge due so far is paid.' })}
      </section>
    </div>

    <div class="finance-grid">
      <section class="card card--flush">
        ${cardHead('Property performance', html`<a class="btn btn--ghost btn--sm" href="#/reports?kind=property_income&${range}">Full report</a>`)}
        ${o.properties.length ? html`
          <ul class="perf-list">
            ${o.properties.map((p) => {
              const facts = [
                p.charged ? html`<span>Due so far <b class="num">${money(p.charged, { whole: true })}</b></span>` : '',
                p.charged ? html`<span>Paid toward it <b class="num">${money(p.paid, { whole: true })}</b></span>` : '',
                p.collected ? html`<span title="All payments received in the period, including arrears and rent paid in advance">Cash received <b class="num">${money(p.collected, { whole: true })}</b></span>` : '',
                p.outstanding ? html`<span class="text-danger">Owed <b class="num">${money(p.outstanding, { whole: true })}</b></span>` : '',
                p.expenses ? html`<span>Spent <b class="num">${money(p.expenses, { whole: true })}</b></span>` : '',
              ].filter(Boolean);
              return html`
                <li class="perf-row">
                  <div class="perf-row__top">
                    <a class="perf-row__name" href="#/properties/${p.id}?tab=payments">${p.name}</a>
                    <span class="perf-row__net num ${p.net < 0 ? 'text-danger' : ''}" title="Received minus expenses">${money(p.net, { whole: true })}<small>net</small></span>
                  </div>
                  ${p.rate === null
                    ? html`<p class="perf-row__none">No rent has fallen due yet in this period</p>`
                    : html`<div class="perf-row__meter" role="meter" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(p.rate * 100)}" aria-label="${p.name}: ${percent(p.rate)} of rent due so far paid">
                        <span class="perf-bar"><span class="perf-bar__fill" style="width:${(p.rate * 100).toFixed(1)}%"></span></span>
                        <span class="num">${percent(p.rate)} of rent due so far paid</span>
                      </div>`}
                  <div class="perf-row__facts">${facts}</div>
                </li>`;
            })}
          </ul>
          <div class="perf-total">
            <span>${pluralize(o.properties.length, 'property', 'properties')} with activity</span>
            <span class="num">Received <b>${money(o.properties.reduce((t, p) => t + p.collected, 0), { whole: true })}</b> · Net <b>${money(o.properties.reduce((t, p) => t + p.net, 0), { whole: true })}</b></span>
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
    breadcrumbs: [{ label: 'Finance' }, { label: 'Financial overview' }],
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

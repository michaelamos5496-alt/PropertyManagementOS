/**
 * Expenses — #/expenses?p=…&from&to&property&category&q&sort&void
 * Money spent on properties (or company-wide), with filters, totals by
 * category and CSV export. Recording only: no accounts-payable workflow.
 */

import { html, delegate, createCleanup } from '../utils/dom.js';
import { money, date, pluralize, percent } from '../utils/format.js';
import { downloadCSV } from '../utils/csv.js';
import * as repo from '../services/repository.js';
import { emptyState, cardHead } from '../components/ui.js';
import {
  selectFilter, searchFilter, bindFilters, queryNav, pageHead, periodPicker, bindPeriodPicker, periodFromQuery, kpi,
} from '../components/financeViews.js';
import { unitName } from '../utils/unitName.js';

const { EXPENSE_CATEGORIES } = repo.catalog;
const SORTS = [['date_desc', 'Newest first'], ['date_asc', 'Oldest first'], ['amount_desc', 'Largest amount']];

export default async function expensesPage(ctx) {
  const { orgId, query, actions } = ctx;
  const nav = queryNav(ctx);
  const period = periodFromQuery(query, 'year');
  const f = {
    from: period.from, to: period.to, propertyId: query.property || '', category: query.category || '', query: query.q || '',
    includeVoided: query.void === '1', sort: query.sort || 'date_desc',
  };
  const [list, filters] = await Promise.all([repo.listExpenses(orgId, f), repo.listFinanceFilters(orgId)]);
  const live = list.filter((e) => !e.voided);
  const total = live.reduce((s, e) => s + e.amount, 0);
  const byCat = Object.entries(live.reduce((m, e) => ({ ...m, [e.category]: (m[e.category] || 0) + e.amount }), {})).sort((a, b) => b[1] - a[1]);
  const byProp = Object.entries(live.reduce((m, e) => ({ ...m, [e.propertyName || 'Company-wide']: (m[e.propertyName || 'Company-wide'] || 0) + e.amount }), {})).sort((a, b) => b[1] - a[1]);
  const filtered = Boolean(f.propertyId || f.category || f.query || f.includeVoided);

  const page = html`
    ${pageHead({ meta: 'Finance', title: 'Expenses', lede: 'Costs of running each property: repairs, utilities, cleaning, security, insurance, rates and staff.' })}
    <div class="toolbar finance-period">${periodPicker(period)}</div>
    <div class="kpi-grid">
      ${kpi({ label: 'Total spent', iconName: 'receipt', value: money(total, { whole: true }), note: pluralize(live.length, 'expense') })}
      ${kpi({ label: 'Largest category', iconName: 'layers', value: byCat[0] ? EXPENSE_CATEGORIES[byCat[0][0]] : '—', note: byCat[0] ? `${money(byCat[0][1], { whole: true })} · ${percent(byCat[0][1] / total)}` : '' })}
      ${kpi({ label: 'Highest-cost property', iconName: 'building', value: byProp[0]?.[0] || '—', note: byProp[0] ? money(byProp[0][1], { whole: true }) : '' })}
      ${kpi({ label: 'Average expense', iconName: 'coins', value: live.length ? money(total / live.length, { whole: true }) : '—', note: 'In the period' })}
    </div>
    <div class="fin-filters" role="search">
      ${searchFilter(f.query, 'Search title, vendor, reference')}
      ${selectFilter('property', 'Property', [['', 'All properties'], ['company', 'Company-wide only'], ...filters.properties.map((p) => [p.id, p.name])], f.propertyId)}
      ${selectFilter('category', 'Category', [['', 'All categories'], ...Object.entries(EXPENSE_CATEGORIES)], f.category)}
      ${selectFilter('void', 'Voided', [['', 'Hide voided'], ['1', 'Include voided']], f.includeVoided ? '1' : '')}
      ${selectFilter('sort', 'Sort', SORTS, f.sort)}
      ${filtered ? html`<button class="btn btn--ghost btn--sm" type="button" data-clear>Clear</button>` : ''}
    </div>
    <div class="finance-grid">
      <div class="card card--flush">
        ${list.length ? html`
          <div class="table-wrap table-wrap--flat">
            <table class="table table--compact">
              <thead><tr><th scope="col">Date</th><th scope="col">Expense</th><th scope="col">Category</th><th scope="col">Linked to</th><th scope="col">Vendor</th><th scope="col">Paid by</th><th scope="col" class="is-num">Amount</th></tr></thead>
              <tbody>
                ${list.map((e) => html`
                  <tr data-href="#/expenses/${e.id}" class="${e.voided ? 'is-muted' : ''}">
                    <td class="num nowrap">${date(e.date)}</td>
                    <td><a href="#/expenses/${e.id}">${e.title}</a><span class="table__sub">${e.reference}${e.voided ? ' · void' : ''}</span></td>
                    <td>${e.categoryLabel}</td>
                    <td>${e.propertyName || html`<span class="subtle">Company-wide</span>`}${e.buildingName || e.unitLabel ? html`<span class="table__sub">${[e.buildingName, e.unitLabel ? `${unitName(e.unitLabel)}` : ''].filter(Boolean).join(' · ')}</span>` : ''}</td>
                    <td>${e.vendor || '—'}</td>
                    <td>${e.methodLabel}</td>
                    <td class="is-num num ${e.voided ? 'text-muted-strike' : ''}">${money(e.amount)}</td>
                  </tr>`)}
              </tbody>
              <tfoot><tr><td colspan="6">${pluralize(live.length, 'expense')}${list.length > live.length ? ` (+${list.length - live.length} void, excluded)` : ''}</td><td class="is-num num">${money(total)}</td></tr></tfoot>
            </table>
          </div>` : html`<div style="padding:24px">${emptyState({ iconName: 'receipt', title: 'No expenses in this selection', text: 'Change the period or filters, or record an expense.' })}</div>`}
      </div>
      <section class="card">
        ${cardHead('By category')}
        ${byCat.length ? html`
          <div class="ledger-list">
            ${byCat.map(([k, v]) => html`
              <div class="ledger-row" style="grid-template-columns:minmax(0,1fr) auto">
                <span><span class="ledger-row__title" style="display:block">${EXPENSE_CATEGORIES[k]}</span><span class="ledger-row__sub" style="display:block">${percent(v / total)} of spending</span></span>
                <span class="ledger-row__amount num">${money(v)}</span>
              </div>`)}
          </div>` : html`<p class="meta">Nothing spent in this period.</p>`}
      </section>
    </div>`;

  const exportCsv = () => downloadCSV(`expenses-${period.from}-to-${period.to}.csv`, [
    { label: 'Reference', value: (e) => e.reference }, { label: 'Date', value: (e) => e.date }, { label: 'Title', value: (e) => e.title },
    { label: 'Category', value: (e) => e.categoryLabel }, { label: 'Property', value: (e) => e.propertyName || 'Company-wide' },
    { label: 'Building', value: (e) => e.buildingName || '' }, { label: 'Unit', value: (e) => e.unitLabel || '' },
    { label: 'Vendor', value: (e) => e.vendor }, { label: 'Paid by', value: (e) => e.methodLabel }, { label: 'Transaction ref', value: (e) => e.transactionRef },
    { label: 'Amount', value: (e) => e.amount.toFixed(2) }, { label: 'Currency', value: (e) => e.currency }, { label: 'Void', value: (e) => (e.voided ? 'yes' : '') },
  ], list);

  return {
    title: 'Expenses',
    breadcrumbs: [{ label: 'Finance', href: '#/finance' }, { label: 'Expenses' }],
    actions: [
      { id: 'csv', label: 'Export CSV', icon: 'download' },
      { id: 'add', label: 'Record expense', icon: 'plus', variant: 'primary' },
    ],
    html: page,
    onAction(id) {
      if (id === 'add') actions.addExpense();
      if (id === 'csv') exportCsv();
    },
    mount(root) {
      const cleanup = createCleanup();
      cleanup.add(bindPeriodPicker(root, (patch) => nav.go({ ...patch, p: patch.p === null ? 'month' : patch.p })));
      cleanup.add(bindFilters(root, (patch) => nav.go(Object.fromEntries(Object.entries(patch).map(([k, v]) => [k, k === 'sort' && v === 'date_desc' ? null : v])))));
      nav.restore(root);
      cleanup.add(delegate(root, 'click', '[data-clear]', () => nav.go({ property: null, category: null, q: null, void: null, sort: null })));
      cleanup.add(delegate(root, 'click', 'tr[data-href]', (event, row) => {
        if (!event.target.closest('a, button')) ctx.navigate(row.dataset.href);
      }));
      return cleanup.run;
    },
  };
}

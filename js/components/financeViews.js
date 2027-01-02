/**
 * Shared presentation for the finance module: status vocabularies, the
 * period picker, KPI tiles, the expected-vs-collected chart, filter bars
 * and report tables. Numbers are right-aligned, tabular and never
 * decorated: clarity first.
 */

import { html, delegate } from '../utils/dom.js';
import { money, date, percent, isoDate } from '../utils/format.js';
import { PERIOD_PRESETS, periodText, resolvePeriod } from '../utils/periods.js';
import { invoiceNumber } from '../utils/invoice.js';
import { icon } from './icons.js';
import { FIE_ICON } from './brand.js';
import { greetingName } from '../utils/whatsapp.js';
import { badge, emptyState, CHARGE_STATUS } from './ui.js';
import { isWhole } from '../utils/unitName.js';

export { CHARGE_STATUS };

export const PAYMENT_STATUS = {
  confirmed: { label: 'Confirmed', tone: 'success' },
  reversed: { label: 'Reversed', tone: 'danger' },
};

export const DEPOSIT_STATUS = {
  expected: { label: 'Expected', tone: 'info' },
  partially_received: { label: 'Partially received', tone: 'warning' },
  held: { label: 'Held', tone: 'success' },
  partially_refunded: { label: 'Partially refunded', tone: 'warning' },
  refunded: { label: 'Refunded', tone: 'plain' },
  forfeited: { label: 'Forfeited', tone: 'danger' },
};

export const statusOf = (map, key) => {
  const e = map[key] || { label: key, tone: '' };
  return badge(e.label, e.tone);
};

/** Signed, right-aligned money cell content. */
export const amount = (value, { sign = '', tone = '' } = {}) => html`<span class="num ${tone ? `text-${tone}` : ''}">${sign}${money(value)}</span>`;

/* ---- Period picker ----------------------------------------------------- */

export function periodPicker(period) {
  return html`
    <div class="period-picker" data-period-picker>
      <div class="segmented segmented--sm" role="group" aria-label="Date range">
        ${PERIOD_PRESETS.map((p) => html`<button class="segmented__option" type="button" data-period="${p.id}" aria-pressed="${p.id === period.preset}">${p.label}</button>`)}
      </div>
      <div class="period-picker__custom" ${period.preset === 'custom' ? '' : 'hidden'} data-period-custom>
        <label class="sr-only" for="period-from">From</label>
        <input class="input input--sm" type="date" id="period-from" value="${period.from}" data-period-from>
        <span class="subtle">to</span>
        <label class="sr-only" for="period-to">To</label>
        <input class="input input--sm" type="date" id="period-to" value="${period.to}" data-period-to>
        <button class="btn btn--secondary btn--sm" type="button" data-period-apply>Apply</button>
      </div>
      <span class="period-picker__text meta">${periodText(period)}</span>
    </div>`;
}

/** onChange({ p, from, to }) with the query fields to set. */
export function bindPeriodPicker(root, onChange) {
  const offs = [
    delegate(root, 'click', '[data-period]', (_e, el) => {
      const id = el.dataset.period;
      if (id === 'custom') {
        root.querySelector('[data-period-custom]')?.removeAttribute('hidden');
        root.querySelectorAll('[data-period]').forEach((b) => b.setAttribute('aria-pressed', String(b === el)));
        root.querySelector('[data-period-from]')?.focus();
        return;
      }
      onChange({ p: id === 'month' ? null : id, from: null, to: null });
    }),
    delegate(root, 'click', '[data-period-apply]', () => {
      const from = root.querySelector('[data-period-from]').value;
      const to = root.querySelector('[data-period-to]').value;
      if (!from || !to || from > to) return;
      onChange({ p: 'custom', from, to });
    }),
  ];
  return () => offs.forEach((off) => off());
}

/* ---- KPI tiles ----------------------------------------------------------- */

export function kpi({ label, value, note = '', iconName = '', tone = '', href = '' }) {
  const body = html`
    <div class="stat-tile__label">${iconName ? icon(iconName, 14) : ''} ${label}</div>
    <div class="stat-tile__value figure num ${tone ? `text-${tone}` : ''}">${value}</div>
    ${note ? html`<div class="stat-tile__note">${note}</div>` : ''}`;
  return href
    ? html`<a class="card stat-tile kpi-tile" href="${href}">${body}</a>`
    : html`<div class="card stat-tile kpi-tile">${body}</div>`;
}

/* ---- Expected vs collected ---------------------------------------------- */

/** series: [{ label, expected, collected }] — paired thin bars per bucket. */
export function pairChart(series, { height = 160 } = {}) {
  const max = Math.max(1, ...series.flatMap((s) => [s.expected, s.collected]));
  const dense = series.length > 16;
  return html`
    <figure class="pair-chart ${dense ? 'pair-chart--dense' : ''}" style="--plot-h:${height}px">
      <div class="pair-chart__legend">
        <span><i class="pair-chart__key pair-chart__key--expected"></i>Rent due</span>
        <span><i class="pair-chart__key pair-chart__key--collected"></i>Cash received</span>
      </div>
      <div class="pair-chart__plot" role="list" aria-label="Rent due and cash received by period">
        ${series.map((s) => html`
          <div class="pair-chart__col" role="listitem" tabindex="0" data-tip="${s.label}\nRent due ${money(s.expected)}\nCash received ${money(s.collected)}" aria-label="${s.label}: rent due ${money(s.expected)}, cash received ${money(s.collected)}">
            <span class="pair-chart__bar pair-chart__bar--expected" style="--h:${((s.expected / max) * 100).toFixed(1)}%"></span>
            <span class="pair-chart__bar pair-chart__bar--collected" style="--h:${((s.collected / max) * 100).toFixed(1)}%"></span>
          </div>`)}
      </div>
      <figcaption class="tick-chart__axis"><span>${series[0]?.label || ''}</span><span>${series.at(-1)?.label || ''}</span></figcaption>
    </figure>`;
}

/* ---- Filter controls ------------------------------------------------------ */

export const selectFilter = (name, label, entries, value) => html`
  <label class="filter">
    <span class="sr-only">${label}</span>
    <select class="input input--sm" data-filter="${name}" aria-label="${label}">
      ${entries.map(([v, l]) => html`<option value="${v}" ${String(v) === String(value ?? '') ? 'selected' : ''}>${l}</option>`)}
    </select>
  </label>`;

export const searchFilter = (value, placeholder = 'Search') => html`
  <label class="input-icon filter filter--search">
    ${icon('search', 15)}
    <span class="sr-only">${placeholder}</span>
    <input class="input input--sm" type="search" data-filter="q" value="${value || ''}" placeholder="${placeholder}" autocomplete="off">
  </label>`;

/**
 * Wire [data-filter] controls to the query string. Text search waits for a
 * pause in typing; selects apply at once.
 */
export function bindFilters(root, setQuery) {
  let timer;
  const offs = [
    delegate(root, 'change', 'select[data-filter], input[type="date"][data-filter]', (_e, el) => setQuery({ [el.dataset.filter]: el.value || null })),
    delegate(root, 'input', 'input[data-filter]:not([type="date"])', (_e, el) => {
      clearTimeout(timer);
      timer = setTimeout(() => setQuery({ [el.dataset.filter]: el.value.trim() || null }), 350);
    }),
  ];
  return () => { clearTimeout(timer); offs.forEach((off) => off()); };
}

/** Keep focus and caret in the search box across a re-render. */
export function restoreSearchFocus(root, wasFocused, caret) {
  if (!wasFocused) return;
  const input = root.querySelector('input[data-filter="q"]');
  if (!input) return;
  input.focus();
  try { input.setSelectionRange(caret, caret); } catch { /* type=search may refuse */ }
}

/** The period selected in the URL (?p=…&from=…&to=…), defaulting to this month. */
export const periodFromQuery = (query, fallback = 'month') => resolvePeriod(query.p || fallback, { from: query.from, to: query.to });

/**
 * Filter navigation for list pages: write the query string, re-render, and
 * keep the caret in the search box if that is where the user was typing.
 */
let pendingCaret = null;
export function queryNav(ctx) {
  return {
    go(patch) {
      const el = document.activeElement;
      pendingCaret = el?.dataset?.filter === 'q' ? el.selectionStart ?? el.value.length : null;
      ctx.setQuery(patch);
      ctx.reload();
    },
    restore(root) {
      if (pendingCaret !== null) restoreSearchFocus(root, true, pendingCaret);
      pendingCaret = null;
    },
  };
}

/** Compact audit trail list. */
export function auditList(entries) {
  if (!entries?.length) return html`<p class="meta">No history recorded.</p>`;
  return html`
    <div class="audit-list">
      ${entries.map((a) => html`
        <div class="audit-item">
          <div>
            <div class="audit-item__text">${a.summary}</div>
            ${a.reason ? html`<div class="audit-item__reason">Reason: ${a.reason}</div>` : ''}
            <div class="audit-item__meta">${a.actor} · ${date(a.at.slice(0, 10))} ${a.at.slice(11, 16)}</div>
          </div>
        </div>`)}
    </div>`;
}

/** Ledger-style row used for recent transactions. */
export function ledgerRow({ href, iconName, tone = '', title, sub = '', amountText, note = '' }) {
  return html`
    <a class="ledger-row" href="${href}">
      <span class="ledger-row__icon ${tone ? `ledger-row__icon--${tone}` : ''}">${icon(iconName, 15)}</span>
      <span style="min-width:0"><span class="ledger-row__title" style="display:block">${title}</span><span class="ledger-row__sub" style="display:block">${sub}</span></span>
      <span class="ledger-row__amount num">${amountText}${note ? html`<small>${note}</small>` : ''}</span>
    </a>`;
}

/** Page heading shared by finance pages. */
export const pageHead = ({ meta = '', title, lede = '', tools = '' }) => html`
  <section class="page-head finance-head">
    <div>
      ${meta ? html`<p class="page-head__meta">${meta}</p>` : ''}
      <h1 class="display page-head__title">${title}</h1>
      ${lede ? html`<p class="page-head__lede">${lede}</p>` : ''}
    </div>
    ${tools}
  </section>`;

/** Not-found page for a finance record. */
export const notFoundPage = (kind, listHref, listLabel) => ({
  title: `${kind} not found`,
  breadcrumbs: [{ label: listLabel, href: listHref }, { label: 'Not found' }],
  html: html`
    <div class="page-head"><div><p class="page-head__meta">${listLabel}</p><h1 class="display">${kind} not found</h1></div></div>
    <div class="card">${emptyState({ iconName: 'search', title: 'This record could not be found', text: 'It may belong to another organisation, or the link may be out of date.', action: html`<a class="btn btn--primary" href="${listHref}">${listLabel}</a>` })}</div>`,
});

/* ---- Report table ---------------------------------------------------------- */

export function cellText(col, value) {
  if (value === null || value === undefined || value === '') return '';
  if (col.type === 'money') return money(value);
  if (col.type === 'date') return /^\d{4}-\d{2}-\d{2}/.test(value) ? date(String(value).slice(0, 10)) : value;
  if (col.type === 'percent') return percent(value);
  return String(value);
}

/** CSV value: plain numbers (2 decimals) for money, ISO dates. */
export function csvValue(col, value) {
  if (value === null || value === undefined) return '';
  if (col.type === 'money') return Number(value).toFixed(2);
  if (col.type === 'percent') return (Number(value) * 100).toFixed(1);
  if (col.type === 'date' && /^\d{4}-\d{2}-\d{2}/.test(value)) return isoDate(String(value).slice(0, 10));
  return value;
}

export function reportTable(report) {
  const numeric = (c) => ['money', 'number', 'percent'].includes(c.type);
  return html`
    <div class="table-wrap">
      <table class="table table--report">
        <thead><tr>${report.columns.map((c) => html`<th scope="col" class="${numeric(c) ? 'is-num' : ''}">${c.label}</th>`)}</tr></thead>
        <tbody>
          ${report.rows.length ? report.rows.map((r) => html`
            <tr>${report.columns.map((c, i) => html`<td class="${numeric(c) ? 'is-num num' : ['reference', 'lease', 'date', 'dueDate'].includes(c.key) || c.type === 'date' ? 'nowrap' : ''}">${i === 0 && r.href ? html`<a href="${r.href}">${cellText(c, r[c.key])}</a>` : cellText(c, r[c.key])}</td>`)}</tr>`)
          : html`<tr><td colspan="${report.columns.length}" class="subtle" style="text-align:center;padding:28px">Nothing to report for this selection.</td></tr>`}
        </tbody>
        ${report.totals ? html`<tfoot><tr>${report.columns.map((c, i) => html`<td class="${numeric(c) ? 'is-num num' : ['reference', 'lease', 'date', 'dueDate'].includes(c.key) || c.type === 'date' ? 'nowrap' : ''}">${i === 0 ? report.totals[c.key] || 'Total' : cellText(c, report.totals[c.key])}</td>`)}</tr></tfoot>` : ''}
      </table>
    </div>`;
}

/** The contact line under the company's name on documents. */
export const contactLine = (org) => [org.address, org.phone, org.email, org.registrationNumber ? `Reg. no. ${org.registrationNumber}` : '']
  .filter(Boolean).join(' · ');

/** The organisation's letterhead for printable documents. */
export function letterhead(org, title, meta = '') {
  return html`
    <header class="doc-head">
      <div class="doc-head__org">
        <img class="doc-head__logo" src="${org.logo || FIE_ICON}" alt="" width="44" height="44">
        <div>
          <div class="doc-head__name">${org.name}</div>
          <div class="doc-head__contact">${contactLine(org)}</div>
        </div>
      </div>
      <div class="doc-head__title">
        <div class="doc-head__doc">${title}</div>
        ${meta ? html`<div class="doc-head__meta">${meta}</div>` : ''}
      </div>
    </header>`;
}

/** Note shown on every finance form and page that records money. */
export const manualNotice = () => html`
  <div class="notice">${icon('shield', 16)}<span>Payments are recorded manually by staff from money already received. FIE does not collect or process payments, and nothing here contacts a bank or Mobile Money provider. Demonstration data is saved in this browser only.</span></div>`;

/** A bill as a message: what it is for, how much, by when, and its reference. */
export const invoiceMessage = (c, company) => `Hello ${greetingName(c.tenantName)}, this is ${company}. You have a new bill: ${c.description}, ${money(c.amountDue)}, to pay by ${date(c.dueDate)}. Invoice ${invoiceNumber(c)}.${c.bill.reference ? ` Reference: ${c.bill.reference}.` : ''}${c.bill.note ? ` ${c.bill.note.replace(/[^.!?]$/, '$&.')}` : ''} Thank you.`;

/** A receipt as a WhatsApp message: amount, date, what it paid, receipt number, balance left. */
export function receiptMessage(r) {
  const settled = [...new Set((r.lines || []).map((l) => l.description))];
  return [
    `Hello ${greetingName(r.tenantName)}, thank you. ${r.organisation?.name || 'We'} ${r.organisation?.name ? 'has' : 'have'} received ${money(r.amount)} from you on ${date(r.paidOn)}`,
    `${r.unitLabel && r.unitLabel !== '—' ? ` for ${isWhole(r.unitLabel) ? 'the house' : `unit ${r.unitLabel}`}` : ''}${settled.length ? ` (${settled.slice(0, 3).join(', ')}${settled.length > 3 ? '…' : ''})` : ''}.`,
    ` Receipt ${r.receiptNumber}.`,
    r.leaseBalance > 0 ? ` Balance still due on your lease: ${money(r.leaseBalance)}.` : ' Your lease is fully paid up to date.',
  ].join('');
}

/** A deposit statement as a WhatsApp message. */
export function depositMessage(d) {
  return [
    `Hello ${greetingName(d.tenantName)}, this is ${d.organisation?.name || 'your landlord'}.`,
    ` Deposit statement ${d.reference}${d.unitLabel ? ` for ${isWhole(d.unitLabel) ? 'the house' : `unit ${d.unitLabel}`}` : ''}:`,
    ` we hold ${money(d.held)} of your security deposit`,
    d.expected ? ` (agreed ${money(d.expected)})` : '',
    d.outstanding > 0 ? `, and ${money(d.outstanding)} is still to be paid.` : '.',
    ' Thank you.',
  ].join('');
}

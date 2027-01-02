/**
 * Expense — #/expenses/:id
 * Details, links, attachment name and history. Edit or void (with reason);
 * a voided expense stays on record and is excluded from totals.
 */

import { html, createCleanup } from '../utils/dom.js';
import { money, date } from '../utils/format.js';
import * as repo from '../services/repository.js';
import { icon } from '../components/icons.js';
import { cardHead } from '../components/ui.js';
import { auditList, pageHead, notFoundPage } from '../components/financeViews.js';
import { openExpenseForm, openVoidExpenseForm } from '../components/financeForms.js';
import { unitName } from '../utils/unitName.js';

export default async function expenseDetailPage(ctx) {
  const { params, orgId } = ctx;
  const e = await repo.getExpense(params.id);
  if (!e || e.organisationId !== orgId) return notFoundPage('Expense', '#/expenses', 'Expenses');

  const facts = [
    ['Amount', html`<span class="num"><strong>${money(e.amount)}</strong></span> <span class="subtle">${e.currency}</span>`],
    ['Date', date(e.date)],
    ['Category', e.categoryLabel],
    ['Property', e.propertyId ? html`<a href="#/properties/${e.propertyId}">${e.propertyName}</a>` : 'Company-wide'],
    ...(e.buildingName ? [['Building', e.buildingName]] : []),
    ...(e.unitId ? [['Room / unit', html`<a href="#/properties/${e.propertyId}/units/${e.unitId}">${unitName(e.unitLabel)}</a>`]] : []),
    ['Vendor / payee', e.vendor || '—'],
    ['Paid by', e.methodLabel],
    ['Transaction ref.', e.transactionRef || '—'],
    ['Receipt / invoice', e.attachment ? html`${icon('file', 14)} ${e.attachment.name} <span class="subtle">(name only, not uploaded)</span>` : '—'],
    ['Recorded', `${date(e.createdAt.slice(0, 10))} by ${e.createdBy}`],
    ...(e.updatedAt ? [['Last edited', `${date(e.updatedAt.slice(0, 10))} by ${e.updatedBy}`]] : []),
  ];

  const page = html`
    ${pageHead({ meta: `${e.reference} · ${e.categoryLabel}`, title: e.title, lede: `${money(e.amount)} on ${date(e.date)} · ${e.propertyName || 'Company-wide'}` })}
    ${e.voided ? html`<div class="void-banner">Void since ${date(e.voidedAt.slice(0, 10))} (${e.voidedBy}): ${e.voidReason}. Excluded from all totals and reports.</div>` : ''}
    <div class="fin-detail">
      <div class="fin-detail__main">
        <section class="card">
          ${cardHead('Expense')}
          <dl class="kv">${facts.map(([k, v]) => html`<dt>${k}</dt><dd>${v}</dd>`)}</dl>
          ${e.description ? html`<p style="margin-top:16px">${e.description}</p>` : ''}
          ${e.notes ? html`<p class="meta" style="margin-top:8px">Notes: ${e.notes}</p>` : ''}
        </section>
      </div>
      <div class="fin-detail__side">
        <section class="card">
          ${cardHead('History')}
          ${auditList(e.audit)}
        </section>
      </div>
    </div>`;

  return {
    title: e.reference,
    breadcrumbs: [{ label: 'Finance', href: '#/finance' }, { label: 'Expenses', href: '#/expenses' }, { label: e.reference }],
    actions: e.voided ? [] : [
      { id: 'void', label: 'Void', icon: 'close' },
      { id: 'edit', label: 'Edit', icon: 'edit', variant: 'primary' },
    ],
    html: page,
    onAction(id) {
      if (id === 'edit') openExpenseForm({ orgId, expense: e });
      if (id === 'void') openVoidExpenseForm({ expense: e });
    },
    mount() {
      return createCleanup().run;
    },
  };
}

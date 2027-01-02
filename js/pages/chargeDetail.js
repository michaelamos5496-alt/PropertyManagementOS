/**
 * Charge — #/charges/:id
 * Amount, adjustments, payments allocated to it, follow-ups and the audit
 * trail. Actions: record payment, edit (only while nothing is paid or
 * adjusted), adjust, cancel, add a follow-up note.
 */

import { html, createCleanup } from '../utils/dom.js';
import { money, date, pluralize } from '../utils/format.js';
import * as repo from '../services/repository.js';
import { invoiceNumber } from '../utils/invoice.js';
import { cardHead } from '../components/ui.js';
import { CHARGE_STATUS, statusOf, auditList, pageHead, notFoundPage } from '../components/financeViews.js';
import { openBillForm, openChargeForm, openAdjustChargeForm, openCancelChargeForm, openFollowUpForm } from '../components/financeForms.js';
import { homeName, unitName } from '../utils/unitName.js';

export default async function chargeDetailPage(ctx) {
  const { params, orgId, actions } = ctx;
  const c = await repo.getCharge(params.id);
  if (!c || c.organisationId !== orgId) return notFoundPage('Charge', '#/charges', 'Charges');
  const cancelled = c.status === 'cancelled';
  const rows = [...c.allocations.filter((a) => !a.releasedAt), ...c.allocations.filter((a) => a.releasedAt)];

  const facts = [
    ['Tenant', html`<a href="#/tenants/${c.tenantId}?tab=financial">${c.tenantName}</a>${c.tenantPhone ? html` <span class="subtle">· ${c.tenantPhone}</span>` : ''}`],
    ['Property · unit', html`<a href="#/properties/${c.propertyId}">${c.propertyName}</a> · <a href="#/properties/${c.propertyId}/units/${c.unitId}">${unitName(c.unitLabel)}</a>`],
    ['Lease', c.leaseReference ? html`<a href="#/leases/${c.leaseId}">${c.leaseReference}</a>` : '—'],
    ['Type', c.kind === 'rent' ? 'Rent' : 'Other charge'],
    ['Billing period', c.periodStart === c.periodEnd ? date(c.periodStart) : `${date(c.periodStart)} – ${date(c.periodEnd)}`],
    ['Issued', date(c.issueDate)],
    ['Due', html`${date(c.dueDate)}${c.daysOverdue ? html` <span class="text-danger">· ${pluralize(c.daysOverdue, 'day')} overdue</span>` : ''}`],
    ['Currency', c.currency],
    ['Created', `${date(c.createdAt.slice(0, 10))} by ${c.createdBy}${c.source === 'schedule' ? ' (lease schedule)' : ''}`],
    ...(cancelled ? [['Cancelled', `${date(c.cancelledAt.slice(0, 10))}${c.cancelledBy ? ` by ${c.cancelledBy}` : ''} · ${c.cancelReason || ''}`]] : []),
    ...(c.bill ? [['Invoice', html`<a href="#/invoices/${c.id}">${invoiceNumber(c)}</a>`], ['Sent as a bill', date(c.bill.sentAt.slice(0, 10))], ...(c.bill.reference ? [['Bill reference', c.bill.reference]] : []), ...(c.bill.note ? [['Note to the tenant', c.bill.note]] : [])] : []),
    ...(c.notes ? [['Notes', c.notes]] : []),
  ];

  const page = html`
    ${pageHead({ meta: c.reference, title: c.description, lede: `${c.tenantName} · ${homeName(c.unitLabel, c.propertyName)}` })}
    ${cancelled ? html`<div class="void-banner">This charge is cancelled and no longer owed${c.cancelReason ? `: ${c.cancelReason}` : ''}. It is kept for the record.</div>` : ''}
    <div class="fin-detail">
      <div class="fin-detail__main">
        <section class="card">
          <div class="card__head"><h3 class="card__title">Balance</h3><div class="card__tools">${statusOf(CHARGE_STATUS, c.status)}</div></div>
          <dl class="figure-row">
            <div class="figure-row__item"><dt>Original amount</dt><dd class="num">${money(c.amountOriginal)}</dd></div>
            <div class="figure-row__item"><dt>Adjustments</dt><dd class="num">${c.adjustment ? `${c.adjustment > 0 ? '+' : '−'}${money(Math.abs(c.adjustment))}` : '—'}</dd></div>
            <div class="figure-row__item"><dt>Amount due</dt><dd class="num">${money(c.amountDue)}</dd></div>
            <div class="figure-row__item"><dt>Paid</dt><dd class="num text-success">${money(c.amountPaid)}</dd></div>
            <div class="figure-row__item"><dt>Outstanding</dt><dd class="num ${c.status === 'overdue' ? 'text-danger' : ''}">${money(c.balance)}</dd></div>
          </dl>
        </section>

        <section class="card card--flush">
          ${cardHead('Payments applied')}
          ${rows.length ? html`
            <div class="table-wrap table-wrap--flat">
              <table class="table table--compact">
                <thead><tr><th scope="col">Payment</th><th scope="col">Received</th><th scope="col">Method</th><th scope="col">Receipt</th><th scope="col" class="is-num">Applied</th></tr></thead>
                <tbody>
                  ${rows.map((a) => html`
                    <tr class="${a.releasedAt ? 'is-muted' : ''}">
                      <td class="num"><a href="#/payments/${a.paymentId}">${a.payment?.reference || '—'}</a>${a.source === 'credit' ? html`<span class="table__sub">applied from credit</span>` : ''}${a.releasedAt ? html`<span class="table__sub">Released: ${a.releaseReason}</span>` : ''}</td>
                      <td class="num">${a.payment ? date(a.payment.paidOn) : '—'}</td>
                      <td>${a.payment?.method || ''}</td>
                      <td class="num">${a.payment ? html`<a href="#/receipts/${a.paymentId}">${a.payment.receiptNumber}</a>` : ''}</td>
                      <td class="is-num num ${a.releasedAt ? 'text-muted-strike' : ''}">${money(a.amount)}</td>
                    </tr>`)}
                </tbody>
              </table>
            </div>` : html`<p class="meta" style="padding:0 24px 24px">Nothing has been paid on this charge yet.</p>`}
        </section>

        ${c.adjustments.length ? html`
          <section class="card card--flush">
            ${cardHead('Adjustments')}
            <div class="table-wrap table-wrap--flat">
              <table class="table table--compact">
                <thead><tr><th scope="col">Reference</th><th scope="col">Date</th><th scope="col">Reason</th><th scope="col">Approved by</th><th scope="col" class="is-num">Amount</th></tr></thead>
                <tbody>
                  ${c.adjustments.map((a) => html`
                    <tr><td class="num">${a.reference}</td><td class="num">${date(a.createdAt.slice(0, 10))}</td><td>${a.reason}${a.notes ? html`<span class="table__sub">${a.notes}</span>` : ''}</td><td>${a.approvedBy}<span class="table__sub">recorded by ${a.createdBy}</span></td><td class="is-num num">${a.amount > 0 ? '+' : '−'}${money(Math.abs(a.amount))}</td></tr>`)}
                </tbody>
              </table>
            </div>
          </section>` : ''}
      </div>

      <div class="fin-detail__side">
        <section class="card">
          ${cardHead('Details')}
          <dl class="kv">${facts.map(([k, v]) => html`<dt>${k}</dt><dd>${v}</dd>`)}</dl>
        </section>
        ${c.followUps.length ? html`
          <section class="card">
            ${cardHead('Follow-ups')}
            <div class="audit-list">${c.followUps.map((f) => html`<div class="audit-item"><div><div class="audit-item__text"><strong>${f.typeLabel}</strong> · ${f.text}</div><div class="audit-item__meta">${f.createdBy} · ${date(f.createdAt.slice(0, 10))}${f.followUpOn ? ` · follow up ${date(f.followUpOn)}` : ''}</div></div></div>`)}</div>
          </section>` : ''}
        <section class="card">
          ${cardHead('History')}
          ${auditList(c.audit)}
        </section>
      </div>
    </div>`;

  const invoice = c.bill ? [{ id: 'invoice', label: 'View invoice', icon: 'file' }] : [];
  const pageActions = cancelled ? invoice : [
    ...invoice,
    ...(c.editable ? [{ id: 'edit', label: 'Edit', icon: 'edit' }] : []),
    { id: 'adjust', label: 'Adjust', icon: 'sliders' },
    { id: 'cancel', label: 'Cancel charge', icon: 'close' },
    ...(c.balance > 0 ? [{ id: 'note', label: 'Follow-up', icon: 'phone' }, { id: 'record', label: 'Record payment', icon: 'wallet', variant: 'primary' }] : []),
  ];

  return {
    title: c.reference,
    breadcrumbs: [{ label: 'Finance', href: '#/finance' }, { label: 'Charges', href: '#/charges' }, { label: c.reference }],
    actions: pageActions,
    html: page,
    onAction(id) {
      if (id === 'record') actions.recordPayment(c.id);
      if (id === 'invoice') location.hash = `#/invoices/${c.id}`;
      if (id === 'edit') (c.bill ? openBillForm : openChargeForm)({ orgId, charge: c });
      if (id === 'adjust') openAdjustChargeForm({ charge: c });
      if (id === 'cancel') openCancelChargeForm({ charge: c });
      if (id === 'note') openFollowUpForm({ orgId, tenantId: c.tenantId, tenantName: c.tenantName, chargeId: c.id, chargeLabel: c.description });
    },
    mount() {
      return createCleanup().run;
    },
  };
}

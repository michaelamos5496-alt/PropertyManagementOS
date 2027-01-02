/**
 * Payment — #/payments/:id
 * What was received, how it was split across charges (allocation records),
 * any unapplied credit, the receipt and the audit trail. A confirmed
 * payment can only be reversed (with a reason), never edited or deleted.
 */

import { html, createCleanup } from '../utils/dom.js';
import { money, date } from '../utils/format.js';
import * as repo from '../services/repository.js';
import { icon } from '../components/icons.js';
import { cardHead } from '../components/ui.js';
import { CHARGE_STATUS, PAYMENT_STATUS, statusOf, auditList, pageHead, notFoundPage, manualNotice } from '../components/financeViews.js';
import { openReversePaymentForm, openApplyCreditForm } from '../components/financeForms.js';
import { sendReceipt } from '../components/sendOnWhatsApp.js';
import { unitName } from '../utils/unitName.js';

export default async function paymentDetailPage(ctx) {
  const { params, orgId } = ctx;
  const p = await repo.getPayment(params.id);
  if (!p || p.organisationId !== orgId) return notFoundPage('Payment', '#/payments', 'Payments');
  const { MOMO_NETWORKS } = repo.catalog;
  const live = p.allocations.filter((a) => !a.releasedAt);
  const released = p.allocations.filter((a) => a.releasedAt);

  const facts = [
    ['Tenant', html`<a href="#/tenants/${p.tenantId}?tab=financial">${p.tenantName}</a>`],
    ['Property · unit', html`<a href="#/properties/${p.propertyId}">${p.propertyName}</a> · ${unitName(p.unitLabel)}`],
    ['Lease', p.leaseReference ? html`<a href="#/leases/${p.leaseId}">${p.leaseReference}</a>` : '—'],
    ['Date received', date(p.paidOn)],
    ['Method', p.method],
    ...(p.momoNetwork ? [['Network', MOMO_NETWORKS[p.momoNetwork] || p.momoNetwork]] : []),
    ...(p.senderNumber ? [['Sender’s number', p.senderNumber]] : []),
    ['Transaction ref.', p.transactionRef || '—'],
    ['Receipt', html`<a href="#/receipts/${p.id}">${p.receiptNumber}</a>`],
    ['Received by', p.receivedBy],
    ['Recorded', `${date(p.createdAt.slice(0, 10))} ${p.createdAt.slice(11, 16)} by ${p.createdBy}`],
    ['Verification', p.verification === 'manual' ? 'Recorded manually by staff' : p.verification],
    ...(p.attachment ? [['Proof', html`${icon('file', 14)} ${p.attachment.name} <span class="subtle">(name only, not uploaded)</span>`]] : []),
    ...(p.notes ? [['Notes', p.notes]] : []),
  ];

  const page = html`
    ${pageHead({ meta: `${p.reference} · ${p.receiptNumber}`, title: `${money(p.amount)} from ${p.tenantName}`, lede: `${p.method} · received ${date(p.paidOn)} · ${unitName(p.unitLabel)}, ${p.propertyName}` })}
    ${p.reversed ? html`<div class="void-banner">${icon('reverse', 18)}<div><strong>Reversed ${date(p.reversedAt.slice(0, 10))} by ${p.reversedBy}.</strong> ${p.reversalReason}. Receipt ${p.receiptNumber} is void and the charges it settled are owed again.</div></div>` : ''}
    <div class="fin-detail">
      <div class="fin-detail__main">
        <section class="card">
          <div class="card__head"><h3 class="card__title">Amounts</h3><div class="card__tools">${statusOf(PAYMENT_STATUS, p.status)}</div></div>
          <dl class="figure-row">
            <div class="figure-row__item"><dt>Received</dt><dd class="num ${p.reversed ? 'text-muted-strike' : ''}">${money(p.amount)}</dd></div>
            <div class="figure-row__item"><dt>Applied to charges</dt><dd class="num">${money(p.allocated)}</dd></div>
            <div class="figure-row__item"><dt>Unapplied credit</dt><dd class="num">${money(p.unapplied)}</dd></div>
          </dl>
          ${p.unapplied > 0 ? html`<p class="meta" style="margin-top:12px">${money(p.unapplied)} is kept as credit on ${p.tenantName}’s account. Apply it to open charges from here or from their profile.</p>` : ''}
        </section>

        <section class="card card--flush">
          ${cardHead('Allocation to charges')}
          ${p.allocations.length ? html`
            <div class="table-wrap table-wrap--flat">
              <table class="table table--compact">
                <thead><tr><th scope="col">Charge</th><th scope="col">Due</th><th scope="col">Allocated</th><th scope="col">Status now</th><th scope="col" class="is-num">Amount</th></tr></thead>
                <tbody>
                  ${[...live, ...released].map((a) => html`
                    <tr class="${a.releasedAt ? 'is-muted' : ''}">
                      <td>${a.charge ? html`<a href="#/charges/${a.chargeId}">${a.charge.description}</a><span class="table__sub">${a.charge.reference}${a.source === 'credit' ? ' · applied later from credit' : ''}</span>` : 'Deleted charge'}${a.releasedAt ? html`<span class="table__sub">Released ${date(a.releasedAt.slice(0, 10))}: ${a.releaseReason}</span>` : ''}</td>
                      <td class="num">${a.charge ? date(a.charge.dueDate) : ''}</td>
                      <td class="num">${date(a.createdAt.slice(0, 10))}</td>
                      <td>${a.charge ? statusOf(CHARGE_STATUS, a.charge.status) : ''}</td>
                      <td class="is-num num ${a.releasedAt ? 'text-muted-strike' : ''}">${money(a.amount)}</td>
                    </tr>`)}
                </tbody>
                <tfoot><tr><td colspan="4">Applied</td><td class="is-num num">${money(p.allocated)}</td></tr></tfoot>
              </table>
            </div>` : html`<p class="meta" style="padding:0 24px 24px">Not applied to any charge: the whole amount is ${p.reversed ? 'void' : 'advance credit'}.</p>`}
        </section>
        ${manualNotice()}
      </div>
      <div class="fin-detail__side">
        <section class="card">
          ${cardHead('Details')}
          <dl class="kv">${facts.map(([k, v]) => html`<dt>${k}</dt><dd>${v}</dd>`)}</dl>
        </section>
        <section class="card">
          ${cardHead('History')}
          ${auditList(p.audit)}
        </section>
      </div>
    </div>`;

  return {
    title: p.reference,
    breadcrumbs: [{ label: 'Finance', href: '#/finance' }, { label: 'Payments', href: '#/payments' }, { label: p.reference }],
    actions: [
      { id: 'receipt', label: p.reversed ? 'Void receipt' : 'Receipt', icon: 'receipt', variant: p.reversed ? '' : 'primary' },
      ...(p.reversed ? [] : [{ id: 'whatsapp', label: 'WhatsApp receipt', icon: 'message' }]),
      ...(p.unapplied > 0 ? [{ id: 'credit', label: 'Apply credit', icon: 'coins' }] : []),
      ...(p.reversed ? [] : [{ id: 'reverse', label: 'Reverse', icon: 'reverse' }]),
    ],
    html: page,
    onAction(id) {
      if (id === 'receipt') ctx.navigate(`#/receipts/${p.id}`);
      if (id === 'whatsapp') sendReceipt(p.id);
      if (id === 'reverse') openReversePaymentForm({ payment: p });
      if (id === 'credit') openApplyCreditForm({ tenantId: p.tenantId, tenantName: p.tenantName, credit: p.unapplied });
    },
    mount() {
      return createCleanup().run;
    },
  };
}

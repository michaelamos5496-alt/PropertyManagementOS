/**
 * Security deposit — #/deposits/:id
 * Balance, every movement (receipt, deduction, refund, forfeiture) with its
 * reason, the audit trail, and a printable deposit statement.
 * Entries are never edited or deleted: a mistake is reversed with a reason.
 */

import { html, delegate, createCleanup } from '../utils/dom.js';
import { money, date } from '../utils/format.js';
import * as repo from '../services/repository.js';
import { icon } from '../components/icons.js';
import { cardHead } from '../components/ui.js';
import { DEPOSIT_STATUS, statusOf, auditList, letterhead, notFoundPage, pageHead, depositMessage } from '../components/financeViews.js';
import { openWhatsApp } from '../utils/whatsapp.js';
import { openDepositTxnForm, openReverseDepositTxnForm } from '../components/financeForms.js';
import { unitName } from '../utils/unitName.js';

const SIGN = { receipt: 1, deduction: -1, refund: -1, forfeiture: -1 };

export default async function depositDetailPage(ctx) {
  const { params, orgId } = ctx;
  const d = await repo.getDeposit(params.id);
  if (!d || d.organisationId !== orgId) return notFoundPage('Deposit', '#/deposits', 'Deposits');

  // Running balance held, in statement order.
  let running = 0;
  const lines = d.transactions.map((t) => {
    if (!t.reversedAt) running += SIGN[t.type] * t.amount;
    return { ...t, balance: running };
  });

  const statement = html`
    <article class="doc doc--auto" aria-label="Deposit statement ${d.reference}">
      ${letterhead(d.organisation, 'Deposit statement', `${d.reference}\nPrinted ${date(new Date().toISOString().slice(0, 10))}`)}
      <dl class="doc-grid">
        <div class="doc-field"><dt>Tenant</dt><dd>${d.tenantName}${d.tenantPhone ? ` · ${d.tenantPhone}` : ''}</dd></div>
        <div class="doc-field"><dt>Property · unit</dt><dd>${d.propertyName} · ${unitName(d.unitLabel)}</dd></div>
        <div class="doc-field"><dt>Lease</dt><dd>${d.lease ? `${d.lease.reference} · ${date(d.lease.startDate)} – ${date(d.lease.lastDay)}` : '—'}</dd></div>
        <div class="doc-field"><dt>Status</dt><dd>${DEPOSIT_STATUS[d.status]?.label}</dd></div>
      </dl>
      <table class="doc-table">
        <thead><tr><th>Date</th><th>Entry</th><th>Reference · reason</th><th class="is-num">In</th><th class="is-num">Out</th><th class="is-num">Held</th></tr></thead>
        <tbody>
          <tr><td></td><td>Deposit agreed</td><td>Under the lease terms</td><td class="is-num"></td><td class="is-num"></td><td class="is-num">${money(0)}</td></tr>
          ${lines.map((t) => html`<tr style="${t.reversedAt ? 'color:#9AA09D;text-decoration:line-through' : ''}"><td>${date(t.date)}</td><td>${t.typeLabel}${t.reversedAt ? ' (reversed)' : ''}</td><td>${t.reference}${t.reason ? html`<small>${t.reason}</small>` : ''}${t.methodLabel ? html`<small>${t.methodLabel}${t.transactionRef ? ` · ${t.transactionRef}` : ''}</small>` : ''}</td><td class="is-num">${SIGN[t.type] > 0 ? money(t.amount) : ''}</td><td class="is-num">${SIGN[t.type] < 0 ? money(t.amount) : ''}</td><td class="is-num">${money(t.balance)}</td></tr>`)}
        </tbody>
        <tfoot><tr><td colspan="3">Expected ${money(d.expected)} · received ${money(d.received)} · deducted ${money(d.deducted + d.forfeited)} · refunded ${money(d.refunded)}</td><td colspan="2" class="is-num">Held now</td><td class="is-num">${money(d.held)}</td></tr></tfoot>
      </table>
      <p class="doc-notes">A security deposit is held on the tenant’s behalf and is not rental income. Deductions are made only for the reasons shown.</p>
      <footer class="doc-foot"><span>${d.organisation.name}</span><span>Issued with FIE</span></footer>
    </article>`;

  const page = html`
    ${pageHead({ meta: `${d.reference} · ${d.leaseReference || ''}`, title: `Deposit · ${d.tenantName}`, lede: `${unitName(d.unitLabel)}, ${d.propertyName}. Held on the tenant’s behalf; not income.` })}
    <div class="fin-detail no-print">
      <div class="fin-detail__main">
        <section class="card">
          <div class="card__head"><h3 class="card__title">Balance</h3><div class="card__tools">${statusOf(DEPOSIT_STATUS, d.status)}</div></div>
          <dl class="figure-row">
            <div class="figure-row__item"><dt>Expected</dt><dd class="num">${money(d.expected)}</dd></div>
            <div class="figure-row__item"><dt>Received</dt><dd class="num">${money(d.received)}</dd></div>
            <div class="figure-row__item"><dt>Deductions</dt><dd class="num">${money(d.deducted + d.forfeited)}</dd></div>
            <div class="figure-row__item"><dt>Refunded</dt><dd class="num">${money(d.refunded)}</dd></div>
            <div class="figure-row__item"><dt>Held now</dt><dd class="num">${money(d.held)}</dd></div>
            <div class="figure-row__item"><dt>Still expected</dt><dd class="num ${d.outstanding ? 'text-warning' : ''}">${money(d.outstanding)}</dd></div>
          </dl>
        </section>
        <section class="card card--flush">
          ${cardHead('Movements')}
          ${lines.length ? html`
            <div class="table-wrap table-wrap--flat">
              <table class="table table--compact">
                <thead><tr><th scope="col">Date</th><th scope="col">Entry</th><th scope="col">Reason · method</th><th scope="col" class="is-num">Amount</th><th scope="col" class="is-num">Held after</th><th scope="col"><span class="sr-only">Actions</span></th></tr></thead>
                <tbody>
                  ${lines.map((t) => html`
                    <tr class="${t.reversedAt ? 'is-muted' : ''}">
                      <td class="num nowrap">${date(t.date)}</td>
                      <td>${t.typeLabel}<span class="table__sub">${t.reference} · ${t.createdBy}</span>${t.reversedAt ? html`<span class="table__sub">Reversed: ${t.reversalReason}</span>` : ''}</td>
                      <td>${t.reason || ''}${t.methodLabel ? html`<span class="table__sub">${t.methodLabel}${t.transactionRef ? ` · ${t.transactionRef}` : ''}</span>` : ''}</td>
                      <td class="is-num num ${t.reversedAt ? 'text-muted-strike' : ''}">${SIGN[t.type] > 0 ? '+' : '−'}${money(t.amount)}</td>
                      <td class="is-num num">${money(t.balance)}</td>
                      <td>${t.reversedAt ? '' : html`<button class="icon-btn icon-btn--sm icon-btn--bare" type="button" data-reverse="${t.id}" aria-label="Reverse ${t.reference}" title="Reverse">${icon('reverse', 15)}</button>`}</td>
                    </tr>`)}
                </tbody>
              </table>
            </div>` : html`<p class="meta" style="padding:0 24px 24px">Nothing received yet. Record the deposit when the tenant pays it.</p>`}
        </section>
      </div>
      <div class="fin-detail__side">
        <section class="card">
          ${cardHead('Details')}
          <dl class="kv">
            <dt>Tenant</dt><dd><a href="#/tenants/${d.tenantId}?tab=financial">${d.tenantName}</a></dd>
            <dt>Property</dt><dd><a href="#/properties/${d.propertyId}">${d.propertyName}</a> · ${unitName(d.unitLabel)}</dd>
            <dt>Lease</dt><dd>${d.lease ? html`<a href="#/leases/${d.lease.id}">${d.lease.reference}</a> <span class="subtle">${d.lease.status}</span>` : '—'}</dd>
            <dt>Received on</dt><dd>${d.receivedOn ? date(d.receivedOn) : '—'}</dd>
            <dt>Refunded on</dt><dd>${d.refundedOn ? date(d.refundedOn) : '—'}</dd>
            ${d.notes ? html`<dt>Notes</dt><dd>${d.notes}</dd>` : ''}
          </dl>
        </section>
        <section class="card">
          ${cardHead('History')}
          ${auditList(d.audit)}
        </section>
      </div>
    </div>
    <h2 class="section__title no-print" style="margin:28px 0 12px">Statement</h2>
    <div class="doc-stage print-root">${statement}</div>`;

  const can = { receipt: d.outstandingMinor > 0, deduction: d.heldMinor > 0, refund: d.heldMinor > 0, forfeiture: d.heldMinor > 0 };
  return {
    title: d.reference,
    breadcrumbs: [{ label: 'Finance', href: '#/finance' }, { label: 'Deposits', href: '#/deposits' }, { label: d.reference }],
    actions: [
      { id: 'print', label: 'Print statement', icon: 'print' },
      { id: 'whatsapp', label: 'WhatsApp', icon: 'message' },
      ...(can.forfeiture ? [{ id: 'forfeiture', label: 'Forfeit', icon: 'alert' }] : []),
      ...(can.deduction ? [{ id: 'deduction', label: 'Deduction', icon: 'sliders' }] : []),
      ...(can.refund ? [{ id: 'refund', label: 'Refund', icon: 'reverse' }] : []),
      ...(can.receipt ? [{ id: 'receipt', label: 'Record received', icon: 'plus', variant: 'primary' }] : []),
    ],
    html: page,
    onAction(id) {
      if (id === 'print') window.print();
      else if (id === 'whatsapp') openWhatsApp(d.tenantPhone, depositMessage(d));
      else if (can[id]) openDepositTxnForm({ deposit: d, type: id });
    },
    mount(root) {
      const cleanup = createCleanup();
      cleanup.add(delegate(root, 'click', '[data-reverse]', (_e, el) => {
        const t = d.transactions.find((x) => x.id === el.dataset.reverse);
        if (t) openReverseDepositTxnForm({ deposit: d, txn: t });
      }));
      return cleanup.run;
    },
  };
}

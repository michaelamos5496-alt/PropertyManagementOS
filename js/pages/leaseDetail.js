/**
 * Lease — #/leases/:id
 *
 * Parties, unit, dates and progress, rent and deposit, renewal chain,
 * termination details, rent charges, payments and activity. Actions: renew,
 * end early / cancel, edit deposit, payment day and notes.
 */

import { html, delegate, createCleanup } from '../utils/dom.js';
import { money, date, monthYear, timeAgo, pluralize } from '../utils/format.js';
import * as repo from '../services/repository.js';
import { icon } from '../components/icons.js';
import { avatar, meter, emptyState, cardHead, statusBadge, LEASE_STATUS, CHARGE_STATUS, TENANT_STATUS, ACTIVITY_ICONS } from '../components/ui.js';
import { openRenewLeaseForm, openLeaseStatusDialog, openTerminateLeaseForm, openLeaseTermsForm } from '../components/tenancyForms.js';
import { deleteWithConfirm } from '../components/deleteDialog.js';
import { DEPOSIT_STATUS, PAYMENT_STATUS, statusOf } from '../components/financeViews.js';
import { openGenerateChargesForm, openChargeForm, openDepositTxnForm } from '../components/financeForms.js';
import { termLabel } from '../services/rentSchedule.js';
import { unitName } from '../utils/unitName.js';

const notFound = () => ({
  title: 'Lease not found',
  breadcrumbs: [{ label: 'Leases', href: '#/leases' }, { label: 'Not found' }],
  html: html`
    <div class="page-head"><div><p class="page-head__meta">Leases</p><h1 class="display">Lease not found</h1></div></div>
    <div class="card">${emptyState({ iconName: 'lease', title: 'This lease could not be found', text: 'It may belong to another organisation, or the link may be out of date.', action: html`<a class="btn btn--primary" href="#/leases">All leases</a>` })}</div>`,
});

function statusLine(l) {
  switch (l.status) {
    case 'upcoming': return `Signed. Starts ${date(l.startDate)}, in ${pluralize(l.daysToStart, 'day')}.`;
    case 'active': return `Running. ${pluralize(l.daysLeft, 'day')} left${l.renewedToId ? '; a renewal is signed.' : '.'}`;
    case 'expiring': return `Ends ${date(l.endDate)}, in ${pluralize(l.daysLeft, 'day')}. Renew it or let it end.`;
    case 'notice': return `Ending early: last day ${date(l.lastDay)} (${pluralize(l.daysLeft, 'day')} left), instead of ${date(l.endDate)}.`;
    case 'expired': return `Ended on ${date(l.endDate)} without a renewal. The unit is no longer let under this lease.`;
    case 'renewed': return `Ended on ${date(l.endDate)} and continued by a renewal.`;
    case 'terminated': return `Ended early on ${date(l.lastDay)}${l.terminationReason ? `: ${l.terminationReason.toLowerCase()}` : ''}.`;
    case 'cancelled': return 'Cancelled before it started.';
    default: return '';
  }
}

export default async function leaseDetailPage(ctx) {
  const { params, orgId } = ctx;
  const l = await repo.getLease(params.id);
  if (!l || l.organisationId !== orgId) return notFound();
  const fin = await repo.getLeaseFinance(l.id);
  const t = l.tenant;
  const open = !l.ended;

  const facts = [
    ['Tenant', html`<a href="#/tenants/${l.tenantId}">${l.tenantName}</a>`],
    ['Property', html`<a href="#/properties/${l.propertyId}">${l.propertyName}</a>`],
    ['Room / unit', l.unit && !l.unit.archived ? html`<a href="#/properties/${l.propertyId}/units/${l.unitId}">${unitName(l.unitLabel)}</a> <span class="subtle">${l.placement}</span>` : `${unitName(l.unitLabel)}`],
    ['Start', date(l.startDate)],
    ['End', l.status === 'cancelled' ? html`${date(l.endDate)} <span class="subtle">(cancelled before it started)</span>` : l.terminatedOn ? html`${date(l.lastDay)} <span class="subtle">(agreed ${date(l.endDate)})</span>` : date(l.endDate)],
    ['Term', termLabel(l)],
    ['Rent', html`<span class="num">${money(l.rent)}</span> <span class="subtle">${l.frequencyLabel.toLowerCase()}${l.rentFrequency !== 'monthly' ? ` · ${money(l.monthlyRent, { whole: true })} a month` : ''}</span>`],
    ['Rent due on', `Day ${l.paymentDay || 1} of the period`],
    ['Deposit', html`<span class="num">${money(l.deposit)}</span>${l.depositReturned != null ? html` <span class="subtle">· ${money(l.depositReturned)} returned</span>` : ''}`],
    ['Signed', date(l.createdAt)],
  ];

  const page = html`
    <section class="property-head unit-head">
      <div>
        <p class="page-head__meta">${l.reference ? html`${l.reference} · ` : ''}<a class="unit-head__crumb" href="#/properties/${l.propertyId}">${l.propertyName}</a> · ${unitName(l.unitLabel)}</p>
        <h1 class="display page-head__title" style="max-width:none">Lease · ${l.tenantName}</h1>
        <p class="page-head__lede">${date(l.startDate)} – ${date(l.status === 'cancelled' ? l.endDate : l.lastDay)} · ${money(l.rent)} ${l.frequencyLabel.toLowerCase()}</p>
        <div class="property-head__tags">
          <span class="glass-tag">${LEASE_STATUS[l.status].label}</span>
          ${l.renewedFromId ? html`<span class="glass-tag">Renewal</span>` : ''}
          ${l.balance > 0 ? html`<span class="glass-tag">${money(l.balance)} outstanding</span>` : ''}
        </div>
      </div>
    </section>

    <div class="notice ${['expired', 'notice', 'expiring'].includes(l.status) ? 'notice--warning' : ''}" role="status" style="margin-bottom:var(--space-5)">
      ${icon(l.ended ? 'clock' : 'calendar', 16)}<span>${statusLine(l)}</span>
      ${l.canRenew ? html`<button class="btn btn--secondary btn--sm" type="button" data-action="renew">${icon('refresh', 14)} Renew</button>` : ''}
    </div>

    <div class="grid grid--2" style="align-items:start">
      <article class="card">
        ${cardHead('Terms', open ? html`<button class="btn btn--ghost btn--sm" type="button" data-action="edit">${icon('edit', 14)} Edit</button>` : '')}
        ${l.status !== 'cancelled' ? html`
          <div class="tenancy__dates" style="margin-bottom:16px">
            <span>${date(l.startDate)}</span>
            <span class="tenancy__bar">${meter(l.progress, { label: 'Lease progress' })}</span>
            <span>${date(l.status === 'cancelled' ? l.endDate : l.lastDay)}</span>
          </div>` : ''}
        <dl class="kv">${facts.map(([k, v]) => html`<dt>${k}</dt><dd>${v}</dd>`)}</dl>
        ${l.notes ? html`<h3 class="eyebrow" style="margin:18px 0 8px">Notes</h3><p class="muted" style="white-space:pre-line">${l.notes}</p>` : ''}
        ${l.terminatedOn ? html`
          <h3 class="eyebrow" style="margin:18px 0 8px">${l.status === 'cancelled' ? 'Cancellation' : 'Early end'}</h3>
          <dl class="kv">
            <dt>Reason</dt><dd>${l.terminationReason}</dd>
            ${l.status !== 'cancelled' ? html`<dt>Last day</dt><dd>${date(l.lastDay)}</dd>` : ''}
            ${l.terminationNotes ? html`<dt>Notes</dt><dd style="white-space:pre-line">${l.terminationNotes}</dd>` : ''}
          </dl>` : ''}
      </article>

      <div class="stack-list">
        <article class="card">
          ${cardHead('Tenant', html`<a class="btn btn--ghost btn--sm" href="#/tenants/${l.tenantId}">Profile ${icon('arrowRight', 14)}</a>`)}
          ${t ? html`
            <div class="row gap-3" style="margin-bottom:12px">
              ${avatar(t.name, { size: 'lg', square: t.type === 'company', tenant: t.id })}
              <div><div class="h3">${t.name}</div><div class="meta">${t.type === 'company' ? `Contact: ${t.contactName}` : t.occupation || 'Individual'} · ${TENANT_STATUS[t.status].label}</div></div>
            </div>
            <dl class="kv">
              <dt>Phone</dt><dd><a class="num" href="tel:${t.phone}">${t.phone}</a></dd>
              <dt>Email</dt><dd class="truncate">${t.email || html`<span class="subtle">Not recorded</span>`}</dd>
              ${t.idNumber ? html`<dt>ID</dt><dd>${t.idTypeLabel} · <span class="num">${t.idNumber}</span></dd>` : ''}
            </dl>` : emptyState({ iconName: 'user', title: 'Tenant record missing' })}
        </article>

        <article class="card">
          ${cardHead('Renewals')}
          ${l.renewedFrom || l.renewedTo || l.cancelledRenewals.length ? html`
            <div class="list">
              ${l.renewedFrom ? html`<a class="list-row" href="#/leases/${l.renewedFrom.id}"><span class="building__icon">${icon('chevronLeft', 16)}</span><span class="list-row__body"><span class="list-row__title" style="display:block">Previous lease</span><span class="list-row__sub" style="display:block">${date(l.renewedFrom.startDate)} – ${date(l.renewedFrom.lastDay)} · ${money(l.renewedFrom.rent)}</span></span><span class="list-row__end">${statusBadge(LEASE_STATUS, l.renewedFrom.status)}</span></a>` : ''}
              ${l.renewedTo ? html`<a class="list-row" href="#/leases/${l.renewedTo.id}"><span class="building__icon">${icon('chevronRight', 16)}</span><span class="list-row__body"><span class="list-row__title" style="display:block">Renewal</span><span class="list-row__sub" style="display:block">${date(l.renewedTo.startDate)} – ${date(l.renewedTo.lastDay)} · ${money(l.renewedTo.rent)}</span></span><span class="list-row__end">${statusBadge(LEASE_STATUS, l.renewedTo.status)}</span></a>` : ''}
              ${l.cancelledRenewals.map((r) => html`<a class="list-row" href="#/leases/${r.id}"><span class="building__icon">${icon('chevronRight', 16)}</span><span class="list-row__body"><span class="list-row__title" style="display:block">Renewal (cancelled)</span><span class="list-row__sub" style="display:block">Would have run ${date(r.startDate)} – ${date(r.endDate)} · ${money(r.rent)}</span></span><span class="list-row__end">${statusBadge(LEASE_STATUS, r.status)}</span></a>`)}
            </div>` : html`<p class="meta">${l.canRenew ? 'Not renewed yet.' : 'This lease has no renewals.'}</p>`}
        </article>
      </div>
    </div>

    <article class="card card--flush" style="margin-top:var(--space-5)">
      ${cardHead('Rent schedule', html`
        ${open || l.status === 'upcoming' ? html`<button class="btn btn--ghost btn--sm" type="button" data-action="add-charge">${icon('plus', 14)} Add charge</button>` : ''}
        ${fin.missingPeriods ? html`<button class="btn btn--secondary btn--sm" type="button" data-action="generate">${icon('refresh', 14)} Generate ${pluralize(fin.missingPeriods, 'missing charge')}</button>` : ''}`)}
      <div style="padding:0 var(--space-6) var(--space-4)">
        <dl class="figure-row">
          <div class="figure-row__item"><dt>Scheduled</dt><dd class="num">${money(fin.totals.scheduled)}</dd></div>
          <div class="figure-row__item"><dt>Paid</dt><dd class="num text-success">${money(fin.totals.paid)}</dd></div>
          <div class="figure-row__item"><dt>Outstanding (due)</dt><dd class="num ${fin.totals.outstanding ? 'text-danger' : ''}">${money(fin.totals.outstanding)}</dd></div>
          <div class="figure-row__item"><dt>Future charges</dt><dd class="num">${money(fin.totals.future)}</dd></div>
        </dl>
        <p class="meta" style="margin-top:8px">${l.frequencyLabel} rent from ${date(fin.billingFrom)}${fin.billingFrom > l.startDate ? ' (earlier rent was settled before FIE)' : ''}. Charges are issued 14 days before they fall due. ${fin.missingPeriods ? `${pluralize(fin.missingPeriods, 'period')} of the lease term ${fin.missingPeriods === 1 ? 'has' : 'have'} no charge yet.` : 'Every period of the term has its charge.'}</p>
      </div>
      ${fin.charges.length ? html`
        <div class="table-wrap table-wrap--flat">
          <table class="table table--compact">
            <thead><tr><th scope="col">Charge</th><th scope="col">Period</th><th scope="col">Due</th><th scope="col" class="is-num">Amount</th><th scope="col" class="is-num">Paid</th><th scope="col" class="is-num">Outstanding</th><th scope="col">Status</th><th scope="col"><span class="sr-only">Action</span></th></tr></thead>
            <tbody>
              ${fin.charges.map((c) => html`
                <tr class="${c.status === 'cancelled' ? 'is-muted' : ''}">
                  <td><a href="#/charges/${c.id}">${c.description}</a><span class="table__sub">${c.reference}</span></td>
                  <td class="num nowrap">${c.periodStart === c.periodEnd ? date(c.periodStart) : `${date(c.periodStart)} – ${date(c.periodEnd)}`}</td>
                  <td class="num nowrap">${date(c.dueDate)}</td>
                  <td class="is-num num">${money(c.amountDue)}</td>
                  <td class="is-num num">${money(c.amountPaid)}</td>
                  <td class="is-num num ${c.status === 'overdue' ? 'text-danger' : ''}">${money(c.balance)}</td>
                  <td>${statusBadge(CHARGE_STATUS, c.status)}</td>
                  <td>${c.balance > 0 ? html`<button class="btn btn--secondary btn--sm" type="button" data-record="${c.id}">Record</button>` : ''}</td>
                </tr>`)}
            </tbody>
          </table>
        </div>`
        : html`<div style="padding:0 var(--space-5) var(--space-5)">${emptyState({ iconName: 'receipt', title: 'No charges yet', text: fin.missingPeriods ? 'Generate the schedule from the lease terms.' : '' })}</div>`}
    </article>

    <div class="grid grid--2" style="align-items:start;margin-top:var(--space-5)">
      <article class="card">
        ${cardHead('Security deposit', fin.deposit ? html`<a class="btn btn--ghost btn--sm" href="#/deposits/${fin.deposit.id}">Open ${icon('arrowRight', 14)}</a>` : '')}
        ${fin.deposit ? html`
          <dl class="kv">
            <dt>Reference</dt><dd class="num">${fin.deposit.reference}</dd>
            <dt>Status</dt><dd>${statusOf(DEPOSIT_STATUS, fin.deposit.status)}</dd>
            <dt>Expected</dt><dd class="num">${money(fin.deposit.expected)}</dd>
            <dt>Received</dt><dd class="num">${money(fin.deposit.received)}${fin.deposit.receivedOn ? html` <span class="subtle">on ${date(fin.deposit.receivedOn)}</span>` : ''}</dd>
            <dt>Held now</dt><dd class="num"><strong>${money(fin.deposit.held)}</strong></dd>
            ${fin.deposit.deducted + fin.deposit.forfeited ? html`<dt>Deducted</dt><dd class="num">${money(fin.deposit.deducted + fin.deposit.forfeited)}</dd>` : ''}
            ${fin.deposit.refunded ? html`<dt>Refunded</dt><dd class="num">${money(fin.deposit.refunded)}</dd>` : ''}
          </dl>
          ${fin.deposit.outstandingMinor > 0 ? html`<button class="btn btn--secondary btn--sm" style="margin-top:12px" type="button" data-action="deposit-receipt">${icon('plus', 14)} Record deposit received</button>` : ''}
          <p class="meta" style="margin-top:12px">Held for the tenant; not rental income.</p>` : html`<p class="meta">No deposit in the lease terms.</p>`}
      </article>
      <article class="card">
        ${cardHead('Payments & activity')}
        ${l.payments.length ? html`<div class="list">${l.payments.slice(0, 6).map((p) => html`
          <a class="list-row" href="#/payments/${p.id}">
            <span class="building__icon">${icon('wallet', 16)}</span>
            <span class="list-row__body"><span class="list-row__title" style="display:block">${money(p.amount)}</span><span class="list-row__sub" style="display:block">${date(p.paidOn)} · ${p.method} · ${p.receiptNumber}</span></span>
            <span class="list-row__end">${statusOf(PAYMENT_STATUS, p.status)}</span>
          </a>`)}</div>` : html`<p class="meta" style="margin-bottom:12px">No payments against this lease yet.</p>`}
        ${l.activity.length ? html`<div class="list" style="margin-top:8px">${l.activity.map((a) => html`
          <div class="list-row">
            <span class="building__icon">${icon((ACTIVITY_ICONS[a.type] || ['clock'])[0], 16)}</span>
            <span class="list-row__body"><span class="list-row__title" style="display:block">${a.title}</span><span class="list-row__sub" style="display:block">${a.detail || ''}</span></span>
            <span class="list-row__end meta">${timeAgo(a.at)}</span>
          </div>`)}</div>` : ''}
      </article>
    </div>`;

  const run = {
    renew: () => openRenewLeaseForm({ lease: l, onSaved: (r) => ctx.navigate(`#/leases/${r.id}`) }),
    terminate: () => openTerminateLeaseForm({ lease: l }),
    status: () => openLeaseStatusDialog({ lease: l, onSaved: (r) => { if (r.id !== l.id) ctx.navigate(`#/leases/${r.id}`); } }),
    edit: () => openLeaseTermsForm({ lease: l }),
    generate: () => openGenerateChargesForm({ orgId, lease: l }),
    'add-charge': () => openChargeForm({ orgId, lease: l }),
    'deposit-receipt': () => openDepositTxnForm({ deposit: fin.deposit, type: 'receipt' }),
    delete: () => deleteWithConfirm('lease', l.id, `${l.tenantName}’s lease of ${unitName(l.unitLabel)}`, { confirmText: l.tenantName, onDone: () => ctx.navigate('#/leases') }),
  };
  const pageActions = [{ id: 'delete', label: 'Delete', icon: 'trash' }];
  pageActions.push({ id: 'status', label: 'Change status', icon: 'sliders', variant: l.canRenew ? undefined : 'primary' });
  if (open) pageActions.push({ id: 'edit', label: 'Edit', icon: 'edit' });
  if (l.canRenew) pageActions.push({ id: 'renew', label: 'Renew', icon: 'refresh', variant: 'primary' });

  return {
    title: `Lease · ${l.tenantName}`,
    hero: 'compact',
    breadcrumbs: [{ label: 'Leases', href: '#/leases' }, { label: `${l.tenantName} · ${l.unitLabel}` }],
    actions: pageActions,
    html: page,
    onAction(id) { run[id]?.(); },
    mount(root) {
      const cleanup = createCleanup();
      cleanup.add(delegate(root, 'click', '[data-action]', (_e, el) => run[el.dataset.action]?.()));
      cleanup.add(delegate(root, 'click', '[data-record]', (_e, el) => ctx.actions.recordPayment(el.dataset.record)));
      return cleanup.run;
    },
  };
}

/**
 * Tenant profile — #/tenants/:id
 *
 * Contact, identification, work and emergency details; current or upcoming
 * tenancy with renew / end actions; every lease they have held (history is
 * never deleted); rent charges, payments and activity.
 */

import { html, delegate, createCleanup } from '../utils/dom.js';
import { money, date, monthYear, timeAgo, pluralize, percent } from '../utils/format.js';
import * as repo from '../services/repository.js';
import { icon } from '../components/icons.js';
import {
  avatar, emptyState, cardHead, statusBadge, CHARGE_STATUS, TENANT_STATUS, ACTIVITY_ICONS,
} from '../components/ui.js';
import { tenancyCard, leaseHistoryTable, bindLeaseActions } from '../components/tenancyViews.js';
import { confirmDialog } from '../components/modal.js';
import { deleteWithConfirm } from '../components/deleteDialog.js';
import { toast } from '../components/toast.js';
import { openActionMenu } from '../components/actionMenu.js';
import { openTenantForm, openLeaseForm } from '../components/tenancyForms.js';

const notFound = () => ({
  title: 'Tenant not found',
  breadcrumbs: [{ label: 'Tenants', href: '#/tenants' }, { label: 'Not found' }],
  html: html`
    <div class="page-head"><div><p class="page-head__meta">Tenants</p><h1 class="display">Tenant not found</h1></div></div>
    <div class="card">${emptyState({ iconName: 'users', title: 'This tenant could not be found', text: 'They may belong to another organisation, or the link may be out of date.', action: html`<a class="btn btn--primary" href="#/tenants">All tenants</a>` })}</div>`,
});

const kv = (rows) => html`<dl class="kv">${rows.filter(Boolean).map(([k, v]) => html`<dt>${k}</dt><dd>${v === null || v === undefined || v === '' ? html`<span class="subtle">Not recorded</span>` : v}</dd>`)}</dl>`;

export default async function tenantDetailPage(ctx) {
  const { params, orgId } = ctx;
  const t = await repo.getTenant(params.id);
  if (!t || t.organisationId !== orgId) return notFound();

  const active = t.leases.filter((l) => l.current || l.status === 'upcoming');
  const editable = !t.archived;
  const company = t.type === 'company';
  const unpaid = t.charges.filter((c) => c.balance > 0);
  const paidTotal = t.payments.reduce((s, p) => s + p.amount, 0);

  const newLease = () => openLeaseForm({ orgId, preset: { tenantId: t.id } });
  const archive = async () => {
    if (!(await confirmDialog({ title: `Archive ${t.name}?`, text: 'They will be hidden from tenant lists and search. Their leases, charges and payments stay in the history, and you can restore them at any time.', confirmLabel: 'Archive tenant', tone: 'danger' }))) return;
    try {
      await repo.archiveTenant(t.id);
      toast({ title: `${t.name} archived`, tone: 'success' });
    } catch (error) {
      toast({ title: 'Can’t archive yet', text: error.message, tone: 'warning', duration: 7000 });
    }
  };
  const restore = async () => { await repo.restoreTenant(t.id); toast({ title: `${t.name} restored`, tone: 'success' }); };

  const page = html`
    <section class="property-head unit-head">
      <div class="row gap-4" style="align-items:center">
        ${avatar(t.name, { size: 'xl', square: company })}
        <div>
          <p class="page-head__meta">${t.typeLabel}${company ? ` · contact ${t.contactName}` : t.occupation ? ` · ${t.occupation}${t.employer ? `, ${t.employer}` : ''}` : ''}</p>
          <h1 class="display page-head__title" style="max-width:none">${t.name}</h1>
          <div class="property-head__tags">
            <span class="glass-tag">${TENANT_STATUS[t.status].label}</span>
            ${t.unitLabel && t.status !== 'past' ? html`<a class="glass-tag" href="#/properties/${t.propertyId}/units/${t.unitId}">${t.propertyName} · ${t.unitLabel}</a>` : ''}
            ${t.moveInDate ? html`<span class="glass-tag">Tenant since ${monthYear(t.moveInDate)}</span>` : ''}
            ${t.balance > 0 ? html`<span class="glass-tag">${money(t.balance)} due</span>` : ''}
          </div>
        </div>
      </div>
    </section>

    ${t.archived ? html`
      <div class="notice notice--warning archived-banner" role="status">
        ${icon('archive', 16)}<span>Archived on ${date(t.archivedAt)}. Hidden from tenant lists and search; their history is kept.</span>
        <button class="btn btn--secondary btn--sm" type="button" data-action="restore">${icon('restore', 14)} Restore</button>
      </div>` : ''}

    <div class="grid grid--2" style="align-items:start">
      <article class="card">
        ${cardHead(active.length > 1 ? `Tenancies (${active.length})` : 'Tenancy', editable ? html`<button class="btn btn--ghost btn--sm" type="button" data-action="new-lease">${icon('plus', 14)} New lease</button>` : '')}
        ${active.length ? html`<div class="stack-list">${active.map((l) => tenancyCard(l, { editable }))}</div>` : emptyState({
          iconName: 'lease',
          title: t.status === 'applicant' ? 'No lease yet' : 'No current tenancy',
          text: t.status === 'applicant' ? 'Sign a lease to connect them to a room or unit.' : 'Their earlier leases are listed under Lease history.',
          action: editable ? html`<button class="btn btn--primary btn--sm" type="button" data-action="new-lease">${icon('plus', 14)} New lease</button>` : '',
        })}
      </article>

      <article class="card">
        ${cardHead('Profile', editable ? html`<button class="btn btn--ghost btn--sm" type="button" data-action="edit">${icon('edit', 14)} Edit</button>` : '')}
        <h3 class="eyebrow" style="margin-bottom:8px">Contact</h3>
        ${kv([
          company ? ['Contact person', t.contactName] : null,
          ['Phone', html`<a class="num" href="tel:${t.phone}">${t.phone}</a>`],
          t.altPhone ? ['Other phone', html`<span class="num">${t.altPhone}</span>`] : null,
          ['Email', t.email ? html`<a href="mailto:${t.email}">${t.email}</a>` : ''],
          ['Address', t.postalAddress],
        ])}
        <h3 class="eyebrow" style="margin:18px 0 8px">Identification &amp; work</h3>
        ${kv([
          ['ID', t.idNumber ? html`${t.idTypeLabel} · <span class="num">${t.idNumber}</span>` : ''],
          [company ? 'Business sector' : 'Occupation', t.occupation],
          company ? null : ['Employer', t.employer],
          company ? null : ['Nationality', t.nationality],
        ])}
        ${company ? '' : html`
          <h3 class="eyebrow" style="margin:18px 0 8px">Emergency contact</h3>
          ${kv([['Name', t.emergencyName ? `${t.emergencyName}${t.emergencyRelation ? ` (${t.emergencyRelation})` : ''}` : ''], ['Phone', t.emergencyPhone ? html`<span class="num">${t.emergencyPhone}</span>` : '']])}`}
        ${t.notes ? html`<h3 class="eyebrow" style="margin:18px 0 8px">Notes</h3><p class="muted" style="white-space:pre-line">${t.notes}</p>` : ''}
        <p class="meta" style="margin-top:16px">Added ${date(t.createdAt)}${t.updatedAt && t.updatedAt !== t.createdAt ? ` · updated ${timeAgo(t.updatedAt)}` : ''}</p>
      </article>
    </div>

    <article class="card card--flush" style="margin-top:var(--space-5)">
      ${cardHead('Lease history', html`<span class="meta">${pluralize(t.leases.length, 'lease')}</span>`)}
      ${t.leases.length ? leaseHistoryTable(t.leases) : html`<div style="padding:0 var(--space-5) var(--space-5)">${emptyState({ iconName: 'lease', title: 'No leases yet' })}</div>`}
    </article>

    <div class="grid grid--2" style="align-items:start;margin-top:var(--space-5)">
      <article class="card card--flush">
        ${cardHead('Rent charges', html`<span class="meta">${money(t.balance)} outstanding</span>`)}
        ${t.charges.length ? html`
          <div class="table-wrap" style="margin:0">
            <table class="table">
              <thead><tr><th scope="col">Period</th><th scope="col" class="is-num">Amount</th><th scope="col" class="is-num">Balance</th><th scope="col">Status</th></tr></thead>
              <tbody>
                ${t.charges.slice(0, 12).map((c) => html`
                  <tr>
                    <td>${monthYear(c.period)}<span class="table__sub">Unit ${c.unitLabel}</span></td>
                    <td class="is-num">${money(c.amountDue)}</td>
                    <td class="is-num ${c.balance ? 'text-danger' : ''}">${money(c.balance)}</td>
                    <td>${statusBadge(CHARGE_STATUS, c.status)}${c.balance && editable ? html`<button class="link-btn table__sub" type="button" data-record="${c.id}">Record payment</button>` : ''}</td>
                  </tr>`)}
              </tbody>
            </table>
          </div>
          ${t.charges.length > 12 ? html`<p class="meta" style="padding:12px var(--space-5)">Showing the latest 12 of ${t.charges.length}.</p>` : ''}`
          : html`<div style="padding:0 var(--space-5) var(--space-5)">${emptyState({ iconName: 'receipt', title: 'No rent charged yet', text: 'Charges start on a lease’s start date.' })}</div>`}
      </article>
      <article class="card">
        ${cardHead('Payments', html`<span class="meta">${money(paidTotal)} received</span>`)}
        ${t.payments.length ? html`
          <div class="list">
            ${t.payments.slice(0, 8).map((p) => html`
              <div class="list-row">
                <span class="building__icon">${icon('wallet', 16)}</span>
                <span class="list-row__body"><span class="list-row__title" style="display:block">${money(p.amount)}</span><span class="list-row__sub" style="display:block">${date(p.paidAt)} · ${p.method} · Unit ${p.unitLabel}</span></span>
                <span class="list-row__end meta num">${p.reference}</span>
              </div>`)}
          </div>` : emptyState({ iconName: 'wallet', title: 'No payments yet' })}
        ${unpaid.length ? html`<p class="meta" style="margin-top:12px">${pluralize(unpaid.length, 'charge')} unpaid · ${percent(t.charges.length ? (t.charges.length - unpaid.length) / t.charges.length : 1, 0)} of charges settled</p>` : ''}
      </article>
    </div>

    <article class="card" style="margin-top:var(--space-5)">
      ${cardHead('Activity')}
      ${t.activity.length ? html`<div class="list">${t.activity.map((a) => html`
        <div class="list-row">
          <span class="building__icon">${icon((ACTIVITY_ICONS[a.type] || ['clock'])[0], 16)}</span>
          <span class="list-row__body"><span class="list-row__title" style="display:block">${a.title}</span><span class="list-row__sub" style="display:block">${a.detail || ''}</span></span>
          <span class="list-row__end meta">${timeAgo(a.at)}</span>
        </div>`)}</div>` : emptyState({ iconName: 'clock', title: 'No activity yet' })}
    </article>`;

  return {
    title: t.name,
    hero: 'compact',
    breadcrumbs: [{ label: 'Tenants', href: '#/tenants' }, { label: t.name }],
    actions: editable ? [
      { id: 'more', label: 'More', icon: 'more' },
      { id: 'edit', label: 'Edit', icon: 'edit' },
      { id: 'new-lease', label: 'New lease', icon: 'plus', variant: 'primary' },
    ] : [
      { id: 'delete', label: 'Delete', icon: 'trash' },
      { id: 'restore', label: 'Restore tenant', icon: 'restore', variant: 'primary' },
    ],
    html: page,
    onAction(id, trigger) {
      if (id === 'more') {
        openActionMenu(trigger, [
          { id: 'new-lease', label: 'Sign a new lease', icon: 'lease' },
          'divider',
          { id: 'archive', label: 'Archive tenant', icon: 'archive', danger: true },
          { id: 'delete', label: 'Delete tenant', icon: 'trash', danger: true },
        ], (choice) => this.onAction(choice), { label: `${t.name} actions` });
        return;
      }
      if (id === 'edit') openTenantForm({ orgId, tenant: t });
      if (id === 'new-lease') newLease();
      if (id === 'archive') archive();
      if (id === 'restore') restore();
      if (id === 'delete') deleteWithConfirm('tenant', t.id, t.name, { onDone: () => ctx.navigate('#/tenants') });
    },
    mount(root) {
      const cleanup = createCleanup();
      cleanup.add(delegate(root, 'click', '[data-action]', (_e, el) => this.onAction(el.dataset.action)));
      cleanup.add(delegate(root, 'click', '[data-record]', (_e, el) => ctx.actions.recordPayment(el.dataset.record)));
      bindLeaseActions(root, cleanup, (id) => t.leases.find((l) => l.id === id));
      return cleanup.run;
    },
  };
}


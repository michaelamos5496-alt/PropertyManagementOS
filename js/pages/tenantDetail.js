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
import { PAYMENT_STATUS, DEPOSIT_STATUS, statusOf } from '../components/financeViews.js';
import { openApplyCreditForm, openBillForm, openFollowUpForm } from '../components/financeForms.js';
import { openWhatsApp, greetingName, waNumber, waLink } from '../utils/whatsapp.js';
import { mountTenantPortalCard } from '../components/tenantPortalCard.js';
import { mountProfilePhoto } from '../components/tenantPhotos.js';
import { sendReceipt } from '../components/sendOnWhatsApp.js';
import { unitName } from '../utils/unitName.js';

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
  const fin_ok = repo.can('finance');
  const tab = ctx.query.tab === 'financial' && fin_ok ? 'financial' : 'profile';
  const fin = tab === 'financial' ? await repo.getTenantFinance(t.id) : null;

  const active = t.leases.filter((l) => l.current || l.status === 'upcoming');
  // Edit buttons follow the member's role: tenant profile, and leases separately.
  const editable = !t.archived && repo.can('tenants', 'manage');
  const leaseEditable = !t.archived && repo.can('leases', 'manage');
  const company = t.type === 'company';
  // A WhatsApp chat with the tenant, a greeting already typed: they press Send in WhatsApp.
  const landlord = ctx.session?.organisations?.find((o) => o.id === orgId)?.name || '';
  const hello = `Hello ${greetingName(company ? t.contactName || t.name : t.name)}${landlord ? `, this is ${landlord}` : ''}. `;
  const waChat = (phone) => (waNumber(phone) ? html` <a class="btn btn--ghost btn--xs" href="${waLink(phone, hello)}" target="_blank" rel="noopener" title="Opens WhatsApp with a greeting typed; you press Send">${icon('message', 13)} WhatsApp</a>` : '');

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
        <div class="tenant-portrait-box" data-portrait-box>${avatar(t.name, { size: 'xl', square: company })}</div>
        <div>
          <p class="page-head__meta">${t.typeLabel}${company ? ` · contact ${t.contactName}` : t.occupation ? ` · ${t.occupation}${t.employer ? `, ${t.employer}` : ''}` : ''}</p>
          <h1 class="display page-head__title" style="max-width:none">${t.name}</h1>
          <div class="property-head__tags">
            <span class="glass-tag">${TENANT_STATUS[t.status].label}</span>
            ${t.unitLabel && t.status !== 'past' ? html`<a class="glass-tag" href="#/properties/${t.propertyId}/units/${t.unitId}">${t.propertyName} · ${t.unitLabel}</a>` : ''}
            ${t.moveInDate ? html`<span class="glass-tag">Tenant since ${monthYear(t.moveInDate)}</span>` : ''}
            ${t.balance > 0 && fin_ok ? html`<span class="glass-tag">${money(t.balance)} due</span>` : ''}
          </div>
        </div>
      </div>
    </section>

    ${t.archived ? html`
      <div class="notice notice--warning archived-banner" role="status">
        ${icon('archive', 16)}<span>Archived on ${date(t.archivedAt)}. Hidden from tenant lists and search; their history is kept.</span>
        <button class="btn btn--secondary btn--sm" type="button" data-action="restore">${icon('restore', 14)} Restore</button>
      </div>` : ''}

    <div class="workspace-tabs">
      <div class="tabs" role="tablist" aria-label="Tenant sections">
        ${[['profile', 'Profile & tenancy'], ...(fin_ok ? [['financial', 'Financial']] : [])].map(([id, label]) => html`<button class="tab" type="button" role="tab" data-tab="${id}" aria-selected="${id === tab}">${label}${id === 'financial' && t.balance > 0 ? html` <span class="tab__count">${money(t.balance, { whole: true })}</span>` : ''}</button>`)}
      </div>
    </div>

    ${tab === 'financial' ? financialTab(t, fin, !t.archived && repo.can('finance', 'manage')) : html`
    <div class="grid grid--2" style="align-items:start">
      <article class="card">
        ${cardHead(active.length > 1 ? `Tenancies (${active.length})` : 'Tenancy', leaseEditable ? html`<button class="btn btn--ghost btn--sm" type="button" data-action="new-lease">${icon('plus', 14)} New lease</button>` : '')}
        ${active.length ? html`<div class="stack-list">${active.map((l) => tenancyCard(l, { editable: !t.archived }))}</div>` : emptyState({
          iconName: 'lease',
          title: t.status === 'applicant' ? 'No lease yet' : 'No current tenancy',
          text: t.status === 'applicant' ? 'Sign a lease to connect them to a room or unit.' : 'Their earlier leases are listed under Lease history.',
          action: leaseEditable ? html`<button class="btn btn--primary btn--sm" type="button" data-action="new-lease">${icon('plus', 14)} New lease</button>` : '',
        })}
      </article>

      <article class="card">
        ${cardHead('Profile', editable ? html`<button class="btn btn--ghost btn--sm" type="button" data-action="edit">${icon('edit', 14)} Edit</button>` : '')}
        ${t.missingDetails?.length && !t.archived ? html`<div class="notice notice--warning" style="margin-bottom:12px">${icon('alert', 16)}<span>Still needed: ${t.missingDetails.join(', ')}. Contact and ID details are required for every tenant.${editable ? ' Use Edit to add them.' : ''}</span></div>` : ''}
        <h3 class="eyebrow" style="margin-bottom:8px">Contact</h3>
        ${kv([
          company ? ['Contact person', t.contactName] : null,
          ['Phone', html`<a class="num" href="tel:${t.phone}">${t.phone}</a>${waChat(t.phone)}`],
          t.altPhone ? ['Other phone', html`<a class="num" href="tel:${t.altPhone}">${t.altPhone}</a>${waChat(t.altPhone)}`] : null,
          ['Email', t.email ? html`<a href="mailto:${t.email}">${t.email}</a>` : ''],
          ['Address', t.postalAddress],
        ])}
        <h3 class="eyebrow" style="margin:18px 0 8px">Identification &amp; work</h3>
        ${kv([
          ...(company ? [] : [['Gender', t.genderInUse ? html`${t.genderInUse === 'female' ? 'Female' : 'Male'}${t.genderFromName ? html` <span class="meta">(from the name)</span>` : ''}` : '']]),
          !repo.canSeeTenantId() ? null : ['ID', t.idNumber ? html`${t.idTypeLabel} · <span class="num">${t.idNumber}</span>` : ''],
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

    ${!t.archived && repo.portalAvailable() ? html`<article class="card" style="margin-top:var(--space-5)" data-portal-card hidden></article>` : ''}

    <article class="card card--flush" style="margin-top:var(--space-5)">
      ${cardHead('Lease history', html`<span class="meta">${pluralize(t.leases.length, 'lease')}</span>`)}
      ${t.leases.length ? leaseHistoryTable(t.leases) : html`<div style="padding:0 var(--space-5) var(--space-5)">${emptyState({ iconName: 'lease', title: 'No leases yet' })}</div>`}
    </article>

    <article class="card" style="margin-top:var(--space-5)">
      ${cardHead('Activity')}
      ${t.activity.length ? html`<div class="list">${t.activity.map((a) => html`
        <div class="list-row">
          <span class="building__icon">${icon((ACTIVITY_ICONS[a.type] || ['clock'])[0], 16)}</span>
          <span class="list-row__body"><span class="list-row__title" style="display:block">${a.title}</span><span class="list-row__sub" style="display:block">${a.detail || ''}</span></span>
          <span class="list-row__end meta">${timeAgo(a.at)}</span>
        </div>`)}</div>` : emptyState({ iconName: 'clock', title: 'No activity yet' })}
    </article>`}`;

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
          ...(repo.can('finance', 'manage') ? [{ id: 'bill', label: 'Write a bill', icon: 'file' }] : []),
          ...(waNumber(t.phone) ? [{ id: 'whatsapp', label: 'Message on WhatsApp', icon: 'message' }] : []),
          'divider',
          { id: 'archive', label: 'Archive tenant', icon: 'archive', danger: true },
          { id: 'delete', label: 'Delete tenant', icon: 'trash', danger: true },
        ], (choice) => this.onAction(choice), { label: `${t.name} actions` });
        return;
      }
      if (id === 'whatsapp') openWhatsApp(t.phone, hello);
      if (id === 'bill') openBillForm({ orgId, tenantId: t.id });
      if (id === 'edit') openTenantForm({ orgId, tenant: t });
      if (id === 'new-lease') newLease();
      if (id === 'archive') archive();
      if (id === 'restore') restore();
      if (id === 'delete') deleteWithConfirm('tenant', t.id, t.name, { onDone: () => ctx.navigate('#/tenants') });
    },
    mount(root) {
      const cleanup = createCleanup();
      cleanup.add(delegate(root, 'click', '[data-action]', (_e, el) => this.onAction(el.dataset.action)));
      cleanup.add(delegate(root, 'click', '[data-record]', (_e, el) => ctx.actions.recordPayment(el.dataset.record ? el.dataset.record : { tenantId: t.id })));
      cleanup.add(delegate(root, 'click', '[data-tab]', (_e, el) => { ctx.setQuery({ tab: el.dataset.tab === 'profile' ? null : el.dataset.tab }); ctx.reload(); }));
      cleanup.add(delegate(root, 'click', '[data-bill]', () => openBillForm({ orgId, tenantId: t.id })));
      cleanup.add(delegate(root, 'click', '[data-apply-credit]', () => openApplyCreditForm({ tenantId: t.id, tenantName: t.name, credit: fin.totals.credit })));
      cleanup.add(delegate(root, 'click', '[data-wa-receipt]', (_e, el) => sendReceipt(el.dataset.waReceipt)));
      cleanup.add(delegate(root, 'click', '[data-follow-up]', () => openFollowUpForm({ orgId, tenantId: t.id, tenantName: t.name })));
      cleanup.add(delegate(root, 'click', '[data-whatsapp-balance]', () => {
        if (!fin) return;
        const company = ctx.session?.organisations?.find((o) => o.id === orgId)?.name || 'your landlord';
        const T = fin.totals;
        const overdue = T.overdue > 0 ? (T.overdue < T.outstanding ? `, of which ${money(T.overdue)} is overdue` : ', and it is overdue') : '';
        openWhatsApp(t.phone, `Hello ${greetingName(t.name, t.type === 'company')}, this is ${company}. Your rent balance is ${money(T.outstanding)}${overdue}. Please pay as soon as you can, and send us the payment reference. Thank you.`);
      }));
      const portalCard = root.querySelector('[data-portal-card]');
      if (portalCard) cleanup.add(mountTenantPortalCard(portalCard, { tenant: t }));
      mountProfilePhoto(root.querySelector('[data-portrait-box]'), { tenantId: t.id, name: t.name, editable: repo.can('tenants', 'manage') });
      bindLeaseActions(root, cleanup, (id) => t.leases.find((l) => l.id === id));
      return cleanup.run;
    },
  };
}



/* ---- Financial tab ------------------------------------------------------ */

function financialTab(t, fin, editable) {
  const T = fin.totals;
  const tile = (label, value, tone = '') => html`<div class="fin-totals__item"><div class="fin-totals__label">${label}</div><div class="fin-totals__value num ${tone ? `text-${tone}` : ''}">${money(value)}</div></div>`;
  const charges = fin.charges.filter((c) => c.status !== 'upcoming' || c.dueDate <= new Date(Date.now() + 120 * 86400000).toISOString().slice(0, 10));
  return html`
    <div class="fin-totals" style="margin-bottom:var(--space-5)">
      ${tile('Charged to date', T.charged)}
      ${tile('Paid on charges', T.paid, 'success')}
      ${tile('Outstanding', T.outstanding, T.outstanding ? 'danger' : '')}
      ${tile('Of which overdue', T.overdue, T.overdue ? 'danger' : '')}
      ${tile('Unapplied credit', T.credit)}
      ${tile('Upcoming (not yet due)', T.upcoming)}
      ${tile('Money received', T.received)}
      ${tile('Deposits held (not income)', T.depositsHeld)}
    </div>
    <div class="toolbar">
      ${editable ? html`<button class="btn btn--primary btn--sm" type="button" data-record="">${icon('wallet', 14)} Record payment</button>` : ''}
      ${editable && repo.can('finance', 'manage') ? html`<button class="btn btn--secondary btn--sm" type="button" data-bill>${icon('file', 14)} Write a bill</button>` : ''}
      ${fin.canApplyCredit ? html`<button class="btn btn--secondary btn--sm" type="button" data-apply-credit>${icon('coins', 14)} Apply ${money(T.credit)} credit</button>` : ''}
      <button class="btn btn--secondary btn--sm" type="button" data-follow-up>${icon('phone', 14)} Add follow-up</button>
      ${T.outstanding > 0 && t.phone ? html`<button class="btn btn--secondary btn--sm" type="button" data-whatsapp-balance title="Opens WhatsApp with the message ready; you press Send">${icon('message', 14)} WhatsApp balance</button>` : ''}
      <a class="btn btn--ghost btn--sm" href="#/reports?kind=tenant_statement&tenant=${t.id}">${icon('file', 14)} Statement</a>
    </div>

    <article class="card card--flush">
      ${cardHead('Charges', html`<a class="btn btn--ghost btn--sm" href="#/charges?tenant=${t.id}&status=all">All charges</a>`)}
      ${charges.length ? html`
        <div class="table-wrap table-wrap--flat">
          <table class="table table--compact">
            <thead><tr><th scope="col">Charge</th><th scope="col">Unit</th><th scope="col">Due</th><th scope="col" class="is-num">Amount</th><th scope="col" class="is-num">Paid</th><th scope="col" class="is-num">Outstanding</th><th scope="col">Status</th><th scope="col"><span class="sr-only">Action</span></th></tr></thead>
            <tbody>
              ${charges.slice(0, 30).map((c) => html`
                <tr class="${c.status === 'cancelled' ? 'is-muted' : ''}">
                  <td><a href="#/charges/${c.id}">${c.description}</a><span class="table__sub">${c.reference}</span></td>
                  <td>${c.unitLabel}<span class="table__sub">${c.leaseReference || ''}</span></td>
                  <td class="num nowrap">${date(c.dueDate)}</td>
                  <td class="is-num num">${money(c.amountDue)}</td>
                  <td class="is-num num">${money(c.amountPaid)}</td>
                  <td class="is-num num ${c.status === 'overdue' ? 'text-danger' : ''}">${money(c.balance)}</td>
                  <td>${statusBadge(CHARGE_STATUS, c.status)}</td>
                  <td>${c.balance > 0 && editable ? html`<button class="btn btn--secondary btn--sm" type="button" data-record="${c.id}">Record</button>` : ''}</td>
                </tr>`)}
            </tbody>
          </table>
        </div>
        ${charges.length > 30 ? html`<p class="table-footer">Latest 30 of ${charges.length}. <a href="#/charges?tenant=${t.id}&status=all">See all</a></p>` : ''}`
        : html`<div style="padding:0 24px 24px">${emptyState({ iconName: 'file', title: 'No charges yet' })}</div>`}
    </article>

    <div class="grid grid--2" style="align-items:start;margin-top:var(--space-5)">
      <article class="card card--flush">
        ${cardHead('Payments & receipts', html`<a class="btn btn--ghost btn--sm" href="#/payments?tenant=${t.id}">All payments</a>`)}
        ${fin.payments.length ? html`
          <div class="table-wrap table-wrap--flat">
            <table class="table table--compact">
              <thead><tr><th scope="col">Received</th><th scope="col">Payment · receipt</th><th scope="col">Method</th><th scope="col" class="is-num">Amount</th><th scope="col">Status</th><th scope="col"><span class="sr-only">Send</span></th></tr></thead>
              <tbody>
                ${fin.payments.slice(0, 20).map((p) => html`
                  <tr class="${p.reversed ? 'is-muted' : ''}">
                    <td class="num nowrap">${date(p.paidOn)}</td>
                    <td class="num"><a href="#/payments/${p.id}">${p.reference}</a><span class="table__sub"><a href="#/receipts/${p.id}">${p.receiptNumber}</a></span></td>
                    <td>${p.method}${p.unapplied ? html`<span class="table__sub">${money(p.unapplied)} credit</span>` : ''}</td>
                    <td class="is-num num ${p.reversed ? 'text-muted-strike' : ''}">${money(p.amount)}</td>
                    <td>${statusOf(PAYMENT_STATUS, p.status)}</td>
                    <td>${p.reversed ? '' : html`<button class="icon-btn icon-btn--sm icon-btn--bare" type="button" data-wa-receipt="${p.id}" aria-label="Send receipt ${p.receiptNumber} on WhatsApp" title="Send receipt on WhatsApp">${icon('message', 15)}</button>`}</td>
                  </tr>`)}
              </tbody>
            </table>
          </div>` : html`<div style="padding:0 24px 24px">${emptyState({ iconName: 'wallet', title: 'No payments yet' })}</div>`}
      </article>
      <div class="finance-stack">
        <article class="card card--flush">
          ${cardHead('Security deposits')}
          ${fin.deposits.length ? html`
            <div class="table-wrap table-wrap--flat">
              <table class="table table--compact">
                <thead><tr><th scope="col">Deposit</th><th scope="col" class="is-num">Expected</th><th scope="col" class="is-num">Held</th><th scope="col">Status</th></tr></thead>
                <tbody>
                  ${fin.deposits.map((d) => html`<tr><td class="num"><a href="#/deposits/${d.id}">${d.reference}</a><span class="table__sub">${unitName(d.unitLabel)}</span></td><td class="is-num num">${money(d.expected)}</td><td class="is-num num">${money(d.held)}</td><td>${statusOf(DEPOSIT_STATUS, d.status)}</td></tr>`)}
                </tbody>
              </table>
            </div>` : html`<p class="meta" style="padding:0 24px 24px">No deposit on record.</p>`}
        </article>
        <article class="card">
          ${cardHead('Follow-ups')}
          ${fin.followUps.length ? html`<div class="audit-list">${fin.followUps.slice(0, 10).map((f) => html`<div class="audit-item"><div><div class="audit-item__text"><strong>${f.typeLabel}</strong> · ${f.text}</div><div class="audit-item__meta">${f.createdBy} · ${date(f.createdAt.slice(0, 10))}${f.followUpOn ? ` · follow up ${date(f.followUpOn)}` : ''}</div></div></div>`)}</div>`
            : html`<p class="meta">No notes recorded.</p>`}
        </article>
      </div>
    </div>`;
}

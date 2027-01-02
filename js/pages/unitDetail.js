/**
 * Room / unit workspace — #/properties/:id/units/:unitId
 *
 * Photos, specifications, rent, availability, amenities, where the unit sits
 * in the property, tenancy, recent rent, maintenance and history, with edit,
 * archive / restore and previous / next navigation within the same floor.
 */

import { html, $, $$, delegate, createCleanup } from '../utils/dom.js';
import { money, date, monthYear, timeAgo, pluralize } from '../utils/format.js';
import * as repo from '../services/repository.js';
import { icon } from '../components/icons.js';
import {
  avatar, badge, emptyState, cardHead, statusBadge, priorityTag,
  UNIT_STATUS, LEASE_STATUS, CHARGE_STATUS, MAINTENANCE_STATUS, ACTIVITY_ICONS,
} from '../components/ui.js';
import { openActionMenu } from '../components/actionMenu.js';
import { genderSwitch } from '../components/genderControls.js';
import { toast } from '../components/toast.js';
import { openUnitForm, openSplitBedsForm, openCombineRoomForm, archiveWithConfirm, restoreArchived } from '../components/structureForms.js';
import { deleteWithConfirm } from '../components/deleteDialog.js';
import { tenancyCard, leaseHistoryTable, bindLeaseActions } from '../components/tenancyViews.js';
import { issueHref, issueCard, bindIssueCard } from '../components/maintenanceViews.js';
import { isWhole, isHouseLabel, unitName } from '../utils/unitName.js';

const notFound = (propertyId) => ({
  title: 'Unit not found',
  breadcrumbs: [{ label: 'Properties', href: '#/properties' }, { label: 'Not found' }],
  html: html`
    <div class="page-head"><div><p class="page-head__meta">Rooms &amp; units</p><h1 class="display">Unit not found</h1></div></div>
    <div class="card">${emptyState({ iconName: 'door', title: 'This room or unit could not be found', text: 'It may belong to another organisation, or the link may be out of date.', action: html`<a class="btn btn--primary" href="${propertyId ? `#/properties/${propertyId}?tab=units` : '#/properties'}">Back to the property</a>` })}</div>`,
});

function fact(iconName, label, value) {
  return html`<div class="unit-fact"><span class="unit-fact__icon">${icon(iconName, 16)}</span><span class="unit-fact__label">${label}</span><span class="unit-fact__value">${value}</span></div>`;
}

export default async function unitDetailPage(ctx) {
  const { params, query, orgId, actions } = ctx;
  const u = await repo.getUnit(params.unitId);
  const issueRecord = query.issue ? await repo.getMaintenance(query.issue) : null;
  const issue = issueRecord?.unitId === params.unitId ? issueRecord : null;
  if (!u || u.propertyId !== params.id || u.property.organisationId !== orgId) return notFound(params.id);

  const p = u.property;
  const propertyHref = `#/properties/${p.id}`;
  const roomHref = u.room ? `${propertyHref}/rooms/${encodeURIComponent(u.room)}` : '';
  const editable = !u.archived && !p.archived;
  // What the member's role lets them change here.
  const editUnit = editable && repo.can('properties', 'manage');
  const fin = repo.can('finance');
  const noun = isWhole(u.label) || isHouseLabel(u.label) ? 'house' : u.room ? 'bed' : 'unit';
  const let_ = u.status === 'occupied' || Boolean(u.leaseId);
  let photo = 0;

  const specs = [
    u.room ? fact('bed', 'Bed', `Bed ${u.bed} in room ${u.room}`) : '',
    u.bedrooms !== null && !u.room && !['room', 'selfContained'].includes(u.type) ? fact('bed', 'Bedrooms', u.bedrooms) : '',
    u.bathrooms !== null ? fact('home', 'Bathrooms', u.bathrooms) : '',
    u.sizeSqm ? fact('ruler', 'Floor area', `${u.sizeSqm} m²`) : '',
    fact('sparkle', 'Furnishing', u.furnishingLabel || 'Not recorded'),
  ];

  const gallery = u.images.length ? html`
    <div class="unit-gallery">
      <div class="unit-gallery__main" data-swipe="always" data-swipe-label="Photos of unit ${u.label}" data-main-photo>
        ${u.images.map((src, i) => html`<div class="unit-gallery__slide"><img src="${src}" alt="${unitName(u.label)}, photo ${i + 1} of ${u.images.length}" ${i ? 'loading="lazy"' : ''} draggable="false"></div>`)}
      </div>
      ${u.images.length > 1 ? html`
        <div class="unit-gallery__thumbs" role="group" aria-label="Photos">
          ${u.images.map((src, i) => html`<button class="unit-gallery__thumb" type="button" data-photo="${i}" aria-pressed="${i === 0}" aria-label="Show photo ${i + 1}"><img src="${src}" alt="" loading="lazy"></button>`)}
        </div>` : ''}
    </div>` : html`
    <div class="unit-gallery unit-gallery--empty">
      <div class="empty">
        <div class="empty__icon">${icon('image', 22)}</div>
        <div class="empty__title">No photos yet</div>
        <p class="empty__text">Photos help the team describe and market this ${u.typeLabel.toLowerCase()}.</p>
        ${editable ? html`<button class="btn btn--secondary btn--sm" type="button" data-action="edit">${icon('image', 14)} Add photos</button>` : ''}
      </div>
    </div>`;

  const page = html`
    <section class="property-head unit-head">
      <div>
        <p class="page-head__meta"><a class="unit-head__crumb" href="${propertyHref}">${p.name}</a> · ${u.placement}${u.room ? html` · <a class="unit-head__crumb" href="${roomHref}">Room ${u.room}</a>` : ''}</p>
        <h1 class="display page-head__title" style="max-width:none">${isWhole(u.label) ? p.name : unitName(u.label)}</h1>
        <p class="page-head__lede">${u.room ? `Bed ${u.bed} in room ${u.room} · ` : ''}${u.variantName || u.typeLabel}${u.sizeSqm ? ` · ${u.sizeSqm} m²` : ''}</p>
        <div class="property-head__tags">
          <span class="glass-tag"><span class="status-dot" style="--dot:var(--unit-${u.status})"></span>${UNIT_STATUS[u.status].label}</span>
          ${u.roomGender ? html`<span class="glass-tag"><span class="status-dot" style="--dot:${repo.catalog.HOSTEL_GENDERS[u.roomGender].color}"></span>${u.roomGenderLabel}</span>` : ''}
          ${u.rentFrequency !== 'monthly' ? html`<span class="glass-tag">${u.frequencyLabel} rent</span>` : ''}
          ${u.archived ? html`<span class="glass-tag">Archived</span>` : ''}
        </div>
      </div>
      <nav class="unit-head__pager" aria-label="Units on this floor">
        ${u.previousId ? html`<a class="btn btn--glass btn--sm" href="${propertyHref}/units/${u.previousId}" aria-label="Previous unit">${icon('chevronLeft', 15)} Previous</a>` : ''}
        ${u.nextId ? html`<a class="btn btn--glass btn--sm" href="${propertyHref}/units/${u.nextId}" aria-label="Next unit">Next ${icon('chevronRight', 15)}</a>` : ''}
      </nav>
    </section>

    ${u.archived ? html`
      <div class="notice notice--warning archived-banner" role="status">
        ${icon('archive', 16)}
        <span>${u.archivedWith ? 'This unit was archived together with its building or floor. Restore that from the property’s Structure tab.' : `Archived on ${date(u.archivedAt)}. It is hidden from availability, structure and reports.`}</span>
        ${u.archivedWith ? html`<a class="btn btn--secondary btn--sm" href="${propertyHref}?tab=structure&archived=1">Open archive</a>` : html`<button class="btn btn--secondary btn--sm" type="button" data-action="restore">${icon('restore', 14)} Restore</button>`}
      </div>` : ''}

    <section class="unit-top">
      ${gallery}
      <article class="card unit-rent">
        <p class="eyebrow">Rent</p>
        <div class="unit-rent__amount figure num">${money(u.rent, { whole: u.rent % 1 === 0 })}</div>
        <p class="meta">${u.room ? 'per bed, ' : ''}per ${u.rentPer}${u.rentFrequency !== 'monthly' ? ` · ${money(u.monthlyRent, { whole: true })} a month` : ''}</p>
        ${u.status === 'occupied' && u.leaseRent != null && Number(u.leaseRent) !== Number(u.rent) ? html`<p class="meta" data-old-rent>The current lease is at ${money(u.leaseRent, { whole: true })} until renewal; new leases use the rent above.</p>` : ''}
        ${u.room ? html`<p class="meta">Room ${u.room}: ${u.roomRentEven ? `${u.roomBeds} beds × ${money(u.rent, { whole: true })} = ` : `${u.roomBeds} beds, `}<strong class="num">${money(u.roomRent, { whole: true })}</strong>${u.roomRentEven ? '' : ' in total'} ${repo.catalog.perPeriod(u.rentPer)}</p>` : ''}
        <div class="unit-facts">
          ${fact('door', 'Category', u.typeLabel)}
          ${u.roomGender ? fact('users', 'Room for', `${repo.catalog.HOSTEL_GENDERS[u.roomGender].label}${u.genderFromTenants ? ' (automatic, from its tenants)' : u.genderOwn ? ' (set by hand)' : ' (automatic, as the hostel)'}`) : ''}
          ${u.room ? fact('users', 'Shared room', html`Bed ${u.bed} of <a href="${roomHref}">room ${u.room}</a>, let on its own lease`) : ''}
          ${u.variantName ? fact('layers', 'Variant', html`<a href="${propertyHref}?tab=variants">${u.variantName}</a>`) : ''}
          ${fact('layers', 'Placement', html`<a href="${propertyHref}?tab=structure">${u.placement}</a>`)}
          ${specs}
        </div>
        ${u.roomGender && editable && repo.can('gender', 'manage') ? html`
          <div class="gender-row" style="margin-top:16px">
            <span class="gender-row__label">${u.room ? `Room ${u.room} is for` : 'Room for'}</span>
            ${genderSwitch({ value: u.genderOwn ? u.gender : '', inherit: true, hostelGender: p.gender || 'mixed' })}
          </div>` : ''}
        ${editUnit ? html`<button class="btn btn--ghost btn--sm room-edit" type="button" data-action="edit">${icon('edit', 14)} Edit ${noun} details</button>` : ''}
        ${let_ ? html`<div class="notice" style="margin-top:16px">${icon('key', 16)}<span>Let to ${u.tenant?.name || 'a tenant'}. Availability changes through the lease.</span></div>` : ''}
      </article>
    </section>

    <div class="grid grid--2" style="align-items:start;margin-top:var(--space-5)">
      ${issue ? issueCard(issue, { editable: editable && repo.can('maintenance', 'manage') }) : ''}
      <article class="card">
        ${cardHead('Tenancy', editable && u.status !== 'maintenance' ? html`<button class="btn btn--${u.lease ? 'ghost' : 'primary'} btn--sm" type="button" data-action="lease">${icon('plus', 14)} ${u.lease || u.upcomingLease ? 'Next lease' : 'New lease'}</button>` : '')}
        ${u.lease && u.tenant ? html`
          <a class="row gap-3 tenancy-person" ${repo.can('tenants') ? html`href="#/tenants/${u.tenant.id}"` : ''} style="margin-bottom:16px">
            ${avatar(u.tenant.name, { size: 'lg', square: u.tenant.type === 'company', tenant: u.tenant.id })}
            <div style="min-width:0">
              <div class="h3">${u.tenant.name}</div>
              <div class="meta">${!repo.can('tenants') ? 'Current tenant' : u.tenant.type === 'company' ? `Contact: ${u.tenant.contactName}` : u.tenant.phone}${!fin ? '' : u.balance ? html` · <span class="text-danger">${money(u.balance)} due</span>` : ' · paid up'}</div>
            </div>
          </a>
          ${tenancyCard(u.lease, { editable })}` : emptyState({
            iconName: 'key',
            title: { vacant: 'Vacant and available to let', reserved: 'Reserved for an applicant', maintenance: 'Off the market for works' }[u.status] || 'No tenant',
            text: u.status === 'maintenance'
              ? (u.heldByMaintenance || u.maintenance.some((m) => m.blocksOccupancy && m.status !== 'resolved') ? 'An open maintenance issue has taken this unit off the market. It becomes vacant again when the issue is resolved.' : 'Finish the works and set the unit back to vacant before signing a lease.')
              : u.upcomingLease ? 'A lease is signed and starts soon — see below.' : 'Sign a lease with a new or existing tenant to let this unit.',
            action: editable && u.status !== 'maintenance' && !u.upcomingLease ? html`<button class="btn btn--primary btn--sm" type="button" data-action="lease">${icon('lease', 14)} Create lease</button>` : '',
          })}
        ${u.upcomingLease ? html`
          <div style="margin-top:var(--space-5);padding-top:var(--space-5);border-top:1px solid var(--color-line)">
            <p class="eyebrow" style="margin-bottom:8px">Next tenancy</p>
            ${tenancyCard(u.upcomingLease, { showTenant: true, editable })}
          </div>` : ''}
      </article>

      <article class="card">
        ${cardHead('Amenities & description', editUnit ? html`<button class="btn btn--ghost btn--sm" type="button" data-action="edit">${icon('edit', 14)} Edit</button>` : '')}
        ${u.amenities.length ? html`<div class="row gap-2" style="flex-wrap:wrap;margin-bottom:16px">${u.amenities.map((a) => badge(a, 'accent'))}</div>` : html`<p class="subtle" style="margin-bottom:16px">No amenities recorded.</p>`}
        ${u.description ? html`<p class="muted">${u.description}</p>` : html`<p class="subtle">No description yet.</p>`}
      </article>

      ${p.type === 'townhouses' && repo.can('properties') ? html`
      <article class="card" id="house-owner">
        ${cardHead('Owner', editUnit ? html`<button class="btn btn--ghost btn--sm" type="button" data-action="edit">${icon('edit', 14)} Edit</button>` : '')}
        <dl class="kv">
          <dt>Owner</dt><dd>${(u.owner || p.owner) || html`<span class="subtle">Not recorded</span>`}${u.owner ? '' : html` <span class="meta">(the estate’s owner)</span>`}</dd>
          ${(u.owner ? u.ownerPhone : p.ownerPhone) ? html`<dt>Phone</dt><dd class="num">${u.owner ? u.ownerPhone : p.ownerPhone}</dd>` : ''}
          ${(u.owner ? u.ownerEmail : p.ownerEmail) ? html`<dt>Email</dt><dd>${u.owner ? u.ownerEmail : p.ownerEmail}</dd>` : ''}
          ${(u.owner ? u.managementFeePct : p.managementFeePct) != null ? html`<dt>Management fee</dt><dd>${u.owner ? u.managementFeePct : p.managementFeePct}% of rent collected</dd>` : ''}
        </dl>
      </article>` : ''}

      ${fin ? html`<article class="card card--flush">
        ${cardHead('Recent rent', u.openChargeId && editable && repo.can('finance', 'manage') ? html`<button class="btn btn--accent btn--sm" type="button" data-action="payment">${icon('wallet', 14)} Record payment</button>` : '')}
        ${u.charges.length ? html`
          <div class="table-wrap" style="margin:0">
            <table class="table">
              <thead><tr><th scope="col">Period</th><th scope="col" class="is-num">Charged</th><th scope="col" class="is-num">Balance</th><th scope="col">Status</th></tr></thead>
              <tbody>
                ${u.charges.map((c) => html`
                  <tr><td><a href="#/charges/${c.id}">${c.description}</a><span class="table__sub">due ${date(c.dueDate)}</span></td><td class="is-num">${money(c.amountDue)}</td><td class="is-num">${money(c.balance)}</td><td>${statusBadge(CHARGE_STATUS, c.status)}</td></tr>`)}
              </tbody>
            </table>
          </div>` : html`<div style="padding:0 var(--space-5) var(--space-5)">${emptyState({ iconName: 'receipt', title: 'No rent charged yet', text: 'Rent charges start when a lease is signed.' })}</div>`}
      </article>` : ''}

      <article class="card">
        ${cardHead('Maintenance', editable && repo.can('maintenance', 'manage') ? html`<button class="btn btn--ghost btn--sm" type="button" data-action="issue">${icon('plus', 14)} Log issue</button>` : '')}
        ${u.maintenance.length ? html`
          <div class="list">
            ${u.maintenance.slice(0, 5).map((m) => html`
              <a class="list-row" href="${issueHref({ ...m, propertyId: p.id })}" style="align-items:flex-start;color:inherit" aria-current="${issue?.id === m.id ? 'true' : 'false'}">
                <span class="list-row__icon list-row__icon--${m.status === 'resolved' ? 'success' : m.priority === 'urgent' || m.priority === 'high' ? 'danger' : 'warning'}">${icon(m.status === 'resolved' ? 'checkCircle' : 'wrench', 16)}</span>
                <span class="list-row__body">
                  <span class="list-row__title" style="display:block;white-space:normal">${m.title}</span>
                  <span class="list-row__sub" style="display:block">${m.category} · reported ${timeAgo(m.reportedAt)}${m.vendor ? ` · ${m.vendor}` : ''}</span>
                  <span class="row gap-2" style="margin-top:6px">${priorityTag(m.priority)} ${statusBadge(MAINTENANCE_STATUS, m.status)}${m.blocksOccupancy && m.status !== 'resolved' ? html` <span class="meta">${icon('alert', 12)} off the market</span>` : ''}</span>
                </span>
              </a>`)}
          </div>` : emptyState({ iconName: 'checkCircle', title: 'No maintenance history', text: 'Issues logged for this unit appear here.' })}
      </article>

      ${u.leaseHistory.length ? html`
      <article class="card card--flush" style="grid-column:1 / -1">
        ${cardHead('Lease history', html`<span class="meta">${pluralize(u.leaseHistory.length, 'lease')} · nothing is deleted</span>`)}
        ${leaseHistoryTable(u.leaseHistory, { showTenant: true, showUnit: false })}
      </article>` : ''}

      <article class="card" style="grid-column:1 / -1">
        ${cardHead('History')}
        ${u.activity.length ? html`
          <div class="list activity-columns">
            ${u.activity.map((a) => {
              const [iconName, tone] = ACTIVITY_ICONS[a.type] || ['info', 'info'];
              return html`
                <div class="list-row">
                  <span class="list-row__icon list-row__icon--${tone}">${icon(iconName, 16)}</span>
                  <span class="list-row__body"><span class="list-row__title" style="display:block">${a.title}</span><span class="list-row__sub" style="display:block">${a.detail}</span></span>
                  <span class="list-row__end"><span class="meta" title="${date(a.at)}">${timeAgo(a.at)}</span></span>
                </div>`;
            })}
          </div>` : emptyState({ iconName: 'clock', title: 'No history yet', text: 'Edits, payments and maintenance for this unit are recorded here.' })}
      </article>
    </div>`;

  const run = {
    edit: () => openUnitForm({ property: p, unit: u }),
    beds: () => openSplitBedsForm({ unit: u, onSaved: (r) => ctx.navigate(`${propertyHref}/units/${r.id}`) }),
    combine: () => openCombineRoomForm({ unit: u, onSaved: (r) => ctx.navigate(`${propertyHref}/units/${r.id}`) }),
    issue: () => actions.logMaintenance({ propertyId: p.id, unitId: u.id }),
    payment: () => actions.recordPayment(u.openChargeId),
    lease: () => actions.newLease({ propertyId: p.id, unitId: u.id }),
    archive: () => archiveWithConfirm('unit', u.id, `${unitName(u.label)}`),
    restore: () => restoreArchived('unit', u.id, `${unitName(u.label)}`),
    delete: () => deleteWithConfirm('unit', u.id, `${unitName(u.label)}`, { onDone: () => ctx.navigate(propertyHref) }),
  };

  return {
    title: isWhole(u.label) ? p.name : `${unitName(u.label)} · ${p.name}`,
    hero: 'compact',
    breadcrumbs: [{ label: 'Properties', href: '#/properties' }, { label: p.name, href: propertyHref }, ...(u.room ? [{ label: `Room ${u.room}`, href: roomHref }] : []), { label: u.room ? `Bed ${u.bed}` : `${unitName(u.label)}` }],
    actions: editable ? [
      { id: 'more', label: 'More', icon: 'more' },
      { id: 'edit', label: noun === 'house' ? 'Edit house' : 'Edit unit', icon: 'edit', variant: 'primary' },
    ] : u.archived && !u.archivedWith && !p.archived ? [
      { id: 'delete', label: 'Delete', icon: 'trash' },
      { id: 'restore', label: 'Restore unit', icon: 'restore', variant: 'primary' },
    ] : [{ id: 'delete', label: 'Delete unit', icon: 'trash' }],
    html: page,
    onAction(id, trigger) {
      if (id === 'more') {
        openActionMenu(trigger, [
          { id: 'lease', label: u.lease || u.upcomingLease ? 'Sign the next lease' : 'Let this unit', icon: 'lease', disabled: u.status === 'maintenance', hint: u.status === 'maintenance' ? 'Under maintenance' : '' },
          { id: 'issue', label: 'Log maintenance issue', icon: 'wrench' },
          { id: 'payment', label: 'Record payment', icon: 'wallet', disabled: !u.openChargeId, hint: u.openChargeId ? '' : 'No rent outstanding' },
          ...(u.room ? [] : [{ id: 'beds', label: 'Let by the bed (split into beds)', icon: 'users' }, { id: 'combine', label: 'Combine with other units into one room', icon: 'layers' }]),
          'divider',
          { id: 'archive', label: 'Archive unit', icon: 'archive', danger: true, disabled: let_ || Boolean(u.upcomingLease), hint: let_ || u.upcomingLease ? 'Let or pre-let units can’t be archived' : '' },
          { id: 'delete', label: 'Delete unit', icon: 'trash', danger: true },
        ], (choice) => run[choice]?.(), { label: `${unitName(u.label)} actions` });
        return;
      }
      run[id]?.();
    },
    mount(root) {
      const cleanup = createCleanup();
      const track = $('[data-main-photo]', root);
      const mark = (i) => {
        photo = i;
        $$('[data-photo]', root).forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.photo) === i)));
      };
      // The photos form a swipeable track (js/components/swipe.js); thumbnails steer it.
      const show = (i) => {
        const next = (i + u.images.length) % u.images.length;
        mark(next);
        if (track?.swipeTo) track.swipeTo(next);
        else track?.children[next]?.scrollIntoView({ block: 'nearest', inline: 'start' });
      };
      if (track) {
        const onChange = (event) => mark(event.detail.index);
        track.addEventListener('swipe:change', onChange);
        cleanup.add(() => track.removeEventListener('swipe:change', onChange));
      }
      cleanup.add(delegate(root, 'click', '[data-photo]', (_e, el) => show(Number(el.dataset.photo))));
      cleanup.add(delegate(root, 'keydown', '.unit-gallery__thumbs', (event) => {
        if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
          event.preventDefault();
          show(photo + (event.key === 'ArrowRight' ? 1 : -1));
          $(`[data-photo="${photo}"]`, root)?.focus();
        }
      }));
      cleanup.add(delegate(root, 'click', '[data-action]', (_e, el) => run[el.dataset.action]?.()));
      bindIssueCard(root, cleanup);
      cleanup.add(delegate(root, 'click', '[data-set-gender]', async (_e, el) => {
        if (el.getAttribute('aria-pressed') === 'true') return;
        const g = el.dataset.setGender;
        try {
          await repo.setRoomGender(u.id, { gender: g });
          toast({ title: `${u.room ? `Room ${u.room}` : `${unitName(u.label)}`} is ${g ? `for ${repo.catalog.HOSTEL_GENDERS[g].label.toLowerCase()}` : 'set to automatic: it follows its tenants'}`, tone: 'success' });
        } catch (error) { toast({ title: 'Couldn’t change it', text: error.message, tone: 'danger' }); }
      }));
      bindLeaseActions(root, cleanup, (id) => [u.lease, u.upcomingLease, ...u.leaseHistory].find((l) => l?.id === id));
      return cleanup.run;
    },
  };
}

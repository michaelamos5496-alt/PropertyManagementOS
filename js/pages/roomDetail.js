/**
 * Shared room workspace — #/properties/:id/rooms/:room
 *
 * A room let by the bed (hostels): each bed is its own unit with its own
 * tenant and lease, and this page shows them together the way a unit page
 * shows one unit — photos, the room's rent (beds × rent per bed), its beds
 * with tenants and leases, rent, maintenance and history across the beds.
 */

import { html, $, $$, delegate, createCleanup } from '../utils/dom.js';
import { money, date, timeAgo, pluralize } from '../utils/format.js';
import * as repo from '../services/repository.js';
import { icon } from '../components/icons.js';
import {
  badge, emptyState, cardHead, statusBadge, priorityTag,
  UNIT_STATUS, CHARGE_STATUS, MAINTENANCE_STATUS, ACTIVITY_ICONS,
} from '../components/ui.js';
import { openActionMenu } from '../components/actionMenu.js';
import { genderSwitch } from '../components/genderControls.js';
import { openRoomForm } from '../components/structureForms.js';
import { deleteWithConfirm } from '../components/deleteDialog.js';
import { toast } from '../components/toast.js';
import { leaseHistoryTable, bindLeaseActions } from '../components/tenancyViews.js';
import { issueHref } from '../components/maintenanceViews.js';
import { unitName } from '../utils/unitName.js';

const notFound = (propertyId) => ({
  title: 'Room not found',
  breadcrumbs: [{ label: 'Properties', href: '#/properties' }, { label: 'Not found' }],
  html: html`
    <div class="page-head"><div><p class="page-head__meta">Rooms &amp; units</p><h1 class="display">Room not found</h1></div></div>
    <div class="card">${emptyState({ iconName: 'door', title: 'This room could not be found', text: 'Its beds may have been archived, or the link may be out of date.', action: html`<a class="btn btn--primary" href="${propertyId ? `#/properties/${propertyId}?tab=structure` : '#/properties'}">Back to the property</a>` })}</div>`,
});

function fact(iconName, label, value) {
  return html`<div class="unit-fact"><span class="unit-fact__icon">${icon(iconName, 16)}</span><span class="unit-fact__label">${label}</span><span class="unit-fact__value">${value}</span></div>`;
}

const decode = (s) => { try { return decodeURIComponent(s); } catch { return s; } };
export const roomHref = (propertyId, room) => `#/properties/${propertyId}/rooms/${encodeURIComponent(room)}`;

const ROOM_STATUS = {
  occupied: { label: 'Fully let', color: 'var(--unit-occupied)' },
  partial: { label: 'Partly let', color: '#C9A227' },
  vacant: { label: 'Vacant', color: 'var(--unit-vacant)' },
  maintenance: { label: 'Under repair', color: 'var(--unit-maintenance)' },
};

export default async function roomDetailPage(ctx) {
  const { params, orgId, actions } = ctx;
  const room = decode(params.room);
  const p = await repo.getProperty(params.id);
  if (!p || p.organisationId !== orgId) return notFound(params.id);

  const all = [...p.buildings.flatMap((b) => b.floors.flatMap((f) => f.units)), ...p.directUnits];
  const ids = all.filter((u) => u.room === room).map((u) => u.id);
  if (!ids.length) return notFound(p.id);
  const beds = (await Promise.all(ids.map((id) => repo.getUnit(id)))).filter(Boolean)
    .sort((a, b) => String(a.bed).localeCompare(String(b.bed)));
  if (!beds.length) return notFound(p.id);

  const first = beds[0];
  const propertyHref = `#/properties/${p.id}`;
  const bedHref = (b) => `${propertyHref}/units/${b.id}`;
  const editable = !p.archived;
  const canLease = editable && repo.can('leases', 'manage');
  const canEdit = editable && repo.can('properties', 'manage');
  const fin = repo.can('finance');

  const let_ = beds.filter((b) => b.status === 'occupied').length;
  const vacantBeds = beds.filter((b) => b.status === 'vacant' && !b.upcomingLease);
  const status = let_ === beds.length ? 'occupied'
    : beds.every((b) => b.status === 'maintenance') ? 'maintenance'
      : let_ ? 'partial' : 'vacant';
  // A let bed brings in its lease's rent; a free bed its asking rent.
  const bedRent = (b) => (b.status === 'occupied' && b.leaseRent != null ? b.leaseRent : Number(b.rent) || 0);
  const total = beds.reduce((sum, b) => sum + bedRent(b), 0);
  const even = beds.every((b) => bedRent(b) === bedRent(first));
  // What the let beds bring in, against what the room brings in when full.
  const earned = beds.filter((b) => b.status === 'occupied').reduce((sum, b) => sum + bedRent(b), 0);
  // Let beds whose lease rent differs from today's asking rent (e.g. after a variant price change).
  const onOldRent = beds.filter((b) => b.status === 'occupied' && b.leaseRent != null && Number(b.leaseRent) !== Number(b.rent));
  const per = repo.catalog.perPeriod(first.rentPer);
  const owed = beds.reduce((sum, b) => sum + (Number(b.balance) || 0), 0);

  // Previous / next room or unit on the same floor, in label order.
  const floorUnits = all.filter((u) => u.buildingId === first.buildingId && u.floorId === first.floorId);
  const stops = [];
  for (const u of [...floorUnits].sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }))) {
    if (u.room) { if (!stops.some((s) => s.room === u.room)) stops.push({ room: u.room, href: roomHref(p.id, u.room) }); }
    else stops.push({ href: bedHref(u) });
  }
  const at = stops.findIndex((s) => s.room === room);
  const prev = at > 0 ? stops[at - 1] : null;
  const next = at >= 0 && at < stops.length - 1 ? stops[at + 1] : null;

  // Everything across the beds, without repeats.
  const uniq = (list) => [...new Map(list.map((x) => [x.id, x])).values()];
  const bedOf = (unitId) => beds.find((b) => b.id === unitId);
  const charges = uniq(beds.flatMap((b) => b.charges.map((c) => ({ ...c, bed: b.bed }))))
    .sort((a, b) => (a.dueDate < b.dueDate ? 1 : -1)).slice(0, 8);
  const maintenance = uniq(beds.flatMap((b) => b.maintenance))
    .sort((a, b) => new Date(b.reportedAt) - new Date(a.reportedAt));
  const leaseHistory = uniq(beds.flatMap((b) => b.leaseHistory))
    .sort((a, b) => (a.startDate < b.startDate ? 1 : -1));
  const activity = uniq(beds.flatMap((b) => b.activity))
    .sort((a, b) => new Date(b.at) - new Date(a.at)).slice(0, 16);
  const images = first.images || [];
  let photo = 0;

  const gallery = images.length ? html`
    <div class="unit-gallery">
      <div class="unit-gallery__main" data-swipe="always" data-swipe-label="Photos of room ${room}" data-main-photo>
        ${images.map((src, i) => html`<div class="unit-gallery__slide"><img src="${src}" alt="Room ${room}, photo ${i + 1} of ${images.length}" ${i ? 'loading="lazy"' : ''} draggable="false"></div>`)}
      </div>
      ${images.length > 1 ? html`
        <div class="unit-gallery__thumbs" role="group" aria-label="Photos">
          ${images.map((src, i) => html`<button class="unit-gallery__thumb" type="button" data-photo="${i}" aria-pressed="${i === 0}" aria-label="Show photo ${i + 1}"><img src="${src}" alt="" loading="lazy"></button>`)}
        </div>` : ''}
    </div>` : html`
    <div class="unit-gallery unit-gallery--empty">
      <div class="empty">
        <div class="empty__icon">${icon('image', 22)}</div>
        <div class="empty__title">No photos yet</div>
        <p class="empty__text">Photos help the team describe and market this room.</p>
      </div>
    </div>`;

  const bedRows = beds.map((b) => {
    const lease = b.lease || b.upcomingLease;
    return html`
      <tr data-href="${bedHref(b)}" tabindex="0">
        <td><a class="table__primary row gap-2" href="${bedHref(b)}"><span class="bed-chip bed-chip--${b.status}" aria-hidden="true">${b.bed}</span> Bed ${b.bed}</a><span class="table__sub">${b.label}</span></td>
        <td>${b.tenant ? (repo.can('tenants') ? html`<a href="#/tenants/${b.tenant.id}">${b.tenant.name}</a>` : b.tenant.name) : html`<span class="subtle">—</span>`}${!b.lease && b.upcomingLease ? html`<span class="table__sub">next lease starts ${date(b.upcomingLease.startDate)}</span>` : ''}</td>
        <td>${lease ? html`${date(lease.startDate)} – ${date(lease.endDate)}` : html`<span class="subtle">No lease</span>`}</td>
        <td class="is-num">${money(bedRent(b), { whole: bedRent(b) % 1 === 0 })}</td>
        ${fin ? html`<td class="is-num">${b.balance ? html`<span class="text-danger">${money(b.balance)}</span>` : money(0)}</td>` : ''}
        <td>${statusBadge(UNIT_STATUS, b.status)}</td>
        <td class="is-num">${canLease && b.status === 'vacant' && !b.upcomingLease ? html`<button class="btn btn--primary btn--sm" type="button" data-bed-lease="${b.id}">${icon('plus', 14)} New lease</button>` : ''}</td>
      </tr>`;
  });

  const page = html`
    <section class="property-head unit-head">
      <div>
        <p class="page-head__meta"><a class="unit-head__crumb" href="${propertyHref}">${p.name}</a> · ${first.placement}</p>
        <h1 class="display page-head__title" style="max-width:none">Room ${room}</h1>
        <p class="page-head__lede">${pluralize(beds.length, 'bed')}, each on its own lease · ${first.variantName || first.typeLabel}${first.sizeSqm ? ` · ${first.sizeSqm} m²` : ''}</p>
        <div class="property-head__tags">
          <span class="glass-tag"><span class="status-dot" style="--dot:${ROOM_STATUS[status].color}"></span>${ROOM_STATUS[status].label}</span>
          ${first.roomGender ? html`<span class="glass-tag"><span class="status-dot" style="--dot:${repo.catalog.HOSTEL_GENDERS[first.roomGender].color}"></span>${first.roomGenderLabel}</span>` : ''}
          <span class="glass-tag">${let_} of ${pluralize(beds.length, 'bed')} let</span>
          ${first.rentFrequency !== 'monthly' ? html`<span class="glass-tag">${first.frequencyLabel} rent</span>` : ''}
        </div>
      </div>
      <nav class="unit-head__pager" aria-label="Rooms on this floor">
        ${prev ? html`<a class="btn btn--glass btn--sm" href="${prev.href}" aria-label="Previous room">${icon('chevronLeft', 15)} Previous</a>` : ''}
        ${next ? html`<a class="btn btn--glass btn--sm" href="${next.href}" aria-label="Next room">Next ${icon('chevronRight', 15)}</a>` : ''}
      </nav>
    </section>

    <section class="unit-top">
      ${gallery}
      <article class="card unit-rent">
        <p class="eyebrow">Rent from let beds</p>
        <div class="unit-rent__amount figure num">${money(earned, { whole: earned % 1 === 0 })}<span class="unit-rent__of"> / ${money(total, { whole: total % 1 === 0 })}</span></div>
        <p class="meta">${per} · ${even ? `${let_} of ${beds.length} beds let × ${money(bedRent(first), { whole: true })} a bed` : `${let_} of ${beds.length} beds let`}</p>
        ${onOldRent.length ? html`<p class="meta" data-old-rent>Asking rent now ${money(Number(first.rent) || 0, { whole: true })} a bed. ${onOldRent.length === 1 ? '1 let bed pays' : `${onOldRent.length} let beds pay`} the rent in ${onOldRent.length === 1 ? 'its lease' : 'their leases'} until renewal.</p>` : ''}
        <p class="meta">${let_ === beds.length ? 'Every bed is let: the room brings in its full rent.' : `${money(total - earned, { whole: true })} more ${per} when ${beds.length - let_ === 1 ? 'the last bed is' : `the other ${beds.length - let_} beds are`} let.`}</p>
        <div class="unit-facts">
          ${fact('door', 'Category', first.typeLabel)}
          ${first.roomGender ? fact('users', 'Room for', `${repo.catalog.HOSTEL_GENDERS[first.roomGender].label}${first.genderFromTenants ? ' (automatic, from its tenants)' : first.genderOwn ? ' (set by hand)' : ' (automatic, as the hostel)'}`) : ''}
          ${fact('users', 'Beds', html`${beds.map((b) => html`<a class="bed-chip bed-chip--${b.status}" href="${bedHref(b)}" title="Bed ${b.bed}: ${b.tenant?.name || UNIT_STATUS[b.status].label}">${b.bed}</a>`)} <span class="meta">${let_} let${vacantBeds.length ? `, ${vacantBeds.length} vacant` : ''}</span>`)}
          ${first.variantName ? fact('layers', 'Variant', html`<a href="${propertyHref}?tab=variants">${first.variantName}</a>`) : ''}
          ${fact('layers', 'Placement', html`<a href="${propertyHref}?tab=structure">${first.placement}</a>`)}
          ${first.bathrooms !== null ? fact('home', 'Bathrooms', first.bathrooms) : ''}
          ${first.sizeSqm ? fact('ruler', 'Floor area', `${first.sizeSqm} m²`) : ''}
          ${fact('sparkle', 'Furnishing', first.furnishingLabel || 'Not recorded')}
          ${fin && owed ? fact('wallet', 'Owed', html`<span class="text-danger num">${money(owed)}</span>`) : ''}
        </div>
        ${first.roomGender && editable && repo.can('gender', 'manage') ? html`
          <div class="gender-row" style="margin-top:16px">
            <span class="gender-row__label">${first.room ? `Room ${first.room} is for` : 'Room for'}</span>
            ${genderSwitch({ value: first.genderOwn ? first.gender : '', inherit: true, hostelGender: p.gender || 'mixed' })}
          </div>` : ''}
        ${canEdit ? html`<button class="btn btn--ghost btn--sm room-edit" type="button" data-action="edit">${icon('edit', 14)} Edit room details</button>` : ''}
      </article>
    </section>

    <div class="grid grid--2" style="align-items:start;margin-top:var(--space-5)">
      <article class="card card--flush" style="grid-column:1 / -1">
        ${cardHead('Beds', canLease && vacantBeds.length ? html`<button class="btn btn--primary btn--sm" type="button" data-action="lease">${icon('plus', 14)} Let a bed</button>` : html`<span class="meta">${pluralize(beds.length, 'bed')} · each with its own tenant and lease</span>`)}
        <div class="table-wrap" style="margin:0">
          <table class="table">
            <thead><tr><th scope="col">Bed</th><th scope="col">Tenant</th><th scope="col">Lease</th><th scope="col" class="is-num">Rent</th>${fin ? html`<th scope="col" class="is-num">Owed</th>` : ''}<th scope="col">Status</th><th scope="col"><span class="sr-only">Actions</span></th></tr></thead>
            <tbody>${bedRows}</tbody>
          </table>
        </div>
      </article>

      <article class="card">
        ${cardHead('Amenities & description')}
        ${first.amenities.length ? html`<div class="row gap-2" style="flex-wrap:wrap;margin-bottom:16px">${first.amenities.map((a) => badge(a, 'accent'))}</div>` : html`<p class="subtle" style="margin-bottom:16px">No amenities recorded.</p>`}
        ${first.description ? html`<p class="muted">${first.description}</p>` : html`<p class="subtle">No description yet.</p>`}
      </article>

      <article class="card">
        ${cardHead('Maintenance', editable && repo.can('maintenance', 'manage') ? html`<button class="btn btn--ghost btn--sm" type="button" data-action="issue">${icon('plus', 14)} Log issue</button>` : '')}
        ${maintenance.length ? html`
          <div class="list">
            ${maintenance.slice(0, 5).map((m) => html`
              <a class="list-row" href="${issueHref({ ...m, propertyId: p.id })}" style="align-items:flex-start;color:inherit">
                <span class="list-row__icon list-row__icon--${m.status === 'resolved' ? 'success' : m.priority === 'urgent' || m.priority === 'high' ? 'danger' : 'warning'}">${icon(m.status === 'resolved' ? 'checkCircle' : 'wrench', 16)}</span>
                <span class="list-row__body">
                  <span class="list-row__title" style="display:block;white-space:normal">${m.title}</span>
                  <span class="list-row__sub" style="display:block">${bedOf(m.unitId) ? `Bed ${bedOf(m.unitId).bed} · ` : ''}${m.category} · reported ${timeAgo(m.reportedAt)}${m.vendor ? ` · ${m.vendor}` : ''}</span>
                  <span class="row gap-2" style="margin-top:6px">${priorityTag(m.priority)} ${statusBadge(MAINTENANCE_STATUS, m.status)}${m.blocksOccupancy && m.status !== 'resolved' ? html` <span class="meta">${icon('alert', 12)} off the market</span>` : ''}</span>
                </span>
              </a>`)}
          </div>` : emptyState({ iconName: 'checkCircle', title: 'No maintenance history', text: 'Issues logged for any bed in this room appear here.' })}
      </article>

      ${fin ? html`<article class="card card--flush" style="grid-column:1 / -1">
        ${cardHead('Recent rent', html`<span class="meta">across all ${pluralize(beds.length, 'bed')}</span>`)}
        ${charges.length ? html`
          <div class="table-wrap" style="margin:0">
            <table class="table">
              <thead><tr><th scope="col">Period</th><th scope="col">Bed</th><th scope="col" class="is-num">Charged</th><th scope="col" class="is-num">Balance</th><th scope="col">Status</th></tr></thead>
              <tbody>
                ${charges.map((c) => html`
                  <tr><td><a href="#/charges/${c.id}">${c.description}</a><span class="table__sub">due ${date(c.dueDate)}</span></td><td>Bed ${c.bed}</td><td class="is-num">${money(c.amountDue)}</td><td class="is-num">${money(c.balance)}</td><td>${statusBadge(CHARGE_STATUS, c.status)}</td></tr>`)}
              </tbody>
            </table>
          </div>` : html`<div style="padding:0 var(--space-5) var(--space-5)">${emptyState({ iconName: 'receipt', title: 'No rent charged yet', text: 'Rent charges start when a bed’s lease is signed.' })}</div>`}
      </article>` : ''}

      ${leaseHistory.length ? html`
      <article class="card card--flush" style="grid-column:1 / -1">
        ${cardHead('Lease history', html`<span class="meta">${pluralize(leaseHistory.length, 'lease')} · nothing is deleted</span>`)}
        ${leaseHistoryTable(leaseHistory, { showTenant: true, showUnit: true })}
      </article>` : ''}

      <article class="card" style="grid-column:1 / -1">
        ${cardHead('History')}
        ${activity.length ? html`
          <div class="list activity-columns">
            ${activity.map((a) => {
              const [iconName, tone] = ACTIVITY_ICONS[a.type] || ['info', 'info'];
              return html`
                <div class="list-row">
                  <span class="list-row__icon list-row__icon--${tone}">${icon(iconName, 16)}</span>
                  <span class="list-row__body"><span class="list-row__title" style="display:block">${a.title}</span><span class="list-row__sub" style="display:block">${a.detail}</span></span>
                  <span class="list-row__end"><span class="meta" title="${date(a.at)}">${timeAgo(a.at)}</span></span>
                </div>`;
            })}
          </div>` : emptyState({ iconName: 'clock', title: 'No history yet', text: 'Leases, payments and maintenance for the beds are recorded here.' })}
      </article>
    </div>`;

  const run = {
    lease: (unitId) => actions.newLease({ propertyId: p.id, unitId: unitId || vacantBeds[0]?.id || first.id }),
    issue: () => actions.logMaintenance({ propertyId: p.id, unitId: first.id }),
    delete: () => deleteWithConfirm('room', first.id, `Room ${room}`, { onDone: () => ctx.navigate(`${propertyHref}?tab=structure`) }),
    edit: () => openRoomForm({
      property: p, beds,
      // A renamed room moves to its new address; otherwise the page redraws on its own.
      onSaved: (saved) => { if (saved.room !== room) ctx.navigate(`${propertyHref}/rooms/${encodeURIComponent(saved.room)}`); },
    }),
  };

  return {
    title: `Room ${room} · ${p.name}`,
    hero: 'compact',
    breadcrumbs: [{ label: 'Properties', href: '#/properties' }, { label: p.name, href: propertyHref }, { label: `Room ${room}` }],
    actions: editable ? [
      { id: 'more', label: 'More', icon: 'more' },
      ...(canEdit ? [{ id: 'edit', label: 'Edit', icon: 'edit' }] : []),
      ...(canLease && vacantBeds.length ? [{ id: 'lease', label: 'Let a bed', icon: 'lease', variant: 'primary' }] : []),
    ] : [],
    html: page,
    onAction(id, trigger) {
      if (id === 'more') {
        openActionMenu(trigger, [
          { id: 'lease', label: 'Let a bed', icon: 'lease', disabled: !canLease || !vacantBeds.length, hint: vacantBeds.length ? '' : 'Every bed is let' },
          ...(canEdit ? [{ id: 'edit', label: 'Edit room', icon: 'edit' }] : []),
          { id: 'issue', label: 'Log maintenance issue', icon: 'wrench' },
          'divider',
          ...beds.map((b) => ({ id: `bed:${b.id}`, label: `Open bed ${b.bed}`, icon: 'bed' })),
          ...(canEdit ? ['divider', { id: 'delete', label: 'Delete room', icon: 'trash', danger: true }] : []),
        ], (choice) => {
          if (choice.startsWith('bed:')) ctx.navigate(`${propertyHref}/units/${choice.slice(4)}`);
          else run[choice]?.();
        }, { label: `Room ${room} actions` });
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
      const show = (i) => {
        const n = (i + images.length) % images.length;
        mark(n);
        if (track?.swipeTo) track.swipeTo(n);
        else track?.children[n]?.scrollIntoView({ block: 'nearest', inline: 'start' });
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
      cleanup.add(delegate(root, 'click', '[data-bed-lease]', (event, el) => { event.stopPropagation(); run.lease(el.dataset.bedLease); }));
      // Bed rows (and lease rows) open on click through bindLeaseActions.
      cleanup.add(delegate(root, 'click', '[data-set-gender]', async (_e, el) => {
        if (el.getAttribute('aria-pressed') === 'true') return;
        const g = el.dataset.setGender;
        try {
          await repo.setRoomGender(first.id, { gender: g });
          toast({ title: `${first.room ? `Room ${first.room}` : `${unitName(first.label)}`} is ${g ? `for ${repo.catalog.HOSTEL_GENDERS[g].label.toLowerCase()}` : 'set to automatic: it follows its tenants'}`, tone: 'success' });
        } catch (error) { toast({ title: 'Couldn’t change it', text: error.message, tone: 'danger' }); }
      }));
      bindLeaseActions(root, cleanup, (id) => leaseHistory.find((l) => l.id === id));
      return cleanup.run;
    },
  };
}

/**
 * Property workspace — everything about one property:
 * overview, details, structure (buildings → floors → rooms/units, with
 * create / edit / move / archive), units, tenants, leases, rent & payments,
 * documents, activity and maintenance.
 *
 * Tabs and filters live in the URL query (?tab=structure&archived=1), so the
 * workspace survives refreshes and data changes without losing its place.
 */

import { html, raw, mount, $, $$, delegate, createCleanup } from '../utils/dom.js';
import { money, number, percent, date, dateShort, monthYear, timeAgo, pluralize } from '../utils/format.js';
import * as repo from '../services/repository.js';
import { icon } from '../components/icons.js';
import {
  avatar, badge, meter, emptyState, cardHead, statusBadge, priorityTag,
  UNIT_STATUS, LEASE_STATUS, CHARGE_STATUS, MAINTENANCE_STATUS, ACTIVITY_ICONS,
} from '../components/ui.js';
import { confirmDialog } from '../components/modal.js';
import { toast } from '../components/toast.js';
import { openActionMenu } from '../components/actionMenu.js';
import {
  openBuildingForm, openFloorForm, openCopyFloorForm, openUnitForm, openDocumentForm, archiveWithConfirm, restoreArchived,
  openVariantForm, openVariantUnitsForm, variantPrice, openHousesForm, openPhaseForm, openMoveHouseForm,
} from '../components/structureForms.js';
import { deleteWithConfirm } from '../components/deleteDialog.js';
import { openImportDialog, canImport } from '../components/importDialog.js';
import { leaseHistoryTable, bindLeaseActions } from '../components/tenancyViews.js';
import { issueHref, issueCard, bindIssueCard } from '../components/maintenanceViews.js';
import { termLabel } from '../services/rentSchedule.js';
import { sweepPage } from '../components/rowSweep.js';
import { genderSwitch, genderFilter, GENDER_FILTERS } from '../components/genderControls.js';
import { isEstate, isSingleHouse, isWhole, unitName } from '../utils/unitName.js';

// What the signed-in member may change (their role; see services/access.js).
const canEditProperty = () => repo.can('properties', 'manage');
const canEditLeases = () => repo.can('leases', 'manage');
const canLogIssues = () => repo.can('maintenance', 'manage');
/** Tabs that need a module the member may not have. */
const TAB_MODULE = { leases: 'leases', payments: 'finance' };

const tabsFor = () => TABS.filter((t) => !TAB_MODULE[t.id] || repo.can(TAB_MODULE[t.id]));

const TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'details', label: 'Details' },
  { id: 'structure', label: 'Structure' },
  { id: 'variants', label: 'Variants' },
  { id: 'units', label: 'Rooms & units' },
  { id: 'tenants', label: 'Tenants' },
  { id: 'leases', label: 'Leases' },
  { id: 'payments', label: 'Rent & payments' },
  { id: 'documents', label: 'Documents' },
  { id: 'activity', label: 'Activity' },
  { id: 'maintenance', label: 'Maintenance' },
];

/** What an estate calls them. */
const ESTATE_TABS = { variants: 'Kinds of house', units: 'Houses' };

const UNIT_FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'occupied', label: 'Occupied' },
  { id: 'vacant', label: 'Vacant' },
  { id: 'reserved', label: 'Reserved' },
  { id: 'maintenance', label: 'Under maintenance' },
];

const ACTIVITY_FILTERS = [
  { id: 'all', label: 'All', types: null },
  { id: 'structure', label: 'Property & structure', types: ['property', 'structure', 'unit', 'archive', 'document'] },
  { id: 'money', label: 'Rent & leases', types: ['payment', 'lease'] },
  { id: 'maintenance', label: 'Maintenance', types: ['maintenance', 'resolved', 'inspection'] },
];

const unitHref = (p, u) => `#/properties/${p.id}/units/${u.id}`;
const unitSpec = (u) => [
  u.room ? `Bed ${u.bed}` : u.bedrooms && !['room', 'selfContained'].includes(u.type) ? `${u.bedrooms} bed` : '',
  u.sizeSqm ? `${u.sizeSqm} m²` : '',
].filter(Boolean).join(' · ');

const menuButton = (attr, id, label) => html`<button class="icon-btn icon-btn--bare icon-btn--sm" type="button" ${attr}="${id}" aria-haspopup="menu" aria-expanded="false" aria-label="${label}">${icon('more', 18)}</button>`;

/* ---------------------------------------------------------------------- */
/* Overview & details                                                      */
/* ---------------------------------------------------------------------- */

function activityItem(a) {
  const [iconName, tone] = ACTIVITY_ICONS[a.type] || ['info', 'info'];
  return html`
    <div class="list-row">
      <span class="list-row__icon list-row__icon--${tone}">${icon(iconName, 16)}</span>
      <span class="list-row__body">
        <span class="list-row__title" style="display:block">${a.title}</span>
        <span class="list-row__sub" style="display:block">${a.detail}${a.actor ? ` · ${a.actor}` : ''}</span>
      </span>
      <span class="list-row__end">
        ${a.amount ? html`<span class="text-success" style="display:block">+${money(a.amount)}</span>` : ''}
        <span class="meta" title="${date(a.at)}">${timeAgo(a.at)}</span>
      </span>
    </div>`;
}

/** Description paragraphs (blank lines separate paragraphs). */
const paragraphs = (text, cls = 'muted') => String(text || '').split(/\n\s*\n/).filter((t) => t.trim()).map((t) => html`<p class="${cls}">${t.trim()}</p>`);

/** The property's public listing on the client's website, as imported. */
function listingCard(p) {
  const l = p.listing;
  if (!l) return '';
  const forSale = l.purpose.includes('Buy') && !l.purpose.includes('Rent');
  const available = /available now/i.test(l.availability);
  const facts = [
    ['Price', l.priceLabel],
    ['Bedrooms', l.bedsLabel],
    ['Bathrooms', l.bathsLabel],
    ['Floor area', l.floorArea],
    ...l.details.map((d) => { const i = d.indexOf(':'); return i > 0 ? [d.slice(0, i).trim(), d.slice(i + 1).trim()] : ['', d]; }),
  ].filter(([, v]) => v);
  const host = (() => { try { return new URL(l.url).host; } catch { return 'website'; } })();
  return html`
    <article class="card listing-card" style="grid-column:1 / -1">
      ${cardHead('Website listing', html`<a class="btn btn--ghost btn--sm" href="${l.url}" target="_blank" rel="noopener noreferrer">View on ${host} ${icon('arrowUpRight', 14)}</a>`)}
      <div class="chip-row" style="margin-bottom:16px">
        ${badge(l.status || (forSale ? 'For Sale' : 'For Rent'), forSale ? 'info' : 'accent')}
        ${l.availability ? badge(l.availability, available ? 'success' : 'warning') : ''}
        ${l.category ? badge(l.category) : ''}
        ${l.featured ? badge('Featured', 'plain') : ''}
      </div>
      ${p.gallery?.length ? html`
        <div class="listing-gallery" tabindex="0" aria-label="${p.name} listing photos (${p.gallery.length})">
          ${p.gallery.map((src, i) => html`<img src="${src}" alt="${p.name}, photo ${i + 1} of ${p.gallery.length}" loading="lazy" decoding="async">`)}
        </div>` : l.galleryIsStock ? html`<p class="meta" style="margin-bottom:16px">The website shows stock images for this listing; no photos of the property have been supplied yet.</p>` : ''}
      <div class="slide-more" data-slide-more>
        <dl class="kv listing-card__facts">
          ${facts.map(([k, v]) => html`<dt>${k}</dt><dd>${v}</dd>`)}
        </dl>
        ${l.amenities.length ? html`
          <h3 class="listing-card__sub">Amenities on the listing <span class="subtle num">${l.amenities.length}</span></h3>
          <div class="chip-row listing-card__amenities">${l.amenities.map((a) => badge(a, 'plain'))}</div>` : ''}
        ${facts.length > 4 || l.amenities.length > 6 ? html`<button class="link-btn slide-more__toggle" type="button" data-slide-more-toggle aria-expanded="false">Show all ${facts.length} details and ${pluralize(l.amenities.length, 'amenity', 'amenities')}</button>` : ''}
      </div>
      <p class="meta" style="margin-top:16px">Imported from the client's website listing. Change it there and re-run the import to update it here.</p>
    </article>`;
}

function overviewTab(p) {
  const open = p.maintenance.filter((m) => m.status !== 'resolved');
  return html`
    <div class="grid grid--2 property-overview">
      <!-- Phones: the website listing and At a glance are slides (the row fits the card in view).
           Wider screens: display:contents, so both join the grid as before. -->
      <div class="overview-slides" data-swipe data-swipe-fit data-swipe-label="Listing and summary">
      ${p.listing ? listingCard(p) : ''}
      <article class="card">
        ${cardHead('At a glance', html`<button class="btn btn--ghost btn--sm" type="button" data-tab-link="details">All details ${icon('arrowRight', 14)}</button>`)}
        ${p.description ? html`<div class="slide-more" data-slide-more style="margin-bottom:16px">
          <div class="prose-stack glance-text">${paragraphs(p.description)}</div>
          <button class="link-btn slide-more__toggle" type="button" data-slide-more-toggle aria-expanded="false">Read more</button>
        </div>` : ''}
        <dl class="kv">
          <dt>Address</dt><dd>${[p.address, p.area].filter(Boolean).join(', ')}</dd>
          ${!p.stats.priceRange && p.listing?.priceLabel ? html`<dt>${p.listing.purpose.includes('Rent') ? 'Price' : 'Sale price'}</dt><dd>${p.listing.priceLabel}</dd>` : ''}
          ${p.stats.priceRange ? html`<dt>Rent</dt><dd>${priceRangeText(p.stats.priceRange)} · <button class="link-btn" type="button" data-tab-link="variants">${pluralize(p.stats.variants, 'variant')}</button></dd>` : ''}
          <dt>City &amp; region</dt><dd>${p.city}, ${p.region} Region</dd>
          ${p.gps ? html`<dt>Digital address</dt><dd class="num">${p.gps}</dd>` : ''}
          <dt>Property type</dt><dd>${p.typeLabel}</dd>
          <dt>Owner</dt><dd>${p.owner}</dd>
          <dt>Property manager</dt><dd>${p.manager}</dd>
        </dl>
      </article>
      </div>

      <article class="card">
        ${cardHead(isSingleHouse(p) ? 'The house' : isEstate(p) ? 'Phases and streets' : 'Buildings', html`<button class="btn btn--ghost btn--sm" type="button" data-tab-link="structure">Manage structure ${icon('arrowRight', 14)}</button>`)}
        ${isSingleHouse(p) ? html`
          <div class="list"><a class="list-row" href="${unitHref(p, p.units[0])}">
            <span class="building__icon">${icon('home', 18)}</span>
            <span class="list-row__body"><span class="list-row__title" style="display:block">${p.name}</span><span class="list-row__sub" style="display:block">${p.units[0].tenantName || UNIT_STATUS[p.units[0].status].label}</span></span>
          </a></div>` : p.buildings.length || p.directUnits.length ? html`
          <div class="list">
            ${p.buildings.map((b) => html`
              <button class="list-row" type="button" data-tab-link="structure">
                <span class="building__icon">${icon('building', 18)}</span>
                <span class="list-row__body">
                  <span class="list-row__title" style="display:block">${b.name}</span>
                  <span class="list-row__sub" style="display:block">${isEstate(p) ? '' : `${pluralize(b.floors.length, 'floor')} · `}${spaceCount(p, b.floors.flatMap((f) => f.units))} · ${b.occupancy.vacant} vacant</span>
                  <span style="display:block;margin-top:8px">${meter(b.occupancy.rate, { label: `${b.name} occupancy` })}</span>
                </span>
                <span class="list-row__end num">${percent(b.occupancy.rate, 0)}</span>
              </button>`)}
            ${p.directUnits.length ? html`
              <button class="list-row" type="button" data-tab-link="structure">
                <span class="building__icon">${icon('door', 18)}</span>
                <span class="list-row__body">
                  <span class="list-row__title" style="display:block">${isEstate(p) ? (p.buildings.length ? 'Other houses' : 'All houses') : 'Directly under the property'}</span>
                  <span class="list-row__sub" style="display:block">${isEstate(p) ? spaceCount(p, p.directUnits) : `${pluralize(p.directUnits.length, 'room or unit', 'rooms or units')} without a building`}</span>
                </span>
              </button>` : ''}
          </div>` : emptyState({ iconName: 'layers', title: isEstate(p) ? 'No houses yet' : 'No structure yet', text: isEstate(p) ? 'Add the house numbers you manage.' : 'Add a building with floors, or add rooms directly under the property.', action: html`<button class="btn btn--secondary btn--sm" type="button" data-tab-link="structure">Set up structure</button>` })}
      </article>

      <article class="card">
        ${cardHead('Open maintenance', p.archived || !canLogIssues() ? '' : html`<button class="btn btn--ghost btn--sm" type="button" data-action="log-maintenance">${icon('plus', 14)} Log issue</button>`)}
        ${open.length ? html`<div class="list">${open.slice(0, 4).map(maintenanceRow)}</div>`
          : emptyState({ iconName: 'checkCircle', title: 'Nothing outstanding', text: 'No open maintenance requests for this property.' })}
      </article>

      <article class="card">
        ${cardHead('Recent activity', html`<button class="btn btn--ghost btn--sm" type="button" data-tab-link="activity">Full history ${icon('arrowRight', 14)}</button>`)}
        ${p.activity.length ? html`<div class="list">${p.activity.slice(0, 5).map(activityItem)}</div>` : emptyState({ iconName: 'clock', title: 'No activity yet' })}
      </article>
    </div>`;
}

function detailsTab(p) {
  const kv = (rows) => html`<dl class="kv">${rows.filter(Boolean).map(([k, v]) => html`<dt>${k}</dt><dd>${v === null || v === undefined || v === '' ? html`<span class="subtle">Not recorded</span>` : v}</dd>`)}</dl>`;
  const edit = p.archived ? '' : html`<button class="btn btn--ghost btn--sm" type="button" data-action="edit-property">${icon('edit', 14)} Edit</button>`;
  return html`
    <div class="grid grid--2" style="align-items:start">
      <article class="card">
        ${cardHead('Property', edit)}
        ${kv([
          ['Name', p.name],
          ['Code', html`<span class="num">${p.code}</span>`],
          ['Type', `${p.typeLabel} · ${p.category}`],
          ['Description', p.description ? html`<div class="prose-stack">${paragraphs(p.description, '')}</div>` : ''],
          ['Added', date(p.createdAt)],
          p.updatedAt && p.updatedAt !== p.createdAt ? ['Last updated', date(p.updatedAt)] : null,
        ])}
      </article>
      <article class="card">
        ${cardHead('Location', edit)}
        ${kv([
          ['Street address', p.address],
          ['Area', p.area],
          ['City / town', p.city],
          ['Region', `${p.region} Region`],
          ['Digital address', p.gps ? html`<span class="num">${p.gps}</span>` : ''],
        ])}
      </article>
      <article class="card">
        ${cardHead('Specifications', edit)}
        ${kv([
          ['Year built', p.yearBuilt ? html`<span class="num">${p.yearBuilt}</span>` : ''],
          ['Land size', p.landSizeAcres ? html`<span class="num">${p.landSizeAcres} acres</span>` : ''],
          ['Parking spaces', p.parkingSpaces ?? ''],
          ['Structure', isSingleHouse(p) ? 'One house' : isEstate(p) ? `${p.stats.buildings ? `${pluralize(p.stats.buildings, 'phase or street', 'phases or streets')} · ` : ''}${spaceCount(p, p.units)}` : `${pluralize(p.stats.buildings, 'building')} · ${pluralize(p.stats.floors, 'floor')} · ${pluralize(p.stats.units, 'unit')}`],
          ['Amenities', p.amenities.length ? html`<span class="row gap-2" style="flex-wrap:wrap">${p.amenities.map((a) => badge(a, 'accent'))}</span>` : ''],
        ])}
      </article>
      <article class="card">
        ${cardHead('Ownership & management', edit)}
        ${kv([
          ['Ownership', p.ownershipLabel],
          ['Owner', p.owner],
          ['Owner phone', p.ownerPhone ? html`<span class="num">${p.ownerPhone}</span>` : ''],
          ['Owner email', p.ownerEmail],
          ['Security deposit', p.depositPercent != null ? `${p.depositPercent}% of the lease’s rent` : 'Set per lease'],
          p.ownershipType !== 'company' ? ['Management fee', p.managementFeePct !== null ? `${p.managementFeePct}% of rent collected` : ''] : null,
          ['Property manager', p.manager],
        ])}
      </article>
      <article class="card card--danger-zone">
        ${cardHead(p.archived ? 'Archived' : 'Archive')}
        <p class="muted" style="margin-bottom:16px">${p.archived
          ? `Archived on ${date(p.archivedAt)}. It is hidden from the portfolio, dashboards and search. Restore it to manage it again.`
          : 'Archiving hides the property from the portfolio, dashboards and search. Nothing is deleted and you can restore it later. Properties with let units cannot be archived.'} Deleting removes it and everything in it for good.</p>
        <div class="row gap-2" style="flex-wrap:wrap">
          ${p.archived
            ? html`<button class="btn btn--primary btn--sm" type="button" data-action="restore-property">${icon('restore', 15)} Restore property</button>`
            : html`<button class="btn btn--danger btn--sm" type="button" data-action="archive-property">${icon('archive', 15)} Archive property</button>`}
          <button class="btn btn--ghost btn--sm text-danger" type="button" data-action="delete-property">${icon('trash', 15)} Delete permanently</button>
        </div>
      </article>
    </div>`;
}

/* ---------------------------------------------------------------------- */
/* Structure                                                               */
/* ---------------------------------------------------------------------- */

/** Hostels: rooms are colour coded by who they are for (pink girls, blue boys, grey mixed). */
const genderTag = (u) => (u?.roomGender ? html`<span class="unit-tile__gender">${repo.catalog.HOSTEL_GENDERS[u.roomGender].label}</span>` : '');
const genderClass = (u) => (u?.roomGender ? ` unit-tile--g-${u.roomGender}` : '');

function unitTile(p, u) {
  return html`
    <a class="unit-tile unit-tile--${u.status}${genderClass(u)}" href="${unitHref(p, u)}" aria-label="${unitName(u.label)}, ${u.typeLabel}, ${UNIT_STATUS[u.status].label}${u.roomGenderLabel ? `, ${u.roomGenderLabel}` : ''}${u.tenantName ? `, ${u.tenantName}` : ''}">
      ${genderTag(u)}
      <span class="unit-tile__label">${u.label}</span>
      <span class="unit-tile__meta">${u.tenantName || UNIT_STATUS[u.status].label}</span>
      <span class="unit-tile__meta num">${money(u.rent, { whole: true })}${u.room ? ' / bed' : u.rentFrequency !== 'monthly' ? ` / ${u.rentPer}` : ''}</span>
    </a>`;
}

/**
 * Tiles for a list of units: a room let by the bed is one tile, its beds
 * small links inside it (each bed keeps its own tenant and lease).
 */
function unitTiles(p, units, gender = 'all') {
  // Hostels: show only rooms for girls, boys or mixed when filtered.
  if (gender !== 'all') units = units.filter((u) => u.roomGender === gender);
  const out = [];
  const rooms = new Map();
  for (const u of units) {
    if (!u.room) { out.push(u); continue; }
    if (!rooms.has(u.room)) { rooms.set(u.room, []); out.push({ roomOf: u.room }); }
    rooms.get(u.room).push(u);
  }
  return out.map((x) => (x.roomOf ? roomTile(p, x.roomOf, rooms.get(x.roomOf)) : unitTile(p, x)));
}

function roomTile(p, room, beds) {
  beds.sort((a, b) => String(a.bed).localeCompare(String(b.bed)));
  const let_ = beds.filter((b) => b.status === 'occupied').length;
  const vacant = beds.filter((b) => b.status === 'vacant').length;
  const status = let_ === beds.length ? 'occupied'
    : beds.every((b) => b.status === 'maintenance') ? 'maintenance'
      : let_ ? 'partial' : 'vacant';
  // A let bed brings in its lease's rent; a free bed its asking rent.
  const bedRent = (b) => (b.status === 'occupied' && b.leaseRent != null ? b.leaseRent : Number(b.rent) || 0);
  const total = beds.reduce((sum, b) => sum + bedRent(b), 0);
  const earned = beds.filter((b) => b.status === 'occupied').reduce((sum, b) => sum + bedRent(b), 0);
  return html`
    <a class="unit-tile unit-tile--room unit-tile--${status}${genderClass(beds[0])}" href="#/properties/${p.id}/rooms/${encodeURIComponent(room)}" aria-label="Room ${room}${beds[0].roomGenderLabel ? `, ${beds[0].roomGenderLabel}` : ''}: ${beds.length} beds, ${let_} let. Open the room">
      ${genderTag(beds[0])}
      <span class="unit-tile__label">${room}</span>
      <span class="unit-tile__meta">${beds.length} beds · ${status === 'maintenance' ? 'under repair' : `${let_} let${vacant ? `, ${vacant} vacant` : ''}`}</span>
      <span class="unit-tile__meta num">${money(earned, { whole: true })} / ${money(total, { whole: true })}</span>
      <span class="unit-tile__beds">
        ${beds.map((b) => html`<span class="bed-chip bed-chip--${b.status}" title="Bed ${b.bed}: ${b.tenantName || UNIT_STATUS[b.status].label}" aria-hidden="true">${b.bed}</span>`)}
      </span>
    </a>`;
}

/** Hostels: rooms (a room let by the bed counts once) for each gender, and all. */
function roomGenderCounts(units) {
  const rooms = new Map();
  for (const u of units) if (!rooms.has(u.room || u.label)) rooms.set(u.room || u.label, u.roomGender);
  const counts = { all: rooms.size, female: 0, male: 0, mixed: 0 };
  for (const g of rooms.values()) if (g in counts) counts[g] += 1;
  return counts;
}

/** "4 units" or, with rooms let by the bed, "1 room · 4 beds" */
function unitCount(units) {
  const beds = units.filter((u) => u.room);
  if (!beds.length) return pluralize(units.length, 'unit');
  const rooms = new Set(beds.map((u) => u.room)).size + (units.length - beds.length);
  return `${pluralize(rooms, 'room')} · ${pluralize(beds.length, 'bed')}`;
}

/** "12 houses" in an estate, otherwise units, rooms and beds. */
const spaceCount = (p, units) => (isEstate(p) && units.every((u) => !u.room && u.type === 'house') ? pluralize(units.length, 'house') : unitCount(units));

// attrs: data attributes built here from record ids (never user text), so not escaped.
const addTile = (attrs, label, text = 'Add unit') => html`
  <button class="unit-tile unit-tile--add" type="button" ${raw(attrs)} aria-label="${label}">
    ${icon('plus', 16)}<span class="unit-tile__meta">${text}</span>
  </button>`;

function archivedSection(p) {
  const { buildings, floors, units } = p.archivedStructure;
  const total = buildings.length + floors.length + units.length;
  return html`
    <article class="card card--archive" id="archived-structure">
      ${cardHead(`Archived (${total})`, html`<span class="meta">Restore to bring records back with everything archived alongside them.</span>`)}
      ${total ? html`
        <div class="list">
          ${buildings.map((b) => html`
            <div class="list-row">
              <span class="list-row__icon">${icon('building', 16)}</span>
              <span class="list-row__body"><span class="list-row__title" style="display:block">${b.name}</span><span class="list-row__sub" style="display:block">Building · archived ${timeAgo(b.archivedAt)}${b.contents ? ` · with ${pluralize(b.contents, 'floor')}` : ''}</span></span>
              <button class="btn btn--secondary btn--sm" type="button" data-restore="building" data-id="${b.id}" data-name="${b.name}">${icon('restore', 14)} Restore</button>
              <button class="icon-btn icon-btn--sm" type="button" data-delete-kind="building" data-id="${b.id}" data-name="${b.name}" aria-label="Delete ${b.name} permanently">${icon('trash', 15)}</button>
            </div>`)}
          ${floors.map((f) => html`
            <div class="list-row">
              <span class="list-row__icon">${icon('stairs', 16)}</span>
              <span class="list-row__body"><span class="list-row__title" style="display:block">${f.name}</span><span class="list-row__sub" style="display:block">Floor of ${f.buildingName} · archived ${timeAgo(f.archivedAt)}</span></span>
              <button class="btn btn--secondary btn--sm" type="button" data-restore="floor" data-id="${f.id}" data-name="${f.name}">${icon('restore', 14)} Restore</button>
              <button class="icon-btn icon-btn--sm" type="button" data-delete-kind="floor" data-id="${f.id}" data-name="${f.name}" aria-label="Delete ${f.name} permanently">${icon('trash', 15)}</button>
            </div>`)}
          ${units.map((u) => html`
            <div class="list-row">
              <span class="list-row__icon">${icon('door', 16)}</span>
              <span class="list-row__body"><a class="list-row__title" style="display:block" href="${unitHref(p, u)}">${unitName(u.label)}</a><span class="list-row__sub" style="display:block">${u.typeLabel} · ${u.placement} · archived ${timeAgo(u.archivedAt)}</span></span>
              <button class="btn btn--secondary btn--sm" type="button" data-restore="unit" data-id="${u.id}" data-name="${unitName(u.label)}">${icon('restore', 14)} Restore</button>
              <button class="icon-btn icon-btn--sm" type="button" data-delete-kind="unit" data-id="${u.id}" data-name="${unitName(u.label)}" aria-label="Delete ${unitName(u.label)} permanently">${icon('trash', 15)}</button>
            </div>`)}
        </div>` : emptyState({ iconName: 'archive', title: 'Nothing archived', text: 'Archived buildings, floors and units appear here.' })}
    </article>`;
}

/** A standalone house let to one tenant: the house itself. Adding a part brings back the full structure. */
function houseCard(p, editable) {
  const u = p.units[0];
  const facts = [
    ['Status', UNIT_STATUS[u.status].label], ['Tenant', u.tenantName || '—'],
    ['Rent', u.rent ? `${money(u.rent, { whole: true })} / ${u.rentPer || 'month'}` : 'On request'],
    ['Bedrooms', u.bedrooms ?? '—'], ['Bathrooms', u.bathrooms ?? '—'],
  ];
  return html`
    <article class="card" id="whole-house">
      <div class="building__head">
        <div class="building__title">
          <span class="building__icon">${icon('home', 19)}</span>
          <div><h3 class="h3">${p.name}</h3><p class="meta">${[p.address, p.area].filter(Boolean).join(', ')}</p></div>
        </div>
        <a class="btn btn--primary btn--sm" href="${unitHref(p, u)}">Open the house ${icon('arrowRight', 14)}</a>
      </div>
      <dl class="figure-row">${facts.map(([k, v]) => html`<div class="figure-row__item"><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>
      ${editable ? html`<div class="house-parts"><span class="meta">${isWhole(u.label) ? 'Let as one home.' : `Recorded as ${unitName(u.label)}. Rename it “Whole house” to leave the unit number off leases and invoices.`} Let part of it separately, such as a boys’ quarters?</span><button class="btn btn--ghost btn--sm" type="button" data-action="add-unit">${icon('plus', 14)} Add a part</button></div>` : ''}
      ${editable && repo.canMoveHouse() ? html`<div class="house-parts"><span class="meta">Is this house in an estate where you manage others?</span><button class="btn btn--ghost btn--sm" type="button" data-action="move-house">${icon('home', 14)} Move into an estate</button></div>` : ''}
    </article>`;
}

function structureTab(p, { showArchived, gender = 'all' }) {
  const hostel = Boolean(repo.catalog.PROPERTY_TYPES[p.type]?.byBed);
  const archivedTotal = p.archivedStructure.buildings.length + p.archivedStructure.floors.length + p.archivedStructure.units.length;
  const editable = !p.archived && canEditProperty();
  if (isSingleHouse(p) && !showArchived && !archivedTotal) return houseCard(p, editable);
  const estate = isEstate(p);
  const toolbar = html`
    <div class="toolbar structure-toolbar">
      <div class="legend" aria-label="Unit status legend">
        ${Object.entries(UNIT_STATUS).map(([k, v]) => html`<span class="legend__item"><span class="legend__swatch" style="--swatch:var(--unit-${k})"></span>${v.label}</span>`)}
      </div>

      <div class="row gap-2 ml-auto" style="flex-wrap:wrap">
        ${archivedTotal || showArchived ? html`<button class="btn btn--ghost btn--sm" type="button" data-action="toggle-archived" aria-pressed="${showArchived}">${icon('archive', 14)} ${showArchived ? 'Hide' : 'Show'} archived${archivedTotal ? html` <span class="tab__count">${archivedTotal}</span>` : ''}</button>` : ''}
        ${editable && estate ? html`
          <button class="btn btn--secondary btn--sm" type="button" data-action="add-phase">${icon('plus', 14)} Add phase or street</button>
          <button class="btn btn--primary btn--sm" type="button" data-action="add-houses">${icon('home', 14)} Add houses</button>` : editable ? html`
          <button class="btn btn--secondary btn--sm" type="button" data-action="add-building">${icon('building', 14)} Add building</button>
          <button class="btn btn--secondary btn--sm" type="button" data-action="add-floor">${icon('stairs', 14)} Add floor</button>
          <button class="btn btn--primary btn--sm" type="button" data-action="add-unit">${icon('plus', 14)} Add room / unit</button>` : ''}
      </div>
    </div>
    ${hostel ? html`
      <div class="toolbar structure-toolbar">
        <div class="gender-row"><span class="gender-row__label">Show</span>${genderFilter(gender, roomGenderCounts(p.units))}</div>
        <div class="gender-row ml-auto"><span class="gender-row__label">Hostel for</span>${genderSwitch({ value: p.gender || 'mixed', label: 'Hostel for', disabled: p.archived || !repo.can('gender', 'manage') })}</div>
      </div>` : ''}`;

  if (!p.buildings.length && !p.directUnits.length) {
    return html`
      ${toolbar}
      <div class="card">${estate ? emptyState({
        iconName: 'home', title: 'No houses yet', text: 'Add the house numbers you manage, such as 1-40 or 12, 14, 24B. Group them by phase or street if the estate has them.',
        action: editable ? html`<button class="btn btn--primary" type="button" data-action="add-houses">${icon('home', 15)} Add houses</button>` : '',
      }) : emptyState({
        iconName: 'layers',
        title: 'This property has no buildings or rooms yet',
        text: 'Organise it as buildings with floors, or keep it simple with rooms directly under the property, as for a house let room by room.',
        action: editable ? html`<div class="row gap-2" style="justify-content:center;flex-wrap:wrap"><button class="btn btn--secondary" type="button" data-action="add-building">${icon('building', 15)} Add a building</button><button class="btn btn--primary" type="button" data-action="add-unit">${icon('door', 15)} Add a room directly</button></div>` : '',
      })}</div>
      ${showArchived ? archivedSection(p) : ''}`;
  }

  if (estate) {
    const group = (id, name, units, menu, attrs) => html`
      <article class="card" ${raw(id ? `id="building-${id}"` : 'id="direct-units"')}>
        <div class="building__head">
          <div class="building__title">
            <span class="building__icon">${icon('home', 19)}</span>
            <div><h3 class="h3">${name}</h3><p class="meta">${spaceCount(p, units)} · ${units.filter((u) => u.status === 'occupied').length} occupied · ${units.filter((u) => u.status === 'vacant').length} vacant</p></div>
          </div>
          ${menu}
        </div>
        <div class="unit-tiles" data-swipe="units" data-swipe-label="${name}">
          ${unitTiles(p, units)}
          ${editable ? addTile(attrs, `Add houses to ${name}`, 'Add') : ''}
        </div>
      </article>`;
    return html`
      ${toolbar}
      <div class="structure">
        ${p.buildings.map((b) => group(b.id, b.name, b.floors.flatMap((f) => f.units), editable ? menuButton('data-building-menu', b.id, `Actions for ${b.name}`) : '', `data-add-houses="${b.id}"`))}
        ${p.directUnits.length ? group('', p.buildings.length ? 'Other houses' : 'Houses', p.directUnits, '', 'data-add-houses=""') : ''}
      </div>
      ${showArchived ? archivedSection(p) : ''}`;
  }

  return html`
    ${toolbar}
    <div class="structure">
      ${p.buildings.map((b) => html`
        <article class="card" id="building-${b.id}">
          <div class="building__head">
            <div class="building__title">
              <span class="building__icon">${icon('building', 19)}</span>
              <div>
                <h3 class="h3">${b.name} <span class="building__code">${b.code}</span></h3>
                <p class="meta">${pluralize(b.floors.length, 'floor')} · ${unitCount(b.floors.flatMap((f) => f.units))} · ${b.occupancy.occupied} occupied · ${b.occupancy.vacant} vacant${b.occupancy.maintenance ? ` · ${b.occupancy.maintenance} in works` : ''}</p>
                ${b.description ? html`<p class="meta" style="margin-top:4px">${b.description}</p>` : ''}
              </div>
            </div>
            <div class="row gap-3 building__tools">
              ${b.occupancy.total ? html`<div class="row gap-3" style="min-width:160px"><div class="grow">${meter(b.occupancy.rate, { label: `${b.name} occupancy` })}</div><span class="num">${percent(b.occupancy.rate, 0)}</span></div>` : ''}
              ${editable ? menuButton('data-building-menu', b.id, `Actions for ${b.name}`) : ''}
            </div>
          </div>
          ${b.floors.length ? b.floors.map((f) => html`
            <div class="floor">
              <div class="floor__label">
                <span class="floor__name">${f.name}</span>
                <small>Level ${f.level} · ${unitCount(f.units)}</small>
                ${editable ? html`<span class="floor__menu">${menuButton('data-floor-menu', f.id, `Actions for ${b.name}, ${f.name}`)}</span>` : ''}
              </div>
              <div class="unit-tiles" data-swipe="units" data-swipe-label="${b.name}, ${f.name}">
                ${unitTiles(p, f.units, gender)}
                ${editable ? addTile(`data-add-unit-floor="${f.id}" data-building="${b.id}"`, `Add a unit to ${b.name}, ${f.name}`, repo.catalog.PROPERTY_TYPES[p.type]?.byBed ? 'Add room' : 'Add unit') : ''}
              </div>
            </div>`)
          : html`<div class="floor floor--empty"><p class="meta">No floors yet.</p>${editable ? html`<button class="btn btn--secondary btn--sm" type="button" data-add-floor-building="${b.id}">${icon('plus', 14)} Add a floor</button>` : ''}</div>`}
        </article>`)}

      ${p.directUnits.length || !p.buildings.length ? html`
        <article class="card" id="direct-units">
          <div class="building__head">
            <div class="building__title">
              <span class="building__icon">${icon('door', 19)}</span>
              <div>
                <h3 class="h3">Directly under the property</h3>
                <p class="meta">${pluralize(p.directUnits.length, 'room or unit', 'rooms or units')} not in a building</p>
              </div>
            </div>
          </div>
          <div class="unit-tiles" data-swipe="units" data-swipe-label="Rooms and units">
            ${unitTiles(p, p.directUnits, gender)}
            ${editable ? addTile('data-add-unit-direct', 'Add a room directly under the property') : ''}
          </div>
        </article>` : ''}
    </div>
    ${showArchived ? archivedSection(p) : ''}`;
}

/* ---------------------------------------------------------------------- */
/* Variants                                                                */
/* ---------------------------------------------------------------------- */

const priceRangeText = (r) => `${money(r.min, { whole: true })}${r.max > r.min ? ` – ${money(r.max, { whole: true })}` : ''} ${repo.catalog.perPeriod(r.per)}`;

const variantSpecs = (v) => [
  v.bedSpaces > 1 ? `${v.bedSpaces} beds per room` : v.bedrooms === 0 ? 'Studio' : v.bedrooms ? `${v.bedrooms} bed` : '',
  v.bathrooms != null ? `${v.bathrooms} bath` : '',
  v.sizeSqm ? `${v.sizeSqm} m²` : '',
].filter(Boolean).join(' · ');

function variantCard(p, v) {
  const editable = !p.archived && canEditProperty();
  const rate = v.units ? v.occupied / v.units : 0;
  return html`
    <article class="card variant-card">
      <div class="variant-card__media">
        ${v.images[0] ? html`<img src="${v.images[0]}" alt="" loading="lazy" width="480" height="300">` : html`<span class="variant-card__placeholder">${icon('image', 22)}</span>`}
        <span class="glass-tag variant-card__type">${v.typeLabel}</span>
      </div>
      <div class="variant-card__body">
        <div class="variant-card__head">
          <div class="grow" style="min-width:0">
            <h3 class="h3 truncate">${v.name}</h3>
            <p class="meta">${variantSpecs(v) || 'Specification not recorded'}${v.furnishingLabel ? ` · ${v.furnishingLabel}` : ''}</p>
          </div>
          ${editable ? menuButton('data-variant-menu', v.id, `Actions for ${v.name}`) : ''}
        </div>
        <p class="variant-card__price ${v.priced ? 'num' : 'subtle'}">${variantPrice(v)}</p>
        ${v.priced && v.bedSpaces > 1 ? html`<p class="meta num">per bed · ${money(v.rent * v.bedSpaces, { whole: true })}${v.rentMax ? ` – ${money(v.rentMax * v.bedSpaces, { whole: true })}` : ''} a room (${v.bedSpaces} beds)</p>` : ''}
        <div class="variant-card__units">
          ${v.units ? html`
            <div class="row gap-3"><div class="grow">${meter(rate, { label: `${v.name} occupancy` })}</div><span class="num meta">${v.occupied}/${v.units} ${v.bedSpaces > 1 ? 'beds ' : ''}let</span></div>
            <button class="link-btn meta" type="button" data-variant-filter="${v.name}">${v.bedSpaces > 1 ? `${pluralize(Math.round(v.units / v.bedSpaces), 'room')} · ${pluralize(v.units, 'bed')}` : pluralize(v.units, 'unit')} · ${v.vacant} vacant</button>`
          : html`<p class="meta">No units yet.</p>`}
        </div>
        ${v.amenities.length ? html`<div class="chip-row">${v.amenities.slice(0, 4).map((a) => html`<span class="chip">${a}</span>`)}${v.amenities.length > 4 ? html`<span class="chip chip--more">+${v.amenities.length - 4}</span>` : ''}</div>` : ''}
        ${editable ? html`<button class="btn btn--secondary btn--sm variant-card__add" type="button" data-variant-units="${v.id}">${icon('plus', 14)} ${v.bedSpaces > 1 ? 'Add rooms' : 'Create units'}</button>` : ''}
      </div>
    </article>`;
}

function variantsTab(p) {
  const editable = !p.archived && canEditProperty();
  const linked = p.units.filter((u) => u.variantId).length;
  return html`
    <div class="toolbar">
      <p class="meta" style="max-width:60ch">Variants are the kinds of unit this property offers, with their specification and price. Units created from a variant copy its details${p.units.length ? `: ${linked} of ${pluralize(p.units.length, 'unit')} are linked to one` : ''}.</p>
      ${editable ? html`<button class="btn btn--primary btn--sm ml-auto" type="button" data-action="add-variant">${icon('plus', 14)} Add variant</button>` : ''}
    </div>
    ${p.variants.length ? html`
      <div class="variant-grid" data-swipe data-swipe-label="Variants">
        ${p.variants.map((v) => variantCard(p, v))}
        ${editable ? html`<button class="variant-card variant-card--add" type="button" data-action="add-variant">${icon('plus', 20)}<span>Add a variant</span><small class="meta">e.g. Studio, 2-bedroom, Penthouse</small></button>` : ''}
      </div>`
    : html`<div class="card">${emptyState({
      iconName: 'layers',
      title: 'No variants yet',
      text: 'Describe the kinds of unit this property offers, such as “Studio” or “3-bedroom apartment”, with their price. Then create units from them in one step.',
      action: editable ? html`<button class="btn btn--primary" type="button" data-action="add-variant">${icon('plus', 15)} Add a variant</button>` : '',
    })}</div>`}
    ${p.archivedVariants.length ? html`
      <article class="card card--archive" style="margin-top:var(--space-4)">
        ${cardHead(`Archived variants (${p.archivedVariants.length})`)}
        <div class="list">
          ${p.archivedVariants.map((v) => html`
            <div class="list-row">
              <span class="list-row__icon">${icon('layers', 16)}</span>
              <span class="list-row__body"><span class="list-row__title" style="display:block">${v.name}</span><span class="list-row__sub" style="display:block">${variantPrice(v)} · archived ${timeAgo(v.archivedAt)}${v.units ? ` · ${pluralize(v.units, 'unit')} still linked` : ''}</span></span>
              ${editable ? html`<button class="btn btn--secondary btn--sm" type="button" data-restore="variant" data-id="${v.id}" data-name="${v.name}">${icon('restore', 14)} Restore</button>` : ''}
            </div>`)}
        </div>
      </article>` : ''}`;
}

/* ---------------------------------------------------------------------- */
/* Units table                                                             */
/* ---------------------------------------------------------------------- */

function unitsTable(p, filter, q, gender = 'all') {
  const needle = q.trim().toLowerCase();
  const hostel = Boolean(repo.catalog.PROPERTY_TYPES[p.type]?.byBed);
  const rows = p.units
    .filter((u) => filter === 'all' || u.status === filter)
    .filter((u) => gender === 'all' || u.roomGender === gender)
    .filter((u) => !needle || `${u.label} ${u.typeLabel} ${u.variantName || ''} ${u.placement} ${u.tenantName || ''}`.toLowerCase().includes(needle));
  return html`
    <div class="toolbar">
      <label class="input-icon" style="flex:1 1 220px;max-width:300px">
        ${icon('search', 16)}<span class="sr-only">Search rooms and units</span>
        <input class="input" type="search" placeholder="Unit, category, tenant" value="${q}" data-unit-search>
      </label>
      <div class="segmented" role="group" aria-label="Filter units">
        ${UNIT_FILTERS.map((f) => {
          const count = f.id === 'all' ? p.units.length : p.units.filter((u) => u.status === f.id).length;
          return html`<button class="segmented__option" type="button" data-unit-filter="${f.id}" aria-pressed="${f.id === filter}">${f.label} <span class="tab__count">${count}</span></button>`;
        })}
      </div>
      ${hostel ? genderFilter(gender, roomGenderCounts(p.units)) : ''}
      ${p.archived || !canEditProperty() ? '' : html`<span class="row gap-2 ml-auto">${canImport() ? html`<button class="btn btn--secondary btn--sm" type="button" data-action="import-excel">${icon('upload', 14)} Import from Excel</button>` : ''}<button class="btn btn--primary btn--sm" type="button" data-action="add-unit">${icon('plus', 14)} Add room / unit</button></span>`}
    </div>
    <div class="card card--flush">
      ${rows.length ? html`
        <div class="table-wrap" style="margin:0">
          <table class="table">
            <thead><tr><th scope="col">Unit</th><th scope="col">Placement</th><th scope="col">Category</th><th scope="col" class="is-num">Size</th><th scope="col" class="is-num">Rent</th><th scope="col">Status</th><th scope="col">Tenant</th><th scope="col"><span class="sr-only">Actions</span></th></tr></thead>
            <tbody>
              ${rows.map((u) => html`
                <tr data-href="${unitHref(p, u)}">
                  <td>
                    <div class="row gap-3">
                      ${u.images[0] ? html`<img class="table__thumb" src="${u.images[0]}" alt="" loading="lazy" width="56" height="40">` : html`<span class="table__thumb table__thumb--empty">${icon('door', 16)}</span>`}
                      <a class="table__primary" href="${unitHref(p, u)}">${u.label}</a>
                    </div>
                  </td>
                  <td>${u.placement}${u.roomGender ? html`<span class="table__sub"><span class="gender-dot" style="--g:${repo.catalog.HOSTEL_GENDERS[u.roomGender].color};display:inline-block;margin-right:5px"></span>${u.roomGenderLabel}</span>` : ''}</td>
                  <td>${u.variantName || u.typeLabel}${unitSpec(u) ? html`<span class="table__sub">${u.variantName ? `${u.typeLabel} · ` : ''}${unitSpec(u)}</span>` : ''}</td>
                  <td class="is-num">${u.sizeSqm ? `${u.sizeSqm} m²` : '—'}</td>
                  <td class="is-num">${money(u.rent, { whole: true })}<span class="table__sub">${u.frequencyLabel.toLowerCase()}</span></td>
                  <td>${statusBadge(UNIT_STATUS, u.status)}</td>
                  <td>${u.tenantName || html`<span class="subtle">—</span>`}</td>
                  <td class="is-actions">${p.archived ? '' : menuButton('data-unit-menu', u.id, `Actions for unit ${u.label}`)}</td>
                </tr>`)}
            </tbody>
          </table>
        </div>` : p.units.length
          ? emptyState({ iconName: 'search', title: 'No units in this view', text: 'Try another filter or search.' })
          : emptyState({ iconName: 'door', title: 'No rooms or units yet', text: 'Add rooms directly, or set up buildings and floors in Structure.', action: p.archived || !canEditProperty() ? '' : html`<button class="btn btn--primary btn--sm" type="button" data-action="add-unit">${icon('plus', 14)} Add room / unit</button>` })}
    </div>`;
}

/* ---------------------------------------------------------------------- */
/* Documents & activity                                                    */
/* ---------------------------------------------------------------------- */

function documentsTab(p) {
  return html`
    <article class="card">
      ${cardHead('Documents', p.archived || !canEditProperty() ? '' : html`<button class="btn btn--secondary btn--sm" type="button" data-action="add-document">${icon('plus', 14)} Record document</button>`)}
      <div class="notice" style="margin-bottom:16px">${icon('info', 16)}<span>File storage arrives with Supabase Storage in a later phase. For now FIE records each document’s details; sample documents have no file behind them.</span></div>
      ${p.documents.length ? html`
        <div class="list">
          ${p.documents.map((d) => html`
            <div class="list-row">
              <span class="doc-icon">${icon('file', 17)}</span>
              <span class="list-row__body">
                <span class="list-row__title" style="display:block">${d.name}</span>
                <span class="list-row__sub" style="display:block">${d.category} · ${d.fileType} · ${number(d.sizeKb)} KB · ${d.recordOnly ? 'Recorded' : 'Uploaded'} ${date(d.uploadedAt)} by ${d.uploadedBy}</span>
              </span>
              ${d.recordOnly ? badge('Details only', '') : ''}
              <button class="icon-btn icon-btn--bare icon-btn--sm" type="button" data-action="download" aria-label="Download ${d.name}">${icon('download', 16)}</button>
              ${p.archived ? '' : html`<button class="icon-btn icon-btn--bare icon-btn--sm" type="button" data-remove-doc="${d.id}" data-name="${d.name}" aria-label="Remove ${d.name}">${icon('trash', 16)}</button>`}
            </div>`)}
        </div>` : emptyState({ iconName: 'file', title: 'No documents yet', text: 'Record title deeds, permits, insurance and plans for this property.' })}
    </article>`;
}

function activityTab(p, filter) {
  const types = ACTIVITY_FILTERS.find((f) => f.id === filter)?.types;
  const items = p.activity.filter((a) => !types || types.includes(a.type));
  return html`
    <div class="toolbar">
      <div class="segmented" role="group" aria-label="Filter activity">
        ${ACTIVITY_FILTERS.map((f) => html`<button class="segmented__option" type="button" data-activity-filter="${f.id}" aria-pressed="${f.id === filter}">${f.label}</button>`)}
      </div>
    </div>
    <article class="card">
      ${cardHead('Activity history', html`<span class="meta">${pluralize(items.length, 'event')}</span>`)}
      ${items.length ? html`<div class="list">${items.slice(0, 60).map(activityItem)}</div>${items.length > 60 ? html`<p class="meta" style="margin-top:12px">Showing the latest 60 events.</p>` : ''}`
        : emptyState({ iconName: 'clock', title: 'Nothing here yet', text: 'Changes to this property, its rooms, rent and maintenance are recorded here.' })}
      <p class="meta" style="margin-top:16px">${repo.isCloud ? 'History of changes to this property, newest first. Every change is also kept in the company’s audit trail with who made it.' : 'History of changes made in this browser and the demonstration timeline. A full audit trail with user accounts arrives with Supabase.'}</p>
    </article>`;
}

/* ---- Tenants & leases (Phase 3) ---- */

const RELATION_LABEL = { current: 'Current', upcoming: 'Moving in', past: 'Former' };
const RELATION_TONE = { current: 'success', upcoming: 'info', past: 'plain' };

function tenantsTab(p) {
  const editable = !p.archived && canEditLeases();
  const newLeaseBtn = editable ? html`<button class="btn btn--primary btn--sm" type="button" data-new-lease>${icon('plus', 14)} New lease</button>` : '';
  if (!p.tenants.length) return html`<div class="card">${emptyState({ iconName: 'users', title: 'No tenants yet', text: 'Sign a lease for a vacant unit and the tenant appears here.', action: newLeaseBtn })}</div>`;
  const balanceOf = (tenantId) => p.charges.filter((c) => c.tenantId === tenantId && c.status !== 'paid').reduce((s, c) => s + c.balance, 0);
  const order = { current: 0, upcoming: 1, past: 2 };
  const rows = p.tenants.slice().sort((a, b) => order[a.relation] - order[b.relation] || String(a.unitLabel).localeCompare(String(b.unitLabel), undefined, { numeric: true }));
  const current = rows.filter((t) => t.relation === 'current').length;
  return html`
    <div class="card card--flush">
      <div class="card__head">
        <h3 class="card__title">${pluralize(current, 'current tenant')}<span class="subtle"> · ${rows.length - current} moving in or former</span></h3>
        ${newLeaseBtn}
      </div>
      <div class="table-wrap" style="margin:0">
        <table class="table">
          <thead><tr><th scope="col">Tenant</th><th scope="col">Unit</th><th scope="col">Tenancy</th><th scope="col">Phone</th><th scope="col">Dates</th>${repo.can('finance') ? html`<th scope="col" class="is-num">Balance</th>` : ''}</tr></thead>
          <tbody>
            ${rows.map((t) => {
              const bal = balanceOf(t.id);
              return html`
                <tr data-href="#/tenants/${t.id}" tabindex="0">
                  <td><div class="row gap-3">${avatar(t.name, { size: 'sm', square: t.type === 'company', tenant: t.id })}<div><a class="table__primary" href="#/tenants/${t.id}">${t.name}</a>${t.type === 'company' ? html`<span class="table__sub">Contact: ${t.contactName}</span>` : ''}</div></div></td>
                  <td><a href="#/properties/${p.id}/units/${t.unitId}">${t.unitLabel}</a></td>
                  <td>${badge(RELATION_LABEL[t.relation] || t.relation, RELATION_TONE[t.relation])}</td>
                  <td class="num">${t.phone}</td>
                  <td>${date(t.leaseStart)} – ${date(t.leaseEnd)}</td>
                  ${repo.can('finance') ? html`<td class="is-num ${bal ? 'text-danger' : ''}">${money(bal)}</td>` : ''}
                </tr>`;
            })}
          </tbody>
        </table>
      </div>
    </div>`;
}

function leasesTab(p) {
  const editable = !p.archived && canEditLeases();
  const newLeaseBtn = editable ? html`<button class="btn btn--primary btn--sm" type="button" data-new-lease>${icon('plus', 14)} New lease</button>` : '';
  if (!p.leases.length) return html`<div class="card">${emptyState({ iconName: 'lease', title: 'No leases yet', text: 'Leases signed for this property’s units appear here, and stay as history once they end.', action: newLeaseBtn })}</div>`;
  const live = p.leases.filter((l) => l.current || l.status === 'upcoming').sort((a, b) => (a.status === 'upcoming') - (b.status === 'upcoming') || a.daysLeft - b.daysLeft);
  const ended = p.leases.filter((l) => !(l.current || l.status === 'upcoming')).sort((a, b) => String(b.startDate).localeCompare(String(a.startDate)));
  return html`
    <div class="card card--flush">
      <div class="card__head">
        <h3 class="card__title">${pluralize(live.length, 'current or upcoming lease')}</h3>
        ${newLeaseBtn}
      </div>
      ${live.length ? html`
      <div class="table-wrap" style="margin:0">
        <table class="table">
          <thead><tr><th scope="col">Tenant</th><th scope="col">Unit</th><th scope="col">Start</th><th scope="col">End</th><th scope="col" class="is-num">Term</th><th scope="col" class="is-num">Rent / month</th><th scope="col" class="is-num">Deposit held</th><th scope="col">Status</th><th scope="col" class="is-actions"><span class="sr-only">Actions</span></th></tr></thead>
          <tbody>
            ${live.map((l) => html`
              <tr data-href="#/leases/${l.id}" tabindex="0">
                <td><a class="table__primary" href="#/leases/${l.id}">${l.tenantName}</a>${l.renewedFromId ? html`<span class="table__sub">Renewal</span>` : ''}</td>
                <td>${l.unitLabel}</td>
                <td>${date(l.startDate)}</td>
                <td>${date(l.lastDay)}<span class="table__sub">${l.status === 'upcoming' ? `starts in ${pluralize(l.daysToStart, 'day')}` : `${pluralize(l.daysLeft, 'day')} left`}</span></td>
                <td class="is-num">${termLabel(l, 'short')}</td>
                <td class="is-num">${money(l.monthlyRent, { whole: true })}</td>
                <td class="is-num">${money(l.deposit, { whole: true })}</td>
                <td>${statusBadge(LEASE_STATUS, l.status)}</td>
                <td class="is-actions">${editable ? html`<div class="row gap-1" style="justify-content:flex-end">
                  ${l.canRenew ? html`<button class="btn btn--ghost btn--sm" type="button" data-renew="${l.id}">Renew</button>` : ''}
                  ${l.canTerminate ? html`<button class="btn btn--ghost btn--sm" type="button" data-terminate="${l.id}">${l.status === 'upcoming' ? 'Cancel' : 'End'}</button>` : ''}
                </div>` : ''}</td>
              </tr>`)}
          </tbody>
        </table>
      </div>` : html`<div class="card__body">${emptyState({ iconName: 'lease', title: 'No current leases', text: 'Every lease here has ended — see the history below.' })}</div>`}
    </div>
    ${ended.length ? html`
    <div class="card card--flush" style="margin-top:var(--space-5)">
      <div class="card__head"><h3 class="card__title">Lease history</h3><span class="meta">${pluralize(ended.length, 'ended lease')}, kept for the record</span></div>
      ${leaseHistoryTable(ended, { showTenant: true, showUnit: false })}
    </div>` : ''}`;
}

function paymentsTab(p) {
  const open = p.charges.filter((c) => c.balance > 0);
  const received = p.payments.filter((x) => !x.reversed);
  return html`
    <div class="summary-row" data-swipe="tiles" data-swipe-label="Summary">
      <div class="card stat-tile"><div class="stat-tile__label">Rent roll / month</div><div class="stat-tile__value figure num">${money(p.stats.rentRoll, { whole: true })}</div></div>
      <div class="card stat-tile"><div class="stat-tile__label">Outstanding</div><div class="stat-tile__value figure num">${money(p.stats.outstanding, { whole: true })}</div><div class="stat-tile__note">${money(p.stats.overdue, { whole: true })} overdue</div></div>
      <div class="card stat-tile"><div class="stat-tile__label">Open charges</div><div class="stat-tile__value figure num">${open.length}</div></div>
      <div class="card stat-tile"><div class="stat-tile__label">Payments recorded</div><div class="stat-tile__value figure num">${received.length}</div><div class="stat-tile__note">${money(received.reduce((t, x) => t + x.amount, 0), { whole: true })} received</div></div>
    </div>
    <div class="grid grid--2" style="align-items:start">
      <article class="card card--flush">
        ${cardHead('Unpaid rent', html`<a class="btn btn--ghost btn--sm" href="#/arrears?property=${p.id}">Arrears</a>`)}
        ${open.length ? html`
          <div class="table-wrap" style="margin:0">
            <table class="table">
              <thead><tr><th scope="col">Tenant · unit</th><th scope="col">Charge</th><th scope="col" class="is-num">Balance</th><th scope="col">Status</th><th scope="col"><span class="sr-only">Action</span></th></tr></thead>
              <tbody>
                ${open.map((c) => html`
                  <tr>
                    <td><span class="table__primary">${c.tenantName}</span><span class="table__sub">${unitName(c.unitLabel)}</span></td>
                    <td><a href="#/charges/${c.id}">${c.description}</a><span class="table__sub">due ${dateShort(c.dueDate)}</span></td>
                    <td class="is-num">${money(c.balance)}</td>
                    <td>${statusBadge(CHARGE_STATUS, c.status)}</td>
                    <td><button class="btn btn--secondary btn--sm" type="button" data-record="${c.id}">Record</button></td>
                  </tr>`)}
              </tbody>
            </table>
          </div>` : emptyState({ iconName: 'checkCircle', title: 'All rent is paid up' })}
      </article>
      <article class="card">
        ${cardHead('Payment history', html`<a class="btn btn--ghost btn--sm" href="#/payments?property=${p.id}">All payments</a>`)}
        ${p.payments.length ? html`
          <div class="list">
            ${p.payments.slice(0, 10).map((pay) => html`
              <a class="list-row" href="#/payments/${pay.id}">
                ${avatar(pay.tenantName, { size: 'sm', tenant: pay.tenantId })}
                <span class="list-row__body">
                  <span class="list-row__title" style="display:block">${pay.tenantName}</span>
                  <span class="list-row__sub" style="display:block">${unitName(pay.unitLabel)} · ${pay.method} · ${pay.receiptNumber}${pay.reversed ? ' · reversed' : ''}</span>
                </span>
                <span class="list-row__end"><span class="${pay.reversed ? 'text-muted-strike' : 'text-success'}" style="display:block">+${money(pay.amount)}</span><span class="meta">${dateShort(pay.paidOn)}</span></span>
              </a>`)}
          </div>` : emptyState({ iconName: 'wallet', title: 'No payments recorded' })}
      </article>
    </div>`;
}

function maintenanceRow(m) {
  return html`
    <a class="list-row" href="${issueHref(m)}" style="align-items:flex-start;color:inherit">
      <span class="list-row__icon list-row__icon--${m.priority === 'urgent' || m.priority === 'high' ? 'danger' : 'warning'}">${icon('wrench', 16)}</span>
      <span class="list-row__body">
        <span class="list-row__title" style="display:block;white-space:normal">${m.title}</span>
        <span class="list-row__sub" style="display:block">${m.unitLabel ? `${unitName(m.unitLabel)}` : 'Common area'} · ${m.category} · reported ${timeAgo(m.reportedAt)}${m.vendor ? ` · ${m.vendor}` : ''}</span>
        <span class="row gap-2" style="margin-top:6px">${priorityTag(m.priority)} ${statusBadge(MAINTENANCE_STATUS, m.status)}</span>
      </span>
      ${m.costEstimate ? html`<span class="list-row__end"><span class="meta">Est.</span> ${money(m.actualCost ?? m.costEstimate, { whole: true })}</span>` : ''}
    </a>`;
}

function maintenanceTab(p, issue) {
  return html`
    ${issue ? issueCard(issue, { editable: !p.archived && canLogIssues() }) : ''}
    <article class="card">
      ${cardHead('Maintenance requests', canLogIssues() ? html`<button class="btn btn--secondary btn--sm" type="button" data-action="log-maintenance">${icon('plus', 14)} Log issue</button>` : '')}
      ${p.maintenance.length ? html`<div class="list">${p.maintenance.map(maintenanceRow)}</div>`
        : emptyState({ iconName: 'checkCircle', title: 'No maintenance history' })}
    </article>`;
}


/* ---------------------------------------------------------------------- */
/* Page                                                                    */
/* ---------------------------------------------------------------------- */

export default async function propertyDetailPage(ctx) {
  const { params, query, orgId, actions } = ctx;
  const issueRecord = query.issue ? await repo.getMaintenance(query.issue) : null;
  const issue = issueRecord?.propertyId === params.id ? issueRecord : null;
  const p = await repo.getProperty(params.id);

  if (!p || p.organisationId !== orgId) {
    return {
      title: 'Property not found',
      breadcrumbs: [{ label: 'Properties', href: '#/properties' }, { label: 'Not found' }],
      html: html`
        <div class="page-head"><div><p class="page-head__meta">Properties</p><h1 class="display">Property not found</h1></div></div>
        <div class="card">${emptyState({ iconName: 'building', title: 'This property is not in the current organisation', text: 'It may belong to another organisation, or the link may be out of date.', action: html`<a class="btn btn--primary" href="#/properties">Back to properties</a>` })}</div>`,
    };
  }

  // Older links (Phase 1 search) opened a unit dialog: send them to the unit workspace.
  if (query.unit) {
    setTimeout(() => ctx.navigate(`#/properties/${p.id}/units/${query.unit}`), 0);
  }

  const state = {
    tab: tabsFor().some((t) => t.id === query.tab) ? query.tab : 'overview',
    unitFilter: UNIT_FILTERS.some((f) => f.id === query.units) ? query.units : 'all',
    unitQuery: query.uq || '',
    activityFilter: ACTIVITY_FILTERS.some((f) => f.id === query.activity) ? query.activity : 'all',
    showArchived: query.archived === '1',
    gender: GENDER_FILTERS.includes(query.gender) ? query.gender : 'all',
  };
  const s = p.stats;
  const editable = !p.archived;

  const renderTab = () => {
    switch (state.tab) {
      case 'details': return detailsTab(p);
      case 'structure': return structureTab(p, state);
      case 'variants': return variantsTab(p, state);
      case 'units': return unitsTable(p, state.unitFilter, state.unitQuery, state.gender);
      case 'tenants': return tenantsTab(p);
      case 'leases': return leasesTab(p);
      case 'payments': return paymentsTab(p);
      case 'documents': return documentsTab(p);
      case 'activity': return activityTab(p, state.activityFilter);
      case 'maintenance': return maintenanceTab(p, issue);
      default: return overviewTab(p);
    }
  };

  const tabCount = {
    structure: s.buildings + (s.directUnits ? 1 : 0) || null,
    variants: p.variants.length || null,
    units: p.units.length,
    tenants: p.tenants.length,
    leases: p.leases.length,
    documents: p.documents.length,
    maintenance: p.maintenance.filter((m) => m.status !== 'resolved').length,
  };

  const page = html`
    <section class="property-head">
      <div>
        <p class="page-head__meta">${p.code} · ${p.typeLabel} · ${p.source ? 'From the client’s listings · units and tenants are demonstration data' : 'Demonstration data'}</p>
        <h1 class="display page-head__title" style="max-width:none">${p.name}</h1>
        <p class="page-head__lede row gap-2">${icon('pin', 16)} ${[...new Set([p.address, p.area, p.city].filter(Boolean))].join(", ")} · ${p.region}</p>
      </div>
    </section>

    ${p.archived ? html`
      <div class="notice notice--warning archived-banner" role="status">
        ${icon('archive', 16)}<span>This property was archived on ${date(p.archivedAt)}. It is read-only and hidden from the portfolio and dashboards.</span>
        <button class="btn btn--secondary btn--sm" type="button" data-action="restore-property">${icon('restore', 14)} Restore</button>
      </div>` : ''}

    <section class="property-summary">
      <div class="property-summary__media"><img src="${p.image}" alt="Photo of ${p.name}" width="840" height="525"></div>
      <div class="stat-tiles" data-swipe="tiles" data-swipe-label="Statistics">
        ${isSingleHouse(p) ? html`<div class="card stat-tile"><div class="stat-tile__label">${icon('home', 14)} Bedrooms</div><div class="stat-tile__value figure num">${p.units[0].bedrooms ?? '—'}</div><div class="stat-tile__note">Let as one home</div></div>` : isEstate(p) ? html`<div class="card stat-tile"><div class="stat-tile__label">${icon('home', 14)} Houses</div><div class="stat-tile__value figure num">${s.units}</div><div class="stat-tile__note">${s.buildings ? pluralize(s.buildings, 'phase or street', 'phases or streets') : 'In one estate'}</div></div>` : html`<div class="card stat-tile"><div class="stat-tile__label">${icon('layers', 14)} Buildings · units</div><div class="stat-tile__value figure num">${s.buildings} · ${s.units}</div><div class="stat-tile__note">${pluralize(s.floors, 'floor')}${s.directUnits ? ` · ${s.directUnits} direct` : ''}</div></div>`}
        <div class="card stat-tile"><div class="stat-tile__label">${icon('key', 14)} Occupied</div><div class="stat-tile__value figure num">${s.occupied}</div><div class="stat-tile__note">${pluralize(s.tenants, 'current tenant')}</div></div>
        <div class="card stat-tile"><div class="stat-tile__label">${icon('door', 14)} Vacant</div><div class="stat-tile__value figure num ${s.vacant ? 'text-danger' : ''}">${s.vacant}</div><div class="stat-tile__note">${[s.reserved ? `${s.reserved} reserved` : '', s.maintenance ? `${s.maintenance} under maintenance` : ''].filter(Boolean).join(' · ') || 'Available to let'}</div></div>
        <div class="card stat-tile"><div class="stat-tile__label">${icon('chart', 14)} Occupancy</div><div class="stat-tile__value figure num">${percent(s.occupancyRate)}</div><div style="margin-top:10px">${meter(s.occupancyRate)}</div></div>
        ${repo.can('finance') ? html`<div class="card stat-tile"><div class="stat-tile__label">${icon('wallet', 14)} Rent roll / month</div><div class="stat-tile__value figure num">${money(s.rentRoll, { whole: true })}</div><div class="stat-tile__note">of ${money(s.potentialRent, { whole: true })} if fully let</div></div>
        <div class="card stat-tile"><div class="stat-tile__label">${icon('alert', 14)} Outstanding rent</div><div class="stat-tile__value figure num ${s.overdue ? 'text-danger' : ''}">${money(s.outstanding, { whole: true })}</div><div class="stat-tile__note">${money(s.overdue, { whole: true })} overdue</div></div>` : ''}
      </div>
    </section>

    <div class="workspace-tabs">
      <div class="tabs" role="tablist" aria-label="Property sections">
        ${tabsFor().map((t) => html`
          <button class="tab" type="button" role="tab" id="tab-${t.id}" data-tab="${t.id}" aria-selected="${t.id === state.tab}" aria-controls="property-panel" tabindex="${t.id === state.tab ? 0 : -1}">
            ${(isEstate(p) && ESTATE_TABS[t.id]) || t.label}${tabCount[t.id] ? html` <span class="tab__count">${tabCount[t.id]}</span>` : ''}
          </button>`)}
      </div>
    </div>

    <div class="tab-panel" id="property-panel" role="tabpanel" aria-labelledby="tab-${state.tab}" data-panel>${renderTab()}</div>`;

  /* ---- Actions ---- */
  const findBuilding = (id) => p.buildings.find((b) => b.id === id);
  const findFloor = (id) => p.buildings.flatMap((b) => b.floors.map((f) => ({ ...f, building: b }))).find((f) => f.id === id);

  const run = {
    'edit-property': () => actions.editProperty(p),
    'add-houses': () => openHousesForm({ property: p }),
    'add-phase': () => openHousesForm({ property: p, preset: { phaseId: 'new' } }),
    'move-house': () => openMoveHouseForm({ property: p, orgId, onSaved: (u) => ctx.navigate(`#/properties/${u.estateId}/units/${u.id}`) }),
    'add-building': () => openBuildingForm({ property: p }),
    'add-floor': () => openFloorForm({ property: p }),
    'add-unit': () => openUnitForm({ property: p, onSaved: (u) => ctx.navigate(`#/properties/${p.id}/units/${u.id}`) }),
    'import-excel': () => openImportDialog({ property: p, orgId }),
    'add-variant': () => openVariantForm({ property: p }),
    'add-document': () => openDocumentForm({ property: p }),
    'log-maintenance': () => actions.logMaintenance({ propertyId: p.id }),
    'new-lease': () => actions.newLease({ propertyId: p.id }),
    'record-payment': () => actions.recordPayment(p.charges.find((c) => c.balance > 0)?.id),
    'archive-property': () => archiveWithConfirm('property', p.id, p.name),
    'restore-property': () => restoreArchived('property', p.id, p.name),
    'delete-property': () => deleteWithConfirm('property', p.id, p.name, { onDone: () => ctx.navigate('#/properties') }),
  };

  function buildingMenu(trigger, id) {
    const b = findBuilding(id);
    if (isEstate(p)) {
      openActionMenu(trigger, [
        { id: 'houses', label: 'Add houses here', icon: 'plus' },
        { id: 'rename', label: 'Rename', icon: 'edit' },
        'divider',
        { id: 'archive', label: 'Archive with its houses', icon: 'archive', danger: true },
        { id: 'delete', label: 'Delete with its houses', icon: 'trash', danger: true },
      ], (choice) => {
        if (choice === 'houses') openHousesForm({ property: p, preset: { phaseId: id } });
        if (choice === 'rename') openPhaseForm({ property: p, building: b });
        if (choice === 'archive') archiveWithConfirm('building', id, b.name);
        if (choice === 'delete') deleteWithConfirm('building', id, b.name);
      }, { label: `${b.name} actions` });
      return;
    }
    openActionMenu(trigger, [
      { id: 'floor', label: 'Add a floor', icon: 'stairs' },
      { id: 'unit', label: 'Add a unit', icon: 'plus', disabled: !b.floors.length, hint: b.floors.length ? '' : 'Add a floor first' },
      { id: 'edit', label: 'Edit building', icon: 'edit' },
      'divider',
      { id: 'archive', label: 'Archive building', icon: 'archive', danger: true },
      { id: 'delete', label: 'Delete building', icon: 'trash', danger: true },
    ], (choice) => {
      if (choice === 'floor') openFloorForm({ property: p, buildingId: id });
      if (choice === 'unit') openUnitForm({ property: p, preset: { buildingId: id, floorId: b.floors.at(-1).id } });
      if (choice === 'edit') openBuildingForm({ property: p, building: b });
      if (choice === 'archive') archiveWithConfirm('building', id, b.name);
      if (choice === 'delete') deleteWithConfirm('building', id, b.name);
    }, { label: `${b.name} actions` });
  }

  function floorMenu(trigger, id) {
    const f = findFloor(id);
    openActionMenu(trigger, [
      { id: 'unit', label: 'Add a unit to this floor', icon: 'plus' },
      { id: 'copy', label: 'Copy to new floors above', icon: 'layers' },
      { id: 'edit', label: p.buildings.length > 1 ? 'Edit or move floor' : 'Edit floor', icon: 'edit' },
      'divider',
      { id: 'archive', label: 'Archive floor', icon: 'archive', danger: true },
      { id: 'delete', label: 'Delete floor', icon: 'trash', danger: true },
    ], (choice) => {
      if (choice === 'unit') openUnitForm({ property: p, preset: { buildingId: f.building.id, floorId: id } });
      if (choice === 'copy') openCopyFloorForm({ property: p, floor: f });
      if (choice === 'edit') openFloorForm({ property: p, floor: { ...f, buildingId: f.building.id } });
      if (choice === 'archive') archiveWithConfirm('floor', id, `${f.building.name} · ${f.name}`);
      if (choice === 'delete') deleteWithConfirm('floor', id, `${f.building.name} · ${f.name}`, { confirmText: f.name });
    }, { label: `${f.name} actions` });
  }

  function variantMenu(trigger, id) {
    const v = p.variants.find((x) => x.id === id);
    openActionMenu(trigger, [
      { id: 'units', label: 'Create units from it', icon: 'plus' },
      { id: 'one', label: 'Add one unit (customise it)', icon: 'door' },
      { id: 'edit', label: 'Edit variant', icon: 'edit' },
      'divider',
      { id: 'archive', label: 'Archive variant', icon: 'archive', danger: true },
      { id: 'delete', label: 'Delete variant', icon: 'trash', danger: true },
    ], (choice) => {
      if (choice === 'units') openVariantUnitsForm({ property: p, variant: v });
      if (choice === 'one') openUnitForm({ property: p, preset: { variantId: id }, onSaved: (u) => ctx.navigate(unitHref(p, u)) });
      if (choice === 'edit') openVariantForm({ property: p, variant: v });
      if (choice === 'archive') archiveWithConfirm('variant', id, v.name);
      if (choice === 'delete') deleteWithConfirm('variant', id, v.name);
    }, { label: `${v.name} actions` });
  }

  function unitMenu(trigger, id) {
    const u = p.units.find((x) => x.id === id);
    const let_ = u.status === 'occupied' || u.leaseId;
    openActionMenu(trigger, [
      { id: 'open', label: 'Open unit workspace', icon: 'arrowRight' },
      { id: 'lease', label: u.leaseId ? 'Sign the next lease' : 'Let this unit', icon: 'lease', disabled: u.status === 'maintenance', hint: u.status === 'maintenance' ? 'Under maintenance' : '' },
      { id: 'edit', label: 'Edit unit', icon: 'edit' },
      { id: 'issue', label: 'Log maintenance issue', icon: 'wrench' },
      'divider',
      { id: 'archive', label: 'Archive unit', icon: 'archive', danger: true, disabled: let_, hint: let_ ? 'Let units can’t be archived' : '' },
      { id: 'delete', label: 'Delete unit', icon: 'trash', danger: true },
    ], (choice) => {
      if (choice === 'open') ctx.navigate(unitHref(p, u));
      if (choice === 'lease') actions.newLease({ propertyId: p.id, unitId: id });
      if (choice === 'edit') openUnitForm({ property: p, unit: u });
      if (choice === 'issue') actions.logMaintenance({ propertyId: p.id, unitId: id });
      if (choice === 'archive') archiveWithConfirm('unit', id, `${unitName(u.label)}`);
      if (choice === 'delete') deleteWithConfirm('unit', id, `${unitName(u.label)}`);
    }, { label: `${unitName(u.label)} actions` });
  }

  return {
    title: p.name,
    hero: 'compact',
    breadcrumbs: [{ label: 'Properties', href: '#/properties' }, { label: p.name }],
    actions: editable ? [
      { id: 'more', label: 'More', icon: 'more' },
      { id: 'edit-property', label: 'Edit', icon: 'edit' },
      isEstate(p) ? { id: 'add-houses', label: 'Add houses', icon: 'plus', variant: 'primary' } : { id: 'add-unit', label: isSingleHouse(p) ? 'Add a part' : 'Add room / unit', icon: 'plus', variant: 'primary' },
    ] : [
      { id: 'delete-property', label: 'Delete', icon: 'trash' },
      { id: 'restore-property', label: 'Restore property', icon: 'restore', variant: 'primary' },
    ],
    html: page,
    onAction(id, trigger) {
      if (id === 'more') {
        openActionMenu(trigger, [
          ...(isEstate(p) ? [{ id: 'add-phase', label: 'Add a phase or street', icon: 'plus' }, { id: 'add-variant', label: 'Add a kind of house', icon: 'layers' }] : [
            { id: 'add-building', label: 'Add a building', icon: 'building' },
            { id: 'add-variant', label: 'Add a variant', icon: 'layers' },
            { id: 'add-floor', label: 'Add a floor', icon: 'stairs' },
          ]),
          ...(isSingleHouse(p) && repo.canMoveHouse() ? [{ id: 'move-house', label: 'Move into an estate', icon: 'home' }] : []),
          { id: 'add-document', label: 'Record a document', icon: 'file' },
          ...(canImport() ? [{ id: 'import-excel', label: 'Import from Excel', icon: 'upload' }] : []),
          'divider',
          { id: 'new-lease', label: 'Sign a new lease', icon: 'lease' },
          { id: 'log-maintenance', label: 'Log a maintenance issue', icon: 'wrench' },
          { id: 'record-payment', label: 'Record a payment', icon: 'wallet' },
          'divider',
          { id: 'archive-property', label: 'Archive property', icon: 'archive', danger: true },
          { id: 'delete-property', label: 'Delete property', icon: 'trash', danger: true },
        ], (choice) => run[choice]?.(), { label: `${p.name} actions` });
        return;
      }
      run[id]?.();
    },
    mount(root) {
      const cleanup = createCleanup();
      const panel = $('[data-panel]', root);
      bindIssueCard(root, cleanup);
      // Phones: long slide content is trimmed with a "Show all / Read more" toggle.
      cleanup.add(delegate(root, 'click', '[data-slide-more-toggle]', (_e, btn) => {
        const box = btn.closest('[data-slide-more]');
        const open = !box.classList.contains('is-open');
        box.classList.toggle('is-open', open);
        btn.setAttribute('aria-expanded', String(open));
        btn.dataset.label ||= btn.textContent;
        btn.textContent = open ? 'Show less' : btn.dataset.label;
      }));
      const rerender = () => mount(panel, renderTab());

      const selectTab = (id, { focus = false } = {}) => {
        state.tab = id;
        $$('[data-tab]', root).forEach((b) => {
          const on = b.dataset.tab === id;
          b.setAttribute('aria-selected', String(on));
          b.tabIndex = on ? 0 : -1;
          if (on && focus) b.focus();
          if (on) b.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        });
        panel.setAttribute('aria-labelledby', `tab-${id}`);
        rerender();
        sweepPage(panel);
        ctx.setQuery({ tab: id === 'overview' ? null : id, units: null, uq: null, activity: null });
      };

      cleanup.add(delegate(root, 'click', '[data-tab]', (_e, el) => selectTab(el.dataset.tab)));
      cleanup.add(delegate(root, 'click', '[data-tab-link]', (_e, el) => {
        selectTab(el.dataset.tabLink);
        $('.workspace-tabs', root).scrollIntoView({ behavior: 'smooth', block: 'start' });
      }));
      // Arrow-key navigation between tabs (WAI-ARIA tabs pattern).
      cleanup.add(delegate(root, 'keydown', '[data-tab]', (event, el) => {
        const ids = tabsFor().map((t) => t.id);
        const i = ids.indexOf(el.dataset.tab);
        const next = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: ids.length - 1 }[event.key];
        if (next === undefined) return;
        event.preventDefault();
        selectTab(ids[(next + ids.length) % ids.length], { focus: true });
      }));

      cleanup.add(delegate(root, 'click', '[data-gender-filter]', (_e, el) => {
        state.gender = el.dataset.genderFilter;
        rerender();
        ctx.setQuery({ gender: state.gender === 'all' ? null : state.gender });
      }));
      cleanup.add(delegate(root, 'click', '[data-set-gender]', async (_e, el) => {
        if (el.getAttribute('aria-pressed') === 'true') return;
        try {
          await repo.setHostelGender(p.id, { gender: el.dataset.setGender });
          toast({ title: `${p.name} is for ${repo.catalog.HOSTEL_GENDERS[el.dataset.setGender].label.toLowerCase()}`, text: 'Rooms without their own setting follow it.', tone: 'success' });
        } catch (error) { toast({ title: 'Couldn’t change it', text: error.message, tone: 'danger' }); }
      }));
      cleanup.add(delegate(root, 'click', '[data-unit-filter]', (_e, el) => {
        state.unitFilter = el.dataset.unitFilter;
        rerender();
        ctx.setQuery({ units: state.unitFilter === 'all' ? null : state.unitFilter });
      }));
      cleanup.add(delegate(root, 'input', '[data-unit-search]', (_e, el) => {
        state.unitQuery = el.value;
        const pos = el.selectionStart;
        rerender();
        const input = $('[data-unit-search]', panel);
        input.focus();
        input.setSelectionRange(pos, pos);
        ctx.setQuery({ uq: state.unitQuery || null });
      }));
      cleanup.add(delegate(root, 'click', '[data-activity-filter]', (_e, el) => {
        state.activityFilter = el.dataset.activityFilter;
        rerender();
        ctx.setQuery({ activity: state.activityFilter === 'all' ? null : state.activityFilter });
      }));

      cleanup.add(delegate(root, 'click', '[data-record]', (_e, el) => actions.recordPayment(el.dataset.record)));
      cleanup.add(delegate(root, 'click', '[data-building-menu]', (_e, el) => buildingMenu(el, el.dataset.buildingMenu)));
      cleanup.add(delegate(root, 'click', '[data-floor-menu]', (_e, el) => floorMenu(el, el.dataset.floorMenu)));
      cleanup.add(delegate(root, 'click', '[data-variant-menu]', (_e, el) => variantMenu(el, el.dataset.variantMenu)));
      cleanup.add(delegate(root, 'click', '[data-variant-units]', (_e, el) => openVariantUnitsForm({ property: p, variant: p.variants.find((v) => v.id === el.dataset.variantUnits) })));
      cleanup.add(delegate(root, 'click', '[data-variant-filter]', (_e, el) => {
        state.unitFilter = 'all';
        state.unitQuery = el.dataset.variantFilter;
        selectTab('units');
        ctx.setQuery({ uq: state.unitQuery });
      }));
      cleanup.add(delegate(root, 'click', '[data-new-lease]', () => actions.newLease({ propertyId: p.id })));
      bindLeaseActions(root, cleanup, (id) => p.leases.find((l) => l.id === id), { rows: false });
      cleanup.add(delegate(root, 'click', '[data-unit-menu]', (event, el) => { event.stopPropagation(); unitMenu(el, el.dataset.unitMenu); }));
      cleanup.add(delegate(root, 'click', '[data-add-unit-floor]', (_e, el) => openUnitForm({ property: p, preset: { buildingId: el.dataset.building, floorId: el.dataset.addUnitFloor } })));
      cleanup.add(delegate(root, 'click', '[data-add-houses]', (_e, el) => openHousesForm({ property: p, preset: { phaseId: el.dataset.addHouses } })));
      cleanup.add(delegate(root, 'click', '[data-add-unit-direct]', () => openUnitForm({ property: p })));
      cleanup.add(delegate(root, 'click', '[data-add-floor-building]', (_e, el) => openFloorForm({ property: p, buildingId: el.dataset.addFloorBuilding })));
      cleanup.add(delegate(root, 'click', '[data-restore]', (_e, el) => restoreArchived(el.dataset.restore, el.dataset.id, el.dataset.name)));
      cleanup.add(delegate(root, 'click', '[data-delete-kind]', (_e, el) => deleteWithConfirm(el.dataset.deleteKind, el.dataset.id, el.dataset.name)));
      cleanup.add(delegate(root, 'click', 'tr[data-href]', (event, row) => {
        if (!event.target.closest('a, button')) ctx.navigate(row.dataset.href);
      }));
      cleanup.add(delegate(root, 'keydown', 'tr[data-unit]', (event, el) => {
        if (event.key === 'Enter') ctx.navigate(`#/properties/${p.id}/units/${el.dataset.unit}`);
      }));
      cleanup.add(delegate(root, 'click', 'tr[data-unit]', (event, el) => {
        if (!event.target.closest('a, button')) ctx.navigate(`#/properties/${p.id}/units/${el.dataset.unit}`);
      }));
      cleanup.add(delegate(root, 'click', '[data-remove-doc]', async (_e, el) => {
        const ok = await confirmDialog({ title: `Remove “${el.dataset.name}”?`, text: 'The document record is removed from this property. This cannot be undone.', confirmLabel: 'Remove record', tone: 'danger' });
        if (!ok) return;
        try {
          await repo.removeDocumentRecord(el.dataset.removeDoc);
          toast({ title: 'Document record removed', text: el.dataset.name, tone: 'success' });
        } catch (error) {
          toast({ title: 'Not removed', text: error.message, tone: 'warning' });
        }
      }));

      cleanup.add(delegate(root, 'click', '[data-action]', (_e, el) => {
        const a = el.dataset.action;
        if (a === 'toggle-archived') {
          state.showArchived = !state.showArchived;
          rerender();
          ctx.setQuery({ archived: state.showArchived ? '1' : null });
          if (state.showArchived) $('#archived-structure', root)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          return;
        }
        if (a === 'download') {
          toast({ title: 'No file stored', text: 'Document files arrive with Supabase Storage in a later phase. This entry holds the document’s details only.', tone: 'info' });
          return;
        }
        run[a]?.();
      }));

      return cleanup.run;
    },
  };
}

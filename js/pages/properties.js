/**
 * Properties — the portfolio: statistics, search, filters, sorting, card and
 * list views, a portfolio-wide vacant-units view, and add / edit / archive.
 *
 * Filter, sort and view state live in the URL query, so a filtered view can
 * be bookmarked and survives a refresh.
 */

import { html, mount, $, $$, delegate, createCleanup } from '../utils/dom.js';
import { money, number, percent, pluralize } from '../utils/format.js';
import * as repo from '../services/repository.js';
import { icon } from '../components/icons.js';
import { meter, emptyState, statusBadge, UNIT_STATUS } from '../components/ui.js';
import { propertyCard, addPropertyCard } from '../components/propertyCard.js';
import { openActionMenu } from '../components/actionMenu.js';
import { archiveWithConfirm, restoreArchived } from '../components/structureForms.js';
import { deleteWithConfirm } from '../components/deleteDialog.js';
import { options } from '../components/formKit.js';
import { openImportDialog, canImport } from '../components/importDialog.js';

const { PROPERTY_TYPES, PROPERTY_CATEGORIES, REGIONS } = repo.catalog;
const SORTS = repo.PROPERTY_SORTS;

const VIEWS = [
  { id: 'grid', label: 'Cards', icon: 'grid' },
  { id: 'table', label: 'List', icon: 'list' },
  { id: 'vacant', label: 'Vacant units', icon: 'door' },
];
const STATUSES = { active: 'Active', archived: 'Archived', all: 'Active & archived' };
const CATEGORY_LABELS = { all: 'All', ...PROPERTY_CATEGORIES };

/* ---------------------------------------------------------------------- */
/* Fragments                                                               */
/* ---------------------------------------------------------------------- */

function statTiles(active) {
  const t = active.reduce((acc, p) => {
    const s = p.stats;
    acc.buildings += s.buildings; acc.floors += s.floors; acc.units += s.units; acc.occupied += s.occupied;
    acc.vacant += s.vacant; acc.rentRoll += s.rentRoll; acc.potential += s.potentialRent; acc.reserved += s.reserved; acc.maintenance += s.maintenance;
    return acc;
  }, { buildings: 0, floors: 0, units: 0, occupied: 0, vacant: 0, rentRoll: 0, potential: 0, reserved: 0, maintenance: 0 });
  const rate = t.units ? t.occupied / t.units : 0;
  return html`
    <section class="portfolio-stats" aria-label="Portfolio statistics" data-swipe="tiles" data-swipe-label="Portfolio statistics">
      <div class="card stat-tile"><div class="stat-tile__label">${icon('building', 14)} Properties</div><div class="stat-tile__value figure num">${number(active.length)}</div><div class="stat-tile__note">${active.filter((p) => !p.stats.buildings).length} without buildings</div></div>
      <div class="card stat-tile"><div class="stat-tile__label">${icon('layers', 14)} Buildings · floors</div><div class="stat-tile__value figure num">${number(t.buildings)} · ${number(t.floors)}</div><div class="stat-tile__note">across the portfolio</div></div>
      <div class="card stat-tile"><div class="stat-tile__label">${icon('door', 14)} Rooms &amp; units</div><div class="stat-tile__value figure num">${number(t.units)}</div><div class="stat-tile__note">${number(t.occupied)} let · ${number(t.reserved)} reserved</div></div>
      <div class="card stat-tile"><div class="stat-tile__label">${icon('chart', 14)} Occupancy</div><div class="stat-tile__value figure num">${percent(rate)}</div><div style="margin-top:10px">${meter(rate, { label: 'Portfolio occupancy' })}</div></div>
      <div class="card stat-tile"><div class="stat-tile__label">${icon('key', 14)} Available to let</div><div class="stat-tile__value figure num ${t.vacant ? 'text-danger' : ''}">${number(t.vacant)}</div><div class="stat-tile__note">${t.maintenance ? `${t.maintenance} more under maintenance` : 'vacant units'}</div></div>
      <div class="card stat-tile"><div class="stat-tile__label">${icon('wallet', 14)} Rent roll / month</div><div class="stat-tile__value figure num">${money(t.rentRoll, { whole: true })}</div><div class="stat-tile__note">of ${money(t.potential, { whole: true })} if fully let</div></div>
    </section>`;
}

function propertyTable(list) {
  return html`
    <div class="card card--flush">
      <div class="table-wrap" style="margin:0">
        <table class="table">
          <thead>
            <tr>
              <th scope="col">Property</th>
              <th scope="col">Type</th>
              <th scope="col" class="is-num">Buildings</th>
              <th scope="col" class="is-num">Units</th>
              <th scope="col" class="is-num">Vacant</th>
              <th scope="col" style="min-width:150px">Occupancy</th>
              <th scope="col" class="is-num">Rent roll / month</th>
              <th scope="col" class="is-num">Outstanding</th>
              <th scope="col"><span class="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            ${list.map((p) => html`
              <tr data-href="#/properties/${p.id}" class="${p.archived ? 'is-archived' : ''}">
                <td>
                  <div class="row gap-3">
                    <img class="table__thumb" src="${p.image}" alt="" loading="lazy" width="56" height="40">
                    <div style="min-width:0"><a class="table__primary" href="#/properties/${p.id}">${p.name}</a><span class="table__sub">${p.code} · ${p.location}${p.archived ? ' · Archived' : ''}</span></div>
                  </div>
                </td>
                <td>${p.typeLabel}</td>
                <td class="is-num">${p.stats.buildings || html`<span class="subtle">—</span>`}</td>
                <td class="is-num">${p.stats.units}</td>
                <td class="is-num ${p.stats.vacant ? 'text-danger' : ''}">${p.stats.vacant}</td>
                <td><div class="row gap-3"><div class="grow">${meter(p.stats.occupancyRate, { label: `${p.name} occupancy` })}</div><span class="num" style="width:44px;text-align:right">${percent(p.stats.occupancyRate, 0)}</span></div></td>
                <td class="is-num">${money(p.stats.rentRoll, { whole: true })}</td>
                <td class="is-num ${p.stats.overdue ? 'text-danger' : ''}">${money(p.stats.outstanding, { whole: true })}</td>
                <td class="is-actions"><button class="icon-btn icon-btn--bare icon-btn--sm" type="button" data-property-menu="${p.id}" aria-haspopup="menu" aria-expanded="false" aria-label="Actions for ${p.name}">${icon('more', 18)}</button></td>
              </tr>`)}
          </tbody>
        </table>
      </div>
    </div>`;
}

function vacantTable(units, query) {
  const q = query.trim().toLowerCase();
  const rows = units.filter((u) => !q || `${u.propertyName} ${u.label} ${u.typeLabel} ${u.placement}`.toLowerCase().includes(q));
  if (!rows.length) return html`<div class="card">${emptyState({ iconName: 'checkCircle', title: 'No vacant units match', text: 'Every matching unit is let, reserved or the filter is too narrow.' })}</div>`;
  const potential = rows.filter((u) => u.status === 'vacant').reduce((s, u) => s + u.monthlyRent, 0);
  return html`
    <div class="card card--flush">
      <div class="card__head">
        <h3 class="card__title">${pluralize(rows.length, 'unit')} not generating rent</h3>
        <span class="meta">Potential rent from vacant units: <strong class="num">${money(potential, { whole: true })}</strong> / month</span>
      </div>
      <div class="table-wrap" style="margin:0">
        <table class="table">
          <thead><tr><th scope="col">Unit</th><th scope="col">Property</th><th scope="col">Location in property</th><th scope="col">Category</th><th scope="col" class="is-num">Asking rent</th><th scope="col">Status</th></tr></thead>
          <tbody>
            ${rows.map((u) => html`
              <tr data-href="#/properties/${u.propertyId}/units/${u.id}">
                <td><a class="table__primary" href="#/properties/${u.propertyId}/units/${u.id}">${u.label}</a></td>
                <td>${u.propertyName}</td>
                <td>${u.placement}</td>
                <td>${u.typeLabel}${u.bedrooms && !['room', 'selfContained'].includes(u.type) ? ` · ${u.bedrooms} bed` : ''}</td>
                <td class="is-num">${money(u.rent, { whole: true })}<span class="table__sub">${u.frequencyLabel.toLowerCase()}</span></td>
                <td>${statusBadge(UNIT_STATUS, u.status)}${u.openIssue ? html`<span class="table__sub">${u.openIssue}</span>` : ''}</td>
              </tr>`)}
          </tbody>
        </table>
      </div>
    </div>`;
}

/* ---------------------------------------------------------------------- */
/* Page                                                                    */
/* ---------------------------------------------------------------------- */

export default async function propertiesPage(ctx) {
  const { orgId, query, actions } = ctx;
  const [all, notLet] = await Promise.all([
    repo.listProperties(orgId, { status: 'all' }),
    Promise.all(['vacant', 'reserved', 'maintenance'].map((status) => repo.listUnits(orgId, { status }))).then((lists) => lists.flat()),
  ]);
  const active = all.filter((p) => !p.archived);
  const archivedCount = all.length - active.length;

  const pick = (value, allowed, fallback) => (allowed.includes(value) ? value : fallback);
  const state = {
    view: pick(query.view, VIEWS.map((v) => v.id), 'grid'),
    category: pick(query.category, Object.keys(CATEGORY_LABELS), 'all'),
    type: pick(query.type, ['all', ...Object.keys(PROPERTY_TYPES)], 'all'),
    region: pick(query.region, ['all', ...REGIONS], 'all'),
    status: pick(query.status, Object.keys(STATUSES), 'active'),
    sort: pick(query.sort, Object.keys(SORTS), 'name'),
    q: query.q || '',
  };
  const regionsInUse = [...new Set(all.map((p) => p.region))].sort();

  const filtered = () => {
    const q = state.q.trim().toLowerCase();
    const sorter = {
      name: (a, b) => a.name.localeCompare(b.name),
      newest: (a, b) => new Date(b.createdAt) - new Date(a.createdAt),
      occupancy: (a, b) => b.stats.occupancyRate - a.stats.occupancyRate,
      vacancy: (a, b) => b.stats.vacant - a.stats.vacant,
      units: (a, b) => b.stats.units - a.stats.units,
      rent: (a, b) => b.stats.rentRoll - a.stats.rentRoll,
    }[state.sort];
    return all
      .filter((p) => state.status === 'all' || (state.status === 'archived' ? p.archived : !p.archived))
      .filter((p) => state.category === 'all' || p.category === state.category)
      .filter((p) => state.type === 'all' || p.type === state.type)
      .filter((p) => state.region === 'all' || p.region === state.region)
      .filter((p) => !q || `${p.name} ${p.code} ${p.location} ${p.address} ${p.typeLabel} ${p.region}`.toLowerCase().includes(q))
      .sort((a, b) => sorter(a, b) || a.name.localeCompare(b.name));
  };

  const isFiltered = () => state.q || state.category !== 'all' || state.type !== 'all' || state.region !== 'all' || state.status !== 'active';

  function results() {
    if (state.view === 'vacant') return vacantTable(notLet, state.q);
    const list = filtered();
    const summary = html`
      <div class="results-meta" role="status">
        <span>Showing ${pluralize(list.length, 'property', 'properties')}${isFiltered() ? html` of ${all.length}` : ''}${state.status === 'active' && archivedCount ? html` · <button class="link-btn" type="button" data-set-status="archived">${archivedCount} archived</button>` : ''}</span>
        ${isFiltered() ? html`<button class="link-btn" type="button" data-action="clear">Clear filters</button>` : ''}
      </div>`;
    if (!all.length) {
      return html`<div class="card">${emptyState({ iconName: 'building', title: 'No properties yet', text: 'Add your first property to start organising buildings, floors and rooms.', action: repo.can('properties', 'manage') ? html`<button class="btn btn--primary" type="button" data-action="add-property">${icon('plus', 16)} Add a property</button>` : '' })}</div>`;
    }
    if (!list.length) {
      return html`${summary}<div class="card">${emptyState({
        iconName: state.status === 'archived' ? 'archive' : 'search',
        title: state.status === 'archived' ? 'No archived properties' : 'No properties match your filters',
        text: state.status === 'archived' ? 'Archived properties appear here and can be restored.' : 'Try a different name, area, type or region.',
        action: html`<button class="btn btn--secondary" type="button" data-action="clear">Clear filters</button>`,
      })}</div>`;
    }
    return html`${summary}${state.view === 'table'
      ? propertyTable(list)
      : html`<div class="property-grid" data-swipe data-swipe-label="Properties">${list.map((p) => propertyCard(p, { menu: repo.can('properties', 'manage') }))}${!isFiltered() && repo.can('properties', 'manage') ? addPropertyCard() : ''}</div>`}`;
  }

  const select = (name, label, entries, value) => html`
    <label class="select-pill">
      <span class="select-pill__label">${label}</span>
      <select class="select-pill__control" data-filter-select="${name}" aria-label="${label}">${options(entries, value)}</select>
      ${icon('chevronDown', 14)}
    </label>`;

  const page = html`
    <section class="page-head">
      <div>
        <p class="page-head__meta">${pluralize(active.length, 'active property', 'active properties')}${archivedCount ? ` · ${archivedCount} archived` : ''}${repo.isCloud ? '' : ' · Demonstration data'}</p>
        <h1 class="display page-head__title">Properties</h1>
        <p class="page-head__lede">Every property, from standalone houses to complexes with many buildings, floors and rooms.</p>
      </div>
    </section>

    ${statTiles(active)}

    <div class="filter-bar" role="search" aria-label="Find properties">
      <div class="toolbar">
        <label class="input-icon" style="flex:1 1 260px;max-width:380px">
          ${icon('search', 16)}
          <span class="sr-only">Search properties</span>
          <input class="input" type="search" placeholder="${state.view === 'vacant' ? 'Search by property, unit or location' : 'Search by name, code, area or address'}" value="${state.q}" data-filter>
        </label>
        <div class="segmented" role="group" aria-label="Category" data-hide-vacant ${state.view === 'vacant' ? 'hidden' : ''}>
          ${Object.entries(CATEGORY_LABELS).map(([c, label]) => html`<button class="segmented__option" type="button" data-category="${c}" aria-pressed="${c === state.category}">${label}</button>`)}
        </div>
        <div class="segmented ml-auto" role="group" aria-label="View">
          ${VIEWS.map((v) => html`<button class="segmented__option row gap-2" type="button" data-view="${v.id}" aria-pressed="${v.id === state.view}">${icon(v.icon, 15)}${v.label}${v.id === 'vacant' ? html` <span class="tab__count">${notLet.length}</span>` : ''}</button>`)}
        </div>
      </div>
      <div class="toolbar toolbar--filters" data-hide-vacant ${state.view === 'vacant' ? 'hidden' : ''}>
        ${select('type', 'Type', [['all', 'All types'], ...Object.entries(PROPERTY_TYPES).map(([k, v]) => [k, v.label])], state.type)}
        ${select('region', 'Region', [['all', 'All regions'], ...regionsInUse.map((r) => [r, r])], state.region)}
        ${select('status', 'Status', Object.entries(STATUSES), state.status)}
        ${select('sort', 'Sort', Object.entries(SORTS), state.sort)}
      </div>
    </div>

    <div data-results>${results()}</div>`;

  /* ---- Actions on one property ---- */
  async function propertyMenu(trigger, id) {
    const p = all.find((x) => x.id === id);
    if (!p) return;
    const check = p.archived ? null : await repo.canArchive('property', id);
    openActionMenu(trigger, [
      { id: 'open', label: 'Open workspace', icon: 'arrowRight' },
      { id: 'edit', label: 'Edit details', icon: 'edit', disabled: p.archived, hint: p.archived ? 'Restore it to edit' : '' },
      'divider',
      p.archived
        ? { id: 'restore', label: 'Restore property', icon: 'restore' }
        : { id: 'archive', label: 'Archive property', icon: 'archive', danger: true, hint: check?.allowed ? '' : 'Has let units' },
      { id: 'delete', label: 'Delete property', icon: 'trash', danger: true },
    ], async (choice) => {
      if (choice === 'open') ctx.navigate(`#/properties/${id}`);
      if (choice === 'edit') actions.editProperty(await repo.getProperty(id));
      if (choice === 'archive') archiveWithConfirm('property', id, p.name);
      if (choice === 'restore') restoreArchived('property', id, p.name);
      if (choice === 'delete') deleteWithConfirm('property', id, p.name);
    }, { label: `${p.name} actions` });
  }

  return {
    title: 'Properties',
    breadcrumbs: [{ label: 'Overview', href: '#/' }, { label: 'Properties' }],
    actions: [
      ...(canImport() ? [{ id: 'import', label: 'From Excel', icon: 'upload', variant: 'secondary' }] : []),
      { id: 'add', label: 'Add property', icon: 'plus', variant: 'primary' },
    ],
    html: page,
    onAction(id) {
      if (id === 'add') actions.addProperty();
      if (id === 'import') openImportDialog({ newProperty: true, orgId, onDone: () => ctx.reload?.() });
    },
    mount(root) {
      const cleanup = createCleanup();
      const resultsEl = $('[data-results]', root);
      const refresh = () => mount(resultsEl, results());
      const syncQuery = () => ctx.setQuery({
        q: state.q || null,
        category: state.category === 'all' ? null : state.category,
        type: state.type === 'all' ? null : state.type,
        region: state.region === 'all' ? null : state.region,
        status: state.status === 'active' ? null : state.status,
        sort: state.sort === 'name' ? null : state.sort,
        view: state.view === 'grid' ? null : state.view,
      });
      const syncControls = () => {
        $$('[data-category]', root).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.category === state.category)));
        $$('[data-view]', root).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.view === state.view)));
        $$('[data-filter-select]', root).forEach((s) => { s.value = state[s.dataset.filterSelect]; });
        $$('[data-hide-vacant]', root).forEach((el) => { el.hidden = state.view === 'vacant'; });
        $('[data-filter]', root).placeholder = state.view === 'vacant' ? 'Search by property, unit or location' : 'Search by name, code, area or address';
      };
      const update = () => { syncControls(); syncQuery(); refresh(); };

      cleanup.add(delegate(root, 'input', '[data-filter]', (_e, el) => { state.q = el.value; syncQuery(); refresh(); }));
      cleanup.add(delegate(root, 'click', '[data-category]', (_e, el) => { state.category = el.dataset.category; update(); }));
      cleanup.add(delegate(root, 'click', '[data-view]', (_e, el) => { state.view = el.dataset.view; update(); }));
      cleanup.add(delegate(root, 'change', '[data-filter-select]', (_e, el) => { state[el.dataset.filterSelect] = el.value; update(); }));
      cleanup.add(delegate(root, 'click', '[data-set-status]', (_e, el) => { state.status = el.dataset.setStatus; update(); }));
      cleanup.add(delegate(root, 'click', '[data-action]', (_e, el) => {
        if (el.dataset.action === 'add-property') actions.addProperty();
        if (el.dataset.action === 'clear') {
          Object.assign(state, { q: '', category: 'all', type: 'all', region: 'all', status: 'active' });
          $('[data-filter]', root).value = '';
          update();
        }
      }));
      cleanup.add(delegate(root, 'click', '[data-property-menu]', (event, el) => {
        event.stopPropagation();
        propertyMenu(el, el.dataset.propertyMenu);
      }));
      cleanup.add(delegate(root, 'click', 'tr[data-href]', (event, row) => {
        if (!event.target.closest('a, button')) ctx.navigate(row.dataset.href);
      }));
      return cleanup.run;
    },
  };
}

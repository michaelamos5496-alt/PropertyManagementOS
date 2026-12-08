/**
 * Overview — executive dashboard (Option D composition).
 *
 * Hero: title, period control, income card with quick actions, KPI strip,
 * lease-expiry calendar. Below: collection, occupancy, unit mix, outstanding
 * rent, payments, maintenance alerts, activity and the property portfolio.
 */

import { html, mount, $, $$, delegate, createCleanup } from '../utils/dom.js';
import { money, moneyCompact, number, percent, dateShort, date, time, timeAgo, monthShort, monthYear, pluralize } from '../utils/format.js';
import * as repo from '../services/repository.js';
import { icon } from '../components/icons.js';
import { avatar, cardHead, expandLink, emptyState, meter, priorityTag, statusBadge, MAINTENANCE_STATUS, ACTIVITY_ICONS } from '../components/ui.js';
import { tickChart, dotMatrix, ruler, bindTooltips } from '../components/charts.js';
import { propertyCard, addPropertyCard } from '../components/propertyCard.js';

const PERIODS = [
  { id: 'month', label: '30 days', noun: 'the last 30 days' },
  { id: 'quarter', label: 'Quarter', noun: 'the last 13 weeks' },
  { id: 'half', label: '6 months', noun: 'the last 6 months' },
];


/* ---------------------------------------------------------------------- */
/* Fragments                                                               */
/* ---------------------------------------------------------------------- */

function collectionCard(series, periodId) {
  const period = PERIODS.find((p) => p.id === periodId) || PERIODS[0];
  const points = series.series.map((b) => ({
    label: b.label,
    value: b.collected,
    tooltip: `${b.label}\n${money(b.collected)} · ${pluralize(b.count, 'payment')}`,
  }));
  const total = series.series.reduce((s, b) => s + b.count, 0);
  return html`
    ${cardHead('Rent collection', expandLink('#/payments', 'Open payments'))}
    <div class="segmented segmented--sm" role="group" aria-label="Collection period" style="align-self:flex-start;margin:-6px 0 14px">
      ${PERIODS.map((p) => html`<button class="segmented__option" type="button" data-period="${p.id}" aria-pressed="${p.id === periodId}">${p.label}</button>`)}
    </div>
    <div class="card__figure-row">
      <span class="card__figure figure num">${money(series.collected, { whole: true })}</span>
      <span class="card__figure-note">collected in ${period.noun}</span>
    </div>
    ${tickChart(points, {
      height: 118,
      highlight: 'max',
      flagFormat: moneyCompact,
      ariaLabel: `Rent collected per ${periodId === 'half' ? 'month' : periodId === 'quarter' ? 'week' : 'day'}`,
      dense: periodId === 'month',
    })}
    <div class="card__foot">
      <span class="meta">${pluralize(total, 'payment')} · average ${money(total ? series.collected / total : 0, { whole: true })}</span>
      <a class="card-link" href="#/payments">Payments ${icon('arrowRight', 14)}</a>
    </div>`;
}

function expiryList(month, linkLeases = true) {
  if (!month) return '';
  const label = monthYear(month.month);
  return html`
    <div class="expiries__list-head">
      <span class="h3">${label}</span>
      <span class="meta">${pluralize(month.items.length, 'lease')}</span>
    </div>
    ${month.items.length ? html`
      <div class="list">
        ${month.items.slice(0, 3).map((l) => html`
          <a class="list-row" href="${linkLeases ? `#/leases/${l.id}` : `#/tenants/${l.tenantId}`}">
            ${avatar(l.tenantName, { size: 'sm' })}
            <span class="list-row__body">
              <span class="list-row__title" style="display:block">${l.tenantName}</span>
              <span class="list-row__sub" style="display:block">${l.propertyName} · ${l.unitLabel}</span>
            </span>
            <span class="list-row__end">
              <span style="display:block">${dateShort(l.endDate)}</span>
              <span class="meta ${l.daysLeft <= 30 ? 'text-danger' : ''}">${l.daysLeft} days</span>
            </span>
          </a>`)}
        ${month.items.length > 3 ? (linkLeases ? html`<a class="card-link" style="padding-top:8px" href="#/leases?filter=expiring">+ ${month.items.length - 3} more ${icon('arrowRight', 14)}</a>` : html`<p class="meta" style="padding-top:8px">+ ${month.items.length - 3} more</p>`) : ''}
      </div>`
    : html`<p class="meta" style="padding:24px 0;text-align:center">No leases end in ${label}.</p>`}`;
}

function activityRow(a) {
  const [iconName, tone] = ACTIVITY_ICONS[a.type] || ['info', 'info'];
  return html`
    <a class="list-row" href="${a.propertyId && a.propertyName ? `#/properties/${a.propertyId}` : a.tenantId ? `#/tenants/${a.tenantId}` : '#/'}">
      <span class="list-row__icon list-row__icon--${tone}">${icon(iconName, 16)}</span>
      <span class="list-row__body">
        <span class="list-row__title" style="display:block">${a.title}</span>
        <span class="list-row__sub" style="display:block">${[a.propertyName, a.detail].filter(Boolean).join(' · ')}</span>
      </span>
      <span class="list-row__end">
        ${a.amount && repo.can('finance') ? html`<span class="text-success" style="display:block">+${money(a.amount)}</span>` : ''}
        <span class="meta">${timeAgo(a.at)}</span>
      </span>
    </a>`;
}

/* ---------------------------------------------------------------------- */
/* Page                                                                    */
/* ---------------------------------------------------------------------- */

export default async function overviewPage(ctx) {
  const { orgId, query, actions } = ctx;
  const periodId = PERIODS.some((p) => p.id === query.period) ? query.period : 'month';

  // What the signed-in member may see: money, leases, and which properties.
  const fin = repo.can('finance');
  const seesLeases = repo.can('leases');
  const scoped = ctx.session.user.scope === 'assigned';
  const [summary, series, calendar, payments, maintenance, activity, properties] = await Promise.all([
    repo.getPortfolioSummary(orgId),
    fin ? repo.getCollectionSeries(orgId, periodId) : null,
    repo.getExpiryCalendar(orgId, 6),
    fin ? repo.listPayments(orgId, { limit: 6 }) : [],
    repo.listMaintenance(orgId, { status: 'active' }),
    repo.listActivities(orgId, { limit: 8 }),
    repo.listProperties(orgId),
  ]);

  const org = ctx.session.organisations.find((o) => o.id === orgId);
  const now = new Date(summary.generatedAt);
  let monthIndex = Math.max(0, calendar.findIndex((m) => m.items.length));
  const collectedRate = summary.billedThisMonth ? summary.collectedThisMonth / summary.billedThisMonth : 0;
  const rulerMax = Math.max(summary.monthlyRentRoll, summary.outstanding);
  const categories = [...new Set(properties.map((p) => p.category))];

  const page = html`
    <section class="page-head">
      <div>
        <p class="page-head__meta">${org?.name} · Updated ${date(now)} at ${time(now)} · Demonstration data</p>
        <h1 class="display page-head__title">${scoped ? 'Your properties' : 'Portfolio overview'}</h1>
      </div>
    </section>

    <section class="overview-hero" aria-label="Portfolio summary">
      <div class="overview-hero__income hero-tray">
        ${fin ? html`<div class="hero-card">
          <div class="income-card__top">
            <span>Monthly rental income</span>
            <span class="meta">${pluralize(summary.activeLeases, 'active lease')}</span>
          </div>
          <div class="income-card__figure figure num">${money(summary.monthlyRentRoll)}</div>
          <div class="income-card__status">
            ${icon('checkCircle', 16)}
            <span><span class="num">${money(summary.collectedThisMonth, { whole: true })}</span> collected in ${monthShort(now)} · ${percent(collectedRate, 0)}</span>
          </div>
        </div>` : html`<div class="hero-card">
          <div class="income-card__top">
            <span>Open maintenance</span>
            <span class="meta">${scoped ? `across your ${pluralize(summary.properties, 'property', 'properties')}` : `across ${pluralize(summary.units, 'unit')}`}</span>
          </div>
          <div class="income-card__figure figure num">${number(maintenance.length)}</div>
          <div class="income-card__status">
            ${icon(maintenance.some((m) => m.priority === 'urgent') ? 'alert' : 'checkCircle', 16)}
            <span>${maintenance.length ? `${maintenance.length === 1 ? 'request' : 'requests'} to deal with · ${number(maintenance.filter((m) => m.priority === 'urgent' || m.priority === 'high').length)} high or urgent` : 'Nothing open right now'}</span>
          </div>
        </div>`}
        <div class="hero-tray__actions">
          ${repo.can('finance', 'manage') ? html`<button class="hero-action" type="button" data-action="record-payment"><span class="hero-action__icon">${icon('wallet', 18)}</span>Record payment</button>` : ''}
          ${repo.can('properties', 'manage') ? html`<button class="hero-action" type="button" data-action="add-property"><span class="hero-action__icon">${icon('plus', 18)}</span>Add property</button>` : ''}
          ${repo.can('maintenance', 'manage') ? html`<button class="hero-action" type="button" data-action="log-maintenance"><span class="hero-action__icon">${icon('wrench', 17)}</span>Log issue</button>` : ''}
          ${!fin ? html`<a class="hero-action" href="#/maintenance?status=active"><span class="hero-action__icon">${icon('list', 17)}</span>All requests</a>` : ''}
        </div>
      </div>

      <div class="overview-hero__stats kpi-strip">
        <a class="kpi" href="#/properties"><span class="kpi__label">Properties</span><span class="kpi__value figure num">${number(summary.properties)}</span></a>
        <a class="kpi" href="#/properties"><span class="kpi__label">Buildings</span><span class="kpi__value figure num">${number(summary.buildings)}</span></a>
        <a class="kpi" href="#/properties"><span class="kpi__label">Rooms &amp; units</span><span class="kpi__value figure num">${number(summary.units)}</span></a>
        <a class="kpi" href="#/tenants"><span class="kpi__label">Occupied</span><span class="kpi__value figure num">${number(summary.occupied)}</span></a>
        <a class="kpi" href="#/properties?view=vacant"><span class="kpi__label">Vacant${summary.maintenanceUnits ? ` · ${summary.maintenanceUnits} in works` : ''}</span><span class="kpi__value figure num">${number(summary.vacant)}</span></a>
      </div>

      <aside class="overview-hero__expiries expiries" aria-label="Upcoming lease expirations">
        <div class="expiries__head">
          <span class="expiries__title">Upcoming lease expirations</span>
          ${seesLeases ? html`<a class="icon-btn icon-btn--sm" href="#/leases?filter=expiring" aria-label="Open leases expiring soon">${icon('arrowUpRight', 15)}</a>` : ''}
        </div>
        <div class="month-strip" role="group" aria-label="Choose month">
          ${calendar.map((m, i) => html`
            <button class="month-strip__item ${m.items.length ? '' : 'month-strip__item--empty'}" type="button" data-month="${i}" aria-pressed="${i === monthIndex}" aria-label="${monthYear(m.month)}: ${pluralize(m.items.length, 'lease')} ending">
              <span>${monthShort(m.month)}</span>
              <span class="month-strip__count">${m.items.length}</span>
            </button>`)}
        </div>
        <div class="expiries__list" data-expiry-list>${expiryList(calendar[monthIndex], seesLeases)}</div>
      </aside>
    </section>

    <section class="overview-grid" aria-label="Operations" data-swipe data-swipe-fit data-swipe-label="Operations">
      ${fin ? html`<article class="card card--cool" data-collection-card>${collectionCard(series, periodId)}</article>` : ''}

      <article class="card">
        ${cardHead('Occupancy', expandLink('#/properties', 'Open properties'))}
        <div class="card__figure-row">
          <span class="card__figure figure num">${percent(summary.occupancyRate)}</span>
          <span class="card__figure-note">${number(summary.occupied)} of ${number(summary.units)} units let</span>
        </div>
        <div class="occupancy-list">
          ${properties.slice().sort((a, b) => b.stats.units - a.stats.units).slice(0, 5).map((p) => html`
            <a class="occupancy-row" href="#/properties/${p.id}">
              <span class="occupancy-row__name">${p.name}</span>
              <span class="occupancy-row__pct">${percent(p.stats.occupancyRate, 0)}</span>
              ${meter(p.stats.occupancyRate, { label: `${p.name} occupancy` })}
            </a>`)}
        </div>
      </article>

      <article class="card card--warm">
        ${cardHead('Unit mix')}
        <div class="card__figure-row">
          <span class="card__figure figure num">${number(summary.units)}</span>
          <span class="card__figure-note">rooms &amp; units by type</span>
        </div>
        ${dotMatrix(summary.unitMix.map((t) => ({ label: t.label, total: t.total, filled: t.occupied })))}
        <div class="legend" style="margin-top:auto;padding-top:16px">
          <span class="legend__item"><span class="legend__swatch" style="--swatch:var(--color-accent)"></span>Occupied</span>
          <span class="legend__item"><span class="legend__swatch" style="--swatch:rgba(30,35,33,.15)"></span>Vacant or in works</span>
        </div>
      </article>

      ${fin ? html`<article class="card row-2 outstanding-card">
        ${cardHead('Outstanding rent', expandLink('#/payments?status=overdue', 'Open overdue rent'))}
        <div class="card__figure-row" style="flex-direction:column;align-items:flex-start;gap:2px">
          <span class="card__figure figure num">${money(summary.outstanding)}</span>
          <span class="card__figure-note">${money(summary.overdue, { whole: true })} past the grace period</span>
        </div>
        <div class="outstanding-card__body">
          <div class="outstanding-card__gauge">
            <div class="outstanding-card__share">
              <div class="outstanding-card__share-value figure num">${percent(summary.monthlyRentRoll ? summary.outstanding / summary.monthlyRentRoll : 0, 0)}</div>
              <div class="meta">of one month’s rent roll is unpaid</div>
            </div>
            <div class="outstanding-card__ruler" data-tip="Outstanding rent\n${money(summary.outstanding)} = ${percent(rulerMax ? summary.outstanding / summary.monthlyRentRoll : 0)} of one month’s rent roll">
            <div class="outstanding-card__scale" aria-hidden="true">
              <span>${moneyCompact(rulerMax)}</span><span>${moneyCompact(rulerMax * 0.75)}</span><span>${moneyCompact(rulerMax / 2)}</span><span>${moneyCompact(rulerMax / 4)}</span><span>0</span>
            </div>
            ${ruler(summary.outstanding, rulerMax, { label: `Outstanding ${money(summary.outstanding)} against a monthly rent roll of ${money(summary.monthlyRentRoll)}` })}
          </div>
          </div>
          <div class="aging">
            <div><div class="aging__label"><span class="legend__swatch" style="--swatch:var(--color-info)"></span>0–30 days</div><div class="aging__value figure num">${moneyCompact(summary.aging.current)}</div></div>
            <div><div class="aging__label"><span class="legend__swatch" style="--swatch:#C48C34"></span>31–60 days</div><div class="aging__value figure num">${moneyCompact(summary.aging.d30)}</div></div>
            <div><div class="aging__label"><span class="legend__swatch" style="--swatch:var(--color-danger)"></span>61–90 days</div><div class="aging__value figure num">${moneyCompact(summary.aging.d60)}</div></div>
            <div><div class="aging__label"><span class="legend__swatch" style="--swatch:#7A2E22"></span>90+ days</div><div class="aging__value figure num">${moneyCompact(summary.aging.d90)}</div></div>
          </div>
        </div>
        <div class="card__foot">
          <a class="card-link" href="#/payments?status=overdue">Arrears ${icon('arrowRight', 14)}</a>
          <button class="btn btn--secondary btn--sm" type="button" data-action="record-payment">${icon('plus', 14)} Record payment</button>
        </div>
      </article>` : ''}

      ${fin ? html`<article class="card span-2">
        ${cardHead('Recent payment activity', expandLink('#/payments', 'Open all payments'))}
        ${payments.length ? html`
          <div class="list">
            ${payments.map((p) => html`
              <a class="list-row" href="#/properties/${p.propertyId}?tab=payments">
                ${avatar(p.tenantName, { size: 'sm' })}
                <span class="list-row__body">
                  <span class="list-row__title" style="display:block">${p.tenantName}</span>
                  <span class="list-row__sub" style="display:block">${p.propertyName} · ${p.unitLabel} · ${p.method}</span>
                </span>
                <span class="list-row__end">
                  <span class="text-success" style="display:block">+${money(p.amount)}</span>
                  <span class="meta">${dateShort(p.paidAt)}</span>
                </span>
              </a>`)}
          </div>` : emptyState({ iconName: 'wallet', title: 'No payments yet' })}
      </article>` : ''}

      <article class="card">
        ${cardHead('Maintenance alerts', expandLink('#/maintenance?status=active', 'Open maintenance'))}
        ${maintenance.length ? html`
          <div class="list">
            ${maintenance.slice(0, 4).map((m) => html`
              <a class="list-row" href="#/maintenance?status=active" style="align-items:flex-start">
                <span class="list-row__body">
                  <span class="list-row__title" style="display:block;white-space:normal">${m.title}</span>
                  <span class="list-row__sub" style="display:block">${m.propertyName}${m.unitLabel ? ` · ${m.unitLabel}` : ' · Common area'}</span>
                  <span class="row gap-2" style="margin-top:6px">${priorityTag(m.priority)} ${statusBadge(MAINTENANCE_STATUS, m.status)}</span>
                </span>
              </a>`)}
          </div>
          ${maintenance.length > 4 ? html`<div class="card__foot"><a class="card-link" href="#/maintenance?status=active">${maintenance.length - 4} more open ${icon('arrowRight', 14)}</a></div>` : ''}`
        : emptyState({ iconName: 'checkCircle', title: 'No open requests' })}
      </article>

      <article class="card span-4">
        ${cardHead('Recent activity')}
        <div class="list activity-columns">${activity.slice(0, 8).map(activityRow)}</div>
      </article>
    </section>

    <section class="section" aria-labelledby="portfolio-title">
      <div class="section__head">
        <div>
          <h2 class="section__title" id="portfolio-title">Property portfolio</h2>
          <p class="section__sub">${pluralize(properties.length, 'property', 'properties')} · ${pluralize(summary.units, 'unit')} · ${org?.name}</p>
        </div>
        <div class="row gap-3">
          ${categories.length > 1 ? html`
            <div class="segmented segmented--sm" role="group" aria-label="Filter properties">
              <button class="segmented__option" type="button" data-category="all" aria-pressed="true">All</button>
              ${categories.map((c) => html`<button class="segmented__option" type="button" data-category="${c}" aria-pressed="false">${c === 'rooms' ? 'Rooms' : c[0].toUpperCase() + c.slice(1)}</button>`)}
            </div>` : ''}
          <a class="card-link" href="#/properties">View all ${icon('arrowRight', 14)}</a>
        </div>
      </div>
      <div class="property-grid" data-portfolio data-swipe data-swipe-label="Properties">
        ${properties.map((p) => html`<div data-property-category="${p.category}" style="display:contents">${propertyCard(p)}</div>`)}
        ${repo.can('properties', 'manage') ? addPropertyCard() : ''}
      </div>
    </section>`;

  return {
    title: 'Overview',
    hero: 'full',
    breadcrumbs: [{ label: org?.shortName || 'Workspace', href: '#/' }, { label: 'Overview' }],
    html: page,
    mount(root) {
      const cleanup = createCleanup();
      cleanup.add(bindTooltips(root));

      cleanup.add(delegate(root, 'click', '[data-action]', (_e, el) => {
        const a = el.dataset.action;
        if (a === 'record-payment') actions.recordPayment();
        if (a === 'add-property') actions.addProperty();
        if (a === 'log-maintenance') actions.logMaintenance();
      }));

      // Period control — refreshes only the collection card.
      cleanup.add(delegate(root, 'click', '[data-period]', async (_e, el) => {
        const id = el.dataset.period;
        $$('[data-period]', root).forEach((b) => b.setAttribute('aria-pressed', String(b === el)));
        ctx.setQuery({ period: id === 'month' ? null : id });
        const next = await repo.getCollectionSeries(orgId, id);
        mount($('[data-collection-card]', root), collectionCard(next, id));
      }));

      // Lease-expiry month strip.
      cleanup.add(delegate(root, 'click', '[data-month]', (_e, el) => {
        monthIndex = Number(el.dataset.month);
        $$('[data-month]', root).forEach((b) => b.setAttribute('aria-pressed', String(b === el)));
        mount($('[data-expiry-list]', root), expiryList(calendar[monthIndex], seesLeases));
      }));

      // Portfolio category filter.
      cleanup.add(delegate(root, 'click', '[data-category]', (_e, el) => {
        const cat = el.dataset.category;
        $$('[data-category]', root).forEach((b) => b.setAttribute('aria-pressed', String(b === el)));
        $$('[data-property-category]', root).forEach((card) => {
          card.style.display = cat === 'all' || card.dataset.propertyCategory === cat ? 'contents' : 'none';
        });
      }));

      return cleanup.run;
    },
  };
}

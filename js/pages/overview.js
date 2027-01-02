/**
 * Overview — the daily briefing.
 *
 * In order of what a manager needs first: what needs attention now (overdue
 * rent, urgent repairs, leases about to lapse), four key figures
 * each with a comparison, what is coming up in the next 30 days, then the
 * detail (collection chart, occupancy, arrears ageing, repairs, payments,
 * unit mix, activity) and the property portfolio. Everything follows the
 * signed-in member's role and properties (services/briefingService.js).
 */
import { openPayToForm, payToLines } from '../components/payToForm.js';
import { photosAvailable } from '../services/paymentNotices.js';
import { html, mount, $, $$, delegate, createCleanup } from '../utils/dom.js';
import { money, moneyCompact, number, percent, dateShort, timeAgo, monthShort, pluralize } from '../utils/format.js';
import * as repo from '../services/repository.js';
import { icon } from '../components/icons.js';
import { avatar, cardHead, expandLink, emptyState, meter, priorityTag, statusBadge, MAINTENANCE_STATUS, ACTIVITY_ICONS } from '../components/ui.js';
import { tickChart, dotMatrix, ruler, ring, stackBar, bindTooltips } from '../components/charts.js';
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
/* Briefing fragments                                                      */
/* ---------------------------------------------------------------------- */

const TONE_ICON = { danger: 'alert', warning: 'clock', info: 'info' };

function attentionCard(items, { scoped, properties }) {
  return html`
    <article class="card attention-card" aria-labelledby="attention-title">
      <div class="attention-card__head">
        <h2 class="card__title" id="attention-title">Needs attention</h2>
        ${items.length ? html`<span class="attention-card__count">${items.length}</span>` : ''}
      </div>
      ${items.length ? html`
        <ul class="attention-list">
          ${items.map((a) => html`
            <li>
              <a class="attention-item attention-item--${a.tone}" href="${a.href}">
                <span class="attention-item__icon">${icon(a.icon || TONE_ICON[a.tone], 18)}</span>
                <span class="attention-item__body">
                  <span class="attention-item__title">${a.title}</span>
                  <span class="attention-item__detail">${a.detail}</span>
                </span>
                ${a.figure != null ? html`<span class="attention-item__figure num">${money(a.figure, { whole: true })}${a.figureNote ? html`<span>${a.figureNote}</span>` : ''}</span>` : ''}
                <span class="attention-item__go">${a.action} ${icon('arrowRight', 14)}</span>
              </a>
            </li>`)}
        </ul>` : html`
        <div class="attention-clear">
          <span class="attention-clear__icon">${icon('checkCircle', 26)}</span>
          <div>
            <p class="attention-clear__title">All clear</p>
            <p class="muted">Nothing is overdue, urgent or about to lapse${scoped ? ` at your ${pluralize(properties, 'property', 'properties')}` : ''}.</p>
          </div>
        </div>`}
    </article>`;
}

function compareChip(k) {
  const c = k.compare;
  if (!c) return '';
  const flat = Math.abs(c.delta) < (k.kind === 'percent' ? 0.005 : 0.5);
  const up = c.delta > 0;
  const good = flat ? null : up === c.goodWhenUp;
  const amount = k.kind === 'percent' ? `${Math.abs(Math.round(c.delta * 100))} pts` : k.kind === 'money' ? money(c.deltaMoney, { whole: true }) : String(Math.abs(c.delta));
  return html`
    <span class="kpi-compare-row">
      <span class="kpi-compare ${good === true ? 'kpi-compare--good' : good === false ? 'kpi-compare--bad' : ''}">
        ${flat ? 'No change' : html`<span class="kpi-compare__arrow" aria-hidden="true">${up ? '▲' : '▼'}</span>${up ? 'Up' : 'Down'} ${amount}`}
      </span>
      <span class="kpi-compare__vs">vs ${c.text}</span>
    </span>`;
}

const KPI_RING_TONE = (k) => (k.value == null ? 'accent' : k.value >= 0.9 ? 'success' : k.value >= 0.7 ? 'accent' : k.value >= 0.5 ? 'warning' : 'danger');

function kpiCard(k, i) {
  const value = k.kind === 'percent' ? (k.value == null ? '—' : percent(k.value, 0))
    : k.kind === 'money' ? money(k.value, { whole: true }) : number(k.value);
  const gauge = k.kind === 'percent' && k.value != null;
  return html`
    <a class="card briefing-kpi ${gauge ? 'briefing-kpi--ring' : ''}" href="${k.href}" style="--i:${i}">
      <span class="briefing-kpi__top">
        <span class="briefing-kpi__text">
          <span class="briefing-kpi__label">${k.label}</span>
          <span class="briefing-kpi__value figure num">${value}</span>
        </span>
        ${gauge ? ring(Math.min(1, k.value), { size: 52, stroke: 6, tone: KPI_RING_TONE(k), center: false, label: `${k.label}: ${percent(k.value, 0)}` }) : ''}
      </span>
      <span class="briefing-kpi__note">${k.moneyA != null ? html`<span class="num">${money(k.moneyA, { whole: true })}</span> of <span class="num">${money(k.moneyB, { whole: true })}</span> due so far` : k.note}</span>
      ${compareChip(k)}
    </a>`;
}

const WHEN = (n) => (n <= 0 ? 'Today' : n === 1 ? 'Tomorrow' : `In ${n} days`);
const WEEK = 7;
const KIND_NOUN = { 'move-in': 'move-in', 'move-out': 'move-out', renewal: 'renewal', repair: 'repair visit', rent: 'rent date' };

// Only the next 7 days on the Overview; the rest of the month is counted, not listed.
function upcomingCard(events) {
  const week = events.filter((e) => e.inDays <= WEEK);
  const later = events.length - week.length;
  const counts = week.reduce((acc, e) => ({ ...acc, [e.kind]: (acc[e.kind] || 0) + 1 }), {});
  const parts = ['move-in', 'move-out', 'renewal', 'repair'].filter((k) => counts[k]).map((k) => pluralize(counts[k], KIND_NOUN[k]));
  return html`
    <article class="card upcoming-card span-2">
      ${cardHead('Coming up this week', html`<span class="meta">Next 7 days</span>`)}
      ${parts.length ? html`<p class="meta upcoming-card__sum">${parts.join(' · ')}</p>` : ''}
      ${week.length ? html`
        <ul class="upcoming-list">
          ${week.map((e) => html`
            <li>
              <a class="upcoming-row upcoming-row--${e.kind}" href="${e.href}">
                <span class="upcoming-row__date"><span>${new Date(`${e.date}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric' })}</span><span>${monthShort(`${e.date}T12:00:00`)}</span></span>
                <span class="upcoming-row__icon">${icon(e.icon, 15)}</span>
                <span class="upcoming-row__body">
                  <span class="upcoming-row__title">${e.title}</span>
                  <span class="upcoming-row__sub">${[e.sub, WHEN(e.inDays)].filter(Boolean).join(' · ')}</span>
                </span>
                ${e.amount != null ? html`<span class="upcoming-row__amount num">${money(e.amount, { whole: true })}</span>` : ''}
              </a>
            </li>`)}
        </ul>` : emptyState({ iconName: 'calendar', title: 'Nothing this week', text: 'No move-ins, move-outs, renewals or repair visits in the next 7 days.' })}
      ${later ? html`<p class="meta upcoming-card__later">${pluralize(later, 'more event')} later this month</p>` : ''}
    </article>`;
}

/* ---------------------------------------------------------------------- */
/* Page                                                                    */
/* ---------------------------------------------------------------------- */

export default async function overviewPage(ctx) {
  const { orgId, query, actions } = ctx;
  const periodId = PERIODS.some((p) => p.id === query.period) ? query.period : 'month';

  // What the signed-in member may see: money, and which properties.
  const fin = repo.can('finance');
  const user = ctx.session.user;
  const scoped = user.scope === 'assigned';
  const [briefing, summary, series, payments, maintenance, activity, properties] = await Promise.all([
    repo.getBriefing(orgId),
    repo.getPortfolioSummary(orgId),
    fin ? repo.getCollectionSeries(orgId, periodId) : null,
    fin ? repo.listPayments(orgId, { limit: 6 }) : [],
    repo.can('maintenance') ? repo.listMaintenance(orgId, { status: 'active' }) : [],
    repo.listActivities(orgId, { limit: 8 }),
    repo.listProperties(orgId),
  ]);
  const setup = repo.can('properties', 'manage') ? await repo.getSetupProgress(orgId) : null;
  const payTo = repo.companyProfile(orgId)?.payTo || {};
  const setupSteps = setup ? [
    // Any time, not in order: shown in the tenant portal, and the same details as in Settings.
    ...(photosAvailable() && repo.canEditCompanyProfile() ? [{ done: payToLines(payTo).length > 0, anytime: true, title: 'Add how tenants pay you', text: 'Your Mobile Money number and bank account. Tenants see exactly these in their portal when they make a payment.', action: 'pay-to', label: 'Add payment details' }] : []),
    { done: setup.properties > 0, title: 'Add your first property', text: 'A building with floors and rooms, or a standalone house or shop.', action: 'add-property', label: 'Add property' },
    { done: setup.units > 0, title: 'Add its units or rooms', text: 'Each flat, room or shop you let, with its rent.', href: setup.firstPropertyId ? `#/properties/${setup.firstPropertyId}` : null, label: 'Open the property' },
    { done: setup.leases > 0, title: 'Register a tenant and their lease', text: 'FIE then schedules the rent charges for the whole lease.', action: 'add-tenant', label: 'Add tenant' },
    { done: setup.payments > 0, title: 'Record a payment', text: 'Cash, bank or mobile money you have received. FIE issues the receipt and updates the balance.', action: 'record-payment', label: 'Record payment' },
  ] : [];
  const showSetup = setupSteps.length && setupSteps.some((st) => !st.done);

  const org = ctx.session.organisations.find((o) => o.id === orgId);
  const now = new Date(briefing.generatedAt);
  const hour = now.getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const firstName = (user.name || '').split(' ')[0];
  const rulerMax = Math.max(summary.monthlyRentRoll, summary.outstanding);
  const categories = [...new Set(properties.map((p) => p.category))];
  const n = briefing.attention.length;
  const urgent = briefing.attention.filter((a) => a.tone === 'danger').length;

  const quick = [
    repo.can('finance', 'manage') ? html`<button class="btn btn--glass btn--sm" type="button" data-action="record-payment">${icon('wallet', 15)} Record payment</button>` : '',
    repo.can('maintenance', 'manage') ? html`<button class="btn btn--glass btn--sm" type="button" data-action="log-maintenance">${icon('wrench', 15)} Log issue</button>` : '',
    repo.can('tenants', 'manage') ? html`<button class="btn btn--glass btn--sm" type="button" data-action="add-tenant">${icon('user', 15)} Add tenant</button>` : '',
    repo.can('properties', 'manage') ? html`<button class="btn btn--glass btn--sm" type="button" data-action="add-property">${icon('plus', 15)} Add property</button>` : '',
  ];

  const page = html`
    <section class="page-head briefing-head">
      <div>
        <p class="page-head__meta">${now.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })} · ${org?.shortName || org?.name}${scoped ? ` · your ${pluralize(briefing.scope.properties, 'property', 'properties')}` : ''}${repo.isCloud ? (org?.demo ? ' · Demo company' : '') : ' · Demonstration data'}</p>
        <h1 class="display page-head__title">${greeting}, ${firstName}</h1>
        <p class="page-head__lede">${n
          ? `${pluralize(n, 'thing needs', 'things need')} your attention${urgent ? `, ${urgent} of them urgent` : ''}.`
          : 'Nothing needs your attention right now.'}</p>
      </div>
      <div class="briefing-head__actions">${quick}</div>
    </section>

    ${showSetup ? getStartedCard(setupSteps) : ''}

    <section class="briefing" aria-label="Today">
      ${attentionCard(briefing.attention, { scoped, properties: briefing.scope.properties })}
      <div class="briefing-kpis" data-swipe="tiles" data-swipe-label="Key figures">
        ${briefing.kpis.slice(0, 4).map((k, i) => kpiCard(k, i))}
      </div>
    </section>

    <section class="overview-grid overview-grid--briefing" aria-label="Details">
      ${upcomingCard(briefing.upcoming)}

      ${fin ? html`<article class="card card--cool" data-collection-card>${collectionCard(series, periodId)}</article>` : ''}

      <article class="card">
        ${cardHead('Occupancy by property', expandLink('#/properties', 'Open properties'))}
        <div class="card__figure-row">
          <span class="card__figure figure num">${percent(summary.occupancyRate)}</span>
          <span class="card__figure-note">${number(summary.occupied)} of ${number(summary.units)} units let</span>
        </div>
        <div class="occupancy-list">
          ${properties.slice().sort((a, b) => a.stats.occupancyRate - b.stats.occupancyRate || b.stats.units - a.stats.units).slice(0, 5).map((p) => html`
            <a class="occupancy-row" href="#/properties/${p.id}">
              <span class="occupancy-row__name">${p.name}</span>
              <span class="occupancy-row__pct">${percent(p.stats.occupancyRate, 0)}</span>
              ${meter(p.stats.occupancyRate, { label: `${p.name} occupancy` })}
            </a>`)}
        </div>
        <p class="meta" style="margin-top:auto;padding-top:12px">Lowest first</p>
      </article>

      ${fin ? html`<article class="card outstanding-card">
        ${cardHead('Outstanding rent by age', expandLink('#/arrears', 'Open arrears'))}
        <div class="card__figure-row" style="flex-direction:column;align-items:flex-start;gap:2px">
          <span class="card__figure figure num">${money(summary.outstanding, { whole: true })}</span>
          <span class="card__figure-note">${money(summary.overdue, { whole: true })} overdue · ${percent(summary.monthlyRentRoll ? summary.outstanding / summary.monthlyRentRoll : 0, 0)} of a month’s rent roll</span>
        </div>
        <div class="outstanding-card__ruler" data-tip="Outstanding rent\n${money(summary.outstanding)}">
          ${ruler(summary.outstanding, rulerMax, { label: `Outstanding ${money(summary.outstanding)} against a monthly rent roll of ${money(summary.monthlyRentRoll)}` })}
        </div>
        <div class="outstanding-card__stack">${stackBar([
          { label: '0–30 days', value: summary.aging.current, color: 'var(--color-info)' },
          { label: '31–60 days', value: summary.aging.d30, color: '#C48C34' },
          { label: '61–90 days', value: summary.aging.d60, color: 'var(--color-danger)' },
          { label: '90+ days', value: summary.aging.d90, color: '#7A2E22' },
        ], { label: 'Outstanding rent by age', format: (v) => money(v, { whole: true }), legend: false })}</div>
        <div class="aging">
          <div><div class="aging__label"><span class="legend__swatch" style="--swatch:var(--color-info)"></span>0–30 days</div><div class="aging__value figure num">${moneyCompact(summary.aging.current)}</div></div>
          <div><div class="aging__label"><span class="legend__swatch" style="--swatch:#C48C34"></span>31–60 days</div><div class="aging__value figure num">${moneyCompact(summary.aging.d30)}</div></div>
          <div><div class="aging__label"><span class="legend__swatch" style="--swatch:var(--color-danger)"></span>61–90 days</div><div class="aging__value figure num">${moneyCompact(summary.aging.d60)}</div></div>
          <div><div class="aging__label"><span class="legend__swatch" style="--swatch:#7A2E22"></span>90+ days</div><div class="aging__value figure num">${moneyCompact(summary.aging.d90)}</div></div>
        </div>
      </article>` : ''}

      ${repo.can('maintenance') ? html`<article class="card">
        ${cardHead('Open repairs', expandLink('#/maintenance?status=active', 'Open maintenance'))}
        ${maintenance.length ? html`
          <div class="list">
            ${maintenance.slice(0, 4).map((m) => html`
              <a class="list-row" href="${m.unitId ? `#/properties/${m.propertyId}/units/${m.unitId}?issue=${m.id}` : `#/properties/${m.propertyId}?tab=maintenance&issue=${m.id}`}" style="align-items:flex-start">
                <span class="list-row__body">
                  <span class="list-row__title" style="display:block;white-space:normal">${m.title}</span>
                  <span class="list-row__sub" style="display:block">${m.propertyName}${m.unitLabel ? ` · ${m.unitLabel}` : ' · Common area'}</span>
                  <span class="row gap-2" style="margin-top:6px">${priorityTag(m.priority)} ${statusBadge(MAINTENANCE_STATUS, m.status)}</span>
                </span>
              </a>`)}
          </div>
          ${maintenance.length > 4 ? html`<div class="card__foot"><a class="card-link" href="#/maintenance?status=active">${maintenance.length - 4} more open ${icon('arrowRight', 14)}</a></div>` : ''}`
        : emptyState({ iconName: 'checkCircle', title: 'No open requests' })}
      </article>` : ''}

      ${fin ? html`<article class="card">
        ${cardHead('Latest payments', expandLink('#/payments', 'Open all payments'))}
        ${payments.length ? html`
          <div class="list">
            ${payments.slice(0, 5).map((p) => html`
              <a class="list-row" href="#/payments/${p.id}">
                ${avatar(p.tenantName, { size: 'sm', tenant: p.tenantId })}
                <span class="list-row__body">
                  <span class="list-row__title" style="display:block">${p.tenantName}</span>
                  <span class="list-row__sub" style="display:block">${p.propertyName} · ${p.unitLabel}</span>
                </span>
                <span class="list-row__end">
                  <span class="text-success" style="display:block">+${money(p.amount, { whole: true })}</span>
                  <span class="meta">${dateShort(p.paidAt)}</span>
                </span>
              </a>`)}
          </div>` : emptyState({ iconName: 'wallet', title: 'No payments yet' })}
      </article>` : ''}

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

      <article class="card span-2">
        ${cardHead('Recent activity')}
        <div class="list activity-columns">${activity.slice(0, 8).map(activityRow)}</div>
      </article>
    </section>

    <section class="section" aria-labelledby="portfolio-title">
      <div class="section__head">
        <div>
          <h2 class="section__title" id="portfolio-title">${scoped ? 'Your properties' : 'Property portfolio'}</h2>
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
    hero: 'briefing',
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
        if (a === 'add-tenant') actions.addTenant();
        if (a === 'pay-to') openPayToForm({ orgId, payTo });
      }));

      // Period control — refreshes only the collection card.
      cleanup.add(delegate(root, 'click', '[data-period]', async (_e, el) => {
        const id = el.dataset.period;
        $$('[data-period]', root).forEach((b) => b.setAttribute('aria-pressed', String(b === el)));
        ctx.setQuery({ period: id === 'month' ? null : id });
        const next = await repo.getCollectionSeries(orgId, id);
        mount($('[data-collection-card]', root), collectionCard(next, id));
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

/** Shown to a new company until the basics exist; each step opens the form for it. */
function getStartedCard(steps) {
  const next = steps.findIndex((st) => !st.done && !st.anytime);
  return html`
    <section class="card get-started" aria-labelledby="get-started-title">
      ${cardHead(html`<span id="get-started-title">Get started</span>`, html`<span class="meta">${steps.filter((st) => st.done).length} of ${steps.length} done</span>`)}
      <ol class="get-started__steps">
        ${steps.map((st, i) => html`
          <li class="get-started__step ${st.done ? 'is-done' : ''} ${i === next ? 'is-next' : ''}">
            <span class="get-started__mark" aria-hidden="true">${st.done ? icon('check', 14) : i + 1}</span>
            <span class="get-started__body"><span class="get-started__title">${st.title}${st.done ? html`<span class="sr-only"> (done)</span>` : ''}</span><span class="meta">${st.text}</span></span>
            ${!st.done && (i === next || st.anytime) ? (st.action
              ? html`<button class="btn btn--${i === next ? 'primary' : 'secondary'} btn--sm" type="button" data-action="${st.action}">${st.label}</button>`
              : st.href ? html`<a class="btn btn--primary btn--sm" href="${st.href}">${st.label}</a>` : '') : ''}
          </li>`)}
      </ol>
    </section>`;
}

/**
 * Administration — the FIE Console at /admin (developer / platform owner
 * only; the database checks every call, migrations 0011–0012).
 *
 * Sections: Dashboard, Requests, Companies, People, Activity log, Access
 * list, Feedback, Errors, Developers. Company RECORDS (tenants, payments…)
 * are never shown here, only counts; the one exception is "Export data",
 * which needs a written reason and is recorded in the company's own history.
 */

import { html, mount, delegate, createCleanup, $, $$ } from '../utils/dom.js';
import { timeAgo, date, pluralize, number } from '../utils/format.js';
import * as repo from '../services/repository.js';
import { icon } from '../components/icons.js';
import { badge, emptyState, cardHead } from '../components/ui.js';
import { ring, trend, barList, bindTooltips } from '../components/charts.js';
import { countUp } from '../utils/countUp.js';
import { toast } from '../components/toast.js';
import { openModal, confirmDialog } from '../components/modal.js';
import { field, setBusy, applyServerError, formErrorBanner } from '../components/formKit.js';
import { openResetLinkDialog, openSetupCodeDialog } from '../components/teamForms.js';
import { AUTHORITIES, ROLES } from '../data/team.js';

const SECTIONS = {
  home: ['Dashboard', 'overview'],
  requests: ['Requests', 'mail'],
  companies: ['Companies', 'building'],
  people: ['People', 'users'],
  activity: ['Activity log', 'clock'],
  access: ['Access list', 'key'],
  feedback: ['Feedback', 'message'],
  errors: ['Errors', 'alert'],
  developers: ['Developers', 'shield'],
};
const FEEDBACK_STATUS = { new: ['New', 'warning'], reviewing: ['Reviewing', ''], planned: ['Planned', 'accent'], fixed: ['Fixed', 'success'], closed: ['Closed', ''] };

/** Plain words for what each recorded action means. */
const ACTIONS = {
  'member.added': 'Person added', 'member.invited': 'Person invited', 'member.changed': 'Level or role changed', 'member.removed': 'Person removed',
  'tenant.portal_link': 'Tenant portal link', 'tenant.portal_off': 'Tenant portal turned off', 'tenant.portal_joined': 'Tenant opened their portal',
  'member.setup_code': 'New setup link', 'member.reset_link': 'Password reset link', 'member.pin_set': 'PIN chosen', 'member.locked': 'Locked (wrong PINs)',
  'member.unlocked': 'Unlocked', 'member.made_ceo_by_support': 'Made CEO by FIE', 'member.suspended_by_support': 'Suspended by FIE',
  'member.reactivated_by_support': 'Reactivated by FIE', 'member.permissions_changed': 'Access changed', 'member.permissions_reset': 'Access reset',
  'company.created': 'Company created', 'company.renamed': 'Company renamed', 'company.disabled': 'Company disabled', 'company.enabled': 'Company enabled',
  'company.exported_by_support': 'Data exported by FIE', 'backup.taken': 'Backup taken', 'backup.restored': 'Backup restored',
  'registration.requested': 'Access requested', 'registration.approved': 'Request approved', 'registration.rejected': 'Request rejected',
  'developer.added': 'Developer added', 'developer.removed': 'Developer removed', 'demo.removed': 'Demo removed',
  'role.updated': 'Job role changed', 'role.reset': 'Job role reset',
};
const ACTION_GROUPS = { '': 'Everything', 'member.': 'People', 'company.': 'Companies', 'backup.': 'Backups', 'registration.': 'Requests', 'developer.': 'Developers', 'demo.': 'Demos' };
const SENSITIVE = /made_ceo|suspended|exported|restored|removed|disabled|developer\./;

const levelLabel = (m) => `${AUTHORITIES[m.authority]?.label || m.authority || ''} · ${ROLES[m.role]?.label || m.role || ''}`;
const personName = (m) => m.name || (m.signIn === 'pin' ? 'Team member' : m.email) || 'Team member';
const searchText = (...parts) => parts.filter(Boolean).join(' ').toLowerCase();
const fileSlug = (name) => String(name || 'company').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'company';

export default async function administrationPage(ctx) {
  const admin = repo.pilotAdmin;
  let overview = await withTrials(await admin.overview());
  let section = SECTIONS[ctx.query.tab] ? ctx.query.tab : 'home';
  // Loaded when first needed.
  let requests = null; let feedback = null; let events = null; let people = null; let developers = null;
  let activity = null; let activityFilter = { companyId: '', action: '' }; let recent = null; let recentAll = null;
  let problem = '';

  const real = () => overview.companies.filter((c) => !c.isDemo);
  const memberName = (userId) => {
    for (const c of overview.companies) { const m = c.members.find((x) => x.userId === userId); if (m) return personName(m); }
    return 'Unknown';
  };
  const loading = (what) => html`<div class="card"><p class="meta">Loading ${what}…</p></div>`;
  const failed = () => (problem ? html`<div class="notice notice--danger">${icon('alert', 16)}<span>${problem}</span></div>` : '');

  /* ---- People actions (same everywhere a person is listed) ---- */
  const personActions = (m, companyId, companyName) => {
    if (m.status !== 'active') return html`<button class="btn btn--ghost btn--sm" type="button" data-act="member-status" data-id="${companyId}" data-user="${m.userId}" data-to="active">Reactivate</button>`;
    return html`${m.signIn === 'pin'
      ? html`<button class="btn btn--ghost btn--sm" type="button" data-act="setup-link" data-id="${companyId}" data-user="${m.userId}" data-name="${personName(m)}" data-company="${companyName}">New setup link</button>`
      : html`<button class="btn btn--ghost btn--sm" type="button" data-act="reset-link" data-id="${companyId}" data-user="${m.userId}">Reset link</button>`}${m.authority !== 'ceo' ? html`<button class="btn btn--ghost btn--sm" type="button" data-act="make-ceo" data-id="${companyId}" data-user="${m.userId}" data-name="${personName(m)}" data-company="${companyName}">Make CEO</button>` : ''}<button class="btn btn--ghost btn--sm" type="button" data-act="member-status" data-id="${companyId}" data-user="${m.userId}" data-to="suspended">Suspend</button>`;
  };

  /* ---- Dashboard ---- */
  const homeView = () => {
    const companies = real();
    const activeCompanies = companies.filter((c) => c.status === 'active');
    const everyone = companies.flatMap((c) => c.members);
    const signIns = companies.reduce((n, c) => n + (c.signIns7d || 0), 0);
    const errors = companies.reduce((n, c) => n + (c.errors7d || 0), 0);
    const newFeedback = feedback ? feedback.filter((f) => f.status === 'new').length : null;
    const todo = [
      overview.pendingRequests && { tone: 'warning', icon: 'mail', title: `${pluralize(overview.pendingRequests, 'company', 'companies')} asking to join`, go: 'requests', label: 'Review requests' },
      newFeedback && { tone: 'info', icon: 'message', title: `${pluralize(newFeedback, 'new feedback message')}`, go: 'feedback', label: 'Read feedback' },
      errors && { tone: 'danger', icon: 'alert', title: `${pluralize(errors, 'error')} reported in the last 7 days`, go: 'errors', label: 'See errors' },
      ...companies.filter((c) => c.status === 'disabled').map((c) => ({ tone: 'danger', icon: 'building', title: `${c.name} is disabled`, go: 'companies', label: 'Open companies' })),
      ...companies.filter((c) => !c.members.some((m) => m.authority === 'ceo' && m.status === 'active')).map((c) => ({ tone: 'danger', icon: 'user', title: `${c.name} has no active CEO`, go: 'companies', label: 'Open companies' })),
    ].filter(Boolean);
    return html`
      <div class="admin-kpis">
        ${kpi('Companies', number(activeCompanies.length), `${companies.length - activeCompanies.length ? `${companies.length - activeCompanies.length} disabled · ` : ''}${pluralize(overview.companies.length - companies.length, 'demo')}`, 'companies', companies.length ? activeCompanies.length / companies.length : null)}
        ${kpi('People', number(everyone.filter((m) => m.status === 'active').length), `${everyone.filter((m) => m.status !== 'active').length} suspended`, 'people', everyone.length ? everyone.filter((m) => m.status === 'active').length / everyone.length : null)}
        ${kpi('Sign-ins (7 days)', number(signIns), 'across all companies', 'companies')}
        ${kpi('Requests waiting', number(overview.pendingRequests || 0), 'companies asking to join', 'requests')}
        ${kpi('New feedback', newFeedback == null ? '…' : number(newFeedback), feedback ? `${feedback.length} in total` : 'loading', 'feedback')}
        ${kpi('Errors (7 days)', number(errors), errors ? 'needs a look' : 'none reported', 'errors')}
      </div>
      <div class="admin-charts">
        <article class="card">
          ${cardHead('Activity', html`<button class="btn btn--ghost btn--sm" type="button" data-go="activity">Activity log ${icon('arrowRight', 14)}</button>`)}
          ${activityTrend()}
        </article>
        <article class="card">
          ${cardHead('Sign-ins by company · 7 days')}
          ${companyBars(companies, (c) => c.signIns7d || 0, { sub: (c) => (c.lastSignIn ? `last ${timeAgo(c.lastSignIn)}` : 'never') })}
        </article>
        <article class="card">
          ${cardHead('Units by company')}
          ${companyBars(companies, (c) => c.counts.units || 0, { sub: (c) => `${pluralize(c.counts.properties, 'property', 'properties')} · ${pluralize(c.counts.tenants, 'tenant')}`, tone: 'info' })}
        </article>
      </div>
      <div class="admin-grid">
        <article class="card">
          ${cardHead('Needs your attention')}
          ${todo.length ? html`<ul class="attention-list admin-todo">${todo.map((t) => html`
            <li class="attention-item attention-item--${t.tone}">
              <span class="attention-item__icon">${icon(t.icon, 16)}</span>
              <span><span class="list-row__title">${t.title}</span></span>
              <span></span>
              <button class="btn btn--ghost btn--sm" type="button" data-go="${t.go}">${t.label} ${icon('arrowRight', 14)}</button>
            </li>`)}</ul>` : emptyState({ iconName: 'check', title: 'All clear', text: 'No requests, new feedback, errors or companies that need you.' })}
        </article>
        <article class="card">
          ${cardHead('Recent activity', html`<button class="btn btn--ghost btn--sm" type="button" data-go="activity">See all ${icon('arrowRight', 14)}</button>`)}
          ${recent == null ? html`<p class="meta">Loading…</p>` : recent.length ? html`<ul class="admin-feed">${recent.map((a) => html`
            <li><span class="admin-feed__what">${ACTIONS[a.action] || a.action}${a.target ? html` · <strong>${a.target}</strong>` : ''}</span>
            <span class="meta">${a.companyName ? `${a.companyName} · ` : ''}${a.actor} · ${timeAgo(a.at)}</span></li>`)}</ul>` : html`<p class="meta">Nothing recorded yet.</p>`}
        </article>
      </div>
      <article class="card card--flush">
        ${cardHead('Companies at a glance')}
        ${companies.length ? html`<div class="table-wrap table-wrap--flat"><table class="table table--compact">
          <thead><tr><th scope="col">Company</th><th scope="col">People</th><th scope="col">Properties · units</th><th scope="col">Tenants</th><th scope="col">Last sign-in</th><th scope="col">Status</th></tr></thead>
          <tbody>${companies.map((c) => html`<tr>
            <td>${c.name}<span class="table__sub">${c.city || ''}</span></td>
            <td class="num">${c.members.filter((m) => m.status === 'active').length}</td>
            <td class="num">${c.counts.properties} · ${c.counts.units}</td>
            <td class="num">${c.counts.tenants}</td>
            <td class="nowrap">${c.lastSignIn ? timeAgo(c.lastSignIn) : 'never'}</td>
            <td>${c.status === 'active' ? badge('Active', 'success') : badge('Disabled', 'danger')}</td>
          </tr>`)}</tbody></table></div>` : emptyState({ iconName: 'building', title: 'No companies yet', text: 'Approve a request to create the first one.' })}
      </article>`;
  };
  const kpi = (label, value, note, go, share = null) => html`
    <button class="card admin-kpi" type="button" data-go="${go}">
      <span class="admin-kpi__top">
        <span class="admin-kpi__text">
          <span class="admin-kpi__label">${label}</span>
          <span class="admin-kpi__value figure num">${value}</span>
        </span>
        ${share != null ? ring(share, { size: 44, stroke: 5, tone: share >= 0.999 ? 'success' : 'accent', center: false, label: `${label}: ${Math.round(share * 100)}% active` }) : ''}
      </span>
      <span class="meta">${note}</span>
    </button>`;

  /* ---- Dashboard charts ---- */
  const DAYS = 14;
  const activityTrend = () => {
    if (recentAll == null) return html`<p class="meta">Loading…</p>`;
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const days = Array.from({ length: DAYS }, (_, i) => { const d = new Date(today); d.setDate(d.getDate() - (DAYS - 1 - i)); return d; });
    const key = (d) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
    const counts = new Map(days.map((d) => [key(d), 0]));
    recentAll.forEach((a) => { const k = key(new Date(a.at)); if (counts.has(k)) counts.set(k, counts.get(k) + 1); });
    const fmt = (d) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
    const points = days.map((d) => ({ label: fmt(d), value: counts.get(key(d)), tooltip: `${fmt(d)}\n${pluralize(counts.get(key(d)), 'change')}` }));
    const total = points.reduce((sum, p) => sum + p.value, 0);
    return html`
      <div class="card__figure-row"><span class="card__figure figure num">${number(total)}</span><span class="card__figure-note">changes recorded in ${DAYS} days</span></div>
      ${trend(points, { ariaLabel: 'Changes recorded per day', height: 104 })}`;
  };
  const companyBars = (companies, value, { format = number, sub, tone } = {}) => (companies.length
    ? barList(companies.map((c) => ({ label: c.name, value: value(c), sub: sub?.(c), tip: `${c.name}\n${format(value(c))}${sub ? ` · ${sub(c)}` : ''}` })), { format, tone })
    : html`<p class="meta">No companies yet.</p>`);

  /* ---- Companies ---- */
  const companiesView = () => {
    const list = overview.companies;
    if (!list.length) return html`<div class="card">${emptyState({ iconName: 'building', title: 'No companies yet', text: 'Companies appear here when you approve their request.' })}</div>`;
    return html`
      <div class="admin-tools">
        <input class="input" type="search" placeholder="Search companies by name or city" data-filter="companies" aria-label="Search companies">
        <div class="segmented" role="group" aria-label="Show">
          ${[['all', 'All'], ['active', 'Active'], ['disabled', 'Disabled'], ['demo', 'Demos']].map(([id, label]) => html`<button class="segmented__option" type="button" data-company-show="${id}" aria-pressed="${id === 'all'}">${label}</button>`)}
        </div>
      </div>
      ${list.map((c) => html`
      <article class="card" data-company-card="${c.id}" data-search="${searchText(c.name, c.city)}" data-kind="${c.isDemo ? 'demo' : c.status}">
        ${cardHead(html`${c.name} ${c.isDemo ? badge('Demo', 'warning') : ''} ${trialBadge(c)} ${c.status === 'disabled' && c.disabledReason !== 'trial_ended' ? badge('Disabled', 'danger') : ''}`, html`
          ${c.trialUntil || c.disabledReason === 'trial_ended' ? html`
            <button class="btn btn--ghost btn--sm" type="button" data-act="trial-extend" data-id="${c.id}">+15 days</button>
            <button class="btn btn--primary btn--sm" type="button" data-act="trial-full" data-id="${c.id}">${icon('check', 14)} Full use (bought)</button>` : ''}
          <button class="btn btn--ghost btn--sm" type="button" data-act="rename" data-id="${c.id}">${icon('edit', 14)} Rename</button>
          <button class="btn btn--ghost btn--sm" type="button" data-act="history" data-id="${c.id}">${icon('clock', 14)} History</button>
          <button class="btn btn--ghost btn--sm" type="button" data-act="export" data-id="${c.id}">${icon('download', 14)} Export data</button>
          <button class="btn btn--secondary btn--sm" type="button" data-act="backups" data-id="${c.id}">${icon('layers', 14)} Backups (${c.backups})</button>
          <button class="btn btn--${c.status === 'active' ? 'ghost' : 'secondary'} btn--sm" type="button" data-act="company-status" data-id="${c.id}" data-to="${c.status === 'active' ? 'disabled' : 'active'}">${c.status === 'active' ? 'Disable' : 'Enable'}</button>`)}
        <p class="meta">${c.city || 'No city'} · created ${date(c.createdAt)} · last change ${c.updatedAt ? timeAgo(c.updatedAt) : 'never'} · ${number(c.sizeKb)} KB · version ${c.version}</p>
        <dl class="kv admin-counts">
          <dt>Properties</dt><dd class="num">${c.counts.properties}</dd>
          <dt>Units</dt><dd class="num">${c.counts.units}</dd>
          <dt>Tenants</dt><dd class="num">${c.counts.tenants}</dd>
          <dt>Leases</dt><dd class="num">${c.counts.leases}</dd>
          <dt>Payments</dt><dd class="num">${c.counts.payments}</dd>
          <dt>Expenses</dt><dd class="num">${c.counts.expenses}</dd>
          <dt>Sign-ins (7 days)</dt><dd class="num">${c.signIns7d}${c.lastSignIn ? html` <span class="meta">· last ${timeAgo(c.lastSignIn)}</span>` : ''}</dd>
          <dt>Errors (7 days)</dt><dd class="num ${c.errors7d ? 'text-danger' : ''}">${c.errors7d}</dd>
          <dt>Feedback</dt><dd class="num">${c.feedback}</dd>
        </dl>
        <div class="table-wrap table-wrap--flat">
          <table class="table table--compact">
            <thead><tr><th scope="col">Person</th><th scope="col">Level · role</th><th scope="col">Status</th><th scope="col"><span class="sr-only">Actions</span></th></tr></thead>
            <tbody>${c.members.map((m) => html`
              <tr>
                <td>${personName(m)}<span class="table__sub">${m.signIn === 'pin' ? 'PIN sign-in' : m.email || ''}</span></td><td>${levelLabel(m)}</td>
                <td>${m.status === 'active' ? badge('Active', 'success') : badge('Suspended', 'danger')}</td>
                <td class="table__actions">${personActions(m, c.id, c.name)}</td>
              </tr>`)}
            </tbody>
            ${c.invites ? html`<tfoot><tr><td colspan="4">${pluralize(c.invites, 'invitation')} not yet accepted · <button class="signin__link" type="button" data-act="history" data-id="${c.id}">see them</button></td></tr></tfoot>` : ''}
          </table>
        </div>
      </article>`)}
      <p class="meta" data-filter-empty="companies" hidden>No company matches.</p>`;
  };

  /* ---- People ---- */
  const peopleView = () => {
    if (!people) return loading('people');
    if (!people.length) return html`<div class="card">${emptyState({ iconName: 'users', title: 'Nobody yet', text: 'People appear here when they join a company.' })}</div>`;
    const status = (p) => (p.status !== 'active' ? 'suspended' : p.locked ? 'locked' : 'active');
    return html`
      <div class="admin-tools">
        <input class="input" type="search" placeholder="Search by name, email or company" data-filter="people" aria-label="Search people">
        <select class="input" data-people-show aria-label="Show">
          <option value="all">Everyone (${people.length})</option>
          <option value="ceo">CEOs</option>
          <option value="suspended">Suspended</option>
          <option value="locked">Locked out</option>
          <option value="pin">PIN sign-in</option>
          <option value="email">Email sign-in</option>
        </select>
      </div>
      <div class="card card--flush"><div class="table-wrap table-wrap--flat">
        <table class="table table--compact">
          <thead><tr><th scope="col">Person</th><th scope="col">Company</th><th scope="col">Level · role</th><th scope="col">Status</th><th scope="col">Last sign-in</th><th scope="col"><span class="sr-only">Actions</span></th></tr></thead>
          <tbody>${people.map((p) => html`
            <tr data-search="${searchText(p.name, p.signIn === 'pin' ? '' : p.email, p.companyName)}" data-tags="${[p.authority === 'ceo' && 'ceo', status(p), p.signIn].filter(Boolean).join(' ')}">
              <td>${personName(p)}<span class="table__sub">${p.signIn === 'pin' ? 'PIN sign-in' : p.email || ''}</span></td>
              <td>${p.companyName}${p.isDemo ? html` ${badge('Demo', 'warning')}` : ''}</td>
              <td>${levelLabel(p)}</td>
              <td>${status(p) === 'active' ? badge('Active', 'success') : status(p) === 'locked' ? badge('Locked', 'warning') : badge('Suspended', 'danger')}</td>
              <td class="nowrap">${p.lastSignIn ? timeAgo(p.lastSignIn) : 'never'}</td>
              <td class="table__actions">${personActions(p, p.companyId, p.companyName)}</td>
            </tr>`)}
          </tbody>
        </table>
      </div></div>
      <p class="meta" data-filter-empty="people" hidden>Nobody matches.</p>`;
  };

  /* ---- Activity log ---- */
  const activityRows = (list) => (list.length ? html`<div class="card card--flush"><div class="table-wrap table-wrap--flat">
    <table class="table table--compact">
      <thead><tr><th scope="col">When</th><th scope="col">What</th><th scope="col">Company</th><th scope="col">By</th><th scope="col">Details</th></tr></thead>
      <tbody>${list.map((a) => html`<tr>
        <td class="nowrap">${timeAgo(a.at)}<span class="table__sub">${date(a.at)}</span></td>
        <td>${SENSITIVE.test(a.action) ? html`<strong>${ACTIONS[a.action] || a.action}</strong>` : ACTIONS[a.action] || a.action}${a.target ? html`<span class="table__sub">${a.target}</span>` : ''}</td>
        <td>${a.companyName || '—'}</td>
        <td>${a.actor}${a.actorEmail && a.actorEmail !== a.actor ? html`<span class="table__sub">${a.actorEmail}</span>` : ''}</td>
        <td style="max-width:48ch;overflow-wrap:anywhere">${detailText(a)}</td>
      </tr>`)}</tbody>
    </table></div></div>` : html`<div class="card">${emptyState({ iconName: 'clock', title: 'Nothing recorded', text: 'Nothing matches these filters yet.' })}</div>`);
  const activityView = () => html`
    <div class="admin-tools">
      <select class="input" data-activity="companyId" aria-label="Company">
        <option value="">All companies</option>
        ${overview.companies.map((c) => html`<option value="${c.id}" ${c.id === activityFilter.companyId ? 'selected' : ''}>${c.name}</option>`)}
      </select>
      <select class="input" data-activity="action" aria-label="Kind of action">
        ${Object.entries(ACTION_GROUPS).map(([k, label]) => html`<option value="${k}" ${k === activityFilter.action ? 'selected' : ''}>${label}</option>`)}
      </select>
    </div>
    <p class="meta">Every sensitive action is recorded here with who did it and when: people added, changed or removed, links made, CEOs appointed, companies renamed, disabled or exported, backups, requests and developers. Entries can’t be edited or deleted.</p>
    ${activity == null ? loading('the activity log') : activityRows(activity)}`;

  /* ---- Requests, access list, feedback, errors (as before) ---- */
  const requestsView = () => {
    if (!requests) return loading('requests');
    const pending = requests.filter((r) => r.status === 'pending');
    const decided = requests.filter((r) => r.status !== 'pending');
    return html`
      ${pending.length ? pending.map((r) => html`
        <article class="card" data-request="${r.id}">
          ${cardHead(html`${r.company_name} ${badge('Waiting', 'warning')} ${requestKindBadge(r)} ${r.account && !r.upgrade_company ? badge('Email already has an FIE account', 'info') : ''}`, html`
            <button class="btn btn--ghost btn--sm" type="button" data-act="reject" data-id="${r.id}">Reject</button>
            <button class="btn btn--primary btn--sm" type="button" data-act="approve" data-id="${r.id}">${icon('check', 14)} Approve</button>`)}
          <dl class="kv admin-counts">
            <dt>CEO</dt><dd>${r.ceo_name}</dd>
            <dt>Email</dt><dd>${r.email}</dd>
            <dt>Phone</dt><dd class="num">${r.phone || '—'}</dd>
            <dt>City</dt><dd>${r.city || '—'}</dd>
            <dt>Currency</dt><dd>${r.currency || '—'}</dd>
            <dt>Properties</dt><dd>${r.properties_estimate || r.estimate || '—'}</dd>
            <dt>Asked</dt><dd>${timeAgo(r.created_at)}</dd>
          </dl>
          ${r.message ? html`<p style="white-space:pre-wrap">${r.message}</p>` : ''}
          <div class="notice ${r.kind === 'demo' ? 'notice--info' : 'notice--success'}">${icon(r.kind === 'demo' ? 'clock' : 'check', 16)}<span>${requestKindNote(r)}</span></div>
          ${r.account && !r.upgrade_company ? html`<div class="notice notice--info">${icon('info', 16)}<span>${accountNote(r)}</span></div>` : ''}
        </article>`) : html`<div class="card">${emptyState({ iconName: 'check', title: 'No requests waiting', text: 'Companies that ask to join FIE appear here. You also get an email when one arrives (if email is set up).' })}</div>`}
      ${decided.length ? html`
        <article class="card card--flush">
          ${cardHead('Decided')}
          <div class="table-wrap table-wrap--flat"><table class="table table--compact">
            <thead><tr><th scope="col">Company</th><th scope="col">CEO</th><th scope="col">Decision</th><th scope="col">When</th></tr></thead>
            <tbody>${decided.map((r) => html`<tr>
              <td>${r.company_name}</td><td>${r.ceo_name}<span class="table__sub">${r.email}</span></td>
              <td>${r.status === 'approved' ? badge('Approved', 'success') : badge('Rejected', 'danger')}${r.decision_note ? html`<span class="table__sub">${r.decision_note}</span>` : ''}</td>
              <td class="num nowrap">${r.reviewed_at ? date(r.reviewed_at) : ''}</td>
            </tr>`)}</tbody>
          </table></div>
        </article>` : ''}`;
  };

  const accessView = () => html`
    <article class="card">
      ${cardHead('Who may try FIE', html`<button class="btn btn--primary btn--sm" type="button" data-act="invite">${icon('plus', 14)} Add someone</button>`)}
      <p class="meta">People on this list can sign in and explore the demo company before their own company is approved. People added to a company by its own managers don’t need to be listed here.</p>
      ${overview.access.length ? html`
        <div class="table-wrap table-wrap--flat">
          <table class="table table--compact">
            <thead><tr><th scope="col">Email</th><th scope="col">Note</th><th scope="col">Added</th><th scope="col">Status</th><th scope="col"><span class="sr-only">Actions</span></th></tr></thead>
            <tbody>${overview.access.map((a) => html`
              <tr>
                <td>${a.email}</td><td>${a.note || ''}</td><td class="num nowrap">${date(a.added_at)}</td>
                <td>${a.status === 'active' ? badge('Allowed', 'success') : badge('Disabled', 'danger')}</td>
                <td><button class="btn btn--ghost btn--sm" type="button" data-act="access" data-email="${a.email}" data-to="${a.status === 'active' ? 'disabled' : 'active'}">${a.status === 'active' ? 'Disable' : 'Allow again'}</button></td>
              </tr>`)}
            </tbody>
          </table>
        </div>` : emptyState({ iconName: 'users', title: 'Nobody on the list', text: 'Add the people you want to let in.' })}
    </article>`;

  const feedbackView = () => {
    if (!feedback) return loading('feedback');
    if (!feedback.length) return html`<div class="card">${emptyState({ iconName: 'message', title: 'No feedback yet', text: 'Messages sent with “Send feedback” appear here.' })}</div>`;
    return html`<div class="card card--flush"><div class="table-wrap table-wrap--flat">
      <table class="table">
        <thead><tr><th scope="col">Date</th><th scope="col">Company</th><th scope="col">From</th><th scope="col">Type · area</th><th scope="col">Message</th><th scope="col">Status</th></tr></thead>
        <tbody>${feedback.map((f) => html`
          <tr>
            <td class="num nowrap">${date(f.created_at)}<span class="table__sub">${f.environment || ''} ${f.app_version || ''}</span></td>
            <td>${f.companies?.name || '—'}</td>
            <td>${memberName(f.user_id)}</td>
            <td>${repo.FEEDBACK_CATEGORIES[f.category] || f.category}<span class="table__sub">${repo.FEEDBACK_MODULES[f.module] || f.module || ''}${f.page ? ` · ${f.page}` : ''}</span></td>
            <td style="white-space:pre-wrap;max-width:46ch">${f.description}</td>
            <td><select class="input" data-act="feedback-status" data-id="${f.id}" aria-label="Status">${Object.entries(FEEDBACK_STATUS).map(([k, [label]]) => html`<option value="${k}" ${k === f.status ? 'selected' : ''}>${label}</option>`)}</select></td>
          </tr>`)}
        </tbody>
      </table></div></div>`;
  };

  const errorsView = () => {
    if (!events) return loading('errors');
    const problems = events.filter((e) => e.kind !== 'sign_in');
    if (!problems.length) return html`<div class="card">${emptyState({ iconName: 'check', title: 'No errors reported', text: 'Errors in people’s browsers, failed saves and save conflicts appear here.' })}</div>`;
    const KIND = { client_error: ['Error', 'danger'], save_failed: ['Save failed', 'danger'], save_conflict: ['Save conflict', 'warning'] };
    return html`<div class="card card--flush"><div class="table-wrap table-wrap--flat">
      <table class="table table--compact">
        <thead><tr><th scope="col">When</th><th scope="col">Kind</th><th scope="col">Company</th><th scope="col">Page</th><th scope="col">Detail</th></tr></thead>
        <tbody>${problems.map((e) => html`
          <tr>
            <td class="num nowrap">${timeAgo(e.at)}<span class="table__sub">${e.app_version || ''}</span></td>
            <td>${badge(...(KIND[e.kind] || [e.kind, '']))}</td>
            <td>${e.companies?.name || '—'}</td>
            <td>${e.page || ''}</td>
            <td style="max-width:60ch;overflow-wrap:anywhere">${e.detail || ''}</td>
          </tr>`)}
        </tbody>
      </table></div></div>`;
  };

  /* ---- Developers ---- */
  const developersView = () => {
    if (!developers) return loading('developers');
    return html`
      <article class="card">
        ${cardHead('Who can open the FIE Console', html`<button class="btn btn--primary btn--sm" type="button" data-act="add-developer">${icon('userPlus', 14)} Add a developer</button>`)}
        <p class="meta">Developers can see every company’s people and counts, approve companies, appoint CEOs and restore backups. Give this only to people you trust completely. A developer account is always separate from every company. Keeping a second developer means someone can still help your clients if you can’t.</p>
        <div class="table-wrap table-wrap--flat"><table class="table table--compact">
          <thead><tr><th scope="col">Email</th><th scope="col">Added</th><th scope="col">Last sign-in</th><th scope="col"><span class="sr-only">Actions</span></th></tr></thead>
          <tbody>${developers.map((d) => html`<tr>
            <td>${d.email}${d.isMe ? html` ${badge('You', 'accent')}` : ''}${d.active ? '' : html` ${badge('No access: in a company', 'danger')}`}</td>
            <td class="nowrap">${date(d.addedAt)}</td>
            <td class="nowrap">${d.lastSignInAt ? timeAgo(d.lastSignInAt) : 'never'}</td>
            <td class="table__actions">${d.isMe ? '' : html`<button class="btn btn--ghost btn--sm" type="button" data-act="remove-developer" data-user="${d.userId}" data-email="${d.email}">Remove</button>`}</td>
          </tr>`)}</tbody>
        </table></div>
      </article>`;
  };

  const VIEWS = { home: homeView, requests: requestsView, companies: companiesView, people: peopleView, activity: activityView, access: accessView, feedback: feedbackView, errors: errorsView, developers: developersView };

  const nav = () => html`
    <nav class="admin-nav" aria-label="Administration">
      ${Object.entries(SECTIONS).map(([id, [label, ic]]) => html`
        <button class="admin-nav__item" type="button" data-tab="${id}" aria-current="${id === section ? 'page' : 'false'}">
          ${icon(ic, 17)}<span>${label}</span>${id === 'requests' && overview.pendingRequests ? html`<span class="badge badge--warning">${overview.pendingRequests}</span>` : ''}
        </button>`)}
    </nav>`;

  const body = () => html`
    <div class="page-head"><div>
      <p class="page-head__meta">${pluralize(real().length, 'company', 'companies')} · ${pluralize(overview.pendingRequests || 0, 'request')} waiting</p>
      <h1 class="display">${SECTIONS[section][0]}</h1>
    </div></div>
    ${failed()}
    <div class="admin-section">${VIEWS[section]()}</div>`;

  return {
    title: 'Administration',
    html: html`
      <div class="admin-shell">
        <div data-admin-nav>${nav()}</div>
        <div class="admin-main" data-admin-body>${body()}</div>
      </div>`,
    mount(root) {
      const cleanup = createCleanup();
      const host = $('[data-admin-body]', root);
      const navHost = $('[data-admin-nav]', root);
      const render = () => { mount(navHost, nav()); mount(host, body()); };
      // Charts and figures animate when a section is arrived at, not on later refreshes.
      let enterTimer = 0; let stopCount = null;
      const enter = () => {
        clearTimeout(enterTimer);
        host.classList.remove('is-entering'); void host.offsetWidth; host.classList.add('is-entering');
        stopCount?.(); stopCount = countUp(host);
        enterTimer = setTimeout(() => host.classList.remove('is-entering'), 2400);
      };
      cleanup.add(() => { clearTimeout(enterTimer); stopCount?.(); });
      cleanup.add(bindTooltips(root));
      const guard = async (fn) => {
        try { problem = ''; await fn(); } catch (e) { problem = `Couldn’t load: ${e.message}`; }
      };
      const load = async () => {
        if (section === 'home') {
          await guard(async () => { if (!feedback) feedback = await admin.feedback(); });
          await guard(async () => { recentAll = await admin.activity({ limit: 400 }); recent = recentAll.slice(0, 8); });
        }
        if (section === 'requests' && !requests) await guard(async () => {
          requests = await admin.requests();
          // Mark requests whose email already has an FIE account (no invitation email goes to those).
          try {
            const accounts = await admin.requestAccounts();
            requests = requests.map((r) => (accounts[r.id] ? { ...r, account: accounts[r.id] } : r));
          } catch { /* the list still works without the marker */ }
        });
        if (section === 'feedback' && !feedback) await guard(async () => { feedback = await admin.feedback(); });
        if (section === 'errors' && !events) await guard(async () => { events = await admin.events(); });
        if (section === 'people' && !people) await guard(async () => { people = await admin.people(); });
        if (section === 'developers' && !developers) await guard(async () => { developers = await admin.developers(); });
        if (section === 'activity' && activity == null) await guard(async () => { activity = await admin.activity(activityFilter); });
        render();
        // Arrived moments ago: the new figures count up too (the charts animate by themselves).
        if (host.classList.contains('is-entering')) { stopCount?.(); stopCount = countUp(host); }
      };
      const refresh = async () => {
        await guard(async () => { overview = await withTrials(await admin.overview()); });
        requests = null; people = null; developers = null; activity = null; recent = null; recentAll = null;
        await load();
      };
      const go = (id) => {
        section = id;
        history.replaceState(null, '', `#tab=${id}`);
        problem = '';
        render();
        enter();
        window.scrollTo({ top: 0 });
        load();
      };
      const attempt = async (fn, done) => {
        try { await fn(); if (done) toast({ title: done, tone: 'success' }); return true; } catch (e) { toast({ title: 'That didn’t work', text: e.message, tone: 'danger' }); return false; }
      };

      // Searching and filtering hide rows in place, so typing never loses focus.
      const applyFilter = (kind) => {
        const q = ($(`[data-filter="${kind}"]`, root)?.value || '').trim().toLowerCase();
        let shown = 0;
        if (kind === 'companies') {
          const show = $('[data-company-show][aria-pressed="true"]', root)?.dataset.companyShow || 'all';
          $$('[data-company-card]', root).forEach((el) => {
            const ok = (!q || el.dataset.search.includes(q)) && (show === 'all' || el.dataset.kind === show);
            el.hidden = !ok; shown += ok ? 1 : 0;
          });
        } else {
          const show = $('[data-people-show]', root)?.value || 'all';
          $$('tr[data-search]', root).forEach((el) => {
            const ok = (!q || el.dataset.search.includes(q)) && (show === 'all' || el.dataset.tags.split(' ').includes(show));
            el.hidden = !ok; shown += ok ? 1 : 0;
          });
        }
        const empty = $(`[data-filter-empty="${kind}"]`, root);
        if (empty) empty.hidden = shown > 0;
      };
      cleanup.add(delegate(root, 'input', '[data-filter]', (_e, el) => applyFilter(el.dataset.filter)));
      cleanup.add(delegate(root, 'change', '[data-people-show]', () => applyFilter('people')));
      cleanup.add(delegate(root, 'click', '[data-company-show]', (_e, el) => {
        $$('[data-company-show]', root).forEach((b) => b.setAttribute('aria-pressed', String(b === el)));
        applyFilter('companies');
      }));
      cleanup.add(delegate(root, 'change', '[data-activity]', async (_e, el) => {
        activityFilter = { ...activityFilter, [el.dataset.activity]: el.value };
        activity = null; render();
        await guard(async () => { activity = await admin.activity(activityFilter); });
        render();
      }));

      cleanup.add(delegate(root, 'click', '[data-tab]', (_e, el) => go(el.dataset.tab)));
      cleanup.add(delegate(root, 'click', '[data-go]', (_e, el) => go(el.dataset.go)));
      cleanup.add(delegate(root, 'change', '[data-act="feedback-status"]', (_e, el) => attempt(async () => {
        await admin.setFeedbackStatus(el.dataset.id, el.value);
        const f = feedback.find((x) => x.id === el.dataset.id); if (f) f.status = el.value;
      }, 'Feedback updated')));
      cleanup.add(delegate(root, 'click', 'button[data-act]', async (_e, el) => {
        const act = el.dataset.act;
        const company = overview.companies.find((c) => c.id === el.dataset.id);
        if (act === 'company-status') {
          const disabling = el.dataset.to === 'disabled';
          if (disabling && !(await confirmDialog({ title: `Disable ${company?.name || 'this company'}?`, text: 'Nobody in it can open it until you enable it again. Nothing is deleted.', confirmLabel: 'Disable', tone: 'danger' }))) return;
          await attempt(() => admin.setCompanyStatus(el.dataset.id, el.dataset.to), disabling ? 'Company disabled' : 'Company enabled');
          await refresh();
        }
        if (act === 'member-status') {
          const suspending = el.dataset.to === 'suspended';
          if (suspending && !(await confirmDialog({ title: `Suspend ${memberName(el.dataset.user)}?`, text: 'They can’t open the company until you reactivate them. Nothing they did is changed or deleted.', confirmLabel: 'Suspend', tone: 'danger' }))) return;
          await attempt(() => admin.setMemberStatus(el.dataset.id, el.dataset.user, el.dataset.to), suspending ? 'Access suspended' : 'Access restored');
          await refresh();
        }
        if (act === 'reset-link') {
          const who = memberName(el.dataset.user);
          if (!(await confirmDialog({ title: `Make a password reset link for ${who}?`, text: 'For when the “Forgot password?” email can’t reach them. You send them the link yourself.', confirmLabel: 'Make a link' }))) return;
          try { openResetLinkDialog({ name: who, ...(await admin.resetLink(el.dataset.id, el.dataset.user)) }); } catch (error) { toast({ tone: 'warning', title: 'No link made', text: error.message }); }
        }
        if (act === 'make-ceo') {
          openMakeCeoDialog({ companyId: el.dataset.id, userId: el.dataset.user, name: el.dataset.name, company: el.dataset.company, ceos: company?.members.filter((m) => m.status === 'active' && m.authority === 'ceo') || [], onDone: refresh });
        }
        if (act === 'setup-link') {
          const who = el.dataset.name;
          if (!(await confirmDialog({ title: `Make a new setup link for ${who}?`, text: `For a forgotten PIN, or if someone else used their first link. ${who}’s old PIN and any old link stop working, and anyone signed in as them is signed out straight away. You send them the new link yourself.`, confirmLabel: 'Make a new link' }))) return;
          try { openSetupCodeDialog({ name: who, company: el.dataset.company, ...(await admin.newSetupCode(el.dataset.id, el.dataset.user)) }); } catch (error) { toast({ tone: 'warning', title: 'No link made', text: error.message }); }
        }
        if (act === 'access') {
          await attempt(() => admin.setAccess(el.dataset.email, el.dataset.to), el.dataset.to === 'active' ? 'Allowed again' : 'Disabled');
          await refresh();
        }
        if (act === 'trial-full' && company) {
          if (!(await confirmDialog({ title: `Turn ${company.name} to full use?`, text: 'Do this once they have bought FIE. The trial ends, the company stays open with everything in it, and it never locks for the trial again.', confirmLabel: 'Full use' }))) return;
          if (await attempt(() => admin.setTrial(company.id, null), `${company.name} is on full use`)) await refresh();
        }
        if (act === 'trial-extend' && company) {
          if (await attempt(() => admin.setTrial(company.id, 15), `${company.name}: 15 more trial days`)) await refresh();
        }
        if (act === 'rename' && company) openRename(company, refresh);
        if (act === 'history' && company) openHistory(company);
        if (act === 'export' && company) openExport(company, refresh);
        if (act === 'invite') openInvite(refresh);
        if (act === 'approve') openApprove(requests.find((r) => r.id === el.dataset.id), refresh);
        if (act === 'reject') openReject(requests.find((r) => r.id === el.dataset.id), refresh);
        if (act === 'backups' && company) openBackups(company, refresh);
        if (act === 'add-developer') openAddDeveloper(refresh);
        if (act === 'remove-developer') {
          if (!(await confirmDialog({ title: `Remove ${el.dataset.email} as a developer?`, text: 'They can no longer open the FIE Console. Their account isn’t deleted, and what they did stays in the activity log.', confirmLabel: 'Remove', tone: 'danger' }))) return;
          if (await attempt(() => admin.removeDeveloper(el.dataset.user), 'Developer removed')) await refresh();
        }
      }));
      enter();
      load();
      return cleanup.run;
    },
  };
}

function detailText(a) {
  const d = a.detail || {};
  const parts = [];
  if (d.reason) parts.push(`Reason: ${d.reason}`);
  if (d.from && d.to) parts.push(`${d.from} → ${d.to}`);
  if (d.role) parts.push(`role ${ROLES[d.role]?.label || d.role}`);
  if (d.authority) parts.push(`level ${AUTHORITIES[d.authority]?.label || d.authority}`);
  if (d.status) parts.push(d.status);
  if (d.previousAuthority) parts.push(`was ${AUTHORITIES[d.previousAuthority]?.label || d.previousAuthority}`);
  return parts.join(' · ');
}

/* ---------------------------------------------------------------------- */
/* Dialogs                                                                 */
/* ---------------------------------------------------------------------- */

function formDialog({ id, title, subtitle, fields, submitLabel, tone = 'primary', onSubmit }) {
  const dialog = openModal({
    title,
    subtitle,
    body: html`<form class="form" id="${id}" novalidate>${formErrorBanner()}${fields}</form>`,
    footer: html`<button class="btn btn--ghost" type="button" data-modal-close>Cancel</button><button class="btn btn--${tone}" type="submit" form="${id}" data-submit>${submitLabel}</button>`,
  });
  const form = $(`#${id}`, dialog.element);
  const submit = $('[data-submit]', dialog.element);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    setBusy(submit, true, submitLabel);
    try {
      await onSubmit(form, dialog);
    } catch (error) {
      setBusy(submit, false, submitLabel);
      applyServerError(form, error);
    }
  });
  return dialog;
}

function openRename(company, onDone) {
  formDialog({
    id: 'rename-form',
    title: `Rename ${company.name}`,
    subtitle: 'Staff type the company’s name to sign in, so tell the company about the new name. It must be unique on FIE.',
    fields: field({ name: 'name', label: 'Company name', control: html`<input class="input" name="name" maxlength="120" value="${company.name}" required>` }),
    submitLabel: 'Rename',
    async onSubmit(form, dialog) {
      const name = form.elements.name.value.trim();
      if (name.length < 2) throw Object.assign(new Error('Use 2 to 120 characters.'), { field: 'name' });
      await repo.pilotAdmin.renameCompany(company.id, name);
      dialog.close();
      toast({ tone: 'success', title: 'Company renamed', text: `${company.name} is now ${name}.` });
      onDone();
    },
  });
}

async function openHistory(company) {
  const dialog = openModal({ title: `${company.name} · history`, subtitle: 'Pending invitations and every recorded action in this company.', size: 'wide', body: html`<p class="meta">Loading…</p>`, footer: html`<button class="btn btn--primary" type="button" data-modal-close>Close</button>` });
  try {
    const [detail, list] = await Promise.all([repo.pilotAdmin.companyDetail(company.id), repo.pilotAdmin.activity({ companyId: company.id, limit: 200 })]);
    mount($('.modal__body', dialog.element), html`
      <h3 class="card__title" style="margin:0 0 8px">Invitations not yet accepted</h3>
      ${detail.invites?.length ? html`<ul class="admin-feed">${detail.invites.map((i) => html`<li><span class="admin-feed__what">${i.email}</span><span class="meta">${AUTHORITIES[i.authority]?.label || i.authority || ''} · ${ROLES[i.role]?.label || i.role} · invited ${timeAgo(i.invitedAt)}</span></li>`)}</ul>` : html`<p class="meta">None.</p>`}
      <h3 class="card__title" style="margin:20px 0 8px">History</h3>
      ${list.length ? html`<ul class="admin-feed">${list.map((a) => html`<li>
        <span class="admin-feed__what">${ACTIONS[a.action] || a.action}${a.target ? html` · <strong>${a.target}</strong>` : ''}</span>
        <span class="meta">${a.actor} · ${date(a.at)} (${timeAgo(a.at)})${detailText(a) ? ` · ${detailText(a)}` : ''}</span></li>`)}</ul>` : html`<p class="meta">Nothing recorded yet.</p>`}`);
  } catch (e) {
    mount($('.modal__body', dialog.element), html`<p class="text-danger">Couldn’t load: ${e.message}</p>`);
  }
}

function openExport(company, onDone, { backup = false } = {}) {
  formDialog({
    id: 'export-form',
    title: backup ? `Download a backup of ${company.name}` : `Export ${company.name}’s data?`,
    subtitle: backup
      ? 'Saves everything in this company as one file, so a copy exists outside FIE’s database. Keep it somewhere private (it holds tenants’ personal information). To put it back, see “Backups and restores” in the operations guide.'
      : 'Downloads everything in this company (properties, tenants, leases, payments, people) as one file. It holds personal information: keep it safe and delete it when you’re done.',
    fields: field({ name: 'reason', label: 'Why', hint: 'Required. Recorded with your name in this company’s history, which its CEO can see. For example: “The CEO asked for a copy of their data.”', control: html`<textarea class="input" name="reason" rows="3" maxlength="500" required>${backup ? 'Off-site backup copy kept by FIE.' : ''}</textarea>` }),
    submitLabel: 'Download',
    async onSubmit(form, dialog) {
      const reason = form.elements.reason.value.trim();
      if (reason.length < 10) throw Object.assign(new Error('Write why (at least 10 characters).'), { field: 'reason' });
      const data = await repo.pilotAdmin.exportCompany(company.id, reason);
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `fie-${backup ? 'backup-' : ''}${fileSlug(company.name)}-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      dialog.close();
      toast({ tone: 'success', title: backup ? 'Backup downloaded' : 'Export downloaded', text: 'Recorded in the company’s history.' });
      onDone();
    },
  });
}

function openAddDeveloper(onDone) {
  formDialog({
    id: 'developer-form',
    title: 'Add a developer',
    subtitle: 'They get full access to the FIE Console. Use an email that isn’t in any company.',
    fields: field({ name: 'email', label: 'Their email', hint: 'If they have no FIE account yet, you get a one-time link to send them so they can choose a password.', control: html`<input class="input" name="email" type="email" autocomplete="off" required>` }),
    submitLabel: 'Add developer',
    async onSubmit(form, dialog) {
      const r = await repo.pilotAdmin.addDeveloper(form.elements.email.value.trim());
      dialog.close();
      if (r.link) openResetLinkDialog({ name: r.email, email: r.email, link: r.link, invite: true });
      else toast({ tone: 'success', title: 'Developer added', text: `${r.email} can sign in at /admin with their existing password.` });
      onDone();
    },
  });
}

function openInvite(onDone) {
  formDialog({
    id: 'invite-form',
    title: 'Add someone to the access list',
    subtitle: 'They can sign in and explore the demo company.',
    fields: html`
      ${field({ name: 'email', label: 'Email', control: html`<input class="input" name="email" type="email" autocomplete="off" required>` })}
      ${field({ name: 'note', label: 'Note (optional)', control: html`<input class="input" name="note" maxlength="200" placeholder="e.g. company name, city">` })}`,
    submitLabel: 'Add',
    async onSubmit(form, dialog) {
      const r = await repo.pilotAdmin.invite(form.elements.email.value, form.elements.note.value);
      dialog.close();
      if (r.link) { openResetLinkDialog({ name: form.elements.email.value.trim(), email: form.elements.email.value.trim(), link: r.link, invite: true }); onDone(); return; }
      toast({
        tone: 'success',
        title: 'Added',
        text: r.emailed ? 'The invitation email is on its way.' : r.reason === 'already_registered' ? 'They already have an account and can sign in now.' : 'They’re on the list, but no email was sent: check the email settings (see the operations guide).',
      });
      onDone();
    },
  });
}

async function openBackups(company, onDone) {
  let list = [];
  try { list = await repo.pilotAdmin.listBackups(company.id); } catch (e) { toast({ title: 'Couldn’t load backups', text: e.message, tone: 'danger' }); return; }
  const REASON = { automatic: 'Automatic', manual: 'Manual', imported: 'Imported from an off-site backup', 'before reset': 'Before demo reset', 'before restore': 'Before a restore' };
  const dialog = openModal({
    title: `Backups · ${company.name}`,
    subtitle: 'Automatic restore points are taken at most every 6 hours while the company is in use and kept for 30 days. Restoring keeps a copy of the current data first.',
    body: html`
      ${list.length ? html`<ul class="list" style="display:grid;gap:8px;list-style:none;padding:0;margin:0">${list.map((b) => html`
        <li class="setting-row"><div><div class="setting-row__title">${date(b.takenAt)} · ${timeAgo(b.takenAt)}</div><div class="setting-row__text">${REASON[b.reason] || b.reason} · version ${b.version} · ${number(b.sizeKb)} KB</div></div>
        <button class="btn btn--secondary btn--sm" type="button" data-restore="${b.id}">Restore</button></li>`)}</ul>` : html`<p class="muted">No backups yet.</p>`}`,
    footer: html`<button class="btn btn--ghost" type="button" data-modal-close>Close</button><button class="btn btn--secondary" type="button" data-backup-download>${icon('download', 14)} Download a copy</button><button class="btn btn--primary" type="button" data-backup-now>Back up now</button>`,
  });
  dialog.element.addEventListener('click', async (event) => {
    if (event.target.closest('[data-backup-download]')) {
      dialog.close();
      openExport(company, onDone, { backup: true });
      return;
    }
    if (event.target.closest('[data-backup-now]')) {
      try { await repo.pilotAdmin.backupNow(company.id); toast({ title: 'Backup taken', tone: 'success' }); dialog.close(); onDone(); } catch (e) { toast({ title: 'Backup failed', text: e.message, tone: 'danger' }); }
    }
    const restore = event.target.closest('[data-restore]');
    if (restore) {
      const ok = await confirmDialog({ title: 'Restore this backup?', text: `${company.name} will go back to this point. Anyone using it will be asked to reload. The current data is kept as a backup first, so this can be undone.`, confirmLabel: 'Restore', tone: 'danger' });
      if (!ok) return;
      try { await repo.pilotAdmin.restoreBackup(Number(restore.dataset.restore)); toast({ title: 'Restored', text: 'Ask the company’s users to reload.', tone: 'success' }); dialog.close(); onDone(); } catch (e) { toast({ title: 'Restore failed', text: e.message, tone: 'danger' }); }
    }
  });
}

/**
 * Appoint a new CEO (e.g. the only CEO has died or can no longer act). Only
 * after seeing proof; the reason goes into the company's history.
 */
function openMakeCeoDialog({ companyId, userId, name, company, ceos, onDone }) {
  const current = ceos.map((m) => personName(m));
  formDialog({
    id: 'make-ceo-form',
    title: `Make ${name} a CEO of ${company}?`,
    subtitle: 'For when the company has no CEO who can act, for example after a death. Do this only after you have seen proof.',
    fields: html`
      <p class="muted">${name} gets full control of ${company}, like any CEO. ${current.length ? html`The current CEO${current.length > 1 ? 's' : ''} (${current.join(', ')}) keep${current.length > 1 ? '' : 's'} their access: use <strong>Suspend</strong> next to them afterwards if they should no longer sign in. Their past work is kept as it is.` : ''}</p>
      ${field({ name: 'reason', label: 'Why, and what proof you saw', hint: 'Written to the company’s history with your name. For example: “CEO passed away; death certificate seen, request from the family and the board.”', control: html`<textarea class="input" name="reason" rows="3" maxlength="500" required></textarea>` })}`,
    submitLabel: 'Make CEO',
    tone: 'danger',
    async onSubmit(form, dialog) {
      const reason = form.elements.reason.value.trim();
      if (reason.length < 10) throw Object.assign(new Error('Write why (at least 10 characters), for example what proof you saw.'), { field: 'reason' });
      await repo.pilotAdmin.makeCeo(companyId, userId, reason);
      dialog.close();
      toast({ tone: 'success', title: `${name} is now a CEO`, text: 'They see the change the next time they open FIE.' });
      onDone();
    },
  });
}

/** Trial dates from migration 0015, added to each company (ignored before it runs). */
async function withTrials(overview) {
  try {
    const trials = await repo.pilotAdmin.trials();
    overview.companies = overview.companies.map((c) => (trials[c.id] ? { ...c, ...trials[c.id] } : c));
  } catch { /* before migration 0015 */ }
  return overview;
}

const daysLeft = (until) => Math.ceil((new Date(until) - Date.now()) / 86400000);
const TRIAL_DAYS = 15;

function trialBadge(c) {
  if (c.disabledReason === 'trial_ended') return badge('Trial ended · locked', 'danger');
  if (!c.trialUntil) return '';
  const n = daysLeft(c.trialUntil);
  return badge(n > 0 ? `Trial · ${n} ${n === 1 ? 'day' : 'days'} left` : 'Trial ending', n <= 3 ? 'warning' : 'info');
}

function requestKindBadge(r) {
  if (r.kind === 'demo') return badge(`Demo · ${TRIAL_DAYS}-day trial`, 'info');
  return badge(r.upgrade_company ? 'Purchase · upgrades a trial' : 'Purchase', 'success');
}

function requestKindNote(r) {
  if (r.kind === 'demo') return `This is a demo request: a free ${TRIAL_DAYS}-day trial, not a purchase. Approving creates their company as a trial; it locks on day ${TRIAL_DAYS + 1} until they buy FIE (nothing is deleted). You can add days or turn it to full use from Companies.`;
  if (r.upgrade_company) return 'This is a purchase from the CEO of a trial company. Approve once they have paid: their trial company turns to full use, with everything they entered. No second company is created.';
  return 'This is a purchase request (Request access): approving creates their company on full use. Approve once payment is agreed.';
}

/** What it means that a request's email already has an FIE account. */
function accountNote(r) {
  const a = r.account;
  const where = a.developer ? ' It is an FIE developer account.' : a.companies.length ? ` It is already in ${a.companies.join(', ')}.` : ' It is not in any company yet (e.g. an earlier test or request).';
  return `${r.email} already has an FIE account, so no invitation email is sent.${where} When you approve, FIE shows you a link to send them so they can set a new password and open the new company.`;
}

/** Approve a registration request: create the company and invite its CEO. */
function openApprove(request, onDone) {
  if (!request) return;
  formDialog({
    id: 'approve-form',
    title: request.upgrade_company ? `Turn ${request.company_name}'s trial to full use?` : request.kind === 'demo' ? `Approve a ${TRIAL_DAYS}-day trial for ${request.company_name}?` : `Approve ${request.company_name}?`,
    subtitle: `${requestKindNote(request)}${request.account && !request.upgrade_company ? ` ${accountNote(request)}` : request.upgrade_company ? '' : ` FIE creates the company with ${request.ceo_name} as its CEO and gives ${request.email} a way to choose a password.`}${request.kind === 'demo' ? ` The trial ends on ${date(new Date(Date.now() + TRIAL_DAYS * 86400000).toISOString().slice(0, 10))}.` : ''}`,
    fields: request.upgrade_company ? html`` : field({ name: 'companyName', label: 'Company name', hint: 'Staff type this name to sign in. Correct it if needed (it must be unique on FIE).', control: html`<input class="input" name="companyName" maxlength="120" value="${request.company_name}" required>` }),
    submitLabel: request.upgrade_company ? 'Approve: full use' : request.kind === 'demo' ? 'Approve trial and invite' : 'Approve and invite',
    async onSubmit(form, dialog) {
      const name = form.elements.companyName?.value.trim() || request.company_name;
      const r = await repo.pilotAdmin.approve(request.id, name);
      dialog.close();
      if (r.upgraded) { toast({ tone: 'success', title: `${request.company_name} is on full use`, text: 'Their trial company opens again with everything in it. Let them know they can sign in.' }); onDone(); return; }
      if (r.link) openResetLinkDialog({ name: request.ceo_name, email: request.email, link: r.link, invite: !r.existingAccount, note: r.existingAccount ? `${request.email} already had an FIE account, so no email was sent. ${name} is now in their account: send them this link to set a new password and sign in.` : '' });
      else toast({ tone: 'success', title: `${name} approved`, text: r.emailed ? `An invitation is on its way to ${request.email}.` : `${request.email} already has an FIE account: the company appears when they sign in.` });
      onDone();
    },
  });
}

/** Reject a registration request, with an optional note. */
function openReject(request, onDone) {
  if (!request) return;
  formDialog({
    id: 'reject-form',
    title: `Reject ${request.company_name}?`,
    subtitle: 'Nothing is created. The request stays in the list as rejected. Let them know yourself if you’d like to.',
    fields: field({ name: 'note', label: 'Reason', optional: true, control: html`<input class="input" name="note" maxlength="500" placeholder="e.g. Not a property company">` }),
    submitLabel: 'Reject',
    tone: 'danger',
    async onSubmit(form, dialog) {
      await repo.pilotAdmin.reject(request.id, form.elements.note.value.trim());
      dialog.close();
      toast({ tone: 'success', title: 'Request rejected' });
      onDone();
    },
  });
}

/**
 * Team & access: everyone with an FIE account at the organisation, their
 * role and property clearance, and what each role can reach. Owners and
 * portfolio managers add mini accounts and change roles here.
 */

import { html, mount, delegate, createCleanup, $ } from '../utils/dom.js';
import { number, timeAgo, pluralize } from '../utils/format.js';
import * as repo from '../services/repository.js';
import { icon } from '../components/icons.js';
import { avatar, badge, emptyState, cardHead } from '../components/ui.js';
import { openMemberForm, openRoleAccessDialog, accessList } from '../components/teamForms.js';
import { isPublicDemo } from '../services/environment.js';

const GROUP_ORDER = ['leadership', 'administration', 'facilities', 'other'];

export default async function teamPage(ctx) {
  const { orgId } = ctx;
  const [team, catalog] = await Promise.all([repo.listTeam(orgId), repo.listRoles()]);
  const manage = repo.can('team', 'manage');
  let q = ctx.query.q || '';
  let roleFilter = catalog.roles.some((r) => r.id === ctx.query.role) ? ctx.query.role : 'all';

  const active = team.filter((m) => m.status === 'active');
  const scoped = active.filter((m) => m.scope === 'assigned');
  const signedIn = team.filter((m) => m.lastSignInAt);

  const memberRow = (m) => html`
    <li class="member-row ${m.status === 'suspended' ? 'member-row--suspended' : ''}">
      <a class="member-row__link" href="#/team/${m.id}">
        ${avatar(m.name, { size: 'lg', photo: m.photo })}
        <span class="member-row__body">
          <span class="member-row__name">${m.name}${m.isYou ? html` <span class="meta">(you)</span>` : ''}</span>
          <span class="member-row__sub">${[m.jobTitle, m.staffId].filter(Boolean).join(' · ')}</span>
        </span>
        <span class="member-row__role">${badge(m.authorityLabel, ['ceo', 'leadership', 'administrator'].includes(m.authority) ? 'accent' : '')} <span class="meta">${m.roleLabel}</span></span>
        <span class="member-row__scope">
          ${icon(m.scope === 'assigned' ? 'pin' : 'building', 14)}
          <span>${m.scope === 'assigned' && m.properties.length ? m.properties.map((p) => p.name).join(', ') : m.clearanceLabel}</span>
        </span>
        <span class="member-row__end">
          ${m.status === 'suspended' ? badge('Suspended', 'danger') : m.locked ? badge('Locked', 'danger') : m.signIn === 'pin' && repo.isCloud && !m.pinSet ? badge('PIN not set', 'warning') : html`<span class="meta">${m.lastSignInAt ? `Signed in ${timeAgo(m.lastSignInAt)}` : 'Not signed in yet'}</span>`}
          ${icon('chevronRight', 16)}
        </span>
      </a>
    </li>`;

  const results = () => {
    const needle = q.trim().toLowerCase();
    const rows = team
      .filter((m) => roleFilter === 'all' || m.role === roleFilter)
      .filter((m) => !needle || `${m.name} ${m.staffId || ''} ${m.email} ${m.jobTitle} ${m.roleLabel} ${m.properties.map((p) => p.name).join(' ')}`.toLowerCase().includes(needle));
    if (!rows.length) return html`<div class="card">${emptyState({ iconName: 'users', title: 'No one matches', text: 'Try another name, role or property.' })}</div>`;
    return GROUP_ORDER
      .map((g) => ({ g, rows: rows.filter((m) => (m.group || 'other') === g) }))
      .filter(({ rows: list }) => list.length)
      .map(({ g, rows: list }) => html`
        <article class="card card--flush team-group">
          ${cardHead(catalog.groups[g], html`<span class="meta">${pluralize(list.length, 'person', 'people')}</span>`)}
          <ul class="member-list">${list.map(memberRow)}</ul>
        </article>`);
  };

  const addMember = () => openMemberForm({ orgId, onSaved: (m) => ctx.navigate(`#/team/${m.id}`) });

  return {
    title: 'Team & access',
    breadcrumbs: [{ label: 'Overview', href: '#/' }, { label: 'Team & access' }],
    actions: manage ? [{ id: 'cards', label: 'Print ID cards', icon: 'print' }, { id: 'add-member', label: 'Add team member', icon: 'userPlus', variant: 'primary' }] : [],
    onAction(id) { if (id === 'add-member') addMember(); if (id === 'cards') location.hash = '#/team/all/card'; },
    html: html`
      <section class="page-head">
        <div>
          <p class="page-head__meta">${pluralize(active.length, 'active account')}${repo.isCloud || isPublicDemo ? '' : ' · G29’s published team, with demonstration roles'}</p>
          <h1 class="display page-head__title">Team &amp; access</h1>
          <p class="page-head__lede">Mini accounts for the team. Each person’s role decides what they can open and change; their clearance decides which properties they see.</p>
        </div>
      </section>

      <div class="summary-row" data-swipe="tiles" data-swipe-label="Team summary">
        <div class="card stat-tile"><div class="stat-tile__label">Active accounts</div><div class="stat-tile__value figure num">${number(active.length)}</div><div class="stat-tile__note">${number(team.length - active.length)} suspended</div></div>
        <div class="card stat-tile"><div class="stat-tile__label">Manage people</div><div class="stat-tile__value figure num">${number(active.filter((m) => ['ceo', 'leadership', 'administrator', 'assistant'].includes(m.authority)).length)}</div><div class="stat-tile__note">CEOs, leadership, administrators &amp; assistants</div></div>
        <div class="card stat-tile"><div class="stat-tile__label">Property-limited</div><div class="stat-tile__value figure num">${number(scoped.length)}</div><div class="stat-tile__note">see only their properties</div></div>
        <div class="card stat-tile"><div class="stat-tile__label">Have signed in</div><div class="stat-tile__value figure num">${number(signedIn.length)}</div><div class="stat-tile__note">in this browser</div></div>
      </div>

      <div class="toolbar">
        <label class="input-icon" style="flex:1 1 240px;max-width:340px">
          ${icon('search', 16)}<span class="sr-only">Search the team</span>
          <input class="input" type="search" placeholder="Name, role or property" value="${q}" data-filter>
        </label>
        <select class="input" style="width:auto" data-role aria-label="Role">
          <option value="all">All roles</option>
          ${catalog.roles.map((r) => html`<option value="${r.id}" ${r.id === roleFilter ? 'selected' : ''}>${r.label}</option>`)}
        </select>
        ${manage ? html`<button class="btn btn--primary btn--sm toolbar__end" type="button" data-action="add-member">${icon('userPlus', 15)} Add team member</button>` : ''}
      </div>

      <div class="stack gap-4" data-results>${results()}</div>

      <section class="section" aria-labelledby="levels-title">
        <div class="section__head">
          <div>
            <h2 class="section__title" id="levels-title">Levels</h2>
            <p class="section__sub">Who can add and manage people. Each person also has a job role, below, for what they can use.</p>
          </div>
        </div>
        <div class="role-grid" data-swipe data-swipe-label="Levels">
          ${catalog.authorities.map((a) => html`
            <article class="card role-summary">
              <div class="role-summary__head">
                <h3 class="card__title">${a.label}</h3>
                <span class="meta">${pluralize(active.filter((m) => m.authority === a.id).length, 'person', 'people')}</span>
              </div>
              <p class="muted role-summary__blurb">${a.blurb}</p>
            </article>`)}
        </div>
      </section>

      <section class="section" aria-labelledby="roles-title">
        <div class="section__head">
          <div>
            <h2 class="section__title" id="roles-title">Job roles</h2>
            <p class="section__sub">What each role can open and change. “View only” means they can look but not change anything.${repo.canEditRoles() ? ' As CEO or Leadership you can change this for your company.' : ''}</p>
          </div>
        </div>
        <div class="role-grid" data-swipe data-swipe-label="Roles">
          ${catalog.roles.map((r) => html`
            <article class="card role-summary">
              <div class="role-summary__head">
                <h3 class="card__title">${r.label}</h3>
                <span class="meta">${pluralize(active.filter((m) => m.role === r.id).length, 'person', 'people')}</span>
              </div>
              <p class="muted role-summary__blurb">${r.blurb}</p>
              ${r.customised ? html`<p>${badge('Changed for your company', 'accent')}</p>` : ''}
              <p class="role-summary__scope">${icon(r.scope === 'assigned' ? 'pin' : 'building', 14)} ${r.scope === 'assigned' ? 'Only the properties they’re in charge of' : 'All properties'}</p>
              ${accessList(r.access, catalog)}
              ${repo.canEditRole(r.id) ? html`<button class="btn btn--secondary btn--sm" type="button" data-edit-role="${r.id}">${icon('edit', 14)} Edit what they can do</button>` : ''}
            </article>`)}
        </div>
      </section>

      <div class="notice" style="margin-top:var(--space-5)">${icon('shield', 16)}<span>${repo.isCloud ? 'Only people listed here can open this company’s workspace; FIE’s server checks every sign-in and save. Staff sign in with the company’s name, their name and their own PIN; others by email. A level decides who someone can manage, a job role what they can change, and clearance which properties they see.' : 'Demonstration: accounts and access rules live in this browser, so they shape what each person sees but are not security. With Supabase each person gets an email invitation and the database enforces their role and properties (Row Level Security).'}</span></div>`,
    mount(root) {
      const cleanup = createCleanup();
      const out = $('[data-results]', root);
      const rerender = () => mount(out, results());
      cleanup.add(delegate(root, 'input', '[data-filter]', (_e, el) => { q = el.value; ctx.setQuery({ q: q || null }); rerender(); }));
      cleanup.add(delegate(root, 'change', '[data-role]', (_e, el) => { roleFilter = el.value; ctx.setQuery({ role: roleFilter === 'all' ? null : roleFilter }); rerender(); }));
      cleanup.add(delegate(root, 'click', '[data-action="add-member"]', addMember));
      cleanup.add(delegate(root, 'click', '[data-edit-role]', (_e, el) => openRoleAccessDialog({ role: el.dataset.editRole, onSaved: () => ctx.reload() })));
      return cleanup.run;
    },
  };
}

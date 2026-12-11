/**
 * Pilot administration (cloud mode, pilot admins only).
 *
 * Deliberately simple. Shows who is on the pilot, each company's size and
 * activity, feedback, errors and backups. Admins see COUNTS of a company's
 * records, never the records themselves: the database gives them nothing
 * else (see admin_overview()).
 */

import { html, mount, delegate, createCleanup, $ } from '../utils/dom.js';
import { timeAgo, date, pluralize, number } from '../utils/format.js';
import * as repo from '../services/repository.js';
import { icon } from '../components/icons.js';
import { badge, emptyState, cardHead } from '../components/ui.js';
import { toast } from '../components/toast.js';
import { openModal, confirmDialog } from '../components/modal.js';
import { field, setBusy, applyServerError, formErrorBanner } from '../components/formKit.js';
import { openResetLinkDialog, openSetupCodeDialog } from '../components/teamForms.js';

const TABS = { requests: 'Requests', companies: 'Companies', access: 'Pilot access', feedback: 'Feedback', errors: 'Errors' };
const FEEDBACK_STATUS = { new: ['New', 'warning'], reviewing: ['Reviewing', ''], planned: ['Planned', 'accent'], fixed: ['Fixed', 'success'], closed: ['Closed', ''] };

export default async function pilotAdminPage(ctx) {
  const admin = repo.pilotAdmin;
  let overview = await admin.overview();
  let tab = TABS[ctx.query.tab] ? ctx.query.tab : (overview.pendingRequests ? 'requests' : 'companies');
  let requests = null;
  let feedback = null;
  let events = null;

  const memberEmail = (userId) => {
    for (const c of overview.companies) { const m = c.members.find((x) => x.userId === userId); if (m) return m.name || m.email || 'Team member'; }
    return 'Unknown';
  };

  const companiesView = () => {
    const list = overview.companies;
    if (!list.length) return html`<div class="card">${emptyState({ iconName: 'building', title: 'No companies yet', text: 'Companies appear here when pilot participants create them.' })}</div>`;
    return list.map((c) => html`
      <article class="card" data-company="${c.id}">
        ${cardHead(html`${c.name} ${c.isDemo ? badge('Demo', 'warning') : ''} ${c.status === 'disabled' ? badge('Disabled', 'danger') : ''}`, html`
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
                <td>${m.name || m.email || 'Team member'}<span class="table__sub">${m.signIn === 'pin' ? 'PIN sign-in' : m.email || ''}</span></td><td>${m.authority || ''} · ${m.role}</td>
                <td>${m.status === 'active' ? badge('Active', 'success') : badge('Suspended', 'danger')}</td>
                <td class="table__actions">${m.status !== 'active' ? '' : m.signIn === 'pin'
                  ? html`<button class="btn btn--ghost btn--sm" type="button" data-act="setup-link" data-id="${c.id}" data-user="${m.userId}" data-name="${m.name || 'Team member'}" data-company="${c.name}">New setup link</button>`
                  : html`<button class="btn btn--ghost btn--sm" type="button" data-act="reset-link" data-id="${c.id}" data-user="${m.userId}">Reset link</button>`}${m.status === 'active' && m.authority !== 'ceo' ? html`<button class="btn btn--ghost btn--sm" type="button" data-act="make-ceo" data-id="${c.id}" data-user="${m.userId}" data-name="${m.name || m.email || 'Team member'}" data-company="${c.name}">Make CEO</button>` : ''}<button class="btn btn--ghost btn--sm" type="button" data-act="member-status" data-id="${c.id}" data-user="${m.userId}" data-to="${m.status === 'active' ? 'suspended' : 'active'}">${m.status === 'active' ? 'Suspend' : 'Reactivate'}</button></td>
              </tr>`)}
            </tbody>
            ${c.invites ? html`<tfoot><tr><td colspan="4">${pluralize(c.invites, 'invitation')} not yet accepted</td></tr></tfoot>` : ''}
          </table>
        </div>
      </article>`);
  };

  const requestsView = () => {
    if (!requests) return html`<div class="card"><p class="meta">Loading requests…</p></div>`;
    const pending = requests.filter((r) => r.status === 'pending');
    const decided = requests.filter((r) => r.status !== 'pending');
    return html`
      ${pending.length ? pending.map((r) => html`
        <article class="card" data-request="${r.id}">
          ${cardHead(html`${r.company_name} ${badge('Waiting', 'warning')}`, html`
            <button class="btn btn--ghost btn--sm" type="button" data-act="reject" data-id="${r.id}">Reject</button>
            <button class="btn btn--primary btn--sm" type="button" data-act="approve" data-id="${r.id}">${icon('check', 14)} Approve</button>`)}
          <dl class="kv admin-counts">
            <dt>CEO</dt><dd>${r.ceo_name}</dd>
            <dt>Email</dt><dd>${r.email}</dd>
            <dt>Phone</dt><dd class="num">${r.phone || '—'}</dd>
            <dt>City</dt><dd>${r.city || '—'}</dd>
            <dt>Currency</dt><dd>${r.currency}</dd>
            <dt>Properties</dt><dd>${r.properties_estimate || '—'}</dd>
            <dt>Asked</dt><dd>${timeAgo(r.created_at)}</dd>
          </dl>
          ${r.message ? html`<p style="white-space:pre-wrap">${r.message}</p>` : ''}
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
      ${cardHead('Who may join the pilot', html`<button class="btn btn--primary btn--sm" type="button" data-act="invite">${icon('plus', 14)} Invite a participant</button>`)}
      <p class="meta">People on this list can sign in and create their own company. People they add to their company don’t need to be listed here.</p>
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
        </div>` : emptyState({ iconName: 'users', title: 'No participants yet', text: 'Invite the property managers taking part in the pilot.' })}
    </article>`;

  const feedbackView = () => {
    if (!feedback) return html`<div class="card"><p class="meta">Loading feedback…</p></div>`;
    if (!feedback.length) return html`<div class="card">${emptyState({ iconName: 'message', title: 'No feedback yet', text: 'Messages sent with “Send feedback” appear here.' })}</div>`;
    return html`<div class="card card--flush"><div class="table-wrap table-wrap--flat">
      <table class="table">
        <thead><tr><th scope="col">Date</th><th scope="col">Company</th><th scope="col">From</th><th scope="col">Type · area</th><th scope="col">Message</th><th scope="col">Status</th></tr></thead>
        <tbody>${feedback.map((f) => html`
          <tr>
            <td class="num nowrap">${date(f.created_at)}<span class="table__sub">${f.environment || ''} ${f.app_version || ''}</span></td>
            <td>${f.companies?.name || '—'}</td>
            <td>${memberEmail(f.user_id)}</td>
            <td>${repo.FEEDBACK_CATEGORIES[f.category] || f.category}<span class="table__sub">${repo.FEEDBACK_MODULES[f.module] || f.module || ''}${f.page ? ` · ${f.page}` : ''}</span></td>
            <td style="white-space:pre-wrap;max-width:46ch">${f.description}</td>
            <td><select class="input" data-act="feedback-status" data-id="${f.id}" aria-label="Status">${Object.entries(FEEDBACK_STATUS).map(([k, [label]]) => html`<option value="${k}" ${k === f.status ? 'selected' : ''}>${label}</option>`)}</select></td>
          </tr>`)}
        </tbody>
      </table></div></div>`;
  };

  const errorsView = () => {
    if (!events) return html`<div class="card"><p class="meta">Loading…</p></div>`;
    const problems = events.filter((e) => e.kind !== 'sign_in');
    if (!problems.length) return html`<div class="card">${emptyState({ iconName: 'check', title: 'No errors reported', text: 'Errors in testers’ browsers, failed saves and save conflicts appear here.' })}</div>`;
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

  const body = () => html`
    <div class="segmented" role="group" aria-label="Pilot administration" style="margin-bottom:var(--space-4);max-width:100%;overflow-x:auto">
      ${Object.entries(TABS).map(([id, label]) => html`<button class="segmented__option" type="button" aria-pressed="${id === tab}" data-tab="${id}">${label}${id === 'requests' && overview.pendingRequests ? html` <span class="badge badge--warning">${overview.pendingRequests}</span>` : ''}</button>`)}
    </div>
    <div class="stack" style="display:grid;gap:var(--space-4)">
      ${tab === 'requests' ? requestsView() : tab === 'companies' ? companiesView() : tab === 'access' ? accessView() : tab === 'feedback' ? feedbackView() : errorsView()}
    </div>`;

  const real = overview.companies.filter((c) => !c.isDemo);
  return {
    title: 'Pilot administration',
    breadcrumbs: [{ label: 'Overview', href: '#/' }, { label: 'Pilot administration' }],
    html: html`
      <div class="page-head"><div>
        <p class="page-head__meta">${pluralize(real.length, 'company', 'companies')} · ${pluralize(overview.pendingRequests || 0, 'request')} waiting</p>
        <h1 class="display">Pilot administration</h1>
      </div></div>
      <div data-admin-body>${body()}</div>`,
    mount(root) {
      const cleanup = createCleanup();
      const host = $('[data-admin-body]', root);
      const render = () => mount(host, body());
      const refresh = async () => { overview = await admin.overview(); requests = tab === 'requests' ? await admin.requests() : null; render(); };
      const load = async () => {
        try {
          if (tab === 'requests' && !requests) { requests = await admin.requests(); render(); }
          if (tab === 'feedback' && !feedback) { feedback = await admin.feedback(); render(); }
          if (tab === 'errors' && !events) { events = await admin.events(); render(); }
        } catch (e) { toast({ title: 'Couldn’t load', text: e.message, tone: 'danger' }); }
      };
      const attempt = async (fn, done) => {
        try { await fn(); if (done) toast({ title: done, tone: 'success' }); } catch (e) { toast({ title: 'That didn’t work', text: e.message, tone: 'danger' }); }
      };

      cleanup.add(delegate(root, 'click', '[data-tab]', (_e, el) => { tab = el.dataset.tab; history.replaceState(null, '', `#/pilot-admin?tab=${tab}`); render(); load(); }));
      cleanup.add(delegate(root, 'change', '[data-act="feedback-status"]', (_e, el) => attempt(async () => {
        await admin.setFeedbackStatus(el.dataset.id, el.value);
        const f = feedback.find((x) => x.id === el.dataset.id); if (f) f.status = el.value;
      }, 'Feedback updated')));
      cleanup.add(delegate(root, 'click', '[data-act]', async (_e, el) => {
        const act = el.dataset.act;
        if (act === 'company-status') {
          const disabling = el.dataset.to === 'disabled';
          if (disabling && !(await confirmDialog({ title: 'Disable this company?', text: 'Nobody in it can open it until you enable it again. Nothing is deleted.', confirmLabel: 'Disable', tone: 'danger' }))) return;
          await attempt(() => admin.setCompanyStatus(el.dataset.id, el.dataset.to), disabling ? 'Company disabled' : 'Company enabled');
          await refresh();
        }
        if (act === 'member-status') {
          await attempt(() => admin.setMemberStatus(el.dataset.id, el.dataset.user, el.dataset.to), el.dataset.to === 'active' ? 'Access restored' : 'Access suspended');
          await refresh();
        }
        if (act === 'reset-link') {
          const who = memberEmail(el.dataset.user);
          if (!(await confirmDialog({ title: `Make a password reset link for ${who}?`, text: 'For when the “Forgot password?” email can’t reach them. You send them the link yourself.', confirmLabel: 'Make a link' }))) return;
          try { openResetLinkDialog({ name: who, ...(await admin.resetLink(el.dataset.id, el.dataset.user)) }); } catch (error) { toast({ tone: 'warning', title: 'No link made', text: error.message }); }
        }
        if (act === 'make-ceo') {
          openMakeCeoDialog({ companyId: el.dataset.id, userId: el.dataset.user, name: el.dataset.name, company: el.dataset.company, ceos: overview.companies.find((x) => x.id === el.dataset.id)?.members.filter((m) => m.status === 'active').filter((m) => m.authority === 'ceo') || [], onDone: refresh });
        }
        if (act === 'setup-link') {
          const who = el.dataset.name;
          if (!(await confirmDialog({ title: `Make a new setup link for ${who}?`, text: `For a forgotten PIN, or if someone else used their first link. ${who}’s old PIN and any old link stop working, and anyone signed in as them is signed out straight away. You send them the new link yourself.`, confirmLabel: 'Make a new link' }))) return;
          try { openSetupCodeDialog({ name: who, company: el.dataset.company, ...(await admin.newSetupCode(el.dataset.id, el.dataset.user)) }); } catch (error) { toast({ tone: 'warning', title: 'No link made', text: error.message }); }
        }
        if (act === 'access') {
          await attempt(() => admin.setAccess(el.dataset.email, el.dataset.to), el.dataset.to === 'active' ? 'Participant allowed' : 'Participant disabled');
          await refresh();
        }
        if (act === 'invite') openInvite(refresh);
        if (act === 'approve') openApprove(requests.find((r) => r.id === el.dataset.id), refresh);
        if (act === 'reject') openReject(requests.find((r) => r.id === el.dataset.id), refresh);
        if (act === 'backups') openBackups(overview.companies.find((c) => c.id === el.dataset.id), refresh);
      }));
      load();
      return cleanup.run;
    },
  };
}

function openInvite(onDone) {
  const dialog = openModal({
    title: 'Invite a participant',
    subtitle: 'They’ll get an email to set a password, then create their company.',
    body: html`<form class="form" id="invite-form" novalidate>
      ${formErrorBanner()}
      ${field({ name: 'email', label: 'Email', control: html`<input class="input" name="email" type="email" autocomplete="off" required>` })}
      ${field({ name: 'note', label: 'Note (optional)', control: html`<input class="input" name="note" maxlength="200" placeholder="e.g. company name, city">` })}
    </form>`,
    footer: html`<button class="btn btn--ghost" type="button" data-modal-close>Cancel</button><button class="btn btn--primary" type="submit" form="invite-form" data-submit>Send invitation</button>`,
  });
  const form = $('#invite-form', dialog.element);
  const submit = $('[data-submit]', dialog.element);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    setBusy(submit, true, 'Send invitation');
    try {
      const r = await repo.pilotAdmin.invite(form.elements.email.value, form.elements.note.value);
      dialog.close();
      if (r.link) { openResetLinkDialog({ name: form.elements.email.value.trim(), email: form.elements.email.value.trim(), link: r.link, invite: true }); onDone(); return; }
      toast({
        tone: 'success',
        title: 'Participant added',
        text: r.emailed ? 'The invitation email is on its way.' : r.reason === 'already_registered' ? 'They already have an account and can sign in now.' : 'They’re on the list, but no email was sent: check the email settings (see the operations guide).',
      });
      onDone();
    } catch (error) {
      setBusy(submit, false, 'Send invitation');
      applyServerError(form, error);
    }
  });
}

async function openBackups(company, onDone) {
  if (!company) return;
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
    footer: html`<button class="btn btn--ghost" type="button" data-modal-close>Close</button><button class="btn btn--primary" type="button" data-backup-now>Back up now</button>`,
  });
  dialog.element.addEventListener('click', async (event) => {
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
 * after seeing proof; the reason goes into the company's audit log.
 */
function openMakeCeoDialog({ companyId, userId, name, company, ceos, onDone }) {
  const current = ceos.map((m) => m.name || m.email || 'Team member');
  const dialog = openModal({
    title: `Make ${name} a CEO of ${company}?`,
    subtitle: 'For when the company has no CEO who can act, for example after a death. Do this only after you have seen proof.',
    body: html`<form class="form" id="make-ceo-form" novalidate>
      ${formErrorBanner()}
      <p class="muted">${name} gets full control of ${company}, like any CEO. ${current.length ? html`The current CEO${current.length > 1 ? 's' : ''} (${current.join(', ')}) keep${current.length > 1 ? '' : 's'} their access: use <strong>Suspend</strong> next to them afterwards if they should no longer sign in. Their past work is kept as it is.` : ''}</p>
      ${field({ name: 'reason', label: 'Why, and what proof you saw', hint: 'Written to the company’s audit log with your name. For example: “CEO passed away; death certificate seen, request from the family and the board.”', control: html`<textarea class="input" name="reason" rows="3" maxlength="500" required></textarea>` })}
    </form>`,
    footer: html`<button class="btn btn--ghost" type="button" data-modal-close>Cancel</button><button class="btn btn--danger" type="submit" form="make-ceo-form" data-submit>Make CEO</button>`,
  });
  const form = $('#make-ceo-form', dialog.element);
  const submit = $('[data-submit]', dialog.element);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const reason = form.elements.reason.value.trim();
    if (reason.length < 10) { applyServerError(form, { field: 'reason', message: 'Write why (at least 10 characters), for example what proof you saw.' }); return; }
    setBusy(submit, true, 'Make CEO');
    try {
      await repo.pilotAdmin.makeCeo(companyId, userId, reason);
      dialog.close();
      toast({ tone: 'success', title: `${name} is now a CEO`, text: 'They see the change the next time they open FIE.' });
      onDone();
    } catch (error) {
      setBusy(submit, false, 'Make CEO');
      applyServerError(form, error);
    }
  });
}

/** Approve a registration request: create the company and invite its CEO. */
function openApprove(request, onDone) {
  if (!request) return;
  const dialog = openModal({
    title: `Approve ${request.company_name}?`,
    subtitle: `FIE creates the company with ${request.ceo_name} as its CEO and emails ${request.email} a link to choose a password.`,
    body: html`<form class="form" id="approve-form" novalidate>
      ${formErrorBanner()}
      ${field({ name: 'companyName', label: 'Company name', hint: 'Staff type this name to sign in. Correct it if needed (it must be unique on FIE).', control: html`<input class="input" name="companyName" maxlength="120" value="${request.company_name}" required>` })}
    </form>`,
    footer: html`<button class="btn btn--ghost" type="button" data-modal-close>Cancel</button><button class="btn btn--primary" type="submit" form="approve-form" data-submit>Approve and invite</button>`,
  });
  const form = $('#approve-form', dialog.element);
  const submit = $('[data-submit]', dialog.element);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    setBusy(submit, true, 'Approve and invite');
    try {
      const r = await repo.pilotAdmin.approve(request.id, form.elements.companyName.value.trim());
      dialog.close();
      if (r.link) {
        openModal({
          title: 'Approved: send this link yourself',
          subtitle: `The invitation email couldn’t be sent. Send ${request.ceo_name} this one-time link privately (it lets them choose a password).`,
          body: html`<p class="setup-code__link" style="overflow-wrap:anywhere">${r.link}</p>`,
          footer: html`<button class="btn btn--primary" type="button" data-modal-close>Done</button>`,
        });
      } else {
        toast({ tone: 'success', title: `${form.elements.companyName.value.trim()} approved`, text: r.emailed ? `An invitation is on its way to ${request.email}.` : `${request.email} already has an FIE account: the company appears when they sign in.` });
      }
      onDone();
    } catch (error) {
      setBusy(submit, false, 'Approve and invite');
      applyServerError(form, error);
    }
  });
}

/** Reject a registration request, with an optional note. */
function openReject(request, onDone) {
  if (!request) return;
  const dialog = openModal({
    title: `Reject ${request.company_name}?`,
    subtitle: 'Nothing is created. The request stays in the list as rejected. Let them know yourself if you’d like to.',
    body: html`<form class="form" id="reject-form" novalidate>
      ${formErrorBanner()}
      ${field({ name: 'note', label: 'Reason', optional: true, control: html`<input class="input" name="note" maxlength="500" placeholder="e.g. Not a property company">` })}
    </form>`,
    footer: html`<button class="btn btn--ghost" type="button" data-modal-close>Cancel</button><button class="btn btn--danger" type="submit" form="reject-form" data-submit>Reject</button>`,
  });
  const form = $('#reject-form', dialog.element);
  const submit = $('[data-submit]', dialog.element);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    setBusy(submit, true, 'Reject');
    try {
      await repo.pilotAdmin.reject(request.id, form.elements.note.value.trim());
      dialog.close();
      toast({ tone: 'success', title: 'Request rejected' });
      onDone();
    } catch (error) {
      setBusy(submit, false, 'Reject');
      applyServerError(form, error);
    }
  });
}

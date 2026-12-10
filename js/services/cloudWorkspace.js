/**
 * Company workspaces in Supabase (pilot mode).
 *
 * After sign-in, the person's company workspace is loaded into the same
 * in-memory dataset the demo uses (demoDatabase.db), so every FIE rule and
 * screen works unchanged. Each change is saved back to Supabase:
 *
 *   - saves are batched (a short pause after the last change) and the
 *     whole workspace is sent to save_workspace(), which checks the person
 *     is an active member of this company and that nobody else saved in
 *     between (version check);
 *   - if someone else did save first, nothing is overwritten: the person is
 *     asked to reload (status 'conflict');
 *   - if the connection drops, saving is retried; leaving the page while a
 *     change is unsaved asks for confirmation.
 *
 * Company records are never written to browser storage in this mode.
 */

import * as sb from './supabase.js';
import { db, replaceData, setRemoteSaver, persistence, notifyExternalChange } from './demoDatabase.js';
import { emptyWorkspace, demoWorkspace, memberRecord } from '../data/workspace.js';
import { ROLES } from '../data/team.js';
import { environment } from './environment.js';
import { config } from '../config.js';

const COMPANY_KEY = 'fie.company';
const SAVE_DELAY = 700;

const state = {
  context: null,      // my_context()
  company: null,      // { id, name, city, currency, isDemo }
  role: null,
  version: 0,
  dirty: false,
  saving: null,
  timer: null,
  retry: 0,
  listeners: new Set(),
};

/* ---------------------------------------------------------------------- */
/* Status (for the sync indicator and Settings)                            */
/* ---------------------------------------------------------------------- */

function setStatus(status, error = null) {
  persistence.status = status;
  persistence.lastError = error;
  if (status === 'saved') persistence.savedAt = new Date().toISOString();
  state.listeners.forEach((fn) => fn({ status, error }));
}
export const onSyncChange = (fn) => { state.listeners.add(fn); return () => state.listeners.delete(fn); };
export const syncStatus = () => ({ status: persistence.status, error: persistence.lastError, savedAt: persistence.savedAt, dirty: state.dirty || Boolean(state.saving) });

/* ---------------------------------------------------------------------- */
/* Context and companies                                                   */
/* ---------------------------------------------------------------------- */

export async function loadContext() {
  state.context = await sb.rpc('my_context');
  return state.context;
}
export const context = () => state.context;
export const currentCompany = () => state.company;

export function preferredCompanyId(ctx = state.context) {
  const usable = (ctx?.companies || []).filter((c) => c.status === 'active' && c.memberStatus === 'active');
  let saved = '';
  try { saved = localStorage.getItem(COMPANY_KEY) || ''; } catch { /* ignore */ }
  return (usable.find((c) => c.id === saved) || usable.find((c) => !c.isDemo) || usable[0])?.id || null;
}

export function rememberCompany(id) {
  try { localStorage.setItem(COMPANY_KEY, id); } catch { /* ignore */ }
}

const ERRORS = {
  not_on_pilot: 'Your email isn’t on the FIE pilot yet. Ask the FIE team to add it, then try again.',
  company_limit: 'You’ve reached the number of companies you can create during the pilot.',
  no_access: 'You don’t have access to this company. It may have been disabled, or your access removed.',
  workspace_conflict: 'Someone else saved changes to this company. Reload to see the latest.',
  workspace_too_large: 'This company’s data is too large to save. Contact the FIE pilot team.',
  invalid_workspace: 'The data could not be saved because it doesn’t belong to this company.',
  not_a_demo_company: 'Only a demo company can be reset.',
  last_owner: 'A company must keep at least one active owner.',
  owner_only: 'Only an owner can change another owner.',
  cannot_suspend_self: 'You can’t suspend your own account.',
  member_limit: 'A pilot company can have up to 25 people.',
  invalid_email: 'Enter a valid email address.',
  invalid_role: 'Choose a role.',
  not_signed_in: 'Your session has ended. Please sign in again.',
  invalid_request: 'That request wasn’t valid.',
  server_error: 'FIE’s server had a problem. Please try again.',
};
export const explain = (e) => ERRORS[e?.code] || e?.message || 'Something went wrong.';
const wrap = async (fn) => {
  try { return await fn(); } catch (e) { const err = new Error(explain(e)); err.code = e?.code; err.field = e?.field; throw err; }
};

/** Create a company workspace (real, or a demo copy) and return its id. */
export async function createCompany({ name, city = '', currency = 'GHS', demo = false, displayName = '' }) {
  return wrap(async () => {
    const clean = String(name || '').trim();
    if (clean.length < 2) { const e = new Error('Enter your company’s name.'); e.field = 'name'; throw e; }
    const r = await sb.rpc('create_company', { p_name: clean, p_city: city, p_currency: currency, p_is_demo: demo, p_display_name: displayName });
    rememberCompany(r.id);
    return r.id;
  });
}

/* ---------------------------------------------------------------------- */
/* Opening a workspace                                                     */
/* ---------------------------------------------------------------------- */

/** Bring the workspace's team list in line with who really has access. */
function syncTeam(data, companyId, members) {
  data.team ||= [];
  const byEmail = new Map(data.team.map((m) => [String(m.email).toLowerCase(), m]));
  const live = new Set();
  for (const s of members) {
    const email = String(s.email).toLowerCase();
    live.add(email);
    const m = byEmail.get(email);
    if (m) {
      Object.assign(m, { userId: s.userId, role: ROLES[s.role] ? s.role : m.role, status: s.status, invited: false });
      if (['owner', 'manager'].includes(m.role)) { m.scope = 'all'; m.propertyIds = []; }
    } else {
      data.team.push(memberRecord({ userId: s.userId, email, name: s.name || '', role: s.role, status: s.status }, companyId));
    }
  }
  // Anyone in the list without a real membership can't sign in.
  for (const m of data.team) {
    if (!live.has(String(m.email).toLowerCase()) && m.status === 'active' && !m.invited) m.status = 'suspended';
  }
}

/**
 * Load a company into memory. A new workspace is set up first (empty, or
 * the demo company's records). Returns { company, role }.
 */
export async function openWorkspace(companyId, owner) {
  return wrap(async () => {
    const w = await sb.rpc('load_workspace', { p_company: companyId });
    const me = (w.members || []).find((m) => m.userId === owner.userId);
    owner = { ...owner, name: owner.name || me?.name || String(owner.email).split('@')[0] };
    let data = w.data;
    let version = w.version;
    if (!data || !data.organisations?.length) {
      // First open: set the workspace up (version 0 → 1).
      const company = { ...w.company, isDemo: w.company.isDemo };
      data = w.company.isDemo ? demoWorkspace(company, owner) : emptyWorkspace(company, owner);
      version = await sb.rpc('save_workspace', { p_company: companyId, p_data: data, p_expected_version: version });
    }
    syncTeam(data, companyId, w.members || []);
    data.pendingInvites = w.invites || [];
    replaceData(data);
    state.company = w.company;
    state.role = w.role;
    state.version = version;
    state.dirty = false;
    rememberCompany(companyId);
    setRemoteSaver(scheduleSave);
    setStatus('saved');
    installUnloadGuard();
    installUpdateCheck();
    return { company: w.company, role: w.role };
  });
}

/* ---------------------------------------------------------------------- */
/* Saving                                                                  */
/* ---------------------------------------------------------------------- */

function scheduleSave() {
  if (persistence.status === 'conflict') return; // never overwrite someone else's save
  state.dirty = true;
  setStatus('saving');
  clearTimeout(state.timer);
  state.timer = setTimeout(flush, SAVE_DELAY);
}

/** Save now (also used before signing out or switching company). */
export async function flush() {
  clearTimeout(state.timer);
  if (state.saving) { await state.saving.catch(() => {}); }
  if (!state.dirty || !state.company || persistence.status === 'conflict') return;
  state.dirty = false;
  const payload = JSON.parse(JSON.stringify(db));
  delete payload.pendingInvites;
  state.saving = (async () => {
    try {
      state.version = await sb.rpc('save_workspace', { p_company: state.company.id, p_data: payload, p_expected_version: state.version });
      state.retry = 0;
      setStatus(state.dirty ? 'saving' : 'saved');
    } catch (e) {
      if (e.code === 'workspace_conflict') {
        setStatus('conflict', ERRORS.workspace_conflict);
        logEvent('save_conflict', `version ${state.version}`);
      } else if (e.code === 'no_access' || e.status === 401) {
        setStatus('error', e.code === 'no_access' ? ERRORS.no_access : 'Your session has ended. Sign in again to keep saving.');
      } else {
        state.dirty = true;
        state.retry += 1;
        setStatus('offline', e.code === 'network' ? 'Not saved yet: no connection. FIE will keep trying.' : `Not saved yet: ${e.message}`);
        if (state.retry === 3) logEvent('save_failed', e.message);
        state.timer = setTimeout(flush, Math.min(30_000, 2000 * 2 ** Math.min(state.retry, 4)));
      }
    } finally {
      state.saving = null;
    }
  })();
  await state.saving;
  if (state.dirty && persistence.status === 'saving') await flush();
}

/* ---------------------------------------------------------------------- */
/* Picking up other people's changes                                       */
/* ---------------------------------------------------------------------- */

const CHECK_EVERY = 20_000;
let checking = null;

/**
 * If someone else in the company has saved since this copy was loaded, load
 * their version in place (and redraw). Skipped while this person has changes
 * of their own on the way: those are saved first, and a clash is reported as
 * a conflict rather than silently merged.
 */
export async function checkForUpdates() {
  if (checking || !state.company || state.dirty || state.saving || persistence.status === 'conflict') return false;
  checking = (async () => {
    try {
      const rows = await sb.select('workspaces', `select=version&company_id=eq.${state.company.id}`);
      const latest = rows?.[0]?.version;
      if (typeof latest !== 'number' || latest <= state.version) return false;
      const w = await sb.rpc('load_workspace', { p_company: state.company.id });
      if (state.dirty || state.saving || !w?.data?.organisations?.length) return false; // they started editing meanwhile
      syncTeam(w.data, state.company.id, w.members || []);
      w.data.pendingInvites = w.invites || [];
      replaceData(w.data);
      state.version = w.version;
      state.role = w.role;
      notifyExternalChange('server');
      return true;
    } catch {
      return false; // offline or signed out: the save path reports those
    } finally {
      checking = null;
    }
  })();
  return checking;
}

let updateCheckInstalled = false;
function installUpdateCheck() {
  if (updateCheckInstalled || typeof window === 'undefined') return;
  updateCheckInstalled = true;
  setInterval(() => { if (document.visibilityState === 'visible') checkForUpdates(); }, CHECK_EVERY);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkForUpdates(); });
  window.addEventListener('focus', () => checkForUpdates());
}

let guardInstalled = false;
function installUnloadGuard() {
  if (guardInstalled || typeof window === 'undefined') return;
  guardInstalled = true;
  window.addEventListener('beforeunload', (event) => {
    if (state.dirty || state.saving) { event.preventDefault(); event.returnValue = ''; }
  });
}

/* ---------------------------------------------------------------------- */
/* Demo company reset                                                      */
/* ---------------------------------------------------------------------- */

export async function resetDemoCompany(owner) {
  return wrap(async () => {
    if (!state.company?.isDemo) { const e = new Error(ERRORS.not_a_demo_company); e.code = 'not_a_demo_company'; throw e; }
    const data = demoWorkspace(state.company, owner);
    state.version = await sb.rpc('reset_demo_workspace', { p_company: state.company.id, p_data: data });
    state.dirty = false;
  });
}

/* ---------------------------------------------------------------------- */
/* Team access (mirrors the Team page on the server)                       */
/* ---------------------------------------------------------------------- */

/**
 * Add someone to the open company. /api/invite checks permission as the
 * caller, records the invitation and emails them. If that function isn't
 * deployed (e.g. a plain static preview) the invitation is still recorded and
 * the person can be told to sign up / sign in with that email.
 * Resolves to { status: 'added' | 'invited', emailed: boolean, reason? }.
 */
export const inviteMember = (email, role) => wrap(async () => {
  const sent = await sb.callServer('/api/invite', { kind: 'member', companyId: state.company.id, email, role });
  if (sent) return sent;
  const r = await sb.rpc('invite_member', { p_company: state.company.id, p_email: email, p_role: role });
  return { ...r, emailed: false, reason: 'email_not_configured' };
});
export const setMemberAccess = (userId, { role = null, status = null } = {}) => wrap(() => sb.rpc('set_member', { p_company: state.company.id, p_user: userId, p_role: role, p_status: status }));
export const cancelInvite = (email) => wrap(() => sb.rpc('cancel_invite', { p_company: state.company.id, p_email: email }));

/* ---------------------------------------------------------------------- */
/* Feedback and monitoring                                                 */
/* ---------------------------------------------------------------------- */

export const FEEDBACK_CATEGORIES = {
  bug: 'Something isn’t working (bug)',
  confusing: 'Something is confusing',
  missing: 'Something is missing',
  feature: 'Feature request',
  suggestion: 'General suggestion',
};

export async function submitFeedback({ category, module, description, page }) {
  return wrap(async () => {
    const text = String(description || '').trim();
    if (!FEEDBACK_CATEGORIES[category]) { const e = new Error('Choose what kind of feedback this is.'); e.field = 'category'; throw e; }
    if (text.length < 5) { const e = new Error('Tell us a little more (at least a few words).'); e.field = 'description'; throw e; }
    await sb.insert('feedback', {
      company_id: state.company.id, category, module: String(module || '').slice(0, 40), page: String(page || '').slice(0, 200),
      description: text.slice(0, 4000), app_version: config.version, environment: environment.name,
    });
  });
}

/** Feedback this person may see (their own; all of their company's if owner/manager). */
export const listFeedback = () => wrap(() => sb.select('feedback', `select=*&company_id=eq.${state.company.id}&order=created_at.desc&limit=200`));

let eventsSent = 0;
/** Record a sign-in or an error for the pilot team. Best effort; never throws. */
export async function logEvent(kind, detail = '', page = (globalThis.location?.hash || '').slice(0, 200)) {
  if (eventsSent >= 30 || !sb.currentUser()) return;
  eventsSent += 1;
  try {
    await sb.insert('app_events', { company_id: state.company?.id || null, kind, detail: String(detail).slice(0, 2000), page, app_version: config.version });
  } catch { /* monitoring must never break the app */ }
}

/** Report uncaught errors to the pilot team (message and first stack lines only; no record data). */
export function installErrorReporting() {
  if (typeof window === 'undefined') return;
  const seen = new Set();
  const report = (msg, stack = '') => {
    const key = String(msg).slice(0, 120);
    if (seen.has(key)) return;
    seen.add(key);
    logEvent('client_error', `${msg}\n${String(stack).split('\n').slice(0, 4).join('\n')}`);
  };
  window.addEventListener('error', (e) => report(e.message, e.error?.stack));
  window.addEventListener('unhandledrejection', (e) => report(e.reason?.message || String(e.reason), e.reason?.stack));
}

/* ---------------------------------------------------------------------- */
/* Pilot administration (pilot admins only; the server checks)             */
/* ---------------------------------------------------------------------- */

export const admin = {
  overview: () => wrap(() => sb.rpc('admin_overview')),
  setCompanyStatus: (companyId, status) => wrap(() => sb.rpc('admin_set_company_status', { p_company: companyId, p_status: status })),
  setMemberStatus: (companyId, userId, status) => wrap(() => sb.rpc('admin_set_member_status', { p_company: companyId, p_user: userId, p_status: status })),
  listBackups: (companyId) => wrap(() => sb.rpc('admin_list_backups', { p_company: companyId })),
  backupNow: (companyId) => wrap(() => sb.rpc('admin_backup_now', { p_company: companyId })),
  restoreBackup: (backupId) => wrap(() => sb.rpc('admin_restore_backup', { p_backup: backupId })),
  /** Allow an email onto the pilot and send them an invitation (admins only; RLS enforces). */
  invite: (email, note = '') => wrap(async () => {
    const sent = await sb.callServer('/api/invite', { kind: 'participant', email, note });
    if (sent) return sent;
    await sb.insert('pilot_access', { email: String(email).trim().toLowerCase(), note });
    return { status: 'invited', emailed: false, reason: 'email_not_configured' };
  }),
  setAccess: (email, status) => wrap(() => sb.update('pilot_access', `email=eq.${encodeURIComponent(email)}`, { status })),
  feedback: () => wrap(() => sb.select('feedback', 'select=*,companies(name)&order=created_at.desc&limit=500')),
  setFeedbackStatus: (id, status, note) => wrap(() => sb.update('feedback', `id=eq.${id}`, { status, ...(note !== undefined ? { admin_note: note } : {}) })),
  events: (kind = '') => wrap(() => sb.select('app_events', `select=*,companies(name)&order=at.desc&limit=300${kind ? `&kind=eq.${kind}` : ''}`)),
};


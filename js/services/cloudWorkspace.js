/**
 * Company workspaces in Supabase (pilot mode).
 *
 * After sign-in, the person's company workspace is loaded into the same
 * in-memory dataset the demo uses (demoDatabase.db), so every FIE rule and
 * screen works unchanged. The workspace is stored in SECTIONS (settings,
 * structure, tenancy, finance, maintenance, team, activity) and each change
 * is saved back to the sections it touched:
 *
 *   - saves are batched (a short pause after the last change) and sent to
 *     save_sections(), which checks on the server that the person's role may
 *     change each of those sections (a facility officer can save
 *     maintenance, never finance) and that nobody else saved them in between
 *     (version check);
 *   - sections the person's role can't read (finance, for roles without
 *     money access) are never sent to their browser at all;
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
import { ROLES, LEVELS, AUTHORITIES, roleAccess } from '../data/team.js';
import { actor, accessOf } from './access.js';
import { environment } from './environment.js';
import { config } from '../config.js';

const COMPANY_KEY = 'fie.company';
const SAVE_DELAY = 700;

const state = {
  context: null,      // my_context()
  company: null,      // { id, name, city, currency, isDemo }
  role: null,
  authority: null,
  version: 0,         // the company's overall version (any save bumps it)
  sections: {},       // section → version this copy was loaded or saved at
  view: null,         // key for what this person could see when it was loaded (migration 0019)
  readable: new Set(),
  snapshot: {},       // section → JSON last loaded or saved (to find changes)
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
  const ctx = await sb.rpc('my_context');
  // Once someone belongs to a real company, the demo is closed to them (the
  // database refuses it too: migrations 0005 and 0006), platform owner included.
  if (ctx && (ctx.companies || []).some((c) => !c.isDemo)) {
    ctx.companies = ctx.companies.filter((c) => !c.isDemo);
    ctx.canCreateCompany = false;
  }
  state.context = ctx;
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
  not_on_pilot: 'Your email doesn’t belong to a company on FIE yet. Ask your company’s CEO to add you, or request access for a new company.',
  company_limit: 'You’ve reached the number of companies you can create.',
  no_access: 'You don’t have access to this company. It may have been disabled, or your access removed.',
  trial_ended: 'This company’s 15-day FIE trial has ended. Its data is kept safe: the CEO can request full access to carry on.',
  email_in_other_company: 'This email belongs to someone in another company on FIE, and one email can be in only one company. They can be added here once that company removes them, or use a different email.',
  email_in_use: 'This email is already used by a company on FIE, and one email can have only one company. Use a different email, or sign in if the account is yours.',
  email_has_company: 'That email already belongs to a company on FIE. One email can have only one company.',
  workspace_conflict: 'Someone else saved changes to this company. Reload to see the latest.',
  workspace_too_large: 'This company’s data is too large to save. Contact FIE support.',
  invalid_workspace: 'The data could not be saved because it doesn’t belong to this company.',
  not_a_demo_company: 'Only a demo company can be reset.',
  last_owner: 'A company must always keep at least one active CEO.',
  cannot_remove_self: 'You can’t remove your own console access. Ask another developer to do it.',
  last_developer: 'FIE must always keep at least one developer with console access.',
  in_a_company: 'This email belongs to a company. Developer accounts must be separate from every company: use another email (for example name+fie@gmail.com).',
  invalid_name: 'Use 2 to 120 characters for the company name.',
  reason_required: 'Write why (at least 10 characters), for example what proof you saw.',
  already_ceo: 'This person is already a CEO.',
  not_active: 'This person’s access is suspended. Reactivate them first.',
  owner_only: 'Only an owner can change another owner.',
  cannot_suspend_self: 'You can’t suspend your own account.',
  member_limit: 'A company can have up to 25 people for now. Contact FIE support if you need more.',
  invalid_email: 'Enter a valid email address.',
  invalid_role: 'Choose a role.',
  not_signed_in: 'Your session has ended. Please sign in again.',
  invalid_request: 'That request wasn’t valid.',
  server_error: 'FIE’s server had a problem. Please try again.',
  topic_not_allowed: 'Your role doesn’t cover that topic.',
  invalid_message: 'Write a message of up to 2,000 characters.',
  no_portal: 'This tenant has no portal access yet. Give them access from their profile first.',
  nobody_to_send: 'Nobody renting there has portal access yet. Give them access from their profiles first.',
  already_reviewed: 'A colleague has already dealt with this payment.',
  being_reviewed: 'A colleague is recording this payment right now.',
  payment_not_saved: 'The payment isn’t saved on the server yet. It will be confirmed as soon as it is.',
  invalid_photo: 'That photo couldn’t be used. Choose another one.',
  app_updated: 'FIE was updated. Reload the page to keep working.',
  registration_required: 'New companies join FIE through a registration request, approved by the FIE team.',
  company_name_taken: 'A company with this name is already on FIE. Use its full registered name.',
  rename_ceo_only: 'Only the CEO can change the company’s name.',
  currency_ceo_only: 'Only the CEO can change the company’s currency.',
  invalid_currency: 'Choose Ghana cedi (GHS) or US dollar (USD).',
  currency_confirm_name: 'Type the company’s name exactly as it appears to confirm.',
  setup_by_ceo: 'Your company’s CEO hasn’t opened FIE yet. Once they have, you can sign in.',
  section_not_allowed: 'Your role can’t change this part of FIE, so the change wasn’t saved.',
  gender_not_allowed: 'Your access doesn’t include changing who hostel rooms are for, so the change wasn’t saved.',
  outside_clearance: 'That change touches a property outside your clearance, so it wasn’t saved.',
  audit_locked: 'Audit entries can’t be changed or removed.',
  invalid_authority: 'Choose what this person can manage.',
  authority_too_high: 'You can only add or change people below your own level.',
  role_too_high: 'You can only give a job role with no more access than your own.',
  role_authority_mismatch: 'A CEO always has the Owner role, and only a CEO does.',
  cannot_change_self: 'You can’t change your own level or role. Ask a CEO.',
  invite_as_ceo: 'Add them first; a CEO can make them a CEO once they have joined.',
  not_found: 'That person or request no longer exists.',
  invalid_name: 'Enter the person’s full name.',
  not_a_pin_member: 'This person signs in with email, not a PIN.',
  not_an_email_member: 'This person signs in with a PIN. Make them a new setup code instead.',
  link_failed: 'The reset link couldn’t be made. Try again in a few minutes.',
  link_not_found: 'This setup link is no longer valid. Ask your manager for a new one.',
  roles_not_allowed: 'Only a CEO or Leadership can change what job roles can do.',
  own_role: 'You can’t change your own job role’s access. Ask a CEO.',
  own_access: 'You can’t change your own access. Ask a CEO.',
  access_not_allowed: 'Only a CEO or Leadership can change what a person can do.',
  level_too_high: 'You can’t give a job role more access than your own role has.',
  invalid_permissions: 'Those role permissions aren’t valid.',
  demo_closed: 'The demo isn’t available once you belong to a company.',
  email_invites_off: 'Email invitations can’t reach people yet (FIE’s email isn’t set up). Choose “Company name, their name and a PIN” for now: you’ll get a setup link and QR code to give them.',
  cannot_remove_self: 'You can’t remove yourself from the company.',
  already_decided: 'This request was already approved or rejected.',
  invite_failed: 'The CEO’s invitation couldn’t be created. Try again in a few minutes.',
  too_many_attempts: 'Too many attempts from this network. Wait a few minutes, then try again.',
  not_configured: 'FIE’s server isn’t fully set up yet. Contact the FIE team.',
  company_not_found: 'We couldn’t find a company with that name. Type it as your company writes it, e.g. “Kwahu Lettings Ltd”.',
  signin_failed: 'That PIN isn’t right. Try again.',
  locked: 'Too many wrong PINs, so this account is locked for a while.',
  needs_setup: 'You haven’t set up your PIN yet. Enter the setup code you were given.',
  invalid_code: 'That setup code isn’t right. Check it with the person who added you.',
  code_expired: 'This setup code has expired. Ask the person who added you for a new one.',
  code_blocked: 'Too many wrong codes. Ask the person who added you for a new setup code.',
  invalid_pin_format: 'Enter your 6-digit PIN.',
};
export const explain = (e) => ERRORS[e?.code] || e?.message || 'Something went wrong.';
const wrap = async (fn) => {
  try { return await fn(); } catch (e) {
    // The server's own wording wins for a weak PIN (it says why).
    const err = new Error(e?.code === 'weak_pin' ? e.message : explain(e));
    Object.assign(err, { code: e?.code, field: e?.field, hint: e?.hint, until: e?.until, attemptsLeft: e?.attemptsLeft });
    throw err;
  }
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
  const byUser = new Map(data.team.filter((m) => m.userId).map((m) => [m.userId, m]));
  const byEmail = new Map(data.team.filter((m) => m.email).map((m) => [String(m.email).toLowerCase(), m]));
  const live = new Set();
  for (const s of members) {
    const email = String(s.email || '').toLowerCase();
    live.add(s.userId);
    const m = byUser.get(s.userId) || (email && byEmail.get(email));
    const server = {
      userId: s.userId,
      ...(ROLES[s.role] ? { role: s.role } : {}),
      ...(AUTHORITIES[s.authority] ? { authority: s.authority } : {}),
      status: s.status, signIn: s.signIn || 'email', pinSet: Boolean(s.pinSet), locked: Boolean(s.locked), invited: false,
    };
    if (m) {
      Object.assign(m, server);
      if (!m.email && email) m.email = email;
      if (['owner', 'manager'].includes(m.role)) { m.scope = 'all'; m.propertyIds = []; }
    } else {
      data.team.push(Object.assign(memberRecord({ userId: s.userId, email, name: s.name || '', role: s.role, authority: s.authority, status: s.status, signIn: s.signIn, department: s.department || '', phone: s.phone || '' }, companyId), server));
    }
  }
  // Anyone in the list without a real membership can't sign in.
  for (const m of data.team) {
    const real = m.userId ? live.has(m.userId) : false;
    if (!real && m.status === 'active' && !m.invited) m.status = 'suspended';
  }
}

/* Sections: which top-level key of the workspace lives where. Mirrors
   section_of() in database/migrations/0003_access_and_sections.sql. */
export const SECTIONS = ['settings', 'structure', 'tenancy', 'finance', 'maintenance', 'team', 'activity'];
const SECTION_KEYS = {
  structure: ['properties', 'buildings', 'floors', 'variants', 'units'],
  tenancy: ['tenants', 'leases'],
  finance: ['charges', 'adjustments', 'payments', 'allocations', 'deposits', 'depositTransactions', 'expenses', 'followUps', 'finance'],
  maintenance: ['maintenance'],
  team: ['team'],
  activity: ['auditLog', 'activities', 'notifications', 'documents', 'sequences', 'feedback'],
};
const KEY_SECTION = new Map(Object.entries(SECTION_KEYS).flatMap(([section, keys]) => keys.map((k) => [k, section])));
export const sectionOf = (key) => KEY_SECTION.get(key) || 'settings';
const LOCAL_ONLY = new Set(['pendingInvites']);

function pick(data, section) {
  const out = {};
  for (const key of Object.keys(data)) if (!LOCAL_ONLY.has(key) && sectionOf(key) === section) out[key] = data[key];
  return out;
}

/**
 * May this person change a section? Mirrors section_write_problem() on the
 * server, which has the final say (structure is partly allowed for lease and
 * maintenance work: only a unit's occupancy fields).
 */
export function canWriteSection(section, role = state.role, authority = state.authority) {
  const me = role === state.role ? actor() : null;
  const access = me ? accessOf(me) : roleAccess(role);
  const level = (module) => LEVELS[access[module]] ?? 0;
  const rank = AUTHORITIES[authority]?.rank ?? 0;
  switch (section) {
    case 'settings': return rank >= 3;
    case 'structure': return Math.max(level('properties'), level('gender'), level('maintenance'), level('leases')) >= 2;
    case 'tenancy': return Math.max(level('tenants'), level('leases')) >= 2;
    case 'finance': return Math.max(level('finance'), level('leases')) >= 2;
    case 'maintenance': return level('maintenance') >= 2;
    case 'team': return rank >= 2;
    case 'activity': return true;
    default: return false;
  }
}

/** Remember what the server has, so the next save sends only what changed. */
function takeSnapshot() {
  state.snapshot = {};
  for (const section of SECTIONS) if (state.readable.has(section)) state.snapshot[section] = JSON.stringify(pick(db, section));
}

function adopt(w) {
  state.company = w.company;
  state.role = w.role;
  state.authority = w.authority;
  state.version = w.version;
  state.sections = { ...(w.sections || {}) };
  // What this person could see when it was loaded (migration 0019): sent back with every save.
  state.view = w.view || null;
  state.readable = new Set(w.readable || SECTIONS);
}

/**
 * Load a company into memory. A new workspace is set up first by its CEO
 * (empty, or the demo company's records). Returns { company, role, authority }.
 */
export async function openWorkspace(companyId, owner) {
  return wrap(async () => {
    const w = await sb.rpc('load_workspace', { p_company: companyId });
    const me = (w.members || []).find((m) => m.userId === owner.userId);
    owner = { ...owner, name: owner.name || me?.name || String(owner.email || '').split('@')[0] };
    let data = w.data || {};
    adopt(w);
    if (!data.organisations?.length) {
      // First open: the CEO sets the workspace up.
      if (w.authority !== 'ceo') { const e = new Error(ERRORS.setup_by_ceo); e.code = 'setup_by_ceo'; throw e; }
      const company = { ...w.company, isDemo: w.company.isDemo };
      data = w.company.isDemo ? demoWorkspace(company, owner) : emptyWorkspace(company, owner);
      const r = await sb.rpc('setup_workspace', { p_company: companyId, p_data: data });
      state.version = r.version;
      state.sections = { ...r.sections };
    }
    // The company's name lives on the server (it is how staff sign in): show that one.
    if (data.organisations?.[0] && w.company?.name && data.organisations[0].name !== w.company.name) data.organisations[0].name = w.company.name;
    syncTeam(data, companyId, w.members || []);
    data.pendingInvites = w.invites || [];
    replaceData(data);
    takeSnapshot();
    state.dirty = false;
    rememberCompany(companyId);
    setRemoteSaver(scheduleSave);
    setStatus('saved');
    installUnloadGuard();
    installUpdateCheck();
    return { company: w.company, role: w.role, authority: w.authority };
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

/** The sections changed since the last load or save that this person may save. */
function changedSections() {
  const sections = {};
  const versions = {};
  const texts = {};
  for (const section of SECTIONS) {
    if (!state.readable.has(section) || !canWriteSection(section)) continue;
    const text = JSON.stringify(pick(db, section));
    if (text === state.snapshot[section]) continue;
    sections[section] = JSON.parse(text);
    versions[section] = state.sections[section] ?? 0;
    texts[section] = text;
  }
  return { sections, versions, texts };
}

const REFUSED = new Set(['section_not_allowed', 'gender_not_allowed', 'outside_clearance', 'audit_locked', 'invalid_workspace', 'roles_not_allowed', 'own_role', 'level_too_high', 'invalid_permissions', 'own_access', 'access_not_allowed', 'authority_too_high']);

/** Save now (also used before signing out or switching company). */
export async function flush() {
  clearTimeout(state.timer);
  if (state.saving) { await state.saving.catch(() => {}); }
  if (!state.dirty || !state.company || persistence.status === 'conflict') return;
  state.dirty = false;
  const { sections, versions, texts } = changedSections();
  if (!Object.keys(sections).length) { setStatus('saved'); return; }
  state.saving = (async () => {
    try {
      const r = await sb.rpc('save_sections', { p_company: state.company.id, p_sections: sections, p_versions: { ...versions, ...(state.view ? { _view: state.view } : {}) } });
      state.version = r.version;
      Object.assign(state.sections, r.sections);
      Object.assign(state.snapshot, texts);
      state.retry = 0;
      setStatus(state.dirty ? 'saving' : 'saved');
    } catch (e) {
      if (e.code === 'workspace_conflict') {
        setStatus('conflict', ERRORS.workspace_conflict);
        logEvent('save_conflict', `version ${state.version} ${e.hint || ''}`);
      } else if (REFUSED.has(e.code)) {
        // The server refused one section for this person's role. Keep it out
        // of later saves and say so; the rest is saved on the next attempt.
        const section = SECTIONS.includes(e.hint) ? e.hint : null;
        if (section) state.snapshot[section] = texts[section];
        logEvent('save_failed', `${e.code} ${e.hint || ''}`);
        setStatus('error', `${ERRORS[e.code] || e.message} Reload to see the latest.`);
        if (section && Object.keys(sections).length > 1) { state.dirty = true; state.timer = setTimeout(flush, 50); }
      } else if (e.code === 'no_access' || e.code === 'app_updated' || e.status === 401) {
        setStatus('error', ERRORS[e.code] || 'Your session has ended. Sign in again to keep saving.');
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
      adopt(w);
      replaceData(w.data);
      takeSnapshot();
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
  window.addEventListener('online', () => checkForUpdates());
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
    await sb.rpc('reset_demo_workspace', { p_company: state.company.id, p_data: data });
    const w = await sb.rpc('load_workspace', { p_company: state.company.id });
    adopt(w);
    state.dirty = false;
  });
}

/* ---------------------------------------------------------------------- */
/* Team access (mirrors the Team page on the server)                       */
/* ---------------------------------------------------------------------- */

/**
 * Add someone who signs in with their email. /api/invite checks permission
 * as the caller, records the invitation and emails them. If that function
 * isn't deployed (e.g. a plain static preview) the invitation is still
 * recorded and the person can be told to sign up / sign in with that email.
 * Resolves to { status: 'added' | 'invited', emailed: boolean, reason? }.
 */
/**
 * Change the company's name (CEO only, checked on the server, which also
 * refuses a name another company uses). Resolves to the name as saved.
 */
export const renameCompany = (companyId, name) => wrap(async () => {
  let saved;
  try { saved = await sb.rpc('rename_my_company', { p_company: companyId, p_name: name }); } catch (e) {
    if (/rename_my_company|PGRST202|not find the function/i.test(`${e.code} ${e.message}`)) {
      const err = new Error('Changing the company’s name isn’t switched on yet. Contact the FIE team.'); err.code = 'not_configured'; throw err;
    }
    throw e;
  }
  const finalName = typeof saved === 'string' && saved ? saved : name;
  if (state.company?.id === companyId) state.company = { ...state.company, name: finalName };
  return finalName;
});

/**
 * Change the company's currency (CEO only, checked on the server). Money
 * already recorded is relabelled, not converted. Once the company has money
 * records the server also wants the company's name typed as confirmation.
 * Saves anything pending first; the caller reloads afterwards.
 * Resolves to { currency, relabelled }.
 */
export const changeCurrency = (companyId, currency, confirm = '') => wrap(async () => {
  await flush();
  if (state.dirty || persistence.status === 'conflict') {
    const e = new Error(ERRORS.workspace_conflict); e.code = 'workspace_conflict'; throw e;
  }
  let r;
  try { r = await sb.rpc('set_my_company_currency', { p_company: companyId, p_currency: currency, p_confirm: confirm }); } catch (e) {
    if (/set_my_company_currency|PGRST202|not find the function/i.test(`${e.code} ${e.message}`)) {
      const err = new Error('Changing the company’s currency isn’t switched on yet. Contact the FIE team.'); err.code = 'not_configured'; throw err;
    }
    throw e;
  }
  if (state.company?.id === companyId) state.company = { ...state.company, currency: r?.currency || currency };
  return { currency: r?.currency || currency, relabelled: r?.relabelled || 0 };
});

export const inviteMember = (email, role, authority = null) => wrap(async () => {
  const sent = await sb.callServer('/api/invite', { kind: 'member', companyId: state.company.id, email, role, authority });
  if (sent) return sent;
  const r = await sb.rpc('invite_member', { p_company: state.company.id, p_email: email, p_role: role, p_authority: authority });
  return { ...r, emailed: false, reason: 'email_not_configured' };
});

/**
 * Add someone who signs in with the company's name, their name and a PIN.
 * The server creates their account and a one-time setup code, shown once.
 * Resolves to { userId, memberRef, code, expiresAt }.
 */
export const addPinMember = ({ name, role, authority, department = '', phone = '' }) => wrap(async () => {
  const r = await sb.callServer('/api/access', { action: 'add-member', companyId: state.company.id, name, role, authority, department, phone });
  if (!r) { const e = new Error(ERRORS.not_configured); e.code = 'not_configured'; throw e; }
  return r;
});

/** A one-time password reset link for an email user (to pass on by hand). */
const askResetLink = async (companyId, userId) => {
  const r = await sb.callServer('/api/access', { action: 'reset-link', companyId, userId });
  if (!r?.link) { const e = new Error('This person wasn’t found in the company.'); e.code = 'not_found'; throw e; }
  return r;
};
export const resetLink = (userId) => wrap(() => askResetLink(state.company.id, userId));

/**
 * The setup link for a PIN member: opening it (or scanning its QR code) goes
 * straight to "choose your PIN". The code is in the #fragment, which browsers
 * never send to a server.
 */
export const joinLink = (ref, code, companyId = state.company?.id) => {
  const base = typeof location === 'undefined' ? '' : `${location.origin}${location.pathname}`;
  return `${base}#join=${companyId}.${ref}.${code}`;
};

/**
 * A new one-time setup code and link for a PIN member (forgotten PIN, or the
 * first link was used by someone else). Their old PIN stops working, and
 * every device signed in as them is signed out.
 */
export const newSetupCode = (userId) => wrap(async () => {
  const r = await sb.callServer('/api/access', { action: 'new-code', companyId: state.company.id, userId });
  if (!r) { const e = new Error(ERRORS.not_configured); e.code = 'not_configured'; throw e; }
  return r;
});

/** A tenant's portal access: 'status' | 'invite' (a new one-time link) | 'off'. */
/** Messages with tenants (migration 0022): each function checks the person itself. */
export const cloudFunction = (fn, args = {}) => wrap(() => sb.rpc(fn, { p_company: state.company.id, ...args }));
export const cloudMessages = (fn, args = {}) => wrap(() => sb.rpc(fn, { p_company: state.company.id, ...args }));

/** The app icon follows the company's logo: store a new one if the logo has changed. Needs migration 0025. */
export async function syncCompanyIcon(version, draw) {
  const company = state.company.id;
  if (await sb.rpc('company_icon_version', { p_company: company }) === version) return;
  await flush(); // the server checks the icon against the logo it has
  const { icon, mask } = await draw();
  await sb.rpc('set_company_icon', { p_company: company, p_version: version, p_icon: icon, p_mask: mask });
}

export const tenantPortal = (action, tenantId) => wrap(async () => {
  if (action === 'invite') await flush(); // a tenant added a moment ago must be on the server first
  const r = await sb.callServer('/api/portal', { action, companyId: state.company.id, tenantId });
  if (!r) { const e = new Error(ERRORS.not_configured); e.code = 'not_configured'; throw e; }
  return r.code ? { ...r, link: `${location.origin}/portal#${r.ref}.${r.code}` } : r;
});

export const setMemberAccess = (userId, { role = null, status = null, authority = null } = {}) => wrap(() => sb.rpc('set_member', {
  p_company: state.company.id, p_user: userId, p_role: role, p_status: status, p_authority: authority,
}));
/** Remove someone from the company (CEOs and Administrators). */
export const removeMember = (userId) => wrap(async () => {
  const r = await sb.callServer('/api/access', { action: 'remove-member', companyId: state.company.id, userId });
  if (!r?.removed) { const e = new Error(ERRORS.not_found); e.code = 'not_found'; throw e; }
  return r;
});
export const unlockMember = (userId) => wrap(() => sb.rpc('unlock_member', { p_company: state.company.id, p_user: userId }));
export const cancelInvite = (email) => wrap(() => sb.rpc('cancel_invite', { p_company: state.company.id, p_email: email }));
/** Administrative actions in the open company (CEOs and Administrators). */
export const companyAudit = () => wrap(() => sb.rpc('company_audit', { p_company: state.company.id, p_limit: 100 }));
export const myAuthority = () => state.authority;

/* ---------------------------------------------------------------------- */
/* Before sign-in: registration requests and the team PIN sign-in          */
/* ---------------------------------------------------------------------- */

export const publicAccess = {
  /** Ask for a company workspace. Always the same answer (no probing). */
  register: (form) => wrap(() => sb.callPublic('/api/access', { action: 'register', ...form })),
  /** The company's id and the names on its team, or code 'company_not_found'. */
  lookup: (company) => wrap(() => sb.callPublic('/api/access', { action: 'lookup', company })),
  /** Who a setup link is for, or code 'link_not_found'. */
  joinInfo: (companyId, ref) => wrap(() => sb.callPublic('/api/access', { action: 'join-info', companyId, ref })),
  /** Sign in with a PIN; stores the session like an email sign-in. */
  signIn: (companyId, ref, pin, { remember = true } = {}) => wrap(async () => {
    const r = await sb.callPublic('/api/access', { action: 'signin', companyId, ref, pin });
    return sb.adoptSession(r.session, { remember });
  }),
  /** First sign-in (or after a reset): setup code + new PIN. */
  setUp: (companyId, ref, code, pin, { remember = true } = {}) => wrap(async () => {
    const r = await sb.callPublic('/api/access', { action: 'setup', companyId, ref, code, pin });
    return sb.adoptSession(r.session, { remember });
  }),
};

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
/** Record a sign-in or an error for FIE support. Best effort; never throws. */
export async function logEvent(kind, detail = '', page = (globalThis.location?.hash || '').slice(0, 200)) {
  if (eventsSent >= 30 || !sb.currentUser()) return;
  eventsSent += 1;
  try {
    await sb.insert('app_events', { company_id: state.company?.id || null, kind, detail: String(detail).slice(0, 2000), page, app_version: config.version });
  } catch { /* monitoring must never break the app */ }
}

/** Report uncaught errors to FIE support (message and first stack lines only; no record data). */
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
/* Administration (FIE Console; developers only; the server checks)       */
/* ---------------------------------------------------------------------- */

export const admin = {
  overview: () => wrap(() => sb.rpc('admin_overview')),
  setCompanyStatus: (companyId, status) => wrap(() => sb.rpc('admin_set_company_status', { p_company: companyId, p_status: status })),
  /** Appoint a new CEO when the company has none who can act (e.g. the CEO has died). Audited with the reason. */
  makeCeo: (companyId, userId, reason) => wrap(() => sb.rpc('admin_make_ceo', { p_company: companyId, p_user: userId, p_reason: reason })),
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
  requests: () => wrap(() => sb.rpc('admin_list_requests')),
  /** { [companyId]: { trialUntil, disabledReason } } for trial companies (migration 0015). */
  trials: () => wrap(() => sb.rpc('admin_trials')),
  /** Add days to a trial, or (days null) turn the company to full use. */
  setTrial: (companyId, days = null) => wrap(() => sb.rpc('admin_set_trial', { p_company: companyId, p_days: days })),
  /** { [requestId]: { companies: [names], developer } } for waiting requests whose email already has an account. */
  requestAccounts: () => wrap(async () => (await sb.callServer('/api/access', { action: 'request-accounts' }))?.accounts || {}),
  resetLink: (companyId, userId) => wrap(() => askResetLink(companyId, userId)),
  /** A new one-time setup link for a PIN team member (forgotten PIN). Resolves to { code, expiresAt, link }. */
  newSetupCode: (companyId, userId) => wrap(async () => {
    const r = await sb.callServer('/api/access', { action: 'new-code', companyId, userId });
    if (!r) { const e = new Error(ERRORS.not_configured); e.code = 'not_configured'; throw e; }
    return { ...r, link: joinLink(r.memberRef, r.code, companyId) };
  }),
  /** Approve: creates the company and invites its CEO by email. Resolves to { companyId, emailed, existingAccount, link }. */
  approve: (requestId, companyName = '') => wrap(async () => {
    const r = await sb.callServer('/api/access', { action: 'approve', requestId, companyName });
    if (!r) { const e = new Error(ERRORS.not_configured); e.code = 'not_configured'; throw e; }
    return r;
  }),
  reject: (requestId, note = '') => wrap(() => sb.rpc('admin_reject_request', { p_request: requestId, p_note: note })),
  activity: ({ companyId = null, action = '', limit = 300 } = {}) => wrap(() => sb.rpc('admin_activity', { p_company: companyId || null, p_action: action || null, p_limit: limit })),
  people: () => wrap(() => sb.rpc('admin_people')),
  companyDetail: (companyId) => wrap(() => sb.rpc('admin_company_detail', { p_company: companyId })),
  renameCompany: (companyId, name) => wrap(() => sb.rpc('admin_rename_company', { p_company: companyId, p_name: name })),
  /** The company's full data as a JSON file (reason required; the company's history shows it). */
  exportCompany: (companyId, reason) => wrap(() => sb.rpc('admin_export_company', { p_company: companyId, p_reason: reason })),
  developers: () => wrap(() => sb.rpc('admin_developers')),
  removeDeveloper: (userId) => wrap(() => sb.rpc('admin_remove_developer', { p_user: userId })),
  /** Resolves to { email, link, existingAccount }: a new account gets a one-time link to set a password. */
  addDeveloper: (email) => wrap(async () => {
    const r = await sb.callServer('/api/access', { action: 'add-developer', email });
    if (!r) { const e = new Error(ERRORS.not_configured); e.code = 'not_configured'; throw e; }
    return r;
  }),
};


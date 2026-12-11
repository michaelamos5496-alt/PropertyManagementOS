/**
 * A small Supabase client: authentication (GoTrue) and database calls
 * (PostgREST), using fetch. FIE needs only a handful of endpoints, so this
 * avoids shipping a library (and keeps the Content Security Policy strict).
 *
 * Holds only the PUBLIC anon key (environment.js refuses a secret key).
 * Every database call is made with the signed-in person's access token, so
 * Row Level Security applies to everything this client can do.
 *
 * Session storage: "keep me signed in" → localStorage; otherwise
 * sessionStorage (cleared when the browser closes). Only the tokens and the
 * user's id and email are stored — never company records.
 */

import { environment } from './environment.js';

const KEY = 'fie.auth';
const url = environment.supabaseUrl;
const anon = environment.supabaseAnonKey;

export class SupabaseError extends Error {
  constructor(message, { code = '', status = 0, hint = '' } = {}) {
    super(message);
    this.name = 'SupabaseError';
    this.code = code;
    this.status = status;
    this.hint = hint;
  }
}

/* ---------------------------------------------------------------------- */
/* Session                                                                 */
/* ---------------------------------------------------------------------- */

let session = null;   // { accessToken, refreshToken, expiresAt (ms), user: { id, email } }
let persistent = true;
let refreshing = null;
const listeners = new Set();

function readStored() {
  for (const [store, keep] of [[globalThis.localStorage, true], [globalThis.sessionStorage, false]]) {
    try {
      const raw = store?.getItem(KEY);
      if (raw) { persistent = keep; return JSON.parse(raw); }
    } catch { /* storage blocked */ }
  }
  return null;
}

function store(next) {
  session = next;
  for (const s of [globalThis.localStorage, globalThis.sessionStorage]) {
    try { s?.removeItem(KEY); } catch { /* ignore */ }
  }
  if (next) {
    try { (persistent ? globalThis.localStorage : globalThis.sessionStorage)?.setItem(KEY, JSON.stringify(next)); } catch { /* ignore */ }
  }
  listeners.forEach((fn) => fn(next));
}

export const onAuthChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
export const currentUser = () => session?.user || null;
/** Whether a session is saved on this device (it may still need refreshing). */
export const hasStoredSession = () => Boolean(readStored());

function fromTokenResponse(body) {
  return {
    accessToken: body.access_token,
    refreshToken: body.refresh_token,
    expiresAt: Date.now() + (Number(body.expires_in) || 3600) * 1000,
    user: { id: body.user?.id, email: String(body.user?.email || '').toLowerCase() },
  };
}

/* ---------------------------------------------------------------------- */
/* HTTP                                                                    */
/* ---------------------------------------------------------------------- */

async function request(path, { method = 'GET', body, token, headers = {}, auth = true } = {}) {
  if (!url || !anon) throw new SupabaseError('FIE is not connected to its database.', { code: 'not_configured' });
  let res;
  try {
    res = await fetch(url + path, {
      method,
      headers: {
        apikey: anon,
        'Content-Type': 'application/json',
        ...(auth ? { Authorization: `Bearer ${token || (await accessToken())}` } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new SupabaseError('Can’t reach FIE’s servers. Check your internet connection and try again.', { code: 'network' });
  }
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!res.ok) {
    const message = data?.msg || data?.message || data?.error_description || data?.error || `Request failed (${res.status}).`;
    throw new SupabaseError(message, { code: data?.error_code || data?.code || data?.error || '', status: res.status, hint: data?.hint || '' });
  }
  return data;
}

/** A valid access token, refreshing it when it is about to expire. */
async function accessToken() {
  if (!session) throw new SupabaseError('Please sign in again.', { code: 'not_signed_in', status: 401 });
  if (session.expiresAt - Date.now() > 60_000) return session.accessToken;
  refreshing ||= (async () => {
    try {
      const body = await request('/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: { refresh_token: session.refreshToken }, auth: false });
      store(fromTokenResponse(body));
    } catch (e) {
      if (e.status >= 400 && e.status < 500) store(null);
      throw new SupabaseError('Your session has ended. Please sign in again.', { code: 'session_expired', status: 401 });
    } finally {
      refreshing = null;
    }
  })();
  await refreshing;
  return session.accessToken;
}

/* ---------------------------------------------------------------------- */
/* Authentication                                                          */
/* ---------------------------------------------------------------------- */

/** Restore a saved session (refreshing it if needed). Returns the user or null. */
export async function restoreSession() {
  const saved = readStored();
  if (!saved?.refreshToken) return null;
  session = saved;
  try {
    await accessToken();
    return session.user;
  } catch {
    store(null);
    return null;
  }
}

const SIGN_IN_ERRORS = {
  invalid_credentials: 'That email and password don’t match. Check them, or reset your password.',
  email_not_confirmed: 'Confirm your email address first: open the link we sent you.',
  user_banned: 'This account has been disabled. Contact FIE support.',
  over_request_rate_limit: 'Too many attempts. Wait a minute, then try again.',
  over_email_send_rate_limit: 'Too many emails requested. Wait a few minutes, then try again.',
};

function friendly(e) {
  if (e.code === 'network' || e.code === 'not_configured') return e;
  const msg = SIGN_IN_ERRORS[e.code] || (/invalid login/i.test(e.message) ? SIGN_IN_ERRORS.invalid_credentials : null)
    || (/rate limit/i.test(e.message) ? SIGN_IN_ERRORS.over_request_rate_limit : null);
  return msg ? new SupabaseError(msg, { code: e.code, status: e.status }) : e;
}

export async function signIn(email, password, { remember = true } = {}) {
  persistent = remember;
  try {
    const body = await request('/auth/v1/token?grant_type=password', { method: 'POST', body: { email: String(email).trim(), password }, auth: false });
    store(fromTokenResponse(body));
    return session.user;
  } catch (e) {
    throw friendly(e);
  }
}

/** Sign out everywhere this session was used, and forget it locally. */
export async function signOut() {
  const token = session?.accessToken;
  store(null);
  if (token) {
    try { await request('/auth/v1/logout?scope=local', { method: 'POST', token }); } catch { /* already gone */ }
  }
}

/** Send a password-reset email. Always resolves (never reveals whether an account exists). */
export async function requestPasswordReset(email, redirectTo) {
  try {
    await request(`/auth/v1/recover?redirect_to=${encodeURIComponent(redirectTo)}`, { method: 'POST', body: { email: String(email).trim() }, auth: false });
  } catch (e) {
    if (e.code === 'network' || /rate limit/i.test(e.message)) throw friendly(e);
  }
}

/**
 * Links in password-reset and invitation emails arrive as
 * #access_token=…&refresh_token=…&type=recovery|invite. Read and remove them
 * from the address bar before the router sees them.
 * Returns { type } when a link was used, { error } for an expired link, or null.
 */
export function consumeAuthLink() {
  const hash = globalThis.location?.hash || '';
  if (!/access_token=|error_description=/.test(hash)) return null;
  const params = new URLSearchParams(hash.replace(/^#\/?/, ''));
  history.replaceState(null, '', location.pathname + location.search + '#/');
  if (params.get('error_description')) {
    return { error: /expired|invalid/i.test(params.get('error_description')) ? 'This link has expired or was already used. Request a new one.' : params.get('error_description') };
  }
  persistent = false;
  store({
    accessToken: params.get('access_token'),
    refreshToken: params.get('refresh_token'),
    expiresAt: Date.now() + (Number(params.get('expires_in')) || 3600) * 1000,
    user: { id: null, email: '' },
  });
  return { type: params.get('type') || 'magiclink' };
}

/** Fill in the user's id and email (after an email link). */
export async function loadUser() {
  const u = await request('/auth/v1/user');
  // PIN members sign in through a hidden address (…@members.fie.invalid):
  // it is not theirs to see or use, so the app treats them as having no email.
  const email = String(u.email || '').toLowerCase();
  session.user = { id: u.id, email: email.endsWith('@members.fie.invalid') ? '' : email };
  store(session);
  return session.user;
}

const PASSWORD_RULE = 'Use at least 10 characters, with letters and at least one number.';
export function passwordProblem(pw) {
  if (String(pw).length < 10 || !/[A-Za-z]/.test(pw) || !/\d/.test(pw)) return PASSWORD_RULE;
  return '';
}

export async function updatePassword(password) {
  const problem = passwordProblem(password);
  if (problem) throw new SupabaseError(problem, { code: 'weak_password' });
  try {
    await request('/auth/v1/user', { method: 'PUT', body: { password } });
  } catch (e) {
    if (/same_password|different from the old/i.test(`${e.code} ${e.message}`)) throw new SupabaseError('Choose a password you haven’t used for FIE before.', { code: e.code });
    if (/weak_password/i.test(e.code)) throw new SupabaseError(PASSWORD_RULE, { code: e.code });
    throw friendly(e);
  }
}

/* ---------------------------------------------------------------------- */
/* Database                                                                */
/* ---------------------------------------------------------------------- */

/** Call a database function. Errors raised by FIE's functions keep their code (e.g. 'workspace_conflict'). */
export async function rpc(name, args = {}) {
  try {
    return await request(`/rest/v1/rpc/${name}`, { method: 'POST', body: args });
  } catch (e) {
    // Functions raise exceptions whose message is a short code.
    if (/^[a-z_]+$/.test(e.message)) throw new SupabaseError(e.message, { code: e.message, status: e.status, hint: e.hint });
    throw e;
  }
}

/** Read rows (RLS decides which). `query` is a PostgREST query string, e.g. 'select=*&order=created_at.desc'. */
export const select = (table, query = 'select=*') => request(`/rest/v1/${table}?${query}`);

/** Insert one row (RLS decides whether it's allowed). */
export const insert = (table, row) => request(`/rest/v1/${table}`, { method: 'POST', body: row, headers: { Prefer: 'return=minimal' } });

/** Update rows matching `filter` (e.g. 'id=eq.123'). */
export const update = (table, filter, patch) => request(`/rest/v1/${table}?${filter}`, { method: 'PATCH', body: patch, headers: { Prefer: 'return=minimal' } });

/** Delete rows matching `filter`. */
export const remove = (table, filter) => request(`/rest/v1/${table}?${filter}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });

/**
 * Call one of FIE's own server functions (same origin, e.g. /api/invite) as
 * the signed-in person. Returns null when the function isn't deployed (404),
 * so the caller can fall back.
 */
export async function callServer(path, body) {
  let res;
  try {
    res = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await accessToken()}` }, body: JSON.stringify(body) });
  } catch {
    throw new SupabaseError('Can’t reach FIE’s servers. Check your internet connection and try again.', { code: 'network' });
  }
  if (res.status === 404) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new SupabaseError(data.error || `Request failed (${res.status}).`, { code: data.error || '', status: res.status });
  return data;
}

/**
 * Call FIE's server before anyone is signed in (registration, the company →
 * name → PIN sign-in). Errors keep the server's code, e.g. 'locked'.
 */
export async function callPublic(path, body) {
  let res;
  try {
    res = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  } catch {
    throw new SupabaseError('Can’t reach FIE’s servers. Check your internet connection and try again.', { code: 'network' });
  }
  const data = await res.json().catch(() => ({}));
  if (res.status === 404 && !data.error) throw new SupabaseError('FIE’s server isn’t available here.', { code: 'not_configured', status: 404 });
  if (!res.ok) {
    const e = new SupabaseError(data.message || data.error || `Request failed (${res.status}).`, { code: data.error || '', status: res.status });
    Object.assign(e, { field: data.field, until: data.until, attemptsLeft: data.attemptsLeft });
    throw e;
  }
  return data;
}

/** Keep a session FIE's server signed in for (PIN sign-in). Returns the user. */
export async function adoptSession(body, { remember = true } = {}) {
  persistent = remember;
  store(fromTokenResponse(body));
  return loadUser();
}

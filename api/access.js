/**
 * POST /api/access: registration requests, approvals, team members who
 * sign in with a PIN, and the company → name → PIN sign-in.
 *
 * Runs on the server only (a Vercel function; locally, scripts/serve.mjs).
 * It is the second and last place the Supabase service-role key is used
 * (with api/invite.js); the key never reaches a browser.
 *
 * Public actions (no sign-in), each rate limited per network address:
 *   register  { companyName, city, currency, ceoName, email, phone, estimate, message, website }
 *   lookup    { company }                         → { companyId, name, members:[{ ref, label, needsSetup }] }
 *   signin    { companyId, ref, pin }             → Supabase session
 *   setup     { companyId, ref, code, pin }       → sets the PIN, then a session
 *   join-info { companyId, ref }                  → { name, label, needsSetup }  (a setup link)
 *
 * Signed-in actions. The caller's token is verified with Supabase first, and
 * the database re-checks their authority (people_check) before anything changes:
 *   add-member { companyId, name, role, authority, department, phone } → { code, expiresAt, memberRef }
 *   new-code   { companyId, userId }              → { code, expiresAt, memberRef }  (forgotten PIN;
 *                                                   also signs out every device signed in as them)
 *   remove-member { companyId, userId }           CEOs and Administrators
 *   reset-link { companyId, userId }              → { link, email }  (forgotten password, email
 *                                                   can't be delivered; audited, link never stored)
 *   approve    { requestId, companyName? }        pilot admins only
 *   reject     { requestId, note }                pilot admins only
 *
 * Never stored or logged: PINs, setup codes (only HMAC hashes), tokens.
 * PIN people sign in to a hidden account (pin.<random>@members.fie.invalid)
 * (password = their PIN). The address is in no response here; only the
 * person's own session can read it (the app hides it), so nobody else can
 * sidestep the lockout by guessing PINs at Supabase directly.
 */

import { createHmac, randomBytes, randomInt } from 'node:crypto';

const json = (status, body) => ({ status, body });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const ROLES = ['owner', 'manager', 'accounts', 'administration', 'facilities_lead', 'facility_officer', 'maintenance_officer'];
const AUTHORITIES = ['leadership', 'administrator', 'assistant', 'member'];
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I/L
const CODE_HOURS = 72;
const clean = (v, max) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);

/** Six digits, and not one of the easiest guesses. */
export function pinProblem(pin) {
  const p = String(pin ?? '');
  if (!/^\d{6}$/.test(p)) return 'Your PIN must be exactly 6 digits.';
  const d = [...p].map(Number);
  const steps = d.slice(1).map((x, i) => x - d[i]);
  if (new Set(d).size === 1 || steps.every((s) => s === 1) || steps.every((s) => s === -1)
    || p.slice(0, 3) === p.slice(3) || p.slice(0, 2).repeat(3) === p
    || ['123123', '112233', '121212', '654321', '123321', '000001', '696969', '101010', '159753'].includes(p)) {
    return 'That PIN is too easy to guess. Choose six digits without an obvious pattern.';
  }
  return '';
}

/** A one-time setup code like K7QM-3XPD (40 bits; shown once, stored hashed). */
export function newSetupCode() {
  let c = '';
  for (let i = 0; i < 8; i += 1) c += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return `${c.slice(0, 4)}-${c.slice(4)}`;
}
const normaliseCode = (code) => String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

export function createAccess(env = process.env, fetchImpl = fetch) {
  const url = String(env.SUPABASE_URL || '').replace(/\/+$/, '');
  const anon = env.SUPABASE_ANON_KEY;
  const service = env.SUPABASE_SERVICE_ROLE_KEY;
  const site = String(env.FIE_SITE_URL || '').replace(/\/+$/, '');
  const hmac = (label, value) => createHmac('sha256', String(service)).update(`${label}:${value}`).digest('hex');
  const codeHash = (companyId, code) => hmac(`setup:${companyId}`, normaliseCode(code));

  async function call(path, { method = 'GET', key = service, token = key, body, headers = {} } = {}) {
    const res = await fetchImpl(`${url}${path}`, {
      method,
      headers: { apikey: key, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    return { ok: res.ok, status: res.status, data };
  }
  const codeOf = (r) => (typeof r.data?.message === 'string' && /^[a-z_]+$/.test(r.data.message) ? r.data.message : null);

  /** A database function, as the server. Throws { code } on failure. */
  async function svc(fn, args = {}) {
    const r = await call(`/rest/v1/rpc/${fn}`, { method: 'POST', body: args });
    if (!r.ok) { const e = new Error(codeOf(r) || 'server_error'); e.code = codeOf(r) || 'server_error'; throw e; }
    return r.data;
  }

  /** The signed-in caller, verified by Supabase from their own token. */
  async function caller(headers) {
    const auth = String(headers.authorization || headers.Authorization || '');
    const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
    if (!token) return null;
    const r = await call('/auth/v1/user', { key: anon, token });
    return r.ok && r.data?.id ? { id: r.data.id, email: String(r.data.email || '').toLowerCase(), token } : null;
  }

  function addressOf(headers) {
    const forwarded = String(headers['x-forwarded-for'] || headers['X-Forwarded-For'] || '').split(',')[0].trim();
    return forwarded || String(headers['x-real-ip'] || '') || 'unknown';
  }
  const limited = async (kind, headers, max, seconds) => !(await svc('svc_rate', { p_bucket: `${kind}:${hmac('ip', addressOf(headers)).slice(0, 32)}`, p_max: max, p_seconds: seconds }));

  async function session(email, password) {
    const r = await call('/auth/v1/token?grant_type=password', { method: 'POST', key: anon, token: anon, body: { email, password } });
    return r.ok ? r.data : null;
  }
  const publicSession = (s) => ({ access_token: s.access_token, refresh_token: s.refresh_token, expires_in: s.expires_in, user: { id: s.user?.id, email: '' } });

  async function sendEmail({ to, subject, text }) {
    if (!env.RESEND_API_KEY || !to?.length) return false;
    try {
      const res = await fetchImpl('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: env.RESEND_FROM || 'FIE <onboarding@resend.dev>', to, subject, text }),
      });
      return res.ok;
    } catch { return false; }
  }

  /* ----------------------------------------------------------- public */

  async function register(input, headers) {
    if (clean(input.website, 100)) return json(200, { ok: true }); // spam trap: bots fill every field
    const form = {
      companyName: clean(input.companyName, 120), city: clean(input.city, 80), currency: input.currency === 'USD' ? 'USD' : 'GHS',
      ceoName: clean(input.ceoName, 120), email: clean(input.email, 254).toLowerCase(), phone: clean(input.phone, 30),
      estimate: clean(input.estimate, 20), message: clean(input.message, 1000),
    };
    if (form.companyName.length < 2) return json(400, { error: 'invalid_request', field: 'companyName' });
    if (form.ceoName.length < 2) return json(400, { error: 'invalid_request', field: 'ceoName' });
    if (!EMAIL.test(form.email)) return json(400, { error: 'invalid_email', field: 'email' });
    if (form.phone && !/^\+?[\d\s-]{7,20}$/.test(form.phone)) return json(400, { error: 'invalid_request', field: 'phone' });
    if (await limited('register', headers, 5, 3600)) return json(429, { error: 'too_many_attempts' });
    // One email, one company: an email already in a company is turned back
    // here so the person can use another (the owner's choice over not
    // revealing it; requests are rate-limited above). A trial's CEO buying
    // with the same email is the upgrade, so that one goes through.
    const used = await call(`/rest/v1/company_members?email=eq.${encodeURIComponent(form.email)}&select=authority,companies(is_demo,trial_until)`);
    const inCompany = (used.ok && Array.isArray(used.data) ? used.data : []).filter((m) => m.companies && !m.companies.is_demo);
    const upgrade = input.kind !== 'demo' && inCompany.some((m) => m.authority === 'ceo' && m.companies.trial_until);
    if (inCompany.length && !upgrade) return json(409, { error: 'email_in_use', field: 'email' });
    const r = await svc('svc_register', {
      p_company_name: form.companyName, p_city: form.city, p_currency: form.currency, p_ceo_name: form.ceoName,
      p_email: form.email, p_phone: form.phone, p_estimate: form.estimate, p_message: form.message,
      p_kind: input.kind === 'demo' ? 'demo' : 'access',
    });
    if (!r.duplicate) {
      const to = env.FIE_OWNER_EMAIL ? [env.FIE_OWNER_EMAIL] : await svc('svc_owner_emails').catch(() => []);
      await sendEmail({
        to,
        subject: input.kind === 'demo' ? `FIE: ${form.companyName} asked for a 15-day trial` : `FIE: ${form.companyName} asked to buy FIE`,
        text: [
          `${form.ceoName} asked for an FIE workspace for ${form.companyName}${form.city ? ` (${form.city})` : ''}.`,
          '', `Email: ${form.email}`, form.phone ? `Phone: ${form.phone}` : '', form.estimate ? `Properties: ${form.estimate}` : '',
          form.message ? `\nMessage:\n${form.message}` : '',
          '', `Approve or reject it in the FIE Console → Requests${site ? `: ${site}/admin#tab=requests` : '.'}`,
        ].filter((l) => l !== '').join('\n'),
      });
    }
    return json(200, { ok: true });
  }

  async function lookup(input, headers) {
    const company = clean(input.company, 120);
    if (company.length < 2) return json(400, { error: 'invalid_request', field: 'company' });
    if (await limited('lookup', headers, 20, 600)) return json(429, { error: 'too_many_attempts' });
    const found = await svc('svc_lookup_company', { p_name: company });
    if (!found) {
      // A trial that has ended says so, instead of "not found".
      const closed = await svc('svc_company_closed', { p_name: company }).catch(() => null);
      if (closed === 'trial_ended') return json(403, { error: 'trial_ended' });
      return json(404, { error: 'company_not_found' });
    }
    return json(200, found);
  }

  async function signin(input, headers) {
    const { companyId, ref } = input;
    if (!UUID.test(companyId || '') || !UUID.test(ref || '')) return json(400, { error: 'invalid_request' });
    if (!/^\d{6}$/.test(String(input.pin || ''))) return json(400, { error: 'invalid_pin_format', field: 'pin' });
    if (await limited('signin', headers, 30, 900)) return json(429, { error: 'too_many_attempts' });
    const m = await svc('svc_member_for_signin', { p_company: companyId, p_ref: ref });
    if (!m) return json(401, { error: 'signin_failed' });
    if (!m.pinSet) return json(409, { error: 'needs_setup' });
    const forever = /infinity/i.test(String(m.lockedUntil || ''));
    if (forever || (m.lockedUntil && new Date(m.lockedUntil) > new Date())) {
      return json(423, { error: 'locked', until: forever ? null : m.lockedUntil });
    }
    const s = await session(m.authEmail, String(input.pin));
    const result = await svc('svc_signin_result', { p_company: companyId, p_ref: ref, p_ok: Boolean(s) });
    if (!s) {
      if (result?.locked) return json(423, { error: 'locked', until: result.permanent ? null : new Date(Date.now() + 15 * 60_000).toISOString() });
      return json(401, { error: 'signin_failed', attemptsLeft: result?.attemptsLeft ?? null });
    }
    return json(200, { session: publicSession(s), name: m.name });
  }

  async function setup(input, headers) {
    const { companyId, ref } = input;
    if (!UUID.test(companyId || '') || !UUID.test(ref || '')) return json(400, { error: 'invalid_request' });
    if (normaliseCode(input.code).length !== 8) return json(400, { error: 'invalid_code', field: 'code' });
    const problem = pinProblem(input.pin);
    if (problem) return json(400, { error: 'weak_pin', message: problem, field: 'pin' });
    if (await limited('setup', headers, 10, 900)) return json(429, { error: 'too_many_attempts' });
    const used = await svc('svc_use_setup_code', { p_company: companyId, p_ref: ref, p_code_hash: codeHash(companyId, input.code) });
    if (!used?.ok) return json(401, { error: used?.reason === 'expired' ? 'code_expired' : used?.reason === 'too_many' ? 'code_blocked' : 'invalid_code', field: 'code' });
    const set = await call(`/auth/v1/admin/users/${used.userId}`, { method: 'PUT', body: { password: String(input.pin) } });
    if (!set.ok) return json(502, { error: 'server_error' });
    await svc('svc_pin_set', { p_company: companyId, p_user: used.userId });
    const m = await svc('svc_member_for_signin', { p_company: companyId, p_ref: ref });
    const s = m && (await session(m.authEmail, String(input.pin)));
    if (!s) return json(502, { error: 'server_error' });
    return json(200, { session: publicSession(s), name: m.name });
  }

  /* ------------------------------------------------------- signed in */

  async function addMember(input, me) {
    const companyId = String(input.companyId || '');
    if (!UUID.test(companyId)) return json(400, { error: 'invalid_request' });
    const name = clean(input.name, 120);
    if (name.length < 2) return json(400, { error: 'invalid_name', field: 'name' });
    const role = String(input.role || '');
    const authority = String(input.authority || 'member');
    if (!ROLES.includes(role) || role === 'owner') return json(400, { error: 'invalid_role', field: 'role' });
    if (!AUTHORITIES.includes(authority)) return json(400, { error: 'invalid_authority', field: 'authority' });
    // Permission first, before an account exists.
    const problem = await svc('svc_people_check', { p_company: companyId, p_actor: me.id, p_authority: authority, p_role: role, p_target: null });
    if (problem) return json(403, { error: problem });

    const created = await call('/auth/v1/admin/users', {
      method: 'POST',
      body: { email: `pin.${randomBytes(12).toString('hex')}@members.fie.invalid`, password: randomBytes(24).toString('base64url'), email_confirm: true },
    });
    if (!created.ok || !created.data?.id) return json(502, { error: 'server_error' });
    const code = newSetupCode();
    const expiresAt = new Date(Date.now() + CODE_HOURS * 3600_000).toISOString();
    try {
      const r = await svc('svc_add_pin_member', {
        p_company: companyId, p_actor: me.id, p_user: created.data.id, p_name: name, p_role: role, p_authority: authority,
        p_department: clean(input.department, 80), p_phone: clean(input.phone, 30), p_code_hash: codeHash(companyId, code), p_expires: expiresAt,
      });
      return json(200, { code, expiresAt, memberRef: r.memberRef, userId: created.data.id });
    } catch (e) {
      await call(`/auth/v1/admin/users/${created.data.id}`, { method: 'DELETE' }).catch(() => {});
      return json(e.code === 'server_error' ? 502 : 403, { error: e.code });
    }
  }

  async function newCode(input, me) {
    const companyId = String(input.companyId || '');
    const userId = String(input.userId || '');
    if (!UUID.test(companyId) || !UUID.test(userId)) return json(400, { error: 'invalid_request' });
    const code = newSetupCode();
    const expiresAt = new Date(Date.now() + CODE_HOURS * 3600_000).toISOString();
    try {
      await svc('svc_new_setup_code', { p_company: companyId, p_actor: me.id, p_user: userId, p_code_hash: codeHash(companyId, code), p_expires: expiresAt });
    } catch (e) {
      return json(e.code === 'server_error' ? 502 : 403, { error: e.code });
    }
    // The old PIN stops working straight away, and so does every device
    // already signed in as them (e.g. someone else used the first link): their
    // sign-ins no longer count in the company (svc_new_setup_code), and their
    // stay-signed-in tokens are revoked here.
    await signOutEverywhere(userId);
    const ref = await call(`/rest/v1/company_members?select=member_ref&company_id=eq.${companyId}&user_id=eq.${userId}`);
    return json(200, { code, expiresAt, memberRef: ref.data?.[0]?.member_ref || null });
  }

  /** New random password, then a global sign-out with it: ends every session of a PIN account. */
  async function signOutEverywhere(userId) {
    const password = randomBytes(24).toString('base64url');
    const set = await call(`/auth/v1/admin/users/${userId}`, { method: 'PUT', body: { password } });
    const email = set.data?.email;
    if (!set.ok || !email) return false;
    const s = await session(email, password);
    if (!s?.access_token) return false;
    const out = await call('/auth/v1/logout?scope=global', { method: 'POST', key: anon, token: s.access_token });
    return out.ok;
  }

  /**
   * Remove someone from a company (CEOs and Administrators). A PIN member's
   * hidden account exists only for this company, so it is deleted too, which
   * ends their sessions. Their records keep their name.
   */
  async function removeMember(input, me) {
    const companyId = String(input.companyId || '');
    const userId = String(input.userId || '');
    if (!UUID.test(companyId) || !UUID.test(userId)) return json(400, { error: 'invalid_request' });
    let r;
    try {
      r = await svc('svc_remove_member', { p_company: companyId, p_actor: me.id, p_user: userId });
    } catch (e) {
      return json(e.code === 'server_error' ? 502 : e.code === 'not_found' ? 404 : 403, { error: e.code });
    }
    // A PIN member's hidden sign-in is locked for good, not deleted, so
    // everything tied to it stays: their feedback, and who did what in the
    // server's audit log. (Their work in the company keeps their name.)
    if (r?.signIn === 'pin' && !r.otherCompanies) {
      await call(`/auth/v1/admin/users/${userId}`, { method: 'PUT', body: { password: randomBytes(24).toString('base64url'), ban_duration: '876000h' } });
    }
    return json(200, { removed: true, name: r?.name || null });
  }

  /**
   * Who a setup link is for: the company's name and the person's first name
   * and initial. Needs the company id and the person's reference (both random,
   * from the link); nothing else about them.
   */
  async function joinInfo(input, headers) {
    const { companyId, ref } = input;
    if (!UUID.test(companyId || '') || !UUID.test(ref || '')) return json(400, { error: 'invalid_request' });
    if (await limited('lookup', headers, 20, 600)) return json(429, { error: 'too_many_attempts' });
    const r = await call(`/rest/v1/company_members?select=display_name,pin_set,companies(name,status,is_demo)&company_id=eq.${companyId}&member_ref=eq.${ref}&status=eq.active&sign_in=eq.pin`);
    const m = r.ok ? r.data?.[0] : null;
    if (!m || m.companies?.status !== 'active' || m.companies?.is_demo) return json(404, { error: 'link_not_found' });
    const [first = '', last = ''] = String(m.display_name || '').trim().split(/\s+/);
    return json(200, { companyId, ref, name: m.companies.name, label: `${first}${last ? ` ${last[0]}.` : ''}`, needsSetup: !m.pin_set });
  }

  /**
   * A one-time password reset link for someone who signs in with email, for
   * a manager (or the FIE team) to pass on when the reset email can't reach
   * them. Only for people the caller may manage; always written to the audit
   * log. The link itself is never stored or logged.
   */
  async function resetLink(input, me) {
    const companyId = String(input.companyId || '');
    const userId = String(input.userId || '');
    if (!UUID.test(companyId) || !UUID.test(userId)) return json(400, { error: 'invalid_request' });
    if (userId === me.id) return json(400, { error: 'cannot_change_self' });
    const rows = await call(`/rest/v1/company_members?select=role,authority,sign_in,display_name,email&company_id=eq.${companyId}&user_id=eq.${userId}`);
    const target = rows.ok ? rows.data?.[0] : null;
    if (!target) return json(404, { error: 'not_found' });
    if (target.sign_in !== 'email') return json(400, { error: 'not_an_email_member' });
    if (!(await svc('svc_is_admin', { p_user: me.id }))) {
      const problem = await svc('svc_people_check', { p_company: companyId, p_actor: me.id, p_authority: target.authority, p_role: target.role, p_target: userId });
      if (problem) return json(403, { error: problem });
    }
    const user = await call(`/auth/v1/admin/users/${userId}`);
    const email = String(user.data?.email || '').toLowerCase();
    if (!user.ok || !email) return json(404, { error: 'not_found' });
    const gen = await call('/auth/v1/admin/generate_link', { method: 'POST', body: { type: 'recovery', email, redirect_to: site ? `${site}/` : undefined } });
    const link = gen.data?.action_link || gen.data?.properties?.action_link || null;
    if (!link) return json(502, { error: 'link_failed' });
    await call('/rest/v1/admin_audit', {
      method: 'POST', headers: { Prefer: 'return=minimal' },
      body: { company_id: companyId, actor: me.id, action: 'member.reset_link', target: (target.display_name || email).slice(0, 200), detail: {} },
    });
    return json(200, { link, email });
  }

  /** For the Console: waiting requests whose email already has an FIE account, and its companies. */
  async function requestAccounts(me) {
    if (!(await svc('svc_is_admin', { p_user: me.id }))) return json(403, { error: 'no_access' });
    const list = await call('/rest/v1/registration_requests?status=eq.pending&select=id,email');
    const out = {};
    for (const r of (list.ok && Array.isArray(list.data) ? list.data : [])) {
      const userId = await svc('svc_user_by_email', { p_email: r.email });
      if (!userId) continue;
      const m = await call(`/rest/v1/company_members?user_id=eq.${userId}&select=status,companies(name)`);
      const admin = await svc('svc_is_admin', { p_user: userId });
      out[r.id] = { companies: (m.ok && Array.isArray(m.data) ? m.data : []).map((x) => x.companies?.name).filter(Boolean), developer: Boolean(admin) };
    }
    return json(200, { accounts: out });
  }

  async function approve(input, me) {
    if (!(await svc('svc_is_admin', { p_user: me.id }))) return json(403, { error: 'no_access' });
    const requestId = String(input.requestId || '');
    if (!UUID.test(requestId)) return json(400, { error: 'invalid_request' });
    const request = await svc('svc_request', { p_request: requestId });
    if (!request) return json(404, { error: 'not_found' });
    if (request.status !== 'pending') return json(409, { error: 'already_decided' });
    // A purchase that upgrades a trial: the company already exists, its CEO already has an account.
    if (request.kind === 'access' && request.upgrade_company) {
      const ceo = await svc('svc_user_by_email', { p_email: request.email });
      try {
        const companyId = await svc('svc_approve_request', { p_request: requestId, p_actor: me.id, p_ceo: ceo, p_company_name: null });
        return json(200, { companyId, upgraded: true });
      } catch (e) {
        return json(e.code === 'server_error' ? 502 : 409, { error: e.code });
      }
    }
    const companyName = clean(input.companyName, 120) || request.company_name;
    if (await svc('svc_name_taken', { p_name: companyName })) return json(409, { error: 'company_name_taken', field: 'companyName' });

    // The CEO's account: invited by email (they choose their own password),
    // or their existing FIE account.
    let userId = await svc('svc_user_by_email', { p_email: request.email });
    let emailed = false;
    let link = null;
    if (!userId && env.FIE_AUTH_EMAILS === 'on') {
      const invite = await call(`/auth/v1/invite${site ? `?redirect_to=${encodeURIComponent(`${site}/`)}` : ''}`, { method: 'POST', body: { email: request.email, data: { name: request.ceo_name } } });
      if (invite.ok && invite.data?.id) { userId = invite.data.id; emailed = true; }
    }
    if (!userId) {
      // No email (Supabase can't reach outside addresses until it sends
      // through your own domain; FIE_AUTH_EMAILS=on once it does), or it
      // failed: a one-time link the pilot admin sends on themselves.
      const gen = await call('/auth/v1/admin/generate_link', { method: 'POST', body: { type: 'invite', email: request.email, redirect_to: site ? `${site}/` : undefined } });
      userId = gen.data?.id || gen.data?.user?.id || null;
      link = gen.data?.action_link || gen.data?.properties?.action_link || null;
      if (!userId) return json(502, { error: 'invite_failed' });
    }
    // An email that already has an FIE account gets no invitation from
    // Supabase; give the admin a link to set a new password, to send on.
    const existingAccount = !emailed && !link;
    if (existingAccount) {
      const gen = await call('/auth/v1/admin/generate_link', { method: 'POST', body: { type: 'recovery', email: request.email, redirect_to: site ? `${site}/` : undefined } });
      link = gen.data?.action_link || gen.data?.properties?.action_link || null;
    }
    try {
      const companyId = await svc('svc_approve_request', { p_request: requestId, p_actor: me.id, p_ceo: userId, p_company_name: companyName });
      return json(200, { companyId, emailed, existingAccount, link });
    } catch (e) {
      return json(e.code === 'server_error' ? 502 : 409, { error: e.code });
    }
  }

  /**
   * Give another person access to the FIE Console (developers only). A new
   * account gets a one-time link to choose a password; an existing account
   * just signs in at /admin. Never someone who belongs to a company.
   */
  async function addDeveloper(input, me) {
    if (!(await svc('svc_is_admin', { p_user: me.id }))) return json(403, { error: 'no_access' });
    const email = String(input.email || '').trim().toLowerCase();
    if (!EMAIL.test(email) || email.length > 200) return json(400, { error: 'invalid_email', field: 'email' });
    let userId = await svc('svc_user_by_email', { p_email: email });
    let link = null;
    if (userId) {
      const busy = await call(`/rest/v1/company_members?select=company_id,companies!inner(is_demo)&user_id=eq.${userId}&companies.is_demo=eq.false&limit=1`);
      if (busy.ok && busy.data?.length) return json(409, { error: 'in_a_company', field: 'email' });
    } else {
      const gen = await call('/auth/v1/admin/generate_link', { method: 'POST', body: { type: 'invite', email, redirect_to: site ? `${site}/admin` : undefined } });
      userId = gen.data?.id || gen.data?.user?.id || null;
      link = gen.data?.action_link || gen.data?.properties?.action_link || null;
      if (!userId) return json(502, { error: 'invite_failed' });
    }
    try {
      await svc('svc_add_developer', { p_actor: me.id, p_user: userId });
    } catch (e) {
      return json(e.code === 'in_a_company' ? 409 : e.code === 'server_error' ? 502 : 403, { error: e.code, field: e.code === 'in_a_company' ? 'email' : undefined });
    }
    return json(200, { email, link, existingAccount: !link });
  }

  async function reject(input, me) {
    const requestId = String(input.requestId || '');
    if (!UUID.test(requestId)) return json(400, { error: 'invalid_request' });
    const r = await call('/rest/v1/rpc/admin_reject_request', { method: 'POST', key: anon, token: me.token, body: { p_request: requestId, p_note: clean(input.note, 500) } });
    if (!r.ok) return json(r.status === 401 ? 401 : 403, { error: codeOf(r) || 'no_access' });
    return json(200, { ok: true });
  }

  return async function handle({ method, headers = {}, body }) {
    if (method !== 'POST') return json(405, { error: 'method_not_allowed' });
    if (!url || !anon || !service) return json(503, { error: 'not_configured' });
    let input = body;
    if (typeof input === 'string') { try { input = JSON.parse(input || '{}'); } catch { return json(400, { error: 'invalid_request' }); } }
    if (!input || typeof input !== 'object') return json(400, { error: 'invalid_request' });
    try {
      switch (input.action) {
        case 'register': return await register(input, headers);
        case 'lookup': return await lookup(input, headers);
        case 'signin': return await signin(input, headers);
        case 'setup': return await setup(input, headers);
        case 'join-info': return await joinInfo(input, headers);
        default: break;
      }
      const me = await caller(headers);
      if (!me) return json(401, { error: 'not_signed_in' });
      switch (input.action) {
        case 'add-member': return await addMember(input, me);
        case 'new-code': return await newCode(input, me);
        case 'reset-link': return await resetLink(input, me);
        case 'remove-member': return await removeMember(input, me);
        case 'approve': return await approve(input, me);
        case 'request-accounts': return await requestAccounts(me);
        case 'reject': return await reject(input, me);
        case 'add-developer': return await addDeveloper(input, me);
        default: return json(400, { error: 'invalid_request' });
      }
    } catch (e) {
      return json(e.code && e.code !== 'server_error' ? 400 : 502, { error: e.code || 'server_error' });
    }
  };
}

export default async function handler(req, res) {
  let body = req.body;
  if (body === undefined) {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) { size += chunk.length; if (size > 20_000) break; chunks.push(chunk); }
    body = Buffer.concat(chunks).toString('utf8');
  }
  const handle = createAccess();
  const { status, body: out } = await handle({ method: req.method, headers: req.headers, body }).catch(() => json(500, { error: 'server_error' }));
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(out));
}

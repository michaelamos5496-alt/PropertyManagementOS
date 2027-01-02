/**
 * POST /api/portal: the tenant portal (view only). Server only.
 *
 * Staff (their own Supabase token; the database re-checks their role and
 * property clearance):
 *   status { companyId, tenantId } → { state, lastSeen }
 *   invite { companyId, tenantId } → { ref, code, expiresAt }   the link, shown once
 *   off    { companyId, tenantId }
 *
 * Tenants (no FIE account; each call rate limited per network address):
 *   info    { ref }            → { company, name, needsSetup }
 *   setup   { ref, code, pin } → signs in (HttpOnly cookie)
 *   signin  { ref, pin }       → signs in
 *   data    {}                 → that tenant's own records only
 *   signout {}
 *
 * PINs are stored as scrypt hashes, link codes as HMACs. The cookie is signed
 * and carries the access "epoch": a new link or turning access off ends it.
 */
import { createHmac, randomBytes, randomUUID, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { newSetupCode, pinProblem } from './access.js';

const scrypt = promisify(scryptCb);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CODE_DAYS = 7;
const SESSION_DAYS = 30;
const COOKIE = 'fie_portal';
const json = (status, body, cookie) => ({ status, body, cookie });
const same = (a, b) => { const x = Buffer.from(String(a)); const y = Buffer.from(String(b)); return x.length === y.length && timingSafeEqual(x, y); };

export async function hashPin(pin) {
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${(await scrypt(String(pin), salt, 32)).toString('hex')}`;
}
export async function pinMatches(pin, stored) {
  const [salt, hash] = String(stored || '').split(':');
  return Boolean(salt && hash) && same((await scrypt(String(pin), salt, 32)).toString('hex'), hash);
}

export function createPortal(env = process.env, fetchImpl = fetch) {
  const url = String(env.SUPABASE_URL || '').replace(/\/+$/, '');
  const anon = env.SUPABASE_ANON_KEY;
  const service = env.SUPABASE_SERVICE_ROLE_KEY;
  const hmac = (label, value) => createHmac('sha256', String(service)).update(`${label}:${value}`).digest('hex');
  const codeHash = (ref, code) => hmac(`portal-code:${ref}`, String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, ''));

  async function call(path, { method = 'POST', key = service, token = key, body } = {}) {
    const res = await fetchImpl(`${url}${path}`, { method, headers: { apikey: key, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = null; }
    return { ok: res.ok, data };
  }
  async function svc(fn, args) {
    const r = await call(`/rest/v1/rpc/${fn}`, { body: args });
    if (!r.ok) { const m = r.data?.message; const e = new Error('db'); e.code = typeof m === 'string' && /^[a-z_]+$/.test(m) ? m : 'server_error'; throw e; }
    return r.data;
  }
  async function limited(kind, headers, max, seconds) {
    const address = String(headers['x-forwarded-for'] || '').split(',')[0].trim() || String(headers['x-real-ip'] || '') || 'unknown';
    return !(await svc('svc_rate', { p_bucket: `portal-${kind}:${hmac('ip', address).slice(0, 32)}`, p_max: max, p_seconds: seconds }));
  }

  const cookie = (value, seconds) => `${COOKIE}=${value}; Path=/api/portal; Max-Age=${seconds}; HttpOnly; Secure; SameSite=Strict`;
  function openSession(ref, epoch) {
    const body = `${ref}.${epoch}.${Math.floor(Date.now() / 1000) + SESSION_DAYS * 86400}`;
    return cookie(`${body}.${hmac('portal-session', body)}`, SESSION_DAYS * 86400);
  }
  function readSession(headers) {
    const raw = String(headers.cookie || '').split(/;\s*/).find((c) => c.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1) || '';
    const [ref, epoch, exp, mac] = raw.split('.');
    if (!mac || !UUID.test(ref) || !/^\d+$/.test(epoch) || !same(mac, hmac('portal-session', `${ref}.${epoch}.${exp}`))) return null;
    return Number(exp) * 1000 > Date.now() ? { ref, epoch: Number(epoch) } : null;
  }

  async function staff(input, headers) {
    const auth = String(headers.authorization || '');
    const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
    const me = token ? await call('/auth/v1/user', { method: 'GET', key: anon, token }) : null;
    if (!me?.ok || !me.data?.id) return json(401, { error: 'not_signed_in' });
    const { companyId, tenantId } = input;
    if (!UUID.test(companyId || '') || typeof tenantId !== 'string' || !tenantId || tenantId.length > 200) return json(400, { error: 'invalid_request' });
    const who = { p_company: companyId, p_actor: me.data.id, p_tenant: tenantId };
    if (input.action === 'status') return json(200, await svc('svc_portal_status', who));
    if (input.action === 'off') { await svc('svc_portal_off', who); return json(200, { ok: true }); }
    const ref = randomUUID();
    const code = newSetupCode();
    const expiresAt = new Date(Date.now() + CODE_DAYS * 86400_000).toISOString();
    await svc('svc_portal_invite', { ...who, p_ref: ref, p_code_hash: codeHash(ref, code), p_expires: expiresAt });
    return json(200, { ref, code, expiresAt });
  }

  async function info(input, headers) {
    if (await limited('info', headers, 60, 600)) return json(429, { error: 'too_many_attempts' });
    const r = await svc('svc_portal_info', { p_ref: input.ref });
    return r ? json(200, r) : json(404, { error: 'link_not_found' });
  }
  async function setup(input, headers) {
    const problem = pinProblem(input.pin);
    if (problem) return json(400, { error: 'weak_pin', message: problem });
    if (await limited('setup', headers, 20, 900)) return json(429, { error: 'too_many_attempts' });
    const r = await svc('svc_portal_setup', { p_ref: input.ref, p_code_hash: codeHash(input.ref, input.code), p_pin_hash: await hashPin(input.pin) });
    return r?.ok ? json(200, { ok: true }, openSession(input.ref, r.epoch)) : json(401, { error: r?.reason || 'invalid_code' });
  }
  async function signin(input, headers) {
    if (!/^\d{6}$/.test(String(input.pin || ''))) return json(400, { error: 'invalid_pin_format' });
    if (await limited('signin', headers, 40, 900)) return json(429, { error: 'too_many_attempts' });
    const a = await svc('svc_portal_attempt', { p_ref: input.ref });
    if (!a) return json(404, { error: 'link_not_found' });
    if (a.needsSetup) return json(409, { error: 'needs_setup' });
    if (a.locked) return json(423, { error: 'locked', until: a.until || null });
    if (!(await pinMatches(input.pin, a.pinHash))) return json(401, { error: 'signin_failed', attemptsLeft: a.attemptsLeft });
    await svc('svc_portal_signed_in', { p_ref: input.ref, p_epoch: a.epoch });
    return json(200, { ok: true }, openSession(input.ref, a.epoch));
  }
  async function data(headers) {
    const s = readSession(headers);
    if (!s) return json(401, { error: 'not_signed_in' });
    const r = await svc('svc_portal_data', { p_ref: s.ref, p_epoch: s.epoch });
    return r ? json(200, { ...r, ref: s.ref }) : json(401, { error: 'not_signed_in' }, cookie('', 0));
  }

  return async function handle({ method, headers = {}, body }) {
    if (method !== 'POST') return json(405, { error: 'method_not_allowed' });
    if (!url || !anon || !service) return json(503, { error: 'not_configured' });
    let input = body;
    if (typeof input === 'string') { try { input = JSON.parse(input || '{}'); } catch { input = null; } }
    if (!input || typeof input !== 'object') return json(400, { error: 'invalid_request' });
    try {
      if (['status', 'invite', 'off'].includes(input.action)) return await staff(input, headers);
      if (input.action === 'signout') return json(200, { ok: true }, cookie('', 0));
      if (input.action === 'data') return await data(headers);
      if (!['info', 'setup', 'signin'].includes(input.action) || !UUID.test(input.ref || '')) return json(400, { error: 'invalid_request' });
      return await { info, setup, signin }[input.action](input, headers);
    } catch (e) {
      const code = e.code || 'server_error';
      return json({ no_access: 403, outside_clearance: 403, not_found: 404 }[code] || 502, { error: code });
    }
  };
}

export default async function handler(req, res) {
  let body = req.body;
  if (body === undefined) {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) { size += chunk.length; if (size > 5_000) break; chunks.push(chunk); }
    body = Buffer.concat(chunks).toString('utf8');
  }
  const r = await createPortal()({ method: req.method, headers: req.headers, body }).catch(() => json(500, { error: 'server_error' }));
  res.statusCode = r.status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  if (r.cookie) res.setHeader('Set-Cookie', r.cookie);
  res.end(JSON.stringify(r.body));
}

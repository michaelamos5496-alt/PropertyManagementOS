/**
 * POST /api/invite — sends FIE invitation emails.
 *
 * The only code that uses the Supabase service-role key, and it runs on the
 * server (a Vercel function; locally, scripts/serve.mjs). The key comes from
 * the SUPABASE_SERVICE_ROLE_KEY environment variable and is never sent to a
 * browser.
 *
 * Every request is checked as the person making it, using their own sign-in
 * token, before the service key is touched:
 *   { kind: 'member', companyId, email, role }
 *       invite_member() runs AS THE CALLER, so the database decides whether
 *       they may invite to that company (owner/manager of it, limits, roles).
 *   { kind: 'participant', email, note }
 *       adds the email to pilot_access AS THE CALLER; Row Level Security only
 *       allows that for pilot admins.
 * Only after that succeeds does the service key send the invitation email.
 */

const json = (status, body) => ({ status, body });

export async function handleInvite({ method, headers = {}, body }, env = process.env) {
  if (method !== 'POST') return json(405, { error: 'method_not_allowed' });
  const url = String(env.SUPABASE_URL || '').replace(/\/+$/, '');
  const anon = env.SUPABASE_ANON_KEY;
  const service = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !anon) return json(500, { error: 'not_configured' });

  const auth = String(headers.authorization || headers.Authorization || '');
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  if (!token) return json(401, { error: 'not_signed_in' });

  let input = body;
  if (typeof input === 'string') { try { input = JSON.parse(input); } catch { return json(400, { error: 'invalid_request' }); } }
  const kind = input?.kind;
  const email = String(input?.email || '').trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 254) return json(400, { error: 'invalid_email' });

  const asCaller = (path, init = {}) => fetch(`${url}${path}`, {
    ...init,
    headers: { apikey: anon, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(init.headers || {}) },
  });
  const failure = async (res) => {
    const text = await res.text().catch(() => '');
    let parsed = {}; try { parsed = JSON.parse(text); } catch { /* not JSON */ }
    const code = /^[a-z_]+$/.test(parsed.message || '') ? parsed.message : res.status === 401 ? 'not_signed_in' : res.status === 403 ? 'no_access' : 'server_error';
    return json(res.status === 401 ? 401 : res.status >= 500 ? 502 : 403, { error: code });
  };

  let outcome;
  if (kind === 'member') {
    const companyId = String(input.companyId || '');
    if (!/^[0-9a-f-]{36}$/i.test(companyId)) return json(400, { error: 'invalid_request' });
    const res = await asCaller('/rest/v1/rpc/invite_member', { method: 'POST', body: JSON.stringify({ p_company: companyId, p_email: email, p_role: String(input.role || '') }) });
    if (!res.ok) return failure(res);
    outcome = await res.json(); // { status: 'added' | 'invited' }
    if (outcome?.status === 'added') return json(200, { status: 'added', emailed: false });
  } else if (kind === 'participant') {
    const note = String(input.note || '').slice(0, 200);
    const res = await asCaller('/rest/v1/pilot_access?on_conflict=email', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify({ email, note, status: 'active' }),
    });
    if (!res.ok) return failure(res);
    outcome = { status: 'invited' };
  } else {
    return json(400, { error: 'invalid_request' });
  }

  // Permission confirmed by the database. Now send the email.
  if (!service) return json(200, { status: outcome.status, emailed: false, reason: 'email_not_configured' });
  const redirect = String(env.FIE_SITE_URL || '').replace(/\/+$/, '');
  const invite = await fetch(`${url}/auth/v1/invite${redirect ? `?redirect_to=${encodeURIComponent(redirect + '/')}` : ''}`, {
    method: 'POST',
    headers: { apikey: service, Authorization: `Bearer ${service}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  });
  if (invite.ok) return json(200, { status: outcome.status, emailed: true });
  const text = await invite.text().catch(() => '');
  // Already has an account: they can sign in; access is granted when they do.
  if (invite.status === 422 || /already/i.test(text)) return json(200, { status: outcome.status, emailed: false, reason: 'already_registered' });
  return json(200, { status: outcome.status, emailed: false, reason: 'email_failed' });
}

export default async function handler(req, res) {
  let body = req.body;
  if (body === undefined) {
    const chunks = [];
    for await (const chunk of req) { chunks.push(chunk); if (chunks.reduce((n, c) => n + c.length, 0) > 10_000) break; }
    body = Buffer.concat(chunks).toString('utf8');
  }
  const { status, body: out } = await handleInvite({ method: req.method, headers: req.headers, body }).catch((e) => {
    console.error('invite failed', e?.message);
    return json(500, { error: 'server_error' });
  });
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(out));
}

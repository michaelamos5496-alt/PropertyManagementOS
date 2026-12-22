// api/access.js with a fake Supabase (no network): input checks, PIN rules,
// setup codes, what reaches the database and what reaches the browser.
const P = process.argv[2];
const { createAccess, pinProblem, newSetupCode } = await import(P + '/api/access.js');
let ok = 0, bad = 0;
const t = (name, cond, extra = '') => { if (cond) { ok++; console.log('ok  ', name); } else { bad++; console.log('FAIL', name, extra); } };

// ---------------------------------------------------------------- PIN rules
for (const pin of ['123456', '111111', '654321', '123123', '121212', '12345', '1234567', 'abcdef', '', null]) t(`PIN ${pin} is refused`, Boolean(pinProblem(pin)));
for (const pin of ['482913', '730415', '905172']) t(`PIN ${pin} is accepted`, pinProblem(pin) === '');

// ---------------------------------------------------------------- setup codes
const codes = Array.from({ length: 300 }, () => newSetupCode());
t('setup codes look like ABCD-2345', codes.every((c) => /^[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(c)));
t('setup codes avoid look-alike characters (0 O 1 I L)', codes.every((c) => !/[01OIL]/.test(c)));
t('setup codes differ', new Set(codes).size === codes.length);

// ---------------------------------------------------------------- fake Supabase
const SERVICE = 'service-key-never-sent-to-browsers';
const CO = '11111111-1111-4111-8111-111111111111';
const REF = '22222222-2222-4222-8222-222222222222';
const USER = '33333333-3333-4333-8333-333333333333';
let calls = [];
let db = {};
const reply = (status, data) => ({ ok: status < 400, status, text: async () => (data === undefined ? '' : JSON.stringify(data)) });
async function fakeFetch(url, init) {
  const path = url.replace('https://fake.supabase.co', '');
  const body = init.body ? JSON.parse(init.body) : undefined;
  calls.push({ path, body, auth: init.headers.Authorization });
  if (path.startsWith('/rest/v1/rpc/')) {
    const fn = path.slice(13);
    if (fn in db) { const r = db[fn]; return typeof r === 'function' ? r(body) : reply(200, r); }
    return reply(200, null);
  }
  if (path === '/auth/v1/token?grant_type=password') {
    return body.password === '482913' && body.email === 'pin.abc@members.fie.invalid'
      ? reply(200, { access_token: 'at', refresh_token: 'rt', expires_in: 3600, user: { id: USER, email: body.email } })
      : reply(400, { error: 'invalid_grant' });
  }
  if (path === '/auth/v1/user') return init.headers.Authorization === 'Bearer good-token' ? reply(200, { id: USER, email: 'ceo@example.com' }) : reply(401, {});
  if (path.startsWith('/auth/v1/admin/users')) return reply(200, { id: USER });
  return reply(404, {});
}
const access = createAccess({ SUPABASE_URL: 'https://fake.supabase.co', SUPABASE_ANON_KEY: 'anon', SUPABASE_SERVICE_ROLE_KEY: SERVICE }, fakeFetch);
const post = (body, headers = {}) => access({ method: 'POST', headers: { 'x-forwarded-for': '10.0.0.1', ...headers }, body });
const reset = (fns = {}) => { calls = []; db = { svc_rate: true, ...fns }; };

reset();
t('only POST is accepted', (await access({ method: 'GET', headers: {} })).status === 405);
t('a broken body is refused', (await post('{not json')).status === 400);
t('an unknown action needs sign-in first', (await post({ action: 'drop-tables' })).status === 401);
t('not configured: refuses instead of guessing', (await createAccess({}, fakeFetch)({ method: 'POST', body: {} })).status === 503);

// Registration
reset({ svc_register: { duplicate: false }, svc_owner_emails: [] });
let r = await post({ action: 'register', companyName: 'Kwahu Lettings', ceoName: 'Ama Mensah', email: 'AMA@Example.com', phone: '024 412 3456' });
const reg = calls.find((c) => c.path.endsWith('svc_register'));
t('a registration request is stored', r.status === 200 && reg?.body.p_email === 'ama@example.com' && reg.body.p_company_name === 'Kwahu Lettings');
t('database calls use the service key, server-side only', reg?.auth === `Bearer ${SERVICE}`);
t('the reply never contains the service key', !JSON.stringify(r).includes(SERVICE));
reset({ svc_register: { duplicate: false } });
r = await post({ action: 'register', companyName: 'Spam', ceoName: 'Bot', email: 'bot@example.com', website: 'http://x' });
t('the spam trap answers OK and stores nothing', r.status === 200 && calls.length === 0);
{
  const members = (rows) => async (url, init) => (url.includes('/rest/v1/company_members') ? reply(200, rows) : fakeFetch(url, init));
  const ask = (rows, body) => createAccess({ SUPABASE_URL: 'https://fake.supabase.co', SUPABASE_ANON_KEY: 'anon', SUPABASE_SERVICE_ROLE_KEY: SERVICE }, members(rows))({ method: 'POST', headers: { 'x-forwarded-for': '10.0.0.9' }, body: { action: 'register', companyName: 'Kwahu Lettings', ceoName: 'Ama Mensah', email: 'ama@example.com', ...body } });
  reset({ svc_register: { duplicate: false }, svc_owner_emails: [] });
  let x = await ask([{ authority: 'manager', companies: { is_demo: false, trial_until: null } }], {});
  t('an email already in a company is turned back, pointing at the email field', x.status === 409 && x.body.error === 'email_in_use' && x.body.field === 'email' && !calls.some((c) => c.path.endsWith('svc_register')));
  reset({ svc_register: { duplicate: false }, svc_owner_emails: [] });
  x = await ask([{ authority: 'ceo', companies: { is_demo: false, trial_until: '2027-01-01T00:00:00Z' } }], { kind: 'access' });
  t('a trial CEO buying with the same email goes through (the upgrade)', x.status === 200 && calls.some((c) => c.path.endsWith('svc_register')));
  reset({ svc_register: { duplicate: false }, svc_owner_emails: [] });
  x = await ask([{ authority: 'ceo', companies: { is_demo: false, trial_until: '2027-01-01T00:00:00Z' } }], { kind: 'demo' });
  t('…but the same trial CEO can’t start a second trial', x.status === 409 && x.body.error === 'email_in_use');
  reset({ svc_register: { duplicate: false }, svc_owner_emails: [] });
  x = await ask([{ authority: 'owner', companies: { is_demo: true, trial_until: null } }], {});
  t('being in the shared demo company doesn’t count', x.status === 200);
}
reset();
t('a bad email is refused', (await post({ action: 'register', companyName: 'Kwahu', ceoName: 'Ama', email: 'nope' })).body.error === 'invalid_email');
t('a missing company name is refused', (await post({ action: 'register', companyName: 'K', ceoName: 'Ama', email: 'a@example.com' })).body.field === 'companyName');
t('a bad phone number is refused', (await post({ action: 'register', companyName: 'Kwahu', ceoName: 'Ama', email: 'a@example.com', phone: 'call me' })).body.field === 'phone');
reset({ svc_rate: false });
t('too many requests from one address are refused', (await post({ action: 'register', companyName: 'Kwahu', ceoName: 'Ama', email: 'a@example.com' })).status === 429);
t('the rate-limit bucket holds a hash, not the address', !JSON.stringify(calls).includes('10.0.0.1'));

// Lookup
reset({ svc_lookup_company: null });
t('an unknown company is not found', (await post({ action: 'lookup', company: 'Nowhere' })).status === 404);

// PIN sign-in
reset({ svc_member_for_signin: { userId: USER, authEmail: 'pin.abc@members.fie.invalid', pinSet: true, lockedUntil: null, name: 'Yaw Boateng' }, svc_signin_result: { ok: true } });
r = await post({ action: 'signin', companyId: CO, ref: REF, pin: '482913' });
t('the right PIN returns a session', r.status === 200 && r.body.session.access_token === 'at');
t('the hidden sign-in address is not returned', !JSON.stringify(r.body).includes('members.fie'));
reset({ svc_member_for_signin: { userId: USER, authEmail: 'pin.abc@members.fie.invalid', pinSet: true, lockedUntil: null }, svc_signin_result: { ok: false, attemptsLeft: 3 } });
r = await post({ action: 'signin', companyId: CO, ref: REF, pin: '000999' });
t('a wrong PIN says how many tries are left', r.status === 401 && r.body.attemptsLeft === 3);
t('the failure is recorded', calls.some((c) => c.path.endsWith('svc_signin_result') && c.body.p_ok === false));
reset({ svc_member_for_signin: { userId: USER, authEmail: 'x', pinSet: true, lockedUntil: new Date(Date.now() + 600000).toISOString() } });
r = await post({ action: 'signin', companyId: CO, ref: REF, pin: '482913' });
t('a locked account is refused without trying the PIN', r.status === 423 && !calls.some((c) => c.path.startsWith('/auth/v1/token')));
reset({ svc_member_for_signin: { userId: USER, authEmail: 'x', pinSet: true, lockedUntil: 'infinity' } });
r = await post({ action: 'signin', companyId: CO, ref: REF, pin: '482913' });
t('a lock until a manager unlocks it has no end time', r.status === 423 && r.body.until === null);
reset({ svc_member_for_signin: { userId: USER, authEmail: 'x', pinSet: false } });
t('before setup, sign-in asks for the setup code', (await post({ action: 'signin', companyId: CO, ref: REF, pin: '482913' })).body.error === 'needs_setup');
reset({ svc_member_for_signin: null });
t('an unknown person gets the same answer as a wrong PIN', (await post({ action: 'signin', companyId: CO, ref: REF, pin: '482913' })).body.error === 'signin_failed');
reset();
t('a PIN that is not 6 digits is refused', (await post({ action: 'signin', companyId: CO, ref: REF, pin: '4829' })).body.error === 'invalid_pin_format');
t('ids must be real ids', (await post({ action: 'signin', companyId: 'x; drop', ref: REF, pin: '482913' })).body.error === 'invalid_request');

// Setup code
reset({ svc_use_setup_code: (b) => reply(200, { ok: false, reason: 'invalid' }) });
r = await post({ action: 'setup', companyId: CO, ref: REF, code: 'abcd-efgh', pin: '482913' });
const used = calls.find((c) => c.path.endsWith('svc_use_setup_code'));
t('a setup code is checked by its hash only', used && /^[0-9a-f]{64}$/.test(used.body.p_code_hash) && !JSON.stringify(used.body).includes('ABCDEFGH') && !JSON.stringify(used.body).toLowerCase().includes('abcd'));
t('a wrong setup code is refused', r.status === 401 && r.body.error === 'invalid_code');
reset();
t('an easy PIN is refused at setup', (await post({ action: 'setup', companyId: CO, ref: REF, code: 'ABCD-EFGH', pin: '111111' })).body.error === 'weak_pin');
const hashes = [];
for (const code of ['ABCD-EFGH', 'abcdefgh', ' abcd efgh ']) {
  reset({ svc_use_setup_code: { ok: false } });
  await post({ action: 'setup', companyId: CO, ref: REF, code, pin: '482913' });
  hashes.push(calls.find((c) => c.path.endsWith('svc_use_setup_code'))?.body.p_code_hash);
}
t('setup codes are case- and spacing-insensitive', hashes[0] && hashes.every((h) => h === hashes[0]));

// Signed-in actions
reset();
t('adding a member needs a signed-in caller', (await post({ action: 'add-member', companyId: CO, name: 'Yaw', role: 'facility_officer', authority: 'member' })).status === 401);
t('a forged token is refused', (await post({ action: 'add-member', companyId: CO, name: 'Yaw', role: 'facility_officer', authority: 'member' }, { authorization: 'Bearer forged' })).status === 401);
reset({ svc_people_check: 'authority_too_high' });
r = await post({ action: 'add-member', companyId: CO, name: 'Yaw Boateng', role: 'facility_officer', authority: 'administrator' }, { authorization: 'Bearer good-token' });
t('the server decides who may add whom', r.status === 403 && r.body.error === 'authority_too_high' && !calls.some((c) => c.path.startsWith('/auth/v1/admin')));
t('the caller is identified by their token, not by anything they send', calls.find((c) => c.path.endsWith('svc_people_check'))?.body.p_actor === USER);
reset();
t('a CEO can’t be added as a PIN member', (await post({ action: 'add-member', companyId: CO, name: 'Yaw', role: 'owner', authority: 'ceo' }, { authorization: 'Bearer good-token' })).body.error === 'invalid_role');
reset({ svc_people_check: null, svc_add_pin_member: { memberRef: REF } });
r = await post({ action: 'add-member', companyId: CO, name: 'Yaw Boateng', role: 'facility_officer', authority: 'member' }, { authorization: 'Bearer good-token' });
const added = calls.find((c) => c.path.endsWith('svc_add_pin_member'));
t('a PIN member is added with a one-time code shown once', r.status === 200 && /^[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(r.body.code) && r.body.memberRef === REF);
t('only the code’s hash is stored', added && !JSON.stringify(added.body).includes(r.body.code) && !JSON.stringify(added.body).includes(r.body.code.replace('-', '')));
// Password reset links (email can't reach the person)
const OTHER = '44444444-4444-4444-8444-444444444444';
const withMember = (member, extra = {}) => {
  reset({ svc_is_admin: false, svc_people_check: null, ...extra });
  const base = fakeFetch;
  return async (url, init) => {
    const path = url.replace('https://fake.supabase.co', '');
    if (path.startsWith('/rest/v1/company_members')) { calls.push({ path }); return reply(200, member ? [member] : []); }
    if (path === `/auth/v1/admin/users/${OTHER}`) { calls.push({ path }); return reply(200, { id: OTHER, email: 'kojo@example.com' }); }
    if (path === '/auth/v1/admin/generate_link') { calls.push({ path, body: JSON.parse(init.body) }); return reply(200, { action_link: 'https://fake.supabase.co/auth/v1/verify?token=SECRET-TOKEN&type=recovery' }); }
    if (path === '/rest/v1/admin_audit') { calls.push({ path, body: JSON.parse(init.body) }); return reply(201); }
    return base(url, init);
  };
};
const linkApi = (f) => createAccess({ SUPABASE_URL: 'https://fake.supabase.co', SUPABASE_ANON_KEY: 'anon', SUPABASE_SERVICE_ROLE_KEY: SERVICE, FIE_SITE_URL: 'https://fie.example.com' }, f);
const askLink = (f, body, token = 'good-token') => linkApi(f)({ method: 'POST', headers: { authorization: `Bearer ${token}` }, body: { action: 'reset-link', companyId: CO, ...body } });
const kojo = { role: 'manager', authority: 'administrator', sign_in: 'email', display_name: 'Kojo Asante', email: 'kojo@example.com' };

t('a reset link needs a signed-in caller', (await askLink(withMember(kojo), { userId: OTHER }, 'forged')).status === 401);
r = await askLink(withMember(kojo), { userId: USER });
t('nobody makes a reset link for themselves', r.status === 400 && r.body.error === 'cannot_change_self');
r = await askLink(withMember({ ...kojo, sign_in: 'pin' }), { userId: OTHER });
t('PIN members get a setup code, not a reset link', r.status === 400 && r.body.error === 'not_an_email_member');
r = await askLink(withMember(null), { userId: OTHER });
t('someone outside the company: not found', r.status === 404);
let f = withMember(kojo, { svc_people_check: 'authority_too_high' });
r = await askLink(f, { userId: OTHER });
t('only someone above them may make a reset link', r.status === 403 && r.body.error === 'authority_too_high' && !calls.some((c) => c.path === '/auth/v1/admin/generate_link'));
f = withMember(kojo);
r = await askLink(f, { userId: OTHER });
const gen = calls.find((c) => c.path === '/auth/v1/admin/generate_link');
const audit = calls.find((c) => c.path === '/rest/v1/admin_audit');
t('a manager above them gets a one-time recovery link', r.status === 200 && r.body.link.includes('type=recovery') && r.body.email === 'kojo@example.com');
t('the link is for their account and returns to FIE', gen?.body.type === 'recovery' && gen.body.email === 'kojo@example.com' && gen.body.redirect_to === 'https://fie.example.com/');
t('making it is audited, without the link', audit?.body.action === 'member.reset_link' && audit.body.actor === USER && audit.body.company_id === CO && !JSON.stringify(audit.body).includes('SECRET-TOKEN'));
f = withMember({ ...kojo, role: 'owner', authority: 'ceo' }, { svc_is_admin: true, svc_people_check: 'no_access' });
r = await askLink(f, { userId: OTHER });
t('the FIE team can make one for a CEO', r.status === 200 && !calls.some((c) => c.path.endsWith('svc_people_check')));

// Setup links: who is this link for?
const joinFetch = (rows) => async (url, init) => {
  const path = url.replace('https://fake.supabase.co', '');
  if (path.startsWith('/rest/v1/company_members')) { calls.push({ path }); return reply(200, rows); }
  return fakeFetch(url, init);
};
reset();
const join = (rows, body) => createAccess({ SUPABASE_URL: 'https://fake.supabase.co', SUPABASE_ANON_KEY: 'anon', SUPABASE_SERVICE_ROLE_KEY: SERVICE }, joinFetch(rows))({ method: 'POST', headers: { 'x-forwarded-for': '10.0.0.2' }, body: { action: 'join-info', ...body } });
r = await join([{ display_name: 'Yaw Kwame Boateng', pin_set: false, companies: { name: 'Kwahu Lettings', status: 'active', is_demo: false } }], { companyId: CO, ref: REF });
t('a setup link shows the company and first name + initial only', r.status === 200 && r.body.name === 'Kwahu Lettings' && r.body.label === 'Yaw K.' && r.body.needsSetup === true && !('display_name' in r.body));
t('the link lookup asks only for active PIN members of that company', /company_id=eq\.[0-9a-f-]+&member_ref=eq\.[0-9a-f-]+&status=eq\.active&sign_in=eq\.pin/.test(calls.find((c) => c.path.startsWith('/rest/v1/company_members'))?.path || ''));
r = await join([], { companyId: CO, ref: REF });
t('a link for someone removed or replaced is not found', r.status === 404 && r.body.error === 'link_not_found');
r = await join([{ display_name: 'Yaw B', pin_set: false, companies: { name: 'Demo', status: 'active', is_demo: true } }], { companyId: CO, ref: REF });
t('demo companies have no setup links', r.status === 404);
r = await join([{ display_name: 'Yaw B', pin_set: false, companies: { name: 'Off', status: 'disabled', is_demo: false } }], { companyId: CO, ref: REF });
t('a disabled company’s links don’t work', r.status === 404);
t('link ids must be real ids', (await join([], { companyId: 'nope', ref: REF })).status === 400);

// New setup link: old PIN and every signed-in device are cut off
const cutFetch = async (url, init) => {
  const path = url.replace('https://fake.supabase.co', '');
  calls.push({ path, method: init.method, body: init.body ? JSON.parse(init.body) : undefined, auth: init.headers.Authorization });
  if (path === `/auth/v1/admin/users/${OTHER}` && init.method === 'PUT') return reply(200, { id: OTHER, email: 'pin.abc@members.fie.invalid' });
  if (path === '/auth/v1/token?grant_type=password') return reply(200, { access_token: 'tmp-token', refresh_token: 'x', expires_in: 3600, user: { id: OTHER } });
  if (path === '/auth/v1/logout?scope=global') return reply(204);
  if (path.startsWith('/rest/v1/company_members')) return reply(200, [{ member_ref: REF }]);
  if (path === '/auth/v1/user') return reply(200, { id: USER, email: 'ceo@example.com' });
  if (path.startsWith('/rest/v1/rpc/')) return reply(200, null);
  return reply(404, {});
};
calls = [];
r = await createAccess({ SUPABASE_URL: 'https://fake.supabase.co', SUPABASE_ANON_KEY: 'anon', SUPABASE_SERVICE_ROLE_KEY: SERVICE }, cutFetch)({ method: 'POST', headers: { authorization: 'Bearer good-token' }, body: { action: 'new-code', companyId: CO, userId: OTHER } });
const pw = calls.find((c) => c.path === `/auth/v1/admin/users/${OTHER}` && c.method === 'PUT');
const tok = calls.find((c) => c.path === '/auth/v1/token?grant_type=password');
const out = calls.find((c) => c.path === '/auth/v1/logout?scope=global');
t('a new setup link returns the code and the person’s reference for the link', r.status === 200 && /^[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(r.body.code) && r.body.memberRef === REF);
t('…the old PIN is replaced by a random secret', pw && pw.body.password.length >= 30);
t('…and every device signed in as them is signed out (global sign-out)', tok?.body.password === pw?.body.password && out?.auth === 'Bearer tmp-token');
t('the random secret is never returned', !JSON.stringify(r.body).includes(pw?.body.password));

// Removing someone
const rmFetch = (result) => async (url, init) => {
  const path = url.replace('https://fake.supabase.co', '');
  calls.push({ path, method: init.method, body: init.body ? JSON.parse(init.body) : undefined });
  if (path === '/auth/v1/user') return reply(200, { id: USER, email: 'ceo@example.com' });
  if (path === '/rest/v1/rpc/svc_remove_member') return typeof result === 'string' ? reply(400, { message: result }) : reply(200, result);
  if (path.startsWith('/auth/v1/admin/users/')) return reply(200, {});
  return reply(404, {});
};
const rm = (result, body = { companyId: CO, userId: OTHER }) => { calls = []; return createAccess({ SUPABASE_URL: 'https://fake.supabase.co', SUPABASE_ANON_KEY: 'anon', SUPABASE_SERVICE_ROLE_KEY: SERVICE }, rmFetch(result))({ method: 'POST', headers: { authorization: 'Bearer good-token' }, body: { action: 'remove-member', ...body } }); };
r = await rm({ signIn: 'pin', name: 'Yaw Boateng', otherCompanies: 0 });
const lockCall = calls.find((c) => c.path === `/auth/v1/admin/users/${OTHER}`);
t('removing a PIN member locks their hidden sign-in for good (new random password, banned)', r.status === 200 && r.body.removed && lockCall?.method === 'PUT' && lockCall.body.ban_duration === '876000h' && lockCall.body.password?.length >= 30);
t('…and deletes nothing, so their feedback and audit history stay', !calls.some((c) => c.method === 'DELETE'));
t('the database decides who may remove whom (the caller comes from their token)', calls.find((c) => c.path === '/rest/v1/rpc/svc_remove_member')?.body.p_actor === USER);
r = await rm({ signIn: 'email', name: 'Kojo', otherCompanies: 1 });
t('removing an email user keeps their account (they may be in other companies)', r.status === 200 && !calls.some((c) => c.path.startsWith('/auth/v1/admin/users/')));
r = await rm('authority_too_high');
t('a refusal from the database is passed on, and nothing is changed', r.status === 403 && r.body.error === 'authority_too_high' && !calls.some((c) => c.path.startsWith('/auth/v1/admin/users/')));
r = await rm('last_owner');
t('the last CEO can’t be removed', r.status === 403 && r.body.error === 'last_owner');
r = await createAccess({ SUPABASE_URL: 'https://fake.supabase.co', SUPABASE_ANON_KEY: 'anon', SUPABASE_SERVICE_ROLE_KEY: SERVICE }, rmFetch({}))({ method: 'POST', headers: {}, body: { action: 'remove-member', companyId: CO, userId: OTHER } });
t('removing needs a signed-in caller', r.status === 401);

reset({ svc_is_admin: false });
t('only the platform owner approves requests', (await post({ action: 'approve', requestId: REF }, { authorization: 'Bearer good-token' })).status === 403);

// Approving a CEO before Supabase can email outside addresses
const apFetch = async (url, init) => {
  const path = url.replace('https://fake.supabase.co', '');
  calls.push({ path, body: init.body ? JSON.parse(init.body) : undefined });
  if (path === '/auth/v1/user') return reply(200, { id: USER, email: 'owner@example.com' });
  const rpc = { svc_is_admin: true, svc_request: { status: 'pending', email: 'ama@example.com', ceo_name: 'Ama', company_name: 'Kwahu' }, svc_name_taken: false, svc_user_by_email: null, svc_approve_request: CO };
  if (path.startsWith('/rest/v1/rpc/')) return reply(200, rpc[path.slice(13)] ?? null);
  if (path.startsWith('/auth/v1/invite')) return reply(200, { id: OTHER });
  if (path === '/auth/v1/admin/generate_link') return reply(200, { id: OTHER, action_link: 'https://fake.supabase.co/auth/v1/verify?token=t&type=invite' });
  return reply(404, {});
};
const approveWith = (env) => { calls = []; return createAccess({ SUPABASE_URL: 'https://fake.supabase.co', SUPABASE_ANON_KEY: 'anon', SUPABASE_SERVICE_ROLE_KEY: SERVICE, ...env }, apFetch)({ method: 'POST', headers: { authorization: 'Bearer good-token' }, body: { action: 'approve', requestId: REF } }); };
r = await approveWith({});
t('without FIE’s own email domain, approving gives a one-time link instead of an email that wouldn’t arrive', r.status === 200 && !r.body.emailed && /type=invite/.test(r.body.link || '') && !calls.some((c) => c.path.startsWith('/auth/v1/invite')));
r = await approveWith({ FIE_AUTH_EMAILS: 'on' });
t('with FIE_AUTH_EMAILS=on, the CEO is emailed', r.status === 200 && r.body.emailed && !r.body.link);
{
  const base = apFetch;
  const existing = async (url, init) => {
    const path = url.replace('https://fake.supabase.co', '');
    if (path === '/rest/v1/rpc/svc_user_by_email') { calls.push({ path }); return reply(200, OTHER); }
    if (path === '/auth/v1/admin/generate_link') { calls.push({ path, body: JSON.parse(init.body) }); return reply(200, { action_link: 'https://fake.supabase.co/auth/v1/verify?token=r&type=recovery' }); }
    return base(url, init);
  };
  calls = [];
  r = await createAccess({ SUPABASE_URL: 'https://fake.supabase.co', SUPABASE_ANON_KEY: 'anon', SUPABASE_SERVICE_ROLE_KEY: SERVICE, FIE_AUTH_EMAILS: 'on' }, existing)({ method: 'POST', headers: { authorization: 'Bearer good-token' }, body: { action: 'approve', requestId: REF } });
  t('an email that already has an account still gets a link to send (a password link), and is flagged', r.status === 200 && r.body.existingAccount && /type=recovery/.test(r.body.link || '') && calls.some((c) => c.body?.type === 'recovery'));
}

// Email invitations for staff (api/invite.js)
{
  const { handleInvite } = await import(P + '/api/invite.js');
  const realFetch = globalThis.fetch;
  let seen = [];
  globalThis.fetch = async (url, init) => {
    const path = url.replace('https://fake.supabase.co', '');
    seen.push(path);
    if (path === '/rest/v1/rpc/invite_member') return { ok: true, status: 200, json: async () => ({ status: 'invited' }), text: async () => '' };
    if (path === '/rest/v1/rpc/cancel_invite') return { ok: true, status: 200, json: async () => null, text: async () => '' };
    if (path === '/rest/v1/pilot_access?on_conflict=email') return { ok: true, status: 201, json: async () => null, text: async () => '' };
    if (path === '/auth/v1/admin/generate_link') return { ok: true, status: 200, json: async () => ({ action_link: 'https://fake.supabase.co/auth/v1/verify?type=invite' }), text: async () => '' };
    return { ok: true, status: 200, json: async () => ({}), text: async () => '' };
  };
  const env = { SUPABASE_URL: 'https://fake.supabase.co', SUPABASE_ANON_KEY: 'anon', SUPABASE_SERVICE_ROLE_KEY: SERVICE };
  const inv = (body) => handleInvite({ method: 'POST', headers: { authorization: 'Bearer good-token' }, body }, env);
  let res = await inv({ kind: 'member', companyId: CO, email: 'kojo@example.com', role: 'manager' });
  t('without email, a manager can’t invite someone new by email: told to use PIN sign-in', res.status === 409 && res.body.error === 'email_invites_off');
  t('…the invitation is withdrawn and no link is made (a manager never sets someone else’s password)', seen.includes('/rest/v1/rpc/cancel_invite') && !seen.includes('/auth/v1/admin/generate_link') && !JSON.stringify(res.body).includes('verify'));
  seen = [];
  res = await inv({ kind: 'participant', email: 'ceo@example.com' });
  t('the platform owner gets a one-time invitation link for a pilot participant', res.status === 200 && /type=invite/.test(res.body.link || '') && !res.body.emailed);
  globalThis.fetch = realFetch;
}

console.log(`\n${ok} passed, ${bad} failed`);
process.exit(bad ? 1 : 0);

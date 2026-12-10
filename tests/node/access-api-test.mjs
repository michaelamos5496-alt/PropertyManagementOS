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
reset({ svc_is_admin: false });
t('only the platform owner approves requests', (await post({ action: 'approve', requestId: REF }, { authorization: 'Bearer good-token' })).status === 403);

console.log(`\n${ok} passed, ${bad} failed`);
process.exit(bad ? 1 : 0);

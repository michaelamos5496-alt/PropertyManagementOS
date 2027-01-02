// api/portal.js with a fake Supabase (no network), and the tenant's figures
// against the office ledger. The SQL itself (0018) needs a real Postgres.
const P = process.argv[2];
const { createPortal, hashPin, pinMatches } = await import(P + '/api/portal.js');
const { summarise } = await import(P + '/js/portal/summary.js');
const { db } = await import(P + '/js/services/demoDatabase.js');
await import(P + '/js/services/repository.js');
const { balancesOf } = await import(P + '/js/services/ledger.js');
const { ymd } = await import(P + '/js/utils/dates.js');
const t = (name, cond, extra = '') => console.log(cond ? 'ok  ' : 'FAIL', name, cond ? '' : extra);

const REF = '22222222-2222-4222-8222-222222222222';
const CO = '11111111-1111-4111-8111-111111111111';
const SERVICE = 'service-key-never-sent-to-browsers';
let calls = [];
let rpc = {};
const reply = (status, data) => ({ ok: status < 400, status, text: async () => JSON.stringify(data ?? null) });
const fakeFetch = async (url, init) => {
  const path = new URL(url).pathname;
  if (path === '/auth/v1/user') return init.headers.Authorization === 'Bearer good' ? reply(200, { id: REF }) : reply(401, {});
  const fn = path.split('/').pop();
  calls.push({ fn, body: JSON.parse(init.body) });
  return fn in rpc ? (typeof rpc[fn] === 'function' ? rpc[fn]() : reply(200, rpc[fn])) : reply(200, null);
};
const env = { SUPABASE_URL: 'https://fake.supabase.co', SUPABASE_ANON_KEY: 'anon', SUPABASE_SERVICE_ROLE_KEY: SERVICE };
const api = createPortal(env, fakeFetch);
const post = (body, headers = {}) => api({ method: 'POST', headers, body });
const reset = (fns = {}) => { calls = []; rpc = { svc_rate: true, ...fns }; };

reset();
t('only POST', (await api({ method: 'GET' })).status === 405);
t('not configured: refuses', (await createPortal({}, fakeFetch)({ method: 'POST', body: {} })).status === 503);
t('unknown action or bad ref refused, nothing called', (await post({ action: 'x', ref: REF })).status === 400 && (await post({ action: 'info', ref: '1' })).status === 400 && !calls.length);
for (const action of ['status', 'invite', 'off']) t(`${action} needs a signed-in staff member`, (await post({ action, companyId: CO, tenantId: 'ten-1' }, { authorization: 'Bearer bad' })).status === 401 && !calls.length);
reset({ svc_portal_invite: () => reply(400, { message: 'outside_clearance' }) });
t('the database’s refusal is passed on', (await post({ action: 'invite', companyId: CO, tenantId: 'ten-1' }, { authorization: 'Bearer good' })).status === 403);
reset();
const made = await post({ action: 'invite', companyId: CO, tenantId: 'ten-1' }, { authorization: 'Bearer good' });
t('the link code reaches the database only as a hash', made.status === 200 && !JSON.stringify(calls).includes(made.body.code) && calls[0].body.p_code_hash.length === 64);

const stored = await hashPin('482913');
t('PINs are salted hashes', stored !== await hashPin('482913') && !stored.includes('482913') && await pinMatches('482913', stored) && !(await pinMatches('482914', stored)) && !(await pinMatches('482913', '')));
reset({ svc_portal_attempt: { pinHash: stored, epoch: 3, attemptsLeft: 4 }, svc_portal_data: { company: {} } });
const bad = await post({ action: 'signin', ref: REF, pin: '905172' });
t('a wrong PIN opens nothing and never returns the hash', bad.status === 401 && !bad.cookie && !JSON.stringify(bad).includes(stored));
const good = await post({ action: 'signin', ref: REF, pin: '482913' });
t('the right PIN sets a cookie scripts can’t read', /HttpOnly; Secure; SameSite=Strict/.test(good.cookie) && !JSON.stringify(good).includes(SERVICE));
const cookie = good.cookie.split(';')[0];
calls = [];
t('data is asked for with the cookie’s own ref and epoch', (await post({ action: 'data', ref: CO }, { cookie })).status === 200 && calls[0].body.p_ref === REF && calls[0].body.p_epoch === 3);
t('a changed cookie is refused', (await post({ action: 'data' }, { cookie: cookie.replace('.3.', '.4.') })).status === 401 && (await post({ action: 'data' }, { cookie: cookie.replace(REF, CO) })).status === 401);
reset({ svc_rate: false });
t('rate limited', (await post({ action: 'signin', ref: REF, pin: '482913' })).status === 429 && (await post({ action: 'info', ref: REF })).status === 429);

reset({ svc_portal_cover: { image: 'assets/images/properties/x.jpg', name: 'hidden' } });
t('the photo behind the PIN is only a photo', JSON.stringify((await post({ action: 'cover', ref: REF })).body) === '{"image":"assets/images/properties/x.jpg"}');
reset({ svc_portal_cover: () => reply(404, { message: 'Could not find the function' }) });
t('before 0030 is run: no photo, no error', await post({ action: 'cover', ref: REF }).then((r) => r.status === 200 && r.body.image === null));
reset({ svc_rate: false });
t('asking for it is limited', (await post({ action: 'cover', ref: REF })).status === 429);

// Repairs (0021).
reset({ svc_portal_data: { company: {} } });
t('before 0021 is run: the portal still opens, without repairs', await post({ action: 'data' }, { cookie }).then((r) => r.status === 200 && !('repairs' in r.body)));
reset({ svc_portal_data: { company: {} }, svc_portal_repairs: () => reply(404, { message: 'Could not find the function' }) });
t('…also when the database says it is missing', await post({ action: 'data' }, { cookie }).then((r) => r.status === 200 && !('repairs' in r.body)));
reset({ svc_portal_report: { id: 'x' } });
const repair = { action: 'report', leaseId: 'l1', category: 'Plumbing', title: 'Tap leaks', description: '', urgent: true };
t('a report needs a signed-in tenant', (await post(repair)).status === 401 && !calls.length);
t('a report without a few words is refused', (await post({ ...repair, title: ' ' }, { cookie })).status === 400 && !calls.length);
t('a report goes in under the cookie’s own ref', (await post({ ...repair, ref: CO }, { cookie })).status === 200 && calls.at(-1).body.p_ref === REF && calls.at(-1).body.p_urgent === true);
reset({ svc_portal_report: () => reply(400, { message: 'too_many_reports' }) });
t('the limit on reports is passed on', (await post(repair, { cookie })).status === 429);

// Payment notices and photos (0023).
reset({ svc_portal_data: { company: {} }, svc_portal_extras: () => reply(404, { message: 'Could not find the function' }) });
t('before 0023 is run: no payments or photos, and the portal still opens', await post({ action: 'data' }, { cookie }).then((r) => r.status === 200 && !('notices' in r.body)));
reset({ svc_portal_pay: { id: 'n1' } });
const notice = { action: 'pay', leaseId: 'l1', amountMinor: 50000, method: 'mobile_money', paidOn: '2027-01-02', status: 'received' };
t('telling the office needs a signed-in tenant', (await post(notice)).status === 401 && !calls.length);
t('a payment notice goes in under the cookie’s own ref, and can’t set its own status', (await post({ ...notice, ref: CO }, { cookie })).body.id === 'n1' && calls.at(-1).body.p_ref === REF && !('status' in calls.at(-1).body.p));
reset({ svc_portal_pay: () => reply(400, { message: 'already_sent' }) });
t('the same transaction ID twice is passed on', (await post(notice, { cookie })).status === 409);
reset({ svc_portal_photo_add: { id: 'f1' } });
const picture = { action: 'addPhoto', kind: 'repair', entity: 'm1', data: '/9j/AAAA' };
t('a photo needs a signed-in tenant', (await post(picture)).status === 401 && !calls.length);
t('only small JPEGs of a known kind are taken', (await post({ ...picture, data: 'PHN2Zz4=' }, { cookie })).status === 400 && (await post({ ...picture, kind: 'x' }, { cookie })).status === 400 && (await post({ ...picture, data: `/9j/${'A'.repeat(800_000)}` }, { cookie })).status === 400 && !calls.some((c) => c.body.p_data));
t('a photo is added under the cookie’s own ref', (await post(picture, { cookie })).body.id === 'f1' && calls.at(-1).body.p_ref === REF);

// Their home's photo and rooms (0024).
reset({ svc_portal_homes: () => reply(404, { message: 'Could not find the function' }) });
t('before 0024 is run: no home photo, and no error', await post({ action: 'homes' }, { cookie }).then((r) => r.status === 200 && !Object.keys(r.body.images).length));
reset({ svc_portal_homes: { homes: { l1: { propertyId: 'p1' } }, images: { p1: 'assets/images/a.jpg' } } });
t('a home photo needs a signed-in tenant, and is asked for under the cookie’s own ref', (await post({ action: 'homes' })).status === 401 && !calls.length && (await post({ action: 'homes', ref: CO }, { cookie })).body.images.p1 && calls.at(-1).body.p_ref === REF);

// The same figures as the office, for every tenant in the sample data.
const today = ymd();
const wrong = db.tenants.filter((x) => {
  const own = db.charges.filter((c) => c.tenantId === x.id);
  const live = db.allocations.filter((a) => !a.releasedAt);
  const sum = (list) => list.reduce((n, r) => n + r.amountMinor, 0);
  const s = summarise({
    leases: db.leases.filter((l) => l.tenantId === x.id),
    charges: own.filter((c) => !c.cancelledAt).map((c) => ({ ...c, amountMinor: c.amountMinor + sum(db.adjustments.filter((a) => a.chargeId === c.id)), paidMinor: sum(live.filter((a) => a.chargeId === c.id)) })),
    payments: db.payments.filter((p) => p.tenantId === x.id && p.status !== 'reversed').map((p) => ({ ...p, lines: live.filter((a) => a.paymentId === p.id) })),
  }, today);
  const office = balancesOf(own);
  return s.owedMinor !== office.outstanding || s.overdueMinor !== office.overdue;
});
t(`all ${db.tenants.length} tenants see what the office sees`, !wrong.length, wrong.slice(0, 3).map((x) => x.name).join());

// Bills (0025).
reset({ svc_portal_data: { company: {} } });
t('before 0025 is run: the portal still opens, without bill details', await post({ action: 'data' }, { cookie }).then((r) => r.status === 200 && !('bills' in r.body)));
reset({ svc_portal_data: { company: {} }, svc_portal_bills: { bills: { c1: { reference: 'M-1' } }, appIcon: { company: CO, version: 'ab' } } });
t('a bill’s reference reaches its tenant', await post({ action: 'data' }, { cookie }).then((r) => r.body.bills.c1.reference === 'M-1' && calls.every((c) => c.body.p_ref === REF)));
const fin = await import(P + '/js/services/financeService.js');
const lease = db.leases.find((l) => db.tenants.some((x) => x.id === l.tenantId && !x.archivedAt));
const bill = await fin.createCharge(lease.organisationId, { bill: true, kind: 'other', leaseId: lease.id, description: 'Water bill', amount: '120.50', dueDate: today, billReference: ' M-77 ', billNote: 'Meter read on Monday', notes: 'staff only' });
t('a bill is a charge with a reference and note of its own', bill.amountMinor === 12050 && bill.bill.reference === 'M-77' && bill.bill.note === 'Meter read on Monday' && bill.notes === 'staff only' && Boolean(bill.bill.sentAt));
const edited = await fin.updateCharge(bill.id, { description: 'Water bill', amount: '120.50', dueDate: today, billReference: 'M-78', billNote: 'Meter read on Monday' });
t('its reference can be corrected, and the change is in the audit trail', edited.bill.reference === 'M-78' && edited.bill.sentAt === bill.bill.sentAt && !('bill reference' in edited) && db.auditLog?.some?.((a) => a.entityId === bill.id && /bill reference/.test(a.summary)) !== false);
t('a bill without items has one', JSON.stringify(bill.bill.lines) === JSON.stringify([{ description: 'Water bill', quantity: 1, unitMinor: 12050, amountMinor: 12050 }]));
const inv = { bill: true, kind: 'other', leaseId: lease.id, dueDate: today };
const many = await fin.createCharge(lease.organisationId, { ...inv, lines: [{ description: 'Water', quantity: '2.5', price: '40.20' }, { description: 'Meter fee', quantity: 1, price: '0.10' }] });
t('an invoice adds up to its items', many.amountMinor === 10060 && many.description === 'Water and 1 more' && many.bill.lines[0].amountMinor === 10050);
const refused = async (lines, field) => fin.createCharge(lease.organisationId, { ...inv, lines }).then(() => false, (e) => e.field === field);
t('bad items are refused where they are', await refused([{ description: 'Water', quantity: '0', price: '1' }], 'quantity-0') && await refused([{ description: 'Water', quantity: '1', price: '1' }, { description: 'Fee', quantity: '1', price: 'x' }], 'price-1') && await refused([{ description: '', quantity: '1', price: '1' }], 'item-0') && await fin.createCharge(lease.organisationId, { ...inv, lines: [] }).then(() => false, (e) => /at least one item/.test(e.message)));
const fixed = await fin.updateCharge(many.id, { dueDate: today, lines: [{ description: 'Water', quantity: '3', price: '40.20' }] });
t('correcting the items corrects the amount', fixed.amountMinor === 12060 && fixed.bill.lines.length === 1 && fixed.description === 'Water');
const flat = await fin.updateCharge(many.id, { description: 'Water, agreed', amount: '100', dueDate: today });
t('changing only the amount keeps items and amount in step', flat.amountMinor === 10000 && flat.bill.lines[0].amountMinor === 10000 && flat.bill.lines[0].description === 'Water, agreed');
const plain = await fin.createCharge(lease.organisationId, { kind: 'other', leaseId: lease.id, description: 'Plain charge', amount: '5', dueDate: today, billReference: 'x' });
t('an ordinary charge is not a bill', !plain.bill);

// Updates already seen (migration 0031).
t('seen updates need a signed-in tenant', (await post({ action: 'seen', add: ['a'] })).status === 401);

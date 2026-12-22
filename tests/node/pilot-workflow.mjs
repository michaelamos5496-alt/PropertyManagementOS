/**
 * Pilot workflow, end to end, as a new tester would do it — in Supabase
 * ("cloud") mode, starting from an EMPTY company workspace.
 *
 * Covers the brief's checklist items 3–14 against the real services:
 * property with buildings, floors and rooms; standalone property; tenant;
 * lease (and its occupancy); rent charges (no duplicates); full and partial
 * payments; balances; receipt; deposits kept out of income; expenses;
 * dashboard figures; conflicting leases; that every change is handed to the
 * workspace saver; and that a second company's workspace replaces the first
 * completely (nothing carried over).
 *
 * The network is not used: the workspace saver is a stand-in that records
 * calls. Real Supabase isolation is tested by tests/cloud/isolation.mjs.
 */
globalThis.FIE_ENV = { dataSource: 'cloud', environment: 'local', supabaseUrl: 'https://example.supabase.co', supabaseAnonKey: 'sb_publishable_test' };

const P = process.argv[2];
const dbm = await import(P + '/js/services/demoDatabase.js');
const repo = await import(P + '/js/services/repository.js');
const { emptyWorkspace, demoWorkspace } = await import(P + '/js/data/workspace.js');
const { ymd, addDays, addMonths } = await import(P + '/js/utils/dates.js');
const { setActorByEmail } = await import(P + '/js/services/access.js');

// Tenants need contact and ID details: test tenants get made-up ones unless a test sets them.
let __idSeq = 0;
const withId = (o = {}) => (o && typeof o === 'object' && !Array.isArray(o) ? { email: `t${Date.now().toString(36)}${(__idSeq += 1)}@example.com`, postalAddress: 'P.O. Box 1, Accra', idType: 'passport', idNumber: `P${100000 + __idSeq}`, ...Object.fromEntries(Object.entries(o).filter(([k, v]) => v !== '' || !['email', 'postalAddress', 'idType', 'idNumber'].includes(k))) } : o);


let ok = 0, bad = 0;
const t = (name, cond, extra = '') => { if (cond) { ok++; console.log('ok  ', name); } else { bad++; console.log('FAIL', name, typeof extra === 'string' ? extra : JSON.stringify(extra)); } };
const throws = async (name, fn, re) => { try { await fn(); t(name, false, 'did not refuse'); } catch (e) { t(name, !re || re.test(e.message), e.message); } };

t('cloud mode starts with no data (nothing generated, nothing from browser storage)', dbm.db.properties.length === 0 && dbm.persistence.mode === 'cloud');

let saves = 0;
dbm.setRemoteSaver(() => { saves += 1; });

// ---- A new company: Kwahu Lettings, owner Abena
const companyA = { id: '6a1e0e9e-1111-4c1d-9a5e-0000000000a1', name: 'Kwahu Lettings', city: 'Accra', currency: 'GHS' };
const abena = { userId: 'b2c3d4e5-0000-4000-8000-0000000000ab', email: 'abena@kwahu.test', name: 'Abena Mensah' };
dbm.replaceData(emptyWorkspace(companyA, abena));
const me = setActorByEmail(abena.email);
t('owner is the signed-in member', me?.role === 'owner' && me.organisationId === companyA.id);
const s = await repo.getSession(abena.email);
t('session shows only this company', s.organisations.length === 1 && s.organisations[0].id === companyA.id);
const org = companyA.id;

const sum0 = await repo.getPortfolioSummary(org);
t('empty dashboard is all zero', sum0.properties === 0 && sum0.units === 0 && sum0.activeLeases === 0 && sum0.outstanding === 0, sum0);

// ---- Property with a building, floors and rooms
const prop = await repo.createProperty(org, {
  name: 'Adenta Court', type: 'apartments', address: '12 Fafraha Road', area: 'Adenta', city: 'Accra', region: 'Greater Accra',
  owner: 'Kwahu Lettings', manager: 'Abena Mensah', ownershipType: 'company',
});
t('property created', prop.id && prop.organisationId === org);
t('change handed to the workspace saver', saves > 0, saves);
const bld = await repo.createBuilding(prop.id, { name: 'Block A', floors: 2 });
const floors = dbm.db.floors.filter((f) => f.buildingId === bld.id);
t('building with 2 floors', floors.length === 2);
const u1 = await repo.createUnit(prop.id, { label: 'A-G01', type: 'apartment', buildingId: bld.id, floorId: floors[0].id, rent: 2500, rentFrequency: 'monthly', status: 'vacant', bedrooms: 2, bathrooms: 1 });
const u2 = await repo.createUnit(prop.id, { label: 'A-101', type: 'apartment', buildingId: bld.id, floorId: floors[1].id, rent: 3000, rentFrequency: 'monthly', status: 'vacant', bedrooms: 2, bathrooms: 2 });
t('rooms on floors', u1.floorId === floors[0].id && u2.floorId === floors[1].id && u1.status === 'vacant');

// ---- Standalone property (no buildings): a house managed for a landlord
const house = await repo.createProperty(org, {
  name: 'Tesano House', type: 'house', address: '4 Ring Road', area: 'Tesano', city: 'Accra', region: 'Greater Accra',
  owner: 'Mr K. Darko', manager: 'Abena Mensah', ownershipType: 'landlord', managementFeePct: 10,
});
const hu = await repo.createUnit(house.id, { label: 'House', type: 'house', rent: 6000, rentFrequency: 'monthly', status: 'vacant', bedrooms: 3, bathrooms: 2 });
t('standalone unit sits directly under the property', !hu.buildingId && hu.propertyId === house.id);
t('managed-for-owner arrangement kept', dbm.db.properties.find((p) => p.id === house.id).managementFeePct === 10);

// ---- Tenant and lease
const tenant = await repo.createTenant(org, withId({ type: 'individual', name: 'Kojo Asante', phone: '0244123456', email: 'kojo@example.com' }));
const today = ymd();
const start = ymd(new Date(new Date().getFullYear(), new Date().getMonth() - 1, 1));
const lease = await repo.createLease(org, { tenantId: tenant.id, unitId: u1.id, startDate: start, termMonths: 12, rent: 2500, rentFrequency: 'monthly', deposit: 5000, paymentDay: 1 });
t('lease active', ['active', 'expiring'].includes(lease.status), lease.status);
t('room now occupied by the tenant', dbm.db.units.find((u) => u.id === u1.id).status === 'occupied');
const charges = dbm.db.charges.filter((c) => c.leaseId === lease.id && !c.cancelledAt);
t('rent schedule generated (12 charges)', charges.length === 12, charges.length);
await repo.generateChargesForPeriod(org, { from: start, to: addMonths(today, 1) });
t('generating again creates no duplicates', dbm.db.charges.filter((c) => c.leaseId === lease.id && !c.cancelledAt).length === 12);
await throws('conflicting lease on the same room refused', () => repo.createLease(org, { tenantId: tenant.id, unitId: u1.id, startDate: today, termMonths: 6, rent: 2500, rentFrequency: 'monthly', deposit: 0, paymentDay: 1 }), /let to|booked/);

// ---- Payments: one full, one partial
const due = charges.filter((c) => c.dueDate <= today).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
t('two charges due so far', due.length === 2, due.map((c) => c.dueDate));
const full = await repo.recordPayment(org, { tenantId: tenant.id, leaseId: lease.id, amount: '2500', paidOn: today, method: 'cash', allocations: [{ chargeId: due[0].id, amount: '2500' }] });
const part = await repo.recordPayment(org, { tenantId: tenant.id, leaseId: lease.id, amount: '1000', paidOn: today, method: 'mobile_money', momoNetwork: 'mtn', senderNumber: '0244123456', transactionRef: 'MM-PILOT-1', allocations: [{ chargeId: due[1].id, amount: '1000' }] });
const tf = await repo.getTenantFinance(tenant.id);
t('balance = 5000 due − 3500 paid = 1500 outstanding', Number(tf.totals.outstanding) === 1500 && Number(tf.totals.paid) === 3500, tf.totals);
t('tenant deposit not counted as rent paid', Number(tf.totals.paid) === 3500);
await throws('over-allocating a charge refused', () => repo.recordPayment(org, { tenantId: tenant.id, leaseId: lease.id, amount: '2000', paidOn: today, method: 'cash', allocations: [{ chargeId: due[1].id, amount: '2000' }] }), /outstanding/);
await throws('duplicate mobile money reference refused', () => repo.recordPayment(org, { tenantId: tenant.id, leaseId: lease.id, amount: '100', paidOn: today, method: 'mobile_money', momoNetwork: 'mtn', senderNumber: '0244123456', transactionRef: 'MM-PILOT-1', allocations: [{ chargeId: due[1].id, amount: '100' }] }), /already|duplicate|used/i);

// ---- Receipt
const rc = await repo.getReceipt(full.id);
const rcText = JSON.stringify(rc);
t('receipt names tenant, amount, unit and company', rcText.includes('Kojo Asante') && rcText.includes('A-G01') && /2,?500/.test(rcText) && rcText.includes('Kwahu Lettings'), rcText.slice(0, 300));
t('receipt marked manual (no online collection)', /manual/i.test(rcText));

// ---- Deposit kept separate from income
const dep = dbm.db.deposits.find((d) => d.leaseId === lease.id);
t('deposit record created with the lease', dep && dep.expectedMinor === 500000, dep);
await repo.recordDepositTransaction(dep.id, { type: 'receipt', amount: '5000', date: today, method: 'bank_transfer', transactionRef: 'DEP-1' });
const period = { from: today.slice(0, 8) + '01', to: today };
const fo = await repo.getFinanceOverview(org, period);
const k = fo.kpis;
t('rent collected = 3500 (the 5000 deposit is not income)', k.rentCollected === 3500, k);
t('deposit shown as held: 5000', k.depositsHeld === 5000, k);
t('net income excludes the deposit', k.netIncome === 3500, k);
t('collection rate = 1000 of 2500 due this month', k.collectionRate === 0.4 && k.dueSoFar === 2500, k);
t('outstanding and overdue = 1500', k.outstanding === 1500 && k.overdue === 1500, k);

// ---- Expense
const ex = await repo.createExpense(org, { title: 'Gate motor repair', category: 'maintenance', amount: '450', date: today, method: 'cash', propertyId: prop.id });
t('expense recorded', ex.id && dbm.db.expenses.length === 1);
const fo2 = await repo.getFinanceOverview(org, period);
t('expenses 450 reduce net income to 3050', fo2.kpis.expenses === 450 && fo2.kpis.netIncome === 3050, fo2.kpis);

// ---- Dashboard figures follow the records
const sum1 = await repo.getPortfolioSummary(org);
t('dashboard: 2 properties, 3 units, 1 occupied, 1 lease', sum1.properties === 2 && sum1.units === 3 && sum1.occupied === 1 && sum1.activeLeases === 1, sum1);
const arrears = await repo.getArrears(org);
t('arrears list only overdue rent of this company', arrears.rows.every((r) => r.organisationId === org));

// ---- Maintenance: create, assign, update, resolve (one system: the unit follows)
const vacant = dbm.db.units.find((u) => u.propertyId === prop.id && u.status === 'vacant');
const job = await repo.createMaintenanceRequest(org, { propertyId: prop.id, unitId: vacant.id, title: 'Leaking kitchen tap', category: 'plumbing', priority: 'high', description: 'Water under the sink.', blocksOccupancy: true });
t('maintenance request created, open, unassigned', job.status === 'open' && !job.vendor);
t('a blocking request takes the vacant unit off the market', dbm.db.units.find((u) => u.id === vacant.id).status === 'maintenance');
const assigned = await repo.updateMaintenance(job.id, { vendor: '  Kofi   Mensah Plumbing ', scheduledFor: today });
t('request assigned with a visit date', assigned.vendor === 'Kofi Mensah Plumbing' && assigned.scheduledFor === today, assigned);
let badDate = null; try { await repo.updateMaintenance(job.id, { scheduledFor: 'next week' }); } catch (e) { badDate = e; }
t('an invalid visit date is refused', badDate && badDate.field === 'scheduledFor');
const working = await repo.updateMaintenance(job.id, { status: 'in_progress' });
t('status updated to in progress', working.status === 'in_progress' && working.vendor === 'Kofi Mensah Plumbing');
const done = await repo.updateMaintenance(job.id, { status: 'resolved' });
t('resolved: date stamped and the unit is available again', done.resolvedAt && dbm.db.units.find((u) => u.id === vacant.id).status === 'vacant');
t('one maintenance system: the request is the only record', dbm.db.maintenance.filter((m) => m.title === 'Leaking kitchen tap').length === 1);

// ---- Audit trail recorded the changes, with person and role
t('audit trail has payments and lease signing by Abena', ['payment.recorded', 'lease.signed', 'expense.recorded'].every((a) => dbm.db.auditLog.some((e) => e.action === a && e.actorId === me.id && e.actorRole === 'owner')));

// ---- Switching to another company replaces everything
const snapshotA = JSON.stringify(dbm.db);
const companyB = { id: '6a1e0e9e-2222-4c1d-9a5e-0000000000b2', name: 'Volta Homes', city: 'Ho', currency: 'GHS' };
const kofi = { userId: 'c3d4e5f6-0000-4000-8000-0000000000cd', email: 'kofi@volta.test', name: 'Kofi Agbeko' };
dbm.replaceData(emptyWorkspace(companyB, kofi));
setActorByEmail(kofi.email);
t('company B sees none of company A', !JSON.stringify(dbm.db).includes('Kwahu') && !JSON.stringify(dbm.db).includes('Kojo Asante') && dbm.db.properties.length === 0);
t('company A member is not a member of B', setActorByEmail(abena.email) === null);
setActorByEmail(kofi.email);
await throws('cannot act on A’s property id from B', () => repo.createUnit(prop.id, { label: 'X1', type: 'apartment', rent: 1, rentFrequency: 'monthly', status: 'vacant' }));
t('A’s data intact in its own snapshot', snapshotA.includes('Kojo Asante'));

// ---- Demo company workspace
const demoCo = { id: '6a1e0e9e-3333-4c1d-9a5e-0000000000d3', name: 'Sankofa Homes (Demo)', city: 'Accra', currency: 'GHS', isDemo: true };
dbm.replaceData(demoWorkspace(demoCo, kofi));
setActorByEmail(kofi.email);
const ds = await repo.getPortfolioSummary(demoCo.id);
t('demo company: 8 properties, GHS, vacant and occupied units', ds.properties === 8 && ds.vacant > 0 && ds.occupied > 0, ds);
t('demo company records all belong to it', ['properties', 'units', 'tenants', 'leases', 'charges', 'payments', 'expenses', 'deposits'].every((key) => dbm.db[key].every((r) => r.organisationId === demoCo.id)));
t('demo company is marked as demo', dbm.db.organisations[0].demo === true);
t('demo has active and ended leases', dbm.db.leases.some((l) => l.terminatedOn || l.endDate < today) && dbm.db.leases.some((l) => l.startDate <= today && l.endDate >= today));
t('demo has partial payments and arrears', (await repo.getArrears(demoCo.id)).rows.some((r) => r.paidMinor > 0));
t('demo uses GHS only', new Set(dbm.db.charges.map((c) => c.currency)).size === 1 && dbm.db.charges[0].currency === 'GHS');

console.log(`\n${ok} ok, ${bad} failed`);
process.exit(bad ? 1 : 0);

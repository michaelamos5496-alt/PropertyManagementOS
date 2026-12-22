const root = process.argv[2];
const repo = await import(root + '/js/services/repository.js');
const { db } = await import(root + '/js/services/demoDatabase.js');
const { ymd, addDays, addMonths } = await import(root + '/js/utils/dates.js');
const { leaseStatus } = await import(root + '/js/services/metrics.js');

// Tenants need contact and ID details: test tenants get made-up ones unless a test sets them.
let __idSeq = 0;
const withId = (o = {}) => (o && typeof o === 'object' && !Array.isArray(o) ? { email: `t${Date.now().toString(36)}${(__idSeq += 1)}@example.com`, postalAddress: 'P.O. Box 1, Accra', idType: 'passport', idNumber: `P${100000 + __idSeq}`, ...Object.fromEntries(Object.entries(o).filter(([k, v]) => v !== '' || !['email', 'postalAddress', 'idType', 'idNumber'].includes(k))) } : o);

const assert = (c, m) => { if (!c) { console.log('FAIL', m); process.exitCode = 1; } else console.log('ok  ', m); };
const today = ymd();
const unitOf = (l) => db.units.find((u) => u.id === l.unitId);
const live = (l) => db.charges.filter((c) => c.leaseId === l.id && c.kind === 'rent' && !c.cancelledAt).length;
const pick = (f) => db.leases.find((l) => !l.renewedToId && !l.renewedFromId && f(l));

// active → notice → withdraw
let L = pick((l) => leaseStatus(l) === 'active' && l.endDate > addMonths(today, 4));
const n0 = live(L);
await repo.terminateLease(L.id, { lastDay: addMonths(today, 1), reason: 'Relocation' });
assert(leaseStatus(L) === 'notice' && live(L) < n0, `notice; charges ${n0} → ${live(L)}`);
let r = await repo.reinstateLease(L.id, { reason: 'Tenant staying' });
assert(r.status === 'active' && live(L) === n0 && unitOf(L).status === 'occupied', `withdraw notice → ${r.status}, charges back to ${live(L)}`);

// active → terminated today → reinstate
await repo.terminateLease(L.id, { lastDay: today, reason: 'Moved out' });
assert(leaseStatus(L) === 'terminated' && unitOf(L).status === 'vacant', 'terminated, unit vacant');
r = await repo.reinstateLease(L.id, { reason: 'Ended by mistake' });
assert(r.status === 'active' && unitOf(L).status === 'occupied' && live(L) === n0, 'reinstated, unit occupied, charges restored');
let bad = ''; try { await repo.reinstateLease(L.id, { reason: 'again' }); } catch (e) { bad = e.message; }
assert(bad, `can't reinstate active (${bad.slice(0, 40)})`);

// notice: move last day later restores in-between charges
await repo.terminateLease(L.id, { lastDay: addMonths(today, 1), reason: 'Relocation' });
const a1 = live(L);
await repo.terminateLease(L.id, { lastDay: addMonths(today, 3), reason: 'Relocation' });
assert(live(L) > a1, `last day moved later restores charges (${a1} → ${live(L)})`);
await repo.reinstateLease(L.id, { reason: 'Staying' });

// extend active
const end0 = L.endDate; const c0 = live(L);
r = await repo.extendLease(L.id, { endDate: addMonths(end0, 6), reason: 'Six more months' });
assert(r.endDate === addMonths(end0, 6) && live(L) > c0, `extended to ${r.endDate}, charges ${c0} → ${live(L)}`);
bad = ''; try { await repo.extendLease(L.id, { endDate: end0, reason: 'shorter' }); } catch (e) { bad = e.message; }
assert(/after the current end/.test(bad), 'extend must be later');

// expired → extend reactivates
const E = pick((l) => leaseStatus(l) === 'expired' && !db.leases.some((o) => o.id !== l.id && o.unitId === l.unitId && o.startDate > l.endDate && leaseStatus(o) !== 'cancelled'));
if (E) {
  const u = unitOf(E); if (u.status === 'maintenance') { u.status = 'vacant'; u.heldByMaintenance = false; }
  r = await repo.extendLease(E.id, { endDate: addMonths(today, 6), reason: 'Holding over' });
  assert(['active', 'expiring'].includes(r.status) && unitOf(E).status === 'occupied', `expired → ${r.status}, unit occupied`);
} else console.log('skip expired (none free)');

// upcoming: reschedule to today, then cancel and reinstate
const tenant = await repo.createTenant(db.organisations[0].id, withId({ type: 'individual', name: 'Status Test Person', phone: '0244999111', email: '' }));
const free = db.units.find((u) => u.organisationId === db.organisations[0].id && u.status === 'vacant' && !u.archivedAt && !db.leases.some((l) => l.unitId === u.id && l.endDate >= today && leaseStatus(l) !== 'cancelled'));
let up = await repo.createLease(db.organisations[0].id, { tenantId: tenant.id, unitId: free.id, startDate: addDays(today, 20), termMonths: 12, rent: 1000, rentFrequency: 'monthly', deposit: 0, paymentDay: 1 });
assert(up.status === 'upcoming', 'upcoming lease');
r = await repo.rescheduleLease(up.id, { startDate: today, endDate: addDays(addMonths(today, 12), -1), reason: 'Moved in early' });
const U = db.leases.find((l) => l.id === up.id);
const periods = db.charges.filter((c) => c.leaseId === U.id && c.kind === 'rent' && !c.supersededAt).map((c) => c.periodStart);
assert(r.status === 'active' && free.status === 'occupied', `rescheduled → ${r.status}, unit occupied`);
assert(new Set(periods).size === periods.length && periods[0] === today, `new schedule from today, no duplicate periods (${periods.length})`);
await repo.terminateLease(U.id, { lastDay: today, reason: 'Moved out' });
r = await repo.reinstateLease(U.id, { reason: 'Mistake' });
assert(r.status === 'active', 'reinstate after reschedule works');
// cancelled upcoming → reinstate
let up2 = await repo.createLease(db.organisations[0].id, { tenantId: tenant.id, unitId: free.id, startDate: addDays(U.endDate, 1), termMonths: 6, rent: 1000, rentFrequency: 'monthly', deposit: 0, paymentDay: 1 });
await repo.terminateLease(up2.id, { reason: 'Changed mind' });
const U2 = db.leases.find((l) => l.id === up2.id);
assert(leaseStatus(U2) === 'cancelled' && live(U2) === 0, 'cancelled upcoming, no live charges');
r = await repo.reinstateLease(U2.id, { reason: 'Back on' });
assert(r.status === 'upcoming' && live(U2) > 0, `cancelled → ${r.status}, charges ${live(U2)}`);
// reason required
bad = ''; try { await repo.extendLease(L.id, { endDate: addMonths(L.endDate, 1), reason: '' }); } catch (e) { bad = e.message; }
assert(/reason/.test(bad), 'reason required');
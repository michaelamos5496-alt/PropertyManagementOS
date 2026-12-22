const root = process.argv[2];
const repo = await import(root + '/js/services/repository.js');
const { db } = await import(root + '/js/services/demoDatabase.js');
const { ymd, addDays, addMonths } = await import(root + '/js/utils/dates.js');
const { leaseStatus } = await import(root + '/js/services/metrics.js');

// Tenants need contact and ID details: test tenants get made-up ones unless a test sets them.
let __idSeq = 0;
const withId = (o = {}) => (o && typeof o === 'object' && !Array.isArray(o) ? { email: `t${Date.now().toString(36)}${(__idSeq += 1)}@example.com`, postalAddress: 'P.O. Box 1, Accra', idType: 'passport', idNumber: `P${100000 + __idSeq}`, ...Object.fromEntries(Object.entries(o).filter(([k, v]) => v !== '' || !['email', 'postalAddress', 'idType', 'idNumber'].includes(k))) } : o);

const today = ymd(); const org = db.organisations[0].id;
const free = db.units.find((u) => u.organisationId === org && u.status === 'vacant' && !u.archivedAt && !db.leases.some((l) => l.unitId === u.id && leaseStatus(l) !== 'cancelled' && l.endDate >= addMonths(today, -15)));
const t = await repo.createTenant(org, withId({ type: 'individual', name: 'Expired Test Person', phone: '0244999222', email: '' }));
const l = await repo.createLease(org, { tenantId: t.id, unitId: free.id, startDate: addMonths(today, -14), termMonths: 12, rent: 900, rentFrequency: 'monthly', deposit: 0, paymentDay: 1 });
console.log('created', l.status, free.status);
const r = await repo.extendLease(l.id, { endDate: addMonths(today, 3), reason: 'Holding over' });
console.log(r.status === 'active' || r.status === 'expiring' ? 'ok  ' : 'FAIL', 'expired → ' + r.status, 'unit', free.status);
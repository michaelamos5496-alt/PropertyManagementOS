const P = process.argv[2];
const repo = await import(P + '/js/services/repository.js');
const { db } = await import(P + '/js/services/demoDatabase.js');
const { redact } = await import(P + '/js/services/audit.js');

// Tenants need contact and ID details: test tenants get made-up ones unless a test sets them.
let __idSeq = 0;
const withId = (o = {}) => (o && typeof o === 'object' && !Array.isArray(o) ? { email: `t${Date.now().toString(36)}${(__idSeq += 1)}@example.com`, postalAddress: 'P.O. Box 1, Accra', idType: 'passport', idNumber: `P${100000 + __idSeq}`, ...Object.fromEntries(Object.entries(o).filter(([k, v]) => v !== '' || !['email', 'postalAddress', 'idType', 'idNumber'].includes(k))) } : o);

let ok = 0, bad = 0;
const t = (name, cond, extra = '') => { if (cond) { ok++; console.log('ok  ', name); } else { bad++; console.log('FAIL', name, extra); } };
const rejects = async (name, fn, kind = 'PermissionError') => { try { await fn(); t(name, false, 'did not throw'); } catch (e) { t(name, e.name === kind, e.name + ': ' + e.message); } };
const org = 'org-g29';
const last = () => db.auditLog[0];
const has = (e, action) => e && e.action === action && e.organisationId === org && e.actorId && e.actorRole && e.channel === 'app';

let s = await repo.getSession('ama@example.com').catch(() => repo.getSession());
const ama = s.user;
t('signed in as manager', ama.role === 'manager', ama.role);

// System upkeep at start-up is identified as automatic
const sys = db.auditLog.filter((a) => a.channel === 'system');
t('system entries have no person', sys.every((a) => a.actorId === null && a.actor === 'FIE (automatic)'), sys.length);

// Portfolio
const prop = (await repo.listProperties(org))[0];
const full = { ...db.properties.find((x) => x.id === prop.id) };
await repo.updateProperty(prop.id, { ...full, address: full.address || '1 Test Road', name: full.name });
t('property edit audited', has(last(), 'property.updated') && last().entityId === prop.id && last().actorId === ama.id, JSON.stringify(last()));
t('edit keeps field names only', Array.isArray(last().changes?.fields) && !JSON.stringify(last().changes).includes(prop.address || '§§'));

// Tenants: ID numbers never reach the log
const ten = await repo.createTenant(org, withId({ type: 'individual', name: 'Audit Test Person', phone: '0244000111', idType: 'ghana_card', idNumber: 'GHA-123456789-0' }));
t('tenant create audited', has(last(), 'tenant.created') && last().entityId === ten.id);
await repo.updateTenant(ten.id, { type: 'individual', name: 'Audit Test Person', phone: '0244000111', email: ten.email, postalAddress: ten.postalAddress, idType: 'ghana_card', idNumber: 'GHA-987654321-0' });
t('tenant edit audited', has(last(), 'tenant.updated'));
t('no ID number anywhere in the log', !JSON.stringify(db.auditLog).includes('GHA-'));
t('redact masks sensitive keys', JSON.stringify(redact({ idNumber: 'X', password: 'p', token: 't', nested: { ghanaCard: 'G' }, name: 'ok' })) === '{"idNumber":"[withheld]","password":"[withheld]","token":"[withheld]","nested":{"ghanaCard":"[withheld]"},"name":"ok"}');
await repo.archiveTenant(ten.id);
t('tenant archive audited', has(last(), 'tenant.archived'));

// Lease termination
const lease = (await repo.listLeases?.(org) || db.leases.filter((l) => l.organisationId === org))
  .find((l) => ['active', 'expiring'].includes(l.status) && !l.renewedToId);
if (lease) {
  const lastDay = new Date().toISOString().slice(0, 10);
  await repo.terminateLease(lease.id, { reason: 'Tenant relocating', lastDay });
  t('lease termination audited', has(last(), 'lease.terminated') && last().entityId === lease.id && last().reason === 'Tenant relocating', JSON.stringify(last()));
} else t('found an active lease to end', false);

// Maintenance
const m = await repo.createMaintenanceRequest(org, { propertyId: prop.id, title: 'Broken gate motor', category: 'electrical', priority: 'HIGH' });
t('maintenance create audited + normalised', has(last(), 'maintenance.created') && m.category === 'Electrical' && m.priority === 'high', `${m.category}/${m.priority}`);
await rejects('maintenance: unknown category refused', () => repo.createMaintenanceRequest(org, { propertyId: prop.id, title: 'Something', category: 'Magic' }), 'ValidationError');
await rejects('maintenance: short title refused', () => repo.createMaintenanceRequest(org, { propertyId: prop.id, title: 'x' }), 'ValidationError');
await repo.updateMaintenance(m.id, { status: 'in_progress' });
t('maintenance update audited', has(last(), 'maintenance.updated'));

// Finance services already audited — confirm they carry the new fields
const before = db.auditLog.length;
for (const c of db.charges.filter((c) => c.organisationId === org && !c.cancelledAt && c.leaseId).slice(-200)) {
  try {
    await repo.recordPayment(org, { tenantId: c.tenantId, leaseId: c.leaseId, amount: '10', method: 'cash', paidOn: new Date().toISOString().slice(0, 10), allocations: [{ chargeId: c.id, amount: '10' }] });
    break;
  } catch { /* fully paid; try the next */ }
}
const payEntry = db.auditLog.slice(0, db.auditLog.length - before).find((a) => a.action.startsWith('payment.'));
t('payment audited with actor, role and channel', payEntry && payEntry.actorId === ama.id && payEntry.actorRole === 'manager' && payEntry.channel === 'app', JSON.stringify(payEntry));

// Assistant channel identifies FIE Intelligence while keeping the person
await repo.withChannel('assistant', () => repo.updateMaintenance(m.id, { status: 'resolved' }));
t('assistant channel recorded', last().channel === 'assistant' && last().actorId === ama.id);
t('channel restored after', repo.currentChannel() === 'app');

// Team changes
const member = db.team.find((x) => x.role === 'facility_officer');
await repo.setMemberStatus?.(member.id, 'suspended').catch((e) => console.log('   (status:', e.message, ')'));
t('team status change audited', last().action === 'member.status_changed' || last().action === 'member.updated', last().action);
await repo.setMemberStatus?.(member.id, 'active').catch(() => {});

// Read guards
s = await repo.getSession('belinda.yiadom@example.com');
const mine = new Set(s.user.propertyIds);
const otherProp = db.properties.find((p) => p.organisationId === org && !mine.has(p.id));
await rejects('facility officer cannot open another property by id', () => repo.getProperty(otherProp.id));
const pay = db.payments.find((p) => p.organisationId === org);
await rejects('facility officer cannot read a payment', () => repo.getPayment(pay.id));
await rejects('facility officer cannot read finance overview', () => repo.getFinanceOverview(org));
await rejects('facility officer cannot read arrears', () => repo.getArrears(org));
const okProp = await repo.getProperty([...mine][0]).catch((e) => e);
t('facility officer can open own property', okProp && !(okProp instanceof Error), okProp?.message);
const otherTen = db.leases.find((l) => !mine.has(l.propertyId) && !db.leases.some((k) => k.tenantId === l.tenantId && mine.has(k.propertyId)));
if (otherTen) await rejects('cannot read a tenant at another property', () => repo.getTenant(otherTen.tenantId));

s = await repo.getSession('michael.ofori@example.com').catch(() => null);
if (s) {
  const d = new Date().toISOString().slice(0, 10);
  const fin = await repo.getFinanceOverview(org, { from: d.slice(0, 8) + '01', to: d }).catch((e) => e);
  t(`${s.user.role} (${s.user.name}) finance read follows role`, repo.can('finance') ? !(fin instanceof Error) : fin?.name === 'PermissionError', fin?.message);
}

console.log(`\n${ok} ok, ${bad} failed`);
process.exit(bad ? 1 : 0);

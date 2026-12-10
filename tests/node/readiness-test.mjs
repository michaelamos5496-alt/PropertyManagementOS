const root = process.argv[2];
const repo = await import(root + '/js/services/repository.js');
const { db } = await import(root + '/js/services/demoDatabase.js');
const { ymd } = await import(root + '/js/utils/dates.js');
const assert = (c, m) => { if (!c) { console.log('FAIL', m); process.exitCode = 1; } else console.log('ok  ', m); };
const today = ymd();
const orgOf = (u) => db.properties.find((p) => p.id === u.propertyId).organisationId;

// 1. End a running lease with today as the last day → unit vacant now.
const lease = db.leases.find((l) => !l.terminatedOn && !l.renewedToId && l.startDate < today && l.endDate > today && db.units.find((u) => u.id === l.unitId)?.status === 'occupied');
await repo.terminateLease(lease.id, { lastDay: today, reason: 'Moved out' });
const u1 = db.units.find((u) => u.id === lease.unitId);
assert(u1.status === 'vacant' && !u1.leaseId, `lease ended today → unit ${u1.label} ${u1.status}`);
const l1 = await repo.getLease?.(lease.id);
if (l1) assert(l1.status === 'terminated', `lease status ${l1.status}`);

// 2. Blocking request on that vacant unit → maintenance; resolve → vacant.
const m = await repo.createMaintenanceRequest(orgOf(u1), { propertyId: u1.propertyId, unitId: u1.id, title: 'Burst pipe', category: 'Plumbing', priority: 'high', description: 'Water everywhere', blocksOccupancy: 'on' });
assert(u1.status === 'maintenance', `blocking request → ${u1.status}`);
let failed = false;
try { await repo.updateUnit?.(u1.id, { ...u1, status: 'vacant' }); } catch (e) { failed = /out of service/.test(e.message); }
assert(failed, 'manual “vacant” refused while out of service');
await repo.updateMaintenance(m.id, { status: 'in_progress' });
assert(u1.status === 'maintenance', 'in progress keeps it off the market');
await repo.updateMaintenance(m.id, { status: 'resolved' });
assert(u1.status === 'vacant', `resolved → ${u1.status}`);

// 3. Non-blocking request leaves it vacant; toggling blocks/unblocks.
const m2 = await repo.createMaintenanceRequest(orgOf(u1), { propertyId: u1.propertyId, unitId: u1.id, title: 'Loose handle', category: 'Other', priority: 'low' });
assert(u1.status === 'vacant', 'non-blocking request keeps unit vacant');
await repo.updateMaintenance(m2.id, { blocksOccupancy: true });
assert(u1.status === 'maintenance', 'ticked out of service → maintenance');
await repo.updateMaintenance(m2.id, { blocksOccupancy: false });
assert(u1.status === 'vacant', 'unticked → vacant');

// 4. Occupied unit stays occupied with a blocking request.
const occ = db.units.find((u) => u.status === 'occupied');
const m3 = await repo.createMaintenanceRequest(orgOf(occ), { propertyId: occ.propertyId, unitId: occ.id, title: 'AC fault', category: 'HVAC', priority: 'medium', blocksOccupancy: 'on' });
assert(occ.status === 'occupied', 'let unit stays occupied');
const g = await repo.getMaintenance(m3.id);
assert(g.unitStatus === 'occupied' && g.tenantName, `getMaintenance has unit status & tenant (${g.tenantName})`);

// 5. Search: by unit label finds the tenant; by tenant name finds the unit; "unit X" works; phone with spaces.
const t = db.tenants.find((x) => x.id === occ.tenantId);
const org = orgOf(occ);
let r = await repo.search(org, occ.label);
assert(r.tenants.some((x) => x.id === t.id) && r.units.some((x) => x.id === occ.id), `search "${occ.label}" → unit + tenant ${t.name}`);
r = await repo.search(org, `unit ${occ.label}`);
assert(r.units.some((x) => x.id === occ.id), `search "unit ${occ.label}"`);
r = await repo.search(org, t.name);
assert(r.units.some((x) => x.id === occ.id) && r.tenants[0]?.preview?.balance !== undefined, 'tenant name → their unit, preview present');
const ph = t.phone.replace(/\s/g, '').slice(-7);
r = await repo.search(org, ph.slice(0, 3) + ' ' + ph.slice(3));
assert(r.tenants.some((x) => x.id === t.id), `phone fragment "${ph.slice(0, 3)} ${ph.slice(3)}"`);
console.log(JSON.stringify(r.tenants[0].preview).slice(0, 300));
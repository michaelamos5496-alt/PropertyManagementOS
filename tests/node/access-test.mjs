const P = process.argv[2];
const repo = await import(P + '/js/services/repository.js');
const { db } = await import(P + '/js/services/demoDatabase.js');

// Tenants need contact and ID details: test tenants get made-up ones unless a test sets them.
let __idSeq = 0;
const withId = (o = {}) => (o && typeof o === 'object' && !Array.isArray(o) ? { email: `t${Date.now().toString(36)}${(__idSeq += 1)}@example.com`, postalAddress: 'P.O. Box 1, Accra', idType: 'passport', idNumber: `P${100000 + __idSeq}`, ...Object.fromEntries(Object.entries(o).filter(([k, v]) => v !== '' || !['email', 'postalAddress', 'idType', 'idNumber'].includes(k))) } : o);

let ok = 0, bad = 0;
const t = (name, cond, extra = '') => { if (cond) { ok++; console.log('ok  ', name); } else { bad++; console.log('FAIL', name, extra); } };
const rejects = async (name, fn, re) => { try { await fn(); t(name, false, 'did not throw'); } catch (e) { t(name, e.name === 'PermissionError' && (!re || re.test(e.message)), e.name + ': ' + e.message); } };
const org = 'org-g29';

t('team seeded with 14', db.team.length === 14);
let s = await repo.getSession();
t('default actor is the demo manager', s.user.name === 'Ama Owusu' && s.user.role === 'manager');
const allProps = await repo.listProperties(org);
const allTenants = await repo.listTenants(org);

s = await repo.getSession('belinda.yiadom@example.com');
t('belinda signed in as facility officer', s.user.role === 'facility_officer' && s.organisations[0].role === 'Facility officer');
const props = await repo.listProperties(org);
t('belinda sees only her 3 properties', props.length === 3 && props.every((p) => s.user.propertyIds.includes(p.id)), props.map(p=>p.name).join());
const tenants = await repo.listTenants(org);
t('belinda sees fewer tenants', tenants.length > 0 && tenants.length < allTenants.length, `${tenants.length}/${allTenants.length}`);
const leasesOf = new Set(db.leases.filter((l) => s.user.propertyIds.includes(l.propertyId)).map((l) => l.tenantId));
t('every visible tenant has a lease at her properties', tenants.every((x) => leasesOf.has(x.id)));
const m = await repo.listMaintenance(org);
t('maintenance scoped', m.every((x) => s.user.propertyIds.includes(x.propertyId)));
const sr = await repo.search(org, 'court');
t('search scoped', sr.properties.every((p) => s.user.propertyIds.includes(p.id)));
const sum = await repo.getPortfolioSummary(org);
t('summary counts her properties', sum.properties === 3);
t('cannot see finance', !repo.can('finance') && repo.can('maintenance', 'manage') && repo.can('properties') && !repo.can('properties', 'manage') && !repo.can('leases'));
const other = allProps.find((p) => !s.user.propertyIds.includes(p.id));
t('cannot open other property', !repo.canSeeRecord('property', other.id) && repo.canSeeRecord('property', props[0].id));
await rejects('cannot record payments', () => repo.recordPayment(org, {}), /can’t change rent/);
await rejects('cannot edit property', () => repo.updateProperty(props[0].id, {}));
await rejects('cannot create tenant', () => repo.createTenant(org, withId({})));
await rejects('cannot log issue at another property', () => repo.createMaintenanceRequest(org, { propertyId: other.id, title: 'x' }), /outside your clearance/);
const before = db.maintenance.length;
await repo.createMaintenanceRequest(org, { propertyId: props[0].id, title: 'Leaking tap in the gatehouse', category: 'plumbing', priority: 'medium' });
t('can log issue at own property', db.maintenance.length === before + 1);
t('activity actor is belinda', db.activities[0].actor === 'Belinda Konadu Yiadom', db.activities[0].actor);
await rejects('cannot manage team', () => repo.createMember(org, { name: 'X Y', email: 'x@y.com', role: 'accounts' }));
const notes = await repo.listNotifications(org);
t('notifications have no finance links', notes.every((n) => !/#\/(payments|charges|arrears|finance)/.test(n.href || '')));

s = await repo.getSession('michael.ofori@example.com');
t('accounts sees all properties', (await repo.listProperties(org)).length === allProps.length);
t('accounts: finance manage, tenants view', repo.can('finance', 'manage') && repo.can('tenants') && !repo.can('tenants', 'manage'));
await rejects('accounts cannot edit tenant', () => repo.updateTenant(allTenants[0].id, {}));

s = await repo.getSession('ama.owusu@example.com');
const nm = await repo.createMember(org, { name: 'Kwame Asante', email: 'kwame.asante@example.com', role: 'facility_officer', scope: 'assigned', propertyIds: [other.id], group: 'facilities' });
t('manager creates a member', nm.clearanceLabel === '1 property');
try { await repo.createMember(org, { name: 'Dup', email: 'kwame.asante@example.com', role: 'accounts' }); t('duplicate email refused', false); } catch (e) { t('duplicate email refused', e.field === 'email'); }
try { await repo.createMember(org, { name: 'No props', email: 'np@example.com', role: 'facility_officer', scope: 'assigned', propertyIds: [] }); t('assigned needs properties', false); } catch (e) { t('assigned needs properties', e.field === 'propertyIds'); }
try { await repo.setMemberStatus('mem-ama-owusu', 'suspended'); t('cannot suspend self', false); } catch (e) { t('cannot suspend self', /own account/.test(e.message)); }
await repo.setMemberStatus(nm.id, 'suspended', { reason: 'Left' });
s = await repo.getSession('kwame.asante@example.com');
t('suspended member cannot sign in (falls back)', s.user.email !== 'kwame.asante@example.com');
const upd = await repo.updateMember(nm.id, { ...nm, propertyIds: [other.id, props[0].id] });
t('update records history', upd.history[0].text.includes('clearance'));

// What each job role can do, per company (CEO and Leadership)
s = await repo.getSession('ama.owusu@example.com');
t('an Administrator can’t change job roles', !repo.canEditRoles());
await rejects('…and is refused by the service too', () => repo.setRoleAccess('facility_officer', {}), /CEO, or Leadership/);
const ama = db.team.find((x) => x.email === 'ama.owusu@example.com');
ama.authority = 'leadership'; ama.role = 'administration';
s = await repo.getSession('ama.owusu@example.com');
t('Leadership can change other roles, not Owner and not their own', repo.canEditRole('facility_officer') && repo.canEditRole('accounts') && !repo.canEditRole('owner') && !repo.canEditRole('administration'));
await rejects('Leadership can’t change their own role', () => repo.setRoleAccess('administration', {}));
t('Leadership can’t offer more than their own role has', repo.roleLevelChoices('facility_officer', 'finance').join() === 'none,view' && repo.roleLevelChoices('facility_officer', 'overview').join() === 'none,view');
const fo = { overview: 'view', properties: 'view', tenants: 'view', leases: 'none', maintenance: 'manage', finance: 'manage', reports: 'none' };
try { await repo.setRoleAccess('facility_officer', fo); t('Leadership can’t give finance “View & change” above their own', false); } catch (e) { t('Leadership can’t give finance “View & change” above their own', e.name === 'ValidationError'); }
await repo.setRoleAccess('facility_officer', { ...fo, finance: 'view' });
t('the change is stored for the company and audited', db.rolePermissions?.facility_officer?.finance === 'view' && db.auditLog[0].action === 'role.updated', JSON.stringify(db.auditLog[0]?.action));
s = await repo.getSession('belinda.yiadom@example.com');
t('a Facility officer now sees finance (view only)', repo.can('finance') && !repo.can('finance', 'manage'));
const roles = await repo.listRoles();
t('the role shows as changed for the company', roles.roles.find((r) => r.id === 'facility_officer').customised && roles.roles.find((r) => r.id === 'facility_officer').access.finance === 'view');
const ceo = db.team.find((x) => x.role === 'owner' && x.status === 'active');
s = await repo.getSession(ceo.email);
t('a CEO can change any role but Owner', repo.canEditRole('manager') && repo.canEditRole('administration') && !repo.canEditRole('owner') && repo.roleLevelChoices('facility_officer', 'finance').includes('manage'));
await repo.resetRoleAccess('facility_officer');
t('reset puts the role back to FIE’s defaults', !db.rolePermissions?.facility_officer);
s = await repo.getSession('belinda.yiadom@example.com');
t('…and the Facility officer no longer sees finance', !repo.can('finance'));
ama.authority = 'administrator'; ama.role = 'manager';

// What one person can do, on top of their job role
const belinda = db.team.find((x) => x.email === 'belinda.yiadom@example.com');
s = await repo.getSession(ceo.email);
t('a CEO can change one person’s access, not their own or an Owner’s', repo.canEditMemberAccess(belinda.id) && !repo.canEditMemberAccess(ceo.id) && !repo.canEditMemberAccess(db.team.find((x) => x.role === 'owner' && x.id !== ceo.id)?.id || ceo.id));
await repo.setMemberAccess(belinda.id, { overview: 'view', properties: 'view', tenants: 'view', leases: 'none', maintenance: 'manage', finance: 'view', reports: 'none' });
t('only the difference from the job role is stored', JSON.stringify(belinda.accessOverride) === JSON.stringify({ finance: 'view' }), JSON.stringify(belinda.accessOverride));
const otherFo = db.team.find((x) => x.role === 'facility_officer' && x.id !== belinda.id && x.email);
s = await repo.getSession('belinda.yiadom@example.com');
t('that person now sees finance (view only)…', repo.can('finance') && !repo.can('finance', 'manage'));
s = await repo.getSession(otherFo?.email || ceo.email);
t('…but nobody else with the same job role does', otherFo ? !repo.can('finance') : true);
ama.authority = 'leadership'; ama.role = 'administration';
s = await repo.getSession('ama.owusu@example.com');
t('Leadership can change people below them, within their own access', repo.canEditMemberAccess(belinda.id) && !repo.canEditMemberAccess(ama.id) && repo.memberLevelChoices(belinda.id, 'finance').join() === 'none,view');
await rejects('Leadership can’t change a CEO’s access', () => repo.setMemberAccess(ceo.id, {}));
s = await repo.getSession('belinda.yiadom@example.com');
t('a Facility officer can’t change anyone’s access', !repo.canEditMemberAccess(ama.id));
s = await repo.getSession(ceo.email);
await repo.resetMemberAccess(belinda.id);
t('reset: back to exactly the job role', !belinda.accessOverride);
ama.authority = 'administrator'; ama.role = 'manager';

// ---- Hostel gender is its own area
s = await repo.getSession(ceo.email);
const hostel = await repo.createProperty(org, {
  type: 'hostel', name: 'Gender Test Hostel', address: '1 Campus Road', area: 'Ayeduase', city: 'Kumasi', region: 'Ashanti', owner: 'G29', manager: 'Ama Owusu', ownershipType: 'company', rentFrequency: 'monthly',
  setup: { layout: 'building', buildingName: 'Block A', floors: 1 },
  variants: [{ name: '2-in-a-room', unitType: 'room', bedrooms: 1, bathrooms: 1, bedSpaces: 2, rent: 0, rentFrequency: 'monthly', count: 0 }],
  floorPlan: [[1]],
});
const roleList = await repo.listRoles();
t('Hostel gender is listed in Team & access', roleList.modules.some((x) => x.id === 'gender'));
t('defaults: managers change it, accounts and facilities only see it', repo.catalog && (await repo.listRoles()).roles.find((r) => r.id === 'manager').access.gender === 'manage'
  && roleList.roles.find((r) => r.id === 'accounts').access.gender === 'view' && roleList.roles.find((r) => r.id === 'facility_officer').access.gender === 'view');
t('gender can be seen or changed, not hidden', repo.roleLevelChoices('accounts', 'gender').join() === 'view,manage');

// Maintenance officer: repairs only, at their own properties.
const { setActorByEmail, actor } = await import(P + '/js/services/access.js');
const signedIn = actor().email;
setActorByEmail('ama.owusu@example.com');
const mo = await repo.createMember(org, { name: 'Kojo Repairs', email: 'kojo.repairs@example.com', role: 'maintenance_officer', scope: 'assigned', propertyIds: [props[0].id], group: 'facilities' });
db.team.find((x) => x.id === mo.id).status = 'active';
setActorByEmail('kojo.repairs@example.com');
t('a maintenance officer manages repairs, and sees no tenants, leases or money', repo.can('maintenance', 'manage') && repo.can('properties') && !repo.can('tenants') && !repo.can('leases') && !repo.can('finance'));
t('…only at their own property', (await repo.listProperties(org)).length === 1);
const moLet = db.units.find((u) => u.propertyId === props[0].id && u.tenantId);
const moIssue = await repo.createMaintenanceRequest(org, { propertyId: props[0].id, unitId: moLet.id, title: 'Leak', category: 'Plumbing', priority: 'low' });
const moSeen = await repo.getMaintenance(moIssue.id);
t('…can log a request, and sees the tenant’s name but not their phone', moSeen.tenantName && moSeen.tenantPhone === null);
t('…and search finds no tenant profiles', (await repo.search(org, moSeen.tenantName)).tenants.length === 0);
setActorByEmail(signedIn);
if (hostel) {
  const bed = db.units.find((u) => u.propertyId === hostel.id && u.room && !u.archivedAt);
  await repo.setRoleAccess('manager', { gender: 'view' });
  s = await repo.getSession('ama.owusu@example.com');
  await rejects('a manager without gender access can’t change a room’s gender', () => repo.setRoomGender(bed.id, { gender: 'female' }), /hostel gender/);
  await rejects('…nor a hostel’s', () => repo.setHostelGender(hostel.id, { gender: 'female' }), /hostel gender/);
  const own = bed.gender || '';
  await repo.updateUnit(bed.id, { ...bed, gender: own === 'female' ? 'male' : 'female' });
  t('…and editing the room leaves its gender as it was', (bed.gender || '') === own, bed.gender);
  s = await repo.getSession(ceo.email);
  await repo.resetRoleAccess('manager');
  s = await repo.getSession('ama.owusu@example.com');
  await repo.setRoomGender(bed.id, { gender: 'female' });
  t('with gender access back, the room changes', bed.gender === 'female');
  s = await repo.getSession(ceo.email);

  // A room's gender follows the tenants on its current leases.
  const db2 = (await import(P + '/js/services/demoDatabase.js')).db;
  const beds = db2.units.filter((u) => u.propertyId === hostel.id && u.room === bed.room && !u.archivedAt);
  const roomOf = async () => (await repo.getUnit(beds[0].id)).roomGender;
  await repo.setRoomGender(bed.id, { gender: 'male' });
  t('an empty room keeps its own setting (boys)', await roomOf() === 'male', await roomOf());
  await repo.setRoomGender(bed.id, { gender: '' });
  const today = new Date().toISOString().slice(0, 10);
  const end = `${Number(today.slice(0, 4)) + 1}${today.slice(4)}`;
  const efua = await repo.createTenant(org, withId({ type: 'individual', name: 'Efua Gender', phone: '0245550101', gender: 'female' }));
  t('a tenant’s gender is saved', db2.tenants.find((x) => x.id === efua.id).gender === 'female');
  await repo.createLease(org, { tenantId: efua.id, unitId: beds[0].id, startDate: today, endDate: end, rent: 500, rentFrequency: 'monthly' });
  t('with a woman living in it, the room is for girls (from its tenants)', await roomOf() === 'female' && (await repo.getUnit(beds[1].id)).genderFromTenants, await repo.getUnit(beds[0].id));
  const kojo = await repo.createTenant(org, withId({ type: 'individual', name: 'Kojo Gender', phone: '0245550102', gender: 'male' }));
  await repo.createLease(org, { tenantId: kojo.id, unitId: beds[1].id, startDate: today, endDate: end, rent: 500, rentFrequency: 'monthly' });
  t('a woman and a man in one room: mixed', await roomOf() === 'mixed', await roomOf());
  await repo.setRoomGender(bed.id, { gender: 'female' });
  t('a gender chosen by hand wins over the tenants', await roomOf() === 'female' && !(await repo.getUnit(beds[0].id)).genderFromTenants, await roomOf());
  await repo.setRoomGender(bed.id, { gender: '' });
  t('…and back on automatic it follows them again', await roomOf() === 'mixed', await roomOf());
  const anon = await repo.createTenant(org, withId({ type: 'individual', name: 'No Gender', phone: '0245550103' }));
  t('gender is optional', db2.tenants.find((x) => x.id === anon.id).gender === '');
  // Worked out from the name when not set by hand; a choice by hand always wins.
  const { genderFromName } = await import(P + '/js/data/firstNames.js');
  const names = [['Akosua Mensah', 'female'], ['Kwame Boateng', 'male'], ['Mrs. Owusu', 'female'], ['Alhaji Seidu Issah', 'male'], ['Grace Ama Asante', 'female'], ['Michael Kofi Amos', 'male'], ['Nana Yeboah', ''], ['Selorm Agbeko', ''], ['Esi Kwame Tetteh', ''], ['Zainab', 'female']];
  const wrongName = names.find(([n, g]) => genderFromName(n) !== g);
  t('gender from the name: day names, English and Muslim names, titles; unclear names left out', !wrongName, wrongName);
  const abena = await repo.createTenant(org, withId({ type: 'individual', name: 'Abena Gender', phone: '0245550104' }));
  t('a tenant left on “from the name” stores nothing, but shows Female', db2.tenants.find((x) => x.id === abena.id).gender === '' && (await repo.getTenant(abena.id)).genderInUse === 'female' && (await repo.getTenant(abena.id)).genderFromName);
  const kofiRoomBeds = beds.slice(2);
  if (kofiRoomBeds.length) {
    await repo.createLease(org, { tenantId: abena.id, unitId: kofiRoomBeds[0].id, startDate: today, endDate: end, rent: 500, rentFrequency: 'monthly' });
  }
  await repo.updateTenant(abena.id, { ...(await repo.getTenant(abena.id)), gender: 'male' });
  t('choosing a gender by hand wins over the name', (await repo.getTenant(abena.id)).genderInUse === 'male' && !(await repo.getTenant(abena.id)).genderFromName);
  await repo.updateTenant(abena.id, { ...(await repo.getTenant(abena.id)), gender: 'unknown' });
  t('“don’t record” stops FIE guessing from the name', (await repo.getTenant(abena.id)).genderInUse === '');
} else t('a hostel exists in the demo team data', false);

// Contact and ID are required for a new tenant; an older tenant missing them can still be edited, but nothing on file can be cleared.
{
  const orgR = db.organisations[0].id;
  let refused = '';
  try { await repo.createTenant(orgR, { type: 'individual', name: 'Bare Tenant', phone: '0245550190' }); } catch (e) { refused = e.message; }
  t('a new tenant needs an email (and address and ID)', /email/.test(refused), refused);
  refused = '';
  try { await repo.createTenant(orgR, { type: 'individual', name: 'Bare Tenant', phone: '0245550190', email: 'bare@example.com', postalAddress: 'Box 1', idType: 'passport' }); } catch (e) { refused = e.message; }
  t('…and the ID number with its type', /ID number/.test(refused), refused);
  const old = db.tenants.find((x) => !x.archivedAt && x.type === 'individual');
  Object.assign(old, { email: '', postalAddress: '', idType: '', idNumber: '' });
  const viewed = await repo.getTenant(old.id);
  t('an older tenant shows what’s still needed', viewed.missingDetails.join(',') === 'email,address,ID', viewed.missingDetails);
  await repo.updateTenant(old.id, { ...viewed, occupation: 'Teacher' });
  t('…and can still be edited before they are added', db.tenants.find((x) => x.id === old.id).occupation === 'Teacher');
  await repo.updateTenant(old.id, { ...viewed, email: 'old.tenant@example.com' });
  refused = '';
  try { await repo.updateTenant(old.id, { ...(await repo.getTenant(old.id)), email: '' }); } catch (e) { refused = e.message; }
  t('an email on file can’t be cleared', /email/.test(refused), refused);
}
console.log(`\n${ok} ok, ${bad} failed`);

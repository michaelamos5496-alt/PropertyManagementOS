/**
 * Floor-by-floor building setup, copying a floor upwards, and beds let
 * separately (a room with 4 beds takes 4 leases at once).
 */
globalThis.FIE_ENV = { dataSource: 'cloud', environment: 'local', supabaseUrl: 'https://example.supabase.co', supabaseAnonKey: 'sb_publishable_test' };

const P = process.argv[2];
const dbm = await import(P + '/js/services/demoDatabase.js');
const repo = await import(P + '/js/services/repository.js');
const { emptyWorkspace } = await import(P + '/js/data/workspace.js');
const { ymd } = await import(P + '/js/utils/dates.js');
const { setActorByEmail } = await import(P + '/js/services/access.js');

// Tenants need contact and ID details: test tenants get made-up ones unless a test sets them.
let __idSeq = 0;
const withId = (o = {}) => (o && typeof o === 'object' && !Array.isArray(o) ? { email: `t${Date.now().toString(36)}${(__idSeq += 1)}@example.com`, postalAddress: 'P.O. Box 1, Accra', idType: 'passport', idNumber: `P${100000 + __idSeq}`, ...Object.fromEntries(Object.entries(o).filter(([k, v]) => v !== '' || !['email', 'postalAddress', 'idType', 'idNumber'].includes(k))) } : o);


const t = (name, cond, extra = '') => console.log(cond ? 'ok  ' : 'FAIL', name, cond ? '' : (typeof extra === 'string' ? extra : JSON.stringify(extra)));
const throws = async (name, fn, re, field) => {
  try { await fn(); t(name, false, 'did not refuse'); } catch (e) { t(name, (!re || re.test(e.message)) && (!field || e.field === field), `${e.message} (${e.field})`); }
};

const company = { id: '6a1e0e9e-2222-4c1d-9a5e-0000000000b2', name: 'Bed Test Lettings', city: 'Kumasi', currency: 'GHS' };
const ceo = { userId: 'b2c3d4e5-0000-4000-8000-0000000000cd', email: 'ceo@bedtest.example.com', name: 'Akua Boateng' };
dbm.replaceData(emptyWorkspace(company, ceo));
setActorByEmail(ceo.email);
const org = company.id;
const db = dbm.db;
const base = { type: 'apartments', address: '3 Hostel Road', area: 'Ayeduase', city: 'Kumasi', region: 'Ashanti', owner: 'Bed Test Lettings', manager: 'Akua Boateng', ownershipType: 'company', rentFrequency: 'monthly' };
const unitsOn = (floorId) => db.units.filter((u) => u.floorId === floorId && !u.archivedAt);

// ---- 1. A building planned floor by floor, with a 4-bed room type
const variants = [
  { name: '1-bedroom apartment', unitType: 'apartment', bedrooms: 1, bathrooms: 1, rent: 1500, rentFrequency: 'monthly', count: 0 },
  { name: 'Hostel room (4 beds)', unitType: 'room', bedrooms: 1, bathrooms: 0, bedSpaces: 4, rent: 400, rentFrequency: 'monthly', count: 0 },
];
const prop = await repo.createProperty(org, {
  ...base, name: 'Ayeduase Hall',
  setup: { layout: 'building', buildingName: 'Main Block', floors: 3 },
  variants,
  floorPlan: [[2, 1], [2, 1], [0, 3]],
});
const building = db.buildings.find((b) => b.propertyId === prop.id);
const floors = db.floors.filter((f) => f.buildingId === building.id).sort((a, b) => a.level - b.level);
t('the planned building has 3 floors', floors.length === 3, floors.length);
const g = unitsOn(floors[0].id);
t('ground floor: 2 apartments and one 4-bed room (6 lettable)', g.filter((u) => u.type === 'apartment').length === 2 && g.filter((u) => u.room).length === 4, g.map((u) => u.label));
const top = unitsOn(floors[2].id);
t('second floor: 3 hostel rooms → 12 beds, no apartments', top.length === 12 && top.every((u) => u.room && u.bed), top.map((u) => u.label));
const rooms = [...new Set(top.map((u) => u.room))];
t('…in 3 rooms, beds A to D in each', rooms.length === 3 && rooms.every((r) => ['A', 'B', 'C', 'D'].every((b) => top.some((u) => u.room === r && u.bed === b && u.label === `${r}-${b}`))), rooms);
const all = db.units.filter((u) => u.propertyId === prop.id);
t('every room and bed name is unique', new Set(all.map((u) => u.label.toLowerCase())).size === all.length);
t('each bed carries the per-bed rent and the variant', top.every((u) => u.rent === 400 && u.variantId));
t('the variant remembers its beds', db.variants.find((v) => v.propertyId === prop.id && v.name.startsWith('Hostel')).bedSpaces === 4);

await throws('a floor plan cell over 60 is refused', () => repo.createProperty(org, { ...base, name: 'Too Big Hall', setup: { layout: 'building', buildingName: 'B', floors: 2 }, variants, floorPlan: [[61, 0], [0, 0]] }), /0 to 60/, 'floorPlan');
await throws('an empty floor plan is refused', () => repo.createProperty(org, { ...base, name: 'Empty Hall', setup: { layout: 'building', buildingName: 'B', floors: 2 }, variants, floorPlan: [[0, 0], [0, 0]] }), /at least one floor/, 'floorPlan');

// ---- 2. Adding a building to the property, floor by floor
const vApt = db.variants.find((v) => v.propertyId === prop.id && v.unitType === 'apartment');
const vRoom = db.variants.find((v) => v.propertyId === prop.id && v.unitType === 'room');
const b2 = await repo.createBuilding(prop.id, { name: 'Annex', floors: 2, floorPlan: [{ [vApt.id]: 1, [vRoom.id]: 2 }, { [vApt.id]: 3 }] });
const b2floors = db.floors.filter((f) => f.buildingId === b2.id).sort((a, b) => a.level - b.level);
t('a new building is filled floor by floor', b2.unitsCreated === 1 + 8 + 3 && unitsOn(b2floors[0].id).length === 9 && unitsOn(b2floors[1].id).length === 3, b2.unitsCreated);

// ---- 3. Copying a floor upwards
const copied = await repo.copyFloor(floors[1].id, { copies: 2 });
const now = db.floors.filter((f) => f.buildingId === building.id && !f.archivedAt).sort((a, b) => a.level - b.level);
t('copying a floor adds new floors above the top one', copied.floorsCreated === 2 && now.length === 5 && now.at(-1).level === 4, now.map((f) => f.level));
const src = unitsOn(floors[1].id);
const c1 = unitsOn(now[3].id);
const sig = (list) => list.map((u) => `${u.type}|${u.variantId}|${u.rent}|${u.room ? 'bed' : 'whole'}`).sort().join(',');
t('…each with the same rooms, beds and rents', c1.length === src.length && sig(c1) === sig(src), { src: src.map((u) => u.label), c1: c1.map((u) => u.label) });
t('…numbered for their own floor, all names still unique', !c1.some((u) => src.some((s) => s.label === u.label)) && new Set(db.units.filter((u) => u.propertyId === prop.id).map((u) => u.label)).size === db.units.filter((u) => u.propertyId === prop.id).length, c1.map((u) => u.label));
t('…and vacant', c1.every((u) => u.status === 'vacant' && !u.leaseId));
const emptyFloor = await repo.createFloor({ buildingId: building.id, level: 9 });
await throws('an empty floor can’t be copied', () => repo.copyFloor(emptyFloor.id, { copies: 1 }), /no rooms or units/);
await throws('copies must be 1 to 40', () => repo.copyFloor(floors[1].id, { copies: 0 }), /1 to 40/, 'copies');

// ---- 4. A single room with beds
const r50 = await repo.createUnit(prop.id, { label: 'R-50', type: 'room', rent: 350, rentFrequency: 'monthly', status: 'vacant', bedSpaces: 4 });
const r50beds = db.units.filter((u) => u.room === 'R-50');
t('a room with 4 beds becomes 4 lettable beds', r50.unitsCreated === 4 && r50beds.map((u) => u.label).sort().join(',') === 'R-50-A,R-50-B,R-50-C,R-50-D', r50beds.map((u) => u.label));
await throws('a room whose bed names are taken is refused', () => repo.createUnit(prop.id, { label: 'R-50', type: 'room', rent: 350, rentFrequency: 'monthly', status: 'vacant', bedSpaces: 2 }), /already used/, 'label');
await throws('more than 20 beds is refused', () => repo.createUnit(prop.id, { label: 'R-60', type: 'room', rent: 350, rentFrequency: 'monthly', status: 'vacant', bedSpaces: 21 }), /Beds let separately/, 'bedSpaces');
const nextRoom = await repo.suggestUnitLabels(prop.id, { unitType: 'room' });
t('the next room name continues from rooms, not beds', nextRoom.labels[0] === 'R-51', nextRoom.labels[0]);

// ---- 5. Four tenants, four leases, one room
const today = ymd();
const leases = [];
for (const [i, bed] of r50beds.entries()) {
  const tenant = await repo.createTenant(org, withId({ type: 'individual', name: `Student ${'ABCD'[i]} Mensah`, phone: `024400010${i}` }));
  leases.push(await repo.createLease(org, { tenantId: tenant.id, unitId: bed.id, startDate: today, termMonths: 9, rent: 350, rentFrequency: 'monthly', deposit: 0, paymentDay: 1 }));
}
t('room R-50 takes 4 leases at the same time, one per bed', leases.length === 4 && new Set(leases.map((l) => l.unitId)).size === 4);
t('…and all 4 beds are occupied by different tenants', r50beds.every((u) => u.status === 'occupied') && new Set(r50beds.map((u) => u.tenantId)).size === 4);
const extra = await repo.createTenant(org, withId({ type: 'individual', name: 'Late Comer', phone: '0244000199' }));
await throws('a fifth tenant can’t take a bed that is already let', () => repo.createLease(org, { tenantId: extra.id, unitId: r50beds[0].id, startDate: today, termMonths: 6, rent: 350, rentFrequency: 'monthly', deposit: 0, paymentDay: 1 }), /let to|booked/);
const charges = db.charges.filter((c) => leases.some((l) => l.id === c.leaseId));
t('each bed’s lease has its own rent schedule', new Set(charges.map((c) => c.leaseId)).size === 4, charges.length);
const summary = await repo.getPortfolioSummary(org);
t('occupancy counts beds', summary.occupied === 4, summary);

// ---- 6. An existing room, already let, split into beds later
const old = await repo.createUnit(prop.id, { label: 'R-70', type: 'room', rent: 1200, rentFrequency: 'monthly', status: 'vacant', bedrooms: 4 });
const first = await repo.createTenant(org, withId({ type: 'individual', name: 'First Tenant', phone: '0244000201' }));
const firstLease = await repo.createLease(org, { tenantId: first.id, unitId: old.id, startDate: today, termMonths: 12, rent: 1200, rentFrequency: 'monthly', deposit: 0, paymentDay: 1 });
const second = await repo.createTenant(org, withId({ type: 'individual', name: 'Second Tenant', phone: '0244000202' }));
await throws('before splitting, a second tenant can’t lease the same room', () => repo.createLease(org, { tenantId: second.id, unitId: old.id, startDate: today, termMonths: 12, rent: 300, rentFrequency: 'monthly', deposit: 0, paymentDay: 1 }), /let to|booked/);
const split = await repo.splitIntoBeds(old.id, { beds: 4 });
const r70 = db.units.filter((u) => u.room === 'R-70').sort((a, b) => a.label.localeCompare(b.label));
t('an existing room splits into 4 beds', split.bedsCreated === 3 && r70.map((u) => u.label).join(',') === 'R-70-A,R-70-B,R-70-C,R-70-D', r70.map((u) => u.label));
const bedA = r70[0];
t('…the current tenant keeps their lease, on bed A', bedA.id === old.id && bedA.leaseId === firstLease.id && bedA.status === 'occupied' && db.leases.find((l) => l.id === firstLease.id).unitId === old.id);
t('…and the other beds are vacant', r70.slice(1).every((u) => u.status === 'vacant' && !u.leaseId));
const secondLease = await repo.createLease(org, { tenantId: second.id, unitId: r70[1].id, startDate: today, termMonths: 12, rent: 300, rentFrequency: 'monthly', deposit: 0, paymentDay: 1 });
t('…so a second tenant can now lease bed B of the same room', secondLease.unitId === r70[1].id && r70[1].status === 'occupied' && r70[1].tenantId === second.id);
await throws('a bed can’t be split again', () => repo.splitIntoBeds(bedA.id, { beds: 2 }), /already a bed/);
const r80 = await repo.createUnit(prop.id, { label: 'R-80', type: 'room', rent: 300, rentFrequency: 'monthly', status: 'vacant' });
await throws('splitting needs 2 to 20 beds', () => repo.splitIntoBeds(r80.id, { beds: 1 }), /2 to 20/, 'beds');

// ---- Editing a room as a whole, and deleting it
const r70Before = db.units.filter((u) => u.room === 'R-70');
const edited = await repo.updateRoom(prop.id, { room: 'R-70', label: 'R-71', type: 'room', bathrooms: 2, sizeSqm: 22, furnishing: 'furnished', rent: '', rentFrequency: 'monthly' });
const r71 = db.units.filter((u) => u.room === 'R-71').sort((a, b) => a.label.localeCompare(b.label));
t('editing a room renames every bed to match', edited.room === 'R-71' && r71.map((u) => u.label).join(',') === 'R-71-A,R-71-B,R-71-C,R-71-D', r71.map((u) => u.label));
t('…applies the details to every bed', r71.every((u) => u.bathrooms === 2 && u.sizeSqm === 22 && u.furnishing === 'furnished'));
t('…keeps each bed’s rent when left blank, and every lease', r71.every((u, i) => u.rent === r70Before.find((b) => b.id === u.id).rent) && r71[0].leaseId === firstLease.id && r71[1].leaseId === secondLease.id);
await throws('a room can’t take a name already used', () => repo.updateRoom(prop.id, { room: 'R-71', label: 'R-80', type: 'room', rentFrequency: 'monthly' }), /already used/, 'label');
t('…and a refused edit changes nothing', db.units.filter((u) => u.room === 'R-71').length === 4);
const roomImpact = await repo.deletionImpact('room', r71[2].id);
t('deleting a room counts all its beds and their leases', roomImpact.units === 4 && roomImpact.leases === 2 && roomImpact.currentLeases === 2 && roomImpact.serious, roomImpact);
await repo.deleteRecord('room', r71[2].id);
t('…and removes every bed and its leases, keeping the tenants', !db.units.some((u) => u.room === 'R-71') && !db.leases.some((l) => l.id === firstLease.id || l.id === secondLease.id)
  && db.tenants.some((x) => x.id === first.id) && db.tenants.some((x) => x.id === second.id));
t('…without touching other rooms', db.units.some((u) => u.id === r80.id));

// ---- Editing a building like a new one: floors and rooms by kind
const annexPlan = await repo.getBuildingPlan(b2.id);
t('a building’s plan reads back its floors and rooms of each kind', annexPlan.floors.length === 2 && annexPlan.floors[0].counts[vApt.id] === 1 && annexPlan.floors[0].counts[vRoom.id] === 2 && annexPlan.floors[1].counts[vApt.id] === 3, annexPlan.floors);
const grown = await repo.updateBuilding(b2.id, { name: 'Annex', floors: 3, floorPlan: [{ [vApt.id]: 2, [vRoom.id]: 2 }, { [vApt.id]: 3 }, { [vRoom.id]: 2 }] });
const annexFloors = db.floors.filter((f) => f.buildingId === b2.id && !f.archivedAt).sort((a, b) => a.level - b.level);
t('raising the floors adds one above the top, with its rooms', grown.floorsAdded === 1 && annexFloors.length === 3 && annexFloors[2].level === 1 + annexFloors[1].level && unitsOn(annexFloors[2].id).length === 8, unitsOn(annexFloors[2].id).map((u) => u.label));
t('…and a higher number adds rooms of that kind to the floor', unitsOn(annexFloors[0].id).filter((u) => u.variantId === vApt.id).length === 2 && grown.unitsCreated === 9, grown);
const letApt = unitsOn(annexFloors[1].id).find((u) => u.variantId === vApt.id);
const annexTenant = await repo.createTenant(org, withId({ type: 'individual', name: 'Annex Tenant', phone: '0244000299' }));
await repo.createLease(org, { tenantId: annexTenant.id, unitId: letApt.id, startDate: today, termMonths: 12, rent: 1500, rentFrequency: 'monthly', deposit: 0, paymentDay: 1 });
await throws('a let room is never taken away by the plan', () => repo.updateBuilding(b2.id, { name: 'Annex', floors: 3, floorPlan: [{ [vApt.id]: 2, [vRoom.id]: 2 }, { [vApt.id]: 0 }, { [vRoom.id]: 2 }] }), /can be taken away/, 'floorPlan');
await throws('…nor its floor', () => repo.updateBuilding(b2.id, { name: 'Annex', floors: 1, floorPlan: [{ [vApt.id]: 2, [vRoom.id]: 2 }] }), /can’t be taken away/, 'floors');
t('…and a refused plan changes nothing', db.floors.filter((f) => f.buildingId === b2.id).length === 3 && db.units.some((u) => u.id === letApt.id));
const shrunk = await repo.updateBuilding(b2.id, { name: 'Annex B', floors: 2, floorPlan: [{ [vApt.id]: 1, [vRoom.id]: 2 }, { [vApt.id]: 2 }] });
t('lowering takes away the empty top floor and empty rooms, keeping the let one', shrunk.floorsRemoved === 1 && shrunk.roomsRemoved === 4 && shrunk.name === 'Annex B'
  && db.units.some((u) => u.id === letApt.id) && unitsOn(annexFloors[1].id).filter((u) => u.variantId === vApt.id).length === 2, shrunk);

// ---- Buildings list in name order, numbers as numbers
const terraceProp = await repo.createProperty(org, { ...base, name: 'Terrace Court', setup: { layout: 'empty' }, variants: [] });
for (const name of ['Terrace 2', 'Terrace 10', 'Terrace 1']) await repo.createBuilding(terraceProp.id, { name, floors: 1 });
const shown = (await repo.getProperty(terraceProp.id)).buildings.map((b) => b.name);
t('buildings show in name order: Terrace 1, 2, 10', shown.join(',') === 'Terrace 1,Terrace 2,Terrace 10', shown);
const picker = (await repo.listBuildingsForProperty(terraceProp.id)).map((b) => b.name);
t('…and so do the building pickers in forms', picker.join(',') === 'Terrace 1,Terrace 2,Terrace 10', picker);

// ---- A repair that takes a room out of service covers all its beds, and gives them all back
const repairRoom = await repo.createUnit(prop.id, { label: 'RX-1', type: 'room', rent: 350, rentFrequency: 'monthly', status: 'vacant', bedSpaces: 3 });
const repairBeds = () => db.units.filter((u) => u.propertyId === prop.id && u.room === 'RX-1').sort((a, b) => a.bed.localeCompare(b.bed));
const leak = await repo.createMaintenanceRequest(org, { propertyId: prop.id, unitId: repairBeds()[0].id, title: 'Roof leak', category: 'Plumbing', priority: 'high', blocksOccupancy: 'on' });
t('an out-of-service repair on a room takes every bed off the market', repairBeds().every((b) => b.status === 'maintenance'), repairBeds().map((b) => b.status));
await repo.updateMaintenance(leak.id, { status: 'resolved' });
t('…and resolving it puts every bed back on the market', repairBeds().every((b) => b.status === 'vacant'), repairBeds().map((b) => b.status));
// Left behind by the older rule: the request held bed A only, the other beds stayed "maintenance".
const tap = await repo.createMaintenanceRequest(org, { propertyId: prop.id, unitId: repairBeds()[0].id, title: 'Broken tap', category: 'Plumbing', priority: 'low', blocksOccupancy: 'on' });
await repo.updateMaintenance(tap.id, { status: 'resolved' });
for (const b of repairBeds().slice(1)) Object.assign(b, { status: 'maintenance', heldByMaintenance: false });
const { syncTenancies } = await import(P + '/js/services/tenancyService.js');
syncTenancies();
t('beds left under maintenance after their room’s repair was resolved come back', repairBeds().every((b) => b.status === 'vacant'), repairBeds().map((b) => b.status));
// A bed set aside by hand, with no repair behind it, is left as it is.
const handRoom = await repo.createUnit(prop.id, { label: 'RX-2', type: 'room', rent: 350, rentFrequency: 'monthly', status: 'vacant', bedSpaces: 2 });
const handBed = db.units.find((u) => u.propertyId === prop.id && u.label === 'RX-2-A');
handBed.status = 'maintenance';
syncTenancies();
t('a bed taken off the market by hand stays off', handBed.status === 'maintenance');

// ---- A standalone house let to one tenant is its own unit
const { homeName, isSingleHouse } = await import(P + '/js/utils/unitName.js');
const villa = await repo.createProperty(org, { name: 'Palm House', type: 'house', address: '1 Palm St', area: 'Osu', city: 'Accra', region: 'Greater Accra', owner: 'Me', manager: 'Me', setup: { layout: 'direct', whole: true }, variants: [{ name: 'Whole house', unitType: 'house', bedrooms: '4', bathrooms: '3', rent: '5000', rentFrequency: 'monthly', count: '1' }] });
const villaUnits = () => db.units.filter((u) => u.propertyId === villa.id).map((u) => u.label);
t('a house let whole has one unit, named after the house', villaUnits().join() === 'Whole house' && isSingleHouse(await repo.getProperty(villa.id)) && homeName('Whole house', 'Palm House') === 'Palm House' && homeName('A-1', 'Palm Court') === 'Unit A-1, Palm Court');
await repo.createUnit(villa.id, { label: 'Boys’ quarters', type: 'room', rent: 500, rentFrequency: 'monthly', status: 'vacant' });
t('adding a part makes the house the main house', villaUnits().join() === 'Main house,Boys’ quarters' && !isSingleHouse(await repo.getProperty(villa.id)), villaUnits());

// ---- Combining separate units (one per person, from an older import) into one room with beds
const sepA = await repo.createUnit(prop.id, { label: 'Q-01', type: 'room', rent: 300, rentFrequency: 'monthly', status: 'vacant' });
const sepB = await repo.createUnit(prop.id, { label: 'Q-01-2', type: 'room', rent: 300, rentFrequency: 'monthly', status: 'vacant' });
const sepC = await repo.createUnit(prop.id, { label: 'Q-01-3', type: 'room', rent: 300, rentFrequency: 'monthly', status: 'vacant' });
const sepTenant = await repo.createTenant(org, withId({ type: 'individual', name: 'Sharer Two', phone: '0244000388' }));
const sepLease = await repo.createLease(org, { tenantId: sepTenant.id, unitId: sepB.id, startDate: today, termMonths: 12, rent: 300, rentFrequency: 'monthly', deposit: 0, paymentDay: 1 });
const cand = await repo.roomCandidates(sepA.id);
t('the room name suggested from Q-01-2 style labels is Q-01, with those units ticked', cand.room === 'Q-01' && cand.units.filter((u) => u.suggested).map((u) => u.label).join(',') === 'Q-01,Q-01-2,Q-01-3', cand);
await throws('combining needs at least two units', () => repo.combineIntoRoom(sepA.id, { room: 'Q-01', unitIds: [] }), /at least one more/, 'unitIds');
await throws('a name already used by another unit is refused', () => repo.combineIntoRoom(sepA.id, { room: 'R-50', unitIds: [sepB.id] }), /already used/, 'room');
await throws('a bed already in a room can’t be combined again', () => repo.combineIntoRoom(sepA.id, { room: 'Q-01', unitIds: [db.units.find((u) => u.room === 'R-50').id] }), /already a bed/, 'unitIds');
const combined = await repo.combineIntoRoom(sepA.id, { room: 'Q-01', unitIds: [sepB.id, sepC.id] });
const qBeds = db.units.filter((u) => u.propertyId === prop.id && u.room === 'Q-01').sort((a, b) => a.bed.localeCompare(b.bed));
t('three separate units become room Q-01 with beds A, B, C', combined.beds === 3 && qBeds.map((u) => u.label).join(',') === 'Q-01-A,Q-01-B,Q-01-C', qBeds.map((u) => u.label));
t('…keeping their records, so the tenant and lease stay on their bed', qBeds[1].id === sepB.id && db.leases.find((l) => l.id === sepLease.id).unitId === sepB.id && qBeds[1].status === 'occupied');

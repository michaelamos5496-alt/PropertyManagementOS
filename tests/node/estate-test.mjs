/**
 * Gated estates: house numbers, phases, an owner for each house, and moving a
 * standalone house (with its tenant, lease and money) into an estate.
 */
globalThis.FIE_ENV = { dataSource: 'cloud', environment: 'local', supabaseUrl: 'https://example.supabase.co', supabaseAnonKey: 'sb_publishable_test' };

const P = process.argv[2];
const dbm = await import(P + '/js/services/demoDatabase.js');
const repo = await import(P + '/js/services/repository.js');
const { emptyWorkspace } = await import(P + '/js/data/workspace.js');
const { ymd } = await import(P + '/js/utils/dates.js');
const { setActorByEmail } = await import(P + '/js/services/access.js');
const { parseHouseNumbers, houseLabel } = await import(P + '/js/utils/houseNumbers.js');
const { unitName, homeName } = await import(P + '/js/utils/unitName.js');

const t = (name, cond, extra = '') => console.log(cond ? 'ok  ' : 'FAIL', name, cond ? '' : (typeof extra === 'string' ? extra : JSON.stringify(extra)));
const refuses = async (name, fn, re, field) => {
  try { await fn(); t(name, false, 'did not refuse'); } catch (e) { t(name, re.test(e.message) && (!field || e.field === field), `${e.message} (${e.field})`); }
};

// ---- House numbers
const nums = (v) => parseHouseNumbers(v).labels.join('|');
t('ranges and lists', nums('1-3, 12, 24b') === 'House 1|House 2|House 3|House 12|House 24B', nums('1-3, 12, 24b'));
t('long dashes and "to"', nums('1–2; 5 to 6') === 'House 1|House 2|House 5|House 6');
t('names stay as typed', nums('Villa Rose, House 7') === 'Villa Rose|House 7' && houseLabel('') === '');
t('mistakes are explained', /backwards/.test(parseHouseNumbers('9-3').problem) && /twice/.test(parseHouseNumbers('1-5, 3').problem) && /at most/.test(parseHouseNumbers('1-5000').problem));
t('a house goes by its number', unitName('House 24') === 'House 24' && homeName('House 24', 'Trasacco') === 'House 24, Trasacco' && unitName('T1-01') === 'Unit T1-01' && homeName('Whole house', 'Palm House') === 'Palm House');

const company = { id: '6a1e0e9e-2222-4c1d-9a5e-0000000000e5', name: 'Estate Test', city: 'Accra', currency: 'GHS' };
const ceo = { userId: 'b2c3d4e5-0000-4000-8000-0000000000e5', email: 'ceo@estate.example.com', name: 'Akua Boateng' };
dbm.replaceData(emptyWorkspace(company, ceo));
setActorByEmail(ceo.email);
const org = company.id;
const { db } = dbm;
const base = { address: '1 Estate Road', area: 'East Legon', city: 'Accra', region: 'Greater Accra', owner: 'Estate Test', manager: 'Akua Boateng', ownershipType: 'company' };
const kind = (name, bedrooms, rent) => ({ name, unitType: 'house', bedrooms, bathrooms: bedrooms, rent, rentFrequency: 'monthly', count: '0' });
const make = (name, houses, extra = {}) => repo.createProperty(org, { ...base, name, type: 'townhouses', setup: { layout: 'estate', houses }, variants: [kind('4-bedroom house', 4, 9000), kind('5-bedroom house', 5, 12000)], ...extra });

// ---- Creating an estate
const e = await make('Trasacco', [{ phase: '1', numbers: '1-3', variant: 0 }, { phase: 'Phase 1', numbers: '4', variant: 1 }, { phase: 'Palm Street', numbers: '20', variant: 0 }, { phase: '', numbers: '24B', variant: 1 }]);
const of = (id) => db.units.filter((u) => u.propertyId === id && !u.archivedAt);
const find = (label, id = e.id) => of(id).find((u) => u.label === label);
t('houses, phases and kinds', of(e.id).length === 6 && db.buildings.filter((b) => b.propertyId === e.id).map((b) => b.name).join() === 'Phase 1,Palm Street' && find('House 4').rent === 12000 && find('House 4').bedrooms === 5 && !find('House 24B').buildingId, of(e.id).map((u) => u.label));
t('each phase has one hidden level', db.floors.filter((f) => f.propertyId === e.id).length === 2);
t('a house is placed by phase, without floors', (await repo.getUnit(find('House 1').id)).placement === 'Phase 1' && (await repo.getUnit(find('House 24B').id)).placement === 'No phase or street');
const before = db.properties.length;
await refuses('a number used twice is refused', () => make('Twice', [{ phase: 'A1', numbers: '1-3' }, { phase: 'B1', numbers: '3' }]), /House 3 is already/, 'houses.1.numbers');
t('…and nothing of it is saved', db.properties.length === before);
const blank = await make('Blank Estate', [{ phase: '', numbers: '', variant: 0 }]);
t('an estate can start without houses', of(blank.id).length === 0 && (await repo.suggestUnitLabels(blank.id, { unitType: 'house' })).labels[0] === 'House 1');

// ---- Adding houses, with their owner
const own = { houseOwner: 'own', owner: 'Ama Mensah', ownerPhone: '024 412 3456', ownerEmail: 'ama@example.com', managementFeePct: '8' };
await repo.addHouses(e.id, { numbers: '30-31', phaseId: 'new', phase: '2', variantId: '', bedrooms: '3', bathrooms: '2.5', rent: '7000', rentFrequency: 'monthly', ...own });
t('houses added to a new phase with their owner', find('House 30').owner === 'Ama Mensah' && find('House 31').managementFeePct === 8 && find('House 30').ownerPhone === '0244123456' && (await repo.getUnit(find('House 30').id)).placement === 'Phase 2');
await refuses('a number already there is refused', () => repo.addHouses(e.id, { numbers: '2, 50', phaseId: '' }), /House 2 is already in Trasacco/, 'numbers');
await refuses('an owner needs a name', () => repo.addHouses(e.id, { numbers: '60', phaseId: '', houseOwner: 'own', owner: '' }), /owner/, 'owner');
await refuses('a phase cannot be added twice', () => repo.addHouses(e.id, { numbers: '61', phaseId: 'new', phase: 'Phase 1' }), /already/);
t('…and refused ones leave nothing behind', !find('House 50') && !find('House 60') && !find('House 61'));
const h1 = find('House 1');
await repo.updateUnit(h1.id, { ...h1, ...own });
t('a house gets its own owner', h1.owner === 'Ama Mensah');
await repo.updateUnit(h1.id, { ...h1, rent: 9500, houseOwner: undefined });
t('other edits leave the owner alone', h1.owner === 'Ama Mensah' && h1.rent === 9500);
await repo.updateUnit(h1.id, { ...h1, houseOwner: 'estate' });
t('…and can go back to the estate’s', h1.owner === '' && h1.managementFeePct === null);

// ---- Moving a standalone house in
const house = await repo.createProperty(org, { ...base, name: 'Palm House', type: 'house', gps: 'GA-183-8164', ownershipType: Object.keys(repo.catalog.OWNERSHIP_TYPES).find((k) => k !== 'company'), owner: 'Kofi Asare', ownerPhone: '0201234567', managementFeePct: '10', setup: { layout: 'direct', whole: true }, variants: [{ ...kind('Whole house', 4, 5000), count: '1' }] });
const unit = of(house.id)[0];
const tenant = await repo.createTenant(org, { type: 'individual', name: 'Efua Owusu', phone: '0245550101', email: 'efua@example.com', postalAddress: 'P.O. Box 1, Accra', idType: 'passport', idNumber: 'G1234567' });
const now = new Date();
const day = (m) => ymd(new Date(now.getFullYear(), now.getMonth() + m, 1));
const lease = await repo.createLease(org, { tenantId: tenant.id, unitId: unit.id, startDate: day(-2), endDate: day(10), rent: 5000, rentFrequency: 'monthly' });
await repo.createMaintenanceRequest(org, { propertyId: house.id, title: 'Leaking tap', category: Object.values(repo.catalog.MAINTENANCE_CATEGORIES || ['Plumbing'])[0]?.label || 'Plumbing', priority: 'medium', description: 'Kitchen' });
await repo.addDocumentRecord(house.id, { name: 'Title deed', category: 'Title & land', fileType: 'PDF', sizeKb: 10 }).catch(() => {});
const arrears = async () => JSON.stringify(Object.entries(await repo.getArrears(org, { tenantId: tenant.id })).filter(([, v]) => typeof v !== 'object'));
const owed = await arrears();
await refuses('a taken number is refused', () => repo.moveIntoEstate(house.id, { estateId: e.id, number: '2', phaseId: '' }), /House 2 is already/, 'number');
await refuses('only into an estate', () => repo.moveIntoEstate(house.id, { estateId: house.id, number: '9', phaseId: '' }), /not a gated estate/);
t('…and nothing has moved', unit.propertyId === house.id && lease.propertyId === house.id);
const moved = await repo.moveIntoEstate(house.id, { estateId: e.id, number: '70', phaseId: db.buildings.find((b) => b.name === 'Palm Street').id });
t('the house keeps its record under its new number', moved.id === unit.id && unit.label === 'House 70' && unit.propertyId === e.id && moved.placement === 'Palm Street');
t('its tenant and lease stay', unit.tenantId === tenant.id && unit.leaseId === lease.id && db.leases.find((l) => l.id === lease.id).propertyId === e.id);
t('its owner, fee and address stay', unit.owner === 'Kofi Asare' && unit.managementFeePct === 10 && /GA-183-8164/.test(unit.description), unit);
const left = Object.entries(db).filter(([k, v]) => Array.isArray(v) && !['properties', 'variants', 'activities', 'auditLog'].includes(k) && v.some((r) => r?.propertyId === house.id)).map(([k]) => k);
t('nothing is left on the old property', !left.length, left);
t('repairs point at the house', db.maintenance.every((m) => m.propertyId === e.id && m.unitId === unit.id) && db.maintenance.length === 1);
t('what is owed is unchanged', owed === await arrears(), owed);
t('the old property is archived', Boolean(db.properties.find((p) => p.id === house.id).archivedAt));
t('lists say House 70, Trasacco', (await repo.getProperty(e.id)).units.some((u) => u.label === 'House 70' && u.tenantName === 'Efua Owusu'));
const flat = await repo.createProperty(org, { ...base, name: 'Flats', type: 'apartments', setup: { layout: 'direct', units: 2, unitType: 'apartment' } });
await refuses('only a standalone house can move', () => repo.moveIntoEstate(flat.id, { estateId: e.id, number: '80', phaseId: '' }), /standalone house/);
await refuses('houses cannot be added to other properties', () => repo.addHouses(flat.id, { numbers: '1' }), /not a gated estate/);

// ---- Spreadsheets may still say "Townhouse estate"
const src = await import(P + '/js/data/catalog.js');
t('the old name is still understood', src.PROPERTY_TYPES.townhouses.label === 'Gated estate' && src.PROPERTY_TYPES.townhouses.alias === 'Townhouse estate');

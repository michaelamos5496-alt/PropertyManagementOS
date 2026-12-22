/**
 * Excel import: reading .xlsx (stored and compressed) and CSV files, the
 * template, the row-by-row plan (matching, problems, rent already due), and
 * saving the ready rows through the repository.
 */
globalThis.FIE_ENV = { dataSource: 'cloud', environment: 'local', supabaseUrl: 'https://example.supabase.co', supabaseAnonKey: 'sb_publishable_test' };

import { deflateRawSync, crc32 } from 'node:zlib';

const P = process.argv[2];
const dbm = await import(P + '/js/services/demoDatabase.js');
const repo = await import(P + '/js/services/repository.js');
const { emptyWorkspace } = await import(P + '/js/data/workspace.js');
const { ymd, addDays, addMonths } = await import(P + '/js/utils/dates.js');
const { setActorByEmail } = await import(P + '/js/services/access.js');
const { readSpreadsheet, writeXlsx, parseCSV } = await import(P + '/js/utils/xlsx.js');
const { importTemplate, planImport, parseDate, parseAmount, IMPORT_COLUMNS } = await import(P + '/js/services/importService.js');

const t = (name, cond, extra = '') => console.log(cond ? 'ok  ' : 'FAIL', name, cond ? '' : (typeof extra === 'string' ? extra : JSON.stringify(extra)));

const company = { id: '6a1e0e9e-2222-4c1d-9a5e-0000000000c3', name: 'Import Test Lettings', city: 'Accra', currency: 'GHS' };
const ceo = { userId: 'b2c3d4e5-0000-4000-8000-0000000000ce', email: 'ceo@importtest.example.com', name: 'Kofi Mensah' };
dbm.replaceData(emptyWorkspace(company, ceo));
setActorByEmail(ceo.email);
const org = company.id;
const db = dbm.db;

// ---- 1. Reading spreadsheets
const sheets = [{ name: 'Units and tenants', header: true, rows: [['Unit or room', 'Tenant name', 'Note'], ['A-1', 'Ama & Kofi <Boateng>', ''], ['', '', 'only C'], ['A-2', 'Ɛfua', '12']] }];
const stored = writeXlsx(sheets);
const back = await readSpreadsheet(stored.buffer, 't.xlsx');
t('a written .xlsx reads back cell for cell (escaping, empty cells, non-ASCII)', JSON.stringify(back) === JSON.stringify([['Unit or room', 'Tenant name', 'Note'], ['A-1', 'Ama & Kofi <Boateng>'], ['', '', 'only C'], ['A-2', 'Ɛfua', '12']]), back);

// An Excel-style file: deflated entries, shared strings, numbers, a sheet in another place.
function zipDeflated(files) {
  const parts = []; const central = []; let offset = 0;
  for (const [name, text] of files) {
    const nameB = Buffer.from(name); const data = Buffer.from(text); const comp = deflateRawSync(data); const crc = crc32(data);
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(8, 8); lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(nameB.length, 26);
    parts.push(lh, nameB, comp);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(8, 10); ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(comp.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(nameB.length, 28); ch.writeUInt32LE(offset, 42);
    central.push(ch, nameB); offset += 30 + nameB.length + comp.length;
  }
  const cd = Buffer.concat(central); const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cd, end]);
}
const excel = zipDeflated([
  ['xl/workbook.xml', '<workbook xmlns:r="r"><sheets><sheet name="Mine" sheetId="1" r:id="rId7"/></sheets></workbook>'],
  ['xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="rId7" Type="ws" Target="worksheets/data.xml"/></Relationships>'],
  ['xl/sharedStrings.xml', '<sst><si><t>Room</t></si><si><r><t>Ten</t></r><r><t>ant</t></r></si><si><t>B&amp;1</t></si></sst>'],
  ['xl/worksheets/data.xml', '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c></row><row r="3"><c r="A3" t="s"><v>2</v></c><c r="B3"><v>46266</v></c><c r="C3" t="inlineStr"><is><t>Yaw</t></is></c><c r="D3" t="b"><v>1</v></c><c r="E3"><f>1+1</f><v>2</v></c></row></sheetData></worksheet>'],
]);
const read = await readSpreadsheet(excel.buffer.slice(excel.byteOffset, excel.byteOffset + excel.length), 'x.xlsx');
t('an Excel file with compressed parts, shared strings, rich text, gaps and formulas reads correctly', JSON.stringify(read) === JSON.stringify([['Room', '', 'Tenant'], [], ['B&1', '46266', 'Yaw', 'TRUE', '2']]), read);
t('CSV with quotes, commas inside quotes and a byte-order mark', JSON.stringify(parseCSV('\uFEFFUnit,Tenant\r\n"A-1","Boateng, Ama"\n"B ""2""",x')) === JSON.stringify([['Unit', 'Tenant'], ['A-1', 'Boateng, Ama'], ['B "2"', 'x']]));
t('CSV saved with semicolons (some Excel regions)', JSON.stringify(parseCSV('Unit;Tenant\nA-1;Ama')) === JSON.stringify([['Unit', 'Tenant'], ['A-1', 'Ama']]));
let oldXls = '';
try { await readSpreadsheet(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0]).buffer, 'old.xls'); } catch (e) { oldXls = e.message; }
t('an old .xls file gets a clear message', /Save As/.test(oldXls), oldXls);

// ---- 2. Values
t('dates: day first, ISO, Excel day numbers, month names', parseDate('01/09/2026') === '2026-09-01' && parseDate('2026-09-01') === '2026-09-01' && parseDate('46266') === '2026-09-01' && parseDate('1 Sept 2026') === '2026-09-01' && parseDate('Sep 1, 2026') === '2026-09-01' && parseDate('1-9-26') === '2026-09-01');
t('…and nonsense is not a date', parseDate('31/02/2026') === null && parseDate('soon') === null && parseDate('') === '');
t('amounts with cedi signs and commas', parseAmount('GH₵ 1,500.00') === 1500 && parseAmount('₵800') === 800 && parseAmount('') === '' && parseAmount('abc') === null);

// ---- 3. A property to import into
const base = { type: 'apartments', address: '5 Ring Road', area: 'Osu', city: 'Accra', region: 'Greater Accra', owner: 'Import Test Lettings', manager: 'Kofi Mensah', ownershipType: 'company', rentFrequency: 'monthly' };
const variants = [
  { name: '1-bedroom apartment', unitType: 'apartment', bedrooms: 1, bathrooms: 1, rent: 1500, rentFrequency: 'monthly', count: 0 },
  { name: 'Shared room (2 beds)', unitType: 'room', bedrooms: 1, bathrooms: 0, bedSpaces: 2, rent: 600, rentFrequency: 'monthly', count: 0 },
];
const prop = await repo.createProperty(org, { ...base, name: 'Osu Court', setup: { layout: 'building', buildingName: 'Block A', floors: 2 }, variants, floorPlan: [[2, 1], [1, 0]] });
const units = db.units.filter((u) => u.propertyId === prop.id);
const apt = units.find((u) => u.type === 'apartment');
const bed = units.find((u) => u.bed === 'A');
const existingTenant = await repo.createTenant(org, { name: 'Yaw Owusu', phone: '0244000001' });

const template = importTemplate(prop.id);
t('the template lists every unit in the property, beds included', template[0].rows.length === units.length + 1 && template[0].rows.some((r) => r[2] === bed.label) && template[0].rows[1][0] === 'Block A');
t('…with the headings FIE reads, and a sheet of instructions', template[0].rows[0].length === IMPORT_COLUMNS.length && /How to fill/.test(template[1].rows[0][0]));
const roundTrip = await readSpreadsheet(writeXlsx(template).buffer, 'tpl.xlsx');
const blank = planImport(prop.id, roundTrip);
t('an untouched template imports nothing (every row has nothing to do)', blank.counts.ready === 0 && blank.counts.skipped === units.length && blank.counts.problems === 0, blank.counts);

const today = ymd();
const start = addMonths(today, -5).slice(0, 8) + '01';
const end = addDays(addMonths(start, 12), -1);
const paid = addDays(addMonths(start, 4), -1); // four months paid
const H = IMPORT_COLUMNS.map(([, h]) => h);
const row = (o) => IMPORT_COLUMNS.map(([key]) => o[key] ?? '');
const rows = [
  [], // a blank row above the headings is ignored
  H,
  row({ unit: apt.label, tenant: 'Ama Boateng', phone: '024 412 3456', start, end, leaseRent: '1,500', paidUpTo: paid, deposit: '3000' }), // 3
  row({ building: 'Block A', floor: 'First floor', unit: 'A-NEW', category: 'Shop', rent: '2000', tenant: 'Kente Ltd', phone: '+233200000002', start, end }), // 4
  row({ unit: bed.room, tenant: 'X', phone: '0244000003' }), // 5: a room let by the bed
  row({ building: 'Block Z', unit: 'Z-1', category: 'Apartment', rent: '900' }), // 6: no such building
  row({ unit: bed.label, tenant: 'Someone Else', phone: '0244000001', start, end }), // 7: phone of Yaw → Yaw
  row({ unit: apt.label, tenant: 'Kojo', phone: '0201112223', start, end }), // 8: same unit and dates as row 3
  row({ unit: 'B-9', tenant: 'Ama B', phone: '024 412 3456' }), // 9: same phone as row 3, different name
  row({ unit: 'C-1', category: 'Castle', tenant: 'Adjoa', phone: '12345', start: '30/02/2026', end }), // 10: several problems
  row({ unit: 'D-1', category: 'Room', rent: '500' }), // 11: just a new unit
];
const plan = planImport(prop.id, rows, { today });
const at = (line) => plan.rows.find((r) => r.line === line);
t('row numbers are the spreadsheet’s own', plan.rows[0].line === 3, plan.rows.map((r) => r.line));
t('an existing unit with a new tenant and lease is ready', at(3).unit.action === 'existing' && at(3).tenant.action === 'new' && at(3).lease && !at(3).problems.length, at(3));
t('…and only rent after “paid up to” shows as due (2 of 6 months)', at(3).lease.dueNow.count === 2 && at(3).lease.dueNow.amount === 3000, at(3).lease.dueNow);
t('…with a note about the deposit', at(3).notes.some((n) => /deposit/i.test(n)));
t('a new unit is placed on the named building and floor', at(4).unit.action === 'new' && at(4).unit.type === 'shop' && at(4).unit.placement === 'Block A · First floor' && !at(4).problems.length, at(4));
t('…and its lease from the start shows all rent so far as due', at(4).lease.dueNow.count === 6, at(4).lease.dueNow);
t('a room let by the bed asks for the bed', /let by the bed/.test(at(5).problems[0]), at(5).problems);
t('an unknown building is a problem', /no building called “Block Z”/.test(at(6).problems.join()), at(6).problems);
t('a tenant already in FIE is matched by phone, with a note', at(7).tenant.action === 'existing' && at(7).tenant.id === existingTenant.id && at(7).notes.some((n) => /belongs to Yaw Owusu/.test(n)), at(7));
t('two leases on the same unit and dates: the second is refused', /Row 3 already lets/.test(at(8).problems.join()), at(8).problems);
t('one phone number, one tenant', /One phone number, one tenant/.test(at(9).problems.join()), at(9).problems);
t('a bad category, phone and date are all reported', at(10).problems.length >= 3 && /Castle/.test(at(10).problems.join()) && /12345/.test(at(10).problems.join()) && /30\/02\/2026/.test(at(10).problems.join()), at(10).problems);
t('a row with only a new unit is ready', at(11).unit.action === 'new' && !at(11).tenant && !at(11).problems.length, at(11));
t('the counts add up', plan.counts.ready === 4 && plan.counts.problems === 5 && plan.counts.newUnits === 2 && plan.counts.newTenants === 2 && plan.counts.leases === 3, plan.counts);
const noUnit = planImport(prop.id, [['Name', 'Phone'], ['Ama', '0244']]);
t('a sheet without a unit column is explained', /Unit or room/.test(noUnit.error || ''));

// ---- 4. Saving the ready rows the way the dialog does
const before = { units: db.units.length, tenants: db.tenants.length, leases: db.leases.length };
const made = new Map();
for (const r of plan.rows.filter((x) => !x.problems.length && !x.skip)) {
  let unitId = r.unit.id;
  if (r.unit.action === 'new') unitId = (await repo.createUnit(prop.id, { label: r.unit.label, type: r.unit.type, rent: r.unit.rent, rentFrequency: r.unit.rentFrequency, status: 'vacant', buildingId: r.unit.buildingId || '', floorId: r.unit.floorId || '' })).id;
  let tenantId = r.tenant?.id || made.get(r.tenant?.phone);
  if (r.tenant && !tenantId) { tenantId = (await repo.createTenant(org, r.tenant.input)).id; made.set(r.tenant.phone, tenantId); }
  if (r.lease) await repo.createLease(org, { tenantId, unitId, ...r.lease.input });
}
t('saving adds the planned units, tenants and leases', db.units.length === before.units + 2 && db.tenants.length === before.tenants + 2 && db.leases.length === before.leases + 3, { before, after: { units: db.units.length, tenants: db.tenants.length, leases: db.leases.length } });
const lease = db.leases.find((l) => l.unitId === apt.id);
t('the lease tracks rent from the day after “paid up to”', lease.billingFrom === addDays(paid, 1), lease.billingFrom);
const owed = db.charges.filter((c) => c.leaseId === lease.id && c.dueDate <= today && !c.cancelledAt);
t('…so no rent before that is owed', owed.length === 2 && owed.every((c) => c.dueDate >= lease.billingFrom), owed.map((c) => c.dueDate));
const shop = db.units.find((u) => u.label === 'A-NEW');
t('the new shop is on Block A’s first floor', shop && db.floors.find((f) => f.id === shop.floorId)?.name === 'First floor' && shop.type === 'shop');
const again = planImport(prop.id, rows, { today });
t('importing the same file again refuses the leases already made', /already has a lease/.test(again.rows.find((r) => r.line === 3).problems.join()) && again.rows.find((r) => r.line === 4).unit.action === 'existing', again.rows.find((r) => r.line === 3).problems);

let refused = '';
try { await repo.createLease(org, { tenantId: existingTenant.id, unitId: db.units.find((u) => u.label === 'D-1').id, startDate: start, endDate: end, rent: 500, paidUpTo: end }); } catch (e) { refused = e.message; }
t('“paid up to” the end of the lease is refused', /whole lease/.test(refused), refused);

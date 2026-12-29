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

// Tenants need contact and ID details: test tenants get made-up ones unless a test sets them.
let __idSeq = 0;
const withId = (o = {}) => (o && typeof o === 'object' && !Array.isArray(o) ? { email: `t${Date.now().toString(36)}${(__idSeq += 1)}@example.com`, postalAddress: 'P.O. Box 1, Accra', idType: 'passport', idNumber: `P${100000 + __idSeq}`, ...Object.fromEntries(Object.entries(o).filter(([k, v]) => v !== '' || !['email', 'postalAddress', 'idType', 'idNumber'].includes(k))) } : o);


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
const existingTenant = await repo.createTenant(org, withId({ name: 'Yaw Owusu', phone: '0244000001' }));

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
// A row with a tenant gets made-up contact and ID details unless the test sets them.
const withDetails = (o) => (o.tenant ? { email: `${String(o.phone || o.tenant).replace(/\W/g, '').toLowerCase()}@example.com`, address: 'P.O. Box 1, Accra', idType: 'Passport', idNumber: `P${String(o.phone || '').replace(/\D/g, '').slice(-7) || '1234567'}`, ...o } : o);
const row = (o) => IMPORT_COLUMNS.map(([key]) => withDetails(o)[key] ?? '');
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
t('…and only rent after “paid up to” shows as owed (2 of 6 months)', at(3).lease.dueNow.count === 2 && at(3).lease.dueNow.amount === 3000, at(3).lease.dueNow);
t('…the 4 months paid come in as paid charges, received on the lease start', at(3).lease.paid.count === 4 && !at(3).lease.paid.part && at(3).lease.payment.amount === 6000 && at(3).lease.payment.paidOn === start, at(3).lease);
t('…with a note about the deposit', at(3).notes.some((n) => /deposit/i.test(n)));
t('a new unit is placed on the named building and floor', at(4).unit.action === 'new' && at(4).unit.type === 'shop' && at(4).unit.placement === 'Block A · First floor' && !at(4).problems.length, at(4));
t('…and its lease from the start shows all rent so far as due', at(4).lease.dueNow.count === 6, at(4).lease.dueNow);
t('a room let by the bed puts the tenant in its next free bed', at(5).unit?.action === 'existing' && at(5).unit.label.startsWith(`${bed.room}-`) && at(5).notes.some((n) => /goes in bed/.test(n)), at(5));
t('a building the property doesn’t have is created, ground floor by default', at(6).unit.newBuilding === 'Block Z' && at(6).unit.newFloor?.level === 0 && at(6).unit.placement === 'Block Z · Ground floor' && !at(6).problems.length && at(6).notes.some((n) => /New building/.test(n)), at(6));
t('a phone already in FIE under another name is flagged; by default the FIE tenant is used', at(7).tenant.action === 'existing' && at(7).tenant.id === existingTenant.id && at(7).duplicate?.kind === 'tenant' && at(7).duplicate.choice === 'existing' && at(7).duplicate.options.some((o) => o.id === 'skip'), at(7));
t('two leases on the same unit and dates: flagged, skipped unless chosen otherwise', at(8).duplicate?.kind === 'lease' && /row 3/.test(at(8).duplicate.text) && at(8).skip && at(8).duplicate.options.some((o) => o.id === 'tenant'), at(8));
t('one phone number under two names: flagged, with “same person” as an option', at(9).duplicate?.kind === 'tenant' && at(9).skip && at(9).duplicate.options.some((o) => o.id === 'same'), at(9));
t('a bad category, phone and date are all reported', at(10).problems.length >= 3 && /Castle/.test(at(10).problems.join()) && /12345/.test(at(10).problems.join()) && /30\/02\/2026/.test(at(10).problems.join()), at(10).problems);
t('a row with only a new unit is ready', at(11).unit.action === 'new' && !at(11).tenant && !at(11).problems.length, at(11));
t('the counts add up', plan.counts.ready === 5 && plan.counts.problems === 2 && plan.counts.duplicates === 3 && plan.counts.newUnits === 3 && plan.counts.newBuildings === 1 && plan.counts.newTenants === 2 && plan.counts.leases === 3, plan.counts);
const chosen = planImport(prop.id, rows, { today, choices: { 8: 'tenant', 9: 'same' } });
const c8 = chosen.rows.find((r) => r.line === 8), c9 = chosen.rows.find((r) => r.line === 9);
t('choosing “tenant only” keeps the tenant and drops the lease', !c8.skip && c8.tenant?.action === 'new' && !c8.lease && c8.duplicate.choice === 'tenant', c8);
t('choosing “same person” uses the tenant from the earlier row', !c9.skip && c9.tenant?.action === 'same' && c9.tenant.line === 3, c9);
const noUnit = planImport(prop.id, [['Name', 'Phone'], ['Ama', '0244']]);
t('a sheet without a unit column is explained', /Unit or room/.test(noUnit.error || ''));

// ---- 4. Saving the ready rows the way the dialog does
const before = { units: db.units.length, tenants: db.tenants.length, leases: db.leases.length };
const made = new Map();
for (const r of plan.rows.filter((x) => !x.problems.length && !x.skip)) {
  let unitId = r.unit.id;
  if (r.unit.action === 'new') {
    let buildingId = r.unit.buildingId || '';
    let floorId = r.unit.floorId || '';
    if (!buildingId && r.unit.newBuilding) buildingId = (await repo.createBuilding(prop.id, { name: r.unit.newBuilding, floors: 0 })).id;
    if (!floorId && r.unit.newFloor) floorId = (await repo.createFloor({ buildingId, level: r.unit.newFloor.level, name: r.unit.newFloor.name })).id;
    unitId = (await repo.createUnit(prop.id, { label: r.unit.label, type: r.unit.type, rent: r.unit.rent, rentFrequency: r.unit.rentFrequency, status: 'vacant', buildingId, floorId })).id;
  }
  let tenantId = r.tenant?.id || made.get(r.tenant?.phone);
  if (r.tenant && !tenantId) { tenantId = (await repo.createTenant(org, withId(r.tenant.input))).id; made.set(r.tenant.phone, tenantId); }
  if (r.lease) {
    const l = await repo.createLease(org, { tenantId, unitId, ...r.lease.input });
    if (r.lease.payment) await repo.recordImportedPayment(org, l.id, r.lease.payment);
  }
}
const z1 = db.units.find((u) => u.label === 'Z-1');
t('the new building and its ground floor are made, with the unit on it', z1 && db.buildings.find((b) => b.id === z1.buildingId)?.name === 'Block Z' && db.floors.find((f) => f.id === z1.floorId)?.level === 0, z1);
t('saving adds the planned units, tenants and leases', db.units.length === before.units + 3 && db.tenants.length === before.tenants + 2 && db.leases.length === before.leases + 3, { before, after: { units: db.units.length, tenants: db.tenants.length, leases: db.leases.length } });
const lease = db.leases.find((l) => l.unitId === apt.id);
const { chargeState } = await import(P + '/js/services/ledger.js');
const leaseCharges = db.charges.filter((c) => c.leaseId === lease.id && !c.cancelledAt).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
t('the lease has its whole rent schedule, from the lease start', lease.billingFrom === start && leaseCharges.length === 12, { billingFrom: lease.billingFrom, n: leaseCharges.length });
const paidCharges = leaseCharges.filter((c) => chargeState(c).outstandingMinor === 0);
t('…the months up to “paid up to” are Paid', paidCharges.length === 4 && paidCharges.every((c) => c.periodEnd <= paid), paidCharges.map((c) => c.dueDate));
const owed = leaseCharges.filter((c) => c.dueDate <= today && chargeState(c).outstandingMinor > 0);
t('…so only the 2 months after are owed', owed.length === 2 && owed.every((c) => c.periodStart > paid), owed.map((c) => c.dueDate));
const imported = db.payments.find((p) => p.leaseId === lease.id);
t('…through one payment with a receipt, dated the lease start, marked as paid before the import', imported && imported.amountMinor === 600000 && imported.paidOn === start && imported.receiptNumber && /before the lease was imported/.test(imported.notes), imported);
const shop = db.units.find((u) => u.label === 'A-NEW');
t('the new shop is on Block A’s first floor', shop && db.floors.find((f) => f.id === shop.floorId)?.name === 'First floor' && shop.type === 'shop');
const again = planImport(prop.id, rows, { today });
t('importing the same file again flags the leases already made', again.rows.find((r) => r.line === 3).duplicate?.kind === 'lease' && again.rows.find((r) => r.line === 3).skip && again.rows.find((r) => r.line === 4).unit.action === 'existing', again.rows.find((r) => r.line === 3));

let refused = '';
try { await repo.createLease(org, { tenantId: existingTenant.id, unitId: db.units.find((u) => u.label === 'D-1').id, startDate: start, endDate: end, rent: 500, paidUpTo: end }); } catch (e) { refused = e.message; }
t('“paid up to” the end of the lease is refused on the lease form', /whole lease/.test(refused), refused);

// ---- 4b. Paid in full, part paid, and amounts that don't fit (import)
const pRows = [
  H,
  row({ unit: 'P-1', category: 'Room', rent: '6000', rentPer: 'Academic year', tenant: 'Kwesi Paid', phone: '0244100001', start, end, paidUpTo: end }), // 2: the whole year paid
  row({ unit: 'P-2', category: 'Room', rent: '1000', tenant: 'Efua Part', phone: '0244100002', start, end, amountPaid: '2,500', paidOn: addDays(start, 3) }), // 3: 2½ months
  row({ unit: 'P-3', category: 'Room', rent: '1000', tenant: 'Too Much', phone: '0244100003', start, end, amountPaid: '50000' }), // 4: more than the lease
  row({ unit: 'P-4', category: 'Room', rent: '1000', tenant: 'Future Pay', phone: '0244100004', start, end, amountPaid: '1000', paidOn: addDays(today, 5) }), // 5: paid in the future
];
const pp = planImport(prop.id, pRows, { today });
const pa = (line) => pp.rows.find((r) => r.line === line);
t('paid up to the lease’s last day: paid in full, nothing owed', !pa(2).problems.length && pa(2).lease.paid.whole && pa(2).lease.dueNow.count === 0 && pa(2).lease.payment.amount === 6000, pa(2));
t('an amount paid: 2 charges paid, the third part paid, on the day given', !pa(3).problems.length && pa(3).lease.paid.count === 2 && pa(3).lease.paid.part && pa(3).lease.payment.paidOn === addDays(start, 3) && pa(3).lease.dueNow.amount === 6000 - 2500, pa(3).lease);
t('more than the whole lease is refused, with “paid in full” offered', pa(4).problems.some((p) => /more than the lease/.test(p)) && pa(4).problemFixes.flat().some((f) => f?.label === 'Paid in full'), pa(4).problems);
t('a payment date in the future is refused', pa(5).problems.some((p) => /in the future/.test(p)), pa(5).problems);
t('the counts include what is paid', pp.counts.paid === 6000 + 2500 && pp.counts.paidLeases === 2, pp.counts);
for (const r of pp.rows.filter((x) => !x.problems.length && !x.skip)) {
  const u = await repo.createUnit(prop.id, { label: r.unit.label, type: r.unit.type, rent: r.unit.rent, rentFrequency: r.unit.rentFrequency, status: 'vacant' });
  const tn = await repo.createTenant(org, withId(r.tenant.input));
  const l = await repo.createLease(org, { tenantId: tn.id, unitId: u.id, ...r.lease.input });
  await repo.recordImportedPayment(org, l.id, r.lease.payment);
}
const yearLease = db.leases.find((l) => l.unitId === db.units.find((u) => u.label === 'P-1').id);
const yearCharges = db.charges.filter((c) => c.leaseId === yearLease.id && !c.cancelledAt);
t('the academic year paid upfront is not overdue: its charge is Paid', yearCharges.length >= 1 && yearCharges.every((c) => chargeState(c).outstandingMinor === 0), yearCharges.map((c) => chargeState(c)));
const partLease = db.leases.find((l) => l.unitId === db.units.find((u) => u.label === 'P-2').id);
const partStates = db.charges.filter((c) => c.leaseId === partLease.id && !c.cancelledAt).sort((a, b) => a.dueDate.localeCompare(b.dueDate)).map((c) => chargeState(c).outstandingMinor);
t('…and the part payment leaves the third month half owed', partStates[0] === 0 && partStates[1] === 0 && partStates[2] === 50000 && partStates[3] === 100000, partStates);


// ---- 4c. The “Payment status” column
const { parsePayStatus, PAY_STATUSES, applyImportFix } = await import(P + '/js/services/importService.js');
t('payment status is read from everyday words, and “Paid” alone is not guessed', parsePayStatus('Fully paid') === 'full' && parsePayStatus('part-payment') === 'part' && parsePayStatus('Unpaid') === 'none' && parsePayStatus('') === '' && parsePayStatus('Paid') === null);
const s = (n, o) => row({ unit: `S-${n}`, category: 'Room', rent: '1000', tenant: `Status ${n}`, phone: `02442000${n}`, start, end, ...o });
const sRows = [H,
  s(10, { payStatus: 'Paid in full' }), // 2
  s(11, { payStatus: 'Part paid', amountPaid: '2,500' }), // 3
  s(12, { payStatus: 'Not paid' }), // 4
  s(13, { payStatus: 'Part paid' }), // 5: no amount
  s(14, { payStatus: 'Paid in full', amountPaid: '2500' }), // 6: they disagree
  s(15, { payStatus: 'Not paid', amountPaid: '2500' }), // 7: they disagree
  s(16, { payStatus: 'Paid', amountPaid: '2500' }), // 8: unclear
  s(17, { payStatus: 'Paid in full', amountPaid: '12000' }), // 9: they agree
  s(18, { payStatus: 'Part paid', paidUpTo: paid }), // 10: by date
  s(19, { payStatus: 'Paid in full', start: '', end: '' }), // 11: no lease
];
const sp = planImport(prop.id, sRows, { today });
const sa = (line, p = sp) => p.rows.find((r) => r.line === line);
t('Paid in full needs no amount: the whole lease is paid', !sa(2).problems.length && sa(2).lease.paid.whole && sa(2).lease.payment.amount === 12000 && sa(2).lease.dueNow.count === 0, sa(2));
t('Part paid with an amount: exactly that amount', !sa(3).problems.length && sa(3).lease.payment.amount === 2500 && sa(3).lease.paid.part && !sa(3).lease.paid.whole, sa(3));
t('Not paid: no payment, rent due shows as owed', !sa(4).problems.length && !sa(4).lease.payment && sa(4).lease.dueNow.count === 6, sa(4));
t('Part paid without an amount asks for it', sa(5).problems.length === 1 && /no amount/.test(sa(5).problems[0]) && !sa(5).lease, sa(5));
t('a status that disagrees with the amount is stopped', [6, 7].every((l) => sa(l).problems.length === 1 && /Which is right/.test(sa(l).problems[0]) && !sa(l).lease), [sa(6).problems, sa(7).problems]);
t('“Paid” alone is stopped', sa(8).problems.length === 1 && /isn’t clear/.test(sa(8).problems[0]), sa(8).problems);
t('Paid in full with the whole amount, and Part paid with a date, both work', sa(9).lease?.paid.whole && sa(10).lease?.payment.amount === 4000, [sa(9), sa(10)]);
t('a payment without lease dates is mentioned, not lost silently', !sa(11).problems.length && sa(11).notes.some((n) => /payment is left out/.test(n)), sa(11));
t('no payment fix is ever applied by itself, over-payments and future dates included', [sa(5), sa(6), sa(7), sa(8), pa(4), pa(5)].every((r) => r.problemFixes.flat().length && r.problemFixes.flat().every((f) => f.fallback)), [pa(4).problemFixes, pa(5).problemFixes]);
const fixTo = (line, label, sheet = sRows, p = sp) => sa(line, planImport(prop.id, applyImportFix(sheet, line, sa(line, p).problemFixes.flat().find((f) => f.label.startsWith(label)).set), { today }));
t('choosing a fix settles it', fixTo(6, 'Paid in full').lease?.paid.whole && fixTo(6, 'Part paid').lease?.payment.amount === 2500 && fixTo(7, 'Part paid').lease?.payment.amount === 2500 && !fixTo(7, 'Nothing').lease?.payment && fixTo(8, 'Part paid').lease?.payment.amount === 2500 && fixTo(5, 'Paid in full').lease?.paid.whole && fixTo(4, 'Paid in full', pRows, pp).lease?.paid.whole);
const statusCol = IMPORT_COLUMNS.findIndex(([k]) => k === 'payStatus');
const oldRows = [H, s(20, { paidUpTo: end }), s(21, { amountPaid: '2,500' })].map((r) => r.filter((_v, i) => i !== statusCol));
const old = planImport(prop.id, oldRows, { today });
t('sheets filled in before this column existed still work', sa(2, old).lease?.paid.whole && sa(3, old).lease?.payment.amount === 2500, old.rows);
const help = template[1].rows;
const headAt = help.findIndex((r) => r[2] === 'Unit or room');
const ex = planImport(prop.id, help.slice(headAt), { today });
t('the template’s three examples read as paid in full, part paid and not paid', ex.rows.length === 3 && ex.counts.problems === 0 && ex.rows[0].lease?.paid.whole && ex.rows[1].lease?.payment?.amount === 4500 && !ex.rows[2].lease?.payment, ex.rows);
t('the template has a drop-down on Payment status', template[0].choices?.[0].column === statusCol && JSON.stringify(template[0].choices[0].options) === JSON.stringify(Object.values(PAY_STATUSES)) && new TextDecoder().decode(writeXlsx(template)).includes('<formula1>"Paid in full,Part paid,Not paid"</formula1>'));

// ---- 5. Duplicates and new floors
const { parseFloor } = await import(P + '/js/services/importService.js');
t('floors are read from everyday words', parseFloor('Ground')?.level === 0 && parseFloor('G')?.level === 0 && parseFloor('2')?.level === 2 && parseFloor('Third floor')?.level === 3 && parseFloor('Basement')?.level === -1 && parseFloor('Level 4')?.level === 4 && parseFloor('upstairs') === null);
const dupRows = [
  H,
  row({ building: 'Block A', floor: '5', unit: 'A-501', category: 'Shop', rent: '700' }), // 2: a floor Block A doesn't have
  row({ building: 'Block A', floor: 'Fifth floor', unit: 'A-502', category: 'Shop', rent: '700' }), // 3: the same new floor
  row({ unit: 'N-1', category: 'Room', rent: '400' }), // 4
  row({ unit: 'N-1', category: 'Room', rent: '400' }), // 5: exact copy of 4
  row({ unit: 'N-1', category: 'Room', rent: '450', tenant: 'Efua', phone: '0245550001' }), // 6: the same unit again, with a tenant
  row({ unit: 'N-7', tenant: 'Esi Look', phone: '0245550009', email: 'yaw@example.com' }), // 7: email of a tenant in FIE
];
db.tenants.find((x) => x.id === existingTenant.id).email = 'yaw@example.com';
const dp = planImport(prop.id, dupRows, { today });
const d = (line) => dp.rows.find((r) => r.line === line);
t('a floor the building doesn’t have is created, once', d(2).unit.newFloor?.level === 5 && d(3).unit.newFloor?.level === 5 && dp.counts.newFloors === 1 && !d(2).problems.length, { r2: d(2), counts: dp.counts });
t('an exact copy of a row is flagged and skipped', d(5).duplicate?.kind === 'copy' && d(5).skip);
t('the same new unit on two rows is flagged: skip, same unit or a different one', d(6).duplicate?.kind === 'unit' && d(6).skip && ['skip', 'share', 'rename'].every((id) => d(6).duplicate.options.some((o) => o.id === id)), d(6).duplicate);
const shared = planImport(prop.id, dupRows, { today, choices: { 6: 'share' } }).rows.find((r) => r.line === 6);
t('“same unit” puts the tenant on the unit the first row adds', !shared.skip && shared.unit.action === 'same' && shared.unit.line === 4 && shared.tenant?.action === 'new', shared);
const renamed = planImport(prop.id, dupRows, { today, choices: { 6: 'rename' } }).rows.find((r) => r.line === 6);
t('“different unit” adds it under a free name', !renamed.skip && renamed.unit.action === 'new' && renamed.unit.label === 'N-1-2', renamed.unit);
t('an email that belongs to a tenant in FIE is flagged, using that tenant by default', d(7).duplicate?.kind === 'tenant' && d(7).tenant?.id === existingTenant.id && d(7).duplicate.options.some((o) => o.id === 'new'), d(7));

// ---- 6. A new property from a workbook
const { readWorkbook } = await import(P + '/js/utils/xlsx.js');
const { newPropertyTemplate, readNewProperty, checkNewProperty } = await import(P + '/js/services/importService.js');
const book = newPropertyTemplate();
t('the new-property template has a Property sheet, a units sheet and help', book.map((s) => s.name).join('|') === 'Property|Units and tenants|How to fill it in');
const answers = { 'Property name': 'Kasoa Courts', Type: 'apartment complex', 'Street address': '4 Kasoa Road', Area: 'Kasoa', 'City or town': 'Kasoa', Region: 'central', Owner: 'Kasoa Courts Ltd' };
book[0].rows.forEach((r) => { if (answers[r[0]]) r[1] = answers[r[0]]; });
book[1].rows.push(
  row({ building: 'Block A', floor: 'Ground', unit: 'KA-01', category: 'Apartment', rent: '1200', tenant: 'Efia Owusu', phone: '0245557001', start, end }),
  row({ building: 'Block A', floor: '1', unit: 'KA-11', category: 'Apartment', rent: '1200' }),
  row({ building: 'Block B', unit: 'KB-01', category: 'Apartment', rent: '1100' }),
);
const sheetsBack = await readWorkbook(writeXlsx(book), 'kasoa.xlsx');
t('every sheet of a workbook is read, with its name', sheetsBack.length === 3 && sheetsBack[0].name === 'Property' && sheetsBack[1].rows.length === 4, sheetsBack.map((s) => [s.name, s.rows.length]));
const np = readNewProperty(sheetsBack, 'kasoa.xlsx');
t('the details are read, with the type and region matched to FIE’s', np.found && np.details.name === 'Kasoa Courts' && np.details.type === 'apartments' && np.details.region === 'Central' && np.rows.length === 4, np.details);
let refusedDetails = '';
try { checkNewProperty(org, { ...np.details, owner: '' }); } catch (e) { refusedDetails = e.field; }
t('missing details are refused on their field (owner)', refusedDetails === 'owner', refusedDetails);
const clean = checkNewProperty(org, np.details);
const draft = { id: null, organisationId: org, name: clean.name, type: clean.type };
const npPlan = planImport(draft, np.rows, { today });
t('the rows are planned before the property exists: 2 buildings, 3 floors, 3 units', npPlan.counts.ready === 3 && npPlan.counts.newBuildings === 2 && npPlan.counts.newFloors === 3 && npPlan.counts.newUnits === 3, npPlan.counts);
const csvOnly = readNewProperty(await readWorkbook(new TextEncoder().encode('Unit,Tenant,Phone\nX-1,,\n').buffer, 'Oak Villas.csv'), 'Oak Villas.csv');
t('a file without a Property sheet takes the name from the file name', !csvOnly.found && csvOnly.details.name === 'Oak Villas' && csvOnly.rows.length === 2, csvOnly);
const created = await repo.createProperty(org, { ...np.details, ...checkNewProperty(org, np.details), setup: { layout: 'empty' } });
t('the property is created from the details', db.properties.some((p) => p.id === created.id && p.name === 'Kasoa Courts' && p.type === 'apartments'));

// ---- 7. Tenant gender
const { parseGender } = await import(P + '/js/services/importService.js');
t('gender is read from F / Male / girl / boy; empty is fine; anything else is a problem', parseGender('F') === 'female' && parseGender('Male') === 'male' && parseGender('girl') === 'female' && parseGender('') === '' && parseGender('x') === null);


// ---- 8. Hostels: rows of one room become its beds
const hostelP = await repo.createProperty(org, { type: 'hostel', name: 'Bed Import Hostel', address: '2 Campus Road', area: 'Ayeduase', city: 'Kumasi', region: 'Ashanti', owner: 'Owner', manager: ceo.name, ownershipType: 'company', setup: { layout: 'empty' } });
const hrows = [
  H,
  row({ unit: 'H-201', category: 'Room', rent: '2400', tenant: 'Ama One', phone: '0246660001', start, end }),
  row({ unit: 'H-201', category: 'Room', rent: '2400', tenant: 'Ama Two', phone: '0246660002', start, end }),
  row({ unit: 'H-201', category: 'Room', rent: '2400', tenant: 'Ama Three', phone: '0246660003', start, end }),
  row({ unit: 'H-201', category: 'Room', rent: '2400', tenant: 'Ama Four', phone: '0246660004', start, end }),
  row({ unit: 'H-301-A', category: 'Room', rent: '2000', tenant: 'Kofi A', phone: '0246660005' }),
  row({ unit: 'H-301-B', category: 'Room', rent: '2000', tenant: 'Kofi B', phone: '0246660006' }),
  row({ unit: 'H-401', category: 'Room', rent: '1800', beds: '4', tenant: 'Esi Solo', phone: '0246660007' }),
  row({ unit: 'H-501', category: 'Room', rent: '3000' }),
];
const hp = planImport(hostelP.id, hrows, { today });
const h = (line) => hp.rows.find((r) => r.line === line);
t('four rows of one room: one new room with 4 beds, a tenant in each', h(2).unit.action === 'new' && h(2).unit.bedSpaces === 4 && h(2).unit.label === 'H-201-A' && ['B', 'C', 'D'].every((b, i) => h(3 + i).unit.action === 'bed' && h(3 + i).unit.label === `H-201-${b}`) && hp.rows.every((r) => !r.duplicate), hp.rows.slice(0, 4).map((r) => [r.unit?.action, r.unit?.label, r.duplicate?.kind]));
t('bed names group into their room', h(6).unit.bedSpaces === 2 && h(6).unit.room === 'H-301' && h(7).unit.action === 'bed' && h(7).unit.label === 'H-301-B');
t('“Beds in room” adds spare beds', h(8).unit.bedSpaces === 4 && h(8).notes.some((n) => /3 stay empty/.test(n)), h(8));
t('a single room stays a single unit', h(9).unit.action === 'new' && !h(9).unit.bedSpaces);
t('the counts say rooms and beds', hp.counts.newRooms === 3 && hp.counts.newBeds === 10, hp.counts);
// Save the way the dialog does.
const madeRooms = new Map(); const madeT = new Map();
for (const r of hp.rows.filter((x) => !x.problems.length && !x.skip)) {
  let unitId = r.unit.action === 'bed' ? madeRooms.get(r.unit.room.toLowerCase())?.[r.unit.bed] : r.unit.id;
  if (r.unit.action === 'new') {
    const u = await repo.createUnit(hostelP.id, { label: r.unit.bedSpaces ? r.unit.room : r.unit.label, type: r.unit.type, rent: r.unit.rent, rentFrequency: r.unit.rentFrequency, status: 'vacant', bedSpaces: r.unit.bedSpaces || '' });
    unitId = u.id;
    if (r.unit.bedSpaces) { const beds = Object.fromEntries(u.bedIds.map((b) => [b.bed, b.id])); madeRooms.set(r.unit.room.toLowerCase(), beds); unitId = beds[r.unit.bed]; }
  }
  let tenantId = madeT.get(r.tenant?.phone);
  if (r.tenant && !tenantId) { tenantId = (await repo.createTenant(org, withId(r.tenant.input))).id; madeT.set(r.tenant.phone, tenantId); }
  if (r.lease) await repo.createLease(org, { tenantId, unitId, ...r.lease.input });
}
const h201 = db.units.filter((u) => u.propertyId === hostelP.id && u.room === 'H-201' && !u.archivedAt);
t('saved: room H-201 has 4 beds, each with its own lease', h201.length === 4 && h201.every((u) => db.leases.some((l) => l.unitId === u.id)), h201.map((u) => u.label));
// A room already in FIE: the next tenant goes in a free bed, and a full room is refused.
const more = planImport(hostelP.id, [H, row({ unit: 'H-401', tenant: 'Esi Two', phone: '0246660008' }), row({ unit: 'H-201', tenant: 'Too Many', phone: '0246660009', start, end })], { today });
t('a room in FIE: the tenant goes in its next free bed', more.rows[0].unit.action === 'existing' && /^H-401-[A-D]$/.test(more.rows[0].unit.label), more.rows[0]);
t('a full room is reported', /no free bed/.test(more.rows[1].problems.join()), more.rows[1].problems);

// ---- 9. Variants detected from the file
const varP = await repo.createProperty(org, { type: 'hostel', name: 'Variant Import Hostel', address: '4 Campus Road', area: 'Ayeduase', city: 'Kumasi', region: 'Ashanti', owner: 'Owner', manager: ceo.name, ownershipType: 'company', setup: { layout: 'empty' } });
const vrows = [H,
  row({ unit: 'V-01', category: 'Room', rent: '500', beds: '4' }),
  row({ unit: 'V-02', category: 'Room', rent: '500', beds: '4' }),
  row({ unit: 'V-03', category: 'Room', rent: '800' }),
  row({ unit: 'V-04', category: 'Room', rent: '800' }),
  row({ unit: 'V-05', category: 'Room', rent: '900' }),
];
const vp = planImport(varP.id, vrows, { today });
const vnames = vp.variants.map((v) => `${v.name}=${v.units}`).sort();
t('new units are grouped into variants by category, beds and rent', vp.variants.length === 3 && vp.counts.newVariants === 3 && vp.variants.every((v) => !v.id), vnames);
t('…named plainly, with the rent added where two kinds share a name', vnames.includes('Room (4 beds)=2') && vnames.some((n) => /^Room · .*800.*=2$/.test(n)) && vnames.some((n) => /^Room · .*900.*=1$/.test(n)), vnames);
// Save the way the dialog does: variants, then units with their variant.
const vIds = new Map();
for (const r of vp.rows.filter((x) => !x.problems.length && !x.skip && x.unit.action === 'new')) {
  const v = vp.variants.find((x) => x.key === r.unit.variantKey);
  if (!vIds.has(v.key)) vIds.set(v.key, (await repo.createVariant(varP.id, { name: v.name, unitType: v.unitType, bedSpaces: v.bedSpaces || '', rent: v.rent ?? '', rentFrequency: v.rentFrequency, count: 0 })).id);
  await repo.createUnit(varP.id, { label: r.unit.bedSpaces ? r.unit.room : r.unit.label, type: r.unit.type, rent: r.unit.rent, rentFrequency: r.unit.rentFrequency, status: 'vacant', bedSpaces: r.unit.bedSpaces || '', variantId: vIds.get(v.key) });
}
const v01 = db.units.filter((u) => u.propertyId === varP.id && u.room === 'V-01');
t('saved: rooms and their beds belong to their variant', v01.length === 4 && v01.every((u) => u.variantId === vIds.get(vp.variants.find((v) => v.bedSpaces === 4).key)), v01.map((u) => u.variantId));
const vp2 = planImport(varP.id, [H, row({ unit: 'V-06', category: 'Room', rent: '800' }), row({ unit: 'V-07', category: 'Room', rent: '650' })], { today });
t('a later import uses a variant the property already has, and adds only the new kind', vp2.variants.length === 2 && vp2.variants.filter((v) => v.id).length === 1 && vp2.counts.newVariants === 1, vp2.variants);
// Editing a variant carries across every unit of it, let or vacant; leases keep their rent.
const roomVar = vIds.get(vp.variants.find((v) => v.bedSpaces === 4).key);
const vTenant = await repo.createTenant(org, withId({ name: 'Efua Variant', phone: '0244000777' }));
const vLease = await repo.createLease(org, { tenantId: vTenant.id, unitId: v01[0].id, startDate: start, endDate: end, rent: 700, paidUpTo: start });
const vBefore = db.variants.find((v) => v.id === roomVar);
const vSaved = await repo.updateVariant(roomVar, { ...vBefore, rent: 1111, bathrooms: 2, furnishing: 'furnished' });
const vAll = db.units.filter((u) => u.variantId === roomVar && !u.archivedAt);
t('editing a variant updates all its units across the property, let ones too', vSaved.unitsUpdated === vAll.length && vAll.length >= 4 && vAll.every((u) => u.rent === 1111 && u.bathrooms === 2 && u.furnishing === 'furnished'), vAll.map((u) => [u.label, u.rent, u.bathrooms, u.furnishing]));
t('…but a lease keeps the rent it was signed at', db.leases.find((l) => l.id === vLease.id).rent === 700, db.leases.find((l) => l.id === vLease.id).rent);
const vOnly = await repo.updateVariant(roomVar, { ...db.variants.find((v) => v.id === roomVar), rent: 1200 }, { applyTo: 'none' });
t('…and it can change just the variant', vOnly.unitsUpdated === 0 && vAll.every((u) => u.rent === 1111), vOnly.unitsUpdated);

// ---- 10. Problems come with fixes FIE can make itself

let messy = [H,
  row({ unit: 'M-01', category: 'Romm', rent: '1200 per month', rentPer: 'Mothly', tenant: 'Kwesi Messy', phone: '24 412 3466', start: '1st of September, 2026', end: '' }),
  row({ unit: 'M-02', category: 'Room', rent: '900', tenant: 'Ama Messy', phone: '0244123467', start: '01/09/2026', end: '31/08/2027', deposit: 'GHS 500 only', gender: 'F?' }),
  row({ unit: 'M-03', category: 'Room', rent: '900', start: '01/09/2026', end: '31/08/2027' }),
];
let mp = planImport(varP.id, messy, { today });
const fixesOf = (line) => mp.rows.find((r) => r.line === line).problemFixes.flat().map((f) => f.label);
t('a messy row lists its problems, each with a fix', mp.rows[0].problems.length >= 5 && mp.rows[0].problemFixes.every((list) => list.length), mp.rows[0].problems);
t('…the fixes say what they do', fixesOf(2).includes('Use “Room”') && fixesOf(2).includes('Use “Monthly”') && fixesOf(2).includes('Use “0244123466”') && fixesOf(2).includes('Use “1200”') && fixesOf(2).includes('Use “01/09/2026”'), fixesOf(2));
t('a lease without a tenant offers to import the unit without it', fixesOf(4).includes('Import without the lease'), fixesOf(4));
for (let round = 0; round < 3; round += 1) {
  for (const r of mp.rows) for (const list of r.problemFixes || []) { const f = list?.find((x) => !x.fallback); if (f) messy = applyImportFix(messy, r.line, f.set); }
  mp = planImport(varP.id, messy, { today });
}
t('applying the suggested fixes leaves only the row that needs a person', mp.counts.problems === 1 && mp.rows.find((r) => r.problems.length).line === 4 && mp.rows[0].problemFixes === undefined, mp.rows.map((r) => r.problems));
t('…with the values fixed in the sheet', mp.rows[0].unit.type === 'room' && mp.rows[0].unit.rent === 1200 && mp.rows[0].lease && mp.rows[1].lease.input.deposit === 500, mp.rows[0]);
const left = applyImportFix(messy, 3, null);
t('a row can be left out', planImport(varP.id, left, { today }).rows.every((r) => r.line !== 3));
const odd = planImport(varP.id, [H,
  row({ unit: 'N-01', category: 'Room', rent: '900', tenant: 'Kofi Odd', phone: '0244123470', email: 'Kofi@Gmail .com', idNumber: 'GHA 123456789 0', start: '31/08/2027', end: '01/09/2026' }),
  row({ unit: 'N-02', category: 'Room', rent: '900', tenant: 'Yaw Odd', phone: '0244123471', start: '01/09/2026', end: '31/08/2027', leaseRent: '' }),
], { today });
const oddFix = odd.rows[0].problemFixes.flat().map((f) => f.label);
t('more fixes: a badly typed email, swapped lease dates', oddFix.includes('Use “kofi@gmail.com”') && oddFix.some((l) => /^Swap the dates/.test(l)), [odd.rows[0].problems, oddFix]);
const card = planImport(varP.id, [H, row({ unit: 'N-03', category: 'Room', rent: '900', tenant: 'Esi Card', phone: '0244123472', idType: '', idNumber: 'GHA 123456789 0' })], { today });
t('…and a Ghana Card typed with spaces', card.rows[0].problemFixes.flat().some((f) => f.label === 'Use “GHA-123456789-0”'), card.rows[0].problemFixes);
t('every problem has at least one way round it', odd.rows.every((r) => r.problems.every((_p, i) => r.problemFixes[i].length)), odd.rows.map((r) => r.problemFixes));
// ---- 11. Any kind of ID, not just the Ghana Card
const { parseIdType } = await import(P + '/js/services/importService.js');
t('ID types read any common way', parseIdType('Voters ID') === 'voter_id' && parseIdType('passport') === 'passport' && parseIdType('NHIS') === 'nhis' && parseIdType("Driver's license") === 'drivers_licence' && parseIdType('') === '' && parseIdType('library card') === null);
const ids = planImport(varP.id, [H,
  row({ unit: 'P-01', category: 'Room', rent: '900', tenant: 'Pass Port', phone: '0244123480', idType: 'Passport', idNumber: 'G1234567' }),
  row({ unit: 'P-02', category: 'Room', rent: '900', tenant: 'Card Only', phone: '0244123481', idType: '', idNumber: 'GHA-123456789-1' }),
  row({ unit: 'P-03', category: 'Room', rent: '900', tenant: 'Odd Id', phone: '0244123482', idType: 'Pasport', idNumber: 'X1' }),
], { today });
t('a passport is recorded as a passport', ids.rows[0].tenant?.input.idType === 'passport' && ids.rows[0].tenant.input.idNumber === 'G1234567', ids.rows[0]);
t('a GHA- number with no type is a Ghana Card', ids.rows[1].tenant?.input.idType === 'ghana_card', ids.rows[1]);
t('a misspelt ID type is fixed to the closest', ids.rows[2].problemFixes?.flat().some((f) => f.label === 'Use “Passport”'), ids.rows[2]);
// ---- 12. A new tenant needs contact and ID details
const bare = planImport(varP.id, [H, IMPORT_COLUMNS.map(([key]) => ({ unit: 'Q-09', category: 'Room', rent: '900', tenant: 'No Details', phone: '0244123490' })[key] ?? '')], { today });
t('a new tenant without email, address or ID is a problem, with a way round it', bare.rows[0].problems.length === 1 && /email/.test(bare.rows[0].problems[0]) && bare.rows[0].problemFixes[0].some((f) => f.label === 'Import the unit without the tenant'), bare.rows[0]);
// ---- 13. Deposit from the property's percentage
const { depositFromPercent, leaseMonths } = await import(P + '/js/data/catalog.js');
t('deposit: 10% of a year at 1,000 a month is 1,200', depositFromPercent({ percent: 10, rent: 1000, rentFrequency: 'monthly', months: 12 }) === 1200 && depositFromPercent({ percent: 10, rent: 6000, rentFrequency: 'academic', months: 12 }) === 600 && depositFromPercent({ percent: null, rent: 1000, months: 12 }) === null);
t('lease months from its dates', leaseMonths('2026-09-01', '2027-08-31') === 12 && leaseMonths('2026-09-01', '2026-11-30') === 3);
await repo.updateProperty(varP.id, { ...(await repo.getProperty(varP.id)), depositPercent: 10 });
const depPlan = planImport(varP.id, [H, row({ unit: 'D-01', category: 'Room', rent: '1000', rentPer: 'Monthly', tenant: 'Dee Posit', phone: '0244123495', start: '01/09/2026', end: '31/08/2027' }), row({ unit: 'D-02', category: 'Room', rent: '1000', rentPer: 'Monthly', tenant: 'Own Deposit', phone: '0244123496', start: '01/09/2026', end: '31/08/2027', deposit: '500' })], { today });
t('an empty deposit takes the property’s percentage; one in the sheet is kept', depPlan.rows[0].lease?.input.deposit === 1200 && depPlan.rows[0].notes.some((n) => /10% of the lease/.test(n)) && depPlan.rows[1].lease?.input.deposit === 500, [depPlan.rows[0].lease, depPlan.rows[0].problems]);

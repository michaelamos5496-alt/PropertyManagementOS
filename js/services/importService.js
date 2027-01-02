/**
 * Importing a property's units, tenants and leases from a spreadsheet.
 *
 * importTemplate(propertyId) builds the Excel template (one row per existing
 * unit, so a landlord can just fill in who lives where). planImport reads
 * the rows of a filled-in sheet and checks every one against the same rules
 * the forms use, without saving anything: what each row will create, what it
 * matches, how much rent will already be due, and any problems. The import
 * dialog (js/components/importDialog.js) shows the plan and then saves the
 * ready rows through the repository, so permissions and the audit log apply
 * as they do for the forms.
 */

import { db, byId, isLive } from './demoDatabase.js';
import { liveBuildingsOf, liveFloorsOf, liveUnitsOf, liveVariantsOf, ofOrgAll, placementOf } from './relations.js';
import { checkTenantInput, checkLeaseTerms, TENANCY_RULES } from './tenancyService.js';
import { pricesLocked, checkPropertyInput, BED_LETTERS } from './portfolioService.js';
import { rentPeriods } from './rentSchedule.js';
import { can } from './access.js';
import { genderFromName } from '../data/firstNames.js';
import { UNIT_TYPES, RENT_FREQUENCIES, PROPERTY_TYPES, REGIONS, TENANT_ID_TYPES, depositFromPercent, leaseMonths } from '../data/catalog.js';
import { ymd, addDays, isDay, daysBetweenDays } from '../utils/dates.js';
import { sumMinor, fromMinor, toMinor } from '../utils/money.js';

/** What the “Payment status” column can say, as written in the template's drop-down. */
export const PAY_STATUSES = { full: 'Paid in full', part: 'Part paid', none: 'Not paid' };

/** The template's columns: [key, header, what to put, other headings people use]. */
export const IMPORT_COLUMNS = [
  ['building', 'Building', 'Optional. The name of a building already set up in FIE.', ['block']],
  ['floor', 'Floor', 'Optional, with a building. The floor’s name (Ground floor) or number (0, 1, 2).', ['level', 'floor name']],
  ['unit', 'Unit or room', 'Required. The unit’s name or number. For a bed, the bed’s name, like H-101-A.', ['unit', 'room', 'unit name', 'unit number', 'room number', 'room no', 'unit no', 'flat', 'house number', 'bed', 'unit room']],
  ['category', 'Category', `For new units. One of: ${Object.values(UNIT_TYPES).map((t) => t.label).join(', ')}.`, ['type', 'unit type', 'room type']],
  ['rent', 'Unit rent', 'For new units: the asking rent. Leave empty to use the lease rent.', ['rent', 'asking rent', 'price', 'rent amount']],
  ['rentPer', 'Rent per', `How often rent is paid: ${Object.values(RENT_FREQUENCIES).map((f) => f.label).join(', ')}. Empty means Monthly.`, ['frequency', 'rent frequency', 'payment frequency', 'per', 'billing']],
  ['tenant', 'Tenant name', 'The tenant’s full name, or a company’s name.', ['tenant', 'name', 'full name', 'occupant', 'tenant full name']],
  ['phone', 'Tenant phone', 'Needed with a tenant: 024 412 3456 or +233 24 412 3456. A tenant already in FIE is matched by phone.', ['phone', 'phone number', 'mobile', 'mobile number', 'contact', 'telephone', 'tel']],
  ['email', 'Tenant email', 'Required with a new tenant.', ['email', 'e-mail', 'email address']],
  ['address', 'Tenant address', 'Required with a new tenant: their postal or current address.', ['address', 'postal address', 'current address', 'residential address', 'home address', 'tenant address']],
  ['idType', 'ID type', `Required with a new tenant. One of: ${Object.values(TENANT_ID_TYPES).join(', ')}. Empty with a GHA- number means Ghana Card.`, ['id type', 'identification type', 'type of id', 'id kind', 'document type']],
  ['idNumber', 'ID number', 'Required with a new tenant. A Ghana Card looks like GHA-123456789-0.', ['id number', 'id no', 'ghana card', 'ghana card number', 'national id', 'card number', 'identification number', 'passport number']],
  ['start', 'Lease start', 'The day the lease started, like 01/09/2026. Needed for a lease.', ['start', 'start date', 'from', 'move in', 'move in date', 'lease start date']],
  ['end', 'Lease end', 'The day the lease ends.', ['end', 'end date', 'to', 'until', 'expiry', 'expiry date', 'lease end date']],
  ['leaseRent', 'Lease rent', 'The rent the tenant pays each period. Empty means the unit rent.', ['tenant rent', 'agreed rent', 'rent paid', 'lease amount']],
  ['deposit', 'Deposit', 'Optional. The deposit agreed in the lease. Empty: the property’s deposit percentage, if it has one.', ['security deposit', 'deposit amount']],
  ['payStatus', 'Payment status', `The rent paid on this lease so far. ${PAY_STATUSES.full}: the whole lease, no amount needed. ${PAY_STATUSES.part}: also fill in “Amount paid” (or “Rent paid up to”). ${PAY_STATUSES.none}: nothing yet. Empty: FIE goes by the next two columns.`, ['payment state', 'rent status', 'paid status', 'rent payment status']],
  ['paidUpTo', 'Rent paid up to', 'Optional. The last day the tenant has already paid for, even the lease’s last day if it is paid in full. Rent charges up to that day come in as Paid; empty means nothing is paid yet.', ['paid up to', 'paid until', 'paid to', 'rent paid until']],
  ['amountPaid', 'Amount paid', 'Optional, instead of “Rent paid up to”: the rent the tenant has paid so far in total. FIE marks charges Paid from the oldest; what is left over makes the next one Part paid.', ['paid', 'amount paid', 'total paid', 'paid so far', 'rent paid so far', 'paid amount']],
  ['paidOn', 'Paid on', 'Optional, with a payment: the day the money was received, like 01/09/2026. Empty means the lease start (or today, for a lease that hasn’t started).', ['paid on', 'payment date', 'date paid', 'paid date', 'date of payment']],
  ['beds', 'Beds in room', 'Hostels, for a new room: how many beds it has (spare beds stay empty). Rows with the same room name are its beds, one tenant each.', ['beds', 'bed spaces', 'beds in room', 'no of beds', 'number of beds']],
  ['gender', 'Tenant gender', 'Optional: Female or Male. In a hostel, a room’s girls / boys / mixed follows its tenants.', ['gender', 'sex']],
];

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
/** A template row from { column key: value }. */
const byKeys = (o) => IMPORT_COLUMNS.map(([key]) => o[key] ?? '');

/** Which column holds what: { key: index }. Matches the template's headings and common alternatives. */
function headerMap(row) {
  const map = {};
  row.forEach((cell, i) => {
    const n = norm(cell);
    if (!n) return;
    const col = IMPORT_COLUMNS.find(([key, header, _h, aliases]) => !(key in map) && (norm(header) === n || aliases.some((a) => norm(a) === n)));
    if (col) map[col[0]] = i;
  });
  return map;
}

/* ---- Reading cell values ------------------------------------------------ */

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
const pad = (n) => String(n).padStart(2, '0');
const fullYear = (y) => (y < 100 ? 2000 + y : y);
const dayOf = (y, m, d) => { const v = `${fullYear(y)}-${pad(m)}-${pad(d)}`; return isDay(v) ? v : null; };

/** A date written any common way (day first, as in Ghana), or Excel's day number. null if not a date. */
export function parseDate(value) {
  const v = String(value || '').trim();
  if (!v) return '';
  if (/^\d+(\.\d+)?$/.test(v)) {
    const n = Math.floor(Number(v));
    if (n > 20000 && n < 80000) return ymd(new Date(Date.UTC(1899, 11, 30) + n * 86400000).toISOString().slice(0, 10));
    return null;
  }
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(v);
  if (m) return dayOf(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/.exec(v);
  if (m) return dayOf(+m[3], +m[2], +m[1]);
  const month = (s) => MONTHS[s.slice(0, 4).toLowerCase()] ?? MONTHS[s.slice(0, 3).toLowerCase()];
  m = /^(\d{1,2})(?:st|nd|rd|th)?[\s-]+([a-z]{3,9})\.?,?[\s-]+(\d{2,4})$/i.exec(v);
  if (m && month(m[2])) return dayOf(+m[3], month(m[2]), +m[1]);
  m = /^([a-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{2,4})$/i.exec(v);
  if (m && month(m[1])) return dayOf(+m[3], month(m[1]), +m[2]);
  return null;
}

/** "GH₵ 1,500.00", "1500", "₵1 500" → 1500. '' when empty, null when not a number. */
export function parseAmount(value) {
  const v = String(value || '').replace(/gh[s₵¢c]?|ghc|usd|\$|₵|¢|cedis?/gi, '').replace(/[\s,]/g, '');
  if (!v) return '';
  return /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : null;
}

/** "Paid in full", "Fully paid", "Part payment", "Unpaid" → full / part / none; '' when empty, null when unclear (“Paid” alone doesn't say how much). */
export function parsePayStatus(value) {
  const n = norm(value);
  if (!n) return '';
  if (['paidinfull', 'paidfull', 'full', 'fullpaid', 'fullypaid', 'paidfully', 'fullpayment', 'infull'].includes(n)) return 'full';
  if (['partpaid', 'partlypaid', 'part', 'partpayment', 'partial', 'partialpayment', 'partiallypaid', 'paidpart', 'paidinpart'].includes(n)) return 'part';
  if (['notpaid', 'unpaid', 'notpaidyet', 'nothingpaid', 'nopayment', 'none', 'no', 'owing'].includes(n)) return 'none';
  return null;
}

/** "Ghana card", "passport", "Voters ID", "NHIS" → its key; '' when empty, null when unknown. */
export function parseIdType(value) {
  const n = norm(value);
  if (!n) return '';
  const aliases = { ghanacard: 'ghana_card', nationalid: 'ghana_card', nia: 'ghana_card', voters: 'voter_id', votersid: 'voter_id', votersidcard: 'voter_id', voterid: 'voter_id', driverslicense: 'drivers_licence', driverslicence: 'drivers_licence', drivinglicence: 'drivers_licence', drivinglicense: 'drivers_licence', license: 'drivers_licence', licence: 'drivers_licence', nhis: 'nhis', nhiscard: 'nhis', healthinsurance: 'nhis', ssnit: 'ssnit', ssnitcard: 'ssnit', noncitizen: 'non_citizen_card', noncitizencard: 'non_citizen_card', residencepermit: 'residence_permit', permit: 'residence_permit', ecowas: 'ecowas_card', ecowascard: 'ecowas_card', studentid: 'student_id', student: 'student_id', staffid: 'staff_id', workid: 'staff_id', businessregistration: 'business_registration', companyregistration: 'business_registration', other: 'other' };
  if (aliases[n]) return aliases[n];
  const hit = Object.entries(TENANT_ID_TYPES).find(([key, label]) => norm(key) === n || norm(label) === n);
  return hit ? hit[0] : null;
}

function parseCategory(value) {
  const n = norm(value);
  if (!n) return '';
  const aliases = { selfcontained: 'selfContained', selfcon: 'selfContained', chamberandhall: 'chamberHall', chamberhall: 'chamberHall', flat: 'apartment', store: 'shop', bedroom: 'room' };
  if (aliases[n]) return aliases[n];
  const hit = Object.entries(UNIT_TYPES).find(([key, t]) => norm(key) === n || norm(t.label) === n || norm(t.plural) === n);
  return hit ? hit[0] : null;
}

function parseFrequency(value) {
  const n = norm(value);
  if (!n) return '';
  const aliases = { month: 'monthly', permonth: 'monthly', quarter: 'quarterly', '6months': 'biannual', sixmonths: 'biannual', halfyearly: 'biannual', biannually: 'biannual', year: 'annual', yearly: 'annual', annually: 'annual', peryear: 'annual', academicyear: 'academic', academic: 'academic', day: 'daily', perday: 'daily', shortstay: 'daily' };
  if (aliases[n]) return aliases[n];
  const hit = Object.entries(RENT_FREQUENCIES).find(([key, f]) => norm(key) === n || norm(f.label) === n || norm(f.per) === n);
  return hit ? hit[0] : null;
}

/* ---- The template ------------------------------------------------------- */

const UNIT_WIDTHS = [14, 14, 16, 18, 11, 14, 22, 16, 24, 20, 12, 12, 11, 10, 15, 11, 16, 15, 13, 12, 12, 13];
/** The drop-down on the “Payment status” column. */
const PAY_CHOICES = [{ column: IMPORT_COLUMNS.findIndex(([key]) => key === 'payStatus'), options: Object.values(PAY_STATUSES) }];

const floorName = (floor) => floor?.name || '';

/** The template's sheets: one row per unit already in the property, and the instructions. */
export function importTemplate(propertyId) {
  const property = byId(db.properties, propertyId);
  const units = property ? liveUnitsOf(property.id) : [];
  const order = new Map(liveBuildingsOf(propertyId).map((b, i) => [b.id, i]));
  units.sort((a, b) => (order.get(a.buildingId) ?? -1) - (order.get(b.buildingId) ?? -1)
    || (byId(db.floors, a.floorId)?.level ?? 0) - (byId(db.floors, b.floorId)?.level ?? 0)
    || a.label.localeCompare(b.label, undefined, { numeric: true }));
  const rows = [IMPORT_COLUMNS.map(([, header]) => header)];
  for (const u of units) {
    rows.push(byKeys({ building: byId(db.buildings, u.buildingId)?.name || '', floor: floorName(byId(db.floors, u.floorId)), unit: u.label, category: UNIT_TYPES[u.type]?.label || '' }));
  }
  const example = (o) => byKeys({ building: 'Block A', floor: 'Ground floor', category: 'Apartment', rent: '1500', rentPer: 'Monthly', address: 'P.O. Box 1234, Accra', idType: 'Ghana Card', start: '01/09/2026', end: '31/08/2027', leaseRent: '1500', deposit: '3000', ...o });
  const help = [
    ['How to fill in the import sheet'],
    [''],
    ['One row per unit, room or bed. Units already in FIE are listed for you: fill in who lives there.'],
    ['Add a row for a unit that isn’t in FIE yet, and FIE creates it. A tenant already in FIE is matched by phone number.'],
    ['Leave a row’s tenant columns empty to only add the unit. Rows with nothing to change are skipped.'],
    ['Nothing is saved until you have checked the preview in FIE and chosen Import.'],
    [''],
    ['Column', 'What to put'],
    ...IMPORT_COLUMNS.map(([, header, what]) => [header, what]),
    [''],
    ['Rent already paid', 'What to put'],
    ['Whole lease paid', `Payment status: ${PAY_STATUSES.full}. Leave “Amount paid” empty; FIE works out the total.`],
    ['Some of it paid', `Payment status: ${PAY_STATUSES.part}, and the exact total in “Amount paid”, like 4500. Several payments: add them up.`],
    ['Nothing paid yet', `Payment status: ${PAY_STATUSES.none}. Leave the payment columns empty.`],
    [''],
    ['Examples: paid in full, part paid, not paid'],
    IMPORT_COLUMNS.map(([, header]) => header),
    example({ unit: 'A-101', tenant: 'Ama Boateng', phone: '024 412 3456', email: 'ama@example.com', idNumber: 'GHA-123456789-0', payStatus: PAY_STATUSES.full, paidOn: '01/09/2026', gender: 'Female' }),
    example({ unit: 'A-102', tenant: 'Kwesi Mensah', phone: '020 000 0002', email: 'kwesi@example.com', idNumber: 'GHA-000000002-0', payStatus: PAY_STATUSES.part, amountPaid: '4500', paidOn: '05/09/2026', gender: 'Male' }),
    example({ unit: 'A-103', tenant: 'Efua Asante', phone: '020 000 0003', email: 'efua@example.com', idNumber: 'GHA-000000003-0', payStatus: PAY_STATUSES.none, gender: 'Female' }),
  ];
  return [
    { name: 'Units and tenants', rows, header: true, widths: UNIT_WIDTHS, choices: PAY_CHOICES },
    { name: 'How to fill it in', rows: help, widths: [22, 110] },
  ];
}

/* ---- A new property from a workbook ---------------------------------------- */

/** The property's details on the "Property" sheet: [key, label, what to put, other labels]. */
export const PROPERTY_SHEET_FIELDS = [
  ['name', 'Property name', 'At least 3 characters, e.g. Abura Student Hostel.', ['property', 'name']],
  ['type', 'Type', `One of: ${Object.values(PROPERTY_TYPES).map((t) => t.label).join(', ')}.`, ['property type', 'kind']],
  ['address', 'Street address', 'e.g. 12 Ring Road East.', ['address', 'street']],
  ['area', 'Area', 'Neighbourhood, e.g. Osu.', ['neighbourhood', 'suburb', 'locality']],
  ['city', 'City or town', 'e.g. Accra.', ['city', 'town']],
  ['region', 'Region', `One of Ghana’s regions, e.g. Greater Accra.`, []],
  ['gps', 'GhanaPostGPS address', 'Optional, e.g. GA-183-8164.', ['gps', 'digital address', 'ghana post gps']],
  ['owner', 'Owner', 'The owner’s or landlord’s name.', ['landlord', 'owner name']],
  ['ownerPhone', 'Owner phone', 'Optional.', ['landlord phone']],
  ['ownerEmail', 'Owner email', 'Optional.', ['landlord email']],
  ['manager', 'Property manager', 'Optional: someone on your team. Left empty, it’s whoever imports the file.', ['manager']],
];

/** The workbook for a new property: its details, then units and tenants. */
export function newPropertyTemplate() {
  const details = [['Detail', 'Your answer', 'What to put'], ...PROPERTY_SHEET_FIELDS.map(([, label, what]) => [label, '', what])];
  const help = importTemplate(null)[1].rows;
  return [
    { name: 'Property', rows: details, header: true, widths: [24, 36, 70] },
    { name: 'Units and tenants', rows: [IMPORT_COLUMNS.map(([, header]) => header)], header: true, widths: UNIT_WIDTHS, choices: PAY_CHOICES },
    { name: 'How to fill it in', rows: [['Fill in the Property sheet first: FIE creates the property, then its buildings, floors, units and tenants from the next sheet.'], [''], ...help], widths: [22, 110] },
  ];
}

const matchType = (v) => {
  const n = norm(v);
  if (!n) return '';
  const hit = Object.entries(PROPERTY_TYPES).find(([key, t]) => norm(key) === n || norm(t.label) === n || (t.alias && norm(t.alias) === n))
    || Object.entries(PROPERTY_TYPES).find(([key, t]) => norm(t.label).includes(n) || n.includes(norm(key)));
  return hit ? hit[0] : '';
};
const matchRegion = (v) => REGIONS.find((r) => norm(r) === norm(v)) || REGIONS.find((r) => norm(v) && norm(r).startsWith(norm(v))) || '';

/**
 * Read a workbook for a new property: { details, rows, found }. details come
 * from a sheet called "Property" (label in the first column, answer in the
 * second); rows are the first sheet with a "Unit or room" heading.
 */
export function readNewProperty(sheets, fileName = '') {
  const labelKey = new Map();
  for (const [key, label, , others] of PROPERTY_SHEET_FIELDS) [label, ...others].forEach((l) => labelKey.set(norm(l), key));
  const isDetails = (s) => /propert/i.test(s.name) || s.rows.some((r) => labelKey.get(norm(r[0])) === 'name');
  const detailsSheet = sheets.find((s) => isDetails(s) && !s.rows.some((r) => 'unit' in headerMap(r)));
  const details = {};
  for (const r of detailsSheet?.rows || []) {
    const key = labelKey.get(norm(r[0]));
    if (key && !(key in details) && String(r[1] ?? '').trim()) details[key] = String(r[1]).trim();
  }
  const typeRaw = details.type || '';
  if ('type' in details) details.type = matchType(details.type);
  if ('region' in details) details.region = matchRegion(details.region);
  if (!details.name && fileName) details.name = fileName.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').replace(/\bimport\b/i, '').trim().slice(0, 80);
  const unitSheet = sheets.find((s) => s.rows.some((r) => 'unit' in headerMap(r)));
  return { details, rows: unitSheet?.rows || [], found: Boolean(detailsSheet), typeRaw };
}

/** Check a new property's details; returns the cleaned fields or throws the form's error. */
export function checkNewProperty(orgId, input) {
  return checkPropertyInput(orgId, { ownershipType: 'company', ...input, manager: input.manager || db.user?.name || '' });
}

/* ---- Planning ------------------------------------------------------------ */

const fail = (row, message) => row.problems.push(message);

/* ---- Suggested fixes ---------------------------------------------------- */
/*
 * A problem can come with fixes FIE can make to the row itself: each
 * { label, set: { column key: new cell value }, fallback? }; a fallback (leaving
 * something out or empty) is never applied by “apply all”. They sit beside the
 * problem (row.problemFixes[i] for row.problems[i]); applyImportFix writes one
 * into the sheet and the rows are checked again.
 */
const suggest = (row, fixes) => {
  const seen = new Set();
  const list = fixes.filter((f) => f && f.set).filter((f) => { const k = JSON.stringify(f.set); if (seen.has(k)) return false; seen.add(k); return true; });
  (row.problemFixes ||= [])[row.problems.length - 1] = list;
};
const use = (key, value, label) => (value ? { label: label || `Use “${value}”`, set: { [key]: String(value) } } : null);
const NO_PAYMENT = { payStatus: '', paidUpTo: '', amountPaid: '', paidOn: '' };
const NO_LEASE = { start: '', end: '', leaseRent: '', deposit: '', ...NO_PAYMENT };
const NO_TENANT = { tenant: '', phone: '', email: '', address: '', idType: '', idNumber: '', gender: '', ...NO_LEASE };

/** The choice closest to what was written (a typo, a short form, extra words). */
function closestLabel(raw, labels) {
  const n = norm(raw);
  if (!n) return null;
  const dist = (a, b) => {
    const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
    for (let j = 1; j <= b.length; j += 1) d[0][j] = j;
    for (let i = 1; i <= a.length; i += 1) for (let j = 1; j <= b.length; j += 1) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    return d[a.length][b.length];
  };
  let best = null;
  for (const label of labels) {
    const l = norm(label);
    const score = l === n ? 0 : (l.startsWith(n) || n.startsWith(l) || l.includes(n) || n.includes(l)) ? 1 : dist(n, l) <= Math.max(2, Math.floor(l.length / 3)) ? 1 + dist(n, l) : null;
    if (score !== null && (!best || score < best.score)) best = { label, score };
  }
  return best?.label || null;
}

/** "24 412 3456" → "0244123456", "233244123456" → "+233244123456": only when the result is a usable number. */
function phoneFix(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  const tries = [digits.length === 9 ? `0${digits}` : '', digits.startsWith('00233') ? `+${digits.slice(2)}` : '', digits.startsWith('233') ? `+${digits}` : '', digits.length === 10 && digits.startsWith('0') ? digits : ''];
  return tries.find((t) => t && TENANCY_RULES.phone.test(TENANCY_RULES.cleanPhone(t))) || null;
}

/** "GHS 1,200 cedis per month" → "1200". */
function amountFix(raw) {
  const m = /\d[\d,\s]*(\.\d+)?/.exec(String(raw || ''));
  const v = m ? m[0].replace(/[,\s]/g, '') : '';
  return v && Number(v) > 0 ? v : null;
}

/** A date written loosely: "1st of September, 2026", "2026.9.1", "09/13/2026" (month first). */
function lenientDate(raw) {
  const v = String(raw || '').trim().replace(/\bof\b/gi, ' ').replace(/(\d)(st|nd|rd|th)\b/gi, '$1').replace(/[,]/g, ' ').replace(/\s+/g, ' ').trim();
  const direct = parseDate(v) || parseDate(v.replace(/ /g, '/'));
  if (direct) return direct;
  const m = /^(\d{1,2})[-/. ](\d{1,2})[-/. ](\d{2,4})$/.exec(v);
  if (m && +m[2] > 12 && +m[1] <= 12) return parseDate(`${m[2]}/${m[1]}/${m[3]}`); // month first
  return null;
}
/** "Ama@Gmail .com", "ama(at)gmail,com" → "ama@gmail.com". */
function emailFix(raw) {
  const v = String(raw || '').trim().toLowerCase().replace(/\s+/g, '').replace(/\(at\)|\[at\]/g, '@').replace(/,/g, '.').replace(/\.+$/, '');
  return v && v !== String(raw).trim() && /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/.test(v) ? v : null;
}

/** "GHA 123456789 0", "123456789-0" → "GHA-123456789-0". */
function ghanaCardFix(raw) {
  const d = String(raw || '').replace(/\D/g, '');
  return d.length === 10 ? `GHA-${d.slice(0, 9)}-${d[9]}` : null;
}

/** Fixes for a tenant FIE won't accept, by the field it objects to. */
function tenantFixes(e, { get, phoneRaw }) {
  switch (e?.field) {
    case 'name': return [{ fallback: true, label: `Name them “Tenant ${phoneRaw}” for now`, set: { tenant: `Tenant ${phoneRaw}` } }];
    case 'email': return [use('email', emailFix(get('email')))];
    case 'idType': return [{ fallback: true, label: 'Record it as “Other ID”', set: { idType: 'Other ID' } }];
    case 'idNumber': return [use('idNumber', ghanaCardFix(get('idNumber')))];
    case 'phone': return [use('phone', phoneFix(phoneRaw))];
    default: return [];
  }
}

/**
 * Rent paid up to a day, in minor units: every charge whose period ends by
 * then in full, and the one it falls inside pro rata by days.
 */
export function paidUpToMinor(periods, paidUpTo) {
  let total = 0;
  for (const p of periods) {
    if (p.periodEnd <= paidUpTo) total += p.amountMinor;
    else if (p.periodStart <= paidUpTo) {
      const days = daysBetweenDays(p.periodStart, p.periodEnd) + 1;
      total += Math.round((p.amountMinor * (daysBetweenDays(p.periodStart, paidUpTo) + 1)) / days);
    }
  }
  return total;
}

/** Paid money over the charges, oldest first: how many are fully paid, whether one is part paid, and what is still owed of those due by today. */
export function splitPaid(periods, paidMinor, today) {
  let left = paidMinor;
  let paidCount = 0;
  let part = false;
  let dueCount = 0;
  let dueMinor = 0;
  for (const p of periods) {
    const take = Math.min(left, p.amountMinor);
    left -= take;
    if (take === p.amountMinor) paidCount += 1;
    else if (take > 0) part = true;
    if (p.dueDate <= today && take < p.amountMinor) { dueCount += 1; dueMinor += p.amountMinor - take; }
  }
  return { paidCount, part, dueCount, dueMinor };
}

/** Fixes for lease terms FIE won't accept. */
function leaseFixes(e, { startDate, endDate }) {
  const msg = String(e?.message || '');
  if (e?.field === 'endDate' && startDate && endDate && endDate < startDate) {
    return [
      { label: `Swap the dates: ${toDMY(endDate)} to ${toDMY(startDate)}`, set: { start: toDMY(endDate), end: toDMY(startDate) } },
      use('end', toDMY(endFromStart(startDate)), `End ${toDMY(endFromStart(startDate))}, a year after the start`),
    ];
  }
  if (e?.field === 'endDate' && startDate) return [use('end', toDMY(endFromStart(startDate)), `End ${toDMY(endFromStart(startDate))}, a year after the start`)];
  if (e?.field === 'paidUpTo') return [{ fallback: true, label: 'Nothing paid yet', set: NO_PAYMENT }];
  if (e?.field === 'deposit') return [{ fallback: true, label: 'No deposit', set: { deposit: '' } }];
  return [];
}
const toDMY = (day) => (day ? `${day.slice(8, 10)}/${day.slice(5, 7)}/${day.slice(0, 4)}` : '');
const yearOn = (day, n) => { const v = `${Number(day.slice(0, 4)) + n}${day.slice(4)}`; return isDay(v) ? v : `${Number(day.slice(0, 4)) + n}${day.slice(4, 8)}28`; };
const endFromStart = (day) => addDays(yearOn(day, 1), -1);
const startFromEnd = (day) => addDays(yearOn(day, -1), 1);
const nextFreeBed = (g) => { const used = new Set([...g.taken.keys(), ...g.letter.values()]); const l = BED_LETTERS.find((x) => !used.has(x)); return l ? `${g.room}-${l}` : null; };

/**
 * Write a fix into the sheet: { column key: value } on the spreadsheet's row
 * `line`; a column the sheet doesn't have is added. Returns a new sheet.
 * set === null leaves the row out (it is emptied).
 */
/** The text in column `key` of the spreadsheet's row `line` ('' if the sheet has no such column). */
export function cellOf(sheetRows, line, key) {
  const headerAt = sheetRows.findIndex((r) => 'unit' in headerMap(r));
  const map = headerAt < 0 ? {} : headerMap(sheetRows[headerAt]);
  return key in map ? String(sheetRows[line - 1]?.[map[key]] ?? '').trim() : '';
}

export function applyImportFix(sheetRows, line, set) {
  const rows = sheetRows.map((r) => [...r]);
  if (!rows[line - 1]) return rows;
  if (set === null) { rows[line - 1] = []; return rows; }
  const headerAt = rows.findIndex((r) => 'unit' in headerMap(r));
  if (headerAt < 0) return rows;
  const map = headerMap(rows[headerAt]);
  for (const [key, value] of Object.entries(set)) {
    if (!(key in map)) {
      if (value === '') continue; // nothing to clear
      const header = IMPORT_COLUMNS.find(([k]) => k === key)?.[1];
      if (!header) continue;
      map[key] = rows[headerAt].length;
      rows[headerAt].push(header);
    }
    const r = rows[line - 1];
    while (r.length <= map[key]) r.push('');
    r[map[key]] = value;
  }
  return rows;
}
/** Female / Male (F, M, girl, boy, woman, man); '' when empty; null when it can't be read. */
export function parseGender(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return '';
  if (/^(f|female|woman|women|girl|girls|lady)$/.test(s)) return 'female';
  if (/^(m|male|man|men|boy|boys|gentleman)$/.test(s)) return 'male';
  return null;
}

const FLOOR_WORDS = ['ground', 'first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth'];
const FLOOR_LABELS = ['Ground floor', 'First floor', 'Second floor', 'Third floor', 'Fourth floor', 'Fifth floor', 'Sixth floor'];
/** A floor written in a sheet ("Ground", "G", "1", "First floor", "Level 3", "Basement") → { level, name }, or null. */
export function parseFloor(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;
  const low = s.toLowerCase();
  let level = null;
  if (/^(g|gf|ground)\b/.test(low) || low === '0') level = 0;
  else if (/^basement\b|^b\d?$/.test(low)) level = -(Number(low.match(/\d+/)?.[0]) || 1);
  else if (/^-?\d+/.test(low.replace(/^(level|floor|lvl|l)\s*/, ''))) level = Number(low.replace(/^(level|floor|lvl|l)\s*/, '').match(/^-?\d+/)[0]);
  else { const i = FLOOR_WORDS.findIndex((w) => low.startsWith(w)); if (i >= 0) level = i; }
  if (level === null || level < -5 || level > 99) return null;
  const standard = level < 0 ? (level === -1 ? 'Basement' : `Basement ${-level}`) : FLOOR_LABELS[level] || `Level ${level}`;
  // Everyday ways of writing a floor get FIE's usual name; anything else (e.g. "Penthouse 7") is kept as written.
  const plain = new RegExp(`^(g|gf|ground|basement|b\\d?|(level|floor|lvl|l)?\\s*-?\\d+(st|nd|rd|th)?|${FLOOR_WORDS.join('|')})(\\s*(floor|level|fl))?$`).test(low);
  const name = plain ? standard : s.slice(0, 60);
  return { level, name };
}

/*
 * Duplicates are flagged with the ways out; the first option is what FIE
 * does unless the person picks another in the preview (choices: { [row]: id }).
 */
function flag(row, choices, kind, text, options) {
  const pick = options.find((o) => o.id === choices?.[row.line]) || options[0];
  row.duplicate = { kind, text, options, choice: pick.id };
  return pick.id;
}
const cellsKey = (cells) => cells.map((c) => String(c ?? '').trim().toLowerCase()).join('\u0001');
const errorText = (e) => e?.message || String(e);


/**
 * Group new units into variants by kind: category, beds in the room, rent and
 * rent frequency. Each unit gets unit.variantKey; returns the variants:
 * [{ key, id (an existing variant) | null, name, unitType, bedSpaces, rent, rentFrequency, units }].
 * When prices are locked (anyone but the CEO) rent doesn't split kinds, and an
 * existing variant's rent is what the unit takes.
 */
function planVariants(property, units, { locked, currency }) {
  const existing = property.id ? liveVariantsOf(property.id) : [];
  const groups = new Map();
  for (const u of units) {
    const beds = u.bedSpaces || null;
    const rent = locked ? null : Number(u.rent) || 0;
    const key = [u.type, beds || 0, rent ?? '-', u.rentFrequency].join('|');
    if (!groups.has(key)) {
      const match = existing.find((v) => v.unitType === u.type && (v.bedSpaces || null) === beds && v.rentFrequency === u.rentFrequency
        && (locked || (v.rent ?? 0) === rent));
      groups.set(key, { key, id: match?.id || null, name: match?.name || '', unitType: u.type, bedSpaces: beds, rent, rentFrequency: u.rentFrequency, units: 0 });
    }
    groups.get(key).units += 1;
    u.variantKey = key;
  }
  // Names for the new ones: "Room (4 beds)", "Self-contained"; kinds sharing a name add their rent.
  const fresh = [...groups.values()].filter((g) => !g.id);
  const base = (g) => `${UNIT_TYPES[g.unitType]?.label || 'Unit'}${g.bedSpaces ? ` (${g.bedSpaces} beds)` : ''}`;
  const per = (g) => (RENT_FREQUENCIES[g.rentFrequency]?.per || '').replace(/^per\s+/i, '');
  const taken = new Set(existing.map((v) => v.name.toLowerCase()));
  for (const g of fresh) {
    const shared = fresh.filter((o) => base(o) === base(g)).length > 1 || taken.has(base(g).toLowerCase());
    let name = shared && g.rent != null ? `${base(g)} · ${currency} ${g.rent.toLocaleString('en-GB')}${per(g) ? `/${per(g)}` : ''}` : base(g);
    for (let n = 2; taken.has(name.toLowerCase()); n += 1) name = `${shared && g.rent != null ? name.replace(/ \d+$/, '') : base(g)} ${n}`;
    g.name = name.slice(0, 60);
    taken.add(g.name.toLowerCase());
  }
  return [...groups.values()];
}

/**
 * What importing these rows would do. rows: arrays of text, the first with
 * the headings (blank rows above it are ignored). Saves nothing.
 * Returns { columns: [keys found], missing: [headers], rows: [...], counts }.
 */
export function planImport(propertyId, sheetRows, { today = ymd(), choices = {} } = {}) {
  // A property in FIE, or a draft { id: null, organisationId, type, name } for one created by this import.
  const property = typeof propertyId === 'object' && propertyId ? propertyId : byId(db.properties, propertyId);
  if (!property || (property.id && !isLive(property))) throw new Error('Property not found.');
  const orgId = property.organisationId;
  const currency = byId(db.organisations, orgId)?.currency || 'GHS';
  const headerAt = sheetRows.findIndex((r) => 'unit' in headerMap(r));
  if (headerAt < 0) {
    return { error: 'No “Unit or room” column was found. Use FIE’s template, or give your sheet a heading row with at least a “Unit or room” column.', rows: [], counts: {} };
  }
  const map = headerMap(sheetRows[headerAt]);
  const get = (cells, key) => (key in map ? String(cells[map[key]] ?? '').trim() : '');

  const units = liveUnitsOf(property.id);
  const unitByLabel = new Map(units.map((u) => [u.label.toLowerCase(), u]));
  const roomNames = new Set(units.map((u) => u.room?.toLowerCase()).filter(Boolean));
  const buildings = liveBuildingsOf(property.id);
  const tenants = ofOrgAll(db.tenants, orgId);
  const { cleanPhone, conflictOn } = TENANCY_RULES;
  const defaultType = PROPERTY_TYPES[property.type]?.defaultUnit || 'apartment';
  const canUnits = can('properties', 'manage');
  const canTenants = can('tenants', 'manage');
  const canLeases = can('leases', 'manage');
  const canPay = can('finance', 'manage');
  const locked = pricesLocked();

  const newLabels = new Map(); // label → line that creates it
  const newBuildings = new Map(); // norm(name) → { name, line, floors: Map(level → name) }
  const newFloors = new Map(); // `${buildingId}|${level}` → { name, line } (a new floor in a building already in FIE)
  const seenRows = new Map(); // the row's cells → line (an exact copy of an earlier row)
  const takenLabels = new Set(units.map((u) => u.label.toLowerCase()));
  const fileTenants = new Map(); // phone → { line, name }
  const fileLeases = []; // { label, start, end, line }
  const out = [];

  /*
   * Hostels: rows that share a new room's name (H-101 four times), or name its
   * beds (H-101-A, H-101-B), become one room with beds, one tenant per bed.
   * A room already in FIE puts each tenant in its next free bed.
   */
  const byBed = Boolean(PROPERTY_TYPES[property.type]?.byBed);
  const lineRoom = new Map(); // line → its new room's plan
  const claimedBeds = new Set(); // beds of rooms in FIE given to a row
  if (byBed) {
    const rooms = new Map();
    const copies = new Set();
    sheetRows.slice(headerAt + 1).forEach((cells, i) => {
      if (!cells.some((c) => String(c || '').trim())) return;
      const k = cellsKey(cells);
      if (copies.has(k)) return;
      copies.add(k);
      const label = get(cells, 'unit');
      if (!label || unitByLabel.has(label.toLowerCase()) || roomNames.has(label.toLowerCase())) return;
      const m = /^(.+)-([A-Za-z])$/.exec(label);
      const base = m && !unitByLabel.has(m[1].toLowerCase()) && !roomNames.has(m[1].toLowerCase()) && BED_LETTERS.includes(m[2].toUpperCase()) ? m[1] : null;
      const room = base || label;
      const g = rooms.get(room.toLowerCase()) || { room, lines: [], explicit: new Map(), bedsCol: 0 };
      const line = headerAt + i + 2;
      g.lines.push(line);
      if (base) g.explicit.set(line, m[2].toUpperCase());
      const bc = parseInt(get(cells, 'beds'), 10);
      if (bc > g.bedsCol) g.bedsCol = Math.min(bc, BED_LETTERS.length);
      rooms.set(room.toLowerCase(), g);
    });
    for (const g of rooms.values()) {
      if (g.lines.length < 2 && !g.explicit.size && g.bedsCol < 2) continue; // a single room, not let by the bed
      const used = new Set(g.explicit.values());
      g.letter = new Map();
      let next = 0;
      for (const line of g.lines) {
        let l = g.explicit.get(line);
        if (!l) { while (used.has(BED_LETTERS[next])) next += 1; l = BED_LETTERS[next] || ''; used.add(l); }
        g.letter.set(line, l);
      }
      g.beds = Math.min(BED_LETTERS.length, Math.max(g.bedsCol, ...[...g.letter.values()].map((l) => BED_LETTERS.indexOf(l) + 1)));
      g.first = g.lines[0];
      g.taken = new Map(); // letter → line
      for (const line of g.lines) lineRoom.set(line, g);
    }
  }

  sheetRows.slice(headerAt + 1).forEach((cells, i) => {
    const line = headerAt + i + 2; // the spreadsheet's own row number
    if (!cells.some((c) => String(c || '').trim())) return;
    const row = { line, unit: null, tenant: null, lease: null, problems: [], notes: [] };
    Object.defineProperty(row, 'cells', { value: cells, enumerable: false });
    out.push(row);
    const label = get(cells, 'unit');
    row.label = label;
    const tenantName = get(cells, 'tenant');
    const phoneRaw = get(cells, 'phone');
    const start = get(cells, 'start');
    const key = cellsKey(cells);
    if (seenRows.has(key)) {
      flag(row, choices, 'copy', `Row ${row.line} is an exact copy of row ${seenRows.get(key)}.`, [{ id: 'skip', label: 'Skip this copy' }]);
      row.skip = true;
      return;
    }
    seenRows.set(key, line);
    if (!label) { fail(row, 'The unit or room is missing.'); return; }
    if (label.length > 24) { (fail(row, `“${label}” is longer than 24 characters.`), suggest(row, [use('unit', label.slice(0, 24).trim())])); return; }

    // The unit: one already in FIE, or a new one.
    const rentPer = parseFrequency(get(cells, 'rentPer'));
    if (rentPer === null) (fail(row, `“${get(cells, 'rentPer')}” isn’t a rent period FIE knows. Use Monthly, Quarterly, Every 6 months, Yearly or Academic year.`), suggest(row, [use('rentPer', closestLabel(get(cells, 'rentPer'), Object.values(RENT_FREQUENCIES).map((f) => f.label))), use('rentPer', 'Monthly')]));
    const g = lineRoom.get(line);
    const bedLetter = g?.letter.get(line);
    if (g) {
      if (!bedLetter) { fail(row, `Room ${g.room} can have at most ${BED_LETTERS.length} beds.`); return; }
      if (g.taken.has(bedLetter)) { (fail(row, `Bed ${g.room}-${bedLetter} is also on row ${g.taken.get(bedLetter)}.`), suggest(row, [use('unit', nextFreeBed(g))])); return; }
      g.taken.set(bedLetter, line);
      if (g.room.length > 21) { fail(row, `Keep the room’s name under 22 characters (each bed adds “-A”, “-B” …).`); return; }
    }
    let existing = g ? null : unitByLabel.get(label.toLowerCase());
    let newLabel = g ? g.room : label;
    let sharesRow = null; // a later row for a unit another row creates
    if (!g && !existing && newLabels.has(label.toLowerCase())) {
      const first = newLabels.get(label.toLowerCase());
      let n = 2;
      while (takenLabels.has(`${label}-${n}`.toLowerCase())) n += 1;
      const renamed = `${label}-${n}`;
      const hasPeople = Boolean(tenantName || phoneRaw || start);
      const pick = flag(row, choices, 'unit', `${label} is also on row ${first}.`, [
        { id: 'skip', label: 'Skip this row' },
        ...(hasPeople ? [{ id: 'share', label: `Same unit: add this tenant to ${label} (row ${first})` }] : []),
        { id: 'rename', label: `Different unit: add it as ${renamed}` },
      ]);
      if (pick === 'skip') { row.skip = true; return; }
      if (pick === 'rename') newLabel = renamed;
      else sharesRow = first;
    }
    if (g && g.first !== line) {
      // Another bed of a room an earlier row creates.
      const firstRow = out.find((r) => r.line === g.first);
      row.unit = { ...(firstRow?.unit || {}), action: 'bed', room: g.room, bed: bedLetter, line: g.first, label: `${g.room}-${bedLetter}` };
      if (!firstRow || firstRow.problems.length || firstRow.skip) fail(row, `Row ${g.first}, which adds room ${g.room}, needs fixing first.`);
      takenLabels.add(row.unit.label.toLowerCase());
    } else if (sharesRow) {
      const firstRow = out.find((r) => r.line === sharesRow);
      row.unit = { ...(firstRow?.unit || {}), action: 'same', line: sharesRow, label };
      if (firstRow?.problems.length) fail(row, `Row ${sharesRow}, which adds ${label}, needs fixing first.`);
    } else if (existing) {
      row.unit = { action: 'existing', id: existing.id, label: existing.label, placement: placementOf(existing).placement };
    } else if (roomNames.has(label.toLowerCase())) {
      // A room in FIE let by the bed: the tenant goes in its next free bed.
      const beds = units.filter((u) => u.room?.toLowerCase() === label.toLowerCase()).sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));
      const wantsBed = Boolean(tenantName || phoneRaw || start);
      const free = beds.find((u) => u.status === 'vacant' && !claimedBeds.has(u.id));
      if (!wantsBed) row.unit = { action: 'existing', id: beds[0].id, label: beds[0].label, placement: placementOf(beds[0]).placement };
      else if (!free) { fail(row, `Room ${beds[0].room} has no free bed (${beds.length} ${beds.length === 1 ? 'bed' : 'beds'}, all taken by FIE or earlier rows).`); return; }
      else {
        claimedBeds.add(free.id);
        existing = free;
        row.unit = { action: 'existing', id: free.id, label: free.label, placement: placementOf(free).placement };
        row.notes.push(`Room ${free.room}: goes in bed ${free.label}.`);
      }
    } else {
      const unit = { action: 'new', label: newLabel, buildingId: null, floorId: null, placement: 'Directly under the property' };
      const bName = get(cells, 'building');
      const fName = get(cells, 'floor');
      if (bName) {
        const b = buildings.find((x) => norm(x.name) === norm(bName) || norm(x.code) === norm(bName));
        const wanted = fName ? parseFloor(fName) : null;
        if (fName && !wanted && !b) (fail(row, `“${fName}” isn’t a floor FIE understands. Write it like Ground, 1, First floor or Basement.`), suggest(row, [use('floor', 'Ground floor')]));
        else if (!b) {
          // A building the sheet names but the property doesn't have yet: it is created.
          if (bName.trim().length < 2) (fail(row, 'A building name needs at least 2 characters.'), suggest(row, [use('building', `Block ${bName.trim()}`)]));
          else {
            const k = norm(bName);
            const nb = newBuildings.get(k) || { name: bName.trim().slice(0, 80), line, floors: new Map() };
            newBuildings.set(k, nb);
            const floor = wanted || { level: 0, name: 'Ground floor' };
            if (!nb.floors.has(floor.level)) nb.floors.set(floor.level, floor.name);
            const floorName = nb.floors.get(floor.level);
            Object.assign(unit, { newBuilding: nb.name, newFloor: { level: floor.level, name: floorName }, placement: `${nb.name} · ${floorName}` });
            if (nb.line === line) row.notes.push(`New building: ${nb.name} will be added to the property.`);
            if (!fName) row.notes.push(`Floor not given: ${label} goes on the ground floor of ${nb.name}.`);
          }
        } else {
          const floors = liveFloorsOf(b.id);
          const f = floors.find((x) => norm(x.name) === norm(fName) || String(x.level) === fName.trim() || (wanted && x.level === wanted.level)) || (!fName && floors.length === 1 ? floors[0] : null);
          if (f) Object.assign(unit, { buildingId: b.id, floorId: f.id, placement: `${b.name} · ${f.name}` });
          else if (!fName) (fail(row, `Say which floor of ${b.name} ${label} is on.`), suggest(row, [...floors.slice(0, 4).map((f) => use('floor', f.name))]));
          else if (!wanted) (fail(row, `${b.name} has no floor called “${fName}”, and FIE can’t tell its level. Write it like Ground, 1, First floor or Basement.`), suggest(row, [use('floor', closestLabel(fName, floors.map((f) => f.name))), ...floors.slice(0, 3).map((f) => use('floor', f.name))]));
          else {
            // A floor the building doesn't have yet: it is created.
            const k = `${b.id}|${wanted.level}`;
            const nf = newFloors.get(k) || { name: wanted.name, line };
            newFloors.set(k, nf);
            Object.assign(unit, { buildingId: b.id, newFloor: { level: wanted.level, name: nf.name }, placement: `${b.name} · ${nf.name}` });
            if (nf.line === line) row.notes.push(`New floor: ${nf.name} will be added to ${b.name}.`);
          }
        }
      } else if (fName) (fail(row, 'A floor needs its building too.'), suggest(row, [{ fallback: true, label: 'Remove the floor', set: { floor: '' } }]));
      const category = parseCategory(get(cells, 'category'));
      if (category === null) (fail(row, `“${get(cells, 'category')}” isn’t a category FIE knows. Use one of: ${Object.values(UNIT_TYPES).map((t) => t.label).join(', ')}.`), suggest(row, [use('category', closestLabel(get(cells, 'category'), Object.values(UNIT_TYPES).map((t) => t.label))), use('category', UNIT_TYPES[defaultType]?.label)]));
      unit.type = category || defaultType;
      if (!category) row.notes.push(`Category not given: added as ${UNIT_TYPES[unit.type].label}.`);
      const rent = parseAmount(get(cells, 'rent'));
      if (rent === null || (rent !== '' && rent < 0)) (fail(row, `The unit rent “${get(cells, 'rent')}” isn’t an amount.`), suggest(row, [use('rent', amountFix(get(cells, 'rent'))), { fallback: true, label: 'Leave the rent empty', set: { rent: '' } }]));
      const leaseRent = parseAmount(get(cells, 'leaseRent'));
      unit.rent = locked ? 0 : (rent || (leaseRent > 0 ? leaseRent : 0));
      unit.rentFrequency = rentPer || PROPERTY_TYPES[property.type]?.defaultRentFrequency || 'monthly';
      if (locked && rent) row.notes.push('Only the CEO sets unit prices: the new unit’s rent is left at 0.');
      if (!canUnits) fail(row, 'Your role can’t add units.');
      if (g) {
        // The first row of a new room with beds: it creates the room, and its tenant takes this bed.
        Object.assign(unit, { room: g.room, bed: bedLetter, bedSpaces: g.beds, label: `${g.room}-${bedLetter}` });
        row.notes.push(`New room ${g.room} with ${g.beds} beds (${g.room}-A to ${g.room}-${BED_LETTERS[g.beds - 1]}).${g.beds > g.lines.length ? ` ${g.beds - g.lines.length} stay empty.` : ''}`);
        for (let b = 0; b < g.beds; b += 1) takenLabels.add(`${g.room}-${BED_LETTERS[b]}`.toLowerCase());
      }
      row.unit = unit;
      newLabels.set(newLabel.toLowerCase(), line);
      takenLabels.add(newLabel.toLowerCase());
    }

    // The tenant: matched by phone, or new.
    const hasTenant = tenantName || phoneRaw || get(cells, 'email') || get(cells, 'idNumber');
    if (hasTenant) {
      const phone = cleanPhone(phoneRaw);
      if (!phone) (fail(row, 'The tenant’s phone number is missing.'), suggest(row, [{ fallback: true, label: 'Import the unit without the tenant', set: NO_TENANT }]));
      else if (!TENANCY_RULES.phone.test(phone)) (fail(row, `“${phoneRaw}” isn’t a phone number FIE can use. Write it like 024 412 3456 or +233 24 412 3456.`), suggest(row, [use('phone', phoneFix(phoneRaw)), { fallback: true, label: 'Import the unit without the tenant', set: NO_TENANT }]));
      else {
        const known = tenants.find((t) => cleanPhone(t.phone) === phone);
        const earlier = fileTenants.get(phone);
        // Identification: the type named, or a Ghana Card when the number looks like one.
        const idNumber = get(cells, 'idNumber').toUpperCase().replace(/\s+/g, ' ').trim();
        const idTypeRaw = get(cells, 'idType');
        const idType = parseIdType(idTypeRaw) || (idNumber && /^GHA/i.test(idNumber.replace(/\W/g, '')) ? 'ghana_card' : '') || '';
        const ghanaCard = idType === 'ghana_card' ? idNumber.replace(/\s+/g, '') : '';
        const email = get(cells, 'email').toLowerCase();
        // Someone already in FIE with this email or Ghana Card, under another phone number.
        const lookalike = !known && !earlier && tenants.find((t) => !t.archivedAt && ((email && String(t.email || '').toLowerCase() === email) || (ghanaCard && String(t.idNumber || '').toUpperCase().replace(/\s+/g, '') === ghanaCard)));
        const fileLookalike = !known && !earlier && !lookalike && [...fileTenants.entries()].find(([, v]) => (email && String(v.input.email || '').toLowerCase() === email) || (ghanaCard && v.input.idNumber === ghanaCard));
        if (known) {
          if (known.archivedAt) fail(row, `${known.name} (${phoneRaw}) is archived in FIE. Restore them first.`);
          if (tenantName && norm(tenantName) !== norm(known.name)) {
            const pick = flag(row, choices, 'tenant', `${phoneRaw} already belongs to ${known.name} in FIE, but this row says ${tenantName}.`, [
              { id: 'existing', label: `Same person: use ${known.name}` },
              { id: 'skip', label: 'Skip this row' },
            ]);
            if (pick === 'skip') { row.skip = true; return; }
          }
          row.tenant = { action: 'existing', id: known.id, name: known.name, phone };
        } else if (earlier) {
          if (tenantName && norm(tenantName) !== norm(earlier.name)) {
            const pick = flag(row, choices, 'tenant', `${phoneRaw} is used for ${earlier.name} on row ${earlier.line}, but this row says ${tenantName}. One phone number is one tenant.`, [
              { id: 'skip', label: 'Skip this row' },
              { id: 'same', label: `Same person: use ${earlier.name} (row ${earlier.line})` },
            ]);
            if (pick === 'skip') { row.skip = true; return; }
          }
          row.tenant = { action: 'same', name: earlier.name, phone, line: earlier.line, input: earlier.input };
        } else {
          let useExisting = null;
          if (lookalike) {
            const what = email && String(lookalike.email || '').toLowerCase() === email ? `email ${email}` : `Ghana Card ${ghanaCard}`;
            const pick = flag(row, choices, 'tenant', `${lookalike.name} in FIE already has the ${what}, with the phone ${lookalike.phone}.`, [
              { id: 'existing', label: `Same person: use ${lookalike.name}` },
              { id: 'new', label: `Different person: add ${tenantName || 'them'} as a new tenant` },
              { id: 'skip', label: 'Skip this row' },
            ]);
            if (pick === 'skip') { row.skip = true; return; }
            if (pick === 'existing') useExisting = lookalike;
          } else if (fileLookalike) {
            const [, v] = fileLookalike;
            const pick = flag(row, choices, 'tenant', `Row ${v.line} (${v.name}) has the same ${email && String(v.input.email || '').toLowerCase() === email ? 'email' : 'Ghana Card'} with another phone number.`, [
              { id: 'skip', label: 'Skip this row' },
              { id: 'same', label: `Same person: use ${v.name} (row ${v.line})` },
              { id: 'new', label: `Different person: add ${tenantName || 'them'} as a new tenant` },
            ]);
            if (pick === 'skip') { row.skip = true; return; }
            if (pick === 'same') { row.tenant = { action: 'same', name: v.name, phone: v.input.phone, line: v.line, input: v.input }; }
          }
          if (useExisting) row.tenant = { action: 'existing', id: useExisting.id, name: useExisting.name, phone: cleanPhone(useExisting.phone) };
          else if (!row.tenant) {
            if (parseIdType(idTypeRaw) === null) (fail(row, `“${idTypeRaw}” isn’t a kind of ID FIE knows. Use one of: ${Object.values(TENANT_ID_TYPES).join(', ')}.`), suggest(row, [use('idType', closestLabel(idTypeRaw, Object.values(TENANT_ID_TYPES))), use('idType', 'Other ID')]));
            const genderRaw = get(cells, 'gender');
            const gender = parseGender(genderRaw);
            if (gender === null) (fail(row, `“${genderRaw}” isn’t a gender FIE records. Use Female or Male, or leave it empty.`), suggest(row, [use('gender', { female: 'Female', male: 'Male' }[genderFromName(tenantName)], `${{ female: 'Female', male: 'Male' }[genderFromName(tenantName)]} (from the name)`), { fallback: true, label: 'Leave it empty', set: { gender: '' } }]));
            // An email another tenant already has can't be used twice: a different person is added without it.
            const keepEmail = !(lookalike && email && String(lookalike.email || '').toLowerCase() === email);
            const input = { type: 'individual', name: tenantName, phone, email: keepEmail ? get(cells, 'email') : '', postalAddress: get(cells, 'address'), idType, idNumber: idType === 'ghana_card' ? ghanaCard : idNumber, gender: gender || '' };
            if (!keepEmail) row.notes.push(`Added without the email ${email}: it belongs to ${lookalike.name}.`);
            try {
              checkTenantInput(orgId, input);
              row.tenant = { action: 'new', name: tenantName, phone, input };
              fileTenants.set(phone, { line, name: tenantName, input });
            } catch (e) { fail(row, errorText(e)); suggest(row, tenantFixes(e, { get: (k) => get(cells, k), phoneRaw })); }
            if (!canTenants) fail(row, 'Your role can’t add tenants.');
          }
        }
      }
    }

    // The lease.
    const end = get(cells, 'end');
    if (start || end) {
      if (!hasTenant) (fail(row, 'A lease needs a tenant: fill in the tenant’s name and phone.'), suggest(row, [{ fallback: true, label: 'Import without the lease', set: NO_LEASE }]));
      const startDate = parseDate(start);
      const endDate = parseDate(end);
      const paidRaw = get(cells, 'paidUpTo');
      const paidUpTo = parseDate(paidRaw);
      if (!start) (fail(row, 'The lease start date is missing.'), suggest(row, [endDate && use('start', toDMY(startFromEnd(endDate)), `Start ${toDMY(startFromEnd(endDate))}, a year before the end`), { fallback: true, label: 'Import without the lease', set: NO_LEASE }]));
      else if (!startDate) (fail(row, `“${start}” isn’t a date. Write it like 01/09/2026.`), suggest(row, [use('start', toDMY(lenientDate(start)))]));
      if (!end) (fail(row, 'The lease end date is missing.'), suggest(row, [startDate && use('end', toDMY(endFromStart(startDate)), `End ${toDMY(endFromStart(startDate))}, a year after the start`), { fallback: true, label: 'Import without the lease', set: NO_LEASE }]));
      else if (!endDate) (fail(row, `“${end}” isn’t a date. Write it like 31/08/2027.`), suggest(row, [use('end', toDMY(lenientDate(end)))]));
      if (paidRaw && !paidUpTo) (fail(row, `“${paidRaw}” isn’t a date.`), suggest(row, [use('paidUpTo', toDMY(lenientDate(paidRaw))), { fallback: true, label: 'Leave it empty', set: { paidUpTo: '' } }]));
      const amountRaw = get(cells, 'amountPaid');
      const amountPaid = parseAmount(amountRaw);
      if (amountPaid === null || (amountPaid !== '' && amountPaid < 0)) (fail(row, `The amount paid “${amountRaw}” isn’t an amount.`), suggest(row, [use('amountPaid', amountFix(amountRaw)), { fallback: true, label: 'Nothing paid yet', set: NO_PAYMENT }]));
      const statusRaw = get(cells, 'payStatus');
      const payStatus = parsePayStatus(statusRaw);
      const saysPaid = amountRaw !== '' || paidRaw !== '';
      // How much is paid is never guessed: these fixes wait for the user to choose.
      const FULL = { fallback: true, label: PAY_STATUSES.full, set: { payStatus: PAY_STATUSES.full, amountPaid: '', paidUpTo: '' } };
      const PART = { fallback: true, label: PAY_STATUSES.part, set: { payStatus: PAY_STATUSES.part } };
      const NONE = { fallback: true, label: 'Nothing paid yet', set: NO_PAYMENT };
      if (payStatus === null) (fail(row, `The payment status “${statusRaw}” isn’t clear. Use ${Object.values(PAY_STATUSES).join(', ')}.`), suggest(row, [FULL, saysPaid && PART, NONE]));
      if (payStatus === 'part' && (!saysPaid || amountPaid === 0)) (fail(row, 'Part paid, but no amount: fill in “Amount paid” in the sheet with what the tenant has paid so far.'), suggest(row, [FULL, NONE]));
      const paidOnRaw = get(cells, 'paidOn');
      const paidOn = parseDate(paidOnRaw);
      if (paidOnRaw && !paidOn) (fail(row, `“${paidOnRaw}” isn’t a date. Write it like 01/09/2026.`), suggest(row, [use('paidOn', toDMY(lenientDate(paidOnRaw))), { fallback: true, label: 'Leave it empty', set: { paidOn: '' } }]));
      else if (paidOn && paidOn > today) (fail(row, `The payment date ${toDMY(paidOn)} is in the future.`), suggest(row, [{ fallback: true, label: 'Paid today', set: { paidOn: toDMY(today) } }, { fallback: true, label: 'Leave it empty', set: { paidOn: '' } }]));
      const paymentOk = payStatus !== null && !(payStatus === 'part' && (!saysPaid || amountPaid === 0)) && amountPaid !== null && !(amountPaid !== '' && amountPaid < 0) && (!paidOnRaw || (paidOn && paidOn <= today));
      const leaseRent = parseAmount(get(cells, 'leaseRent'));
      const unitRent = existing ? existing.rent : row.unit?.rent;
      const rent = leaseRent || unitRent || 0;
      if (leaseRent === null) (fail(row, `The lease rent “${get(cells, 'leaseRent')}” isn’t an amount.`), suggest(row, [use('leaseRent', amountFix(get(cells, 'leaseRent'))), { fallback: true, label: 'Use the unit rent', set: { leaseRent: '' } }]));
      const deposit = parseAmount(get(cells, 'deposit'));
      if (deposit === null) (fail(row, `The deposit “${get(cells, 'deposit')}” isn’t an amount.`), suggest(row, [use('deposit', amountFix(get(cells, 'deposit'))), { fallback: true, label: 'No deposit', set: { deposit: '' } }]));
      const rentFrequency = rentPer || (existing ? existing.rentFrequency : row.unit?.rentFrequency) || 'monthly';
      if (startDate && endDate && (!paidRaw || paidUpTo) && paymentOk) {
        try {
          // No deposit in the sheet: the property's percentage of the lease's rent, if it has one.
          const byPct = deposit === '' ? depositFromPercent({ percent: property.depositPercent, rent, rentFrequency, months: leaseMonths(startDate, endDate) }) : null;
          if (byPct != null) row.notes.push(`Deposit: ${property.depositPercent}% of the lease’s rent (${currency} ${byPct.toLocaleString('en-GB')}).`);
          const terms = checkLeaseTerms({ startDate, endDate, rent, rentFrequency, deposit: byPct ?? (deposit || 0), paidUpTo: '' });
          if (paidUpTo && paidUpTo < addDays(terms.startDate, -1)) { const e = new Error('Rent can’t be paid up to a date before the lease starts.'); e.field = 'paidUpTo'; throw e; }
          if (existing?.status === 'maintenance') fail(row, `${existing.label} is under maintenance. Change its availability first.`);
          const clash = existing && conflictOn(existing.id, terms.startDate, terms.endDate);
          const unitKey = (row.unit?.label || label).toLowerCase();
          const twin = fileLeases.find((l) => l.label === unitKey && l.start <= terms.endDate && terms.startDate <= l.end);
          if (clash || twin) {
            const who = clash ? `${byId(db.tenants, clash.tenantId)?.name || 'another tenant'} in FIE` : `row ${twin.line}`;
            const pick = flag(row, choices, 'lease', `${row.unit?.label || label} is already let to ${who} over these dates.`, [
              { id: 'skip', label: 'Skip this row' },
              ...(row.tenant ? [{ id: 'tenant', label: 'Add the tenant only, without this lease' }] : []),
            ]);
            if (pick === 'skip') { row.skip = true; return; }
            row.notes.push('Added without a lease: sign one from the tenant’s page when the unit is free.');
            return;
          }
          fileLeases.push({ label: unitKey, start: terms.startDate, end: terms.endDate, line });
          // Every rent charge of the lease, and what is already paid of them (oldest first).
          const periods = rentPeriods({ ...terms, createdAt: `${today}T00:00:00Z`, billingFrom: terms.startDate }, { currency });
          const totalMinor = sumMinor(periods, (p) => p.amountMinor);
          const givenMinor = amountPaid ? toMinor(amountPaid, currency) : paidUpTo ? paidUpToMinor(periods, paidUpTo) : 0;
          if (amountPaid && paidUpTo) row.notes.push('“Amount paid” is used; “Rent paid up to” is left out.');
          if (givenMinor > totalMinor) {
            fail(row, `${currency} ${fromMinor(givenMinor, currency).toLocaleString('en-GB')} paid is more than the lease’s whole rent (${currency} ${fromMinor(totalMinor, currency).toLocaleString('en-GB')}).`);
            suggest(row, [FULL, NONE]);
            return;
          }
          const given = `${currency} ${fromMinor(givenMinor, currency).toLocaleString('en-GB')}`;
          if (payStatus === 'full' && saysPaid && givenMinor < totalMinor) {
            fail(row, `The status is Paid in full, but the sheet shows ${given} paid of ${currency} ${fromMinor(totalMinor, currency).toLocaleString('en-GB')}. Which is right?`);
            suggest(row, [FULL, givenMinor > 0 && { ...PART, label: `Part paid: ${given}` }, NONE]);
            return;
          }
          if (payStatus === 'none' && givenMinor > 0) {
            fail(row, `The status is Not paid, but the sheet shows ${given} paid. Which is right?`);
            suggest(row, [givenMinor === totalMinor ? FULL : { ...PART, label: `Part paid: ${given}` }, NONE]);
            return;
          }
          const paidMinor = payStatus === 'full' ? totalMinor : givenMinor;
          if (paidMinor && !canPay) (fail(row, 'Your role can’t record payments, so rent already paid can’t be imported.'), suggest(row, [{ fallback: true, label: 'Import with nothing paid', set: NO_PAYMENT }]));
          const split = splitPaid(periods, paidMinor, today);
          row.lease = {
            input: { startDate: terms.startDate, endDate: terms.endDate, rent: terms.rent, rentFrequency: terms.rentFrequency, deposit: terms.deposit },
            payment: paidMinor ? { amount: fromMinor(paidMinor, currency), paidOn: paidOn || (terms.startDate < today ? terms.startDate : today) } : null,
            paid: { count: split.paidCount, part: split.part, amount: fromMinor(paidMinor, currency), whole: paidMinor === totalMinor && totalMinor > 0 },
            dueNow: { count: split.dueCount, amount: fromMinor(split.dueMinor, currency) },
            ended: terms.endDate < today,
          };
          if (row.lease.paid.whole) row.notes.push('Paid in full: every rent charge comes in as Paid.');
          if (terms.endDate < today) row.notes.push('This lease has already ended; it’s added as history.');
          if (terms.deposit > 0) row.notes.push('The deposit is recorded as agreed. If you already hold it, record it as received on the Deposits page.');
        } catch (e) { fail(row, errorText(e)); suggest(row, leaseFixes(e, { startDate, endDate })); }
      }
      if (!canLeases) fail(row, 'Your role can’t sign leases.');
    }
    if (!start && !end && hasTenant && ['payStatus', 'amountPaid', 'paidUpTo'].some((k) => get(cells, k))) row.notes.push('The payment is left out: it needs the lease start and end.');
    if (!row.problems.length && ['existing', 'same'].includes(row.unit?.action) && !row.tenant && !row.lease) row.skip = true;
    if (!row.problems.length && row.unit?.action === 'bed' && !row.tenant && !row.lease) row.skip = true; // an empty bed: made with its room
  });

  for (const r of out) {
    r.problems.forEach((_p, i) => {
      if (r.problemFixes?.[i]?.length) return;
      const has = (k) => k in map && String(r.cells[map[k]] ?? '').trim();
      const ways = [];
      if (has('start') || has('end')) ways.push({ fallback: true, label: 'Import without the lease', set: NO_LEASE });
      if (has('tenant') || has('phone')) ways.push({ fallback: true, label: 'Import the unit without the tenant', set: NO_TENANT });
      (r.problemFixes ||= [])[i] = ways;
    });
  }

  const ready = out.filter((r) => !r.problems.length && !r.skip);
  const usedNew = (r) => !r.problems.length && !r.skip && r.unit?.action === 'new';

  // Variants: the new units grouped by kind (category, beds, rent and how often it's paid).
  // A variant the property already has of that kind is used; otherwise one is created.
  const variants = planVariants(property, out.filter(usedNew).map((r) => r.unit), { locked, currency });
  const buildingsMade = new Set(out.filter((r) => usedNew(r) && r.unit.newBuilding).map((r) => norm(r.unit.newBuilding)));
  const floorsMade = new Set(out.filter((r) => usedNew(r) && r.unit.newFloor).map((r) => `${r.unit.buildingId || norm(r.unit.newBuilding)}|${r.unit.newFloor.level}`));
  return {
    columns: Object.keys(map),
    missing: IMPORT_COLUMNS.filter(([key]) => !(key in map) && ['unit', 'tenant', 'phone', 'start', 'end'].includes(key)).map(([, h]) => h),
    rows: out,
    variants,
    counts: {
      rows: out.length,
      ready: ready.length,
      problems: out.filter((r) => r.problems.length).length,
      skipped: out.filter((r) => r.skip && !r.duplicate).length,
      duplicates: out.filter((r) => r.duplicate).length,
      newBuildings: buildingsMade.size,
      newFloors: floorsMade.size,
      newUnits: ready.filter((r) => r.unit?.action === 'new').length,
      newRooms: ready.filter((r) => r.unit?.action === 'new' && r.unit.bedSpaces).length,
      newBeds: ready.reduce((n, r) => n + (r.unit?.action === 'new' && r.unit.bedSpaces ? r.unit.bedSpaces : 0), 0),
      newTenants: ready.filter((r) => r.tenant?.action === 'new').length,
      newVariants: variants.filter((v) => !v.id).length,
      leases: ready.filter((r) => r.lease).length,
      dueNow: ready.reduce((n, r) => n + (r.lease?.dueNow.amount || 0), 0),
      paid: ready.reduce((n, r) => n + (r.lease?.payment?.amount || 0), 0),
      paidLeases: ready.filter((r) => r.lease?.payment).length,
    },
    currency,
    today,
    lastDayBefore: addDays(today, -1),
  };
}

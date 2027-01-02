/**
 * Portfolio service: properties, buildings, floors and rooms/units.
 *
 * Re-exported by js/services/repository.js, which remains the single data
 * API the UI imports. Every function is async and returns plain objects, so
 * a Supabase implementation can replace this module without UI changes.
 *
 * Rules enforced here (not only in the forms), as a database would:
 *  - every record belongs to the organisation of its property;
 *  - a floor always belongs to a building; a unit sits either on a floor
 *    (building + floor) or directly under the property (neither);
 *  - unit labels are unique among a property's live units, floor levels are
 *    unique within a building, property codes are unique per organisation;
 *  - "occupied" is set by a lease, never by hand;
 *  - anything with a let unit cannot be archived;
 *  - archiving a building or floor archives what is inside it, and restoring
 *    it brings those records back.
 */

import { db, byId, isLive, latency, clone, newId, commit, logActivity } from './demoDatabase.js';
import { ValidationError } from './errors.js';
import { actorName, visible, actor, can } from './access.js';
import { isCloud } from './environment.js';
import { authorityOf } from '../data/team.js';
import {
  PROPERTY_TYPES, UNIT_TYPES, RENT_FREQUENCIES, FURNISHING, OWNERSHIP_TYPES, REGIONS,
  SETTABLE_UNIT_STATUSES, DEFAULT_PROPERTY_PHOTO, DOCUMENT_CATEGORIES, HOSTEL_GENDERS,
} from '../data/catalog.js';
import {
  activePropertiesOf, byBuildingName, liveBuildingsOf, liveFloorsOf, liveUnitsOf, liveVariantsOf, describeUnit, describeProperty, describeVariant, enrich, placementOf,
} from './relations.js';
import { suggestLabels, shiftToLevel, latestFirst } from '../utils/unitLabels.js';
import { describeLease, describeTenant } from './tenancyService.js';
import { occupancyOf, leaseStatus, daysUntil } from './metrics.js';
import { chargeView, paymentView, outstandingOfCharges } from './ledger.js';
import { WHOLE_HOUSE, isWhole, unitName } from '../utils/unitName.js';
import { parseHouseNumbers, houseLabel } from '../utils/houseNumbers.js';

/* ---------------------------------------------------------------------- */
/* Validation                                                              */
/* ---------------------------------------------------------------------- */

export { ValidationError };

const fail = (message, field) => { throw new ValidationError(message, field); };
const text = (v) => (typeof v === 'string' ? v.trim() : v == null ? '' : String(v).trim());
const optionalNumber = (v, { field, label, min = 0, max = Infinity, integer = false, half = false }) => {
  if (v === '' || v === null || v === undefined) return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max || (integer && !Number.isInteger(n)) || (half && !Number.isInteger(n * 2))) {
    fail(`${label} must be ${integer ? 'a whole number' : half ? 'a whole or half number (e.g. 2.5)' : 'a number'}${Number.isFinite(max) ? ` from ${min} to ${max}` : ` of ${min} or more`}.`, field);
  }
  return n;
};

const GH_DIGITAL_ADDRESS = /^[A-Z]{2}-\d{3,4}-\d{4}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const GH_PHONE = /^(\+233|0)\d{9}$/;
const MAX_IMAGE_CHARS = 900_000; // ≈ 650 KB once decoded

/** Images are library paths or photos resized in the browser (data URLs). */
function cleanImage(value, field) {
  const v = text(value);
  if (!v) return '';
  if (v.startsWith('assets/images/')) return v;
  if (/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(v)) {
    if (v.length > MAX_IMAGE_CHARS) fail('That photo is too large to keep in the browser. Choose a smaller one.', field);
    return v;
  }
  return fail('Choose a photo from the library or your device.', field);
}

const pickList = (values, allowed) => [...new Set((Array.isArray(values) ? values : []).map(text).filter((v) => allowed.includes(v)))];

function scopeProperty(propertyId, orgId) {
  const property = byId(db.properties, propertyId);
  if (!property || (orgId && property.organisationId !== orgId)) fail('Property not found.');
  return property;
}

const requireLive = (record, what) => {
  if (!record) fail(`${what} not found.`);
  if (record.archivedAt) fail(`${what} is archived. Restore it first.`);
  return record;
};

/* ---------------------------------------------------------------------- */
/* Reads                                                                   */
/* ---------------------------------------------------------------------- */

const SORTERS = {
  name: (a, b) => a.name.localeCompare(b.name),
  newest: (a, b) => new Date(b.createdAt) - new Date(a.createdAt),
  occupancy: (a, b) => b.stats.occupancyRate - a.stats.occupancyRate || a.name.localeCompare(b.name),
  vacancy: (a, b) => b.stats.vacant - a.stats.vacant || a.name.localeCompare(b.name),
  units: (a, b) => b.stats.units - a.stats.units || a.name.localeCompare(b.name),
  rent: (a, b) => b.stats.rentRoll - a.stats.rentRoll || a.name.localeCompare(b.name),
};
export const PROPERTY_SORTS = {
  name: 'Name (A–Z)', newest: 'Newest first', occupancy: 'Highest occupancy', vacancy: 'Most vacant units', units: 'Most units', rent: 'Highest rent roll',
};

/**
 * options: { status: 'active'|'archived'|'all', category, type, region, query, sort }
 */
export async function listProperties(orgId, { status = 'active', category = 'all', type = 'all', region = 'all', query = '', sort = 'name' } = {}) {
  await latency();
  const q = text(query).toLowerCase();
  const list = visible(db.properties)
    .filter((p) => p.organisationId === orgId)
    .filter((p) => status === 'all' || (status === 'archived' ? p.archivedAt : !p.archivedAt))
    .map(describeProperty)
    .filter((p) => category === 'all' || p.category === category)
    .filter((p) => type === 'all' || p.type === type)
    .filter((p) => region === 'all' || p.region === region)
    .filter((p) => !q || `${p.name} ${p.code} ${p.area} ${p.city} ${p.region} ${p.typeLabel} ${p.address}`.toLowerCase().includes(q))
    .sort(SORTERS[sort] || SORTERS.name);
  return clone(list);
}

function structureOf(propertyId) {
  const units = db.units.filter((u) => u.propertyId === propertyId);
  const buildings = db.buildings.filter((b) => b.propertyId === propertyId);
  const live = (list) => list.filter(isLive);

  const shapeFloor = (f) => {
    const floorUnits = live(units.filter((u) => u.floorId === f.id)).map(describeUnit).sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));
    return { ...f, units: floorUnits, occupancy: occupancyOf(floorUnits) };
  };

  const liveBuildings = live(buildings).sort(byBuildingName).map((b) => {
    const floors = liveFloorsOf(b.id).map(shapeFloor);
    const all = floors.flatMap((f) => f.units);
    return { ...b, floors, occupancy: occupancyOf(all) };
  });

  const directUnits = live(units.filter((u) => !u.buildingId)).map(describeUnit).sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));

  const archived = {
    buildings: buildings.filter((b) => b.archivedAt).map((b) => ({ ...b, contents: db.floors.filter((f) => f.archivedWith === b.id).length })),
    floors: db.floors.filter((f) => f.propertyId === propertyId && f.archivedAt && !f.archivedWith).map((f) => ({ ...f, buildingName: byId(db.buildings, f.buildingId)?.name })),
    units: units.filter((u) => u.archivedAt && !u.archivedWith).map(describeUnit),
  };
  return { buildings: liveBuildings, directUnits, archivedStructure: archived };
}

export async function getProperty(propertyId) {
  await latency();
  const property = byId(db.properties, propertyId);
  if (!property) return null;
  const now = new Date();
  const structure = structureOf(propertyId);

  const leases = db.leases
    .filter((l) => l.propertyId === propertyId)
    .map((l) => describeLease(l, now));
  // Everyone who has held a lease here, with their relationship to this property.
  const rank = { current: 0, upcoming: 1, past: 2 };
  const tenantIds = [...new Set(leases.map((l) => l.tenantId))];
  const tenants = tenantIds.map((id) => {
    const t = byId(db.tenants, id);
    if (!t) return null;
    const mine = leases.filter((l) => l.tenantId === id && l.status !== 'cancelled');
    const here = mine.find((l) => l.current) || mine.find((l) => l.status === 'upcoming') || mine.sort((a, b) => (a.lastDay < b.lastDay ? 1 : -1))[0];
    if (!here) return null;
    return {
      ...describeTenant(t, now),
      relation: here.current ? 'current' : here.status === 'upcoming' ? 'upcoming' : 'past',
      unitId: here.unitId, unitLabel: here.unitLabel, leaseId: here.id, leaseStart: here.startDate, leaseEnd: here.lastDay, leaseStatus: here.status,
    };
  }).filter(Boolean).sort((a, b) => rank[a.relation] - rank[b.relation] || a.unitLabel.localeCompare(b.unitLabel, undefined, { numeric: true }));
  const charges = db.charges
    .filter((c) => c.propertyId === propertyId)
    .map((c) => chargeView(c, now))
    .filter((c) => c.status !== 'upcoming')
    .sort((a, b) => (a.dueDate < b.dueDate ? 1 : a.dueDate > b.dueDate ? -1 : 0));

  return clone({
    ...describeProperty(property),
    ...structure,
    variants: liveVariantsOf(propertyId).map(describeVariant).sort((a, b) => (a.bedrooms ?? 99) - (b.bedrooms ?? 99) || a.name.localeCompare(b.name)),
    archivedVariants: db.variants.filter((v) => v.propertyId === propertyId && v.archivedAt).map(describeVariant),
    units: liveUnitsOf(propertyId).map(describeUnit).sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true })),
    tenants,
    leases,
    charges,
    payments: db.payments.filter((p) => p.propertyId === propertyId).map(paymentView).sort((a, b) => (a.paidOn < b.paidOn ? 1 : -1)),
    documents: db.documents.filter((d) => d.propertyId === propertyId).sort((a, b) => new Date(b.uploadedAt) - new Date(a.uploadedAt)),
    maintenance: db.maintenance.filter((m) => m.propertyId === propertyId).map(enrich).sort((a, b) => new Date(b.reportedAt) - new Date(a.reportedAt)),
    activity: db.activities.filter((a) => a.propertyId === propertyId),
  });
}

/** Everything the room / unit workspace shows. Archived units are readable. */
export async function getUnit(unitId) {
  await latency(80);
  const unit = byId(db.units, unitId);
  if (!unit) return null;
  const now = new Date();
  const property = byId(db.properties, unit.propertyId);
  const tenant = unit.tenantId ? byId(db.tenants, unit.tenantId) : null;
  const lease = unit.leaseId ? byId(db.leases, unit.leaseId) : null;
  const history = db.leases.filter((l) => l.unitId === unitId).map((l) => describeLease(l, now))
    .sort((a, b) => (a.startDate < b.startDate ? 1 : -1));
  const charges = db.charges.filter((c) => c.unitId === unitId);
  const siblings = liveUnitsOf(unit.propertyId)
    .filter((u) => u.buildingId === unit.buildingId && u.floorId === unit.floorId)
    .sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));
  const index = siblings.findIndex((u) => u.id === unitId);

  return clone({
    ...describeUnit(unit),
    property: describeProperty(property),
    building: unit.buildingId ? byId(db.buildings, unit.buildingId) : null,
    floor: unit.floorId ? byId(db.floors, unit.floorId) : null,
    tenant: tenant ? describeTenant(tenant, now) : null,
    lease: lease ? describeLease(lease, now) : null,
    upcomingLease: history.find((l) => l.status === 'upcoming') || null,
    leaseHistory: history,
    balance: outstandingOfCharges(charges, now).outstanding,
    overdue: outstandingOfCharges(charges, now).overdue,
    openChargeId: charges.map((c) => chargeView(c, now)).find((c) => c.outstandingMinor > 0 && c.isDue)?.id || null,
    charges: charges
      .map((c) => chargeView(c, now))
      .filter((c) => c.isDue && c.status !== 'cancelled')
      .sort((a, b) => (a.dueDate < b.dueDate ? 1 : -1))
      .slice(0, 6),
    payments: db.payments.filter((p) => p.unitId === unitId).map(paymentView).sort((a, b) => (a.paidOn < b.paidOn ? 1 : -1)).slice(0, 6),
    maintenance: db.maintenance.filter((m) => m.unitId === unitId).sort((a, b) => new Date(b.reportedAt) - new Date(a.reportedAt)),
    activity: db.activities.filter((a) => a.unitId === unitId || (a.propertyId === unit.propertyId && a.detail?.includes(`${unitName(unit.label)}`))).slice(0, 12),
    previousId: index > 0 ? siblings[index - 1].id : null,
    nextId: index >= 0 && index < siblings.length - 1 ? siblings[index + 1].id : null,
  });
}

/** Live buildings with their live floors: options for placement pickers. */
export async function listBuildingsForProperty(propertyId) {
  await latency(30);
  return clone(liveBuildingsOf(propertyId).map((b) => ({ id: b.id, code: b.code, name: b.name, floors: liveFloorsOf(b.id).map((f) => ({ id: f.id, name: f.name, level: f.level })) })));
}

/** Units across an organisation's active properties, optionally by status. */
export async function listUnits(orgId, { status = 'all' } = {}) {
  await latency();
  const ids = new Set(activePropertiesOf(orgId).map((p) => p.id));
  return clone(
    db.units
      .filter((u) => ids.has(u.propertyId) && isLive(u) && (status === 'all' || u.status === status))
      .map((u) => ({
        ...describeUnit(u),
        propertyName: byId(db.properties, u.propertyId)?.name,
        openIssue: db.maintenance.find((m) => m.unitId === u.id && m.status !== 'resolved')?.title || null,
      }))
      .sort((a, b) => a.propertyName.localeCompare(b.propertyName) || a.label.localeCompare(b.label, undefined, { numeric: true })),
  );
}

/** Lightweight lookup for form pickers. */
export async function listUnitsForProperty(propertyId) {
  await latency(30);
  return clone(liveUnitsOf(propertyId).map((u) => ({ id: u.id, label: u.label, status: u.status })).sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true })));
}

/* ---------------------------------------------------------------------- */
/* Properties                                                              */
/* ---------------------------------------------------------------------- */

function propertyFields(input, orgId, existing = null) {
  const name = text(input.name);
  if (name.length < 3) fail('Enter a property name (at least 3 characters).', 'name');
  if (name.length > 80) fail('Keep the name under 80 characters.', 'name');
  if (!PROPERTY_TYPES[input.type]) fail('Choose a property type.', 'type');

  const address = text(input.address);
  const area = text(input.area);
  const city = text(input.city);
  if (!address) fail('Street address is required.', 'address');
  if (!area) fail('Area is required.', 'area');
  if (!city) fail('City or town is required.', 'city');
  if (!REGIONS.includes(input.region)) fail('Choose a region.', 'region');

  const gps = text(input.gps).toUpperCase();
  if (gps && !GH_DIGITAL_ADDRESS.test(gps)) fail('Use the GhanaPostGPS format, e.g. GA-183-8164.', 'gps');

  let code = text(input.code).toUpperCase();
  if (code && !/^[A-Z0-9]{2,6}$/.test(code)) fail('Use 2–6 letters or numbers for the code.', 'code');
  if (!code) code = name.replace(/[^A-Za-z]/g, '').slice(0, 3).toUpperCase().padEnd(3, 'X');
  const taken = (c) => db.properties.some((p) => p.organisationId === orgId && p.code === c && p.id !== existing?.id);
  if (text(input.code) && taken(code)) fail(`Code ${code} is already used by another property.`, 'code');
  for (let n = 2; taken(code); n += 1) code = `${code.slice(0, 4)}${n}`;

  const ownershipType = OWNERSHIP_TYPES[input.ownershipType] ? input.ownershipType : 'company';
  const owner = text(input.owner);
  if (!owner) fail('Enter the owner’s name.', 'owner');
  const ownerPhone = text(input.ownerPhone).replace(/[\s-]/g, '');
  if (ownerPhone && !GH_PHONE.test(ownerPhone)) fail('Enter a Ghana number, e.g. 024 412 3456 or +233 24 412 3456.', 'ownerPhone');
  const ownerEmail = text(input.ownerEmail);
  if (ownerEmail && !EMAIL.test(ownerEmail)) fail('Enter a valid email address.', 'ownerEmail');

  const manager = text(input.manager);
  if (!manager) fail('Choose a property manager.', 'manager');

  return {
    name,
    code,
    type: input.type,
    description: text(input.description).slice(0, 600),
    address,
    area,
    city,
    region: input.region,
    gps,
    yearBuilt: optionalNumber(input.yearBuilt, { field: 'yearBuilt', label: 'Year built', min: 1900, max: new Date().getFullYear() + 3, integer: true }),
    landSizeAcres: optionalNumber(input.landSizeAcres, { field: 'landSizeAcres', label: 'Land size', min: 0, max: 10000 }),
    parkingSpaces: optionalNumber(input.parkingSpaces, { field: 'parkingSpaces', label: 'Parking spaces', min: 0, max: 5000, integer: true }),
    amenities: [...new Set((Array.isArray(input.amenities) ? input.amenities : []).map(text).filter(Boolean))].slice(0, 24),
    ownershipType,
    owner,
    ownerPhone,
    ownerEmail,
    managementFeePct: ownershipType === 'company' ? null : optionalNumber(input.managementFeePct, { field: 'managementFeePct', label: 'Management fee', min: 0, max: 50 }),
    // Security deposit for new leases: this % of the rent for the whole lease (empty: set it per lease).
    depositPercent: optionalNumber(input.depositPercent, { field: 'depositPercent', label: 'Deposit percentage', min: 0, max: 100 }),
    manager,
    image: cleanImage(input.image, 'image') || existing?.image || DEFAULT_PROPERTY_PHOTO[input.type],
    // Hostels: who it is for (girls, boys or mixed); its rooms follow unless set on their own.
    gender: PROPERTY_TYPES[input.type].byBed ? (HOSTEL_GENDERS[input.gender] && !genderLocked() ? input.gender : existing?.gender || 'mixed') : null,
  };
}

function documentRecord(propertyId, orgId, doc) {
  const name = text(doc.name);
  if (!name) fail('Give the document a name.', 'docName');
  return {
    id: newId('doc'),
    propertyId,
    organisationId: orgId,
    name: name.slice(0, 120),
    category: DOCUMENT_CATEGORIES.includes(doc.category) ? doc.category : 'Other',
    fileType: text(doc.fileType).toUpperCase().slice(0, 6) || 'FILE',
    sizeKb: Math.max(1, Math.round(Number(doc.sizeKb) || 1)),
    uploadedAt: new Date().toISOString(),
    uploadedBy: actorName(),
    recordOnly: true, // the file itself is not stored in Phase 2
  };
}

/**
 * Create a property, optionally with its first structure.
 * input.setup: { layout: 'building' | 'direct' | 'empty', buildingName, floors }
 * input.variants: [{ name, unitType, bedrooms, bathrooms, sizeSqm, rent, rentMax, rentFrequency, furnishing, amenities, count }]
 *   The variants are saved with the property; with a building or direct layout,
 *   `count` units of each are created (spread over the floors, ground first).
 * input.floorPlan (building layout with variants): one entry per floor, ground
 *   first, each an array of how many rooms of each variant (in variant order)
 *   are on that floor. Without it, the units are spread evenly.
 * A variant with bedSpaces > 1 makes each room that many beds, each let on
 *   its own lease (room A-101 → beds A-101-A, A-101-B …).
 * Without variants, setup may instead carry { unitsPerFloor, units, unitType, rent, rentFrequency }.
 * An estate: setup { layout: 'estate', houses: [{ phase, numbers, variant }] }, where `numbers`
 *   is "1-40, 42, 24B" and `variant` the position of the kind of house in input.variants.
 * input.documents: [{ name, category, fileType, sizeKb }] (records only)
 */
/** The property rules without saving anything (a spreadsheet import checks its details first). */
export function checkPropertyInput(orgId, input = {}) {
  return clone(propertyFields(input, orgId));
}

export async function createProperty(orgId, input) {
  await latency(260);
  if (!byId(db.organisations, orgId)) fail('Organisation not found.');
  const fields = propertyFields(input, orgId);

  const setup = input.setup || { layout: 'empty' };
  const houses = setup.layout === 'estate' ? estatePlan(setup.houses, (input.variants || []).length) : null;
  const layout = ['building', 'direct', 'empty'].includes(setup.layout) ? setup.layout : 'empty';
  const usingVariants = Array.isArray(input.variants) && input.variants.length > 0;
  let unitSpec = null;
  if (layout !== 'empty') {
    const unitType = UNIT_TYPES[setup.unitType] ? setup.unitType : PROPERTY_TYPES[fields.type].defaultUnit;
    const rent = pricesLocked() ? 0 : optionalNumber(setup.rent, { field: 'rent', label: 'Default rent', min: 0, max: 10_000_000 }) ?? 0;
    const rentFrequency = !pricesLocked() && RENT_FREQUENCIES[setup.rentFrequency] ? setup.rentFrequency : 'monthly';
    if (layout === 'building') {
      const floors = optionalNumber(setup.floors, { field: 'floors', label: 'Floors', min: 1, max: 40, integer: true });
      const perFloor = optionalNumber(setup.unitsPerFloor, { field: 'unitsPerFloor', label: 'Units per floor', min: 0, max: 60, integer: true });
      if (!floors) fail('Floors must be a whole number from 1 to 40.', 'floors');
      unitSpec = { floors, perFloor: perFloor ?? 0, unitType, rent, rentFrequency, buildingName: text(setup.buildingName) || 'Main Building' };
    } else {
      const count = usingVariants ? 0 : optionalNumber(setup.units, { field: 'units', label: 'Rooms or units', min: 1, max: 200, integer: true });
      if (!count && !usingVariants) fail('Rooms or units must be a whole number from 1 to 200.', 'units');
      unitSpec = { count, unitType, rent, rentFrequency };
    }
  }
  const docs = (Array.isArray(input.documents) ? input.documents : []).slice(0, 10);

  // Variants: validated in full before anything is written.
  const variantInputs = (Array.isArray(input.variants) ? input.variants : []).slice(0, 12);
  const variants = variantInputs.map((v, i) => {
    try {
      const vf = variantFields({ id: null, name: fields.name }, v);
      const count = layout === 'empty' ? 0 : unitCount(v);
      return { fields: vf, count };
    } catch (error) {
      if (error instanceof ValidationError) throw new ValidationError(`Variant ${i + 1}: ${error.message}`, `variants.${i}.${error.field}`);
      throw error;
    }
  });
  const seen = new Set();
  variants.forEach(({ fields: vf }, i) => {
    const key = vf.name.toLowerCase();
    if (seen.has(key)) fail(`Variant ${i + 1}: two variants are called "${vf.name}".`, `variants.${i}.name`);
    seen.add(key);
  });
  const plan = layout === 'building' && variants.length && Array.isArray(input.floorPlan) ? floorPlanOf(input.floorPlan, unitSpec.floors, variants.length) : null;
  if (plan) variants.forEach((v, i) => { v.count = plan.reduce((n, row) => n + row[i], 0); });
  const variantUnits = variants.reduce((n, v) => n + v.count, 0);
  if (variants.length && layout !== 'empty' && !variantUnits) fail(plan ? 'Enter how many rooms or units are on at least one floor, or choose "Start empty".' : 'Enter how many units of at least one variant to create, or choose "Start empty".', plan ? 'floorPlan' : 'variants.0.count');
  if (variantUnits > 400) fail('Create at most 400 rooms or units at once.', plan ? 'floorPlan' : 'variants.0.count');
  if (variants.reduce((n, v) => n + v.count * Math.max(1, v.fields.bedSpaces || 1), 0) > 1000) fail('Create at most 1,000 beds and units at once.', plan ? 'floorPlan' : 'variants.0.count');

  const id = newId('prop');
  const now = new Date().toISOString();
  db.properties.push({
    id, organisationId: orgId, ...fields, createdAt: now, updatedAt: now, archivedAt: null,
  });
  const property = db.properties.at(-1);
  const records = variants.map((v) => ({ variant: addVariantRecord(property, v.fields), count: v.count }));

  let created = 0;
  if (houses) {
    const phases = new Map();
    for (const h of houses) {
      const key = h.phase.toLowerCase();
      if (h.phase && !phases.has(key)) phases.set(key, addPhase(property, h.phase));
      created += addHouseRecords(property, h.labels, records[h.variant] ? unitSpecFromVariant(records[h.variant].variant) : { type: 'house' }, phases.get(key));
    }
  } else if (records.length && layout === 'building' && plan) {
    // Floor by floor, exactly as planned.
    const building = addBuildingRecord(property, { name: unitSpec.buildingName, code: 'A' });
    plan.forEach((row, level) => {
      const floor = addFloorRecord(building, { level, name: defaultFloorName(level, unitSpec.floors) });
      row.forEach((count, i) => { if (count) created += addUnitsToFloor(floor, building, { count, ...unitSpecFromVariant(records[i].variant) }); });
    });
  } else if (records.length && layout === 'building') {
    // Spread the units over the floors, ground floor first, in variant order.
    const queue = records.flatMap(({ variant, count }) => Array.from({ length: count }, () => variant));
    const building = addBuildingRecord(property, { name: unitSpec.buildingName, code: 'A' });
    const perFloor = Math.ceil(queue.length / unitSpec.floors);
    for (let level = 0; level < unitSpec.floors; level += 1) {
      const floor = addFloorRecord(building, { level, name: defaultFloorName(level, unitSpec.floors) });
      for (const variant of queue.splice(0, perFloor)) created += addUnitsToFloor(floor, building, { count: 1, ...unitSpecFromVariant(variant) });
    }
  } else if (records.length && layout === 'direct') {
    for (const { variant, count } of records) created += addUnitsFromVariant(property, variant, { count });
  } else if (layout === 'building') {
    const building = addBuildingRecord(db.properties.at(-1), { name: unitSpec.buildingName, code: 'A' });
    for (let level = 0; level < unitSpec.floors; level += 1) {
      const floor = addFloorRecord(building, { level, name: defaultFloorName(level, unitSpec.floors) });
      created += addUnitsToFloor(floor, building, { count: unitSpec.perFloor, ...unitSpec });
    }
  } else if (layout === 'direct') {
    for (let i = 1; i <= unitSpec.count; i += 1) {
      addUnitRecord(db.properties.at(-1), { label: nextDirectLabel(id, unitSpec.unitType), type: unitSpec.unitType, rent: unitSpec.rent, rentFrequency: unitSpec.rentFrequency });
      created += 1;
    }
  }

  // A standalone house let to one tenant: its only unit is the house itself.
  const only = db.units.filter((u) => u.propertyId === id);
  if (setup.whole && fields.type === 'house' && only.length === 1) only[0].label = WHOLE_HOUSE;

  for (const doc of docs) db.documents.push(documentRecord(id, orgId, doc));

  logActivity({
    organisationId: orgId, propertyId: id, type: 'property', title: 'Property added',
    detail: `${fields.name}${created ? ` · ${created} ${houses ? (created === 1 ? 'house' : 'houses') : created === 1 ? 'unit' : 'units'} created` : ''}`,
  });
  commit({ type: 'property:created', id });
  return clone(describeProperty(byId(db.properties, id)));
}

export async function updateProperty(propertyId, input) {
  await latency(220);
  const property = scopeProperty(propertyId);
  const fields = propertyFields(input, property.organisationId, property);
  const changed = Object.keys(fields).filter((k) => JSON.stringify(fields[k]) !== JSON.stringify(property[k]));
  Object.assign(property, fields, { updatedAt: new Date().toISOString() });
  if (changed.length) {
    logActivity({ organisationId: property.organisationId, propertyId, type: 'property', title: 'Property details updated', detail: `${property.name} · ${changed.length} ${changed.length === 1 ? 'field' : 'fields'} changed` });
  }
  commit({ type: 'property:updated', id: propertyId });
  return clone(describeProperty(property));
}

/** Why a set of units cannot be archived, or null if it can. */
function occupiedBlocker(units, what) {
  const now = new Date();
  const signed = new Set(db.leases.filter((l) => leaseStatus(l, now) === 'upcoming').map((l) => l.unitId));
  const let_ = units.filter((u) => u.status === 'occupied' || u.leaseId || signed.has(u.id));
  if (!let_.length) return null;
  return `${what} has ${let_.length} let or pre-let ${let_.length === 1 ? 'unit' : 'units'} (${let_.slice(0, 3).map((u) => u.label).join(', ')}${let_.length > 3 ? '…' : ''}). Archive becomes available once those tenancies end.`;
}

export async function archiveProperty(propertyId) {
  await latency(200);
  const property = scopeProperty(propertyId);
  if (property.archivedAt) fail('This property is already archived.');
  const blocker = occupiedBlocker(liveUnitsOf(propertyId), 'This property');
  if (blocker) fail(blocker);
  property.archivedAt = new Date().toISOString();
  logActivity({ organisationId: property.organisationId, propertyId, type: 'archive', title: 'Property archived', detail: property.name });
  commit({ type: 'property:archived', id: propertyId });
  return clone(describeProperty(property));
}

export async function restoreProperty(propertyId) {
  await latency(160);
  const property = scopeProperty(propertyId);
  property.archivedAt = null;
  logActivity({ organisationId: property.organisationId, propertyId, type: 'property', title: 'Property restored', detail: property.name });
  commit({ type: 'property:restored', id: propertyId });
  return clone(describeProperty(property));
}

/** Pre-flight check so the UI can explain a disabled Archive action. */
export async function canArchive(kind, id) {
  await latency(20);
  const units = {
    property: () => liveUnitsOf(id),
    building: () => db.units.filter((u) => u.buildingId === id && isLive(u)),
    floor: () => db.units.filter((u) => u.floorId === id && isLive(u)),
    unit: () => [byId(db.units, id)].filter(Boolean),
  }[kind]?.() || [];
  const label = { property: 'This property', building: 'This building', floor: 'This floor', unit: 'This unit' }[kind];
  const blocker = kind === 'unit' && units[0]?.leaseId ? 'This unit is let. Archive becomes available once the tenancy ends.' : occupiedBlocker(units, label);
  return { allowed: !blocker, reason: blocker, units: units.length };
}

/* ---------------------------------------------------------------------- */
/* Buildings                                                               */
/* ---------------------------------------------------------------------- */

const FLOOR_NAMES = ['Ground floor', 'First floor', 'Second floor', 'Third floor', 'Fourth floor', 'Fifth floor', 'Sixth floor'];
const defaultFloorName = (level, floorCount = 2) => {
  if (level < 0) return level === -1 ? 'Basement' : `Basement ${-level}`;
  if (floorCount === 1 && level === 0) return 'Ground level';
  return FLOOR_NAMES[level] || `Level ${level}`;
};

function addBuildingRecord(property, { name, code, description = '' }) {
  const building = {
    id: newId('bld'), organisationId: property.organisationId, propertyId: property.id,
    code, name, description, archivedAt: null, archivedWith: null,
  };
  db.buildings.push(building);
  return building;
}

function buildingFields(property, input, existing = null) {
  const name = text(input.name);
  if (name.length < 2) fail('Enter a building name.', 'name');
  let code = text(input.code).toUpperCase();
  if (code && !/^[A-Z0-9]{1,4}$/.test(code)) fail('Use 1–4 letters or numbers for the code.', 'code');
  const siblings = liveBuildingsOf(property.id).filter((b) => b.id !== existing?.id);
  if (!code) {
    const used = new Set(siblings.map((b) => b.code));
    code = 'ABCDEFGHJKLMNPQRSTUVWXYZ'.split('').find((c) => !used.has(c)) || String(siblings.length + 1);
  }
  if (siblings.some((b) => b.code === code)) fail(`Building code ${code} is already used in this property.`, 'code');
  if (siblings.some((b) => b.name.toLowerCase() === name.toLowerCase())) fail('Another building already has this name.', 'name');
  return { name, code, description: text(input.description).slice(0, 400) };
}

/**
 * input: { name, code?, description?, floors?, floorPlan? } — floors: create N
 * floors (0…N-1). floorPlan (optional): one entry per floor, ground first,
 * each { [variantId]: rooms on that floor }.
 */
export async function createBuilding(propertyId, input) {
  await latency(200);
  const property = requireLive(scopeProperty(propertyId), 'Property');
  const fields = buildingFields(property, input);
  const floors = optionalNumber(input.floors, { field: 'floors', label: 'Floors', min: 0, max: 40, integer: true }) ?? 0;
  const variants = liveVariantsOf(property.id);
  const plan = floors && Array.isArray(input.floorPlan) && variants.length
    ? floorPlanOf(input.floorPlan.map((row) => variants.map((v) => row?.[v.id] ?? 0)), floors, variants.length)
    : null;
  if (plan) {
    const rooms = plan.flat().reduce((n, c) => n + c, 0);
    if (rooms > 400) fail('Create at most 400 rooms or units at once.', 'floorPlan');
  }
  const building = addBuildingRecord(property, fields);
  let created = 0;
  for (let level = 0; level < floors; level += 1) {
    const floor = addFloorRecord(building, { level, name: defaultFloorName(level, floors) });
    plan?.[level].forEach((count, i) => { if (count) created += addUnitsToFloor(floor, building, { count, ...unitSpecFromVariant(variants[i]) }); });
  }
  logActivity({ organisationId: property.organisationId, propertyId, type: 'structure', title: 'Building added', detail: `${building.name}${floors ? ` · ${floors} ${floors === 1 ? 'floor' : 'floors'}` : ''}${created ? ` · ${created} ${created === 1 ? 'unit' : 'units'}` : ''}` });
  commit({ type: 'building:created', id: building.id });
  return clone({ ...building, unitsCreated: created });
}

/* A building's floor plan, read back for editing: its floors from the lowest
 * level up, and on each how many rooms of each variant (a room let by the
 * bed counts once). Rooms not made from a variant are counted as `other`;
 * the plan leaves them as they are. */

/** Rooms on a floor, grouped: [{ key, variantId, units }]. */
function roomsOnFloor(floorId) {
  const rooms = new Map();
  for (const u of db.units) {
    if (u.floorId !== floorId || !isLive(u)) continue;
    const key = u.room || u.label;
    if (!rooms.has(key)) rooms.set(key, { key, variantId: u.variantId || null, units: [] });
    rooms.get(key).units.push(u);
  }
  return [...rooms.values()];
}

/** A room the plan may take away: never let, no history of any kind, nothing open. */
function roomIsBlank(room) {
  return room.units.every((u) => !u.leaseId && u.status !== 'occupied'
    && !db.leases.some((l) => l.unitId === u.id)
    && !db.maintenance.some((m) => m.unitId === u.id)
    && !(db.expenses || []).some((e) => e.unitId === u.id));
}

export async function getBuildingPlan(buildingId) {
  await latency(30);
  const building = requireLive(byId(db.buildings, buildingId), 'Building');
  scopeProperty(building.propertyId);
  const variants = liveVariantsOf(building.propertyId);
  const floors = liveFloorsOf(building.id).sort((a, b) => a.level - b.level);
  return clone({
    columns: variants.map((v) => ({ key: v.id, label: v.name, beds: v.bedSpaces || 0 })),
    floors: floors.map((f) => {
      const rooms = roomsOnFloor(f.id);
      const counts = {}; const removable = {};
      for (const v of variants) {
        const mine = rooms.filter((r) => r.variantId === v.id);
        counts[v.id] = mine.length;
        removable[v.id] = mine.filter(roomIsBlank).length;
      }
      return { id: f.id, level: f.level, name: f.name, counts, removable, other: rooms.filter((r) => !variants.some((v) => v.id === r.variantId)).length };
    }),
  });
}

/**
 * input: { name, code?, description?, floors?, floorPlan? }. With floors and
 * floorPlan the building is reshaped like a new one: floors are added above
 * the top floor or the top ones taken away, and each floor gets or loses
 * rooms of each variant to match the plan. Only blank rooms (never let, no
 * history) are taken away, newest first; anything else is refused with a
 * reason before any change is made.
 */
export async function updateBuilding(buildingId, input) {
  await latency(180);
  const building = requireLive(byId(db.buildings, buildingId), 'Building');
  const property = scopeProperty(building.propertyId);
  const fields = buildingFields(property, input, building);

  const reshape = input.floors !== undefined && input.floors !== '';
  const steps = { add: [], remove: [], newFloors: 0, dropFloors: [] };
  if (reshape) {
    const target = optionalNumber(input.floors, { field: 'floors', label: 'Floors', min: 0, max: 40, integer: true }) ?? 0;
    const floors = liveFloorsOf(building.id).sort((a, b) => a.level - b.level);
    const variants = liveVariantsOf(property.id);
    const plan = Array.isArray(input.floorPlan) && variants.length
      ? floorPlanOf(input.floorPlan.map((row) => variants.map((v) => row?.[v.id] ?? 0)), target, variants.length)
      : null;
    const topLevel = floors.length ? floors.at(-1).level : -1;
    steps.newFloors = Math.max(0, target - floors.length);
    for (let i = 0; i < Math.max(target, floors.length); i += 1) {
      const floor = floors[i] || null;
      const name = floor?.name || defaultFloorName(topLevel + 1 + (i - floors.length), Math.max(target, 2));
      const rooms = floor ? roomsOnFloor(floor.id) : [];
      if (i >= target) {
        // A floor taken away must be emptied: every room on it blank.
        const kept = rooms.filter((r) => !roomIsBlank(r));
        if (kept.length) fail(`${name} can’t be taken away: ${kept.length === 1 ? `room ${kept[0].key} has` : `${kept.length} of its rooms have`} tenants or history. Delete ${kept.length === 1 ? 'it' : 'them'} from the room’s page first, or keep the floor.`, 'floors');
        if (db.units.some((u) => u.floorId === floor.id && u.archivedAt)) fail(`${name} has archived rooms. Restore or delete them first, or keep the floor.`, 'floors');
        steps.remove.push(...rooms);
        steps.dropFloors.push(floor);
        continue;
      }
      if (!plan) continue;
      variants.forEach((v, c) => {
        const mine = rooms.filter((r) => r.variantId === v.id);
        const want = plan[i][c];
        if (want > mine.length) steps.add.push({ index: i, variant: v, count: want - mine.length });
        if (want < mine.length) {
          const blank = mine.filter(roomIsBlank).sort((a, b) => b.key.localeCompare(a.key, undefined, { numeric: true }));
          const less = mine.length - want;
          if (blank.length < less) {
            fail(`${name}: only ${blank.length} of the ${mine.length} “${v.name}” rooms can be taken away. The others have tenants or history: delete them from the room’s page if you mean to.`, 'floorPlan');
          }
          steps.remove.push(...blank.slice(0, less));
        }
      });
    }
    const adding = steps.add.reduce((n, s) => n + s.count, 0);
    if (adding > 400) fail('Add at most 400 rooms or units at once.', 'floorPlan');
  }

  // Everything checked: apply.
  Object.assign(building, fields);
  let created = 0;
  let removed = 0;
  if (reshape) {
    const removeIds = new Set(steps.remove.flatMap((r) => r.units.map((u) => u.id)));
    removed = steps.remove.length;
    for (let i = db.units.length - 1; i >= 0; i -= 1) if (removeIds.has(db.units[i].id)) db.units.splice(i, 1);
    for (let i = db.activities.length - 1; i >= 0; i -= 1) if (removeIds.has(db.activities[i].unitId)) db.activities.splice(i, 1);
    const dropIds = new Set(steps.dropFloors.map((f) => f.id));
    for (let i = db.floors.length - 1; i >= 0; i -= 1) if (dropIds.has(db.floors[i].id)) db.floors.splice(i, 1);
    const floors = liveFloorsOf(building.id).sort((a, b) => a.level - b.level);
    const total = floors.length + steps.newFloors;
    let level = floors.length ? floors.at(-1).level : -1;
    for (let n = 0; n < steps.newFloors; n += 1) {
      level += 1;
      floors.push(addFloorRecord(building, { level, name: defaultFloorName(level, Math.max(total, 2)) }));
    }
    for (const s of steps.add) created += addUnitsToFloor(floors[s.index], building, { count: s.count, ...unitSpecFromVariant(s.variant) });
  }
  const changes = [
    steps.newFloors ? `${steps.newFloors} ${steps.newFloors === 1 ? 'floor' : 'floors'} added` : '',
    steps.dropFloors.length ? `${steps.dropFloors.length} ${steps.dropFloors.length === 1 ? 'floor' : 'floors'} taken away` : '',
    created ? `${created} ${created === 1 ? 'unit' : 'units'} added` : '',
    removed ? `${removed} empty ${removed === 1 ? 'room' : 'rooms'} taken away` : '',
  ].filter(Boolean);
  logActivity({ organisationId: property.organisationId, propertyId: property.id, type: 'structure', title: 'Building updated', detail: `${building.name}${changes.length ? ` · ${changes.join(', ')}` : ''}` });
  commit({ type: 'building:updated', id: buildingId });
  return clone({ ...building, unitsCreated: created, roomsRemoved: removed, floorsAdded: steps.newFloors, floorsRemoved: steps.dropFloors.length });
}

export async function archiveBuilding(buildingId) {
  await latency(200);
  const building = requireLive(byId(db.buildings, buildingId), 'Building');
  const units = db.units.filter((u) => u.buildingId === buildingId && isLive(u));
  const blocker = occupiedBlocker(units, 'This building');
  if (blocker) fail(blocker);
  const at = new Date().toISOString();
  building.archivedAt = at;
  db.floors.filter((f) => f.buildingId === buildingId && isLive(f)).forEach((f) => Object.assign(f, { archivedAt: at, archivedWith: buildingId }));
  units.forEach((u) => Object.assign(u, { archivedAt: at, archivedWith: buildingId }));
  logActivity({ organisationId: building.organisationId, propertyId: building.propertyId, type: 'archive', title: 'Building archived', detail: `${building.name}${units.length ? ` · with ${units.length} vacant ${units.length === 1 ? 'unit' : 'units'}` : ''}` });
  commit({ type: 'building:archived', id: buildingId });
  return { archivedUnits: units.length };
}

function assertLabelsFree(propertyId, units) {
  const live = new Set(liveUnitsOf(propertyId).map((u) => u.label.toLowerCase()));
  const clash = units.find((u) => live.has(u.label.toLowerCase()));
  if (clash) fail(`${unitName(clash.label)} would clash with a live unit of the same name. Rename or archive that unit first.`);
}

export async function restoreBuilding(buildingId) {
  await latency(160);
  const building = byId(db.buildings, buildingId);
  if (!building?.archivedAt) fail('Building not found in the archive.');
  requireLive(scopeProperty(building.propertyId), 'Property');
  const siblings = liveBuildingsOf(building.propertyId);
  if (siblings.some((b) => b.code === building.code)) fail(`Building code ${building.code} is now used by another building. Edit that building first.`);
  const units = db.units.filter((u) => u.archivedWith === buildingId);
  assertLabelsFree(building.propertyId, units);
  building.archivedAt = null;
  db.floors.filter((f) => f.archivedWith === buildingId).forEach((f) => Object.assign(f, { archivedAt: null, archivedWith: null }));
  units.forEach((u) => Object.assign(u, { archivedAt: null, archivedWith: null }));
  logActivity({ organisationId: building.organisationId, propertyId: building.propertyId, type: 'structure', title: 'Building restored', detail: building.name });
  commit({ type: 'building:restored', id: buildingId });
  return clone(building);
}

/* ---------------------------------------------------------------------- */
/* Floors                                                                  */
/* ---------------------------------------------------------------------- */

function addFloorRecord(building, { level, name }) {
  const floor = {
    id: newId('flr'), organisationId: building.organisationId, buildingId: building.id, propertyId: building.propertyId,
    level, name, archivedAt: null, archivedWith: null,
  };
  db.floors.push(floor);
  return floor;
}

function floorFields(building, input, existing = null) {
  const level = optionalNumber(input.level, { field: 'level', label: 'Level', min: -5, max: 99, integer: true });
  if (level === null) fail('Enter the floor level (0 for ground, -1 for basement).', 'level');
  if (liveFloorsOf(building.id).some((f) => f.level === level && f.id !== existing?.id)) {
    fail(`${building.name} already has a floor at level ${level}.`, 'level');
  }
  const name = text(input.name) || defaultFloorName(level);
  return { level, name: name.slice(0, 60) };
}

const levelCode = (level) => (level === 0 ? 'G' : level < 0 ? `B${-level}` : String(level));

/** A floor plan: `floors` rows of `columns` whole numbers (0–60 rooms each). Missing rows or cells are 0. */
function floorPlanOf(raw, floors, columns) {
  return Array.from({ length: floors }, (_f, level) => Array.from({ length: columns }, (_c, i) => {
    const value = raw[level]?.[i];
    if (value === '' || value == null) return 0;
    const n = Number(value);
    if (!Number.isInteger(n) || n < 0 || n > 60) fail(`${defaultFloorName(level, floors)}: rooms must be whole numbers from 0 to 60.`, 'floorPlan');
    return n;
  }));
}

/* Beds let separately: a room with bedSpaces > 1 becomes one unit per bed
 * (A-101-A, A-101-B …), grouped by `room`. Each bed takes its own lease,
 * rent schedule and receipts, under the same rules as any room. */
export const BED_LETTERS = 'ABCDEFGHJKLMNPQRSTUV';
const roomOf = (u) => u.room || u.label;

/** Add one room at `label`: a single unit, or one unit per bed. Returns the units created. */
function addRoomRecords(property, label, { bedSpaces, ...spec }) {
  const beds = Number(bedSpaces) > 1 ? Math.min(Number(bedSpaces), BED_LETTERS.length) : 0;
  if (!beds) { addUnitRecord(property, { ...spec, label }); return 1; }
  for (let i = 0; i < beds; i += 1) addUnitRecord(property, { ...spec, label: `${label}-${BED_LETTERS[i]}`, room: label, bed: BED_LETTERS[i] });
  return beds;
}

/** spec: { unitType, rent, rentFrequency } or a full unit spec from a variant (with `type`). Returns the units created. */
function addUnitsToFloor(floor, building, { count, unitType, ...spec }) {
  const property = byId(db.properties, floor.propertyId);
  const { labels } = planLabels(property, { floorId: floor.id, variantId: spec.variantId, unitType: spec.type || unitType, count });
  let made = 0;
  for (const label of labels) made += addRoomRecords(property, label, { type: unitType, ...spec, buildingId: building.id, floorId: floor.id });
  return made;
}

/**
 * Names for new units at a placement, continuing the pattern of the units
 * already there. Priority: the last unit of the same variant in that place,
 * then the last unit there, then (for an empty floor) the building's other
 * floors re-based to this level (A-104 → A-201), then the default scheme
 * (A-G01 on floors, R-01 / A-01 … directly under the property).
 * placement: { floorId } | { buildingId, level } (a floor not created yet) | {} (directly under the property)
 */
function planLabels(property, { buildingId = null, floorId = null, level = null, variantId = null, unitType = null, count = 1 }) {
  // Beds share their room's name: number rooms, not beds.
  const live = liveUnitsOf(property.id);
  const rooms = new Map();
  for (const u of live) if (!rooms.has(roomOf(u))) rooms.set(roomOf(u), { ...u, label: roomOf(u) });
  const all = [...rooms.values()];
  const floor = floorId ? byId(db.floors, floorId) : null;
  const bId = floor ? floor.buildingId : buildingId || null;
  const building = bId ? byId(db.buildings, bId) : null;
  const lvl = floor ? floor.level : Number(level);
  const scope = all.filter((u) => (floor ? u.floorId === floor.id : building ? false : !u.buildingId));
  const latest = (list) => [...list].sort(latestFirst)[0] || null;

  let ref = (variantId && latest(scope.filter((u) => u.variantId === variantId))) || latest(scope);
  let peers = scope;
  let start = '';
  if (!ref && building && Number.isFinite(lvl)) {
    const others = all.filter((u) => u.buildingId === building.id && u.floorId);
    // Reference: the floor nearest this level (prefer one below), its latest unit.
    const levelOf = (u) => byId(db.floors, u.floorId)?.level ?? 0;
    const distance = (u) => Math.abs(levelOf(u) - lvl) + (levelOf(u) > lvl ? 0.5 : 0);
    const nearest = (list) => {
      if (!list.length) return null;
      const best = Math.min(...list.map(distance));
      return latest(list.filter((u) => distance(u) === best));
    };
    const other = (variantId && nearest(others.filter((u) => u.variantId === variantId))) || nearest(others);
    if (other) {
      // Level-coded numbers move to this floor (A-104 → A-201); others carry on
      // the building's count (Room 14 → Room 15).
      start = shiftToLevel(other.label, byId(db.floors, other.floorId)?.level, lvl) || '';
      ref = other;
      peers = others;
    }
  }
  const prefix = { room: 'R', selfContained: 'SC', chamberHall: 'CH', house: 'H', office: 'O', shop: 'S', storage: 'ST', apartment: 'A' }[unitType] || 'U';
  const fallback = property.type === 'townhouses' && (unitType || 'house') === 'house' ? (n) => `House ${n}` : building && Number.isFinite(lvl)
    ? (n) => `${building.code}-${levelCode(lvl)}${String(n).padStart(2, '0')}`
    : (n) => `${prefix}-${String(n).padStart(2, '0')}`;
  const labels = suggestLabels({
    template: start ? '' : ref?.label || '',
    start,
    peers: peers.map((u) => u.label),
    taken: [...live.map((u) => u.label), ...all.map((u) => u.label)],
    count,
    fallback,
  });
  return { labels, basedOn: ref ? ref.label : null };
}

/**
 * Suggested names for `count` new units at a placement (see planLabels).
 * input: { buildingId?, floorId?, level?, variantId?, unitType?, count? }
 * Returns { labels, basedOn } (basedOn: the label whose pattern is continued, or null).
 */
export async function suggestUnitLabels(propertyId, input = {}) {
  await latency(0);
  const property = scopeProperty(propertyId);
  const count = Math.min(Math.max(1, Math.floor(Number(input.count) || 1)), 200);
  return clone(planLabels(property, { ...input, count }));
}

/** input: { buildingId, level, name?, units?, variantId? } or, without a variant, { unitType?, rent?, rentFrequency?, bedSpaces? } */
export async function createFloor(input) {
  await latency(200);
  const building = requireLive(byId(db.buildings, input.buildingId), 'Building');
  const property = requireLive(scopeProperty(building.propertyId), 'Property');
  const fields = floorFields(building, input);
  const count = optionalNumber(input.units, { field: 'units', label: 'Units to add', min: 0, max: 60, integer: true }) ?? 0;
  const unitType = UNIT_TYPES[input.unitType] ? input.unitType : PROPERTY_TYPES[property.type].defaultUnit;
  const rent = pricesLocked() ? 0 : optionalNumber(input.rent, { field: 'rent', label: 'Rent', min: 0, max: 10_000_000 }) ?? 0;
  const variant = text(input.variantId) ? requireLive(byId(db.variants, text(input.variantId)), 'Variant') : null;
  if (variant && variant.propertyId !== property.id) fail('Choose a variant of this property.', 'variantId');
  const rentFrequency = !pricesLocked() && RENT_FREQUENCIES[input.rentFrequency] ? input.rentFrequency : 'monthly';

  const floor = addFloorRecord(building, fields);
  const bedSpaces = variant ? null : bedSpacesOf(input); // rooms let by the bed
  const gender = HOSTEL_GENDERS[input.gender] ? input.gender : ''; // hostels: the floor's rooms for girls / boys / mixed
  const made = !count ? 0 : addUnitsToFloor(floor, building, variant ? { count, ...unitSpecFromVariant(variant), gender } : { count, unitType, rent, rentFrequency, bedSpaces, gender });
  logActivity({ organisationId: property.organisationId, propertyId: property.id, type: 'structure', title: 'Floor added', detail: `${building.name} · ${floor.name}${made ? ` · ${made} ${made === 1 ? 'unit' : 'units'}` : ''}` });
  commit({ type: 'floor:created', id: floor.id });
  return clone({ ...floor, unitsCreated: made });
}

/** input: { buildingId, level, name } — changing buildingId moves the floor and its units. */
/**
 * Copy a floor upwards: create `copies` new floors above the building's top
 * floor, each with the same rooms as this one (same kind, variant, size and
 * beds; rent as on this floor, or the variant's for anyone but the CEO).
 * New rooms are numbered for their floor (A-104 → A-204) and start vacant.
 * input: { copies } (1–40)
 */
export async function copyFloor(floorId, input) {
  await latency(220);
  const floor = requireLive(byId(db.floors, floorId), 'Floor');
  const building = requireLive(byId(db.buildings, floor.buildingId), 'Building');
  const property = requireLive(scopeProperty(floor.propertyId), 'Property');
  const copies = optionalNumber(input.copies, { field: 'copies', label: 'Floors', min: 1, max: 40, integer: true });
  if (!copies) fail('Enter how many floors to create, from 1 to 40.', 'copies');
  const units = db.units.filter((u) => u.floorId === floorId && isLive(u)).sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));
  if (!units.length) fail(`${floor.name} has no rooms or units to copy yet.`);
  const rooms = [];
  for (const u of units) {
    const room = rooms.find((r) => r.key === roomOf(u));
    if (room) { room.beds += u.room ? 1 : 0; continue; }
    const variant = u.variantId ? byId(db.variants, u.variantId) : null;
    rooms.push({
      key: roomOf(u),
      beds: u.room ? 1 : 0,
      spec: {
        type: u.type, bedrooms: u.bedrooms, bathrooms: u.bathrooms, sizeSqm: u.sizeSqm,
        rent: pricesLocked() ? variant?.rent ?? 0 : u.rent, rentFrequency: pricesLocked() ? variant?.rentFrequency || 'monthly' : u.rentFrequency,
        furnishing: u.furnishing, amenities: [...(u.amenities || [])], images: [...(u.images || [])], variantId: variant && isLive(variant) ? variant.id : null, gender: genderLocked() ? '' : u.gender || '',
      },
    });
  }
  const top = Math.max(...liveFloorsOf(building.id).map((f) => f.level));
  if (top + copies > 99) fail(`${building.name} can have floors up to level 99.`, 'copies');
  const total = rooms.reduce((n, r) => n + Math.max(1, r.beds), 0) * copies;
  if (total > 1000) fail('That would create more than 1,000 rooms and beds at once. Copy fewer floors.', 'copies');
  let made = 0;
  for (let c = 1; c <= copies; c += 1) {
    const level = top + c;
    const target = addFloorRecord(building, { level, name: defaultFloorName(level) });
    for (const room of rooms) {
      const [label] = planLabels(property, { floorId: target.id, variantId: room.spec.variantId, unitType: room.spec.type, count: 1 }).labels;
      made += addRoomRecords(property, label, { ...room.spec, bedSpaces: room.beds > 1 ? room.beds : null, buildingId: building.id, floorId: target.id });
    }
  }
  logActivity({ organisationId: property.organisationId, propertyId: property.id, type: 'structure', title: 'Floor copied', detail: `${building.name} · ${floor.name} → ${copies} new ${copies === 1 ? 'floor' : 'floors'} · ${made} ${made === 1 ? 'unit' : 'units'}` });
  commit({ type: 'floor:copied', id: floorId });
  return { floorsCreated: copies, unitsCreated: made };
}

export async function updateFloor(floorId, input) {
  await latency(180);
  const floor = requireLive(byId(db.floors, floorId), 'Floor');
  const target = requireLive(byId(db.buildings, input.buildingId || floor.buildingId), 'Building');
  if (target.propertyId !== floor.propertyId) fail('A floor can only move between buildings of the same property.', 'buildingId');
  const fields = floorFields(target, input, floor);
  const moved = target.id !== floor.buildingId;
  const from = byId(db.buildings, floor.buildingId);
  Object.assign(floor, fields, { buildingId: target.id });
  if (moved) db.units.filter((u) => u.floorId === floorId).forEach((u) => { u.buildingId = target.id; });
  logActivity({
    organisationId: floor.organisationId, propertyId: floor.propertyId, type: 'structure',
    title: moved ? 'Floor moved' : 'Floor updated', detail: moved ? `${floor.name} · ${from?.name} → ${target.name}` : `${target.name} · ${floor.name}`,
  });
  commit({ type: 'floor:updated', id: floorId });
  return clone(floor);
}

export async function archiveFloor(floorId) {
  await latency(200);
  const floor = requireLive(byId(db.floors, floorId), 'Floor');
  const units = db.units.filter((u) => u.floorId === floorId && isLive(u));
  const blocker = occupiedBlocker(units, 'This floor');
  if (blocker) fail(blocker);
  const at = new Date().toISOString();
  floor.archivedAt = at;
  floor.archivedWith = null;
  units.forEach((u) => Object.assign(u, { archivedAt: at, archivedWith: floorId }));
  const building = byId(db.buildings, floor.buildingId);
  logActivity({ organisationId: floor.organisationId, propertyId: floor.propertyId, type: 'archive', title: 'Floor archived', detail: `${building?.name} · ${floor.name}${units.length ? ` · with ${units.length} vacant ${units.length === 1 ? 'unit' : 'units'}` : ''}` });
  commit({ type: 'floor:archived', id: floorId });
  return { archivedUnits: units.length };
}

export async function restoreFloor(floorId) {
  await latency(160);
  const floor = byId(db.floors, floorId);
  if (!floor?.archivedAt) fail('Floor not found in the archive.');
  const building = requireLive(byId(db.buildings, floor.buildingId), 'Its building');
  if (liveFloorsOf(building.id).some((f) => f.level === floor.level)) fail(`${building.name} now has another floor at level ${floor.level}. Change that floor’s level first.`);
  const units = db.units.filter((u) => u.archivedWith === floorId);
  assertLabelsFree(floor.propertyId, units);
  Object.assign(floor, { archivedAt: null, archivedWith: null });
  units.forEach((u) => Object.assign(u, { archivedAt: null, archivedWith: null }));
  logActivity({ organisationId: floor.organisationId, propertyId: floor.propertyId, type: 'structure', title: 'Floor restored', detail: `${building.name} · ${floor.name}` });
  commit({ type: 'floor:restored', id: floorId });
  return clone(floor);
}

/* ---------------------------------------------------------------------- */
/* Rooms & units                                                           */
/* ---------------------------------------------------------------------- */

function addUnitRecord(property, input) {
  // A second part of a house: it is no longer let whole.
  const whole = liveUnitsOf(property.id).find((u) => isWhole(u.label));
  if (whole) whole.label = 'Main house';
  const unit = {
    id: newId('unit'),
    organisationId: property.organisationId,
    propertyId: property.id,
    buildingId: input.buildingId || null,
    floorId: input.floorId || null,
    label: input.label,
    type: input.type,
    bedrooms: input.bedrooms ?? null,
    bathrooms: input.bathrooms ?? null,
    sizeSqm: input.sizeSqm ?? null,
    rent: input.rent ?? 0,
    rentFrequency: input.rentFrequency || 'monthly',
    status: input.status || 'vacant',
    furnishing: input.furnishing || 'unfurnished',
    amenities: input.amenities || [],
    images: input.images || [],
    description: input.description || '',
    tenantId: null,
    variantId: input.variantId || null,
    room: input.room || null,
    bed: input.bed || null,
    gender: HOSTEL_GENDERS[input.gender] && !genderLocked() ? input.gender : '',
    ...(input.owner ? { owner: input.owner, ownerPhone: input.ownerPhone || '', ownerEmail: input.ownerEmail || '', managementFeePct: input.managementFeePct ?? null } : {}),
    leaseId: null,
    createdAt: new Date().toISOString(),
    archivedAt: null,
    archivedWith: null,
  };
  db.units.push(unit);
  return unit;
}

function nextDirectLabel(propertyId, type) {
  const prefix = { room: 'R', selfContained: 'SC', chamberHall: 'CH', house: 'H', office: 'O', shop: 'S', storage: 'ST', apartment: 'A' }[type] || 'U';
  const used = new Set(liveUnitsOf(propertyId).map((u) => u.label.toLowerCase()));
  for (let n = 1; n < 9999; n += 1) {
    const label = `${prefix}-${String(n).padStart(2, '0')}`;
    if (!used.has(label.toLowerCase())) return label;
  }
  return `${prefix}-${Date.now()}`;
}

function placement(property, input) {
  const buildingId = text(input.buildingId);
  if (!buildingId) return { buildingId: null, floorId: null };
  const building = requireLive(byId(db.buildings, buildingId), 'Building');
  if (building.propertyId !== property.id) fail('Choose a building in this property.', 'buildingId');
  const floor = requireLive(byId(db.floors, text(input.floorId)), 'Floor');
  if (floor.buildingId !== building.id) fail('Choose a floor of the selected building.', 'floorId');
  return { buildingId, floorId: floor.id };
}

function unitFields(property, input, existing = null) {
  const label = text(input.label);
  if (!label) fail('Give the room or unit a name or number.', 'label');
  if (label.length > 24) fail('Keep the name under 24 characters.', 'label');
  if (liveUnitsOf(property.id).some((u) => u.id !== existing?.id && u.label.toLowerCase() === label.toLowerCase())) {
    fail(`${label} is already used in this property.`, 'label');
  }
  if (!UNIT_TYPES[input.type]) fail('Choose a category.', 'type');
  if (pricesLocked()) {
    const from = existing || byId(db.variants, text(input.variantId)) || null;
    input = { ...input, rent: from?.rent ?? 0, rentFrequency: from?.rentFrequency || 'monthly' };
  }
  const rent = optionalNumber(input.rent, { field: 'rent', label: 'Rent', min: 0, max: 10_000_000 });
  if (rent === null) fail('Enter the rent (0 if not yet set).', 'rent');
  if (!RENT_FREQUENCIES[input.rentFrequency]) fail('Choose how often rent is charged.', 'rentFrequency');

  let { status } = input;
  if (existing?.leaseId || existing?.status === 'occupied') status = existing.status; // set by the lease
  else if (!SETTABLE_UNIT_STATUSES.includes(status)) fail('Choose an availability status.', 'status');
  if (existing && status !== 'maintenance') {
    const issue = db.maintenance.find((m) => m.unitId === existing.id && m.blocksOccupancy && m.status !== 'resolved');
    if (issue) fail(`This unit is out of service until “${issue.title}” is resolved. Resolve the issue, or mark it as not affecting readiness, first.`, 'status');
  }

  const variantId = text(input.variantId) || null;
  if (variantId) {
    const variant = byId(db.variants, variantId);
    if (!variant || variant.propertyId !== property.id) fail('Choose a variant of this property.', 'variantId');
    if (variant.archivedAt && variant.id !== existing?.variantId) fail('That variant is archived. Restore it first.', 'variantId');
  }
  const images = (Array.isArray(input.images) ? input.images : []).slice(0, 6).map((img) => cleanImage(img, 'images')).filter(Boolean);
  return {
    label,
    variantId,
    type: input.type,
    ...placement(property, input),
    bedrooms: optionalNumber(input.bedrooms, { field: 'bedrooms', label: 'Bedrooms', min: 0, max: 20, integer: true }),
    bathrooms: optionalNumber(input.bathrooms, { field: 'bathrooms', label: 'Bathrooms', min: 0, max: 20, half: true }),
    sizeSqm: optionalNumber(input.sizeSqm, { field: 'sizeSqm', label: 'Size', min: 1, max: 100000 }),
    rent,
    rentFrequency: input.rentFrequency,
    status,
    furnishing: FURNISHING[input.furnishing] ? input.furnishing : 'unfurnished',
    amenities: [...new Set((Array.isArray(input.amenities) ? input.amenities : []).map(text).filter(Boolean))].slice(0, 20),
    images,
    description: text(input.description).slice(0, 600),
    gender: unitGender(input, existing),
    ...houseOwner(property, input, existing),
  };
}

/* ---------------------------------------------------------------------- */
/* Estates: houses by phase or street, each with its own owner if need be  */
/* ---------------------------------------------------------------------- */

/**
 * A house in an estate may belong to someone other than the estate's owner.
 * input.houseOwner: 'own' (with owner, ownerPhone, ownerEmail, managementFeePct)
 * or 'estate'. Left out: unchanged.
 */
function houseOwner(property, input, existing = null) {
  if (property.type !== 'townhouses' || !['own', 'estate'].includes(input.houseOwner)) return {};
  if (input.houseOwner === 'estate') return existing?.owner ? { owner: '', ownerPhone: '', ownerEmail: '', managementFeePct: null } : {};
  const owner = text(input.owner).slice(0, 120);
  if (!owner) fail('Enter the owner’s name.', 'owner');
  const ownerPhone = text(input.ownerPhone).replace(/[\s-]/g, '');
  if (ownerPhone && !GH_PHONE.test(ownerPhone)) fail('Enter a Ghana number, e.g. 024 412 3456 or +233 24 412 3456.', 'ownerPhone');
  const ownerEmail = text(input.ownerEmail);
  if (ownerEmail && !EMAIL.test(ownerEmail)) fail('Enter a valid email address.', 'ownerEmail');
  return { owner, ownerPhone, ownerEmail, managementFeePct: optionalNumber(input.managementFeePct, { field: 'managementFeePct', label: 'Management fee', min: 0, max: 50 }) };
}

/** "2" → "Phase 2"; anything else as typed. */
const phaseName = (v) => { const t = text(v).replace(/\s+/g, ' ').slice(0, 60); return /^\d+$/.test(t) ? `Phase ${t}` : t; };

/** The houses of a new estate, checked in full before anything is saved. */
function estatePlan(rows, kinds) {
  const used = new Set();
  let total = 0;
  const plan = (Array.isArray(rows) ? rows : []).slice(0, 40).map((row, i) => {
    const at = `houses.${i}.numbers`;
    const { labels, problem } = parseHouseNumbers(row.numbers);
    if (problem) fail(problem, at);
    const again = labels.find((l) => used.has(l.toLowerCase()));
    if (again) fail(`${again} is already in the estate. If two phases both have it, add the phase, e.g. “P2-${again.replace(/^House /, '')}”.`, at);
    labels.forEach((l) => used.add(l.toLowerCase()));
    total += labels.length;
    const variant = Number(row.variant) || 0;
    return { phase: phaseName(row.phase), labels, variant: variant >= 0 && variant < kinds ? variant : 0 };
  }).filter((h) => h.phase || h.labels.length);
  if (total > 400) fail('Create at most 400 houses at once.', 'houses.0.numbers');
  const short = plan.find((h) => h.phase.length === 1);
  if (short) fail('Write the phase or street in full, e.g. Phase 2.', 'houses.0.phase');
  return plan;
}

/** A phase or street: kept as a building with a single level, which people never see. */
function addPhase(property, name) {
  const building = addBuildingRecord(property, buildingFields(property, { name }));
  addFloorRecord(building, { level: 0, name: defaultFloorName(0, 1) });
  return building;
}

/** Where a house in this phase sits (null: directly in the estate). */
function phasePlace(building) {
  if (!building) return { buildingId: null, floorId: null };
  const floor = liveFloorsOf(building.id)[0] || addFloorRecord(building, { level: 0, name: defaultFloorName(0, 1) });
  return { buildingId: building.id, floorId: floor.id };
}

function addHouseRecords(property, labels, { bedSpaces: _beds, ...spec }, phase) {
  const place = labels.length ? phasePlace(phase) : {};
  for (const label of labels) addUnitRecord(property, { ...spec, label, ...place });
  return labels.length;
}

/** input.phaseId: '' (none), 'new' (with phase) or a building id. Nothing is saved here. */
function choosePhase(estate, input) {
  if (input.phaseId === 'new') {
    const name = phaseName(input.phase);
    if (!name) fail('Enter the phase or street.', 'phase');
    buildingFields(estate, { name }); // unique, long enough
    return () => addPhase(estate, name);
  }
  if (!text(input.phaseId)) return () => null;
  const phase = requireLive(byId(db.buildings, text(input.phaseId)), 'Phase');
  if (phase.propertyId !== estate.id) fail('Choose a phase of this estate.', 'phaseId');
  return () => phase;
}

const requireEstate = (property) => { if (property.type !== 'townhouses') fail(`${property.name} is not a gated estate.`, 'estateId'); return property; };

/**
 * Add houses to an estate. input: { numbers, phaseId, phase, variantId,
 * bedrooms, bathrooms, rent, rentFrequency, houseOwner, owner… }
 */
export async function addHouses(propertyId, input) {
  await latency(200);
  const estate = requireEstate(requireLive(scopeProperty(propertyId), 'Property'));
  const { labels, problem } = parseHouseNumbers(input.numbers);
  if (problem) fail(problem, 'numbers');
  if (!labels.length && input.phaseId !== 'new') fail('Enter the house numbers, e.g. 1-40 or 12, 14, 24B.', 'numbers');
  const used = new Set(liveUnitsOf(estate.id).flatMap((u) => [u.label, u.room]).filter(Boolean).map((l) => l.toLowerCase()));
  const clash = labels.filter((l) => used.has(l.toLowerCase()));
  if (clash.length) fail(`${clash.slice(0, 3).join(', ')}${clash.length > 3 ? ` and ${clash.length - 3} more` : ''} ${clash.length === 1 ? 'is' : 'are'} already in ${estate.name}. If another phase has the same number, add the phase, e.g. “P2-${clash[0].replace(/^House /, '')}”.`, 'numbers');
  const variant = text(input.variantId) ? requireLive(byId(db.variants, text(input.variantId)), 'Variant') : null;
  if (variant && variant.propertyId !== estate.id) fail('Choose a kind of house in this estate.', 'variantId');
  const base = variant ? unitSpecFromVariant(variant) : { type: 'house', rent: 0, rentFrequency: 'monthly' };
  const spec = {
    ...base,
    bedrooms: optionalNumber(input.bedrooms, { field: 'bedrooms', label: 'Bedrooms', min: 0, max: 20, integer: true }) ?? base.bedrooms,
    bathrooms: optionalNumber(input.bathrooms, { field: 'bathrooms', label: 'Bathrooms', min: 0, max: 20, half: true }) ?? base.bathrooms,
    ...(pricesLocked() ? {} : {
      rent: optionalNumber(input.rent, { field: 'rent', label: 'Rent', min: 0, max: 10_000_000 }) ?? base.rent,
      rentFrequency: RENT_FREQUENCIES[input.rentFrequency] ? input.rentFrequency : base.rentFrequency,
    }),
    ...houseOwner(estate, input),
  };
  const phase = choosePhase(estate, input)();
  const made = addHouseRecords(estate, labels, spec, phase);
  logActivity({
    organisationId: estate.organisationId, propertyId: estate.id, type: 'structure', title: made ? 'Houses added' : 'Phase added',
    detail: [phase?.name, made && (made === 1 ? labels[0] : `${made} houses (${labels[0]} to ${labels.at(-1)})`)].filter(Boolean).join(' · ') || estate.name,
  });
  commit({ type: 'unit:created', id: estate.id });
  return clone({ id: estate.id, name: estate.name, created: made, phase: phase?.name || '' });
}

// Everything that says which property it is about, and so moves with a house.
const MOVES_WITH_HOUSE = ['leases', 'charges', 'adjustments', 'payments', 'allocations', 'deposits', 'depositTransactions', 'expenses', 'followUps', 'maintenance', 'documents', 'activities'];

/**
 * Turn a standalone house into a house of an estate. Its unit keeps its id, so
 * the tenant, lease, rent, payments and repairs stay with it; the old, empty
 * property is archived. input: { estateId, phaseId, phase, number }
 */
export async function moveIntoEstate(propertyId, input) {
  await latency(260);
  const house = requireLive(scopeProperty(propertyId), 'Property');
  const live = liveUnitsOf(house.id);
  if (house.type !== 'house' || live.length !== 1 || live[0].room) fail('Only a standalone house let as one home can move into an estate.');
  const unit = live[0];
  if (!text(input.estateId)) fail('Choose the estate.', 'estateId');
  const estate = requireEstate(requireLive(scopeProperty(text(input.estateId), house.organisationId), 'Estate'));
  const label = houseLabel(input.number);
  if (!label) fail('Enter the house number.', 'number');
  if (label.length > 24) fail('Keep the house number under 24 characters.', 'number');
  if (liveUnitsOf(estate.id).some((u) => [u.label, u.room].some((l) => l?.toLowerCase() === label.toLowerCase()))) fail(`${label} is already in ${estate.name}.`, 'number');
  const place = phasePlace(choosePhase(estate, input)());

  const now = new Date().toISOString();
  // Parts archived earlier come along too, so their history isn't left behind.
  for (const u of db.units.filter((x) => x.propertyId === house.id)) Object.assign(u, { propertyId: estate.id, ...place, variantId: null, archivedWith: null, updatedAt: now });
  unit.label = label;
  const where = [house.address, house.gps].filter(Boolean).join(', ');
  unit.description = [unit.description, house.description, where && `Address: ${where}`].filter(Boolean).join('\n').slice(0, 600);
  if (!unit.images?.length && house.image && house.image !== DEFAULT_PROPERTY_PHOTO[house.type]) unit.images = [house.image];
  if (house.owner && house.owner.toLowerCase() !== String(estate.owner || '').toLowerCase()) {
    Object.assign(unit, { owner: house.owner, ownerPhone: house.ownerPhone || '', ownerEmail: house.ownerEmail || '', managementFeePct: house.managementFeePct ?? null });
  }
  for (const name of MOVES_WITH_HOUSE) {
    for (const r of db[name] || []) {
      if (r.propertyId !== house.id) continue;
      r.propertyId = estate.id;
      if (r.buildingId) r.buildingId = place.buildingId;
      if (r.floorId) r.floorId = place.floorId;
      // Costs and repairs of the whole property were this house's own.
      if (['expenses', 'maintenance', 'activities'].includes(name) && !r.unitId) r.unitId = unit.id;
      if (name === 'documents') r.name = `${label} · ${r.name}`.slice(0, 120);
    }
  }
  const links = `#/properties/${house.id}`;
  for (const n of db.notifications || []) if (String(n.href || '').startsWith(links)) n.href = n.href.replace(links, `#/properties/${estate.id}`);
  Object.assign(house, { archivedAt: now, updatedAt: now });
  logActivity({ organisationId: estate.organisationId, propertyId: estate.id, unitId: unit.id, type: 'unit', title: 'House moved into the estate', detail: `${house.name} is now ${label}` });
  logActivity({ organisationId: house.organisationId, propertyId: house.id, type: 'archive', title: 'Moved into an estate', detail: `${house.name} is now ${label}, ${estate.name}` });
  commit({ type: 'property:moved', id: house.id });
  return clone({ ...describeUnit(unit), estateId: estate.id, estateName: estate.name, houseName: house.name });
}

/** A hostel room's own gender ('' = as the hostel). Left out of the input: unchanged. */
function unitGender(input, existing = null) {
  if (!Object.hasOwn(input, 'gender') || genderLocked()) return existing?.gender || '';
  return HOSTEL_GENDERS[input.gender] ? input.gender : '';
}

/**
 * input: unit fields + { buildingId?, floorId? } (empty = directly under the
 * property) + optional bedSpaces: 2–20 makes the room that many beds, each
 * let on its own lease (label "201" → beds 201-A, 201-B …).
 */
export async function createUnit(propertyId, input) {
  await latency(220);
  const property = requireLive(scopeProperty(propertyId), 'Property');
  const fields = unitFields(property, input);
  const beds = bedSpacesOf(input);
  if (beds) {
    if (fields.label.length > 21) fail('Keep a room with beds under 22 characters (each bed adds “-A”, “-B” …).', 'label');
    const used = new Set(liveUnitsOf(property.id).flatMap((u) => [u.label, u.room].filter(Boolean).map((l) => l.toLowerCase())));
    const clash = Array.from({ length: beds }, (_b, i) => `${fields.label}-${BED_LETTERS[i]}`).find((l) => used.has(l.toLowerCase()));
    if (clash) fail(`${clash} is already used in this property.`, 'label');
  }
  const before = db.units.length;
  addRoomRecords(property, fields.label, { ...fields, bedSpaces: beds });
  const made = db.units.slice(before);
  const unit = made[0];
  logActivity({
    organisationId: property.organisationId, propertyId, unitId: unit.id, type: 'unit',
    title: beds ? `${UNIT_TYPES[unit.type].label} with ${beds} beds added` : `${UNIT_TYPES[unit.type].label} added`,
    detail: `${beds ? `Room ${fields.label}` : `${unitName(unit.label)}`} · ${placementOf(unit).placement}`,
  });
  commit({ type: 'unit:created', id: unit.id });
  return clone({ ...describeUnit(unit), unitsCreated: made.length, bedIds: made.filter((u) => u.room).map((u) => ({ id: u.id, bed: u.bed, label: u.label })) });
}

/**
 * Let an existing room by the bed: room "R-07" becomes beds R-07-A, R-07-B …
 * The room's own record becomes bed A and keeps everything attached to it
 * (a current tenant and lease, rent schedule, payments, history); the other
 * beds are new and vacant. input: { beds } (2–20)
 */
export async function splitIntoBeds(unitId, input) {
  await latency(200);
  const unit = requireLive(byId(db.units, unitId), 'Unit');
  const property = requireLive(scopeProperty(unit.propertyId), 'Property');
  if (unit.room) fail(`${unit.label} is already a bed in room ${unit.room}.`);
  const beds = optionalNumber(input.beds, { field: 'beds', label: 'Beds', min: 2, max: BED_LETTERS.length, integer: true });
  if (!beds) fail(`Enter how many beds, from 2 to ${BED_LETTERS.length}.`, 'beds');
  const room = unit.label;
  if (room.length > 21) fail('Shorten the room’s name first (under 22 characters): each bed adds “-A”, “-B” …', 'beds');
  const labels = Array.from({ length: beds }, (_b, i) => `${room}-${BED_LETTERS[i]}`);
  const used = new Set(liveUnitsOf(property.id).filter((u) => u.id !== unit.id).flatMap((u) => [u.label, u.room].filter(Boolean).map((l) => l.toLowerCase())));
  const clash = labels.find((l) => used.has(l.toLowerCase()));
  if (clash) fail(`${clash} is already used in this property. Rename that unit first.`, 'beds');
  const variant = unit.variantId ? byId(db.variants, unit.variantId) : null;
  // New beds: the room's rent per bed, or (for anyone but the CEO) the variant's.
  const rent = pricesLocked() ? variant?.rent ?? 0 : unit.rent;
  const rentFrequency = pricesLocked() ? variant?.rentFrequency || 'monthly' : unit.rentFrequency;
  Object.assign(unit, { label: labels[0], room, bed: BED_LETTERS[0], updatedAt: new Date().toISOString() });
  for (let i = 1; i < beds; i += 1) {
    addUnitRecord(property, {
      label: labels[i], room, bed: BED_LETTERS[i], type: unit.type, bedrooms: unit.bedrooms, bathrooms: unit.bathrooms, sizeSqm: unit.sizeSqm,
      rent, rentFrequency, furnishing: unit.furnishing, amenities: [...(unit.amenities || [])], images: [...(unit.images || [])],
      description: unit.description, variantId: unit.variantId, buildingId: unit.buildingId, floorId: unit.floorId, gender: unit.gender,
    });
  }
  logActivity({ organisationId: property.organisationId, propertyId: property.id, unitId, type: 'unit', title: 'Room let by the bed', detail: `Room ${room} → ${beds} beds (${labels[0]} to ${labels.at(-1)})` });
  commit({ type: 'unit:split', id: unitId });
  return clone({ ...describeUnit(unit), bedsCreated: beds - 1 });
}

/** "Z-01-2" → "Z-01": the name an older import numbered on for each extra person. */
const stripCopyNumber = (label) => String(label || '').replace(/-[1-9]\d?$/, '');

/**
 * Units that could join this one as beds of a single room: the property's other
 * ordinary units (not beds already), those that look like the same room first.
 */
export async function roomCandidates(unitId) {
  await latency(40);
  const unit = requireLive(byId(db.units, unitId), 'Unit');
  const pool = liveUnitsOf(unit.propertyId).filter((u) => !u.room && !u.archivedAt);
  // The room is the shared start of the numbered copies, when another unit shares it.
  const stem = stripCopyNumber(unit.label);
  const shared = stem !== unit.label && pool.some((u) => u.id !== unit.id && (u.label === stem || stripCopyNumber(u.label) === stem));
  const room = shared ? stem : unit.label;
  const same = (u) => u.label === room || stripCopyNumber(u.label) === room;
  const units = pool
    .map((u) => {
      const lease = u.leaseId ? byId(db.leases, u.leaseId) : null;
      const tenant = lease ? byId(db.tenants, lease.tenantId) : null;
      return { id: u.id, label: u.label, status: u.status, tenantName: tenant?.name || null, placement: placementOf(u).placement, suggested: u.id === unit.id || same(u) };
    })
    .sort((a, b) => Number(b.suggested) - Number(a.suggested) || a.label.localeCompare(b.label, undefined, { numeric: true }));
  return clone({ room, units });
}

/**
 * Put several separate units together as the beds of one room, e.g. four rooms
 * an older import made for four people sharing Z-01 become beds Z-01-A … D.
 * Every unit keeps its id, so its tenant, lease, rent, payments and history stay
 * with it. All move to the first unit's floor. input: { unitIds, room }
 */
export async function combineIntoRoom(unitId, input) {
  await latency(200);
  const first = requireLive(byId(db.units, unitId), 'Unit');
  const property = requireLive(scopeProperty(first.propertyId), 'Property');
  const ids = [...new Set([unitId, ...(Array.isArray(input.unitIds) ? input.unitIds : [])])];
  if (ids.length < 2) fail('Choose at least one more unit to put in this room.', 'unitIds');
  if (ids.length > BED_LETTERS.length) fail(`A room can hold up to ${BED_LETTERS.length} beds.`, 'unitIds');
  const units = ids.map((id) => {
    const u = byId(db.units, id);
    if (!u || u.archivedAt || u.propertyId !== property.id) fail('One of the chosen units is no longer in this property.', 'unitIds');
    if (u.room) fail(`${u.label} is already a bed in room ${u.room}.`, 'unitIds');
    return u;
  });
  const room = text(input.room).replace(/\s+/g, ' ');
  if (!room) fail('Enter the room’s name.', 'room');
  if (room.length > 21) fail('Keep the room’s name under 22 characters (each bed adds “-A”, “-B” …).', 'room');
  // Beds follow the units' own order: Z-01 → A, Z-01-2 → B …
  const ordered = [first, ...units.filter((u) => u.id !== first.id).sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }))];
  const labels = ordered.map((_u, i) => `${room}-${BED_LETTERS[i]}`);
  const chosen = new Set(ids);
  const used = new Set(liveUnitsOf(property.id).filter((u) => !chosen.has(u.id)).flatMap((u) => [u.label, u.room].filter(Boolean).map((l) => l.toLowerCase())));
  const clash = [room, ...labels].find((l) => used.has(l.toLowerCase()));
  if (clash) fail(`${clash} is already used in this property. Choose another name or rename that unit first.`, 'room');
  const at = new Date().toISOString();
  const was = ordered.map((u) => u.label);
  ordered.forEach((u, i) => Object.assign(u, {
    label: labels[i], room, bed: BED_LETTERS[i], buildingId: first.buildingId, floorId: first.floorId,
    gender: first.gender ?? u.gender, updatedAt: at,
  }));
  logActivity({ organisationId: property.organisationId, propertyId: property.id, unitId, type: 'unit', title: 'Units combined into one room', detail: `${was.join(', ')} → room ${room} with ${ordered.length} beds (${labels[0]} to ${labels.at(-1)})` });
  commit({ type: 'unit:combined', id: unitId });
  return clone({ ...describeUnit(first), beds: ordered.length, room });
}

export async function updateUnit(unitId, input) {
  await latency(200);
  const unit = requireLive(byId(db.units, unitId), 'Unit');
  const property = scopeProperty(unit.propertyId);
  const before = placementOf(unit).placement;
  Object.assign(unit, unitFields(property, input, unit), { updatedAt: new Date().toISOString() });
  // A room is for girls, boys or mixed as a whole: its other beds follow.
  if (unit.room) {
    for (const bed of liveUnitsOf(property.id)) if (bed.room === unit.room && bed.id !== unit.id) bed.gender = unit.gender;
  }
  const after = placementOf(unit).placement;
  logActivity({
    organisationId: property.organisationId, propertyId: property.id, unitId, type: 'unit',
    title: before !== after ? 'Unit moved' : 'Unit updated', detail: `${unitName(unit.label)}${before !== after ? ` · ${before} → ${after}` : ''}`,
  });
  commit({ type: 'unit:updated', id: unitId });
  return clone(describeUnit(unit));
}

/**
 * A room let by the bed, edited as a whole: name, category, placement,
 * specification, photos and who it is for apply to every bed. Rent is per
 * bed: blank keeps each bed's own. Each bed keeps its status and lease.
 * Renaming the room renames its beds (H-110-A → H-210-A).
 */
export async function updateRoom(propertyId, input) {
  await latency(60);
  const property = requireLive(scopeProperty(propertyId), 'Property');
  const room = text(input?.room);
  const beds = liveUnitsOf(property.id).filter((u) => u.room && u.room === room).sort((a, b) => a.bed.localeCompare(b.bed));
  if (!beds.length) fail('That room no longer exists.');
  const name = text(input.label) || room;
  if (name.length > 21) fail('Keep the room name under 22 characters.', 'label');
  if (name.toLowerCase() !== room.toLowerCase() && liveUnitsOf(property.id).some((u) => (u.room || u.label).toLowerCase() === name.toLowerCase() && u.room !== room)) {
    fail(`${name} is already used in this property.`, 'label');
  }
  const ids = new Set(beds.map((b) => b.id));
  const keepRent = input.rent === '' || input.rent == null;
  // Check every bed before changing any, so a bad value changes nothing.
  const updates = beds.map((bed) => {
    const label = `${name}-${bed.bed}`;
    if (liveUnitsOf(property.id).some((u) => !ids.has(u.id) && u.label.toLowerCase() === label.toLowerCase())) fail(`${label} is already used in this property.`, 'label');
    const fields = unitFields(property, {
      ...bed, ...input, label: bed.label, status: bed.status,
      rent: keepRent ? bed.rent : input.rent, rentFrequency: input.rentFrequency || bed.rentFrequency,
      images: Array.isArray(input.images) ? input.images : bed.images,
    }, bed);
    return [bed, { ...fields, label, room: name }];
  });
  const now = new Date().toISOString();
  for (const [bed, fields] of updates) Object.assign(bed, fields, { updatedAt: now });
  logActivity({
    organisationId: property.organisationId, propertyId: property.id, unitId: beds[0].id, type: 'unit',
    title: 'Room updated', detail: `Room ${room}${name !== room ? ` → ${name}` : ''} · ${beds.length} bed${beds.length === 1 ? '' : 's'}`,
  });
  commit({ type: 'unit:updated', id: beds[0].id });
  return { room: name, beds: beds.length, placement: placementOf(beds[0]).placement };
}

/**
 * Hostels: who a room is for. Set on one unit; a room let by the bed changes
 * for all of its beds. gender: 'female' | 'male' | 'mixed', or '' to follow the hostel.
 */
export async function setRoomGender(unitId, input) {
  await latency(60);
  const unit = requireLive(byId(db.units, unitId), 'Unit');
  const property = requireLive(scopeProperty(unit.propertyId), 'Property');
  if (!PROPERTY_TYPES[property.type]?.byBed) fail('Room gender applies to hostels only.');
  const gender = input?.gender ?? '';
  if (gender !== '' && !HOSTEL_GENDERS[gender]) fail('Choose girls, boys, mixed or the hostel’s setting.', 'gender');
  const units = unit.room ? liveUnitsOf(property.id).filter((u) => u.room === unit.room) : [unit];
  const now = new Date().toISOString();
  for (const u of units) Object.assign(u, { gender, updatedAt: now });
  const name = unit.room ? `Room ${unit.room}` : `${unitName(unit.label)}`;
  logActivity({
    organisationId: property.organisationId, propertyId: property.id, unitId, type: 'unit', title: 'Room gender changed',
    detail: `${name} · ${gender ? HOSTEL_GENDERS[gender].label : `as the hostel (${HOSTEL_GENDERS[property.gender]?.label || 'Mixed'})`}`,
  });
  commit({ type: 'unit:updated', id: unitId });
  return clone(describeUnit(unit));
}

/** Hostels: who the hostel is for ('female' | 'male' | 'mixed'). Rooms without their own setting follow it. */
export async function setHostelGender(propertyId, input) {
  await latency(60);
  const property = requireLive(scopeProperty(propertyId), 'Property');
  if (!PROPERTY_TYPES[property.type]?.byBed) fail('Gender applies to hostels only.');
  const gender = input?.gender;
  if (!HOSTEL_GENDERS[gender]) fail('Choose girls, boys or mixed.', 'gender');
  Object.assign(property, { gender, updatedAt: new Date().toISOString() });
  logActivity({ organisationId: property.organisationId, propertyId: property.id, type: 'property', title: 'Hostel gender changed', detail: `${property.name} · ${HOSTEL_GENDERS[gender].label}` });
  commit({ type: 'property:updated', id: property.id });
  return clone(describeProperty(property));
}

export async function archiveUnit(unitId) {
  await latency(180);
  const unit = requireLive(byId(db.units, unitId), 'Unit');
  if (unit.leaseId || unit.status === 'occupied') fail('This unit is let. Archive becomes available once the tenancy ends.');
  Object.assign(unit, { archivedAt: new Date().toISOString(), archivedWith: null });
  logActivity({ organisationId: unit.organisationId, propertyId: unit.propertyId, unitId, type: 'archive', title: 'Unit archived', detail: `${unitName(unit.label)}` });
  commit({ type: 'unit:archived', id: unitId });
  return clone(describeUnit(unit));
}

export async function restoreUnit(unitId) {
  await latency(160);
  const unit = byId(db.units, unitId);
  if (!unit?.archivedAt) fail('Unit not found in the archive.');
  requireLive(scopeProperty(unit.propertyId), 'Property');
  if (unit.archivedWith) fail('This unit was archived with its building or floor. Restore that instead.');
  if (unit.buildingId && (!isLive(byId(db.buildings, unit.buildingId)) || !isLive(byId(db.floors, unit.floorId)))) {
    // Its floor has gone; bring it back directly under the property instead.
    Object.assign(unit, { buildingId: null, floorId: null });
  }
  assertLabelsFree(unit.propertyId, [unit]);
  Object.assign(unit, { archivedAt: null, archivedWith: null });
  logActivity({ organisationId: unit.organisationId, propertyId: unit.propertyId, unitId, type: 'unit', title: 'Unit restored', detail: `${unitName(unit.label)} · ${placementOf(unit).placement}` });
  commit({ type: 'unit:restored', id: unitId });
  return clone(describeUnit(unit));
}

/* ---------------------------------------------------------------------- */
/* Variants: the unit types a property offers                              */
/* ---------------------------------------------------------------------- */
/*
 * A variant describes one kind of unit in a property ("2-bedroom apartment,
 * 2.5 baths, from US$1,850 to US$2,300 a month"). Units created from a
 * variant copy its specification and price, and keep a link to it. Each
 * unit can still differ afterwards (its own rent, furnishing, photos).
 */

const MAX_RENT = 10_000_000;

/*
 * Prices (each room or unit's rent, each variant's rent range, and how often
 * rent is charged) are set and changed by the CEO only. Anyone else may add
 * rooms and variants, but a new room takes its variant's price (or none),
 * a new variant starts unpriced, and existing prices stay as they are. The
 * server enforces the same (price_problem() in migration 0009).
 */
export const pricesLocked = () => isCloud && authorityOf(actor()) !== 'ceo';
/** Hostel gender: changed only by people whose access includes it (Team & access → Hostel gender). */
export const genderLocked = () => !can('gender', 'manage');

/** Beds let separately in each room (2–20), or null for a room let whole. */
function bedSpacesOf(input) {
  const n = optionalNumber(input.bedSpaces, { field: 'bedSpaces', label: 'Beds let separately', min: 1, max: BED_LETTERS.length, integer: true });
  return n > 1 ? n : null;
}

function variantFields(property, input, existing = null) {
  if (pricesLocked()) {
    input = { ...input, rent: existing?.rent ?? null, rentMax: existing?.rentMax ?? null, rentFrequency: existing?.rentFrequency || 'monthly' };
  }
  const name = text(input.name);
  if (name.length < 2) fail('Name the variant, e.g. "2-bedroom apartment".', 'name');
  if (name.length > 60) fail('Keep the name under 60 characters.', 'name');
  if (liveVariantsOf(property.id).some((v) => v.id !== existing?.id && v.name.toLowerCase() === name.toLowerCase())) {
    fail(`${property.name} already has a variant called "${name}".`, 'name');
  }
  if (!UNIT_TYPES[input.unitType]) fail('Choose a category.', 'unitType');
  const rent = optionalNumber(input.rent, { field: 'rent', label: 'Rent', min: 0, max: MAX_RENT });
  const rentMax = optionalNumber(input.rentMax, { field: 'rentMax', label: 'Upper rent', min: 0, max: MAX_RENT });
  if (rentMax !== null && rent === null) fail('Enter the starting rent before an upper rent.', 'rent');
  if (rentMax !== null && rentMax < rent) fail('The upper rent must be at least the starting rent.', 'rentMax');
  if (!RENT_FREQUENCIES[input.rentFrequency]) fail('Choose how often rent is charged.', 'rentFrequency');
  return {
    name,
    unitType: input.unitType,
    bedrooms: optionalNumber(input.bedrooms, { field: 'bedrooms', label: 'Bedrooms', min: 0, max: 20, integer: true }),
    bathrooms: optionalNumber(input.bathrooms, { field: 'bathrooms', label: 'Bathrooms', min: 0, max: 20, half: true }),
    sizeSqm: optionalNumber(input.sizeSqm, { field: 'sizeSqm', label: 'Size', min: 1, max: 100000 }),
    bedSpaces: bedSpacesOf(input),
    rent,
    rentMax: rentMax !== null && rentMax > rent ? rentMax : null,
    rentFrequency: input.rentFrequency,
    furnishing: FURNISHING[input.furnishing] ? input.furnishing : 'unfurnished',
    amenities: [...new Set((Array.isArray(input.amenities) ? input.amenities : []).map(text).filter(Boolean))].slice(0, 20),
    images: (Array.isArray(input.images) ? input.images : []).slice(0, 6).map((img) => cleanImage(img, 'images')).filter(Boolean),
    description: text(input.description).slice(0, 600),
  };
}

function addVariantRecord(property, fields) {
  const variant = {
    id: newId('var'), organisationId: property.organisationId, propertyId: property.id,
    ...fields, source: null, createdAt: new Date().toISOString(), archivedAt: null,
  };
  db.variants.push(variant);
  return variant;
}

/** What a new unit copies from its variant. Unpriced variants start at 0. */
const unitSpecFromVariant = (v) => ({
  type: v.unitType, bedrooms: v.bedrooms, bathrooms: v.bathrooms, sizeSqm: v.sizeSqm,
  rent: v.rent ?? 0, rentFrequency: v.rentFrequency, furnishing: v.furnishing,
  amenities: [...v.amenities], images: [...v.images], variantId: v.id, bedSpaces: v.bedSpaces || null,
});

/**
 * Create `count` vacant units from a variant, on a floor (buildingId +
 * floorId) or directly under the property. Returns the number created.
 */
function addUnitsFromVariant(property, variant, { count, buildingId = '', floorId = '' }) {
  if (!count) return 0;
  const where = placement(property, { buildingId, floorId });
  if (where.floorId) {
    const floor = byId(db.floors, where.floorId);
    return addUnitsToFloor(floor, byId(db.buildings, where.buildingId), { count, ...unitSpecFromVariant(variant) });
  }
  const { labels } = planLabels(property, { variantId: variant.id, unitType: variant.unitType, count });
  let made = 0;
  for (const label of labels) made += addRoomRecords(property, label, unitSpecFromVariant(variant));
  return made;
}

const unitCount = (input) => optionalNumber(input.count, { field: 'count', label: 'Units to create', min: 0, max: 200, integer: true }) ?? 0;

/** Live variants of a property, with unit counts. */
export async function listVariants(propertyId) {
  await latency(30);
  return clone(liveVariantsOf(propertyId).map(describeVariant));
}

/**
 * input: variant fields + optional { count, buildingId, floorId } to create
 * units from it straight away.
 */
export async function createVariant(propertyId, input) {
  await latency(200);
  const property = requireLive(scopeProperty(propertyId), 'Property');
  const fields = variantFields(property, input);
  const count = unitCount(input);
  if (count) placement(property, input); // validate before writing anything
  const variant = addVariantRecord(property, fields);
  const made = addUnitsFromVariant(property, variant, { count, buildingId: input.buildingId, floorId: input.floorId });
  logActivity({ organisationId: property.organisationId, propertyId, type: 'structure', title: 'Variant added', detail: `${variant.name}${made ? ` · ${made} ${made === 1 ? 'unit' : 'units'} created` : ''}` });
  commit({ type: 'variant:created', id: variant.id });
  return clone({ ...describeVariant(variant), unitsCreated: made });
}

/**
 * options.applyTo: 'none' (default) or 'vacant': also copy the new
 * specification and starting rent to this variant's vacant units. Let units
 * keep their lease terms.
 */
/**
 * Edit a variant. By default every live unit (and every bed) of the variant
 * across the property takes the new specification and asking rent, so a
 * room type stays one thing. Leases are never touched: a let unit's tenant
 * keeps paying what the lease says. applyTo 'none' changes only the variant.
 */
export async function updateVariant(variantId, input, { applyTo = 'all' } = {}) {
  await latency(200);
  const variant = requireLive(byId(db.variants, variantId), 'Variant');
  const property = scopeProperty(variant.propertyId);
  Object.assign(variant, variantFields(property, input, variant), { updatedAt: new Date().toISOString() });
  let updated = 0;
  if (applyTo === 'all' || applyTo === 'vacant') {
    const now = new Date().toISOString();
    db.units.filter((u) => u.variantId === variantId && isLive(u) && (applyTo === 'all' || (u.status === 'vacant' && !u.leaseId))).forEach((u) => {
      const { variantId: _id, bedSpaces: _beds, ...spec } = unitSpecFromVariant(variant);
      Object.assign(u, spec, pricesLocked() ? { rent: u.rent, rentFrequency: u.rentFrequency } : { rent: variant.rent ?? u.rent }, { updatedAt: now });
      updated += 1;
    });
  }
  logActivity({ organisationId: property.organisationId, propertyId: property.id, type: 'structure', title: 'Variant updated', detail: `${variant.name}${updated ? ` · ${updated} ${updated === 1 ? 'unit' : 'units'} updated` : ''}` });
  commit({ type: 'variant:updated', id: variantId });
  return clone({ ...describeVariant(variant), unitsUpdated: updated });
}

/** input: { count, buildingId?, floorId? } */
export async function createUnitsFromVariant(variantId, input) {
  await latency(200);
  const variant = requireLive(byId(db.variants, variantId), 'Variant');
  const property = requireLive(scopeProperty(variant.propertyId), 'Property');
  const count = unitCount(input);
  if (!count) fail('Create at least one unit.', 'count');
  const made = addUnitsFromVariant(property, variant, { count, buildingId: input.buildingId, floorId: input.floorId });
  logActivity({ organisationId: property.organisationId, propertyId: property.id, type: 'unit', title: 'Units added from variant', detail: `${made} × ${variant.name}` });
  commit({ type: 'variant:units', id: variantId });
  return { unitsCreated: made };
}

/** Archiving a variant leaves its units as they are; they keep their details. */
export async function archiveVariant(variantId) {
  await latency(160);
  const variant = requireLive(byId(db.variants, variantId), 'Variant');
  variant.archivedAt = new Date().toISOString();
  logActivity({ organisationId: variant.organisationId, propertyId: variant.propertyId, type: 'archive', title: 'Variant archived', detail: variant.name });
  commit({ type: 'variant:archived', id: variantId });
  return clone(describeVariant(variant));
}

export async function restoreVariant(variantId) {
  await latency(140);
  const variant = byId(db.variants, variantId);
  if (!variant?.archivedAt) fail('Variant not found in the archive.');
  const property = requireLive(scopeProperty(variant.propertyId), 'Property');
  if (liveVariantsOf(property.id).some((v) => v.name.toLowerCase() === variant.name.toLowerCase())) {
    fail(`Another variant is now called "${variant.name}". Rename it first.`);
  }
  variant.archivedAt = null;
  logActivity({ organisationId: variant.organisationId, propertyId: variant.propertyId, type: 'structure', title: 'Variant restored', detail: variant.name });
  commit({ type: 'variant:restored', id: variantId });
  return clone(describeVariant(variant));
}

/* ---------------------------------------------------------------------- */
/* Documents (records only in Phase 2)                                     */
/* ---------------------------------------------------------------------- */

/** Register a document's details. The file itself is NOT stored until Supabase Storage. */
export async function addDocumentRecord(propertyId, input) {
  await latency(160);
  const property = requireLive(scopeProperty(propertyId), 'Property');
  const record = documentRecord(propertyId, property.organisationId, input);
  db.documents.push(record);
  logActivity({ organisationId: property.organisationId, propertyId, type: 'document', title: 'Document recorded', detail: `${record.name} · ${record.category}` });
  commit({ type: 'document:created', id: record.id });
  return clone(record);
}

export async function removeDocumentRecord(documentId) {
  await latency(140);
  const index = db.documents.findIndex((d) => d.id === documentId);
  if (index < 0) fail('Document not found.');
  const [record] = db.documents.splice(index, 1);
  logActivity({ organisationId: record.organisationId, propertyId: record.propertyId, type: 'document', title: 'Document record removed', detail: record.name });
  commit({ type: 'document:removed', id: documentId });
  return { id: documentId };
}

/** The current user plus the organisation's managers, for the manager picker. */
export async function listManagers(orgId) {
  await latency(20);
  const names = new Set([db.user.name, ...db.properties.filter((p) => p.organisationId === orgId).map((p) => p.manager).filter(Boolean)]);
  return [...names].sort();
}

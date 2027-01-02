/**
 * Relationship helpers shared by the service modules: look up a record's
 * parents and derive display fields (labels, placement, stats).
 *
 * With Supabase these become joins / views; the returned shapes stay the same.
 */

import { db, byId, isLive } from './demoDatabase.js';
import { visible } from './access.js';
import { PROPERTY_TYPES, UNIT_TYPES, RENT_FREQUENCIES, OWNERSHIP_TYPES, FURNISHING, HOSTEL_GENDERS } from '../data/catalog.js';
import { occupancyOf, monthlyRentOf, isCurrentLease, monthlyLeaseRent } from './metrics.js';
import { outstandingOfCharges } from './ledger.js';
import { genderFromName } from '../data/firstNames.js';

export const DIRECT_PLACEMENT = 'Directly under property';

/* ---- Scoped lists (live = not archived) --------------------------------- */

/* Lists are limited to the signed-in member's properties (access.js visible()). */
export const activePropertiesOf = (orgId) => visible(db.properties).filter((p) => p.organisationId === orgId && isLive(p));
/** Buildings in name order, numbers counted as numbers: Terrace 1, Terrace 2 … Terrace 10. */
export const byBuildingName = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }) || a.code.localeCompare(b.code, undefined, { numeric: true });
export const liveBuildingsOf = (propertyId) => db.buildings.filter((b) => b.propertyId === propertyId && isLive(b)).sort(byBuildingName);
export const liveFloorsOf = (buildingId) => db.floors.filter((f) => f.buildingId === buildingId && isLive(f)).sort((a, b) => b.level - a.level);
export const liveUnitsOf = (propertyId) => db.units.filter((u) => u.propertyId === propertyId && isLive(u));
export const liveVariantsOf = (propertyId) => db.variants.filter((v) => v.propertyId === propertyId && isLive(v));
export const ofOrg = (list, orgId) => visible(list).filter((item) => item.organisationId === orgId);
/** Every record of the organisation, whatever the member's clearance: for system jobs and duplicate checks only. */
export const ofOrgAll = (list, orgId) => list.filter((item) => item.organisationId === orgId);

/** Live units across an organisation's active properties. */
export function liveUnitsOfOrg(orgId) {
  const ids = new Set(activePropertiesOf(orgId).map((p) => p.id));
  return db.units.filter((u) => ids.has(u.propertyId) && isLive(u));
}

/* ---- Placement ---------------------------------------------------------- */

/** A house in an estate has a phase or street, not a building and floor. */
const estateOf = (unit, building) => byId(db.properties, unit.propertyId)?.type === 'townhouses'
  && (!building || db.floors.filter((f) => f.buildingId === building.id && !f.archivedAt).length <= 1);

export function placementOf(unit) {
  const building = unit.buildingId ? byId(db.buildings, unit.buildingId) : null;
  const floor = unit.floorId ? byId(db.floors, unit.floorId) : null;
  return {
    buildingName: building?.name || null,
    floorName: floor?.name || null,
    placement: estateOf(unit, building) ? building?.name || 'No phase or street' : building ? `${building.name} · ${floor?.name || 'No floor'}` : DIRECT_PLACEMENT,
  };
}

export function unitContext(unitId) {
  const unit = byId(db.units, unitId);
  if (!unit) return {};
  return { unitLabel: unit.label, unitType: unit.type, ...placementOf(unit) };
}

/** Add property, tenant and unit names to any record carrying those ids. */
export function enrich(record) {
  const property = byId(db.properties, record.propertyId);
  const tenant = record.tenantId ? byId(db.tenants, record.tenantId) : null;
  return {
    ...record,
    propertyName: property?.name,
    propertyCity: property?.city,
    tenantName: tenant?.name,
    ...(record.unitId ? unitContext(record.unitId) : {}),
  };
}

/* ---- Units -------------------------------------------------------------- */

export function describeUnit(unit) {
  const type = UNIT_TYPES[unit.type] || { label: unit.type, category: 'residential' };
  const frequency = RENT_FREQUENCIES[unit.rentFrequency] || RENT_FREQUENCIES.monthly;
  // A bed: its room's beds and what the room brings in (rent per bed × beds).
  const roomBeds = unit.room ? db.units.filter((u) => u.propertyId === unit.propertyId && u.room === unit.room && isLive(u)) : null;
  return {
    ...(roomBeds ? { roomBeds: roomBeds.length, roomRent: roomBeds.reduce((sum, u) => sum + (Number(u.rent) || 0), 0), roomRentEven: roomBeds.every((u) => Number(u.rent) === Number(unit.rent)) } : {}),
    ...unit,
    ...placementOf(unit),
    typeLabel: type.label,
    category: type.category,
    frequencyLabel: frequency.label,
    rentPer: frequency.per,
    monthlyRent: monthlyRentOf(unit),
    furnishingLabel: FURNISHING[unit.furnishing] || null,
    archived: Boolean(unit.archivedAt),
    tenantName: unit.tenantId ? byId(db.tenants, unit.tenantId)?.name || null : null,
    variantName: unit.variantId ? byId(db.variants, unit.variantId)?.name || null : null,
    leaseRent: leaseRentOf(unit),
    ...roomGenderOf(unit),
  };
}

/** What the current tenant pays on the lease, in the unit's own rent period; null without one. */
function leaseRentOf(unit) {
  const lease = unit.leaseId ? byId(db.leases, unit.leaseId) : null;
  return lease && lease.rentFrequency === unit.rentFrequency ? Number(lease.rent) || 0 : null;
}

/**
 * A tenant's gender as FIE uses it: the one chosen on the tenant, else worked
 * out from the name ('' when the name doesn't make it clear, or the tenant is
 * set to "don't record"). Companies have none.
 */
export function tenantGender(tenant) {
  if (!tenant || tenant.type !== 'individual') return '';
  if (tenant.gender === 'female' || tenant.gender === 'male') return tenant.gender;
  if (tenant.gender === 'unknown') return '';
  return genderFromName(tenant.name);
}

/** The genders of the tenants on a room's current leases (every bed of the room): a Set of 'female' / 'male'. */
export function occupantGenders(unit) {
  const beds = unit.room
    ? new Set(db.units.filter((u) => u.propertyId === unit.propertyId && u.room === unit.room && isLive(u)).map((u) => u.id))
    : new Set([unit.id]);
  const genders = new Set();
  for (const lease of db.leases) {
    if (!beds.has(lease.unitId) || !isCurrentLease(lease)) continue;
    const g = tenantGender(byId(db.tenants, lease.tenantId));
    if (g === 'female' || g === 'male') genders.add(g);
  }
  return genders;
}

/**
 * Hostels: who a room is for. While tenants with a recorded gender live in it,
 * it follows them: all women → girls, all men → boys, both → mixed. Empty, it
 * is its own setting or else the hostel's.
 * { roomGender: 'female'|'male'|'mixed', roomGenderLabel, genderOwn, genderFromTenants } or {} outside hostels.
 */
export function roomGenderOf(unit) {
  const property = byId(db.properties, unit.propertyId);
  if (!PROPERTY_TYPES[property?.type]?.byBed) return {};
  // A gender chosen for the room by hand wins. Otherwise (automatic) it follows the
  // tenants living there, and an empty room follows the hostel.
  const own = HOSTEL_GENDERS[unit.gender] ? unit.gender : null;
  const set = own || (HOSTEL_GENDERS[property.gender] ? property.gender : 'mixed');
  const living = own ? new Set() : occupantGenders(unit);
  const key = own || (living.size === 2 ? 'mixed' : living.size === 1 ? [...living][0] : set);
  return { roomGender: key, roomGenderLabel: HOSTEL_GENDERS[key].room, genderOwn: Boolean(own), genderFromTenants: living.size > 0, genderSet: set };
}

/* ---- Variants ----------------------------------------------------------- */

/** Display fields and live unit counts for a variant. */
export function describeVariant(variant) {
  const type = UNIT_TYPES[variant.unitType] || { label: variant.unitType, category: 'residential' };
  const frequency = RENT_FREQUENCIES[variant.rentFrequency] || RENT_FREQUENCIES.monthly;
  const units = db.units.filter((u) => u.variantId === variant.id && isLive(u));
  const occupancy = occupancyOf(units);
  return {
    ...variant,
    typeLabel: type.label,
    frequencyLabel: frequency.label,
    rentPer: frequency.per,
    priced: variant.rent != null,
    furnishingLabel: FURNISHING[variant.furnishing] || null,
    archived: Boolean(variant.archivedAt),
    units: occupancy.total,
    occupied: occupancy.occupied,
    vacant: occupancy.vacant,
    vacantUnitIds: units.filter((u) => u.status === 'vacant').map((u) => u.id),
  };
}

/**
 * Lowest and highest published price across a property's variants: per
 * month, or per day / academic year when every priced variant is charged so.
 */
export function priceRangeOf(propertyId) {
  const priced = liveVariantsOf(propertyId).filter((v) => v.rent != null);
  if (priced.length && priced.every((v) => v.rentFrequency === 'academic')) {
    return { min: Math.min(...priced.map((v) => v.rent)), max: Math.max(...priced.map((v) => v.rentMax ?? v.rent)), per: 'academic year' };
  }
  const monthly = liveVariantsOf(propertyId)
    .filter((v) => v.rent != null && v.rentFrequency !== 'daily')
    .flatMap((v) => [v.rent, v.rentMax ?? v.rent].map((r) => r / (RENT_FREQUENCIES[v.rentFrequency]?.months || 1)));
  const daily = liveVariantsOf(propertyId).filter((v) => v.rent != null && v.rentFrequency === 'daily');
  if (!monthly.length && !daily.length) return null;
  if (!monthly.length) return { min: Math.min(...daily.map((v) => v.rent)), max: Math.max(...daily.map((v) => v.rentMax ?? v.rent)), per: 'day' };
  return { min: Math.min(...monthly), max: Math.max(...monthly), per: 'month' };
}

/* ---- Properties --------------------------------------------------------- */

export function propertyStats(property, now = new Date()) {
  const units = liveUnitsOf(property.id);
  const buildings = liveBuildingsOf(property.id);
  const leases = db.leases.filter((l) => l.propertyId === property.id && isCurrentLease(l, now));
  const charges = db.charges.filter((c) => c.propertyId === property.id);
  const occupancy = occupancyOf(units);
  const { outstanding, overdue } = outstandingOfCharges(charges, now);
  return {
    buildings: buildings.length,
    floors: buildings.reduce((n, b) => n + liveFloorsOf(b.id).length, 0),
    directUnits: units.filter((u) => !u.buildingId).length,
    units: occupancy.total,
    occupied: occupancy.occupied,
    vacant: occupancy.vacant,
    reserved: occupancy.reserved,
    maintenance: occupancy.maintenance,
    occupancyRate: occupancy.rate,
    rentRoll: leases.reduce((sum, l) => sum + monthlyLeaseRent(l), 0),
    tenants: new Set(leases.map((l) => l.tenantId)).size,
    potentialRent: units.reduce((sum, u) => sum + monthlyRentOf(u), 0),
    outstanding,
    overdue,
    openMaintenance: db.maintenance.filter((m) => m.propertyId === property.id && m.status !== 'resolved').length,
    variants: liveVariantsOf(property.id).length,
    priceRange: priceRangeOf(property.id),
  };
}

export function describeProperty(property) {
  const type = PROPERTY_TYPES[property.type] || { label: property.type, category: 'residential' };
  return {
    ...property,
    typeLabel: type.label,
    category: type.category,
    location: [...new Set([property.area, property.city].filter(Boolean))].join(', '),
    ownershipLabel: OWNERSHIP_TYPES[property.ownershipType] || OWNERSHIP_TYPES.company,
    archived: Boolean(property.archivedAt),
    stats: propertyStats(property),
  };
}

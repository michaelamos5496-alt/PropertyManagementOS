/**
 * DEMONSTRATION DATA GENERATOR
 *
 * Expands the compact specs in this folder into a relational dataset that
 * mirrors the planned Supabase schema (see database/schema.sql):
 *
 *   organisations → properties → buildings → floors → units
 *   units → tenants → leases → rent charges ← allocations → payments
 *   leases → security deposits → deposit transactions; properties → expenses
 *   properties → maintenance_requests, documents, activity, notifications
 *
 * Generation is deterministic (seeded per property), so the portfolio is
 * stable between reloads. Dates are relative to "today", so lease expiries
 * and payment activity always look current.
 */

import { organisations, currentUser } from './organisations.js';
import { propertySpecs, UNIT_TYPES, PROPERTY_TYPES } from './properties.js';
import {
  firstNames, lastNames, companyNames, phonePrefixes,
  occupations, studentOccupations, employers, businessSectors, relations, terminationReasons,
} from './people.js';
import { maintenanceSpecs } from './maintenance.js';
import { documentTemplates } from './documents.js';
import { extraActivitySpecs } from './activities.js';
import { ymd, toDay } from '../utils/dates.js';
import { DEFAULT_UNIT_PHOTOS, UNIT_AMENITIES, unitPhoto } from './catalog.js';
import { buildLedger, ledgerBalances } from './ledger-seed.js';
import { fromMinor } from '../utils/money.js';

/* ---------------------------------------------------------------------- */
/* Seeded randomness                                                       */
/* ---------------------------------------------------------------------- */

function hashString(input) {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(seed) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const between = (rng, min, max) => min + rng() * (max - min);
const intBetween = (rng, min, max) => Math.floor(between(rng, min, max + 1));
const pick = (rng, list) => list[Math.floor(rng() * list.length)];
const roundTo = (value, step) => Math.round(value / step) * step;

function shuffle(rng, list) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/* ---------------------------------------------------------------------- */
/* Date helpers                                                            */
/* ---------------------------------------------------------------------- */

const HOUR = 3600000;
const DAY = 24 * HOUR;

function atMidnight(d) {
  const out = new Date(d);
  out.setHours(0, 0, 0, 0);
  return out;
}

function addDays(d, n) {
  const out = new Date(d);
  out.setDate(out.getDate() + n);
  return out;
}

function addMonths(d, n) {
  const out = new Date(d);
  const day = out.getDate();
  out.setDate(1);
  out.setMonth(out.getMonth() + n);
  const lastDay = new Date(out.getFullYear(), out.getMonth() + 1, 0).getDate();
  out.setDate(Math.min(day, lastDay));
  return out;
}

const firstOfMonth = (d) => new Date(d.getFullYear(), d.getMonth(), 1);
const iso = (d) => d.toISOString();
/** Calendar day "YYYY-MM-DD" (lease dates). */
const day = (d) => ymd(d);

/* ---------------------------------------------------------------------- */
/* Labels                                                                  */
/* ---------------------------------------------------------------------- */

const FLOOR_NAMES = ['Ground floor', 'First floor', 'Second floor', 'Third floor', 'Fourth floor', 'Fifth floor'];

function floorName(level, floorCount) {
  if (floorCount === 1) return 'Ground level';
  return FLOOR_NAMES[level] || `Level ${level}`;
}

function unitLabel(building, floor, index) {
  const pad = String(index + 1).padStart(2, '0');
  if (floor.labels?.[index]) return floor.labels[index];
  if (building.floors.length === 1 && floor.unitType === 'house') return `${building.code}-${pad}`;
  return `${building.code}-${floor.level === 0 ? 'G' : floor.level}${pad}`;
}

const slug = (s) => s.toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '');

/* ---------------------------------------------------------------------- */
/* Unit attributes                                                         */
/* ---------------------------------------------------------------------- */

function unitAttributes(rng, type, spec) {
  switch (type) {
    case 'apartment': {
      const bedrooms = intBetween(rng, 1, 3);
      return { bedrooms, bathrooms: Math.max(1, bedrooms - (rng() > 0.5 ? 1 : 0)), sizeSqm: roundTo(45 + bedrooms * 28 + between(rng, -6, 10), 1) };
    }
    case 'house':
      return spec.type === 'house'
        ? { bedrooms: 5, bathrooms: 5, sizeSqm: 420 }
        : { bedrooms: intBetween(rng, 3, 4), bathrooms: 3, sizeSqm: roundTo(between(rng, 160, 220), 1) };
    case 'room':
      return { bedrooms: 1, bathrooms: rng() > 0.6 ? 1 : 0, sizeSqm: roundTo(between(rng, 13, 20), 1) };
    case 'office':
      return { bedrooms: null, bathrooms: 1, sizeSqm: roundTo(between(rng, 45, 120), 1) };
    case 'shop':
      return { bedrooms: null, bathrooms: 0, sizeSqm: roundTo(between(rng, 24, 60), 1) };
    default:
      return { bedrooms: null, bathrooms: null, sizeSqm: null };
  }
}

/**
 * Phase 2 descriptive fields (furnishing, amenities, photos). Derived from a
 * hash of the unit id, not from the property's random stream, so adding them
 * leaves every generated tenant, lease and payment unchanged.
 */
function unitDetails(unitId, type) {
  const h = hashString(`details:${unitId}`);
  const commercial = UNIT_TYPES[type]?.category === 'commercial';
  const furnishing = commercial ? 'unfurnished' : ['unfurnished', 'semi', 'furnished'][h % 3];
  const pool = commercial
    ? ['Air conditioning', 'Prepaid meter', 'Dedicated parking', 'Wi-Fi ready', 'Store room']
    : UNIT_AMENITIES.filter((a) => a !== 'Store room');
  const amenities = pool.filter((_a, i) => ((h >>> (i + 2)) & 1) === 1).slice(0, 5);
  const images = (DEFAULT_UNIT_PHOTOS[type] || []).map(unitPhoto).filter(Boolean);
  return { rentFrequency: 'monthly', furnishing, amenities, images, description: '', archivedAt: null, archivedWith: null };
}

/* ---------------------------------------------------------------------- */
/* Variants                                                                */
/* ---------------------------------------------------------------------- */

/** A variant record from a spec entry (clients/*.js). */
function variantRecord(spec, v, today) {
  const unitType = v.unitType || PROPERTY_TYPES[spec.type]?.defaultUnit || 'apartment';
  return {
    id: `var-${spec.code}-${v.key}`.toLowerCase(),
    organisationId: spec.organisationId,
    propertyId: spec.id,
    name: v.name,
    unitType,
    bedrooms: v.bedrooms ?? null,
    bathrooms: v.bathrooms ?? null,
    sizeSqm: v.sizeSqm ?? null,
    rent: v.rent ?? null,
    rentMax: v.rentMax ?? null,
    rentFrequency: v.rentFrequency || 'monthly',
    furnishing: v.furnishing || 'unfurnished',
    amenities: [...(v.amenities || [])],
    images: [...(v.images || [])],
    description: v.description || '',
    source: spec.source || null,
    createdAt: iso(addDays(today, -400)),
    archivedAt: null,
  };
}

const VARIANT_NAMES = {
  apartment: (b) => (b === 0 ? 'Studio apartment' : `${b}-bedroom apartment`),
  house: (b) => (b ? `${b}-bedroom house` : 'House'),
};

/**
 * For the sample portfolios: one variant per unit type and bedroom count,
 * priced from the cheapest to the dearest unit it covers.
 */
const BED_LETTERS = 'ABCDEFGHJKLMNPQRSTUV'; // as portfolioService

/** The academic year containing `on`: 1 September to 31 May. */
const ACADEMIC_MONTHS = 9;
function academicYear(on) {
  const d = toDay(on);
  const y = d.getMonth() >= 7 ? d.getFullYear() : d.getFullYear() - 1; // from August, the year starting this September
  return { start: new Date(y, 8, 1), end: new Date(y + 1, 4, 31) };
}
const bedsInRoom = (units, room) => units.filter((u) => u.room === room).length;

function deriveVariants(db, spec, units, today) {
  const groups = new Map();
  for (const u of units) {
    const key = `${u.type}-${u.bedrooms ?? 'x'}${u.room ? `-b${bedsInRoom(units, u.room)}` : ''}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(u);
  }
  const median = (list) => {
    const s = list.filter((n) => n != null).sort((a, b) => a - b);
    return s.length ? s[Math.floor(s.length / 2)] : null;
  };
  for (const [key, list] of groups) {
    const first = list[0];
    const rents = list.map((u) => u.rent);
    const min = Math.min(...rents);
    const max = Math.max(...rents);
    const beds = first.room ? bedsInRoom(units, first.room) : 0;
    const named = beds ? `${beds}-in-a-room` : VARIANT_NAMES[first.type]?.(first.bedrooms);
    const variant = variantRecord(spec, {
      key,
      name: named || UNIT_TYPES[first.type]?.label || 'Unit',
      unitType: first.type,
      bedrooms: first.bedrooms,
      bathrooms: median(list.map((u) => u.bathrooms)),
      sizeSqm: median(list.map((u) => u.sizeSqm)),
      rent: min,
      rentMax: max > min ? max : null,
      furnishing: first.furnishing,
      amenities: first.amenities,
      images: first.images,
      rentFrequency: first.rentFrequency,
    }, today);
    if (beds) variant.bedSpaces = beds;
    db.variants.push(variant);
    list.forEach((u) => { u.variantId = variant.id; });
  }
}

/* ---------------------------------------------------------------------- */
/* Generator                                                               */
/* ---------------------------------------------------------------------- */

/** The default dataset: G29 Property Consults (see ./clients/). */
export const G29_DATASET = Object.freeze({
  organisations, user: currentUser, propertySpecs, maintenanceSpecs, activitySpecs: extraActivitySpecs,
});

/**
 * Build a complete dataset. `dataset` chooses the company: G29 (default) or
 * the GHS demo company (js/data/demoCompany.js → demoDataset()).
 */
export function generateDemoDatabase(now = new Date(), dataset = G29_DATASET) {
  const today = atMidnight(now);
  const { propertySpecs, maintenanceSpecs, activitySpecs } = dataset;

  const db = {
    organisations: dataset.organisations.map((o) => ({ ...o })),
    user: { ...dataset.user },
    properties: [],
    buildings: [],
    floors: [],
    variants: [],
    units: [],
    tenants: [],
    leases: [],
    charges: [],
    adjustments: [],
    payments: [],
    allocations: [],
    deposits: [],
    depositTransactions: [],
    expenses: [],
    followUps: [],
    auditLog: [],
    sequences: {},
    maintenance: [],
    documents: [],
    activities: [],
    notifications: [],
  };

  const usedNames = new Set();
  let tenantSeq = 1001;
  let leaseSeq = 5001;

  for (const spec of propertySpecs) {
    const rng = mulberry32(hashString(spec.id));
    const isCommercialType = (t) => UNIT_TYPES[t]?.category === 'commercial';

    db.properties.push({
      id: spec.id,
      organisationId: spec.organisationId,
      code: spec.code,
      name: spec.name,
      type: spec.type,
      address: spec.address,
      area: spec.area,
      city: spec.city,
      region: spec.region,
      gps: spec.gps,
      image: spec.image,
      yearBuilt: spec.yearBuilt,
      owner: spec.owner,
      manager: spec.manager,
      landSizeAcres: spec.landSizeAcres,
      amenities: [...spec.amenities],
      createdAt: iso(addDays(today, -intBetween(rng, 400, 1400))),
      description: spec.description || '',
      ownershipType: spec.ownershipType || 'company',
      ownerPhone: spec.ownerPhone || '',
      ownerEmail: spec.ownerEmail || '',
      managementFeePct: spec.managementFeePct ?? null,
      gender: spec.gender || null, // hostels: girls / boys / mixed
      parkingSpaces: spec.parkingSpaces ?? null,
      imageIsStock: Boolean(spec.imageIsStock),
      source: spec.source || null,
      // Website listing (G29): status, price label, details, gallery.
      listing: spec.listing ? structuredClone(spec.listing) : null,
      gallery: [...(spec.gallery || [])],
      archivedAt: null,
    });

    /* ---- Variants (unit types offered by the property) ---- */
    const variantByKey = new Map();
    for (const v of spec.variants || []) {
      const variant = variantRecord(spec, v, today);
      variantByKey.set(v.key, variant);
      db.variants.push(variant);
    }

    /* ---- Physical hierarchy ---- */
    const propertyUnits = [];
    const makeUnit = ({ label, type, buildingId = null, floorId = null, variantKey = null, room = null, bed = null, gender = '' }) => {
      const unitId = `unit-${spec.code}-${label}`.toLowerCase();
      const variant = variantKey ? variantByKey.get(variantKey) : null;
      let unit;
      if (variant) {
        const demoRent = variant.rent == null ? spec.demoRent?.[variantKey] ?? 0 : null;
        unit = {
          id: unitId, organisationId: spec.organisationId, propertyId: spec.id, buildingId, floorId, label,
          type: variant.unitType,
          bedrooms: variant.bedrooms, bathrooms: variant.bathrooms, sizeSqm: variant.sizeSqm,
          rent: demoRent ?? (variant.rentMax ? roundTo(between(rng, variant.rent, variant.rentMax), 50) : variant.rent),
          status: 'vacant', tenantId: null, leaseId: null,
          ...unitDetails(unitId, variant.unitType),
          rentFrequency: variant.rentFrequency,
          furnishing: variant.furnishing,
          amenities: [...variant.amenities],
          images: variant.images.length ? [...variant.images] : unitDetails(unitId, variant.unitType).images,
          description: demoRent != null ? 'Rent shown is a demonstration figure: the published price for this unit type is on application.' : '',
          variantId: variant.id,
        };
      } else {
        const [min, max] = spec.rentRange[type];
        unit = {
          id: unitId, organisationId: spec.organisationId, propertyId: spec.id, buildingId, floorId, label, type,
          ...unitAttributes(rng, type, spec),
          rent: roundTo(between(rng, min, max), 50),
          status: 'vacant', tenantId: null, leaseId: null,
          ...unitDetails(unitId, type),
          variantId: null,
        };
      }
      // A bed let on its own: same room as its neighbours, its own lease.
      if (room) Object.assign(unit, { room, bed });
      unit.gender = gender; // hostels: the room's own girls / boys / mixed ('' = as the hostel)
      if (!variant && spec.rentFrequency) unit.rentFrequency = spec.rentFrequency; // e.g. a hostel: per academic year
      propertyUnits.push(unit);
      db.units.push(unit);
    };

    for (const b of spec.buildings || []) {
      const buildingId = `bld-${spec.code}-${b.code}`.toLowerCase();
      db.buildings.push({ id: buildingId, organisationId: spec.organisationId, propertyId: spec.id, code: b.code, name: b.name, description: '', archivedAt: null, archivedWith: null });

      for (const f of b.floors) {
        const floorId = `${buildingId}-l${f.level}`;
        db.floors.push({ id: floorId, organisationId: spec.organisationId, buildingId, propertyId: spec.id, level: f.level, name: floorName(f.level, b.floors.length), archivedAt: null, archivedWith: null });

        for (let i = 0; i < f.count; i += 1) {
          const variantKey = f.variants ? f.variants[i % f.variants.length] : null;
          const label = unitLabel(b, f, i);
          // Hostels: a floor's rooms for girls or boys; its last `mixedLast` rooms follow the hostel (mixed).
          const gender = f.gender && i < f.count - (f.mixedLast || 0) ? f.gender : '';
          // floor.beds > 1: a shared room, each bed a unit of its own (H-G01-A, H-G01-B …).
          if (f.beds > 1) {
            for (let k = 0; k < f.beds; k += 1) makeUnit({ label: `${label}-${BED_LETTERS[k]}`, room: label, bed: BED_LETTERS[k], type: f.unitType, buildingId, floorId, variantKey, gender });
            const beds = propertyUnits.slice(-f.beds);
            beds.forEach((u) => { u.rent = beds[0].rent; }); // one price per bed in a room
          } else makeUnit({ label, type: f.unitType, buildingId, floorId, variantKey, gender });
        }
      }
    }

    // Units placed directly under the property (no building or floor).
    const directSeq = {};
    for (const group of spec.direct || []) {
      for (let i = 0; i < group.count; i += 1) {
        directSeq[group.prefix] = (directSeq[group.prefix] || 0) + 1;
        const label = group.labels?.[i] || `${group.prefix}-${String(directSeq[group.prefix]).padStart(2, '0')}`;
        makeUnit({ label, type: variantByKey.get(group.variant)?.unitType, variantKey: group.variant });
      }
    }

    // Sample portfolios declare no variants: derive them from the units.
    if (!spec.variants) deriveVariants(db, spec, propertyUnits, today);

    /* ---- Occupancy ---- */
    const tickets = maintenanceSpecs.filter((m) => m.propertyId === spec.id && m.unitLabel);
    const blocked = new Set(tickets.filter((t) => t.blocksOccupancy && t.status !== 'resolved').map((t) => t.unitLabel));
    const mustOccupy = new Set(tickets.filter((t) => !t.blocksOccupancy).map((t) => t.unitLabel));

    // A ticket naming a shared room takes all of its beds off the market.
    propertyUnits.forEach((u) => { if (blocked.has(u.label) || (u.room && blocked.has(u.room))) u.status = 'maintenance'; });

    const lettable = propertyUnits.filter((u) => u.status !== 'maintenance');
    const target = Math.min(lettable.length, Math.round(propertyUnits.length * spec.occupancyTarget));
    const ordered = [
      ...lettable.filter((u) => mustOccupy.has(u.label)),
      ...shuffle(rng, lettable.filter((u) => !mustOccupy.has(u.label))),
    ];
    const occupied = ordered.slice(0, target);

    /* ---- Tenants, leases, charges, payments ---- */
    for (const unit of occupied) {
      const commercial = isCommercialType(unit.type);

      let name;
      let contactName;
      do {
        contactName = `${pick(rng, firstNames)} ${pick(rng, lastNames)}`;
        name = commercial ? pick(rng, companyNames) : contactName;
      } while (usedNames.has(name) && usedNames.size < 400);
      usedNames.add(name);

      const tenantId = `ten-${tenantSeq++}`;
      const leaseId = `lse-${leaseSeq++}`;

      const academic = unit.rentFrequency === 'academic';
      const termMonths = academic ? ACADEMIC_MONTHS : unit.type === 'room' ? 12
        : commercial ? pick(rng, [24, 36])
          : pick(rng, [12, 12, 24]);
      const endOffsetDays = intBetween(rng, 6, termMonths * 30 - 12);
      // Hostel beds are let for the current academic year (September to May).
      const year = academic ? academicYear(today) : null;
      const endDate = academic ? year.end : addDays(today, endOffsetDays);
      const startDate = academic ? year.start : addDays(addMonths(endDate, -termMonths), 1);

      const emailLocal = commercial
        ? `accounts.${slug(name).slice(0, 18)}`
        : `${slug(contactName.split(' ')[0])}.${slug(contactName.split(' ')[1])}`;

      const phone = `+233 ${pick(rng, phonePrefixes)} ${intBetween(rng, 100, 999)} ${intBetween(rng, 1000, 9999)}`;
      db.tenants.push(tenantRecord({
        id: tenantId, orgId: spec.organisationId, commercial, student: unit.type === 'room', name, contactName,
        email: `${emailLocal}@example.com`, phone, createdAt: iso(addDays(startDate, -14)),
      }));

      // Rent terms: most residential leases pay monthly; commercial tenants
      // pay quarterly, and some residential tenants pay six months or a year
      // ahead, as is common in Accra. Rent on the lease is per period.
      const fr = mulberry32(hashString(`frequency:${leaseId}`))();
      const rentFrequency = unit.rentFrequency === 'daily' ? 'monthly'
        : unit.rentFrequency === 'academic' ? 'academic'
        : commercial ? (fr < 0.7 ? 'quarterly' : 'monthly')
          : unit.type === 'room' ? (fr < 0.5 ? 'biannual' : 'monthly')
            : fr < 0.12 ? 'annual' : fr < 0.24 ? 'biannual' : 'monthly';
      const months = { monthly: 1, quarterly: 3, biannual: 6, annual: 12, academic: 1 }[rentFrequency];
      const lease = leaseRecord({
        id: leaseId, spec, unit, tenantId, startDate, endDate, termMonths, rent: unit.rent * months, rentFrequency,
        deposit: academic ? roundTo(unit.rent * 0.2, 50) : unit.rent * (commercial ? 3 : 2),
      });
      db.leases.push(lease);
      addHistory(db, { spec, unit, lease, commercial, today });

      unit.status = 'occupied';
      unit.tenantId = tenantId;
      unit.leaseId = leaseId;

    }

    /* ---- Applicants and leases signed for later ---- */
    addPipeline(db, { spec, propertyUnits, occupied, today });

    /* ---- Documents ---- */
    for (const tpl of documentTemplates) {
      const created = addDays(today, -intBetween(rng, tpl.ageDays[0], tpl.ageDays[1]));
      db.documents.push({
        id: `doc-${spec.code}-${tpl.key}`.toLowerCase(),
        propertyId: spec.id,
        organisationId: spec.organisationId,
        name: tpl.name,
        category: tpl.category,
        fileType: tpl.ext,
        sizeKb: intBetween(rng, tpl.sizeKb[0], tpl.sizeKb[1]),
        uploadedAt: iso(created),
        uploadedBy: spec.manager,
      });
    }
  }

  /* ---- Maintenance ---- */
  for (const m of maintenanceSpecs) {
    const property = db.properties.find((p) => p.id === m.propertyId);
    const unit = m.unitLabel ? db.units.find((u) => u.propertyId === m.propertyId && (u.label === m.unitLabel || u.room === m.unitLabel)) : null;
    db.maintenance.push({
      id: m.id,
      organisationId: property.organisationId,
      propertyId: m.propertyId,
      unitId: unit?.id || null,
      title: m.title,
      description: m.description,
      category: m.category,
      priority: m.priority,
      status: m.status,
      vendor: m.vendor,
      costEstimate: m.costEstimate,
      actualCost: m.actualCost ?? null,
      reportedAt: iso(new Date(now.getTime() - m.hoursAgo * HOUR)),
      scheduledFor: m.scheduledInDays ? iso(addDays(today, m.scheduledInDays)) : null,
      resolvedAt: m.resolvedHoursAgo ? iso(new Date(now.getTime() - m.resolvedHoursAgo * HOUR)) : null,
      blocksOccupancy: Boolean(m.blocksOccupancy),
    });
  }

  buildLedger(db, now);
  buildActivity(db, now, activitySpecs);
  buildNotifications(db, now);

  return db;
}

/* ---------------------------------------------------------------------- */
/* Derived feeds                                                           */
/* ---------------------------------------------------------------------- */

function buildActivity(db, now, activitySpecs = extraActivitySpecs) {
  const unitLabelOf = (id) => db.units.find((u) => u.id === id)?.label;
  const tenantOf = (id) => db.tenants.find((t) => t.id === id);
  const horizon = now.getTime() - 21 * DAY;

  const METHOD_LABELS = { cash: 'Cash', bank_transfer: 'Bank transfer', mobile_money: 'Mobile Money', cheque: 'Cheque', card: 'Card', other: 'Other' };
  for (const p of db.payments) {
    if (new Date(p.createdAt).getTime() < horizon || new Date(p.createdAt) > now) continue;
    db.activities.push({
      id: `act-${p.id}`, type: 'payment', organisationId: p.organisationId, propertyId: p.propertyId, unitId: p.unitId, tenantId: p.tenantId, leaseId: p.leaseId,
      at: p.createdAt, title: `Payment received from ${tenantOf(p.tenantId)?.name}`,
      detail: `Unit ${unitLabelOf(p.unitId)} · ${METHOD_LABELS[p.method] || p.method} · ${p.receiptNumber}`, amount: fromMinor(p.amountMinor, p.currency),
    });
  }

  for (const l of db.leases) {
    const start = toDay(l.startDate).getTime();
    if (start < now.getTime() - 60 * DAY || start > now.getTime()) continue;
    db.activities.push({
      id: `act-${l.id}`, type: 'lease', organisationId: l.organisationId, propertyId: l.propertyId,
      at: new Date(start - 3 * DAY + 10 * HOUR).toISOString(),
      title: 'New lease signed', detail: `${tenantOf(l.tenantId)?.name} · Unit ${unitLabelOf(l.unitId)} · ${l.termMonths}-month term`,
    });
  }

  for (const m of db.maintenance) {
    db.activities.push({
      id: `act-${m.id}-open`, type: 'maintenance', organisationId: m.organisationId, propertyId: m.propertyId,
      at: m.reportedAt, title: 'Maintenance request logged',
      detail: `${m.title}${m.unitId ? ` · Unit ${unitLabelOf(m.unitId)}` : ''}`,
    });
    if (m.resolvedAt) {
      db.activities.push({
        id: `act-${m.id}-done`, type: 'resolved', organisationId: m.organisationId, propertyId: m.propertyId,
        at: m.resolvedAt, title: 'Maintenance completed', detail: m.title,
      });
    }
  }

  for (const a of activitySpecs) {
    const property = db.properties.find((p) => p.id === a.propertyId);
    db.activities.push({
      id: a.id, type: a.type, organisationId: property.organisationId, propertyId: a.propertyId,
      at: new Date(now.getTime() - a.hoursAgo * HOUR).toISOString(), title: a.title, detail: a.detail,
    });
  }

  db.activities.sort((a, b) => new Date(b.at) - new Date(a.at));
}

function buildNotifications(db, now) {
  const today = atMidnight(now);
  const nameOf = (id) => db.properties.find((p) => p.id === id)?.name;
  const unitLabelOf = (id) => db.units.find((u) => u.id === id)?.label;
  const tenantOf = (id) => db.tenants.find((t) => t.id === id);
  const push = (n) => db.notifications.push(n);

  for (const m of db.maintenance) {
    if (m.status === 'resolved' || !['urgent', 'high'].includes(m.priority)) continue;
    push({
      id: `ntf-mnt-${m.id}`, organisationId: m.organisationId, kind: m.priority === 'urgent' ? 'danger' : 'warning',
      icon: 'wrench', at: m.reportedAt,
      title: `${m.priority === 'urgent' ? 'Urgent' : 'High-priority'} maintenance: ${m.title}`,
      text: `${nameOf(m.propertyId)}${m.unitId ? ` · Unit ${unitLabelOf(m.unitId)}` : ''}`,
      href: '#/maintenance',
    });
  }

  for (const org of db.organisations) {
    const expiring = db.leases
      .filter((l) => l.organisationId === org.id && !l.terminatedOn && !l.renewedToId)
      .filter((l) => { const d = (toDay(l.endDate) - today) / DAY; return d >= 0 && d <= 30; })
      .sort((a, b) => toDay(a.endDate) - toDay(b.endDate))
      .slice(0, 3);
    for (const l of expiring) {
      const days = Math.round((toDay(l.endDate) - today) / DAY);
      push({
        id: `ntf-lse-${l.id}`, organisationId: org.id, kind: 'info', icon: 'calendar',
        at: new Date(now.getTime() - (2 + days) * HOUR).toISOString(),
        title: `Lease ends in ${days} days`,
        text: `${tenantOf(l.tenantId)?.name} · ${nameOf(l.propertyId)} ${unitLabelOf(l.unitId)}`,
        href: '#/leases?filter=expiring',
      });
    }

    const arrears = new Map();
    const bal = ledgerBalances(db, now);
    db.charges
      .filter((c) => c.organisationId === org.id && bal.outstanding(c) > 0 && bal.daysOverdue(c) > 5)
      .forEach((c) => arrears.set(c.leaseId, (arrears.get(c.leaseId) || 0) + fromMinor(bal.outstanding(c), c.currency)));
    [...arrears.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 2)
      .forEach(([leaseId, amount], i) => {
        const lease = db.leases.find((l) => l.id === leaseId);
        push({
          id: `ntf-arr-${leaseId}`, organisationId: org.id, kind: 'danger', icon: 'alert',
          at: new Date(now.getTime() - (9 + i * 20) * HOUR).toISOString(),
          title: 'Rent arrears need follow-up', amount,
          text: `${tenantOf(lease.tenantId)?.name} · ${nameOf(lease.propertyId)} ${unitLabelOf(lease.unitId)}`,
          href: '#/arrears',
        });
      });

    const largest = db.payments
      .filter((p) => p.organisationId === org.id && now - new Date(p.createdAt) < 4 * DAY && new Date(p.createdAt) <= now)
      .sort((a, b) => b.amountMinor - a.amountMinor)[0];
    if (largest) {
      push({
        id: `ntf-pay-${largest.id}`, organisationId: org.id, kind: 'success', icon: 'check',
        at: largest.createdAt, title: 'Payment received', amount: fromMinor(largest.amountMinor, largest.currency),
        text: `${tenantOf(largest.tenantId)?.name} · ${largest.receiptNumber}`,
        href: `#/payments/${largest.id}`,
      });
    }
  }

  db.notifications.sort((a, b) => new Date(b.at) - new Date(a.at));
}

/* ---------------------------------------------------------------------- */
/* Tenancy records (Phase 3)                                               */
/* ---------------------------------------------------------------------- */

/** Fictional profile details, drawn from the tenant's own seed so the main sequence is unchanged. */
function tenantRecord({ id, orgId, commercial, student = false, name, contactName, email, phone, createdAt }) {
  const r = mulberry32(hashString(`tenant:${id}`));
  const kin = `${pick(r, firstNames)} ${contactName.split(' ').at(-1)}`;
  return {
    id,
    organisationId: orgId,
    type: commercial ? 'company' : 'individual',
    name,
    contactName,
    email,
    phone,
    altPhone: '',
    idType: commercial ? 'business_registration' : pick(r, ['ghana_card', 'ghana_card', 'ghana_card', 'passport']),
    idNumber: commercial ? `CS${intBetween(r, 100000000, 999999999)}` : `GHA-${intBetween(r, 700000000, 799999999)}-${intBetween(r, 0, 9)}`,
    occupation: commercial ? pick(r, businessSectors) : student ? pick(r, studentOccupations) : pick(r, occupations),
    employer: commercial ? '' : student ? 'University' : pick(r, employers),
    nationality: commercial ? '' : 'Ghanaian',
    postalAddress: '',
    emergencyName: commercial ? '' : kin,
    emergencyPhone: commercial ? '' : `+233 ${pick(r, phonePrefixes)} ${intBetween(r, 100, 999)} ${intBetween(r, 1000, 9999)}`,
    emergencyRelation: commercial ? '' : pick(r, relations),
    notes: '',
    createdAt,
    updatedAt: createdAt,
    archivedAt: null,
  };
}

function leaseRecord({ id, spec, unit, tenantId, startDate, endDate, termMonths, rent, deposit, rentFrequency = 'monthly' }) {
  return {
    id,
    organisationId: spec.organisationId,
    propertyId: spec.id,
    unitId: unit.id,
    tenantId,
    startDate: day(startDate),
    endDate: day(endDate),
    termMonths,
    rent,
    rentFrequency,
    deposit,
    paymentDay: 1,
    // Set by buildLedger(): the first day the ledger tracks (its opening date).
    billingFrom: null,
    reference: null,
    terminatedOn: null,
    terminationReason: '',
    terminationNotes: '',
    depositReturned: null,
    renewedFromId: null,
    renewedToId: null,
    notes: '',
    createdAt: iso(addDays(startDate, -7)),
  };
}

function personFrom(r, commercial) {
  const contactName = `${pick(r, firstNames)} ${pick(r, lastNames)}`;
  const name = commercial ? pick(r, companyNames) : contactName;
  const local = commercial ? `office.${slug(name).slice(0, 18)}` : `${slug(contactName.split(' ')[0])}.${slug(contactName.split(' ')[1])}`;
  return { name, contactName, email: `${local}@example.com`, phone: `+233 ${pick(r, phonePrefixes)} ${intBetween(r, 100, 999)} ${intBetween(r, 1000, 9999)}` };
}

/**
 * Earlier tenancies of a let unit, kept as history: either the same tenant's
 * previous lease (this one is its renewal) or a previous tenant who left.
 * No rent charges are generated for them.
 */
function addHistory(db, { spec, unit, lease, commercial, today }) {
  const r = mulberry32(hashString(`history:${unit.id}`));
  const roll = r();
  if (roll >= 0.55) return;
  const start = toDay(lease.startDate);

  if (lease.rentFrequency === 'academic') {
    // Hostel beds: last academic year, the same student (renewed) or another.
    const prevStart = addMonths(start, -12);
    const prevEnd = addMonths(toDay(lease.endDate), -12);
    const renewed = roll < 0.25;
    const tenantId = renewed ? lease.tenantId : `${lease.tenantId}-p`;
    if (!renewed) {
      const person = personFrom(r, false);
      db.tenants.push(tenantRecord({ id: tenantId, orgId: spec.organisationId, commercial: false, student: true, ...person, createdAt: iso(addDays(prevStart, -14)) }));
    }
    const prev = leaseRecord({
      id: `${lease.id}-${renewed ? 'p' : 'q'}`, spec, unit, tenantId, startDate: prevStart, endDate: prevEnd, termMonths: ACADEMIC_MONTHS,
      rent: roundTo(lease.rent * 0.9, 50), deposit: lease.deposit, rentFrequency: 'academic',
    });
    prev.depositReturned = prev.deposit;
    if (renewed) { prev.renewedToId = lease.id; lease.renewedFromId = prev.id; }
    db.leases.push(prev);
    return;
  }

  if (roll < 0.25) {
    // Renewal: the same tenant's previous 12-month lease ended the day before this one began.
    const prevEnd = addDays(start, -1);
    const prevStart = addDays(addMonths(prevEnd, -12), 1);
    const prev = leaseRecord({
      id: `${lease.id}-p`, spec, unit, tenantId: lease.tenantId, startDate: prevStart, endDate: prevEnd, termMonths: 12,
      rent: roundTo(lease.rent * 0.92, 50), deposit: lease.deposit, rentFrequency: lease.rentFrequency,
    });
    prev.renewedToId = lease.id;
    lease.renewedFromId = prev.id;
    const tenant = db.tenants.find((t) => t.id === lease.tenantId);
    if (tenant) tenant.createdAt = iso(addDays(prevStart, -14));
    db.leases.push(prev);
    return;
  }

  // A previous tenant, who left 10–60 days before the current lease began.
  const gap = intBetween(r, 10, 60);
  const prevEnd = addDays(start, -gap);
  const term = unit.type === 'room' ? 12 : pick(r, [12, 24]);
  const prevStart = addDays(addMonths(prevEnd, -term), 1);
  const tenantId = `${lease.tenantId}-p`;
  const person = personFrom(r, commercial);
  db.tenants.push(tenantRecord({ id: tenantId, orgId: spec.organisationId, commercial, student: unit.type === 'room', ...person, createdAt: iso(addDays(prevStart, -14)) }));
  const prev = leaseRecord({
    id: `${lease.id}-q`, spec, unit, tenantId, startDate: prevStart, endDate: prevEnd, termMonths: term,
    rent: roundTo(unit.rent * 0.9, 50), deposit: roundTo(unit.rent * 0.9, 50) * (commercial ? 3 : 2),
  });
  if (r() < 0.35) {
    // Ended early: the agreed end date was later than the day they left.
    prev.endDate = day(addMonths(prevEnd, intBetween(r, 2, 6)));
    prev.terminatedOn = day(prevEnd);
    prev.terminationReason = pick(r, terminationReasons);
    prev.depositReturned = prev.terminationReason === 'Rent arrears' ? 0 : prev.deposit;
  } else {
    prev.depositReturned = prev.deposit;
  }
  db.leases.push(prev);
}

/** Applicants without a lease yet, and leases signed to start soon on vacant units. */
function addPipeline(db, { spec, propertyUnits, occupied, today }) {
  const r = mulberry32(hashString(`pipeline:${spec.id}`));
  const taken = new Set(occupied.map((u) => u.id));
  const vacant = propertyUnits.filter((u) => !taken.has(u.id) && u.status !== 'maintenance' && u.rent > 0);

  if (vacant.length && r() < 0.45) {
    const unit = pick(r, vacant);
    const commercial = UNIT_TYPES[unit.type]?.category === 'commercial';
    const tenantId = `ten-${spec.code.toLowerCase()}-u1`;
    const person = personFrom(r, commercial);
    db.tenants.push(tenantRecord({ id: tenantId, orgId: spec.organisationId, commercial, student: unit.type === 'room', ...person, createdAt: iso(addDays(today, -intBetween(r, 3, 12))) }));
    const academic = unit.rentFrequency === 'academic';
    // A hostel bed is booked for the next academic year.
    const next = academic ? academicYear(addMonths(today, 12)) : null;
    const startDate = academic ? next.start : addDays(today, intBetween(r, 6, 35));
    const termMonths = academic ? ACADEMIC_MONTHS : commercial ? 24 : 12;
    db.leases.push(leaseRecord({
      id: `lse-${spec.code.toLowerCase()}-u1`, spec, unit, tenantId, startDate, endDate: academic ? next.end : addDays(addMonths(startDate, termMonths), -1), termMonths,
      rent: unit.rent, deposit: academic ? roundTo(unit.rent * 0.2, 50) : unit.rent * (commercial ? 3 : 2), ...(academic ? { rentFrequency: 'academic' } : {}),
    }));
  }

  if (r() < 0.4) {
    const commercial = PROPERTY_TYPES[spec.type]?.category === 'commercial';
    const person = personFrom(r, commercial);
    const t = tenantRecord({ id: `ten-${spec.code.toLowerCase()}-a1`, orgId: spec.organisationId, commercial, ...person, createdAt: iso(addDays(today, -intBetween(r, 1, 20))) });
    t.notes = `Applicant: viewed ${spec.name} and asked about availability.`;
    db.tenants.push(t);
  }
}

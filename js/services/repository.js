/**
 * Repository — the ONLY module the UI uses to read or change business data.
 *
 * Every function is async and returns plain objects, so the demo adapter
 * can be replaced by a Supabase implementation (same function names, same
 * return shapes) without touching pages or components.
 *
 * Data is the demonstration dataset, kept in this browser's localStorage by
 * js/services/demoDatabase.js so changes survive a refresh. Nothing is sent
 * to a server. Property, building, floor and unit operations live in
 * js/services/portfolioService.js; tenants and leases in
 * js/services/tenancyService.js; charges, payments, deposits, expenses and
 * financial reports in js/services/financeService.js; permanent deletion in
 * js/services/deletionService.js. All are re-exported below.
 */

import { config } from '../config.js';
import * as catalogData from '../data/catalog.js';
import {
  db, byId, latency, clone, commit, logActivity, persistence, clearSavedData, savedSize,
} from './demoDatabase.js';
import { enrich, activePropertiesOf, liveUnitsOfOrg, ofOrg, unitContext } from './relations.js';
import {
  occupancyOf, daysUntil, startOfToday, isCurrentLease, monthlyLeaseRent, leaseLastDay,
} from './metrics.js';
import { chargeState, balancesOf } from './ledger.js';
import { fromMinor, sumMinor } from '../utils/money.js';
import { ymd } from '../utils/dates.js';
import { syncTenancies, describeTenant } from './tenancyService.js';
import { toDay } from '../utils/dates.js';

export * from './portfolioService.js';
export * from './tenancyService.js';
export * from './financeService.js';
export * from './deletionService.js';
export { onDataChange } from './demoDatabase.js';

// Bring occupancy and rent charges up to date with today's date.
if (syncTenancies()) commit({ type: 'tenancy:synced' });

if (config.dataSource !== 'demo') {
  throw new Error(`[EstateOS] Data source "${config.dataSource}" is not implemented yet. Only "demo" is available.`);
}

const DAY = 86400000;
const { PROPERTY_TYPES, UNIT_TYPES } = catalogData;

/* ---------------------------------------------------------------------- */
/* Session & organisations                                                 */
/* ---------------------------------------------------------------------- */

export async function getSession() {
  await latency(40);
  const organisations = db.user.memberships.map((m) => ({ ...byId(db.organisations, m.organisationId), role: m.role }));
  return clone({ user: db.user, organisations, dataSource: config.dataSource });
}

/* ---------------------------------------------------------------------- */
/* Portfolio                                                               */
/* ---------------------------------------------------------------------- */

export async function getPortfolioSummary(orgId) {
  await latency();
  const now = new Date();
  const properties = activePropertiesOf(orgId);
  const ids = new Set(properties.map((p) => p.id));
  const units = liveUnitsOfOrg(orgId);
  const occupancy = occupancyOf(units);
  const leases = ofOrg(db.leases, orgId).filter((l) => isCurrentLease(l, now) && ids.has(l.propertyId));
  const cur = byId(db.organisations, orgId)?.currency || 'GHS';
  const charges = ofOrg(db.charges, orgId).filter((c) => !c.cancelledAt);
  const balances = balancesOf(charges, now);
  const outstanding = fromMinor(balances.outstanding, cur);
  const overdue = fromMinor(balances.overdue, cur);

  const today = ymd(now);
  const monthStart = `${today.slice(0, 8)}01`;
  const billedThisMonth = fromMinor(sumMinor(charges.filter((c) => c.dueDate >= monthStart && c.dueDate <= today), (c) => chargeState(c, now).effectiveMinor), cur);
  const collectedThisMonth = fromMinor(sumMinor(ofOrg(db.payments, orgId).filter((p) => p.status === 'confirmed' && p.paidOn >= monthStart && p.paidOn <= today), (p) => p.amountMinor), cur);

  // Arrears ageing by days past the due date.
  const aging = { current: 0, d30: 0, d60: 0, d90: 0 };
  for (const c of charges) {
    const s = chargeState(c, now);
    if (!s.outstandingMinor || !s.isDue) continue;
    const key = s.daysOverdue <= 30 ? 'current' : s.daysOverdue <= 60 ? 'd30' : s.daysOverdue <= 90 ? 'd60' : 'd90';
    aging[key] += s.outstandingMinor;
  }
  Object.keys(aging).forEach((k) => { aging[k] = fromMinor(aging[k], cur); });

  const byType = {};
  for (const u of units) {
    byType[u.type] ||= { type: u.type, label: UNIT_TYPES[u.type]?.plural || u.type, total: 0, occupied: 0 };
    byType[u.type].total += 1;
    if (u.status === 'occupied') byType[u.type].occupied += 1;
  }

  return clone({
    properties: properties.length,
    buildings: db.buildings.filter((b) => ids.has(b.propertyId) && !b.archivedAt).length,
    units: occupancy.total,
    occupied: occupancy.occupied,
    vacant: occupancy.vacant,
    maintenanceUnits: occupancy.maintenance,
    occupancyRate: occupancy.rate,
    monthlyRentRoll: leases.reduce((s, l) => s + monthlyLeaseRent(l), 0),
    activeLeases: leases.length,
    outstanding,
    overdue,
    billedThisMonth,
    collectedThisMonth,
    aging,
    unitMix: Object.values(byType).sort((a, b) => b.total - a.total),
    openMaintenance: ofOrg(db.maintenance, orgId).filter((m) => m.status !== 'resolved').length,
    generatedAt: now.toISOString(),
  });
}

/**
 * Rent collected over time.
 * range: 'month' → daily, last 30 days · 'quarter' → weekly, 13 weeks · 'half' → monthly, 6 months
 */
export async function getCollectionSeries(orgId, range = 'month') {
  await latency(60);
  const today = startOfToday();
  const cur = byId(db.organisations, orgId)?.currency || 'GHS';
  const payments = ofOrg(db.payments, orgId).filter((p) => p.status === 'confirmed');
  const charges = ofOrg(db.charges, orgId).filter((c) => !c.cancelledAt);
  const buckets = [];

  if (range === 'half') {
    for (let m = 5; m >= 0; m -= 1) {
      const start = new Date(today.getFullYear(), today.getMonth() - m, 1);
      const end = new Date(today.getFullYear(), today.getMonth() - m + 1, 1);
      buckets.push({ start, end, label: start.toLocaleDateString('en-GB', { month: 'short' }) });
    }
  } else {
    const count = range === 'quarter' ? 13 : 30;
    const step = range === 'quarter' ? 7 : 1;
    for (let i = count - 1; i >= 0; i -= 1) {
      const start = new Date(today.getTime() - (i * step + step - 1) * DAY);
      const end = new Date(start.getTime() + step * DAY);
      buckets.push({ start, end, label: start.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) });
    }
  }

  // Calendar-day bounds: [from, to) as YYYY-MM-DD.
  const series = buckets.map((b) => {
    const from = ymd(b.start);
    const to = ymd(b.end);
    const inBucket = payments.filter((p) => p.paidOn >= from && p.paidOn < to);
    return {
      label: b.label,
      start: b.start.toISOString(),
      end: b.end.toISOString(),
      collected: fromMinor(sumMinor(inBucket, (p) => p.amountMinor), cur),
      count: inBucket.length,
    };
  });

  const from = ymd(buckets[0].start);
  const todayDay = ymd(today);
  const billed = fromMinor(sumMinor(charges.filter((c) => c.dueDate >= from && c.dueDate <= todayDay), (c) => chargeState(c).effectiveMinor), cur);
  const collected = fromMinor(sumMinor(payments.filter((p) => p.paidOn >= from && p.paidOn <= todayDay), (p) => p.amountMinor), cur);

  return clone({ range, series, collected, billed, from: buckets[0].start.toISOString() });
}

/** Lease expiries grouped by month for the next `months` months. */
export async function getExpiryCalendar(orgId, months = 6) {
  await latency(60);
  const today = startOfToday();
  // Tenancies that end (no renewal signed), including those ending early on notice.
  const leases = ofOrg(db.leases, orgId).filter((l) => isCurrentLease(l) && !l.renewedToId);
  const out = [];
  for (let m = 0; m < months; m += 1) {
    const start = new Date(today.getFullYear(), today.getMonth() + m, 1);
    const end = new Date(today.getFullYear(), today.getMonth() + m + 1, 1);
    const items = leases
      .filter((l) => {
        const d = toDay(leaseLastDay(l));
        return d >= start && d < end && d >= today;
      })
      .sort((a, b) => toDay(leaseLastDay(a)) - toDay(leaseLastDay(b)))
      .map((l) => ({ ...enrich(l), endDate: leaseLastDay(l), daysLeft: daysUntil(leaseLastDay(l)) }));
    out.push({ month: start.toISOString(), items });
  }
  return clone(out);
}

/* ---------------------------------------------------------------------- */
/* Maintenance                                                             */
/* ---------------------------------------------------------------------- */

const PRIORITY_ORDER = { urgent: 0, high: 1, medium: 2, low: 3 };

export async function listMaintenance(orgId, { status = 'all' } = {}) {
  await latency();
  const list = ofOrg(db.maintenance, orgId)
    .map(enrich)
    .filter((m) => (status === 'all' ? true : status === 'active' ? m.status !== 'resolved' : m.status === status))
    .sort((a, b) => (a.status === 'resolved') - (b.status === 'resolved')
      || PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority]
      || new Date(b.reportedAt) - new Date(a.reportedAt));
  return clone(list);
}

/* ---------------------------------------------------------------------- */
/* Activity & notifications                                                */
/* ---------------------------------------------------------------------- */

export async function listActivities(orgId, { limit = 10 } = {}) {
  await latency(60);
  return clone(ofOrg(db.activities, orgId).slice(0, limit).map((a) => ({ ...a, propertyName: byId(db.properties, a.propertyId)?.name })));
}

export async function listNotifications(orgId) {
  await latency(40);
  return clone(ofOrg(db.notifications, orgId));
}

/* ---------------------------------------------------------------------- */
/* Search                                                                  */
/* ---------------------------------------------------------------------- */

/**
 * Search properties, units / rooms and tenants. Tenants also match on the
 * unit and property they rent; units also match on their current tenant.
 * "unit A-101" or "room 9" works as well as "A-101". Each tenant and unit
 * result carries a `preview` with everything the palette shows about it.
 */
export async function search(orgId, query) {
  await latency(30);
  const q = query.trim().toLowerCase();
  if (!q) return { properties: [], units: [], tenants: [] };
  const bare = q.replace(/^(unit|room|apartment|apt|flat|shop|no\.?)\s+/, '');
  const digits = q.replace(/[\s-]/g, '');
  const props = activePropertiesOf(orgId);
  const match = (text) => { const t = text.toLowerCase(); return t.includes(q) || (bare !== q && t.includes(bare)); };
  const phoneMatch = (...phones) => /^\+?\d{4,}$/.test(digits) && phones.some((p) => p && p.replace(/[\s-]/g, '').includes(digits));

  const properties = props
    .filter((p) => match(`${p.name} ${p.area} ${p.city} ${p.code}`))
    .slice(0, 5)
    .map((p) => ({ id: p.id, title: p.name, subtitle: `${PROPERTY_TYPES[p.type]?.label} · ${p.area}, ${p.city}`, href: `#/properties/${p.id}` }));

  const tenants = ofOrg(db.tenants, orgId)
    .filter((t) => !t.archivedAt)
    .map((t) => ({ t, d: describeTenant(t) }))
    .filter(({ t, d }) => match(`${t.name} ${t.contactName || ''} ${t.email || ''} ${t.idNumber || ''} ${d.unitLabel ? `${d.unitLabel} ${d.propertyName}` : ''}`) || phoneMatch(t.phone, t.altPhone))
    .sort((a, b) => ({ current: 0, upcoming: 1, applicant: 2, past: 3 }[a.d.status] ?? 4) - ({ current: 0, upcoming: 1, applicant: 2, past: 3 }[b.d.status] ?? 4))
    .slice(0, 6)
    .map(({ t, d }) => {
      const where = d.unitLabel ? `${d.propertyName} · Unit ${d.unitLabel}` : 'No lease yet';
      const statusLabel = { current: 'Current tenant', upcoming: 'Lease starts soon', past: 'Former tenant', applicant: 'Applicant' }[d.status] || '';
      const openIssues = d.unitId && d.status === 'current' ? db.maintenance.filter((m) => m.unitId === d.unitId && m.status !== 'resolved').length : 0;
      return {
        id: t.id, title: t.name, subtitle: `${where} · ${statusLabel}`, href: `#/tenants/${t.id}`,
        preview: {
          kind: 'tenant', id: t.id, name: t.name, typeLabel: d.typeLabel, status: d.status, statusLabel,
          contactName: t.type === 'company' ? t.contactName : null, phone: t.phone, otherPhone: t.altPhone || null, email: t.email || null,
          idLabel: t.idNumber ? `${d.idTypeLabel || 'ID'} ${t.idNumber}` : null, occupation: t.occupation || null, employer: t.employer || null,
          emergency: t.emergencyName ? `${t.emergencyName}${t.emergencyRelation ? ` (${t.emergencyRelation})` : ""}${t.emergencyPhone ? ` · ${t.emergencyPhone}` : ''}` : null,
          propertyId: d.propertyId, propertyName: d.propertyName, unitId: d.unitId, unitLabel: d.unitLabel,
          leaseId: d.leaseId, leaseStatus: d.leaseStatus, leaseStart: d.leaseStart, leaseEnd: d.leaseEnd, leaseCount: d.leaseCount,
          rent: d.rent, balance: d.balance, overdue: d.overdue, moveInDate: d.moveInDate, openIssues,
        },
      };
    });

  const units = liveUnitsOfOrg(orgId)
    .map((u) => ({ u, p: byId(db.properties, u.propertyId), tenant: u.tenantId ? byId(db.tenants, u.tenantId) : null }))
    .filter(({ u, p, tenant }) => match(`${u.label} ${p.code}-${u.label} ${UNIT_TYPES[u.type]?.label} ${tenant?.name || ''}`) || (q.startsWith('vacant') && u.status === 'vacant'))
    .slice(0, 6)
    .map(({ u, p, tenant }) => {
      const status = { occupied: 'Occupied', vacant: 'Vacant', reserved: 'Reserved', maintenance: 'Under maintenance' }[u.status];
      const lease = u.leaseId ? byId(db.leases, u.leaseId) : null;
      const balance = tenant ? describeTenant(tenant).balance : 0;
      const issues = db.maintenance.filter((m) => m.unitId === u.id && m.status !== 'resolved')
        .map((m) => ({ id: m.id, title: m.title, status: m.status, blocks: Boolean(m.blocksOccupancy) }));
      const ctxUnit = unitContext(u.id);
      return {
        id: u.id, title: `Unit ${u.label}`, subtitle: `${p.name} · ${UNIT_TYPES[u.type]?.label} · ${status}${tenant ? ` · ${tenant.name}` : ''}`,
        href: `#/properties/${p.id}/units/${u.id}`,
        preview: {
          kind: 'unit', id: u.id, label: u.label, propertyId: p.id, propertyName: p.name, placement: ctxUnit.placement || null,
          typeLabel: UNIT_TYPES[u.type]?.label, status: u.status, statusLabel: status,
          bedrooms: u.bedrooms, bathrooms: u.bathrooms, sizeSqm: u.sizeSqm, rent: u.rent, rentFrequency: u.rentFrequency,
          tenantId: tenant?.id || null, tenantName: tenant?.name || null, tenantPhone: tenant?.phone || null,
          leaseId: lease?.id || null, leaseStart: lease?.startDate || null, leaseEnd: lease ? (lease.terminatedOn || lease.endDate) : null,
          balance, issues,
        },
      };
    });

  return clone({ properties, units, tenants });
}

/* ---------------------------------------------------------------------- */
/* Writes (in-memory, session only)                                        */
/* ---------------------------------------------------------------------- */

/** input: { propertyId, unitId?, title, category, priority, description } */
export async function createMaintenanceRequest(orgId, input) {
  await latency(220);
  const property = byId(db.properties, input.propertyId);
  if (!property || property.organisationId !== orgId) throw new Error('Property not found.');
  const id = `mnt-${Date.now().toString(36)}`;
  const record = {
    id, organisationId: orgId, propertyId: input.propertyId, unitId: input.unitId || null,
    title: input.title.trim(), description: input.description?.trim() || '', category: input.category,
    priority: input.priority, status: 'open', vendor: null, costEstimate: null, actualCost: null,
    reportedAt: new Date().toISOString(), scheduledFor: null, resolvedAt: null,
    blocksOccupancy: Boolean(input.unitId) && (input.blocksOccupancy === true || input.blocksOccupancy === 'on'),
  };
  db.maintenance.push(record);
  syncTenancies();
  db.activities.unshift({
    id: `act-${id}`, type: 'maintenance', organisationId: orgId, propertyId: input.propertyId, unitId: record.unitId, at: record.reportedAt,
    title: 'Maintenance request logged', detail: `${record.title}${record.unitId ? ` · Unit ${byId(db.units, record.unitId)?.label}` : ''}`,
  });
  commit({ type: 'maintenance:created', id });
  return clone(enrich(record));
}

const MAINTENANCE_STATUSES = ['open', 'scheduled', 'in_progress', 'resolved'];

export async function getMaintenance(id) {
  await latency(40);
  const record = byId(db.maintenance, id);
  if (!record) return null;
  const unit = record.unitId ? byId(db.units, record.unitId) : null;
  const tenant = unit?.tenantId ? byId(db.tenants, unit.tenantId) : null;
  return clone({
    ...enrich(record),
    unitStatus: unit?.status || null,
    tenantId: tenant?.id || null, tenantName: tenant?.name || null, tenantPhone: tenant?.phone || null,
  });
}

export async function updateMaintenanceStatus(id, status) {
  return updateMaintenance(id, { status });
}

/**
 * Change a request's status and/or whether it takes its unit out of service.
 * patch: { status?, blocksOccupancy? }. The unit's availability follows
 * (syncTenancies): out of service while open, available again once resolved.
 */
export async function updateMaintenance(id, patch) {
  await latency(160);
  const record = byId(db.maintenance, id);
  if (!record) throw new Error('Request not found.');
  if ('blocksOccupancy' in patch) {
    if (patch.blocksOccupancy && !record.unitId) throw new Error('Only a request for a specific unit can take it out of service.');
    record.blocksOccupancy = Boolean(patch.blocksOccupancy);
  }
  const status = patch.status ?? record.status;
  if (!MAINTENANCE_STATUSES.includes(status)) throw new Error('Unknown status.');
  const wasResolved = record.status === 'resolved';
  record.status = status;
  record.resolvedAt = status === 'resolved' ? (wasResolved ? record.resolvedAt : new Date().toISOString()) : null;
  syncTenancies();
  if (status === 'resolved' && !wasResolved) {
    db.activities.unshift({
      id: `act-${id}-done-${Date.now()}`, type: 'resolved', organisationId: record.organisationId, propertyId: record.propertyId,
      at: record.resolvedAt, title: 'Maintenance completed', detail: record.title,
    });
  }
  commit({ type: 'maintenance:updated', id });
  return clone(enrich(record));
}

/* ---------------------------------------------------------------------- */
/* Demo data management                                                    */
/* ---------------------------------------------------------------------- */

/** Where the demonstration data lives and whether the last save worked. */
export async function getDataStatus() {
  await latency(20);
  return { ...persistence, bytes: savedSize() };
}

/** Discard local changes. The page must reload to regenerate the dataset. */
export async function resetDemoData() {
  clearSavedData();
}

export const catalog = Object.freeze({ ...catalogData });

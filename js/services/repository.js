/**
 * Repository — the ONLY module the UI uses to read or change business data.
 *
 * Every function is async and returns plain objects, so the demo adapter
 * can be replaced by a Supabase implementation (same function names, same
 * return shapes) without touching pages or components.
 *
 * Phase 2: data is the demonstration dataset, kept in this browser's
 * localStorage by js/services/demoDatabase.js so changes survive a refresh.
 * Nothing is sent to a server. Property, building, floor and unit operations
 * live in js/services/portfolioService.js and are re-exported below.
 */

import { config } from '../config.js';
import * as catalogData from '../data/catalog.js';
import {
  db, byId, latency, clone, commit, logActivity, persistence, clearSavedData, savedSize,
} from './demoDatabase.js';
import { enrich, activePropertiesOf, liveUnitsOfOrg, ofOrg } from './relations.js';
import {
  occupancyOf, outstandingOf, chargeStatus, chargeBalance, arrearsAging, leaseStatus, daysUntil, startOfToday,
} from './metrics.js';

export * from './portfolioService.js';
export { onDataChange } from './demoDatabase.js';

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
  const leases = ofOrg(db.leases, orgId);
  const charges = ofOrg(db.charges, orgId);
  const { outstanding, overdue } = outstandingOf(charges, now);

  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const billedThisMonth = charges.filter((c) => new Date(c.dueDate) >= monthStart).reduce((s, c) => s + c.amountDue, 0);
  const collectedThisMonth = ofOrg(db.payments, orgId)
    .filter((p) => new Date(p.paidAt) >= monthStart)
    .reduce((s, p) => s + p.amount, 0);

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
    monthlyRentRoll: leases.reduce((s, l) => s + l.rent, 0),
    activeLeases: leases.filter((l) => leaseStatus(l, now) !== 'expired').length,
    outstanding,
    overdue,
    billedThisMonth,
    collectedThisMonth,
    aging: arrearsAging(charges, now),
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
  const payments = ofOrg(db.payments, orgId);
  const charges = ofOrg(db.charges, orgId);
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

  const series = buckets.map((b) => {
    const inBucket = payments.filter((p) => {
      const t = new Date(p.paidAt);
      return t >= b.start && t < b.end;
    });
    return {
      label: b.label,
      start: b.start.toISOString(),
      end: b.end.toISOString(),
      collected: inBucket.reduce((s, p) => s + p.amount, 0),
      count: inBucket.length,
    };
  });

  const from = buckets[0].start;
  const billed = charges.filter((c) => new Date(c.dueDate) >= from && new Date(c.dueDate) <= new Date()).reduce((s, c) => s + c.amountDue, 0);
  const collected = series.reduce((s, b) => s + b.collected, 0);

  return clone({ range, series, collected, billed, from: from.toISOString() });
}

/** Lease expiries grouped by month for the next `months` months. */
export async function getExpiryCalendar(orgId, months = 6) {
  await latency(60);
  const today = startOfToday();
  const leases = ofOrg(db.leases, orgId);
  const out = [];
  for (let m = 0; m < months; m += 1) {
    const start = new Date(today.getFullYear(), today.getMonth() + m, 1);
    const end = new Date(today.getFullYear(), today.getMonth() + m + 1, 1);
    const items = leases
      .filter((l) => {
        const d = new Date(l.endDate);
        return d >= start && d < end && d >= today;
      })
      .sort((a, b) => new Date(a.endDate) - new Date(b.endDate))
      .map((l) => ({ ...enrich(l), daysLeft: daysUntil(l.endDate) }));
    out.push({ month: start.toISOString(), items });
  }
  return clone(out);
}

/* ---------------------------------------------------------------------- */
/* Tenants, leases, rent, payments                                         */
/* ---------------------------------------------------------------------- */

export async function listTenants(orgId, { query = '' } = {}) {
  await latency();
  const now = new Date();
  const q = query.trim().toLowerCase();
  const list = ofOrg(db.tenants, orgId)
    .map((t) => {
      const lease = db.leases.find((l) => l.tenantId === t.id);
      const charges = db.charges.filter((c) => c.tenantId === t.id);
      return {
        ...enrich(t),
        rent: lease?.rent ?? 0,
        leaseEnd: lease?.endDate,
        leaseStatus: lease ? leaseStatus(lease, now) : null,
        balance: outstandingOf(charges, now).outstanding,
      };
    })
    .filter((t) => !q || `${t.name} ${t.contactName} ${t.propertyName} ${t.unitLabel} ${t.email} ${t.phone}`.toLowerCase().includes(q))
    .sort((a, b) => a.name.localeCompare(b.name));
  return clone(list);
}

export async function listLeases(orgId, { filter = 'all' } = {}) {
  await latency();
  const now = new Date();
  const list = ofOrg(db.leases, orgId)
    .map((l) => ({ ...enrich(l), status: leaseStatus(l, now), daysLeft: daysUntil(l.endDate, now) }))
    .filter((l) => filter === 'all' || l.status === filter)
    .sort((a, b) => new Date(a.endDate) - new Date(b.endDate));
  return clone(list);
}

export async function listCharges(orgId, { status = 'all' } = {}) {
  await latency();
  const now = new Date();
  const list = ofOrg(db.charges, orgId)
    .filter((c) => new Date(c.dueDate) <= now)
    .map((c) => ({ ...enrich(c), status: chargeStatus(c, now), balance: chargeBalance(c) }))
    .filter((c) => status === 'all' || c.status === status)
    .sort((a, b) => new Date(b.dueDate) - new Date(a.dueDate) || b.balance - a.balance);
  return clone(list);
}

export async function listPayments(orgId, { limit = 0 } = {}) {
  await latency();
  const list = ofOrg(db.payments, orgId).map(enrich).sort((a, b) => new Date(b.paidAt) - new Date(a.paidAt));
  return clone(limit ? list.slice(0, limit) : list);
}

/** Open (unpaid) charges a payment can be recorded against. */
export async function listOpenCharges(orgId) {
  await latency(40);
  const now = new Date();
  return clone(
    ofOrg(db.charges, orgId)
      .filter((c) => chargeBalance(c) > 0 && new Date(c.dueDate) <= now)
      .map((c) => ({ ...enrich(c), balance: chargeBalance(c), status: chargeStatus(c, now) }))
      .sort((a, b) => (a.tenantName || '').localeCompare(b.tenantName || '') || new Date(a.dueDate) - new Date(b.dueDate)),
  );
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

export async function search(orgId, query) {
  await latency(30);
  const q = query.trim().toLowerCase();
  if (!q) return { properties: [], units: [], tenants: [] };
  const props = activePropertiesOf(orgId);
  const propIds = new Set(props.map((p) => p.id));
  const match = (text) => text.toLowerCase().includes(q);

  const properties = props
    .filter((p) => match(`${p.name} ${p.area} ${p.city} ${p.code}`))
    .slice(0, 5)
    .map((p) => ({ id: p.id, title: p.name, subtitle: `${PROPERTY_TYPES[p.type]?.label} · ${p.area}, ${p.city}`, href: `#/properties/${p.id}` }));

  const tenants = ofOrg(db.tenants, orgId)
    .filter((t) => match(`${t.name} ${t.contactName} ${t.email} ${t.phone}`))
    .slice(0, 6)
    .map((t) => {
      const e = enrich(t);
      return { id: t.id, title: t.name, subtitle: `${e.propertyName} · Unit ${e.unitLabel}`, href: `#/properties/${t.propertyId}?tab=tenants` };
    });

  const units = liveUnitsOfOrg(orgId)
    .filter((u) => {
      const p = byId(db.properties, u.propertyId);
      return match(`${u.label} ${p.code}-${u.label} ${UNIT_TYPES[u.type]?.label}`) || (q.startsWith('vacant') && u.status === 'vacant');
    })
    .slice(0, 6)
    .map((u) => {
      const p = byId(db.properties, u.propertyId);
      const status = { occupied: 'Occupied', vacant: 'Vacant', reserved: 'Reserved', maintenance: 'Under maintenance' }[u.status];
      return { id: u.id, title: `Unit ${u.label}`, subtitle: `${p.name} · ${UNIT_TYPES[u.type]?.label} · ${status}`, href: `#/properties/${p.id}/units/${u.id}` };
    });

  return clone({ properties, units, tenants });
}

/* ---------------------------------------------------------------------- */
/* Writes (in-memory, session only)                                        */
/* ---------------------------------------------------------------------- */

/** input: { chargeId, amount, method, paidAt, reference } */
export async function recordPayment(orgId, input) {
  await latency(260);
  const charge = byId(db.charges, input.chargeId);
  if (!charge || charge.organisationId !== orgId) throw new Error('Rent charge not found.');
  const balance = chargeBalance(charge);
  const amount = Math.round(Number(input.amount) * 100) / 100;
  if (!(amount > 0)) throw new Error('Enter an amount greater than zero.');
  if (amount > balance + 0.001) throw new Error('Amount exceeds the outstanding balance.');

  charge.amountPaid += amount;
  const payment = {
    id: `pay-${Date.now()}`, organisationId: orgId, propertyId: charge.propertyId, unitId: charge.unitId,
    tenantId: charge.tenantId, leaseId: charge.leaseId, chargeId: charge.id, amount,
    paidAt: new Date(input.paidAt || Date.now()).toISOString(), method: input.method,
    reference: input.reference || `MAN-${String(Date.now()).slice(-6)}`, recordedBy: db.user.name,
  };
  db.payments.push(payment);
  const tenant = byId(db.tenants, charge.tenantId);
  db.activities.unshift({
    id: `act-${payment.id}`, type: 'payment', organisationId: orgId, propertyId: charge.propertyId, unitId: charge.unitId, at: new Date().toISOString(),
    title: `Payment recorded for ${tenant?.name}`, detail: `Unit ${byId(db.units, charge.unitId)?.label} · ${payment.method}`, amount,
  });

  commit({ type: 'payment:recorded', id: payment.id });
  return clone(enrich(payment));
}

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
    reportedAt: new Date().toISOString(), scheduledFor: null, resolvedAt: null, blocksOccupancy: false,
  };
  db.maintenance.push(record);
  db.activities.unshift({
    id: `act-${id}`, type: 'maintenance', organisationId: orgId, propertyId: input.propertyId, unitId: record.unitId, at: record.reportedAt,
    title: 'Maintenance request logged', detail: `${record.title}${record.unitId ? ` · Unit ${byId(db.units, record.unitId)?.label}` : ''}`,
  });
  commit({ type: 'maintenance:created', id });
  return clone(enrich(record));
}

export async function updateMaintenanceStatus(id, status) {
  await latency(160);
  const record = byId(db.maintenance, id);
  if (!record) throw new Error('Request not found.');
  record.status = status;
  record.resolvedAt = status === 'resolved' ? new Date().toISOString() : null;
  if (status === 'resolved') {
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

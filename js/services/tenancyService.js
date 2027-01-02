/**
 * Tenants and leases (Phase 3): profiles, the lease lifecycle (sign,
 * renew, terminate / cancel) and occupancy. From Phase 4, signing or
 * renewing a lease generates its rent schedule and deposit record, and
 * ending it cancels the rent periods after its last day
 * (js/services/financeService.js).
 *
 * Rules enforced here, not in the UI:
 *  - a unit never has two leases whose dates overlap (cancelled leases excepted);
 *  - lease status always comes from the dates (metrics.leaseStatus);
 *  - a unit is "occupied" exactly when a current lease covers today;
 *  - ending a lease or archiving a tenant keeps the history: ended leases,
 *    past tenants, charges and payments stay. Permanent removal is a
 *    separate, explicit action (deletionService.js).
 *
 * syncTenancies() runs when the app opens and after every lease or
 * maintenance change to keep each unit's occupancy in line with its leases,
 * and its readiness in line with open "out of service" maintenance requests. It no longer bills:
 * rent charges are generated once, from the lease terms, when the lease is
 * signed (and on demand), so opening a page never creates charges.
 */

import { db, byId, isLive, latency, clone, newId, commit, logActivity } from './demoDatabase.js';
import { enrich, ofOrg, ofOrgAll, roomGenderOf, tenantGender } from './relations.js';
import {
  leaseStatus, isCurrentLease, ENDED_LEASE_STATUSES, leaseLastDay, rangesOverlap, monthlyLeaseRent, daysUntil,
} from './metrics.js';
import { chargeView, paymentView, outstandingOfCharges, nextReference } from './ledger.js';
import {
  ensureLeaseSchedule, ensureLeaseDeposit, carryDepositToRenewal, syncDepositExpected, cancelChargesAfter, settleDepositOnExit, audit,
  restoreLeaseCharges, supersedeLeaseSchedule,
} from './financeService.js';
import { ValidationError } from './errors.js';
import { canSeeTenantId } from './access.js';
import { ymd, toDay, addDays, addMonths, endOfTerm, isDay, daysBetweenDays } from '../utils/dates.js';
import { date as fmtDate } from '../utils/format.js';
import { RENT_FREQUENCIES, TENANT_ID_TYPES, TENANT_TYPES, TERMINATION_REASONS } from '../data/catalog.js';
import { termLabel } from './rentSchedule.js';
import { unitName } from '../utils/unitName.js';

const fail = (message, field) => { throw new ValidationError(message, field); };
const text = (v, max = 200) => (v == null ? '' : String(v).trim()).slice(0, max);
const PHONE = /^(\+233|0)\d{9}$|^\+\d{7,15}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const GHANA_CARD = /^GHA-\d{9}-\d$/;
const MAX_TERM_MONTHS = 120;

const cleanPhone = (v) => text(v, 30).replace(/[\s-]/g, '');

/* ---------------------------------------------------------------------- */
/* Occupancy and billing                                                   */
/* ---------------------------------------------------------------------- */

/**
 * Bring units in line with the leases, as of `now`: a unit is occupied by
 * its current lease, or vacant once it ends. Returns true if anything changed.
 */
export function syncTenancies(now = new Date()) {
  let changed = false;
  const current = new Map();
  for (const lease of db.leases) if (isCurrentLease(lease, now)) current.set(lease.unitId, lease);
  const blocked = unitsOutOfService();
  const repaired = roomsRepaired(blocked);

  for (const unit of db.units) {
    const lease = current.get(unit.id);
    if (lease) {
      if (unit.status !== 'occupied' || unit.leaseId !== lease.id || unit.tenantId !== lease.tenantId) {
        Object.assign(unit, { status: 'occupied', leaseId: lease.id, tenantId: lease.tenantId });
        changed = true;
      }
    } else {
      if (unit.status === 'occupied' || unit.leaseId || unit.tenantId) {
        // The tenancy ended: the unit is available again.
        Object.assign(unit, { status: unit.status === 'occupied' ? 'vacant' : unit.status, leaseId: null, tenantId: null });
        changed = true;
      }
      // Readiness: an open request marked "out of service" takes an unlet
      // unit off the market; when it is resolved (or unmarked) it returns.
      const blocking = blocked.has(unit.id);
      if (blocking && unit.status !== 'maintenance') {
        Object.assign(unit, { status: 'maintenance', heldByMaintenance: true });
        changed = true;
      } else if (blocking && unit.status === 'maintenance' && !unit.heldByMaintenance) {
        unit.heldByMaintenance = true;
        changed = true;
      } else if (!blocking && unit.heldByMaintenance) {
        Object.assign(unit, { status: unit.status === 'maintenance' ? 'vacant' : unit.status, heldByMaintenance: false });
        changed = true;
      } else if (!blocking && unit.status === 'maintenance' && repaired.has(roomKey(unit))) {
        unit.status = 'vacant';
        changed = true;
      }
    }
  }
  return changed;
}

/** The room key of a bed (property + room label), or null for an ordinary unit. */
const roomKey = (unit) => (unit?.room ? `${unit.propertyId}|${unit.room}` : null);

/**
 * Ids of units with an open maintenance request that takes them out of service.
 * A request on a bed in a shared room takes the whole room off the market:
 * hostel repairs (a leak, the fan, the lock) are logged against the room.
 */
export function unitsOutOfService() {
  const ids = new Set();
  const rooms = new Set();
  for (const m of db.maintenance) {
    if (!m.unitId || !m.blocksOccupancy || m.status === 'resolved') continue;
    ids.add(m.unitId);
    const key = roomKey(byId(db.units, m.unitId));
    if (key) rooms.add(key);
  }
  if (rooms.size) for (const u of db.units) if (rooms.has(roomKey(u))) ids.add(u.id);
  return ids;
}

/**
 * Rooms whose out-of-service repairs are all resolved. A bed there still marked
 * "maintenance" without the hold was left behind by an older version (which held
 * only the bed the request named), so it comes back on the market too.
 */
function roomsRepaired(blocked) {
  const rooms = new Set();
  for (const m of db.maintenance) {
    if (!m.unitId || !m.blocksOccupancy || m.status !== 'resolved') continue;
    const key = roomKey(byId(db.units, m.unitId));
    if (key) rooms.add(key);
  }
  for (const id of blocked) rooms.delete(roomKey(byId(db.units, id)));
  return rooms;
}

/* ---------------------------------------------------------------------- */
/* Read models                                                             */
/* ---------------------------------------------------------------------- */

const hasLiveRenewal = (lease) => {
  const r = lease.renewedToId ? byId(db.leases, lease.renewedToId) : null;
  return Boolean(r && leaseStatus(r) !== 'cancelled');
};

export function describeLease(lease, now = new Date()) {
  const status = leaseStatus(lease, now);
  const tenant = byId(db.tenants, lease.tenantId);
  const frequency = RENT_FREQUENCIES[lease.rentFrequency] || RENT_FREQUENCIES.monthly;
  const lastDay = leaseLastDay(lease);
  const totalDays = Math.max(1, daysBetweenDays(lease.startDate, lastDay) + 1);
  const elapsed = Math.min(totalDays, Math.max(0, daysBetweenDays(lease.startDate, now) + 1));
  return {
    ...enrich(lease),
    reference: lease.reference || null,
    tenantType: tenant?.type || 'individual',
    status,
    current: ['active', 'expiring', 'notice'].includes(status),
    ended: ENDED_LEASE_STATUSES.has(status),
    lastDay,
    daysLeft: daysUntil(lastDay, now),
    daysToStart: daysUntil(lease.startDate, now),
    progress: status === 'upcoming' ? 0 : elapsed / totalDays,
    frequencyLabel: frequency.label,
    rentPer: frequency.per,
    monthlyRent: monthlyLeaseRent(lease),
    canRenew: !lease.renewedToId && ['active', 'expiring', 'expired'].includes(status),
    canTerminate: ['active', 'expiring', 'notice', 'upcoming'].includes(status),
    // Further status changes (see changeLeaseStatus dialog):
    canReinstate: ['notice', 'terminated', 'cancelled'].includes(status),
    canExtend: ['active', 'expiring', 'expired', 'upcoming'].includes(status) && !hasLiveRenewal(lease),
    canReschedule: status === 'upcoming',
    renewalId: lease.renewedToId || null,
  };
}

const leasesOfTenant = (tenantId) => db.leases.filter((l) => l.tenantId === tenantId);
const byStartDesc = (a, b) => (a.startDate < b.startDate ? 1 : a.startDate > b.startDate ? -1 : 0);

/**
 * Tenant status:
 *   current   has a lease covering today
 *   upcoming  has a signed lease that starts later
 *   past      all leases have ended
 *   applicant no lease yet
 *   archived  archived (kept for history)
 */
export function describeTenant(tenant, now = new Date()) {
  const leases = leasesOfTenant(tenant.id).sort(byStartDesc);
  const live = leases.filter((l) => leaseStatus(l, now) !== 'cancelled');
  const currentLeases = live.filter((l) => isCurrentLease(l, now));
  const upcoming = live.filter((l) => leaseStatus(l, now) === 'upcoming').sort((a, b) => (a.startDate < b.startDate ? -1 : 1));
  const focus = currentLeases[0] || upcoming[0] || live[0] || null;
  const status = tenant.archivedAt ? 'archived' : currentLeases.length ? 'current' : upcoming.length ? 'upcoming' : live.length ? 'past' : 'applicant';
  const charges = db.charges.filter((c) => c.tenantId === tenant.id);
  const balances = outstandingOfCharges(charges, now);
  const firstStart = live.length ? live.map((l) => l.startDate).sort()[0] : null;
  const focusInfo = focus ? enrich(focus) : {};
  return {
    ...tenant,
    status,
    archived: Boolean(tenant.archivedAt),
    typeLabel: TENANT_TYPES[tenant.type] || tenant.type,
    missingDetails: [['email', 'email'], ['postalAddress', 'address'], ['idNumber', 'ID']].filter(([k]) => !tenant[k] && (k !== 'idNumber' || canSeeTenantId())).map(([, label]) => label),
    genderInUse: tenantGender(tenant),
    genderFromName: tenant.type === 'individual' && !['female', 'male', 'unknown'].includes(tenant.gender) && Boolean(tenantGender(tenant)),
    idTypeLabel: TENANT_ID_TYPES[tenant.idType] || '',
    leaseCount: live.length,
    currentLeaseCount: currentLeases.length,
    leaseId: focus?.id || null,
    propertyId: focus?.propertyId || null,
    propertyName: focusInfo.propertyName || null,
    unitId: focus?.unitId || null,
    unitLabel: focusInfo.unitLabel || null,
    placement: focusInfo.placement || null,
    leaseStatus: focus ? leaseStatus(focus, now) : null,
    leaseStart: focus?.startDate || null,
    leaseEnd: focus ? leaseLastDay(focus) : null,
    rent: currentLeases.reduce((sum, l) => sum + monthlyLeaseRent(l), 0),
    moveInDate: firstStart,
    balance: balances.outstanding,
    overdue: balances.overdue,
  };
}

/* ---------------------------------------------------------------------- */
/* Tenants                                                                 */
/* ---------------------------------------------------------------------- */

const TENANT_FILTERS = ['all', 'current', 'upcoming', 'applicant', 'past', 'archived'];

/** filter: all (not archived) | current | upcoming | applicant | past | archived */
export async function listTenants(orgId, { status = 'all', query = '' } = {}) {
  await latency();
  const now = new Date();
  const q = query.trim().toLowerCase();
  const wanted = TENANT_FILTERS.includes(status) ? status : 'all';
  return clone(ofOrg(db.tenants, orgId)
    .map((t) => describeTenant(t, now))
    .filter((t) => (wanted === 'all' ? !t.archived : t.status === wanted))
    .filter((t) => !q || `${t.name} ${t.contactName} ${t.propertyName || ''} ${t.unitLabel || ''} ${t.email} ${t.phone} ${t.idNumber}`.toLowerCase().includes(q))
    .sort((a, b) => a.name.localeCompare(b.name)));
}

/** Everything on the tenant profile: details, every lease, charges, payments, activity. */
export async function getTenant(tenantId) {
  await latency(80);
  const tenant = byId(db.tenants, tenantId);
  if (!tenant) return null;
  const now = new Date();
  const leases = leasesOfTenant(tenantId).sort(byStartDesc).map((l) => describeLease(l, now));
  const charges = db.charges
    .filter((c) => c.tenantId === tenantId && toDay(c.dueDate) <= now && !c.cancelledAt)
    .map((c) => chargeView(c, now))
    .sort((a, b) => (a.dueDate < b.dueDate ? 1 : -1));
  const leaseIds = new Set(leases.map((l) => l.id));
  return clone({
    ...describeTenant(tenant, now),
    leases,
    charges,
    payments: db.payments.filter((p) => p.tenantId === tenantId).map(paymentView).sort((a, b) => (a.paidOn < b.paidOn ? 1 : -1)),
    activity: db.activities.filter((a) => a.tenantId === tenantId || (a.leaseId && leaseIds.has(a.leaseId)) || (a.title || '').includes(tenant.name)).slice(0, 20),
  });
}

function tenantFields(input, orgId, existing = null) {
  const type = Object.hasOwn(TENANT_TYPES, input.type) ? input.type : 'individual';
  const name = text(input.name, 80);
  if (name.length < 2) fail(type === 'company' ? 'Enter the company name.' : 'Enter the tenant’s full name.', 'name');
  const contactName = type === 'company' ? text(input.contactName, 80) : name;
  if (type === 'company' && contactName.length < 2) fail('Name a contact person at the company.', 'contactName');

  const phone = cleanPhone(input.phone);
  if (!phone) fail('A phone number is required.', 'phone');
  if (!PHONE.test(phone)) fail('Enter a Ghana number (024 412 3456) or an international number starting with +.', 'phone');
  const altPhone = cleanPhone(input.altPhone);
  if (altPhone && !PHONE.test(altPhone)) fail('Enter a valid alternative number.', 'altPhone');
  const email = text(input.email, 120).toLowerCase();
  if (email && !EMAIL.test(email)) fail('Enter a valid email address.', 'email');

  const idType = Object.hasOwn(TENANT_ID_TYPES, input.idType) ? input.idType : '';
  const idNumber = text(input.idNumber, 40).toUpperCase();
  if (idNumber && !idType) fail('Choose the type of identification.', 'idType');
  if (idType === 'ghana_card' && idNumber && !GHANA_CARD.test(idNumber)) fail('Ghana Card numbers look like GHA-123456789-0.', 'idNumber');

  // Contact and identification are required (the other phone is optional). A tenant
  // added before this rule may lack some: they're asked for on the tenant's page, and
  // a detail already on file can't be taken away.
  const postalAddress = text(input.postalAddress, 160);
  const need = (key, value) => !value && (!existing || Boolean(existing[key]));
  if (need('email', email)) fail(type === 'company' ? 'Enter the company’s email address.' : 'Enter the tenant’s email address.', 'email');
  if (need('postalAddress', postalAddress)) fail(type === 'company' ? 'Enter the company’s address.' : 'Enter the tenant’s address.', 'postalAddress');
  if (need('idType', idType)) fail(type === 'company' ? 'Choose the type of identification (for a company, usually its business registration).' : 'Choose the type of identification.', 'idType');
  if (need('idNumber', idNumber)) fail('Enter the ID number.', 'idNumber');

  const emergencyPhone = cleanPhone(input.emergencyPhone);
  if (emergencyPhone && !PHONE.test(emergencyPhone)) fail('Enter a valid phone number for the emergency contact.', 'emergencyPhone');

  // The same phone or email on another tenant is almost always a duplicate profile.
  const others = ofOrgAll(db.tenants, orgId).filter((t) => t.id !== existing?.id && !t.archivedAt);
  const samePhone = others.find((t) => cleanPhone(t.phone) === phone);
  if (samePhone) fail(`This number belongs to ${samePhone.name}. Open their profile instead of adding them again.`, 'phone');
  const sameEmail = email && others.find((t) => (t.email || '').toLowerCase() === email);
  if (sameEmail) fail(`This email belongs to ${sameEmail.name}.`, 'email');

  // Individuals: female or male, or 'unknown' (don't record or guess it); left empty,
  // FIE works it out from the name (relations.tenantGender). Hostel rooms follow their tenants.
  const gender = type === 'individual' && ['female', 'male', 'unknown'].includes(input.gender) ? input.gender : (type === 'individual' && input.gender === undefined ? existing?.gender || '' : '');

  return {
    type, name, contactName, phone, altPhone, email, idType, idNumber, gender,
    occupation: text(input.occupation, 80),
    employer: text(input.employer, 80),
    nationality: type === 'company' ? '' : text(input.nationality, 40),
    postalAddress,
    emergencyName: text(input.emergencyName, 80),
    emergencyPhone,
    emergencyRelation: text(input.emergencyRelation, 40),
    notes: text(input.notes, 1000),
  };
}

export async function createTenant(orgId, input) {
  await latency(220);
  if (!db.organisations.some((o) => o.id === orgId)) fail('Organisation not found.');
  const fields = tenantFields(input, orgId);
  const now = new Date().toISOString();
  const tenant = { id: newId('ten'), organisationId: orgId, ...fields, createdAt: now, updatedAt: now, archivedAt: null };
  db.tenants.push(tenant);
  logActivity({ organisationId: orgId, propertyId: null, type: 'tenant', title: 'Tenant added', detail: `${tenant.name} · ${TENANT_TYPES[tenant.type]}`, tenantId: tenant.id });
  commit({ type: 'tenant:created', id: tenant.id });
  return clone(describeTenant(tenant));
}

export async function updateTenant(tenantId, input) {
  await latency(200);
  const tenant = byId(db.tenants, tenantId);
  if (!tenant) fail('Tenant not found.');
  if (tenant.archivedAt) fail('Restore this tenant before editing.');
  const fields = tenantFields(input, tenant.organisationId, tenant);
  const changed = Object.keys(fields).filter((k) => fields[k] !== tenant[k]);
  Object.assign(tenant, fields, { updatedAt: new Date().toISOString() });
  if (changed.length) {
    logActivity({ organisationId: tenant.organisationId, propertyId: null, type: 'tenant', title: 'Tenant details updated', detail: `${tenant.name} · ${changed.length} ${changed.length === 1 ? 'field' : 'fields'} changed`, tenantId });
  }
  commit({ type: 'tenant:updated', id: tenantId });
  return clone(describeTenant(tenant));
}

/** Archive hides a tenant from lists; their leases and payments stay. */
export async function archiveTenant(tenantId) {
  await latency(180);
  const tenant = byId(db.tenants, tenantId);
  if (!tenant) fail('Tenant not found.');
  const d = describeTenant(tenant);
  if (d.status === 'current' || d.status === 'upcoming') {
    fail(`${tenant.name} has a ${d.status === 'current' ? 'current' : 'signed upcoming'} lease. End or cancel it before archiving.`);
  }
  tenant.archivedAt = new Date().toISOString();
  logActivity({ organisationId: tenant.organisationId, propertyId: null, type: 'archive', title: 'Tenant archived', detail: tenant.name, tenantId });
  commit({ type: 'tenant:archived', id: tenantId });
  return clone(describeTenant(tenant));
}

export async function restoreTenant(tenantId) {
  await latency(160);
  const tenant = byId(db.tenants, tenantId);
  if (!tenant) fail('Tenant not found.');
  tenant.archivedAt = null;
  logActivity({ organisationId: tenant.organisationId, propertyId: null, type: 'restore', title: 'Tenant restored', detail: tenant.name, tenantId });
  commit({ type: 'tenant:restored', id: tenantId });
  return clone(describeTenant(tenant));
}

/* ---------------------------------------------------------------------- */
/* Leases                                                                  */
/* ---------------------------------------------------------------------- */

const LEASE_FILTERS = {
  current: (s) => ['active', 'expiring', 'notice'].includes(s),
  expiring: (s) => s === 'expiring',
  notice: (s) => s === 'notice',
  upcoming: (s) => s === 'upcoming',
  ended: (s) => ENDED_LEASE_STATUSES.has(s),
  all: () => true,
};

/** filter: current (default view) | expiring | notice | upcoming | ended | all */
export async function listLeases(orgId, { filter = 'all', propertyId = null } = {}) {
  await latency();
  const now = new Date();
  const keep = LEASE_FILTERS[filter] || LEASE_FILTERS.all;
  return clone(ofOrg(db.leases, orgId)
    .filter((l) => !propertyId || l.propertyId === propertyId)
    .map((l) => describeLease(l, now))
    .filter((l) => keep(l.status))
    .sort((a, b) => (a.ended - b.ended) || (a.ended ? (a.lastDay < b.lastDay ? 1 : -1) : (a.lastDay < b.lastDay ? -1 : 1))));
}

export async function getLease(leaseId) {
  await latency(80);
  const lease = byId(db.leases, leaseId);
  if (!lease) return null;
  const now = new Date();
  const unit = byId(db.units, lease.unitId);
  const tenant = byId(db.tenants, lease.tenantId);
  const charges = db.charges.filter((c) => c.leaseId === leaseId);
  return clone({
    ...describeLease(lease, now),
    tenant: tenant ? describeTenant(tenant, now) : null,
    unit: unit ? { id: unit.id, label: unit.label, type: unit.type, status: unit.status, archived: Boolean(unit.archivedAt), propertyId: unit.propertyId } : null,
    renewedFrom: lease.renewedFromId ? describeLease(byId(db.leases, lease.renewedFromId), now) : null,
    renewedTo: lease.renewedToId ? describeLease(byId(db.leases, lease.renewedToId), now) : null,
    cancelledRenewals: db.leases.filter((x) => x.renewedFromId === lease.id && x.id !== lease.renewedToId && leaseStatus(x, now) === 'cancelled').map((x) => describeLease(x, now)),
    billingFrom: lease.billingFrom || lease.startDate,
    balance: outstandingOfCharges(charges, now).outstanding,
    overdue: outstandingOfCharges(charges, now).overdue,
    charges: charges
      .map((c) => chargeView(c, now))
      .filter((c) => c.isDue && c.status !== 'cancelled')
      .sort((a, b) => (a.dueDate < b.dueDate ? 1 : -1)),
    payments: db.payments.filter((p) => p.leaseId === leaseId).map(paymentView).sort((a, b) => (a.paidOn < b.paidOn ? 1 : -1)),
    activity: db.activities.filter((a) => a.leaseId === leaseId || a.id === `act-${leaseId}`).slice(0, 12),
  });
}

/** The rules a spreadsheet import checks before saving (the same ones the forms use). */
export const TENANCY_RULES = {
  phone: PHONE, email: EMAIL, ghanaCard: GHANA_CARD,
  cleanPhone: (v) => cleanPhone(v),
  conflictOn: (unitId, start, last) => conflictOn(unitId, start, last),
};

/** The lease (other than `excludeId`) whose dates overlap [start, last] on this unit, if any. */
function conflictOn(unitId, start, last, excludeId = null) {
  return db.leases.find((l) => l.unitId === unitId && l.id !== excludeId
    && leaseStatus(l) !== 'cancelled'
    && rangesOverlap(start, last, l.startDate, leaseLastDay(l))) || null;
}

/**
 * Can this unit be let for these dates? For the lease form's live check.
 * Returns { available, conflict, availableFrom }.
 */
export async function checkUnitAvailability(unitId, { startDate, endDate, excludeLeaseId = null } = {}) {
  await latency(0);
  const unit = byId(db.units, unitId);
  if (!unit) return { available: false, reason: 'Unit not found.' };
  if (unit.archivedAt) return { available: false, reason: 'This unit is archived.' };
  if (unit.status === 'maintenance') return { available: false, reason: 'This unit is under maintenance. Change its availability before letting it.' };
  // Leases on this unit that are not over yet, to show when it is free.
  const booked = db.leases
    .filter((l) => l.unitId === unitId && l.id !== excludeLeaseId && !ENDED_LEASE_STATUSES.has(leaseStatus(l)))
    .map((l) => ({ ...enrich(l), lastDay: leaseLastDay(l), status: leaseStatus(l) }))
    .sort((a, b) => (a.startDate < b.startDate ? -1 : 1));
  const availableFrom = booked.length ? addDays(booked.at(-1).lastDay, 1) : ymd(new Date());
  if (!isDay(startDate) || !isDay(endDate) || endDate < startDate) return clone({ available: null, booked, availableFrom });
  const conflict = conflictOn(unitId, startDate, endDate, excludeLeaseId);
  return clone({ available: !conflict, conflict: conflict ? { ...enrich(conflict), lastDay: leaseLastDay(conflict), status: leaseStatus(conflict) } : null, booked, availableFrom });
}

function termFields(input, { startDate }) {
  let endDate = text(input.endDate, 10);
  const termMonths = input.termMonths === '' || input.termMonths == null ? null : Number(input.termMonths);
  if (!endDate && termMonths != null) {
    if (!Number.isInteger(termMonths) || termMonths < 1 || termMonths > MAX_TERM_MONTHS) fail(`Term must be 1 to ${MAX_TERM_MONTHS} months.`, 'termMonths');
    endDate = endOfTerm(startDate, termMonths);
  }
  if (!isDay(endDate)) fail('Choose an end date.', 'endDate');
  if (endDate < startDate) fail('The end date must be on or after the start date.', 'endDate');
  if (endDate > endOfTerm(startDate, MAX_TERM_MONTHS)) fail(`Leases can run for up to ${MAX_TERM_MONTHS / 12} years.`, 'endDate');
  const months = termMonths && endDate === endOfTerm(startDate, termMonths) ? termMonths : Math.max(1, Math.round((daysBetweenDays(startDate, endDate) + 1) / 30.44));
  return { endDate, termMonths: months };
}

function moneyFields(input, { requireRent = true } = {}) {
  const rent = Number(input.rent);
  if (requireRent && !(rent > 0)) fail('Enter the rent amount.', 'rent');
  if (rent > 10_000_000) fail('Rent looks too high. Check the amount.', 'rent');
  const rentFrequency = Object.hasOwn(RENT_FREQUENCIES, input.rentFrequency) ? input.rentFrequency : 'monthly';
  const deposit = input.deposit === '' || input.deposit == null ? 0 : Number(input.deposit);
  if (!Number.isFinite(deposit) || deposit < 0 || deposit > 100_000_000) fail('Deposit must be zero or more.', 'deposit');
  const paymentDay = input.paymentDay === '' || input.paymentDay == null ? 1 : Number(input.paymentDay);
  if (!Number.isInteger(paymentDay) || paymentDay < 1 || paymentDay > 28) fail('Payment day must be from 1 to 28.', 'paymentDay');
  return { rent: Math.round(rent * 100) / 100, rentFrequency, deposit: Math.round(deposit * 100) / 100, paymentDay };
}

function newLeaseRecord({ tenant, unit, startDate, endDate, termMonths, money, notes, renewedFromId = null, billingFrom = null }) {
  return {
    id: newId('lse'),
    reference: nextReference(unit.organisationId, 'LSE'),
    organisationId: unit.organisationId,
    propertyId: unit.propertyId,
    unitId: unit.id,
    tenantId: tenant.id,
    startDate,
    endDate,
    termMonths,
    ...money,
    // The ledger tracks this lease's rent from its first day, or (a lease
    // brought in from before FIE) from the day after rent was paid up to.
    billingFrom: billingFrom || startDate,
    terminatedOn: null,
    terminationReason: '',
    terminationNotes: '',
    depositReturned: null,
    renewedFromId,
    renewedToId: null,
    notes,
    createdAt: new Date().toISOString(),
  };
}

const describeConflict = (c) => {
  const status = leaseStatus(c);
  const who = byId(db.tenants, c.tenantId)?.name || 'another tenant';
  return `${unitName(byId(db.units, c.unitId)?.label)} is ${status === 'upcoming' ? 'booked' : 'let'} to ${who} from ${fmtDate(c.startDate)} to ${fmtDate(leaseLastDay(c))}. Choose dates after ${fmtDate(leaseLastDay(c))}, or another unit.`;
};

/**
 * Sign a lease for an existing tenant on a unit.
 * input: { tenantId, unitId, startDate, endDate | termMonths, rent, rentFrequency, deposit, paymentDay, notes }
 */
/**
 * Validate a new lease without saving anything: the same checks createLease
 * makes (tenant and unit in this organisation, unit available for the
 * dates, term and money rules). Used by createLease and by operations that
 * prepare a lease draft for a person to confirm.
 */
function leaseDraftFields(orgId, input) {
  const tenant = byId(db.tenants, input.tenantId);
  if (!tenant || tenant.organisationId !== orgId) fail('Choose a tenant.', 'tenantId');
  if (tenant.archivedAt) fail(`${tenant.name} is archived. Restore them first.`, 'tenantId');
  const unit = byId(db.units, input.unitId);
  if (!unit || unit.organisationId !== orgId) fail('Choose a room or unit.', 'unitId');
  const property = byId(db.properties, unit.propertyId);
  if (!isLive(unit) || !isLive(property)) fail('This unit or its property is archived.', 'unitId');
  if (unit.status === 'maintenance') fail('This unit is under maintenance. Change its availability before letting it.', 'unitId');

  const startDate = text(input.startDate, 10);
  if (!isDay(startDate)) fail('Choose a start date.', 'startDate');
  const term = termFields(input, { startDate });
  const money = moneyFields(input);
  const conflict = conflictOn(unit.id, startDate, term.endDate);
  if (conflict) fail(describeConflict(conflict), 'startDate');
  // Rent paid up to a date before FIE (an imported lease): FIE tracks rent from the day after.
  let billingFrom = null;
  const paidUpTo = text(input.paidUpTo, 10);
  if (paidUpTo) {
    if (!isDay(paidUpTo)) fail('Enter the date rent is paid up to.', 'paidUpTo');
    if (paidUpTo < addDays(startDate, -1)) fail('Rent can’t be paid up to a date before the lease starts.', 'paidUpTo');
    if (paidUpTo >= term.endDate) fail('Rent is paid for the whole lease. Record the lease as it is, or leave “paid up to” empty.', 'paidUpTo');
    billingFrom = addDays(paidUpTo, 1);
  }
  return { tenant, unit, property, startDate, term, money, notes: text(input.notes, 1000), billingFrom };
}

export async function createLease(orgId, input) {
  await latency(240);
  const { tenant, unit, startDate, term, money, notes, billingFrom } = leaseDraftFields(orgId, input);
  const lease = newLeaseRecord({ tenant, unit, startDate, ...term, money, notes, billingFrom });
  db.leases.push(lease);
  // Signing activates the lease: its full rent schedule and its deposit record.
  const schedule = ensureLeaseSchedule(lease);
  ensureLeaseDeposit(lease);
  audit({ organisationId: orgId, action: 'lease.signed', entity: 'lease', entityId: lease.id, reference: lease.reference, summary: `${tenant.name} · ${unitName(unit.label)} · ${termLabel(lease)} from ${lease.startDate}; ${schedule.created.length} rent ${schedule.created.length === 1 ? 'charge' : 'charges'} scheduled` });
  logActivity({
    organisationId: orgId, propertyId: unit.propertyId, unitId: unit.id, tenantId: tenant.id, leaseId: lease.id, type: 'lease',
    title: 'New lease signed', detail: `${tenant.name} · ${unitName(unit.label)} · ${termLabel(lease, 'term')} from ${fmtDate(lease.startDate)}`,
  });
  syncTenancies();
  commit({ type: 'lease:created', id: lease.id });
  return clone(describeLease(lease));
}

/**
 * Renew: a new lease for the same tenant and unit starting the day after
 * this one ends. The original stays as history ("renewed" once it ends).
 * input: { termMonths | endDate, rent, rentFrequency, deposit, paymentDay, notes }
 */
export async function renewLease(leaseId, input) {
  await latency(240);
  const lease = byId(db.leases, leaseId);
  if (!lease) fail('Lease not found.');
  const status = leaseStatus(lease);
  if (lease.renewedToId) fail('This lease has already been renewed.');
  if (!['active', 'expiring', 'expired'].includes(status)) fail('Only a running or expired lease can be renewed.');
  const tenant = byId(db.tenants, lease.tenantId);
  const unit = byId(db.units, lease.unitId);
  if (!tenant || tenant.archivedAt) fail('The tenant is archived. Restore them first.');
  if (!unit || !isLive(unit)) fail('The unit is archived.');

  // An expired lease renews from today if the unit has been free since; otherwise from the day after it ended.
  const startDate = status === 'expired' && text(input.startDate, 10) ? text(input.startDate, 10) : addDays(lease.endDate, 1);
  if (!isDay(startDate) || startDate <= lease.endDate) fail('The renewal must start after the current lease ends.', 'startDate');
  const term = termFields(input, { startDate });
  const money = moneyFields({ rentFrequency: lease.rentFrequency, deposit: lease.deposit, paymentDay: lease.paymentDay, ...input });
  const conflict = conflictOn(unit.id, startDate, term.endDate, lease.id);
  if (conflict) fail(describeConflict(conflict), 'termMonths');

  const renewal = newLeaseRecord({ tenant, unit, startDate, ...term, money, notes: text(input.notes, 1000), renewedFromId: lease.id });
  db.leases.push(renewal);
  lease.renewedToId = renewal.id;
  const schedule = ensureLeaseSchedule(renewal);
  carryDepositToRenewal(lease, renewal);
  audit({ organisationId: lease.organisationId, action: 'lease.renewed', entity: 'lease', entityId: renewal.id, reference: renewal.reference, summary: `Renewal of ${lease.reference} · ${termLabel(renewal)} from ${renewal.startDate}; ${schedule.created.length} rent charges scheduled` });
  const change = renewal.rent === lease.rent ? 'same rent' : `rent ${lease.rent} → ${renewal.rent}`;
  logActivity({
    organisationId: lease.organisationId, propertyId: lease.propertyId, unitId: unit.id, tenantId: tenant.id, leaseId: renewal.id, type: 'lease',
    title: 'Lease renewed', detail: `${tenant.name} · ${unitName(unit.label)} · ${termLabel(renewal)} from ${fmtDate(renewal.startDate)} · ${change}`,
  });
  syncTenancies();
  commit({ type: 'lease:renewed', id: renewal.id });
  return clone(describeLease(renewal));
}

/**
 * Terminate a running lease early, or cancel one that has not started.
 * input: { lastDay (last day of occupancy), reason, notes, depositReturned }
 * A last day in the future puts the lease on notice (the unit becomes vacant
 * the day after it); today or earlier ends it now and the unit is vacant.
 */
export async function terminateLease(leaseId, input) {
  await latency(240);
  const lease = byId(db.leases, leaseId);
  if (!lease) fail('Lease not found.');
  const status = leaseStatus(lease);
  if (!['active', 'expiring', 'notice', 'upcoming'].includes(status)) fail('This lease has already ended.');
  if (lease.renewedToId) {
    const renewal = byId(db.leases, lease.renewedToId);
    if (renewal && leaseStatus(renewal) !== 'cancelled') fail(`This lease has a renewal starting ${fmtDate(renewal.startDate)}. Cancel the renewal first, then end this lease.`);
  }
  const reason = text(input.reason, 120);
  if (!reason) fail('Choose a reason.', 'reason');
  if (!TERMINATION_REASONS.includes(reason) && reason.length < 3) fail('Describe the reason.', 'reason');

  let lastDay;
  if (status === 'upcoming') {
    lastDay = addDays(lease.startDate, -1); // cancelled before it began
  } else {
    lastDay = text(input.lastDay, 10);
    if (!isDay(lastDay)) fail('Choose the last day of the tenancy.', 'lastDay');
    if (lastDay < lease.startDate) fail(`The tenancy started on ${fmtDate(lease.startDate)}; the last day can’t be before that.`, 'lastDay');
    if (lastDay > lease.endDate) fail(`The lease already ends on ${fmtDate(lease.endDate)}. To extend it, renew it instead.`, 'lastDay');
  }
  const depositReturned = input.depositReturned === '' || input.depositReturned == null ? null : Number(input.depositReturned);
  if (depositReturned !== null && (!Number.isFinite(depositReturned) || depositReturned < 0 || depositReturned > lease.deposit)) {
    fail(`Deposit returned must be from 0 to ${lease.deposit}.`, 'depositReturned');
  }

  const previousLastDay = lease.terminatedOn;
  Object.assign(lease, { terminatedOn: lastDay, terminationReason: reason, terminationNotes: text(input.notes, 1000), depositReturned });
  // On notice and the last day moved later: rent for the extra periods is owed again.
  if (previousLastDay && lastDay > previousLastDay) restoreLeaseCharges(lease, lastDay, `Last day moved from ${previousLastDay} to ${lastDay}`);
  // Rent periods after the last day are no longer owed; anything already paid on them becomes credit.
  cancelChargesAfter(lease, lastDay, status === 'upcoming' ? 'Lease cancelled before it started' : `Lease ended early on ${lastDay}`);
  if (depositReturned !== null && depositReturned > 0) settleDepositOnExit(lease, depositReturned, lastDay < ymd() ? lastDay : ymd());
  if (lease.renewedFromId) {
    // A cancelled renewal reopens its predecessor for renewal.
    const prev = byId(db.leases, lease.renewedFromId);
    if (prev && status === 'upcoming') prev.renewedToId = null;
  }
  const tenant = byId(db.tenants, lease.tenantId);
  const unit = byId(db.units, lease.unitId);
  logActivity({
    organisationId: lease.organisationId, propertyId: lease.propertyId, unitId: lease.unitId, tenantId: lease.tenantId, leaseId: lease.id, type: 'lease',
    title: status === 'upcoming' ? 'Lease cancelled' : 'Lease terminated',
    detail: `${tenant?.name} · ${unitName(unit?.label)} · ${status === 'upcoming' ? 'before it started' : `last day ${fmtDate(lastDay)}`} · ${reason}`,
  });
  syncTenancies();
  commit({ type: 'lease:terminated', id: lease.id });
  return clone(describeLease(lease));
}

/* ---------------------------------------------------------------------- */
/* Status changes beyond sign / renew / end                                */
/* ---------------------------------------------------------------------- */

const requireReason = (input) => {
  const reason = text(input.reason, 200);
  if (reason.length < 3) fail('Give a short reason; it is kept in the history.', 'reason');
  return reason;
};

/**
 * Undo an early end: a lease on notice, terminated or cancelled goes back to
 * running to its agreed end date (or upcoming, if it has not started).
 * The rent charges the early end cancelled are restored. A deposit refund
 * already recorded stays on the deposit; reverse it there if needed.
 * input: { reason }
 */
export async function reinstateLease(leaseId, input = {}) {
  await latency(220);
  const lease = byId(db.leases, leaseId);
  if (!lease) fail('Lease not found.');
  const status = leaseStatus(lease);
  if (!['notice', 'terminated', 'cancelled'].includes(status)) fail('Only a lease that is on notice, terminated or cancelled can be reinstated.');
  const reason = requireReason(input);
  const tenant = byId(db.tenants, lease.tenantId);
  const unit = byId(db.units, lease.unitId);
  if (!tenant || tenant.archivedAt) fail('The tenant is archived. Restore them first.');
  if (!unit || !isLive(unit)) fail('The unit is archived. Restore it first.');
  if (lease.renewedToId) {
    const renewal = byId(db.leases, lease.renewedToId);
    if (renewal && leaseStatus(renewal) !== 'cancelled') fail('This lease already has a renewal.');
  }
  const prev = lease.renewedFromId ? byId(db.leases, lease.renewedFromId) : null;
  if (prev && prev.renewedToId && prev.renewedToId !== lease.id) {
    const other = byId(db.leases, prev.renewedToId);
    if (other && leaseStatus(other) !== 'cancelled') fail(`The earlier lease has since been renewed again (${other.reference || 'another renewal'}). Cancel that renewal first.`);
  }
  const conflict = conflictOn(unit.id, lease.startDate, lease.endDate, lease.id);
  if (conflict) fail(`${describeConflict(conflict)} Reinstating would overlap it.`);

  const before = { status, terminatedOn: lease.terminatedOn, terminationReason: lease.terminationReason };
  Object.assign(lease, { terminatedOn: null, terminationReason: '', terminationNotes: '', depositReturned: null });
  if (prev && !prev.renewedToId) prev.renewedToId = lease.id;
  const restored = restoreLeaseCharges(lease, null, `Lease reinstated: ${reason}`);
  const schedule = ensureLeaseSchedule(lease);
  const now = leaseStatus(lease);
  audit({
    organisationId: lease.organisationId, action: 'lease.reinstated', entity: 'lease', entityId: lease.id, reference: lease.reference, reason,
    summary: `Reinstated from ${status} to ${now}; runs to ${lease.endDate}. ${restored + schedule.created.length} rent ${restored + schedule.created.length === 1 ? 'charge' : 'charges'} owed again`,
    changes: { before, after: { status: now, terminatedOn: null } },
  });
  logActivity({
    organisationId: lease.organisationId, propertyId: lease.propertyId, unitId: unit.id, tenantId: tenant.id, leaseId: lease.id, type: 'lease',
    title: status === 'notice' ? 'Notice withdrawn' : 'Lease reinstated', detail: `${tenant.name} · ${unitName(unit.label)} · runs to ${fmtDate(lease.endDate)} · ${reason}`,
  });
  syncTenancies();
  commit({ type: 'lease:reinstated', id: lease.id });
  return clone(describeLease(lease));
}

/**
 * Extend a running or expired lease to a later end date (an expired lease
 * becomes current again). Rent for the added periods is scheduled.
 * input: { endDate, reason }
 */
export async function extendLease(leaseId, input = {}) {
  await latency(220);
  const lease = byId(db.leases, leaseId);
  if (!lease) fail('Lease not found.');
  const status = leaseStatus(lease);
  if (!['active', 'expiring', 'expired', 'upcoming'].includes(status)) fail(status === 'notice' ? 'This lease is on notice. Withdraw the notice first, or change its last day.' : 'Only an upcoming, running or expired lease can be extended.');
  if (lease.renewedToId) {
    const renewal = byId(db.leases, lease.renewedToId);
    if (renewal && leaseStatus(renewal) !== 'cancelled') fail('This lease has a renewal. Change or cancel the renewal instead.');
    lease.renewedToId = null; // the cancelled renewal no longer follows it
  }
  const reason = requireReason(input);
  const endDate = text(input.endDate, 10);
  if (!isDay(endDate)) fail('Choose the new end date.', 'endDate');
  if (endDate <= lease.endDate) fail(`Choose a date after the current end, ${fmtDate(lease.endDate)}. To end sooner, end the lease early.`, 'endDate');
  if (endDate > endOfTerm(lease.startDate, MAX_TERM_MONTHS)) fail(`Leases can run for up to ${MAX_TERM_MONTHS / 12} years. Renew instead.`, 'endDate');
  if (status === 'expired' && endDate < ymd()) fail('The new end date is still in the past. Choose today or later.', 'endDate');
  const unit = byId(db.units, lease.unitId);
  const conflict = conflictOn(unit.id, addDays(lease.endDate, 1), endDate, lease.id);
  if (conflict) fail(describeConflict(conflict), 'endDate');

  const before = { status, endDate: lease.endDate };
  lease.endDate = endDate;
  lease.termMonths = Math.max(1, Math.round((daysBetweenDays(lease.startDate, endDate) + 1) / 30.44));
  const schedule = ensureLeaseSchedule(lease);
  const now = leaseStatus(lease);
  audit({
    organisationId: lease.organisationId, action: 'lease.extended', entity: 'lease', entityId: lease.id, reference: lease.reference, reason,
    summary: `Extended from ${before.endDate} to ${endDate} (${status} → ${now}); ${schedule.created.length} rent ${schedule.created.length === 1 ? 'charge' : 'charges'} scheduled`,
    changes: { before, after: { status: now, endDate } },
  });
  logActivity({
    organisationId: lease.organisationId, propertyId: lease.propertyId, unitId: lease.unitId, tenantId: lease.tenantId, leaseId: lease.id, type: 'lease',
    title: 'Lease extended', detail: `${byId(db.tenants, lease.tenantId)?.name} · ${unitName(unit?.label)} · now ends ${fmtDate(endDate)} · ${reason}`,
  });
  syncTenancies();
  commit({ type: 'lease:extended', id: lease.id });
  return clone(describeLease(lease));
}

/**
 * Change the dates of a lease that has not started (including moving the
 * tenant in today). Only while nothing has been paid against it: its
 * scheduled charges are superseded and rebuilt from the new dates.
 * input: { startDate, endDate, reason }
 */
export async function rescheduleLease(leaseId, input = {}) {
  await latency(220);
  const lease = byId(db.leases, leaseId);
  if (!lease) fail('Lease not found.');
  if (leaseStatus(lease) !== 'upcoming') fail('Only a lease that has not started can have its dates changed. Extend it, or end it early, instead.');
  const reason = requireReason(input);
  const startDate = text(input.startDate, 10);
  if (!isDay(startDate)) fail('Choose the start date.', 'startDate');
  if (startDate < ymd()) fail('The start date can’t be in the past. Choose today or later.', 'startDate');
  const term = termFields({ endDate: input.endDate }, { startDate });
  const paid = db.charges.some((c) => c.leaseId === lease.id && db.allocations.some((a) => a.chargeId === c.id && !a.releasedAt));
  if (paid) fail('Payments have been recorded against this lease. Reverse them first, or cancel the lease and sign a new one.');
  if (lease.renewedFromId) {
    const prev = byId(db.leases, lease.renewedFromId);
    if (prev && startDate <= leaseLastDay(prev)) fail(`This is a renewal: it must start after the previous lease ends (${fmtDate(leaseLastDay(prev))}).`, 'startDate');
  }
  const conflict = conflictOn(lease.unitId, startDate, term.endDate, lease.id);
  if (conflict) fail(describeConflict(conflict), 'startDate');

  const before = { startDate: lease.startDate, endDate: lease.endDate };
  supersedeLeaseSchedule(lease, `Lease dates changed: ${reason}`);
  Object.assign(lease, { startDate, endDate: term.endDate, termMonths: term.termMonths, billingFrom: startDate });
  const schedule = ensureLeaseSchedule(lease);
  const now = leaseStatus(lease);
  audit({
    organisationId: lease.organisationId, action: 'lease.rescheduled', entity: 'lease', entityId: lease.id, reference: lease.reference, reason,
    summary: `Dates changed from ${before.startDate} – ${before.endDate} to ${startDate} – ${term.endDate} (now ${now}); ${schedule.created.length} rent charges rescheduled`,
    changes: { before, after: { startDate, endDate: term.endDate } },
  });
  logActivity({
    organisationId: lease.organisationId, propertyId: lease.propertyId, unitId: lease.unitId, tenantId: lease.tenantId, leaseId: lease.id, type: 'lease',
    title: now === 'upcoming' ? 'Lease dates changed' : 'Tenant moved in', detail: `${byId(db.tenants, lease.tenantId)?.name} · ${unitName(byId(db.units, lease.unitId)?.label)} · ${fmtDate(startDate)} – ${fmtDate(term.endDate)} · ${reason}`,
  });
  syncTenancies();
  commit({ type: 'lease:rescheduled', id: lease.id });
  return clone(describeLease(lease));
}

/** Change the terms that do not affect dates or occupancy. input: { deposit, paymentDay, notes } */
export async function updateLease(leaseId, input) {
  await latency(180);
  const lease = byId(db.leases, leaseId);
  if (!lease) fail('Lease not found.');
  const money = moneyFields({ rent: lease.rent, rentFrequency: lease.rentFrequency, ...input, rent: lease.rent });
  Object.assign(lease, { deposit: money.deposit, paymentDay: money.paymentDay, notes: text(input.notes, 1000) });
  syncDepositExpected(lease);
  logActivity({ organisationId: lease.organisationId, propertyId: lease.propertyId, unitId: lease.unitId, tenantId: lease.tenantId, leaseId, type: 'lease', title: 'Lease details updated', detail: `${byId(db.tenants, lease.tenantId)?.name} · ${unitName(byId(db.units, lease.unitId)?.label)}` });
  commit({ type: 'lease:updated', id: leaseId });
  return clone(describeLease(lease));
}

/** Units that can be offered in the lease form, grouped by property. */
export async function listLettableUnits(orgId) {
  await latency(40);
  const now = new Date();
  return clone(db.properties
    .filter((p) => p.organisationId === orgId && isLive(p))
    .map((p) => ({
      id: p.id,
      name: p.name,
      depositPercent: p.depositPercent ?? null,
      units: db.units
        .filter((u) => u.propertyId === p.id && isLive(u))
        .sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }))
        .map((u) => {
          const upcoming = db.leases.find((l) => l.unitId === u.id && leaseStatus(l, now) === 'upcoming');
          return {
            id: u.id, label: u.label, type: u.type, status: u.status, rent: u.rent, rentFrequency: u.rentFrequency,
            room: u.room || null, bed: u.bed || null,
            ...roomGenderOf(u), // hostels: girls / boys / mixed
            tenantName: u.tenantId ? byId(db.tenants, u.tenantId)?.name : null,
            freeFrom: u.leaseId ? addDays(leaseLastDay(byId(db.leases, u.leaseId)), 1) : null,
            upcomingTenant: upcoming ? byId(db.tenants, upcoming.tenantId)?.name : null,
          };
        }),
    }))
    .filter((p) => p.units.length)
    .sort((a, b) => a.name.localeCompare(b.name)));
}

/*
 * Check-only versions of the create rules. They never save or change
 * anything; they return the cleaned values or throw the same
 * ValidationError the real create would. Shared by the forms' services and
 * the operation catalogue (operations.js) so drafts follow one set of rules.
 */
export function checkTenantInput(orgId, input = {}) {
  return clone(tenantFields(input, orgId));
}

/**
 * The dates and money of a lease on their own (no tenant or unit yet), for a
 * spreadsheet import that creates them in the same go. Same rules as createLease.
 */
export function checkLeaseTerms(input = {}) {
  const startDate = text(input.startDate, 10);
  if (!isDay(startDate)) fail('Enter the lease start date.', 'startDate');
  const term = termFields(input, { startDate });
  const money = moneyFields(input);
  const paidUpTo = text(input.paidUpTo, 10);
  if (paidUpTo) {
    if (!isDay(paidUpTo)) fail('Enter the date rent is paid up to.', 'paidUpTo');
    if (paidUpTo < addDays(startDate, -1)) fail('Rent can’t be paid up to a date before the lease starts.', 'paidUpTo');
    if (paidUpTo >= term.endDate) fail('Rent is paid for the whole lease: leave “paid up to” empty or check the dates.', 'paidUpTo');
  }
  return { startDate, ...term, ...money, billingFrom: paidUpTo ? addDays(paidUpTo, 1) : startDate };
}

export function checkLeaseInput(orgId, input = {}) {
  const d = leaseDraftFields(orgId, input);
  return {
    tenantId: d.tenant.id, tenantName: d.tenant.name,
    unitId: d.unit.id, unitLabel: d.unit.label, propertyId: d.property.id, propertyName: d.property.name,
    startDate: d.startDate, ...clone(d.term), ...clone(d.money), notes: d.notes,
  };
}

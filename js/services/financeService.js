/**
 * Finance (Phase 4): rent charges and schedules, payments and their
 * allocations, receipts, credits, security deposits, expenses, arrears
 * follow-up, the financial dashboard and reports, and the audit trail.
 *
 * Re-exported by js/services/repository.js. Balances and statuses come
 * from js/services/ledger.js; nothing here stores a running total.
 *
 * Rules enforced here, as the database will enforce them:
 *  - every record carries its organisation, and every write checks that
 *    the records it links (tenant, lease, charge, property…) belong to it;
 *  - amounts are integer minor units in the organisation's currency;
 *  - one rent charge per lease and billing period (a cancelled charge
 *    still occupies its period, so it is never silently re-created);
 *  - a payment is split into allocations, one per charge it settles; it
 *    can never be allocated beyond a charge's balance, and anything left
 *    over must be accepted explicitly as unapplied (advance) credit;
 *  - confirmed payments are never edited or deleted: a mistake is
 *    corrected by a reversal with a reason, which releases its allocations;
 *  - charges are edited only before anything is paid or adjusted; after
 *    that, changes are adjustments (with a reason and approver) or a
 *    cancellation (with a reason), and both are kept;
 *  - deposits are held money, not income: their receipts, deductions and
 *    refunds live in their own ledger and never enter rent figures;
 *  - every write records who did it and when, in the audit log.
 *
 * DEMONSTRATION: payments are recorded manually by staff from money they
 * have received. FIE processes no payments and contacts no payment
 * provider. With Supabase, recordPayment and the other money writes become
 * database functions (RPC) that run in one transaction, with RLS limiting
 * each organisation to its own rows.
 */

import { db, byId, latency, clone, newId, commit, logActivity, touch } from './demoDatabase.js';
import { ValidationError } from './errors.js';
import { enrich, ofOrg, ofOrgAll } from './relations.js';
import { actorName, visible } from './access.js';
import {
  ledgerIndex, chargeState, chargeView, paymentState, paymentView, allocationLines, chargeAllocationLines,
  depositState, depositView, expenseView, balancesOf, nextReference, methodLabel,
} from './ledger.js';
import { rentPeriods } from './rentSchedule.js';
import { leaseStatus, isCurrentLease, leaseLastDay } from './metrics.js';
import { ymd, isDay, addDays, daysBetweenDays } from '../utils/dates.js';
import { toMinor, fromMinor, parseMoney, sumMinor } from '../utils/money.js';
import { periodBuckets, inPeriod } from '../utils/periods.js';
import { invoiceTitle, lineAmount, parseQuantity } from '../utils/invoice.js';
import {
  PAYMENT_METHODS, MOMO_NETWORKS, EXPENSE_CATEGORIES, DEPOSIT_TXN_TYPES, FOLLOW_UP_TYPES, UNIT_TYPES,
} from '../data/catalog.js';

const fail = (message, field) => { throw new ValidationError(message, field); };
const text = (v, max = 200) => (v == null ? '' : String(v).trim()).slice(0, max);
const actor = () => actorName();
const nowIso = () => new Date().toISOString();
const PHONE = /^(\+233|0)\d{9}$/;
/** Methods that always leave a reference (MoMo ID, bank or cheque number…). */
const REFERENCE_REQUIRED = new Set(['bank_transfer', 'mobile_money', 'cheque', 'card']);

function orgOf(orgId) {
  const org = byId(db.organisations, orgId);
  if (!org) fail('Organisation not found.');
  return org;
}
const currencyOf = (orgId) => byId(db.organisations, orgId)?.currency || 'GHS';

/** Amount typed by a user → minor units, or a field error. */
function amountField(value, field, { label = 'Amount', allowZero = false, currency = 'GHS', max = 100_000_000_00 } = {}) {
  const minor = parseMoney(value, currency);
  if (minor === null) fail(`Enter ${label.toLowerCase()} as a number with up to two decimals.`, field);
  if (!allowZero && minor <= 0) fail(`${label} must be more than zero.`, field);
  if (minor > max) fail(`${label} looks too large. Check the figure.`, field);
  return minor;
}

function dayField(value, field, { label = 'Date', notFuture = false, required = true } = {}) {
  const v = text(value, 10);
  if (!v && !required) return null;
  if (!isDay(v)) fail(`Choose ${label.toLowerCase()}.`, field);
  if (notFuture && v > ymd()) fail(`${label} can’t be in the future.`, field);
  if (v < '2000-01-01') fail(`${label} looks too early.`, field);
  return v;
}

// The audit trail lives in audit.js; re-exported for existing imports.
export { audit } from './audit.js';
import { audit } from './audit.js';
import { unitName } from '../utils/unitName.js';

const money = (minor, cur) => {
  const n = fromMinor(minor, cur);
  return `${cur} ${n.toLocaleString('en-GH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

/* ====================================================================== */
/* Rent charges and schedules                                              */
/* ====================================================================== */

function chargeRecord(lease, { kind = 'rent', description, amountMinor, periodStart, periodEnd, issueDate, dueDate, source }) {
  const charge = {
    id: newId('chg'),
    organisationId: lease.organisationId,
    reference: nextReference(lease.organisationId, 'CHG'),
    kind,
    propertyId: lease.propertyId,
    unitId: lease.unitId,
    tenantId: lease.tenantId,
    leaseId: lease.id,
    description,
    currency: currencyOf(lease.organisationId),
    amountMinor,
    periodStart,
    periodEnd,
    issueDate,
    dueDate,
    source,
    cancelledAt: null,
    cancelReason: '',
    cancelledBy: null,
    createdAt: nowIso(),
    createdBy: actor(),
  };
  db.charges.push(charge);
  return charge;
}

/**
 * Create the lease's missing rent charges (optionally only periods starting
 * within from–to). Idempotent: a period that already has a charge —
 * cancelled ones included — is skipped. Returns { created, skipped }.
 */
export function ensureLeaseSchedule(lease, { from = null, to = null } = {}) {
  if (leaseStatus(lease) === 'cancelled') return { created: [], skipped: 0 };
  // A cancelled charge still holds its period (no duplicates after an early end), unless it
  // was superseded because the lease's dates were changed before it started.
  const existing = new Set(db.charges.filter((c) => c.leaseId === lease.id && c.kind === 'rent' && !c.supersededAt).map((c) => c.periodStart));
  const created = [];
  let skipped = 0;
  for (const period of rentPeriods(lease, { currency: currencyOf(lease.organisationId), from, to })) {
    if (existing.has(period.periodStart)) { skipped += 1; continue; }
    created.push(chargeRecord(lease, { ...period, source: 'schedule' }));
    existing.add(period.periodStart);
  }
  if (created.length) touch();
  return { created, skipped };
}

/** "Generate charges" on a lease. Safe to repeat: it only fills gaps. */
export async function generateLeaseCharges(leaseId, { from = null, to = null } = {}) {
  await latency(160);
  const lease = byId(db.leases, leaseId);
  if (!lease) fail('Lease not found.');
  if (leaseStatus(lease) === 'cancelled') fail('This lease was cancelled before it started, so it has no rent to charge.');
  const { created, skipped } = ensureLeaseSchedule(lease, { from, to });
  if (created.length) {
    audit({
      organisationId: lease.organisationId, action: 'charges.generated', entity: 'lease', entityId: lease.id, reference: lease.reference,
      summary: `${created.length} rent ${created.length === 1 ? 'charge' : 'charges'} generated from the lease terms (${created[0].description}${created.length > 1 ? ` … ${created.at(-1).description}` : ''})`,
    });
    commit({ type: 'charges:generated', id: leaseId });
  }
  return { created: created.length, skipped };
}

/** Fill missing rent charges for every lease with periods starting between from and to. */
export async function generateChargesForPeriod(orgId, { from, to, propertyId = '' } = {}) {
  await latency(220);
  orgOf(orgId);
  const start = dayField(from, 'from', { label: 'Start date' });
  const end = dayField(to, 'to', { label: 'End date' });
  if (end < start) fail('The end date must be on or after the start date.', 'to');
  if (daysBetweenDays(start, end) > 731) fail('Choose a period of up to two years.', 'to');
  let created = 0;
  let skipped = 0;
  let leases = 0;
  for (const lease of ofOrgAll(db.leases, orgId)) {
    if (propertyId && lease.propertyId !== propertyId) continue;
    const r = ensureLeaseSchedule(lease, { from: start, to: end });
    created += r.created.length;
    skipped += r.skipped;
    if (r.created.length) leases += 1;
  }
  if (created) {
    audit({ organisationId: orgId, action: 'charges.generated', entity: 'organisation', entityId: orgId, summary: `${created} rent charges generated for periods ${start} to ${end} across ${leases} leases${propertyId ? ` at ${byId(db.properties, propertyId)?.name}` : ''}` });
    commit({ type: 'charges:generated', id: orgId });
  }
  return { created, skipped, leases };
}

/** Cancel a charge, releasing anything paid on it back to the payment as credit. */
function cancelChargeRecord(charge, reason, notes = '') {
  const releasedMinor = releaseAllocations(db.allocations.filter((a) => a.chargeId === charge.id && !a.releasedAt), `Charge ${charge.reference} cancelled`);
  Object.assign(charge, { cancelledAt: nowIso(), cancelReason: reason, cancelNotes: notes, cancelledBy: actor() });
  touch();
  return releasedMinor;
}

function releaseAllocations(allocations, reason) {
  let released = 0;
  for (const a of allocations) {
    Object.assign(a, { releasedAt: nowIso(), releasedBy: actor(), releaseReason: reason });
    released += a.amountMinor;
  }
  if (allocations.length) touch();
  return released;
}

/**
 * Called when a lease ends early or is cancelled: rent periods starting
 * after the last day are cancelled. Money already paid on them becomes
 * unapplied credit on the tenant's account, visible and reusable.
 */
/**
 * Reinstating a lease (or moving its last day later): restore the rent
 * charges its early end cancelled, for periods starting on or before
 * `upTo` (default: all). Money released from them stays as tenant credit,
 * to apply again. Returns the number restored.
 */
export function restoreLeaseCharges(lease, upTo = null, note = 'Lease reinstated') {
  const ended = /^Lease (ended early|cancelled before it started)/;
  let count = 0;
  for (const c of db.charges) {
    if (c.leaseId !== lease.id || c.kind !== 'rent' || !c.cancelledAt || c.supersededAt) continue;
    if (!(c.cancelledWithLease || ended.test(c.cancelReason || ''))) continue;
    if (upTo && c.periodStart > upTo) continue;
    Object.assign(c, { cancelledAt: null, cancelReason: '', cancelNotes: '', cancelledBy: null, cancelledWithLease: false, restoredAt: nowIso(), restoredBy: actor(), restoreReason: note });
    count += 1;
  }
  if (count) {
    touch();
    audit({ organisationId: lease.organisationId, action: 'charges.restored', entity: 'lease', entityId: lease.id, reference: lease.reference, summary: `${count} rent ${count === 1 ? 'charge' : 'charges'} restored: ${note}` });
  }
  return count;
}

/**
 * An upcoming lease's dates changed: its scheduled rent charges (none paid)
 * are superseded (kept, cancelled, out of the schedule) and the schedule is
 * rebuilt from the new dates.
 */
export function supersedeLeaseSchedule(lease, reason) {
  let count = 0;
  for (const c of db.charges) {
    if (c.leaseId !== lease.id || c.kind !== 'rent' || c.supersededAt) continue;
    if (!c.cancelledAt) cancelChargeRecord(c, reason);
    c.supersededAt = nowIso();
    count += 1;
  }
  if (count) touch();
  return count;
}

export function cancelChargesAfter(lease, lastDay, reason) {
  let count = 0;
  let released = 0;
  for (const c of db.charges) {
    if (c.leaseId !== lease.id || c.kind !== 'rent' || c.cancelledAt || c.periodStart <= lastDay) continue;
    released += cancelChargeRecord(c, reason);
    c.cancelledWithLease = true; // so reinstating the lease can restore exactly these
    count += 1;
  }
  if (count) {
    audit({ organisationId: lease.organisationId, action: 'charges.cancelled', entity: 'lease', entityId: lease.id, reference: lease.reference, summary: `${count} future rent ${count === 1 ? 'charge' : 'charges'} cancelled: ${reason}${released ? `. ${money(released, currencyOf(lease.organisationId))} already paid became tenant credit` : ''}` });
  }
  return { count, released };
}

/** A bill's items as typed: [{ description, quantity, price }] → lines in minor units. */
function billLines(rows, cur) {
  if (!Array.isArray(rows) || !rows.length) fail('Add at least one item.');
  if (rows.length > 20) fail('A bill can have up to 20 items.');
  const lines = rows.map((r, i) => {
    const description = text(r.description, 120);
    if (description.length < 3) fail('Say what the bill is for.', `item-${i}`);
    const quantity = parseQuantity(r.quantity);
    if (!quantity) fail('Enter a quantity above zero.', `quantity-${i}`);
    const unitMinor = amountField(r.price, `price-${i}`, { label: 'Price', currency: cur });
    return { description, quantity, unitMinor, amountMinor: lineAmount(quantity, unitMinor) };
  });
  amountField(fromMinor(sumMinor(lines, (l) => l.amountMinor), cur), 'price-0', { label: 'Total', currency: cur });
  return lines;
}

/**
 * A one-off or custom charge on a lease (custom payment arrangements,
 * service charge, a missing period…). input: { leaseId, kind, description,
 * amount, dueDate, issueDate?, periodStart?, periodEnd? }. A bill may give
 * `lines` instead of a description and amount (see billLines).
 */
export async function createCharge(orgId, input) {
  await latency(180);
  const lease = byId(db.leases, input.leaseId);
  if (!lease || lease.organisationId !== orgId) fail('Choose a lease.', 'leaseId');
  const cur = currencyOf(orgId);
  const kind = input.kind === 'rent' ? 'rent' : 'other';
  const lines = input.bill && input.lines ? billLines(input.lines, cur) : null;
  const description = lines ? invoiceTitle(lines) : text(input.description, 120);
  if (description.length < 3) fail('Describe the charge, e.g. “Rent · Jan–Mar 2027 (instalment 1 of 2)”.', 'description');
  const amountMinor = lines ? sumMinor(lines, (l) => l.amountMinor) : amountField(input.amount, 'amount', { currency: cur });
  const dueDate = dayField(input.dueDate, 'dueDate', { label: 'Due date' });
  const periodStart = dayField(input.periodStart || dueDate, 'periodStart', { label: 'Period start' });
  const periodEnd = dayField(input.periodEnd || periodStart, 'periodEnd', { label: 'Period end' });
  if (periodEnd < periodStart) fail('The period must end on or after it starts.', 'periodEnd');
  const issueDate = dayField(input.issueDate || (ymd() < dueDate ? ymd() : dueDate), 'issueDate', { label: 'Issue date' });
  if (issueDate > dueDate) fail('A charge must be issued on or before its due date.', 'issueDate');
  if (kind === 'rent' && db.charges.some((c) => c.leaseId === lease.id && c.kind === 'rent' && c.periodStart === periodStart)) {
    fail(`This lease already has a rent charge for the period starting ${periodStart}. Adjust that charge instead of adding another.`, 'periodStart');
  }
  const charge = chargeRecord(lease, { kind, description, amountMinor, periodStart, periodEnd, issueDate, dueDate, source: 'manual' });
  if (text(input.notes, 400)) charge.notes = text(input.notes, 400);
  // A bill: the tenant reads this reference and note in their portal (staff notes stay with the office).
  if (input.bill) charge.bill = { lines: lines || [{ description, quantity: 1, unitMinor: amountMinor, amountMinor }], reference: text(input.billReference, 60), note: text(input.billNote, 300), sentAt: nowIso() };
  audit({ organisationId: orgId, action: 'charge.created', entity: 'charge', entityId: charge.id, reference: charge.reference, summary: `${description} · ${money(amountMinor, cur)} due ${dueDate}` });
  logActivity({ organisationId: orgId, propertyId: lease.propertyId, unitId: lease.unitId, tenantId: lease.tenantId, leaseId: lease.id, type: 'charge', title: charge.bill ? 'Bill written' : 'Charge added', detail: `${byId(db.tenants, lease.tenantId)?.name} · ${description}`, amount: fromMinor(amountMinor, cur) });
  commit({ type: 'charge:created', id: charge.id });
  return clone(chargeView(charge));
}

/** Edit a charge nobody has paid or adjusted yet. input: { description, amount, dueDate, issueDate } */
export async function updateCharge(chargeId, input) {
  await latency(160);
  const charge = byId(db.charges, chargeId);
  if (!charge) fail('Charge not found.');
  if (charge.cancelledAt) fail('This charge is cancelled.');
  const s = chargeState(charge);
  if (s.paidMinor > 0 || s.adjustmentMinor !== 0) fail('Payments or adjustments are recorded against this charge. Record an adjustment instead of editing it.');
  const typed = charge.bill && input.lines ? billLines(input.lines, charge.currency) : null;
  const description = typed ? invoiceTitle(typed) : text(input.description, 120);
  if (description.length < 3) fail('Describe the charge.', 'description');
  const amountMinor = typed ? sumMinor(typed, (l) => l.amountMinor) : amountField(input.amount, 'amount', { currency: charge.currency });
  const dueDate = dayField(input.dueDate, 'dueDate', { label: 'Due date' });
  const issueDate = dayField(input.issueDate || charge.issueDate, 'issueDate', { label: 'Issue date' });
  if (issueDate > dueDate) fail('A charge must be issued on or before its due date.', 'issueDate');
  const before = { description: charge.description, amountMinor: charge.amountMinor, dueDate: charge.dueDate, issueDate: charge.issueDate };
  const after = { description, amountMinor, dueDate, issueDate };
  const changed = Object.keys(after).filter((k) => after[k] !== before[k]);
  // The items always add up to the amount: changing a bill without them makes it one item.
  const lines = typed || (charge.bill && changed.some((k) => k === 'description' || k === 'amountMinor') ? [{ description, quantity: 1, unitMinor: amountMinor, amountMinor }] : charge.bill?.lines);
  if (typed && JSON.stringify(typed) !== JSON.stringify(charge.bill.lines)) { before.items = charge.bill.lines || null; after.items = typed; changed.push('items'); }
  if (charge.bill) {
    for (const [k, v] of [['reference', text(input.billReference ?? charge.bill.reference, 60)], ['note', text(input.billNote ?? charge.bill.note, 300)]]) {
      if (v !== charge.bill[k]) { before[`bill ${k}`] = charge.bill[k]; after[`bill ${k}`] = v; changed.push(`bill ${k}`); }
    }
  }
  if (!changed.length) return clone(chargeView(charge));
  Object.assign(charge, { description, amountMinor, dueDate, issueDate, updatedAt: nowIso(), updatedBy: actor() });
  if (charge.bill) charge.bill = { ...charge.bill, ...(lines ? { lines } : {}), reference: after['bill reference'] ?? charge.bill.reference, note: after['bill note'] ?? charge.bill.note };
  audit({
    organisationId: charge.organisationId, action: 'charge.edited', entity: 'charge', entityId: charge.id, reference: charge.reference,
    summary: `Edited ${changed.map((k) => ({ amountMinor: 'amount', dueDate: 'due date', issueDate: 'issue date', description: 'description' })[k] || k).join(', ')}`,
    changes: Object.fromEntries(changed.map((k) => [k, { from: before[k], to: after[k] }])),
    reason: text(input.reason, 200),
  });
  commit({ type: 'charge:updated', id: charge.id });
  return clone(chargeView(charge));
}

/**
 * Record an approved adjustment. input: { direction: 'increase'|'decrease',
 * amount, reason, approvedBy, notes }. A decrease can't take the amount due
 * below what has already been paid (refund the tenant from their credit instead).
 */
export async function adjustCharge(chargeId, input) {
  await latency(180);
  const charge = byId(db.charges, chargeId);
  if (!charge) fail('Charge not found.');
  if (charge.cancelledAt) fail('This charge is cancelled.');
  const direction = input.direction === 'increase' ? 1 : -1;
  const amountMinor = amountField(input.amount, 'amount', { currency: charge.currency });
  const reason = text(input.reason, 160);
  if (reason.length < 3) fail('Give the reason for the adjustment.', 'reason');
  const approvedBy = text(input.approvedBy, 80);
  if (approvedBy.length < 2) fail('Name who approved it.', 'approvedBy');
  const s = chargeState(charge);
  if (direction < 0 && s.effectiveMinor - amountMinor < s.paidMinor) {
    fail(`Only ${money(s.outstandingMinor, charge.currency)} is unpaid on this charge, so it can be reduced by at most that.`, 'amount');
  }
  const adjustment = {
    id: newId('adj'), organisationId: charge.organisationId, reference: nextReference(charge.organisationId, 'ADJ'),
    chargeId: charge.id, leaseId: charge.leaseId, tenantId: charge.tenantId, propertyId: charge.propertyId, unitId: charge.unitId,
    currency: charge.currency, amountMinor: direction * amountMinor, reason, approvedBy, notes: text(input.notes, 400),
    createdAt: nowIso(), createdBy: actor(),
  };
  db.adjustments.push(adjustment);
  touch();
  audit({ organisationId: charge.organisationId, action: 'charge.adjusted', entity: 'charge', entityId: charge.id, reference: charge.reference, summary: `${direction > 0 ? 'Increased' : 'Reduced'} by ${money(amountMinor, charge.currency)} (${adjustment.reference}), approved by ${approvedBy}`, reason });
  logActivity({ organisationId: charge.organisationId, propertyId: charge.propertyId, unitId: charge.unitId, tenantId: charge.tenantId, leaseId: charge.leaseId, type: 'adjustment', title: `Charge ${direction > 0 ? 'increased' : 'reduced'}`, detail: `${charge.description} · ${reason}` });
  commit({ type: 'charge:adjusted', id: charge.id });
  return clone(chargeView(charge));
}

/** Cancel an incorrect charge. Anything paid on it becomes tenant credit. input: { reason, notes } */
export async function cancelCharge(chargeId, input) {
  await latency(160);
  const charge = byId(db.charges, chargeId);
  if (!charge) fail('Charge not found.');
  if (charge.cancelledAt) fail('This charge is already cancelled.');
  const reason = text(input.reason, 160);
  if (reason.length < 3) fail('Give the reason for cancelling.', 'reason');
  const released = cancelChargeRecord(charge, reason, text(input.notes, 400));
  audit({ organisationId: charge.organisationId, action: 'charge.cancelled', entity: 'charge', entityId: charge.id, reference: charge.reference, summary: `Cancelled ${charge.description}${released ? `; ${money(released, charge.currency)} already paid moved to tenant credit` : ''}`, reason });
  logActivity({ organisationId: charge.organisationId, propertyId: charge.propertyId, unitId: charge.unitId, tenantId: charge.tenantId, leaseId: charge.leaseId, type: 'archive', title: 'Charge cancelled', detail: `${charge.description} · ${reason}` });
  commit({ type: 'charge:cancelled', id: charge.id });
  return clone({ ...chargeView(charge), releasedToCredit: fromMinor(released, charge.currency) });
}

/* ---- Charge reads ------------------------------------------------------ */

const STATUS_ORDER = { overdue: 0, partial: 1, unpaid: 2, upcoming: 3, paid: 4, cancelled: 5 };
const CHARGE_SORTS = {
  due_desc: (a, b) => (a.dueDate < b.dueDate ? 1 : a.dueDate > b.dueDate ? -1 : 0),
  due_asc: (a, b) => (a.dueDate < b.dueDate ? -1 : a.dueDate > b.dueDate ? 1 : 0),
  balance: (a, b) => b.outstandingMinor - a.outstandingMinor,
  tenant: (a, b) => (a.tenantName || '').localeCompare(b.tenantName || ''),
  status: (a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || (a.dueDate < b.dueDate ? -1 : 1),
};

/**
 * filters: { status ('all' | 'open' | a status | 'issued'), propertyId, tenantId,
 * leaseId, from, to (due date), query, sort, limit }
 */
export async function listCharges(orgId, filters = {}) {
  await latency(60);
  const { status = 'issued', propertyId = '', tenantId = '', leaseId = '', from = '', to = '', query = '', sort = 'due_desc', limit = 0 } = filters;
  const now = new Date();
  const q = text(query).toLowerCase();
  let list = ofOrg(db.charges, orgId)
    .filter((c) => (!propertyId || c.propertyId === propertyId) && (!tenantId || c.tenantId === tenantId) && (!leaseId || c.leaseId === leaseId))
    .filter((c) => (!from || c.dueDate >= from) && (!to || c.dueDate <= to))
    .map((c) => chargeView(c, now))
    .filter((c) => {
      if (status === 'all') return true;
      if (status === 'issued') return c.status !== 'upcoming';
      if (status === 'open') return c.outstandingMinor > 0 && c.status !== 'upcoming';
      return c.status === status;
    })
    .filter((c) => !q || `${c.reference} ${c.tenantName} ${c.propertyName} ${c.unitLabel} ${c.description} ${c.leaseReference}`.toLowerCase().includes(q));
  list.sort(CHARGE_SORTS[sort] || CHARGE_SORTS.due_desc);
  if (limit) list = list.slice(0, limit);
  return clone(list);
}

/** Open charges a payment can settle: due or upcoming with a balance. */
export async function listOpenCharges(orgId, { tenantId = '', leaseId = '' } = {}) {
  await latency(30);
  const now = new Date();
  return clone(ofOrg(db.charges, orgId)
    .filter((c) => (!tenantId || c.tenantId === tenantId) && (!leaseId || c.leaseId === leaseId))
    .map((c) => chargeView(c, now))
    .filter((c) => c.outstandingMinor > 0)
    .sort(CHARGE_SORTS.due_asc));
}

export async function getCharge(chargeId) {
  await latency(60);
  const charge = byId(db.charges, chargeId);
  if (!charge) return null;
  const tenant = byId(db.tenants, charge.tenantId);
  return clone({
    ...chargeView(charge),
    tenantPhone: tenant?.phone || '',
    allocations: chargeAllocationLines(chargeId),
    adjustments: db.adjustments.filter((a) => a.chargeId === chargeId).map((a) => ({ ...a, amount: fromMinor(a.amountMinor, a.currency) })),
    followUps: db.followUps.filter((f) => f.chargeId === chargeId).map(followUpView),
    audit: db.auditLog.filter((a) => a.entityId === chargeId),
  });
}

/* ====================================================================== */
/* Payments                                                                */
/* ====================================================================== */

// References compare without spaces, dashes or other punctuation, in any case (MM-T 0001 = mmt0001).
const normRef = (v) => text(v, 80).replace(/[^0-9a-z]/gi, '').toUpperCase();

/**
 * The confirmed payment already carrying this transaction reference, if any.
 * With tenantId, only that tenant's payments count: one transfer (say a
 * parent paying for two students) may be recorded once for each tenant.
 */
function duplicateReference(orgId, ref, excludeId = null, tenantId = null) {
  const key = normRef(ref);
  if (!key) return null;
  return db.payments.find((p) => p.organisationId === orgId && p.id !== excludeId && p.status !== 'reversed' && (!tenantId || p.tenantId === tenantId) && normRef(p.transactionRef) === key) || null;
}

/**
 * Money received is recorded once per tenant: a transaction reference (MoMo
 * ID, bank or cheque number) already on this tenant's rent payment or
 * deposit receipt, not reversed, can't be used again. Another tenant may
 * share it, since one transfer can pay for several tenants. Refunds paid
 * out are checked among refunds. Returns a sentence naming where it is
 * already recorded, or ''.
 */
function referenceInUse(orgId, ref, { outgoing = false, tenantId = null } = {}) {
  const key = normRef(ref);
  if (!key) return '';
  if (!outgoing) {
    const pay = duplicateReference(orgId, ref, null, tenantId);
    if (pay) return `Reference ${text(ref, 60)} is already recorded on payment ${pay.reference} (${byId(db.tenants, pay.tenantId)?.name || 'a tenant'}, ${pay.paidOn}). Check you are not recording it twice.`;
  }
  const types = outgoing ? ['refund'] : ['receipt'];
  const txn = (db.depositTransactions || []).find((t) => t.organisationId === orgId && !t.reversedAt && types.includes(t.type) && (!tenantId || byId(db.deposits, t.depositId)?.tenantId === tenantId) && normRef(t.transactionRef) === key);
  if (!txn) return '';
  const deposit = byId(db.deposits, txn.depositId);
  const who = byId(db.tenants, deposit?.tenantId)?.name || 'a tenant';
  return `Reference ${text(ref, 60)} is already recorded on deposit ${outgoing ? 'refund' : 'payment'} ${txn.reference} (${who}, ${txn.date}). Check you are not recording it twice.`;
}

/**
 * For the payment form's live check. duplicate: already recorded for this
 * tenant (refused). shared: on another tenant's payment (allowed, shown so
 * staff can be sure one transfer really paid for both).
 */
export async function checkPaymentReference(orgId, ref, tenantId = null) {
  await latency(0);
  const dup = duplicateReference(orgId, ref, null, tenantId);
  if (dup) return clone({ duplicate: true, payment: paymentView(dup) });
  const message = referenceInUse(orgId, ref, { tenantId });
  if (message) return { duplicate: true, message };
  const other = tenantId ? duplicateReference(orgId, ref) : null;
  return other ? clone({ duplicate: false, shared: paymentView(other) }) : { duplicate: false };
}

/**
 * Everything the record-payment form needs for one tenant: their leases,
 * the open charges on each (due first, then upcoming for advance payment)
 * and any unapplied credit.
 */
export async function getPaymentContext(orgId, tenantId) {
  await latency(40);
  const tenant = byId(db.tenants, tenantId);
  if (!tenant || tenant.organisationId !== orgId) return null;
  const now = new Date();
  const leases = db.leases
    .filter((l) => l.tenantId === tenantId && leaseStatus(l, now) !== 'cancelled')
    .map((l) => {
      const open = db.charges.filter((c) => c.leaseId === l.id).map((c) => chargeView(c, now)).filter((c) => c.outstandingMinor > 0).sort(CHARGE_SORTS.due_asc);
      return { ...enrich(l), reference: l.reference, status: leaseStatus(l, now), current: isCurrentLease(l, now), lastDay: leaseLastDay(l), open, openMinor: sumMinor(open.filter((c) => c.isDue), (c) => c.outstandingMinor) };
    })
    .sort((a, b) => b.current - a.current || b.openMinor - a.openMinor || (a.startDate < b.startDate ? 1 : -1));
  const credit = db.payments.filter((p) => p.tenantId === tenantId).reduce((s, p) => s + paymentState(p).unappliedMinor, 0);
  return clone({ tenant: { id: tenant.id, name: tenant.name, phone: tenant.phone }, leases, creditMinor: credit, credit: fromMinor(credit, currencyOf(orgId)), currency: currencyOf(orgId) });
}

/** Tenants with at least one lease, for the payment form's first step. */
export async function listPayableTenants(orgId) {
  await latency(30);
  const now = new Date();
  const open = new Map();
  for (const c of db.charges) {
    if (c.organisationId !== orgId) continue;
    const s = chargeState(c, now);
    if (s.outstandingMinor && s.isDue) open.set(c.tenantId, (open.get(c.tenantId) || 0) + s.outstandingMinor);
  }
  const withLease = new Set(visible(db.leases).filter((l) => l.organisationId === orgId && leaseStatus(l, now) !== 'cancelled').map((l) => l.tenantId));
  return clone(ofOrg(db.tenants, orgId)
    .filter((t) => withLease.has(t.id))
    .map((t) => ({ id: t.id, name: t.name, phone: t.phone, archived: Boolean(t.archivedAt), outstandingMinor: open.get(t.id) || 0, outstanding: fromMinor(open.get(t.id) || 0, currencyOf(orgId)) }))
    .sort((a, b) => (b.outstandingMinor > 0) - (a.outstandingMinor > 0) || a.name.localeCompare(b.name)));
}

/**
 * Record a payment received, split across the charges it settles.
 * input: {
 *   tenantId, leaseId, amount, paidOn, method, transactionRef,
 *   momoNetwork?, senderNumber?, notes?, attachment? { name, sizeKb, type },
 *   allocations: [{ chargeId, amount }],
 *   acceptCredit: true to keep any amount not allocated as advance credit
 * }
 * Everything is validated before anything is written; then the payment,
 * its receipt number, its allocations and the audit entry are written
 * together (one transaction in Supabase).
 */
export async function recordPayment(orgId, input) {
  await latency(260);
  orgOf(orgId);
  const cur = currencyOf(orgId);
  const tenant = byId(db.tenants, input.tenantId);
  if (!tenant || tenant.organisationId !== orgId) fail('Choose the tenant who paid.', 'tenantId');
  const lease = byId(db.leases, input.leaseId);
  if (!lease || lease.tenantId !== tenant.id) fail('Choose the lease this payment is for.', 'leaseId');

  const amountMinor = amountField(input.amount, 'amount', { label: 'Amount received', currency: cur });
  const paidOn = dayField(input.paidOn, 'paidOn', { label: 'Payment date', notFuture: true });
  const method = Object.hasOwn(PAYMENT_METHODS, input.method) ? input.method : fail('Choose how the money was paid.', 'method');
  const transactionRef = text(input.transactionRef, 60);
  if (REFERENCE_REQUIRED.has(method) && transactionRef.length < 3) {
    fail(method === 'mobile_money' ? 'Enter the Mobile Money transaction ID.' : method === 'cheque' ? 'Enter the cheque number.' : 'Enter the transaction reference.', 'transactionRef');
  }
  // Staff may confirm a reference is reused on purpose (one transfer paid the
  // deposit and the rent, say); the payment records that they confirmed it.
  const inUse = referenceInUse(orgId, transactionRef, { tenantId: input.tenantId });
  const reuseConfirmed = Boolean(inUse && input.confirmReuse);
  if (inUse && !reuseConfirmed) fail(inUse, 'transactionRef');
  let momoNetwork = '';
  let senderNumber = '';
  if (method === 'mobile_money') {
    momoNetwork = Object.hasOwn(MOMO_NETWORKS, input.momoNetwork) ? input.momoNetwork : '';
    senderNumber = text(input.senderNumber, 20).replace(/[\s-]/g, '');
    if (senderNumber && !PHONE.test(senderNumber)) fail('Enter the sender’s number, e.g. 024 412 3456.', 'senderNumber');
  }

  // Allocations: each to an open charge on this lease, within its balance.
  const now = new Date();
  const seen = new Set();
  const lines = [];
  for (const raw of Array.isArray(input.allocations) ? input.allocations : []) {
    const minor = parseMoney(raw.amount, cur);
    if (minor === null) fail('Each amount applied to a charge must be a number with up to two decimals.', 'allocations');
    if (minor === 0) continue;
    const charge = byId(db.charges, raw.chargeId);
    if (!charge || charge.organisationId !== orgId || charge.leaseId !== lease.id) fail('A selected charge does not belong to this lease.', 'allocations');
    if (seen.has(charge.id)) fail('A charge was selected twice.', 'allocations');
    seen.add(charge.id);
    const s = chargeState(charge, now);
    if (charge.cancelledAt) fail(`${charge.description} is cancelled.`, 'allocations');
    if (minor > s.outstandingMinor) fail(`${charge.description} has ${money(s.outstandingMinor, cur)} outstanding; you applied ${money(minor, cur)}.`, 'allocations');
    lines.push({ charge, minor });
  }
  const allocatedMinor = sumMinor(lines, (l) => l.minor);
  if (allocatedMinor > amountMinor) fail(`You applied ${money(allocatedMinor, cur)} to charges but the payment is ${money(amountMinor, cur)}.`, 'allocations');
  const excess = amountMinor - allocatedMinor;
  if (excess > 0 && input.acceptCredit !== true) {
    fail(`${money(excess, cur)} of this payment is not applied to a charge. Apply it, or confirm it should be kept as advance credit.`, 'acceptCredit');
  }

  const attachment = input.attachment?.name ? { name: text(input.attachment.name, 120), sizeKb: Math.max(0, Math.round(Number(input.attachment.sizeKb) || 0)), type: text(input.attachment.type, 60), stored: false } : null;

  // ---- All checks passed: write. ----
  const payment = {
    id: newId('pay'),
    organisationId: orgId,
    reference: nextReference(orgId, 'PAY'),
    receiptNumber: nextReference(orgId, 'RCT'),
    tenantId: tenant.id,
    leaseId: lease.id,
    propertyId: lease.propertyId,
    unitId: lease.unitId,
    currency: cur,
    amountMinor,
    paidOn,
    method,
    momoNetwork,
    senderNumber,
    transactionRef,
    ...(reuseConfirmed ? { referenceReuseConfirmed: true } : {}),
    purpose: excess > 0 && !lines.length ? 'advance' : 'rent',
    notes: text(input.notes, 500),
    attachment,
    ...(input.noticeId ? { noticeId: text(input.noticeId, 60) } : {}), // the tenant's notice it came from
    status: 'confirmed',
    verification: 'manual',
    receivedBy: actor(),
    createdAt: nowIso(),
    createdBy: actor(),
  };
  db.payments.push(payment);
  for (const { charge, minor } of lines) {
    db.allocations.push({ id: newId('alc'), organisationId: orgId, paymentId: payment.id, chargeId: charge.id, amountMinor: minor, createdAt: payment.createdAt, createdBy: actor() });
  }
  touch();
  audit({
    organisationId: orgId, action: 'payment.recorded', entity: 'payment', entityId: payment.id, reference: payment.reference,
    summary: `${money(amountMinor, cur)} from ${tenant.name} by ${methodLabel(method)}${transactionRef ? ` (${transactionRef})` : ''}, receipt ${payment.receiptNumber}; applied to ${lines.length} ${lines.length === 1 ? 'charge' : 'charges'}${excess ? `, ${money(excess, cur)} kept as credit` : ''}`,
  });
  logActivity({
    organisationId: orgId, propertyId: lease.propertyId, unitId: lease.unitId, tenantId: tenant.id, leaseId: lease.id, type: 'payment',
    title: `Payment received from ${tenant.name}`, detail: `${unitName(byId(db.units, lease.unitId)?.label || '')} · ${methodLabel(method)} · ${payment.receiptNumber}`, amount: fromMinor(amountMinor, cur),
  });
  commit({ type: 'payment:recorded', id: payment.id });
  return clone(paymentView(payment));
}

/**
 * Reverse a confirmed payment recorded in error (wrong tenant, bounced
 * cheque, duplicate…). The payment and its receipt stay on record, marked
 * reversed; its allocations are released so the charges are owed again.
 */
export async function reversePayment(paymentId, input) {
  await latency(200);
  const payment = byId(db.payments, paymentId);
  if (!payment) fail('Payment not found.');
  if (payment.status === 'reversed') fail('This payment is already reversed.');
  const reason = text(input.reason, 200);
  if (reason.length < 5) fail('Explain why the payment is being reversed.', 'reason');
  const released = releaseAllocations(db.allocations.filter((a) => a.paymentId === paymentId && !a.releasedAt), `Payment ${payment.reference} reversed`);
  Object.assign(payment, { status: 'reversed', reversedAt: nowIso(), reversedBy: actor(), reversalReason: reason });
  touch();
  const tenant = byId(db.tenants, payment.tenantId);
  audit({ organisationId: payment.organisationId, action: 'payment.reversed', entity: 'payment', entityId: payment.id, reference: payment.reference, summary: `Reversed ${money(payment.amountMinor, payment.currency)} from ${tenant?.name}; ${money(released, payment.currency)} of charges are owed again. Receipt ${payment.receiptNumber} is void.`, reason });
  logActivity({ organisationId: payment.organisationId, propertyId: payment.propertyId, unitId: payment.unitId, tenantId: payment.tenantId, leaseId: payment.leaseId, type: 'reversal', title: `Payment reversed · ${tenant?.name}`, detail: `${payment.reference} · ${reason}` });
  commit({ type: 'payment:reversed', id: payment.id });
  return clone(paymentView(payment));
}

/**
 * Apply a tenant's unapplied credit to their open charges, oldest charge
 * first and oldest credit first. Optionally only to `chargeIds`.
 * Each application is its own allocation record on the original payment.
 */
export async function applyCredit(tenantId, { chargeIds = null } = {}) {
  await latency(160);
  const tenant = byId(db.tenants, tenantId);
  if (!tenant) fail('Tenant not found.');
  const now = new Date();
  const credits = db.payments
    .filter((p) => p.tenantId === tenantId)
    .map((p) => ({ p, left: paymentState(p).unappliedMinor }))
    .filter((x) => x.left > 0)
    .sort((a, b) => (a.p.paidOn < b.p.paidOn ? -1 : 1));
  if (!credits.length) fail(`${tenant.name} has no unapplied credit.`);
  const open = db.charges
    .filter((c) => c.tenantId === tenantId && (!chargeIds || chargeIds.includes(c.id)))
    .map((c) => ({ c, left: chargeState(c, now).outstandingMinor }))
    .filter((x) => x.left > 0)
    .sort((a, b) => (a.c.dueDate < b.c.dueDate ? -1 : 1));
  if (!open.length) fail('There are no open charges to apply the credit to.');
  let applied = 0;
  let count = 0;
  for (const charge of open) {
    for (const credit of credits) {
      if (!charge.left) break;
      if (!credit.left) continue;
      const minor = Math.min(charge.left, credit.left);
      db.allocations.push({ id: newId('alc'), organisationId: tenant.organisationId, paymentId: credit.p.id, chargeId: charge.c.id, amountMinor: minor, createdAt: nowIso(), createdBy: actor(), source: 'credit' });
      charge.left -= minor;
      credit.left -= minor;
      applied += minor;
      count += 1;
    }
  }
  touch();
  const cur = currencyOf(tenant.organisationId);
  audit({ organisationId: tenant.organisationId, action: 'credit.applied', entity: 'tenant', entityId: tenantId, summary: `${money(applied, cur)} of ${tenant.name}’s credit applied to ${count} ${count === 1 ? 'charge' : 'charges'}` });
  commit({ type: 'credit:applied', id: tenantId });
  return { applied: fromMinor(applied, cur), count };
}

/* ---- Payment reads ----------------------------------------------------- */

const PAYMENT_SORTS = {
  date_desc: (a, b) => (a.paidOn < b.paidOn ? 1 : a.paidOn > b.paidOn ? -1 : a.createdAt < b.createdAt ? 1 : -1),
  date_asc: (a, b) => (a.paidOn < b.paidOn ? -1 : a.paidOn > b.paidOn ? 1 : a.createdAt < b.createdAt ? -1 : 1),
  amount_desc: (a, b) => b.amountMinor - a.amountMinor,
  amount_asc: (a, b) => a.amountMinor - b.amountMinor,
  tenant: (a, b) => (a.tenantName || '').localeCompare(b.tenantName || ''),
};

/** filters: { query, from, to, propertyId, tenantId, leaseId, method, status ('all'|'confirmed'|'reversed'|'credit'), sort, limit } */
export async function listPayments(orgId, filters = {}) {
  await latency(60);
  const { query = '', from = '', to = '', propertyId = '', tenantId = '', leaseId = '', method = '', status = 'all', sort = 'date_desc', limit = 0 } = filters;
  const q = text(query).toLowerCase();
  let list = ofOrg(db.payments, orgId)
    .filter((p) => (!from || p.paidOn >= from) && (!to || p.paidOn <= to))
    .filter((p) => (!propertyId || p.propertyId === propertyId) && (!tenantId || p.tenantId === tenantId) && (!leaseId || p.leaseId === leaseId) && (!method || p.method === method))
    .map(paymentView)
    .filter((p) => status === 'all' || (status === 'credit' ? p.unappliedMinor > 0 : p.status === status))
    .filter((p) => !q || `${p.reference} ${p.receiptNumber} ${p.transactionRef} ${p.tenantName} ${p.propertyName} ${p.unitLabel} ${p.leaseReference} ${p.senderNumber}`.toLowerCase().includes(q));
  list.sort(PAYMENT_SORTS[sort] || PAYMENT_SORTS.date_desc);
  if (limit) list = list.slice(0, limit);
  return clone(list);
}

export async function getPayment(paymentId) {
  await latency(60);
  const payment = byId(db.payments, paymentId);
  if (!payment) return null;
  return clone({
    ...paymentView(payment),
    allocations: allocationLines(paymentId),
    audit: db.auditLog.filter((a) => a.entityId === paymentId),
  });
}

/**
 * The receipt for a confirmed payment: what was received and which
 * charges it settled, with each charge's balance as it stood right after
 * this payment (later payments and reversals don't rewrite an old receipt).
 */
export async function getReceipt(paymentId) {
  await latency(40);
  const payment = byId(db.payments, paymentId);
  if (!payment) return null;
  const org = byId(db.organisations, payment.organisationId);
  const tenant = byId(db.tenants, payment.tenantId);
  const lease = byId(db.leases, payment.leaseId);
  const property = byId(db.properties, payment.propertyId);
  const unit = byId(db.units, payment.unitId);
  const cur = payment.currency;
  const mine = db.allocations.filter((a) => a.paymentId === paymentId && a.createdAt === payment.createdAt);
  const lines = mine.map((a) => {
    const charge = byId(db.charges, a.chargeId);
    if (!charge) return null;
    const adjustments = sumMinor(db.adjustments.filter((x) => x.chargeId === charge.id && x.createdAt <= payment.createdAt), (x) => x.amountMinor);
    const paidThrough = sumMinor(db.allocations.filter((x) => x.chargeId === charge.id && x.createdAt <= payment.createdAt), (x) => x.amountMinor);
    const due = charge.amountMinor + adjustments;
    return {
      reference: charge.reference, description: charge.description, dueDate: charge.dueDate,
      amountDue: fromMinor(due, cur), applied: fromMinor(a.amountMinor, cur), remaining: fromMinor(Math.max(0, due - paidThrough), cur),
    };
  }).filter(Boolean);
  const appliedMinor = sumMinor(mine, (a) => a.amountMinor);
  // Lease balance due as of the receipt date.
  const leaseCharges = db.charges.filter((c) => c.leaseId === payment.leaseId && !c.cancelledAt && c.dueDate <= payment.paidOn);
  const leaseDue = sumMinor(leaseCharges, (c) => c.amountMinor + sumMinor(db.adjustments.filter((x) => x.chargeId === c.id && x.createdAt <= payment.createdAt), (x) => x.amountMinor));
  const leasePaid = sumMinor(db.allocations.filter((x) => leaseCharges.some((c) => c.id === x.chargeId) && x.createdAt <= payment.createdAt && (!x.releasedAt || x.releasedAt > payment.createdAt)), (x) => x.amountMinor);
  return clone({
    organisation: { name: org.name, shortName: org.shortName, address: org.address || org.city, phone: org.phone || '', email: org.email || '', website: org.website || '', logo: org.logo || '', tagline: org.tagline || '', registrationNumber: org.registrationNumber || '' },
    receiptNumber: payment.receiptNumber,
    paymentReference: payment.reference,
    status: payment.status,
    reversedAt: payment.reversedAt || null,
    reversalReason: payment.reversalReason || '',
    paidOn: payment.paidOn,
    issuedAt: payment.createdAt,
    tenantName: tenant?.name || '—',
    tenantPhone: tenant?.phone || '',
    propertyName: property?.name || '—',
    propertyAddress: [property?.address, property?.area, property?.city].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(', '),
    unitLabel: unit?.label || '—',
    leaseReference: lease?.reference || '—',
    currency: cur,
    amount: fromMinor(payment.amountMinor, cur),
    amountMinor: payment.amountMinor,
    applied: fromMinor(appliedMinor, cur),
    credit: fromMinor(payment.amountMinor - appliedMinor, cur),
    method: methodLabel(payment.method),
    momoNetwork: MOMO_NETWORKS[payment.momoNetwork] || '',
    senderNumber: payment.senderNumber || '',
    transactionRef: payment.transactionRef || '',
    lines,
    leaseBalance: fromMinor(Math.max(0, leaseDue - leasePaid), cur),
    receivedBy: payment.receivedBy,
    notes: payment.notes || '',
    verification: payment.verification,
  });
}

/* ====================================================================== */
/* Security deposits                                                       */
/* ====================================================================== */

/** Make sure a lease with a deposit in its terms has a deposit record. */
export function ensureLeaseDeposit(lease) {
  const expectedMinor = toMinor(lease.deposit || 0, currencyOf(lease.organisationId));
  const existing = db.deposits.find((d) => d.leaseId === lease.id);
  if (existing || expectedMinor <= 0) return existing || null;
  const deposit = {
    id: newId('dep'), organisationId: lease.organisationId, reference: nextReference(lease.organisationId, 'DEP'),
    tenantId: lease.tenantId, leaseId: lease.id, propertyId: lease.propertyId, unitId: lease.unitId,
    currency: currencyOf(lease.organisationId), expectedMinor, notes: '', createdAt: nowIso(), createdBy: actor(),
  };
  db.deposits.push(deposit);
  touch();
  return deposit;
}

/** A renewal keeps the tenant's deposit: move it to the new lease and update the amount expected. */
export function carryDepositToRenewal(previous, renewal) {
  const deposit = db.deposits.find((d) => d.leaseId === previous.id);
  if (!deposit) return ensureLeaseDeposit(renewal);
  const expectedMinor = toMinor(renewal.deposit || 0, deposit.currency);
  const from = deposit.expectedMinor;
  deposit.leaseHistory = [...(deposit.leaseHistory || []), previous.id];
  deposit.leaseId = renewal.id;
  deposit.expectedMinor = expectedMinor;
  touch();
  audit({ organisationId: deposit.organisationId, action: 'deposit.carried', entity: 'deposit', entityId: deposit.id, reference: deposit.reference, summary: `Carried to renewal ${renewal.reference}${from !== expectedMinor ? `; expected changed from ${money(from, deposit.currency)} to ${money(expectedMinor, deposit.currency)}` : ''}` });
  return deposit;
}

/** The lease's deposit amount changed (lease terms edited). */
export function syncDepositExpected(lease) {
  const deposit = db.deposits.find((d) => d.leaseId === lease.id);
  if (!deposit) return ensureLeaseDeposit(lease);
  const expectedMinor = toMinor(lease.deposit || 0, deposit.currency);
  if (expectedMinor === deposit.expectedMinor) return deposit;
  audit({ organisationId: deposit.organisationId, action: 'deposit.expected_changed', entity: 'deposit', entityId: deposit.id, reference: deposit.reference, summary: `Expected deposit changed from ${money(deposit.expectedMinor, deposit.currency)} to ${money(expectedMinor, deposit.currency)} (lease terms edited)` });
  deposit.expectedMinor = expectedMinor;
  touch();
  return deposit;
}

/**
 * The "deposit returned" figure from the end-lease form: refund up to what
 * is held. Anything left stays held until a deduction or refund is recorded
 * on the deposit, with its reason.
 */
export function settleDepositOnExit(lease, returnedMajor, date) {
  const deposit = db.deposits.find((d) => d.leaseId === lease.id);
  if (!deposit) return null;
  const heldMinor = depositState(deposit).heldMinor;
  const amountMinor = Math.min(heldMinor, toMinor(returnedMajor, deposit.currency));
  if (amountMinor <= 0) return null;
  const txn = {
    id: newId('dtx'), organisationId: deposit.organisationId, depositId: deposit.id, reference: nextReference(deposit.organisationId, 'DTX'),
    type: 'refund', amountMinor, date, method: 'other', transactionRef: '', reason: 'Returned at the end of the lease', notes: 'Recorded from the end-lease form.', createdAt: nowIso(), createdBy: actor(),
  };
  db.depositTransactions.push(txn);
  touch();
  audit({ organisationId: deposit.organisationId, action: 'deposit.refund', entity: 'deposit', entityId: deposit.id, reference: deposit.reference, summary: `Refund paid: ${money(amountMinor, deposit.currency)} (${txn.reference}) when lease ${lease.reference} ended`, reason: txn.reason });
  return txn;
}

const DEPOSIT_REASON_REQUIRED = new Set(['deduction', 'refund', 'forfeiture']);

/**
 * Record money in or out of a deposit.
 * input: { type: receipt|deduction|refund|forfeiture, amount, date, method?, transactionRef?, reason?, notes? }
 *   receipt     money received from the tenant (up to what is still expected)
 *   deduction   part of the held deposit kept, with the reason (damage, arrears…)
 *   refund      money paid back to the tenant
 *   forfeiture  the held deposit kept in full under the lease terms
 */
export async function recordDepositTransaction(depositId, input) {
  await latency(180);
  const deposit = byId(db.deposits, depositId);
  if (!deposit) fail('Deposit not found.');
  const type = Object.hasOwn(DEPOSIT_TXN_TYPES, input.type) ? input.type : fail('Choose what you are recording.', 'type');
  const s = depositState(deposit);
  const cur = deposit.currency;
  const amountMinor = type === 'forfeiture' && (input.amount === '' || input.amount == null) ? s.heldMinor : amountField(input.amount, 'amount', { currency: cur });
  const date = dayField(input.date, 'date', { label: 'Date', notFuture: true });
  const reason = text(input.reason, 200);
  if (DEPOSIT_REASON_REQUIRED.has(type) && reason.length < 3) fail(`Give the reason for the ${DEPOSIT_TXN_TYPES[type].label.toLowerCase()}.`, 'reason');
  if (type === 'receipt' && amountMinor > s.outstandingMinor) {
    fail(s.outstandingMinor ? `Only ${money(s.outstandingMinor, cur)} of the deposit is still expected.` : 'The deposit has been received in full.', 'amount');
  }
  if (type !== 'receipt' && amountMinor > s.heldMinor) fail(`Only ${money(s.heldMinor, cur)} of this deposit is held.`, 'amount');
  if (type !== 'receipt' && amountMinor <= 0) fail('Nothing is held on this deposit.', 'amount');
  const method = type === 'receipt' || type === 'refund' ? (Object.hasOwn(PAYMENT_METHODS, input.method) ? input.method : fail('Choose the payment method.', 'method')) : '';
  const transactionRef = text(input.transactionRef, 60);
  if (method && REFERENCE_REQUIRED.has(method) && transactionRef.length < 3) fail('Enter the transaction reference.', 'transactionRef');
  if (method) {
    const inUse = referenceInUse(deposit.organisationId, transactionRef, { outgoing: type === 'refund', tenantId: deposit.tenantId });
    if (inUse && !input.confirmReuse) fail(inUse, 'transactionRef');
  }

  const txn = {
    id: newId('dtx'), organisationId: deposit.organisationId, depositId, reference: nextReference(deposit.organisationId, 'DTX'),
    type, amountMinor, date, method, transactionRef, reason, notes: text(input.notes, 400), createdAt: nowIso(), createdBy: actor(),
  };
  db.depositTransactions.push(txn);
  touch();
  const tenant = byId(db.tenants, deposit.tenantId);
  audit({ organisationId: deposit.organisationId, action: `deposit.${type}`, entity: 'deposit', entityId: deposit.id, reference: deposit.reference, summary: `${DEPOSIT_TXN_TYPES[type].label}: ${money(amountMinor, cur)} (${txn.reference})${tenant ? ` · ${tenant.name}` : ''}`, reason });
  logActivity({ organisationId: deposit.organisationId, propertyId: deposit.propertyId, unitId: deposit.unitId, tenantId: deposit.tenantId, leaseId: deposit.leaseId, type: 'deposit', title: `${DEPOSIT_TXN_TYPES[type].label} · ${tenant?.name || ''}`, detail: reason || deposit.reference, amount: type === 'receipt' ? fromMinor(amountMinor, cur) : undefined });
  commit({ type: `deposit:${type}`, id: deposit.id });
  return clone(depositView(deposit));
}

/** Reverse a deposit transaction recorded in error (kept, marked reversed). */
export async function reverseDepositTransaction(txnId, input) {
  await latency(160);
  const txn = byId(db.depositTransactions, txnId);
  if (!txn) fail('Transaction not found.');
  if (txn.reversedAt) fail('Already reversed.');
  const reason = text(input.reason, 200);
  if (reason.length < 5) fail('Explain why it is being reversed.', 'reason');
  const deposit = byId(db.deposits, txn.depositId);
  if (txn.type === 'receipt') {
    const s = depositState(deposit);
    if (s.heldMinor < txn.amountMinor) fail('Part of this receipt has already been refunded or deducted. Reverse those first.');
  }
  Object.assign(txn, { reversedAt: nowIso(), reversedBy: actor(), reversalReason: reason });
  touch();
  audit({ organisationId: txn.organisationId, action: 'deposit.reversed', entity: 'deposit', entityId: txn.depositId, reference: deposit?.reference, summary: `Reversed ${DEPOSIT_TXN_TYPES[txn.type].label.toLowerCase()} ${txn.reference} of ${money(txn.amountMinor, deposit?.currency)}`, reason });
  commit({ type: 'deposit:reversed', id: txn.depositId });
  return clone(depositView(deposit));
}

/** filters: { status, propertyId, query } */
export async function listDeposits(orgId, filters = {}) {
  await latency(60);
  const { status = 'all', propertyId = '', query = '' } = filters;
  const q = text(query).toLowerCase();
  return clone(ofOrg(db.deposits, orgId)
    .filter((d) => !propertyId || d.propertyId === propertyId)
    .map(depositView)
    .filter((d) => status === 'all' || (status === 'open' ? d.heldMinor > 0 || d.outstandingMinor > 0 : d.status === status))
    .filter((d) => !q || `${d.reference} ${d.tenantName} ${d.propertyName} ${d.unitLabel} ${d.leaseReference}`.toLowerCase().includes(q))
    .sort((a, b) => b.heldMinor - a.heldMinor || (a.tenantName || '').localeCompare(b.tenantName || '')));
}

export async function getDeposit(depositId) {
  await latency(60);
  const deposit = byId(db.deposits, depositId);
  if (!deposit) return null;
  const org = byId(db.organisations, deposit.organisationId);
  const lease = byId(db.leases, deposit.leaseId);
  return clone({
    ...depositView(deposit),
    organisation: { name: org.name, address: org.address || org.city, phone: org.phone || '', email: org.email || '', logo: org.logo || '' },
    lease: lease ? { id: lease.id, reference: lease.reference, startDate: lease.startDate, lastDay: leaseLastDay(lease), status: leaseStatus(lease) } : null,
    tenantPhone: byId(db.tenants, deposit.tenantId)?.phone || '',
    audit: db.auditLog.filter((a) => a.entityId === depositId),
  });
}

/* ====================================================================== */
/* Expenses                                                                */
/* ====================================================================== */

function expenseFields(orgId, input) {
  const cur = currencyOf(orgId);
  const title = text(input.title, 100);
  if (title.length < 3) fail('Give the expense a title, e.g. “ECG prepaid top-up — Block A”.', 'title');
  const category = Object.hasOwn(EXPENSE_CATEGORIES, input.category) ? input.category : fail('Choose a category.', 'category');
  const amountMinor = amountField(input.amount, 'amount', { currency: cur });
  const date = dayField(input.date, 'date', { label: 'Expense date', notFuture: true });
  let propertyId = text(input.propertyId, 80) || null;
  let buildingId = text(input.buildingId, 80) || null;
  let unitId = text(input.unitId, 80) || null;
  if (propertyId) {
    const p = byId(db.properties, propertyId);
    if (!p || p.organisationId !== orgId) fail('Choose a property in this organisation.', 'propertyId');
  }
  if (buildingId) {
    const b = byId(db.buildings, buildingId);
    if (!b || b.propertyId !== propertyId) fail('That building is not part of the chosen property.', 'buildingId');
  }
  if (unitId) {
    const u = byId(db.units, unitId);
    if (!u || u.propertyId !== propertyId) fail('That room or unit is not part of the chosen property.', 'unitId');
    if (buildingId && u.buildingId !== buildingId) fail('That unit is not in the chosen building.', 'unitId');
  }
  if (!propertyId) { buildingId = null; unitId = null; }
  const method = Object.hasOwn(PAYMENT_METHODS, input.method) ? input.method : fail('Choose how it was paid.', 'method');
  return {
    title, description: text(input.description, 600), category, amountMinor, currency: cur, date,
    propertyId, buildingId, unitId, vendor: text(input.vendor, 100), method, transactionRef: text(input.transactionRef, 60),
    attachment: input.attachment?.name ? { name: text(input.attachment.name, 120), sizeKb: Math.max(0, Math.round(Number(input.attachment.sizeKb) || 0)), type: text(input.attachment.type, 60), stored: false } : (input.keepAttachment ? undefined : null),
    notes: text(input.notes, 600),
  };
}

/** Check-only: the same rules createExpense applies, without saving. */
export function checkExpenseInput(orgId, input = {}) {
  orgOf(orgId);
  return clone(expenseFields(orgId, input));
}

export async function createExpense(orgId, input) {
  await latency(200);
  orgOf(orgId);
  const fields = expenseFields(orgId, input);
  const expense = { id: newId('exp'), organisationId: orgId, reference: nextReference(orgId, 'EXP'), ...fields, attachment: fields.attachment || null, createdAt: nowIso(), createdBy: actor(), voidedAt: null };
  db.expenses.push(expense);
  audit({ organisationId: orgId, action: 'expense.recorded', entity: 'expense', entityId: expense.id, reference: expense.reference, summary: `${expense.title} · ${money(expense.amountMinor, expense.currency)} · ${EXPENSE_CATEGORIES[expense.category]}` });
  logActivity({ organisationId: orgId, propertyId: expense.propertyId, unitId: expense.unitId, type: 'expense', title: 'Expense recorded', detail: `${expense.title} · ${EXPENSE_CATEGORIES[expense.category]}` });
  commit({ type: 'expense:created', id: expense.id });
  return clone(expenseView(expense));
}

export async function updateExpense(expenseId, input) {
  await latency(180);
  const expense = byId(db.expenses, expenseId);
  if (!expense) fail('Expense not found.');
  if (expense.voidedAt) fail('This expense is void.');
  const fields = expenseFields(expense.organisationId, { ...input, keepAttachment: true });
  if (fields.attachment === undefined) delete fields.attachment;
  const changed = Object.keys(fields).filter((k) => JSON.stringify(fields[k]) !== JSON.stringify(expense[k]));
  if (!changed.length) return clone(expenseView(expense));
  const changes = Object.fromEntries(changed.map((k) => [k, { from: expense[k], to: fields[k] }]));
  Object.assign(expense, fields, { updatedAt: nowIso(), updatedBy: actor() });
  audit({ organisationId: expense.organisationId, action: 'expense.edited', entity: 'expense', entityId: expense.id, reference: expense.reference, summary: `Edited ${changed.join(', ')}`, changes });
  commit({ type: 'expense:updated', id: expense.id });
  return clone(expenseView(expense));
}

/** Void an expense recorded in error. It stays on record, excluded from totals. */
export async function voidExpense(expenseId, input) {
  await latency(160);
  const expense = byId(db.expenses, expenseId);
  if (!expense) fail('Expense not found.');
  if (expense.voidedAt) fail('Already void.');
  const reason = text(input.reason, 200);
  if (reason.length < 5) fail('Explain why the expense is being voided.', 'reason');
  Object.assign(expense, { voidedAt: nowIso(), voidedBy: actor(), voidReason: reason });
  audit({ organisationId: expense.organisationId, action: 'expense.voided', entity: 'expense', entityId: expense.id, reference: expense.reference, summary: `Voided ${expense.title} (${money(expense.amountMinor, expense.currency)})`, reason });
  commit({ type: 'expense:voided', id: expense.id });
  return clone(expenseView(expense));
}

/** filters: { from, to, propertyId, category, query, includeVoided, sort } */
export async function listExpenses(orgId, filters = {}) {
  await latency(60);
  const { from = '', to = '', propertyId = '', category = '', query = '', includeVoided = false, sort = 'date_desc' } = filters;
  const q = text(query).toLowerCase();
  const list = ofOrg(db.expenses, orgId)
    .filter((e) => (includeVoided || !e.voidedAt) && (!from || e.date >= from) && (!to || e.date <= to))
    .filter((e) => (!propertyId || (propertyId === 'company' ? !e.propertyId : e.propertyId === propertyId)) && (!category || e.category === category))
    .map(expenseView)
    .filter((e) => !q || `${e.reference} ${e.title} ${e.vendor} ${e.propertyName || ''} ${e.description}`.toLowerCase().includes(q));
  const sorts = {
    date_desc: (a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0),
    date_asc: (a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0),
    amount_desc: (a, b) => b.amountMinor - a.amountMinor,
  };
  list.sort(sorts[sort] || sorts.date_desc);
  return clone(list);
}

export async function getExpense(expenseId) {
  await latency(50);
  const expense = byId(db.expenses, expenseId);
  if (!expense) return null;
  return clone({ ...expenseView(expense), audit: db.auditLog.filter((a) => a.entityId === expenseId) });
}

/* ====================================================================== */
/* Arrears follow-up                                                       */
/* ====================================================================== */

function followUpView(f) {
  return { ...f, typeLabel: FOLLOW_UP_TYPES[f.type] || f.type, tenantName: byId(db.tenants, f.tenantId)?.name || '' };
}

/** input: { tenantId, chargeId?, type, text, followUpOn? } */
export async function addFollowUp(orgId, input) {
  await latency(140);
  const tenant = byId(db.tenants, input.tenantId);
  if (!tenant || tenant.organisationId !== orgId) fail('Tenant not found.');
  const type = Object.hasOwn(FOLLOW_UP_TYPES, input.type) ? input.type : 'note';
  const body = text(input.text, 1000);
  if (body.length < 3) fail('Write the note.', 'text');
  const followUpOn = dayField(input.followUpOn, 'followUpOn', { label: 'Follow-up date', required: false });
  const charge = input.chargeId ? byId(db.charges, input.chargeId) : null;
  if (charge && charge.tenantId !== tenant.id) fail('That charge belongs to another tenant.');
  const record = { id: newId('fup'), organisationId: orgId, tenantId: tenant.id, chargeId: charge?.id || null, leaseId: charge?.leaseId || null, type, text: body, followUpOn, createdAt: nowIso(), createdBy: actor() };
  db.followUps.unshift(record);
  audit({ organisationId: orgId, action: 'arrears.follow_up', entity: 'tenant', entityId: tenant.id, summary: `${FOLLOW_UP_TYPES[type]}: ${body.slice(0, 80)}${body.length > 80 ? '…' : ''}` });
  commit({ type: 'followup:created', id: record.id });
  return clone(followUpView(record));
}

/* ====================================================================== */
/* Arrears                                                                 */
/* ====================================================================== */

export const ARREARS_BUCKETS = [
  { id: 'not_overdue', label: 'Not yet overdue', test: (d) => d <= 0 },
  { id: 'd1_7', label: '1–7 days overdue', test: (d) => d >= 1 && d <= 7 },
  { id: 'd8_30', label: '8–30 days overdue', test: (d) => d >= 8 && d <= 30 },
  { id: 'd31_60', label: '31–60 days overdue', test: (d) => d >= 31 && d <= 60 },
  { id: 'd60', label: 'More than 60 days overdue', test: (d) => d > 60 },
];
const bucketOf = (daysOverdue) => ARREARS_BUCKETS.find((b) => b.test(daysOverdue)).id;

/**
 * Issued charges with a balance (unpaid, part paid or overdue).
 * filters: { propertyId, tenantId, bucket, status, minAmount, query, sort }
 */
export async function getArrears(orgId, filters = {}) {
  await latency(70);
  const { propertyId = '', tenantId = '', bucket = '', status = '', minAmount = '', query = '', sort = 'days' } = filters;
  const now = new Date();
  const cur = currencyOf(orgId);
  const minMinor = minAmount === '' ? 0 : parseMoney(minAmount, cur) || 0;
  const q = text(query).toLowerCase();
  const lastPaid = new Map();
  for (const p of db.payments) {
    if (p.organisationId !== orgId || p.status === 'reversed') continue;
    if ((lastPaid.get(p.tenantId) || '') < p.paidOn) lastPaid.set(p.tenantId, p.paidOn);
  }
  const all = ofOrg(db.charges, orgId)
    .map((c) => chargeView(c, now))
    .filter((c) => c.outstandingMinor > 0 && c.isIssued)
    .map((c) => {
      const t = byId(db.tenants, c.tenantId);
      return { ...c, tenantPhone: t?.phone || '', lastPaymentOn: lastPaid.get(c.tenantId) || null, bucket: bucketOf(c.daysOverdue) };
    });
  const rows = all
    // Arrears means overdue: rent that is issued but not yet due is listed only
    // when its group ("Not yet overdue") is chosen, so the default total matches
    // the overdue figure on the Overview and the Financial overview.
    .filter((c) => (bucket ? c.bucket === bucket : c.bucket !== 'not_overdue'))
    .filter((c) => (!propertyId || c.propertyId === propertyId) && (!tenantId || c.tenantId === tenantId) && (!status || c.status === status))
    .filter((c) => c.outstandingMinor >= minMinor)
    .filter((c) => !q || `${c.tenantName} ${c.tenantPhone} ${c.propertyName} ${c.unitLabel} ${c.reference} ${c.leaseReference}`.toLowerCase().includes(q));
  const sorts = {
    days: (a, b) => b.daysOverdue - a.daysOverdue || b.outstandingMinor - a.outstandingMinor,
    amount: (a, b) => b.outstandingMinor - a.outstandingMinor,
    tenant: (a, b) => (a.tenantName || '').localeCompare(b.tenantName || '') || (a.dueDate < b.dueDate ? -1 : 1),
    due: (a, b) => (a.dueDate < b.dueDate ? -1 : 1),
  };
  rows.sort(sorts[sort] || sorts.days);
  const groups = ARREARS_BUCKETS.map((b) => {
    const inB = all.filter((c) => c.bucket === b.id);
    const minor = sumMinor(inB, (c) => c.outstandingMinor);
    return { id: b.id, label: b.label, count: inB.length, tenants: new Set(inB.map((c) => c.tenantId)).size, amountMinor: minor, amount: fromMinor(minor, cur) };
  });
  const totalMinor = sumMinor(rows, (c) => c.outstandingMinor);
  const tenantIds = [...new Set(rows.map((r) => r.tenantId))];
  return clone({
    rows,
    groups,
    total: fromMinor(totalMinor, cur),
    totalMinor,
    tenants: tenantIds.length,
    followUps: db.followUps.filter((f) => f.organisationId === orgId && tenantIds.includes(f.tenantId)).slice(0, 200).map(followUpView),
  });
}

/* ====================================================================== */
/* Tenant & lease financial profiles                                       */
/* ====================================================================== */

export async function getTenantFinance(tenantId) {
  await latency(70);
  const tenant = byId(db.tenants, tenantId);
  if (!tenant) return null;
  const now = new Date();
  const cur = currencyOf(tenant.organisationId);
  const charges = db.charges.filter((c) => c.tenantId === tenantId).map((c) => chargeView(c, now)).sort((a, b) => (a.dueDate < b.dueDate ? 1 : -1));
  const issued = charges.filter((c) => c.status !== 'cancelled' && c.isIssued);
  const payments = db.payments.filter((p) => p.tenantId === tenantId).map(paymentView).sort(PAYMENT_SORTS.date_desc);
  const confirmed = payments.filter((p) => p.status === 'confirmed');
  const deposits = db.deposits.filter((d) => d.tenantId === tenantId).map(depositView);
  const chargedMinor = sumMinor(issued, (c) => c.effectiveMinor);
  const paidMinor = sumMinor(issued, (c) => c.paidMinor);
  const { outstanding, overdue, upcoming } = balancesOf(db.charges.filter((c) => c.tenantId === tenantId), now);
  const creditMinor = sumMinor(confirmed, (p) => p.unappliedMinor);
  return clone({
    currency: cur,
    totals: {
      charged: fromMinor(chargedMinor, cur),
      paid: fromMinor(paidMinor, cur),
      received: fromMinor(sumMinor(confirmed, (p) => p.amountMinor), cur),
      outstanding: fromMinor(outstanding, cur),
      overdue: fromMinor(overdue, cur),
      upcoming: fromMinor(upcoming, cur),
      credit: fromMinor(creditMinor, cur),
      depositsHeld: fromMinor(sumMinor(deposits, (d) => d.heldMinor), cur),
    },
    charges,
    payments,
    receipts: confirmed.map((p) => ({ id: p.id, receiptNumber: p.receiptNumber, paidOn: p.paidOn, amount: p.amount, method: p.method, reference: p.reference })),
    deposits,
    followUps: db.followUps.filter((f) => f.tenantId === tenantId).map(followUpView),
    canApplyCredit: creditMinor > 0 && charges.some((c) => c.outstandingMinor > 0),
  });
}

export async function getLeaseFinance(leaseId) {
  await latency(50);
  const lease = byId(db.leases, leaseId);
  if (!lease) return null;
  const now = new Date();
  const cur = currencyOf(lease.organisationId);
  const charges = db.charges.filter((c) => c.leaseId === leaseId).map((c) => chargeView(c, now)).sort((a, b) => (a.dueDate < b.dueDate ? -1 : 1));
  const existing = new Set(charges.filter((c) => c.kind === 'rent').map((c) => c.periodStart));
  const missing = rentPeriods(lease, { currency: cur }).filter((p) => !existing.has(p.periodStart));
  const live = charges.filter((c) => c.status !== 'cancelled');
  const deposit = db.deposits.find((d) => d.leaseId === leaseId);
  return clone({
    currency: cur,
    billingFrom: lease.billingFrom || lease.startDate,
    charges,
    missingPeriods: missing.length,
    totals: {
      scheduled: fromMinor(sumMinor(live, (c) => c.effectiveMinor), cur),
      paid: fromMinor(sumMinor(live, (c) => c.paidMinor), cur),
      outstanding: fromMinor(sumMinor(live.filter((c) => c.isDue), (c) => c.outstandingMinor), cur),
      future: fromMinor(sumMinor(live.filter((c) => !c.isDue), (c) => c.outstandingMinor), cur),
    },
    deposit: deposit ? depositView(deposit) : null,
  });
}

/* ====================================================================== */
/* Financial overview (dashboard)                                          */
/* ====================================================================== */

/**
 * Every figure for a period { from, to } (inclusive calendar days):
 *   rentCharged     rent and other charges falling due in the period
 *   rentCollected   money received (confirmed payments dated in the period) — cash
 *   collectionRate  share of the period's charges that has been paid so far
 *   outstanding     unpaid balance on charges due up to the period end (or today)
 *   overdue         part of that past its due date
 *   depositsHeld    security deposits held now (not income)
 *   expenses        expenses dated in the period (void ones excluded)
 *   netIncome       rent collected − expenses (cash basis; deposits excluded)
 */
export async function getFinanceOverview(orgId, period) {
  await latency(90);
  const now = new Date();
  const cur = currencyOf(orgId);
  const today = ymd(now);
  const asOf = period.to < today ? period.to : today;
  const charges = ofOrg(db.charges, orgId).filter((c) => !c.cancelledAt);
  const payments = ofOrg(db.payments, orgId).filter((p) => p.status === 'confirmed');
  const expenses = ofOrg(db.expenses, orgId).filter((e) => !e.voidedAt);

  const dueInPeriod = charges.filter((c) => inPeriod(c.dueDate, period)).map((c) => ({ c, s: chargeState(c, now) }));
  const chargedMinor = sumMinor(dueInPeriod, (x) => x.s.effectiveMinor);
  // Collection rate: of the rent that has fallen due so far in the period (up
  // to today), how much is paid. Rent not yet due isn't counted as unpaid, so
  // this is the same measure as the Overview's "Rent collected this month".
  const dueSoFar = dueInPeriod.filter((x) => x.c.dueDate <= asOf);
  const dueSoFarMinor = sumMinor(dueSoFar, (x) => x.s.effectiveMinor);
  const settledMinor = sumMinor(dueSoFar, (x) => Math.min(x.s.paidMinor, x.s.effectiveMinor));
  const received = payments.filter((p) => inPeriod(p.paidOn, period));
  const collectedMinor = sumMinor(received, (p) => p.amountMinor);
  const spent = expenses.filter((e) => inPeriod(e.date, period));
  const expensesMinor = sumMinor(spent, (e) => e.amountMinor);

  let outstandingMinor = 0;
  let overdueMinor = 0;
  const byTenant = new Map();
  for (const c of charges) {
    if (c.dueDate > asOf) continue;
    const s = chargeState(c, now);
    if (!s.outstandingMinor) continue;
    outstandingMinor += s.outstandingMinor;
    if (s.status === 'overdue') overdueMinor += s.outstandingMinor;
    const row = byTenant.get(c.tenantId) || { tenantId: c.tenantId, outstandingMinor: 0, overdueMinor: 0, charges: 0, partial: 0, oldestDue: c.dueDate, leaseId: c.leaseId, propertyId: c.propertyId, unitId: c.unitId };
    row.outstandingMinor += s.outstandingMinor;
    if (s.status === 'overdue') row.overdueMinor += s.outstandingMinor;
    row.charges += 1;
    if (s.paidMinor > 0) row.partial += 1;
    if (c.dueDate < row.oldestDue) row.oldestDue = c.dueDate;
    byTenant.set(c.tenantId, row);
  }
  const depositsHeldMinor = sumMinor(ofOrg(db.deposits, orgId), (d) => depositState(d).heldMinor);

  // Expected vs collected over time.
  const series = periodBuckets(period).map((b) => {
    const expectedMinor = sumMinor(charges.filter((c) => inPeriod(c.dueDate, b)), (c) => chargeState(c, now).effectiveMinor);
    const gotMinor = sumMinor(received.filter((p) => inPeriod(p.paidOn, b)), (p) => p.amountMinor);
    return { label: b.label, from: b.from, to: b.to, expected: fromMinor(expectedMinor, cur), collected: fromMinor(gotMinor, cur) };
  });

  // Property performance.
  const properties = visible(db.properties).filter((p) => p.organisationId === orgId && !p.archivedAt);
  const perf = properties.map((p) => {
    const charged = sumMinor(dueSoFar.filter((x) => x.c.propertyId === p.id), (x) => x.s.effectiveMinor);
    const paidToward = sumMinor(dueSoFar.filter((x) => x.c.propertyId === p.id), (x) => Math.min(x.s.paidMinor, x.s.effectiveMinor));
    const collected = sumMinor(received.filter((x) => x.propertyId === p.id), (x) => x.amountMinor);
    const outstanding = sumMinor(charges.filter((c) => c.propertyId === p.id && c.dueDate <= asOf), (c) => chargeState(c, now).outstandingMinor);
    const spentHere = sumMinor(spent.filter((e) => e.propertyId === p.id), (e) => e.amountMinor);
    return {
      id: p.id, name: p.name, charged: fromMinor(charged, cur), collected: fromMinor(collected, cur), outstanding: fromMinor(outstanding, cur),
      paid: fromMinor(paidToward, cur),
      expenses: fromMinor(spentHere, cur), net: fromMinor(collected - spentHere, cur), rate: charged ? Math.min(1, paidToward / charged) : null,
    };
  }).filter((p) => p.charged || p.collected || p.outstanding || p.expenses)
    .sort((a, b) => b.collected - a.collected);

  // Recent transactions in the period: payments, reversals, expenses, deposit movements, adjustments.
  const tx = [];
  for (const p of ofOrg(db.payments, orgId)) {
    if (inPeriod(p.paidOn, period)) tx.push({ kind: 'payment', id: p.id, date: p.paidOn, at: p.createdAt, title: byId(db.tenants, p.tenantId)?.name || 'Payment', detail: `${p.receiptNumber} · ${methodLabel(p.method)}`, amount: fromMinor(p.amountMinor, cur), direction: 'in', reversed: p.status === 'reversed', href: `#/payments/${p.id}` });
  }
  for (const e of spent) tx.push({ kind: 'expense', id: e.id, date: e.date, at: e.createdAt, title: e.title, detail: `${EXPENSE_CATEGORIES[e.category]}${e.propertyId ? ` · ${byId(db.properties, e.propertyId)?.name}` : ''}`, amount: fromMinor(e.amountMinor, cur), direction: 'out', href: `#/expenses/${e.id}` });
  for (const t of ofOrg(db.depositTransactions, orgId)) {
    if (t.reversedAt || !inPeriod(t.date, period)) continue;
    const d = byId(db.deposits, t.depositId);
    tx.push({ kind: 'deposit', id: t.id, date: t.date, at: t.createdAt, title: `${DEPOSIT_TXN_TYPES[t.type].label} · ${byId(db.tenants, d?.tenantId)?.name || ''}`, detail: `${d?.reference || ''}${t.reason ? ` · ${t.reason}` : ''}`, amount: fromMinor(t.amountMinor, cur), direction: t.type === 'receipt' ? 'held' : 'out-held', href: `#/deposits/${t.depositId}` });
  }
  for (const a of ofOrg(db.adjustments, orgId)) {
    if (!inPeriod(a.createdAt.slice(0, 10), period)) continue;
    tx.push({ kind: 'adjustment', id: a.id, date: a.createdAt.slice(0, 10), at: a.createdAt, title: `Adjustment · ${byId(db.tenants, a.tenantId)?.name || ''}`, detail: a.reason, amount: fromMinor(Math.abs(a.amountMinor), cur), direction: a.amountMinor > 0 ? 'charge+' : 'charge-', href: `#/charges/${a.chargeId}` });
  }
  tx.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.at < b.at ? 1 : -1));

  const tenantRows = [...byTenant.values()].sort((a, b) => b.outstandingMinor - a.outstandingMinor).map((r) => {
    const t = byId(db.tenants, r.tenantId);
    const unit = byId(db.units, r.unitId);
    return {
      ...r, tenantName: t?.name || '—', phone: t?.phone || '', propertyName: byId(db.properties, r.propertyId)?.name || '', unitLabel: unit?.label || '',
      outstanding: fromMinor(r.outstandingMinor, cur), overdue: fromMinor(r.overdueMinor, cur), daysOverdue: Math.max(0, daysBetweenDays(r.oldestDue, today)),
    };
  });

  return clone({
    currency: cur,
    period,
    asOf,
    kpis: {
      rentCharged: fromMinor(chargedMinor, cur),
      rentCollected: fromMinor(collectedMinor, cur),
      paymentsCount: received.length,
      outstanding: fromMinor(outstandingMinor, cur),
      overdue: fromMinor(overdueMinor, cur),
      collectionRate: dueSoFarMinor ? settledMinor / dueSoFarMinor : null,
      dueSoFar: fromMinor(dueSoFarMinor, cur),
      settled: fromMinor(settledMinor, cur),
      depositsHeld: fromMinor(depositsHeldMinor, cur),
      expenses: fromMinor(expensesMinor, cur),
      expensesCount: spent.length,
      netIncome: fromMinor(collectedMinor - expensesMinor, cur),
      tenantsInArrears: tenantRows.length,
    },
    series,
    outstandingTenants: tenantRows.slice(0, 12),
    properties: perf,
    transactions: tx.slice(0, 14),
  });
}

/* ====================================================================== */
/* Financial reports                                                       */
/* ====================================================================== */

/**
 * Report data for the Reports page and CSV exports. The same ledger
 * functions as the dashboard, so the two always agree.
 * kind: collection | outstanding | property_income | expenses | net_operating | tenant_statement | deposits
 * options: { from, to, propertyId, tenantId }
 * Returns { title, rows, columns: [{ key, label, type: 'text'|'money'|'date'|'number'|'percent' }], totals, notes }.
 */
export async function getFinancialReport(orgId, kind, { from, to, propertyId = '', tenantId = '' } = {}) {
  await latency(90);
  const now = new Date();
  const cur = currencyOf(orgId);
  const period = { from, to };
  const pick = (list) => list.filter((x) => !propertyId || x.propertyId === propertyId);
  const live = pick(ofOrg(db.charges, orgId)).filter((c) => !c.cancelledAt);
  const received = pick(ofOrg(db.payments, orgId)).filter((p) => p.status === 'confirmed' && inPeriod(p.paidOn, period));
  const spent = pick(ofOrg(db.expenses, orgId)).filter((e) => !e.voidedAt && inPeriod(e.date, period));
  const M = (minor) => fromMinor(minor, cur);
  const propName = (id) => byId(db.properties, id)?.name || 'Company-wide';

  switch (kind) {
    case 'collection': {
      const rows = periodBuckets(period).map((b) => {
        const due = live.filter((c) => inPeriod(c.dueDate, b)).map((c) => chargeState(c, now));
        const expected = sumMinor(due, (s) => s.effectiveMinor);
        const settled = sumMinor(due, (s) => Math.min(s.paidMinor, s.effectiveMinor));
        const cash = sumMinor(received.filter((p) => inPeriod(p.paidOn, b)), (p) => p.amountMinor);
        return { period: `${b.from} to ${b.to}`, label: b.label, expected: M(expected), settled: M(settled), outstanding: M(expected - settled), cash: M(cash), rate: expected ? settled / expected : null };
      });
      const e = sumMinor(rows, (r) => toMinor(r.expected, cur));
      const s = sumMinor(rows, (r) => toMinor(r.settled, cur));
      return clone({
        title: 'Rent collection',
        columns: [
          { key: 'label', label: 'Period', type: 'text' }, { key: 'expected', label: 'Rent due', type: 'money' }, { key: 'settled', label: 'Of which paid', type: 'money' },
          { key: 'outstanding', label: 'Still unpaid', type: 'money' }, { key: 'rate', label: 'Collection rate', type: 'percent' }, { key: 'cash', label: 'Cash received', type: 'money' },
        ],
        rows,
        totals: { label: 'Total', expected: M(e), settled: M(s), outstanding: M(e - s), rate: e ? s / e : null, cash: M(sumMinor(received, (p) => p.amountMinor)) },
        notes: '“Rent due” is what tenants were charged for periods falling due in each row; “Of which paid” is how much of that has been settled so far. “Cash received” is money actually received in the period, which can include arrears and advance payments, so the two columns differ.',
      });
    }
    case 'outstanding': {
      const rows = live.map((c) => chargeView(c, now)).filter((c) => c.outstandingMinor > 0 && c.isIssued && c.dueDate <= to)
        .sort((a, b) => b.daysOverdue - a.daysOverdue)
        .map((c) => ({ tenant: c.tenantName, property: c.propertyName, unit: c.unitLabel, lease: c.leaseReference, reference: c.reference, description: c.description, dueDate: c.dueDate, amountDue: c.amountDue, paid: c.amountPaid, balance: c.balance, daysOverdue: c.daysOverdue, status: c.status, href: `#/charges/${c.id}` }));
      return clone({
        title: 'Outstanding rent',
        columns: [
          { key: 'tenant', label: 'Tenant', type: 'text' }, { key: 'property', label: 'Property', type: 'text' }, { key: 'unit', label: 'Unit', type: 'text' },
          { key: 'reference', label: 'Charge', type: 'text' }, { key: 'description', label: 'Description', type: 'text' }, { key: 'dueDate', label: 'Due', type: 'date' },
          { key: 'amountDue', label: 'Amount due', type: 'money' }, { key: 'paid', label: 'Paid', type: 'money' }, { key: 'balance', label: 'Outstanding', type: 'money' }, { key: 'daysOverdue', label: 'Days overdue', type: 'number' },
        ],
        rows,
        totals: { tenant: 'Total', amountDue: M(sumMinor(rows, (r) => toMinor(r.amountDue, cur))), paid: M(sumMinor(rows, (r) => toMinor(r.paid, cur))), balance: M(sumMinor(rows, (r) => toMinor(r.balance, cur))) },
        notes: `Unpaid and part-paid charges due on or before ${to}, as they stand today. Not collected income.`,
      });
    }
    case 'property_income':
    case 'net_operating': {
      const ids = [...new Set([...live.map((c) => c.propertyId), ...received.map((p) => p.propertyId), ...spent.map((e) => e.propertyId || '')])];
      const rows = ids.map((id) => {
        const due = live.filter((c) => c.propertyId === id && inPeriod(c.dueDate, period)).map((c) => chargeState(c, now));
        const charged = sumMinor(due, (s) => s.effectiveMinor);
        const cash = sumMinor(received.filter((p) => p.propertyId === id), (p) => p.amountMinor);
        const outstanding = sumMinor(live.filter((c) => c.propertyId === id && c.dueDate <= to), (c) => chargeState(c, now).outstandingMinor);
        const exp = sumMinor(spent.filter((e) => (e.propertyId || '') === id), (e) => e.amountMinor);
        return { property: id ? propName(id) : 'Company-wide (no property)', charged: M(charged), collected: M(cash), outstanding: M(outstanding), expenses: M(exp), net: M(cash - exp), margin: cash ? (cash - exp) / cash : null, _c: cash };
      }).filter((r) => r.charged || r.collected || r.outstanding || r.expenses).sort((a, b) => b._c - a._c).map(({ _c, ...r }) => r);
      const sum = (k) => M(sumMinor(rows, (r) => toMinor(r[k], cur)));
      const totals = { property: 'Total', charged: sum('charged'), collected: sum('collected'), outstanding: sum('outstanding'), expenses: sum('expenses'), net: sum('net') };
      totals.margin = totals.collected ? totals.net / totals.collected : null;
      if (kind === 'property_income') {
        return clone({
          title: 'Property income',
          columns: [{ key: 'property', label: 'Property', type: 'text' }, { key: 'charged', label: 'Rent charged', type: 'money' }, { key: 'collected', label: 'Rent received', type: 'money' }, { key: 'outstanding', label: 'Outstanding now', type: 'money' }],
          rows: rows.filter((r) => r.property !== 'Company-wide (no property)'),
          totals,
          notes: 'Rent received is cash in the period. Rent charged is what fell due in the period. Security deposits are excluded.',
        });
      }
      return clone({
        title: 'Net operating performance',
        columns: [{ key: 'property', label: 'Property', type: 'text' }, { key: 'collected', label: 'Rent received', type: 'money' }, { key: 'expenses', label: 'Operating expenses', type: 'money' }, { key: 'net', label: 'Net operating income', type: 'money' }, { key: 'margin', label: 'Margin', type: 'percent' }],
        rows,
        totals,
        notes: 'Cash basis: rent received less expenses recorded in the period. Deposits are held for tenants and are not income. Company-wide expenses have no property.',
      });
    }
    case 'expenses': {
      const rows = spent.map(expenseView).sort((a, b) => (a.date < b.date ? -1 : 1)).map((e) => ({ date: e.date, reference: e.reference, title: e.title, category: e.categoryLabel, property: e.propertyName || 'Company-wide', building: e.buildingName || '', unit: e.unitLabel || '', vendor: e.vendor, method: e.methodLabel, amount: e.amount, href: `#/expenses/${e.id}` }));
      const byCategory = Object.entries(EXPENSE_CATEGORIES).map(([key, label]) => ({ label, amount: M(sumMinor(spent.filter((e) => e.category === key), (e) => e.amountMinor)) })).filter((x) => x.amount);
      return clone({
        title: 'Expenses',
        columns: [
          { key: 'date', label: 'Date', type: 'date' }, { key: 'reference', label: 'Reference', type: 'text' }, { key: 'title', label: 'Expense', type: 'text' }, { key: 'category', label: 'Category', type: 'text' },
          { key: 'property', label: 'Property', type: 'text' }, { key: 'unit', label: 'Unit', type: 'text' }, { key: 'vendor', label: 'Vendor', type: 'text' }, { key: 'amount', label: 'Amount', type: 'money' },
        ],
        rows,
        totals: { date: 'Total', amount: M(sumMinor(spent, (e) => e.amountMinor)) },
        breakdown: byCategory,
        notes: 'Void expenses are excluded.',
      });
    }
    case 'tenant_statement': {
      const tenant = byId(db.tenants, tenantId);
      if (!tenant || tenant.organisationId !== orgId) fail('Choose a tenant.', 'tenantId');
      // Each adjustment is dated at the later of when it was made and its charge's due date,
      // so a charge and its adjustments always land in the same or a later period.
      const tCharges = db.charges.filter((c) => c.tenantId === tenantId && !c.cancelledAt);
      const tPayments = db.payments.filter((p) => p.tenantId === tenantId && p.status === 'confirmed');
      const chargeIds = new Set(tCharges.map((c) => c.id));
      const tAdjust = db.adjustments.filter((a) => chargeIds.has(a.chargeId)).map((a) => {
        const c = byId(db.charges, a.chargeId);
        const made = a.createdAt.slice(0, 10);
        return { a, c, day: made > c.dueDate ? made : c.dueDate };
      });
      const openingCharged = sumMinor(tCharges.filter((c) => c.dueDate < from), (c) => c.amountMinor) + sumMinor(tAdjust.filter((x) => x.day < from), (x) => x.a.amountMinor);
      const openingPaid = sumMinor(tPayments.filter((p) => p.paidOn < from), (p) => p.amountMinor);
      const entries = [];
      for (const c of tCharges) if (inPeriod(c.dueDate, period)) entries.push({ date: c.dueDate, type: 'Charge', reference: c.reference, description: c.description, debit: c.amountMinor, credit: 0, order: 0 });
      for (const { a, c, day } of tAdjust) {
        if (!inPeriod(day, period)) continue;
        entries.push({ date: day, type: 'Adjustment', reference: a.reference, description: `${c.description} · ${a.reason}`, debit: a.amountMinor > 0 ? a.amountMinor : 0, credit: a.amountMinor < 0 ? -a.amountMinor : 0, order: 1 });
      }
      for (const p of tPayments.filter((x) => inPeriod(x.paidOn, period))) {
        const lines = db.allocations.filter((a) => a.paymentId === p.id && !a.releasedAt).map((a) => `${byId(db.charges, a.chargeId)?.reference} ${minorText(a.amountMinor, cur)}`);
        const left = paymentState(p).unappliedMinor;
        entries.push({ date: p.paidOn, type: 'Payment', reference: p.receiptNumber, description: `${methodLabel(p.method)}${p.transactionRef ? ` ${p.transactionRef}` : ''}${lines.length ? ` · applied to ${lines.join(', ')}` : ''}${left ? ` · ${minorText(left, cur)} credit` : ''}`, debit: 0, credit: p.amountMinor, order: 2 });
      }
      entries.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.order - b.order));
      let balance = openingCharged - openingPaid;
      const rows = [{ date: from, type: 'Opening balance', reference: '', description: 'Balance brought forward', debit: null, credit: null, balance: M(balance) }];
      for (const e of entries) {
        balance += e.debit - e.credit;
        rows.push({ date: e.date, type: e.type, reference: e.reference, description: e.description, debit: e.debit ? M(e.debit) : null, credit: e.credit ? M(e.credit) : null, balance: M(balance) });
      }
      return clone({
        title: `Tenant statement · ${tenant.name}`,
        tenant: { id: tenant.id, name: tenant.name, phone: tenant.phone, email: tenant.email },
        columns: [
          { key: 'date', label: 'Date', type: 'date' }, { key: 'type', label: 'Entry', type: 'text' }, { key: 'reference', label: 'Reference', type: 'text' }, { key: 'description', label: 'Details', type: 'text' },
          { key: 'debit', label: 'Charged', type: 'money' }, { key: 'credit', label: 'Paid', type: 'money' }, { key: 'balance', label: 'Balance', type: 'money' },
        ],
        rows,
        totals: { date: 'Closing balance', debit: M(sumMinor(entries, (e) => e.debit)), credit: M(sumMinor(entries, (e) => e.credit)), balance: M(balance) },
        notes: 'A positive balance is owed by the tenant; a negative balance is credit held for them. Upcoming charges not yet due are not included. Security deposits are shown separately.',
      });
    }
    case 'deposits': {
      const deposits = pick(ofOrg(db.deposits, orgId)).map(depositView);
      const inP = (d, type) => sumMinor(d.transactions.filter((t) => t.type === type && !t.reversedAt && inPeriod(t.date, period)), (t) => t.amountMinor);
      const rows = deposits.map((d) => ({
        tenant: d.tenantName, property: d.propertyName, unit: d.unitLabel, lease: d.leaseReference, reference: d.reference, status: d.status,
        expected: d.expected, receivedInPeriod: M(inP(d, 'receipt')), refundedInPeriod: M(inP(d, 'refund')), deductedInPeriod: M(inP(d, 'deduction') + inP(d, 'forfeiture')), held: d.held, outstanding: d.outstanding, href: `#/deposits/${d.id}`,
      })).filter((r) => r.held || r.outstanding || r.receivedInPeriod || r.refundedInPeriod || r.deductedInPeriod);
      const sum = (k) => M(sumMinor(rows, (r) => toMinor(r[k], cur)));
      return clone({
        title: 'Security deposits',
        columns: [
          { key: 'tenant', label: 'Tenant', type: 'text' }, { key: 'property', label: 'Property', type: 'text' }, { key: 'unit', label: 'Unit', type: 'text' }, { key: 'reference', label: 'Deposit', type: 'text' },
          { key: 'expected', label: 'Expected', type: 'money' }, { key: 'receivedInPeriod', label: 'Received (period)', type: 'money' }, { key: 'refundedInPeriod', label: 'Refunded (period)', type: 'money' },
          { key: 'deductedInPeriod', label: 'Deducted (period)', type: 'money' }, { key: 'held', label: 'Held now', type: 'money' }, { key: 'outstanding', label: 'Not yet received', type: 'money' },
        ],
        rows,
        totals: { tenant: 'Total', expected: sum('expected'), receivedInPeriod: sum('receivedInPeriod'), refundedInPeriod: sum('refundedInPeriod'), deductedInPeriod: sum('deductedInPeriod'), held: sum('held'), outstanding: sum('outstanding') },
        notes: 'Deposits are held on the tenant’s behalf and are not rental income. Deductions are amounts kept from a deposit with a recorded reason.',
      });
    }
    default:
      fail('Unknown report.');
  }
  return null;
}

const minorText = (minor, cur) => `${cur} ${fromMinor(minor, cur).toFixed(2)}`;

/* ====================================================================== */
/* Audit log                                                               */
/* ====================================================================== */

export async function listAuditLog(orgId, { entityId = '', limit = 100 } = {}) {
  await latency(40);
  return clone(db.auditLog.filter((a) => a.organisationId === orgId && (!entityId || a.entityId === entityId)).slice(0, limit));
}

/** Small lists for filters (properties with their buildings and units). */
export async function listFinanceFilters(orgId) {
  await latency(20);
  const properties = visible(db.properties).filter((p) => p.organisationId === orgId).sort((a, b) => a.name.localeCompare(b.name));
  return clone({
    currency: currencyOf(orgId),
    properties: properties.map((p) => ({
      id: p.id, name: p.name, archived: Boolean(p.archivedAt),
      buildings: db.buildings.filter((b) => b.propertyId === p.id && !b.archivedAt).map((b) => ({ id: b.id, name: b.name })),
      units: db.units.filter((u) => u.propertyId === p.id && !u.archivedAt).map((u) => ({ id: u.id, label: u.label, buildingId: u.buildingId, typeLabel: UNIT_TYPES[u.type]?.label || u.type })).sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true })),
    })),
    tenants: ofOrg(db.tenants, orgId).filter((t) => db.leases.some((l) => l.tenantId === t.id)).map((t) => ({ id: t.id, name: t.name })).sort((a, b) => a.name.localeCompare(b.name)),
  });
}

/** Expose the ledger index build for diagnostics in Settings. */
export const ledgerStats = () => {
  const ix = ledgerIndex();
  return { allocations: db.allocations.length, charges: db.charges.length, payments: db.payments.length, cached: ix.rev };
};

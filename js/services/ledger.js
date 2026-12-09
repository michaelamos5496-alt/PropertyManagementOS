/**
 * The ledger: balances and statuses derived from the underlying records.
 *
 * Nothing here is stored. A charge's "amount paid" is the sum of its live
 * payment allocations; its amount due is its original amount plus any
 * approved adjustments; a payment's unapplied credit is what is left after
 * its allocations; a deposit's balance comes from its receipts, deductions
 * and refunds. Every figure on every screen and report goes through these
 * functions, so they always agree.
 *
 * All arithmetic is in integer minor units (see js/utils/money.js). The
 * *View() functions add decimal figures (amountDue, amountPaid, balance…)
 * for display, keeping the shapes earlier phases' screens already use.
 *
 * The index is rebuilt once per data revision (every commit) and cached.
 */

import { db, byId, revision } from './demoDatabase.js';
import { enrich } from './relations.js';
import { config } from '../config.js';
import { ymd, daysBetweenDays } from '../utils/dates.js';
import { fromMinor } from '../utils/money.js';
import { PAYMENT_METHODS, EXPENSE_CATEGORIES, DEPOSIT_TXN_TYPES } from '../data/catalog.js';

/* ---------------------------------------------------------------------- */
/* Index                                                                   */
/* ---------------------------------------------------------------------- */

let cache = null;

export function ledgerIndex() {
  const rev = revision();
  if (cache?.rev === rev) return cache;
  const paidByCharge = new Map();
  const adjustByCharge = new Map();
  const allocatedByPayment = new Map();
  const allocationsByCharge = new Map();
  const allocationsByPayment = new Map();
  const lastPaidOnByCharge = new Map();
  const depositTotals = new Map();
  const payments = new Map(db.payments.map((p) => [p.id, p]));

  for (const a of db.allocations) {
    (allocationsByCharge.get(a.chargeId) || allocationsByCharge.set(a.chargeId, []).get(a.chargeId)).push(a);
    (allocationsByPayment.get(a.paymentId) || allocationsByPayment.set(a.paymentId, []).get(a.paymentId)).push(a);
    if (a.releasedAt) continue;
    paidByCharge.set(a.chargeId, (paidByCharge.get(a.chargeId) || 0) + a.amountMinor);
    allocatedByPayment.set(a.paymentId, (allocatedByPayment.get(a.paymentId) || 0) + a.amountMinor);
    const paidOn = payments.get(a.paymentId)?.paidOn;
    if (paidOn && (lastPaidOnByCharge.get(a.chargeId) || '') < paidOn) lastPaidOnByCharge.set(a.chargeId, paidOn);
  }
  for (const adj of db.adjustments) adjustByCharge.set(adj.chargeId, (adjustByCharge.get(adj.chargeId) || 0) + adj.amountMinor);
  for (const t of db.depositTransactions) {
    if (t.reversedAt) continue;
    const totals = depositTotals.get(t.depositId) || { receipt: 0, deduction: 0, refund: 0, forfeiture: 0 };
    totals[t.type] += t.amountMinor;
    depositTotals.set(t.depositId, totals);
  }
  cache = { rev, paidByCharge, adjustByCharge, allocatedByPayment, allocationsByCharge, allocationsByPayment, lastPaidOnByCharge, depositTotals };
  return cache;
}

/* ---------------------------------------------------------------------- */
/* Rent charges                                                            */
/* ---------------------------------------------------------------------- */

/**
 * Charge statuses:
 *   cancelled  cancelled with a reason (kept for the record, owes nothing)
 *   paid       nothing outstanding
 *   overdue    a balance remains after the due date (+ config.rentGraceDays)
 *   partial    part paid, not yet overdue
 *   unpaid     issued, nothing paid, not yet overdue
 *   upcoming   not issued yet: a future obligation on the schedule
 */
export const CHARGE_STATUSES = ['upcoming', 'unpaid', 'partial', 'paid', 'overdue', 'cancelled'];

export function chargeState(charge, now = new Date()) {
  const ix = ledgerIndex();
  const today = ymd(now);
  const effectiveMinor = charge.amountMinor + (ix.adjustByCharge.get(charge.id) || 0);
  const paidMinor = ix.paidByCharge.get(charge.id) || 0;
  const outstandingMinor = charge.cancelledAt ? 0 : Math.max(0, effectiveMinor - paidMinor);
  const pastDue = daysBetweenDays(charge.dueDate, today);
  const isDue = charge.dueDate <= today;
  const isIssued = charge.issueDate <= today;
  let status;
  if (charge.cancelledAt) status = 'cancelled';
  else if (outstandingMinor === 0) status = 'paid';
  else if (pastDue > config.rentGraceDays) status = 'overdue';
  else if (paidMinor > 0) status = 'partial';
  else if (!isIssued) status = 'upcoming';
  else status = 'unpaid';
  return {
    effectiveMinor,
    adjustmentMinor: effectiveMinor - charge.amountMinor,
    paidMinor,
    outstandingMinor,
    status,
    isDue,
    isIssued,
    daysOverdue: outstandingMinor > 0 && pastDue > 0 ? pastDue : 0,
    lastPaidOn: ix.lastPaidOnByCharge.get(charge.id) || null,
  };
}

/** Outstanding (due and unpaid) and overdue totals, in minor units. */
export function balancesOf(charges, now = new Date()) {
  let outstanding = 0;
  let overdue = 0;
  let upcoming = 0;
  for (const c of charges) {
    const s = chargeState(c, now);
    if (!s.outstandingMinor) continue;
    if (s.isDue) outstanding += s.outstandingMinor;
    else upcoming += s.outstandingMinor;
    if (s.status === 'overdue') overdue += s.outstandingMinor;
  }
  return { outstanding, overdue, upcoming };
}

/**
 * Business rule: how a payment is spread when the payer doesn't choose.
 * Oldest charge first (by due date, then reference), never more than a
 * charge's outstanding amount. Used by the payment form's "spread oldest
 * first" and available to any future caller (such as FIE Intelligence
 * preparing a payment for a person to confirm), so both follow one rule.
 *
 *   openCharges  [{ id, dueDate, reference?, outstandingMinor }]
 *   totalMinor   amount to spread, in minor units
 *   returns      { lines: [{ chargeId, amountMinor }], unallocatedMinor }
 */
export function suggestAllocation(openCharges, totalMinor) {
  const ordered = [...openCharges]
    .filter((c) => c.outstandingMinor > 0)
    .sort((a, b) => String(a.dueDate).localeCompare(String(b.dueDate)) || String(a.reference || '').localeCompare(String(b.reference || '')));
  const lines = [];
  let left = Math.max(0, Math.round(totalMinor) || 0);
  for (const c of ordered) {
    if (left <= 0) break;
    const take = Math.min(left, c.outstandingMinor);
    lines.push({ chargeId: c.id, amountMinor: take });
    left -= take;
  }
  return { lines, unallocatedMinor: left };
}

/** Same as balancesOf, in decimal units for screens built in Phases 2–3. */
export function outstandingOfCharges(charges, now = new Date()) {
  const b = balancesOf(charges, now);
  const cur = charges[0]?.currency;
  return { outstanding: fromMinor(b.outstanding, cur), overdue: fromMinor(b.overdue, cur) };
}

/** A charge as screens and reports show it. Decimal fields are display values. */
export function chargeView(charge, now = new Date()) {
  const s = chargeState(charge, now);
  const cur = charge.currency;
  const lease = byId(db.leases, charge.leaseId);
  return {
    ...enrich(charge),
    ...s,
    period: charge.periodStart,
    leaseReference: lease?.reference || null,
    amountOriginal: fromMinor(charge.amountMinor, cur),
    amountDue: fromMinor(s.effectiveMinor, cur),
    amountPaid: fromMinor(s.paidMinor, cur),
    balance: fromMinor(s.outstandingMinor, cur),
    adjustment: fromMinor(s.adjustmentMinor, cur),
    editable: !charge.cancelledAt && s.paidMinor === 0 && s.adjustmentMinor === 0,
  };
}

/* ---------------------------------------------------------------------- */
/* Payments                                                                */
/* ---------------------------------------------------------------------- */

export function paymentState(payment) {
  const ix = ledgerIndex();
  const allocatedMinor = payment.status === 'reversed' ? 0 : ix.allocatedByPayment.get(payment.id) || 0;
  return {
    allocatedMinor,
    unappliedMinor: payment.status === 'reversed' ? 0 : Math.max(0, payment.amountMinor - allocatedMinor),
  };
}

export const methodLabel = (key) => PAYMENT_METHODS[key]?.label || key || '';

export function paymentView(payment) {
  const s = paymentState(payment);
  const cur = payment.currency;
  const lease = byId(db.leases, payment.leaseId);
  return {
    ...enrich(payment),
    ...s,
    amount: fromMinor(payment.amountMinor, cur),
    allocated: fromMinor(s.allocatedMinor, cur),
    unapplied: fromMinor(s.unappliedMinor, cur),
    paidAt: payment.paidOn,
    methodLabel: methodLabel(payment.method),
    method: methodLabel(payment.method),
    methodKey: payment.method,
    leaseReference: lease?.reference || null,
    reversed: payment.status === 'reversed',
  };
}

/** Allocation lines of a payment, with the charge each one settles. */
export function allocationLines(paymentId, now = new Date()) {
  return (ledgerIndex().allocationsByPayment.get(paymentId) || []).map((a) => {
    const charge = byId(db.charges, a.chargeId);
    return {
      ...a,
      amount: fromMinor(a.amountMinor, charge?.currency),
      charge: charge ? chargeView(charge, now) : null,
    };
  });
}

/** Allocation lines on a charge, with the payment each came from. */
export function chargeAllocationLines(chargeId) {
  return (ledgerIndex().allocationsByCharge.get(chargeId) || []).map((a) => {
    const payment = byId(db.payments, a.paymentId);
    return { ...a, amount: fromMinor(a.amountMinor, payment?.currency), payment: payment ? paymentView(payment) : null };
  });
}

/* ---------------------------------------------------------------------- */
/* Security deposits                                                       */
/* ---------------------------------------------------------------------- */

/**
 * Deposit statuses:
 *   expected            nothing received yet
 *   partially_received  part of the expected deposit received
 *   held                received in full (less nothing refunded or deducted)
 *   partially_refunded  some refunded or deducted, some still held
 *   refunded            nothing left held, and a refund was paid
 *   forfeited           kept in full under the lease terms
 */
export function depositState(deposit) {
  const t = ledgerIndex().depositTotals.get(deposit.id) || { receipt: 0, deduction: 0, refund: 0, forfeiture: 0 };
  const heldMinor = Math.max(0, t.receipt - t.deduction - t.refund - t.forfeiture);
  const outstandingMinor = Math.max(0, deposit.expectedMinor - t.receipt);
  let status;
  if (t.forfeiture > 0 && heldMinor === 0) status = 'forfeited';
  else if (t.receipt === 0) status = 'expected';
  else if (heldMinor === 0) status = 'refunded';
  else if (t.refund > 0 || t.deduction > 0) status = 'partially_refunded';
  else if (outstandingMinor > 0) status = 'partially_received';
  else status = 'held';
  return { receivedMinor: t.receipt, deductedMinor: t.deduction, refundedMinor: t.refund, forfeitedMinor: t.forfeiture, heldMinor, outstandingMinor, status };
}

export function depositView(deposit) {
  const s = depositState(deposit);
  const cur = deposit.currency;
  const txns = db.depositTransactions.filter((t) => t.depositId === deposit.id).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.createdAt < b.createdAt ? -1 : 1));
  const lease = byId(db.leases, deposit.leaseId);
  const lastRefund = txns.filter((t) => t.type === 'refund' && !t.reversedAt).at(-1);
  return {
    ...enrich(deposit),
    ...s,
    leaseReference: lease?.reference || null,
    expected: fromMinor(deposit.expectedMinor, cur),
    received: fromMinor(s.receivedMinor, cur),
    deducted: fromMinor(s.deductedMinor, cur),
    refunded: fromMinor(s.refundedMinor, cur),
    forfeited: fromMinor(s.forfeitedMinor, cur),
    held: fromMinor(s.heldMinor, cur),
    outstanding: fromMinor(s.outstandingMinor, cur),
    receivedOn: txns.find((t) => t.type === 'receipt' && !t.reversedAt)?.date || null,
    refundedOn: lastRefund?.date || null,
    transactions: txns.map((t) => ({ ...t, amount: fromMinor(t.amountMinor, cur), typeLabel: DEPOSIT_TXN_TYPES[t.type]?.label || t.type, methodLabel: methodLabel(t.method) })),
  };
}

/* ---------------------------------------------------------------------- */
/* Expenses                                                                */
/* ---------------------------------------------------------------------- */

export function expenseView(expense) {
  const building = expense.buildingId ? byId(db.buildings, expense.buildingId) : null;
  return {
    ...enrich(expense),
    amount: fromMinor(expense.amountMinor, expense.currency),
    categoryLabel: EXPENSE_CATEGORIES[expense.category] || expense.category,
    methodLabel: methodLabel(expense.method),
    buildingName: building?.name || null,
    voided: Boolean(expense.voidedAt),
  };
}

/* ---------------------------------------------------------------------- */
/* References                                                              */
/* ---------------------------------------------------------------------- */

/**
 * Next human-readable reference for an organisation, e.g. RCT-000142.
 * Sequences are per organisation and per prefix and never reused; with
 * Supabase this is a sequence (or a counter row updated in the same
 * transaction) behind a unique (organisation_id, reference) constraint.
 */
export function nextReference(orgId, prefix) {
  db.sequences ||= {};
  const seq = (db.sequences[orgId] ||= {});
  seq[prefix] = (seq[prefix] || 0) + 1;
  return `${prefix}-${String(seq[prefix]).padStart(6, '0')}`;
}

/**
 * Pure business calculations. No DOM, no storage — easy to unit test and to
 * reuse against Supabase query results.
 */

import { config } from '../config.js';
import { RENT_FREQUENCIES } from '../data/catalog.js';

const DAY = 86400000;

export function startOfToday(now = new Date()) {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d;
}

const daysFrom = (from, to) => Math.round((startOfToday(to) - startOfToday(from)) / DAY);

/** Occupancy figures for a list of units. */
export function occupancyOf(units) {
  const total = units.length;
  const occupied = units.filter((u) => u.status === 'occupied').length;
  const maintenance = units.filter((u) => u.status === 'maintenance').length;
  const reserved = units.filter((u) => u.status === 'reserved').length;
  const vacant = total - occupied - maintenance - reserved;
  return { total, occupied, vacant, maintenance, reserved, rate: total ? occupied / total : 0 };
}

/** A unit's asking rent expressed per month, whatever its billing frequency. */
export function monthlyRentOf(unit) {
  const months = RENT_FREQUENCIES[unit.rentFrequency]?.months || 1;
  return (Number(unit.rent) || 0) / months;
}

/**
 * Rent charge status:
 *   paid     — settled in full
 *   due      — unpaid, still within the grace period (or not yet due)
 *   overdue  — unpaid balance past the grace period
 */
export function chargeStatus(charge, now = new Date()) {
  const balance = charge.amountDue - charge.amountPaid;
  if (balance <= 0) return 'paid';
  const age = daysFrom(charge.dueDate, now);
  return age > config.rentGraceDays ? 'overdue' : 'due';
}

export const chargeBalance = (charge) => Math.max(0, charge.amountDue - charge.amountPaid);

export function isChargeDue(charge, now = new Date()) {
  return new Date(charge.dueDate) <= now;
}

/** Outstanding = unpaid balance on charges that have fallen due. */
export function outstandingOf(charges, now = new Date()) {
  let outstanding = 0;
  let overdue = 0;
  for (const c of charges) {
    if (!isChargeDue(c, now)) continue;
    const bal = chargeBalance(c);
    outstanding += bal;
    if (chargeStatus(c, now) === 'overdue') overdue += bal;
  }
  return { outstanding, overdue };
}

/** Arrears aging buckets by days past due date. */
export function arrearsAging(charges, now = new Date()) {
  const buckets = { current: 0, d30: 0, d60: 0, d90: 0 };
  for (const c of charges) {
    const bal = chargeBalance(c);
    if (!bal || !isChargeDue(c, now)) continue;
    const age = daysFrom(c.dueDate, now);
    if (age <= 30) buckets.current += bal;
    else if (age <= 60) buckets.d30 += bal;
    else if (age <= 90) buckets.d60 += bal;
    else buckets.d90 += bal;
  }
  return buckets;
}

/** Lease status derived from its end date. */
export function leaseStatus(lease, now = new Date()) {
  const days = daysFrom(now, lease.endDate);
  if (days < 0) return 'expired';
  if (days <= config.leaseExpiryWindowDays) return 'expiring';
  return 'active';
}

export const daysUntil = (value, now = new Date()) => daysFrom(now, value);

/**
 * Pure business calculations. No DOM, no storage — easy to unit test and to
 * reuse against Supabase query results.
 */

import { config } from '../config.js';
import { RENT_FREQUENCIES } from '../data/catalog.js';
import { toDay } from '../utils/dates.js';

const DAY = 86400000;

export function startOfToday(now = new Date()) {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d;
}

const daysFrom = (from, to) => Math.round((toDay(to) - toDay(from)) / DAY);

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

/*
 * Rent charge balances and statuses moved to js/services/ledger.js in
 * Phase 4: they are derived from payment allocations and adjustments,
 * in integer minor units, rather than from a stored "amount paid".
 */

/**
 * Lease status, derived from the record's dates and today's date:
 *   upcoming    signed, starts in the future
 *   active      running
 *   expiring    running, ends within config.leaseExpiryWindowDays (no renewal signed)
 *   notice      running, but terminated with a future end date ("ending early")
 *   expired     end date passed without a renewal
 *   renewed     end date passed and a renewal lease follows it
 *   terminated  ended early on its termination date
 *   cancelled   terminated before it started
 * `terminatedOn` is the last day of the tenancy.
 */
export function leaseStatus(lease, now = new Date()) {
  if (lease.terminatedOn) {
    if (lease.terminatedOn < lease.startDate) return 'cancelled';
    // Ended on or before today: the tenant has gone and the unit is free now.
    return daysFrom(now, lease.terminatedOn) <= 0 ? 'terminated' : 'notice';
  }
  if (daysFrom(now, lease.startDate) > 0) return 'upcoming';
  const left = daysFrom(now, lease.endDate);
  if (left < 0) return lease.renewedToId ? 'renewed' : 'expired';
  if (left <= config.leaseExpiryWindowDays && !lease.renewedToId) return 'expiring';
  return 'active';
}

/** Statuses of a lease that occupies its unit today. */
export const CURRENT_LEASE_STATUSES = new Set(['active', 'expiring', 'notice']);
/** Statuses of a lease that is over (kept as history). */
export const ENDED_LEASE_STATUSES = new Set(['expired', 'renewed', 'terminated', 'cancelled']);

export const isCurrentLease = (lease, now = new Date()) => CURRENT_LEASE_STATUSES.has(leaseStatus(lease, now));

/** Last day of the tenancy: the termination date if ended early, else the end date. */
export const leaseLastDay = (lease) => lease.terminatedOn || lease.endDate;

/** Do two date ranges (inclusive ISO dates) overlap? */
export const rangesOverlap = (aStart, aEnd, bStart, bEnd) => aStart <= bEnd && bStart <= aEnd;

/** A lease's rent expressed per month. */
export function monthlyLeaseRent(lease) {
  if (lease.rentFrequency === 'daily') return (Number(lease.rent) || 0) * 30;
  return (Number(lease.rent) || 0) / (RENT_FREQUENCIES[lease.rentFrequency]?.months || 1);
}

export const daysUntil = (value, now = new Date()) => daysFrom(now, value);

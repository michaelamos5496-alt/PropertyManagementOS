/**
 * Rent schedules: the billing periods a lease's terms produce.
 *
 * Pure (no database), so the service layer, the demo-data generator and
 * tests all use the same rules:
 *
 *  - Periods run from the lease start date in steps of the rent frequency
 *    (monthly 1, quarterly 3, every 6 months 6, yearly 12 months), so a
 *    12-month lease paid every 6 months has exactly two charges. The first
 *    period is due on the start date. For leases starting on the 1st, later
 *    periods are due on the lease's payment day; otherwise on the day each
 *    period starts.
 *  - Rent is charged in full per period. Only a final period cut short by
 *    the agreed end date (a term that is not a whole number of periods) is
 *    prorated by days. Periods after an early termination are cancelled.
 *  - A short stay (daily rent) is one charge for all its nights, due on arrival.
 *  - Rent per academic year (hostels) is one full charge for each year of
 *    the lease, due on its start date, never prorated.
 *  - A charge is issued 14 days before it falls due (never before the lease
 *    was signed); until then it shows as "upcoming".
 *  - `billingFrom` is the first day the ledger tracks for a lease. Leases
 *    brought in from before the ledger opened (the demo's opening date)
 *    have earlier rent treated as settled outside the system.
 *
 * Each period has a stable key (`periodStart`), which the service uses to
 * refuse a second charge for the same lease and period.
 */

import { addDays, addMonths, ymd, toDay, daysBetweenDays } from '../utils/dates.js';
import { toMinor } from '../utils/money.js';
import { RENT_FREQUENCIES } from '../data/catalog.js';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const ISSUE_LEAD_DAYS = 14;

const monthLabel = (day) => { const d = toDay(day); return `${MONTHS[d.getMonth()]} ${d.getFullYear()}`; };

/** "Rent · Mar 2027", "Rent · Jan–Mar 2027", "Rent · Jan 2027–Dec 2027" */
export function periodLabel(start, end, frequency) {
  if (frequency === 'daily') return `Short stay · ${daysBetweenDays(start, end) + 1} nights`;
  if (frequency === 'academic') return `Academic year · ${monthLabel(start)}–${monthLabel(end)}`;
  const a = toDay(start);
  const b = toDay(end);
  if (a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth()) return `Rent · ${monthLabel(start)}`;
  if (a.getFullYear() === b.getFullYear()) return `Rent · ${MONTHS[a.getMonth()]}–${MONTHS[b.getMonth()]} ${a.getFullYear()}`;
  return `Rent · ${monthLabel(start)}–${monthLabel(end)}`;
}

const lastDayOf = (lease) => lease.terminatedOn || lease.endDate;

/** Nights in a short stay (daily rent): every day from the start to the agreed end date. */
export const stayNights = (lease) => Math.max(1, daysBetweenDays(lease.startDate, lease.endDate) + 1);

/**
 * The lease's term in words. Short stays (daily rent) count nights; other
 * leases count months. style 'term': "12-month term" / "3-night stay";
 * 'short': "12 mo" / "3 nights"; otherwise "12 months" / "3 nights".
 */
export function termLabel(lease, style = 'long') {
  if (lease?.rentFrequency === 'daily' && lease.startDate && lease.endDate) {
    const n = stayNights(lease);
    return style === 'term' ? `${n}-night stay` : `${n} ${n === 1 ? 'night' : 'nights'}`;
  }
  const m = lease?.termMonths || 1;
  return style === 'term' ? `${m}-month term` : style === 'short' ? `${m} mo` : `${m} ${m === 1 ? 'month' : 'months'}`;
}

/**
 * All billing periods of a lease, oldest first.
 * Returns [{ periodStart, periodEnd, dueDate, issueDate, amountMinor, description }].
 * `from` / `to` (YYYY-MM-DD, optional) keep only periods starting within that window.
 */
export function rentPeriods(lease, { currency = 'GHS', from = null, to = null } = {}) {
  if (!lease?.startDate || !lease?.endDate) return [];
  const last = lastDayOf(lease);
  if (last < lease.startDate) return []; // cancelled before it began
  const signed = lease.createdAt ? ymd(lease.createdAt) : lease.startDate;
  const billingFrom = lease.billingFrom && lease.billingFrom > lease.startDate ? lease.billingFrom : lease.startDate;
  const rentMinor = toMinor(lease.rent, currency);
  const out = [];

  const push = (periodStart, periodEnd, dueDate, amountMinor) => {
    if (periodStart < billingFrom && periodEnd < billingFrom) return;
    if (from && periodStart < from) return;
    if (to && periodStart > to) return;
    let issueDate = addDays(dueDate, -ISSUE_LEAD_DAYS);
    if (issueDate < signed) issueDate = signed < dueDate ? signed : dueDate;
    out.push({ periodStart, periodEnd, dueDate, issueDate, amountMinor, description: periodLabel(periodStart, periodEnd, lease.rentFrequency) });
  };

  if (lease.rentFrequency === 'daily') {
    const nights = Math.max(1, daysBetweenDays(lease.startDate, last) + 1);
    push(lease.startDate, last, lease.startDate, rentMinor * nights);
    return out;
  }

  const step = Math.max(1, Math.round(RENT_FREQUENCIES[lease.rentFrequency]?.months || 1));
  const payDay = Math.min(28, Math.max(1, Number(lease.paymentDay) || 1));
  // Leases starting on the 1st keep calendar periods and the payment day;
  // a lease starting mid-month is billed in periods from its own start date
  // (14 Aug–13 Feb, 14 Feb–13 Aug…), each due on the day it starts.
  const calendar = lease.startDate.slice(8) === '01';
  for (let n = 0; n < 600; n += 1) {
    const periodStart = addMonths(lease.startDate, n * step);
    if (periodStart > last) break;
    const naturalEnd = addDays(addMonths(lease.startDate, (n + 1) * step), -1);
    const periodEnd = naturalEnd > last ? last : naturalEnd;
    const dueDate = n === 0 || !calendar ? periodStart : addDays(periodStart, payDay - 1);
    // A final period cut short by the agreed end date (a term that is not a
    // whole number of billing periods) is charged pro rata by days. Early
    // terminations are not prorated here: later periods are cancelled.
    // An academic year is shorter than the yearly step by design: charged in full.
    let amountMinor = rentMinor;
    if (periodEnd < naturalEnd && periodEnd === lease.endDate && lease.rentFrequency !== 'academic') {
      const full = daysBetweenDays(periodStart, naturalEnd) + 1;
      const used = daysBetweenDays(periodStart, periodEnd) + 1;
      amountMinor = Math.round((rentMinor * used) / full);
    }
    push(periodStart, periodEnd, dueDate > periodEnd ? periodStart : dueDate, amountMinor);
  }
  return out;
}

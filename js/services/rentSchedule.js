/**
 * Rent schedules: the billing periods a lease's terms produce.
 *
 * Pure (no database), so the service layer, the demo-data generator and
 * tests all use the same rules:
 *
 *  - Periods run from the 1st of the start month in steps of the rent
 *    frequency (monthly 1, quarterly 3, every 6 months 6, yearly 12
 *    months). The first period starts on the lease start date and is due
 *    that day; later periods are due on the lease's payment day of the
 *    period's first month.
 *  - Rent is charged in full per period (no part-period proration), up to
 *    the lease's last day (its termination date if it ended early).
 *  - A short stay (daily rent) is one charge for all its nights, due on arrival.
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
  const a = toDay(start);
  const b = toDay(end);
  if (a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth()) return `Rent · ${monthLabel(start)}`;
  if (a.getFullYear() === b.getFullYear()) return `Rent · ${MONTHS[a.getMonth()]}–${MONTHS[b.getMonth()]} ${a.getFullYear()}`;
  return `Rent · ${monthLabel(start)}–${monthLabel(end)}`;
}

const lastDayOf = (lease) => lease.terminatedOn || lease.endDate;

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
  const start = toDay(lease.startDate);
  const anchor = ymd(new Date(start.getFullYear(), start.getMonth(), 1));
  const payDay = Math.min(28, Math.max(1, Number(lease.paymentDay) || 1));
  for (let n = 0; n < 600; n += 1) {
    const periodStart = n === 0 ? lease.startDate : addMonths(anchor, n * step);
    if (periodStart > last) break;
    const nextStart = addMonths(anchor, (n + 1) * step);
    const naturalEnd = addDays(nextStart, -1);
    const periodEnd = naturalEnd > last ? last : naturalEnd;
    const dueDate = n === 0 ? lease.startDate : addDays(periodStart, payDay - 1);
    push(periodStart, periodEnd, dueDate, rentMinor);
  }
  return out;
}

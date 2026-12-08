/**
 * Calendar-day helpers. Lease dates are whole days stored as "YYYY-MM-DD"
 * and read as local dates, so no timezone can move them by a day.
 * Pure functions: safe in the browser, the service layer and Node.
 */

const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** "YYYY-MM-DD" (local) for a Date or a date string. */
export function ymd(value = new Date()) {
  const d = toDay(value);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** A Date at local midnight. "YYYY-MM-DD" is read as a local calendar day. */
export function toDay(value) {
  if (typeof value === 'string') {
    const m = value.match(DAY_RE);
    if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  }
  const d = new Date(value);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

export const isDay = (value) => typeof value === 'string' && DAY_RE.test(value) && ymd(value) === value;

export function addDays(value, n) {
  const d = toDay(value);
  d.setDate(d.getDate() + n);
  return ymd(d);
}

/** Add calendar months, clamping to the month's last day (31 Jan + 1 month → 28/29 Feb). */
export function addMonths(value, n) {
  const d = toDay(value);
  const day = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() + n);
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  d.setDate(Math.min(day, last));
  return ymd(d);
}

/** Whole days from `from` to `to` (positive when `to` is later). */
export const daysBetweenDays = (from, to) => Math.round((toDay(to) - toDay(from)) / 86400000);

/** The usual end date for a term: start + months − 1 day (1 Jan, 12 months → 31 Dec). */
export const endOfTerm = (start, months) => addDays(addMonths(start, months), -1);

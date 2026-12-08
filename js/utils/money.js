/**
 * Money arithmetic in integer minor units (pesewas, cents).
 *
 * Every financial record (rent charges, payments, allocations, deposits,
 * expenses, adjustments) stores amounts as whole numbers of minor units,
 * e.g. GH₵3,000.50 → 300050. Sums, splits and comparisons are integer
 * operations, so no floating-point rounding can creep into a balance.
 * Conversion to a decimal happens only at the edge: when showing a figure
 * (fromMinor → money()) or reading a typed amount (parseMoney).
 *
 * With Supabase these columns are `bigint` (amount_minor) plus a
 * `currency` code; Postgres `numeric` would also do.
 */

/** Minor-unit digits per currency. Both supported currencies use 2. */
export const MINOR_DIGITS = { GHS: 2, USD: 2 };
const factorOf = (currency = 'GHS') => 10 ** (MINOR_DIGITS[currency] ?? 2);

/**
 * A decimal amount (number) → integer minor units. Rounds half away from
 * zero at the minor unit, which also absorbs binary representation error
 * (0.1 + 0.2 → 30, not 30.000000000000004).
 */
export function toMinor(major, currency = 'GHS') {
  const n = Number(major);
  if (!Number.isFinite(n)) return 0;
  const f = factorOf(currency);
  return Math.sign(n) * Math.round(Math.abs(n) * f + Number.EPSILON * f);
}

/** Integer minor units → decimal number, for display and CSV only. */
export function fromMinor(minor, currency = 'GHS') {
  return (Number(minor) || 0) / factorOf(currency);
}

/**
 * Parse a typed amount ("3,000", "3000.5", "GH₵ 1 250.75") into minor units
 * without going through floating point. Returns null when it is not a
 * valid non-negative amount with at most two decimals.
 */
export function parseMoney(input, currency = 'GHS') {
  if (typeof input === 'number') return Number.isFinite(input) && input >= 0 ? toMinor(input, currency) : null;
  const digits = MINOR_DIGITS[currency] ?? 2;
  const cleaned = String(input ?? '').replace(/[^\d.]/g, '');
  if (!cleaned || (cleaned.match(/\./g) || []).length > 1) return null;
  const [whole, frac = ''] = cleaned.split('.');
  if (frac.length > digits) return null;
  if (whole.length > 13) return null;
  return Number(whole || '0') * factorOf(currency) + Number(frac.padEnd(digits, '0') || '0');
}

/** Sum a list (or mapped list) of minor-unit integers. */
export function sumMinor(list, pick = (x) => x) {
  let total = 0;
  for (const item of list) total += Number(pick(item)) || 0;
  return total;
}

/** Fixed-point string for CSV and inputs: 300050 → "3000.50". */
export function minorToFixed(minor, currency = 'GHS') {
  const digits = MINOR_DIGITS[currency] ?? 2;
  const n = Math.abs(Math.trunc(Number(minor) || 0));
  const f = factorOf(currency);
  const whole = Math.floor(n / f);
  const frac = String(n % f).padStart(digits, '0');
  return `${minor < 0 ? '-' : ''}${whole}${digits ? `.${frac}` : ''}`;
}

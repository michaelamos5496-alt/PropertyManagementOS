/**
 * Formatting helpers. Locale en-GH.
 *
 * Money is shown in the active organisation's currency: GHS (Ghana cedi) by
 * default, or USD for clients that quote in dollars, as many Accra
 * landlords do. js/app.js calls setCurrency() whenever the organisation
 * changes. Amounts are never converted: each organisation's figures are
 * stored and shown in its own currency.
 */

const LOCALE = 'en-GH';

export const CURRENCIES = {
  GHS: { code: 'GHS', symbol: 'GH₵', name: 'Ghana cedi' },
  USD: { code: 'USD', symbol: 'US$', name: 'US dollar' },
};

let active = CURRENCIES.GHS;
let currencyFmt;
let currencyWholeFmt;

function build() {
  // Intl prints "US$" for USD in en-GH, which keeps it distinct from cedis.
  currencyFmt = new Intl.NumberFormat(LOCALE, { style: 'currency', currency: active.code, minimumFractionDigits: 2, maximumFractionDigits: 2 });
  currencyWholeFmt = new Intl.NumberFormat(LOCALE, { style: 'currency', currency: active.code, maximumFractionDigits: 0 });
}
build();

/** Switch the currency used by money(). Unknown codes fall back to GHS. */
export function setCurrency(code) {
  const next = CURRENCIES[code] || CURRENCIES.GHS;
  if (next === active) return;
  active = next;
  build();
}

/** { code, symbol, name } of the active currency, e.g. for form labels. */
export const currency = () => active;

const compactFmt = new Intl.NumberFormat(LOCALE, {
  notation: 'compact',
  maximumFractionDigits: 1,
});

const numberFmt = new Intl.NumberFormat(LOCALE);

/** GH₵12,450.00 or US$2,500.00 */
export function money(value, { whole = false } = {}) {
  const n = Number(value) || 0;
  return (whole ? currencyWholeFmt : currencyFmt).format(n);
}

/** GH₵1.2M — for axes and tight spaces. */
export function moneyCompact(value) {
  const n = Number(value) || 0;
  if (Math.abs(n) < 10000) return money(n, { whole: true });
  return `${active.symbol}${compactFmt.format(n)}`;
}

export function number(value) {
  return numberFmt.format(Number(value) || 0);
}

export function percent(value, digits = 1) {
  const n = Number.isFinite(value) ? value : 0;
  return `${(n * 100).toFixed(digits).replace(/\.0+$/, '')}%`;
}

const dateFmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const dateShortFmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
const monthFmt = new Intl.DateTimeFormat('en-GB', { month: 'short' });
const monthYearFmt = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric' });
const timeFmt = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' });

/** "YYYY-MM-DD" is a calendar day (read as local midnight); anything else is a timestamp. */
const toDate = (value) => {
  if (value instanceof Date) return value;
  const m = typeof value === "string" && value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date(value);
};

/** 8 Dec 2026 */
export const date = (value) => dateFmt.format(toDate(value));
/** 8 Dec */
export const dateShort = (value) => dateShortFmt.format(toDate(value));
/** Dec */
export const monthShort = (value) => monthFmt.format(toDate(value));
/** December 2026 */
export const monthYear = (value) => monthYearFmt.format(toDate(value));
/** 09:41 */
export const time = (value) => timeFmt.format(toDate(value));

const DAY = 86400000;

export function startOfDay(value = new Date()) {
  const d = new Date(toDate(value));
  d.setHours(0, 0, 0, 0);
  return d;
}

export function daysBetween(from, to) {
  return Math.round((startOfDay(to) - startOfDay(from)) / DAY);
}

/** "in 12 days", "3 days ago", "today" */
export function relativeDays(value, now = new Date()) {
  const diff = daysBetween(now, value);
  if (diff === 0) return 'today';
  if (diff === 1) return 'tomorrow';
  if (diff === -1) return 'yesterday';
  return diff > 0 ? `in ${diff} days` : `${Math.abs(diff)} days ago`;
}

/** "Just now", "12 min ago", "3 h ago", "2 days ago", then a date. */
export function timeAgo(value, now = new Date()) {
  const ms = now - toDate(value);
  const min = Math.round(ms / 60000);
  if (min < 1) return 'Just now';
  if (min < 60) return `${min} min ago`;
  const hours = Math.round(min / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  if (days < 7) return `${days} day${days === 1 ? '' : 's'} ago`;
  return dateShort(value);
}

export function pluralize(count, singular, plural = `${singular}s`) {
  return `${number(count)} ${count === 1 ? singular : plural}`;
}

export function initials(name = '') {
  return name
    .replace(/\b(Ltd|Limited|LLC|Inc)\b\.?/gi, '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join('');
}

/** ISO date string (YYYY-MM-DD) in local time. */
export function isoDate(value = new Date()) {
  const d = toDate(value);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * Reporting periods: the date filters shared by the financial dashboard,
 * the finance lists and the reports. Calendar days ("YYYY-MM-DD"),
 * inclusive at both ends. Weeks start on Monday.
 */

import { ymd, toDay, addDays, addMonths } from './dates.js';

export const PERIOD_PRESETS = [
  { id: 'today', label: 'Today' },
  { id: 'week', label: 'This week' },
  { id: 'month', label: 'This month' },
  { id: 'last-month', label: 'Last month' },
  { id: 'quarter', label: 'This quarter' },
  { id: 'year', label: 'This year' },
  { id: 'custom', label: 'Custom' },
];

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** { from, to, preset, label } for a preset id (custom uses from/to). */
export function resolvePeriod(preset = 'month', { from, to } = {}, now = new Date()) {
  const today = toDay(now);
  const y = today.getFullYear();
  const m = today.getMonth();
  let range;
  switch (preset) {
    case 'today': range = [ymd(today), ymd(today)]; break;
    case 'week': {
      const monday = addDays(today, -((today.getDay() + 6) % 7));
      range = [monday, addDays(monday, 6)];
      break;
    }
    case 'last-month': range = [ymd(new Date(y, m - 1, 1)), ymd(new Date(y, m, 0))]; break;
    case 'quarter': {
      const q = Math.floor(m / 3) * 3;
      range = [ymd(new Date(y, q, 1)), ymd(new Date(y, q + 3, 0))];
      break;
    }
    case 'year': range = [`${y}-01-01`, `${y}-12-31`]; break;
    case 'custom':
      if (DAY_RE.test(from || '') && DAY_RE.test(to || '') && from <= to) { range = [from, to]; break; }
      range = [ymd(new Date(y, m, 1)), ymd(new Date(y, m + 1, 0))];
      preset = 'month';
      break;
    case 'month':
    default:
      range = [ymd(new Date(y, m, 1)), ymd(new Date(y, m + 1, 0))];
      preset = 'month';
  }
  const label = PERIOD_PRESETS.find((p) => p.id === preset)?.label || 'This month';
  return { preset, from: range[0], to: range[1], label };
}

export const inPeriod = (day, { from, to }) => Boolean(day) && day.slice(0, 10) >= from && day.slice(0, 10) <= to;

/**
 * Chart buckets across a period: daily up to 31 days, weekly up to ~4
 * months, monthly beyond. Returns [{ from, to, label }].
 */
export function periodBuckets({ from, to }) {
  const days = Math.round((toDay(to) - toDay(from)) / 86400000) + 1;
  const out = [];
  const fmtDay = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
  const fmtMonth = new Intl.DateTimeFormat('en-GB', { month: 'short', year: '2-digit' });
  if (days <= 31) {
    for (let d = from; d <= to; d = addDays(d, 1)) out.push({ from: d, to: d, label: fmtDay.format(toDay(d)) });
  } else if (days <= 124) {
    for (let d = from; d <= to; d = addDays(d, 7)) {
      const end = addDays(d, 6) > to ? to : addDays(d, 6);
      out.push({ from: d, to: end, label: fmtDay.format(toDay(d)) });
    }
  } else {
    const start = toDay(from);
    for (let d = ymd(new Date(start.getFullYear(), start.getMonth(), 1)); d <= to; d = addMonths(d, 1)) {
      const end = addDays(addMonths(d, 1), -1);
      out.push({ from: d < from ? from : d, to: end > to ? to : end, label: fmtMonth.format(toDay(d)) });
    }
  }
  return out;
}

/** "1 Dec 2026 – 31 Dec 2026" */
export function periodText({ from, to }) {
  const f = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  return from === to ? f.format(toDay(from)) : `${f.format(toDay(from))} – ${f.format(toDay(to))}`;
}

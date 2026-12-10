/**
 * Application configuration.
 *
 * SECURITY: Never put a Supabase service-role key (or any secret) in frontend
 * code. Only the public anon key belongs in the browser, and every table must
 * be protected by Row Level Security. See database/README.md.
 */

import { environment } from './services/environment.js';

export const config = Object.freeze({
  appName: 'FIE',
  /** Former product name; kept for storage keys and imported records. */
  formerName: 'EstateOS',
  version: '0.5.0',
  phase: 'Pilot preparation',

  /**
   * 'demo'  → demonstration data (js/data), kept in this browser's
   *           localStorage so changes survive a refresh. No accounts.
   * 'cloud' → Supabase: real accounts and company workspaces (pilot).
   * Chosen per deployment by /env.js — see js/services/environment.js.
   */
  dataSource: environment.dataSource,
  environment: environment.name,

  locale: 'en-GH',
  currency: 'GHS',

  /**
   * Days after the due date before an unpaid charge counts as overdue.
   * 0: overdue from the day after it falls due, so "days overdue" in the
   * arrears groupings (1–7, 8–30…) counts from the due date. No penalty
   * or late fee is ever added automatically.
   */
  rentGraceDays: 0,

  /** Leases ending within this many days are flagged as "expiring". */
  leaseExpiryWindowDays: 60,
});

/**
 * Application configuration.
 *
 * SECURITY: Never put a Supabase service-role key (or any secret) in frontend
 * code. Only the public anon key belongs in the browser, and every table must
 * be protected by Row Level Security. See database/README.md.
 */

export const config = Object.freeze({
  appName: 'FIE',
  /** Former product name; kept for storage keys and imported records. */
  formerName: 'EstateOS',
  version: '0.4.0',
  phase: 'Phase 4 — Payments & financial management',

  /**
   * 'demo'     → demonstration data (js/data), kept in this browser's
   *              localStorage so changes survive a refresh. Local only:
   *              nothing is sent to a server.
   * 'supabase' → planned for a later phase; not implemented yet.
   */
  dataSource: 'demo',

  supabase: Object.freeze({
    url: '',     // e.g. https://<project>.supabase.co
    anonKey: '', // public anon key only — protected by RLS
  }),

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

/**
 * Application configuration.
 *
 * SECURITY: Never put a Supabase service-role key (or any secret) in frontend
 * code. Only the public anon key belongs in the browser, and every table must
 * be protected by Row Level Security. See database/README.md.
 */

export const config = Object.freeze({
  appName: 'EstateOS',
  version: '0.2.0',
  phase: 'Phase 2 — Property portfolio & structure',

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

  /** Days after the due date before unpaid rent is treated as overdue. */
  rentGraceDays: 5,

  /** Leases ending within this many days are flagged as "expiring". */
  leaseExpiryWindowDays: 60,
});

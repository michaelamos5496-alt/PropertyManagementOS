# FIE — Database (Supabase)

**Status: planned.** No database is connected. All data in the app is
fictional demonstration data generated in the browser (`js/data/`), kept in
the browser's localStorage by `js/services/demoDatabase.js`, and served
through `js/services/repository.js` (which re-exports
`js/services/portfolioService.js` and `js/services/tenancyService.js`). localStorage is a convenience for the demo,
not secure or shared storage.

`schema.sql` is a **draft** of the intended Supabase schema. It has not been
applied anywhere and will be reviewed before the Supabase phase begins.

## Data model

```
organisations ─┬─ organisation_members (user ↔ organisation, role)
               └─ properties ─ buildings ─ floors ─ units
                      └─ unit_variants ──── (variant_id) ┘
                                                     │
                         tenants ── leases ──────────┘
                                      │
                rent_charges ── payment_allocations ── payments ── (receipt)
                     └ charge_adjustments          security_deposits ── deposit_transactions
               expenses, arrears_follow_ups, audit_log, reference_sequences
               properties ─ maintenance_requests, documents, activity_log
```

- **Every business table carries `organisation_id`.** That is the multi-tenant
  boundary, and every Row Level Security policy keys off it.
- **Rent is a ledger** (Phase 4, see below): charges are what is owed,
  payments are money received, and allocations connect the two.
- **`units.status`** is one of `occupied`, `vacant`, `maintenance` or
  `reserved`. Occupancy figures are always derived from it, never stored as
  totals. Only a lease sets `occupied`: a unit is occupied exactly when a
  current lease covers today. In the demo, `syncTenancies()` re-derives this
  when the app loads and after every lease change. In Supabase, it should be
  a view or a nightly scheduled function, not something the browser writes.
- **Placement.** A unit sits on a floor (`building_id` + `floor_id`) or
  directly under the property (both null), for properties without buildings.
- **Archiving, not deleting.** `archived_at` hides a record; `archived_with`
  marks children archived together with a building or floor so restoring the
  parent restores them. Uniqueness (unit labels, floor levels, building codes)
  applies to live records only (partial unique indexes).
- **Rent frequency.** `units.rent` is per `rent_frequency` period (`daily`
  for short stays, `monthly`, `quarterly`, `biannual` or `annual`); reports
  normalise to a monthly figure.
- **Variants.** `unit_variants` are the unit types a property offers: a
  specification (type, beds, baths in halves, size, furnishing, amenities,
  photos) and an asking price, or a published range (`rent`–`rent_max`).
  A null `rent` means the price is on request. Units created from a variant copy its details
  and keep `variant_id`; a unit can still be edited on its own. Archiving
  a variant does not change its units.
- **Tenants and leases.** A tenant is a profile (contact, ID, work,
  emergency contact). Where they live comes from their leases. A lease
  joins one tenant to one unit for a date range. **Lease status is never
  stored.** It is derived from the dates: upcoming, active, expiring (within
  60 days), notice (ending early, last day still ahead), expired, renewed,
  terminated, or cancelled (ended before it started). Renewal creates a new
  lease starting the day after the old one ends, linked both ways
  (`renewed_from_id` / `renewed_to_id`).
- **No overlapping leases.** The demo checks this in
  `tenancyService.checkUnitAvailability`. `schema.sql` enforces it in the
  database with an exclusion constraint (`btree_gist`) on
  `(unit_id, occupied daterange)`, so a race between two managers cannot
  double-let a unit.
- **Nothing financial is deleted.** Tenants are archived. Payments are
  reversed, charges cancelled, expenses voided and deposit entries reversed,
  each with a reason. Deleting a whole property, lease or tenant (typed
  confirmation in the demo) is the only path that removes ledger rows and it
  is audited; in Supabase it should be an owner-only RPC, or disabled.
- **Currency.** Amounts are stored as **integer minor units** (`amount_minor`,
  pesewas or cents) in the organisation's `currency`
  (GHS by default; the first client, G29, uses USD). The UI formats amounts with
  the currency of whichever organisation is open.

## Phase 4 ledger

- **Charges** (`rent_charges`): one per lease and period, enforced by a
  partial unique index on `(lease_id, period_start)` for rent. Periods are
  anchored to the lease start; a lease starting on the 1st falls due on its
  payment day, otherwise on the period start. A final period cut short by the
  end date is prorated by days. Charges are issued 14 days before they fall
  due. `leases.billing_from` excludes earlier periods. Status (upcoming,
  unpaid, partial, paid, overdue, cancelled) is **derived**, never stored;
  grace is 0 days. Changes go through `charge_adjustments` with a reason.
- **Payments** settle charges through **`payment_allocations`**. A payment
  can cover several charges, part of one, or be held as tenant credit; credit
  exists only when the manager explicitly accepts it. Balances are summed from
  live allocations, never stored. `reference` and `receipt_number` are unique
  per organisation; bank, MoMo, cheque and card payments need a transaction
  reference, unique among live payments.
- **Reversal, not deletion.** Reversing a payment sets `reversed_at/by/reason`,
  releases its allocations (`released_at`) and voids its receipt.
- **Security deposits** (`security_deposits`, `deposit_transactions`:
  receipt, deduction, refund, forfeiture) are a liability, never income.
- **Expenses** are voided with a reason, never deleted, and excluded from
  totals once void.
- **`audit_log`** is append-only: actor, action, entity, before/after JSON.
- **`payment_verification`** has a single value, `manual`. Online collection
  is not part of Phase 4.

### Writing to the ledger in Supabase

Finance tables have RLS with a **select-only** policy for organisation
members. There are no insert, update or delete policies: every write goes
through a `SECURITY DEFINER` RPC (`record_payment`, `reverse_payment`,
`generate_lease_charges`, `adjust_charge`, `cancel_charge`,
`record_deposit_transaction`, `create_expense`, `void_expense`, …; listed in
`schema.sql`) that checks the caller's role, validates amounts and balances,
allocates numbers from `reference_sequences` and writes the audit row in the
same transaction. The browser's own checks are for convenience only.

### Online payments (future)

If Paystack, Hubtel or Mobile Money collection is added later:

- the browser never marks a payment as received. A success message or
  redirect from the payment page is **not** proof of payment;
- a server-side webhook (Supabase Edge Function) verifies the provider's
  signature and re-queries the transaction before recording it, with
  `verification` set to the provider;
- no receipt is issued until that verification succeeds;
- provider secret keys and the Supabase `service_role` key live only in
  server-side environment variables.

## Moving from demo data to Supabase

1. Create a Supabase project, then review and apply `schema.sql`.
2. Add the Supabase JS client as an ES module, for example from
   `https://esm.sh/@supabase/supabase-js@2`, or vendored into `js/vendor/`.
3. Add `js/services/supabaseRepository.js`. It must export the **same function
   names and return shapes** as `repository.js`.
4. Switch on `config.dataSource` to choose the adapter. Pages and components do
   not change.
5. Replace the demo session (`getSession`) with Supabase Auth.

## Security rules

- Privileged financial operations run only in server-side RPCs or Edge
  Functions, never by direct table writes from the browser.
- Only the **public anon key** may ever appear in frontend code. Never commit
  or ship a `service_role` key.
- Keep RLS enabled on every table. Test policies with a non-member account.
- Store documents in a **private** Storage bucket and serve them with
  short-lived signed URLs.
- Treat Ghana Card numbers and tenant contact details as personal data, and
  restrict them to the roles that need them.
- The UI already escapes all interpolated values (`html` tag in
  `js/utils/dom.js`), and CSV exports neutralise spreadsheet formulas.

# EstateOS — Database (Supabase)

**Status: planned.** No database is connected. All data in the app is
fictional demonstration data generated in the browser (`js/data/`), kept in
the browser's localStorage by `js/services/demoDatabase.js`, and served
through `js/services/repository.js` (which re-exports
`js/services/portfolioService.js`). localStorage is a convenience for the demo,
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
                                rent_charges ── payments
               properties ─ maintenance_requests, documents, activity_log
```

- **Every business table carries `organisation_id`.** That is the multi-tenant
  boundary, and every Row Level Security policy keys off it.
- **Rent is modelled as charges and payments.** A monthly `rent_charge` is the
  amount owed; `payments` settle charges, possibly in part. "Outstanding" means
  unpaid balances on charges that have fallen due. "Overdue" means balances
  past the grace period (5 days, `js/config.js`).
- **`units.status`** is one of `occupied`, `vacant`, `maintenance` or
  `reserved`. Occupancy figures are always derived from it, never stored as
  totals. Only a lease sets `occupied`.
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
- **Currency.** Amounts are stored in the organisation's `currency`
  (GHS by default; the first client, G29, uses USD). The UI formats amounts with
  the currency of whichever organisation is open.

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

- Only the **public anon key** may ever appear in frontend code. Never commit
  or ship a `service_role` key.
- Keep RLS enabled on every table. Test policies with a non-member account.
- Store documents in a **private** Storage bucket and serve them with
  short-lived signed URLs.
- Treat Ghana Card numbers and tenant contact details as personal data, and
  restrict them to the roles that need them.
- The UI already escapes all interpolated values (`html` tag in
  `js/utils/dom.js`), and CSV exports neutralise spreadsheet formulas.

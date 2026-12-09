# FIE Intelligence — readiness

This document describes how FIE has been prepared for a future assistant,
**FIE Intelligence**. No AI has been added. There is no model connection, no
chatbot, no assistant screen and no AI-generated output. The work makes sure
that, when an assistant is added, it can only do what the signed-in person
could do, every change it makes is confirmed by a person and audited, and it
follows the same business rules as the app.

Status labels used throughout:

- **Implemented**: in the code and covered by an automated check (listed in §11).
- **Proposed**: designed and written down, not built yet.
- **Not verified**: written, but not run against a real system (applies to the
  Supabase SQL, because no database was available).

---

## 1. Architecture

**Implemented (demo build)**

```
 Pages / components (js/pages, js/components)
          │  import * as repo
          ▼
 repository.js ── the only data API the screens use
   │  permission checks (access.js) on every read by id and every change
   │  audit trail (audit.js) for every change
   ▼
 Services: portfolioService · tenancyService · financeService ·
           deletionService · teamService · briefingService
   │  business rules: ledger.js · rentSchedule.js · metrics.js · relations.js
   ▼
 demoDatabase.js ── local demonstration data (localStorage)

 operations.js ── operation catalogue for FIE Intelligence
   (sits on top of repository.js; not used by any screen yet)
```

- Plain HTML, CSS and JavaScript modules. No framework. Hosted on Vercel.
- The app runs on local demonstration data. Supabase is planned
  (`js/config.js` → `dataSource`), with the schema in `database/schema.sql`.
- Screens never touch the data store directly. They call `repository.js`.
  An assistant must call `operations.js`, which itself calls
  `repository.js`. Nothing about AI reads tables directly.

**Proposed (with Supabase)**: see §10.

---

## 2. Data models

Source of truth for fields: `database/schema.sql` (planned database) and the
generators in `js/data/` (demo data). Money is stored in **minor units**
(pesewas/cents) as integers. Dates are `YYYY-MM-DD`.

| Area | Records | Key relations |
|---|---|---|
| Companies and users | `organisations`, `organisation_members` (role, scope, status), `member_properties` (clearance) | every record carries `organisation_id` |
| Properties | `properties` → `buildings` → `floors` → `units`; `unit_variants` (unit types); `documents` | unit belongs to one property |
| Tenants | `tenants` (individual or company) | visible through their leases |
| Leases | `leases` (start, end, term, rent, frequency, deposit, payment day, termination, renewal links) | tenant + unit |
| Charges | `rent_charges` (scheduled rent and other charges), `charge_adjustments` | lease, tenant, unit, property |
| Payments | `payments` (confirmed or reversed, receipt number), `payment_allocations` (which charges a payment settled) | tenant, lease |
| Deposits | `security_deposits`, `deposit_transactions` (receipt, deduction, refund, forfeiture) | lease |
| Expenses | `expenses` (category, amount, date, property/unit, method, void) | optional property/unit |
| Maintenance | `maintenance_requests` (category, priority, status, blocks occupancy) | property, optional unit |
| Follow-ups | `arrears_follow_ups` | tenant, charge |
| Audit | `audit_log` | see §6 |
| Activity | `activity_log` (the readable feed on screens) | |

---

## 3. Service functions

All exported from `js/services/repository.js`. Each returns plain data or
throws one of two error types:

- `ValidationError(message, field)`: input broke a rule; `field` names the input.
- `PermissionError(message)`: the person's role or property clearance doesn't allow it.

| Area | Reads | Changes |
|---|---|---|
| Companies and users | `getSession`, `listTeam`, `getMember` | `createMember`, `updateMember`, `setMemberStatus`, `assignProperties` |
| Properties and hierarchy | `listProperties`, `getProperty`, `listUnits`, `getUnit`, `getPortfolioSummary`, `search` | `create/update/archive/restore` for property, building, floor, unit, unit type; `createUnitsFromVariant`; documents |
| Tenants | `listTenants`, `getTenant` | `createTenant`, `updateTenant`, `archiveTenant`, `restoreTenant` |
| Leases | `listLeases`, `getLease` | `createLease`, `renewLease`, `terminateLease`, `reinstateLease`, `extendLease`, `rescheduleLease`, `updateLease` |
| Charges | `listCharges`, `getCharge`, `getArrears` | `generateChargesForPeriod`, `createCharge`, `updateCharge`, `adjustCharge`, `cancelCharge` |
| Payments and allocations | `listPayments`, `getPayment`, `getReceipt`, `getTenantFinance`, `getLeaseFinance` | `recordPayment`, `reversePayment`, `applyCredit` |
| Deposits | `listDeposits`, `getDeposit` | `recordDepositTransaction`, `reverseDepositTransaction`, `settleDepositOnExit` |
| Expenses | `listExpenses`, `getExpense` | `createExpense`, `updateExpense`, `voidExpense` |
| Maintenance | `listMaintenance`, `getMaintenance` | `createMaintenanceRequest`, `updateMaintenance` |
| Finance summary | `getFinanceOverview`, `getBriefing` | |

**Implemented in this phase:**

- **Check-only functions** that apply exactly the rules the create functions
  apply, but save nothing: `checkTenantInput`, `checkLeaseInput`,
  `checkExpenseInput`, `checkMaintenanceInput`. `createLease` and
  `createMaintenanceRequest` now use the same checks internally, so the two
  can't drift apart.
- **`suggestAllocation(openCharges, amountMinor)`** in `ledger.js`: the
  oldest-first allocation rule, previously only inside the payment form.
  The form now calls it.

---

## 4. Authentication and permission model

**Implemented (demo):** `js/services/access.js`, role table in `js/data/team.js`.

- **Roles:** owner, manager, accounts, administration, facilities lead,
  facility officer.
- **Modules:** overview, properties, tenants, leases, maintenance, finance,
  reports, team.
- **Levels:** none < view < manage.

| Role | Properties | Tenants | Leases | Maintenance | Finance | Reports | Team |
|---|---|---|---|---|---|---|---|
| Owner, manager | manage | manage | manage | manage | manage | view | manage |
| Accounts | view | view | view | view | manage | view | — |
| Administration | view | manage | manage | manage | view | — | — |
| Facilities lead / officer | view | view | — | manage | — | — | — |

- **Clearance:** a member sees either all properties, or only assigned ones
  (facility officers). Lists are filtered to those properties. A record at
  another property can't be opened.
- **Enforced in the service layer, not only by hiding buttons:**
  - every change goes through `assertCan(module, args)`, which checks the
    role and the property of any id given;
  - **new in this phase:** every read of a single record by id
    (`getProperty`, `getUnit`, `getTenant`, `getLease`, `getCharge`,
    `getPayment`, `getReceipt`, `getDeposit`, `getExpense`,
    `getMaintenance`) and every finance read (`getArrears`,
    `getFinanceOverview`, `getTenantFinance`, `getLeaseFinance`,
    `listCharges`, `listPayments`, `listDeposits`, `listExpenses`) checks the
    role and clearance, and throws `PermissionError`.
- **Demo sign-in only.** The browser holds the signed-in email. Anyone with
  access to the browser can change it. This is acceptable for a
  demonstration. It is **not security**. Real security needs Supabase Auth
  plus Row Level Security (§5, §10).

---

## 5. Company isolation

**Implemented (demo):**

- every record carries `organisationId`, and services check it on writes.
  For example, a maintenance request's property must belong to the
  organisation, and a lease's tenant and unit must belong to it;
- operations (`operations.js`) take the organisation **only** from the
  signed-in member. An `organisationId` in the input is rejected as an
  unknown field.

**Written, Not verified (Supabase):** the changes to `database/schema.sql`
in this phase.

| Gap found | Fix written |
|---|---|
| `member_can()` compared a column with itself, so every module check passed (a SQL function parameter named like a column is shadowed by it) | Parameters renamed to `p_org`, `p_module`, `p_level` |
| `is_org_member()` didn't check status, so a suspended member could still read | Requires `status = 'active'` |
| Finance tables, leases, tenants, maintenance and the audit log were readable by every member | Restrictive per-module read policies (`member_can(org, module, 'view')`); ledger tables need finance view; the audit log needs team or finance manage |
| Writes allowed owner/manager only, so administration couldn't manage tenants/leases and facilities couldn't log maintenance once on Supabase; no clearance check on writes | Per-module insert/update/delete policies (`member_can(org, module, 'manage')`), plus restrictive clearance policies on writes (including floors via their building) |
| `audit_log` couldn't record role or channel | Columns `actor_name`, `actor_role`, `channel` (`app` / `system` / `assistant`) |

These policies have **not** been run against a database: no Postgres was
available, and installing a SQL parser was not permitted in this session.
The file passed only a basic check (balanced brackets and quoting). Run it
against a Supabase project and test with one account per role before relying
on it.

---

## 6. Audit trail

**Implemented:** `js/services/audit.js` is the one place that writes audit
entries. Each entry records:

- `organisationId`;
- `actorId`, `actor` (name) and `actorRole`. `actorId` is null only for
  automatic upkeep;
- `channel`:
  - `app`: a person in FIE;
  - `system`: automatic upkeep, such as tenancy status sync at start-up;
  - `assistant`: a change made through FIE Intelligence, after the person
    named in `actorId` confirmed it. This is how the assistant is
    identifiable;
- `action`, `entity`, `entityId`, `reference`, `at` (timestamp);
- `summary`, `reason`, `changes`.

**Never stored:**

- passwords, tokens, keys;
- identity-document numbers, bank or card numbers.

`redact()` masks any field with such a name as `[withheld]`. Edits record only
the **names** of the fields changed, never their values.

**Covered actions:**

| Area | Actions |
|---|---|
| Portfolio (new) | `property` / `building` / `floor` / `unit` / `variant` `.created` `.updated` `.archived` `.restored`; `document.added` / `.removed` |
| Tenants (new) | `tenant.created` / `.updated` / `.archived` / `.restored` |
| Leases | `lease.signed`, `.renewed`, `.reinstated`, `.extended`, `.rescheduled`; new: `lease.terminated`, `lease.updated` |
| Charges | `charges.generated`, `charge.created`, `.adjusted`, `.cancelled`, `charges.cancelled`, `charges.restored` |
| Payments | `payment.recorded`, `payment.reversed`, `credit.applied` |
| Deposits | `deposit.receipt`, `.deduction`, `.refund`, `.forfeiture`, `.reversed`, `.carried`, `.expected_changed` |
| Expenses | `expense.recorded`, `.edited`, `.voided` |
| Maintenance (new) | `maintenance.created`, `.updated` |
| Team (new) | `member.created`, `.updated`, `.status_changed`, `.access_changed` |
| Deletions | `<kind>.deleted` |
| Follow-ups | `arrears.follow_up` |

Limit: the demo keeps the latest 4,000 entries in the browser. In Supabase,
`audit_log` is append-only (no update or delete policy).

---

## 7. AI-readable operations

**Implemented:** `js/services/operations.js`, `runOperation(name, input)`.
Each checks the role and clearance and returns only listed fields.
Identity-document numbers are never returned. Rent figures are included only
for roles that can view finance.

| Operation | Module | What it returns |
|---|---|---|
| `portfolio.summary` | overview | properties, units, occupancy, active leases, open maintenance (+ rent roll, outstanding, overdue, billed and collected if finance) |
| `properties.search` | properties | matching properties |
| `property.details` | properties | one property, structure counts, occupancy, open maintenance |
| `property.occupancy` | properties | rooms and units with status and tenant, totals |
| `tenants.search` | tenants | tenants with current unit (+ balance and overdue if finance) |
| `lease.details` | leases | one lease by id, or a tenant's current lease |
| `rent.outstanding` | finance | overdue charges by tenant, total |
| `payments.history` | finance | payments, filterable by tenant, property and dates |
| `finance.summary` | finance | the same key figures as the Finance page, for a period |
| `maintenance.list` | maintenance | requests by property and status |

Results always have the shape `{ ok: true, data }` or
`{ ok: false, error: { code, message, field? } }`. The error codes are:

- `unknown_operation`
- `human_only`
- `forbidden`
- `invalid_input`
- `not_found`
- `confirmation_required`
- `failed`

---

## 8. AI action operations

**Implemented:** two steps.

1. **Prepare** checks a draft against the real rules and saves nothing:

   | Prepare | Saved by |
   |---|---|
   | `tenant.prepare` | `tenant.create` |
   | `lease.prepare` | `lease.create` (signing creates the rent schedule and deposit record) |
   | `expense.prepare` | `expense.create` |
   | `maintenance.prepare` | `maintenance.create` |
   | `rentReminder.prepare` | none: returns message text. **FIE sends nothing**; there is no messaging connection |
   | `report.prepare` (portfolio, arrears, collections, maintenance) | none: returns figures only |

2. **Write** saves the change. It is refused with `confirmation_required`
   unless called with `{ confirmed: true }`, which means a person reviewed
   the prepared draft and approved it. Writes run under the `assistant`
   channel and go through the same repository functions as the app, so:
   - the same permission and clearance checks apply;
   - the same business rules apply (duplicates, lease date conflicts,
     amounts, categories);
   - every write is audited.

Not built (out of scope): any screen that shows drafts or asks for
confirmation, and any model calling these operations.

---

## 9. Operations that always need a person

**Implemented as refusals:** these are not in the catalogue, and asking for
them returns `human_only`. A person does them in the app.

| Change | Why |
|---|---|
| Record a payment | A person must check the money arrived. FIE never treats a browser message as proof of payment. |
| Reverse a payment | Changes receipts and balances |
| Adjust or cancel a charge | Financial decision |
| Deposit refund or deduction | Pays money out / needs judgement and evidence |
| End or renew a lease | Affects a person's home or business; terms are agreed with the tenant |
| Archive or delete records | Hides or removes records |
| Change team access | An owner's decision |
| Reset demo data | Discards everyone's changes |

Lease signing and expense recording are offered, but only as
prepare-then-confirm, and are marked `sensitive`.

---

## 10. Recommended future architecture (Proposed)

```
 Browser (FIE pages + a future assistant panel)
    │  Supabase Auth session (user JWT), never a service-role key
    ▼
 Vercel serverless function  /api/intelligence
    │  1. verify the user's JWT with Supabase
    │  2. call the model provider with the operation catalogue as tools
    │     (provider key kept in Vercel environment variables, server only)
    │  3. run each tool call through operations, as that user
    ▼
 Supabase
    • queries made with the USER's token, so Row Level Security applies
    • writes through SECURITY DEFINER RPCs (sign_lease, create_expense…)
      that re-check member_can + can_access_property and insert the
      audit_log row (channel = 'assistant') in the same transaction
```

Principles:

1. The model never receives database credentials and never writes SQL. It
   can only ask for named operations.
2. Every operation runs as the signed-in person, with their token, so the
   database enforces isolation and permissions even if application code has
   a bug.
3. Prepare runs freely; write needs an explicit confirmation from the
   person, checked server-side. A one-time confirmation token bound to the
   prepared draft is better than a boolean.
4. Human-only changes stay out of the tool list entirely.
5. Log every assistant request and tool call (without personal ID data)
   for review. Add rate limits per user.
6. Port `operations.js` to the server function rather than rewriting it: it
   is plain JavaScript with no browser dependencies beyond the repository.

---

## 11. Limitations, verification and security improvements

### What was verified, and how

Automated checks (Node, run against the demo services):

| Check | Result |
|---|---|
| Finance rules (charges, payments, allocations, reversals, deposits, expenses) | 26 passed |
| Lease status transitions | 15 passed |
| Search and readiness | 15 passed |
| Access control (roles, clearance, team changes) | 36 passed |
| Audit trail and read guards (new) | 25 passed |
| Operation catalogue (new): reads, drafts, confirmation, refusals, isolation, redaction, allocation rule | 56 passed |
| Data integrity (charges ↔ payments ↔ allocations ↔ deposits) | 0 problems |
| Same figures on every page; same data on every device | passed |

In a real browser (headless Chrome, every page, every role: owner, manager,
accounts, administration, facilities lead, facility officer):

- no JavaScript errors;
- pages a role may not see show "You don't have access to this";
- the operation catalogue loads and runs in the page.

### Limitations

- **Demo security is not real security.** Everything runs in the browser
  on local data. A determined user can change it with developer tools.
  The service checks make the rules consistent and testable; Supabase RLS is
  what will make them binding.
- **Supabase policies are not verified.** See §5.
- **List reads return full records to the page.** For example, tenant lists
  include ID numbers and balances for every role; the pages simply don't
  display them. `operations.js` returns listed fields only. For Supabase,
  use column-limited views (or RPCs) for tenant identity and finance fields.
- Audit entries are kept in the browser (latest 4,000) until Supabase is
  connected.
- `confirmed: true` is a flag, not a proof that a person approved. Replace it
  with a server-issued confirmation token (§10).
- The rent reminder is text only. Nothing is sent.

### Recommended next security steps

1. Create a Supabase project. Run `database/schema.sql`. Test each policy
   with one account per role, including a suspended one and one at another
   company.
2. Implement the finance and lease RPCs listed in the schema, each writing
   its own `audit_log` row.
3. Add column-limited views for tenants (no ID number unless needed) and for
   finance figures.
4. Move `operations.js` to a Vercel function and add confirmation tokens,
   request logging and rate limits before connecting any model.
5. Keep the service-role key out of the browser and out of the repository.
   Use it only in server functions that need it, such as inviting members.

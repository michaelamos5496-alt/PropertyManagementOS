# FIE

FIE (formerly EstateOS) is an internal operations platform for companies that manage multiple
properties, from standalone houses to apartment complexes, commercial
buildings and properties let room by room.

```
Company → Properties → Buildings → Floors → Rooms/Units → Tenants, leases, rent, maintenance
```

**Current release: Phase 4, Payments & Financial Management**
(built on Phase 3, Tenants & Leases; Phase 2, Property Portfolio; and Phase 1, Foundation & Design System).

**First client: G29 Property Consults Limited** ([g29.vercel.app](https://g29.vercel.app)).
EstateOS opens on G29, in **US dollars**, with every listing on its website
(16 to rent and The Rye, for sale). Each property's description, amenities,
details, status, availability, price and photo gallery are **imported from
the website's listing data** and shown in a *Website listing* card; the unit
types and prices become variants. When the website's listings change, run:

```
node scripts/import-g29.mjs "/path/to/G29 website repo"
```

then bump `SCHEMA_VERSION` in `js/services/demoDatabase.js` so browsers
reload the data. (The import is one-way: EstateOS does not update the
website.) Units, occupancy, tenants, leases, payments and maintenance for G29
are **demonstration data**. G29 is the only organisation (the earlier sample
organisations, Meridian and Coastline, were removed). No backend is
connected yet: what you add or change is saved in **this browser's local
storage** so it survives a refresh, but it stays on this device and is not
backed up, shared or secured. Settings → *Reset demonstration data* starts over.

---

## Pilot (cloud) mode

Version 0.5.0 adds a **cloud mode** for a controlled pilot with independent
property managers:

- Supabase sign-in;
- one private workspace per company, isolated by Row Level Security;
- onboarding and a separate GHS demo company (*Sankofa Homes (Demo)*);
- *Send feedback*;
- a pilot administration page;
- restore points and off-site backups.

The app runs in demo mode (as above) unless `FIE_DATA_SOURCE=cloud` is set.

- [docs/FIE-PILOT-OPERATIONS.md](docs/FIE-PILOT-OPERATIONS.md): environments, Supabase and Vercel setup, accounts, monitoring, backups, deploying.
- [docs/FIE-PILOT-TEST-PLAN.md](docs/FIE-PILOT-TEST-PLAN.md): scenarios and recorded results.
- [docs/FIE-PILOT-ONBOARDING.md](docs/FIE-PILOT-ONBOARDING.md): the guide for pilot participants.
- `database/migrations/`: the SQL to run on each Supabase project.

```
npm test                                  # business rules (Node)
node tests/browser/cloud-smoke.mjs        # cloud UI end to end (Chrome, mocked Supabase)
npm run test:cloud -- --dev               # live isolation test against the DEV Supabase project
npm run build                             # dist/ for Vercel (refuses unsafe configurations)
```

---

## Run locally

Requirements: Node.js 18 or later (used only for the tiny dev server; the app
itself has no dependencies).

```bash
npm start            # → http://localhost:4310
# or, if that port is busy:
PORT=4311 npm start
```

Any static server works too, for example `python3 -m http.server 4310`. The
app must be served over HTTP, not opened as a `file://` page, because it uses
ES modules.

Check that every JavaScript module parses:

```bash
npm run check
```

## Deploy (Vercel)

The site is fully static, so there is no build step.

1. Import the repository into Vercel (Framework preset: **Other**).
2. Leave the build command empty. The output directory is the project root.
3. `vercel.json` sets security headers, including a Content Security Policy
   that already allows `*.supabase.co` for the later integration.

Routing uses the URL hash (`#/properties/...`), so no rewrite rules are needed.

---

## FIE Intelligence readiness

Groundwork for a future assistant. **No AI is included.** Every change is
audited with the person, their role and the channel (`app`, `system`, or
`assistant` for future FIE Intelligence changes a person confirmed). Reads of
single records and finance data check role and property clearance in the
service layer, not just the screens. `js/services/operations.js` is a
catalogue of permission-checked read, draft and confirm-to-save operations;
payments, refunds, lease endings and deletions stay human-only. The Supabase
policies in `database/schema.sql` were tightened but not yet run against a
database. Details, including what is and isn't verified:
[docs/FIE-INTELLIGENCE-READINESS.md](docs/FIE-INTELLIGENCE-READINESS.md).

---

## What's in Phase 4

Rent is now a proper ledger: charges, payments, allocations, credits,
deposits and expenses, all in integer minor units (pesewas / cents), with an
audit trail. **No real money moves through FIE.** Payments are records a
manager enters after the money has arrived by cash, bank transfer, Mobile
Money, cheque or card; there is no Paystack, Hubtel or MoMo collection, and
every payment is marked *manually recorded* (`verification: manual`).

| Area | What works |
|---|---|
| **Finance dashboard** | `#/finance`: expected rent, collected, outstanding, overdue, collection rate, deposits held (not income), expenses and net operating income, for this month / last month / quarter / year / custom dates. Expected-vs-collected chart, largest balances, property performance, recent transactions. |
| **Rent charges** | `#/charges`, `#/charges/:id`. Schedules come from each lease: periods anchored to the lease start, a short final period prorated by days, charges issued 14 days before they fall due. One charge per lease and period (enforced; the schedule shows missing periods and *Generate* fills only those). Add one-off charges (service, utilities, late fee by hand, other), adjust with a reason, cancel with a reason. Status is derived: upcoming, unpaid, partial, paid, overdue, cancelled. |
| **Record payment** | A 5-step wizard (tenant → lease → charges → payment → review), from anywhere with a *Record payment* button. Full, partial, multi-charge (oldest first or by hand), advance payment and overpayment. Money left over becomes **tenant credit only if you tick to accept it**. Transaction references are required for bank, MoMo, cheque and card, and duplicates are refused. |
| **Payments** | `#/payments`, `#/payments/:id`: filters, totals, allocations, history. **Confirmed payments are never deleted**: *Reverse* (with a reason) releases the allocations, reopens the charges and voids the receipt. Unused credit can be applied to later charges. |
| **Receipts** | `#/receipts/:id`: A4 receipt with the organisation letterhead, amount in words, charges settled, balance after, credit. Print, download PDF (generated in the browser), reprint any time; reversed payments show VOID. |
| **Tenant financial tab** | `#/tenants/:id?tab=financial`: balance, credit, charges, payments and receipts, deposits, follow-ups, statement. |
| **Arrears** | `#/arrears`: ageing groups (not yet due, 1–7, 8–30, 31–60, 60+ days), filters, last payment, CSV. Notes and follow-ups (call, SMS, visit, promise to pay) for the team. **No automatic penalties and nothing is sent to tenants.** |
| **Security deposits** | `#/deposits`, `#/deposits/:id`: expected, received, deductions (with reasons), refunds, forfeiture, balance held, printable statement. Deposits are **never counted as income**. Entries are reversed, not edited. |
| **Expenses** | `#/expenses`, `#/expenses/:id`: record against a property, building, unit or the company; category, vendor, method, reference, receipt file name. Edit, or void with a reason (voided expenses stay on record, excluded from totals). |
| **Reports** | Collection, outstanding balances, property income, expenses, net operating income, tenant statement and deposits, each with filters, CSV export and print. |
| **Leases & readiness** | Ending a lease with today (or an earlier day) as the last day frees the room straight away; a future day puts it on notice. A maintenance request can take its room **off the market until it is fixed** (a tick box when logging it, or on the issue): the room shows *Under maintenance* and can't be let, and becomes vacant again when the request is resolved or unticked. A let room stays occupied. |
| **Maintenance issues** | Clicking a request (Maintenance page, property tab, unit page) opens its room with the issue in full at the top: description, tenant, vendor, cost, dates, the room's availability, a status selector and the off-the-market tick box. Common-area requests open the property's Maintenance tab. |
| **Search** | `⌘K` or `/` finds tenants by name, phone (with or without spaces), email, ID, or the unit and property they rent; units and rooms by number ("A-101", "unit A-101", "room 9") or current tenant. Selecting a tenant or unit shows everything about it beside the results (contact, ID, work, emergency contact, tenancy, rent, balance, open issues) with links to the profile, payments, lease and unit. |
| **Change lease status** | *Change status* on every lease (lease page and tenancy cards) lists what can happen from its current status, each with a reason kept in the history. Upcoming: change dates or move in today, cancel. Active / expiring: extend, renew, give notice or end now. On notice: withdraw notice, change the last day, end now. Expired: extend (reactivates) or renew. Terminated / cancelled: reinstate, which restores the rent the early end cancelled. Renewed: open the renewal. |
| **Splash & sign-in** | A splash screen (FIE mark on the hero artwork) shows while the app loads. A **demonstration** sign-in screen comes first: any active team member's email (default: ama.owusu@example.com, or pick from *Sign in as another team member*) signs in with any password of 4+ characters, *Keep me signed in* remembers it in this browser, and *Sign out* in the profile menu returns to it. There is no real authentication until Supabase Auth. |
| **Tenant portal** | `/portal` ([portal.html](portal.html), [js/portal/](js/portal/), [api/portal.js](api/portal.js)): a tenant sees their own balance, receipts and lease, and reports repairs, which become maintenance requests for their unit that they can follow (needs migration `0021_tenant_repairs.sql`; until it is run, Repairs stays hidden). They also see updates (payments due or recorded, repairs, lease end) and exchange **messages** with the office (`#/messages`, migration `0022_tenant_messages.sql`): each message has a topic, and only staff whose role covers it and who have the tenant's property see it. Adding a tenant makes their one-time link at once, ready to send on WhatsApp or by email; an import offers a list to send from, and a new link can be made from the tenant's profile; the tenant chooses a PIN. Tenants have no FIE account: the server returns only their own records. Needs migration `0018_tenant_portal.sql`; until it is run, the staff card stays hidden. |
| **Payments to confirm** | `#/confirm-payments` ([js/pages/confirmPayments.js](js/pages/confirmPayments.js), [js/components/paymentReview.js](js/components/paymentReview.js)): a tenant pays outside FIE, then sends the amount, transaction ID, reference and an optional screenshot from the portal. This is a notice, not a payment: staff with finance access check it, and recording it goes through the normal payment form. Missing details are flagged. The Mobile Money and bank details tenants see are set in Settings → How tenants pay. Photos of repairs, payments and tenants are kept in `tenant_photos`. Needs migration 0023. |
| **Repair visits** | A tenant opens a repair they reported and answers the planned day: they will be home, the office may go in without them, or another day and time suits better, with a comment. Staff with maintenance access see it on the request and in the bell, and move the visit with one press; an answer only counts for the day it was given for ([js/utils/visit.js](js/utils/visit.js), [0032](database/migrations/0032_repair_visits.sql)). |
| **Staff IDs and who is coming** | Every staff member has a staff ID (given by FIE, or the company’s own). A repair is given to someone on the team, or to a named contractor; the tenant sees the name and staff ID, and can only allow entry while they are out once someone is named. If the person changes, that permission goes. Tenants can report that the name or ID didn’t match, or that no one came; it stays in the bell and on the request until the office has dealt with it ([js/utils/staffId.js](js/utils/staffId.js), [0033](database/migrations/0033_visit_staff.sql)). |
| **Staff ID cards** | Managers add a photo on a staff profile (cropped in the browser, saved with the team list). **Print ID card** on a profile, or **Print ID cards** on Team & access, prints a front and back at bank-card size, three people to an A4 page. Everyone can open their own card ([js/pages/staffCard.js](js/pages/staffCard.js)) |
| **Always up to date** | While on screen, the dashboard and the portal look for changes every 20 to 30 seconds, and at once when reopened or back online. A new version of FIE loads by itself while nobody is using the page and nothing is unsaved ([js/utils/autoUpdate.js](js/utils/autoUpdate.js)). |
| **Seen updates** | Opening the bell, or a page in the tenant portal, marks its updates as seen. That is kept with the person, not the browser, once [0031](database/migrations/0031_seen_updates.sql) is run ([js/services/seen.js](js/services/seen.js)). |
| **Portal look** | [css/portal.css](css/portal.css): its own style (not the dashboard's), in Urbanist ([assets/fonts/urbanist](assets/fonts/urbanist/OFL.txt), SIL OFL). The home card shows the property's photo and rooms once migration 0024 is run; before that, a plain panel. The sign-in page shows it too once [0030](database/migrations/0030_portal_cover.sql) is run (`cover` in [api/portal.js](api/portal.js)). The link works until a PIN is chosen, even after a refresh, and can be pasted in on any page that needs it. Each tenant then keeps an address of their own (`/portal?t=<ref>`), which opens only their sign-in. One column on phones, two from 720 px, and the menu on the left from 1024 px. |
| **Standalone houses** | A house let to one tenant has one unit, labelled "Whole house" ([js/utils/unitName.js](js/utils/unitName.js)): the property form asks only for its rooms and rent, the Structure tab shows the house itself, and documents use the property's name instead of a unit number. Adding a part (boys' quarters, a room) renames it "Main house" and brings back the full structure. Migration `0028_whole_houses.sql` corrects houses added earlier. |
| **Gated estates** | The `townhouses` type, now labelled Gated estate (spreadsheets may still say "Townhouse estate"). Houses are units labelled "House 24" and go by that name; a phase or street is a building with one hidden level. `addHouses` and `moveIntoEstate` in [js/services/portfolioService.js](js/services/portfolioService.js); numbers such as "1-40, 24B" are read by [js/utils/houseNumbers.js](js/utils/houseNumbers.js). A house can have its own owner and management fee (blank: the estate's); [0029](database/migrations/0029_house_owners.sql) hides them from staff without access to Properties. Moving a standalone house in keeps its unit, lease, money and repairs, and archives the old property. |
| **Bills** | "Write a bill" on a tenant's profile and on Charges (`openBillForm` in [js/components/financeForms.js](js/components/financeForms.js)): an ordinary charge with `bill: { lines, reference, note, sentAt }`, written and shown as an **invoice** (`#/invoices/:chargeId`, [js/pages/invoice.js](js/pages/invoice.js), [js/utils/invoice.js](js/utils/invoice.js)) numbered after the charge (CHG-000123 → INV-000123). The tenant sees it in the portal at once; the reference and note need migration `0025_bills_and_app_icon.sql`, the items and number `0027_invoices.sql`. |
| **Receipts in the portal** | Every recorded payment's receipt shows in the tenant's portal by itself. FIE tells staff whether the tenant can open it, and **Send in portal** on a receipt or invoice also sends a message ([js/components/portalSend.js](js/components/portalSend.js)). |
| **Tenant photos** | Cropped to a round frame first ([js/utils/cropper.js](js/utils/cropper.js)), in the portal and on the profile. [js/components/faces.js](js/components/faces.js) shows them in place of initials across the dashboard (migration `0026_tenant_faces.sql`). |
| **App icon** | [js/utils/appIcon.js](js/utils/appIcon.js), [api/icon.js](api/icon.js): the company's logo, drawn as a PNG when the logo changes and served to phones and computers (migration 0025). FIE's icon when there is no logo. |
| **Team & access** | `#/team`, `#/team/:id`: mini accounts for G29's published team (names, job titles, groups and headshots from the G29 website; roles and `@example.com` emails are demonstration values), plus the demo account. Each person has a **role** (Owner, Portfolio manager, Accounts, Administration, Facilities supervisor, Facility officer, Maintenance officer) that sets *no access / view only / view & change* for each area, and a **clearance**: all properties, or only the properties in their charge. A facility officer sees only their properties, with those rooms, tenants and maintenance, and no money or leases; a maintenance officer sees the same properties and repairs, without tenant profiles (needs migration `0020_maintenance_officer.sql`). Owners and portfolio managers add members, change roles, **add or remove the properties in someone's charge** straight from their profile, suspend / reactivate (nothing is deleted), and *Sign in as them* to check what they see. Menus, search, the Overview, buttons and record pages all follow the role; pages outside it show *No access*. |
| **Controls** | Integer amounts only; every financial write is audited (who, when, before/after); reversal instead of deletion; duplicate references refused; balances recomputed from allocations, never stored. Deleting a whole property, lease or tenant (typed confirmation) is the only path that removes payments, and it is audited. |

**With real company accounts the server decides what each person is sent** (migration
`0019_staff_see_only_their_records.sql`): records outside their properties, and details their
role doesn't include, never leave the database, and their saves are merged into the full
records. Deploy the app before running that migration.

**In the demo, access control is demonstration only.** The checks run in the browser
(`js/services/access.js`: lists filtered by clearance, every write checked in
`repository.js`, pages guarded in `app.js`), so they shape what each person
sees but are not security. With Supabase the same rules are enforced by Row
Level Security (`database/schema.sql`: `member_properties`,
`can_access_property()`, `member_can()`), and new members are invited with
Supabase Auth from a server-side function.

**Simulated in this phase:** all data (localStorage), the signed-in user, the
reference sequences, the PDF and print output (generated in the browser),
attachments (file name only). **Not built:** online payment collection,
SMS/email reminders, automatic late fees, bank reconciliation, landlord
statements and payouts, accounting exports.

Opening the app after this update **reseeds the demonstration data**
(schema version 9). Hard-refresh if a page looks stale.

## What's in Phase 3

A manager can create tenants, sign leases connecting them to a specific room
or unit, renew or end those leases, and see the effect on occupancy, rent and
the dashboard straight away.

| Area | What works |
|---|---|
| **Tenants page** | Views: current, moving in, applicants, former, all and archived. Search by name, unit, phone, ID or property; filter by individual or company. Summary tiles (current, moving in, applicants, balances due). Rows open the profile. |
| **Add / edit tenant** | Individual or company: name, company contact, phone (Ghana or international, validated), other phone, email, ID type and number (Ghana Card format checked), occupation, employer, nationality, address, emergency contact, notes. Duplicate phone numbers or emails in the same company are rejected, with the existing tenant named. |
| **Tenant profile** | `#/tenants/:id`: current or upcoming tenancy (dates, progress, rent, deposit, Renew / End early), full profile, **every lease they have held**, rent charges (with Record payment), payments, activity. Archive (blocked while a lease is current or upcoming) and restore. |
| **New lease** | From the Leases page, a tenant profile, a property (More, Leases or Tenants tab, unit menu) or a unit (*Create lease*). Choose an existing tenant (or add one on the spot), then a property and room/unit; each unit shows its state (*vacant*, *let to X, free 1 Mar*, *booked by Y*). Term presets set the end date. **Availability is checked live as the dates change**: a clash names the tenant and dates and offers *Start on the first free day*. Rent and deposit prefill from the unit. A start date in the past is allowed, and its rent is charged as due. |
| **No double-letting** | Two leases can never hold the same unit on overlapping days. The service rejects it whatever the form says, and `database/schema.sql` enforces it with an exclusion constraint. A lease starting after the current one ends is allowed, so a unit can be pre-let. |
| **Lease statuses from dates** | Upcoming → active → expiring (60 days) → expired, or renewed. Ending early puts a lease *on notice* until its last day, then *terminated*. Ending a lease that hasn't started *cancels* it. Statuses are worked out from today's date every time; nothing needs updating by hand. |
| **Renew** | Creates a new lease starting the day after the current one ends, with new rent, term and deposit, linked both ways (previous lease ↔ renewal). One renewal at a time; cancelling a renewal reopens the original for renewal. |
| **End early / cancel** | Last day (today or later puts it on notice; earlier ends it), reason, deposit returned, notes. The form says when the unit becomes vacant. |
| **Lease page** | `#/leases/:id`: status line, terms with a progress bar, tenant, renewal chain (including cancelled renewals), rent charges, payments and activity. Edit deposit, payment day and notes. |
| **Leases page** | Filters: current, expiring soon, ending early, starting soon, ended, all. Search; tiles for current leases and rent roll, expiring rent, starting soon and deposits held. |
| **History is kept** | Nothing is deleted. Ended, terminated and cancelled leases, their charges and payments stay on the tenant, unit, property and lease pages. |
| **Occupancy & dashboard** | A unit is occupied exactly when a current lease covers today. Occupancy, vacancy, rent roll, active leases, the expiry calendar (now linking to each lease), tenant counts and search all come from the tenant and lease records, and update straight after every change. |
| **Rent charges** | Each lease is billed from its start: one charge per period (monthly, quarterly, etc.; periods start on the 1st, the first falls due on the start date, no proration). New periods are charged automatically as time passes. *(Replaced by the Phase 4 schedule.)* |

**Changed from Phase 2:** demonstration dates no longer shift forward to stay
"current". Statuses follow the real calendar, so leases expire as days pass.
Settings → *Reset demonstration data* regenerates the data around today.

**Still simulated or not yet built:** user accounts and permissions, a real
database (everything is saved in this browser only), lease documents and
e-signature, proration, deposits as a ledger, editing or reversing payments,
expenses and landlord statements.

## What's in Phase 2

A company can create a property, open it, organise its buildings and floors,
create individual rooms or units, and inspect everything about them.

| Area | What works |
|---|---|
| **Properties page** | Six portfolio statistics; search (name, code, area, address); filters for category, type, region and status (active / archived); sorting (name, newest, occupancy, vacancy, units, rent roll); card and list views; vacant-units view. Filters live in the URL. |
| **Add / edit property** | Sectioned form: property, location (GhanaPostGPS validated), specifications and amenities, ownership and management (landlord fee), photo (library or your own, resized in the browser), first structure (*building with floors*, *rooms only*, or *start empty*), and optional document records. Inline validation, server-side checks and a discard-changes guard. |
| **Archive / restore** | Properties, buildings, floors and units. Anything with a let unit cannot be archived (the menu explains why). Archiving a building or floor archives what is inside it; restoring brings it all back. Confirmation before every archive. |
| **Property workspace** | Tabs: Overview, **Details**, **Structure**, **Rooms & units**, Tenants, Leases, Rent & payments, **Documents**, **Activity**, Maintenance. Tab, filters and archive view survive refreshes. |
| **Buildings & floors** | Create, edit and archive buildings (with N empty floors); create floors with an optional batch of numbered units; edit floors and **move them to another building** (their units follow); restore from the archive. |
| **Variants** | The unit types a property offers, e.g. *3-bedroom apartment*: category, bedrooms, bathrooms (halves allowed), size, furnishing, amenities, photos and an asking price or published range (*from – up to*, or *price on request*), with daily short-stay rates as well. A Variants tab shows each one with occupancy; you can create units from a variant in bulk on a floor or directly under the property, apply edits to its vacant units, and archive it (its units stay as they are). New properties start from a list of variants with counts, and floors and units can be created from a variant. Property cards and the overview show the price range. |
| **Rooms & units** | Create, edit and archive. **Names are suggested by continuing the pattern already there** (A-104 → A-105, Room 9 → Room 10, Shop A → Shop B, 3A → 3B; a new floor follows the floor below, A-201 → A-301; the same variant's units first), and floor, variant and bulk forms preview the names before creating; a name you type is kept. Number, category (incl. self-contained and chamber & hall), placement on a floor **or directly under the property**, bedrooms, bathrooms, size, furnishing, amenities, description, rent amount and **frequency** (monthly → yearly, normalised to a monthly figure for totals), availability (vacant / reserved / under maintenance; *occupied* comes from a lease), up to six photos. |
| **Room / unit workspace** | `#/properties/:id/units/:unitId`: photo gallery, rent and facts, placement, tenancy and lease, recent rent, maintenance and history; previous / next unit on the same floor. |
| **Persistence** | Demo data is saved to localStorage after every change. If storage is full or blocked, the app says so. **Same data on every device:** the dataset is generated from today's date (06:00) with no randomness, and a browser whose data nobody has changed rebuilds it each new day, so a phone and a laptop show identical figures. Once someone changes the data in a browser, that browser keeps its own copy until Supabase is connected (*Reset demonstration data* in Settings rejoins the shared dataset). Every page uses the same measures: collection rate is rent paid out of rent due so far, and arrears means overdue. |
| **Phones** | Card rows (overview operations and portfolio, property cards, statistics and summary tiles) become swipeable, snapping carousels with position dots below 600px. The unit photo gallery swipes at every size. Page actions (Add property, Edit, Add room / unit, More) move to a glass bar at the bottom of the screen below 900px. Controls are touch-sized and no page scrolls sideways. |

**Still simulated or not yet built:** user accounts and permissions, a real
database, file storage (documents record their details only; sample documents
have no file), creating tenants and leases, editing payments, expenses and
landlord statements. *(Tenants and leases arrived in Phase 3.)*

## What's in Phase 1

| Area | What works |
|---|---|
| **Shell** | Collapsible glass sidebar (persists), icon rail on tablets, drawer on mobile, sticky topbar that condenses on scroll, page transitions |
| **Topbar** | Breadcrumbs, page actions, search (⌘K or `/`), notifications (mark read), profile menu with **organisation switcher** (two demo organisations) |
| **Overview** | A daily briefing, in the order a manager needs it: a greeting with how many things need attention and quick actions; **Needs attention** (tenants behind on rent with the total, urgent or stale repairs, leases ending within 30 days with no renewal, vacant units and the rent they are not earning, units off the market); four **key figures with a comparison** (rent collected this month vs last month, overdue rent vs 30 days ago, occupancy vs 30 days ago, open repairs); **Coming up** in the next 30 days (move-ins, move-outs, renewals, repair visits, rent due by week); then the collection chart, occupancy by property (lowest first), arrears ageing, open repairs, latest payments, unit mix, activity and the property portfolio. All of it follows the signed-in member's role and properties (`services/briefingService.js`). |
| **Property workspace** | Summary plus tabs: Overview, **Structure** (buildings → floors → unit tiles), Units, Tenants, Leases, Rent & payments, Documents, Maintenance; a unit dialog with tenant, lease and balance |
| **Lists** | Properties (cards, table, vacant units), Tenants, Leases, Payments (ledger by status), Maintenance (advance status inline) |
| **Workflows** | Add property (creates building, floors and units), Record payment (against an unpaid charge), Log maintenance request, with inline validation |
| **Reports** | CSV exports: rent roll, arrears, occupancy by property, payments |
| **Settings** | Preferences, data source status, reset demo data |

Keyboard: `⌘K` / `/` search · `[` toggle sidebar · `G` then `O/P/T/L/Y/M/R/S` to
jump between sections · `Esc` closes menus and dialogs.

**Not yet built (honestly):** authentication, a real database, file uploads,
editing existing records, expenses and landlord statements. Where the UI shows
these, it says they arrive in a later phase.

---

## Project structure

```
fie/
├── index.html                 App shell (sidebar, topbar, view, dock)
├── assets/
│   ├── images/                Hero artwork (SVG), property + interior photos (Pexels), clients/g29 (client photos); see CREDITS.md
│   └── icons/                 Favicon
├── css/
│   ├── tokens.css             Design tokens: colour, type, spacing, depth, motion
│   ├── main.css               Reset, typography, utilities, a11y media queries
│   ├── layout.css             Shell: sidebar, hero canvas, topbar, view, dock
│   ├── components.css         Buttons, cards, glass, charts, tables, forms, overlays
│   ├── pages.css              Page compositions (overview, property workspace…)
│   ├── portfolio.css          Phase 2: forms, image picker, portfolio, structure, unit workspace
│   ├── tenancy.css            Phase 3: tenancy cards, availability notices
│   ├── finance.css            Phase 4: KPIs, ledger, wizard, A4 documents, print
│   ├── team.css               Team & access: members, roles, access levels
│   ├── auth.css               Splash screen and demo sign-in
│   ├── responsive.css         Breakpoints: 1360 / 1180 / 900 / 600
│   └── mobile.css             Swipeable card rows, bottom action bar, touch sizing
├── js/
│   ├── app.js                 Bootstrap: shell wiring, routing, shortcuts
│   ├── router.js              Hash router with params, query and lazy pages
│   ├── config.js              App config (data source, grace period…)
│   ├── navigation.js          Single nav definition (sidebar, search, active state)
│   ├── data/                  DEMONSTRATION DATA, seeded generator, catalog.js (vocabularies, photo library), clients/g29.js (G29 listings)
│   ├── services/
│   │   ├── repository.js      The only data API the UI uses (async); re-exports portfolioService and tenancyService
│   │   ├── portfolioService.js Properties, buildings, floors, units, documents: reads, writes, rules
│   │   ├── tenancyService.js  Tenants and leases: profiles, availability, sign / renew / end
│   │   ├── ledger.js / financeService.js  Phase 4 ledger: charges, payments, allocations, deposits, expenses, audit
│   │   ├── rentSchedule.js    Rent periods and due dates for a lease
│   │   ├── access.js          Signed-in member, role checks, property clearance (demo only)
│   │   ├── audit.js           Audit trail: one writer, sensitive fields withheld
│   │   ├── operations.js      Operation catalogue for future FIE Intelligence (read / prepare / confirmed write)
│   │   ├── teamService.js     Team members: add, edit, assign properties, suspend
│   │   ├── relations.js       Joins and derived fields (placement, stats); lists filtered by clearance
│   │   ├── demoDatabase.js    Demo dataset + localStorage persistence + change events
│   │   └── metrics.js         Pure business calculations (occupancy, arrears, monthly rent…)
│   ├── components/            Sidebar, topbar, modal, popover, palette, charts…
│   ├── pages/                 One module per route
│   └── utils/                 Safe HTML templating, formatting, store, CSV, pdf.js (minimal PDF writer)
├── database/
│   ├── README.md              Data model and Supabase migration plan
│   └── schema.sql             DRAFT Postgres schema with RLS (not applied)
├── scripts/serve.mjs          Zero-dependency local dev server
└── vercel.json                Static hosting and security headers
```

### Architecture notes

- **One data boundary.** Pages call `js/services/repository.js` and nothing
  else. Business rules (unique unit numbers, floor levels per building, no
  archiving let units, placement integrity) are enforced in
  `portfolioService.js`, not only in forms, and errors name the field to
  highlight. Every function is async and returns plain objects, so a Supabase
  adapter can replace the demo adapter without UI changes. See
  `database/README.md`.
- **Consistent demo data.** `js/data/generate.js` expands compact property
  specs into units, tenants (with profiles), leases (current, renewal chains,
  former tenants, pre-lets, applicants), rent charges and payments. It is
  deterministic (seeded) and generated around today, so totals always
  reconcile. Since Phase 3, stored dates are real: lease statuses move on
  as the calendar does.
- **Safe by default.** The `html` tagged template escapes every interpolated
  value. Only trusted markup, such as icons, is passed through `raw()`.
- **Pages are modules.** Each is an async function returning
  `{ title, breadcrumbs, actions, hero, html, mount(root) → cleanup, onAction }`.
  The router loads them lazily.

## Design system: Option D

The direction is contemporary, Apple-inspired, restrained glassmorphism:

- **Hero canvas:** a fluid abstract artwork (`assets/images/hero-flow.svg`) in
  muted sage-teal with a soft amber glow sits under the page header. Frosted
  cards float over it, and content cards overlap its lower edge.
- **Materials:** light glass (`--glass-bg*`) for cards and panels, and tinted
  glass (`--glass-dark-*`) for controls on the artwork. Glass never stacks on
  glass where text must be read, and tables and figures sit on near-opaque
  surfaces.
- **Type:** the system font (SF Pro on Apple devices). Display text is light
  with negative tracking, and all figures use tabular numerals.
- **Colour:** warm off-white canvas, charcoal ink, sage accent. Status colours
  are reserved for status and always come with a text label.
- **Charts:** thin-tick series, dot matrices and a ruler gauge, each with
  hover/focus tooltips.
- **Accessibility:** respects `prefers-reduced-motion`,
  `prefers-reduced-transparency` and `prefers-contrast`. Visible focus rings,
  keyboard-operable tabs, menus and dialogs, and focus trapping in modals.

To adjust the look, start with `css/tokens.css`. The hero palette lives in the
`--hero-*` tokens and in the SVG.

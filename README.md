# EstateOS

EstateOS is an internal operations platform for companies that manage multiple
properties, from standalone houses to apartment complexes, commercial
buildings and properties let room by room.

```
Company → Properties → Buildings → Floors → Rooms/Units → Tenants, leases, rent, maintenance
```

**Current release: Phase 2, Property Portfolio, Buildings, Floors & Rooms**
(built on Phase 1, Foundation & Design System).

**First client: G29 Property Consults Limited** ([g29.vercel.app](https://g29.vercel.app)).
EstateOS opens on G29, in **US dollars**, with the 16 rental listings from its
website: names, unit types, published prices and photos (supplied by the
client). Units, occupancy, tenants, leases, payments and maintenance for G29
are **demonstration data**, as are the two sample organisations (Meridian
and Coastline, in GHS) that you can switch to from the account menu. No backend is
connected yet: what you add or change is saved in **this browser's local
storage** so it survives a refresh, but it stays on this device and is not
backed up, shared or secured. Settings → *Reset demonstration data* starts over.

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
| **Rooms & units** | Create, edit and archive. Number, category (incl. self-contained and chamber & hall), placement on a floor **or directly under the property**, bedrooms, bathrooms, size, furnishing, amenities, description, rent amount and **frequency** (monthly → yearly, normalised to a monthly figure for totals), availability (vacant / reserved / under maintenance; *occupied* comes from a lease), up to six photos. |
| **Room / unit workspace** | `#/properties/:id/units/:unitId`: photo gallery, rent and facts, placement, tenancy and lease, recent rent, maintenance and history; previous / next unit on the same floor. |
| **Persistence** | Demo data is saved to localStorage after every change and dates stay relative to today on later visits. If storage is full or blocked, the app says so. |
| **Phones** | Card rows (overview operations and portfolio, property cards, statistics and summary tiles) become swipeable, snapping carousels with position dots below 600px. The unit photo gallery swipes at every size. Page actions (Add property, Edit, Add room / unit, More) move to a glass bar at the bottom of the screen below 900px. Controls are touch-sized and no page scrolls sideways. |

**Still simulated or not yet built:** user accounts and permissions, a real
database, file storage (documents record their details only; sample documents
have no file), creating tenants and leases, editing payments, expenses and
landlord statements.

## What's in Phase 1

| Area | What works |
|---|---|
| **Shell** | Collapsible glass sidebar (persists), icon rail on tablets, drawer on mobile, sticky topbar that condenses on scroll, page transitions |
| **Topbar** | Breadcrumbs, page actions, search (⌘K or `/`), notifications (mark read), profile menu with **organisation switcher** (two demo organisations) |
| **Overview** | Rental income, KPIs (properties, buildings, units, occupied, vacant), rent collection chart (30 days / quarter / 6 months), occupancy, unit mix, outstanding rent with arrears aging, lease-expiry calendar, payments, maintenance alerts, activity, property portfolio |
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
estate-os/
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
│   ├── responsive.css         Breakpoints: 1360 / 1180 / 900 / 600
│   └── mobile.css             Swipeable card rows, bottom action bar, touch sizing
├── js/
│   ├── app.js                 Bootstrap: shell wiring, routing, shortcuts
│   ├── router.js              Hash router with params, query and lazy pages
│   ├── config.js              App config (data source, grace period…)
│   ├── navigation.js          Single nav definition (sidebar, search, active state)
│   ├── data/                  DEMONSTRATION DATA, seeded generator, catalog.js (vocabularies, photo library), clients/g29.js (G29 listings)
│   ├── services/
│   │   ├── repository.js      The only data API the UI uses (async); re-exports portfolioService
│   │   ├── portfolioService.js Properties, buildings, floors, units, documents: reads, writes, rules
│   │   ├── relations.js       Joins and derived fields (placement, stats)
│   │   ├── demoDatabase.js    Demo dataset + localStorage persistence + change events
│   │   └── metrics.js         Pure business calculations (occupancy, arrears, monthly rent…)
│   ├── components/            Sidebar, topbar, modal, popover, palette, charts…
│   ├── pages/                 One module per route
│   └── utils/                 Safe HTML templating, formatting, store, CSV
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
  specs into units, tenants, leases, monthly rent charges and payments. It is
  deterministic (seeded) and dates are relative to today, so totals always
  reconcile and the dashboard always looks current.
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

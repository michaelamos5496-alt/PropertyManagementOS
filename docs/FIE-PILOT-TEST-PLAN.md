# FIE pilot test plan and results

**Version:** 0.6.1 (setup links, removal, reset links) · **Results recorded:** 10 December 2026

A result is marked **Passed** only if the test was actually executed and passed. Tests that are written but could not be run yet are marked **Not run**, with the reason.

## How each kind of test runs

| Suite | Command | What it exercises | Status |
|---|---|---|---|
| Business rules (12 suites) | `npm test` | The real service layer in Node: properties, tenancies, finance, permissions, audit, data integrity. Includes `pilot-workflow` (cloud mode, empty workspace) and `access-api-test` (the registration / PIN sign-in endpoint against a fake Supabase: input checks, PIN rules, setup-code hashing, rate limits, lockout replies, caller verification). | **Passed: 12/12 suites** (access-api-test: 82 checks, including invitations without email, reset links, setup links, sign-out on a new link and removal) |
| Cloud UI smoke (121 checks) | `node tests/browser/cloud-smoke.mjs` | The real app in headless Chrome, cloud mode, with Supabase answered by an in-memory mock. Covers the FIE website at the main address (sections, pictures, prices, FAQ, Get started, Open dashboard when signed in), the sign-in choice, an approved CEO's first open, saving by section, reload, feedback, Settings, conflicts, the demo company, admin and registration requests, recovery, requesting a company, the company → name → PIN sign-in (setup code, weak PIN, wrong PIN), password reset links, the setup link and its QR code (read back from a screenshot by a real QR reader), a new setup link, removing a team member, joining by link (old link refused), the remembered personal device, the shared device, the platform owner's new setup link for a PIN member, appointing a new CEO, the developer's FIE Console at /admin (and no console for a CEO), the Administration dashboard, company search, rename, export with a reason, company history, People search and filters, the activity log, adding and removing developers, and phone widths. | **Passed: 121/121** |
| QR codes (46 samples) | `node scripts/check-qr.mjs` | FIE's QR encoder, versions 1–20, decoded by macOS's own QR reader | **Passed: 46/46** |
| Demo regression sweep | `node tests/browser/pages.mjs` | Every main page and detail page in the existing demo mode | **Passed: 16 pages, no errors** |
| Layout fit | `node tests/browser/fit.mjs <email> <width> …` | Text spilling out of boxes, sideways scrolling | **Passed: 10 pages at 390, 768 and 1280 px** |
| Role sweep | `node tests/browser/rolesweep.mjs <email>` | What each role can open | **Passed: facility officers (2 accounts)** |
| **Live access and isolation (209 checks)** | `npm run test:cloud -- --dev` | Real Supabase (dev) after migrations 0003–0012: registration → approval, isolation between companies, the four levels, section permissions and property clearance, PIN sign-in, setup codes, lockout and unlock, internal functions closed to browsers, backups and restore, setup links, removing people, sign-out on a new setup link, password reset links, no demo once in a company (removed when the company exists), removed members’ work kept, Leadership and per-company role permissions, per-person access, the platform owner's setup link for PIN members, CEO-only prices, the platform owner appointing a new CEO, the platform owner as a separate account, the Administration functions (people, activity log, rename, export with a reason, developers; none open to company accounts) | **Passed: 209/209 on dev, 11 December 2026** (test users and companies removed afterwards) |

The mock in the cloud UI test proves the **app** behaves correctly. It does **not** prove the **database** enforces isolation. Only the live isolation test proves that, and it must pass before the pilot opens.

## Scenarios

### 1. Invite and log in

| Step | Expected | Actual |
|---|---|---|
| Open the site signed out | Sign-in screen; no app data | **Passed** (smoke) |
| Wrong password | "That email and password don't match…" | **Passed** (smoke) |
| Sign in correctly | Signed in; onboarding if no company | **Passed** (smoke) |
| Forgot password → link → new password | Neutral "If there is an account…" message; link opens "Choose a new password"; weak password refused; new password works | **Passed** (smoke, mocked Auth) |
| Reset link opened in a tab already running FIE | Handled, not a "page not found" | **Passed** (smoke; fixed during testing) |
| Admin invites a participant | Added to pilot list; email sent by `/api/invite` | **Not run live** (needs SMTP and Supabase). UI path passed in smoke (mocked). |
| Invitation email → set password → sign in | Lands on onboarding | **Not run** (needs SMTP) |

### 2. Company workspace

| Step | Expected | Actual |
|---|---|---|
| Onboarding with an empty name | Clear error | **Passed** (smoke) |
| Create company | Company created; empty workspace saved; overview shows **Get started** | **Passed** (smoke, workflow) |
| Not on the pilot list | "Your account is ready… isn't on the FIE pilot list" and no company created | **Not run live** (checked by the isolation test) |
| Settings shows where the data is kept and the environment | "secure database", "Pilot"; no local-storage text | **Passed** (smoke) |

### 3–4. Property, buildings, floors, rooms

| Step | Expected | Actual |
|---|---|---|
| Create property with building, 2 floors, rooms | Floors and rooms linked | **Passed** (workflow) |
| Standalone property for a landlord | Unit directly under the property; ownership kept | **Passed** (workflow) |
| Property saved to the server and present after reload | Yes | **Passed** (smoke) |

### 5–7. Tenant, lease, occupancy

| Step | Expected | Actual |
|---|---|---|
| Create tenant and lease | Lease active; room occupied | **Passed** (workflow) |
| Second lease on the same room, same dates | Refused | **Passed** (workflow) |
| Renew, terminate, expiry → occupancy follows | As per earlier phases | **Passed** (status-test, finance-test, audit-test, expired-test) |

### 8–14. Charges, payments, balances, receipts, deposits, expenses, dashboard

| Step | Expected | Actual |
|---|---|---|
| Rent schedule generated | 12 charges; regenerating creates no duplicates | **Passed** (workflow) |
| Full payment, then a partial payment | Balance 5000 − 3500 = 1500 outstanding | **Passed** (workflow) |
| Over-allocating a charge | Refused | **Passed** (workflow) |
| Duplicate Mobile Money reference | Refused | **Passed** (workflow) |
| Receipt | Names tenant, amount, unit, company; marked manual | **Passed** (workflow) |
| Deposit 5000 | Held separately; rent collected stays 3500; net income excludes it | **Passed** (workflow) |
| Expense 450 | Net income 3050 | **Passed** (workflow) |
| Dashboard | 2 properties, 3 units, 1 occupied, 1 lease; collection rate and arrears exact | **Passed** (workflow) |
| Payment reversal keeps history | Reversed, not deleted | **Passed** (finance-test) |

### Maintenance

| Step | Expected | Actual |
|---|---|---|
| Create → assign (person or contractor, visit date) → in progress → resolved | Each step saved; a blocking issue takes a vacant unit off the market until resolved | **Passed** (workflow; assign also checked in the browser on a phone) |
| Invalid visit date | Refused | **Passed** (workflow) |

### 15. Company isolation

| Step | Expected | Actual |
|---|---|---|
| App: switching companies replaces everything in memory | Company B sees none of A | **Passed** (workflow) |
| App: demo company separate from the real company | No sample records in the real company and vice versa | **Passed** (smoke, workflow) |
| Feedback carries the company; Errors and Feedback only for admins | As stated | **Passed** (smoke, mocked); **Not run live** |
| **Database: A cannot read, write, invite into, change roles in, reset or file feedback into B** | All refused | **Not run** (60-check live test written) |
| **Database: signed-out requests get nothing** | Refused | **Not run** |
| **Database: suspended member and disabled company lose access** | Refused | **Not run** |
| **Database: pilot admin sees counts but not records** | As stated | **Not run** |

### 16. Persistence after refresh and logout

| Step | Expected | Actual |
|---|---|---|
| Refresh | Still signed in; data intact | **Passed** (smoke) |
| Sign out | Back to sign-in; no session or company data left in browser storage | **Passed** (smoke) |
| A colleague changes a record while my page is open (e.g. an administrator resolves a maintenance request a facility officer is viewing) | My page updates without a reload; my next save builds on their version | **Passed**: demo mode, two tabs (browser); cloud mode (smoke). Fixed after a pilot report: the page used to keep showing "Open" until reloaded. |

### 17. No regression

| Step | Expected | Actual |
|---|---|---|
| All earlier suites | Pass | **Passed** (`npm test`, 11/11) |
| Demo mode pages | All render without errors | **Passed** (16 pages) |
| Responsive | No overflow at 390, 768 and 1280 px | **Passed** (fit); cloud screens at 390 px **Passed** (smoke) |
| Roles | Restricted roles still blocked | **Passed** (role sweep) |

### Backups and recovery

| Step | Expected | Actual |
|---|---|---|
| Back up now → change → restore | Data back; "before restore" point kept; stale copies must reload | **Not run** (in the live test) |
| Export off-site → import → restore | Data back | **Not run** (in the live test) |
| Restore point holding another company's data | Refused | **Not run** (in the live test) |
| Build with a secret key, or with a secret in the output | Build stops; nothing published | **Passed** (run manually) |

## Problems found and fixed while testing

1. **Critical (database, fixed before any deployment).**
   - The team functions (`invite_member`, `set_member`, `cancel_invite`) compared a NULL role with `NOT IN`, which is not true in SQL. A user from another company would have passed the permission check and could have added themselves to any company.
   - All permission checks are now NULL-safe, and the live test has specific checks for this.
2. A save without a version number would have skipped the conflict check. It is now refused.
3. Restoring a backup didn't check that its data belonged to the company. It is now refused.
4. A password-reset link opened in a tab already running FIE showed "page not found". FIE now reloads and handles the link.
5. The local dev server would have served `.env.local`, which holds keys. It now refuses dotfiles and server folders.
6. Maintenance could not be assigned from the UI. "Assigned to" and "Visit" were added.
7. The Supabase default table grants were revoked explicitly, so the listed grants are the complete set.

## Known limitations

- Within-company role permissions are enforced by the app, not the database. See "Limits" in the operations guide.
- The cloud UI was tested against a mock of Supabase. The real Supabase behaviour (RLS, functions, email) is untested until the live run.
- Concurrent edits to the same company prompt a reload rather than merging.
- There's no online payment collection, by design.

## Regression checklist (before every pilot release)

- [ ] `npm test`: all suites pass
- [ ] `node tests/browser/cloud-smoke.mjs`: all checks pass
- [ ] `node tests/browser/pages.mjs http://127.0.0.1:4310/` (demo server running): every page has a heading, no errors
- [ ] `node tests/browser/fit.mjs <owner email> 390 '#/' '#/properties' …`: all ok
- [ ] If the SQL or the data access changed: `npm run test:cloud -- --dev`, all checks pass
- [ ] Manual, on dev:
  - [ ] sign in;
  - [ ] add property → unit → tenant and lease → payment → receipt;
  - [ ] send feedback;
  - [ ] demo company reset;
  - [ ] a second account in another company sees none of it.
- [ ] Back up now on pilot companies, then release (`pilot` branch)

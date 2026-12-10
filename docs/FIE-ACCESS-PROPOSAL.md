# FIE: registration approval, team roles and team sign-in (proposal)

Status: **approved and built (2026-12-10)** as `database/migrations/0003_access_and_sections.sql`, `api/access.js` and the app changes. Running the migration on each Supabase project is a separate, manual step (see FIE-PILOT-OPERATIONS.md).

## 1. What FIE already has (audit)

| Area | Today | Gap against the brief |
|---|---|---|
| Company isolation | Each company is one workspace in Supabase. RLS and checked functions stop anyone outside a company from reading or saving it. Live test: 59/59. | None for company-to-company isolation. |
| Who can open a company | Pilot admins add emails to `pilot_access`. Those people create companies themselves. | No request form, no approve/reject, no email to you. |
| Roles | Owner, Portfolio manager, Accounts, Administration, Facilities supervisor, Facility officer. Each role has a module access table (none / view / manage). | No CEO / Administrator / Assistant / Team member authority levels. |
| Who can add people | Owner and manager, by email invitation. | Assistants cannot add anyone; people without email cannot join. |
| **Permission enforcement** | **Module permissions are checked in the browser only.** The database lets any active member save the whole company workspace. | **A facility officer could, with developer tools, change finance records in their own company.** This must be fixed to meet the brief. |
| Sign-in | Email and password (Supabase Auth: bcrypt hashing, rate limits, expiring reset links). | No company, then name, then secret-code sign-in. |
| Audit log | Kept inside the workspace and written by the browser. | Administrative actions need a server-written log the browser cannot alter. |
| Suspension | Owners and managers can suspend members; pilot admins can suspend companies. | Fine; extend to the new levels. |

## 2. Proposed design

### Authority levels (new) and job roles (kept)

Two separate ideas:

- **Authority** says who can manage people: `ceo`, `administrator`, `assistant`, `member`.
- **Job role** keeps saying which modules someone can use (Accounts, Facilities and so on).

| Authority | Can add or manage | Cannot |
|---|---|---|
| Platform owner (you) | Approves or rejects companies, suspends companies, restores backups | Read company records (unchanged) |
| CEO (one or more per company, never zero) | Everyone in the company, including Administrators | Remove the last CEO |
| Administrator | Assistants and Team members | Add or change CEOs or other Administrators |
| Assistant | Team members | Change anyone's authority; give more access than they have |
| Team member | Nobody | Manage people |

Existing members are mapped as follows:
- Owner becomes CEO.
- Portfolio manager becomes Administrator.
- Administration becomes Assistant.
- Everyone else becomes Team member, keeping their job role.

### Backend permission enforcement (needed)

The company workspace is split into sections:
- `structure` (properties, units);
- `tenancy` (tenants, leases);
- `finance` (charges, payments, deposits, expenses);
- `maintenance`;
- `team` (team and settings).

Saving a section goes through `save_section()`, which checks on the server that the person's role has **manage** access to that section. Reading follows **view** access. Example: a facility officer can save maintenance but is refused on finance, even if they edit the request by hand.

### Registration and approval

1. **Registration page.** A public "Request access" page collects:
   - company name and city;
   - CEO's full name, email and phone;
   - approximate number of properties.

   It goes to a server endpoint `/api/register` with rate limiting and a spam trap. Nobody can write to the table directly.
2. **Email to you.** You get an email (needs an email service, see the decisions below). The request also appears in Pilot administration, on a new **Requests** tab.
3. **Approve.** The server creates the company and sends the CEO a Supabase invitation link that expires. The CEO sets their own password, so no password is ever emailed. They become the company's first CEO.
4. **Reject.** The request is marked rejected, with an optional reason. Nothing is created.

### Team members without email (company and name sign-in)

When a CEO, Administrator or Assistant adds someone (full name, job role, department, optional phone):
- The server creates a hidden sign-in account for them. Its internal address is random and never shown.
- It generates a **one-time setup code**: random, valid for 72 hours, shown once to the person who added them so they can hand it over. Only a hash is stored.
- On first sign-in, the person enters the setup code and then chooses their own **personal secret code**. Supabase stores that hashed (bcrypt). The setup code then stops working.

### Sign-in screens

1. **Company.** Enter the company's sign-in code or name (see decision 1).
2. **Name.** A searchable list of the company's active members, showing first name and last initial only. No emails, phone numbers or roles.
3. **Secret code.** Enter your personal code.
4. **Server check.** The server verifies:
   - company active;
   - member active;
   - attempts under the limit.

   Then it signs the person in and opens the pages their role allows.

Protection:
- **Lockout:** after 5 wrong codes, that person is locked for 15 minutes.
- **Lookup limits:** company lookups are limited per device and network.
- **Logging:** every failure is logged.
- **Hidden accounts:** the hidden sign-in addresses are never sent to the browser, so the lockout cannot be bypassed by going straight to Supabase.

### New and changed tables

| Table | New or changed | Purpose |
|---|---|---|
| `registration_requests` | new | Company requests: pending, approved or rejected; who reviewed it and when |
| `companies` | add `sign_in_code` (unique), `name_key` (unique, lower-case name) | Resolve a company name or code to one company ID |
| `company_members` | add `authority`, `department`, `phone`, `sign_in` (`email` or `code`), `locked_until`, `failed_attempts`; `email` becomes optional | Authority levels, team members without email, lockout |
| `member_setup_codes` | new | Hashed one-time setup codes with expiry and used-at |
| `auth_attempts` | new | Rate limiting for company lookup and sign-in |
| `admin_audit` | new | Server-written log of administrative actions. Never holds passwords, codes or tokens. |
| `workspace_sections` | new | The workspace split into sections, each with its own version |
| `pilot_access` | kept | Approved requests are added here automatically, so existing emails keep working |

## 3. Risks to existing data

| Risk | How it is handled |
|---|---|
| Splitting each workspace into sections could lose or misplace records | A full backup of every workspace is taken in the same transaction. The original `workspaces.data` stays untouched for 30 days. The split is checked record by record (counts per collection must match) or the migration rolls back. |
| Role mapping changes what someone can do | Module access stays exactly as today; only authority is added. Owners keep full control as CEOs. |
| People signed in during the change | Their next save is refused with "reload"; nothing is lost. |
| Hidden sign-in accounts used directly | The addresses are random and never exposed; the codes are bcrypt-hashed by Supabase. |
| Company names that clash ("Sankofa Homes" twice) | Names are unique among active companies, and each company also gets a unique sign-in code. |

Today the database holds one account and one demo company, so the real-world risk is small. The safeguards above are for the pilot companies that follow.

## 4. Build order

1. Migration `0003`: tables, backup, section split, role mapping. Tested on fie-dev with the live isolation suite extended.
2. Registration form, `/api/register`, Requests tab, approve and reject, CEO invitation.
3. Authority levels in Team pages and the server functions.
4. Adding team members without email, and setup codes.
5. Company, name and secret-code sign-in, with lockout.
6. Section saving with server permission checks (finance refused to facility officers, and so on).
7. Full end-to-end test of the 12-step workflow in the brief, plus updated docs.

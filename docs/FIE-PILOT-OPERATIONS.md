# FIE pilot operations

This is for the person running the pilot. It covers setup, accounts, monitoring, backups and restores, deploying updates, handling bugs, and cutting off access.

## How the pilot is put together

```
Browser (FIE app: HTML/CSS/JS, no secrets)
   │  sign-in token (anon key + user JWT)
   ▼
Supabase project                      Vercel
 ├─ Auth (email + password)            ├─ static app (dist/)
 ├─ companies, members, invites        ├─ /env.js (public settings only)
 ├─ workspaces (one per company)       └─ /api/invite (server function: holds
 ├─ feedback, app_events                    the service-role key, sends invitations)
 ├─ workspace_backups (restore points)
 └─ Row Level Security + checked functions
```

- **Company isolation is enforced by the database.**
  - Every read and write goes through Row Level Security policies, or through functions that check membership first.
  - The browser never holds a key that can bypass them.
- **Within a company**, what each role can see and do (e.g. a facility officer only sees their properties) is enforced by the app's service layer.
  - That's fine for a pilot of trusted staff.
  - It is a known limitation, listed under "Limits" below.
- **Each company's records are one document (`workspaces.data`).**
  - Saves are versioned: if two people save the same company at the same moment, the second is asked to reload instead of overwriting.
- **Pilot admins see counts, not records.**
  - The admin overview reports numbers of properties, tenants and so on, plus sign-ins and errors.
  - Admins can't read a company's tenants or payments unless they are also a member of that company.

## Environments

| | Development | Pilot | Production (later) |
|---|---|---|---|
| Supabase project | `fie-dev` | `fie-pilot` | `fie-prod` |
| Vercel project | `fie-dev` (deploys `main`) | `fie-pilot` (deploys **only** `pilot`) | separate |
| `FIE_ENVIRONMENT` | `development` | `pilot` | `production` |
| `FIE_DATA_SOURCE` | `cloud` (or `demo`) | `cloud` (the build refuses `demo`) | `cloud` |
| Who uses it | you, test accounts | the five pilot managers | — |

The current public demo site (the existing Vercel project, demo data in the browser) is unchanged. It needs no Supabase.

### One-time setup

**1. Supabase: two projects** (`fie-dev`, `fie-pilot`), region closest to Ghana, e.g. `eu-west` / Frankfurt.

In each project:

1. **SQL editor** (role: **postgres**): run each file in `database/migrations/` in order (`0001_…`, `0002_…`, `0003_access_and_sections.sql`, `0004_member_removal_and_session_cutoff.sql`, `0005_demo_closed_once_company_exists.sql`, `0006_demo_closed_for_everyone_with_a_company.sql`, `0007_leadership_and_role_permissions.sql`, `0008_member_access.sql`, `0009_setup_links_and_ceo_prices.sql`, `0010_platform_owner_appoints_ceo.sql`, `0011_platform_owner_separate_account.sql`, `0012_administration_console.sql`, `0013_hostel_gender_access.sql`), each whole file, once. Create the developer account (step 2) before running 0011.
2. **Create the developer (platform owner) account:** `npm run setup-admin`, with an email that is **not** in any company (for example `yourname+fie@gmail.com`; Gmail delivers it to the same inbox). The platform owner is a separate account from every company: an account that belongs to a company never gets the FIE Console, even if it is on the admin list (migration 0011). Your own company uses your normal account, as its CEO.
. **Authentication → Providers → Email:** enabled. **Authentication → Sign In / Providers:** turn **off** "Allow new users to sign up" on the **pilot** project, so people can only join by invitation.
4. **Authentication → URL configuration:** set Site URL to the pilot address (e.g. `https://fie-pilot.vercel.app`), and add it to Redirect URLs.
5. **Authentication → Emails → SMTP:** connect a real sender (Resend, Postmark, Brevo, Amazon SES…).
   - Supabase's built-in email only delivers to your own project team. Without custom SMTP, invitations and password resets **will not reach testers**.
   - Optionally edit the Invite and Reset Password templates to say "FIE".
6. **Settings → API:** copy the project URL, the **anon / publishable** key and the **service_role / secret** key.

**2. Vercel: a new project `fie-pilot`** from the same GitHub repository.

- **Production branch:** `pilot`.
- **Environment variables:**

  | Name | Value |
  |---|---|
  | `FIE_ENVIRONMENT` | `pilot` |
  | `FIE_DATA_SOURCE` | `cloud` |
  | `SUPABASE_URL` | pilot project URL |
  | `SUPABASE_ANON_KEY` | pilot **anon / publishable** key |
  | `SUPABASE_SERVICE_ROLE_KEY` | pilot **service_role** key (server function only) |
  | `FIE_SITE_URL` | `https://<pilot address>` |
  | `FIE_DEPLOY_BRANCH` | `pilot` |
  | `RESEND_API_KEY` | Resend API key (**secret**): emails you when a company asks to join |
  | `FIE_OWNER_EMAIL` | where those emails go (config). If unset, every pilot admin's email is used |
  | `RESEND_FROM` | optional sender, e.g. `FIE <hello@yourdomain>` (needs a verified domain in Resend). Default: Resend's test sender, which only delivers to your own Resend account email |

- Do the same for `fie-dev` with the dev values, `FIE_ENVIRONMENT=development` and `FIE_DEPLOY_BRANCH=main`.

Safety built into the build (`scripts/build.mjs`):

- **The build stops, and nothing is deployed, if:**
  - `SUPABASE_ANON_KEY` is actually a secret key;
  - cloud mode is missing its URL or key;
  - pilot or production would run on demo data;
  - any server secret string appears anywhere in the files to be published.
- `scripts/vercel-ignore.mjs` skips every push that isn't on `FIE_DEPLOY_BRANCH`. Work on `main` therefore never reaches pilot testers.
- `/env.js` contains only the environment name, the project URL and the anon key, all of which are public by design.

**3. Local development.** Create `.env.local` (git-ignored; the dev server refuses to serve dotfiles):

```
FIE_DATA_SOURCE=cloud
SUPABASE_URL=https://<fie-dev>.supabase.co
SUPABASE_ANON_KEY=<dev anon key>
SUPABASE_SERVICE_ROLE_KEY=<dev service key>   # only for invitations, tests and backups on this machine
PILOT_SUPABASE_URL=https://<fie-pilot>.supabase.co   # lets the isolation test refuse to run against the pilot
```

`npm start` then serves the app at http://localhost:4310 in cloud mode against **dev**. Delete or comment out `FIE_DATA_SOURCE` to go back to the in-browser demo.

## Before the pilot opens: the go/no-go checks

Run all of these against **dev**, then deploy to pilot:

1. `npm test`: all suites pass (business rules, finance integrity, permissions, the pilot workflow).
2. `npm run test:cloud -- --dev`: the live cross-company isolation test against the dev project. **Every check must pass.** It creates throwaway `…@example.com` users and deletes them afterwards.
3. `node tests/browser/cloud-smoke.mjs`: the cloud UI end to end in Chrome (sign-in, onboarding, saving, feedback, conflicts, demo company, admin, password recovery, phone widths).
4. A manual run-through on the dev site with two accounts in two different companies:
   - each sees only their own records;
   - invite a team member;
   - send feedback;
   - reset the demo company.
5. Run the migration on **pilot**, make yourself admin there, and then:
   - deploy (see "Deploying updates");
   - sign in;
   - create a company;
   - add one property;
   - **FIE Console → Companies → Backups → Back up now**;
   - restore it.

Don't invite testers until all five pass.

## Accounts

**New companies are approved, never self-made** (migration 0003).

1. A company's CEO presses **Request access for your company** on the sign-in screen (or, if already signed in, under their name → Set up your company).
2. You get an email (Resend), and the request waits in **FIE Console → Requests**.
3. **Approve** (you can correct the company name) or **Reject**.
   - Approving creates the company and makes the requester its **CEO**.
   - New email: Supabase sends them an invitation to set a password. Existing account: the company appears at their next sign-in.
   - If the invitation email can't be sent, the approval screen shows a one-time link to pass on yourself.
4. Two companies can't share a name (case and punctuation ignored): team members find their company by name.

Only pilot admins can create a real company directly. The **Access list** now only allows a person to open a demo company. Once someone belongs to a real company, the demo is closed to them (the database refuses it, migrations 0005–0006). This includes the platform owner: someone who runs a company is treated as its CEO.

**Levels inside a company** (set in Team & access, enforced by the database):

| Level | Can add or change | Notes |
|---|---|---|
| CEO | everyone | Always has the Owner job role. A company always keeps an active CEO. Changes what any job role can do. |
| Leadership | Administrators, Assistants and Team members | Only a CEO makes someone Leadership. Changes what job roles can do, except their own role and never above it. |
| Administrator | Assistants and Team members | |
| Assistant | Team members | |
| Team member | nobody | |

Nobody but a CEO can give a job role with more module access than their own. Nobody can change their own level.

**What each job role can do** is set per company: Team & access → Job roles → **Edit what they can do** (CEOs and Leadership). The Owner role always keeps full access, and **Reset to FIE's defaults** undoes a change. The database applies the company's settings on every read and save (migration 0007), so a role that loses finance stops receiving finance records at all.

**One person's access** can differ from their job role: their page → **Edit what … can do** (CEOs for anyone but themselves and Owners; Leadership for people below them, never above their own access). Only the differences are stored, on the person's team record; **Use the job role's access** removes them. Enforced by the database (migration 0008); an Assistant can edit the team but not anyone's access.

**Prices are CEO-only.** Unit rents and variant prices (rent, top of range, how often) can be set or changed only by a CEO. Other people can still add and edit properties, floors, variants and units: a new variant starts unpriced and a new unit takes its variant's price (or 0). Enforced by the database (migration 0009); the form shows the price fields locked with a note. Lease rents are not affected.

**Platform owner, PIN team members:** The FIE Console shows **New setup link** for anyone who signs in with a PIN (and **Reset link** for email accounts). The new link replaces the old one and signs that person out of their devices; it is audited.

**If a company's only CEO dies or can no longer act.** Inside the company, only a CEO can make someone a CEO, so with no CEO left nobody there can. The platform owner can:
1. Get proof first (for example a death certificate, or a letter from the family or the board) and agree with them who becomes CEO.
2. FIE Console → Companies → the company → **Make CEO** next to that person. Write the reason and what proof you saw: it goes into the company's audit log with your name (migration 0010).
3. If the old CEO's account should no longer sign in, press **Suspend** next to them. Nothing they did is changed or deleted.
4. Advice for every company: keep two CEOs (for example a co-owner), so this is never needed.

**Team members without email** sign in with **company name → their name → 6-digit PIN**.

- Whoever adds them gets a one-time **setup link with a QR code** (valid 3 days, works once). In person, the team member scans the QR with their phone camera; otherwise the manager sends the link in a direct message. It opens on "Hi Yaw, choose your PIN": nothing else to type.
- A typed **setup code** (`ABCD-2345`) is shown too, for anyone who can't scan or open links. FIE never emails codes or links, and stores codes only as a hash.
- Easy PINs (123456, 111111…) are refused.
- 5 wrong PINs lock the account for 15 minutes; the third lock lasts until a manager presses **Unlock** on their page.
- **Forgotten PIN, or someone else used the link:** **New setup link** on their page. The old PIN and old link stop working, and anyone signed in as them is signed out at once, on every device.
- **Remove** (on their page): CEOs can remove anyone but themselves; Administrators can remove Assistants and Team members. Access ends at once and a PIN member's sign-in is locked for good. Nothing they did is changed or deleted: their records, feedback and activity entries stay, with their name on them. **Suspend** is the reversible alternative.
- **Devices:** on their own (or company-issued) phone, FIE remembers them, so next time it's PIN only. On a device several people use, they tick **This is a shared device**: FIE then remembers nobody, and signs out when the browser is closed or after 15 minutes without use.
- The sign-in list shows first name and last initial only (plus department if two match). It shows no emails, phone numbers or roles.

People with email (usually CEOs and administrators) still sign in with email and password.

**Forgotten password (email users).** "Forgot password?" sends a reset email. Until Supabase sends email through your own domain (see Authentication → Emails → SMTP), those emails don't reach people outside your Supabase team. Instead, a manager opens the person's page → **Password reset link**, or for a CEO you use FIE Console → Companies → **Reset link**, and sends it to them privately. The link works once, expires after about an hour, and making it is written to the audit log.

**Until FIE has its own email domain** (`FIE_AUTH_EMAILS` not set):
- Approving a registration shows you a one-time link for the new CEO (they choose their password with it). Send it privately. If it expires, use FIE Console → Companies → **Reset link**.
- Adding a pilot participant shows the same kind of link.
- Managers can't invite *new* people by email: FIE asks them to use PIN sign-in (setup link / QR) instead. People who already have an FIE account can still be added by email.
- When the domain is set up in Supabase (Authentication → Emails → SMTP, e.g. with Resend), add `FIE_AUTH_EMAILS` = `on` in Vercel (config) and redeploy: invitations are then emailed.

**Disable access:**

| To stop… | Do this | Effect |
|---|---|---|
| one person in one company | FIE Console → Companies → **Suspend** next to them (or the company owner does it in Team & access) | They can't open that company; nothing is deleted. **Reactivate** reverses it. |
| a whole company | Companies → **Disable** | Nobody can open it until enabled; data kept. |
| a participant opening demo companies | FIE Console → Access list → **Disable** | Existing companies unaffected. |
| a person entirely | Supabase → Authentication → Users → the user → **Ban** (or delete) | Ends all sign-ins. |

Signed-in sessions refresh hourly, so a suspension takes effect at the person's next save, or within the hour.

## Monitoring

**FIE Console** (the developer's dashboard) is at **/admin** (e.g. `https://propertymanagementos-alpha.vercel.app/admin`), with its own developer sign-in. The developer account opening the main address is taken there; a company account opening /admin is refused. Nobody in a company can open it, CEOs included. It shows **Administration**, with these sections:

- **Dashboard:** totals (companies, people, sign-ins, requests, new feedback, errors), what needs your attention (requests waiting, new feedback, errors, disabled companies, companies with no active CEO), recent activity and every company at a glance.
- **Requests:** companies asking to join; approve or reject.
- **Companies:** search and filter (active, disabled, demos). For each company: its size, last change, sign-ins and errors in the last 7 days, its people and their status, and:
  - **Rename** (the name staff type to sign in; must stay unique; recorded);
  - **History:** invitations not yet accepted and everything recorded in that company;
  - **Export data:** downloads the whole company as one file. A reason is required and is written to the company's history, which its CEO can see. The file holds personal information: keep it safe and delete it when done;
  - **Backups**, **Disable / Enable**, and per person **Reset link / New setup link**, **Make CEO**, **Suspend / Reactivate**.
- **People:** everyone in every company, searchable by name, email or company, filterable (CEOs, suspended, locked out, PIN or email sign-in), with the same actions.
- **Activity log:** every sensitive action (people added, changed or removed, links made, CEOs appointed, companies renamed, disabled or exported, backups, requests, developers), with who did it and when, by company and kind. Entries can't be edited or deleted, and never hold passwords, PINs or tokens.
- **Access list:** who may sign in and explore the demo before their company is approved.
- **Feedback:** every message, with company, person, type, area, page, app version, and a status (new → reviewing → planned → fixed → closed).
- **Errors:** errors from testers' browsers, failed saves and save conflicts, with page and version. The app reports at most 30 events per browser session, and never sends record contents, passwords or tokens.
- **Developers:** who can open the FIE Console. **Add a developer** by email: an existing account just signs in at /admin; a new one gets a one-time link to choose a password (send it privately). An email that belongs to a company is refused. You can't remove yourself, and the last developer can't be removed. Adding and removing are recorded. Keeping a second trusted developer means someone can still help your clients if you can't.

Suggested routine:

- **Daily:** check Feedback and Errors.
- **Weekly:** check Companies, looking for anyone who hasn't signed in or has a rising error count.

## Backups and restores

There are three layers:

1. **Automatic restore points**, inside the database.
   - Before a company's data changes, at most every 6 hours, the previous version is kept in `workspace_backups`.
   - Automatic points are kept for 30 days. Demo companies are excluded.
2. **Manual restore points.** Use FIE Console → Companies → Backups → **Back up now**. Do this before every deployment.
3. **Off-site copies** on your computer:
   ```
   node scripts/backup.mjs export        # uses SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY from .env.local
   ```
   - This writes `backups/fie-<project>-<time>.json` (git-ignored) and reads it back to check it.
   - It contains tenants' personal data. Store it encrypted, e.g. an encrypted disk or a password-protected archive, and delete old copies after the pilot.
   - Run it weekly, and before risky changes. Point `.env.local` at the pilot project's URL and key while you do.

**One company's copy from the Console.** FIE Console → Companies → Backups → **Download a copy** saves that company's whole workspace as a file (recorded in its history). Keep it on your computer or a private drive. To put it back: `node scripts/backup.mjs import <that file> <companyId>`, then restore the new "Imported" point from the Console.

Supabase's own daily database backups (paid plans) are a fourth layer for disasters.

**To restore a company:**

1. FIE Console → Companies → the company → **Backups**.
2. Choose the restore point and press **Restore**.
3. The current data is saved as a "before restore" point first, so a restore can itself be undone.
4. Tell the company's users to reload. Anyone still on an older copy is asked to reload; they can't overwrite the restored data.

**To restore from an off-site copy:**

```
node scripts/backup.mjs import backups/<file>.json <companyId>
```

- This adds the copy as a restore point (reason "imported"). Then restore it as above.
- The database refuses to restore a copy into a company it doesn't belong to.
- The company must still exist. To recreate a deleted company, ask a developer.

The recovery path is covered by the live isolation test: it backs up, changes data, restores, and imports and restores an off-site copy. Practise it once on dev before the pilot.

## Deploying updates

1. Work happens on `main`, which deploys to **dev** only.
2. On dev:
   - `npm test`;
   - `node tests/browser/cloud-smoke.mjs`;
   - if the database or permissions changed, `npm run test:cloud -- --dev`;
   - a manual check of what changed.
3. If there's a database change, add a **new** file `database/migrations/000N_<what>.sql`. Never edit one that has been run.
   - Wrap it in `begin;` … `commit;`, so it applies completely or not at all.
   - Include `insert into public.fie_migrations (name) values ('000N_<what>');`. The name is unique, so a second run fails and changes nothing.
   - Run it on dev, test, then run it on pilot **immediately before** deploying the app that needs it.
   - 0003 is a hard switch: after it, the previous app version can't save (it is asked to reload), and the new app can't work without it. Run it and deploy within a few minutes of each other.
   - Check what has been run with `select * from fie_migrations order by applied_at;`.
4. In the FIE Console, use **Back up now** for any company that matters.
5. Release to pilot:
   ```
   git checkout pilot && git merge --ff-only main && git push && git checkout main
   ```
   Vercel builds `pilot`. Check the build log for `FIE build: pilot, data source cloud`.
6. Sign in to the pilot site, open your test company and confirm the version under Settings → About.
7. **Roll back** if something is wrong: in Vercel → fie-pilot → Deployments, **Promote** the previous deployment. If a migration is involved, a developer writes a follow-up migration; don't undo it by hand.

Testers get the new version when they reload. Cached app files are revalidated on every load, and `env.js` is never cached.

## Handling bugs

1. A tester reports through **Send feedback**, or an error appears under **Errors**.
2. Set the feedback to **reviewing**, and reproduce it on dev, using the demo company or a test company.
3. Decide:
   - **Data wrong for one company:** restore a recent restore point if that's the quickest safe fix. Otherwise fix it forward.
   - **Security or isolation problem:** disable the affected company or companies immediately, then investigate. Tell affected testers.
   - **Otherwise:** fix it on `main`, test, and release (see above).
4. Set the feedback to **fixed** when the release is live, and tell the tester.

## Limits to keep in mind during the pilot

- **Within-company permissions are enforced by the app, not the database.**
  - A technically skilled member of a company could read that company's whole workspace, including properties not assigned to them, using browser tools.
  - They can never reach another company.
- **Payments are recorded, not processed.** There's no Paystack, Hubtel or mobile-money collection, and nothing claims money was received unless a person records it.
- **Edits are one company document.** Two people saving the same company within the same second causes one of them to reload and repeat their last change. That's fine for small teams; a move to per-record tables comes before wider launch.
- **Files** (photos and attachments):
  - Images are resized in the browser and stored inside the company workspace (up to six per unit).
  - There's no separate file storage or virus scanning yet.
  - Ask testers not to upload ID documents.
- **Password-reset and invitation email** depend on the SMTP provider you configure.
- **Audit history** (who did what, with role and time) is kept per company in the workspace and shown in the app. A tester with technical skill and an owner role could alter their own company's history; a database-level audit table is a later step.

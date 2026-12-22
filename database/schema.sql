-- ============================================================================
-- FIE (formerly EstateOS) — DRAFT Supabase (PostgreSQL) schema
-- Status: design draft for a later phase. NOT applied to any database yet.
-- Updated for Phase 2: archiving, rent frequency, room details, photos and
-- units placed directly under a property (no building / floor).
-- Updated for Phase 3: tenant profiles, the lease lifecycle (upcoming, notice,
-- renewal, early termination, cancellation) and a database-level guarantee
-- that two leases never overlap on the same unit.
-- Updated for Phase 4: the financial ledger — rent charges and adjustments,
-- payments split into allocation records, receipts, unapplied credit,
-- security deposits and their movements, expenses, arrears follow-ups,
-- per-organisation reference sequences and an append-only audit log.
-- Money is stored as integer minor units (pesewas / cents), never floats.
--
-- Mirrors the shape of the Phase 1 demonstration data (js/data/generate.js)
-- so js/services/repository.js can be re-implemented against Supabase
-- without changing the UI.
--
-- Multi-tenancy: every business row carries organisation_id and is protected
-- by Row Level Security. Users only see organisations they are members of.
-- ============================================================================

create extension if not exists "pgcrypto";
create extension if not exists "btree_gist";   -- uuid equality inside the lease exclusion constraint

-- ---------------------------------------------------------------------------
-- Organisations & membership
-- ---------------------------------------------------------------------------
create table organisations (
  id            uuid primary key default gen_random_uuid(),
  name          text not null,
  short_name    text,
  plan          text not null default 'starter',
  city          text,
  currency      char(3) not null default 'GHS',   -- e.g. 'USD' for clients that price in dollars
  address       text,
  phone         text,
  email         text,
  website       text,
  logo_path     text,                            -- Storage object path
  created_at    timestamptz not null default now()
);

-- Team roles (js/data/team.js ROLES mirrors this). 'accountant' and 'viewer'
-- are kept for older rows; new accounts use the others.
create type member_role as enum (
  'owner', 'manager', 'accountant', 'viewer',
  'accounts', 'administration', 'facilities_lead', 'facility_officer'
);
-- Property clearance: every property, or only those in member_properties.
create type member_scope as enum ('all', 'assigned');
create type member_status as enum ('active', 'suspended');

create table organisation_members (
  organisation_id uuid not null references organisations(id) on delete cascade,
  user_id         uuid not null references auth.users(id) on delete cascade,
  role            member_role not null default 'viewer',
  scope           member_scope not null default 'all',
  status          member_status not null default 'active',
  job_title       text,
  team_group      text,                       -- leadership | administration | facilities | other
  created_at      timestamptz not null default now(),
  created_by      uuid references auth.users(id),
  primary key (organisation_id, user_id),
  -- Owners and portfolio managers always see every property.
  check (scope = 'all' or role not in ('owner', 'manager'))
);

-- The properties a member with scope 'assigned' is in charge of.
create table member_properties (
  organisation_id uuid not null,
  user_id         uuid not null,
  property_id     uuid not null,              -- FK added after properties exists (below)
  assigned_at     timestamptz not null default now(),
  assigned_by     uuid references auth.users(id),
  primary key (organisation_id, user_id, property_id),
  foreign key (organisation_id, user_id) references organisation_members(organisation_id, user_id) on delete cascade
);

-- Helper used by every RLS policy. Suspended members are not members.
create or replace function is_org_member(org uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from organisation_members m
    where m.organisation_id = org and m.user_id = auth.uid() and m.status = 'active'
  );
$$;

create or replace function has_org_role(org uuid, roles member_role[])
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from organisation_members m
    where m.organisation_id = org and m.user_id = auth.uid() and m.role = any(roles)
      and m.status = 'active'
  );
$$;

-- Clearance: may the signed-in member see this property? (scope 'all', or
-- the property is in member_properties). Used by the property-scoped
-- policies below, so a facility officer reads only their properties' rows.
create or replace function can_access_property(org uuid, property uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from organisation_members m
    where m.organisation_id = org and m.user_id = auth.uid() and m.status = 'active'
      and (m.scope = 'all' or exists (
        select 1 from member_properties mp
        where mp.organisation_id = org and mp.user_id = m.user_id and mp.property_id = property
      ))
  );
$$;

-- Module access per role ('none' | 'view' | 'manage'), the same table as
-- js/data/team.js. member_can(org, 'finance', 'manage') guards money RPCs,
-- member_can(org, 'maintenance', 'manage') maintenance writes, and so on.
-- (Parameters are named p_* on purpose: in a SQL function a column with the
-- same name as a parameter wins, so `a.module = module` compared the column
-- with itself and every module check passed.)
create or replace function member_can(p_org uuid, p_module text, p_level text default 'view')
returns boolean language sql stable security definer set search_path = public as $$
  with r as (
    select m.role from organisation_members m
    where m.organisation_id = p_org and m.user_id = auth.uid() and m.status = 'active'
  ), access(role, module, lvl) as (values
    ('owner','*',2), ('manager','*',2),
    ('accounts','overview',1), ('accounts','properties',1), ('accounts','tenants',1), ('accounts','leases',1),
    ('accounts','maintenance',1), ('accounts','finance',2), ('accounts','reports',1),
    ('administration','overview',1), ('administration','properties',1), ('administration','tenants',2),
    ('administration','leases',2), ('administration','maintenance',2), ('administration','finance',1),
    ('facilities_lead','overview',1), ('facilities_lead','properties',1), ('facilities_lead','tenants',1), ('facilities_lead','maintenance',2),
    ('facility_officer','overview',1), ('facility_officer','properties',1), ('facility_officer','tenants',1), ('facility_officer','maintenance',2),
    ('accountant','finance',2), ('viewer','overview',1)
  )
  select exists (
    select 1 from r join access a on a.role = r.role::text and (a.module = p_module or a.module = '*')
    where a.lvl >= case p_level when 'manage' then 2 else 1 end
  );
$$;

-- ---------------------------------------------------------------------------
-- Physical hierarchy: property → building → floor → unit
-- ---------------------------------------------------------------------------
create type property_type as enum ('house', 'apartments', 'commercial', 'rooms', 'townhouses', 'mixed');
-- JS uses camelCase keys (selfContained, chamberHall); the adapter maps them.
create type unit_type as enum ('apartment', 'room', 'self_contained', 'chamber_hall', 'house', 'office', 'shop', 'storage');
create type rent_frequency as enum ('daily', 'monthly', 'quarterly', 'biannual', 'annual', 'academic');
create type furnishing as enum ('unfurnished', 'semi', 'furnished');
create type ownership_type as enum ('company', 'landlord', 'joint');
create type unit_status as enum ('occupied', 'vacant', 'maintenance', 'reserved');
create type hostel_gender as enum ('female', 'male', 'mixed');  -- who a hostel or room is for (pink / blue / grey)

create table properties (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null references organisations(id) on delete cascade,
  code             text not null,
  name             text not null,
  type             property_type not null,
  address          text not null,
  area             text,
  city             text not null,
  region           text,
  digital_address  text,              -- GhanaPostGPS
  image_path       text,              -- Supabase Storage object path
  year_built       int,
  owner_name       text,
  manager_user_id  uuid references auth.users(id),
  land_size_acres  numeric(8, 2),
  amenities        text[] not null default '{}',
  description      text,
  ownership_type   ownership_type not null default 'company',
  owner_phone      text,
  owner_email      text,
  management_fee_pct numeric(5, 2) check (management_fee_pct between 0 and 50),
  parking_spaces   int check (parking_spaces >= 0),
  gender           hostel_gender,     -- hostels only: girls, boys or mixed
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  archived_at      timestamptz,       -- null = active
  unique (organisation_id, code)
);

create table buildings (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null references organisations(id) on delete cascade,
  property_id      uuid not null references properties(id) on delete cascade,
  code             text not null,
  name             text not null,
  description      text,
  archived_at      timestamptz,
  archived_with    uuid               -- set when archived as part of a parent
);
-- Codes only need to be unique among live buildings.
create unique index buildings_live_code on buildings (property_id, code) where archived_at is null;

create table floors (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null references organisations(id) on delete cascade,
  building_id      uuid not null references buildings(id) on delete cascade,
  level            int not null,
  name             text not null,
  archived_at      timestamptz,
  archived_with    uuid
);
create unique index floors_live_level on floors (building_id, level) where archived_at is null;

-- A variant is a unit type a property offers (e.g. "3-bedroom apartment"):
-- one specification and asking price that many units copy.
create table unit_variants (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null references organisations(id) on delete cascade,
  property_id      uuid not null references properties(id) on delete cascade,
  name             text not null,
  unit_type        unit_type not null,
  bedrooms         int check (bedrooms >= 0),
  bathrooms        numeric(3, 1) check (bathrooms >= 0 and bathrooms * 2 = floor(bathrooms * 2)),  -- halves allowed
  size_sqm         numeric(8, 2),
  rent             numeric(12, 2) check (rent >= 0),                -- null = price on request
  rent_max         numeric(12, 2) check (rent_max >= rent),         -- top of a published range
  rent_frequency   rent_frequency not null default 'monthly',
  furnishing       furnishing not null default 'unfurnished',
  amenities        text[] not null default '{}',
  image_paths      text[] not null default '{}',
  description      text,
  created_at       timestamptz not null default now(),
  archived_at      timestamptz
);
create unique index unit_variants_live_name on unit_variants (property_id, lower(name)) where archived_at is null;

create table units (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null references organisations(id) on delete cascade,
  property_id      uuid not null references properties(id) on delete cascade,
  -- Both null = a room directly under the property (no buildings or floors).
  building_id      uuid references buildings(id) on delete cascade,
  floor_id         uuid references floors(id) on delete cascade,
  variant_id       uuid references unit_variants(id) on delete set null,  -- archiving a variant leaves units as they are
  label            text not null,
  type             unit_type not null,
  bedrooms         int,
  bathrooms        numeric(3, 1),
  size_sqm         numeric(8, 2),
  rent             numeric(12, 2) not null check (rent >= 0),  -- per rent_frequency period, organisation currency
  rent_frequency   rent_frequency not null default 'monthly',
  status           unit_status not null default 'vacant',      -- 'occupied' is set by leases only
  furnishing       furnishing not null default 'unfurnished',
  amenities        text[] not null default '{}',
  image_paths      text[] not null default '{}',               -- Storage object paths
  description      text,
  gender           hostel_gender,     -- hostel rooms: own setting; null follows the property
  created_at       timestamptz not null default now(),
  archived_at      timestamptz,
  archived_with    uuid,
  check ((building_id is null) = (floor_id is null))
);
create unique index units_live_label on units (property_id, lower(label)) where archived_at is null;

-- ---------------------------------------------------------------------------
-- Tenants, leases, rent
-- ---------------------------------------------------------------------------
create type tenant_type as enum ('individual', 'company');
create type tenant_id_type as enum ('ghana_card', 'passport', 'voter_id', 'drivers_licence', 'business_registration');

-- A tenant is a person or company. They are never deleted: archived_at hides
-- them once they have no current or upcoming lease. Where they live comes
-- from their leases, not from columns here.
create table tenants (
  id                  uuid primary key default gen_random_uuid(),
  organisation_id     uuid not null references organisations(id) on delete cascade,
  type                tenant_type not null default 'individual',
  name                text not null check (length(trim(name)) >= 2),
  contact_name        text,               -- company tenants: the person to call
  phone               text not null,
  alt_phone           text,
  email               text,
  id_type             tenant_id_type,
  id_number           text,               -- sensitive: restrict via column privileges
  occupation          text,
  employer            text,
  nationality         text,
  postal_address      text,
  emergency_name      text,
  emergency_phone     text,
  emergency_relation  text,
  notes               text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  archived_at         timestamptz,
  check (id_type <> 'ghana_card' or id_number is null or id_number ~ '^GHA-[0-9]{9}-[0-9]$')
);
create unique index tenants_phone_per_org on tenants (organisation_id, phone);
create unique index tenants_email_per_org on tenants (organisation_id, lower(email)) where email is not null;

-- Lease status is NOT stored: it is derived from the dates, exactly as
-- js/services/metrics.js#leaseStatus does (expose it through a view):
--   terminated_on < start_date      → cancelled
--   terminated_on < today           → terminated   (≥ today → notice)
--   start_date > today              → upcoming
--   end_date < today                → renewed (renewed_to_id set) or expired
--   end_date within 60 days         → expiring
--   otherwise                       → active
-- Rows are never deleted; ended leases are the tenancy history.
create table leases (
  id                  uuid primary key default gen_random_uuid(),
  organisation_id     uuid not null references organisations(id) on delete cascade,
  property_id         uuid not null references properties(id) on delete restrict,
  unit_id             uuid not null references units(id) on delete restrict,
  tenant_id           uuid not null references tenants(id) on delete restrict,
  start_date          date not null,
  end_date            date not null check (end_date >= start_date),   -- last day of the agreed term
  term_months         int,
  rent                numeric(12, 2) not null check (rent > 0),
  rent_frequency      text not null default 'monthly',                 -- daily | weekly | monthly | quarterly | biannual | annual
  payment_day         smallint not null default 1 check (payment_day between 1 and 28),
  deposit             numeric(12, 2) not null default 0 check (deposit >= 0),
  reference           text,                                            -- LSE-000123, unique per organisation
  billing_from        date,                                            -- first day the ledger bills (earlier rent settled outside FIE)
  terminated_on       date,                                            -- last day when ended early; < start_date = cancelled
  termination_reason  text,
  termination_notes   text,
  deposit_returned    numeric(12, 2) check (deposit_returned >= 0),
  renewed_from_id     uuid references leases(id) on delete restrict,
  renewed_to_id       uuid references leases(id) on delete restrict,
  notes               text,
  created_by          uuid references auth.users(id),
  created_at          timestamptz not null default now(),
  -- Occupied days: start → (terminated_on or end_date). Cancelled leases occupy nothing.
  occupied            daterange generated always as (
                        case when terminated_on is not null and terminated_on < start_date then 'empty'::daterange
                             else daterange(start_date, coalesce(terminated_on, end_date), '[]') end
                      ) stored,
  -- The guarantee behind "two leases can't hold the same unit at once":
  exclude using gist (unit_id with =, occupied with &&)
);
create unique index leases_one_renewal on leases (renewed_from_id) where renewed_from_id is not null
  and (terminated_on is null or terminated_on >= start_date);

-- ---------------------------------------------------------------------------
-- Financial ledger (Phase 4)
--
-- Balances are never stored. A charge's paid amount is the sum of its live
-- allocations; its amount due is amount_minor + its adjustments; status
-- (upcoming / unpaid / partial / paid / overdue / cancelled) is derived as in
-- js/services/ledger.js#chargeState. Expose them through views.
--
-- Writes: the browser has NO insert/update/delete rights on these tables.
-- Every money write is a SECURITY DEFINER function (RPC) that checks the
-- caller's role, checks that every referenced row belongs to the same
-- organisation, validates amounts, and writes the record, its allocations
-- and its audit entry in ONE transaction. Mirrors js/services/financeService.js.
-- The service-role key is never used in the frontend.
-- ---------------------------------------------------------------------------

create type charge_kind as enum ('rent', 'other');
create type payment_method as enum ('cash', 'bank_transfer', 'mobile_money', 'cheque', 'card', 'other');
create type momo_network as enum ('mtn', 'telecel', 'airteltigo');
create type payment_status as enum ('confirmed', 'reversed');
-- 'manual': recorded by staff from money already received. A future online
-- gateway adds 'pending' / 'verified' values set ONLY by a server-side webhook
-- that has verified the provider's signature; a receipt is issued only then.
create type payment_verification as enum ('manual');
create type deposit_txn_type as enum ('receipt', 'deduction', 'refund', 'forfeiture');
create type expense_category as enum ('maintenance', 'utilities', 'cleaning', 'security', 'management', 'insurance', 'taxes', 'staff', 'supplies', 'other');
create type follow_up_type as enum ('note', 'call', 'sms', 'visit', 'letter', 'promise');

-- Human-readable references (CHG-000123, PAY-…, RCT-…, DEP-…, DTX-…, EXP-…, ADJ-…, LSE-…),
-- sequential per organisation and prefix, never reused.
create table reference_sequences (
  organisation_id  uuid not null references organisations(id) on delete cascade,
  prefix           text not null,
  last_value       bigint not null default 0,
  primary key (organisation_id, prefix)
);
-- next_reference(org, prefix) does: update … set last_value = last_value + 1 returning last_value
-- (row-locked, inside the calling transaction).

create table rent_charges (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null references organisations(id) on delete cascade,
  reference        text not null,
  kind             charge_kind not null default 'rent',
  property_id      uuid not null references properties(id) on delete restrict,
  unit_id          uuid not null references units(id) on delete restrict,
  tenant_id        uuid not null references tenants(id) on delete restrict,
  lease_id         uuid not null references leases(id) on delete restrict,
  description      text not null,
  currency         char(3) not null,                              -- the organisation's currency (GHS default)
  amount_minor     bigint not null check (amount_minor > 0),
  period_start     date not null,
  period_end       date not null check (period_end >= period_start),
  issue_date       date not null,
  due_date         date not null check (due_date >= issue_date),
  source           text not null default 'schedule',              -- schedule | manual
  notes            text,
  cancelled_at     timestamptz,
  cancel_reason    text,
  cancelled_by     uuid references auth.users(id),
  cancelled_with_lease boolean not null default false,             -- cancelled by an early end; restored if the lease is reinstated
  restored_at      timestamptz,
  superseded_at    timestamptz,                                    -- upcoming lease re-dated: replaced by a new schedule
  created_by       uuid references auth.users(id),
  created_at       timestamptz not null default now(),
  updated_by       uuid references auth.users(id),
  updated_at       timestamptz,
  unique (organisation_id, reference),
  check (cancelled_at is null or cancel_reason is not null),
  check (superseded_at is null or cancelled_at is not null)
);
-- One rent charge per lease and period, cancelled ones included, so a
-- cancelled period is never silently re-created by the schedule. Charges
-- superseded when an unstarted lease's dates change are kept but excluded.
create unique index rent_charges_one_per_period on rent_charges (lease_id, period_start) where kind = 'rent' and superseded_at is null;

-- Approved changes to a charge's amount. The charge itself is never edited
-- once anything is paid or adjusted.
create table charge_adjustments (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null references organisations(id) on delete cascade,
  reference        text not null,
  charge_id        uuid not null references rent_charges(id) on delete restrict,
  amount_minor     bigint not null check (amount_minor <> 0),     -- + increase, − decrease
  reason           text not null,
  approved_by      text not null,
  notes            text,
  created_by       uuid references auth.users(id),
  created_at       timestamptz not null default now(),
  unique (organisation_id, reference)
);

-- Money received. Never edited or deleted: a mistake is a reversal.
create table payments (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null references organisations(id) on delete cascade,
  reference        text not null,                                  -- PAY-000123
  receipt_number   text not null,                                  -- RCT-000123
  tenant_id        uuid not null references tenants(id) on delete restrict,
  lease_id         uuid not null references leases(id) on delete restrict,
  property_id      uuid not null references properties(id) on delete restrict,
  unit_id          uuid not null references units(id) on delete restrict,
  currency         char(3) not null,
  amount_minor     bigint not null check (amount_minor > 0),
  paid_on          date not null,
  method           payment_method not null,
  momo_network     momo_network,
  sender_number    text,
  transaction_ref  text,
  notes            text,
  attachment_path  text,                                           -- Supabase Storage object (private bucket)
  status           payment_status not null default 'confirmed',
  verification     payment_verification not null default 'manual',
  received_by      text not null,
  created_by       uuid references auth.users(id),
  created_at       timestamptz not null default now(),
  reversed_at      timestamptz,
  reversed_by      uuid references auth.users(id),
  reversal_reason  text,
  unique (organisation_id, reference),
  unique (organisation_id, receipt_number),
  check (method not in ('bank_transfer', 'mobile_money', 'cheque', 'card') or length(coalesce(transaction_ref, '')) >= 3),
  check ((status = 'reversed') = (reversed_at is not null and reversal_reason is not null))
);
-- The same bank / MoMo / cheque reference can't be recorded twice on live payments.
create unique index payments_unique_txn_ref on payments (organisation_id, upper(regexp_replace(transaction_ref, '\s', '', 'g')))
  where status = 'confirmed' and transaction_ref is not null and transaction_ref <> '';

-- How a payment is split across charges. Released (not deleted) when the
-- payment is reversed or the charge cancelled. Unapplied credit =
-- payment amount − its live allocations. The RPC checks that the sum of a
-- payment's live allocations ≤ its amount and a charge's ≤ its amount due.
create table payment_allocations (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null references organisations(id) on delete cascade,
  payment_id       uuid not null references payments(id) on delete restrict,
  charge_id        uuid not null references rent_charges(id) on delete restrict,
  amount_minor     bigint not null check (amount_minor > 0),
  source           text not null default 'payment',                -- payment | credit (applied later from credit)
  created_by       uuid references auth.users(id),
  created_at       timestamptz not null default now(),
  released_at      timestamptz,
  released_by      uuid references auth.users(id),
  release_reason   text
);

-- Security deposits: held for the tenant, never income.
create table security_deposits (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null references organisations(id) on delete cascade,
  reference        text not null,
  tenant_id        uuid not null references tenants(id) on delete restrict,
  lease_id         uuid not null references leases(id) on delete restrict,
  property_id      uuid not null references properties(id) on delete restrict,
  unit_id          uuid not null references units(id) on delete restrict,
  currency         char(3) not null,
  expected_minor   bigint not null check (expected_minor >= 0),
  notes            text,
  created_at       timestamptz not null default now(),
  unique (organisation_id, reference),
  unique (lease_id)
);

-- Every movement on a deposit, with its reason. Held = receipts − deductions
-- − refunds − forfeitures (live rows); status is derived from these sums.
create table deposit_transactions (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null references organisations(id) on delete cascade,
  reference        text not null,
  deposit_id       uuid not null references security_deposits(id) on delete restrict,
  type             deposit_txn_type not null,
  amount_minor     bigint not null check (amount_minor > 0),
  date             date not null,
  method           payment_method,
  transaction_ref  text,
  reason           text,
  notes            text,
  created_by       uuid references auth.users(id),
  created_at       timestamptz not null default now(),
  reversed_at      timestamptz,
  reversed_by      uuid references auth.users(id),
  reversal_reason  text,
  unique (organisation_id, reference),
  check (type not in ('deduction', 'forfeiture') or length(coalesce(reason, '')) >= 3)
);

create table expenses (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null references organisations(id) on delete cascade,
  reference        text not null,
  title            text not null,
  description      text,
  category         expense_category not null,
  currency         char(3) not null,
  amount_minor     bigint not null check (amount_minor > 0),
  date             date not null,
  property_id      uuid references properties(id) on delete restrict,   -- null = company-wide
  building_id      uuid references buildings(id) on delete set null,
  unit_id          uuid references units(id) on delete set null,
  vendor           text,
  method           payment_method not null,
  transaction_ref  text,
  attachment_path  text,
  notes            text,
  created_by       uuid references auth.users(id),
  created_at       timestamptz not null default now(),
  updated_by       uuid references auth.users(id),
  updated_at       timestamptz,
  voided_at        timestamptz,
  voided_by        uuid references auth.users(id),
  void_reason      text,
  unique (organisation_id, reference)
);

create table arrears_follow_ups (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null references organisations(id) on delete cascade,
  tenant_id        uuid not null references tenants(id) on delete cascade,
  charge_id        uuid references rent_charges(id) on delete set null,
  lease_id         uuid references leases(id) on delete set null,
  type             follow_up_type not null default 'note',
  text             text not null,
  follow_up_on     date,
  created_by       uuid references auth.users(id),
  created_at       timestamptz not null default now()
);

-- Append-only: who did what, when, and why. No update/delete policy exists.
create table audit_log (
  id               bigint generated always as identity primary key,
  organisation_id  uuid not null references organisations(id) on delete cascade,
  at               timestamptz not null default now(),
  actor            uuid references auth.users(id),   -- null only for automatic upkeep
  actor_name       text,                             -- as shown at the time
  actor_role       text,                             -- role at the time (owner, accounts…)
  channel          text not null default 'app'
                   check (channel in ('app', 'system', 'assistant')),
                   -- app: a person in FIE · system: automatic upkeep ·
                   -- assistant: FIE Intelligence acting for `actor` after their confirmation
  action           text not null,          -- payment.recorded, payment.reversed, charge.adjusted, deposit.refund…
  entity           text not null,
  entity_id        uuid,
  reference        text,
  summary          text not null,
  reason           text,
  changes          jsonb                   -- field names / before-after; never passwords, tokens or ID numbers
);

-- RPC functions to implement (SECURITY DEFINER, set search_path = public,
-- role check via member_can(org, 'finance', 'manage') plus can_access_property
-- for the record's property, one transaction each, each inserting its own
-- audit_log row with actor = auth.uid() and the channel passed by the caller):
--   generate_lease_charges(lease_id, from, to)      idempotent
--   reinstate_lease(lease_id, reason) / extend_lease(lease_id, end_date, reason) / reschedule_lease(lease_id, start, end, reason)
--   create_charge / update_charge (unpaid, unadjusted only) / adjust_charge / cancel_charge
--   record_payment(org, tenant, lease, amount_minor, paid_on, method, ref, momo…, allocations jsonb, accept_credit)
--   reverse_payment(payment_id, reason)             releases allocations
--   apply_credit(tenant_id, charge_ids)
--   record_deposit_transaction / reverse_deposit_transaction
--   create_expense / update_expense / void_expense
--   add_follow_up
-- Each takes FOR UPDATE locks on the charges / payment it touches so two
-- staff recording against the same charge can't over-allocate it.

-- ---------------------------------------------------------------------------
-- Operations
-- ---------------------------------------------------------------------------
create type maintenance_priority as enum ('low', 'medium', 'high', 'urgent');
create type maintenance_status as enum ('open', 'scheduled', 'in_progress', 'resolved');

create table maintenance_requests (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null references organisations(id) on delete cascade,
  property_id      uuid not null references properties(id) on delete cascade,
  unit_id          uuid references units(id) on delete set null,   -- null = common area
  title            text not null,
  description      text,
  category         text not null,
  priority         maintenance_priority not null default 'medium',
  status           maintenance_status not null default 'open',
  vendor           text,
  cost_estimate    numeric(12, 2),
  actual_cost      numeric(12, 2),
  blocks_occupancy boolean not null default false,
  reported_at      timestamptz not null default now(),
  scheduled_for    date,
  resolved_at      timestamptz
);

create table documents (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null references organisations(id) on delete cascade,
  property_id      uuid references properties(id) on delete cascade,
  name             text not null,
  category         text,
  storage_path     text,               -- private bucket; serve via signed URLs (null = details only)
  file_type        text,
  size_bytes       bigint,
  uploaded_by      uuid references auth.users(id),
  uploaded_at      timestamptz not null default now()
);

create table activity_log (
  id               bigint generated always as identity primary key,
  organisation_id  uuid not null references organisations(id) on delete cascade,
  property_id      uuid references properties(id) on delete cascade,
  actor_id         uuid references auth.users(id),
  type             text not null,
  title            text not null,
  detail           text,
  amount           numeric(12, 2),
  created_at       timestamptz not null default now()
);

-- Helpful indexes
create index on properties (organisation_id);
create index on units (property_id, status);
create index on units (variant_id);
create index on leases (organisation_id, end_date);
create index on leases (tenant_id, start_date desc);
create index on leases (unit_id, start_date desc);
create index on tenants (organisation_id) where archived_at is null;
create index on rent_charges (organisation_id, due_date);
create index on rent_charges (tenant_id, due_date);
create index on payments (organisation_id, paid_on desc);
create index on payments (tenant_id, paid_on desc);
create index on payment_allocations (payment_id) where released_at is null;
create index on payment_allocations (charge_id) where released_at is null;
create index on charge_adjustments (charge_id);
create index on deposit_transactions (deposit_id);
create index on expenses (organisation_id, date desc);
create index on arrears_follow_ups (tenant_id, created_at desc);
create index on audit_log (organisation_id, at desc);
create index on audit_log (entity_id);
create index on maintenance_requests (organisation_id, status, priority);
create index on activity_log (organisation_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Row Level Security
--   read:  an active member of the organisation whose role can view the
--          table's module (restrictive policies below), at a property in
--          their clearance;
--   write: a member whose role can MANAGE that module, at a property in
--          their clearance. Same table as the app (js/data/team.js).
-- ---------------------------------------------------------------------------
do $$
declare r record;
begin
  for r in select * from (values
    ('properties', 'properties'), ('buildings', 'properties'), ('floors', 'properties'),
    ('unit_variants', 'properties'), ('units', 'properties'), ('documents', 'properties'),
    ('tenants', 'tenants'), ('leases', 'leases'), ('maintenance_requests', 'maintenance')
  ) as x(tbl, module) loop
    execute format('alter table %I enable row level security', r.tbl);
    execute format('create policy "%1$s_select" on %1$I for select using (is_org_member(organisation_id))', r.tbl);
    execute format('create policy "%1$s_module" on %1$I as restrictive for select using (member_can(organisation_id, %2$L, ''view''))', r.tbl, r.module);
    execute format('create policy "%1$s_insert" on %1$I for insert with check (member_can(organisation_id, %2$L, ''manage''))', r.tbl, r.module);
    execute format('create policy "%1$s_update" on %1$I for update using (member_can(organisation_id, %2$L, ''manage'')) with check (member_can(organisation_id, %2$L, ''manage''))', r.tbl, r.module);
    execute format('create policy "%1$s_delete" on %1$I for delete using (member_can(organisation_id, %2$L, ''manage''))', r.tbl, r.module);
  end loop;
end $$;

-- Writes must also be at a property in the member's clearance.
do $$
declare t text;
begin
  foreach t in array array['buildings', 'unit_variants', 'units', 'documents', 'leases', 'maintenance_requests'] loop
    execute format('create policy "%1$s_write_clearance" on %1$I as restrictive for insert with check (property_id is null or can_access_property(organisation_id, property_id))', t);
    execute format('create policy "%1$s_update_clearance" on %1$I as restrictive for update using (property_id is null or can_access_property(organisation_id, property_id)) with check (property_id is null or can_access_property(organisation_id, property_id))', t);
    execute format('create policy "%1$s_delete_clearance" on %1$I as restrictive for delete using (property_id is null or can_access_property(organisation_id, property_id))', t);
  end loop;
end $$;
create policy "properties_update_clearance" on properties as restrictive for update using (can_access_property(organisation_id, id));
create policy "properties_delete_clearance" on properties as restrictive for delete using (can_access_property(organisation_id, id));

-- Activity feed: any active member may read and add entries (a facility
-- officer logging an issue adds one); nobody edits or removes them.
alter table activity_log enable row level security;
create policy "activity_log_select" on activity_log for select using (is_org_member(organisation_id));
create policy "activity_log_insert" on activity_log for insert with check (is_org_member(organisation_id));

-- Property clearance: tables with a property_id are also limited to the
-- member's properties. (Tenants are visible through their leases.)
do $$
declare t text;
begin
  foreach t in array array[
    'buildings', 'unit_variants', 'units', 'leases', 'maintenance_requests', 'documents', 'activity_log',
    'rent_charges', 'payments', 'security_deposits', 'expenses'
  ] loop
    execute format('create policy "%1$s_clearance" on %1$I as restrictive for select using (property_id is null or can_access_property(organisation_id, property_id))', t);
  end loop;
end $$;
create policy "properties_clearance" on properties as restrictive for select using (can_access_property(organisation_id, id));
create policy "tenants_clearance" on tenants as restrictive for select using (exists (
  select 1 from organisation_members m where m.organisation_id = tenants.organisation_id and m.user_id = auth.uid() and m.scope = 'all'
) or exists (
  select 1 from leases l where l.tenant_id = tenants.id and can_access_property(l.organisation_id, l.property_id)
));

alter table member_properties add foreign key (property_id) references properties(id) on delete cascade;
alter table member_properties enable row level security;
create policy "member_properties_select" on member_properties for select using (is_org_member(organisation_id));
create policy "member_properties_manage" on member_properties for all
  using (member_can(organisation_id, 'team', 'manage'))
  with check (member_can(organisation_id, 'team', 'manage'));

alter table organisations enable row level security;
create policy "organisations_select" on organisations for select using (is_org_member(id));

alter table organisation_members enable row level security;
create policy "members_select" on organisation_members for select using (is_org_member(organisation_id));
create policy "members_manage" on organisation_members for all
  using (has_org_role(organisation_id, array['owner', 'manager']::member_role[]))
  with check (has_org_role(organisation_id, array['owner', 'manager']::member_role[]));
-- New members are invited with Supabase Auth (inviteUserByEmail) from a
-- server-side function that holds the service-role key, never the browser.

-- Financial ledger: readable only by roles that can view finance (owner,
-- manager, accounts, administration); nobody writes directly. All writes go
-- through the RPC functions above, which check member_can(org, 'finance',
-- 'manage') and write the audit_log row in the same transaction.
do $$
declare t text;
begin
  foreach t in array array[
    'rent_charges', 'charge_adjustments', 'payments', 'payment_allocations', 'security_deposits',
    'deposit_transactions', 'expenses', 'arrears_follow_ups', 'reference_sequences'
  ] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy "%1$s_select" on %1$I for select using (member_can(organisation_id, ''finance'', ''view''))', t);
  end loop;
end $$;

-- Audit trail: append-only (no insert, update or delete policy: rows are
-- written only by SECURITY DEFINER functions). Readable by those who manage
-- the team (owner, manager) or finance (accounts).
alter table audit_log enable row level security;
create policy "audit_log_select" on audit_log for select using (
  member_can(organisation_id, 'team', 'manage') or member_can(organisation_id, 'finance', 'manage')
);

-- Floors carry no property_id: they follow their building's clearance.
create policy "floors_clearance" on floors as restrictive for select using (exists (
  select 1 from buildings b where b.id = floors.building_id and can_access_property(b.organisation_id, b.property_id)
));
create policy "floors_write_clearance" on floors as restrictive for insert with check (exists (
  select 1 from buildings b where b.id = floors.building_id and can_access_property(b.organisation_id, b.property_id)
));
create policy "floors_update_clearance" on floors as restrictive for update using (exists (
  select 1 from buildings b where b.id = floors.building_id and can_access_property(b.organisation_id, b.property_id)
));

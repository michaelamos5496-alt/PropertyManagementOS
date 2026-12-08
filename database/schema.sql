-- ============================================================================
-- EstateOS — DRAFT Supabase (PostgreSQL) schema
-- Status: design draft for a later phase. NOT applied to any database yet.
-- Updated for Phase 2: archiving, rent frequency, room details, photos and
-- units placed directly under a property (no building / floor).
-- Updated for Phase 3: tenant profiles, the lease lifecycle (upcoming, notice,
-- renewal, early termination, cancellation) and a database-level guarantee
-- that two leases never overlap on the same unit.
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

create type member_role as enum ('owner', 'manager', 'accountant', 'viewer');

create table organisation_members (
  organisation_id uuid not null references organisations(id) on delete cascade,
  user_id         uuid not null references auth.users(id) on delete cascade,
  role            member_role not null default 'viewer',
  created_at      timestamptz not null default now(),
  primary key (organisation_id, user_id)
);

-- Helper used by every RLS policy.
create or replace function is_org_member(org uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from organisation_members m
    where m.organisation_id = org and m.user_id = auth.uid()
  );
$$;

create or replace function has_org_role(org uuid, roles member_role[])
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from organisation_members m
    where m.organisation_id = org and m.user_id = auth.uid() and m.role = any(roles)
  );
$$;

-- ---------------------------------------------------------------------------
-- Physical hierarchy: property → building → floor → unit
-- ---------------------------------------------------------------------------
create type property_type as enum ('house', 'apartments', 'commercial', 'rooms', 'townhouses', 'mixed');
-- JS uses camelCase keys (selfContained, chamberHall); the adapter maps them.
create type unit_type as enum ('apartment', 'room', 'self_contained', 'chamber_hall', 'house', 'office', 'shop', 'storage');
create type rent_frequency as enum ('daily', 'monthly', 'quarterly', 'biannual', 'annual');
create type furnishing as enum ('unfurnished', 'semi', 'furnished');
create type ownership_type as enum ('company', 'landlord', 'joint');
create type unit_status as enum ('occupied', 'vacant', 'maintenance', 'reserved');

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
  billed_through      date,                                            -- last period charged by the billing run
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

create table rent_charges (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null references organisations(id) on delete cascade,
  lease_id         uuid not null references leases(id) on delete cascade,
  period_start     date not null,
  due_date         date not null,
  amount_due       numeric(12, 2) not null check (amount_due >= 0),
  amount_paid      numeric(12, 2) not null default 0 check (amount_paid >= 0),
  unique (lease_id, period_start)
);

create table payments (
  id               uuid primary key default gen_random_uuid(),
  organisation_id  uuid not null references organisations(id) on delete cascade,
  charge_id        uuid not null references rent_charges(id) on delete restrict,
  amount           numeric(12, 2) not null check (amount > 0),
  paid_at          timestamptz not null,
  method           text not null,      -- MTN MoMo, Telecel Cash, bank transfer, cheque, cash
  reference        text,
  recorded_by      uuid references auth.users(id),
  created_at       timestamptz not null default now()
);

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
create index on payments (organisation_id, paid_at desc);
create index on maintenance_requests (organisation_id, status, priority);
create index on activity_log (organisation_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Row Level Security — members read; owners/managers write.
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array[
    'properties', 'buildings', 'floors', 'unit_variants', 'units', 'tenants', 'leases',
    'rent_charges', 'payments', 'maintenance_requests', 'documents', 'activity_log'
  ] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy "%1$s_select" on %1$I for select using (is_org_member(organisation_id))', t);
    execute format('create policy "%1$s_write" on %1$I for all using (has_org_role(organisation_id, array[''owner'',''manager'']::member_role[])) with check (has_org_role(organisation_id, array[''owner'',''manager'']::member_role[]))', t);
  end loop;
end $$;

alter table organisations enable row level security;
create policy "organisations_select" on organisations for select using (is_org_member(id));

alter table organisation_members enable row level security;
create policy "members_select" on organisation_members for select using (is_org_member(organisation_id));
create policy "members_manage" on organisation_members for all
  using (has_org_role(organisation_id, array['owner']::member_role[]))
  with check (has_org_role(organisation_id, array['owner']::member_role[]));

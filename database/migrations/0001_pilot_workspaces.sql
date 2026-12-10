-- =============================================================================
-- FIE pilot — company workspaces, access, feedback and monitoring
-- Migration 0001. Run once per Supabase project (development, then pilot)
-- in the SQL editor, as the project owner. Safe to read top to bottom.
--
-- Model
--   companies         one row per company workspace (a pilot manager's firm,
--                     or a DEMO company a tester explores)
--   company_members   who belongs to which company, with their FIE role
--   company_invites   people a company owner/manager has invited by email
--   workspaces        the company's FIE records (properties, units, tenants,
--                     leases, charges, payments, deposits, expenses,
--                     maintenance, audit trail) as one JSON document
--   workspace_backups automatic copies of each workspace (restore points)
--   feedback          testers' bug reports and suggestions
--   app_events        sign-ins and application errors, for monitoring
--   pilot_access      email addresses allowed to create a workspace
--   pilot_admins      the people running the pilot (see everything above)
--
-- Isolation
--   Row Level Security is ON for every table. A signed-in person can read a
--   company's rows only while they are an ACTIVE member of that company and
--   the company is ACTIVE. Nothing is written directly: every change goes
--   through a SECURITY DEFINER function below that checks membership and
--   role first. The browser holds only the public anon key; there is no
--   service-role key anywhere in the app.
-- =============================================================================

-- All or nothing: if any statement fails, nothing is changed. Running the
-- file a second time fails harmlessly (the tables already exist).
begin;

create table if not exists public.fie_migrations (
  name       text primary key,
  applied_at timestamptz not null default now()
);

-- -----------------------------------------------------------------------------
-- Tables
-- -----------------------------------------------------------------------------

create table public.pilot_admins (
  user_id  uuid primary key references auth.users(id) on delete cascade,
  added_at timestamptz not null default now()
);

create table public.pilot_access (
  email      text primary key check (email = lower(email) and email like '%@%'),
  note       text check (char_length(note) <= 200),
  status     text not null default 'active' check (status in ('active', 'disabled')),
  added_at   timestamptz not null default now(),
  added_by   uuid references auth.users(id) on delete set null
);

create table public.companies (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (char_length(btrim(name)) between 2 and 120),
  city        text check (char_length(city) <= 80),
  currency    text not null default 'GHS' check (currency in ('GHS', 'USD')),
  is_demo     boolean not null default false,
  status      text not null default 'active' check (status in ('active', 'disabled')),
  created_at  timestamptz not null default now(),
  created_by  uuid references auth.users(id) on delete set null
);

create table public.company_members (
  company_id   uuid not null references public.companies(id) on delete cascade,
  user_id      uuid not null references auth.users(id) on delete cascade,
  email        text not null,
  display_name text check (char_length(display_name) <= 120),
  role         text not null check (role in ('owner', 'manager', 'accounts', 'administration', 'facilities_lead', 'facility_officer')),
  status       text not null default 'active' check (status in ('active', 'suspended')),
  joined_at    timestamptz not null default now(),
  primary key (company_id, user_id)
);
create index on public.company_members (user_id);

create table public.company_invites (
  company_id  uuid not null references public.companies(id) on delete cascade,
  email       text not null check (email = lower(email) and email like '%@%'),
  role        text not null check (role in ('manager', 'accounts', 'administration', 'facilities_lead', 'facility_officer')),
  invited_by  uuid references auth.users(id) on delete set null,
  invited_at  timestamptz not null default now(),
  primary key (company_id, email)
);

create table public.workspaces (
  company_id  uuid primary key references public.companies(id) on delete cascade,
  data        jsonb not null default '{}'::jsonb check (jsonb_typeof(data) = 'object'),
  version     integer not null default 0,
  updated_at  timestamptz not null default now(),
  updated_by  uuid references auth.users(id) on delete set null
);

create table public.workspace_backups (
  id          bigint generated always as identity primary key,
  company_id  uuid not null references public.companies(id) on delete cascade,
  version     integer not null,
  data        jsonb not null,
  reason      text not null,          -- 'automatic' | 'before reset' | 'before restore'
  taken_at    timestamptz not null default now()
);
create index on public.workspace_backups (company_id, taken_at desc);

create table public.feedback (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null references public.companies(id) on delete cascade,
  user_id      uuid not null default auth.uid() references auth.users(id) on delete cascade,
  category     text not null check (category in ('bug', 'confusing', 'missing', 'feature', 'suggestion')),
  module       text check (char_length(module) <= 40),
  page         text check (char_length(page) <= 200),
  description  text not null check (char_length(btrim(description)) between 5 and 4000),
  app_version  text check (char_length(app_version) <= 40),
  environment  text check (char_length(environment) <= 20),
  status       text not null default 'new' check (status in ('new', 'reviewing', 'planned', 'fixed', 'closed')),
  admin_note   text check (char_length(admin_note) <= 2000),
  created_at   timestamptz not null default now()
);
create index on public.feedback (company_id, created_at desc);

create table public.app_events (
  id           bigint generated always as identity primary key,
  company_id   uuid references public.companies(id) on delete set null,
  user_id      uuid default auth.uid() references auth.users(id) on delete set null,
  kind         text not null check (kind in ('sign_in', 'client_error', 'save_conflict', 'save_failed')),
  detail       text check (char_length(detail) <= 2000),
  page         text check (char_length(page) <= 200),
  app_version  text check (char_length(app_version) <= 40),
  at           timestamptz not null default now()
);
create index on public.app_events (kind, at desc);

-- -----------------------------------------------------------------------------
-- Helpers (SECURITY DEFINER so policies can consult membership without
-- recursion; each reads only the caller's own rows via auth.uid()).
-- -----------------------------------------------------------------------------

create or replace function public.is_pilot_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from pilot_admins where user_id = auth.uid());
$$;

create or replace function public.company_role(p_company uuid)
returns text language sql stable security definer set search_path = public as $$
  select m.role
  from company_members m join companies c on c.id = m.company_id
  where m.company_id = p_company and m.user_id = auth.uid()
    and m.status = 'active' and c.status = 'active';
$$;

create or replace function public.is_company_member(p_company uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.company_role(p_company) is not null;
$$;

create or replace function public.my_email()
returns text language sql stable security definer set search_path = public, auth as $$
  select lower(email) from auth.users where id = auth.uid();
$$;

-- -----------------------------------------------------------------------------
-- Row Level Security
-- -----------------------------------------------------------------------------

alter table public.pilot_admins      enable row level security;
alter table public.pilot_access      enable row level security;
alter table public.companies         enable row level security;
alter table public.company_members   enable row level security;
alter table public.company_invites   enable row level security;
alter table public.workspaces        enable row level security;
alter table public.workspace_backups enable row level security;
alter table public.feedback          enable row level security;
alter table public.app_events        enable row level security;
alter table public.fie_migrations    enable row level security;

-- Pilot administration: admins only.
create policy pilot_admins_select on public.pilot_admins for select using (public.is_pilot_admin());
create policy pilot_access_admin  on public.pilot_access for all using (public.is_pilot_admin()) with check (public.is_pilot_admin());

-- Companies, members, invites: visible to that company's active members.
create policy companies_select on public.companies for select
  using (public.is_company_member(id) or public.is_pilot_admin());
create policy members_select on public.company_members for select
  using (public.is_company_member(company_id) or public.is_pilot_admin());
create policy invites_select on public.company_invites for select
  using (public.company_role(company_id) in ('owner', 'manager') or public.is_pilot_admin());

-- Workspace data: the company's active members only. Pilot admins do NOT
-- read company records (they see counts through admin_overview()).
create policy workspaces_select on public.workspaces for select
  using (public.is_company_member(company_id));

-- Backups: admins only (restore is an admin function).
create policy backups_select on public.workspace_backups for select using (public.is_pilot_admin());

-- Feedback: the author, their company's owner/manager, and pilot admins.
create policy feedback_insert on public.feedback for insert
  with check (user_id = auth.uid() and public.is_company_member(company_id));
create policy feedback_select on public.feedback for select
  using (user_id = auth.uid() or public.company_role(company_id) in ('owner', 'manager') or public.is_pilot_admin());
create policy feedback_admin_update on public.feedback for update
  using (public.is_pilot_admin()) with check (public.is_pilot_admin());

-- Monitoring events: anyone signed in may add their own; admins read.
create policy events_insert on public.app_events for insert
  with check (user_id = auth.uid() and (company_id is null or public.is_company_member(company_id)));
create policy events_select on public.app_events for select using (public.is_pilot_admin());

-- No INSERT/UPDATE/DELETE policies exist for companies, members, invites,
-- workspaces or backups: those change only through the functions below.

-- -----------------------------------------------------------------------------
-- Functions the app calls (all check the caller first)
--
-- NULL safety: company_role() is NULL for anyone outside the company, and in
-- plpgsql `IF NULL NOT IN (...)` is not true, so it would NOT raise. Every
-- permission test therefore uses coalesce(..., '') or IS DISTINCT FROM.
-- -----------------------------------------------------------------------------

-- Who am I, which companies can I open, may I create one? Also accepts any
-- invitations waiting for my email address.
create or replace function public.my_context()
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_email text := public.my_email();
  v_allowed boolean;
begin
  if v_uid is null then raise exception 'not_signed_in'; end if;

  -- Accept invitations to companies that are still active.
  insert into company_members (company_id, user_id, email, display_name, role)
  select i.company_id, v_uid, v_email, null, i.role
  from company_invites i join companies c on c.id = i.company_id and c.status = 'active'
  where i.email = v_email
  on conflict (company_id, user_id) do nothing;
  delete from company_invites where email = v_email;

  v_allowed := public.is_pilot_admin()
    or exists (select 1 from pilot_access a where a.email = v_email and a.status = 'active');

  return jsonb_build_object(
    'userId', v_uid,
    'email', v_email,
    'isAdmin', public.is_pilot_admin(),
    'canCreateCompany', v_allowed,
    'companies', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', c.id, 'name', c.name, 'city', c.city, 'currency', c.currency, 'isDemo', c.is_demo,
        'status', c.status, 'role', m.role, 'memberStatus', m.status
      ) order by c.is_demo, c.created_at)
      from company_members m join companies c on c.id = m.company_id
      where m.user_id = v_uid
    ), '[]'::jsonb)
  );
end $$;

-- Create a company workspace. The caller becomes its owner. Real companies
-- need pilot access; each person may create at most 2 real and 1 demo company.
create or replace function public.create_company(p_name text, p_city text default null, p_currency text default 'GHS', p_is_demo boolean default false, p_display_name text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_email text := public.my_email();
  v_id uuid;
  v_limit integer;
  v_hint text;
begin
  if v_uid is null then raise exception 'not_signed_in'; end if;
  if not (public.is_pilot_admin() or exists (select 1 from pilot_access a where a.email = v_email and a.status = 'active')) then
    raise exception 'not_on_pilot' using hint = 'Ask the FIE team to add your email to the pilot.';
  end if;
  -- (No CASE inside the IF: PL/pgSQL ends an IF condition at the first THEN.)
  v_limit := 2;
  v_hint := 'You can create up to two companies during the pilot.';
  if coalesce(p_is_demo, false) then
    v_limit := 1;
    v_hint := 'You already have a demo company.';
  end if;
  if (select count(*) from companies where created_by = v_uid and is_demo = coalesce(p_is_demo, false)) >= v_limit then
    raise exception 'company_limit' using hint = v_hint;
  end if;
  insert into companies (name, city, currency, is_demo, created_by)
  values (btrim(p_name), nullif(btrim(coalesce(p_city, '')), ''), coalesce(p_currency, 'GHS'), coalesce(p_is_demo, false), v_uid)
  returning id into v_id;
  insert into company_members (company_id, user_id, email, display_name, role)
  values (v_id, v_uid, v_email, nullif(btrim(coalesce(p_display_name, '')), ''), 'owner');
  insert into workspaces (company_id, data, version, updated_by) values (v_id, '{}'::jsonb, 0, v_uid);
  return jsonb_build_object('id', v_id, 'version', 0);
end $$;

-- Read a workspace (members only), with the member list the app needs.
create or replace function public.load_workspace(p_company uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_role text := public.company_role(p_company);
begin
  if v_role is null then raise exception 'no_access'; end if;
  return (
    select jsonb_build_object(
      'company', jsonb_build_object('id', c.id, 'name', c.name, 'city', c.city, 'currency', c.currency, 'isDemo', c.is_demo),
      'role', v_role,
      'version', w.version,
      'updatedAt', w.updated_at,
      'data', w.data,
      'members', (select coalesce(jsonb_agg(jsonb_build_object('userId', m.user_id, 'email', m.email, 'name', m.display_name, 'role', m.role, 'status', m.status)), '[]'::jsonb)
                  from company_members m where m.company_id = c.id),
      'invites', (select coalesce(jsonb_agg(jsonb_build_object('email', i.email, 'role', i.role, 'invitedAt', i.invited_at)), '[]'::jsonb)
                  from company_invites i where i.company_id = c.id and v_role in ('owner', 'manager'))
    )
    from companies c join workspaces w on w.company_id = c.id
    where c.id = p_company
  );
end $$;

-- Save a workspace. Optimistic: refused with 'workspace_conflict' if someone
-- else saved since this copy was loaded. Keeps an automatic restore point
-- at most every 6 hours (not for demo companies).
create or replace function public.save_workspace(p_company uuid, p_data jsonb, p_expected_version integer)
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_role text := public.company_role(p_company);
  v_old workspaces%rowtype;
  v_demo boolean;
  v_new integer;
begin
  if v_role is null then raise exception 'no_access'; end if;
  if jsonb_typeof(p_data) is distinct from 'object' then raise exception 'invalid_workspace'; end if;
  if pg_column_size(p_data) > 8 * 1024 * 1024 then raise exception 'workspace_too_large'; end if;
  -- The document must describe this company and no other.
  if coalesce(p_data #>> '{organisations,0,id}', '') <> p_company::text
     or jsonb_array_length(coalesce(p_data -> 'organisations', '[]'::jsonb)) <> 1 then
    raise exception 'invalid_workspace' using hint = 'Workspace belongs to another company.';
  end if;

  select * into v_old from workspaces where company_id = p_company for update;
  if v_old.version is distinct from p_expected_version then raise exception 'workspace_conflict'; end if;

  select is_demo into v_demo from companies where id = p_company;
  if not v_demo and v_old.version > 0 and not exists (
    select 1 from workspace_backups b where b.company_id = p_company and b.taken_at > now() - interval '6 hours'
  ) then
    insert into workspace_backups (company_id, version, data, reason) values (p_company, v_old.version, v_old.data, 'automatic');
    delete from workspace_backups b where b.company_id = p_company and b.reason = 'automatic' and b.taken_at < now() - interval '30 days';
  end if;

  update workspaces set data = p_data, version = version + 1, updated_at = now(), updated_by = auth.uid()
  where company_id = p_company returning version into v_new;
  return v_new;
end $$;

-- Replace a DEMO company's data (reset). Refused for real companies, so a
-- reset can never touch a tester's real records.
create or replace function public.reset_demo_workspace(p_company uuid, p_data jsonb)
returns integer language plpgsql security definer set search_path = public as $$
declare v_new integer;
begin
  if public.company_role(p_company) is null then raise exception 'no_access'; end if;
  if not (select is_demo from companies where id = p_company) then raise exception 'not_a_demo_company'; end if;
  if coalesce(p_data #>> '{organisations,0,id}', '') <> p_company::text then raise exception 'invalid_workspace'; end if;
  update workspaces set data = p_data, version = version + 1, updated_at = now(), updated_by = auth.uid()
  where company_id = p_company returning version into v_new;
  return v_new;
end $$;

-- Team: invite by email, change role or status. Owners and managers only;
-- only an owner can change another owner; the last owner stays an owner.
create or replace function public.invite_member(p_company uuid, p_email text, p_role text)
returns jsonb language plpgsql security definer set search_path = public, auth as $$
declare
  v_email text := lower(btrim(p_email));
  v_user uuid;
begin
  if coalesce(public.company_role(p_company), '') not in ('owner', 'manager') then raise exception 'no_access'; end if;
  if coalesce(p_role, '') not in ('manager', 'accounts', 'administration', 'facilities_lead', 'facility_officer') then raise exception 'invalid_role'; end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'invalid_email'; end if;
  if (select count(*) from company_members where company_id = p_company) + (select count(*) from company_invites where company_id = p_company) >= 25 then
    raise exception 'member_limit';
  end if;
  select id into v_user from auth.users where lower(email) = v_email;
  if v_user is not null then
    insert into company_members (company_id, user_id, email, role) values (p_company, v_user, v_email, p_role)
    on conflict (company_id, user_id) do update set role = excluded.role, status = 'active';
    return jsonb_build_object('status', 'added');
  end if;
  insert into company_invites (company_id, email, role, invited_by) values (p_company, v_email, p_role, auth.uid())
  on conflict (company_id, email) do update set role = excluded.role, invited_at = now();
  return jsonb_build_object('status', 'invited');
end $$;

create or replace function public.set_member(p_company uuid, p_user uuid, p_role text default null, p_status text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_me text := public.company_role(p_company);
  v_target text;
begin
  if coalesce(v_me, '') not in ('owner', 'manager') then raise exception 'no_access'; end if;
  select role into v_target from company_members where company_id = p_company and user_id = p_user;
  if v_target is null then raise exception 'not_found'; end if;
  if p_user = auth.uid() and p_status = 'suspended' then raise exception 'cannot_suspend_self'; end if;
  if (v_target = 'owner' or p_role is not distinct from 'owner') and v_me is distinct from 'owner' then raise exception 'owner_only'; end if;
  if v_target = 'owner' and (coalesce(p_role, 'owner') <> 'owner' or p_status is not distinct from 'suspended')
     and (select count(*) from company_members where company_id = p_company and role = 'owner' and status = 'active') <= 1 then
    raise exception 'last_owner';
  end if;
  if p_role is not null and p_role not in ('owner', 'manager', 'accounts', 'administration', 'facilities_lead', 'facility_officer') then raise exception 'invalid_role'; end if;
  if p_status is not null and p_status not in ('active', 'suspended') then raise exception 'invalid_status'; end if;
  update company_members set role = coalesce(p_role, role), status = coalesce(p_status, status)
  where company_id = p_company and user_id = p_user;
end $$;

create or replace function public.cancel_invite(p_company uuid, p_email text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if coalesce(public.company_role(p_company), '') not in ('owner', 'manager') then raise exception 'no_access'; end if;
  delete from company_invites where company_id = p_company and email = lower(btrim(p_email));
end $$;

-- -----------------------------------------------------------------------------
-- Pilot administration (pilot admins only)
-- -----------------------------------------------------------------------------

-- Every company with counts and activity — never the records themselves.
create or replace function public.admin_overview()
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not public.is_pilot_admin() then raise exception 'no_access'; end if;
  return jsonb_build_object(
    'companies', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', c.id, 'name', c.name, 'city', c.city, 'isDemo', c.is_demo, 'status', c.status, 'createdAt', c.created_at,
        'members', (select coalesce(jsonb_agg(jsonb_build_object('userId', m.user_id, 'email', m.email, 'role', m.role, 'status', m.status)), '[]'::jsonb) from company_members m where m.company_id = c.id),
        'invites', (select count(*) from company_invites i where i.company_id = c.id),
        'counts', jsonb_build_object(
          'properties', jsonb_array_length(coalesce(w.data -> 'properties', '[]'::jsonb)),
          'units', jsonb_array_length(coalesce(w.data -> 'units', '[]'::jsonb)),
          'tenants', jsonb_array_length(coalesce(w.data -> 'tenants', '[]'::jsonb)),
          'leases', jsonb_array_length(coalesce(w.data -> 'leases', '[]'::jsonb)),
          'payments', jsonb_array_length(coalesce(w.data -> 'payments', '[]'::jsonb)),
          'expenses', jsonb_array_length(coalesce(w.data -> 'expenses', '[]'::jsonb))),
        'version', w.version, 'updatedAt', w.updated_at, 'sizeKb', round(pg_column_size(w.data) / 1024.0),
        'lastSignIn', (select max(e.at) from app_events e where e.company_id = c.id and e.kind = 'sign_in'),
        'signIns7d', (select count(*) from app_events e where e.company_id = c.id and e.kind = 'sign_in' and e.at > now() - interval '7 days'),
        'errors7d', (select count(*) from app_events e where e.company_id = c.id and e.kind <> 'sign_in' and e.at > now() - interval '7 days'),
        'feedback', (select count(*) from feedback f where f.company_id = c.id),
        'backups', (select count(*) from workspace_backups b where b.company_id = c.id)
      ) order by c.is_demo, c.created_at)
      from companies c join workspaces w on w.company_id = c.id
    ), '[]'::jsonb),
    'access', coalesce((select jsonb_agg(to_jsonb(a) order by a.added_at) from pilot_access a), '[]'::jsonb)
  );
end $$;

create or replace function public.admin_set_company_status(p_company uuid, p_status text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_pilot_admin() then raise exception 'no_access'; end if;
  if coalesce(p_status, '') not in ('active', 'disabled') then raise exception 'invalid_status'; end if;
  update companies set status = p_status where id = p_company;
end $$;

create or replace function public.admin_set_member_status(p_company uuid, p_user uuid, p_status text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_pilot_admin() then raise exception 'no_access'; end if;
  if coalesce(p_status, '') not in ('active', 'suspended') then raise exception 'invalid_status'; end if;
  update company_members set status = p_status where company_id = p_company and user_id = p_user;
end $$;

create or replace function public.admin_list_backups(p_company uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not public.is_pilot_admin() then raise exception 'no_access'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'version', b.version, 'reason', b.reason, 'takenAt', b.taken_at, 'sizeKb', round(pg_column_size(b.data) / 1024.0)) order by b.taken_at desc)
                   from workspace_backups b where b.company_id = p_company), '[]'::jsonb);
end $$;

-- Restore a company to a restore point. The current data is kept as a
-- 'before restore' backup first, so a restore can itself be undone.
create or replace function public.admin_restore_backup(p_backup bigint)
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_b workspace_backups%rowtype;
  v_new integer;
begin
  if not public.is_pilot_admin() then raise exception 'no_access'; end if;
  select * into v_b from workspace_backups where id = p_backup;
  if v_b.id is null then raise exception 'not_found'; end if;
  -- Never put one company's records into another (e.g. a mistaken import).
  if coalesce(v_b.data #>> '{organisations,0,id}', '') <> v_b.company_id::text then raise exception 'invalid_workspace'; end if;
  insert into workspace_backups (company_id, version, data, reason)
  select company_id, version, data, 'before restore' from workspaces where company_id = v_b.company_id;
  update workspaces set data = v_b.data, version = version + 1, updated_at = now(), updated_by = auth.uid()
  where company_id = v_b.company_id returning version into v_new;
  return v_new;
end $$;

-- Take a restore point now (e.g. before deploying an update).
create or replace function public.admin_backup_now(p_company uuid)
returns bigint language plpgsql security definer set search_path = public as $$
declare v_id bigint;
begin
  if not public.is_pilot_admin() then raise exception 'no_access'; end if;
  insert into workspace_backups (company_id, version, data, reason)
  select company_id, version, data, 'manual' from workspaces where company_id = p_company
  returning id into v_id;
  return v_id;
end $$;

-- -----------------------------------------------------------------------------
-- Function permissions: signed-in users only (never the anonymous role).
-- -----------------------------------------------------------------------------
revoke execute on all functions in schema public from public, anon;
grant execute on function
  public.my_context(), public.create_company(text, text, text, boolean, text), public.load_workspace(uuid),
  public.save_workspace(uuid, jsonb, integer), public.reset_demo_workspace(uuid, jsonb),
  public.invite_member(uuid, text, text), public.set_member(uuid, uuid, text, text), public.cancel_invite(uuid, text),
  public.admin_overview(), public.admin_set_company_status(uuid, text), public.admin_set_member_status(uuid, uuid, text),
  public.admin_list_backups(uuid), public.admin_restore_backup(bigint), public.admin_backup_now(uuid),
  public.is_pilot_admin(), public.company_role(uuid), public.is_company_member(uuid), public.my_email()
to authenticated;

-- Tables: the anonymous role gets nothing; signed-in users go through RLS.
-- Supabase's defaults grant every table to anon and authenticated; start from
-- nothing so the grants below are the whole list (RLS still applies on top).
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
grant select on public.companies, public.company_members, public.company_invites, public.workspaces,
  public.feedback, public.app_events, public.pilot_access, public.pilot_admins, public.workspace_backups to authenticated;
grant insert on public.feedback, public.app_events to authenticated;
grant update (status, admin_note) on public.feedback to authenticated;
grant insert, update, delete on public.pilot_access to authenticated;

insert into public.fie_migrations (name) values ('0001_pilot_workspaces');

commit;

-- After running this file, make yourself a pilot admin (replace the email):
--   insert into public.pilot_admins (user_id)
--   select id from auth.users where email = 'you@example.com';

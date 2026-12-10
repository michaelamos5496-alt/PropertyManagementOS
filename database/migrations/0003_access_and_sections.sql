-- =============================================================================
-- FIE — migration 0003: registration approval, authority levels, team PIN
-- sign-in, server-enforced module permissions.
-- Proposal and risks: docs/FIE-ACCESS-PROPOSAL.md
--
-- Run once per Supabase project, after 0001 and 0002, in the SQL editor with
-- the role selector on "postgres". All or nothing: any failure (including the
-- record-by-record check of the workspace split) changes nothing.
--
-- What it does
--   1. Takes a restore point of every company workspace ('before 0003').
--   2. Splits each workspace into sections (settings, structure, tenancy,
--      finance, maintenance, team, activity) and checks the split rebuilds
--      every workspace exactly. workspaces.data is left untouched (no longer
--      written) so it can be compared or restored for 30 days.
--   3. Adds authority levels (ceo, administrator, assistant, member) next to
--      the job role, mapped from the current role: owner → ceo,
--      manager → administrator, administration → assistant, others → member.
--   4. Adds registration requests, one-time setup codes, sign-in rate
--      limits, PIN lockouts and a server-written administrative audit log.
--   5. Replaces save_workspace with save_sections, which checks the person's
--      role may change each section it is sent. The old function now refuses
--      (so a browser still running the old app can't write to the old place).
--
-- Never stored here: passwords, PINs, setup codes (only HMAC hashes), tokens.
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 1. Restore point of every workspace, before anything changes.
-- -----------------------------------------------------------------------------
insert into public.workspace_backups (company_id, version, data, reason)
select company_id, version, data, 'before 0003' from public.workspaces where version > 0;

-- -----------------------------------------------------------------------------
-- 2. Job roles: module access (0 none, 1 view, 2 manage). Mirrors
--    js/data/team.js ROLES. 'team' is decided by authority, not job role.
-- -----------------------------------------------------------------------------
create or replace function public.role_level(p_role text, p_module text)
returns integer language sql immutable as $$
  select coalesce((('{
    "owner":            {"overview":1,"properties":2,"tenants":2,"leases":2,"maintenance":2,"finance":2,"reports":1},
    "manager":          {"overview":1,"properties":2,"tenants":2,"leases":2,"maintenance":2,"finance":2,"reports":1},
    "accounts":         {"overview":1,"properties":1,"tenants":1,"leases":1,"maintenance":1,"finance":2,"reports":1},
    "administration":   {"overview":1,"properties":1,"tenants":2,"leases":2,"maintenance":2,"finance":1,"reports":0},
    "facilities_lead":  {"overview":1,"properties":1,"tenants":1,"leases":0,"maintenance":2,"finance":0,"reports":0},
    "facility_officer": {"overview":1,"properties":1,"tenants":1,"leases":0,"maintenance":2,"finance":0,"reports":0}
  }'::jsonb) -> p_role ->> p_module)::integer, 0);
$$;

create or replace function public.authority_rank(p_authority text)
returns integer language sql immutable as $$
  select case p_authority when 'ceo' then 4 when 'administrator' then 3 when 'assistant' then 2 when 'member' then 1 else 0 end;
$$;

-- -----------------------------------------------------------------------------
-- 3. Members: authority, PIN sign-in, lockout
-- -----------------------------------------------------------------------------
alter table public.company_members
  add column authority       text,
  add column member_ref      uuid not null default gen_random_uuid(),
  add column sign_in         text not null default 'email' check (sign_in in ('email', 'pin')),
  add column pin_set         boolean not null default false,
  add column department      text check (char_length(department) <= 80),
  add column phone           text check (char_length(phone) <= 30),
  add column failed_attempts integer not null default 0,
  add column locked_until    timestamptz,
  add column lock_count      integer not null default 0,
  add column added_by        uuid references auth.users(id) on delete set null;
alter table public.company_members alter column email drop not null;
update public.company_members set authority = case role
  when 'owner' then 'ceo' when 'manager' then 'administrator' when 'administration' then 'assistant' else 'member' end;
alter table public.company_members alter column authority set not null;
alter table public.company_members alter column authority set default 'member';
alter table public.company_members add constraint company_members_authority_check
  check (authority in ('ceo', 'administrator', 'assistant', 'member'));
-- The job role "Owner" and the authority "CEO" always go together.
alter table public.company_members add constraint company_members_owner_is_ceo
  check ((role = 'owner') = (authority = 'ceo'));
create unique index company_members_member_ref on public.company_members (member_ref);

alter table public.company_invites add column authority text;
update public.company_invites set authority = case role when 'manager' then 'administrator' when 'administration' then 'assistant' else 'member' end;
alter table public.company_invites alter column authority set not null;
alter table public.company_invites add constraint company_invites_authority_check
  check (authority in ('administrator', 'assistant', 'member'));

-- Company names resolve to exactly one company (demo companies excluded).
alter table public.companies add column name_key text
  generated always as (btrim(regexp_replace(lower(name), '[^a-z0-9]+', ' ', 'g'))) stored;
create unique index companies_name_key_unique on public.companies (name_key) where not is_demo;

-- -----------------------------------------------------------------------------
-- 4. New tables
-- -----------------------------------------------------------------------------
create table public.registration_requests (
  id                  uuid primary key default gen_random_uuid(),
  company_name        text not null check (char_length(btrim(company_name)) between 2 and 120),
  city                text check (char_length(city) <= 80),
  currency            text not null default 'GHS' check (currency in ('GHS', 'USD')),
  ceo_name            text not null check (char_length(btrim(ceo_name)) between 2 and 120),
  email               text not null check (email = lower(email) and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' and char_length(email) <= 254),
  phone               text check (char_length(phone) <= 30),
  properties_estimate text check (char_length(properties_estimate) <= 20),
  message             text check (char_length(message) <= 1000),
  status              text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  decision_note       text check (char_length(decision_note) <= 500),
  company_id          uuid references public.companies(id) on delete set null,
  created_at          timestamptz not null default now(),
  reviewed_at         timestamptz,
  reviewed_by         uuid references auth.users(id) on delete set null
);
create unique index registration_one_pending_per_email on public.registration_requests (email) where status = 'pending';
create index on public.registration_requests (status, created_at desc);

create table public.member_setup_codes (
  id          bigint generated always as identity primary key,
  company_id  uuid not null,
  user_id     uuid not null,
  code_hash   text not null check (char_length(code_hash) = 64),
  expires_at  timestamptz not null,
  used_at     timestamptz,
  attempts    integer not null default 0,
  created_by  uuid references auth.users(id) on delete set null,
  created_at  timestamptz not null default now(),
  foreign key (company_id, user_id) references public.company_members (company_id, user_id) on delete cascade
);
create index on public.member_setup_codes (company_id, user_id, created_at desc);

create table public.auth_attempts (
  bucket text not null check (char_length(bucket) <= 120),
  at     timestamptz not null default now()
);
create index on public.auth_attempts (bucket, at desc);

create table public.admin_audit (
  id          bigint generated always as identity primary key,
  company_id  uuid references public.companies(id) on delete cascade,
  actor       uuid references auth.users(id) on delete set null,
  action      text not null check (char_length(action) <= 60),
  target      text check (char_length(target) <= 200),
  detail      jsonb not null default '{}'::jsonb,
  at          timestamptz not null default now()
);
create index on public.admin_audit (company_id, at desc);

create table public.workspace_sections (
  company_id  uuid not null references public.companies(id) on delete cascade,
  section     text not null check (section in ('settings', 'structure', 'tenancy', 'finance', 'maintenance', 'team', 'activity')),
  data        jsonb not null default '{}'::jsonb check (jsonb_typeof(data) = 'object'),
  version     integer not null default 0,
  updated_at  timestamptz not null default now(),
  updated_by  uuid references auth.users(id) on delete set null,
  primary key (company_id, section)
);

-- -----------------------------------------------------------------------------
-- 5. Sections: which top-level workspace key lives where
-- -----------------------------------------------------------------------------
create or replace function public.section_of(p_key text)
returns text language sql immutable as $$
  select case
    when p_key in ('properties', 'buildings', 'floors', 'variants', 'units') then 'structure'
    when p_key in ('tenants', 'leases') then 'tenancy'
    when p_key in ('charges', 'adjustments', 'payments', 'allocations', 'deposits', 'depositTransactions', 'expenses', 'followUps', 'finance') then 'finance'
    when p_key = 'maintenance' then 'maintenance'
    when p_key = 'team' then 'team'
    when p_key in ('auditLog', 'activities', 'notifications', 'documents', 'sequences', 'feedback') then 'activity'
    else 'settings' end;
$$;

create or replace function public.split_workspace(p_doc jsonb)
returns table (section text, data jsonb) language sql immutable as $$
  select s, coalesce((select jsonb_object_agg(e.key, e.value) from jsonb_each(coalesce(p_doc, '{}'::jsonb)) e where public.section_of(e.key) = s), '{}'::jsonb)
  from unnest(array['settings', 'structure', 'tenancy', 'finance', 'maintenance', 'team', 'activity']) s;
$$;

-- The whole workspace (or only the given sections), as one document.
create or replace function public.workspace_doc(p_company uuid, p_sections text[] default null)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb)
  from workspace_sections ws, jsonb_each(ws.data) e
  where ws.company_id = p_company and (p_sections is null or ws.section = any(p_sections));
$$;

create or replace function public.init_sections(p_company uuid)
returns void language sql security definer set search_path = public as $$
  insert into workspace_sections (company_id, section)
  select p_company, s from unnest(array['settings', 'structure', 'tenancy', 'finance', 'maintenance', 'team', 'activity']) s
  on conflict do nothing;
$$;

-- Replace every section from one document (setup, demo reset, restore).
create or replace function public.write_all_sections(p_company uuid, p_doc jsonb)
returns integer language plpgsql security definer set search_path = public as $$
declare v_new integer;
begin
  perform public.init_sections(p_company);
  update workspace_sections ws set data = s.data, version = ws.version + 1, updated_at = now(), updated_by = auth.uid()
  from public.split_workspace(p_doc) s where ws.company_id = p_company and ws.section = s.section;
  update workspaces set version = version + 1, updated_at = now(), updated_by = auth.uid()
  where company_id = p_company returning version into v_new;
  return v_new;
end $$;

-- Split the existing workspaces, then prove the split rebuilds each exactly.
insert into public.workspace_sections (company_id, section, data, version, updated_at, updated_by)
select w.company_id, s.section, s.data, w.version, w.updated_at, w.updated_by
from public.workspaces w cross join lateral public.split_workspace(w.data) s;

do $$
begin
  if exists (select 1 from public.workspaces w where public.workspace_doc(w.company_id) is distinct from w.data) then
    raise exception 'split_check_failed' using hint = 'A workspace did not rebuild exactly from its sections. Nothing was changed.';
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- 6. Who am I in this company
-- -----------------------------------------------------------------------------
create or replace function public.my_member(p_company uuid)
returns public.company_members language sql stable security definer set search_path = public as $$
  select m.* from company_members m join companies c on c.id = m.company_id
  where m.company_id = p_company and m.user_id = auth.uid() and m.status = 'active' and c.status = 'active';
$$;

create or replace function public.audit_admin(p_company uuid, p_actor uuid, p_action text, p_target text, p_detail jsonb default '{}'::jsonb)
returns void language sql security definer set search_path = public as $$
  insert into admin_audit (company_id, actor, action, target, detail) values (p_company, p_actor, p_action, left(p_target, 200), coalesce(p_detail, '{}'::jsonb));
$$;

-- May p_actor give someone this authority and job role (and, for an existing
-- member p_target, change them)? Returns an error code, or null when allowed.
--   CEO           anyone, including other CEOs
--   Administrator Assistants and Team members
--   Assistant     Team members
--   Team member   nobody
-- Nobody but a CEO may hand out more module access than their own role has.
create or replace function public.people_check(p_company uuid, p_actor uuid, p_authority text, p_role text, p_target uuid default null)
returns text language plpgsql stable security definer set search_path = public as $$
declare
  v_me company_members%rowtype;
  v_target company_members%rowtype;
  v_rank integer;
begin
  select m.* into v_me from company_members m join companies c on c.id = m.company_id
  where m.company_id = p_company and m.user_id = p_actor and m.status = 'active' and c.status = 'active';
  if v_me.user_id is null then return 'no_access'; end if;
  v_rank := public.authority_rank(v_me.authority);
  if v_rank < 2 then return 'no_access'; end if;
  if public.authority_rank(p_authority) = 0 then return 'invalid_authority'; end if;
  if coalesce(p_role, '') not in ('owner', 'manager', 'accounts', 'administration', 'facilities_lead', 'facility_officer') then return 'invalid_role'; end if;
  if (p_role = 'owner') is distinct from (p_authority = 'ceo') then return 'role_authority_mismatch'; end if;
  if v_me.authority is distinct from 'ceo' then
    if public.authority_rank(p_authority) >= v_rank then return 'authority_too_high'; end if;
    if exists (select 1 from unnest(array['overview', 'properties', 'tenants', 'leases', 'maintenance', 'finance', 'reports']) area
               where public.role_level(p_role, area) > public.role_level(v_me.role, area)) then
      return 'role_too_high';
    end if;
  end if;
  if p_target is not null then
    select * into v_target from company_members where company_id = p_company and user_id = p_target;
    if v_target.user_id is null then return 'not_found'; end if;
    if v_me.authority is distinct from 'ceo' and public.authority_rank(v_target.authority) >= v_rank then return 'authority_too_high'; end if;
  end if;
  return null;
end $$;

-- -----------------------------------------------------------------------------
-- 7. Context, companies, workspaces
-- -----------------------------------------------------------------------------
create or replace function public.my_context()
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_email text := public.my_email();
  v_admin boolean := public.is_pilot_admin();
begin
  if v_uid is null then raise exception 'not_signed_in'; end if;

  -- Accept invitations to companies that are still active.
  insert into company_members (company_id, user_id, email, display_name, role, authority)
  select i.company_id, v_uid, v_email, null, i.role, i.authority
  from company_invites i join companies c on c.id = i.company_id and c.status = 'active'
  where i.email = v_email
  on conflict (company_id, user_id) do nothing;
  delete from company_invites where email = v_email;

  return jsonb_build_object(
    'userId', v_uid,
    'email', v_email,
    'isAdmin', v_admin,
    -- Demo companies: pilot admins, approved CEOs and listed pilot emails.
    'canCreateCompany', v_admin
      or exists (select 1 from pilot_access a where a.email = v_email and a.status = 'active')
      or exists (select 1 from company_members m where m.user_id = v_uid and m.authority = 'ceo' and m.status = 'active'),
    -- Real companies come from approved registration requests; only pilot
    -- admins create one directly.
    'canCreateOwnCompany', v_admin,
    'companies', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', c.id, 'name', c.name, 'city', c.city, 'currency', c.currency, 'isDemo', c.is_demo,
        'status', c.status, 'role', m.role, 'authority', m.authority, 'memberStatus', m.status
      ) order by c.is_demo, c.created_at)
      from company_members m join companies c on c.id = m.company_id
      where m.user_id = v_uid
    ), '[]'::jsonb)
  );
end $$;

drop function if exists public.create_company(text, text, text, boolean, text);
create or replace function public.create_company(p_name text, p_city text default null, p_currency text default 'GHS', p_is_demo boolean default false, p_display_name text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_email text := public.my_email();
  v_demo boolean := coalesce(p_is_demo, false);
  v_id uuid;
begin
  if v_uid is null then raise exception 'not_signed_in'; end if;
  if v_demo then
    if not (public.is_pilot_admin()
            or exists (select 1 from pilot_access a where a.email = v_email and a.status = 'active')
            or exists (select 1 from company_members m where m.user_id = v_uid and m.authority = 'ceo' and m.status = 'active')) then
      raise exception 'not_on_pilot' using hint = 'Ask the FIE team to add your email to the pilot.';
    end if;
    if (select count(*) from companies where created_by = v_uid and is_demo) >= 1 then
      raise exception 'company_limit' using hint = 'You already have a demo company.';
    end if;
  else
    -- No self-service activation: real companies come from approved requests.
    if not public.is_pilot_admin() then raise exception 'registration_required'; end if;
    if (select count(*) from companies where created_by = v_uid and not is_demo) >= 2 then
      raise exception 'company_limit' using hint = 'You can create up to two companies during the pilot.';
    end if;
    if exists (select 1 from companies c where c.name_key = btrim(regexp_replace(lower(p_name), '[^a-z0-9]+', ' ', 'g')) and not c.is_demo) then
      raise exception 'company_name_taken';
    end if;
  end if;
  insert into companies (name, city, currency, is_demo, created_by)
  values (btrim(p_name), nullif(btrim(coalesce(p_city, '')), ''), coalesce(p_currency, 'GHS'), v_demo, v_uid)
  returning id into v_id;
  insert into company_members (company_id, user_id, email, display_name, role, authority)
  values (v_id, v_uid, v_email, nullif(btrim(coalesce(p_display_name, '')), ''), 'owner', 'ceo');
  insert into workspaces (company_id, data, version, updated_by) values (v_id, '{}'::jsonb, 0, v_uid);
  perform public.init_sections(v_id);
  perform public.audit_admin(v_id, v_uid, 'company.created', btrim(p_name), jsonb_build_object('demo', v_demo));
  return jsonb_build_object('id', v_id, 'version', 0);
end $$;

-- May the caller read this section? Finance only for roles that see money.
create or replace function public.can_read_section(p_company uuid, p_section text)
returns boolean language plpgsql stable security definer set search_path = public as $$
declare v_role text := public.company_role(p_company);
begin
  if v_role is null then return false; end if;
  if p_section = 'finance' then
    return greatest(public.role_level(v_role, 'finance'), public.role_level(v_role, 'leases')) >= 1;
  end if;
  return true;
end $$;

create or replace function public.load_workspace(p_company uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_me company_members%rowtype := public.my_member(p_company);
  v_readable text[];
  v_manages boolean;
begin
  if v_me.user_id is null then raise exception 'no_access'; end if;
  v_manages := public.authority_rank(v_me.authority) >= 2;
  select array_agg(s) into v_readable
  from unnest(array['settings', 'structure', 'tenancy', 'finance', 'maintenance', 'team', 'activity']) s
  where public.can_read_section(p_company, s);
  return (
    select jsonb_build_object(
      'company', jsonb_build_object('id', c.id, 'name', c.name, 'city', c.city, 'currency', c.currency, 'isDemo', c.is_demo),
      'role', v_me.role,
      'authority', v_me.authority,
      'version', w.version,
      'updatedAt', w.updated_at,
      'readable', to_jsonb(v_readable),
      'sections', (select jsonb_object_agg(ws.section, ws.version) from workspace_sections ws where ws.company_id = c.id and ws.section = any(v_readable)),
      'data', public.workspace_doc(c.id, v_readable),
      'members', (select coalesce(jsonb_agg(jsonb_build_object(
          'userId', m.user_id, 'email', m.email, 'name', m.display_name, 'role', m.role, 'authority', m.authority,
          'status', m.status, 'signIn', m.sign_in, 'pinSet', m.pin_set, 'department', m.department, 'phone', m.phone,
          'locked', m.locked_until is not null and m.locked_until > now())), '[]'::jsonb)
        from company_members m where m.company_id = c.id),
      'invites', (select coalesce(jsonb_agg(jsonb_build_object('email', i.email, 'role', i.role, 'authority', i.authority, 'invitedAt', i.invited_at)), '[]'::jsonb)
        from company_invites i where i.company_id = c.id and v_manages)
    )
    from companies c join workspaces w on w.company_id = c.id
    where c.id = p_company
  );
end $$;

-- Every element that differs between two arrays (added, changed or removed).
create or replace function public.changed_elements(p_old jsonb, p_new jsonb)
returns setof jsonb language sql immutable as $$
  (select value from jsonb_array_elements(coalesce(p_new, '[]'::jsonb)) except select value from jsonb_array_elements(coalesce(p_old, '[]'::jsonb)))
  union all
  (select value from jsonb_array_elements(coalesce(p_old, '[]'::jsonb)) except select value from jsonb_array_elements(coalesce(p_new, '[]'::jsonb)));
$$;

-- Units with the fields lease and maintenance work may change removed.
create or replace function public.units_fixed_part(p_units jsonb)
returns jsonb language sql immutable as $$
  select coalesce(jsonb_agg(u.value - 'status' - 'heldByMaintenance' - 'leaseId' - 'tenantId' order by u.value ->> 'id'), '[]'::jsonb)
  from jsonb_array_elements(coalesce(p_units, '[]'::jsonb)) u;
$$;

-- Is every record in p_records (each with a propertyId) in p_clearance?
create or replace function public.within_clearance(p_records jsonb[], p_clearance jsonb)
returns boolean language sql immutable as $$
  select not exists (
    select 1 from unnest(coalesce(p_records, array[]::jsonb[])) r
    where coalesce(r ->> 'propertyId', '') = '' or not (coalesce(p_clearance, '[]'::jsonb) ? (r ->> 'propertyId'))
  );
$$;

-- Why may the caller NOT write this section (error code), or null if they may.
create or replace function public.section_write_problem(p_company uuid, p_section text, p_old jsonb, p_new jsonb)
returns text language plpgsql stable security definer set search_path = public as $$
declare
  v_me company_members%rowtype := public.my_member(p_company);
  v_role text := v_me.role;
  v_member jsonb;
  v_assigned boolean;
  v_clearance jsonb;
  v_changed jsonb[];
begin
  if v_me.user_id is null then return 'no_access'; end if;
  -- Property clearance, as the people who manage the team set it.
  select t.value into v_member from jsonb_array_elements(coalesce(public.workspace_doc(p_company, array['team']) -> 'team', '[]'::jsonb)) t
  where t.value ->> 'userId' = v_me.user_id::text limit 1;
  v_assigned := coalesce(v_member ->> 'scope', '') = 'assigned' and v_role not in ('owner', 'manager');
  v_clearance := coalesce(v_member -> 'propertyIds', '[]'::jsonb);

  if p_section = 'settings' then
    if v_me.authority not in ('ceo', 'administrator') then return 'section_not_allowed'; end if;
    if jsonb_array_length(coalesce(p_new -> 'organisations', '[]'::jsonb)) <> 1
       or coalesce(p_new #>> '{organisations,0,id}', '') <> p_company::text then
      return 'invalid_workspace';
    end if;
    return null;
  elsif p_section = 'structure' then
    if public.role_level(v_role, 'properties') >= 2 then return null; end if;
    if greatest(public.role_level(v_role, 'maintenance'), public.role_level(v_role, 'leases')) < 2 then return 'section_not_allowed'; end if;
    -- Lease and maintenance work may only change a unit's occupancy fields.
    if (p_new - 'units') is distinct from (p_old - 'units') then return 'section_not_allowed'; end if;
    if public.units_fixed_part(p_new -> 'units') is distinct from public.units_fixed_part(p_old -> 'units') then return 'section_not_allowed'; end if;
    if v_assigned then
      select array_agg(x) into v_changed from public.changed_elements(p_old -> 'units', p_new -> 'units') x;
      if not public.within_clearance(v_changed, v_clearance) then return 'outside_clearance'; end if;
    end if;
    return null;
  elsif p_section = 'tenancy' then
    if greatest(public.role_level(v_role, 'tenants'), public.role_level(v_role, 'leases')) >= 2 then return null; end if;
    return 'section_not_allowed';
  elsif p_section = 'finance' then
    -- Lease work creates and cancels rent charges and deposits, so lease
    -- managers may change finance records too.
    if greatest(public.role_level(v_role, 'finance'), public.role_level(v_role, 'leases')) >= 2 then return null; end if;
    return 'section_not_allowed';
  elsif p_section = 'maintenance' then
    if public.role_level(v_role, 'maintenance') < 2 then return 'section_not_allowed'; end if;
    if v_assigned then
      select array_agg(x) into v_changed from public.changed_elements(p_old -> 'maintenance', p_new -> 'maintenance') x;
      if not public.within_clearance(v_changed, v_clearance) then return 'outside_clearance'; end if;
    end if;
    return null;
  elsif p_section = 'team' then
    if public.authority_rank(v_me.authority) < 2 then return 'section_not_allowed'; end if;
    return null;
  elsif p_section = 'activity' then
    -- Anyone active may add to the activity trail, but nobody may alter or
    -- remove an audit entry (beyond the oldest, past the 4,000 kept).
    if exists (
      select 1 from jsonb_array_elements(coalesce(p_new -> 'auditLog', '[]'::jsonb)) n
      join jsonb_array_elements(coalesce(p_old -> 'auditLog', '[]'::jsonb)) o on o.value ->> 'id' = n.value ->> 'id'
      where o.value is distinct from n.value
    ) then return 'audit_locked'; end if;
    if jsonb_array_length(coalesce(p_new -> 'auditLog', '[]'::jsonb)) < least(jsonb_array_length(coalesce(p_old -> 'auditLog', '[]'::jsonb)), 4000) then
      return 'audit_locked';
    end if;
    return null;
  end if;
  return 'invalid_section';
end $$;

-- Save some sections of a workspace. p_sections = { section: data },
-- p_versions = { section: version this copy was loaded at }. All or nothing:
-- refused with 'workspace_conflict' if any section changed since, and with
-- 'section_not_allowed' (hint = the section) if the person's role may not
-- change it.
create or replace function public.save_sections(p_company uuid, p_sections jsonb, p_versions jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_me company_members%rowtype := public.my_member(p_company);
  v_key text;
  v_value jsonb;
  v_old workspace_sections%rowtype;
  v_problem text;
  v_demo boolean;
  v_company_version integer;
  v_out jsonb := '{}'::jsonb;
begin
  if v_me.user_id is null then raise exception 'no_access'; end if;
  if jsonb_typeof(p_sections) is distinct from 'object' or p_sections = '{}'::jsonb then raise exception 'invalid_workspace'; end if;
  if pg_column_size(p_sections) > 8 * 1024 * 1024 then raise exception 'workspace_too_large'; end if;

  -- Lock the sections being written, in a fixed order (no deadlocks).
  perform 1 from workspace_sections ws where ws.company_id = p_company and ws.section in (select jsonb_object_keys(p_sections)) order by ws.section for update;

  for v_key, v_value in select key, value from jsonb_each(p_sections) order by key loop
    if v_key not in ('settings', 'structure', 'tenancy', 'finance', 'maintenance', 'team', 'activity') then raise exception 'invalid_section'; end if;
    if jsonb_typeof(v_value) is distinct from 'object' then raise exception 'invalid_workspace'; end if;
    if exists (select 1 from jsonb_object_keys(v_value) k where public.section_of(k) <> v_key) then
      raise exception 'invalid_workspace' using hint = v_key;
    end if;
    select * into v_old from workspace_sections where company_id = p_company and section = v_key;
    if v_old.company_id is null then raise exception 'no_access'; end if;
    -- Permission first, so a refused section never reveals its version.
    v_problem := public.section_write_problem(p_company, v_key, v_old.data, v_value);
    if v_problem is not null then raise exception '%', v_problem using hint = v_key; end if;
    if v_old.version is distinct from (p_versions ->> v_key)::integer then raise exception 'workspace_conflict' using hint = v_key; end if;
  end loop;

  -- Restore point at most every 6 hours (not for demo companies).
  select is_demo into v_demo from companies where id = p_company;
  if not v_demo and (select version from workspaces where company_id = p_company) > 0 and not exists (
    select 1 from workspace_backups b where b.company_id = p_company and b.taken_at > now() - interval '6 hours'
  ) then
    insert into workspace_backups (company_id, version, data, reason)
    select p_company, w.version, public.workspace_doc(p_company), 'automatic' from workspaces w where w.company_id = p_company;
    delete from workspace_backups b where b.company_id = p_company and b.reason = 'automatic' and b.taken_at < now() - interval '30 days';
  end if;

  for v_key, v_value in select key, value from jsonb_each(p_sections) loop
    update workspace_sections set data = v_value, version = version + 1, updated_at = now(), updated_by = auth.uid()
    where company_id = p_company and section = v_key;
    v_out := v_out || jsonb_build_object(v_key, (p_versions ->> v_key)::integer + 1);
  end loop;
  update workspaces set version = version + 1, updated_at = now(), updated_by = auth.uid()
  where company_id = p_company returning version into v_company_version;
  return jsonb_build_object('version', v_company_version, 'sections', v_out);
end $$;

-- The old whole-workspace save: refused, so an out-of-date browser can never
-- write somewhere FIE no longer reads. The person is asked to reload.
create or replace function public.save_workspace(p_company uuid, p_data jsonb, p_expected_version integer)
returns integer language plpgsql security definer set search_path = public as $$
begin
  raise exception 'app_updated' using hint = 'FIE was updated. Reload the page to keep working.';
end $$;

create or replace function public.reset_demo_workspace(p_company uuid, p_data jsonb)
returns integer language plpgsql security definer set search_path = public as $$
begin
  if public.company_role(p_company) is null then raise exception 'no_access'; end if;
  if not (select is_demo from companies where id = p_company) then raise exception 'not_a_demo_company'; end if;
  if coalesce(p_data #>> '{organisations,0,id}', '') <> p_company::text then raise exception 'invalid_workspace'; end if;
  return public.write_all_sections(p_company, p_data);
end $$;

-- First open of a company: the CEO sets the workspace up (all sections at once).
create or replace function public.setup_workspace(p_company uuid, p_data jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_me company_members%rowtype := public.my_member(p_company);
  v_new integer;
begin
  if v_me.user_id is null then raise exception 'no_access'; end if;
  if v_me.authority is distinct from 'ceo' then raise exception 'setup_by_ceo'; end if;
  if coalesce(p_data #>> '{organisations,0,id}', '') <> p_company::text then raise exception 'invalid_workspace'; end if;
  perform 1 from workspaces where company_id = p_company for update;
  if exists (select 1 from workspace_sections where company_id = p_company and section = 'settings' and data ? 'organisations') then
    raise exception 'workspace_conflict';
  end if;
  v_new := public.write_all_sections(p_company, p_data);
  return jsonb_build_object('version', v_new, 'sections', (select jsonb_object_agg(section, version) from workspace_sections where company_id = p_company));
end $$;

-- -----------------------------------------------------------------------------
-- 8. People (email invitations; authority levels)
-- -----------------------------------------------------------------------------
drop function if exists public.invite_member(uuid, text, text);
create or replace function public.invite_member(p_company uuid, p_email text, p_role text, p_authority text default null)
returns jsonb language plpgsql security definer set search_path = public, auth as $$
declare
  v_email text := lower(btrim(p_email));
  v_authority text := coalesce(p_authority, case p_role when 'manager' then 'administrator' when 'administration' then 'assistant' else 'member' end);
  v_problem text;
  v_user uuid;
begin
  if p_role = 'owner' or v_authority = 'ceo' then raise exception 'invite_as_ceo' using hint = 'Add them first, then make them a CEO once they have joined.'; end if;
  v_problem := public.people_check(p_company, auth.uid(), v_authority, p_role);
  if v_problem is not null then raise exception '%', v_problem; end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'invalid_email'; end if;
  if (select count(*) from company_members where company_id = p_company) + (select count(*) from company_invites where company_id = p_company) >= 25 then
    raise exception 'member_limit';
  end if;
  select id into v_user from auth.users where lower(email) = v_email;
  if v_user is not null then
    if exists (select 1 from company_members where company_id = p_company and user_id = v_user) then
      v_problem := public.people_check(p_company, auth.uid(), v_authority, p_role, v_user);
      if v_problem is not null then raise exception '%', v_problem; end if;
    end if;
    insert into company_members (company_id, user_id, email, role, authority, added_by) values (p_company, v_user, v_email, p_role, v_authority, auth.uid())
    on conflict (company_id, user_id) do update set role = excluded.role, authority = excluded.authority, status = 'active';
    perform public.audit_admin(p_company, auth.uid(), 'member.added', v_email, jsonb_build_object('role', p_role, 'authority', v_authority));
    return jsonb_build_object('status', 'added');
  end if;
  insert into company_invites (company_id, email, role, authority, invited_by) values (p_company, v_email, p_role, v_authority, auth.uid())
  on conflict (company_id, email) do update set role = excluded.role, authority = excluded.authority, invited_at = now();
  perform public.audit_admin(p_company, auth.uid(), 'member.invited', v_email, jsonb_build_object('role', p_role, 'authority', v_authority));
  return jsonb_build_object('status', 'invited');
end $$;

drop function if exists public.set_member(uuid, uuid, text, text);
create or replace function public.set_member(p_company uuid, p_user uuid, p_role text default null, p_status text default null, p_authority text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_target company_members%rowtype;
  v_role text;
  v_authority text;
  v_problem text;
begin
  select * into v_target from company_members where company_id = p_company and user_id = p_user;
  if v_target.user_id is null then raise exception 'not_found'; end if;
  if p_status is not null and p_status not in ('active', 'suspended') then raise exception 'invalid_status'; end if;
  v_role := coalesce(p_role, v_target.role);
  v_authority := coalesce(p_authority, v_target.authority);
  -- Making someone Owner makes them CEO, and the other way round.
  if p_role = 'owner' and p_authority is null then v_authority := 'ceo'; end if;
  if p_authority = 'ceo' and p_role is null then v_role := 'owner'; end if;
  if v_target.role = 'owner' and v_authority <> 'ceo' and p_role is null then v_role := 'manager'; end if;
  if p_user = auth.uid() then
    if p_status = 'suspended' then raise exception 'cannot_suspend_self'; end if;
    if v_role is distinct from v_target.role or v_authority is distinct from v_target.authority then raise exception 'cannot_change_self'; end if;
  end if;
  v_problem := public.people_check(p_company, auth.uid(), v_authority, v_role, p_user);
  if v_problem is not null then raise exception '%', v_problem; end if;
  -- A company always keeps an active CEO.
  if v_target.authority = 'ceo' and (v_authority <> 'ceo' or p_status is not distinct from 'suspended')
     and (select count(*) from company_members where company_id = p_company and authority = 'ceo' and status = 'active') <= 1 then
    raise exception 'last_owner';
  end if;
  update company_members set role = v_role, authority = v_authority, status = coalesce(p_status, status)
  where company_id = p_company and user_id = p_user;
  perform public.audit_admin(p_company, auth.uid(), 'member.changed', coalesce(v_target.display_name, v_target.email, p_user::text),
    jsonb_strip_nulls(jsonb_build_object('role', nullif(v_role, v_target.role), 'authority', nullif(v_authority, v_target.authority), 'status', p_status)));
end $$;

create or replace function public.unlock_member(p_company uuid, p_user uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_target company_members%rowtype;
  v_problem text;
begin
  select * into v_target from company_members where company_id = p_company and user_id = p_user;
  if v_target.user_id is null then raise exception 'not_found'; end if;
  v_problem := public.people_check(p_company, auth.uid(), v_target.authority, v_target.role, p_user);
  if v_problem is not null then raise exception '%', v_problem; end if;
  update company_members set failed_attempts = 0, lock_count = 0, locked_until = null where company_id = p_company and user_id = p_user;
  perform public.audit_admin(p_company, auth.uid(), 'member.unlocked', coalesce(v_target.display_name, p_user::text));
end $$;

create or replace function public.cancel_invite(p_company uuid, p_email text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if public.authority_rank((public.my_member(p_company)).authority) < 2 then raise exception 'no_access'; end if;
  delete from company_invites where company_id = p_company and email = lower(btrim(p_email));
end $$;

-- Administrative actions in this company (CEOs and administrators).
create or replace function public.company_audit(p_company uuid, p_limit integer default 100)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if public.authority_rank((public.my_member(p_company)).authority) < 3 and not public.is_pilot_admin() then raise exception 'no_access'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('action', a.action, 'target', a.target, 'detail', a.detail, 'at', a.at,
      'actor', coalesce((select m.display_name from company_members m where m.company_id = a.company_id and m.user_id = a.actor), 'FIE')) order by a.at desc)
    from (select * from admin_audit where company_id = p_company order by at desc limit least(greatest(p_limit, 1), 500)) a
  ), '[]'::jsonb);
end $$;

-- -----------------------------------------------------------------------------
-- 9. Server-only functions (service role; called by api/access.js after it
--    has verified the caller). Never callable from a browser.
-- -----------------------------------------------------------------------------

-- Rate limit: true when fewer than p_max attempts in the last p_seconds.
create or replace function public.svc_rate(p_bucket text, p_max integer, p_seconds integer)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  delete from auth_attempts where at < now() - interval '1 day' and random() < 0.05;
  if (select count(*) from auth_attempts where bucket = p_bucket and at > now() - make_interval(secs => p_seconds)) >= p_max then
    return false;
  end if;
  insert into auth_attempts (bucket) values (p_bucket);
  return true;
end $$;

create or replace function public.svc_register(p_company_name text, p_city text, p_currency text, p_ceo_name text, p_email text, p_phone text, p_estimate text, p_message text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  -- The same answer whether or not a request already exists (no probing).
  select id into v_id from registration_requests where email = lower(btrim(p_email)) and status = 'pending';
  if v_id is not null then return jsonb_build_object('id', v_id, 'duplicate', true); end if;
  insert into registration_requests (company_name, city, currency, ceo_name, email, phone, properties_estimate, message)
  values (btrim(p_company_name), nullif(btrim(coalesce(p_city, '')), ''), coalesce(nullif(p_currency, ''), 'GHS'), btrim(p_ceo_name), lower(btrim(p_email)),
          nullif(btrim(coalesce(p_phone, '')), ''), nullif(btrim(coalesce(p_estimate, '')), ''), nullif(btrim(coalesce(p_message, '')), ''))
  returning id into v_id;
  perform public.audit_admin(null, null, 'registration.requested', btrim(p_company_name), jsonb_build_object('request', v_id));
  return jsonb_build_object('id', v_id, 'duplicate', false);
end $$;

create or replace function public.svc_owner_emails()
returns jsonb language sql stable security definer set search_path = public, auth as $$
  select coalesce(jsonb_agg(lower(u.email)), '[]'::jsonb) from pilot_admins p join auth.users u on u.id = p.user_id;
$$;

create or replace function public.svc_is_admin(p_user uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from pilot_admins where user_id = p_user);
$$;

create or replace function public.svc_user_by_email(p_email text)
returns uuid language sql stable security definer set search_path = public, auth as $$
  select id from auth.users where lower(email) = lower(btrim(p_email)) limit 1;
$$;

create or replace function public.svc_request(p_request uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select to_jsonb(r) from registration_requests r where r.id = p_request;
$$;

-- Approve: create the company with the CEO (already an auth user) as its
-- first CEO, and let them create a demo company too.
create or replace function public.svc_approve_request(p_request uuid, p_actor uuid, p_ceo uuid, p_company_name text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_r registration_requests%rowtype;
  v_id uuid;
begin
  if not exists (select 1 from pilot_admins where user_id = p_actor) then raise exception 'no_access'; end if;
  select * into v_r from registration_requests where id = p_request for update;
  if v_r.id is null then raise exception 'not_found'; end if;
  if v_r.status <> 'pending' then raise exception 'already_decided'; end if;
  -- The pilot admin may correct the company's name (e.g. it clashes).
  if char_length(btrim(coalesce(p_company_name, ''))) >= 2 then
    v_r.company_name := left(btrim(p_company_name), 120);
    update registration_requests set company_name = v_r.company_name where id = p_request;
  end if;
  if exists (select 1 from companies c where c.name_key = btrim(regexp_replace(lower(v_r.company_name), '[^a-z0-9]+', ' ', 'g')) and not c.is_demo) then
    raise exception 'company_name_taken';
  end if;
  insert into companies (name, city, currency, is_demo, created_by)
  values (v_r.company_name, v_r.city, v_r.currency, false, p_ceo) returning id into v_id;
  insert into company_members (company_id, user_id, email, display_name, role, authority, added_by)
  values (v_id, p_ceo, v_r.email, v_r.ceo_name, 'owner', 'ceo', p_actor);
  insert into workspaces (company_id, data, version, updated_by) values (v_id, '{}'::jsonb, 0, p_ceo);
  perform public.init_sections(v_id);
  insert into pilot_access (email, note, status, added_by) values (v_r.email, left('CEO of ' || v_r.company_name, 200), 'active', p_actor)
  on conflict (email) do update set status = 'active';
  update registration_requests set status = 'approved', company_id = v_id, reviewed_at = now(), reviewed_by = p_actor where id = p_request;
  perform public.audit_admin(v_id, p_actor, 'registration.approved', v_r.company_name, jsonb_build_object('request', p_request, 'ceo', v_r.ceo_name));
  return v_id;
end $$;

create or replace function public.svc_name_taken(p_name text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from companies c where c.name_key = btrim(regexp_replace(lower(coalesce(p_name, '')), '[^a-z0-9]+', ' ', 'g')) and not c.is_demo);
$$;

create or replace function public.admin_list_requests()
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not public.is_pilot_admin() then raise exception 'no_access'; end if;
  return coalesce((select jsonb_agg(to_jsonb(r) order by (r.status = 'pending') desc, r.created_at desc) from registration_requests r), '[]'::jsonb);
end $$;

create or replace function public.admin_reject_request(p_request uuid, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_r registration_requests%rowtype;
begin
  if not public.is_pilot_admin() then raise exception 'no_access'; end if;
  select * into v_r from registration_requests where id = p_request for update;
  if v_r.id is null then raise exception 'not_found'; end if;
  if v_r.status <> 'pending' then raise exception 'already_decided'; end if;
  update registration_requests set status = 'rejected', decision_note = left(nullif(btrim(coalesce(p_note, '')), ''), 500), reviewed_at = now(), reviewed_by = auth.uid()
  where id = p_request;
  perform public.audit_admin(null, auth.uid(), 'registration.rejected', v_r.company_name, jsonb_build_object('request', p_request));
end $$;

-- Team PIN members --------------------------------------------------------------

create or replace function public.svc_people_check(p_company uuid, p_actor uuid, p_authority text, p_role text, p_target uuid default null)
returns text language sql stable security definer set search_path = public as $$
  select public.people_check(p_company, p_actor, p_authority, p_role, p_target);
$$;

create or replace function public.svc_add_pin_member(p_company uuid, p_actor uuid, p_user uuid, p_name text, p_role text, p_authority text,
                                                    p_department text, p_phone text, p_code_hash text, p_expires timestamptz)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_problem text := public.people_check(p_company, p_actor, p_authority, p_role);
  v_ref uuid;
begin
  if v_problem is not null then raise exception '%', v_problem; end if;
  if p_authority = 'ceo' then raise exception 'invite_as_ceo'; end if;
  if char_length(btrim(coalesce(p_name, ''))) < 2 then raise exception 'invalid_name'; end if;
  if (select count(*) from company_members where company_id = p_company) + (select count(*) from company_invites where company_id = p_company) >= 25 then
    raise exception 'member_limit';
  end if;
  insert into company_members (company_id, user_id, email, display_name, role, authority, sign_in, department, phone, added_by)
  values (p_company, p_user, null, btrim(p_name), p_role, p_authority, 'pin', nullif(btrim(coalesce(p_department, '')), ''), nullif(btrim(coalesce(p_phone, '')), ''), p_actor)
  returning member_ref into v_ref;
  insert into member_setup_codes (company_id, user_id, code_hash, expires_at, created_by) values (p_company, p_user, p_code_hash, p_expires, p_actor);
  perform public.audit_admin(p_company, p_actor, 'member.added', btrim(p_name), jsonb_build_object('role', p_role, 'authority', p_authority, 'signIn', 'pin'));
  return jsonb_build_object('memberRef', v_ref, 'userId', p_user);
end $$;

-- A new setup code (first sign-in, or a forgotten PIN). Older codes stop working.
create or replace function public.svc_new_setup_code(p_company uuid, p_actor uuid, p_user uuid, p_code_hash text, p_expires timestamptz)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_target company_members%rowtype;
  v_problem text;
begin
  select * into v_target from company_members where company_id = p_company and user_id = p_user;
  if v_target.user_id is null then raise exception 'not_found'; end if;
  if v_target.sign_in <> 'pin' then raise exception 'not_a_pin_member'; end if;
  v_problem := public.people_check(p_company, p_actor, v_target.authority, v_target.role, p_user);
  if v_problem is not null then raise exception '%', v_problem; end if;
  update member_setup_codes set used_at = now() where company_id = p_company and user_id = p_user and used_at is null;
  insert into member_setup_codes (company_id, user_id, code_hash, expires_at, created_by) values (p_company, p_user, p_code_hash, p_expires, p_actor);
  update company_members set pin_set = false, failed_attempts = 0, lock_count = 0, locked_until = null where company_id = p_company and user_id = p_user;
  perform public.audit_admin(p_company, p_actor, 'member.setup_code', coalesce(v_target.display_name, p_user::text));
end $$;

-- Company sign-in: the company's name → its id and the names on its team.
-- Only first name and last initial are returned (plus the department when two
-- people would otherwise look the same). Demo and disabled companies are never found.
create or replace function public.svc_lookup_company(p_name text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_key text := btrim(regexp_replace(lower(coalesce(p_name, '')), '[^a-z0-9]+', ' ', 'g'));
  v_company companies%rowtype;
begin
  if char_length(v_key) < 2 then return null; end if;
  select * into v_company from companies where name_key = v_key and not is_demo and status = 'active';
  if v_company.id is null then return null; end if;
  return jsonb_build_object(
    'companyId', v_company.id,
    'name', v_company.name,
    'members', coalesce((
      select jsonb_agg(jsonb_build_object('ref', x.member_ref, 'label', case when x.n > 1 and x.department is not null then x.label || ' · ' || x.department else x.label end,
                                          'needsSetup', not x.pin_set) order by x.label)
      from (
        select m.member_ref, m.department, m.pin_set,
               split_part(btrim(m.display_name), ' ', 1) || coalesce(' ' || nullif(left(split_part(btrim(m.display_name), ' ', 2), 1), '') || '.', '') as label,
               count(*) over (partition by split_part(btrim(m.display_name), ' ', 1) || left(split_part(btrim(m.display_name), ' ', 2), 1)) as n
        from company_members m
        where m.company_id = v_company.id and m.status = 'active' and m.sign_in = 'pin'
      ) x
    ), '[]'::jsonb)
  );
end $$;

create or replace function public.svc_member_for_signin(p_company uuid, p_ref uuid)
returns jsonb language sql stable security definer set search_path = public, auth as $$
  select jsonb_build_object('userId', m.user_id, 'authEmail', lower(u.email), 'pinSet', m.pin_set,
                            'lockedUntil', m.locked_until, 'name', m.display_name)
  from company_members m join companies c on c.id = m.company_id join auth.users u on u.id = m.user_id
  where m.company_id = p_company and m.member_ref = p_ref and m.status = 'active' and m.sign_in = 'pin'
    and c.status = 'active' and not c.is_demo;
$$;

-- Record a PIN attempt. Five wrong in a row locks the person for 15 minutes;
-- the third lock in a row keeps them locked until a manager unlocks them.
create or replace function public.svc_signin_result(p_company uuid, p_ref uuid, p_ok boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_m company_members%rowtype;
begin
  select * into v_m from company_members where company_id = p_company and member_ref = p_ref for update;
  if v_m.user_id is null then return null; end if;
  if p_ok then
    update company_members set failed_attempts = 0, lock_count = 0, locked_until = null where company_id = p_company and member_ref = p_ref;
    return jsonb_build_object('locked', false);
  end if;
  v_m.failed_attempts := v_m.failed_attempts + 1;
  if v_m.failed_attempts >= 5 then
    v_m.lock_count := v_m.lock_count + 1;
    v_m.failed_attempts := 0;
    v_m.locked_until := case when v_m.lock_count >= 3 then 'infinity'::timestamptz else now() + interval '15 minutes' end;
    perform public.audit_admin(p_company, null, 'member.locked', coalesce(v_m.display_name, v_m.user_id::text),
      jsonb_build_object('until', case when v_m.lock_count >= 3 then 'unlocked by a manager' else to_char(v_m.locked_until at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI"Z"') end));
  end if;
  update company_members set failed_attempts = v_m.failed_attempts, lock_count = v_m.lock_count, locked_until = v_m.locked_until
  where company_id = p_company and member_ref = p_ref;
  return jsonb_build_object('locked', v_m.locked_until is not null and v_m.locked_until > now(), 'permanent', v_m.lock_count >= 3,
                            'attemptsLeft', case when v_m.locked_until is not null and v_m.locked_until > now() then 0 else 5 - v_m.failed_attempts end);
end $$;

-- Check a setup code. Five wrong codes and the code stops working.
create or replace function public.svc_use_setup_code(p_company uuid, p_ref uuid, p_code_hash text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_m company_members%rowtype;
  v_code member_setup_codes%rowtype;
begin
  select * into v_m from company_members where company_id = p_company and member_ref = p_ref and status = 'active' and sign_in = 'pin';
  if v_m.user_id is null then return jsonb_build_object('ok', false, 'reason', 'invalid'); end if;
  select * into v_code from member_setup_codes
  where company_id = p_company and user_id = v_m.user_id and used_at is null
  order by created_at desc limit 1 for update;
  if v_code.id is null then return jsonb_build_object('ok', false, 'reason', 'no_code'); end if;
  if v_code.expires_at < now() then return jsonb_build_object('ok', false, 'reason', 'expired'); end if;
  if v_code.attempts >= 5 then return jsonb_build_object('ok', false, 'reason', 'too_many'); end if;
  if v_code.code_hash <> p_code_hash then
    update member_setup_codes set attempts = attempts + 1 where id = v_code.id;
    return jsonb_build_object('ok', false, 'reason', case when v_code.attempts + 1 >= 5 then 'too_many' else 'invalid' end);
  end if;
  update member_setup_codes set used_at = now() where id = v_code.id;
  return jsonb_build_object('ok', true, 'userId', v_m.user_id);
end $$;

create or replace function public.svc_pin_set(p_company uuid, p_user uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  update company_members set pin_set = true, failed_attempts = 0, lock_count = 0, locked_until = null where company_id = p_company and user_id = p_user;
  perform public.audit_admin(p_company, p_user, 'member.pin_set', (select display_name from company_members where company_id = p_company and user_id = p_user));
end $$;

-- -----------------------------------------------------------------------------
-- 10. Pilot administration, on sections
-- -----------------------------------------------------------------------------
create or replace function public.admin_overview()
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not public.is_pilot_admin() then raise exception 'no_access'; end if;
  return jsonb_build_object(
    'companies', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', c.id, 'name', c.name, 'city', c.city, 'isDemo', c.is_demo, 'status', c.status, 'createdAt', c.created_at,
        'members', (select coalesce(jsonb_agg(jsonb_build_object('userId', m.user_id, 'email', m.email, 'name', m.display_name, 'role', m.role, 'authority', m.authority, 'signIn', m.sign_in, 'status', m.status)), '[]'::jsonb) from company_members m where m.company_id = c.id),
        'invites', (select count(*) from company_invites i where i.company_id = c.id),
        'counts', (select jsonb_build_object(
          'properties', jsonb_array_length(coalesce(st.data -> 'properties', '[]'::jsonb)),
          'units', jsonb_array_length(coalesce(st.data -> 'units', '[]'::jsonb)),
          'tenants', jsonb_array_length(coalesce(te.data -> 'tenants', '[]'::jsonb)),
          'leases', jsonb_array_length(coalesce(te.data -> 'leases', '[]'::jsonb)),
          'payments', jsonb_array_length(coalesce(fi.data -> 'payments', '[]'::jsonb)),
          'expenses', jsonb_array_length(coalesce(fi.data -> 'expenses', '[]'::jsonb)))
          from workspace_sections st, workspace_sections te, workspace_sections fi
          where st.company_id = c.id and st.section = 'structure' and te.company_id = c.id and te.section = 'tenancy' and fi.company_id = c.id and fi.section = 'finance'),
        'version', w.version, 'updatedAt', w.updated_at,
        'sizeKb', (select round(sum(pg_column_size(ws.data)) / 1024.0) from workspace_sections ws where ws.company_id = c.id),
        'lastSignIn', (select max(e.at) from app_events e where e.company_id = c.id and e.kind = 'sign_in'),
        'signIns7d', (select count(*) from app_events e where e.company_id = c.id and e.kind = 'sign_in' and e.at > now() - interval '7 days'),
        'errors7d', (select count(*) from app_events e where e.company_id = c.id and e.kind <> 'sign_in' and e.at > now() - interval '7 days'),
        'feedback', (select count(*) from feedback f where f.company_id = c.id),
        'backups', (select count(*) from workspace_backups b where b.company_id = c.id)
      ) order by c.is_demo, c.created_at)
      from companies c join workspaces w on w.company_id = c.id
    ), '[]'::jsonb),
    'access', coalesce((select jsonb_agg(to_jsonb(a) order by a.added_at) from pilot_access a), '[]'::jsonb),
    'pendingRequests', (select count(*) from registration_requests where status = 'pending')
  );
end $$;

create or replace function public.admin_restore_backup(p_backup bigint)
returns integer language plpgsql security definer set search_path = public as $$
declare v_b workspace_backups%rowtype;
begin
  if not public.is_pilot_admin() then raise exception 'no_access'; end if;
  select * into v_b from workspace_backups where id = p_backup;
  if v_b.id is null then raise exception 'not_found'; end if;
  if coalesce(v_b.data #>> '{organisations,0,id}', '') <> v_b.company_id::text then raise exception 'invalid_workspace'; end if;
  insert into workspace_backups (company_id, version, data, reason)
  select w.company_id, w.version, public.workspace_doc(w.company_id), 'before restore' from workspaces w where w.company_id = v_b.company_id;
  perform public.audit_admin(v_b.company_id, auth.uid(), 'backup.restored', v_b.reason, jsonb_build_object('backup', p_backup, 'takenAt', v_b.taken_at));
  return public.write_all_sections(v_b.company_id, v_b.data);
end $$;

create or replace function public.admin_backup_now(p_company uuid)
returns bigint language plpgsql security definer set search_path = public as $$
declare v_id bigint;
begin
  if not public.is_pilot_admin() then raise exception 'no_access'; end if;
  insert into workspace_backups (company_id, version, data, reason)
  select w.company_id, w.version, public.workspace_doc(w.company_id), 'manual' from workspaces w where w.company_id = p_company
  returning id into v_id;
  return v_id;
end $$;

-- -----------------------------------------------------------------------------
-- 11. Row Level Security and grants
-- -----------------------------------------------------------------------------
alter table public.registration_requests enable row level security;
alter table public.member_setup_codes    enable row level security;
alter table public.auth_attempts         enable row level security;
alter table public.admin_audit           enable row level security;
alter table public.workspace_sections    enable row level security;

create policy requests_admin on public.registration_requests for select using (public.is_pilot_admin());
create policy admin_audit_select on public.admin_audit for select
  using (public.is_pilot_admin() or (company_id is not null and public.authority_rank((public.my_member(company_id)).authority) >= 3));
create policy sections_select on public.workspace_sections for select
  using (public.can_read_section(company_id, section));
-- member_setup_codes and auth_attempts: no policies at all (server only).

drop policy if exists invites_select on public.company_invites;
create policy invites_select on public.company_invites for select
  using (public.authority_rank((public.my_member(company_id)).authority) >= 2 or public.is_pilot_admin());
drop policy if exists feedback_select on public.feedback;
create policy feedback_select on public.feedback for select
  using (user_id = auth.uid() or public.authority_rank((public.my_member(company_id)).authority) >= 3 or public.is_pilot_admin());

-- Supabase gives signed-in users EXECUTE on every new function by default.
-- Start from nothing, so the list below is all a browser may call (the
-- internal helpers, e.g. write_all_sections, check nothing themselves).
revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function
  public.my_context(), public.create_company(text, text, text, boolean, text), public.load_workspace(uuid),
  public.save_sections(uuid, jsonb, jsonb), public.save_workspace(uuid, jsonb, integer), public.setup_workspace(uuid, jsonb),
  public.reset_demo_workspace(uuid, jsonb),
  public.invite_member(uuid, text, text, text), public.set_member(uuid, uuid, text, text, text), public.unlock_member(uuid, uuid),
  public.cancel_invite(uuid, text), public.company_audit(uuid, integer),
  public.admin_overview(), public.admin_set_company_status(uuid, text), public.admin_set_member_status(uuid, uuid, text),
  public.admin_list_backups(uuid), public.admin_restore_backup(bigint), public.admin_backup_now(uuid),
  public.admin_list_requests(), public.admin_reject_request(uuid, text),
  public.is_pilot_admin(), public.company_role(uuid), public.is_company_member(uuid), public.my_email(),
  public.my_member(uuid), public.can_read_section(uuid, text), public.authority_rank(text), public.role_level(text, text)
to authenticated;
grant execute on function
  public.svc_rate(text, integer, integer), public.svc_register(text, text, text, text, text, text, text, text),
  public.svc_owner_emails(), public.svc_is_admin(uuid), public.svc_user_by_email(text), public.svc_request(uuid),
  public.svc_approve_request(uuid, uuid, uuid, text), public.svc_name_taken(text), public.svc_people_check(uuid, uuid, text, text, uuid),
  public.svc_add_pin_member(uuid, uuid, uuid, text, text, text, text, text, text, timestamptz),
  public.svc_new_setup_code(uuid, uuid, uuid, text, timestamptz), public.svc_lookup_company(text),
  public.svc_member_for_signin(uuid, uuid), public.svc_signin_result(uuid, uuid, boolean),
  public.svc_use_setup_code(uuid, uuid, text), public.svc_pin_set(uuid, uuid)
to service_role;

revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
grant select on public.companies, public.company_members, public.company_invites,
  public.feedback, public.app_events, public.pilot_access, public.pilot_admins, public.workspace_backups,
  public.workspace_sections, public.registration_requests, public.admin_audit to authenticated;
-- Workspaces: only the version (for "someone else saved" checks). The old
-- data column is never readable from a browser again.
grant select (company_id, version, updated_at) on public.workspaces to authenticated;
grant insert on public.feedback, public.app_events to authenticated;
grant update (status, admin_note) on public.feedback to authenticated;
grant insert, update, delete on public.pilot_access to authenticated;

grant select, insert, update, delete on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;

insert into public.fie_migrations (name) values ('0003_access_and_sections');

commit;

-- =============================================================================
-- FIE — migration 0007: the Leadership level; each company sets what its job
-- roles can do.
--
-- Run once per Supabase project, after 0006, in the SQL editor with the role
-- selector on "postgres". All or nothing.
--
-- What it does
--   1. A new level, Leadership, between CEO and Administrator:
--        CEO 5 · Leadership 4 · Administrator 3 · Assistant 2 · Team member 1.
--      Everything an Administrator may do, Leadership may do too; Leadership
--      also manages Administrators. Only a CEO can make someone Leadership.
--   2. Role permissions per company. The workspace's settings may hold
--      rolePermissions = { role: { area: "none" | "view" | "manage" } }.
--      role_level_in() reads them (falling back to FIE's defaults), and every
--      check that used the fixed defaults now uses the company's own:
--      saving each section, reading finance, and who may hand out which role.
--      The Owner role always keeps full access.
--   3. Who may change them (checked on every save of the settings):
--        CEO         any role except Owner
--        Leadership  any role except Owner and their own, and never above
--                    what their own role has (so nobody raises their own
--                    access, directly or through another role)
--        others      nobody
--
-- Existing data: nothing changes. No company has rolePermissions yet, so
-- every role behaves exactly as before until a CEO or Leadership edits it.
-- =============================================================================

begin;

-- 1. Leadership -------------------------------------------------------------

create or replace function public.authority_rank(p_authority text)
returns integer language sql immutable as $$
  select case p_authority when 'ceo' then 5 when 'leadership' then 4 when 'administrator' then 3 when 'assistant' then 2 when 'member' then 1 else 0 end;
$$;

alter table public.company_members drop constraint company_members_authority_check;
alter table public.company_members add constraint company_members_authority_check
  check (authority in ('ceo', 'leadership', 'administrator', 'assistant', 'member'));
alter table public.company_invites drop constraint company_invites_authority_check;
alter table public.company_invites add constraint company_invites_authority_check
  check (authority in ('leadership', 'administrator', 'assistant', 'member'));

-- 2. Role permissions per company -------------------------------------------

-- A level from a rolePermissions document, or FIE's default for that role.
create or replace function public.perms_level(p_perms jsonb, p_role text, p_module text)
returns integer language sql immutable as $$
  select case
    when p_role = 'owner' then public.role_level(p_role, p_module)
    else coalesce(
      case (p_perms -> p_role ->> p_module) when 'none' then 0 when 'view' then 1 when 'manage' then 2 end,
      public.role_level(p_role, p_module))
  end;
$$;

-- The level a job role has in this company.
create or replace function public.role_level_in(p_company uuid, p_role text, p_module text)
returns integer language sql stable security definer set search_path = public as $$
  select public.perms_level(
    (select ws.data -> 'rolePermissions' from workspace_sections ws where ws.company_id = p_company and ws.section = 'settings'),
    p_role, p_module);
$$;

-- Why may the caller NOT change role permissions from p_old to p_new (or null).
create or replace function public.role_permissions_problem(p_me company_members, p_old jsonb, p_new jsonb)
returns text language plpgsql immutable as $$
declare
  v_roles text[] := array['manager', 'accounts', 'administration', 'facilities_lead', 'facility_officer'];
  v_modules text[] := array['overview', 'properties', 'tenants', 'leases', 'maintenance', 'finance', 'reports'];
  v_role text;
  v_module text;
begin
  if p_new is not distinct from p_old then return null; end if;
  if public.authority_rank(p_me.authority) < 4 then return 'roles_not_allowed'; end if;
  if p_new is null then return null; end if; -- back to FIE's defaults
  if jsonb_typeof(p_new) <> 'object' then return 'invalid_permissions'; end if;
  for v_role in select jsonb_object_keys(p_new) loop
    if not (v_role = any(v_roles)) then return 'invalid_permissions'; end if;
    if jsonb_typeof(p_new -> v_role) <> 'object' then return 'invalid_permissions'; end if;
    if exists (select 1 from jsonb_each(p_new -> v_role) e
               where not (e.key = any(v_modules)) or jsonb_typeof(e.value) <> 'string' or (e.value #>> '{}') not in ('none', 'view', 'manage')) then
      return 'invalid_permissions';
    end if;
  end loop;
  if p_me.authority = 'ceo' then return null; end if;
  -- Leadership: not their own role, and never above their own role's level.
  foreach v_role in array v_roles loop
    if (p_new -> v_role) is distinct from (p_old -> v_role) then
      if v_role = p_me.role then return 'own_role'; end if;
      foreach v_module in array v_modules loop
        if public.perms_level(p_new, v_role, v_module) > public.perms_level(p_old, p_me.role, v_module)
           and public.perms_level(p_new, v_role, v_module) > public.perms_level(p_old, v_role, v_module) then
          return 'level_too_high';
        end if;
      end loop;
    end if;
  end loop;
  return null;
end $$;

-- Who may add or change whom: as before, with the company's own role levels.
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
               where public.role_level_in(p_company, p_role, area) > public.role_level_in(p_company, v_me.role, area)) then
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

-- May the caller read this section? Finance only for roles that see money.
create or replace function public.can_read_section(p_company uuid, p_section text)
returns boolean language plpgsql stable security definer set search_path = public as $$
declare v_role text := public.company_role(p_company);
begin
  if v_role is null then return false; end if;
  if p_section = 'finance' then
    return greatest(public.role_level_in(p_company, v_role, 'finance'), public.role_level_in(p_company, v_role, 'leases')) >= 1;
  end if;
  return true;
end $$;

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
    if public.authority_rank(v_me.authority) < 3 then return 'section_not_allowed'; end if;
    if jsonb_array_length(coalesce(p_new -> 'organisations', '[]'::jsonb)) <> 1
       or coalesce(p_new #>> '{organisations,0,id}', '') <> p_company::text then
      return 'invalid_workspace';
    end if;
    return public.role_permissions_problem(v_me, p_old -> 'rolePermissions', p_new -> 'rolePermissions');
  elsif p_section = 'structure' then
    if public.role_level_in(p_company, v_role, 'properties') >= 2 then return null; end if;
    if greatest(public.role_level_in(p_company, v_role, 'maintenance'), public.role_level_in(p_company, v_role, 'leases')) < 2 then return 'section_not_allowed'; end if;
    -- Lease and maintenance work may only change a unit's occupancy fields.
    if (p_new - 'units') is distinct from (p_old - 'units') then return 'section_not_allowed'; end if;
    if public.units_fixed_part(p_new -> 'units') is distinct from public.units_fixed_part(p_old -> 'units') then return 'section_not_allowed'; end if;
    if v_assigned then
      select array_agg(x) into v_changed from public.changed_elements(p_old -> 'units', p_new -> 'units') x;
      if not public.within_clearance(v_changed, v_clearance) then return 'outside_clearance'; end if;
    end if;
    return null;
  elsif p_section = 'tenancy' then
    if greatest(public.role_level_in(p_company, v_role, 'tenants'), public.role_level_in(p_company, v_role, 'leases')) >= 2 then return null; end if;
    return 'section_not_allowed';
  elsif p_section = 'finance' then
    -- Lease work creates and cancels rent charges and deposits, so lease
    -- managers may change finance records too.
    if greatest(public.role_level_in(p_company, v_role, 'finance'), public.role_level_in(p_company, v_role, 'leases')) >= 2 then return null; end if;
    return 'section_not_allowed';
  elsif p_section = 'maintenance' then
    if public.role_level_in(p_company, v_role, 'maintenance') < 2 then return 'section_not_allowed'; end if;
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

-- Internal helpers: not callable from a browser.
revoke execute on function public.perms_level(jsonb, text, text) from public, anon, authenticated;
revoke execute on function public.role_level_in(uuid, text, text) from public, anon, authenticated;
revoke execute on function public.role_permissions_problem(public.company_members, jsonb, jsonb) from public, anon, authenticated;

insert into public.fie_migrations (name) values ('0007_leadership_and_role_permissions');

commit;

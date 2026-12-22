-- =============================================================================
-- FIE — migration 0013: Hostel gender as its own area in Team & access.
--
-- Run once per Supabase project, after 0012, in the SQL editor with the role
-- selector on "postgres". All or nothing. Take a backup first.
--
-- What it does
--   1. A new area, 'gender' (who hostel rooms are for: girls, boys, mixed),
--      that each job role and person can be given: "view" or "manage".
--      FIE's defaults: Owner and Portfolio manager manage it; Accounts,
--      Administration, Facilities supervisor and Facility officer view it.
--      Role permissions and personal access may now name it (the checks
--      that refused unknown areas accept it), and Leadership still can't
--      give more than they have.
--   2. Saving the property structure:
--        - without gender "manage", a hostel's or room's gender must stay as
--          it is; a new hostel starts mixed, and a new room follows the
--          hostel (or, for a new bed, its room);
--        - with gender "manage" but not property "manage", the save may
--          change genders and nothing else (within the person's property
--          clearance, if they only have some properties).
--
-- Existing data: nothing changes. No company has a 'gender' setting yet, so
-- every role gets FIE's defaults above, which match what each role could do
-- before (changing gender needed property "manage").
-- =============================================================================

begin;

-- 1. The area and its defaults ----------------------------------------------

create or replace function public.role_level(p_role text, p_module text)
returns integer language sql immutable as $$
  select coalesce((('{
    "owner":            {"overview":1,"properties":2,"gender":2,"tenants":2,"leases":2,"maintenance":2,"finance":2,"reports":1},
    "manager":          {"overview":1,"properties":2,"gender":2,"tenants":2,"leases":2,"maintenance":2,"finance":2,"reports":1},
    "accounts":         {"overview":1,"properties":1,"gender":1,"tenants":1,"leases":1,"maintenance":1,"finance":2,"reports":1},
    "administration":   {"overview":1,"properties":1,"gender":1,"tenants":2,"leases":2,"maintenance":2,"finance":1,"reports":0},
    "facilities_lead":  {"overview":1,"properties":1,"gender":1,"tenants":1,"leases":0,"maintenance":2,"finance":0,"reports":0},
    "facility_officer": {"overview":1,"properties":1,"gender":1,"tenants":1,"leases":0,"maintenance":2,"finance":0,"reports":0}
  }'::jsonb) -> p_role ->> p_module)::integer, 0);
$$;

-- Role permissions and personal access may name the new area.
create or replace function public.role_permissions_problem(p_me company_members, p_old jsonb, p_new jsonb)
returns text language plpgsql immutable as $$
declare
  v_roles text[] := array['manager', 'accounts', 'administration', 'facilities_lead', 'facility_officer'];
  v_modules text[] := array['overview', 'properties', 'gender', 'tenants', 'leases', 'maintenance', 'finance', 'reports'];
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
    if exists (select 1 from unnest(array['overview', 'properties', 'gender', 'tenants', 'leases', 'maintenance', 'finance', 'reports']) area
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

create or replace function public.member_access_problem(p_company uuid, p_me company_members, p_old_team jsonb, p_new_team jsonb)
returns text language plpgsql stable security definer set search_path = public as $$
declare
  v_modules text[] := array['overview', 'properties', 'gender', 'tenants', 'leases', 'maintenance', 'finance', 'reports'];
  v_new jsonb;
  v_old jsonb;
  v_target company_members%rowtype;
  v_module text;
  v_level integer;
begin
  for v_new in select value from jsonb_array_elements(coalesce(p_new_team, '[]'::jsonb)) loop
    select o.value into v_old from jsonb_array_elements(coalesce(p_old_team, '[]'::jsonb)) o
    where o.value ->> 'id' = v_new ->> 'id' limit 1;
    if (v_new -> 'accessOverride') is not distinct from (v_old -> 'accessOverride')
       and (v_new ->> 'userId') is not distinct from (v_old ->> 'userId') then
      continue;
    end if;
    if v_new -> 'accessOverride' is null or v_new -> 'accessOverride' = 'null'::jsonb then
      -- Removing an override (back to the job role).
      if v_old -> 'accessOverride' is null or v_old -> 'accessOverride' = 'null'::jsonb then continue; end if;
    end if;
    if public.authority_rank(p_me.authority) < 4 then return 'access_not_allowed'; end if;
    -- The person, as the company knows them.
    select * into v_target from company_members
    where company_id = p_company and user_id::text = coalesce(v_new ->> 'userId', '');
    if v_target.user_id is null then return 'invalid_permissions'; end if;
    if v_target.user_id = p_me.user_id then return 'own_access'; end if;
    if v_target.role = 'owner' then return 'invalid_permissions'; end if;
    if p_me.authority <> 'ceo' and public.authority_rank(v_target.authority) >= public.authority_rank(p_me.authority) then
      return 'authority_too_high';
    end if;
    if v_new -> 'accessOverride' is null or v_new -> 'accessOverride' = 'null'::jsonb then continue; end if;
    if jsonb_typeof(v_new -> 'accessOverride') <> 'object' then return 'invalid_permissions'; end if;
    if exists (select 1 from jsonb_each(v_new -> 'accessOverride') e
               where not (e.key = any(v_modules)) or jsonb_typeof(e.value) <> 'string' or (e.value #>> '{}') not in ('none', 'view', 'manage')) then
      return 'invalid_permissions';
    end if;
    if p_me.authority <> 'ceo' then
      -- Leadership: never above what they can do themselves (unless lowering).
      foreach v_module in array v_modules loop
        v_level := case (v_new -> 'accessOverride' ->> v_module) when 'none' then 0 when 'view' then 1 when 'manage' then 2 end;
        if v_level is not null
           and v_level > public.member_level(p_company, p_me.user_id, p_me.role, v_module)
           and v_level > public.member_level(p_company, v_target.user_id, v_target.role, v_module) then
          return 'level_too_high';
        end if;
      end loop;
    end if;
  end loop;
  return null;
end $$;

-- 2. Saving the structure ---------------------------------------------------

-- A gender as stored: '' when not set.
create or replace function public.gender_of(p_rec jsonb)
returns text language sql immutable as $$
  select coalesce(nullif(p_rec ->> 'gender', ''), '');
$$;

-- The structure without who rooms are for (nor when records were last edited).
create or replace function public.without_gender(p_doc jsonb)
returns jsonb language sql immutable as $$
  select coalesce(p_doc, '{}'::jsonb)
    || jsonb_build_object(
      'properties', (select coalesce(jsonb_agg(x.value - 'gender' - 'updatedAt' order by x.value ->> 'id'), '[]'::jsonb) from jsonb_array_elements(coalesce(p_doc -> 'properties', '[]'::jsonb)) x),
      'units', (select coalesce(jsonb_agg(x.value - 'gender' - 'updatedAt' order by x.value ->> 'id'), '[]'::jsonb) from jsonb_array_elements(coalesce(p_doc -> 'units', '[]'::jsonb)) x));
$$;

-- Why may someone without gender "manage" NOT save this structure (or null).
create or replace function public.gender_problem(p_old jsonb, p_new jsonb)
returns text language plpgsql immutable as $$
declare
  v_rec jsonb;
  v_old jsonb;
begin
  -- Hostels: an existing one keeps its gender; a new one starts mixed.
  for v_rec in select value from jsonb_array_elements(coalesce(p_new -> 'properties', '[]'::jsonb)) loop
    select o.value into v_old from jsonb_array_elements(coalesce(p_old -> 'properties', '[]'::jsonb)) o where o.value ->> 'id' = v_rec ->> 'id' limit 1;
    if v_old is not null then
      if public.gender_of(v_rec) is distinct from public.gender_of(v_old) then return 'gender_not_allowed'; end if;
    elsif public.gender_of(v_rec) not in ('', 'mixed') then
      return 'gender_not_allowed';
    end if;
  end loop;
  -- Rooms and beds: an existing one keeps its own; a new one follows the
  -- hostel, or (a bed split from a room) the room it belongs to.
  for v_rec in select value from jsonb_array_elements(coalesce(p_new -> 'units', '[]'::jsonb)) loop
    select o.value into v_old from jsonb_array_elements(coalesce(p_old -> 'units', '[]'::jsonb)) o where o.value ->> 'id' = v_rec ->> 'id' limit 1;
    if v_old is not null then
      if public.gender_of(v_rec) is distinct from public.gender_of(v_old) then return 'gender_not_allowed'; end if;
    elsif public.gender_of(v_rec) <> '' and not exists (
      select 1 from jsonb_array_elements(coalesce(p_old -> 'units', '[]'::jsonb)) o
      where coalesce(v_rec ->> 'room', '') <> ''
        and o.value ->> 'propertyId' = v_rec ->> 'propertyId' and o.value ->> 'room' = v_rec ->> 'room'
        and public.gender_of(o.value) = public.gender_of(v_rec)
    ) then
      return 'gender_not_allowed';
    end if;
  end loop;
  return null;
end $$;

create or replace function public.section_write_problem(p_company uuid, p_section text, p_old jsonb, p_new jsonb)
returns text language plpgsql stable security definer set search_path = public as $$
declare
  v_me company_members%rowtype := public.my_member(p_company);
  v_role text := v_me.role;
  v_member jsonb;
  v_assigned boolean;
  v_clearance jsonb;
  v_changed jsonb[];
  v_lvl_properties integer;
  v_lvl_tenants integer;
  v_lvl_leases integer;
  v_lvl_maintenance integer;
  v_lvl_finance integer;
  v_lvl_gender integer;
  v_gender text;
  v_price text;
begin
  if v_me.user_id is null then return 'no_access'; end if;
  -- Property clearance, as the people who manage the team set it.
  select t.value into v_member from jsonb_array_elements(coalesce(public.workspace_doc(p_company, array['team']) -> 'team', '[]'::jsonb)) t
  where t.value ->> 'userId' = v_me.user_id::text limit 1;
  v_assigned := coalesce(v_member ->> 'scope', '') = 'assigned' and v_role not in ('owner', 'manager');
  v_clearance := coalesce(v_member -> 'propertyIds', '[]'::jsonb);
  v_lvl_properties := public.member_level(p_company, v_me.user_id, v_role, 'properties');
  v_lvl_tenants := public.member_level(p_company, v_me.user_id, v_role, 'tenants');
  v_lvl_leases := public.member_level(p_company, v_me.user_id, v_role, 'leases');
  v_lvl_maintenance := public.member_level(p_company, v_me.user_id, v_role, 'maintenance');
  v_lvl_finance := public.member_level(p_company, v_me.user_id, v_role, 'finance');
  v_lvl_gender := public.member_level(p_company, v_me.user_id, v_role, 'gender');

  if p_section = 'settings' then
    if public.authority_rank(v_me.authority) < 3 then return 'section_not_allowed'; end if;
    if jsonb_array_length(coalesce(p_new -> 'organisations', '[]'::jsonb)) <> 1
       or coalesce(p_new #>> '{organisations,0,id}', '') <> p_company::text then
      return 'invalid_workspace';
    end if;
    return public.role_permissions_problem(v_me, p_old -> 'rolePermissions', p_new -> 'rolePermissions');
  elsif p_section = 'structure' then
    -- Only a CEO sets or changes prices.
    if v_me.authority <> 'ceo' then
      v_price := public.price_problem(p_old, p_new);
      if v_price is not null then return v_price; end if;
    end if;
    -- Only people whose access includes hostel gender change who rooms are for.
    if v_lvl_gender < 2 then
      v_gender := public.gender_problem(p_old, p_new);
      if v_gender is not null then return v_gender; end if;
    end if;
    if v_lvl_properties >= 2 then return null; end if;
    -- Hostel gender on its own: nothing else in the structure may change.
    if v_lvl_gender >= 2 and public.without_gender(p_new) is not distinct from public.without_gender(p_old) then
      if v_assigned then
        select array_agg(x) into v_changed from public.changed_elements(p_old -> 'units', p_new -> 'units') x;
        if not public.within_clearance(v_changed, v_clearance) then return 'outside_clearance'; end if;
        if exists (select 1 from public.changed_elements(p_old -> 'properties', p_new -> 'properties') x
                   where not (coalesce(v_clearance, '[]'::jsonb) ? (x ->> 'id'))) then
          return 'outside_clearance';
        end if;
      end if;
      return null;
    end if;
    if greatest(v_lvl_maintenance, v_lvl_leases) < 2 then return 'section_not_allowed'; end if;
    -- Lease and maintenance work may only change a unit's occupancy fields.
    if (p_new - 'units') is distinct from (p_old - 'units') then return 'section_not_allowed'; end if;
    if public.units_fixed_part(p_new -> 'units') is distinct from public.units_fixed_part(p_old -> 'units') then return 'section_not_allowed'; end if;
    if v_assigned then
      select array_agg(x) into v_changed from public.changed_elements(p_old -> 'units', p_new -> 'units') x;
      if not public.within_clearance(v_changed, v_clearance) then return 'outside_clearance'; end if;
    end if;
    return null;
  elsif p_section = 'tenancy' then
    if greatest(v_lvl_tenants, v_lvl_leases) >= 2 then return null; end if;
    return 'section_not_allowed';
  elsif p_section = 'finance' then
    -- Lease work creates and cancels rent charges and deposits, so lease
    -- managers may change finance records too.
    if greatest(v_lvl_finance, v_lvl_leases) >= 2 then return null; end if;
    return 'section_not_allowed';
  elsif p_section = 'maintenance' then
    if v_lvl_maintenance < 2 then return 'section_not_allowed'; end if;
    if v_assigned then
      select array_agg(x) into v_changed from public.changed_elements(p_old -> 'maintenance', p_new -> 'maintenance') x;
      if not public.within_clearance(v_changed, v_clearance) then return 'outside_clearance'; end if;
    end if;
    return null;
  elsif p_section = 'team' then
    if public.authority_rank(v_me.authority) < 2 then return 'section_not_allowed'; end if;
    return public.member_access_problem(p_company, v_me, p_old -> 'team', p_new -> 'team');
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

revoke execute on function public.gender_of(jsonb) from public, anon, authenticated;
revoke execute on function public.without_gender(jsonb) from public, anon, authenticated;
revoke execute on function public.gender_problem(jsonb, jsonb) from public, anon, authenticated;

insert into public.fie_migrations (name) values ('0013_hostel_gender_access');

commit;

-- =============================================================================
-- FIE — migration 0008: access set for one person, on top of their job role.
--
-- Run once per Supabase project, after 0007, in the SQL editor with the role
-- selector on "postgres". All or nothing.
--
-- What it does
--   1. A team member's record (team section) may carry
--        accessOverride = { area: "none" | "view" | "manage" }
--      for the areas where that person differs from their job role.
--   2. member_level() is what one person may do: their override, else their
--      job role's level in this company (0007), else FIE's default. Saving
--      each section and reading finance now use it for the caller.
--   3. Who may change someone's access (checked on every save of the team):
--        CEO         anyone but themselves and people with the Owner role
--        Leadership  people below Leadership (not themselves), and never above
--                    what they can do themselves
--        others      nobody (an Assistant may still edit the team, but not
--                    anyone's access)
--      The person is identified by their account (userId), checked against
--      the company's real members, not by anything else in the record.
--
-- Existing data: nothing changes. Nobody has an accessOverride yet, so
-- everyone keeps exactly the access their job role gives them.
-- =============================================================================

begin;

-- The override stored on a person's team record (null if none).
create or replace function public.member_override(p_company uuid, p_user uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select t.value -> 'accessOverride'
  from workspace_sections ws, jsonb_array_elements(coalesce(ws.data -> 'team', '[]'::jsonb)) t
  where ws.company_id = p_company and ws.section = 'team' and t.value ->> 'userId' = p_user::text
    and jsonb_typeof(t.value -> 'accessOverride') = 'object'
  limit 1;
$$;

-- What one person may do in an area: override > company's role level > default.
create or replace function public.member_level(p_company uuid, p_user uuid, p_role text, p_module text)
returns integer language sql stable security definer set search_path = public as $$
  select case
    when p_role = 'owner' then public.role_level(p_role, p_module)
    else coalesce(
      case (public.member_override(p_company, p_user) ->> p_module) when 'none' then 0 when 'view' then 1 when 'manage' then 2 end,
      public.role_level_in(p_company, p_role, p_module))
  end;
$$;

-- Why may the caller NOT change people's access from p_old_team to p_new_team.
create or replace function public.member_access_problem(p_company uuid, p_me company_members, p_old_team jsonb, p_new_team jsonb)
returns text language plpgsql stable security definer set search_path = public as $$
declare
  v_modules text[] := array['overview', 'properties', 'tenants', 'leases', 'maintenance', 'finance', 'reports'];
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

-- May the caller read this section? Finance only for people who see money.
create or replace function public.can_read_section(p_company uuid, p_section text)
returns boolean language plpgsql stable security definer set search_path = public as $$
declare v_me company_members%rowtype := public.my_member(p_company);
begin
  if v_me.user_id is null then return false; end if;
  if p_section = 'finance' then
    return greatest(public.member_level(p_company, v_me.user_id, v_me.role, 'finance'),
                    public.member_level(p_company, v_me.user_id, v_me.role, 'leases')) >= 1;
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
  v_lvl_properties integer;
  v_lvl_tenants integer;
  v_lvl_leases integer;
  v_lvl_maintenance integer;
  v_lvl_finance integer;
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

  if p_section = 'settings' then
    if public.authority_rank(v_me.authority) < 3 then return 'section_not_allowed'; end if;
    if jsonb_array_length(coalesce(p_new -> 'organisations', '[]'::jsonb)) <> 1
       or coalesce(p_new #>> '{organisations,0,id}', '') <> p_company::text then
      return 'invalid_workspace';
    end if;
    return public.role_permissions_problem(v_me, p_old -> 'rolePermissions', p_new -> 'rolePermissions');
  elsif p_section = 'structure' then
    if v_lvl_properties >= 2 then return null; end if;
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

-- Internal helpers: not callable from a browser.
revoke execute on function public.member_override(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.member_level(uuid, uuid, text, text) from public, anon, authenticated;
revoke execute on function public.member_access_problem(uuid, public.company_members, jsonb, jsonb) from public, anon, authenticated;

insert into public.fie_migrations (name) values ('0008_member_access');

commit;

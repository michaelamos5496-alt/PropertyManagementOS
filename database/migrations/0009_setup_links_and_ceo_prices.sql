-- =============================================================================
-- FIE — migration 0009: (1) the platform owner can make a new setup link for
-- a PIN team member; (2) only the CEO sets or changes prices.
--
-- Run once per Supabase project, after 0008, in the SQL editor with the role
-- selector on "postgres". All or nothing.
--
-- What it does
--   1. svc_new_setup_code (from 0004) also accepts a pilot admin as the
--      person making the code (support: a forgotten PIN when no manager is
--      available), the way password reset links already do. As before, older
--      codes and the old PIN stop working, everyone signed in as that person
--      is cut off, and it is written to the company's audit log.
--   2. Prices: each room or unit's rent and how often it is charged, and each
--      variant's rent range. Checked on every save of the property structure:
--      anyone but a CEO must leave existing prices exactly as they are; a new
--      variant they add starts unpriced, and a new room takes its variant's
--      price (or 0). Lease rents are not affected.
--
-- Existing data: nothing changes.
-- =============================================================================

begin;

create or replace function public.svc_new_setup_code(p_company uuid, p_actor uuid, p_user uuid, p_code_hash text, p_expires timestamptz)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_target company_members%rowtype;
  v_problem text;
begin
  select * into v_target from company_members where company_id = p_company and user_id = p_user;
  if v_target.user_id is null then raise exception 'not_found'; end if;
  if v_target.sign_in <> 'pin' then raise exception 'not_a_pin_member'; end if;
  if not exists (select 1 from pilot_admins where user_id = p_actor) then
    v_problem := public.people_check(p_company, p_actor, v_target.authority, v_target.role, p_user);
    if v_problem is not null then raise exception '%', v_problem; end if;
  end if;
  update member_setup_codes set used_at = now() where company_id = p_company and user_id = p_user and used_at is null;
  insert into member_setup_codes (company_id, user_id, code_hash, expires_at, created_by) values (p_company, p_user, p_code_hash, p_expires, p_actor);
  update company_members set pin_set = false, failed_attempts = 0, lock_count = 0, locked_until = null, sessions_after = now()
  where company_id = p_company and user_id = p_user;
  perform public.audit_admin(p_company, p_actor, 'member.setup_code', coalesce(v_target.display_name, p_user::text));
end $$;

-- 2. Prices ------------------------------------------------------------------

-- A price as a number (blank = 0) and how often, for comparing.
create or replace function public.price_of(p_rec jsonb)
returns jsonb language sql immutable as $$
  select jsonb_build_object(
    'rent', coalesce(nullif(p_rec ->> 'rent', '')::numeric, 0),
    'rentMax', coalesce(nullif(p_rec ->> 'rentMax', '')::numeric, 0),
    'rentFrequency', coalesce(nullif(p_rec ->> 'rentFrequency', ''), 'monthly'));
$$;

-- Why may someone who isn't a CEO NOT save this structure (or null).
create or replace function public.price_problem(p_old jsonb, p_new jsonb)
returns text language plpgsql immutable as $$
declare
  v_rec jsonb;
  v_old jsonb;
  v_variant jsonb;
begin
  -- Variants: existing prices unchanged; new ones unpriced.
  for v_rec in select value from jsonb_array_elements(coalesce(p_new -> 'variants', '[]'::jsonb)) loop
    select o.value into v_old from jsonb_array_elements(coalesce(p_old -> 'variants', '[]'::jsonb)) o where o.value ->> 'id' = v_rec ->> 'id' limit 1;
    if v_old is not null then
      if public.price_of(v_rec) is distinct from public.price_of(v_old) then return 'price_ceo_only'; end if;
    elsif (public.price_of(v_rec) ->> 'rent')::numeric <> 0 or (public.price_of(v_rec) ->> 'rentMax')::numeric <> 0 then
      return 'price_ceo_only';
    end if;
  end loop;
  -- Rooms and units: existing prices unchanged; new ones take their variant's.
  for v_rec in select value from jsonb_array_elements(coalesce(p_new -> 'units', '[]'::jsonb)) loop
    select o.value into v_old from jsonb_array_elements(coalesce(p_old -> 'units', '[]'::jsonb)) o where o.value ->> 'id' = v_rec ->> 'id' limit 1;
    if v_old is not null then
      if (public.price_of(v_rec) - 'rentMax') is distinct from (public.price_of(v_old) - 'rentMax') then return 'price_ceo_only'; end if;
    else
      v_variant := null;
      if coalesce(v_rec ->> 'variantId', '') <> '' then
        select n.value into v_variant from jsonb_array_elements(coalesce(p_new -> 'variants', '[]'::jsonb)) n where n.value ->> 'id' = v_rec ->> 'variantId' limit 1;
      end if;
      if (public.price_of(v_rec) ->> 'rent')::numeric <> coalesce((public.price_of(v_variant) ->> 'rent')::numeric, 0) then
        return 'price_ceo_only';
      end if;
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

revoke execute on function public.price_of(jsonb) from public, anon, authenticated;
revoke execute on function public.price_problem(jsonb, jsonb) from public, anon, authenticated;

insert into public.fie_migrations (name) values ('0009_setup_links_and_ceo_prices');

commit;

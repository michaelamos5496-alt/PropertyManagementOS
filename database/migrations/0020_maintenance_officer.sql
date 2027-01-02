-- =============================================================================
-- FIE 0020: a new job role, "Maintenance officer"
--
-- Repairs only, at the properties they are in charge of: sees those
-- properties, rooms and maintenance requests, and logs and updates requests.
-- No tenant profiles (names only, no phone, email or ID), leases or money.
-- A company can change this in Team & access, as for any other role.
--
-- Existing data: nothing changes. Nobody has the role until it is given.
-- Needs 0019. Run it before giving anyone the role.
-- =============================================================================

begin;

-- 1. Members and invitations may have the role --------------------------------

do $$
declare c record;
begin
  for c in
    select con.conname, con.conrelid::regclass as tbl from pg_constraint con
    where con.contype = 'c' and con.conrelid in ('public.company_members'::regclass, 'public.company_invites'::regclass)
      and pg_get_constraintdef(con.oid) like '%facility_officer%'
  loop
    execute format('alter table %s drop constraint %I', c.tbl, c.conname);
  end loop;
end $$;
alter table public.company_members add constraint company_members_role_check
  check (role in ('owner', 'manager', 'accounts', 'administration', 'facilities_lead', 'facility_officer', 'maintenance_officer'));
alter table public.company_invites add constraint company_invites_role_check
  check (role in ('manager', 'accounts', 'administration', 'facilities_lead', 'facility_officer', 'maintenance_officer'));

-- 2. What the role can do ------------------------------------------------------

create or replace function public.role_level(p_role text, p_module text)
returns integer language sql immutable as $$
  select coalesce((('{
    "owner":            {"overview":1,"properties":2,"gender":2,"tenants":2,"leases":2,"maintenance":2,"finance":2,"reports":1},
    "manager":          {"overview":1,"properties":2,"gender":2,"tenants":2,"leases":2,"maintenance":2,"finance":2,"reports":1},
    "accounts":         {"overview":1,"properties":1,"gender":1,"tenants":1,"leases":1,"maintenance":1,"finance":2,"reports":1},
    "administration":   {"overview":1,"properties":1,"gender":1,"tenants":2,"leases":2,"maintenance":2,"finance":1,"reports":0},
    "facilities_lead":  {"overview":1,"properties":1,"gender":1,"tenants":1,"leases":0,"maintenance":2,"finance":0,"reports":0},
    "facility_officer": {"overview":1,"properties":1,"gender":1,"tenants":1,"leases":0,"maintenance":2,"finance":0,"reports":0},
    "maintenance_officer": {"overview":1,"properties":1,"gender":1,"tenants":0,"leases":0,"maintenance":2,"finance":0,"reports":0}
  }'::jsonb) -> p_role ->> p_module)::integer, 0);
$$;

-- 3. Companies may change it, and people may be given it ------------------------

create or replace function public.role_permissions_problem(p_me company_members, p_old jsonb, p_new jsonb)
returns text language plpgsql immutable as $$
declare
  v_roles text[] := array['manager', 'accounts', 'administration', 'facilities_lead', 'facility_officer', 'maintenance_officer'];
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
  if coalesce(p_role, '') not in ('owner', 'manager', 'accounts', 'administration', 'facilities_lead', 'facility_officer', 'maintenance_officer') then return 'invalid_role'; end if;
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

-- 4. Until they are in the team list: no properties, like a Facility officer -----

create or replace function public.my_view(p_company uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_me company_members%rowtype := public.my_member(p_company);
  v_team jsonb;
  v_rec jsonb;
  v_assigned boolean;
  v_ids jsonb := '[]'::jsonb;
  v_p integer; v_t integer; v_l integer; v_m integer; v_f integer;
  v_out jsonb;
begin
  if v_me.user_id is null then return null; end if;
  v_p := public.member_level(p_company, v_me.user_id, v_me.role, 'properties');
  v_t := public.member_level(p_company, v_me.user_id, v_me.role, 'tenants');
  v_l := public.member_level(p_company, v_me.user_id, v_me.role, 'leases');
  v_m := public.member_level(p_company, v_me.user_id, v_me.role, 'maintenance');
  v_f := public.member_level(p_company, v_me.user_id, v_me.role, 'finance');
  v_team := coalesce(public.workspace_doc(p_company, array['team']) -> 'team', '[]'::jsonb);
  select t.value into v_rec from jsonb_array_elements(v_team) t where t.value ->> 'userId' = v_me.user_id::text limit 1;
  if v_rec is null and coalesce(v_me.email, '') <> '' then
    select t.value into v_rec from jsonb_array_elements(v_team) t
    where coalesce(t.value ->> 'userId', '') = '' and lower(t.value ->> 'email') = lower(v_me.email) limit 1;
  end if;
  -- Not in the team list yet: the job role's usual clearance.
  v_assigned := v_me.role not in ('owner', 'manager')
    and coalesce(v_rec ->> 'scope', case when v_me.role in ('facility_officer', 'maintenance_officer') then 'assigned' else 'all' end) = 'assigned';
  if v_assigned and jsonb_typeof(v_rec -> 'propertyIds') = 'array' then
    select coalesce(jsonb_agg(distinct x order by x), '[]'::jsonb) into v_ids from jsonb_array_elements_text(v_rec -> 'propertyIds') x;
  end if;
  v_out := jsonb_build_object('properties', v_p, 'tenants', v_t, 'leases', v_l, 'maintenance', v_m, 'finance', v_f,
    'assigned', v_assigned, 'ids', v_ids);
  return v_out || jsonb_build_object(
    'key', md5(v_out::text),
    'restricted', v_assigned or v_p < 1 or v_t < 1 or v_m < 1 or greatest(v_l, v_f) < 1);
end $$;

insert into public.fie_migrations (name) values ('0020_maintenance_officer');

commit;

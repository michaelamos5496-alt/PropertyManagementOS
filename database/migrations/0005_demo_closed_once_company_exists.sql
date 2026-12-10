-- =============================================================================
-- FIE — migration 0005: no demo once someone belongs to a real company.
--
-- Run once per Supabase project, after 0004, in the SQL editor with the role
-- selector on "postgres". All or nothing.
--
-- What it does
--   1. demo_open(): true unless the caller belongs to a real (non-demo)
--      company. The platform owner (pilot admin) always keeps the demo, to
--      show FIE to prospects.
--   2. company_role() and my_member(), which every permission check and every
--      Row Level Security rule goes through, refuse demo companies when
--      demo_open() is false: nothing in them can be read or changed.
--   3. create_company() refuses a new demo company for the same people.
--
-- Existing data: no table or row changes. Demo companies people made before
-- are kept, but closed to them; the platform owner can still see them in
-- Pilot administration. Nothing is deleted.
-- =============================================================================

begin;

create or replace function public.demo_open()
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_pilot_admin() or not exists (
    select 1 from company_members m join companies c on c.id = m.company_id
    where m.user_id = auth.uid() and not c.is_demo
  );
$$;

create or replace function public.company_role(p_company uuid)
returns text language sql stable security definer set search_path = public as $$
  select m.role
  from company_members m join companies c on c.id = m.company_id
  where m.company_id = p_company and m.user_id = auth.uid()
    and m.status = 'active' and c.status = 'active' and public.session_ok(m.sessions_after)
    and (not c.is_demo or public.demo_open());
$$;

create or replace function public.my_member(p_company uuid)
returns public.company_members language sql stable security definer set search_path = public as $$
  select m.* from company_members m join companies c on c.id = m.company_id
  where m.company_id = p_company and m.user_id = auth.uid() and m.status = 'active' and c.status = 'active'
    and public.session_ok(m.sessions_after)
    and (not c.is_demo or public.demo_open());
$$;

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
    if not public.demo_open() then raise exception 'demo_closed'; end if;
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

revoke execute on function public.demo_open() from public, anon;

insert into public.fie_migrations (name) values ('0005_demo_closed_once_company_exists');

commit;

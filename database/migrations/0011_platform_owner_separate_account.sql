-- =============================================================================
-- FIE — migration 0011: the platform owner is a separate account.
--
-- Run once per Supabase project, after 0010, in the SQL editor with the role
-- selector on "postgres". All or nothing.
--
-- BEFORE running it: create the developer (platform owner) account with
--   npm run setup-admin
-- using an email that does NOT belong to any company. This migration refuses
-- to run if no such account exists, so nobody is ever locked out.
--
-- Why: Pilot administration is the developer's console, not part of any
-- company. A company's CEO (or anyone else in a company) must never be able
-- to open it, even if their account were added to pilot_admins by mistake.
--
-- What it does
--   1. platform_owner(user): on the pilot_admins list AND not a member of any
--      real (non-demo) company. is_pilot_admin() and svc_is_admin() now use
--      it, so every admin function, policy and server check follows the rule.
--   2. svc_new_setup_code (0009): its platform-owner shortcut uses it too.
--   3. Removes from pilot_admins anyone who belongs to a real company (their
--      company account is untouched: they stay CEO etc. of their company).
--
-- Existing company data: nothing changes.
-- =============================================================================

begin;

create or replace function public.platform_owner(p_user uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select p_user is not null
    and exists (select 1 from pilot_admins where user_id = p_user)
    and not exists (
      select 1 from company_members m join companies c on c.id = m.company_id
      where m.user_id = p_user and not c.is_demo
    );
$$;
revoke execute on function public.platform_owner(uuid) from public, anon, authenticated;

create or replace function public.is_pilot_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select public.platform_owner(auth.uid());
$$;

create or replace function public.svc_is_admin(p_user uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.platform_owner(p_user);
$$;

create or replace function public.svc_new_setup_code(p_company uuid, p_actor uuid, p_user uuid, p_code_hash text, p_expires timestamptz)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_target company_members%rowtype;
  v_problem text;
begin
  select * into v_target from company_members where company_id = p_company and user_id = p_user;
  if v_target.user_id is null then raise exception 'not_found'; end if;
  if v_target.sign_in <> 'pin' then raise exception 'not_a_pin_member'; end if;
  if not public.platform_owner(p_actor) then
    v_problem := public.people_check(p_company, p_actor, v_target.authority, v_target.role, p_user);
    if v_problem is not null then raise exception '%', v_problem; end if;
  end if;
  update member_setup_codes set used_at = now() where company_id = p_company and user_id = p_user and used_at is null;
  insert into member_setup_codes (company_id, user_id, code_hash, expires_at, created_by) values (p_company, p_user, p_code_hash, p_expires, p_actor);
  update company_members set pin_set = false, failed_attempts = 0, lock_count = 0, locked_until = null, sessions_after = now()
  where company_id = p_company and user_id = p_user;
  perform public.audit_admin(p_company, p_actor, 'member.setup_code', coalesce(v_target.display_name, p_user::text));
end $$;

-- A developer account must exist before company accounts lose admin.
do $$
begin
  if not exists (select 1 from pilot_admins p where public.platform_owner(p.user_id)) then
    raise exception 'Create the developer account first (npm run setup-admin, with an email that is not in any company), then run this again.';
  end if;
end $$;

delete from pilot_admins p
where exists (
  select 1 from company_members m join companies c on c.id = m.company_id
  where m.user_id = p.user_id and not c.is_demo
);

insert into public.fie_migrations (name) values ('0011_platform_owner_separate_account');

commit;

-- =============================================================================
-- FIE — migration 0004: remove team members; cut off old sign-ins at once.
--
-- Run once per Supabase project, after 0003, in the SQL editor with the role
-- selector on "postgres". All or nothing.
--
-- What it does
--   1. company_members.sessions_after: sign-ins made before this moment no
--      longer count in this company. Set when a manager makes a new setup link
--      (e.g. someone else used the first one), so whoever is signed in as that
--      person is shut out straight away, not when their sign-in expires.
--   2. company_role() and my_member(), which every permission check and every
--      Row Level Security rule goes through, also check that.
--   3. svc_remove_member: a CEO or Administrator removes someone from the
--      company (an Administrator only Assistants and Team members). Called by
--      api/access.js, which also deletes a PIN member's hidden account.
--
-- Existing data: one new empty column; no rows change. Nothing is deleted
-- except by a deliberate removal, which is written to the audit log. Records
-- the person created (payments, repairs, audit entries) keep their name.
-- =============================================================================

begin;

alter table public.company_members add column sessions_after timestamptz;

-- Was the caller's sign-in made after p_after? (JWT "iat", seconds.)
create or replace function public.session_ok(p_after timestamptz)
returns boolean language sql stable as $$
  select p_after is null or coalesce((auth.jwt() ->> 'iat')::bigint, 0) >= floor(extract(epoch from p_after))::bigint;
$$;

create or replace function public.company_role(p_company uuid)
returns text language sql stable security definer set search_path = public as $$
  select m.role
  from company_members m join companies c on c.id = m.company_id
  where m.company_id = p_company and m.user_id = auth.uid()
    and m.status = 'active' and c.status = 'active' and public.session_ok(m.sessions_after);
$$;

create or replace function public.my_member(p_company uuid)
returns public.company_members language sql stable security definer set search_path = public as $$
  select m.* from company_members m join companies c on c.id = m.company_id
  where m.company_id = p_company and m.user_id = auth.uid() and m.status = 'active' and c.status = 'active'
    and public.session_ok(m.sessions_after);
$$;

-- A new setup code (first sign-in, or a forgotten PIN). Older codes stop
-- working, and so does anyone already signed in as this person.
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
  update company_members set pin_set = false, failed_attempts = 0, lock_count = 0, locked_until = null, sessions_after = now()
  where company_id = p_company and user_id = p_user;
  perform public.audit_admin(p_company, p_actor, 'member.setup_code', coalesce(v_target.display_name, p_user::text));
end $$;

-- Remove someone from a company. CEOs remove anyone but themselves (a company
-- always keeps an active CEO); Administrators remove Assistants and Team
-- members. Returns how they signed in, so the server can delete a PIN
-- member's hidden account (it exists only for this company).
create or replace function public.svc_remove_member(p_company uuid, p_actor uuid, p_user uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_me company_members%rowtype;
  v_target company_members%rowtype;
  v_problem text;
begin
  select m.* into v_me from company_members m join companies c on c.id = m.company_id
  where m.company_id = p_company and m.user_id = p_actor and m.status = 'active' and c.status = 'active';
  if v_me.user_id is null or public.authority_rank(v_me.authority) < 3 then raise exception 'no_access'; end if;
  if p_actor = p_user then raise exception 'cannot_remove_self'; end if;
  select * into v_target from company_members where company_id = p_company and user_id = p_user for update;
  if v_target.user_id is null then raise exception 'not_found'; end if;
  v_problem := public.people_check(p_company, p_actor, v_target.authority, v_target.role, p_user);
  if v_problem is not null then raise exception '%', v_problem; end if;
  if v_target.authority = 'ceo' and (select count(*) from company_members where company_id = p_company and authority = 'ceo' and status = 'active' and user_id <> p_user) = 0 then
    raise exception 'last_owner';
  end if;
  delete from company_members where company_id = p_company and user_id = p_user;
  perform public.audit_admin(p_company, p_actor, 'member.removed', coalesce(v_target.display_name, v_target.email, p_user::text),
    jsonb_build_object('role', v_target.role, 'authority', v_target.authority, 'signIn', v_target.sign_in));
  return jsonb_build_object('signIn', v_target.sign_in, 'name', v_target.display_name,
    'otherCompanies', (select count(*) from company_members where user_id = p_user));
end $$;

-- New functions: server only (Supabase would otherwise let any signed-in
-- user call them).
revoke execute on function public.session_ok(timestamptz) from public, anon, authenticated;
revoke execute on function public.svc_remove_member(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.svc_remove_member(uuid, uuid, uuid) to service_role;

insert into public.fie_migrations (name) values ('0004_member_removal_and_session_cutoff');

commit;

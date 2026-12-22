-- =============================================================================
-- FIE — migration 0016: a staff email belongs to one company at a time.
--
-- Run once per Supabase project, after 0015, in the SQL editor with the role
-- selector on "postgres". All or nothing. Take a backup first.
--
-- What it does
--   1. invite_member: adding someone by email is refused
--      ('email_in_other_company') while that email is a member of another
--      (real) company. Once the other company removes them, they can be
--      added. The shared demo company doesn't count. Staff who sign in with
--      a PIN have no email and aren't affected.
--   2. my_context: when someone signs in with invitations waiting, they join
--      at most one real company, and only if they aren't already in one.
--      Invitations they can't take yet are kept (not thrown away), so they
--      join automatically once the other company has removed them.
--
-- Existing data: nothing changes. No table or column is added, altered or
-- removed; anyone already in two companies stays in both (this only stops
-- new cases).
-- =============================================================================

begin;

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
  -- One company per email: not while they are in another (real) company.
  if not (select is_demo from companies where id = p_company) and exists (
    select 1 from company_members m join companies c on c.id = m.company_id
    where m.email = v_email and m.company_id <> p_company and not c.is_demo
  ) then
    raise exception 'email_in_other_company';
  end if;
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

create or replace function public.my_context()
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_email text := public.my_email();
  v_admin boolean := public.is_pilot_admin();
  v_invite company_invites%rowtype;
begin
  if v_uid is null then raise exception 'not_signed_in'; end if;
  perform public.expire_trials();

  -- Accept invitations to companies that are still active: demo companies
  -- always; a real company only if they aren't in one yet, and only one.
  insert into company_members (company_id, user_id, email, display_name, role, authority)
  select i.company_id, v_uid, v_email, null, i.role, i.authority
  from company_invites i join companies c on c.id = i.company_id and c.status = 'active' and c.is_demo
  where i.email = v_email
  on conflict (company_id, user_id) do nothing;
  if not exists (select 1 from company_members m join companies c on c.id = m.company_id where m.user_id = v_uid and not c.is_demo) then
    select i.* into v_invite from company_invites i join companies c on c.id = i.company_id and c.status = 'active' and not c.is_demo
    where i.email = v_email order by i.invited_at limit 1;
    if v_invite.company_id is not null then
      insert into company_members (company_id, user_id, email, display_name, role, authority)
      values (v_invite.company_id, v_uid, v_email, null, v_invite.role, v_invite.authority)
      on conflict (company_id, user_id) do nothing;
    end if;
  end if;
  -- Invitations now taken up are cleared; the rest wait.
  delete from company_invites i where i.email = v_email
    and exists (select 1 from company_members m where m.company_id = i.company_id and m.user_id = v_uid);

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
        'status', c.status, 'role', m.role, 'authority', m.authority, 'memberStatus', m.status,
        'trialUntil', c.trial_until, 'disabledReason', c.disabled_reason
      ) order by c.is_demo, c.created_at)
      from company_members m join companies c on c.id = m.company_id
      where m.user_id = v_uid
    ), '[]'::jsonb)
  );
end $$;

insert into public.fie_migrations (name) values ('0016_one_company_per_email');

commit;

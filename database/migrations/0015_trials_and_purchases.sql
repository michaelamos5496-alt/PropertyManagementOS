-- =============================================================================
-- FIE — migration 0015: 15-day trials ("Request a demo") and purchases
-- ("Request access"); one email, one company.
--
-- Run once per Supabase project, after 0014, in the SQL editor with the role
-- selector on "postgres". All or nothing. Take a backup first.
--
-- What it does
--   1. registration_requests gets two columns:
--        kind             'demo' (a 15-day trial) or 'access' (a purchase).
--                         Existing requests become 'access'.
--        upgrade_company  for a purchase from the CEO of a trial company:
--                         the trial it upgrades.
--   2. companies gets two columns:
--        trial_until      when a trial company's 15 days end (null = full use).
--        disabled_reason  why a company is disabled ('trial_ended', or null).
--      Existing companies: both null, so nothing about them changes.
--   3. Approving a demo request creates a company whose trial ends 15 days
--      later. Approving a purchase that upgrades a trial turns that company
--      into full use (and re-opens it if its trial had ended) instead of
--      creating a second company. An email that already belongs to a
--      company can't get another one (approval refuses: email_has_company).
--   4. expire_trials(): trial companies past their end date are disabled
--      (status 'disabled', reason 'trial_ended'). Nothing is deleted. It runs
--      whenever anyone opens FIE (my_context) and at staff sign-in.
--   5. Console: admin_trials() lists trial dates; admin_set_trial(company,
--      days) adds days, or with no days turns the company to full use.
--      Both recorded in the activity log.
--   6. svc_company_closed(name): lets the sign-in screen say "this trial has
--      ended" instead of "company not found".
--
-- Risks to existing data: none expected. Columns are added with defaults;
-- no row is changed except by the new rules above (only companies with a
-- trial_until, and there are none yet). svc_register is dropped and
-- re-created with one extra optional argument (same name, same behaviour
-- otherwise).
-- =============================================================================

begin;

-- 1–2. Columns ---------------------------------------------------------------------
alter table public.registration_requests
  add column if not exists kind text not null default 'access' check (kind in ('access', 'demo')),
  add column if not exists upgrade_company uuid references public.companies(id) on delete set null;
alter table public.companies
  add column if not exists trial_until timestamptz,
  add column if not exists disabled_reason text check (disabled_reason is null or char_length(disabled_reason) <= 40);

-- The (real) company an email already belongs to, if any.
create or replace function public.email_company(p_email text)
returns uuid language sql stable security definer set search_path = public as $$
  select m.company_id from company_members m join companies c on c.id = m.company_id
  where m.email = lower(btrim(coalesce(p_email, ''))) and not c.is_demo
  order by m.joined_at limit 1;
$$;

-- 4. Trials past their end are disabled (kept, never deleted).
create or replace function public.expire_trials()
returns integer language plpgsql security definer set search_path = public as $$
declare v_c record; v_n integer := 0;
begin
  for v_c in
    update companies set status = 'disabled', disabled_reason = 'trial_ended'
    where trial_until is not null and trial_until < now() and status = 'active'
    returning id, name
  loop
    perform public.audit_admin(v_c.id, null, 'trial.ended', v_c.name);
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

-- 3. Requests: a kind, and for a purchase from a trial's CEO, the trial it upgrades.
drop function if exists public.svc_register(text, text, text, text, text, text, text, text);
create function public.svc_register(p_company_name text, p_city text, p_currency text, p_ceo_name text, p_email text, p_phone text, p_estimate text, p_message text, p_kind text default 'access')
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
  v_email text := lower(btrim(p_email));
  v_kind text := case when p_kind = 'demo' then 'demo' else 'access' end;
  v_upgrade uuid;
begin
  -- The same answer whether or not a request already exists (no probing).
  select id into v_id from registration_requests where email = v_email and status = 'pending';
  if v_id is not null then return jsonb_build_object('id', v_id, 'duplicate', true); end if;
  if v_kind = 'access' then
    select c.id into v_upgrade from company_members m join companies c on c.id = m.company_id
    where m.email = v_email and m.authority = 'ceo' and c.trial_until is not null and not c.is_demo
    order by c.created_at desc limit 1;
  end if;
  insert into registration_requests (company_name, city, currency, ceo_name, email, phone, properties_estimate, message, kind, upgrade_company)
  values (btrim(p_company_name), nullif(btrim(coalesce(p_city, '')), ''), coalesce(nullif(p_currency, ''), 'GHS'), btrim(p_ceo_name), v_email,
          nullif(btrim(coalesce(p_phone, '')), ''), nullif(btrim(coalesce(p_estimate, '')), ''), nullif(btrim(coalesce(p_message, '')), ''), v_kind, v_upgrade)
  returning id into v_id;
  perform public.audit_admin(null, null, 'registration.requested', btrim(p_company_name), jsonb_build_object('request', v_id, 'kind', v_kind));
  return jsonb_build_object('id', v_id, 'duplicate', false);
end $$;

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

  -- A purchase from a trial's CEO: that company goes to full use.
  if v_r.kind = 'access' and v_r.upgrade_company is not null and exists (select 1 from companies where id = v_r.upgrade_company) then
    update companies set trial_until = null, status = 'active', disabled_reason = null where id = v_r.upgrade_company;
    update registration_requests set status = 'approved', company_id = v_r.upgrade_company, reviewed_at = now(), reviewed_by = p_actor where id = p_request;
    perform public.audit_admin(v_r.upgrade_company, p_actor, 'trial.upgraded', (select name from companies where id = v_r.upgrade_company), jsonb_build_object('request', p_request));
    return v_r.upgrade_company;
  end if;

  -- One email, one company.
  if public.email_company(v_r.email) is not null then raise exception 'email_has_company'; end if;
  -- The pilot admin may correct the company's name (e.g. it clashes).
  if char_length(btrim(coalesce(p_company_name, ''))) >= 2 then
    v_r.company_name := left(btrim(p_company_name), 120);
    update registration_requests set company_name = v_r.company_name where id = p_request;
  end if;
  if exists (select 1 from companies c where c.name_key = btrim(regexp_replace(lower(v_r.company_name), '[^a-z0-9]+', ' ', 'g')) and not c.is_demo) then
    raise exception 'company_name_taken';
  end if;
  insert into companies (name, city, currency, is_demo, created_by, trial_until)
  values (v_r.company_name, v_r.city, v_r.currency, false, p_ceo, case when v_r.kind = 'demo' then now() + interval '15 days' end) returning id into v_id;
  insert into company_members (company_id, user_id, email, display_name, role, authority, added_by)
  values (v_id, p_ceo, v_r.email, v_r.ceo_name, 'owner', 'ceo', p_actor);
  insert into workspaces (company_id, data, version, updated_by) values (v_id, '{}'::jsonb, 0, p_ceo);
  perform public.init_sections(v_id);
  insert into pilot_access (email, note, status, added_by) values (v_r.email, left('CEO of ' || v_r.company_name, 200), 'active', p_actor)
  on conflict (email) do update set status = 'active';
  update registration_requests set status = 'approved', company_id = v_id, reviewed_at = now(), reviewed_by = p_actor where id = p_request;
  perform public.audit_admin(v_id, p_actor, 'registration.approved', v_r.company_name, jsonb_build_object('request', p_request, 'ceo', v_r.ceo_name, 'kind', v_r.kind));
  return v_id;
end $$;

-- my_context: trials are checked on every start, and each company carries its trial date.
create or replace function public.my_context()
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_email text := public.my_email();
  v_admin boolean := public.is_pilot_admin();
begin
  if v_uid is null then raise exception 'not_signed_in'; end if;
  perform public.expire_trials();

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
        'status', c.status, 'role', m.role, 'authority', m.authority, 'memberStatus', m.status,
        'trialUntil', c.trial_until, 'disabledReason', c.disabled_reason
      ) order by c.is_demo, c.created_at)
      from company_members m join companies c on c.id = m.company_id
      where m.user_id = v_uid
    ), '[]'::jsonb)
  );
end $$;

-- 6. Sign-in: why a company can't be opened ('trial_ended'), if it exists and is closed.
create or replace function public.svc_company_closed(p_name text)
returns text language plpgsql security definer set search_path = public as $$
declare v_key text := btrim(regexp_replace(lower(coalesce(p_name, '')), '[^a-z0-9]+', ' ', 'g'));
begin
  perform public.expire_trials();
  return (select coalesce(c.disabled_reason, 'disabled') from companies c where c.name_key = v_key and not c.is_demo and c.status <> 'active' limit 1);
end $$;

create or replace function public.svc_expire_trials()
returns integer language sql security definer set search_path = public as $$ select public.expire_trials(); $$;

-- 5. Console ------------------------------------------------------------------------
create or replace function public.admin_trials()
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not public.is_pilot_admin() then raise exception 'no_access'; end if;
  perform public.expire_trials();
  return coalesce((select jsonb_object_agg(c.id, jsonb_build_object('trialUntil', c.trial_until, 'disabledReason', c.disabled_reason))
                   from companies c where c.trial_until is not null or c.disabled_reason is not null), '{}'::jsonb);
end $$;

create or replace function public.admin_set_trial(p_company uuid, p_days integer default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_c companies%rowtype;
begin
  if not public.is_pilot_admin() then raise exception 'no_access'; end if;
  select * into v_c from companies where id = p_company for update;
  if v_c.id is null then raise exception 'not_found'; end if;
  if p_days is null then
    update companies set trial_until = null, disabled_reason = null,
      status = case when v_c.disabled_reason = 'trial_ended' then 'active' else status end
    where id = p_company;
    perform public.audit_admin(p_company, auth.uid(), 'trial.upgraded', v_c.name, '{}'::jsonb);
  else
    if p_days < 1 or p_days > 365 then raise exception 'invalid_days'; end if;
    update companies set trial_until = greatest(now(), coalesce(trial_until, now())) + make_interval(days => p_days), disabled_reason = null,
      status = case when v_c.disabled_reason = 'trial_ended' then 'active' else status end
    where id = p_company;
    perform public.audit_admin(p_company, auth.uid(), 'trial.extended', v_c.name, jsonb_build_object('days', p_days));
  end if;
  return (select jsonb_build_object('trialUntil', trial_until, 'status', status) from companies where id = p_company);
end $$;

-- Grants ------------------------------------------------------------------------------
revoke execute on function public.email_company(text), public.expire_trials(),
  public.svc_register(text, text, text, text, text, text, text, text, text), public.svc_company_closed(text), public.svc_expire_trials(),
  public.admin_trials(), public.admin_set_trial(uuid, integer) from public, anon, authenticated;
grant execute on function public.admin_trials(), public.admin_set_trial(uuid, integer) to authenticated;
grant execute on function public.svc_register(text, text, text, text, text, text, text, text, text), public.svc_company_closed(text), public.svc_expire_trials() to service_role;

insert into public.fie_migrations (name) values ('0015_trials_and_purchases');

commit;

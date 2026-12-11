-- =============================================================================
-- FIE — migration 0012: the Administration console (FIE Console at /admin).
--
-- Run once per Supabase project, after 0011, in the SQL editor with the role
-- selector on "postgres". All or nothing.
--
-- New read-only views for the developer (platform owner only; everyone else
-- gets 'no_access'):
--   admin_activity(company?, action?, limit)  every recorded sensitive action
--   admin_people()                            everyone in every company
--   admin_company_detail(company)             pending invitations of a company
--   admin_developers()                        who has console access
--
-- New actions (platform owner only, each written to the activity log):
--   admin_rename_company(company, name)       name must stay unique
--   admin_export_company(company, reason)     the company's data as a file;
--                                             the reason is required and the
--                                             company's own history shows it
--   admin_remove_developer(user)              never yourself, never the last one
--   svc_add_developer(actor, user)            server only (api/access.js
--                                             creates the account first)
--
-- Now also recorded: disabling / enabling a company, taking a manual backup.
--
-- Existing data: nothing changes. No tables are added or altered.
-- =============================================================================

begin;

-- 1. Activity log ----------------------------------------------------------------
create or replace function public.admin_activity(p_company uuid default null, p_action text default null, p_limit integer default 300)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_pilot_admin() then raise exception 'no_access'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', a.id, 'at', a.at, 'action', a.action, 'target', a.target, 'detail', a.detail,
      'companyId', a.company_id, 'companyName', c.name,
      'actor', coalesce(m.display_name, case when pa.user_id is not null then 'FIE developer' end, case when u.email like '%@members.fie.invalid' then null else u.email end, 'FIE'),
      'actorEmail', case when u.email like '%@members.fie.invalid' then null else u.email end
    ) order by a.at desc)
    from (
      select * from admin_audit
      where (p_company is null or company_id = p_company)
        and (coalesce(p_action, '') = '' or action like p_action || '%')
      order by at desc limit least(greatest(coalesce(p_limit, 300), 1), 1000)
    ) a
    left join companies c on c.id = a.company_id
    left join company_members m on m.company_id = a.company_id and m.user_id = a.actor
    left join pilot_admins pa on pa.user_id = a.actor
    left join auth.users u on u.id = a.actor
  ), '[]'::jsonb);
end $$;

-- 2. People ---------------------------------------------------------------------
create or replace function public.admin_people()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_pilot_admin() then raise exception 'no_access'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'userId', m.user_id, 'companyId', m.company_id, 'companyName', c.name, 'companyStatus', c.status, 'isDemo', c.is_demo,
      'name', m.display_name, 'email', m.email, 'role', m.role, 'authority', m.authority, 'signIn', m.sign_in,
      'status', m.status, 'joinedAt', m.joined_at, 'locked', coalesce(m.locked_until > now(), false),
      'lastSignIn', (select max(e.at) from app_events e where e.user_id = m.user_id and e.company_id = m.company_id and e.kind = 'sign_in')
    ) order by c.is_demo, c.name, m.display_name)
    from company_members m join companies c on c.id = m.company_id
  ), '[]'::jsonb);
end $$;

-- 3. A company's pending invitations ---------------------------------------------
create or replace function public.admin_company_detail(p_company uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_pilot_admin() then raise exception 'no_access'; end if;
  if not exists (select 1 from companies where id = p_company) then raise exception 'not_found'; end if;
  return jsonb_build_object(
    'invites', coalesce((select jsonb_agg(jsonb_build_object('email', i.email, 'role', i.role, 'authority', i.authority, 'invitedAt', i.invited_at) order by i.invited_at desc)
                         from company_invites i where i.company_id = p_company), '[]'::jsonb));
end $$;

-- 4. Rename a company --------------------------------------------------------------
create or replace function public.admin_rename_company(p_company uuid, p_name text)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_c companies%rowtype;
  v_name text := btrim(coalesce(p_name, ''));
begin
  if not public.is_pilot_admin() then raise exception 'no_access'; end if;
  if char_length(v_name) < 2 or char_length(v_name) > 120 then raise exception 'invalid_name'; end if;
  select * into v_c from companies where id = p_company;
  if v_c.id is null then raise exception 'not_found'; end if;
  if not v_c.is_demo and exists (
    select 1 from companies c where c.id <> p_company and not c.is_demo
      and c.name_key = btrim(regexp_replace(lower(v_name), '[^a-z0-9]+', ' ', 'g'))
  ) then raise exception 'company_name_taken'; end if;
  if v_c.name = v_name then return; end if;
  update companies set name = v_name where id = p_company;
  perform public.audit_admin(p_company, auth.uid(), 'company.renamed', v_name, jsonb_build_object('from', v_c.name, 'to', v_name));
end $$;

-- 5. Export a company's data (reason required, recorded) -----------------------------
create or replace function public.admin_export_company(p_company uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_c companies%rowtype;
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  if not public.is_pilot_admin() then raise exception 'no_access'; end if;
  if char_length(v_reason) < 10 or char_length(v_reason) > 500 then raise exception 'reason_required'; end if;
  select * into v_c from companies where id = p_company;
  if v_c.id is null then raise exception 'not_found'; end if;
  perform public.audit_admin(p_company, auth.uid(), 'company.exported_by_support', v_c.name, jsonb_build_object('reason', v_reason));
  return jsonb_build_object(
    'format', 'fie-company-export', 'formatVersion', 1, 'exportedAt', now(),
    'company', jsonb_build_object('id', v_c.id, 'name', v_c.name, 'city', v_c.city, 'currency', v_c.currency, 'isDemo', v_c.is_demo, 'status', v_c.status, 'createdAt', v_c.created_at),
    'version', (select version from workspaces where company_id = p_company),
    'data', public.workspace_doc(p_company));
end $$;

-- 6. Developers (platform owners) -----------------------------------------------------
create or replace function public.admin_developers()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_pilot_admin() then raise exception 'no_access'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'userId', p.user_id, 'email', u.email, 'addedAt', p.added_at, 'lastSignInAt', u.last_sign_in_at,
      'isMe', p.user_id = auth.uid(), 'active', public.platform_owner(p.user_id)
    ) order by p.added_at)
    from pilot_admins p join auth.users u on u.id = p.user_id
  ), '[]'::jsonb);
end $$;

create or replace function public.admin_remove_developer(p_user uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_email text;
begin
  if not public.is_pilot_admin() then raise exception 'no_access'; end if;
  if p_user = auth.uid() then raise exception 'cannot_remove_self'; end if;
  if not exists (select 1 from pilot_admins where user_id = p_user) then raise exception 'not_found'; end if;
  if not exists (select 1 from pilot_admins p where p.user_id <> p_user and public.platform_owner(p.user_id)) then raise exception 'last_developer'; end if;
  select email into v_email from auth.users where id = p_user;
  delete from pilot_admins where user_id = p_user;
  perform public.audit_admin(null, auth.uid(), 'developer.removed', coalesce(v_email, p_user::text));
end $$;

create or replace function public.svc_add_developer(p_actor uuid, p_user uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_email text;
begin
  if not public.platform_owner(p_actor) then raise exception 'no_access'; end if;
  if exists (select 1 from company_members m join companies c on c.id = m.company_id where m.user_id = p_user and not c.is_demo) then
    raise exception 'in_a_company';
  end if;
  select email into v_email from auth.users where id = p_user;
  if v_email is null then raise exception 'not_found'; end if;
  insert into pilot_admins (user_id) values (p_user) on conflict (user_id) do nothing;
  perform public.audit_admin(null, p_actor, 'developer.added', v_email);
end $$;

-- 7. Now recorded: company status changes and manual backups ----------------------------
create or replace function public.admin_set_company_status(p_company uuid, p_status text)
returns void language plpgsql security definer set search_path = public as $$
declare v_c companies%rowtype;
begin
  if not public.is_pilot_admin() then raise exception 'no_access'; end if;
  if coalesce(p_status, '') not in ('active', 'disabled') then raise exception 'invalid_status'; end if;
  select * into v_c from companies where id = p_company;
  if v_c.id is null then raise exception 'not_found'; end if;
  update companies set status = p_status where id = p_company;
  if v_c.status is distinct from p_status then
    perform public.audit_admin(p_company, auth.uid(), case when p_status = 'disabled' then 'company.disabled' else 'company.enabled' end, v_c.name);
  end if;
end $$;

create or replace function public.admin_backup_now(p_company uuid)
returns bigint language plpgsql security definer set search_path = public as $$
declare v_id bigint;
begin
  if not public.is_pilot_admin() then raise exception 'no_access'; end if;
  insert into workspace_backups (company_id, version, data, reason)
  select w.company_id, w.version, public.workspace_doc(w.company_id), 'manual' from workspaces w where w.company_id = p_company
  returning id into v_id;
  if v_id is not null then perform public.audit_admin(p_company, auth.uid(), 'backup.taken', 'manual', jsonb_build_object('backup', v_id)); end if;
  return v_id;
end $$;

-- Grants --------------------------------------------------------------------------------
revoke execute on function public.admin_activity(uuid, text, integer), public.admin_people(), public.admin_company_detail(uuid),
  public.admin_rename_company(uuid, text), public.admin_export_company(uuid, text), public.admin_developers(),
  public.admin_remove_developer(uuid), public.svc_add_developer(uuid, uuid) from public, anon;
grant execute on function public.admin_activity(uuid, text, integer), public.admin_people(), public.admin_company_detail(uuid),
  public.admin_rename_company(uuid, text), public.admin_export_company(uuid, text), public.admin_developers(),
  public.admin_remove_developer(uuid) to authenticated;
revoke execute on function public.svc_add_developer(uuid, uuid) from authenticated;
grant execute on function public.svc_add_developer(uuid, uuid) to service_role;

insert into public.fie_migrations (name) values ('0012_administration_console');

commit;

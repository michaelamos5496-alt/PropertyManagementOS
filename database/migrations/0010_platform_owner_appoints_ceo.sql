-- =============================================================================
-- FIE — migration 0010: the platform owner can appoint a new CEO.
--
-- Run once per Supabase project, after 0009, in the SQL editor with the role
-- selector on "postgres". All or nothing.
--
-- Why: if a company's only CEO dies or can no longer act, nobody in the
-- company may appoint a new one (only a CEO can make a CEO). The platform
-- owner (a pilot admin) can now do it, after seeing proof (for example a
-- death certificate or a board letter). The reason is required and is
-- written, with who did it, to the company's audit log.
--
-- What it does
--   1. admin_make_ceo(company, person, reason): pilot admins only. The person
--      must be an active member of that company and not already a CEO. They
--      become CEO (job role Owner). Nothing else about them changes, and the
--      old CEO is not touched: suspend them separately if needed.
--   2. admin_set_member_status (Suspend / Reactivate in Pilot administration)
--      now also writes to the company's audit log.
--
-- Existing data: nothing changes.
-- =============================================================================

begin;

create or replace function public.admin_make_ceo(p_company uuid, p_user uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_target company_members%rowtype;
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  if not public.is_pilot_admin() then raise exception 'no_access'; end if;
  if char_length(v_reason) < 10 or char_length(v_reason) > 500 then raise exception 'reason_required'; end if;
  select * into v_target from company_members where company_id = p_company and user_id = p_user;
  if v_target.user_id is null then raise exception 'not_found'; end if;
  if v_target.status <> 'active' then raise exception 'not_active'; end if;
  if v_target.authority = 'ceo' then raise exception 'already_ceo'; end if;
  update company_members set authority = 'ceo', role = 'owner'
  where company_id = p_company and user_id = p_user;
  perform public.audit_admin(p_company, auth.uid(), 'member.made_ceo_by_support',
    coalesce(v_target.display_name, v_target.email, p_user::text),
    jsonb_build_object('reason', v_reason, 'previousAuthority', v_target.authority, 'previousRole', v_target.role));
end $$;

create or replace function public.admin_set_member_status(p_company uuid, p_user uuid, p_status text)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_target company_members%rowtype;
begin
  if not public.is_pilot_admin() then raise exception 'no_access'; end if;
  if coalesce(p_status, '') not in ('active', 'suspended') then raise exception 'invalid_status'; end if;
  select * into v_target from company_members where company_id = p_company and user_id = p_user;
  if v_target.user_id is null then raise exception 'not_found'; end if;
  update company_members set status = p_status where company_id = p_company and user_id = p_user;
  if v_target.status is distinct from p_status then
    perform public.audit_admin(p_company, auth.uid(),
      case when p_status = 'suspended' then 'member.suspended_by_support' else 'member.reactivated_by_support' end,
      coalesce(v_target.display_name, v_target.email, p_user::text));
  end if;
end $$;

revoke execute on function public.admin_make_ceo(uuid, uuid, text) from public, anon;
grant execute on function public.admin_make_ceo(uuid, uuid, text) to authenticated;

insert into public.fie_migrations (name) values ('0010_platform_owner_appoints_ceo');

commit;

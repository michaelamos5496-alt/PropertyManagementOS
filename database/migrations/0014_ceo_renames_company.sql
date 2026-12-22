-- =============================================================================
-- FIE — migration 0014: a company's CEO can change its name.
--
-- Run once per Supabase project, after 0013, in the SQL editor with the role
-- selector on "postgres". All or nothing. Take a backup first.
--
-- What it does
--   1. One new function, rename_my_company(company, name). Only an active CEO
--      of that (active) company can call it. The name follows the same rules
--      as everywhere else: 2 to 120 characters, and no other real company
--      may already use it (ignoring capitals, spaces and punctuation).
--   2. The change is recorded in the FIE Console's activity log
--      (company.renamed, old and new name, who did it).
--
-- Existing data: nothing changes. No table or column is added, altered or
-- removed. The company's name is what staff type to sign in, so after a
-- rename they type the new one; FIE tells the CEO this before saving.
-- =============================================================================

begin;

create or replace function public.rename_my_company(p_company uuid, p_name text)
returns text language plpgsql security definer set search_path = public as $$
declare
  v_me company_members%rowtype := public.my_member(p_company);
  v_c companies%rowtype;
  v_name text := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
begin
  if v_me.user_id is null then raise exception 'no_access'; end if;
  if v_me.authority is distinct from 'ceo' then raise exception 'rename_ceo_only'; end if;
  if char_length(v_name) < 2 or char_length(v_name) > 120 then raise exception 'invalid_name'; end if;
  select * into v_c from companies where id = p_company for update;
  if v_c.id is null then raise exception 'no_access'; end if;
  if v_c.name = v_name then return v_name; end if;
  if not v_c.is_demo and exists (
    select 1 from companies c where c.id <> p_company and not c.is_demo
      and c.name_key = btrim(regexp_replace(lower(v_name), '[^a-z0-9]+', ' ', 'g'))
  ) then raise exception 'company_name_taken'; end if;
  update companies set name = v_name where id = p_company;
  perform public.audit_admin(p_company, auth.uid(), 'company.renamed', v_name,
    jsonb_build_object('from', v_c.name, 'to', v_name, 'by', 'ceo'));
  return v_name;
end $$;

revoke execute on function public.rename_my_company(uuid, text) from public, anon;
grant execute on function public.rename_my_company(uuid, text) to authenticated;

insert into public.fie_migrations (name) values ('0014_ceo_renames_company');

commit;

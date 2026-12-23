-- =============================================================================
-- FIE — migration 0017: a company's CEO can change its currency (GHS ↔ USD).
--
-- Run once per Supabase project, after 0016, in the SQL editor with the role
-- selector on "postgres". All or nothing. Take a backup first.
--
-- What it does
--   1. One new function, set_my_company_currency(company, currency, confirm).
--      Only an active CEO of that (active) company can call it. Currency is
--      GHS or USD, as everywhere else.
--   2. Money already recorded (rent charges, payments, deposits, expenses and
--      anything else that carries a currency) is RELABELLED, not converted:
--      GH₵ 2,400 becomes US$ 2,400. Both currencies use 2 decimal places, so
--      the stored figures stay exactly as they are.
--        - While the company has no money records, the change goes straight
--          through.
--        - Once it has some, the CEO must also type the company's name
--          (p_confirm, ignoring capitals, spaces and punctuation), or the
--          call is refused with 'currency_confirm_name'.
--   3. For a real company with money records, a restore point is taken first
--      (reason 'before currency change').
--   4. Every section the relabel touches gets a new version, so any open
--      browser reloads instead of saving over it. The change is recorded in
--      the FIE Console's activity log (company.currency_changed).
--
-- Existing data: nothing changes until a CEO uses it. No table or column is
-- added, altered or removed.
-- =============================================================================

begin;

-- How many records in a workspace carry a currency (any top-level list).
create or replace function public.money_record_count(p_company uuid)
returns integer language sql stable security definer set search_path = public as $$
  select count(*)::integer
  from workspace_sections ws, jsonb_each(ws.data) e,
       jsonb_array_elements(case when jsonb_typeof(e.value) = 'array' then e.value else '[]'::jsonb end) r
  where ws.company_id = p_company and ws.section <> 'settings'
    and jsonb_typeof(r) = 'object' and r ? 'currency';
$$;

-- One section's data with every listed record's currency set to p_currency.
create or replace function public.relabel_currency(p_data jsonb, p_currency text)
returns jsonb language sql immutable as $$
  select coalesce(jsonb_object_agg(e.key,
    case when jsonb_typeof(e.value) = 'array' then (
      select coalesce(jsonb_agg(
        case when jsonb_typeof(r) = 'object' and r ? 'currency' then r || jsonb_build_object('currency', p_currency) else r end
        order by i), '[]'::jsonb)
      from jsonb_array_elements(e.value) with ordinality a(r, i)
    ) else e.value end), '{}'::jsonb)
  from jsonb_each(coalesce(p_data, '{}'::jsonb)) e;
$$;

create or replace function public.set_my_company_currency(p_company uuid, p_currency text, p_confirm text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_me company_members%rowtype := public.my_member(p_company);
  v_c companies%rowtype;
  v_cur text := upper(btrim(coalesce(p_currency, '')));
  v_count integer;
  v_key text := btrim(regexp_replace(lower(coalesce(p_confirm, '')), '[^a-z0-9]+', ' ', 'g'));
  v_version integer;
begin
  if v_me.user_id is null then raise exception 'no_access'; end if;
  if v_me.authority is distinct from 'ceo' then raise exception 'currency_ceo_only'; end if;
  if v_cur not in ('GHS', 'USD') then raise exception 'invalid_currency'; end if;
  select * into v_c from companies where id = p_company for update;
  if v_c.id is null then raise exception 'no_access'; end if;
  if v_c.currency = v_cur then
    return jsonb_build_object('currency', v_cur, 'relabelled', 0, 'version', (select version from workspaces where company_id = p_company));
  end if;

  -- Lock every section (fixed order) so no save lands half-way through.
  perform 1 from workspace_sections ws where ws.company_id = p_company order by ws.section for update;
  perform 1 from workspaces where company_id = p_company for update;

  v_count := public.money_record_count(p_company);
  if v_count > 0 and v_key is distinct from btrim(regexp_replace(lower(v_c.name), '[^a-z0-9]+', ' ', 'g')) then
    raise exception 'currency_confirm_name' using hint = v_count::text;
  end if;

  if v_count > 0 and not v_c.is_demo then
    insert into workspace_backups (company_id, version, data, reason)
    select p_company, w.version, public.workspace_doc(p_company), 'before currency change' from workspaces w where w.company_id = p_company;
  end if;

  update companies set currency = v_cur where id = p_company;

  -- The company's own record (settings) and every money record.
  update workspace_sections ws
     set data = public.relabel_currency(ws.data, v_cur), version = ws.version + 1, updated_at = now(), updated_by = auth.uid()
   where ws.company_id = p_company and ws.data <> public.relabel_currency(ws.data, v_cur);
  update workspaces set version = version + 1, updated_at = now(), updated_by = auth.uid()
   where company_id = p_company returning version into v_version;

  perform public.audit_admin(p_company, auth.uid(), 'company.currency_changed', v_cur,
    jsonb_build_object('from', v_c.currency, 'to', v_cur, 'relabelled', v_count, 'by', 'ceo'));
  return jsonb_build_object('currency', v_cur, 'relabelled', v_count, 'version', v_version);
end $$;

revoke execute on function public.money_record_count(uuid) from public, anon, authenticated;
revoke execute on function public.relabel_currency(jsonb, text) from public, anon, authenticated;
revoke execute on function public.set_my_company_currency(uuid, text, text) from public, anon;
grant execute on function public.set_my_company_currency(uuid, text, text) to authenticated;

insert into public.fie_migrations (name) values ('0017_ceo_changes_currency');

commit;

-- =============================================================================
-- FIE 0031: what someone has already seen stays seen
--
-- Which notifications (dashboard) and updates (tenant portal) a person has
-- seen was kept in their browser only, so signing in on another phone or
-- browser showed them as new again. Now it is kept with the person.
--
--   1. seen_updates: one row per person per company; no browser access.
--   2. Staff: seen_updates_mine adds to, and returns, the caller's own list.
--   3. Tenants, through api/portal.js only: svc_portal_seen, the same.
--
-- Only the ids are kept (the latest 1000), never what the updates said.
-- Existing data: no change. Needs 0003 and 0023.
-- =============================================================================

begin;

create table public.seen_updates (
  company_id uuid not null references public.companies(id) on delete cascade,
  reader     text not null,           -- 'user:<id>' or 'tenant:<id>'
  ids        text[] not null default '{}',  -- oldest first
  primary key (company_id, reader)
);
alter table public.seen_updates enable row level security;
revoke all on public.seen_updates from public, anon, authenticated;
grant select, insert, update, delete on public.seen_updates to service_role;

create or replace function public.add_seen(p_company uuid, p_reader text, p_add text[])
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_add text[]; v_ids text[];
begin
  select coalesce(array_agg(x order by n), '{}') into v_add
  from (select x, min(n) n from unnest(coalesce(p_add, '{}')) with ordinality a(x, n) where length(x) between 1 and 200 group by x order by min(n) limit 1000) a;
  if cardinality(v_add) > 0 then
    insert into seen_updates (company_id, reader) values (p_company, p_reader) on conflict do nothing;
    select ids into v_ids from seen_updates where company_id = p_company and reader = p_reader for update;
    v_ids := v_ids || array(select x from unnest(v_add) with ordinality a(x, n) where x <> all (v_ids) order by n);
    update seen_updates set ids = v_ids[greatest(1, cardinality(v_ids) - 999):] where company_id = p_company and reader = p_reader;
  end if;
  return coalesce((select to_jsonb(ids) from seen_updates where company_id = p_company and reader = p_reader), '[]'::jsonb);
end $$;

create or replace function public.seen_updates_mine(p_company uuid, p_add text[] default '{}')
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if public.my_view(p_company) is null then raise exception 'no_access'; end if;
  return public.add_seen(p_company, 'user:' || auth.uid(), p_add);
end $$;

create or replace function public.svc_portal_seen(p_ref uuid, p_epoch integer, p_add text[] default '{}')
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_a tenant_portal_access%rowtype := public.portal_me(p_ref, p_epoch, false);
begin
  return public.add_seen(v_a.company_id, 'tenant:' || v_a.tenant_id, p_add);
end $$;

revoke execute on function public.add_seen(uuid, text, text[]), public.seen_updates_mine(uuid, text[]), public.svc_portal_seen(uuid, integer, text[]) from public, anon, authenticated;
grant execute on function public.seen_updates_mine(uuid, text[]) to authenticated;
grant execute on function public.svc_portal_seen(uuid, integer, text[]) to service_role;

insert into public.fie_migrations (name) values ('0031_seen_updates');

commit;

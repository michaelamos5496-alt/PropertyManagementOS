-- =============================================================================
-- FIE 0026: tenants' photos next to their names in the dashboard
--
--   tenant_faces: for staff who may see tenants (and, if limited to some
--   properties, only the tenants there). Without p_ids: which tenants have a
--   photo, and its id, so a browser knows when one changed. With p_ids (12 at
--   most): those photos. So a page only ever fetches the photos it shows.
--
-- Existing data: no change. Needs 0023.
-- =============================================================================

begin;

create or replace function public.tenant_faces(p_company uuid, p_ids text[] default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_view jsonb := public.my_view(p_company);
begin
  if v_view is null then raise exception 'no_access'; end if;
  if coalesce((v_view ->> 'tenants')::integer, 0) < 1 then return '[]'::jsonb; end if;
  return (
    with t as materialized (select id from public.message_tenants(p_company, v_view))
    select coalesce(jsonb_agg(jsonb_build_object('tenant', f.tenant_id, 'id', f.id) || case when p_ids is null then '{}'::jsonb else jsonb_build_object('data', public.photo_text(f.data)) end), '[]'::jsonb)
    from tenant_photos f join t on t.id = f.tenant_id
    where f.company_id = p_company and f.kind = 'profile' and (p_ids is null or f.tenant_id = any (p_ids[1:12])));
end $$;

revoke execute on function public.tenant_faces(uuid, text[]) from public, anon, authenticated;
grant execute on function public.tenant_faces(uuid, text[]) to authenticated;

insert into public.fie_migrations (name) values ('0026_tenant_faces');

commit;

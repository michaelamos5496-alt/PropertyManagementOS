-- =============================================================================
-- FIE 0024: the tenant's own home in the portal
--
--   svc_portal_homes: for each of the signed-in tenant's leases, the
--   property's photo and the unit's bedrooms, bathrooms and size. Called by
--   api/portal.js only, once per visit (photos can be large). Only properties
--   the tenant has a lease in.
--
-- Existing data: no change. Needs 0023.
-- =============================================================================

begin;

create or replace function public.svc_portal_homes(p_ref uuid, p_epoch integer)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_a tenant_portal_access%rowtype := public.portal_me(p_ref, p_epoch, false); v_s jsonb; v_l jsonb;
begin
  v_s := public.workspace_doc(v_a.company_id, array['structure']);
  select coalesce(jsonb_agg(l), '[]'::jsonb) into v_l
  from jsonb_array_elements(coalesce(public.workspace_doc(v_a.company_id, array['tenancy']) -> 'leases', '[]'::jsonb)) l where l ->> 'tenantId' = v_a.tenant_id;
  return jsonb_build_object(
    'homes', (select coalesce(jsonb_object_agg(l ->> 'id', jsonb_build_object('propertyId', l ->> 'propertyId', 'bedrooms', u -> 'bedrooms', 'bathrooms', u -> 'bathrooms', 'sizeSqm', u -> 'sizeSqm')), '{}'::jsonb)
      from jsonb_array_elements(v_l) l
      left join lateral (select x as u from jsonb_array_elements(coalesce(v_s -> 'units', '[]'::jsonb)) x where x ->> 'id' = l ->> 'unitId' limit 1) uu on true),
    -- A library picture or a photo the office added; the three latest homes at most.
    'images', (select coalesce(jsonb_object_agg(p ->> 'id', p ->> 'image'), '{}'::jsonb)
      from jsonb_array_elements(coalesce(v_s -> 'properties', '[]'::jsonb)) p
      where (p ->> 'image' ~ '^assets/images/[A-Za-z0-9/_.-]+$' or p ->> 'image' ~ '^data:image/(jpeg|png|webp);base64,')
        and p ->> 'id' in (select x ->> 'propertyId' from jsonb_array_elements(v_l) x group by 1 order by max(x ->> 'startDate') desc limit 3)));
end $$;

revoke execute on function public.svc_portal_homes(uuid, integer) from public, anon, authenticated;
grant execute on function public.svc_portal_homes(uuid, integer) to service_role;

insert into public.fie_migrations (name) values ('0024_portal_homes');

commit;

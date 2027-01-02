-- =============================================================================
-- FIE: 0030 The portal opens with the tenant's own property
--
--   svc_portal_cover: the one picture shown behind "Choose a PIN" and "Enter
--   your PIN": the photo of the property the link's tenant lives in. Nothing
--   else (no name, no address). Only for a link that still works, and only
--   through api/portal.js, which limits how often it can be asked.
--   house_photo: a house in a gated estate shows its own photo, if it has one,
--   instead of the estate's. svc_portal_homes (0024) now does the same.
--
-- Existing data: no change. Run the whole file once, after 0029.
-- =============================================================================

begin;

-- A library picture or a photo the office added; anything else is left out.
create or replace function public.safe_photo(p text)
returns text language sql immutable as $$
  select case when p ~ '^assets/images/[A-Za-z0-9/_.-]+$' or p ~ '^data:image/(jpeg|png|webp);base64,' then p end;
$$;

create or replace function public.house_photo(p_structure jsonb, p_unit jsonb)
returns text language sql immutable set search_path = public as $$
  select public.safe_photo(p_unit -> 'images' ->> 0)
  from jsonb_array_elements(coalesce(p_structure -> 'properties', '[]'::jsonb)) p
  where p ->> 'id' = p_unit ->> 'propertyId' and p ->> 'type' = 'townhouses' and p_unit ->> 'type' = 'house' limit 1;
$$;

create or replace function public.svc_portal_cover(p_ref uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_a tenant_portal_access%rowtype; v_s jsonb; v_l jsonb; v_u jsonb; v_today text := to_char(now(), 'YYYY-MM-DD');
begin
  select * into v_a from tenant_portal_access where ref = p_ref and enabled;
  if v_a.ref is null or public.portal_tenant(v_a.company_id, v_a.tenant_id) is null then return null; end if;
  -- The home they live in now, otherwise the latest one.
  select l into v_l from jsonb_array_elements(coalesce(public.workspace_doc(v_a.company_id, array['tenancy']) -> 'leases', '[]'::jsonb)) l
  where l ->> 'tenantId' = v_a.tenant_id
  order by (left(l ->> 'startDate', 10) <= v_today and left(coalesce(nullif(l ->> 'terminatedOn', ''), l ->> 'endDate'), 10) >= v_today) desc nulls last, l ->> 'startDate' desc limit 1;
  if v_l is null then return null; end if;
  v_s := public.workspace_doc(v_a.company_id, array['structure']);
  select u into v_u from jsonb_array_elements(coalesce(v_s -> 'units', '[]'::jsonb)) u where u ->> 'id' = v_l ->> 'unitId' limit 1;
  return jsonb_build_object('image', coalesce(public.house_photo(v_s, v_u),
    (select public.safe_photo(p ->> 'image') from jsonb_array_elements(coalesce(v_s -> 'properties', '[]'::jsonb)) p where p ->> 'id' = v_l ->> 'propertyId' limit 1)));
end $$;

-- As in 0024, with a house's own photo.
create or replace function public.svc_portal_homes(p_ref uuid, p_epoch integer)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_a tenant_portal_access%rowtype := public.portal_me(p_ref, p_epoch, false); v_s jsonb; v_l jsonb;
begin
  v_s := public.workspace_doc(v_a.company_id, array['structure']);
  select coalesce(jsonb_agg(l), '[]'::jsonb) into v_l
  from jsonb_array_elements(coalesce(public.workspace_doc(v_a.company_id, array['tenancy']) -> 'leases', '[]'::jsonb)) l where l ->> 'tenantId' = v_a.tenant_id;
  return jsonb_build_object(
    'homes', (select coalesce(jsonb_object_agg(l ->> 'id', jsonb_build_object('propertyId', l ->> 'propertyId', 'bedrooms', u -> 'bedrooms', 'bathrooms', u -> 'bathrooms', 'sizeSqm', u -> 'sizeSqm') || coalesce((select jsonb_build_object('image', h) from public.house_photo(v_s, u) h where h is not null), '{}'::jsonb)), '{}'::jsonb)
      from jsonb_array_elements(v_l) l
      left join lateral (select x as u from jsonb_array_elements(coalesce(v_s -> 'units', '[]'::jsonb)) x where x ->> 'id' = l ->> 'unitId' limit 1) uu on true),
    -- A library picture or a photo the office added; the three latest homes at most.
    'images', (select coalesce(jsonb_object_agg(p ->> 'id', p ->> 'image'), '{}'::jsonb)
      from jsonb_array_elements(coalesce(v_s -> 'properties', '[]'::jsonb)) p
      where (p ->> 'image' ~ '^assets/images/[A-Za-z0-9/_.-]+$' or p ->> 'image' ~ '^data:image/(jpeg|png|webp);base64,')
        and p ->> 'id' in (select x ->> 'propertyId' from jsonb_array_elements(v_l) x group by 1 order by max(x ->> 'startDate') desc limit 3)));
end $$;

revoke execute on function public.safe_photo(text), public.house_photo(jsonb, jsonb), public.svc_portal_cover(uuid), public.svc_portal_homes(uuid, integer) from public, anon, authenticated;
grant execute on function public.svc_portal_cover(uuid), public.svc_portal_homes(uuid, integer) to service_role;

insert into public.fie_migrations (name) values ('0030_portal_cover');

commit;

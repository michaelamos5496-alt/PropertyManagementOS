-- =============================================================================
-- FIE 0021: tenants report repairs in the tenant portal
--
--   1. svc_portal_report: a signed-in tenant reports a repair in a home they
--      rent now. It becomes an ordinary maintenance request (open, for that
--      unit) marked reportedByTenant, with an activity and an audit entry.
--      The unit is taken from the lease, never from what the browser sends.
--      At most 5 open reports per tenant, and 8 in a day.
--   2. svc_portal_repairs: the repairs THIS tenant reported, and how far each
--      one is. No costs, no names of who does the work, and nothing the
--      office logged itself.
--
-- Both are for the server (api/portal.js) only. Existing data: no change.
-- Needs 0018. The portal shows Repairs once this has been run.
-- =============================================================================

begin;

create or replace function public.svc_portal_repairs(p_ref uuid, p_epoch integer)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', m ->> 'id', 'title', m ->> 'title', 'description', m ->> 'description', 'category', m ->> 'category', 'status', m ->> 'status',
      'reportedAt', m ->> 'reportedAt', 'scheduledFor', m ->> 'scheduledFor', 'resolvedAt', m ->> 'resolvedAt') order by m ->> 'reportedAt' desc)
    from jsonb_array_elements(coalesce(public.workspace_doc(a.company_id, array['maintenance']) -> 'maintenance', '[]'::jsonb)) m
    where m ->> 'reportedByTenant' = a.tenant_id), '[]'::jsonb)
  from tenant_portal_access a
  where a.ref = p_ref and a.epoch = p_epoch and a.enabled and a.pin_hash is not null and public.portal_tenant(a.company_id, a.tenant_id) is not null;
$$;

create or replace function public.svc_portal_report(p_ref uuid, p_epoch integer, p_lease text, p_category text, p_title text, p_description text, p_urgent boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_a tenant_portal_access%rowtype;
  v_t jsonb;
  v_lease jsonb;
  v_unit jsonb;
  v_list jsonb;
  v_log jsonb;
  v_title text := btrim(coalesce(p_title, ''));
  v_description text := btrim(coalesce(p_description, ''));
  v_now timestamptz := now();
  v_at text := to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  v_id text := 'mnt-t' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 12);
  v_name text;
begin
  -- The row lock makes one tenant's reports wait for each other (so the limits hold).
  select * into v_a from tenant_portal_access where ref = p_ref and epoch = p_epoch and enabled and pin_hash is not null for update;
  if v_a.ref is null then raise exception 'not_signed_in'; end if;
  v_t := public.portal_tenant(v_a.company_id, v_a.tenant_id);
  if v_t is null then raise exception 'not_signed_in'; end if;
  if length(v_title) not between 3 and 140 or length(v_description) > 1000
     or coalesce(p_category, '') not in ('Plumbing', 'Electrical', 'HVAC', 'Structural', 'Generator', 'Water supply', 'Security', 'Grounds', 'Other') then
    raise exception 'invalid_report';
  end if;

  select l into v_lease from jsonb_array_elements(coalesce(public.workspace_doc(v_a.company_id, array['tenancy']) -> 'leases', '[]'::jsonb)) l
  where l ->> 'id' = p_lease and l ->> 'tenantId' = v_a.tenant_id and left(l ->> 'startDate', 10) <= left(v_at, 10)
    and left(coalesce(nullif(l ->> 'terminatedOn', ''), l ->> 'endDate'), 10) >= left(v_at, 10) limit 1;
  if v_lease is null then raise exception 'no_current_lease'; end if;
  select u into v_unit from jsonb_array_elements(coalesce(public.workspace_doc(v_a.company_id, array['structure']) -> 'units', '[]'::jsonb)) u
  where u ->> 'id' = v_lease ->> 'unitId' limit 1;

  -- The same lock order as save_sections (no deadlocks).
  perform 1 from workspace_sections where company_id = v_a.company_id and section in ('activity', 'maintenance') order by section for update;
  select coalesce(data -> 'maintenance', '[]'::jsonb) into v_list from workspace_sections where company_id = v_a.company_id and section = 'maintenance';
  if v_list is null then raise exception 'server_error'; end if;
  if (select count(*) filter (where m ->> 'status' <> 'resolved') >= 5 or count(*) filter (where (m ->> 'reportedAt')::timestamptz > v_now - interval '1 day') >= 8
      from jsonb_array_elements(v_list) m where m ->> 'reportedByTenant' = v_a.tenant_id) then
    raise exception 'too_many_reports';
  end if;

  v_name := left(v_t ->> 'name', 200);
  update workspace_sections set version = version + 1, updated_at = v_now, updated_by = null, data = data || jsonb_build_object('maintenance', v_list || jsonb_build_array(jsonb_build_object(
    'id', v_id, 'organisationId', v_a.company_id, 'propertyId', v_lease ->> 'propertyId', 'unitId', v_lease ->> 'unitId',
    'title', v_title, 'description', v_description, 'category', p_category, 'priority', case when p_urgent then 'high' else 'medium' end,
    'status', 'open', 'vendor', null, 'costEstimate', null, 'actualCost', null, 'reportedAt', v_at, 'scheduledFor', null, 'resolvedAt', null,
    'blocksOccupancy', false, 'reportedByTenant', v_a.tenant_id)))
  where company_id = v_a.company_id and section = 'maintenance';

  v_log := jsonb_build_array(jsonb_build_object('id', 'aud-' || v_id, 'organisationId', v_a.company_id, 'at', v_at, 'actorId', null, 'actor', v_name || ' (tenant)', 'actorRole', null,
    'channel', 'portal', 'action', 'maintenance.created', 'entity', 'maintenance', 'entityId', v_id, 'reference', '', 'summary', 'Repair reported in the tenant portal: ' || v_title));
  update workspace_sections set version = version + 1, updated_at = v_now, updated_by = null, data = data || jsonb_build_object(
    'activities', jsonb_build_array(jsonb_build_object('id', 'act-' || v_id, 'type', 'maintenance', 'organisationId', v_a.company_id, 'propertyId', v_lease ->> 'propertyId',
      'unitId', v_lease ->> 'unitId', 'at', v_at, 'title', 'Repair reported by the tenant', 'detail', v_title || coalesce(' · Unit ' || (v_unit ->> 'label'), ''), 'actor', v_name)) || coalesce(data -> 'activities', '[]'::jsonb),
    'auditLog', v_log || (select coalesce(jsonb_agg(x.value order by x.ordinality), '[]'::jsonb) from jsonb_array_elements(coalesce(data -> 'auditLog', '[]'::jsonb)) with ordinality x where x.ordinality < 4000))
  where company_id = v_a.company_id and section = 'activity';
  update workspaces set version = version + 1, updated_at = v_now, updated_by = null where company_id = v_a.company_id;
  return jsonb_build_object('id', v_id);
end $$;

revoke execute on function public.svc_portal_repairs(uuid, integer), public.svc_portal_report(uuid, integer, text, text, text, text, boolean) from public, anon, authenticated;
grant execute on function public.svc_portal_repairs(uuid, integer), public.svc_portal_report(uuid, integer, text, text, text, text, boolean) to service_role;

insert into public.fie_migrations (name) values ('0021_tenant_repairs');

commit;

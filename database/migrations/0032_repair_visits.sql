-- =============================================================================
-- FIE 0032: tenants answer a planned repair visit
--
--   1. svc_portal_visit: a signed-in tenant answers the visit planned for a
--      repair they reported: they will be home, they won't but the office may
--      go in, or another day (and time) suits them better; with a comment.
--      The answer is kept on the request (visitReply), with an activity and an
--      audit entry. It never moves the visit: the office does that.
--   2. svc_portal_repairs: also the time of day and the tenant's own answer.
--   3. section_view (as in 0029): the answer is hidden from staff who can't
--      see maintenance, like the rest of the request.
--
-- Existing data: no change. Run the whole file once, after 0031. The portal
-- shows the answers once this has been run.
-- =============================================================================

begin;

create or replace function public.svc_portal_repairs(p_ref uuid, p_epoch integer)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', m ->> 'id', 'title', m ->> 'title', 'description', m ->> 'description', 'category', m ->> 'category', 'status', m ->> 'status',
      'reportedAt', m ->> 'reportedAt', 'scheduledFor', m ->> 'scheduledFor', 'resolvedAt', m ->> 'resolvedAt',
      'visitTime', coalesce(m ->> 'visitTime', ''), 'visitReply', case when jsonb_typeof(m -> 'visitReply') = 'object' then m -> 'visitReply' end) order by m ->> 'reportedAt' desc)
    from jsonb_array_elements(coalesce(public.workspace_doc(a.company_id, array['maintenance']) -> 'maintenance', '[]'::jsonb)) m
    where m ->> 'reportedByTenant' = a.tenant_id), '[]'::jsonb)
  from tenant_portal_access a
  where a.ref = p_ref and a.epoch = p_epoch and a.enabled and a.pin_hash is not null and public.portal_tenant(a.company_id, a.tenant_id) is not null;
$$;

-- p: { id, forDay, forTime, answer, day, time, note }. forDay and forTime are
-- the visit the tenant was looking at: refused if the office has moved it.
create or replace function public.svc_portal_visit(p_ref uuid, p_epoch integer, p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_a tenant_portal_access%rowtype := public.portal_me(p_ref, p_epoch, true);
  v_list jsonb;
  v_m jsonb;
  v_answer text := coalesce(p ->> 'answer', '');
  v_day text := coalesce(p ->> 'day', '');
  v_time text := coalesce(p ->> 'time', '');
  v_note text := btrim(coalesce(p ->> 'note', ''));
  v_now timestamptz := now();
  v_at text := to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  v_key text := substr(replace(gen_random_uuid()::text, '-', ''), 1, 12);
  v_name text;
  v_did text;
begin
  if v_answer not in ('home', 'enter', 'change') or length(v_note) > 500 or v_time not in ('', 'morning', 'afternoon', 'evening') then raise exception 'invalid_visit'; end if;
  if v_answer = 'change' then
    if v_day !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'invalid_visit'; end if;
    begin
      if to_char(v_day::date, 'YYYY-MM-DD') <> v_day or v_day::date not between current_date and current_date + 180 then raise exception 'invalid_visit'; end if;
    exception when others then raise exception 'invalid_visit'; end;
  else
    v_day := ''; v_time := '';
  end if;

  -- The same lock order as save_sections (no deadlocks).
  perform 1 from workspace_sections where company_id = v_a.company_id and section in ('activity', 'maintenance') order by section for update;
  select coalesce(data -> 'maintenance', '[]'::jsonb) into v_list from workspace_sections where company_id = v_a.company_id and section = 'maintenance';
  select m into v_m from jsonb_array_elements(coalesce(v_list, '[]'::jsonb)) m where m ->> 'id' = p ->> 'id' and m ->> 'reportedByTenant' = v_a.tenant_id limit 1;
  if v_m is null then raise exception 'not_found'; end if;
  if v_m ->> 'status' = 'resolved' or coalesce(v_m ->> 'scheduledFor', '') = ''
     or left(v_m ->> 'scheduledFor', 10) <> coalesce(p ->> 'forDay', '') or coalesce(v_m ->> 'visitTime', '') <> coalesce(p ->> 'forTime', '') then
    raise exception 'visit_changed';
  end if;

  update workspace_sections set version = version + 1, updated_at = v_now, updated_by = null, data = jsonb_set(data, '{maintenance}', (
    select jsonb_agg(case when x.value ->> 'id' = v_m ->> 'id' then x.value || jsonb_build_object('visitReply', jsonb_build_object(
      'answer', v_answer, 'forDay', p ->> 'forDay', 'forTime', coalesce(p ->> 'forTime', ''), 'day', v_day, 'time', v_time, 'note', v_note, 'at', v_at)) else x.value end order by x.ordinality)
    from jsonb_array_elements(v_list) with ordinality x))
  where company_id = v_a.company_id and section = 'maintenance';

  v_name := left(public.portal_tenant(v_a.company_id, v_a.tenant_id) ->> 'name', 200);
  v_did := case v_answer when 'home' then 'Tenant confirmed the repair visit' when 'enter' then 'Tenant allows entry while they are out' else 'Tenant asked for another day' end;
  update workspace_sections set version = version + 1, updated_at = v_now, updated_by = null, data = data || jsonb_build_object(
    'activities', jsonb_build_array(jsonb_build_object('id', 'act-visit-' || v_key, 'type', 'maintenance', 'organisationId', v_a.company_id, 'propertyId', v_m ->> 'propertyId',
      'unitId', v_m ->> 'unitId', 'at', v_at, 'title', v_did, 'detail', v_m ->> 'title', 'actor', v_name)) || coalesce(data -> 'activities', '[]'::jsonb),
    'auditLog', jsonb_build_array(jsonb_build_object('id', 'aud-visit-' || v_key, 'organisationId', v_a.company_id, 'at', v_at, 'actorId', null, 'actor', v_name || ' (tenant)', 'actorRole', null,
      'channel', 'portal', 'action', 'maintenance.visit_answered', 'entity', 'maintenance', 'entityId', v_m ->> 'id', 'reference', '',
      'summary', v_did || ' (visit on ' || (p ->> 'forDay') || case when v_answer = 'change' then ', suggested ' || v_day else '' end || '): ' || (v_m ->> 'title')))
      || (select coalesce(jsonb_agg(x.value order by x.ordinality), '[]'::jsonb) from jsonb_array_elements(coalesce(data -> 'auditLog', '[]'::jsonb)) with ordinality x where x.ordinality < 4000))
  where company_id = v_a.company_id and section = 'activity';
  update workspaces set version = version + 1, updated_at = v_now, updated_by = null where company_id = v_a.company_id;
  return jsonb_build_object('ok', true);
end $$;

-- As in 0029, with visitReply among the hidden details.
create or replace function public.section_view(p_section text, p_data jsonb, p_view jsonb, p_finance jsonb default null)
returns jsonb language plpgsql immutable set search_path = public as $$
declare
  d jsonb := coalesce(p_data, '{}'::jsonb);
  v_assigned boolean := (p_view ->> 'assigned')::boolean;
  v_ids jsonb := p_view -> 'ids';
  v_money boolean := greatest((p_view ->> 'leases')::integer, (p_view ->> 'finance')::integer) >= 1;
  v_key text;
  v_a text[];
  v_b text[];
begin
  if not (p_view ->> 'restricted')::boolean then return d; end if;

  if p_section = 'structure' then
    if v_assigned then
      foreach v_key in array array['properties', 'buildings', 'floors', 'variants', 'units'] loop
        if d ? v_key then
          d := jsonb_set(d, array[v_key], public.at_properties(d -> v_key, case when v_key = 'properties' then 'id' else 'propertyId' end, v_ids));
        end if;
      end loop;
    end if;
    if (p_view ->> 'properties')::integer < 1 and d ? 'properties' then
      d := jsonb_set(d, '{properties}', public.blank_fields(d -> 'properties', '{"owner":"","ownerPhone":"","ownerEmail":"","managementFeePct":null}'));
    end if;
    -- A house in an estate can have its own owner. Hidden from the same people.
    if (p_view ->> 'properties')::integer < 1 and d ? 'units' then
      d := jsonb_set(d, '{units}', public.blank_fields(d -> 'units', '{"owner":"","ownerPhone":"","ownerEmail":"","managementFeePct":null}'));
    end if;

  elsif p_section = 'tenancy' then
    if v_assigned then
      -- v_a: tenants with a lease at their properties; v_b: tenants with any lease.
      select array_agg(distinct l.value ->> 'tenantId') filter (where v_ids ? coalesce(l.value ->> 'propertyId', '')), array_agg(distinct l.value ->> 'tenantId')
        into v_a, v_b from jsonb_array_elements(coalesce(d -> 'leases', '[]'::jsonb)) l;
      if d ? 'tenants' then
        d := jsonb_set(d, '{tenants}', (
          select coalesce(jsonb_agg(t.value order by t.ordinality), '[]'::jsonb)
          from jsonb_array_elements(d -> 'tenants') with ordinality t
          where t.value ->> 'id' = any(coalesce(v_a, '{}'))
             or (greatest((p_view ->> 'tenants')::integer, (p_view ->> 'leases')::integer) >= 2
                 and not (t.value ->> 'id' = any(coalesce(v_b, '{}'))))));
      end if;
      if d ? 'leases' then d := jsonb_set(d, '{leases}', public.at_properties(d -> 'leases', 'propertyId', v_ids)); end if;
    end if;
    if d ? 'tenants' then
      if (p_view ->> 'tenants')::integer < 1 then
        d := jsonb_set(d, '{tenants}', public.blank_fields(d -> 'tenants', '{"contactName":"","email":"","phone":"","altPhone":"","idType":"","idNumber":"","occupation":"","employer":"","nationality":"","postalAddress":"","emergencyName":"","emergencyPhone":"","emergencyRelation":"","notes":""}'));
      elsif (p_view ->> 'tenants')::integer < 2 and not v_money then
        d := jsonb_set(d, '{tenants}', public.blank_fields(d -> 'tenants', '{"idType":"","idNumber":""}'));
      end if;
    end if;
    if not v_money and d ? 'leases' then
      d := jsonb_set(d, '{leases}', public.blank_fields(d -> 'leases', '{"rent":0,"deposit":0,"depositReturned":null,"notes":"","terminationNotes":""}'));
    end if;

  elsif p_section = 'finance' then
    if v_assigned then
      -- A payment and the charges it covers are kept together, even across
      -- two properties, so balances at their own properties stay right.
      select array_agg(c.value ->> 'id') into v_a from jsonb_array_elements(coalesce(d -> 'charges', '[]'::jsonb)) c where v_ids ? coalesce(c.value ->> 'propertyId', '');
      select array_agg(p.value ->> 'id') into v_b from jsonb_array_elements(coalesce(d -> 'payments', '[]'::jsonb)) p where v_ids ? coalesce(p.value ->> 'propertyId', '');
      select coalesce(v_a, '{}') || coalesce(array_agg(x.value ->> 'chargeId') filter (where x.value ->> 'paymentId' = any(coalesce(v_b, '{}'))), '{}'),
             coalesce(v_b, '{}') || coalesce(array_agg(x.value ->> 'paymentId') filter (where x.value ->> 'chargeId' = any(coalesce(v_a, '{}'))), '{}')
        into v_a, v_b from jsonb_array_elements(coalesce(d -> 'allocations', '[]'::jsonb)) x;
      d := d || (
        select coalesce(jsonb_object_agg(k.key, (
          select coalesce(jsonb_agg(r.value order by r.ordinality), '[]'::jsonb)
          from jsonb_array_elements(k.value) with ordinality r
          where case k.key
            when 'charges' then r.value ->> 'id' = any(v_a)
            when 'payments' then r.value ->> 'id' = any(v_b)
            when 'allocations' then r.value ->> 'paymentId' = any(v_b) or r.value ->> 'chargeId' = any(v_a)
            when 'adjustments' then r.value ->> 'chargeId' = any(v_a)
            when 'deposits' then v_ids ? coalesce(r.value ->> 'propertyId', '')
            when 'expenses' then v_ids ? coalesce(r.value ->> 'propertyId', '')
            when 'followUps' then r.value ->> 'chargeId' = any(v_a)
              or (coalesce(r.value ->> 'chargeId', '') = '' and r.value ->> 'tenantId' in (
                select c.value ->> 'tenantId' from jsonb_array_elements(coalesce(d -> 'charges', '[]'::jsonb)) c where v_ids ? coalesce(c.value ->> 'propertyId', '')))
            when 'depositTransactions' then r.value ->> 'depositId' in (
              select x.value ->> 'id' from jsonb_array_elements(coalesce(d -> 'deposits', '[]'::jsonb)) x where v_ids ? coalesce(x.value ->> 'propertyId', ''))
            else false end)), '{}'::jsonb)
        from jsonb_each(d) k where jsonb_typeof(k.value) = 'array');
    end if;

  elsif p_section = 'maintenance' then
    if v_assigned and d ? 'maintenance' then d := jsonb_set(d, '{maintenance}', public.at_properties(d -> 'maintenance', 'propertyId', v_ids)); end if;
    if (p_view ->> 'maintenance')::integer < 1 and d ? 'maintenance' then
      -- Still needed to know which units are out of service.
      d := jsonb_set(d, '{maintenance}', public.blank_fields(d -> 'maintenance', '{"title":"","description":"","vendor":null,"costEstimate":null,"actualCost":null,"visitReply":null}'));
    end if;

  elsif p_section = 'activity' then
    if d ? 'auditLog' then
      -- The app shows audit entries on charges, payments, deposits and expenses.
      select array_agg(r.value ->> 'id') into v_a
      from jsonb_each(coalesce(p_finance, '{}'::jsonb)) k, jsonb_array_elements(case when jsonb_typeof(k.value) = 'array' then k.value else '[]'::jsonb end) r
      where k.key in ('charges', 'payments', 'deposits', 'expenses');
      d := jsonb_set(d, '{auditLog}', (select coalesce(jsonb_agg(a.value order by a.ordinality), '[]'::jsonb)
        from jsonb_array_elements(d -> 'auditLog') with ordinality a where a.value ->> 'entityId' = any(coalesce(v_a, '{}'))));
    end if;
    if d ? 'activities' then
      d := jsonb_set(d, '{activities}', (select coalesce(jsonb_agg(a.value order by a.ordinality), '[]'::jsonb)
        from jsonb_array_elements(d -> 'activities') with ordinality a
        where (not v_assigned or v_ids ? coalesce(a.value ->> 'propertyId', ''))
          and (v_money or (coalesce(a.value ->> 'leaseId', '') = '' and coalesce(a.value ->> 'amount', '') = ''
               and a.value ->> 'type' in ('maintenance', 'resolved', 'property', 'structure', 'unit', 'tenant', 'archive', 'restore')))
          and ((p_view ->> 'tenants')::integer >= 1 or a.value ->> 'type' <> 'tenant')
          and ((p_view ->> 'maintenance')::integer >= 1 or a.value ->> 'type' not in ('maintenance', 'resolved'))));
    end if;
    if d ? 'notifications' then
      -- They don't say which property they are about: none for assigned people.
      d := jsonb_set(d, '{notifications}', (select coalesce(jsonb_agg(n.value order by n.ordinality), '[]'::jsonb)
        from jsonb_array_elements(d -> 'notifications') with ordinality n
        where not v_assigned and case split_part(split_part(ltrim(coalesce(n.value ->> 'href', ''), '#'), '?', 1), '/', 2)
          when 'properties' then (p_view ->> 'properties')::integer >= 1
          when 'tenants' then (p_view ->> 'tenants')::integer >= 1
          when 'maintenance' then (p_view ->> 'maintenance')::integer >= 1
          when 'leases' then (p_view ->> 'leases')::integer >= 1
          else (p_view ->> 'finance')::integer >= 1 end));
    end if;
    if d ? 'documents' then
      d := jsonb_set(d, '{documents}', case
        when (p_view ->> 'properties')::integer < 1 then '[]'::jsonb
        when v_assigned then public.at_properties(d -> 'documents', 'propertyId', v_ids)
        else d -> 'documents' end);
    end if;
  end if;
  return d;
end $$;

revoke execute on function public.section_view(text, jsonb, jsonb, jsonb), public.svc_portal_repairs(uuid, integer), public.svc_portal_visit(uuid, integer, jsonb) from public, anon, authenticated;
grant execute on function public.svc_portal_repairs(uuid, integer), public.svc_portal_visit(uuid, integer, jsonb) to service_role;

insert into public.fie_migrations (name) values ('0032_repair_visits');

commit;

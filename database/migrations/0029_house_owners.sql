-- =============================================================================
-- FIE: 0029 House owners stay private
--
-- In a gated estate each house can have its own owner. 0019 already hides a
-- property's owner (name, phone, email, management fee) from staff without
-- access to Properties; this hides a house's owner from the same people.
-- Everything else in the function is exactly as in 0019. No data is changed.
--
-- Run the whole file once, after 0028.
-- =============================================================================
begin;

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
    -- New in 0029: a house in an estate can have its own owner. Hidden from the same people.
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
      d := jsonb_set(d, '{maintenance}', public.blank_fields(d -> 'maintenance', '{"title":"","description":"","vendor":null,"costEstimate":null,"actualCost":null}'));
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

revoke execute on function public.section_view(text, jsonb, jsonb, jsonb) from public, anon, authenticated;

insert into public.fie_migrations (name) values ('0029_house_owners');

commit;

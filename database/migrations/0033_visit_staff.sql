-- =============================================================================
-- FIE 0033: who is coming to a repair, and telling the office if it went wrong
--
--   1. Every staff member has a staff ID (staffId in the team list). Missing
--      ones are filled in here and on every later save; no two people in a
--      company share one. The office can type its own work ID instead.
--   2. portal_visitor: the person a repair is given to, as the tenant sees
--      them: name, staff ID and job title, or the contractor's name. Someone
--      suspended or removed is no longer named.
--   3. svc_portal_repairs / svc_portal_visit (as in 0032): with who is coming.
--      "You can go in while I'm out" needs a named person.
--   4. svc_portal_visit_report: a tenant says the name or ID didn't match, or
--      that no one came. A mismatch also withdraws permission to go in.
--   5. section_view (as in 0032): hidden from staff without maintenance.
--
-- Existing data: staff without an ID get one. Nothing else changes. Run the
-- whole file once, after 0032.
-- =============================================================================

begin;

create or replace function public.fill_staff_ids() returns trigger
language plpgsql set search_path = public as $$
declare
  v_old jsonb := case when tg_op = 'UPDATE' then coalesce(old.data -> 'team', '[]'::jsonb) else '[]'::jsonb end;
  v_out jsonb := '[]'::jsonb;
  v_taken text[];
  v_m jsonb;
  v_id text;
  n integer;
begin
  if jsonb_typeof(new.data -> 'team') is distinct from 'array' then return new; end if;
  select coalesce(array_agg(upper(btrim(t ->> 'staffId'))), '{}') into v_taken from jsonb_array_elements(new.data -> 'team') t where coalesce(btrim(t ->> 'staffId'), '') <> '';
  for v_m in select value from jsonb_array_elements(new.data -> 'team') with ordinality order by ordinality loop
    v_id := left(upper(btrim(coalesce(v_m ->> 'staffId', ''))), 20);
    -- Left out by an older screen: keep the one they have.
    if v_id = '' then
      select upper(btrim(o ->> 'staffId')) into v_id from jsonb_array_elements(v_old) o where o ->> 'id' = v_m ->> 'id' and coalesce(btrim(o ->> 'staffId'), '') <> '' limit 1;
      if v_id = any(v_taken) then v_id := ''; end if;
    elsif exists (select 1 from jsonb_array_elements(v_out) x where x ->> 'staffId' = v_id) then
      v_id := '';
    end if;
    n := 0;
    while coalesce(v_id, '') = '' loop
      v_id := 'ST-' || (100000 + (('x' || substr(md5(coalesce(v_m ->> 'id', '') || ':' || n), 1, 7))::bit(28)::integer % 900000));
      if v_id = any(v_taken) then v_id := ''; end if;
      n := n + 1;
    end loop;
    v_taken := v_taken || v_id;
    v_out := v_out || jsonb_build_array(v_m || jsonb_build_object('staffId', v_id));
  end loop;
  new.data := jsonb_set(new.data, '{team}', v_out);
  return new;
end $$;
drop trigger if exists fill_staff_ids on public.workspace_sections;
create trigger fill_staff_ids before insert or update of data on public.workspace_sections
  for each row when (new.section = 'team') execute function public.fill_staff_ids();

-- Everyone already in a team list. Open apps pick it up by themselves.
update public.workspace_sections set data = data, version = version + 1, updated_at = now() where section = 'team' and jsonb_typeof(data -> 'team') = 'array';
update public.workspaces w set version = version + 1, updated_at = now()
where exists (select 1 from public.workspace_sections s where s.company_id = w.company_id and s.section = 'team' and jsonb_typeof(s.data -> 'team') = 'array');

-- key: changes whenever what the tenant is shown changes.
create or replace function public.portal_visitor(p_company uuid, p_m jsonb)
returns jsonb language sql stable security definer set search_path = public as $$
  select v.x || jsonb_build_object('key', md5(coalesce(p_m ->> 'assigneeId', '') || '|' || v.x::text)) from (
    select jsonb_build_object('kind', 'staff', 'name', left(t ->> 'name', 80), 'staffId', t ->> 'staffId', 'role', left(coalesce(t ->> 'jobTitle', ''), 80)) x
    from jsonb_array_elements(coalesce(public.workspace_doc(p_company, array['team']) -> 'team', '[]'::jsonb)) t
    where t ->> 'id' = p_m ->> 'assigneeId' and t ->> 'status' = 'active' and coalesce(t ->> 'staffId', '') <> ''
    union all
    select jsonb_build_object('kind', 'contractor', 'name', left(btrim(p_m ->> 'vendor'), 100))
    where p_m ->> 'assigneeId' = 'contractor' and coalesce(btrim(p_m ->> 'vendor'), '') <> ''
    limit 1) v;
$$;

create or replace function public.svc_portal_repairs(p_ref uuid, p_epoch integer)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', m ->> 'id', 'title', m ->> 'title', 'description', m ->> 'description', 'category', m ->> 'category', 'status', m ->> 'status',
      'reportedAt', m ->> 'reportedAt', 'scheduledFor', m ->> 'scheduledFor', 'resolvedAt', m ->> 'resolvedAt',
      'visitTime', coalesce(m ->> 'visitTime', ''), 'who', public.portal_visitor(a.company_id, m),
      -- Permission to go in lapses when nobody is named any more.
      'visitReply', case when jsonb_typeof(m -> 'visitReply') = 'object' and not (m #>> '{visitReply,answer}' = 'enter' and public.portal_visitor(a.company_id, m) is null) then m -> 'visitReply' end,
      'visitReports', case when jsonb_typeof(m -> 'visitReports') = 'array' then m -> 'visitReports' else '[]'::jsonb end) order by m ->> 'reportedAt' desc)
    from jsonb_array_elements(coalesce(public.workspace_doc(a.company_id, array['maintenance']) -> 'maintenance', '[]'::jsonb)) m
    where m ->> 'reportedByTenant' = a.tenant_id), '[]'::jsonb)
  from tenant_portal_access a
  where a.ref = p_ref and a.epoch = p_epoch and a.enabled and a.pin_hash is not null and public.portal_tenant(a.company_id, a.tenant_id) is not null;
$$;

-- p: as in 0032, and forWho: the key of the person the tenant was shown.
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
  v_who jsonb;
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
  -- Going in without them: only a named person, and the one they were shown.
  if v_answer = 'enter' then
    v_who := public.portal_visitor(v_a.company_id, v_m);
    if v_who is null or v_who ->> 'key' <> coalesce(p ->> 'forWho', '') then raise exception 'visit_changed'; end if;
  end if;

  update workspace_sections set version = version + 1, updated_at = v_now, updated_by = null, data = jsonb_set(data, '{maintenance}', (
    select jsonb_agg(case when x.value ->> 'id' = v_m ->> 'id' then x.value || jsonb_build_object('visitReply', jsonb_build_object(
      'answer', v_answer, 'forDay', p ->> 'forDay', 'forTime', coalesce(p ->> 'forTime', ''), 'day', v_day, 'time', v_time, 'note', v_note, 'at', v_at) || case when v_who is null then '{}'::jsonb else jsonb_build_object('who', v_who ->> 'name', 'staffId', v_who ->> 'staffId') end) else x.value end order by x.ordinality)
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

-- p: { id, forDay, forTime, kind: 'mismatch' | 'noshow', note }.
create or replace function public.svc_portal_visit_report(p_ref uuid, p_epoch integer, p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_a tenant_portal_access%rowtype := public.portal_me(p_ref, p_epoch, true);
  v_list jsonb;
  v_m jsonb;
  v_reports jsonb;
  v_who jsonb;
  v_kind text := coalesce(p ->> 'kind', '');
  v_note text := btrim(coalesce(p ->> 'note', ''));
  v_now timestamptz := now();
  v_at text := to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  v_key text := substr(replace(gen_random_uuid()::text, '-', ''), 1, 12);
  v_name text;
  v_did text;
begin
  if v_kind not in ('mismatch', 'noshow') or length(v_note) > 500 then raise exception 'invalid_visit'; end if;
  perform 1 from workspace_sections where company_id = v_a.company_id and section in ('activity', 'maintenance') order by section for update;
  select coalesce(data -> 'maintenance', '[]'::jsonb) into v_list from workspace_sections where company_id = v_a.company_id and section = 'maintenance';
  select m into v_m from jsonb_array_elements(coalesce(v_list, '[]'::jsonb)) m where m ->> 'id' = p ->> 'id' and m ->> 'reportedByTenant' = v_a.tenant_id limit 1;
  if v_m is null then raise exception 'not_found'; end if;
  if v_m ->> 'status' = 'resolved' or coalesce(v_m ->> 'scheduledFor', '') = ''
     or left(v_m ->> 'scheduledFor', 10) <> coalesce(p ->> 'forDay', '') or coalesce(v_m ->> 'visitTime', '') <> coalesce(p ->> 'forTime', '') then
    raise exception 'visit_changed';
  end if;
  -- No one can have missed a visit that is still to come.
  if v_kind = 'noshow' and left(v_m ->> 'scheduledFor', 10) > to_char(current_date, 'YYYY-MM-DD') then raise exception 'invalid_visit'; end if;
  v_reports := case when jsonb_typeof(v_m -> 'visitReports') = 'array' then v_m -> 'visitReports' else '[]'::jsonb end;
  if exists (select 1 from jsonb_array_elements(v_reports) r where r ->> 'kind' = v_kind and r ->> 'forDay' = p ->> 'forDay' and r ->> 'forTime' = coalesce(p ->> 'forTime', '') and r ->> 'handledAt' is null) then
    raise exception 'already_reported';
  end if;
  v_who := public.portal_visitor(v_a.company_id, v_m);
  v_reports := jsonb_build_array(jsonb_build_object('id', v_key, 'kind', v_kind, 'forDay', p ->> 'forDay', 'forTime', coalesce(p ->> 'forTime', ''),
    'who', coalesce(v_who ->> 'name', ''), 'staffId', coalesce(v_who ->> 'staffId', ''), 'note', v_note, 'at', v_at, 'handledAt', null)) || v_reports;
  select jsonb_agg(x.value order by x.ordinality) into v_reports from jsonb_array_elements(v_reports) with ordinality x where x.ordinality <= 10;

  update workspace_sections set version = version + 1, updated_at = v_now, updated_by = null, data = jsonb_set(data, '{maintenance}', (
    select jsonb_agg(case when x.value ->> 'id' = v_m ->> 'id' then x.value || jsonb_build_object('visitReports', v_reports)
      || case when v_kind = 'mismatch' and x.value #>> '{visitReply,answer}' = 'enter' then '{"visitReply":null}'::jsonb else '{}'::jsonb end else x.value end order by x.ordinality)
    from jsonb_array_elements(v_list) with ordinality x))
  where company_id = v_a.company_id and section = 'maintenance';

  v_name := left(public.portal_tenant(v_a.company_id, v_a.tenant_id) ->> 'name', 200);
  v_did := case v_kind when 'mismatch' then 'Tenant says the name or ID didn’t match' else 'Tenant says no one came for the repair' end;
  update workspace_sections set version = version + 1, updated_at = v_now, updated_by = null, data = data || jsonb_build_object(
    'activities', jsonb_build_array(jsonb_build_object('id', 'act-visit-' || v_key, 'type', 'maintenance', 'organisationId', v_a.company_id, 'propertyId', v_m ->> 'propertyId',
      'unitId', v_m ->> 'unitId', 'at', v_at, 'title', v_did, 'detail', v_m ->> 'title', 'actor', v_name)) || coalesce(data -> 'activities', '[]'::jsonb),
    'auditLog', jsonb_build_array(jsonb_build_object('id', 'aud-visit-' || v_key, 'organisationId', v_a.company_id, 'at', v_at, 'actorId', null, 'actor', v_name || ' (tenant)', 'actorRole', null,
      'channel', 'portal', 'action', 'maintenance.visit_reported', 'entity', 'maintenance', 'entityId', v_m ->> 'id', 'reference', '',
      'summary', v_did || ' (visit on ' || (p ->> 'forDay') || coalesce(', ' || (v_who ->> 'name'), '') || coalesce(', ' || (v_who ->> 'staffId'), '') || '): ' || (v_m ->> 'title')))
      || (select coalesce(jsonb_agg(x.value order by x.ordinality), '[]'::jsonb) from jsonb_array_elements(coalesce(data -> 'auditLog', '[]'::jsonb)) with ordinality x where x.ordinality < 4000))
  where company_id = v_a.company_id and section = 'activity';
  update workspaces set version = version + 1, updated_at = v_now, updated_by = null where company_id = v_a.company_id;
  return jsonb_build_object('ok', true);
end $$;

-- As in 0032, with who is coming and the tenant's reports among the hidden details.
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
      d := jsonb_set(d, '{maintenance}', public.blank_fields(d -> 'maintenance', '{"title":"","description":"","vendor":null,"costEstimate":null,"actualCost":null,"visitReply":null,"assigneeId":null,"visitReports":null}'));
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

revoke execute on function public.fill_staff_ids(), public.portal_visitor(uuid, jsonb), public.section_view(text, jsonb, jsonb, jsonb), public.svc_portal_repairs(uuid, integer),
  public.svc_portal_visit(uuid, integer, jsonb), public.svc_portal_visit_report(uuid, integer, jsonb) from public, anon, authenticated;
grant execute on function public.svc_portal_repairs(uuid, integer), public.svc_portal_visit(uuid, integer, jsonb), public.svc_portal_visit_report(uuid, integer, jsonb) to service_role;

insert into public.fie_migrations (name) values ('0033_visit_staff');

commit;

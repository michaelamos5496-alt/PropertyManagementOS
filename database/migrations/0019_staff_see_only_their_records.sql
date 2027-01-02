-- =============================================================================
-- FIE 0019: staff are only sent the records they may see
--
-- Before: the server sent every active member the company's whole tenant list
-- (and every property, request and activity), and the app hid what the
-- person's role or properties shouldn't show.
-- Now the server leaves those records out:
--
--   1. Property clearance ("assigned" people): only records at their
--      properties. Tenants: those with a lease there, plus (for people who
--      manage tenants or leases) tenants who have no lease yet.
--   2. Job role / personal access:
--        - tenants "none": names only, no contact or ID details
--        - ID numbers: only people who manage tenants, or see leases or money
--        - lease rent, deposits and notes: only people who see leases or money
--        - maintenance "none": which units are held, not the request itself
--        - activity and audit entries about money or leases: as above
--   3. Saving: a browser saves a whole section. For someone who was sent only
--      part of it, their changes are merged into the full section, so records
--      and details they weren't sent are never lost or overwritten.
--   4. Each load carries a key for what the person could see ("view"); a save
--      made under different access is refused, so they reload first.
--   5. Browsers may read workspace_sections directly only if they see all.
--
-- People with full access (e.g. CEO, Portfolio manager, Accounts,
-- Administration with FIE's default access) load and save exactly as before.
-- Existing data: nothing changes.
--
-- Deploy the app that sends the key BEFORE running this. Older open pages of
-- restricted staff are asked to reload when they save.
-- =============================================================================

begin;

-- 1. What the signed-in person may see ---------------------------------------

create or replace function public.my_view(p_company uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_me company_members%rowtype := public.my_member(p_company);
  v_team jsonb;
  v_rec jsonb;
  v_assigned boolean;
  v_ids jsonb := '[]'::jsonb;
  v_p integer; v_t integer; v_l integer; v_m integer; v_f integer;
  v_out jsonb;
begin
  if v_me.user_id is null then return null; end if;
  v_p := public.member_level(p_company, v_me.user_id, v_me.role, 'properties');
  v_t := public.member_level(p_company, v_me.user_id, v_me.role, 'tenants');
  v_l := public.member_level(p_company, v_me.user_id, v_me.role, 'leases');
  v_m := public.member_level(p_company, v_me.user_id, v_me.role, 'maintenance');
  v_f := public.member_level(p_company, v_me.user_id, v_me.role, 'finance');
  v_team := coalesce(public.workspace_doc(p_company, array['team']) -> 'team', '[]'::jsonb);
  select t.value into v_rec from jsonb_array_elements(v_team) t where t.value ->> 'userId' = v_me.user_id::text limit 1;
  if v_rec is null and coalesce(v_me.email, '') <> '' then
    select t.value into v_rec from jsonb_array_elements(v_team) t
    where coalesce(t.value ->> 'userId', '') = '' and lower(t.value ->> 'email') = lower(v_me.email) limit 1;
  end if;
  -- Not in the team list yet: the job role's usual clearance.
  v_assigned := v_me.role not in ('owner', 'manager')
    and coalesce(v_rec ->> 'scope', case when v_me.role = 'facility_officer' then 'assigned' else 'all' end) = 'assigned';
  if v_assigned and jsonb_typeof(v_rec -> 'propertyIds') = 'array' then
    select coalesce(jsonb_agg(distinct x order by x), '[]'::jsonb) into v_ids from jsonb_array_elements_text(v_rec -> 'propertyIds') x;
  end if;
  v_out := jsonb_build_object('properties', v_p, 'tenants', v_t, 'leases', v_l, 'maintenance', v_m, 'finance', v_f,
    'assigned', v_assigned, 'ids', v_ids);
  return v_out || jsonb_build_object(
    'key', md5(v_out::text),
    'restricted', v_assigned or v_p < 1 or v_t < 1 or v_m < 1 or greatest(v_l, v_f) < 1);
end $$;

create or replace function public.sees_everything(p_company uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(not (public.my_view(p_company) ->> 'restricted')::boolean, false);
$$;

-- 2. One section, as that person may see it ----------------------------------

-- Records of a list whose p_field (a property id) is in p_ids; with
-- p_blank_ok, also records that belong to no property.
create or replace function public.at_properties(p_list jsonb, p_field text, p_ids jsonb, p_blank_ok boolean default false)
returns jsonb language sql immutable as $$
  select coalesce(jsonb_agg(r.value order by r.ordinality), '[]'::jsonb)
  from jsonb_array_elements(coalesce(p_list, '[]'::jsonb)) with ordinality r
  where p_ids ? coalesce(r.value ->> p_field, '') or (p_blank_ok and coalesce(r.value ->> p_field, '') = '');
$$;

-- Blank some fields of every record (only the ones a record has).
create or replace function public.blank_fields(p_list jsonb, p_blank jsonb)
returns jsonb language sql immutable as $$
  select coalesce(jsonb_agg(
    r.value || coalesce((select jsonb_object_agg(b.key, b.value) from jsonb_each(p_blank) b where r.value ? b.key), '{}'::jsonb)
    order by r.ordinality), '[]'::jsonb)
  from jsonb_array_elements(coalesce(p_list, '[]'::jsonb)) with ordinality r;
$$;

-- p_finance: the finance section as the person sees it (used for 'activity').
-- Apart from the audit trail, what is shown depends only on this section and
-- p_view, so it is the same at load and at save.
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

-- 3. Saving: merge what they changed into the full section -------------------

-- p_old: the full list; p_seen: the part they were sent; p_new: what they
-- saved. Raises 'outside_clearance' if they try to change a hidden record.
create or replace function public.merge_list(p_old jsonb, p_seen jsonb, p_new jsonb, p_append_only boolean default false)
returns jsonb language plpgsql immutable set search_path = public as $$
declare v_out jsonb;
begin
  if exists (
    select 1 from jsonb_array_elements(p_new) n
    join jsonb_array_elements(p_old) o on o.value ->> 'id' = n.value ->> 'id'
    where n.value is distinct from o.value
      and (p_append_only or not exists (select 1 from jsonb_array_elements(p_seen) s where s.value ->> 'id' = n.value ->> 'id'))
  ) then
    raise exception '%', case when p_append_only then 'audit_locked' else 'outside_clearance' end;
  end if;
  with o as (select value v, ordinality n, value ->> 'id' id from jsonb_array_elements(p_old) with ordinality),
       s as (select distinct on (value ->> 'id') value v, value ->> 'id' id from jsonb_array_elements(p_seen)),
       w as (select distinct on (coalesce(value ->> 'id', '#' || ordinality)) value v, ordinality n, value ->> 'id' id
             from jsonb_array_elements(p_new) with ordinality order by coalesce(value ->> 'id', '#' || ordinality), ordinality),
       first_known as (select min(w.n) n from w join o on o.id = w.id),
       kept as (
         select 1 grp, o.n, case
           when w.id is null or s.id is null or w.v = s.v then o.v
           else (
             -- Field by field: unchanged from what they were sent = keep ours.
             select coalesce(jsonb_object_agg(k, case when (w.v -> k) is not distinct from (s.v -> k) then o.v -> k else w.v -> k end), '{}'::jsonb)
             from (select jsonb_object_keys(w.v) k union select jsonb_object_keys(o.v)) f
             where w.v ? k or not (s.v ? k)) end v
         from o left join s on s.id = o.id left join w on w.id = o.id
         where s.id is null or w.id is not null or p_append_only),
       added as (
         select case when w.n < coalesce((select n from first_known), 0) or p_append_only then 0 else 2 end grp, w.n, w.v
         from w where w.id is null or not exists (select 1 from o where o.id = w.id))
  select coalesce(jsonb_agg(x.v order by x.grp, x.n), '[]'::jsonb) into v_out from (select * from kept union all select * from added) x;
  return v_out;
end $$;

create or replace function public.merge_section(p_section text, p_old jsonb, p_new jsonb, p_view jsonb)
returns jsonb language plpgsql immutable set search_path = public as $$
declare
  v_seen jsonb := public.section_view(p_section, p_old, p_view);
  v_out jsonb := coalesce(p_old, '{}'::jsonb);
  v_key text;
  v_value jsonb;
begin
  for v_key, v_value in select key, value from jsonb_each(p_new) loop
    if jsonb_typeof(v_value) = 'array' and jsonb_typeof(coalesce(p_old -> v_key, '[]'::jsonb)) = 'array' then
      v_value := public.merge_list(coalesce(p_old -> v_key, '[]'::jsonb), coalesce(v_seen -> v_key, '[]'::jsonb), v_value, v_key = 'auditLog');
      if v_key = 'auditLog' and jsonb_array_length(v_value) > 4000 then
        select jsonb_agg(a.value order by a.ordinality) into v_value from jsonb_array_elements(v_value) with ordinality a where a.ordinality <= 4000;
      end if;
    elsif jsonb_typeof(p_old -> v_key) = 'array' then
      raise exception 'invalid_workspace' using hint = p_section;
    end if;
    v_out := v_out || jsonb_build_object(v_key, v_value);
  end loop;

  if p_section = 'tenancy' then
    -- Deleting a tenant who also has a lease they can't see: keep the tenant.
    v_out := jsonb_set(v_out, '{tenants}', coalesce(v_out -> 'tenants', '[]'::jsonb) || (
      select coalesce(jsonb_agg(t.value), '[]'::jsonb) from jsonb_array_elements(coalesce(p_old -> 'tenants', '[]'::jsonb)) t
      where not exists (select 1 from jsonb_array_elements(coalesce(v_out -> 'tenants', '[]'::jsonb)) x where x.value ->> 'id' = t.value ->> 'id')
        and exists (select 1 from jsonb_array_elements(coalesce(v_out -> 'leases', '[]'::jsonb)) l where l.value ->> 'tenantId' = t.value ->> 'id')));
    -- A lease can't be used to reach a tenant they weren't shown.
    if exists (
      select 1 from public.changed_elements(p_old -> 'leases', v_out -> 'leases') l
      where exists (select 1 from jsonb_array_elements(coalesce(p_old -> 'tenants', '[]'::jsonb)) t where t.value ->> 'id' = l ->> 'tenantId')
        and not exists (select 1 from jsonb_array_elements(coalesce(v_seen -> 'tenants', '[]'::jsonb)) t where t.value ->> 'id' = l ->> 'tenantId')
    ) then raise exception 'outside_clearance' using hint = p_section; end if;
  end if;

  -- Nothing may be added, changed or moved outside their properties.
  if (p_view ->> 'assigned')::boolean and p_section in ('tenancy', 'finance', 'maintenance') then
    for v_key in select key from jsonb_each(p_new) where jsonb_typeof(value) = 'array' loop
      if exists (select 1 from public.changed_elements(p_old -> v_key, v_out -> v_key) c
                 where coalesce(c ->> 'propertyId', '') <> '' and not ((p_view -> 'ids') ? (c ->> 'propertyId'))) then
        raise exception 'outside_clearance' using hint = p_section;
      end if;
    end loop;
  end if;
  return v_out;
end $$;

-- 4. Loading and saving ------------------------------------------------------

create or replace function public.load_workspace(p_company uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_me company_members%rowtype := public.my_member(p_company);
  v_view jsonb;
  v_readable text[];
  v_manages boolean;
  v_data jsonb;
  v_finance jsonb;
begin
  if v_me.user_id is null then raise exception 'no_access'; end if;
  v_manages := public.authority_rank(v_me.authority) >= 2;
  v_view := public.my_view(p_company);
  select array_agg(s) into v_readable
  from unnest(array['settings', 'structure', 'tenancy', 'finance', 'maintenance', 'team', 'activity']) s
  where public.can_read_section(p_company, s);
  if (v_view ->> 'restricted')::boolean then
    if 'finance' = any(v_readable) then
      select public.section_view('finance', ws.data, v_view) into v_finance from workspace_sections ws where ws.company_id = p_company and ws.section = 'finance';
    end if;
    select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb) into v_data
    from workspace_sections ws, jsonb_each(case when ws.section = 'finance' then v_finance else public.section_view(ws.section, ws.data, v_view, v_finance) end) e
    where ws.company_id = p_company and ws.section = any(v_readable);
  else
    v_data := public.workspace_doc(p_company, v_readable);
  end if;
  return (
    select jsonb_build_object(
      'company', jsonb_build_object('id', c.id, 'name', c.name, 'city', c.city, 'currency', c.currency, 'isDemo', c.is_demo),
      'role', v_me.role,
      'authority', v_me.authority,
      'version', w.version,
      'updatedAt', w.updated_at,
      'readable', to_jsonb(v_readable),
      'view', v_view ->> 'key',
      'sections', (select jsonb_object_agg(ws.section, ws.version) from workspace_sections ws where ws.company_id = c.id and ws.section = any(v_readable)),
      'data', v_data,
      'members', (select coalesce(jsonb_agg(jsonb_build_object(
          'userId', m.user_id, 'email', m.email, 'name', m.display_name, 'role', m.role, 'authority', m.authority,
          'status', m.status, 'signIn', m.sign_in, 'pinSet', m.pin_set, 'department', m.department, 'phone', m.phone,
          'locked', m.locked_until is not null and m.locked_until > now())), '[]'::jsonb)
        from company_members m where m.company_id = c.id),
      'invites', (select coalesce(jsonb_agg(jsonb_build_object('email', i.email, 'role', i.role, 'authority', i.authority, 'invitedAt', i.invited_at)), '[]'::jsonb)
        from company_invites i where i.company_id = c.id and v_manages)
    )
    from companies c join workspaces w on w.company_id = c.id
    where c.id = p_company
  );
end $$;

-- As in 0003, plus: p_versions may carry "_view" (the key from load_workspace),
-- and a restricted person's sections are merged into the full ones.
create or replace function public.save_sections(p_company uuid, p_sections jsonb, p_versions jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_me company_members%rowtype := public.my_member(p_company);
  v_view jsonb;
  v_restricted boolean;
  v_key text;
  v_value jsonb;
  v_final jsonb := '{}'::jsonb;
  v_old workspace_sections%rowtype;
  v_problem text;
  v_demo boolean;
  v_company_version integer;
  v_out jsonb := '{}'::jsonb;
begin
  if v_me.user_id is null then raise exception 'no_access'; end if;
  if jsonb_typeof(p_sections) is distinct from 'object' or p_sections = '{}'::jsonb then raise exception 'invalid_workspace'; end if;
  if pg_column_size(p_sections) > 8 * 1024 * 1024 then raise exception 'workspace_too_large'; end if;

  -- Lock the sections being written, in a fixed order (no deadlocks).
  perform 1 from workspace_sections ws where ws.company_id = p_company and ws.section in (select jsonb_object_keys(p_sections)) order by ws.section for update;
  v_view := public.my_view(p_company);
  v_restricted := (v_view ->> 'restricted')::boolean;

  for v_key, v_value in select key, value from jsonb_each(p_sections) order by key loop
    if v_key not in ('settings', 'structure', 'tenancy', 'finance', 'maintenance', 'team', 'activity') then raise exception 'invalid_section'; end if;
    if jsonb_typeof(v_value) is distinct from 'object' then raise exception 'invalid_workspace'; end if;
    if exists (select 1 from jsonb_object_keys(v_value) k where public.section_of(k) <> v_key) then
      raise exception 'invalid_workspace' using hint = v_key;
    end if;
    select * into v_old from workspace_sections where company_id = p_company and section = v_key;
    if v_old.company_id is null then raise exception 'no_access'; end if;
    -- Permission first, so a refused section never reveals its version.
    v_problem := public.section_write_problem(p_company, v_key, v_old.data, case when v_restricted then v_old.data else v_value end);
    if v_problem is not null then raise exception '%', v_problem using hint = v_key; end if;
    if v_old.version is distinct from (p_versions ->> v_key)::integer then raise exception 'workspace_conflict' using hint = v_key; end if;
    -- Their access changed since they loaded: what they hold is not what
    -- they'd be sent now, so it can't be compared. They reload first.
    if p_versions ? '_view' and p_versions ->> '_view' is distinct from v_view ->> 'key' then raise exception 'workspace_conflict' using hint = v_key; end if;
    if v_restricted then
      if not (p_versions ? '_view') then raise exception 'app_updated'; end if;
      if v_key in ('structure', 'tenancy', 'finance', 'maintenance', 'activity') then
        v_value := public.merge_section(v_key, v_old.data, v_value, v_view);
      end if;
      v_problem := public.section_write_problem(p_company, v_key, v_old.data, v_value);
      if v_problem is not null then raise exception '%', v_problem using hint = v_key; end if;
    end if;
    v_final := v_final || jsonb_build_object(v_key, v_value);
  end loop;

  -- Restore point at most every 6 hours (not for demo companies).
  select is_demo into v_demo from companies where id = p_company;
  if not v_demo and (select version from workspaces where company_id = p_company) > 0 and not exists (
    select 1 from workspace_backups b where b.company_id = p_company and b.taken_at > now() - interval '6 hours'
  ) then
    insert into workspace_backups (company_id, version, data, reason)
    select p_company, w.version, public.workspace_doc(p_company), 'automatic' from workspaces w where w.company_id = p_company;
    delete from workspace_backups b where b.company_id = p_company and b.reason = 'automatic' and b.taken_at < now() - interval '30 days';
  end if;

  for v_key, v_value in select key, value from jsonb_each(v_final) loop
    update workspace_sections set data = v_value, version = version + 1, updated_at = now(), updated_by = auth.uid()
    where company_id = p_company and section = v_key;
    v_out := v_out || jsonb_build_object(v_key, (p_versions ->> v_key)::integer + 1);
  end loop;
  update workspaces set version = version + 1, updated_at = now(), updated_by = auth.uid()
  where company_id = p_company returning version into v_company_version;
  return jsonb_build_object('version', v_company_version, 'sections', v_out);
end $$;

-- 5. No way around it --------------------------------------------------------

drop policy if exists sections_select on public.workspace_sections;
create policy sections_select on public.workspace_sections for select
  using (public.can_read_section(company_id, section) and public.sees_everything(company_id));

revoke execute on function public.my_view(uuid), public.at_properties(jsonb, text, jsonb, boolean), public.blank_fields(jsonb, jsonb),
  public.section_view(text, jsonb, jsonb, jsonb), public.merge_list(jsonb, jsonb, jsonb, boolean),
  public.merge_section(text, jsonb, jsonb, jsonb), public.sees_everything(uuid) from public, anon, authenticated;
-- The policy above runs as the person reading, so they need this one (it only says yes or no).
grant execute on function public.sees_everything(uuid) to authenticated;
-- Unchanged: who may call load_workspace and save_sections.

insert into public.fie_migrations (name) values ('0019_staff_see_only_their_records');

commit;

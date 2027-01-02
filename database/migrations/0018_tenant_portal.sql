-- =============================================================================
-- FIE — migration 0018: the tenant portal (view only).
--
-- Run once per Supabase project, after 0017, in the SQL editor with the role
-- selector on "postgres". All or nothing. Take a backup first.
--
-- What it does
--   1. One new table, tenant_portal_access: which tenants may open the portal,
--      the hash of their PIN and of their one-time link code, and lockouts.
--      Row Level Security is on with NO policies and no grants to browsers:
--      only FIE's server (api/portal.js, service role) can touch it.
--   2. Functions for that server only (svc_portal_*):
--        status / invite / off   a staff member who manages tenants or leases,
--                                within their property clearance;
--        info / setup / signin   the tenant's link, PIN and lockout;
--        data                    ONE tenant's own home, charges, payments and
--                                deposit, picked field by field. Never notes,
--                                ID numbers, other tenants or staff records.
--   Tenants are not FIE users: no account, no company membership, and so no
--   way to reach any table directly.
--
-- Existing data: nothing is changed or removed.
-- =============================================================================

begin;

create table public.tenant_portal_access (
  company_id      uuid not null references public.companies(id) on delete cascade,
  tenant_id       text not null check (char_length(tenant_id) between 1 and 200),
  ref             uuid not null unique default gen_random_uuid(),
  enabled         boolean not null default true,
  epoch           integer not null default 1,      -- goes up to end every session
  pin_hash        text,
  code_hash       text,
  code_expires    timestamptz,
  code_attempts   integer not null default 0,
  failed_attempts integer not null default 0,
  lock_count      integer not null default 0,
  locked_until    timestamptz,
  created_at      timestamptz not null default now(),
  created_by      uuid references auth.users(id) on delete set null,
  last_seen       timestamptz,
  primary key (company_id, tenant_id)
);
alter table public.tenant_portal_access enable row level security;
revoke all on public.tenant_portal_access from public, anon, authenticated;
grant select, insert, update, delete on public.tenant_portal_access to service_role;

-- The tenant's record, if the company is open and they are not archived.
create or replace function public.portal_tenant(p_company uuid, p_tenant text)
returns jsonb language sql stable security definer set search_path = public as $$
  select t.value
  from companies c
  join workspace_sections ws on ws.company_id = c.id and ws.section = 'tenancy'
  cross join lateral jsonb_array_elements(coalesce(ws.data -> 'tenants', '[]'::jsonb)) t
  where c.id = p_company and c.status = 'active' and not c.is_demo
    and (c.trial_until is null or c.trial_until > now())
    and t.value ->> 'id' = p_tenant and coalesce(t.value ->> 'archivedAt', '') = ''
  limit 1;
$$;

-- Why may this staff member NOT manage this tenant's portal access (or null).
create or replace function public.portal_staff_problem(p_company uuid, p_actor uuid, p_tenant text)
returns text language plpgsql stable security definer set search_path = public as $$
declare
  v_me company_members%rowtype;
  v_member jsonb;
begin
  select * into v_me from company_members where company_id = p_company and user_id = p_actor and status = 'active';
  if v_me.user_id is null then return 'no_access'; end if;
  if greatest(public.member_level(p_company, p_actor, v_me.role, 'tenants'), public.member_level(p_company, p_actor, v_me.role, 'leases')) < 2 then
    return 'no_access';
  end if;
  if public.portal_tenant(p_company, p_tenant) is null then return 'not_found'; end if;
  select t.value into v_member from jsonb_array_elements(coalesce(public.workspace_doc(p_company, array['team']) -> 'team', '[]'::jsonb)) t
  where t.value ->> 'userId' = p_actor::text limit 1;
  if coalesce(v_member ->> 'scope', '') = 'assigned' and v_me.role not in ('owner', 'manager') and not exists (
    select 1 from jsonb_array_elements(coalesce(public.workspace_doc(p_company, array['tenancy']) -> 'leases', '[]'::jsonb)) l
    where l.value ->> 'tenantId' = p_tenant and coalesce(v_member -> 'propertyIds', '[]'::jsonb) ? (l.value ->> 'propertyId')
  ) then return 'outside_clearance'; end if;
  return null;
end $$;

create or replace function public.svc_portal_status(p_company uuid, p_actor uuid, p_tenant text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_problem text := public.portal_staff_problem(p_company, p_actor, p_tenant); v_a tenant_portal_access%rowtype;
begin
  if v_problem is not null then raise exception '%', v_problem; end if;
  select * into v_a from tenant_portal_access where company_id = p_company and tenant_id = p_tenant;
  return jsonb_build_object('state', case
      when v_a.ref is null or not v_a.enabled then 'off'
      when v_a.locked_until > now() then 'locked'
      when v_a.pin_hash is not null then 'active'
      when v_a.code_expires < now() then 'expired'
      else 'invited' end, 'lastSeen', v_a.last_seen);
end $$;

-- A new link: older links, the old PIN and every open session stop working.
create or replace function public.svc_portal_invite(p_company uuid, p_actor uuid, p_tenant text, p_ref uuid, p_code_hash text, p_expires timestamptz)
returns void language plpgsql security definer set search_path = public as $$
declare v_problem text := public.portal_staff_problem(p_company, p_actor, p_tenant);
begin
  if v_problem is not null then raise exception '%', v_problem; end if;
  insert into tenant_portal_access (company_id, tenant_id, ref, code_hash, code_expires, created_by)
  values (p_company, p_tenant, p_ref, p_code_hash, p_expires, p_actor)
  on conflict (company_id, tenant_id) do update set
    ref = excluded.ref, code_hash = excluded.code_hash, code_expires = excluded.code_expires, created_by = excluded.created_by,
    enabled = true, epoch = tenant_portal_access.epoch + 1, pin_hash = null, code_attempts = 0, failed_attempts = 0, lock_count = 0, locked_until = null;
  perform public.audit_admin(p_company, p_actor, 'tenant.portal_link', left(public.portal_tenant(p_company, p_tenant) ->> 'name', 200));
end $$;

create or replace function public.svc_portal_off(p_company uuid, p_actor uuid, p_tenant text)
returns void language plpgsql security definer set search_path = public as $$
declare v_problem text := public.portal_staff_problem(p_company, p_actor, p_tenant);
begin
  if v_problem is not null then raise exception '%', v_problem; end if;
  update tenant_portal_access set enabled = false, epoch = epoch + 1, pin_hash = null, code_hash = null
  where company_id = p_company and tenant_id = p_tenant;
  perform public.audit_admin(p_company, p_actor, 'tenant.portal_off', left(public.portal_tenant(p_company, p_tenant) ->> 'name', 200));
end $$;

-- Who a link is for: the company's name and a first name. Nothing else.
create or replace function public.svc_portal_info(p_ref uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('company', c.name, 'name', split_part(btrim(coalesce(nullif(t ->> 'contactName', ''), t ->> 'name')), ' ', 1), 'needsSetup', a.pin_hash is null)
  from tenant_portal_access a join companies c on c.id = a.company_id, lateral public.portal_tenant(a.company_id, a.tenant_id) t
  where a.ref = p_ref and a.enabled and t is not null;
$$;

-- First opening: the one-time code, then the PIN's hash. Five wrong codes end the link.
create or replace function public.svc_portal_setup(p_ref uuid, p_code_hash text, p_pin_hash text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_a tenant_portal_access%rowtype;
begin
  select * into v_a from tenant_portal_access where ref = p_ref and enabled for update;
  if v_a.ref is null or v_a.code_hash is null or public.portal_tenant(v_a.company_id, v_a.tenant_id) is null then return jsonb_build_object('ok', false, 'reason', 'invalid_code'); end if;
  if v_a.code_expires < now() then return jsonb_build_object('ok', false, 'reason', 'code_expired'); end if;
  if v_a.code_attempts >= 5 then return jsonb_build_object('ok', false, 'reason', 'code_blocked'); end if;
  if v_a.code_hash <> p_code_hash then
    update tenant_portal_access set code_attempts = code_attempts + 1 where ref = p_ref;
    return jsonb_build_object('ok', false, 'reason', 'invalid_code');
  end if;
  update tenant_portal_access set pin_hash = p_pin_hash, code_hash = null, failed_attempts = 0, lock_count = 0, locked_until = null where ref = p_ref;
  perform public.audit_admin(v_a.company_id, null, 'tenant.portal_joined', left(public.portal_tenant(v_a.company_id, v_a.tenant_id) ->> 'name', 200));
  return jsonb_build_object('ok', true, 'epoch', v_a.epoch);
end $$;

-- A PIN attempt is counted BEFORE it is checked, so guesses sent at the same
-- moment can't slip past the limit. Five wrong: 15 minutes. The third lock in
-- a row stays until staff send a new link.
create or replace function public.svc_portal_attempt(p_ref uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_a tenant_portal_access%rowtype;
begin
  select * into v_a from tenant_portal_access where ref = p_ref and enabled for update;
  if v_a.ref is null or public.portal_tenant(v_a.company_id, v_a.tenant_id) is null then return null; end if;
  if v_a.pin_hash is null then return jsonb_build_object('needsSetup', true); end if;
  if v_a.locked_until > now() then
    return jsonb_build_object('locked', true, 'until', case when v_a.locked_until <> 'infinity' then v_a.locked_until end);
  end if;
  v_a.failed_attempts := v_a.failed_attempts + 1;
  if v_a.failed_attempts >= 5 then
    update tenant_portal_access set failed_attempts = 0, lock_count = lock_count + 1,
      locked_until = case when v_a.lock_count + 1 >= 3 then 'infinity'::timestamptz else now() + interval '15 minutes' end where ref = p_ref;
  else
    update tenant_portal_access set failed_attempts = v_a.failed_attempts where ref = p_ref;
  end if;
  return jsonb_build_object('pinHash', v_a.pin_hash, 'epoch', v_a.epoch, 'attemptsLeft', 5 - v_a.failed_attempts);
end $$;

create or replace function public.svc_portal_signed_in(p_ref uuid, p_epoch integer)
returns void language sql security definer set search_path = public as $$
  update tenant_portal_access set failed_attempts = 0, lock_count = 0, locked_until = null where ref = p_ref and epoch = p_epoch and enabled;
$$;

-- Everything the portal shows, for one tenant, field by field.
create or replace function public.svc_portal_data(p_ref uuid, p_epoch integer)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_a tenant_portal_access%rowtype;
  v_t jsonb; v_org jsonb; v_s jsonb; v_y jsonb; v_f jsonb; v_c companies%rowtype;
begin
  select * into v_a from tenant_portal_access where ref = p_ref and epoch = p_epoch and enabled and pin_hash is not null;
  if v_a.ref is null then return null; end if;
  v_t := public.portal_tenant(v_a.company_id, v_a.tenant_id);
  if v_t is null then return null; end if;
  update tenant_portal_access set last_seen = now() where ref = p_ref and (last_seen is null or last_seen < now() - interval '5 minutes');
  select * into v_c from companies where id = v_a.company_id;
  v_org := coalesce(public.workspace_doc(v_a.company_id, array['settings']) #> '{organisations,0}', '{}'::jsonb);
  v_s := public.workspace_doc(v_a.company_id, array['structure']);
  v_y := public.workspace_doc(v_a.company_id, array['tenancy']);
  v_f := public.workspace_doc(v_a.company_id, array['finance']);
  return jsonb_build_object(
    'company', jsonb_build_object('name', v_c.name, 'currency', v_c.currency, 'phone', v_org ->> 'phone', 'email', v_org ->> 'email', 'address', v_org ->> 'address',
      'logo', case when v_org ->> 'logo' like 'data:image/%' then v_org ->> 'logo' end),
    'tenant', jsonb_build_object('name', v_t ->> 'name', 'contactName', v_t ->> 'contactName', 'type', v_t ->> 'type'),
    'leases', coalesce((select jsonb_agg(jsonb_build_object(
        'id', l ->> 'id', 'reference', l ->> 'reference', 'startDate', l ->> 'startDate', 'endDate', l ->> 'endDate', 'terminatedOn', l ->> 'terminatedOn',
        'rent', l -> 'rent', 'rentFrequency', l ->> 'rentFrequency', 'unit', u ->> 'label', 'property', p ->> 'name', 'area', p ->> 'area', 'city', p ->> 'city') order by l ->> 'startDate' desc)
      from jsonb_array_elements(coalesce(v_y -> 'leases', '[]'::jsonb)) l
      left join lateral (select x as u from jsonb_array_elements(coalesce(v_s -> 'units', '[]'::jsonb)) x where x ->> 'id' = l ->> 'unitId' limit 1) uu on true
      left join lateral (select x as p from jsonb_array_elements(coalesce(v_s -> 'properties', '[]'::jsonb)) x where x ->> 'id' = l ->> 'propertyId' limit 1) pp on true
      where l ->> 'tenantId' = v_a.tenant_id), '[]'::jsonb),
    'charges', coalesce((select jsonb_agg(jsonb_build_object(
        'id', c ->> 'id', 'leaseId', c ->> 'leaseId', 'description', c ->> 'description', 'dueDate', c ->> 'dueDate', 'currency', c ->> 'currency',
        'amountMinor', (c ->> 'amountMinor')::bigint
          + coalesce((select sum((a ->> 'amountMinor')::bigint) from jsonb_array_elements(coalesce(v_f -> 'adjustments', '[]'::jsonb)) a where a ->> 'chargeId' = c ->> 'id'), 0),
        'paidMinor', coalesce((select sum((a ->> 'amountMinor')::bigint) from jsonb_array_elements(coalesce(v_f -> 'allocations', '[]'::jsonb)) a
          where a ->> 'chargeId' = c ->> 'id' and coalesce(a ->> 'releasedAt', '') = ''), 0)) order by c ->> 'dueDate')
      from jsonb_array_elements(coalesce(v_f -> 'charges', '[]'::jsonb)) c
      where c ->> 'tenantId' = v_a.tenant_id and coalesce(c ->> 'cancelledAt', '') = ''), '[]'::jsonb),
    'payments', coalesce((select jsonb_agg(jsonb_build_object(
        'id', p ->> 'id', 'receiptNumber', p ->> 'receiptNumber', 'paidOn', p ->> 'paidOn', 'currency', p ->> 'currency', 'method', p ->> 'method', 'leaseId', p ->> 'leaseId',
        'amountMinor', (p ->> 'amountMinor')::bigint,
        'lines', coalesce((select jsonb_agg(jsonb_build_object('chargeId', a ->> 'chargeId', 'amountMinor', (a ->> 'amountMinor')::bigint))
          from jsonb_array_elements(coalesce(v_f -> 'allocations', '[]'::jsonb)) a where a ->> 'paymentId' = p ->> 'id' and coalesce(a ->> 'releasedAt', '') = ''), '[]'::jsonb))
        order by p ->> 'paidOn' desc, p ->> 'receiptNumber' desc)
      from jsonb_array_elements(coalesce(v_f -> 'payments', '[]'::jsonb)) p
      where p ->> 'tenantId' = v_a.tenant_id and coalesce(p ->> 'status', '') <> 'reversed'), '[]'::jsonb),
    'depositHeldMinor', coalesce((select sum(case when x ->> 'type' = 'receipt' then 1 else -1 end * (x ->> 'amountMinor')::bigint)
      from jsonb_array_elements(coalesce(v_f -> 'deposits', '[]'::jsonb)) d
      join lateral jsonb_array_elements(coalesce(v_f -> 'depositTransactions', '[]'::jsonb)) x on x ->> 'depositId' = d ->> 'id'
      where d ->> 'tenantId' = v_a.tenant_id and coalesce(x ->> 'reversedAt', '') = ''), 0));
end $$;

revoke execute on function public.portal_tenant(uuid, text), public.portal_staff_problem(uuid, uuid, text),
  public.svc_portal_status(uuid, uuid, text), public.svc_portal_invite(uuid, uuid, text, uuid, text, timestamptz), public.svc_portal_off(uuid, uuid, text),
  public.svc_portal_info(uuid), public.svc_portal_setup(uuid, text, text), public.svc_portal_attempt(uuid), public.svc_portal_signed_in(uuid, integer),
  public.svc_portal_data(uuid, integer) from public, anon, authenticated;
grant execute on function
  public.svc_portal_status(uuid, uuid, text), public.svc_portal_invite(uuid, uuid, text, uuid, text, timestamptz), public.svc_portal_off(uuid, uuid, text),
  public.svc_portal_info(uuid), public.svc_portal_setup(uuid, text, text), public.svc_portal_attempt(uuid), public.svc_portal_signed_in(uuid, integer),
  public.svc_portal_data(uuid, integer) to service_role;

insert into public.fie_migrations (name) values ('0018_tenant_portal');

commit;

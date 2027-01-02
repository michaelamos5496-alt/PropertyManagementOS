-- =============================================================================
-- FIE 0023: photos from tenants, and "I have paid" notices
--
--   1. tenant_photos: photos a tenant adds to a repair they reported or to a
--      payment notice, and the tenant's own photo. Small JPEGs (the browser
--      shrinks them first). No browser access; only the functions below.
--   2. payment_notices: a tenant says they have paid (amount, method, sender,
--      transaction ID, reference). It is NOT a payment: the balance changes
--      only when the office has checked the money arrived and records it in
--      FIE as usual. A notice without a transaction ID, reference or sender
--      is flagged to the office.
--   3. Staff: payment_notices_list (finance: view), review_payment_notice
--      (finance: view & change), tenant_photo_list, set_tenant_photo. People
--      limited to some properties: only tenants with a lease there.
--   4. Tenants, through api/portal.js only: svc_portal_extras, _pay,
--      _pay_update, _photo_add, _photo, _photo_remove. Only ever their own.
--
-- How tenants pay (MoMo number, bank account) is kept with the company's
-- details in Settings (organisations[0].payTo), so the existing rule on who
-- may change those applies.
--
-- Existing data: no change. Needs 0021 and 0022.
-- =============================================================================

begin;

create table public.payment_notices (
  id             uuid primary key default gen_random_uuid(),
  company_id     uuid not null references public.companies(id) on delete cascade,
  tenant_id      text not null,
  lease_id       text not null,
  amount_minor   bigint not null check (amount_minor > 0 and amount_minor <= 100000000000),
  currency       text not null,
  method         text not null check (method in ('mobile_money', 'bank_transfer', 'cash', 'other')),
  momo_network   text not null default '' check (momo_network in ('', 'mtn', 'telecel', 'airteltigo')),
  paid_on        date not null,
  sender_name    text not null default '' check (length(sender_name) <= 120),
  sender_number  text not null default '' check (length(sender_number) <= 20),
  transaction_id text not null default '' check (length(transaction_id) <= 60),
  reference      text not null default '' check (length(reference) <= 80),
  note           text not null default '' check (length(note) <= 500),
  status         text not null default 'waiting' check (status in ('waiting', 'asked', 'confirming', 'received', 'refused')),
  office_note    text not null default '' check (length(office_note) <= 500),
  payment_id     text,
  receipt_number text,
  reviewed_by    uuid references auth.users(id) on delete set null,
  reviewed_name  text not null default '',
  reviewed_at    timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create index payment_notices_company on public.payment_notices (company_id, created_at desc);
create index payment_notices_tenant on public.payment_notices (company_id, tenant_id, created_at desc);

create table public.tenant_photos (
  id         uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  tenant_id  text not null,
  kind       text not null check (kind in ('repair', 'payment', 'profile')),
  entity_id  text not null,
  data       bytea not null check (octet_length(data) between 100 and 600000),
  created_at timestamptz not null default now()
);
create index tenant_photos_entity on public.tenant_photos (company_id, kind, entity_id);
create index tenant_photos_tenant on public.tenant_photos (company_id, tenant_id, created_at);
create unique index tenant_photos_profile on public.tenant_photos (company_id, tenant_id) where kind = 'profile';

alter table public.payment_notices enable row level security;
alter table public.tenant_photos enable row level security;
revoke all on public.payment_notices, public.tenant_photos from public, anon, authenticated;
grant select, insert, update, delete on public.payment_notices, public.tenant_photos to service_role;

-- What is missing for the office to find the money. Cash has no transaction ID;
-- its "reference" is who it was given to.
create or replace function public.notice_missing(n public.payment_notices)
returns text[] language sql immutable set search_path = public as $$
  select array_remove(array[
    case when n.method <> 'cash' and n.transaction_id = '' then 'transaction_id' end,
    case when n.reference = '' then 'reference' end,
    case when n.sender_name = '' then 'sender' end], null);
$$;

-- A JPEG sent as base64, or an error.
create or replace function public.photo_bytes(p_data text)
returns bytea language plpgsql immutable set search_path = public as $$
declare v bytea;
begin
  if p_data is null or length(p_data) > 800000 or p_data !~ '^[A-Za-z0-9+/]+={0,2}$' then raise exception 'invalid_photo'; end if;
  begin v := decode(p_data, 'base64'); exception when others then raise exception 'invalid_photo'; end;
  if octet_length(v) not between 100 and 600000 or substring(v from 1 for 3) <> '\xffd8ff'::bytea then raise exception 'invalid_photo'; end if;
  return v;
end $$;

create or replace function public.photo_text(p_data bytea)
returns text language sql immutable set search_path = public as $$ select translate(encode(p_data, 'base64'), E'\n', ''); $$;

-- 3. Staff --------------------------------------------------------------------

-- Everything still to check, and the last 60 dealt with.
create or replace function public.payment_notices_list(p_company uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_view jsonb := public.my_view(p_company); v_level integer;
begin
  if v_view is null then raise exception 'no_access'; end if;
  v_level := coalesce((v_view ->> 'finance')::integer, 0);
  if v_level < 1 then return jsonb_build_object('level', 0, 'notices', '[]'::jsonb); end if;
  return (
    with t as materialized (select * from public.message_tenants(p_company, v_view)),
         n as (select x.*, public.notice_missing(x) missing, t.name, t.portal, row_number() over (partition by x.status in ('received', 'refused') order by x.created_at desc) r
               from payment_notices x join t on t.id = x.tenant_id where x.company_id = p_company)
    select jsonb_build_object('level', v_level, 'notices', coalesce(jsonb_agg(jsonb_build_object(
        'id', n.id, 'tenantId', n.tenant_id, 'tenantName', n.name, 'portal', n.portal, 'leaseId', n.lease_id, 'amountMinor', n.amount_minor, 'currency', n.currency,
        'method', n.method, 'momoNetwork', n.momo_network, 'paidOn', n.paid_on, 'senderName', n.sender_name, 'senderNumber', n.sender_number,
        'transactionId', n.transaction_id, 'reference', n.reference, 'note', n.note, 'status', n.status, 'officeNote', n.office_note,
        'paymentId', n.payment_id, 'receiptNumber', n.receipt_number, 'reviewedName', n.reviewed_name, 'reviewedAt', n.reviewed_at,
        'mine', n.reviewed_by is not distinct from auth.uid(), 'at', n.created_at, 'updatedAt', n.updated_at,
        'missing', to_jsonb(n.missing),
        'photos', (select count(*) from tenant_photos f where f.company_id = p_company and f.kind = 'payment' and f.entity_id = n.id::text)) order by n.created_at desc), '[]'::jsonb))
    from n
    where n.status not in ('received', 'refused') or n.r <= 60);
end $$;

-- p_action: claim     start recording it (so two people can't both record it)
--           release   stop again
--           received  it is recorded: p { paymentId }, which must be this tenant's
--           ask       p { text }: a question to the tenant, also sent as a message
--           refused   p { text }: the money did not arrive
-- claim and received may carry the details as the office confirmed them:
-- { transactionId, reference, senderName }.
create or replace function public.review_payment_notice(p_company uuid, p_id uuid, p_action text, p jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_view jsonb := public.my_view(p_company); n payment_notices%rowtype; v_pay jsonb;
  v_text text := btrim(coalesce(p ->> 'text', '')); v_name text; v_me uuid := auth.uid();
begin
  if v_view is null then raise exception 'no_access'; end if;
  if coalesce((v_view ->> 'finance')::integer, 0) < 2 then raise exception 'no_access'; end if;
  select * into n from payment_notices where id = p_id and company_id = p_company for update;
  if n.id is null or not exists (select 1 from public.message_tenants(p_company, v_view) t where t.id = n.tenant_id) then raise exception 'outside_clearance'; end if;
  v_name := coalesce((public.my_member(p_company)).display_name, '');
  if p_action = 'received' and n.status = 'received' and n.payment_id = p ->> 'paymentId' then return jsonb_build_object('status', 'received'); end if;
  if n.status in ('received', 'refused') then raise exception 'already_reviewed'; end if;
  if n.status = 'confirming' and n.reviewed_by is distinct from v_me and n.reviewed_at > now() - interval '5 minutes' then raise exception 'being_reviewed'; end if;

  if p_action in ('claim', 'received') then
    n.transaction_id := left(btrim(coalesce(p ->> 'transactionId', n.transaction_id)), 60);
    n.reference := left(btrim(coalesce(p ->> 'reference', n.reference)), 80);
    n.sender_name := left(btrim(coalesce(p ->> 'senderName', n.sender_name)), 120);
  end if;
  if p_action = 'claim' then n.status := 'confirming';
  elsif p_action = 'release' then n.status := 'waiting';
  elsif p_action = 'received' then
    select x into v_pay from jsonb_array_elements(coalesce(public.workspace_doc(p_company, array['finance']) -> 'payments', '[]'::jsonb)) x
    where x ->> 'id' = p ->> 'paymentId' and x ->> 'tenantId' = n.tenant_id limit 1;
    if v_pay is null then raise exception 'payment_not_saved'; end if;
    if exists (select 1 from payment_notices o where o.company_id = p_company and o.payment_id = v_pay ->> 'id' and o.id <> n.id) then raise exception 'already_reviewed'; end if;
    n.status := 'received'; n.payment_id := v_pay ->> 'id'; n.receipt_number := v_pay ->> 'receiptNumber'; n.office_note := '';
  elsif p_action in ('ask', 'refused') then
    if length(v_text) not between 3 and 500 then raise exception 'invalid_message'; end if;
    n.status := case p_action when 'ask' then 'asked' else 'refused' end; n.office_note := v_text;
    if p_action = 'ask' then
      insert into tenant_messages (company_id, tenant_id, topic, from_tenant, author_id, author_name, body) values (p_company, n.tenant_id, 'rent', false, v_me, v_name, v_text);
    end if;
  else raise exception 'invalid_request'; end if;

  update payment_notices set status = n.status, office_note = n.office_note, payment_id = n.payment_id, receipt_number = n.receipt_number,
    transaction_id = n.transaction_id, reference = n.reference, sender_name = n.sender_name,
    reviewed_by = v_me, reviewed_name = v_name, reviewed_at = now(), updated_at = now() where id = n.id;
  if p_action in ('received', 'refused') then
    perform public.audit_admin(p_company, v_me, 'payment_notice.' || p_action, n.id::text, jsonb_build_object('tenant', n.tenant_id, 'payment', n.payment_id));
  end if;
  return jsonb_build_object('status', n.status);
end $$;

-- May this person see (1) or change (2) these photos? Null when allowed.
create or replace function public.photo_problem(p_company uuid, p_view jsonb, p_kind text, p_entity text, p_level integer)
returns text language plpgsql stable security definer set search_path = public as $$
declare v_tenant text; v_property text;
begin
  if p_view is null then return 'no_access'; end if;
  if p_kind = 'repair' then
    if coalesce((p_view ->> 'maintenance')::integer, 0) < p_level then return 'no_access'; end if;
    select m ->> 'propertyId' into v_property from jsonb_array_elements(coalesce(public.workspace_doc(p_company, array['maintenance']) -> 'maintenance', '[]'::jsonb)) m where m ->> 'id' = p_entity limit 1;
    if v_property is null or ((p_view ->> 'assigned')::boolean and not (p_view -> 'ids' ? v_property)) then return 'outside_clearance'; end if;
    return null;
  end if;
  if p_kind = 'payment' then
    if coalesce((p_view ->> 'finance')::integer, 0) < p_level then return 'no_access'; end if;
    select tenant_id into v_tenant from payment_notices where company_id = p_company and id::text = p_entity;
  elsif p_kind = 'profile' then
    if coalesce((p_view ->> 'tenants')::integer, 0) < p_level then return 'no_access'; end if;
    v_tenant := p_entity;
  else return 'invalid_request'; end if;
  if v_tenant is null or not exists (select 1 from public.message_tenants(p_company, p_view) t where t.id = v_tenant) then return 'outside_clearance'; end if;
  return null;
end $$;

create or replace function public.tenant_photo_list(p_company uuid, p_kind text, p_entity text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_problem text := public.photo_problem(p_company, public.my_view(p_company), p_kind, p_entity, 1);
begin
  if v_problem is not null then raise exception '%', v_problem; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'at', f.created_at, 'data', public.photo_text(f.data)) order by f.created_at), '[]'::jsonb)
    from tenant_photos f where f.company_id = p_company and f.kind = p_kind and f.entity_id = p_entity);
end $$;

-- The tenant's own photo, added by staff. p_data null removes it.
create or replace function public.set_tenant_photo(p_company uuid, p_tenant text, p_data text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_problem text := public.photo_problem(p_company, public.my_view(p_company), 'profile', p_tenant, 2); v_bytes bytea;
begin
  if v_problem is not null then raise exception '%', v_problem; end if;
  if p_data is not null then v_bytes := public.photo_bytes(p_data); end if;
  delete from tenant_photos where company_id = p_company and tenant_id = p_tenant and kind = 'profile';
  if v_bytes is not null then insert into tenant_photos (company_id, tenant_id, kind, entity_id, data) values (p_company, p_tenant, 'profile', p_tenant, v_bytes); end if;
  return jsonb_build_object('ok', true);
end $$;

-- 4. Tenants (server only) ------------------------------------------------------

-- The signed-in tenant's access row, locked when p_lock (so limits hold), or an error.
create or replace function public.portal_me(p_ref uuid, p_epoch integer, p_lock boolean)
returns public.tenant_portal_access language plpgsql security definer set search_path = public as $$
declare v_a tenant_portal_access%rowtype;
begin
  if p_lock then select * into v_a from tenant_portal_access where ref = p_ref and epoch = p_epoch and enabled and pin_hash is not null for update;
  else select * into v_a from tenant_portal_access where ref = p_ref and epoch = p_epoch and enabled and pin_hash is not null; end if;
  if v_a.ref is null or public.portal_tenant(v_a.company_id, v_a.tenant_id) is null then raise exception 'not_signed_in'; end if;
  return v_a;
end $$;

-- How to pay, what they said they paid, and which photos they have added.
create or replace function public.svc_portal_extras(p_ref uuid, p_epoch integer)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_a tenant_portal_access%rowtype := public.portal_me(p_ref, p_epoch, false);
begin
  return jsonb_build_object(
    'payTo', coalesce(public.workspace_doc(v_a.company_id, array['settings']) #> '{organisations,0,payTo}', '{}'::jsonb),
    'notices', (select coalesce(jsonb_agg(jsonb_build_object('id', n.id, 'amountMinor', n.amount_minor, 'currency', n.currency, 'method', n.method, 'paidOn', n.paid_on,
        'senderName', n.sender_name, 'transactionId', n.transaction_id, 'reference', n.reference, 'status', case n.status when 'confirming' then 'waiting' else n.status end,
        'officeNote', n.office_note, 'paymentId', n.payment_id, 'receiptNumber', n.receipt_number, 'at', n.created_at, 'missing', to_jsonb(public.notice_missing(n))) order by n.created_at desc), '[]'::jsonb)
      from payment_notices n where n.company_id = v_a.company_id and n.tenant_id = v_a.tenant_id
        and n.id in (select id from payment_notices where company_id = v_a.company_id and tenant_id = v_a.tenant_id order by created_at desc limit 30)),
    'photos', (select coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'kind', f.kind, 'entity', f.entity_id) order by f.created_at), '[]'::jsonb)
      from tenant_photos f where f.company_id = v_a.company_id and f.tenant_id = v_a.tenant_id));
end $$;

create or replace function public.svc_portal_pay(p_ref uuid, p_epoch integer, p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_a tenant_portal_access%rowtype := public.portal_me(p_ref, p_epoch, true); v_id uuid; v_day date; v_txn text := left(btrim(coalesce(p ->> 'transactionId', '')), 60);
begin
  if coalesce(p ->> 'amountMinor', '') !~ '^[0-9]{1,12}$' or (p ->> 'amountMinor')::bigint not between 1 and 100000000000
     or coalesce(p ->> 'method', '') not in ('mobile_money', 'bank_transfer', 'cash', 'other')
     or coalesce(p ->> 'momoNetwork', '') not in ('', 'mtn', 'telecel', 'airteltigo')
     or coalesce(p ->> 'paidOn', '') !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'invalid_payment'; end if;
  begin v_day := (p ->> 'paidOn')::date; exception when others then raise exception 'invalid_payment'; end;
  if v_day > current_date + 1 or v_day < current_date - 400 then raise exception 'invalid_payment'; end if;
  if not exists (select 1 from jsonb_array_elements(coalesce(public.workspace_doc(v_a.company_id, array['tenancy']) -> 'leases', '[]'::jsonb)) l
    where l ->> 'id' = p ->> 'leaseId' and l ->> 'tenantId' = v_a.tenant_id) then raise exception 'invalid_payment'; end if;
  if v_txn <> '' and exists (select 1 from payment_notices where company_id = v_a.company_id and tenant_id = v_a.tenant_id and lower(transaction_id) = lower(v_txn) and status <> 'refused') then
    raise exception 'already_sent';
  end if;
  if (select count(*) filter (where status in ('waiting', 'asked', 'confirming')) >= 5 or count(*) filter (where created_at > now() - interval '1 day') >= 10
      from payment_notices where company_id = v_a.company_id and tenant_id = v_a.tenant_id) then raise exception 'too_many_payments'; end if;
  insert into payment_notices (company_id, tenant_id, lease_id, amount_minor, currency, method, momo_network, paid_on, sender_name, sender_number, transaction_id, reference, note)
  select v_a.company_id, v_a.tenant_id, p ->> 'leaseId', (p ->> 'amountMinor')::bigint, c.currency, p ->> 'method',
    case when p ->> 'method' = 'mobile_money' then coalesce(p ->> 'momoNetwork', '') else '' end, v_day,
    left(btrim(coalesce(p ->> 'senderName', '')), 120), left(regexp_replace(coalesce(p ->> 'senderNumber', ''), '[^0-9+]', '', 'g'), 20), v_txn,
    left(btrim(coalesce(p ->> 'reference', '')), 80), left(btrim(coalesce(p ->> 'note', '')), 500)
  from companies c where c.id = v_a.company_id returning id into v_id;
  return jsonb_build_object('id', v_id);
end $$;

-- Details they left out. Only until the office has dealt with it.
create or replace function public.svc_portal_pay_update(p_ref uuid, p_epoch integer, p_id uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_a tenant_portal_access%rowtype := public.portal_me(p_ref, p_epoch, true); n payment_notices%rowtype;
begin
  select * into n from payment_notices where id = p_id and company_id = v_a.company_id and tenant_id = v_a.tenant_id for update;
  if n.id is null then raise exception 'not_found'; end if;
  if n.status not in ('waiting', 'asked') then raise exception 'already_reviewed'; end if;
  n.transaction_id := coalesce(nullif(left(btrim(coalesce(p ->> 'transactionId', '')), 60), ''), n.transaction_id);
  n.reference := coalesce(nullif(left(btrim(coalesce(p ->> 'reference', '')), 80), ''), n.reference);
  n.sender_name := coalesce(nullif(left(btrim(coalesce(p ->> 'senderName', '')), 120), ''), n.sender_name);
  if n.transaction_id <> '' and exists (select 1 from payment_notices o where o.company_id = n.company_id and o.tenant_id = n.tenant_id and o.id <> n.id
    and lower(o.transaction_id) = lower(n.transaction_id) and o.status <> 'refused') then raise exception 'already_sent'; end if;
  update payment_notices set transaction_id = n.transaction_id, reference = n.reference, sender_name = n.sender_name, status = 'waiting', updated_at = now() where id = n.id;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.svc_portal_photo_add(p_ref uuid, p_epoch integer, p_kind text, p_entity text, p_data text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_a tenant_portal_access%rowtype := public.portal_me(p_ref, p_epoch, true); v_bytes bytea := public.photo_bytes(p_data); v_entity text := p_entity; v_id uuid; v_max integer := 4;
begin
  if p_kind = 'repair' then
    if not exists (select 1 from jsonb_array_elements(coalesce(public.workspace_doc(v_a.company_id, array['maintenance']) -> 'maintenance', '[]'::jsonb)) m
      where m ->> 'id' = p_entity and m ->> 'reportedByTenant' = v_a.tenant_id and m ->> 'status' <> 'resolved') then raise exception 'not_found'; end if;
  elsif p_kind = 'payment' then
    v_max := 2;
    if not exists (select 1 from payment_notices where company_id = v_a.company_id and tenant_id = v_a.tenant_id and id::text = p_entity and status in ('waiting', 'asked', 'confirming')) then raise exception 'not_found'; end if;
  elsif p_kind = 'profile' then v_entity := v_a.tenant_id;
  else raise exception 'invalid_photo'; end if;
  if (select count(*) from tenant_photos where company_id = v_a.company_id and tenant_id = v_a.tenant_id and created_at > now() - interval '1 day') >= 30 then raise exception 'too_many_photos'; end if;
  if p_kind = 'profile' then delete from tenant_photos where company_id = v_a.company_id and tenant_id = v_a.tenant_id and kind = 'profile';
  elsif (select count(*) from tenant_photos where company_id = v_a.company_id and kind = p_kind and entity_id = v_entity) >= v_max then raise exception 'too_many_photos'; end if;
  insert into tenant_photos (company_id, tenant_id, kind, entity_id, data) values (v_a.company_id, v_a.tenant_id, p_kind, v_entity, v_bytes) returning id into v_id;
  return jsonb_build_object('id', v_id);
end $$;

create or replace function public.svc_portal_photo(p_ref uuid, p_epoch integer, p_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_a tenant_portal_access%rowtype := public.portal_me(p_ref, p_epoch, false); v_data bytea;
begin
  select data into v_data from tenant_photos where id = p_id and company_id = v_a.company_id and tenant_id = v_a.tenant_id;
  if v_data is null then raise exception 'not_found'; end if;
  return jsonb_build_object('data', public.photo_text(v_data));
end $$;

-- Only their own portrait: photos of a repair or a payment are evidence and stay.
create or replace function public.svc_portal_photo_remove(p_ref uuid, p_epoch integer)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_a tenant_portal_access%rowtype := public.portal_me(p_ref, p_epoch, true);
begin
  delete from tenant_photos where company_id = v_a.company_id and tenant_id = v_a.tenant_id and kind = 'profile';
  return jsonb_build_object('ok', true);
end $$;

revoke execute on function public.notice_missing(public.payment_notices), public.photo_bytes(text), public.photo_text(bytea), public.payment_notices_list(uuid),
  public.review_payment_notice(uuid, uuid, text, jsonb), public.photo_problem(uuid, jsonb, text, text, integer), public.tenant_photo_list(uuid, text, text),
  public.set_tenant_photo(uuid, text, text), public.portal_me(uuid, integer, boolean), public.svc_portal_extras(uuid, integer), public.svc_portal_pay(uuid, integer, jsonb),
  public.svc_portal_pay_update(uuid, integer, uuid, jsonb), public.svc_portal_photo_add(uuid, integer, text, text, text), public.svc_portal_photo(uuid, integer, uuid),
  public.svc_portal_photo_remove(uuid, integer) from public, anon, authenticated;
grant execute on function public.payment_notices_list(uuid), public.review_payment_notice(uuid, uuid, text, jsonb), public.tenant_photo_list(uuid, text, text),
  public.set_tenant_photo(uuid, text, text) to authenticated;
grant execute on function public.svc_portal_extras(uuid, integer), public.svc_portal_pay(uuid, integer, jsonb), public.svc_portal_pay_update(uuid, integer, uuid, jsonb),
  public.svc_portal_photo_add(uuid, integer, text, text, text), public.svc_portal_photo(uuid, integer, uuid), public.svc_portal_photo_remove(uuid, integer) to service_role;

insert into public.fie_migrations (name) values ('0023_tenant_payments_photos');

commit;

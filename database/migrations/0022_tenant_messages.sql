-- =============================================================================
-- FIE 0022: messages between the office and tenants
--
-- Every message has a topic, and the topic decides who in the office it
-- concerns (by job role and personal access, and property clearance):
--     rent     people who see rent and payments
--     repair   people who see maintenance
--     lease    people who see leases
--     general  people who see tenants
-- "View" reads; "view & change" also answers. People limited to some
-- properties: only tenants with a lease there. CEOs see every message.
--
--   1. tenant_messages, tenant_message_reads: no browser access at all; only
--      the functions below, which check the person each time.
--   2. Staff (signed in): message_threads, message_thread, send_message and
--      send_notice (one message to every current tenant of a property, or of
--      all the properties the sender may see).
--   3. Tenants, through api/portal.js only: svc_portal_messages,
--      svc_portal_message. A tenant only ever reaches their own.
--
-- Existing data: no change. Needs 0018 and 0019.
-- =============================================================================

begin;

create table public.tenant_messages (
  id          bigint generated always as identity primary key,
  company_id  uuid not null references public.companies(id) on delete cascade,
  tenant_id   text not null,
  topic       text not null check (topic in ('rent', 'repair', 'lease', 'general')),
  from_tenant boolean not null,
  author_id   uuid references auth.users(id) on delete set null,
  author_name text not null default '',
  body        text not null check (length(body) between 1 and 2000),
  notice      boolean not null default false,
  created_at  timestamptz not null default now()
);
create index tenant_messages_thread on public.tenant_messages (company_id, tenant_id, topic, id desc);

-- How far someone has read. reader: a staff member's id, or 'tenant'.
create table public.tenant_message_reads (
  company_id uuid not null references public.companies(id) on delete cascade,
  tenant_id  text not null,
  topic      text not null,
  reader     text not null,
  last_id    bigint not null,
  primary key (company_id, tenant_id, topic, reader)
);
alter table public.tenant_messages enable row level security;
alter table public.tenant_message_reads enable row level security;
revoke all on public.tenant_messages, public.tenant_message_reads from public, anon, authenticated;
grant select, insert, update, delete on public.tenant_messages, public.tenant_message_reads to service_role;

-- What a person with this view (my_view) may do with a topic: 0, 1 read, 2 answer.
create or replace function public.topic_level(p_view jsonb, p_topic text)
returns integer language sql immutable as $$
  select coalesce((p_view ->> case p_topic when 'rent' then 'finance' when 'repair' then 'maintenance' when 'lease' then 'leases' when 'general' then 'tenants' end)::integer, 0);
$$;

-- The tenants the signed-in person may exchange messages about, with whether
-- their portal is on and the properties they rent now.
create or replace function public.message_tenants(p_company uuid, p_view jsonb)
returns table (id text, name text, portal boolean, current_properties text[]) language sql stable security definer set search_path = public as $$
  with y as (select public.workspace_doc(p_company, array['tenancy']) d),
       l as (select x ->> 'tenantId' tenant_id, x ->> 'propertyId' property_id,
               left(x ->> 'startDate', 10) <= current_date::text and left(coalesce(nullif(x ->> 'terminatedOn', ''), x ->> 'endDate'), 10) >= current_date::text is_current
             from y, jsonb_array_elements(coalesce(y.d -> 'leases', '[]'::jsonb)) x)
  select t ->> 'id', t ->> 'name',
    exists (select 1 from tenant_portal_access a where a.company_id = p_company and a.tenant_id = t ->> 'id' and a.enabled),
    array(select distinct l.property_id from l where l.tenant_id = t ->> 'id' and l.is_current and (not (p_view ->> 'assigned')::boolean or p_view -> 'ids' ? l.property_id))
  from y, jsonb_array_elements(coalesce(y.d -> 'tenants', '[]'::jsonb)) t
  where coalesce(t ->> 'archivedAt', '') = ''
    and (not (p_view ->> 'assigned')::boolean
      or exists (select 1 from l where l.tenant_id = t ->> 'id' and p_view -> 'ids' ? l.property_id)
      or (greatest((p_view ->> 'tenants')::integer, (p_view ->> 'leases')::integer) >= 2 and not exists (select 1 from l where l.tenant_id = t ->> 'id')));
$$;

-- 2. Staff ---------------------------------------------------------------------

create or replace function public.message_threads(p_company uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_view jsonb := public.my_view(p_company); v_me text := auth.uid()::text;
begin
  if v_view is null then raise exception 'no_access'; end if;
  return (
    with t as materialized (select * from public.message_tenants(p_company, v_view)),
         m as (select x.*, t.name from tenant_messages x join t on t.id = x.tenant_id where x.company_id = p_company and public.topic_level(v_view, x.topic) >= 1),
         latest as (select distinct on (tenant_id, topic) * from m order by tenant_id, topic, id desc)
    select jsonb_build_object(
      'topics', (select jsonb_object_agg(k, public.topic_level(v_view, k)) from unnest(array['rent', 'repair', 'lease', 'general']) k),
      'tenants', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'properties', to_jsonb(t.current_properties)) order by t.name), '[]'::jsonb) from t where t.portal),
      'threads', (select coalesce(jsonb_agg(jsonb_build_object('tenantId', l.tenant_id, 'tenantName', l.name, 'topic', l.topic, 'lastId', l.id, 'at', l.created_at,
          'text', left(l.body, 140), 'fromTenant', l.from_tenant, 'author', l.author_name,
          'unread', (select count(*) from m where m.tenant_id = l.tenant_id and m.topic = l.topic and m.from_tenant
            and m.id > coalesce((select r.last_id from tenant_message_reads r where r.company_id = p_company and r.tenant_id = l.tenant_id and r.topic = l.topic and r.reader = v_me), 0))) order by l.id desc), '[]'::jsonb)
        from (select * from latest order by id desc limit 200) l)));
end $$;

-- Why may the signed-in person not use this thread (or null). p_level: 1 read, 2 write.
create or replace function public.thread_problem(p_company uuid, p_view jsonb, p_tenant text, p_topic text, p_level integer)
returns text language sql stable security definer set search_path = public as $$
  select case when p_view is null then 'no_access'
    when public.topic_level(p_view, p_topic) < p_level then 'topic_not_allowed'
    when not exists (select 1 from public.message_tenants(p_company, p_view) t where t.id = p_tenant) then 'outside_clearance' end;
$$;

create or replace function public.mark_read(p_company uuid, p_tenant text, p_topic text, p_reader text, p_last bigint)
returns void language sql security definer set search_path = public as $$
  insert into tenant_message_reads as r (company_id, tenant_id, topic, reader, last_id) values (p_company, p_tenant, p_topic, p_reader, p_last)
  on conflict (company_id, tenant_id, topic, reader) do update set last_id = greatest(r.last_id, excluded.last_id);
$$;

-- One conversation (the latest 200 messages), marked as read.
create or replace function public.message_thread(p_company uuid, p_tenant text, p_topic text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_view jsonb := public.my_view(p_company); v_problem text := public.thread_problem(p_company, v_view, p_tenant, p_topic, 1); v_last bigint; v_t record;
begin
  if v_problem is not null then raise exception '%', v_problem; end if;
  select max(id) into v_last from tenant_messages where company_id = p_company and tenant_id = p_tenant and topic = p_topic;
  if v_last is not null then perform public.mark_read(p_company, p_tenant, p_topic, auth.uid()::text, v_last); end if;
  select * into v_t from public.message_tenants(p_company, v_view) t where t.id = p_tenant;
  return jsonb_build_object('tenantId', p_tenant, 'tenantName', v_t.name, 'topic', p_topic, 'portal', v_t.portal, 'canReply', public.topic_level(v_view, p_topic) >= 2,
    'seenByTenant', coalesce((select last_id from tenant_message_reads where company_id = p_company and tenant_id = p_tenant and topic = p_topic and reader = 'tenant'), 0),
    'messages', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'fromTenant', x.from_tenant, 'author', x.author_name, 'text', x.body, 'notice', x.notice, 'at', x.created_at) order by x.id), '[]'::jsonb)
      from (select * from tenant_messages where company_id = p_company and tenant_id = p_tenant and topic = p_topic order by id desc limit 200) x));
end $$;

create or replace function public.send_message(p_company uuid, p_tenant text, p_topic text, p_body text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_view jsonb := public.my_view(p_company); v_problem text := public.thread_problem(p_company, v_view, p_tenant, p_topic, 2); v_body text := btrim(coalesce(p_body, '')); v_id bigint;
begin
  if v_problem is not null then raise exception '%', v_problem; end if;
  if length(v_body) not between 1 and 2000 then raise exception 'invalid_message'; end if;
  if not exists (select 1 from public.message_tenants(p_company, v_view) t where t.id = p_tenant and t.portal) then raise exception 'no_portal'; end if;
  insert into tenant_messages (company_id, tenant_id, topic, from_tenant, author_id, author_name, body)
  values (p_company, p_tenant, p_topic, false, auth.uid(), coalesce((public.my_member(p_company)).display_name, ''), v_body) returning id into v_id;
  perform public.mark_read(p_company, p_tenant, p_topic, auth.uid()::text, v_id);
  return jsonb_build_object('id', v_id);
end $$;

-- p_property null: every property the sender may see.
create or replace function public.send_notice(p_company uuid, p_property text, p_topic text, p_body text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_view jsonb := public.my_view(p_company); v_body text := btrim(coalesce(p_body, '')); v_sent integer; v_without integer;
begin
  if v_view is null then raise exception 'no_access'; end if;
  if public.topic_level(v_view, p_topic) < 2 then raise exception 'topic_not_allowed'; end if;
  if p_property is not null and (v_view ->> 'assigned')::boolean and not (v_view -> 'ids' ? p_property) then raise exception 'outside_clearance'; end if;
  if length(v_body) not between 1 and 2000 then raise exception 'invalid_message'; end if;
  with who as materialized (select * from public.message_tenants(p_company, v_view) t
         where cardinality(t.current_properties) > 0 and (p_property is null or p_property = any(t.current_properties))),
       sent as (insert into tenant_messages (company_id, tenant_id, topic, from_tenant, author_id, author_name, body, notice)
         select p_company, who.id, p_topic, false, auth.uid(), coalesce((public.my_member(p_company)).display_name, ''), v_body, true from who where who.portal returning id)
  select (select count(*) from sent), (select count(*) from who where not who.portal) into v_sent, v_without;
  if v_sent = 0 then raise exception 'nobody_to_send'; end if;
  return jsonb_build_object('sent', v_sent, 'without', v_without);
end $$;

-- 3. Tenants (server only) -------------------------------------------------------

-- Their messages, newest last. p_seen: everything up to this id has been read.
create or replace function public.svc_portal_messages(p_ref uuid, p_epoch integer, p_seen bigint default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_a tenant_portal_access%rowtype; r record;
begin
  select * into v_a from tenant_portal_access where ref = p_ref and epoch = p_epoch and enabled and pin_hash is not null;
  if v_a.ref is null or public.portal_tenant(v_a.company_id, v_a.tenant_id) is null then return null; end if;
  if p_seen is not null then
    for r in select topic, max(id) last from tenant_messages where company_id = v_a.company_id and tenant_id = v_a.tenant_id and id <= p_seen group by topic loop
      perform public.mark_read(v_a.company_id, v_a.tenant_id, r.topic, 'tenant', r.last);
    end loop;
  end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'topic', x.topic, 'fromTenant', x.from_tenant, 'author', x.author_name, 'text', x.body, 'notice', x.notice, 'at', x.created_at,
      'unread', not x.from_tenant and x.id > coalesce((select d.last_id from tenant_message_reads d where d.company_id = v_a.company_id and d.tenant_id = v_a.tenant_id and d.topic = x.topic and d.reader = 'tenant'), 0)) order by x.id), '[]'::jsonb)
    from (select * from tenant_messages where company_id = v_a.company_id and tenant_id = v_a.tenant_id order by id desc limit 200) x);
end $$;

create or replace function public.svc_portal_message(p_ref uuid, p_epoch integer, p_topic text, p_body text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_a tenant_portal_access%rowtype; v_t jsonb; v_body text := btrim(coalesce(p_body, '')); v_id bigint;
begin
  select * into v_a from tenant_portal_access where ref = p_ref and epoch = p_epoch and enabled and pin_hash is not null for update;
  v_t := public.portal_tenant(v_a.company_id, v_a.tenant_id);
  if v_a.ref is null or v_t is null then raise exception 'not_signed_in'; end if;
  if length(v_body) not between 1 and 2000 or coalesce(p_topic, '') not in ('rent', 'repair', 'lease', 'general') then raise exception 'invalid_message'; end if;
  if (select count(*) from tenant_messages where company_id = v_a.company_id and tenant_id = v_a.tenant_id and from_tenant and created_at > now() - interval '1 hour') >= 20 then
    raise exception 'too_many_messages';
  end if;
  insert into tenant_messages (company_id, tenant_id, topic, from_tenant, author_name, body)
  values (v_a.company_id, v_a.tenant_id, p_topic, true, left(v_t ->> 'name', 200), v_body) returning id into v_id;
  return jsonb_build_object('id', v_id);
end $$;

revoke execute on function public.topic_level(jsonb, text), public.message_tenants(uuid, jsonb), public.thread_problem(uuid, jsonb, text, text, integer),
  public.mark_read(uuid, text, text, text, bigint), public.message_threads(uuid), public.message_thread(uuid, text, text), public.send_message(uuid, text, text, text),
  public.send_notice(uuid, text, text, text), public.svc_portal_messages(uuid, integer, bigint), public.svc_portal_message(uuid, integer, text, text) from public, anon, authenticated;
grant execute on function public.message_threads(uuid), public.message_thread(uuid, text, text), public.send_message(uuid, text, text, text), public.send_notice(uuid, text, text, text) to authenticated;
grant execute on function public.svc_portal_messages(uuid, integer, bigint), public.svc_portal_message(uuid, integer, text, text) to service_role;

insert into public.fie_migrations (name) values ('0022_tenant_messages');

commit;

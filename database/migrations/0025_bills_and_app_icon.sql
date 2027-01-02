-- =============================================================================
-- FIE 0025: bills in the tenant portal, and the company's logo as the app icon
--
--   1. svc_portal_bills: the reference and note of each bill the office wrote
--      for the signed-in tenant (a bill is an ordinary charge, so the amount
--      and what is paid already reach the portal), and which app icon to use.
--      Staff notes on charges are never included.
--   2. company_icons: the app icon drawn from the company's logo, as two
--      512 x 512 PNGs (one with extra room, for round Android icons). It
--      carries the fingerprint of the logo it was drawn from; once the logo
--      changes or is removed, the old icon is no longer given out.
--      set_company_icon: the people who may change the company's details.
--      svc_company_icon: for api/icon.js, which shows it to anyone with the
--      company's id (phones fetch app icons without signing in).
--
-- Existing data: no change. Needs 0023.
-- =============================================================================

begin;

create table public.company_icons (
  company_id uuid primary key references public.companies(id) on delete cascade,
  version    text not null,
  icon       bytea not null check (octet_length(icon) between 100 and 1500000),
  mask       bytea not null check (octet_length(mask) between 100 and 1500000),
  updated_at timestamptz not null default now()
);
alter table public.company_icons enable row level security;
revoke all on public.company_icons from public, anon, authenticated;
grant select, insert, update, delete on public.company_icons to service_role;

-- The fingerprint of the company's own logo now; '' when it has none.
create or replace function public.logo_version(p_company uuid)
returns text language sql stable security definer set search_path = public as $$
  select coalesce((select case when l like 'data:image/%' then left(encode(sha256(convert_to(l, 'UTF8')), 'hex'), 16) end
    from (select public.workspace_doc(p_company, array['settings']) #>> '{organisations,0,logo}' l) x), '');
$$;

create or replace function public.png_bytes(p_data text)
returns bytea language plpgsql immutable set search_path = public as $$
declare v bytea;
begin
  if p_data is null or length(p_data) > 2000000 or p_data !~ '^[A-Za-z0-9+/]+={0,2}$' then raise exception 'invalid_photo'; end if;
  begin v := decode(p_data, 'base64'); exception when others then raise exception 'invalid_photo'; end;
  if octet_length(v) not between 100 and 1500000 or substring(v from 1 for 8) <> '\x89504e470d0a1a0a'::bytea then raise exception 'invalid_photo'; end if;
  return v;
end $$;

-- The icon on record, so a browser only draws and sends a new one when needed.
create or replace function public.company_icon_version(p_company uuid)
returns text language plpgsql stable security definer set search_path = public as $$
begin
  if (public.my_member(p_company)).user_id is null then raise exception 'no_access'; end if;
  return coalesce((select version from company_icons where company_id = p_company), '');
end $$;

create or replace function public.set_company_icon(p_company uuid, p_version text, p_icon text, p_mask text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_me company_members%rowtype := public.my_member(p_company);
begin
  if v_me.user_id is null or public.authority_rank(v_me.authority) < 3 then raise exception 'no_access'; end if;
  if coalesce(p_version, '') = '' or p_version <> public.logo_version(p_company) then raise exception 'icon_outdated'; end if;
  insert into company_icons (company_id, version, icon, mask) values (p_company, p_version, public.png_bytes(p_icon), public.png_bytes(p_mask))
  on conflict (company_id) do update set version = excluded.version, icon = excluded.icon, mask = excluded.mask, updated_at = now();
  return jsonb_build_object('ok', true);
end $$;

-- p_kind: version | icon | mask. Null when there is none for the logo in use.
create or replace function public.svc_company_icon(p_company uuid, p_kind text)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('version', i.version, 'data', case p_kind when 'icon' then public.photo_text(i.icon) when 'mask' then public.photo_text(i.mask) end)
  from company_icons i where i.company_id = p_company and i.version = public.logo_version(p_company);
$$;

create or replace function public.svc_portal_bills(p_ref uuid, p_epoch integer)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_a tenant_portal_access%rowtype := public.portal_me(p_ref, p_epoch, false);
begin
  return jsonb_build_object(
    'bills', (select coalesce(jsonb_object_agg(c ->> 'id', jsonb_build_object('reference', c #>> '{bill,reference}', 'note', c #>> '{bill,note}', 'sentAt', c #>> '{bill,sentAt}')), '{}'::jsonb)
      from jsonb_array_elements(coalesce(public.workspace_doc(v_a.company_id, array['finance']) -> 'charges', '[]'::jsonb)) c
      where c ->> 'tenantId' = v_a.tenant_id and jsonb_typeof(c -> 'bill') = 'object' and coalesce(c ->> 'cancelledAt', '') = ''),
    'appIcon', jsonb_build_object('company', v_a.company_id, 'version', public.logo_version(v_a.company_id)));
end $$;

revoke execute on function public.logo_version(uuid), public.png_bytes(text), public.company_icon_version(uuid), public.set_company_icon(uuid, text, text, text),
  public.svc_company_icon(uuid, text), public.svc_portal_bills(uuid, integer) from public, anon, authenticated;
grant execute on function public.company_icon_version(uuid), public.set_company_icon(uuid, text, text, text) to authenticated;
grant execute on function public.svc_company_icon(uuid, text), public.svc_portal_bills(uuid, integer) to service_role;

insert into public.fie_migrations (name) values ('0025_bills_and_app_icon');

commit;

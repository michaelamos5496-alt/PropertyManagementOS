-- =============================================================================
-- FIE 0027: bills as invoices in the tenant portal
--
--   svc_portal_bills also sends each bill's invoice number, its items and the
--   day it was issued. Everything else it sends is unchanged, and staff notes
--   on charges are still never included.
--
-- Existing data: no change. Bills written earlier show as one item. Needs 0025.
-- =============================================================================

begin;

create or replace function public.svc_portal_bills(p_ref uuid, p_epoch integer)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_a tenant_portal_access%rowtype := public.portal_me(p_ref, p_epoch, false);
begin
  return jsonb_build_object(
    'bills', (select coalesce(jsonb_object_agg(c ->> 'id', jsonb_build_object(
        'number', regexp_replace(coalesce(c ->> 'reference', ''), '^CHG-', 'INV-'), 'issueDate', c ->> 'issueDate',
        'lines', case when jsonb_typeof(c #> '{bill,lines}') = 'array' then
          (select jsonb_agg(jsonb_build_object('description', x ->> 'description', 'quantity', x -> 'quantity', 'unitMinor', x -> 'unitMinor', 'amountMinor', x -> 'amountMinor') order by n)
            from jsonb_array_elements(c #> '{bill,lines}') with ordinality as e(x, n)) end,
        'reference', c #>> '{bill,reference}', 'note', c #>> '{bill,note}', 'sentAt', c #>> '{bill,sentAt}')), '{}'::jsonb)
      from jsonb_array_elements(coalesce(public.workspace_doc(v_a.company_id, array['finance']) -> 'charges', '[]'::jsonb)) c
      where c ->> 'tenantId' = v_a.tenant_id and jsonb_typeof(c -> 'bill') = 'object' and coalesce(c ->> 'cancelledAt', '') = ''),
    'appIcon', jsonb_build_object('company', v_a.company_id, 'version', public.logo_version(v_a.company_id)));
end $$;

revoke execute on function public.svc_portal_bills(uuid, integer) from public, anon, authenticated;
grant execute on function public.svc_portal_bills(uuid, integer) to service_role;

insert into public.fie_migrations (name) values ('0027_invoices');

commit;
